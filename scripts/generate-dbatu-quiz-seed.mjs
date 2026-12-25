#!/usr/bin/env node
/**
 * Generate the DBATU quiz catalogue seed from the official catalog.
 *
 * Input : quiz-data/dbatu-official-catalog.json
 * Output: quiz-data/dbatu-seed.json
 *         supabase/seeds/0018_dbatu_catalog_seed.sql
 *
 * Contract tables (JSON keys, and SQL upserts resolving programme slug /
 * subject-bank canonical_key to ids):
 *   quiz_programmes(slug,name,short_name,family,aliases,branch_codes,status,
 *                   gaps,source_title,source_url,effective_year,sort_order)
 *   quiz_subject_banks(canonical_key,title,normalized_title,course_code,
 *                      category,status,required_question_count,source_title,
 *                      source_url,effective_year,metadata)
 *   quiz_subject_mappings(programme_slug,subject_bank_key,year,semester,
 *                         course_code,title_as_printed,category,credits,flags,
 *                         status,source_title,source_url,effective_year,
 *                         sort_order,metadata)
 * In SQL, programme_slug/subject_bank_key are resolved to programme_id /
 * subject_bank_id. No questions are generated.
 *
 * Rules (see `assumptions` in the generated JSON):
 * - Only the 8 approved scopes are seeded: First Year, Computer/CSE, IT,
 *   EXTC, Electrical, Mechanical, Civil and AI&ML/AI&DS. Every other
 *   programme is omitted, and the SQL archives any previously seeded
 *   programme outside those scopes so it stays hidden.
 * - Every selected faculty_fragments programme/semester variant is parsed; semesters
 *   1-8 only (9/10 excluded and noted in the programme gaps).
 * - A row with named options/elective_options is replaced by one mapping per
 *   named option (the generic parent slot gets no mapping/bank).
 * - Generic bucket slots with no named subject: mapping status 'awaited'
 *   (theory/elective) or 'excluded' (lab/project slot), subject_bank_key null.
 * - Labs/projects/internships/seminars/OJT/training/workshops and other
 *   non-theory rows: mapping status 'excluded', but a draft subject bank is
 *   still created (metadata.quiz_eligible=false when it has no quiz-eligible
 *   theory occurrence).
 * - Named theory / named elective-option theory rows: mapping 'official'
 *   (migration 0018 status enum), bank 'draft' (no questions in this seed)
 *   with required_question_count 50 (the migration check requires exactly 50
 *   for every bank; metadata.quiz_eligible distinguishes excluded-only banks).
 * - Banks are deduplicated by normalized real course code + normalized title,
 *   or by normalized title only when the code is missing/placeholder.
 * - Programme status 'published' when it has any official semester 1-8 rows,
 *   else 'awaited'. Source/effective year are the best official values in the
 *   catalog for that semester/programme; nothing is invented.
 * - Programme-elective/honors pools that are not semester-assigned, and
 *   department MDM-bucket offerings that are not core mappings, are counted
 *   and noted but not mapped (a mapping needs a semester).
 *
 * SQL type assumptions (migration is owned elsewhere): aliases/branch_codes/
 * gaps/flags/metadata are jsonb, effective_year is text (catalog values are
 * ranges such as "2025-2026" / "AY 2026-27 (Sem V-VI) to AY 2027-28"),
 * credits is numeric (printed "AU"/missing credits become null and are
 * preserved in mapping metadata.credits_as_printed), year/semester/
 * sort_order/required_question_count are integers, the rest text.
 * The SQL is idempotent (update-then-insert-if-missing on natural keys) and
 * does not assume a unique constraint on the mapping natural key.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalogPath = join(root, 'quiz-data', 'dbatu-official-catalog.json');
const jsonOutPath = join(root, 'quiz-data', 'dbatu-seed.json');
const sqlOutPath = join(root, 'supabase', 'seeds', '0018_dbatu_catalog_seed.sql');

const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
const fragments = catalog.faculty_fragments ?? {};

// ---------------------------------------------------------------- helpers
const clean = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v);
const asArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

function slugify(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Normalized title used for canonical dedupe (modest: case/punct/&/spacing). */
/** Mirrors public.normalize_quiz_text() in migration 0018 (which also
 * overwrites quiz_subject_banks.normalized_title on write). */
function normalizeTitle(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Normalized real course code, or null when missing/placeholder.
 * Placeholder = blank, contains XXX (or a parenthesised X), or lists
 * alternatives such as 25AF1000AE410A/B/C.
 */
function realCode(code) {
  if (code == null) return null;
  const raw = String(code).trim();
  if (!raw) return null;
  if (/x{2,}/i.test(raw) || /\(x\)/i.test(raw) || raw.includes('/')) return null;
  const normalized = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 6) return null;
  return normalized;
}

function mostFrequent(values) {
  const counts = new Map();
  for (const v of values) {
    if (v == null || v === '') continue;
    if (!counts.has(v)) counts.set(v, { v, n: 0, first: counts.size });
    counts.get(v).n += 1;
  }
  let best = null;
  for (const entry of counts.values()) {
    if (!best || entry.n > best.n || (entry.n === best.n && entry.first < best.first)) best = entry;
  }
  return best ? best.v : null;
}

const unique = (values) => [...new Set(values.filter((v) => v != null && v !== ''))];

/** Strip a leading option letter such as "A) Marathi" / "A. Marathi". */
function stripOptionPrefix(name) {
  return clean(String(name ?? '').replace(/^[A-C][).]\s+/i, ''));
}

/**
 * When a generic bucket label names its subject in parentheses, e.g.
 * "MDM Bucket (Unit Operations in Food Processing)", return that subject.
 * Returns null for generic parentheticals (any one, Refer Bucket, ...).
 */
