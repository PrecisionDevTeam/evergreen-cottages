const OUT = require("path").resolve(__dirname, "../../.checks/lib");
const assert = require("assert");
const path = require("path");
process.env.HOSPITABLE_API_TOKEN = "t";
process.env.WEBHOOK_SECRET = "w";


// ── fake prisma ──
const rows = new Map();
const prismaCalls = [];
const prisma = { processedStripeEvent: {
  async create({ data }) { prismaCalls.push("create"); if (rows.has(data.stripe_session_id)) { const e = new Error("dup"); e.code = "P2002"; throw e; } rows.set(data.stripe_session_id, { ...data, processed_at: new Date() }); return rows.get(data.stripe_session_id); },
  async findUnique({ where }) { return rows.get(where.stripe_session_id) || null; },
  async updateMany({ where, data }) { const r = rows.get(where.stripe_session_id); if (r && r.processed_at.getTime() === where.processed_at.getTime()) { r.processed_at = data.processed_at; return { count: 1 }; } return { count: 0 }; },
  async delete({ where }) { prismaCalls.push("delete"); rows.delete(where.stripe_session_id); },
}};
// ── fake stripe ──
let pi;
const stripeCalls = [];
let captureBehavior = "ok";
const stripe = { paymentIntents: {
  async retrieve() { return JSON.parse(JSON.stringify(pi)); },
  async capture() { stripeCalls.push("capture"); if (captureBehavior === "already") { pi.status = "succeeded"; const e = new Error("already captured"); e.type = "StripeInvalidRequestError"; throw e; } if (captureBehavior === "fail") { const e = new Error("expired"); e.type = "StripeInvalidRequestError"; throw e; } pi.status = "succeeded"; return pi; },
  async cancel() { stripeCalls.push("cancel"); pi.status = "canceled"; return pi; },
  async update(id, { metadata }) { stripeCalls.push("update:" + JSON.stringify(metadata)); pi.metadata = { ...(pi.metadata || {}), ...metadata }; return pi; },
}};
require.cache[path.join(OUT, "db.js")] = { id: "db", filename: path.join(OUT, "db.js"), loaded: true, exports: { prisma } };
require.cache[path.join(OUT, "stripe-accounts.js")] = { id: "sa", filename: path.join(OUT, "stripe-accounts.js"), loaded: true, exports: { getStripe: () => stripe } };

// ── fake fetch (Hospitable + data hub) ──
let createBehavior = "ok";
let existing = [];
const fetchCalls = [];
global.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); const body = init.body && typeof init.body === "string" ? JSON.parse(init.body) : null;
  fetchCalls.push({ path: u.pathname, method: init.method || "GET", body });
  if (u.pathname === "/v2/reservations" && (init.method || "GET") === "GET") return new Response(JSON.stringify({ data: existing }), { status: 200 });
  if (u.pathname === "/v2/reservations" && init.method === "POST") {
    if (createBehavior === "taken") return new Response(JSON.stringify({ message: "Dates unavailable" }), { status: 422 });
    if (createBehavior === "down") return new Response("oops", { status: 503 });
    if (createBehavior === "lost") { existing = [{ id: "r-lost", code: "HOSPCODE", status: "accepted", notes: "PAID ... Stripe session cs_test_E ..." }]; throw new TypeError("socket hang up"); }
    return new Response(JSON.stringify({ data: { id: "r-1", code: body.reservation_code, status: "accepted" } }), { status: 201 });
  }
  if (u.pathname.endsWith("/webhooks/service-payment")) return new Response("{}", { status: 200 });
  return new Response("{}", { status: 404 });
};
const { fulfillDirectBooking } = require(path.join(OUT, "direct-booking-fulfillment.js"));

const session = (id) => ({ id, status: "complete", payment_intent: "pi_1", amount_total: 23063, customer_details: { email: "g@example.com", name: "Jane Doe" },
  metadata: { type: "direct_booking", site: "evergreen", propertyId: "11", propertyGroup: "pensacola", hospitablePropertyId: "249ec2cb-82e0-4248-b0e0-263ac883f345",
    propertyName: "Unit 1", checkIn: "2026-12-07", checkOut: "2026-12-09", nights: "2", adults: "1", children: "0", pets: "0", firstName: "Jane", lastName: "Doe",
    phone: "+15105550100", bookingRef: "REF1234567890ABCDEF", accommodationCents: "14000", directDiscountCents: "0", cleaningCents: "6500", petCents: "0",
    otherFees: "[]", taxCents: "2563", taxes: "[]", totalCents: "23063", priceSource: "hospitable_quote", occasion: "" } });
const reset = (behavior) => { pi = { id: "pi_1", status: "requires_capture", amount: 23063, metadata: {} }; createBehavior = behavior; existing = []; captureBehavior = "ok";
  stripeCalls.length = 0; fetchCalls.length = 0; prismaCalls.length = 0; };
const notifications = () => fetchCalls.filter((c) => c.path.endsWith("/service-payment")).map((c) => c.body.serviceId + "|" + c.body.serviceName);

