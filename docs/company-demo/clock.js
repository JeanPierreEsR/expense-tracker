// The review copies' clock (owner, 2027-01-01): days added to today inside a review copy's worker, so a made-up person's first week is
// recorded day by day and "Go to the next day" moves the server too (the screens move theirs at the top of app.js, the same way).
// Dates made here are ordinary dates (same prototype), so nothing that checks "is this a date" notices.
(function (root) {
  "use strict";
  const Real = Date;
  let add = 0;
  function Shifted(...a) {
    const d = a.length ? new Real(...a) : new Real(Real.now() + add);
    return new.target ? d : new Real(Real.now() + add).toString();
  }
  Object.setPrototypeOf(Shifted, Real);
  Shifted.prototype = Real.prototype;
  Shifted.now = () => Real.now() + add;
  // days = 0 puts the real clock back.
  function shift(days) { add = (Number(days) || 0) * 86400000; root.Date = add ? Shifted : Real; }
  const api = { shift };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DemoClock = api;
})(typeof self !== "undefined" ? self : globalThis);
