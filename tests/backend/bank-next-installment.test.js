// The loan screen's "Pay installment n" button needs the number of the next unpaid installment in the loan's schedule summary.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

test("the schedule summary names the next unpaid installment, and moves on after one is paid", () => {
  const { rt, data } = freshApp({ entries: 5 });
  const pm = data.pms[3];
  const res = rt.api("saveBankLoan", { friend_name: "Next Bank", amount: 200, currency: "PEN", date: "2031-01-02", payment_method_id: pm.id,
    installments: [1, 2].map((m) => ({ due_date: `2031-0${m + 1}-05`, principal: 100, interest: 5, fees: 1 })) });
  const sched = () => rt.api("getFriendLoanDetail", { friendId: res.loan.friend_id }).find((l) => l.id === res.loan.id).schedule;
  assert.equal(sched().next_number, 1);
  rt.api("recordInstallment", { id: res.installments[0].id, date: "2031-02-05", payment_method_id: pm.id, principal: 100, interest: 5, fees: 1 });
  assert.equal(sched().next_number, 2);
  assert.equal(sched().paid, 1);
});
