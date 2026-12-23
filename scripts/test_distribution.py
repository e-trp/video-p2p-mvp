"""Exercise version/tag rejection and retained installer integrity using temporary repos."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import distribution


class DistributionTests(unittest.TestCase):
    def test_debian_runtime_dependencies_must_be_unconditional_and_versioned(self):
        required = ["libwebkit2gtk-4.1-0 (>= 2.38)", "gstreamer1.0-nice"]
        valid = "libgtk-3-0 (>= 3.24), libwebkit2gtk-4.1-0 (>= 2.38), gstreamer1.0-nice"
        distribution.validate_debian_dependencies(valid, required)
        distribution.validate_debian_dependencies(valid.replace("libgtk-3-0", "libgtk-3-0t64"), required)
        distribution.validate_debian_dependencies(valid.replace(">= 2.38", ">=2.38"), required)
        for invalid in (valid.replace(", gstreamer1.0-nice", ""),
                        valid.replace("gstreamer1.0-nice", "gstreamer1.0-nice | unrelated"),
                        valid.replace(" (>= 2.38)", ""),
                        valid.replace(">= 2.38", ">= 2.36"),
                        valid.replace("libgtk-3-0 (>= 3.24), ", "")):
            with self.subTest(depends=invalid), self.assertRaisesRegex(ValueError, "Depends"):
                distribution.validate_debian_dependencies(invalid, required)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.desktop = self.root / "apps/desktop/src-tauri"
        self.desktop.mkdir(parents=True)
        config = {"version": "0.1.0", "bundle": {"macOS": {"bundleVersion": "0.1.0"}}}
        (self.desktop / "tauri.conf.json").write_text(json.dumps(config))
        for name, path in (("core", "crates/core"), ("cli", "apps/cli"),
                           ("desktop-app", "apps/desktop/src-tauri")):
            directory = self.root / path
            directory.mkdir(parents=True, exist_ok=True)
            (directory / "Cargo.toml").write_text(
                f'[package]\nname = "{name}"\nversion = "0.1.0"\n')
        lock = 'version = 4\n[[package]]\nname = "core"\nversion = "0.1.0"\n'
        (self.root / "Cargo.lock").write_text(lock)
        (self.desktop / "Cargo.lock").write_text(lock)
        (self.root / ".gitignore").write_text("/bundle/\n/output/\n")
        self.git("init", "-q")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Distribution Test")
        self.git("add", ".")
        self.git("commit", "-qm", "Fixture")
        self.bundle = self.root / "bundle"
        self.output = self.root / "output"

    def git(self, *args):
        return distribution.git(self.root, *args)

    def installer(self, extension="dmg", content=b"installer fixture"):
        path = self.bundle / extension / f"installer.{extension}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        return path

    def collect(self, target="macos-arm64", tag=""):
        # The fixture has real files/git history; compiler versions are irrelevant to integrity.
        original = subprocess.check_output

        def command(args, **kwargs):
            if args[0] in ("rustc", "cargo"):
                return "test tool version\n"
            return original(args, **kwargs)

        with patch("distribution.subprocess.check_output", side_effect=command), \
                patch.dict("os.environ", {"RELEASE_TAG": tag}):
            distribution.collect(self.root, self.bundle, self.output, target)

    def test_development_and_annotated_release_resolve_same_commit(self):
        development = distribution.validate(self.root)
        self.git("tag", "-a", "v0.1.0", "-m", "Verified fixture")
        release = distribution.validate(self.root, "v0.1.0")
        self.assertEqual(development["commit"], release["commit"])
        self.assertEqual(release["tag"], "v0.1.0")

    def test_release_channel_and_version_outputs(self):
        for suffix in ("", "-alpha.1", "-beta.12"):
            version = "0.1.0" + suffix
            tag = "v" + version
            for path in self.root.rglob("Cargo.*"):
                path.write_text(path.read_text().split('version = "')[0] + f'version = "{version}"\n')
            config = self.desktop / "tauri.conf.json"
            data = json.loads(config.read_text())
            data["version"] = version
            config.write_text(json.dumps(data))
            self.git("commit", "-qam", "Version fixture", "--allow-empty")
            self.git("tag", "-a", tag, "-m", "Approved fixture")
            output = self.root / "bundle/github-output"
            output.parent.mkdir(exist_ok=True)
            output.write_text("")
            with patch.dict("os.environ", {"GITHUB_OUTPUT": str(output)}):
                subprocess.run([sys.executable, "-B", distribution.__file__, "--root", str(self.root),
                                "validate", "--tag", tag], check=True, stdout=subprocess.PIPE)
            self.assertEqual(dict(line.split("=", 1) for line in output.read_text().splitlines()),
                             dict(version=version, sha=self.git("rev-parse", "HEAD"), tag=tag,
                                  prerelease="true" if suffix else "false"))

    def test_reject_invalid_prerelease_versions(self):
        config = self.desktop / "tauri.conf.json"
        data = json.loads(config.read_text())
        for version in ("00.1.0", "0.1.0-rc.1", "0.1.0-beta", "0.1.0-alpha.0", "0.1.0-beta.01"):
            data["version"] = version
            config.write_text(json.dumps(data))
            with self.subTest(version=version), self.assertRaisesRegex(ValueError, "MAJOR"):
                distribution.validate(self.root)

    def test_complete_release_requires_exact_sources_files_and_checksums(self):
        tag = "v0.1.0"
        self.git("tag", "-a", tag, "-m", "Fixture")
        binary = self.installer("bin", b"wrong architecture")
        assets = self.output / "assets"
        with self.assertRaisesRegex(ValueError, "ELF"):
            distribution.collect_server(self.root, binary, assets, tag)
        binary.write_bytes(b"\x7fELF\x02\x01" + bytes(12) + b"\x3e\x00")
        distribution.collect_server(self.root, binary, assets, tag)
        distribution.verify_assets(self.root, assets, tag, server_only=True)
        with self.assertRaisesRegex(ValueError, "Source mismatch"):
            distribution.verify_assets(self.root, assets, "", server_only=True)
        with self.assertRaisesRegex(ValueError, "Missing"):
            distribution.verify_assets(self.root, assets, tag)
        for target, ext in distribution.PLATFORMS.items():
            self.output = assets.parent / target
            self.installer(ext)
            self.collect(target, tag)
            shutil.copytree(self.output, assets, dirs_exist_ok=True)
        distribution.verify_assets(self.root, assets, tag)
        extra = assets / "extra"
        extra.write_text("unexpected")
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            distribution.verify_assets(self.root, assets, tag)
        extra.unlink()
        (assets / distribution.SERVER).write_bytes(b"modified")
        with self.assertRaisesRegex(ValueError, "checksum"):
            distribution.verify_assets(self.root, assets, tag)

    def test_missing_lightweight_and_wrong_commit_tags_fail(self):
        with self.assertRaises(subprocess.CalledProcessError):
            distribution.validate(self.root, "v0.1.0")
        self.git("tag", "v0.1.0")
        with self.assertRaisesRegex(ValueError, "annotated"):
            distribution.validate(self.root, "v0.1.0")
        self.git("tag", "-d", "v0.1.0")
        self.git("tag", "-a", "v0.1.0", "-m", "Fixture")
        self.git("commit", "--allow-empty", "-qm", "Another commit")
        with self.assertRaisesRegex(ValueError, "checked-out commit"):
            distribution.validate(self.root, "v0.1.0")

    def test_tag_input_cannot_be_an_option_or_a_different_version(self):
        for tag in ("--help", "v0.2.0", "v0.1.0\nother", "v0.1.0-rc.1"):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                distribution.validate(self.root, tag)

    def test_package_bundle_and_lock_version_mismatches_fail(self):
        for path in (self.root / "crates/core/Cargo.toml", self.root / "Cargo.lock",
                     self.desktop / "Cargo.lock", self.desktop / "tauri.conf.json"):
            original = path.read_text()
            with self.subTest(path=path):
                path.write_text(original.replace("0.1.0", "0.2.0", 1))
                with self.assertRaises(ValueError):
                    distribution.validate(self.root)
                path.write_text(original)

    def test_installer_and_lockfiles_are_retained_with_verifiable_hashes(self):
        self.installer()
        self.collect()
        metadata = json.loads((self.output / "build-macos-arm64.json").read_text())
        self.assertEqual(metadata["commit"], self.git("rev-parse", "HEAD"))
        self.assertEqual(metadata["signing"], "ad-hoc; not notarized")
        sums = (self.output / "SHA256SUMS-macos-arm64.txt").read_text().splitlines()
        self.assertEqual(len(sums), 4)
        for line in sums:
            digest, name = line.split("  ")
            self.assertEqual(hashlib.sha256((self.output / name).read_bytes()).hexdigest(), digest)
        self.assertEqual((self.output / metadata["installer"]).read_bytes(), b"installer fixture")
        self.assertEqual((self.output / "desktop-macos-arm64.Cargo.lock").read_bytes(),
                         (self.desktop / "Cargo.lock").read_bytes())

    def test_debian_package_uses_distinct_names(self):
        self.installer("deb")
        self.collect("linux-amd64")
        self.assertTrue((self.output / "VideoP2P_0.1.0_linux-amd64.deb").is_file())
        self.assertTrue((self.output / "SHA256SUMS-linux-amd64.txt").is_file())

    def test_missing_empty_multiple_installers_and_existing_output_fail(self):
        with self.assertRaises(ValueError):
            self.collect()
        path = self.installer(content=b"")
        with self.assertRaises(ValueError):
            self.collect()
        path.write_bytes(b"first")
        other = path.with_name("other.dmg")
        other.write_bytes(b"second")
        with self.assertRaises(ValueError):
            self.collect()
        other.unlink()
        self.output.mkdir()
        (self.output / "preserved").write_text("existing output")
        with self.assertRaises(FileExistsError):
            self.collect()
        self.assertEqual((self.output / "preserved").read_text(), "existing output")

    def test_missing_desktop_lock_cannot_produce_an_artifact(self):
        self.installer()
        (self.desktop / "Cargo.lock").unlink()
        with self.assertRaisesRegex(ValueError, "lockfiles"):
            self.collect()
        self.assertFalse(self.output.exists())

    def test_validation_requires_both_committed_lockfiles_before_building(self):
        for lock in (self.root / "Cargo.lock", self.desktop / "Cargo.lock"):
            original = lock.read_bytes()
            lock.unlink()
            with self.subTest(lock=lock), self.assertRaisesRegex(ValueError, "lockfiles"):
                distribution.validate(self.root)
            lock.write_bytes(original)


if __name__ == "__main__":
    unittest.main()
