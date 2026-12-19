import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, isConfigured, ADMIN_EMAIL } from './lib/supabase.js';
import { seedProducts, seedBundles, resourceSections } from './lib/seed.js';
import { PAYMENT_QR_DATA_URI, PAYMENT_PAYEE } from './lib/paymentQr.js';

const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const TELEGRAM = 'https://t.me/StudyHubOwner';
const cleanName = (v) => (v || '').trim().replace(/\s+/g, ' ');
// Accepts 9876543210 / 91 9876543210 / +91-98765-43210 -> +919876543210, else null.
const normalizePhone = (v) => {
  let d = (v || '').replace(/[\s-]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (/^91\d{10}$/.test(d)) d = d.slice(2);
  return /^[6-9]\d{9}$/.test(d) ? '+91' + d : null;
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
  en: { settings:'Settings & Support', account:'Account Settings', accountSub:'Update your student details', password:'Change Password', passwordSub:'Keep your account secure', notifications:'Notifications', dark:'Dark Mode', language:'App Language', help:'Help & Support', helpSub:'Get assistance or report an issue', feedback:'Send Feedback', feedbackSub:'Help us improve StudyHub', about:'About StudyHub', logout:'Logout', companion:'Your Study Companion' },
  hi: { settings:'सेटिंग्स और सहायता', account:'खाता सेटिंग्स', accountSub:'अपनी छात्र जानकारी अपडेट करें', password:'पासवर्ड बदलें', passwordSub:'अपना खाता सुरक्षित रखें', notifications:'सूचनाएँ', dark:'डार्क मोड', language:'ऐप भाषा', help:'सहायता', helpSub:'मदद पाएँ या समस्या बताएँ', feedback:'फीडबैक भेजें', feedbackSub:'StudyHub को बेहतर बनाने में मदद करें', about:'StudyHub के बारे में', logout:'लॉगआउट', companion:'आपका अध्ययन साथी' },
  mr: { settings:'सेटिंग्ज आणि मदत', account:'खाते सेटिंग्ज', accountSub:'तुमची विद्यार्थी माहिती अपडेट करा', password:'पासवर्ड बदला', passwordSub:'तुमचे खाते सुरक्षित ठेवा', notifications:'सूचना', dark:'डार्क मोड', language:'अॅप भाषा', help:'मदत', helpSub:'मदत मिळवा किंवा समस्या कळवा', feedback:'अभिप्राय पाठवा', feedbackSub:'StudyHub सुधारण्यास मदत करा', about:'StudyHub बद्दल', logout:'लॉगआउट', companion:'तुमचा अभ्यास साथी' },
};
const fmtDate = (v) => v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
const fmtDateTime = (v) => v ? new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
// Tolerate older/alternate notification column names from partial migrations
// (recipient vs recipient_id, message vs body, url vs link, ...).
const normalizeNotification = (n) => n && ({
  ...n,
  id: n.id ?? n.notification_id ?? `${n.title || 'notification'}-${n.created_at || n.inserted_at || ''}`,
  title: n.title || 'Notification',
  body: n.body ?? n.message ?? n.text ?? '',
  link: n.link ?? n.url ?? n.action_url ?? null,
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
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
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

function Cover({ item, large }) {
  const coverUrl = item.cover_path
    ? (/^https?:\/\//i.test(item.cover_path) ? item.cover_path
      : supabase?.storage.from('covers').getPublicUrl(item.cover_path).data.publicUrl)
    : '';
  return (
    <div className={`relative overflow-hidden max-w-full rounded-2xl bg-gradient-to-br ${item.gradient || 'from-pink-400 via-violet-500 to-blue-500'} ${large ? 'aspect-[16/9]' : 'aspect-[16/10]'}`}>
      {coverUrl ? <>
        <img src={coverUrl} alt={cleanDisplayTitle(item.title)} loading="lazy" className="absolute inset-0 w-full h-full object-contain bg-violet-950/20" />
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

export default function App() {
  const [products, setProducts] = useState(seedProducts);
  const [bundles, setBundles] = useState(seedBundles);
  const [coupons, setCoupons] = useState([{ code: 'STUDY20', percent_off: 20, applies_to: 'bundles', active: true }]);
  const [resources, setResources] = useState([]);
  const [section, setSection] = useState(initialSection);
  const [query, setQuery] = useState(urlParams.get('q') || '');
  const [resBoard, setResBoard] = useState(urlParams.get('board') || 'All');
  const [resSem, setResSem] = useState(urlParams.get('sem') || 'All');
  const [resSession, setResSession] = useState(urlParams.get('session') || 'All');
  const [resYear, setResYear] = useState(urlParams.get('year') || 'All');
  const [resSort, setResSort] = useState('newest');
  const [resTotal, setResTotal] = useState(0);
  const [resLoading, setResLoading] = useState(false);
  const [resCounts, setResCounts] = useState(() => Object.fromEntries(resourceSections.map(x => [x.key, null])));
  const [resOptions, setResOptions] = useState({ board: [], sem: [], session: [], year: [] });
  const [board, setBoard] = useState('All');
  const [type, setType] = useState('All');
  const [sem, setSem] = useState('All');
  const [sort, setSort] = useState('popular');
  const [cart, setCart] = useState(() => JSON.parse(localStorage.getItem('sh_cart') || '[]'));
  const [coupon, setCoupon] = useState('');
  const [user, setUser] = useState(null);
  const [auth, setAuth] = useState({ email: '', password: '' });
  const [msg, setMsg] = useState('');
  const [viewer, setViewer] = useState(null);
  const [page, setPage] = useState(urlParams.get('section') ? 'library' : 'home');
  const [payForm, setPayForm] = useState({ utr: '', payerName: '', payerPhone: '' });
  const [proofFile, setProofFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [myOrders, setMyOrders] = useState([]);
  const [myPurchases, setMyPurchases] = useState([]);
  const [adminPayments, setAdminPayments] = useState([]);
  const [reviewing, setReviewing] = useState(null);
  const [adminTab, setAdminTab] = useState('overview');
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminBusy, setAdminBusy] = useState('');
  const [adminStats, setAdminStats] = useState(null);
  const [adminOrders, setAdminOrders] = useState([]);
  const [adminStudents, setAdminStudents] = useState([]);
  const [adminProducts, setAdminProducts] = useState([]);
  const [adminBundles, setAdminBundles] = useState([]);
  const [adminBundleProducts, setAdminBundleProducts] = useState([]);
  const [adminCoupons, setAdminCoupons] = useState([]);
  const [adminMessages, setAdminMessages] = useState([]);
  const [adminSyncRuns, setAdminSyncRuns] = useState([]);
  const [adminResourceCounts, setAdminResourceCounts] = useState({});
  const [adminNeedsMigration, setAdminNeedsMigration] = useState(false);
  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [productSearch, setProductSearch] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [messageSearch, setMessageSearch] = useState('');
  const emptyProductForm = { id: '', slug: '', title: '', description: '', board: 'MSBTE', department: '', semester: 3, type: 'Notes', price: 49, original_price: '', rating: 4.9, sales: 0, emoji: '📚', gradient: 'from-pink-400 via-violet-500 to-blue-500', cover_path: '', file_path: '', published: true, featured: false };
  const [productForm, setProductForm] = useState(emptyProductForm);
  const [editingProductId, setEditingProductId] = useState(null);
  const [coverFile, setCoverFile] = useState(null);
  const [productFile, setProductFile] = useState(null);
  const emptyBundleForm = { id: '', title: '', semester: 3, price: 199, original_price: '', emoji: '🎒', gradient: 'from-pink-400 via-violet-500 to-blue-500', published: true, product_ids: [] };
  const [bundleForm, setBundleForm] = useState(emptyBundleForm);
  const [editingBundleId, setEditingBundleId] = useState(null);
  const emptyCouponForm = { code: '', percent_off: 20, applies_to: 'bundles', active: true };
  const [couponForm, setCouponForm] = useState(emptyCouponForm);
  const [editingCouponCode, setEditingCouponCode] = useState(null);
  const [profile, setProfile] = useState(null);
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
  const [language, setLanguage] = useState(() => localStorage.getItem('sh_language') || 'en');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNeedsMigration, setProfileNeedsMigration] = useState(false);
  const [accountLoading, setAccountLoading] = useState(false);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('sh_dark') === '1');
  const [notifications, setNotifications] = useState(() => localStorage.getItem('sh_notifications') !== '0');
  const [resourceDetail, setResourceDetail] = useState(null);
  const [notesMode, setNotesMode] = useState('subject');
  const [microBranch, setMicroBranch] = useState('All');
  const [savedResources, setSavedResources] = useState(() => JSON.parse(localStorage.getItem('sh_saved_resources') || '[]'));
  const [downloadQuery, setDownloadQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [liveVisitors, setLiveVisitors] = useState(1);
  const [notifItems, setNotifItems] = useState([]);
  const [notifReadIds, setNotifReadIds] = useState(() => new Set(JSON.parse(localStorage.getItem('sh_notif_read') || '[]')));
  const [notifOpen, setNotifOpen] = useState(false);
  const [adminNotifications, setAdminNotifications] = useState([]);
  const [adminNotifError, setAdminNotifError] = useState('');
  const [adminNotifLoading, setAdminNotifLoading] = useState(false);
  const [notifForm, setNotifForm] = useState({ title: '', body: '', link: '', recipient: 'all', studentSearch: '' });
  const [notifNeedsMigration, setNotifNeedsMigration] = useState(false);
  const pageStackRef = useRef([]);
  const pageRef = useRef(page);
  useEffect(() => { pageRef.current = page; }, [page]);
  const navigate = (next) => {
    if (!next || next === pageRef.current) { window.scrollTo({ top: 0 }); return; }
    pageStackRef.current = [...pageStackRef.current.slice(-30), pageRef.current];
    setPage(next); setMenuOpen(false);
    try { window.history.pushState({ studyhubPage: next }, '', window.location.href); } catch {}
    window.scrollTo({ top: 0 });
  };
  const goBack = () => {
    const stack = pageStackRef.current;
    const prev = stack[stack.length - 1] || 'home';
    pageStackRef.current = stack.slice(0, -1);
    setPage(prev); setMenuOpen(false); setNotifOpen(false);
    window.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const onPop = (e) => {
      const target = e.state?.studyhubPage;
      if (target) { setPage(target); return; }
      const stack = pageStackRef.current;
      if (stack.length) { const prev = stack[stack.length - 1]; pageStackRef.current = stack.slice(0, -1); setPage(prev); }
      else setPage('home');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const isAdmin = user?.email?.toLowerCase() === ADMIN_EMAIL;

  useEffect(() => { localStorage.setItem('sh_cart', JSON.stringify(cart)); }, [cart]);
  useEffect(() => { localStorage.setItem('sh_dark', darkMode ? '1' : '0'); document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'; }, [darkMode]);
  useEffect(() => { localStorage.setItem('sh_language', language); }, [language]);
  useEffect(() => { localStorage.setItem('sh_notifications', notifications ? '1' : '0'); }, [notifications]);
  useEffect(() => { localStorage.setItem('sh_saved_resources', JSON.stringify(savedResources)); }, [savedResources]);
  const toggleSavedResource = (r) => setSavedResources(prev => prev.some(x => x.id === r.id) ? prev.filter(x => x.id !== r.id) : [r, ...prev]);
  const goLibrary = (sec) => { setSection(sec); navigate('library'); };
  const displayName = profile?.full_name?.split(' ')[0] || user?.email?.split('@')[0] || 'Student';
  const unreadNotifications = notifItems.filter(n => !notifReadIds.has(n.id)).length;

  // Live visitors: Supabase Realtime presence, with heartbeat-table fallback
  // (migration 0008) so the count still works if Realtime is unavailable.
  useEffect(() => {
    if (!supabase) { setLiveVisitors(1); return; }
    let visitorId = localStorage.getItem('sh_visitor_id');
    if (!visitorId) { visitorId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()); localStorage.setItem('sh_visitor_id', visitorId); }
    let channel = null; let stopped = false;
    try {
      channel = supabase.channel('studyhub-live-visitors', { config: { presence: { key: visitorId } } });
      channel.on('presence', { event: 'sync' }, () => {
        const count = Object.keys(channel.presenceState() || {}).length;
        if (count > 0) setLiveVisitors(count);
      }).subscribe(async (status) => {
        if (status === 'SUBSCRIBED' && !stopped) await channel.track({ visitor: visitorId, at: new Date().toISOString() });
      });
    } catch (e) { console.error('[StudyHub] presence', e); }
    const heartbeat = async () => {
      const { data, error } = await supabase.rpc('presence_heartbeat', { p_visitor_id: visitorId });
      if (!error && Number(data) > 0) setLiveVisitors(prev => Math.max(prev, Number(data)));
    };
    heartbeat();
    const t = setInterval(heartbeat, 30000);
    return () => { stopped = true; clearInterval(t); if (channel) supabase.removeChannel(channel); };
  }, [user?.id]);

  // Admin history is loaded independently of the rest of the dashboard so a
  // slow/failing payments/orders query can never leave it blank. Tries, in
  // order: direct select *, unordered select * (older schema), then the
  // admin_notifications / my_notifications RPCs from migration 0009.
  async function loadAdminNotifications() {
    if (!supabase || !isAdmin) return [];
    setAdminNotifLoading(true);
    try {
      let rows = null; let lastError = null;
      let res = await supabase.from('notifications')
        .select('*').order('created_at', { ascending: false }).limit(100);
      if (!res.error) rows = res.data || []; else lastError = res.error;
      if (!rows?.length) {
        res = await supabase.from('notifications').select('*').limit(100);
        if (!res.error && res.data?.length) rows = res.data; else if (res.error) lastError = res.error;
      }
      if (!rows?.length) {
        for (const rpc of ['admin_notifications', 'my_notifications']) {
          const r = await supabase.rpc(rpc);
          if (!r.error && Array.isArray(r.data) && r.data.length) { rows = r.data; lastError = null; break; }
          if (r.error && !/function|schema cache|does not exist/i.test(r.error.message || '')) lastError = r.error;
        }
      }
      if (rows?.length) {
        setNotifNeedsMigration(false); setAdminNotifError('');
        setAdminNotifications(prev => mergeNotifications(rows, prev.filter(n => String(n.id).startsWith('local-'))));
        return rows;
      }
      if (lastError) {
        setNotifNeedsMigration(true);
        setAdminNotifError(lastError.message || 'Could not load notification history.');
      } else setAdminNotifError('');
      return [];
    } catch (e) {
      console.error('[StudyHub] admin notifications', e);
      setAdminNotifError(e?.message || 'Could not load notification history.');
      return [];
    } finally { setAdminNotifLoading(false); }
  }
  async function loadNotifications() {
    if (!supabase) { setNotifItems([]); return; }
    let { data, error } = await supabase.from('notifications')
      .select('*').order('created_at', { ascending: false }).limit(50);
    if (error) { // older schema without created_at ordering
      const retry = await supabase.from('notifications').select('*').limit(50);
      if (!retry.error) { data = retry.data; error = null; }
    }
    if (error) {
      const rpc = await supabase.rpc('my_notifications');
      if (!rpc.error && Array.isArray(rpc.data)) { data = rpc.data; error = null; }
    }
    if (error) { if (isAdmin) setNotifNeedsMigration(true); return; }
    setNotifNeedsMigration(false);
    setNotifItems(mergeNotifications(data || []));
    if (user) {
      const { data: reads } = await supabase.from('notification_reads')
        .select('notification_id').eq('user_id', user.id);
      if (reads) setNotifReadIds(new Set(reads.map(r => r.notification_id)));
    }
  }
  useEffect(() => {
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
  }, [user?.id]);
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
    if (!notifForm.title.trim() || !notifForm.body.trim()) { setMsg('Notification title and message are required.'); return; }
    setAdminBusy('notification-send');
    const row = {
      title: notifForm.title.trim(), body: notifForm.body.trim(),
      link: notifForm.link.trim() || null,
      recipient_id: notifForm.recipient === 'all' ? null : notifForm.recipient,
      created_by: user.id,
    };
    // Ask for the inserted row back; if RETURNING is blocked by an older
    // select policy, retry a plain insert so sending still works.
    let inserted = null;
    let { data, error } = await supabase.from('notifications').insert(row).select('*').single();
    if (!error) inserted = data;
    else {
      const retry = await supabase.from('notifications').insert(row);
      error = retry.error;
    }
    setAdminBusy('');
    if (error) { setNotifNeedsMigration(true); setMsg(friendlyError(error, 'Could not send notification. Run migrations 0008 and 0009 first.', true)); return; }
    // Show it in History immediately, then refresh from the server.
    const optimistic = inserted || { ...row, id: `local-${Date.now()}`, created_at: new Date().toISOString() };
    setAdminNotifications(prev => mergeNotifications([optimistic], prev));
    setNotifItems(prev => mergeNotifications([optimistic], prev));
    setNotifForm({ title: '', body: '', link: '', recipient: 'all', studentSearch: '' });
    setMsg(row.recipient_id ? '🔔 Notification sent to the selected student.' : '🔔 Notification sent to all students.');
    await loadAdminNotifications();
    loadNotifications();
  }
  async function deleteAdminNotification(id) {
    if (!supabase || !isAdmin || adminBusy) return;
    if (String(id).startsWith('local-')) { setAdminNotifications(prev => prev.filter(n => n.id !== id)); return; }
    setAdminBusy(`notification-${id}`);
    const { error } = await supabase.from('notifications').delete().eq('id', id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not delete notification.', true)); return; }
    setAdminNotifications(prev => prev.filter(n => n.id !== id));
    loadNotifications();
  }

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user || null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setUser(s?.user || null));
    // Paid catalogue must always be visible: live published rows when they
    // exist, otherwise the seed catalogue (never an empty Premium section).
    supabase.from('products').select('*').eq('published', true).then(({ data, error }) => {
      if (!error && data?.length) setProducts(data.map(p => ({ ...p, emoji: p.emoji || '📚', gradient: p.gradient || 'from-pink-400 via-violet-500 to-blue-500', published: true })));
      else setProducts(seedProducts);
    }).catch(() => setProducts(seedProducts));
    supabase.from('bundles').select('*').eq('published', true).then(({ data, error }) => {
      if (!error && data?.length) setBundles(data.map(b => ({ ...b, emoji: b.emoji || '🎒', gradient: b.gradient || 'from-pink-400 via-violet-500 to-blue-500', published: true })));
      else setBundles(seedBundles);
    }).catch(() => setBundles(seedBundles));
    supabase.from('coupons').select('*').eq('active', true).then(({ data }) => {
      if (data?.length) setCoupons(data);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Live tab counts only (head-only count queries, no rows downloaded).
  // Headings show '…' until the real count arrives — never a hardcoded number.
  useEffect(() => {
    if (!supabase) { setResCounts(Object.fromEntries(resourceSections.map(x => [x.key, 0]))); return; }
    let cancelled = false;
    (async () => {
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
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, []);

  // Server-side search/filter/sort with 50-per-page pagination — students
  // never download every row; Supabase does the filtering.
  async function loadResources(offset = 0) {
    if (!supabase) { setResources([]); setResTotal(0); return; }
    setResLoading(true);
    let q = supabase.from('resources').select('*', { count: 'exact' })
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
    setResLoading(false);
    if (error) {
      if (isAdmin) setMsg(friendlyError(error, 'Could not load resources.', true));
      if (!offset) { setResources([]); setResTotal(0); }
      return;
    }
    const rows = data || [];
    setResTotal(count ?? rows.length);
    setResources(prev => offset ? [...prev, ...rows] : rows);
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
  }, [section, query, resBoard, resSem, resSession, resYear, resSort]);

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
  const clearResFilters = () => { setQuery(''); setResBoard('All'); setResSem('All'); setResSession('All'); setResYear('All'); };

  async function loadProfile() {
    if (!supabase || !user) { setProfile(null); return null; }
    const localExtra = (() => { try { return JSON.parse(localStorage.getItem('sh_profile_extra_' + user.id) || '{}'); } catch { return {}; } })();
    let { data, error } = await supabase.from('profiles')
      .select('id, email, role, suspended, created_at, full_name, phone, course, university, avatar_url')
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
        ({ data } = await supabase.from('profiles')
          .select('id, email, role, suspended, created_at')
          .eq('id', user.id).maybeSingle());
      } else setProfileNeedsMigration(false);
    } else { setProfileExtraNeedsMigration(false); setProfileNeedsMigration(false); }
    const prof = { ...(data || { email: user.email, role: isAdmin ? 'admin' : 'student', created_at: user.created_at }),
      course: data?.course || localExtra.course || '', university: data?.university || localExtra.university || '',
      avatar_url: data?.avatar_url || localExtra.avatarUrl || '' };
    setProfile(prof);
    setProfileForm({ fullName: prof.full_name || '', phone: prof.phone || '', course: prof.course || '', university: prof.university || '', avatarUrl: prof.avatar_url || '' });
    if (prof.full_name || prof.phone) {
      setPayForm(prev => ({ ...prev, payerName: prev.payerName || prof.full_name || '', payerPhone: prev.payerPhone || prof.phone || '' }));
    }
    return prof;
  }
  async function loadAccountData() {
    if (!supabase || !user) { setMyOrders([]); setMyPurchases([]); setProfile(null); return; }
    setAccountLoading(true);
    try {
      const [{ data: orders }, { data: purchases }] = await Promise.all([
        supabase.from('orders').select('*, order_items(item_id,item_kind,price), manual_payments(utr,status,amount,created_at)')
          .eq('user_id', user.id).order('created_at', { ascending: false }),
        supabase.from('purchases').select('product_id, created_at').eq('user_id', user.id)
          .order('created_at', { ascending: false }),
      ]);
      setMyOrders(orders || []);
      setMyPurchases(purchases || []);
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
    const avatarUrl = (profileForm.avatarUrl || '').trim().slice(0, 500);
    if (avatarUrl && !/^https:\/\//i.test(avatarUrl)) { setMsg('Avatar photo link must start with https://'); return; }
    setSavingProfile(true);
    let { data, error } = await supabase.from('profiles')
      .update({ full_name: fullName, phone, course: course || null, university: university || null, avatar_url: avatarUrl || null })
      .eq('id', user.id)
      .select('id, email, role, suspended, created_at, full_name, phone, course, university, avatar_url').single();
    if (error) {
      // Migration 0006 pending: save name/phone to DB, extra fields locally.
      const retry = await supabase.from('profiles').update({ full_name: fullName, phone }).eq('id', user.id)
        .select('id, email, role, suspended, created_at, full_name, phone').single();
      if (!retry.error) {
        localStorage.setItem('sh_profile_extra_' + user.id, JSON.stringify({ course, university, avatarUrl }));
        data = { ...retry.data, course, university, avatar_url: avatarUrl }; error = null;
        setProfileExtraNeedsMigration(true);
      } else error = retry.error;
    }
    setSavingProfile(false);
    if (error) { setMsg(friendlyError(error, 'Could not save your profile.', isAdmin)); return; }
    setProfile(data);
    setProfileForm({ fullName: data.full_name || '', phone: data.phone || '', course: data.course || '', university: data.university || '', avatarUrl: data.avatar_url || '' });
    setPayForm(prev => ({ ...prev, payerName: data.full_name || prev.payerName, payerPhone: data.phone || prev.payerPhone }));
    setMsg('✅ Profile saved.');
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
    if (!supabase || !isAdmin) return;
    setAdminLoading(true);
    const errors = [];
    const take = (label, result, setter) => {
      if (result.error) errors.push(`${label}: ${result.error.message}`);
      else setter(result.data || []);
      return result;
    };
    try {
      const [
        paymentsRes, ordersRes, productsRes, bundlesRes, bundleProductsRes,
        couponsRes, messagesRes, syncRes, statsRes,
      ] = await Promise.all([
        supabase.from('manual_payments')
          .select('*, orders(email, amount_paise, status, coupon, order_items(item_id,item_kind,price))')
          .order('created_at', { ascending: false }).limit(500),
        supabase.from('orders')
          .select('*, order_items(item_id,item_kind,price), manual_payments(utr,status,amount,payer_name,payer_phone,created_at)')
          .order('created_at', { ascending: false }).limit(500),
        supabase.from('products').select('*').order('title'),
        supabase.from('bundles').select('*').order('semester').order('title'),
        supabase.from('bundle_products').select('*'),
        supabase.from('coupons').select('*').order('code'),
        supabase.from('messages').select('*').order('created_at', { ascending: false }).limit(200),
        supabase.from('sync_runs').select('*').order('started_at', { ascending: false }).limit(20),
        supabase.rpc('admin_dashboard_stats'),
      ]);
      take('Payments', paymentsRes, setAdminPayments);
      take('Orders', ordersRes, setAdminOrders);
      take('Products', productsRes, rows => {
        setAdminProducts(rows);
        const published = rows.filter(p => p.published);
        if (published.length) setProducts(published.map(p => ({ ...p, emoji: p.emoji || '📚', gradient: p.gradient || 'from-pink-400 via-violet-500 to-blue-500' })));
      });
      take('Bundles', bundlesRes, rows => {
        setAdminBundles(rows);
        const published = rows.filter(b => b.published);
        if (published.length) setBundles(published.map(b => ({ ...b, emoji: b.emoji || '🎒', gradient: b.gradient || 'from-pink-400 via-violet-500 to-blue-500' })));
      });
      take('Bundle products', bundleProductsRes, setAdminBundleProducts);
      take('Coupons', couponsRes, rows => {
        setAdminCoupons(rows);
        const active = rows.filter(c => c.active);
        if (active.length) setCoupons(active);
      });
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

      // Students: full profile columns, with graceful fallback if an older
      // database has not run 0005/0006 yet.
      let studentsRes = await supabase.from('profiles')
        .select('id,email,role,suspended,created_at,full_name,phone,course,university,avatar_url')
        .order('created_at', { ascending: false }).limit(1000);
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
      take('Students', studentsRes, setAdminStudents);

      // Exact resource counts by section (also works before 0007).
      const countPairs = await Promise.all(resourceSections.map(async sec => {
        const { count, error } = await supabase.from('resources')
          .select('id', { count: 'exact', head: true }).eq('section', sec.key);
        if (error) errors.push(`Resources ${sec.key}: ${error.message}`);
        return [sec.key, count || 0];
      }));
      setAdminResourceCounts(Object.fromEntries(countPairs));
      setResCounts(prev => ({ ...prev, ...Object.fromEntries(countPairs) }));

      if (errors.length) setMsg(`Some admin data could not load. Admin detail: ${errors.join(' · ')}`);
    } finally { setAdminLoading(false); }
  }
  const loadAdminPayments = loadAdminDashboard;
  useEffect(() => { if (page === 'account' || page === 'downloads') loadAccountData(); }, [page, user]);
  useEffect(() => { if (user) loadProfile(); else { setProfile(null); setMyOrders([]); setMyPurchases([]); } }, [user?.id]);
  useEffect(() => { if (page === 'admin' && isAdmin) loadAdminDashboard(); }, [page, user?.id]);
  useEffect(() => { if (page === 'admin' && adminTab === 'notifications' && isAdmin) loadAdminNotifications(); }, [page, adminTab, user?.id]);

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
    if (sort === 'popular') list = [...list].sort((a, b) => (b.sales || 0) - (a.sales || 0));
    return list;
  }, [products, board, type, sem, query, sort]);

  const cartItems = cart.map(id => [...products, ...bundles].find(p => p.id === id)).filter(Boolean);
  const subtotal = cartItems.reduce((s, p) => s + Number(p.price), 0);
  const bundleSubtotal = cartItems.filter(p => bundles.some(b => b.id === p.id)).reduce((s, p) => s + Number(p.price), 0);
  const appliedCoupon = coupons.find(c => c.active !== false && c.code?.toUpperCase() === coupon.trim().toUpperCase());
  const discount = appliedCoupon
    ? Math.round((appliedCoupon.applies_to === 'all' ? subtotal : bundleSubtotal) * Number(appliedCoupon.percent_off || 0) / 100)
    : 0;
  const total = subtotal - discount;

  const addToCart = (id) => {
    if (cart.includes(id)) { setMsg('Already in your cart'); return; }
    setCart([...cart, id]); setMsg('Added to cart');
  };

  async function signIn(e) {
    e.preventDefault();
    if (!supabase) { setMsg(isAdmin ? 'Demo mode: add Supabase keys in .env to enable login.' : `Login is temporarily unavailable. ${SUPPORT}`); return; }
    const { error } = await supabase.auth.signInWithPassword(auth);
    setMsg(error ? friendlyError(error, 'Could not log in.', isAdmin) : 'Welcome back!');
  }
  async function forgotPassword() {
    if (!auth.email) { setMsg('Enter your email first, then tap Forgot Password.'); return; }
    if (!supabase) { setMsg(`Password help is temporarily unavailable. ${SUPPORT}`); return; }
    const { error } = await supabase.auth.resetPasswordForEmail(auth.email, { redirectTo: window.location.origin });
    setMsg(error ? friendlyError(error, 'Could not send password reset email.', isAdmin) : 'Password reset email sent — please check your inbox.');
  }
  async function signUp() {
    if (!supabase) { setMsg(isAdmin ? 'Demo mode: add Supabase keys in .env to enable sign-up.' : `Sign-up is temporarily unavailable. ${SUPPORT}`); return; }
    const { error } = await supabase.auth.signUp(auth);
    setMsg(error ? friendlyError(error, 'Could not create your account.', isAdmin) : 'Account created — you can now log in.');
  }

  // Manual UPI checkout (current): student pays the PhonePe QR, submits
  // UTR + compulsory payer name/phone (+ optional screenshot),
  // admin approves -> library unlocks.
  // Amount is recomputed server-side in submit_manual_payment RPC.
  async function submitManualPayment(e) {
    e.preventDefault();
    if (!supabase) { setMsg(isAdmin ? 'Demo mode: configure Supabase keys to take payments. Cart total ' + inr(total) : `Payments are temporarily unavailable. ${SUPPORT}`); return; }
    if (!user) { navigate('login'); setMsg('Please log in first so purchases bind to your account.'); return; }
    if (profile?.suspended && !isAdmin) { setMsg('Your account is suspended. Please contact support on Telegram @StudyHubOwner.'); return; }
    const utr = payForm.utr.trim().toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(utr)) { setMsg('Enter a valid UTR / transaction ID from your UPI app (6–30 letters or numbers).'); return; }
    const payerName = cleanName(payForm.payerName);
    if (payerName.length < 2) { setMsg('Please enter your full name (at least 2 characters). Name is compulsory.'); return; }
    const payerPhone = normalizePhone(payForm.payerPhone);
    if (!payerPhone) { setMsg('Please enter a valid 10-digit Indian mobile / WhatsApp number. Phone is compulsory.'); return; }
    if (proofFile && proofFile.size > 5 * 1024 * 1024) { setMsg('Screenshot is too large — please upload an image under 5 MB.'); return; }
    setSubmitting(true);
    try {
      let screenshotPath = null;
      if (proofFile) {
        const ext = (proofFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
        screenshotPath = `${user.id}/${Date.now()}-${utr}.${ext}`;
        const { error: upErr } = await supabase.storage.from('payment-proofs')
          .upload(screenshotPath, proofFile, { contentType: proofFile.type || 'image/jpeg' });
        if (upErr) { setMsg(friendlyError(upErr, 'Screenshot upload failed.', isAdmin)); return; }
      }
      const { data, error } = await supabase.rpc('submit_manual_payment', {
        p_item_ids: cart,
        p_coupon: coupon.trim().toUpperCase() || null,
        p_utr: utr,
        p_screenshot_path: screenshotPath,
        p_payer_name: payerName,
        p_payer_phone: payerPhone,
      });
      if (error) {
        if (screenshotPath) supabase.storage.from('payment-proofs').remove([screenshotPath]);
        setMsg(friendlyError(error, 'Could not submit your payment.', isAdmin));
        return;
      }
      setCart([]); setCoupon(''); setProofFile(null);
      setPayForm({ utr: '', payerName, payerPhone });
      // Remember name/phone on the profile for next time (best-effort;
      // ignored until migration 0005 has run).
      supabase.from('profiles').update({ full_name: payerName, phone: payerPhone })
        .eq('id', user.id).then(() => loadProfile());
      setMsg(`Payment submitted — waiting admin approval. Amount ${inr(data?.amount ?? total)}, UTR ${utr}. Your files unlock in My Profile after approval.`);
      navigate('account');
    } finally { setSubmitting(false); }
  }

  async function reviewPayment(payment, approve) {
    if (!supabase || reviewing) return;
    if (!window.confirm(`${approve ? 'Approve' : 'Reject'} payment of ${inr(payment.amount)} (UTR ${payment.utr})?`)) return;
    setReviewing(payment.id);
    const { error } = await supabase.rpc('review_manual_payment', { p_payment_id: payment.id, p_approve: approve });
    setReviewing(null);
    if (error) { setMsg(friendlyError(error, 'Review failed.', true)); return; }
    setMsg(approve ? 'Payment approved — student library unlocked.' : 'Payment rejected.');
    loadAdminPayments();
  }

  async function viewProof(payment) {
    if (!payment.screenshot_path) return;
    const { data, error } = await supabase.storage.from('payment-proofs')
      .createSignedUrl(payment.screenshot_path, 300);
    if (error || !data?.signedUrl) { setMsg(friendlyError(error, 'Could not open screenshot.', true)); return; }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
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
  const fallbackRevenue = adminPayments.filter(p => p.status === 'approved').reduce((sum, p) => sum + Number(p.amount || 0), 0)
    + adminOrders.filter(o => o.status === 'paid' && !adminPayments.some(p => p.order_id === o.id && p.status === 'approved'))
      .reduce((sum, o) => sum + Number(o.amount_paise || 0) / 100, 0);
  const adminOverview = {
    revenue: Number(adminStats?.revenueApproved ?? fallbackRevenue),
    pending: Number(adminStats?.pendingPayments ?? adminPayments.filter(p => p.status === 'pending').length),
    orders: Number(adminStats?.orders ?? adminOrders.length),
    students: Number(adminStats?.students ?? adminStudents.filter(x => x.role !== 'admin').length),
    products: Number(adminStats?.products ?? adminProducts.length),
    publishedProducts: Number(adminStats?.publishedProducts ?? adminProducts.filter(x => x.published).length),
    noFile: Number(adminStats?.productsWithoutFile ?? adminProducts.filter(x => x.published && !String(x.file_path || '').trim()).length),
    bundles: Number(adminStats?.bundles ?? adminBundles.length),
    coupons: Number(adminStats?.activeCoupons ?? adminCoupons.filter(x => x.active).length),
    messages: Number(adminStats?.messages ?? adminMessages.length),
    unread: Number(adminStats?.unreadMessages ?? adminMessages.filter(x => !x.is_read).length),
    resources: Number(adminStats?.resourcesTotal ?? Object.values(adminResourceCounts).reduce((a, b) => a + Number(b || 0), 0)),
  };
  const productsWithoutFile = adminProducts.filter(x => x.published && !String(x.file_path || '').trim());
  const bundlesWithoutProducts = adminBundles.filter(b => !adminBundleProducts.some(x => x.bundle_id === b.id));

  function exportPaymentsCsv() {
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

  async function uploadAdminFile(bucket, folder, file) {
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const path = `${folder}/${Date.now()}-${slugify(file.name.replace(/\.[^.]+$/, '')) || 'file'}.${ext}`;
    const { error } = await supabase.storage.from(bucket).upload(path, file, {
      contentType: file.type || undefined, upsert: false,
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
    if (coverFile && !coverFile.type.startsWith('image/')) { setMsg('Cover must be an image file.'); return; }
    if (productFile && productFile.size > 50 * 1024 * 1024) { setMsg('Product file is over 50 MB. Upload a smaller PDF/ZIP or use Supabase Storage directly.'); return; }
    setAdminBusy('product-save');
    try {
      let coverPath = productForm.cover_path.trim() || null;
      let filePath = productForm.file_path.trim() || null;
      if (coverFile) coverPath = await uploadAdminFile('covers', `products/${id}`, coverFile);
      if (productFile) filePath = await uploadAdminFile('product-files', id, productFile);
      const row = {
        id, slug, title,
        description: productForm.description.trim(),
        board: productForm.board || null,
        department: cleanName(productForm.department),
        semester: productForm.semester === '' ? null : Number(productForm.semester),
        type: cleanName(productForm.type) || 'Notes',
        price: Math.round(price),
        original_price: productForm.original_price === '' ? null : Math.round(Number(productForm.original_price)),
        rating: Math.min(5, Math.max(0, Number(productForm.rating) || 4.9)),
        sales: Math.max(0, Math.round(Number(productForm.sales) || 0)),
        emoji: productForm.emoji.trim() || '📚',
        gradient: productForm.gradient.trim() || 'from-pink-400 via-violet-500 to-blue-500',
        cover_path: coverPath, file_path: filePath,
        published: Boolean(productForm.published), featured: Boolean(productForm.featured),
      };
      const result = editingProductId
        ? await supabase.from('products').update(row).eq('id', editingProductId).select('*').single()
        : await supabase.from('products').insert(row).select('*').single();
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
    setAdminBusy(`product-${product.id}`);
    const { error } = await supabase.from('products').update(patch).eq('id', product.id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, `Could not ${label} product.`, true)); return; }
    setMsg(`✅ ${product.title}: ${label}.`);
    loadAdminDashboard();
  }
  async function deleteProduct(product) {
    if (!window.confirm(`Delete product “${product.title}”? Existing buyers will lose this library item. This cannot be undone.`)) return;
    setAdminBusy(`product-${product.id}`);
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
    if (!title || !id || !Number.isFinite(price) || price < 0) { setMsg('Bundle title, ID and a valid price are required. Confirm the price before publishing.'); return; }
    setAdminBusy('bundle-save');
    try {
      const row = {
        id, title,
        semester: bundleForm.semester === '' ? null : Number(bundleForm.semester),
        price: Math.round(price),
        original_price: bundleForm.original_price === '' ? null : Math.round(Number(bundleForm.original_price)),
        emoji: bundleForm.emoji.trim() || '🎒',
        gradient: bundleForm.gradient.trim() || 'from-pink-400 via-violet-500 to-blue-500',
        published: Boolean(bundleForm.published),
      };
      const result = editingBundleId
        ? await supabase.from('bundles').update(row).eq('id', editingBundleId)
        : await supabase.from('bundles').insert(row);
      if (result.error) throw result.error;
      const del = await supabase.from('bundle_products').delete().eq('bundle_id', id);
      if (del.error) throw del.error;
      if (bundleForm.product_ids.length) {
        const ins = await supabase.from('bundle_products')
          .insert(bundleForm.product_ids.map(product_id => ({ bundle_id: id, product_id })));
        if (ins.error) throw ins.error;
      }
      setMsg(`✅ Bundle ${editingBundleId ? 'updated' : 'added'}: ${title} (${inr(row.price)}, ${bundleForm.product_ids.length} product(s)).`);
      resetBundleForm();
      await loadAdminDashboard();
    } catch (error) {
      setMsg(friendlyError(error, 'Could not save bundle.', true));
    } finally { setAdminBusy(''); }
  }
  async function deleteBundle(bundle) {
    if (!window.confirm(`Delete bundle “${bundle.title}”? Products inside it will not be deleted.`)) return;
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
    setAdminBusy(`coupon-${couponRow.code}`);
    const { error } = await supabase.from('coupons').update({ active: !couponRow.active }).eq('code', couponRow.code);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not update coupon.', true)); return; }
    setMsg(`✅ Coupon ${couponRow.code} ${couponRow.active ? 'deactivated' : 'activated'}.`);
    loadAdminDashboard();
  }
  async function deleteCoupon(couponRow) {
    if (!window.confirm(`Delete coupon ${couponRow.code}?`)) return;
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
    setMsg(`✅ Drive sync finished.${summary ? ' ' + summary : ''}`);
    loadAdminDashboard();
  }

  async function updateMessage(message, patch, label) {
    if (!supabase || !isAdmin || adminBusy) return;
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
    if (!window.confirm('Delete this message?')) return;
    setAdminBusy(`message-${message.id}`);
    const { error } = await supabase.from('messages').delete().eq('id', message.id);
    setAdminBusy('');
    if (error) { setMsg(friendlyError(error, 'Could not delete message.', true)); return; }
    setMsg('🗑️ Message deleted.');
    loadAdminDashboard();
  }

  // Razorpay checkout kept dormant for later re-enable (no UI button).
  async function razorpayCheckoutDormant() {
    if (!supabase) { setMsg(isAdmin ? 'Demo mode: configure Supabase + Razorpay keys to take payments. Cart total ' + inr(total) : `Payments are temporarily unavailable. ${SUPPORT}`); return; }
    if (!user) { navigate('login'); setMsg('Please log in first so purchases bind to your account.'); return; }
    // Server creates the Razorpay order from database prices — the client
    // total is never trusted. See supabase/functions/create-razorpay-order.
    const { data, error } = await supabase.functions.invoke('create-razorpay-order', {
      body: { itemIds: cart, coupon: coupon.trim().toUpperCase() || null },
    });
    if (error || !data?.razorpayOrderId) { setMsg(friendlyError(error, 'Could not start checkout.', isAdmin)); return; }
    const rzp = new window.Razorpay({
      key: import.meta.env.VITE_RAZORPAY_KEY_ID,
      amount: data.amountPaise, currency: 'INR', order_id: data.razorpayOrderId,
      name: 'StudyHub', description: 'Premium Study Materials',
      prefill: { email: user.email },
      handler: async (resp) => {
        const { data: v, error: ve } = await supabase.functions.invoke('verify-razorpay-payment', { body: resp });
        if (ve || !v?.ok) { setMsg('Payment received but verification pending — it will unlock via webhook shortly.'); return; }
        setCart([]); setMsg('Payment successful! Open My Profile to view your files inside StudyHub.');
      },
      modal: { ondismiss: () => setMsg('Payment cancelled — your cart is saved.') },
    });
    rzp.open();
  }

  async function openViewer(item) {
    if (!supabase) { setViewer({ item, url: null, note: isAdmin ? 'Demo mode preview — configure Supabase storage to stream the real file.' : 'This file will be available inside StudyHub after purchase and approval.' }); return; }
    const { data, error } = await supabase.functions.invoke('get-view-url', { body: { productId: item.id } });
    if (error || !data?.url) { if (error) console.error('[StudyHub]', error); setMsg(isAdmin && error ? friendlyError(error, 'Could not open file.', true) : 'Buy this product first — paid files open view-only inside StudyHub after payment approval.'); return; }
    setViewer({ item, url: data.url });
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
  ];
  const L = SETTINGS_LABELS[language] || SETTINGS_LABELS.en;
  const totalSpent = myOrders.filter(o => o.status === 'paid')
    .reduce((sum, o) => sum + Number(o.amount_paise || 0) / 100, 0);

  return (
    <div className="min-h-screen app-shell w-full max-w-none overflow-x-hidden">
      <header className="sticky top-0 z-40 w-full max-w-none bg-white/90 backdrop-blur-xl border-b border-violet-100 shadow-[0_8px_30px_rgba(76,29,149,.06)]">
        <div className="w-full max-w-none lg:max-w-6xl min-w-0 mx-auto px-4 py-3 flex items-center gap-2 sm:gap-3">
          <button aria-label="Menu" onClick={() => setMenuOpen(true)} className="w-10 h-10 shrink-0 rounded-full hover:bg-violet-50 text-2xl font-black text-violet-950">☰</button>
          <img src="/icon.svg" alt="StudyHub" className="w-10 h-10 rounded-2xl shadow-soft" />
          <button onClick={() => navigate('home')} className="text-[22px] sm:text-2xl font-black tracking-tight text-violet-950">Study<span className="text-violet-600">Hub</span></button>
          <nav className="ml-auto hidden lg:flex gap-1 font-bold text-sm text-slate-600">
            {[['home','Home'],['browse','Premium'],['library','Free Library'],['downloads','My Library'],['account','Profile'],['settings','Settings']].map(([key,label]) => <button key={key} onClick={() => key==='library' ? goLibrary(section) : navigate(key)} className={`px-3 py-2 rounded-full ${page===key?'bg-violet-100 text-violet-700':'hover:bg-violet-50'}`}>{label}</button>)}
            {isAdmin && <button onClick={() => navigate('admin')} className="px-3 py-2 rounded-full hover:bg-violet-50">Admin{adminOverview.pending ? ` (${adminOverview.pending})` : ''}</button>}
          </nav>
          <span title="Students online now" className="ml-auto lg:ml-2 shrink-0 px-2.5 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-black">🟢 {liveVisitors.toLocaleString('en-IN')} live</span>
          <button aria-label="Notifications" onClick={() => { setNotifOpen(v => !v); loadNotifications(); }} className="relative shrink-0 w-10 h-10 rounded-full bg-violet-50 text-lg">🔔{unreadNotifications > 0 && <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-pink-600 text-white text-[11px] font-black flex items-center justify-center">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}</button>
          <button onClick={() => navigate('cart')} className="bg-violet-600 text-white px-3 sm:px-4 py-2 rounded-full font-extrabold shadow-soft">🛒 {cart.length}</button>
          <button onClick={() => navigate(user ? 'account' : 'login')} className="hidden sm:block border border-violet-200 bg-white px-4 py-2 rounded-full font-extrabold text-violet-800">{user ? '👤 Profile' : 'Login'}</button>
        </div>
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-50 bg-violet-950/50" onClick={() => setMenuOpen(false)}>
          <aside className="h-full w-[82%] max-w-xs bg-white p-5 shadow-2xl overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3"><img src="/icon.svg" alt="" className="w-11 h-11 rounded-2xl" /><div><b className="text-xl">StudyHub</b><div className="text-xs font-bold text-emerald-600">🟢 {liveVisitors.toLocaleString('en-IN')} live visitors</div></div><button aria-label="Close menu" onClick={() => setMenuOpen(false)} className="ml-auto w-9 h-9 rounded-full bg-violet-50 font-black">✕</button></div>
            <nav className="mt-6 space-y-1 font-extrabold">
              {[['🏠 Home', () => navigate('home')], ['📝 PYQs', () => goLibrary('pyq')], ['📚 Notes', () => goLibrary('notes')], ['💻 Micro Projects', () => goLibrary('micro')], ['👑 Premium Paid Notes', () => navigate('browse')], ['🔖 My Library', () => navigate(user ? 'downloads' : 'login')], ['🛒 Cart', () => navigate('cart')], ['👤 Profile', () => navigate(user ? 'account' : 'login')], ['⚙️ Settings & Support', () => navigate('settings')], ...(isAdmin ? [['👑 Admin Dashboard', () => navigate('admin')]] : [])].map(([label, action]) => (
                <button key={label} onClick={action} className="w-full text-left px-4 py-3 rounded-2xl hover:bg-violet-50">{label}</button>
              ))}
            </nav>
            <p className="text-xs text-slate-500 mt-6">Premium notes, IMP questions &amp; projects for MSBTE &amp; DBATU students.</p>
          </aside>
        </div>
      )}
      {notifOpen && (
        <div className="fixed inset-0 z-50 bg-violet-950/40" onClick={() => setNotifOpen(false)}>
          <section className="absolute right-3 top-16 w-[calc(100%-1.5rem)] max-w-md max-h-[75vh] overflow-y-auto bg-white rounded-3xl shadow-2xl p-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2"><h2 className="text-xl font-black">🔔 Notifications</h2>{unreadNotifications > 0 && <span className="px-2 py-0.5 rounded-full bg-pink-100 text-pink-700 text-xs font-black">{unreadNotifications} new</span>}<button aria-label="Close notifications" onClick={() => setNotifOpen(false)} className="ml-auto w-9 h-9 rounded-full bg-violet-50 font-black">✕</button></div>
            {!notifications && <p className="text-sm text-slate-500 mt-2">Notifications are off in Settings, but admin announcements still appear here.</p>}
            {notifItems.length > 0 && unreadNotifications > 0 && <button onClick={() => markNotificationsRead(notifItems.map(n => n.id))} className="mt-3 text-sm font-extrabold text-violet-700">Mark all read</button>}
            <div className="space-y-2 mt-3">
              {notifItems.map(n => (
                <article key={n.id} className={`rounded-2xl p-4 border ${notifReadIds.has(n.id) ? 'bg-white border-violet-50' : 'bg-violet-50 border-violet-200'}`}>
                  <div className="flex gap-2"><b className="flex-1 min-w-0 break-words">{n.title}</b>{!notifReadIds.has(n.id) && <span className="w-2.5 h-2.5 mt-1.5 shrink-0 rounded-full bg-pink-600" />}</div>
                  <p className="text-sm text-slate-600 mt-1 whitespace-pre-wrap break-words">{n.body}</p>
                  <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-500"><span>{fmtDateTime(n.created_at)}</span>
                    {n.link && <a href={n.link} target={/^https?:/i.test(n.link) ? '_blank' : undefined} rel="noreferrer" onClick={() => markNotificationsRead([n.id])} className="font-extrabold text-violet-700">Open →</a>}
                    {!notifReadIds.has(n.id) && <button onClick={() => markNotificationsRead([n.id])} className="font-extrabold text-violet-700">Mark read</button>}
                  </div>
                </article>
              ))}
              {!notifItems.length && <p className="text-slate-500 text-center py-8">No notifications yet. New uploads and admin announcements will appear here.</p>}
            </div>
          </section>
        </div>
      )}

      {msg && <div className="w-full max-w-none lg:max-w-6xl mx-auto px-4 mt-4"><div className="max-w-full min-w-0 break-words [overflow-wrap:anywhere] bg-violet-50 border border-violet-200 rounded-2xl px-4 py-3 font-semibold">{msg}<button className="float-right" onClick={() => setMsg('')}>✕</button></div></div>}
      {isAdmin && !isConfigured && <div className="w-full max-w-none lg:max-w-6xl mx-auto px-4 mt-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2">Demo mode — seed catalog shown. Add Supabase keys (see README) for live data, login and payments.</div>}

      <main className="w-full max-w-none lg:max-w-6xl min-w-0 mx-auto px-4 pb-28 md:pb-16 overflow-x-hidden">
        {page !== 'home' && (
          <div className="flex items-center gap-3 pt-4">
            <button onClick={goBack} aria-label="Back" className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black text-lg">←</button>
            <span className="font-black text-violet-950 capitalize">{({ browse: 'Premium Paid Notes', library: section === 'pyq' ? 'PYQ Explorer' : section === 'notes' ? 'Notes Library' : 'Micro Projects', cart: 'Your Cart', login: 'Welcome Back', account: 'My Profile', downloads: 'My Downloads', settings: 'Settings & Support', admin: 'Admin Dashboard' })[page] || page}</span>
            <span className="ml-auto shrink-0 px-2.5 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-black">🟢 {liveVisitors.toLocaleString('en-IN')} live</span>
          </div>
        )}
        {page === 'home' && (<>
          <section className="mt-5">
            <div className="flex items-center gap-3">
              {profile?.avatar_url
                ? <img src={profile.avatar_url} alt={displayName} className="w-14 h-14 rounded-full object-cover bg-violet-100" />
                : <div className="w-14 h-14 rounded-full bg-gradient-to-br from-violet-500 to-indigo-700 text-white flex items-center justify-center font-black text-lg">{initialsOf(profile?.full_name, user?.email || 'Student')}</div>}
              <div className="min-w-0"><h2 className="text-xl sm:text-2xl font-black truncate">Hi, {displayName}! 👋</h2><p className="text-sm text-slate-500">Keep Learning, Keep Growing!</p><p className="text-xs font-black text-emerald-600 mt-0.5">🟢 {liveVisitors.toLocaleString('en-IN')} live visitors</p></div>
              <button onClick={() => { setNotifOpen(true); loadNotifications(); }} aria-label="Notifications" className="relative ml-auto w-11 h-11 rounded-full bg-white shadow-sm text-xl">🔔{unreadNotifications > 0 && <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-pink-600 text-white text-[11px] font-black flex items-center justify-center">{unreadNotifications}</span>}</button>
            </div>
            <div className="relative mt-4"><span className="absolute left-5 top-1/2 -translate-y-1/2">🔍</span><input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') goLibrary(section);}} placeholder="Search for notes, PYQs, projects…" className="w-full bg-white border border-violet-100 rounded-full pl-12 pr-5 py-4 shadow-sm outline-none focus:ring-4 focus:ring-violet-100" /></div>
            <button onClick={() => navigate('browse')} className="w-full mt-4 text-left rounded-3xl p-5 text-white bg-gradient-to-r from-violet-800 via-violet-600 to-fuchsia-600 shadow-soft flex items-center gap-4">
              <span className="text-3xl">👑</span><span className="flex-1"><b className="text-lg block">StudyHub Premium</b><span className="text-sm text-violet-100">Ad-free · Early Access · More Resources</span></span><span className="text-2xl">›</span>
            </button>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4">
              {[['📝','PYQs','Previous Year Question Papers',()=>goLibrary('pyq')],['📚','Notes','Subject-wise Study Notes',()=>goLibrary('notes')],['💻','Micro Projects','Mini & Academic Project Ideas',()=>goLibrary('micro')],['🔖','My Library','Saved & Downloaded Resources',()=>navigate(user?'downloads':'login')]].map(([icon,title,desc,action])=>(
                <button key={title} onClick={action} className="text-left bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-violet-50 hover:-translate-y-0.5 transition"><span className="w-11 h-11 rounded-2xl bg-violet-100 flex items-center justify-center text-2xl">{icon}</span><b className="block mt-3">{title}</b><span className="text-xs sm:text-sm text-slate-500">{desc}</span></button>
              ))}
            </div>
            <div className="flex items-center mt-7 mb-3"><h2 className="text-xl font-black">Recent Uploads</h2><button onClick={()=>goLibrary(section)} className="ml-auto text-violet-700 font-extrabold text-sm">View All →</button></div>
            <div className="space-y-2">
              {(resources.length ? resources.slice(0,3) : products.slice(0,3).map(p=>({id:p.id,title:p.title,subject:p.type,board:p.board,semester:p.semester,product:p}))).map(r=>(
                <div key={r.id} className="bg-white rounded-3xl p-4 shadow-sm flex items-center gap-3 max-w-full min-w-0 overflow-hidden"><span className="w-11 h-11 shrink-0 rounded-2xl bg-red-50 flex items-center justify-center font-black text-red-600 text-xs">PDF</span><div className="flex-1 min-w-0 max-w-full"><b className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(r.title)}</b><span className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2 text-xs text-slate-500">{[cleanDisplaySubject(r.subject,r.title),r.board,r.semester?`Sem ${r.semester}`:''].filter(Boolean).join(' · ')}</span></div>{r.drive_file_id ? <a aria-label="Download" className="w-10 h-10 rounded-full bg-violet-100 flex items-center justify-center font-black text-violet-700" href={`https://drive.google.com/uc?export=download&id=${r.drive_file_id}`}>↓</a> : <button aria-label="View" onClick={()=>openViewer(r.product)} className="w-10 h-10 rounded-full bg-violet-100 font-black text-violet-700">›</button>}</div>
              ))}
            </div>
          </section>

          <div className="flex items-center mt-9 mb-3"><h2 className="text-xl sm:text-2xl font-black">👑 Premium Paid Notes</h2><button onClick={() => navigate('browse')} className="ml-auto text-violet-700 font-extrabold text-sm">View All →</button></div>
          <p className="text-sm text-slate-500 -mt-1 mb-3">Paid notes, IMP questions and projects — pay by UPI, admin approves, files open view-only inside StudyHub.</p>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {paidProducts.map(p => <ProductCard key={p.id} p={p} onAdd={addToCart} onView={openViewer} />)}
          </div>
          {!paidProducts.length && <p className="bg-white rounded-3xl p-6 text-center text-slate-500 shadow-sm">Premium paid notes are being added. Please check back shortly.</p>}
          <div className="grid md:grid-cols-3 gap-4 mt-4">
            {paidBundles.map(b => (
              <div key={b.id} className="bg-white rounded-3xl p-4 shadow-soft">
                <Cover item={b} />
                <div className="mt-3 flex items-baseline gap-2"><span className="text-2xl font-extrabold">{inr(b.price)}</span>{b.original_price && <s className="text-slate-400">{inr(b.original_price)}</s>}<span className="ml-auto text-xs font-black text-violet-700 bg-violet-50 px-2 py-1 rounded-full">BUNDLE</span></div>
                <button onClick={() => addToCart(b.id)} className="mt-3 w-full bg-violet-600 text-white py-2.5 rounded-full font-bold">Add Bundle to Cart</button>
              </div>
            ))}
          </div>

          <h2 className="text-2xl font-extrabold mt-12 mb-4">🔥 Trending Right Now</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[...products].sort((a, b) => (b.sales || 0) - (a.sales || 0)).slice(0, 4).map(p => <ProductCard key={p.id} p={p} onAdd={addToCart} onView={openViewer} />)}
          </div>

          <h2 className="text-2xl font-extrabold mt-12 mb-4">🎁 Bundle &amp; Save up to 30%</h2>
          <div className="grid md:grid-cols-3 gap-4">
            {bundles.map(b => (
              <div key={b.id} className="bg-white rounded-3xl p-4 shadow-soft">
                <Cover item={b} />
                <div className="mt-3 flex items-baseline gap-2"><span className="text-2xl font-extrabold">{inr(b.price)}</span><s className="text-slate-400">{inr(b.original_price)}</s></div>
                <button onClick={() => addToCart(b.id)} className="mt-3 w-full bg-violet-600 text-white py-2.5 rounded-full font-bold">Add Bundle to Cart</button>
              </div>
            ))}
          </div>

          <h2 className="text-2xl font-extrabold mt-12 mb-4">📖 Free Library</h2>
          <div className="grid md:grid-cols-3 gap-4">
            {resourceSections.map(s => (
              <button key={s.key} onClick={() => { setSection(s.key); navigate('library'); }} className="text-left bg-white rounded-3xl p-6 shadow-soft">
                <div className="text-4xl">{s.emoji}</div>
                <div className="text-xl font-extrabold mt-2">{s.title}</div>
                <div className="text-violet-600 font-bold">{resCounts[s.key] == null ? '…' : resCounts[s.key].toLocaleString('en-IN')} free files</div>
                <p className="text-slate-600 mt-1">{s.blurb}</p>
              </button>
            ))}
          </div>

          <section className="grid md:grid-cols-4 gap-4 mt-12 text-center">
            {[['⚡', 'Instant Access'], ['🏆', 'Topper Curated'], ['🔒', 'Secure Payments'], ['✈️', 'Telegram Support']].map(([e, t]) => (
              <div key={t} className="bg-white rounded-3xl p-5 shadow-soft"><div className="text-3xl">{e}</div><div className="font-extrabold mt-1">{t}</div></div>
            ))}
          </section>
        </>)}

        {page === 'browse' && (<>
          <h2 className="text-3xl font-extrabold pt-4 pb-2">👑 Premium Paid Notes</h2><p className="text-slate-500 mb-4">All published paid notes, IMP questions, projects and bundles. Search by subject, semester or year.</p>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search subject, board, semester…" className="w-full border rounded-full px-5 py-3 bg-white" />
          <div className="flex flex-wrap gap-2 mt-3">
            {[['Board', board, setBoard, ['All', 'MSBTE', 'DBATU']], ['Type', type, setType, ['All', 'Notes', 'IMP Questions', 'Mini Project', 'Micro Project']], ['Semester', sem, setSem, ['All', '1', '2', '3', '4', '5', '6', '7', '8']], ['Sort', sort, setSort, ['popular', 'price-low', 'price-high']]].map(([label, val, setter, opts]) => (
              <select key={label} aria-label={label} value={val} onChange={e => setter(e.target.value)} className="border rounded-full px-4 py-2 bg-white font-semibold">
                {opts.map(o => <option key={o} value={o}>{label}: {o}</option>)}
              </select>
            ))}
            <button onClick={() => { setQuery(''); setBoard('All'); setType('All'); setSem('All'); }} className="px-4 py-2 rounded-full bg-pink-100 font-bold">Clear All</button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
            {filtered.map(p => <ProductCard key={p.id} p={p} onAdd={addToCart} onView={openViewer} />)}
          </div>
          {!filtered.length && <p className="py-10 text-center text-slate-500">No paid notes match — try Clear All.</p>}
          <h3 className="text-2xl font-extrabold mt-10 mb-4">🎁 Premium Bundles</h3>
          <div className="grid md:grid-cols-3 gap-4">
            {paidBundles.filter(b => sem === 'All' || String(b.semester) === sem).map(b => (
              <div key={b.id} className="bg-white rounded-3xl p-4 shadow-soft">
                <Cover item={b} />
                <div className="mt-3 flex items-baseline gap-2"><span className="text-2xl font-extrabold">{inr(b.price)}</span>{b.original_price && <s className="text-slate-400">{inr(b.original_price)}</s>}</div>
                <button onClick={() => addToCart(b.id)} className="mt-3 w-full bg-violet-600 text-white py-2.5 rounded-full font-bold">Add Bundle to Cart</button>
              </div>
            ))}
          </div>
        </>)}

        {page === 'library' && (<>
          <div className="flex flex-wrap items-center gap-3 pt-6">
            <button onClick={()=>navigate('home')} aria-label="Back" className="w-10 h-10 rounded-full bg-white shadow-sm font-black">←</button>
            <h2 className="text-2xl sm:text-3xl font-black">{section==='pyq'?'PYQ Explorer':section==='notes'?'Notes Library':'Micro Projects'}</h2>
            <span className="text-sm font-bold text-emerald-600 bg-emerald-50 px-3 py-1 rounded-full">Free · No login needed</span>
            <button onClick={() => shareResources()} className="ml-auto px-5 py-2.5 rounded-full bg-gradient-to-r from-pink-500 to-violet-600 text-white font-extrabold">🔗 Share</button>
          </div>
          <p className="text-slate-600 mt-2">Preview or download PYQ papers, notes and micro projects — free for every student.</p>
          {section === 'notes' && (
            <section className="mt-5 bg-gradient-to-r from-violet-800 via-violet-600 to-fuchsia-600 rounded-3xl p-4 sm:p-5 text-white shadow-soft">
              <div className="flex items-center gap-2"><h3 className="text-lg sm:text-xl font-black">👑 Premium Paid Notes</h3><button onClick={() => navigate('browse')} className="ml-auto text-sm font-extrabold bg-white/15 px-3 py-1.5 rounded-full">View All →</button></div>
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
          <div className="flex gap-2 flex-wrap mt-5 w-full max-w-none">
            {resourceSections.map(s => (
              <button key={s.key} onClick={() => setSection(s.key)} className={`px-4 sm:px-5 py-2.5 rounded-full font-bold ${section === s.key ? 'bg-violet-600 text-white' : 'bg-white border'}`}>{s.emoji} {s.title} ({resCounts[s.key] == null ? '…' : resCounts[s.key].toLocaleString('en-IN')})</button>
            ))}
          </div>
          {section==='pyq' && <div className="grid grid-cols-3 gap-1 bg-violet-100 p-1 rounded-full mt-4 w-full max-w-none sm:max-w-md">{['DBATU','MSBTE','All'].map(b=><button key={b} onClick={()=>setResBoard(b)} className={`py-2.5 rounded-full font-extrabold text-sm ${resBoard===b?'bg-violet-700 text-white shadow':'text-violet-800'}`}>{b}</button>)}</div>}
          {section==='notes' && <div className="grid grid-cols-2 gap-1 bg-violet-100 p-1 rounded-full mt-4 w-full max-w-none sm:max-w-md">{[['subject','Subject-wise'],['unit','Unit-wise']].map(([k,label])=><button key={k} onClick={()=>{setNotesMode(k); if(k==='unit') setResSort('sem');}} className={`py-2.5 rounded-full font-extrabold text-sm ${notesMode===k?'bg-violet-700 text-white shadow':'text-violet-800'}`}>{label}</button>)}</div>}
          {section==='notes' && notesMode==='unit' && <div className="flex gap-2 overflow-x-auto no-scrollbar mt-3 pb-1">{['All Units','Unit 1','Unit 2','Unit 3','Unit 4','Unit 5','Unit 6'].map(u=><button key={u} onClick={()=>setQuery(u==='All Units'?'':u)} className={`shrink-0 px-4 py-2 rounded-full font-bold text-sm ${query===u?'bg-violet-700 text-white':'bg-white border border-violet-100'}`}>{u}</button>)}</div>}
          {section==='micro' && <div className="flex gap-2 overflow-x-auto no-scrollbar mt-4 pb-1">{['All','CSE','IT','AIML','EXTC'].map(b=><button key={b} onClick={()=>{setMicroBranch(b); setQuery(b==='All'?'':b==='CSE'?'Computer':b==='IT'?'Information Technology':b);}} className={`shrink-0 px-5 py-2.5 rounded-full font-extrabold text-sm ${microBranch===b?'bg-violet-700 text-white':'bg-white border border-violet-100'}`}>{b}</button>)}</div>}
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={section==='notes'?'🔍 Search subjects or notes…':section==='micro'?'🔍 Search projects…':'🔍 Search subject, paper, year… e.g. DSA, Summer 2024'} className="w-full border border-violet-100 rounded-full px-5 py-3.5 bg-white mt-4 shadow-sm outline-none focus:ring-4 focus:ring-violet-100" />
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
            {resLoading && !resources.length ? 'Loading free resources…'
              : `Showing ${resources.length.toLocaleString('en-IN')} of ${resTotal.toLocaleString('en-IN')} free files`}
          </p>
          <div className="mt-3 space-y-2 w-full max-w-none">
            {resources.map(r => (
              <div key={r.id} className="bg-white rounded-3xl p-4 shadow-sm border border-violet-50 flex gap-3 w-full max-w-none min-w-0 overflow-hidden">
                <button onClick={()=>setResourceDetail(r)} className="w-12 h-14 shrink-0 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</button>
                <div className="flex-1 min-w-0 max-w-full">
                  <button onClick={()=>setResourceDetail(r)} className="block max-w-full min-w-0 font-extrabold leading-snug text-left break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(r.title)}</button>
                  <div className="max-w-full break-words [overflow-wrap:anywhere] line-clamp-3 text-sm text-slate-500 mt-1">{[cleanDisplaySubject(r.subject,r.title), r.board, r.semester ? `Sem ${r.semester}` : '', r.session, r.academic_year, r.unit, r.department, r.size_bytes ? `${(r.size_bytes/1048576).toFixed(1)} MB` : ''].filter(Boolean).join(' · ')}</div>
                  <div className="flex flex-wrap gap-2 mt-3">
                    <a className="max-w-full break-words px-4 py-2 rounded-full bg-violet-100 text-violet-800 font-bold text-sm" href={`https://drive.google.com/file/d/${r.drive_file_id}/view`} target="_blank" rel="noreferrer">👀 Preview</a>
                    <a className="max-w-full break-words px-4 py-2 rounded-full bg-violet-700 text-white font-bold text-sm" href={`https://drive.google.com/uc?export=download&id=${r.drive_file_id}`}>⬇️ Download</a>
                    <button onClick={()=>toggleSavedResource(r)} className="max-w-full break-words px-4 py-2 rounded-full bg-violet-50 font-bold text-sm">{savedResources.some(x=>x.id===r.id)?'🔖 Saved':'🔖 Save'}</button>
                    <button onClick={() => shareResources(r.title)} className="max-w-full break-words px-4 py-2 rounded-full bg-pink-100 font-bold text-sm">🔗 Share</button>
                  </div>
                </div>
              </div>
            ))}
            {!resources.length && !resLoading && (
              <div className="bg-white rounded-3xl p-8 text-center text-slate-500">
                {resTotal === 0 && !query && resBoard === 'All' && resSem === 'All' && resSession === 'All' && resYear === 'All'
                  ? (isAdmin ? <>Resources load from Supabase after the Drive sync runs (Admin → Drive Sync, or <code>npm run drive:sync</code>). {Object.values(resCounts).every(v => v != null) ? `${Object.values(resCounts).reduce((a, b) => a + b, 0).toLocaleString('en-IN')} files are currently imported.` : 'Check the Resources tab for live imported counts.'}</> : 'Resources are being added. Please check back shortly.')
                  : <>No free files match your search. <button onClick={clearResFilters} className="text-violet-600 font-bold">Clear search &amp; filters</button></>}
              </div>
            )}
          </div>
          {resources.length < resTotal && (
            <button disabled={resLoading} onClick={() => loadResources(resources.length)}
              className="w-full sm:w-auto mx-auto block mt-6 px-8 py-3 rounded-full bg-gradient-to-r from-pink-500 to-violet-600 text-white font-extrabold disabled:opacity-40">
              {resLoading ? 'Loading…' : `Load More (${(resTotal - resources.length).toLocaleString('en-IN')} remaining)`}
            </button>
          )}
        </>)}

        {page === 'cart' && (
          <section className="py-8 w-full max-w-none md:max-w-2xl mx-auto">
            <h2 className="text-3xl font-extrabold mb-4">Your Cart</h2>
            {cartItems.map(p => (
              <div key={p.id} className="bg-white rounded-2xl p-4 mb-2 flex items-center gap-3 shadow-sm max-w-full min-w-0 overflow-hidden">
                <span className="text-2xl shrink-0">{p.emoji}</span><span className="flex-1 min-w-0 max-w-full font-bold break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(p.title)}</span><b className="shrink-0">{inr(p.price)}</b>
                <button onClick={() => setCart(cart.filter(id => id !== p.id))} className="text-pink-600 font-bold">Remove</button>
              </div>
            ))}
            {!cartItems.length && <p className="text-slate-500">Cart is empty.</p>}
            <div className="flex gap-2 mt-4">
              <input value={coupon} onChange={e => setCoupon(e.target.value)} placeholder="Coupon code (try STUDY20)" className="flex-1 border rounded-full px-4 py-2.5 bg-white" />
            </div>
            <div className="bg-white rounded-3xl p-5 mt-4 shadow-soft space-y-1 font-semibold">
              <div className="flex justify-between"><span>Subtotal</span><span>{inr(subtotal)}</span></div>
              {discount > 0 && appliedCoupon && <div className="flex justify-between text-emerald-600"><span>{appliedCoupon.code} ({appliedCoupon.percent_off}% off {appliedCoupon.applies_to === 'all' ? 'everything' : 'bundles'})</span><span>−{inr(discount)}</span></div>}
              <div className="flex justify-between text-xl font-extrabold"><span>Total</span><span>{inr(total)}</span></div>
              <p className="text-xs text-slate-500 text-center">Manual UPI payment · Admin approval · Paid files open view-only inside StudyHub.</p>
            </div>
            {cartItems.length > 0 && (!user ? (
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
                <input required value={payForm.utr} onChange={e => setPayForm({ ...payForm, utr: e.target.value })} placeholder="e.g. 412345678901" className="w-full border rounded-full px-4 py-3 mt-1" autoComplete="off" />
                <label className="block mt-3 font-bold text-sm">Payment screenshot (optional, max 5 MB)</label>
                <input type="file" accept="image/*" onChange={e => setProofFile(e.target.files?.[0] || null)} className="w-full border rounded-full px-4 py-2.5 mt-1 bg-white" />
                <div className="grid md:grid-cols-2 gap-3 mt-3">
                  <div>
                    <label className="block font-bold text-sm mb-1">Your name *</label>
                    <input required minLength={2} value={payForm.payerName} onChange={e => setPayForm({ ...payForm, payerName: e.target.value })} placeholder="Full name" autoComplete="name" className="w-full border rounded-full px-4 py-3" />
                  </div>
                  <div>
                    <label className="block font-bold text-sm mb-1">Phone / WhatsApp *</label>
                    <input required type="tel" inputMode="tel" value={payForm.payerPhone} onChange={e => setPayForm({ ...payForm, payerPhone: e.target.value })} placeholder="10-digit mobile number" autoComplete="tel" className="w-full border rounded-full px-4 py-3" />
                  </div>
                </div>
                <button disabled={submitting} className="w-full mt-4 bg-gradient-to-r from-pink-500 to-violet-600 text-white py-3 rounded-full font-extrabold disabled:opacity-40">
                  {submitting ? 'Submitting…' : `I Paid ${inr(total)} — Submit for Approval`}
                </button>
                <p className="text-xs text-slate-500 text-center mt-2">Wrong amount or fake UTR will be rejected. Help: Telegram @StudyHubOwner</p>
              </form>
            ))}
          </section>
        )}

        {page === 'login' && (
          <form onSubmit={signIn} className="w-full max-w-none sm:max-w-md mx-auto bg-white rounded-[2rem] p-6 sm:p-8 shadow-soft mt-6 relative overflow-hidden">
            <div className="absolute -top-16 -right-16 w-44 h-44 bg-violet-200/60 rounded-full blur-2xl" />
            <div className="relative text-center"><div className="text-6xl">🎓</div><div className="text-3xl font-black mt-1">Study<span className="text-violet-600">Hub</span></div>
            <h2 className="text-2xl font-black mt-5">Welcome Back 👋</h2><p className="text-slate-500 text-sm mt-1">Login to continue your learning</p></div>
            <label className="block font-bold text-sm mt-6 mb-1">Email Address</label>
            <input required type="email" placeholder="✉️  you@example.com" autoComplete="email" value={auth.email} onChange={e => setAuth({ ...auth, email: e.target.value })} className="w-full border border-violet-100 rounded-2xl px-4 py-3.5 bg-violet-50/50 outline-none focus:ring-4 focus:ring-violet-100" />
            <label className="block font-bold text-sm mt-4 mb-1">Password</label>
            <input required type="password" placeholder="🔒  Your password" autoComplete="current-password" value={auth.password} onChange={e => setAuth({ ...auth, password: e.target.value })} className="w-full border border-violet-100 rounded-2xl px-4 py-3.5 bg-violet-50/50 outline-none focus:ring-4 focus:ring-violet-100" />
            <button type="button" onClick={forgotPassword} className="block ml-auto mt-2 text-sm font-bold text-violet-700">Forgot Password?</button>
            <button className="w-full mt-4 bg-gradient-to-r from-violet-800 to-violet-600 text-white py-3.5 rounded-full font-black shadow-soft">Login →</button>
            <p className="text-center text-sm text-slate-500 mt-5">New to StudyHub? <button type="button" onClick={signUp} className="font-black text-violet-700">Sign Up</button></p>
          </form>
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
              <h2 className="flex-1 text-center text-2xl sm:text-3xl font-black">My Profile</h2>
              <button aria-label="Settings" onClick={() => navigate('settings')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm text-xl">⚙️</button>
            </div>

            {/* Profile header — screenshot style */}
            <div className="mt-5 bg-white rounded-[2rem] p-6 shadow-soft text-center w-full max-w-none overflow-hidden">
              <div className="relative w-28 h-28 mx-auto">
                {profile?.avatar_url
                  ? <img src={profile.avatar_url} alt="Profile" className="w-28 h-28 rounded-full object-cover border-4 border-violet-100" onError={e => { e.currentTarget.style.display = 'none'; }} />
                  : <div className="w-28 h-28 rounded-full bg-gradient-to-br from-violet-100 to-indigo-200 text-violet-800 border-4 border-violet-100 flex items-center justify-center text-4xl font-black">{initialsOf(profile?.full_name, user.email)}</div>}
                <a href="#edit-profile" aria-label="Edit profile" className="absolute bottom-1 right-1 w-9 h-9 rounded-full bg-violet-700 text-white flex items-center justify-center shadow-soft">✏️</a>
              </div>
              <div className="mt-3 text-2xl font-black break-words [overflow-wrap:anywhere] line-clamp-2">{profile?.full_name || 'StudyHub Student'}</div>
              <div className="text-slate-600 font-semibold break-words [overflow-wrap:anywhere]">{profile?.course || 'Add your course below'}</div>
              <div className="text-slate-500 break-words [overflow-wrap:anywhere]">{profile?.university || 'Add your university / board below'}</div>
              <div className="text-sm text-slate-500 break-all mt-1">📧 {user.email} · 📱 {profile?.phone || 'Phone not added'} · 🗓️ Member since {fmtDate(profile?.created_at || user.created_at)}</div>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <span className="px-6 py-2 rounded-full bg-gradient-to-r from-violet-800 to-violet-600 text-white font-extrabold">{(profile?.role || (isAdmin ? 'admin' : 'student')) === 'admin' ? '👑 Admin' : '🎓 Student'}</span>
                <span className={`px-4 py-2 rounded-full text-sm font-extrabold ${profile?.suspended ? 'bg-pink-100 text-pink-700' : 'bg-emerald-100 text-emerald-700'}`}>{profile?.suspended ? '⛔ Suspended' : '✅ Active'}</span>
              </div>
              {profile?.suspended && <p className="mt-3 text-sm font-semibold bg-pink-50 rounded-2xl px-4 py-2">Your account is suspended. Please contact support on Telegram @StudyHubOwner.</p>}
              {isAdmin && <button onClick={() => navigate('admin')} className="mt-4 px-5 py-2.5 rounded-full bg-violet-100 text-violet-800 font-extrabold">Open Admin Dashboard</button>}
            </div>

            {/* Stats — Downloads / Saved / Projects */}
            <div className="grid grid-cols-3 gap-3 mt-4 text-center w-full">
              {[['⬇️', downloadsCount, 'Downloads', () => navigate('downloads')],
                ['🔖', savedResources.length, 'Saved', () => navigate('downloads')],
                ['📊', projectsCount, 'Projects', () => goLibrary('micro')]].map(([icon, value, label, action]) => (
                <button key={label} onClick={action} className="bg-white rounded-3xl p-4 shadow-soft min-w-0">
                  <div className="text-2xl text-violet-700">{icon}</div>
                  <div className="text-2xl font-black mt-1">{value}</div>
                  <div className="text-xs font-semibold text-slate-500">{label}</div>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-3 mt-3 text-center text-xs font-semibold text-slate-500">
              <div className="bg-violet-50 rounded-2xl py-2 px-1">📚 {myPurchases.length} purchased</div>
              <div className="bg-violet-50 rounded-2xl py-2 px-1">🧾 {myOrders.length} orders · ⏳ {pendingPayments} pending</div>
              <div className="bg-violet-50 rounded-2xl py-2 px-1">💰 {inr(totalSpent)} spent</div>
            </div>

            {/* Activity / Contributions / Achievements */}
            <div className="bg-white rounded-[2rem] shadow-soft mt-4 overflow-hidden divide-y divide-violet-50 w-full">
              <button onClick={() => navigate('downloads')} className="w-full flex items-center gap-4 p-5 text-left min-w-0">
                <span className="text-2xl">🗂️</span><span className="flex-1 min-w-0"><b className="block">My Activity</b><span className="text-sm text-slate-500">Your downloads and views</span></span><span className="font-black text-slate-400">›</span>
              </button>
              <button onClick={() => setShowContribute(v => !v)} className="w-full flex items-center gap-4 p-5 text-left min-w-0">
                <span className="text-2xl">👥</span><span className="flex-1 min-w-0"><b className="block">My Contributions</b><span className="text-sm text-slate-500">Upload notes, PYQs or projects</span></span><span className="font-black text-slate-400">›</span>
              </button>
              {showContribute && (
                <form className="p-5 bg-violet-50/60" onSubmit={e => { e.preventDefault();
                  const text = encodeURIComponent(`StudyHub Contribution\nName: ${profile?.full_name || user.email}\nType: ${contribution.type}\nTitle: ${contribution.title}\nLink: ${contribution.link}\nNote: ${contribution.note}`);
                  window.open(`https://t.me/StudyHubOwner?text=${text}`, '_blank');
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
                <span className="text-2xl">🏆</span><span className="flex-1 min-w-0"><b className="block">Achievements</b><span className="text-sm text-slate-500">Badges and learning milestones · {achievements.filter(a => a[3]).length}/{achievements.length} unlocked</span></span><span className="font-black text-slate-400">›</span>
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
                <div className="sm:col-span-2"><label className="block font-bold text-sm mb-1">Avatar photo link (optional)</label>
                  <input type="url" value={profileForm.avatarUrl} onChange={e => setProfileForm({ ...profileForm, avatarUrl: e.target.value })} placeholder="https://… your photo link" className="w-full border rounded-full px-4 py-3" /></div>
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
            {accountLoading && !myPurchases.length ? <p className="bg-white rounded-3xl p-5 shadow-soft text-slate-500">Loading your purchases…</p>
            : myPurchases.length ? myPurchases.map(pr => {
              const item = products.find(x => x.id === pr.product_id);
              return (
                <div key={pr.product_id} className="bg-white rounded-2xl p-4 mb-2 flex flex-wrap items-center gap-3 shadow-sm max-w-full min-w-0 overflow-hidden">
                  <span className="text-3xl shrink-0">{item?.emoji || '📚'}</span>
                  <div className="flex-1 min-w-0 max-w-full">
                    <div className="font-bold break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(item?.title || pr.product_id)}</div>
                    <div className="text-xs text-slate-500 break-words [overflow-wrap:anywhere]">
                      {item ? `${item.type || 'Notes'}${item.board ? ` · ${item.board}` : ''}${item.semester ? ` · Sem ${item.semester}` : ''} · ` : ''}Purchased {fmtDate(pr.created_at)}
                    </div>
                  </div>
                  <button onClick={() => item && openViewer(item)} className="px-5 py-2.5 rounded-full bg-violet-600 text-white font-bold text-sm">👀 View</button>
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
            {accountLoading && !myOrders.length ? <p className="bg-white rounded-3xl p-5 shadow-soft text-slate-500">Loading your orders…</p>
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

            <div className="grid sm:grid-cols-3 gap-2 mt-5">
              <button onClick={()=>navigate('downloads')} className="px-5 py-3 rounded-2xl bg-white shadow-sm font-extrabold text-left">⬇️ My Downloads <span className="float-right">›</span></button>
              <button onClick={()=>navigate('settings')} className="px-5 py-3 rounded-2xl bg-white shadow-sm font-extrabold text-left">⚙️ Settings &amp; Support <span className="float-right">›</span></button>
              <button onClick={loadAccountData} className="px-5 py-3 rounded-2xl bg-violet-100 font-extrabold">↻ Refresh</button>
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              <button onClick={async () => { await supabase?.auth.signOut(); setUser(null); setProfile(null); navigate('home'); setMsg('Logged out. See you soon!'); }} className="px-5 py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold">Logout</button>
            </div>
          </section>
        ))}

        {page === 'downloads' && (
          <section className="py-6 w-full max-w-none md:max-w-3xl mx-auto">
            <div className="flex items-center gap-3"><button onClick={()=>navigate('home')} className="w-10 h-10 rounded-full bg-white shadow-sm font-black">←</button><h2 className="text-2xl sm:text-3xl font-black">My Downloads</h2></div>
            <div className="grid grid-cols-2 gap-1 bg-violet-100 p-1 rounded-full mt-5"><span className="py-2.5 rounded-full bg-violet-700 text-white text-center font-extrabold text-sm">Downloaded / Purchased</span><span className="py-2.5 rounded-full text-center font-extrabold text-sm text-violet-800">Saved / Bookmarks ({savedResources.length})</span></div>
            <input value={downloadQuery} onChange={e=>setDownloadQuery(e.target.value)} placeholder="🔍 Search in downloads…" className="w-full border border-violet-100 rounded-full px-5 py-3.5 bg-white mt-4 shadow-sm" />
            {!user ? <div className="bg-white rounded-3xl p-6 mt-4 text-center shadow-sm"><p className="font-bold">Log in to see purchased notes &amp; projects.</p><button onClick={()=>navigate('login')} className="mt-4 bg-violet-700 text-white px-7 py-3 rounded-full font-black">Login</button></div> : <>
              <h3 className="font-black mt-6 mb-2">Purchased Notes &amp; Projects</h3>
              {myPurchases.filter(pr=>{const item=products.find(x=>x.id===pr.product_id); return (item?.title||pr.product_id).toLowerCase().includes(downloadQuery.toLowerCase());}).map(pr=>{const item=products.find(x=>x.id===pr.product_id); return <div key={pr.product_id} className="bg-white rounded-3xl p-4 mb-2 shadow-sm flex items-center gap-3 max-w-full min-w-0 overflow-hidden"><span className="w-11 h-14 shrink-0 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</span><div className="flex-1 min-w-0"><b className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(item?.title||pr.product_id)}</b><span className="block max-w-full break-words [overflow-wrap:anywhere] text-xs text-slate-500">Purchased {fmtDate(pr.created_at)} · View-only</span></div><button onClick={()=>item&&openViewer(item)} className="px-4 py-2 rounded-full bg-violet-700 text-white font-bold text-sm">View</button></div>;})}
              {!myPurchases.length && <p className="bg-white rounded-3xl p-5 shadow-sm text-slate-500">No purchases yet. Approved payments will appear here.</p>}
            </>}
            <h3 className="font-black mt-7 mb-2">Saved Free Resources</h3>
            {savedResources.filter(r=>`${r.title} ${cleanDisplayTitle(r.title)} ${r.subject || ''}`.toLowerCase().includes(downloadQuery.toLowerCase())).map(r=><div key={r.id} className="bg-white rounded-3xl p-4 mb-2 shadow-sm flex items-center gap-3 max-w-full min-w-0 overflow-hidden"><span className="w-11 h-14 shrink-0 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</span><div className="flex-1 min-w-0"><b className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(r.title)}</b><span className="block max-w-full break-words [overflow-wrap:anywhere] line-clamp-2 text-xs text-slate-500">{[cleanDisplaySubject(r.subject,r.title),r.board,r.academic_year].filter(Boolean).join(' · ')}</span></div><a className="px-4 py-2 rounded-full bg-violet-100 font-bold text-sm" href={`https://drive.google.com/file/d/${r.drive_file_id}/view`} target="_blank" rel="noreferrer">Preview</a><a aria-label="Download" className="w-10 h-10 rounded-full bg-violet-700 text-white flex items-center justify-center font-black" href={`https://drive.google.com/uc?export=download&id=${r.drive_file_id}`}>↓</a><button aria-label="Remove saved" onClick={()=>toggleSavedResource(r)} className="font-black text-slate-400">•••</button></div>)}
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
              <button onClick={() => navigate(user ? 'account' : 'login')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl">👤</span><span className="flex-1 min-w-0"><b className="block">{L.account}</b><span className="text-sm text-slate-500">{L.accountSub}</span></span><span className="font-black text-slate-400">›</span></button>
              <button onClick={() => user ? setShowPasswordForm(v => !v) : navigate('login')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl">🔒</span><span className="flex-1 min-w-0"><b className="block">{L.password}</b><span className="text-sm text-slate-500">{L.passwordSub}</span></span><span className="font-black text-slate-400">›</span></button>
              {showPasswordForm && user && (
                <form onSubmit={changePassword} className="p-5 bg-violet-50/60">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input required type="password" autoComplete="new-password" value={passwordForm.next} onChange={e => setPasswordForm({ ...passwordForm, next: e.target.value })} placeholder="New password (min 6 characters)" className="w-full border rounded-full px-4 py-3 bg-white" />
                    <input required type="password" autoComplete="new-password" value={passwordForm.confirm} onChange={e => setPasswordForm({ ...passwordForm, confirm: e.target.value })} placeholder="Confirm new password" className="w-full border rounded-full px-4 py-3 bg-white" />
                  </div>
                  <button disabled={changingPassword} className="mt-3 bg-violet-700 text-white px-7 py-3 rounded-full font-extrabold disabled:opacity-40">{changingPassword ? 'Changing…' : '🔒 Change Password'}</button>
                </form>
              )}
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl">🔔</span><span className="flex-1 min-w-0"><b className="block">{L.notifications}</b><span className="text-sm text-slate-500">Uploads &amp; payment updates on this device</span></span><button role="switch" aria-checked={notifications} aria-label="Notifications" onClick={() => setNotifications(!notifications)} className={`w-14 h-8 shrink-0 rounded-full p-1 transition ${notifications ? 'bg-violet-700' : 'bg-slate-300'}`}><span className={`block w-6 h-6 rounded-full bg-white transition ${notifications ? 'translate-x-6' : ''}`} /></button></div>
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl">🌙</span><span className="flex-1 min-w-0"><b className="block">{L.dark}</b><span className="text-sm text-slate-500">Deep purple night theme</span></span><button role="switch" aria-checked={darkMode} aria-label="Dark mode" onClick={() => setDarkMode(!darkMode)} className={`w-14 h-8 shrink-0 rounded-full p-1 transition ${darkMode ? 'bg-violet-700' : 'bg-slate-300'}`}><span className={`block w-6 h-6 rounded-full bg-white transition ${darkMode ? 'translate-x-6' : ''}`} /></button></div>
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl">🌐</span><span className="flex-1 min-w-0"><b className="block">{L.language}</b><span className="text-sm text-slate-500">{language === 'hi' ? 'हिन्दी' : language === 'mr' ? 'मराठी' : 'English'}</span></span>
                <select aria-label="App language" value={language} onChange={e => setLanguage(e.target.value)} className="border border-violet-100 rounded-full px-3 py-2 bg-violet-50 font-bold">
                  <option value="en">English</option><option value="hi">हिन्दी</option><option value="mr">मराठी</option>
                </select></div>
            </div>

            <div className="bg-white rounded-[2rem] shadow-soft mt-4 overflow-hidden divide-y divide-violet-50 w-full max-w-none">
              <a href={TELEGRAM} target="_blank" rel="noreferrer" className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl">❓</span><span className="flex-1 min-w-0"><b className="block">{L.help}</b><span className="text-sm text-slate-500">{L.helpSub} · Telegram @StudyHubOwner</span></span><span className="font-black text-slate-400">›</span></a>
              <button onClick={() => setShowFeedback(v => !v)} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl">✉️</span><span className="flex-1 min-w-0"><b className="block">{L.feedback}</b><span className="text-sm text-slate-500">{L.feedbackSub}</span></span><span className="font-black text-slate-400">›</span></button>
              {showFeedback && (
                <form className="p-5 bg-violet-50/60" onSubmit={e => { e.preventDefault();
                  window.location.href = `mailto:studyhubowner@gmail.com?subject=${encodeURIComponent('StudyHub Feedback')}&body=${encodeURIComponent(feedbackText)}`;
                }}>
                  <textarea required value={feedbackText} onChange={e => setFeedbackText(e.target.value)} rows={4} placeholder="Write your feedback…" className="w-full border rounded-3xl px-4 py-3 bg-white" />
                  <div className="flex flex-wrap gap-2 mt-3">
                    <button className="bg-violet-700 text-white px-7 py-3 rounded-full font-extrabold">✉️ Send by Email</button>
                    <a className="px-7 py-3 rounded-full bg-sky-500 text-white font-extrabold" href={TELEGRAM} target="_blank" rel="noreferrer">✈️ Telegram</a>
                  </div>
                </form>
              )}
              <div className="flex items-center gap-4 p-5 min-w-0"><span className="text-xl">ℹ️</span><span className="flex-1 min-w-0"><b className="block">{L.about}</b><span className="text-sm text-slate-500">Notes • PYQs • Projects · App version 1.0.0</span></span><span className="font-black text-slate-400">›</span></div>
              {user && <button onClick={async () => { await supabase?.auth.signOut(); setUser(null); setProfile(null); navigate('home'); setMsg('Logged out. See you soon!'); }} className="w-full flex items-center gap-4 p-5 text-left text-red-600 min-w-0"><span className="text-xl">↩️</span><b>{L.logout}</b></button>}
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
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0">
                <h2 className="text-3xl sm:text-4xl font-black text-violet-950">👑 Admin Dashboard</h2>
                <p className="text-sm text-slate-600 mt-1">Owner only · {ADMIN_EMAIL} · Manual UPI approval, catalogue, students, resources and support in one place.</p>
              </div>
              {isAdmin && <button disabled={adminLoading} onClick={loadAdminDashboard} className="ml-auto px-5 py-2.5 rounded-full bg-violet-700 text-white font-extrabold shadow-soft disabled:opacity-40">{adminLoading ? 'Refreshing…' : '↻ Refresh All'}</button>}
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
                  ['students', '🎓 Students'], ['resources', '📚 Resources'], ['notifications', '🔔 Notifications'], ['messages', `✉️ Messages${adminOverview.unread ? ` (${adminOverview.unread})` : ''}`],
                ].map(([key, label]) => (
                  <button key={key} role="tab" aria-selected={adminTab === key} onClick={() => setAdminTab(key)}
                    className={`shrink-0 px-4 sm:px-5 py-2.5 rounded-full font-extrabold text-sm shadow-sm ${adminTab === key ? 'bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white' : 'bg-white text-violet-900 border border-violet-100'}`}>
                    {label}
                  </button>
                ))}
              </div>

              {adminLoading && <p className="mt-4 bg-white rounded-3xl p-5 shadow-soft font-bold text-violet-800">Loading admin data…</p>}

              {adminTab === 'overview' && (<>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4">
                  {[
                    ['💰', 'Approved revenue', inr(Math.round(adminOverview.revenue)), 'Manual + other paid orders'],
                    ['⏳', 'Pending payments', adminOverview.pending, 'Need UTR verification'],
                    ['🧾', 'Orders', adminOverview.orders, `${adminOrders.filter(o => o.status === 'paid').length} paid in recent list`],
                    ['🎓', 'Students', adminOverview.students, `${adminStudents.filter(x => x.suspended).length} suspended`],
                    ['📦', 'Products', adminOverview.products, `${adminOverview.publishedProducts} published`],
                    ['📚', 'Free resources', adminOverview.resources.toLocaleString('en-IN'), resourceSections.map(sec => `${sec.title} ${(adminResourceCounts[sec.key] || 0).toLocaleString('en-IN')}`).join(' · ')],
                    ['🎒', 'Bundles', adminOverview.bundles, `${adminCoupons.filter(c => c.active).length} active coupon(s)`],
                    ['✉️', 'Messages', adminOverview.messages, `${adminOverview.unread} unread`],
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
                  <button onClick={exportPaymentsCsv} className="ml-auto px-4 py-2.5 rounded-full bg-emerald-600 text-white font-extrabold">⬇️ Export CSV</button>
                </div>
                <p className="text-sm text-slate-600 mt-1">Verify the UTR + exact amount in your PhonePe/UPI app first, then Approve to unlock the student library. Reject fake/wrong payments.</p>
                <div className="grid sm:grid-cols-[1fr_auto] gap-2 mt-4">
                  <input value={paymentSearch} onChange={e => setPaymentSearch(e.target.value)} placeholder="🔍 Search student, email, phone, UTR, item or amount…" className="w-full border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm" />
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
                    <label className="font-bold text-sm">Cover path / image URL<input value={productForm.cover_path} onChange={e => setProductForm({ ...productForm, cover_path: e.target.value })} className="w-full border rounded-2xl px-4 py-3 mt-1 font-normal" placeholder="products/dsa/cover.jpg or https://…" /></label>
                    <label className="font-bold text-sm">Upload cover image<input type="file" accept="image/*" onChange={e => setCoverFile(e.target.files?.[0] || null)} className="w-full border rounded-2xl px-4 py-2.5 mt-1 font-normal bg-white" /></label>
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

                <input value={productSearch} onChange={e => setProductSearch(e.target.value)} placeholder="🔍 Search products by title, board, semester, type or file…" className="w-full border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm mt-5" />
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
                      <div className="text-sm text-slate-600 mt-2 break-words [overflow-wrap:anywhere]">{product.board} · {product.department} · Sem {product.semester} · {product.type}<br /><b className="text-violet-950 text-lg">{inr(product.price)}</b>{product.original_price ? <s className="ml-2">{inr(product.original_price)}</s> : null} · ⭐ {product.rating || 4.9} · {product.sales || 0} sales<br />ID: <code>{product.id}</code>{product.file_path && <><br />File: <code className="break-all">{product.file_path}</code></>}</div>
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
                  <p className="text-sm text-slate-600 mt-1">Active coupons apply at checkout and are re-checked server-side in the payment RPC after migration 0007.</p>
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
                        <button onClick={() => editCoupon(couponRow)} className="py-2.5 rounded-full bg-violet-700 text-white font-extrabold text-sm">✏️ Edit</button>
                        <button disabled={adminBusy === `coupon-${couponRow.code}`} onClick={() => toggleCoupon(couponRow)} className="py-2.5 rounded-full bg-violet-100 font-extrabold text-sm disabled:opacity-40">{couponRow.active ? 'Disable' : 'Enable'}</button>
                        <button disabled={adminBusy === `coupon-${couponRow.code}`} onClick={() => deleteCoupon(couponRow)} className="py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm disabled:opacity-40">🗑️ Delete</button>
                      </div>
                    </div>
                  ))}
                </div>
                {!adminCoupons.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500 mt-4">No coupons yet.</p>}
              </>)}

              {adminTab === 'students' && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4"><h3 className="text-2xl font-black">🎓 Students</h3><span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{adminStudents.filter(x => x.role !== 'admin').length} student(s)</span></div>
                <input value={studentSearch} onChange={e => setStudentSearch(e.target.value)} placeholder="🔍 Search name, email, phone, course or university…" className="w-full border border-violet-100 rounded-full px-5 py-3 bg-white shadow-sm mt-4" />
                <p className="text-sm font-semibold text-slate-500 mt-3">Showing {filteredAdminStudents.length} of {adminStudents.length} account(s). Suspension blocks new manual-payment submissions after migration 0007.</p>
                <div className="space-y-3 mt-3">
                  {filteredAdminStudents.map(student => {
                    const stats = studentOrderStats[student.id] || { orders: 0, spent: 0 };
                    const isOwner = student.role === 'admin' || student.email?.toLowerCase() === ADMIN_EMAIL;
                    return (
                      <div key={student.id} className="bg-white rounded-3xl p-5 shadow-soft min-w-0 overflow-hidden">
                        <div className="flex flex-wrap items-start gap-3">
                          <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-500 to-indigo-700 text-white flex items-center justify-center font-black shrink-0">{initialsOf(student.full_name, student.email)}</div>
                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2"><b className="text-lg break-words [overflow-wrap:anywhere]">{student.full_name || student.email}</b><span className={`px-2.5 py-1 rounded-full text-[11px] font-black ${isOwner ? 'bg-amber-100' : student.suspended ? 'bg-pink-100 text-pink-700' : 'bg-emerald-100'}`}>{isOwner ? '👑 ADMIN' : student.suspended ? '⛔ SUSPENDED' : '✅ ACTIVE'}</span></div>
                            <div className="text-sm text-slate-600 mt-1 break-words [overflow-wrap:anywhere]">
                              {student.email}{student.phone ? ` · ${student.phone}` : ''}<br />
                              {[student.course, student.university].filter(Boolean).join(' · ') || 'Course/university not added'} · Joined {fmtDate(student.created_at)}<br />
                              <b>{stats.orders}</b> order(s) · <b>{inr(Math.round(stats.spent))}</b> spent (paid)
                            </div>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2 mt-3">
                          <a className="px-4 py-2 rounded-full bg-violet-100 font-bold text-sm" href={`mailto:${student.email}`}>✉️ Email</a>
                          {student.phone && <a className="px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 font-bold text-sm" href={`https://wa.me/${String(student.phone).replace(/\D/g, '')}`} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
                          {!isOwner && (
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

              {adminTab === 'resources' && (<>
                <div className="flex flex-wrap items-center gap-3 mt-4">
                  <h3 className="text-2xl font-black">📚 Free Resources &amp; Drive Sync</h3>
                  <button disabled={adminBusy === 'drive-sync'} onClick={runDriveSync} className="ml-auto px-5 py-2.5 rounded-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-extrabold disabled:opacity-40">{adminBusy === 'drive-sync' ? 'Syncing…' : '🔄 Run Drive Sync'}</button>
                </div>
                <p className="text-sm text-slate-600 mt-1">Sync imports/updates metadata from your four Drive folders without duplicates. Folders must stay shared as “Anyone with the link can view”.</p>
                <div className="grid sm:grid-cols-3 gap-4 mt-4">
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
                  <p className="text-sm text-slate-500">Send to every student, or choose one student. Students see it in the bell panel with an unread badge.</p>
                  <input required value={notifForm.title} onChange={e => setNotifForm({ ...notifForm, title: e.target.value })} placeholder="Title — e.g. New PYQ papers added" className="w-full border rounded-2xl px-4 py-3" />
                  <textarea required value={notifForm.body} onChange={e => setNotifForm({ ...notifForm, body: e.target.value })} placeholder="Message for students…" rows={3} className="w-full border rounded-2xl px-4 py-3" />
                  <input value={notifForm.link} onChange={e => setNotifForm({ ...notifForm, link: e.target.value })} placeholder="Optional link — https://… or /?section=pyq" className="w-full border rounded-2xl px-4 py-3" />
                  <div className="grid sm:grid-cols-2 gap-3">
                    <label className={`rounded-2xl border p-4 font-extrabold cursor-pointer ${notifForm.recipient === 'all' ? 'border-violet-600 bg-violet-50' : 'border-violet-100'}`}>
                      <input type="radio" name="notif-recipient" className="mr-2" checked={notifForm.recipient === 'all'} onChange={() => setNotifForm({ ...notifForm, recipient: 'all' })} />
                      📣 All students
                    </label>
                    <label className={`rounded-2xl border p-4 font-extrabold cursor-pointer ${notifForm.recipient !== 'all' ? 'border-violet-600 bg-violet-50' : 'border-violet-100'}`}>
                      <input type="radio" name="notif-recipient" className="mr-2" checked={notifForm.recipient !== 'all'} onChange={() => setNotifForm({ ...notifForm, recipient: adminStudents.find(x => x.role !== 'admin')?.id || '' })} />
                      👤 Individual student
                    </label>
                  </div>
                  {notifForm.recipient !== 'all' && (<>
                    <input value={notifForm.studentSearch} onChange={e => setNotifForm({ ...notifForm, studentSearch: e.target.value })} placeholder="Search student by name, email, phone or course…" className="w-full border rounded-full px-4 py-3" />
                    <select required value={notifForm.recipient} onChange={e => setNotifForm({ ...notifForm, recipient: e.target.value })} className="w-full border rounded-full px-4 py-3 bg-white font-semibold">
                      <option value="">Select student…</option>
                      {adminStudents.filter(x => x.role !== 'admin' && `${x.full_name || ''} ${x.email} ${x.phone || ''} ${x.course || ''}`.toLowerCase().includes(notifForm.studentSearch.toLowerCase()))
                        .map(x => <option key={x.id} value={x.id}>{x.full_name || x.email} — {x.email}{x.course ? ` · ${x.course}` : ''}</option>)}
                    </select>
                  </>)}
                  <button disabled={adminBusy === 'notification-send'} className="w-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white py-3.5 rounded-full font-black disabled:opacity-40">
                    {adminBusy === 'notification-send' ? 'Sending…' : notifForm.recipient === 'all' ? '📣 Send to All Students' : '🔔 Send to Selected Student'}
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
                        {n.link && <a href={n.link} target="_blank" rel="noreferrer" className="text-sm font-bold text-violet-700 break-all">{n.link}</a>}
                        <div><button disabled={adminBusy === `notification-${n.id}`} onClick={() => deleteAdminNotification(n.id)} className="mt-2 px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-bold text-sm disabled:opacity-40">Delete</button></div>
                      </div>
                    ))}
                    {!mergeNotifications(adminNotifications, notifItems).length && <p className="text-slate-500">{adminNotifLoading ? 'Loading notification history…' : 'No notifications sent yet.'}</p>}
                  </div>
                </div>
              </>)}

              {adminTab === 'messages' && (<>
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

      <footer className="w-full max-w-none border-t bg-white/80">
        <div className="w-full max-w-none lg:max-w-6xl mx-auto px-4 py-6 flex flex-wrap gap-3 items-center text-sm">
          <img src="/icon.svg" alt="" className="w-7 h-7 rounded-lg" /><b>StudyHub</b>
          <span className="text-slate-500">Premium notes, IMP questions &amp; projects for MSBTE &amp; DBATU.</span>
          <span className="ml-auto flex flex-wrap gap-4 font-semibold max-w-full min-w-0 break-words [overflow-wrap:anywhere]">
            <a href="mailto:studyhubowner@gmail.com">studyhubowner@gmail.com</a>
            <a href={TELEGRAM} target="_blank" rel="noreferrer">✈️ Telegram @StudyHubOwner</a>
          </span>
        </div>
        <div className="text-center text-xs text-slate-400 pb-5">© {new Date().getFullYear()} StudyHub · Privacy · Terms · Refund</div>
      </footer>

      <a href={TELEGRAM} target="_blank" rel="noreferrer" aria-label="Telegram support" className="fixed bottom-24 md:bottom-5 right-4 md:right-5 w-12 h-12 md:w-14 md:h-14 rounded-full bg-sky-500 text-white text-xl md:text-2xl flex items-center justify-center shadow-soft z-50">✈️</a>
      <nav aria-label="Main" className="md:hidden fixed bottom-0 inset-x-0 z-50 bg-white/95 backdrop-blur-xl border-t border-violet-100 px-2 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))] grid grid-cols-5 shadow-[0_-10px_35px_rgba(76,29,149,.12)]">
        {[['home','🏠','Home',()=>navigate('home')],['pyq','📝','PYQs',()=>goLibrary('pyq')],['notes','📚','Notes',()=>goLibrary('notes')],['micro','💻','Projects',()=>goLibrary('micro')],['account','👤','Profile',()=>navigate(user?'account':'login')]].map(([key,icon,label,action])=>{const active=(key==='home'&&page==='home')||(page==='library'&&section===key)||(key==='account'&&(page==='account'||page==='login'||page==='settings'||page==='downloads')); return <button key={key} onClick={action} className={`py-1.5 rounded-2xl text-[11px] font-extrabold ${active?'text-violet-700 bg-violet-100':'text-slate-500'}`}><span className="block text-xl leading-6">{icon}</span>{label}</button>;})}
      </nav>
      {resourceDetail && (
        <div className="fixed inset-0 z-[60] bg-violet-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={()=>setResourceDetail(null)}>
          <div className="bg-white w-full max-w-lg min-w-0 overflow-x-hidden max-h-[92vh] overflow-y-auto rounded-t-[2rem] sm:rounded-[2rem] p-5" onClick={e=>e.stopPropagation()}>
            <div className="flex items-center gap-3"><button onClick={()=>setResourceDetail(null)} className="w-10 h-10 rounded-full bg-violet-50 font-black">←</button><h3 className="text-xl font-black">PDF Details</h3><button onClick={()=>shareResources(resourceDetail.title)} className="ml-auto w-10 h-10 rounded-full bg-violet-50">🔗</button></div>
            <div className="mt-5 mx-auto max-w-[240px] aspect-[3/4] rounded-3xl bg-[linear-gradient(160deg,#fff,#ede9fe_55%,#c4b5fd)] border border-violet-100 shadow-soft p-5 flex flex-col"><span className="w-12 h-14 rounded-2xl bg-red-50 text-red-600 font-black text-xs flex items-center justify-center">PDF</span><b className="mt-5 max-w-full min-w-0 text-lg leading-snug break-words [overflow-wrap:anywhere] line-clamp-5">{cleanDisplayTitle(resourceDetail.title)}</b><span className="max-w-full break-words [overflow-wrap:anywhere] line-clamp-3 text-sm text-slate-500 mt-2">{cleanDisplaySubject(resourceDetail.subject,resourceDetail.title)}</span><span className="mt-auto text-xs font-bold text-violet-700">StudyHub · Free Resource</span></div>
            <h4 className="font-black text-lg mt-5 max-w-full min-w-0 break-words [overflow-wrap:anywhere]">{cleanDisplayTitle(resourceDetail.title)}</h4>
            <div className="mt-3 space-y-2 text-sm text-slate-600">
              {[['🏫 Board',resourceDetail.board],['🎓 Department',resourceDetail.department],['📅 Semester',resourceDetail.semester?`Semester ${resourceDetail.semester}`:''],['📝 Session / Year',[resourceDetail.session,resourceDetail.academic_year].filter(Boolean).join(' ')],['📖 Unit',resourceDetail.unit],['💾 Size',resourceDetail.size_bytes?`${(resourceDetail.size_bytes/1048576).toFixed(1)} MB`:''],['🗓️ Added',resourceDetail.synced_at?fmtDate(resourceDetail.synced_at):'']].filter(([,v])=>v).map(([k,v])=><div key={k} className="flex gap-3 max-w-full min-w-0"><span className="w-32 sm:w-36 shrink-0 font-bold text-slate-500">{k}</span><span className="flex-1 min-w-0 max-w-full break-words [overflow-wrap:anywhere]">{v}</span></div>)}
            </div>
            <div className="grid grid-cols-[1fr_auto_auto] gap-2 mt-6">
              <a className="text-center bg-violet-700 text-white py-3.5 rounded-full font-black" href={`https://drive.google.com/uc?export=download&id=${resourceDetail.drive_file_id}`}>⬇️ Download PDF</a>
              <button aria-label="Save" onClick={()=>toggleSavedResource(resourceDetail)} className="w-12 rounded-full bg-violet-100">{savedResources.some(x=>x.id===resourceDetail.id)?'🔖':'☆'}</button>
              <a aria-label="Preview" className="w-12 rounded-full bg-violet-100 flex items-center justify-center" href={`https://drive.google.com/file/d/${resourceDetail.drive_file_id}/view`} target="_blank" rel="noreferrer">👀</a>
            </div>
          </div>
        </div>
      )}

      {viewer && (
        <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-3" onContextMenu={e => e.preventDefault()}>
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[92vh] overflow-auto viewer-print-block">
            <div className="flex items-center gap-3 p-4 border-b sticky top-0 bg-white">
              <b className="flex-1 min-w-0 max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{cleanDisplayTitle(viewer.item.title)}</b>
              <span className="text-xs font-bold text-violet-600">👀 View-only inside StudyHub</span>
              <button onClick={() => setViewer(null)} className="px-4 py-1.5 rounded-full bg-pink-100 font-bold">✕ Close</button>
            </div>
            <div className="relative no-select">
              {viewer.url
                ? <iframe title="viewer" src={viewer.url} className="w-full h-[70vh]" />
                : <div className="p-6"><Cover item={viewer.item} large /><p className="mt-4 text-slate-600">{viewer.note}</p></div>}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rotate-[-24deg] text-violet-600/25 font-extrabold text-xl text-center px-6">
                {user?.email || 'StudyHub Student'} · StudyHub
              </div>
            </div>
            <p className="p-4 text-sm text-slate-500">🔒 Licensed for viewing inside StudyHub only. Please do not share screenshots — your email is watermarked on every page.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function ProductCard({ p, onAdd, onView }) {
  return (
    <div className="bg-white rounded-3xl p-3 shadow-soft flex flex-col max-w-full min-w-0 overflow-hidden">
      <Cover item={p} />
      <div className="font-extrabold mt-3 leading-tight max-w-full min-w-0 break-words [overflow-wrap:anywhere] line-clamp-3">{cleanDisplayTitle(p.title)}</div>
      <div className="text-xs text-slate-500 max-w-full break-words [overflow-wrap:anywhere] line-clamp-2">{p.board} · {p.department} · Sem {p.semester} · {p.type}</div>
      <div className="text-sm mt-1">⭐ {p.rating || 4.9} · {(p.sales || 0).toLocaleString('en-IN')} students</div>
      <div className="mt-2 flex items-baseline gap-2"><span className="text-xl font-extrabold">{inr(p.price)}</span>{p.original_price && <s className="text-slate-400 text-sm">{inr(p.original_price)}</s>}</div>
      <div className="mt-auto pt-3 grid grid-cols-2 gap-2">
        <button onClick={() => onView(p)} className="min-w-0 max-w-full break-words py-2 px-2 rounded-full bg-violet-100 font-bold text-sm">👀 View</button>
        <button onClick={() => onAdd(p.id)} className="min-w-0 max-w-full break-words py-2 px-2 rounded-full bg-violet-600 text-white font-bold text-sm">Add to Cart</button>
      </div>
    </div>
  );
}
