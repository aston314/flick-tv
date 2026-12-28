package mpvbridge

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Event struct {
	Name    string `json:"name"`
	Detail  string `json:"detail"`
	Session string `json:"session"`
}
type command struct{ name, value string }
type session struct {
	identity, hash  string
	source, library string
	start           float64
	commands        chan command
	stop, done      chan struct{}
	stopOnce        sync.Once
	release         bool
}
type Manager struct {
	mu           sync.Mutex
	active, last *session
	emit         func(Event)
	release      func(string)
}

func NewManager(emit func(Event), release func(string)) *Manager {
	return &Manager{emit: emit, release: release}
}
func (m *Manager) Open(identity, hash, source, library string, start float64) {
	s := &session{identity: identity, hash: hash, source: source, library: library, start: start, commands: make(chan command, 64), stop: make(chan struct{}), done: make(chan struct{})}
	m.mu.Lock()
	previous := m.last
	if m.active != nil {
		m.active.stopOnce.Do(func() { close(m.active.stop) })
	}
	m.active = s
	m.last = s
	m.mu.Unlock()
	go func() {
		defer close(s.done)
		defer func() {
			m.mu.Lock()
			release := s.release
			if m.active == s {
				m.active = nil
				// A player that failed before explicit close still owns the
				// TorrServer read lease and must release it before replacement.
				release = true
			}
			m.mu.Unlock()
			if release && m.release != nil {
				m.release(s.hash)
			}
		}()
		if previous != nil {
			<-previous.done
		}
		select {
		case <-s.stop:
			return
		default:
		}
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		m.run(s)
	}()
}
func (m *Manager) Close(identity, releaseHash string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.active == nil || m.active.identity != identity {
		return
	}
	s := m.active
	m.active = nil
	if releaseHash == s.hash {
		s.release = true
	}
	s.stopOnce.Do(func() { close(s.stop) })
}
func (m *Manager) Shutdown() {
	m.mu.Lock()
	s := m.active
	m.active = nil
	if s != nil {
		s.stopOnce.Do(func() { close(s.stop) })
	}
	m.mu.Unlock()
}
func (m *Manager) Command(identity, name, value string) error {
	m.mu.Lock()
	s := m.active
	m.mu.Unlock()
	if s == nil || s.identity != identity {
		return nil
	}
	select {
	case <-s.stop:
		return nil
	case s.commands <- command{name, value}:
		return nil
	default:
		return fmt.Errorf("播放器操作繁忙")
	}
}
func (m *Manager) send(s *session, name string, value any) {
	select {
	case <-s.stop:
		return
	default:
	}
	text, ok := value.(string)
	if !ok {
		raw, err := json.Marshal(value)
		if err != nil {
			return
		}
		text = string(raw)
	}
	if m.emit != nil {
		m.emit(Event{Name: name, Detail: text, Session: s.identity})
	}
}
func number(text string) (float64, bool) {
	f, e := strconv.ParseFloat(text, 64)
	return f, e == nil && !math.IsNaN(f) && !math.IsInf(f, 0)
}
func scalar(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }
func integer(text string) int { n, _ := strconv.Atoi(text); return n }
func yes(s string) bool       { return s == "yes" || s == "true" || s == "1" }
func bitmap(codec string) bool {
	c := strings.ToLower(codec)
	return strings.Contains(c, "pgs") || strings.Contains(c, "dvd_subtitle") || strings.Contains(c, "dvb_subtitle") || strings.Contains(c, "xsub")
}
func bounded(n, limit int) int {
	if n < 0 {
		return 0
	}
	if n > limit {
		return limit
	}
	return n
}

type propertyReader interface{ Get(string) string }

func metadata(e propertyReader) ([]map[string]any, []map[string]any) {
	tracks := make([]map[string]any, 0)
	for i := 0; i < bounded(integer(e.Get("track-list/count")), 128); i++ {
		base := fmt.Sprintf("track-list/%d/", i)
		kind := e.Get(base + "type")
		if kind != "audio" && kind != "sub" {
			continue
		}
		codec := e.Get(base + "codec")
		tracks = append(tracks, map[string]any{"id": integer(e.Get(base + "id")), "sourceId": integer(e.Get(base + "src-id")), "type": kind,
			"title": e.Get(base + "title"), "language": e.Get(base + "lang"), "codec": codec, "image": kind == "sub" && bitmap(codec),
			"forced": yes(e.Get(base + "forced")), "hearingImpaired": yes(e.Get(base + "hearing-impaired")),
			"default": yes(e.Get(base + "default")), "selected": yes(e.Get(base + "selected"))})
	}
	chapters := make([]map[string]any, 0)
	for i := 0; i < bounded(integer(e.Get("chapter-list/count")), 1000); i++ {
		base := fmt.Sprintf("chapter-list/%d/", i)
		if at, ok := number(e.Get(base + "time")); ok {
			chapters = append(chapters, map[string]any{"title": e.Get(base + "title"), "time": at})
		}
	}
	return tracks, chapters
}

