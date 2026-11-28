/**
 * Two Stripe accounts:
 *   - "pensacola": Pensacola Ventures — Evergreen (Pensacola) units.
 *   - "precision": Precision Management Services — every other property.
 *
 * Keys (server env):
 *   STRIPE_API_KEY_PENSACOLA, STRIPE_WEBHOOK_SECRET_PENSACOLA
 *   STRIPE_API_KEY_PRECISION, STRIPE_WEBHOOK_SECRET_PRECISION
 *
 * Until the per-account keys are set, both accounts fall back to the original
 * STRIPE_API_KEY / STRIPE_WEBHOOK_SECRET, so the live site keeps working
 * exactly as before. Set both pairs to split the money correctly.
 *
 * Bookings made through the Hospitable Direct widget don't use these keys:
 * Hospitable charges the guest and pays out to the Stripe account set on each
 * property in Hospitable (Direct → Settings).
 */
import Stripe from "stripe";

export type StripeAccountId = "pensacola" | "precision";

export const STRIPE_ACCOUNTS: StripeAccountId[] = ["pensacola", "precision"];

/** The Stripe client type (stripe v22 exports a function-style constructor). */
export type StripeClient = ReturnType<typeof Stripe>;
export type StripeEvent = ReturnType<StripeClient["webhooks"]["constructEvent"]>;

const StripeCtor = Stripe as unknown as new (key: string, config?: Record<string, unknown>) => StripeClient;

export function isStripeAccountId(value: unknown): value is StripeAccountId {
  return value === "pensacola" || value === "precision";
}

function envFor(account: StripeAccountId, base: "STRIPE_API_KEY" | "STRIPE_WEBHOOK_SECRET"): string {
  const specific = process.env[`${base}_${account.toUpperCase()}`];
  return specific || process.env[base] || "";
}

const clients = new Map<StripeAccountId, StripeClient>();
const warned = new Set<StripeAccountId>();

export function getStripe(account: StripeAccountId): StripeClient {
  let client = clients.get(account);
  if (!client) {
    if (!process.env[`STRIPE_API_KEY_${account.toUpperCase()}`] && !warned.has(account)) {
      warned.add(account);
      console.warn(`STRIPE_API_KEY_${account.toUpperCase()} is not set; using STRIPE_API_KEY for the ${account} account.`);
    }
    client = new StripeCtor(envFor(account, "STRIPE_API_KEY"));
    clients.set(account, client);
  }
  return client;
}

/** True when both accounts resolve to the same secret key (split not set up yet). */
export function accountsShareKey(): boolean {
  return envFor("pensacola", "STRIPE_API_KEY") === envFor("precision", "STRIPE_API_KEY");
}

/**
 * Verifies a webhook against each account's signing secret. Returns the event
 * and the account it came from, or null if no secret matches.
 */
export function constructWebhookEvent(
  payload: string | Buffer,
  signature: string
): { event: StripeEvent; account: StripeAccountId } | null {
  const tried = new Set<string>();
  for (const account of STRIPE_ACCOUNTS) {
    const secret = envFor(account, "STRIPE_WEBHOOK_SECRET");
    if (!secret || tried.has(secret)) continue;
    tried.add(secret);
    try {
      const event = getStripe(account).webhooks.constructEvent(payload, signature, secret);
      return { event, account };
    } catch {
      // Not this account's secret; try the next one.
    }
  }
  return null;
}

/**
 * Retrieves a Checkout Session. Tries the hinted account first (from the
 * success URL's `acct` param), then the other account, so a success page
 * works no matter which account created the session.
 */
export async function retrieveCheckoutSession(
  sessionId: string,
  hint: StripeAccountId,
  params?: Record<string, unknown>
) {
  const order: StripeAccountId[] = [hint, ...STRIPE_ACCOUNTS.filter((a) => a !== hint)];
  let lastError: unknown = null;
  for (const account of order) {
    if (account !== hint && accountsShareKey()) break;
    try {
      const session = await getStripe(account).checkout.sessions.retrieve(sessionId, params as never);
      return { session, account };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}
