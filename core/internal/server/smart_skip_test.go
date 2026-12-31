package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSmartSkipConsensus(t *testing.T) {
	a := &skipRange{Start: 12, End: 90}
	b := &skipRange{Start: 14, End: 93}
	c := &skipRange{Start: 14, End: 170}
	if result := skipConsensus([]*skipRange{a}, false); result == nil || result.Verified {
		t.Fatalf("single result: %#v", result)
	}
	if result := skipConsensus([]*skipRange{a}, true); result != nil {
		t.Fatalf("conflicting single result: %#v", result)
	}
	if result := skipConsensus([]*skipRange{a, b, c}, false); result == nil || !result.Verified || result.Start != 14 || result.End != 90 {
		t.Fatalf("majority result: %#v", result)
	}
	if result := skipConsensus([]*skipRange{a, c}, false); result != nil {
		t.Fatalf("conflict result: %#v", result)
	}
	if validSkipRange(&skipRange{Start: 20, End: 150}, 1800, true) || validSkipRange(&skipRange{Start: 0, End: 900}, 1800, false) {
		t.Fatal("unsafe range accepted")
	}
}
func TestSmartSkipWireProviders(t *testing.T) {
	a := parseSkipProvider(0, []byte(`{"intro":[{"start_ms":12000,"end_ms":90000}],"credits":[{"start_ms":1700000,"end_ms":null}]}`), 1800)
	if a.Intro == nil || a.Intro.End != 90 || a.Outro == nil || a.Outro.End != 1800 {
		t.Fatalf("TheIntroDB: %#v", a)
	}
	b := parseSkipProvider(1, []byte(`{"segments":{"intro":{"start_ms":12500,"end_ms":90500,"match":"out-of-range"},"outro":{"start_ms":1700000,"end_ms":1790000}}}`), 1800)
	if b.Intro != nil || b.noIntro || b.Outro == nil || b.Outro.End != 1790 {
		t.Fatalf("SkipDB: %#v", b)
	}
	c := parseSkipProvider(2, []byte(`{"no_intro":true,"intro":null,"outro":{"start_sec":1701,"end_sec":1790}}`), 1800)
	if !c.noIntro || c.Intro != nil || c.Outro == nil || c.Outro.Start != 1701 {
		t.Fatalf("IntroDB.app: %#v", c)
	}
}
func TestSmartSkipRequestsParallelAndBounded(t *testing.T) {
	started := make(chan struct{}, 3)
	release := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		switch r.URL.Path {
		case "/0":
			w.Write([]byte(`{"season":1,"episode":2,"intro":[{"start_ms":12000,"end_ms":90000}]}`))
		case "/1":
			w.Write([]byte(`{"imdb_id":"tt0012345","season":1,"episode":2,"segments":{"intro":{"start_ms":13000,"end_ms":91000}}}`))
		case "/2":
			w.Write([]byte(`{"imdb_id":"tt0012345","season":1,"episode":2,"intro":{"start_sec":13,"end_sec":92}}`))
		}
	}))
	defer upstream.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	done := make(chan skipRanges, 1)
	go func() {
		done <- collectSkipRanges(ctx, upstream.Client(), []string{upstream.URL + "/0?imdb_id=tt0012345&season=1&episode=2", upstream.URL + "/1?imdb_id=tt0012345&season=1&episode=2", upstream.URL + "/2?imdb_id=tt0012345&season=1&episode=2"}, 1800)
	}()
	for i := 0; i < 3; i++ {
		select {
		case <-started:
		case <-ctx.Done():
			close(release)
			t.Fatal("provider requests were not parallel")
		}
	}
	close(release)
	result := <-done
	if result.Intro == nil || !result.Intro.Verified || result.Intro.Start != 13 || result.Intro.End != 90 {
		t.Fatalf("parallel result: %#v", result.Intro)
	}
}
