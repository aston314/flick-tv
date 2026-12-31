package server

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"
)

// Fixed public metadata endpoints; no playback URLs, account credentials, or
// viewing history are sent. Requests are scoped to one active episode.
var smartSkipIMDb = regexp.MustCompile("^tt[0-9]{7,12}$")

type skipRange struct {
	Start       float64 `json:"start"`
	End         float64 `json:"end"`
	Verified    bool    `json:"verified,omitempty"`
	InferredEnd bool    `json:"-"`
}
type skipRanges struct {
	Intro *skipRange `json:"intro,omitempty"`
	Outro *skipRange `json:"outro,omitempty"`
}
type skipVote struct {
	skipRanges
	noIntro bool
	noOutro bool
}
type skipWireRange struct {
	Match    string   `json:"match"`
	StartMS  *float64 `json:"start_ms"`
	EndMS    *float64 `json:"end_ms"`
	StartSec *float64 `json:"start_sec"`
	EndSec   *float64 `json:"end_sec"`
}

func (r skipWireRange) rangeFor(duration float64, credits bool) *skipRange {
	if r.StartMS != nil {
		r.StartSec = new(float64)
		*r.StartSec = *r.StartMS / 1000
	}
	if r.EndMS != nil {
		r.EndSec = new(float64)
		*r.EndSec = *r.EndMS / 1000
	}
	if r.StartSec == nil {
		return nil
	}
	// A known credits start with a null end is conventionally credits until EOF.
	// It still requires independent agreement on both resulting boundaries.
	inferredEnd := r.EndSec == nil && credits
	if inferredEnd {
		r.EndSec = &duration
	}
	if r.EndSec == nil {
		return nil
	}
	return &skipRange{Start: *r.StartSec, End: *r.EndSec, InferredEnd: inferredEnd}
}
func validSkipRange(r *skipRange, duration float64, outro bool) bool {
	if r == nil || math.IsNaN(r.Start) || math.IsNaN(r.End) || r.Start < 0 || r.End > duration || r.End-r.Start < 2 || r.End-r.Start > 360 {
		return false
	}
	if outro {
		return r.Start >= duration*0.75
	}
	return r.End <= math.Min(600, duration*0.35)
}

