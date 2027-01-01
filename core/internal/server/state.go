package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"tv.flick.local/core/internal/subtitlemeta"
)

type Preferences struct {
	UILanguage                string                         `json:"uiLanguage"`
	TMDBConnection            string                         `json:"tmdbConnection"`
	UpdateProxy               string                         `json:"updateProxy"`
	SidebarMode               string                         `json:"sidebarMode"`
	DownloadClient            string                         `json:"downloadClient"`
	SeekStep                  int                            `json:"seekStep"`
	AutoNext                  bool                           `json:"autoNext"`
	Resume                    bool                           `json:"resume"`
	Autohide                  bool                           `json:"autohide"`
	SubtitleLanguages         string                         `json:"subtitleLanguages"`
	SubtitleSize              int                            `json:"subtitleSize"`
	SubtitleDelay             float64                        `json:"subtitleDelay"`
	SubtitleOrder             string                         `json:"subtitleOrder"`
	SubtitleTranslationMode   string                         `json:"subtitleTranslationMode"`
	SubtitleTranslationTarget string                         `json:"subtitleTranslationTarget"`
	EpisodePlaybackMode       string                         `json:"episodePlaybackMode"`
	EpisodeListMode           string                         `json:"episodeListMode"`
	SmartAutoSkip             bool                           `json:"smartAutoSkip"`
	EpisodeTrims              map[string]EpisodeTrimSettings `json:"episodeTrims"`
	DefaultOnlineProvider     string                         `json:"defaultOnlineProvider,omitempty"`
	DefaultRegionalProvider   string                         `json:"defaultRegionalProvider,omitempty"`
}

// EpisodeTrimSettings stores TV-only skip points by TMDB series ID.
type EpisodeTrimSettings struct {
	IntroEndSeconds   int  `json:"introEndSeconds"`
	OutroStartSeconds int  `json:"outroStartSeconds"`
	SkipIntro         bool `json:"skipIntro"`
	SkipOutro         bool `json:"skipOutro"`
}

type HistoryEntry struct {
	ClientWriter    string            `json:"clientWriter,omitempty"`
	ClientSequence  uint64            `json:"clientSequence,omitempty"`
	SubtitleContext *subtitleIdentity `json:"subtitleContext,omitempty"`
	PlaybackSource  *playbackSource   `json:"playbackSource,omitempty"`
	ID              string            `json:"id"`
	Title           string            `json:"title"`
	Position        float64           `json:"position"`
	Duration        float64           `json:"duration"`
	Completed       bool              `json:"completed"`
	Started         bool              `json:"started,omitempty"`
	UpdatedAt       int64             `json:"updatedAt"`
}

type diskState struct {
	HistoryWriteFences     map[string]uint64             `json:"historyWriteFences,omitempty"`
	RegionalOnlineProvider string                        `json:"regionalOnlineProvider,omitempty"`
	OnlineProvider         string                        `json:"onlineProvider,omitempty"`
	OnlineChoices          map[string]onlineTitleChoice  `json:"onlineChoices,omitempty"`
	Settings               Preferences                   `json:"settings"`
	Downloaders            downloaderSettings            `json:"downloaders,omitempty"`
	DownloaderProfiles     map[string]downloaderSettings `json:"downloaderProfiles,omitempty"`
	TMDBToken              string                        `json:"tmdbToken,omitempty"`
	History                map[string]HistoryEntry       `json:"history"`
	HiddenMedia            map[string]bool               `json:"hiddenMedia,omitempty"`
	Browsing               map[string]BrowseEntry        `json:"browsing,omitempty"`
	MediaTitles            map[string]subtitleIdentity   `json:"mediaTitles,omitempty"`
	Watched                map[string]BrowseEntry        `json:"watched,omitempty"`
	WatchedSchema          int                           `json:"watchedSchema,omitempty"`
	SubtitleFileChoices    map[string]SubtitleFileChoice `json:"subtitleFileChoices,omitempty"`
}

type SubtitleFileChoice struct {
	FileID          uint64 `json:"fileId"`
	Provider        string `json:"provider,omitempty"`
	FileName        string `json:"fileName,omitempty"`
	Language        string `json:"language,omitempty"`
	Release         string `json:"release,omitempty"`
	Downloads       uint64 `json:"downloads,omitempty"`
	HearingImpaired bool   `json:"hearingImpaired,omitempty"`
	UpdatedAt       int64  `json:"updatedAt"`
}

