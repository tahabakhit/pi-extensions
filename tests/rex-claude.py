"""Opt-in Linux test. Never run Claude against the user's network or home."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import runpy
import socket
import tempfile
import threading
import uuid

ROOT = Path(__file__).resolve().parents[1]
isolated = runpy.run_path(str(ROOT / "tests/rex-sandbox.py"))["isolated"]
LIVE = runpy.run_path(str(ROOT / "tests/rex-live.py"))


class Fixture(BaseHTTPRequestHandler):
    command = "/rex review adversarial --staged"
    title = "Claude Code"

    @staticmethod
    def expected(server):
        return "delivered" if server.trusted else "blocked"

    @staticmethod
    def verify(server, payload, job):
        assert job["harness"] == "claude"
        assert "fixture change" in payload and "working change" not in payload
        assert all(r["model"] == "claude-opus-5-6" and not r.get("tools") for r in server.requests)

    @staticmethod
    def configure(env, home, server):
        assert {name for _, name in socket.if_nameindex()} == {"lo"}
        env.update(CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1", DISABLE_AUTOUPDATER="1",
                   ANTHROPIC_BASE_URL=f"http://127.0.0.1:{server.server_port}", ANTHROPIC_AUTH_TOKEN="offline-fixture")
        (home / ".claude").mkdir()
        (home / ".claude/CLAUDE.md").write_text("excluded-canary")
        projects = {str(home / ".pi/agent/rex-reviews"): {"hasTrustDialogAccepted": True}} if server.trusted else {}
        (home / ".claude.json").write_text(json.dumps({"hasCompletedOnboarding": True, "theme": "dark", "projects": projects}))

    def log_message(self, *args):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(data)
        text = LIVE["FIXTURE"]["ANSWER"] if "fixture change" in json.dumps(data) else "mock title"
        msg = {"id": "msg_" + uuid.uuid4().hex, "model": data["model"], "role": "assistant",
               "type": "message", "content": [], "stop_reason": None, "stop_sequence": None,
               "usage": {"input_tokens": 40, "output_tokens": 1}}
        events = [
            ("message_start", {"message": msg}),
            ("content_block_start", {"index": 0, "content_block": {"type": "thinking", "thinking": ""}}),
            ("content_block_delta", {"index": 0, "delta": {"type": "thinking_delta", "thinking": "thinking-canary"}}),
            ("content_block_stop", {"index": 0}),
            ("content_block_start", {"index": 1, "content_block": {"type": "text", "text": ""}}),
            ("content_block_delta", {"index": 1, "delta": {"type": "text_delta", "text": text}}),
            ("content_block_stop", {"index": 1}),
            ("message_delta", {"delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 5}}),
            ("message_stop", {}),
        ]
        reply = "".join("event: " + kind + "\ndata: " + json.dumps({"type": kind, **evt}) + "\n\n"
                        for kind, evt in events).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)


if __name__ == "__main__" and isolated(__file__, "claude", LIVE["PI"]):
    for trusted in (False, True):
        with HTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as directory:
            server.requests = []
            server.trusted = trusted
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                LIVE["run"](Path(directory).resolve(), server, Fixture)
            finally:
                server.shutdown()
