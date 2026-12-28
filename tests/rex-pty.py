"""Interactive Pi worker with a loopback-only fixture. No Rex or provider account."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import pty
import runpy
import subprocess
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[1]
UI = runpy.run_path(str(ROOT / "tests/ui-pty.py"))
ANSWER = "first line\n" + "界" * 25000 + "\nlast line"


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        self.server.requests.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        n = len(self.server.requests) + int(self.server.staged)
        if n == 1:
            call = {"name": "read", "arguments": json.dumps({"path": "fixture.txt"})}
            delta = {"tool_calls": [{"index": 0, "id": "read1", "type": "function", "function": call}]}
        else:
            delta = {"content": ANSWER if n == 2 else "User took over"}
        chunk = {"id": "fixture", "object": "chat.completion.chunk", "created": 1, "model": "fixture",
                 "choices": [{"index": 0, "delta": {"role": "assistant", **delta},
                              "finish_reason": "tool_calls" if n == 1 else "stop"}]}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(("data: " + json.dumps(chunk) + "\n\ndata: [DONE]\n\n").encode())


def collect(session, expected, status):
    script = """
        import { readFileSync } from 'node:fs';
        import { piTurn } from './packages/pi-rex/src/pi-turn.js';
        const result = piTurn(JSON.parse(process.argv[2]), readFileSync(0), JSON.parse(process.argv[1]));
        console.log(JSON.stringify(result));
    """
    return json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script, json.dumps(expected), json.dumps(status)],
                                              cwd=ROOT, input=session.read_bytes(), timeout=5))


def setup_project(server, home):
    agent = home / ".pi/agent"
    project = home / "project"
    for root in (agent, project / ".pi"):
        root.mkdir(parents=True)
        for name in ("SYSTEM.md", "APPEND_SYSTEM.md"):
            (root / name).write_text("excluded-canary")
    for root in (agent, project):
        (root / "AGENTS.md").write_text("excluded-canary")
    (agent / "models.json").write_text(json.dumps({"providers": {"mock": {
        "baseUrl": f"http://127.0.0.1:{server.server_port}/v1", "apiKey": "fixture", "api": "openai-completions",
        "models": [{"id": "fixture", "name": "Fixture"}],
    }}}))
    env = dict(HOME=str(home), PATH=os.environ["PATH"], TERM="xterm-256color",
               LANG="en_US.UTF-8", PI_OFFLINE="1", PI_PROGRAM_STATUS="1")
    (project / "fixture.txt").write_text("read marker")
    return env, project


def prepare(server, home):
    env, project = setup_project(server, home)
    # Exercise the production launcher and exact @file formatting, not a
    # parallel set of flags that could diverge from the extension.
    script = """
        import { piHost, prepare } from './packages/pi-rex/src/review-files.js';
        const job = {id: 'worker-fixture', cwd: process.argv[2], provider: 'mock', model: 'fixture',
                     staged: process.argv[3] === 'staged'};
        const host = await piHost();
        const spec = await prepare(job, host, 'diff --git a/file b/file\\n+fixture\\n');
        console.log(JSON.stringify({command: spec.layout.block.options.command,
          expected: {...job, session: job.id, prompt: spec.prompt}}));
    """
    spec = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script,
                                              UI["PI"].resolve(), project, "staged" if server.staged else "working"],
                                             cwd=ROOT, env=env, timeout=5))
    cmd, expected = spec["command"], spec["expected"]
    return cmd, env, project, expected


def check(server, home):
    cmd, env, project, expected = prepare(server, home)
    master, slave = pty.openpty()
    UI["resize"](slave, 100)
    try:
        proc = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave,
                                cwd=project, env=env, start_new_session=True)
    finally:
        os.close(slave)

    def wait_turn():
        done = b"\x1b]7501;state=done:app=pi"
        output = UI["capture"](master, 8, done)
        working = b"\x1b]7501;state=working:app=pi"
        assert 0 <= output.find(working) < output.find(done), UI["ANSI"].sub(b"", output)[-400:]
        assert proc.poll() is None
        return {"app": "pi", "state": "done"}

    try:
        status = wait_turn()
        if server.staged:
            request, = server.requests
            assert not request.get("tools")
        else:
            request, after_read = server.requests
            assert "read marker" in json.dumps(after_read["messages"][-1])
            assert sorted(tool["function"]["name"] for tool in request["tools"]) == ["find", "grep", "ls", "read"]
        assert request["model"] == "fixture" and "excluded-canary" not in json.dumps(request)
        session, = (home / ".pi/agent/rex-reviews").rglob("*.jsonl")
        result = collect(session, expected, status)
        assert result["state"] == "answered", result["state"]
        assert result["answer"] == ANSWER
        os.write(master, b"Manual follow-up\r")
        status = wait_turn()
        assert len(server.requests) == (2 if server.staged else 3)
        assert collect(session, expected, status) == {"state": "taken-over"}
        os.write(master, b"\x04")
        UI["capture"](master, 3)
        assert proc.wait(timeout=3) == 0
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        os.close(master)


if __name__ == "__main__":
    with HTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as directory:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            for scope in ("working", "staged"):
                server.requests = []
                server.staged = scope == "staged"
                check(server, Path(directory).resolve() / scope)
        finally:
            server.shutdown()
    print("Interactive Pi: working/staged scopes, isolated prompt, tool restrictions, long answer and manual takeover OK")
