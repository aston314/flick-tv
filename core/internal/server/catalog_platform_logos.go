package server

import "strings"

// Verified against live TMDB detail/provider data on 2026-12-24; see
// docs/validation/platform-network-logos.md. Only artwork is shared between
// namespaces. Availability, names, ordering and browsing retain provider IDs.
var movieProviderNetworkLogos = map[int]struct {
	name    string
	network int
}{
	8:    {"Netflix", 213},
	1796: {"Netflix Standard with Ads", 213},
	9:    {"Amazon Prime Video", 1024},
	2100: {"Amazon Prime Video with Ads", 1024},
	350:  {"Apple TV", 2552},
	337:  {"Disney Plus", 2739},
	15:   {"Hulu", 453},
	1899: {"HBO Max", 3186},
	2303: {"Paramount Plus Premium", 4330},
	2616: {"Paramount Plus Essential", 4330},
	386:  {"Peacock Premium", 3353},
	387:  {"Peacock Premium Plus", 3353},
}

var platformNetworkLogoPaths = map[int]string{
	213:  "/wwemzKWzjKYJFfCeiB57q3r4Bcm.png",
	1024: "/w7HfLNm9CWwRmAMU58udl2L7We7.png",
	2552: "/bngHRFi794mnMq34gfVcm9nDxN1.png",
	2739: "/1edZOYAfoyZyZ3rklNSiUpXX30Q.png",
	453:  "/pqUTCleNUiTLAVlelGxUgWn1ELh.png",
	3186: "/nmU0UMDJB3dRRQSTUqawzF2Od1a.png",
	4330: "/fi83B1oztoS47xxcemFdPMhIzK.png",
	3353: "/gIAcGTjKKr0KOHL5s4O36roJ8p7.png",
}

func normalizeMoviePlatforms(rows []catalogPlatform) []catalogPlatform {
	items := normalizePlatforms(rows, "w92")
	for i := range items {
		item := &items[i]
		brand, known := movieProviderNetworkLogos[item.ID]
		if !known || !strings.EqualFold(item.Name, brand.name) {
			continue
		}
		logo := tmdbImage(platformNetworkLogoPaths[brand.network], "w154")
		if logo == "" || logo == item.LogoURL {
			continue
		}
		item.LogoFallbackURL = item.LogoURL
		item.LogoURL = logo
	}
	return items
}
