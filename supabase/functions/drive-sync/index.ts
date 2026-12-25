// Admin-triggered / scheduled Drive sync. Same folders as
// scripts/drive-sync.mjs (that script is the manual fallback; keep the
// folder list and MIME allowlists in sync — classification/dedupe here are
// the reference behaviour).
// Only the owner admin or an owner-assigned co-admin may trigger it manually.
// Schedule it daily with Supabase pg_cron + pg_net (see README); the
// scheduled call must send header `x-sync-secret: <SYNC_SECRET>`
// (DRIVE_SYNC_SECRET is accepted as a fallback secret name).
// The service-role key is never accepted as (or used as a fallback for) the
// sync secret: if the x-sync-secret header is present, SYNC_SECRET (or
// DRIVE_SYNC_SECRET fallback) must be configured and match, otherwise the
// request fails closed with no fallback to the admin-user path.
//
// Dedupe: a Drive file can live in several of these folders (shared into
// both DBATU folders, or into MSBTE and Micro). Files are de-duplicated
// GLOBALLY by drive_file_id across every selected folder before upsert —
// previously each folder upserted separately, so the last folder processed
// silently overwrote section/board and the same file was counted as
// imported once per folder. The winning copy is chosen deterministically
// by classification strength (dedicated Micro folder > explicit signal in
// the file name > explicit signal in the nearest folder name > folder
// default; earlier folder wins ties), and counts are attributed to the
// winning source: sum(found) = sum(imported) + sum(skipped) +
// sum(duplicates), and sum(imported) is the number of unique rows written.
//
// Section classification (pyq / notes / micro), strongest signal first:
//   1. the dedicated Micro folder is always micro;
//   2. explicit words in the file name (micro/mini project > question
//      paper / PYQ / model answer > notes / manual / unit N / chapter N);
//   3. the same words in the nearest ancestor folder name, then outward;
//   4. the folder default (DBATU/MSBTE -> pyq, Micro -> micro).
// This applies to every folder, not just MSBTE: notes sitting in a DBATU
// folder now land in Notes, and a question paper inside a "Notes" folder
// stays a PYQ. Bare "unit" is not a notes signal ("Unit Operations" is a
// subject); "unit 3" is.
//
// Publishing rules:
//   - A newly imported file is auto-published only if its MIME type is on the
//     allowlist (PDF / raster image / plain text — resources are mainly
//     PDF). Anything else is imported unpublished for admin review.
//   - Re-sync preserves the existing published flag exactly, so an admin's
//     unpublish (or deliberate publish of a held file) is never overridden.
//   - Stale sweep: resources has no source column, so a single-source sync
//     cannot tell which rows came from that folder. Marking "missing" rows
//     unpublished is therefore done only after a complete all-source sync
//     in which every folder listed successfully and returned files; then
//     published rows whose drive_file_id was seen in no folder are
//     unpublished. Single-source syncs never unpublish anything.
//     KNOWN RISK: a manually added resource whose drive_file_id is not in
//     any synced folder also looks "stale" to this sweep and will be
//     unpublished by an all-source sync. There is no source column to tell
//     it apart; add one (and exempt manual rows) before relying on manual
//     Drive resources surviving a full sync.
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
const MAX_FILES_PER_FOLDER = 30_000;
const MAX_DEPTH = 20;

type Folder = typeof FOLDERS[number];
interface DriveFile { id: string; name: string; mimeType: string; size?: string; path: string[] }

function normalizeMime(value: unknown): string {
  return typeof value === 'string' ? value.split(';')[0].trim().toLowerCase() : '';
}

