package server

import (
	"encoding/json"
	"testing"

	product "tv.flick.local"
	"tv.flick.local/core/internal/subtitlemeta"
)

func TestNativeSubtitleMetadataUsesSharedLanguageAndStableIDs(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	request := `{"locale":"zh-Hans","tracks":[{"id":7,"type":"sub","language":"fre","title":"French","codec":"hdmv_pgs_subtitle","image":true,"forced":true,"selected":true},{"id":12,"sourceId":29,"type":"sub","language":"chi","title":"CHS","codec":"ass"}]}`
	res := send(t, s, "POST", "/api/subtitles/tracks", request)
	var result struct {
		Tracks []struct {
			subtitlemeta.Metadata
			ID              uint64
			SourceID        uint64 `json:"sourceId"`
			Image, Selected bool
			Language        string
		}
	}
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &result) != nil || len(result.Tracks) != 2 {
		t.Fatal(res.Code, res.Body.String())
	}
	if result.Tracks[0].SourceID != 29 {
		t.Fatal("container identity was lost during localization", result)
	}
	if result.Tracks[0].ID != 12 || result.Tracks[0].LangBCP47 != "zh-Hans" || result.Tracks[1].DisplayLabel != "法语 [强制] [PGS]" || !result.Tracks[1].Image || !result.Tracks[1].Selected || result.Tracks[1].TrackID != 7 {
		t.Fatal(result)
	}
	res = send(t, s, "POST", "/api/subtitles/tracks", `{"locale":"en","tracks":[{"id":7,"language":"fre","title":"French","codec":"pgs","forced":true}]}`)
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &result) != nil || result.Tracks[0].DisplayLabel != "French [Forced] [PGS]" {
		t.Fatal(res.Body.String())
	}
	for _, body := range []string{`{"tracks":[{"id":1},{"id":1}]}`, `{"tracks":[{"id":-1}]}`, `bad`} {
		if rec := send(t, s, "POST", "/api/subtitles/tracks", body); rec.Code != 400 {
			t.Fatal("invalid metadata accepted", rec.Code, body)
		}
	}
}
