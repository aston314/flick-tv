package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const onlineUserAgent = "Mozilla/5.0 (Android 11; SHIELD Android TV) AppleWebKit/537.36 Chrome/120 Safari/537.36"

type onlineService struct {
	base   string
	client *http.Client
}

func newOnlineService() onlineService {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ForceAttemptHTTP2 = true
	transport.ResponseHeaderTimeout = 30 * time.Second
	return onlineService{base: "https://vidsrc.party", client: &http.Client{Transport: transport, Timeout: 35 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}}
}

type onlineJob struct {
	ID     string `json:"jobId"`
	Status string `json:"status"`
	Result struct {
		File struct {
			Playlist string `json:"playlist"`
			Stream   string `json:"stream"`
			Playback string `json:"playback"`
			MIME     string `json:"mime"`
		} `json:"file"`
	} `json:"result"`
}

type onlinePlayback struct {
	Source   string            `json:"source"`
	Headers  map[string]string `json:"headers"`
	Format   string            `json:"format"`
	Player   string            `json:"player"`
	Provider string            `json:"provider"`
}

func (s *onlineService) get(ctx context.Context, path, referer string) (onlineJob, error) {
	var job onlineJob
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.base+path, nil)
	if err != nil {
		return job, errors.New("无法创建播放请求")
	}
	req.Header.Set("Referer", referer)
	req.Header.Set("User-Agent", onlineUserAgent)
	req.Header.Set("Accept", "*/*")
	resp, err := s.client.Do(req)
	if err != nil {
		return job, errors.New("在线视频连接失败，请重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return job, fmt.Errorf("在线视频服务返回 HTTP %d", resp.StatusCode)
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&job); err != nil {
		return job, errors.New("在线视频响应无效")
	}
	return job, nil
}

func (s *onlineService) resolve(ctx context.Context, identity sourceIdentity) (onlinePlayback, error) {
	ctx, cancel := context.WithTimeout(ctx, 70*time.Second)
	defer cancel()
	path := identity.Kind + "/" + strconv.Itoa(identity.TMDBID)
	if identity.Kind == "tv" {
		path += "/" + strconv.Itoa(*identity.Season) + "/" + strconv.Itoa(*identity.Episode)
	}
	referer := s.base + "/" + path
	job, err := s.get(ctx, "/api/play/"+path+"?async=1&wait=1", referer)
	for err == nil && job.Status == "running" {
		if job.ID == "" || len(job.ID) > 128 {
			return onlinePlayback{}, errors.New("在线视频任务无效")
		}
		select {
		case <-ctx.Done():
			return onlinePlayback{}, errors.New("在线视频准备超时，请重试")
		case <-time.After(250 * time.Millisecond):
		}
		job, err = s.get(ctx, "/api/jobs/"+url.PathEscape(job.ID)+"?wait=1", referer)
	}
	if err != nil {
		return onlinePlayback{}, err
	}
	if job.Status != "ready" {
		return onlinePlayback{}, errors.New("暂时没有可用的在线视频，请重试或选择种子")
	}
	file := job.Result.File
	raw := file.Playlist
	if raw == "" {
		raw = file.Stream
	}
	base, _ := url.Parse(s.base)
	media, err := url.Parse(raw)
	if err != nil || raw == "" {
		return onlinePlayback{}, errors.New("没有取得视频播放地址")
	}
	media = base.ResolveReference(media)
	if media.Scheme != base.Scheme || media.Host != base.Host || media.User != nil || !strings.HasPrefix(media.Path, "/v/") || !strings.HasSuffix(media.Path, "/stream") || file.Playback != "hls" {
		return onlinePlayback{}, errors.New("在线视频格式暂不支持")
	}
	return onlinePlayback{Source: media.String(), Headers: map[string]string{"Referer": referer, "User-Agent": onlineUserAgent, "Accept": "*/*"}, Format: "hls", Player: "media3", Provider: "Brelix"}, nil
}

func (s *Server) resolveOnline(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		catalogError(w, 405, "POST required")
		return
	}
	var identity sourceIdentity
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&identity) != nil || identity.TMDBID <= 0 || (identity.Kind != "movie" && identity.Kind != "tv") {
		catalogError(w, 400, "无效的影片标识")
		return
	}
	if identity.Kind == "tv" && (identity.Season == nil || identity.Episode == nil || *identity.Season < 0 || *identity.Season > 10000 || *identity.Episode < 1 || *identity.Episode > 10000) {
		catalogError(w, 400, "请选择季和集")
		return
	}
	if identity.Kind == "movie" && (identity.Season != nil || identity.Episode != nil) {
		catalogError(w, 400, "电影不包含季集参数")
		return
	}
	if s.fixture {
		writeJSON(w, 200, onlinePlayback{Source: "/ui/assets/fixture.mp4", Format: "mp4", Player: "media3", Provider: "Brelix"})
		return
	}
	result, err := s.online.resolve(r.Context(), identity)
	if err != nil {
		catalogError(w, 502, err.Error())
		return
	}
	writeJSON(w, 200, result)
}
