"""Start the candidate server image on an ephemeral loopback port and relay one signal."""
import socket
import subprocess
import sys
import time


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=30).strip()


def join(port, role, udp_port):
    client = socket.create_connection(("127.0.0.1", port), timeout=5)
    client.sendall(f"JOIN image-check {role} {udp_port}\n".encode())
    return client


def expect(stream, prefix):
    line = stream.readline()
    if not line.startswith(prefix):
        raise RuntimeError(f"Expected {prefix!r}, received {line!r}")


def check(image):
    container = docker("run", "-d", "--read-only", "--cap-drop=ALL",
                       "-p", "127.0.0.1::7000", image)
    try:
        port = int(docker("port", container, "7000/tcp").rsplit(":", 1)[1])
        deadline = time.monotonic() + 10
        while True:
            try:
                sender = join(port, "sender", 4100)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.1)
        with sender, sender.makefile("rb") as host:
            expect(host, b"WAITING\n")
            with join(port, "receiver", 4200) as viewer, viewer.makefile("rb") as remote:
                expect(remote, b"PEER sender ")
                expect(host, b"PEER receiver ")
                sender.sendall(b"SIG|SDP|offer|v=0\n")
                expect(remote, b"SIG|SDP|offer|v=0\n")
        print("Container smoke test passed: paired host and viewer and relayed SDP")
    finally:
        docker("rm", "-f", container)


if __name__ == "__main__":
    check(sys.argv[1])
