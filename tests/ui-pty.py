"""Offline standard-CLI smoke. No input messages, clipboard writes or user settings."""
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time

ROOT = Path(__file__).resolve().parents[1]
PI = Path(os.environ.get("PI_TEST_CLI", ROOT / "node_modules/.bin/pi"))
ANSI = re.compile(rb"\x1b\[[0-9;:?<>]*[ -/]*[@-~]")


def resize(fd, width):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 24, width, 0, 0))


def capture(fd, timeout, marker=None):
    data = bytearray()
    end = time.monotonic() + timeout
    while (remaining := end - time.monotonic()) > 0:
        if not select.select([fd], [], [], remaining)[0]:
            break
        try:
            block = os.read(fd, 65536)
        except OSError:
            break
        if not block:
            break
        data.extend(block)
        if marker and marker in ANSI.sub(b"", data):
            break
    return bytes(data)


def check(mode, extensions):
    with tempfile.TemporaryDirectory() as directory:
        home = Path(directory).resolve()
        agent = home / ".pi/agent"
        agent.mkdir(parents=True)
        (agent / "settings.json").write_text(json.dumps({
            "defaultProjectTrust": "always", "quietStartup": True,
            "fullscreenScrollbar": "always", "fullscreenExitOutput": "transcript",
        }))
        env = dict(HOME=str(home), PATH=os.environ["PATH"], TERM="xterm-256color",
                   PI_OFFLINE="1", LANG="en_US.UTF-8", TZ="UTC")
        project = home / "repo"
        subprocess.run(["git", "init", "-q", "-b", "fixture", project], env=env, check=True)
        (project / "one untracked file").touch()
        cmd = [PI, "--offline", "--no-mcp", "--no-extensions", "--tui-mode", mode]
        for ext in extensions:
            cmd.extend(["-e", ext])
        # Replay a synthetic persisted branch so scrollback has real content.
        history = home / "fixture.jsonl"
        events = [{"type": "session", "version": 3, "id": "fixture", "cwd": str(project)}]
        for i in range(45):
            events.append({"type": "message", "id": str(i), "parentId": str(i-1) if i else None,
                           "message": {"role": "user", "content": f"sample-{i:02d} 界", "timestamp": 1700000000000}})
        events.append({"type": "custom", "customType": "pi-stamp", "id": "old", "parentId": "44",
                       "data": {"role": "user", "version": 1, "timestamp": 1700000000000}})
        ui = extensions == [ROOT / "packages/pi-ui"]
        if ui:
            assistant = {"role": "assistant", "timestamp": 1700000000000, "api": "fixture",
                         "provider": "offline", "model": "fixture", "usage": {
                             "input": 12, "output": 8, "cacheRead": 0, "cacheWrite": 0,
                             "totalTokens": 20, "cost": {"total": 0}}}
            events.extend([
                {"type": "message", "id": "call", "parentId": "old", "message": {
                    **assistant, "stopReason": "toolUse", "content": [{"type": "toolCall",
                    "id": "read1", "name": "read", "arguments": {"path": "fixture.txt"}}]}},
                {"type": "message", "id": "result", "parentId": "call", "message": {
                    "role": "toolResult", "toolCallId": "read1", "toolName": "read", "isError": False,
                    "timestamp": 1700000000000, "content": [{"type": "text", "text": "expanded-output"}]}},
                {"type": "message", "id": "answer", "parentId": "result", "message": {
                    **assistant, "stopReason": "stop", "content": [{"type": "text",
                    "text": "```chart\ndata:\nBefore 168\nAfter 42\n```"}]}},
            ])
        menus = os.environ.get("TEST_GOAL_MENU") == "1"
        if menus:
            events.append({"type": "custom", "customType": "tahabakhit:plan:v1", "id": "saved",
                           "parentId": events[-1]["id"], "data": {"phase": "saved", "plan": "Initial proposal"}})
        history.write_text("".join(json.dumps({"timestamp": "2023-11-14T22:13:20Z", **e}) + "\n" for e in events))
        master, slave = pty.openpty()
        resize(slave, 100)
        try:
            proc = subprocess.Popen([*cmd, "--session", history], stdin=slave, stdout=slave, stderr=slave,
                                    cwd=project, env=env, start_new_session=True)
        finally:
            os.close(slave)
        try:
            start = capture(master, 8, b"?1 " if len(extensions) > 1 else b"sample-44") + capture(master, .35)
            screen = ANSI.sub(b"", start)
            assert b"sample-44" in screen, screen[-400:]
            assert b"22:13:20" in screen, screen[-400:]
            if ui:
                assert "› You".encode() in screen and "◆ Pi".encode() in screen, screen[-1400:]
                assert b" ctx" in screen and b"fixture*" in screen, screen[-1200:]
                assert b"Read" in screen and b"1 line" in screen, screen[-1200:]
                assert b"expanded-output" not in screen and "██".encode() in screen, screen[-1200:]
                os.write(master, b"\x0f")
                expanded = ANSI.sub(b"", capture(master, 2, b"expanded-output"))
                assert b"expanded-output" in expanded, expanded[-1200:]
            elif len(extensions) == 1:
                assert b"Context " in screen, screen[-400:]
            if len(extensions) > 1:
                assert re.search(rb"fixture +\?1", screen), screen[-650:]
                assert re.search(rb"fixture +\?1[^\r\n]*\d\d:\d\d", screen), screen[-650:]
            full = mode == "fullscreen"
            assert (b"\x1b[?1049h" in start) == full
            assert (b"\x1b[?1006h" in start) == full
            if full:
                os.write(master, b"\x1b[5~")
                page = ANSI.sub(b"", capture(master, .35))
                assert b"sample-" in page, page[-300:]
            resize(master, 30)
            proc.send_signal(signal.SIGWINCH)
            narrow = capture(master, .35)
            assert narrow and proc.poll() is None, narrow[-300:]
            if menus:
                if full:
                    os.write(master, b"\x1b[6~")
                    capture(master, .35)
                os.write(master, b"/goal\r")
                menu = ANSI.sub(b"", capture(master, 3, b"Start"))
                assert b"Limits" in menu and b"Status" in menu, menu[-500:]
                os.write(master, b"\x1b[B\r")
                limits = ANSI.sub(b"", capture(master, 3, b"Automatic responses:"))
                assert b"Automatic responses: 25" in limits, limits[-500:]
                os.write(master, b"/goal\r")
                assert b"Limits" in ANSI.sub(b"", capture(master, 3, b"Limits"))
                os.write(master, b"\x1b")
                capture(master, .45)
                for cancel in (True, False):
                    os.write(master, b"/plan edit\r")
                    editor = ANSI.sub(b"", capture(master, 3, b"Initial proposal"))
                    assert b"Edit proposal" in editor and b"Initial proposal" in editor, editor[-350:]
                    if cancel:
                        os.write(master, b"\x1b")
                        capture(master, .45)
                    else:
                        os.write(master, b"\x05 revised\r")
                        assert b"Proposal updated" in ANSI.sub(b"", capture(master, 3, b"Proposal updated"))
            os.write(master, b"\x04")
            tail = capture(master, 3)
            assert proc.wait(timeout=3) == 0, tail[-400:]
            if menus:
                entries = map(json.loads, history.read_text().splitlines())
                plans = [e["data"] for e in entries if e.get("customType") == "tahabakhit:plan:v1"]
                assert len(plans) == 2 and plans[-1]["phase"] == "saved", plans
                assert plans[-1]["plan"] == "Initial proposal revised", plans
            if full:
                assert b"\x1b[?1049l" in tail
                assert b"sample-44" in ANSI.sub(b"", tail)
            print(mode, "resume, legacy stamp, input modes, resize and exit OK")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            os.close(master)


if __name__ == "__main__":
    paths = [Path(p).resolve() for p in sys.argv[1:]] or [ROOT / "packages/pi-ui"]
    for variant in ["regular", "fullscreen"]:
        check(variant, paths)
