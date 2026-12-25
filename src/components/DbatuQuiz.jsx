import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DBATU_QUIZ_TIMER_SECONDS,
  fetchAllRows,
  isAllowedDbatuProgramme,
  normalizeStartQuizResponse,
  sortDbatuProgrammes,
  normalizeSubmitQuizResponse,
  subjectAvailability,
} from '../lib/dbatuQuiz.js';

const yearForSemester = (semester) => Math.ceil(Number(semester) / 2);
const shortProgramme = (programme) => programme?.short_name || programme?.name || 'Department';

/**
 * DBATU quiz.
 *
 * Existing props are unchanged: supabase, user, isAdmin, setMsg and
 * onAttemptSaved. onAttemptSaved now also receives a payload object
 * ({ userId, sessionId, attemptId, mappingId, programmeId, semester,
 * subject, score, total, pointsEarned, timeTakenSeconds }); older callers
 * that ignore arguments keep working.
 *
 * Optional props:
 * - accountId: stable signed-in account id. Defaults to user?.id. Changing
 *   it (or user.id) clears the catalogue selection, active attempt, answers,
 *   timer and previous-question history before loading for the new account.
 * - resetKey: change this value to force the same local reset without an
 *   account change (for example after logout/login in a kept-alive parent).
 * - onAttemptSubmitted(payload): called once per submitted session.
 * - onPointsChanged(payload): called once per submitted session with the
 *   same payload, so rewards/points summaries can refresh immediately.
 *
 * The component also dispatches `studyhub:quiz-attempt-saved` on window with
 * the payload as `detail`, and listens for `studyhub:account-changed` /
 * `studyhub:account-switch` (optional detail: { userId } or { accountId })
 * so a parent that switches accounts without remounting can reset it.
 */
