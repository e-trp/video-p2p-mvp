"""Opt-in ScreenCaptureKit source -> real Tauri host/viewer pixels and PCM checks on macOS."""
import argparse
from contextlib import contextmanager
import importlib
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import socket
import statistics
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
fixtures = importlib.import_module("test-native-audio-isolation")
ROOT = Path(__file__).resolve().parent.parent


@contextmanager
def process(command, log, env=None):
    with log.open("w") as stream:
        child = subprocess.Popen(command, cwd=ROOT, env=env, stdout=stream, stderr=stream)
        try:
            yield child
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=5)


def client_bundle(binary):
    bundle = binary.parents[2] if len(binary.parents) >= 3 else None
    if not bundle or bundle.suffix != ".app" or binary.parent != bundle / "Contents/MacOS":
        raise ValueError(f"expected a .app/Contents/MacOS executable: {binary}")
    try:
        metadata = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())
    except (OSError, plistlib.InvalidFileException) as error:
        raise ValueError(f"cannot read bundle metadata for {binary}: {error}") from error
    if not isinstance(metadata, dict) or metadata.get("CFBundleExecutable") != binary.name:
        raise ValueError(f"bundle does not launch {binary}")
    return bundle


@contextmanager
def client(binary, log, env, launcher):
    if launcher is None:
        with process([str(binary)], log, env) as child:
            yield child, {"pid": child.pid, "binary": str(binary)}
        return

    pid_file = log.with_suffix(".pid")
    cancel = log.with_suffix(".cancel")
    if "VIDEO_P2P_GUI_QA_NEGOTIATION_LOG" in env:
        env = dict(env, VIDEO_P2P_GUI_QA_NEGOTIATION_FILE=str(log.with_suffix(".negotiation.log")))
    command = [str(launcher), str(client_bundle(binary)), str(pid_file), str(cancel)]
    with process(command, log, env) as supervisor:
        try:
            deadline = time.monotonic() + 15
            while not pid_file.exists():
                if supervisor.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError(f"LaunchServices did not report a client PID; inspect {log}")
                time.sleep(0.05)
            pid = int(pid_file.read_text())
            if pid <= 1 or pid == supervisor.pid:
                raise RuntimeError(f"invalid LaunchServices client PID: {pid}")
            yield supervisor, {"pid": pid, "binary": str(binary), "supervisor_pid": supervisor.pid}
        finally:
            if supervisor.poll() is None:
                cancel.touch()
                supervisor.wait(timeout=8)


