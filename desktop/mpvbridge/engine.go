//go:build (darwin || windows) && cgo

package mpvbridge

/*
#cgo darwin CFLAGS: -fblocks
#cgo darwin LDFLAGS: -framework Cocoa -framework OpenGL -framework WebKit
#cgo windows LDFLAGS: -luser32 -lgdi32
#include <stdlib.h>
#include "native.h"
*/
import "C"

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"unsafe"
)

type Engine struct{ ptr *C.flick_mpv }

func Open(path string, headless bool, start float64) (*Engine, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("invalid native library path: %w", err)
	}
	if info, statErr := os.Stat(absolute); statErr != nil || !info.Mode().IsRegular() {
		return nil, fmt.Errorf("packaged libmpv file is missing: %v", statErr)
	}
	library := C.CString(absolute)
	defer C.free(unsafe.Pointer(library))
	at := C.CString(strconv.FormatFloat(start, 'f', 3, 64))
	defer C.free(unsafe.Pointer(at))
	var errbuf [512]C.char
	head := C.int(0)
	if headless {
		head = 1
	}
	p := C.flick_mpv_open(library, head, at, &errbuf[0], C.int(len(errbuf)))
	if p == nil {
		message := C.GoString(&errbuf[0])
		if message == nativeWindowNotReady.Error() {
			return nil, nativeWindowNotReady
		}
		return nil, errors.New(message)
	}
	return &Engine{ptr: p}, nil
}
func (e *Engine) Close() {
	if e.ptr != nil {
		C.flick_mpv_close(e.ptr)
		e.ptr = nil
	}
}
func (e *Engine) Set(name, value string) error {
	n, v := C.CString(name), C.CString(value)
	defer C.free(unsafe.Pointer(n))
	defer C.free(unsafe.Pointer(v))
	if status := C.flick_mpv_set(e.ptr, n, v); status < 0 {
		return fmt.Errorf("mpv set %s: %d", name, int(status))
	}
	return nil
}
func (e *Engine) Get(name string) string {
	n := C.CString(name)
	defer C.free(unsafe.Pointer(n))
	v := C.flick_mpv_get(e.ptr, n)
	if v == nil {
		return ""
	}
	defer C.flick_mpv_free_string(v)
	return C.GoString(v)
}
func (e *Engine) Command(args ...string) error {
	if len(args) == 0 {
		return errors.New("empty command")
	}
	argv := make([]*C.char, len(args)+1)
	for i, v := range args {
		argv[i] = C.CString(v)
		defer C.free(unsafe.Pointer(argv[i]))
	}
	if status := C.flick_mpv_cmd(e.ptr, (**C.char)(unsafe.Pointer(&argv[0]))); status < 0 {
		return fmt.Errorf("mpv command: %d", int(status))
	}
	return nil
}
func (e *Engine) Event() (int, int, int) {
	var reason, err C.int
	id := C.flick_mpv_event(e.ptr, &reason, &err)
	return int(id), int(reason), int(err)
}
func (e *Engine) Rendered() bool { return C.flick_mpv_rendered(e.ptr) != 0 }
func (e *Engine) Pump()          { C.flick_mpv_pump(e.ptr) }
func Supported() bool            { return true }