func defaultState() diskState {
	return diskState{
		Settings:            Preferences{UILanguage: "system", TMDBConnection: "auto", UpdateProxy: updateProxies[0], SidebarMode: "expanded", DownloadClient: "none", SeekStep: 10, AutoNext: true, Resume: true, Autohide: true, SubtitleLanguages: "zh,en", SubtitleSize: 28, SubtitleOrder: "original-first", SubtitleTranslationMode: "off", SubtitleTranslationTarget: "zh", EpisodePlaybackMode: "torrent", EpisodeListMode: "cards", EpisodeTrims: map[string]EpisodeTrimSettings{}},
		History:             make(map[string]HistoryEntry),
		HiddenMedia:         make(map[string]bool),
		SubtitleFileChoices: make(map[string]SubtitleFileChoice),
	}
}

func validateEpisodeTrims(values map[string]EpisodeTrimSettings) error {
	if len(values) > 512 {
		return errors.New("too many episode skip settings")
	}
	for rawID, trim := range values {
		id, err := strconv.ParseInt(rawID, 10, 32)
		if err != nil || id <= 0 || strconv.FormatInt(id, 10) != rawID {
			return errors.New("invalid TMDB series ID")
		}
		if trim.IntroEndSeconds < 0 || trim.IntroEndSeconds > 14400 || trim.OutroStartSeconds < 0 || trim.OutroStartSeconds > 14400 {
			return errors.New("episode skip point is outside supported range")
		}
		if trim.IntroEndSeconds > 0 && trim.OutroStartSeconds > 0 && trim.IntroEndSeconds >= trim.OutroStartSeconds {
			return errors.New("intro end must precede outro start")
		}
	}
	return nil
}