function namedSubjectInParentheses(title) {
  const m = String(title ?? '').match(
    /^(?:mdm|multi[-\s]?disciplinary minor|minor|open elective|program(?:me)? elective|elective|iks)\b[^(]*\(([^)]+)\)\s*\**$/i,
  );
  if (!m) return null;
  const inner = clean(m[1]);
  if (
    /any one|refer bucket|other[-\s]discipline|multidisciplinary minor|matching|one of|bucket|basket|mooc|swayam/i.test(inner)
  ) {
    return null;
  }
  return inner;
}

function isGenericBucket(title) {
  const t = clean(String(title ?? '').replace(/\*+$/g, ''));
  if (namedSubjectInParentheses(t)) return false;
  if (/\b(bucket|basket)\b/i.test(t)) return true;
  if (/^any course\b/i.test(t)) return true;
  if (/^(mdm|multi[-\s]?disciplinary minor|multidisciplinary minor)\b/i.test(t)) return true;
  if (/^(open elective|program(?:me)? elective|elective)\b/i.test(t)) {
    // Generic only when nothing but a numeral/roman/parenthetical follows.
    const rest = t
      .replace(/^(open elective|program(?:me)? elective|elective)\b/i, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/[\s\-–—]+/g, ' ')
      .trim();
    if (rest === '' || /^(i{1,3}|iv|v|\d+)$/i.test(rest)) return true;
    // e.g. "Program Elective Lab (PEC Lab)", "Program Elective-II Lab"
    if (/^(i{1,3}|iv|v|\d+)?\s*lab$/i.test(rest)) return true;
  }
  return false;
}

// ------------------------------------------------------- flag normalization
/**
 * Normalize the three catalog flag variants (dict flags, list flags + type,
 * chemical-food type/is_elective) into one shape.
 */
function normalizeFlags(row) {
  const f = row.flags;
  const type = row.type ?? null;
  let theory = false;
  let lab = false;
  let elective = false;
  let mandatory = null;
  let audit = row.audit === true;
  let project = false;
  let internship = false;
  let bucketChoice = false;

  if (f && typeof f === 'object' && !Array.isArray(f)) {
    theory = f.theory === true;
    lab = f.lab === true;
    elective = f.elective === true;
    mandatory = typeof f.mandatory === 'boolean' ? f.mandatory : null;
  } else if (Array.isArray(f)) {
    theory = type === 'theory' || type === 'theory+lab';
    lab = f.includes('lab') || type === 'lab';
    elective = f.some((x) =>
      ['elective', 'elective-choice', 'open-elective', 'minor', 'bucket-choice'].includes(x),
    );
    mandatory = f.includes('mandatory') ? true : null;
    audit = audit || f.includes('audit');
    project = f.includes('project');
    internship = f.includes('internship');
    bucketChoice = f.includes('bucket-choice');
  } else {
    // chemical-food: type + is_elective
    theory = type === 'theory' || type === 'elective' || type === 'other';
    lab = type === 'lab';
    elective = row.is_elective === true || type === 'elective';
    project = type === 'project';
  }
  if (type === 'project') project = true;
  if (row.credits === 'AU') audit = true;
  return { theory, lab, elective, mandatory, audit, project, internship, bucketChoice, type };
}

const EXCLUDED_NAME =
  /\b(lab|laboratory|workshop|project|internship|seminar|dissertation)\b/i;
const EXCLUDED_CATEGORY =
  /(^|\b)(lab|project|internship|ojt|cep|cp)(\b|\/|$)/i;

function classify({ title, category, flags }) {
  const generic = isGenericBucket(title);
  const labOrProjectKind =
    flags.lab ||
    flags.project ||
    flags.internship ||
    /\b(field|industrial)\s+training\b/i.test(title) ||
    /\bojt\b/i.test(String(category ?? ''));
  // Name/category words alone do not exclude a theory row (e.g. "Software
  // Engineering and Project Management"); they matter for non-theory rows.
  const excludedKind =
    labOrProjectKind ||
    (!flags.theory &&
      (EXCLUDED_NAME.test(title) || EXCLUDED_CATEGORY.test(String(category ?? ''))));
  if (generic) {
    // Generic slots never get a bank. Bucket slots await a named subject
    // (even when the table flags them non-theory, e.g. Mining MDM slots);
    // generic lab/project slots are simply excluded.
    return labOrProjectKind
      ? { status: 'excluded', generic: true, reason: 'generic lab/project slot with no named subject' }
      : { status: 'awaited', generic: true, reason: 'generic bucket slot; named subject awaited' };
  }
  if (excludedKind) {
    return { status: 'excluded', generic: false, reason: 'lab/project/internship/seminar/workshop/training row' };
  }
  if (!flags.theory) {
    return { status: 'excluded', generic: false, reason: 'non-theory row in official table' };
  }
  return { status: 'official', generic: false, reason: null };
}

// ------------------------------------------------------------------ sources
function normalizeSources(fragmentName, fragment, programme) {
  if (Array.isArray(programme.sources)) {
    return programme.sources.map((s) => ({
      title: clean(s.title ?? s.portal_title ?? null),
      pdf_cover_title: clean(s.pdf_cover_title ?? null),
      url: s.url ?? null,
      effective: clean(s.effective ?? null),
      semesters: asArray(s.semesters).map(Number),
      role: clean(s.role ?? null),
      note: clean(s.note ?? s.notes ?? null),
    }));
  }
  if (programme.source && typeof programme.source === 'object') {
    // chemical-food single document
    return [
      {
        title: clean(programme.source.cover_text ?? null),
        pdf_cover_title: null,
        url: programme.source.document_url ?? null,
        effective: clean(programme.effective ?? null),
        semesters: Object.keys(programme.semesters ?? {}).map((k) => parseInt(k, 10)),
        role: 'primary mapping source',
        note: clean(programme.source.linked_from ? `Linked from ${programme.source.linked_from}` : null),
      },
    ];
  }
  if (Array.isArray(programme.source_ids) && Array.isArray(fragment.sources)) {
    const byId = new Map(fragment.sources.map((s) => [s.id, s]));
    return programme.source_ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((s) => ({
        id: s.id,
        title: clean(s.title ?? null),
        pdf_cover_title: null,
        url: s.url ?? null,
        effective: clean(s.effective_academic_year ?? null),
        semesters: asArray(s.semesters_covered).map(Number),
        role: s.id === 'portal' || s.id === 'user-directory' ? 'index only; not a mapping source' : null,
        note: clean(s.notes ?? null),
      }));
  }
  return [];
}

