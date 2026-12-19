// Razorpay webhook — the safety net if a student closes the tab after paying.
// Dashboard → Settings → Webhooks → URL:
//   https://<project>.supabase.co/functions/v1/razorpay-webhook
// Events: payment.captured, payment.failed. Secret = RAZORPAY_WEBHOOK_SECRET.
// Deploy with --no-verify-jwt (Razorpay sends no Supabase JWT; we verify the
// webhook HMAC signature instead).
import { json, serviceClient, hmacSha256Hex, grantAccess } from '../_shared/util.ts';

Deno.serve(async (req) => {
  const raw = await req.text();
  const signature = req.headers.get('x-razorpay-signature') || '';
  const expected = await hmacSha256Hex(Deno.env.get('RAZORPAY_WEBHOOK_SECRET')!, raw);
  if (expected !== signature) return json({ error: 'Bad webhook signature' }, 400);

  const event = JSON.parse(raw);
  const payment = event?.payload?.payment?.entity;
  if (!payment?.order_id) return json({ ok: true, ignored: true });

  const db = serviceClient();
  const { data: order } = await db.from('orders').select('*').eq('razorpay_order_id', payment.order_id).single();
  if (!order) return json({ ok: true, ignored: 'unknown order' });

  if (event.event === 'payment.captured' && payment.amount === order.amount_paise) {
    await grantAccess(db, order.id, payment.id); // idempotent
  } else if (event.event === 'payment.failed' && order.status !== 'paid') {
    await db.from('orders').update({ status: 'failed', razorpay_payment_id: payment.id }).eq('id', order.id);
  }
  return json({ ok: true });
});
