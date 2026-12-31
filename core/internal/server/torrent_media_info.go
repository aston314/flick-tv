package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/websocket"
)

const tracksInspectorOrigin = "http://185.204.0.61:8080"

// The public service can need time for first-time torrent probing.
const tracksInspectorTimeout = 60 * time.Second
const maxTrackFrames = 128
const maxTrackBytes = 4 * 1024 * 1024
const mediaInfoCacheLimit = 256

var mediaInfoHash = regexp.MustCompile("^[a-f0-9]{40}$")

type mediaInfoTrack struct {
	Type          string `json:"type"`
	Codec         string `json:"codec"`
	Profile       string `json:"profile,omitempty"`
	Language      string `json:"language,omitempty"`
	Title         string `json:"title,omitempty"`
	Width         int    `json:"width,omitempty"`
	Height        int    `json:"height,omitempty"`
	Channels      int    `json:"channels,omitempty"`
	ChannelLayout string `json:"channelLayout,omitempty"`
	BitRate       int64  `json:"bitRate,omitempty"`
	Transfer      string `json:"transfer,omitempty"`
}
type mediaInfoResult struct {
	Tracks []mediaInfoTrack `json:"tracks"`
	Cached bool             `json:"cached"`
}
type mediaInfoEntry struct {
	value mediaInfoResult
	at    time.Time
}
type torrentMediaInfoService struct {
	mu    sync.Mutex
	busy  bool
	cache map[string]mediaInfoEntry
	// Tests use an isolated WS server; production has one fixed public provider.
	endpoint string
}

var errMediaInfoBusy = errors.New("media info request busy")