function sourceIsMappingSource(s) {
  const role = String(s.role ?? '').toLowerCase();
  const note = String(s.note ?? '').toLowerCase();
  if (role.includes('not merged') || role.includes('portal listing only') || role.includes('index only')) return false;
  if (note.includes('cross-check only') || note.includes('fetch failed')) return false;
  return true;
}

/** Best official source for one semester of one programme. */
function sourceForSemester(fragmentName, fragment, programme, sources, semester, semesterMeta) {
  if (fragmentName === 'computer-it-fy') {
    // Per-semester source_id/effective year are explicit in this fragment.
    if (!semesterMeta?.source_id) return null;
    const found = sources.find((s) => s.id === semesterMeta.source_id);
    if (!found) return null;
    return {
      title: found.title,
      url: found.url,
      effective: clean(semesterMeta.effective_academic_year ?? found.effective),
      role: found.role,
      note: found.note,
    };
  }
  const candidates = sources
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => sourceIsMappingSource(s) && s.semesters.includes(semester));
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const rank = (x) => (/primary|shared pdf mapping/i.test(String(x.s.role ?? '')) ? 0 : 1);
    return (
      rank(a) - rank(b) ||
      a.s.semesters.length - b.s.semesters.length ||
      a.i - b.i
    );
  });
  const s = candidates[0].s;
  return { title: s.title, url: s.url, effective: s.effective, role: s.role, note: s.note };
}

/** Best programme-level source (main branch document where identifiable). */
function programmeSource(fragmentName, programme, sources) {
  if (!sources.length) return null;
  if (fragmentName === 'computer-it-fy') {
    const isFirstYear = /first year/i.test(programme.name ?? '');
    const chosen =
      sources.find((s) => s.id !== 'portal' && s.id !== 'user-directory' && (isFirstYear || s.id !== 'fy-common')) ??
      sources[0];
    return { title: chosen.title, url: chosen.url, effective: chosen.effective };
  }
  const eligible = sources.filter(sourceIsMappingSource);
  const pool = eligible.length ? eligible : sources; // e.g. Sandwich listing only
  const branchPool = pool.filter((s) => !/first year b\.?tech syllabus common/i.test(String(s.title ?? '')));
  const use = branchPool.length ? branchPool : pool;
  const chosen = use
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s.semesters.length - a.s.semesters.length || a.i - b.i)[0].s;
  return { title: chosen.title, url: chosen.url, effective: chosen.effective };
}

// --------------------------------------------------------------- programmes
const FAMILY_BY_FRAGMENT = {
  'chemical-food': 'Chemical & Food Technology',
  'computer-it-fy': 'Computer, IT & First Year',
  'electrical-allied': 'Electrical & Allied Branches',
  'extc-allied': 'Electronics, Telecommunication & Allied Branches',
  'mech-civil-mining': 'Mechanical, Civil & Mining Branches',
};

const ALLOWED_PROGRAMMES = new Map([
  ['first-year-common', { scope: 'First Year', short_name: 'First Year', sort_order: 1 }],
  ['computer-engineering-allied', { scope: 'Computer / CSE', short_name: 'Computer / CSE', sort_order: 2 }],
  ['information-technology', { scope: 'Information Technology', short_name: 'IT', sort_order: 3 }],
  ['electronics-and-telecommunication-engineering', { scope: 'Electronics & Telecommunication', short_name: 'EXTC', sort_order: 4 }],
  ['electrical', { scope: 'Electrical Engineering', short_name: 'Electrical', sort_order: 5 }],
  ['mechanical-engineering', { scope: 'Mechanical Engineering', short_name: 'Mechanical', sort_order: 6 }],
  ['civil-engineering', { scope: 'Civil Engineering', short_name: 'Civil', sort_order: 7 }],
  ['artificial-intelligence-allied', { scope: 'AI & ML / AI & DS', short_name: 'AI & ML / AI & DS', sort_order: 8 }],
]);

const SHORT_NAME_OVERRIDES = {
  'First Year B.Tech (common to all branches, affiliated colleges)': 'First Year B.Tech',
  'B. Tech and M. Tech Integrated Electrical Engineering': 'Integrated Electrical Engineering',
  'Electronics Engineering (VLSI Design and Technology)': 'Electronics Engineering (VLSI Design and Technology)',
  'Electronics and Communication (Advanced Communication Technology)':
    'Electronics and Communication (Advanced Communication Technology)',
  'Electronics & Communication Engineering (Sandwich)': 'Electronics & Communication Engineering (Sandwich)',
  'B.Tech. Mechanical and Mechatronics Engineering (Additive Manufacturing)':
    'Mechanical and Mechatronics Engineering (Additive Manufacturing)',
  'B.Tech. Robotics / Automation and Robotics': 'Robotics / Automation and Robotics',
};

const SLUG_OVERRIDES = {
  'First Year B.Tech (common to all branches, affiliated colleges)': 'first-year-common',
  'Computer Engineering / Computer Science and Engineering / Computer Technology and Allied (incl. CSE Cyber Security)':
    'computer-engineering-allied',
  'Artificial Intelligence and Data Science / Artificial Intelligence and Machine Learning and Allied':
    'artificial-intelligence-allied',
  'Five-Year Integrated M.Tech. in Mechanical and Automation Engineering (third year)':
    'integrated-mechanical-and-automation-engineering',
  'B.Tech. Integrated Civil (Structures) / Civil-Structural Engineering': 'integrated-civil-structures',
};

