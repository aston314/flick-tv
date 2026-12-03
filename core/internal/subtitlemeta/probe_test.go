package subtitlemeta

import (
	"strings"
	"testing"
)

var englishSample = []string{
	"We need to leave before the others find out what happened.",
	"I thought you said that nobody would be waiting for us here.",
	"There is something about this place that I cannot explain.",
	"You should have told me the truth when we first met.",
	"Everything we have been looking for is inside that building.",
	"I do not know how much longer they can keep the door closed.",
	"Please remember what I told you and stay with your brother.",
	"We will find another way home when the sun comes up tomorrow.",
}

func TestProbeLanguageFromSeveralIndependentLines(t *testing.T) {
	for _, tt := range []struct {
		name, want string
		lines      []string
	}{
		{"English", "en", englishSample},
		{"French", "fr", []string{
			"Nous devons partir avant que les autres découvrent ce qui est arrivé.",
			"Je pensais que tu avais dit que personne ne nous attendrait ici.",
			"Il y a quelque chose dans cet endroit que je ne peux pas expliquer.",
			"Tu aurais dû me dire la vérité lorsque nous nous sommes rencontrés.",
			"Tout ce que nous cherchons depuis le début se trouve dans ce bâtiment.",
		}},
		{"Hans", "zh-Hans", []string{
			"我们现在必须马上离开这里，否则他们就会发现事情的真相。",
			"你不是说过今天晚上不会有其他人来这个地方等我们的吗？",
			"这个地方总让我觉得有什么事情不对劲，可是我又说不清楚。",
			"如果你从一开始就告诉我真相，我们也不会走到今天这一步。",
			"我们这段时间一直想要找到的东西，应该就藏在前面那个房间里。",
		}},
		{"Hant", "zh-Hant", []string{
			"我們現在必須馬上離開這裡，否則他們就會發現事情的真相。",
			"你不是說過今天晚上不會有其他人來這個地方等我們的嗎？",
			"這個地方總讓我覺得有什麼事情不對勁，可是我又說不清楚。",
			"如果你從一開始就告訴我真相，我們也不會走到今天這一步。",
			"我們這段時間一直想要找到的東西，應該就藏在前面那個房間裡。",
		}},
		{"Japanese", "ja", []string{
			"他のみんなに何が起こったのか知られる前に、ここから逃げなければならない。",
			"ここで誰も待っていないと言っていたのは、あなたのほうだったでしょう。",
			"この場所には私にはどうしても説明できない何かがあるような気がする。",
			"初めて会った時に、本当のことを私に話しておいてくれればよかったのに。",
			"私たちがずっと探し続けていたものは、あの建物の中にあるはずです。",
		}},
		{"Korean", "ko", []string{
			"다른 사람들이 무슨 일이 일어났는지 알아차리기 전에 우리는 여기서 떠나야 해요.",
			"이곳에서는 아무도 우리를 기다리고 있지 않을 거라고 당신이 말했던 것 같은데요.",
			"이 장소에는 내가 어떻게 설명해야 할지 알 수 없는 무언가가 있는 것 같아요.",
			"우리가 처음 만났을 때 당신은 나에게 진실을 이야기해 주었어야 했어요.",
			"우리가 지금까지 계속해서 찾고 있던 모든 것은 저 건물 안에 들어 있을 거예요.",
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var p LanguageProbe
			for _, text := range tt.lines {
				p.Add(text)
			}
			if p.Evidence.BCP47 != tt.want || p.Evidence.Preview == "" {
				t.Fatalf("got %+v, want %s", p.Evidence, tt.want)
			}
		})
	}
}

func TestProbeDoesNotInventLanguageOrSDHFromWeakEvidence(t *testing.T) {
	for _, lines := range [][]string{
		{"OK.", "Hey!", "No!", "Yes!", "Hello!"},
		{strings.Repeat("山川天地日月", 25), strings.Repeat("大小上下左右", 25), strings.Repeat("人水火中日", 25), strings.Repeat("日本山水", 35), strings.Repeat("一二三四五", 30)},
		append(append([]string{}, englishSample[:3]...), "Nous ne savons pas pourquoi les autres sont déjà arrivés dans cette maison.", "Vous auriez dû nous dire la vérité au moment où nous avons commencé."),
	} {
		var p LanguageProbe
		for _, line := range lines {
			p.Add(line)
		}
		if p.Evidence.BCP47 != "" {
			t.Fatal("weak or mixed evidence was promoted", p.Evidence)
		}
	}
	var p LanguageProbe
	for _, text := range englishSample {
		p.Add("(" + text + ")")
	}
	if p.Evidence.SDH {
		t.Fatal("ordinary parentheses were labelled SDH")
	}
	var q LanguageProbe
	for i, text := range englishSample {
		if i < 2 {
			text = "[music] " + text
		}
		q.Add(text)
	}
	if !q.Evidence.SDH {
		t.Fatal("repeated sound descriptions were not retained as a hint")
	}
}

func TestProbeRejectsScriptsThatDoNotProveOneLanguage(t *testing.T) {
	var p LanguageProbe
	for i := 3; i < 8; i++ {
		p.Add(strings.Repeat("สวัสดีครับเราต้องรีบออกไปก่อนที่พวกเขาจะรู้เรื่องนี้", i))
	}
	if p.Evidence.BCP47 != "" {
		t.Fatal("script-only evidence was promoted as a language", p.Evidence)
	}
}

func TestProbeBoundsAndMetadataPrecedence(t *testing.T) {
	var p LanguageProbe
	for i := 0; i < 10000; i++ {
		p.Add(strings.Repeat(string(rune('一'+i%100)), 200))
	}
	if len(p.lines) > 8 || len(p.seen) > 8 || len([]rune(p.Evidence.Preview)) > 80 {
		t.Fatal("unbounded probe state")
	}
	e := LanguageEvidence{BCP47: "en", Confidence: .98, Preview: "A cached sample."}
	m := Describe(Input{ID: 31, Language: "und", Evidence: e}, "zh-Hans")
	if m.LangBCP47 != "en" || m.LangRaw != "und" || m.LanguageSource != "content" || m.SampleLine != e.Preview {
		t.Fatal(m)
	}
	m = Describe(Input{ID: 31, BCP47: "fr", Language: "und", Evidence: e}, "zh-Hans")
	if m.LangBCP47 != "fr" || m.LanguageSource != "" {
		t.Fatal("content overrode authored metadata", m)
	}
}