type cue struct {
	Text      string   `json:"text"`
	Secondary string   `json:"secondary"`
	TrackID   int      `json:"trackId"`
	Token     string   `json:"token"`
	Start     *float64 `json:"start,omitempty"`
	End       *float64 `json:"end,omitempty"`
}

func readCue(e propertyReader, id int, token string) cue {
	c := cue{Text: e.Get("sub-text"), Secondary: e.Get("secondary-sub-text"), TrackID: id, Token: token}
	start, sok := number(e.Get("sub-start"))
	end, eok := number(e.Get("sub-end"))
	if sok && eok && end > start {
		c.Start = &start
		c.End = &end
	}
	if len(c.Text) > 8800 {
		c.Text = ""
	}
	if len(c.Secondary) > 8800 {
		c.Secondary = ""
	}
	return c
}

type timedCue struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Text  string  `json:"text"`
}

func bufferedCues(raw string, at float64) []timedCue {
	rows := []timedCue{}
	result := []timedCue{}
	if len(raw) > 2*1024*1024 || json.Unmarshal([]byte(raw), &rows) != nil {
		return result
	}
	for _, c := range rows {
		if len(result) == 256 {
			break
		}
		if c.End > c.Start && c.End >= at-15 && c.Start <= at+90 && c.Text != "" && len(c.Text) <= 8800 {
			result = append(result, c)
		}
	}
	return result
}

type selection struct {
	ID    int    `json:"id"`
	Image bool   `json:"image"`
	Token string `json:"token"`
}
type commandEngine interface {
	propertyReader
	Set(string, string) error
	Command(...string) error
}
type controller struct {
	e                             commandEngine
	emit                          func(string, any)
	sub                           selection
	lastCue, blockedCue           string
	lastValues                    map[string]string
	lastPhase                     string
	firstFrame, loaded, restarted bool
}

