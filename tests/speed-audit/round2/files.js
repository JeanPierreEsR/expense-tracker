// Speed audit round 2: made-up statement files the first round never had.
//   lockedPdf(rows, password) — a PDF that asks for a password (the standard PDF lock, 40-bit RC4, revision 2: what pdf.js and banks'
//                              older statements use). rows like tests/journey/files.js pdf(): [[{x, str}, …], …].
//   ambiguousCsv(n)           — every date could be day/month or month/day (the "how are dates written?" question).
//   transferCsv()             — lines worded like transfers to an investment platform.
const crypto = require("crypto");

const PAD = Buffer.from("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A", "hex");
const md5 = (...parts) => crypto.createHash("md5").update(Buffer.concat(parts)).digest();
function rc4(key, data) {
  const S = [...Array(256).keys()];
  for (let i = 0, j = 0; i < 256; i++) { j = (j + S[i] + key[i % key.length]) & 255; [S[i], S[j]] = [S[j], S[i]]; }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255; j = (j + S[i]) & 255; [S[i], S[j]] = [S[j], S[i]];
    out[n] = data[n] ^ S[(S[i] + S[j]) & 255];
  }
  return out;
}
const padPw = (pw) => Buffer.concat([Buffer.from(pw, "latin1"), PAD]).subarray(0, 32);

function lockedPdf(rows, password, ownerPassword = "audit-owner") {
  const P = -4, id0 = crypto.randomBytes(16);
  const O = rc4(md5(padPw(ownerPassword)).subarray(0, 5), padPw(password));
  const key = md5(padPw(password), O, Buffer.from([P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >>> 24) & 255]), id0).subarray(0, 5);
  const U = rc4(key, PAD);
  const objKey = (n) => md5(key, Buffer.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, 0])).subarray(0, 10);
  const esc = (s) => String(s).replace(/[\\()]/g, (c) => "\\" + c);
  const objs = [];   // { dict, stream? } (latin1)
  const add = (o) => { objs.push(o); return objs.length; };
  const font = add({ dict: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" });
  const PER_PAGE = 46, pages = [];
  for (let i = 0; i < rows.length; i += PER_PAGE) pages.push(rows.slice(i, i + PER_PAGE));
  const pagesId = objs.length + 1 + pages.length * 2;
  const kids = [];
  pages.forEach((pr) => {
    let stream = "";
    pr.forEach((cells, r) => { const y = 800 - r * 16; cells.filter((c) => c && String(c.str).trim()).forEach((c) => { stream += `BT /F1 9 Tf ${c.x} ${y} Td (${esc(c.str)}) Tj ET\n`; }); });
    const content = add({ stream: Buffer.from(stream, "latin1") });
    kids.push(add({ dict: `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>` }));
  });
  add({ dict: `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>` });
  const catalog = add({ dict: `<< /Type /Catalog /Pages ${pagesId} 0 R >>` });
  const enc = add({ dict: `<< /Filter /Standard /V 1 /R 2 /O <${O.toString("hex")}> /U <${U.toString("hex")}> /P ${P} >>` });
  const chunks = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let size = chunks[0].length;
  const offsets = [];
  const push = (b) => { chunks.push(b); size += b.length; };
  objs.forEach((o, i) => {
    const n = i + 1;
    offsets.push(size);
    if (o.stream) {
      const data = rc4(objKey(n), o.stream);   // the lock: every stream encrypted with its own key (the dictionaries hold no strings)
      push(Buffer.from(`${n} 0 obj\n<< /Length ${data.length} >>\nstream\n`, "latin1")); push(data); push(Buffer.from("\nendstream\nendobj\n", "latin1"));
    } else push(Buffer.from(`${n} 0 obj\n${o.dict}\nendobj\n`, "latin1"));
  });
  const xref = size;
  push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("")
    + `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Encrypt ${enc} 0 R /ID [<${id0.toString("hex")}> <${id0.toString("hex")}>] >>\nstartxref\n${xref}\n%%EOF\n`, "latin1"));
  return Buffer.concat(chunks);
}

function ambiguousCsv(n = 12) {
  const lines = ["Date,Description,Amount"];
  for (let i = 0; i < n; i++) { const d = 1 + (i % 12), m = 1 + ((i * 5) % 12); lines.push(`${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/2026,Audit shop ${i + 1},-${(10 + i * 3.17).toFixed(2)}`); }
  return { name: "audit-ambiguous-dates.csv", mimeType: "text/csv", buffer: Buffer.from(lines.join("\n")) };
}

function transferCsv() {
  const lines = ["Date,Description,Amount", "2026-11-03,TRANSFERENCIA A CUENTA 5555,-500.00", "2026-11-10,TRANSFERENCIA A CUENTA 5555,-250.00", "2026-11-12,Audit market,-42.10", "2026-11-20,TRANSFERENCIA DE CUENTA 5555,300.00"];
  return { name: "audit-transfers.csv", mimeType: "text/csv", buffer: Buffer.from(lines.join("\n")) };
}

module.exports = { lockedPdf, ambiguousCsv, transferCsv, rc4, md5 };
