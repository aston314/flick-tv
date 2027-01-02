#!/usr/bin/env python3
"""Loopback-only headless Chromium test; needs Python 3 and Node >=22."""
import argparse
import contextlib
import errno
import signal
import os
from pathlib import Path
import shutil
import select
import subprocess
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


def chrome_path():
    choices = [os.environ.get("CHROME_BIN"), shutil.which("google-chrome"),
               shutil.which("google-chrome-stable"), shutil.which("chromium"),
               shutil.which("chromium-browser"), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    return next((c for c in choices if c and Path(c).is_file()), None)


def terminate(proc):
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


@contextlib.contextmanager
def disposable_profile():
    path = tempfile.mkdtemp(prefix="flick-browser-")
    try:
        yield path
    finally:
        for attempt in range(20):
            try:
                shutil.rmtree(path)
                break
            except FileNotFoundError:
                if not Path(path).exists():
                    break
            except OSError as exc:
                if exc.errno not in (errno.ENOTEMPTY, errno.EBUSY):
                    raise
            time.sleep(.15)
        else:
            raise RuntimeError("Disposable Chromium profile did not become removable: "+path)


def terminate_browser(proc):
    if proc is None:
        return
    # The headless instance has its own session, not the developer browser.
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        proc.wait(timeout=5)
    # A renderer/utility descendant can outlive its browser parent briefly.
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def run(chrome, output, size, desktop=False, locale_smoke=False, subtitle_flags=False):
    label = "x".join(map(str, size))
    with disposable_profile() as tmp, \
            (output / (label + "-chrome.log")).open("w") as chrome_log, \
            (output / (label + "-fixture.log")).open("w") as fixture_log:
        fixture = browser = None
        try:
            fixture = subprocess.Popen(["python3", "-u", str(ROOT / "tests/browser_fixture.py")],
                                       stdout=subprocess.PIPE, stderr=fixture_log, text=True)
            if not select.select([fixture.stdout], [], [], 10)[0]:
                raise RuntimeError("Fixture startup timed out")
            port = fixture.stdout.readline().strip()
            if not port.isdigit():
                raise RuntimeError("Fixture failed to start: " + port)
            browser = subprocess.Popen([
                chrome, "--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
                "--user-data-dir=" + tmp, "--disable-background-networking", "--disable-component-update",
                "--disable-sync", "--no-first-run", "--disable-default-apps", "--no-proxy-server",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1", "--disable-dev-shm-usage",
                "--window-size="+str(size[0])+","+str(size[1]), "about:blank"
            ], stdout=chrome_log, stderr=subprocess.STDOUT, start_new_session=True)
            endpoint = Path(tmp) / "DevToolsActivePort"
            for _ in range(150):
                if browser.poll() is not None:
                    raise RuntimeError("Chrome exited: " + str(browser.returncode))
                if endpoint.exists():
                    debug = endpoint.read_text().splitlines()[0]
                    try:
                        with urllib.request.urlopen("http://127.0.0.1:"+debug+"/json/list", timeout=.5):
                            break
                    except OSError:
                        pass
                time.sleep(.1)
            else:
                raise RuntimeError("Chrome DevTools did not start")
            subprocess.run(["node", str(ROOT/("tests/subtitle-flags-browser.cjs" if subtitle_flags else "tests/language-browser.cjs" if locale_smoke else "tests/browser_e2e.cjs")), port, debug, str(output), *map(str,size), str(browser.pid), "desktop" if desktop else "tv"],
                           check=True, timeout=180)
        finally:
            terminate_browser(browser)
            terminate(fixture)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="build/browser-e2e")
    parser.add_argument("--size", action="append", choices=["800x450","960x540","1280x720","1280x800","1920x1080"])
    parser.add_argument("--desktop", action="store_true", help="exercise Wails host layout, including dynamic window resize")
    parser.add_argument("--locale-smoke",action="store_true",help="verify language picker, locale persistence and catalog locale header")
    parser.add_argument("--subtitle-flags",action="store_true",help="verify offline flag images, selected marks and TV menu navigation")
    args = parser.parse_args()
    chrome = chrome_path()
    if not chrome:
        parser.error("Chrome/Chromium missing; set CHROME_BIN to its executable")
    subprocess.run(["node","-e","if(typeof WebSocket!=='function')throw Error('Node 22+ required: missing WebSocket')"], check=True)
    output=Path(args.out).resolve()
    output.mkdir(parents=True,exist_ok=True)
    print("Browser:", chrome, "Logs/screenshots:", output, flush=True)
    for label in args.size or (["1920x1080"] if args.desktop else ["960x540","1280x720","1920x1080"]):
        run(chrome,output,tuple(map(int,label.split("x"))),args.desktop,args.locale_smoke,args.subtitle_flags)


if __name__ == "__main__":
    main()
