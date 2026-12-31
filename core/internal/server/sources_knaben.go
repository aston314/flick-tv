package server

import (
	"context"
	"errors"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// Knaben's v2 title index does not provide IMDb identity. First resolve the
// trusted TMDB item/IMDb pair; never query a user-supplied filename or infer an
// episode from the requested season. https://knaben.org/api/v2/
const knabenEndpoint = "https://api.knaben.org/v2/search"
const knabenPageSize = 150
const knabenObservedWindow = 24 * time.Hour

type knabenTitle struct {
	ID          int    `json:"id"`
	IMDB        string `json:"imdb_id"`
	ExternalIDs struct {
		IMDB string `json:"imdb_id"`
	} `json:"external_ids"`
	Title             string `json:"title"`
	Name              string `json:"name"`
	OriginalTitle     string `json:"original_title"`
	OriginalLanguage  string `json:"original_language"`
	OriginalName      string `json:"original_name"`
	ReleaseDate       string `json:"release_date"`
	FirstAirDate      string `json:"first_air_date"`
	AlternativeTitles struct {
		Titles  []knabenAlias `json:"titles"`
		Results []knabenAlias `json:"results"`
	} `json:"alternative_titles"`
}
type knabenAlias struct {
	Title   string `json:"title"`
	Country string `json:"iso_3166_1"`
}
type knabenHit struct {
	Title       string        `json:"title"`
	Hash        string        `json:"hash"`
	Magnet      string        `json:"magnetUrl"`
	Bytes       sourceNumber  `json:"bytes"`
	CategoryID  []int         `json:"categoryId"`
	Seeders     *sourceNumber `json:"seeders"`
	Peers       *sourceNumber `json:"peers"`
	LiveSeeders *sourceNumber `json:"liveSeeders"`
	LivePeers   *sourceNumber `json:"livePeers"`
	LastSeen    string        `json:"lastSeen"`
	Date        string        `json:"date"`
}
type knabenResponse struct {
	Hits  *[]knabenHit `json:"hits"`
	Total struct {
		Value    int    `json:"value"`
		Relation string `json:"relation"`
	} `json:"total"`
}

// A pair is atomic: do not mix two providers' values, or fill an unknown
// observed value with an unrelated reported count. Zero remains known zero.
type sourceCounts struct {
	Seeders *int   `json:"seeders"`
	Peers   *int   `json:"peers"`
	Basis   string `json:"basis"`
	SeenAt  int64  `json:"seenAt,omitempty"`
}

func validSourceCount(n *sourceNumber) *int {
	if n == nil || *n < 0 || *n > 1_000_000_000 {
		return nil
	}
	x := int(*n)
	return &x
}
func knabenCounts(hit knabenHit, now time.Time) *sourceCounts {
	counts := &sourceCounts{Seeders: validSourceCount(hit.Seeders), Peers: validSourceCount(hit.Peers), Basis: "reported"}
	seen, err := time.Parse(time.RFC3339, hit.LastSeen)
	// lastSeen is when Knaben saw the entry; not a connection or speed test.
	// Guard both clock skew and stale observations; retain missing vs zero.
	if err == nil && !seen.After(now.Add(5*time.Minute)) {
		counts.SeenAt = seen.Unix()
		if now.Sub(seen) > knabenObservedWindow {
			counts.Basis = "stale"
		}
		if now.Sub(seen) <= knabenObservedWindow {
			seed, peer := validSourceCount(hit.LiveSeeders), validSourceCount(hit.LivePeers)
			if seed != nil || peer != nil {
				counts.Seeders, counts.Peers, counts.Basis = seed, peer, "observed"
			}
		}
	}
	return counts
}
func countOrZero(n *int) int {
	if n == nil {
		return 0
	}
	return *n
}

func sourceCountsWins(current, incoming magnetChoice) bool {
	a, b := current.Counts, incoming.Counts
	if a == nil && b == nil {
		return incoming.Seeders > current.Seeders
	}
	af, bf := a != nil && a.Basis == "observed", b != nil && b.Basis == "observed"
	if af != bf {
		return bf
	}
	as, bs := a != nil && a.Basis == "stale", b != nil && b.Basis == "stale"
	if as != bs {
		return !bs
	}
	if af && bf && a.SeenAt != b.SeenAt {
		return b.SeenAt > a.SeenAt
	}
	ak, bk := a == nil || a.Seeders != nil, b == nil || b.Seeders != nil
	if ak != bk {
		return bk
	}
	if current.Seeders != incoming.Seeders {
		return incoming.Seeders > current.Seeders
	}
	// Prefer a known coherent pair when counts tie.
	if a != nil && b != nil {
		return a.Peers == nil && b.Peers != nil
	}
	return b != nil && b.Seeders != nil && b.Peers != nil
}
func applySourceCounts(current *magnetChoice, incoming magnetChoice) {
	if !sourceCountsWins(*current, incoming) {
		return
	}
	current.Seeders = incoming.Seeders
	// Preserve existing behavior for providers without richer count evidence.
	if current.Counts != nil || incoming.Counts != nil {
		current.Peers = incoming.Peers
		current.Counts = incoming.Counts
	}
}

var knabenWords = regexp.MustCompile(`[\p{L}\p{N}]+`)
var knabenYear = regexp.MustCompile(`^(?:19|20)[0-9]{2}$`)
var knabenTVStart = regexp.MustCompile(`(?i)^(?:s[0-9]{1,2}(?:[ ._-]*e[0-9]{1,3}|[^a-z0-9]|$)|[0-9]{1,2}x[0-9]{2,3}(?:[^a-z0-9]|$)|season(?:s)?[ ._-]+[0-9]{1,2}(?:[^a-z0-9]|$)|complete[ ._-]+(?:series|seasons)|all[ ._-]+seasons)`)

func knabenTitleKey(s string) string {
	return strings.Join(knabenWords.FindAllString(strings.ToLower(s), -1), " ")
}
func validKnabenTitle(s string) bool {
	return len(strings.TrimSpace(s)) > 0 && utf8.ValidString(s) && len(s) <= 300 && knabenTitleKey(s) != "" && strings.IndexFunc(s, unicode.IsControl) < 0
}
func (t knabenTitle) identityIMDb() string {
	a, b := normalizeIMDB(t.IMDB), normalizeIMDB(t.ExternalIDs.IMDB)
	if a != "" && b != "" && a != b {
		return ""
	}
	if b != "" {
		return b
	}
	return a
}
func (t knabenTitle) knownNames(kind string) []string {
	original, local := t.OriginalTitle, t.Title
	if kind == "tv" {
		original, local = t.OriginalName, t.Name
	}
	aliases := []string{}
	seen := map[string]bool{}
	add := func(s string) {
		s = strings.TrimSpace(s)
		k := knabenTitleKey(s)
		if validKnabenTitle(s) && !seen[k] && len(aliases) < 32 {
			seen[k] = true
			aliases = append(aliases, s)
		}
	}
	add(original)
	alternatives := append(append([]knabenAlias{}, t.AlternativeTitles.Titles...), t.AlternativeTitles.Results...)
	// Official alternatives are used only for existing capture-label matching.
	for _, a := range alternatives {
		if a.Country == "US" || a.Country == "GB" {
			add(a.Title)
		}
	}
	add(local)
	for _, a := range alternatives {
		add(a.Title)
	}
	return aliases
}
func knabenReleaseTail(title string, aliases []string) (string, bool) {
	for _, alias := range aliases {
		wanted := knabenWords.FindAllString(strings.ToLower(alias), -1)
		words := knabenWords.FindAllStringIndex(title, -1)
		if len(wanted) == 0 || len(words) <= len(wanted) {
			continue
		}
		match := true
		for i, w := range wanted {
			p := words[i]
			if strings.ToLower(title[p[0]:p[1]]) != w {
				match = false
				break
			}
		}
		if !match {
			continue
		}
		// Require an exact token prefix (not e.g. "Film Returns" for
		// "Film"), then validate the first token after it.
		return strings.TrimSpace(title[words[len(wanted)][0]:]), true
	}
	return "", false
}
func knabenCategory(kind string) int {
	if kind == "tv" {
		return 2000000
	}
	return 3000000
}
func validKnabenCategory(ids []int, kind string) bool {
	want := knabenCategory(kind)
	for _, id := range ids {
		if id == want {
			return true
		}
	}
	return false
}
func knabenNormalize(hit knabenHit, kind string, aliases []string, year string, now time.Time) (magnetChoice, bool) {
	title := strings.TrimSpace(html.UnescapeString(hit.Title))
	if len(title) > 1024 || !utf8.ValidString(title) || strings.IndexFunc(title, unicode.IsControl) >= 0 || !validKnabenCategory(hit.CategoryID, kind) {
		return magnetChoice{}, false
	}
	// Match the longest aliases first so a shorter title cannot mask a
	// legitimate official subtitle/extended alternative.
	tail, ok := knabenReleaseTail(title, aliases)
	if !ok {
		return magnetChoice{}, false
	}
	first := knabenWords.FindStringIndex(tail)
	if first == nil {
		return magnetChoice{}, false
	}
	token := tail[first[0]:first[1]]
	if kind == "movie" {
		if year == "" || token != year {
			return magnetChoice{}, false
		}
		if _, _, _, _, tvFound := classifyTVRelease(tail); tvFound {
			return magnetChoice{}, false
		}
	} else {
		if knabenYear.MatchString(token) {
			if year == "" || token != year {
				return magnetChoice{}, false
			}
			tail = strings.TrimLeftFunc(tail[first[1]:], func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
		}
		if !knabenTVStart.MatchString(tail) {
			return magnetChoice{}, false
		}
	}
	hash := canonicalHash(hit.Hash)
	if hash == "" {
		return magnetChoice{}, false
	}
	if hit.Magnet != "" {
		_, mhash := normalizeMagnet(hit.Magnet, "", title)
		if mhash != hash {
			return magnetChoice{}, false
		}
	}
	// Use the existing normalized magnet with the verified hash and known
	// trackers only. Never follow index-provided URLs/trackers or download media.
	magnet, hash := normalizeMagnet("", hash, title)
	if hash == "" {
		return magnetChoice{}, false
	}
	c := knabenCounts(hit, now)
	item := magnetChoice{Title: title, Filename: title, Hash: hash, Magnet: magnet, Provider: "Knaben", Quality: releaseQuality(title), Codec: releaseCodec(title), Release: releaseType(title), SourceCapture: captureFromTail(cleanCaptureName(tail), kind, true), Counts: c, Seeders: countOrZero(c.Seeders), Peers: countOrZero(c.Peers)}
	if hit.Bytes > 0 {
		item.SizeBytes = int64(hit.Bytes)
		item.Size = formatSourceBytes(item.SizeBytes)
	}
	if d, e := time.Parse(time.RFC3339, hit.Date); e == nil {
		item.Uploaded = d.Unix()
	}
	if kind == "tv" {
		season, episode, pack, series, ok := classifyTVRelease(tail)
		if !ok {
			return magnetChoice{}, false
		}
		item.Season, item.Episode, item.Pack, item.SeriesPack = season, episode, pack, series
	}
	return item, true
}

// Knaben alone uses the configured regional metadata proxy first. A valid
// empty result is authoritative, not a reason to duplicate requests. Both
// routes share the original bounded request budget and cancellation.
func (s *sourceService) knabenSearch(ctx context.Context, params url.Values) (knabenResponse, error) {
	budget, cancel := upstreamRequestBudget(ctx, s.client)
	defer cancel()
	query := "?" + params.Encode()
	fetch := func(routeCtx context.Context, endpoint string) (knabenResponse, error) {
		var result knabenResponse
		err := s.get(routeCtx, endpoint+query, &result)
		if err == nil && result.Hits == nil {
			err = errors.New("Knaben 返回数据异常")
		}
		return result, err
	}
	if s.knabenProxy != "" {
		proxyCtx, stopProxy := context.WithTimeout(budget, 6*time.Second)
		result, err := fetch(proxyCtx, s.knabenProxy)
		stopProxy()
		if err == nil {
			return result, nil
		}
		if budget.Err() != nil {
			return knabenResponse{}, budget.Err()
		}
	}
	return fetch(budget, s.knaben)
}

// Accept the official en-US title (including numbers and Latin diacritics).
// TMDB can fall back to the original untranslated title when English is absent.
func validKnabenEnglishTitle(name string) bool {
	if !validKnabenTitle(name) {
		return false
	}
	return strings.IndexFunc(name, func(r rune) bool {
		return unicode.IsLetter(r) && !unicode.In(r, unicode.Latin)
	}) < 0
}

func (t knabenTitle) englishName(kind string) string {
	name := t.Title
	if kind == "tv" {
		name = t.Name
	}
	name = strings.TrimSpace(name)
	if !validKnabenEnglishTitle(name) {
		return ""
	}
	return name
}

func (s *sourceService) knabenChoices(ctx context.Context, kind string, title knabenTitle, name string) ([]magnetChoice, string, error) {
	name = strings.TrimSpace(name)
	if !validKnabenEnglishTitle(name) {
		return nil, "暂无英文片名", nil
	}
	date := title.ReleaseDate
	if kind == "tv" {
		date = title.FirstAirDate
	}
	year := ""
	if len(date) >= 4 && knabenYear.MatchString(date[:4]) {
		year = date[:4]
	}
	if kind == "movie" && year == "" {
		return nil, "暂无可确认的上映年份", nil
	}
	if err := ctx.Err(); err != nil {
		return nil, "", err
	}
	query := name
	if kind == "movie" {
		query += " " + year
	}
	params := url.Values{"q": {query}, "c": {strconv.Itoa(knabenCategory(kind))}, "o": {"seeders"}, "d": {"desc"}, "s": {strconv.Itoa(knabenPageSize)}, "dead": {""}}
	payload, err := s.knabenSearch(ctx, params)
	if err != nil {
		return nil, "", err
	}
	byHash := map[string]magnetChoice{}
	conflicts := map[string]bool{}
	filtered := 0
	now := time.Now()
	for _, hit := range (*payload.Hits)[:min(len(*payload.Hits), knabenPageSize)] {
		item, ok := knabenNormalize(hit, kind, []string{name}, year, now)
		if !ok {
			filtered++
			continue
		}
		if previous, exists := byHash[item.Hash]; exists {
			if kind == "tv" && (previous.Season != item.Season || previous.Episode != item.Episode || previous.Pack != item.Pack || previous.SeriesPack != item.SeriesPack) {
				conflicts[item.Hash] = true
				continue
			}
			applySourceCounts(&previous, item)
			mergeCaptureHint(&previous, item)
			byHash[item.Hash] = previous
		} else {
			byHash[item.Hash] = item
		}
	}
	items := make([]magnetChoice, 0, len(byHash))
	for hash, item := range byHash {
		if !conflicts[hash] {
			items = append(items, item)
		} else {
			filtered++
		}
	}
	sort.Slice(items, func(i, j int) bool { return items[i].Hash < items[j].Hash })
	items = mergeChoices(items)
	notes := []string{}
	if filtered > 0 {
		notes = append(notes, "已过滤无法确认身份或季集的结果")
	}
	if payload.Total.Value > knabenPageSize || len(*payload.Hits) > knabenPageSize {
		notes = append(notes, "最多搜索150条")
	}
	return items, strings.Join(notes, " · "), nil
}

func (s *Server) knabenProvider(ctx context.Context, identity sourceIdentity, imdb, token string, refresh bool) sourceResult {
	key := identity.Kind + ":" + imdb + ":knaben"
	service := &s.sources
	service.mu.Lock()
	cached, ok := service.cache[key]
	service.mu.Unlock()
	if !refresh && ok && time.Now().Before(cached.until) {
		result := cached.result
		result.Cached = true
		return result
	}
	started := time.Now()
	result := sourceResult{IMDBID: imdb, Items: []magnetChoice{}}
	status := providerStatus{Name: "Knaben", Status: "ok"}
	var title knabenTitle
	path := "/" + identity.Kind + "/" + strconv.Itoa(identity.TMDBID)
	_, err := s.catalog.get(ctx, token, path, url.Values{"append_to_response": {catalogDetailAppend}}, &title)
	var items []magnetChoice
	var message string
	if err == nil && (title.ID != identity.TMDBID || (title.identityIMDb() != "" && title.identityIMDb() != imdb)) {
		err = fmt.Errorf("TMDB 影片标识不匹配")
	}
	if err == nil {
		// The existing Chinese detail cache already contains the original English
		// title for English-language works. Otherwise resolve the official en-US
		// title once through the same TMDB cache and network policy.
		name := ""
		if title.OriginalLanguage == "en" {
			name = title.OriginalTitle
			if identity.Kind == "tv" {
				name = title.OriginalName
			}
		}
		if !validKnabenEnglishTitle(name) {
			var english knabenTitle
			_, err = s.catalog.get(ctx, token, path, url.Values{"append_to_response": {catalogDetailAppend}, "language": {"en-US"}}, &english)
			if err == nil && (english.ID != identity.TMDBID || (english.identityIMDb() != "" && english.identityIMDb() != imdb)) {
				err = fmt.Errorf("TMDB 影片标识不匹配")
			}
			if err == nil {
				name = english.englishName(identity.Kind)
			}
		}
		if err == nil {
			items, message, err = service.knabenChoices(ctx, identity.Kind, title, name)
		}
	}
	if items != nil {
		result.Items = items
	}
	status.Count = len(result.Items)
	status.Message = message
	if err != nil {
		status.Status = "error"
		status.Message = err.Error()
		status.Code = "invalid_response"
		var failure *sourceFetchError
		if errors.As(err, &failure) {
			status.Code, status.Attempts = failure.Code, failure.Attempts
		}
		if errors.Is(err, context.Canceled) {
			status.Code = "cancelled"
			status.Message = "搜索已取消"
		}
		if errors.Is(err, context.DeadlineExceeded) {
			status.Code = "timeout"
			status.Message = "搜索超时，请重试此来源"
		}
	}
	status.ElapsedMS = time.Since(started).Milliseconds()
	result.Total = len(result.Items)
	result.Providers = []providerStatus{status}
	result.Partial = err != nil
	result.SearchedAt = time.Now().UnixMilli()
	if ctx.Err() == nil {
		service.cacheResult(key, result)
	}
	return result
}
