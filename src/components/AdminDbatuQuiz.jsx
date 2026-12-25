import { useEffect, useMemo, useRef, useState } from 'react';
import {
  bankPublishState,
  DBATU_QUIZ_PROGRAMME_SLUGS,
  DBATU_QUESTIONS_PER_BANK,
  fetchAllRows,
  isAllowedDbatuProgramme,
  normalizeQuizText,
  parseQuestionImport,
  validateQuestionBank,
} from '../lib/dbatuQuiz.js';

const emptyProgramme = { id: '', slug: '', name: '', short_name: '', family: '', status: 'draft', source_title: '', source_url: '', effective_year: '', sort_order: 0, gaps: '' };
const emptySubject = {
  mapping_id: '', bank_id: '', programme_id: '', year: 1, semester: 1, title: '', course_code: '', category: '',
  credits: '', mapping_status: 'official', bank_status: 'draft', source_title: '', source_url: '', effective_year: '',
};
const emptyQuestion = {
  id: '', subject_bank_id: '', question: '', options: ['', '', '', ''], correct_index: 0,
  explanation: '', difficulty: 'medium', unit: '', status: 'draft', source_title: '', source_url: '', effective_year: '',
};
const slugify = (value) => normalizeQuizText(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);

/**
 * DBATU quiz admin.
 *
 * Existing props are unchanged: supabase, user, setMsg and navigate.
 *
 * Optional props:
 * - accountId: stable admin account id. Defaults to user?.id. Changing it
 *   (or user.id) clears loaded rows, filters and every form before reloading,
 *   so a kept-alive admin screen cannot show or save the previous account's
 *   work. `studyhub:account-changed` / `studyhub:account-switch` window
 *   events (optional detail { userId } or { accountId }) do the same.
 * - resetKey: change to force that reset without an account change.
 * - onCountsChanged(payload): called after each successful reload with
 *   { userId, programmes, mappings, banks, publishedBanks, totalQuestions,
 *   publishedQuestions, draftQuestions, archivedQuestions, attemptsLoaded,
 *   sessionsLoaded }. The same payload is dispatched as the
 *   `studyhub:dbatu-quiz-admin-counts` window event.
 */
