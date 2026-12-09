package server

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type onlineSavedRoute struct {
	CandidateID string `json:"candidateId,omitempty"`
	LineID      string `json:"lineId,omitempty"`
	LineName    string `json:"lineName,omitempty"`
	UpdatedAt   int64  `json:"updatedAt,omitempty"`
}

type onlineTitleChoice struct {
	Provider  string                      `json:"provider"`
	Routes    map[string]onlineSavedRoute `json:"routes,omitempty"`
	UpdatedAt int64                       `json:"updatedAt"`
}

func allOnlineProviders() []onlineProvider {
	result := make([]onlineProvider, 0, len(onlineProviders)+len(regionalOnlineProviders))
	for _, row := range onlineProviders {
		row.Group = "online"
		result = append(result, row)
	}
	for _, row := range regionalOnlineProviders {
		row.Group = "regional"
		result = append(result, row)
	}
	return result
}

func (s *Server) isRegionalProvider(id string) bool {
	_, ok := s.online.regional[id]
	return ok
}

// Old per-group choices become defaults. New per-title choices never write them.
func defaultOnlineProvider(state diskState, group string) string {
	rows, preferred, legacy := onlineProviders, state.Settings.DefaultOnlineProvider, state.OnlineProvider
	if group == "regional" {
		rows, preferred, legacy = regionalOnlineProviders, state.Settings.DefaultRegionalProvider, state.RegionalOnlineProvider
	}
	for _, id := range []string{preferred, legacy} {
		for _, row := range rows {
			if id == row.ID {
				return id
			}
		}
	}
	return rows[0].ID
}

func onlineChoiceKey(identity sourceIdentity) string {
	return identity.Kind + ":" + strconv.Itoa(identity.TMDBID)
}

func onlineRouteKey(provider string, identity sourceIdentity) string {
	if identity.Kind == "tv" && identity.Season != nil {
		return provider + ":" + strconv.Itoa(*identity.Season)
	}
	return provider
}

func validOnlineChoiceIdentity(identity sourceIdentity) bool {
	return identity.TMDBID > 0 && identity.TMDBID <= 2147483647 && (identity.Kind == "movie" && identity.Season == nil || identity.Kind == "tv" && identity.Season != nil && *identity.Season >= 0 && *identity.Season <= 10000)
}

func (s *Server) validOnlineRoute(provider string, route onlineSavedRoute) bool {
	if len(route.LineID) > 80 || strings.ContainsAny(route.LineID, "/\\\r\n") || len(route.LineName) > 80 || strings.ContainsAny(route.LineName, "\r\n") || strings.Contains(route.LineName, "://") {
		return false
	}
	if route.LineID != "" && strings.TrimSpace(route.LineName) == "" {
		return false
	}
	if route.LineID == "" && route.LineName != "" {
		return false
	}
	if s.isRegionalProvider(provider) {
		return (route.CandidateID == "" || regionalID.MatchString(route.CandidateID)) && (route.LineID == "" || regionalLineID.MatchString(route.LineID) && route.CandidateID != "")
	}
	return isOnlineProvider(provider) && route.CandidateID == ""
}

// Caller holds s.mu. This response contains display choices, never media URLs.
func (s *Server) onlineSelectionLocked(identity sourceIdentity, preferredGroup string) map[string]interface{} {
	defaultID := defaultOnlineProvider(s.state, preferredGroup)
	selected, mode := defaultID, "auto"
	var route *onlineSavedRoute
	choice, exists := s.state.OnlineChoices[onlineChoiceKey(identity)]
	if exists && (isOnlineProvider(choice.Provider) || s.isRegionalProvider(choice.Provider)) {
		selected, mode = choice.Provider, "manual"
		if saved, ok := choice.Routes[onlineRouteKey(selected, identity)]; ok && s.validOnlineRoute(selected, saved) {
			route = &saved
		}
	}
	return map[string]interface{}{"providers": allOnlineProviders(), "selectedProvider": selected, "selectionMode": mode, "defaultProvider": defaultID, "route": route}
}