// List a folder recursively. Cycle guard is the ancestor chain (a folder
// shared into two branches is listed under both; the global file dedupe
// sorts out the overlap), pagination tokens must not repeat, and a folder
// that cannot be listed completely throws — a partial listing must never
// be treated as the folder's true contents.
async function listFolder(
  folderId: string, apiKey: string, path: string[] = [],
  ancestors = new Set<string>(), depth = 0,
): Promise<{ files: DriveFile[]; malformed: number }> {
  if (ancestors.has(folderId)) return { files: [], malformed: 0 }; // cycle
  if (depth > MAX_DEPTH) throw new Error('drive_list_failed');
  ancestors.add(folderId);
  const files: DriveFile[] = [];
  let malformed = 0;
  let pageToken = '';
  const seenTokens = new Set<string>();
  try {
    do {
      const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
      const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const res = await fetch(url, {
        headers: { 'X-Goog-Api-Key': apiKey }, // key in header, never the URL/logs
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new Error('drive_list_failed');
      }
      const data = await res.json();
      for (const f of data.files || []) {
        if (!f || typeof f.id !== 'string' || !f.id ||
            typeof f.name !== 'string' || !f.name.trim() ||
            typeof f.mimeType !== 'string' || !f.mimeType) {
          malformed += 1;
          continue;
        }
        if (normalizeMime(f.mimeType) === 'application/vnd.google-apps.folder') {
          const sub = await listFolder(f.id, apiKey, [...path, f.name], ancestors, depth + 1);
          files.push(...sub.files);
          malformed += sub.malformed;
        } else {
          files.push({ ...f, path });
        }
        if (files.length > MAX_FILES_PER_FOLDER) throw new Error('drive_list_failed');
      }
      pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
      if (pageToken) {
        if (seenTokens.has(pageToken)) throw new Error('drive_list_failed');
        seenTokens.add(pageToken);
      }
    } while (pageToken);
  } finally {
    ancestors.delete(folderId);
  }
  return { files, malformed };
}

function signalSection(text: string): string | null {
  const hay = text.toLowerCase().replace(/[_-]+/g, ' ');
  if (/\bmicro\s*project|\bmini\s*project|\bmicroproject/.test(hay)) return 'micro';
  if (/question\s*paper|previous\s*year|\bpyq\b|model\s*answer|question\s*bank/.test(hay)) return 'pyq';
  if (/\bnotes?\b|\bmanual\b|\bunit\s*\d|\bchapter\s*\d|\blecture/.test(hay)) return 'notes';
  return null;
}

// Returns the section plus a strength score used to pick the winning copy
// when the same file appears in more than one folder (see header).
function classify(file: DriveFile, folder: Folder): { section: string; score: number } {
  if (folder.key === 'micro') return { section: 'micro', score: 40 };
  const fromName = signalSection(file.name);
  if (fromName) return { section: fromName, score: 30 };
  for (let i = file.path.length - 1; i >= 0; i--) {
    const fromPath = signalSection(file.path[i]);
    if (fromPath) return { section: fromPath, score: 20 };
  }
  return { section: folder.section, score: 10 };
}

function parseMeta(file: DriveFile, folder: Folder, syncedAt: string) {
  const hay = [...file.path, file.name].join(' ');
  const year = (hay.match(/20(1[5-9]|2[0-9])/) || [])[0] || '';
  const session = /winter/i.test(hay) ? 'Winter' : /summer/i.test(hay) ? 'Summer' : '';
  const semMatch = hay.match(/sem(?:ester)?\s*[- ]?([1-8])/i) ||
    hay.match(/\b([1-8])(?:st|nd|rd|th)\s*[- ]?sem/i);
  const unitMatch = hay.match(/unit\s*[- ]?(\d+)/i);
  const mime = normalizeMime(file.mimeType);
  const { section, score } = classify(file, folder);
  const title = file.name.replace(/\.[A-Za-z0-9]{1,10}$/, '').trim() || file.name.trim();
  const size = file.size === undefined ? NaN : Number(file.size);
  return {
    score,
    row: {
      drive_file_id: file.id, section,
      title: title.slice(0, 300),
      department: /information technology|\bIT\b/i.test(hay) ? 'Information Technology' : /computer/i.test(hay) ? 'Computer Engineering' : '',
      board: folder.board, academic_year: year, session,
      semester: semMatch ? Number(semMatch[1]) : null,
      subject: (file.path[file.path.length - 1] || title).slice(0, 200),
      unit: unitMatch ? `Unit ${unitMatch[1]}` : '',
      mime_type: mime,
      size_bytes: Number.isFinite(size) && size >= 0 ? size : null,
      // New rows: allowlisted types publish immediately, the rest wait for
      // admin review. Existing rows keep their flag (applied by the caller).
      published: AUTO_PUBLISH_MIME.has(mime), synced_at: syncedAt,
    },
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

interface SourceResult {
  source: string; found: number; imported: number; added: number;
  updated: number; heldForReview: number; skipped: number; duplicates: number;
  error?: string;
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

  // Strict body: malformed JSON must not silently mean "sync everything"
  // (which also arms the stale sweep).
  const rawBody = await req.text().catch(() => '');
  let body: Record<string, unknown> = {};
  if (rawBody.trim()) {
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad_body');
      body = parsed;
    } catch {
      return jsonError(req, 400, 'Invalid request');
    }
  }
  if (body.source !== undefined && typeof body.source !== 'string') {
    return jsonError(req, 400, 'Invalid source');
  }
  const source = typeof body.source === 'string' ? body.source : '';
  const allSources = !source || source === 'all';
  if (!allSources && !FOLDERS.some((f) => f.key === source)) {
    return jsonError(req, 400, 'Invalid source');
  }

  const db = serviceClient();
  const syncedAt = new Date().toISOString();
  const selected = FOLDERS.filter((f) => allSources || f.key === source);
  const results: SourceResult[] = selected.map((folder) => ({
    source: folder.key, found: 0, imported: 0, added: 0, updated: 0,
    heldForReview: 0, skipped: 0, duplicates: 0,
  }));
  const startedAt = new Map(selected.map((folder) => [folder.key, new Date().toISOString()]));
  const seenIds = new Set<string>();
  // Global dedupe: drive_file_id -> winning row + attribution.
  const winners = new Map<string, {
    row: ReturnType<typeof parseMeta>['row']; source: string; score: number; folderIndex: number;
  }>();
  let everyFolderOk = true;

  for (const [folderIndex, folder] of selected.entries()) {
    const result = results[folderIndex];
    try {
      const { files, malformed } = await listFolder(folder.id, apiKey);
      result.found = files.length + malformed;
      result.skipped += malformed;
      if (files.length === 0) everyFolderOk = false; // empty listing: do not trust it for a sweep
      for (const file of files) {
        // Every file present in Drive counts as "seen" for the stale sweep,
        // even skipped/held types: presence, not publishability, is what
        // proves the row is not stale.
        seenIds.add(file.id);
        if (SKIP_MIME.has(normalizeMime(file.mimeType))) {
          result.skipped += 1;
          continue;
        }
        const { row, score } = parseMeta(file, folder, syncedAt);
        const current = winners.get(file.id);
        if (!current) {
          winners.set(file.id, { row, source: folder.key, score, folderIndex });
        } else {
          result.duplicates += 1;
          // Stronger classification wins; ties keep the earlier folder.
          if (score > current.score ||
              (score === current.score && folderIndex < current.folderIndex)) {
            winners.set(file.id, { row, source: folder.key, score, folderIndex });
          }
        }
      }
    } catch {
      everyFolderOk = false;
      result.error = 'Drive sync failed';
    }
  }

  // Upsert the unique winners once, preserving an admin's published choice.
  let writeFailed = false;
  const winnerList = [...winners.values()];
  if (winnerList.length > 0) {
    try {
      const existing = new Map<string, boolean>();
      for (let i = 0; i < winnerList.length; i += 500) {
        const ids = winnerList.slice(i, i + 500).map((w) => w.row.drive_file_id);
        const { data, error } = await db.from('resources')
          .select('drive_file_id,published').in('drive_file_id', ids);
        if (error) throw new Error('sync_failed');
        (data || []).forEach((r) => existing.set(r.drive_file_id, r.published));
      }
      for (const winner of winnerList) {
        const result = results.find((r) => r.source === winner.source)!;
        result.imported += 1;
        if (existing.has(winner.row.drive_file_id)) {
          winner.row.published = existing.get(winner.row.drive_file_id)!;
          result.updated += 1;
        } else {
          result.added += 1;
          if (!winner.row.published) result.heldForReview += 1;
        }
      }
      for (let i = 0; i < winnerList.length; i += 500) {
        const { error } = await db.from('resources')
          .upsert(winnerList.slice(i, i + 500).map((w) => w.row), { onConflict: 'drive_file_id' });
        if (error) throw new Error('sync_failed');
      }
    } catch {
      writeFailed = true;
      everyFolderOk = false;
      console.error('[drive-sync] resource upsert failed');
    }
  }

  // Record one sync_runs row per source with the final attributed counts.
  // sync_runs has no duplicates column, so its skipped = skipped + duplicates
  // (found = imported + skipped there); the response keeps them separate.
  let runRecordFailed = false;
  for (const result of results) {
    const failed = Boolean(result.error) || writeFailed;
    const { error: runError } = await db.from('sync_runs').insert(failed
      ? {
          source: result.source, error: 'Drive sync failed',
          started_at: startedAt.get(result.source), finished_at: new Date().toISOString(),
        }
      : {
          source: result.source, found: result.found, added: result.added,
          updated: result.updated, skipped: result.skipped + result.duplicates,
          started_at: startedAt.get(result.source), finished_at: new Date().toISOString(),
        });
    if (runError) {
      runRecordFailed = true;
      console.error('[drive-sync] could not record run for', result.source);
    }
  }

  const totals = results.reduce((acc, r) => ({
    found: acc.found + r.found,
    imported: acc.imported + r.imported,
    added: acc.added + r.added,
    updated: acc.updated + r.updated,
    heldForReview: acc.heldForReview + r.heldForReview,
    skipped: acc.skipped + r.skipped,
    duplicates: acc.duplicates + r.duplicates,
  }), { found: 0, imported: 0, added: 0, updated: 0, heldForReview: 0, skipped: 0, duplicates: 0 });

  if (writeFailed) {
    return json(req, { ok: false, results, totals, staleSweep: 'skipped', error: 'Drive sync failed' }, 500);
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
      return json(req, { ok: false, results, totals, staleSweep: 'failed', error: 'Drive sync failed' }, 500);
    }
  }

  const ok = !runRecordFailed && results.every((r) => !r.error);
  return json(req, { ok, results, totals, staleUnpublished, staleSweep }, ok ? 200 : 500);
});