// OpenState is called before publishing readiness. A corrupt file is an error,
// not permission to silently overwrite the user's preferences and history.
func (s *Server) OpenState(dir string) error {
	if dir == "" {
		return nil
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	data, err := os.ReadFile(filepath.Join(dir, "state.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err == nil {
		if err := json.Unmarshal(data, &s.state); err != nil {
			return fmt.Errorf("read application state: %w", err)
		}
	}
	if s.state.History == nil {
		s.state.History = make(map[string]HistoryEntry)
	}
	if s.state.HiddenMedia == nil {
		s.state.HiddenMedia = make(map[string]bool)
	}
	if s.state.Browsing == nil {
		s.state.Browsing = make(map[string]BrowseEntry)
	}
	if s.state.MediaTitles == nil {
		s.state.MediaTitles = make(map[string]subtitleIdentity)
	}
	if s.state.SubtitleFileChoices == nil {
		s.state.SubtitleFileChoices = make(map[string]SubtitleFileChoice)
	}
	for id, entry := range s.state.History {
		if entry.SubtitleContext != nil && entry.SubtitleContext.TMDBID > 0 {
			if _, exists := s.state.MediaTitles[id]; !exists {
				s.state.MediaTitles[id] = *entry.SubtitleContext
			}
		}
	}
	if !validUILanguage(s.state.Settings.UILanguage) {
		s.state.Settings.UILanguage = "system"
	}
	if !validTMDBConnection(s.state.Settings.TMDBConnection) {
		s.state.Settings.TMDBConnection = "auto"
	}
	s.catalog.routes.setMode(s.state.Settings.TMDBConnection)
	if !validUpdateProxy(s.state.Settings.UpdateProxy) {
		s.state.Settings.UpdateProxy = updateProxies[0]
	}
	if s.state.Settings.SidebarMode != "icons" && s.state.Settings.SidebarMode != "expanded" {
		s.state.Settings.SidebarMode = "expanded"
	}
	if s.state.Settings.DownloadClient != "qbittorrent" && s.state.Settings.DownloadClient != "aria2" {
		s.state.Settings.DownloadClient = "none"
	}
	if !validSubtitleTranslationMode(s.state.Settings.SubtitleTranslationMode) {
		s.state.Settings.SubtitleTranslationMode = "off"
	}
	if !validSubtitleTranslationTarget(s.state.Settings.SubtitleTranslationTarget) {
		s.state.Settings.SubtitleTranslationTarget = "zh"
	}
	downloadersMigrated := s.state.migrateDownloaders()
	if s.state.Settings.EpisodePlaybackMode != "online" && s.state.Settings.EpisodePlaybackMode != "torrent" {
		s.state.Settings.EpisodePlaybackMode = "torrent"
	}
	if s.state.Settings.EpisodeListMode != "cards" && s.state.Settings.EpisodeListMode != "compact" {
		s.state.Settings.EpisodeListMode = "cards"
	}
	if s.state.Settings.EpisodeTrims == nil {
		s.state.Settings.EpisodeTrims = map[string]EpisodeTrimSettings{}
	}
	s.stateDir = dir
	if s.state.Watched == nil {
		s.state.Watched = make(map[string]BrowseEntry)
	}
	if s.state.WatchedSchema < 1 || downloadersMigrated {
		if s.state.WatchedSchema < 1 {
			s.migrateWatched()
		}
		if err := s.saveStateLocked(); err != nil {
			return fmt.Errorf("migrate application state: %w", err)
		}
	}
	pruneLanguageHints(dir)
	removeTranslationTemps(dir)
	s.translation.journal.mu.Lock()
	s.translation.journal.pruneLocked(dir, true)
	s.translation.journal.mu.Unlock()
	return nil
}

type libraryRemoveRequest struct {
	historyFence
	Collection string   `json:"collection"`
	IDs        []string `json:"ids"`
	TorrentIDs []string `json:"torrentIds,omitempty"`
}

// removeLibraryEntries removes persisted playback records or hides media
// entries from the app library. Media removal also releases the associated
// torrent tasks when the embedded transfer service is available.
func (s *Server) removeLibraryEntries(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	var in libraryRemoveRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
	if err := decoder.Decode(&in); err != nil || (in.Collection != "history" && in.Collection != "media" && in.Collection != "browsing" && in.Collection != "watched") || len(in.IDs) == 0 || len(in.IDs) > 5000 || len(in.TorrentIDs) > 5000 || !in.historyFence.valid() {
		http.Error(w, "invalid library removal", http.StatusBadRequest)
		return
	}
	for _, id := range append(append([]string{}, in.IDs...), in.TorrentIDs...) {
		if id == "" || len(id) > 256 || strings.ContainsAny(id, "/?#") {
			http.Error(w, "invalid library entry", http.StatusBadRequest)
			return
		}
	}
	if in.Collection == "browsing" {
		if len(in.TorrentIDs) != 0 {
			http.Error(w, "browsing removal cannot release media", http.StatusBadRequest)
			return
		}
		s.removeBrowsing(w, in.IDs)
		return
	}
	if in.Collection == "watched" {
		if len(in.TorrentIDs) != 0 {
			http.Error(w, "watched removal cannot release media", http.StatusBadRequest)
			return
		}
		s.removeWatched(w, in.IDs)
		return
	}
	s.historyRemovalMu.Lock()
	defer s.historyRemovalMu.Unlock()
	if r.Context().Err() != nil {
		return
	}
	if in.Collection == "media" && s.transfer != "" {
		for _, torrentID := range in.TorrentIDs {
			target := s.transfer + "/v1/torrents/" + url.PathEscape(torrentID) + "/release"
			req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, target, nil)
			if err != nil {
				http.Error(w, "could not release media", http.StatusBadGateway)
				return
			}
			resp, err := s.client.Do(req)
			if err != nil {
				http.Error(w, "could not release media", http.StatusBadGateway)
				return
			}
			resp.Body.Close()
			if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
				http.Error(w, "could not release media", http.StatusBadGateway)
				return
			}
		}
	}
	s.mu.Lock()
	fence, fenceErr := s.applyHistoryFenceLocked(in.historyFence)
	if fenceErr != nil {
		s.mu.Unlock()
		http.Error(w, "too many pending history writers", http.StatusConflict)
		return
	}
	previousHistory := make(map[string]HistoryEntry, len(s.state.History))
	for key, value := range s.state.History {
		previousHistory[key] = value
	}
	previousHidden := make(map[string]bool, len(s.state.HiddenMedia))
	for key, value := range s.state.HiddenMedia {
		previousHidden[key] = value
	}
	if in.Collection == "history" {
		for _, id := range in.IDs {
			delete(s.state.History, id)
		}
	} else {
		for _, id := range in.IDs {
			s.state.HiddenMedia[id] = true
			delete(s.state.History, id)
		}
	}
	if err := s.saveStateLocked(); err != nil {
		s.state.History = previousHistory
		s.state.HiddenMedia = previousHidden
		s.rollbackHistoryFenceLocked(fence)
		s.mu.Unlock()
		http.Error(w, "could not save library removal", http.StatusInternalServerError)
		return
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]interface{}{"collection": in.Collection, "removed": len(in.IDs)})
}

