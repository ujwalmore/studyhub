// Creates a Razorpay order using DATABASE prices only (client total ignored).
import { cors, json, serviceClient, requireUser } from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const user = await requireUser(req);
  if (!user) return json({ error: 'Login required' }, 401);
  const { itemIds, coupon } = await req.json().catch(() => ({}));
  if (!Array.isArray(itemIds) || !itemIds.length) return json({ error: 'Cart is empty' }, 400);

  const db = serviceClient();
  const { data: products } = await db.from('products').select('id,price').in('id', itemIds).eq('published', true);
  const { data: bundles } = await db.from('bundles').select('id,price').in('id', itemIds).eq('published', true);
  const items = [
    ...(products || []).map(p => ({ item_id: p.id, item_kind: 'product', price: p.price })),
    ...(bundles || []).map(b => ({ item_id: b.id, item_kind: 'bundle', price: b.price })),
  ];
  if (items.length !== new Set(itemIds).size) return json({ error: 'Some items are unavailable' }, 400);

  let total = items.reduce((s, i) => s + i.price, 0);
  if (coupon) {
    const { data: c } = await db.from('coupons').select('*').eq('code', coupon).eq('active', true).single();
    if (!c) return json({ error: 'Invalid coupon code' }, 400);
    const base = c.applies_to === 'bundles'
      ? items.filter(i => i.item_kind === 'bundle').reduce((s, i) => s + i.price, 0) : total;
    total -= Math.round(base * c.percent_off / 100);
  }
  const amountPaise = total * 100;

  const keyId = Deno.env.get('RAZORPAY_KEY_ID')!;
  const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET')!;
  const rzp = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(`${keyId}:${keySecret}`) },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt: `sh_${Date.now()}` }),
  });
  const rzpOrder = await rzp.json();
  if (!rzp.ok) return json({ error: 'Razorpay order failed', detail: rzpOrder }, 502);

  const { data: order, error } = await db.from('orders').insert({
    user_id: user.id, email: user.email, amount_paise: amountPaise,
    coupon: coupon || null, razorpay_order_id: rzpOrder.id,
  }).select().single();
  if (error) return json({ error: error.message }, 500);
  await db.from('order_items').insert(items.map(i => ({ ...i, order_id: order.id })));
  return json({ orderId: order.id, razorpayOrderId: rzpOrder.id, amountPaise });
});
