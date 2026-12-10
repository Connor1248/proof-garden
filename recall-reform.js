export const RECALL_VERSION = 2;

export const RECALL_ROLES = [
  'definition', 'hypothesis', 'theorem-use', 'proof-skeleton', 'derivation',
  'method', 'worked-example', 'misconception', 'formula', 'exam-application'
];

export const RESPONSE_TYPES = ['short-answer', 'formula', 'proof-outline', 'worked-method'];

export const RECALL_ERROR_TAGS = [
  ['definition', 'Definition or notation'],
  ['hypothesis', 'Missing hypothesis'],
  ['method', 'Method choice'],
  ['justification', 'Missing justification'],
  ['algebra', 'Algebra or calculation'],
  ['sign-index', 'Sign or index error'],
  ['setup', 'Poor setup or modelling'],
  ['time', 'Time pressure']
];

const formalKinds = new Set(['Definition', 'Theorem', 'Lemma', 'Proposition', 'Corollary']);
const stopWords = new Set('the and for with from into this that what which where when does about state explain show prove use using each their your its are was can how why under between then than only one two three'.split(' '));

function terms(value = '') {
  return String(value).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
    .filter(word => word.length > 3 && !stopWords.has(word));
}

function unique(values) { return [...new Set(values.filter(Boolean))]; }

function roleFor(item) {
  if (item.kind === 'Definition') return 'definition';
  if (formalKinds.has(item.kind)) return item.proofBlocks?.length ? 'proof-skeleton' : 'theorem-use';
  if (item.kind === 'Method') return 'method';
  if (item.kind === 'Derivation') return 'derivation';
  if (item.kind === 'Example') return 'worked-example';
  return 'exam-application';
}

function responseTypeFor(role) {
  if (role === 'definition' || role === 'hypothesis' || role === 'theorem-use' || role === 'formula') return 'short-answer';
  if (role === 'proof-skeleton') return 'proof-outline';
  if (role === 'derivation' || role === 'method' || role === 'worked-example' || role === 'exam-application') return 'worked-method';
  return 'short-answer';
}

function promptFor(item, role) {
  if (item.recallCue && !/what does .* involve\?$/i.test(item.recallCue.trim())) return item.recallCue;
  const title = item.title || item.number || 'this result';
  if (role === 'definition') return `State the definition of “${title}”, including all conditions and notation.`;
  if (role === 'proof-skeleton') return `State “${title}”, then give the proof skeleton and identify the decisive justification.`;
  if (role === 'theorem-use') return `State “${title}”, including its hypotheses, and explain when you would use it in an exam.`;
  if (role === 'method') return `Reconstruct the method “${title}”: give the ordered steps, assumptions, and a check on the result.`;
  if (role === 'derivation') return `Reproduce the derivation “${title}”, showing the key intermediate step and why it is valid.`;
  if (role === 'worked-example') return `Work through “${title}” from memory: set it up, carry out the decisive steps, and interpret the result.`;
  if (role === 'formula') return `Write the formula for “${title}” and define every symbol used.`;
  return `Explain “${title}” as an exam answer: state the key result, method, and justification.`;
}

function rubricFor(role) {
  if (role === 'definition') return ['The central statement is precise', 'Every hypothesis or condition is included', 'Notation and boundary cases are explained'];
  if (role === 'hypothesis') return ['The conclusion is stated', 'All hypotheses are identified', 'The role of the hypotheses is explained'];
  if (role === 'proof-skeleton') return ['The proof starts from the correct definitions or known results', 'The decisive intermediate claim is present', 'The final implication and required hypotheses are justified'];
  if (role === 'theorem-use') return ['The result is stated accurately', 'The hypotheses are checked before use', 'The exam use or consequence is made explicit'];
  if (role === 'method') return ['The method is chosen for the right reason', 'The steps are in a reproducible order', 'A validity or sanity check is included'];
  if (role === 'derivation') return ['The target expression is identified', 'The key transformation is shown', 'The assumptions and final interpretation are justified'];
  if (role === 'worked-example') return ['The setup matches the question', 'The decisive calculation or argument is shown', 'The result is checked or interpreted'];
  return ['The main idea or formula is correct', 'The relevant conditions are named', 'The answer explains how it earns marks'];
}

function errorsFor(role) {
  if (role === 'definition') return ['definition', 'hypothesis'];
  if (role === 'proof-skeleton') return ['definition', 'hypothesis', 'justification'];
  if (role === 'theorem-use') return ['hypothesis', 'method', 'justification'];
  if (role === 'method') return ['method', 'setup', 'algebra'];
  if (role === 'derivation') return ['algebra', 'sign-index', 'justification'];
  if (role === 'worked-example') return ['setup', 'algebra', 'sign-index'];
  return ['definition', 'method', 'justification'];
}

