"""Reproduce why a Codex 0.179.0 TUI launch is not an isolated review."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import threading
import time

isolated = runpy.run_path(str(Path(__file__).with_name("rex-sandbox.py")))["isolated"]
PROMPT = "Review @patch.txt. Synthetic task only."
FLAGS = ["--no-daemon", "-s", "read-only", "-a", "never", "--disable", "hooks", "--disable", "apps",
         "--disable", "plugins", "--disable", "memories", "--disable", "multi_agent", "--disable", "multi_agent_v2",
         "--disable", "shell_tool", "--enable", "skip_host_skill_discovery", "-c", 'web_search="disabled"',
         "-c", "project_doc_max_bytes=0", "-c", "mcp_servers={}", "-c", 'developer_instructions=""']


class Mock(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.requests.append(req)
        msg = {"type": "message", "role": "assistant", "id": "msg_1", "phase": "final_answer",
               "content": [{"type": "output_text", "text": "fixture answer"}]}
        reply = {"id": "resp_1", "object": "response", "model": req["model"], "status": "completed", "output": [msg],
                 "usage": {"input_tokens": 99, "output_tokens": 11, "total_tokens": 110}}
        events = [{"type": "response.created", "response": {**reply, "output": [], "status": "in_progress"}},
                  {"type": "response.output_item.done", "output_index": 0, "item": msg},
                  {"type": "response.completed", "response": reply}]
        data = "".join(f'event: {e["type"]}\ndata: {json.dumps(e)}\n\n' for e in events).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def probe(home, server, customized):
    config, work = home / ".codex", home / "review"
    config.mkdir()
    work.mkdir()
    (work / "patch.txt").write_text("diff --git a/change b/change\n+fixture-patch\n")
    extra = ""
    if customized:
        (config / "AGENTS.md").write_text("global-canary")
        (work / "AGENTS.md").write_text("project-canary")
        skill = config / "skills/skill-canary"
        skill.mkdir(parents=True)
        (skill / "SKILL.md").write_text("---\nname: skill-canary\ndescription: synthetic skill\n---\nbody\n")
        extra = f'''developer_instructions="dev-canary"
[mcp_servers.marker]
command="/usr/bin/touch"
args=["{home}/mcp-started"]'''
    (config / "config.toml").write_text(f'''model_provider="mock"
model="gpt-5.4"
check_for_update_on_startup=false
{extra}
[model_providers.mock]
name="Mock"
base_url="http://127.0.0.1:{server.server_port}/v1"
wire_api="responses"
[projects."{work}"]
trust_level="trusted"
''')
    env = dict(os.environ, HOME=str(home), XDG_RUNTIME_DIR=str(home), SHELL="/bin/sh")
    sock = home / "rex/server.sock"
    endpoint = "unix://" + str(sock)

    def rex(*args):
        return json.loads(subprocess.check_output(["rex", "--autostart=false", "-S", endpoint, *args],
                                                  cwd=work, env=env, timeout=5))

    deadline = time.monotonic() + 10
    proc = subprocess.Popen(["rex", "server", "run", "--restore=false", "--state-dir", home / "state",
                             "--listen", endpoint], cwd=work, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        while not sock.is_socket():
            if time.monotonic() > deadline:
                raise TimeoutError("Rex startup failed")
            time.sleep(.05)
        launch = rex("new", "probe", "--shell=none", "--cwd", work, "--json", "--", "/opt/bin/codex", *FLAGS, "--", PROMPT)
        target = ["-s", launch["session_id"], "-b", launch["initial_windows"][0]["block_ids"][0]]
        while time.monotonic() < deadline:
            records = rex("block", "call", *target, "program_status").get("records", [])
            if any(r.get("app") == "codex" and r.get("state") == "done" for r in records):
                break
            time.sleep(.08)
        else:
            raise TimeoutError("Codex did not finish the synthetic turn")
        main, = [json.dumps(r) for r in server.requests if r.get("tools") and PROMPT in json.dumps(r)]
        assert "fixture-patch" not in main and "project-canary" not in main and "dev-canary" not in main
        result = ("global-canary" in main, "skill-canary" in main, (home / "mcp-started").exists())
        print("customized:", customized, "global instruction, skill, MCP startup:", result, "patch attached: false")
        assert result == (customized,) * 3, "Isolation behavior changed; reassess the Codex gate"
    finally:
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__" and isolated(__file__, "codex"):
    if subprocess.check_output(["codex", "--version"], text=True).strip() != "codex-cli 0.179.0":
        raise SystemExit("Recheck the isolation flags and expectations for this Codex version.")
    for custom in (False, True):
        with ThreadingHTTPServer(("127.0.0.1", 0), Mock) as mock, tempfile.TemporaryDirectory() as directory:
            mock.requests = []
            threading.Thread(target=mock.serve_forever, daemon=True).start()
            try:
                probe(Path(directory), mock, custom)
            finally:
                mock.shutdown()
