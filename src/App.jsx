import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, isConfigured, ADMIN_EMAIL, SUPABASE_URL, SUPABASE_ANON_KEY } from './lib/supabase.js';
import { resourceSections } from './lib/seed.js';
import { PAYMENT_QR_DATA_URI, PAYMENT_PAYEE } from './lib/paymentQr.js';
import { QUIZ_DEPARTMENTS, QUIZ_CATALOG, DOUBT_SUBJECTS, quizStreak, makeReferralCode, quizSubjectsFor } from './lib/quizDoubts.js';
const DbatuQuiz = lazy(() => import('./components/DbatuQuiz.jsx'));
const AdminDbatuQuiz = lazy(() => import('./components/AdminDbatuQuiz.jsx'));
// Lazy: PDF.js (and its worker) only download when a PDF is opened, so the
// login/home bundle does not grow for students who never preview a file.
const PdfCanvasViewer = lazy(() => import('./components/PdfCanvasViewer.jsx'));
import { isStandaloneApp, wasAppInstalled, isIosDevice, isIosSafari } from './lib/pwa.js';
import { POPULAR_SEARCHES, readRecentSearches, rememberSearch, clearRecentSearches, REFERRAL_MILESTONES, referralProgress, STREAK_MILESTONES, recordLoginDay, streakStats, inviteLink, inviteMessage, whatsappShareUrl, telegramShareUrl, predictImportantQuestions } from './lib/growthFeatures.js';

const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const TELEGRAM = 'https://t.me/StudyHubOwner';
const cleanName = (v) => (v || '').trim().replace(/\s+/g, ' ');
// Accepts 9876543210 / 91 9876543210 / +91-98765-43210 -> +919876543210, else null.
const normalizePhone = (v) => {
  let d = String(v || '').replace(/[\s\-.()]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.startsWith('0091')) d = d.slice(4);
  else if (/^91\d{10}$/.test(d)) d = d.slice(2);
  else if (/^0[6-9]\d{9}$/.test(d)) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? '+91' + d : null;
};
const safeJson = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback; } catch { return fallback; } };
const safeIdArray = (key) => { const v = safeJson(key, []); return Array.isArray(v) ? [...new Set(v.filter(x => typeof x === 'string' && x))] : []; };
const cartStorageKey = (userId) => userId ? `sh_cart:${userId}` : '';
const readScopedCart = (userId) => safeIdArray(cartStorageKey(userId));
const writeScopedCart = (userId, ids) => {
  if (!userId) return;
  try { localStorage.setItem(cartStorageKey(userId), JSON.stringify([...new Set(ids)])); } catch { /* storage unavailable */ }
};
// Live RPC variants have returned both canonical columns
// (actor_email/actor_role/entity_type/entity_id/summary/metadata) and the
// wrapper shape (target/details/owner). Normalize before rendering so a
// missing optional column can never crash Admin Security.
const normalizeAuditEntry = (entry) => {
  const details = entry?.details && typeof entry.details === 'object' ? entry.details
    : entry?.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
  const rawTarget = entry?.target ?? entry?.entity ?? details.target ?? '';
  const target = rawTarget && typeof rawTarget === 'object' ? rawTarget : {};
  const targetText = typeof rawTarget === 'string' ? rawTarget : '';
  const action = String(entry?.action || details.action || 'admin_action');
  const entityType = String(entry?.entity_type || entry?.target_type || target.type || details.entity_type || (targetText.includes(':') ? targetText.split(':')[0] : '') || 'record');
  const entityId = String(entry?.entity_id || entry?.target_id || target.id || details.entity_id || (targetText.includes(':') ? targetText.slice(targetText.indexOf(':') + 1) : targetText) || '');
  const owner = entry?.owner === true || details.owner === true;
  return {
    id: entry?.id || `${action}-${entry?.created_at || ''}-${entityId}`,
    actor_id: entry?.actor_id || details.actor_id || null,
    actor_email: entry?.actor_email || details.actor_email || (owner ? ADMIN_EMAIL : ''),
    actor_role: entry?.actor_role || details.actor_role || (owner ? 'admin' : ''),
    action,
    entity_type: entityType,
    entity_id: entityId,
    summary: String(entry?.summary || details.summary || details.message || (typeof entry?.details === 'string' ? entry.details : '') || action.replaceAll('_', ' ')),
    metadata: details,
    created_at: entry?.created_at || entry?.inserted_at || null,
  };
};

// Technical details (database/function/schema errors) are for the admin and
// the browser console only. Students/guests always see a friendly message.
const SUPPORT = 'Please try again. If it still fails, message us on Telegram @StudyHubOwner.';
function friendlyError(error, fallback, isAdmin = false) {
  const raw = String(error?.message || error || '');
  if (raw) console.error('[StudyHub]', raw, error);
  if (isAdmin && raw) return `${fallback} (Admin detail: ${raw})`;
  const m = raw.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Email or password is incorrect. Please check and try again.';
  if (m.includes('email not confirmed')) return 'Please confirm your email first, then log in.';
  if (m.includes('already registered') || m.includes('already exists')) return 'An account with this email already exists. Please log in.';
  if (m.includes('password') && (m.includes('at least') || m.includes('weak') || m.includes('short'))) return 'Please choose a stronger password (at least 6 characters).';
  if (m.includes('rate limit') || m.includes('too many')) return 'Too many attempts. Please wait a few minutes and try again.';
  if (m.includes('utr') && m.includes('already')) return 'This UTR has already been submitted. If this is a mistake, contact support on Telegram @StudyHubOwner.';
  if (m.includes('valid utr') || m.includes('transaction id')) return 'Please enter a valid UTR / transaction ID from your UPI app.';
  if (m.includes('name') && (m.includes('required') || m.includes('compulsory') || m.includes('at least'))) return 'Please enter your full name. Name is compulsory.';
  if (m.includes('phone') && (m.includes('valid') || m.includes('required') || m.includes('compulsory'))) return 'Please enter a valid 10-digit Indian mobile / WhatsApp number. Phone is compulsory.';
  if (m.includes('failed to fetch') || m.includes('network')) return `No internet connection. ${SUPPORT}`;
  return `${fallback} ${SUPPORT}`;
}


// Supabase functions.invoke() hides a non-2xx JSON body behind
// FunctionsHttpError.context (a Response). Read a clone so callers can show
// the real reason (for example "File not uploaded yet") instead of the
// generic "Edge Function returned a non-2xx status code".
async function readEdgeFunctionError(error) {
  const response = error?.context;
  let body = null;
  let text = '';
  try {
    if (response && typeof response.clone === 'function') {
      const clone = response.clone();
      text = await clone.text();
      try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    }
  } catch { /* keep generic fallback below */ }
  return {
    status: Number(response?.status || error?.status || 0) || null,
    message: String(body?.error || body?.message || text || error?.message || '').trim(),
    body,
  };
}


// Drive filenames often look like
// "1704510141_94BTEEC303ElectricalElectronicsMeasurementpdf".
// Display a readable title without changing the stored/searchable raw title.
function cleanDisplayTitle(value) {
  let title = String(value || '')
    .replace(/%20/gi, ' ')
    .replace(/\.(pdf|docx?|pptx?|xlsx?|zip|rar|txt)$/i, '')
    .replace(/[_]+/g, ' ')
    .trim();

  // Remove a glued extension, e.g. "...Measurementpdf" / "...QPpdf".
  if (/pdf$/i.test(title) && title.length > 12) title = title.slice(0, -3);

  // Strip leading Drive/file numeric IDs. The second rule also removes a
  // short serial glued to a subject code, e.g. 94BTEEC303 -> BTEEC303.
  title = title
    .replace(/^(?:\d{6,}[\s-]*)+/, '')
    .replace(/^\d{1,3}(?=[A-Z]{2,}\d)/, '')
    .trim();

  title = title
    // Separate glued subject codes: BTEXC303BTETC303 -> BTEXC303 BTETC303.
    .replace(/(\d)([A-Z]{2,}\d)/g, '$1 $2')
    // Code + words, including a one-letter code suffix:
    // BTEEC503Power -> BTEEC503 Power; BTETPE504FPower -> BTETPE504F Power.
    .replace(/([A-Z]{2,}\d{2,}[A-Z]?)([A-Z][a-z])/g, '$1 $2')
    // CamelCase and acronym boundaries (keep code suffixes like 504F intact).
    .replace(/([a-z]\d)([A-Z])/g, '$1 $2')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  return title || 'Study Resource';
}

const normalizedTitleKey = (value) => cleanDisplayTitle(value)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '');

// Metadata subjects are sometimes the same raw filename (or its numeric ID).
// Hide those duplicates instead of repeating an unreadable filename.
function cleanDisplaySubject(subject, title) {
  const cleaned = cleanDisplayTitle(subject);
  if (!subject || /^\d+$/.test(String(subject).trim())) return '';
  if (normalizedTitleKey(cleaned) === normalizedTitleKey(title)) return '';
  // A long single-token subject is filename-like, not a useful subject label.
  if (!cleaned.includes(' ') && cleaned.length > 24) return '';
  return cleaned;
}

const SETTINGS_LABELS = {
  settings:'Settings & Support', account:'Account Settings', accountSub:'Update your student details', password:'Change Password', passwordSub:'Keep your account secure', notifications:'Notifications', dark:'Dark Mode', language:'App Language', help:'Help & Support', helpSub:'Get assistance or report an issue', feedback:'Send Feedback', feedbackSub:'Help us improve StudyHub', about:'About StudyHub', logout:'Logout', companion:'Your Study Companion'
};
const fmtDate = (v) => v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const fmtDateTime = (v) => v ? new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
// Student presence (migration 0035): heartbeat stamps profiles.last_seen_at
// every 30s while the site is open. Online = seen within the last 2 minutes.
const presenceInfo = (lastSeenAt, nowMs = Date.now()) => {
  if (!lastSeenAt) return { online: false, label: 'Offline · never seen' };
  const seenMs = new Date(lastSeenAt).getTime();
  if (!Number.isFinite(seenMs)) return { online: false, label: 'Offline' };
  const diffSec = Math.max(0, Math.floor((nowMs - seenMs) / 1000));
  if (diffSec < 120) return { online: true, label: 'Online now' };
  const mins = Math.floor(diffSec / 60);
  const rel = mins < 60 ? `${mins} min ago`
    : mins < 1440 ? `${Math.floor(mins / 60)} hr ago`
    : mins < 10080 ? `${Math.floor(mins / 1440)} day(s) ago`
    : fmtDate(lastSeenAt);
  return { online: false, label: `Offline · last seen ${rel}` };
};
// Tolerate older/alternate notification column names from partial migrations
// (recipient vs recipient_id, message vs body, url vs link, ...).
const normalizeNotification = (n) => n && ({
  id: n.id ?? n.notification_id ?? `${n.title || 'notification'}-${n.created_at || n.inserted_at || ''}`,
  title: n.title || 'Notification',
  body: n.body ?? n.message ?? n.text ?? '',
  // Render-time allowlist: internal paths + Telegram/WhatsApp only.
  link: safeNotificationLink(n.link ?? n.url ?? n.action_url ?? '') || null,
  recipient_id: n.recipient_id ?? n.recipient ?? n.user_id ?? n.student_id ?? null,
  created_at: n.created_at ?? n.inserted_at ?? n.sent_at ?? null,
});
const mergeNotifications = (...lists) => {
  const seen = new Map();
  lists.flat().filter(Boolean).map(normalizeNotification).forEach(n => {
    const key = String(n.id).startsWith('local-')
      ? `local:${n.title}|${n.body}|${n.recipient_id || 'all'}`
      : String(n.id);
    if (!seen.has(key)) seen.set(key, n);
  });
  // Drop optimistic local copies once the same notification arrives from server.
  const serverKeys = new Set([...seen.values()].filter(n => !String(n.id).startsWith('local-'))
    .map(n => `${n.title}|${n.body}|${n.recipient_id || 'all'}`));
  return [...seen.values()]
    .filter(n => !String(n.id).startsWith('local-') || !serverKeys.has(`${n.title}|${n.body}|${n.recipient_id || 'all'}`))
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
};
const slugify = (v) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const csvCell = (v) => { const text = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; return `"${safe.replace(/"/g, '""')}"`; };
const downloadCsv = (filename, rows) => {
  const blob = new Blob([rows.map(row => row.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const initialsOf = (name, email) => {
  const src = cleanName(name) || (email || '').split('@')[0].replace(/[^a-zA-Z ]/g, ' ');
  return src.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'S';
};

// ---------- Privacy helpers (DB 0022 contracts) ----------
// Students only ever request explicit safe columns. In particular products
// never include file_path, resources never include drive_file_id, and
// notifications never include created_by.
const PRODUCT_SAFE_COLUMNS = 'id,slug,title,description,board,department,semester,type,price,original_price,file_ready,emoji,gradient,cover_path,published,featured,created_at';
const BUNDLE_SAFE_COLUMNS = 'id,title,semester,price,original_price,emoji,gradient,published';
const RESOURCE_SAFE_COLUMNS = 'id,section,title,department,board,academic_year,session,semester,subject,unit,mime_type,size_bytes,published,synced_at';
const NOTIFICATION_SAFE_COLUMNS = 'id,title,body,link,recipient_id,created_at';
const DOUBT_SAFE_COLUMNS = 'id,user_id,author_name,title,body,subject,board,semester,status,pinned,created_at,updated_at,doubt_answers(id,doubt_id,user_id,author_name,body,is_admin_answer,created_at)';
const DOUBT_ADMIN_COLUMNS = 'id,user_id,author_name,title,body,subject,board,semester,status,pinned,hidden,reports_count,created_at,updated_at,doubt_answers(id,doubt_id,user_id,author_name,body,is_admin_answer,hidden,created_at)';

const maskEmail = (email) => {
  const value = String(email || '').trim();
  const at = value.lastIndexOf('@');
  if (at < 1) return value ? '•••' : '';
  return `${value[0]}•••@${value.slice(at + 1)}`;
};
const maskPhone = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return `••••••${digits.slice(-2)}`;
};

// Parse a private-storage path out of a stored value that may be a plain
// path (new), a legacy public URL, a signed/authenticated URL, or a
// bucket-prefixed path. Returns '' for anything else (incl. external URLs).
function storagePathFromValue(value, bucket) {
  const raw = String(value || '').trim();
  if (!raw || /^(blob:|data:)/i.test(raw)) return '';
  const markers = [
    `/storage/v1/object/public/${bucket}/`,
    `/storage/v1/object/sign/${bucket}/`,
    `/storage/v1/object/authenticated/${bucket}/`,
    `/storage/v1/object/${bucket}/`,
  ];
  for (const marker of markers) {
    const index = raw.indexOf(marker);
    if (index >= 0) {
      try { return decodeURIComponent(raw.slice(index + marker.length).split(/[?#]/)[0]).replace(/^\/+/, ''); }
      catch { return ''; }
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('//')) return '';
  const path = raw.replace(/^\/+/, '').replace(new RegExp(`^${bucket}/`), '').split(/[?#]/)[0];
  // Plain storage paths only: no traversal, no whitespace/control tricks.
  if (!path || path.includes('..') || /[\s\\]/.test(path)) return '';
  try { return decodeURIComponent(path); } catch { return ''; }
}

// External images we will render directly. Everything else must be a
// private Supabase storage path rendered through a short-lived signed URL,
// a local blob: preview, or it falls back to initials / gradient.
// (Google hosts cover OAuth profile photos for signed-in students.)
function allowedExternalImageUrl(value) {
  const raw = String(value || '').trim();
  if (/^blob:/i.test(raw)) return raw;
  if (/^data:image\/(png|jpeg|webp|gif);base64,/i.test(raw)) return raw;
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const host = url.hostname.toLowerCase();
  if (host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com')) return url.href;
  return '';
}

// Notification links: internal paths plus Telegram / WhatsApp only.
function safeNotificationLink(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 1000 || /[\s\\]/.test(raw)) return '';
  if (raw.startsWith('/') && !raw.startsWith('//')) return raw;
  let url;
  try { url = new URL(raw); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  const host = url.hostname.toLowerCase();
  if (['t.me', 'telegram.me', 'wa.me', 'api.whatsapp.com', 'chat.whatsapp.com'].includes(host)) return url.href;
  if (typeof window !== 'undefined' && url.origin === window.location.origin) return url.pathname + url.search + url.hash;
  return '';
}

// Signed URLs for the private avatars/covers buckets, cached in memory
// (never localStorage) until shortly before their 1-hour expiry.
const signedUrlCache = new Map(); // `${bucket}:${path}` -> { url, expiresAt }
const signedUrlInflight = new Map();
function clearSignedUrlCache() { signedUrlCache.clear(); signedUrlInflight.clear(); }
async function signedStorageUrl(bucket, path) {
  if (!supabase || !path) return '';
  const key = `${bucket}:${path}`;
  const cached = signedUrlCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  if (signedUrlInflight.has(key)) return signedUrlInflight.get(key);
  const request = (async () => {
    try {
      const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
      const url = !error && data?.signedUrl ? data.signedUrl : '';
      if (url) signedUrlCache.set(key, { url, expiresAt: Date.now() + 55 * 60 * 1000 });
      return url;
    } catch { return ''; }
    finally { signedUrlInflight.delete(key); }
  })();
  signedUrlInflight.set(key, request);
  return request;
}
function useSignedStorageUrl(bucket, value) {
  const [resolved, setResolved] = useState('');
  useEffect(() => {
    let cancelled = false;
    const external = allowedExternalImageUrl(value);
    if (external) { setResolved(external); return; }
    const path = storagePathFromValue(value, bucket);
    if (!path) { setResolved(''); return; }
    const cached = signedUrlCache.get(`${bucket}:${path}`);
    setResolved(cached && cached.expiresAt > Date.now() ? cached.url : '');
    signedStorageUrl(bucket, path).then(url => { if (!cancelled) setResolved(url || ''); });
    return () => { cancelled = true; };
  }, [bucket, value]);
  return resolved;
}

const SENSITIVE_STORAGE_KEYS = [
  'sh_cart', 'sh_saved_resources', 'sh_notif_read', 'sh_quiz_attempts',
  'sh_doubts_local', 'sh_recent_searches', 'sh_notifications', 'sh_visitor_id',
];
function clearSensitiveStorage() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith('sh_') && !key.startsWith('sh_cart:') && !['sh_dark', 'sh_app_installed'].includes(key)) keys.push(key);
    }
    keys.forEach(key => localStorage.removeItem(key));
  } catch { /* storage unavailable */ }
  try { sessionStorage.removeItem('sh_presence_session_id'); } catch { /* ignore */ }
  clearSignedUrlCache();
}
// Keep only safe, non-identifying resource fields on this device.
const sanitizeSavedResource = (r) => r && r.id ? {
  id: r.id, section: r.section || '', title: r.title || '', subject: r.subject || '',
  board: r.board || '', semester: r.semester ?? null, session: r.session || '',
  academic_year: r.academic_year || '', department: r.department || '', unit: r.unit || '',
  mime_type: r.mime_type || '', size_bytes: r.size_bytes ?? null,
} : null;
const normalizeRpcRows = (data, keys = []) => {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    for (const key of keys) if (Array.isArray(data[key])) return data[key];
    if (Array.isArray(data.rows)) return data.rows;
    if (Array.isArray(data.data)) return data.data;
  }
  return null;
};

function Avatar({ src, name, email, className = 'w-12 h-12 text-base', imgClassName = '' }) {
  const signedSrc = useSignedStorageUrl('avatars', src);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [signedSrc]);
  if (signedSrc && !failed) return <img src={signedSrc} alt={name || 'Profile photo'} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`${className} shrink-0 rounded-full object-cover bg-violet-100 ${imgClassName}`} />;
  return <div aria-label={name || 'Profile'} className={`${className} shrink-0 rounded-full bg-gradient-to-br from-violet-500 to-indigo-700 text-white flex items-center justify-center font-black`}>{initialsOf(name, email)}</div>;
}

const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
async function prepareAvatarFile(file) {
  if (!file) throw new Error('Please choose a profile photo.');
  if (!AVATAR_TYPES.includes(file.type)) throw new Error('Please choose a JPG, PNG or WebP photo.');
  if (file.size > AVATAR_MAX_BYTES) throw new Error('Profile photo must be 5 MB or smaller.');
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('This photo could not be opened. Please choose another JPG, PNG or WebP photo.'));
      img.src = objectUrl;
    });
    if (image.naturalWidth < 96 || image.naturalHeight < 96) throw new Error('Profile photo is too small. Please choose a photo at least 96 × 96 pixels.');
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const sx = Math.floor((image.naturalWidth - side) / 2);
    const sy = Math.floor((image.naturalHeight - side) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Photo editing is not available in this browser.');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 512, 512);
    ctx.drawImage(image, sx, sy, side, side, 0, 0, 512, 512);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.86));
    if (!blob) throw new Error('This photo could not be prepared. Please try another photo.');
    return { blob, previewUrl: URL.createObjectURL(blob) };
  } finally { URL.revokeObjectURL(objectUrl); }
}
const avatarStoragePath = (url) => storagePathFromValue(url, 'avatars');

// Validate + decode + re-encode an uploaded image through canvas. This
// rejects non-images/SVG, caps dimensions, and strips EXIF/location and
// other embedded metadata before anything is uploaded.
async function reencodeImageFile(file, { maxBytes = 5 * 1024 * 1024, maxDimension = 2000, label = 'Image' } = {}) {
  if (!file) throw new Error(`Please choose a ${label.toLowerCase()}.`);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error(`${label} must be a JPG, PNG or WebP image.`);
  }
  if (file.size > maxBytes) throw new Error(`${label} must be ${Math.round(maxBytes / 1048576)} MB or smaller.`);
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`This ${label.toLowerCase()} could not be opened. Please choose another JPG, PNG or WebP image.`));
      img.src = objectUrl;
    });
    const width = image.naturalWidth; const height = image.naturalHeight;
    if (!width || !height || width > 12000 || height > 12000 || width * height > 50000000) {
      throw new Error(`${label} dimensions are not supported. Please choose a smaller image.`);
    }
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image processing is not available in this browser.');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.88));
    if (!blob) throw new Error(`This ${label.toLowerCase()} could not be prepared. Please try another image.`);
    return blob;
  } finally { URL.revokeObjectURL(objectUrl); }
}
const preparePaymentProofFile = (file) => reencodeImageFile(file, { label: 'Payment screenshot', maxDimension: 2000 });
const randomStorageName = (ext = 'webp') => `${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}.${ext}`;

function Cover({ item, large }) {
  const coverUrl = useSignedStorageUrl('covers', item.cover_path);
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => { setCoverFailed(false); }, [coverUrl]);
  const safeGradient = /^[a-z0-9\-\s]+$/i.test(item.gradient || '') ? item.gradient : 'from-pink-400 via-violet-500 to-blue-500';
  return (
    <div className={`relative overflow-hidden max-w-full rounded-2xl bg-gradient-to-br ${safeGradient} ${large ? 'aspect-[16/9]' : 'aspect-[16/10]'}`}>
      {coverUrl && !coverFailed ? <>
        <img src={coverUrl} alt={cleanDisplayTitle(item.title)} loading="lazy" referrerPolicy="no-referrer" onError={() => setCoverFailed(true)} className="absolute inset-0 w-full h-full object-contain bg-violet-950/20" />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-violet-950/85 to-transparent text-white p-3 pt-8">
          <div className={`max-w-full min-w-0 font-extrabold leading-tight break-words [overflow-wrap:anywhere] line-clamp-2 ${large ? 'text-2xl' : 'text-base'}`}>{cleanDisplayTitle(item.title)}</div>
          <div className="text-xs opacity-90 mt-0.5">{item.board ? `${item.board} · Sem ${item.semester}` : `Sem ${item.semester}`}</div>
        </div>
      </> : (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-white p-4 text-center">
          <div className={large ? 'text-6xl' : 'text-5xl'}>{item.emoji || '📚'}</div>
          <div className={`mt-2 max-w-full min-w-0 font-extrabold leading-tight break-words [overflow-wrap:anywhere] line-clamp-3 ${large ? 'text-2xl' : 'text-base'}`}>{cleanDisplayTitle(item.title)}</div>
          <div className="text-xs opacity-90 mt-1">{item.board ? `${item.board} · Sem ${item.semester}` : `Sem ${item.semester}`}</div>
        </div>
      )}
    </div>
  );
}

const urlParams = new URLSearchParams(window.location.search);
const initialSection = ['pyq', 'notes', 'micro'].includes(urlParams.get('section')) ? urlParams.get('section') : 'pyq';
const PAGE_SIZE = 50;

function PrivacyPolicyContent() {
  return (<>
    <p><b>What we collect.</b> Your account email and password (passwords are handled by our authentication provider and are never shown to StudyHub admins), profile name, phone/WhatsApp number, course, university and profile photo if you add one, referral code and who referred you, your orders and purchases, quiz attempts and scores, streak/reward activity, notifications, and any doubts, answers, feedback or support messages you send.</p>
    <p><b>Payments.</b> StudyHub currently uses manual UPI payment. When you submit a payment we store the items, amount, coupon code if any, UTR/transaction ID, payer name and phone number you enter, and the required payment screenshot you upload. Screenshots are checked and re-encoded in your browser before upload to remove embedded photo metadata such as location, and are stored privately for owner/co-admin payment review. We do not ask for or store card numbers, UPI PINs or bank passwords — never share those with anyone claiming to be StudyHub.</p>
    <p><b>What other students can see.</b> Material, quiz and doubts are for signed-in students. If you post a doubt or answer, your display name and profile photo are visible to other signed-in students. Quiz leaderboards show display names and scores. Your email, phone number, payment details, purchases and private files are not shown to other students.</p>
    <p><b>Material access.</b> Free PYQs, notes and micro projects are available only to signed-in students whose accounts are not suspended. Paid material is different: it unlocks only for the buying account after the payment has been checked and approved by an admin and the purchase has been added to that account. Paying or uploading a screenshot alone does not unlock paid files.</p>
    <p><b>Profile photos and paid/free files.</b> Profile photos, product covers, payment screenshots and paid files are stored in private storage and opened through short-lived signed links after login (paid files also need an approved purchase). Free material is delivered through StudyHub after login; the underlying file links are not shown in the app. Do not share your account, paid files, downloaded copies, or screenshots/photos of paid pages with anyone. Sharing may lead to suspension and loss of access.</p>
    <p><b>Live visitors.</b> While you are signed in, StudyHub uses a random ID kept only for that browser session to count live visitors. It is not a stable device ID and is cleared when you log out.</p>
    <p><b>On your device.</b> Your browser stores your login session, app preferences, and things like cart, saved resources, recent searches, notification read state and local quiz/doubt copies so the app works smoothly. Your cart is stored separately for your account on this device and in your StudyHub account (only you can read it) so it survives reload and sign-out/sign-in; other sensitive StudyHub data stored by the app is cleared when you log out or switch accounts. The installed app caches only the public app shell for offline opening — not your account data, payments or private files.</p>
    <p><b>Service providers.</b> We use Supabase for authentication, database, private file storage and live updates, Vercel for website hosting, and Google services where you choose Google sign-in or where free study files are stored. If you tap Telegram or WhatsApp buttons, you leave StudyHub and anything you send there (for example a reward request or support message) is handled under that service's own privacy policy. We do not sell your personal data and we do not use it for third-party advertising.</p>
    <p><b>Admin access and audit log.</b> Students cannot open the Admin Panel. The owner is the full admin. Co-admins have limited help access for catalogue, payments, students, quiz, doubts and notifications, but they cannot change the owner, assign/remove co-admins, or change security/audit settings; co-admins can see student email/phone in the student list and full payment details (buyer email, payer name/phone, UTR and payment screenshot) in Payments like the admin, and support messages, payment CSV export and the audit log are owner-only. Key admin actions are logged for the owner: manual payment approval/rejection, co-admin assignment/reactivation/removal, and product publishing/unpublishing/deletion. The audit log records who acted, the action and time, without storing UTRs, payer phone numbers, payment screenshots or paid-file paths.</p>
    <p><b>Your choices.</b> You can update your name, phone, course, university and profile photo in your profile, remove your photo, and log out at any time. For access, correction or deletion requests, or any privacy question, contact <a className="font-bold text-violet-700" href="mailto:studyhubowner@gmail.com">studyhubowner@gmail.com</a> or Telegram @StudyHubOwner. Some payment/order records may need to be kept for accounting, fraud prevention and resolving disputes.</p>
    <p><b>Security and changes.</b> We use login-gated access, private storage, short-lived file links and security headers to protect your data, but no online service can guarantee absolute security. If this policy changes materially, the updated version will be posted here.</p>
  </>);
}


function AdminSecurityPolicyContent({ isOwner }) {
  const rules = [
    ['📚 Material access', 'Free PYQs, notes and micro projects are for signed-in, non-suspended students. Paid material unlocks only for the buying account after an admin checks and approves the payment and the purchase is activated. A payment screenshot or UTR alone never unlocks a paid file.'],
    ['👑 Owner admin', 'The owner has full Admin Panel control, including Team/co-admin assignment and removal, support messages, payment CSV export, security policy and the audit log. Only the owner can change who is a co-admin. The owner account must use a strong, unique password and two-step verification wherever available.'],
    ['🛡️ Co-admin limits', 'Co-admins may help with payments, catalogue, students, resources, quiz, doubts and notifications. Co-admins cannot change the owner, assign/remove co-admins, open Team or support Messages, export payment CSV, change security/audit settings, or read the audit log. Co-admins can see student email/phone in the student list and full payment details (buyer email, payer name/phone, UTR and payment screenshot) in Payments, like the admin.'],
    ['🎓 Students', 'Students cannot open the Admin Panel or use admin actions. Students must not share accounts, paid files, downloaded copies, or screenshots/photos of paid pages. Misuse, fake payment proof, spam or abuse may lead to rejection, suspension and loss of access.'],
    ['🧾 Audit log', 'Key admin actions are recorded for the owner: manual payment approval/rejection, co-admin assignment/reactivation/removal, and product publishing/unpublishing/deletion. Entries show the acting admin, action, affected record and time. UTRs, payer phone numbers, payment screenshots and paid-file paths are not copied into the audit log.'],
    ['🔐 Admin safety rules', 'Never share an admin password, OTP or login session. Do not approve a payment from a screenshot alone—check the UTR, amount and account. Do not download or forward student payment screenshots or personal data unless needed for support. Log out on shared devices and tell the owner immediately about a lost device, suspicious login or accidental approval.'],
  ];
  return (
    <div className="space-y-4 mt-4">
      <div className="bg-gradient-to-br from-violet-800 to-fuchsia-600 text-white rounded-[2rem] shadow-soft p-5 sm:p-6">
        <h3 className="text-2xl font-black">🔐 Admin Panel Security Policy</h3>
        <p className="text-sm text-violet-50 mt-2 leading-relaxed">
          {isOwner
            ? 'You are the owner admin. This policy and the owner-only audit log below protect student material, payments and admin access.'
            : 'You are a co-admin. Follow this policy for every admin action. Team, security settings and the audit log remain owner-only.'}
        </p>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        {rules.map(([title, body]) => (
          <article key={title} className="bg-white rounded-[2rem] shadow-soft border border-violet-50 p-5 min-w-0">
            <h4 className="font-black text-lg text-violet-950">{title}</h4>
            <p className="text-sm text-slate-600 leading-relaxed mt-2">{body}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const [products, setProducts] = useState([]);
  const [bundles, setBundles] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [resources, setResources] = useState([]);
  const [resourcesSection, setResourcesSection] = useState(null);
  const [section, setSection] = useState(initialSection);
  const [query, setQuery] = useState(urlParams.get('q') || '');
  const [resBoard, setResBoard] = useState(urlParams.get('board') || 'All');
  const [resSem, setResSem] = useState(urlParams.get('sem') || 'All');
  const [resSession, setResSession] = useState(urlParams.get('session') || 'All');
  const [resYear, setResYear] = useState(urlParams.get('year') || 'All');
  const [resSort, setResSort] = useState('newest');
  const [resTotal, setResTotal] = useState(0);
  const [resLoading, setResLoading] = useState(true);
  const [resCounts, setResCounts] = useState(() => {
    const cached = safeJson('sh_res_counts', {});
    return Object.fromEntries(resourceSections.map(x => [x.key, Number.isFinite(cached?.[x.key]) ? cached[x.key] : null]));
  });
  const [resOptions, setResOptions] = useState({ board: [], sem: [], session: [], year: [] });
  const [board, setBoard] = useState('All');
  const [type, setType] = useState('All');
  const [sem, setSem] = useState('All');
  const [sort, setSort] = useState('popular');
  const [cart, setCart] = useState([]); // hydrated per signed-in user below; never a shared/global cart
  const cartOwnerRef = useRef('');
  const cartRef = useRef([]);
  const cartDbReadyRef = useRef('');
  const cartSyncChainRef = useRef(Promise.resolve());
  const authUserIdRef = useRef('');
  const [coupon, setCoupon] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState('');
  const [cartQuote, setCartQuote] = useState(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  // Catalogue readiness is scoped to the account it loaded for. A bare
  // boolean stayed true across sign-out (products cleared), so the
  // stale-cart cleanup deleted a restored cart before reload finished.
  const [catalogueLoadedFor, setCatalogueLoadedFor] = useState('');
  const [cartDbReadyFor, setCartDbReadyFor] = useState('');
  const [catalogueError, setCatalogueError] = useState('');
  const [passwordRecovery, setPasswordRecovery] = useState(() => /type=recovery/.test(window.location.hash));
  const [profileLoadError, setProfileLoadError] = useState('');
  const [adminDoubts, setAdminDoubts] = useState([]);
  const [user, setUser] = useState(null);
  const [auth, setAuth] = useState({ fullName: '', phone: '', email: '', password: '', confirm: '', referral: (urlParams.get('ref') || '').toUpperCase() });
  const [authReady, setAuthReady] = useState(!supabase);
  const [showPassword, setShowPassword] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [viewer, setViewer] = useState(null);
  const [page, setPage] = useState(() => {
    const requested = urlParams.get('page') || (urlParams.get('source') === 'pwa-quiz' ? 'quiz' : '') || window.location.pathname.replace(/^\//, '');
    const known = ['home','browse','library','quiz','doubts','predictor','rewards','downloads','account','settings','cart','admin','login','signup','forgot','privacy','terms'];
    if (known.includes(requested)) return requested;
    return urlParams.get('section') ? 'library' : urlParams.get('ref') ? 'signup' : 'home';
  });
  const [payForm, setPayForm] = useState({ utr: '', payerName: '', payerPhone: '' });
  const [payError, setPayError] = useState('');
  const [proofFile, setProofFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [myOrders, setMyOrders] = useState([]);
  const [myPurchases, setMyPurchases] = useState([]);
  const [purchasesLoadedFor, setPurchasesLoadedFor] = useState('');
  const [bundleProducts, setBundleProducts] = useState([]);
  const [adminPayments, setAdminPayments] = useState([]);
  const [reviewing, setReviewing] = useState(null);
  const [reviewConfirm, setReviewConfirm] = useState(null);
  const [proofViewer, setProofViewer] = useState(null);
  const [adminTab, setAdminTab] = useState('overview');
  const [presenceNow, setPresenceNow] = useState(() => Date.now());
  useEffect(() => {
    if (page !== 'admin' || adminTab !== 'students') return;
    setPresenceNow(Date.now());
    const t = setInterval(() => setPresenceNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, [page, adminTab]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminBusy, setAdminBusy] = useState('');
  const [adminStats, setAdminStats] = useState(null);
  const [adminOrders, setAdminOrders] = useState([]);
  const [adminStudents, setAdminStudents] = useState([]);
  const [coAdmins, setCoAdmins] = useState([]);
  const [coAdminEmail, setCoAdminEmail] = useState('');
  const [coAdminNeedsMigration, setCoAdminNeedsMigration] = useState(false);
  const [adminProducts, setAdminProducts] = useState([]);
  const [adminBundles, setAdminBundles] = useState([]);
  const [adminBundleProducts, setAdminBundleProducts] = useState([]);
  const [adminCoupons, setAdminCoupons] = useState([]);
  const [adminMessages, setAdminMessages] = useState([]);
  const [adminAuditLog, setAdminAuditLog] = useState([]);
  const [adminAuditLoading, setAdminAuditLoading] = useState(false);
  const [adminAuditError, setAdminAuditError] = useState('');
  const [adminSyncRuns, setAdminSyncRuns] = useState([]);
  const [adminResourceCounts, setAdminResourceCounts] = useState({});
  const [adminResources, setAdminResources] = useState([]);
  const [resourceFileBusy, setResourceFileBusy] = useState('');
  const [resourcePreview, setResourcePreview] = useState(null);
  const resourcePreviewUrlRef = useRef('');
  const resourcePreviewRequestRef = useRef(0);
  // Session-memory cache only (never localStorage/Cache API): reopening a
  // recent free file is instant and does not refetch. Capped by count+bytes.
  const resourceBlobCacheRef = useRef(new Map());
  const resourceBlobPromiseRef = useRef(new Map());
  const resourcePrefetchTimerRef = useRef(null);
  const [adminNeedsMigration, setAdminNeedsMigration] = useState(false);
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [productSearch, setProductSearch] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [messageSearch, setMessageSearch] = useState('');
  const emptyProductForm = { id: '', slug: '', title: '', description: '', board: 'MSBTE', department: '', semester: 3, type: 'Notes', price: 49, original_price: '', rating: 0, sales: 0, emoji: '📚', gradient: 'from-pink-400 via-violet-500 to-blue-500', cover_path: '', file_path: '', published: false, featured: false };
  const [productForm, setProductForm] = useState(emptyProductForm);
  const [editingProductId, setEditingProductId] = useState(null);
  const [coverFile, setCoverFile] = useState(null);
  const [productFile, setProductFile] = useState(null);
  const emptyBundleForm = { id: '', title: '', semester: 3, price: 199, original_price: '', emoji: '🎒', gradient: 'from-pink-400 via-violet-500 to-blue-500', published: false, product_ids: [] };
  const [bundleForm, setBundleForm] = useState(emptyBundleForm);
  const [editingBundleId, setEditingBundleId] = useState(null);
  const emptyCouponForm = { code: '', percent_off: 20, applies_to: 'bundles', active: true };
  const [couponForm, setCouponForm] = useState(emptyCouponForm);
  const [editingCouponCode, setEditingCouponCode] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileCheckedId, setProfileCheckedId] = useState(null);
  const [profileReloadKey, setProfileReloadKey] = useState(0);
  const [phoneCompletion, setPhoneCompletion] = useState({ fullName: '', phone: '' });
  const [phoneCompletionBusy, setPhoneCompletionBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState('');
  const [profileForm, setProfileForm] = useState({ fullName: '', phone: '', course: '', university: '', avatarUrl: '' });
  const [profileExtraNeedsMigration, setProfileExtraNeedsMigration] = useState(false);
  const [showAchievements, setShowAchievements] = useState(false);
  const [showContribute, setShowContribute] = useState(false);
  const [contribution, setContribution] = useState({ title: '', type: 'Notes', link: '', note: '' });
  const [feedbackText, setFeedbackText] = useState('');
  const [showFeedback, setShowFeedback] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [passwordForm, setPasswordForm] = useState({ next: '', confirm: '' });
  const [changingPassword, setChangingPassword] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState(null); // { blob, previewUrl }
  const [avatarBusy, setAvatarBusy] = useState('');
  const avatarInputRef = useRef(null);
  useEffect(() => () => { if (avatarDraft?.previewUrl) URL.revokeObjectURL(avatarDraft.previewUrl); }, [avatarDraft?.previewUrl]);
  const [profileNeedsMigration, setProfileNeedsMigration] = useState(false);
  const [accountLoading, setAccountLoading] = useState(false);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('sh_dark') === '1');
  const [notifications, setNotifications] = useState(() => localStorage.getItem('sh_notifications') !== '0');
  const [resourceDetail, setResourceDetail] = useState(null);
  const [notesMode, setNotesMode] = useState('subject');
  const [microBranch, setMicroBranch] = useState('All');
  const [savedResources, setSavedResources] = useState(() => { try { const rows = JSON.parse(localStorage.getItem('sh_saved_resources') || '[]'); return Array.isArray(rows) ? rows.map(sanitizeSavedResource).filter(Boolean) : []; } catch { return []; } });
  const [downloadQuery, setDownloadQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [liveVisitors, setLiveVisitors] = useState(1);
  // Install App (PWA): native prompt on Android/desktop Chrome/Edge,
  // Add to Home Screen instructions on iPhone/iPad Safari.
  const [installPrompt, setInstallPrompt] = useState(() => window.__studyhubInstallPrompt || null);
  const [appInstalled, setAppInstalled] = useState(() => isStandaloneApp() || wasAppInstalled());
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [installBusy, setInstallBusy] = useState(false);
  const [notifItems, setNotifItems] = useState([]);
  const [notifReadIds, setNotifReadIds] = useState(() => new Set(safeIdArray('sh_notif_read')));
  const [notifOpen, setNotifOpen] = useState(false);
  const [adminNotifications, setAdminNotifications] = useState([]);
  const [adminNotifError, setAdminNotifError] = useState('');
  const [adminNotifLoading, setAdminNotifLoading] = useState(false);
  const [notifForm, setNotifForm] = useState({ title: '', body: '', link: '', recipientMode: 'all', recipient: '', studentSearch: '' });
  const [notifNeedsMigration, setNotifNeedsMigration] = useState(false);
  // DBATU Quiz / MCQ (attempts and leaderboard; questions use secure RPCs)
  const [quizAttempts, setQuizAttempts] = useState(() => { const v = safeJson('sh_quiz_attempts', []); return Array.isArray(v) ? v : []; });
  const [quizLeaderboard, setQuizLeaderboard] = useState([]);
  const [quizNeedsMigration, setQuizNeedsMigration] = useState(false);
  // Student Doubts
  const [doubts, setDoubts] = useState([]);
  const [doubtForm, setDoubtForm] = useState({ title: '', body: '', subject: 'DSA', board: 'Both', semester: 3 });
  const [doubtSearch, setDoubtSearch] = useState('');
  const [doubtSubject, setDoubtSubject] = useState('All');
  const [doubtBoard, setDoubtBoard] = useState('All');
  const [doubtSem, setDoubtSem] = useState('All');
  const [doubtStatus, setDoubtStatus] = useState('All');
  const [openDoubtId, setOpenDoubtId] = useState(null);
  const [answerDrafts, setAnswerDrafts] = useState({});
  const [doubtsNeedsMigration, setDoubtsNeedsMigration] = useState(false);
  // Smart Search / Referral Rewards / Predictor / Streak / Share (2,4,5,6,10)
  const [recentSearches, setRecentSearches] = useState(() => readRecentSearches());
  const [searchFocus, setSearchFocus] = useState('');
  const [remoteSuggestions, setRemoteSuggestions] = useState([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [loginDays, setLoginDays] = useState([]);
  const [rewardsSummary, setRewardsSummary] = useState(null);
  const [rewardsNeedsMigration, setRewardsNeedsMigration] = useState(false);
  const [rewardsLoading, setRewardsLoading] = useState(false);
  const [predDepartment, setPredDepartment] = useState('CSE');
  const [predSemester, setPredSemester] = useState('3');
  const [predBoard, setPredBoard] = useState('All');
  const [predSubject, setPredSubject] = useState('Data Structures & Algorithms');
  const [predSubjectSearch, setPredSubjectSearch] = useState('');
  const [prediction, setPrediction] = useState(null);
  const [predictionLoading, setPredictionLoading] = useState(false);
  const pageStackRef = useRef([]);
  const pageRef = useRef(page);
  const sectionRef = useRef(section);
  const resourceRequestRef = useRef(0);
  useEffect(() => { pageRef.current = page; }, [page]);
  const PUBLIC_PAGES = ['login', 'signup', 'forgot', 'privacy', 'terms'];
  const navigate = (next) => {
    if (!next) { window.scrollTo({ top: 0 }); return; }
    if (!user && !PUBLIC_PAGES.includes(next)) next = 'login'; // login-first gate
    if (next === pageRef.current) { window.scrollTo({ top: 0 }); return; }
    pageStackRef.current = [...pageStackRef.current.slice(-30), pageRef.current];
    pageRef.current = next; // sync immediately: one tap must navigate, no stale-ref second tap
    setPage(next); setMenuOpen(false); setMsg('');
    try { const params = new URLSearchParams(); if (next !== 'home') params.set('page', next); if (next === 'library') params.set('section', sectionRef.current); window.history.pushState({ studyhubPage: next }, '', `${window.location.pathname}${params.toString() ? `?${params}` : ''}`); } catch {}
    window.scrollTo({ top: 0 });
  };
  const goBack = () => {
    const stack = pageStackRef.current;
    let prev = stack[stack.length - 1] || 'home';
    if (!user && !PUBLIC_PAGES.includes(prev)) prev = 'login';
    pageStackRef.current = stack.slice(0, -1);
    pageRef.current = prev; setPage(prev); setMenuOpen(false); setNotifOpen(false); setMsg('');
    try { const params = new URLSearchParams(); if (prev !== 'home') params.set('page', prev); if (prev === 'library') params.set('section', sectionRef.current); window.history.replaceState({ studyhubPage: prev }, '', `${window.location.pathname}${params.toString() ? `?${params}` : ''}`); } catch {}
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const onPop = (e) => {
      const target = e.state?.studyhubPage || new URLSearchParams(window.location.search).get('page');
      if (target) { pageRef.current = target; setPage(target); return; }
      const stack = pageStackRef.current;
      if (stack.length) { const prev = stack[stack.length - 1]; pageStackRef.current = stack.slice(0, -1); setPage(prev); }
      else setPage('home');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // In-app free-resource preview: phone/browser Back and Escape close the
  // viewer instead of leaving StudyHub; body scroll locks behind it.
  useEffect(() => {
    if (!resourcePreview) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onPop = () => closeResourcePreview();
    const onKey = (event) => { if (event.key === 'Escape') closeResourcePreview(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
    };
  }, [!!resourcePreview]);

  const isOwner = user?.email?.toLowerCase() === ADMIN_EMAIL;
  const isCoAdmin = !!user && profile?.id === user.id && profile?.role === 'co_admin' && !profile?.suspended;
  const isAdmin = isOwner || isCoAdmin;

  const profileChecked = !!user && profileCheckedId === user.id;
  const isSuspended = profileChecked && !!profile?.suspended && !isOwner;
  // Catalogue/library/notifications/presence only run for a checked,
  // non-suspended signed-in account (never for guests or suspended users).
  const canAccess = !!user && profileChecked && !isSuspended;

  function clearAdminState() {
    setAdminPayments([]); setAdminOrders([]); setAdminStudents([]); setCoAdmins([]);
    setCoAdminEmail(''); setAdminProducts([]); setAdminBundles([]); setAdminBundleProducts([]);
    setAdminCoupons([]); setAdminMessages([]); setAdminSyncRuns([]); setAdminResources([]);
    setAdminResourceCounts({}); setAdminStats(null); setAdminNotifications([]);
    setAdminNotifError(''); setAdminTab('overview'); setPaymentSearch(''); setPaymentStatus('all');
    setProductSearch(''); setStudentSearch(''); setMessageSearch('');
    setProductForm(emptyProductForm); setEditingProductId(null); setCoverFile(null); setProductFile(null);
    setBundleForm(emptyBundleForm); setEditingBundleId(null);
    setCouponForm(emptyCouponForm); setEditingCouponCode(null);
    setNotifForm({ title: '', body: '', link: '', recipientMode: 'all', recipient: '', studentSearch: '' });
    setReviewing(null); setProofViewer(null);
    setCoupons([]);
  }
  // Logout / account switch: wipe sensitive device storage and every piece
  // of in-memory account/admin state so the next account on this device
  // never sees the previous student's cart, saved files, doubts or admin data.
  function clearSensitiveClientState() {
    clearSensitiveStorage();
    clearAdminState();
    cartOwnerRef.current = ''; cartRef.current = []; cartDbReadyRef.current = ''; setCartDbReadyFor(''); setCart([]); setCoupon(''); setAppliedCouponCode(''); setCartQuote(null); setSavedResources([]); setDownloadQuery('');
    setNotifItems([]); setNotifReadIds(new Set()); setNotifOpen(false);
    setQuizAttempts([]); setQuizLeaderboard([]); setDoubts([]); setAdminDoubts([]);
    setAnswerDrafts({}); setOpenDoubtId(null); setRecentSearches([]);
    setLoginDays([]); setRewardsSummary(null); setPrediction(null);
    setMyOrders([]); setMyPurchases([]); setPurchasesLoadedFor(''); setBundleProducts([]); setProfile(null); setProfileCheckedId(null);
    setProfileForm({ fullName: '', phone: '', course: '', university: '', avatarUrl: '' }); setProfileLoadError('');
    setPhoneCompletion({ fullName: '', phone: '' }); setAvatarDraft(null);
    setPayForm({ utr: '', payerName: '', payerPhone: '' }); setProofFile(null);
    setViewer(null); setResourceDetail(null); setMenuOpen(false);
    resourcePreviewRequestRef.current += 1;
    for (const entry of resourceBlobCacheRef.current.values()) URL.revokeObjectURL(entry.url);
    resourceBlobCacheRef.current.clear(); resourceBlobPromiseRef.current.clear();
    if (resourcePrefetchTimerRef.current) clearTimeout(resourcePrefetchTimerRef.current);
    resourcePreviewUrlRef.current = ''; setResourcePreview(null); setResourceFileBusy('');
    setProducts([]); setBundles([]); setBundleProducts([]); setCatalogueLoadedFor(''); setCatalogueError('');
    setCoupons([]);
    setResources([]); setResourcesSection(null); setResTotal(0);
    setQuery(''); setResBoard('All'); setResSem('All'); setResSession('All'); setResYear('All');
    setFeedbackText(''); setContribution({ title: '', type: 'Notes', link: '', note: '' });
    setPasswordForm({ next: '', confirm: '' });
    setAuth(prev => ({ ...prev, fullName: '', phone: '', password: '', confirm: '' }));
    setProfileReloadKey(key => key + 1); // re-check profile after a clear
    pageStackRef.current = [];
  }
  async function signOutAndClear(message = 'Logged out. See you soon!') {
    clearSensitiveClientState();
    try { await supabase?.auth.signOut(); } catch { /* local state already cleared */ }
    clearSensitiveClientState();
    authUserIdRef.current = ''; setUser(null); setPage('login'); pageRef.current = 'login';
    if (message) setMsg(message);
    window.scrollTo({ top: 0 });
  }
  // If admin access is lost (role removed / suspended / account switch),
  // drop any admin data already in memory immediately.
  useEffect(() => { if (!isAdmin) clearAdminState(); }, [isAdmin]);

  // Cart persistence is per-account, in two layers:
  //  1. localStorage sh_cart:<user_id> — instant, survives reload/sign-out
  //     on this device, never shared with another account.
  //  2. public.cart_items (RLS: own rows only) — survives sign-out/sign-in
  //     and follows the student across devices.
  // On login the two are merged (union) so neither layer can lose items;
  // add/remove/clear then write through to both. If cart_items is not
  // migrated yet the DB calls fail quietly and the local cart still works.
  const syncCartToDb = (uid, ids) => {
    if (!supabase || !uid) return Promise.resolve();
    const run = async () => {
      try {
        // Only ever touch this user's rows (RLS enforces the same).
        const del = supabase.from('cart_items').delete().eq('user_id', uid);
        const { error: delError } = ids.length ? await del.not('item_id', 'in', `(${ids.map(id => `"${String(id).replaceAll('"', '')}"`).join(',')})`) : await del;
        if (delError) throw delError;
        if (ids.length) {
          const { error } = await supabase.from('cart_items')
            .upsert(ids.map(item_id => ({ user_id: uid, item_id })), { onConflict: 'user_id,item_id' });
          if (error) throw error;
        }
      } catch { /* pre-0028 database or offline: local cart remains the fallback */ }
    };
    // Serialize syncs so rapid add/remove cannot interleave out of order.
    cartSyncChainRef.current = cartSyncChainRef.current.then(run, run);
    return cartSyncChainRef.current;
  };
  useEffect(() => {
    if (!authReady) return;
    const uid = user?.id || '';
    if (!uid) { cartOwnerRef.current = ''; cartRef.current = []; cartDbReadyRef.current = ''; setCartDbReadyFor(''); setCart([]); return; }
    if (cartOwnerRef.current === uid) return;
    let ids = readScopedCart(uid);
    try {
      if (!localStorage.getItem(cartStorageKey(uid)) && localStorage.getItem('sh_cart')) {
        ids = safeIdArray('sh_cart');
        writeScopedCart(uid, ids);
      }
      localStorage.removeItem('sh_cart');
    } catch { /* storage unavailable */ }
    cartOwnerRef.current = uid;
    cartDbReadyRef.current = ''; setCartDbReadyFor('');
    cartRef.current = ids;
    setCart(ids);
    let cancelled = false;
    (async () => {
      let dbIds = null;
      if (supabase) {
        try {
          const { data, error } = await supabase.from('cart_items').select('item_id').eq('user_id', uid);
          if (!error && Array.isArray(data)) dbIds = [...new Set(data.map(r => r.item_id).filter(x => typeof x === 'string' && x))];
        } catch { dbIds = null; }
      }
      if (cancelled || cartOwnerRef.current !== uid) return;
      // If the student already changed the cart during hydration, their
      // latest action wins; otherwise merge local + DB (union).
      const changedDuringHydration = cartRef.current.join('|') !== ids.join('|');
      const merged = changedDuringHydration ? cartRef.current : [...new Set([...ids, ...(dbIds || [])])];
      cartRef.current = merged;
      writeScopedCart(uid, merged);
      setCart(merged);
      cartDbReadyRef.current = uid; setCartDbReadyFor(uid);
      if (dbIds && merged.join('|') !== dbIds.join('|')) syncCartToDb(uid, merged);
    })();
    return () => { cancelled = true; };
  }, [authReady, user?.id]);
  useEffect(() => {
    if (authReady && user?.id && cartOwnerRef.current === user.id) writeScopedCart(user.id, cart);
  }, [authReady, user?.id, cart]);
  useEffect(() => { if (!msg) return undefined; const t = setTimeout(() => setMsg(''), 6000); return () => clearTimeout(t); }, [msg]);
  useEffect(() => { localStorage.setItem('sh_dark', darkMode ? '1' : '0'); document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'; }, [darkMode]);
  useEffect(() => { localStorage.removeItem('sh_language'); }, []);
  useEffect(() => { localStorage.setItem('sh_notifications', notifications ? '1' : '0'); }, [notifications]);
  useEffect(() => { localStorage.setItem('sh_saved_resources', JSON.stringify(savedResources)); }, [savedResources]);
  const toggleSavedResource = (r) => setSavedResources(prev => prev.some(x => x.id === r.id) ? prev.filter(x => x.id !== r.id) : [sanitizeSavedResource(r), ...prev].filter(Boolean));
  // Reset search + every library filter. Returns true when a value that the
  // resource-loading effect depends on actually changed (so a reload is
  // guaranteed to follow); notesMode/microBranch are display-only companions
  // of the query and reset alongside it.
  const resetResourceFilters = () => {
    const hadFilters = Boolean(query) || resBoard !== 'All' || resSem !== 'All'
      || resSession !== 'All' || resYear !== 'All' || resSort !== 'newest';
    setQuery('');
    setResBoard('All');
    setResSem('All');
    setResSession('All');
    setResYear('All');
    setResSort('newest');
    setNotesMode('subject');
    setMicroBranch('All');
    return hadFilters;
  };
  const clearResFilters = () => {
    // Nothing active: keep the already-loaded list instead of clearing it
    // into a loading state that no effect would ever resolve.
    if (!resetResourceFilters()) return;
    resourceRequestRef.current += 1; // invalidate any in-flight filtered request
    setResources([]);
    setResTotal(0);
    setResourceDetail(null);
    // Loading immediately, in the click handler: the count line shows
    // "Loading free resources…" with skeletons during the debounce/fetch,
    // never a stale "Showing 0 of 0".
    setResLoading(true);
  };
  const changeSection = (sec, { clearFilters = false } = {}) => {
    const sameSection = sec === sectionRef.current;
    if (sameSection && !clearFilters) return;
    if (clearFilters) {
      // Bottom-nav taps start the section fresh: no leftover search query
      // (q) or board/semester/session/year filters from the last section.
      const hadFilters = resetResourceFilters();
      if (sameSection) {
        if (hadFilters) {
          resourceRequestRef.current += 1;
          setResources([]);
          setResTotal(0);
          setResourceDetail(null);
          setResLoading(true);
        }
        return;
      }
    }
    // Clear synchronously in the click handler, before the section state
    // change/fetch, so the previous tab's rows/count can never flash.
    sectionRef.current = sec;
    resourceRequestRef.current += 1; // invalidate any in-flight old-section request
    setResources([]);
    setResourcesSection(null);
    setResTotal(0);
    setResourceDetail(null);
    setResLoading(true);
    setSection(sec);
  };
  const goLibrary = (sec, options) => { changeSection(sec, options); navigate('library'); };
  const visibleResources = resourcesSection === section ? resources : [];
  const visibleResTotal = resourcesSection === section ? resTotal : 0;
  const resourcesPending = resLoading || resourcesSection !== section;
  const displayName = profile?.full_name?.split(' ')[0] || user?.email?.split('@')[0] || 'Student';
  const unreadNotifications = notifications ? notifItems.filter(n => !notifReadIds.has(n.id)).length : 0;

  useEffect(() => {
    const syncInstalled = () => setAppInstalled(isStandaloneApp() || wasAppInstalled());
    const onAvailable = () => {
      const prompt = window.__studyhubInstallPrompt || null;
      setInstallPrompt(prompt);
      // If the browser offers installation again (for example after the
      // app was removed), do not keep showing a stale installed state.
      if (prompt && !isStandaloneApp()) {
        try { localStorage.removeItem('sh_app_installed'); } catch {}
        setAppInstalled(false);
      }
    };
    const onInstalled = () => { setInstallPrompt(null); setAppInstalled(true); setInstallHelpOpen(false); setMsg('StudyHub app installed. Open it from your home screen.'); };
    const media = window.matchMedia?.('(display-mode: standalone)');
    syncInstalled(); onAvailable();
    window.addEventListener('studyhub:install-available', onAvailable);
    window.addEventListener('studyhub:app-installed', onInstalled);
    window.addEventListener('appinstalled', onInstalled);
    media?.addEventListener?.('change', syncInstalled);
    return () => {
      window.removeEventListener('studyhub:install-available', onAvailable);
      window.removeEventListener('studyhub:app-installed', onInstalled);
      window.removeEventListener('appinstalled', onInstalled);
      media?.removeEventListener?.('change', syncInstalled);
    };
  }, []);

  async function handleInstallApp() {
    if (appInstalled || installBusy) return;
    const promptEvent = installPrompt || window.__studyhubInstallPrompt;
    if (!promptEvent) { setInstallHelpOpen(true); return; }
    setInstallBusy(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      window.__studyhubInstallPrompt = null;
      setInstallPrompt(null);
      if (choice?.outcome === 'accepted') {
        try { localStorage.setItem('sh_app_installed', '1'); } catch {}
        setAppInstalled(true);
        setMsg('StudyHub app installed. Open it from your home screen.');
      } else {
        setMsg('Install cancelled. You can install StudyHub anytime from Home, Profile or Settings.');
      }
    } catch (error) {
      console.error('[StudyHub] Install prompt failed', error);
      setInstallHelpOpen(true);
    } finally { setInstallBusy(false); }
  }

  const InstallAppButton = ({ variant = 'card', className = '' }) => {
    if (variant === 'header' && appInstalled) return null;
    const label = appInstalled ? 'App Installed' : installBusy ? 'Installing...' : 'Install App';
    if (variant === 'header') return (
      <button type="button" onClick={handleInstallApp} disabled={installBusy} aria-label="Install StudyHub app" title="Install StudyHub app"
        className={`site-header-install hidden md:inline-flex flex-none shrink-0 items-center justify-center gap-2 px-3 py-2 rounded-full bg-violet-700 text-white text-sm font-extrabold whitespace-nowrap shadow-soft disabled:opacity-50 ${className}`}>
        <span aria-hidden="true" className="flex-none shrink-0 leading-none">⬇️</span><span className="hidden sm:inline min-w-0">{label}</span>
      </button>
    );
    if (variant === 'row') return (
      <button type="button" onClick={handleInstallApp} disabled={appInstalled || installBusy}
        className={`w-full flex items-center gap-4 p-5 text-left min-w-0 disabled:opacity-70 ${className}`}>
        <span className="text-xl flex-none shrink-0 leading-none" aria-hidden="true">{appInstalled ? '✅' : '📲'}</span>
        <span className="flex-1 min-w-0"><b className="block">{label}</b><span className="text-sm text-slate-500">{appInstalled ? 'StudyHub is on your home screen' : 'Add StudyHub to your home screen for quick access'}</span></span>
        {!appInstalled && <span className="font-black text-slate-400 flex-none shrink-0" aria-hidden="true">›</span>}
      </button>
    );
    return (
      <button type="button" onClick={handleInstallApp} disabled={appInstalled || installBusy}
        className={`inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl font-extrabold text-left disabled:opacity-70 ${appInstalled ? 'bg-emerald-100 text-emerald-800' : 'bg-violet-700 text-white shadow-soft'} ${className}`}>
        <span aria-hidden="true" className="flex-none shrink-0 leading-none">{appInstalled ? '✅' : '📲'}</span><span className="min-w-0 whitespace-nowrap">{appInstalled ? 'App Installed' : installBusy ? 'Installing...' : 'Install App'}</span>
      </button>
    );
  };

  const installHelpModal = installHelpOpen && (
    <div className="overlay-enter fixed inset-0 z-[70] bg-violet-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-labelledby="install-app-title" onClick={() => setInstallHelpOpen(false)}>
      <div className="sheet-enter w-full max-w-md min-w-0 bg-white rounded-[2rem] shadow-2xl p-5 sm:p-6 max-h-[calc(100dvh-1.5rem)] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-start gap-4">
          <img src="/icons/icon-192.png?v=3" alt="StudyHub" className="w-16 h-16 rounded-3xl flex-none shrink-0 shadow-soft" />
          <div className="min-w-0 flex-1">
            <h2 id="install-app-title" className="text-2xl font-black text-violet-950">Install StudyHub</h2>
            <p className="text-sm text-slate-500 font-semibold mt-1">Add StudyHub to your home screen for quick, app-like access.</p>
          </div>
          <button type="button" aria-label="Close install instructions" onClick={() => setInstallHelpOpen(false)} className="w-9 h-9 shrink-0 rounded-full bg-violet-50 font-black">✕</button>
        </div>
        {isIosDevice() ? (
          <ol className="mt-5 space-y-3 text-[15px] font-semibold text-slate-700">
            {!isIosSafari() && <li className="bg-amber-50 border border-amber-200 rounded-2xl p-4">First open this website in <b>Safari</b> on your iPhone or iPad.</li>}
            <li className="bg-violet-50 rounded-2xl p-4"><b>1.</b> Tap the <b>Share</b> button <span aria-hidden="true">⬆️</span> in Safari.</li>
            <li className="bg-violet-50 rounded-2xl p-4"><b>2.</b> Scroll down and tap <b>Add to Home Screen</b>.</li>
            <li className="bg-violet-50 rounded-2xl p-4"><b>3.</b> Keep the name <b>StudyHub</b> and tap <b>Add</b>.</li>
            <li className="bg-emerald-50 rounded-2xl p-4"><b>4.</b> Open StudyHub from your home screen like an app.</li>
          </ol>
        ) : (
          <ol className="mt-5 space-y-3 text-[15px] font-semibold text-slate-700">
            <li className="bg-violet-50 rounded-2xl p-4"><b>1.</b> Open your browser menu.</li>
            <li className="bg-violet-50 rounded-2xl p-4"><b>2.</b> Tap <b>Install app</b> or <b>Add to Home screen</b>.</li>
            <li className="bg-violet-50 rounded-2xl p-4"><b>3.</b> Tap <b>Install</b> or <b>Add</b> to confirm.</li>
            <li className="bg-emerald-50 rounded-2xl p-4"><b>4.</b> Open StudyHub from your home screen like an app.</li>
          </ol>
        )}
        <button type="button" onClick={() => setInstallHelpOpen(false)} className="w-full mt-5 bg-gradient-to-r from-violet-800 to-violet-600 text-white py-3.5 rounded-full font-black shadow-soft">Got It</button>
      </div>
    </div>
  );

  // Live visitors: Supabase Realtime presence, with heartbeat-table fallback
  // (migration 0008) so the count still works if Realtime is unavailable.
  // The presence ID is random per browser session (sessionStorage only,
  // never a stable localStorage/device ID) and only runs while signed in.
  useEffect(() => {
    if (!supabase || !canAccess) { setLiveVisitors(1); return; }
    let visitorId = '';
    try {
      visitorId = sessionStorage.getItem('sh_presence_session_id') || '';
      if (!visitorId) {
        visitorId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        sessionStorage.setItem('sh_presence_session_id', visitorId);
      }
      localStorage.removeItem('sh_visitor_id'); // legacy stable ID: remove
    } catch {
      visitorId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    let channel = null; let stopped = false;
    try {
      channel = supabase.channel('studyhub-live-visitors', { config: { presence: { key: visitorId } } });
      channel.on('presence', { event: 'sync' }, () => {
        const count = Object.keys(channel.presenceState() || {}).length;
        if (count > 0) setLiveVisitors(count);
      }).subscribe(async (status) => {
        if (status === 'SUBSCRIBED' && !stopped) await channel.track({ at: new Date().toISOString() });
      });
    } catch (e) { console.error('[StudyHub] presence', e); }
    const heartbeat = async () => {
      if (stopped) return;
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData?.session || stopped) return; // heartbeat is auth-only
      const { data, error } = await supabase.rpc('presence_heartbeat', { p_visitor_id: visitorId });
      if (!error && Number(data) > 0) setLiveVisitors(prev => Math.max(prev, Number(data)));
    };
    heartbeat();
    const t = setInterval(heartbeat, 30000);
    return () => { stopped = true; clearInterval(t); if (channel) supabase.removeChannel(channel); };
  }, [canAccess, user?.id]);

  // Admin history is loaded independently of the rest of the dashboard so a
  // slow/failing payments/orders query can never leave it blank. Tries, in
  // order: direct select *, unordered select * (older schema), then the
  // admin_notifications / my_notifications RPCs from migration 0009.
  async function loadAdminNotifications() {
    if (!supabase || !isAdmin || !canAccess) return [];
    setAdminNotifLoading(true);
    try {
      const { data, error } = await supabase.from('notifications')
        .select(NOTIFICATION_SAFE_COLUMNS).order('created_at', { ascending: false }).limit(100);
      if (error) {
        setNotifNeedsMigration(true);
        setAdminNotifError(error.message || 'Could not load notification history.');
        return [];
      }
      const rows = data || [];
      setNotifNeedsMigration(false); setAdminNotifError('');
      setAdminNotifications(prev => mergeNotifications(rows, prev.filter(n => String(n.id).startsWith('local-'))));
      return rows;
    } catch (e) {
      console.error('[StudyHub] admin notifications', e);
      setAdminNotifError(e?.message || 'Could not load notification history.');
      return [];
    } finally { setAdminNotifLoading(false); }
  }
  async function loadNotifications() {
    if (!supabase || !canAccess) { setNotifItems([]); return; }
    const { data, error } = await supabase.from('notifications')
      .select(NOTIFICATION_SAFE_COLUMNS).order('created_at', { ascending: false }).limit(50);
    if (error) { if (isAdmin) setNotifNeedsMigration(true); return; }
    setNotifNeedsMigration(false);
    setNotifItems(mergeNotifications(data || []));
    const { data: reads } = await supabase.from('notification_reads')
      .select('notification_id').eq('user_id', user.id);
    if (reads) setNotifReadIds(new Set(reads.map(r => r.notification_id)));
  }
  useEffect(() => {
    if (!canAccess) { setNotifItems([]); return; }
    loadNotifications();
    const t = setInterval(loadNotifications, 30000);
    let channel = null;
    if (supabase) {
      try {
        channel = supabase.channel('studyhub-notifications')
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications' }, () => loadNotifications())
          .subscribe();
      } catch (e) { console.error('[StudyHub] notifications realtime', e); }
    }
    return () => { clearInterval(t); if (channel) supabase.removeChannel(channel); };
  }, [canAccess, user?.id]);
  async function markNotificationsRead(ids) {
    const next = new Set(notifReadIds); ids.forEach(id => next.add(id));
    setNotifReadIds(next);
    localStorage.setItem('sh_notif_read', JSON.stringify([...next]));
    if (supabase && user && ids.length) {
      await supabase.from('notification_reads')
        .upsert(ids.map(id => ({ notification_id: id, user_id: user.id })), { onConflict: 'notification_id,user_id' });
    }
  }
  async function sendAdminNotification(e) {
    e.preventDefault();
    if (!supabase || !isAdmin || adminBusy) return;
    const title = notifForm.title.trim(); const body = notifForm.body.trim(); const link = notifForm.link.trim();
    if (!title || !body) { setMsg('Notification title and message are required.'); return; }
    if (title.length > 160 || body.length > 2000 || link.length > 1000) { setMsg('Notification is too long: title max 160, message max 2000 and link max 1000 characters.'); return; }
    if (link && !safeNotificationLink(link)) { setMsg('Notification link must be a StudyHub path (starting with /) or a Telegram / WhatsApp https link.'); return; }
    if (notifForm.recipientMode !== 'all' && !notifForm.recipient) { setMsg(notifForm.recipientMode === 'team' ? 'Please select a co-admin for this notification.' : 'Please select a student for this notification.'); return; }
    setAdminBusy('notification-send');
    const row = { title, body, link: link ? safeNotificationLink(link) : null, recipient_id: notifForm.recipientMode === 'all' ? null : notifForm.recipient, created_by: user.id };
    let inserted = null;
    let { data, error } = await supabase.rpc('admin_send_notification', {
      p_title: row.title, p_body: row.body, p_link: row.link, p_recipient_id: row.recipient_id,
    });
    if (!error) inserted = data;
    else if (/admin_send_notification|function|schema cache/i.test(error.message || '')) {
      // Pre-0017 database: one direct insert only (never retry, to avoid duplicates).
      const direct = await supabase.from('notifications').insert(row).select(NOTIFICATION_SAFE_COLUMNS).single();
      inserted = direct.data; error = direct.error;
    }
    setAdminBusy('');
    if (error) { setNotifNeedsMigration(true); setMsg(friendlyError(error, 'Could not send notification. Please try again.', true)); return; }
    // Show it in History immediately, then refresh from the server.
    const safeInserted = inserted && typeof inserted === 'object'
      ? { id: inserted.id, title: inserted.title ?? row.title, body: inserted.body ?? row.body, link: inserted.link ?? row.link, recipient_id: inserted.recipient_id ?? row.recipient_id, created_at: inserted.created_at }
      : null;
    const optimistic = safeInserted?.id ? safeInserted : { title: row.title, body: row.body, link: row.link, recipient_id: row.recipient_id, id: `local-${Date.now()}`, created_at: new Date().toISOString() };
    setAdminNotifications(prev => mergeNotifications([optimistic], prev));
    setNotifItems(prev => mergeNotifications([optimistic], prev));
    setNotifForm({ title: '', body: '', link: '', recipientMode: 'all', recipient: '', studentSearch: '' });
    setMsg(row.recipient_id ? `🔔 Notification sent to the selected ${notifForm.recipientMode === 'team' ? 'co-admin' : 'student'}.` : '🔔 Notification sent to all students.');
    await loadAdminNotifications();
    loadNotifications();
  }
  async function deleteAdminNotification(id) {
    if (!supabase || !isAdmin || adminBusy) return;
    if (String(id).startsWith('local-')) { setAdminNotifications(prev => prev.filter(n => n.id !== id)); return; }
    if (!window.confirm('Delete this notification for all students?')) return;
    setAdminBusy(`notification-${id}`);
    const { error } = await supabase.from('notifications').delete().eq('id', id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not delete notification.', true)); return; }
    setAdminNotifications(prev => prev.filter(n => n.id !== id));
    loadNotifications();
  }

  useEffect(() => {
    const oauthError = urlParams.get('error_description') || urlParams.get('error');
    if (oauthError) {
      setMsg(/provider|not enabled|unsupported/i.test(oauthError)
        ? 'Google / Apple login is not enabled yet. Please use email login or contact support on Telegram @StudyHubOwner.'
        : 'Social login could not be completed. Please try again or use email login.');
      try { window.history.replaceState({}, '', window.location.pathname); } catch {}
    }
    if (!supabase) { setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { authUserIdRef.current = data.session?.user?.id || ''; setUser(data.session?.user || null); setAuthReady(true); })
      .catch(() => setAuthReady(true));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      // A fresh sign-in may be a different account on a shared device:
      // wipe the previous account's local/admin state before switching.
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      const nextId = session?.user?.id || '';
      if (event === 'SIGNED_OUT' || (nextId && authUserIdRef.current && nextId !== authUserIdRef.current)) clearSensitiveClientState();
      authUserIdRef.current = nextId;
      setUser(session?.user || null); setAuthReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Catalogue loads only after login (login-first gate), with explicit
  // safe columns. Students never fetch coupons: a typed code is verified
  // server-side at payment submission (STUDY20 is the public launch offer
  // shown in the cart placeholder; admins load the full list via RPC).
  useEffect(() => {
    if (!supabase || !canAccess || !user?.id) return;
    const uid = user.id;
    let cancelled = false;
    (async () => {
      setCatalogueLoadedFor(''); setCatalogueError('');
      let [productRes, bundleRes, membershipRes] = await Promise.all([
        supabase.from('products').select(PRODUCT_SAFE_COLUMNS).eq('published', true),
        supabase.from('bundles').select(BUNDLE_SAFE_COLUMNS).eq('published', true),
        supabase.from('bundle_products').select('bundle_id,product_id'),
      ]);
      if (productRes.error && /file_ready|column|schema cache/i.test(productRes.error.message || '')) {
        productRes = await supabase.from('products').select(PRODUCT_SAFE_COLUMNS.replace('file_ready,', '')).eq('published', true);
        if (!productRes.error) productRes = { ...productRes, data: (productRes.data || []).map(p => ({ ...p, file_ready: false })) };
      }
      if (cancelled) return;
      if (productRes.error || bundleRes.error) {
        setProducts([]); setBundles([]); setCatalogueError('Premium catalogue could not be loaded. Please refresh before buying.');
      } else {
        setProducts((productRes.data || []).map(p => ({ ...p, emoji: p.emoji || '📚', gradient: p.gradient || 'from-pink-400 via-violet-500 to-blue-500', published: true })));
        setBundles((bundleRes.data || []).map(b => ({ ...b, emoji: b.emoji || '🎒', gradient: b.gradient || 'from-pink-400 via-violet-500 to-blue-500', published: true })));
      }
      if (!membershipRes.error) setBundleProducts(membershipRes.data || []);
      if (!cancelled) setCatalogueLoadedFor(uid);
    })().catch(() => { if (!cancelled) { setProducts([]); setBundles([]); setCatalogueError('Premium catalogue could not be loaded. Please refresh before buying.'); setCatalogueLoadedFor(uid); } });
    return () => { cancelled = true; };
  }, [canAccess, user?.id]);

  // Live tab counts only (head-only count queries, no rows downloaded).
  // Headings show '…' until the real count arrives — never a hardcoded number.
  useEffect(() => {
    if (!supabase || !canAccess) return;
    let cancelled = false;
    (async () => {
      // NOTE: supabase-js query builders are thenables without .catch();
      // calling .catch() throws and previously left counts stuck at '…'.
      let rpc;
      try { rpc = await supabase.rpc('resource_counts'); } catch { rpc = { data: null, error: true }; }
      if (!cancelled && !rpc.error && rpc.data) {
        const bySection = rpc.data.bySection || rpc.data.by_section || rpc.data; const rows = Array.isArray(bySection) ? bySection : Object.entries(bySection).map(([section, count]) => ({ section, count }));
        const next = {}; rows.forEach(r => { if (r.section) next[r.section] = Number(r.count ?? r.total ?? 0); });
        if (Object.keys(next).length) { setResCounts(prev => { const merged = { ...prev, ...next }; try { localStorage.setItem('sh_res_counts', JSON.stringify(merged)); } catch { /* ignore */ } return merged; }); return; }
      }
      const pairs = await Promise.all(resourceSections.map(async (sec) => {
        let { count, error } = await supabase.from('resources')
          .select('id', { count: 'exact', head: true })
          .eq('section', sec.key).eq('published', true);
        if (error) { // older schema without a published column
          ({ count, error } = await supabase.from('resources')
            .select('id', { count: 'exact', head: true }).eq('section', sec.key));
        }
        return [sec.key, error ? null : (count ?? 0)];
      }));
      if (cancelled) return;
      setResCounts(prev => {
        const next = { ...prev };
        pairs.forEach(([k, c]) => { if (c != null) next[k] = c; });
        try { localStorage.setItem('sh_res_counts', JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    })();
      return () => { cancelled = true; };
  }, [canAccess, user?.id]);

  // Server-side search/filter/sort with 50-per-page pagination — students
  // never download every row; Supabase does the filtering.
  async function loadResources(offset = 0) {
    const requestId = ++resourceRequestRef.current;
    const requestedSection = section;
    const isCurrentRequest = () => requestId === resourceRequestRef.current && requestedSection === sectionRef.current;
    if (!supabase || !canAccess) { setResources([]); setResourcesSection(requestedSection); setResTotal(0); setResLoading(false); return; }
    setResLoading(true);
    let q = supabase.from('resources').select(RESOURCE_SAFE_COLUMNS, { count: 'exact' })
      .eq('section', section).eq('published', true);
    if (resBoard !== 'All') q = q.eq('board', resBoard);
    if (resSem !== 'All') q = q.eq('semester', Number(resSem));
    if (resSession !== 'All') q = q.eq('session', resSession);
    if (resYear !== 'All') q = q.ilike('academic_year', `%${resYear}%`);
    // Search understands "Sem 5", "Semester 5" and a year like "2024".
    let rawQuery = query.trim();
    const semInSearch = rawQuery.match(/\b(?:sem(?:ester)?)\s*[- ]?([1-8])\b/i);
    if (semInSearch && resSem === 'All') { q = q.eq('semester', Number(semInSearch[1])); rawQuery = rawQuery.replace(semInSearch[0], ' '); }
    const yearInSearch = rawQuery.match(/\b(20(?:1[5-9]|2[0-6]))\b/);
    if (yearInSearch && resYear === 'All') { q = q.ilike('academic_year', `%${yearInSearch[1]}%`); }
    const term = rawQuery.replace(/[,()]/g, ' ').replace(/\s+/g, ' ');
    // Each word must match somewhere, so "Summer 2024" and "DSA Sem 3" work.
    term.split(' ').filter(Boolean).slice(0, 6).forEach(word => {
      const like = `%${word}%`;
      q = q.or(`title.ilike.${like},subject.ilike.${like},session.ilike.${like},academic_year.ilike.${like},department.ilike.${like},board.ilike.${like},unit.ilike.${like},semester.eq.${/^\d+$/.test(word) ? word : -1}`);
    });
    if (resSort === 'title') q = q.order('title', { ascending: true });
    else if (resSort === 'year') q = q.order('academic_year', { ascending: false }).order('title');
    else if (resSort === 'sem') q = q.order('semester', { ascending: true, nullsFirst: false }).order('subject').order('title');
    else q = q.order('synced_at', { ascending: false }).order('title');
    const { data, count, error } = await q.range(offset, offset + PAGE_SIZE - 1);
    if (!isCurrentRequest()) return;
    setResLoading(false);
    if (error) {
      if (isAdmin) setMsg(friendlyError(error, 'Could not load resources.', true));
      if (!offset) { setResources([]); setResourcesSection(requestedSection); setResTotal(0); }
      return;
    }
    const seen = new Set();
    const rows = (data || []).filter(r => {
      const title = cleanDisplayTitle(r.title);
      if (/^(readme|@?diploma[_ ]?msbte[_ ]?book[_ ]?store)$/i.test(title.trim())) return false;
      if (requestedSection === 'notes' && /\b(mini|micro)\s*project\b/i.test(title)) return false;
      if (requestedSection === 'micro' && !/(project|proposal|report|micro)/i.test(`${title} ${r.subject || ''}`)) return false;
      const key = [normalizedTitleKey(title), r.board || '', r.semester || '', r.session || '', r.academic_year || '', r.size_bytes || ''].join('|');
      if (seen.has(key)) return false; seen.add(key); return true;
    });
    setResTotal(count ?? rows.length);
    if (!offset && !query.trim() && resBoard === 'All' && resSem === 'All' && resSession === 'All' && resYear === 'All' && count != null) {
      setResCounts(prev => prev[requestedSection] === count ? prev : { ...prev, [requestedSection]: count });
    }
    setResourcesSection(requestedSection);
    setResources(prev => { if (!offset) return rows; const ids = new Set(prev.map(r => r.id)); const keys = new Set(prev.map(r => normalizedTitleKey(r.title))); return [...prev, ...rows.filter(r => !ids.has(r.id) && !keys.has(normalizedTitleKey(r.title)))]; });
    // Filter options grow from the data actually loaded.
    setResOptions(prev => ({
      board: [...new Set([...prev.board, ...rows.map(r => r.board).filter(Boolean)])].sort(),
      sem: [...new Set([...prev.sem, ...rows.map(r => r.semester).filter(v => v != null).map(String)])].sort((a, b) => a - b),
      session: [...new Set([...prev.session, ...rows.map(r => r.session).filter(Boolean)])].sort(),
      year: [...new Set([...prev.year, ...rows.map(r => r.academic_year).filter(Boolean)])].sort().reverse(),
    }));
  }
  useEffect(() => {
    const t = setTimeout(() => loadResources(0), 350); // debounce typing
    return () => clearTimeout(t);
  }, [section, query, resBoard, resSem, resSession, resYear, resSort, canAccess, user?.id]);

  // Keep the address bar shareable while browsing the free library.
  useEffect(() => {
    if (page !== 'library') return;
    const params = new URLSearchParams({ section });
    if (query.trim()) params.set('q', query.trim());
    if (resBoard !== 'All') params.set('board', resBoard);
    if (resSem !== 'All') params.set('sem', resSem);
    if (resSession !== 'All') params.set('session', resSession);
    if (resYear !== 'All') params.set('year', resYear);
    window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
  }, [page, section, query, resBoard, resSem, resSession, resYear]);

  async function shareResources(title) {
    const params = new URLSearchParams({ section });
    const q = title || query.trim();
    if (q) params.set('q', q);
    if (!title) {
      if (resBoard !== 'All') params.set('board', resBoard);
      if (resSem !== 'All') params.set('sem', resSem);
      if (resSession !== 'All') params.set('session', resSession);
      if (resYear !== 'All') params.set('year', resYear);
    }
    const link = `${window.location.origin}${window.location.pathname}?${params}`;
    try {
      if (navigator.share) { await navigator.share({ title: 'StudyHub free resources', url: link }); return; }
      throw new Error('no-share');
    } catch {
      try { await navigator.clipboard.writeText(link); setMsg('🔗 Link copied — share it with students: ' + link); }
      catch { setMsg('Copy this link to share: ' + link); }
    }
  }
  async function loadProfile() {
    if (!supabase || !user) { setProfile(null); return null; }
    const localExtra = (() => { try { return JSON.parse(localStorage.getItem('sh_profile_extra_' + user.id) || '{}'); } catch { return {}; } })();
    let { data, error } = await supabase.from('profiles')
      .select('id, email, role, suspended, created_at, full_name, phone, course, university, avatar_url, referral_code, referred_by_code')
      .eq('id', user.id).maybeSingle();
    if (error) {
      // Migration 0006 not run yet: course/university/avatar fall back to
      // this device; name/phone still load from migration 0005 columns.
      setProfileExtraNeedsMigration(true);
      ({ data, error } = await supabase.from('profiles')
        .select('id, email, role, suspended, created_at, full_name, phone')
        .eq('id', user.id).maybeSingle());
      if (error) {
        setProfileNeedsMigration(true);
        ({ data, error } = await supabase.from('profiles')
          .select('id, email, role, suspended, created_at')
          .eq('id', user.id).maybeSingle());
      } else setProfileNeedsMigration(false);
    } else { setProfileExtraNeedsMigration(false); setProfileNeedsMigration(false); }
    if (error || !data) {
      setProfile(null); setProfileCheckedId(user.id);
      setProfileLoadError('Your profile could not be loaded. Please refresh, or log out and log in again.');
      return null;
    }
    setProfileLoadError('');
    const prof = { ...data,
      full_name: data?.full_name || user.user_metadata?.full_name || '',
      phone: data?.phone || normalizePhone(user.user_metadata?.phone || '') || '',
      course: data?.course || localExtra.course || '', university: data?.university || localExtra.university || '',
      avatar_url: data?.avatar_url || (localExtra.avatarRemoved ? '' : (user.user_metadata?.avatar_url || user.user_metadata?.picture || '')),
      referral_code: data?.referral_code || makeReferralCode(data?.full_name || user.user_metadata?.full_name || user.email, user.id),
      referred_by_code: data?.referred_by_code || user.user_metadata?.referral_code_used || '' };
    setProfile(prof);
    setProfileCheckedId(user.id);
    setPhoneCompletion(prev => ({ fullName: prev.fullName || prof.full_name || user.user_metadata?.full_name || user.user_metadata?.name || '', phone: prev.phone || prof.phone || '' }));
    setProfileForm({ fullName: prof.full_name || '', phone: prof.phone || '', course: prof.course || '', university: prof.university || '', avatarUrl: prof.avatar_url || '' });
    if (prof.full_name || prof.phone) {
      setPayForm(prev => ({ ...prev, payerName: prev.payerName || prof.full_name || '', payerPhone: prev.payerPhone || prof.phone || '' }));
    }
    return prof;
  }
  async function loadAccountData() {
    if (!supabase || !canAccess) { if (!user) { setMyOrders([]); setMyPurchases([]); } return; }
    setAccountLoading(true);
    try {
      const [{ data: orders }, { data: purchases }] = await Promise.all([
        supabase.from('orders').select('id,amount_paise,coupon,status,created_at,paid_at, order_items(item_id,item_kind,price), manual_payments(utr,status,amount,created_at)')
          .eq('user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('purchases').select('product_id, created_at, products(id,title,emoji,type,board,semester,price,published,file_ready)').eq('user_id', user.id)
          .order('created_at', { ascending: false }),
      ]);
      let purchaseRows = purchases;
      if (!purchaseRows) {
        const retry = await supabase.from('purchases').select('product_id, created_at, products(id,title,emoji,type,board,semester,price,published)').eq('user_id', user.id).order('created_at', { ascending: false });
        purchaseRows = retry.data || [];
      }
      setMyOrders(orders || []);
      setMyPurchases(purchaseRows);
      setPurchasesLoadedFor(user.id);
      await loadProfile();
    } finally { setAccountLoading(false); }
  }
  async function saveProfile(e) {
    e.preventDefault();
    if (!supabase || !user) return;
    const fullName = cleanName(profileForm.fullName);
    if (fullName.length < 2) { setMsg('Please enter your full name (at least 2 characters).'); return; }
    const phone = normalizePhone(profileForm.phone);
    if (!phone) { setMsg('Please enter a valid 10-digit Indian mobile / WhatsApp number.'); return; }
    const course = cleanName(profileForm.course).slice(0, 80);
    const university = cleanName(profileForm.university).slice(0, 120);
    setSavingProfile(true);
    let { data, error } = await supabase.from('profiles')
      .update({ full_name: fullName, phone, course: course || null, university: university || null })
      .eq('id', user.id)
      .select('id, email, role, suspended, created_at, full_name, phone, course, university, avatar_url').single();
    if (error) {
      // Migration 0006 pending: save name/phone to DB, extra fields locally.
      const retry = await supabase.from('profiles').update({ full_name: fullName, phone }).eq('id', user.id)
        .select('id, email, role, suspended, created_at, full_name, phone').single();
      if (!retry.error) {
        localStorage.setItem('sh_profile_extra_' + user.id, JSON.stringify({ course, university, avatarUrl: profile?.avatar_url || '' }));
        data = { ...retry.data, course, university, avatar_url: profile?.avatar_url || '' }; error = null;
        setProfileExtraNeedsMigration(true);
      } else error = retry.error;
    }
    setSavingProfile(false);
    if (error) { setMsg(friendlyError(error, 'Could not save your profile.', isAdmin)); return; }
    setProfile(prev => ({ ...(prev || {}), ...data }));
    setProfileForm({ fullName: data.full_name || '', phone: data.phone || '', course: data.course || '', university: data.university || '', avatarUrl: data.avatar_url || '' });
    setPayForm(prev => ({ ...prev, payerName: data.full_name || prev.payerName, payerPhone: data.phone || prev.payerPhone }));
    setMsg('✅ Profile saved.');
  }
  async function chooseAvatar(file) {
    if (!file) return;
    setAvatarBusy('preparing');
    try {
      const prepared = await prepareAvatarFile(file);
      setAvatarDraft(prepared);
      setMsg('Photo preview ready. Tap Save Photo to save it.');
    } catch (error) { setMsg(error.message || 'Could not prepare this photo.'); }
    finally { setAvatarBusy(''); if (avatarInputRef.current) avatarInputRef.current.value = ''; }
  }
  async function uploadAvatar() {
    if (!supabase || !user || !avatarDraft?.blob) return;
    setAvatarBusy('uploading');
    const oldPath = avatarStoragePath(profile?.avatar_url);
    const path = `${user.id}/${randomStorageName('webp')}`;
    try {
      const { error: uploadError } = await supabase.storage.from('avatars').upload(path, avatarDraft.blob, { contentType: 'image/webp', cacheControl: '3600', upsert: false });
      if (uploadError) throw uploadError;
      // Private bucket: store only the storage path. Rendering creates a
      // short-lived signed URL; there is no public avatar link.
      const avatarUrl = path;
      const { data, error } = await supabase.from('profiles').update({ avatar_url: avatarUrl }).eq('id', user.id)
        .select('id, email, role, suspended, created_at, full_name, phone, course, university, avatar_url').single();
      if (error) { await supabase.storage.from('avatars').remove([path]); throw error; }
      setProfile(prev => ({ ...(prev || {}), ...data }));
      setProfileForm(prev => ({ ...prev, avatarUrl }));
      setAvatarDraft(null);
      if (oldPath && oldPath.startsWith(`${user.id}/`) && oldPath !== path) await supabase.storage.from('avatars').remove([oldPath]);
      setMsg('✅ Profile photo updated.');
    } catch (error) {
      const raw = String(error?.message || error || '').toLowerCase();
      setMsg(raw.includes('bucket not found') || raw.includes('avatars')
        ? (isAdmin ? 'Profile photo storage is not ready. Run migration 0021_profile_photo.sql first.' : 'Profile photo upload is not available yet. Please try again later.')
        : friendlyError(error, 'Could not upload your profile photo.', isAdmin));
    } finally { setAvatarBusy(''); }
  }
  async function removeAvatar() {
    if (!supabase || !user || !profile?.avatar_url) return;
    if (!window.confirm('Remove your profile photo?')) return;
    setAvatarBusy('removing');
    const oldPath = avatarStoragePath(profile.avatar_url);
    try {
      const { data, error } = await supabase.from('profiles').update({ avatar_url: null }).eq('id', user.id)
        .select('id, email, role, suspended, created_at, full_name, phone, course, university, avatar_url').single();
      if (error) throw error;
      setProfile(prev => ({ ...(prev || {}), ...data, avatar_url: '' }));
      setProfileForm(prev => ({ ...prev, avatarUrl: '' }));
      setAvatarDraft(null);
      if (oldPath && oldPath.startsWith(`${user.id}/`)) await supabase.storage.from('avatars').remove([oldPath]);
      setMsg('✅ Profile photo removed.');
    } catch (error) { setMsg(friendlyError(error, 'Could not remove your profile photo.', isAdmin)); }
    finally { setAvatarBusy(''); }
  }
  async function changePassword(e) {
    e.preventDefault();
    if (!supabase || !user) { navigate('login'); return; }
    if (passwordForm.next.length < 6) { setMsg('New password must be at least 6 characters.'); return; }
    if (passwordForm.next !== passwordForm.confirm) { setMsg('New password and confirm password do not match.'); return; }
    setChangingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: passwordForm.next });
    setChangingPassword(false);
    if (error) { setMsg(friendlyError(error, 'Could not change password.', isAdmin)); return; }
    setPasswordForm({ next: '', confirm: '' }); setShowPasswordForm(false);
    setMsg('✅ Password changed successfully.');
  }
  async function loadAdminDashboard() {
    if (!supabase || !isAdmin || !canAccess) return;
    setAdminLoading(true);
    const errors = [];
    const take = (label, result, setter) => {
      if (result.error) errors.push(`${label}: ${result.error.message}`);
      else setter(result.data || []);
      return result;
    };
    // Admin catalogue data comes through the DB 0022 admin RPCs (they may
    // include admin-only fields such as file_path / drive_file_id that
    // students must never receive). Accept a bare array or a wrapped rows
    // payload so the UI is stable across RPC return shapes.
    const takeRpc = (label, result, keys, setter) => {
      if (result.error) { errors.push(`${label}: ${result.error.message}`); return []; }
      const rows = normalizeRpcRows(result.data, keys);
      if (!rows) { errors.push(`${label}: unexpected response`); return []; }
      setter(rows);
      return rows;
    };
    try {
      const [
        paymentsRes, ordersRes, productsRes, bundlesRes, bundleProductsRes,
        couponsRes, resourcesRes, messagesRes, syncRes, statsRes,
      ] = await Promise.all([
        supabase.rpc('admin_list_manual_payments', { p_status: null, p_limit: 200, p_offset: 0 }),
        isOwner
          ? supabase.from('orders').select('id,user_id,email,amount_paise,coupon,status,created_at,paid_at, order_items(item_id,item_kind,price), manual_payments(utr,status,amount,payer_name,payer_phone,created_at)').order('created_at', { ascending: false }).limit(500)
          : Promise.resolve({ data: [], error: null }),
        supabase.rpc('admin_list_products'),
        supabase.from('bundles').select(BUNDLE_SAFE_COLUMNS).order('semester').order('title'),
        supabase.from('bundle_products').select('bundle_id,product_id'),
        supabase.rpc('admin_list_coupons'),
        supabase.rpc('admin_list_resources'),
        // Support messages are owner-only: co-admins never fetch them.
        isOwner
          ? supabase.from('messages').select('id,name,email,body,is_read,replied_at,created_at,updated_at').order('created_at', { ascending: false }).limit(200)
          : Promise.resolve({ data: [], error: null }),
        supabase.from('sync_runs').select('id,source,found,added,updated,skipped,error,started_at,finished_at').order('started_at', { ascending: false }).limit(20),
        supabase.rpc('admin_dashboard_stats'),
      ]);
      takeRpc('Payments', paymentsRes, ['payments'], rows => setAdminPayments(rows.map(r => ({
        ...r, order_id: r.order_id || r.orderId, user_id: r.user_id || r.userId,
        payer_name: r.payer_name || r.payerName, payer_phone: r.payer_phone || r.payerPhone,
        screenshot_path: r.screenshot_path || r.screenshotPath, reviewed_at: r.reviewed_at || r.reviewedAt,
        created_at: r.created_at || r.createdAt,
        orders: { email: r.studentEmail || r.orders?.email || '', coupon: r.coupon || r.orders?.coupon || null, status: r.orderStatus || r.orders?.status,
          order_items: (r.items || r.orders?.order_items || []).map(i => ({ item_id: i.item_id || i.id, item_kind: i.item_kind || i.kind, price: i.price, title_snapshot: i.title })) },
      }))));
      take('Orders', ordersRes, rows => setAdminOrders(isOwner ? rows : rows.map(r => ({ ...r, email: maskEmail(r.email) }))));
      takeRpc('Products', productsRes, ['products'], rows => {
        setAdminProducts(rows);
        const published = rows.filter(p => p.published);
        // Student catalogue state never carries the private file_path.
        if (published.length) setProducts(published.map(({ file_path, ...p }) => ({ ...p, emoji: p.emoji || '📚', gradient: p.gradient || 'from-pink-400 via-violet-500 to-blue-500' })));
      });
      take('Bundles', bundlesRes, rows => {
        setAdminBundles(rows);
        const published = rows.filter(b => b.published);
        if (published.length) setBundles(published.map(b => ({ ...b, emoji: b.emoji || '🎒', gradient: b.gradient || 'from-pink-400 via-violet-500 to-blue-500' })));
      });
      take('Bundle products', bundleProductsRes, setAdminBundleProducts);
      takeRpc('Coupons', couponsRes, ['coupons'], rows => {
        setAdminCoupons(rows);
        const active = rows.filter(c => c.active);
        if (active.length) setCoupons(active);
      });
      const adminResourceRows = takeRpc('Resources', resourcesRes, ['resources'], setAdminResources);
      take('Messages', messagesRes, setAdminMessages);
      take('Drive sync runs', syncRes, setAdminSyncRuns);
      loadAdminNotifications();
      if (statsRes.error) {
        setAdminStats(null);
        if (/admin_dashboard_stats|function|schema cache/i.test(statsRes.error.message || '')) setAdminNeedsMigration(true);
        else errors.push(`Stats: ${statsRes.error.message}`);
      } else {
        setAdminStats(statsRes.data || null);
        setAdminNeedsMigration(false);
        if (statsRes.data?.resourcesBySection) setAdminResourceCounts(statsRes.data.resourcesBySection);
      }

      // Students: explicit profile columns, with graceful fallback if an
      // older database has not run 0005/0006 yet.
      let studentsRes = await supabase.from('profiles')
        .select('id,email,role,suspended,created_at,full_name,phone,course,university,avatar_url,last_seen_at')
        .order('created_at', { ascending: false }).limit(1000);
      if (studentsRes.error) {
        // Pre-0035 database: no last_seen_at column yet.
        studentsRes = await supabase.from('profiles')
          .select('id,email,role,suspended,created_at,full_name,phone,course,university,avatar_url')
          .order('created_at', { ascending: false }).limit(1000);
      }
      if (studentsRes.error) {
        studentsRes = await supabase.from('profiles')
          .select('id,email,role,suspended,created_at,full_name,phone')
          .order('created_at', { ascending: false }).limit(1000);
      }
      if (studentsRes.error) {
        studentsRes = await supabase.from('profiles')
          .select('id,email,role,suspended,created_at')
          .order('created_at', { ascending: false }).limit(1000);
      }
      const studentRows = studentsRes.data || [];
      // Owner decision 2026-12-27: co-admins see students like the admin
      // (full email/phone in the student list).
      take('Students', studentsRes, () => setAdminStudents(studentRows));
      if (isOwner) {
        const coAdminsRes = await supabase.rpc('list_co_admins');
        if (coAdminsRes.error) {
          setCoAdminNeedsMigration(/list_co_admins|function|schema cache/i.test(coAdminsRes.error.message || ''));
          setCoAdmins(studentRows.filter(x => x.role === 'co_admin'));
          if (!/list_co_admins|function|schema cache/i.test(coAdminsRes.error.message || '')) {
            errors.push(`Co-admins: ${coAdminsRes.error.message}`);
          }
        } else {
          setCoAdminNeedsMigration(false);
          setCoAdmins(coAdminsRes.data || []);
        }
      } else {
        setCoAdmins([]);
        setCoAdminNeedsMigration(false);
      }

      // Resource counts by section from the admin RPC rows (published
      // only, matching what students see). No direct resources-table
      // reads for admin data.
      if (!statsRes.data?.resourcesBySection && (adminResourceRows.length || !resourcesRes.error)) {
        const counts = Object.fromEntries(resourceSections.map(sec => [
          sec.key,
          adminResourceRows.filter(r => r.section === sec.key && r.published !== false).length,
        ]));
        setAdminResourceCounts(counts);
        setResCounts(prev => ({ ...prev, ...counts }));
      }

      if (errors.length) setMsg(`Some admin data could not load. Admin detail: ${errors.join(' · ')}`);
    } finally { setAdminLoading(false); }
  }
  const loadAdminPayments = loadAdminDashboard;
  useEffect(() => { if (canAccess && ['home','browse','cart','account','downloads'].includes(page)) loadAccountData(); }, [page, canAccess, user?.id]);
  // Entitlements must be known on Home/Browse/Search too, not only after
  // visiting Account/Downloads, so buyer cards unlock and non-buyer cards lock.
  useEffect(() => {
    if (!supabase || !canAccess || !user?.id || purchasesLoadedFor === user.id) return;
    let cancelled = false;
    supabase.from('purchases').select('product_id, created_at, products(id,title,emoji,type,board,semester,price,published,file_ready)').eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (cancelled || error) return;
        setMyPurchases(data || []);
        setPurchasesLoadedFor(user.id);
      }).catch(() => {});
    return () => { cancelled = true; };
  }, [canAccess, user?.id, purchasesLoadedFor]);
  const purchasedProductIds = new Set(myPurchases.map(pr => pr.product_id));
  const purchasesReady = isAdmin || purchasesLoadedFor === user?.id;
  const canViewPaidProduct = (item) => isAdmin || Number(item?.price || 0) <= 0 || purchasedProductIds.has(item?.id);
  const bundleAccess = (bundle) => {
    const ids = bundleProducts.filter(x => x.bundle_id === bundle.id).map(x => x.product_id);
    const owned = ids.filter(id => purchasedProductIds.has(id)).length;
    return { total: ids.length, owned, unlocked: isAdmin || (ids.length > 0 && owned === ids.length) };
  };
  const pendingItemIds = new Set(myOrders.filter(o => { const mp = Array.isArray(o.manual_payments) ? o.manual_payments[0] : o.manual_payments; return o.status === 'pending_approval' || mp?.status === 'pending'; }).flatMap(o => (o.order_items || []).map(i => i.item_id)));
  const productFileReady = (item) => item?.file_ready === true;
  const bundleFileReady = (bundle) => { const ids = bundleProducts.filter(x => x.bundle_id === bundle.id).map(x => x.product_id); return ids.length > 0 && ids.every(id => { const prod = products.find(x => x.id === id); return prod?.published !== false && productFileReady(prod); }); };
  const itemFileReady = (item) => bundles.some(b => b.id === item?.id) ? bundleFileReady(item) : productFileReady(item);
  const bundleContents = (bundle) => bundleProducts.filter(x => x.bundle_id === bundle.id).map(x => products.find(p => p.id === x.product_id)).filter(Boolean);
  const bundleValue = (bundle) => bundleContents(bundle).reduce((sum, p) => sum + Number(p.price || 0), 0);
  useEffect(() => {
    if (!user) return undefined;
    const t = setTimeout(() => { import('./components/PdfCanvasViewer.jsx').catch(() => {}); }, 1500);
    return () => clearTimeout(t);
  }, [user?.id]);
  useEffect(() => {
    if (!user || !supabase) return undefined;
    const keepSessionFresh = async () => {
      if (document.visibilityState !== 'visible') return;
      const { data } = await supabase.auth.getSession();
      const exp = data.session?.expires_at;
      if (!exp || exp * 1000 < Date.now() + 5 * 60000) {
        await supabase.auth.refreshSession().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', keepSessionFresh);
    window.addEventListener('focus', keepSessionFresh);
    window.addEventListener('online', keepSessionFresh);
    return () => {
      document.removeEventListener('visibilitychange', keepSessionFresh);
      window.removeEventListener('focus', keepSessionFresh);
      window.removeEventListener('online', keepSessionFresh);
    };
  }, [user?.id]);
  useEffect(() => { if (user) { setProfileCheckedId(null); loadProfile(); } else { setProfile(null); setProfileCheckedId(null); setMyOrders([]); setMyPurchases([]); } }, [user?.id, profileReloadKey]);
  useEffect(() => { if (page === 'admin' && isAdmin && canAccess) loadAdminDashboard(); }, [page, canAccess, user?.id, profile?.role, profile?.suspended]);
  useEffect(() => { if (page === 'admin' && adminTab === 'notifications' && isAdmin && canAccess) loadAdminNotifications(); }, [page, adminTab, canAccess, user?.id, profile?.role, profile?.suspended]);

  async function loadAdminAuditLog() {
    if (!supabase || !isOwner) return;
    setAdminAuditLoading(true);
    setAdminAuditError('');
    try {
      const { data, error } = await supabase.rpc('admin_audit_log_recent', { p_limit: 100 });
      if (error) throw error;
      const rows = normalizeRpcRows(data, ['audit_log', 'entries', 'items']);
      if (!rows) throw new Error('Unexpected audit log response.');
      setAdminAuditLog(rows.map(normalizeAuditEntry));
    } catch (error) {
      setAdminAuditLog([]);
      setAdminAuditError(/admin_audit_log_recent|function|schema cache|unexpected audit/i.test(error?.message || '')
        ? 'Audit log is not active yet. Owner: run supabase/migrations/0027_audit_log_cart_alignment.sql in Supabase, then refresh this tab.'
        : `Audit log could not load. Please refresh and try again. (Admin detail: ${error?.message || 'unknown error'})`);
    } finally {
      setAdminAuditLoading(false);
    }
  }
  useEffect(() => { if (page === 'admin' && adminTab === 'security' && isOwner && canAccess) loadAdminAuditLog(); }, [page, adminTab, isOwner, canAccess, user?.id]);
  useEffect(() => { if (!isOwner && (adminTab === 'team' || adminTab === 'messages')) setAdminTab('overview'); }, [isOwner, adminTab]);
  useEffect(() => { if (user && !passwordRecovery && ['login', 'signup', 'forgot'].includes(page)) setPage('home'); }, [user?.id, page, passwordRecovery]);

  const paidProducts = products.filter(p => p.published !== false && Number(p.price) > 0);
  const paidBundles = bundles.filter(b => b.published !== false && Number(b.price) > 0);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const semInSearch = q.match(/\b(?:sem(?:ester)?)\s*[- ]?([1-8])\b/);
    const yearInSearch = q.match(/\b(20(?:1[5-9]|2[0-6]))\b/);
    let list = paidProducts.filter(p =>
      (board === 'All' || p.board === board) &&
      (type === 'All' || p.type === type) &&
      (sem === 'All' || String(p.semester) === sem) &&
      (!semInSearch || String(p.semester) === semInSearch[1]) &&
      (!yearInSearch || String(p.academic_year || p.created_at || '').includes(yearInSearch[1]) || !p.created_at) &&
      (`${p.title} ${p.board} sem ${p.semester} semester ${p.semester} ${p.type} ${p.department || ''}`.toLowerCase().includes(q.replace(/\b(?:sem(?:ester)?)\s*[- ]?[1-8]\b/g, '').replace(/\b20(?:1[5-9]|2[0-6])\b/g, '').trim() || q)));
    if (sort === 'price-low') list = [...list].sort((a, b) => a.price - b.price);
    if (sort === 'price-high') list = [...list].sort((a, b) => b.price - a.price);
    if (sort === 'popular') list = [...list].sort((a, b) => Number(b.featured || 0) - Number(a.featured || 0) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
    return list;
  }, [products, board, type, sem, query, sort]);

  const catalogueLoaded = !!user?.id && catalogueLoadedFor === user.id;
  const cartItems = [...new Set(cart)].map(id => [...products, ...bundles].find(p => p.id === id)).filter(Boolean);
  // Stale cleanup only after THIS account's catalogue has loaded without
  // error AND the local+DB cart merge finished — never against an empty
  // or previous account's catalogue.
  const staleCartIds = (catalogueLoaded && !catalogueError && cartOwnerRef.current === user?.id && cartDbReadyFor === user?.id)
    ? [...new Set(cart)].filter(id => ![...products, ...bundles].some(p => p.id === id)) : [];
  const localSubtotal = cartItems.reduce((sum, p) => sum + Number(p.price || 0), 0);
  const quoteForCart = cartQuote && cartQuote.cartKey === [...new Set(cart)].sort().join('|') && cartQuote.couponCode === appliedCouponCode ? cartQuote : null;
  const subtotal = Number(quoteForCart?.subtotal ?? localSubtotal);
  const discount = Number(quoteForCart?.discount ?? 0);
  const total = Number(quoteForCart?.total ?? localSubtotal);
  const quoteReady = !!quoteForCart && quoteForCart.valid !== false && !(quoteForCart.errors || []).length;
  async function refreshCartQuote(code = appliedCouponCode) {
    if (!supabase || !canAccess || !cart.length) { setCartQuote(null); return null; }
    setQuoteBusy(true);
    try {
      const { data, error } = await supabase.rpc('quote_cart', { p_item_ids: [...new Set(cart)], p_coupon: code || null });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      const normalized = {
        cartKey: [...new Set(cart)].sort().join('|'), couponCode: code || '',
        subtotal: Number(row?.subtotal ?? row?.subtotal_amount ?? localSubtotal),
        discount: Number(row?.discount ?? row?.discount_amount ?? 0),
        total: Number(row?.total ?? row?.total_amount ?? row?.amount ?? localSubtotal),
        valid: row?.purchasable !== false && row?.valid !== false && row?.ok !== false,
        couponValid: row?.coupon?.valid ?? row?.coupon_valid ?? row?.couponValid ?? (!code || Number(row?.discount || 0) > 0),
        errors: [...(row?.blockers || []).map(b => typeof b === 'string' ? b : b.message || b.reason || b.code || 'This item cannot be purchased yet.'), ...(row?.errors || row?.problems || (row?.error ? [row.error] : []))],
        items: row?.items || [],
      };
      setCartQuote(normalized);
      return normalized;
    } catch (error) {
      const normalized = { cartKey: [...new Set(cart)].sort().join('|'), couponCode: code || '', subtotal: localSubtotal, discount: 0, total: localSubtotal, valid: false, couponValid: false, errors: ['Price could not be verified with the server. Please refresh before paying.'] };
      setCartQuote(normalized); return normalized;
    } finally { setQuoteBusy(false); }
  }
  useEffect(() => { if (page === 'cart' && canAccess && cart.length) refreshCartQuote(appliedCouponCode); }, [page, canAccess, cart.join('|'), appliedCouponCode]);
  useEffect(() => { if (staleCartIds.length) updateCart(cart.filter(id => !staleCartIds.includes(id))); }, [staleCartIds.join('|')]);
  const updateCart = (next) => {
    const ids = [...new Set(typeof next === 'function' ? next(cartRef.current) : next)];
    cartRef.current = ids;
    if (user?.id && cartOwnerRef.current === user.id) {
      writeScopedCart(user.id, ids);
      // Write through to cart_items once hydration/merge finished; before
      // that the merge step syncs the final merged cart itself.
      if (cartDbReadyRef.current === user.id) syncCartToDb(user.id, ids);
    }
    setCart(ids);
  };
  const addToCart = (id) => {
    const item = [...products, ...bundles].find(p => p.id === id);
    if (!catalogueLoaded || catalogueError) { setMsg('Catalogue is still loading. Please wait and try again.'); return; }
    if (!item) { setMsg('This item is not available.'); return; }
    if (purchasedProductIds.has(id) || (bundles.some(b => b.id === id) && bundleAccess(item).unlocked)) { setMsg('✅ Already owned — open it from My Downloads.'); return; }
    if (pendingItemIds.has(id)) { setMsg('⏳ Payment already pending admin approval for this item.'); return; }
    if (!itemFileReady(item)) { setMsg('🔒 This premium note is not ready to buy yet. Please check back after admin uploads the file.'); return; }
    const bundleIds = bundles.some(b => b.id === id) ? bundleProducts.filter(x => x.bundle_id === id).map(x => x.product_id) : [];
    if (bundleIds.some(pid => cart.includes(pid) || purchasedProductIds.has(pid) || pendingItemIds.has(pid))) { setMsg('This bundle overlaps an item already owned, pending, or in your cart.'); return; }
    if (cart.some(cid => bundleProducts.some(x => x.bundle_id === cid && x.product_id === id))) { setMsg('This note is already included in a bundle in your cart.'); return; }
    if (cart.includes(id)) { setMsg('Already in your cart'); return; }
    updateCart([...cart, id]); setCartQuote(null); setMsg('Added to cart');
  };


  // ---------- DBATU Quiz / MCQ ----------
  const activityDayKeys = [...new Set([
    ...loginDays,
    ...(rewardsSummary?.activity_dates || []),
    ...quizAttempts.map(a => String(a.quiz_date || a.created_at || '').slice(0, 10)),
  ].filter(Boolean))];
  const myStreak = streakStats(activityDayKeys);
  const myQuizStreak = myStreak.current;
  async function loadQuiz() {
    if (!user) return;
    if (!supabase) return;
    // DBATU questions are never read directly by students: DbatuQuiz uses
    // start/submit RPCs so correct answers and explanations stay server-side
    // until submission. This loader only refreshes attempts + leaderboard.
    const [{ data: attempts, error: attemptError }, { data: board }] = await Promise.all([
      supabase.from('quiz_attempts').select('id,mode,subject,quiz_date,total,score,time_taken_seconds,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100),
      supabase.rpc('quiz_leaderboard', { p_limit: 20 }),
    ]);
    if (attempts) {
      setQuizAttempts(attempts);
      localStorage.setItem('sh_quiz_attempts', JSON.stringify(attempts));
    }
    setQuizNeedsMigration(!!attemptError);
    if (Array.isArray(board)) setQuizLeaderboard(board);
  }
  useEffect(() => { if (canAccess && ['quiz','home','account','rewards'].includes(page)) loadQuiz(); }, [page, canAccess, user?.id]);

  // ---------- Student Doubts ----------
  const saveLocalDoubts = (rows) => { setDoubts(rows); localStorage.setItem('sh_doubts_local', JSON.stringify(rows)); };
  async function loadDoubts() {
    if (!canAccess || !supabase) return;
    let data; let error;
    if (isAdmin) {
      const rpc = await supabase.rpc('admin_list_doubts', { p_limit: 500 });
      if (!rpc.error) { data = Array.isArray(rpc.data) ? rpc.data : rpc.data?.doubts; }
      else {
        const direct = await supabase.from('doubts').select(DOUBT_ADMIN_COLUMNS)
          .order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(500);
        data = direct.data; error = direct.error;
      }
    } else {
      const direct = await supabase.from('doubts').select(DOUBT_SAFE_COLUMNS)
        .eq('hidden', false)
        .order('pinned', { ascending: false }).order('created_at', { ascending: false }).limit(200);
      data = direct.data; error = direct.error;
    }
    if (error) { setDoubtsNeedsMigration(true); if (isAdmin) setMsg(friendlyError(error, 'Could not load doubts.', true)); return; }
    setDoubtsNeedsMigration(false);
    const rows = data || [];
    const authorIds = [...new Set(rows.flatMap(d => [d.user_id || d.userId, ...(d.doubt_answers || d.answers || []).map(a => a.user_id || a.userId)]).filter(Boolean))];
    let avatarById = {};
    if (authorIds.length) {
      const { data: publicAvatars } = await supabase.rpc('get_public_avatars', { p_user_ids: authorIds });
      avatarById = Object.fromEntries((publicAvatars || []).map(row => [row.id, row.avatar_url || '']));
    }
    if (profile?.avatar_url) avatarById[user.id] = profile.avatar_url;
    const mapped = rows.map(d => ({
      ...d,
      user_id: d.user_id || d.userId,
      author_name: d.author_name || d.authorName,
      reports_count: d.reports_count ?? d.reportsCount ?? 0,
      created_at: d.created_at || d.createdAt,
      author_avatar_url: avatarById[d.user_id || d.userId] || '',
      answers: (d.doubt_answers || d.answers || []).filter(a => !a.hidden || isAdmin || (a.user_id || a.userId) === user.id)
        .map(a => ({ ...a, user_id: a.user_id || a.userId, author_name: a.author_name || a.authorName, is_admin_answer: a.is_admin_answer ?? a.isAdminAnswer, created_at: a.created_at || a.createdAt, author_avatar_url: avatarById[a.user_id || a.userId] || '' })),
    }));
    setDoubts(mapped.filter(d => !d.hidden || d.user_id === user.id));
    if (isAdmin) setAdminDoubts(mapped);
  }
  useEffect(() => { if (canAccess && (page === 'doubts' || (page === 'admin' && adminTab === 'doubts'))) loadDoubts(); }, [page, adminTab, canAccess, user?.id, profile?.role]);
  async function askDoubt(e) {
    e.preventDefault();
    if (!user) { navigate('login'); return; }
    if (doubtForm.title.trim().length < 5 || doubtForm.body.trim().length < 5) { setMsg('Please write a clear doubt title and details (at least 5 characters).'); return; }
    const row = {
      user_id: user.id, author_name: profile?.full_name || displayName,
      title: doubtForm.title.trim(), body: doubtForm.body.trim(), subject: doubtForm.subject,
      board: doubtForm.board, semester: Number(doubtForm.semester) || null,
    };
    if (!supabase) { setMsg('Doubts are temporarily unavailable. Your draft is kept here.'); return; }
    const { error } = await supabase.from('doubts').insert(row);
    if (error) { setMsg(friendlyError(error, 'Could not post doubt. Your draft is kept here.', isAdmin)); return; }
    setDoubtForm({ title: '', body: '', subject: 'DSA', board: 'Both', semester: 3 }); setMsg('✅ Doubt posted. Students/admin can answer now.'); loadDoubts();
  }
  async function answerDoubt(doubt) {
    const body = (answerDrafts[doubt.id] || '').trim();
    if (body.length < 2) { setMsg('Please write an answer first.'); return; }
    const row = { doubt_id: doubt.id, user_id: user.id, author_name: profile?.full_name || displayName, body, is_admin_answer: !!isAdmin };
    if (!supabase) { setMsg('Answers are temporarily unavailable. Your draft is kept here.'); return; }
    const { error } = await supabase.from('doubt_answers').insert(row);
    if (error) { setMsg(friendlyError(error, 'Could not post answer. Your draft is kept here.', isAdmin)); return; }
    setAnswerDrafts(prev => ({ ...prev, [doubt.id]: '' })); setMsg('✅ Answer posted.'); await loadDoubts();
  }
  async function updateDoubt(doubt, patch, label) {
    if (supabase) {
      const { error } = await supabase.from('doubts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', doubt.id);
      if (error) { setMsg(friendlyError(error, `Could not ${label} doubt.`, isAdmin)); return; }
      setDoubts(prev => prev.map(d => d.id === doubt.id ? { ...d, ...patch } : d));
      await loadDoubts();
    } else { setMsg('Doubts are temporarily unavailable.'); return; }
    setMsg(`✅ Doubt ${label}.`);
  }
  async function deleteDoubt(doubt) {
    if (!window.confirm('Delete this doubt and its answers?')) return;
    if (supabase) {
      const { error } = await supabase.from('doubts').delete().eq('id', doubt.id);
      if (error) { setMsg(friendlyError(error, 'Could not delete doubt.', isAdmin)); return; }
      setDoubts(prev => prev.filter(d => d.id !== doubt.id));
      await loadDoubts();
    } else { setMsg('Doubts are temporarily unavailable.'); return; }
    setMsg('Doubt deleted.');
  }
  async function reportDoubt(doubt) {
    if (supabase) {
      const { error } = await supabase.rpc('report_doubt', { p_doubt_id: doubt.id, p_reason: 'Reported from StudyHub' });
      if (error) { setMsg(friendlyError(error, 'Could not report this doubt.', isAdmin)); return; }
      setMsg('🚩 Reported. Admin will review it.'); loadDoubts(); return;
    }
    setMsg('Reporting is temporarily unavailable.');
  }
  const filteredAdminDoubts = adminDoubts;
  const filteredDoubts = doubts.filter(d => {
    if (d.hidden && !isAdmin && d.user_id !== user?.id) return false;
    const q = doubtSearch.trim().toLowerCase();
    return (doubtSubject === 'All' || d.subject === doubtSubject)
      && (doubtBoard === 'All' || d.board === doubtBoard || d.board === 'Both')
      && (doubtSem === 'All' || String(d.semester) === doubtSem)
      && (doubtStatus === 'All' || d.status === doubtStatus)
      && (!q || `${d.title} ${d.body} ${d.subject} ${d.author_name || ''}`.toLowerCase().includes(q));
  });


  // ---------- Smart Search Suggestions (2) ----------
  const rememberRecentSearch = (term) => setRecentSearches(prev => rememberSearch(term, prev));
  useEffect(() => {
    const term = query.trim().replace(/[,()]/g, ' ');
    if (!supabase || !canAccess || term.length < 2) { setRemoteSuggestions([]); setSuggestionsLoading(false); return; }
    let cancelled = false;
    setSuggestionsLoading(true);
    const t = setTimeout(async () => {
      const like = `%${term.split(/\s+/)[0]}%`;
      const { data, error } = await supabase.from('resources')
        .select('id,title,subject,section,board,semester,academic_year')
        .eq('published', true)
        .or(`title.ilike.${like},subject.ilike.${like}`)
        .limit(6);
      if (cancelled) return;
      setSuggestionsLoading(false);
      setRemoteSuggestions(error ? [] : (data || []));
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query, canAccess, user?.id]);

  function searchSuggestions() {
    const term = query.trim().toLowerCase();
    if (!term) {
      return [
        ...recentSearches.map(label => ({ key: `recent-${label}`, icon: '🕘', label, hint: 'Recent search', term: label, action: 'search' })),
        ...POPULAR_SEARCHES.filter(x => !recentSearches.some(r => r.toLowerCase() === x.toLowerCase()))
          .slice(0, 6).map(label => ({ key: `popular-${label}`, icon: '🔥', label, hint: 'Trending on StudyHub', term: label, action: 'search' })),
      ].slice(0, 9);
    }
    const matches = (value) => String(value || '').toLowerCase().includes(term)
      || term.split(/\s+/).every(word => String(value || '').toLowerCase().includes(word));
    const seen = new Set();
    const push = (list, item) => {
      const key = item.label.toLowerCase();
      if (!seen.has(key)) { seen.add(key); list.push(item); }
    };
    const out = [];
    quizSubjectsFor('All', 'All').filter(matches).slice(0, 4)
      .forEach(label => push(out, { key: `subject-${label}`, icon: '📚', label, hint: 'Subject · PYQs & notes', term: label, action: 'pyq' }));
    products.filter(p => matches(`${p.title} ${p.type} ${p.board} sem ${p.semester}`)).slice(0, 3)
      .forEach(p => push(out, { key: `product-${p.id}`, icon: p.emoji || '👑', label: cleanDisplayTitle(p.title), hint: `Premium ${canViewPaidProduct(p) ? '· Unlocked' : '🔒 Locked'} · ${p.board} · Sem ${p.semester} · ${inr(p.price)}`, term: cleanDisplayTitle(p.title), action: 'browse' }));
    bundles.filter(b => matches(`${b.title} sem ${b.semester}`)).slice(0, 2)
      .forEach(b => push(out, { key: `bundle-${b.id}`, icon: '🎒', label: cleanDisplayTitle(b.title), hint: `Bundle · Sem ${b.semester} · ${inr(b.price)}`, term: cleanDisplayTitle(b.title), action: 'browse' }));
    [...remoteSuggestions, ...resources].filter(r => matches(`${r.title} ${r.subject || ''}`)).slice(0, 4)
      .forEach(r => push(out, {
        key: `resource-${r.id}`, icon: r.section === 'notes' ? '📚' : r.section === 'micro' ? '💻' : '📝',
        label: cleanDisplayTitle(r.title),
        hint: [r.section === 'notes' ? 'Notes' : r.section === 'micro' ? 'Micro Project' : 'PYQ', r.board, r.semester ? `Sem ${r.semester}` : '', r.academic_year].filter(Boolean).join(' · '),
        term: cleanDisplayTitle(r.title), action: r.section || 'pyq',
      }));
    POPULAR_SEARCHES.filter(matches).slice(0, 3)
      .forEach(label => push(out, { key: `popular-${label}`, icon: '🔥', label, hint: 'Trending search', term: label, action: 'search' }));
    return out.slice(0, 9);
  }

  function chooseSuggestion(item, context) {
    rememberRecentSearch(item.term);
    setQuery(item.term);
    setSearchFocus('');
    if (item.action === 'browse') navigate('browse');
    else if (['pyq', 'notes', 'micro'].includes(item.action)) goLibrary(item.action);
    else if (context === 'home') goLibrary(section);
  }

  // Rendered as a function (not a nested component) so the input keeps
  // focus while typing instead of remounting on every keystroke.
  const renderSmartSearch = ({ context, label, placeholder, className = '', inputClassName = '' }) => {
    const open = searchFocus === context;
    const suggestions = open ? searchSuggestions() : [];
    return (
      <div className={`relative min-w-0 ${className}`}>
        <span aria-hidden="true" className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 z-10">🔍</span>
        <input aria-label={label} role="combobox" aria-expanded={open} aria-controls={`smart-search-${context}`}
          value={query} autoComplete="off"
          onFocus={() => setSearchFocus(context)}
          onBlur={(e) => { if (!e.currentTarget.parentElement.contains(e.relatedTarget)) setTimeout(() => setSearchFocus(prev => prev === context ? '' : prev), 180); }}
          onChange={e => { setQuery(e.target.value); setSearchFocus(context); }}
          onKeyDown={e => {
            if (e.key === 'Enter') { rememberRecentSearch(query); setSearchFocus(''); if (context === 'home') goLibrary(section); }
            if (e.key === 'Escape') setSearchFocus('');
          }}
          placeholder={placeholder}
          className={`w-full bg-white border border-violet-100 rounded-full pl-12 pr-5 py-4 shadow-sm outline-none focus:ring-4 focus:ring-violet-100 ${inputClassName}`} />
        {open && (
          <div id={`smart-search-${context}`} role="listbox" aria-label="Search suggestions"
            className="smart-search-pop absolute left-0 right-0 top-[calc(100%+0.5rem)] z-30 bg-white rounded-3xl shadow-2xl border border-violet-100 p-2 max-h-[min(24rem,70dvh)] overflow-y-auto">
            <div className="flex items-center gap-2 px-3 pt-2 pb-1">
              <b className="text-sm text-violet-950">{query.trim() ? '✨ Smart suggestions' : '🕘 Recent & trending'}</b>
              {suggestionsLoading && <span className="text-xs font-bold text-slate-400">Searching…</span>}
              {!query.trim() && recentSearches.length > 0 && (
                <button type="button" onClick={() => setRecentSearches(clearRecentSearches())}
                  className="ml-auto text-xs font-black text-pink-600">Clear recent</button>
              )}
            </div>
            {suggestions.map(item => (
              <button key={item.key} type="button" role="option" aria-selected="false"
                onClick={() => chooseSuggestion(item, context)}
                className="w-full flex items-center gap-3 text-left px-3 py-2.5 rounded-2xl hover:bg-violet-50 active:bg-violet-100 min-w-0">
                <span aria-hidden="true" className="w-10 h-10 shrink-0 rounded-2xl bg-violet-50 flex items-center justify-center text-lg">{item.icon}</span>
                <span className="flex-1 min-w-0">
                  <b className="block truncate text-[15px] text-violet-950">{item.label}</b>
                  <span className="block truncate text-xs font-semibold text-slate-500">{item.hint}</span>
                </span>
                <span aria-hidden="true" className="shrink-0 font-black text-slate-300">›</span>
              </button>
            ))}
            {!suggestions.length && (
              <p className="px-3 py-4 text-sm font-semibold text-slate-500">
                No suggestion yet — press Enter to search “{query.trim()}” in PYQs, notes and projects.
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  // ---------- Referral / Streak Rewards + Share Invite (4, 6, 10) ----------
  const myReferralCode = profile?.referral_code
    || (user ? makeReferralCode(profile?.full_name || user.email, user.id) : '');
  const myInviteLink = inviteLink(window.location.origin, myReferralCode);
  const myInviteMessage = inviteMessage(window.location.origin, myReferralCode);
  const referral = referralProgress(rewardsSummary?.referral_count || 0);
  const quizPoints = Number(rewardsSummary?.quiz_points
    ?? quizAttempts.reduce((sum, a) => sum + Number(a.score || 0), 0));
  const totalRewardPoints = quizPoints + referral.points + myStreak.bonusPoints;

  async function loadRewardsSummary() {
    if (!supabase || !user) return;
    setRewardsLoading(true);
    const { data, error } = await supabase.rpc('my_rewards_summary');
    setRewardsLoading(false);
    if (error) { setRewardsNeedsMigration(true); return; }
    setRewardsNeedsMigration(false);
    if (data) setRewardsSummary(data);
  }
  useEffect(() => {
    if (!canAccess) { if (!user?.id) { setLoginDays([]); setRewardsSummary(null); } return; }
    setLoginDays(recordLoginDay(user.id));
    if (supabase) {
      supabase.rpc('record_daily_activity', { p_kind: 'login' })
        .then(() => loadRewardsSummary()).catch(() => loadRewardsSummary());
    }
  }, [canAccess, user?.id]);
  useEffect(() => {
    if (canAccess && ['rewards', 'account', 'home'].includes(page)) loadRewardsSummary();
  }, [page, canAccess, user?.id]);

  async function copyText(text, successMessage) {
    try { await navigator.clipboard.writeText(text); setMsg(successMessage); }
    catch { setMsg(text); }
  }
  async function shareStudyHub() {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'StudyHub', text: myInviteMessage, url: myInviteLink });
        setMsg('🎉 Thanks for sharing StudyHub!');
        return;
      }
      throw new Error('no-share');
    } catch (error) {
      if (error?.name === 'AbortError') return;
      await copyText(myInviteMessage, '🎁 Invite message copied — paste it anywhere to invite friends.');
    }
  }
  const shareOnWhatsApp = () => window.open(whatsappShareUrl(myInviteMessage), '_blank', 'noopener,noreferrer');
  const shareOnTelegram = () => window.open(telegramShareUrl(myInviteLink, myInviteMessage), '_blank', 'noopener,noreferrer');
  function requestRewardCoupon() {
    const text = encodeURIComponent(
      `StudyHub Referral Reward Request\nName: ${profile?.full_name || displayName}\nReferral code: ${myReferralCode}\nFriends joined: ${referral.friends}\nReward points: ${referral.points}\nPlease verify and send my reward coupon.`);
    window.open(`https://t.me/StudyHubOwner?text=${text}`, '_blank', 'noopener,noreferrer');
    setMsg('Reward request opened in Telegram — send it to admin for verification.');
  }

  // ---------- Important Questions Predictor (5) ----------
  async function loadPrediction() {
    if (!user) return;
    setPredictionLoading(true);
    let rows = [];
    if (supabase) {
      let q = supabase.from('resources')
        .select('title,subject,academic_year,session,semester,board,unit,section')
        .eq('section', 'pyq').eq('published', true)
        .eq('semester', Number(predSemester));
      if (predBoard !== 'All') q = q.eq('board', predBoard);
      const { data, error } = await q.order('academic_year', { ascending: false }).limit(500);
      if (!error) rows = data || [];
    }
    setPrediction(predictImportantQuestions({
      subject: predSubject, semester: predSemester, board: predBoard, resources: rows,
    }));
    setPredictionLoading(false);
  }
  useEffect(() => {
    const subjects = quizSubjectsFor(predDepartment, predSemester);
    if (subjects.length && !subjects.includes(predSubject)) setPredSubject(subjects[0]);
  }, [predDepartment, predSemester]);
  useEffect(() => {
    if (canAccess && page === 'predictor') loadPrediction();
  }, [page, canAccess, user?.id, predDepartment, predSemester, predBoard, predSubject]);

  async function signInWithProvider(provider) {
    if (provider === 'apple') {
      setOauthBusy('');
      setMsg('Apple login is coming soon. Please use Google or email login for now.');
      return;
    }
    if (!supabase) { setMsg(`Social login is temporarily unavailable. ${SUPPORT}`); return; }
    setOauthBusy(provider); setMsg('');
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: window.location.origin,
        ...(provider === 'google' ? { queryParams: { prompt: 'select_account' } } : {}),
      },
    });
    setOauthBusy('');
    if (error) {
      const label = provider === 'google' ? 'Google' : 'Apple';
      setMsg(/provider|not enabled|unsupported|disabled/i.test(error.message || '')
        ? `${label} login is not enabled yet. Please use email login or contact support on Telegram @StudyHubOwner.`
        : friendlyError(error, `${label} login could not be started. Please try email login.`));
    }
  }
  async function completeRequiredPhone(e) {
    e.preventDefault();
    if (!supabase || !user) return;
    const fullName = cleanName(phoneCompletion.fullName || profile?.full_name || user.user_metadata?.full_name || user.user_metadata?.name || '');
    const phone = normalizePhone(phoneCompletion.phone);
    if (fullName.length < 2) { setMsg('Please enter your full name.'); return; }
    if (!phone) { setMsg('Please enter a valid 10-digit Indian mobile number. Phone number is required.'); return; }
    setPhoneCompletionBusy(true);
    let { data, error } = await supabase.rpc('complete_required_profile', { p_full_name: fullName, p_phone: phone });
    if (error && /complete_required_profile|function|schema cache/i.test(error.message || '')) {
      // Pre-0017 fallback: update the trigger-created profile row.
      const updated = await supabase.from('profiles')
        .update({ full_name: fullName, phone }).eq('id', user.id)
        .select('id, email, role, suspended, created_at, full_name, phone').maybeSingle();
      data = updated.data; error = updated.error;
      if (!error && !data) error = new Error('Profile row is missing. Run migration 0017_admin_audit_fixes.sql.');
    }
    if (!error) await supabase.auth.updateUser({ data: { full_name: fullName, phone } }).catch(() => {});
    setPhoneCompletionBusy(false);
    if (error) { setMsg(friendlyError(error, 'Could not save your phone number.', isAdmin)); return; }
    setProfile(prev => ({ ...(prev || {}), ...(data || {}), full_name: fullName, phone }));
    setProfileForm(prev => ({ ...prev, fullName, phone }));
    setMsg('🎉 Profile completed. Welcome to StudyHub!');
    pageStackRef.current = []; setPage('home'); window.scrollTo({ top: 0 });
  }
  async function signIn(e) {
    e.preventDefault();
    if (!supabase) { setMsg(`Login is temporarily unavailable. ${SUPPORT}`); return; }
    setAuthBusy(true);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: auth.email.trim().toLowerCase(), password: auth.password,
    });
    setAuthBusy(false);
    if (error) { setMsg(friendlyError(error, 'Could not log in.')); return; }
    setUser(data.user || null);
    setMsg('Welcome back! 👋');
    pageStackRef.current = [];
    setPage('home');
    window.scrollTo({ top: 0 });
  }
  async function forgotPassword(e) {
    e?.preventDefault?.();
    if (!auth.email.trim()) { setMsg('Enter your email first, then tap Forgot Password.'); return; }
    if (!supabase) { setMsg(`Password help is temporarily unavailable. ${SUPPORT}`); return; }
    setAuthBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(auth.email.trim().toLowerCase(), {
      redirectTo: window.location.origin,
    });
    setAuthBusy(false);
    setMsg(error ? friendlyError(error, 'Could not send password reset email.')
      : '✅ Password reset email sent — please check your inbox and spam folder.');
  }
  async function signUp(e) {
    e?.preventDefault?.();
    const fullName = cleanName(auth.fullName);
    const email = auth.email.trim().toLowerCase();
    const referral = auth.referral.trim().toUpperCase();
    const phone = normalizePhone(auth.phone);
    if (fullName.length < 2) { setMsg('Please enter your full name.'); return; }
    if (!phone) { setMsg('Please enter a valid 10-digit Indian mobile number. Phone number is required.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setMsg('Please enter a valid email address.'); return; }
    if (auth.password.length < 6) { setMsg('Password must be at least 6 characters.'); return; }
    if (auth.password !== auth.confirm) { setMsg('Password and confirm password do not match.'); return; }
    if (!supabase) { setMsg(`Sign-up is temporarily unavailable. ${SUPPORT}`); return; }
    setAuthBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email, password: auth.password,
      options: { data: { full_name: fullName, phone, referral_code_used: referral || null } },
    });
    setAuthBusy(false);
    if (error) { setMsg(friendlyError(error, 'Could not create your account.')); return; }
    if (data.session?.user) {
      // Email confirmation OFF: logged in immediately. Save name/referral.
      setUser(data.session.user);
      await supabase.from('profiles')
        .update({ full_name: fullName, phone, ...(referral ? { referred_by_code: referral } : {}) })
        .eq('id', data.session.user.id);
      setMsg(`🎉 Account created. Welcome to StudyHub, ${fullName.split(' ')[0]}!`);
      pageStackRef.current = [];
      setPage('home');
    } else {
      setMsg('✅ Account created — please check your email to confirm, then log in.');
      setPage('login');
    }
    window.scrollTo({ top: 0 });
  }

  // Manual UPI checkout (current): student pays the PhonePe QR, submits
  // UTR + compulsory payer name/phone (+ required screenshot),
  // admin approves -> library unlocks.
  // Amount is recomputed server-side in submit_manual_payment RPC.
  async function submitManualPayment(e) {
    e.preventDefault(); setPayError('');
    if (!supabase) { setPayError(isAdmin ? 'Payment service is not configured yet. Cart total ' + inr(total) : `Payments are temporarily unavailable. ${SUPPORT}`); return; }
    if (!user) { navigate('login'); setPayError('Please log in first so purchases bind to your account.'); return; }
    if (profile?.suspended && !isAdmin) { setPayError('Your account is suspended. Please contact support on Telegram @StudyHubOwner.'); return; }
    const utr = payForm.utr.replace(/\D/g, '');
    if (!/^\d{12}$/.test(utr)) { setPayError('Enter the exact 12-digit UTR / transaction ID from your UPI app.'); return; }
    const freshQuote = await refreshCartQuote(appliedCouponCode);
    if (!freshQuote || freshQuote.valid === false || (freshQuote.errors || []).length) { setPayError(freshQuote?.errors?.[0] || 'Price could not be verified. Do not pay yet; refresh and try again.'); return; }
    if (Number(freshQuote.total) !== Number(total)) { setPayError(`Price changed to ${inr(freshQuote.total)}. Please check the new total before paying.`); return; }
    const payerName = cleanName(payForm.payerName);
    if (payerName.length < 2) { setPayError('Please enter your full name (at least 2 characters). Name is compulsory.'); return; }
    const payerPhone = normalizePhone(payForm.payerPhone);
    if (!payerPhone) { setPayError('Please enter a valid 10-digit Indian mobile / WhatsApp number. Phone is compulsory.'); return; }
    if (!proofFile) { setPayError('Payment screenshot is required. Please upload your payment screenshot.'); return; }
    if (proofFile && (!['image/jpeg', 'image/png', 'image/webp'].includes(proofFile.type) || proofFile.size > 5 * 1024 * 1024)) { setPayError('Payment screenshot must be a JPG, PNG or WebP image under 5 MB.'); return; }
    setSubmitting(true);
    try {
      let screenshotPath = null;
      if (proofFile) {
        let proofBlob;
        try { proofBlob = await preparePaymentProofFile(proofFile); }
        catch (proofError) { setPayError(proofError.message || 'Payment screenshot could not be prepared.'); return; }
        // Random private path: never embeds the UTR or original filename.
        screenshotPath = `${user.id}/${randomStorageName('webp')}`;
        const { error: upErr } = await supabase.storage.from('payment-proofs')
          .upload(screenshotPath, proofBlob, { contentType: 'image/webp', cacheControl: '3600', upsert: false });
        if (upErr) { setPayError(friendlyError(upErr, 'Screenshot upload failed.', isAdmin)); return; }
      }
      const { data, error } = await supabase.rpc('submit_manual_payment', {
        p_item_ids: cart,
        p_coupon: appliedCouponCode || null,
        p_utr: utr,
        p_screenshot_path: screenshotPath,
        p_payer_name: payerName,
        p_payer_phone: payerPhone,
      });
      if (error) {
        if (screenshotPath) supabase.storage.from('payment-proofs').remove([screenshotPath]);
        setPayError(friendlyError(error, 'Could not submit your payment.', isAdmin));
        return;
      }
      updateCart([]); setCoupon(''); setAppliedCouponCode(''); setCartQuote(null); setProofFile(null); loadAccountData();
      setPayForm({ utr: '', payerName, payerPhone });
      // Payer name/phone belong to this payment only: never overwrite the
      // student's profile with them (the payer may be someone else).
      setMsg(`Payment submitted — waiting admin approval. Amount ${inr(data?.amount ?? total)}, UTR ${utr}. Your files unlock in My Profile after approval.`);
      navigate('account');
    } finally { setSubmitting(false); }
  }

  async function reviewPayment(payment, approve) {
    if (!supabase || reviewing) return;
    const duplicateUtr = adminPayments.filter(x => x.id !== payment.id && String(x.utr) === String(payment.utr));
    if (!/^\d{12}$/.test(String(payment.utr || ''))) { setMsg('⚠️ This UTR is not exactly 12 digits. Verify carefully before approval.'); }
    if (!reviewConfirm || reviewConfirm.payment.id !== payment.id || reviewConfirm.approve !== approve) {
      setReviewConfirm({ payment, approve, duplicateCount: duplicateUtr.length });
      return;
    }
    setReviewConfirm(null);
    setReviewing(payment.id);
    const { error } = await supabase.rpc('review_manual_payment', { p_payment_id: payment.id, p_approve: approve });
    setReviewing(null);
    if (error) { setMsg(friendlyError(error, 'Review failed.', true)); return; }
    setMsg(approve ? 'Payment approved — student library unlocked.' : 'Payment rejected.');
    loadAdminPayments();
  }

  async function viewProof(payment) {
    if (!payment.screenshot_path || !supabase) return;
    const rawPath = String(payment.screenshot_path).trim();
    const marker = '/payment-proofs/';
    const path = decodeURIComponent((rawPath.includes(marker) ? rawPath.split(marker).pop() : rawPath)
      .split('?')[0].replace(/^\/+/, '').replace(/^payment-proofs\//, ''));
    setProofViewer({ payment, path, url: '', loading: true, error: '' });
    const { data, error } = await supabase.storage.from('payment-proofs')
      .createSignedUrl(path, 300);
    if (error || !data?.signedUrl) {
      const message = friendlyError(error, 'Could not load this payment screenshot. It may have been removed, or access is unavailable. Please try again.', true);
      setProofViewer({ payment, path, url: '', loading: false, error: message });
      return;
    }
    setProofViewer({ payment, path, url: data.signedUrl, loading: false, error: '' });
  }


  // ---------------- Admin dashboard actions (admin-only; RLS/RPCs enforce) ----------------
  const adminCatalog = [...adminProducts, ...adminBundles, ...products, ...bundles];
  const adminItemTitle = (id) => adminCatalog.find(x => x.id === id)?.title || id;
  const adminOrderItems = (order) => (order?.order_items || []).map(i => adminItemTitle(i.item_id)).join(', ') || '—';
  const adminPaymentItems = (payment) => adminOrderItems(payment.orders);
  const filteredAdminPayments = adminPayments.filter(payment => {
    if (paymentStatus !== 'all' && payment.status !== paymentStatus) return false;
    const hay = `${payment.orders?.email || ''} ${payment.payer_name || ''} ${payment.payer_phone || ''} ${payment.utr || ''} ${payment.amount || ''} ${adminPaymentItems(payment)}`.toLowerCase();
    return hay.includes(paymentSearch.trim().toLowerCase());
  });
  const filteredAdminProducts = adminProducts.filter(product =>
    `${product.title} ${product.slug || ''} ${product.board || ''} ${product.department || ''} sem ${product.semester || ''} ${product.type || ''} ${product.file_path || ''}`
      .toLowerCase().includes(productSearch.trim().toLowerCase()));
  const studentOrderStats = adminOrders.reduce((map, order) => {
    const current = map[order.user_id] || { orders: 0, spent: 0 };
    current.orders += 1;
    if (order.status === 'paid') current.spent += Number(order.amount_paise || 0) / 100;
    map[order.user_id] = current;
    return map;
  }, {});
  const filteredAdminStudents = adminStudents.filter(student =>
    `${student.full_name || ''} ${student.email || ''} ${student.phone || ''} ${student.course || ''} ${student.university || ''} ${student.role || ''} ${student.suspended ? 'suspended' : 'active'}`
      .toLowerCase().includes(studentSearch.trim().toLowerCase()));
  const filteredAdminMessages = adminMessages.filter(message =>
    `${message.name || ''} ${message.email || ''} ${message.body || ''}`.toLowerCase().includes(messageSearch.trim().toLowerCase()));
  // Revenue reset baseline (owner request 2026-12-30 16:02 IST): Approved
  // revenue shows ₹0 from the reset moment; orders/payments are untouched
  // and revenue approved/paid after the reset counts normally. The server
  // baseline lives in admin_settings (migration 0036) and the stats RPC
  // returns revenueResetAt; this constant keeps the fallback in sync and
  // covers the window before the migration runs.
  const REVENUE_RESET_AT = Date.parse('2026-12-30T10:32:00Z');
  const afterRevenueReset = value => {
    const t = Date.parse(value || '');
    return Number.isFinite(t) && t > REVENUE_RESET_AT;
  };
  const fallbackRevenue = adminPayments
    .filter(p => p.status === 'approved' && afterRevenueReset(p.reviewed_at || p.created_at))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0)
    + adminOrders
      .filter(o => o.status === 'paid' && afterRevenueReset(o.paid_at || o.created_at)
        && !adminPayments.some(p => p.order_id === o.id && p.status === 'approved'))
      .reduce((sum, o) => sum + Number(o.amount_paise || 0) / 100, 0);
  const adminOverview = {
    // Trust the RPC total only once it carries the reset baseline (0036);
    // an older RPC would still include pre-reset revenue.
    revenue: Number(adminStats?.revenueResetAt ? adminStats.revenueApproved : fallbackRevenue),
    pending: Number(adminStats?.pendingPayments ?? adminPayments.filter(p => p.status === 'pending').length),
    orders: Number(adminStats?.orders ?? adminOrders.length),
    students: Number(adminStats?.students ?? adminStudents.filter(x => x.role === 'student').length),
    coAdmins: Number(adminStats?.coAdmins ?? adminStudents.filter(x => x.role === 'co_admin').length),
    products: Number(adminStats?.products ?? adminProducts.length),
    publishedProducts: Number(adminStats?.publishedProducts ?? adminProducts.filter(x => x.published).length),
    noFile: Number(adminStats?.productsWithoutFile ?? adminProducts.filter(x => x.published && !String(x.file_path || '').trim()).length),
    bundles: Number(adminStats?.bundles ?? adminBundles.length),
    coupons: Number(adminStats?.activeCoupons ?? adminCoupons.filter(x => x.active).length),
    messages: Number(adminStats?.messages ?? adminMessages.length),
    unread: Number(adminStats?.unreadMessages ?? adminMessages.filter(x => !x.is_read).length),
    resources: Object.values(adminResourceCounts).reduce((a, b) => a + Number(b || 0), 0),
  };
  const productsWithoutFile = adminProducts.filter(x => x.published && !String(x.file_path || '').trim());
  const bundlesWithoutProducts = adminBundles.filter(b => !adminBundleProducts.some(x => x.bundle_id === b.id));

  function exportPaymentsCsv() {
    if (!isOwner) { setMsg('CSV export is owner-only.'); return; }
    downloadCsv(`studyhub-payments-${new Date().toISOString().slice(0, 10)}.csv`, [
      ['Date', 'Status', 'Amount (INR)', 'Student email', 'Payer name', 'Payer phone', 'UTR', 'Items', 'Coupon', 'Screenshot path', 'Reviewed at'],
      ...filteredAdminPayments.map(payment => [
        payment.created_at, payment.status, payment.amount, payment.orders?.email || '',
        payment.payer_name || '', payment.payer_phone || '', payment.utr || '',
        adminPaymentItems(payment), payment.orders?.coupon || '', payment.screenshot_path || '', payment.reviewed_at || '',
      ]),
    ]);
    setMsg(`⬇️ Exported ${filteredAdminPayments.length} payment(s) to CSV.`);
  }

  async function uploadAdminFile(bucket, folder, file, extOverride = '') {
    const ext = (extOverride || file.name?.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    // Random storage name: original filenames are never exposed in paths.
    const path = `${folder}/${randomStorageName(ext)}`;
    const { error } = await supabase.storage.from(bucket).upload(path, file, {
      contentType: file.type || undefined, cacheControl: '3600', upsert: false,
    });
    if (error) throw error;
    return path;
  }

  function editProduct(product) {
    setEditingProductId(product.id);
    setProductForm({
      ...emptyProductForm, ...product,
      board: product.board || 'MSBTE', department: product.department || '', semester: product.semester ?? 3,
      type: product.type || 'Notes', description: product.description || '', emoji: product.emoji || '📚',
      gradient: product.gradient || emptyProductForm.gradient,
      original_price: product.original_price ?? '', cover_path: product.cover_path || '', file_path: product.file_path || '',
    });
    setCoverFile(null); setProductFile(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function resetProductForm() {
    setEditingProductId(null); setProductForm(emptyProductForm); setCoverFile(null); setProductFile(null);
  }
  async function saveProduct(e) {
    e.preventDefault();
    if (!supabase || !isAdmin || adminBusy) return;
    const title = cleanName(productForm.title);
    const id = editingProductId || slugify(productForm.id || title).replace(/-/g, '_');
    const slug = slugify(productForm.slug || title);
    const price = Number(productForm.price);
    if (!title || !id || !slug || !Number.isFinite(price) || price < 0) {
      setMsg('Product title, ID/slug and a valid price (₹0 or more) are required. Confirm the price before publishing.');
      return;
    }
    const semester = productForm.semester === '' ? null : Number(productForm.semester);
    const originalPrice = productForm.original_price === '' ? null : Number(productForm.original_price);
    if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 8)) { setMsg('Semester must be between 1 and 8.'); return; }
    if (originalPrice !== null && (!Number.isFinite(originalPrice) || originalPrice < 0)) { setMsg('Original price must be ₹0 or more.'); return; }
    if (coverFile && !['image/jpeg', 'image/png', 'image/webp'].includes(coverFile.type)) { setMsg('Cover must be a JPG, PNG or WebP image.'); return; }
    if (coverFile && coverFile.size > 5 * 1024 * 1024) { setMsg('Cover image is over 5 MB. Please upload a smaller image.'); return; }
    if (productFile && productFile.size > 50 * 1024 * 1024) { setMsg('Product file is over 50 MB. Upload a smaller PDF/ZIP or use Supabase Storage directly.'); return; }
    if (productFile && !/\.pdf$/i.test(productFile.name)) { setMsg('Paid product file must be PDF so buyers can open it view-only inside StudyHub.'); return; }
    if (productForm.published && !productFile && !String(productForm.file_path || '').trim()) { setMsg('Upload the private PDF before publishing this product. Students must not pay for a missing file.'); return; }
    setAdminBusy('product-save');
    try {
      let coverPath = productForm.cover_path.trim() || null;
      if (coverPath) {
        // Covers are private: store a storage path only, never an
        // external/public image URL.
        coverPath = storagePathFromValue(coverPath, 'covers');
        if (!coverPath) { setMsg('Cover must be an uploaded image or a private covers storage path (for example products/dsa/cover.webp). External image URLs are not used.'); setAdminBusy(''); return; }
      }
      let filePath = productForm.file_path.trim() || null;
      if (coverFile) {
        const coverBlob = await reencodeImageFile(coverFile, { label: 'Cover image', maxDimension: 1600 });
        coverPath = await uploadAdminFile('covers', `products/${id}`, coverBlob, 'webp');
      }
      if (productFile) filePath = await uploadAdminFile('product-files', id, productFile);
      const row = {
        id, slug, title,
        description: productForm.description.trim(),
        board: productForm.board || null,
        department: cleanName(productForm.department),
        semester,
        type: cleanName(productForm.type) || 'Notes',
        price: Math.round(price),
        original_price: originalPrice === null ? null : Math.round(originalPrice),
        rating: 0,
        sales: 0,
        emoji: productForm.emoji.trim() || '📚',
        gradient: productForm.gradient.trim() || 'from-pink-400 via-violet-500 to-blue-500',
        cover_path: coverPath, file_path: filePath,
        published: Boolean(productForm.published), featured: Boolean(productForm.featured),
      };
      const result = editingProductId
        ? await supabase.from('products').update(row).eq('id', editingProductId).select(PRODUCT_SAFE_COLUMNS).single()
        : await supabase.from('products').insert(row).select(PRODUCT_SAFE_COLUMNS).single();
      if (result.error) throw result.error;
      setMsg(`✅ Product ${editingProductId ? 'updated' : 'added'}: ${title} (${inr(row.price)}${row.published ? ', published' : ', unpublished'}).`);
      resetProductForm();
      await loadAdminDashboard();
    } catch (error) {
      setMsg(friendlyError(error, 'Could not save product.', true));
    } finally { setAdminBusy(''); }
  }
  async function quickProduct(product, patch, label) {
    if (!supabase || !isAdmin || adminBusy) return;
    if (patch.published && !String(product.file_path || '').trim()) { setMsg('Upload the private PDF before publishing this product.'); return; }
    setAdminBusy(`product-${product.id}`);
    const { error } = await supabase.from('products').update(patch).eq('id', product.id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, `Could not ${label} product.`, true)); return; }
    setMsg(`✅ ${product.title}: ${label}.`);
    loadAdminDashboard();
  }
  async function deleteProduct(product) {
    if (!supabase || !isAdmin || adminBusy) return;
    setAdminBusy(`product-${product.id}`);
    const { count, error: purchaseError } = await supabase.from('purchases')
      .select('product_id', { count: 'exact', head: true }).eq('product_id', product.id);
    if (purchaseError) { setAdminBusy(''); setMsg(friendlyError(purchaseError, 'Could not check existing buyers before deleting.', true)); return; }
    if (count > 0) {
      setAdminBusy('');
      setMsg(`Cannot delete “${product.title}” because ${count} student(s) already bought it. Unpublish it instead so buyers keep access.`);
      return;
    }
    if (!window.confirm(`Delete product “${product.title}”? This cannot be undone.`)) { setAdminBusy(''); return; }
    const { error } = await supabase.from('products').delete().eq('id', product.id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not delete product.', true)); return; }
    if (editingProductId === product.id) resetProductForm();
    setMsg(`🗑️ Deleted product: ${product.title}`);
    loadAdminDashboard();
  }

  function editBundle(bundle) {
    setEditingBundleId(bundle.id);
    setBundleForm({
      ...emptyBundleForm, ...bundle, semester: bundle.semester ?? 3, emoji: bundle.emoji || '🎒',
      gradient: bundle.gradient || emptyBundleForm.gradient, original_price: bundle.original_price ?? '',
      product_ids: adminBundleProducts.filter(x => x.bundle_id === bundle.id).map(x => x.product_id),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function resetBundleForm() { setEditingBundleId(null); setBundleForm(emptyBundleForm); }
  async function saveBundle(e) {
    e.preventDefault();
    if (!supabase || !isAdmin || adminBusy) return;
    const title = cleanName(bundleForm.title);
    const id = editingBundleId || slugify(bundleForm.id || title).replace(/-/g, '_');
    const price = Number(bundleForm.price);
    const semester = bundleForm.semester === '' ? null : Number(bundleForm.semester);
    const originalPrice = bundleForm.original_price === '' ? null : Number(bundleForm.original_price);
    const productIds = [...new Set(bundleForm.product_ids)];
    const included = productIds.map(id => adminProducts.find(x => x.id === id)).filter(Boolean);
    const includedValue = included.reduce((sum, x) => sum + Number(x.price || 0), 0);
    const claimedSubjects = Number((title.match(/\((\d+)\s+subjects?\)/i) || [])[1] || 0);
    if (claimedSubjects && claimedSubjects !== productIds.length) { setMsg(`Bundle title says ${claimedSubjects} subjects but ${productIds.length} product(s) are included. Fix the title or contents.`); return; }
    if (bundleForm.published && included.some(x => !x.published || !String(x.file_path || '').trim())) { setMsg('Every bundle product must be published with a private PDF before publishing the bundle.'); return; }
    if (bundleForm.published && includedValue > 0 && price >= includedValue) { setMsg(`Bundle price must be less than separate total ${inr(includedValue)}.`); return; }
    if (!title || !id || !Number.isFinite(price) || price < 0) { setMsg('Bundle title, ID and a valid price are required. Confirm the price before publishing.'); return; }
    if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 8)) { setMsg('Semester must be between 1 and 8.'); return; }
    if (originalPrice !== null && (!Number.isFinite(originalPrice) || originalPrice < 0)) { setMsg('Original price must be ₹0 or more.'); return; }
    if (bundleForm.published && !productIds.length) { setMsg('A published bundle must include at least one product. Add products or save it unpublished.'); return; }
    setAdminBusy('bundle-save');
    try {
      const row = {
        id, title, semester,
        price: Math.round(price),
        original_price: originalPrice === null ? null : Math.round(originalPrice),
        emoji: bundleForm.emoji.trim() || '🎒',
        gradient: bundleForm.gradient.trim() || 'from-pink-400 via-violet-500 to-blue-500',
        published: Boolean(bundleForm.published),
      };
      // Atomic RPC: bundle row + included products change together, so a
      // failed link insert can never leave an empty bundle behind.
      const result = await supabase.rpc('admin_save_bundle', {
        p_bundle: row, p_product_ids: productIds, p_is_new: !editingBundleId,
      });
      if (result.error) throw result.error;
      setMsg(`✅ Bundle ${editingBundleId ? 'updated' : 'added'}: ${title} (${inr(row.price)}, ${productIds.length} product(s)).`);
      resetBundleForm();
      await loadAdminDashboard();
    } catch (error) {
      setMsg(friendlyError(error, 'Could not save bundle.', true));
    } finally { setAdminBusy(''); }
  }
  async function deleteBundle(bundle) {
    if (!supabase || !isAdmin || adminBusy || !window.confirm(`Delete bundle “${bundle.title}”? Products inside it will not be deleted.`)) return;
    setAdminBusy(`bundle-${bundle.id}`);
    const { error } = await supabase.from('bundles').delete().eq('id', bundle.id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not delete bundle.', true)); return; }
    if (editingBundleId === bundle.id) resetBundleForm();
    setMsg(`🗑️ Deleted bundle: ${bundle.title}`);
    loadAdminDashboard();
  }

  function editCoupon(couponRow) {
    setEditingCouponCode(couponRow.code);
    setCouponForm({ ...emptyCouponForm, ...couponRow });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function resetCouponForm() { setEditingCouponCode(null); setCouponForm(emptyCouponForm); }
  async function saveCoupon(e) {
    e.preventDefault();
    if (!supabase || !isAdmin || adminBusy) return;
    const code = couponForm.code.trim().toUpperCase().replace(/\s+/g, '');
    const percent = Math.round(Number(couponForm.percent_off));
    if (!/^[A-Z0-9_-]{3,30}$/.test(code) || percent < 1 || percent > 90) {
      setMsg('Coupon code must be 3–30 letters/numbers and discount must be 1–90%.');
      return;
    }
    if (adminCoupons.some(c => c.code === code && c.code !== editingCouponCode)) {
      setMsg(`Coupon ${code} already exists. Edit that coupon instead of creating a duplicate.`);
      return;
    }
    setAdminBusy('coupon-save');
    const row = { code, percent_off: percent, applies_to: couponForm.applies_to, active: Boolean(couponForm.active) };
    const result = editingCouponCode && editingCouponCode !== code
      ? await supabase.from('coupons').update(row).eq('code', editingCouponCode)
      : await supabase.from('coupons').upsert(row, { onConflict: 'code' });
    setAdminBusy('');
    if (result.error) { setMsg(friendlyError(result.error, 'Could not save coupon.', true)); return; }
    setMsg(`✅ Coupon ${code} saved: ${percent}% off ${row.applies_to}${row.active ? ' (active)' : ' (inactive)'}.`);
    resetCouponForm();
    loadAdminDashboard();
  }
  async function toggleCoupon(couponRow) {
    if (!supabase || !isAdmin || adminBusy) return;
    setAdminBusy(`coupon-${couponRow.code}`);
    const { error } = await supabase.from('coupons').update({ active: !couponRow.active }).eq('code', couponRow.code);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not update coupon.', true)); return; }
    setMsg(`✅ Coupon ${couponRow.code} ${couponRow.active ? 'deactivated' : 'activated'}.`);
    loadAdminDashboard();
  }
  async function deleteCoupon(couponRow) {
    if (!supabase || !isAdmin || adminBusy || !window.confirm(`Delete coupon ${couponRow.code}?`)) return;
    setAdminBusy(`coupon-${couponRow.code}`);
    const { error } = await supabase.from('coupons').delete().eq('code', couponRow.code);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not delete coupon.', true)); return; }
    if (editingCouponCode === couponRow.code) resetCouponForm();
    setMsg(`🗑️ Deleted coupon: ${couponRow.code}`);
    loadAdminDashboard();
  }

  async function setStudentSuspended(student, suspended) {
    if (!supabase || !isAdmin || adminBusy) return;
    if (!window.confirm(`${suspended ? 'Suspend' : 'Unsuspend'} ${student.full_name || student.email}?${suspended ? ' They will be blocked from new manual-payment submissions.' : ''}`)) return;
    setAdminBusy(`student-${student.id}`);
    let { error } = await supabase.rpc('admin_set_student_suspended', {
      p_student_id: student.id, p_suspended: suspended,
    });
    if (error && /admin_set_student_suspended|function|schema cache/i.test(error.message || '')) {
      setAdminNeedsMigration(true);
      error = new Error('Run migration 0007_admin.sql in Supabase to enable suspend/unsuspend. ' + error.message);
    }
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not update student suspension.', true)); return; }
    setMsg(`✅ ${student.full_name || student.email} ${suspended ? 'suspended' : 'unsuspended'}.`);
    loadAdminDashboard();
  }

  async function assignCoAdmin(e) {
    e.preventDefault();
    if (!supabase || !isOwner || adminBusy) return;
    const email = coAdminEmail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      setMsg('Enter the existing student account email to make co-admin.');
      return;
    }
    if (email === ADMIN_EMAIL) { setMsg('You are already the main admin.'); return; }
    if (!window.confirm(`Make ${email} a co-admin? They will get limited Admin Dashboard access, but cannot assign/remove co-admins, change the owner, change security settings or read the audit log.`)) return;
    setAdminBusy('co-admin-assign');
    const { data, error } = await supabase.rpc('assign_co_admin', { p_email: email });
    setAdminBusy('');
    if (error) {
      if (/assign_co_admin|function|schema cache/i.test(error.message || '')) setCoAdminNeedsMigration(true);
      setMsg(friendlyError(error, 'Could not assign co-admin.', true));
      return;
    }
    setCoAdminEmail('');
    setMsg(data?.alreadyCoAdmin ? `🛡️ ${email} is already a co-admin.` : `🛡️ ${email} is now a co-admin. They should refresh / log in again to see Admin Dashboard.`);
    loadAdminDashboard();
  }

  async function removeCoAdmin(coAdmin) {
    if (!supabase || !isOwner || adminBusy) return;
    if (!window.confirm(`Remove co-admin access from ${coAdmin.email}? Their account will become a normal student account.`)) return;
    setAdminBusy(`co-admin-remove-${coAdmin.id}`);
    const { error } = await supabase.rpc('remove_co_admin', { p_email: coAdmin.email });
    setAdminBusy('');
    if (error) {
      if (/remove_co_admin|function|schema cache/i.test(error.message || '')) setCoAdminNeedsMigration(true);
      setMsg(friendlyError(error, 'Could not remove co-admin.', true));
      return;
    }
    setMsg(`✅ Co-admin access removed from ${coAdmin.email}.`);
    loadAdminDashboard();
  }

  async function runDriveSync() {
    if (!supabase || !isAdmin || adminBusy) return;
    if (!window.confirm('Run Drive sync now? It imports/updates PYQ, Notes and Micro Project metadata without duplicates.')) return;
    setAdminBusy('drive-sync');
    const { data, error } = await supabase.functions.invoke('drive-sync', { body: { source: 'all' } });
    setAdminBusy('');
    if (error || data?.error) {
      setMsg(friendlyError(error || new Error(data.error), 'Drive sync failed. Check the drive-sync Edge Function and GOOGLE_DRIVE_API_KEY secret.', true));
      loadAdminDashboard();
      return;
    }
    const summary = (data?.results || []).map(r => r.error ? `${r.source}: ${r.error}` : `${r.source}: ${r.imported ?? r.added ?? 0} imported`).join(' · ');
    const failed = (data?.results || []).filter(r => r.error);
    setMsg(failed.length
      ? `⚠️ Drive sync finished with ${failed.length} folder error(s). ${summary}`
      : `✅ Drive sync finished.${summary ? ' ' + summary : ''}`);
    loadAdminDashboard();
  }

  async function updateMessage(message, patch, label) {
    if (!supabase || !isOwner || adminBusy) return;
    setAdminBusy(`message-${message.id}`);
    const { error } = await supabase.from('messages')
      .update({ ...patch, updated_at: new Date().toISOString() }).eq('id', message.id);
    setAdminBusy('');
    if (error) {
      if (/is_read|replied_at|updated_at|column/i.test(error.message || '')) setAdminNeedsMigration(true);
      setMsg(friendlyError(error, `Could not ${label} message. Run migration 0007 if read/reply tracking is missing.`, true));
      return;
    }
    setMsg(`✅ Message ${label}.`);
    loadAdminDashboard();
  }
  async function deleteMessage(message) {
    if (!supabase || !isOwner || adminBusy || !window.confirm('Delete this message?')) return;
    setAdminBusy(`message-${message.id}`);
    const { error } = await supabase.from('messages').delete().eq('id', message.id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not delete message.', true)); return; }
    setMsg('🗑️ Message deleted.');
    loadAdminDashboard();
  }

  // Free resources: files are fetched through the authenticated
  // get-resource-file Edge Function as a blob. Students never receive a
  // Drive file ID or Drive link. Preview stays in an in-app modal (never
  // window.open / a new tab, which iOS can hand off to Drive or Files);
  // download is allowed through the same website blob.
  function resourceFilename(resource, blob, disposition = '') {
    const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
    if (match) {
      try { return decodeURIComponent(match[1]); } catch { return match[1]; }
    }
    const mime = (blob?.type || resource?.mime_type || '').split(';')[0].trim().toLowerCase();
    const ext = mime === 'application/pdf' ? 'pdf'
      : mime === 'image/jpeg' ? 'jpg'
      : mime === 'text/plain' ? 'txt'
      : mime.split('/').pop()?.replace(/[^a-z0-9]/gi, '') || 'pdf';
    const base = cleanDisplayTitle(resource?.title || '').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'StudyHub resource';
    return base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
  }

  async function fetchResourceBlob(resource, mode) {
    if (!SUPABASE_URL) throw new Error('Please log in again to open this file.');
    const request = (accessToken) => fetch(`${SUPABASE_URL.replace(/\/$/, '')}/functions/v1/get-resource-file`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {}),
      },
      body: JSON.stringify({ resource_id: resource.id, mode }),
    });
    let { data: sessionData } = await supabase.auth.getSession();
    let accessToken = sessionData?.session?.access_token;
    // Refresh first when the stored access token is expired/near expiry,
    // otherwise the Edge Function correctly returns "Login required"
    // even though the app still shows the signed-in shell.
    const expiresAt = sessionData?.session?.expires_at;
    if (!accessToken || (expiresAt && expiresAt * 1000 < Date.now() + 5 * 60000)) {
      const refreshed = await supabase.auth.refreshSession();
      accessToken = refreshed.data?.session?.access_token || accessToken;
    }
    if (!accessToken) throw new Error('Please log in again to open this file.');
    let response = await request(accessToken);
    if (response.status === 401) {
      const refreshed = await supabase.auth.refreshSession();
      const freshToken = refreshed.data?.session?.access_token;
      if (freshToken && freshToken !== accessToken) response = await request(freshToken);
      if (response.status === 401) {
        // Refresh token is no longer valid (common after iOS suspends
        // the installed app): clear the stale session and send the
        // student to login instead of looping "Login required".
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        setUser(null);
        navigate('login');
        throw new Error('Your session expired. Please log in again to open this file.');
      }
    }
    if (!response.ok) {
      let detail = '';
      try {
        const text = await response.text();
        try { detail = JSON.parse(text)?.error || JSON.parse(text)?.message || ''; } catch { detail = text; }
      } catch { /* keep generic message */ }
      throw new Error(detail || `Could not open this file (${response.status}).`);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error('This file is empty or unavailable right now.');
    return { blob, filename: resourceFilename(resource, blob, response.headers.get('content-disposition') || '') };
  }

  function downloadBlobUrl(objectUrl, filename) {
    const a = document.createElement('a');
    a.href = objectUrl; a.download = filename || 'StudyHub resource'; a.rel = 'noreferrer';
    document.body.appendChild(a); a.click(); a.remove();
  }

  function closeResourcePreview() {
    resourcePreviewRequestRef.current += 1;
    // Cached blob URL stays alive for instant reopen; cache eviction/logout revokes it.
    resourcePreviewUrlRef.current = '';
    setResourcePreview(null);
    setResourceFileBusy(prev => prev.endsWith(':preview') ? '' : prev);
  }

  function trimResourceBlobCache(keepId) {
    const cache = resourceBlobCacheRef.current;
    let total = [...cache.values()].reduce((sum, entry) => sum + entry.blob.size, 0);
    for (const [id, entry] of cache) {
      if (cache.size <= 6 && total <= 80 * 1024 * 1024) break;
      if (id === keepId) continue;
      URL.revokeObjectURL(entry.url);
      total -= entry.blob.size;
      cache.delete(id);
    }
  }

  async function getCachedResource(resource) {
    const cache = resourceBlobCacheRef.current;
    const hit = cache.get(resource.id);
    if (hit) {
      cache.delete(resource.id); cache.set(resource.id, hit); // LRU touch
      return hit;
    }
    const pending = resourceBlobPromiseRef.current.get(resource.id);
    if (pending) return pending;
    const promise = (async () => {
      const { blob, filename } = await fetchResourceBlob(resource, 'preview');
      const mime = (blob.type || resource.mime_type || '').split(';')[0].trim().toLowerCase();
      let text = '';
      if (mime === 'text/plain') {
        text = await blob.text();
        if (text.length > 1000000) text = `${text.slice(0, 1000000)}\n\n[Preview truncated — download the file to read the rest.]`;
      }
      const entry = { blob, filename, mime, text, url: URL.createObjectURL(blob) };
      cache.set(resource.id, entry);
      trimResourceBlobCache(resource.id);
      return entry;
    })();
    resourceBlobPromiseRef.current.set(resource.id, promise);
    try { return await promise; }
    finally { resourceBlobPromiseRef.current.delete(resource.id); }
  }

  // Prefetch only on intent (hover/focus/touch), never for the whole list.
  function prefetchResource(resource) {
    if (!resource?.id || !supabase || !user) return;
    if (Number(resource.size_bytes || 0) > 15 * 1024 * 1024) return;
    if (navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || '')) return;
    if (resourceBlobCacheRef.current.has(resource.id) || resourceBlobPromiseRef.current.has(resource.id)) return;
    getCachedResource(resource).catch(() => { /* preview click will retry and show the error */ });
  }
  function schedulePrefetchResource(resource) {
    if (resourcePrefetchTimerRef.current) clearTimeout(resourcePrefetchTimerRef.current);
    resourcePrefetchTimerRef.current = setTimeout(() => prefetchResource(resource), 120);
  }
  function cancelPrefetchResource() {
    if (resourcePrefetchTimerRef.current) clearTimeout(resourcePrefetchTimerRef.current);
  }
  const resourcePrefetchProps = (resource) => ({
    onPointerEnter: () => schedulePrefetchResource(resource),
    onPointerDown: () => { cancelPrefetchResource(); import('./components/PdfCanvasViewer.jsx').catch(() => {}); prefetchResource(resource); },
    onTouchStart: () => { import('./components/PdfCanvasViewer.jsx').catch(() => {}); prefetchResource(resource); },
    onPointerLeave: cancelPrefetchResource,
    onFocus: () => schedulePrefetchResource(resource),
  });

  async function openResourceFile(resource, mode = 'preview') {
    if (!resource?.id) return;
    if (!supabase || !user) { navigate('login'); setMsg('Please log in first to open free resources.'); return; }
    if (resourceFileBusy) return;
    const busyKey = `${resource.id}:${mode}`;
    setResourceFileBusy(busyKey);

    if (mode === 'preview') {
      const requestId = resourcePreviewRequestRef.current + 1;
      resourcePreviewRequestRef.current = requestId;
      resourcePreviewUrlRef.current = '';
      setResourceDetail(null);
      setResourcePreview({ resource, loading: true, error: '', url: '', blob: null, mime: '', text: '', filename: '' });
      try { window.history.pushState({ studyhubResourcePreview: resource.id }, '', window.location.href); } catch { /* modal still works */ }
      try {
        const entry = await getCachedResource(resource);
        if (resourcePreviewRequestRef.current !== requestId) return;
        resourcePreviewUrlRef.current = entry.url;
        setResourcePreview({ resource, loading: false, error: '', url: entry.url, blob: entry.blob, mime: entry.mime, text: entry.text, filename: entry.filename });
      } catch (error) {
        if (resourcePreviewRequestRef.current !== requestId) return;
        setResourcePreview({
          resource, loading: false, url: '', blob: null, mime: '', text: '', filename: '',
          error: friendlyError(error, 'Could not open this file. Please try again.', isAdmin),
        });
      } finally {
        if (resourcePreviewRequestRef.current === requestId) setResourceFileBusy('');
      }
      return;
    }

    try {
      const entry = await getCachedResource(resource);
      downloadBlobUrl(entry.url, entry.filename);
    } catch (error) {
      setMsg(friendlyError(error, 'Could not download this file. Please try again.', isAdmin));
    } finally { setResourceFileBusy(''); }
  }

  async function openViewer(item) {
    // Paid content is visible only to admin-approved buyers (and admins).
    // Catalogue/price/Add to Cart stay visible; never even request a signed
    // URL for a non-buyer. Server get-view-url re-checks entitlement.
    let unlocked = canViewPaidProduct(item);
    if (!unlocked && supabase && user?.id && !purchasesReady) {
      const { data, error } = await supabase.from('purchases')
        .select('product_id, created_at').eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (!error) {
        setMyPurchases(data || []);
        setPurchasesLoadedFor(user.id);
        unlocked = (data || []).some(pr => pr.product_id === item.id);
      }
    }
    if (!unlocked) {
      setViewer({ item, url: null, locked: true, note: '🔒 This premium note is locked. Buy it and wait for admin payment approval — then it will open view-only inside StudyHub.' });
      return false;
    }
    if (!supabase) { setViewer({ item, url: null, note: isAdmin ? 'No private file is uploaded for this product yet.' : 'This file will be available inside StudyHub after purchase and approval.' }); return false; }
    const { data, error } = await supabase.functions.invoke('get-view-url', { body: { productId: item.id } });
    if (error || !data?.url) {
      const detail = error ? await readEdgeFunctionError(error) : { status: null, message: String(data?.error || '') };
      const raw = detail.message.toLowerCase();
      const purchased = myPurchases.some(pr => pr.product_id === item.id);
      console.error('[StudyHub] get-view-url failed', detail, error);
      if (detail.status === 404 || raw.includes('file not uploaded') || raw.includes('no file') || raw.includes('not found')) {
        setMsg('File not available yet. Please contact support on Telegram @StudyHubOwner.');
      } else if (detail.status === 403 || raw.includes('purchase required')) {
        setMsg(purchased
          ? 'Your purchase is recorded, but this file could not be opened. Please contact support on Telegram @StudyHubOwner.'
          : 'Buy this product first — paid files open view-only inside StudyHub after payment approval.');
      } else if (isAdmin && detail.message) {
        setMsg(`Could not open file. (Admin detail: ${detail.message})`);
      } else {
        setMsg('Could not open file. Please try again. If it still fails, contact support on Telegram @StudyHubOwner.');
      }
      return false;
    }
    setViewer({ item, url: data.url });
    return { url: data.url };
  }

  const pendingPayments = myOrders.filter(o => {
    const mp = Array.isArray(o.manual_payments) ? o.manual_payments[0] : o.manual_payments;
    return o.status === 'pending_approval' || mp?.status === 'pending';
  }).length;
  const downloadsCount = myPurchases.length + savedResources.length;
  const projectsCount = myPurchases.filter(pr => /project/i.test(products.find(x => x.id === pr.product_id)?.type || '')).length
    + savedResources.filter(r => r.section === 'micro').length;
  const achievements = [
    ['🌱', 'First Step', 'Save or purchase your first resource', downloadsCount >= 1],
    ['📚', 'Bookworm', '5 downloads / saved resources', downloadsCount >= 5],
    ['🔖', 'Collector', '10 saved bookmarks', savedResources.length >= 10],
    ['💻', 'Project Builder', '1 project purchased or saved', projectsCount >= 1],
    ['🏆', 'Study Champion', '25 downloads / saved resources', downloadsCount >= 25],
    ['👑', 'Premium Learner', '3 premium purchases', myPurchases.length >= 3],
    ['🔥', '7-Day Streak', 'Stay active 7 days in a row', myStreak.longest >= 7],
    ['🎁', 'Referral Star', 'Invite 3 friends with your code', referral.friends >= 3],
  ];
  const L = SETTINGS_LABELS;
  const totalSpent = myOrders.filter(o => o.status === 'paid')
    .reduce((sum, o) => sum + Number(o.amount_paise || 0) / 100, 0);


  // ---------- Login-first gate ----------
  // Logged-out visitors see only Login / Sign Up / Forgot Password /
  // Privacy / Terms. Home, material, paid/free library, quiz and doubts
  // open only after login.
  if (!authReady) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[linear-gradient(160deg,#f5f3ff,#ede9fe_55%,#ddd6fe)] px-4">
        <img src="/icons/icon-192.png?v=3" alt="StudyHub" className="float-soft w-24 h-24 rounded-[1.75rem] shadow-soft" />
        <div className="text-4xl font-black text-violet-950 mt-3">Study<span className="text-violet-600">Hub</span></div>
        <p role="status" aria-live="polite" className="text-slate-500 font-semibold mt-2">Loading your learning space…</p>
      </div>
    );
  }
  if (!user) {
    const authPage = PUBLIC_PAGES.includes(page) ? page : 'login';
    const inputCls = "w-full border border-violet-100 rounded-2xl pl-12 pr-12 py-4 bg-white/80 outline-none focus:ring-4 focus:ring-violet-200 font-semibold";
    return (
      <div className="exact-auth min-h-screen w-full overflow-x-hidden relative">
        <div aria-hidden="true" className="exact-auth-blob-a" /><div aria-hidden="true" className="exact-auth-blob-b" />
        
        <main key={authPage} id="main-content" className="demo-auth exact-auth-main page-enter relative w-full max-w-[520px] min-w-0 mx-auto min-h-[100dvh] flex flex-col">
          {(authPage === 'privacy' || authPage === 'terms') ? (
            <section className="bg-white/90 rounded-[2rem] shadow-soft p-6 mt-8">
              <h1 className="text-2xl font-black text-violet-950">{authPage === 'privacy' ? 'Privacy & Security Policy' : 'Terms of Service'}</h1>
              <div className="text-sm text-slate-600 space-y-3 mt-4 leading-relaxed">
                {authPage === 'privacy' ? <PrivacyPolicyContent /> : <>
                  <p>StudyHub material is for your personal study use. Do not share your account, paid notes/files, downloaded copies, or screenshots/photos of paid pages with others.</p>
                  <p>Free PYQs, notes and micro projects are for signed-in, non-suspended students. Paid access unlocks only after payment verification, admin approval and purchase activation on your account.</p>
                  <p>Abusive doubts, spam or misuse may lead to account suspension. Support: Telegram @StudyHubOwner.</p>
                </>}
              </div>
              <button onClick={() => navigate('login')} className="w-full mt-6 bg-gradient-to-r from-violet-800 to-violet-600 text-white py-3.5 rounded-full font-black shadow-soft">Back to Login →</button>
            </section>
          ) : (<>
            <div className="auth-topbar">
              <button type="button" aria-label="Back" onClick={() => navigate(authPage === 'login' ? 'signup' : 'login')}>←</button>
              <span>{authPage === 'signup' ? 'Sign up' : authPage === 'forgot' ? 'Forgot password' : 'Log in'}</span>
              <a aria-label="Help" href={TELEGRAM} target="_blank" rel="noreferrer">?</a>
            </div>
            <div className="text-center mt-4">
              {authPage !== 'signup' && <img src="/icons/icon-192.png?v=3" alt="StudyHub" className="auth-mascot mx-auto w-24 h-24 rounded-[1.75rem] shadow-soft" />}
              <h2 className="text-[clamp(1.45rem,7vw,1.625rem)] leading-tight font-black text-violet-950 mt-3">
                {authPage === 'signup' ? 'Create account' : authPage === 'forgot' ? 'Forgot password?' : 'Welcome back!'}
              </h2>
              <p className="text-slate-500 font-semibold mt-1">
                {authPage === 'signup' ? 'Start learning with notes, PYQs and projects.'
                  : authPage === 'forgot' ? 'Enter your email and we will send a reset link.'
                  : 'Log in and pick up where your learning left off.'}
              </p>
            </div>

            {msg && <div role="status" aria-live="polite" className="mt-5 bg-violet-50 border border-violet-200 rounded-2xl px-4 py-3 font-semibold text-sm break-words [overflow-wrap:anywhere]">{msg}<button type="button" aria-label="Dismiss message" className="float-right font-black" onClick={() => setMsg('')}>✕</button></div>}

            <form onSubmit={authPage === 'signup' ? signUp : authPage === 'forgot' ? forgotPassword : signIn} className="mt-6 space-y-4">
              {authPage === 'signup' && (
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">👤</span>
                  <input required aria-label="Full name" placeholder="Full Name" autoComplete="name" value={auth.fullName}
                    onChange={e => setAuth({ ...auth, fullName: e.target.value })} className={inputCls} />
                </div>
              )}
              {authPage === 'signup' && (
                <div>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">📱</span>
                    <input required aria-label="Phone number" type="tel" inputMode="tel" placeholder="Phone Number *" autoComplete="tel" maxLength={15} value={auth.phone}
                      onChange={e => setAuth({ ...auth, phone: e.target.value })} className={inputCls} />
                  </div>
                </div>
              )}
              <div className="relative">
                <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">✉️</span>
                <input required aria-label="Email address" type="email" placeholder="Email Address" autoComplete="email" value={auth.email}
                  onChange={e => setAuth({ ...auth, email: e.target.value })} className={inputCls} />
              </div>
              {authPage !== 'forgot' && (
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">🔒</span>
                  <input required aria-label="Password" type={showPassword ? 'text' : 'password'} placeholder="Password"
                    autoComplete={authPage === 'signup' ? 'new-password' : 'current-password'} value={auth.password}
                    onChange={e => setAuth({ ...auth, password: e.target.value })} className={inputCls} />
                  <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword(v => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full flex items-center justify-center text-lg">{showPassword ? '🙈' : '👁️'}</button>
                </div>
              )}
              {authPage === 'signup' && (<>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">🔐</span>
                  <input required aria-label="Confirm password" type={showPassword ? 'text' : 'password'} placeholder="Confirm Password" autoComplete="new-password"
                    value={auth.confirm} onChange={e => setAuth({ ...auth, confirm: e.target.value })} className={inputCls} />
                </div>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">🎁</span>
                  <input aria-label="Referral code (optional)" placeholder="Referral Code (optional)" autoComplete="off" value={auth.referral}
                    onChange={e => setAuth({ ...auth, referral: e.target.value.toUpperCase() })} className={inputCls} />
                </div>
              </>)}
              {authPage === 'login' && (
                <button type="button" onClick={() => navigate('forgot')} className="block ml-auto text-sm font-black text-violet-700">Forgot Password?</button>
              )}
              {authPage === 'signup' && <>
                <div className="auth-strength" aria-hidden="true"><span className={auth.password.length > 0 ? 'on' : ''} /><span className={auth.password.length >= 6 ? 'on' : ''} /><span className={auth.password.length >= 10 ? 'on' : ''} /><span className={auth.password.length >= 14 ? 'on' : ''} /><b>{auth.password.length >= 10 ? 'Strong' : auth.password.length >= 6 ? 'Good' : ''}</b></div>
                <label className="auth-terms"><input required type="checkbox" /> <span>I agree to the <button type="button" onClick={() => navigate('terms')}>Terms</button> &amp; <button type="button" onClick={() => navigate('privacy')}>Privacy Policy</button></span></label>
              </>}
              <button disabled={authBusy} className="w-full bg-gradient-to-r from-violet-800 via-violet-600 to-indigo-600 text-white py-4 rounded-full font-black text-lg shadow-soft disabled:opacity-50">
                {authBusy ? 'Please wait…' : authPage === 'signup' ? 'Create account →' : authPage === 'forgot' ? 'Send reset link →' : 'Log in →'}
              </button>
            </form>

            {authPage !== 'forgot' && <>
              <div className="exact-or"><span>or continue with</span></div>
              <div className="exact-social" aria-label="Continue with Google, Apple or student sign up">
                <button type="button" aria-label="Continue with Google" disabled={!!oauthBusy || authBusy} onClick={() => signInWithProvider('google')} className="exact-social-tile">
                  <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>
                  <span>Google</span>{oauthBusy === 'google' && <span className="exact-social-busy">…</span>}
                </button>
                <button type="button" aria-label="Continue with Apple" disabled={!!oauthBusy || authBusy} onClick={() => signInWithProvider('apple')} className="exact-social-tile">
                  <svg viewBox="0 0 384 512" aria-hidden="true"><path fill="#111" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></svg>
                  <span>Apple</span>{oauthBusy === 'apple' && <span className="exact-social-busy">…</span>}
                </button>
                <button type="button" aria-label="Student sign up" disabled={!!oauthBusy || authBusy} onClick={() => navigate('signup')} className="exact-social-tile">
                  <svg viewBox="0 0 120 82" aria-hidden="true"><path d="M60 4 118 34 60 64 2 34Z" fill="#6d28d9"/><path d="M28 47v22c0 9 64 9 64 0V47L60 64Z" fill="#6d28d9"/><path d="M112 38v28" stroke="#6d28d9" strokeWidth="7" strokeLinecap="round"/></svg><span>Student</span>
                </button>
              </div>
            </>}
            <p className="exact-auth-switch text-center">
              {authPage === 'signup'
                ? <>Already have an account? <button onClick={() => navigate('login')} className="font-black text-violet-700">Log in</button></>
                : <>Don't have an account? <button onClick={() => navigate('signup')} className="font-black text-violet-700">Sign up</button></>}
            </p>
            <div className="mt-5 bg-white/80 border border-violet-100 rounded-3xl p-4 grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3 shadow-sm min-[430px]:flex">
              <img src="/icons/icon-192.png?v=3" alt="" className="w-12 h-12 rounded-2xl flex-none shrink-0" />
              <div className="min-w-0 flex-1"><b className="block text-violet-950 leading-snug">StudyHub App</b><span className="block text-xs leading-relaxed text-slate-500 font-semibold">Install for quick access from your home screen.</span></div>
              <InstallAppButton className="col-span-2 w-full whitespace-nowrap text-center min-[430px]:col-span-1 min-[430px]:w-auto min-[430px]:shrink-0 !px-4 !py-2.5 text-sm" />
            </div>
            <p className="text-center text-xs text-slate-400 font-semibold mt-auto pt-8">
              <button onClick={() => navigate('privacy')} className="hover:text-violet-700">Privacy &amp; Security Policy</button>
              {' · '}
              <button onClick={() => navigate('terms')} className="hover:text-violet-700">Terms of Service</button>
              {' · '}
              <a href={TELEGRAM} target="_blank" rel="noreferrer" className="hover:text-violet-700">Telegram Support</a>
            </p>
          </>)}
        </main>
        {installHelpModal}
      </div>
    );
  }

  const profilePhone = normalizePhone(profile?.phone || user?.user_metadata?.phone || '');
  const needsPhoneCompletion = !!user && !isOwner && profileCheckedId === user.id && !profilePhone && !isSuspended;
  if (user && profileCheckedId !== user.id) {
    return (
      <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[linear-gradient(160deg,#f5f3ff,#ede9fe_55%,#ddd6fe)] px-4">
        <img src="/icons/icon-192.png?v=3" alt="StudyHub" className="float-soft w-24 h-24 rounded-[1.75rem] shadow-soft" />
        <div className="text-4xl font-black text-violet-950 mt-3">Study<span className="text-violet-600">Hub</span></div>
        <p role="status" aria-live="polite" className="text-slate-500 font-semibold mt-2">Loading your profile…</p>
      </div>
    );
  }
  if (isSuspended) {
    return (
      <div className="exact-auth min-h-screen w-full overflow-x-hidden relative">
        <div aria-hidden="true" className="exact-auth-blob-a" /><div aria-hidden="true" className="exact-auth-blob-b" />
        <main className="demo-auth exact-auth-main page-enter relative w-full max-w-[520px] min-w-0 mx-auto min-h-[100dvh] flex flex-col">
          <section className="bg-white/90 rounded-[2rem] shadow-soft p-6 mt-8 text-center">
            <div className="text-6xl" aria-hidden="true">⛔</div>
            <h1 className="text-2xl font-black text-violet-950 mt-3">Account Suspended</h1>
            <p className="text-sm text-slate-600 mt-3 leading-relaxed">Your StudyHub account is suspended, so study material, quiz, doubts and payments are blocked for this account. If you think this is a mistake, please contact support on Telegram @StudyHubOwner.</p>
            <a href={TELEGRAM} target="_blank" rel="noreferrer" className="block w-full mt-6 bg-gradient-to-r from-violet-800 to-violet-600 text-white py-3.5 rounded-full font-black shadow-soft">Contact Support on Telegram</a>
            <button type="button" onClick={() => signOutAndClear('')} className="w-full mt-3 bg-violet-100 text-violet-800 py-3.5 rounded-full font-black">Logout / Use Another Account</button>
          </section>
        </main>
        {installHelpModal}
      </div>
    );
  }
  if (passwordRecovery && user) {
    return (<div className="exact-auth min-h-screen w-full overflow-x-hidden relative"><main className="demo-auth exact-auth-main page-enter relative w-full max-w-[520px] min-w-0 mx-auto min-h-[100dvh] flex flex-col"><section className="bg-white/90 rounded-[2rem] shadow-soft p-6 mt-8">
      <h1 className="text-2xl font-black text-violet-950">Set a New Password</h1>
      <p className="text-sm text-slate-600 mt-2">Your reset link is verified. Choose a new password to finish.</p>
      {msg && <div role="status" className="mt-4 bg-violet-50 border border-violet-200 rounded-2xl px-4 py-3 font-semibold text-sm">{msg}</div>}
      <form className="mt-5 space-y-3" onSubmit={async (e) => { e.preventDefault(); if (passwordForm.next.length < 6) { setMsg('New password must be at least 6 characters.'); return; } if (passwordForm.next !== passwordForm.confirm) { setMsg('New password and confirm password do not match.'); return; } setChangingPassword(true); const { error } = await supabase.auth.updateUser({ password: passwordForm.next }); setChangingPassword(false); if (error) { setMsg(friendlyError(error, 'Could not set new password.')); return; } setPasswordRecovery(false); setPasswordForm({ next: '', confirm: '' }); try { window.history.replaceState({}, '', window.location.pathname); } catch {} setMsg('✅ Password updated. Welcome back!'); navigate('home'); }}>
        <input required aria-label="New password" type="password" autoComplete="new-password" placeholder="New Password" value={passwordForm.next} onChange={e => setPasswordForm({ ...passwordForm, next: e.target.value })} className="w-full border border-violet-100 rounded-2xl px-4 py-4 bg-white font-semibold" />
        <input required aria-label="Confirm new password" type="password" autoComplete="new-password" placeholder="Confirm New Password" value={passwordForm.confirm} onChange={e => setPasswordForm({ ...passwordForm, confirm: e.target.value })} className="w-full border border-violet-100 rounded-2xl px-4 py-4 bg-white font-semibold" />
        <button disabled={changingPassword} className="w-full bg-gradient-to-r from-violet-800 to-violet-600 text-white py-3.5 rounded-full font-black disabled:opacity-50">{changingPassword ? 'Saving…' : 'Save New Password →'}</button>
      </form>
    </section></main></div>);
  }
  if (profileLoadError && user && profileCheckedId === user.id) {
    return (<div className="exact-auth min-h-screen w-full overflow-x-hidden relative"><main className="demo-auth exact-auth-main page-enter relative w-full max-w-[520px] min-w-0 mx-auto min-h-[100dvh] flex flex-col"><section className="bg-white/90 rounded-[2rem] shadow-soft p-6 mt-8 text-center">
      <div className="text-6xl">⚠️</div><h1 className="text-2xl font-black text-violet-950 mt-3">Profile Could Not Load</h1>
      <p className="text-sm text-slate-600 mt-3">{profileLoadError}</p>
      <button onClick={() => { setProfileLoadError(''); setProfileCheckedId(null); setProfileReloadKey(k => k + 1); }} className="w-full mt-6 bg-gradient-to-r from-violet-800 to-violet-600 text-white py-3.5 rounded-full font-black">Try Again</button>
      <button onClick={() => signOutAndClear('')} className="w-full mt-3 bg-violet-100 text-violet-800 py-3.5 rounded-full font-black">Logout / Use Another Account</button>
    </section></main></div>);
  }
  if (needsPhoneCompletion) {
    const inputCls = "w-full border border-violet-100 rounded-2xl pl-12 pr-12 py-4 bg-white/80 outline-none focus:ring-4 focus:ring-violet-200 font-semibold";
    return (
      <div className="exact-auth min-h-screen w-full overflow-x-hidden relative">
        <div aria-hidden="true" className="exact-auth-blob-a" /><div aria-hidden="true" className="exact-auth-blob-b" />
        <main className="demo-auth exact-auth-main page-enter relative w-full max-w-[520px] min-w-0 mx-auto min-h-[100dvh] flex flex-col">
          <div className="text-center mt-4">
            <svg className="exact-cap" viewBox="0 0 120 82" aria-hidden="true"><path d="M60 4 118 34 60 64 2 34Z" fill="#6d28d9"/><path d="M28 47v22c0 9 64 9 64 0V47L60 64Z" fill="#6d28d9"/><path d="M112 38v28" stroke="#6d28d9" strokeWidth="7" strokeLinecap="round"/></svg>
            <h1>Study<span>Hub</span></h1>
            <h2>Complete Your Profile 📱</h2>
            <p>Phone number is required before accessing StudyHub material.</p>
          </div>
          {msg && <div role="status" aria-live="polite" className="mt-5 bg-violet-50 border border-violet-200 rounded-2xl px-4 py-3 font-semibold text-sm break-words">{msg}<button type="button" aria-label="Dismiss message" className="float-right font-black" onClick={() => setMsg('')}>✕</button></div>}
          <form onSubmit={completeRequiredPhone} className="mt-6 space-y-4">
            <div className="relative"><span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">👤</span>
              <input required aria-label="Full name" placeholder="Full Name" autoComplete="name" value={phoneCompletion.fullName} onChange={e => setPhoneCompletion({ ...phoneCompletion, fullName: e.target.value })} className={inputCls} /></div>
            <div>
              <div className="relative"><span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2">📱</span>
                <input required autoFocus aria-label="Phone number" type="tel" inputMode="tel" placeholder="Phone Number *" autoComplete="tel" maxLength={15} value={phoneCompletion.phone} onChange={e => setPhoneCompletion({ ...phoneCompletion, phone: e.target.value })} className={inputCls} /></div>
            </div>
            <button disabled={phoneCompletionBusy} className="w-full bg-gradient-to-r from-violet-800 via-violet-600 to-indigo-600 text-white py-4 rounded-full font-black text-lg shadow-soft disabled:opacity-50">{phoneCompletionBusy ? 'Please wait…' : 'Save & Continue →'}</button>
          </form>
          <button type="button" onClick={() => signOutAndClear('')} className="mt-6 font-black text-violet-700">Use another account</button>
        </main>
      </div>
    );
  }

  return (
    <div className={`min-h-screen app-shell preview-shell w-full max-w-none overflow-x-hidden ${page === 'admin' ? 'admin-shell' : ''}`}>
      {page === 'home' && <header className="exact-home-header">
        <div className="site-header-inner w-full min-w-0 mx-auto px-2.5 sm:px-4 xl:px-6 py-2.5 sm:py-3 flex items-center gap-1 sm:gap-3">
          <button aria-label="Menu" onClick={() => setMenuOpen(true)} className="w-9 h-9 sm:w-10 sm:h-10 flex-none shrink-0 rounded-full hover:bg-violet-50 text-[22px] sm:text-2xl leading-none font-black text-violet-950">☰</button>
          <img src="/icons/icon-192.png?v=3" alt="StudyHub" className="exact-hide w-9 h-9" />
          <button onClick={() => navigate('home')} aria-label="StudyHub home" className="site-header-logo flex-none shrink-0 whitespace-nowrap [overflow-wrap:normal] [word-break:normal] text-[clamp(1.05rem,5.2vw,1.375rem)] sm:text-2xl leading-none font-black tracking-tight text-violet-950">Study<span className="text-violet-600">Hub</span></button>
          <nav aria-label="Desktop" className="site-header-nav ml-2 hidden min-w-0 flex-1 xl:flex items-center gap-0.5 overflow-x-auto no-scrollbar font-bold text-[13px] text-slate-600">
            {[['home','Home'],['browse','Premium'],['library','Free Library'],['quiz','Daily Quiz'],['predictor','Predictor'],['doubts','Doubts'],['rewards','Rewards'],['downloads','My Library'],['account','Profile'],['settings','Settings']].map(([key,label]) => <button key={key} onClick={() => key==='library' ? goLibrary(section) : navigate(key)} className={`flex-none shrink-0 px-2.5 py-2 rounded-full whitespace-nowrap ${['predictor','rewards','downloads','account','settings'].includes(key) ? 'site-header-nav-secondary' : ''} ${page===key?'bg-violet-100 text-violet-700':'hover:bg-violet-50'}`}>{label}</button>)}
            {isAdmin && <button onClick={() => navigate('admin')} className="flex-none shrink-0 px-2.5 py-2 rounded-full whitespace-nowrap hover:bg-violet-50">Admin{adminOverview.pending ? ` (${adminOverview.pending})` : ''}</button>}
          </nav>
          <span title="Students online now" className="site-header-live ml-auto xl:ml-1 flex-none shrink-0 whitespace-nowrap px-2 sm:px-2.5 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] sm:text-xs leading-none font-black">🟢 {liveVisitors.toLocaleString('en-IN')} live</span>
          <InstallAppButton variant="header" />
          <button aria-label="Notifications" onClick={() => { setNotifOpen(v => !v); loadNotifications(); }} className="relative shrink-0 w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-violet-50 text-base sm:text-lg leading-none">🔔{unreadNotifications > 0 && <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-pink-600 text-white text-[11px] font-black flex items-center justify-center">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}</button>
          <button onClick={() => navigate('cart')} aria-label={`Cart, ${cart.length} item${cart.length === 1 ? '' : 's'}`} className="relative flex-none shrink-0 w-[42px] h-[42px] aspect-square p-0 rounded-full bg-violet-600 text-white shadow-soft flex items-center justify-center"><span aria-hidden="true" className="text-base sm:text-lg leading-none">🛒</span><span aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-pink-600 ring-2 ring-white text-white text-[11px] leading-none font-black flex items-center justify-center">{cart.length > 99 ? '99+' : cart.length}</span></button>
          <button onClick={() => navigate(user ? 'account' : 'login')} className="site-header-profile hidden shrink-0 whitespace-nowrap border border-violet-200 bg-white px-4 py-2 rounded-full font-extrabold text-violet-800">{user ? '👤 Profile' : 'Login'}</button>
        </div>
      </header>}
      {installHelpModal}

      {menuOpen && (
        <div className="overlay-enter fixed inset-0 z-[60] bg-violet-950/50" onClick={() => setMenuOpen(false)}>
          <aside className="drawer-enter h-full w-[min(82vw,20rem)] bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 min-w-0"><img src="/icons/icon-192.png?v=3" alt="" className="w-11 h-11 shrink-0 rounded-2xl" /><div className="min-w-0"><b className="block text-xl leading-tight whitespace-nowrap">StudyHub</b><div className="text-xs font-bold text-emerald-600">🟢 {liveVisitors.toLocaleString('en-IN')} live visitors</div></div><button aria-label="Close menu" onClick={() => setMenuOpen(false)} className="ml-auto w-9 h-9 rounded-full bg-violet-50 font-black">✕</button></div>
            <nav className="mt-6 space-y-1 font-extrabold">
              {[['🏠 Home', () => navigate('home')], ['📝 PYQs', () => goLibrary('pyq')], ['📚 Notes', () => goLibrary('notes')], ['💻 Micro Projects', () => goLibrary('micro')], ['👑 Premium Paid Notes', () => navigate('browse')], ['🎯 Daily Quiz / MCQ', () => navigate('quiz')], ['🔮 Important Questions Predictor', () => navigate('predictor')], ['🙋 Student Doubts', () => navigate('doubts')], ['🎁 Rewards & Invite Friends', () => navigate('rewards')], ['🔖 My Library', () => navigate(user ? 'downloads' : 'login')], [cart.length ? `🛒 Cart (${cart.length})` : '🛒 Cart', () => navigate('cart')], ['👤 Profile', () => navigate(user ? 'account' : 'login')], ['⚙️ Settings & Support', () => navigate('settings')], ['🔐 Privacy & Security Policy', () => navigate('privacy')], ['📄 Terms of Service', () => navigate('terms')], ...(isAdmin ? [['👑 Admin Dashboard', () => navigate('admin')]] : [])].map(([label, action]) => (
                <button key={label} onClick={action} className="w-full text-left px-4 py-3 rounded-2xl hover:bg-violet-50">{label}</button>
              ))}
            </nav>
            <p className="text-xs text-slate-500 mt-6">Premium notes, IMP questions &amp; projects for MSBTE &amp; DBATU students.</p>
          </aside>
        </div>
      )}
      {notifOpen && (
        <div className="overlay-enter fixed inset-0 z-[60] bg-violet-950/40" onClick={() => setNotifOpen(false)}>
          <section className="pop-enter absolute right-3 left-3 sm:left-auto top-[4.25rem] sm:w-[min(28rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-5.5rem)] overflow-y-auto bg-white rounded-3xl shadow-2xl p-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2"><h2 className="text-xl font-black">🔔 Notifications</h2>{unreadNotifications > 0 && <span className="px-2 py-0.5 rounded-full bg-pink-100 text-pink-700 text-xs font-black">{unreadNotifications} new</span>}<button aria-label="Close notifications" onClick={() => setNotifOpen(false)} className="ml-auto w-9 h-9 rounded-full bg-violet-50 font-black">✕</button></div>
            {!notifications && <p className="text-sm text-slate-500 mt-2">Notifications are off in Settings, but admin announcements still appear here.</p>}
            {notifItems.length > 0 && unreadNotifications > 0 && <button onClick={() => markNotificationsRead(notifItems.map(n => n.id))} className="mt-3 text-sm font-extrabold text-violet-700">Mark all read</button>}
            <div className="space-y-2 mt-3">
              {notifItems.map(n => (
                <article key={n.id} className={`rounded-2xl p-4 border ${notifReadIds.has(n.id) ? 'bg-white border-violet-50' : 'bg-violet-50 border-violet-200'}`}>
                  <div className="flex gap-2"><b className="flex-1 min-w-0 break-words">{n.title}</b>{!notifReadIds.has(n.id) && <span className="w-2.5 h-2.5 mt-1.5 shrink-0 rounded-full bg-pink-600" />}</div>
                  <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap break-words">{n.body}</p>
                  <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-500"><span>{fmtDateTime(n.created_at)}</span>
                    {safeNotificationLink(n.link) && <a href={safeNotificationLink(n.link)} target={/^https:/i.test(safeNotificationLink(n.link)) ? '_blank' : undefined} rel="noreferrer" onClick={() => markNotificationsRead([n.id])} className="font-extrabold text-violet-700">Open →</a>}
                    {!notifReadIds.has(n.id) && <button onClick={() => markNotificationsRead([n.id])} className="font-extrabold text-violet-700">Mark read</button>}
                  </div>
                </article>
              ))}
              {!notifItems.length && <p className="empty-state mt-3">No notifications yet. New uploads and admin announcements will appear here.</p>}
            </div>
          </section>
        </div>
      )}

      {msg && <div className="w-full max-w-[520px] mx-auto px-4 mt-4"><div role="status" aria-live="polite" className="max-w-full min-w-0 break-words [overflow-wrap:anywhere] bg-violet-50 border border-violet-200 rounded-2xl px-4 py-3 font-semibold">{msg}<button type="button" aria-label="Dismiss message" className="float-right" onClick={() => setMsg('')}>✕</button></div></div>}
      {isAdmin && !isConfigured && <div className="w-full max-w-[520px] mx-auto px-4 mt-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2">Catalogue connection needs attention. Check the store configuration before sharing this page.</div>}

      <main key={`${page}-${page === 'library' ? section : ''}`} id="main-content" className="demo-main page-enter w-full max-w-[520px] min-w-0 mx-auto px-4 pb-[calc(10.75rem+env(safe-area-inset-bottom))] md:pb-24 overflow-x-hidden">
        {page !== 'home' && !['library', 'account', 'downloads', 'settings'].includes(page) && (
          <div className="flex items-center gap-2 sm:gap-3 pt-3 md:pt-4 min-w-0">
            <button onClick={goBack} aria-label="Back" className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black text-lg">←</button>
            {!['quiz', 'doubts', 'admin', 'cart', 'predictor', 'rewards'].includes(page) && <span className="hidden md:block flex-1 min-w-0 font-black text-violet-950 capitalize leading-tight line-clamp-2">{({ browse: 'Premium Paid Notes', library: section === 'pyq' ? 'PYQ Explorer' : section === 'notes' ? 'Notes Library' : 'Micro Projects', cart: 'Your Cart', login: 'Welcome Back', account: 'My Profile', downloads: 'My Downloads', settings: 'Settings & Support', admin: 'Admin Dashboard', quiz: 'Daily Quiz', doubts: 'Student Doubts', predictor: 'Important Questions Predictor', rewards: 'Rewards & Invite Friends', privacy: 'Privacy & Security Policy', terms: 'Terms of Service' })[page] || page}</span>}
            <span className="hidden md:inline-flex ml-auto shrink-0 whitespace-nowrap px-2.5 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-black">🟢 {liveVisitors.toLocaleString('en-IN')} live</span>
          </div>
        )}
        {page === 'home' && (<>
          <section className="mt-5">
            <div className="flex items-center gap-3">
              <Avatar src={profile?.avatar_url} name={profile?.full_name || displayName} email={user?.email || 'Student'} className="w-14 h-14 text-lg" />
              <div className="flex-1 min-w-0"><h2 className="text-xl sm:text-2xl font-black leading-tight break-words [overflow-wrap:anywhere] line-clamp-2">Hi, {displayName}! 👋</h2><p className="text-sm text-slate-500">Keep Learning, Keep Growing!</p></div>
            </div>
            {renderSmartSearch({ context: 'home', label: 'Search notes, PYQs and projects', placeholder: 'Search notes, PYQs, projects… try DSA, Java, Sem 3', className: 'mt-4' })}
            <button onClick={() => navigate('browse')} className="hero-gradient w-full mt-4 text-left rounded-3xl p-5 text-white bg-gradient-to-r from-violet-800 via-violet-600 to-fuchsia-600 shadow-soft flex items-center gap-4">
              <span className="text-3xl shrink-0">👑</span><span className="flex-1 min-w-0"><b className="text-lg block leading-snug">StudyHub Premium</b><span className="block text-sm leading-relaxed text-violet-100">Ad-free · Early Access · More Resources</span></span><span className="text-2xl shrink-0">›</span>
            </button>
            <div className="w-full mt-4 bg-white rounded-3xl p-4 shadow-sm border border-violet-100 grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3 min-w-0 sm:flex sm:gap-3">
              <img src="/icons/icon-192.png?v=3" alt="" className="w-14 h-14 rounded-3xl flex-none shrink-0 shadow-soft" />
              <div className="min-w-0 flex-1">
                <b className="block text-violet-950 leading-snug [overflow-wrap:normal]">Install StudyHub App</b>
                <span className="block text-sm leading-relaxed text-slate-500">{appInstalled ? 'StudyHub is already on your home screen.' : 'Open notes, PYQs, quiz and doubts faster from your home screen.'}</span>
              </div>
              <InstallAppButton className="col-span-2 w-full whitespace-nowrap text-center sm:col-span-1 sm:w-auto sm:shrink-0" />
            </div>
            <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4">
              {[['📝','PYQs','Previous Year Question Papers',()=>goLibrary('pyq')],['📚','Notes','Subject-wise Study Notes',()=>goLibrary('notes')],['💻','Micro Projects','Mini & Academic Project Ideas',()=>goLibrary('micro')],['🔖','My Library','Saved & Downloaded Resources',()=>navigate('downloads')]].map(([icon,title,desc,action])=>(
                <button key={title} onClick={action} type="button" className="single-tap min-w-0 h-full text-left bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-violet-50 transition active:scale-[.98]"><span className="w-11 h-11 rounded-2xl bg-violet-100 flex items-center justify-center text-2xl">{icon}</span><b className="block mt-3">{title}</b><span className="text-xs sm:text-sm text-slate-500">{desc}</span></button>
              ))}
            </div>
            <div className="grid grid-cols-1 min-[430px]:grid-cols-2 gap-3 mt-4">
              <button type="button" onClick={() => navigate('quiz')} className="single-tap text-left rounded-3xl p-4 bg-white border border-violet-100 shadow-sm min-w-0"><span className="flex items-center gap-3 min-w-0"><span className="w-11 h-11 shrink-0 rounded-2xl bg-violet-100 flex items-center justify-center text-2xl">🎯</span><span className="flex-1 min-w-0"><b className="block text-violet-950">Daily Quiz</b><span className="block text-sm text-slate-500">20 MCQs · streak & leaderboard</span></span><span className="text-2xl shrink-0 text-slate-300">›</span></span></button>
              <button type="button" onClick={() => navigate('doubts')} className="single-tap text-left rounded-3xl p-4 bg-white border border-violet-100 shadow-sm min-w-0"><span className="flex items-center gap-3 min-w-0"><span className="w-11 h-11 shrink-0 rounded-2xl bg-fuchsia-100 flex items-center justify-center text-2xl">🙋</span><span className="flex-1 min-w-0"><b className="block text-violet-950">Student Doubts</b><span className="block text-sm text-slate-500">Ask and answer study doubts</span></span><span className="text-2xl shrink-0 text-slate-300">›</span></span></button>
            </div>
            {isAdmin && <button type="button" onClick={() => navigate('admin')} className="single-tap w-full text-left rounded-3xl p-4 mt-3 text-white bg-gradient-to-r from-violet-800 to-fuchsia-600 shadow-soft min-w-0"><span className="flex items-center gap-3 min-w-0"><span className="text-3xl shrink-0">{isOwner ? '👑' : '🛡️'}</span><span className="flex-1 min-w-0"><b className="block">{isOwner ? 'Admin Panel' : 'Co-Admin Panel'}</b><span className="block text-sm text-violet-100">Payments, products, students, notifications{isOwner ? ' and co-admins' : ''}</span></span><span className="text-2xl shrink-0">›</span></span></button>}
            <button type="button" onClick={() => { setNotifOpen(true); loadNotifications(); }} className="single-tap w-full text-left rounded-3xl p-4 mt-3 bg-white border border-violet-100 shadow-sm min-w-0"><span className="flex items-center gap-3 min-w-0"><span className="relative w-11 h-11 shrink-0 rounded-2xl bg-amber-100 flex items-center justify-center text-2xl">🔔{unreadNotifications > 0 && <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-pink-600 text-white text-[11px] font-black flex items-center justify-center">{unreadNotifications}</span>}</span><span className="flex-1 min-w-0"><b className="block text-violet-950">Notifications</b><span className="block text-sm text-slate-500">{unreadNotifications ? `${unreadNotifications} new announcement${unreadNotifications === 1 ? '' : 's'}` : 'New uploads and announcements'}</span></span><span className="text-2xl shrink-0 text-slate-300">›</span></span></button>
            <div className="grid sm:grid-cols-2 gap-3 mt-4">
              <button type="button" onClick={() => navigate('rewards')} className="single-tap text-left rounded-3xl p-4 text-white bg-gradient-to-r from-orange-500 via-pink-500 to-violet-600 shadow-soft min-w-0">
                <span className="flex items-center gap-3 min-w-0"><span className="text-3xl shrink-0">🔥</span><span className="flex-1 min-w-0"><b className="block">{myStreak.current} day streak · {totalRewardPoints} reward points</b><span className="block text-sm text-orange-50">{myStreak.activeToday ? 'Active today — keep it going!' : 'Open Daily Quiz today to keep your streak.'}{myStreak.next ? ` Next badge at ${myStreak.next.days} days.` : ''}</span></span><span className="text-2xl shrink-0">›</span></span>
              </button>
              <button type="button" onClick={() => navigate('predictor')} className="single-tap text-left rounded-3xl p-4 bg-white border border-violet-100 shadow-sm min-w-0">
                <span className="flex items-center gap-3 min-w-0"><span className="w-11 h-11 shrink-0 rounded-2xl bg-fuchsia-100 flex items-center justify-center text-2xl">🔮</span><span className="flex-1 min-w-0"><b className="block text-violet-950">Important Questions Predictor</b><span className="block text-sm text-slate-500">See likely important topics for your subject & semester.</span></span><span className="text-2xl shrink-0 text-slate-300">›</span></span>
              </button>
            </div>
            <div className="flex items-center mt-7 mb-3"><h2 className="min-w-0 text-xl font-black">Recent Uploads</h2><button onClick={()=>goLibrary(section)} className="ml-auto shrink-0 whitespace-nowrap text-violet-700 font-extrabold text-sm">View All →</button></div>
            <div className="stagger space-y-2">
              {(resources.length ? resources.slice(0,3) : products.slice(0,3).map(p=>({id:p.id,title:p.title,subject:p.type,board:p.board,semester:p.semester,product:p}))).map(r=>(
                <div key={r.id} className="bg-white rounded-3xl p-4 shadow-sm flex items-center gap-3 max-w-full min-w-0 overflow-hidden"><span className="w-11 h-11 shrink-0 rounded-2xl bg-red-50 flex items-center justify-center font-black text-red-600 text-xs">PDF</span><div className="flex-1 min-w-0 max-w-full"><b className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(r.title)}</b><span className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2 text-xs text-slate-500">{[cleanDisplaySubject(r.subject,r.title),r.board,r.semester?`Sem ${r.semester}`:''].filter(Boolean).join(' · ')}</span></div>{r.product ? <button aria-label={canViewPaidProduct(r.product) ? 'View' : 'Locked premium note'} title={canViewPaidProduct(r.product) ? 'View' : 'Locked — buy and wait for admin approval'} onClick={()=>openViewer(r.product)} className="w-10 h-10 rounded-full bg-violet-100 font-black text-violet-700">{canViewPaidProduct(r.product) ? '›' : '🔒'}</button> : <button type="button" aria-label="Download" disabled={!!resourceFileBusy} onClick={()=>openResourceFile(r,'download')} className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center font-black text-violet-700 disabled:opacity-40">{resourceFileBusy===`${r.id}:download`?'…':'↓'}</button>}</div>
              ))}
            </div>
          </section>

          <div className="flex items-center mt-9 mb-3"><h2 className="min-w-0 text-xl sm:text-2xl font-black">👑 Premium Paid Notes</h2><button onClick={() => navigate('browse')} className="ml-auto shrink-0 whitespace-nowrap text-violet-700 font-extrabold text-sm">View All →</button></div>
          <p className="text-sm text-slate-500 -mt-1 mb-3">Paid notes, IMP questions and projects — pay by UPI, admin approves, files open view-only inside StudyHub.</p>{catalogueError && <p role="alert" className="bg-pink-50 border border-pink-200 text-pink-900 rounded-2xl p-3 text-sm font-bold mb-3">{catalogueError}</p>}{!catalogueLoaded && !catalogueError && <p className="text-sm font-semibold text-slate-500 mb-3">Loading premium catalogue…</p>}
          <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {paidProducts.map(p => <ProductCard key={p.id} p={p} unlocked={canViewPaidProduct(p)} owned={purchasedProductIds.has(p.id)} pending={pendingItemIds.has(p.id)} fileReady={productFileReady(p)} inCart={cart.includes(p.id)} onAdd={addToCart} onView={openViewer} />)}
          </div>
          {!paidProducts.length && <p className="empty-state">Premium paid notes are being added. Please check back shortly.</p>}
          <div className="stagger grid md:grid-cols-3 gap-4 mt-4">
            {paidBundles.map(b => (
              <div key={b.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0 overflow-hidden">
                <Cover item={b} />
                <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0"><span className="text-2xl font-extrabold">{inr(b.price)}</span>{b.original_price && <s className="text-slate-400">{inr(b.original_price)}</s>}<span className="ml-auto text-xs font-black text-violet-700 bg-violet-50 px-2 py-1 rounded-full">BUNDLE</span></div>
                {(() => { const access = bundleAccess(b); const contents = bundleContents(b); const value = bundleValue(b); return <div className="mt-2 text-xs font-bold text-slate-500"><p>{contents.length} included note{contents.length === 1 ? '' : 's'}{value > Number(b.price) ? ` · Separate total ${inr(value)} · Save ${inr(value - Number(b.price))}` : ''}</p>{!!contents.length && <p className="mt-1 font-semibold line-clamp-2">Includes: {contents.map(x => cleanDisplayTitle(x.title)).join(', ')}</p>}<p className="mt-1">{access.unlocked ? '✅ Bundle notes unlocked in My Downloads' : bundleFileReady(b) ? `🔒 Bundle notes locked${access.total ? ` (${access.owned}/${access.total} owned)` : ''} — unlock after purchase + admin approval` : '⏳ Bundle files coming soon · Not ready to buy'}</p></div>; })()}
                <button disabled={!bundleFileReady(b) || bundleAccess(b).unlocked || pendingItemIds.has(b.id) || cart.includes(b.id)} onClick={() => addToCart(b.id)} className="mt-3 w-full bg-violet-600 text-white py-2.5 rounded-full font-bold disabled:opacity-50">{bundleAccess(b).unlocked ? 'Owned' : pendingItemIds.has(b.id) ? 'Pending Approval' : !bundleFileReady(b) ? 'Coming Soon' : cart.includes(b.id) ? 'In Cart' : 'Add Bundle to Cart'}</button>
              </div>
            ))}
          </div>

          <h2 className="text-2xl font-extrabold mt-12 mb-4">⭐ Featured Premium Notes</h2>
          <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {[...paidProducts].sort((a, b) => Number(b.featured || 0) - Number(a.featured || 0)).slice(0, 4).map(p => <ProductCard key={p.id} p={p} unlocked={canViewPaidProduct(p)} owned={purchasedProductIds.has(p.id)} pending={pendingItemIds.has(p.id)} fileReady={productFileReady(p)} inCart={cart.includes(p.id)} onAdd={addToCart} onView={openViewer} />)}
          </div>

          <h2 className="text-2xl font-extrabold mt-12 mb-4">🎁 Premium Bundles</h2>
          <div className="grid md:grid-cols-3 gap-4">
            {bundles.map(b => (
              <div key={b.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0 overflow-hidden">
                <Cover item={b} />
                <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0"><span className="text-2xl font-extrabold">{inr(b.price)}</span><s className="text-slate-400">{inr(b.original_price)}</s></div>
                {(() => { const access = bundleAccess(b); const contents = bundleContents(b); const value = bundleValue(b); return <div className="mt-2 text-xs font-bold text-slate-500"><p>{contents.length} included note{contents.length === 1 ? '' : 's'}{value > Number(b.price) ? ` · Separate total ${inr(value)} · Save ${inr(value - Number(b.price))}` : ''}</p>{!!contents.length && <p className="mt-1 font-semibold line-clamp-2">Includes: {contents.map(x => cleanDisplayTitle(x.title)).join(', ')}</p>}<p className="mt-1">{access.unlocked ? '✅ Bundle notes unlocked in My Downloads' : bundleFileReady(b) ? `🔒 Bundle notes locked${access.total ? ` (${access.owned}/${access.total} owned)` : ''} — unlock after purchase + admin approval` : '⏳ Bundle files coming soon · Not ready to buy'}</p></div>; })()}
                <button disabled={!bundleFileReady(b) || bundleAccess(b).unlocked || pendingItemIds.has(b.id) || cart.includes(b.id)} onClick={() => addToCart(b.id)} className="mt-3 w-full bg-violet-600 text-white py-2.5 rounded-full font-bold disabled:opacity-50">{bundleAccess(b).unlocked ? 'Owned' : pendingItemIds.has(b.id) ? 'Pending Approval' : !bundleFileReady(b) ? 'Coming Soon' : cart.includes(b.id) ? 'In Cart' : 'Add Bundle to Cart'}</button>
              </div>
            ))}
          </div>

          <h2 className="text-2xl font-extrabold mt-12 mb-4">📖 Free Library</h2>
          <div className="grid md:grid-cols-3 gap-4">
            {resourceSections.map(s => (
              <button key={s.key} onClick={() => goLibrary(s.key)} className="min-w-0 h-full text-left bg-white rounded-3xl p-6 shadow-soft">
                <div className="text-4xl">{s.emoji}</div>
                <div className="text-xl font-extrabold mt-2">{s.title}</div>
                <div className="text-violet-600 font-bold">{resCounts[s.key] == null ? '…' : resCounts[s.key].toLocaleString('en-IN')} free files</div>
                <p className="text-slate-600 mt-1">{s.blurb}</p>
              </button>
            ))}
          </div>

          <section className="grid md:grid-cols-4 gap-4 mt-12 text-center">
            {[['⚡', 'Instant Access'], ['🏆', 'Topper Curated'], ['🔒', 'Secure Payments'], ['✈️', 'Telegram Support']].map(([e, t]) => (
              <div key={t} className="min-w-0 bg-white rounded-3xl p-5 shadow-soft"><div className="text-3xl">{e}</div><div className="font-extrabold mt-1">{t}</div></div>
            ))}
          </section>
        </>)}

        {page === 'browse' && (<>
          <h2 className="text-3xl font-extrabold pt-4 pb-2">👑 Premium Paid Notes</h2><p className="text-slate-500 mb-4">All published paid notes, IMP questions, projects and bundles. Search by subject, semester or year.</p>
          {renderSmartSearch({ context: 'browse', label: 'Search premium notes', placeholder: 'Search subject, board, semester…', inputClassName: 'py-3.5' })}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-3 min-w-0">
            {[['Board', board, setBoard, ['All', 'MSBTE', 'DBATU']], ['Type', type, setType, ['All', 'Notes', 'IMP Questions', 'Mini Project', 'Micro Project']], ['Semester', sem, setSem, ['All', '1', '2', '3', '4', '5', '6', '7', '8']], ['Sort', sort, setSort, ['popular', 'price-low', 'price-high']]].map(([label, val, setter, opts]) => (
              <select key={label} aria-label={label} value={val} onChange={e => setter(e.target.value)} className="w-full sm:w-auto min-w-0 border rounded-full px-3 sm:px-4 py-2 bg-white font-semibold">
                {opts.map(o => <option key={o} value={o}>{label}: {o}</option>)}
              </select>
            ))}
            <button onClick={() => { setQuery(''); setBoard('All'); setType('All'); setSem('All'); }} className="col-span-2 sm:col-span-1 px-4 py-2 rounded-full bg-pink-100 font-bold">Clear All</button>
          </div>
          <div className="stagger grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-6">
            {filtered.map(p => <ProductCard key={p.id} p={p} unlocked={canViewPaidProduct(p)} owned={purchasedProductIds.has(p.id)} pending={pendingItemIds.has(p.id)} fileReady={productFileReady(p)} inCart={cart.includes(p.id)} onAdd={addToCart} onView={openViewer} />)}
          </div>
          {!filtered.length && <p className="py-10 text-center text-slate-500">No paid notes match — try Clear All.</p>}
          <h3 className="text-2xl font-extrabold mt-10 mb-4">🎁 Premium Bundles</h3>
          <div className="grid md:grid-cols-3 gap-4">
            {paidBundles.filter(b => sem === 'All' || String(b.semester) === sem).map(b => (
              <div key={b.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0 overflow-hidden">
                <Cover item={b} />
                <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0"><span className="text-2xl font-extrabold">{inr(b.price)}</span>{b.original_price && <s className="text-slate-400">{inr(b.original_price)}</s>}</div>
                {(() => { const access = bundleAccess(b); const contents = bundleContents(b); const value = bundleValue(b); return <div className="mt-2 text-xs font-bold text-slate-500"><p>{contents.length} included note{contents.length === 1 ? '' : 's'}{value > Number(b.price) ? ` · Separate total ${inr(value)} · Save ${inr(value - Number(b.price))}` : ''}</p>{!!contents.length && <p className="mt-1 font-semibold line-clamp-2">Includes: {contents.map(x => cleanDisplayTitle(x.title)).join(', ')}</p>}<p className="mt-1">{access.unlocked ? '✅ Bundle notes unlocked in My Downloads' : bundleFileReady(b) ? `🔒 Bundle notes locked${access.total ? ` (${access.owned}/${access.total} owned)` : ''} — unlock after purchase + admin approval` : '⏳ Bundle files coming soon · Not ready to buy'}</p></div>; })()}
                <button disabled={!bundleFileReady(b) || bundleAccess(b).unlocked || pendingItemIds.has(b.id) || cart.includes(b.id)} onClick={() => addToCart(b.id)} className="mt-3 w-full bg-violet-600 text-white py-2.5 rounded-full font-bold disabled:opacity-50">{bundleAccess(b).unlocked ? 'Owned' : pendingItemIds.has(b.id) ? 'Pending Approval' : !bundleFileReady(b) ? 'Coming Soon' : cart.includes(b.id) ? 'In Cart' : 'Add Bundle to Cart'}</button>
              </div>
            ))}
          </div>
        </>)}

        {page === 'library' && (<>
          {/* Mobile: heading gets its own row (never squeezed/wrapped by the
              pill + Share); pill and Share stack on the row below. */}
          <div className="flex flex-col gap-3 pt-6 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="flex items-center gap-3 min-w-0">
              <button onClick={()=>navigate('home')} aria-label="Back" className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black">←</button>
              <h2 className="shrink-0 whitespace-nowrap [overflow-wrap:normal] text-2xl sm:text-3xl font-black leading-tight">{section==='pyq'?'PYQs':section==='notes'?'Notes':'Micro Projects'}</h2>
            </div>
            <div className="flex items-center justify-between gap-2 sm:ml-auto sm:justify-end">
              <span className="shrink-0 whitespace-nowrap text-xs sm:text-sm font-bold text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-full">Free for logged-in students</span>
              <button onClick={() => shareResources()} className="shrink-0 whitespace-nowrap px-5 py-2.5 rounded-full bg-gradient-to-r from-pink-500 to-violet-600 text-white font-extrabold">🔗 Share</button>
            </div>
          </div>
          <p className="text-slate-600 mt-2">Search by board, year and semester — all material is accessible after login.</p>
          {section === 'notes' && (
            <section className="mt-5 bg-gradient-to-r from-violet-800 via-violet-600 to-fuchsia-600 rounded-3xl p-4 sm:p-5 text-white shadow-soft">
              <div className="flex items-center gap-2 min-w-0"><h3 className="flex-1 min-w-0 text-lg sm:text-xl font-black">👑 Premium Paid Notes</h3><button onClick={() => navigate('browse')} className="ml-auto shrink-0 whitespace-nowrap text-sm font-extrabold bg-white/15 px-3 py-1.5 rounded-full">View All →</button></div>
              <div className="flex gap-3 overflow-x-auto no-scrollbar mt-3 pb-1">
                {paidProducts.map(p => (
                  <div key={p.id} className="shrink-0 w-52 bg-white text-violet-950 rounded-3xl p-3">
                    <div className="text-3xl">{p.emoji || '📚'}</div>
                    <b className="block mt-1 leading-tight line-clamp-2">{cleanDisplayTitle(p.title)}</b>
                    <span className="text-xs text-slate-500">{p.board} · Sem {p.semester} · {p.type}</span>
                    <div className="flex items-center gap-2 mt-2"><b>{inr(p.price)}</b>{p.original_price && <s className="text-slate-400 text-sm">{inr(p.original_price)}</s>}</div>
                    <button onClick={() => addToCart(p.id)} className="mt-2 w-full bg-violet-600 text-white py-2 rounded-full font-bold text-sm">Add to Cart</button>
                  </div>
                ))}
              </div>
            </section>
          )}
          <div className="flex gap-2 overflow-x-auto no-scrollbar mt-5 pb-1 w-full max-w-none">
            {resourceSections.map(s => (
              <button key={s.key} onClick={() => { if (s.key !== section) { setResources([]); setResourcesSection(null); setResTotal(0); setResLoading(true); } changeSection(s.key); }} className={`shrink-0 whitespace-nowrap px-4 sm:px-5 py-2.5 rounded-full font-bold ${section === s.key ? 'bg-violet-600 text-white' : 'bg-white border'}`}>{s.emoji} {s.title} ({resCounts[s.key] == null ? '…' : resCounts[s.key].toLocaleString('en-IN')})</button>
            ))}
          </div>
          {section==='pyq' && <div className="grid grid-cols-3 gap-1 bg-violet-100 p-1 rounded-full mt-4 w-full max-w-none sm:max-w-md">{['DBATU','MSBTE','All'].map(b=><button key={b} onClick={()=>setResBoard(b)} className={`min-w-0 px-1 py-2.5 rounded-full font-extrabold text-sm ${resBoard===b?'bg-violet-700 text-white shadow':'text-violet-800'}`}>{b}</button>)}</div>}
          {section==='notes' && <div className="grid grid-cols-2 gap-1 bg-violet-100 p-1 rounded-full mt-4 w-full max-w-none sm:max-w-md">{[['subject','Subject-wise'],['unit','Unit-wise']].map(([k,label])=><button key={k} onClick={()=>{setNotesMode(k); if(k==='unit') setResSort('sem');}} className={`min-w-0 px-1 py-2.5 rounded-full font-extrabold text-sm ${notesMode===k?'bg-violet-700 text-white shadow':'text-violet-800'}`}>{label}</button>)}</div>}
          {section==='notes' && notesMode==='unit' && <div className="flex gap-2 overflow-x-auto no-scrollbar mt-3 pb-1">{['All Units','Unit 1','Unit 2','Unit 3','Unit 4','Unit 5','Unit 6'].map(u=><button key={u} onClick={()=>setQuery(u==='All Units'?'':u)} className={`shrink-0 px-4 py-2 rounded-full font-bold text-sm ${query===u?'bg-violet-700 text-white':'bg-white border border-violet-100'}`}>{u}</button>)}</div>}
          {section==='micro' && <div className="flex gap-2 overflow-x-auto no-scrollbar mt-4 pb-1">{['All','CSE','IT','AIML','EXTC'].map(b=><button key={b} onClick={()=>{setMicroBranch(b); setQuery(b==='All'?'':b==='CSE'?'Computer':b==='IT'?'Information Technology':b);}} className={`shrink-0 px-5 py-2.5 rounded-full font-extrabold text-sm ${microBranch===b?'bg-violet-700 text-white':'bg-white border border-violet-100'}`}>{b}</button>)}</div>}
          {renderSmartSearch({ context: 'library', label: 'Search free resources', placeholder: section==='notes'?'Search subjects or notes…':section==='micro'?'Search projects…':'Search subject, paper, year… e.g. DSA, Summer 2024', className: 'mt-4', inputClassName: 'py-3.5' })}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-3 w-full max-w-none">
            {[['Board', resBoard, setResBoard, ['DBATU', 'MSBTE', ...resOptions.board]],
              ['Semester', resSem, setResSem, ['1', '2', '3', '4', '5', '6', '7', '8']],
              ['Session', resSession, setResSession, ['Summer', 'Winter', ...resOptions.session]],
              ['Year', resYear, setResYear, [...Array.from({ length: 12 }, (_, i) => String(2026 - i)), ...resOptions.year]]]
              .map(([label, val, setter, opts]) => (
              <select key={label} aria-label={label} value={val} onChange={e => setter(e.target.value)} className="border rounded-full px-4 py-2 bg-white font-semibold w-full sm:w-auto">
                <option value="All">{label}: All</option>
                {[...new Set([val, ...opts].filter(v => v && v !== 'All'))].map(o => <option key={o} value={o}>{label}: {o}</option>)}
              </select>
            ))}
            <select aria-label="Sort" value={resSort} onChange={e => setResSort(e.target.value)} className="border rounded-full px-4 py-2 bg-white font-semibold w-full sm:w-auto">
              <option value="newest">Sort: Newest</option>
              <option value="title">Sort: Title A–Z</option>
              <option value="year">Sort: Year (new first)</option>
              <option value="sem">Sort: Semester</option>
            </select>
            <button onClick={clearResFilters} className="px-4 py-2 rounded-full bg-pink-100 font-bold w-full sm:w-auto">Clear All</button>
          </div>
          <p className="text-sm font-semibold text-slate-500 mt-4">
            {resourcesPending && !visibleResources.length ? 'Loading free resources…'
              : `Showing ${visibleResources.length.toLocaleString('en-IN')} of ${visibleResTotal.toLocaleString('en-IN')} free files`}
          </p>
          <div key={section} className="stagger mt-3 space-y-2 w-full max-w-none" aria-busy={resourcesPending && !visibleResources.length}>
            {resourcesPending && !visibleResources.length && Array.from({ length: 4 }, (_, i) => (
              <div key={`resource-skeleton-${i}`} aria-hidden="true" className="bg-white rounded-3xl p-4 shadow-sm border border-violet-50 flex gap-3 w-full max-w-none min-w-0 overflow-hidden skeleton-card">
                <div className="w-12 h-14 shrink-0 rounded-2xl bg-red-50" />
                <div className="flex-1 min-w-0">
                  <div className="h-4 w-3/4 max-w-full rounded-full bg-violet-100" />
                  <div className="h-3 w-1/2 max-w-full rounded-full bg-slate-100 mt-2" />
                  <div className="flex gap-2 mt-3">
                    <div className="h-9 flex-1 sm:flex-none sm:w-28 rounded-full bg-violet-100" />
                    <div className="h-9 flex-1 sm:flex-none sm:w-32 rounded-full bg-violet-200" />
                    <div className="hidden min-[430px]:block h-9 w-24 rounded-full bg-slate-100" />
                  </div>
                </div>
              </div>
            ))}
            {visibleResources.map(r => (
              <div key={r.id} className="bg-white rounded-3xl p-4 shadow-sm border border-violet-50 flex gap-3 w-full max-w-none min-w-0 overflow-hidden">
                <button type="button" onClick={()=>setResourceDetail(r)} className="single-tap w-12 h-14 shrink-0 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</button>
                <div className="flex-1 min-w-0 max-w-full">
                  <button type="button" onClick={()=>setResourceDetail(r)} className="single-tap block max-w-full min-w-0 font-extrabold leading-snug text-left break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(r.title)}</button>
                  <div className="max-w-full break-words [overflow-wrap:anywhere] line-clamp-3 text-sm text-slate-500 mt-1">{[cleanDisplaySubject(r.subject,r.title), r.board, r.semester ? `Sem ${r.semester}` : '', r.session, r.academic_year, r.unit, r.department, r.size_bytes ? `${(r.size_bytes/1048576).toFixed(1)} MB` : ''].filter(Boolean).join(' · ')}</div>
                  <div className="exact-resource-pills"><span>{section==='pyq'?'PYQs':section==='notes'?'Notes':'Projects'}</span><span className="exact-free">Free</span></div><div className="exact-resource-actions flex flex-wrap gap-2 mt-3">
                    <button type="button" disabled={!!resourceFileBusy} {...resourcePrefetchProps(r)} onClick={()=>openResourceFile(r,'preview')} className="single-tap inline-flex flex-1 sm:flex-none items-center justify-center max-w-full px-4 py-2.5 min-h-[44px] rounded-full bg-violet-100 text-violet-800 font-bold text-sm text-center disabled:opacity-40">{resourceFileBusy===`${r.id}:preview`?'Opening…':'👀 Preview'}</button>
                    <button type="button" disabled={!!resourceFileBusy} onClick={()=>openResourceFile(r,'download')} className="single-tap inline-flex flex-1 sm:flex-none items-center justify-center max-w-full px-4 py-2.5 min-h-[44px] rounded-full bg-violet-700 text-white font-bold text-sm text-center disabled:opacity-40">{resourceFileBusy===`${r.id}:download`?'Downloading…':'↓ Download'}</button>
                    <button type="button" onClick={()=>toggleSavedResource(r)} className="single-tap flex-1 sm:flex-none max-w-full px-4 py-2.5 min-h-[44px] rounded-full bg-violet-50 font-bold text-sm text-center">{savedResources.some(x=>x.id===r.id)?'🔖 Saved':'🔖 Save'}</button>
                    <button type="button" onClick={() => shareResources(r.title)} className="single-tap flex-1 sm:flex-none max-w-full px-4 py-2.5 min-h-[44px] rounded-full bg-pink-100 font-bold text-sm text-center">🔗 Share</button>
                  </div>
                </div>
              </div>
            ))}
            {!visibleResources.length && !resourcesPending && (
              <div className="bg-white rounded-3xl p-8 text-center text-slate-500">
                {visibleResTotal === 0 && !query && resBoard === 'All' && resSem === 'All' && resSession === 'All' && resYear === 'All'
                  ? (isAdmin ? <>Resources load from Supabase after the Drive sync runs (Admin → Drive Sync, or <code>npm run drive:sync</code>). {Object.values(resCounts).every(v => v != null) ? `${Object.values(resCounts).reduce((a, b) => a + b, 0).toLocaleString('en-IN')} files are currently imported.` : 'Check the Resources tab for live imported counts.'}</> : 'Resources are being added. Please check back shortly.')
                  : <>No free files match your search. <button onClick={clearResFilters} className="text-violet-600 font-bold">Clear search &amp; filters</button></>}
              </div>
            )}
          </div>
          {visibleResources.length < visibleResTotal && (
            <button disabled={resLoading} onClick={() => loadResources(visibleResources.length)}
              className="w-full sm:w-auto mx-auto block mt-6 px-8 py-3 rounded-full bg-gradient-to-r from-pink-500 to-violet-600 text-white font-extrabold disabled:opacity-40">
              {resLoading ? 'Loading…' : `Load More (${(visibleResTotal - visibleResources.length).toLocaleString('en-IN')} remaining)`}
            </button>
          )}
        </>)}

        {page === 'cart' && (
          <section className="py-8 w-full max-w-none md:max-w-2xl mx-auto">
            <h2 className="text-3xl font-extrabold mb-4">Your Cart</h2>
            {cartItems.map(p => (
              <div key={p.id} className="bg-white rounded-2xl p-4 mb-2 flex items-center gap-3 shadow-sm max-w-full min-w-0 overflow-hidden">
                <span className="text-2xl shrink-0">{p.emoji}</span><span className="flex-1 min-w-0 max-w-full font-bold break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(p.title)}</span><b className="shrink-0">{inr(p.price)}</b>
                <button onClick={() => updateCart(cart.filter(id => id !== p.id))} className="shrink-0 whitespace-nowrap text-pink-600 font-bold">Remove</button>
              </div>
            ))}
            {!cartItems.length && <p className="text-slate-500">Cart is empty.</p>}
            <div className="flex gap-2 mt-4">
              <input aria-label="Coupon code" value={coupon} onChange={e => { setCoupon(e.target.value.toUpperCase()); }} placeholder="Coupon code (if admin gave you one)" className="flex-1 min-w-0 border rounded-full px-4 py-2.5 bg-white" />
              <button type="button" disabled={quoteBusy || !cartItems.length} onClick={async () => { const code = coupon.trim().toUpperCase(); setAppliedCouponCode(code); const q = await refreshCartQuote(code); setMsg(!code ? 'Coupon cleared.' : q?.couponValid ? '✅ Coupon applied. Server-verified total updated.' : 'Coupon is not valid for this cart.'); }} className="shrink-0 px-5 rounded-full bg-violet-700 text-white font-extrabold disabled:opacity-40">{quoteBusy ? 'Checking…' : 'Apply'}</button>
              {!!appliedCouponCode && <button type="button" onClick={() => { setCoupon(''); setAppliedCouponCode(''); }} className="shrink-0 px-4 rounded-full bg-pink-100 font-extrabold">Clear</button>}
            </div>
            {!!cartItems.length && <p className={`text-xs font-semibold mt-2 ${quoteReady ? 'text-emerald-700' : 'text-amber-700'}`}>{quoteBusy ? 'Verifying price with server…' : quoteReady ? '✅ Price verified by server before payment.' : (quoteForCart?.errors?.[0] || 'Price verification is required before paying.')}</p>}
            <button type="button" disabled={!cart.length} onClick={() => { updateCart([]); setCoupon(''); setAppliedCouponCode(''); setCartQuote(null); }} className="mt-3 text-sm font-extrabold text-pink-700 disabled:opacity-40">Clear Cart</button>
            <div className="bg-white rounded-3xl p-5 mt-4 shadow-soft space-y-1 font-semibold">
              <div className="flex justify-between gap-3"><span>Subtotal</span><span className="shrink-0">{inr(subtotal)}</span></div>
              {discount > 0 && appliedCouponCode && <div className="flex justify-between gap-3 text-emerald-600"><span className="min-w-0 break-words">{appliedCouponCode} discount</span><span className="shrink-0">−{inr(discount)}</span></div>}
              <div className="flex justify-between gap-3 text-xl font-extrabold"><span>Total</span><span className="shrink-0">{inr(total)}</span></div>
              <p className="text-xs text-slate-500 text-center">Manual UPI payment · Admin approval · Paid files open view-only inside StudyHub.</p>
            </div>
            {cartItems.length > 0 && !quoteReady && user ? (<div className="bg-amber-50 border border-amber-200 rounded-3xl p-5 mt-4 text-center"><b>Price verification required</b><p className="text-sm text-slate-600 mt-1">Do not pay yet. We must verify items, file readiness and coupon on the server first.</p><button type="button" disabled={quoteBusy} onClick={() => refreshCartQuote(appliedCouponCode)} className="mt-4 bg-violet-700 text-white px-6 py-3 rounded-full font-extrabold disabled:opacity-40">{quoteBusy ? 'Verifying…' : 'Verify Price'}</button></div>) : cartItems.length > 0 && (!user ? (
              <div className="bg-white rounded-3xl p-5 mt-4 shadow-soft text-center">
                <p className="font-bold mb-3">Please log in first so purchases bind to your account.</p>
                <button onClick={() => navigate('login')} className="bg-violet-600 text-white px-8 py-3 rounded-full font-extrabold">Login to Pay</button>
              </div>
            ) : (
              <form onSubmit={submitManualPayment} className="bg-white rounded-3xl p-5 mt-4 shadow-soft">
                <h3 className="text-xl font-extrabold text-center">Pay {inr(total)} via UPI</h3>
                <p className="text-sm text-slate-600 text-center mt-1">Scan with PhonePe, Google Pay, Paytm or any UPI app and pay the <b>exact amount {inr(total)}</b>.</p>
                <img src={PAYMENT_QR_DATA_URI} alt={`PhonePe UPI QR — payee ${PAYMENT_PAYEE}`} className="w-64 max-w-full mx-auto mt-4 rounded-2xl" />
                <p className="text-center font-bold mt-2">Payee: {PAYMENT_PAYEE}</p>
                <ol className="text-sm text-slate-600 list-decimal ml-5 mt-3 space-y-1">
                  <li>Pay {inr(total)} to the QR above.</li>
                  <li>Copy the UTR / transaction ID from your UPI app.</li>
                  <li>Submit it below — admin will verify and approve.</li>
                  <li>After approval, files unlock in My Profile (view-only).</li>
                </ol>
                <label className="block mt-4 font-bold text-sm">UTR / Transaction ID *</label>
                <input required aria-label="UTR or transaction ID" value={payForm.utr} onChange={e => setPayForm({ ...payForm, utr: e.target.value })} placeholder="12-digit UTR, e.g. 412345678901" inputMode="numeric" pattern="[0-9]{12}" maxLength={12} className="w-full border rounded-full px-4 py-3 mt-1" autoComplete="off" />
                <label className="block mt-3 font-bold text-sm">Payment screenshot * (required, max 5 MB)</label>
                <input aria-label="Upload payment screenshot" required type="file" accept="image/jpeg,image/png,image/webp" onChange={e => setProofFile(e.target.files?.[0] || null)} className="w-full border rounded-full px-4 py-2.5 mt-1 bg-white" />
                <div className="grid md:grid-cols-2 gap-3 mt-3">
                  <div>
                    <label className="block font-bold text-sm mb-1">Your name *</label>
                    <input required aria-label="Payer full name" minLength={2} value={payForm.payerName} onChange={e => setPayForm({ ...payForm, payerName: e.target.value })} placeholder="Full name" autoComplete="name" className="w-full border rounded-full px-4 py-3" />
                  </div>
                  <div>
                    <label className="block font-bold text-sm mb-1">Phone / WhatsApp *</label>
                    <input required aria-label="Payer phone or WhatsApp number" type="tel" inputMode="tel" value={payForm.payerPhone} onChange={e => setPayForm({ ...payForm, payerPhone: e.target.value })} placeholder="10-digit mobile number" autoComplete="tel" className="w-full border rounded-full px-4 py-3" />
                  </div>
                </div>
                {payError && <p role="alert" className="mt-4 rounded-2xl bg-pink-50 border border-pink-200 text-pink-900 font-bold text-sm p-3 text-center">{payError}</p>}
                <button disabled={submitting} className="w-full mt-4 bg-gradient-to-r from-pink-500 to-violet-600 text-white py-3 rounded-full font-extrabold disabled:opacity-40">
                  {submitting ? 'Submitting…' : `I Paid ${inr(total)} — Submit for Approval`}
                </button>
                <p className="text-xs text-slate-500 text-center mt-2">Wrong amount or fake UTR will be rejected. Help: Telegram @StudyHubOwner</p>
              </form>
            ))}
          </section>
        )}

        {(page === 'privacy' || page === 'terms') && (
          <section className="py-6 w-full max-w-none sm:max-w-2xl mx-auto">
            <div className="bg-white rounded-[2rem] shadow-soft p-6 sm:p-8">
              <h2 className="text-2xl sm:text-3xl font-black text-violet-950">{page === 'privacy' ? 'Privacy & Security Policy' : 'Terms of Service'}</h2>
              <div className="text-sm sm:text-base text-slate-600 space-y-3 mt-4 leading-relaxed">
                {page === 'privacy' ? <PrivacyPolicyContent /> : <>
                  <p>StudyHub material is for your personal study use. Do not share your account, paid notes/files, downloaded copies, or screenshots/photos of paid pages with others.</p>
                  <p>Free PYQs, notes and micro projects are for signed-in, non-suspended students. Paid access unlocks only after payment verification, admin approval and purchase activation on your account.</p>
                  <p>Abusive doubts, spam or misuse may lead to account suspension. Support: Telegram @StudyHubOwner.</p>
                </>}
              </div>
            </div>
          </section>
        )}

        {page === 'quiz' && (
          <section className="py-6 w-full max-w-none min-w-0 overflow-x-hidden">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 w-full min-w-0">
              <div className="min-w-0 flex-1">
                <h2 className="text-3xl sm:text-4xl font-black text-violet-950">Daily Quiz</h2>
                <p className="exact-page-subtitle">DBATU-affiliated B.Tech departments, Years 1–4 and Semesters 1–8. Each published subject has exactly 50 verified MCQs; every attempt draws 20 random questions.</p>
              </div>
              <div className="exact-stat-grid"><div><b>🔥 {myQuizStreak}</b><span>Day Streak</span></div><div><b>{totalRewardPoints}</b><span>Total Points</span></div><div><b>{quizAttempts[0]?.score ?? '—'}</b><span>Last Score</span></div></div>
            </div>
            {quizNeedsMigration && isAdmin && <p className="mt-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-4 text-sm font-semibold">Quiz attempts could not be refreshed. Please check the DBATU quiz database setup and refresh.</p>}

            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4 mt-5 items-start w-full min-w-0">
              <Suspense fallback={<div role="status" className="p-8 text-center font-extrabold text-violet-800">Loading quiz…</div>}><DbatuQuiz key={user?.id || 'guest'} supabase={supabase} user={user} isAdmin={isAdmin} setMsg={setMsg} accountId={user?.id || ''} onAttemptSaved={async payload => { if (!payload?.userId || payload.userId === user?.id) { await loadQuiz(); await loadRewardsSummary(); } }} onPointsChanged={async payload => { if (!payload?.userId || payload.userId === user?.id) { await loadQuiz(); await loadRewardsSummary(); } }} /></Suspense>

              <aside className="space-y-4 w-full min-w-0 max-w-full overflow-hidden">
                <div className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-5 w-full min-w-0 overflow-hidden">
                  <h3 className="text-xl font-black">🏆 Leaderboard</h3>
                  <div className="space-y-2 mt-3">
                    {(quizLeaderboard.length ? quizLeaderboard : [{ display_name: displayName, total_score: quizAttempts.reduce((a, x) => a + Number(x.score || 0), 0), attempts: quizAttempts.length }]).map((row, i) => (
                      <div key={i} className="flex items-center gap-3 bg-violet-50/70 rounded-2xl px-4 py-3 min-w-0">
                        <b className="w-7 shrink-0">{['🥇', '🥈', '🥉'][i] || `#${i + 1}`}</b>
                        <span className="flex-1 min-w-0 font-bold truncate">{row.display_name}</span>
                        <span className="hidden min-[430px]:inline shrink-0 text-xs font-bold text-slate-500">{row.attempts} attempt(s)</span>
                        <b className="shrink-0 whitespace-nowrap text-violet-700">{row.total_score} pts</b>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-5 w-full min-w-0 overflow-hidden">
                  <h3 className="text-xl font-black">📈 My Recent Attempts</h3>
                  <div className="space-y-2 mt-3">
                    {quizAttempts.slice(0, 8).map(a => (
                      <div key={a.id} className="flex items-center gap-2 text-sm font-semibold bg-slate-50 rounded-2xl px-4 py-2.5">
                        <span className="flex-1 min-w-0 truncate">{[a.department, a.semester ? `Sem ${a.semester}` : '', a.subject || a.mode].filter(Boolean).join(' · ')}</span>
                        <span className="hidden min-[430px]:inline shrink-0 text-slate-400">{fmtDate(a.quiz_date || a.created_at)}</span>
                        <b className="shrink-0 whitespace-nowrap text-violet-700">{a.score}/{a.total}</b>
                      </div>
                    ))}
                    {!quizAttempts.length && <p className="text-sm text-slate-500">No attempts yet — play today's quiz to start your streak 🔥</p>}
                  </div>
                </div>
              </aside>
            </div>
          </section>
        )}


        {page === 'predictor' && (
          <section className="py-6 w-full max-w-none min-w-0 overflow-x-hidden">
            <div className="rounded-[2rem] p-5 sm:p-7 text-white bg-gradient-to-r from-violet-900 via-violet-700 to-fuchsia-600 shadow-soft relative overflow-hidden">
              <div aria-hidden="true" className="absolute -right-8 -top-10 text-[9rem] opacity-15 select-none">🔮</div>
              <div className="relative min-w-0">
                <span className="inline-flex px-3 py-1 rounded-full bg-white/15 text-xs font-black tracking-wide">PREDICTION · PYQ PATTERN</span>
                <h2 className="text-3xl sm:text-4xl font-black mt-3 leading-tight">🔮 Important Questions Predictor</h2>
                <p className="text-violet-100 mt-2 max-w-2xl">Choose your department, semester, board and subject. StudyHub ranks likely important topics from previous-year paper patterns so you revise high-value topics first.</p>
                <p className="mt-3 inline-flex rounded-2xl bg-amber-300/20 border border-amber-200/40 px-3 py-2 text-sm font-bold text-amber-50">⚠️ Prediction only — not guaranteed. Always revise the full syllabus and your teacher’s guidance.</p>
              </div>
            </div>

            <div className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4 w-full min-w-0">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
                <label className="min-w-0"><span className="block text-sm font-black text-violet-950 mb-1.5">Department</span>
                  <select aria-label="Predictor department" value={predDepartment} onChange={e => setPredDepartment(e.target.value)} className="w-full min-w-0 border border-violet-100 rounded-2xl px-3 py-3 bg-violet-50/60 font-bold">
                    {QUIZ_DEPARTMENTS.map(d => <option key={d} value={d}>{QUIZ_CATALOG[d].name}</option>)}
                  </select></label>
                <label className="min-w-0"><span className="block text-sm font-black text-violet-950 mb-1.5">Semester</span>
                  <select aria-label="Predictor semester" value={predSemester} onChange={e => setPredSemester(e.target.value)} className="w-full min-w-0 border border-violet-100 rounded-2xl px-3 py-3 bg-violet-50/60 font-bold">
                    {[1,2,3,4,5,6,7,8].map(x => <option key={x} value={x}>Semester {x}</option>)}
                  </select></label>
                <label className="min-w-0"><span className="block text-sm font-black text-violet-950 mb-1.5">Board</span>
                  <select aria-label="Predictor board" value={predBoard} onChange={e => setPredBoard(e.target.value)} className="w-full min-w-0 border border-violet-100 rounded-2xl px-3 py-3 bg-violet-50/60 font-bold">
                    {['All','MSBTE','DBATU'].map(x => <option key={x} value={x}>{x === 'All' ? 'All Boards' : x}</option>)}
                  </select></label>
                <label className="min-w-0"><span className="block text-sm font-black text-violet-950 mb-1.5">Subject</span>
                  <select aria-label="Predictor subject" value={predSubject} onChange={e => setPredSubject(e.target.value)} className="w-full min-w-0 border border-violet-100 rounded-2xl px-3 py-3 bg-violet-50/60 font-bold">
                    {quizSubjectsFor(predDepartment, predSemester).map(subject => <option key={subject} value={subject}>{subject}</option>)}
                  </select></label>
              </div>
              <input aria-label="Search predictor subject" value={predSubjectSearch} onChange={e => setPredSubjectSearch(e.target.value)}
                placeholder="🔍 Search another subject in this semester…"
                className="w-full min-w-0 border border-violet-100 rounded-full px-5 py-3.5 bg-white mt-4 font-semibold outline-none focus:ring-4 focus:ring-violet-100" />
              {predSubjectSearch.trim() && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {quizSubjectsFor(predDepartment, predSemester)
                    .filter(subject => subject.toLowerCase().includes(predSubjectSearch.trim().toLowerCase()))
                    .map(subject => (
                      <button key={subject} type="button" onClick={() => { setPredSubject(subject); setPredSubjectSearch(''); }}
                        className={`px-4 py-2 rounded-full font-bold text-sm ${predSubject === subject ? 'bg-violet-700 text-white' : 'bg-violet-50 text-violet-800'}`}>{subject}</button>
                    ))}
                  {!quizSubjectsFor(predDepartment, predSemester).some(subject => subject.toLowerCase().includes(predSubjectSearch.trim().toLowerCase())) &&
                    <span className="text-sm font-semibold text-slate-500">No subject found in this department/semester.</span>}
                </div>
              )}
              <div className="flex flex-wrap gap-2 mt-4">
                <button type="button" disabled={predictionLoading} onClick={loadPrediction}
                  className="flex-1 sm:flex-none px-7 py-3.5 rounded-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-black shadow-soft disabled:opacity-50">
                  {predictionLoading ? 'Analysing PYQs…' : '🔮 Predict Important Questions'}
                </button>
                <button type="button" onClick={() => { setQuery(predSubject); setResSem(String(predSemester)); setResBoard(predBoard); goLibrary('pyq'); }}
                  className="flex-1 sm:flex-none px-6 py-3.5 rounded-full bg-violet-100 text-violet-800 font-black">📝 Open PYQs</button>
                <button type="button" onClick={() => { setQuery(predSubject); setResSem(String(predSemester)); goLibrary('notes'); }}
                  className="flex-1 sm:flex-none px-6 py-3.5 rounded-full bg-pink-100 text-pink-800 font-black">📚 Open Notes</button>
              </div>
            </div>

            {predictionLoading && !prediction && <p role="status" aria-live="polite" className="loading-state mt-5">Analysing previous-year papers…</p>}
            {prediction && (
              <>
                <div className="flex flex-wrap items-center gap-2 mt-6 min-w-0">
                  <h3 className="text-xl sm:text-2xl font-black text-violet-950 min-w-0 break-words">Predicted topics · {prediction.subject}</h3>
                  <span className={`px-3 py-1.5 rounded-full text-xs font-black ${prediction.source === 'pyq-frequency' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                    {prediction.source === 'pyq-frequency'
                      ? `Based on ${prediction.paperCount} matching PYQ file(s)${prediction.years.length ? ` · ${prediction.years.slice(0, 4).join(', ')}` : ''}`
                      : 'Sample pattern — not enough matching PYQ metadata yet'}
                  </span>
                </div>
                <p className="text-sm text-slate-500 mt-1">Confidence shows revision priority from paper pattern/sample topics. It is a study guide, not an exam guarantee.</p>
                <div className="stagger grid md:grid-cols-2 gap-3 sm:gap-4 mt-4">
                  {prediction.topics.map((item, index) => (
                    <article key={item.topic} className="bg-white rounded-[1.75rem] shadow-sm border border-violet-50 p-4 sm:p-5 min-w-0 overflow-hidden">
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="w-11 h-11 shrink-0 rounded-2xl bg-gradient-to-br from-violet-700 to-fuchsia-600 text-white grid place-items-center font-black">#{index + 1}</span>
                        <div className="flex-1 min-w-0">
                          <h4 className="font-black text-violet-950 leading-snug break-words">{item.topic}</h4>
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-black ${item.priority === 'High' ? 'bg-pink-100 text-pink-700' : item.priority === 'Medium' ? 'bg-amber-100 text-amber-800' : 'bg-violet-100 text-violet-800'}`}>{item.priority} priority</span>
                            {item.appearances != null && <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-black">Seen in {item.appearances} paper file(s)</span>}
                            {item.years.length > 0 && <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-xs font-black">{item.years.slice(0, 3).join(' · ')}</span>}
                          </div>
                        </div>
                        <b className="shrink-0 text-violet-700">{item.confidence}%</b>
                      </div>
                      <div className="h-2.5 rounded-full bg-violet-100 mt-4 overflow-hidden" aria-label={`Confidence ${item.confidence} percent`}>
                        <div className="reward-progress h-full rounded-full bg-gradient-to-r from-violet-700 via-fuchsia-500 to-pink-500" style={{ width: `${item.confidence}%` }} />
                      </div>
                      <p className="mt-3 text-sm font-semibold text-slate-600 bg-violet-50/70 rounded-2xl px-4 py-3 break-words"><b className="text-violet-900">Likely question:</b> {item.question}</p>
                    </article>
                  ))}
                </div>
                <div className="grid sm:grid-cols-2 gap-3 mt-4">
                  <button type="button" onClick={() => navigate('quiz')}
                    className="px-6 py-4 rounded-3xl bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-black shadow-soft">🎯 Practice 20 MCQs on {predSubject}</button>
                  <button type="button" onClick={() => { setDoubtForm(prev => ({ ...prev, subject: DOUBT_SUBJECTS.includes(predSubject) ? predSubject : 'Other', semester: Number(predSemester), title: `Important topics in ${predSubject}?` })); navigate('doubts'); }}
                    className="px-6 py-4 rounded-3xl bg-white border border-violet-100 text-violet-800 font-black shadow-sm">🙋 Ask a Doubt on this Subject</button>
                </div>
              </>
            )}
          </section>
        )}

        {page === 'rewards' && (
          <section className="py-6 w-full max-w-none md:max-w-4xl mx-auto min-w-0 overflow-x-hidden">
            <div className="rounded-[2rem] p-5 sm:p-7 text-white bg-gradient-to-r from-orange-500 via-pink-500 to-violet-700 shadow-soft relative overflow-hidden">
              <div aria-hidden="true" className="absolute -right-6 -top-10 text-[9rem] opacity-15 select-none">🎁</div>
              <div className="relative min-w-0">
                <span className="inline-flex px-3 py-1 rounded-full bg-white/15 text-xs font-black tracking-wide">STREAK · REFERRAL · INVITE</span>
                <h2 className="text-3xl sm:text-4xl font-black mt-3 leading-tight">🎁 Rewards &amp; Invite Friends</h2>
                <p className="text-pink-50 mt-2">Learn daily, invite friends, earn points and unlock reward milestones.</p>
                <div className="grid grid-cols-3 gap-2 sm:gap-3 mt-5 text-center">
                  {[['🔥', `${myStreak.current} day`, 'Current streak'], ['⭐', totalRewardPoints, 'Reward points'], ['👥', referral.friends, 'Friends joined']].map(([icon, value, label]) => (
                    <div key={label} className="bg-white/15 rounded-3xl px-2 py-4 min-w-0">
                      <div className="text-2xl">{icon}</div><b className="block text-lg sm:text-2xl leading-tight break-words">{value}</b>
                      <span className="block text-[11px] sm:text-xs font-bold text-pink-50">{label}</span>
                    </div>
                  ))}
                </div>
                {rewardsLoading && <p className="text-sm font-bold mt-3">Refreshing your rewards…</p>}
                {rewardsNeedsMigration && isAdmin && <p className="mt-3 bg-amber-300/20 border border-amber-200/40 rounded-2xl px-3 py-2 text-sm font-bold">Admin: run migration <code>0013_rewards_referrals_streaks.sql</code> for cross-device streak/referral tracking. Local rewards are active meanwhile.</p>}
              </div>
            </div>

            <div className="grid lg:grid-cols-2 gap-4 mt-4 items-start">
              <article className="bg-white rounded-[2rem] shadow-soft p-5 min-w-0 overflow-hidden">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-12 h-12 shrink-0 rounded-3xl bg-orange-100 grid place-items-center text-2xl">🔥</span>
                  <div className="flex-1 min-w-0"><h3 className="text-xl font-black text-violet-950">Daily Streak Rewards</h3>
                  <p className="text-sm text-slate-500">Login or play Daily Quiz every day. Longest streak: {myStreak.longest} day(s) · Active days: {myStreak.totalDays}</p></div>
                </div>
                <div className="grid grid-cols-7 gap-1.5 mt-5" aria-label="Last 7 days activity">
                  {myStreak.week.map(day => (
                    <div key={day.key} className={`rounded-2xl py-2.5 text-center min-w-0 ${day.active ? 'bg-gradient-to-b from-orange-500 to-pink-500 text-white shadow-sm' : 'bg-violet-50 text-slate-400'} ${day.today ? 'ring-2 ring-violet-500 ring-offset-2' : ''}`}>
                      <span className="block text-[11px] font-black">{day.label}</span>
                      <b className="block leading-tight">{day.active ? '🔥' : day.day}</b>
                    </div>
                  ))}
                </div>
                <p className="text-sm font-bold mt-3">{myStreak.activeToday ? '✅ Today is counted. Great consistency!' : '⏰ Today is not counted yet — play one quiz to protect your streak.'}</p>
                {myStreak.next ? (
                  <div className="mt-4">
                    <div className="flex justify-between gap-3 text-sm font-bold"><span>Next: {myStreak.next.icon} {myStreak.next.title}</span><span>{myStreak.current}/{myStreak.next.days} days</span></div>
                    <div className="h-3 rounded-full bg-violet-100 mt-2 overflow-hidden"><div className="reward-progress h-full rounded-full bg-gradient-to-r from-orange-500 to-pink-500" style={{ width: `${myStreak.percent}%` }} /></div>
                    <p className="text-xs font-semibold text-slate-500 mt-1.5">Unlock {myStreak.next.reward}.</p>
                  </div>
                ) : <p className="mt-4 bg-emerald-50 text-emerald-800 rounded-2xl px-4 py-3 font-black">👑 All streak milestones unlocked. Champion!</p>}
                <div className="grid grid-cols-2 gap-2 mt-4">
                  {STREAK_MILESTONES.map(m => {
                    const unlocked = myStreak.longest >= m.days;
                    return <div key={m.days} className={`rounded-3xl p-3.5 min-w-0 ${unlocked ? 'bg-orange-50 border border-orange-100' : 'bg-slate-50 opacity-70'}`}>
                      <div className="text-2xl">{m.icon}</div><b className="block text-sm mt-1">{m.title} {unlocked ? '✅' : '🔒'}</b>
                      <span className="block text-xs font-semibold text-slate-500">{m.reward}</span>
                    </div>;
                  })}
                </div>
                <button type="button" onClick={() => navigate('quiz')} className="w-full mt-4 px-6 py-3.5 rounded-full bg-gradient-to-r from-orange-500 to-pink-500 text-white font-black shadow-soft">🎯 Play Today’s Quiz</button>
                <p className="text-xs text-slate-500 mt-3">Points: quiz score points + streak milestone bonus ({myStreak.bonusPoints}) + referral points ({referral.points}).</p>
              </article>

              <article className="bg-white rounded-[2rem] shadow-soft p-5 min-w-0 overflow-hidden">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-12 h-12 shrink-0 rounded-3xl bg-fuchsia-100 grid place-items-center text-2xl">🎁</span>
                  <div className="flex-1 min-w-0"><h3 className="text-xl font-black text-violet-950">Referral Rewards</h3>
                  <p className="text-sm text-slate-500">Earn 50 points for every friend who signs up with your code.</p></div>
                </div>
                <div className="mt-4 bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white rounded-3xl p-4">
                  <span className="text-xs font-black tracking-wide text-violet-100">YOUR REFERRAL CODE</span>
                  <div className="flex flex-wrap items-center gap-2 mt-2">
                    <code className="flex-1 min-w-0 bg-white/15 px-4 py-3 rounded-2xl font-black tracking-wide break-all text-center">{myReferralCode}</code>
                    <button type="button" onClick={() => copyText(myReferralCode, '🎁 Referral code copied: ' + myReferralCode)} className="px-5 py-3 rounded-2xl bg-white text-violet-800 font-black">Copy</button>
                  </div>
                  <p className="text-xs text-violet-100 mt-2">Friends can open your invite link — your code fills automatically on Sign Up — or enter it manually.</p>
                </div>
                {referral.next ? (
                  <div className="mt-4">
                    <div className="flex justify-between gap-3 text-sm font-bold"><span>Next: {referral.next.icon} {referral.next.title}</span><span>{referral.friends}/{referral.next.friends} friends</span></div>
                    <div className="h-3 rounded-full bg-violet-100 mt-2 overflow-hidden"><div className="reward-progress h-full rounded-full bg-gradient-to-r from-violet-700 to-fuchsia-500" style={{ width: `${referral.percent}%` }} /></div>
                    <p className="text-xs font-semibold text-slate-500 mt-1.5">{referral.next.friends - referral.friends} more friend(s) to unlock {referral.next.reward}.</p>
                  </div>
                ) : <p className="mt-4 bg-emerald-50 text-emerald-800 rounded-2xl px-4 py-3 font-black">👑 All referral milestones unlocked!</p>}
                <div className="grid grid-cols-2 gap-2 mt-4">
                  {REFERRAL_MILESTONES.map(m => {
                    const unlocked = referral.friends >= m.friends;
                    return <div key={m.friends} className={`rounded-3xl p-3.5 min-w-0 ${unlocked ? 'bg-fuchsia-50 border border-fuchsia-100' : 'bg-slate-50 opacity-70'}`}>
                      <div className="text-2xl">{m.icon}</div><b className="block text-sm mt-1">{m.friends} friend{m.friends > 1 ? 's' : ''} · {m.title} {unlocked ? '✅' : '🔒'}</b>
                      <span className="block text-xs font-semibold text-slate-500">{m.reward}</span>
                    </div>;
                  })}
                </div>
                <div className="mt-4 bg-violet-50 rounded-3xl p-4">
                  <b className="text-violet-950">🏷️ How coupon rewards work</b>
                  <p className="text-sm text-slate-600 mt-1">At 3, 5 and 10 friends, tap “Request Reward Coupon”. Admin verifies your referred sign-ups and sends your personal coupon by notification/Telegram. Coupons are not auto-created, so every discount stays verified and fair.</p>
                  <button type="button" disabled={referral.friends < 3} onClick={requestRewardCoupon}
                    className="w-full mt-3 px-6 py-3 rounded-full bg-violet-700 text-white font-black disabled:opacity-40">
                    {referral.friends >= 3 ? '🏷️ Request Reward Coupon' : `Invite ${3 - referral.friends} more friend(s) for coupon reward`}
                  </button>
                </div>
                <h4 className="font-black mt-5">Recent friends joined</h4>
                <div className="space-y-2 mt-2">
                  {(rewardsSummary?.recent_referrals || []).map((friend, index) => (
                    <div key={`${friend.display_name}-${friend.joined_at}-${index}`} className="flex items-center gap-3 bg-violet-50/70 rounded-2xl px-4 py-3 min-w-0">
                      <span className="w-9 h-9 shrink-0 rounded-full bg-violet-700 text-white grid place-items-center font-black">{initialsOf(friend.display_name, '')}</span>
                      <b className="flex-1 min-w-0 truncate">{friend.display_name}</b>
                      <span className="shrink-0 text-xs font-bold text-slate-500">{fmtDate(friend.joined_at)}</span>
                      <span className="shrink-0 text-xs font-black text-emerald-700">+50 pts</span>
                    </div>
                  ))}
                  {!(rewardsSummary?.recent_referrals || []).length && (
                    <p className="text-sm font-semibold text-slate-500 bg-slate-50 rounded-2xl px-4 py-3">
                      {rewardsNeedsMigration && !isAdmin
                        ? 'No referred friends shown yet. Share your invite below — sign-ups with your code will appear here after tracking is enabled.'
                        : 'No friends have joined with your code yet. Share your invite below to earn your first 50 points.'}
                    </p>
                  )}
                </div>
              </article>
            </div>

            <article className="bg-white rounded-[2rem] shadow-soft p-5 mt-4 min-w-0 overflow-hidden">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-12 h-12 shrink-0 rounded-3xl bg-sky-100 grid place-items-center text-2xl">📣</span>
                <div className="flex-1 min-w-0"><h3 className="text-xl font-black text-violet-950">Share StudyHub &amp; Invite Friends</h3>
                <p className="text-sm text-slate-500">Your invite link includes your referral code automatically.</p></div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 mt-4">
                <input readOnly aria-label="Your StudyHub invite link" value={myInviteLink}
                  onFocus={e => e.currentTarget.select()}
                  className="flex-1 min-w-0 border border-violet-100 rounded-full px-5 py-3.5 bg-violet-50/60 font-semibold text-sm" />
                <button type="button" onClick={() => copyText(myInviteLink, '🔗 Invite link copied — share it with friends.')}
                  className="px-6 py-3.5 rounded-full bg-violet-100 text-violet-800 font-black">Copy Link</button>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mt-3">
                <button type="button" onClick={shareStudyHub} className="px-4 py-3.5 rounded-3xl bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-black shadow-soft">📲 Share</button>
                <button type="button" onClick={shareOnWhatsApp} className="px-4 py-3.5 rounded-3xl bg-emerald-500 text-white font-black shadow-soft">💬 WhatsApp</button>
                <button type="button" onClick={shareOnTelegram} className="px-4 py-3.5 rounded-3xl bg-sky-500 text-white font-black shadow-soft">✈️ Telegram</button>
                <button type="button" onClick={() => copyText(myInviteMessage, '🎁 Invite message copied — paste it anywhere.')} className="px-4 py-3.5 rounded-3xl bg-pink-100 text-pink-800 font-black">📋 Copy Message</button>
              </div>
              <p className="text-xs text-slate-500 mt-3 break-words">Invite message preview: “Join me on StudyHub — notes, PYQs, micro projects, daily quiz and student doubts. Use my referral code {myReferralCode} while signing up.”</p>
            </article>
          </section>
        )}

        {page === 'doubts' && (
          <section className="py-6 w-full max-w-none min-w-0 overflow-x-hidden">
            <h2 className="exact-page-title">Student Doubts</h2><p className="exact-page-subtitle">Ask a doubt — other students and the StudyHub team will answer.</p>
            
            {doubtsNeedsMigration && isAdmin && <p className="mt-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-4 text-sm font-semibold">Admin: run <code>supabase/migrations/0010_quiz_doubts_auth.sql</code> so doubts/answers sync for all students. Doubts are not saved locally.</p>}

            <form onSubmit={askDoubt} className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-5">
              <h3 className="text-[26px] font-black">Ask your doubt</h3><label className="exact-field-label">Subject</label><select aria-label="Subject" value={doubtForm.subject} onChange={e => setDoubtForm({ ...doubtForm, subject: e.target.value })} className="w-full border bg-white font-bold">
                  {DOUBT_SUBJECTS.map(x => <option key={x}>{x}</option>)}
                </select><label className="exact-field-label">Doubt title</label>
              <input required value={doubtForm.title} onChange={e => setDoubtForm({ ...doubtForm, title: e.target.value })}
                placeholder="e.g. I did not understand binary tree traversal" className="w-full border border-violet-100 rounded-2xl px-4 py-3.5 bg-violet-50/50 mt-3 font-semibold" />
              <label className="exact-field-label">Write in detail</label><textarea required rows={3} value={doubtForm.body} onChange={e => setDoubtForm({ ...doubtForm, body: e.target.value })}
                placeholder="What did you not understand, and where are you stuck?..." className="w-full border border-violet-100 rounded-2xl px-4 py-3.5 bg-violet-50/50 mt-3 font-semibold" />
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-3 min-w-0">
                <select aria-label="Board" value={doubtForm.board} onChange={e => setDoubtForm({ ...doubtForm, board: e.target.value })} className="w-full sm:w-auto min-w-0 border rounded-full px-3 sm:px-4 py-2.5 bg-white font-bold">
                  {['Both', 'MSBTE', 'DBATU'].map(x => <option key={x}>{x}</option>)}
                </select>
                <select aria-label="Semester" value={doubtForm.semester} onChange={e => setDoubtForm({ ...doubtForm, semester: e.target.value })} className="w-full sm:w-auto min-w-0 border rounded-full px-3 sm:px-4 py-2.5 bg-white font-bold">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map(x => <option key={x} value={x}>Semester {x}</option>)}
                </select>
                <button className="col-span-2 sm:col-span-1 sm:ml-auto whitespace-nowrap bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-7 py-2.5 rounded-full font-black shadow-soft">Post Doubt →</button>
              </div>
            </form>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-5 min-w-0">
              <input aria-label="Search student doubts" value={doubtSearch} onChange={e => setDoubtSearch(e.target.value)} placeholder="🔍 Search doubts…"
                className="col-span-2 sm:col-span-1 flex-1 min-w-0 border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm font-semibold" />
              {[['Subject', doubtSubject, setDoubtSubject, ['All', ...DOUBT_SUBJECTS]],
                ['Board', doubtBoard, setDoubtBoard, ['All', 'MSBTE', 'DBATU', 'Both']],
                ['Semester', doubtSem, setDoubtSem, ['All', '1', '2', '3', '4', '5', '6', '7', '8']],
                ['Status', doubtStatus, setDoubtStatus, ['All', 'open', 'resolved']]].map(([label, val, setter, opts]) => (
                <select key={label} aria-label={label} value={val} onChange={e => setter(e.target.value)} className="w-full sm:w-auto min-w-0 border rounded-full px-3 sm:px-4 py-3 bg-white font-bold">
                  {opts.map(o => <option key={o} value={o}>{label}: {o}</option>)}
                </select>
              ))}
            </div>
            <p className="text-sm font-bold text-slate-500 mt-3">Showing {filteredDoubts.length} doubt(s)</p>

            <div className="space-y-3 mt-3">
              {filteredDoubts.map(d => (
                <article key={d.id} className={`bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 min-w-0 overflow-hidden ${d.pinned ? 'ring-2 ring-amber-300' : ''} ${d.hidden ? 'opacity-70' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-black">
                    {d.pinned && <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800">📌 PINNED</span>}
                    <span className={`px-2.5 py-1 rounded-full ${d.status === 'resolved' ? 'bg-emerald-100 text-emerald-800' : 'bg-violet-100 text-violet-800'}`}>{d.status === 'resolved' ? '✅ Resolved' : '🟣 Open'}</span>
                    {d.subject && <span className="px-2.5 py-1 rounded-full bg-slate-100">{d.subject}</span>}
                    {d.board && <span className="px-2.5 py-1 rounded-full bg-slate-100">{d.board}</span>}
                    {d.semester && <span className="px-2.5 py-1 rounded-full bg-slate-100">Sem {d.semester}</span>}
                    {d.hidden && <span className="px-2.5 py-1 rounded-full bg-pink-100 text-pink-700">HIDDEN</span>}
                    {(d.reports_count || 0) > 0 && isAdmin && <span className="px-2.5 py-1 rounded-full bg-pink-100 text-pink-700">🚩 {d.reports_count} report(s)</span>}
                    <span className="ml-auto text-slate-400 font-bold">{fmtDate(d.created_at)}</span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-black mt-3 break-words [overflow-wrap:anywhere]">{d.title}</h3>
                  <p className="text-slate-600 mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{d.body}</p>
                  <div className="flex items-center gap-2 mt-3"><Avatar src={d.author_avatar_url} name={d.author_name} email="" className="w-8 h-8 text-[11px]" /><p className="text-xs font-bold text-slate-400">Asked by {d.author_name || 'Student'} · {(d.answers || []).length} answer(s)</p></div>

                  <div className="flex flex-wrap gap-2 mt-4">
                    <button onClick={() => setOpenDoubtId(openDoubtId === d.id ? null : d.id)} className="px-4 py-2 rounded-full bg-violet-700 text-white font-extrabold text-sm">
                      {openDoubtId === d.id ? 'Hide Answers' : `💬 Answers (${(d.answers || []).length})`}
                    </button>
                    {(d.user_id === user?.id || isAdmin) && (
                      <button onClick={() => updateDoubt(d, { status: d.status === 'resolved' ? 'open' : 'resolved' }, d.status === 'resolved' ? 'reopened' : 'marked resolved')}
                        className="px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-sm">{d.status === 'resolved' ? 'Reopen' : '✅ Mark Resolved'}</button>
                    )}
                    {isAdmin && <button onClick={() => updateDoubt(d, { pinned: !d.pinned }, d.pinned ? 'unpinned' : 'pinned')} className="px-4 py-2 rounded-full bg-amber-100 font-extrabold text-sm">{d.pinned ? 'Unpin' : '📌 Pin'}</button>}
                    {isAdmin && <button onClick={() => updateDoubt(d, { hidden: !d.hidden }, d.hidden ? 'unhidden' : 'hidden')} className="px-4 py-2 rounded-full bg-slate-200 font-extrabold text-sm">{d.hidden ? 'Unhide' : 'Hide'}</button>}
                    {(d.user_id === user?.id || isAdmin) && <button onClick={() => deleteDoubt(d)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">🗑️ Delete</button>}
                    {d.user_id !== user?.id && <button onClick={() => reportDoubt(d)} className="px-4 py-2 rounded-full bg-white border border-pink-200 text-pink-600 font-extrabold text-sm">🚩 Report</button>}
                  </div>

                  {openDoubtId === d.id && (
                    <div className="mt-4 space-y-3">
                      {(d.answers || []).map(a => (
                        <div key={a.id} className={`rounded-3xl p-4 ${a.is_admin_answer ? 'bg-violet-50 border border-violet-200' : 'bg-slate-50'}`}>
                          <div className="flex flex-wrap items-center gap-2 text-xs font-black">
                            <span className="flex items-center gap-2"><Avatar src={a.author_avatar_url} name={a.author_name} email="" className="w-7 h-7 text-[10px]" />{a.is_admin_answer ? '👑 Admin' : '🎓'} {a.author_name || 'Student'}</span>
                            <span className="ml-auto text-slate-400">{fmtDate(a.created_at)}</span>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-slate-700">{a.body}</p>
                        </div>
                      ))}
                      {!(d.answers || []).length && <p className="text-sm text-slate-500 font-semibold">No answers yet — be the first to help 🙌</p>}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <textarea rows={2} value={answerDrafts[d.id] || ''} onChange={e => setAnswerDrafts(prev => ({ ...prev, [d.id]: e.target.value }))}
                          placeholder="Write your answer…" className="flex-1 border border-violet-100 rounded-3xl px-4 py-3 bg-violet-50/50 font-semibold min-w-0" />
                        <button onClick={() => answerDoubt(d)} className="w-full sm:w-auto whitespace-nowrap bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-7 py-3 rounded-full font-black shadow-soft self-end">Answer →</button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
              {!filteredDoubts.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500 font-semibold">No doubts match. Ask the first doubt above 🙋</p>}
            </div>
          </section>
        )}

        {page === 'account' && (!user ? (
          <section className="py-10 w-full max-w-none sm:max-w-md mx-auto text-center">
            <div className="bg-white rounded-3xl p-8 shadow-soft">
              <div className="text-5xl">👤</div>
              <h2 className="text-2xl font-extrabold mt-3">My Profile</h2>
              <p className="text-slate-600 mt-2">Log in to see your profile, purchased notes &amp; projects, and payment history.</p>
              <button onClick={() => navigate('login')} className="mt-5 bg-violet-600 text-white px-8 py-3 rounded-full font-extrabold">Student Login</button>
            </div>
          </section>
        ) : (
          <section className="py-5 w-full max-w-none md:max-w-3xl mx-auto">
            <div className="flex items-center gap-3 w-full">
              <button aria-label="Back" onClick={() => navigate('home')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black">←</button>
              <h2 className="flex-1 text-center text-2xl sm:text-3xl font-black">Profile</h2>
              <button aria-label="Settings" onClick={() => navigate('settings')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm text-xl">⚙️</button>
            </div>

            {/* Profile header — screenshot style */}
            <div className="mt-5 bg-white rounded-[2rem] p-6 shadow-soft text-center w-full max-w-none overflow-hidden">
              <div className="relative w-28 h-28 mx-auto">
                <Avatar src={avatarDraft?.previewUrl || profile?.avatar_url} name={profile?.full_name} email={user.email} className="w-28 h-28 text-4xl" imgClassName="border-4 border-violet-100" />
                <a href="#edit-profile" aria-label="Edit profile" className="absolute bottom-1 right-1 w-9 h-9 rounded-full bg-violet-700 text-white flex items-center justify-center shadow-soft">✏️</a>
              </div>
              <div className="mt-3 text-2xl font-black break-words [overflow-wrap:anywhere] line-clamp-2">{profile?.full_name || 'StudyHub Student'}</div>
              <div className="text-slate-600 font-semibold break-words [overflow-wrap:anywhere]">{profile?.course || 'Add your course below'}</div>
              <div className="text-slate-500 break-words [overflow-wrap:anywhere]">{profile?.university || 'Add your university / board below'}</div>
              <div className="text-sm text-slate-500 mt-1 flex flex-wrap justify-center gap-x-2 gap-y-1"><span className="min-w-0 break-all">📧 {user.email}</span><span aria-hidden="true">·</span><span className="whitespace-nowrap">📱 {profile?.phone || 'Phone not added'}</span><span aria-hidden="true">·</span><span className="whitespace-nowrap">🗓️ Member since {fmtDate(profile?.created_at || user.created_at)}</span></div>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <span className="px-6 py-2 rounded-full bg-gradient-to-r from-violet-800 to-violet-600 text-white font-extrabold">{isOwner || profile?.role === 'admin' ? '👑 Owner Admin' : profile?.role === 'co_admin' ? '🛡️ Co-Admin' : '🎓 Student'}</span>
                <span className={`px-4 py-2 rounded-full text-sm font-extrabold ${profile?.suspended ? 'bg-pink-100 text-pink-700' : 'bg-emerald-100 text-emerald-700'}`}>{profile?.suspended ? '⛔ Suspended' : '✅ Active'}</span>
              </div>
              {profile?.suspended && <p className="mt-3 text-sm font-semibold bg-pink-50 rounded-2xl px-4 py-2">Your account is suspended. Please contact support on Telegram @StudyHubOwner.</p>}
              {isAdmin && <button onClick={() => navigate('admin')} className="mt-4 px-5 py-2.5 rounded-full bg-violet-100 text-violet-800 font-extrabold">Open Admin Dashboard</button>}
              <div className="mt-4 bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white rounded-3xl p-4 text-left">
                <div className="font-black">🎁 My Referral Code</div>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  <code className="bg-white/15 px-4 py-2 rounded-full font-black tracking-wide break-all">{profile?.referral_code || makeReferralCode(profile?.full_name || user.email, user.id)}</code>
                  <button onClick={async () => { const code = profile?.referral_code || makeReferralCode(profile?.full_name || user.email, user.id); try { await navigator.clipboard.writeText(code); setMsg('🎁 Referral code copied: ' + code); } catch { setMsg('Your referral code: ' + code); } }}
                    className="bg-white text-violet-800 px-4 py-2 rounded-full font-black text-sm">Copy</button>
                  <button onClick={async () => { const code = profile?.referral_code || makeReferralCode(profile?.full_name || user.email, user.id); const text = `Join StudyHub for notes, PYQs, projects, daily quiz & doubts. Use my referral code ${code} while signing up: ${window.location.origin}`; try { if (navigator.share) await navigator.share({ title: 'StudyHub', text }); else { await navigator.clipboard.writeText(text); setMsg('🎁 Referral invite copied — share it with friends.'); } } catch {} }}
                    className="bg-white/15 px-4 py-2 rounded-full font-black text-sm">Share Invite</button>
                </div>
                <div className="grid grid-cols-3 gap-2 mt-3 text-center">
                  {[['👥', referral.friends, 'Friends'], ['⭐', referral.points, 'Points'], ['🔥', `${myStreak.current} day`, 'Streak']].map(([icon, value, label]) => (
                    <div key={label} className="bg-white/15 rounded-2xl px-2 py-3 min-w-0"><div>{icon}</div><b className="block leading-tight break-words">{value}</b><span className="block text-[11px] font-bold text-violet-100">{label}</span></div>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  <button type="button" onClick={() => navigate('rewards')} className="flex-1 min-w-[8rem] bg-white text-violet-800 px-4 py-2.5 rounded-full font-black text-sm">🎁 View Rewards</button>
                  <button type="button" onClick={shareOnWhatsApp} className="flex-1 min-w-[8rem] bg-emerald-500 text-white px-4 py-2.5 rounded-full font-black text-sm">💬 WhatsApp Invite</button>
                  <button type="button" onClick={() => copyText(myInviteLink, '🔗 Invite link copied — share it with friends.')} className="flex-1 min-w-[8rem] bg-white/15 px-4 py-2.5 rounded-full font-black text-sm">🔗 Copy Invite Link</button>
                </div>
                <p className="text-xs text-violet-100 mt-2">Friends enter this code in the optional Referral Code field while creating their account, or open your invite link and it fills automatically. Earn 50 points per friend; coupon rewards unlock at 3, 5 and 10 friends after admin verification.{profile?.referred_by_code ? ` You joined with code ${profile.referred_by_code}.` : ''}</p>
              </div>
            </div>

            {/* Stats — Downloads / Saved / Projects */}
            <div className="grid grid-cols-3 gap-3 mt-4 text-center w-full">
              {[['', savedResources.length, 'Saved', () => navigate('downloads')],
                ['', quizAttempts.reduce((a,x)=>a+Number(x.score||0),0), 'Quiz Points', () => navigate('quiz')],
                ['', (doubts||[]).filter(d=>d.user_id===user?.id).length, 'My Doubts', () => navigate('doubts')]].map(([icon, value, label, action]) => (
                <button key={label} onClick={action} className="bg-white rounded-3xl p-4 shadow-soft min-w-0">
                  <div className="text-2xl text-violet-700">{icon}</div>
                  <div className="text-2xl font-black mt-1">{value}</div>
                  <div className="text-xs font-semibold text-slate-500">{label}</div>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 min-[430px]:grid-cols-3 gap-2 sm:gap-3 mt-3 text-center text-xs font-semibold text-slate-500">
              <div className="min-w-0 break-words bg-violet-50 rounded-2xl py-2 px-2">📚 {myPurchases.length} purchased</div>
              <div className="min-w-0 break-words bg-violet-50 rounded-2xl py-2 px-2">🧾 {myOrders.length} orders · ⏳ {pendingPayments} pending</div>
              <div className="min-w-0 break-words bg-violet-50 rounded-2xl py-2 px-2">💰 {inr(totalSpent)} spent</div>
            </div>

            {/* Activity / Contributions / Achievements */}
            <div className="bg-white rounded-[2rem] shadow-soft mt-4 overflow-hidden divide-y divide-violet-50 w-full">
              <button onClick={() => navigate('downloads')} className="w-full flex items-center gap-4 p-5 text-left min-w-0">
                <span className="text-2xl shrink-0">🗂️</span><span className="flex-1 min-w-0"><b className="block">My Activity</b><span className="text-sm text-slate-500">Your downloads and views</span></span><span className="shrink-0 font-black text-slate-400">›</span>
              </button>
              <button onClick={() => setShowContribute(v => !v)} className="w-full flex items-center gap-4 p-5 text-left min-w-0">
                <span className="text-2xl shrink-0">👥</span><span className="flex-1 min-w-0"><b className="block">My Contributions</b><span className="text-sm text-slate-500">Upload notes, PYQs or projects</span></span><span className="shrink-0 font-black text-slate-400">›</span>
              </button>
              {showContribute && (
                <form className="p-5 bg-violet-50/60" onSubmit={e => { e.preventDefault();
                  const text = encodeURIComponent(`StudyHub Contribution\nName: ${profile?.full_name || user.email}\nType: ${contribution.type}\nTitle: ${contribution.title}\nLink: ${contribution.link}\nNote: ${contribution.note}`);
                  window.open(`https://t.me/StudyHubOwner?text=${text}`, '_blank', 'noopener,noreferrer');
                  setMsg('Contribution opened in Telegram — send it to admin for review. Nothing is published without admin approval.');
                }}>
                  <p className="text-sm text-slate-600">Share your notes/PYQ/project link. Admin reviews first — nothing publishes automatically. You can also email <a className="font-bold text-violet-700" href="mailto:studyhubowner@gmail.com">studyhubowner@gmail.com</a>.</p>
                  <div className="grid sm:grid-cols-2 gap-3 mt-3">
                    <input required value={contribution.title} onChange={e => setContribution({ ...contribution, title: e.target.value })} placeholder="Title e.g. DBMS Unit 3 Notes" className="w-full border rounded-full px-4 py-3 bg-white" />
                    <select value={contribution.type} onChange={e => setContribution({ ...contribution, type: e.target.value })} className="w-full border rounded-full px-4 py-3 bg-white">
                      <option>Notes</option><option>PYQ</option><option>Micro Project</option><option>Project</option>
                    </select>
                    <input required type="url" value={contribution.link} onChange={e => setContribution({ ...contribution, link: e.target.value })} placeholder="Google Drive link (anyone with link can view)" className="w-full border rounded-full px-4 py-3 bg-white sm:col-span-2" />
                    <input value={contribution.note} onChange={e => setContribution({ ...contribution, note: e.target.value })} placeholder="Board / semester / subject (optional)" className="w-full border rounded-full px-4 py-3 bg-white sm:col-span-2" />
                  </div>
                  <button className="mt-3 bg-violet-700 text-white px-7 py-3 rounded-full font-extrabold">✈️ Send to Admin for Review</button>
                </form>
              )}
              <button onClick={() => setShowAchievements(v => !v)} className="w-full flex items-center gap-4 p-5 text-left min-w-0">
                <span className="text-2xl shrink-0">🏆</span><span className="flex-1 min-w-0"><b className="block">Achievements</b><span className="text-sm text-slate-500">Badges and learning milestones · {achievements.filter(a => a[3]).length}/{achievements.length} unlocked</span></span><span className="shrink-0 font-black text-slate-400">›</span>
              </button>
              {showAchievements && (
                <div className="p-5 bg-violet-50/60 grid sm:grid-cols-2 gap-3">
                  {achievements.map(([icon, title, desc, unlocked]) => (
                    <div key={title} className={`rounded-3xl p-4 ${unlocked ? 'bg-white shadow-sm' : 'bg-white/60 opacity-60'}`}>
                      <div className="text-3xl">{icon}</div><b className="block mt-1">{title} {unlocked ? '✅' : '🔒'}</b>
                      <span className="text-sm text-slate-500">{desc}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Edit profile */}
            <form id="edit-profile" onSubmit={saveProfile} className="bg-white rounded-3xl p-5 mt-4 shadow-soft w-full">
              <h3 className="text-lg font-extrabold">✏️ Edit Profile</h3>
              {profileNeedsMigration && <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2 mt-2">{isAdmin ? 'Profile editing will switch on after the owner runs database migration 0005. Your purchases and orders below already work.' : 'Profile editing is temporarily unavailable. Your purchases and orders below already work.'}</p>}
              {profileExtraNeedsMigration && !profileNeedsMigration && isAdmin && <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2 mt-2">Admin: run migration 0006 so course/university/avatar save for all devices. Until then they save on this device only.</p>}
              <div className="grid sm:grid-cols-2 gap-3 mt-3">
                <div><label className="block font-bold text-sm mb-1">Full name *</label>
                  <input required minLength={2} value={profileForm.fullName} onChange={e => setProfileForm({ ...profileForm, fullName: e.target.value })} placeholder="Your full name" autoComplete="name" className="w-full border rounded-full px-4 py-3" /></div>
                <div><label className="block font-bold text-sm mb-1">Phone / WhatsApp *</label>
                  <input required type="tel" inputMode="tel" value={profileForm.phone} onChange={e => setProfileForm({ ...profileForm, phone: e.target.value })} placeholder="10-digit mobile number" autoComplete="tel" className="w-full border rounded-full px-4 py-3" /></div>
                <div><label className="block font-bold text-sm mb-1">Course</label>
                  <input value={profileForm.course} onChange={e => setProfileForm({ ...profileForm, course: e.target.value })} placeholder="e.g. TE Computer Engineering" className="w-full border rounded-full px-4 py-3" /></div>
                <div><label className="block font-bold text-sm mb-1">University / Board</label>
                  <input value={profileForm.university} onChange={e => setProfileForm({ ...profileForm, university: e.target.value })} placeholder="e.g. DBATU University / MSBTE" className="w-full border rounded-full px-4 py-3" /></div>
                <div className="sm:col-span-2 bg-violet-50/70 border border-violet-100 rounded-[2rem] p-4">
                  <label className="block font-bold text-sm mb-3">Profile photo</label>
                  <div className="flex flex-wrap items-center gap-4">
                    <Avatar src={avatarDraft?.previewUrl || profile?.avatar_url} name={profileForm.fullName || profile?.full_name} email={user.email} className="w-20 h-20 text-2xl" imgClassName="border-4 border-white shadow-soft" />
                    <div className="flex-1 min-w-[12rem]">
                      <p className="text-sm text-slate-500 font-semibold">JPG, PNG or WebP · maximum 5 MB. Photo is center-cropped square and resized automatically.</p>
                      <div className="flex flex-wrap gap-2 mt-3">
                        <button type="button" disabled={!!avatarBusy} onClick={() => avatarInputRef.current?.click()} className="px-5 py-2.5 rounded-full bg-violet-700 text-white font-extrabold text-sm disabled:opacity-40">{avatarBusy === 'preparing' ? 'Preparing…' : profile?.avatar_url || avatarDraft ? '📷 Change Photo' : '📷 Upload Photo'}</button>
                        {avatarDraft && <button type="button" disabled={!!avatarBusy} onClick={uploadAvatar} className="px-5 py-2.5 rounded-full bg-gradient-to-r from-pink-500 to-violet-600 text-white font-extrabold text-sm disabled:opacity-40">{avatarBusy === 'uploading' ? 'Uploading…' : '✅ Save Photo'}</button>}
                        {avatarDraft && <button type="button" disabled={!!avatarBusy} onClick={() => setAvatarDraft(null)} className="px-5 py-2.5 rounded-full bg-white border border-violet-200 font-extrabold text-sm disabled:opacity-40">Cancel</button>}
                        {!avatarDraft && profile?.avatar_url && <button type="button" disabled={!!avatarBusy} onClick={removeAvatar} className="px-5 py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm disabled:opacity-40">{avatarBusy === 'removing' ? 'Removing…' : '🗑️ Remove Photo'}</button>}
                      </div>
                      <input ref={avatarInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e => chooseAvatar(e.target.files?.[0])} />
                    </div>
                  </div>
                </div>
              </div>
              <label className="block font-bold text-sm mb-1 mt-3">Email (cannot be changed)</label>
              <input disabled value={user.email} className="w-full border rounded-full px-4 py-3 bg-slate-50 text-slate-500" />
              <button disabled={savingProfile || profileNeedsMigration} className="mt-4 w-full sm:w-auto bg-gradient-to-r from-pink-500 to-violet-600 text-white px-8 py-3 rounded-full font-extrabold disabled:opacity-40">
                {savingProfile ? 'Saving…' : 'Save Profile'}
              </button>
              <p className="text-xs text-slate-500 mt-2">Your name and phone auto-fill at checkout. Only you and the admin can see your profile.</p>
            </form>

            {/* Purchased notes & projects */}
            <h3 className="text-xl font-extrabold mt-8 mb-2">📚 My Purchased Notes &amp; Projects</h3>
            {accountLoading && !myPurchases.length ? <p role="status" aria-live="polite" className="loading-state">Loading your purchases…</p>
            : myPurchases.length ? myPurchases.map(pr => {
              const item = products.find(x => x.id === pr.product_id) || pr.products;
              return (
                <div key={pr.product_id} className="bg-white rounded-2xl p-4 mb-2 flex flex-wrap items-center gap-3 shadow-sm max-w-full min-w-0 overflow-hidden">
                  <span className="text-3xl shrink-0">{item?.emoji || '📚'}</span>
                  <div className="flex-1 min-w-0 max-w-full">
                    <div className="font-bold break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(item?.title || pr.product_id)}</div>
                    <div className="text-xs text-slate-500 break-words [overflow-wrap:anywhere]">
                      {item ? `${item.type || 'Notes'}${item.board ? ` · ${item.board}` : ''}${item.semester ? ` · Sem ${item.semester}` : ''} · ` : ''}Purchased {fmtDate(pr.created_at)}
                    </div>
                  </div>
                  <button onClick={() => item && openViewer(item)} className="shrink-0 whitespace-nowrap px-5 py-2.5 rounded-full bg-violet-600 text-white font-bold text-sm">👀 View</button>
                </div>
              );
            }) : (
              <div className="bg-white rounded-3xl p-6 shadow-soft text-center">
                <div className="text-4xl">📭</div>
                <p className="font-bold mt-2">No purchases yet</p>
                <p className="text-slate-600 text-sm mt-1">Approved payments unlock your notes &amp; projects here — view-only inside StudyHub with your email watermarked.</p>
                <button onClick={() => navigate('browse')} className="mt-4 bg-violet-600 text-white px-6 py-2.5 rounded-full font-extrabold">Browse Materials →</button>
              </div>
            )}

            {/* Orders & payments history */}
            <h3 className="text-xl font-extrabold mt-8 mb-2">🧾 My Orders &amp; Payments</h3>
            {accountLoading && !myOrders.length ? <p role="status" aria-live="polite" className="loading-state">Loading your orders…</p>
            : myOrders.length ? myOrders.map(o => {
              const mp = Array.isArray(o.manual_payments) ? o.manual_payments[0] : o.manual_payments;
              const label = o.status === 'paid' ? '✅ Approved — unlocked'
                : o.status === 'pending_approval' ? '⏳ Waiting admin approval'
                : o.status === 'rejected' ? '❌ Rejected — contact Telegram @StudyHubOwner'
                : o.status;
              const pill = o.status === 'paid' ? 'bg-emerald-100 text-emerald-700'
                : o.status === 'pending_approval' ? 'bg-amber-100 text-amber-700'
                : o.status === 'rejected' ? 'bg-pink-100 text-pink-700' : 'bg-slate-100 text-slate-600';
              return (
                <div key={o.id} className="bg-white rounded-2xl p-4 mb-2 shadow-sm">
                  <div className="flex flex-wrap gap-2 items-center">
                    <b className="text-lg">{inr(o.amount_paise / 100)}</b>
                    <span className={`px-3 py-1 rounded-full text-xs font-extrabold ${pill}`}>{label}</span>
                    <span className="text-xs text-slate-500 ml-auto">{fmtDate(o.created_at)}</span>
                  </div>
                  <div className="text-sm text-slate-600 mt-1 max-w-full break-words [overflow-wrap:anywhere] line-clamp-3">{(o.order_items || []).map(i => cleanDisplayTitle([...products, ...bundles].find(x => x.id === i.item_id)?.title || i.item_id)).join(', ') || '—'}</div>
                  <div className="text-xs text-slate-500 mt-1 max-w-full break-words [overflow-wrap:anywhere]">
                    {mp?.utr ? `UTR: ${mp.utr} · Payment: ${mp.status}` : 'No UTR submitted'}
                    {o.coupon ? ` · Coupon: ${o.coupon}` : ''}
                  </div>
                </div>
              );
            }) : (
              <div className="bg-white rounded-3xl p-6 shadow-soft text-center">
                <div className="text-4xl">🧾</div>
                <p className="font-bold mt-2">No orders yet</p>
                <p className="text-slate-600 text-sm mt-1">When you pay via UPI and submit your UTR, the order and its approval status will appear here.</p>
                <button onClick={() => navigate('browse')} className="mt-4 bg-violet-600 text-white px-6 py-2.5 rounded-full font-extrabold">Browse Materials →</button>
              </div>
            )}

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 mt-5">
              <button onClick={()=>navigate('downloads')} className="px-5 py-3 rounded-2xl bg-white shadow-sm font-extrabold text-left">⬇️ My Downloads <span className="float-right">›</span></button>
              <InstallAppButton className="w-full" />
              <button onClick={()=>navigate('settings')} className="px-5 py-3 rounded-2xl bg-white shadow-sm font-extrabold text-left">⚙️ Settings &amp; Support <span className="float-right">›</span></button>
              <button onClick={loadAccountData} className="px-5 py-3 rounded-2xl bg-violet-100 font-extrabold">↻ Refresh</button>
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              <button onClick={() => signOutAndClear()} className="px-5 py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold">Logout</button>
            </div>
          </section>
        ))}

        {page === 'downloads' && (
          <section className="py-6 w-full max-w-none md:max-w-3xl mx-auto">
            <div className="flex items-center gap-3 min-w-0"><button aria-label="Back" onClick={()=>navigate('home')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black">←</button><h2 className="flex-1 min-w-0 text-2xl sm:text-3xl font-black leading-tight">My Downloads</h2></div>
            <div className="grid grid-cols-2 gap-1 bg-violet-100 p-1 rounded-full mt-5"><span className="py-2.5 rounded-full bg-violet-700 text-white text-center font-extrabold text-sm">Downloaded / Purchased</span><span className="py-2.5 rounded-full text-center font-extrabold text-sm text-violet-800">Saved / Bookmarks ({savedResources.length})</span></div>
            <input aria-label="Search downloads" value={downloadQuery} onChange={e=>setDownloadQuery(e.target.value)} placeholder="🔍 Search in downloads…" className="w-full border border-violet-100 rounded-full px-5 py-3.5 bg-white mt-4 shadow-sm" />
            {!user ? <div className="bg-white rounded-3xl p-6 mt-4 text-center shadow-sm"><p className="font-bold">Log in to see purchased notes &amp; projects.</p><button onClick={()=>navigate('login')} className="mt-4 bg-violet-700 text-white px-7 py-3 rounded-full font-black">Login</button></div> : <>
              <h3 className="font-black mt-6 mb-2">Purchased Notes &amp; Projects</h3>
              {myPurchases.filter(pr=>{const item=products.find(x=>x.id===pr.product_id)||pr.products; return (item?.title||pr.product_id).toLowerCase().includes(downloadQuery.toLowerCase());}).map(pr=>{const item=products.find(x=>x.id===pr.product_id)||pr.products; return <div key={pr.product_id} className="bg-white rounded-3xl p-4 mb-2 shadow-sm flex flex-wrap items-center gap-3 max-w-full min-w-0 overflow-hidden"><span className="w-11 h-14 shrink-0 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</span><div className="flex-1 basis-40 min-w-0"><b className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(item?.title||pr.product_id)}</b><span className="block max-w-full break-words [overflow-wrap:anywhere] text-xs text-slate-500">Purchased {fmtDate(pr.created_at)} · View-only</span></div><button onClick={()=>item&&openViewer(item)} className="shrink-0 whitespace-nowrap px-4 py-2 rounded-full bg-violet-700 text-white font-bold text-sm">View</button></div>;})}
              {!myPurchases.length && <p className="bg-white rounded-3xl p-5 shadow-sm text-slate-500">No purchases yet. Approved payments will appear here.</p>}
            </>}
            <h3 className="font-black mt-7 mb-2">Saved Free Resources</h3>
            {savedResources.filter(r=>`${r.title} ${cleanDisplayTitle(r.title)} ${r.subject || ''}`.toLowerCase().includes(downloadQuery.toLowerCase())).map(r=><div key={r.id} className="bg-white rounded-3xl p-4 mb-2 shadow-sm flex flex-wrap items-center gap-3 max-w-full min-w-0 overflow-hidden"><span className="w-11 h-14 shrink-0 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</span><div className="flex-1 basis-40 min-w-0"><b className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(r.title)}</b><span className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2 text-xs text-slate-500">{[cleanDisplaySubject(r.subject,r.title),r.board,r.academic_year].filter(Boolean).join(' · ')}</span></div><button type="button" disabled={!!resourceFileBusy} {...resourcePrefetchProps(r)} onClick={()=>openResourceFile(r,'preview')} className="shrink-0 whitespace-nowrap px-4 py-2 rounded-full bg-violet-100 font-bold text-sm disabled:opacity-40">{resourceFileBusy===`${r.id}:preview`?'Opening…':'Preview'}</button><button type="button" aria-label="Download" disabled={!!resourceFileBusy} onClick={()=>openResourceFile(r,'download')} className="shrink-0 w-10 h-10 rounded-full bg-violet-700 text-white flex items-center justify-center font-black disabled:opacity-40">{resourceFileBusy===`${r.id}:download`?'…':'↓'}</button><button aria-label="Remove saved" onClick={()=>toggleSavedResource(r)} className="shrink-0 w-9 h-9 rounded-full font-black text-slate-400">•••</button></div>)}
            {!savedResources.length && <p className="bg-white rounded-3xl p-5 shadow-sm text-slate-500">Tap 🔖 Save on any free PYQ, note or project and it will appear here.</p>}
          </section>
        )}

        {page === 'settings' && (
          <section className="py-5 w-full max-w-none md:max-w-2xl mx-auto">
            <div className="flex items-center gap-3 w-full">
              <button aria-label="Back" onClick={() => navigate(user ? 'account' : 'home')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black">←</button>
              <h2 className="flex-1 text-center text-2xl sm:text-3xl font-black">{L.settings}</h2>
              <span className="w-10 shrink-0" />
            </div>
            <div className="bg-white rounded-[2rem] shadow-soft mt-5 overflow-hidden divide-y divide-violet-50 w-full max-w-none">
              <button onClick={() => navigate(user ? 'account' : 'login')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">👤</span><span className="flex-1 min-w-0"><b className="block">{L.account}</b><span className="text-sm text-slate-500">{L.accountSub}</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
              <button onClick={() => user ? setShowPasswordForm(v => !v) : navigate('login')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">🔒</span><span className="flex-1 min-w-0"><b className="block">{L.password}</b><span className="text-sm text-slate-500">{L.passwordSub}</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
              {showPasswordForm && user && (
                <form onSubmit={changePassword} className="p-5 bg-violet-50/60">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input required type="password" autoComplete="new-password" value={passwordForm.next} onChange={e => setPasswordForm({ ...passwordForm, next: e.target.value })} placeholder="New password (min 6 characters)" className="w-full border rounded-full px-4 py-3 bg-white" />
                    <input required type="password" autoComplete="new-password" value={passwordForm.confirm} onChange={e => setPasswordForm({ ...passwordForm, confirm: e.target.value })} placeholder="Confirm new password" className="w-full border rounded-full px-4 py-3 bg-white" />
                  </div>
                  <button disabled={changingPassword} className="mt-3 bg-violet-700 text-white px-7 py-3 rounded-full font-extrabold disabled:opacity-40">{changingPassword ? 'Changing…' : '🔒 Change Password'}</button>
                </form>
              )}
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl shrink-0">🔔</span><span className="flex-1 min-w-0"><b className="block">{L.notifications}</b><span className="text-sm text-slate-500">Uploads &amp; payment updates on this device</span></span><button role="switch" aria-checked={notifications} aria-label="Notifications" onClick={() => setNotifications(!notifications)} className={`w-14 h-8 shrink-0 rounded-full p-1 transition ${notifications ? 'bg-violet-700' : 'bg-slate-300'}`}><span className={`block w-6 h-6 rounded-full bg-white transition ${notifications ? 'translate-x-6' : ''}`} /></button></div>
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl shrink-0">🌙</span><span className="flex-1 min-w-0"><b className="block">{L.dark}</b><span className="text-sm text-slate-500">Deep purple night theme</span></span><button role="switch" aria-checked={darkMode} aria-label="Dark mode" onClick={() => setDarkMode(!darkMode)} className={`w-14 h-8 shrink-0 rounded-full p-1 transition ${darkMode ? 'bg-violet-700' : 'bg-slate-300'}`}><span className={`block w-6 h-6 rounded-full bg-white transition ${darkMode ? 'translate-x-6' : ''}`} /></button></div>
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl shrink-0">🌐</span><span className="flex-1 min-w-0"><b className="block">{L.language}</b><span className="text-sm text-slate-500">English only</span></span><span className="shrink-0 px-3 py-2 rounded-full bg-violet-50 font-bold">English</span></div>
              <InstallAppButton variant="row" />
              <button onClick={() => navigate('rewards')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">🎁</span><span className="flex-1 min-w-0"><b className="block">Rewards &amp; Invite Friends</b><span className="text-sm text-slate-500">🔥 {myStreak.current} day streak · {totalRewardPoints} points · {referral.friends} friends joined</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
              <button onClick={shareStudyHub} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">📣</span><span className="flex-1 min-w-0"><b className="block">Share StudyHub</b><span className="text-sm text-slate-500">Invite friends with your referral code {myReferralCode}</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
              <button onClick={() => navigate('predictor')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">🔮</span><span className="flex-1 min-w-0"><b className="block">Important Questions Predictor</b><span className="text-sm text-slate-500">Predicted important topics by subject &amp; semester</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
            </div>

            <div className="bg-white rounded-[2rem] shadow-soft mt-4 overflow-hidden divide-y divide-violet-50 w-full max-w-none">
              <a href={TELEGRAM} target="_blank" rel="noreferrer" className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl shrink-0">❓</span><span className="flex-1 min-w-0"><b className="block">{L.help}</b><span className="text-sm text-slate-500">{L.helpSub} · Telegram @StudyHubOwner</span></span><span className="shrink-0 font-black text-slate-400">›</span></a>
              <button onClick={() => setShowFeedback(v => !v)} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">✉️</span><span className="flex-1 min-w-0"><b className="block">{L.feedback}</b><span className="text-sm text-slate-500">{L.feedbackSub}</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
              {showFeedback && (
                <form className="p-5 bg-violet-50/60" onSubmit={async e => {
                  e.preventDefault();
                  const body = feedbackText.trim();
                  if (body.length < 5 || body.length > 2000) { setMsg('Feedback must be between 5 and 2000 characters.'); return; }
                  if (!supabase || !user) { setMsg('Please log in first so admin can reply to your feedback.'); return; }
                  const { error } = await supabase.from('messages').insert({
                    name: profile?.full_name || displayName, email: user.email, body,
                  });
                  if (error) { setMsg(friendlyError(error, 'Could not send feedback.', isAdmin)); return; }
                  setFeedbackText(''); setShowFeedback(false);
                  setMsg('✅ Feedback sent to StudyHub admin.');
                }}>
                  <textarea required maxLength={2000} value={feedbackText} onChange={e => setFeedbackText(e.target.value)} rows={4} placeholder="Write your feedback…" className="w-full border rounded-3xl px-4 py-3 bg-white" />
                  <div className="flex flex-wrap gap-2 mt-3">
                    <button className="bg-violet-700 text-white px-7 py-3 rounded-full font-extrabold">✉️ Send Feedback</button>
                    <a className="px-7 py-3 rounded-full bg-violet-100 font-extrabold" href={`mailto:studyhubowner@gmail.com?subject=${encodeURIComponent('StudyHub Feedback')}&body=${encodeURIComponent(feedbackText)}`}>Email</a>
                    <a className="px-7 py-3 rounded-full bg-sky-500 text-white font-extrabold" href={TELEGRAM} target="_blank" rel="noreferrer">✈️ Telegram</a>
                  </div>
                </form>
              )}
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl shrink-0">ℹ️</span><span className="flex-1 min-w-0"><b className="block">{L.about}</b><span className="text-sm text-slate-500">Notes • PYQs • Projects · App version 1.0.0</span></span><span className="shrink-0 font-black text-slate-400">›</span></div>
              <button onClick={() => navigate('privacy')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">🔐</span><span className="flex-1 min-w-0"><b className="block">Privacy &amp; Security Policy</b><span className="text-sm text-slate-500">How your data and material access are protected</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
              <button onClick={() => navigate('terms')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl shrink-0">📄</span><span className="flex-1 min-w-0"><b className="block">Terms of Service</b><span className="text-sm text-slate-500">Rules for using StudyHub and paid material</span></span><span className="shrink-0 font-black text-slate-400">›</span></button>
              {user && <button onClick={() => signOutAndClear()} className="w-full flex items-center gap-4 p-5 text-left text-red-600 min-w-0"><span className="text-xl shrink-0">↩️</span><b>{L.logout}</b></button>}
            </div>

            <div className="mt-6 rounded-[2rem] overflow-hidden bg-[linear-gradient(180deg,#ede9fe,#c4b5fd)] text-center pt-8 pb-6 px-4 w-full">
              <div className="text-6xl">🎓</div>
              <div className="text-3xl font-black text-violet-950 mt-1">Study<span className="text-violet-700">Hub</span></div>
              <p className="text-sm font-semibold text-violet-900/70">{L.companion}</p>
              <svg viewBox="0 0 400 40" className="w-full h-8 mt-3" preserveAspectRatio="none" aria-hidden="true"><path d="M0 25 Q 60 5 120 20 T 240 18 T 400 22 L400 40 L0 40 Z" fill="#7c3aed" opacity="0.35" /><path d="M0 32 Q 80 14 160 28 T 320 26 T 400 30 L400 40 L0 40 Z" fill="#6d28d9" opacity="0.55" /></svg>
            </div>
          </section>
        )}

        {page === 'admin' && (
          <section className="py-6 sm:py-10 w-full max-w-none min-w-0 overflow-x-hidden">
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 min-w-0">
              <div className="flex-1 min-w-0">
                <h2 className="text-3xl sm:text-4xl font-black text-violet-950 leading-tight">👑 Admin Dashboard</h2>
                <p className="text-sm text-slate-600 mt-1">{isOwner ? '👑 Owner Admin' : '🛡️ Co-Admin'} · Manual UPI approval, catalogue, students, resources and notifications in one place.{isCoAdmin ? ' Team, support messages and CSV export are owner-only.' : ''}</p>
              </div>
              {isAdmin && <button disabled={adminLoading} onClick={loadAdminDashboard} className="self-start sm:self-auto sm:ml-auto shrink-0 whitespace-nowrap px-5 py-2.5 rounded-full bg-violet-700 text-white font-extrabold shadow-soft disabled:opacity-40">{adminLoading ? 'Refreshing…' : '↻ Refresh All'}</button>}
            </div>

            {!isAdmin ? (
              <p className="mt-5 bg-white rounded-3xl p-6 shadow-soft font-semibold">Access denied. This area is for the admin only.</p>
            ) : (<>
              {adminNeedsMigration && (
                <div className="mt-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-4 text-sm font-semibold">
                  ⚠️ Admin: run <code>supabase/migrations/0007_admin.sql</code> in the Supabase SQL Editor to enable exact stats, student suspend/unsuspend, message read/reply tracking and dashboard-managed coupons at checkout. The rest of the dashboard still works with RLS.
                </div>
              )}

              <div className="flex gap-2 overflow-x-auto no-scrollbar mt-5 pb-2 w-full max-w-none" role="tablist" aria-label="Admin sections">
                {[
                  ['overview', '📊 Overview'], ['payments', `💸 Payments${adminOverview.pending ? ` (${adminOverview.pending})` : ''}`],
                  ['products', '📦 Products'], ['bundles', '🎒 Bundles'], ['coupons', '🏷️ Coupons'],
                  ['students', '🎓 Students'], ['resources', '📚 Resources'], ['quiz', '🎯 Quiz'], ['doubts', '🙋 Doubts'], ['notifications', '🔔 Notifications'], ['security', '🔐 Security'], ...(isOwner ? [['messages', `✉️ Messages${adminOverview.unread ? ` (${adminOverview.unread})` : ''}`], ['team', `🛡️ Team${coAdmins.length ? ` (${coAdmins.length})` : ''}`]] : []),
                ].map(([key, label]) => (
                  <button key={key} role="tab" aria-selected={adminTab === key} onClick={() => setAdminTab(key)}
                    className={`shrink-0 whitespace-nowrap px-4 sm:px-5 py-2.5 rounded-full font-extrabold text-sm shadow-sm ${adminTab === key ? 'bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white' : 'bg-white text-violet-900 border border-violet-100'}`}>
                    {label}
                  </button>
                ))}
              </div>

              {adminLoading && <p role="status" aria-live="polite" className="loading-state mt-4">Loading admin data…</p>}
              {adminStats && (adminOverview.orders > adminOrders.length || (isOwner && adminOverview.messages > adminMessages.length) || (adminStats.totalAccounts ?? 0) > adminStudents.length) && (
                <p className="mt-4 bg-sky-50 border border-sky-200 text-sky-900 rounded-3xl p-4 text-sm font-semibold">
                  ℹ️ Overview totals are exact from the database. Lists load the most recent records only
                  ({adminOrders.length} orders, {adminPayments.length} payments, {adminStudents.length} accounts{isOwner ? `, ${adminMessages.length} messages` : ''}),
                  so search works within those loaded records.
                </p>
              )}

              {adminTab === 'overview' && (<>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4">
                  {[
                    ['💰', 'Approved revenue', inr(Math.round(adminOverview.revenue)), 'Manual + other paid orders'],
                    ['⏳', 'Pending payments', adminOverview.pending, 'Need UTR verification'],
                    ['🧾', 'Orders', adminOverview.orders, `${adminOrders.filter(o => o.status === 'paid').length} paid in recent list`],
                    ['🎓', 'Students', adminOverview.students, `${adminOverview.coAdmins} co-admin(s) · ${adminStudents.filter(x => x.suspended).length} suspended in loaded list`],
                    ['📦', 'Products', adminOverview.products, `${adminOverview.publishedProducts} published`],
                    ['📚', 'Free resources', adminOverview.resources.toLocaleString('en-IN'), resourceSections.map(sec => `${sec.title} ${(adminResourceCounts[sec.key] || 0).toLocaleString('en-IN')}`).join(' · ')],
                    ['🎒', 'Bundles', adminOverview.bundles, `${adminCoupons.filter(c => c.active).length} active coupon(s)`],
                    ...(isOwner ? [['✉️', 'Messages', adminOverview.messages, `${adminOverview.unread} unread`]] : []),
                  ].map(([icon, label, value, sub]) => (
                    <div key={label} className="bg-white rounded-3xl p-4 sm:p-5 shadow-soft border border-violet-50 min-w-0 overflow-hidden">
                      <div className="text-2xl">{icon}</div>
                      <div className="text-2xl sm:text-3xl font-black mt-1 break-words [overflow-wrap:anywhere]">{value}</div>
                      <div className="font-extrabold text-sm">{label}</div>
                      <div className="text-xs text-slate-500 mt-1 break-words [overflow-wrap:anywhere]">{sub}</div>
                    </div>
                  ))}
                </div>

                {(productsWithoutFile.length > 0 || bundlesWithoutProducts.length > 0 || adminOverview.pending > 0) && (
                  <div className="mt-4 bg-amber-50 border border-amber-200 rounded-3xl p-5">
                    <h3 className="font-black text-amber-900">⚠️ Needs attention</h3>
                    <ul className="list-disc ml-5 mt-2 text-sm text-amber-900 space-y-1">
                      {adminOverview.pending > 0 && <li><button className="font-extrabold underline" onClick={() => { setPaymentStatus('pending'); setAdminTab('payments'); }}>{adminOverview.pending} payment(s) waiting approval</button> — verify UTR + exact amount in PhonePe/UPI first.</li>}
                      {productsWithoutFile.length > 0 && <li>{productsWithoutFile.length} published product(s) have no private file yet: {productsWithoutFile.map(p => p.title).join(', ')}. Add <b>file_path</b> or upload the PDF/ZIP in Products before selling.</li>}
                      {bundlesWithoutProducts.length > 0 && <li>{bundlesWithoutProducts.length} bundle(s) contain no products: {bundlesWithoutProducts.map(b => b.title).join(', ')}. Buyers would unlock nothing.</li>}
                    </ul>
                  </div>
                )}

                <div className="grid lg:grid-cols-2 gap-4 mt-4">
                  <div className="bg-white rounded-3xl p-5 shadow-soft min-w-0 overflow-hidden">
                    <div className="flex items-center gap-2"><h3 className="text-xl font-black">Recent payments</h3><button onClick={() => setAdminTab('payments')} className="ml-auto text-violet-700 font-extrabold text-sm">View all →</button></div>
                    <div className="space-y-3 mt-3">
                      {adminPayments.slice(0, 5).map(payment => (
                        <div key={payment.id} className="border border-violet-50 rounded-2xl p-3 min-w-0">
                          <div className="flex flex-wrap gap-2 items-center"><b>{inr(payment.amount)}</b><span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${payment.status === 'pending' ? 'bg-amber-100' : payment.status === 'approved' ? 'bg-emerald-100' : 'bg-pink-100'}`}>{payment.status.toUpperCase()}</span><span className="ml-auto text-xs text-slate-500">{fmtDateTime(payment.created_at)}</span></div>
                          <div className="text-sm text-slate-600 mt-1 break-words [overflow-wrap:anywhere]">{payment.payer_name || payment.orders?.email || 'Student'} · UTR {payment.utr} · {adminPaymentItems(payment)}</div>
                        </div>
                      ))}
                      {!adminPayments.length && <p className="text-slate-500">No manual payments yet.</p>}
                    </div>
                  </div>
                  <div className="bg-white rounded-3xl p-5 shadow-soft min-w-0 overflow-hidden">
                    <div className="flex items-center gap-2"><h3 className="text-xl font-black">Recent orders</h3><button onClick={() => setAdminTab('students')} className="ml-auto text-violet-700 font-extrabold text-sm">Students →</button></div>
                    <div className="space-y-3 mt-3">
                      {adminOrders.slice(0, 5).map(order => (
                        <div key={order.id} className="border border-violet-50 rounded-2xl p-3 min-w-0">
                          <div className="flex flex-wrap gap-2 items-center"><b>{inr(Math.round(Number(order.amount_paise || 0) / 100))}</b><span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-violet-100">{String(order.status || '').replace('_', ' ').toUpperCase()}</span><span className="ml-auto text-xs text-slate-500">{fmtDateTime(order.created_at)}</span></div>
                          <div className="text-sm text-slate-600 mt-1 break-words [overflow-wrap:anywhere]">{order.email} · {adminOrderItems(order)}{order.coupon ? ` · ${order.coupon}` : ''}</div>
                        </div>
                      ))}
                      {!adminOrders.length && <p className="text-slate-500">No orders yet.</p>}
                    </div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
                  {[['💸 Review payments', () => { setPaymentStatus('pending'); setAdminTab('payments'); }], ['📦 Add product', () => { resetProductForm(); setAdminTab('products'); }], ['🔄 Drive sync', () => setAdminTab('resources')], ['🎓 Manage students', () => setAdminTab('students')]].map(([label, action]) => (
                    <button key={label} onClick={action} className="bg-gradient-to-r from-violet-800 to-violet-600 text-white rounded-3xl p-4 font-black shadow-soft text-left">{label} →</button>
                  ))}
                </div>
              </>)}

              {adminTab === 'payments' && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4">
                  <h3 className="text-2xl font-black">💸 Manual UPI Payments</h3>
                  <span className="px-3 py-1 rounded-full bg-amber-100 font-bold text-sm">{adminOverview.pending} pending</span>
                  {isOwner && <button onClick={exportPaymentsCsv} className="ml-auto px-4 py-2.5 rounded-full bg-emerald-600 text-white font-extrabold">⬇️ Export CSV</button>}
                </div>
                <p className="text-sm text-slate-600 mt-1">Verify the UTR + exact amount in your PhonePe/UPI app first, then Approve to unlock the student library. Reject fake/wrong payments.</p>
                <div className="grid sm:grid-cols-[1fr_auto] gap-2 mt-4">
                  <input aria-label="Search payments" value={paymentSearch} onChange={e => setPaymentSearch(e.target.value)} placeholder="🔍 Search student, email, phone, UTR, item or amount…" className="w-full border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm" />
                  <select aria-label="Payment status" value={paymentStatus} onChange={e => setPaymentStatus(e.target.value)} className="border border-violet-100 rounded-full px-4 py-3 bg-white font-bold">
                    <option value="all">All statuses</option><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
                  </select>
                </div>
                <p className="text-sm font-semibold text-slate-500 mt-3">Showing {filteredAdminPayments.length} of {adminPayments.length} payment(s)</p>
                <div className="mt-3 space-y-3">
                  {filteredAdminPayments.map(payment => (
                    <div key={payment.id} className="bg-white rounded-3xl p-5 shadow-soft min-w-0 overflow-hidden">
                      <div className="flex flex-wrap gap-2 items-baseline">
                        <b className="text-2xl">{inr(payment.amount)}</b>
                        <span className={`px-3 py-1 rounded-full text-xs font-extrabold ${payment.status === 'pending' ? 'bg-amber-100' : payment.status === 'approved' ? 'bg-emerald-100' : 'bg-pink-100'}`}>{payment.status.toUpperCase()}</span>
                        <span className="text-xs text-slate-500 ml-auto">{fmtDateTime(payment.created_at)}</span>
                      </div>
                      <div className="text-sm mt-2 space-y-1 max-w-full min-w-0 break-words [overflow-wrap:anywhere]">
                        <div><b>Student:</b> {payment.orders?.email || payment.user_id}</div>
                        <div><b>Items:</b> {adminPaymentItems(payment)}</div>
                        <div><b>UTR:</b> <span className="font-mono font-bold">{payment.utr}</span></div>
                        {(payment.payer_name || payment.payer_phone) && <div><b>Payer:</b> {payment.payer_name} {payment.payer_phone}</div>}
                        {payment.orders?.coupon && <div><b>Coupon:</b> {payment.orders.coupon}</div>}
                        {payment.reviewed_at && <div><b>Reviewed:</b> {fmtDateTime(payment.reviewed_at)}</div>}
                      </div>
                      <div className="flex flex-wrap gap-2 mt-3">
                        {payment.screenshot_path && <button onClick={() => viewProof(payment)} className="px-4 py-2 rounded-full bg-violet-100 font-bold">🖼️ View Screenshot</button>}
                        {payment.payer_phone && <a className="px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 font-bold" href={`https://wa.me/${String(payment.payer_phone).replace(/\D/g, '')}`} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
                        {payment.status === 'pending' && <>
                          <button disabled={reviewing === payment.id} onClick={() => reviewPayment(payment, true)} className="px-5 py-2 rounded-full bg-emerald-600 text-white font-extrabold disabled:opacity-40">✅ Approve &amp; Unlock</button>
                          <button disabled={reviewing === payment.id} onClick={() => reviewPayment(payment, false)} className="px-5 py-2 rounded-full bg-pink-600 text-white font-extrabold disabled:opacity-40">❌ Reject</button>
                        </>}
                      </div>
                    </div>
                  ))}
                  {!filteredAdminPayments.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500">No payments match. New UPI submissions will appear here for approval.</p>}
                </div>
              </>)}

              {adminTab === 'products' && (<>
                <form onSubmit={saveProduct} className="bg-white rounded-[2rem] p-5 shadow-soft mt-4">
                  <div className="flex flex-wrap items-center gap-3"><h3 className="text-2xl font-black">{editingProductId ? '✏️ Edit Product' : '➕ Add Product'}</h3>{editingProductId && <button type="button" onClick={resetProductForm} className="ml-auto px-4 py-2 rounded-full bg-violet-100 font-bold">Cancel edit</button>}</div>
                  <p className="text-sm text-slate-600 mt-1">Confirm the price before publishing. Paid files stay private in the <code>product-files</code> bucket and open view-only after approval.</p>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
                    <label className="font-bold text-sm">Title *<input required value={productForm.title} onChange={e => setProductForm({ ...productForm, title: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" placeholder="e.g. DSA Notes" /></label>
                    <label className="font-bold text-sm">Product ID {editingProductId ? '(locked)' : '(blank = auto)'}<input disabled={Boolean(editingProductId)} value={productForm.id} onChange={e => setProductForm({ ...productForm, id: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal disabled:bg-violet-50" placeholder="dsa_notes" /></label>
                    <label className="font-bold text-sm">Slug (blank = auto)<input value={productForm.slug} onChange={e => setProductForm({ ...productForm, slug: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" placeholder="dsa-notes" /></label>
                    <label className="font-bold text-sm">Board<select value={productForm.board} onChange={e => setProductForm({ ...productForm, board: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal"><option>MSBTE</option><option>DBATU</option></select></label>
                    <label className="font-bold text-sm">Department<input value={productForm.department} onChange={e => setProductForm({ ...productForm, department: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" placeholder="Computer Engineering" /></label>
                    <label className="font-bold text-sm">Semester<input type="number" min="1" max="8" value={productForm.semester} onChange={e => setProductForm({ ...productForm, semester: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Type<select value={productForm.type} onChange={e => setProductForm({ ...productForm, type: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal"><option>Notes</option><option>IMP Questions</option><option>Mini Project</option><option>Micro Project</option><option>Project Report</option><option>Source Code</option><option>Practical File</option></select></label>
                    <label className="font-bold text-sm">Price ₹ *<input required type="number" min="0" step="1" value={productForm.price} onChange={e => setProductForm({ ...productForm, price: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Original price ₹<input type="number" min="0" step="1" value={productForm.original_price} onChange={e => setProductForm({ ...productForm, original_price: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Emoji<input value={productForm.emoji} onChange={e => setProductForm({ ...productForm, emoji: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Rating<input type="number" min="0" max="5" step="0.1" value={productForm.rating} onChange={e => setProductForm({ ...productForm, rating: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Sales count<input type="number" min="0" step="1" value={productForm.sales} onChange={e => setProductForm({ ...productForm, sales: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                  </div>
                  <label className="block font-bold text-sm mt-3">Description<textarea rows={3} value={productForm.description} onChange={e => setProductForm({ ...productForm, description: e.target.value })} className="w-full border rounded-3xl px-4 py-3 mt-1 font-normal" placeholder="What students get, subjects/units, source code/report included or not…" /></label>
                  <div className="grid sm:grid-cols-2 gap-3 mt-3">
                    <label className="font-bold text-sm">Cover storage path<input value={productForm.cover_path} onChange={e => setProductForm({ ...productForm, cover_path: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" placeholder="products/dsa/cover.webp (private)" /></label>
                    <label className="font-bold text-sm">Upload cover image<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => setCoverFile(e.target.files?.[0] || null)} className="w-full border rounded-2xl px-4 py-2.5 mt-1 font-normal bg-white" /></label>
                    <label className="font-bold text-sm">Private file_path<input value={productForm.file_path} onChange={e => setProductForm({ ...productForm, file_path: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" placeholder="dsa/dsa-notes.pdf" /></label>
                    <label className="font-bold text-sm">Upload private PDF/ZIP<input type="file" accept=".pdf,.zip,.doc,.docx,.ppt,.pptx,application/pdf,application/zip" onChange={e => setProductFile(e.target.files?.[0] || null)} className="w-full border rounded-2xl px-4 py-2.5 mt-1 font-normal bg-white" /></label>
                  </div>
                  <label className="block font-bold text-sm mt-3">Gradient classes<input value={productForm.gradient} onChange={e => setProductForm({ ...productForm, gradient: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                  <div className="flex flex-wrap gap-5 mt-4 font-bold">
                    <label className="flex items-center gap-2"><input type="checkbox" checked={productForm.published} onChange={e => setProductForm({ ...productForm, published: e.target.checked })} className="w-5 h-5 accent-violet-700" /> Published</label>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={productForm.featured} onChange={e => setProductForm({ ...productForm, featured: e.target.checked })} className="w-5 h-5 accent-violet-700" /> Featured</label>
                  </div>
                  <button disabled={adminBusy === 'product-save'} className="w-full sm:w-auto mt-5 bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-8 py-3.5 rounded-full font-black disabled:opacity-40">{adminBusy === 'product-save' ? 'Saving…' : editingProductId ? 'Save Product' : 'Add Product'}</button>
                </form>

                <input aria-label="Search products" value={productSearch} onChange={e => setProductSearch(e.target.value)} placeholder="🔍 Search products by title, board, semester, type or file…" className="w-full border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm mt-5" />
                <p className="text-sm font-semibold text-slate-500 mt-3">Showing {filteredAdminProducts.length} of {adminProducts.length} product(s) · {productsWithoutFile.length} published without file</p>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-3">
                  {filteredAdminProducts.map(product => (
                    <div key={product.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0 overflow-hidden">
                      <Cover item={product} />
                      <div className="flex flex-wrap gap-2 mt-3">
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${product.published ? 'bg-emerald-100' : 'bg-slate-200'}`}>{product.published ? 'PUBLISHED' : 'UNPUBLISHED'}</span>
                        {product.featured && <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-amber-100">⭐ FEATURED</span>}
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${product.file_path ? 'bg-violet-100' : 'bg-pink-100'}`}>{product.file_path ? '🔒 FILE READY' : '⚠️ NO FILE'}</span>
                      </div>
                      <div className="text-sm text-slate-600 mt-2 break-words [overflow-wrap:anywhere]">{product.board} · {product.department} · Sem {product.semester} · {product.type}<br /><b className="text-violet-950 text-lg">{inr(product.price)}</b>{product.original_price ? <s className="ml-2">{inr(product.original_price)}</s> : null} · {product.file_path ? '✅ Private PDF attached' : '⚠️ No private PDF'}<br />ID: <code>{product.id}</code>{product.file_path && <><br />File: <code className="break-all">{product.file_path}</code></>}</div>
                      <div className="grid grid-cols-2 gap-2 mt-3">
                        <button onClick={() => editProduct(product)} className="py-2.5 rounded-full bg-violet-700 text-white font-extrabold text-sm">✏️ Edit</button>
                        <button disabled={adminBusy === `product-${product.id}`} onClick={() => quickProduct(product, { published: !product.published }, product.published ? 'unpublished' : 'published')} className="py-2.5 rounded-full bg-violet-100 font-extrabold text-sm disabled:opacity-40">{product.published ? 'Unpublish' : 'Publish'}</button>
                        <button disabled={adminBusy === `product-${product.id}`} onClick={() => quickProduct(product, { featured: !product.featured }, product.featured ? 'removed from featured' : 'featured')} className="py-2.5 rounded-full bg-amber-100 font-extrabold text-sm disabled:opacity-40">{product.featured ? 'Unfeature' : '⭐ Feature'}</button>
                        <button disabled={adminBusy === `product-${product.id}`} onClick={() => deleteProduct(product)} className="py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm disabled:opacity-40">🗑️ Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
                {!filteredAdminProducts.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500 mt-3">No products match your search.</p>}
              </>)}

              {adminTab === 'bundles' && (<>
                <form onSubmit={saveBundle} className="bg-white rounded-[2rem] p-5 shadow-soft mt-4">
                  <div className="flex flex-wrap items-center gap-3"><h3 className="text-2xl font-black">{editingBundleId ? '✏️ Edit Bundle' : '➕ Add Bundle'}</h3>{editingBundleId && <button type="button" onClick={resetBundleForm} className="ml-auto px-4 py-2 rounded-full bg-violet-100 font-bold">Cancel edit</button>}</div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
                    <label className="font-bold text-sm">Title *<input required value={bundleForm.title} onChange={e => setBundleForm({ ...bundleForm, title: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" placeholder="Sem 3 Complete Bundle" /></label>
                    <label className="font-bold text-sm">Bundle ID {editingBundleId ? '(locked)' : '(blank = auto)'}<input disabled={Boolean(editingBundleId)} value={bundleForm.id} onChange={e => setBundleForm({ ...bundleForm, id: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal disabled:bg-violet-50" placeholder="b3" /></label>
                    <label className="font-bold text-sm">Semester<input type="number" min="1" max="8" value={bundleForm.semester} onChange={e => setBundleForm({ ...bundleForm, semester: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Price ₹ *<input required type="number" min="0" step="1" value={bundleForm.price} onChange={e => setBundleForm({ ...bundleForm, price: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Original price ₹<input type="number" min="0" step="1" value={bundleForm.original_price} onChange={e => setBundleForm({ ...bundleForm, original_price: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Emoji<input value={bundleForm.emoji} onChange={e => setBundleForm({ ...bundleForm, emoji: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                  </div>
                  <label className="block font-bold text-sm mt-3">Gradient classes<input value={bundleForm.gradient} onChange={e => setBundleForm({ ...bundleForm, gradient: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                  <div className="mt-4">
                    <b>Included products ({bundleForm.product_ids.length})</b>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-2 max-h-72 overflow-y-auto pr-1">
                      {adminProducts.map(product => (
                        <label key={product.id} className="flex items-start gap-2 bg-violet-50 rounded-2xl p-3 font-semibold text-sm min-w-0">
                          <input type="checkbox" className="w-5 h-5 accent-violet-700 shrink-0" checked={bundleForm.product_ids.includes(product.id)}
                            onChange={e => setBundleForm({ ...bundleForm, product_ids: e.target.checked ? [...bundleForm.product_ids, product.id] : bundleForm.product_ids.filter(id => id !== product.id) })} />
                          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{product.title}<span className="block text-xs text-slate-500">{inr(product.price)} · Sem {product.semester}{product.published ? '' : ' · unpublished'}</span></span>
                        </label>
                      ))}
                    </div>
                    {!adminProducts.length && <p className="text-sm text-slate-500 mt-2">Add products first, then include them in a bundle.</p>}
                  </div>
                  <label className="flex items-center gap-2 mt-4 font-bold"><input type="checkbox" checked={bundleForm.published} onChange={e => setBundleForm({ ...bundleForm, published: e.target.checked })} className="w-5 h-5 accent-violet-700" /> Published</label>
                  <button disabled={adminBusy === 'bundle-save'} className="w-full sm:w-auto mt-5 bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-8 py-3.5 rounded-full font-black disabled:opacity-40">{adminBusy === 'bundle-save' ? 'Saving…' : editingBundleId ? 'Save Bundle' : 'Add Bundle'}</button>
                </form>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-5">
                  {adminBundles.map(bundle => {
                    const included = adminBundleProducts.filter(x => x.bundle_id === bundle.id);
                    return (
                      <div key={bundle.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0 overflow-hidden">
                        <Cover item={bundle} />
                        <div className="flex flex-wrap gap-2 mt-3"><span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${bundle.published ? 'bg-emerald-100' : 'bg-slate-200'}`}>{bundle.published ? 'PUBLISHED' : 'UNPUBLISHED'}</span><span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-violet-100">{included.length} PRODUCT(S)</span></div>
                        <div className="text-sm text-slate-600 mt-2 break-words [overflow-wrap:anywhere]"><b className="text-violet-950 text-lg">{inr(bundle.price)}</b>{bundle.original_price ? <s className="ml-2">{inr(bundle.original_price)}</s> : null} · Sem {bundle.semester}<br />{included.map(x => adminItemTitle(x.product_id)).join(', ') || '⚠️ No products included'}</div>
                        <div className="grid grid-cols-2 gap-2 mt-3">
                          <button onClick={() => editBundle(bundle)} className="py-2.5 rounded-full bg-violet-700 text-white font-extrabold text-sm">✏️ Edit</button>
                          <button disabled={adminBusy === `bundle-${bundle.id}`} onClick={() => deleteBundle(bundle)} className="py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm disabled:opacity-40">🗑️ Delete</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {!adminBundles.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500 mt-4">No bundles yet.</p>}
              </>)}

              {adminTab === 'coupons' && (<>
                <form onSubmit={saveCoupon} className="bg-white rounded-[2rem] p-5 shadow-soft mt-4">
                  <div className="flex flex-wrap items-center gap-3"><h3 className="text-2xl font-black">{editingCouponCode ? '✏️ Edit Coupon' : '➕ Add Coupon'}</h3>{editingCouponCode && <button type="button" onClick={resetCouponForm} className="ml-auto px-4 py-2 rounded-full bg-violet-100 font-bold">Cancel edit</button>}</div>
                  <p className="text-sm text-slate-600 mt-1">Active coupons apply at checkout and the final amount is checked again before payment approval.</p>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
                    <label className="font-bold text-sm">Code *<input required value={couponForm.code} onChange={e => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal uppercase" placeholder="STUDY20" /></label>
                    <label className="font-bold text-sm">Percent off *<input required type="number" min="1" max="90" value={couponForm.percent_off} onChange={e => setCouponForm({ ...couponForm, percent_off: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" /></label>
                    <label className="font-bold text-sm">Applies to<select value={couponForm.applies_to} onChange={e => setCouponForm({ ...couponForm, applies_to: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal"><option value="bundles">Bundles only</option><option value="all">Everything</option></select></label>
                    <label className="flex items-center gap-2 font-bold pt-7"><input type="checkbox" checked={couponForm.active} onChange={e => setCouponForm({ ...couponForm, active: e.target.checked })} className="w-5 h-5 accent-violet-700" /> Active</label>
                  </div>
                  <button disabled={adminBusy === 'coupon-save'} className="w-full sm:w-auto mt-5 bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-8 py-3.5 rounded-full font-black disabled:opacity-40">{adminBusy === 'coupon-save' ? 'Saving…' : editingCouponCode ? 'Save Coupon' : 'Add Coupon'}</button>
                </form>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-5">
                  {adminCoupons.map(couponRow => (
                    <div key={couponRow.code} className="bg-white rounded-3xl p-5 shadow-soft min-w-0 overflow-hidden">
                      <div className="flex flex-wrap items-center gap-2"><b className="text-2xl tracking-wide break-all">{couponRow.code}</b><span className={`ml-auto px-2.5 py-1 rounded-full text-[11px] font-black ${couponRow.active ? 'bg-emerald-100' : 'bg-slate-200'}`}>{couponRow.active ? 'ACTIVE' : 'INACTIVE'}</span></div>
                      <p className="text-slate-600 mt-2"><b>{couponRow.percent_off}% off</b> · {couponRow.applies_to === 'all' ? 'everything' : 'bundles only'}</p>
                      <div className="grid grid-cols-3 gap-2 mt-4">
                        <button onClick={() => editCoupon(couponRow)} className="min-w-0 px-1 py-2.5 rounded-full bg-violet-700 text-white font-extrabold text-sm whitespace-nowrap">✏️ Edit</button>
                        <button disabled={adminBusy === `coupon-${couponRow.code}`} onClick={() => toggleCoupon(couponRow)} className="min-w-0 px-1 py-2.5 rounded-full bg-violet-100 font-extrabold text-sm whitespace-nowrap disabled:opacity-40">{couponRow.active ? 'Disable' : 'Enable'}</button>
                        <button disabled={adminBusy === `coupon-${couponRow.code}`} onClick={() => deleteCoupon(couponRow)} className="min-w-0 px-1 py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm whitespace-nowrap disabled:opacity-40">🗑️ Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
                {!adminCoupons.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500 mt-4">No coupons yet.</p>}
              </>)}

              {adminTab === 'students' && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4"><h3 className="text-2xl font-black">🎓 Accounts</h3><span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{adminStudents.filter(x => x.role === 'student').length} student(s) · {adminStudents.length} account(s)</span><span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold text-sm">🟢 {adminStudents.filter(x => presenceInfo(x.last_seen_at, presenceNow).online).length} online now</span></div>
                <input value={studentSearch} onChange={e => setStudentSearch(e.target.value)} placeholder="🔍 Search name, email, phone, course or university…" className="w-full border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm mt-4" />
                <p className="text-sm font-semibold text-slate-500 mt-3">Showing {filteredAdminStudents.length} of {adminStudents.length} account(s), including owner/co-admin accounts. Suspension blocks new manual-payment submissions.</p>
                <div className="space-y-3 mt-3">
                  {filteredAdminStudents.map(student => {
                    const stats = studentOrderStats[student.id] || { orders: 0, spent: 0 };
                    const studentIsOwner = student.role === 'admin' || student.email?.toLowerCase() === ADMIN_EMAIL;
                    const studentIsCoAdmin = student.role === 'co_admin';
                    const presence = presenceInfo(student.last_seen_at, presenceNow);
                    return (
                      <div key={student.id} className="bg-white rounded-3xl p-5 shadow-soft min-w-0 overflow-hidden">
                        <div className="flex flex-wrap items-start gap-3">
                          <Avatar src={student.avatar_url} name={student.full_name} email={student.email} className="w-12 h-12 text-base" />
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2"><b className="text-lg break-words [overflow-wrap:anywhere]">{student.full_name || student.email}</b><span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${studentIsOwner ? 'bg-amber-100' : studentIsCoAdmin ? 'bg-violet-100 text-violet-800' : student.suspended ? 'bg-pink-100 text-pink-700' : 'bg-emerald-100'}`}>{studentIsOwner ? '👑 OWNER ADMIN' : studentIsCoAdmin ? '🛡️ CO-ADMIN' : student.suspended ? '⛔ SUSPENDED' : '✅ ACTIVE'}</span><span title={student.last_seen_at ? `Last seen ${fmtDateTime(student.last_seen_at)}` : 'Never seen online'} className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-black ${presence.online ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}><span className={`w-2 h-2 rounded-full ${presence.online ? 'bg-emerald-500' : 'bg-slate-400'}`} />{presence.online ? 'ONLINE' : presence.label.toUpperCase()}</span></div>
                            <div className="text-sm text-slate-600 mt-1 break-words [overflow-wrap:anywhere]">
                              {student.email}{student.phone ? ` · ${student.phone}` : ''}<br />
                              {[student.course, student.university].filter(Boolean).join(' · ') || 'Course/university not added'} · Joined {fmtDate(student.created_at)}<br />
                              <b>{stats.orders}</b> order(s) · <b>{inr(Math.round(stats.spent))}</b> spent (paid)
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2 mt-3">
                          {isOwner && <a className="px-4 py-2 rounded-full bg-violet-100 font-bold text-sm" href={`mailto:${student.email}`}>✉️ Email</a>}
                          {isOwner && student.phone && <a className="px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 font-bold text-sm" href={`https://wa.me/${String(student.phone).replace(/\D/g, '')}`} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
                          {(studentIsOwner || studentIsCoAdmin) && <span className="px-4 py-2 rounded-full bg-slate-100 text-slate-600 font-bold text-sm">Protected team account</span>}
                          {!studentIsOwner && !studentIsCoAdmin && (
                            <button disabled={adminBusy === `student-${student.id}`} onClick={() => setStudentSuspended(student, !student.suspended)}
                              className={`px-4 py-2 rounded-full font-extrabold text-sm disabled:opacity-40 ${student.suspended ? 'bg-emerald-600 text-white' : 'bg-pink-600 text-white'}`}>
                              {student.suspended ? '✅ Unsuspend' : '⛔ Suspend'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {!filteredAdminStudents.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500">No students match your search.</p>}
                </div>
              </>)}

              {adminTab === 'team' && isOwner && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4">
                  <h3 className="text-2xl font-black">🛡️ Team / Co-Admins</h3>
                  <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{coAdmins.length} co-admin(s)</span>
                </div>
                <p className="text-sm text-slate-600 mt-1">Only you, the owner, can assign or remove co-admins. A co-admin gets limited Admin Dashboard access — payments, products, students, notifications and more — but cannot assign/remove co-admins, change the owner, change security settings or read the audit log.</p>
                {coAdminNeedsMigration && (
                  <div className="mt-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-4 text-sm font-semibold">
                    ⚠️ Owner: run <code>supabase/migrations/0014_co_admin.sql</code> in the Supabase SQL Editor first. Assign/remove stays blocked by the database until then.
                  </div>
                )}
                <form onSubmit={assignCoAdmin} className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4">
                  <h4 className="font-black text-lg">Assign Co-Admin</h4>
                  <p className="text-sm text-slate-500 mt-1">The person must first create a normal StudyHub account. Enter that existing account email:</p>
                  <div className="flex flex-col sm:flex-row gap-3 mt-3">
                    <input type="email" required value={coAdminEmail} onChange={e => setCoAdminEmail(e.target.value)} placeholder="student@example.com" autoComplete="email" className="flex-1 min-w-0 border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm" />
                    <button disabled={adminBusy === 'co-admin-assign'} className="shrink-0 px-6 py-3 rounded-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-black disabled:opacity-40">
                      {adminBusy === 'co-admin-assign' ? 'Assigning…' : '🛡️ Make Co-Admin'}
                    </button>
                  </div>
                </form>
                <div className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4">
                  <h4 className="font-black text-lg">Current Team</h4>
                  <div className="space-y-3 mt-3">
                    <div className="border border-amber-100 bg-amber-50 rounded-3xl p-4 flex flex-wrap items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-full bg-gradient-to-br from-amber-400 to-orange-600 text-white flex items-center justify-center font-black shrink-0">👑</div>
                      <div className="flex-1 min-w-0">
                        <b className="break-words [overflow-wrap:anywhere]">{profile?.full_name || 'StudyHub Owner'}</b>
                        <span className="ml-2 px-2.5 py-1 rounded-full bg-amber-100 text-[11px] font-black">👑 OWNER ADMIN</span>
                        <div className="text-sm text-slate-600 break-all">{ADMIN_EMAIL}</div>
                      </div>
                    </div>
                    {coAdmins.map(coAdmin => (
                      <div key={coAdmin.id} className="border border-violet-50 rounded-3xl p-4 flex flex-wrap items-center gap-3 min-w-0">
                        <Avatar src={coAdmin.avatar_url} name={coAdmin.full_name} email={coAdmin.email} className="w-12 h-12 text-base" />
                        <div className="flex-1 min-w-0">
                          <b className="break-words [overflow-wrap:anywhere]">{coAdmin.full_name || coAdmin.email}</b>
                          <span className="ml-2 px-2.5 py-1 rounded-full bg-violet-100 text-violet-800 text-[11px] font-black">🛡️ CO-ADMIN</span>{coAdmin.suspended && <span className="ml-2 px-2.5 py-1 rounded-full bg-pink-100 text-pink-700 text-[11px] font-black">SUSPENDED</span>}
                          <div className="text-sm text-slate-600 break-all">{coAdmin.email}{coAdmin.phone ? ` · ${coAdmin.phone}` : ''} · Joined {fmtDate(coAdmin.created_at)}</div>
                        </div>
                        <button disabled={adminBusy === `co-admin-remove-${coAdmin.id}`} onClick={() => removeCoAdmin(coAdmin)} className="shrink-0 px-4 py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm disabled:opacity-40">
                          {adminBusy === `co-admin-remove-${coAdmin.id}` ? 'Removing…' : 'Remove Co-Admin'}
                        </button>
                      </div>
                    ))}
                    {!coAdmins.length && <p className="text-slate-500">No co-admins yet. Assign one using an existing student account email above.</p>}
                  </div>
                </div>
                <div className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4 overflow-hidden">
                  <h4 className="font-black text-lg">Who Can Do What</h4>
                  <p className="text-sm text-slate-500 mt-1">Permissions are enforced securely for every account.</p>
                  <div className="overflow-x-auto no-scrollbar mt-4 -mx-1 px-1">
                    <table className="w-full text-xs sm:text-sm">
                      <thead><tr className="text-left text-slate-500"><th className="py-2 pr-3">Action</th><th className="py-2 px-2">👑 Owner</th><th className="py-2 px-2">🛡️ Co-Admin</th><th className="py-2 px-2">🎓 Student</th></tr></thead>
                      <tbody className="[&_td]:py-2.5 [&_td]:px-2 [&_tr]:border-t [&_tr]:border-violet-50 font-semibold">
                        {[['Open Admin Dashboard','✅','✅','❌'],['Approve / reject manual UPI payments','✅','✅','❌'],['Add / edit products, bundles & coupons','✅','✅','❌'],['Manage students, quiz, doubts & notifications','✅','✅','❌'],['Support messages & payment CSV export','✅','❌','❌'],['Assign / remove co-admins','✅','❌','❌'],['Change owner admin','✅','❌','❌'],['Security settings & audit log','✅','❌','❌'],['Read Admin Security Policy','✅','✅','❌'],['Buy notes & view purchased files','✅','✅','✅']].map(row=>(
                          <tr key={row[0]}><td className="pr-3">{row[0]}</td><td>{row[1]}</td><td>{row[2]}</td><td>{row[3]}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>)}

              {adminTab === 'resources' && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4">
                  <h3 className="text-2xl font-black">📚 Free Resources &amp; Drive Sync</h3>
                  <button disabled={adminBusy === 'drive-sync'} onClick={runDriveSync} className="ml-auto px-5 py-2.5 rounded-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-extrabold disabled:opacity-40">{adminBusy === 'drive-sync' ? 'Syncing…' : '🔄 Run Drive Sync'}</button>
                </div>
                <p className="text-sm text-slate-600 mt-1">Sync imports/updates metadata from your four Drive folders without duplicates. Counts below are published files shown to students. Files are delivered to signed-in students through StudyHub — Drive file IDs and links are not shown in the student app.</p>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
                  <div className="bg-violet-700 text-white rounded-3xl p-5 shadow-soft min-w-0"><div className="text-4xl">🗂️</div><div className="text-3xl font-black mt-2">{adminOverview.resources.toLocaleString('en-IN')}</div><div className="font-extrabold">Total published resources</div><div className="text-sm text-violet-100 mt-1">From 4 Drive folders, grouped into the 3 sections.</div></div>
                  {resourceSections.map(sec => (
                    <button key={sec.key} onClick={() => goLibrary(sec.key)} className="text-left bg-white rounded-3xl p-5 shadow-soft min-w-0">
                      <div className="text-4xl">{sec.emoji}</div>
                      <div className="text-3xl font-black mt-2">{(adminResourceCounts[sec.key] || 0).toLocaleString('en-IN')}</div>
                      <div className="font-extrabold">{sec.title}</div>
                      <div className="text-sm text-slate-500 mt-1">{sec.blurb}</div>
                      <div className="text-violet-700 font-extrabold text-sm mt-3">Open section →</div>
                    </button>
                  ))}
                </div>
                <div className="bg-white rounded-3xl p-5 shadow-soft mt-4">
                  <h4 className="text-xl font-black">Last sync runs</h4>
                  <div className="space-y-3 mt-3">
                    {adminSyncRuns.map(run => (
                      <div key={run.id} className="border border-violet-50 rounded-2xl p-3 min-w-0">
                        <div className="flex flex-wrap gap-2 items-center"><b>{run.source}</b><span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${run.error ? 'bg-pink-100 text-pink-700' : 'bg-emerald-100'}`}>{run.error ? 'ERROR' : 'OK'}</span><span className="ml-auto text-xs text-slate-500">{fmtDateTime(run.started_at)}</span></div>
                        <div className="text-sm text-slate-600 mt-1 break-words [overflow-wrap:anywhere]">Found {run.found ?? 0} · Added/imported {run.added ?? 0} · Updated {run.updated ?? 0} · Skipped {run.skipped ?? 0}{run.finished_at ? ` · Finished ${fmtDateTime(run.finished_at)}` : ''}{run.error ? <><br /><span className="text-pink-700 font-semibold">{run.error}</span></> : null}</div>
                      </div>
                    ))}
                    {!adminSyncRuns.length && <p className="text-slate-500">No sync runs recorded yet. Run Drive Sync to import resources.</p>}
                  </div>
                </div>
              </>)}

              {adminTab === 'notifications' && (<>
                {notifNeedsMigration && <div className="mt-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-4 text-sm font-semibold">⚠️ Admin: run <code>supabase/migrations/0008_notifications_presence.sql</code> and <code>0009_notifications_history_fix.sql</code> in the Supabase SQL Editor to enable notifications and live-visitor heartbeat.</div>}
                <form onSubmit={sendAdminNotification} className="bg-white rounded-3xl p-5 shadow-soft mt-4 space-y-3">
                  <h3 className="text-xl font-black">🔔 Send Notification</h3>
                  <p className="text-sm text-slate-500">Send to all students, one individual student, or one team co-admin. They see it in the bell panel with an unread badge.</p>
                  <input required maxLength={160} value={notifForm.title} onChange={e => setNotifForm({ ...notifForm, title: e.target.value })} placeholder="Title — e.g. New PYQ papers added" className="w-full border rounded-2xl px-4 py-3" />
                  <textarea required maxLength={2000} value={notifForm.body} onChange={e => setNotifForm({ ...notifForm, body: e.target.value })} placeholder="Message for students…" rows={3} className="w-full border rounded-2xl px-4 py-3" />
                  <input maxLength={1000} value={notifForm.link} onChange={e => setNotifForm({ ...notifForm, link: e.target.value })} placeholder="Optional link — /?section=pyq or a Telegram / WhatsApp link" className="w-full border rounded-2xl px-4 py-3" />
                  <div className="grid sm:grid-cols-3 gap-3">
                    {[['all','📣 All students'],['student','👤 Individual student'],['team','🛡️ Team co-admin']].map(([mode,label]) => (
                      <label key={mode} className={`rounded-2xl border p-4 font-extrabold cursor-pointer ${notifForm.recipientMode === mode ? 'border-violet-600 bg-violet-50' : 'border-violet-100'}`}>
                        <input type="radio" name="notif-recipient" className="mr-2" checked={notifForm.recipientMode === mode} onChange={() => setNotifForm({ ...notifForm, recipientMode: mode, recipient: '', studentSearch: '' })} />
                        {label}
                      </label>
                    ))}
                  </div>
                  {notifForm.recipientMode !== 'all' && (<>
                    <input value={notifForm.studentSearch} onChange={e => setNotifForm({ ...notifForm, studentSearch: e.target.value })} placeholder={notifForm.recipientMode === 'team' ? 'Search co-admin by name or email…' : isOwner ? 'Search student by name, email, phone or course…' : 'Search student by name or course…'} className="w-full border rounded-full px-4 py-3" />
                    <select required value={notifForm.recipient} onChange={e => setNotifForm({ ...notifForm, recipient: e.target.value })} className="w-full border rounded-full px-4 py-3 bg-white font-semibold">
                      <option value="">{notifForm.recipientMode === 'team' ? 'Select co-admin…' : 'Select student…'}</option>
                      {adminStudents.filter(x => x.role === (notifForm.recipientMode === 'team' ? 'co_admin' : 'student') && `${x.full_name || ''} ${x.email} ${x.phone || ''} ${x.course || ''}`.toLowerCase().includes(notifForm.studentSearch.toLowerCase()))
                        .map(x => <option key={x.id} value={x.id}>{x.full_name || x.email} — {x.email}{x.role === 'co_admin' ? ' · Co-admin' : x.course ? ` · ${x.course}` : ''}</option>)}
                    </select>
                    {!adminStudents.some(x => x.role === (notifForm.recipientMode === 'team' ? 'co_admin' : 'student')) && <p className="text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2">{notifForm.recipientMode === 'team' ? 'No co-admin account is available yet. Assign one from Team first.' : 'No student account is available yet.'}</p>}
                  </>)}
                  <button disabled={adminBusy === 'notification-send'} className="w-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white py-3.5 rounded-full font-black disabled:opacity-40">
                    {adminBusy === 'notification-send' ? 'Sending…' : notifForm.recipientMode === 'all' ? '📣 Send to All Students' : notifForm.recipientMode === 'team' ? '🔔 Send to Selected Co-Admin' : '🔔 Send to Selected Student'}
                  </button>
                </form>
                <div className="bg-white rounded-3xl p-5 shadow-soft mt-4">
                  <div className="flex items-center gap-3"><h3 className="text-xl font-black">Notification History</h3>
                    <button disabled={adminNotifLoading} onClick={loadAdminNotifications} className="ml-auto px-4 py-2 rounded-full bg-violet-100 text-violet-800 font-extrabold text-sm disabled:opacity-40">{adminNotifLoading ? 'Refreshing…' : '↻ Refresh'}</button></div>
                  {adminNotifError && <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2 mt-3">Admin detail: {adminNotifError} — run migration 0009 if this persists.</p>}
                  <div className="space-y-2 mt-3">
                    {mergeNotifications(adminNotifications, notifItems).map(n => (
                      <div key={n.id} className="border border-violet-50 rounded-2xl p-4 min-w-0">
                        <div className="flex flex-wrap gap-2 items-center"><b className="break-words">{n.title}</b>
                          <span className="px-2.5 py-1 rounded-full bg-violet-100 text-[11px] font-black">{n.recipient_id ? '👤 ' + (adminStudents.find(x => x.id === n.recipient_id)?.email || 'Individual') : '📣 ALL STUDENTS'}</span>
                          <span className="ml-auto text-xs text-slate-500">{fmtDateTime(n.created_at)}</span></div>
                        <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap break-words">{n.body}</p>
                        {safeNotificationLink(n.link) && <a href={safeNotificationLink(n.link)} target="_blank" rel="noreferrer" className="text-sm font-bold text-violet-700 break-all">{safeNotificationLink(n.link)}</a>}
                        <div><button disabled={adminBusy === `notification-${n.id}`} onClick={() => deleteAdminNotification(n.id)} className="mt-2 px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-bold text-sm disabled:opacity-40">Delete</button></div>
                      </div>
                    ))}
                    {!mergeNotifications(adminNotifications, notifItems).length && <p className="text-slate-500">{adminNotifLoading ? 'Loading notification history…' : 'No notifications sent yet.'}</p>}
                  </div>
                </div>
              </>)}


              {adminTab === 'quiz' && (
                <Suspense fallback={<div role="status" className="p-8 text-center font-extrabold text-violet-800">Loading quiz admin…</div>}><AdminDbatuQuiz key={user?.id || 'guest'} accountId={user?.id || ''} supabase={supabase} user={user} setMsg={setMsg} navigate={navigate} /></Suspense>
              )}

              {adminTab === 'doubts' && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4">
                  <h3 className="text-2xl font-black">🙋 Student Doubts</h3>
                  <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{adminDoubts.length} doubt(s)</span>
                  <span className="px-3 py-1 rounded-full bg-pink-100 text-pink-700 font-bold text-sm">🚩 {adminDoubts.reduce((a, d) => a + Number(d.reports_count || 0), 0)} report(s)</span>
                  <button onClick={loadDoubts} className="ml-auto px-4 py-2 rounded-full bg-white border border-violet-200 font-extrabold text-sm">↻ Refresh</button>
                  <button onClick={() => navigate('doubts')} className="px-4 py-2 rounded-full bg-violet-700 text-white font-extrabold text-sm">Open Doubts Page</button>
                </div>
                {doubtsNeedsMigration && <p className="mt-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-4 text-sm font-semibold">Run migration <code>0010_quiz_doubts_auth.sql</code> so doubts sync for all students.</p>}
                <div className="space-y-3 mt-4">
                  {[...adminDoubts].sort((a, b) => Number(b.reports_count || 0) - Number(a.reports_count || 0)).map(d => (
                    <div key={d.id} className="bg-white rounded-3xl p-4 sm:p-5 shadow-soft min-w-0">
                      <div className="flex flex-wrap gap-2 text-xs font-black">
                        {d.pinned && <span className="px-2.5 py-1 rounded-full bg-amber-100">📌 PINNED</span>}
                        <span className={`px-2.5 py-1 rounded-full ${d.status === 'resolved' ? 'bg-emerald-100' : 'bg-violet-100'}`}>{d.status}</span>
                        {d.subject && <span className="px-2.5 py-1 rounded-full bg-slate-100">{d.subject}</span>}
                        {d.hidden && <span className="px-2.5 py-1 rounded-full bg-pink-100 text-pink-700">HIDDEN</span>}
                        {(d.reports_count || 0) > 0 && <span className="px-2.5 py-1 rounded-full bg-pink-100 text-pink-700">🚩 {d.reports_count}</span>}
                        <span className="ml-auto text-slate-400">{fmtDate(d.created_at)}</span>
                      </div>
                      <p className="font-extrabold mt-2 break-words [overflow-wrap:anywhere]">{d.title}</p>
                      <p className="text-sm text-slate-600 mt-1 break-words [overflow-wrap:anywhere]">{d.body}</p>
                      <div className="flex items-center gap-2 mt-2"><Avatar src={d.author_avatar_url} name={d.author_name} email="" className="w-8 h-8 text-[11px]" /><p className="text-xs font-bold text-slate-400">By {d.author_name || 'Student'} · {(d.answers || []).length} answer(s){d.hidden ? ' · Hidden from students' : ''}</p></div>
                      {(d.answers || []).length > 0 && <div className="mt-3 space-y-2">{(d.answers || []).map(a => <div key={a.id} className="bg-violet-50 rounded-2xl p-3 text-sm"><b>{a.author_name || 'Student'}{a.is_admin_answer ? ' · Admin' : ''}</b><p className="mt-1 whitespace-pre-wrap break-words">{a.body}</p></div>)}</div>}
                      <form onSubmit={e => { e.preventDefault(); answerDoubt(d); }} className="mt-3 grid gap-2">
                        <label className="font-bold text-sm">Answer this doubt<textarea required minLength={2} rows={3} value={answerDrafts[d.id] || ''} onChange={e => setAnswerDrafts(prev => ({ ...prev, [d.id]: e.target.value }))} placeholder="Write a clear answer for the student…" className="w-full border border-violet-100 rounded-2xl px-4 py-3 mt-1 font-normal bg-white" /></label>
                        <button type="submit" className="justify-self-start px-5 py-2.5 rounded-full bg-violet-700 text-white font-extrabold text-sm">💬 Post Answer</button>
                      </form>
                      <div className="flex flex-wrap gap-2 mt-3">
                        <button onClick={() => { navigate('doubts'); setOpenDoubtId(d.id); }} className="px-4 py-2 rounded-full bg-violet-100 text-violet-800 font-extrabold text-sm">Open on Doubts Page</button>
                        <button onClick={() => updateDoubt(d, { pinned: !d.pinned }, d.pinned ? 'unpinned' : 'pinned')} className="px-4 py-2 rounded-full bg-amber-100 font-extrabold text-sm">{d.pinned ? 'Unpin' : '📌 Pin'}</button>
                        <button onClick={() => updateDoubt(d, { status: d.status === 'resolved' ? 'open' : 'resolved' }, d.status === 'resolved' ? 'reopened' : 'marked resolved')} className="px-4 py-2 rounded-full bg-emerald-100 font-extrabold text-sm">{d.status === 'resolved' ? 'Reopen' : '✅ Resolve'}</button>
                        <button onClick={() => updateDoubt(d, { hidden: !d.hidden }, d.hidden ? 'unhidden' : 'hidden')} className="px-4 py-2 rounded-full bg-slate-200 font-extrabold text-sm">{d.hidden ? 'Unhide' : 'Hide'}</button>
                        <button onClick={() => deleteDoubt(d)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">🗑️ Delete</button>
                      </div>
                    </div>
                  ))}
                  {!adminDoubts.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500">No student doubts yet.</p>}
                </div>
              </>)}


              {adminTab === 'security' && (<>
                <AdminSecurityPolicyContent isOwner={isOwner} />
                {isOwner ? (
                  <div className="bg-white rounded-[2rem] shadow-soft border border-violet-50 p-4 sm:p-6 mt-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <h4 className="font-black text-lg">🧾 Owner Audit Log</h4>
                        <p className="text-sm text-slate-500 mt-1">Latest 100 logged payment reviews, co-admin changes and product publish/unpublish/delete actions. Only the owner can view this log.</p>
                      </div>
                      <button disabled={adminAuditLoading} onClick={loadAdminAuditLog} className="shrink-0 px-5 py-2.5 rounded-full bg-violet-100 text-violet-800 font-extrabold text-sm disabled:opacity-40">
                        {adminAuditLoading ? 'Loading…' : '↻ Refresh Log'}
                      </button>
                    </div>
                    {adminAuditError && <p className="mt-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl px-4 py-3 text-sm font-semibold">{adminAuditError}</p>}
                    {!adminAuditError && adminAuditLoading && <p role="status" aria-live="polite" className="loading-state mt-4">Loading audit log…</p>}
                    {!adminAuditError && !adminAuditLoading && !adminAuditLog.length && (
                      <p className="mt-4 bg-violet-50 border border-violet-100 rounded-2xl px-4 py-3 text-sm font-semibold text-violet-900">No logged admin actions yet. New payment reviews, co-admin changes and product publish/unpublish/delete actions will appear here.</p>
                    )}
                    {!!adminAuditLog.length && (
                      <div className="space-y-3 mt-4">
                        {adminAuditLog.map(entry => (
                          <article key={entry.id} className="border border-violet-50 rounded-3xl p-4 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <b className="break-words [overflow-wrap:anywhere]">{entry.summary}</b>
                              <span className="px-2.5 py-1 rounded-full bg-violet-100 text-violet-800 text-[11px] font-black">{String(entry.action || 'admin_action').replaceAll('_', ' ').toUpperCase()}</span>
                              <span className="ml-auto text-xs text-slate-500">{fmtDateTime(entry.created_at)}</span>
                            </div>
                            <p className="text-sm text-slate-600 mt-2 break-all">
                              By {entry.actor_email || 'Unknown admin'} · {entry.actor_role === 'admin' ? 'Owner Admin' : entry.actor_role === 'co_admin' ? 'Co-Admin' : entry.actor_role === 'student' ? 'Student' : entry.actor_role ? String(entry.actor_role).replaceAll('_', ' ') : 'System'} · {String(entry.entity_type || 'record').replaceAll('_', ' ')} {entry.entity_id || ''}
                            </p>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="mt-4 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-4 text-sm font-semibold">🧾 The audit log and security settings are owner-only. Your key admin actions are recorded for the owner.</p>
                )}
              </>)}

              {adminTab === 'messages' && isOwner && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4"><h3 className="text-2xl font-black">✉️ Messages</h3><span className="px-3 py-1 rounded-full bg-amber-100 font-bold text-sm">{adminOverview.unread} unread</span></div>
                <input value={messageSearch} onChange={e => setMessageSearch(e.target.value)} placeholder="🔍 Search name, email or message…" className="w-full border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm mt-4" />
                <p className="text-sm font-semibold text-slate-500 mt-3">Showing {filteredAdminMessages.length} of {adminMessages.length} message(s)</p>
                <div className="space-y-3 mt-3">
                  {filteredAdminMessages.map(message => (
                    <div key={message.id} className={`bg-white rounded-3xl p-5 shadow-soft min-w-0 overflow-hidden ${message.is_read ? '' : 'ring-2 ring-violet-200'}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <b className="break-words [overflow-wrap:anywhere]">{message.name || 'Student'}</b>
                        {!message.is_read && <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-violet-700 text-white">UNREAD</span>}
                        {message.replied_at && <span className="px-2.5 py-1 rounded-full text-[11px] font-black bg-emerald-100">REPLIED {fmtDate(message.replied_at)}</span>}
                        <span className="ml-auto text-xs text-slate-500">{fmtDateTime(message.created_at)}</span>
                      </div>
                      {message.email && <div className="text-sm text-slate-500 mt-1 break-all">{message.email}</div>}
                      <p className="mt-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-slate-700">{message.body}</p>
                      <div className="flex flex-wrap gap-2 mt-4">
                        {message.email && <a className="px-4 py-2 rounded-full bg-violet-700 text-white font-extrabold text-sm" href={`mailto:${message.email}?subject=${encodeURIComponent('Re: StudyHub support')}&body=${encodeURIComponent(`Hi ${message.name || 'Student'},\n\nThank you for contacting StudyHub.\n\n`)}`}>✉️ Reply by Email</a>}
                        <a className="px-4 py-2 rounded-full bg-sky-500 text-white font-extrabold text-sm" href={TELEGRAM} target="_blank" rel="noreferrer">✈️ Telegram</a>
                        {!message.is_read && <button disabled={adminBusy === `message-${message.id}`} onClick={() => updateMessage(message, { is_read: true }, 'marked read')} className="px-4 py-2 rounded-full bg-violet-100 font-extrabold text-sm disabled:opacity-40">Mark Read</button>}
                        {!message.replied_at && <button disabled={adminBusy === `message-${message.id}`} onClick={() => updateMessage(message, { is_read: true, replied_at: new Date().toISOString() }, 'marked replied')} className="px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-sm disabled:opacity-40">Mark Replied</button>}
                        <button disabled={adminBusy === `message-${message.id}`} onClick={() => deleteMessage(message)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm disabled:opacity-40">🗑️ Delete</button>
                      </div>
                    </div>
                  ))}
                  {!filteredAdminMessages.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500">No messages match. Student contact messages will appear here.</p>}
                </div>
              </>)}
            </>)}
          </section>
        )}
      </main>

      <footer className="w-full max-w-[520px] mx-auto px-5 pb-[calc(7rem+env(safe-area-inset-bottom))]">
        <div className="bg-white border border-violet-100 rounded-[28px] px-5 py-6 text-sm min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <img src="/icons/icon-192.png?v=3" alt="" className="w-7 h-7 shrink-0 rounded-lg" /><b>StudyHub</b>
          </div>
          <p className="text-slate-500 mt-2">Premium notes, IMP questions &amp; projects for MSBTE &amp; DBATU.</p>
          <nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-2 mt-4 font-extrabold text-violet-800">
            <button onClick={() => navigate('privacy')} className="hover:text-violet-600">🔐 Privacy &amp; Security Policy</button>
            <button onClick={() => navigate('terms')} className="hover:text-violet-600">📄 Terms of Service</button>
          </nav>
          <div className="flex flex-col min-[430px]:flex-row flex-wrap gap-2 min-[430px]:gap-4 mt-3 font-semibold max-w-full min-w-0 break-words [overflow-wrap:anywhere]">
            <a href="mailto:studyhubowner@gmail.com">studyhubowner@gmail.com</a>
            <a href={TELEGRAM} target="_blank" rel="noreferrer">✈️ Telegram @StudyHubOwner</a>
          </div>
          <div className="text-xs text-slate-400 mt-4">© {new Date().getFullYear()} StudyHub · Refund</div>
        </div>
      </footer>

{user && page !== 'home' && page !== 'cart' && !['login','signup','forgot'].includes(page) && (
        <button type="button" onClick={() => navigate('cart')} aria-label={`Cart, ${cart.length} item${cart.length === 1 ? '' : 's'}`} className="fixed bottom-[calc(9.25rem+env(safe-area-inset-bottom))] md:bottom-24 right-3 md:right-5 z-40 w-12 h-12 rounded-full bg-violet-600 text-white text-lg shadow-soft flex items-center justify-center">
          <span aria-hidden="true" className="leading-none">🛒</span>
          <span aria-hidden="true" className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-pink-600 ring-2 ring-white text-white text-[11px] leading-none font-black flex items-center justify-center">{cart.length > 99 ? '99+' : cart.length}</span>
        </button>
      )}
      <a href={TELEGRAM} target="_blank" rel="noreferrer" aria-label="Telegram support" className="telegram-float fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-5 right-3 md:right-5 w-11 h-11 md:w-12 md:h-12 rounded-full bg-sky-500/95 text-white text-lg md:text-xl flex items-center justify-center shadow-soft z-40">✈️</a>
      <nav aria-label="Main" className="bottom-nav fixed bottom-0 inset-x-0 z-50 bg-white/95 backdrop-blur-xl border-t border-violet-100 px-1.5 pt-2 pb-[calc(.65rem+env(safe-area-inset-bottom))] grid grid-cols-5 gap-1 shadow-[0_-10px_35px_rgba(76,29,149,.12)]">
        {[['home','Home',()=>navigate('home')],['pyq','PYQs',()=>goLibrary('pyq',{clearFilters:true})],['quiz','Quiz',()=>navigate('quiz')],['doubts','Doubts',()=>navigate('doubts')],['account','Profile',()=>navigate(user?'account':'login')]].map(([key,label,action])=>{const active=(key==='home'&&page==='home')||(key==='pyq'&&page==='library')||(key==='quiz'&&page==='quiz')||(key==='doubts'&&page==='doubts')||(key==='account'&&['account','login','signup','forgot','settings','downloads'].includes(page)); return <button type="button" key={key} onClick={action} aria-current={active ? 'page' : undefined} className={`single-tap min-w-0 min-h-[58px] px-1 py-1.5 rounded-2xl flex flex-col items-center justify-center gap-0.5 text-[11px] leading-[14px] font-extrabold whitespace-nowrap [overflow-wrap:normal] ${active?'text-violet-700 bg-violet-100':'text-slate-500'}`}><svg aria-hidden="true" className="exact-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={({home:'M4 11 12 4l8 7v9h-6v-6H10v6H4z',pyq:'M7 3h7l4 4v14H7zM14 3v5h5M10 12h5M10 16h5',quiz:'M12 20a8 8 0 1 1 8-8 8 8 0 0 1-8 8ZM9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.8.3-.9.8-.9 1.7M12 17h.01',doubts:'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z',account:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c1-4 4-6 8-6s7 2 8 6'})[key]}/></svg><span className="pointer-events-none block leading-[14px]">{label}</span></button>;})}
      </nav>
      {resourceDetail && (
        <div className="overlay-enter fixed inset-0 z-[60] bg-violet-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={()=>setResourceDetail(null)}>
          <div className="sheet-enter bg-white w-full max-w-lg min-w-0 overflow-x-hidden max-h-[calc(100dvh-env(safe-area-inset-bottom))] sm:max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-t-[2rem] sm:rounded-[2rem] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5" onClick={e=>e.stopPropagation()}>
            <div className="flex items-center gap-3"><button aria-label="Close PDF details" onClick={()=>setResourceDetail(null)} className="w-10 h-10 shrink-0 rounded-full bg-violet-50 font-black">←</button><h3 className="flex-1 min-w-0 text-xl font-black">PDF Details</h3><button aria-label="Share PDF" onClick={()=>shareResources(resourceDetail.title)} className="ml-auto shrink-0 w-10 h-10 rounded-full bg-violet-50">🔗</button></div>
            <div className="mt-5 mx-auto max-w-[240px] aspect-[3/4] rounded-3xl bg-[linear-gradient(160deg,#fff,#ede9fe_55%,#c4b5fd)] border border-violet-100 shadow-soft p-5 flex flex-col"><span className="w-12 h-14 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</span><b className="mt-5 max-w-full min-w-0 text-lg leading-snug break-words [overflow-wrap:anywhere] line-clamp-5">{cleanDisplayTitle(resourceDetail.title)}</b><span className="max-w-full break-words [overflow-wrap:anywhere] line-clamp-3 text-sm text-slate-500 mt-2">{cleanDisplaySubject(resourceDetail.subject,resourceDetail.title)}</span><span className="mt-auto text-xs font-bold text-violet-700">StudyHub · Free Resource</span></div>
            <h4 className="font-black text-lg mt-5 max-w-full min-w-0 break-words [overflow-wrap:anywhere]">{cleanDisplayTitle(resourceDetail.title)}</h4>
            <div className="mt-3 space-y-2 text-sm text-slate-600">
              {[['🏫 Board',resourceDetail.board],['🎓 Department',resourceDetail.department],['📅 Semester',resourceDetail.semester?`Semester ${resourceDetail.semester}`:''],['📝 Session / Year',[resourceDetail.session,resourceDetail.academic_year].filter(Boolean).join(' ')],['📖 Unit',resourceDetail.unit],['💾 Size',resourceDetail.size_bytes?`${(resourceDetail.size_bytes/1048576).toFixed(1)} MB`:''],['🗓️ Added',resourceDetail.synced_at?fmtDate(resourceDetail.synced_at):'']].filter(([,v])=>v).map(([k,v])=><div key={k} className="flex gap-3 max-w-full min-w-0"><span className="w-28 min-[430px]:w-32 sm:w-36 shrink-0 font-bold text-slate-500">{k}</span><span className="flex-1 min-w-0 max-w-full break-words [overflow-wrap:anywhere]">{v}</span></div>)}
            </div>
            <div className="grid grid-cols-[1fr_auto_auto] gap-2 mt-6">
              <button type="button" disabled={!!resourceFileBusy} onClick={()=>openResourceFile(resourceDetail,'download')} className="text-center bg-violet-700 text-white py-3.5 rounded-full font-black disabled:opacity-40">{resourceFileBusy===`${resourceDetail.id}:download`?'Downloading…':'↓ Download PDF'}</button>
              <button aria-label="Save" onClick={()=>toggleSavedResource(resourceDetail)} className="w-12 rounded-full bg-violet-100">{savedResources.some(x=>x.id===resourceDetail.id)?'🔖':'☆'}</button>
              <button type="button" aria-label="Preview" disabled={!!resourceFileBusy} {...resourcePrefetchProps(resourceDetail)} onClick={()=>openResourceFile(resourceDetail,'preview')} className="w-12 rounded-full bg-violet-100 flex items-center justify-center disabled:opacity-40">{resourceFileBusy===`${resourceDetail.id}:preview`?'…':'👀'}</button>
            </div>
          </div>
        </div>
      )}

      {resourcePreview && (
        <div className="overlay-enter fixed inset-0 z-[80] bg-violet-950/80 backdrop-blur-sm flex items-stretch sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={`Preview ${cleanDisplayTitle(resourcePreview.resource.title)}`}>
          <div className="pop-enter bg-white w-full max-w-4xl min-w-0 h-[100dvh] sm:h-[calc(100dvh-2rem)] flex flex-col overflow-hidden sm:rounded-[2rem]">
            <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-5 pt-[calc(.75rem+env(safe-area-inset-top))] pb-3 border-b border-violet-100 bg-white shrink-0">
              <button type="button" aria-label="Back" onClick={closeResourcePreview} className="w-11 h-11 shrink-0 rounded-full bg-violet-50 font-black text-lg">←</button>
              <div className="flex-1 min-w-0">
                <b className="block truncate">{cleanDisplayTitle(resourcePreview.resource.title)}</b>
                <span className="block truncate text-xs font-semibold text-slate-500">{[cleanDisplaySubject(resourcePreview.resource.subject, resourcePreview.resource.title), resourcePreview.resource.board, resourcePreview.resource.semester ? `Sem ${resourcePreview.resource.semester}` : ''].filter(Boolean).join(' · ') || 'Free Resource · StudyHub'}</span>
              </div>
              {resourcePreview.url && <button type="button" onClick={() => downloadBlobUrl(resourcePreview.url, resourcePreview.filename)} className="shrink-0 min-h-[44px] px-4 rounded-full bg-violet-700 text-white font-black text-sm">↓ Download</button>}
              <button type="button" aria-label="Close preview" onClick={closeResourcePreview} className="w-11 h-11 shrink-0 rounded-full bg-pink-100 font-black">✕</button>
            </div>
            <div className="relative flex-1 min-h-0 bg-violet-50/60">
              {resourcePreview.loading && (
                <div role="status" aria-live="polite" className="absolute inset-0 p-4 sm:p-8">
                  <div className="h-full rounded-3xl bg-white shadow-soft p-5 sm:p-8 animate-pulse">
                    <div className="h-5 w-2/3 rounded-full bg-violet-100" />
                    <div className="mt-3 h-4 w-1/3 rounded-full bg-violet-50" />
                    <div className="mt-8 space-y-3">{[92,100,96,88,100,94,72].map((w,i)=><div key={i} className="h-3 rounded-full bg-slate-100" style={{width:`${w}%`}} />)}</div>
                    <p className="mt-10 text-center font-extrabold text-violet-800">Opening inside StudyHub…</p>
                    <p className="mt-1 text-center text-sm font-semibold text-slate-500">Large PDFs can take a few seconds on slow internet.</p>
                  </div>
                </div>
              )}
              {!resourcePreview.loading && resourcePreview.error && (
                <div className="absolute inset-0 flex items-center justify-center p-4">
                  <div className="bg-white border border-pink-100 shadow-soft rounded-[2rem] p-6 max-w-md w-full text-center">
                    <div className="text-5xl">📄</div>
                    <b className="block text-lg mt-3">Could not open preview</b>
                    <p className="text-sm text-slate-600 mt-2 break-words">{resourcePreview.error}</p>
                    <div className="grid grid-cols-2 gap-2 mt-5">
                      <button type="button" onClick={() => openResourceFile(resourcePreview.resource, 'preview')} className="py-3 rounded-full bg-violet-700 text-white font-black">Try Again</button>
                      <button type="button" onClick={closeResourcePreview} className="py-3 rounded-full bg-violet-100 text-violet-800 font-black">Back</button>
                    </div>
                  </div>
                </div>
              )}
              {!resourcePreview.loading && !resourcePreview.error && resourcePreview.url && resourcePreview.mime === 'application/pdf' && (
                // Canvas/PDF.js, not a blob: iframe: iPhone Safari shows a
                // blank white page for blob PDFs inside an iframe.
                <Suspense fallback={<div role="status" className="absolute inset-0 flex items-center justify-center font-extrabold text-violet-800">Opening inside StudyHub…</div>}>
                  <PdfCanvasViewer
                    key={resourcePreview.resource.id}
                    blob={resourcePreview.blob}
                    url={resourcePreview.blob ? '' : resourcePreview.url}
                    title={cleanDisplayTitle(resourcePreview.resource.title)}
                    onDownload={() => downloadBlobUrl(resourcePreview.url, resourcePreview.filename)}
                    onCorruptCache={() => { const hit = resourceBlobCacheRef.current.get(resourcePreview.resource.id); if (hit) URL.revokeObjectURL(hit.url); resourceBlobCacheRef.current.delete(resourcePreview.resource.id); }}
                    onRetryRequest={async () => { const hit = resourceBlobCacheRef.current.get(resourcePreview.resource.id); if (hit) URL.revokeObjectURL(hit.url); resourceBlobCacheRef.current.delete(resourcePreview.resource.id); await openResourceFile(resourcePreview.resource, 'preview'); }}
                    className="absolute inset-0"
                  />
                </Suspense>
              )}
              {!resourcePreview.loading && !resourcePreview.error && resourcePreview.url && resourcePreview.mime.startsWith('image/') && (
                <div className="absolute inset-0 overflow-auto p-3 sm:p-6 flex items-start justify-center">
                  <img src={resourcePreview.url} alt={cleanDisplayTitle(resourcePreview.resource.title)} className="max-w-full h-auto rounded-2xl shadow-soft bg-white" />
                </div>
              )}
              {!resourcePreview.loading && !resourcePreview.error && resourcePreview.url && resourcePreview.mime === 'text/plain' && (
                <pre className="absolute inset-0 overflow-auto whitespace-pre-wrap break-words bg-white p-4 sm:p-8 font-sans text-[15px] leading-7 text-slate-800">{resourcePreview.text}</pre>
              )}
              {!resourcePreview.loading && !resourcePreview.error && resourcePreview.url && !['application/pdf','text/plain'].includes(resourcePreview.mime) && !resourcePreview.mime.startsWith('image/') && (
                <div className="absolute inset-0 flex items-center justify-center p-4">
                  <div className="bg-white shadow-soft rounded-[2rem] p-6 max-w-md w-full text-center">
                    <div className="text-5xl">📄</div>
                    <b className="block text-lg mt-3">Preview is not available for this file type</b>
                    <p className="text-sm text-slate-600 mt-2">You can still download it from StudyHub.</p>
                    <button type="button" onClick={() => downloadBlobUrl(resourcePreview.url, resourcePreview.filename)} className="mt-5 w-full py-3 rounded-full bg-violet-700 text-white font-black">↓ Download</button>
                  </div>
                </div>
              )}
            </div>
            <div className="shrink-0 px-4 pt-2 pb-[calc(.65rem+env(safe-area-inset-bottom))] bg-white border-t border-violet-100 text-center text-xs font-semibold text-slate-500">Preview inside StudyHub · Download allowed</div>
          </div>
        </div>
      )}

      {reviewConfirm && (
        <div className="overlay-enter fixed inset-0 z-[80] bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Confirm payment review">
          <div className="bg-white rounded-[2rem] p-6 w-full max-w-sm shadow-soft text-center">
            <h3 className="text-xl font-black">{reviewConfirm.approve ? 'Approve payment?' : 'Reject payment?'}</h3>
            <p className="text-slate-600 font-semibold mt-2">{inr(reviewConfirm.payment.amount)} · UTR {reviewConfirm.payment.utr}</p>
            {reviewConfirm.duplicateCount > 0 && <p className="text-pink-700 font-bold mt-2">Warning: Same UTR appears in {reviewConfirm.duplicateCount} other payment record(s).</p>}
            <div className="grid grid-cols-2 gap-3 mt-6">
              <button type="button" onClick={() => setReviewConfirm(null)} className="py-3 rounded-full bg-slate-100 font-extrabold">Cancel</button>
              <button type="button" onClick={() => reviewPayment(reviewConfirm.payment, reviewConfirm.approve)} className={`py-3 rounded-full text-white font-extrabold ${reviewConfirm.approve ? 'bg-emerald-600' : 'bg-pink-600'}`}>{reviewConfirm.approve ? 'Approve & Unlock' : 'Reject'}</button>
            </div>
          </div>
        </div>
      )}
      {proofViewer && (
        <div className="overlay-enter fixed inset-0 z-[70] bg-black/70 flex items-center justify-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Payment screenshot" onClick={() => setProofViewer(null)}>
          <div className="pop-enter bg-white rounded-3xl max-w-3xl w-full min-w-0 max-h-[calc(100dvh-1rem)] overflow-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 p-4 border-b sticky top-0 bg-white">
              <div className="flex-1 min-w-0"><b className="block">Payment Screenshot</b><span className="block text-xs text-slate-500 break-words">UTR {proofViewer.payment.utr} · {inr(proofViewer.payment.amount)} · {proofViewer.payment.orders?.email || ''}</span></div>
              <button onClick={() => setProofViewer(null)} className="shrink-0 px-4 py-1.5 rounded-full bg-pink-100 font-bold">✕ Close</button>
            </div>
            <div className="p-4">
              {proofViewer.loading && <p role="status" className="py-16 text-center font-bold text-slate-500">Loading screenshot…</p>}
              {!proofViewer.loading && proofViewer.error && <div className="bg-pink-50 border border-pink-200 text-pink-900 rounded-3xl p-5"><b>Could not load screenshot.</b><p className="text-sm mt-1">{proofViewer.error}</p><button onClick={() => viewProof(proofViewer.payment)} className="mt-4 px-5 py-2.5 rounded-full bg-violet-700 text-white font-extrabold">Try Again</button></div>}
              {!proofViewer.loading && proofViewer.url && <><img src={proofViewer.url} alt="Student payment screenshot" className="w-full max-h-[72dvh] object-contain rounded-2xl bg-slate-50" onError={() => setProofViewer(prev => prev ? { ...prev, url: '', error: 'The screenshot link loaded, but the image could not be displayed. Please try again.' } : prev)} /><a href={proofViewer.url} target="_blank" rel="noreferrer" className="inline-block mt-4 px-5 py-2.5 rounded-full bg-violet-100 text-violet-800 font-extrabold">Open Full Size</a></>}
            </div>
          </div>
        </div>
      )}

      {viewer && (
        <div className="overlay-enter fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-2 sm:p-3" onContextMenu={e => e.preventDefault()}>
          <div className="pop-enter bg-white rounded-3xl max-w-3xl w-full min-w-0 max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-1.5rem)] overflow-auto viewer-print-block">
            <div className="flex items-center gap-3 p-4 border-b sticky top-0 bg-white">
              <b className="flex-1 min-w-0 max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(viewer.item.title)}</b>
              <span className="hidden sm:inline shrink-0 text-xs font-bold text-violet-600">{viewer.locked ? '🔒 Locked premium note' : '👀 View-only inside StudyHub'}</span>
              <button onClick={() => setViewer(null)} className="shrink-0 whitespace-nowrap px-4 py-1.5 rounded-full bg-pink-100 font-bold">✕ Close</button>
            </div>
            <div className="relative no-select">
              {viewer.url
                ? (
                  // Same iPhone blank-iframe issue as free previews. No
                  // onDownload here: paid files stay view-only.
                  <Suspense fallback={<div role="status" className="flex h-[62dvh] sm:h-[70dvh] items-center justify-center font-extrabold text-violet-800">Opening inside StudyHub…</div>}>
                    <PdfCanvasViewer
                      key={viewer.url}
                      url={viewer.url}
                      title={cleanDisplayTitle(viewer.item.title)}
                      onRetryRequest={() => openViewer(viewer.item)}
                      className="h-[62dvh] sm:h-[70dvh]"
                    />
                  </Suspense>
                )
                : <div className="p-6"><Cover item={viewer.item} large /><p className="mt-4 text-slate-600">{viewer.note}</p></div>}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rotate-[-24deg] text-violet-600/25 font-extrabold text-xl text-center px-6">
                {user?.email || 'StudyHub Student'} · StudyHub
              </div>
            </div>
            <p className="p-4 text-sm text-slate-500">{viewer.locked ? '🔒 Only students who purchased this note and received admin approval can view it.' : '🔒 Licensed for viewing inside StudyHub only. Please do not share screenshots — your email is watermarked on every page.'}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function ProductCard({ p, unlocked = false, owned = false, pending = false, fileReady = false, inCart = false, onAdd, onView }) {
  return (
    <div className="bg-white rounded-3xl p-3 shadow-soft flex flex-col max-w-full min-w-0 overflow-hidden">
      <Cover item={p} />
      <div className="font-extrabold mt-3 leading-tight max-w-full min-w-0 break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(p.title)}</div>
      <div className="text-xs text-slate-500 max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{p.board} · {p.department} · Sem {p.semester} · {p.type}</div>
      <div className="text-xs font-bold mt-1 text-slate-500">{owned ? '✅ Owned · View-only' : pending ? '⏳ Pending admin approval' : fileReady ? '🔒 Locked · Unlock after admin approval' : '⏳ File coming soon · Not ready to buy'}</div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1"><span className="text-xl font-extrabold">{inr(p.price)}</span>{p.original_price && <s className="text-slate-400 text-sm">{inr(p.original_price)}</s>}</div>
      <div className="mt-auto pt-3 grid grid-cols-1 gap-2">
        <button disabled={owned || pending || !fileReady || inCart} onClick={() => onAdd(p.id)} className="min-w-0 max-w-full whitespace-nowrap py-2 px-2 rounded-full bg-violet-600 text-white font-bold text-sm text-center disabled:opacity-50">{owned ? 'Owned' : pending ? 'Pending' : !fileReady ? 'Coming Soon' : inCart ? 'In Cart' : 'Add to Cart'}</button>
      </div>
    </div>
  );
}