func (c *controller) publishMetadata() {
	tracks, chapters := metadata(c.e)
	c.emit("tracks", tracks)
	c.emit("chapters", chapters)
	w, h := integer(c.e.Get("width")), integer(c.e.Get("height"))
	if w > 0 && h > 0 {
		c.emit("video-size", map[string]int{"width": w, "height": h})
	}
}
func (c *controller) phase(phase string) {
	if c.lastPhase != phase {
		c.lastPhase = phase
		c.emit(phase, "")
	}
}
func (c *controller) update(rendered bool) {
	if !c.loaded {
		return
	}
	if c.lastValues == nil {
		c.lastValues = make(map[string]string)
	}
	for _, name := range []string{"duration", "time-pos", "speed", "volume"} {
		if value, ok := number(c.e.Get(name)); ok {
			raw := scalar(value)
			if c.lastValues[name] == raw {
				continue
			}
			c.lastValues[name] = raw
			if name == "time-pos" {
				c.emit("time", value)
			} else {
				c.emit(name, value)
			}
		}
	}
	muted := yes(c.e.Get("mute"))
	rawMute := strconv.FormatBool(muted)
	if c.lastValues["mute"] != rawMute {
		c.lastValues["mute"] = rawMute
		c.emit("muted", muted)
	}
	if c.firstFrame && yes(c.e.Get("eof-reached")) {
		c.phase("ended")
		return
	}
	seeking := yes(c.e.Get("seeking"))
	if seeking {
		c.phase("seeking")
	} else if yes(c.e.Get("paused-for-cache")) {
		c.phase("buffering")
	} else if yes(c.e.Get("pause")) {
		c.phase("paused")
	} else if c.restarted {
		if c.lastPhase == "buffering" {
			c.emit("cache-ready", "")
		}
		c.phase("playing")
	}
	if !c.firstFrame && c.restarted && rendered && integer(c.e.Get("width")) > 0 {
		c.firstFrame = true
		c.emit("first-frame", "")
	}
	if c.restarted && !seeking && c.sub.ID >= 0 && !c.sub.Image && integer(c.e.Get("sid")) == c.sub.ID {
		current := readCue(c.e, c.sub.ID, c.sub.Token)
		key := cueIdentity(current)
		if c.blockedCue != "" && c.blockedCue == key {
			return
		}
		c.blockedCue = ""
		raw, _ := json.Marshal(current)
		if string(raw) != c.lastCue {
			c.lastCue = string(raw)
			c.emit("subtitle-cue", current)
		}
	}
}
func cueIdentity(value cue) string {
	value.TrackID = 0
	value.Token = ""
	raw, _ := json.Marshal(value)
	return string(raw)
}
func decodeFloat(raw string, min, max float64) (string, error) {
	var f float64
	if json.Unmarshal([]byte(raw), &f) != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return "", fmt.Errorf("invalid number")
	}
	return scalar(math.Max(min, math.Min(max, f))), nil
}
func decodeFlag(raw string) (string, error) {
	var b bool
	if json.Unmarshal([]byte(raw), &b) != nil {
		return "", fmt.Errorf("invalid flag")
	}
	if b {
		return "yes", nil
	}
	return "no", nil
}
func (c *controller) command(cmd command) error {
	switch cmd.name {
	case "toggle":
		return c.e.Command("cycle", "pause")
	case "speed", "volume", "seek":
		min, max := 0.0, 100.0
		if cmd.name == "speed" {
			min, max = .25, 3
		}
		if cmd.name == "seek" {
			max = 86400 * 14
		}
		val, e := decodeFloat(cmd.value, min, max)
		if e != nil {
			return e
		}
		if cmd.name == "seek" {
			c.restarted = false
			c.phase("seeking")
			c.lastCue = ""
			c.blockedCue = ""
			c.emit("subtitle-cue", cue{TrackID: c.sub.ID, Token: c.sub.Token})
			return c.e.Command("seek", val, "absolute+exact")
		}
		return c.e.Set(cmd.name, val)
	case "mute", "pause", "repeat":
		flag, e := decodeFlag(cmd.value)
		if e != nil {
			return e
		}
		if cmd.name == "repeat" {
			if flag == "yes" {
				flag = "inf"
			}
			return c.e.Set("loop-file", flag)
		}
		return c.e.Set(cmd.name, flag)
	case "audio":
		var id int
		if json.Unmarshal([]byte(cmd.value), &id) != nil || id < 0 {
			return fmt.Errorf("invalid audio track")
		}
		if err := c.e.Set("aid", strconv.Itoa(id)); err != nil {
			return err
		}
		c.publishMetadata()
		return nil
	case "subtitle":
		var s selection
		if json.Unmarshal([]byte(cmd.value), &s) != nil || s.ID < -1 || s.ID > 100000 || len(s.Token) > 200 {
			return fmt.Errorf("invalid subtitle")
		}
		// A sid update can precede the decoder's next text property.
		// Do not relabel a previously displayed cue as the new track.
		if c.sub.ID >= 0 && c.sub.ID != s.ID {
			old := readCue(c.e, c.sub.ID, c.sub.Token)
			if old.Text != "" || old.Secondary != "" {
				c.blockedCue = cueIdentity(old)
			}
		}
		// Hide old image subtitle immediately before changing tracks.
		if err := c.e.Set("sub-visibility", "no"); err != nil {
			return err
		}
		id := "no"
		if s.ID >= 0 {
			id = strconv.Itoa(s.ID)
		}
		if err := c.e.Set("sid", id); err != nil {
			return err
		}
		c.sub = s
		c.lastCue = ""
		c.emit("subtitle-cue", cue{TrackID: s.ID, Token: s.Token})
		if s.ID >= 0 && s.Image {
			return c.e.Set("sub-visibility", "yes")
		}
		return nil
	case "subtitle-buffer":
		if c.sub.ID < 0 || c.sub.Image {
			return nil
		}
		if at, ok := number(c.e.Get("time-pos")); ok {
			c.emit("subtitle-buffer", map[string]any{"trackId": c.sub.ID, "token": c.sub.Token, "cues": bufferedCues(c.e.Get("sub-lines"), at)})
		}
		return nil
	case "buffer-status":
		if at, ok := number(c.e.Get("time-pos")); ok {
			value := map[string]float64{"positionSeconds": at}
			if secs, has := number(c.e.Get("demuxer-cache-duration")); has && secs >= 0 {
				value["bufferSeconds"] = secs
			}
			c.emit("buffer-status", value)
		}
		return nil
	case "ab-loop":
		var v struct{ A, B *float64 }
		if json.Unmarshal([]byte(cmd.value), &v) != nil {
			return fmt.Errorf("invalid loop")
		}
		a, b := "no", "no"
		if v.A != nil {
			a = scalar(*v.A)
		}
		if v.B != nil {
			b = scalar(*v.B)
		}
		if err := c.e.Set("ab-loop-a", a); err != nil {
			return err
		}
		return c.e.Set("ab-loop-b", b)
	default:
		return fmt.Errorf("unsupported desktop playback command")
	}
}

