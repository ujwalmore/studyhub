// Shared helpers for StudyHub Edge Functions (Deno runtime on Supabase).
import { createClient } from 'jsr:@supabase/supabase-js@2';

// ---------------------------------------------------------------------------
// CORS: exact StudyHub origin allowlist only. Never '*': these functions use
// the caller's Authorization header and return account/file data, so a
// wildcard would let any website drive them with a stolen/ambient token.
// Additional exact origins (e.g. a preview deployment) can be allowlisted
// server-side via STUDYHUB_ALLOWED_ORIGINS (comma-separated, exact origins).
// ---------------------------------------------------------------------------
const STATIC_ALLOWED_ORIGINS = new Set([
  'https://college-studyhub.vercel.app',
]);

function isLocalhostOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]') &&
      url.origin === origin;
  } catch {
    return false;
  }
}

export function isAllowedOrigin(origin: string | null): origin is string {
  if (!origin) return false;
  if (STATIC_ALLOWED_ORIGINS.has(origin) || isLocalhostOrigin(origin)) return true;
  const extra = (Deno.env.get('STUDYHUB_ALLOWED_ORIGINS') || '')
    .split(',').map((value) => value.trim()).filter(Boolean);
  return extra.includes(origin);
}

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const headers: Record<string, string> = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sync-secret, range',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length, Content-Range, Content-Type',
    'Access-Control-Max-Age': '600',
  };
  // Only echo an allowlisted origin; other origins get no CORS grant at all.
  if (isAllowedOrigin(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: { ...corsHeaders(req), 'Cache-Control': 'no-store' } });
}

export const NO_STORE = 'no-store, no-cache, must-revalidate, private';

// JSON responses are never cacheable: they can carry signed URLs, account
// state or payment results.
export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      'Content-Type': 'application/json',
      'Cache-Control': NO_STORE,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// Generic error body: callers pass a safe, fixed message. Internal error
// objects/messages (database, storage, upstream) must never reach clients.
export function jsonError(req: Request, status: number, message: string): Response {
  return json(req, { error: message }, status);
}

export function methodNotAllowed(req: Request, allow = 'POST, OPTIONS'): Response {
  const response = jsonError(req, 405, 'Method not allowed');
  response.headers.set('Allow', allow);
  return response;
}

export function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
}

type ServiceClient = ReturnType<typeof serviceClient>;

export async function requireUser(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(auth)) return null;
  try {
    const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } },
    });
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return null;
    return data.user;
  } catch {
    return null; // fail closed
  }
}

export interface ProfileRow {
  id: string;
  email: string | null;
  role: string | null;
  suspended: boolean | null;
}

// Returns null on a missing profile or any database error (fail closed).
export async function loadProfile(db: ServiceClient, userId: string): Promise<ProfileRow | null> {
  try {
    const { data, error } = await db.from('profiles')
      .select('id,email,role,suspended').eq('id', userId).maybeSingle();
    if (error || !data) return null;
    return data as ProfileRow;
  } catch {
    return null;
  }
}

// True when the account must be blocked: suspended, profile missing, or the
// profile lookup failed. A missing profile is never treated as "not
// suspended".
export async function isAccountBlocked(db: ServiceClient, userId: string): Promise<boolean> {
  const profile = await loadProfile(db, userId);
  return !profile || profile.suspended === true;
}

const OWNER_EMAIL = 'studyhubowner@gmail.com';

// Owner (role=admin + owner email + confirmed email) or owner-assigned
// co-admin (role=co_admin), unless suspended. Mirrors public.is_admin() in
// migration 0014_co_admin.sql, plus two fail-closed rules: a missing profile
// row is never admin (the old code treated "owner email + no profile" as
// admin), and the owner identity requires a confirmed email so an
// unconfirmed sign-up with the owner address cannot act as admin. Students
// can never self-assign either role.
export async function isAdminUser(
  db: ServiceClient,
  user: { id: string; email?: string | null; email_confirmed_at?: string | null },
): Promise<boolean> {
  const profile = await loadProfile(db, user.id);
  if (!profile || profile.suspended === true) return false;
  const email = (user.email || '').toLowerCase();
  const profileEmail = (profile.email || '').toLowerCase();
  if (email === OWNER_EMAIL) {
    return Boolean(user.email_confirmed_at) &&
      profile.role === 'admin' && profileEmail === OWNER_EMAIL;
  }
  return profile.role === 'co_admin' && profileEmail !== OWNER_EMAIL;
}

// Timing-safe string comparison: compare SHA-256 digests byte by byte so
// neither length nor matching prefix leaks through response timing. Use for
// every secret/signature comparison.
export async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const va = new Uint8Array(da);
  const vb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

export async function hmacSha256Hex(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Expand order items into product access grants and mark the order paid.
// Idempotent: safe to call from both verify-payment and the webhook.
// Every database error is checked and thrown (callers turn it into a generic
// failure / webhook retry) — a partial grant must never be reported as paid
// success. Grants are written before the order is marked paid so a failure
// stays retryable instead of leaving a "paid" order with no access.
export async function grantAccess(db: ServiceClient, orderId: string, paymentId: string) {
  if (!orderId || !paymentId) throw new Error('grant_failed');
  const { data: order, error: orderError } = await db.from('orders').select('*').eq('id', orderId).maybeSingle();
  if (orderError || !order) throw new Error('grant_failed');
  if (order.status === 'paid') return order; // already granted
  // Only a live Razorpay order may transition to paid. Cancelled / refunded /
  // rejected / manual-approval orders must not be resurrected by a replayed
  // or late payment callback. 'failed' is allowed: Razorpay lets a buyer
  // retry payment on the same order after a failed attempt.
  if (order.status !== 'created' && order.status !== 'failed') throw new Error('grant_failed');

  const { data: items, error: itemsError } = await db.from('order_items').select('*').eq('order_id', orderId);
  if (itemsError || !items || items.length === 0) throw new Error('grant_failed');

  const productIds = new Set<string>();
  for (const item of items) {
    if (item.item_kind === 'product') {
      productIds.add(item.item_id);
    } else if (item.item_kind === 'bundle') {
      const { data: bundleProducts, error: bundleError } = await db.from('bundle_products')
        .select('product_id').eq('bundle_id', item.item_id);
      if (bundleError || !bundleProducts || bundleProducts.length === 0) throw new Error('grant_failed');
      bundleProducts.forEach((row) => productIds.add(row.product_id));
    } else {
      throw new Error('grant_failed');
    }
  }
  if (productIds.size === 0) throw new Error('grant_failed');

  const { error: purchaseError } = await db.from('purchases').upsert(
    [...productIds].map((pid) => ({ user_id: order.user_id, product_id: pid, order_id: orderId })),
    { onConflict: 'user_id,product_id' });
  if (purchaseError) throw new Error('grant_failed');

  // Conditional transition: only mark paid if the order is still in a
  // payable state, so a concurrent refund/cancel is not overwritten.
  const { data: updated, error: updateError } = await db.from('orders')
    .update({ status: 'paid', razorpay_payment_id: paymentId, paid_at: new Date().toISOString() })
    .eq('id', orderId).in('status', ['created', 'failed']).select('id').maybeSingle();
  if (updateError) throw new Error('grant_failed');
  if (!updated) {
    // Lost a race: success only if the other writer marked it paid.
    const { data: current, error: currentError } = await db.from('orders')
      .select('status').eq('id', orderId).maybeSingle();
    if (currentError || current?.status !== 'paid') throw new Error('grant_failed');
  }
  return order;
}
