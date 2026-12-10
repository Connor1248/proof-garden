import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outputDir = path.join(root, 'recall-cards');
const courses = JSON.parse(fs.readFileSync(path.join(root, 'courses.json'), 'utf8'));
const pastQuestions = JSON.parse(fs.readFileSync(path.join(root, 'past-questions.json'), 'utf8'));
const editorialPath = path.join(outputDir, 'editorial-proof-overrides.json');
const editorialProofs = fs.existsSync(editorialPath) ? JSON.parse(fs.readFileSync(editorialPath, 'utf8')).proofs || {} : {};
const formalKinds = new Set(['Definition', 'Theorem', 'Lemma', 'Proposition', 'Corollary', 'Claim']);
const proofKinds = new Set(['Theorem', 'Lemma', 'Proposition', 'Corollary', 'Claim']);
const stopWords = new Set('the and for with from into this that what which where when does about state explain show prove use using each their your its are was can how why under between then than only one two three'.split(' '));
const errorsByRole = {
  definition: ['definition', 'hypothesis'],
  'theorem-use': ['hypothesis', 'method', 'justification'],
  proof: ['definition', 'hypothesis', 'justification'],
  method: ['method', 'setup', 'algebra'],
  derivation: ['algebra', 'sign-index', 'justification'],
  'worked-example': ['setup', 'algebra', 'sign-index'],
  counterexample: ['setup', 'justification', 'definition'],
  'exam-application': ['method', 'setup', 'justification']
};

