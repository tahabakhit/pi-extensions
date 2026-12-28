"""Probe the proposed write boundary in a throwaway repo. No worker or write tool is enabled."""
import os
from pathlib import Path
import subprocess
import tempfile


def probe(root):
    # No inherited Git directory, index, templates, filters or hooks.
    env = dict(PATH=os.environ["PATH"], HOME=str(root), LANG="C", GIT_CONFIG_NOSYSTEM="1",
               GIT_CONFIG_GLOBAL=os.devnull, GIT_TEMPLATE_DIR=str(root / "empty"))
    (root / "empty").mkdir()

    def git(cwd, *args, patch=None, check=True, private=None):
        return subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
                               "-c", "user.email=fixture@example.invalid", *args], cwd=cwd,
                              env={**env, **(private or {})}, input=patch, text=True,
                              capture_output=True, timeout=5, check=check)

    parent, first, second = [root / name for name in ("parent", "first worker", "second worker")]
    parent.mkdir()
    git(parent, "init", "-q", "-b", "main")
    for name in ("change", "other"):
        (parent / name).write_text("before\n")
    git(parent, "add", ".")
    git(parent, "commit", "-qm", "synthetic")
    for path in (first, second):
        git(parent, "worktree", "add", "--detach", str(path), "HEAD")

    def identity(path):
        return git(path, "rev-parse", "--path-format=absolute", "--git-common-dir", "--git-dir",
                   "--show-toplevel", "HEAD").stdout.splitlines()

    common, admin, checkout, base = zip(*(identity(p) for p in (parent, first, second)))
    assert len(set(common)) == len(set(base)) == 1 and len(set(admin)) == len(set(checkout)) == 3
    alias = root / "alias"
    alias.symlink_to(first, target_is_directory=True)
    assert identity(alias) == identity(first)
    (first / "cross").symlink_to(second / "change")
    (first / "cross").write_text("crossed\n")
    assert (second / "change").read_text() == "crossed\n"
    (first / "cross").unlink()
    (second / "change").write_text("before\n")
    print("Reproduced: distinct linked worktrees do not contain direct writes via symlinks.")

    def proposal(path):
        return f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n-before\n+candidate\n"

    allowed = proposal("change")
    extra = allowed + proposal("other")
    git(first, "apply", "--check", "--index", "-", patch=extra)
    # Inspect the actual resulting changes, not the model's list of paths.
    objects = root / "scratch-objects"
    objects.mkdir()
    private = dict(GIT_INDEX_FILE=str(root / "scratch-index"), GIT_OBJECT_DIRECTORY=str(objects),
                   GIT_ALTERNATE_OBJECT_DIRECTORIES=str(Path(common[0]) / "objects"))
    git(first, "read-tree", base[0], private=private)
    git(first, "apply", "--cached", "-", patch=extra, private=private)
    delta = git(first, "diff", "--cached", "--raw", "-z", "--no-renames", base[0], private=private)
    assert delta.stdout.strip("\0").split("\0")[1::2] == ["change", "other"]
    for path in (first, second, parent):
        assert not git(path, "status", "--porcelain").stdout
    print("Reproduced: --check accepted an extra file; a private index exposed it without checkout changes.")

    (first / "change").write_text("drift\n")
    assert git(first, "apply", "--check", "--index", "-", patch=allowed, check=False).returncode != 0
    git(second, "apply", "--check", "--index", "-", patch=allowed)
    print("PASS: stale target rejected independently of the clean sibling.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        probe(Path(directory).resolve())
