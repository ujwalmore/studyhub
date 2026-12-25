// Creates a Razorpay order using DATABASE prices only (client total ignored).
// Coupon discount is computed server-side from the coupons table; the client
// only supplies the code. Every database/upstream error is checked and
// returned as a generic failure — in particular, if order_items cannot be
// written the Razorpay order id is never handed to the client, so a payment
// can never be taken for an order with no items to grant.
//
// DORMANT BY DEFAULT: Razorpay is paused (manual PhonePe/UPI + admin
// approval is the live path). This function and verify-razorpay-payment
// refuse to run unless the server env RAZORPAY_ENABLED is exactly "true",
// so leftover keys or an old deployment cannot start taking money on their
// own. The webhook is deliberately NOT gated: if a payment was captured
// before disabling, it must still grant what the student paid for.
//
// CSP NOTE (must be done outside this folder before enabling): the site CSP
// in vercel.json currently allows only script-src 'self', connect-src
// Supabase and frame-src 'self'/blob/Supabase, which blocks Razorpay
// Checkout entirely. Whoever enables Razorpay must first extend vercel.json
// for checkout.razorpay.com (script), api.razorpay.com (connect + frame)
// and any other Razorpay hosts Checkout actually uses, then test a full
// test-mode payment end to end. Do not set RAZORPAY_ENABLED=true before
// that, or students will be charged into a checkout that cannot complete.
//
// Deliverability/ownership gates (mirroring submit_manual_payment):
//   - every product must be published AND have a private file ready;
//   - every bundle must be published, non-empty, and every constituent
//     product must have a file ready;
//   - free items and items the buyer already fully owns are refused, so
//     nobody pays twice for access they already have. A partially owned
//     bundle may still be bought at the bundle price for its new products.
import {
  json, jsonError, methodNotAllowed, preflight, serviceClient, requireUser,
  loadProfile, isActiveProfile, checkRateLimit, rateLimitHeaders,
} from '../_shared/util.ts';