function shortName(name) {
  if (SHORT_NAME_OVERRIDES[name]) return SHORT_NAME_OVERRIDES[name];
  const s = clean(name)
    .replace(/^b\.?\s*tech\.?\s+/i, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .split(' / ')[0]
    .trim();
  return s || clean(name);
}

function programmeSlug(programme, name, used) {
  let slug =
    SLUG_OVERRIDES[name] ??
    (programme.slug
      ? slugify(programme.slug)
      : slugify(name.replace(/^b\.?\s*tech\.?\s+/i, '')));
  if (!slug) slug = slugify(name);
  let candidate = slug;
  let n = 2;
  while (used.has(candidate)) candidate = `${slug}-${n++}`;
  used.add(candidate);
  return candidate;
}

function branchCodes(programme, name) {
  const codes = asArray(programme.branch_codes).map(String);
  if (!codes.length) {
    const m = String(name).match(/\((\d{4,6})\)\s*$/);
    if (m) codes.push(m[1]); // e.g. Food Technology (11503), as printed
  }
  return codes;
}

// ------------------------------------------------------------------- build
const counts = {
  catalog_programmes: 0,
  catalog_programmes_total: 0,
  catalog_programmes_excluded_by_scope: 0,
  catalog_course_rows: 0,
  catalog_named_elective_options: 0,
  rows_semesters_1_8: 0,
  rows_excluded_semesters_9_10: 0,
  option_parent_rows_replaced: 0,
  named_options_expanded: 0,
  pool_subjects_not_semester_assigned: 0,
  department_mdm_offerings_not_mapped: 0,
  programmes: 0,
  programmes_published: 0,
  programmes_awaited: 0,
  subject_banks: 0,
  banks_quiz_eligible: 0,
  banks_excluded_only: 0,
  mappings: 0,
  mappings_official: 0,
  mappings_awaited: 0,
  mappings_excluded: 0,
  mappings_without_bank: 0,
};

const programmes = [];
const mappings = [];
const bankOccurrences = new Map(); // canonical_key -> occurrence list
const usedSlugs = new Set();
let programmeOrder = 0;

for (const [fragmentName, fragment] of Object.entries(fragments)) {
  for (const programme of fragment.programmes ?? []) {
    counts.catalog_programmes_total += 1;
    const name = clean(programme.programme ?? programme.name);
    const slug = programmeSlug(programme, name, usedSlugs);
    const allowedProgramme = ALLOWED_PROGRAMMES.get(slug);
    if (!allowedProgramme) {
      counts.catalog_programmes_excluded_by_scope += 1;
      continue;
    }
    counts.catalog_programmes += 1;
    const sources = normalizeSources(fragmentName, fragment, programme);
    const semesters = programme.semesters ?? {};
    const gaps = [...asArray(programme.gaps).map((g) => clean(String(g)))];
    const semestersWithMappings = new Set();
    let rowsInProgramme = 0;
    let excludedHighSemesterRows = 0;

    // Pools that cannot be mapped without a semester.
    const poolCount =
      asArray(programme.programme_elective_pool_not_semester_assigned).length +
      asArray(programme.honors_pool_not_semester_assigned).length;
    if (poolCount) {
      counts.pool_subjects_not_semester_assigned += poolCount;
      gaps.push(
        `Seed note: ${poolCount} programme-elective/honors pool subjects are listed in the catalog without a semester assignment and were not mapped to a semester in this seed.`,
      );
    }
    const mdmOfferings = asArray(programme.mdm_bucket_offered_by_department_not_core).length;
    if (mdmOfferings) {
      counts.department_mdm_offerings_not_mapped += mdmOfferings;
      gaps.push(
        `Seed note: ${mdmOfferings} department MDM-bucket offerings are not core programme mappings and were not mapped in this seed.`,
      );
    }
    for (const note of asArray(programme.notes)) gaps.push(clean(String(note)));

    const semesterKeys = Object.keys(semesters).sort(
      (a, b) => parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b),
    );

    for (const semesterKey of semesterKeys) {
      const semester = parseInt(semesterKey, 10);
      const semesterValue = semesters[semesterKey];
      const rows = Array.isArray(semesterValue) ? semesterValue : asArray(semesterValue?.courses);
      const semesterMeta = Array.isArray(semesterValue) ? null : semesterValue;
      counts.catalog_course_rows += rows.length;

      if (!(semester >= 1 && semester <= 8)) {
        counts.rows_excluded_semesters_9_10 += rows.length;
        excludedHighSemesterRows += rows.length;
        continue;
      }
      counts.rows_semesters_1_8 += rows.length;
      const source = sourceForSemester(fragmentName, fragment, programme, sources, semester, semesterMeta);
      let sortOrder = 0;

      const emit = ({ row, option, parentRow }) => {
        sortOrder += 1;
        rowsInProgramme += 1;
        semestersWithMappings.add(semester);

        const isOption = option != null;
        const optionName = isOption
          ? typeof option === 'string'
            ? stripOptionPrefix(option)
            : stripOptionPrefix(option.name)
          : null;
        const titleAsPrinted = isOption ? optionName : clean(row.name);
        const extracted = isOption ? null : namedSubjectInParentheses(titleAsPrinted);
        const bankTitle = extracted ?? titleAsPrinted;
        const courseCodeAsPrinted = isOption
          ? typeof option === 'object'
            ? (option.code ?? null)
            : null
          : (row.code ?? null);
        const category = clean(row.category ?? null);

        let flags;
        if (isOption && typeof option === 'object' && option.flags) {
          flags = normalizeFlags({ flags: option.flags, type: null, credits: row.credits });
          flags.elective = true;
        } else if (isOption) {
          // String options inherit the parent slot, except that a language /
          // choice parent typed "lab" does not make the named option a lab;
          // only an explicitly lab parent (lab name/category) does.
          const parentFlags = normalizeFlags(row);
          const parentIsLabSlot =
            /lab|laboratory/i.test(String(row.name ?? '')) || /lab/i.test(String(row.category ?? ''));
          flags = {
            theory: parentIsLabSlot ? false : true,
            lab: parentIsLabSlot,
            elective: true,
            mandatory: false,
            audit: parentFlags.audit,
            project: false,
            internship: false,
            bucketChoice: false,
            type: parentFlags.type,
          };
        } else {
          flags = normalizeFlags(row);
        }
        if (row.option_group) flags.elective = true;

        const { status, generic, reason } = classify({ title: bankTitle, category, flags });
        const code = realCode(courseCodeAsPrinted);
        const normalizedTitle = normalizeTitle(bankTitle);
        const canonicalKey = generic
          ? null
          : code
            ? `${slugify(normalizedTitle)}--${code.toLowerCase()}`
            : slugify(normalizedTitle);

        const creditsAsPrinted = row.credits === undefined ? null : row.credits;
        const credits = typeof creditsAsPrinted === 'number' ? creditsAsPrinted : null;

        const mapping = {
          programme_slug: slug,
          subject_bank_key: canonicalKey,
          year: Math.ceil(semester / 2),
          semester,
          course_code: courseCodeAsPrinted == null ? null : clean(String(courseCodeAsPrinted)),
          title_as_printed: titleAsPrinted,
          category,
          credits,
          flags: {
            theory: flags.theory,
            lab: flags.lab,
            elective: flags.elective,
            mandatory: flags.mandatory,
            audit: flags.audit,
            project: flags.project,
            internship: flags.internship,
            bucket_choice: flags.bucketChoice,
            generic_bucket: generic,
            elective_option: isOption,
            ...(row.option_group ? { option_group: clean(row.option_group) } : {}),
            ...(isOption
              ? {
                  parent_title_as_printed: clean(parentRow.name),
                  parent_course_code: parentRow.code ?? null,
                }
              : {}),
            ...(extracted ? { named_subject_extracted_from_parentheses: extracted } : {}),
            ...(flags.type ? { original_type: flags.type } : {}),
            original_flags: row.flags ?? null,
            ...(row.code_as_printed ? { code_as_printed: row.code_as_printed } : {}),
            ...(reason ? { classification_reason: reason } : {}),
          },
          status,
          source_title: source?.title ?? null,
          source_url: source?.url ?? null,
          effective_year: source?.effective ?? null,
          sort_order: sortOrder,
          metadata: {
            fragment: fragmentName,
            semester_key_as_printed: semesterKey,
            ...(semesterKey.includes('_group')
              ? { group: semesterKey.split('_group')[1], group_note: 'Group A table as extracted; Group B not mapped.' }
              : {}),
            credits_as_printed: creditsAsPrinted,
            ...(row.ltp ? { ltp: row.ltp } : {}),
            ...(row.L !== undefined ? { ltp: [row.L, row.T ?? null, row.P ?? null] } : {}),
            ...(row.note ? { note: clean(row.note) } : {}),
            ...(row.notes ? { note: clean(row.notes) } : {}),
            ...(source?.role ? { source_role: source.role } : {}),
            ...(source?.note ? { source_note: source.note } : {}),
          },
        };
        mappings.push(mapping);
        counts.mappings += 1;
        counts[`mappings_${status}`] += 1;
        if (!canonicalKey) counts.mappings_without_bank += 1;

        if (canonicalKey) {
          if (!bankOccurrences.has(canonicalKey)) bankOccurrences.set(canonicalKey, []);
          bankOccurrences.get(canonicalKey).push({
            title: bankTitle,
            normalizedTitle,
            code,
            category,
            status,
            programmeSlug: slug,
            semester,
            titleAsPrinted,
            courseCodeAsPrinted: mapping.course_code,
            source,
            fragment: fragmentName,
          });
        }
      };

      for (const row of rows) {
        const options = row.options ?? row.elective_options ?? null;
        if (Array.isArray(options) && options.length) {
          counts.option_parent_rows_replaced += 1;
          counts.catalog_named_elective_options += options.length;
          counts.named_options_expanded += options.length;
          for (const option of options) emit({ row, option, parentRow: row });
        } else {
          emit({ row, option: null, parentRow: null });
        }
      }
    }

    if (excludedHighSemesterRows) {
      gaps.push(
        `Seed note: ${excludedHighSemesterRows} catalog rows in semesters 9-10 were excluded; this B.Tech quiz seed covers semesters 1-8 only.`,
      );
    }
    const missingSemesters = [1, 2, 3, 4, 5, 6, 7, 8].filter((s) => !semestersWithMappings.has(s));
    if (missingSemesters.length) {
      gaps.push(
        /first year/i.test(name)
          ? `Seed note: common First Year entry covers semesters 1-2 only; semesters ${missingSemesters.join(', ')} belong to branch programmes.`
          : `Seed note: no official rows for semester(s) ${missingSemesters.join(', ')} in this programme entry in the catalog (common First Year may cover semesters 1-2; otherwise the official document is awaited/not extracted — see gaps above).`,
      );
    }

    const pSource = programmeSource(fragmentName, programme, sources);
    programmeOrder += 1;
    programmes.push({
      slug,
      name,
      short_name: allowedProgramme.short_name,
      family: allowedProgramme.scope,
      aliases: asArray(programme.aliases).map((a) => clean(String(a))),
      branch_codes: branchCodes(programme, name),
      status: rowsInProgramme > 0 ? 'published' : 'awaited',
      gaps,
      source_title: pSource?.title ?? null,
      source_url: pSource?.url ?? null,
      effective_year: pSource?.effective ?? null,
      sort_order: allowedProgramme.sort_order,
    });
  }
}

