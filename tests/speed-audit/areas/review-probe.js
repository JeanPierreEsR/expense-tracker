const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "reviewprobe", copy: "owner", port: 4322 });
  const s = await R.open(copy);
  try {
    await s.start();
    const p = s.page;
    await s.tap('.nav-btn[data-screen="overview"]', "ov");
    await s.tap("#add-balance-btn", "add");
    console.log(await p.evaluate(() => JSON.stringify([...document.querySelectorAll("#balance-account-picker option")].map(o => o.value.slice(0,6) + ":" + o.textContent), meta.paymentMethods.filter(x=>inprocBankKnown_(x)).map(x=>[x.id.slice(0,6),x.nickname,x.hidden]))));
    console.log(await p.evaluate(() => JSON.stringify([document.getElementById("balance-account-picker-wrap").hidden, document.getElementById("inproc-open-btn").hidden])));
  } finally { await s.done("reviewprobe"); copy.stop(); }
})();
