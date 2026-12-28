"""Drive Pi's real Codemode tool inside an isolated Rex TUI, using only fixture data."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import runpy
import tempfile
import threading

LIVE = runpy.run_path(str(Path(__file__).with_name("rex-live.py")))
until = LIVE["until"]

SPAWN = """
const requests = ['staged', 'working'].map(scope => tools.rex_spawn({reviewer:'pi',scope}));
const workers = await Promise.all(requests);
const [c] = await Promise.allSettled([tools.rex_spawn({reviewer:'pi',scope:'staged'})]);
if (!String(c.reason).includes('limit (2)')) throw Error('limit: '+JSON.stringify(c));
const checks = await Promise.all(workers.map(async ({id}, i) => {
  const r = await tools.rex_status({id, wait_ms:10000});
  return {id, state:r.state, size:r.review?.length, full:r.review?.endsWith('last line') && r.review.includes(i ? 'working-answer' : 'staged-answer')};
}));
return checks;
"""
STOP = """
const {id} = await tools.rex_spawn({reviewer:'pi',scope:'staged'});
const current = await tools.rex_status({id,wait_ms:1200});
if (current.state !== 'running') throw Error('unexpected: '+current.state);
return await tools.rex_stop({id});
"""


class Fixture(BaseHTTPRequestHandler):
    codemode = True

    @staticmethod
    def configure(env, home, server):
        env["PI_REX_MAX_WORKERS"] = "2"

    def log_message(self, *args):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if "synthetic-orchestration" in json.dumps(req["messages"]):
            self.server.parent.append(req)
            if len(self.server.parent) == 1:
                call = {"name": "codemode", "arguments": json.dumps({"code": self.server.script})}
                delta = {"tool_calls": [{"index": 0, "id": "fixture1", "type": "function", "function": call}]}
            else:
                delta = {"content": "Synthetic orchestration complete"}
        else:
            self.server.requests.append(req)
            if self.server.script == STOP:
                LIVE["stall"](self.connection, self.server.disconnected)
                return
            scope = "working" if "+working change" in json.dumps(req["messages"]) else "staged"
            delta = {"content": scope + "-answer " + LIVE["FIXTURE"]["ANSWER"]}
        chunk = {"id": "fixture", "object": "chat.completion.chunk", "created": 1, "model": "fixture",
                 "choices": [{"index": 0, "delta": {"role": "assistant", **delta},
                              "finish_reason": "tool_calls" if "tool_calls" in delta else "stop"}]}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(("data: " + json.dumps(chunk) + "\n\ndata: [DONE]\n\n").encode())

    @staticmethod
    def drive(server, rex, target, screen, confirm, records, history, blocks):
        rex("send", *target, "--submit", "synthetic-orchestration")
        try:
            confirm("Start an interactive Pi review")
            until(records, lambda rs: rs and rs[0]["data"]["state"] == "launching")
            if server.script == STOP:
                confirm("Interrupt review")
            else:
                confirm("Start an interactive Pi review")
            until(lambda: "Synthetic orchestration complete" in history.read_text(), bool, 15)
            initial, after = server.parent
            assert [t["function"]["name"] for t in initial["tools"]] == ["codemode"]
            assert all(name in json.dumps(initial["messages"]) for name in ["rex_spawn", "rex_status", "rex_stop"])
            result = str(after["messages"][-1]["content"])
            if server.script == STOP:
                assert "interrupt requested" in result, result[:500]
                assert server.disconnected.wait(5), "Pi left its review request open"
                job = records()[-1]["data"]
                assert job["state"] == "interrupt requested" and len(blocks()) == 2
                assert len(server.requests) == 1 and "pi-rex:answer:v1" not in history.read_text()

                def stopped():
                    data = rex("block", "call", "-s", target[1], "-b", job["block"], "program_status")
                    return json.loads(data)["records"][0]["state"]

                final = until(stopped, lambda state: state != "working")
                assert final == "idle", final
                print("PASS: confirmed interruption left the worker open, status:", final)
                return
            assert result.count('"full":true') == 2, result[:600]
            entries = until(records, lambda rs: sum(r["data"]["state"] == "delivered" for r in rs) == 2)
            ids = {r["data"]["id"] for r in entries}
            assert len(ids) == 2 and len(blocks()) == 3
            assert len(server.requests) == 2 and all("parent-only-marker" not in json.dumps(r) for r in server.requests)
            assert sorted(bool(r.get("tools")) for r in server.requests) == [False, True]
            receipts = [r for r in map(json.loads, history.read_text().splitlines()) if r.get("customType") == "pi-rex:answer:v1"]
            assert len(receipts) == 2 and {r["details"]["id"] for r in receipts} == ids
            scopes = {r["data"]["id"]: "staged" if r["data"]["staged"] else "working" for r in entries}
            assert set(scopes.values()) == {"working", "staged"}
            for r in receipts:
                assert r["content"].endswith(scopes[r["details"]["id"]] + "-answer " + LIVE["FIXTURE"]["ANSWER"])
            assert len(server.parent) == 2
            print("PASS: Codemode-only tools, two scopes, limit, parallel waits and two verified receipts")
        except Exception:
            print(screen()[-900:], "states:", [r["data"]["state"] for r in records()])
            if len(server.parent) > 1:
                print(str(server.parent[-1]["messages"][-1])[:500])
            raise


if __name__ == "__main__":
    for script in (SPAWN, STOP):
        with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as directory:
            server.requests, server.parent, server.script, server.disconnected = [], [], script, threading.Event()
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                LIVE["run"](Path(directory).resolve(), server, Fixture)
            finally:
                server.shutdown()
