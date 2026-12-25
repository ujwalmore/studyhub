// Verifies Razorpay checkout signature server-side before granting access.
// Signature comparison is constant-time; the order must belong to the caller
// and be in a payable state, and the payment is re-fetched from Razorpay to
// confirm amount/currency/order and CAPTURED status (the checkout signature
// alone does not cover the amount). A merely "authorized" payment never
// grants: authorization can still fail to capture, and granting on it would
// hand out paid files for money that may never arrive. If capture lands
// after this check, the payment.captured webhook grants instead.
// All failures are generic except the not-captured-yet state, which is safe
// to name once the signature has verified.
//
// DORMANT BY DEFAULT: refuses to run unless RAZORPAY_ENABLED is exactly
// "true" (see create-razorpay-order, including the vercel.json CSP note
// that must be addressed before enabling). The webhook stays live either
// way so already-captured payments still grant.
import {
  json, jsonError, methodNotAllowed, preflight, serviceClient, requireUser,
  hmacSha256Hex, grantAccess, timingSafeEqual,
  loadProfile, isActiveProfile, checkRateLimit, rateLimitHeaders,
} from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return methodNotAllowed(req);
  if (Deno.env.get('RAZORPAY_ENABLED') !== 'true') {
    return jsonError(req, 503, 'Online payment is not available right now');
  }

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
  if (!keyId || !keySecret || !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId)) {
    return jsonError(req, 500, 'Payment verification failed');
  }

  const expected = await hmacSha256Hex(keySecret, `${razorpayOrderId}|${razorpayPaymentId}`);
  if (!(await timingSafeEqual(expected, razorpaySignature.toLowerCase()))) {
    return jsonError(req, 400, 'Payment verification failed');
  }

  const db = serviceClient();
  const profile = await loadProfile(db, user.id);
  if (!isActiveProfile(profile)) return jsonError(req, 403, 'Account unavailable');

  const rate = checkRateLimit(`verify-razorpay-payment:${user.id}`, 30);
  if (!rate.allowed) {
    return json(req, { error: 'Too many requests. Please wait a minute.' }, 429, rateLimitHeaders(rate));
  }

  const { data: order, error: orderError } = await db.from('orders')
    .select('id,user_id,status,amount_paise,razorpay_payment_id')
    .eq('razorpay_order_id', razorpayOrderId).maybeSingle();
  if (orderError) return jsonError(req, 500, 'Payment verification failed');
  if (!order || order.user_id !== user.id) return jsonError(req, 404, 'Order not found');
  if (order.status === 'paid') {
    // Idempotent replay of the same payment is fine (grantAccess re-applies
    // grants so a paid-but-ungranted order self-heals); a different payment
    // claiming an already-paid order is not.
    if (order.razorpay_payment_id !== razorpayPaymentId) {
      return jsonError(req, 409, 'Payment verification failed');
    }
    try {
      await grantAccess(db, order.id, razorpayPaymentId);
    } catch {
      return jsonError(req, 500, 'Payment verification failed');
    }
    return json(req, { ok: true }, 200, rateLimitHeaders(rate));
  }
  if (order.status !== 'created' && order.status !== 'failed') {
    return jsonError(req, 409, 'Payment verification failed');
  }

  // Confirm the payment with Razorpay itself: id, amount, currency, order
  // and CAPTURED state only (see header). amount_refunded must be zero: a
  // captured-then-refunded payment must not grant.
  let payment: any;
  try {
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}`,
      {
        headers: { Authorization: 'Basic ' + btoa(`${keyId}:${keySecret}`) },
        signal: AbortSignal.timeout(15_000),
      },
    );
    payment = await res.json().catch(() => null);
    if (!res.ok || !payment) return jsonError(req, 502, 'Payment verification failed');
  } catch {
    return jsonError(req, 502, 'Payment verification failed');
  }
  if (payment.id !== razorpayPaymentId || payment.order_id !== razorpayOrderId ||
      payment.amount !== order.amount_paise || payment.currency !== 'INR' ||
      (payment.amount_refunded ?? 0) !== 0) {
    return jsonError(req, 400, 'Payment verification failed');
  }
  if (payment.status !== 'captured' || payment.captured !== true) {
    return jsonError(req, 409, 'Payment is not captured yet');
  }

  try {
    await grantAccess(db, order.id, razorpayPaymentId);
  } catch {
    return jsonError(req, 500, 'Payment verification failed');
  }
  return json(req, { ok: true }, 200, rateLimitHeaders(rate));
});
