package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	product "tv.flick.local"
	"tv.flick.local/core/internal/parentwatch"
	"tv.flick.local/core/internal/server"
	"tv.flick.local/ui"
)

func main() {
	port := flag.Int("port", 0, "loopback port")
	instance := flag.String("instance-id", "preview", "runtime identity")
	fixture := flag.Bool("fixture", product.FixtureEnabled(), "serve deterministic data")
	transferURL := flag.String("transfer-url", "", "loopback Flick Rust transfer sidecar URL")
	stateDir := flag.String("state-dir", "", "private preferences and playback history directory")
	parentPID := flag.Int("parent-pid", 0, "host PID; exit if it terminates")
	desktop := flag.Bool("desktop", false, "enable desktop HTML5 media bridge")
	hostID := flag.String("host-app-id", "", "Android host application ID")
	hostName := flag.String("host-version-name", "", "Android host version name")
	hostCode := flag.Int("host-version-code", 0, "Android host version code")
	hostSDK := flag.Int("host-sdk", 0, "Android host SDK")
	hostABIs := flag.String("host-abis", "", "Android host supported ABIs")
	uiAPK := flag.String("ui-apk", "", "installed Android base APK containing shared UI assets")
	flag.Parse()

	assetCloser, err := ui.ConfigureAssets(*uiAPK)
	if err != nil {
		log.Fatalf("UI assets unavailable: %v", err)
	}
	if assetCloser != nil {
		defer assetCloser.Close()
	}

	listener, err := net.Listen("tcp4", "127.0.0.1:"+strconv.Itoa(*port))
	if err != nil {
		log.Fatal(err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	core := server.New(product.Load(), *instance, *fixture, *transferURL)
	core.ConfigureUpdateHost(*hostID, *hostName, *hostCode, *hostSDK, *hostABIs)
	if *desktop {
		core.ConfigureDesktopMediaOrigin("http://" + listener.Addr().String())
	}
	defer core.ClosePhoneInput()
	defer core.CloseUpdates()
	if err := core.OpenState(*stateDir); err != nil {
		log.Fatal(err)
	}
	httpServer := &http.Server{
		Handler:           core,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       45 * time.Second,
	}
	fmt.Printf("FLICK_TV_READY %d %s\n", listener.Addr().(*net.TCPAddr).Port, *instance)

	go func() {
		<-ctx.Done()
		_ = httpServer.Close()
	}()
	go parentwatch.Watch(ctx, *parentPID, stop)
	if err := httpServer.Serve(listener); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
