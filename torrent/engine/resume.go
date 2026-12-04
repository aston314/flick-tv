// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"io"

	"github.com/anacrolix/torrent"
	"tv.flick.local/torrentengine/seekindex"
)

// The only reader during index discovery. No HTTP stream, ffmpeg scanner or
// background consumer is started. Close it before creating the prebuffer reader.
type indexReader struct {
	context context.Context
	reader  torrent.Reader
}

func (r *indexReader) ReadAt(dst []byte, off int64) (int, error) {
	if err := r.context.Err(); err != nil {
		return 0, err
	}
	if _, err := r.reader.Seek(off, io.SeekStart); err != nil {
		return 0, err
	}
	done := 0
	for done < len(dst) {
		n, err := r.reader.ReadContext(r.context, dst[done:])
		done += n
		if err != nil {
			if done == len(dst) {
				return done, nil
			}
			return done, err
		}
		if n == 0 {
			return done, io.ErrNoProgress
		}
	}
	return done, nil
}
func resumePoint(ctx context.Context, s *session, index int, position float64) (seekindex.Point, error) {
	files := s.tor.Files()
	if index < 0 || index >= len(files) {
		return seekindex.Point{}, seekindex.ErrUnsupported
	}
	file := files[index]
	reader := file.NewReader()
	defer reader.Close()
	reader.SetResponsive()
	reader.SetReadahead(0)
	return seekindex.Resolve(&indexReader{ctx, reader}, file.Length(), position)
}
func preloadFrom(ctx context.Context, s *session, index int, start, target int64, progress func(int64, int64)) error {
	files := s.tor.Files()
	if index < 0 || index >= len(files) {
		return seekindex.ErrUnsupported
	}
	file := files[index]
	if start < 0 || start >= file.Length() {
		return seekindex.ErrUnsupported
	}
	target = min(target, file.Length()-start)
	reader := s.tor.NewReader(file)
	if reader == nil {
		return io.ErrClosedPipe
	}
	defer s.tor.CloseReader(reader)
	reader.SetContext(ctx)
	reader.SetResponsive()
	if _, err := reader.Seek(start, io.SeekStart); err != nil {
		return err
	}
	reader.SetReadahead(min(target, 8<<20))
	return fillResume(ctx, reader, target, progress)
}
func fillResume(ctx context.Context, reader io.Reader, target int64, progress func(int64, int64)) error {
	progress(0, target)
	buf := make([]byte, 32<<10)
	var done int64
	for done < target {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, err := reader.Read(buf[:min(int64(len(buf)), target-done)])
		done += int64(n)
		progress(done, target)
		if err != nil {
			if err == io.EOF && done == target {
				return nil
			}
			return err
		}
		if n == 0 {
			return io.ErrNoProgress
		}
	}
	return nil
}
