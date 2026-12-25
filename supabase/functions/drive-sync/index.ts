// Admin-triggered / scheduled Drive sync. Same logic as scripts/drive-sync.mjs.
// Only the owner admin or an owner-assigned co-admin may trigger it manually.
// Schedule it daily with Supabase pg_cron + pg_net (see README); the
// scheduled call must send header `x-sync-secret: <SYNC_SECRET>` (DRIVE_SYNC_SECRET is accepted as a fallback secret name).
// The service-role key is never accepted as (or used as a fallback for) the
// sync secret: if the x-sync-secret header is present, SYNC_SECRET (or DRIVE_SYNC_SECRET fallback) must be
// configured and match, otherwise the request fails closed with no fallback
// to the admin-user path.
//
// Publishing rules:
//   - A newly imported file is auto-published only if its MIME type is on the
//     allowlist (PDF / raster image / plain text — resources are mainly
//     PDF). Anything else is imported unpublished for admin review.
//   - Re-sync preserves the existing published flag exactly, so an admin's
//     unpublish (or deliberate publish of a held file) is never overridden.
//   - Stale sweep: resources has no source column, so a single-source sync
//     cannot tell which rows came from that folder (dbatu-1/dbatu-2 overlap
//     in section+board). Marking "missing" rows unpublished is therefore
//     done only after a complete all-source sync in which every folder
//     listed successfully and returned files; then published rows whose
//     drive_file_id was seen in no folder are unpublished. Single-source
//     syncs never unpublish anything.
import {
  json, jsonError, methodNotAllowed, preflight, serviceClient, requireUser,
  isAdminUser, timingSafeEqual,
} from '../_shared/util.ts';

const FOLDERS = [
  { key: 'dbatu-1', id: '1CPd_YlMDRUDD1EKDbwWwHBk0axFU49lk', section: 'pyq', board: 'DBATU' },
  { key: 'dbatu-2', id: '1MOlWPY4tcmA3H3dBQnczf9_emiAkCh0T', section: 'pyq', board: 'DBATU' },
  { key: 'msbte', id: '1yDKVz-ObRfclR0Bk6fT9O1ByjCsYmeo8', section: 'pyq', board: 'MSBTE' },
  { key: 'micro', id: '1nv8bVPK9k2ZyPw-Ch1CeLCRT6Yq3BDKM', section: 'micro', board: 'MSBTE' },
];
// Never imported at all (native Google formats have no alt=media bytes;
// executables / opaque binaries are not study material).
const SKIP_MIME = new Set([
  'application/vnd.google-apps.document', 'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.spreadsheet', 'application/x-msdownload',
  'application/octet-stream',
]);
// Auto-publish allowlist for NEW rows. Excludes text/html and image/svg+xml
// (scriptable). Keep in sync with scripts/drive-sync.mjs and the
// get-resource-file streaming allowlist.
const AUTO_PUBLISH_MIME = new Set([
  'application/pdf',
  'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp',
  'text/plain',
]);

async function listFolder(
  folderId: string, apiKey: string, path: string[] = [], visited = new Set<string>(),
): Promise<any[]> {
  if (visited.has(folderId)) return []; // folder cycle guard
  visited.add(folderId);
  const files: any[] = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=1000&key=${encodeURIComponent(apiKey)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error('drive_list_failed');
    }
    const data = await res.json();
    for (const f of data.files || []) {
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        files.push(...await listFolder(f.id, apiKey, [...path, f.name], visited));
      } else {
        files.push({ ...f, path });
      }
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return files;
}

function parseMeta(file: any, folder: any) {
  const hay = [...file.path, file.name].join(' ');
  const year = (hay.match(/20(1[5-9]|2[0-9])/) || [])[0] || '';
  const session = /winter/i.test(hay) ? 'Winter' : /summer/i.test(hay) ? 'Summer' : '';
  const semMatch = hay.match(/sem(?:ester)?\s*[- ]?([1-8])/i);
  let section = folder.section;
  if (folder.key === 'msbte' && /notes|manual|unit/i.test(hay) && !/question|pyq|model answer/i.test(hay)) section = 'notes';
  const mime = typeof file.mimeType === 'string' ? file.mimeType.split(';')[0].trim().toLowerCase() : '';
  return {
    drive_file_id: file.id, section,
    title: file.name.replace(/\.[^.]+$/, ''),
    department: /information technology|\bIT\b/i.test(hay) ? 'Information Technology' : /computer/i.test(hay) ? 'Computer Engineering' : '',
    board: folder.board, academic_year: year, session,
    semester: semMatch ? Number(semMatch[1]) : null,
    subject: file.path[file.path.length - 1] || file.name.replace(/\.[^.]+$/, ''),
    unit: '', mime_type: file.mimeType, size_bytes: file.size ? Number(file.size) : null,
    // New rows: allowlisted types publish immediately, the rest wait for
    // admin review. Existing rows keep their flag (applied by the caller).
    published: AUTO_PUBLISH_MIME.has(mime), synced_at: new Date().toISOString(),
  };
}

