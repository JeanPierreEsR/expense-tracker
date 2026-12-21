// Screen reader basics (testers 2.110, 2026-12-21; private spec specs/design-system.md): every red form error line is an alert, so
// a screen reader reads it out the moment it appears. A static check of the page and of the error lines the app builds itself,
// so a new one cannot ship without it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const DOCS = path.join(__dirname, "..", "..", "docs");
const html = fs.readFileSync(path.join(DOCS, "index.html"), "utf8");
const app = fs.readFileSync(path.join(DOCS, "app.js"), "utf8");

// (the class itself, not one that only ends in it, like "state-error-text")
const errorTags = (text) => [...text.matchAll(/<[a-z]+\b[^>]*\bclass="(?:[^"]*\s)?error-text(?:\s[^"]*)?"[^>]*>/g)].map((m) => m[0]);

test("every .error-text line in index.html is role=\"alert\"", () => {
  const tags = errorTags(html);
  assert.ok(tags.length > 50, "the page's error lines were found");
  const bad = tags.filter((t) => !/\brole="alert"/.test(t));
  assert.deepEqual(bad, [], "add role=\"alert\" to these error lines (and write them with formError_ to mark the refused box)");
});

test("every .error-text line the app builds in its markup is role=\"alert\"", () => {
  const bad = errorTags(app).filter((t) => !/\brole="alert"/.test(t));
  assert.deepEqual(bad, [], "add role=\"alert\" to these error lines");
});
