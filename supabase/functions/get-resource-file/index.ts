// Authenticated streaming proxy for free Drive resources.
//
// The client sends only a resource id (+ mode). The Drive file id is loaded
// server-side with the service role and never returned: the file bytes are
// streamed from Drive (alt=media) through this function, so the browser
// never needs a drive.google.com link or the drive_file_id. That only hides
// the id from new clients — see the report/README note that existing
// "anyone with the link" Drive sharing still lets anyone who already has an
// id fetch the file directly from Google.
//
// Contract:
//   POST { resourceId, mode?: 'inline' | 'attachment' }   (aliases: id,
//        preview/view -> inline, download -> attachment)
//   GET  ?resourceId=<uuid>&mode=inline|attachment
// Both require a Supabase Authorization bearer token AND an active account
// (profile exists, known role, not suspended — admins included). Responses
// are binary with Content-Type / Content-Disposition set from the stored
// metadata, Cache-Control: no-store and RateLimit-* headers; minting is
// throttled best-effort per isolate (see _shared/util.ts) because this
// proxy spends real Drive bandwidth. Errors are generic JSON.
import {
  corsHeaders, json, jsonError, methodNotAllowed, NO_STORE, preflight,
  requireUser, serviceClient, loadProfile, isActiveProfile,
  checkRateLimit, rateLimitHeaders,
} from '../_shared/util.ts';

// Only these types are ever streamed. Deliberately excludes text/html and
// image/svg+xml (scriptable), office/zip/executables and Google-apps types:
// resources are overwhelmingly PDF, plus occasional images/plain text.
// Keep in sync with the drive-sync auto-publish allowlist.
const ALLOWED_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'text/plain': 'txt',
};

function normalizeMime(value: unknown): string {
  return typeof value === 'string' ? value.split(';')[0].trim().toLowerCase() : '';
}

