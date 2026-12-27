#!/usr/bin/env python3
"""Writes docs/setup/backend.json: the backend code friends install and update from, served by our own site.

Why: the setup page used to ask GitHub's API for it, which allows about 60 anonymous requests an hour per internet
connection; on a shared Wi-Fi or mobile network that runs out and "Update my app" failed with "HTTP 403" (2026-12-27).

  tools/backend-bundle.py <repo folder> <commit> <output file>

The code is read from git at <commit> (the pin), never from the files on disk. Run by promote.sh; never edit the output by hand.
"""
import json
import subprocess
import sys


def git(repo, *args):
    return subprocess.run(["git", "-C", repo, *args], check=True, capture_output=True).stdout.decode("utf-8")


def main():
    repo, commit, out = sys.argv[1:4]
    ref = git(repo, "rev-parse", "--verify", commit + "^{commit}").strip()
    # Same choice as the page's GitHub path: the .gs files directly in backend/.
    paths = [p for p in git(repo, "ls-tree", "--name-only", "-z", ref, "backend/").split("\0") if p.endswith(".gs")]
    if not paths:
        sys.exit("no backend files at " + ref)
    files = [{"name": p[len("backend/"):-len(".gs")], "source": git(repo, "show", ref + ":" + p)} for p in sorted(paths)]
    # One file per line, so git stores only the lines that changed between promotes.
    body = ",\n".join(json.dumps(f, ensure_ascii=False) for f in files)
    with open(out, "w", encoding="utf-8", newline="") as fh:
        fh.write('{"ref": "%s", "count": %d, "files": [\n%s\n]}\n' % (ref, len(files), body))
    print("%d files at %s" % (len(files), ref[:7]))


if __name__ == "__main__":
    main()
