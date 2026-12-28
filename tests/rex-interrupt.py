"""Stall a synthetic request and test /rex stop in isolated interactive reviewers."""
from http.server import ThreadingHTTPServer
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile
import threading

HERE = Path(__file__).resolve().parent
isolated = runpy.run_path(str(HERE / "rex-sandbox.py"))["isolated"]
LIVE = runpy.run_path(str(HERE / "rex-live.py"))
until = LIVE["until"]


def trial(binary):
    adapter = runpy.run_path(str(HERE / ("rex-" + binary + ".py")))["Fixture"]
    started = threading.Event()
    disconnected = threading.Event()

    class Stalled(adapter):
        def do_POST(self):
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            # Claude may make a separate title request. Its socket is not
            # evidence that the request carrying the review was cancelled.
            if b"fixture change" not in raw:
                self.rfile = io.BytesIO(raw)
                return super().do_POST()
            self.server.requests.append(json.loads(raw))
            started.set()
            LIVE["stall"](self.connection, disconnected)

    def interrupt(rex, target, screen, confirm, records, history, blocks):
        running = until(records, lambda rs: rs and rs[-1]["data"]["state"] == "running")[-1]["data"]
        assert started.wait(5) and running["harness"] == binary
        worker = [*target[:-1], running["block"]]
        short = running["id"][:8]

        def status():
            return json.loads(rex("block", "call", *worker, "program_status"))["records"]

        assert status()[0]["state"] == "working" and not disconnected.is_set()
        rex("send", *target, "--submit", "/rex stop " + short)
        until(screen, lambda s: "Interrupt review " + short in s and ("twice" if binary == "opencode" else "once") in s)
        rex("send-key", *target, "escape")
        until(screen, lambda s: "Interrupt cancelled" in s)
        assert status()[0]["state"] == "working" and not disconnected.is_set()
        rex("send", *target, "--submit", "/rex stop " + short)
        confirm("Interrupt review " + short)
        assert disconnected.wait(5), screen()[-500:]
        final, = until(status, lambda rs: len(rs) == 1 and rs[0]["state"] == "idle")
        assert final["owner"]["pid"] == running["pid"]
        assert records()[-1]["data"]["state"] == "interrupt requested"
        rex("send", *target, "--submit", "/rex finish " + short)
        until(screen, lambda s: "No monitored review" in s)
        assert {b["block_id"] for b in blocks()} == {target[-1], running["block"]}
        assert "pi-rex:answer:v1" not in history.read_text()
        assert sum("fixture change" in json.dumps(req) for req in server.requests) == 1
        payload = json.dumps(server.requests)
        assert "excluded-canary" not in payload and "parent-only-marker" not in payload
        adapter.verify(server, payload, running)
        if binary == "opencode":
            assert not server.marker.exists()
        print("PASS:", binary, "request disconnected, same idle worker, no receipt or closure")

    with ThreadingHTTPServer(("127.0.0.1", 0), Stalled) as server, tempfile.TemporaryDirectory() as directory:
        server.trusted = True
        server.reason = "stop"
        server.requests = []
        server.interrupt = interrupt
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            LIVE["run"](Path(directory).resolve(), server, adapter)
        finally:
            server.shutdown()


if __name__ == "__main__":
    binaries = ("claude", "hax", "opencode")
    if sys.argv[1:] == ["--inside"]:
        binaries = [name for name in binaries if (Path("/opt/bin") / name).is_file()]
    elif sys.argv[1:]:
        if not set(sys.argv[1:]).issubset(binaries):
            raise SystemExit("Expected claude, hax or opencode")
        binaries = sys.argv[1:]
    for binary in binaries:
        if isolated(__file__, binary, LIVE["PI"]):
            trial(binary)
