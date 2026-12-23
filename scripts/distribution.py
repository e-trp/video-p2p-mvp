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


def validate_debian_dependencies(depends, required):
    """Require unconditional Depends entries, including configured version bounds.

    Tauri adds GTK/WebKit itself. Media plugins are loaded dynamically, so linker
    inspection alone cannot establish that the package manager will install them.
    An alternative or a weaker version relation cannot satisfy this check.
    """
    normalize = lambda entry: re.sub(r"\s+", "", entry)
    entries = {normalize(entry) for entry in depends.split(",")}
    missing = [entry for entry in required if normalize(entry) not in entries]
    gtk = any(re.fullmatch(r"libgtk-3-0(?:t64)?(?:\([^()]+\))?", entry)
              for entry in entries)
    if not gtk:
        missing.append("libgtk-3-0 (or libgtk-3-0t64)")
    if missing:
        raise ValueError("Debian package is missing mandatory Depends: " + ", ".join(missing))


def inspect_debian(root, package):
    """Check the built archive, not just the input Tauri configuration."""
    config = json.loads((root / "apps/desktop/src-tauri/tauri.linux.conf.json").read_text())
    depends = subprocess.check_output(
        ["dpkg-deb", "--field", str(package), "Depends"], text=True).strip()
    validate_debian_dependencies(depends, config["bundle"]["linux"]["deb"]["depends"])
    print(f"Verified mandatory Debian dependencies: {depends}")


def validate(root, tag=""):
    """Reject mismatched versions or tags; an absent tag means a development build."""
    config = json.loads((root / "apps/desktop/src-tauri/tauri.conf.json").read_text())
    version = config["version"]
    number = r"(?:0|[1-9][0-9]*)"
    pattern = rf"{number}\.{number}\.{number}(?:-(?:alpha|beta)\.[1-9][0-9]*)?"
    if not re.fullmatch(pattern, version):
        raise ValueError("Expected MAJOR.MINOR.PATCH with optional -alpha.N or -beta.N")
    if config["bundle"]["macOS"]["bundleVersion"] != version.split("-")[0]:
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
        if not lock.is_file():
            raise ValueError(f"Both Cargo lockfiles must be present: missing {lock}")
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
        "limitations": "Development build. Linux requires Debian 13 amd64 and includes a private WebRTC runtime; capture/encoding and full release acceptance remain incomplete.",
    })
    (output / f"build-{target}.json").write_text(json.dumps(metadata, indent=2) + "\n")
    write_checksums(output, target)


SERVER = "signaling-server_linux-amd64"


def checksum(path):
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        raise ValueError(f"Missing or invalid asset: {path}")
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def write_checksums(output, target):
    lines = [f"{checksum(path)}  {path.name}\n" for path in sorted(output.iterdir())]
    (output / f"SHA256SUMS-{target}.txt").write_text("".join(lines))


def check_server(binary):
    # The published image and downloadable server both target Linux x86-64.
    with binary.open("rb") as stream:
        header = stream.read(20)
    if header[:6] != b"\x7fELF\x02\x01" or header[18:20] != b"\x3e\x00":
        raise ValueError("Expected a little-endian x86-64 ELF signaling server")


def collect_server(root, binary, output, tag):
    check_server(binary)
    metadata = validate(root, tag)
    metadata.update(platform="linux-amd64", binary=SERVER)
    output.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(binary, output / SERVER)
    (output / "build-server.json").write_text(json.dumps(metadata, indent=2) + "\n")
    write_checksums(output, "server")


def verify_assets(root, directory, tag, server_only=False):
    """Check known filenames, exact bytes and source identity before publication."""
    metadata = validate(root, tag)
    targets = {"server": [SERVER, "build-server.json"]}
    if not server_only:
        for target, ext in PLATFORMS.items():
            targets[target] = [f"VideoP2P_{metadata['version']}_{target}.{ext}", f"build-{target}.json",
                               f"desktop-{target}.Cargo.lock", f"root-{target}.Cargo.lock"]
    expected = set()
    for target, files in targets.items():
        name = f"SHA256SUMS-{target}.txt"
        expected.update([name, *files])
        lines = [f"{checksum(directory / file)}  {file}" for file in sorted(files)]
        if (directory / name).is_symlink() or (directory / name).read_text().splitlines() != lines:
            raise ValueError(f"Invalid checksum manifest for {target}")
        info = json.loads((directory / files[1]).read_text())
        if any(info.get(k) != v for k, v in metadata.items()):
            raise ValueError(f"Source mismatch for {target}")
        if target == "server":
            check_server(directory / SERVER)
            if info.get("binary") != SERVER or info.get("platform") != "linux-amd64":
                raise ValueError("Unexpected server identity")
        elif info.get("platform") != target or info.get("installer") != files[0] or info.get("source_dirty") is not False:
            raise ValueError(f"Unexpected installer identity or modified source for {target}")
    if {path.name for path in directory.iterdir()} != expected:
        raise ValueError("Unexpected release assets")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("validate")
    check.add_argument("--tag", default="")
    debian = commands.add_parser("inspect-deb")
    debian.add_argument("package", type=Path)
    gather = commands.add_parser("collect")
    gather.add_argument("--bundle-dir", type=Path, required=True)
    gather.add_argument("--output", type=Path, required=True)
    gather.add_argument("--platform", choices=PLATFORMS, required=True)
    server = commands.add_parser("collect-server")
    server.add_argument("binary", type=Path)
    server.add_argument("output", type=Path)
    verify = commands.add_parser("verify-assets")
    verify.add_argument("directory", type=Path)
    verify.add_argument("--tag", required=True)
    verify.add_argument("--server-only", action="store_true")
    args = parser.parse_args()
    if args.command == "validate":
        metadata = validate(args.root, args.tag)
        print(json.dumps(metadata))
        if os.environ.get("GITHUB_OUTPUT"):
            with open(os.environ["GITHUB_OUTPUT"], "a") as output:
                output.write(f"sha={metadata['commit']}\nversion={metadata['version']}\n")
                output.write(f"tag={metadata['tag']}\n")
                output.write(f"prerelease={str('-' in metadata['version']).lower()}\n")
    elif args.command == "collect-server":
        collect_server(args.root, args.binary, args.output, os.environ.get("RELEASE_TAG", ""))
    elif args.command == "verify-assets":
        verify_assets(args.root, args.directory, args.tag, args.server_only)
    elif args.command == "inspect-deb":
        inspect_debian(args.root, args.package)
    else:
        collect(args.root, args.bundle_dir, args.output, args.platform)


if __name__ == "__main__":
    main()
