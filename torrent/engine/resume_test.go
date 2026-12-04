// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"testing"
)

func ebmlUint(id, value uint64) []byte {
	b := make([]byte, 8)
	binary.BigEndian.PutUint64(b, value)
	return ebmlTest(id, b)
}
func ebmlTest(id uint64, data ...[]byte) []byte {
	raw := make([]byte, 8)
	binary.BigEndian.PutUint64(raw, id)
	at := 0
	for at < 7 && raw[at] == 0 {
		at++
	}
	b := append([]byte{}, raw[at:]...)
	payload := bytes.Join(data, nil)
	for n := 1; n <= 8; n++ {
		if uint64(len(payload)) < (uint64(1)<<(7*n))-1 {
			binary.BigEndian.PutUint64(raw, uint64(len(payload))|(uint64(1)<<(7*n)))
			b = append(b, raw[8-n:]...)
			return append(b, payload...)
		}
	}
	panic("size")
}
func writeSeekFixture(t *testing.T, path string) {
	t.Helper()
	f, err := os.OpenFile(path, os.O_RDWR, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	st, _ := f.Stat()
	// Time 100s points to 128 MiB, deliberately unrelated to any duration ratio.
	base := int64(17)
	cue := func(time, offset uint64) []byte {
		return ebmlTest(0xbb, ebmlUint(0xb3, time), ebmlTest(0xb7, ebmlUint(0xf7, 1), ebmlUint(0xf1, offset)))
	}
	payload := bytes.Join([][]byte{ebmlTest(0x1549a966, ebmlUint(0x2ad7b1, 1000000)), ebmlTest(0x1654ae6b, ebmlTest(0xae, ebmlUint(0xd7, 1), ebmlUint(0x83, 1))), ebmlTest(0x1c53bb6b, cue(0, uint64((1<<20)-base)), cue(100000, uint64((128<<20)-base)))}, nil)
	head := append(ebmlTest(0x1a45dfa3), []byte{0x18, 0x53, 0x80, 0x67}...)
	size := make([]byte, 8)
	binary.BigEndian.PutUint64(size, uint64(st.Size()-base)|(uint64(1)<<56))
	head = append(head, size...)
	if int64(len(head)) != base {
		t.Fatalf("bad fixture base %d", len(head))
	}
	head = append(head, payload...)
	if _, err = f.WriteAt(head, 0); err != nil {
		t.Fatal(err)
	}
	for _, off := range []int64{1 << 20, 128 << 20} {
		if _, err = f.WriteAt([]byte{0x1f, 0x43, 0xb6, 0x75, 0xff}, off); err != nil {
			t.Fatal(err)
		}
	}
}
func TestResumeFillCountsActualBytesAndPropagatesCancellation(t *testing.T) {
	var done, total int64
	progress := func(n, size int64) { done = n; total = size }
	if err := fillResume(context.Background(), bytes.NewReader(make([]byte, 65537)), 65537, progress); err != nil || done != 65537 || total != 65537 {
		t.Fatalf("fill %d/%d %v", done, total, err)
	}
	if err := fillResume(context.Background(), bytes.NewReader(make([]byte, 10)), 20, progress); err != io.EOF || done != 10 {
		t.Fatal("truncation treated as ready")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := fillResume(ctx, bytes.NewReader(nil), 20, progress); !errors.Is(err, context.Canceled) {
		t.Fatal("cancel ignored")
	}
}
