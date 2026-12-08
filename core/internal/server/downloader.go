package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"time"
)

// downloaderSettings are stored in the app-private state file. The public API
// deliberately returns only whether credentials exist, never their values.
type downloaderSettings struct {
	Endpoint  string `json:"endpoint,omitempty"`
	Username  string `json:"username,omitempty"`
	Password  string `json:"password,omitempty"`
	Token     string `json:"token,omitempty"`
	Directory string `json:"directory,omitempty"`
}

func (c downloaderSettings) public() map[string]any {
	return map[string]any{
		"endpoint": c.Endpoint, "username": c.Username, "directory": c.Directory,
		"passwordConfigured": c.Password != "", "tokenConfigured": c.Token != "",
	}
}

func (d *diskState) migrateDownloaders() bool {
	if d.DownloaderProfiles == nil {
		d.DownloaderProfiles = make(map[string]downloaderSettings)
	}
	legacy := d.Downloaders
	if legacy == (downloaderSettings{}) {
		return false
	}
	client := d.Settings.DownloadClient
	// The old shared form could leave Aria2's endpoint selected as qBittorrent.
	if endpoint, err := url.Parse(legacy.Endpoint); err == nil && strings.TrimRight(endpoint.Path, "/") == "/jsonrpc" {
		client = "aria2"
	}
	if client != "aria2" && client != "qbittorrent" {
		if legacy.Token != "" && legacy.Password == "" && legacy.Username == "" {
			client = "aria2"
		} else {
			client = "qbittorrent"
		}
	}
	if _, exists := d.DownloaderProfiles[client]; !exists {
		profile := legacy
		if client == "aria2" {
			profile.Username, profile.Password = "", ""
		} else {
			profile.Token = ""
		}
		d.DownloaderProfiles[client] = profile
	}
	// Preserve credentials belonging to the other client without copying an
	// endpoint or directory whose previous owner can no longer be recovered.
	other := "aria2"
	credentials := downloaderSettings{Token: legacy.Token}
	if client == "aria2" {
		other = "qbittorrent"
		credentials = downloaderSettings{Username: legacy.Username, Password: legacy.Password}
	}
	if _, exists := d.DownloaderProfiles[other]; !exists && credentials != (downloaderSettings{}) {
		d.DownloaderProfiles[other] = credentials
	}
	d.Downloaders = downloaderSettings{}
	return true
}

func (d diskState) publicDownloaderProfiles() map[string]any {
	profiles := make(map[string]any)
	for _, client := range []string{"aria2", "qbittorrent"} {
		profiles[client] = d.DownloaderProfiles[client].public()
	}
	return profiles
}

func downloaderClient(r *http.Request, selected string) string {
	if client := r.URL.Query().Get("client"); client != "" {
		return client
	}
	return selected
}