// The AppKit WebView can be detached briefly during fullscreen transitions.
var nativeWindowNotReady = errors.New("Native WebView window not ready")
var nativeWindowCancelled = errors.New("Native playback cancelled")

// Retry only the typed transient window-attachment failure, not missing
// libraries, renderer errors, bad media or any other init error. Open cleans
// up a failed engine. The old session's cancellation interrupts the wait.
func openWithWindowRetry(open func() (*Engine, error), stop <-chan struct{}, timeout, interval time.Duration) (*Engine, error) {
	deadline := time.Now().Add(timeout)
	for {
		select {
		case <-stop:
			return nil, nativeWindowCancelled
		default:
		}
		e, err := open()
		if err == nil {
			select {
			case <-stop:
				e.Close()
				return nil, nativeWindowCancelled
			default:
				return e, nil
			}
		}
		if !errors.Is(err, nativeWindowNotReady) {
			return nil, err
		}
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return nil, err
		}
		wait := interval
		if remaining < wait {
			wait = remaining
		}
		timer := time.NewTimer(wait)
		select {
		case <-stop:
			timer.Stop()
			return nil, nativeWindowCancelled
		case <-timer.C:
		}
	}
}

func (m *Manager) run(s *session) {
	m.send(s, "preparing", "")
	e, err := openWithWindowRetry(func() (*Engine, error) {
		return Open(s.library, false, s.start)
	}, s.stop, 2500*time.Millisecond, 100*time.Millisecond)
	if err != nil {
		if errors.Is(err, nativeWindowCancelled) {
			return
		}
		if errors.Is(err, nativeWindowNotReady) {
			m.send(s, "failed", "桌面播放窗口暂未就绪，请重试")
		} else {
			m.send(s, "failed", "桌面 libmpv 初始化失败："+err.Error())
		}
		return
	}
	defer e.Close()
	if err = e.Command("loadfile", s.source, "replace"); err != nil {
		m.send(s, "failed", "无法打开种子视频")
		return
	}
	c := controller{e: e, emit: func(n string, v any) { m.send(s, n, v) }, sub: selection{ID: -1}}
	pump := time.NewTicker(25 * time.Millisecond)
	defer pump.Stop()
	update := time.NewTicker(250 * time.Millisecond)
	defer update.Stop()
	for {
		select {
		case <-s.stop:
			return
		case cmd := <-s.commands:
			if err = c.command(cmd); err != nil {
				m.send(s, "command-error", "播放器操作未完成，请重试")
			}
		case <-pump.C:
			e.Pump()
			for range 32 {
				id, reason, code := e.Event()
				if id == 0 {
					break
				}
				switch id {
				case 1:
					m.send(s, "failed", "libmpv 已关闭")
					return
				case 5:
					if code < 0 {
						m.send(s, "command-error", "播放器操作未完成，请重试")
					}
				case 7:
					if reason == 0 {
						c.phase("ended")
					} else if reason == 4 || code < 0 {
						m.send(s, "failed", fmt.Sprintf("libmpv 无法播放此视频（错误 %d）", code))
						return
					}
				case 8:
					c.loaded = true
					c.publishMetadata()
				case 17:
					if c.loaded {
						c.publishMetadata()
					}
				case 20:
					c.restarted = false
					c.phase("seeking")
				case 21:
					c.restarted = true
					c.emit("cache-ready", "")
				}
			}
		case <-update.C:
			if c.lastPhase != "ended" {
				c.update(e.Rendered())
			}
		}
	}
}
