import { useEffect, useMemo, useState } from 'react';
import {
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

export default function AdminDbatuQuiz({ supabase, user, setMsg, navigate }) {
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

  const programmeById = useMemo(() => new Map(programmes.map(p => [p.id, p])), [programmes]);
  const bankById = useMemo(() => new Map(banks.map(b => [b.id, b])), [banks]);
  const questionCounts = useMemo(() => new Map(bankStats.map(row => [row.subject_bank_id, {
    total: Number(row.total_count || 0),
    published: Number(row.published_count || 0),
    draft: Number(row.draft_count || 0),
  }])), [bankStats]);
  const totalQuestionCount = useMemo(() => bankStats.reduce((sum, row) => sum + Number(row.total_count || 0), 0), [bankStats]);

  async function loadQuestions(bankId = questionForm.subject_bank_id, queryText = search) {
    if (!supabase) return;
    let query = supabase.from('quiz_questions').select('*')
      .not('subject_bank_id', 'is', null)
      .order('created_at', { ascending: true })
      .limit(200);
    if (bankId) query = query.eq('subject_bank_id', bankId);
    if (queryText.trim()) query = query.ilike('question', `%${queryText.trim()}%`);
    if (difficultyFilter !== 'All') query = query.eq('difficulty', difficultyFilter);
    if (['draft', 'published', 'archived'].includes(statusFilter)) query = query.eq('status', statusFilter);
    const { data, error } = await query;
    if (error) { setMsg(`Could not load questions. (Admin detail: ${error.message})`); return; }
    setQuestions(data || []);
  }

  async function loadAdminQuiz() {
    if (!supabase) return;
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
      const allowedProgrammes = programmeRows.filter(isAllowedDbatuProgramme)
        .sort((a, b) => DBATU_QUIZ_PROGRAMME_SLUGS.indexOf(a.slug) - DBATU_QUIZ_PROGRAMME_SLUGS.indexOf(b.slug));
      const allowedProgrammeIds = new Set(allowedProgrammes.map(p => p.id));
      const allowedMappings = mappingRows.filter(m => allowedProgrammeIds.has(m.programme_id));
      const allowedBankIds = new Set(allowedMappings.map(m => m.subject_bank_id).filter(Boolean));
      const allowedBanks = bankRows.filter(bank => allowedBankIds.has(bank.id));
      setProgrammes(allowedProgrammes);
      setBanks(allowedBanks);
      setMappings(allowedMappings);
      setBankStats((statsResult.data || []).filter(row => allowedBankIds.has(row.subject_bank_id)));
      setAttempts((attemptResult.data || []).filter(row => !row.programme_id || allowedProgrammeIds.has(row.programme_id)));
      setSessions((sessionResult.data || []).filter(row => !row.programme_id || allowedProgrammeIds.has(row.programme_id)));
      setSubjectForm(current => ({ ...current, programme_id: allowedProgrammeIds.has(current.programme_id) ? current.programme_id : (allowedProgrammes[0]?.id || '') }));
      const firstBankId = allowedBankIds.has(questionForm.subject_bank_id) ? questionForm.subject_bank_id : (allowedBanks[0]?.id || '');
      setQuestionForm(current => ({ ...current, subject_bank_id: allowedBankIds.has(current.subject_bank_id) ? current.subject_bank_id : firstBankId }));
      setImportBankId(current => allowedBankIds.has(current) ? current : (allowedBanks[0]?.id || ''));
      if (tab === 'questions') await loadQuestions(firstBankId, search);
    } catch (error) {
      console.error('[StudyHub Admin DBATU Quiz]', error);
      setMsg(`DBATU quiz admin could not load. Run migration 0018 and catalogue seed. (Admin detail: ${error.message || error})`);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadAdminQuiz(); }, []);
  useEffect(() => { if (tab === 'questions') loadQuestions(questionForm.subject_bank_id, search); }, [tab, questionForm.subject_bank_id, difficultyFilter, statusFilter]);

  const matchesCommon = (text, programmeId, year, semester, status) => {
    const query = search.trim().toLowerCase();
    return (!query || text.toLowerCase().includes(query))
      && (programmeFilter === 'All' || programmeId === programmeFilter)
      && (yearFilter === 'All' || Number(year) === Number(yearFilter))
      && (semesterFilter === 'All' || Number(semester) === Number(semesterFilter))
      && (statusFilter === 'All' || status === statusFilter);
  };

  const filteredProgrammes = programmes.filter(p => matchesCommon(`${p.name} ${p.slug} ${p.family || ''}`, p.id, '', '', p.status)
    && yearFilter === 'All' && semesterFilter === 'All');
  const filteredMappings = mappings.filter(m => {
    const bank = bankById.get(m.subject_bank_id);
    return matchesCommon(`${m.title_as_printed} ${m.course_code || ''} ${programmeById.get(m.programme_id)?.name || ''}`, m.programme_id, m.year, m.semester, bank?.status || m.status);
  });
  const filteredQuestions = questions.filter(q => {
    const bank = bankById.get(q.subject_bank_id);
    const mapping = mappings.find(m => m.subject_bank_id === q.subject_bank_id);
    return matchesCommon(`${q.question} ${bank?.title || ''} ${q.unit || ''}`, mapping?.programme_id, mapping?.year, mapping?.semester, q.status || (q.published ? 'published' : 'draft'))
      && (difficultyFilter === 'All' || q.difficulty === difficultyFilter);
  });

  async function saveProgramme(e) {
    e.preventDefault();
    if (busy) return;
    setBusy('programme');
    const slug = slugify(programmeForm.slug || programmeForm.name);
    if (!DBATU_QUIZ_PROGRAMME_SLUGS.includes(slug)) {
      setMsg('Only the 8 approved DBATU scopes can be managed: First Year, Computer/CSE, IT, EXTC, Electrical, Mechanical, Civil and AI & ML / AI & DS.');
      return;
    }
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
    setBusy('');
    if (error) { setMsg(`Could not save department. (Admin detail: ${error.message})`); return; }
    setProgrammeForm(emptyProgramme);
    setMsg('✅ Department/programme saved.');
    loadAdminQuiz();
  }

  async function deleteProgramme(programme) {
    if (!window.confirm(`Delete ${programme.name}? Subject mappings for it will also be removed.`)) return;
    const { error } = await supabase.from('quiz_programmes').delete().eq('id', programme.id);
    if (error) { setMsg(`Could not delete department. (Admin detail: ${error.message})`); return; }
    setMsg('Department deleted.');
    loadAdminQuiz();
  }

  async function saveSubject(e) {
    e.preventDefault();
    if (busy) return;
    if (Number(subjectForm.year) !== Math.ceil(Number(subjectForm.semester) / 2)) {
      setMsg('Year and semester do not match. Year 1 = Sem 1–2, Year 2 = Sem 3–4, Year 3 = Sem 5–6, Year 4 = Sem 7–8.');
      return;
    }
    setBusy('subject');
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
      setMsg('✅ Subject mapping saved. Publish opens only after exactly 50 verified questions.');
      loadAdminQuiz();
    } catch (error) {
      setMsg(`Could not save subject. (Admin detail: ${error.message || error})`);
    } finally {
      setBusy('');
    }
  }

  async function deleteMapping(mapping) {
    if (!window.confirm(`Remove mapping for ${mapping.title_as_printed}? The shared question bank will stay.`)) return;
    const { error } = await supabase.from('quiz_subject_mappings').delete().eq('id', mapping.id);
    if (error) { setMsg(`Could not remove subject mapping. (Admin detail: ${error.message})`); return; }
    setMsg('Subject mapping removed.');
    loadAdminQuiz();
  }

  async function setBankStatus(bank, status) {
    const { error } = await supabase.rpc('admin_set_subject_bank_status', { p_subject_bank_id: bank.id, p_status: status });
    if (error) { setMsg(`Could not change subject status. Exactly 50 published questions are required to publish. (Admin detail: ${error.message})`); return; }
    setMsg(`✅ ${bank.title} is now ${status}.`);
    loadAdminQuiz();
  }

  async function saveQuestion(e) {
    e.preventDefault();
    if (busy) return;
    const options = questionForm.options.map(v => v.trim());
    if (options.some(v => !v) || new Set(options.map(normalizeQuizText)).size !== 4) {
      setMsg('Exactly 4 different non-empty options are required.');
      return;
    }
    if (!questionForm.explanation.trim() || !questionForm.unit.trim()) {
      setMsg('Explanation and syllabus unit are required.');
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
    setBusy('question');
    const query = questionForm.id
      ? supabase.from('quiz_questions').update(row).eq('id', questionForm.id)
      : supabase.from('quiz_questions').insert({ ...row, created_by: user.id });
    const { error } = await query;
    setBusy('');
    if (error) { setMsg(`Could not save question. (Admin detail: ${error.message})`); return; }
    setQuestionForm({ ...emptyQuestion, subject_bank_id: questionForm.subject_bank_id });
    setMsg('✅ Question saved.');
    loadAdminQuiz();
  }

  async function deleteQuestion(question) {
    if (!window.confirm('Delete this question? A published subject must first be unpublished if this would break the exactly-50 rule.')) return;
    const { error } = await supabase.from('quiz_questions').delete().eq('id', question.id);
    if (error) { setMsg(`Could not delete question. (Admin detail: ${error.message})`); return; }
    setMsg('Question deleted.');
    loadAdminQuiz();
  }

  function previewImport() {
    try {
      const parsed = parseQuestionImport(importText, importFilename);
      const validation = validateQuestionBank(parsed);
      setImportPreview({ questions: parsed, ...validation });
      setMsg(validation.valid
        ? `✅ Import preview valid: exactly 50 questions (${validation.difficulties.easy} easy, ${validation.difficulties.medium} medium, ${validation.difficulties.hard} hard).`
        : `Import is not valid yet. ${validation.errors[0]}`);
    } catch (error) {
      setImportPreview(null);
      setMsg(`Could not read import file. ${error.message}`);
    }
  }

  async function runImport() {
    if (!importBankId || !importPreview?.valid || busy) return;
    if (importReplace && !window.confirm('Replace all existing questions in this subject bank with the imported exactly-50 set?')) return;
    setBusy('import');
    const { error } = await supabase.rpc('admin_import_quiz_questions', {
      p_subject_bank_id: importBankId,
      p_questions: importPreview.questions,
      p_replace: importReplace,
    });
    setBusy('');
    if (error) { setMsg(`Import failed. Nothing was partially imported. (Admin detail: ${error.message})`); return; }
    setMsg('✅ Exactly 50 questions imported as draft. Review, then publish the subject.');
    setImportPreview(null);
    loadAdminQuiz();
  }

  async function deleteAttempt(attempt) {
    if (!window.confirm('Delete this quiz attempt record?')) return;
    const { error } = await supabase.from('quiz_attempts').delete().eq('id', attempt.id);
    if (error) { setMsg(`Could not delete attempt. (Admin detail: ${error.message})`); return; }
    setMsg('Attempt deleted.');
    loadAdminQuiz();
  }

  const inputClass = 'w-full min-w-0 border border-violet-100 rounded-full px-4 py-2.5 font-semibold bg-white';
  const labelClass = 'block text-sm font-extrabold text-violet-950';

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mt-4">
        <h3 className="text-2xl font-black">🎯 DBATU Quiz Admin</h3>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{programmes.length} programmes</span>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{banks.length} subject banks</span>
        <span className="px-3 py-1 rounded-full bg-violet-100 font-bold text-sm">{totalQuestionCount.toLocaleString('en-IN')} DBATU questions</span>
        <button onClick={loadAdminQuiz} className="ml-auto px-4 py-2 rounded-full bg-white border border-violet-200 font-extrabold text-sm">↻ Refresh</button>
        <button onClick={() => navigate('quiz')} className="px-4 py-2 rounded-full bg-violet-700 text-white font-extrabold text-sm">Preview Quiz</button>
      </div>
      <p className="mt-3 bg-violet-50 border border-violet-100 text-violet-950 rounded-3xl p-4 text-sm font-semibold">
        Official DBATU mapping only. A subject can publish only with exactly 50 unique MCQs, 4 options each, correct answer, explanation, unit and easy/medium/hard mix. Students receive 20 random questions through secure server grading.
      </p>
      {loading && <p className="mt-4 bg-white rounded-3xl p-5 shadow-soft font-bold">Loading DBATU quiz admin…</p>}

      <div className="flex flex-wrap gap-2 mt-4">
        {[['subjects', 'Subjects'], ['questions', 'Questions'], ['import', 'Import 50'], ['programmes', 'Departments'], ['quizzes', 'Quizzes / Attempts']].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} className={`px-4 py-2.5 rounded-full font-black text-sm ${tab === key ? 'bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white' : 'bg-white border border-violet-100 text-violet-900'}`}>{label}</button>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 mt-4 min-w-0">
        <input value={search} onChange={e => setSearch(e.target.value)} onBlur={() => { if (tab === 'questions') loadQuestions(questionForm.subject_bank_id, search); }} placeholder="🔍 Search…" className="col-span-2 sm:col-span-1 flex-1 min-w-0 border border-violet-100 rounded-full px-5 py-2.5 bg-white font-semibold" />
        <select aria-label="Filter programme" value={programmeFilter} onChange={e => setProgrammeFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white">
          <option value="All">All Departments</option>
          {programmes.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="Filter year" value={yearFilter} onChange={e => setYearFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white">
          <option value="All">Year: All</option>{[1, 2, 3, 4].map(y => <option key={y} value={y}>Year {y}</option>)}
        </select>
        <select aria-label="Filter semester" value={semesterFilter} onChange={e => setSemesterFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white">
          <option value="All">Semester: All</option>{[1, 2, 3, 4, 5, 6, 7, 8].map(s => <option key={s} value={s}>Semester {s}</option>)}
        </select>
        <select aria-label="Filter status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="min-w-0 border rounded-full px-4 py-2.5 font-bold bg-white">
          <option value="All">Status: All</option>
          {['published', 'draft', 'awaited', 'official', 'excluded', 'archived'].map(s => <option key={s} value={s}>{s}</option>)}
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
        <div className="space-y-3 mt-4">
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
          <label className={labelClass}>Question bank status<select value={subjectForm.bank_status} onChange={e => setSubjectForm({ ...subjectForm, bank_status: e.target.value })} className={`${inputClass} mt-1`}>{['draft', 'published', 'awaited', 'archived'].map(s => <option key={s}>{s}</option>)}</select></label>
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
            const counts = questionCounts.get(mapping.subject_bank_id) || { total: 0, published: 0 };
            return (
              <div key={mapping.id} className="bg-white rounded-3xl p-4 shadow-soft min-w-0">
                <div className="flex flex-wrap gap-2 text-xs font-black">
                  <span className="px-2.5 py-1 rounded-full bg-violet-100">{programmeById.get(mapping.programme_id)?.name || 'Department'}</span>
                  <span className="px-2.5 py-1 rounded-full bg-slate-100">Year {mapping.year} · Sem {mapping.semester}</span>
                  <span className="px-2.5 py-1 rounded-full bg-amber-100">{mapping.status}</span>
                  {bank && <span className={`px-2.5 py-1 rounded-full ${bank.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-pink-100 text-pink-700'}`}>{bank.status} · {counts.published}/50 published · {counts.total} total</span>}
                </div>
                <b className="block mt-2 break-words">{mapping.title_as_printed}</b>
                <p className="text-sm text-slate-500 break-words">{[mapping.course_code, mapping.category, mapping.effective_year, mapping.source_title].filter(Boolean).join(' · ')}</p>
                <div className="flex flex-wrap gap-2 mt-3">
                  <button onClick={() => setSubjectForm({
                    mapping_id: mapping.id, bank_id: bank?.id || '', programme_id: mapping.programme_id, year: mapping.year, semester: mapping.semester,
                    title: mapping.title_as_printed, course_code: mapping.course_code || '', category: mapping.category || '', credits: mapping.credits ?? '',
                    mapping_status: mapping.status, bank_status: bank?.status || 'draft', source_title: mapping.source_title || '', source_url: mapping.source_url || '', effective_year: mapping.effective_year || '',
                  })} className="px-4 py-2 rounded-full bg-violet-100 font-extrabold text-sm">✏️ Edit</button>
                  {bank && bank.status !== 'published' && <button onClick={() => setBankStatus(bank, 'published')} className="px-4 py-2 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-sm">Publish 50</button>}
                  {bank && bank.status === 'published' && <button onClick={() => setBankStatus(bank, 'draft')} className="px-4 py-2 rounded-full bg-amber-100 text-amber-800 font-extrabold text-sm">Unpublish</button>}
                  {bank && <button onClick={() => { setImportBankId(bank.id); setTab('import'); }} className="px-4 py-2 rounded-full bg-sky-100 text-sky-800 font-extrabold text-sm">Import 50</button>}
                  <button onClick={() => deleteMapping(mapping)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">Remove Mapping</button>
                </div>
              </div>
            );
          })}
        </div>
      </>)}

      {tab === 'questions' && (<>
        <form onSubmit={saveQuestion} className="bg-white rounded-[2rem] shadow-soft p-4 sm:p-6 mt-4">
          <h4 className="font-black text-lg">{questionForm.id ? 'Edit Question' : 'Add Question'}</h4>
          <div className="grid sm:grid-cols-2 gap-3 mt-3">
            <label className={labelClass}>Subject bank<select required value={questionForm.subject_bank_id} onChange={e => setQuestionForm({ ...questionForm, subject_bank_id: e.target.value })} className={`${inputClass} mt-1`}>{banks.map(b => <option key={b.id} value={b.id}>{b.title} ({questionCounts.get(b.id)?.published || 0}/50)</option>)}</select></label>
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
        <p className="text-sm font-bold text-slate-500 mt-4">Showing {Math.min(filteredQuestions.length, 100)} loaded questions for the selected subject/search</p>
        <div className="space-y-3 mt-3">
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
              {banks.map(b => <option key={b.id} value={b.id}>{b.title} — {b.status} ({questionCounts.get(b.id)?.total || 0} existing)</option>)}
            </select>
          </label>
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
            <button disabled={!importPreview?.valid || !!busy} onClick={runImport} className="bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white px-7 py-3 rounded-full font-black disabled:opacity-40">{busy === 'import' ? 'Importing…' : 'Import Questions →'}</button>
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
          <div className="bg-white rounded-3xl p-5 shadow-soft"><b className="text-2xl">{banks.filter(b => b.status === 'published').length}</b><span className="block text-sm text-slate-500">Published subject quizzes</span></div>
          <div className="bg-white rounded-3xl p-5 shadow-soft"><b className="text-2xl">{sessions.length}</b><span className="block text-sm text-slate-500">Quiz sessions started</span></div>
          <div className="bg-white rounded-3xl p-5 shadow-soft"><b className="text-2xl">{attempts.length}</b><span className="block text-sm text-slate-500">Submitted attempts</span></div>
        </div>
        <div className="space-y-3 mt-4">
          {attempts.slice(0, 100).map(attempt => (
            <div key={attempt.id} className="bg-white rounded-3xl p-4 shadow-soft flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <b className="block break-words">{attempt.subject || bankById.get(attempt.subject_bank_id)?.title || 'DBATU Quiz'}</b>
                <span className="text-sm text-slate-500">{[programmeById.get(attempt.programme_id)?.name, attempt.semester ? `Sem ${attempt.semester}` : '', attempt.created_at ? new Date(attempt.created_at).toLocaleString('en-IN') : ''].filter(Boolean).join(' · ')}</span>
              </div>
              <b className="text-violet-700">{attempt.score}/{attempt.total}</b>
              <button onClick={() => deleteAttempt(attempt)} className="px-4 py-2 rounded-full bg-pink-100 text-pink-700 font-extrabold text-sm">Delete</button>
            </div>
          ))}
          {!attempts.length && <p className="bg-white rounded-3xl p-5 shadow-soft text-slate-500">No DBATU quiz attempts yet.</p>}
        </div>
      </>)}
    </>
  );
}
