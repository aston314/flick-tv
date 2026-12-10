package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestOnlineLookupCacheExpiryRefreshIsolationAndOwnership(t *testing.T) {
	c := newOnlineLookupCache()
	now := time.Now()
	c.now = func() time.Time { return now }
	ctx := context.Background()
	input := []byte("first")
	c.put(ctx, "one", input)
	input[0] = 'X'
	got, ok := c.get(ctx, "one")
	if !ok || string(got) != "first" {
		t.Fatal("cache retained caller bytes")
	}
	got[0] = 'Y'
	if again, _ := c.get(ctx, "one"); string(again) != "first" {
		t.Fatal("caller mutated cache")
	}
	c.put(ctx, "two", []byte("second"))
	if _, ok = c.get(context.WithValue(ctx, onlineFreshKey, true), "one"); ok {
		t.Fatal("refresh reused old result")
	}
	if _, ok = c.get(ctx, "one"); ok {
		t.Fatal("failed refresh can resurrect stale result")
	}
	if _, ok = c.get(ctx, "two"); !ok {
		t.Fatal("refresh evicted unrelated film")
	}
	now = now.Add(onlineCacheTTL)
	if _, ok = c.get(ctx, "two"); ok || c.stats()["bytes"] != 0 {
		t.Fatal("expired result survived")
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	c.put(cancelled, "cancelled", []byte("unused"))
	c.put(ctx, "empty", nil)
	c.put(ctx, "oversized", make([]byte, onlineCacheMaxEntryBytes+1))
	if c.stats()["entries"] != 0 {
		t.Fatal("cached cancelled/empty/oversized result")
	}
}

func TestOnlineLookupCacheBoundsAndConcurrentAccess(t *testing.T) {
	c := newOnlineLookupCache()
	ctx := context.Background()
	for i := 0; i < 40; i++ {
		c.put(ctx, fmt.Sprint(i), make([]byte, onlineCacheMaxEntryBytes))
	}
	if stats := c.stats(); stats["bytes"] > onlineCacheMaxBytes || stats["entries"] > onlineCacheMaxEntries {
		t.Fatal(stats)
	}
	c = newOnlineLookupCache()
	var wg sync.WaitGroup
	for i := 0; i < 40; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			key := fmt.Sprint(i)
			for j := 0; j < 4; j++ {
				c.put(ctx, key, []byte("data"))
				c.get(ctx, key)
				c.stats()
			}
		}(i)
	}
	wg.Wait()
	if stats := c.stats(); stats["entries"] != onlineCacheMaxEntries || stats["bytes"] != 4*onlineCacheMaxEntries {
		t.Fatal(stats)
	}
}

func TestOnlineSDKCacheScopesIdentityAndRebuildsSelectedLease(t *testing.T) {
	s := newOnlineService()
	calls := 0
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"ok":true,"streams":[{"url":"https://media.example/a.m3u8","type":"hls","label":"Cinejoy - Nebula"},{"url":"https://media.example/b.m3u8","type":"hls","label":"Cinejoy - Light"}]}`))}, nil
	})
	ctx := context.Background()
	movie := sourceIdentity{Kind: "movie", TMDBID: 603}
	first, err := s.resolveProvider(ctx, "cinejoy", movie)
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.resolveProvider(ctx, "cinejoy", movie, "cinejoy-light")
	if err != nil || calls != 1 || second.LineID != "cinejoy-light" || first.Items[0].Source == second.Items[0].Source {
		t.Fatal("line switch did not reuse raw metadata", calls, err)
	}
	// Re-parsing the raw response preserves the provider default and creates
	// the correct lease even after selecting another line from the same bytes.
	again, err := s.resolveProvider(ctx, "cinejoy", movie)
	if err != nil || again.LineID != "cinejoy-nebula" || calls != 1 {
		t.Fatal("cached selected-line mutation", calls, err)
	}
	season, episode := 1, 1
	identities := []sourceIdentity{{Kind: "movie", TMDBID: 604}, {Kind: "tv", TMDBID: 603, Season: &season, Episode: &episode}}
	for _, id := range identities {
		if _, err = s.resolveProvider(ctx, "cinejoy", id); err != nil {
			t.Fatal(err)
		}
	}
	episode = 2
	if _, err = s.resolveProvider(ctx, "cinejoy", identities[1]); err != nil {
		t.Fatal(err)
	}
	season = 2
	if _, err = s.resolveProvider(ctx, "cinejoy", identities[1]); err != nil {
		t.Fatal(err)
	}
	if _, err = s.resolveProvider(ctx, "hexa", movie); err != nil {
		t.Fatal(err)
	}
	if calls != 6 {
		t.Fatal("provider/title/season/episode cache collision", calls)
	}
	if _, err = s.resolveProvider(context.WithValue(ctx, onlineFreshKey, true), "cinejoy", movie); err != nil {
		t.Fatal(err)
	}
	if calls != 7 {
		t.Fatal("explicit refresh did not fetch", calls)
	}
}

func TestOnlineSDKDoesNotCacheFailedEmptyOrInvalidResults(t *testing.T) {
	for _, body := range []string{`broken`, `{"ok":false}`, `{"ok":true,"streams":[]}`} {
		t.Run(body, func(t *testing.T) {
			s := newOnlineService()
			calls := 0
			s.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
				calls++
				return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
			})
			for i := 0; i < 2; i++ {
				if _, err := s.resolveCinejoy(context.Background(), sourceIdentity{Kind: "movie", TMDBID: 603}); err == nil {
					t.Fatal("invalid response accepted")
				}
			}
			if calls != 2 || s.lookups.stats()["entries"] != 0 {
				t.Fatal("failed result cached", calls)
			}
		})
	}
}

func TestRegionalCacheSeparatesSearchDetailAndProviderEndpoints(t *testing.T) {
	s := newOnlineService()
	calls := 0
	s.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"list":[{"vod_id":9,"vod_name":"示例"}]}`))}, nil
	})
	ctx := context.Background()
	p := regionalOnlineProvider{Name: "测试", URL: "https://one.example/vod"}
	for _, raw := range []string{"ac=search&wd=one", "ac=search&wd=one", "ac=search&wd=two", "ac=detail&ids=9", "ac=detail&ids=9"} {
		q, _ := url.ParseQuery(raw)
		if _, err := s.regionalGet(ctx, p, q); err != nil {
			t.Fatal(err)
		}
	}
	p.URL = "https://two.example/vod"
	q, _ := url.ParseQuery("ac=detail&ids=9")
	if _, err := s.regionalGet(ctx, p, q); err != nil {
		t.Fatal(err)
	}
	if calls != 4 {
		t.Fatal("search/title/detail/provider cache collision", calls)
	}
}
