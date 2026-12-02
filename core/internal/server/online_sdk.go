package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
)

// Explicitly enabled sites only. The SDK's remote catalog is not a product list.
func (s *onlineService) resolveHexa(ctx context.Context, identity sourceIdentity) (onlineSources, error) {
	result := onlineSources{Provider: "Hexa", ProviderID: "hexa", Items: []onlinePlayback{}}
	path := "/api/hexa/" + identity.Kind + "/" + strconv.Itoa(identity.TMDBID)
	if identity.Kind == "tv" {
		path += "/" + strconv.Itoa(*identity.Season) + "/" + strconv.Itoa(*identity.Episode)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.sdkBase+path, nil)
	if err != nil {
		return result, errors.New("无法创建 Hexa 播放请求")
	}
	req.Header.Set("Accept", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return result, errors.New("Hexa 连接超时或暂时不可用，请重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return result, errors.New("Hexa 暂无可用资源，请稍后重试")
	}
	var body struct {
		OK      bool `json:"ok"`
		Streams []struct {
			URL     string            `json:"url"`
			Type    string            `json:"type"`
			Label   string            `json:"label"`
			Headers map[string]string `json:"headers"`
		} `json:"streams"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&body) != nil || !body.OK {
		return result, errors.New("Hexa 响应无效，请重试")
	}
	seen := map[string]bool{}
	for _, stream := range body.Streams {
		if len(result.Items) >= 8 {
			break
		}
		media, err := validOnlineMediaURL(stream.URL)
		if err != nil || seen[media] || (stream.Type != "hls" && stream.Type != "mp4" && stream.Type != "dash") {
			continue
		}
		seen[media] = true
		headers := map[string]string{}
		for key, value := range stream.Headers {
			switch strings.ToLower(key) {
			case "referer", "origin", "user-agent", "accept", "accept-language":
				if len(value) <= 8192 && !strings.ContainsAny(value, "\r\n") {
					headers[http.CanonicalHeaderKey(key)] = value
				}
			}
		}
		name := strings.TrimSpace(strings.TrimPrefix(stream.Label, "Hexa - "))
		if name == "" || len(name) > 80 {
			name = "线路 " + strconv.Itoa(len(result.Items)+1)
		}
		result.Items = append(result.Items, onlinePlayback{ID: "hexa-" + strconv.Itoa(len(result.Items)), Name: name, Source: media, Headers: headers, Format: stream.Type, Player: "media3"})
	}
	if len(result.Items) == 0 {
		return result, errors.New("Hexa 暂无可用资源")
	}
	// Some SDK entries claim MP4 but actually return HLS. Inspect metadata only.
	s.inspectQualities(ctx, result.Items)
	return result, nil
}