// -------------------------------------------------------------------- banks
const banks = [];
for (const [canonicalKey, occurrences] of bankOccurrences.entries()) {
  const quizEligible = occurrences.some((o) => o.status === 'official');
  const sourceOccurrence = occurrences.find((o) => o.status === 'official') ?? occurrences[0];
  banks.push({
    canonical_key: canonicalKey,
    title: mostFrequent(occurrences.map((o) => o.title)),
    normalized_title: occurrences[0].normalizedTitle,
    course_code: occurrences[0].code,
    category: mostFrequent(occurrences.map((o) => o.category)),
    status: 'draft',
    // Migration 0018 checks required_question_count = 50 for every bank.
    required_question_count: 50,
    source_title: sourceOccurrence.source?.title ?? null,
    source_url: sourceOccurrence.source?.url ?? null,
    effective_year: sourceOccurrence.source?.effective ?? null,
    metadata: {
      occurrence_count: occurrences.length,
      quiz_eligible: quizEligible,
      programme_slugs: unique(occurrences.map((o) => o.programmeSlug)),
      semesters: unique(occurrences.map((o) => o.semester)).sort((a, b) => a - b),
      categories: unique(occurrences.map((o) => o.category)),
      titles_as_printed: unique(occurrences.map((o) => o.titleAsPrinted)),
      course_codes_as_printed: unique(occurrences.map((o) => o.courseCodeAsPrinted)),
      mapping_statuses: unique(occurrences.map((o) => o.status)),
      fragments: unique(occurrences.map((o) => o.fragment)),
    },
  });
}

