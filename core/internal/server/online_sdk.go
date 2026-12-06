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
		return result, onlineConnectionError("Hexa", err)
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
	for streamIndex, stream := range body.Streams {
		if len(result.Items) >= 8 {
			break
		}
		name := strings.TrimSpace(stream.Label)
		const labelPrefix = "Hexa - "
		if len(name) >= len(labelPrefix) && strings.EqualFold(name[:len(labelPrefix)], labelPrefix) {
			name = strings.TrimSpace(name[len(labelPrefix):])
		}
		// Charlie currently fails with HTTP 502 on the tested TV device. Keep
		// its slot excluded and retain source indices so stale Charlie IDs do
		// not silently select a different line after filtering.
		if strings.EqualFold(name, "charlie") {
			continue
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
		if name == "" || len(name) > 80 {
			name = "线路 " + strconv.Itoa(len(result.Items)+1)
		}
		item := onlinePlayback{ID: "hexa-" + strconv.Itoa(streamIndex), Name: name, Source: media, Headers: headers, Format: inferOnlineFormat(media, stream.Type), Player: "media3"}
		result.Items = append(result.Items, item)
		if strings.EqualFold(name, "alpha") {
			result.DefaultLineID = item.ID
		}
	}
	if len(result.Items) == 0 {
		return result, errors.New("Hexa 暂无可用资源")
	}
	return result, nil
}