function fileReady(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return methodNotAllowed(req);
  if (Deno.env.get('RAZORPAY_ENABLED') !== 'true') {
    return jsonError(req, 503, 'Online payment is not available right now');
  }

  const user = await requireUser(req);
  if (!user) return jsonError(req, 401, 'Login required');
  const body = await req.json().catch(() => ({}));
  const itemIdsRaw = body && Array.isArray(body.itemIds) ? body.itemIds : null;
  if (!itemIdsRaw || !itemIdsRaw.length || itemIdsRaw.length > 50 ||
      !itemIdsRaw.every((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 200)) {
    return jsonError(req, 400, 'Cart is empty');
  }
  const itemIds = [...new Set(itemIdsRaw as string[])];
  const coupon = body && typeof body.coupon === 'string' && body.coupon.trim()
    ? body.coupon.trim().toUpperCase() : null;
  if (coupon && coupon.length > 64) return jsonError(req, 400, 'Invalid coupon code');

  const db = serviceClient();
  const profile = await loadProfile(db, user.id);
  if (!isActiveProfile(profile)) return jsonError(req, 403, 'Account unavailable');

  const rate = checkRateLimit(`create-razorpay-order:${user.id}`, 20);
  if (!rate.allowed) {
    return json(req, { error: 'Too many requests. Please wait a minute.' }, 429, rateLimitHeaders(rate));
  }

  const { data: products, error: productsError } = await db.from('products')
    .select('id,price,published,file_path').in('id', itemIds);
  if (productsError) return jsonError(req, 500, 'Could not start checkout');
  const { data: bundles, error: bundlesError } = await db.from('bundles')
    .select('id,price,published').in('id', itemIds);
  if (bundlesError) return jsonError(req, 500, 'Could not start checkout');

  const items = [
    ...(products || []).map((p) => ({ item_id: p.id, item_kind: 'product', price: p.price })),
    ...(bundles || []).map((b) => ({ item_id: b.id, item_kind: 'bundle', price: b.price })),
  ];
  // Every requested id must resolve to exactly one product/bundle (an id
  // that is somehow both is refused rather than guessed at).
  if (items.length !== itemIds.length) return jsonError(req, 400, 'Some items are unavailable');
  if ((products || []).some((p) => p.published !== true) ||
      (bundles || []).some((b) => b.published !== true)) {
    return jsonError(req, 400, 'Some items are unavailable');
  }
  if (!items.every((i) => Number.isInteger(i.price) && i.price >= 0)) {
    return jsonError(req, 500, 'Could not start checkout');
  }
  if (items.some((i) => i.price <= 0)) {
    return jsonError(req, 409, 'Some items are already free to access');
  }
  // Deliverability: never take money for a file that is not uploaded yet.
  if ((products || []).some((p) => !fileReady(p.file_path))) {
    return jsonError(req, 409, 'This product file is not ready yet. Please contact support before paying.');
  }

  // Bundle constituents: needed for both deliverability and ownership.
  const bundleConstituents = new Map<string, string[]>();
  for (const bundle of bundles || []) {
    const { data: rows, error } = await db.from('bundle_products')
      .select('product_id').eq('bundle_id', bundle.id);
    if (error) return jsonError(req, 500, 'Could not start checkout');
    const ids = (rows || []).map((row) => row.product_id);
    if (ids.length === 0) {
      return jsonError(req, 409, 'This bundle is not ready yet. Please contact support before paying.');
    }
    bundleConstituents.set(bundle.id, ids);
    const { data: constituents, error: constituentsError } = await db.from('products')
      .select('id,file_path').in('id', ids);
    if (constituentsError) return jsonError(req, 500, 'Could not start checkout');
    if (!constituents || constituents.length !== ids.length ||
        constituents.some((c) => !fileReady(c.file_path))) {
      return jsonError(req, 409, 'This bundle is not ready yet. Please contact support before paying.');
    }
  }

  // Ownership: refuse anything the buyer already fully owns.
  const relevantProductIds = [...new Set([
    ...(products || []).map((p) => p.id),
    ...[...bundleConstituents.values()].flat(),
  ])];
  const { data: ownedRows, error: ownedError } = await db.from('purchases')
    .select('product_id').eq('user_id', user.id).in('product_id', relevantProductIds);
  if (ownedError) return jsonError(req, 500, 'Could not start checkout');
  const owned = new Set((ownedRows || []).map((row) => row.product_id));
  if ((products || []).some((p) => owned.has(p.id)) ||
      (bundles || []).some((b) => bundleConstituents.get(b.id)!.every((id) => owned.has(id)))) {
    return jsonError(req, 409, 'Some items are already owned by your account');
  }

  let total = items.reduce((s, i) => s + i.price, 0);
  if (coupon) {
    // Case-insensitive like submit_manual_payment (upper(code) = ...);
    // escape ILIKE wildcards so a code containing % or _ matches literally.
    const { data: c, error: couponError } = await db.from('coupons')
      .select('code,percent_off,applies_to')
      .ilike('code', coupon.replace(/[\\%_]/g, '\\$&')).eq('active', true).maybeSingle();
    if (couponError) return jsonError(req, 500, 'Could not start checkout');
    if (!c) return jsonError(req, 400, 'Invalid coupon code');
    if (!Number.isInteger(c.percent_off) || c.percent_off < 1 || c.percent_off > 90 ||
        (c.applies_to !== 'bundles' && c.applies_to !== 'all')) {
      return jsonError(req, 500, 'Could not start checkout');
    }
    const base = c.applies_to === 'bundles'
      ? items.filter((i) => i.item_kind === 'bundle').reduce((s, i) => s + i.price, 0) : total;
    total -= Math.round(base * c.percent_off / 100);
  }
  const amountPaise = total * 100;
  if (!Number.isInteger(amountPaise) || amountPaise < 100) {
    return jsonError(req, 400, 'Order amount is too small for online payment');
  }

  const keyId = Deno.env.get('RAZORPAY_KEY_ID');
  const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET');
  if (!keyId || !keySecret || !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId)) {
    return jsonError(req, 500, 'Could not start checkout');
  }

  // Database order first, Razorpay order second: the receipt is our order
  // id, and any failure below cancels the database order and withholds the
  // Razorpay id, so the client can never pay for an order we cannot grant.
  const { data: order, error: orderError } = await db.from('orders').insert({
    user_id: user.id, email: user.email || profile.email, amount_paise: amountPaise,
    coupon, status: 'created',
  }).select('id').single();
  if (orderError || !order) return jsonError(req, 500, 'Could not start checkout');
  const cancelOrder = async () => {
    const { error: cancelError } = await db.from('orders')
      .update({ status: 'cancelled' }).eq('id', order.id).eq('status', 'created');
    if (cancelError) console.error('[create-razorpay-order] could not cancel order');
  };

  const { error: itemsError } = await db.from('order_items')
    .insert(items.map((i) => ({ ...i, order_id: order.id })));
  if (itemsError) {
    await cancelOrder();
    return jsonError(req, 500, 'Could not start checkout');
  }

  let rzpOrder: any;
  try {
    const rzp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(`${keyId}:${keySecret}`) },
      body: JSON.stringify({
        amount: amountPaise, currency: 'INR',
        receipt: `sh_${order.id}`.slice(0, 40),
        notes: { studyhub_order_id: order.id },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    rzpOrder = await rzp.json().catch(() => null);
    if (!rzp.ok || !rzpOrder?.id || rzpOrder.amount !== amountPaise ||
        rzpOrder.currency !== 'INR' || rzpOrder.status !== 'created') {
      await cancelOrder();
      return jsonError(req, 502, 'Could not start checkout');
    }
  } catch {
    await cancelOrder();
    return jsonError(req, 502, 'Could not start checkout');
  }

  const { data: linked, error: linkError } = await db.from('orders')
    .update({ razorpay_order_id: rzpOrder.id })
    .eq('id', order.id).eq('status', 'created').is('razorpay_order_id', null)
    .select('id').maybeSingle();
  if (linkError || !linked) {
    await cancelOrder();
    return jsonError(req, 500, 'Could not start checkout');
  }
  return json(req, {
    orderId: order.id, razorpayOrderId: rzpOrder.id, amountPaise,
    currency: 'INR', keyId, // public checkout key id, safe to expose
  }, 200, rateLimitHeaders(rate));
});
