// Daily Quiz / Student Doubts local fallback data.
// Department x Semester 1-8 subject catalogue + hand-written samples live
// in quizCatalog.js; quizBank.js expands each subject to a 40-question
// local sample bank so every 20-question attempt/requiz can change.
// When Supabase tables exist, live rows replace/merge with these samples.
import { QUIZ_DEPARTMENTS, QUIZ_CATALOG, QUIZ_SUBJECTS, seedQuizQuestions, quizSubjectsFor, quizQuestionMatches } from './quizCatalog.js';
import { expandedSeedQuizQuestions, expandQuizQuestionBank, randomQuizSet, shuffleArray, readLastQuizSet, rememberQuizSet, QUIZ_QUESTIONS_PER_ATTEMPT, QUIZ_SAMPLE_BANK_PER_SUBJECT } from './quizBank.js';
export { QUIZ_DEPARTMENTS, QUIZ_CATALOG, QUIZ_SUBJECTS, seedQuizQuestions, quizSubjectsFor, quizQuestionMatches, expandedSeedQuizQuestions, expandQuizQuestionBank, randomQuizSet, shuffleArray, readLastQuizSet, rememberQuizSet, QUIZ_QUESTIONS_PER_ATTEMPT, QUIZ_SAMPLE_BANK_PER_SUBJECT };
// Short list for the Doubts form (full catalogue would be unwieldy there).
export const DOUBT_SUBJECTS = ['DSA', 'Java', 'DBMS', 'Python', 'Networks', 'Maths', 'Web Development', 'Other'];

export const seedDoubts = [
  {
    id: 'seed-doubt-1', user_id: 'seed', author_name: 'StudyHub Team',
    title: 'How to start DSA revision for Sem 3?',
    body: 'I have limited time before exams. Which DSA topics should I revise first and in what order?',
    subject: 'DSA', board: 'Both', semester: 3, status: 'open', pinned: true, hidden: false,
    reports_count: 0, created_at: new Date().toISOString(),
    answers: [{
      id: 'seed-answer-1', doubt_id: 'seed-doubt-1', user_id: 'seed',
      author_name: 'StudyHub Team', is_admin_answer: true, hidden: false,
      body: 'Start with arrays + searching/sorting, then stack/queue, linked list, trees and hashing. Solve 5 PYQ questions per topic.',
      created_at: new Date().toISOString(),
    }],
  },
];

// Daily Mixed Quiz is random on every attempt/requiz (20 questions,
// shuffled options, previous set avoided when the pool allows it).
export function dailyQuizSet(questions, previousIds = [], count = QUIZ_QUESTIONS_PER_ATTEMPT) {
  return randomQuizSet(questions, count, previousIds);
}

export function quizStreak(attempts) {
  const days = new Set((attempts || []).map(a =>
    String(a.quiz_date || a.created_at || '').slice(0, 10)).filter(Boolean));
  let streak = 0;
  const cursor = new Date();
  // Today not attempted yet does not break yesterday's streak.
  if (!days.has(cursor.toISOString().slice(0, 10))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export const makeReferralCode = (name, userId) => {
  const base = (String(name || 'STUDENT').replace(/[^A-Za-z]/g, '').slice(0, 10) || 'STUDENT').toUpperCase();
  const suffix = String(userId || '').replace(/-/g, '').slice(0, 6).toUpperCase() || 'SH2026';
  return `${base}-${suffix}`;
};
