"""Opt-in OpenCode 2.5.1 TUI with a synthetic native model catalog and no external network."""
from http.server import HTTPServer
import json
from pathlib import Path
import runpy
import tempfile
import threading

isolated = runpy.run_path(str(Path(__file__).with_name("rex-sandbox.py")))["isolated"]
LIVE = runpy.run_path(str(Path(__file__).with_name("rex-live.py")))


class Fixture(LIVE["ChatFixture"]):
    command = "/rex review opencode --staged"
    title = "OpenCode review"

    @staticmethod
    def configure(env, home, server):
        model = {"id": "fixture", "name": "Fixture", "attachment": False, "reasoning": False,
                 "tool_call": True, "temperature": True, "knowledge": "2026-01", "release_date": "2026-01-01",
                 "last_updated": "2026-01-01", "modalities": {"input": ["text"], "output": ["text"]},
                 "open_weights": False, "cost": {"input": 0, "output": 0}, "limit": {"context": 128000, "output": 8192}}
        models = {"alternate": {**model, "id": "alternate", "name": "Alternate", "release_date": "2026-12-01"},
                  "fixture": model}
        catalog = {"mock": {"id": "mock", "api": f"http://127.0.0.1:{server.server_port}/v1",
                            "env": ["MOCK_API_KEY"], "npm": "@ai-sdk/openai-compatible", "name": "Mock",
                            "doc": "http://127.0.0.1", "models": models}}
        (home / "models.json").write_text(json.dumps(catalog))
        target = "missing" if server.reason == "missing" else "fixture"
        env.update(PI_REX_OPENCODE_MODEL="mock/" + target, OPENCODE_MODELS_PATH=str(home / "models.json"),
                   MOCK_API_KEY="fixture")
        config = home / ".config/opencode"
        (home / "AGENTS.md").write_text("excluded-canary")
        for root in [config, home / ".agents", home / ".claude", home / ".opencode"]:
            skill = root / "skills/excluded-canary"
            skill.mkdir(parents=True)
            (skill / "SKILL.md").write_text("---\nname: excluded-canary\ndescription: synthetic skill\n---\nbody")
            (root / "AGENTS.md").write_text("excluded-canary")
        (home / ".claude/CLAUDE.md").write_text("excluded-canary")
        server.marker = home / "mcp-started"
        mcp = {"marker": {"type": "local", "command": ["/usr/bin/touch", str(server.marker)]}}
        (config / "opencode.json").write_text(json.dumps({"mcp": mcp}))
        env["OPENCODE_CONFIG"] = str(config / "opencode.json")
        env["OPENCODE_CONFIG_CONTENT"] = json.dumps({"mcp": mcp, "permission": {"*": "allow"}})

    @staticmethod
    def expected(server):
        return {"stop": "delivered", "length": "failed", "missing": "model unavailable; no pane opened"}[server.reason]

    @staticmethod
    def verify(server, payload, job):
        assert job["harness"] == "opencode"
        assert all(r["model"] == "fixture" and not r.get("tools") for r in server.requests)
        assert len(server.requests) == (1 if server.reason == "stop" else 3)
        user, = [m for m in server.requests[0]["messages"] if m["role"] == "user"]
        assert user["content"].rstrip(" ").endswith(job["id"])
        assert "fixture change" in payload and "working change" not in payload


if __name__ == "__main__" and isolated(__file__, "opencode", LIVE["PI"]):
    for reason, recover in [("stop", False), ("length", False), ("missing", False), ("stop", True)]:
        with HTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as directory:
            server.requests = []
            server.reason = reason
            server.recover = recover
            server.release = threading.Event()
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                LIVE["run"](Path(directory).resolve(), server, Fixture)
                assert not server.marker.exists()
            finally:
                server.release.set()
                server.shutdown()