programmes.sort((a, b) => a.sort_order - b.sort_order);
counts.programmes = programmes.length;
counts.programmes_published = programmes.filter((p) => p.status === 'published').length;
counts.programmes_awaited = programmes.filter((p) => p.status === 'awaited').length;
counts.subject_banks = banks.length;
counts.banks_quiz_eligible = banks.filter((b) => b.metadata.quiz_eligible).length;
counts.banks_excluded_only = banks.filter((b) => !b.metadata.quiz_eligible).length;

// --------------------------------------------------------------- validation
const errors = [];
const expect = (cond, message) => {
  if (!cond) errors.push(message);
};
expect(programmes.length === ALLOWED_PROGRAMMES.size, `expected ${ALLOWED_PROGRAMMES.size} programmes, got ${programmes.length}`);
expect(programmes.every((p) => ALLOWED_PROGRAMMES.has(p.slug)), 'seed contains a programme outside the 8 approved scopes');
expect(new Set(programmes.map((p) => p.slug)).size === programmes.length, 'duplicate programme slug');
expect(new Set(banks.map((b) => b.canonical_key)).size === banks.length, 'duplicate canonical_key');
const bankKeys = new Set(banks.map((b) => b.canonical_key));
const programmeSlugs = new Set(programmes.map((p) => p.slug));
for (const m of mappings) {
  expect(programmeSlugs.has(m.programme_slug), `mapping for unknown programme ${m.programme_slug}`);
  expect(m.semester >= 1 && m.semester <= 8, `mapping semester out of range: ${m.semester}`);
  expect(['official', 'awaited', 'excluded'].includes(m.status), `bad mapping status ${m.status}`);
  if (m.subject_bank_key) expect(bankKeys.has(m.subject_bank_key), `mapping bank missing: ${m.subject_bank_key}`);
  if (m.status === 'awaited') expect(m.subject_bank_key === null, 'awaited mapping must have no bank');
  if (m.status === 'official') expect(m.subject_bank_key !== null, 'official mapping must have a bank');
}
{
  // Migration 0018 unique index: programme, year, semester,
  // normalize_quiz_text(title_as_printed), coalesce(lower(btrim(course_code)),''), status.
  const seen = new Set();
  for (const m of mappings) {
    const key = [
      m.programme_slug, m.year, m.semester, normalizeTitle(m.title_as_printed),
      String(m.course_code ?? '').trim().toLowerCase(), m.status,
    ].join('|');
    expect(!seen.has(key), `duplicate mapping unique-index key: ${key}`);
    seen.add(key);
  }
  for (const b of banks) {
    expect(b.required_question_count === 50, `bank required_question_count must be 50: ${b.canonical_key}`);
    expect(b.normalized_title === normalizeTitle(b.title), `bank normalized_title mismatch: ${b.canonical_key}`);
  }
}
expect(
  counts.mappings ===
    counts.rows_semesters_1_8 - counts.option_parent_rows_replaced + counts.named_options_expanded,
  'mapping count does not reconcile with catalog rows/options',
);
expect(
  counts.catalog_course_rows === counts.rows_semesters_1_8 + counts.rows_excluded_semesters_9_10,
  'catalog row count does not reconcile',
);
if (catalog.counts) {
  expect(
    counts.catalog_programmes_total === catalog.counts.catalogue_entries_including_first_year_common,
    'programme count differs from catalog counts',
  );
  expect(
    counts.catalog_programmes + counts.catalog_programmes_excluded_by_scope === counts.catalog_programmes_total,
    'selected/excluded programme counts do not reconcile',
  );
  expect(
    counts.catalog_course_rows <= catalog.counts.course_rows_all_types_including_repeated_first_year,
    'selected course row count exceeds catalog counts',
  );
  expect(
    counts.catalog_named_elective_options <=
      catalog.counts.named_elective_option_subjects_in_options_arrays,
    'selected named option count exceeds catalog counts',
  );
}
if (errors.length) {
  console.error(`Validation failed:\n- ${[...new Set(errors)].join('\n- ')}`);
  process.exit(1);
}