func (s *Server) onlineProvidersAPI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		catalogError(w, 405, "GET required")
		return
	}
	q := r.URL.Query()
	if q.Get("group") != "all" {
		rows, group := onlineProviders, "online"
		if q.Get("group") == "regional" {
			rows, group = regionalOnlineProviders, "regional"
		}
		s.mu.RLock()
		selected := defaultOnlineProvider(s.state, group)
		s.mu.RUnlock()
		writeJSON(w, 200, map[string]interface{}{"providers": rows, "selectedProvider": selected})
		return
	}
	id, err := strconv.Atoi(q.Get("tmdbId"))
	identity := sourceIdentity{Kind: q.Get("kind"), TMDBID: id}
	if q.Get("season") != "" {
		season, seasonErr := strconv.Atoi(q.Get("season"))
		if seasonErr != nil {
			catalogError(w, 400, "无效的季")
			return
		}
		identity.Season = &season
	}
	group := q.Get("preferredGroup")
	if err != nil || !validOnlineChoiceIdentity(identity) || (group != "online" && group != "regional") {
		catalogError(w, 400, "无效的影片或默认分组")
		return
	}
	s.mu.RLock()
	response := s.onlineSelectionLocked(identity, group)
	s.mu.RUnlock()
	writeJSON(w, 200, response)
}

func (s *Server) onlinePreference(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		catalogError(w, 405, "PUT required")
		return
	}
	var body struct {
		sourceIdentity
		Provider       *string           `json:"provider"`
		Group          string            `json:"group"`
		Scope          string            `json:"scope"`
		PreferredGroup string            `json:"preferredGroup"`
		Route          *onlineSavedRoute `json:"route"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body) != nil {
		catalogError(w, 400, "无效的视频源")
		return
	}
	if body.Provider == nil {
		catalogError(w, 400, "请选择视频源或默认（自动）")
		return
	}
	provider := *body.Provider
	if body.Scope != "choice" {
		if body.Scope != "" || (body.Group != "" && body.Group != "online" && body.Group != "regional") || (body.Group == "regional" && !s.isRegionalProvider(provider)) || (body.Group != "regional" && !isOnlineProvider(provider)) {
			catalogError(w, 400, "无效的视频源")
			return
		}
		s.mu.Lock()
		previous := s.state
		if body.Group == "regional" {
			s.state.RegionalOnlineProvider, s.state.Settings.DefaultRegionalProvider = provider, provider
		} else {
			s.state.OnlineProvider, s.state.Settings.DefaultOnlineProvider = provider, provider
		}
		if err := s.saveStateLocked(); err != nil {
			s.state = previous
			s.mu.Unlock()
			catalogError(w, 500, "默认视频源未能保存，请重试")
			return
		}
		s.mu.Unlock()
		writeJSON(w, 200, map[string]string{"selectedProvider": provider})
		return
	}
	if !validOnlineChoiceIdentity(body.sourceIdentity) || (body.PreferredGroup != "online" && body.PreferredGroup != "regional") || (provider != "" && !isOnlineProvider(provider) && !s.isRegionalProvider(provider)) || (body.Route != nil && (provider == "" || !s.validOnlineRoute(provider, *body.Route))) {
		catalogError(w, 400, "无效的影片视频源选择")
		return
	}
	s.mu.Lock()
	previous := s.state
	choices := make(map[string]onlineTitleChoice, len(previous.OnlineChoices)+1)
	for key, value := range previous.OnlineChoices {
		choices[key] = value
	}
	key := onlineChoiceKey(body.sourceIdentity)
	if provider == "" {
		delete(choices, key)
	} else {
		choice := choices[key]
		routes := make(map[string]onlineSavedRoute, len(choice.Routes)+1)
		for k, v := range choice.Routes {
			routes[k] = v
		}
		if body.Route != nil {
			route := *body.Route
			route.UpdatedAt = time.Now().UnixMilli()
			routeKey := onlineRouteKey(provider, body.sourceIdentity)
			if route.CandidateID == "" && route.LineID == "" {
				delete(routes, routeKey)
			} else {
				routes[routeKey] = route
			}
		}
		if len(routes) > 64 {
			current, oldest := onlineRouteKey(provider, body.sourceIdentity), ""
			for k, route := range routes {
				if k != current && (oldest == "" || route.UpdatedAt < routes[oldest].UpdatedAt) {
					oldest = k
				}
			}
			delete(routes, oldest)
		}
		choices[key] = onlineTitleChoice{Provider: provider, Routes: routes, UpdatedAt: time.Now().UnixMilli()}
	}
	if len(choices) > 512 {
		oldest := ""
		for k, choice := range choices {
			if k != key && (oldest == "" || choice.UpdatedAt < choices[oldest].UpdatedAt) {
				oldest = k
			}
		}
		delete(choices, oldest)
	}
	s.state.OnlineChoices = choices
	if err := s.saveStateLocked(); err != nil {
		s.state = previous
		s.mu.Unlock()
		catalogError(w, 500, "视频源选择未能保存，请重试")
		return
	}
	response := s.onlineSelectionLocked(body.sourceIdentity, body.PreferredGroup)
	s.mu.Unlock()
	writeJSON(w, 200, response)
}
