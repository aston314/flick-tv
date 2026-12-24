package server

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

func TestMoviePlatformLogosMatchVerifiedNetworkArtwork(t *testing.T) {
	data, err := os.ReadFile("testdata/platform-network-logos.json")
	if err != nil {
		t.Fatal(err)
	}
	var evidence struct {
		Networks []struct {
			ID       int    `json:"id"`
			LogoPath string `json:"logoPath"`
		} `json:"networks"`
		Providers []struct {
			ID        int    `json:"id"`
			Name      string `json:"name"`
			LogoPath  string `json:"logoPath"`
			NetworkID int    `json:"networkId"`
		} `json:"providers"`
	}
	if err := json.Unmarshal(data, &evidence); err != nil {
		t.Fatal(err)
	}
	networks := map[int]string{}
	for _, n := range evidence.Networks {
		networks[n.ID] = n.LogoPath
	}
	for _, p := range evidence.Providers {
		t.Run(p.Name, func(t *testing.T) {
			items := normalizeMoviePlatforms([]catalogPlatform{{ID: p.ID, Name: p.Name, LogoPath: p.LogoPath}})
			if len(items) != 1 {
				t.Fatal("lost an available provider")
			}
			got := items[0]
			if got.ID != p.ID || got.Name != p.Name || got.ID == p.NetworkID {
				t.Fatalf("display artwork changed the provider identity: %+v", got)
			}
			if got.LogoURL != "https://image.tmdb.org/t/p/w154"+networks[p.NetworkID] || got.LogoFallbackURL != "https://image.tmdb.org/t/p/w92"+p.LogoPath {
				t.Fatalf("incorrect preferred/fallback artwork: %+v", got)
			}
		})
	}
}

func TestMoviePlatformLogosPreserveStoresChannelsAndUnknownIdentities(t *testing.T) {
	for _, row := range []catalogPlatform{
		{ID: 10, Name: "Amazon Video"},
		{ID: 2, Name: "Apple TV Store"},
		{ID: 582, Name: "Paramount+ Amazon Channel"},
		{ID: 1825, Name: "HBO Max Amazon Channel"},
		{ID: 2243, Name: "Apple TV Amazon Channel"},
		{ID: 213, Name: "Netflix"}, // A network ID is not a provider ID.
		{ID: 999999, Name: "Netflix"},
		{ID: 8, Name: "Unverified renamed service"},
	} {
		t.Run(row.Name, func(t *testing.T) {
			row.LogoPath = "/provider.png"
			row.LogoFallbackURL = "https://untrusted.invalid/extra.png"
			got := normalizeMoviePlatforms([]catalogPlatform{row})[0]
			if got.ID != row.ID || got.Name != row.Name || got.LogoURL != "https://image.tmdb.org/t/p/w92/provider.png" || got.LogoFallbackURL != "" {
				t.Fatalf("unverified identity was mapped or retained unchecked artwork: %+v", got)
			}
		})
	}
}

func TestMoviePlatformLogosPreserveAvailabilityOrderAndSeparatePlans(t *testing.T) {
	items := normalizeMoviePlatforms([]catalogPlatform{
		{ID: 1796, Name: "Netflix Standard with Ads", LogoPath: "/ads.png"},
		{ID: 8, Name: "Netflix", LogoPath: "/netflix.png"},
		{ID: 1796, Name: "Duplicate", LogoPath: "/duplicate.png"},
		{ID: 2, Name: "Apple TV Store", LogoPath: "/store.png"},
		{ID: 0, Name: "Invalid"},
	})
	var ids []int
	for _, item := range items {
		ids = append(ids, item.ID)
	}
	if !reflect.DeepEqual(ids, []int{1796, 8, 2}) || items[0].Name != "Netflix Standard with Ads" {
		t.Fatalf("logo mapping merged plans or changed provider ordering: %+v", items)
	}
}
