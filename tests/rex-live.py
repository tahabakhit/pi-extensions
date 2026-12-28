"""Opt-in integration smoke: disposable local Rex server, interactive Pi and loopback fixture."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import runpy
import shutil
import socket
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = runpy.run_path(str(ROOT / "tests/rex-pty.py"))
PI = FIXTURE["UI"]["PI"].resolve()
REX = shutil.which("rex")


def until(probe, condition, timeout=8):
    deadline = time.monotonic() + timeout
    while True:
        result = probe()
        if condition(result):
            return result
        if time.monotonic() >= deadline:
            raise AssertionError(str(result)[-900:])
        time.sleep(.08)


def stall(connection, disconnected):
    # No response. A real cancellation must close this request, not just
    # return the TUI to idle or tell the parent a key was delivered.
    connection.settimeout(16)
    try:
        if not connection.recv(1, socket.MSG_PEEK):
            disconnected.set()
    except ConnectionResetError:
        disconnected.set()
    except TimeoutError:
        pass  # The caller asserts that the peer disconnected first.


class ChatFixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_error(404)

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(req)
        if getattr(self.server, "recover", False) and not self.server.release.wait(timeout=20):
            self.send_error(504)
            return
        answer = getattr(self.server, "answer", FIXTURE["ANSWER"]) if self.server.reason == "stop" else "partial"
        delta = {"role": "assistant", "content": answer, "reasoning_content": "thinking-canary"}
        chunks = [{"id": "fixture", "object": "chat.completion.chunk", "created": 1, "model": "fixture",
                   "choices": [{"index": 0, "delta": content, "finish_reason": reason}]}
                  for content, reason in [(delta, None), ({}, self.server.reason)]]
        data = ("".join("data: " + json.dumps(c) + "\n\n" for c in chunks) + "data: [DONE]\n\n").encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class PausedFixture(FIXTURE["Fixture"]):
    def do_POST(self):
        if self.server.staged and not self.server.release.wait(timeout=20):
            self.send_error(504)
            return
        super().do_POST()


def run(home, server, adapter=None):
    codemode = getattr(adapter, "codemode", False)
    recovery = getattr(server, "recover", False) if adapter else server.staged
    env, project = FIXTURE["setup_project"](server, home)
    env.update(XDG_RUNTIME_DIR=str(home), GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)
    agent = home / ".pi/agent"
    (agent / "settings.json").write_text(json.dumps({"quietStartup": True, "defaultProjectTrust": "always"}))
    if adapter:
        adapter.configure(env, home, server)

    def git(*args):
        subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
                        "-c", "core.hooksPath=/dev/null", *args], cwd=project, env=env, check=True)

    git("init", "-q", "-b", "fixture")
    git("add", "fixture.txt")
    git("commit", "-qm", "fixture")
    if hasattr(adapter, "prepare"):
        adapter.prepare(git, home, server)
    (project / "fixture.txt").write_text("read marker\nfixture change\n")
    git("add", "fixture.txt")
    (project / "fixture.txt").write_text("read marker\nworking change\n")
    history = home / "parent.jsonl"
    entries = [{"type": "session", "version": 3, "id": "parent", "cwd": str(project)},
               {"type": "message", "id": "seed", "parentId": None,
                "message": {"role": "user", "content": "parent-only-marker", "timestamp": 1700000000000}}]
    history.write_text("".join(json.dumps({"timestamp": "2023-11-14T22:13:20Z", **e}) + "\n" for e in entries))
    sock = home / "rex/server.sock"
    endpoint = "unix://" + str(sock)

    def rex(*args):
        return subprocess.check_output([REX, "--autostart=false", "-S", endpoint, *args],
                                       cwd=project, env=env, text=True, timeout=5)

    # No credentials, user state, saved Rex sessions or connections to the default socket.
    proc = subprocess.Popen([REX, "server", "run", "--restore=false", "--state-dir", home / "state",
                             "--listen", endpoint], env=env, cwd=project, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL)
    try:
        until(sock.is_socket, bool)
        assert json.loads(rex("whoami", "--json"))["endpoint"] == endpoint
        tools = ["-e", "builtin:codemode", "--tools", "+codemode,-read,-write,-edit,-bash"] if codemode else ["--no-tools"]
        launch = json.loads(rex("new", "fixture", "--shell=none", "--cwd", project, "--json", "--",
                                PI, "--agent-dir", agent, "--offline", "--no-extensions", "--no-mcp",
                                "--no-context-files", "--no-skills", *tools, "--approve",
                                "-e", ROOT / "packages/pi-rex", "--session", history, "--model", "mock/fixture"))
        sid = launch["session_id"]
        window, = launch["initial_windows"]
        parent, = window["block_ids"]
        target = ["-s", sid, "-w", window["window_id"], "-b", parent]

        def screen():
            return rex("capture", *target, "--trim")

        def wait_text(text):
            return until(screen, lambda s: text in s)

        def blocks():
            return json.loads(rex("block", "ls", "-s", sid, "--json"))["blocks"]

        def confirm(title):
            contents = wait_text(title)
            assert "→ Yes" in contents, contents[-500:]
            rex("send-key", *target, "enter")

        def records():
            lines = history.read_bytes().split(b"\n")[:-1]
            return [e for e in map(json.loads, lines) if e.get("customType") == "pi-rex:review:v1"]

        wait_text("parent-only-marker")
        time.sleep(.3)
        if hasattr(adapter, "drive"):
            return adapter.drive(server, rex, target, screen, confirm, records, history, blocks)
        if adapter:
            rex("send", *target, "--submit", adapter.command)
            confirm("Start an interactive " + adapter.title)
        else:
            rex("send", *target, "--submit", "/rex review pi" + (" --staged" if recovery else ""))
            confirm("Start an interactive Pi review")
        if hasattr(server, "interrupt"):
            return server.interrupt(rex, target, screen, confirm, records, history, blocks)
        if recovery:
            running = until(records, lambda rs: rs and rs[-1]["data"]["state"] == "running")[-1]["data"]
            short = running["id"][:8]
            rex("send", *target, "--submit", "/reload")
            wait_text("Reloaded keybindings")
            rex("send", *target, "--submit", "/rex tasks")
            wait_text("Review " + short + " · unmonitored")
            server.release.set()

            def worker_done():
                status = rex("block", "call", "-s", sid, "-b", running["block"], "program_status")
                return json.loads(status)["records"][0]["state"]

            final = "idle" if running["harness"] == "opencode" else "done"
            until(worker_done, lambda state: state == final)
            rex("send", *target, "--submit", "/rex collect " + short)
            confirm("Recover the review into this branch?")
        expected = adapter.expected(server) if adapter else "delivered"
        if recovery:
            expected = "recovered"
        try:
            entries = until(records, lambda rs: rs and rs[-1]["data"]["state"] == expected)
        except AssertionError:
            print(screen()[-1000:], "mock requests", len(server.requests))
            raise
        job = entries[-1]["data"]
        print("states:", [e["data"]["state"] for e in entries])
        if expected == "model unavailable; no pane opened":
            assert not server.requests and "block" not in job
            assert [b["block_id"] for b in blocks()] == [parent]
            print("PASS: missing model refused before opening a pane or sending evidence")
            return
        assert {b["block_id"] for b in blocks()} == {parent, job["block"]}
        view = json.loads(rex("session", "inspect", sid, "--json"))
        assert view["windows"][0]["focused_block_id"] == parent
        if expected == "blocked":
            assert not server.requests
            assert "Trust this folder" in rex("capture", "-s", sid, "-b", job["block"], "--trim")
            print("PASS: trust prompt left open; no requests")
            return
        payload = json.dumps(server.requests)
        assert "parent-only-marker" not in payload and "excluded-canary" not in payload
        if adapter:
            adapter.verify(server, payload, job)
        elif recovery:
            request, = server.requests
            assert not request.get("tools") and "fixture change" in payload and "working change" not in payload
        else:
            request, after_read = server.requests
            assert "read marker" in json.dumps(after_read["messages"][-1])
            assert "working change" in json.dumps(request)
        receipts = [e for e in map(json.loads, history.read_text().splitlines())
                    if e.get("customType") == "pi-rex:answer:v1"]
        if expected == "failed":
            assert not receipts
            rex("send", *target, "--submit", "/rex finish " + job["id"][:8])
            wait_text("No monitored review")
            assert {b["block_id"] for b in blocks()} == {parent, job["block"]}
            print("PASS: interrupted turn rejected, worker left open")
            return
        receipt, = receipts
        assert receipt["details"]["id"] == job["id"] and receipt["content"].endswith(FIXTURE["ANSWER"])
        assert "thinking-canary" not in history.read_text()
        if recovery:
            rex("send", *target, "--submit", "/rex finish " + short)
            wait_text("No monitored review")
            assert {b["block_id"] for b in blocks()} == {parent, job["block"]}
            print("PASS:", job["harness"], "review recovered after reload, no ownership or relaunch")
            return
        rex("send", *target, "--submit", "/rex tasks")
        wait_text("Review " + job["id"][:8] + " · delivered")
        rex("send", *target, "--submit", "/rex finish " + job["id"][:8])
        confirm("Review verified and no follow-up")
        until(records, lambda rs: rs[-1]["data"]["state"] == "closed")
        assert [b["block_id"] for b in blocks()] == [parent]
        if not adapter:
            assert len(server.requests) == 2
        print("PASS:", job["harness"], "review, verified answer, unchanged focus and exact block closure")
    finally:
        proc.terminate()
        proc.wait(timeout=8)


if __name__ == "__main__":
    if not REX or not PI.is_file():
        raise SystemExit("Requires Rex on PATH and an installed Pi CLI (set PI_TEST_CLI).")
    for staged in (False, True):
        with HTTPServer(("127.0.0.1", 0), PausedFixture) as server, tempfile.TemporaryDirectory() as directory:
            server.requests = []
            server.staged = staged
            server.release = threading.Event()
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                run(Path(directory).resolve(), server)
            finally:
                server.release.set()
                server.shutdown()
