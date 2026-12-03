package server

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"
)

// A successful selection is an explicit user request to watch these files
// again. A previous library deletion must not hide that new selection.
func startedTorrentMediaIDs(data []byte) ([]string, error) {
	var result struct {
		Hash  string `json:"infohash"`
		Files []struct {
			Index    int  `json:"index"`
			Selected bool `json:"selected"`
		} `json:"files"`
	}
	if json.Unmarshal(data, &result) != nil || len(result.Hash) != 40 || strings.Trim(result.Hash, "0123456789abcdefABCDEF") != "" {
		return nil, errors.New("种子启动结果不完整，请重新选择视频")
	}
	ids := make([]string, 0)
	for _, file := range result.Files {
		if file.Selected && file.Index >= 0 {
			ids = append(ids, result.Hash+":"+strconv.Itoa(file.Index))
		}
	}
	if len(ids) == 0 {
		return nil, errors.New("种子启动结果中没有选定的视频，请重新选择")
	}
	return ids, nil
}

func (s *Server) restoreSelectedMedia(ids []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	previous := make(map[string]bool)
	for _, id := range ids {
		if hidden, exists := s.state.HiddenMedia[id]; exists {
			previous[id] = hidden
			delete(s.state.HiddenMedia, id)
		}
	}
	if len(previous) == 0 {
		return nil
	}
	if err := s.saveStateLocked(); err != nil {
		for id, hidden := range previous {
			s.state.HiddenMedia[id] = hidden
		}
		return err
	}
	return nil
}
