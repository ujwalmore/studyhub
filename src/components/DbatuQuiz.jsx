import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchAllRows,
  isAllowedDbatuProgramme,
  normalizeStartQuizResponse,
  sortDbatuProgrammes,
  normalizeSubmitQuizResponse,
  subjectAvailability,
} from '../lib/dbatuQuiz.js';

const yearForSemester = (semester) => Math.ceil(Number(semester) / 2);
const shortProgramme = (programme) => programme?.short_name || programme?.name || 'Department';

export default function DbatuQuiz({ supabase, user, isAdmin, setMsg, onAttemptSaved }) {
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
  const [secondsLeft, setSecondsLeft] = useState(1200);
  const startedAtRef = useRef(null);
  const previousIdsRef = useRef([]);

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

  async function loadCatalog() {
    if (!supabase || !user) return;
    setLoading(true);
    setLoadError('');
    try {
      const [programmeRows, mappingRows, bankRows] = await Promise.all([
        fetchAllRows(supabase, 'quiz_programmes', '*', 'sort_order'),
        fetchAllRows(supabase, 'quiz_subject_mappings', '*', 'sort_order'),
        fetchAllRows(supabase, 'quiz_subject_banks', '*', 'title'),
      ]);
      const allowedProgrammes = sortDbatuProgrammes(programmeRows.filter(isAllowedDbatuProgramme));
      const allowedProgrammeIds = new Set(allowedProgrammes.map(p => p.id));
      const allowedMappings = mappingRows.filter(m => allowedProgrammeIds.has(m.programme_id));
      const allowedBankIds = new Set(allowedMappings.map(m => m.subject_bank_id).filter(Boolean));
      setProgrammes(allowedProgrammes);
      setMappings(allowedMappings);
      setBanks(bankRows.filter(bank => allowedBankIds.has(bank.id)));
      setProgrammeId(current => current && allowedProgrammes.some(p => p.id === current) ? current : (allowedProgrammes[0]?.id || ''));
    } catch (error) {
      console.error('[StudyHub DBATU Quiz]', error);
      setLoadError(isAdmin
        ? 'DBATU quiz catalogue could not be loaded. Run migration 0018 and the catalogue seed, then refresh.'
        : 'DBATU quiz catalogue is being prepared. Please check back shortly.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadCatalog(); }, [user?.id]);

  useEffect(() => {
    if (!timerOn || result || !questions.length) return undefined;
    const timer = setInterval(() => setSecondsLeft(value => {
      if (value <= 1) {
        clearInterval(timer);
        setTimeout(() => submitQuiz(true), 0);
        return 0;
      }
      return value - 1;
    }), 1000);
    return () => clearInterval(timer);
  }, [timerOn, result, questions.length, answers, sessionId]);

  function resetAttempt() {
    setSessionId('');
    setQuestions([]);
    setAnswers({});
    setResult(null);
    setSecondsLeft(1200);
    startedAtRef.current = null;
  }

  function chooseProgramme(id) {
    setProgrammeId(id);
    setMappingId('');
    previousIdsRef.current = [];
    resetAttempt();
  }

  function chooseYear(nextYear) {
    setYear(nextYear);
    setSemester((nextYear - 1) * 2 + 1);
    setMappingId('');
    previousIdsRef.current = [];
    resetAttempt();
  }

  function chooseSemester(nextSemester) {
    setSemester(nextSemester);
    setYear(yearForSemester(nextSemester));
    setMappingId('');
    previousIdsRef.current = [];
    resetAttempt();
  }

  async function startSubjectQuiz(mapping = selectedMapping, excludeIds = []) {
    if (!mapping || busy) return;
    const bank = mapping.subject_bank_id ? bankById.get(mapping.subject_bank_id) : null;
    const availability = subjectAvailability(mapping, bank);
    setMappingId(mapping.id);
    if (!availability.canStart) {
      resetAttempt();
      setMsg(availability.key === 'awaited'
        ? 'Official DBATU syllabus is awaited for this subject. It will open after verification.'
        : 'This subject question bank is in preparation. It will open after exactly 50 questions are verified.');
      return;
    }
    setBusy('start');
    try {
      const { data, error } = await supabase.rpc('start_dbatu_quiz', {
        p_mapping_id: mapping.id,
        p_exclude_question_ids: excludeIds,
      });
      if (error) throw error;
      const started = normalizeStartQuizResponse(data);
      if (!started.sessionId || started.questions.length !== 20) throw new Error('Quiz could not be started. Please try again.');
      setSessionId(started.sessionId);
      setQuestions(started.questions);
      setAnswers({});
      setResult(null);
      setSecondsLeft(1200);
      startedAtRef.current = Date.now();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      console.error('[StudyHub DBATU Quiz start]', error);
      setMsg(isAdmin ? `Could not start quiz. (Admin detail: ${error.message || error})` : 'Could not start this quiz. Please try again.');
    } finally {
      setBusy('');
    }
  }

  async function submitQuiz(fromTimer = false) {
    if (!sessionId || !questions.length || result || busy) return;
    const unanswered = questions.filter(q => answers[q.id] == null).length;
    if (!fromTimer && unanswered && !window.confirm(`${unanswered} question(s) unanswered. Submit anyway?`)) return;
    setBusy('submit');
    try {
      const payload = questions.map(q => ({
        question_id: q.id,
        selected_index: answers[q.id] == null ? null : Number(answers[q.id]),
      }));
      const { data, error } = await supabase.rpc('submit_dbatu_quiz', {
        p_session_id: sessionId,
        p_answers: payload,
        p_time_taken_seconds: startedAtRef.current ? Math.round((Date.now() - startedAtRef.current) / 1000) : null,
      });
      if (error) throw error;
      const graded = normalizeSubmitQuizResponse(data, questions, answers);
      previousIdsRef.current = questions.map(q => q.id);
      setResult(graded);
      setMsg(`🎯 Quiz submitted — you scored ${graded.score}/${graded.total}.`);
      onAttemptSaved?.();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      console.error('[StudyHub DBATU Quiz submit]', error);
      setMsg(isAdmin ? `Could not submit quiz. (Admin detail: ${error.message || error})` : 'Could not submit this quiz. Please try again.');
    } finally {
      setBusy('');
    }
  }

  const reviewById = new Map((result?.review || []).map(row => [String(row.id), row]));
  const programmeGaps = Array.isArray(selectedProgramme?.gaps) ? selectedProgramme.gaps : [];

  return (
    <div className="bg-white rounded-[2rem] shadow-soft p-3 sm:p-6 w-full min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
        <span className="px-4 py-2.5 rounded-full bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white font-black text-sm">🎓 DBATU B.Tech Quiz</span>
        <label className="flex items-center gap-2 font-bold text-sm bg-violet-50 px-4 py-2.5 rounded-full min-w-0">
          <input type="checkbox" checked={timerOn} onChange={e => { setTimerOn(e.target.checked); setSecondsLeft(1200); }} />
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
                <button key={mapping.id} disabled={busy === 'start'} onClick={() => startSubjectQuiz(mapping, mapping.id === mappingId ? previousIdsRef.current : [])}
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

      {selectedMapping && (
        <p className="text-sm font-bold text-slate-500 mt-5 break-words">
          {selectedProgramme?.name} · Year {year} · Sem {semester} · {selectedMapping.title_as_printed}
          {questions.length ? ` · ${questions.length} questions` : ''}
        </p>
      )}

      {result && (
        <div className="mt-4 rounded-3xl bg-gradient-to-r from-violet-800 to-fuchsia-600 text-white p-5 text-center">
          <div className="text-4xl">{result.score >= result.total * 0.8 ? '🏆' : result.score >= result.total * 0.5 ? '🎉' : '💪'}</div>
          <div className="text-2xl font-black mt-1">You scored {result.score}/{result.total}</div>
          <p className="text-violet-100 text-sm">Check explanations below. Requiz gives a new random 20 and avoids these questions when possible.</p>
          <button disabled={!!busy} onClick={() => startSubjectQuiz(selectedMapping, previousIdsRef.current)} className="mt-3 bg-white text-violet-800 px-6 py-2.5 rounded-full font-black disabled:opacity-40">↻ Requiz — New Random 20</button>
        </div>
      )}

      <div className="space-y-4 mt-5">
        {questions.map((q, qi) => {
          const review = reviewById.get(String(q.id));
          return (
            <div key={q.id} className="border border-violet-100 rounded-3xl p-3.5 sm:p-5 w-full min-w-0 max-w-full overflow-hidden">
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
                    <button key={oi} disabled={!!result} onClick={() => { if (!startedAtRef.current) startedAtRef.current = Date.now(); setAnswers(prev => ({ ...prev, [q.id]: oi })); }}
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
  );
}
