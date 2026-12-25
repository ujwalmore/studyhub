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
// Both require a Supabase Authorization bearer token. Responses are binary
// with Content-Type / Content-Disposition set from the stored metadata and
// Cache-Control: no-store. Errors are generic JSON.
import {
  corsHeaders, jsonError, methodNotAllowed, NO_STORE, preflight,
  requireUser, serviceClient, isAccountBlocked,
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
  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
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
  if (await isAccountBlocked(db, user.id)) return jsonError(req, 403, 'Account unavailable');

  // Published only — for everyone, including admins. An unpublished resource
  // is a takedown and must not stream. Missing and unpublished return the
  // same generic 404 so existence is not leaked.
  const { data: resource, error } = await db.from('resources')
    .select('id,title,mime_type,drive_file_id,published')
    .eq('id', resourceId).maybeSingle();
  if (error) return jsonError(req, 500, 'File unavailable');
  if (!resource || resource.published !== true || !resource.drive_file_id) {
    return jsonError(req, 404, 'File unavailable');
  }

  const apiKey = Deno.env.get('GOOGLE_DRIVE_API_KEY');
  if (!apiKey) return jsonError(req, 500, 'File unavailable');

  // Forward a single Range header so PDF viewers can fetch byte ranges;
  // anything malformed is ignored and the full file is streamed.
  const range = req.headers.get('Range');
  const upstreamHeaders: Record<string, string> = {};
  if (range && /^bytes=\d*-\d*$/.test(range.trim())) upstreamHeaders.Range = range.trim();

  let upstream: Response;
  try {
    upstream = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(resource.drive_file_id)}` +
        `?alt=media&key=${encodeURIComponent(apiKey)}`,
      { headers: upstreamHeaders, signal: req.signal },
    );
  } catch {
    return jsonError(req, 502, 'File unavailable');
  }
  if ((!upstream.ok && upstream.status !== 206) || !upstream.body) {
    await upstream.body?.cancel().catch(() => {});
    return jsonError(req, upstream.status === 404 ? 404 : 502, 'File unavailable');
  }

  // Stored metadata wins; fall back to the upstream type only if it is also
  // allowlisted. Anything else is refused rather than streamed with a
  // guessed/scriptable content type.
  const storedMime = normalizeMime(resource.mime_type);
  const upstreamMime = normalizeMime(upstream.headers.get('Content-Type'));
  const mime = ALLOWED_MIME[storedMime] ? storedMime
    : ALLOWED_MIME[upstreamMime] ? upstreamMime : '';
  if (!mime) {
    await upstream.body.cancel().catch(() => {});
    return jsonError(req, 415, 'File unavailable');
  }

  const headers: Record<string, string> = {
    ...corsHeaders(req),
    'Content-Type': mime === 'text/plain' ? 'text/plain; charset=utf-8' : mime,
    'Content-Disposition': contentDisposition(mode, safeFilename(resource.title, ALLOWED_MIME[mime])),
    'Cache-Control': NO_STORE,
    'X-Content-Type-Options': 'nosniff',
  };
  if (mime === 'text/plain') headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
  const contentLength = upstream.headers.get('Content-Length');
  if (contentLength && /^\d+$/.test(contentLength)) headers['Content-Length'] = contentLength;
  if (upstream.status === 206) {
    const contentRange = upstream.headers.get('Content-Range');
    if (contentRange) headers['Content-Range'] = contentRange;
    headers['Accept-Ranges'] = 'bytes';
  }

  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers });
});
