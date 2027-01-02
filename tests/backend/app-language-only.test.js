// Nothing on screen may follow the PHONE's language instead of the app's (owner, 2027-01-02: the month box of the rate window did).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const docs = path.join(__dirname, "../../docs");
const read = (f) => fs.readFileSync(path.join(docs, f), "utf8");
const scripts = fs.readdirSync(docs).filter((f) => f.endsWith(".js"));

test("no month / week / time box of the phone", () => {
  ["index.html", ...scripts].forEach((f) => {
    assert.ok(!/<input[^>]*type="(month|week|time|datetime-local)"/.test(read(f)), f + ": use the app's own picker (openPeriodGrid_, dressDateInput_)");
  });
});
test("no phone dialog and no phone validation bubble", () => {
  scripts.forEach((f) => assert.ok(!/window\.(prompt|alert|confirm)\(/.test(read(f)), f + ": use askConfirmApp_ / showAppMessage_"));
  (read("index.html").match(/<form\b[^>]*>/g) || []).forEach((form) => assert.match(form, /\bnovalidate\b/));
});
test("every date box opens the app's calendar: the real box takes no tap and no focus", () => {
  const app = read("app.js"), dress = app.slice(app.indexOf("function dressDateInput_("), app.indexOf("function repaintDateInputs_("));
  assert.match(dress, /openDateRangePicker_\(\{ single: true/);
  assert.match(dress, /input\.tabIndex = -1/);
  assert.match(read("style.css"), /input\.date-dressed \{ pointer-events: none;/);
});
