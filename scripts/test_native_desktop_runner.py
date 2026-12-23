"""Portable launch-selection and evidence regressions for the native desktop runner."""
from contextlib import contextmanager, redirect_stderr
import importlib
import io
import json
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import Mock, patch

runner = importlib.import_module("test-native-desktop-playback")


class NativeDesktopRunnerTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.host = self.executable(self.root / "host/desktop-app")
        self.viewer = self.executable(self.root / "viewer/desktop-app")

    def executable(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"controlled executable bytes")
        path.chmod(0o755)
        return path

    def arguments(self, *extra):
        with patch.object(runner.sys, "platform", "darwin"):
            return runner.arguments(["--binary", str(self.host), "--output",
                                     str(self.root / "results"), *extra])

    def test_default_preserves_the_same_executable_for_both_roles(self):
        args = self.arguments()
        self.assertFalse(args.launch_services)
        self.assertEqual((args.binary, args.viewer_binary), (self.host, self.host))

    def test_explicit_viewer_does_not_change_host(self):
        args = self.arguments("--viewer-binary", str(self.viewer))
        self.assertEqual((args.binary, args.viewer_binary), (self.host, self.viewer))

    def test_invalid_viewer_is_rejected_before_starting_processes(self):
        for path in (self.root / "missing", self.root / "viewer", self.viewer):
            if path == self.viewer:
                path.chmod(0o644)
            with self.subTest(path=path), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as error:
                self.arguments("--viewer-binary", str(path))
            self.assertEqual(error.exception.code, 2)

    def test_identity_distinguishes_same_bytes_in_different_launch_contexts(self):
        bundle = self.root / "QA Client.app"
        bundled = self.executable(bundle / "Contents/MacOS/desktop-app")
        (bundle / "Contents/Info.plist").write_bytes(
            plistlib.dumps({"CFBundleIdentifier": "dev.videop2p.qa.test"}))
        standalone = runner.binary_identity(self.host)
        identified = runner.binary_identity(bundled)
        self.assertEqual(standalone["sha256"], identified["sha256"])
        self.assertNotEqual(standalone["path"], identified["path"])
        self.assertIsNone(standalone["bundle"])
        self.assertEqual(identified["bundle"], {
            "path": str(bundle), "identifier": "dev.videop2p.qa.test"})

    def qa_binary(self, executable="desktop-app"):
        bundle = self.root / "QA Client.app"
        binary = self.executable(bundle / "Contents/MacOS/desktop-app")
        (bundle / "Contents/Info.plist").write_bytes(
            plistlib.dumps({"CFBundleExecutable": executable, "CFBundleIdentifier": "dev.qa"}))
        return binary

    def test_launch_services_requires_both_bundle_entry_points(self):
        wrong = self.qa_binary("unrelated")
        for binary in (self.host, wrong):
            with self.subTest(binary=binary), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.arguments("--binary", str(binary), "--launch-services")
        bundled = self.qa_binary()
        with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.arguments("--binary", str(bundled), "--viewer-binary", str(self.viewer),
                           "--launch-services")
        args = self.arguments("--binary", str(bundled), "--launch-services")
        self.assertEqual(args.launch_services, "both")
        self.assertEqual((args.binary, args.viewer_binary), (bundled, bundled))
        mixed = self.arguments("--viewer-binary", str(bundled), "--launch-services", "viewer")
        self.assertEqual(mixed.launch_services, "viewer")
        self.assertEqual((mixed.binary, mixed.viewer_binary), (self.host, bundled))

    def test_launch_services_records_client_identity_and_separates_logs(self):
        binary = self.qa_binary()
        log = self.root / "host.log"
        supervisor = Mock(pid=321)
        supervisor.poll.return_value = 0

        @contextmanager
        def launch(command, output, env):
            self.assertEqual(command[:2], ["launcher", str(self.root / "QA Client.app")])
            self.assertEqual(output, log)
            self.assertEqual(env["VIDEO_P2P_GUI_QA_NEGOTIATION_FILE"],
                             str(self.root / "host.negotiation.log"))
            Path(command[2]).write_text("456")
            yield supervisor
            self.assertFalse(Path(command[3]).exists())

        with patch.object(runner, "process", launch), runner.client(
                binary, log, {"VIDEO_P2P_GUI_QA_NEGOTIATION_LOG": "1"}, "launcher") as (child, info):
            self.assertIs(child, supervisor)
            self.assertEqual(info, {"pid": 456, "binary": str(binary), "supervisor_pid": 321})

    def test_launch_services_cancels_only_its_client_on_failure(self):
        binary = self.qa_binary()
        supervisor = Mock(pid=321)
        supervisor.poll.return_value = None
        (self.root / "viewer.pid").write_text("456")
        with patch.object(runner, "process") as launch:
            launch.return_value.__enter__.return_value = supervisor
            with self.assertRaisesRegex(RuntimeError, "viewer timeout"):
                with runner.client(binary, self.root / "viewer.log", {}, "launcher"):
                    raise RuntimeError("viewer timeout")
        self.assertTrue((self.root / "viewer.cancel").exists())
        self.assertFalse((self.root / "host.cancel").exists())
        supervisor.wait.assert_called_once_with(timeout=8)

    def test_launch_services_bounds_missing_pid_and_rejects_supervisor_pid(self):
        binary = self.qa_binary()
        supervisor = Mock(pid=321)
        supervisor.poll.return_value = None
        with patch.object(runner, "process") as launch, \
                patch.object(runner.time, "monotonic", side_effect=[0, 15, 16]):
            launch.return_value.__enter__.return_value = supervisor
            with self.assertRaisesRegex(RuntimeError, "did not report"):
                with runner.client(binary, self.root / "host.log", {}, "launcher"):
                    self.fail("startup succeeded without an identity")
            self.assertTrue((self.root / "host.cancel").exists())
            (self.root / "viewer.pid").write_text("321")
            with self.assertRaisesRegex(RuntimeError, "invalid LaunchServices"):
                with runner.client(binary, self.root / "viewer.log", {}, "launcher"):
                    self.fail("accepted supervisor PID as client")

    def test_clean_supervisor_exit_cannot_replace_client_reports(self):
        @contextmanager
        def launch(binary, log, env, launcher):
            self.assertEqual(launcher, "launcher")
            supervisor = Mock()
            supervisor.wait.return_value = 0
            yield supervisor, {"pid": 456 if binary == self.viewer else 123}

        with patch.object(runner.fixtures, "Fixture", return_value=Mock(window="macos-window-42")), \
                patch.object(runner, "client", launch), patch.object(runner, "await_host"), \
                patch.object(runner, "await_negotiation_evidence"):
            result = runner.run_case(self.host, self.root / "probe", {"Tone": "fixture"},
                                     "tone", "127.0.0.1:7000", self.root, True,
                                     viewer_binary=self.viewer, host_launcher="launcher",
                                     viewer_launcher="launcher")
        self.assertEqual(result["host_supervisor_exit"], 0)
        self.assertEqual(result["viewer_supervisor_exit"], 0)
        self.assertNotIn("host_exit", result)
        self.assertNotIn("viewer_exit", result)
        self.assertFalse(result["success"])

    def run_case(self, viewer=None, startup_error=None, viewer_error=None, evidence_error=None, hidden_viewer=False):
        launched = []
        exited = []

        @contextmanager
        def process(command, log, env):
            launched.append((command, env["VIDEO_P2P_GUI_QA_SCENARIO"]))
            child = Mock(pid=100 + len(launched))
            child.wait.return_value = 0
            if env["VIDEO_P2P_GUI_QA_SCENARIO"] == "native-viewer":
                child.wait.side_effect = viewer_error
            try:
                yield child
            finally:
                exited.append(child.pid)

        fixture = Mock(window="macos-window-42")
        def collect_evidence(child, directory):
            self.assertFalse((directory / "host.stop").exists())
            self.assertNotIn(child.pid, exited)
            if evidence_error:
                raise evidence_error

        with patch.object(runner.fixtures, "Fixture", return_value=fixture), \
                patch.object(runner, "process", process), \
                patch.object(runner, "await_host", side_effect=startup_error), \
                patch.object(runner, "await_negotiation_evidence", side_effect=collect_evidence) as collect, \
                patch.object(runner, "report", return_value={"complete": True, "success": True}):
            try:
                result = runner.run_case(self.host, self.root / "probe", {"Tone": "fixture"},
                                         "tone", "127.0.0.1:7000", self.root, True,
                                         viewer_binary=viewer, hidden_viewer=hidden_viewer)
                self.assertTrue(result["success"])
            finally:
                fixture.close.assert_called_once()
                self.assertEqual(len(exited), len(launched))
                self.assertEqual(collect.call_count, int(startup_error is None))
        return launched

    def test_selected_binaries_are_launched_and_pids_are_retained(self):
        launched = self.run_case(self.viewer)
        self.assertEqual(launched, [([str(self.host)], "native-host"),
                                    ([str(self.viewer)], "native-viewer")])
        processes = json.loads((self.root / "audio-on/processes.json").read_text())
        self.assertEqual(processes, {"host": {"pid": 101, "binary": str(self.host)},
                                     "viewer": {"pid": 102, "binary": str(self.viewer)}})
        self.assertTrue((self.root / "audio-on/host.stop").exists())

    def test_process_cpu_uses_client_pids_and_parses_minutes_and_fractional_seconds(self):
        processes = {"host": {"pid": 42, "supervisor_pid": 11},
                     "viewer": {"pid": 53, "supervisor_pid": 12}}
        with patch.object(runner.subprocess, "check_output", return_value=" 53  0:05.25\n 42  1:04.12\n") as ps:
            self.assertEqual(runner.process_cpu_seconds(processes), {"host": 64.12, "viewer": 5.25})
            self.assertEqual(ps.call_args.args[0], ["ps", "-p", "42,53", "-o", "pid=,time="])
        for output in ("42 0:00.00", "42 0:99.00\n53 0:05.00", "42 0:00.00\n12 0:01.00"):
            with self.subTest(output=output), patch.object(runner.subprocess, "check_output", return_value=output), \
                    self.assertRaises((ValueError, RuntimeError)):
                runner.process_cpu_seconds(processes)

    def test_playback_summary_preserves_signed_skew_zero_and_missing_samples(self):
        samples = [{"videoMs": 12, "skewMs": value, "uncertaintyMs": None}
                   for value in (0, None, -4, 8, -9)]
        summary = runner.playback_summary(samples)
        self.assertEqual(summary["observations"], 5)
        self.assertEqual(summary["skewMs"], {"count": 4, "min": -9, "median": -2, "max": 8})
        self.assertIsNone(summary["uncertaintyMs"])

    def test_cpu_averages_use_real_elapsed_time_and_allow_more_than_one_core(self):
        self.assertTrue(self.arguments("--measure-playback").measure_playback)
        for marker in ("measurement-ready", "measurement-end"):
            (self.root / marker).touch()
        readings = [{"host": 5, "viewer": 4}, {"host": 23, "viewer": 7}]
        with patch.object(runner, "process_cpu_seconds", side_effect=readings), \
                patch.object(runner.time, "monotonic", side_effect=[0, 1, 2, 13]):
            runner.measure_cpu(self.root, {}, Mock(), Mock())
        record = json.loads((self.root / "cpu.json").read_text())
        self.assertEqual(record["cpu_percent_of_one_core"], {"host": 150, "viewer": 25})
        self.assertEqual(record["elapsed_seconds"], 12)
        self.assertTrue((self.root / "measurement-saved").exists())

    def test_cpu_measurement_rejects_early_exit_short_interval_or_counter_reset(self):
        with self.assertRaisesRegex(RuntimeError, "measurement-ready"):
            runner.measure_cpu(self.root, {}, Mock(), Mock())
        for marker in ("measurement-ready", "measurement-end"):
            (self.root / marker).touch()
        for elapsed, end in [(9.9, 3), (10, 0)]:
            readings = [{"host": 1, "viewer": 2}, {"host": end, "viewer": 3}]
            with patch.object(runner, "process_cpu_seconds", side_effect=readings), \
                    patch.object(runner.time, "monotonic", side_effect=[0, 0, 0, elapsed]), \
                    self.assertRaisesRegex(RuntimeError, "Incomplete CPU"):
                runner.measure_cpu(self.root, {}, Mock(), Mock())
        self.assertFalse((self.root / "cpu.json").exists())
        self.assertFalse((self.root / "measurement-saved").exists())

    def test_routing_requires_both_clients_to_complete_the_sequence(self):
        def evidence(*routes):
            return {"results": [{"details": {"route": route}} for route in routes]}

        complete = evidence("silent", "off", "follow", "tone")
        self.assertTrue(runner.routing_complete({"host": complete, "viewer": complete}))
        for role in ("host", "viewer"):
            for partial in (evidence(), evidence("silent", "off", "tone"),
                            evidence("off", "silent", "follow", "tone")):
                reports = {"host": complete, "viewer": complete}
                reports[role] = partial
                self.assertFalse(runner.routing_complete(reports))

    def test_audio_routing_requires_its_own_run(self):
        self.assertTrue(self.arguments("--audio-routing").audio_routing)
        for option in ("--source-lifecycle", "--measure-playback", "--hidden-viewer", "--video-presets"):
            with self.subTest(option=option), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.arguments("--audio-routing", option)

    def test_video_presets_require_their_own_fixture_lifecycle(self):
        self.assertTrue(self.arguments("--video-presets").video_presets)
        for option in ("--source-lifecycle", "--measure-playback", "--hidden-viewer"):
            with self.subTest(option=option), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.arguments("--video-presets", option)

    def test_hidden_start_pairs_host_and_viewer_visibility_checks(self):
        args = self.arguments("--hidden-viewer")
        self.assertEqual(self.run_case(hidden_viewer=args.hidden_viewer),
                         [([str(self.host)], "native-host-visibility"),
                          ([str(self.host)], "native-viewer-visibility")])

    def test_default_run_still_launches_the_same_binary_twice(self):
        self.assertEqual([command for command, _ in self.run_case()],
                         [[str(self.host)], [str(self.host)]])

    def test_startup_failure_retains_host_identity_and_cleans_up(self):
        with self.assertRaisesRegex(RuntimeError, "controlled startup failure"):
            self.run_case(self.viewer, RuntimeError("controlled startup failure"))
        processes = json.loads((self.root / "audio-on/processes.json").read_text())
        self.assertEqual(processes, {"host": {"pid": 101, "binary": str(self.host)}})
        self.assertTrue((self.root / "audio-on/host.stop").exists())

    def test_viewer_failure_collects_host_evidence_before_stop_and_cleanup(self):
        with self.assertRaisesRegex(RuntimeError, "controlled viewer failure"):
            self.run_case(viewer_error=RuntimeError("controlled viewer failure"))
        self.assertTrue((self.root / "audio-on/host.stop").exists())

    def test_evidence_failure_still_stops_host_and_cleans_up(self):
        with self.assertRaisesRegex(OSError, "controlled evidence failure"):
            self.run_case(evidence_error=OSError("controlled evidence failure"))
        self.assertTrue((self.root / "audio-on/host.stop").exists())

    def wait_for_evidence(self, reports, running=True, timeout=15):
        child = Mock()
        child.poll.return_value = None if running else 1
        now = [0.0]
        def advance(seconds):
            now[0] += seconds
        with patch.object(runner, "report", side_effect=reports), \
                patch.object(runner.time, "monotonic", side_effect=lambda: now[0]), \
                patch.object(runner.time, "sleep", side_effect=advance):
            runner.await_negotiation_evidence(child, self.root, timeout)
        return json.loads((self.root / "negotiation-wait.json").read_text())

    def test_delayed_host_failure_is_saved_after_viewer_exit(self):
        result = self.wait_for_evidence([{}, {}, {"results": [{
            "name": "Native publication runs without host diagnostic polling", "result": "FAIL"}]}])
        self.assertEqual(result["outcome"], "host-result")
        self.assertAlmostEqual(result["elapsed_seconds"], 0.2)

    def test_connected_host_does_not_delay_teardown(self):
        result = self.wait_for_evidence([{"negotiationHost": {"snapshot": {
            "transport_state": "connected"}}}])
        self.assertEqual(result["outcome"], "host-result")
        self.assertEqual(result["elapsed_seconds"], 0)

    def test_exited_host_does_not_delay_teardown(self):
        result = self.wait_for_evidence([{}], running=False)
        self.assertEqual(result["outcome"], "host-exited")
        self.assertEqual(result["elapsed_seconds"], 0)

    def test_unresponsive_host_has_bounded_evidence_wait(self):
        result = self.wait_for_evidence([{}] * 5, timeout=0.3)
        self.assertEqual(result["outcome"], "timeout")
        self.assertAlmostEqual(result["elapsed_seconds"], 0.3)


if __name__ == "__main__":
    unittest.main()
