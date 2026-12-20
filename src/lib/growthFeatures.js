// Smart Search, Referral Rewards, Important Questions Predictor,
// Daily Streak Rewards and Share / Invite helpers.
// Pure/local logic lives here so App.jsx stays focused on UI + Supabase.
// Everything has a local fallback: migration 0013 only adds cross-device
// streak/referral tracking, the UI works without it.

export const POPULAR_SEARCHES = [
  'DSA Sem 3', 'Java Programming', 'DBMS', 'Operating System',
  'Computer Networks', 'Python', 'Engineering Mathematics',
  'Summer 2024 PYQ', 'Winter 2024 PYQ', 'Micro Projects',
  'Web Development', 'Digital Logic Design',
];

const cleanTerm = (v) => String(v || '').replace(/\s+/g, ' ').trim();

export function readRecentSearches() {
  try {
    const rows = JSON.parse(localStorage.getItem('sh_recent_searches') || '[]');
    return Array.isArray(rows) ? rows.map(cleanTerm).filter(Boolean).slice(0, 8) : [];
  } catch { return []; }
}

export function rememberSearch(term, current = readRecentSearches()) {
  const value = cleanTerm(term);
  if (value.length < 2) return current;
  const next = [value, ...current.filter(x => x.toLowerCase() !== value.toLowerCase())].slice(0, 8);
  try { localStorage.setItem('sh_recent_searches', JSON.stringify(next)); } catch {}
  return next;
}

export function clearRecentSearches() {
  try { localStorage.removeItem('sh_recent_searches'); } catch {}
  return [];
}

// ---------- Referral rewards ----------
export const REFERRAL_POINTS_PER_FRIEND = 50;
export const REFERRAL_MILESTONES = [
  { friends: 1, points: 50, icon: '🌱', title: 'First Friend', reward: '50 reward points' },
  { friends: 3, points: 150, icon: '🎁', title: 'Study Circle', reward: '150 points + reward coupon request' },
  { friends: 5, points: 250, icon: '🚀', title: 'Campus Star', reward: '250 points + bigger reward coupon request' },
  { friends: 10, points: 500, icon: '👑', title: 'StudyHub Champion', reward: '500 points + champion reward coupon request' },
];

export function referralProgress(count = 0) {
  const friends = Math.max(0, Number(count) || 0);
  const points = friends * REFERRAL_POINTS_PER_FRIEND;
  const unlocked = REFERRAL_MILESTONES.filter(m => friends >= m.friends);
  const next = REFERRAL_MILESTONES.find(m => friends < m.friends) || null;
  const previousTarget = unlocked.length ? unlocked[unlocked.length - 1].friends : 0;
  const percent = next
    ? Math.min(100, Math.round(((friends - previousTarget) / (next.friends - previousTarget)) * 100))
    : 100;
  return { friends, points, unlocked, next, percent };
}

// ---------- Daily streak rewards ----------
export const STREAK_MILESTONES = [
  { days: 3, points: 30, icon: '🔥', title: '3-Day Fire', reward: '30 bonus points' },
  { days: 7, points: 100, icon: '⭐', title: '7-Day Star', reward: '100 bonus points' },
  { days: 14, points: 250, icon: '💎', title: '14-Day Diamond', reward: '250 bonus points' },
  { days: 30, points: 600, icon: '👑', title: '30-Day Champion', reward: '600 bonus points + champion badge' },
];

