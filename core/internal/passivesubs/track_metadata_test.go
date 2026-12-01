package passivesubs

import "testing"

func TestTrackLanguageFieldOrderAndFlags(t *testing.T) {
	for _, bcpFirst := range []bool{true, false} {
		fields := [][]byte{el(0x22b59c, []byte("eng")), el(0x22b59d, []byte("zh-Hant"))}
		if bcpFirst {
			fields[0], fields[1] = fields[1], fields[0]
		}
		entry := el(0xae, u(0xd7, 7), u(0x83, 17), el(0x86, []byte("S_TEXT/ASS")), el(0x536e, []byte("简体特效")), fields[0], fields[1], u(0x88, 0), u(0x55aa, 1), u(0x55ab, 1))
		x := New()
		if err := x.tracks(entry); err != nil {
			t.Fatal(err)
		}
		track := x.Tracks[0]
		if track.Language != "zh-Hant" || track.LangBCP47 != "zh-Hant" || track.LangName != "繁体中文" || track.IsDefault || !track.IsForced || !track.IsSDH || track.TrackID != 7 {
			t.Fatal(track)
		}
		japanese := x.TrackList("ja")[0]
		if japanese.TrackID != 7 || japanese.LabelLocale != "ja" || japanese.Codec != "S_TEXT/ASS" {
			t.Fatal(japanese)
		}
	}
}

func TestMKVDefaultFlagAndPresentationOrderKeepParserIdentity(t *testing.T) {
	x := New()
	english := el(0xae, u(0xd7, 1), u(0x83, 17), el(0x86, []byte("S_TEXT/UTF8")), el(0x22b59c, []byte("eng")))
	chinese := track(8, "S_TEXT/ASS", el(0x22b59d, []byte("zh-Hans")))
	if err := x.tracks(append(english, chinese...)); err != nil {
		t.Fatal(err)
	}
	if x.Tracks[0].ID != 8 || x.Tracks[1].ID != 1 || !x.Tracks[1].IsDefault {
		t.Fatal(x.Tracks)
	}
	if x.all[1].Language != "en" || x.all[8].Language != "zh-Hans" {
		t.Fatal("sort altered parser identity")
	}
}
