"""Check real Tauri startup, IPC and window restoration in an isolated X11 session."""
import argparse
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import time


def stop(child):
    """Reap only the process group created by this runner, including WebKit helpers."""
    try:
        os.killpg(child.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(child.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    child.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--binary', type=Path,
                        default=Path('apps/desktop/src-tauri/target/debug/desktop-app'))
    args = parser.parse_args()
    if sys.platform != 'linux' or not os.environ.get('DISPLAY'):
        parser.error('requires Linux with Xvfb/X11 and a D-Bus session')
    binary = args.binary.resolve()
    if not binary.is_file() or not os.access(binary, os.X_OK):
        parser.error('desktop executable is missing or not executable')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    report = output / 'window-visibility.json'
    env = dict(os.environ, VIDEO_P2P_MVP_CONFIG_DIR=str(output / 'config'),
               VIDEO_P2P_GUI_QA_REPORT=str(report),
               VIDEO_P2P_GUI_QA_SCENARIO='window-visibility',
               VIDEO_P2P_GUI_QA_SIGNALING='127.0.0.1:7000',
               GDK_BACKEND='x11', LIBGL_ALWAYS_SOFTWARE='1',
               WEBKIT_DISABLE_DMABUF_RENDERER='1')
    children = []
    try:
        with (output / 'window-manager.log').open('w') as wm_log, \
                (output / 'desktop.log').open('w') as app_log:
            wm = subprocess.Popen(['openbox'], stdout=wm_log, stderr=subprocess.STDOUT,
                                  start_new_session=True)
            children.append(wm)
            deadline = time.monotonic() + 10
            while subprocess.run(['wmctrl', '-m'], stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, timeout=3).returncode:
                if wm.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError('X11 window manager did not become ready')
                time.sleep(0.1)
            child = subprocess.Popen([str(binary)], env=env, stdout=app_log,
                                     stderr=subprocess.STDOUT, start_new_session=True)
            children.append(child)
            code = child.wait(timeout=90)
        data = json.loads(report.read_text())
        checks = data.get('results', [])
        success = code == 0 and data.get('complete') and data.get('success') \
            and len(checks) == 3 and all(check.get('result') == 'PASS' for check in checks)
        for check in checks:
            print(check.get('result'), check.get('name'), flush=True)
        if not success:
            raise RuntimeError(f'desktop smoke failed (exit={code}); inspect {report}')
        return 0
    finally:
        for child in reversed(children):
            stop(child)


if __name__ == '__main__':
    raise SystemExit(main())