// Local calendar date (student's device timezone), YYYY-MM-DD.
export function localDateKey(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function readLoginDays(userId) {
  if (!userId) return [];
  try {
    const rows = JSON.parse(localStorage.getItem(`sh_login_days_${userId}`) || '[]');
    return Array.isArray(rows) ? rows.filter(Boolean) : [];
  } catch { return []; }
}

export function recordLoginDay(userId) {
  const days = readLoginDays(userId);
  const today = localDateKey();
  if (!userId || days.includes(today)) return days;
  const next = [...days, today].sort().slice(-400);
  try { localStorage.setItem(`sh_login_days_${userId}`, JSON.stringify(next)); } catch {}
  return next;
}

export function streakStats(dayKeys = []) {
  const days = new Set((dayKeys || []).map(x => String(x || '').slice(0, 10)).filter(Boolean));
  const cursor = new Date();
  // Not active yet today does not break yesterday's streak.
  if (!days.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let current = 0;
  while (days.has(localDateKey(cursor))) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  let longest = 0;
  let run = 0;
  let previous = null;
  [...days].sort().forEach(key => {
    const date = new Date(`${key}T12:00:00`);
    run = previous && Math.round((date - previous) / 86400000) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = date;
  });
  const bonusPoints = STREAK_MILESTONES
    .filter(m => longest >= m.days)
    .reduce((sum, m) => sum + m.points, 0);
  const next = STREAK_MILESTONES.find(m => current < m.days) || null;
  const previousTarget = [...STREAK_MILESTONES].reverse().find(m => current >= m.days)?.days || 0;
  const percent = next
    ? Math.min(100, Math.round(((current - previousTarget) / (next.days - previousTarget)) * 100))
    : 100;
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - i));
    const key = localDateKey(date);
    return {
      key,
      label: date.toLocaleDateString('en-IN', { weekday: 'narrow' }),
      day: date.getDate(),
      active: days.has(key),
      today: key === localDateKey(),
    };
  });
  return {
    current, longest, totalDays: days.size, bonusPoints, next, percent, week,
    activeToday: days.has(localDateKey()),
    unlocked: STREAK_MILESTONES.filter(m => longest >= m.days),
  };
}

// ---------- Share / Invite ----------
export function inviteLink(origin, referralCode) {
  const base = String(origin || '').replace(/\/$/, '');
  return referralCode ? `${base}/?ref=${encodeURIComponent(referralCode)}` : base;
}

export function inviteMessage(origin, referralCode) {
  const link = inviteLink(origin, referralCode);
  return [
    '🎓 Join me on StudyHub — notes, PYQs, micro projects, daily quiz and student doubts for MSBTE & DBATU students.',
    referralCode ? `Use my referral code ${referralCode} while signing up so we both earn reward points.` : '',
    link,
  ].filter(Boolean).join('\n');
}

