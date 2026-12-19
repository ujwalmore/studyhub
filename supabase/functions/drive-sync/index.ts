// Admin-triggered / scheduled Drive sync. Same logic as scripts/drive-sync.mjs.
// Only the owner admin (studyhubowner@gmail.com) may trigger it manually;
// schedule it daily with Supabase pg_cron + pg_net (see README), which calls
// it with the service-role key — that path is accepted via x-sync-secret.
import { cors, json, serviceClient, requireUser } from '../_shared/util.ts';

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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const secret = Deno.env.get('SYNC_SECRET');
  const scheduled = secret && req.headers.get('x-sync-secret') === secret;
  if (!scheduled) {
    const user = await requireUser(req);
    if (!user || (user.email || '').toLowerCase() !== 'studyhubowner@gmail.com') {
      return json({ error: 'Admin only' }, 403);
    }
  }
  const { source } = await req.json().catch(() => ({}));
  const db = serviceClient();
  const apiKey = Deno.env.get('GOOGLE_DRIVE_API_KEY')!;
  const results = [];
  for (const folder of FOLDERS.filter(f => !source || source === 'all' || f.key === source)) {
    const started = new Date().toISOString();
    try {
      const files = await listFolder(folder.id, apiKey);
      const rows = files.filter(f => !SKIP_MIME.includes(f.mimeType)).map(f => parseMeta(f, folder));
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await db.from('resources').upsert(rows.slice(i, i + 500), { onConflict: 'drive_file_id' });
        if (error) throw error;
      }
      await db.from('sync_runs').insert({ source: folder.key, found: files.length, added: rows.length, skipped: files.length - rows.length, started_at: started, finished_at: new Date().toISOString() });
      results.push({ source: folder.key, found: files.length, imported: rows.length });
    } catch (e) {
      await db.from('sync_runs').insert({ source: folder.key, error: String(e), started_at: started, finished_at: new Date().toISOString() });
      results.push({ source: folder.key, error: String(e) });
    }
  }
  return json({ ok: true, results });
});
