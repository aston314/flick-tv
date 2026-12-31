package server

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

type sourceTitleMetadata struct {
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
		Titles  []sourceTitleAlias `json:"titles"`
		Results []sourceTitleAlias `json:"results"`
	} `json:"alternative_titles"`
}
type sourceTitleAlias struct {
	Title   string `json:"title"`
	Country string `json:"iso_3166_1"`
}

// A pair is atomic: do not mix two providers' values, or fill an unknown
// observed value with an unrelated reported count. Zero remains known zero.
type sourceCounts struct {
	Seeders *int   `json:"seeders"`
	Peers   *int   `json:"peers"`
	Basis   string `json:"basis"`
	SeenAt  int64  `json:"seenAt,omitempty"`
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

var sourceTitleWords = regexp.MustCompile(`[\p{L}\p{N}]+`)
var sourceTitleYear = regexp.MustCompile(`^(?:19|20)[0-9]{2}$`)

func sourceTitleKey(s string) string {
	return strings.Join(sourceTitleWords.FindAllString(strings.ToLower(s), -1), " ")
}
func validSourceTitle(s string) bool {
	return len(strings.TrimSpace(s)) > 0 && utf8.ValidString(s) && len(s) <= 300 && sourceTitleKey(s) != "" && strings.IndexFunc(s, unicode.IsControl) < 0
}
func (t sourceTitleMetadata) identityIMDb() string {
	a, b := normalizeIMDB(t.IMDB), normalizeIMDB(t.ExternalIDs.IMDB)
	if a != "" && b != "" && a != b {
		return ""
	}
	if b != "" {
		return b
	}
	return a
}
func (t sourceTitleMetadata) knownNames(kind string) []string {
	original, local := t.OriginalTitle, t.Title
	if kind == "tv" {
		original, local = t.OriginalName, t.Name
	}
	aliases := []string{}
	seen := map[string]bool{}
	add := func(s string) {
		s = strings.TrimSpace(s)
		k := sourceTitleKey(s)
		if validSourceTitle(s) && !seen[k] && len(aliases) < 32 {
			seen[k] = true
			aliases = append(aliases, s)
		}
	}
	add(original)
	alternatives := append(append([]sourceTitleAlias{}, t.AlternativeTitles.Titles...), t.AlternativeTitles.Results...)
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
func sourceReleaseTail(title string, aliases []string) (string, bool) {
	for _, alias := range aliases {
		wanted := sourceTitleWords.FindAllString(strings.ToLower(alias), -1)
		words := sourceTitleWords.FindAllStringIndex(title, -1)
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
