package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	product "tv.flick.local"
)

type onlineSelectionTest struct {
	Providers []onlineProvider  `json:"providers"`
	Selected  string            `json:"selectedProvider"`
	Mode      string            `json:"selectionMode"`
	Default   string            `json:"defaultProvider"`
	Route     *onlineSavedRoute `json:"route"`
}

func onlinePreferenceRequest(t *testing.T, s *Server, method, path string, body interface{}, status int) onlineSelectionTest {
	t.Helper()
	raw := ""
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		raw = string(data)
	}
	w := send(t, s, method, path, raw)
	if w.Code != status {
		t.Fatalf("%s %s: %d %s", method, path, w.Code, w.Body.String())
	}
	var result onlineSelectionTest
	if status == 200 && json.Unmarshal(w.Body.Bytes(), &result) != nil {
		t.Fatal(w.Body.String())
	}
	return result
}

func titleSource(provider string, season *int, route *onlineSavedRoute) map[string]interface{} {
	body := map[string]interface{}{"scope": "choice", "kind": "movie", "tmdbId": 42, "provider": provider, "preferredGroup": "regional"}
	if season != nil {
		body["kind"] = "tv"
		body["season"] = *season
	}
	if route != nil {
		body["route"] = route
	}
	return body
}

func TestUnifiedSourceDefaultsMigrateAndTitleExceptionsStayIndependent(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "test", true, "")
	s.state.OnlineProvider = "cinejoy"
	s.state.RegionalOnlineProvider = "yzzy"
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	regional := "/api/player/online/providers?group=all&preferredGroup=regional&kind=movie&tmdbId=42"
	general := "/api/player/online/providers?group=all&preferredGroup=online&kind=movie&tmdbId=99"
	got := onlinePreferenceRequest(t, s, "GET", regional, nil, 200)
	if got.Selected != "yzzy" || got.Mode != "auto" || len(got.Providers) != 8 {
		t.Fatal(got)
	}
	for _, p := range got.Providers {
		if p.Group != "online" && p.Group != "regional" {
			t.Fatal(p)
		}
	}
	if got := onlinePreferenceRequest(t, s, "GET", general, nil, 200); got.Selected != "cinejoy" {
		t.Fatal(got)
	}
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("hexa", nil, nil), 200)
	if got := onlinePreferenceRequest(t, s, "GET", regional, nil, 200); got.Selected != "hexa" || got.Mode != "manual" || got.Default != "yzzy" {
		t.Fatal(got)
	}
	if s.state.OnlineProvider != "cinejoy" || s.state.RegionalOnlineProvider != "yzzy" {
		t.Fatal("manual choice rewrote defaults")
	}
	if got := onlinePreferenceRequest(t, s, "GET", general, nil, 200); got.Selected != "cinejoy" || got.Mode != "auto" {
		t.Fatal(got)
	}
	restarted := New(product.Load(), "restart", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if got := onlinePreferenceRequest(t, restarted, "GET", regional, nil, 200); got.Selected != "hexa" || got.Mode != "manual" {
		t.Fatal(got)
	}
	got = onlinePreferenceRequest(t, restarted, "PUT", "/api/player/online/preference", titleSource("", nil, nil), 200)
	if got.Selected != "yzzy" || got.Mode != "auto" || got.Route != nil {
		t.Fatal(got)
	}
}

func TestDomesticVersionsAndLinesAreScopedByTitleSeasonAndWebsite(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	one, two := 1, 2
	route1 := &onlineSavedRoute{CandidateID: "31", LineID: "1", LineName: "主线"}
	route2 := &onlineSavedRoute{CandidateID: "72", LineID: "0", LineName: "主线"}
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", &one, route1), 200)
	base := "/api/player/online/providers?group=all&preferredGroup=online&kind=tv&tmdbId=42&season="
	got := onlinePreferenceRequest(t, s, "GET", base+"2", nil, 200)
	if got.Selected != "ffzy" || got.Route != nil {
		t.Fatal("previous-season VOD leaked", got)
	}
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", &two, route2), 200)
	for _, row := range []struct{ season, id string }{{"1", "31"}, {"2", "72"}} {
		got := onlinePreferenceRequest(t, s, "GET", base+row.season, nil, 200)
		if got.Route == nil || got.Route.CandidateID != row.id {
			t.Fatal(got)
		}
	}
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("cinejoy", &one, &onlineSavedRoute{LineID: "cinejoy-light", LineName: "Light"}), 200)
	got = onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", &one, nil), 200)
	if got.Route == nil || got.Route.CandidateID != "31" {
		t.Fatal("website's own route lost", got)
	}
	if got := onlinePreferenceRequest(t, s, "GET", "/api/player/online/providers?group=all&preferredGroup=online&kind=movie&tmdbId=42", nil, 200); got.Mode != "auto" {
		t.Fatal("movie and TV IDs collided", got)
	}
	got = onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", &one, &onlineSavedRoute{}), 200)
	if got.Mode != "manual" || got.Route != nil {
		t.Fatal("reset route changed selected website", got)
	}
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("", &two, nil), 200)
	if len(s.state.OnlineChoices) != 0 {
		t.Fatal("automatic mode retained stale manual routes")
	}
}

