const OUT = require("path").resolve(__dirname, "../../.checks/lib");
const assert = require("assert");
process.env.HOSPITABLE_API_TOKEN = "test-token";
const calls = [];
let quoteMode = "ok";
// Unit 1 calendar like the live one: Dec 11-12 reserved, Dec 5 closed for check-in, Dec 9 closed for checkout.
const day = (date, extra = {}) => ({ date, min_stay: 1, closed_for_checkin: false, closed_for_checkout: false,
  status: { available: true }, price: { amount: 7000 }, ...extra });
global.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null,
    auth: init.headers && init.headers.Authorization });
  const u = new URL(String(url));
  if (u.pathname.endsWith("/calendar")) {
    const start = u.searchParams.get("start_date"), end = u.searchParams.get("end_date");
    const days = [];
    for (let d = new Date(start + "T00:00:00Z"); d.toISOString().slice(0, 10) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const s = d.toISOString().slice(0, 10);
      const extra = {};
      if (s === D(4) || s === D(5)) extra.status = { available: false };
      if (s === D(-2)) extra.closed_for_checkin = true;
      if (s === D(3)) extra.closed_for_checkout = true;
      if (s === D(8)) extra.min_stay = 4;
      days.push(day(s, extra));
    }
    return new Response(JSON.stringify({ data: { days } }), { status: 200 });
  }
  if (u.pathname.endsWith("/quote")) {
    if (quoteMode === "404") return new Response(JSON.stringify({ message: "Not found" }), { status: 404 });
    if (quoteMode === "422") return new Response(JSON.stringify({ message: "Max guests" }), { status: 422 });
    const nights = 2;
    return new Response(JSON.stringify({ data: { quote_id: "q", currency: "USD", financials: {
      taxes: [{ amount: 1025, label: "County lodging tax" }, { amount: 1230, label: "State sales tax" }, { amount: 308, label: "County sales tax" }],
      fees: [{ amount: 6500, label: "Cleaning fee" }, { amount: 820, label: "Service fee" }], discounts: [],
      totals: { sub_total: { amount: 7000 * nights }, total: { amount: 23883 } } } } }), { status: 200 });
  }
  return new Response("{}", { status: 404 });
};
// Dates are relative to a day ~60 days out so the checks never fall into the past.
const BASE = (() => { const d = new Date(); d.setUTCDate(d.getUTCDate() + 60); return d.toISOString().slice(0, 10); })();
function D(n) { const d = new Date(BASE + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const db = require(require("path").join(OUT, "direct-booking.js"));
const base = { sitePropertyId: 11, group: "pensacola", adults: 1, maxGuests: 2, petsAllowed: true };
const code = async (p) => { try { await p; return "ok"; } catch (e) { return e.code; } };

(async () => {
  const q = await db.quoteDirectStay({ ...base, checkIn: D(0), checkOut: D(2) });
  assert.strictEqual(q.totalCents, 23063);
  assert.strictEqual(q.source, "hospitable_quote");
  assert.strictEqual(q.hospitablePropertyId, "249ec2cb-82e0-4248-b0e0-263ac883f345");
  assert.ok(calls.every((c) => c.auth === "Bearer test-token"));
  const cal = calls.find((c) => c.url.includes("/calendar"));
  assert.ok(cal.url.startsWith(`https://public.api.hospitable.com/v2/properties/249ec2cb-82e0-4248-b0e0-263ac883f345/calendar?start_date=${D(0)}&end_date=${D(2)}`), cal.url);

  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(0), checkOut: D(1) })), "min_nights", "never 1 night");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(3), checkOut: D(5) })), "unavailable");
  // Checking out on a booked night's date is fine (Dec 11 is someone else's arrival).
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(1), checkOut: D(4) })), "ok");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(-2), checkOut: D(0) })), "closed_arrival");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(0), checkOut: D(2).replace("09", "09") , adults: 1 })), "ok");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(1), checkOut: D(3) })), "closed_departure");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(8), checkOut: D(11) })), "min_nights", "calendar min stay 4");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(0), checkOut: D(2), adults: 3 })), "too_many_guests");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(0), checkOut: D(2), pets: 1, petsAllowed: false })), "no_pets");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, sitePropertyId: 999, checkIn: D(0), checkOut: D(2) })), "not_bookable");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: "2020-01-01", checkOut: "2020-01-03" })), "past");
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(-6), checkOut: D(39) })), "max_nights");

  quoteMode = "422";
  assert.strictEqual(await code(db.quoteDirectStay({ ...base, checkIn: D(13), checkOut: D(15) })), "rejected");
  quoteMode = "404";
  const fb = await db.quoteDirectStay({ ...base, checkIn: D(16), checkOut: D(18) });
  assert.strictEqual(fb.source, "calendar_fallback");
  assert.strictEqual(fb.totalCents, 23063, "fallback matches Hospitable");
  const fbOther = await code(db.quoteDirectStay({ ...base, group: "fresno", checkIn: D(19), checkOut: D(21) }));
  // Quotes are cached per stay: the same stay again doesn't call Hospitable's quote endpoint.
  const before = calls.filter((c) => c.url.endsWith("/quote")).length;
  quoteMode = "ok";
  await db.quoteDirectStay({ ...base, checkIn: D(0), checkOut: D(2) });
  assert.strictEqual(calls.filter((c) => c.url.endsWith("/quote")).length, before, "cached quote");
  assert.strictEqual(fbOther, "upstream", "no fallback outside Pensacola");

  assert.strictEqual(db.cleanPhone("(510) 822-7060"), "+15108227060");
  assert.strictEqual(db.cleanPhone("1-510-822-7060"), "+15108227060");
  assert.strictEqual(db.cleanPhone("+44 20 7946 0958"), "+442079460958");
  assert.strictEqual(db.cleanPhone("822-7060"), null);
  const pub = db.toPublicQuote(q);
  assert.deepStrictEqual(pub.lines.map((l) => l.label), ["2 nights", "Cleaning fee", "Taxes"]);
  assert.strictEqual(pub.lines.reduce((s, l) => s + l.amountCents, 0), pub.totalCents);
  console.log("flow checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