export default function AdminDbatuQuiz({
  supabase,
  user,
  setMsg,
  navigate,
  accountId,
  resetKey,
  onCountsChanged,
}) {
  const [tab, setTab] = useState('subjects');
  const [programmes, setProgrammes] = useState([]);
  const [banks, setBanks] = useState([]);
  const [mappings, setMappings] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [bankStats, setBankStats] = useState([]);
  const [attempts, setAttempts] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [search, setSearch] = useState('');
  const [programmeFilter, setProgrammeFilter] = useState('All');
  const [yearFilter, setYearFilter] = useState('All');
  const [semesterFilter, setSemesterFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [difficultyFilter, setDifficultyFilter] = useState('All');
  const [programmeForm, setProgrammeForm] = useState(emptyProgramme);
  const [subjectForm, setSubjectForm] = useState(emptySubject);
  const [questionForm, setQuestionForm] = useState(emptyQuestion);
  const [importBankId, setImportBankId] = useState('');
  const [importText, setImportText] = useState('');
  const [importFilename, setImportFilename] = useState('');
  const [importReplace, setImportReplace] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const generationRef = useRef(0);
  const questionsGenerationRef = useRef(0);
  const busyRef = useRef('');
  const loadAdminQuizRef = useRef(null);
  const accountKey = accountId ?? user?.id ?? '';
  const accountKeyRef = useRef(accountKey);
  accountKeyRef.current = accountKey;
  const previousAccountRef = useRef(accountKey);
  const previousResetKeyRef = useRef(resetKey);
  const notify = (message) => { try { setMsg?.(message); } catch { /* optional */ } };
  const setBusyState = (value) => { busyRef.current = value; setBusy(value); };

  const programmeById = useMemo(() => new Map(programmes.map(p => [p.id, p])), [programmes]);
  const bankById = useMemo(() => new Map(banks.map(b => [b.id, b])), [banks]);
  const questionCounts = useMemo(() => new Map(bankStats.map(row => [row.subject_bank_id, {
    total: Number(row.total_count || 0),
    published: Number(row.published_count || 0),
    draft: Number(row.draft_count || 0),
  }])), [bankStats]);
  const totalQuestionCount = useMemo(() => bankStats.reduce((sum, row) => sum + Number(row.total_count || 0), 0), [bankStats]);
  const publishedQuestionCount = useMemo(() => bankStats.reduce((sum, row) => sum + Number(row.published_count || 0), 0), [bankStats]);
  const draftQuestionCount = useMemo(() => bankStats.reduce((sum, row) => sum + Number(row.draft_count || 0), 0), [bankStats]);
  const archivedQuestionCount = Math.max(0, totalQuestionCount - publishedQuestionCount - draftQuestionCount);
  const mappingsByBank = useMemo(() => {
    const map = new Map();
    for (const mapping of mappings) {
      if (!mapping.subject_bank_id) continue;
      if (!map.has(mapping.subject_bank_id)) map.set(mapping.subject_bank_id, []);
      map.get(mapping.subject_bank_id).push(mapping);
    }
    return map;
  }, [mappings]);

  async function loadQuestions(
    bankId = questionForm.subject_bank_id,
    queryText = search,
    difficulty = difficultyFilter,
    status = statusFilter,
    generation = generationRef.current,
  ) {
    if (!supabase) return;
    const request = questionsGenerationRef.current + 1;
    questionsGenerationRef.current = request;
    let query = supabase.from('quiz_questions').select('*')
      .not('subject_bank_id', 'is', null)
      .order('created_at', { ascending: true })
      .limit(200);
    if (bankId) query = query.eq('subject_bank_id', bankId);
    const trimmed = String(queryText || '').trim();
    if (trimmed) query = query.ilike('question', `%${trimmed.replace(/[%_\\]/g, '\\$&')}%`);
    if (difficulty !== 'All') query = query.eq('difficulty', difficulty);
    if (['draft', 'published', 'archived'].includes(status)) query = query.eq('status', status);
    const { data, error } = await query;
    if (request !== questionsGenerationRef.current || generation !== generationRef.current) return;
    if (error) { notify(`Could not load questions. (Admin detail: ${error.message})`); return; }
    setQuestions(data || []);
  }

  async function loadAdminQuiz({ reloadQuestions = false } = {}) {
    if (!supabase) return;
    const generation = generationRef.current;
    const owner = accountKey;
    setLoading(true);
    try {
      const [programmeRows, bankRows, mappingRows, statsResult, attemptResult, sessionResult] = await Promise.all([
        fetchAllRows(supabase, 'quiz_programmes', '*', 'sort_order'),
        fetchAllRows(supabase, 'quiz_subject_banks', '*', 'title'),
        fetchAllRows(supabase, 'quiz_subject_mappings', '*', 'sort_order'),
        supabase.rpc('admin_quiz_bank_stats'),
        supabase.from('quiz_attempts').select('id,programme_id,subject_bank_id,subject,semester,score,total,created_at').order('created_at', { ascending: false }).limit(200),
        supabase.from('quiz_sessions').select('id,programme_id,started_at').order('started_at', { ascending: false }).limit(200),
      ]);
      if (statsResult.error) throw statsResult.error;
      if (attemptResult.error) throw attemptResult.error;
      if (sessionResult.error) throw sessionResult.error;
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      const allowedProgrammes = programmeRows.filter(isAllowedDbatuProgramme)
        .sort((a, b) => DBATU_QUIZ_PROGRAMME_SLUGS.indexOf(a.slug) - DBATU_QUIZ_PROGRAMME_SLUGS.indexOf(b.slug));
      const allowedProgrammeIds = new Set(allowedProgrammes.map(p => p.id));
      const allowedMappings = mappingRows.filter(m => allowedProgrammeIds.has(m.programme_id));
      const allowedBankIds = new Set(allowedMappings.map(m => m.subject_bank_id).filter(Boolean));
      const allowedBanks = bankRows.filter(bank => allowedBankIds.has(bank.id));
      const allowedStats = (statsResult.data || []).filter(row => allowedBankIds.has(row.subject_bank_id));
      const allowedAttempts = (attemptResult.data || []).filter(row => !row.programme_id || allowedProgrammeIds.has(row.programme_id));
      const allowedSessions = (sessionResult.data || []).filter(row => !row.programme_id || allowedProgrammeIds.has(row.programme_id));
      setProgrammes(allowedProgrammes);
      setBanks(allowedBanks);
      setMappings(allowedMappings);
      setBankStats(allowedStats);
      setAttempts(allowedAttempts);
      setSessions(allowedSessions);
      setSubjectForm(current => ({ ...current, programme_id: allowedProgrammeIds.has(current.programme_id) ? current.programme_id : (allowedProgrammes[0]?.id || '') }));
      const firstBankId = allowedBankIds.has(questionForm.subject_bank_id) ? questionForm.subject_bank_id : (allowedBanks[0]?.id || '');
      setQuestionForm(current => ({ ...current, subject_bank_id: allowedBankIds.has(current.subject_bank_id) ? current.subject_bank_id : firstBankId }));
      setImportBankId(current => allowedBankIds.has(current) ? current : (allowedBanks[0]?.id || ''));
      const countsPayload = {
        userId: owner,
        accountId: owner,
        programmes: allowedProgrammes.length,
        mappings: allowedMappings.length,
        banks: allowedBanks.length,
        publishedBanks: allowedBanks.filter(bank => bank.status === 'published').length,
        totalQuestions: allowedStats.reduce((sum, row) => sum + Number(row.total_count || 0), 0),
        publishedQuestions: allowedStats.reduce((sum, row) => sum + Number(row.published_count || 0), 0),
        draftQuestions: allowedStats.reduce((sum, row) => sum + Number(row.draft_count || 0), 0),
        archivedQuestions: Math.max(0, allowedStats.reduce((sum, row) => sum + Number(row.total_count || 0) - Number(row.published_count || 0) - Number(row.draft_count || 0), 0)),
        attemptsLoaded: allowedAttempts.length,
        sessionsLoaded: allowedSessions.length,
      };
      try {
        const returned = onCountsChanged?.(countsPayload);
        if (returned && typeof returned.catch === 'function') returned.catch(() => {});
        window.dispatchEvent(new window.CustomEvent('studyhub:dbatu-quiz-admin-counts', { detail: countsPayload }));
      } catch { /* counts listeners are optional */ }
      if (reloadQuestions || tab === 'questions') {
        await loadQuestions(firstBankId, search, difficultyFilter, statusFilter, generation);
      }
    } catch (error) {
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      console.error('[StudyHub Admin DBATU Quiz]', error);
      notify(`DBATU quiz admin could not load. Run migration 0018 and catalogue seed. (Admin detail: ${error.message || error})`);
    } finally {
      if (generation === generationRef.current && owner === accountKeyRef.current) setLoading(false);
    }
  }

  loadAdminQuizRef.current = loadAdminQuiz;

  function resetForAccountSwitch() {
    generationRef.current += 1;
    questionsGenerationRef.current += 1;
    setBusyState('');
    setTab('subjects');
    setProgrammes([]);
    setBanks([]);
    setMappings([]);
    setQuestions([]);
    setBankStats([]);
    setAttempts([]);
    setSessions([]);
    setSearch('');
    setProgrammeFilter('All');
    setYearFilter('All');
    setSemesterFilter('All');
    setStatusFilter('All');
    setDifficultyFilter('All');
    setProgrammeForm(emptyProgramme);
    setSubjectForm(emptySubject);
    setQuestionForm(emptyQuestion);
    setImportBankId('');
    setImportText('');
    setImportFilename('');
    setImportReplace(false);
    setImportPreview(null);
    return generationRef.current;
  }

  useEffect(() => {
    if (previousAccountRef.current === accountKey) {
      loadAdminQuiz();
      return;
    }
    previousAccountRef.current = accountKey;
    resetForAccountSwitch();
    setLoading(Boolean(accountKey));
    if (accountKey) loadAdminQuizRef.current?.();
    // Reload helpers intentionally read current props/state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey, supabase]);

  useEffect(() => {
    if (previousResetKeyRef.current === resetKey) return;
    previousResetKeyRef.current = resetKey;
    resetForAccountSwitch();
    setLoading(Boolean(accountKeyRef.current));
    if (accountKeyRef.current) loadAdminQuizRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    const onAccountEvent = (event) => {
      const detail = event?.detail || {};
      const nextAccount = detail.accountId ?? detail.userId ?? detail.id;
      resetForAccountSwitch();
      if (!nextAccount || String(nextAccount) === String(accountKeyRef.current)) {
        setLoading(Boolean(accountKeyRef.current));
        if (accountKeyRef.current) loadAdminQuizRef.current?.();
      } else {
        setLoading(true);
      }
    };
    window.addEventListener('studyhub:account-changed', onAccountEvent);
    window.addEventListener('studyhub:account-switch', onAccountEvent);
    return () => {
      window.removeEventListener('studyhub:account-changed', onAccountEvent);
      window.removeEventListener('studyhub:account-switch', onAccountEvent);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Status values mean different things per tab; drop a filter that the new
  // tab cannot represent instead of silently showing an empty list.
  const statusOptionsByTab = {
    subjects: ['published', 'draft', 'awaited', 'official', 'excluded', 'archived'],
    questions: ['published', 'draft', 'archived'],
    import: ['published', 'draft', 'awaited', 'archived'],
    programmes: ['published', 'draft', 'awaited', 'archived'],
    quizzes: [],
  };
  useEffect(() => {
    if (statusFilter !== 'All' && !statusOptionsByTab[tab]?.includes(statusFilter)) setStatusFilter('All');
    // statusOptionsByTab is derived from the tab name only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (tab !== 'questions') return undefined;
    const timer = window.setTimeout(() => {
      loadQuestions(questionForm.subject_bank_id, search, difficultyFilter, statusFilter);
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, questionForm.subject_bank_id, search, difficultyFilter, statusFilter]);

  const queryText = search.trim().toLowerCase();
  const matchesSearch = (text) => !queryText || String(text || '').toLowerCase().includes(queryText);
  const matchesProgrammeYearSemester = (programmeId, year, semester) => (
    (programmeFilter === 'All' || programmeId === programmeFilter)
    && (yearFilter === 'All' || Number(year) === Number(yearFilter))
    && (semesterFilter === 'All' || Number(semester) === Number(semesterFilter))
  );
  const bankMatchesFilters = (bank) => {
    if (!bank) return false;
    const bankMappings = mappingsByBank.get(bank.id) || [];
    return matchesSearch(`${bank.title} ${bank.course_code || ''} ${bank.status || ''} ${bankMappings.map(m => `${m.title_as_printed} ${programmeById.get(m.programme_id)?.name || ''}`).join(' ')}`)
      && (statusFilter === 'All' || bank.status === statusFilter)
      && bankMappings.some(m => matchesProgrammeYearSemester(m.programme_id, m.year, m.semester));
  };

  // Year/semester do not apply to a programme itself, so they are disabled
  // on that tab and ignored here rather than hiding every programme.
  const filteredProgrammes = programmes.filter(p => matchesSearch(`${p.name} ${p.slug} ${p.family || ''} ${p.status || ''}`)
    && (programmeFilter === 'All' || p.id === programmeFilter)
    && (statusFilter === 'All' || p.status === statusFilter));
  const filteredMappings = mappings.filter(m => {
    const bank = bankById.get(m.subject_bank_id);
    return matchesSearch(`${m.title_as_printed} ${m.course_code || ''} ${programmeById.get(m.programme_id)?.name || ''} ${bank?.title || ''}`)
      && matchesProgrammeYearSemester(m.programme_id, m.year, m.semester)
      // Subject status filter matches either side: "official" is a mapping
      // status, "published/draft" are bank statuses.
      && (statusFilter === 'All' || m.status === statusFilter || bank?.status === statusFilter);
  });
  const filteredQuestions = questions.filter(q => {
    const bank = bankById.get(q.subject_bank_id);
    const bankMappings = mappingsByBank.get(q.subject_bank_id) || [];
    return matchesSearch(`${q.question} ${bank?.title || ''} ${q.unit || ''}`)
      // A shared bank can be mapped to several programmes/semesters; match
      // if any mapping matches, not just the first one found.
      && (!bankMappings.length
        ? programmeFilter === 'All' && yearFilter === 'All' && semesterFilter === 'All'
        : bankMappings.some(m => matchesProgrammeYearSemester(m.programme_id, m.year, m.semester)))
      && (statusFilter === 'All' || (q.status || (q.published ? 'published' : 'draft')) === statusFilter)
      && (difficultyFilter === 'All' || q.difficulty === difficultyFilter);
  });
  const filteredImportBanks = banks.filter(bankMatchesFilters);
  const filteredQuestionBanks = banks.filter(bank => (mappingsByBank.get(bank.id) || [])
    .some(m => matchesProgrammeYearSemester(m.programme_id, m.year, m.semester)));
  const filteredAttempts = attempts.filter(attempt => {
    const year = attempt.semester ? Math.ceil(Number(attempt.semester) / 2) : '';
    return matchesSearch(`${attempt.subject || ''} ${bankById.get(attempt.subject_bank_id)?.title || ''} ${programmeById.get(attempt.programme_id)?.name || ''}`)
      && matchesProgrammeYearSemester(attempt.programme_id, year, attempt.semester);
  });
  const filteredSessions = sessions.filter(session => programmeFilter === 'All' || session.programme_id === programmeFilter);

  async function saveProgramme(e) {
    e.preventDefault();
    if (busyRef.current) return;
    const slug = slugify(programmeForm.slug || programmeForm.name);
    if (!DBATU_QUIZ_PROGRAMME_SLUGS.includes(slug)) {
      notify('Only the 8 approved DBATU scopes can be managed: First Year, Computer/CSE, IT, EXTC, Electrical, Mechanical, Civil and AI & ML / AI & DS.');
      return;
    }
    setBusyState('programme');
    const row = {
      slug,
      name: programmeForm.name.trim(),
      short_name: programmeForm.short_name.trim() || null,
      family: programmeForm.family.trim() || null,
      status: programmeForm.status,
      source_title: programmeForm.source_title.trim() || null,
      source_url: programmeForm.source_url.trim() || null,
      effective_year: programmeForm.effective_year.trim() || null,
      sort_order: Number(programmeForm.sort_order) || 0,
      gaps: programmeForm.gaps.split('\n').map(v => v.trim()).filter(Boolean),
    };
    const query = programmeForm.id
      ? supabase.from('quiz_programmes').update(row).eq('id', programmeForm.id)
      : supabase.from('quiz_programmes').insert(row);
    const { error } = await query;
    setBusyState('');
    if (error) { notify(`Could not save department. (Admin detail: ${error.message})`); return; }
    setProgrammeForm(emptyProgramme);
    notify('✅ Department/programme saved.');
    loadAdminQuiz();
  }

  async function deleteProgramme(programme) {
    if (busyRef.current) return;
    if (!window.confirm(`Delete ${programme.name}? Subject mappings for it will also be removed.`)) return;
    const { error } = await supabase.from('quiz_programmes').delete().eq('id', programme.id);
    if (error) { notify(`Could not delete department. (Admin detail: ${error.message})`); return; }
    notify('Department deleted.');
    loadAdminQuiz();
  }

  async function saveSubject(e) {
    e.preventDefault();
    if (busyRef.current) return;
    if (Number(subjectForm.year) !== Math.ceil(Number(subjectForm.semester) / 2)) {
      notify('Year and semester do not match. Year 1 = Sem 1–2, Year 2 = Sem 3–4, Year 3 = Sem 5–6, Year 4 = Sem 7–8.');
      return;
    }
    if (subjectForm.mapping_status !== 'awaited' && subjectForm.bank_status === 'published') {
      const publishState = bankPublishState(questionCounts.get(subjectForm.bank_id) || {});
      if (!subjectForm.bank_id || !publishState.canPublish) {
        notify(`${publishState.reason} Save as draft first, finish the 50 published questions, then publish. Nothing was saved.`);
        return;
      }
    }
    setBusyState('subject');
    try {
      let bankId = subjectForm.bank_id || null;
      if (subjectForm.mapping_status !== 'awaited') {
        const canonicalKey = `${slugify(subjectForm.course_code || 'no-code')}|${slugify(subjectForm.title)}`;
        const bankRow = {
          canonical_key: canonicalKey,
          title: subjectForm.title.trim(),
          normalized_title: normalizeQuizText(subjectForm.title),
          course_code: subjectForm.course_code.trim() || null,
          category: subjectForm.category.trim() || null,
          required_question_count: DBATU_QUESTIONS_PER_BANK,
          source_title: subjectForm.source_title.trim() || null,
          source_url: subjectForm.source_url.trim() || null,
          effective_year: subjectForm.effective_year.trim() || null,
        };
        if (bankId) {
          const { error } = await supabase.from('quiz_subject_banks').update(bankRow).eq('id', bankId);
          if (error) throw error;
        } else {
          const { data, error } = await supabase.from('quiz_subject_banks')
            .upsert(bankRow, { onConflict: 'canonical_key' }).select('id').single();
          if (error) throw error;
          bankId = data.id;
        }
        if (subjectForm.bank_status === 'published') {
          const { error } = await supabase.rpc('admin_set_subject_bank_status', { p_subject_bank_id: bankId, p_status: 'published' });
          if (error) throw error;
        } else if (bankId) {
          const { error } = await supabase.rpc('admin_set_subject_bank_status', { p_subject_bank_id: bankId, p_status: subjectForm.bank_status });
          if (error) throw error;
        }
      }
      const mappingRow = {
        programme_id: subjectForm.programme_id,
        subject_bank_id: subjectForm.mapping_status === 'awaited' ? null : bankId,
        year: Number(subjectForm.year),
        semester: Number(subjectForm.semester),
        course_code: subjectForm.course_code.trim() || null,
        title_as_printed: subjectForm.title.trim(),
        category: subjectForm.category.trim() || null,
        credits: subjectForm.credits === '' ? null : Number(subjectForm.credits),
        status: subjectForm.mapping_status,
        source_title: subjectForm.source_title.trim() || null,
        source_url: subjectForm.source_url.trim() || null,
        effective_year: subjectForm.effective_year.trim() || null,
      };
      const query = subjectForm.mapping_id
        ? supabase.from('quiz_subject_mappings').update(mappingRow).eq('id', subjectForm.mapping_id)
        : supabase.from('quiz_subject_mappings').insert(mappingRow);
      const { error } = await query;
      if (error) throw error;
      setSubjectForm({ ...emptySubject, programme_id: subjectForm.programme_id });
      notify('✅ Subject mapping saved. Publishing needs exactly 50 published questions, verified by the server.');
      loadAdminQuiz();
    } catch (error) {
      notify(`Could not save subject. (Admin detail: ${error.message || error})`);
    } finally {
      setBusyState('');
    }
  }

  async function deleteMapping(mapping) {
    if (busyRef.current) return;
    if (!window.confirm(`Remove mapping for ${mapping.title_as_printed}? The shared question bank will stay.`)) return;
    const { error } = await supabase.from('quiz_subject_mappings').delete().eq('id', mapping.id);
    if (error) { notify(`Could not remove subject mapping. (Admin detail: ${error.message})`); return; }
    notify('Subject mapping removed.');
    loadAdminQuiz();
  }

  async function setBankStatus(bank, status) {
    if (busyRef.current) return;
    if (status === 'published') {
      const publishState = bankPublishState(questionCounts.get(bank.id) || {});
      if (!publishState.canPublish) { notify(publishState.reason); return; }
    }
    setBusyState(`bank:${bank.id}`);
    const { error } = await supabase.rpc('admin_set_subject_bank_status', { p_subject_bank_id: bank.id, p_status: status });
    setBusyState('');
    if (error) { notify(`Could not change subject status. Exactly 50 published, valid questions are required to publish. (Admin detail: ${error.message})`); return; }
    notify(`✅ ${bank.title} is now ${status}.`);
    loadAdminQuiz();
  }

  async function saveQuestion(e) {
    e.preventDefault();
    if (busyRef.current) return;
    const options = questionForm.options.map(v => v.trim());
    if (options.some(v => !v) || new Set(options.map(normalizeQuizText)).size !== 4) {
      notify('Exactly 4 different non-empty options are required.');
      return;
    }
    if (!questionForm.explanation.trim() || !questionForm.unit.trim()) {
      notify('Explanation and syllabus unit are required.');
      return;
    }
    const bank = bankById.get(questionForm.subject_bank_id);
    const mapping = mappings.find(m => m.subject_bank_id === questionForm.subject_bank_id);
    const row = {
      subject_bank_id: questionForm.subject_bank_id,
      mapping_id: mapping?.id || null,
      department: programmeById.get(mapping?.programme_id)?.slug || 'DBATU',
      subject: bank?.title || 'DBATU Subject',
      board: 'DBATU',
      semester: mapping?.semester || null,
      question: questionForm.question.trim(),
      normalized_question: normalizeQuizText(questionForm.question),
      options,
      correct_index: Number(questionForm.correct_index),
      explanation: questionForm.explanation.trim(),
      difficulty: questionForm.difficulty,
      unit: questionForm.unit.trim(),
      status: questionForm.status,
      published: questionForm.status === 'published',
      source_title: questionForm.source_title.trim() || bank?.source_title || null,
      source_url: questionForm.source_url.trim() || bank?.source_url || null,
      effective_year: questionForm.effective_year.trim() || bank?.effective_year || null,
      is_sample: false,
    };
    setBusyState('question');
    const query = questionForm.id
      ? supabase.from('quiz_questions').update(row).eq('id', questionForm.id)
      : supabase.from('quiz_questions').insert({ ...row, created_by: user?.id || accountKey });
    const { error } = await query;
    setBusyState('');
    if (error) { notify(`Could not save question. (Admin detail: ${error.message})`); return; }
    setQuestionForm({ ...emptyQuestion, subject_bank_id: questionForm.subject_bank_id });
    notify('✅ Question saved.');
    loadAdminQuiz({ reloadQuestions: true });
  }

  async function deleteQuestion(question) {
    if (busyRef.current) return;
    if (!window.confirm('Delete this question? A published subject must first be unpublished if this would break the exactly-50 rule.')) return;
    const { error } = await supabase.from('quiz_questions').delete().eq('id', question.id);
    if (error) { notify(`Could not delete question. (Admin detail: ${error.message})`); return; }
    notify('Question deleted.');
    loadAdminQuiz({ reloadQuestions: true });
  }

  function previewImport() {
    try {
      const parsed = parseQuestionImport(importText, importFilename);
      const validation = validateQuestionBank(parsed);
      setImportPreview({ questions: parsed, ...validation });
      notify(validation.valid
        ? `✅ Import preview valid: exactly 50 questions (${validation.difficulties.easy} easy, ${validation.difficulties.medium} medium, ${validation.difficulties.hard} hard).`
        : `Import is not valid yet. ${validation.errors[0]}`);
    } catch (error) {
      setImportPreview(null);
      notify(`Could not read import file. ${error.message}`);
    }
  }

  async function runImport() {
    if (!importBankId || !importPreview?.valid || busyRef.current) return;
    if (importReplace && !window.confirm('Replace all existing questions in this subject bank with the imported exactly-50 set?')) return;
    setBusyState('import');
    const { error } = await supabase.rpc('admin_import_quiz_questions', {
      p_subject_bank_id: importBankId,
      p_questions: importPreview.questions,
      p_replace: importReplace,
    });
    setBusyState('');
    if (error) { notify(`Import failed. Nothing was partially imported. (Admin detail: ${error.message})`); return; }
    notify('✅ Exactly 50 questions imported as draft. Review, then publish the subject.');
    setImportPreview(null);
    loadAdminQuiz({ reloadQuestions: true });
  }

  async function deleteAttempt(attempt) {
    if (busyRef.current) return;
    if (!window.confirm('Delete this quiz attempt record?')) return;
    const { error } = await supabase.from('quiz_attempts').delete().eq('id', attempt.id);
    if (error) { notify(`Could not delete attempt. (Admin detail: ${error.message})`); return; }
    notify('Attempt deleted.');
    loadAdminQuiz();
  }

  const inputClass = 'w-full min-w-0 border border-violet-100 rounded-full px-4 py-2.5 font-semibold bg-white';
  const labelClass = 'block text-sm font-extrabold text-violet-950';

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mt-4">
        <h3 className="text-2xl font-black">🎯 DBATU Quiz Admin</h3>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{programmes.length} approved programmes</span>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{mappings.length} subject mappings</span>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{banks.length} subject banks ({banks.filter(b => b.status === 'published').length} published)</span>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{publishedQuestionCount.toLocaleString('en-IN')} published questions</span>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{totalQuestionCount.toLocaleString('en-IN')} questions all statuses ({draftQuestionCount.toLocaleString('en-IN')} draft · {archivedQuestionCount.toLocaleString('en-IN')} archived)</span>
        <button onClick={() => loadAdminQuiz()} className="ml-auto px-4 py-2 rounded-full bg-white border border-violet-200 font-extrabold text-sm">↻ Refresh</button>
        <button onClick={() => navigate?.('quiz')} className="px-4 py-2 rounded-full bg-violet-700 text-white font-extrabold text-sm">Preview Quiz</button>
      </div>
      <p className="mt-3 bg-violet-50 border border-violet-100 text-violet-950 rounded-3xl p-4 text-sm font-semibold">
        Official DBATU mapping only. A subject bank can publish only with exactly 50 published, valid MCQs (4 options each, correct answer, explanation, unit and easy/medium/hard mix); extra draft/archived questions do not count toward the 50. Students receive 20 random questions through secure server grading.
      </p>
      {loading && <p className="mt-4 bg-white rounded-3xl p-5 shadow-soft font-bold">Loading DBATU quiz admin…</p>}

      <div className="flex flex-wrap gap-2 mt-4">
        {[['subjects', 'Subjects'], ['questions', 'Questions'], ['import', 'Import 50'], ['programmes', 'Departments'], ['quizzes', 'Quizzes / Attempts']].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} className={`px-4 py-2.5 rounded-full font-black text-sm ${tab === key ? 'bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white' : 'bg-white border border-violet-100 text-violet-900'}`}>{label}</button>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-4 min-w-0">
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 Search…" aria-label="Search DBATU quiz admin" className="col-span-2 sm:col-span-1 flex-1 min-w-0 border border-violet-100 rounded-full px-5 py-2.5 bg-white font-semibold" />
        <select aria-label="Filter programme" value={programmeFilter} onChange={e => setProgrammeFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white">
          <option value="All">All Departments</option>
          {programmes.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="Filter year" disabled={tab === 'programmes'} title={tab === 'programmes' ? 'Year does not apply to departments' : undefined} value={yearFilter} onChange={e => setYearFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white disabled:opacity-40">
          <option value="All">Year: All</option>{[1, 2, 3, 4].map(y => <option key={y} value={y}>Year {y}</option>)}
        </select>
        <select aria-label="Filter semester" disabled={tab === 'programmes'} title={tab === 'programmes' ? 'Semester does not apply to departments' : undefined} value={semesterFilter} onChange={e => setSemesterFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white disabled:opacity-40">
          <option value="All">Semester: All</option>{[1, 2, 3, 4, 5, 6, 7, 8].map(s => <option key={s} value={s}>Semester {s}</option>)}
        </select>
        <select aria-label="Filter status" disabled={tab === 'quizzes'} title={tab === 'quizzes' ? 'Attempts and sessions have no status filter' : tab === 'subjects' ? 'Matches mapping status or question-bank status' : undefined} value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white disabled:opacity-40">
          <option value="All">Status: All</option>
          {(statusOptionsByTab[tab] || []).map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        {tab === 'questions' && (
          <select aria-label="Filter difficulty" value={difficultyFilter} onChange={e => setDifficultyFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white">
            <option value="All">Difficulty: All</option>{['easy', 'medium', 'hard'].map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        )}
      </div>

      {tab === 'programmes' && (<>
        <form onSubmit={saveProgramme} className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4 grid sm:grid-cols-2 gap-3">
          <h4 className="font-black text-lg sm:col-span-2">{programmeForm.id ? 'Edit Department / Programme' : 'Add Department / Programme'}</h4>
          <label className={labelClass}>Name<input required value={programmeForm.name} onChange={e => setProgrammeForm({ ...programmeForm, name: e.target.value, slug: programmeForm.slug || DBATU_QUIZ_PROGRAMME_SLUGS[0] })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Scope<select required value={programmeForm.slug || DBATU_QUIZ_PROGRAMME_SLUGS[0]} onChange={e => setProgrammeForm({ ...programmeForm, slug: e.target.value })} className={`${inputClass} mt-1`}>{DBATU_QUIZ_PROGRAMME_SLUGS.map(slug => <option key={slug} value={slug}>{slug}</option>)}</select></label>
          <label className={labelClass}>Short name<input value={programmeForm.short_name} onChange={e => setProgrammeForm({ ...programmeForm, short_name: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Family<input value={programmeForm.family} onChange={e => setProgrammeForm({ ...programmeForm, family: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Status<select value={programmeForm.status} onChange={e => setProgrammeForm({ ...programmeForm, status: e.target.value })} className={`${inputClass} mt-1`}>{['draft', 'published', 'awaited', 'archived'].map(s => <option key={s}>{s}</option>)}</select></label>
          <label className={labelClass}>Effective year<input value={programmeForm.effective_year} onChange={e => setProgrammeForm({ ...programmeForm, effective_year: e.target.value })} placeholder="2025-2026" className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Official source title<input value={programmeForm.source_title} onChange={e => setProgrammeForm({ ...programmeForm, source_title: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Official source URL<input type="url" value={programmeForm.source_url} onChange={e => setProgrammeForm({ ...programmeForm, source_url: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={`${labelClass} sm:col-span-2`}>Official syllabus gaps (one per line)<textarea rows={3} value={programmeForm.gaps} onChange={e => setProgrammeForm({ ...programmeForm, gaps: e.target.value })} className="w-full border border-violet-100 rounded-2xl px-4 py-3 mt-1 font-semibold" /></label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button disabled={!!busy} className="bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-7 py-3 rounded-full font-black disabled:opacity-40">Save Department →</button>
            {programmeForm.id && <button type="button" onClick={() => setProgrammeForm(emptyProgramme)} className="px-6 py-3 rounded-full bg-slate-100 font-extrabold">Cancel</button>}
          </div>
        </form>
        <p className="text-sm font-bold text-slate-500 mt-4">Showing {Math.min(filteredProgrammes.length, 100)} of {filteredProgrammes.length} approved programmes</p>
        <div className="space-y-3 mt-3">
          {!filteredProgrammes.length && <p className="bg-white rounded-3xl p-5 shadow-soft text-slate-500">No programme matches these filters.</p>}
          {filteredProgrammes.slice(0, 100).map(p => (
            <div key={p.id} className="bg-white rounded-3xl p-4 shadow-soft">
              <div className="flex flex-wrap gap-2 text-xs font-black"><span className="px-2.5 py-1 rounded-full bg-violet-100">{p.status}</span><span className="px-2.5 py-1 rounded-full bg-slate-100">{p.slug}</span></div>
              <b className="block mt-2">{p.name}</b>
              <p className="text-sm text-slate-500">{[p.family, p.effective_year, p.source_title].filter(Boolean).join(' · ')}</p>
              <div className="flex flex-wrap gap-2 mt-3">
                <button onClick={() => setProgrammeForm({ ...emptyProgramme, ...p, gaps: (p.gaps || []).join('\n') })} className="px-4 py-2 rounded-full bg-violet-100 font-extrabold text-sm">✏️ Edit</button>
                <button onClick={() => deleteProgramme(p)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">🗑️ Delete</button>
              </div>
            </div>
          ))}
        </div>
      </>)}

      {tab === 'subjects' && (<>
        <form onSubmit={saveSubject} className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4 grid sm:grid-cols-2 gap-3">
          <h4 className="font-black text-lg sm:col-span-2">{subjectForm.mapping_id ? 'Edit Subject Mapping' : 'Add Official Subject Mapping'}</h4>
          <label className={labelClass}>Department<select required value={subjectForm.programme_id} onChange={e => setSubjectForm({ ...subjectForm, programme_id: e.target.value })} className={`${inputClass} mt-1`}>{programmes.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label className={labelClass}>Subject title as printed<input required value={subjectForm.title} onChange={e => setSubjectForm({ ...subjectForm, title: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Year<select value={subjectForm.year} onChange={e => { const year = Number(e.target.value); setSubjectForm({ ...subjectForm, year, semester: (year - 1) * 2 + 1 }); }} className={`${inputClass} mt-1`}>{[1, 2, 3, 4].map(y => <option key={y} value={y}>Year {y}</option>)}</select></label>
          <label className={labelClass}>Semester<select value={subjectForm.semester} onChange={e => { const semester = Number(e.target.value); setSubjectForm({ ...subjectForm, semester, year: Math.ceil(semester / 2) }); }} className={`${inputClass} mt-1`}>{[1, 2, 3, 4, 5, 6, 7, 8].map(s => <option key={s} value={s}>Semester {s}</option>)}</select></label>
          <label className={labelClass}>Course code<input value={subjectForm.course_code} onChange={e => setSubjectForm({ ...subjectForm, course_code: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Category<input value={subjectForm.category} onChange={e => setSubjectForm({ ...subjectForm, category: e.target.value })} placeholder="PCC / BSC / PEC…" className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Credits<input type="number" min="0" step="0.5" value={subjectForm.credits} onChange={e => setSubjectForm({ ...subjectForm, credits: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Mapping status<select value={subjectForm.mapping_status} onChange={e => setSubjectForm({ ...subjectForm, mapping_status: e.target.value })} className={`${inputClass} mt-1`}>{['official', 'awaited', 'excluded', 'archived'].map(s => <option key={s}>{s}</option>)}</select></label>
          <label className={labelClass}>Question bank status<select value={subjectForm.bank_status} onChange={e => setSubjectForm({ ...subjectForm, bank_status: e.target.value })} className={`${inputClass} mt-1`}>{['draft', 'published', 'awaited', 'archived'].map(s => <option key={s} disabled={s === 'published' && subjectForm.mapping_status !== 'awaited' && !bankPublishState(questionCounts.get(subjectForm.bank_id) || {}).canPublish}>{s}{s === 'published' && subjectForm.mapping_status !== 'awaited' && !bankPublishState(questionCounts.get(subjectForm.bank_id) || {}).canPublish ? ` (needs 50 published; ${questionCounts.get(subjectForm.bank_id)?.published || 0}/50)` : ''}</option>)}</select>{subjectForm.mapping_status !== 'awaited' && !bankPublishState(questionCounts.get(subjectForm.bank_id) || {}).canPublish && <span className="block text-xs font-semibold text-slate-500 mt-1">{bankPublishState(questionCounts.get(subjectForm.bank_id) || {}).reason}</span>}</label>
          <label className={labelClass}>Effective year<input value={subjectForm.effective_year} onChange={e => setSubjectForm({ ...subjectForm, effective_year: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Official source title<input value={subjectForm.source_title} onChange={e => setSubjectForm({ ...subjectForm, source_title: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <label className={labelClass}>Official source URL<input type="url" value={subjectForm.source_url} onChange={e => setSubjectForm({ ...subjectForm, source_url: e.target.value })} className={`${inputClass} mt-1`} /></label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button disabled={!!busy} className="bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-7 py-3 rounded-full font-black disabled:opacity-40">Save Subject →</button>
            {subjectForm.mapping_id && <button type="button" onClick={() => setSubjectForm({ ...emptySubject, programme_id: subjectForm.programme_id })} className="px-6 py-3 rounded-full bg-slate-100 font-extrabold">Cancel</button>}
          </div>
        </form>
        <p className="text-sm font-bold text-slate-500 mt-4">Showing {Math.min(filteredMappings.length, 100)} of {filteredMappings.length} subject mappings</p>
        <div className="space-y-3 mt-3">
          {filteredMappings.slice(0, 100).map(mapping => {
            const bank = bankById.get(mapping.subject_bank_id);
            const counts = questionCounts.get(mapping.subject_bank_id) || { total: 0, published: 0, draft: 0 };
            const publishState = bankPublishState(counts);
            return (
              <div key={mapping.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0">
                <div className="flex flex-wrap gap-2 text-xs font-black">
                  <span className="px-2.5 py-1 rounded-full bg-violet-100">{programmeById.get(mapping.programme_id)?.name || 'Department'}</span>
                  <span className="px-2.5 py-1 rounded-full bg-slate-100">Year {mapping.year} · Sem {mapping.semester}</span>
                  <span className="px-2.5 py-1 rounded-full bg-amber-100">{mapping.status}</span>
                  {bank && <span className={`px-2.5 py-1 rounded-full ${bank.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-pink-100 text-pink-700'}`}>{bank.status} · {counts.published}/50 published · {counts.draft || 0} draft · {publishState.archived} archived · {counts.total} total</span>}
                </div>
                <b className="block mt-2 break-words">{mapping.title_as_printed}</b>
                <p className="text-sm text-slate-500 break-words">{[mapping.course_code, mapping.category, mapping.effective_year, mapping.source_title].filter(Boolean).join(' · ')}</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <button onClick={() => setSubjectForm({
                    mapping_id: mapping.id, bank_id: bank?.id || '', programme_id: mapping.programme_id, year: mapping.year, semester: mapping.semester,
                    title: mapping.title_as_printed, course_code: mapping.course_code || '', category: mapping.category || '', credits: mapping.credits ?? '',
                    mapping_status: mapping.status, bank_status: bank?.status || 'draft', source_title: mapping.source_title || '', source_url: mapping.source_url || '', effective_year: mapping.effective_year || '',
                  })} className="px-4 py-2 rounded-full bg-violet-100 font-extrabold text-sm">✏️ Edit</button>
                  {bank && bank.status !== 'published' && <button disabled={!publishState.canPublish || !!busy} title={publishState.reason} onClick={() => setBankStatus(bank, 'published')} className="px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-sm disabled:opacity-40 disabled:cursor-not-allowed">Publish ({counts.published}/50 published)</button>}
                  {bank && bank.status === 'published' && <button onClick={() => setBankStatus(bank, 'draft')} className="px-4 py-2 rounded-full bg-amber-100 text-amber-800 font-extrabold text-sm">Unpublish</button>}
                  {bank && <button onClick={() => { setImportBankId(bank.id); setTab('import'); }} className="px-4 py-2 rounded-full bg-sky-100 text-sky-800 font-extrabold text-sm">Import 50</button>}
                  <button onClick={() => deleteMapping(mapping)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">Remove Mapping</button>
                </div>
                {bank && bank.status !== 'published' && !publishState.canPublish && <p className="text-xs font-semibold text-slate-500 mt-2">{publishState.reason}</p>}
              </div>
            );
          })}
          {!filteredMappings.length && <p className="bg-white rounded-3xl p-5 shadow-soft text-slate-500">No subject mapping matches these filters.</p>}
        </div>
      </>)}

      {tab === 'questions' && (<>
        <form onSubmit={saveQuestion} className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4">
          <h4 className="font-black text-lg">{questionForm.id ? 'Edit Question' : 'Add Question'}</h4>
          {!filteredQuestionBanks.some(b => b.id === questionForm.subject_bank_id) && <p className="text-sm font-semibold text-amber-700 mt-2">The selected subject bank is hidden by the department/year/semester filters above; choose a visible bank or clear a filter.</p>}
          <div className="grid sm:grid-cols-2 gap-3 mt-3">
            <label className={labelClass}>Subject bank<select required value={questionForm.subject_bank_id} onChange={e => setQuestionForm({ ...questionForm, subject_bank_id: e.target.value })} className={`${inputClass} mt-1`}>{filteredQuestionBanks.map(b => { const c = questionCounts.get(b.id) || {}; return <option key={b.id} value={b.id}>{b.title} — {c.published || 0}/50 published · {c.draft || 0} draft · {c.total || 0} total</option>; })}</select></label>
            <label className={labelClass}>Syllabus unit<input required value={questionForm.unit} onChange={e => setQuestionForm({ ...questionForm, unit: e.target.value })} className={`${inputClass} mt-1`} /></label>
            <label className={labelClass}>Difficulty<select value={questionForm.difficulty} onChange={e => setQuestionForm({ ...questionForm, difficulty: e.target.value })} className={`${inputClass} mt-1`}>{['easy', 'medium', 'hard'].map(d => <option key={d}>{d}</option>)}</select></label>
            <label className={labelClass}>Status<select value={questionForm.status} onChange={e => setQuestionForm({ ...questionForm, status: e.target.value })} className={`${inputClass} mt-1`}>{['draft', 'published', 'archived'].map(s => <option key={s}>{s}</option>)}</select></label>
          </div>
          <textarea required rows={2} value={questionForm.question} onChange={e => setQuestionForm({ ...questionForm, question: e.target.value })} placeholder="Question…" className="w-full border border-violet-100 rounded-2xl px-4 py-3.5 bg-violet-50/50 mt-3 font-semibold" />
          <div className="grid sm:grid-cols-2 gap-2 mt-3">
            {questionForm.options.map((option, i) => (
              <label key={i} className="flex items-center gap-2 border border-violet-100 rounded-2xl px-3 py-2 bg-violet-50/50 min-w-0">
                <input type="radio" name="dbatu-correct-option" checked={Number(questionForm.correct_index) === i} onChange={() => setQuestionForm({ ...questionForm, correct_index: i })} />
                <b>{String.fromCharCode(65 + i)}.</b>
                <input required value={option} onChange={e => setQuestionForm({ ...questionForm, options: questionForm.options.map((v, vi) => vi === i ? e.target.value : v) })} placeholder={`Option ${String.fromCharCode(65 + i)}`} className="flex-1 min-w-0 bg-transparent outline-none font-semibold py-1.5" />
              </label>
            ))}
          </div>
          <textarea required rows={2} value={questionForm.explanation} onChange={e => setQuestionForm({ ...questionForm, explanation: e.target.value })} placeholder="Short explanation (shown after submit)…" className="w-full border border-violet-100 rounded-2xl px-4 py-3.5 bg-violet-50/50 mt-3 font-semibold" />
          <div className="flex flex-wrap gap-2 mt-4">
            <button disabled={!!busy} className="bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-7 py-3 rounded-full font-black disabled:opacity-40">{questionForm.id ? 'Save Changes' : 'Add Question'} →</button>
            {questionForm.id && <button type="button" onClick={() => setQuestionForm({ ...emptyQuestion, subject_bank_id: questionForm.subject_bank_id })} className="px-6 py-3 rounded-full bg-slate-100 font-extrabold">Cancel</button>}
          </div>
        </form>
        <p className="text-sm font-bold text-slate-500 mt-4">Showing {Math.min(filteredQuestions.length, 100)} of {filteredQuestions.length} matching questions ({questions.length} loaded for the selected bank, search and filters; load limit 200)</p>
        <div className="space-y-3 mt-3">
          {!filteredQuestions.length && <p className="bg-white rounded-3xl p-5 shadow-soft text-slate-500">No loaded question matches these filters.</p>}
          {filteredQuestions.slice(0, 100).map(q => (
            <div key={q.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0">
              <div className="flex flex-wrap gap-2 text-xs font-black">
                <span className="px-2.5 py-1 rounded-full bg-violet-100">{bankById.get(q.subject_bank_id)?.title || q.subject}</span>
                <span className="px-2.5 py-1 rounded-full bg-sky-100">{q.unit || 'Unit not set'}</span>
                <span className="px-2.5 py-1 rounded-full bg-amber-100 capitalize">{q.difficulty}</span>
                <span className="px-2.5 py-1 rounded-full bg-slate-100">{q.status || (q.published ? 'published' : 'draft')}</span>
              </div>
              <p className="font-extrabold mt-2 break-words">{q.question}</p>
              <p className="text-sm text-slate-500 mt-1 break-words">Correct: <b>{(q.options || [])[q.correct_index] || '—'}</b></p>
              <div className="flex flex-wrap gap-2 mt-3">
                <button onClick={() => setQuestionForm({ ...emptyQuestion, ...q, options: [...(q.options || []), '', '', '', ''].slice(0, 4), status: q.status || (q.published ? 'published' : 'draft') })} className="px-4 py-2 rounded-full bg-violet-100 font-extrabold text-sm">✏️ Edit</button>
                <button onClick={() => deleteQuestion(q)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">🗑️ Delete</button>
              </div>
            </div>
          ))}
        </div>
      </>)}

      {tab === 'import' && (
        <div className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4">
          <h4 className="font-black text-lg">Import exactly 50 questions</h4>
          <p className="text-sm text-slate-500 mt-1">JSON array or CSV with question, option_a–option_d, correct_answer (A–D), explanation, difficulty and unit. Import is atomic and saves as draft.</p>
          <label className={`${labelClass} mt-4`}>Subject bank
            <select value={importBankId} onChange={e => setImportBankId(e.target.value)} className={`${inputClass} mt-1`}>
              {filteredImportBanks.map(b => { const c = questionCounts.get(b.id) || {}; return <option key={b.id} value={b.id}>{b.title} — {b.status} ({c.published || 0}/50 published · {c.draft || 0} draft · {c.total || 0} existing total)</option>; })}
            </select>
          </label>
          {!filteredImportBanks.length && <p className="text-sm font-semibold text-amber-700 mt-2">No subject bank matches the filters above. Clear a filter to choose a bank.</p>}
          {!!filteredImportBanks.length && !filteredImportBanks.some(b => b.id === importBankId) && <p className="text-sm font-semibold text-amber-700 mt-2">The selected bank is hidden by the filters above; choose a visible bank before importing.</p>}
          <label className={`${labelClass} mt-4`}>JSON / CSV file
            <input type="file" accept=".json,.csv,application/json,text/csv" className={`${inputClass} mt-1`} onChange={async e => {
              const file = e.target.files?.[0];
              if (!file) return;
              setImportFilename(file.name);
              setImportText(await file.text());
              setImportPreview(null);
            }} />
          </label>
          <label className={`${labelClass} mt-4`}>Or paste JSON / CSV
            <textarea rows={10} value={importText} onChange={e => { setImportText(e.target.value); setImportPreview(null); }} className="w-full border border-violet-100 rounded-2xl px-4 py-3 mt-1 font-mono text-xs" placeholder='[{"question":"…","options":["…","…","…","…"],"correct_index":0,"explanation":"…","difficulty":"easy","unit":"Unit 1"}]' />
          </label>
          <label className="flex items-center gap-2 font-bold mt-4"><input type="checkbox" checked={importReplace} onChange={e => setImportReplace(e.target.checked)} /> Replace existing questions in this bank</label>
          <div className="flex flex-wrap gap-2 mt-4">
            <button onClick={previewImport} className="px-6 py-3 rounded-full bg-violet-100 font-extrabold">Validate Exactly 50</button>
            <button disabled={!importPreview?.valid || !!busy || !filteredImportBanks.some(b => b.id === importBankId)} onClick={runImport} className="bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-7 py-3 rounded-full font-black disabled:opacity-40">{busy === 'import' ? 'Importing…' : 'Import Questions →'}</button>
          </div>
          {importPreview && (
            <div className={`mt-4 rounded-3xl p-4 ${importPreview.valid ? 'bg-emerald-50 border border-emerald-100' : 'bg-pink-50 border border-pink-100'}`}>
              <b>{importPreview.questions.length} questions · {importPreview.difficulties.easy} easy · {importPreview.difficulties.medium} medium · {importPreview.difficulties.hard} hard</b>
              {!!importPreview.errors.length && <ul className="list-disc pl-5 mt-2 text-sm space-y-1">{importPreview.errors.slice(0, 20).map((error, i) => <li key={i}>{error}</li>)}</ul>}
            </div>
          )}
        </div>
      )}

      {tab === 'quizzes' && (<>
        <div className="grid sm:grid-cols-3 gap-3 mt-4">
          <div className="bg-white rounded-3xl p-5 shadow-soft"><b className="text-2xl">{banks.filter(b => b.status === 'published').length}</b><span className="block text-sm text-slate-500">Published subject banks (of {banks.length} mapped banks)</span></div>
          <div className="bg-white rounded-3xl p-5 shadow-soft"><b className="text-2xl">{filteredSessions.length}</b><span className="block text-sm text-slate-500">Sessions matching department filter (latest {sessions.length} loaded; load limit 200)</span></div>
          <div className="bg-white rounded-3xl p-5 shadow-soft"><b className="text-2xl">{filteredAttempts.length}</b><span className="block text-sm text-slate-500">Submitted attempts matching filters (latest {attempts.length} loaded; load limit 200)</span></div>
        </div>
        <div className="space-y-3 mt-4">
          {filteredAttempts.slice(0, 100).map(attempt => (
            <div key={attempt.id} className="bg-white rounded-3xl p-4 shadow-soft flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <b className="block break-words">{attempt.subject || bankById.get(attempt.subject_bank_id)?.title || 'DBATU Quiz'}</b>
                <span className="text-sm text-slate-500">{[programmeById.get(attempt.programme_id)?.name, attempt.semester ? `Sem ${attempt.semester}` : '', attempt.created_at ? new Date(attempt.created_at).toLocaleString('en-IN') : ''].filter(Boolean).join(' · ')}</span>
              </div>
              <b className="text-violet-700">{attempt.score}/{attempt.total}</b>
              <button onClick={() => deleteAttempt(attempt)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">Delete</button>
            </div>
          ))}
          {!filteredAttempts.length && <p className="bg-white rounded-3xl p-5 shadow-soft text-slate-500">{attempts.length ? 'No loaded attempt matches these filters.' : 'No DBATU quiz attempts yet.'}</p>}
        </div>
      </>)}
    </>
  );
}
