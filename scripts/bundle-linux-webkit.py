"""Add the private WebRTC engine to a Tauri deb, preserving system WebKit."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

PREFIX = "/usr/lib/video-p2p/webkit"
VERSION = "2.54.3"
SOURCE_SHA = "2779c1b46f88762e8400650271ba14452dc4e30b37059981552d8b562b7d0862"
REQUIRED = (
    "lib/libwebkit2gtk-4.1.so.0", "lib/libjavascriptcoregtk-4.1.so.0",
    "lib/webkit2gtk-4.1/injected-bundle/libwebkit2gtkinjectedbundle.so",
    "libexec/webkit2gtk-4.1/WebKitWebProcess",
    "libexec/webkit2gtk-4.1/WebKitNetworkProcess",
    "libexec/webkit2gtk-4.1/WebKitGPUProcess",
)
LAUNCHER = '''#!/bin/sh
set -eu
# Release WebKit also requires its compiled helper directory at the installed prefix.
base="$(CDPATH= cd -- "$(dirname -- "$0")/../lib/video-p2p" && pwd)"
export LD_LIBRARY_PATH="$base/webkit/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export WEBKIT_EXEC_PATH="$base/webkit/libexec/webkit2gtk-4.1"
export WEBKIT_INJECTED_BUNDLE_PATH="$base/webkit/lib/webkit2gtk-4.1/injected-bundle"
exec "$base/desktop-app" "$@"
'''


def validate_runtime(runtime, source):
    expected = dict(version=VERSION, source_sha256=SOURCE_SHA, webrtc=True, gtk=3, prefix=PREFIX)
    if json.loads((runtime / "video-p2p-runtime.json").read_text()) != expected:
        raise ValueError("Unrecognized WebKit build provenance")
    with source.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != SOURCE_SHA:
            raise ValueError("WebKit source archive checksum mismatch")
    for name in REQUIRED:
        path = runtime / name
        if not path.is_file() or not path.resolve().is_relative_to(runtime.resolve()):
            raise ValueError(f"Missing or external runtime file: {name}")


def bundle(package, runtime, source):
    validate_runtime(runtime, source)
    with tempfile.TemporaryDirectory(prefix="video-p2p-deb-") as temporary:
        work = Path(temporary)
        tree = work / "package"
        subprocess.run(["dpkg-deb", "--raw-extract", str(package), str(tree)], check=True)
        private = tree / "usr/lib/video-p2p"
        private.mkdir(parents=True, exist_ok=False)
        shutil.move(tree / "usr/bin/desktop-app", private / "desktop-app")
        engine = private / "webkit"
        for directory in ("lib", "libexec"):
            shutil.copytree(runtime / directory, engine / directory, symlinks=True)
        shutil.copyfile(runtime / "video-p2p-runtime.json", engine / "video-p2p-runtime.json")
        # Ship the exact corresponding source, including all upstream license notices.
        documentation = tree / "usr/share/doc/video-p2p/webkit"
        documentation.mkdir(parents=True)
        shutil.copyfile(source, documentation / f"webkitgtk-{VERSION}.tar.xz")
        shutil.copyfile(Path(__file__).with_name("build-linux-webkit.sh"), documentation / "build-linux-webkit.sh")
        launcher = tree / "usr/bin/desktop-app"
        launcher.write_text(LAUNCHER)
        launcher.chmod(0o755)
        # Derive dependencies for every shipped ELF, including libraries loaded by the wrapper.
        debian = work / "debian"
        debian.mkdir()
        (debian / "control").write_text("Source: video-p2p\nSection: video\nPriority: optional\nMaintainer: e-trp\n\nPackage: video-p2p\nArchitecture: any\nDescription: VideoP2P\n")
        (debian / "shlibs.local").write_text("libwebkit2gtk-4.1 0 video-p2p\nlibjavascriptcoregtk-4.1 0 video-p2p\n")
        elf_files = []
        for path in sorted(private.rglob("*")):
            if path.is_file() and not path.is_symlink():
                with path.open("rb") as stream:
                    if stream.read(4) == b"\x7fELF":
                        elf_files.append(path)
        command = ["dpkg-shlibdeps", "-O", "-xvideo-p2p", f"-l{engine / 'lib'}"]
        command += [f"-e{path}" for path in elf_files]
        dependencies = subprocess.check_output(command, cwd=work, text=True).strip()
        if not dependencies.startswith("shlibs:Depends="):
            raise ValueError("No ELF runtime dependency result")
        control = tree / "DEBIAN/control"
        lines = control.read_text().splitlines()
        for index, line in enumerate(lines):
            if line.startswith("Version: "):
                # Debian sorts a tilde before the corresponding final release.
                lines[index] = line.replace("-alpha.", "~alpha.").replace("-beta.", "~beta.")
            elif line.startswith("Depends:"):
                entries = line.removeprefix("Depends:").strip().split(", ")
                entries += dependencies.removeprefix("shlibs:Depends=").split(", ")
                entries += ["bubblewrap", "xdg-dbus-proxy"]
                lines[index] = "Depends: " + ", ".join(dict.fromkeys(entries))
            elif line.startswith("Installed-Size:"):
                size = sum(path.stat().st_size for path in tree.rglob("*") if path.is_file() and not path.is_symlink())
                lines[index] = f"Installed-Size: {(size + 1023) // 1024}"
        control.write_text("\n".join(lines) + "\n")
        # Tauri may include integrity data for the original executable.
        md5sums = tree / "DEBIAN/md5sums"
        entries = []
        for path in sorted(tree.rglob("*")):
            if path.is_file() and not path.is_symlink() and "DEBIAN" not in path.relative_to(tree).parts:
                with path.open("rb") as stream:
                    entries.append(f"{hashlib.file_digest(stream, 'md5').hexdigest()}  {path.relative_to(tree)}\n")
        md5sums.write_text("".join(entries))
        output = work / "bundled.deb"
        subprocess.run(["dpkg-deb", "--build", "--root-owner-group", str(tree), str(output)], check=True)
        shutil.copyfile(output, package)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path)
    parser.add_argument("runtime", type=Path)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    bundle(args.package.resolve(), args.runtime.resolve(), args.source.resolve())