export default function DbatuQuiz({
  supabase,
  user,
  isAdmin,
  setMsg,
  onAttemptSaved,
  accountId,
  resetKey,
  onAttemptSubmitted,
  onPointsChanged,
}) {
  const [programmes, setProgrammes] = useState([]);
  const [mappings, setMappings] = useState([]);
  const [banks, setBanks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [programmeSearch, setProgrammeSearch] = useState('');
  const [subjectSearch, setSubjectSearch] = useState('');
  const [programmeId, setProgrammeId] = useState('');
  const [year, setYear] = useState(1);
  const [semester, setSemester] = useState(1);
  const [mappingId, setMappingId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');
  const [timerOn, setTimerOn] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(DBATU_QUIZ_TIMER_SECONDS);
  const startedAtRef = useRef(null);
  const deadlineRef = useRef(null);
  const previousIdsRef = useRef([]);
  const rootRef = useRef(null);
  const attemptRef = useRef(null);
  const resultRef = useRef(null);
  const questionRefs = useRef(new Map());
  const generationRef = useRef(0);
  const busyRef = useRef('');
  const notifiedSessionsRef = useRef(new Set());
  const expiredSessionRef = useRef('');
  const pendingScrollRef = useRef('');
  const accountKey = accountId ?? user?.id ?? '';
  const accountKeyRef = useRef(accountKey);
  accountKeyRef.current = accountKey;
  const previousAccountRef = useRef(accountKey);
  const previousResetKeyRef = useRef(resetKey);
  const submitQuizRef = useRef(null);
  const loadCatalogRef = useRef(null);
  const liveStateRef = useRef({});
  liveStateRef.current = { sessionId, questions, answers, result, busy, mappingId, programmeId, semester };
  const notify = (message) => { try { setMsg?.(message); } catch { /* parent toast is optional */ } };

  const bankById = useMemo(() => new Map(banks.map(bank => [bank.id, bank])), [banks]);
  const programmeById = useMemo(() => new Map(programmes.map(p => [p.id, p])), [programmes]);
  const selectedProgramme = programmeById.get(programmeId);
  const selectedMapping = mappings.find(m => m.id === mappingId);
  const selectedBank = selectedMapping?.subject_bank_id ? bankById.get(selectedMapping.subject_bank_id) : null;

  const visibleProgrammes = useMemo(() => {
    const query = programmeSearch.trim().toLowerCase();
    return programmes.filter(p => !query || `${p.name} ${p.short_name || ''} ${p.family || ''} ${(p.aliases || []).join(' ')}`.toLowerCase().includes(query));
  }, [programmes, programmeSearch]);

  const semesterMappings = useMemo(() => mappings
    .filter(m => m.programme_id === programmeId && Number(m.year) === Number(year) && Number(m.semester) === Number(semester) && m.status !== 'excluded' && m.status !== 'archived')
    .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0) || String(a.title_as_printed).localeCompare(String(b.title_as_printed))),
  [mappings, programmeId, year, semester]);

  const visibleMappings = useMemo(() => {
    const query = subjectSearch.trim().toLowerCase();
    return semesterMappings.filter(m => !query || `${m.title_as_printed} ${m.course_code || ''} ${m.category || ''}`.toLowerCase().includes(query));
  }, [semesterMappings, subjectSearch]);

  function scrollToAttempt(target = 'attempt') {
    pendingScrollRef.current = target;
    window.requestAnimationFrame(() => {
      const el = target === 'result' ? resultRef.current : attemptRef.current;
      (el || rootRef.current)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (pendingScrollRef.current === target) pendingScrollRef.current = '';
    });
  }

  // After a start/submit render, bring Q1 (or the result) into view instead
  // of scrolling to the very top of the page, which left students above the
  // department/year/subject pickers with the questions far below.
  useEffect(() => {
    if (!pendingScrollRef.current) return;
    if (pendingScrollRef.current === 'attempt' && questions.length) scrollToAttempt('attempt');
    if (pendingScrollRef.current === 'result' && result) scrollToAttempt('result');
    // scrollToAttempt is intentionally re-created each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questions.length, sessionId, result]);

  async function loadCatalog(generation = generationRef.current, owner = accountKey) {
    if (!supabase || !user || !owner) {
      if (generation === generationRef.current) setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError('');
    try {
      const [programmeRows, mappingRows, bankRows] = await Promise.all([
        fetchAllRows(supabase, 'quiz_programmes', '*', 'sort_order'),
        fetchAllRows(supabase, 'quiz_subject_mappings', '*', 'sort_order'),
        fetchAllRows(supabase, 'quiz_subject_banks', '*', 'title'),
      ]);
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      const allowedProgrammes = sortDbatuProgrammes(programmeRows.filter(isAllowedDbatuProgramme));
      const allowedProgrammeIds = new Set(allowedProgrammes.map(p => p.id));
      const allowedMappings = mappingRows.filter(m => allowedProgrammeIds.has(m.programme_id));
      const allowedBankIds = new Set(allowedMappings.map(m => m.subject_bank_id).filter(Boolean));
      setProgrammes(allowedProgrammes);
      setMappings(allowedMappings);
      setBanks(bankRows.filter(bank => allowedBankIds.has(bank.id)));
      setProgrammeId(current => current && allowedProgrammes.some(p => p.id === current) ? current : (allowedProgrammes[0]?.id || ''));
    } catch (error) {
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      console.error('[StudyHub DBATU Quiz]', error);
      setLoadError(isAdmin
        ? 'DBATU quiz catalogue could not be loaded. Run migration 0018 and the catalogue seed, then refresh.'
        : 'DBATU quiz catalogue is being prepared. Please check back shortly.');
    } finally {
      if (generation === generationRef.current && owner === accountKeyRef.current) setLoading(false);
    }
  }

  loadCatalogRef.current = loadCatalog;

  function resetAttempt() {
    setSessionId('');
    setQuestions([]);
    setAnswers({});
    setResult(null);
    setSecondsLeft(DBATU_QUIZ_TIMER_SECONDS);
    startedAtRef.current = null;
    deadlineRef.current = null;
    expiredSessionRef.current = '';
    pendingScrollRef.current = '';
  }

  function resetForAccountSwitch() {
    generationRef.current += 1;
    busyRef.current = '';
    setBusy('');
    setProgrammes([]);
    setMappings([]);
    setBanks([]);
    setLoadError('');
    setProgrammeSearch('');
    setSubjectSearch('');
    setProgrammeId('');
    setYear(1);
    setSemester(1);
    setMappingId('');
    setTimerOn(false);
    previousIdsRef.current = [];
    questionRefs.current.clear();
    resetAttempt();
    return generationRef.current;
  }

  // Account switch without a remount: user.id/accountId is the primary
  // signal; resetKey and the window events cover kept-alive parents.
  useEffect(() => {
    if (previousAccountRef.current === accountKey) {
      loadCatalog(generationRef.current, accountKey);
      return;
    }
    previousAccountRef.current = accountKey;
    const generation = resetForAccountSwitch();
    setLoading(Boolean(accountKey));
    if (accountKey) loadCatalog(generation, accountKey);
    // loadCatalog/reset helpers read the current render's props by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey, supabase]);

  useEffect(() => {
    if (previousResetKeyRef.current === resetKey) return;
    previousResetKeyRef.current = resetKey;
    const generation = resetForAccountSwitch();
    setLoading(Boolean(accountKeyRef.current));
    if (accountKeyRef.current) loadCatalogRef.current?.(generation, accountKeyRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    const onAccountEvent = (event) => {
      const detail = event?.detail || {};
      const nextAccount = detail.accountId ?? detail.userId ?? detail.id;
      // A matching id can be a re-login of the same account in a kept-alive
      // parent, so reset either way; the accountKey effect reloads when the
      // prop catches up, and we reload here if it already matches.
      const generation = resetForAccountSwitch();
      if (!nextAccount || String(nextAccount) === String(accountKeyRef.current)) {
        setLoading(Boolean(accountKeyRef.current));
        if (accountKeyRef.current) loadCatalogRef.current?.(generation, accountKeyRef.current);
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

  function remainingSeconds() {
    if (!deadlineRef.current) return DBATU_QUIZ_TIMER_SECONDS;
    return Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000));
  }

  function toggleTimer(enabled) {
    setTimerOn(enabled);
    // Never reset the clock here: the deadline is fixed when the attempt
    // starts, so toggling the timer off/on (or enabling it late) cannot
    // buy extra time. Enabling it after the deadline submits immediately.
    const remaining = remainingSeconds();
    setSecondsLeft(remaining);
    if (enabled && sessionId && questions.length && !result && remaining <= 0) {
      window.setTimeout(() => submitQuizRef.current?.(true), 0);
    }
  }

  useEffect(() => {
    if (!timerOn || result || !questions.length || !sessionId) return undefined;
    const tick = () => {
      const remaining = remainingSeconds();
      setSecondsLeft(remaining);
      if (remaining <= 0 && expiredSessionRef.current !== sessionId) {
        expiredSessionRef.current = sessionId;
        submitQuizRef.current?.(true);
      }
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
    // remainingSeconds reads deadlineRef; sessionId identifies the attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timerOn, result, questions.length, sessionId]);

  function confirmAbandonAttempt(actionLabel = 'start a new quiz') {
    if (!sessionId || result || !questions.length) return true;
    const answered = questions.filter(q => answers[q.id] != null).length;
    if (!answered) return true;
    const confirmed = window.confirm(
      `You have answered ${answered} of ${questions.length} questions. ${actionLabel} will discard this attempt. Continue?`,
    );
    if (!confirmed) scrollToAttempt('attempt');
    return confirmed;
  }

  function chooseProgramme(id) {
    if (busyRef.current || id === programmeId) return;
    if (!confirmAbandonAttempt('Changing department')) return;
    setProgrammeId(id);
    setMappingId('');
    previousIdsRef.current = [];
    resetAttempt();
  }

  function chooseYear(nextYear) {
    if (busyRef.current || nextYear === year) return;
    if (!confirmAbandonAttempt('Changing year')) return;
    setYear(nextYear);
    setSemester((nextYear - 1) * 2 + 1);
    setMappingId('');
    previousIdsRef.current = [];
    resetAttempt();
  }

  function chooseSemester(nextSemester) {
    if (busyRef.current || nextSemester === semester) return;
    if (!confirmAbandonAttempt('Changing semester')) return;
    setSemester(nextSemester);
    setYear(yearForSemester(nextSemester));
    setMappingId('');
    previousIdsRef.current = [];
    resetAttempt();
  }

  async function startSubjectQuiz(mapping = selectedMapping, excludeIds = []) {
    if (!mapping || busyRef.current) return;
    const bank = mapping.subject_bank_id ? bankById.get(mapping.subject_bank_id) : null;
    const availability = subjectAvailability(mapping, bank);
    if (!availability.canStart) {
      // Do not destroy an in-progress attempt (or relabel its questions)
      // just because an unavailable subject was tapped.
      if (!sessionId || result) {
        setMappingId(mapping.id);
        resetAttempt();
      }
      notify(availability.key === 'awaited'
        ? 'Official DBATU syllabus is awaited for this subject. It will open after verification.'
        : availability.key === 'archived'
          ? 'This subject quiz is archived.'
          : 'This subject question bank is in preparation. It will open after exactly 50 questions are verified.');
      return;
    }
    if (!confirmAbandonAttempt(mapping.id === mappingId ? 'Starting a new random set' : 'Starting this subject')) return;

    const generation = generationRef.current;
    const owner = accountKey;
    busyRef.current = 'start';
    setBusy('start');
    try {
      const { data, error } = await supabase.rpc('start_dbatu_quiz', {
        p_mapping_id: mapping.id,
        p_exclude_question_ids: excludeIds,
      });
      if (error) throw error;
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      const started = normalizeStartQuizResponse(data);
      if (!started.sessionId || started.questions.length !== 20
        || started.questions.some(q => !q.id || !Array.isArray(q.options) || q.options.length !== 4)
        || new Set(started.questions.map(q => String(q.id))).size !== started.questions.length) {
        throw new Error('Quiz could not be started. Please try again.');
      }
      const startedAt = Date.now();
      setMappingId(mapping.id);
      setSessionId(started.sessionId);
      setQuestions(started.questions);
      setAnswers({});
      setResult(null);
      setSecondsLeft(DBATU_QUIZ_TIMER_SECONDS);
      startedAtRef.current = startedAt;
      // Fixed deadline for the whole attempt, whether the timer is shown
      // now or switched on later.
      deadlineRef.current = startedAt + DBATU_QUIZ_TIMER_SECONDS * 1000;
      expiredSessionRef.current = '';
      pendingScrollRef.current = 'attempt';
      scrollToAttempt('attempt');
    } catch (error) {
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      console.error('[StudyHub DBATU Quiz start]', error);
      notify(isAdmin ? `Could not start quiz. (Admin detail: ${error.message || error})` : 'Could not start this quiz. Please try again.');
    } finally {
      if (generation === generationRef.current) {
        busyRef.current = '';
        setBusy('');
      }
    }
  }

  function notifyAttemptSaved(payload) {
    if (!payload.sessionId || notifiedSessionsRef.current.has(payload.sessionId)) return;
    notifiedSessionsRef.current.add(payload.sessionId);
    for (const callback of [onAttemptSaved, onAttemptSubmitted, onPointsChanged]) {
      if (typeof callback !== 'function') continue;
      try {
        const returned = callback(payload);
        if (returned && typeof returned.catch === 'function') returned.catch(() => {});
      } catch (error) {
        console.error('[StudyHub DBATU Quiz callback]', error);
      }
    }
    try {
      window.dispatchEvent(new window.CustomEvent('studyhub:quiz-attempt-saved', { detail: payload }));
    } catch { /* non-browser/test environment */ }
  }

  async function submitQuiz(fromTimer = false) {
    const live = liveStateRef.current;
    const activeSessionId = live.sessionId || sessionId;
    const activeQuestions = live.questions?.length ? live.questions : questions;
    const activeAnswers = live.answers || answers;
    if (!activeSessionId || !activeQuestions.length || live.result || result || busyRef.current) return;
    const firstUnanswered = activeQuestions.find(q => activeAnswers[q.id] == null);
    const unanswered = activeQuestions.filter(q => activeAnswers[q.id] == null).length;
    if (!fromTimer && unanswered
      && !window.confirm(`${unanswered} question(s) unanswered. Submit anyway?`)) {
      // Put the student back at the first gap instead of wherever the
      // confirm dialog happened to leave the page.
      window.requestAnimationFrame(() => {
        questionRefs.current.get(String(firstUnanswered?.id))
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return;
    }
    const generation = generationRef.current;
    const owner = accountKey;
    const submittedMappingId = live.mappingId || mappingId;
    const submittedProgrammeId = live.programmeId || programmeId;
    const submittedSemester = live.semester || semester;
    const submittedSubject = selectedMapping?.title_as_printed || activeQuestions[0]?.subject || '';
    const timeTakenSeconds = startedAtRef.current
      ? Math.max(0, Math.round((Date.now() - startedAtRef.current) / 1000))
      : null;
    busyRef.current = 'submit';
    setBusy('submit');
    try {
      const payload = activeQuestions.map(q => ({
        question_id: q.id,
        selected_index: activeAnswers[q.id] == null ? null : Number(activeAnswers[q.id]),
      }));
      const { data, error } = await supabase.rpc('submit_dbatu_quiz', {
        p_session_id: activeSessionId,
        p_answers: payload,
        p_time_taken_seconds: timeTakenSeconds,
      });
      if (error) throw error;
      const graded = normalizeSubmitQuizResponse(data, activeQuestions, activeAnswers);
      const attemptPayload = {
        userId: owner,
        accountId: owner,
        sessionId: activeSessionId,
        attemptId: graded.attemptId || null,
        mappingId: submittedMappingId,
        programmeId: submittedProgrammeId,
        semester: submittedSemester,
        subject: submittedSubject,
        score: graded.score,
        total: graded.total,
        pointsEarned: graded.pointsEarned,
        points: graded.pointsEarned,
        timeTakenSeconds,
        fromTimer: Boolean(fromTimer),
      };
      // Notify even if the account switched while the RPC was in flight:
      // the attempt really was saved for `owner`, and the payload carries
      // that id so the parent can ignore it for a different account. UI
      // state below is only touched for the still-current account.
      notifyAttemptSaved(attemptPayload);
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      previousIdsRef.current = activeQuestions.map(q => q.id);
      setResult(graded);
      notify(`🎯 Quiz submitted — you scored ${graded.score}/${graded.total} (+${graded.pointsEarned} points).`);
      pendingScrollRef.current = 'result';
      scrollToAttempt('result');
    } catch (error) {
      if (generation !== generationRef.current || owner !== accountKeyRef.current) return;
      console.error('[StudyHub DBATU Quiz submit]', error);
      notify(isAdmin ? `Could not submit quiz. (Admin detail: ${error.message || error})` : 'Could not submit this quiz. Please try again.');
      scrollToAttempt('attempt');
    } finally {
      if (generation === generationRef.current) {
        busyRef.current = '';
        setBusy('');
      }
    }
  }
  submitQuizRef.current = submitQuiz;

  const reviewById = new Map((result?.review || []).map(row => [String(row.id), row]));
  const programmeGaps = Array.isArray(selectedProgramme?.gaps) ? selectedProgramme.gaps : [];

  return (
    <div ref={rootRef} className="bg-white rounded-[2rem] shadow-soft p-3 sm:p-6 w-full min-w-0 overflow-hidden scroll-mt-24">
      <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
        <span className="px-4 py-2.5 rounded-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-black text-sm">🎓 DBATU B.Tech Quiz</span>
        <label className="flex items-center gap-2 font-bold text-sm bg-violet-50 px-4 py-2.5 rounded-full min-w-0">
          <input type="checkbox" checked={timerOn} onChange={e => toggleTimer(e.target.checked)} />
          ⏱️ Timer {timerOn && questions.length && !result ? `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}` : '(20 min)'}
        </label>
        {selectedMapping && subjectAvailability(selectedMapping, selectedBank).canStart && (
          <button disabled={!!busy} onClick={() => startSubjectQuiz(selectedMapping, previousIdsRef.current)} className="px-4 py-2.5 rounded-full bg-violet-100 text-violet-800 font-black text-sm disabled:opacity-40">
            ↻ New Random 20
          </button>
        )}
      </div>

      {loading && <p className="mt-6 bg-violet-50 rounded-3xl p-5 font-bold text-violet-900">Loading DBATU departments and subjects…</p>}
      {!loading && loadError && <p className="mt-6 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-5 font-semibold">{loadError}</p>}
      {!loading && !loadError && !programmes.length && (
        <p className="mt-6 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-5 font-semibold">
          Official DBATU syllabus catalogue is awaited in the database. Subjects will appear only after official verification.
        </p>
      )}

      {!loading && programmes.length > 0 && (<>
        <div className="mt-6 w-full min-w-0">
          <h3 className="text-lg sm:text-xl font-black text-violet-950">1. Choose your department</h3>
          <p className="text-sm text-slate-500 mt-0.5">DBATU-affiliated B.Tech programmes · Years 1–4 · Semesters 1–8</p>
          <input value={programmeSearch} onChange={e => setProgrammeSearch(e.target.value)} placeholder="Search department…" aria-label="Search DBATU department"
            className="w-full min-w-0 border border-violet-100 rounded-full px-5 py-3.5 bg-violet-50/60 mt-3 font-semibold" />
          <div className="stagger quiz-department-grid grid grid-cols-2 gap-2.5 mt-2.5 w-full min-w-0">
            {visibleProgrammes.map(programme => (
              <button key={programme.id} onClick={() => chooseProgramme(programme.id)} aria-pressed={programmeId === programme.id}
                className={`w-full min-w-0 max-w-full flex items-center gap-2.5 p-3 rounded-3xl border-2 text-left overflow-hidden ${programmeId === programme.id ? 'border-violet-700 bg-violet-50 text-violet-900' : 'border-violet-100 bg-white text-violet-950'}`}>
                <span className="w-11 h-11 shrink-0 rounded-2xl bg-gradient-to-br from-violet-700 to-fuchsia-600 text-white grid place-items-center font-black text-[11px] leading-none px-0.5 text-center break-words">
                  {shortProgramme(programme).replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || '🎓'}
                </span>
                <span className="flex-1 min-w-0">
                  <b className="block text-sm sm:text-base leading-tight break-words">{programme.name}</b>
                  <span className="block text-[11px] sm:text-xs font-semibold text-slate-500 leading-tight break-words">
                    {programme.status === 'awaited' ? 'Official syllabus awaited' : (programme.family || 'DBATU B.Tech')}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {!visibleProgrammes.length && <p className="text-sm font-semibold text-slate-500 mt-3">No department found. Try another search.</p>}
        </div>

        <div className="mt-6 w-full min-w-0">
          <h3 className="text-lg sm:text-xl font-black text-violet-950">2. Choose your year and semester</h3>
          <p className="text-sm text-slate-500 mt-0.5">{selectedProgramme?.name || 'Department'} · Year {year} · Semester {semester}</p>
          <div className="grid grid-cols-4 gap-2 mt-3">
            {[1, 2, 3, 4].map(value => (
              <button key={value} onClick={() => chooseYear(value)} aria-pressed={year === value}
                className={`min-w-0 px-1 py-3 rounded-3xl border-2 font-black text-sm sm:text-base ${year === value ? 'border-violet-700 bg-violet-50 text-violet-800' : 'border-violet-100 bg-white text-violet-950'}`}>
                Year {value}
              </button>
            ))}
          </div>
          <div className="stagger quiz-semester-grid grid grid-cols-4 gap-2 mt-2.5 w-full min-w-0">
            {[1, 2, 3, 4, 5, 6, 7, 8].map(value => (
              <button key={value} onClick={() => chooseSemester(value)} aria-pressed={semester === value}
                className={`w-full min-w-0 px-1 py-3 rounded-3xl border-2 font-black text-sm sm:text-base ${semester === value ? 'border-violet-700 bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white' : 'border-violet-100 bg-white text-violet-950'}`}>
                Sem {value}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 w-full min-w-0">
          <h3 className="text-lg sm:text-xl font-black text-violet-950">3. Choose your subject</h3>
          <p className="text-sm text-slate-500 mt-0.5">Each published subject has exactly 50 verified MCQs. Your attempt draws 20 random questions; requiz changes the set.</p>
          <input value={subjectSearch} onChange={e => setSubjectSearch(e.target.value)} placeholder="Search subject or code…" aria-label="Search DBATU quiz subject"
            className="w-full min-w-0 border border-violet-100 rounded-full px-5 py-3.5 bg-violet-50/60 mt-3 font-semibold" />
          <div className="grid grid-cols-1 min-[430px]:grid-cols-2 gap-2.5 mt-2.5 w-full min-w-0">
            {visibleMappings.map(mapping => {
              const bank = mapping.subject_bank_id ? bankById.get(mapping.subject_bank_id) : null;
              const availability = subjectAvailability(mapping, bank);
              return (
                <button key={mapping.id} disabled={!!busy} onClick={() => startSubjectQuiz(mapping, mapping.id === mappingId ? previousIdsRef.current : [])}
                  aria-pressed={mappingId === mapping.id}
                  className={`w-full min-w-0 max-w-full px-4 py-3.5 rounded-3xl border-2 text-left overflow-hidden disabled:opacity-50 ${mappingId === mapping.id ? 'border-violet-700 bg-violet-50 text-violet-900' : 'border-violet-100 bg-white text-violet-950'}`}>
                  <b className="block text-sm sm:text-base leading-snug break-words [overflow-wrap:anywhere]">{mapping.title_as_printed}</b>
                  <span className="block text-xs font-bold text-slate-500 mt-1 break-words">
                    {[mapping.course_code, mapping.category, mapping.effective_year].filter(Boolean).join(' · ')}
                  </span>
                  <span className={`inline-flex mt-2 px-2.5 py-1 rounded-full text-[11px] font-black ${availability.canStart ? 'bg-emerald-100 text-emerald-800' : availability.key === 'awaited' ? 'bg-amber-100 text-amber-800' : 'bg-violet-100 text-violet-800'}`}>
                    {availability.label}
                  </span>
                </button>
              );
            })}
          </div>
          {!visibleMappings.length && (
            <div className="mt-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-3xl p-5">
              <b>Official syllabus awaited</b>
              <p className="text-sm mt-1">No verified DBATU-affiliated subject mapping is available for {selectedProgramme?.name || 'this department'}, Semester {semester}. Subjects are not filled from another syllabus.</p>
              {!!programmeGaps.length && <p className="text-xs font-semibold mt-2">{programmeGaps[0]}</p>}
            </div>
          )}
        </div>
      </>)}

      <div ref={attemptRef} className="scroll-mt-24">
      {selectedMapping && (
        <p className="text-sm font-bold text-slate-500 mt-5 break-words">
          {selectedProgramme?.name} · Year {year} · Sem {semester} · {selectedMapping.title_as_printed}
          {questions.length ? ` · ${questions.length} questions` : ''}
        </p>
      )}

      {result && (
        <div ref={resultRef} className="mt-4 rounded-3xl bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white p-5 text-center scroll-mt-24">
          <div className="text-4xl">{result.score >= result.total * 0.8 ? '🏆' : result.score >= result.total * 0.5 ? '🎉' : '💪'}</div>
          <div className="text-2xl font-black mt-1">You scored {result.score}/{result.total}</div>
          <p className="font-black text-amber-200 mt-1">+{result.pointsEarned ?? result.score} quiz points</p>
          <p className="text-violet-100 text-sm">Check explanations below. Requiz gives a new random 20 and avoids these questions when possible.</p>
          <button disabled={!!busy} onClick={() => startSubjectQuiz(selectedMapping, previousIdsRef.current)} className="mt-3 bg-white text-violet-800 px-6 py-2.5 rounded-full font-black disabled:opacity-40">↻ Requiz — New Random 20</button>
        </div>
      )}

      <div className="space-y-4 mt-5">
        {questions.map((q, qi) => {
          const review = reviewById.get(String(q.id));
          return (
            <div key={q.id} ref={(el) => { if (el) questionRefs.current.set(String(q.id), el); else questionRefs.current.delete(String(q.id)); }} className="border border-violet-100 rounded-3xl p-3.5 sm:p-5 w-full min-w-0 max-w-full overflow-hidden scroll-mt-24">
              <div className="flex flex-wrap gap-2 text-xs font-black">
                <span className="px-2.5 py-1 rounded-full bg-violet-100 text-violet-800">{selectedMapping?.title_as_printed || q.subject}</span>
                <span className="px-2.5 py-1 rounded-full bg-slate-100">Sem {semester}</span>
                {q.unit && <span className="px-2.5 py-1 rounded-full bg-sky-100 text-sky-800">{q.unit}</span>}
                <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 capitalize">{q.difficulty || 'medium'}</span>
              </div>
              <p className="font-extrabold text-base sm:text-lg mt-3 break-words [overflow-wrap:anywhere]">Q{qi + 1}. {q.question}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-3 w-full min-w-0">
                {(q.options || []).map((option, oi) => {
                  const selected = Number(answers[q.id]) === oi;
                  const correct = result && Number(review?.correct_index) === oi;
                  const wrong = result && selected && !correct;
                  return (
                    <button key={oi} disabled={!!result || !!busy} onClick={() => setAnswers(prev => ({ ...prev, [q.id]: oi }))}
                      className={`w-full min-w-0 max-w-full text-left px-4 py-3 rounded-2xl font-bold border break-words [overflow-wrap:anywhere] ${correct ? 'bg-emerald-100 border-emerald-300 text-emerald-900' : wrong ? 'bg-pink-100 border-pink-300 text-pink-900' : selected ? 'bg-violet-700 border-violet-700 text-white' : 'bg-violet-50/60 border-violet-100 hover:bg-violet-100'}`}>
                      {String.fromCharCode(65 + oi)}. {option}{correct ? ' ✓' : wrong ? ' ✕' : ''}
                    </button>
                  );
                })}
              </div>
              {result && review?.explanation && <p className="mt-3 text-sm bg-emerald-50 border border-emerald-100 rounded-2xl px-4 py-3"><b>Explanation:</b> {review.explanation}</p>}
            </div>
          );
        })}
      </div>

      {!result && questions.length > 0 && (
        <button disabled={!!busy} onClick={() => submitQuiz(false)} className="w-full mt-5 bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white py-4 rounded-full font-black text-lg shadow-soft disabled:opacity-40">
          {busy === 'submit' ? 'Submitting…' : 'Submit Quiz →'}
        </button>
      )}
      </div>
    </div>
  );
}
