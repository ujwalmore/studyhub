// Verifies Razorpay checkout signature server-side before granting access.
import { cors, json, serviceClient, requireUser, hmacSha256Hex, grantAccess } from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const user = await requireUser(req);
  if (!user) return json({ error: 'Login required' }, 401);
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = await req.json().catch(() => ({}));
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return json({ error: 'Missing payment fields' }, 400);

  const expected = await hmacSha256Hex(Deno.env.get('RAZORPAY_KEY_SECRET')!,
    `${razorpay_order_id}|${razorpay_payment_id}`);
  if (expected !== razorpay_signature) return json({ error: 'Signature mismatch' }, 400);

  const db = serviceClient();
  const { data: order } = await db.from('orders').select('*').eq('razorpay_order_id', razorpay_order_id).single();
  if (!order || order.user_id !== user.id) return json({ error: 'Order not found' }, 404);
  await grantAccess(db, order.id, razorpay_payment_id);
  return json({ ok: true });
});