func TestDefaultSourceSettingsDoNotEraseManualChoicesOrLegacyPreferences(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("maoyan", nil, nil), 200)
	p := s.state.Settings
	p.DefaultOnlineProvider = "cinejoy"
	p.DefaultRegionalProvider = "yzzy"
	data, _ := json.Marshal(p)
	if w := send(t, s, "PUT", "/api/settings", string(data)); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	path := "/api/player/online/providers?group=all&preferredGroup=regional&kind=movie&tmdbId=42"
	if got := onlinePreferenceRequest(t, s, "GET", path, nil, 200); got.Selected != "maoyan" || got.Default != "yzzy" {
		t.Fatal(got)
	}
	p.DefaultOnlineProvider = ""
	p.DefaultRegionalProvider = ""
	p.SubtitleSize = 36
	data, _ = json.Marshal(p)
	if w := send(t, s, "PUT", "/api/settings", string(data)); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if defaultOnlineProvider(s.state, "online") != "cinejoy" || defaultOnlineProvider(s.state, "regional") != "yzzy" {
		t.Fatal("legacy settings write erased source defaults")
	}
	p.DefaultOnlineProvider = "ffzy"
	data, _ = json.Marshal(p)
	if w := send(t, s, "PUT", "/api/settings", string(data)); w.Code != 400 {
		t.Fatal("wrong default provider family accepted")
	}
}

func TestSourceChoiceValidationAndAtomicSaveFailure(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	for _, route := range []onlineSavedRoute{{CandidateID: "http://bad"}, {CandidateID: "1", LineID: "http://bad", LineName: "主线"}, {LineID: "1", LineName: "主线"}, {CandidateID: "1", LineID: "0"}, {CandidateID: "1", LineID: "0", LineName: "bad\nname"}} {
		onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", nil, &route), 400)
	}
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("hexa", nil, &onlineSavedRoute{CandidateID: "1"}), 400)
	one := 1
	route := &onlineSavedRoute{CandidateID: "1", LineID: "0", LineName: "主线"}
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", &one, route), 200)
	missingProvider := titleSource("", &one, nil)
	delete(missingProvider, "provider")
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", missingProvider, 400)
	before, _ := json.Marshal(s.state)
	block := filepath.Join(t.TempDir(), "not-a-directory")
	if err := os.WriteFile(block, []byte("block"), 0600); err != nil {
		t.Fatal(err)
	}
	s.stateDir = block
	onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", &one, &onlineSavedRoute{CandidateID: "2", LineID: "1", LineName: "备用"}), 500)
	after, _ := json.Marshal(s.state)
	if !reflect.DeepEqual(before, after) {
		t.Fatal("failed save mutated remembered choices")
	}
	for _, path := range []string{"/api/player/online/providers?group=all", "/api/player/online/providers?group=all&preferredGroup=regional&kind=movie&tmdbId=1&season=2"} {
		onlinePreferenceRequest(t, s, "GET", path, nil, 400)
	}
}

func TestRememberedLineNameMismatchCannotSelectAnotherStream(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	w := send(t, s, "POST", "/api/player/online", `{"provider":"hexa","kind":"movie","tmdbId":42,"lineId":"alpha","lineName":"delta"}`)
	if w.Code != 502 || !strings.Contains(w.Body.String(), "线路") {
		t.Fatal(w.Body.String())
	}
	w = send(t, s, "POST", "/api/player/online", `{"provider":"hexa","kind":"movie","tmdbId":42,"lineId":"alpha","lineName":"alpha"}`)
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	w = send(t, s, "POST", "/api/player/online", `{"provider":"ffzy","kind":"movie","tmdbId":42,"lineId":"0","lineName":"旧线路"}`)
	if w.Code != 502 {
		t.Fatal("regional line mismatch silently played", w.Body.String())
	}
}

func TestRememberedSourceBudgetsKeepTheNewestSelection(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	for season := 1; season <= 65; season++ {
		route := &onlineSavedRoute{CandidateID: strconv.Itoa(season), LineID: "0", LineName: "主线"}
		onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", titleSource("ffzy", &season, route), 200)
	}
	choice := s.state.OnlineChoices["tv:42"]
	if len(choice.Routes) != 64 || choice.Routes["ffzy:65"].CandidateID != "65" {
		t.Fatal("route budget discarded the current choice")
	}
	for id := 1; id <= 513; id++ {
		body := titleSource("cinejoy", nil, nil)
		body["tmdbId"] = id
		onlinePreferenceRequest(t, s, "PUT", "/api/player/online/preference", body, 200)
	}
	if len(s.state.OnlineChoices) != 512 || s.state.OnlineChoices["movie:513"].Provider != "cinejoy" {
		t.Fatal("title budget discarded the current choice")
	}
}
