package main

import "testing"

func TestDesktopTorrentPath(t *testing.T) {
	hash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	valid := "/api/torrent/media/" + hash + "?index=6"
	h, path, err := torrentPath(valid)
	if err != nil || h != hash || path != valid {
		t.Fatalf("%s %s %v", h, path, err)
	}
	for _, s := range []string{"https://example.com/a", "//localhost/api/torrent/media/" + hash + "?index=0", "/api/torrent/media/../../../etc/passwd?index=0", "/api/torrent/media/" + hash + "?index=-1", "/api/torrent/media/" + hash + "?index=0&index=1", "/api/torrent/media/" + hash + "?index=0&url=https://example.com", valid + "#x"} {
		if _, _, e := torrentPath(s); e == nil {
			t.Fatalf("accepted %q", s)
		}
	}
}