// Unpublish published resources that no folder contained. Only called after
// a complete, successful all-source sync (see header). Returns the count.
async function unpublishStale(db: ReturnType<typeof serviceClient>, seenIds: Set<string>): Promise<number> {
  const stale: string[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db.from('resources')
      .select('drive_file_id').eq('published', true)
      .order('drive_file_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error('stale_scan_failed');
    for (const row of data || []) {
      if (!seenIds.has(row.drive_file_id)) stale.push(row.drive_file_id);
    }
    if (!data || data.length < pageSize) break;
  }
  for (let i = 0; i < stale.length; i += 500) {
    const { error } = await db.from('resources')
      .update({ published: false })
      .in('drive_file_id', stale.slice(i, i + 500)).eq('published', true);
    if (error) throw new Error('stale_update_failed');
  }
  return stale.length;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return methodNotAllowed(req);

  const presentedSecret = req.headers.get('x-sync-secret');
  if (presentedSecret !== null) {
    // Scheduled path: fail closed. A missing SYNC_SECRET/DRIVE_SYNC_SECRET or a wrong secret
    // is an error, never a reason to fall back to another credential
    // (in particular not the service-role key).
    const secret = Deno.env.get('SYNC_SECRET') || Deno.env.get('DRIVE_SYNC_SECRET');
    if (!secret) return jsonError(req, 500, 'Service unavailable');
    if (!(await timingSafeEqual(presentedSecret, secret))) {
      return jsonError(req, 401, 'Unauthorized');
    }
  } else {
    // Manual path: owner admin or owner-assigned co-admin only.
    const user = await requireUser(req);
    if (!user || !(await isAdminUser(serviceClient(), user))) {
      return jsonError(req, 403, 'Admin only');
    }
  }

  const apiKey = Deno.env.get('GOOGLE_DRIVE_API_KEY');
  if (!apiKey) return jsonError(req, 500, 'Service unavailable');

  const body = await req.json().catch(() => ({}));
  const source = body && typeof body.source === 'string' ? body.source : '';
  const allSources = !source || source === 'all';
  if (!allSources && !FOLDERS.some((f) => f.key === source)) {
    return jsonError(req, 400, 'Invalid source');
  }

  const db = serviceClient();
  const results: any[] = [];
  const seenIds = new Set<string>();
  let everyFolderOk = true;
  for (const folder of FOLDERS.filter((f) => allSources || f.key === source)) {
    const started = new Date().toISOString();
    try {
      const files = await listFolder(folder.id, apiKey);
      // Every file present in Drive counts as "seen" for the stale sweep,
      // even skipped/held types: presence, not publishability, is what
      // proves the row is not stale.
      files.forEach((f) => { if (f.id) seenIds.add(f.id); });
      const parsed = files.filter((f) => !SKIP_MIME.has(f.mimeType)).map((f) => parseMeta(f, folder));
      // Same Drive file can appear in overlapping folders. Dedupe before
      // upsert: Postgres cannot update the same conflict row twice in one batch.
      const rows = [...new Map(parsed.map((r) => [r.drive_file_id, r])).values()];
      // Preserve an admin's published/unpublished choice and count added vs updated.
      const existing = new Map<string, boolean>();
      for (let i = 0; i < rows.length; i += 500) {
        const ids = rows.slice(i, i + 500).map((r) => r.drive_file_id);
        const { data, error } = await db.from('resources').select('drive_file_id,published').in('drive_file_id', ids);
        if (error) throw new Error('sync_failed');
        (data || []).forEach((r) => existing.set(r.drive_file_id, r.published));
      }
      rows.forEach((r) => { if (existing.has(r.drive_file_id)) r.published = existing.get(r.drive_file_id)!; });
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await db.from('resources').upsert(rows.slice(i, i + 500), { onConflict: 'drive_file_id' });
        if (error) throw new Error('sync_failed');
      }
      const added = rows.filter((r) => !existing.has(r.drive_file_id)).length;
      const heldForReview = rows.filter((r) => !existing.has(r.drive_file_id) && !r.published).length;
      const updated = rows.length - added;
      const { error: runError } = await db.from('sync_runs').insert({
        source: folder.key, found: files.length, added, updated,
        skipped: files.length - rows.length, started_at: started, finished_at: new Date().toISOString(),
      });
      if (runError) throw new Error('sync_failed');
      if (files.length === 0) everyFolderOk = false; // empty listing: do not trust it for a sweep
      results.push({ source: folder.key, found: files.length, imported: rows.length, added, updated, heldForReview });
    } catch {
      everyFolderOk = false;
      const { error: runError } = await db.from('sync_runs').insert({
        source: folder.key, error: 'Drive sync failed', started_at: started, finished_at: new Date().toISOString(),
      });
      if (runError) console.error('[drive-sync] could not record failed run for', folder.key);
      results.push({ source: folder.key, error: 'Drive sync failed' });
    }
  }

  // Stale sweep only on a complete all-source sync (see header). A partial
  // or single-source sync must never unpublish rows it cannot attribute.
  let staleUnpublished = 0;
  let staleSweep: 'done' | 'skipped' = 'skipped';
  if (allSources && everyFolderOk && seenIds.size > 0) {
    try {
      staleUnpublished = await unpublishStale(db, seenIds);
      staleSweep = 'done';
    } catch {
      console.error('[drive-sync] stale sweep failed');
      return json(req, { ok: false, results, staleSweep: 'failed', error: 'Drive sync failed' }, 500);
    }
  }

  const ok = results.every((r) => !r.error);
  return json(req, { ok, results, staleUnpublished, staleSweep }, ok ? 200 : 500);
});
