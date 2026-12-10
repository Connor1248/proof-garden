import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {normalizeCourseData, RECALL_VERSION, RECALL_ROLES, RESPONSE_TYPES} from '../recall-reform.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'courses.json'), 'utf8'));
const pastQuestions = JSON.parse(fs.readFileSync(path.join(root, 'past-questions.json'), 'utf8'));
const errors = [];
const summary = [];

for (const course of catalog) {
  const raw = JSON.parse(fs.readFileSync(path.join(root, course.data), 'utf8'));
  const rows = pastQuestions[course.id] || [];
  const data = normalizeCourseData(raw, course, rows);
  const ids = new Set();
  for (const card of data.recallCards || []) {
    if (ids.has(card.id)) errors.push(`${course.id}: duplicate card id ${card.id}`);
    ids.add(card.id);
    if (card.recallVersion !== RECALL_VERSION) errors.push(`${course.id}:${card.id}: incorrect recall version`);
    if (!RECALL_ROLES.includes(card.recallRole)) errors.push(`${course.id}:${card.id}: invalid role ${card.recallRole}`);
    if (!RESPONSE_TYPES.includes(card.responseType)) errors.push(`${course.id}:${card.id}: invalid response type ${card.responseType}`);
    if (!card.recallPrompt || !card.rubric?.length) errors.push(`${course.id}:${card.id}: missing prompt or rubric`);
    if (!card.outcomeId || !card.outcomeLabel) errors.push(`${course.id}:${card.id}: missing outcome link`);
    if (!data.chapters.some(chapter => card.page >= chapter.range[0] && card.page <= chapter.range[1])) errors.push(`${course.id}:${card.id}: unmapped chapter`);
    for (const prerequisite of card.prerequisiteIds || []) if (!prerequisite.startsWith(`${course.id}:`)) errors.push(`${course.id}:${card.id}: invalid prerequisite ${prerequisite}`);
  }
  summary.push({id: course.id, cards: data.recallCards.length, outcomes: new Set(data.recallCards.map(card => card.outcomeId)).size, linkedExamCards: data.recallCards.filter(card => card.examQuestionLinks?.length).length});
}

console.log(JSON.stringify({version: RECALL_VERSION, courses: summary, errors}, null, 2));
if (errors.length) process.exitCode = 1;