// --------------------------------------------------------------------- JSON
const assumptions = [
  'Only 8 approved scopes are seeded: First Year, Computer/CSE, IT, EXTC, Electrical, Mechanical, Civil and AI&ML/AI&DS. All other programmes are omitted from the JSON/SQL seed, and the SQL archives previously seeded programmes outside these scopes.',
  'Semesters 1-8 only; semester 9-10 rows are excluded and noted in programme gaps.',
  'Rows with named options/elective_options are replaced by one mapping per named option; the generic parent slot gets no mapping or bank.',
  'Generic bucket slots with no named subject get no bank: status awaited for theory/elective buckets, excluded for generic lab/project slots.',
  'Labs, projects, internships, seminars, OJT/training, workshops and other non-theory rows are mapping status excluded but still get a draft bank; metadata.quiz_eligible is false when the bank has no official theory occurrence.',
  'Named theory and named elective-option theory rows are mapping status official (migration 0018 enum: official/awaited/excluded/archived); every bank is status draft with required_question_count 50 (migration check requires exactly 50), because this seed contains no questions.',
  'Banks are deduplicated by normalized real course code + normalized title, or normalized title only when the code is missing/placeholder (blank, XXX, parenthesised X, or A/B/C alternatives). The same title with a real code in one programme and no/placeholder code in another therefore forms two banks.',
  'Programme status is published when the programme has any official semester 1-8 rows, otherwise awaited; missing semesters are noted in gaps.',
  'Source title/url/effective_year are the best official values in the catalog for that semester (per-semester source_id in computer-it-fy; primary/shared mapping source elsewhere, excluding not-merged, portal-listing-only, cross-check-only and fetch-failed sources) and for the programme (main branch document where identifiable). Nothing is invented; unavailable values are null.',
  'Electrical semesters 1_groupA/2_groupA map to semesters 1/2 with the group recorded in mapping metadata; Group B is not mapped.',
  'A generic bucket label that names its subject in parentheses (e.g. MDM Bucket (Unit Operations in Food Processing)) uses that named subject as the bank title; title_as_printed is preserved.',
  'Programme-elective/honors pools without a semester assignment and department MDM-bucket offerings that are not core mappings are counted and noted in programme gaps, not mapped.',
  'Credits printed as AU or missing/illegible become credits=null with the printed value preserved in mapping metadata.credits_as_printed.',
  'SQL assumes aliases/branch_codes/gaps/flags/metadata are jsonb, effective_year is text, credits is numeric, and year/semester/sort_order/required_question_count are integers.',
];

const seed = {
  generated_from: 'quiz-data/dbatu-official-catalog.json',
  catalog_title: catalog.title ?? null,
  catalog_checked_on: catalog.checked_on ?? null,
  official_portal: catalog.official_portal ?? null,
  generated_by: 'scripts/generate-dbatu-quiz-seed.mjs',
  assumptions,
  counts: { ...counts, catalog_counts: catalog.counts ?? null },
  quiz_programmes: programmes,
  quiz_subject_banks: banks,
  quiz_subject_mappings: mappings,
};

mkdirSync(dirname(jsonOutPath), { recursive: true });
writeFileSync(jsonOutPath, `${JSON.stringify(seed, null, 2)}\n`);

// ---------------------------------------------------------------------- SQL
const sqlText = (v) => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const sqlJson = (v) => `${sqlText(JSON.stringify(v ?? null))}::jsonb`;
const sqlNum = (v) => (v == null ? 'null' : String(v));

