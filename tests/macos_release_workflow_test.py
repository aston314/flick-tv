"""Source-only checks for the combined Mac release job and its dry-run gates."""
import os
from pathlib import Path
import re
import subprocess
import tempfile
import textwrap
from types import SimpleNamespace
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / ".github/workflows/android.yml").read_text()
JOBS = dict(re.findall(r"(?ms)^  ([\w-]+):\n(.*?)(?=^  [\w-]+:\n|\Z)", WORKFLOW.split("jobs:\n", 1)[1]))
MAC = JOBS["desktop-macos-release"]
PIN = "ec7266468a297b907eadbb473c7b3d2992cd274c40d379d8e0e8910caedfae50"


def condition(block, indent="    "):
    """Read the actual flat/folded if expression used by the workflow."""
    lines = block.splitlines()
    i = next(i for i, line in enumerate(lines) if line.startswith(indent + "if: "))
    expression = lines[i].split("if:", 1)[1].strip()
    if expression in (">", ">-", "|", "|-"):
        parts = []
        for line in lines[i + 1:]:
            if not line.startswith(indent + "  "):
                break
            parts.append(line.strip())
        expression = " ".join(parts)
    return expression.removeprefix("${{").removesuffix("}}").strip()


def allowed(expression, *, event="push", tag="v0.1.16", branch=None, check=False,
            preview=False, full=False, force=False, install=False, mode="reuse", cancelled=False, results=None):
    """Evaluate this workflow's small, known subset of GitHub if syntax.

    The expression comes from the tracked repository, not an external input.
    Unknown syntax or context fails the test instead of silently approximating
    the release guard.
    """
    github = SimpleNamespace(event_name=event, ref_type="branch" if branch else "tag",
                             ref_name=branch or tag, ref=f"refs/heads/{branch}" if branch else f"refs/tags/{tag}")
    inputs = SimpleNamespace(macos_release_check=check, macos_force_native=force, device_preview=preview, full_abi_check=full, android_install_check=install)
    needs = {name: "success" for name in ("go-and-ui", "torrserver", "release-init", "desktop-native-media-fixture", "macos-runtime-plan")}
    needs.update(results or {})
    source = re.sub(r"needs\.([\w-]+)\.result", r"needs['\1']", expression)
    source = source.replace("needs.macos-runtime-plan.outputs.mode", "mode")
    source = source.replace("&&", " and ").replace("||", " or ")
    source = re.sub(r"!(?!=)", " not ", source)
    source = re.sub(r"\btrue\b", "True", source)
    source = re.sub(r"\bfalse\b", "False", source)
    context = {"github": github, "inputs": inputs, "needs": needs,
               "startsWith": lambda value, prefix: value.startswith(prefix),
               "contains": lambda value, part: part in value,
               "always": lambda: True, "cancelled": lambda: cancelled, "mode": mode}
    return bool(eval(source.strip(), {"__builtins__": {}}, context))


def step(name):
    _, rest = MAC.split("- name: " + name + "\n", 1)
    return rest.split("\n      - ", 1)[0]