def report(path):
    try:
        return json.loads(path.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def await_host(child, path):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        data = report(path)
        for result in data.get("results", []):
            if result["result"] != "PASS":
                raise RuntimeError("native host check failed; inspect " + str(path))
            if result["name"] == "Native host ready":
                return
        if child.poll() is not None:
            raise RuntimeError("native host exited before capture; inspect " + str(path))
        time.sleep(0.1)
    raise RuntimeError("native host startup timed out; inspect " + str(path))


def binary_identity(binary):
    """Record executable bytes and bundle context without inferring permission."""
    binary = binary.resolve()
    identity = {"path": str(binary), "sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
                "bundle": None}
    for parent in binary.parents:
        plist = parent / "Contents/Info.plist"
        if parent.suffix == ".app" and plist.is_file():
            metadata = plistlib.loads(plist.read_bytes())
            identity["bundle"] = {"path": str(parent),
                                  "identifier": metadata.get("CFBundleIdentifier")}
            break
    return identity


def await_negotiation_evidence(child, directory, timeout=15):
    """Let the host save its own negotiation result before runner teardown."""
    started = time.monotonic()
    while True:
        data = report(directory / "host.json")
        state = data.get("negotiationHost", {}).get("snapshot", {}).get("transport_state")
        checks = data.get("results", [])
        if state == "connected" or any(
                check.get("name") == "Native publication runs without host diagnostic polling"
                for check in checks):
            outcome = "host-result"
        elif data.get("complete") or data.get("fatal") or child.poll() is not None:
            outcome = "host-exited"
        elif time.monotonic() - started >= timeout:
            outcome = "timeout"
        else:
            time.sleep(0.1)
            continue
        (directory / "negotiation-wait.json").write_text(json.dumps({
            "outcome": outcome, "elapsed_seconds": time.monotonic() - started,
            "transport_state": state,
        }, indent=2) + "\n")
        return


def process_cpu_seconds(processes):
    """Read cumulative user + system CPU for the two app PIDs, excluding supervisors."""
    pids = {str(info["pid"]): role for role, info in processes.items()}
    output = subprocess.check_output(
        ["ps", "-p", ",".join(pids), "-o", "pid=,time="],
        text=True, timeout=3, env=dict(os.environ, LC_ALL="C"))
    times = {}
    for line in output.splitlines():
        pid, duration = line.split()
        match = re.fullmatch(r"([0-9]+):([0-5][0-9]\.[0-9]+)", duration)
        if not match or pid not in pids:
            raise ValueError(f"Unexpected macOS process time: {line}")
        times[pids[pid]] = int(match[1]) * 60 + float(match[2])
    if set(times) != {"host", "viewer"}:
        raise RuntimeError("Missing native client CPU time")
    return times


def measure_cpu(directory, processes, host, viewer):
    def wait_for(name, timeout):
        deadline = time.monotonic() + timeout
        while not (directory / name).exists():
            if host.poll() is not None or viewer.poll() is not None or time.monotonic() >= deadline:
                raise RuntimeError(f"Missing playback checkpoint {name}; inspect GUI reports")
            time.sleep(0.05)

    wait_for("measurement-ready", 60)
    before = process_cpu_seconds(processes)
    start = time.monotonic()
    (directory / "measurement-start").touch()
    wait_for("measurement-end", 20)
    after = process_cpu_seconds(processes)
    elapsed = time.monotonic() - start
    if elapsed < 10 or any(after[role] < before[role] for role in before):
        raise RuntimeError("Incomplete CPU interval or counter reset")
    usage = {role: (after[role] - before[role]) * 100 / elapsed for role in before}
    record = {"elapsed_seconds": elapsed, "cpu_percent_of_one_core": usage,
              "cpu_seconds_before": before, "cpu_seconds_after": after}
    (directory / "cpu.json").write_text(json.dumps(record, indent=2) + "\n")
    (directory / "measurement-saved").touch()
    return record


def playback_summary(samples):
    """Summarize sampled diagnostics without substituting zero for missing data."""
    summary = {"observations": len(samples)}
    for field in ("videoMs", "skewMs", "uncertaintyMs"):
        values = [sample[field] for sample in samples if sample[field] is not None]
        summary[field] = {"count": len(values), "min": min(values), "median": statistics.median(values),
                          "max": max(values)} if values else None
    return summary


def routing_complete(reports):
    """Reject clients that ignore the routing mode or omit a transition."""
    for role in ("host", "viewer"):
        routes = [(check.get("details") or {}).get("route")
                  for check in reports[role].get("results", [])]
        if [route for route in routes if route] != ["silent", "off", "follow", "tone"]:
            return False
    return True


def run_case(binary, probe, bundles, tone, signaling, output, audio, lifecycle=False,
             viewer_binary=None, host_launcher=None, viewer_launcher=None, hidden_viewer=False,
             measure_playback=False, video_presets=False, audio_routing=False):
    directory = output / ("source-lifecycle" if lifecycle else "audio-on" if audio else "audio-off")
    if audio_routing:
        directory = output / "audio-routing"
    elif video_presets:
        directory = output / "video-presets"
    directory.mkdir()
    stop = directory / "host.stop"
    fixture = fixtures.Fixture(bundles["Tone"], tone, directory, direct=False)
    alternate = None
    fixture_closed = False
    try:
        fixture.ready(probe)
        env = dict(os.environ, VIDEO_P2P_GUI_QA_SIGNALING=signaling,
                   VIDEO_P2P_GUI_QA_NATIVE_SOURCE=fixture.window,
                   VIDEO_P2P_GUI_QA_PRESETS=str(video_presets).lower(),
                   VIDEO_P2P_GUI_QA_NATIVE_AUDIO=str(audio).lower(),
                   VIDEO_P2P_GUI_QA_STOP_FILE=str(stop))
        env.pop("VIDEO_P2P_GUI_QA_SILENT_APP", None)
        env.pop("VIDEO_P2P_GUI_QA_TONE_APP", None)
        if lifecycle or audio_routing:
            alternate = fixtures.Fixture(bundles["Silent"], tone, directory, direct=False)
            alternate.ready(probe)
            env["VIDEO_P2P_GUI_QA_ALTERNATE_SOURCE"] = alternate.window
            if audio_routing:
                env["VIDEO_P2P_GUI_QA_SILENT_APP"] = alternate.application
                env["VIDEO_P2P_GUI_QA_TONE_APP"] = fixture.application
        else:
            env.pop("VIDEO_P2P_GUI_QA_ALTERNATE_SOURCE", None)
        host_env = dict(env, VIDEO_P2P_MVP_CONFIG_DIR=str(directory / "host-config"),
                        VIDEO_P2P_GUI_QA_REPORT=str(directory / "host.json"),
                        VIDEO_P2P_GUI_QA_SCENARIO="native-host-visibility" if hidden_viewer else "native-host")
        viewer_env = dict(env, VIDEO_P2P_MVP_CONFIG_DIR=str(directory / "viewer-config"),
                          VIDEO_P2P_GUI_QA_REPORT=str(directory / "viewer.json"),
                          VIDEO_P2P_GUI_QA_MEASURE=str(measure_playback).lower(),
                          VIDEO_P2P_GUI_QA_SCENARIO="native-viewer-visibility" if hidden_viewer else "native-viewer")
        processes = {}
        process_record = directory / "processes.json"
        if audio_routing:
            restart_report = directory / "audio-restart.json"
            setup_env = dict(host_env, VIDEO_P2P_GUI_QA_SCENARIO="audio-restart",
                             VIDEO_P2P_GUI_QA_REPORT=str(restart_report))
            with client(binary, directory / "audio-restart.log", setup_env, host_launcher) as (setup, info):
                processes["audio-restart"] = info
                process_record.write_text(json.dumps(processes, indent=2) + "\n")
                code = setup.wait(timeout=30)
            setup_result = report(restart_report)
            if code or not setup_result.get("complete") or not setup_result.get("success"):
                raise RuntimeError("audio restart preparation failed; inspect " + str(restart_report))
        with client(binary, directory / "host.log", host_env, host_launcher) as (host, host_info):
            processes["host"] = host_info
            process_record.write_text(json.dumps(processes, indent=2) + "\n")
            viewer_started = False
            try:
                await_host(host, directory / "host.json")
                with client(viewer_binary or binary, directory / "viewer.log", viewer_env,
                            viewer_launcher) as (viewer, viewer_info):
                    viewer_started = True
                    processes["viewer"] = viewer_info
                    process_record.write_text(json.dumps(processes, indent=2) + "\n")
                    cpu = measure_cpu(directory, processes, host, viewer) if measure_playback else None
                    if lifecycle or audio_routing:
                        # Four routing changes each wait for publication, drain and PCM.
                        # Keep the per-checkpoint deadline in the clients and finish
                        # before the fixtures' 120-second watchdog.
                        deadline = time.monotonic() + (90 if audio_routing else 60)
                        while not (directory / "restored-viewer").exists():
                            if viewer.poll() is not None or host.poll() is not None:
                                raise RuntimeError("client exited before source closure; inspect GUI reports")
                            if time.monotonic() >= deadline:
                                raise RuntimeError("source lifecycle timed out before restored playback")
                            time.sleep(0.1)
                        fixture.close()
                        fixture_closed = True
                        (directory / "source-closed").touch()
                    viewer_code = viewer.wait(timeout=100 if video_presets else 60)
            finally:
                try:
                    if viewer_started:
                        await_negotiation_evidence(host, directory)
                finally:
                    stop.touch()
            host_code = host.wait(timeout=15)
        reports = {role: report(directory / (role + ".json")) for role in ("host", "viewer")}
        success = host_code == viewer_code == 0 and all(
            data.get("complete") and data.get("success") for data in reports.values())
        for role, data in reports.items():
            for check in data.get("results", []):
                print(check["result"], directory.name, role, check["name"], flush=True)
        if audio_routing:
            success = success and routing_complete(reports)
        if video_presets:
            # Older QA clients ignore the mode and can otherwise pass the default scenario.
            observed = [check["details"]["profile"]["id"] for check in reports["viewer"].get("results", [])
                        if "profile" in (check.get("details") or {})]
            success = success and observed == ["standard", "economy", "balanced", "high", "standard"]
        samples = reports["viewer"].get("playbackSamples", [])
        return {"audio": audio, "source": fixture.window, "success": success, "cpu": cpu,
                "playback": playback_summary(samples) if measure_playback else None,
                "host_supervisor_exit" if host_launcher else "host_exit": host_code,
                "viewer_supervisor_exit" if viewer_launcher else "viewer_exit": viewer_code}
    finally:
        try:
            if alternate is not None:
                alternate.close()
        finally:
            if not fixture_closed:
                fixture.close()


def arguments(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path,
                        default=ROOT / "apps/desktop/src-tauri/target/debug/desktop-app",
                        help="host executable; also used for the viewer unless --viewer-binary is set")
    parser.add_argument("--viewer-binary", type=Path,
                        help="separate viewer executable for controlled launch-context comparisons")
    parser.add_argument("--launch-services", choices=("both", "viewer"), nargs="?", const="both",
                        help="start both clients or just the viewer as new macOS app instances")
    parser.add_argument("--probe", type=Path, default=ROOT / "target/debug/examples/capture_probe")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--audio-routing", action="store_true",
                        help="cross the video and audio applications, opt out and close the audio source")
    parser.add_argument("--video-presets", action="store_true",
                        help="switch all four presets on one connection with audio enabled")
    parser.add_argument("--measure-playback", action="store_true",
                        help="sample video delay, A/V skew and client process CPU for ten seconds")
    parser.add_argument("--hidden-viewer", action="store_true",
                        help="hide the viewer before Join and verify recovery on the connected peer")
    parser.add_argument("--source-lifecycle", action="store_true",
                        help="switch between distinct sources, restore the original, then close it")
    args = parser.parse_args(argv)
    if args.audio_routing and (args.video_presets or args.source_lifecycle or args.hidden_viewer or args.measure_playback):
        parser.error("--audio-routing requires a separate run")
    if args.video_presets and (args.source_lifecycle or args.hidden_viewer or args.measure_playback):
        parser.error("--video-presets requires a separate run")
    if sys.platform != "darwin":
        parser.error("requires macOS, a desktop session and Screen Recording permission")
    args.binary = args.binary.resolve()
    args.viewer_binary = (args.viewer_binary or args.binary).resolve()
    for label, binary in (("host", args.binary), ("viewer", args.viewer_binary)):
        if not binary.is_file() or not os.access(binary, os.X_OK):
            parser.error(f"{label} executable is missing or not executable: {binary}")
        if args.launch_services in ("both", label):
            try:
                client_bundle(binary)
            except ValueError as error:
                parser.error(f"{label}: {error}")
    return args


