package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html/template"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	qrcode "github.com/skip2/go-qrcode"
	"tv.flick.local/ui"
)

const phoneInputTTL = 5 * time.Minute

// This on-demand listener serves input only. The media/core API stays loopback.
type phoneInputService struct {
	mu       sync.Mutex
	current  *phoneInputSession
	server   *http.Server
	timer    *time.Timer
	findHost func() (string, error)
}

type phoneInputSession struct {
	ID        string    `json:"id"`
	Kind      string    `json:"kind"`
	URL       string    `json:"url"`
	ExpiresAt time.Time `json:"expiresAt"`
	MaxLength int       `json:"maxLength"`
	Value     string    `json:"value,omitempty"`
}

var phoneInputPage = template.Must(template.New("phone-input").Parse(string(ui.PhoneInputHTML)))

func phoneInputLimit(kind string) int {
	switch kind {
	case "movie", "tv":
		return 128
	case "torrent":
		return 16384
	}
	return 0
}

func phoneInputIP() (string, error) {
	interfaces, err := net.Interfaces()
	if err != nil {
		return "", fmt.Errorf("无法获取局域网地址，请确认设备已连接 Wi-Fi 或网线后重试")
	}
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, _ := iface.Addrs()
		for _, address := range addresses {
			ip, _, _ := net.ParseCIDR(address.String())
			if ip.To4() != nil && ip.IsPrivate() && !ip.IsLoopback() {
				return ip.String(), nil
			}
		}
	}
	return "", fmt.Errorf("请先将设备连接到局域网")
}

func (p *phoneInputService) stopLocked() {
	if p.timer != nil {
		p.timer.Stop()
		p.timer = nil
	}
	p.current = nil
	if p.server != nil {
		_ = p.server.Close()
		p.server = nil
	}
}

func (s *Server) ClosePhoneInput() {
	s.phoneInput.mu.Lock()
	defer s.phoneInput.mu.Unlock()
	s.phoneInput.stopLocked()
}

