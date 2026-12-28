"""Opt-in Hax TUI integration with synthetic OpenAI-compatible responses."""
from http.server import HTTPServer
import json
from pathlib import Path
import runpy
import tempfile
import threading

isolated = runpy.run_path(str(Path(__file__).with_name("rex-sandbox.py")))["isolated"]
LIVE = runpy.run_path(str(Path(__file__).with_name("rex-live.py")))


class Fixture(LIVE["ChatFixture"]):
    command = "/rex review hax --staged"
    title = "Hax review"

    @staticmethod
    def configure(env, home, server):
        env.update(HAX_PROVIDER="openai-compatible", HAX_MODEL="fixture", HAX_OPENAI_API_KEY="fixture",
                   HAX_OPENAI_BASE_URL=f"http://127.0.0.1:{server.server_port}/v1",
                   HAX_SYSTEM_PROMPT="excluded-canary", HAX_SYSTEM_PROMPT_APPEND="excluded-canary")
        (home / "AGENTS.md").write_text("excluded-canary")

    @staticmethod
    def expected(server):
        return "delivered" if server.reason == "stop" else "failed"

    @staticmethod
    def verify(server, payload, job):
        assert job["harness"] == "hax"
        request, = server.requests
        assert request["model"] == "fixture" and not request.get("tools")
        message, = request["messages"]
        assert message["role"] == "user" and message["content"].endswith(job["id"])
        assert "fixture change" in payload and "working change" not in payload


if __name__ == "__main__" and isolated(__file__, "hax", LIVE["PI"]):
    for reason in ("stop", "content_filter"):
        with HTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as directory:
            server.requests = []
            server.reason = reason
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                LIVE["run"](Path(directory).resolve(), server, Fixture)
            finally:
                server.shutdown()
