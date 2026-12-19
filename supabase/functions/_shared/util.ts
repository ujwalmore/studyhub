// Shared helpers for StudyHub Edge Functions (Deno runtime on Supabase).
import { createClient } from 'jsr:@supabase/supabase-js@2';

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
}

export async function requireUser(req: Request) {
  const auth = req.headers.get('Authorization') || '';
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  return data.user;
}

export async function hmacSha256Hex(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Expand order items into product access grants and mark the order paid.
// Idempotent: safe to call from both verify-payment and the webhook.
export async function grantAccess(db: ReturnType<typeof serviceClient>, orderId: string, paymentId: string) {
  const { data: order } = await db.from('orders').select('*').eq('id', orderId).single();
  if (!order) throw new Error('order not found');
  if (order.status === 'paid') return order; // already granted
  const { data: items } = await db.from('order_items').select('*').eq('order_id', orderId);
  const productIds = new Set<string>();
  for (const it of items || []) {
    if (it.item_kind === 'product') productIds.add(it.item_id);
    else {
      const { data: bp } = await db.from('bundle_products').select('product_id').eq('bundle_id', it.item_id);
      (bp || []).forEach(r => productIds.add(r.product_id));
    }
  }
  if (productIds.size) {
    await db.from('purchases').upsert(
      [...productIds].map(pid => ({ user_id: order.user_id, product_id: pid, order_id: orderId })),
      { onConflict: 'user_id,product_id' });
  }
  await db.from('orders').update({ status: 'paid', razorpay_payment_id: paymentId, paid_at: new Date().toISOString() }).eq('id', orderId);
  return order;
}
