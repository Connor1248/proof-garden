import courses from './courses.json' with { type: 'json' };

const courseKeys = ['progress', 'schedule', 'read-chapters', 'mistakes', 'past-questions', 'question-playlists', 'custom-cards'];
export const studyKeys = [
  'proof-garden:gamification',
  'proof-garden:study-year',
  'proof-garden:roadmap-practice',
  'proof-garden:exam-plan',
  'proof-garden:accessibility',
  ...courses.flatMap(course => courseKeys.map(key => `proof-garden:${course.id}:${key}`))
];
export const studyArrayKeys = courses.flatMap(course => ['custom-cards', 'question-playlists'].map(key => `proof-garden:${course.id}:${key}`));
export const studyScalarKeys = ['proof-garden:study-year'];
