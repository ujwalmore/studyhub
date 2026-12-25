// Shared DBATU quiz helpers. Question banks are official-syllabus subjects;
// a subject is publishable only with exactly 50 validated MCQs and each
// student attempt draws 20 of them through the server-side RPCs.
export const DBATU_QUESTIONS_PER_BANK = 50;
export const DBATU_QUESTIONS_PER_ATTEMPT = 20;

// Only these 8 scopes are shown/managed, even if an older catalogue seed
// left other programmes in the database.
export const DBATU_QUIZ_PROGRAMME_SLUGS = [
  'first-year-common',
  'computer-engineering-allied',
  'information-technology',
  'electronics-and-telecommunication-engineering',
  'electrical',
  'mechanical-engineering',
  'civil-engineering',
  'artificial-intelligence-allied',
];
export const DBATU_QUIZ_PROGRAMME_SLUG_SET = new Set(DBATU_QUIZ_PROGRAMME_SLUGS);
export const isAllowedDbatuProgramme = (programme) =>
  DBATU_QUIZ_PROGRAMME_SLUG_SET.has(String(programme?.slug || '').toLowerCase());
export const sortDbatuProgrammes = (programmes) => [...programmes].sort(
  (a, b) => DBATU_QUIZ_PROGRAMME_SLUGS.indexOf(a.slug) - DBATU_QUIZ_PROGRAMME_SLUGS.indexOf(b.slug),
);

// Preserve case, symbols and non-Latin scripts: Vu/(bD) vs Vu/(bd), -1 vs 1
// and Devanagari text are genuinely different questions/options.
export const normalizeQuizText = (value) => String(value || '')
  .normalize('NFKC')
  .replace(/\s+/g, ' ')
  .trim();

export async function fetchAllRows(supabase, table, columns = '*', order = 'created_at') {
  const rows = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    let query = supabase.from(table).select(columns).range(from, from + pageSize - 1);
    if (order) query = query.order(order, { ascending: true });
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

export function subjectAvailability(mapping, bank) {
  if (!mapping) return { key: 'awaited', label: 'Official syllabus awaited', canStart: false };
  if (mapping.status === 'awaited') return { key: 'awaited', label: 'Official syllabus awaited', canStart: false };
  if (mapping.status === 'excluded') return { key: 'excluded', label: 'No theory quiz for this course', canStart: false };
  if (!bank && mapping.subject_bank_id) return { key: 'preparing', label: 'Question bank in preparation', canStart: false };
  if (!bank || bank.status === 'awaited') return { key: 'awaited', label: 'Official syllabus awaited', canStart: false };
  if (bank.status !== 'published') return { key: 'preparing', label: 'Question bank in preparation', canStart: false };
  return { key: 'published', label: '20 random MCQs · Requiz changes', canStart: true };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => String(v).trim()));
}

const headerKey = (value) => normalizeQuizText(value).toLowerCase().replace(/[^a-z0-9]+/g, '_');

function questionFromRecord(record) {
  const get = (...names) => {
    for (const name of names) {
      if (record[name] !== undefined && record[name] !== null && record[name] !== '') return record[name];
    }
    return '';
  };
  let options = get('options');
  if (!Array.isArray(options)) {
    options = [
      get('option_a', 'option_1', 'a'),
      get('option_b', 'option_2', 'b'),
      get('option_c', 'option_3', 'c'),
      get('option_d', 'option_4', 'd'),
    ];
  }
  let correct = get('correct_index', 'correct_option_index');
  if (correct === '') {
    const answer = String(get('correct_answer', 'correct_option', 'answer')).trim();
    if (/^[a-d]$/i.test(answer)) correct = answer.toUpperCase().charCodeAt(0) - 65;
    else if (/^[1-4]$/.test(answer)) correct = Number(answer) - 1;
    else correct = options.findIndex(option => normalizeQuizText(option).toLowerCase() === normalizeQuizText(answer).toLowerCase());
  }
  return {
    question: String(get('question', 'question_text')).trim(),
    options: options.map(option => String(option ?? '').trim()),
    correct_index: Number(correct),
    explanation: String(get('explanation')).trim(),
    difficulty: String(get('difficulty') || 'medium').trim().toLowerCase(),
    unit: String(get('unit', 'unit_name', 'chapter')).trim(),
    source_title: String(get('source_title')).trim(),
    source_url: String(get('source_url')).trim(),
    effective_year: String(get('effective_year')).trim(),
  };
}

