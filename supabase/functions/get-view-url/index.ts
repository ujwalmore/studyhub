// View-only access: verifies entitlement, then mints a 60-second signed URL
// for the private product file. The app renders it in the in-website viewer
// with the buyer-email watermark and save/print blocks.
//
// Access rules:
//   - inactive accounts (suspended / missing profile / unknown role): always
//     blocked, admins included;
//   - admin (owner or co-admin): any product, published or not;
//   - purchaser: their product, published or not. Unpublishing removes a
//     product from the catalogue for new buyers; it must NOT lock out a
//     student who already paid and was approved. (Previously an unpublished
//     product returned 404 to everyone except admins, so unpublishing — or
//     a product that was never re-published after approval — left buyers
//     paid-but-locked.)
//   - free product: published only (a purchase row, if one exists, still
//     counts as purchaser access above);
//   - paid product, non-purchaser: published -> 403 "Purchase required"
//     (the Locked state); unpublished -> the same generic 404 as a missing
//     product, so a takedown does not confirm the product exists.
// Entitlement is decided before file readiness is revealed, and a file is
// only signed when file_path is a sane private-bucket path AND the object
// actually exists and is non-empty — createSignedUrl alone happily signs a
// path with no object behind it, which used to hand buyers a dead viewer.
//
// Unavoidable limitation: a signed URL is a bearer token. Anyone who obtains
// it can fetch the file until it expires (60s); it cannot be bound to the
// buyer, IP or watermark, and cannot be revoked early. Keep the TTL short
// and rate-limit minting (best-effort, per isolate — see _shared/util.ts).
import {
  json, jsonError, methodNotAllowed, preflight, serviceClient, requireUser,
  loadProfile, isActiveProfile, isAdminProfile,
  checkRateLimit, rateLimitHeaders,
} from '../_shared/util.ts';

const SIGNED_URL_TTL_SECONDS = 60;

// A ready file_path is a relative object key inside the private bucket:
// no scheme, no leading slash, no traversal, no backslashes/control chars.
function readyFilePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const path = value.trim();
  if (!path || path.length > 500) return null;
  if (path.startsWith('/') || path.includes('\\') || /[\u0000-\u001f\u007f]/.test(path)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return null; // URL / scheme, not a key
  const segments = path.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return null;
  return path;
}

// Confirm the object exists and is non-empty before signing. list() with a
// search term can return near matches, so the basename must match exactly
// and the entry must be a real object (folders come back with id null).
async function objectIsReady(
  db: ReturnType<typeof serviceClient>, path: string,
): Promise<boolean> {
  const slash = path.lastIndexOf('/');
  const folder = slash >= 0 ? path.slice(0, slash) : '';
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  try {
    const { data, error } = await db.storage.from('product-files')
      .list(folder, { limit: 1000, search: name });
    if (error || !data) return false;
    const entry = data.find((item) => item.name === name && item.id);
    if (!entry) return false;
    const size = Number((entry.metadata as { size?: unknown } | null)?.size);
    return !Number.isFinite(size) || size > 0;
  } catch {
    return false; // fail closed: never sign an unverified path
  }
}

// Only ever hand back a signed URL on this project's own storage origin.
function isProjectSignedUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  try {
    const url = new URL(value);
    const base = new URL(Deno.env.get('SUPABASE_URL') || '');
    const localBase = base.hostname === 'localhost' || base.hostname === '127.0.0.1';
    return url.origin === base.origin &&
      (url.protocol === 'https:' || localBase) &&
      url.pathname.includes('/storage/v1/object/sign/product-files/');
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return methodNotAllowed(req);

  const user = await requireUser(req);
  if (!user) return jsonError(req, 401, 'Login required');
  const body = await req.json().catch(() => ({}));
  const productId = body && typeof body.productId === 'string' ? body.productId : '';
  if (!productId || productId.length > 200) return jsonError(req, 400, 'Invalid request');

  const db = serviceClient();
  const profile = await loadProfile(db, user.id);
  if (!isActiveProfile(profile)) return jsonError(req, 403, 'Account unavailable');
  const isAdmin = isAdminProfile(user, profile);

  const rate = checkRateLimit(`get-view-url:${user.id}`, 60);
  if (!rate.allowed) {
    return json(req, { error: 'Too many requests. Please wait a minute.' }, 429, rateLimitHeaders(rate));
  }

  const { data: product, error: productError } = await db.from('products')
    .select('id,price,published,file_path').eq('id', productId).maybeSingle();
  if (productError) return jsonError(req, 500, 'File unavailable');
  if (!product) return jsonError(req, 404, 'File unavailable');

  const price = Number(product.price);
  if (!Number.isFinite(price) || price < 0) return jsonError(req, 500, 'File unavailable');
  const published = product.published === true;

  let allowed = isAdmin || (published && price <= 0);
  if (!allowed) {
    // Purchaser access survives unpublishing (see header). This lookup runs
    // for unpublished products too — that is the whole point of the fix.
    const { data: purchase, error: purchaseError } = await db.from('purchases')
      .select('product_id').eq('user_id', user.id).eq('product_id', productId).maybeSingle();
    if (purchaseError) return jsonError(req, 500, 'File unavailable');
    allowed = Boolean(purchase);
  }
  if (!allowed) {
    // Paid + published: honest Locked state. Anything unpublished: generic
    // 404, indistinguishable from a product that does not exist.
    return published && price > 0
      ? jsonError(req, 403, 'Purchase required')
      : jsonError(req, 404, 'File unavailable');
  }

  const filePath = readyFilePath(product.file_path);
  if (!filePath || !(await objectIsReady(db, filePath))) {
    return jsonError(req, 404, 'File unavailable');
  }

  const { data, error } = await db.storage.from('product-files')
    .createSignedUrl(filePath, SIGNED_URL_TTL_SECONDS, { download: false });
  if (error || !isProjectSignedUrl(data?.signedUrl)) {
    return jsonError(req, 500, 'File unavailable');
  }
  return json(req, {
    url: data.signedUrl,
    watermark: user.email || profile.email,
    expiresInSeconds: SIGNED_URL_TTL_SECONDS,
    expiresAt: new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000).toISOString(),
  }, 200, rateLimitHeaders(rate));
});
