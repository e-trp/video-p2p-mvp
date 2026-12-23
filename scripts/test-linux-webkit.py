"""Require usable H.264/Opus WebRTC negotiation in the packaged WebKit runtime."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


def probe(runtime):
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import Gtk, WebKit2, GLib
    result = {"success": False}
    settings = WebKit2.Settings()
    # GI loads native libraries lazily; inspect mappings after the first native call.
    mappings = Path("/proc/self/maps").read_text()
    for library in ("libwebkit2gtk-4.1.so.0", "libjavascriptcoregtk-4.1.so.0"):
        if str((runtime / "lib" / library).resolve()) not in mappings:
            raise RuntimeError(f"The packaged {library} was not loaded")
    settings.set_property("enable-webrtc", True)
    settings.set_property("enable-media-stream", True)
    manager = WebKit2.UserContentManager()
    manager.register_script_message_handler("result")
    view = WebKit2.WebView(settings=settings, user_content_manager=manager)
    window = Gtk.Window(title="VideoP2P packaged WebRTC check")
    window.add(view)

    def received(_manager, value):
        result.update(json.loads(value.get_js_value().to_string()))
        Gtk.main_quit()

    def loaded(webview, event):
        if event != WebKit2.LoadEvent.FINISHED:
            return
        webview.evaluate_javascript('''(async () => {
          let peer;
          try {
            peer = new RTCPeerConnection({iceServers: []});
            peer.addTransceiver("video", {direction: "recvonly"});
            peer.addTransceiver("audio", {direction: "recvonly"});
            const offer = await peer.createOffer();
            const h264 = /a=rtpmap:[0-9]+ H264\\/90000/i.test(offer.sdp);
            const opus = /a=rtpmap:[0-9]+ opus\\/48000/i.test(offer.sdp);
            window.webkit.messageHandlers.result.postMessage(JSON.stringify({success: h264 && opus, h264, opus}));
          } catch(error) {
            window.webkit.messageHandlers.result.postMessage(JSON.stringify({success: false, error: String(error)}));
          } finally { peer?.close(); }
        })()''', -1, None, None, None, None, None)

    manager.connect("script-message-received::result", received)
    view.connect("load-changed", loaded)
    view.load_html("<title>VideoP2P runtime verification</title>", "http://localhost/")
    window.show_all()
    GLib.timeout_add_seconds(30, lambda: (Gtk.main_quit(), False)[1])
    Gtk.main()
    if result["success"]:
        helpers = runtime / "libexec/webkit2gtk-4.1"
        missing = {helpers / name for name in ("WebKitNetworkProcess", "WebKitWebProcess")}
        for executable in Path("/proc").glob("[0-9]*/exe"):
            try:
                missing.discard(executable.readlink())
            except (FileNotFoundError, PermissionError):
                continue
        if missing:
            raise RuntimeError(f"Missing running packaged WebKit helpers: {missing}")
    window.destroy()
    result["webkit_version"] = ".".join(str(fn()) for fn in
        (WebKit2.get_major_version, WebKit2.get_minor_version, WebKit2.get_micro_version))
    print(json.dumps(result), flush=True)
    return 0 if result["success"] else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path, nargs="?")
    parser.add_argument("--child", action="store_true")
    args = parser.parse_args()
    if args.runtime is None:
        parser.error("runtime directory is required")
    runtime = args.runtime.resolve()
    for file in ("lib/libwebkit2gtk-4.1.so.0", "lib/libjavascriptcoregtk-4.1.so.0",
                 "libexec/webkit2gtk-4.1/WebKitWebProcess"):
        if not (runtime / file).is_file():
            parser.error(f"Missing packaged runtime file: {file}")
    if args.child:
        sys.exit(probe(runtime))
    env = dict(os.environ, LD_LIBRARY_PATH=str(runtime / "lib"),
               WEBKIT_EXEC_PATH=str(runtime / "libexec/webkit2gtk-4.1"),
               WEBKIT_INJECTED_BUNDLE_PATH=str(runtime / "lib/webkit2gtk-4.1/injected-bundle"))
    sys.exit(subprocess.run([sys.executable, "-I", __file__, str(runtime), "--child"], env=env, timeout=45).returncode)
