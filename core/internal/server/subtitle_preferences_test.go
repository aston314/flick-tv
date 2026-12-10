package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	product "tv.flick.local"
)

func TestSubtitlePlaybackPreferencesSurviveRestartAndLegacyWrites(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "subtitle-preferences", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	prefs := s.state.Settings
	prefs.SubtitleLanguages, prefs.SubtitleSize = "eng", 35
	prefs.SubtitleOrder = "translation-first"
	prefs.SubtitleTranslationMode, prefs.SubtitleTranslationTarget = "bilingual", "zh-TW"
	body, _ := json.Marshal(prefs)
	if w := send(t, s, "PUT", "/api/settings", string(body)); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	restarted := New(product.Load(), "subtitle-preferences-restart", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if got := restarted.state.Settings; got.SubtitleTranslationMode != "bilingual" || got.SubtitleTranslationTarget != "zh-TW" || got.SubtitleOrder != "translation-first" || got.SubtitleSize != 35 || got.SubtitleLanguages != "eng" {
		t.Fatal("lost subtitle preferences", got)
	}
	var legacy map[string]interface{}
	_ = json.Unmarshal(body, &legacy)
	delete(legacy, "subtitleTranslationMode")
	delete(legacy, "subtitleTranslationTarget")
	legacy["subtitleSize"] = 36
	body, _ = json.Marshal(legacy)
	if w := send(t, restarted, "PUT", "/api/settings", string(body)); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	if got := restarted.state.Settings; got.SubtitleTranslationMode != "bilingual" || got.SubtitleTranslationTarget != "zh-TW" || got.SubtitleSize != 36 {
		t.Fatal("legacy write reset translation", got)
	}
	prefs = restarted.state.Settings
	prefs.SubtitleTranslationMode = "off"
	body, _ = json.Marshal(prefs)
	if w := send(t, restarted, "PUT", "/api/settings", string(body)); w.Code != 200 || restarted.state.Settings.SubtitleTranslationMode != "off" {
		t.Fatal("explicit off must persist", w.Code, w.Body.String())
	}
}

func TestSubtitleTranslationPreferencesRejectInvalidValuesWithoutChangingState(t *testing.T) {
	s := New(product.Load(), "subtitle-preferences-validation", true, "")
	for _, field := range []string{"subtitleTranslationMode", "subtitleTranslationTarget"} {
		body, _ := json.Marshal(s.state.Settings)
		var input map[string]interface{}
		_ = json.Unmarshal(body, &input)
		input[field] = "invalid"
		body, _ = json.Marshal(input)
		if w := send(t, s, "PUT", "/api/settings", string(body)); w.Code != 400 {
			t.Fatal(field, w.Code, w.Body.String())
		}
	}
	if got := s.state.Settings; got.SubtitleTranslationMode != "off" || got.SubtitleTranslationTarget != "zh" {
		t.Fatal("invalid write changed saved state", got)
	}
}

func TestOldSubtitlePreferencesMigrateWithoutLosingExistingChoices(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "state.json"), []byte(`{"settings":{"subtitleLanguages":"zht","subtitleSize":41,"subtitleOrder":"translation-first"},"history":{}}`), 0600); err != nil {
		t.Fatal(err)
	}
	s := New(product.Load(), "subtitle-legacy", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	got := s.state.Settings
	if got.SubtitleLanguages != "zht" || got.SubtitleSize != 41 || got.SubtitleOrder != "translation-first" || got.SubtitleTranslationMode != "off" || got.SubtitleTranslationTarget != "zh" {
		t.Fatal(got)
	}
}
