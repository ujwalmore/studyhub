// Creates a Razorpay order using DATABASE prices only (client total ignored).
// Coupon discount is computed server-side from the coupons table; the client
// only supplies the code. Every database/upstream error is checked and
// returned as a generic failure — in particular, if order_items cannot be
// written the Razorpay order id is never handed to the client, so a payment
// can never be taken for an order with no items to grant.
import {
  json, jsonError, methodNotAllowed, preflight, serviceClient, requireUser,
  isAccountBlocked,
} from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return methodNotAllowed(req);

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
    ? body.coupon.trim() : null;
  if (coupon && coupon.length > 64) return jsonError(req, 400, 'Invalid coupon code');

  const db = serviceClient();
  if (await isAccountBlocked(db, user.id)) return jsonError(req, 403, 'Account unavailable');

  const { data: products, error: productsError } = await db.from('products')
    .select('id,price').in('id', itemIds).eq('published', true);
  if (productsError) return jsonError(req, 500, 'Could not start checkout');
  const { data: bundles, error: bundlesError } = await db.from('bundles')
    .select('id,price').in('id', itemIds).eq('published', true);
  if (bundlesError) return jsonError(req, 500, 'Could not start checkout');

  const items = [
    ...(products || []).map((p) => ({ item_id: p.id, item_kind: 'product', price: p.price })),
    ...(bundles || []).map((b) => ({ item_id: b.id, item_kind: 'bundle', price: b.price })),
  ];
  // Every requested id must resolve to exactly one published product/bundle.
  if (items.length !== itemIds.length) return jsonError(req, 400, 'Some items are unavailable');
  if (!items.every((i) => Number.isInteger(i.price) && i.price >= 0)) {
    return jsonError(req, 500, 'Could not start checkout');
  }

  let total = items.reduce((s, i) => s + i.price, 0);
  if (coupon) {
    const { data: c, error: couponError } = await db.from('coupons')
      .select('code,percent_off,applies_to').eq('code', coupon).eq('active', true).maybeSingle();
    if (couponError) return jsonError(req, 500, 'Could not start checkout');
    if (!c) return jsonError(req, 400, 'Invalid coupon code');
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
  if (!keyId || !keySecret) return jsonError(req, 500, 'Could not start checkout');

  let rzpOrder: any;
  try {
    const rzp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(`${keyId}:${keySecret}`) },
      body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt: `sh_${Date.now()}` }),
    });
    rzpOrder = await rzp.json().catch(() => null);
    if (!rzp.ok || !rzpOrder?.id) return jsonError(req, 502, 'Could not start checkout');
  } catch {
    return jsonError(req, 502, 'Could not start checkout');
  }

  const { data: order, error: orderError } = await db.from('orders').insert({
    user_id: user.id, email: user.email, amount_paise: amountPaise,
    coupon, razorpay_order_id: rzpOrder.id,
  }).select('id').single();
  if (orderError || !order) return jsonError(req, 500, 'Could not start checkout');

  const { error: itemsError } = await db.from('order_items')
    .insert(items.map((i) => ({ ...i, order_id: order.id })));
  if (itemsError) {
    // Do not return the Razorpay order id: without items there is nothing
    // grantAccess could grant. Best-effort cancel so the orphan order is
    // visibly dead and cannot transition to paid.
    const { error: cancelError } = await db.from('orders')
      .update({ status: 'cancelled' }).eq('id', order.id).eq('status', 'created');
    if (cancelError) console.error('[create-razorpay-order] could not cancel itemless order');
    return jsonError(req, 500, 'Could not start checkout');
  }
  return json(req, { orderId: order.id, razorpayOrderId: rzpOrder.id, amountPaise });
});