function difficultyFor(item, role) {
  const textLength = (item.text || item.statement || '').length;
  const base = role === 'definition' ? 2 : role === 'worked-example' ? 3 : 3;
  return Math.max(1, Math.min(5, base + (item.proofBlocks?.length ? 1 : 0) + (textLength > 1800 ? 1 : 0)));
}

function secondsFor(responseType, difficulty) {
  const base = { 'short-answer': 45, formula: 35, 'proof-outline': 150, 'worked-method': 120 }[responseType] || 60;
  return base + Math.max(0, difficulty - 2) * 20;
}

function relatedPastQuestions(item, pastRows = []) {
  const cardTerms = unique(terms(`${item.title || ''} ${item.recallCue || ''}`));
  if (!cardTerms.length) return [];
  const ranked = pastRows.map(row => {
    const rowTerms = new Set(terms(`${row.topic || ''} ${(row.topics || []).join(' ')} ${row.prompt || ''} ${row.text || ''}`));
    const overlap = cardTerms.reduce((score, term) => score + (rowTerms.has(term) ? 1 : 0), 0);
    return {row, overlap};
  }).filter(item => item.overlap > 0).sort((a, b) => b.overlap - a.overlap);
  return ranked.slice(0, 3).map(({row}) => ({year: row.year, number: row.number, page: row.page, key: `${row.year}:${row.number}:${row.page}`}));
}

function outcomeFor(courseId, chapter) {
  return `${courseId}:${chapter?.id || 'unmapped'}`;
}

export function buildRecallCard(item, course, chapter, pastRows = [], chapterIndex = 0, courseChapters = []) {
  const role = roleFor(item);
  const responseType = responseTypeFor(role);
  const difficulty = difficultyFor(item, role);
  const prerequisites = chapterIndex > 0 && courseChapters[chapterIndex - 1] ? [`${course.id}:${courseChapters[chapterIndex - 1].id}`] : [];
  return {
    ...item,
    recallVersion: RECALL_VERSION,
    recallRole: role,
    responseType,
    recallPrompt: promptFor(item, role),
    rubric: rubricFor(role),
    commonErrorTags: errorsFor(role),
    difficulty,
    expectedSeconds: secondsFor(responseType, difficulty),
    outcomeId: outcomeFor(course.id, chapter),
    outcomeLabel: chapter?.name || 'Course foundation',
    prerequisiteIds: prerequisites,
    examQuestionLinks: relatedPastQuestions(item, pastRows),
    sourcePage: item.page,
    stretchPrompt: role === 'definition' ? `Give one example and one near-miss for “${item.title || 'this definition'}”.` :
      role === 'theorem-use' ? `Name a situation where the hypotheses fail and the result cannot be applied.` :
      role === 'method' ? 'What would change if the main assumption were removed?' :
      'What common error would lose marks on this point?'
  };
}

export function normalizeCourseData(data, catalogItem, pastRows = []) {
  const course = {...data.course, id: catalogItem.id};
  const chapters = data.chapters || [];
  const all = [...(data.items || []), ...(data.examples || []), ...(data.methods || []), ...(data.derivations || [])];
  const uniqueEntries = [...new Map(all.map(item => [item.id, item])).values()];
  const recallCards = uniqueEntries.map(item => {
    const chapterIndex = chapters.findIndex(ch => item.page >= ch.range[0] && item.page <= ch.range[1]);
    return buildRecallCard(item, course, chapters[Math.max(0, chapterIndex)], pastRows, Math.max(0, chapterIndex), chapters);
  });
  return {...data, course, recallVersion: RECALL_VERSION, recallCards};
}

export function recallCardStats(cards, progress = {}, schedule = {}, mistakes = {}, now = Date.now()) {
  const total = cards.length;
  const mastered = cards.filter(card => progress[card.id]).length;
  const due = cards.filter(card => !schedule[card.id] || Number(schedule[card.id]?.due || 0) <= now).length;
  const weak = cards.filter(card => (Number(mistakes[card.id]?.count || mistakes[card.id] || 0) > 0)).length;
  const byOutcome = new Map();
  cards.forEach(card => {
    const row = byOutcome.get(card.outcomeId) || {id: card.outcomeId, label: card.outcomeLabel, total: 0, mastered: 0, due: 0, weak: 0};
    row.total += 1;
    if (progress[card.id]) row.mastered += 1;
    if (!schedule[card.id] || Number(schedule[card.id]?.due || 0) <= now) row.due += 1;
    if (Number(mistakes[card.id]?.count || mistakes[card.id] || 0) > 0) row.weak += 1;
    byOutcome.set(card.outcomeId, row);
  });
  return {total, mastered, due, weak, mastery: total ? Math.round(mastered / total * 100) : 0, outcomes: [...byOutcome.values()]};
}