func shortTrackText(v string, n int) string {
	var out []rune
	for _, r := range strings.TrimSpace(v) {
		if r >= 32 && r != 127 {
			out = append(out, r)
		}
		if len(out) == n {
			break
		}
	}
	return string(out)
}
func trackNumber(v json.RawMessage) int64 {
	n, err := strconv.ParseInt(strings.Trim(string(v), "\""), 10, 64)
	if err != nil || n < 0 || n > 10000000000 {
		return 0
	}
	return n
}
func mediaInfoDecode(raw []byte) (mediaInfoResult, error) {
	var body struct {
		Streams []struct {
			Type          string          `json:"codec_type"`
			Codec         string          `json:"codec_name"`
			Profile       string          `json:"profile"`
			Width         int             `json:"width"`
			Height        int             `json:"height"`
			Channels      int             `json:"channels"`
			ChannelLayout string          `json:"channel_layout"`
			BitRate       json.RawMessage `json:"bit_rate"`
			Transfer      string          `json:"color_transfer"`
			Tags          struct {
				Language string `json:"language"`
				Title    string `json:"title"`
			} `json:"tags"`
			Disposition struct {
				AttachedPic int `json:"attached_pic"`
			} `json:"disposition"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(raw, &body); err != nil || len(body.Streams) == 0 || len(body.Streams) > 128 {
		return mediaInfoResult{}, errors.New("no valid stream data")
	}
	result := mediaInfoResult{Tracks: []mediaInfoTrack{}}
	video := false
	for _, s := range body.Streams {
		if s.Type != "video" && s.Type != "audio" && s.Type != "subtitle" {
			continue
		}
		if s.Type == "video" && s.Disposition.AttachedPic != 0 {
			continue
		}
		if s.Type == "video" {
			video = true
		}
		t := mediaInfoTrack{Type: s.Type, Codec: shortTrackText(s.Codec, 32), Profile: shortTrackText(s.Profile, 48),
			Language: shortTrackText(s.Tags.Language, 24), Title: shortTrackText(s.Tags.Title, 100), ChannelLayout: shortTrackText(s.ChannelLayout, 24),
			BitRate: trackNumber(s.BitRate), Transfer: shortTrackText(s.Transfer, 24)}
		if s.Width > 0 && s.Width <= 16384 {
			t.Width = s.Width
		}
		if s.Height > 0 && s.Height <= 16384 {
			t.Height = s.Height
		}
		if s.Channels > 0 && s.Channels <= 64 {
			t.Channels = s.Channels
		}
		result.Tracks = append(result.Tracks, t)
	}
	if !video {
		return mediaInfoResult{}, errors.New("no video track")
	}
	return result, nil
}
func (s *torrentMediaInfoService) lookup(ctx context.Context, hash string, fileIndex int) (mediaInfoResult, error) {
	key := fmt.Sprintf("%s:%d", hash, fileIndex)
	s.mu.Lock()
	if entry, ok := s.cache[key]; ok && time.Since(entry.at) < 24*time.Hour {
		result := entry.value
		result.Cached = true
		s.mu.Unlock()
		return result, nil
	}
	if s.busy {
		s.mu.Unlock()
		return mediaInfoResult{}, errMediaInfoBusy
	}
	s.busy = true
	s.mu.Unlock()
	defer func() { s.mu.Lock(); s.busy = false; s.mu.Unlock() }()
	ctx, cancel := context.WithTimeout(ctx, tracksInspectorTimeout)
	defer cancel()
	endpoint := s.endpoint
	if endpoint == "" {
		endpoint = "ws://185.204.0.61:8080"
	}
	cfg, err := websocket.NewConfig(fmt.Sprintf("%s/?%s&index=%d", endpoint, hash, fileIndex+1), tracksInspectorOrigin)
	if err != nil {
		return mediaInfoResult{}, err
	}
	conn, err := cfg.DialContext(ctx)
	if err != nil {
		return mediaInfoResult{}, err
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { _ = conn.SetDeadline(time.Now()) })
	defer stop()
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	conn.MaxPayloadBytes = 512 * 1024
	totalBytes := 0
	for i := 0; i < maxTrackFrames; i++ {
		var raw string
		if err = websocket.Message.Receive(conn, &raw); err != nil {
			return mediaInfoResult{}, err
		}
		totalBytes += len(raw)
		if totalBytes > maxTrackBytes {
			return mediaInfoResult{}, errors.New("media info response budget exceeded")
		}
		result, decodeErr := mediaInfoDecode([]byte(raw))
		if decodeErr != nil {
			continue
		}
		s.mu.Lock()
		if s.cache == nil {
			s.cache = make(map[string]mediaInfoEntry)
		}
		now := time.Now()
		for k, e := range s.cache {
			if now.Sub(e.at) >= 24*time.Hour {
				delete(s.cache, k)
			}
		}
		if len(s.cache) >= mediaInfoCacheLimit {
			var oldest string
			var at time.Time
			for k, e := range s.cache {
				if oldest == "" || e.at.Before(at) {
					oldest, at = k, e.at
				}
			}
			delete(s.cache, oldest)
		}
		s.cache[key] = mediaInfoEntry{value: result, at: now}
		s.mu.Unlock()
		return result, nil
	}
	return mediaInfoResult{}, errors.New("no valid track data")
}
func (s *Server) torrentMediaInfo(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", 405)
		return
	}
	var payload struct {
		Hash  string `json:"hash"`
		Index *int   `json:"index"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&payload) != nil || payload.Index == nil || *payload.Index < 0 || *payload.Index > 100000 {
		writeJSON(w, 400, map[string]string{"error": "无效的种子文件"})
		return
	}
	hash := strings.ToLower(strings.TrimSpace(payload.Hash))
	if s.fixture && (hash == "fixture-sintel" || mediaInfoHash.MatchString(hash)) {
		writeJSON(w, 200, mediaInfoResult{Tracks: []mediaInfoTrack{{Type: "video", Codec: "h264", Width: 1920, Height: 1080}, {Type: "audio", Codec: "aac", Language: "eng", Channels: 2}, {Type: "audio", Codec: "ac3", Language: "zho", Channels: 6}, {Type: "subtitle", Codec: "subrip", Language: "zho"}}})
		return
	}
	if !mediaInfoHash.MatchString(hash) {
		writeJSON(w, 400, map[string]string{"error": "无效的种子哈希"})
		return
	}
	started := time.Now()
	result, err := s.mediaInfo.lookup(r.Context(), hash, *payload.Index)
	if err != nil {
		if r.Context().Err() != nil {
			log.Printf("torrent_media_info status=cancelled elapsed_ms=%d", time.Since(started).Milliseconds())
			return
		}
		if errors.Is(err, errMediaInfoBusy) {
			log.Printf("torrent_media_info status=busy elapsed_ms=%d", time.Since(started).Milliseconds())
			writeJSON(w, 409, map[string]string{"error": "已有媒体信息查询正在进行，请稍后重试"})
			return
		}
		var networkError net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &networkError) && networkError.Timeout()) {
			log.Printf("torrent_media_info status=timeout elapsed_ms=%d", time.Since(started).Milliseconds())
			writeJSON(w, 504, map[string]string{"error": "媒体信息服务分析超时，请重试；不影响正常播放", "code": "timeout"})
			return
		}
		log.Printf("torrent_media_info status=upstream_failure elapsed_ms=%d", time.Since(started).Milliseconds())
		writeJSON(w, 502, map[string]string{"error": "暂未获取到媒体信息，请重试；不影响正常播放"})
		return
	}
	log.Printf("torrent_media_info status=ok cached=%t elapsed_ms=%d", result.Cached, time.Since(started).Milliseconds())
	writeJSON(w, 200, result)
}
