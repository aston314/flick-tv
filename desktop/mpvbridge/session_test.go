package mpvbridge

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

type fakeEngine struct {
	p     map[string]string
	calls []string
}

func (f *fakeEngine) Get(k string) string { return f.p[k] }
func (f *fakeEngine) Set(k, v string) error {
	f.calls = append(f.calls, k+"="+v)
	f.p[k] = v
	return nil
}
func (f *fakeEngine) Command(v ...string) error {
	f.calls = append(f.calls, strings.Join(v, " "))
	return nil
}
func TestNativeSubtitlePolicy(t *testing.T) {
	f := &fakeEngine{p: map[string]string{"track-list/count": "2", "track-list/0/type": "sub", "track-list/0/id": "2", "track-list/0/codec": "subrip", "track-list/1/type": "sub", "track-list/1/id": "3", "track-list/1/codec": "hdmv_pgs_subtitle"}}
	tracks, _ := metadata(f)
	if len(tracks) != 2 || tracks[0]["image"] != false || tracks[1]["image"] != true {
		t.Fatal(tracks)
	}
	var names []string
	var values []any
	c := controller{e: f, emit: func(n string, v any) { names = append(names, n); values = append(values, v) }, sub: selection{ID: -1}}
	if err := c.command(command{"subtitle", `{"id":2,"image":false,"token":"old"}`}); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(f.calls, []string{"sub-visibility=no", "sid=2"}) {
		t.Fatal(f.calls)
	}
	f.p["sub-text"] = "first synthetic cue"
	f.p["sub-start"] = "0.5"
	f.p["sub-end"] = "2.5"
	f.p["sid"] = "2"
	f.p["time-pos"] = "1"
	c.loaded = true
	c.restarted = true
	c.update(false)
	if names[len(names)-1] != "subtitle-cue" {
		t.Fatal(names)
	}
	last := values[len(values)-1].(cue)
	if last.Token != "old" || last.TrackID != 2 || last.Start == nil || *last.Start != .5 {
		t.Fatal(last)
	}
	if err := c.command(command{"subtitle", `{"id":3,"image":true,"token":"image"}`}); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(f.calls[len(f.calls)-3:], []string{"sub-visibility=no", "sid=3", "sub-visibility=yes"}) {
		t.Fatal(f.calls)
	}
	if err := c.command(command{"subtitle", `{"id":-1,"image":false}`}); err != nil {
		t.Fatal(err)
	}
	if f.p["sid"] != "no" || f.p["sub-visibility"] != "no" {
		t.Fatal(f.p)
	}
}
func TestBufferCuesBounded(t *testing.T) {
	rows := bufferedCues(`[{"start":10,"end":20,"text":"test"},{"start":130,"end":140,"text":"future"},{"start":2,"end":1,"text":"invalid"}]`, 15)
	if len(rows) != 1 || rows[0].Text != "test" {
		t.Fatal(rows)
	}
}

// Runs only on the CI computers against the packaged real libmpv and a
// silent, generated MKV; nothing is downloaded from any media provider.
func TestNativeDecodeFixture(t *testing.T) {
	library, media := os.Getenv("FLICK_MPV_TEST_LIBRARY"), os.Getenv("FLICK_MPV_TEST_MEDIA")
	if library == "" || media == "" {
		t.Skip("CI native fixture not configured")
	}
	if !Supported() {
		t.Fatal("native bridge was not compiled")
	}
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	e, err := Open(library, true, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer e.Close()
	if err = e.Command("loadfile", media, "replace"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(15 * time.Second)
	wait := func(check func() bool) {
		t.Helper()
		for time.Now().Before(deadline) {
			e.Pump()
			for range 32 {
				id, reason, code := e.Event()
				if id == 0 {
					break
				}
				if id == 7 && reason == 4 {
					t.Fatalf("native media error %d", code)
				}
			}
			if check() {
				return
			}
			time.Sleep(35 * time.Millisecond)
		}
		t.Fatalf("native decode timed out: position=%q tracks=%q sid=%q visibility=%q sub-start=%q sub-end=%q text=%q pause=%q frame=%v", e.Get("time-pos"), e.Get("track-list/count"), e.Get("sid"), e.Get("sub-visibility"), e.Get("sub-start"), e.Get("sub-end"), e.Get("sub-text"), e.Get("pause"), e.Rendered())
	}
	wait(func() bool {
		p, ok := number(e.Get("time-pos"))
		return ok && p > 0.05 && integer(e.Get("width")) > 0 && e.Rendered()
	})
	tracks, _ := metadata(e)
	var ids []int
	for _, track := range tracks {
		if track["type"] == "sub" {
			ids = append(ids, track["id"].(int))
		}
	}
	if len(ids) != 2 {
		t.Fatal(tracks)
	}
	if err = e.Set("pause", "yes"); err != nil {
		t.Fatal(err)
	}
	wait(func() bool { return yes(e.Get("pause")) })
	for i, id := range ids {
		if err = e.Set("sid", fmt.Sprint(id)); err != nil {
			t.Fatal(err)
		}
		if err = e.Command("seek", "1", "absolute+exact"); err != nil {
			t.Fatal(err)
		}
		token := fmt.Sprintf("SYNTHETIC TRACK %d", i+1)
		wait(func() bool { return strings.Contains(e.Get("sub-text"), token) })
	}
	if err = e.Set("pause", "yes"); err != nil {
		t.Fatal(err)
	}
	wait(func() bool { return yes(e.Get("pause")) })
	raw, _ := json.Marshal(tracks)
	t.Logf("native libmpv decoded silent fixture with subtitle tracks: %s", raw)
}

func TestWindowRetryOnlyRetriesTransientAttachment(t *testing.T) {
	stop := make(chan struct{})
	attempts := 0
	engine := &Engine{}
	got, err := openWithWindowRetry(func() (*Engine, error) {
		attempts++
		if attempts < 3 {
			return nil, nativeWindowNotReady
		}
		return engine, nil
	}, stop, time.Second, time.Millisecond)
	if err != nil || got != engine || attempts != 3 {
		t.Fatalf("retry result %v %v after %d attempts", got, err, attempts)
	}
	attempts = 0
	bad := errors.New("renderer initialization failed")
	got, err = openWithWindowRetry(func() (*Engine, error) {
		attempts++
		return nil, bad
	}, stop, time.Second, time.Millisecond)
	if got != nil || !errors.Is(err, bad) || attempts != 1 {
		t.Fatalf("non-window failure retried: %v %v %d", got, err, attempts)
	}
}

func TestWindowRetryStopsOnCancellationAndTimeout(t *testing.T) {
	stop := make(chan struct{})
	attempts := 0
	_, err := openWithWindowRetry(func() (*Engine, error) {
		attempts++
		close(stop)
		return nil, nativeWindowNotReady
	}, stop, time.Second, time.Second)
	if !errors.Is(err, nativeWindowCancelled) || attempts != 1 {
		t.Fatalf("cancel: %v after %d attempts", err, attempts)
	}
	_, err = openWithWindowRetry(func() (*Engine, error) {
		t.Fatal("cancelled session opened mpv")
		return nil, nil
	}, stop, time.Second, time.Millisecond)
	if !errors.Is(err, nativeWindowCancelled) {
		t.Fatal(err)
	}
	stop = make(chan struct{})
	_, err = openWithWindowRetry(func() (*Engine, error) {
		return nil, nativeWindowNotReady
	}, stop, 5*time.Millisecond, time.Millisecond)
	if !errors.Is(err, nativeWindowNotReady) {
		t.Fatalf("timeout: %v", err)
	}
}
