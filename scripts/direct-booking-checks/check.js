const OUT = require("path").resolve(__dirname, "../../.checks/lib");
const assert = require("assert");
process.env.WEBHOOK_SECRET = "test-secret-for-receipts";
const db = require(require("path").join(OUT, "direct-booking.js"));
const ids = require(require("path").join(OUT, "id-receipts.js"));

// 1. Real Hospitable quote, Unit 1, Dec 7-9 2026, 1 adult (Nov 30 2026).
const q1 = {
  quoteId: "x", currency: "USD", subTotalCents: 14000, totalCents: 23883,
  fees: [{ label: "Cleaning fee", amountCents: 6500 }, { label: "Service fee", amountCents: 820 }],
  taxes: [{ label: "County lodging tax", amountCents: 1025 }, { label: "State sales tax", amountCents: 1230 }, { label: "County sales tax", amountCents: 308 }],
  discounts: [],
};
const p1 = db.priceFromHospitableQuote(q1);
assert.deepStrictEqual([p1.accommodationCents, p1.cleaningFeeCents, p1.petFeeCents, p1.otherFees.length], [14000, 6500, 0, 0]);
const f1 = db.finishPricing(p1, 0);
assert.strictEqual(f1.totalCents, 14000 + 6500 + 2563, "no service fee, same taxes");
assert.strictEqual(f1.totalCents, 23883 - 820);

// 2. Same stay with 1 pet (pet fee is taxed).
const q2 = {
  quoteId: "y", currency: "USD", subTotalCents: 14000, totalCents: 29708,
  fees: [{ label: "Pet fee", amountCents: 5000 }, { label: "Cleaning fee", amountCents: 6500 }, { label: "Service fee", amountCents: 1020 }],
  taxes: [{ label: "County lodging tax", amountCents: 1275 }, { label: "State sales tax", amountCents: 1530 }, { label: "County sales tax", amountCents: 383 }],
  discounts: [],
};
const f2 = db.finishPricing(db.priceFromHospitableQuote(q2), 0);
assert.strictEqual(f2.petFeeCents, 5000);
assert.strictEqual(f2.totalCents, 29708 - 1020);

// 3. Calendar fallback reproduces Hospitable's numbers exactly.
const nights = [{ date: "2026-12-07", priceCents: 7000 }, { date: "2026-12-08", priceCents: 7000 }];
const profile = { cleaningFeeCents: 6500, petFeeCents: 5000, taxes: [
  { label: "County lodging tax", percent: 5 }, { label: "State sales tax", percent: 6 }, { label: "County sales tax", percent: 1.5 } ] };
assert.strictEqual(db.finishPricing(db.priceFromCalendar(nights, profile, 0), 0).totalCents, f1.totalCents);
assert.strictEqual(db.finishPricing(db.priceFromCalendar(nights, profile, 1), 0).totalCents, f2.totalCents);

// 4. Direct discount scales taxes with the lower taxable amount.
const d5 = db.finishPricing(p1, 5);
assert.strictEqual(d5.directDiscountCents, 700);
const taxable = 14000 - 700 + 6500;
assert.ok(Math.abs(d5.taxCents - Math.round(taxable * 0.125)) <= 1, `discount tax ${d5.taxCents}`);
assert.strictEqual(d5.totalCents, 14000 - 700 + 6500 + d5.taxCents);

// 5. Quote totals that don't add up are refused (never guess a price).
assert.throws(() => db.priceFromHospitableQuote({ ...q1, totalCents: 99999 }));

// 6. Reservation codes: stable, prefixed, 12 chars.
const c1 = db.reservationCodeFor("cs_live_abc123", "pensacola");
assert.strictEqual(c1, db.reservationCodeFor("cs_live_abc123", "pensacola"));
assert.ok(/^EGC[0-9A-HJKMNP-TV-Z]{9}$/.test(c1), c1);
assert.ok(db.reservationCodeFor("cs_live_abc123", "fresno").startsWith("SWP"));
assert.notStrictEqual(c1, db.reservationCodeFor("cs_live_abc124", "pensacola"));

// 7. ID receipts.
const ref = "AbCdEfGhJkLmNpQrStUv";
const r = ids.signIdReceipt(ref, "id");
assert.ok(ids.verifyIdReceipt(r, ref, "id"));
assert.ok(!ids.verifyIdReceipt(r, ref, "selfie"), "kind bound");
assert.ok(!ids.verifyIdReceipt(r, ref + "x", "id"), "ref bound");
assert.ok(!ids.verifyIdReceipt(r, ref, "id", Math.floor(Date.now() / 1000) + 7 * 3600), "expires");
assert.ok(!ids.hasAllIdReceipts({ id: r }, ref), "needs all three");
assert.ok(ids.hasAllIdReceipts({ id: r, selfie: ids.signIdReceipt(ref, "selfie"), card: ids.signIdReceipt(ref, "card") }, ref));
assert.ok(!ids.verifyIdReceipt(r.replace(/.$/, r.endsWith("A") ? "B" : "A"), ref, "id"), "tamper");

// 8. Min nights can't go below 2.
assert.ok(db.DIRECT_MIN_NIGHTS >= 2);
console.log("all checks passed", { noServiceFee: f1.totalCents, withPet: f2.totalCents, code: c1 });
