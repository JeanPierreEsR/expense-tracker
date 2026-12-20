#!/usr/bin/env python3
"""
How long each step of the 15-minute timer run takes, over its last 24 runs. Read-only, on the owner's copy.

Usage:   tools/timer-steps.py
  Asks the read-only backend action `listAutomationTimings` with the Mac helper's key from ~/expense-tracker-ocr/config.json (api_url +
  helper_key; override the file with env RULE_TWIN_CONFIG). It changes nothing. The answer holds step names and milliseconds only.
  Prints, per step: how many runs it ran in, its average and its worst time; then how many runs had steps with nothing to do ("quiet")
  or moved to the next run after the 4-minute budget ("deferred"), and the longest runs.
"""
import json, os, subprocess, sys


def call(cfg):
    body = json.dumps({"helperKey": cfg["helper_key"], "action": "listAutomationTimings", "payload": {}})
    last = "no response"
    for _ in range(3):
        out = subprocess.run(["curl", "-sL", "--max-time", "120", "-H", "Content-Type: text/plain", "--data-binary", "@-", cfg["api_url"]],
                             input=body.encode("utf-8"), capture_output=True)
        try:
            res = json.loads(out.stdout.decode("utf-8", "replace"))
        except ValueError:
            last = "bad reply (curl %s)" % out.returncode
            continue
        if not res.get("ok"):
            raise RuntimeError(res.get("error") or "API error")
        return res["data"]
    raise RuntimeError(last)


def render(runs):
    if not runs:
        return ["No timer run recorded yet."]
    steps = {}
    for r in runs:
        for name, ms in (r.get("steps") or {}).items():
            steps.setdefault(name, []).append(ms)
    lines = ["Timer steps over the last %d runs (%s to %s)" % (len(runs), runs[0].get("at", "?")[:16], runs[-1].get("at", "?")[:16]), ""]
    lines.append("  %-24s %5s %9s %9s" % ("step", "runs", "average", "worst"))
    for name, times in sorted(steps.items(), key=lambda kv: -max(kv[1])):
        lines.append("  %-24s %5d %8.1fs %8.1fs" % (name, len(times), sum(times) / len(times) / 1000.0, max(times) / 1000.0))
    quiet = sum(1 for r in runs if r.get("quiet"))
    deferred = [r for r in runs if r.get("deferred")]
    lines.append("")
    lines.append("Runs with steps that had nothing to do: %d" % quiet)
    lines.append("Runs that moved steps to the next run (4-minute budget): %d%s" % (
        len(deferred), ("  e.g. " + ", ".join(deferred[-1]["deferred"])) if deferred else ""))
    longest = sorted(runs, key=lambda r: -(r.get("total") or 0))[:3]
    lines.append("Longest runs: " + ", ".join("%s %.0fs" % (r.get("at", "?")[:16], (r.get("total") or 0) / 1000.0) for r in longest))
    return lines


def main():
    cfg_path = os.environ.get("RULE_TWIN_CONFIG") or os.path.expanduser("~/expense-tracker-ocr/config.json")
    try:
        with open(cfg_path, encoding="utf-8") as f:
            cfg = json.load(f)
        if not cfg.get("helper_key") or not cfg.get("api_url"):
            raise RuntimeError("config.json has no api_url / helper_key")
        runs = call(cfg)
    except Exception as e:  # noqa: BLE001 - one plain message, exit code 2
        print("Could not get an answer: %s" % e, file=sys.stderr)
        sys.exit(2)
    print("\n".join(render(runs)))


if __name__ == "__main__":
    main()
