package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	"tv.flick.local/desktop/mpvbridge"
)

var desktopTorrentID = regexp.MustCompile("^[a-fA-F0-9]{40}$")

func torrentPath(source string) (string, string, error) {
	u, err := url.Parse(source)
	if err != nil || u.IsAbs() || u.Host != "" || u.User != nil || u.Fragment != "" || u.RawPath != "" || !strings.HasPrefix(u.Path, "/api/torrent/media/") {
		return "", "", errors.New("无效的种子播放路径")
	}
	hash := strings.TrimPrefix(u.Path, "/api/torrent/media/")
	query, err := url.ParseQuery(u.RawQuery)
	if err != nil || !desktopTorrentID.MatchString(hash) || len(query) != 1 || len(query["index"]) != 1 {
		return "", "", errors.New("无效的种子或视频文件")
	}
	index, err := strconv.Atoi(query.Get("index"))
	if err != nil || index < 0 || index > 100000 {
		return "", "", errors.New("无效的视频文件编号")
	}
	return strings.ToLower(hash), fmt.Sprintf("/api/torrent/media/%s?index=%d", strings.ToLower(hash), index), nil
}
func desktopMPVLibrary() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	dir := filepath.Dir(exe)
	var path string
	switch runtime.GOOS {
	case "darwin":
		path = filepath.Join(dir, "..", "Frameworks", "mpv", runtime.GOARCH, "libmpv.2.dylib")
	case "windows":
		path = filepath.Join(dir, "mpv", "libmpv-2.dll")
	default:
		return "", errors.New("当前平台不支持桌面 libmpv")
	}
	path = filepath.Clean(path)
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return "", errors.New("当前安装包缺少桌面 libmpv 组件")
	}
	return path, nil
}
func (a *App) newNativeManager() {
	a.mpv = mpvbridge.NewManager(func(e mpvbridge.Event) { wailsruntime.EventsEmit(a.ctx, "flick:desktop-mpv", e) }, func(hash string) {
		a.mu.Lock()
		origin := a.coreURL
		a.mu.Unlock()
		if origin == "" || !desktopTorrentID.MatchString(hash) {
			return
		}
		client := http.Client{Timeout: 4 * time.Second}
		res, err := client.Post(origin+"/api/torrent/"+hash+"/release", "application/json", strings.NewReader("{}"))
		if err == nil {
			res.Body.Close()
		}
	})
}
func desktopMPVFixture() bool {
	return desktopMPVPreview == "1" && os.Getenv("FLICK_TV_FIXTURE") == "1"
}
func desktopMPVFixtureMedia() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	path := filepath.Join(filepath.Dir(exe), "mpv-preview-fixture.mkv")
	if runtime.GOOS == "darwin" {
		path = filepath.Join(filepath.Dir(exe), "..", "Resources", "mpv-preview-fixture.mkv")
	}
	path = filepath.Clean(path)
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return "", errors.New("当前预览包缺少合成测试视频")
	}
	return path, nil
}
func (a *App) DesktopMPVOpen(source, session string, at float64) error {
	if !mpvbridge.Supported() {
		return errors.New("当前安装包没有桌面 libmpv 播放组件")
	}
	if _, err := strconv.ParseUint(session, 10, 64); err != nil {
		return errors.New("无效的播放器会话")
	}
	hash, path, err := torrentPath(source)
	fixture := desktopMPVFixture() && source == "/api/torrent/media/fixture-sintel?index=5"
	if err != nil && !fixture {
		return err
	}
	if fixture {
		hash = "fixture-sintel"
	}
	library, err := desktopMPVLibrary()
	if err != nil {
		return err
	}
	a.mu.Lock()
	origin := a.coreURL
	closing := a.closing
	a.mu.Unlock()
	if closing || origin == "" || a.mpv == nil {
		return errors.New("播放器服务尚未就绪")
	}
	if at < 0 || at > 14*86400 {
		return errors.New("无效的观看进度")
	}
	media := origin + path
	if fixture {
		media, err = desktopMPVFixtureMedia()
		if err != nil {
			return err
		}
	}
	a.mpv.Open(session, hash, media, library, at)
	return nil
}
func (a *App) DesktopMPVCommand(session, name, value string) error {
	if a.mpv == nil {
		return errors.New("播放器服务尚未就绪")
	}
	if len(value) > 16384 || len(name) > 32 {
		return errors.New("无效的播放器指令")
	}
	return a.mpv.Command(session, name, value)
}
func (a *App) DesktopMPVClose(session, releaseHash string) {
	if a.mpv != nil {
		a.mpv.Close(session, strings.ToLower(releaseHash))
	}
}

// Only the explicitly launched offline preview intercepts translation.
// The production translator and Android path remain unchanged.
func desktopFixtureTranslate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	type cue struct {
		ID   string `json:"id"`
		Text string `json:"text"`
	}
	var req struct {
		Cues []cue `json:"cues"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&req); err != nil || len(req.Cues) > 64 {
		http.Error(w, "invalid fixture translation", 400)
		return
	}
	for i := range req.Cues {
		switch {
		case strings.Contains(req.Cues[i].Text, "TRACK 1"):
			req.Cues[i].Text = "合成译文：第一轨"
		case strings.Contains(req.Cues[i].Text, "TRACK 2"):
			req.Cues[i].Text = "合成译文：第二轨"
		default:
			req.Cues[i].Text = "合成测试译文"
		}
	}
	if strings.Contains(r.Header.Get("Accept"), "application/x-ndjson") {
		w.Header().Set("Content-Type", "application/x-ndjson")
		encoder := json.NewEncoder(w)
		_ = encoder.Encode(map[string]string{"type": "start"})
		for _, c := range req.Cues {
			_ = encoder.Encode(map[string]any{"type": "cue", "cue": c})
		}
		_ = encoder.Encode(map[string]string{"type": "done"})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"cues": req.Cues})
}
