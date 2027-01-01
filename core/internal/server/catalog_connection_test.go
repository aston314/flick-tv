package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	product "tv.flick.local"
)

func TestTMDBAutomaticFallbackSearchAndArtworkIndependent(t *testing.T) {
	var directCalls, proxyCalls, artCalls, artProxyCalls atomic.Int32
	token := "test-api-bearer"
	direct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		directCalls.Add(1)
		if r.URL.Path != "/search/movie" {
			t.Errorf("wrong search path %s", r.URL.Path)
		}
		http.Error(w, "blocked", 403)
	}))
	defer direct.Close()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyCalls.Add(1)
		if r.URL.Path != "/search/movie" || r.URL.Query().Get("query") != "星光" || r.URL.Query().Get("language") != "zh" || r.Header.Get("Authorization") != "Bearer "+token {
			t.Error("search metadata/authentication not preserved")
		}
		writeJSON(w, 200, map[string]interface{}{"page": 1, "total_pages": 1, "results": []map[string]interface{}{{"id": 42, "title": "星光", "poster_path": "/abc.jpg"}}})
	}))
	defer proxy.Close()
	image := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		artCalls.Add(1)
		if r.URL.Path != "/w342/abc.jpg" || r.Header.Get("Authorization") != "" || r.URL.RawQuery != "" {
			t.Error("artwork leaked auth or wrong path")
		}
		w.Write([]byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10})
	}))
	defer image.Close()
	imageProxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		artProxyCalls.Add(1)
		http.Error(w, "should not be used", 500)
	}))
	defer imageProxy.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = direct.URL
	s.catalog.proxyBase = proxy.URL
	s.catalog.imageBase = image.URL + "/"
	s.catalog.imageProxyBase = imageProxy.URL + "/"
	s.state.TMDBToken = token
	for _, page := range []string{"1", "2"} {
		w := send(t, s, "GET", "/api/catalog/movie?query="+url.QueryEscape("星光")+"&page="+page, "")
		if w.Code != 200 || !strings.Contains(w.Body.String(), "星光") || strings.Contains(w.Body.String(), token) {
			t.Fatalf("search fallback: %d %s", w.Code, w.Body.String())
		}
	}
	if directCalls.Load() != 1 || proxyCalls.Load() != 2 {
		t.Fatalf("fallback hold failed: %d/%d", directCalls.Load(), proxyCalls.Load())
	}
	w := send(t, s, "GET", "/api/catalog/artwork/w342/abc.jpg", "")
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/jpeg" || artCalls.Load() != 1 || artProxyCalls.Load() != 0 {
		t.Fatal("image route not independent", w.Code)
	}
	w = send(t, s, "GET", "/api/catalog/connection", "")
	if !strings.Contains(w.Body.String(), `"active":"proxy"`) || !strings.Contains(w.Body.String(), `"active":"direct"`) || strings.Contains(w.Body.String(), token) {
		t.Fatal(w.Body.String())
	}
	for _, p := range []string{"/api/catalog/artwork/w342/../abc.jpg", "/api/catalog/artwork/https://evil.test/a.jpg", "/api/catalog/artwork/w342/abc.jpg?api_key=x", "/api/catalog/artwork/w342/a.svg", "/api/catalog/artwork/w99999/a.jpg"} {
		if w := send(t, s, "GET", p, ""); w.Code < 400 {
			t.Fatal("invalid artwork accepted", p)
		}
	}
	if artCalls.Load() != 1 || artProxyCalls.Load() != 0 {
		t.Fatal("invalid image path reached upstream")
	}
}
func TestTMDBRouteModeAndFallbackDoNotLeakOrOverride(t *testing.T) {
	var directCalls, proxyCalls, redirectCalls atomic.Int32
	unsafeRedirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { redirectCalls.Add(1); w.WriteHeader(500) }))
	defer unsafeRedirect.Close()
	key := strings.Repeat("a", 32)
	direct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		directCalls.Add(1)
		if r.URL.Query().Get("api_key") != key {
			t.Error("missing key")
		}
		writeJSON(w, 200, map[string]int{"id": 7})
	}))
	defer direct.Close()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyCalls.Add(1)
		if r.URL.Query().Get("api_key") != key {
			t.Error("missing allowed key")
		}
		http.Redirect(w, r, unsafeRedirect.URL+"?api_key="+key, 302)
	}))
	defer proxy.Close()
	c := newCatalogService()
	c.base = direct.URL
	c.proxyBase = proxy.URL
	c.routes.setMode("proxy")
	var value struct {
		ID int `json:"id"`
	}
	if code, err := c.get(context.Background(), key, "/movie/7", url.Values{}, &value); err != nil || code != 200 || value.ID != 7 {
		t.Fatalf("proxy fallback %d %v", code, err)
	}
	if directCalls.Load() != 1 || proxyCalls.Load() != 1 || redirectCalls.Load() != 0 {
		t.Fatal("wrong attempt count")
	}
	c.routes.setMode("direct")
	if _, err := c.get(context.Background(), key, "/movie/8", url.Values{}, &value); err != nil {
		t.Fatal(err)
	}
	if proxyCalls.Load() != 1 {
		t.Fatal("explicit direct mode contacted proxy")
	}
	var r tmdbRoutes
	r.setMode("auto")
	now := time.Now()
	_, gen := r.plan("api", true, now)
	r.record("api", "proxy", gen, true, now)
	if plan, _ := r.plan("api", true, now.Add(time.Minute)); plan[0] != "proxy" {
		t.Fatal(plan)
	}
	r.record("api", "proxy", gen, true, now.Add(time.Minute))
	if plan, _ := r.plan("api", true, now.Add(tmdbRouteHold+time.Second)); plan[0] != "direct" {
		t.Fatal("fallback hold was extended", plan)
	}
	r.setMode("direct")
	r.record("api", "proxy", gen, true, now)
	if plan, _ := r.plan("api", true, now); len(plan) != 1 || plan[0] != "direct" {
		t.Fatal(plan)
	}
}
func TestTMDBConnectionPreferencePersistsAndValidates(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	dir := t.TempDir()
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	p := s.state.Settings
	p.TMDBConnection = "proxy"
	body, _ := json.Marshal(p)
	if w := send(t, s, "PUT", "/api/settings", string(body)); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	restarted := New(product.Load(), "test", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if restarted.state.Settings.TMDBConnection != "proxy" || restarted.catalog.routes.status()["mode"] != "proxy" {
		t.Fatal("preference not restored")
	}
	p.TMDBConnection = "https://evil.invalid"
	body, _ = json.Marshal(p)
	if w := send(t, s, "PUT", "/api/settings", string(body)); w.Code != 400 {
		t.Fatal("arbitrary proxy allowed", w.Code)
	}
}

func TestTMDBArtworkFallsBackWithoutCredentialAndNoProxyInDirectMode(t *testing.T) {
	var hits atomic.Int32
	direct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "blocked", 502) }))
	defer direct.Close()
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/w780/backdrop.jpg" || r.Header.Get("Authorization") != "" || r.URL.RawQuery != "" {
			t.Error("credential or wrong path")
		}
		w.Write([]byte{0xff, 0xd8, 0xff, 0xe0})
	}))
	defer proxy.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.imageBase = direct.URL + "/"
	s.catalog.imageProxyBase = proxy.URL + "/"
	s.state.TMDBToken = "do-not-send-to-image"
	if w := send(t, s, "GET", "/api/catalog/artwork/w780/backdrop.jpg", ""); w.Code != 200 || hits.Load() != 1 {
		t.Fatal(w.Code, hits.Load())
	}
	s.catalog.routes.setMode("direct")
	if w := send(t, s, "GET", "/api/catalog/artwork/w780/backdrop.jpg", ""); w.Code != 502 || hits.Load() != 1 {
		t.Fatal("explicit direct contacted proxy", w.Code, hits.Load())
	}
}

