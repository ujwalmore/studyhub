import { useEffect, useMemo, useState } from 'react';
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
const initialsOf = (name, email) => {
  const src = cleanName(name) || (email || '').split('@')[0].replace(/[^a-zA-Z ]/g, ' ');
  return src.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'S';
};

function Cover({ item, large }) {
  return (
    <div className={`relative overflow-hidden max-w-full rounded-2xl bg-gradient-to-br ${item.gradient || 'from-pink-400 via-violet-500 to-blue-500'} ${large ? 'aspect-[16/9]' : 'aspect-[16/10]'}`}>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-white p-4 text-center">
        <div className={large ? 'text-6xl' : 'text-5xl'}>{item.emoji || '📚'}</div>
        <div className={`mt-2 max-w-full min-w-0 font-extrabold leading-tight break-words [overflow-wrap:anywhere] line-clamp-3 ${large ? 'text-2xl' : 'text-base'}`}>{cleanDisplayTitle(item.title)}</div>
        <div className="text-xs opacity-90 mt-1">{item.board ? `${item.board} · Sem ${item.semester}` : `Sem ${item.semester}`}</div>
      </div>
    </div>
  );
}

const urlParams = new URLSearchParams(window.location.search);
const initialSection = ['pyq', 'notes', 'micro'].includes(urlParams.get('section')) ? urlParams.get('section') : 'pyq';
const PAGE_SIZE = 50;

