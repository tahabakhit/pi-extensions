"""Reproduce why FreeHand 0.1.3 folder distrust is not a clean, read-only TUI."""
from http.server import HTTPServer
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import threading

isolated = runpy.run_path(str(Path(__file__).with_name("rex-sandbox.py")))["isolated"]
LIVE = runpy.run_path(str(Path(__file__).with_name("rex-live.py")))
until = LIVE["until"]


def probe(home, server, customized):
    config, work = home / ".freehand", home / "review"
    config.mkdir()
    work.mkdir()
    (work / "AGENTS.md").write_text("project-canary")
    (work / "patch.txt").write_text("diff --git a/file b/file\n+patch-canary\n")
    settings = {"projects": {str(work): "untrusted"}}
    if customized:
        (config / "AGENTS.md").write_text("global-canary")
        skill = config / "skills/skill-canary"
        skill.mkdir(parents=True)
        (skill / "SKILL.md").write_text("---\nname: skill-canary\ndescription: test skill\n---\nbody")
        settings["mcp_servers"] = {"mcp-canary": {"command": "/usr/bin/true"}}
    (config / "config.json").write_text(json.dumps(settings))
    env = dict(os.environ, HOME=str(home), SHELL="/bin/sh", XDG_RUNTIME_DIR=str(home),
               FIXTURE_TOKEN="fixture", PROMPT_TOOLKIT_NO_CPR="1")
    sock = home / "rex/server.sock"
    endpoint = "unix://" + str(sock)

    def rex(*args):
        return subprocess.check_output(["rex", "--autostart=false", "-S", endpoint, *args],
                                       cwd=work, env=env, text=True, timeout=5)

    proc = subprocess.Popen(["rex", "server", "run", "--restore=false", "--state-dir", home / "state",
                             "--listen", endpoint], cwd=work, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        until(sock.is_socket, bool)
        launch = json.loads(rex("new", "probe", "--shell=none", "--cwd", work, "--json", "--", "/opt/bin/freehand",
                                "--provider", "openai-chat", "--model", "fixture", "--api-key-env", "FIXTURE_TOKEN",
                                "--api-base", f"http://127.0.0.1:{server.server_port}/v1"))
        target = ["-s", launch["session_id"], "-b", launch["initial_windows"][0]["block_ids"][0]]

        def screen():
            return rex("capture", *target, "--trim")

        until(screen, lambda s: "Ask anything" in s)
        rex("send", *target, "--submit", "Review @patch.txt. Synthetic only.")
        until(screen, lambda s: "Worked for" in s)
        request = server.requests[0]
        data = json.dumps(request)
        assert "@patch.txt" in data and "project-canary" not in data and "patch-canary" not in data
        assert any(tool["function"]["name"] == "bash" for tool in request["tools"])
        results = tuple(marker in data for marker in ["global-canary", "skill-canary", "mcp-canary"])
        print("customized:", customized, "global instruction, skill, MCP names:", results, "bash: available")
        assert results == (customized,) * 3, "Reassess the FreeHand isolation gate"
        assert json.loads(rex("block", "call", *target, "program_status"))["records"] == []
    finally:
        proc.terminate()
        proc.wait(timeout=5)


if __name__ == "__main__" and isolated(__file__, "freehand"):
    if subprocess.check_output(["freehand", "--version"], text=True).strip() != "freehand 0.1.3":
        raise SystemExit("Recheck the launch flags and expectations for this FreeHand version.")
    for custom in (False, True):
        with HTTPServer(("127.0.0.1", 0), LIVE["ChatFixture"]) as mock, tempfile.TemporaryDirectory() as directory:
            mock.requests = []
            mock.reason = "stop"
            mock.answer = "Synthetic answer"
            threading.Thread(target=mock.serve_forever, daemon=True).start()
            try:
                probe(Path(directory), mock, custom)
            finally:
                mock.shutdown()