func TestTMDBBackupProxyHoldAndDirectOnly(t *testing.T) {
	var directCalls, primaryCalls, backupCalls atomic.Int32
	direct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { directCalls.Add(1); http.Error(w, "blocked", 500) }))
	defer direct.Close()
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { primaryCalls.Add(1); http.Error(w, "blocked", 502) }))
	defer primary.Close()
	backup := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		backupCalls.Add(1)
		if r.Header.Get("Authorization") != "Bearer test-credential" {
			t.Error("metadata auth missing")
		}
		writeJSON(w, 200, map[string]int{"id": 42})
	}))
	defer backup.Close()
	c := newCatalogService()
	c.base = direct.URL
	c.proxyBase = primary.URL
	c.backupProxyBase = backup.URL
	c.routes.setMode("proxy")
	var value map[string]int
	for _, path := range []string{"/movie/42", "/movie/43"} {
		if _, _, err := c.fetchTMDB(context.Background(), "api", path, "test-credential", false, &value); err != nil || value["id"] != 42 {
			t.Fatal(err, value)
		}
	}
	if primaryCalls.Load() != 1 || backupCalls.Load() != 2 || directCalls.Load() != 0 {
		t.Fatal(primaryCalls.Load(), backupCalls.Load(), directCalls.Load())
	}
	status := c.routes.status()["api"].(tmdbRouteStatus)
	if status.Active != "proxy" || status.Provider != "skaz" || !status.Fallback {
		t.Fatal(status)
	}
	c.routes.setMode("direct")
	_, _, _ = c.fetchTMDB(context.Background(), "api", "/movie/44", "test-credential", false, &value)
	if directCalls.Load() != 1 || primaryCalls.Load() != 1 || backupCalls.Load() != 2 {
		t.Fatal("direct mode contacted a proxy")
	}
}
