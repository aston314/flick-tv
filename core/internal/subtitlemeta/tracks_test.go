package subtitlemeta

import (
	"strings"
	"testing"
)

func TestNormalizeMetadataPriorityScriptsAndAliases(t *testing.T) {
	for _, test := range []struct{ bcp, iso, title, want string }{
		{"", "EN", "", "en"}, {"", "fre", "", "fr"}, {"", "fra", "", "fr"}, {"", "chi", "简体 CHS", "zh-Hans"},
		{"", "und", "正體中文", "zh-Hant"}, {"zh_Hant", "chi", "简体", "zh-Hant"}, {"pt_BR", "fre", "", "pt-BR"},
		{"fr", "eng", "", "fr"}, {"???", "eng", "", "en"}, {"", "sc", "", "sc"}, {"", "kr", "", "kr"},
		{"", "und", "CHS & CHT 双语", "zh"}, {"", "zho", "繁體", "zh-Hant"}, {"zh-TW", "chi", "CHS", "zh-TW"},
		{"", "unknown", "", "und"}, {"", "jpn", "", "ja"}, {"", "chi", "CHS&ENG", "zh-Hans"},
	} {
		got := Normalize(test.bcp, test.iso, test.title, "zh-Hans")
		if got.BCP47 != test.want {
			t.Errorf("%q/%q/%q => %+v want %s", test.bcp, test.iso, test.title, got, test.want)
		}
	}
	for alias, want := range aliases {
		if got := Normalize("", alias, "", "zh-Hans"); got.BCP47 != want {
			t.Errorf("%s => %s want %s", alias, got.BCP47, want)
		}
	}
	if got := Normalize("", "chi", "简体中文", "zh-Hans"); got.Name != "简体中文" {
		t.Fatal(got)
	}
	if got := Normalize("", "fre", "", "zh-Hans"); got.Name != "法语" || got.Native != "français" {
		t.Fatal(got)
	}
	if got := Normalize("", "fre", "", "en"); got.Name != "French" {
		t.Fatal(got)
	}
	if got := Normalize("", "eng", "", "ja"); got.Name != "英語" {
		t.Fatal(got)
	}
	if got := Normalize("", "und", "", "zh-Hant"); got.Name != "未知語言" {
		t.Fatal(got)
	}
}

func TestTrackLabelsDedupFlagsNumberingAndStableIDs(t *testing.T) {
	inputs := []Input{
		{ID: 7, Language: "fre", Title: "French", Codec: "S_TEXT/UTF8"},
		{ID: 3, Language: "eng", Title: "English", Codec: "S_TEXT/UTF8"},
		{ID: 2, Language: "chi", Title: "繁体中文", Codec: "S_TEXT/ASS"},
		{ID: 5, Language: "chi", Title: "简体中文", Codec: "S_TEXT/ASS"},
		{ID: 6, Language: "jpn", Default: true, Codec: "S_TEXT/UTF8"},
		{ID: 4, Language: "eng", Title: "english", Codec: "SRT"},
		{ID: 8, Language: "fre", Forced: true, Codec: "S_HDMV/PGS"},
		{ID: 9, Language: "eng", Title: "English SDH", Codec: "SRT"},
		{ID: 10, Language: "chi", Title: "简体 特效双语", Codec: "S_TEXT/ASS"},
	}
	list := List(inputs, "zh-Hans")
	byID := map[uint64]Metadata{}
	for _, m := range list {
		byID[m.TrackID] = m
	}
	if list[0].TrackID != 5 || list[1].TrackID != 10 || list[2].TrackID != 2 {
		t.Fatal("wrong language ordering", list)
	}
	for id, want := range map[uint64]string{7: "法语 [SRT]", 3: "英语 #1 [SRT]", 4: "英语 #2 [SRT]", 8: "法语 [强制] [PGS]", 9: "英语 [SDH] [SRT]", 5: "简体中文 [ASS]"} {
		if byID[id].DisplayLabel != want {
			t.Errorf("%d: %q want %q", id, byID[id].DisplayLabel, want)
		}
	}
	if !strings.Contains(byID[10].DisplayLabel, "特效双语") {
		t.Fatal("authored title lost")
	}
	en := List(inputs, "en")
	for _, m := range en {
		if m.TrackID == 8 && m.DisplayLabel != "French [Forced] [PGS]" {
			t.Fatal(m)
		}
	}
	if got := List([]Input{{ID: 1, Language: "fra", Title: "中文", Codec: "SRT"}}, "zh-Hans")[0]; got.DisplayTitle != "中文" {
		t.Fatal("unrelated title erased", got)
	}
	if got := List([]Input{{ID: 1, Language: "chi", Title: "CHS", Codec: "ASS"}}, "zh-Hans")[0]; got.DisplayLabel != "简体中文 [ASS]" {
		t.Fatal(got)
	}
	if got := List([]Input{{ID: 1, BCP47: "zh-Hant", Title: "简体中文", Codec: "ASS"}}, "zh-Hans")[0]; got.DisplayTitle != "简体中文" {
		t.Fatal("conflicting authored title was hidden", got)
	}
}

func TestUnknownTrackLabelsUseSourceTitleOrLanguageCode(t *testing.T) {
	items := List([]Input{
		{ID: 3, Language: "und", Title: "Director Commentary", Codec: "SRT"},
		{ID: 7, Language: "und", Codec: "SRT"},
		{ID: 8, Language: "und", Codec: "SRT"},
		{ID: 9, Codec: "SRT"},
	}, "zh-Hans")
	labels := map[uint64]string{}
	for _, item := range items {
		labels[item.TrackID] = item.DisplayLabel
	}
	if labels[3] != "Director Commentary [SRT]" {
		t.Fatalf("source title missing from unknown track: %q", labels[3])
	}
	if labels[7] != "und #1 [SRT]" || labels[8] != "und #2 [SRT]" {
		t.Fatalf("raw unknown codes missing stable numbering: %q / %q", labels[7], labels[8])
	}
	if labels[9] != "字幕轨道 9 [SRT]" {
		t.Fatalf("empty metadata should use track identity: %q", labels[9])
	}
}

func TestLocaleFallbackAndUnknownLanguage(t *testing.T) {
	for _, locale := range []string{"en", "zh-Hans", "zh-Hant", "ja", "ko", "fr", "de", "es", "pt", "ru", "it", "invalid!"} {
		m := List([]Input{{ID: 1, Language: "und", Forced: true, Codec: "PGS"}}, locale)[0]
		if m.LangName == "" || m.LangBCP47 != "und" || m.DisplayLabel == "" {
			t.Fatal(locale, m)
		}
	}
	if !SameLanguage("eng", "en-US") || !SameLanguage("chi", "zh-Hant") || SameLanguage("und", "und") || SameLanguage("kr", "kor") {
		t.Fatal("language identity")
	}
}