export default function App() {
  const [products, setProducts] = useState(seedProducts);
  const [bundles] = useState(seedBundles);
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
  const [resCounts, setResCounts] = useState(() => Object.fromEntries(resourceSections.map(x => [x.key, x.count])));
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

  const isAdmin = user?.email?.toLowerCase() === ADMIN_EMAIL;

  useEffect(() => { localStorage.setItem('sh_cart', JSON.stringify(cart)); }, [cart]);
  useEffect(() => { localStorage.setItem('sh_dark', darkMode ? '1' : '0'); document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'; }, [darkMode]);
  useEffect(() => { localStorage.setItem('sh_language', language); }, [language]);
  useEffect(() => { localStorage.setItem('sh_notifications', notifications ? '1' : '0'); }, [notifications]);
  useEffect(() => { localStorage.setItem('sh_saved_resources', JSON.stringify(savedResources)); }, [savedResources]);
  const toggleSavedResource = (r) => setSavedResources(prev => prev.some(x => x.id === r.id) ? prev.filter(x => x.id !== r.id) : [r, ...prev]);
  const goLibrary = (sec) => { setSection(sec); setPage('library'); window.scrollTo({top:0}); };
  const displayName = profile?.full_name?.split(' ')[0] || user?.email?.split('@')[0] || 'Student';

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user || null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setUser(s?.user || null));
    supabase.from('products').select('*').eq('published', true).then(({ data }) => {
      if (data?.length) setProducts(data.map(p => ({ ...p, emoji: p.emoji || '📚', gradient: p.gradient || 'from-pink-400 via-violet-500 to-blue-500' })));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Live tab counts (head-only count queries, no rows downloaded).
  useEffect(() => {
    if (!supabase) return;
    Promise.all(resourceSections.map(async (sec) => {
      const { count, error } = await supabase.from('resources')
        .select('id', { count: 'exact', head: true })
        .eq('section', sec.key).eq('published', true);
      return [sec.key, error ? null : count];
    })).then(pairs => {
      setResCounts(prev => {
        const next = { ...prev };
        pairs.forEach(([k, c]) => { if (c != null && c > 0) next[k] = c; });
        return next;
      });
    });
  }, []);

  // Server-side search/filter/sort with 50-per-page pagination — students
  // never download all 5,827 rows; Supabase does the filtering.
  async function loadResources(offset = 0) {
    if (!supabase) { setResources([]); setResTotal(0); return; }
    setResLoading(true);
    let q = supabase.from('resources').select('*', { count: 'exact' })
      .eq('section', section).eq('published', true);
    if (resBoard !== 'All') q = q.eq('board', resBoard);
    if (resSem !== 'All') q = q.eq('semester', Number(resSem));
    if (resSession !== 'All') q = q.eq('session', resSession);
    if (resYear !== 'All') q = q.eq('academic_year', resYear);
    const term = query.trim().replace(/[,()]/g, ' ').replace(/\s+/g, ' ');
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
    if (!supabase || !user) { setPage('login'); return; }
    if (passwordForm.next.length < 6) { setMsg('New password must be at least 6 characters.'); return; }
    if (passwordForm.next !== passwordForm.confirm) { setMsg('New password and confirm password do not match.'); return; }
    setChangingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: passwordForm.next });
    setChangingPassword(false);
    if (error) { setMsg(friendlyError(error, 'Could not change password.', isAdmin)); return; }
    setPasswordForm({ next: '', confirm: '' }); setShowPasswordForm(false);
    setMsg('✅ Password changed successfully.');
  }
  async function loadAdminPayments() {
    if (!supabase || !isAdmin) { setAdminPayments([]); return; }
    const { data, error } = await supabase.from('manual_payments')
      .select('*, orders(email, amount_paise, status, coupon, order_items(item_id,item_kind,price))')
      .order('created_at', { ascending: false }).limit(100);
    if (error) { setMsg(friendlyError(error, 'Could not load payments.', true) + ' (Did you run migration 0003?)'); return; }
    setAdminPayments(data || []);
  }
  useEffect(() => { if (page === 'account' || page === 'downloads') loadAccountData(); }, [page, user]);
  useEffect(() => { if (user) loadProfile(); else { setProfile(null); setMyOrders([]); setMyPurchases([]); } }, [user?.id]);
  useEffect(() => { if (page === 'admin') loadAdminPayments(); }, [page, user]);

  const filtered = useMemo(() => {
    let list = products.filter(p =>
      (board === 'All' || p.board === board) &&
      (type === 'All' || p.type === type) &&
      (sem === 'All' || String(p.semester) === sem) &&
      (`${p.title} ${p.board} sem ${p.semester} ${p.type}`.toLowerCase().includes(query.toLowerCase())));
    if (sort === 'price-low') list = [...list].sort((a, b) => a.price - b.price);
    if (sort === 'price-high') list = [...list].sort((a, b) => b.price - a.price);
    if (sort === 'popular') list = [...list].sort((a, b) => (b.sales || 0) - (a.sales || 0));
    return list;
  }, [products, board, type, sem, query, sort]);

  const cartItems = cart.map(id => [...products, ...bundles].find(p => p.id === id)).filter(Boolean);
  const subtotal = cartItems.reduce((s, p) => s + Number(p.price), 0);
  const bundleSubtotal = cartItems.filter(p => bundles.some(b => b.id === p.id)).reduce((s, p) => s + Number(p.price), 0);
  const discount = coupon.trim().toUpperCase() === 'STUDY20' ? Math.round(bundleSubtotal * 0.2) : 0;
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
    if (!user) { setPage('login'); setMsg('Please log in first so purchases bind to your account.'); return; }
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
      setPage('account');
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

  // Razorpay checkout kept dormant for later re-enable (no UI button).
  async function razorpayCheckoutDormant() {
    if (!supabase) { setMsg(isAdmin ? 'Demo mode: configure Supabase + Razorpay keys to take payments. Cart total ' + inr(total) : `Payments are temporarily unavailable. ${SUPPORT}`); return; }
    if (!user) { setPage('login'); setMsg('Please log in first so purchases bind to your account.'); return; }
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
          <img src="/icon.svg" alt="StudyHub" className="w-10 h-10 rounded-2xl shadow-soft" />
          <button onClick={() => setPage('home')} className="text-[22px] sm:text-2xl font-black tracking-tight text-violet-950">Study<span className="text-violet-600">Hub</span></button>
          <nav className="ml-auto hidden lg:flex gap-1 font-bold text-sm text-slate-600">
            {[['home','Home'],['browse','Premium'],['library','Free Library'],['downloads','My Library'],['account','Profile'],['settings','Settings']].map(([key,label]) => <button key={key} onClick={() => key==='library' ? goLibrary(section) : setPage(key)} className={`px-3 py-2 rounded-full ${page===key?'bg-violet-100 text-violet-700':'hover:bg-violet-50'}`}>{label}</button>)}
            {isAdmin && <button onClick={() => setPage('admin')} className="px-3 py-2 rounded-full hover:bg-violet-50">Admin</button>}
          </nav>
          <button aria-label="Notifications" onClick={() => setMsg(notifications ? '🔔 Notifications are on. New uploads and payment updates will appear here.' : '🔕 Notifications are off. Turn them on in Settings & Support.')} className="ml-auto lg:ml-2 w-10 h-10 rounded-full bg-violet-50 text-lg">🔔</button>
          <button onClick={() => setPage('cart')} className="bg-violet-600 text-white px-3 sm:px-4 py-2 rounded-full font-extrabold shadow-soft">🛒 {cart.length}</button>
          <button onClick={() => setPage(user ? 'account' : 'login')} className="hidden sm:block border border-violet-200 bg-white px-4 py-2 rounded-full font-extrabold text-violet-800">{user ? '👤 Profile' : 'Login'}</button>
        </div>
      </header>

      {msg && <div className="w-full max-w-none lg:max-w-6xl mx-auto px-4 mt-4"><div className="max-w-full min-w-0 break-words [overflow-wrap:anywhere] bg-violet-50 border border-violet-200 rounded-2xl px-4 py-3 font-semibold">{msg}<button className="float-right" onClick={() => setMsg('')}>✕</button></div></div>}
      {isAdmin && !isConfigured && <div className="w-full max-w-none lg:max-w-6xl mx-auto px-4 mt-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2">Demo mode — seed catalog shown. Add Supabase keys (see README) for live data, login and payments.</div>}

      <main className="w-full max-w-none lg:max-w-6xl min-w-0 mx-auto px-4 pb-28 md:pb-16 overflow-x-hidden">
        {page === 'home' && (<>
          <section className="relative overflow-hidden rounded-[2rem] mt-4 px-5 py-10 sm:p-12 text-center text-white bg-[radial-gradient(circle_at_20%_10%,#a855f7_0,transparent_32%),radial-gradient(circle_at_85%_85%,#6d28d9_0,transparent_35%),linear-gradient(145deg,#1e1b4b,#4c1d95_55%,#7c3aed)] shadow-[0_25px_60px_rgba(76,29,149,.35)]">
            <div className="absolute -left-10 -bottom-16 w-56 h-56 rounded-full bg-fuchsia-500/20 blur-2xl" /><div className="absolute -right-8 -top-16 w-56 h-56 rounded-full bg-indigo-300/20 blur-2xl" />
            <div className="relative">
              <div className="mx-auto w-24 h-24 sm:w-28 sm:h-28 rounded-[2rem] bg-white/10 border border-white/20 backdrop-blur flex items-center justify-center text-6xl sm:text-7xl shadow-2xl">🎓</div>
              <h1 className="mt-5 text-5xl sm:text-7xl font-black tracking-tight">StudyHub</h1>
              <p className="mt-2 text-lg sm:text-2xl font-bold text-violet-100">Notes • PYQs • Projects</p>
              <p className="mt-3 max-w-xl mx-auto text-violet-100/90">Your all-in-one study resource platform for MSBTE &amp; DBATU college students.</p>
              <button onClick={() => goLibrary('pyq')} className="mt-7 bg-white text-violet-800 px-8 py-3.5 rounded-full font-black shadow-xl">Get Started →</button>
              <div className="mt-6 flex justify-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-white"/><span className="w-2.5 h-2.5 rounded-full bg-white/40"/><span className="w-2.5 h-2.5 rounded-full bg-white/40"/></div>
            </div>
          </section>

          <section className="mt-7">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-500 to-indigo-700 text-white flex items-center justify-center font-black">{initialsOf(profile?.full_name, user?.email || 'Student')}</div>
              <div><h2 className="text-xl sm:text-2xl font-black">Hi, {displayName}! 👋</h2><p className="text-sm text-slate-500">Keep learning, keep growing!</p></div>
              <button onClick={() => setPage('settings')} aria-label="Settings" className="ml-auto w-11 h-11 rounded-full bg-white shadow-sm text-xl">⚙️</button>
            </div>
            <div className="relative mt-4"><span className="absolute left-5 top-1/2 -translate-y-1/2">🔍</span><input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter') goLibrary(section);}} placeholder="Search for notes, PYQs, projects…" className="w-full bg-white border border-violet-100 rounded-full pl-12 pr-5 py-4 shadow-sm outline-none focus:ring-4 focus:ring-violet-100" /></div>
            <button onClick={() => setPage('browse')} className="w-full mt-4 text-left rounded-3xl p-5 text-white bg-gradient-to-r from-violet-800 via-violet-600 to-fuchsia-600 shadow-soft flex items-center gap-4">
              <span className="text-3xl">👑</span><span className="flex-1"><b className="text-lg block">StudyHub Premium</b><span className="text-sm text-violet-100">Premium notes &amp; projects · Extra 20% off bundles with STUDY20</span></span><span className="text-2xl">›</span>
            </button>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mt-4">
              {[['📝','PYQs','Previous year question papers',()=>goLibrary('pyq')],['📚','Notes','Subject & unit-wise study notes',()=>goLibrary('notes')],['💻','Micro Projects','Mini & academic project ideas',()=>goLibrary('micro')],['🔖','My Library','Purchased & saved resources',()=>setPage(user?'downloads':'login')]].map(([icon,title,desc,action])=>(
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

          <h2 className="text-2xl font-extrabold mb-4">🔥 Trending Right Now</h2>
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
              <button key={s.key} onClick={() => { setSection(s.key); setPage('library'); }} className="text-left bg-white rounded-3xl p-6 shadow-soft">
                <div className="text-4xl">{s.emoji}</div>
                <div className="text-xl font-extrabold mt-2">{s.title}</div>
                <div className="text-violet-600 font-bold">{(resCounts[s.key] ?? s.count).toLocaleString('en-IN')} free files</div>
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
          <h2 className="text-3xl font-extrabold py-8">Browse Materials</h2>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search subject, board, semester…" className="w-full border rounded-full px-5 py-3 bg-white" />
          <div className="flex flex-wrap gap-2 mt-3">
            {[['Board', board, setBoard, ['All', 'MSBTE', 'DBATU']], ['Type', type, setType, ['All', 'Notes', 'IMP Questions', 'Mini Project', 'Micro Project']], ['Semester', sem, setSem, ['All', '3', '4', '5']], ['Sort', sort, setSort, ['popular', 'price-low', 'price-high']]].map(([label, val, setter, opts]) => (
              <select key={label} aria-label={label} value={val} onChange={e => setter(e.target.value)} className="border rounded-full px-4 py-2 bg-white font-semibold">
                {opts.map(o => <option key={o} value={o}>{label}: {o}</option>)}
              </select>
            ))}
            <button onClick={() => { setQuery(''); setBoard('All'); setType('All'); setSem('All'); }} className="px-4 py-2 rounded-full bg-pink-100 font-bold">Clear All</button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
            {filtered.map(p => <ProductCard key={p.id} p={p} onAdd={addToCart} onView={openViewer} />)}
          </div>
          {!filtered.length && <p className="py-10 text-center text-slate-500">No materials match — try Clear All.</p>}
        </>)}

        {page === 'library' && (<>
          <div className="flex flex-wrap items-center gap-3 pt-6">
            <button onClick={()=>setPage('home')} aria-label="Back" className="w-10 h-10 rounded-full bg-white shadow-sm font-black">←</button>
            <h2 className="text-2xl sm:text-3xl font-black">{section==='pyq'?'PYQ Explorer':section==='notes'?'Notes Library':'Micro Projects'}</h2>
            <span className="text-sm font-bold text-emerald-600 bg-emerald-50 px-3 py-1 rounded-full">Free · No login needed</span>
            <button onClick={() => shareResources()} className="ml-auto px-5 py-2.5 rounded-full bg-gradient-to-r from-pink-500 to-violet-600 text-white font-extrabold">🔗 Share</button>
          </div>
          <p className="text-slate-600 mt-2">Preview or download PYQ papers, notes and micro projects — free for every student.</p>
          <div className="flex gap-2 flex-wrap mt-5 w-full max-w-none">
            {resourceSections.map(s => (
              <button key={s.key} onClick={() => setSection(s.key)} className={`px-4 sm:px-5 py-2.5 rounded-full font-bold ${section === s.key ? 'bg-violet-600 text-white' : 'bg-white border'}`}>{s.emoji} {s.title} ({(resCounts[s.key] ?? s.count).toLocaleString('en-IN')})</button>
            ))}
          </div>
          {section==='pyq' && <div className="grid grid-cols-3 gap-1 bg-violet-100 p-1 rounded-full mt-4 w-full max-w-none sm:max-w-md">{['DBATU','MSBTE','All'].map(b=><button key={b} onClick={()=>setResBoard(b)} className={`py-2.5 rounded-full font-extrabold text-sm ${resBoard===b?'bg-violet-700 text-white shadow':'text-violet-800'}`}>{b}</button>)}</div>}
          {section==='notes' && <div className="grid grid-cols-2 gap-1 bg-violet-100 p-1 rounded-full mt-4 w-full max-w-none sm:max-w-md">{[['subject','Subject-wise'],['unit','Unit-wise']].map(([k,label])=><button key={k} onClick={()=>{setNotesMode(k); if(k==='unit') setResSort('sem');}} className={`py-2.5 rounded-full font-extrabold text-sm ${notesMode===k?'bg-violet-700 text-white shadow':'text-violet-800'}`}>{label}</button>)}</div>}
          {section==='notes' && notesMode==='unit' && <div className="flex gap-2 overflow-x-auto no-scrollbar mt-3 pb-1">{['All Units','Unit 1','Unit 2','Unit 3','Unit 4','Unit 5','Unit 6'].map(u=><button key={u} onClick={()=>setQuery(u==='All Units'?'':u)} className={`shrink-0 px-4 py-2 rounded-full font-bold text-sm ${query===u?'bg-violet-700 text-white':'bg-white border border-violet-100'}`}>{u}</button>)}</div>}
          {section==='micro' && <div className="flex gap-2 overflow-x-auto no-scrollbar mt-4 pb-1">{['All','CSE','IT','AIML','EXTC'].map(b=><button key={b} onClick={()=>{setMicroBranch(b); setQuery(b==='All'?'':b==='CSE'?'Computer':b==='IT'?'Information Technology':b);}} className={`shrink-0 px-5 py-2.5 rounded-full font-extrabold text-sm ${microBranch===b?'bg-violet-700 text-white':'bg-white border border-violet-100'}`}>{b}</button>)}</div>}
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={section==='notes'?'🔍 Search subjects or notes…':section==='micro'?'🔍 Search projects…':'🔍 Search subject, paper, year… e.g. DSA, Summer 2024'} className="w-full border border-violet-100 rounded-full px-5 py-3.5 bg-white mt-4 shadow-sm outline-none focus:ring-4 focus:ring-violet-100" />
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-3 w-full max-w-none">
            {[['Board', resBoard, setResBoard, resOptions.board], ['Semester', resSem, setResSem, resOptions.sem],
              ['Session', resSession, setResSession, resOptions.session], ['Year', resYear, setResYear, resOptions.year]]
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
                  ? (isAdmin ? <>Resources load from Supabase after the Drive sync runs (Admin → Drive Sync, or <code>npm run drive:sync</code>). 5,827 files are ready to import from your four Drive folders.</> : 'Resources are being added. Please check back shortly.')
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
              {discount > 0 && <div className="flex justify-between text-emerald-600"><span>STUDY20 (20% off bundles)</span><span>−{inr(discount)}</span></div>}
              <div className="flex justify-between text-xl font-extrabold"><span>Total</span><span>{inr(total)}</span></div>
              <p className="text-xs text-slate-500 text-center">Manual UPI payment · Admin approval · Paid files open view-only inside StudyHub.</p>
            </div>
            {cartItems.length > 0 && (!user ? (
              <div className="bg-white rounded-3xl p-5 mt-4 shadow-soft text-center">
                <p className="font-bold mb-3">Please log in first so purchases bind to your account.</p>
                <button onClick={() => setPage('login')} className="bg-violet-600 text-white px-8 py-3 rounded-full font-extrabold">Login to Pay</button>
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
              <button onClick={() => setPage('login')} className="mt-5 bg-violet-600 text-white px-8 py-3 rounded-full font-extrabold">Student Login</button>
            </div>
          </section>
        ) : (
          <section className="py-5 w-full max-w-none md:max-w-3xl mx-auto">
            <div className="flex items-center gap-3 w-full">
              <button aria-label="Back" onClick={() => setPage('home')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black">←</button>
              <h2 className="flex-1 text-center text-2xl sm:text-3xl font-black">My Profile</h2>
              <button aria-label="Settings" onClick={() => setPage('settings')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm text-xl">⚙️</button>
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
              {isAdmin && <button onClick={() => setPage('admin')} className="mt-4 px-5 py-2.5 rounded-full bg-violet-100 text-violet-800 font-extrabold">Open Admin Dashboard</button>}
            </div>

            {/* Stats — Downloads / Saved / Projects */}
            <div className="grid grid-cols-3 gap-3 mt-4 text-center w-full">
              {[['⬇️', downloadsCount, 'Downloads', () => setPage('downloads')],
                ['🔖', savedResources.length, 'Saved', () => setPage('downloads')],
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
              <button onClick={() => setPage('downloads')} className="w-full flex items-center gap-4 p-5 text-left min-w-0">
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
                <button onClick={() => setPage('browse')} className="mt-4 bg-violet-600 text-white px-6 py-2.5 rounded-full font-extrabold">Browse Materials →</button>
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
                <button onClick={() => setPage('browse')} className="mt-4 bg-violet-600 text-white px-6 py-2.5 rounded-full font-extrabold">Browse Materials →</button>
              </div>
            )}

            <div className="grid sm:grid-cols-3 gap-2 mt-5">
              <button onClick={()=>setPage('downloads')} className="px-5 py-3 rounded-2xl bg-white shadow-sm font-extrabold text-left">⬇️ My Downloads <span className="float-right">›</span></button>
              <button onClick={()=>setPage('settings')} className="px-5 py-3 rounded-2xl bg-white shadow-sm font-extrabold text-left">⚙️ Settings &amp; Support <span className="float-right">›</span></button>
              <button onClick={loadAccountData} className="px-5 py-3 rounded-2xl bg-violet-100 font-extrabold">↻ Refresh</button>
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              <button onClick={async () => { await supabase?.auth.signOut(); setUser(null); setProfile(null); setPage('home'); setMsg('Logged out. See you soon!'); }} className="px-5 py-2.5 rounded-full bg-pink-100 text-pink-700 font-extrabold">Logout</button>
            </div>
          </section>
        ))}

        {page === 'downloads' && (
          <section className="py-6 w-full max-w-none md:max-w-3xl mx-auto">
            <div className="flex items-center gap-3"><button onClick={()=>setPage('home')} className="w-10 h-10 rounded-full bg-white shadow-sm font-black">←</button><h2 className="text-2xl sm:text-3xl font-black">My Downloads</h2></div>
            <div className="grid grid-cols-2 gap-1 bg-violet-100 p-1 rounded-full mt-5"><span className="py-2.5 rounded-full bg-violet-700 text-white text-center font-extrabold text-sm">Downloaded / Purchased</span><span className="py-2.5 rounded-full text-center font-extrabold text-sm text-violet-800">Saved / Bookmarks ({savedResources.length})</span></div>
            <input value={downloadQuery} onChange={e=>setDownloadQuery(e.target.value)} placeholder="🔍 Search in downloads…" className="w-full border border-violet-100 rounded-full px-5 py-3.5 bg-white mt-4 shadow-sm" />
            {!user ? <div className="bg-white rounded-3xl p-6 mt-4 text-center shadow-sm"><p className="font-bold">Log in to see purchased notes &amp; projects.</p><button onClick={()=>setPage('login')} className="mt-4 bg-violet-700 text-white px-7 py-3 rounded-full font-black">Login</button></div> : <>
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
              <button aria-label="Back" onClick={() => setPage(user ? 'account' : 'home')} className="w-10 h-10 shrink-0 rounded-full bg-white shadow-sm font-black">←</button>
              <h2 className="flex-1 text-center text-2xl sm:text-3xl font-black">{L.settings}</h2>
              <span className="w-10 shrink-0" />
            </div>
            <div className="bg-white rounded-[2rem] shadow-soft mt-5 overflow-hidden divide-y divide-violet-50 w-full max-w-none">
              <button onClick={() => setPage(user ? 'account' : 'login')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl">👤</span><span className="flex-1 min-w-0"><b className="block">{L.account}</b><span className="text-sm text-slate-500">{L.accountSub}</span></span><span className="font-black text-slate-400">›</span></button>
              <button onClick={() => user ? setShowPasswordForm(v => !v) : setPage('login')} className="w-full flex items-center gap-4 p-5 text-left min-w-0"><span className="text-xl">🔒</span><span className="flex-1 min-w-0"><b className="block">{L.password}</b><span className="text-sm text-slate-500">{L.passwordSub}</span></span><span className="font-black text-slate-400">›</span></button>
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
              {user && <button onClick={async () => { await supabase?.auth.signOut(); setUser(null); setProfile(null); setPage('home'); setMsg('Logged out. See you soon!'); }} className="w-full flex items-center gap-4 p-5 text-left text-red-600 min-w-0"><span className="text-xl">↩️</span><b>{L.logout}</b></button>}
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
          <section className="py-10 w-full max-w-none">
            <h2 className="text-3xl font-extrabold">Admin Dashboard</h2>
            {isAdmin ? (<>
              <div className="flex flex-wrap items-center gap-3 mt-4">
                <h3 className="text-xl font-extrabold">💸 Manual UPI Payments</h3>
                <span className="px-3 py-1 rounded-full bg-amber-100 font-bold text-sm">{adminPayments.filter(p => p.status === 'pending').length} pending</span>
                <button onClick={loadAdminPayments} className="ml-auto px-4 py-2 rounded-full bg-violet-100 font-bold">↻ Refresh</button>
              </div>
              <p className="text-sm text-slate-600 mt-1">Verify the UTR + amount in your PhonePe/UPI app first, then Approve to unlock the student library. Reject fake/wrong payments.</p>
              <div className="mt-4 space-y-3">
                {adminPayments.map(p => (
                  <div key={p.id} className="bg-white rounded-3xl p-5 shadow-soft">
                    <div className="flex flex-wrap gap-2 items-baseline">
                      <b className="text-xl">{inr(p.amount)}</b>
                      <span className={`px-3 py-1 rounded-full text-xs font-extrabold ${p.status === 'pending' ? 'bg-amber-100' : p.status === 'approved' ? 'bg-emerald-100' : 'bg-pink-100'}`}>{p.status.toUpperCase()}</span>
                      <span className="text-xs text-slate-500 ml-auto">{new Date(p.created_at).toLocaleString('en-IN')}</span>
                    </div>
                    <div className="text-sm mt-2 space-y-1 max-w-full min-w-0 break-words [overflow-wrap:anywhere]">
                      <div><b>Student:</b> {p.orders?.email || p.user_id}</div>
                      <div><b>Items:</b> {(p.orders?.order_items || []).map(i => [...products, ...bundles].find(x => x.id === i.item_id)?.title || i.item_id).join(', ') || '—'}</div>
                      <div><b>UTR:</b> <span className="font-mono font-bold">{p.utr}</span></div>
                      {(p.payer_name || p.payer_phone) && <div><b>Payer:</b> {p.payer_name} {p.payer_phone}</div>}
                    </div>
                    <div className="flex flex-wrap gap-2 mt-3">
                      {p.screenshot_path && <button onClick={() => viewProof(p)} className="px-4 py-2 rounded-full bg-violet-100 font-bold">🖼️ View Screenshot</button>}
                      {p.status === 'pending' && <>
                        <button disabled={reviewing === p.id} onClick={() => reviewPayment(p, true)} className="px-5 py-2 rounded-full bg-emerald-600 text-white font-extrabold disabled:opacity-40">✅ Approve &amp; Unlock</button>
                        <button disabled={reviewing === p.id} onClick={() => reviewPayment(p, false)} className="px-5 py-2 rounded-full bg-pink-600 text-white font-extrabold disabled:opacity-40">❌ Reject</button>
                      </>}
                    </div>
                  </div>
                ))}
                {!adminPayments.length && <p className="bg-white rounded-3xl p-6 shadow-soft text-slate-500">No manual payments yet. New UPI submissions will appear here for approval.</p>}
              </div>
              <div className="grid md:grid-cols-3 gap-4 mt-8">
                {[['📦 Products', 'Add/edit products, prices, covers and private files (Supabase Table Editor + Storage).'],
                  ['🔄 Drive Sync', 'Run the drive-sync Edge Function / npm run drive:sync to import new PYQ, Notes and Micro Project files without duplicates.'],
                  ['💳 Payments', 'Manual UPI QR is active. Razorpay code is dormant until KYC/keys are ready.']]
                  .map(([t, d]) => <div key={t} className="bg-white rounded-3xl p-5 shadow-soft"><div className="font-extrabold text-lg">{t}</div><p className="text-slate-600 mt-1">{d}</p></div>)}
              </div>
            </>) : <p className="mt-4 bg-white rounded-3xl p-5 shadow-soft">Access denied. This area is for the admin only.</p>}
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
        {[['home','🏠','Home',()=>setPage('home')],['pyq','📝','PYQs',()=>goLibrary('pyq')],['notes','📚','Notes',()=>goLibrary('notes')],['micro','💻','Projects',()=>goLibrary('micro')],['account','👤','Profile',()=>setPage(user?'account':'login')]].map(([key,icon,label,action])=>{const active=(key==='home'&&page==='home')||(page==='library'&&section===key)||(key==='account'&&(page==='account'||page==='login'||page==='settings'||page==='downloads')); return <button key={key} onClick={action} className={`py-1.5 rounded-2xl text-[11px] font-extrabold ${active?'text-violet-700 bg-violet-100':'text-slate-500'}`}><span className="block text-xl leading-6">{icon}</span>{label}</button>;})}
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
