// Verifies Razorpay checkout signature server-side before granting access.
// Signature comparison is constant-time; the order must belong to the caller
// and be in a payable state, and the payment is re-fetched from Razorpay to
// confirm amount/currency/order/status (the checkout signature alone does
// not cover the amount). All failures are generic.
import {
  json, jsonError, methodNotAllowed, preflight, serviceClient, requireUser,
  hmacSha256Hex, grantAccess, timingSafeEqual, isAccountBlocked,
} from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return methodNotAllowed(req);

  const user = await requireUser(req);
  if (!user) return jsonError(req, 401, 'Login required');
  const body = await req.json().catch(() => ({}));
  const razorpayOrderId = body && typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id : '';
  const razorpayPaymentId = body && typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id : '';
  const razorpaySignature = body && typeof body.razorpay_signature === 'string' ? body.razorpay_signature : '';
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature ||
      razorpayOrderId.length > 100 || razorpayPaymentId.length > 100 || razorpaySignature.length > 256) {
    return jsonError(req, 400, 'Missing payment fields');
  }

  const keyId = Deno.env.get('RAZORPAY_KEY_ID');
  const keySecret = Deno.env.get('RAZORPAY_KEY_SECRET');
  if (!keyId || !keySecret) return jsonError(req, 500, 'Payment verification failed');

  const expected = await hmacSha256Hex(keySecret, `${razorpayOrderId}|${razorpayPaymentId}`);
  if (!(await timingSafeEqual(expected, razorpaySignature.toLowerCase()))) {
    return jsonError(req, 400, 'Payment verification failed');
  }

  const db = serviceClient();
  if (await isAccountBlocked(db, user.id)) return jsonError(req, 403, 'Account unavailable');

  const { data: order, error: orderError } = await db.from('orders')
    .select('id,user_id,status,amount_paise,razorpay_payment_id')
    .eq('razorpay_order_id', razorpayOrderId).maybeSingle();
  if (orderError) return jsonError(req, 500, 'Payment verification failed');
  if (!order || order.user_id !== user.id) return jsonError(req, 404, 'Order not found');
  if (order.status === 'paid') {
    // Idempotent replay of the same payment is fine; a different payment
    // claiming an already-paid order is not.
    return order.razorpay_payment_id === razorpayPaymentId
      ? json(req, { ok: true })
      : jsonError(req, 409, 'Payment verification failed');
  }
  if (order.status !== 'created' && order.status !== 'failed') {
    return jsonError(req, 409, 'Payment verification failed');
  }

  // Confirm the payment with Razorpay itself: amount, currency, order and
  // a successful state. 'authorized' is accepted alongside 'captured' so
  // manual-capture accounts keep working; the webhook remains the backstop.
  let payment: any;
  try {
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}`,
      { headers: { Authorization: 'Basic ' + btoa(`${keyId}:${keySecret}`) } },
    );
    payment = await res.json().catch(() => null);
    if (!res.ok || !payment) return jsonError(req, 502, 'Payment verification failed');
  } catch {
    return jsonError(req, 502, 'Payment verification failed');
  }
  if (payment.order_id !== razorpayOrderId || payment.amount !== order.amount_paise ||
      payment.currency !== 'INR' || !['authorized', 'captured'].includes(payment.status)) {
    return jsonError(req, 400, 'Payment verification failed');
  }

  try {
    await grantAccess(db, order.id, razorpayPaymentId);
  } catch {
    return jsonError(req, 500, 'Payment verification failed');
  }
  return json(req, { ok: true });
});
