package server

import "testing"

func TestCaptureHintsRespectTrustedTitleReleaseBoundary(t *testing.T) {
	cases := []struct {
		name, kind string
		aliases    []string
		want       string
	}{
		{"Open.Test.2025.CAM.1080p.mkv", "movie", []string{"Open Test"}, "CAM"},
		{"Open.Test.2025.1080p.HDCAM.x264-GROUP.mkv", "movie", []string{"Open Test"}, "HDCAM"},
		{"Open.Test.2025.HD-TS.1080p.mkv", "movie", []string{"Open Test"}, "HDTS"},
		{"Open.Test.2025.1080p.TS.x264.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.1080p.TS.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.1080p.TELE-SYNC.mkv", "movie", []string{"Open Test"}, "TELESYNC"},
		{"Open.Test.2025.1080p.TELESYNC.mkv", "movie", []string{"Open Test"}, "TELESYNC"},
		{"Open.Test.S01E02.1080p.TS.x264.mkv", "tv", []string{"Open Test"}, ""},
		{"Open.Test.2025.1080p.ts", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.1080p.m2ts", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.1080p.x264-TS.mkv", "movie", []string{"Open Test"}, ""},
		{"Cam.2018.1080p.WEB-DL.mkv", "movie", []string{"Cam"}, ""},
		{"CAM.2018.1080p.ts", "movie", []string{"CAM"}, ""},
		{"Open.Test.CAMouflage.2025.1080p.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.CAM.720p", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.1080p.HDCAM.WEB-DL.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.CAM.1080p.Blu-Ray.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.CAM.1080p.Blu-Ray-GROUP.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.HDCAM.1080p.DVD-Rip.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.HDCAM.1080p.WEB-Rip.mkv", "movie", []string{"Open Test"}, ""},
		{"Open.Test.2025.TC.1080p.mkv", "movie", []string{"Open Test"}, "TC"},
		{"Open.Test.2025.1080p.HDTC.mkv", "movie", []string{"Open Test"}, "HDTC"},
		{"Open.Test.2025.DVD-SCR.720p.mkv", "movie", []string{"Open Test"}, "DVDSCR"},
		{"CAM.Show.S01E02.1080p.WEB-DL.mkv", "tv", []string{"CAM Show"}, ""},
		{"Open.Test.S01E02.CAM.1080p.mkv", "tv", []string{"Open Test"}, ""},
		{"Open.Test.S01E02.1080p.CAM.mkv", "tv", []string{"Open Test"}, "CAM"},
		{"Open.Test.S01E02.HDTS.1080p.mkv", "tv", []string{"Open Test"}, "HDTS"},
		{"Open.Test.S01E02.1080p.ts", "tv", []string{"Open Test"}, ""},
		{"Open.Test.S01E02.CAMera.1080p.mkv", "tv", []string{"Open Test"}, ""},
		{"Synthetic.2025.1080p.HDCAM.mkv", "movie", nil, "HDCAM"},
		{"Cam.2018.1080p.ts", "movie", nil, ""},
		{"Synthetic.2025.1080p.CAM.mkv", "movie", []string{"Different Film"}, ""},
		{"Open.Test.2025.480p.WEB-DL.mkv", "movie", []string{"Open Test"}, ""},
	}
	for _, tc := range cases {
		if got := captureByName(tc.name, tc.kind, tc.aliases); got != tc.want {
			t.Errorf("%q: got %q want %q", tc.name, got, tc.want)
		}
	}
}
func TestCaptureTypeStructuredAndIndependentMetadata(t *testing.T) {
	for raw, want := range map[string]string{"HDCAM": "HDCAM", "hd-ts": "HDTS", "TELESYNC": "TELESYNC", "TS": "", "HDTC": "HDTC", "DVD SCR": "DVDSCR", "SCREENER": "SCR", "CAMERA": "", ".ts container": "", "WEB-DL": ""} {
		if got := captureType(raw); got != want {
			t.Errorf("%q: got %q want %q", raw, got, want)
		}
	}
	input := []magnetChoice{
		{Title: "Open Test", Filename: "Open.Test.2025.1080p.HDCAM.mkv", Quality: "1080p", Provider: "API Bay", Seeders: 5, Peers: 2, Counts: &sourceCounts{Basis: "observed"}, Hash: testHashA},
		{Title: "Open Test", Filename: "Open.Test.2025.480p.WEB-DL.mkv", Quality: "480p", Release: "WEB-DL", Provider: "Torrentio", Seeders: 25, Hash: testHashB},
	}
	result := captureHints(input, "movie", sourceTitleMetadata{OriginalTitle: "Open Test", ReleaseDate: "2025-01-01"}, true)
	if len(result) != 2 || result[0].SourceCapture != "HDCAM" || result[1].SourceCapture != "" || input[0].SourceCapture != "" {
		t.Fatalf("hints wrong or provider cache mutated: %+v", result)
	}
	if result[0].Quality != "1080p" || result[0].Seeders != 5 || result[0].Peers != 2 || result[0].Counts != input[0].Counts || result[0].Hash != testHashA || result[1].Release != "WEB-DL" {
		t.Fatalf("hint changed original identity, quality or counts: %+v", result)
	}
	capture := magnetChoice{SourceCapture: "HDTS"}
	mergeCaptureHint(&capture, magnetChoice{SourceCapture: "HDCAM"})
	if capture.SourceCapture != "HDTS" {
		t.Fatal("equivalent capture formats must remain a hint")
	}
	mergeCaptureHint(&capture, magnetChoice{Release: "WEB-DL"})
	if capture.SourceCapture != "" || !capture.sourceCaptureConflict {
		t.Fatal("conflicting same-hash release claims must not be presented")
	}
	mergeCaptureHint(&capture, magnetChoice{SourceCapture: "CAM"})
	if capture.SourceCapture != "" {
		t.Fatal("third duplicate revived conflict")
	}
}
