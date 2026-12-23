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
