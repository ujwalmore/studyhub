import { useEffect, useMemo, useState } from 'react';
import { supabase, isConfigured, ADMIN_EMAIL } from './lib/supabase.js';
import { seedProducts, seedBundles, resourceSections } from './lib/seed.js';

const inr = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
const TELEGRAM = 'https://t.me/StudyHubOwner';

function Cover({ item, large }) {
  return (
    <div className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${item.gradient || 'from-pink-400 via-violet-500 to-blue-500'} ${large ? 'aspect-[16/9]' : 'aspect-[16/10]'}`}>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-white p-4 text-center">
        <div className={large ? 'text-6xl' : 'text-5xl'}>{item.emoji || '📚'}</div>
        <div className={`mt-2 font-extrabold leading-tight ${large ? 'text-2xl' : 'text-base'}`}>{item.title}</div>
        <div className="text-xs opacity-90 mt-1">{item.board ? `${item.board} · Sem ${item.semester}` : `Sem ${item.semester}`}</div>
      </div>
    </div>
  );
}

export default function App() {
  const [products, setProducts] = useState(seedProducts);
  const [bundles] = useState(seedBundles);
  const [resources, setResources] = useState([]);
  const [section, setSection] = useState('pyq');
  const [query, setQuery] = useState('');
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
  const [page, setPage] = useState('home');

  const isAdmin = user?.email?.toLowerCase() === ADMIN_EMAIL;

  useEffect(() => { localStorage.setItem('sh_cart', JSON.stringify(cart)); }, [cart]);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setUser(data.session?.user || null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setUser(s?.user || null));
    supabase.from('products').select('*').eq('published', true).then(({ data }) => {
      if (data?.length) setProducts(data.map(p => ({ ...p, emoji: p.emoji || '📚', gradient: p.gradient || 'from-pink-400 via-violet-500 to-blue-500' })));
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase) { setResources([]); return; }
    supabase.from('resources').select('*').eq('section', section).eq('published', true)
      .order('semester').order('subject').limit(200)
      .then(({ data }) => setResources(data || []));
  }, [section]);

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
    if (!supabase) { setMsg('Demo mode: add Supabase keys in .env to enable login.'); return; }
    const { error } = await supabase.auth.signInWithPassword(auth);
    setMsg(error ? error.message : 'Welcome back!');
  }
  async function signUp() {
    if (!supabase) { setMsg('Demo mode: add Supabase keys in .env to enable sign-up.'); return; }
    const { error } = await supabase.auth.signUp(auth);
    setMsg(error ? error.message : 'Account created — check your email to confirm, then log in.');
  }

  async function checkout() {
    if (!supabase) { setMsg('Demo mode: configure Supabase + Razorpay keys to take payments. Cart total ' + inr(total)); return; }
    if (!user) { setPage('login'); setMsg('Please log in first so purchases bind to your account.'); return; }
    // Server creates the Razorpay order from database prices — the client
    // total is never trusted. See supabase/functions/create-razorpay-order.
    const { data, error } = await supabase.functions.invoke('create-razorpay-order', {
      body: { itemIds: cart, coupon: coupon.trim().toUpperCase() || null },
    });
    if (error || !data?.razorpayOrderId) { setMsg('Could not start checkout. ' + (error?.message || '')); return; }
    const rzp = new window.Razorpay({
      key: import.meta.env.VITE_RAZORPAY_KEY_ID,
      amount: data.amountPaise, currency: 'INR', order_id: data.razorpayOrderId,
      name: 'StudyHub', description: 'Premium Study Materials',
      prefill: { email: user.email },
      handler: async (resp) => {
        const { data: v, error: ve } = await supabase.functions.invoke('verify-razorpay-payment', { body: resp });
        if (ve || !v?.ok) { setMsg('Payment received but verification pending — it will unlock via webhook shortly.'); return; }
        setCart([]); setMsg('Payment successful! Open My Library to view your files inside StudyHub.');
      },
      modal: { ondismiss: () => setMsg('Payment cancelled — your cart is saved.') },
    });
    rzp.open();
  }

  async function openViewer(item) {
    if (!supabase) { setViewer({ item, url: null, note: 'Demo mode preview — configure Supabase storage to stream the real file.' }); return; }
    const { data, error } = await supabase.functions.invoke('get-view-url', { body: { productId: item.id } });
    if (error || !data?.url) { setMsg('Buy this product first — paid files open view-only inside StudyHub after payment.'); return; }
    setViewer({ item, url: data.url });
  }

  return (
    <div className="min-h-screen">
      <div className="bg-gradient-to-r from-pink-500 via-violet-600 to-blue-600 text-white text-center text-sm py-2 px-3">
        🎉 Bundle &amp; save up to 30% · Extra 20% off bundles with <b>STUDY20</b>
      </div>
      <header className="sticky top-0 z-40 bg-white/85 backdrop-blur border-b">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <img src="/icon.svg" alt="StudyHub" className="w-10 h-10 rounded-xl" />
          <button onClick={() => setPage('home')} className="text-2xl font-extrabold bg-gradient-to-r from-pink-500 via-violet-600 to-blue-600 bg-clip-text text-transparent">StudyHub</button>
          <nav className="ml-auto hidden md:flex gap-4 font-semibold text-sm">
            <button onClick={() => setPage('home')}>Home</button>
            <button onClick={() => setPage('browse')}>Browse</button>
            <button onClick={() => setPage('library')}>PYQ · Notes · Projects</button>
            {isAdmin && <button onClick={() => setPage('admin')}>Admin</button>}
          </nav>
          <button onClick={() => setPage('cart')} className="ml-auto md:ml-4 bg-violet-600 text-white px-4 py-2 rounded-full font-bold">🛒 {cart.length}</button>
          <button onClick={() => setPage(user ? 'account' : 'login')} className="border border-violet-300 px-4 py-2 rounded-full font-bold">{user ? 'Account' : 'Login'}</button>
        </div>
      </header>

      {msg && <div className="max-w-6xl mx-auto px-4 mt-4"><div className="bg-violet-50 border border-violet-200 rounded-2xl px-4 py-3 font-semibold">{msg}<button className="float-right" onClick={() => setMsg('')}>✕</button></div></div>}
      {!isConfigured && <div className="max-w-6xl mx-auto px-4 mt-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-2">Demo mode — seed catalog shown. Add Supabase keys (see README) for live data, login and payments.</div>}

      <main className="max-w-6xl mx-auto px-4 pb-24">
        {page === 'home' && (<>
          <section className="text-center py-12">
            <h1 className="text-4xl md:text-6xl font-extrabold">Ace Your Exams with <span className="bg-gradient-to-r from-pink-500 via-violet-600 to-blue-600 bg-clip-text text-transparent">Premium Study Materials</span></h1>
            <p className="mt-4 text-lg text-slate-600">Notes, IMP Questions &amp; Projects for MSBTE Diploma and DBATU BTech. Curated by toppers, trusted by thousands.</p>
            <div className="mt-6 flex justify-center gap-6 font-bold"><span>12,480+ students</span><span>5,827 free files</span><span>4.9★ rating</span></div>
            <button onClick={() => setPage('browse')} className="mt-8 bg-gradient-to-r from-pink-500 to-violet-600 text-white px-8 py-3 rounded-full font-extrabold shadow-soft">Browse Materials →</button>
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
                <div className="text-violet-600 font-bold">{s.count.toLocaleString('en-IN')} free files</div>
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
          <h2 className="text-3xl font-extrabold py-8">Free Library</h2>
          <div className="flex gap-2 flex-wrap">
            {resourceSections.map(s => (
              <button key={s.key} onClick={() => setSection(s.key)} className={`px-5 py-2.5 rounded-full font-bold ${section === s.key ? 'bg-violet-600 text-white' : 'bg-white border'}`}>{s.emoji} {s.title} ({s.count.toLocaleString('en-IN')})</button>
            ))}
          </div>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search e.g. Summer 2024, DSA, Sem 3…" className="w-full border rounded-full px-5 py-3 bg-white mt-4" />
          <div className="mt-4 space-y-2">
            {resources.filter(r => `${r.title} ${r.subject} ${r.session} ${r.academic_year}`.toLowerCase().includes(query.toLowerCase())).map(r => (
              <div key={r.id} className="bg-white rounded-2xl p-4 shadow-sm flex flex-wrap gap-3 items-center">
                <div className="flex-1 min-w-[220px]"><div className="font-bold">{r.title}</div>
                  <div className="text-sm text-slate-500">{r.department} → {r.board} → {r.academic_year || ''} → Sem {r.semester} → {r.subject} {r.session ? `· ${r.session}` : ''}</div></div>
                <a className="px-4 py-2 rounded-full bg-violet-100 font-bold" href={`https://drive.google.com/file/d/${r.drive_file_id}/view`} target="_blank" rel="noreferrer">Preview</a>
                <a className="px-4 py-2 rounded-full bg-violet-600 text-white font-bold" href={`https://drive.google.com/uc?export=download&id=${r.drive_file_id}`}>Download</a>
              </div>
            ))}
            {!resources.length && <div className="bg-white rounded-3xl p-8 text-center text-slate-500">Resources load from Supabase after the Drive sync runs (Admin → Drive Sync, or <code>npm run drive:sync</code>). 5,827 files are ready to import from your four Drive folders.</div>}
          </div>
        </>)}

        {page === 'cart' && (
          <section className="py-8 max-w-2xl mx-auto">
            <h2 className="text-3xl font-extrabold mb-4">Your Cart</h2>
            {cartItems.map(p => (
              <div key={p.id} className="bg-white rounded-2xl p-4 mb-2 flex items-center gap-3 shadow-sm">
                <span className="text-2xl">{p.emoji}</span><span className="flex-1 font-bold">{p.title}</span><b>{inr(p.price)}</b>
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
              <button onClick={checkout} disabled={!cartItems.length} className="w-full mt-3 bg-gradient-to-r from-pink-500 to-violet-600 text-white py-3 rounded-full font-extrabold disabled:opacity-40">Pay Securely with Razorpay</button>
              <p className="text-xs text-slate-500 text-center">UPI · Cards · Netbanking. Paid files open view-only inside StudyHub.</p>
            </div>
          </section>
        )}

        {page === 'login' && (
          <form onSubmit={signIn} className="py-10 max-w-md mx-auto bg-white rounded-3xl p-6 shadow-soft mt-8">
            <h2 className="text-2xl font-extrabold mb-4">Student Login</h2>
            <input required type="email" placeholder="Email" value={auth.email} onChange={e => setAuth({ ...auth, email: e.target.value })} className="w-full border rounded-full px-4 py-3 mb-3" />
            <input required type="password" placeholder="Password" value={auth.password} onChange={e => setAuth({ ...auth, password: e.target.value })} className="w-full border rounded-full px-4 py-3 mb-4" />
            <button className="w-full bg-violet-600 text-white py-3 rounded-full font-extrabold">Login</button>
            <button type="button" onClick={signUp} className="w-full mt-2 border border-violet-300 py-3 rounded-full font-bold">Create Account</button>
          </form>
        )}

        {page === 'account' && (
          <section className="py-10 max-w-2xl mx-auto">
            <h2 className="text-3xl font-extrabold">My Library</h2>
            <p className="text-slate-600 mt-1">{user?.email} {isAdmin && '· Admin'}</p>
            <p className="mt-4 bg-white rounded-3xl p-5 shadow-soft">Purchased files appear here after verified Razorpay payment and open <b>view-only inside StudyHub</b> with your email watermarked. (Library rows load from the <code>purchases</code> table — see README.)</p>
            <button onClick={async () => { await supabase?.auth.signOut(); setUser(null); setPage('home'); }} className="mt-4 px-5 py-2.5 rounded-full bg-pink-100 font-bold">Logout</button>
          </section>
        )}

        {page === 'admin' && (
          <section className="py-10">
            <h2 className="text-3xl font-extrabold">Admin Dashboard</h2>
            {isAdmin ? (
              <div className="grid md:grid-cols-3 gap-4 mt-5">
                {[['📦 Products', 'Add/edit products, prices, covers and private files (Supabase Table Editor + Storage, or extend this panel).'],
                  ['🔄 Drive Sync', 'Run the drive-sync Edge Function / npm run drive:sync to import new PYQ, Notes and Micro Project files without duplicates.'],
                  ['💳 Payments', 'Razorpay keys live in Supabase Edge Function secrets — never in the frontend or chat.']]
                  .map(([t, d]) => <div key={t} className="bg-white rounded-3xl p-5 shadow-soft"><div className="font-extrabold text-lg">{t}</div><p className="text-slate-600 mt-1">{d}</p></div>)}
              </div>
            ) : <p className="mt-4 bg-white rounded-3xl p-5 shadow-soft">Access denied. Only the owner admin account ({ADMIN_EMAIL}) can open the admin panel.</p>}
          </section>
        )}
      </main>

      <footer className="border-t bg-white/80">
        <div className="max-w-6xl mx-auto px-4 py-6 flex flex-wrap gap-3 items-center text-sm">
          <img src="/icon.svg" alt="" className="w-7 h-7 rounded-lg" /><b>StudyHub</b>
          <span className="text-slate-500">Premium notes, IMP questions &amp; projects for MSBTE &amp; DBATU.</span>
          <span className="ml-auto flex gap-4 font-semibold">
            <a href="mailto:studyhubowner@gmail.com">studyhubowner@gmail.com</a>
            <a href={TELEGRAM} target="_blank" rel="noreferrer">✈️ Telegram @StudyHubOwner</a>
          </span>
        </div>
        <div className="text-center text-xs text-slate-400 pb-5">© {new Date().getFullYear()} StudyHub · Privacy · Terms · Refund</div>
      </footer>

      <a href={TELEGRAM} target="_blank" rel="noreferrer" aria-label="Telegram support" className="fixed bottom-5 right-5 w-14 h-14 rounded-full bg-sky-500 text-white text-2xl flex items-center justify-center shadow-soft z-50">✈️</a>

      {viewer && (
        <div className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-3" onContextMenu={e => e.preventDefault()}>
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[92vh] overflow-auto viewer-print-block">
            <div className="flex items-center gap-3 p-4 border-b sticky top-0 bg-white">
              <b className="flex-1">{viewer.item.title}</b>
              <span className="text-xs font-bold text-violet-600">👀 View-only inside StudyHub</span>
              <button onClick={() => setViewer(null)} className="px-4 py-1.5 rounded-full bg-pink-100 font-bold">✕ Close</button>
            </div>
            <div className="relative no-select">
              {viewer.url
                ? <iframe title="viewer" src={viewer.url} className="w-full h-[70vh]" />
                : <div className="p-6"><Cover item={viewer.item} large /><p className="mt-4 text-slate-600">{viewer.note}</p></div>}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center rotate-[-24deg] text-violet-600/25 font-extrabold text-xl text-center px-6">
                {user?.email || 'studyhubowner@gmail.com'} · StudyHub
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
    <div className="bg-white rounded-3xl p-3 shadow-soft flex flex-col">
      <Cover item={p} />
      <div className="font-extrabold mt-3 leading-tight">{p.title}</div>
      <div className="text-xs text-slate-500">{p.board} · {p.department} · Sem {p.semester} · {p.type}</div>
      <div className="text-sm mt-1">⭐ {p.rating || 4.9} · {(p.sales || 0).toLocaleString('en-IN')} students</div>
      <div className="mt-2 flex items-baseline gap-2"><span className="text-xl font-extrabold">{inr(p.price)}</span>{p.original_price && <s className="text-slate-400 text-sm">{inr(p.original_price)}</s>}</div>
      <div className="mt-auto pt-3 grid grid-cols-2 gap-2">
        <button onClick={() => onView(p)} className="py-2 rounded-full bg-violet-100 font-bold text-sm">👀 View</button>
        <button onClick={() => onAdd(p.id)} className="py-2 rounded-full bg-violet-600 text-white font-bold text-sm">Add to Cart</button>
      </div>
    </div>
  );
}
