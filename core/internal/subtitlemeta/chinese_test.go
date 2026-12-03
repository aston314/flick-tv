package subtitlemeta

import (
	"slices"
	"strings"
	"testing"
)

func TestChineseScriptTableAmbiguitiesAndCoverage(t *testing.T) {
	if !slices.IsSorted(simplifiedChineseRunes[:]) || !slices.IsSorted(traditionalChineseRunes[:]) {
		t.Fatal("binary search requires sorted tables")
	}
	for i, r := range simplifiedChineseRunes {
		if i > 0 && r == simplifiedChineseRunes[i-1] {
			t.Fatal("duplicate character", r)
		}
		if _, ok := slices.BinarySearch(traditionalChineseRunes[:], r); ok {
			t.Fatalf("character %c occurs in both tables", r)
		}
	}
	for _, r := range "后面干乾台只里云余于於着著么麽緼藴輼醖嘅咗唔啲佢喺咁冇嚟嘢" {
		for _, table := range [][]rune{simplifiedChineseRunes[:], traditionalChineseRunes[:]} {
			if _, ok := slices.BinarySearch(table, r); ok {
				t.Fatalf("ambiguous/shared character %c counted as script evidence", r)
			}
		}
	}
	for _, tt := range []struct {
		table []rune
		chars string
	}{
		{simplifiedChineseRunes[:], "国发体汉铁鱼爱龙鸟"},
		{traditionalChineseRunes[:], "國發體漢鐵魚愛龍鳥"},
	} {
		for _, r := range tt.chars {
			if _, ok := slices.BinarySearch(tt.table, r); !ok {
				t.Fatalf("missing useful character %c", r)
			}
		}
	}
}

func TestChineseScriptRequiresDistinctCharactersAcrossLines(t *testing.T) {
	for _, tt := range []struct {
		name, want string
		lines      []string
	}{
		{"new simplified coverage", "zh-Hans", []string{"爱鱼铁龙鸟", "鱼鸟铁"}},
		{"new traditional coverage", "zh-Hant", []string{"愛魚鐵龍鳥", "魚鳥鐵"}},
		{"repeated single character", "zh", []string{strings.Repeat("爱", 80), strings.Repeat("爱", 90)}},
		{"all evidence in one cue", "zh", []string{"国发体汉", "山川天地"}},
		{"two distinct characters", "zh", []string{"国国国", "发发发"}},
		{"balanced mixed scripts", "zh", []string{"国发体汉", "國發體漢"}},
		{"one conflicting character", "zh", []string{"国发体", "汉國"}},
		{"small conflicting minority", "zh-Hans", []string{"国发体汉鱼", "铁爱龙鸟國"}},
		{"small simplified minority", "zh-Hant", []string{"國發體漢魚", "鐵愛龍鳥国"}},
		{"shared characters", "", []string{"后面干乾台只", "里云余于於"}},
		{"Cantonese vocabulary", "", []string{"嘅咗唔啲佢", "喺咁冇嚟嘢"}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			got, _ := probeChineseScript(tt.lines)
			if got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestChineseScriptProbeAfterNoiseCleaning(t *testing.T) {
	var p LanguageProbe
	for _, line := range []string{
		`{\fn爱鱼铁龙鸟}后面山川天地日月人水火中大小上下左右东南西北一二三四五`,
		`<b title="国发体汉">后面人水火山川天地日月大小上下左右一二三四五六七八九</b>`,
		`https://example.invalid/国发体汉 后面天地日月山川人水火大小上下左右一二三四`,
		`后面大小上下左右山川天地日月人水火一二三四五六七八九十`,
		`后面一二三四五六七八九十山川天地日月人水火大小上下左右`,
	} {
		p.Add(line)
	}
	// 东/东南 are real simplified evidence in the first cue only. The hidden
	// ASS/HTML/URL characters cannot satisfy distinct-character/line thresholds.
	if p.Evidence.BCP47 == "zh-Hans" || p.Evidence.BCP47 == "zh-Hant" {
		t.Fatal("markup or watermark established a script", p.Evidence)
	}
	for _, line := range []string{
		"我们现在必须带着铁盒和鱼一起离开这里否则他们就会发现事情的真相",
		"你不是说过那个可爱的小鸟今天晚上不会再回到这个地方等我们的吗",
		"我不知道这个故事里到底有没有龙但是你应该先告诉我们完整的真相",
	} {
		p.Add(line)
	}
	if p.Evidence.BCP47 != "zh-Hans" {
		t.Fatal("later dialogue did not establish simplified Chinese", p.Evidence)
	}
}

func TestChineseProbeKeepsBoundedSamplesAndRefinesGenericHint(t *testing.T) {
	var p LanguageProbe
	for i := 0; i < 40; i++ {
		p.Add(strings.Repeat("后面人水火山川天地日月", i%8+1) + "爱")
	}
	if p.Evidence.BCP47 != "zh" {
		t.Fatal("one distinct character should leave script provisional", p.Evidence)
	}
	if len(p.lines) > 8 || len(p.seen) > 8 {
		t.Fatal("rolling samples grew without bound")
	}
	for _, line := range []string{
		"我們現在必須帶著鐵盒和魚一起離開這裡否則他們就會發現事情的真相",
		"你不是說過那個可愛的小鳥今天晚上不會再回到這個地方等我們的嗎",
		"我不知道這個故事裡到底有沒有龍但是你應該先告訴我們完整的真相",
		"你應該早一點告訴我關於這裡發生的事情我們現在就不會如此被動",
		"如果我們一直留在這裡就沒辦法知道外面發生了什麼事情必須先離開",
	} {
		p.Add(line)
	}
	if p.Evidence.BCP47 != "zh-Hant" || len(p.lines) != 0 || len(p.seen) != 0 {
		t.Fatal("generic hint did not refine/release samples", p.Evidence)
	}
}

func TestUnknownProbeContinuesPastFirstEightLines(t *testing.T) {
	var p LanguageProbe
	for i := 0; i < 16; i++ {
		p.Add(strings.Repeat("山川天地日月", i%8+1))
	}
	if p.Evidence.BCP47 != "" {
		t.Fatal("shared Han characters established a language", p.Evidence)
	}
	for _, line := range englishSample {
		p.Add(line)
	}
	if p.Evidence.BCP47 != "en" {
		t.Fatal("probe froze after first eight lines", p.Evidence)
	}
}

func TestChineseProbeDoesNotTreatOneKanaAsJapanese(t *testing.T) {
	for _, kana := range []string{"あ", "あいうえおかきくけこさしすせそ"} {
		lines := []string{
			strings.Repeat("山川天地日月", 10) + kana,
			"山川天地日月人水火大小上下左右一二三四五六七八九十",
			"天地日月山川人水火大小上下左右一二三四五六七八九十",
			"人水火山川天地日月大小上下左右一二三四五六七八九十",
			"大小上下左右山川天地日月人水火一二三四五六七八九十",
		}
		if got, _ := probeLanguage(lines); got != "" {
			t.Fatalf("one quoted kana line established language %q", got)
		}
	}
}