// Select an independently supported segment where available; a single valid
// source may suggest (never automatically skip) only without conflicting evidence.
func skipConsensus(candidates []*skipRange, conflict bool) *skipRange {
	if len(candidates) == 0 {
		return nil
	}
	if len(candidates) == 1 {
		if conflict || candidates[0].InferredEnd {
			return nil
		}
		return candidates[0]
	}
	intersect := func(group []*skipRange) *skipRange {
		minStart, maxStart := group[0].Start, group[0].Start
		minEnd, maxEnd := group[0].End, group[0].End
		for _, r := range group[1:] {
			minStart = math.Min(minStart, r.Start)
			maxStart = math.Max(maxStart, r.Start)
			minEnd = math.Min(minEnd, r.End)
			maxEnd = math.Max(maxEnd, r.End)
		}
		if maxStart-minStart > 5 || maxEnd-minEnd > 5 || minEnd-maxStart < 2 {
			return nil
		}
		return &skipRange{Start: maxStart, End: minEnd, Verified: true}
	}
	if all := intersect(candidates); all != nil {
		return all
	}
	var pairs []*skipRange
	for i := 0; i < len(candidates); i++ {
		for j := i + 1; j < len(candidates); j++ {
			if pair := intersect([]*skipRange{candidates[i], candidates[j]}); pair != nil {
				pairs = append(pairs, pair)
			}
		}
	}
	if len(pairs) == 1 {
		return pairs[0]
	}
	return nil
}
func parseSkipProvider(provider int, data []byte, duration float64) skipVote {
	var result skipVote
	switch provider {
	case 0:
		var payload struct {
			Intro   []skipWireRange `json:"intro"`
			Credits []skipWireRange `json:"credits"`
		}
		if json.Unmarshal(data, &payload) != nil {
			return result
		}
		if len(payload.Intro) > 1 {
			result.noIntro = true
		}
		if len(payload.Credits) > 1 {
			result.noOutro = true
		}
		if len(payload.Intro) == 1 {
			result.Intro = payload.Intro[0].rangeFor(duration, false)
		}
		if len(payload.Credits) == 1 {
			result.Outro = payload.Credits[0].rangeFor(duration, true)
		}
	case 1:
		var payload struct {
			Segments struct {
				Intro *skipWireRange `json:"intro"`
				Outro *skipWireRange `json:"outro"`
			} `json:"segments"`
		}
		if json.Unmarshal(data, &payload) != nil {
			return result
		}
		if payload.Segments.Intro != nil {
			if payload.Segments.Intro.Match == "out-of-range" {
				/* SkipDB explicitly reports this cut does not match: abstain. */
			} else {
				result.Intro = payload.Segments.Intro.rangeFor(duration, false)
			}
		}
		if payload.Segments.Outro != nil {
			if payload.Segments.Outro.Match == "out-of-range" {
				/* Different cut: abstain. */
			} else {
				result.Outro = payload.Segments.Outro.rangeFor(duration, false)
			}
		}
	case 2:
		var payload struct {
			Intro   *skipWireRange `json:"intro"`
			Outro   *skipWireRange `json:"outro"`
			NoIntro bool           `json:"no_intro"`
			NoOutro bool           `json:"no_outro"`
		}
		if json.Unmarshal(data, &payload) != nil {
			return result
		}
		result.noIntro = payload.NoIntro
		result.noOutro = payload.NoOutro
		if payload.Intro != nil {
			if !result.noIntro {
				result.Intro = payload.Intro.rangeFor(duration, false)
			}
		}
		if payload.Outro != nil {
			if !result.noOutro {
				result.Outro = payload.Outro.rangeFor(duration, false)
			}
		}
	}
	return result
}
func collectSkipRanges(ctx context.Context, client *http.Client, targets []string, duration float64) skipRanges {
	type fetched struct {
		provider int
		ranges   skipVote
	}
	results := make(chan fetched, len(targets))
	for i, target := range targets {
		go func(provider int, target string) {
			result := fetched{provider: provider}
			defer func() { results <- result }()
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
			if err != nil {
				return
			}
			req.Header.Set("Accept", "application/json")
			resp, err := client.Do(req)
			if err != nil {
				return
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return
			}
			data, err := io.ReadAll(io.LimitReader(resp.Body, 65537))
			if err != nil || len(data) > 65536 {
				return
			}
			var identity struct {
				IMDb    string `json:"imdb_id"`
				Season  *int   `json:"season"`
				Episode *int   `json:"episode"`
			}
			if json.Unmarshal(data, &identity) != nil {
				return
			}
			q := req.URL.Query()
			season, _ := strconv.Atoi(q.Get("season"))
			episode, _ := strconv.Atoi(q.Get("episode"))
			if (identity.IMDb != "" && identity.IMDb != q.Get("imdb_id")) || (provider != 0 && identity.IMDb != q.Get("imdb_id")) || identity.Season == nil || *identity.Season != season || identity.Episode == nil || *identity.Episode != episode {
				return
			}
			result.ranges = parseSkipProvider(provider, data, duration)
		}(i, target)
	}
	var intro, outro []*skipRange
	invalidIntro, invalidOutro := false, false
	for i := 0; i < len(targets); i++ {
		select {
		case result := <-results:
			invalidIntro = invalidIntro || result.ranges.noIntro
			invalidOutro = invalidOutro || result.ranges.noOutro
			// Invalid ranges do not vote; explicit negative or ambiguous metadata
			// still counts as conflict when there is no majority.
			if result.ranges.Intro != nil {
				if validSkipRange(result.ranges.Intro, duration, false) {
					intro = append(intro, result.ranges.Intro)
				}
			}
			if result.ranges.Outro != nil {
				if validSkipRange(result.ranges.Outro, duration, true) {
					outro = append(outro, result.ranges.Outro)
				}
			}
		case <-ctx.Done():
			if ctx.Err() == context.Canceled {
				return skipRanges{}
			}
			i = len(targets) // a slow/unavailable source is not a conflicting vote
		}
	}
	result := skipRanges{}
	result.Intro = skipConsensus(intro, invalidIntro)
	result.Outro = skipConsensus(outro, invalidOutro)
	return result
}
func (s *Server) smartSkip(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	imdb := q.Get("imdbId")
	season, e1 := strconv.Atoi(q.Get("season"))
	episode, e2 := strconv.Atoi(q.Get("episode"))
	duration, e3 := strconv.ParseFloat(q.Get("duration"), 64)
	if r.Method != http.MethodGet || !smartSkipIMDb.MatchString(imdb) || e1 != nil || e2 != nil || e3 != nil || season < 0 || season > 1000 || episode < 1 || episode > 10000 || math.IsNaN(duration) || math.IsInf(duration, 0) || duration < 180 || duration > 14400 {
		http.Error(w, "invalid episode metadata", http.StatusBadRequest)
		return
	}
	if s.fixture {
		writeJSON(w, http.StatusOK, skipRanges{})
		return
	}
	identity := url.Values{"imdb_id": {imdb}, "season": {strconv.Itoa(season)}, "episode": {strconv.Itoa(episode)}}
	base := identity.Encode()
	targets := []string{
		"https://api.theintrodb.org/v4/media?" + base + "&duration_ms=" + strconv.FormatInt(int64(math.Round(duration*1000)), 10),
		"https://api.skipdb.tv/api/segments?" + base + "&duration=" + strconv.FormatFloat(duration, 'f', 3, 64),
		"https://api.introdb.app/segments?" + base,
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2500*time.Millisecond)
	defer cancel()
	client := &http.Client{Timeout: 2500 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	writeJSON(w, http.StatusOK, collectSkipRanges(ctx, client, targets, duration))
}
