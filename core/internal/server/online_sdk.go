package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
)

// Explicitly enabled sites only. The SDK's remote catalog is not a product list.
func (s *onlineService) resolveHexa(ctx context.Context, identity sourceIdentity) (onlineSources, error) {
	return s.resolveSDK(ctx, identity, "hexa", "Hexa", "alpha")
}

func (s *onlineService) resolveCinejoy(ctx context.Context, identity sourceIdentity) (onlineSources, error) {
	return s.resolveSDK(ctx, identity, "cinejoy", "Cinejoy", "nebula")
}

func (s *onlineService) resolveSDK(ctx context.Context, identity sourceIdentity, provider, providerName, preferredLine string) (onlineSources, error) {
	result := onlineSources{Provider: providerName, ProviderID: provider, Items: []onlinePlayback{}}
	path := "/api/" + provider + "/" + identity.Kind + "/" + strconv.Itoa(identity.TMDBID)
	if identity.Kind == "tv" {
		path += "/" + strconv.Itoa(*identity.Season) + "/" + strconv.Itoa(*identity.Episode)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.sdkBase+path, nil)
	if err != nil {
		return result, errors.New("无法创建 " + providerName + " 播放请求")
	}
	req.Header.Set("Accept", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return result, onlineConnectionError(providerName, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return result, errors.New(providerName + " 暂无可用资源，请稍后重试")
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
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&body); err != nil {
		if onlineRequestTimedOut(err) || ctx.Err() != nil {
			return result, onlineConnectionError(providerName, err)
		}
		return result, errors.New(providerName + " 响应无效，请重试")
	}
	if !body.OK {
		return result, errors.New(providerName + " 响应无效，请重试")
	}
	seen := map[string]bool{}
	seenLines := map[string]bool{}
	for streamIndex, stream := range body.Streams {
		if len(result.Items) >= 8 {
			break
		}
		name := strings.TrimSpace(stream.Label)
		labelPrefix := providerName + " - "
		if len(name) >= len(labelPrefix) && strings.EqualFold(name[:len(labelPrefix)], labelPrefix) {
			name = strings.TrimSpace(name[len(labelPrefix):])
		}
		// Charlie currently fails with HTTP 502 on the tested TV device. Keep
		// its slot excluded and retain source indices so stale Charlie IDs do
		// not silently select a different line after filtering.
		if provider == "hexa" && strings.EqualFold(name, "charlie") {
			continue
		}
		media, err := validOnlineMediaURL(stream.URL)
		if err != nil || seen[media] || (stream.Type != "hls" && stream.Type != "mp4" && stream.Type != "dash") {
			continue
		}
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
			// An unnamed Cinejoy line cannot be safely carried across episodes.
			if provider == "cinejoy" {
				continue
			}
			name = "线路 " + strconv.Itoa(len(result.Items)+1)
		}
		lineID := "hexa-" + strconv.Itoa(streamIndex)
		if provider == "cinejoy" {
			lineID = cinejoyLineID(name)
		}
		if seenLines[lineID] {
			continue
		}
		seen[media], seenLines[lineID] = true, true
		item := onlinePlayback{ID: lineID, Name: name, Source: media, Headers: headers, Format: inferOnlineFormat(media, stream.Type), Player: "media3"}
		result.Items = append(result.Items, item)
		if strings.EqualFold(name, preferredLine) {
			result.DefaultLineID = item.ID
		}
	}
	if len(result.Items) == 0 {
		return result, errors.New(providerName + " 暂无可用资源")
	}
	return result, nil
}

// SDK result order differs between movies and episodes. Use the line label,
// never its array index or expiring media URL, to preserve a user's selection.
func cinejoyLineID(name string) string {
	name = strings.ToLower(strings.Join(strings.Fields(name), " "))
	switch name {
	case "light", "nebula", "polaris":
		return "cinejoy-" + name
	default:
		sum := sha256.Sum256([]byte(name))
		return "cinejoy-" + hex.EncodeToString(sum[:8])
	}
}
