package main

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
	product "tv.flick.local"
	"tv.flick.local/desktop/mpvbridge"
)

var desktopMPVPreview = ""

type App struct {
	mu        sync.Mutex
	ctx       context.Context
	children  []*exec.Cmd
	closing   bool
	coreURL   string
	ready     chan struct{}
	readyOnce sync.Once
	mpv       *mpvbridge.Manager
}

func NewApp() *App                         { return &App{ready: make(chan struct{})} }
func (a *App) Startup(ctx context.Context) { a.ctx = ctx; a.newNativeManager() }
func (a *App) markReady()                  { a.readyOnce.Do(func() { close(a.ready) }) }
func (a *App) startSidecars() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	binaryDir := filepath.Dir(exe)
	coreDir := filepath.Join(binaryDir, "core")
	stateDir, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	if desktopMPVFixture() {
		stateDir = filepath.Join(stateDir, "FlickMPVPreviewFixture")
	} else if desktopMPVPreview == "1" {
		stateDir = filepath.Join(stateDir, "FlickMPVPreview")
	} else {
		stateDir = filepath.Join(stateDir, "Flick")
	}
	if err = os.MkdirAll(stateDir, 0700); err != nil {
		return err
	}
	transferState := filepath.Join(stateDir, "torrent")
	if err = os.MkdirAll(transferState, 0700); err != nil {
		return err
	}
	transferName := "flicktorrserver"
	coreName := "flicktv"
	if runtime.GOOS == "windows" {
		transferName += ".exe"
		coreName += ".exe"
	}
	var transferURL string
	// Only a deliberately launched private MPV preview may use the offline
	// fixture data instead of starting TorrServer. Stable builds cannot enter
	// this path, even if they receive the same environment variable.
	if !desktopMPVFixture() {
		transfer, address, startErr := a.startReady(filepath.Join(coreDir, transferName), "FLICK_TV_TRANSFERD_READY", []string{"--port", "0", "--instance-id", "desktop", "--state-dir", transferState, "--playback-cache-mib", "64", "--parent-pid", fmt.Sprint(os.Getpid())})
		if startErr != nil {
			return fmt.Errorf("start torrent engine: %w", startErr)
		}
		a.children = append(a.children, transfer)
		transferURL = address
	}
	core, coreURL, err := a.startReady(filepath.Join(coreDir, coreName), "FLICK_TV_READY", []string{"-port", "0", "-instance-id", "desktop", "-state-dir", stateDir, "-transfer-url", transferURL, "-parent-pid", fmt.Sprint(os.Getpid()), "-desktop"})
	if err != nil {
		return fmt.Errorf("start application service: %w", err)
	}
	a.children = append(a.children, core)
	a.mu.Lock()
	a.coreURL = coreURL
	a.mu.Unlock()
	a.markReady()
	return nil
}
func (a *App) startReady(binary, marker string, args []string) (*exec.Cmd, string, error) {
	cmd := exec.Command(binary, args...)
	cmd.Dir = filepath.Dir(binary)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, "", err
	}
	cmd.Stderr = os.Stderr
	if err = cmd.Start(); err != nil {
		return nil, "", err
	}
	ready := make(chan string, 1)
	lines := make(chan string, 1)
	go func() {
		buf := make([]byte, 4096)
		var pending string
		for {
			n, e := stdout.Read(buf)
			if n > 0 {
				pending += string(buf[:n])
				for {
					end := strings.IndexByte(pending, '\n')
					if end < 0 {
						break
					}
					line := strings.TrimSpace(pending[:end])
					pending = pending[end+1:]
					if strings.HasPrefix(line, marker+" ") {
						select {
						case ready <- line:
						default:
						}
					}
				}
			}
			if e != nil {
				lines <- pending
				return
			}
		}
	}()
	select {
	case line := <-ready:
		fields := strings.Fields(line)
		if len(fields) < 2 {
			_ = cmd.Process.Kill()
			return nil, "", fmt.Errorf("invalid readiness from %s", binary)
		}
		port, err := net.LookupPort("tcp", fields[1])
		if err != nil || port <= 0 {
			_ = cmd.Process.Kill()
			return nil, "", fmt.Errorf("invalid readiness port from %s", binary)
		}
		return cmd, "http://127.0.0.1:" + fields[1], nil
	case output := <-lines:
		_ = cmd.Wait()
		_ = cmd.Process.Kill()
		return nil, "", fmt.Errorf("%s exited before ready: %s", binary, output)
	case <-time.After(20 * time.Second):
		_ = cmd.Process.Kill()
		return nil, "", fmt.Errorf("%s readiness timeout", binary)
	case <-a.ctx.Done():
		_ = cmd.Process.Kill()
		return nil, "", a.ctx.Err()
	}
}
func (a *App) shutdown() {
	a.mu.Lock()
	if a.closing {
		a.mu.Unlock()
		return
	}
	a.closing = true
	children := append([]*exec.Cmd(nil), a.children...)
	a.children = nil
	a.mu.Unlock()
	if a.mpv != nil {
		a.mpv.Shutdown()
	}
	for i := len(children) - 1; i >= 0; i-- {
		if children[i].Process != nil {
			_ = children[i].Process.Kill()
			_, _ = children[i].Process.Wait()
		}
	}
}
func (a *App) beforeClose(ctx context.Context) bool {
	a.mu.Lock()
	alreadyClosing := a.closing
	a.mu.Unlock()
	if alreadyClosing {
		return false
	}
	answer, err := wailsruntime.MessageDialog(ctx, wailsruntime.MessageDialogOptions{Type: wailsruntime.QuestionDialog, Title: "退出 Flick", Message: "确定退出 Flick？当前播放进度会自动保存。", Buttons: []string{"退出", "取消"}, DefaultButton: "取消", CancelButton: "取消"})
	if err != nil {
		return true
	}
	if answer != "退出" {
		return true
	}
	a.shutdown()
	return false
}
func (a *App) proxyHandler() http.Handler {
	proxy := httputil.NewSingleHostReverseProxy(&url.URL{Scheme: "http", Host: "127.0.0.1:1"})
	original := proxy.Director
	proxy.Director = func(r *http.Request) {
		original(r)
		a.mu.Lock()
		coreURL := a.coreURL
		a.mu.Unlock()
		target, _ := url.Parse(coreURL)
		if target != nil {
			r.URL.Scheme = target.Scheme
			r.URL.Host = target.Host
			r.Host = target.Host
		}
		r.Header.Del("Origin")
		r.Header.Del("Referer")
		r.Header.Del("Forwarded")
		r.Header.Del("X-Forwarded-For")
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Offline test text must not reach external translation providers.
		if desktopMPVFixture() && r.URL.Path == "/api/subtitles/translate" {
			desktopFixtureTranslate(w, r)
			return
		}
		// Experiment builds must not self-update into a stable desktop package.
		if desktopMPVPreview == "1" && r.URL.Path == "/api/updates" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"supported":false,"currentVersion":"MPV Preview","currentCode":0}`))
			return
		}
		select {
		case <-a.ready:
		case <-time.After(45 * time.Second):
			http.Error(w, "Flick service startup timed out", http.StatusServiceUnavailable)
			return
		}
		a.mu.Lock()
		ready := a.coreURL != ""
		a.mu.Unlock()
		if !ready {
			http.Error(w, "Flick 正在启动，请稍候", http.StatusServiceUnavailable)
			return
		}
		proxy.ServeHTTP(w, r)
	})
}
func main() {
	app := NewApp()
	productName := product.Load().DisplayName
	if desktopMPVPreview == "1" {
		productName += " MPV Preview"
	}
	err := wails.Run(&options.App{Title: productName, Width: 1280, Height: 720, MinWidth: 800, MinHeight: 450, BackgroundColour: options.NewRGB(9, 12, 24), AssetServer: &assetserver.Options{Handler: app.proxyHandler()}, OnStartup: func(ctx context.Context) {
		app.Startup(ctx)
		if err := app.startSidecars(); err != nil {
			app.markReady()
			wailsruntime.MessageDialog(ctx, wailsruntime.MessageDialogOptions{Type: wailsruntime.ErrorDialog, Title: "Flick 启动失败", Message: err.Error(), Buttons: []string{"退出"}})
			wailsruntime.Quit(ctx)
		}
	}, OnShutdown: func(context.Context) { app.shutdown() }, OnBeforeClose: app.beforeClose, Bind: []interface{}{app}, Mac: &mac.Options{Appearance: mac.NSAppearanceNameDarkAqua, WebviewIsTransparent: mpvbridge.Supported()}, Windows: &windows.Options{Theme: windows.Dark, WebviewIsTransparent: mpvbridge.Supported()}})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