func (s *Server) downloaderConfigAPI(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		s.mu.RLock()
		client := downloaderClient(r, s.state.Settings.DownloadClient)
		config := s.state.DownloaderProfiles[client].public()
		s.mu.RUnlock()
		if client != "aria2" && client != "qbittorrent" && client != "none" {
			downloaderError(w, http.StatusBadRequest, "不支持的下载器")
			return
		}
		writeJSON(w, http.StatusOK, config)
	case http.MethodPut:
		var input struct {
			Endpoint  *string `json:"endpoint"`
			Username  *string `json:"username"`
			Password  *string `json:"password"`
			Token     *string `json:"token"`
			Directory *string `json:"directory"`
			ClearAuth bool    `json:"clearAuth"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&input); err != nil {
			downloaderError(w, http.StatusBadRequest, "下载器设置无效")
			return
		}
		s.mu.Lock()
		client := downloaderClient(r, s.state.Settings.DownloadClient)
		if client != "aria2" && client != "qbittorrent" {
			s.mu.Unlock()
			downloaderError(w, http.StatusBadRequest, "请先选择下载器")
			return
		}
		previous := s.state.DownloaderProfiles[client]
		if input.Endpoint != nil {
			endpoint := strings.TrimSpace(*input.Endpoint)
			if endpoint != "" {
				validated, err := validateDownloaderEndpoint(endpoint)
				if err != nil {
					s.mu.Unlock()
					downloaderError(w, http.StatusBadRequest, err.Error())
					return
				}
				endpoint = validated
			}
			previous.Endpoint = endpoint
		}
		if input.Username != nil {
			previous.Username = strings.TrimSpace(*input.Username)
		}
		if input.Password != nil {
			previous.Password = *input.Password
		}
		if input.Token != nil {
			previous.Token = *input.Token
		}
		if input.ClearAuth {
			previous.Username = ""
			previous.Password = ""
			previous.Token = ""
		}
		if input.Directory != nil {
			previous.Directory = strings.TrimSpace(*input.Directory)
		}
		if client == "aria2" {
			previous.Username, previous.Password = "", ""
		} else {
			previous.Token = ""
		}
		if len(previous.Username) > 256 || len(previous.Password) > 1024 || len(previous.Token) > 1024 || len(previous.Directory) > 2048 {
			s.mu.Unlock()
			downloaderError(w, http.StatusBadRequest, "下载器设置长度超出限制")
			return
		}
		old := s.state.DownloaderProfiles
		profiles := make(map[string]downloaderSettings, len(old)+1)
		for key, value := range old {
			profiles[key] = value
		}
		profiles[client] = previous
		s.state.DownloaderProfiles = profiles
		if err := s.saveStateLocked(); err != nil {
			s.state.DownloaderProfiles = old
			s.mu.Unlock()
			downloaderError(w, http.StatusInternalServerError, "下载器设置未能保存")
			return
		}
		s.mu.Unlock()
		writeJSON(w, http.StatusOK, previous.public())
	default:
		downloaderError(w, http.StatusMethodNotAllowed, "需要使用 GET 或 PUT")
	}
}

func validateDownloaderEndpoint(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("请输入有效的 HTTP 或 HTTPS 下载器地址")
	}
	return strings.TrimRight(u.String(), "/"), nil
}

func (s *Server) configuredDownloader() (string, downloaderSettings) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	client := s.state.Settings.DownloadClient
	return client, s.state.DownloaderProfiles[client]
}

func (s *Server) testDownloaderAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		downloaderError(w, http.StatusMethodNotAllowed, "需要使用 POST")
		return
	}
	s.mu.RLock()
	client := downloaderClient(r, s.state.Settings.DownloadClient)
	config := s.state.DownloaderProfiles[client]
	s.mu.RUnlock()
	version, err := testDownloader(r.Context(), client, config)
	if err != nil {
		downloaderError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"client": client, "version": version})
}

func (s *Server) addDownloaderTaskAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		downloaderError(w, http.StatusMethodNotAllowed, "需要使用 POST")
		return
	}
	var input struct {
		Magnet string `json:"magnet"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 48<<10)).Decode(&input); err != nil || !validMagnet(input.Magnet) {
		downloaderError(w, http.StatusBadRequest, "无效的磁力链接")
		return
	}
	client, config := s.configuredDownloader()
	result, err := addDownloaderTask(r.Context(), client, config, input.Magnet)
	if err != nil {
		downloaderError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func downloaderError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func validMagnet(raw string) bool {
	if len(raw) < 20 || len(raw) > 32<<10 {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || !strings.EqualFold(u.Scheme, "magnet") {
		return false
	}
	for _, xt := range u.Query()["xt"] {
		if !strings.HasPrefix(strings.ToLower(xt), "urn:btih:") {
			continue
		}
		hash := strings.ToLower(strings.TrimPrefix(strings.ToLower(xt), "urn:btih:"))
		if len(hash) == 40 && strings.Trim(hash, "0123456789abcdef") == "" {
			return true
		}
		if len(hash) == 32 && strings.Trim(hash, "abcdefghijklmnopqrstuvwxyz234567") == "" {
			return true
		}
	}
	return false
}

func downloaderHTTPClient() *http.Client {
	return &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func validateDownloaderConfig(client string, config downloaderSettings) error {
	if client != "qbittorrent" && client != "aria2" {
		return errors.New("请先在设置中选择下载器")
	}
	if config.Endpoint == "" {
		return errors.New("请先在设置中填写下载器地址")
	}
	if _, err := validateDownloaderEndpoint(config.Endpoint); err != nil {
		return err
	}
	return nil
}

func testDownloader(ctx context.Context, client string, config downloaderSettings) (string, error) {
	if err := validateDownloaderConfig(client, config); err != nil {
		return "", err
	}
	switch client {
	case "qbittorrent":
		body, err := qbittorrentRequest(ctx, config, http.MethodGet, "/api/v2/app/version", nil)
		if err != nil {
			return "", err
		}
		version := strings.TrimSpace(string(body))
		if version == "" {
			return "", errors.New("qBittorrent 没有返回版本信息")
		}
		return version, nil
	case "aria2":
		var result struct {
			Version string `json:"version"`
		}
		if err := aria2Call(ctx, config, "aria2.getVersion", nil, &result); err != nil {
			return "", err
		}
		if result.Version == "" {
			return "", errors.New("Aria2 没有返回版本信息")
		}
		return result.Version, nil
	default:
		return "", errors.New("不支持的下载器")
	}
}

func addDownloaderTask(ctx context.Context, client string, config downloaderSettings, magnet string) (map[string]string, error) {
	if err := validateDownloaderConfig(client, config); err != nil {
		return nil, err
	}
	switch client {
	case "qbittorrent":
		form := url.Values{"urls": {magnet}}
		if config.Directory != "" {
			form.Set("savepath", config.Directory)
		}
		body, err := qbittorrentRequest(ctx, config, http.MethodPost, "/api/v2/torrents/add", strings.NewReader(form.Encode()))
		if err != nil {
			return nil, err
		}
		if strings.EqualFold(strings.TrimSpace(string(body)), "fails.") {
			return nil, errors.New("qBittorrent 未接受该磁力链接")
		}
		return map[string]string{"client": client, "status": "submitted"}, nil
	case "aria2":
		options := map[string]string{}
		if config.Directory != "" {
			options["dir"] = config.Directory
		}
		var gid string
		params := []any{[]string{magnet}}
		if len(options) > 0 {
			params = append(params, options)
		}
		if err := aria2Call(ctx, config, "aria2.addUri", params, &gid); err != nil {
			return nil, err
		}
		if gid == "" {
			return nil, errors.New("Aria2 没有创建下载任务")
		}
		return map[string]string{"client": client, "status": "submitted", "taskId": gid}, nil
	default:
		return nil, errors.New("不支持的下载器")
	}
}

func qbittorrentRequest(ctx context.Context, config downloaderSettings, method, apiPath string, body io.Reader) ([]byte, error) {
	base, err := validateDownloaderEndpoint(config.Endpoint)
	if err != nil {
		return nil, err
	}
	jar, _ := cookiejar.New(nil)
	client := downloaderHTTPClient()
	client.Jar = jar
	if config.Username != "" || config.Password != "" {
		form := url.Values{"username": {config.Username}, "password": {config.Password}}
		request, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/v2/auth/login", strings.NewReader(form.Encode()))
		if err != nil {
			return nil, errors.New("无法连接 qBittorrent")
		}
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		request.Header.Set("Referer", base+"/")
		response, err := client.Do(request)
		if err != nil {
			return nil, downloaderTransportError("qBittorrent", err)
		}
		loginBody, readErr := io.ReadAll(io.LimitReader(response.Body, 4096))
		response.Body.Close()
		if readErr != nil || response.StatusCode != http.StatusOK || strings.EqualFold(strings.TrimSpace(string(loginBody)), "fails.") {
			return nil, errors.New("qBittorrent 登录失败，请检查地址和账号密码")
		}
	}
	request, err := http.NewRequestWithContext(ctx, method, base+apiPath, body)
	if err != nil {
		return nil, errors.New("无法创建 qBittorrent 请求")
	}
	if body != nil {
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	request.Header.Set("Referer", base+"/")
	response, err := client.Do(request)
	if err != nil {
		return nil, downloaderTransportError("qBittorrent", err)
	}
	defer response.Body.Close()
	data, readErr := io.ReadAll(io.LimitReader(response.Body, 16<<10))
	if readErr != nil {
		return nil, errors.New("读取 qBittorrent 响应失败")
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("qBittorrent 返回 HTTP %d，请检查 Web API 设置", response.StatusCode)
	}
	return data, nil
}

func aria2Call(ctx context.Context, config downloaderSettings, method string, args []any, result any) error {
	endpoint, err := validateDownloaderEndpoint(config.Endpoint)
	if err != nil {
		return err
	}
	u, _ := url.Parse(endpoint)
	if u.Path == "" || u.Path == "/" {
		u.Path = "/jsonrpc"
		endpoint = u.String()
	}
	params := make([]any, 0, len(args)+1)
	if config.Token != "" {
		params = append(params, "token:"+config.Token)
	}
	params = append(params, args...)
	payload, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": "flick", "method": method, "params": params})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(payload)))
	if err != nil {
		return errors.New("无法创建 Aria2 RPC 请求")
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := downloaderHTTPClient().Do(request)
	if err != nil {
		return downloaderTransportError("Aria2", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("Aria2 RPC 返回 HTTP %d", response.StatusCode)
	}
	var envelope struct {
		Result json.RawMessage `json:"result"`
		Error  *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&envelope); err != nil {
		return errors.New("无法读取 Aria2 RPC 响应")
	}
	if envelope.Error != nil {
		return fmt.Errorf("Aria2 RPC 错误 %d：%s", envelope.Error.Code, envelope.Error.Message)
	}
	if len(envelope.Result) == 0 || string(envelope.Result) == "null" {
		return errors.New("Aria2 RPC 没有返回结果")
	}
	if err := json.Unmarshal(envelope.Result, result); err != nil {
		return errors.New("Aria2 RPC 返回格式无效")
	}
	return nil
}

func downloaderTransportError(name string, err error) error {
	if errors.Is(err, context.DeadlineExceeded) {
		return fmt.Errorf("连接 %s 超时，请检查地址和网络", name)
	}
	return fmt.Errorf("连接 %s 失败，请检查地址、服务和网络", name)
}