function safeFilename(title: unknown, extension: string): string {
  const base = (typeof title === 'string' ? title : '')
    .replace(/[\u0000-\u001f\u007f/\\?%*:|"<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'studyhub-resource';
  return base.toLowerCase().endsWith(`.${extension}`) ? base : `${base}.${extension}`;
}

function contentDisposition(mode: 'inline' | 'attachment', filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  // encodeURIComponent leaves ' ( ) * ! unescaped; ' in particular would
  // break the RFC 5987 filename* quoting, so percent-encode those too.
  const encoded = encodeURIComponent(filename)
    .replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

// A single, sane byte range only: bytes=start-end | start- | -suffix.
// Anything else (multi-range, reversed, empty, absurd) is ignored and the
// full file is streamed, which every viewer handles.
function validRange(value: string | null): string | null {
  if (!value) return null;
  const match = value.trim().match(/^bytes=(\d{1,15})-(\d{1,15})?$|^bytes=-(\d{1,15})$/);
  if (!match) return null;
  if (match[3] !== undefined) return Number(match[3]) > 0 ? value.trim() : null;
  if (match[2] !== undefined && Number(match[2]) < Number(match[1])) return null;
  return value.trim();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'GET' && req.method !== 'POST') {
    return methodNotAllowed(req, 'GET, POST, OPTIONS');
  }

  const user = await requireUser(req);
  if (!user) return jsonError(req, 401, 'Login required');

  const url = new URL(req.url);
  let resourceId = url.searchParams.get('resourceId') || url.searchParams.get('id') || '';
  let modeRaw = url.searchParams.get('mode') || '';
  if (req.method === 'POST') {
    const body = await req.json().catch(() => ({}));
    if (!resourceId && body && typeof body === 'object') {
      resourceId = typeof body.resourceId === 'string' ? body.resourceId
        : typeof body.resource_id === 'string' ? body.resource_id
        : typeof body.id === 'string' ? body.id : '';
    }
    if (!modeRaw && body && typeof body === 'object' && typeof body.mode === 'string') {
      modeRaw = body.mode;
    }
  }
  if (!resourceId || resourceId.length > 100) return jsonError(req, 400, 'Invalid request');

  const modeInput = (modeRaw || 'inline').toLowerCase();
  const mode: 'inline' | 'attachment' | null =
    ['inline', 'preview', 'view'].includes(modeInput) ? 'inline'
    : ['attachment', 'download'].includes(modeInput) ? 'attachment'
    : null;
  if (!mode) return jsonError(req, 400, 'Invalid request');

  const db = serviceClient();
  const profile = await loadProfile(db, user.id);
  if (!isActiveProfile(profile)) return jsonError(req, 403, 'Account unavailable');

  // Generous: the app fetches one blob per preview/download (plus intent
  // prefetch), so 240/min only bites scripted scraping of the library.
  const rate = checkRateLimit(`get-resource-file:${user.id}`, 240);
  if (!rate.allowed) {
    return json(req, { error: 'Too many requests. Please wait a minute.' }, 429, rateLimitHeaders(rate));
  }

  // Published only — for everyone, including admins. An unpublished resource
  // is a takedown and must not stream. Missing and unpublished return the
  // same generic 404 so existence is not leaked.
  const { data: resource, error } = await db.from('resources')
    .select('id,title,mime_type,drive_file_id,published,size_bytes')
    .eq('id', resourceId).maybeSingle();
  if (error) return jsonError(req, 500, 'File unavailable');
  if (!resource || resource.published !== true ||
      typeof resource.drive_file_id !== 'string' ||
      !/^[A-Za-z0-9_-]{10,200}$/.test(resource.drive_file_id) ||
      (resource.size_bytes !== null && resource.size_bytes !== undefined &&
        Number(resource.size_bytes) === 0)) {
    return jsonError(req, 404, 'File unavailable');
  }

  // A stored type outside the allowlist is refused before spending any
  // Drive bandwidth, even if Drive would now report a different type:
  // metadata/upstream disagreement is a review problem, not a stream.
  const storedMime = normalizeMime(resource.mime_type);
  if (storedMime && !ALLOWED_MIME[storedMime]) {
    return jsonError(req, 415, 'File unavailable');
  }

  const apiKey = Deno.env.get('GOOGLE_DRIVE_API_KEY');
  if (!apiKey) return jsonError(req, 500, 'File unavailable');

  // Forward a single valid Range header so PDF viewers can fetch byte
  // ranges; anything malformed is ignored and the full file is streamed.
  const range = validRange(req.headers.get('Range'));
  // API key in a header, never the URL: URLs end up in logs.
  const upstreamHeaders: Record<string, string> = { 'X-Goog-Api-Key': apiKey };
  if (range) upstreamHeaders.Range = range;

  // Bound the wait for upstream headers (30s) without capping the body
  // stream itself: a large PDF on a slow connection may legitimately take
  // longer than that to download. Client disconnect still aborts the body.
  const controller = new AbortController();
  const abortFromClient = () => controller.abort();
  if (req.signal.aborted) controller.abort();
  else req.signal.addEventListener('abort', abortFromClient, { once: true });
  const headerTimer = setTimeout(() => controller.abort(), 30_000);
  let upstream: Response;
  try {
    upstream = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(resource.drive_file_id)}?alt=media`,
      { headers: upstreamHeaders, signal: controller.signal },
    );
  } catch {
    return jsonError(req, 502, 'File unavailable');
  } finally {
    clearTimeout(headerTimer);
  }
  if ((!upstream.ok && upstream.status !== 206) || !upstream.body) {
    await upstream.body?.cancel().catch(() => {});
    return jsonError(req, upstream.status === 404 ? 404 : 502, 'File unavailable');
  }

  // Stored metadata wins; fall back to the upstream type only if it is also
  // allowlisted. Anything else is refused rather than streamed with a
  // guessed/scriptable content type.
  const upstreamMime = normalizeMime(upstream.headers.get('Content-Type'));
  const mime = ALLOWED_MIME[storedMime] ? storedMime
    : ALLOWED_MIME[upstreamMime] ? upstreamMime : '';
  if (!mime) {
    await upstream.body.cancel().catch(() => {});
    return jsonError(req, 415, 'File unavailable');
  }

  const headers: Record<string, string> = {
    ...corsHeaders(req),
    ...rateLimitHeaders(rate),
    'Content-Type': mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime,
    'Content-Disposition': contentDisposition(mode, safeFilename(resource.title, ALLOWED_MIME[mime])),
    'Cache-Control': NO_STORE,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Accept-Ranges': 'bytes',
  };
  if (mime === 'text/plain') headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
  const contentLength = upstream.headers.get('Content-Length');
  if (contentLength && /^\d{1,15}$/.test(contentLength)) headers['Content-Length'] = contentLength;
  if (upstream.status === 206) {
    // Never relay a 206 without a coherent Content-Range: viewers trust it
    // to place bytes, and a lying/absent one corrupts the preview.
    const contentRange = upstream.headers.get('Content-Range') || '';
    const match = contentRange.match(/^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15}|\*)$/);
    const coherent = match && Number(match[2]) >= Number(match[1]) &&
      (match[3] === '*' || Number(match[2]) < Number(match[3])) &&
      (!headers['Content-Length'] ||
        Number(headers['Content-Length']) === Number(match[2]) - Number(match[1]) + 1);
    if (!coherent) {
      await upstream.body.cancel().catch(() => {});
      return jsonError(req, 502, 'File unavailable');
    }
    headers['Content-Range'] = contentRange;
  }

  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers });
});
