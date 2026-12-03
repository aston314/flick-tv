package subtitlemeta

import "slices"

// Conversion-derived characters are evidence, not exhaustive script definitions.
// Count distinct characters and independent cue lines so one repeated name or
// watermark cannot establish a script by itself.
func probeChineseScript(lines []string) (string, float64) {
	simplified, traditional := map[rune]bool{}, map[rune]bool{}
	simplifiedLines, traditionalLines := 0, 0
	for _, line := range lines {
		s, t := false, false
		for _, r := range line {
			if _, ok := slices.BinarySearch(simplifiedChineseRunes[:], r); ok {
				simplified[r], s = true, true
			}
			if _, ok := slices.BinarySearch(traditionalChineseRunes[:], r); ok {
				traditional[r], t = true, true
			}
		}
		if s {
			simplifiedLines++
		}
		if t {
			traditionalLines++
		}
	}
	s, t := len(simplified), len(traditional)
	switch {
	case s >= 3 && simplifiedLines >= 2 && s*100 >= (s+t)*85:
		return "zh-Hans", .97
	case t >= 3 && traditionalLines >= 2 && t*100 >= (s+t)*85:
		return "zh-Hant", .97
	case s+t > 0:
		return "zh", .9 // weak or mixed script evidence; keep sampling
	default:
		return "", 0 // shared Han alone does not distinguish Chinese/Japanese
	}
}
