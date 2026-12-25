// Admin-triggered / scheduled Drive sync. Same logic as scripts/drive-sync.mjs.
// Only the owner admin or an owner-assigned co-admin may trigger it manually.
// Schedule it daily with Supabase pg_cron + pg_net (see README); the
// scheduled call must send header `x-sync-secret: <SYNC_SECRET>` (DRIVE_SYNC_SECRET is accepted as a fallback secret name).
// The service-role key is never accepted as (or used as a fallback for) the
// sync secret: if the x-sync-secret header is present, SYNC_SECRET (or DRIVE_SYNC_SECRET fallback) must be
// configured and match, otherwise the request fails closed with no fallback
// to the admin-user path.
import { cors, json, serviceClient, requireUser, isAdminUser } from '../_shared/util.ts';

const FOLDERS = [
  { key: 'dbatu-1', id: '1CPd_YlMDRUDD1EKDbwWwHBk0axFU49lk', section: 'pyq', board: 'DBATU' },
  { key: 'dbatu-2', id: '1MOlWPY4tcmA3H3dBQnczf9_emiAkCh0T', section: 'pyq', board: 'DBATU' },
  { key: 'msbte', id: '1yDKVz-ObRfclR0Bk6fT9O1ByjCsYmeo8', section: 'pyq', board: 'MSBTE' },
  { key: 'micro', id: '1nv8bVPK9k2ZyPw-Ch1CeLCRT6Yq3BDKM', section: 'micro', board: 'MSBTE' },
];
const SKIP_MIME = ['application/vnd.google-apps.document', 'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.spreadsheet', 'application/x-msdownload', 'application/octet-stream'];

async function listFolder(folderId: string, apiKey: string, path: string[] = []): Promise<any[]> {
  const files: any[] = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=1000&key=${apiKey}${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Drive list failed ${res.status}`);
    const data = await res.json();
    for (const f of data.files || []) {
      if (f.mimeType === 'application/vnd.google-apps.folder') files.push(...await listFolder(f.id, apiKey, [...path, f.name]));
      else files.push({ ...f, path });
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
  return {
    drive_file_id: file.id, section,
    title: file.name.replace(/\.[^.]+$/, ''),
    department: /information technology|\bIT\b/i.test(hay) ? 'Information Technology' : /computer/i.test(hay) ? 'Computer Engineering' : '',
    board: folder.board, academic_year: year, session,
    semester: semMatch ? Number(semMatch[1]) : null,
    subject: file.path[file.path.length - 1] || file.name.replace(/\.[^.]+$/, ''),
    unit: '', mime_type: file.mimeType, size_bytes: file.size ? Number(file.size) : null,
    published: true, synced_at: new Date().toISOString(),
  };
}

// Timing-safe secret comparison: compare SHA-256 digests byte by byte so
// neither length nor matching prefix leaks through response timing.
async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const va = new Uint8Array(da);
  const vb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const presentedSecret = req.headers.get('x-sync-secret');
  if (presentedSecret !== null) {
    // Scheduled path: fail closed. A missing SYNC_SECRET/DRIVE_SYNC_SECRET or a wrong secret
    // is an error, never a reason to fall back to another credential
    // (in particular not the service-role key).
    const secret = Deno.env.get('SYNC_SECRET') || Deno.env.get('DRIVE_SYNC_SECRET');
    if (!secret) {
      return json({ error: 'Drive sync is not configured: SYNC_SECRET/DRIVE_SYNC_SECRET is missing' }, 500);
    }
    if (!(await timingSafeEqual(presentedSecret, secret))) {
      return json({ error: 'Invalid sync secret' }, 401);
    }
  } else {
    // Manual path: owner admin or owner-assigned co-admin only.
    const user = await requireUser(req);
    if (!user || !(await isAdminUser(serviceClient(), user))) {
      return json({ error: 'Admin only' }, 403);
    }
  }
  const apiKey = Deno.env.get('GOOGLE_DRIVE_API_KEY');
  if (!apiKey) {
    return json({ error: 'Drive sync is not configured: GOOGLE_DRIVE_API_KEY is missing' }, 500);
  }
  const { source } = await req.json().catch(() => ({}));
  const db = serviceClient();
  const results = [];
  for (const folder of FOLDERS.filter(f => !source || source === 'all' || f.key === source)) {
    const started = new Date().toISOString();
    try {
      const files = await listFolder(folder.id, apiKey);
      const parsed = files.filter(f => !SKIP_MIME.includes(f.mimeType)).map(f => parseMeta(f, folder));
      // Same Drive file can appear in overlapping folders. Dedupe before
      // upsert: Postgres cannot update the same conflict row twice in one batch.
      const rows = [...new Map(parsed.map(r => [r.drive_file_id, r])).values()];
      // Preserve an admin's unpublished choice and count added vs updated.
      const existing = new Map<string, boolean>();
      for (let i = 0; i < rows.length; i += 500) {
        const ids = rows.slice(i, i + 500).map(r => r.drive_file_id);
        const { data, error } = await db.from('resources').select('drive_file_id,published').in('drive_file_id', ids);
        if (error) throw error;
        (data || []).forEach(r => existing.set(r.drive_file_id, r.published));
      }
      rows.forEach(r => { if (existing.has(r.drive_file_id)) r.published = existing.get(r.drive_file_id); });
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await db.from('resources').upsert(rows.slice(i, i + 500), { onConflict: 'drive_file_id' });
        if (error) throw error;
      }
      const added = rows.filter(r => !existing.has(r.drive_file_id)).length;
      const updated = rows.length - added;
      const { error: runError } = await db.from('sync_runs').insert({ source: folder.key, found: files.length, added, updated, skipped: files.length - rows.length, started_at: started, finished_at: new Date().toISOString() });
      if (runError) throw runError;
      results.push({ source: folder.key, found: files.length, imported: rows.length, added, updated });
    } catch (e) {
      const { error: runError } = await db.from('sync_runs').insert({ source: folder.key, error: String(e), started_at: started, finished_at: new Date().toISOString() });
      if (runError) console.error('[drive-sync] could not record failed run', runError);
      results.push({ source: folder.key, error: String(e) });
    }
  }
  return json({ ok: true, results });
});