class MacReleaseWorkflowTest(unittest.TestCase):
    def test_one_mac_runner_builds_tests_and_packages_same_native_closure(self):
        self.assertNotIn("desktop-native-macos-release", JOBS)
        self.assertIn("runs-on: ${{ needs.macos-runtime-plan.outputs.runner }}", MAC)
        self.assertIn("runs-on: ubuntu-latest", JOBS["macos-runtime-plan"])
        self.assertNotIn("flick-release-mpv-macos", WORKFLOW)
        self.assertNotIn("matrix.", MAC)
        self.assertNotIn("continue-on-error", MAC)
        self.assertIn('test "$(uname -m)" = arm64', MAC)
        self.assertIn("GOOS=darwin GOARCH=arm64 OUTPUT_DIR=", MAC)
        self.assertNotIn("GOARCH: arm64", MAC)
        self.assertIn('GOOS="$(go env GOHOSTOS)" GOARCH="$(go env GOHOSTARCH)"', MAC)
        self.assertEqual(MAC.count("actions/checkout@v4"), 1)
        self.assertEqual(MAC.count("actions/setup-go@v5"), 1)
        ordered = ["Fetch pinned subtitle renderer libraries", "Build LGPL-only native library from pinned source",
                   "Verify native playback and subtitle tracks against release library", "Record native source and license notices",
                   "Build ARM64 sidecars", "Build ARM64 Wails application", "Stage and verify the ARM64 app",
                   "Add verified macOS package to draft"]
        self.assertEqual(sorted(MAC.index(name) for name in ordered), [MAC.index(name) for name in ordered])
        self.assertIn(f"IINA_ARM64_SHA256: {PIN}", MAC)
        self.assertIn('echo "$IINA_ARM64_SHA256  $asset" | (cd "$RUNNER_TEMP" && shasum -a 256 -c -)', MAC)
        self.assertIn("asset=iina-deps-arm64.zip", MAC)
        self.assertIn('scripts/build_desktop_mpv_lgpl_macos.sh', MAC)
        self.assertIn('name: synthetic-mpv-fixture', MAC)
        self.assertIn('FLICK_MPV_TEST_LIBRARY="$RUNNER_TEMP/lgpl-mpv/libmpv.2.dylib" FLICK_MPV_TEST_MEDIA="$RUNNER_TEMP/fixture.mkv" go test -count=1 -v ./mpvbridge', MAC)
        self.assertIn("go test -count=1 .", step("Verify native playback and subtitle tracks against release library"))
        self.assertIn('test -s "$RUNNER_TEMP/fixture.mkv"', MAC)
        self.assertIn('"$IINA_ARM64_SHA256" > "$RUNNER_TEMP/lgpl-mpv/iina-archive-sha256.txt"', MAC)
        self.assertIn('cp -R "$RUNNER_TEMP/lgpl-mpv/." "$app/Contents/Frameworks/mpv/arm64/"', MAC)
        self.assertIn('(!inputs.macos_release_check && !inputs.macos_force_native) && secrets.FLICK_TMDB_TOKEN', step("Build ARM64 sidecars"))
        self.assertIn('wailsapp/wails/v2/cmd/wails@v2.11.0', MAC)
        self.assertIn('codesign --verify --deep --strict "$app"', MAC)
        self.assertIn('ditto -c -k --sequesterRsrc --keepParent "$app" "$FLICK_MACOS_PACKAGE"', MAC)
        self.assertIn('needs: [go-and-ui, torrserver, release-init, desktop-native-media-fixture, macos-runtime-plan]', MAC)
        for name in ordered[:4]:
            guard = condition(step(name), "        ")
            self.assertTrue(allowed(guard, mode="native"))
            self.assertFalse(allowed(guard, mode="reuse"))
        for name in ("Restore pinned independently verified ARM64 runtime (Intel host)", "Run current desktop host tests with previously verified ARM64 fixture proof"):
            guard = condition(step(name), "        ")
            self.assertTrue(allowed(guard, mode="reuse"))
            self.assertFalse(allowed(guard, mode="native"))
        for name in ordered[4:-1]:
            self.assertNotIn("if: ", step(name), f"{name} must run on both entry paths")
        self.assertIn("-skip '^TestNativeDecodeFixture$'", MAC)
        self.assertIn("macos_release_runtime.py verify-bundle-runtime", MAC)

    def test_stable_release_requires_every_shared_check_and_draft(self):
        guard = condition(MAC)
        self.assertTrue(allowed(guard))
        for name in ("go-and-ui", "torrserver", "release-init", "desktop-native-media-fixture", "macos-runtime-plan"):
            for result in ("failure", "skipped", "cancelled"):
                self.assertFalse(allowed(guard, results={name: result}), (name, result))
        self.assertFalse(allowed(guard, cancelled=True))
        self.assertFalse(allowed(guard, tag="v0.1.16-preview.1"))
        upload = condition(step("Add verified macOS package to draft"), "        ")
        self.assertTrue(allowed(upload))
        self.assertFalse(allowed(upload, results={"release-init": "skipped"}))
        self.assertIn("needs: [android-release, desktop-macos-release, desktop-windows-release]", JOBS["release-publish"])
        self.assertNotIn("always()", condition(JOBS["release-publish"]))
        self.assertIn("gh release edit", JOBS["release-publish"])

    def test_branch_check_uses_same_job_without_any_release_writes(self):
        kwargs = dict(event="workflow_dispatch", branch="codex/release-check", check=True,
                      results={"release-init": "skipped"})
        self.assertTrue(allowed(condition(MAC), **kwargs))
        self.assertTrue(allowed(condition(JOBS["desktop-native-media-fixture"]), **kwargs))
        self.assertTrue(allowed(condition(JOBS["macos-runtime-plan"]), **kwargs))
        self.assertTrue(allowed(condition(MAC), **dict(kwargs, force=True)))
        self.assertFalse(allowed(condition(MAC), event="workflow_dispatch", branch="main", force=True))
        for job in ("release-init", "android-debug", "android-release", "desktop-windows-release", "release-publish"):
            self.assertFalse(allowed(condition(JOBS[job]), **kwargs), job)
        self.assertFalse(allowed(condition(step("Add verified macOS package to draft"), "        "), **kwargs))
        self.assertTrue(allowed(condition(step("Upload verified non-publishing macOS check package"), "        "), **kwargs))
        self.assertIn("actions/upload-artifact@v4", step("Upload verified non-publishing macOS check package"))
        for name in ("go-and-ui", "torrserver", "desktop-native-media-fixture", "macos-runtime-plan"):
            self.assertFalse(allowed(condition(MAC), **dict(kwargs, results={"release-init": "skipped", name: "failure"})))
        self.assertFalse(allowed(condition(MAC), **dict(kwargs, results={"release-init": "success"})))
        self.assertFalse(allowed(condition(MAC), **dict(kwargs, preview=True)))
        self.assertFalse(allowed(condition(MAC), **dict(kwargs, full=True)))
        self.assertFalse(allowed(condition(MAC), **dict(kwargs, branch=None)))
        for job in ("release-init", "android-debug", "android-release", "desktop-windows-release", "release-publish"):
            self.assertFalse(allowed(condition(JOBS[job]), **dict(kwargs, branch=None)), job)
        self.assertFalse(allowed(condition(MAC), event="workflow_dispatch", branch="main"))
        self.assertTrue(allowed(condition(JOBS["android-debug"]), event="workflow_dispatch", branch="main"))
        self.assertTrue(allowed(condition(JOBS["android-debug"]), tag="v0.1.16-preview.1"))

    def test_signed_mainline_device_install_never_publishes_release(self):
        kwargs = dict(event="workflow_dispatch", branch="main", install=True, results={"release-init":"skipped"})
        self.assertTrue(allowed(condition(JOBS["android-release"]), **kwargs))
        for job in ("release-init","android-debug","desktop-macos-release","desktop-windows-release","release-publish"):
            self.assertFalse(allowed(condition(JOBS[job]), **kwargs),job)
        for forbidden in (dict(kwargs,branch="other"),dict(kwargs,check=True),dict(kwargs,preview=True),dict(kwargs,full=True),dict(kwargs,results={"release-init":"skipped","go-and-ui":"failure"})):
            self.assertFalse(allowed(condition(JOBS["android-release"]), **forbidden))
        block=JOBS["android-release"].split("- name: Add verified Android release assets to draft",1)[1]
        self.assertFalse(allowed(condition(block,"        "), **kwargs))

    def test_archive_naming_and_actual_zip_verification_reject_bad_packages(self):
        stage = step("Stage and verify the ARM64 app")
        shell = textwrap.dedent(stage[stage.index('          package_ref='):stage.index('          ditto ')]).strip() + '\nprintf "%s" "$FLICK_MACOS_PACKAGE"'
        for flag, ref, expected in (("false", "v0.1.16", "Flick-v0.1.16-macos-arm64.zip"),
                                    ("true", "codex/test-branch", "Flick-check-123-macos-arm64.zip")):
            result = subprocess.check_output(["bash", "-c", shell],
                                             env=dict(os.environ, FLICK_MACOS_RELEASE_CHECK=flag, GITHUB_REF_NAME=ref, GITHUB_RUN_NUMBER="123"), text=True)
            self.assertEqual(result, "build/macos-package/" + expected)
        verification = textwrap.dedent(stage.split("python3 - <<'PY'\n", 1)[1].split("\n          PY", 1)[0])
        runtime = "Flick.app/Contents/Frameworks/mpv/arm64/"
        required = {"Flick.app/Contents/MacOS/Flick", "Flick.app/Contents/MacOS/core/flicktv",
                    "Flick.app/Contents/MacOS/core/flicktorrserver", "Flick.app/Contents/Resources/Flick-build.json"}
        notices = "Flick.app/Contents/Resources/mpv/arm64/"
        required.add(runtime + "libmpv.2.dylib")
        required.update(notices + name for name in ("SOURCES.md", "mpv-Copyright.txt", "mpv-LGPL.txt",
                                                     "libplacebo-LICENSE.txt", "FFmpeg-LGPL-2.1.txt", "libass-COPYING.txt",
                                                     "iina-archive-sha256.txt", "preview-dependencies.json"))
        with tempfile.TemporaryDirectory() as temporary:
            archive = Path(temporary) / "fixture.zip"
            def check(entries, error=None, corrupt=False):
                with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_STORED) as package:
                    for name in sorted(entries):
                        package.writestr(name, b"synthetic-package-marker")
                if corrupt:
                    archive.write_bytes(archive.read_bytes().replace(b"synthetic-package-marker", b"Xynthetic-package-marker", 1))
                result = subprocess.run(["python3", "-c", verification], env=dict(os.environ, FLICK_MACOS_PACKAGE=str(archive)),
                                        text=True, capture_output=True)
                if error:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(error, result.stderr)
                else:
                    self.assertEqual(result.returncode, 0, result.stderr)
            check(required)
            check(required - {notices + "mpv-LGPL.txt"}, "missing required runtime files")
            check(required - {runtime + "libmpv.2.dylib"}, "missing required runtime files")
            check(required | {runtime + "SOURCES.md"}, "unexpected non-code file in Frameworks")
            check(required | {"Flick.app/Contents/Frameworks/mpv/amd64/libmpv.2.dylib"}, "unexpected Intel runtime")
            check(required | {"../escape"}, "unsafe macOS archive path")
            check(required | {"/absolute"}, "unsafe macOS archive path")
            check(required, "CRC verification failed", corrupt=True)


if __name__ == "__main__":
    unittest.main()
