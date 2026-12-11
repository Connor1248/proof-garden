export const RECALL_VERSION = 4;

export const RECALL_ROLES = [
  'definition', 'theorem-use', 'proof', 'derivation', 'method',
  'worked-example', 'counterexample', 'misconception', 'exam-application'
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

function sourceById(data) {
  return new Map([
    ...(data.items || []),
    ...(data.examples || []),
    ...(data.methods || []),
    ...(data.derivations || [])
  ].map(item => [item.id, item]));
}

function chapterFor(chapters, page) {
  return chapters.find(chapter => page >= chapter.range[0] && page <= chapter.range[1]);
}

function answerLengthFor(card, source) {
  const blocks = card.answerBlocks || source?.statementBlocks || source?.blocks || [];
  if (Array.isArray(blocks) && blocks.length) return JSON.stringify(blocks).length;
  return String(source?.text || source?.statement || '').length;
}
function qualityFor(card, source) {
  const answerLength = answerLengthFor(card, source);
  const flags = [];
  if (!card.prompt || card.prompt.length < 18) flags.push('prompt-too-short');
  if (answerLength > 4200) flags.push('model-answer-too-long');
  if (card.cardType === 'proof' && card.proofStatus === 'source-proof-missing') flags.push('proof-needs-editorial-answer');
  if (card.cardType !== 'proof' && card.recallRole !== 'definition' && answerLength > 2800) flags.push('consider-answer-chunking');
  return {score: Math.max(0, 100 - flags.length * 20), flags};
}

export function normalizeCourseData(data, catalogItem, pastRows = [], authoredCards = []) {
  if (!Array.isArray(authoredCards) || !authoredCards.length) throw new Error(`Missing explicit recall-card manifest for ${catalogItem.id}`);
  const chapters = data.chapters || [];
  const sources = sourceById(data);
  const recallCards = authoredCards.map(authored => {
    // Older authored manifests can be self-contained and use source-page IDs
    // that are not present in the current course catalog. Keep those cards
    // usable by treating their own metadata as the source record.
    const source = sources.get(authored.sourceId) || authored;
    const page = authored.sourcePage || source.page;
    const chapter = chapterFor(chapters, page);
    return {
      ...source,
      ...authored,
      id: authored.id,
      sourceId: source.id || authored.sourceId,
      page,
      endPage: source.endPage || authored.endPage || page,
      chapterId: chapter?.id || null,
      chapterName: chapter?.name || 'Course foundation',
      recallVersion: RECALL_VERSION,
      recallPrompt: authored.prompt,
      quality: qualityFor(authored, source),
      examQuestionLinks: authored.examQuestionLinks || [],
      prerequisiteIds: authored.prerequisiteIds || [],
      commonErrorTags: authored.commonErrorTags || [],
      rubric: authored.rubric || []
    };
  });
  return {...data, course: {...data.course, id: catalogItem.id}, recallVersion: RECALL_VERSION, recallCards};
}

export function recallCardStats(cards, progress = {}, schedule = {}, mistakes = {}, now = Date.now()) {
  const total = cards.length;
  const mastered = cards.filter(card => progress[card.id]).length;
  const due = cards.filter(card => !schedule[card.id] || Number(schedule[card.id]?.due || 0) <= now).length;
  const weak = cards.filter(card => Number(mistakes[card.id]?.count || mistakes[card.id] || 0) > 0).length;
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
