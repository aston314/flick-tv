package server

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
)

type updateDownload struct {
	Active      bool   `json:"active"`
	State       string `json:"state,omitempty"`
	VersionCode int    `json:"versionCode,omitempty"`
	Downloaded  int64  `json:"downloaded,omitempty"`
	Size        int64  `json:"size,omitempty"`
	SHA256      string `json:"sha256,omitempty"`
	Name        string `json:"name,omitempty"`
	Path        string `json:"path,omitempty"`
}
type updateContextReader struct {
	ctx    context.Context
	reader io.Reader
}

func (r updateContextReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.reader.Read(p)
}

type updateProgressWriter struct {
	file     io.Writer
	progress func(int64)
	count    int64
	stamp    time.Time
}

func (w *updateProgressWriter) Write(p []byte) (int, error) {
	n, err := w.file.Write(p)
	w.count += int64(n)
	if time.Since(w.stamp) >= 250*time.Millisecond {
		w.progress(w.count)
		w.stamp = time.Now()
	}
	return n, err
}

// Called under u.mu. This worker is only created by an explicit download action.
func (u *updateService) startDownload(stateDir, platform, selected string, target updateRelease) {
	ctx, cancel := context.WithCancel(context.Background())
	u.cancelDownload = cancel
	u.download = updateDownload{Active: true, State: "downloading", VersionCode: target.VersionCode, Size: target.Asset.Size, SHA256: target.Asset.SHA256, Name: target.Asset.FileName}
	u.downloadWG.Add(1)
	go func() {
		defer u.downloadWG.Done()
		defer cancel()
		final, err := u.downloadPackage(ctx, stateDir, platform, selected, target)
		u.mu.Lock()
		defer u.mu.Unlock()
		u.cancelDownload = nil
		u.download.Active = false
		switch {
		case ctx.Err() != nil:
			u.download.State = "canceled"
			u.download.Downloaded = 0
		case err != nil:
			u.download.State = "failed"
			u.download.Downloaded = 0
		default:
			u.download.State = "ready"
			u.download.Downloaded = target.Asset.Size
			u.download.Path = final
		}
	}()
}
func (s *Server) CloseUpdates() {
	s.updates.mu.Lock()
	s.updates.closed = true
	if s.updates.cancelDownload != nil {
		s.updates.cancelDownload()
	}
	s.updates.mu.Unlock()
	s.updates.downloadWG.Wait()
}

func (u *updateService) updateDownloadDir(stateDir, platform string) (string, error) {
	if u.downloadsDir != "" {
		return u.downloadsDir, nil
	}
	if platform == "android" {
		if stateDir == "" {
			return "", errors.New("update state unavailable")
		}
		return filepath.Join(stateDir, "app-updates"), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, "Downloads"), nil
}

