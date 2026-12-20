// Lane H part 8: More: bank emails, tags, accounts card, feedback, language
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4372, tag: "more", sections: {
  bankEmails: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await T("#more-bank-mail-btn", "r2 More: open Bank emails");
    await sleep(1200); await c.shot("be");
    await T("#be-unread-link", "r2 Bank emails: N unread bank e-mails link"); await sleep(600);
    c.log("unread link/hide/toggle", await vis(".be-unread-hide"));
    if (await vis(".be-unread-hide")) { await T(".be-unread-hide >> nth=0", "r2 Bank emails: hide an unread row"); await sleep(900); }
    if (await vis("#be-unread-hidden-toggle")) { await T("#be-unread-hidden-toggle", "r2 Bank emails: Show N hidden"); await sleep(600); }
    const n = await p.locator("#be-groups summary").count();
    c.log("group summaries", n);
    for (let i = 0; i < Math.min(n, 7); i++) {
      await T(`#be-groups summary >> nth=${i}`, "r2 Bank emails: open a group"); await sleep(500);
      if (await vis("#be-groups details[open] .be-why-opt[data-why=other]")) { await T("#be-groups details[open] .be-why-opt[data-why=other] >> nth=0", "r2 Bank emails: Other choice"); await sleep(600); break; }
    }
  },
  tags: async (c) => {
    const { T, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await p.evaluate(() => { const b = document.getElementById("be-back-btn"); if (b && b.checkVisibility()) b.click(); }); await sleep(400);
    await T("#more-categories-btn", "r2 More: open Categories & tags"); await sleep(900);
    await c.shot("cats");
    await T("#tags-fold-toggle", "r2 Categories: open the Tags part"); await sleep(700);
    await T("#categories-edit-btn", "r2 Categories: pencil (Edit)"); await sleep(500); await c.shot("tags");
    if (!(await vis("#tags-manage-list"))) { await T("#tags-fold-toggle", "r2 Categories: open the Tags part (in Edit)"); await sleep(700); }
    c.log("tags html", await p.evaluate(() => (document.getElementById("tags-list") || {}).innerHTML.slice(0, 300)), await vis("#tags-list"));
    const rows = p.locator("#tags-manage-list .recurring-row");
    c.log("tag rows", await rows.count(), await p.evaluate(() => [...document.querySelectorAll("#tags-list .more-list-item")].map((e) => e.textContent.trim().slice(0, 15)).join("|")));
    const n = await rows.count();
    for (let i = 0; i < n; i++) { if (!/Annual/i.test(await rows.nth(i).textContent())) { await T((pg) => rows.nth(i), "r2 Categories Edit: tap a tag row"); break; } }
    await T("#categories-edit-btn", "r2 Categories: pencil off").catch(() => {});
  },
  accounts: async (c) => {
    const { T, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await p.evaluate(() => { const b = document.getElementById("categories-back-btn"); if (b && b.checkVisibility()) b.click(); }); await sleep(400);
    await T("#more-accounts-btn", "r2 More: open Accounts"); await sleep(1000); await c.shot("acc");
    c.log("suggest card", await vis("#accounts-suggest-card"), await p.locator("#accounts-suggest-card .acur-ticks input").count());
    if (await vis("#accounts-suggest-card .acur-ticks input")) { await T("#accounts-suggest-card .acur-ticks input >> nth=0", "r2 Accounts: tick a suggested currency"); }
    if (await vis("#accounts-suggest-card button.add-inline")) await T("#accounts-suggest-card button.add-inline >> nth=-1", "r2 Accounts: Not now");
  },
  feedback: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    c.log("feedback row", await vis("#more-feedback-btn, #more-feedback-privacy-btn"));
  },
}});
