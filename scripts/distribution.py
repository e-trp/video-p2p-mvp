"""Validate distribution sources and retain installers with provenance and checksums."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tomllib


PLATFORMS = {"macos-arm64": "dmg", "macos-x86_64": "dmg", "linux-amd64": "deb"}


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args], text=True).strip()


def validate(root, tag=""):
    """Reject mismatched versions or tags; an absent tag means a development build."""
    config = json.loads((root / "apps/desktop/src-tauri/tauri.conf.json").read_text())
    version = config["version"]
    if not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", version):
        raise ValueError("Expected a MAJOR.MINOR.PATCH application version")
    if config["bundle"]["macOS"]["bundleVersion"] != version:
        raise ValueError("macOS bundleVersion differs from application version")
    manifests = sorted(root.glob("crates/*/Cargo.toml")) + [
        root / "apps/cli/Cargo.toml", root / "apps/desktop/src-tauri/Cargo.toml"]
    packages = {}
    for manifest in manifests:
        package = tomllib.loads(manifest.read_text())["package"]
        if package["version"] != version:
            raise ValueError(f"Version mismatch in {manifest}")
        packages[package["name"]] = version
    for lock in (root / "Cargo.lock", root / "apps/desktop/src-tauri/Cargo.lock"):
        if lock.exists():
            for package in tomllib.loads(lock.read_text())["package"]:
                if package["name"] in packages and "source" not in package:
                    if package["version"] != version:
                        raise ValueError(f"Version mismatch in {lock}: {package['name']}")
    sha = git(root, "rev-parse", "HEAD")
    if tag:
        if tag != f"v{version}":
            raise ValueError("Release tag must match the application version exactly")
        ref = f"refs/tags/{tag}"
        if git(root, "cat-file", "-t", ref) != "tag":
            raise ValueError("Release requires an existing annotated tag")
        if git(root, "rev-parse", f"{ref}^{{commit}}") != sha:
            raise ValueError("Release tag does not identify the checked-out commit")
    return {"version": version, "commit": sha, "tag": tag}


def collect(root, bundle_dir, output, target):
    """Copy one installer and both lockfiles before cleanup; refuse ambiguous output."""
    metadata = validate(root, os.environ.get("RELEASE_TAG", ""))
    extension = PLATFORMS[target]
    installers = sorted(bundle_dir.glob(f"{extension}/*.{extension}"))
    if len(installers) != 1 or installers[0].stat().st_size == 0:
        raise ValueError(f"Expected exactly one nonempty .{extension} installer")
    locks = [root / "Cargo.lock", root / "apps/desktop/src-tauri/Cargo.lock"]
    if not all(lock.is_file() for lock in locks):
        raise ValueError("Both resolved Cargo lockfiles must be retained")
    output.mkdir(parents=True, exist_ok=False)
    name = f"VideoP2P_{metadata['version']}_{target}.{extension}"
    shutil.copyfile(installers[0], output / name)
    for label, lock in zip(("root", "desktop"), locks):
        shutil.copyfile(lock, output / f"{label}-{target}.Cargo.lock")
    metadata.update({
        "platform": target,
        "source_dirty": bool(git(root, "status", "--porcelain")),
        "installer": name,
        "build_host": platform.platform(),
        "rustc": subprocess.check_output(["rustc", "-Vv"], text=True).strip(),
        "tauri_cli": subprocess.check_output(["cargo", "tauri", "--version"], text=True).strip(),
        "workflow_run": os.environ.get("GITHUB_RUN_ID"),
        "workflow_attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
        "signing": "ad-hoc; not notarized" if extension == "dmg" else "unsigned Debian package",
        "limitations": "Development build. Linux capture/encoding are absent; Linux playback is unvalidated.",
    })
    (output / f"build-{target}.json").write_text(json.dumps(metadata, indent=2) + "\n")
    checksums = []
    for path in sorted(output.iterdir()):
        with path.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        checksums.append(f"{digest}  {path.name}\n")
    (output / f"SHA256SUMS-{target}.txt").write_text("".join(checksums))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("validate")
    check.add_argument("--tag", default="")
    gather = commands.add_parser("collect")
    gather.add_argument("--bundle-dir", type=Path, required=True)
    gather.add_argument("--output", type=Path, required=True)
    gather.add_argument("--platform", choices=PLATFORMS, required=True)
    args = parser.parse_args()
    if args.command == "validate":
        metadata = validate(args.root, args.tag)
        print(json.dumps(metadata))
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                output.write(f"sha={metadata['commit']}\nversion={metadata['version']}\n")
    else:
        collect(args.root, args.bundle_dir, args.output, args.platform)


if __name__ == "__main__":
    main()
