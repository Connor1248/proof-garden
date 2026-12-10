import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {normalizeCourseData, RECALL_VERSION, RECALL_ROLES, RESPONSE_TYPES} from '../recall-reform.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'courses.json'), 'utf8'));
const pastQuestions = JSON.parse(fs.readFileSync(path.join(root, 'past-questions.json'), 'utf8'));
const formalKinds = new Set(['Definition', 'Theorem', 'Lemma', 'Proposition', 'Corollary', 'Claim']);
const proofKinds = new Set(['Theorem', 'Lemma', 'Proposition', 'Corollary', 'Claim']);
const formalHeadingPattern = /\b(Definition|Theorem|Lemma|Proposition|Corollary|Claim)\s+(\d+(?:\.\d+)*)(?:\s*\(([^)\n]{2,180})\))?\s*:/gi;
const errors = [];
const warnings = [];
const summary = [];
function answerBlocksRenderable(blocks) {
  return Array.isArray(blocks) && blocks.length && blocks.every(block => {
    if (block.kind === 'math') return Boolean(block.html || block.latex);
    const parts = block.parts?.length ? block.parts : [{kind: 'text', text: block.text || ''}];
    return parts.every(part => part.kind !== 'math' || Boolean(part.html || part.latex));
  });
}
function formalKey(kind, number, name = '') {
  const cleanName = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${kind}:${number}:${cleanName}`;
}
function sourceText(item) {
  if (item.text || item.statement) return String(item.text || item.statement);
  return (item.blocks || item.statementBlocks || []).map(block => (block.parts || []).map(part => part.kind === 'math' ? part.latex || '' : part.text || '').join('')).join('\n');
}
function extractedFormalHeadings(entries) {
  const headings = new Map();
  for (const item of entries) {
    for (const match of sourceText(item).matchAll(formalHeadingPattern)) {
      if (/^(?:[ivx]+|[a-z])$/i.test((match[3] || '').trim())) continue;
      const kind = match[1].replace(/^./, char => char.toUpperCase());
      const key = formalKey(kind, match[2], (match[3] || '').trim());
      headings.set(key, {key, kind, number: match[2], name: (match[3] || '').trim()});
    }
  }
  return [...headings.values()];
}
function formalCardMatchesHeading(card, heading) {
  if (!card.formalResultKey || card.kind !== heading.kind) return false;
  if (card.formalResultKey === heading.key) return true;
  const prefix = `${heading.kind}:${heading.number}:`;
  if (!card.formalResultKey.startsWith(prefix)) return false;
  const meaningfulName = (heading.name || '').split(/\s+/).filter(word => word.replace(/[^A-Za-z]/g, '').length > 2);
  if (!meaningfulName.length) return true;
  const title = String(card.title || '').toLowerCase();
  const matchingWords = meaningfulName.filter(word => title.includes(word.toLowerCase().replace(/[’']/g, '')));
  return matchingWords.length / meaningfulName.length >= 0.5;
}

for (const course of catalog) {
  const raw = JSON.parse(fs.readFileSync(path.join(root, course.data), 'utf8'));
  const manifestPath = path.join(root, 'recall-cards', `${course.id}.json`);
  if (!fs.existsSync(manifestPath)) { errors.push(`${course.id}: missing explicit manifest`); continue; }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.source !== 'explicit-static') errors.push(`${course.id}: manifest is not marked explicit-static`);
  const data = normalizeCourseData(raw, course, pastQuestions[course.id] || [], manifest.cards);
  const sourceEntries = [...(raw.items || []), ...(raw.examples || []), ...(raw.methods || []), ...(raw.derivations || [])];
  const sourceIds = new Set(sourceEntries.map(item => item.id));
  const cardsBySource = new Map();
  const ids = new Set();
  for (const card of data.recallCards) {
    if (ids.has(card.id)) errors.push(`${course.id}: duplicate card id ${card.id}`);
    ids.add(card.id);
    const linkedSourceIds = Array.isArray(card.sourceIds) && card.sourceIds.length ? card.sourceIds : [card.sourceId];
    if (!linkedSourceIds.includes(card.sourceId) || linkedSourceIds.some(sourceId => !sourceIds.has(sourceId))) errors.push(`${course.id}:${card.id}: missing or invalid source links`);
    if ((card.parentResultIds || []).some(parentId => !sourceIds.has(parentId))) errors.push(`${course.id}:${card.id}: missing parent-result link`);
    if (card.kind === 'Corollary' && card.cardType === 'statement' && !card.parentResultIds?.length) errors.push(`${course.id}:${card.id}: corollary missing parent-result link`);
    if (!RECALL_ROLES.includes(card.recallRole)) errors.push(`${course.id}:${card.id}: invalid role ${card.recallRole}`);
    if (!RESPONSE_TYPES.includes(card.responseType)) errors.push(`${course.id}:${card.id}: invalid response type ${card.responseType}`);
    if (!card.prompt || !card.rubric?.length || !card.answerBlocks?.length) errors.push(`${course.id}:${card.id}: missing explicit prompt, model answer, or rubric`);
    if (card.answerFormat !== 'latex-mixed' || !answerBlocksRenderable(card.answerBlocks)) errors.push(`${course.id}:${card.id}: answer is not marked/renderable as mixed LaTeX`);
    if (!card.outcomeId || !card.outcomeLabel) errors.push(`${course.id}:${card.id}: missing outcome link`);
    if (!data.chapters.some(chapter => card.page >= chapter.range[0] && card.page <= chapter.range[1])) errors.push(`${course.id}:${card.id}: unmapped chapter`);
    for (const sourceId of linkedSourceIds) {
      const rows = cardsBySource.get(sourceId) || [];
      rows.push(card);
      cardsBySource.set(sourceId, rows);
    }
    if (card.quality?.flags?.length) warnings.push(`${course.id}:${card.id}: ${card.quality.flags.join(', ')}`);
  }
  for (const source of sourceEntries) {
    const rows = cardsBySource.get(source.id) || [];
    if (!rows.some(card => card.cardType === 'statement')) errors.push(`${course.id}:${source.id}: missing explicit statement card`);
    if (proofKinds.has(source.kind) && !rows.some(card => card.cardType === 'proof')) errors.push(`${course.id}:${source.id}: missing explicit proof card`);
  }
  const expectedFormal = extractedFormalHeadings(sourceEntries);
  for (const heading of expectedFormal) {
    if (!data.recallCards.some(card => card.cardType === 'statement' && formalCardMatchesHeading(card, heading))) errors.push(`${course.id}: missing individual ${heading.kind} ${heading.number}${heading.name ? ` (${heading.name})` : ''} statement card`);
    if (proofKinds.has(heading.kind) && !data.recallCards.some(card => card.cardType === 'proof' && formalCardMatchesHeading(card, heading))) errors.push(`${course.id}: missing individual ${heading.kind} ${heading.number}${heading.name ? ` (${heading.name})` : ''} proof card`);
  }
  const formal = sourceEntries.filter(item => formalKinds.has(item.kind));
  const proofCards = data.recallCards.filter(card => card.cardType === 'proof');
  const proofGaps = proofCards.filter(card => card.proofStatus === 'source-proof-missing').length;
  const proofEditorialAnswers = proofCards.filter(card => card.proofStatus === 'editorial-proof').length;
  if (proofGaps) errors.push(`${course.id}: ${proofGaps} proof cards still lack a source or editorial answer`);
  summary.push({id: course.id, sourceEntries: sourceEntries.length, mergedSourceEntries: sourceEntries.length - new Set(data.recallCards.map(card => card.sourceId)).size, explicitCards: data.recallCards.length, formalResults: formal.length, proofCards: proofCards.length, proofAnswersFromSource: proofCards.length - proofEditorialAnswers - proofGaps, proofEditorialAnswers, proofEditorialGaps: proofGaps, counterexamples: data.recallCards.filter(card => card.cardType === 'counterexample').length});
}

console.log(JSON.stringify({version: RECALL_VERSION, courses: summary, errors, warnings}, null, 2));
if (errors.length) process.exitCode = 1;
