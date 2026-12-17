const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "ovprobe", copy: process.env.COPY || "owner", port: 4323 });
  const s = await R.open(copy);
  try {
    await s.start();
    const p = s.page;
    await p.locator('.nav-btn[data-screen="overview"]').tap();
    await new Promise(r=>setTimeout(r,3000));
    await p.locator("#add-balance-btn").tap();
    await new Promise(r=>setTimeout(r,1500));
    console.log(await p.evaluate(()=>document.getElementById("balance-rows").innerHTML.slice(0,800)));
    console.log(await p.evaluate(()=>[...document.querySelectorAll("#balance-account-picker option")].map(o=>o.value+":"+o.textContent).join("|")));
    await p.screenshot({path:"/tmp/bal.png"});
    await p.locator("#balance-account-picker").selectOption({index:1});
    await new Promise(r=>setTimeout(r,1500));
    await p.locator(".balance-row-amount-input").first().fill("1500");
    await p.locator("#balance-save-btn").tap();
    await new Promise(r=>setTimeout(r,2500));
    console.log("ERR:", await p.evaluate(()=>document.getElementById("balance-form-error").textContent), await p.evaluate(()=>!document.getElementById("balance-modal-backdrop").hidden));
    console.log(await p.evaluate(()=>document.getElementById("balances-card").innerText.slice(0,300)));
  } finally { await s.done("ovprobe"); copy.stop(); }
})();
