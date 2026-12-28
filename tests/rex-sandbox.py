"""Re-enter an opt-in Rex test with only loopback, test inputs and native runtimes."""
from pathlib import Path
import shutil
import socket
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def isolated(test, binary, pi=None):
    target = "/opt/bin/" + binary
    if sys.argv[1:] == ["--inside"]:
        if {name for _, name in socket.if_nameindex()} != {"lo"} or not Path(target).is_file():
            raise SystemExit("An isolated network and fixture filesystem are required.")
        return True

    cli = shutil.which(binary)
    if not cli:
        raise SystemExit(f"Requires {binary} on PATH.")
    env = dict(PATH="/opt/bin:/usr/bin:/bin", HOME="/home/fixture", LANG="C.UTF-8", TERM="xterm-256color")
    mounts = []
    if binary == "freehand":
        # The uv entry point is a script. Mount only its venv and the Python
        # distribution at the paths used by the shebang and interpreter link.
        venv = Path(cli).resolve().parents[1]
        python = venv / "bin/python"
        if venv.name != "freehand-ai" or not (venv / "pyvenv.cfg").is_file() or not python.is_symlink():
            raise SystemExit("Requires the FreeHand uv tool environment.")
        mounts += ["--ro-bind", venv, venv]
        if not python.resolve().is_relative_to("/usr"):
            target_python = python.readlink().parents[1]
            if not target_python.is_absolute() or not target_python.name.startswith("cpython-"):
                raise SystemExit("Expected a uv-managed Python distribution.")
            mounts += ["--ro-bind", target_python.resolve(), target_python]
    if pi is not None:
        if not pi.is_file() or pi.name != "cli.js" or pi.parents[4].name != "node_modules":
            raise SystemExit("Set PI_TEST_CLI to a Pi Node installation.")
        mounts += ["--ro-bind", pi.parents[4], "/opt/node_modules",
                   "--ro-bind", ROOT / "packages/pi-rex", "/fixture/packages/pi-rex"]
        env["PI_TEST_CLI"] = "/opt/node_modules/.bin/pi"
    policy = "/etc/" + ("claude-code" if binary == "claude" else binary)
    subprocess.run(["bwrap", "--unshare-all", "--die-with-parent", "--new-session",
                    "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin",
                    "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib", "/lib64",
                    "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--dir", env["HOME"],
                    "--ro-bind-try", policy, policy, "--ro-bind", Path(cli).resolve(), target, *mounts,
                    "--ro-bind", ROOT / "tests", "/fixture/tests", "--chdir", "/fixture", "--",
                    "python3", "tests/" + Path(test).name, "--inside"], env=env, check=True, timeout=60)
    return False
