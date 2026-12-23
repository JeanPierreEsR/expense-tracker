#!/usr/bin/env python3
"""
Mac Mini OCR helper for the expense tracker's Telegram receipt photos.

The bot queues any receipt photo that Google's free OCR refuses. This script
(run every ~30 s by launchd) asks the Apps Script API for queued jobs, reads
each image with Tesseract (free, local — the image never goes to a third
party), and posts the recognised text back. The server then does the same
parsing and pending-entry creation it does for Google's text.

Needs: `brew install tesseract`, the Spanish model in ./tessdata, and a
config.json next to this file: {"api_url": "...", "helper_key": "..."} (or the older
"access_code" instead of "helper_key").
Outbound HTTPS only — nothing on the Mac is exposed to the internet.
"""
import base64, json, os, re, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(HERE, 'config.json')))
TESSERACT = '/opt/homebrew/bin/tesseract'
ENV = dict(os.environ, TESSDATA_PREFIX=os.path.join(HERE, 'tessdata'))
# Different layout modes read different parts of a receipt best: 11 (sparse)
# catches the big stylised amount, 3 (auto) and 6 (block) catch the rest.
# The server's parser reads the joined text, first match wins. ocr() also adds
# two passes on each of several shrunk copies (see SMALL_WIDTHS).
PSM_MODES = ['11', '3', '6']
SMALL_WIDTHS = [320, 360, 420, 480]


def call(action, payload=None, tries=4):
    """POST to the Apps Script API. Google sometimes answers with an empty or
    HTML body (cold start, rate limit, dropped connection), so retry a few
    times before giving up."""
    # The helper's own key (menu item 25 in the sheet) is good only for reading
    # receipt photos; the access code still works until sessions are required.
    auth = {'helperKey': CFG['helper_key']} if CFG.get('helper_key') else {'accessCode': CFG['access_code']}
    body = json.dumps(dict(auth, action=action, payload=payload or {}))
    last = 'no response'
    for attempt in range(tries):
        if attempt:
            time.sleep(3 * attempt)
        out = subprocess.run(
            ['curl', '-sL', '--max-time', '90', '-H', 'Content-Type: text/plain', '--data-binary', '@-', CFG['api_url']],
            input=body.encode('utf-8'), capture_output=True)
        text = out.stdout.decode('utf-8', 'replace')
        try:
            res = json.loads(text)
        except ValueError:
            last = 'bad reply (curl %s): %s' % (out.returncode, text[:60].strip() or 'empty')
            continue
        if not res.get('ok'):
            raise RuntimeError(res.get('error') or 'API error')
        return res.get('data')
    raise RuntimeError(last)


def shrunk_copy(path, width=420):
    """A small copy of the image (macOS's built-in `sips`, nothing to install).
    Tesseract often cannot read the huge stylised amount on a Yape/Plin screen at
    full size ("S/ 4" comes out as noise) but reads it at about this width."""
    out = '%s.small%d.png' % (path, width)
    r = subprocess.run(['/usr/bin/sips', '--resampleWidth', str(width), path, '--out', out],
                       capture_output=True)
    return out if r.returncode == 0 and os.path.exists(out) else None


def read_pass(path, psm):
    """One Tesseract pass: its text, with the raised "S/" of a big amount put back
    where the reader turned it into a digit (see fix_raised_prefix)."""
    with tempfile.TemporaryDirectory() as d:
        base = os.path.join(d, 'out')
        subprocess.run([TESSERACT, path, base, '-l', 'spa', '--psm', psm, 'txt', 'makebox'],
                       capture_output=True, env=ENV)
        parts = []
        for ext in ('.txt', '.box'):
            try:
                with open(base + ext, encoding='utf-8', errors='replace') as f:
                    parts.append(f.read())
            except OSError:
                parts.append('')
    return fix_raised_prefix(parts[0], parts[1])


def fix_raised_prefix(text, boxes):
    """Yape prints a small raised "S/" before a big amount, and Tesseract often
    reads it as a digit stuck to it ("S/ 23.40" -> "123.40"). The text alone
    cannot tell that from a real 123.40, but the position can: the foot of the
    "S/" sits well above the foot of the real digits. Leading digits that are
    raised like that are written back as "S/ "; anything else is left alone."""
    chars = []
    for line in boxes.splitlines():
        p = line.rsplit(' ', 5)  # char left bottom right top page (y grows upwards)
        if len(p) == 6 and all(n.lstrip('-').isdigit() for n in p[1:]):
            chars.append((p[0], int(p[1]), int(p[2]), int(p[4])))
    runs, run = [], []
    for c in chars + [('', 0, 0, 0)]:
        # a run goes on while the characters move right and share the same line
        if run and not (c[0] and c[0] in '0123456789.,' and c[1] > run[-1][1]
                        and c[2] < max(r[3] for r in run) and c[3] > min(r[2] for r in run)):
            runs.append(run)
            run = []
        if c[0] and (c[0].isdigit() or (run and c[0] in '.,')):
            run.append(c)
    for run in runs:
        digits = [c for c in run if c[0].isdigit()]
        if len(digits) < 2:
            continue
        last = digits[-1]  # always a real digit of the amount
        height = last[3] - last[2]
        n = 0
        while n < 2 and n < len(run) - 1 and run[n][0].isdigit() and run[n][2] - last[2] > 0.15 * height:
            n += 1
        rest = ''.join(c[0] for c in run[n:])
        # Only when every digit left stands on the same foot as the last one.
        if not n or not re.match(r'\d', rest) or any(
                abs(c[2] - last[2]) > 0.1 * height for c in run[n:] if c[0].isdigit()):
            continue
        whole = ''.join(c[0] for c in run)
        text = re.sub(r'(?m)^(\s*)' + re.escape(whole) + r'(?=\s|$)',
                      lambda m: m.group(1) + 'S/ ' + rest, text, count=1)
    return text


def ocr(path):
    texts = []
    for psm in PSM_MODES:
        texts.append(read_pass(path, psm))
    # Extra passes on shrunk copies, for the big amount. If one fails the
    # rest is still sent. Several widths, because at full size Tesseract
    # often misreads the big digits ("S/53.35" as "55.55" or "553.35") while
    # copies about 320-480 px wide read them right: their votes now outnumber
    # the full-size ones (owner's Plin, 2026-12-15).
    for width in SMALL_WIDTHS:
        small = shrunk_copy(path, width)
        if not small:
            continue
        try:
            for psm in ('6', '11'):
                texts.append(read_pass(small, psm))
        finally:
            os.unlink(small)
    # form feed between passes: the server reads each pass on its own and votes
    return '\n\f\n'.join(texts)


def main():
    for job in call('listPhotoJobs') or []:
        try:
            img = call('getPhotoJob', {'id': job['id']})
            ext = '.png' if 'png' in img['mime'] else '.jpg'
            with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as f:
                f.write(base64.b64decode(img['base64']))
                path = f.name
            try:
                text = ocr(path)
            finally:
                os.unlink(path)
            call('submitPhotoJobText', {'id': job['id'], 'text': text})
            print('done', job['id'])
        except Exception as e:  # report and carry on with the next job
            print('failed', job['id'], e, file=sys.stderr)
            try:
                call('failPhotoJob', {'id': job['id'], 'error': str(e)[:80]})
            except Exception:
                pass


if __name__ == '__main__':
    main()
