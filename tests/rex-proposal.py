"""Exercise /rex propose in a disposable Rex session and throwaway Git worktree."""
from http.server import HTTPServer
import json
from pathlib import Path
import runpy
import tempfile
import threading

LIVE = runpy.run_path(str(Path(__file__).with_name("rex-live.py")))
until = LIVE["until"]


class Fixture(LIVE["ChatFixture"]):
    @staticmethod
    def configure(env, home, server):
        server.root = home / "linked tree"
        server.reason = "stop"
        server.recover = server.case == "reload"
        path = "unapproved.txt" if server.case == "extra" else "fixture.txt"
        server.answer = json.dumps([[path, "proposed replacement\n"]])

    @staticmethod
    def prepare(git, home, server):
        parent = home / "project"
        (parent / "unapproved.txt").write_text("must-not-be-sent\n")
        git("add", "unapproved.txt")
        git("commit", "-qm", "unapproved")
        git("worktree", "add", "--detach", "-q", server.root, "HEAD")

    def do_POST(self):
        if self.server.case == "drift":
            (self.server.root / "fixture.txt").write_text("user edit\n")
        super().do_POST()

    @staticmethod
    def drive(server, rex, target, screen, confirm, records, history, blocks):
        rex("send", *target, "--submit", "/rex propose fixture.txt")
        until(screen, lambda s: "Choose a clean linked worktree" in s and "linked tree" in s)
        rex("send-key", *target, "enter")
        until(screen, lambda s: "What change should Pi propose?" in s)
        rex("send", *target, "--submit", "Change the marker")
        until(screen, lambda s: "Start an interactive Pi proposal" in s and "fixture.txt" in s and "Change the marker" in s)
        if server.case == "before":
            (server.root / "fixture.txt").write_text("changed during approval")
        confirm("Start an interactive Pi proposal")
        if server.case == "before":
            until(records, lambda rs: rs and rs[-1]["data"]["state"] == "launch cancelled; no pane opened")
            assert not server.requests and len(blocks()) == 1
            assert (server.root / "fixture.txt").read_text() == "changed during approval"
            print("PASS: changed before launch, no pane or request")
            return
        if server.case == "reload":
            job = until(records, lambda rs: rs and rs[-1]["data"]["state"] == "running")[-1]["data"]
            until(lambda: len(server.requests), bool)
            rex("send", *target, "--submit", "/reload")
            until(screen, lambda s: "Reloaded keybindings" in s)
            server.release.set()
            rex("send", *target, "--submit", "/rex collect " + job["id"][:8])
            until(screen, lambda s: "Proposals cannot be recovered" in s)
            assert len(blocks()) == 2 and len(server.requests) == 1 and "pi-rex:answer:v1" not in history.read_text()
            print("PASS: reload did not recover proposal authority")
            return
        expected = {"valid": "delivered", "after": "delivered", "extra": "invalid proposal; nothing applied", "drift": "verification failed"}
        try:
            entries = until(records, lambda rs: rs and rs[-1]["data"]["state"] == expected[server.case])
        except AssertionError:
            print(screen()[-800:], len(server.requests))
            raise
        job = entries[-1]["data"]
        assert job["kind"] == "proposal" and len(blocks()) == 2
        assert "Change the marker" not in json.dumps(entries)
        request, = server.requests
        assert not request.get("tools")
        payload = json.dumps(request)
        assert "Change the marker" in payload and "read marker" in payload
        assert not any(s in payload for s in ("parent-only-marker", "excluded-canary", "must-not-be-sent",
                                              "working change", "fixture change"))
        text = "user edit\n" if server.case == "drift" else "read marker"
        assert (server.root / "fixture.txt").read_text() == text
        assert (server.root / "unapproved.txt").read_text() == "must-not-be-sent\n"
        assert (server.root.parent / "project/fixture.txt").read_text() == "read marker\nworking change\n"
        receipts = [e for e in map(json.loads, history.read_text().splitlines())
                    if e.get("customType") == "pi-rex:answer:v1"]
        if server.case in ("valid", "after"):
            receipt, = receipts
            assert receipt["details"]["id"] == job["id"]
            assert "diff --git a/fixture.txt b/fixture.txt" in receipt["content"]
            assert "+proposed replacement" in receipt["content"] and "not applied" in receipt["content"]
            rex("send", *target, "--submit", "/rex finish " + job["id"][:8])
            if server.case == "after":
                until(screen, lambda s: "Proposal checked and no follow-up" in s)
                (server.root / "fixture.txt").write_text("changed at finish")
            confirm("Proposal checked and no follow-up")
            if server.case == "after":
                until(records, lambda rs: rs[-1]["data"]["state"] == "closure cancelled")
                assert len(blocks()) == 2 and (server.root / "fixture.txt").read_text() == "changed at finish"
                print("PASS: changed at finish, no closure")
                return
            until(records, lambda rs: rs[-1]["data"]["state"] == "closed")
            assert [b["block_id"] for b in blocks()] == [target[-1]]
        else:
            assert not receipts
        print("PASS: proposal", server.case, "no writes, state:", job["state"])


if __name__ == "__main__":
    for case in ("valid", "extra", "drift", "before", "after", "reload"):
        with HTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as directory:
            server.case = case
            server.requests = []
            server.release = threading.Event()
            threading.Thread(target=server.serve_forever, daemon=True).start()
            try:
                LIVE["run"](Path(directory).resolve(), server, Fixture)
            finally:
                server.release.set()
                server.shutdown()
