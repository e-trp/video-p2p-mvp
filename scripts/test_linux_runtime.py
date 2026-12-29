"""Portable regressions for private runtime validation and launcher isolation."""
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import hashlib

spec = importlib.util.spec_from_file_location("linux_runtime", Path(__file__).with_name("bundle-linux-webkit.py"))
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class RuntimeTests(unittest.TestCase):
    def test_configuration_without_libbacktrace_requires_effective_webrtc(self):
        # Stand in for the pinned archive and CMake. Stop at the first build command.
        fixture = r'''
sha256sum() { cat >/dev/null; }
tar() { :; }
cmake() {
    if [[ $1 == --build ]]; then
        touch "$work/build-started"
        exit 0
    fi
    [[ $1 == -S ]] || exit 10
    case " $* " in
        *" -DUSE_LIBBACKTRACE=OFF "*) ;;
        *) echo "libbacktrace is required" >&2; exit 11 ;;
    esac
    mkdir -p "$work/build"
    cp "$work/header" "$work/build/cmakeconfig.h"
}
source "$@"
'''
        script = Path(__file__).with_name("build-linux-webkit.sh")
        settings = dict(ENABLE_WEB_RTC=1, USE_GSTREAMER_WEBRTC=1, USE_GTK4=0, USE_LIBBACKTRACE=0)
        for mode in ([], ["--configure-only"]):
            for invalid in (None, *settings):
                with self.subTest(mode=mode, invalid=invalid), tempfile.TemporaryDirectory() as temporary:
                    work = Path(temporary)
                    (work / f"webkitgtk-{runtime.VERSION}.tar.xz").touch()
                    (work / "header").write_text("".join(
                        f"#define {key} {1 - value if key == invalid else value}\n"
                        for key, value in settings.items()
                    ))
                    result = subprocess.run(["bash", "-c", fixture, "fixture", script, work, *mode],
                                            capture_output=True, text=True)
                    if invalid is None:
                        self.assertEqual(result.returncode, 0, result.stderr)
                    else:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertIn(invalid, result.stderr)
                    self.assertEqual((work / "build-started").exists(), invalid is None and not mode)
                    self.assertFalse((work / "runtime").exists())

    def test_configuration_check_rejects_cached_results_and_invalid_modes(self):
        script = Path(__file__).with_name("build-linux-webkit.sh")
        with tempfile.TemporaryDirectory() as temporary:
            for name in ("runtime", "build"):
                with self.subTest(name=name):
                    work = Path(temporary) / name
                    (work / name).mkdir(parents=True)
                    result = subprocess.run(["bash", script, work, "--configure-only"],
                                            capture_output=True, text=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn("fresh work directory", result.stderr)
            for args in ([], ["--configure-only"], [temporary, "--unknown"],
                         [temporary, "--configure-only", "extra"]):
                with self.subTest(args=args):
                    result = subprocess.run(["bash", script, *args], capture_output=True, text=True)
                    self.assertEqual(result.returncode, 2)
                    self.assertIn("Usage:", result.stderr)

    def test_missing_external_and_mismatched_runtime_fail(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            engine = root / "runtime"
            source = root / "source.tar.xz"
            source.write_bytes(b"controlled source fixture")
            digest = hashlib.sha256(source.read_bytes()).hexdigest()
            for name in runtime.REQUIRED:
                file = engine / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(b"fixture")
            metadata = dict(version=runtime.VERSION, source_sha256=digest, webrtc=True, gtk=3)
            manifest = engine / "video-p2p-runtime.json"
            with patch.object(runtime, "SOURCE_SHA", digest):
                for invalid in [metadata, dict(metadata, prefix="/tmp/build/runtime")]:
                    manifest.write_text(json.dumps(invalid))
                    with self.assertRaisesRegex(ValueError, "provenance"):
                        runtime.validate_runtime(engine, source)
                manifest.write_text(json.dumps(dict(metadata, prefix="/usr/lib/video-p2p/webkit")))
                runtime.validate_runtime(engine, source)
                source.write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "checksum"):
                    runtime.validate_runtime(engine, source)
                source.write_bytes(b"controlled source fixture")
                file = engine / runtime.REQUIRED[0]
                file.unlink()
                with self.assertRaisesRegex(ValueError, "Missing"):
                    runtime.validate_runtime(engine, source)
                file.symlink_to(source)
                with self.assertRaisesRegex(ValueError, "external"):
                    runtime.validate_runtime(engine, source)

    def test_launcher_resolves_its_own_runtime_and_forwards_arguments(self):
        with tempfile.TemporaryDirectory(prefix="runtime with spaces ") as temporary:
            root = Path(temporary)
            binary = root / "usr/bin/desktop-app"
            binary.parent.mkdir(parents=True)
            binary.write_text(runtime.LAUNCHER)
            binary.chmod(0o755)
            private = root / "usr/lib/video-p2p"
            private.mkdir(parents=True)
            executable = private / "desktop-app"
            executable.write_text('#!/bin/sh\nprintf "%s\\n" "$LD_LIBRARY_PATH" "$WEBKIT_EXEC_PATH" "$WEBKIT_INJECTED_BUNDLE_PATH" "$@"\n')
            executable.chmod(0o755)
            output = subprocess.check_output([str(binary), "argument with spaces"], text=True,
                                             env={"PATH": "/usr/bin:/bin", "LD_LIBRARY_PATH": "/existing"})
            self.assertEqual(output.splitlines(), [str(private / "webkit/lib") + ":/existing",
                str(private / "webkit/libexec/webkit2gtk-4.1"),
                str(private / "webkit/lib/webkit2gtk-4.1/injected-bundle"), "argument with spaces"])


if __name__ == "__main__":
    unittest.main()