func (u *updateService) downloadPackage(ctx context.Context, stateDir, platform, selected string, target updateRelease) (string, error) {
	dir, err := u.updateDownloadDir(stateDir, platform)
	if err != nil {
		return "", err
	}
	if err = os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	// Clean only our own abandoned partials (including an unclean previous exit).
	if entries, readErr := os.ReadDir(dir); readErr == nil {
		for _, entry := range entries {
			if !strings.HasPrefix(entry.Name(), ".flick-update-") || !strings.HasSuffix(entry.Name(), ".part") {
				continue
			}
			if info, infoErr := entry.Info(); infoErr == nil && info.Mode().IsRegular() && time.Since(info.ModTime()) > 24*time.Hour {
				_ = os.Remove(filepath.Join(dir, entry.Name()))
			}
		}
	}
	name := target.Asset.FileName
	if name == "" || name != expectedAssetName(target.VersionName, platform) {
		return "", errors.New("invalid target name")
	}
	final := filepath.Join(dir, name)
	reuse := false
	if info, statErr := os.Lstat(final); statErr == nil {
		if !info.Mode().IsRegular() {
			return "", errors.New("existing target is not a regular file")
		}
		if err = verifyUpdatePackage(ctx, final, target, platform); err == nil {
			reuse = true
		} else if platform == "android" && ctx.Err() == nil {
			// App-owned stale APK is not user content. Never retain invalid bytes for installation.
			if err = os.Remove(final); err != nil {
				return "", err
			}
			_ = os.Remove(final + ".json")
		} else {
			return "", err
		}
	} else if !os.IsNotExist(statErr) {
		return "", statErr
	}
	if !reuse {
		client := u.assetClient
		if client == nil {
			client = &http.Client{Timeout: 3 * time.Minute, CheckRedirect: updateRedirect}
		}
		var last error
		for _, address := range updateRoutes(selected, target.Asset.DownloadURL) {
			if ctx.Err() != nil {
				return "", ctx.Err()
			}
			attempt, cancel := context.WithTimeout(ctx, 3*time.Minute)
			u.mu.Lock()
			u.download.Downloaded = 0
			u.mu.Unlock()
			last = u.downloadAttempt(attempt, client, address, dir, final, target, platform)
			cancel()
			if last == nil {
				break
			}
		}
		if last != nil {
			return "", last
		}
	}
	if err = ctx.Err(); err != nil {
		return "", err
	}
	if platform == "android" {
		// Native installer revalidates these immutable bytes against this private
		// manifest and the installed application's actual signing certificate.
		meta, encodeErr := json.Marshal(target)
		if encodeErr != nil {
			return "", encodeErr
		}
		tmp, createErr := os.CreateTemp(dir, ".flick-update-*.part")
		if createErr != nil {
			return "", createErr
		}
		defer os.Remove(tmp.Name())
		_, err = tmp.Write(meta)
		closeErr := tmp.Close()
		if err != nil {
			return "", err
		}
		if closeErr != nil {
			return "", closeErr
		}
		if err = os.Rename(tmp.Name(), final+".json"); err != nil {
			return "", err
		}
		// Keep only the selected APK; this app-owned folder contains no user files.
		entries, _ := os.ReadDir(dir)
		for _, entry := range entries {
			if entry.Name() != name && entry.Name() != name+".json" && strings.HasPrefix(entry.Name(), "flick-tv-") && (strings.HasSuffix(entry.Name(), "-android-arm64-armv7.apk") || strings.HasSuffix(entry.Name(), "-android-arm64-armv7.apk.json")) {
				_ = os.Remove(filepath.Join(dir, entry.Name()))
			}
		}
	}
	return final, nil
}
func (u *updateService) downloadAttempt(ctx context.Context, client *http.Client, address, dir, final string, target updateRelease, platform string) error {
	req, err := http.NewRequestWithContext(ctx, "GET", address, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept-Encoding", "identity")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength >= 0 && resp.ContentLength != target.Asset.Size {
		return fmt.Errorf("unexpected package response")
	}
	f, err := os.CreateTemp(dir, ".flick-update-*.part")
	if err != nil {
		return err
	}
	temp := f.Name()
	defer os.Remove(temp)
	writer := &updateProgressWriter{file: f, progress: func(n int64) { u.mu.Lock(); u.download.Downloaded = n; u.mu.Unlock() }}
	n, err := io.Copy(writer, io.LimitReader(updateContextReader{ctx, resp.Body}, target.Asset.Size+1))
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if n != target.Asset.Size {
		return errors.New("size mismatch")
	}
	if err = verifyUpdatePackage(ctx, temp, target, platform); err != nil {
		return err
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	// Hard-link in the same directory exposes the completed verified file
	// atomically without silently overwriting a user's existing download.
	return os.Link(temp, final)
}

func verifyUpdatePackage(ctx context.Context, file string, target updateRelease, platform string) error {
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() != target.Asset.Size {
		return errors.New("size mismatch")
	}
	h := sha256.New()
	if _, err = io.Copy(h, updateContextReader{ctx, f}); err != nil {
		return err
	}
	if !strings.EqualFold(hex.EncodeToString(h.Sum(nil)), target.Asset.SHA256) {
		return errors.New("SHA256 mismatch")
	}
	if platform == "android" {
		return nil
	} // PackageManager verification before system installer is mandatory.
	return verifyFlickZIP(ctx, file, platform)
}
func verifyFlickZIP(ctx context.Context, file, platform string) error {
	z, err := zip.OpenReader(file)
	if err != nil {
		return err
	}
	defer z.Close()
	required := []string{"Flick.exe", "core/flicktv.exe", "core/flicktorrserver.exe", "mpv/libmpv-2.dll"}
	if platform == "macos-arm64" {
		required = []string{"Flick.app/Contents/MacOS/Flick", "Flick.app/Contents/MacOS/core/flicktv", "Flick.app/Contents/MacOS/core/flicktorrserver", "Flick.app/Contents/Frameworks/mpv/arm64/libmpv.2.dylib", "Flick.app/Contents/Info.plist"}
	}
	need := map[string]bool{}
	for _, name := range required {
		need[name] = true
	}
	seen := map[string]bool{}
	var total uint64
	if len(z.File) > 20000 {
		return errors.New("too many ZIP entries")
	}
	for _, entry := range z.File {
		if err = ctx.Err(); err != nil {
			return err
		}
		name := strings.TrimSuffix(entry.Name, "/")
		key := strings.ToLower(name)
		if name == "" || name == "." || strings.HasPrefix(name, "/") || strings.ContainsAny(name, "\\:") || path.Clean(name) != name || name == ".." || strings.HasPrefix(name, "../") || seen[key] || entry.Mode()&os.ModeSymlink != 0 {
			return errors.New("unsafe ZIP path")
		}
		if platform == "macos-arm64" && strings.Contains(name, "/mpv/amd64/") {
			return errors.New("wrong Mac platform")
		}
		seen[key] = true
		if entry.UncompressedSize64 > 1<<30-total {
			return errors.New("ZIP too large")
		}
		total += entry.UncompressedSize64
		if entry.FileInfo().IsDir() {
			if need[name] {
				return errors.New("missing binary")
			}
			continue
		}
		r, readErr := entry.Open()
		if readErr != nil {
			return readErr
		}
		reader := updateContextReader{ctx, r}
		if need[name] && !strings.HasSuffix(name, ".plist") {
			if platform == "macos-arm64" {
				var b [8]byte
				_, err = io.ReadFull(reader, b[:])
				if err == nil && (binary.LittleEndian.Uint32(b[:4]) != 0xfeedfacf || binary.LittleEndian.Uint32(b[4:]) != 0x0100000c) {
					err = errors.New("wrong ARM64 executable")
				}
			} else {
				// Verify PE32+ x64, not just a generic DOS MZ prefix.
				var dos [64]byte
				_, err = io.ReadFull(reader, dos[:])
				if err == nil {
					offset := int64(binary.LittleEndian.Uint32(dos[60:64]))
					if string(dos[:2]) != "MZ" || offset < 64 || offset > 1<<20 {
						err = errors.New("wrong Windows executable")
					} else {
						_, err = io.CopyN(io.Discard, reader, offset-64)
						if err == nil {
							var pe [6]byte
							_, err = io.ReadFull(reader, pe[:])
							if err == nil && (string(pe[:4]) != "PE\x00\x00" || binary.LittleEndian.Uint16(pe[4:]) != 0x8664) {
								err = errors.New("wrong Windows x64 executable")
							}
						}
					}
				}
			}
		}
		if err == nil {
			_, err = io.Copy(io.Discard, reader)
		} // validates CRC without expanding to disk.
		r.Close()
		if err != nil {
			return err
		}
		delete(need, name)
	}
	if len(need) != 0 {
		return errors.New("incomplete ZIP")
	}
	return nil
}