function chunked(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const sql = [];
sql.push(`-- DBATU affiliated B.Tech quiz catalogue seed (generated; do not edit by hand).
-- Generator: scripts/generate-dbatu-quiz-seed.mjs
-- Source: quiz-data/dbatu-official-catalog.json (checked ${catalog.checked_on ?? 'unknown'}; ${catalog.official_portal ?? ''})
-- Programmes: ${counts.programmes} (${counts.programmes_published} published, ${counts.programmes_awaited} awaited)
-- Subject banks: ${counts.subject_banks} (${counts.banks_quiz_eligible} quiz-eligible draft banks, ${counts.banks_excluded_only} excluded-only draft banks; required_question_count is 50 for every bank per migration 0018, see metadata.quiz_eligible)
-- Mappings: ${counts.mappings} (${counts.mappings_official} official, ${counts.mappings_awaited} awaited generic buckets with no bank, ${counts.mappings_excluded} excluded lab/project/non-theory)
-- Semesters 1-8 only; ${counts.rows_excluded_semesters_9_10} semester 9-10 rows excluded. No questions are seeded.
-- Idempotent upserts on natural keys (programme slug, bank canonical_key,
-- mapping programme+year+semester+normalized title_as_printed+course_code+status,
-- matching the migration 0018 unique index). Run after migration 0018.
-- Re-running preserves an admin-published bank status and archived rows.
-- Programmes outside the 8 approved scopes are archived (hidden), not deleted;
-- stale banks/mappings from an older seed are not deleted and stay hidden
-- behind their archived programme and the frontend scope filter.
-- Type assumptions: aliases/branch_codes/gaps/flags/metadata jsonb;
-- effective_year text; credits numeric; year/semester/sort_order/
-- required_question_count integer; other columns text.
begin;

-- Hide every previously seeded programme outside the 8 approved scopes.
update public.quiz_programmes
   set status = 'archived'
 where slug not in (${[...ALLOWED_PROGRAMMES.keys()].map((slug) => `'${slug}'`).join(', ')});
`);

// Programmes
for (const chunk of chunked(programmes, 100)) {
  const values = chunk
    .map(
      (p) =>
        `(${sqlText(p.slug)}, ${sqlText(p.name)}, ${sqlText(p.short_name)}, ${sqlText(p.family)}, ${sqlJson(p.aliases)}, ${sqlJson(p.branch_codes)}, ${sqlText(p.status)}, ${sqlJson(p.gaps)}, ${sqlText(p.source_title)}, ${sqlText(p.source_url)}, ${sqlText(p.effective_year)}, ${sqlNum(p.sort_order)})`,
    )
    .join(',\n    ');
  sql.push(`with src(slug, name, short_name, family, aliases, branch_codes, status, gaps, source_title, source_url, effective_year, sort_order) as (
  values
    ${values}
), updated as (
  update public.quiz_programmes p set
    name = src.name, short_name = src.short_name, family = src.family,
    aliases = src.aliases, branch_codes = src.branch_codes,
    status = case when p.status = 'archived' then p.status else src.status end,
    gaps = src.gaps, source_title = src.source_title, source_url = src.source_url,
    effective_year = src.effective_year, sort_order = src.sort_order
  from src where p.slug = src.slug
  returning p.slug
)
insert into public.quiz_programmes (slug, name, short_name, family, aliases, branch_codes, status, gaps, source_title, source_url, effective_year, sort_order)
select slug, name, short_name, family, aliases, branch_codes, status, gaps, source_title, source_url, effective_year, sort_order
from src
where not exists (select 1 from public.quiz_programmes p where p.slug = src.slug);
`);
}

// Banks
for (const chunk of chunked(banks, 100)) {
  const values = chunk
    .map(
      (b) =>
        `(${sqlText(b.canonical_key)}, ${sqlText(b.title)}, ${sqlText(b.normalized_title)}, ${sqlText(b.course_code)}, ${sqlText(b.category)}, ${sqlText(b.status)}, ${sqlNum(b.required_question_count)}, ${sqlText(b.source_title)}, ${sqlText(b.source_url)}, ${sqlText(b.effective_year)}, ${sqlJson(b.metadata)})`,
    )
    .join(',\n    ');
  sql.push(`with src(canonical_key, title, normalized_title, course_code, category, status, required_question_count, source_title, source_url, effective_year, metadata) as (
  values
    ${values}
), updated as (
  update public.quiz_subject_banks b set
    title = src.title, normalized_title = src.normalized_title,
    course_code = src.course_code, category = src.category,
    status = case when b.status in ('published', 'archived') then b.status else src.status end,
    required_question_count = src.required_question_count,
    source_title = src.source_title, source_url = src.source_url,
    effective_year = src.effective_year, metadata = b.metadata || src.metadata
  from src where b.canonical_key = src.canonical_key
  returning b.canonical_key
)
insert into public.quiz_subject_banks (canonical_key, title, normalized_title, course_code, category, status, required_question_count, source_title, source_url, effective_year, metadata)
select canonical_key, title, normalized_title, course_code, category, status, required_question_count, source_title, source_url, effective_year, metadata
from src
where not exists (select 1 from public.quiz_subject_banks b where b.canonical_key = src.canonical_key);
`);
}

// Mappings (resolve programme_slug / subject_bank_key to ids)
for (const chunk of chunked(mappings, 100)) {
  const values = chunk
    .map(
      (m) =>
        `(${sqlText(m.programme_slug)}, ${sqlText(m.subject_bank_key)}, ${sqlNum(m.year)}, ${sqlNum(m.semester)}, ${sqlText(m.course_code)}, ${sqlText(m.title_as_printed)}, ${sqlText(m.category)}, ${sqlNum(m.credits)}, ${sqlJson(m.flags)}, ${sqlText(m.status)}, ${sqlText(m.source_title)}, ${sqlText(m.source_url)}, ${sqlText(m.effective_year)}, ${sqlNum(m.sort_order)}, ${sqlJson(m.metadata)})`,
    )
    .join(',\n    ');
  sql.push(`with src(programme_slug, subject_bank_key, year, semester, course_code, title_as_printed, category, credits, flags, status, source_title, source_url, effective_year, sort_order, metadata) as (
  values
    ${values}
), resolved as (
  select p.id as programme_id, b.id as subject_bank_id, src.*
  from src
  join public.quiz_programmes p on p.slug = src.programme_slug
  left join public.quiz_subject_banks b on b.canonical_key = src.subject_bank_key
), updated as (
  update public.quiz_subject_mappings m set
    subject_bank_id = r.subject_bank_id, course_code = r.course_code,
    title_as_printed = r.title_as_printed, category = r.category,
    credits = r.credits, flags = r.flags, source_title = r.source_title,
    source_url = r.source_url, effective_year = r.effective_year,
    sort_order = r.sort_order, metadata = m.metadata || r.metadata
  from resolved r
  where m.programme_id = r.programme_id
    and m.year = r.year
    and m.semester = r.semester
    and public.normalize_quiz_text(m.title_as_printed) = public.normalize_quiz_text(r.title_as_printed)
    and coalesce(lower(btrim(m.course_code)), '') = coalesce(lower(btrim(r.course_code)), '')
    and m.status = r.status
  returning m.id
)
insert into public.quiz_subject_mappings (programme_id, subject_bank_id, year, semester, course_code, title_as_printed, category, credits, flags, status, source_title, source_url, effective_year, sort_order, metadata)
select programme_id, subject_bank_id, year, semester, course_code, title_as_printed, category, credits, flags, status, source_title, source_url, effective_year, sort_order, metadata
from resolved r
where not exists (
  select 1 from public.quiz_subject_mappings m
  where m.programme_id = r.programme_id
    and m.year = r.year
    and m.semester = r.semester
    and public.normalize_quiz_text(m.title_as_printed) = public.normalize_quiz_text(r.title_as_printed)
    and coalesce(lower(btrim(m.course_code)), '') = coalesce(lower(btrim(r.course_code)), '')
    and m.status = r.status
);
`);
}

sql.push('commit;\n');
mkdirSync(dirname(sqlOutPath), { recursive: true });
writeFileSync(sqlOutPath, sql.join('\n'));

console.log(JSON.stringify({ counts, json: 'quiz-data/dbatu-seed.json', sql: 'supabase/seeds/0018_dbatu_catalog_seed.sql' }, null, 2));