(async () => {
  // A. happy path
  reset("ok");
  let r = await fulfillDirectBooking(session("cs_test_A"), "pensacola");
  assert.strictEqual(r.status, 200);
  const post = fetchCalls.find((c) => c.method === "POST" && c.path === "/v2/reservations");
  assert.ok(post, "created");
  assert.deepStrictEqual(post.body.financials, { currency: "USD", accommodation: 14000, cleaning_fee: 6500, pass_through_taxes: 2563 });
  assert.strictEqual(post.body.guest.email, "g@example.com");
  assert.ok(/^EGC[0-9A-Z]{9}$/.test(post.body.reservation_code));
  assert.ok(post.body.notes.includes("cs_test_A"));
  assert.deepStrictEqual(stripeCalls.filter((c) => !c.startsWith("update")), ["capture"]);
  assert.strictEqual(pi.status, "succeeded");
  assert.strictEqual(pi.metadata.bookingStatus, "confirmed");
  assert.deepStrictEqual(notifications(), ["direct-booking|Direct Booking PAID $230.63"]);

  // B. duplicate delivery while claimed → no work
  reset("ok"); pi.status = "requires_capture";
  r = await fulfillDirectBooking(session("cs_test_A"), "pensacola");
  assert.strictEqual(r.status, 200);
  assert.strictEqual(fetchCalls.length, 0, "no Hospitable calls on duplicate");

  // C. dates taken → hold released, alert, claim kept
  reset("taken");
  r = await fulfillDirectBooking(session("cs_test_C"), "pensacola");
  assert.strictEqual(r.status, 200);
  assert.ok(stripeCalls.includes("cancel"), "released");
  assert.ok(!stripeCalls.includes("capture"));
  assert.strictEqual(pi.metadata.bookingStatus, "failed");
  assert.deepStrictEqual(notifications(), ["direct-booking-failed|BOOKING FAILED-card NOT charged"]);
  assert.ok(rows.has("cs_test_C"), "claim kept so retries stop");

  // D. Hospitable down → retry later, claim released, one alert per instance
  reset("down");
  r = await fulfillDirectBooking(session("cs_test_D"), "pensacola");
  assert.strictEqual(r.status, 500);
  assert.ok(!rows.has("cs_test_D"), "claim released");
  assert.ok(!stripeCalls.includes("cancel") && !stripeCalls.includes("capture"), "hold untouched");
  assert.deepStrictEqual(notifications(), ["direct-booking-attention|BOOKING NOT CONFIRMED YET-retrying"]);
  reset("down");
  r = await fulfillDirectBooking(session("cs_test_D"), "pensacola");
  assert.strictEqual(r.status, 500);
  assert.deepStrictEqual(notifications(), [], "no second alert");
  // ...then Hospitable recovers: Stripe's retry books it.
  reset("ok");
  r = await fulfillDirectBooking(session("cs_test_D"), "pensacola");
  assert.strictEqual(r.status, 200); assert.strictEqual(pi.status, "succeeded");

  // E. create succeeded but the answer was lost → found by marker, captured, not refunded
  reset("lost");
  r = await fulfillDirectBooking(session("cs_test_E"), "pensacola");
  assert.strictEqual(r.status, 200);
  assert.ok(stripeCalls.includes("capture") && !stripeCalls.includes("cancel"));
  assert.strictEqual(pi.metadata.reservationCode, "HOSPCODE");

  // F. capture reports an error but the payment is in fact captured → success
  reset("ok"); captureBehavior = "already";
  r = await fulfillDirectBooking(session("cs_test_F"), "pensacola");
  assert.strictEqual(r.status, 200);
  assert.strictEqual(pi.metadata.bookingStatus, "confirmed");
  assert.deepStrictEqual(notifications(), ["direct-booking|Direct Booking PAID $230.63"]);

  // G. capture truly fails → attention alert, reservation kept
  reset("ok"); captureBehavior = "fail";
  r = await fulfillDirectBooking(session("cs_test_G"), "pensacola");
  assert.strictEqual(r.status, 200);
  assert.strictEqual(pi.metadata.bookingStatus, "capture_failed");
  assert.deepStrictEqual(notifications(), ["direct-booking-attention|BOOKED BUT CARD NOT CHARGED"]);

  // H. stale claim from a crashed run is taken over
  reset("ok");
  rows.set("cs_test_H", { stripe_session_id: "cs_test_H", processed_at: new Date(Date.now() - 5 * 60_000) });
  r = await fulfillDirectBooking(session("cs_test_H"), "pensacola");
  assert.strictEqual(r.status, 200); assert.strictEqual(pi.status, "succeeded");

  // I. not a complete session → ignored
  reset("ok");
  r = await fulfillDirectBooking({ ...session("cs_test_I"), status: "open" }, "pensacola");
  assert.strictEqual(r.status, 200); assert.strictEqual(fetchCalls.length, 0);
  console.log("fulfillment checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