func (p *phoneInputService) create(kind, hostHint string) (phoneInputSession, error) {
	findHost := p.findHost
	if findHost == nil {
		findHost = phoneInputIP
	}
	host := strings.TrimSpace(hostHint)
	if host != "" {
		ip := net.ParseIP(host)
		if ip == nil || ip.To4() == nil || !(ip.IsPrivate() || ip.IsLinkLocalUnicast()) || ip.IsLoopback() {
			return phoneInputSession{}, fmt.Errorf("局域网地址不可用，请重新连接网络后重试")
		}
		host = ip.String()
	} else {
		var err error
		host, err = findHost()
		if err != nil {
			return phoneInputSession{}, err
		}
	}
	var secret [24]byte
	if _, err := rand.Read(secret[:]); err != nil {
		return phoneInputSession{}, fmt.Errorf("暂时无法创建二维码，请重试")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.stopLocked()
	listener, err := net.Listen("tcp4", net.JoinHostPort(host, "0"))
	if err != nil {
		return phoneInputSession{}, fmt.Errorf("手机输入服务暂时无法启动，请重试")
	}
	id := hex.EncodeToString(secret[:])
	port := listener.Addr().(*net.TCPAddr).Port
	session := phoneInputSession{
		ID: id, Kind: kind,
		URL:       "http://" + net.JoinHostPort(host, strconv.Itoa(port)) + "/input/" + id,
		ExpiresAt: time.Now().Add(phoneInputTTL), MaxLength: phoneInputLimit(kind),
	}
	p.current = &session
	p.server = &http.Server{Handler: http.HandlerFunc(p.servePhone), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 8 << 10}
	server := p.server
	go func() { _ = server.Serve(listener) }()
	p.timer = time.AfterFunc(phoneInputTTL, func() { p.cancel(id) })
	return session, nil
}

func (p *phoneInputService) cancel(id string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.current != nil && p.current.ID == id {
		p.stopLocked()
	}
}

func (p *phoneInputService) snapshot(id string) (phoneInputSession, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.current != nil && !time.Now().Before(p.current.ExpiresAt) {
		p.stopLocked()
	}
	if p.current == nil || p.current.ID != id {
		return phoneInputSession{}, false
	}
	return *p.current, true
}

func (s *Server) phoneInputAPI(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/phone-input")
	if path == "" && r.Method == http.MethodPost {
		var body struct {
			Kind       string `json:"kind"`
			LANAddress string `json:"lanAddress"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body) != nil || phoneInputLimit(body.Kind) == 0 {
			catalogError(w, 400, "请选择有效的手机输入类型")
			return
		}
		session, err := s.phoneInput.create(body.Kind, body.LANAddress)
		if err != nil {
			catalogError(w, 503, err.Error())
			return
		}
		writeJSON(w, 201, session)
		return
	}
	parts := strings.Split(strings.TrimPrefix(path, "/"), "/")
	if len(parts[0]) != 48 || len(parts) > 2 || (len(parts) == 2 && parts[1] != "qr") {
		catalogError(w, 404, "没有找到此手机输入窗口")
		return
	}
	if r.Method == http.MethodDelete && len(parts) == 1 {
		s.phoneInput.cancel(parts[0])
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodGet {
		catalogError(w, 405, "GET or DELETE required")
		return
	}
	session, ok := s.phoneInput.snapshot(parts[0])
	if !ok {
		catalogError(w, 410, "二维码已失效，请刷新")
		return
	}
	if len(parts) == 2 {
		png, err := qrcode.Encode(session.URL, qrcode.Medium, 320)
		if err != nil {
			catalogError(w, 500, "二维码生成失败，请刷新")
			return
		}
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(png)
		return
	}
	writeJSON(w, 200, session)
}

func (p *phoneInputService) servePhone(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
	// Only this token-scoped input page exists on the LAN listener.
	id := strings.TrimPrefix(r.URL.Path, "/input/")
	session, ok := p.snapshot(id)
	if !strings.HasPrefix(r.URL.Path, "/input/") || !ok {
		http.Error(w, "二维码已失效，请在电视上刷新", http.StatusGone)
		return
	}
	expectedHost := strings.TrimSuffix(strings.TrimPrefix(session.URL, "http://"), "/input/"+id)
	if r.Host != expectedHost || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+expectedHost) {
		http.Error(w, "此输入窗口不可用", http.StatusForbidden)
		return
	}
	if r.Method == http.MethodGet {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_ = phoneInputPage.Execute(w, session)
		return
	}
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Kind  string `json:"kind"`
		Value string `json:"value"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 68<<10)).Decode(&body) != nil {
		catalogError(w, 400, "内容不完整或过长，请重新输入")
		return
	}
	value := strings.TrimSpace(body.Value)
	if body.Kind != session.Kind || !utf8.ValidString(value) || value == "" || utf8.RuneCountInString(value) > session.MaxLength || strings.ContainsRune(value, 0) {
		catalogError(w, 400, "请输入有效内容")
		return
	}
	if session.Kind == "torrent" && !strings.HasPrefix(value, "magnet:") && !strings.HasPrefix(value, "https://") {
		catalogError(w, 400, "请粘贴 magnet 链接或 HTTPS .torrent 地址")
		return
	}
	if session.Kind != "torrent" && len(value) > 400 {
		catalogError(w, 400, "片名过长，请缩短后重试")
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.current == nil || p.current.ID != id || !time.Now().Before(p.current.ExpiresAt) {
		catalogError(w, 410, "二维码已失效，请在电视上刷新")
		return
	}
	if p.current.Value != "" {
		catalogError(w, 409, "已发送，请在电视上确认")
		return
	}
	p.current.Value = value
	writeJSON(w, 200, map[string]string{"status": "received"})
}