func (s *Server) saveStateLocked() error {
	if s.stateDir == "" {
		return nil
	}
	data, err := json.Marshal(s.state)
	if err != nil {
		return err
	}
	path := filepath.Join(s.stateDir, "state.json")
	if err := os.WriteFile(path+".tmp", data, 0600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

func (s *Server) settings(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPut {
		var body struct {
			Preferences
			SmartAutoSkip *bool `json:"smartAutoSkip"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 128<<10)).Decode(&body); err != nil {
			http.Error(w, "invalid preferences", http.StatusBadRequest)
			return
		}
		p := body.Preferences
		if p.SubtitleOrder == "" {
			p.SubtitleOrder = "original-first"
		}
		if (p.SeekStep != 5 && p.SeekStep != 10 && p.SeekStep != 15 && p.SeekStep != 30) || p.SubtitleSize < 16 || p.SubtitleSize > 56 || math.Abs(p.SubtitleDelay) > 60 || len(p.SubtitleLanguages) > 100 || p.SubtitleLanguages == "" {
			http.Error(w, "invalid preferences", http.StatusBadRequest)
			return
		}
		if p.SubtitleOrder != "original-first" && p.SubtitleOrder != "translation-first" {
			http.Error(w, "invalid subtitle order", http.StatusBadRequest)
			return
		}
		if p.SubtitleTranslationMode != "" && !validSubtitleTranslationMode(p.SubtitleTranslationMode) || p.SubtitleTranslationTarget != "" && !validSubtitleTranslationTarget(p.SubtitleTranslationTarget) {
			http.Error(w, "invalid subtitle translation preference", http.StatusBadRequest)
			return
		}
		if p.EpisodePlaybackMode != "" && p.EpisodePlaybackMode != "online" && p.EpisodePlaybackMode != "torrent" {
			http.Error(w, "invalid episode playback mode", http.StatusBadRequest)
			return
		}
		if p.EpisodeListMode != "" && p.EpisodeListMode != "cards" && p.EpisodeListMode != "compact" {
			http.Error(w, "invalid episode list mode", http.StatusBadRequest)
			return
		}
		if p.UILanguage != "" && !validUILanguage(p.UILanguage) {
			http.Error(w, "invalid UI language", http.StatusBadRequest)
			return
		}
		if p.TMDBConnection != "" && !validTMDBConnection(p.TMDBConnection) {
			http.Error(w, "invalid TMDB connection", http.StatusBadRequest)
			return
		}
		if p.UpdateProxy != "" && !validUpdateProxy(p.UpdateProxy) {
			http.Error(w, "invalid update proxy", http.StatusBadRequest)
			return
		}
		if p.SidebarMode != "" && p.SidebarMode != "icons" && p.SidebarMode != "expanded" {
			http.Error(w, "invalid sidebar mode", http.StatusBadRequest)
			return
		}
		if p.DownloadClient != "" && p.DownloadClient != "none" && p.DownloadClient != "qbittorrent" && p.DownloadClient != "aria2" {
			http.Error(w, "invalid download client", http.StatusBadRequest)
			return
		}
		if (p.DefaultOnlineProvider != "" && !isOnlineProvider(p.DefaultOnlineProvider)) || (p.DefaultRegionalProvider != "" && !s.isRegionalProvider(p.DefaultRegionalProvider)) {
			http.Error(w, "invalid default video source", http.StatusBadRequest)
			return
		}
		if err := validateEpisodeTrims(p.EpisodeTrims); err != nil {
			http.Error(w, "invalid episode skip settings", http.StatusBadRequest)
			return
		}
		s.mu.Lock()
		previous := s.state
		if p.UILanguage == "" {
			p.UILanguage = s.state.Settings.UILanguage
		}
		// Older clients omit these fields; retain the user's remembered choice.
		if p.SubtitleTranslationMode == "" {
			p.SubtitleTranslationMode = s.state.Settings.SubtitleTranslationMode
		}
		if p.SubtitleTranslationTarget == "" {
			p.SubtitleTranslationTarget = s.state.Settings.SubtitleTranslationTarget
		}
		if p.DefaultOnlineProvider == "" {
			p.DefaultOnlineProvider = defaultOnlineProvider(s.state, "online")
		}
		if p.DefaultRegionalProvider == "" {
			p.DefaultRegionalProvider = defaultOnlineProvider(s.state, "regional")
		}
		if p.TMDBConnection == "" {
			p.TMDBConnection = s.state.Settings.TMDBConnection
		}
		if p.UpdateProxy == "" {
			p.UpdateProxy = s.state.Settings.UpdateProxy
		}
		if p.SidebarMode == "" {
			p.SidebarMode = s.state.Settings.SidebarMode
		}
		if p.DownloadClient == "" {
			p.DownloadClient = s.state.Settings.DownloadClient
			if p.DownloadClient == "" {
				p.DownloadClient = "none"
			}
		}
		if p.EpisodePlaybackMode == "" {
			p.EpisodePlaybackMode = s.state.Settings.EpisodePlaybackMode
			if p.EpisodePlaybackMode == "" {
				p.EpisodePlaybackMode = "torrent"
			}
		}
		if p.EpisodeListMode == "" {
			p.EpisodeListMode = s.state.Settings.EpisodeListMode
			if p.EpisodeListMode == "" {
				p.EpisodeListMode = "cards"
			}
		}
		if p.EpisodeTrims == nil {
			p.EpisodeTrims = s.state.Settings.EpisodeTrims
		}
		if body.SmartAutoSkip == nil {
			p.SmartAutoSkip = s.state.Settings.SmartAutoSkip
		} else {
			p.SmartAutoSkip = *body.SmartAutoSkip
		}
		s.state.Settings = p
		if err := s.saveStateLocked(); err != nil {
			s.state = previous
			s.mu.Unlock()
			http.Error(w, "could not save preferences", 500)
			return
		}
		s.catalog.routes.setMode(p.TMDBConnection)
		s.mu.Unlock()
	} else if r.Method != http.MethodGet {
		http.Error(w, "GET or PUT required", 405)
		return
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	prefs := s.state.Settings
	prefs.DefaultOnlineProvider = defaultOnlineProvider(s.state, "online")
	prefs.DefaultRegionalProvider = defaultOnlineProvider(s.state, "regional")
	writeJSON(w, 200, map[string]interface{}{"preferences": prefs, "onlineProviders": allOnlineProviders(), "downloaders": s.state.DownloaderProfiles[s.state.Settings.DownloadClient].public(), "downloaderProfiles": s.state.publicDownloaderProfiles(), "fixture": s.fixture && s.transfer == ""})
}

func (s *Server) history(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPut {
		var entry HistoryEntry
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&entry); err != nil || entry.ID == "" || len(entry.ID) > 256 || len(entry.Title) > 1024 || entry.Position < 0 || entry.Duration <= 0 || math.IsNaN(entry.Position) || math.IsInf(entry.Position, 0) || math.IsNaN(entry.Duration) || math.IsInf(entry.Duration, 0) {
			http.Error(w, "invalid playback progress", 400)
			return
		}
		entry.Position = math.Min(entry.Position, entry.Duration)
		if !validPlaybackSource(entry.PlaybackSource) || !validHistoryWrite(entry.ClientWriter, entry.ClientSequence) {
			http.Error(w, "invalid playback source or history sequence", 400)
			return
		}
		entry.UpdatedAt = time.Now().Unix()
		s.mu.Lock()
		if r.Context().Err() != nil {
			s.mu.Unlock()
			return
		}
		if entry.ClientWriter != "" && entry.ClientSequence <= s.state.HistoryWriteFences[entry.ClientWriter] {
			s.mu.Unlock()
			writeJSON(w, http.StatusConflict, map[string]string{"error": "history write superseded by deletion", "code": "history_fenced"})
			return
		}
		old, exists := s.state.History[entry.ID]
		if entry.ClientWriter != "" && entry.ClientWriter == old.ClientWriter && entry.ClientSequence <= old.ClientSequence {
			s.mu.Unlock()
			writeJSON(w, http.StatusOK, old)
			return
		}
		if entry.PlaybackSource == nil {
			entry.PlaybackSource = old.PlaybackSource
		}
		oldIdentity, hadIdentity := s.state.MediaTitles[entry.ID]
		oldWatched := s.state.Watched
		if entry.SubtitleContext != nil && entry.SubtitleContext.TMDBID > 0 {
			if s.state.MediaTitles == nil {
				s.state.MediaTitles = make(map[string]subtitleIdentity)
			}
			s.state.MediaTitles[entry.ID] = *entry.SubtitleContext
		}
		s.state.History[entry.ID] = entry
		if entry.Started || entry.Position > 0 || entry.Completed {
			s.recordWatched(entry)
		}
		if err := s.saveStateLocked(); err != nil {
			s.state.Watched = oldWatched
			if exists {
				s.state.History[entry.ID] = old
			} else {
				delete(s.state.History, entry.ID)
			}
			if hadIdentity {
				s.state.MediaTitles[entry.ID] = oldIdentity
			} else {
				delete(s.state.MediaTitles, entry.ID)
			}
			s.mu.Unlock()
			http.Error(w, "could not save playback progress", 500)
			return
		}
		s.mu.Unlock()
		writeJSON(w, 200, entry)
		return
	}
	if r.Method != http.MethodGet {
		http.Error(w, "GET or PUT required", 405)
		return
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	writeJSON(w, 200, map[string]interface{}{"items": s.state.History})
}

// Deterministic preview data is explicit and never used when a real sidecar is
// connected. It exercises the same search/download contracts without a key.
func (s *Server) fixtureSubtitles(w http.ResponseWriter, body map[string]interface{}, action string) {
	if body["query"] == "error" {
		writeJSON(w, 502, map[string]string{"error": "字幕服务暂时不可用，请重试"})
		return
	}
	if action == "search" {
		provider, _ := body["provider"].(string)
		if provider == "" {
			provider = "opensubtitles-public"
		}
		items := []interface{}{}
		if body["query"] != "empty" {
			items = append(items, map[string]interface{}{"fileId": 1, "fileName": "Sintel.zh.srt", "language": "zh", "release": "Sintel · 中文字幕", "downloads": 120, "hashMatch": true, "hearingImpaired": false}, map[string]interface{}{"fileId": 2, "fileName": "Sintel.en.ass", "language": "en", "release": "Sintel · ASS 样式字幕", "downloads": 100, "hashMatch": false, "hearingImpaired": true})
		}
		locale, _ := body["locale"].(string)
		for i, item := range items {
			row := item.(map[string]interface{})
			row["provider"] = provider
			row["downloadsKnown"] = provider == "opensubtitles-public"
			lang, _ := row["language"].(string)
			hearing, _ := row["hearingImpaired"].(bool)
			codec := "SRT"
			if i == 1 {
				codec = "ASS"
			}
			row["track"] = subtitlemeta.Describe(subtitlemeta.Input{ID: uint64(i + 1), Language: lang, Codec: codec, SDH: hearing}, locale)
		}
		writeJSON(w, 200, map[string]interface{}{"items": items, "query": body["query"], "matchMode": "fixture", "fixture": true})
		return
	}
	if _, ok := body["fileId"]; !ok {
		writeJSON(w, 400, map[string]string{"error": "missing fileId"})
		return
	}
	text := "1\n00:00:00,000 --> 00:00:02,500\n山谷里的风，带来远方的消息。\n\n2\n00:00:02,500 --> 00:00:06,000\n这段旅程，才刚刚开始。"
	ext := "srt"
	language := "zh"
	if body["fileId"] == float64(2) {
		ext = "ass"
		language = "en"
		text = "[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Default,Arial,42,&H0000FFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,40,1\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\nDialogue: 0,0:00:00.00,0:00:06.00,Default,,0,0,0,,{\\i1}A journey begins.{\\i0}"
	}
	writeJSON(w, 200, map[string]interface{}{"text": text, "extension": ext, "language": language, "fileName": "Sintel." + language + "." + ext, "fixture": true})
}