export function parseQuestionImport(text, filename = '') {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('Paste or choose a JSON/CSV file first.');
  let records;
  if (/\.json$/i.test(filename) || raw.startsWith('{') || raw.startsWith('[')) {
    const parsed = JSON.parse(raw);
    records = Array.isArray(parsed) ? parsed : (parsed.questions || parsed.items || []);
    if (!Array.isArray(records)) throw new Error('JSON must be an array or an object with a questions array.');
  } else {
    const rows = parseCsv(raw);
    if (rows.length < 2) throw new Error('CSV needs a header row and question rows.');
    const headers = rows[0].map(headerKey);
    records = rows.slice(1).map(row => Object.fromEntries(headers.map((header, i) => [header, row[i] ?? ''])));
  }
  return records.map(questionFromRecord);
}

export function validateQuestionBank(questions) {
  const errors = [];
  if (!Array.isArray(questions) || questions.length !== DBATU_QUESTIONS_PER_BANK) {
    errors.push(`Exactly ${DBATU_QUESTIONS_PER_BANK} questions are required; found ${Array.isArray(questions) ? questions.length : 0}.`);
  }
  const seen = new Set();
  const difficulties = { easy: 0, medium: 0, hard: 0 };
  (questions || []).forEach((q, index) => {
    const label = `Question ${index + 1}`;
    const normalized = normalizeQuizText(q.question);
    if (String(q.question || '').trim().length < 5) errors.push(`${label}: question is too short.`);
    if (seen.has(normalized)) errors.push(`${label}: duplicate question.`);
    seen.add(normalized);
    if (!Array.isArray(q.options) || q.options.length !== 4 || q.options.some(option => !String(option || '').trim())) {
      errors.push(`${label}: exactly 4 non-empty options are required.`);
    } else if (new Set(q.options.map(normalizeQuizText)).size !== 4) {
      errors.push(`${label}: options must be different.`);
    }
    if (!Number.isInteger(Number(q.correct_index)) || Number(q.correct_index) < 0 || Number(q.correct_index) > 3) {
      errors.push(`${label}: correct answer must be A, B, C or D.`);
    }
    if (!String(q.explanation || '').trim()) errors.push(`${label}: explanation is required.`);
    if (!String(q.unit || '').trim()) errors.push(`${label}: syllabus unit is required.`);
    if (!['easy', 'medium', 'hard'].includes(q.difficulty)) errors.push(`${label}: difficulty must be easy, medium or hard.`);
    else difficulties[q.difficulty] += 1;
  });
  if (questions?.length === DBATU_QUESTIONS_PER_BANK && Object.values(difficulties).some(count => count === 0)) {
    errors.push('The 50-question bank must include easy, medium and hard questions.');
  }
  return { valid: errors.length === 0, errors, difficulties };
}

export function normalizeStartQuizResponse(data) {
  const payload = Array.isArray(data) ? data[0] : data;
  const questions = payload?.questions || payload?.quiz_questions || [];
  return {
    sessionId: payload?.session_id || payload?.id || payload?.session?.id,
    questions: questions.map(q => ({
      id: q.id || q.question_id,
      question: q.question || q.question_text,
      options: Array.isArray(q.options) ? q.options : [],
      difficulty: q.difficulty || 'medium',
      unit: q.unit || '',
      subject: q.subject || payload?.subject || '',
    })),
    raw: payload,
  };
}

export function normalizeSubmitQuizResponse(data, questions, answers) {
  const payload = Array.isArray(data) ? data[0] : data;
  const reviewRows = payload?.review || payload?.answers || payload?.results || [];
  const byId = new Map(reviewRows.map(row => [String(row.question_id || row.id), row]));
  const review = questions.map(q => {
    const row = byId.get(String(q.id)) || {};
    return {
      ...q,
      selected_index: row.selected_index ?? row.selected ?? answers[q.id] ?? null,
      correct_index: row.correct_index ?? row.correct_option_index,
      explanation: row.explanation || '',
      is_correct: row.is_correct,
    };
  });
  return {
    attemptId: payload?.attempt_id || payload?.id,
    score: Number(payload?.score ?? review.filter(row => row.is_correct).length),
    total: Number(payload?.total ?? questions.length),
    review,
    raw: payload,
  };
}
