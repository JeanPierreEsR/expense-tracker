// Speed audit (2026-12-16): every place in the app's code that answers a tap or a pick, listed from the code itself, so a sweep can
// prove it ran each one (Chrome's code coverage). Writes tests/speed-audit/out/inventory.json.
//   node tests/speed-audit/inventory.js
// Needs acorn (installed outside the repo, like Playwright): npm install --prefix ~/.expense-tracker-tools acorn acorn-walk
const fs = require("fs");
const path = require("path");
const os = require("os");
const req = (m) => { try { return require(m); } catch (e) { return require(path.join(os.homedir(), ".expense-tracker-tools/node_modules", m)); } };
const acorn = req("acorn");
const walk = req("acorn-walk");
const DOCS = path.join(__dirname, "..", "..", "docs");
const EVENTS = new Set(["click", "change", "input", "submit", "keydown", "pointerup", "pointerdown", "touchend", "touchstart"]);
const ON_PROPS = { onclick: "click", onchange: "change", oninput: "input", onsubmit: "submit", onkeydown: "keydown" };
const files = fs.readFileSync(path.join(DOCS, "index.html"), "utf8").match(/<script src="([a-z\-]+\.js)/g).map((s) => s.replace('<script src="', ""));
const items = [];
const unresolved = [];
// pass 1: every named function (declaration, or const x = () => / function), by name, so "addEventListener('click', showX)" resolves
const declared = {};
const parsed = {};
for (const file of files) {
  // INVENTORY_SRC=<dir>: read the files as the test server served them (it rewrites a web address in app.js, which moves offsets)
  const served = process.env.INVENTORY_SRC && path.join(process.env.INVENTORY_SRC, file);
  const src = fs.readFileSync(served && fs.existsSync(served) ? served : path.join(DOCS, file), "utf8");
  const ast = acorn.parse(src, { ecmaVersion: "latest", sourceType: "script", locations: true, allowHashBang: true });
  parsed[file] = { src, ast };
  walk.simple(ast, {
    FunctionDeclaration(n) { if (n.id) (declared[n.id.name] = declared[n.id.name] || []).push({ file, fn: n }); },
    VariableDeclarator(n) { if (n.id.type === "Identifier" && n.init && /Function/.test(n.init.type)) (declared[n.id.name] = declared[n.id.name] || []).push({ file, fn: n.init }); }
  });
}
for (const file of files) {
  const { src, ast } = parsed[file];
  const text = (n) => src.slice(n.start, n.end).replace(/\s+/g, " ").slice(0, 120);
  // enclosing named function of every node: walk ancestors
  const add = (event, targetNode, fn, anc) => {
    if (fn && fn.type === "Identifier") {
      const d = (declared[fn.name] || []).find((x) => x.file === file) || (declared[fn.name] || [])[0];
      if (!d) { unresolved.push(`${file}:${fn.loc.start.line} ${event} ${fn.name}`); return; }
      const key = `${d.file}:${d.fn.loc.start.line}`;
      const known = items.find((i) => i.id === key);
      if (known) { known.alsoFrom = (known.alsoFrom || []).concat(`${file}:${fn.loc.start.line}`); return; }
      const src2 = parsed[d.file].src;
      const body = d.fn.body.type === "BlockStatement" ? (d.fn.body.body[0] || d.fn.body) : d.fn.body;
      items.push({ id: key, file: d.file, line: d.fn.loc.start.line, event, target: targetNode ? text(targetNode) : "", in: fn.name, byName: true,
        fnStart: d.fn.start, fnEnd: d.fn.end, bodyStart: body.start, bodyEnd: body.end, branches: [], from: `${file}:${fn.loc.start.line}` });
      return;
    }
    if (!fn || !/Function/.test(fn.type)) { if (fn) unresolved.push(`${file}:${fn.loc.start.line} ${event} ${fn.type}`); return; }
    const names = anc.filter((a) => a.type === "FunctionDeclaration" && a.id).map((a) => a.id.name);
    const body = fn.body.type === "BlockStatement" ? (fn.body.body[0] || fn.body) : fn.body;
    const it = { id: `${file}:${fn.loc.start.line}`, file, line: fn.loc.start.line, event, target: targetNode ? text(targetNode) : "", in: names[names.length - 1] || "(top level)",
      fnStart: fn.start, fnEnd: fn.end, bodyStart: body.start, bodyEnd: body.end, branches: [] };
    // delegated branches: if (… closest("x") / matches("x") / .id === "x" …) { … } inside the handler
    walk.simple(fn.body, {
      IfStatement(n) {
        const t = src.slice(n.test.start, n.test.end);
        if (/closest\(|matches\(|\.id ===|dataset\.|classList\.contains\(/.test(t) && n.consequent) {
          const c = n.consequent.type === "BlockStatement" ? (n.consequent.body[0] || n.consequent) : n.consequent;
          it.branches.push({ line: n.loc.start.line, test: t.replace(/\s+/g, " ").slice(0, 100), start: c.start, end: c.end });
        }
      }
    });
    items.push(it);
  };
  walk.ancestor(ast, {
    CallExpression(n, _s, anc) {
      const c = n.callee;
      if (c.type === "MemberExpression" && !c.computed && c.property.name === "addEventListener" && n.arguments[0] && n.arguments[0].type === "Literal" && EVENTS.has(n.arguments[0].value)) {
        let fn = n.arguments[1];
        add(n.arguments[0].value, c.object, fn, anc);
      }
    },
    AssignmentExpression(n, _s, anc) {
      const l = n.left;
      if (l.type === "MemberExpression" && !l.computed && ON_PROPS[l.property.name]) add(ON_PROPS[l.property.name], l.object, n.right, anc);
    }
  });
}
// tappable things written in the page itself
const html = fs.readFileSync(path.join(DOCS, "index.html"), "utf8");
const htmlTaps = [...html.matchAll(/<(button|a|select|input|textarea|label)\b([^>]*)>/g)].map((m) => {
  const id = (m[2].match(/\bid="([^"]+)"/) || [])[1] || "";
  const type = (m[2].match(/\btype="([^"]+)"/) || [])[1] || "";
  return { tag: m[1], id, type, dataClick: (m[2].match(/data-click="([^"]+)"/) || [])[1] || "" };
}).filter((t) => !(t.tag === "input" && t.type === "hidden"));
const out = path.join(__dirname, "out");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(process.env.INVENTORY_OUT || path.join(out, "inventory.json"), JSON.stringify({ made: new Date().toISOString(), files, handlers: items, unresolved, htmlTaps }, null, 1));
const byEvent = {}; items.forEach((i) => (byEvent[i.event] = (byEvent[i.event] || 0) + 1));
console.log("unresolved", unresolved.length, unresolved.slice(0, 8));
console.log("handlers", items.length, byEvent, "delegated branches", items.reduce((s, i) => s + i.branches.length, 0), "html taps", htmlTaps.length, "with id", htmlTaps.filter((t) => t.id).length);
