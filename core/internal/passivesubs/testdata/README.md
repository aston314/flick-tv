# Generated subtitle fixture

`text-tracks.mkv` is a 12-second generated 64×64 black video with two copies of
the authored `captions.srt`: UTF8 and ASS. No external media is included.

Regenerate from the repository root with FFmpeg:

```sh
ffmpeg -v error -f lavfi -i color=s=64x64:r=5:d=12 \
  -i core/internal/passivesubs/testdata/captions.srt \
  -map 0:v -map 1:s -map 1:s -c:v mpeg4 -c:s:0 srt -c:s:1 ass \
  -metadata:s:s:0 language=eng -metadata:s:s:1 language=eng \
  -cluster_time_limit 1000 core/internal/passivesubs/testdata/text-tracks.mkv
```

The parser's additional FFmpeg reference test muxes a fresh fixture and compares
its subtitle timestamps against ffprobe when those tools are installed. Core
service integration tests always run against this committed small fixture.