def main():
    args = arguments()
    output = args.output.resolve()
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    results = []
    summary = {"success": False, "hidden_viewer": args.hidden_viewer, "results": results, "binary": str(args.binary.resolve()),
               "os": subprocess.check_output(["sw_vers"], text=True)}
    try:
        summary["clients"] = {}
        for role, binary in (("host", args.binary), ("viewer", args.viewer_binary)):
            launch = "launch-services" if args.launch_services in ("both", role) else "direct"
            summary["clients"][role] = {**binary_identity(binary), "launch": launch}
        summary["binary_sha256"] = summary["clients"]["host"]["sha256"]
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        signaling = "127.0.0.1:" + str(port)
        with process([str(ROOT / "target/debug/signaling-server"), signaling], output / "server.log") as server:
            deadline = time.monotonic() + 5
            while True:
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                        break
                except OSError:
                    if server.poll() is not None or time.monotonic() >= deadline:
                        raise RuntimeError("local signaling did not start")
                    time.sleep(0.05)
            with tempfile.TemporaryDirectory(prefix="video-p2p-native-desktop-") as scratch:
                launcher = None
                if args.launch_services:
                    launcher = Path(scratch) / "launch-qa-client"
                    subprocess.run(["xcrun", "clang", "-fobjc-arc", "-fblocks", "-Wall", "-Wextra",
                                    "-Werror", str(ROOT / "scripts/launch-qa-client.m"),
                                    "-framework", "Cocoa", "-o", str(launcher)], check=True)
                bundles, tone = fixtures.build_fixtures(Path(scratch), output)
                for audio in ((True,) if args.source_lifecycle or args.video_presets or args.audio_routing else (True, False)):
                    results.append(run_case(args.binary.resolve(), args.probe.resolve(), bundles,
                                            tone, signaling, output, audio, args.source_lifecycle,
                                            args.viewer_binary,
                                            host_launcher=launcher if args.launch_services == "both" else None,
                                            viewer_launcher=launcher, hidden_viewer=args.hidden_viewer,
                                            measure_playback=args.measure_playback, video_presets=args.video_presets,
                                            audio_routing=args.audio_routing))
        summary["success"] = all(result["success"] for result in results)
    except Exception as error:
        summary["error"] = str(error)
        raise
    finally:
        (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
        print("Evidence:", output, flush=True)
    return int(not summary["success"])


if __name__ == "__main__":
    raise SystemExit(main())