export const whatsappShareUrl = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
export const telegramShareUrl = (url, text) =>
  `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;

// ---------- Important Questions Predictor ----------
// Topic banks keyed by subject keywords. Each topic lists words that may
// appear in PYQ titles/subjects, so real frequency can be counted when
// resource metadata is available; otherwise a clearly-labelled sample
// pattern is used.
const TOPIC_BANKS = [
  {
    match: /data structure|dsa|algorithm/i,
    topics: [
      ['Trees & Binary Search Trees', ['tree', 'bst', 'binary search tree', 'avl']],
      ['Sorting & Searching Algorithms', ['sort', 'search', 'quick', 'merge', 'binary search']],
      ['Linked Lists', ['linked list', 'singly', 'doubly']],
      ['Stack & Queue Applications', ['stack', 'queue', 'infix', 'postfix']],
      ['Hashing & Collision Handling', ['hash', 'collision']],
      ['Graphs: BFS, DFS & Shortest Path', ['graph', 'bfs', 'dfs', 'dijkstra']],
      ['Arrays, Strings & Complexity', ['array', 'string', 'complexity', 'big o']],
      ['Recursion & Divide and Conquer', ['recursion', 'divide']],
    ],
  },
  {
    match: /java|oop|object oriented/i,
    topics: [
      ['OOP Concepts: Inheritance & Polymorphism', ['inheritance', 'polymorphism', 'oop']],
      ['Exception Handling', ['exception', 'try', 'catch']],
      ['Collections Framework', ['collection', 'arraylist', 'hashmap']],
      ['Multithreading', ['thread', 'multithreading']],
      ['Interfaces & Abstract Classes', ['interface', 'abstract']],
      ['File Handling & JDBC', ['file', 'jdbc', 'stream']],
      ['Classes, Objects & Constructors', ['class', 'object', 'constructor']],
      ['Packages & Access Modifiers', ['package', 'modifier']],
    ],
  },
  {
    match: /database|dbms|sql/i,
    topics: [
      ['SQL Queries & Joins', ['sql', 'query', 'join']],
      ['Normalisation (1NF–BCNF)', ['normal', '1nf', '2nf', '3nf', 'bcnf']],
      ['ER Model & Relational Model', ['er model', 'entity', 'relational']],
      ['Transactions, ACID & Concurrency', ['transaction', 'acid', 'concurrency', 'lock']],
      ['Keys & Functional Dependency', ['key', 'functional dependency']],
      ['Indexing & B+ Trees', ['index', 'b+ tree', 'b tree']],
      ['Relational Algebra & Calculus', ['algebra', 'calculus']],
      ['Recovery & Deadlock', ['recovery', 'deadlock', 'log']],
    ],
  },
  {
    match: /operating system/i,
    topics: [
      ['CPU Scheduling Algorithms', ['scheduling', 'fcfs', 'round robin', 'sjf']],
      ['Deadlock & Banker’s Algorithm', ['deadlock', 'banker']],
      ['Memory Management & Paging', ['paging', 'memory', 'virtual']],
      ['Process & Threads', ['process', 'thread', 'pcb']],
      ['Synchronisation & Semaphores', ['semaphore', 'synchron', 'mutex']],
      ['File Systems & Allocation', ['file system', 'allocation']],
      ['Disk Scheduling', ['disk', 'scan', 'c-scan']],
      ['Page Replacement Algorithms', ['page replacement', 'fifo', 'lru']],
    ],
  },
  {
    match: /network/i,
    topics: [
      ['OSI & TCP/IP Models', ['osi', 'tcp/ip', 'tcp ip', 'layer']],
      ['IP Addressing & Subnetting', ['ip address', 'subnet', 'ipv4', 'ipv6']],
      ['TCP vs UDP & Congestion Control', ['tcp', 'udp', 'congestion']],
      ['Routing Algorithms', ['routing', 'distance vector', 'link state']],
      ['Data Link Layer & Error Detection', ['data link', 'crc', 'checksum', 'framing']],
      ['DNS, HTTP, FTP & Email Protocols', ['dns', 'http', 'ftp', 'smtp']],
      ['Network Security Basics', ['security', 'encryption', 'firewall']],
      ['Switching & Multiplexing', ['switching', 'multiplex']],
    ],
  },
  {
    match: /python/i,
    topics: [
      ['Functions, Lambda & Modules', ['function', 'lambda', 'module']],
      ['Lists, Tuples, Sets & Dictionaries', ['list', 'tuple', 'dictionary', 'set']],
      ['OOP in Python', ['class', 'object', 'inheritance']],
      ['File Handling & Exceptions', ['file', 'exception']],
      ['Strings & Regular Expressions', ['string', 'regex', 'regular expression']],
      ['NumPy / Pandas Basics', ['numpy', 'pandas']],
      ['Control Flow & Loops', ['loop', 'condition', 'if else']],
      ['Data Types & Operators', ['data type', 'operator', 'variable']],
    ],
  },
  {
    match: /math/i,
    topics: [
      ['Differential Equations', ['differential equation']],
      ['Laplace Transform', ['laplace']],
      ['Matrices & Determinants', ['matrix', 'matrices', 'determinant']],
      ['Probability & Statistics', ['probability', 'statistics', 'distribution']],
      ['Numerical Methods', ['numerical', 'newton', 'interpolation']],
      ['Fourier Series / Transform', ['fourier']],
      ['Vector Calculus', ['vector', 'gradient', 'divergence']],
      ['Complex Numbers & Functions', ['complex']],
    ],
  },
  {
    match: /web|html|javascript|internet/i,
    topics: [
      ['HTML5 Forms & Semantic Tags', ['html', 'form', 'semantic']],
      ['CSS Layout: Flexbox & Grid', ['css', 'flexbox', 'grid']],
      ['JavaScript DOM & Events', ['javascript', 'dom', 'event']],
      ['Responsive Design & Bootstrap', ['responsive', 'bootstrap']],
      ['Client–Server & HTTP Basics', ['http', 'client', 'server']],
      ['Forms Validation', ['validation']],
      ['AJAX / Fetch & JSON', ['ajax', 'json', 'fetch']],
      ['Web Security Basics', ['security', 'xss', 'csrf']],
    ],
  },
  {
    match: /digital|logic|microprocessor|embedded/i,
    topics: [
      ['Boolean Algebra & K-Maps', ['boolean', 'k-map', 'karnaugh']],
      ['Combinational Circuits', ['multiplexer', 'decoder', 'encoder', 'adder']],
      ['Flip-Flops & Counters', ['flip', 'counter', 'register']],
      ['Number Systems & Codes', ['number system', 'binary', 'bcd']],
      ['Logic Gates & Simplification', ['logic gate', 'simplification']],
      ['Sequential Circuits & FSM', ['sequential', 'fsm', 'state machine']],
      ['ADC, DAC & Memory', ['adc', 'dac', 'memory']],
      ['Microprocessor Architecture', ['microprocessor', '8085', '8086', 'architecture']],
    ],
  },
  {
    match: /electric|electronic|circuit|power|signal|communication|control/i,
    topics: [
      ['Network Theorems & Circuit Analysis', ['theorem', 'kirchhoff', 'thevenin', 'norton']],
      ['AC Circuits, Resonance & Power Factor', ['resonance', 'power factor', 'ac circuit']],
      ['Transformers & Electrical Machines', ['transformer', 'motor', 'generator', 'machine']],
      ['Semiconductor Devices & Amplifiers', ['diode', 'transistor', 'amplifier', 'semiconductor']],
      ['Signals, Fourier & Laplace', ['signal', 'fourier', 'laplace']],
      ['Control System Stability', ['stability', 'feedback', 'transfer function']],
      ['Modulation & Communication Systems', ['modulation', 'communication', 'am ', 'fm ']],
      ['Measurements & Instruments', ['measurement', 'instrument', 'meter']],
    ],
  },
  {
    match: /mechanical|thermodynamic|fluid|machine design|manufacturing|automobile/i,
    topics: [
      ['Thermodynamic Laws & Cycles', ['thermodynamic', 'cycle', 'entropy', 'enthalpy']],
      ['Fluid Mechanics & Bernoulli', ['fluid', 'bernoulli', 'viscosity']],
      ['Strength of Materials', ['stress', 'strain', 'bending', 'torsion']],
      ['Machine Elements & Design', ['bearing', 'gear', 'shaft', 'design']],
      ['Manufacturing Processes', ['manufacturing', 'casting', 'welding', 'machining']],
      ['Heat Transfer', ['heat transfer', 'conduction', 'convection']],
      ['IC Engines & Refrigeration', ['engine', 'refrigeration', 'air conditioning']],
      ['Dynamics of Machines', ['dynamics', 'vibration', 'flywheel']],
    ],
  },
  {
    match: /civil|structural|survey|concrete|geotechnical|transportation/i,
    topics: [
      ['Structural Analysis & Bending Moment', ['structural', 'bending moment', 'shear force']],
      ['Concrete Technology & RCC', ['concrete', 'rcc', 'reinforced']],
      ['Surveying & Levelling', ['survey', 'levelling', 'theodolite']],
      ['Geotechnical Engineering & Soil', ['soil', 'geotechnical', 'foundation']],
      ['Fluid Mechanics & Hydraulics', ['hydraulic', 'fluid', 'open channel']],
      ['Transportation Engineering', ['transportation', 'highway', 'pavement']],
      ['Environmental Engineering', ['environment', 'water supply', 'sewage']],
      ['Building Materials & Construction', ['building material', 'construction']],
    ],
  },
  {
    match: /chemical|process|reaction/i,
    topics: [
      ['Mass & Energy Balance', ['mass balance', 'energy balance']],
      ['Fluid Flow & Pumps', ['fluid', 'pump', 'flow']],
      ['Heat Transfer & Heat Exchangers', ['heat transfer', 'heat exchanger']],
      ['Mass Transfer & Distillation', ['mass transfer', 'distillation', 'absorption']],
      ['Chemical Reaction Engineering', ['reaction', 'reactor', 'kinetics']],
      ['Thermodynamics of Solutions', ['thermodynamic', 'solution', 'phase']],
      ['Process Control', ['process control', 'controller']],
      ['Mechanical Operations', ['filtration', 'size reduction', 'mixing']],
    ],
  },
];

const GENERIC_TOPICS = [
  ['Unit 1 Core Concepts & Definitions', ['unit 1', 'introduction', 'definition']],
  ['Unit 2 Important Diagrams & Working', ['unit 2', 'diagram', 'working']],
  ['Unit 3 Numericals & Problem Solving', ['unit 3', 'numerical', 'problem']],
  ['Unit 4 Comparisons & Applications', ['unit 4', 'difference', 'application']],
  ['Unit 5 Case Studies & Examples', ['unit 5', 'case study', 'example']],
  ['Unit 6 Advanced Topics', ['unit 6', 'advanced']],
  ['Repeated Short Notes', ['short note', 'explain']],
  ['Previous Year Numerical Questions', ['numerical', 'calculate', 'derive']],
];

const QUESTION_TEMPLATES = [
  (topic) => `Explain ${topic} with a neat diagram and suitable examples.`,
  (topic) => `Write short notes on ${topic}.`,
  (topic) => `Compare the key concepts in ${topic} and state their applications.`,
  (topic) => `Solve a typical exam problem based on ${topic}, showing all steps.`,
  (topic) => `Discuss ${topic} in detail. Why is it important in this subject?`,
];

function hashText(value) {
  let hash = 0;
  const text = String(value || '');
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

export function topicsForSubject(subject) {
  const bank = TOPIC_BANKS.find(item => item.match.test(String(subject || '')));
  return bank ? bank.topics : GENERIC_TOPICS;
}

/**
 * Build predictions from PYQ resource metadata when available.
 * resources: [{title, subject, academic_year, session, semester, board}]
 * Returns topics sorted by confidence with an honest source label.
 */
export function predictImportantQuestions({ subject, semester, board, resources = [] }) {
  const topics = topicsForSubject(subject);
  const subjectWords = String(subject || '').toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ').split(/\s+/)
    .filter(word => word.length > 3 && !['engineering', 'introduction', 'fundamentals', 'principles'].includes(word));
  const relevant = (resources || []).filter(row => {
    const hay = `${row.title || ''} ${row.subject || ''}`.toLowerCase();
    return !subjectWords.length || subjectWords.some(word => hay.includes(word));
  });
  const paperCount = relevant.length;
  const years = [...new Set(relevant.map(r => String(r.academic_year || '').match(/20\d{2}/)?.[0]).filter(Boolean))].sort().reverse();
  const useFrequency = paperCount >= 5;
  const seed = hashText(`${subject}|${semester}|${board}`);

  const scored = topics.map(([topic, keywords], index) => {
    const hits = relevant.filter(row => {
      const hay = `${row.title || ''} ${row.subject || ''} ${row.unit || ''}`.toLowerCase();
      return keywords.some(keyword => hay.includes(keyword));
    });
    const hitYears = [...new Set(hits.map(r => String(r.academic_year || '').match(/20\d{2}/)?.[0]).filter(Boolean))];
    let confidence;
    if (useFrequency) {
      const frequency = hits.length / Math.max(paperCount, 1);
      confidence = Math.round(Math.min(96, Math.max(38,
        42 + frequency * 90 + hitYears.length * 4 + ((seed >> (index % 12)) % 7))));
    } else {
      // Sample pattern: stable per subject/semester/board, clearly labelled.
      confidence = 58 + ((seed >> (index % 16)) % 34);
      if (index < 3) confidence += 6;
      confidence = Math.min(95, confidence);
    }
    return {
      topic,
      confidence,
      appearances: useFrequency ? hits.length : null,
      years: useFrequency ? hitYears.sort().reverse() : [],
      priority: confidence >= 80 ? 'High' : confidence >= 65 ? 'Medium' : 'Revise',
      question: QUESTION_TEMPLATES[(seed + index) % QUESTION_TEMPLATES.length](topic),
    };
  }).sort((a, b) => b.confidence - a.confidence);

  return {
    subject,
    semester,
    board,
    source: useFrequency ? 'pyq-frequency' : 'sample-pattern',
    paperCount,
    years,
    topics: scored,
  };
}
