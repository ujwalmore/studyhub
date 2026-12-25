#!/usr/bin/env node
/**
 * Generate the DBATU question-bank import manifest + SQL seed.
 *
 * Inputs : quiz-data/dbatu-seed.json (restricted 8-scope catalogue seed)
 *          quiz-data/questions/<department>/manifest.json (where present)
 *          quiz-data/questions/<department>/<subject>.json (50 MCQs each)
 * Outputs: quiz-data/dbatu-question-import-manifest.json
 *          supabase/seeds/0019_dbatu_question_seed.sql
 *
 * Only the 8 approved scopes are considered. Every official mapping is
 * matched to a generated question file by manifest entry first, then by
 * First-Year/CSE implicit files, then by an unambiguous shared title.
 * Official mappings with no validated 50-question file are reported as
 * gaps in the manifest and are NOT seeded or published. Awaited generic
 * bucket slots and excluded lab/project rows are counted as gaps too.
 *
 * The SQL is idempotent and publish-ready: per bank it sets the bank to
 * draft, deletes its existing questions, inserts exactly the validated
 * 50 published questions, then publishes the bank (migration 0018's
 * publish gate re-checks exactly 50 valid published questions).
 * Run after migration 0018 and supabase/seeds/0018_dbatu_catalog_seed.sql.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const seed = JSON.parse(readFileSync(join(root, 'quiz-data', 'dbatu-seed.json'), 'utf8'));

const SCOPES = [
  { slug: 'first-year-common', scope: 'First Year', dir: 'first-year-common' },
  { slug: 'computer-engineering-allied', scope: 'Computer / CSE', dir: 'computer-cse' },
  { slug: 'information-technology', scope: 'Information Technology', dir: 'information-technology' },
  { slug: 'electronics-and-telecommunication-engineering', scope: 'Electronics & Telecommunication', dir: 'extc' },
  { slug: 'electrical', scope: 'Electrical Engineering', dir: 'electrical' },
  { slug: 'mechanical-engineering', scope: 'Mechanical Engineering', dir: 'mechanical' },
  { slug: 'civil-engineering', scope: 'Civil Engineering', dir: 'civil' },
  { slug: 'artificial-intelligence-allied', scope: 'AI & ML / AI & DS', dir: 'ai-ml-ai-ds' },
];
const MANIFEST_SLUG_ALIASES = {
  extc: 'electronics-and-telecommunication-engineering',
  mechanical: 'mechanical-engineering',
  civil: 'civil-engineering',
};

const normalize = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .replace(/\s+/g, ' ');
const slugify = (value) => normalize(value).replace(/\s+/g, '-');
// Duplicate/option validation preserves case, symbols and non-Latin scripts,
// mirroring public.normalize_quiz_text() in migration 0018.
const normalizeQuestionText = (value) => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const titleVariants = (title) => {
  const raw = String(title ?? '');
  return [...new Set([
    normalize(raw),
    normalize(raw.replace(/\([^)]*\)/g, ' ')),
    normalize(raw.replace(/\s*[-–—]\s*(i{1,3}|iv|v)$/i, ' $1')),
  ].filter(Boolean))];
};
const codeKey = (code) => {
  const raw = String(code ?? '').trim().toUpperCase();
  if (!raw || /X{2,}/.test(raw) || raw.includes('/')) return null;
  const normalized = raw.replace(/[^A-Z0-9]/g, '');
  return normalized.length >= 6 ? normalized : null;
};

// ------------------------------------------------------------ question files
const questionFiles = new Map(); // relative path -> parsed file
for (const { dir } of SCOPES) {
  const absDir = join(root, 'quiz-data', 'questions', dir);
  if (!existsSync(absDir)) continue;
  for (const name of readdirSync(absDir).sort()) {
    if (!name.endsWith('.json') || name === 'manifest.json') continue;
    const rel = `quiz-data/questions/${dir}/${name}`;
    questionFiles.set(rel, JSON.parse(readFileSync(join(root, rel), 'utf8')));
  }
}

function validateQuestionFile(rel, data) {
  const errors = [];
  const questions = Array.isArray(data) ? data : data?.questions;
  if (!Array.isArray(questions) || questions.length !== 50) {
    errors.push(`${rel}: exactly 50 questions required, found ${Array.isArray(questions) ? questions.length : 0}`);
    return { errors, questions: [], difficulties: {} };
  }
  const seen = new Set();
  const difficulties = { easy: 0, medium: 0, hard: 0 };
  questions.forEach((q, i) => {
    const label = `${rel} question ${i + 1}`;
    const normalized = normalizeQuestionText(q.question);
    if (String(q.question ?? '').trim().length < 5) errors.push(`${label}: question too short`);
    if (seen.has(normalized)) errors.push(`${label}: duplicate question`);
    seen.add(normalized);
    if (!Array.isArray(q.options) || q.options.length !== 4
      || q.options.some((o) => !String(o ?? '').trim())
      || new Set(q.options.map(normalizeQuestionText)).size !== 4) {
      errors.push(`${label}: exactly 4 distinct non-empty options required`);
    }
    if (!Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index > 3) {
      errors.push(`${label}: correct_index must be 0-3`);
    }
    if (!String(q.explanation ?? '').trim()) errors.push(`${label}: explanation required`);
    if (!String(q.unit ?? '').trim()) errors.push(`${label}: syllabus unit required`);
    if (!['easy', 'medium', 'hard'].includes(q.difficulty)) errors.push(`${label}: difficulty must be easy/medium/hard`);
    else difficulties[q.difficulty] += 1;
  });
  if (Object.values(difficulties).some((n) => n === 0)) {
    errors.push(`${rel}: bank must include easy, medium and hard questions`);
  }
  return { errors, questions, difficulties };
}

const fileValidation = new Map();
const validationErrors = [];
for (const [rel, data] of questionFiles) {
  const result = validateQuestionFile(rel, data);
  fileValidation.set(rel, result);
  validationErrors.push(...result.errors);
}
if (validationErrors.length) {
  console.error(`Question file validation failed:\n- ${validationErrors.join('\n- ')}`);
  process.exit(1);
}

// ------------------------------------------------------------------ mappings
const programmes = seed.quiz_programmes;
const programmeBySlug = new Map(programmes.map((p) => [p.slug, p]));
const bankByKey = new Map(seed.quiz_subject_banks.map((b) => [b.canonical_key, b]));
const officialMappings = seed.quiz_subject_mappings.filter((m) => m.status === 'official');
const assignments = new Map(); // mapping object -> { file, method }

function assign(mapping, file, method) {
  if (!mapping || !file || assignments.has(mapping)) return false;
  if (!questionFiles.has(file)) {
    console.error(`Manifest references missing question file: ${file}`);
    process.exit(1);
  }
  assignments.set(mapping, { file, method });
  return true;
}

function findMapping(programmeSlug, semester, subject, courseCode) {
  const candidates = officialMappings.filter(
    (m) => m.programme_slug === programmeSlug && m.semester === semester,
  );
  const wantedCode = codeKey(courseCode);
  if (wantedCode) {
    const byCode = candidates.find((m) => codeKey(m.course_code) === wantedCode);
    if (byCode) return byCode;
  }
  const wantedTitles = titleVariants(subject);
  return candidates.find((m) => titleVariants(m.title_as_printed)
    .some((variant) => wantedTitles.includes(variant))) ?? null;
}

// 1) Department manifests (IT, EXTC, Electrical, Mechanical, Civil, AI).
const manifestSubjectsByProgramme = new Map();
for (const { slug, dir } of SCOPES) {
  const manifestPath = join(root, 'quiz-data', 'questions', dir, 'manifest.json');
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const programmeSlug = MANIFEST_SLUG_ALIASES[manifest.programme_slug] ?? manifest.programme_slug ?? slug;
  manifestSubjectsByProgramme.set(programmeSlug, manifest.subjects ?? []);
  for (const subject of manifest.subjects ?? []) {
    const semesters = subject.semesters ?? [subject.semester];
    for (const semester of semesters) {
      assign(
        findMapping(programmeSlug, Number(semester), subject.subject, subject.course_code),
        subject.bank_file,
        'manifest',
      );
    }
  }
}

// 2) First Year + CSE have no manifest: match their files by subject title,
//    and reuse First Year files for Semester 1-2 mappings in other scopes.
const implicitFiles = [];
for (const dir of ['first-year-common', 'computer-cse']) {
  for (const [rel, data] of questionFiles) {
    if (rel.startsWith(`quiz-data/questions/${dir}/`)) {
      implicitFiles.push({ rel, dir, subject: data.subject ?? rel });
    }
  }
}
for (const mapping of officialMappings) {
  if (assignments.has(mapping)) continue;
  const isFirstYearMapping = mapping.semester <= 2;
  const isImplicitProgramme = ['first-year-common', 'computer-engineering-allied']
    .includes(mapping.programme_slug);
  if (!isFirstYearMapping && !isImplicitProgramme) continue;
  const wanted = titleVariants(mapping.title_as_printed);
  const match = implicitFiles.find((f) => (isFirstYearMapping || f.dir === 'computer-cse')
    && (titleVariants(f.subject).some((v) => wanted.includes(v))
      || f.rel.endsWith(`/${slugify(mapping.title_as_printed)}.json`)));
  if (match) assign(mapping, match.rel, isFirstYearMapping ? 'first-year-shared' : 'computer-cse-file');
}

// 3) Same-programme shared title (e.g. EXTC MDM repeats of core subjects),
//    then an unambiguous global title match.
for (const mapping of officialMappings) {
  if (assignments.has(mapping)) continue;
  const wanted = titleVariants(mapping.title_as_printed);
  const manifestSubject = (manifestSubjectsByProgramme.get(mapping.programme_slug) ?? [])
    .find((s) => titleVariants(s.subject).some((v) => wanted.includes(v)));
  if (manifestSubject) assign(mapping, manifestSubject.bank_file, 'same-programme-shared-title');
}
const filesByTitle = new Map();
for (const [rel, data] of questionFiles) {
  for (const variant of titleVariants(data.subject ?? '')) {
    if (!filesByTitle.has(variant)) filesByTitle.set(variant, new Set());
    filesByTitle.get(variant).add(rel);
  }
}
for (const mapping of officialMappings) {
  if (assignments.has(mapping)) continue;
  const matches = new Set();
  for (const variant of titleVariants(mapping.title_as_printed)) {
    for (const rel of filesByTitle.get(variant) ?? []) matches.add(rel);
  }
  if (matches.size === 1) assign(mapping, [...matches][0], 'unique-global-title');
}

// ------------------------------------------------------------- dedupe banks
const banksByKey = new Map();
const conflicts = [];
const resolvedConflicts = [];
const assignedByBank = new Map();
for (const mapping of officialMappings) {
  const assignment = assignments.get(mapping);
  if (!assignment) continue;
  if (!assignedByBank.has(mapping.subject_bank_key)) assignedByBank.set(mapping.subject_bank_key, []);
  assignedByBank.get(mapping.subject_bank_key).push({ mapping, assignment });
}
for (const [key, rows] of assignedByBank) {
  const bank = bankByKey.get(key);
  const files = [...new Set(rows.map((r) => r.assignment.file))];
  let chosenFile = files[0];
  if (files.length > 1) {
    // A shared canonical bank can be referenced through another department's
    // file (same subject, different department code). Prefer the file whose
    // printed course code matches this bank's code; never mix two files.
    const bankCode = codeKey(bank?.course_code);
    const codeMatch = files.find((file) => codeKey(questionFiles.get(file)?.course_code) === bankCode);
    if (!codeMatch) {
      conflicts.push({ canonical_key: key, files });
      continue;
    }
    chosenFile = codeMatch;
    resolvedConflicts.push({
      canonical_key: key,
      chosen_file: chosenFile,
      other_files: files.filter((f) => f !== chosenFile),
      reason: 'Chosen file course_code matches the canonical bank course_code.',
    });
  }
  banksByKey.set(key, {
    canonical_key: key,
    title: bank?.title ?? rows[0].mapping.title_as_printed,
    course_code: bank?.course_code ?? rows[0].mapping.course_code ?? null,
    category: bank?.category ?? rows[0].mapping.category ?? null,
    file: chosenFile,
    question_count: 50,
    difficulties: fileValidation.get(chosenFile).difficulties,
    mappings: [],
  });
}
for (const mapping of officialMappings) {
  const assignment = assignments.get(mapping);
  if (!assignment) continue;
  const entry = banksByKey.get(mapping.subject_bank_key);
  if (!entry) continue;
  entry.mappings.push({
    programme_slug: mapping.programme_slug,
    scope: SCOPES.find((s) => s.slug === mapping.programme_slug)?.scope ?? mapping.programme_slug,
    year: mapping.year,
    semester: mapping.semester,
    title_as_printed: mapping.title_as_printed,
    course_code: mapping.course_code ?? null,
    match_method: assignment.method,
  });
}
if (conflicts.length) {
  console.error(`Conflicting question files for one bank:\n${JSON.stringify(conflicts, null, 2)}`);
  process.exit(1);
}
const publishReadyBanks = [...banksByKey.values()]
  .sort((a, b) => a.canonical_key.localeCompare(b.canonical_key));
const usedFiles = new Set(publishReadyBanks.map((b) => b.file));
const unusedFiles = [...questionFiles.keys()].filter((rel) => !usedFiles.has(rel)).sort();

const gapMappings = officialMappings
  .filter((m) => !assignments.has(m))
  .map((m) => ({
    programme_slug: m.programme_slug,
    scope: SCOPES.find((s) => s.slug === m.programme_slug)?.scope ?? m.programme_slug,
    year: m.year,
    semester: m.semester,
    title_as_printed: m.title_as_printed,
    course_code: m.course_code ?? null,
    canonical_key: m.subject_bank_key,
    flags: m.flags,
    reason: 'No validated 50-question bank file matched this official mapping.',
  }));

const countsByScope = {};
for (const { slug, scope } of SCOPES) {
  const mappings = seed.quiz_subject_mappings.filter((m) => m.programme_slug === slug);
  const official = mappings.filter((m) => m.status === 'official');
  countsByScope[slug] = {
    scope,
    mappings: mappings.length,
    official_mappings: official.length,
    publish_ready_mappings: official.filter((m) => assignments.has(m)).length,
    gap_official_mappings: official.filter((m) => !assignments.has(m)).length,
    awaited_mappings: mappings.filter((m) => m.status === 'awaited').length,
    excluded_mappings: mappings.filter((m) => m.status === 'excluded').length,
    unique_publish_ready_banks: new Set(
      official.filter((m) => assignments.has(m)).map((m) => m.subject_bank_key),
    ).size,
  };
}

const totals = {
  scopes: SCOPES.length,
  programmes: programmes.length,
  mappings: seed.quiz_subject_mappings.length,
  official_mappings: officialMappings.length,
  publish_ready_mappings: assignments.size,
  gap_official_mappings: gapMappings.length,
  awaited_mappings: seed.quiz_subject_mappings.filter((m) => m.status === 'awaited').length,
  excluded_mappings: seed.quiz_subject_mappings.filter((m) => m.status === 'excluded').length,
  catalogue_subject_banks: seed.quiz_subject_banks.length,
  quiz_eligible_banks: seed.quiz_subject_banks.filter((b) => b.metadata?.quiz_eligible).length,
  unique_publish_ready_banks: publishReadyBanks.length,
  unique_question_files_used: usedFiles.size,
  question_files_total: questionFiles.size,
  unused_question_files: unusedFiles.length,
  questions_in_unique_files: usedFiles.size * 50,
  question_rows_to_seed: publishReadyBanks.length * 50,
  questions_per_bank: 50,
};

const manifest = {
  generated_by: 'scripts/generate-dbatu-question-seed.mjs',
  catalogue_seed: 'quiz-data/dbatu-seed.json',
  scopes: SCOPES.map(({ slug, scope }) => ({ slug, scope, name: programmeBySlug.get(slug)?.name ?? null })),
  totals,
  counts_by_scope: countsByScope,
  publish_ready_banks: publishReadyBanks,
  gaps: {
    official_mappings_without_validated_bank: gapMappings,
    awaited_mappings: seed.quiz_subject_mappings
      .filter((m) => m.status === 'awaited')
      .map((m) => ({
        programme_slug: m.programme_slug,
        year: m.year,
        semester: m.semester,
        title_as_printed: m.title_as_printed,
        course_code: m.course_code ?? null,
        reason: 'Generic bucket slot; named official subject awaited.',
      })),
    unused_question_files: unusedFiles,
    resolved_shared_bank_file_conflicts: resolvedConflicts,
    programme_gaps: Object.fromEntries(programmes.map((p) => [p.slug, p.gaps ?? []])),
  },
};

const manifestPath = join(root, 'quiz-data', 'dbatu-question-import-manifest.json');
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

// ---------------------------------------------------------------------- SQL
const sqlText = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
function chunked(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const sql = [];
sql.push(`-- DBATU quiz question seed for the 8 approved scopes (generated; do not edit).
-- Generator: scripts/generate-dbatu-question-seed.mjs
-- Scopes: First Year, Computer/CSE, IT, EXTC, Electrical, Mechanical,
--         Civil, AI&ML/AI&DS. Other programmes are archived (hidden).
-- Publish-ready banks: ${totals.unique_publish_ready_banks} unique banks
--   (${totals.unique_question_files_used} deduplicated question files,
--    ${totals.question_rows_to_seed} question rows, exactly 50 per bank).
-- Publish-ready mappings: ${totals.publish_ready_mappings} of
--   ${totals.official_mappings} official mappings. Official mappings
--   without a validated bank (${totals.gap_official_mappings}), awaited
--   bucket slots (${totals.awaited_mappings}) and excluded rows
--   (${totals.excluded_mappings}) are listed in
--   quiz-data/dbatu-question-import-manifest.json and are not published.
-- Run AFTER migration 0018 and supabase/seeds/0018_dbatu_catalog_seed.sql.
-- Idempotent: each bank is set to draft, its questions are replaced with
-- the validated 50, then the bank is published (0018 publish gate checks).
begin;

update public.quiz_programmes
   set status = 'archived'
 where slug not in (${SCOPES.map((s) => sqlText(s.slug)).join(', ')});
`);

for (const chunk of chunked(publishReadyBanks, 20)) {
  const values = chunk.map((bank) => {
    const data = questionFiles.get(bank.file);
    const questions = fileValidation.get(bank.file).questions.map((q) => ({
      question: String(q.question).trim(),
      options: q.options.map((o) => String(o).trim()),
      correct_index: q.correct_index,
      explanation: String(q.explanation).trim(),
      difficulty: q.difficulty,
      unit: String(q.unit).trim(),
      source_url: q.source_url ?? data.source_url ?? null,
      effective_year: q.effective_year ?? data.effective_year ?? null,
    }));
    return `(${sqlText(bank.canonical_key)}, ${sqlText(JSON.stringify(questions))}::jsonb)`;
  }).join(',\n    ');
  sql.push(`create temp table _dbatu_question_seed (
  canonical_key text primary key,
  questions jsonb not null
) on commit drop;
insert into _dbatu_question_seed (canonical_key, questions) values
    ${values};

do $$
begin
  if (select count(*) from _dbatu_question_seed) <> ${chunk.length}
     or (select count(*) from _dbatu_question_seed src
          join public.quiz_subject_banks b on b.canonical_key = src.canonical_key) <> ${chunk.length}
     or exists (select 1 from _dbatu_question_seed
                 where jsonb_typeof(questions) <> 'array'
                    or jsonb_array_length(questions) <> 50) then
    raise exception 'DBATU question seed chunk failed validation: run the catalogue seed first and check canonical keys.';
  end if;
end $$;

update public.quiz_subject_banks b
   set status = 'draft'
  from _dbatu_question_seed src
 where b.canonical_key = src.canonical_key;

delete from public.quiz_questions q
 using public.quiz_subject_banks b
  join _dbatu_question_seed src on src.canonical_key = b.canonical_key
 where q.subject_bank_id = b.id;

insert into public.quiz_questions (
  subject, department, board, semester, question, options, correct_index,
  explanation, difficulty, published, status, is_sample, created_by,
  subject_bank_id, mapping_id, unit, source_title, source_url, effective_year
)
select b.title,
       'DBATU',
       'DBATU',
       (select min(m.semester)
          from public.quiz_subject_mappings m
          join public.quiz_programmes p on p.id = m.programme_id
         where m.subject_bank_id = b.id
           and m.status = 'official'
           and p.slug in (${SCOPES.map((s) => sqlText(s.slug)).join(', ')})),
       btrim(elem ->> 'question'),
       elem -> 'options',
       (elem ->> 'correct_index')::int,
       btrim(elem ->> 'explanation'),
       lower(btrim(elem ->> 'difficulty')),
       true,
       'published',
       false,
       null,
       b.id,
       null,
       btrim(elem ->> 'unit'),
       b.source_title,
       coalesce(nullif(btrim(coalesce(elem ->> 'source_url', '')), ''), b.source_url),
       coalesce(nullif(btrim(coalesce(elem ->> 'effective_year', '')), ''), b.effective_year)
  from _dbatu_question_seed src
  join public.quiz_subject_banks b on b.canonical_key = src.canonical_key
  cross join jsonb_array_elements(src.questions) as elem;

update public.quiz_subject_banks b
   set status = 'published'
  from _dbatu_question_seed src
 where b.canonical_key = src.canonical_key;

drop table _dbatu_question_seed;
`);
}
sql.push('commit;\n');

const sqlPath = join(root, 'supabase', 'seeds', '0019_dbatu_question_seed.sql');
mkdirSync(dirname(sqlPath), { recursive: true });
writeFileSync(sqlPath, sql.join('\n'));

console.log(JSON.stringify({
  totals,
  counts_by_scope: countsByScope,
  manifest: 'quiz-data/dbatu-question-import-manifest.json',
  sql: 'supabase/seeds/0019_dbatu_question_seed.sql',
}, null, 2));
