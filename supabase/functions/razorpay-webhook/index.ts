// Razorpay webhook — the safety net if a student closes the tab after paying.
// Dashboard → Settings → Webhooks → URL:
//   https://<project>.supabase.co/functions/v1/razorpay-webhook
// Events: payment.captured, payment.failed. Secret = RAZORPAY_WEBHOOK_SECRET.
// Deploy with --no-verify-jwt (Razorpay sends no Supabase JWT; we verify the
// webhook HMAC signature instead, in constant time).
// Database failures return 500 so Razorpay retries; only genuinely unknown
// or irrelevant events are acknowledged with 200.
import {
  json, jsonError, methodNotAllowed, serviceClient, hmacSha256Hex,
  grantAccess, timingSafeEqual,
} from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return methodNotAllowed(req);

  const secret = Deno.env.get('RAZORPAY_WEBHOOK_SECRET');
  if (!secret) return jsonError(req, 500, 'Webhook unavailable');

  const raw = await req.text();
  const signature = req.headers.get('x-razorpay-signature') || '';
  const expected = await hmacSha256Hex(secret, raw);
  if (!(await timingSafeEqual(expected, signature.toLowerCase()))) {
    return jsonError(req, 400, 'Invalid webhook signature');
  }

  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return jsonError(req, 400, 'Invalid webhook payload');
  }
  const payment = event?.payload?.payment?.entity;
  if (!payment?.order_id || !payment?.id) return json(req, { ok: true, ignored: true });
  if (event.event !== 'payment.captured' && event.event !== 'payment.failed') {
    return json(req, { ok: true, ignored: true });
  }

  const db = serviceClient();
  const { data: order, error: orderError } = await db.from('orders')
    .select('id,status,amount_paise,razorpay_payment_id')
    .eq('razorpay_order_id', payment.order_id).maybeSingle();
  if (orderError) return jsonError(req, 500, 'Webhook processing failed'); // Razorpay retries
  if (!order) return json(req, { ok: true, ignored: true });

  if (event.event === 'payment.captured') {
    if (payment.status !== 'captured' || payment.amount !== order.amount_paise ||
        payment.currency !== 'INR') {
      return json(req, { ok: true, ignored: true });
    }
    if (order.status === 'paid') return json(req, { ok: true }); // idempotent replay
    if (order.status !== 'created' && order.status !== 'failed') {
      // Cancelled/refunded/rejected/manual orders are never resurrected.
      return json(req, { ok: true, ignored: true });
    }
    try {
      await grantAccess(db, order.id, payment.id); // idempotent, checks every write
    } catch {
      return jsonError(req, 500, 'Webhook processing failed'); // Razorpay retries
    }
  } else { // payment.failed
    // Only a still-open order can fail; never overwrite paid/cancelled/
    // refunded/manual-approval states with a late failure event.
    if (order.status === 'created') {
      const { error: updateError } = await db.from('orders')
        .update({ status: 'failed', razorpay_payment_id: payment.id })
        .eq('id', order.id).eq('status', 'created');
      if (updateError) return jsonError(req, 500, 'Webhook processing failed');
    }
  }
  return json(req, { ok: true });
});
