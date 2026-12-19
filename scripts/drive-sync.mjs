#!/usr/bin/env node
// StudyHub Drive sync — imports PYQ / Notes / Micro Projects metadata from the
// four public Google Drive folders into Supabase `resources`, de-duplicated by
// drive_file_id (upsert). Run manually, from cron, or via the drive-sync
// Edge Function (admin-triggered / scheduled).
//
// Required env (server-side only, never commit):
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_DRIVE_API_KEY
// The Drive API key is free: Google Cloud Console → APIs → enable Drive API
// → Credentials → API key. Folders must stay "Anyone with the link can view".
//
// Usage:  npm run drive:sync            (all folders)
//         npm run drive:sync -- msbte   (one folder key)

const FOLDERS = [
  { key: 'dbatu-1', id: '1CPd_YlMDRUDD1EKDbwWwHBk0axFU49lk', section: 'pyq', board: 'DBATU' },
  { key: 'dbatu-2', id: '1MOlWPY4tcmA3H3dBQnczf9_emiAkCh0T', section: 'pyq', board: 'DBATU' },
  { key: 'msbte', id: '1yDKVz-ObRfclR0Bk6fT9O1ByjCsYmeo8', section: 'pyq', board: 'MSBTE' },
  { key: 'micro', id: '1nv8bVPK9k2ZyPw-Ch1CeLCRT6Yq3BDKM', section: 'micro', board: 'MSBTE' },
];
const SKIP_MIME = ['application/vnd.google-apps.document', 'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.spreadsheet', 'application/x-msdownload', 'application/octet-stream'];

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_DRIVE_API_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !GOOGLE_DRIVE_API_KEY) {
  console.error('Missing env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GOOGLE_DRIVE_API_KEY');
  process.exit(1);
}

async function listFolder(folderId, path = []) {
  const files = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=nextPageToken,files(id,name,mimeType,size)&pageSize=1000&key=${GOOGLE_DRIVE_API_KEY}${pageToken ? `&pageToken=${pageToken}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Drive list failed ${res.status}: ${await res.text()}`);
    const data = await res.json();
    for (const f of data.files || []) {
      if (f.mimeType === 'application/vnd.google-apps.folder') {
        files.push(...await listFolder(f.id, [...path, f.name]));
      } else files.push({ ...f, path });
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return files;
}

function parseMeta(file, folder) {
  const hay = [...file.path, file.name].join(' ');
  const year = (hay.match(/20(1[5-9]|2[0-9])/) || [])[0] || '';
  const session = /winter/i.test(hay) ? 'Winter' : /summer/i.test(hay) ? 'Summer' : '';
  const semMatch = hay.match(/sem(?:ester)?\s*[- ]?([1-8])/i);
  const department = /information technology|\bIT\b/i.test(hay) ? 'Information Technology'
    : /computer/i.test(hay) ? 'Computer Engineering' : '';
  // MSBTE folder also contains unit-wise notes/manuals → route to Notes.
  let section = folder.section;
  if (folder.key === 'msbte' && /notes|manual|unit/i.test(hay) && !/question|pyq|model answer/i.test(hay)) section = 'notes';
  const subject = file.path[file.path.length - 1] || file.name.replace(/\.[^.]+$/, '');
  return {
    drive_file_id: file.id, section,
    title: file.name.replace(/\.[^.]+$/, ''),
    department, board: folder.board, academic_year: year, session,
    semester: semMatch ? Number(semMatch[1]) : null,
    subject, unit: (hay.match(/unit\s*[- ]?(\d+)/i) || [])[1] ? `Unit ${(hay.match(/unit\s*[- ]?(\d+)/i))[1]}` : '',
    mime_type: file.mimeType, size_bytes: file.size ? Number(file.size) : null,
    published: true, synced_at: new Date().toISOString(),
  };
}

async function upsert(rows) {
  for (let i = 0; i < rows.length; i += 500) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/resources?on_conflict=drive_file_id`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
    if (!res.ok) throw new Error(`Supabase upsert failed ${res.status}: ${await res.text()}`);
  }
}

const only = process.argv[2];
for (const folder of FOLDERS.filter(f => !only || f.key === only)) {
  const started = new Date().toISOString();
  try {
    const files = await listFolder(folder.id);
    const rows = files.filter(f => !SKIP_MIME.includes(f.mimeType)).map(f => parseMeta(f, folder));
    await upsert(rows);
    console.log(`${folder.key}: found ${files.length}, imported/updated ${rows.length}, skipped ${files.length - rows.length}`);
    await fetch(`${SUPABASE_URL}/rest/v1/sync_runs`, {
      method: 'POST',
      headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: folder.key, found: files.length, added: rows.length, skipped: files.length - rows.length, started_at: started, finished_at: new Date().toISOString() }),
    });
  } catch (e) {
    console.error(`${folder.key}: FAILED — ${e.message}`);
    process.exitCode = 1;
  }
}
