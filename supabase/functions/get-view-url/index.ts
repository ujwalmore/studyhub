// View-only access: verifies purchase (or free product / admin), then mints
// a 60-second signed URL for the private product file. The app renders it in
// the in-website viewer with the buyer-email watermark and save/print blocks.
// See docs/VIEWER.md for the stronger server-rendered-pages upgrade path.
import { cors, json, serviceClient, requireUser } from '../_shared/util.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const user = await requireUser(req);
  if (!user) return json({ error: 'Login required' }, 401);
  const { productId } = await req.json().catch(() => ({}));
  const db = serviceClient();

  const { data: product } = await db.from('products').select('*').eq('id', productId).single();
  if (!product?.file_path) return json({ error: 'File not uploaded yet' }, 404);

  const isAdmin = (user.email || '').toLowerCase() === 'studyhubowner@gmail.com';
  let allowed = isAdmin || product.price === 0;
  if (!allowed) {
    const { data: purchase } = await db.from('purchases').select('*')
      .eq('user_id', user.id).eq('product_id', productId).maybeSingle();
    allowed = Boolean(purchase);
  }
  if (!allowed) return json({ error: 'Purchase required' }, 403);

  const { data, error } = await db.storage.from('product-files')
    .createSignedUrl(product.file_path, 60);
  if (error) return json({ error: error.message }, 500);
  return json({ url: data.signedUrl, watermark: user.email, expiresInSeconds: 60 });
});
