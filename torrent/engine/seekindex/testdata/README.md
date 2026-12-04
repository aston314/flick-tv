# Seek-index fixtures

These are generated test patterns, with no third-party media. H264, B-frames,
64×36, 5 fps, 12 seconds, fixed maximum GOP of two seconds.

```sh
ffmpeg -f lavfi -i 'testsrc2=size=64x36:rate=5:duration=12' \
  -c:v libx264 -preset veryfast -crf 32 -g 10 -bf 2 -pix_fmt yuv420p -an indexed.mkv
ffmpeg -i indexed.mkv -c copy indexed.mp4
```

At 8.7 seconds, the preceding indexed keyframe has timestamp 8 seconds.
Matroska Cues point to its containing Cluster at byte 4131; its video packet
is at 5453. MP4's sample is at byte 4636. Packet positions were checked using
`ffprobe -select_streams v:0 -skip_frame nokey -show_entries
frame=best_effort_timestamp_time,pkt_pos -of csv=p=0`.

Keep the committed files for deterministic tests: generating them with another
FFmpeg build may change encoder metadata, byte positions or Cluster grouping.
