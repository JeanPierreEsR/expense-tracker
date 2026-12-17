// helpers for the loans sweep (probing + sweep)
const look = async (p, label) => {
  const out = await p.evaluate(() => {
    const vis = (e) => { const r = e.getClientRects(); return r.length && getComputedStyle(e).visibility !== "hidden"; };
    const bds = [...document.querySelectorAll(".currency-modal-backdrop")].filter((e) => !e.hidden && getComputedStyle(e).display !== "none");
    const top = bds.slice().sort((a, b) => (+getComputedStyle(b).zIndex || 0) - (+getComputedStyle(a).zIndex || 0) || (bds.indexOf(b) - bds.indexOf(a)))[0];
    const scr = (window.__lookRoot && document.querySelector(window.__lookRoot)) || top || document.querySelector(".screen.active, .screen:not([hidden])");
    const rows = scr ? [...scr.querySelectorAll("button, select, input, textarea, [role=button], .loan-row, .loan-detail-row-main, .money-queue-row, .history-row, .settlement-row")].filter(vis).map((e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + "." + String(e.className).trim().split(/\s+/).slice(0, 2).join(".") + " :: " + String(e.innerText || e.value || e.getAttribute("aria-label") || "").slice(0, 40).replace(/\n/g, " ")) : [];
    return { open: bds.map((e) => e.id), rows };
  });
  console.log("### " + label + " open=" + out.open.join(",")); console.log(out.rows.join("\n"));
};
module.exports = { look };
