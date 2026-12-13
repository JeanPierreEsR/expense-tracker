#!/usr/bin/env python3
"""
Which banks e-mail a PURCHASE at a card company (paying a card bill with a debit card)? Read-only, on the owner's REAL mailbox.

Usage:   tools/card-payment-count.py [DAYS]     default 90 (1-90)
  Asks the read-only backend action `cardPaymentCount` with the Mac helper's key from ~/expense-tracker-ocr/config.json (api_url + helper_key;
  override the file with env RULE_TWIN_CONFIG). Only the OWNER's copy answers; it changes nothing.
  For each card company in the rule pack's `cardPayments` list (Diners when the pack has none), one line per bank sender: purchases whose shop
  has the card company's words, e-mails a code rule already ignores as such a payment, and other e-mails that only mention the words.
  The answer holds no amount, name or number.
"""
import json, os, subprocess, sys


def call(cfg, days):
    body = json.dumps({"helperKey": cfg["helper_key"], "action": "cardPaymentCount", "payload": {"days": days}})
    last = "no response"
    for _ in range(3):
        out = subprocess.run(["curl", "-sL", "--max-time", "300", "-H", "Content-Type: text/plain", "--data-binary", "@-", cfg["api_url"]],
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


def render(data):
    lines = ["Purchases at a card company over the last %d days (%s)" % (data["days"], "list from the rule pack" if data["fromPack"] else "no list in the pack: Diners")]
    for c in data["cards"]:
        lines.append("  %s (shop words: %s)" % (c["bank"], ", ".join(c["words"])))
        if not c["rows"]:
            lines.append("    no e-mail from any bank sender mentions it")
        for r in sorted(c["rows"], key=lambda r: (-r["purchases"], -r["ignoredByCode"], r["bank"])):
            rules = ", ".join("%s %d" % (k, v) for k, v in sorted(r["rules"].items()))
            lines.append("    %-16s %-44s purchases %3d | ignored by code %3d | other %3d%s" % (
                r["bank"], r["sender"], r["purchases"], r["ignoredByCode"], r["other"], ("  [" + rules + "]") if rules else ""))
    return lines


def main():
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 90
    cfg_path = os.environ.get("RULE_TWIN_CONFIG") or os.path.expanduser("~/expense-tracker-ocr/config.json")
    try:
        with open(cfg_path, encoding="utf-8") as f:
            cfg = json.load(f)
        if not cfg.get("helper_key") or not cfg.get("api_url"):
            raise RuntimeError("config.json has no api_url / helper_key")
        data = call(cfg, days)
    except Exception as e:  # noqa: BLE001 - one plain message, exit code 2
        print("Could not get an answer: %s" % e, file=sys.stderr)
        sys.exit(2)
    print("\n".join(render(data)))


if __name__ == "__main__":
    main()
