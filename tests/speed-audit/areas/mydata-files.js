// Made-up files for the My data sweep. Everything invented.
const J = require("../../journey/files");
function day(back) { const d = new Date(Date.now() - back * 86400000); return d.toISOString().slice(0, 10); }
const CATS = ["Groceries", "Restaurants", "Transport", "Home", "Other"];
const NAMES = ["Corner market", "Bakery stop", "Taxi ride", "Pharmacy visit", "Lunch place", "Bus fare", "Hardware shop", "Coffee stand", "Water bill", "Phone top up"];
// n lines for another app's export (Spendee layout), made-up descriptions
function importCsv(n = 80, tag = "A") {
  const entries = [];
  for (let i = 0; i < n; i++) entries.push({ date: day(3 + (i % 40)), time: "1" + (i % 10) + ":15", type: "expense", amount: 5 + ((i * 37) % 90) + 0.37, currency: "PEN", category: CATS[i % CATS.length], description: NAMES[i % NAMES.length] + " " + tag + (100 + i), account: "Cash" });
  return { name: "made-up-export-" + tag + ".csv", mimeType: "text/csv", buffer: Buffer.from(J.spendeeCsv(entries)) };
}
// a bank-style CSV: Date, Description, Amount (capitals, no categories)
function bankCsv(n = 80, tag = "B") {
  let t = "Date,Description,Amount\n";
  for (let i = 0; i < n; i++) t += `${day(2 + (i % 40))},${NAMES[i % NAMES.length].toUpperCase()} ${tag}${200 + i},-${(7 + ((i * 53) % 120) + 0.41).toFixed(2)}\n`;
  return { name: "made-up-bank-" + tag + ".csv", mimeType: "text/csv", buffer: Buffer.from(t) };
}
// a statement PDF the app's own reader knows (Interbank savings layout), invented holder and number, n lines in one month
function bankPdf(n = 60, number = "200-3001234567") {
  const lines = [];
  for (let i = 0; i < n; i++) lines.push({ date: "2026-11-" + String(1 + (i % 28)).padStart(2, "0"), description: NAMES[i % NAMES.length].toUpperCase() + " " + (300 + i), amount: -(6 + ((i * 41) % 80) + 0.23) });
  lines.sort((a, b) => a.date.localeCompare(b.date));
  return { name: "made-up-statement.pdf", mimeType: "application/pdf", buffer: J.interbankSavingsPdf({ holder: "ANA LO*", number, start: "2026-11-01", end: "2026-11-30", opening: 9000, lines }) };
}
// a bank CSV with a currency column: PEN out and USD in on one day (a currency exchange), plus ordinary purchases
function bankCsvFx(n = 30, tag = "C") {
  let t = "Date,Description,Amount,Currency\n";
  for (let i = 0; i < n; i++) t += `${day(2 + (i % 20))},${NAMES[i % NAMES.length].toUpperCase()} ${tag}${400 + i},-${(9 + ((i * 29) % 70) + 0.17).toFixed(2)},PEN\n`;
  t += `${day(1)},CURRENCY EXCHANGE OUT,-370.00,PEN\n${day(1)},CURRENCY EXCHANGE IN,100.00,USD\n`;
  return { name: "made-up-bank-fx.csv", mimeType: "text/csv", buffer: Buffer.from(t) };
}
module.exports = { importCsv, bankCsv, bankCsvFx, bankPdf, day };
