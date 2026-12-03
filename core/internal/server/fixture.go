package server

import (
	"encoding/json"
	"fmt"
	"net/http"
)

func (s *Server) fixtureTorrent(w http.ResponseWriter, r *http.Request, start bool) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", 405)
		return
	}
	var body struct {
		Input string `json:"input"`
		Files []int  `json:"files"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&body); err != nil || body.Input == "" {
		http.Error(w, "invalid torrent request", 400)
		return
	}
	if !start {
		writeJSON(w, 200, map[string]interface{}{"infohash": "fixture-sintel", "name": "Sintel", "fixture": true, "files": []interface{}{
			map[string]interface{}{"index": 0, "relative_path": "Sintel.en.srt", "length": 4200},
			map[string]interface{}{"index": 5, "relative_path": "Sintel.mp4", "length": 129241752},
		}})
		return
	}
	if len(body.Files) != 1 || body.Files[0] != 5 {
		http.Error(w, "select a video file", 400)
		return
	}
	if err := s.restoreSelectedMedia([]string{"fixture-sintel:5"}); err != nil {
		catalogError(w, http.StatusInternalServerError, "无法恢复选定的视频，请重试")
		return
	}
	s.mu.Lock()
	s.previewVideos = []map[string]interface{}{{"id": fmt.Sprintf("fixture-sintel:%d", 5), "title": "Sintel", "torrentId": "fixture-sintel", "index": 5, "duration": 6, "position": 0, "progress": 0, "meta": "预览 Torrent · 6 秒"}}
	s.mu.Unlock()
	writeJSON(w, 200, map[string]interface{}{"infohash": "fixture-sintel", "fixture": true})
}