function terms(value = '') { return String(value).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(word => word.length > 3 && !stopWords.has(word)); }
function unique(values) { return [...new Set(values.filter(Boolean))]; }
function uniqueNumbers(values) { return [...new Set(values)]; }
function entryKey(item) { return `${item.kind}|${String(item.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}|${String(item.statement || item.text || '').replace(/\s+/g, ' ').trim()}`; }
function formalRole(item) { return item.kind === 'Definition' ? 'definition' : 'theorem-use'; }
function responseType(role) { return role === 'proof' ? 'proof-outline' : ['method', 'derivation', 'worked-example', 'counterexample', 'exam-application'].includes(role) ? 'worked-method' : 'short-answer'; }
function rubric(role) {
  if (role === 'definition') return ['The definition is stated precisely', 'All hypotheses and conditions are included', 'Notation and boundary cases are explained'];
  if (role === 'proof') return ['The starting definitions or known results are correct', 'The decisive intermediate argument is present', 'The conclusion and hypotheses are justified'];
  if (role === 'theorem-use') return ['The statement and conclusion are accurate', 'All hypotheses are identified', 'The result’s use or consequence is explained'];
  if (role === 'method') return ['The method is selected for a stated reason', 'The steps are ordered and reproducible', 'A check or assumption is included'];
  if (role === 'derivation') return ['The target is identified', 'The key transformation is shown', 'The assumptions and final interpretation are justified'];
  if (role === 'counterexample') return ['The example satisfies the stated context', 'It breaks the tempting but false claim', 'The explanation identifies exactly why it breaks it'];
  return ['The setup is correct', 'The decisive steps are shown', 'The result is checked or interpreted'];
}
function examLinks(item, rows) {
  const cardTerms = unique(terms(`${item.title || ''} ${item.recallCue || ''}`));
  return rows.map(row => {
    const rowTerms = new Set(terms(`${row.topic || ''} ${(row.topics || []).join(' ')} ${row.prompt || ''} ${row.text || ''}`));
    return {row, overlap: cardTerms.reduce((score, term) => score + (rowTerms.has(term) ? 1 : 0), 0)};
  }).filter(result => result.overlap > 0).sort((a, b) => b.overlap - a.overlap).slice(0, 3).map(({row}) => ({year: row.year, number: row.number, page: row.page, key: `${row.year}:${row.number}:${row.page}`}));
}
function isCounterexample(item) { return item.kind === 'Example' && /counterexample|not preserved|does not|fails to|cannot|false|not hold|failure|patholog/i.test(`${item.title || ''} ${item.recallCue || ''} ${item.text || ''}`); }
function blockText(block) {
  return (block?.parts || []).map(part => part.kind === 'math' ? ` ${part.latex || ''} ` : part.text || '').join('');
}
const formalHeadingPattern = /\b(Definition|Theorem|Lemma|Proposition|Corollary|Claim)\s+(\d+(?:\.\d+)*)(?:\s*\(([^)\n]{2,180})\))?\s*:/gi;
function itemText(item) {
  if (item.text || item.statement) return String(item.text || item.statement);
  return (item.blocks || item.statementBlocks || []).map(blockText).join('\n');
}
function formalResultKey(kind, number, name = '') {
  const cleanName = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${kind}:${number}:${cleanName}`;
}
function compactNumber(value = '') { return String(value).replace(/[^0-9]/g, ''); }
function formalSections(item) {
  const source = itemText(item);
  const matches = [...source.matchAll(formalHeadingPattern)];
  return matches.map((match, index) => {
    const nextStart = matches[index + 1]?.index ?? source.length;
    const segment = source.slice(match.index, nextStart).trim();
    const labelEnd = match.index + match[0].length;
    const body = source.slice(labelEnd, nextStart).trim();
    const proofMatch = body.search(/\bProof(?:\s*\([^)]*\))?\s*(?:[.:]|$)/i);
    const contextMatch = body.search(/\b(?:Intuition|Warning|Remark|Note|Example)\s*(?:[.:]|$)/i);
    const stopAt = [proofMatch, contextMatch].filter(index => index >= 0).sort((a, b) => a - b)[0] ?? body.length;
    const statement = body.slice(0, stopAt)
      .replace(/\s+/g, ' ').trim();
    const proof = proofMatch >= 0 ? body.slice(proofMatch).replace(/\s+/g, ' ').trim() : '';
    const heading = {
      kind: match[1].replace(/^./, char => char.toUpperCase()),
      number: match[2],
      name: (match[3] || '').trim(),
      statement,
      proof,
      segment,
      key: formalResultKey(match[1].replace(/^./, char => char.toUpperCase()), match[2], (match[3] || '').trim())
    };
    return heading;
  });
}
function sectionScore(item, section) {
  if (item.kind !== section.kind) return -1;
  const titleTerms = unique(terms(item.title || '')).filter(term => term.length > 3);
  const nameTerms = unique(terms(section.name || '')).filter(term => term.length > 3);
  const overlap = nameTerms.filter(term => titleTerms.includes(term)).length;
  const nameScore = nameTerms.length ? overlap / nameTerms.length : 0;
  const numberMatch = compactNumber(item.number) && compactNumber(item.number) === compactNumber(section.number);
  if (numberMatch) return 9 + nameScore;
  if (nameTerms.length && nameScore >= 0.5) return 5 + nameScore + (overlap === nameTerms.length && titleTerms.length <= nameTerms.length + 1 ? 2 : 0);
  if (!nameTerms.length && numberMatch && formalSections(item).length === 1) return 3;
  return -1;
}
function matchingFormalSection(item) {
  const sections = formalSections(item);
  if (!sections.length) return null;
  return sections.map(section => ({section, score: sectionScore(item, section)}))
    .sort((a, b) => b.score - a.score)[0]?.score >= 0
    ? sections.map(section => ({section, score: sectionScore(item, section)})).sort((a, b) => b.score - a.score)[0].section
    : null;
}
function formalItemMatchesHeading(item, heading) {
  if (!formalKinds.has(item.kind) || item.kind !== heading.kind) return false;
  const sections = formalSections(item);
  const titleTerms = unique(terms(item.title || '')).filter(term => term.length > 3);
  const nameTerms = unique(terms(heading.name || '')).filter(term => term.length > 3);
  const overlap = nameTerms.filter(term => titleTerms.includes(term)).length;
  const nameScore = nameTerms.length ? overlap / nameTerms.length : 0;
  const numberMatch = compactNumber(item.number) && compactNumber(item.number) === compactNumber(heading.number);
  if (!sections.length) {
    const specificSource = /^(?:formal|note)-/i.test(item.id || '');
    return specificSource && (numberMatch || (nameTerms.length && overlap === nameTerms.length));
  }
  if (sections.some(section => section.key === heading.key)) return true;
  if (nameTerms.length && nameScore >= 0.5) return true;
  if (!nameTerms.length && numberMatch && sections.length === 1) return true;
  if (numberMatch && nameScore >= 0.25) return true;
  return false;
}
function extractFormalHeadings(entries) {
  const byKey = new Map();
  for (const item of entries) {
    for (const section of formalSections(item)) {
      if (/^(?:[ivx]+|[a-z])$/i.test(section.name.trim())) continue;
      const existing = byKey.get(section.key);
      if (!existing || section.segment.length > existing.segment.length) byKey.set(section.key, {...section, parent: item});
    }
  }
  return [...byKey.values()];
}
function derivedFormalItem(heading) {
  const parent = heading.parent;
  const nameSlug = (heading.name || 'statement').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
  const numberSlug = heading.number.replace(/\./g, '-');
  const statement = heading.statement || heading.segment;
  return {
    id: `${parent.id}--formal-${heading.kind.toLowerCase()}-${numberSlug}-${nameSlug}`,
    sourceId: parent.id,
    parentSourceId: parent.id,
    sourceIds: [parent.id],
    kind: heading.kind,
    number: heading.number,
    title: heading.name || `${heading.kind} ${heading.number}`,
    statement,
    text: heading.segment,
    blocks: paragraph(statement),
    statementBlocks: paragraph(statement),
    proofBlocks: heading.proof ? paragraph(heading.proof) : [],
    page: parent.page,
    endPage: parent.endPage,
    formalResultKey: heading.key,
    formalSection: heading,
    proofNote: heading.proof ? undefined : 'The source notes do not contain a captured proof for this result; reconstruct it from the hypotheses and linked notes.'
  };
}
function cleanBlock(block) {
  if (!block) return null;
  if (block.kind === 'math') return {kind: 'math', latex: block.latex || '', display: Boolean(block.display)};
  return {
    kind: block.kind || 'paragraph',
    parts: (block.parts || []).map(part => part.kind === 'math'
      ? {kind: 'math', latex: part.latex || '', display: Boolean(part.display)}
      : {kind: 'text', text: part.text || ''})
  };
}
function blockSize(blocks = []) { return JSON.stringify(blocks).length; }
function paragraph(text) { return text ? [{kind: 'paragraph', parts: [{kind: 'text', text: String(text).trim()}]}] : []; }
function clippedBlock(block, limit = 900, stopAt = null) {
  const clean = cleanBlock(block);
  if (!clean || clean.kind === 'math') return clean;
  let remaining = limit;
  const parts = [];
  let stopped = false;
  for (const part of clean.parts || []) {
    if (remaining <= 0 || stopped) break;
    if (part.kind === 'math') {
      parts.push(part);
      remaining -= String(part.latex || '').length;
      continue;
    }
    let text = part.text || '';
    if (stopAt) {
      const match = text.search(stopAt);
      if (match >= 0) {
        text = text.slice(0, match);
        stopped = true;
      }
    }
    if (!text) continue;
    let kept = text.slice(0, remaining);
    if (kept.length < text.length) {
      const boundary = Math.max(kept.lastIndexOf('. '), kept.lastIndexOf('; '), kept.lastIndexOf(', '), kept.lastIndexOf(' '));
      if (boundary > Math.floor(remaining * 0.55)) kept = kept.slice(0, boundary + 1);
    }
    parts.push({...part, text: kept});
    remaining -= kept.length;
    if (kept.length < text.length) break;
  }
  return parts.length ? {...clean, parts} : null;
}
function compactBlocks(sourceBlocks = [], maxChars = 2400, options = {}) {
  const blocks = sourceBlocks.filter(Boolean);
  if (!blocks.length) return [];
  const cleaned = blocks.map(cleanBlock).filter(Boolean);
  if (blockSize(cleaned) <= maxChars) return cleaned;
  const headCount = options.headCount || 3;
  const tailCount = options.tailCount || 1;
  const indexes = uniqueNumbers([
    ...Array.from({length: Math.min(headCount, cleaned.length)}, (_, index) => index),
    ...Array.from({length: Math.min(tailCount, cleaned.length)}, (_, index) => cleaned.length - 1 - index)
  ]).map(Number);
  const distinctIndexes = uniqueNumbers(indexes).sort((a, b) => a - b);
  const result = [];
  let remaining = maxChars;
  for (const index of distinctIndexes) {
    if (remaining <= 0) break;
    const block = clippedBlock(cleaned[index], Math.min(900, remaining));
    if (!block) continue;
    result.push(block);
    remaining -= JSON.stringify(block).length;
  }
  return result.length ? result : [clippedBlock(cleaned[0], maxChars)].filter(Boolean);
}
function compactStatementBlocks(item) {
  const sourceBlocks = item.statementBlocks?.length ? item.statementBlocks : item.blocks || [];
  const marker = /\b(?:Intuition|Warning|Remark|Note|Example|Proof)(?:\s*\([^)]*\))?\s*(?:[:.]|$)/i;
  const budget = 1600;
  const result = [];
  let stopped = false;
  for (const block of sourceBlocks) {
    if (stopped) break;
    const text = blockText(block);
    const clipped = clippedBlock(block, budget, marker);
    if (clipped) result.push(clipped);
    if (marker.test(text)) stopped = true;
    if (blockSize(result) >= budget) break;
  }
  if (result.length) return result;
  return paragraph(item.statement || item.text || '');
}
function proofSkeletonBlocks(item) {
  const sourceBlocks = item.proofBlocks?.length ? item.proofBlocks : item.blocks || item.statementBlocks || [];
  if (!sourceBlocks.length) {
    const sourceText = String(item.text || '');
    const proofStart = sourceText.search(/\bproof\s*\.?/i);
    return paragraph(proofStart >= 0 ? sourceText.slice(proofStart).split(/[□∎]/)[0] : item.proofNote || 'Reconstruct the proof from the stated hypotheses and conclusion.');
  }
  const cleaned = sourceBlocks.map(cleanBlock).filter(Boolean);
  const decisive = cleaned.map((block, index) => ({block, index, text: blockText(block)}))
    .filter(row => /\b(?:therefore|thus|hence|consequently|it follows|we obtain|which proves|as required|it remains|suffices)\b/i.test(row.text))
    .slice(0, 3).map(row => row.index);
  const indexes = uniqueNumbers([
    ...Array.from({length: Math.min(4, cleaned.length)}, (_, index) => index),
    ...decisive,
    ...Array.from({length: Math.min(2, cleaned.length)}, (_, index) => cleaned.length - 1 - index)
  ]).map(Number).sort((a, b) => a - b);
  const selected = indexes.map(index => cleaned[index]).filter(Boolean);
  return compactBlocks(selected, 1500, {headCount: Math.min(3, selected.length), tailCount: Math.min(1, selected.length)});
}
function conciseDefinitionText(item, sectionText) {
  const direct = String(item.statement || '').replace(/\s+/g, ' ').trim();
  let text = direct && direct.length < String(sectionText || '').length ? direct : String(sectionText || '').replace(/\s+/g, ' ').trim();
  const boundary = text.search(/\b(?:So a|This does|This also|This means|Remark|Example|Proof)\b/i);
  if (boundary > 80) text = text.slice(0, boundary).trim();
  return text;
}
function sourceBlocksFor(item, role) {
  if (role === 'proof') return item.proofBlocks?.length ? item.proofBlocks : item.blocks || item.statementBlocks || [];
  return item.statementBlocks?.length ? item.statementBlocks : item.blocks || [];
}
function answerBlocks(item, role) {
  if (item.formalSection) {
    if (role === 'proof') return item.formalSection.proof
      ? compactBlocks(paragraph(item.formalSection.proof), 1500, {headCount: 1, tailCount: 1})
      : proofSkeletonBlocks(item);
    if (item.formalSection.statement) {
      const statement = role === 'definition'
        ? conciseDefinitionText(item, item.formalSection.statement)
        : item.formalSection.statement;
      return compactBlocks(paragraph(statement), 1800, {headCount: 1, tailCount: 1});
    }
  }
  if (role === 'proof') return proofSkeletonBlocks(item);
  if (formalKinds.has(item.kind)) return compactStatementBlocks(item);
  return compactBlocks(item.blocks || item.statementBlocks || [], 1500, {headCount: 2, tailCount: 1});
}
function cardBase(item, course, chapters, chapter, chapterIndex, rows, role, suffix = 'recall', sourceIds = [item.id], parentResultIds = []) {
  const title = item.title || item.number || 'this topic';
  const editorialAnswer = suffix === 'proof'
    ? editorialProofs[course.id]?.[item.id] || editorialProofs[course.id]?.[item.parentSourceId]
    : null;
  let prompt;
  if (role === 'definition') prompt = `State the definition “${title}” precisely, including every condition and piece of notation.`;
  else if (role === 'proof') prompt = `Prove “${title}” from memory. State the starting definitions or known results, the decisive intermediate claim, and where each hypothesis is used.`;
  else if (role === 'theorem-use' && item.kind === 'Corollary') prompt = `State the corollary “${title}”, identify the theorem or result it follows from, and explain the consequence it gives.`;
  else if (role === 'theorem-use') prompt = `State “${title}”, list its hypotheses, and explain the idea or exam situation in which it is useful.`;
  else if (role === 'method') prompt = item.recallCue || `Reconstruct “${title}”: choose the method, give its ordered steps, and state the check that prevents a common error.`;
  else if (role === 'derivation') prompt = item.recallCue || `Reproduce the derivation “${title}”, showing the decisive intermediate step and its justification.`;
  else if (role === 'worked-example') prompt = item.recallCue || `Work through “${title}” from memory: set it up, show the decisive steps, and interpret the result.`;
  else if (role === 'counterexample') prompt = `Give and explain the counterexample in “${title}”. State the tempting claim it defeats and identify the exact failure.`;
  else prompt = item.recallCue || `Explain “${title}” as an exam answer: give the key idea, method, and justification.`;
  const difficulty = role === 'definition' ? 2 : role === 'proof' ? 4 : role === 'worked-example' || role === 'counterexample' ? 3 : 3;
  return {
    id: `${item.id}--${suffix}`,
    sourceId: item.sourceId || item.id,
    sourceIds: unique(sourceIds),
    parentResultIds: unique(parentResultIds),
    title,
    kind: item.kind,
    cardType: suffix === 'proof' ? 'proof' : role === 'counterexample' ? 'counterexample' : 'statement',
    recallRole: role,
    responseType: responseType(role),
    prompt,
    answerBlocks: editorialAnswer ? paragraph(editorialAnswer) : answerBlocks(item, role),
    ...(editorialAnswer ? {} : (() => {
      const fullSource = sourceBlocksFor(item, role);
      const compact = answerBlocks(item, role);
      return blockSize(fullSource) > 2600 && blockSize(fullSource) > blockSize(compact) * 1.35
        ? {sourceContextBlocks: fullSource.map(cleanBlock).filter(Boolean)}
        : {};
    })()),
    answerFormat: 'latex-mixed',
    ...(item.formalResultKey ? {formalResultKey: item.formalResultKey} : {}),
    ...(item.parentSourceId ? {derivedFromSourceId: item.parentSourceId} : {}),
    proofNote: editorialAnswer ? 'Editorial proof skeleton added because the source notes did not include a captured proof.' : item.proofNote,
    rubric: rubric(role),
    commonErrorTags: errorsByRole[role] || errorsByRole['exam-application'],
    difficulty,
    expectedSeconds: role === 'proof' ? 180 : role === 'definition' ? 60 : 120,
    outcomeId: `${course.id}:${chapter?.id || 'unmapped'}`,
    outcomeLabel: chapter?.name || 'Course foundation',
    prerequisiteIds: chapterIndex > 0 && chapters?.[chapterIndex - 1] ? [`${course.id}:${chapters[chapterIndex - 1].id}`] : [],
    examQuestionLinks: examLinks(item, rows),
    sourcePage: item.page,
    proofStatus: suffix === 'proof' ? (editorialAnswer ? 'editorial-proof' : (item.proofBlocks || []).length ? 'source-proof-available' : /\bproof\s*\.?/i.test(item.text || '') ? 'source-text-proof-available' : 'source-proof-missing') : undefined
  };
}

for (const course of courses) {
  const data = JSON.parse(fs.readFileSync(path.join(root, course.data), 'utf8'));
  const rows = pastQuestions[course.id] || [];
  const all = [...(data.items || []), ...(data.examples || []), ...(data.methods || []), ...(data.derivations || [])];
  const uniqueEntries = [];
  const sourceAliases = new Map();
  const seenContent = new Map();
  const distinctIds = [...new Map(all.map(item => [item.id, item])).values()];
  for (const item of distinctIds) {
    const existing = seenContent.get(entryKey(item));
    if (existing) sourceAliases.get(existing.id).push(item.id);
    else { seenContent.set(entryKey(item), item); sourceAliases.set(item.id, [item.id]); uniqueEntries.push(item); }
  }
  const extractedHeadings = extractFormalHeadings(distinctIds);
  const coveredHeadingKeys = new Set(extractedHeadings
    .filter(heading => distinctIds.some(item => item !== heading.parent && formalItemMatchesHeading(item, heading)))
    .map(heading => heading.key));
  const derivedEntries = extractedHeadings
    .filter(heading => !coveredHeadingKeys.has(heading.key))
    .map(derivedFormalItem);
  const cards = [];
  const previousFormalByChapter = new Map();
  for (const item of [...uniqueEntries, ...derivedEntries]) {
    const chapterIndex = (data.chapters || []).findIndex(chapter => item.page >= chapter.range[0] && item.page <= chapter.range[1]);
    const chapter = data.chapters[Math.max(0, chapterIndex)];
    const role = formalKinds.has(item.kind) ? formalRole(item) : item.kind === 'Method' ? 'method' : item.kind === 'Derivation' ? 'derivation' : item.kind === 'Example' ? 'worked-example' : 'exam-application';
    const sourceIds = item.sourceIds || sourceAliases.get(item.id) || [item.id];
    const previousFormal = previousFormalByChapter.get(chapter?.id || 'unmapped');
    const parentResultIds = item.kind === 'Corollary'
      ? item.parentSourceId ? [item.parentSourceId] : previousFormal ? [previousFormal.id] : []
      : [];
    const formalSection = item.formalSection || matchingFormalSection(item);
    if (formalSection) item.formalSection = formalSection;
    if (formalSection && !item.formalResultKey) item.formalResultKey = formalSection.key;
    if (formalKinds.has(item.kind) && !item.formalResultKey) {
      const matchingHeading = extractedHeadings
        .filter(heading => formalItemMatchesHeading(item, heading))
        .sort((a, b) => (sectionScore(item, b) - sectionScore(item, a)) || (a.key.length - b.key.length))[0];
      if (matchingHeading) item.formalResultKey = matchingHeading.key;
      else if (item.number) item.formalResultKey = formalResultKey(item.kind, item.number, item.title || '');
    }
    cards.push(cardBase(item, course, data.chapters, chapter, Math.max(0, chapterIndex), rows, role, 'recall', sourceIds, parentResultIds));
    if (proofKinds.has(item.kind)) cards.push(cardBase(item, course, data.chapters, chapter, Math.max(0, chapterIndex), rows, 'proof', 'proof', sourceIds, parentResultIds));
    if (isCounterexample(item)) cards.push(cardBase(item, course, data.chapters, chapter, Math.max(0, chapterIndex), rows, 'counterexample', 'counterexample', sourceIds, parentResultIds));
    if (formalKinds.has(item.kind)) previousFormalByChapter.set(chapter?.id || 'unmapped', item);
  }
  fs.mkdirSync(outputDir, {recursive: true});
  fs.writeFileSync(path.join(outputDir, `${course.id}.json`), JSON.stringify({version: 4, source: 'explicit-static', courseId: course.id, cards}, null, 2) + '\n');
  console.log(`${course.id}: ${cards.length} explicit cards`);
}
