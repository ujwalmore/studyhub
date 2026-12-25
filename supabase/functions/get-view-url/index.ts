// View-only access: verifies entitlement, then mints a 60-second signed URL
// for the private product file. The app renders it in the in-website viewer
// with the buyer-email watermark and save/print blocks.
//
// Access rules (decided):
//   - suspended / missing-profile accounts: always blocked;
//   - admin (owner or co-admin): any product, published or not;
//   - free product: published only;
//   - paid product: purchaser only, and only while published — unpublishing
//     is a takedown that also cuts off existing purchasers.
// Unpublished products return the same generic 404 as missing ones to
// non-admins, so a takedown does not confirm the product exists.
//
// Unavoidable limitation: a signed URL is a bearer URL. Anyone who obtains
// it can fetch the file until it expires (60s); it cannot be bound to the
// buyer, IP or watermark, and cannot be revoked early. Keep the TTL short.
import {
  json, jsonError, methodNotAllowed, preflight, serviceClient, requireUser,
  isAdminUser, isAccountBlocked,
} from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return methodNotAllowed(req);

  const user = await requireUser(req);
  if (!user) return jsonError(req, 401, 'Login required');
  const body = await req.json().catch(() => ({}));
  const productId = body && typeof body.productId === 'string' ? body.productId : '';
  if (!productId || productId.length > 200) return jsonError(req, 400, 'Invalid request');

  const db = serviceClient();
  if (await isAccountBlocked(db, user.id)) return jsonError(req, 403, 'Account unavailable');

  const { data: product, error: productError } = await db.from('products')
    .select('id,price,published,file_path').eq('id', productId).maybeSingle();
  if (productError) return jsonError(req, 500, 'File unavailable');

  const isAdmin = await isAdminUser(db, user);
  if (!product || !product.file_path || (!isAdmin && product.published !== true)) {
    return jsonError(req, 404, 'File unavailable');
  }

  let allowed = isAdmin || product.price === 0;
  if (!allowed) {
    const { data: purchase, error: purchaseError } = await db.from('purchases')
      .select('product_id').eq('user_id', user.id).eq('product_id', productId).maybeSingle();
    if (purchaseError) return jsonError(req, 500, 'File unavailable');
    allowed = Boolean(purchase);
  }
  if (!allowed) return jsonError(req, 403, 'Purchase required');

  const { data, error } = await db.storage.from('product-files')
    .createSignedUrl(product.file_path, 60);
  if (error || !data?.signedUrl) return jsonError(req, 500, 'File unavailable');
  return json(req, { url: data.signedUrl, watermark: user.email, expiresInSeconds: 60 });
});
