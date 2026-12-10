import { initializeAccounts } from './account-ui.js';
import { accountId, getStudyItem, setStudyItem } from './study-storage.js';
import { RECALL_VERSION, RECALL_ERROR_TAGS, normalizeCourseData, recallCardStats } from './recall-reform.js';

const state = {
  catalog: [], data: null, courseId: null, view: 'roadmap', chapter: null,
  page: 4, query: '', searchIndex: 0, searchMatches: [], filter: 'All', recall: [], recallIndex: 0,
  showAnswer: false, readerMode: 'pdf', sheetLibrary: {}, selectedSheetId: null, sectionLibrary: {}, pastQuestions: {},
  studyYear: 'ia',
  customCards: [], customSession: null, customSessionIndex: 0, customShowAnswer: false, customEditingId: null,
  courseSession: null, courseSessionIndex: 0, courseSessionShowAnswer: false, courseSessionComplete: false, sessionTopics: [], sessionMissedLimit: '10', examSession: null, examIndex: 0, examStartedAt: 0, examQuestionStartedAt: 0, examDuration: 45, examTimer: null, examMixed: false, examPlan: null, confidenceRating: 3,
  reviewResponse: '', reviewRubric: [], reviewErrorTags: [], reviewHistory: [], recallMigrationNotice: false, crossCourseMode: false, crossCourseCards: [], allCourseData: {}
};
const root = document.querySelector('#view-root');
let progress = {};
let schedule = {};
let readChapters = {};
let mistakes = {};
const gameStorageKey = 'proof-garden:gamification';
const studyYearStorageKey = 'proof-garden:study-year';
const roadmapPracticeStorageKey = 'proof-garden:roadmap-practice';
const examPlanStorageKey = 'proof-garden:exam-plan';
const accessibilityStorageKey = 'proof-garden:accessibility';
const errorTypes = [
  ['method', 'Did not recognise the method'],
  ['definition', 'Misunderstood a definition'],
  ['hypothesis', 'Missed a hypothesis'],
  ['justification', 'Missing justification'],
  ['algebra', 'Algebra or calculation error'],
  ['sign-index', 'Sign or index error'],
  ['setup', 'Poor setup or modelling'],
  ['explanation', 'Lost marks through explanation'],
  ['time', 'Time pressure'],
  ['careless', 'Careless mistake']
];
let game = loadGameState();
const $ = (selector, element = document) => element.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const unique = values => [...new Set((values || []).filter(Boolean))];
const chapter = id => state.data.chapters.find(item => item.id === id);
const entries = () => state.data.recallCards || [...state.data.items, ...(state.data.examples || []), ...(state.data.methods || []), ...(state.data.derivations || [])];
const storageKey = name => `proof-garden:${state.courseId}:${name}`;
const pdfURL = page => `${state.data.course.source}#page=${page}&view=FitH`;
const safeText = value => esc(value || '').replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>');
const routeViews = new Set(['home','learn','results','custom-cards','sheets','past-questions','review','custom-session','exam-mode','foundation-dashboard']);
const studyYears = {ia:{label:'Part IA', rank:1}, ib:{label:'Part IB', rank:2}, ii:{label:'Part II', rank:3}};

function loadStudyYear() {
  const saved = readStorage(studyYearStorageKey);
  state.studyYear = Object.hasOwn(studyYears, saved) ? saved : 'ia';
  document.querySelectorAll('#study-year, #roadmap-year-select').forEach(select => { select.value = state.studyYear; });
}
function setStudyYear(value) {
  if (!Object.hasOwn(studyYears, value) || value === state.studyYear) return;
  state.studyYear = value;
  setStudyItem(studyYearStorageKey, value);
  // The eligible previous-year pool changes with the selected year, so never
  // carry a trio across a year change.
  setStudyItem(roadmapPracticeStorageKey, null);
  document.querySelectorAll('#study-year, #roadmap-year-select').forEach(select => { select.value = value; });
  render();
}
function selectedYearRank() { return studyYears[state.studyYear]?.rank || 1; }
function courseYearRank(courseId) {
  const course = state.catalog.find(item => item.id === courseId);
  if (course?.code === '1A') return 1;
  if (course?.code === '1B') return 2;
  const roadmapYear = triposRoadmap.years.find(year => year.courses.some(([id]) => id === courseId));
  return roadmapYear?.id === 'ii' ? 3 : roadmapYear?.id === 'ib' ? 2 : 1;
}
function isPreviousYearCourse(courseId) { return courseYearRank(courseId) < selectedYearRank(); }
function courseTitle(courseId) { return state.catalog.find(item => item.id === courseId)?.title || triposRoadmap.years.flatMap(year => year.courses).find(([id]) => id === courseId)?.[1] || courseId; }

function readRoute() {
  const raw = location.hash.replace(/^#/, '');
  if (!raw || raw === 'roadmap') return {view:'roadmap'};
  const params = new URLSearchParams(raw);
  const view = routeViews.has(params.get('view')) ? params.get('view') : 'home';
  const page = Number(params.get('page'));
  return {
    courseId: params.get('course') || null,
    view,
    chapter: params.get('chapter') || null,
    page: Number.isFinite(page) && page > 0 ? page : null
  };
}

function routeHash(view = state.view, courseId = state.courseId, chapterId = state.chapter, page = state.page) {
  if (view === 'roadmap') return '#roadmap';
  const params = new URLSearchParams({course: courseId || '', view});
  if (view === 'learn' && chapterId) params.set('chapter', chapterId);
  if (view === 'learn' && page) params.set('page', String(page));
  return `#${params.toString()}`;
}

function syncRoute({replace = false} = {}) {
  const hash = routeHash();
  if (location.hash === hash) return;
  history[replace ? 'replaceState' : 'pushState']({}, '', hash);
}

function setActiveNav(view) {
  document.querySelectorAll('.nav-item').forEach(button => {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}

function readStorage(key) {
  try { return JSON.parse(getStudyItem(key) || '{}'); }
  catch { return {}; }
}
function recallStorageKey(name, courseId = state.courseId) { return `proof-garden:${courseId}:recall-v${RECALL_VERSION}-${name}`; }
function ensureRecallMigration(courseId) {
  const base = `proof-garden:${courseId}`;
  const version = Number(getStudyItem(`${base}:recall-version`) || 0);
  if (version >= RECALL_VERSION) return false;
  const legacy = {
    progress: readStorage(`${base}:progress`),
    schedule: readStorage(`${base}:schedule`),
    mistakes: readStorage(`${base}:mistakes`)
  };
  if (Object.values(legacy).some(value => Object.keys(value).length)) {
    setStudyItem(`${base}:legacy-recall-v1`, {archivedAt: Date.now(), ...legacy});
  }
  setStudyItem(`${base}:recall-v${RECALL_VERSION}-progress`, {});
  setStudyItem(`${base}:recall-v${RECALL_VERSION}-schedule`, {});
  setStudyItem(`${base}:recall-v${RECALL_VERSION}-mistakes`, {});
  setStudyItem(`${base}:recall-v${RECALL_VERSION}-history`, []);
  setStudyItem(`${base}:recall-version`, RECALL_VERSION);
  return true;
}
function emptyGameState() { return {xp:0,rewards:[],studyDays:[],lastStudyDay:null,currentStreak:0,longestStreak:0,graceAvailable:true,needsPractice:{}}; }
function loadGameState() {
  try {
    const saved = JSON.parse(getStudyItem(gameStorageKey) || 'null') || {};
    const loaded = {...emptyGameState(),...saved};
    loaded.rewards = Array.isArray(loaded.rewards) ? loaded.rewards : [];
    loaded.studyDays = Array.isArray(loaded.studyDays) ? loaded.studyDays : [];
    loaded.needsPractice = loaded.needsPractice && typeof loaded.needsPractice === 'object' ? loaded.needsPractice : {};
    loaded.xp = loaded.rewards.reduce((sum,reward) => sum + (Number(reward.amount) || 0), 0);
    return loaded;
  } catch { return emptyGameState(); }
}
function saveGameState() { setStudyItem(gameStorageKey, game); }
function emptyExamPlan() { return {version:1, examDate:'', targetGrade:'2.1', weeklyMinutes:300, prioritizedCourses:[], mustKnow:[]}; }
function loadExamPlan() {
  const saved = readStorage(examPlanStorageKey), fresh = emptyExamPlan();
  return {...fresh, ...saved, prioritizedCourses:Array.isArray(saved.prioritizedCourses) ? saved.prioritizedCourses : [], mustKnow:Array.isArray(saved.mustKnow) ? saved.mustKnow : []};
}
function saveExamPlan(value) { state.examPlan = {...emptyExamPlan(), ...value}; setStudyItem(examPlanStorageKey, state.examPlan); }
function loadAccessibility() {
  const saved = readStorage(accessibilityStorageKey), settings = {textSize:'default',readerWidth:'standard',contrast:false,...saved};
  document.body.classList.toggle('access-large-text', settings.textSize === 'large');
  document.body.classList.toggle('access-high-contrast', Boolean(settings.contrast));
  document.body.dataset.readerWidth = settings.readerWidth;
  const textSize=$('#text-size-setting'), readerWidth=$('#reader-width-setting'), contrast=$('#contrast-setting');
  if (textSize) textSize.value=settings.textSize;
  if (readerWidth) readerWidth.value=settings.readerWidth;
  if (contrast) contrast.checked=Boolean(settings.contrast);
}
function saveAccessibility() {
  const settings={textSize:$('#text-size-setting')?.value || 'default',readerWidth:$('#reader-width-setting')?.value || 'standard',contrast:Boolean($('#contrast-setting')?.checked)};
  setStudyItem(accessibilityStorageKey, settings); loadAccessibility();
}
function examDaysRemaining() {
  const date = state.examPlan?.examDate;
  if (!date) return null;
  const parsed = Date.parse(`${date}T23:59:59`);
  return Number.isFinite(parsed) ? Math.ceil((parsed - Date.now()) / 86400000) : null;
}
function final14Mode() { const days = examDaysRemaining(); return Number.isFinite(days) && days >= 0 && days <= 14; }
function examPlanCourseIds() {
  const selected = (state.examPlan?.prioritizedCourses || []).filter(id => state.catalog.some(course => course.id === id));
  return selected.length ? selected : state.courseId ? [state.courseId] : [];
}
function courseDisplayName(id) { return state.catalog.find(course => course.id === id)?.title || id; }
function questionMarksAvailable(row) { return Number(row.marks) || (pastQuestionSection(row) === 'long' ? 30 : 15); }
function examAwareIntervals() {
  const days = examDaysRemaining();
  if (days !== null && days >= 0 && days <= 14) return [900000, 21600000, 86400000, 172800000, 345600000, 604800000];
  if (days !== null && days >= 0 && days <= 45) return [1800000, 86400000, 172800000, 432000000, 864000000, 1728000000];
  return [1800000, 86400000, 172800000, 604800000, 1209600000, 2592000000];
}
function reviewCalibration() {
  const records = Object.values(schedule).flatMap(record => Array.isArray(record?.confidenceHistory) ? record.confidenceHistory : []);
  if (!records.length) return null;
  const error = records.reduce((sum, item) => sum + Math.abs(Number(item.confidence) - (item.correct ? 5 : 1)), 0) / records.length;
  return Math.round(Math.max(0, 100 - error / 4 * 100));
}
function dailyStudyPlan() {
  const weekly = Math.max(60, Number(state.examPlan?.weeklyMinutes) || 300), daily = Math.max(20, Math.round(weekly / 7));
  const due = unlockedEntries().filter(item => !schedule[item.id] || schedule[item.id].due <= Date.now()).length;
  const hard = pastQuestionRows().map(questionMeta).filter(row => ['incorrect','solution','revisit'].includes(questionRecord(pastQuestionProgress(), row).outcome)).length;
  const days = examDaysRemaining();
  const recall = Math.min(30, Math.max(8, Math.round(daily * (days !== null && days <= 14 ? .25 : .35))));
  const questions = Math.max(10, Math.round(daily * (days !== null && days <= 14 ? .55 : .45)));
  const errors = Math.max(5, daily - recall - questions);
  const chunks = [`${recall} min of recall`];
  if (questions) chunks.push(`${questions} min of ${days !== null && days <= 14 ? 'timed' : 'past-question'} practice`);
  if (hard || errors) chunks.push(`${errors} min repairing ${hard || 'your'} weak ${hard === 1 ? 'question' : 'areas'}`);
  return {daily, due, hard, days, text:chunks.join(', ') + '.'};
}
function localDateKey(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function dateGap(earlier, later) { return Math.round((Date.parse(`${later}T00:00:00Z`)-Date.parse(`${earlier}T00:00:00Z`))/86400000); }
function displayedStreak() {
  if (!game.lastStudyDay) return 0;
  const gap=dateGap(game.lastStudyDay,localDateKey());
  return gap<=1 || (gap===2 && game.graceAvailable) ? game.currentStreak : 0;
}
function recordStudyDay() {
  const today = localDateKey();
  if (game.lastStudyDay === today) return;
  if (!game.lastStudyDay) game.currentStreak = 1;
  else {
    const gap = dateGap(game.lastStudyDay, today);
    if (gap === 1) {
      game.currentStreak += 1;
      if (game.currentStreak % 7 === 0) game.graceAvailable = true;
    } else if (gap === 2 && game.graceAvailable) {
      game.currentStreak += 1;
      game.graceAvailable = false;
    } else game.currentStreak = 1;
  }
  game.longestStreak = Math.max(game.longestStreak,game.currentStreak);
  game.lastStudyDay = today;
  if (!game.studyDays.includes(today)) game.studyDays.push(today);
  saveGameState(); updateGamificationHeader();
}
function updateGamificationHeader() {
  const streak = $('#streak-label'), xp = $('#xp-label');
  const current=displayedStreak();
  if (streak) streak.textContent = `🔥 ${current} day${current === 1 ? '' : 's'} streak`;
  if (xp) xp.textContent = `✦ ${game.xp.toLocaleString()} XP`;
}
function showXPToast(amount, reason) {
  const toast = document.createElement('div');
  toast.className = 'xp-toast'; toast.setAttribute('role','status');
  toast.textContent = `+${amount} XP · ${reason}`;
  document.body.append(toast); setTimeout(() => toast.remove(),2400);
}
function awardXP(amount, category, courseId, reference, daily = false) {
  recordStudyDay();
  const key = `${category}:${courseId}:${reference}${daily ? `:${localDateKey()}` : ''}`;
  if (game.rewards.some(reward => reward.key === key)) return false;
  game.rewards.push({key,courseId,amount,category,at:Date.now()});
  game.xp += amount; saveGameState(); updateGamificationHeader();
  showXPToast(amount,category === 'lesson' ? 'lesson complete' : category === 'practice' ? 'practice attempt' : 'tricky topic review');
  return true;
}
function chapterForItem(item) { return state.data.chapters.find(ch => item.page >= ch.range[0] && item.page <= ch.range[1]); }
function trickyKey(courseId, chapterId) { return `${courseId}:${chapterId}`; }
function markTrickyItem(item) {
  const owner = chapterForItem(item); if (!owner) return;
  const key = trickyKey(state.courseId,owner.id), record = game.needsPractice[key] || {courseId:state.courseId,chapterId:owner.id,itemIds:[]};
  if (!record.itemIds.includes(item.id)) record.itemIds.push(item.id);
  record.updatedAt=localDateKey(); game.needsPractice[key]=record; saveGameState();
}
function clearTrickyItem(item) {
  const owner = chapterForItem(item); if (!owner) return;
  const key = trickyKey(state.courseId,owner.id), record = game.needsPractice[key];
  if (!record) return;
  record.itemIds = record.itemIds.filter(id => id !== item.id);
  if (!record.itemIds.length) delete game.needsPractice[key];
  saveGameState();
}
function mistakeCount(item) { const record=mistakes[item.id]; return Math.max(0,Number(typeof record==='number'?record:record?.count)||0); }
function recordMistake(item) {
  const count=mistakeCount(item)+1;
  mistakes[item.id]={...(mistakes[item.id] || {}),count,lastAt:Date.now()};
  setStudyItem(recallStorageKey('mistakes'), mistakes);
  return count;
}
function saveProgress() { setStudyItem(recallStorageKey('progress'), progress); }
function saveChapters() { setStudyItem(storageKey('read-chapters'), readChapters); }
function resetSavedProgress(scope) {
  const ids = scope === 'all' ? state.catalog.map(course => course.id) : [state.courseId];
  for (const id of ids) {
    for (const key of ['read-chapters', 'past-questions', 'question-playlists']) {
      setStudyItem(`proof-garden:${id}:${key}`, null);
    }
    for (const key of ['progress', 'schedule', 'mistakes', 'history']) setStudyItem(`proof-garden:${id}:recall-v${RECALL_VERSION}-${key}`, null);
    setStudyItem(`proof-garden:${id}:recall-version`, RECALL_VERSION);
  }
  if (scope === 'all') { game=emptyGameState(); saveGameState(); setStudyItem(roadmapPracticeStorageKey, null); }
  else {
    game.rewards=game.rewards.filter(reward => reward.courseId !== state.courseId);
    game.xp=game.rewards.reduce((sum,reward) => sum+reward.amount,0);
    for (const [key,value] of Object.entries(game.needsPractice)) if (value.courseId === state.courseId) delete game.needsPractice[key];
    saveGameState();
  }
  progress = {}; schedule = {}; readChapters = {};
  mistakes = {};
  state.recall = []; state.recallIndex = 0; state.showAnswer = false;
  state.confidenceRating = 3;
  state.reviewResponse = ''; state.reviewRubric = []; state.reviewErrorTags = []; state.reviewHistory = [];
  state.courseSession = null; state.courseSessionIndex = 0; state.courseSessionShowAnswer = false; state.courseSessionComplete = false;
  const first = state.data.chapters[0];
  goto('home', {chapter:first?.id || null, page:first?.range[0] || 1});
}

function doneCount() { return Object.values(progress).filter(Boolean).length; }
function indexCount() { return entries().length; }
function canOpenChapter(id) {
  const index = state.data.chapters.findIndex(item => item.id === id);
  if (isPreviousYearCourse(state.courseId)) return index >= 0;
  return index >= 0 && state.data.chapters.slice(0, index).every(item => readChapters[item.id]);
}
function unlockedEntries() {
  if (isPreviousYearCourse(state.courseId)) return entries();
  return entries().filter(item => {
    const owner = state.data.chapters.find(ch => item.page >= ch.range[0] && item.page <= ch.range[1]);
    return owner && readChapters[owner.id];
  });
}
function chapterCards(ch) { return entries().filter(item => item.page >= ch.range[0] && item.page <= ch.range[1]); }
function reviewStage(item) {
  const record = schedule[item.id];
  if (!record) return -1;
  if (Number.isInteger(record?.stage)) return record.stage;
  return Math.max(0, Math.min(5, Number(record?.streak || 0) - 1));
}
function pickRecallSet(ready) {
  const now = Date.now();
  const rank = item => {
    const record = schedule[item.id] || {};
    const due = !record.due ? 850 : Math.max(0, now - Number(record.due));
    const misses = mistakeCount(item) * 160;
    const confidence = Array.isArray(record.confidenceHistory) && record.confidenceHistory.length
      ? Math.max(...record.confidenceHistory.slice(-3).map(entry => 6 - Number(entry.confidence || 3))) * 30 : 0;
    const stale = record.lastReviewed ? Math.min(120, (now - Number(record.lastReviewed)) / 86400000 * 12) : 80;
    const examBoost = final14Mode() ? (item.difficulty >= 3 ? 65 : 15) : 0;
    return due + misses + confidence + stale + examBoost;
  };
  const groups = new Map();
  ready.forEach(item => {
    const key = item.outcomeId || item.recallRole || item.kind;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  groups.forEach(items => items.sort((a, b) => rank(b) - rank(a)));
  const chosen = [];
  while ([...groups.values()].some(items => items.length)) {
    const round = [...groups.entries()].sort(([, a], [, b]) => (rank(b[0]) - rank(a[0])));
    for (const [, items] of round) if (items.length) chosen.push(items.shift());
  }
  return chosen;
}

function loadCourseStudy() {
  state.recallMigrationNotice = ensureRecallMigration(state.courseId);
  progress = readStorage(recallStorageKey('progress'));
  schedule = readStorage(recallStorageKey('schedule'));
  readChapters = readStorage(storageKey('read-chapters'));
  mistakes = readStorage(recallStorageKey('mistakes'));
  state.reviewHistory = readStorage(recallStorageKey('history'));
  if (!Array.isArray(state.reviewHistory)) state.reviewHistory = [];
  try { state.customCards = JSON.parse(getStudyItem(storageKey('custom-cards')) || '[]'); }
  catch { state.customCards = []; }
  if (!Array.isArray(state.customCards)) state.customCards = [];
  state.customSession = null; state.customSessionIndex = 0; state.customShowAnswer = false; state.customEditingId = null;
  state.courseSession = null; state.courseSessionIndex = 0; state.courseSessionShowAnswer = false; state.courseSessionComplete = false; state.sessionTopics = [];
  state.recall = []; state.recallIndex = 0; state.showAnswer = false;
  state.confidenceRating = 3;
  state.reviewResponse = ''; state.reviewRubric = []; state.reviewErrorTags = [];
  state.examPlan = loadExamPlan();
  clearInterval(state.examTimer); state.examSession = null;
}

async function loadCourse(id, {syncUrl = true} = {}) {
  const course = state.catalog.find(item => item.id === id);
  if (!course) return;
  const response = await fetch(course.data);
  if (!response.ok) throw new Error(`Could not load ${course.title}`);
  const rawData = await response.json();
  state.data = normalizeCourseData(rawData, course, pastQuestionRowsForCourse(course.id));
  state.allCourseData[course.id] = state.data;
  state.courseId = course.id;
  loadCourseStudy();
  state.view = 'home'; state.chapter = state.data.chapters[0]?.id || null;
  state.page = state.data.chapters[0]?.range[0] || 1;
  const firstSheet = state.sheetLibrary[id]?.sheets?.[0];
  state.selectedSheetId = firstSheet?.id || null;
  state.query = ''; state.filter = 'All'; state.recall = [];
  state.recallIndex = 0; state.showAnswer = false; state.readerMode = 'pdf';
  localStorage.setItem('proof-garden:last-course', id);
  setActiveNav('home');
  if (syncUrl) syncRoute();
  updateCoursePicker(); render(); window.scrollTo(0, 0);
}

function updateCoursePicker() {
  $('#library-label').textContent = state.data.course.title;
  $('#active-course').textContent = state.data.course.title.toUpperCase();
  document.title = `Proof Garden — ${state.data.course.title}`;
}

function closeSidebar({focus = false} = {}) {
  const sidebar = $('#sidebar'), menu = $('#menu-toggle');
  if (!sidebar || !menu) return;
  sidebar.classList.remove('open');
  menu.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('menu-open');
  if (focus) menu.focus();
}

function openSidebar() {
  const sidebar = $('#sidebar'), menu = $('#menu-toggle');
  if (!sidebar || !menu) return;
  sidebar.classList.add('open');
  menu.setAttribute('aria-expanded', 'true');
  document.body.classList.add('menu-open');
  sidebar.querySelector('a, button:not([disabled])')?.focus();
}

function goto(view, extras = {}) {
  state.view = view; Object.assign(state, extras); state.query = '';
  if (view !== 'review') { state.crossCourseMode = false; state.crossCourseCards = []; }
  setActiveNav(view);
  closeSidebar();
  syncRoute();
  render(); window.scrollTo(0, 0);
}

function chapterNav() {
  $('#chapter-nav').innerHTML = state.data.chapters.map(item => {
    const open = canOpenChapter(item.id), done = Boolean(readChapters[item.id]);
    const active = state.chapter === item.id;
    return `<button class="chapter-link ${active ? 'active' : ''} ${open ? '' : 'locked'}" data-ch="${esc(item.id)}" ${open ? '' : 'disabled'} ${active ? 'aria-current="location"' : ''}><span class="roadmap-state">${done ? '✓' : open ? '○' : '🔒'}</span>${esc(item.name)}</button>`;
  }
  ).join('');
  document.querySelectorAll('[data-ch]').forEach(button => button.onclick = () => {
    const item = chapter(button.dataset.ch);
    goto('learn', {chapter:item.id, page:item.range[0]});
  });
}

function pastQuestionRows() {
  return pastQuestionRowsForCourse(state.courseId);
}
function pastQuestionRowsForCourse(courseId) {
  const rows = state.pastQuestions[courseId] || [];
  return rows.filter(row => !(courseId === 'optimisation' && row.year === '2019' && row.number === '8S'))
    .map(row => {
      // The legacy 2002 quantum parser split the second question's tail out as “2M”.
      // Present the real question label and its question-only crop instead of exposing
      // a duplicate, incomplete parser artefact in the question log.
      if (courseId === 'quantum-mechanics' && row.year === '2002' && row.number === '2M') {
        return {...row, number:'18D', section:'long', prompt:'Quantum Mechanics. A quantum mechanical particle of mass M moves in one dimension in the presence of a negative delta function potential. Write down the time-independent Schrödinger equation, derive the jump condition at x=0, find the negative-energy solution, and analyse the odd-parity solution for a double delta potential.'};
      }
      return row;
    });
}
function pastQuestionProgressForCourse(courseId = state.courseId) { return readStorage(`proof-garden:${courseId}:past-questions`); }
function savePastQuestionProgressForCourse(courseId, value) { setStudyItem(`proof-garden:${courseId}:past-questions`, value); }
function pastQuestionProgress() { return pastQuestionProgressForCourse(); }
function savePastQuestionProgress(value) { savePastQuestionProgressForCourse(state.courseId, value); }
function questionPlaylists() { const saved=readStorage(storageKey('question-playlists')); return Array.isArray(saved) ? saved : []; }
function saveQuestionPlaylists(value) { setStudyItem(storageKey('question-playlists'), value); }
function startQuestionPlaylist(playlist) {
  const rows=pastQuestionRows().map(questionMeta).filter(row=>questionKeyOptions(row).some(key=>playlist.keys.includes(key))).map(row=>({...row,courseId:state.courseId,courseTitle:state.data.course.title}));
  if (!rows.length) return;
  state.examSession=rows; state.examIndex=0; state.examStartedAt=Date.now(); state.examQuestionStartedAt=Date.now(); state.examDuration=rows.reduce((sum,row)=>sum+(pastQuestionSection(row)==='long'?30:15),0); state.examMixed=false; state.view='exam-mode'; render();
}
function legacyQuestionKey(row) { return `${row.year}:${row.number}`; }
function questionKey(row) { return `${row.year}:${row.number}:paper${row.paperNumber || 'x'}:p${row.page}`; }
function hasUniqueLegacyQuestionKey(row, courseId = row.courseId || state.courseId) {
  return pastQuestionRowsForCourse(courseId).filter(candidate => candidate.year === row.year && candidate.number === row.number).length === 1;
}
function questionKeyOptions(row) {
  const keys = [questionKey(row)];
  if (hasUniqueLegacyQuestionKey(row)) keys.push(legacyQuestionKey(row));
  return keys;
}
function emptyQuestionRecord(row) { return {completed:false,outcome:'unattempted',attempts:0,lastAt:0,marksEarned:null,marksAvailable:questionMarksAvailable(row),timeSeconds:null,errorType:'',reflection:'',confidence:null,reattemptAt:null,hintLevel:0}; }
function questionRecord(progressMap, row) {
  const exactKey = questionKey(row), fallbackKey = legacyQuestionKey(row);
  const raw=progressMap[exactKey] ?? (hasUniqueLegacyQuestionKey(row) ? progressMap[fallbackKey] : undefined), fresh=emptyQuestionRecord(row);
  if (raw===true) return {...fresh,completed:true,outcome:'independent',attempts:1};
  return {...fresh, ...(raw && typeof raw === 'object' ? raw : {})};
}
function pastQuestionSection(row) {
  if (row.section === 'short' || row.section === 'long') return row.section;
  const label = String(row.number || '').trim().toUpperCase();
  if (/S$/.test(label) || /^\d+M$/.test(label)) return 'short';
  const number = Number((label.match(/^\d+/) || [])[0]);
  return Number.isFinite(number) && number <= 3 ? 'short' : 'long';
}
function termMatches(text, term) {
  const value = String(term || '').toLowerCase();
  if (!value) return false;
  if (value.includes(' ')) return text.includes(value);
  return new RegExp(`\\b${value.replace(/[.*+?^${}()|[\\]\\]/g, '\\\\$&')}[a-z]*\\b`, 'i').test(text);
}
function questionMeta(row, sourceData = state.data) {
  const text=(row.prompt||'').toLowerCase(), topics=[];
  const keywords=[['compact','Compactness'],['complete','Completeness'],['metric','Metric spaces'],['uniform','Uniform convergence'],['continuous','Continuity'],['differenti','Differentiation'],['sequence','Sequences'],['series','Series'],['integral','Integration'],['fourier','Fourier methods'],['laplace','Laplace transforms'],['eigen','Eigenvalues'],['matrix','Matrices'],['norm','Norms'],['group','Groups'],['ring','Rings'],['probability','Probability'],['markov','Markov chains'],['stochastic','Stochastic processes'],['optim','Optimisation'],['lagrange','Lagrange multipliers'],['euler','Euler–Lagrange methods'],['variation','Variational methods'],['quantum','Quantum mechanics'],['operator','Operators'],['differential equation','Ordinary differential equations']];
  keywords.forEach(([key,label])=>{if(termMatches(text,key)&&!topics.includes(label))topics.push(label);});
  (sourceData?.chapters || []).forEach(ch=>{const words=ch.name.toLowerCase().split(/[^a-z]+/).filter(w=>w.length>4);if(words.length&&words.some(w=>termMatches(text,w))&&!topics.includes(ch.name))topics.push(ch.name);});
  const methods=topics.filter(t=>/methods|multipliers|transforms|equation|variation|operators/i.test(t));
  const theorems=['Weierstrass M-test','inverse function theorem','contraction mapping theorem','Picard–Lindelöf theorem','Bolzano–Weierstrass theorem','chain rule','implicit function theorem','Taylor theorem','Cauchy–Schwarz inequality'].filter(name=>text.includes(name.toLowerCase()));
  return {...row,section:pastQuestionSection(row),topics:topics.slice(0,7),methods:methods.slice(0,4),theorems,difficulty:Number(row.difficulty)||((pastQuestionSection(row)==='long'?4:3)+(text.length>700?1:0)),paper:row.paper||'Part IB'};
}
function dailyPastQuestion(section) { const rows=pastQuestionRows().filter(row=>pastQuestionSection(row)===section); if(!rows.length)return pastQuestionRows()[0]; const d=new Date(),seed=Number(`${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}`); return rows[seed%rows.length]; }
function pastQuestionHref(row) { return `assets/past-questions/${encodeURIComponent(state.courseId)}.pdf#page=${row.page}&view=FitH`; }
function pastQuestionImageSlug(row) { return `${row.year}-${String(row.number).replace(/[^A-Za-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'')}-paper${row.paperNumber || 'x'}-p${row.page}`; }
function pastQuestionImageHref(row) { return `assets/past-question-images/${encodeURIComponent(state.courseId)}/${encodeURIComponent(pastQuestionImageSlug(row))}.png`; }
function questionLabel(row) { return `${row.year}${row.paperNumber ? ` · Paper ${row.paperNumber}` : ''} · Question ${row.number}`; }
function roadmapPastQuestionHref(courseId, row) { return `assets/past-questions/${encodeURIComponent(courseId)}.pdf#page=${row.page}&view=FitH`; }
function roadmapPastQuestionImageHref(courseId, row) { return `assets/past-question-images/${encodeURIComponent(courseId)}/${encodeURIComponent(pastQuestionImageSlug(row))}.png`; }
function questionGuidance(row, level = 1) {
  const topics = row.topics?.length ? row.topics.join(', ') : 'the relevant chapter';
  const methods = row.methods?.length ? row.methods.join(', ') : 'the definitions and results named in the question';
  const theorems = row.theorems?.length ? row.theorems.join(', ') : 'the theorem or method that controls the first step';
  if (level === 1) return `Start by identifying the topic: ${topics}.`;
  if (level === 2) return `Useful tools to consider: ${methods}.`;
  if (level === 3) return `First step: write down the precise hypotheses and target, then choose ${theorems}.`;
  if (level === 4) return `Marking checklist: state assumptions, show the key intermediate step, justify any theorem used, and finish with a clear conclusion.`;
  return 'Open the source PDF for the full worked question and compare your solution line by line.';
}
function questionGuideMarkup(row, id = questionKey(row)) {
  return `<details class="question-guide"><summary>Need a nudge?</summary><div class="question-guide-controls"><button type="button" data-guide-level="1" data-guide-id="${esc(id)}">Topic</button><button type="button" data-guide-level="2" data-guide-id="${esc(id)}">Method</button><button type="button" data-guide-level="3" data-guide-id="${esc(id)}">First step</button><button type="button" data-guide-level="4" data-guide-id="${esc(id)}">Marks</button><button type="button" data-guide-level="5" data-guide-id="${esc(id)}">Solution</button></div><p data-guide-text="${esc(id)}">${esc(questionGuidance(row, 1))}</p></details>`;
}
function questionPriority(row,progressMap) { const record=questionRecord(progressMap,row), age=record.lastAt?Math.min(20,(Date.now()-record.lastAt)/86400000):20, markRate=Number.isFinite(Number(record.marksEarned))&&record.marksAvailable?Math.max(0,1-record.marksEarned/record.marksAvailable)*30:0; return (record.completed?0:45)+(record.outcome==='incorrect'?45:record.outcome==='solution'?30:record.outcome==='hint'?20:record.outcome==='revisit'?25:0)+markRate+age+(Number(row.difficulty)||3)*2; }
function recommendedPastQuestion() { const map=pastQuestionProgress(); return [...pastQuestionRows()].sort((a,b)=>questionPriority(b,map)-questionPriority(a,map))[0]; }

function emptyRoadmapPractice() {
  return {
    version: 1,
    year: state.studyYear,
    queues: {long: [], short: [], sheet: []},
    positions: {long: 0, short: 0, sheet: 0},
    seen: {long: [], short: [], sheet: []},
    current: {long: null, short: null, sheet: null}
  };
}
function readRoadmapPractice() {
  const saved = readStorage(roadmapPracticeStorageKey);
  if (!saved || saved.version !== 1 || saved.year !== state.studyYear) return emptyRoadmapPractice();
  const fresh = emptyRoadmapPractice();
  for (const type of ['long','short','sheet']) {
    fresh.queues[type] = Array.isArray(saved.queues?.[type]) ? saved.queues[type] : [];
    fresh.positions[type] = Number.isInteger(saved.positions?.[type]) ? saved.positions[type] : 0;
    fresh.seen[type] = Array.isArray(saved.seen?.[type]) ? saved.seen[type] : [];
    fresh.current[type] = saved.current?.[type] && typeof saved.current[type] === 'object' ? saved.current[type] : null;
  }
  return fresh;
}
function saveRoadmapPractice(value) { setStudyItem(roadmapPracticeStorageKey, value); }
function shuffleCopy(values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}
function roundRobinCandidateKeys(groups) {
  const buckets = shuffleCopy([...groups.entries()]).map(([courseId, values]) => ({courseId, values: shuffleCopy(values)}));
  const result = [];
  while (buckets.some(bucket => bucket.values.length)) {
    for (const bucket of buckets) {
      if (bucket.values.length) result.push(bucket.values.shift().key);
    }
  }
  return result;
}
function roadmapCandidates(type) {
  const eligible = state.catalog.filter(course => courseYearRank(course.id) < selectedYearRank());
  const groups = new Map(eligible.map(course => [course.id, []]));
  if (type === 'sheet') {
    for (const course of eligible) {
      for (const sheet of state.sheetLibrary[course.id]?.sheets || []) {
        (sheet.questions || []).forEach((question, index) => {
          groups.get(course.id).push({
            key: `${course.id}:sheet:${sheet.id}:${question.id || index + 1}`,
            type: 'sheet', courseId: course.id, courseTitle: course.title,
            sheet, question, questionIndex: index
          });
        });
      }
    }
  } else {
    for (const course of eligible) {
      pastQuestionRowsForCourse(course.id)
        .filter(row => pastQuestionSection(row) === type)
        .forEach(row => groups.get(course.id).push({
          key: `${course.id}:past:${row.year}:${row.number}:paper${row.paperNumber || 'x'}:${row.page}`,
          type, courseId: course.id, courseTitle: course.title, row
        }));
    }
  }
  return [...groups.values()].flat();
}
function nextRoadmapItem(rotation, type, candidates) {
  if (!candidates.length) return null;
  const map = new Map(candidates.map(candidate => [candidate.key, candidate]));
  const seen = new Set(rotation.seen[type]);
  const takeFromQueue = () => {
    while (rotation.positions[type] < rotation.queues[type].length) {
      const key = rotation.queues[type][rotation.positions[type]++];
      if (map.has(key) && !seen.has(key)) return map.get(key);
    }
    return null;
  };
  let next = takeFromQueue();
  if (next) return next;
  // Every eligible item has now appeared in this rotation. Start a fresh,
  // shuffled, course-balanced cycle only when the old one is exhausted.
  const groups = new Map();
  for (const candidate of candidates) {
    if (!groups.has(candidate.courseId)) groups.set(candidate.courseId, []);
    groups.get(candidate.courseId).push(candidate);
  }
  rotation.queues[type] = roundRobinCandidateKeys(groups);
  rotation.positions[type] = 0;
  rotation.seen[type] = [];
  return takeFromQueue();
}
function roadmapPracticeModel() {
  const rotation = readRoadmapPractice();
  const candidates = {long: roadmapCandidates('long'), short: roadmapCandidates('short'), sheet: roadmapCandidates('sheet')};
  for (const type of ['long','short','sheet']) {
    const map = new Map(candidates[type].map(candidate => [candidate.key, candidate]));
    if (!rotation.current[type] || !map.has(rotation.current[type].key)) {
      const next = nextRoadmapItem(rotation, type, candidates[type]);
      rotation.current[type] = next ? {key: next.key, done: false} : null;
    }
  }
  saveRoadmapPractice(rotation);
  return {rotation, candidates: Object.fromEntries(['long','short','sheet'].map(type => [type, new Map(candidates[type].map(candidate => [candidate.key, candidate]))]))};
}
function completeRoadmapPractice(type) {
  const {rotation, candidates} = roadmapPracticeModel();
  const current = rotation.current[type];
  if (!current || current.done) return;
  current.done = true;
  const candidate = candidates[type].get(current.key);
  if (candidate?.row) {
    const map = pastQuestionProgressForCourse(candidate.courseId), record = questionRecord(map, {...candidate.row, courseId:candidate.courseId});
    record.completed = true;
    if (record.outcome === 'unattempted') record.outcome = 'independent';
    record.attempts = Math.max(1, Number(record.attempts) || 0);
    record.lastAt = Date.now();
    map[questionKey(candidate.row)] = record;
    savePastQuestionProgressForCourse(candidate.courseId, map);
  }
  saveRoadmapPractice(rotation);
  roadmap();
}
function generateAnotherRoadmapTrio() {
  const {rotation} = roadmapPracticeModel();
  if (!['long','short','sheet'].every(type => rotation.current[type]?.done)) return;
  for (const type of ['long','short','sheet']) {
    const key = rotation.current[type].key;
    if (!rotation.seen[type].includes(key)) rotation.seen[type].push(key);
    const next = nextRoadmapItem(rotation, type, [...roadmapCandidates(type)]);
    rotation.current[type] = next ? {key: next.key, done: false} : null;
  }
  saveRoadmapPractice(rotation);
  roadmap();
}
function questionTopicIds(row) {
  const text=(row.prompt||'').toLowerCase(), meta=questionMeta(row);
  return state.data.chapters.filter(ch=>{
    const words=ch.name.toLowerCase().split(/[^a-z]+/).filter(word=>word.length>4);
    return meta.topics.includes(ch.name) || words.some(word=>termMatches(text,word));
  }).map(ch=>ch.id);
}
function pastQuestionOutcomeLabel(outcome) { return ({unattempted:'Not attempted',independent:'Independent',hint:'Used a hint',solution:'Needed solution',incorrect:'Incorrect',revisit:'Revisit later'})[outcome]||'Not attempted'; }
function pastQuestions() {
  const rows=pastQuestionRows().map(questionMeta), map=pastQuestionProgress(), playlists=questionPlaylists(), years=[...new Set(rows.map(row=>row.year))].sort((a,b)=>Number(b)-Number(a)), topics=[...new Set(rows.flatMap(row=>row.topics))].sort(), methods=[...new Set(rows.flatMap(row=>row.methods))].sort(), theorems=[...new Set(rows.flatMap(row=>row.theorems))].sort(), rec=recommendedPastQuestion(), shortQuestion=dailyPastQuestion('short'), longQuestion=dailyPastQuestion('long'), done=rows.filter(row=>questionRecord(map,row).completed).length, metrics=questionAnalytics();
  const rowMarkup=rows.map(row=>{const record=questionRecord(map,row), topicLinkIds=[...new Set(questionTopicIds(row))].slice(0,3), links=topicLinkIds.map(id=>`<button class="past-topic-link" data-question-topic="${esc(id)}">Notes: ${esc(chapter(id)?.name||'chapter')}</button>`).join(''), detailId=`details-${questionKey(row)}`, repairTopic=topicLinkIds[0]||'';return `<div class="past-question-row ${record.completed?'complete':''}" data-past-row="${esc(questionKey(row))}" data-year="${esc(row.year)}" data-topics="${esc(row.topics.join('|'))}" data-methods="${esc(row.methods.join('|'))}" data-theorems="${esc(row.theorems.join('|'))}" data-outcome="${esc(record.outcome)}"><label class="past-question-check-label"><input type="checkbox" data-past-question="${esc(questionKey(row))}" ${record.completed?'checked':''}><span class="past-question-check"></span></label><label class="playlist-check" title="Add to playlist"><input type="checkbox" data-playlist-question="${esc(questionKey(row))}"><span>+</span></label><span class="past-question-name"><b>${esc(questionLabel(row))}</b><small>${esc(row.paper)} · ${pastQuestionSection(row)==='long'?'Long':'Short'} · difficulty ${row.difficulty}/5 · ${questionMarksAvailable(row)} marks · PDF page ${row.page}</small><span class="past-topic-tags">${row.topics.slice(0,3).map(t=>`<em>${esc(t)}</em>`).join('')}${row.methods.slice(0,1).map(t=>`<em>${esc(t)}</em>`).join('')}</span></span><select class="past-outcome" data-question-outcome="${esc(questionKey(row))}" aria-label="Outcome for ${esc(questionLabel(row))}">${['unattempted','independent','hint','solution','incorrect','revisit'].map(v=>`<option value="${v}" ${record.outcome===v?'selected':''}>${pastQuestionOutcomeLabel(v)}</option>`).join('')}</select><span class="past-topic-links">${links}</span><a class="past-question-open" aria-label="Open ${esc(questionLabel(row))} PDF" href="${esc(pastQuestionHref(row))}" target="past-question-pdf">Open ↗</a><details class="question-details" id="${esc(detailId)}"><summary>Record marks, time &amp; mistake</summary><div class="question-detail-grid"><label>Marks earned<input type="number" min="0" max="${questionMarksAvailable(row)}" step="1" data-question-marks value="${record.marksEarned ?? ''}"></label><label>Minutes taken<input type="number" min="0" step="1" data-question-minutes value="${record.timeSeconds ? Math.round(record.timeSeconds/60) : ''}"></label><label>Error type<select data-question-error><option value="">None recorded</option>${errorTypes.map(([value,label])=>`<option value="${value}" ${record.errorType===value?'selected':''}>${label}</option>`).join('')}</select></label><label>Confidence<select data-question-confidence><option value="">Not rated</option>${[1,2,3,4,5].map(value=>`<option value="${value}" ${Number(record.confidence)===value?'selected':''}>${value}/5</option>`).join('')}</select></label><label>Reattempt on<input type="date" data-question-reattempt value="${esc(record.reattemptAt || '')}"></label><label class="question-reflection">Reflection<textarea data-question-reflection rows="2" placeholder="What will you do differently next time?">${esc(record.reflection || '')}</textarea></label></div><button type="button" class="secondary-button question-save-button" data-question-save="${esc(questionKey(row))}">Save attempt details</button>${record.errorType ? `<p class="repair-plan">Repair loop: <button type="button" class="past-topic-link" data-repair-topic="${esc(repairTopic)}">revisit the linked notes</button>, practise a similar topic session, then reattempt on ${esc(record.reattemptAt || 'your chosen date')}.</p>` : ''}</details>${questionGuideMarkup(row)}</div>`;}).join('');
  const suggestion=row=>row?`<h2>${esc(questionLabel(row))}</h2><img class="question-preview-image" src="${esc(pastQuestionImageHref(row))}" alt="${esc(questionLabel(row))} question image">${questionGuideMarkup(row,`suggestion-${questionKey(row)}`)}<a class="text-button" href="${esc(pastQuestionHref(row))}" target="past-question-pdf">Open in PDF ↗</a>`:'<p>No question found.</p>';
  const finalNotice=final14Mode()?'<span class="exam-final-notice">Final-14 mode: timed mixed practice is prioritised.</span>':'';
  root.innerHTML=`<div class="learn-head"><div><span class="eyebrow green">PAST TRIPOS QUESTIONS · ${esc(state.data.course.title.toUpperCase())}</span><h1>Practise by question.</h1><p class="sheets-intro">Questions are tagged by topic, method, theorem, difficulty, year, outcome, marks, time, and error type. ${finalNotice}</p></div></div><section class="past-suggestion-grid"><article class="past-suggestion short"><span class="eyebrow">TODAY'S SHORT QUESTION</span>${suggestion(shortQuestion)}</article><article class="past-suggestion long"><span class="eyebrow">TODAY'S LONG QUESTION</span>${suggestion(longQuestion)}</article></section><section class="adaptive-question-panel"><div class="adaptive-question-copy"><span class="eyebrow green">ADAPTIVE NEXT QUESTION</span><h2>${rec?esc(questionLabel(rec)):'All questions complete'}</h2><p>${rec?`${metrics.marks === null ? 'Record marks after attempting it.' : `${metrics.marks}% average marks so far.`} Use the guide only when you need it.`:'Keep revisiting questions marked for review.'}</p></div>${rec?`<img class="adaptive-question-image" src="${esc(pastQuestionImageHref(rec))}" alt="${esc(questionLabel(rec))} question image">`:''}<button class="primary-button" id="open-recommended-question">Open recommended question →</button><button class="secondary-button" id="start-exam-mode">Timed exam mode</button></section><div class="past-question-layout"><section class="panel past-question-tracker"><div class="past-question-heading"><div><span class="eyebrow">QUESTION LOG</span><h2>Every question</h2></div><strong>${done} / ${rows.length} complete</strong></div><div class="playlist-bar"><label>Selected questions<input id="playlist-name" placeholder="Playlist name" maxlength="50"></label><button type="button" class="secondary-button" id="save-question-playlist">Save playlist</button><select id="question-playlist-select"><option value="">Saved playlists</option>${playlists.map(playlist=>`<option value="${esc(playlist.id)}">${esc(playlist.name)} · ${playlist.keys.length}</option>`).join('')}</select><button type="button" class="primary-button" id="start-question-playlist">Start playlist</button></div><div class="past-question-tools"><label>Year</label><select id="past-year-filter"><option value="all">All years</option>${years.map(y=>`<option value="${esc(y)}">${esc(y)}</option>`).join('')}</select><label>Topic</label><select id="past-topic-filter"><option value="all">All topics</option>${topics.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select><label>Method</label><select id="past-method-filter"><option value="all">All methods</option>${methods.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select><label>Theorem</label><select id="past-theorem-filter"><option value="all">All theorems</option>${theorems.map(t=>`<option value="${esc(t)}">${esc(t)}</option>`).join('')}</select><label>Outcome</label><select id="past-outcome-filter"><option value="all">All outcomes</option>${['unattempted','independent','hint','solution','incorrect','revisit'].map(v=>`<option value="${v}">${pastQuestionOutcomeLabel(v)}</option>`).join('')}</select><label>Jump to</label><select id="past-question-select"><option value="">Choose a question…</option>${rows.map(row=>`<option value="${esc(questionKey(row))}">${esc(questionLabel(row))}</option>`).join('')}</select></div><div class="past-question-list">${rowMarkup||'<p>No questions have been indexed for this course yet.</p>'}</div></section><section class="past-question-reader"><div class="past-question-heading"><div><span class="eyebrow">COURSE PDF</span><h2>${esc(state.data.course.title)}</h2></div><a class="text-button" href="${esc(`assets/past-questions/${state.courseId}.pdf`)}" target="past-question-pdf">Open full PDF ↗</a></div><iframe class="past-pdf-viewer" name="past-question-pdf" title="${esc(state.data.course.title)} past Tripos questions" src="${esc(`assets/past-questions/${state.courseId}.pdf#page=1&view=FitH`)}"></iframe></section></div>`;
  $('#start-exam-mode').insertAdjacentHTML('beforebegin','<div class="exam-builder"><label>Short <select id="exam-short-count"><option>1</option><option selected>2</option><option>3</option></select></label><label>Long <select id="exam-long-count"><option>1</option><option selected>2</option><option>3</option></select></label><label class="exam-mixed-toggle"><input type="checkbox" id="exam-mixed"> Mix prioritised courses</label><span class="exam-estimate" id="exam-estimate">90 min</span></div>');
  const applyFilters=()=>{const year=$('#past-year-filter').value,topic=$('#past-topic-filter').value,method=$('#past-method-filter').value,theorem=$('#past-theorem-filter').value,outcome=$('#past-outcome-filter').value;document.querySelectorAll('[data-past-row]').forEach(el=>{el.hidden=(year!=='all'&&el.dataset.year!==year)||(topic!=='all'&&!el.dataset.topics.split('|').includes(topic))||(method!=='all'&&!el.dataset.methods.split('|').includes(method))||(theorem!=='all'&&!el.dataset.theorems.split('|').includes(theorem))||(outcome!=='all'&&el.dataset.outcome!==outcome);});};
  ['#past-year-filter','#past-topic-filter','#past-method-filter','#past-theorem-filter','#past-outcome-filter'].forEach(sel=>$(sel).onchange=applyFilters);
  $('#past-question-select').onchange=e=>{const row=rows.find(item=>questionKey(item)===e.target.value);if(row)window.open(pastQuestionHref(row),'past-question-pdf');};
  $('#open-recommended-question').onclick=()=>rec&&window.open(pastQuestionHref(rec),'past-question-pdf');
  const updateExamEstimate=()=>{$('#exam-estimate').textContent=`${Number($('#exam-short-count').value)*15+Number($('#exam-long-count').value)*30} min`;};
  $('#exam-short-count').onchange=updateExamEstimate; $('#exam-long-count').onchange=updateExamEstimate;
  $('#start-exam-mode').onclick=()=>startExamSession(Number($('#exam-short-count').value),Number($('#exam-long-count').value),Boolean($('#exam-mixed')?.checked));
  $('#save-question-playlist').onclick=()=>{const keys=[...document.querySelectorAll('[data-playlist-question]:checked')].map(input=>input.dataset.playlistQuestion),name=$('#playlist-name').value.trim();if(!keys.length||!name){window.alert('Choose at least one question and name the playlist.');return;}const next=[...playlists.filter(item=>item.name!==name),{id:globalThis.crypto?.randomUUID?.()||`playlist-${Date.now()}`,name,keys,updatedAt:Date.now()}];saveQuestionPlaylists(next);pastQuestions();};
  $('#start-question-playlist').onclick=()=>{const selected=playlists.find(item=>item.id===$('#question-playlist-select').value);if(selected)startQuestionPlaylist(selected);};
  document.querySelectorAll('[data-guide-level]').forEach(button=>button.onclick=()=>{const guide=button.closest('.question-guide'), text=guide?.querySelector('[data-guide-text]');if(text)text.textContent=questionGuidance(rows.find(row=>questionKey(row)===button.dataset.guideId.replace(/^suggestion-/,'').replace(/^details-/,''))||shortQuestion,Number(button.dataset.guideLevel));guide?.querySelectorAll('[data-guide-level]').forEach(item=>item.classList.toggle('active',item===button));});
  document.querySelectorAll('[data-question-topic]').forEach(btn=>btn.onclick=()=>goto('learn',{chapter:btn.dataset.questionTopic,page:chapter(btn.dataset.questionTopic)?.range[0]}));
  document.querySelectorAll('[data-repair-topic]').forEach(btn=>btn.onclick=()=>{const owner=chapter(btn.dataset.repairTopic);if(owner)beginCourseCardSession(chapterCards(owner));});
  document.querySelectorAll('[data-question-save]').forEach(button=>button.onclick=()=>{const key=button.dataset.questionSave,row=rows.find(item=>questionKey(item)===key),record=questionRecord(map,row),details=button.closest('.question-details');record.marksAvailable=questionMarksAvailable(row);const marks=details.querySelector('[data-question-marks]').value,minutes=details.querySelector('[data-question-minutes]').value;record.marksEarned=marks===''?null:Math.min(record.marksAvailable,Math.max(0,Number(marks)));record.timeSeconds=minutes===''?null:Math.max(0,Number(minutes)*60);record.errorType=details.querySelector('[data-question-error]').value;const confidence=details.querySelector('[data-question-confidence]').value;record.confidence=confidence===''?null:Number(confidence);record.reattemptAt=details.querySelector('[data-question-reattempt]').value||null;record.reflection=details.querySelector('[data-question-reflection]').value.trim().slice(0,1000);record.attempts=Math.max(1,record.attempts||0);record.lastAt=Date.now();map[key]=record;savePastQuestionProgress(map);pastQuestions();});
  document.querySelectorAll('[data-past-question]').forEach(input=>input.onchange=()=>{const key=input.dataset.pastQuestion,record=questionRecord(map,rows.find(r=>questionKey(r)===key));record.completed=input.checked;if(input.checked&&record.outcome==='unattempted')record.outcome='independent';if(!input.checked&&record.outcome==='independent')record.outcome='unattempted';record.attempts=(record.attempts||0)+1;record.lastAt=Date.now();map[key]=record;savePastQuestionProgress(map);pastQuestions();});
  document.querySelectorAll('[data-question-outcome]').forEach(select=>select.onchange=()=>{const key=select.dataset.questionOutcome,record=questionRecord(map,rows.find(r=>questionKey(r)===key));record.outcome=select.value;record.completed=select.value!=='unattempted';record.attempts=(record.attempts||0)+1;record.lastAt=Date.now();map[key]=record;savePastQuestionProgress(map);pastQuestions();});
}

function examQuestionHref(courseId, row) { return `assets/past-questions/${encodeURIComponent(courseId)}.pdf#page=${row.page}&view=FitH`; }
function examQuestionImageHref(courseId, row) { return `assets/past-question-images/${encodeURIComponent(courseId)}/${encodeURIComponent(pastQuestionImageSlug(row))}.png`; }
function captureExamRecord(item, completed = false, outcome = null) {
  const courseId=item.courseId || state.courseId, map=pastQuestionProgressForCourse(courseId), record=questionRecord(map,item), elapsed=Math.max(1,Math.floor((Date.now()-(state.examQuestionStartedAt||Date.now()))/1000));
  const marks=$('#exam-marks')?.value ?? '', minutes=$('#exam-minutes')?.value ?? '', confidence=$('#exam-confidence')?.value ?? '';
  record.marksAvailable=questionMarksAvailable(item); record.marksEarned=marks===''?record.marksEarned:Math.min(record.marksAvailable,Math.max(0,Number(marks))); record.timeSeconds=minutes===''?elapsed:Number(minutes)*60; record.errorType=$('#exam-error')?.value || record.errorType || ''; record.reflection=$('#exam-reflection')?.value.trim().slice(0,1000) || record.reflection || ''; record.confidence=confidence===''?record.confidence:Number(confidence);
  if (completed) { record.outcome=outcome || record.outcome || 'revisit'; record.completed=true; record.attempts=(record.attempts||0)+1; record.lastAt=Date.now(); }
  map[questionKey(item)]=record; savePastQuestionProgressForCourse(courseId,map); return record;
}
function startExamSession(shortCount=2,longCount=2,mixed=false) {
  const courseIds=mixed?examPlanCourseIds():[state.courseId], candidates=courseIds.flatMap(courseId=>pastQuestionRowsForCourse(courseId).map(row=>({...questionMeta(row),courseId,courseTitle:courseDisplayName(courseId)}))), short=[], long=[];
  candidates.forEach(row=>(pastQuestionSection(row)==='long'?long:short).push(row));
  const rank=(a,b)=>questionPriority(b,pastQuestionProgressForCourse(b.courseId))-questionPriority(a,pastQuestionProgressForCourse(a.courseId));
  short.sort(rank); long.sort(rank);
  const chosen=[...short.slice(0,shortCount),...long.slice(0,longCount)];
  state.examSession=chosen.length?chosen:candidates.slice(0,4); state.examIndex=0; state.examStartedAt=Date.now(); state.examQuestionStartedAt=Date.now(); state.examDuration=shortCount*15+longCount*30; state.examMixed=mixed; state.view='exam-mode'; render();
}
function examMode() {
  if(!state.examSession?.length){goto('past-questions');return;}
  const item=state.examSession[state.examIndex], elapsed=Math.floor((Date.now()-state.examStartedAt)/1000), remaining=Math.max(0,state.examDuration*60-elapsed), itemCourseId=item.courseId||state.courseId;
  if(remaining===0){captureExamRecord(item,false,'revisit');clearInterval(state.examTimer);state.examSession=null;root.innerHTML=`<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">EXAM SESSION COMPLETE</span><h1>Time is up.</h1><p>Your marks, time, and current question notes were saved. Review the question log and repair the weakest errors before the next timed session.</p><button class="primary-button" id="exam-finish">Open question log →</button></div></div>`;$('#exam-finish').onclick=()=>goto('past-questions');return;}
  const mm=String(Math.floor(remaining/60)).padStart(2,'0'),ss=String(remaining%60).padStart(2,'0'), record=questionRecord(pastQuestionProgressForCourse(itemCourseId),item);
  root.innerHTML=`<div class="learn-head exam-head"><div><span class="eyebrow green">TIMED EXAM MODE · ${esc(item.courseTitle || state.data.course.title).toUpperCase()}</span><h1>Work without hints.</h1><p>Question ${state.examIndex+1} of ${state.examSession.length} · ${pastQuestionSection(item)==='long'?'Long':'Short'} · ${esc(questionLabel(item))}${state.examMixed?' · mixed course session':''}</p></div><div class="exam-clock" id="exam-time">${mm}:${ss}</div></div><article class="exam-question-card"><div class="exam-question-meta"><strong>${esc(questionLabel(item))}</strong><span>Difficulty ${item.difficulty}/5 · ${questionMarksAvailable(item)} marks</span></div><img class="exam-question-image" src="${esc(examQuestionImageHref(itemCourseId,item))}" alt="${esc(questionLabel(item))} question image"><a class="text-button" href="${esc(examQuestionHref(itemCourseId,item))}" target="past-question-pdf">Open source PDF page ↗</a><div class="exam-attempt-fields"><label>Marks earned<input id="exam-marks" type="number" min="0" max="${questionMarksAvailable(item)}" step="1" value="${record.marksEarned ?? ''}"></label><label>Minutes taken<input id="exam-minutes" type="number" min="0" step="1" value="${record.timeSeconds ? Math.round(record.timeSeconds/60) : ''}"></label><label>Confidence<select id="exam-confidence"><option value="">Before scoring…</option>${[1,2,3,4,5].map(value=>`<option value="${value}" ${Number(record.confidence)===value?'selected':''}>${value}/5</option>`).join('')}</select></label><label>Error type<select id="exam-error"><option value="">None recorded</option>${errorTypes.map(([value,label])=>`<option value="${value}" ${record.errorType===value?'selected':''}>${label}</option>`).join('')}</select></label><label class="exam-reflection">Reflection<textarea id="exam-reflection" rows="2" placeholder="What will you repair?">${esc(record.reflection || '')}</textarea></label></div><div class="exam-actions"><div class="exam-navigation"><button data-exam-nav="prev" ${state.examIndex===0?'disabled':''}>← Previous</button><button data-exam-nav="next" ${state.examIndex===state.examSession.length-1?'disabled':''}>Next →</button></div><span>After attempting it:</span><button data-exam-outcome="independent">Independent</button><button data-exam-outcome="hint">Used a hint</button><button data-exam-outcome="solution">Needed solution</button><button data-exam-outcome="incorrect">Incorrect</button></div></article>`;
  clearInterval(state.examTimer);state.examTimer=setInterval(()=>{if(state.view==='exam-mode')examMode();else clearInterval(state.examTimer);},1000);
  document.querySelectorAll('[data-exam-nav]').forEach(btn=>btn.onclick=()=>{captureExamRecord(item);state.examIndex+=btn.dataset.examNav==='next'?1:-1;state.examIndex=Math.max(0,Math.min(state.examSession.length-1,state.examIndex));state.examQuestionStartedAt=Date.now();examMode();});
  document.querySelectorAll('[data-exam-outcome]').forEach(btn=>btn.onclick=()=>{captureExamRecord(item,true,btn.dataset.examOutcome);state.examIndex+=1;if(state.examIndex>=state.examSession.length){clearInterval(state.examTimer);state.examSession=null;goto('past-questions');}else{state.examQuestionStartedAt=Date.now();examMode();}});
}

function examCommandCentreMarkup() {
  const plan = state.examPlan || loadExamPlan(), days = examDaysRemaining(), daily = dailyStudyPlan(), active = days !== null, final = final14Mode();
  const selectedCourses = plan.prioritizedCourses?.length ? plan.prioritizedCourses : [state.courseId];
  const options = state.catalog.map(course => `<option value="${esc(course.id)}" ${selectedCourses.includes(course.id) ? 'selected' : ''}>${esc(course.title)}</option>`).join('');
  const weak = state.data.chapters.filter(ch => !readChapters[ch.id] || game.needsPractice[trickyKey(state.courseId,ch.id)]?.itemIds?.length).slice(0,6);
  return `<section class="exam-command-centre"><div class="exam-command-heading"><div><span class="eyebrow green">EXAM COMMAND CENTRE</span><h2>${active ? `${days < 0 ? 'Exam date has passed' : `${days} day${days === 1 ? '' : 's'} to exam`}` : 'Turn study time into an exam plan'}</h2><p>${active ? `Today: ${esc(daily.text)}` : 'Set a date, target, and weekly study budget to make the next action specific.'}</p></div><span class="exam-plan-badge ${final ? 'final' : ''}">${final ? 'FINAL 14 DAYS' : active ? 'PLAN ACTIVE' : 'SET UP PLAN'}</span></div>
    <form class="exam-plan-form" id="exam-plan-form"><label>Exam date<input type="date" id="exam-date" value="${esc(plan.examDate || '')}" min="${localDateKey()}" required></label><label>Target grade<select id="exam-target-grade"><option value="1st" ${plan.targetGrade === '1st' ? 'selected' : ''}>First</option><option value="2.1" ${plan.targetGrade === '2.1' ? 'selected' : ''}>2.1</option><option value="2.2" ${plan.targetGrade === '2.2' ? 'selected' : ''}>2.2</option><option value="3rd" ${plan.targetGrade === '3rd' ? 'selected' : ''}>Third</option></select></label><label>Weekly study minutes<input type="number" id="exam-weekly-minutes" min="60" max="3000" step="30" value="${Number(plan.weeklyMinutes) || 300}"></label><label class="exam-priority-label">Prioritised courses<select id="exam-priority-courses" multiple size="3" aria-label="Prioritised courses">${options}</select></label><button class="primary-button" type="submit">Save exam plan →</button></form>
    ${active ? `<div class="exam-plan-summary"><span><b>${daily.daily} min</b> recommended today</span><span><b>${daily.due}</b> due recall cards</span><span><b>${daily.hard}</b> questions needing repair</span><span><b>${esc(plan.targetGrade || '2.1')}</b> target</span></div>` : ''}
    ${final ? `<div class="final14-panel"><div><span class="eyebrow">LAST 14 DAYS</span><h3>Switch from coverage to performance</h3><p>Use one full timed paper each week, repair weak topics, reattempt failed questions, and reserve at least one realistic rest day. Avoid opening large new areas unless essential.</p><button type="button" class="secondary-button" data-open-exam>Start a timed mixed session →</button></div><div class="must-know-list"><strong>Must know next</strong>${weak.length ? weak.map(ch => `<button type="button" data-open-ch="${esc(ch.id)}">${esc(ch.name)} <span>review →</span></button>`).join('') : '<span>All chapters are marked as explored.</span>'}</div></div>` : ''}</section>`;
}
function bindExamCommandCentre() {
  $('#exam-plan-form')?.addEventListener('submit', event => {
    event.preventDefault();
    saveExamPlan({examDate:$('#exam-date').value, targetGrade:$('#exam-target-grade').value, weeklyMinutes:Math.max(60, Number($('#exam-weekly-minutes').value) || 300), prioritizedCourses:[...$('#exam-priority-courses').selectedOptions].map(option => option.value)});
    home();
  });
  document.querySelectorAll('[data-open-ch]').forEach(button => button.onclick = () => {const item=chapter(button.dataset.openCh);if(item&&canOpenChapter(item.id))goto('learn',{chapter:item.id,page:item.range[0]});});
  document.querySelectorAll('[data-open-exam]').forEach(button => button.onclick = () => goto('past-questions'));
}
function questionAnalytics(courseId = state.courseId) {
  const rows = pastQuestionRowsForCourse(courseId).map(row => questionMeta(row)), map = pastQuestionProgressForCourse(courseId), records = rows.map(row => questionRecord(map,row)), attempted = records.filter(record => record.attempts > 0 || record.completed || record.outcome !== 'unattempted');
  const marked = attempted.filter(record => Number.isFinite(Number(record.marksEarned)) && Number(record.marksAvailable) > 0);
  const timedPairs = records.map((record,index) => ({record,row:rows[index]})).filter(pair => Number(pair.record.timeSeconds) > 0);
  const independent = attempted.filter(record => record.outcome === 'independent');
  const hard = attempted.filter(record => ['incorrect','solution','revisit'].includes(record.outcome));
  const marks = marked.length ? Math.round(marked.reduce((sum, record) => sum + Number(record.marksEarned) / Number(record.marksAvailable), 0) / marked.length * 100) : null;
  const timedOnPace = timedPairs.length ? Math.round(timedPairs.filter(({record,row}) => Number(record.timeSeconds) <= (pastQuestionSection(row) === 'long' ? 1800 : 900)).length / timedPairs.length * 100) : null;
  return {rows, records, attempted:attempted.length, complete:records.filter(record => record.completed).length, independent:attempted.length ? Math.round(independent.length / attempted.length * 100) : null, marks, timed:timedOnPace, hard:hard.length};
}
function readinessScore(metrics, recallMastery, syllabus) {
  const values = [[syllabus, .2],[recallMastery, .2],[metrics.independent, .2],[metrics.marks, .25],[metrics.timed, .1],[reviewCalibration(), .05]].filter(([,value]) => value !== null && Number.isFinite(value));
  const weight = values.reduce((sum,[,factor]) => sum + factor, 0);
  return Math.round(values.reduce((sum,[value,factor]) => sum + value * factor, 0) / Math.max(.01, weight));
}
function topicPerformance() {
  const metrics=questionAnalytics(), map=pastQuestionProgress(), buckets=new Map();
  metrics.rows.forEach(row=>{const record=questionRecord(map,row);(row.topics.length?row.topics:['Unclassified']).forEach(topic=>{const item=buckets.get(topic)||{topic,attempts:0,marks:[],hard:0};if(record.attempts||record.completed||record.outcome!=='unattempted'){item.attempts+=1;if(Number.isFinite(Number(record.marksEarned))&&record.marksAvailable)item.marks.push(Number(record.marksEarned)/Number(record.marksAvailable));}if(['incorrect','solution','revisit'].includes(record.outcome))item.hard+=1;buckets.set(topic,item);});});
  return [...buckets.values()].map(item=>({...item,score:item.marks.length?Math.round(item.marks.reduce((a,b)=>a+b,0)/item.marks.length*100):item.attempts?0:null})).sort((a,b)=>(a.score??-1)-(b.score??-1)||b.hard-a.hard).slice(0,8);
}
function weakTopicCoverage() {
  const weak=topicPerformance().filter(item=>item.hard>0);
  return weak.length ? Math.round(weak.filter(item=>item.score !== null && item.score >= 75).length / weak.length * 100) : null;
}

function home() {
  const total = indexCount();
  const pct = total ? Math.min(100, Math.round(doneCount() / total * 100)) : 0;
  const firstChapter = state.data.chapters.find(item => !readChapters[item.id]) || state.data.chapters.at(-1);
  const course = state.data.course;
  const previousYearCourse = isPreviousYearCourse(state.courseId);
  const availableChapterCount = previousYearCourse ? state.data.chapters.length : state.data.chapters.filter(ch => readChapters[ch.id]).length;
  const term = [course.term, course.code ? `COURSE ${course.code}` : ''].filter(Boolean).join(' · ').toUpperCase();
  const applied = course.reviewProfile === 'methods' || course.reviewProfile === 'applied';
  const streakNow = displayedStreak();
  const studyEmphasis = applied
    ? 'Explore the methods and derivations, then practise rebuilding the steps and using them in examples.'
    : 'Explore each topic, then practise recalling the definitions, results, and proofs.';
  const today = new Date();
  const studied = new Set(game.studyDays);
  const week = Array.from({length:7},(_,i) => {const d=new Date(today);d.setHours(12,0,0,0);d.setDate(d.getDate()-6+i);return {key:localDateKey(d),label:d.toLocaleDateString(undefined,{weekday:'short'}),done:studied.has(localDateKey(d))};});
  const level = Math.floor(game.xp/100)+1, levelProgress = game.xp%100;
  const trickyChapters = state.data.chapters.map(ch => ({chapter:ch,count:game.needsPractice[trickyKey(state.courseId,ch.id)]?.itemIds?.length||0})).filter(x=>x.count);
  const migrationNotice = state.recallMigrationNotice ? `<section class="recall-migration-notice" role="status"><div><span class="eyebrow green">RECALL REFORM · VERSION ${RECALL_VERSION}</span><h2>Your foundation deck has been refreshed.</h2><p>Legacy recall history is archived on this device. The new cards start from a clean schedule so your readiness reflects the reformed exam-focused prompts.</p></div><button class="secondary-button" id="dismiss-recall-migration">Understood</button></section>` : '';
  root.innerHTML = `<div class="welcome"><div><span class="eyebrow green">${esc(term || 'CAMBRIDGE MATHEMATICS')}</span><h1>Welcome back.</h1><p>Your ${esc(course.title)} world is ready. ${previousYearCourse ? 'This is a previous-year course, so every chapter is already unlocked. ' : ''}${studyEmphasis}</p></div><button class="primary-button" id="continue">Continue exploring <span>→</span></button></div>${migrationNotice}${examCommandCentreMarkup()}
    <section class="hero"><div class="hero-copy"><span class="eyebrow green">YOUR LEARNING PATH</span><h2>Explore a topic.<br>Build your skills.</h2><p>${studyEmphasis} Completed areas stay open so you can revisit anything that needs another look.</p><button class="secondary-button" id="start">Review due cards&nbsp; →</button></div><div class="progress-ring" style="--progress:${pct}%"><div><strong>${pct}%</strong><span>CARDS RECALLED</span></div></div></section>
    <section class="momentum-panel"><div class="momentum-main"><div><span class="eyebrow green">YOUR MOMENTUM</span><h2>${streakNow} day${streakNow===1?'':'s'} in a row</h2><p>Study days recorded: <strong>${game.studyDays.length}</strong> · Longest streak: <strong>${game.longestStreak}</strong></p></div><div class="streak-shield ${game.graceAvailable?'ready':''}"><span>${game.graceAvailable?'◈':'◇'}</span><div><strong>${game.graceAvailable?'Streak safety net ready':'Safety net recharges at 7 days'}</strong><small>${game.graceAvailable?'One missed day can be covered.':'A missed day will be covered again after a 7-day streak.'}</small></div></div></div><div class="activity-week" aria-label="Study activity during the last seven days">${week.map(day=>`<div class="activity-day ${day.done?'studied':''}" aria-label="${esc(day.label)}: ${day.done?'studied':'no study recorded'}"><span>${esc(day.label)}</span><i aria-hidden="true">${day.done?'✓':''}</i></div>`).join('')}</div></section>
     <div class="stats-row game-stats"><div class="stat"><span>Effort XP</span><strong>${game.xp.toLocaleString()} ✦</strong><small>Level ${level} · ${100-levelProgress} XP to next</small><div class="xp-track"><i style="width:${levelProgress}%"></i></div></div><div class="stat"><span>Study days</span><strong>${game.studyDays.length}</strong><small>Distinct days you studied</small></div><div class="stat"><span>Topics explored</span><strong>${availableChapterCount} / ${state.data.chapters.length}</strong><small>${previousYearCourse ? 'Previous-year notes fully unlocked' : 'Completed areas stay open to revisit'}</small></div><div class="stat"><span>Study prompts</span><strong>${total}</strong><small>Definitions, proofs, methods & examples</small></div></div>
    ${trickyChapters.length?`<section class="tricky-revisit"><div><span class="eyebrow">WORTH ANOTHER LOOK</span><h2>Revisit a tricky topic</h2><p>These areas are saved for another pass whenever you want.</p></div><div class="tricky-links">${trickyChapters.map(({chapter:ch,count})=>`<button data-open-ch="${esc(ch.id)}">${esc(ch.name)} <span>${count} card${count===1?'':'s'} · revisit →</span></button>`).join('')}</div></section>`:''}
     <div class="section-heading skill-map-heading"><div><span class="eyebrow green">${esc(course.title.toUpperCase())} · SKILL MAP</span><h2>Choose your next area</h2></div><button class="text-button" id="all-chapters">Go to next unlocked area&nbsp; →</button></div><div class="skill-map">${state.data.chapters.map((item,index)=>{const [a,b]=item.range;const cards=chapterCards(item),count=cards.length;const mastered=cards.filter(x=>progress[x.id]).length;const open=canOpenChapter(item.id),done=Boolean(readChapters[item.id]);const tricky=game.needsPractice[trickyKey(state.courseId,item.id)]?.itemIds?.length||0;const status=tricky?`NEEDS ANOTHER LOOK · ${tricky} CARD${tricky===1?'':'S'}`:done?'COMPLETE · REVISIT ANYTIME':previousYearCourse?'PREVIOUS YEAR · FULLY UNLOCKED':open?'READY TO EXPLORE':'LOCKED · FINISH THE PREVIOUS AREA';return `<div class="skill-stop"><span class="skill-map-marker ${done?'complete':open?'open':'locked'}">${done?'✓':open?'✦':String(index+1).padStart(2,'0')}</span><button class="chapter-card skill-node ${open?'':'locked'} ${done?'complete':''}" data-open-ch="${esc(item.id)}" ${open?'':'disabled'}><div class="skill-node-top"><span>AREA ${String(index+1).padStart(2,'0')}</span><span class="skill-node-status">${esc(status)}</span></div><h3>${esc(item.name)}</h3><p>${done||previousYearCourse?`${count} recall cards available · pages ${a}–${b}`:open?`${count} cards unlock when you finish · pages ${a}–${b}`:'Read earlier areas to open this path'}</p><div class="skill-node-progress"><i><b style="width:${count?mastered/count*100:0}%"></b></i><small>${mastered} / ${count} cards recalled</small></div></button></div>`;}).join('')}</div>
    <div class="two-col"><section class="panel"><h3>Pick up your practice</h3><div class="activity-line"><span class="activity-icon">↻</span><div><strong>Recall practice</strong><small>${total} cards · statements, proofs, examples, derivations & methods</small></div><button class="text-button" style="margin-left:auto" id="practice">Go&nbsp; →</button></div><div class="activity-line"><span class="activity-icon">⌕</span><div><strong>Search the study index</strong><small>Find definitions, results, examples, derivations, or methods</small></div><button class="text-button" style="margin-left:auto" id="browse">Browse&nbsp; →</button></div></section><section class="panel"><h3>About these notes</h3><p class="source-note">Source: <em>${esc(course.title)}</em>${course.author?`, notes by ${esc(course.author)}`:''}${course.term?` (${esc(course.term)})`:''}. The original PDF is included for exact notation and page layout.</p><a class="text-button" href="${esc(course.source)}" target="_blank">Open the original notes ↗</a></section></div>`;
  const dailyShort = dailyPastQuestion('short'), dailyLong = dailyPastQuestion('long');
  const dailyCards = [dailyShort, dailyLong].filter(Boolean).map((row,index) => `<a class="past-home-prompt ${index ? 'long' : ''}" href="${esc(pastQuestionHref(row))}" target="past-question-pdf"><span>${index ? 'LONG' : 'SHORT'} · ${esc(row.year)}</span><strong>Question ${esc(row.number)}</strong><img class="question-preview-image" src="${esc(pastQuestionImageHref(row))}" alt="${esc(questionLabel(row))} page image"><b>Open PDF ↗</b></a>`).join('');
  const dueCount = unlockedEntries().filter(item => !schedule[item.id] || schedule[item.id].due <= Date.now()).length;
   const nextUnread = previousYearCourse ? null : state.data.chapters.find(item => !readChapters[item.id]);
  const nextAction = final14Mode() ? {type:'past-questions',eyebrow:'FINAL EXAM PUSH',title:'Do a timed mixed session',detail:'Prioritise independent marks, pace, and repair of the errors already in your log.',button:'Open timed practice →'} : dueCount ? {type:'review',eyebrow:'REVIEW IS READY',title:'Review your due cards',detail:`${dueCount} card${dueCount === 1 ? '' : 's'} are ready for scheduled recall.` ,button:'Start recall practice →'} : nextUnread ? {type:'learn',eyebrow:'NEXT ON YOUR ROADMAP',title:`Read ${nextUnread.name}`,detail:'Finish the next chapter to unlock its definitions, results, proofs, and methods.',button:'Open the chapter →'} : {type:'past-questions',eyebrow:'KEEP APPLYING',title:'Attempt today’s past question',detail:'Your chapters are complete. Use a short or long Tripos question to keep the material active.',button:'Open today’s questions →'};
  $('.two-col').insertAdjacentHTML('beforebegin', `<section class="next-action-panel"><div class="next-action-icon">✦</div><div class="next-action-copy"><span class="eyebrow green">RECOMMENDED NEXT ACTION · ${esc(nextAction.eyebrow)}</span><h2>${esc(nextAction.title)}</h2><p>${esc(nextAction.detail)}</p></div><button class="primary-button" id="recommended-next-action">${esc(nextAction.button)}</button></section>`);
  $('#recommended-next-action')?.addEventListener('click', () => nextAction.type === 'review' ? goto('review') : nextAction.type === 'past-questions' ? goto('past-questions') : goto('learn',{chapter:nextUnread.id,page:nextUnread.range[0]}));
  $('#dismiss-recall-migration')?.addEventListener('click', () => { state.recallMigrationNotice = false; home(); });
   const qMetrics=questionAnalytics(), qRows=qMetrics.rows, qDone=qMetrics.complete, qHard=qMetrics.hard, readCount=availableChapterCount, recallMastery=total?Math.round(doneCount()/total*100):0, syllabus=Math.round(readCount/Math.max(1,state.data.chapters.length)*100), ready=readinessScore(qMetrics,recallMastery,syllabus), calibration=reviewCalibration();
  $('.stats-row').insertAdjacentHTML('afterend', `<section class="course-readiness"><div><span class="eyebrow green">COURSE READINESS</span><h2>${ready}% prepared</h2><p>Readiness blends syllabus coverage, recall, independent questions, marks, timed pace, and confidence calibration.</p></div><div class="readiness-metrics"><span class="readiness-metric"><b>${syllabus}%</b><small>syllabus coverage</small></span><span class="readiness-metric"><b>${recallMastery}%</b><small>recall mastery</small></span><span class="readiness-metric"><b>${qMetrics.independent === null ? '—' : `${qMetrics.independent}%`}</b><small>independent success</small></span><span class="readiness-metric"><b>${qMetrics.marks === null ? '—' : `${qMetrics.marks}%`}</b><small>average marks</small></span><span class="readiness-metric"><b>${qMetrics.timed === null ? '—' : `${qMetrics.timed}%`}</b><small>timed on pace</small></span><span class="readiness-metric"><b>${calibration === null ? '—' : `${calibration}%`}</b><small>confidence calibration</small></span><span class="readiness-metric"><b>${qDone}/${qRows.length}</b><small>questions logged</small></span><span class="readiness-metric"><b>${qHard}</b><small>weak questions</small></span></div></section>`);
  const topics=topicPerformance(), repairCoverage=weakTopicCoverage();
  $('.course-readiness').insertAdjacentHTML('afterend', `<section class="topic-heatmap panel"><div class="section-heading"><div><span class="eyebrow green">QUESTION PERFORMANCE</span><h2>Topic heatmap</h2></div><span class="text-button">Based on recorded marks</span></div>${topics.length ? `<div class="topic-heatmap-grid">${topics.map(item=>`<div class="topic-heatmap-item ${item.score === null ? 'unscored' : item.score < 50 ? 'weak' : item.score < 75 ? 'mid' : 'strong'}"><strong>${esc(item.topic)}</strong><span>${item.score === null ? 'No marks yet' : `${item.score}% marks`}</span><small>${item.attempts} attempt${item.attempts===1?'':'s'} · ${item.hard} flagged hard</small></div>`).join('')}</div>` : '<p class="empty-state">Record marks on past questions to build a topic heatmap.</p>'}</section>`);
  $('.course-readiness .readiness-metrics').insertAdjacentHTML('beforeend', `<span class="readiness-metric"><b>${repairCoverage === null ? '—' : `${repairCoverage}%`}</b><small>weak-topic repair</small></span>`);
  $('.two-col').insertAdjacentHTML('beforebegin', `<section class="past-home-panel"><div><span class="eyebrow green">DAILY TRIPOS PRACTICE</span><h2>Two questions for today</h2><p>One short question to warm up and one longer question to stretch your method.</p></div><div class="past-home-prompts">${dailyCards || '<p>No past questions have been indexed for this course yet.</p>'}</div><button class="text-button" id="past-questions-home">Open question log →</button></section>`);
  $('#past-questions-home')?.addEventListener('click', () => goto('past-questions'));
  $('#continue')?.addEventListener('click', () => goto('learn',{chapter:firstChapter.id,page:firstChapter.range[0]}));
  $('#start')?.addEventListener('click', () => goto('review')); $('#practice')?.addEventListener('click', () => goto('review'));
  $('#browse')?.addEventListener('click', () => goto('results'));
  $('#all-chapters')?.addEventListener('click', () => goto('learn',{chapter:firstChapter.id,page:firstChapter.range[0]}));
  document.querySelectorAll('[data-open-ch]').forEach(button => button.onclick = () => {const item=chapter(button.dataset.openCh);if(canOpenChapter(item.id))goto('learn',{chapter:item.id,page:item.range[0]});});
  bindExamCommandCentre();
}

const triposRoadmap = {
  edition: 'Schedules of Lecture Courses 2025–26 (reference)',
  years: [
    {id:'ia',title:'Part IA',label:'Year 1',courses:[
      ['analysis-i','Analysis I'],['differential-equations','Differential Equations'],['dynamics-relativity','Dynamics and Relativity'],['groups','Groups'],['numbers-sets','Numbers and Sets'],['probability','Probability'],['vector-calculus','Vector Calculus'],['vectors-matrices','Vectors and Matrices']
    ]},
    {id:'ib',title:'Part IB',label:'Year 2',courses:[
      ['analysis-ii','Analysis II'],['complex-analysis','Complex Analysis'],['complex-methods','Complex Methods'],['electromagnetism','Electromagnetism'],['fluid-dynamics','Fluid Dynamics'],['geometry','Geometry'],['groups-rings-modules','Groups, Rings and Modules'],['linear-algebra','Linear Algebra'],['markov-chains','Markov Chains'],['methods','Methods'],['numerical-analysis','Numerical Analysis'],['optimisation','Optimization'],['quantum-mechanics','Quantum Mechanics'],['statistics','Statistics'],['topological-spaces','Topological Spaces'],['variational-principles','Variational Principles'],['computational-projects','Computational Projects']
    ]},
    {id:'ii',title:'Part II',label:'Year 3',courses:[
      ['algebraic-geometry','Algebraic Geometry'],['algebraic-topology','Algebraic Topology'],['analysis-functions','Analysis of Functions'],['applications-quantum-mechanics','Applications of Quantum Mechanics'],['applied-probability','Applied Probability'],['asymptotic-methods','Asymptotic Methods'],['automata-formal-languages','Automata and Formal Languages'],['classical-dynamics','Classical Dynamics'],['coding-cryptography','Coding and Cryptography'],['cosmology','Cosmology'],['differential-geometry','Differential Geometry'],['dynamical-systems','Dynamical Systems'],['electrodynamics','Electrodynamics'],['fluid-dynamics-ii','Fluid Dynamics II'],['further-complex-methods','Further Complex Methods'],['galois-theory','Galois Theory'],['general-relativity','General Relativity'],['graph-theory','Graph Theory'],['integrable-systems','Integrable Systems'],['linear-analysis','Linear Analysis'],['logic-set-theory','Logic and Set Theory'],['mathematical-biology','Mathematical Biology'],['machine-learning','Mathematics of Machine Learning'],['number-fields','Number Fields'],['number-theory','Number Theory'],['numerical-analysis-ii','Numerical Analysis'],['principles-quantum-mechanics','Principles of Quantum Mechanics'],['principles-statistics','Principles of Statistics'],['probability-measure','Probability and Measure'],['quantum-information','Quantum Information and Computation'],['representation-theory','Representation Theory'],['riemann-surfaces','Riemann Surfaces'],['statistical-modelling','Statistical Modelling'],['statistical-physics','Statistical Physics'],['stochastic-financial-models','Stochastic Financial Models'],['topics-analysis','Topics in Analysis'],['waves','Waves']
    ]}
  ],
  bridges: [
    {from:'analysis-i',to:'analysis-ii',label:'rigorous analysis'}, {from:'analysis-i',to:'complex-analysis',label:'limits and differentiation'}, {from:'analysis-i',to:'variational-principles',label:'calculus of variations'},
    {from:'differential-equations',to:'methods',label:'ODEs and transforms'}, {from:'differential-equations',to:'variational-principles',label:'Euler–Lagrange equations'}, {from:'differential-equations',to:'fluid-dynamics',label:'continuum models'},
    {from:'dynamics-relativity',to:'classical-dynamics',label:'mechanics'}, {from:'dynamics-relativity',to:'variational-principles',label:'action principles'},
    {from:'groups',to:'groups-rings-modules',label:'abstract algebra'}, {from:'groups',to:'representation-theory',label:'group representations'}, {from:'numbers-sets',to:'number-theory',label:'number theory'},
    {from:'probability',to:'statistics',label:'probability foundations'}, {from:'probability',to:'markov-chains',label:'stochastic processes'}, {from:'probability',to:'applied-probability',label:'probability'},
    {from:'vector-calculus',to:'electromagnetism',label:'vector fields'}, {from:'vector-calculus',to:'fluid-dynamics',label:'continuum mechanics'}, {from:'vectors-matrices',to:'linear-algebra',label:'vector spaces and matrices'}, {from:'vectors-matrices',to:'quantum-mechanics',label:'eigenvalues and operators'}, {from:'vectors-matrices',to:'numerical-analysis',label:'matrix computation'},
    {from:'analysis-ii',to:'analysis-functions',label:'functional analysis'}, {from:'analysis-ii',to:'probability-measure',label:'measure and integration'}, {from:'analysis-ii',to:'topics-analysis',label:'advanced analysis'}, {from:'linear-algebra',to:'representation-theory',label:'linear representations'}, {from:'linear-algebra',to:'quantum-information',label:'linear operators'},
    {from:'complex-analysis',to:'further-complex-methods',label:'complex variables'}, {from:'complex-methods',to:'asymptotic-methods',label:'asymptotic techniques'}, {from:'methods',to:'asymptotic-methods',label:'asymptotic methods'}, {from:'methods',to:'waves',label:'wave equations'}, {from:'methods',to:'fluid-dynamics-ii',label:'applied differential equations'},
    {from:'variational-principles',to:'classical-dynamics',label:'variational mechanics'}, {from:'quantum-mechanics',to:'principles-quantum-mechanics',label:'quantum theory'}, {from:'quantum-mechanics',to:'applications-quantum-mechanics',label:'quantum applications'}, {from:'quantum-mechanics',to:'quantum-information',label:'quantum states'},
    {from:'markov-chains',to:'applied-probability',label:'Markov processes'}, {from:'markov-chains',to:'stochastic-financial-models',label:'stochastic models'}, {from:'statistics',to:'principles-statistics',label:'statistical inference'}, {from:'statistics',to:'statistical-modelling',label:'statistical models'},
    {from:'optimisation',to:'machine-learning',label:'optimisation'}, {from:'optimisation',to:'numerical-analysis-ii',label:'numerical optimisation'}, {from:'numerical-analysis',to:'numerical-analysis-ii',label:'numerical methods'}, {from:'geometry',to:'differential-geometry',label:'geometry'}, {from:'fluid-dynamics',to:'fluid-dynamics-ii',label:'fluid mechanics'}, {from:'electromagnetism',to:'electrodynamics',label:'electromagnetic theory'}
  ]
};
function roadmapPracticeMarkup() {
  const previous = state.catalog.filter(course => courseYearRank(course.id) < selectedYearRank());
  if (!previous.length) {
    return `<section class="roadmap-practice-panel roadmap-practice-empty"><div><span class="eyebrow green">PREVIOUS-YEAR PRACTICE</span><h2>Your first-year foundation starts here</h2><p>Choose Part IB or Part II above when you want the roadmap to draw questions from earlier years. Part IA has no previous-year pool yet.</p></div></section>`;
  }
  const model = roadmapPracticeModel();
  const renderPast = type => {
    const current = model.rotation.current[type], candidate = current && model.candidates[type].get(current.key);
    if (!candidate) return '<p class="roadmap-practice-unavailable">No indexed question is available for this rotation.</p>';
    const row = candidate.row;
    const label = questionLabel(row);
    return `<article class="roadmap-practice-card ${current.done ? 'completed' : ''}">
      <div class="roadmap-practice-card-head"><span class="eyebrow">${type.toUpperCase()} · ${esc(candidate.courseTitle)}</span><span class="roadmap-practice-status">${current.done ? 'COMPLETED ✓' : 'NOT STARTED'}</span></div>
      <h3>${esc(label)}</h3><p class="roadmap-practice-course">${esc(candidate.courseTitle)} · Part ${courseYearRank(candidate.courseId) === 1 ? 'IA' : 'IB'}</p>
      <img class="roadmap-practice-image" src="${esc(roadmapPastQuestionImageHref(candidate.courseId, row))}" alt="${esc(candidate.courseTitle)} ${esc(label)} question">
      <div class="roadmap-practice-actions"><a class="text-button" href="${esc(roadmapPastQuestionHref(candidate.courseId, row))}" target="roadmap-question-pdf">Open question ↗</a><button class="roadmap-complete-button" data-roadmap-complete="${type}" aria-pressed="${current.done}">${current.done ? 'Completed ✓' : 'Tick off when done'}</button></div>
    </article>`;
  };
  const current = model.rotation.current.sheet, sheetCandidate = current && model.candidates.sheet.get(current.key);
  const sheetMarkup = sheetCandidate ? `<article class="roadmap-practice-card ${current.done ? 'completed' : ''}">
    <div class="roadmap-practice-card-head"><span class="eyebrow">EXAMPLE SHEET · ${esc(sheetCandidate.courseTitle)}</span><span class="roadmap-practice-status">${current.done ? 'COMPLETED ✓' : 'NOT STARTED'}</span></div>
    <h3>Question ${esc(sheetCandidate.question.number || String(sheetCandidate.questionIndex + 1))}</h3><p class="roadmap-practice-course">${esc(sheetCandidate.courseTitle)} · ${esc(sheetCandidate.sheet.title)}</p>
    <p class="roadmap-sheet-prompt">${esc(sheetCandidate.question.prompt || 'Use the linked sheet and identify the required results before starting.')}</p>
    <details class="roadmap-sheet-hints"><summary>Show theorem, definition, and method hints</summary><ul>${(sheetCandidate.question.hints || []).map(hint => `<li>${esc(hint)}</li>`).join('')}</ul></details>
    <div class="roadmap-practice-actions"><a class="text-button" href="${esc(sheetCandidate.sheet.source)}" target="roadmap-sheet-pdf">Open example sheet ↗</a><button class="roadmap-complete-button" data-roadmap-complete="sheet" aria-pressed="${current.done}">${current.done ? 'Completed ✓' : 'Tick off when done'}</button></div>
  </article>` : '<p class="roadmap-practice-unavailable">No example-sheet question is available for this rotation.</p>';
  const allDone = ['long','short','sheet'].every(type => model.rotation.current[type]?.done);
  return `<section class="roadmap-practice-panel"><div class="roadmap-practice-heading"><div><span class="eyebrow green">PREVIOUS-YEAR PRACTICE</span><h2>Today’s trio</h2><p>One long question, one short question, and one example-sheet question from your completed years. The pool is balanced across courses and does not repeat until every eligible question has appeared.</p></div><div class="roadmap-practice-cycle"><span>${previous.length} previous-year course${previous.length === 1 ? '' : 's'}</span><button class="secondary-button" id="generate-roadmap-trio" ${allDone ? '' : 'disabled'}>Generate another trio ↻</button></div></div><div class="roadmap-practice-grid">${renderPast('short')}${renderPast('long')}${sheetMarkup}</div><p class="roadmap-practice-footnote">Tick each card off after you finish it. Completed cards stay out of the rotation until the rest of the eligible pool has been shown.</p></section>`;
}
function roadmap() {
  const built = new Map(state.catalog.map(course => [course.id,course]));
  const normalise = value => value.toLowerCase().replace(/[^a-z0-9]/g,'');
  const builtFor = (id,title) => built.get(id) || [...built.values()].find(item => normalise(item.title)===normalise(title) || (id==='optimisation' && item.id==='optimisation'));
  const allCourses=triposRoadmap.years.flatMap(y=>y.courses);
  const yearColumns = triposRoadmap.years.map(year => `<section class="roadmap-year" aria-labelledby="roadmap-${year.id}"><header><span class="eyebrow">${esc(year.label)}</span><h2 id="roadmap-${year.id}">${esc(year.title)}</h2><p>${year.courses.length} courses in the schedules</p></header><div class="roadmap-course-list">${year.courses.map(([id,title]) => {const ready=builtFor(id,title);const previous=ready && isPreviousYearCourse(ready.id);const outgoing=triposRoadmap.bridges.filter(edge=>edge.from===id).map(edge=>`<span class="roadmap-link">→ ${esc(allCourses.find(c=>c[0]===edge.to)?.[1]||'')} <small>${esc(edge.label)}</small></span>`).join('');const incoming=triposRoadmap.bridges.filter(edge=>edge.to===id).map(edge=>`<span class="roadmap-link incoming">← ${esc(allCourses.find(c=>c[0]===edge.from)?.[1]||'')} <small>${esc(edge.label)}</small></span>`).join('');const links=outgoing+incoming;return `<div class="roadmap-course ${ready?'developed':'coming-soon'} ${previous?'previous-year-course':''}">${ready?`<button class="roadmap-course-button" data-course="${esc(ready.id)}"><span class="roadmap-course-name">${esc(title)}</span><span class="roadmap-open">${previous?'Previous-year notes unlocked · ':''}Open course ↗</span></button>`:`<div class="roadmap-course-button" aria-disabled="true"><span class="roadmap-course-name">${esc(title)}</span><span class="roadmap-open"><span class="roadmap-lock-badge" aria-hidden="true">LOCKED</span>Not developed yet</span></div>`}${links?`<div class="roadmap-edges" aria-label="Suggested progression">${links}</div>`:''}</div>`;}).join('')}</div></section>`).join('');
  const previousLabels = triposRoadmap.years.filter(year => year.courses.some(([id]) => courseYearRank(id) < selectedYearRank())).map(year => year.title).join(' · ') || 'None yet';
  root.innerHTML = `<section class="roadmap-hero"><span class="eyebrow green">CAMBRIDGE MATHEMATICAL TRIPOS · THE FIRST THREE YEARS</span><h1>Your course roadmap</h1><p>Follow ideas as they grow from Part IA foundations to Part IB tools and Part II options. Earlier-year course notes unlock fully as you progress through the Tripos.</p><div class="roadmap-controls"><label for="roadmap-year-select"><span class="eyebrow">I AM CURRENTLY IN</span><select id="roadmap-year-select"><option value="ia">Part IA · Year 1</option><option value="ib">Part IB · Year 2</option><option value="ii">Part II · Year 3</option></select></label><span class="roadmap-unlocked-summary"><span class="eyebrow">FULLY UNLOCKED NOTES</span><strong>${esc(previousLabels)}</strong></span></div><div class="roadmap-legend"><span><i class="roadmap-legend-dot ready"></i>Study page available</span><span><i class="roadmap-legend-dot muted"></i>Course not yet developed</span><span>→ Suggested syllabus progression</span></div></section>${roadmapPracticeMarkup()}<div class="roadmap-columns">${yearColumns}</div><footer class="roadmap-source">Course list: ${esc(triposRoadmap.edition)}. Part II courses are optional. Arrows show useful syllabus connections, not compulsory routes; check the official schedules for formal Part IB → Part II dependencies and their strength. <a href="https://www.maths.cam.ac.uk/undergrad/full-list-undergraduate-courses" target="_blank" rel="noreferrer">Cambridge course list ↗</a> · <a href="https://www.maths.cam.ac.uk/undergrad/course" target="_blank" rel="noreferrer">Course information and schedules ↗</a></footer>`;
  $('#roadmap-year-select').value = state.studyYear;
  $('#roadmap-year-select').onchange = event => setStudyYear(event.target.value);
  $('#generate-roadmap-trio')?.addEventListener('click', generateAnotherRoadmapTrio);
  document.querySelectorAll('[data-roadmap-complete]').forEach(button => button.onclick = () => completeRoadmapPractice(button.dataset.roadmapComplete));
  root.querySelectorAll('[data-course]').forEach(button => button.onclick = () => { closeSidebar(); loadCourse(button.dataset.course).catch(showLoadError); });
}
async function loadAllCourseData() {
  await Promise.all(state.catalog.map(async course => {
    if (state.allCourseData[course.id]) return;
    const response = await fetch(course.data);
    if (!response.ok) throw new Error(`Could not load ${course.title}`);
    const raw = await response.json();
    state.allCourseData[course.id] = normalizeCourseData(raw, course, pastQuestionRowsForCourse(course.id));
    ensureRecallMigration(course.id);
  }));
}
function mixedFoundationCards() {
  const now = Date.now(), byCourse = [];
  state.catalog.forEach(course => {
    const data = state.allCourseData[course.id], store = reviewStore(course.id);
    const candidates = (data?.recallCards || []).filter(card => !store.schedule[card.id] || store.schedule[card.id].due <= now || Number(store.mistakes[card.id]?.count || store.mistakes[card.id] || 0) > 0).sort((a, b) => {
      const score = card => (!store.schedule[card.id] ? 1000 : Math.max(0, now - Number(store.schedule[card.id].due || 0))) + Number(store.mistakes[card.id]?.count || store.mistakes[card.id] || 0) * 220;
      return score(b) - score(a);
    });
    byCourse.push({course, data, candidates});
  });
  const cards = [], maxPerCourse = Math.max(1, Math.ceil(24 / Math.max(1, byCourse.length)));
  for (let index = 0; index < maxPerCourse; index++) byCourse.forEach(({course, data, candidates}) => { const card = candidates[index]; if (card) cards.push({...card, courseId:course.id, courseData:data}); });
  if (cards.length < 12) {
    for (const {course, data} of byCourse) for (const card of data.recallCards || []) if (!cards.some(item => item.courseId === course.id && item.id === card.id)) cards.push({...card, courseId:course.id, courseData:data});
  }
  return cards.slice(0, 24);
}
function startMixedFoundationExam() {
  const previous = state.examPlan?.prioritizedCourses || [];
  state.examPlan = {...(state.examPlan || emptyExamPlan()), prioritizedCourses:state.catalog.map(course => course.id)};
  startExamSession(2, 2, true);
  state.examPlan.prioritizedCourses = previous;
}
function foundationDashboard() {
  if (Object.keys(state.allCourseData).length < state.catalog.length) {
    root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">FOUNDATION DASHBOARD</span><h1>Loading every course.</h1><p>Preparing your cross-course foundation map and review queue…</p></div></div>`;
    loadAllCourseData().then(() => foundationDashboard()).catch(showLoadError);
    return;
  }
  const courseRows = state.catalog.map(course => {
    const data = state.allCourseData[course.id], store = reviewStore(course.id), stats = recallCardStats(data.recallCards || [], store.progress, store.schedule, store.mistakes);
    return {course, data, store, stats};
  });
  const totalCards = courseRows.reduce((sum, row) => sum + row.stats.total, 0), mastered = courseRows.reduce((sum, row) => sum + row.stats.mastered, 0), due = courseRows.reduce((sum, row) => sum + row.stats.due, 0), weak = courseRows.reduce((sum, row) => sum + row.stats.weak, 0);
  const outcomes = new Map();
  courseRows.forEach(row => row.stats.outcomes.forEach(outcome => { const current = outcomes.get(outcome.id) || {...outcome, courseIds:[]}; current.total += outcome.total; current.mastered += outcome.mastered; current.due += outcome.due; current.weak += outcome.weak; current.courseIds.push(row.course.id); outcomes.set(outcome.id, current); }));
  const weakOutcomes = [...outcomes.values()].sort((a, b) => (b.weak - a.weak) || ((a.mastered / Math.max(1, a.total)) - (b.mastered / Math.max(1, b.total)))).slice(0, 8);
  root.innerHTML = `<div class="learn-head foundation-dashboard-head"><div><span class="eyebrow green">CROSS-COURSE EXAM PREPARATION</span><h1>Foundation dashboard</h1><p>See the definitions, hypotheses, proofs, methods, and derivations that are most important to repair across your whole course library.</p></div><div class="foundation-dashboard-actions"><button class="primary-button" id="start-mixed-foundation">Start mixed foundation review →</button><button class="secondary-button" id="start-mixed-exam">Timed mixed questions</button></div></div><section class="foundation-summary"><div><span class="eyebrow">ALL COURSES</span><strong>${courseRows.length}</strong><small>loaded into the exam map</small></div><div><span class="eyebrow">FOUNDATIONS MASTERED</span><strong>${totalCards ? Math.round(mastered / totalCards * 100) : 0}%</strong><small>${mastered} of ${totalCards} cards</small></div><div><span class="eyebrow">DUE TODAY</span><strong>${due}</strong><small>scheduled recall cards</small></div><div><span class="eyebrow">NEEDS REPAIR</span><strong>${weak}</strong><small>cards with recorded errors</small></div></section><section class="foundation-layout"><section class="panel foundation-course-panel"><div class="section-heading"><div><span class="eyebrow green">COURSE READINESS</span><h2>Every course</h2></div><span class="text-button">Fresh reform baseline · v${RECALL_VERSION}</span></div><div class="foundation-course-list">${courseRows.map(row => { const pct=row.stats.mastery; return `<article class="foundation-course-row"><div class="foundation-course-copy"><span class="eyebrow">${esc(row.course.code || 'COURSE')}</span><h3>${esc(row.course.title)}</h3><p>${row.stats.due} due · ${row.stats.weak} needing repair · ${row.stats.total} foundation cards</p></div><div class="foundation-course-progress"><strong>${pct}%</strong><i><b style="width:${pct}%"></b></i><small>${row.stats.mastered}/${row.stats.total} mastered</small></div><button class="secondary-button" data-dashboard-course="${esc(row.course.id)}">Open course →</button></article>`; }).join('')}</div></section><aside class="panel weak-outcome-panel"><div class="section-heading"><div><span class="eyebrow green">WEAK OUTCOMES</span><h2>Repair next</h2></div></div>${weakOutcomes.length ? `<div class="weak-outcome-list">${weakOutcomes.map(outcome => `<div class="weak-outcome-row"><div><strong>${esc(outcome.label)}</strong><small>${outcome.weak} weak · ${outcome.due} due · ${Math.round(outcome.mastered / Math.max(1, outcome.total) * 100)}% mastered</small></div><span>${Math.round(outcome.mastered / Math.max(1, outcome.total) * 100)}%</span></div>`).join('')}</div>` : '<p class="empty-state">Complete a few cards to build outcome-level repair advice.</p>'}</aside></section>`;
  $('#start-mixed-foundation').onclick = () => { const cards = mixedFoundationCards(); if (cards.length) beginCrossCourseReview(cards); };
  $('#start-mixed-exam').onclick = startMixedFoundationExam;
  document.querySelectorAll('[data-dashboard-course]').forEach(button => button.onclick = () => loadCourse(button.dataset.dashboardCourse).catch(showLoadError));
}
function pageTitle(page) {
  const lines = (page.text || '').split('\n').map(line => line.trim()).filter(Boolean);
  return (lines.find(line => /^Chapter\s+\d+/.test(line)) ||
    lines.find(line => /^\d+\.\d+/.test(line)) ||
    lines.find(line => /^(Definition|Theorem|Lemma|Proposition|Corollary)\b/.test(line)) ||
    lines[0] || `Page ${page.n}`).slice(0, 88);
}
function highlight(text, query) {
  const html = safeText(text);
  if (!query) return html;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html.replace(new RegExp(`(${escaped})`, 'ig'), '<mark>$1</mark>');
}
function highlightOccurrences(text, hits) {
  if (!hits?.length) return safeText(text);
  let cursor = 0, html = '';
  for (const hit of hits) {
    html += safeText(text.slice(cursor, hit.offset));
    html += `<mark id="search-hit-${hit.index}" class="search-hit">${esc(text.slice(hit.offset, hit.offset + hit.length))}</mark>`;
    cursor = hit.offset + hit.length;
  }
  return html + safeText(text.slice(cursor));
}
function navigateSearchMatch(index) {
  const matches = state.searchMatches || [];
  if (!matches.length) return;
  state.searchIndex = (index + matches.length) % matches.length;
  const match = matches[state.searchIndex];
  state.page = match.page;
  syncRoute({replace:true});
  const chapterInfo = state.sectionLibrary[state.courseId]?.[state.chapter];
  const first = chapter(state.chapter)?.range[0] || 1;
  $('#search-position').textContent = `${state.searchIndex+1} / ${matches.length}`;
  document.querySelectorAll('.section-link').forEach(link => link.classList.toggle('active', Number(link.dataset.sourcePage) === match.page));
  if (state.readerMode === 'pdf') {
    const pdf = chapterInfo?.pdf || state.data.course.source;
    $('#chapter-pdf').src = `${pdf}#page=${match.page-first+1}&view=FitH`;
  } else if (state.readerMode === 'text') {
    $(`#search-hit-${match.index}`)?.scrollIntoView({behavior:'smooth',block:'center'});
  } else {
    $(`#chapter-page-${match.page}`)?.scrollIntoView({behavior:'smooth',block:'start'});
  }
}

function renderBlocks(blocks = [], query = '') {
  return `<div class="typeset-copy">${blocks.map(block => {
    if (block.kind === 'heading') return `<h2 class="note-heading">${highlight(block.text, query)}</h2>`;
    if (block.kind === 'math') return `<div class="math-row">${block.html || `<span class="math-fallback">${esc(block.latex)}</span>`}</div>`;
    const content = (block.parts || []).map(part => part.kind === 'math'
      ? (part.html || `<span class="math-fallback">${esc(part.latex)}</span>`)
      : highlight(part.text, query)).join('');
    return `<p>${content}</p>`;
  }).join('')}</div>`;
}

function learn() {
  const requested = chapter(state.chapter) || state.data.chapters[0];
  const currentChapter = canOpenChapter(requested.id) ? requested : state.data.chapters.find(ch => canOpenChapter(ch.id));
  state.chapter = currentChapter.id;
  const [first, last] = currentChapter.range;
  const pages = state.data.pages.filter(page => page.n >= first && page.n <= last);
  const chapterInfo = state.sectionLibrary[state.courseId]?.[currentChapter.id] || {};
  const sections = chapterInfo.sections?.length ? chapterInfo.sections : [{title: currentChapter.name, level: 1, sourcePage: first, localPage: 1, id: `chapter-${currentChapter.id}`}];
  const pdf = chapterInfo.pdf || state.data.course.source;
  const activePage = Math.max(first, Math.min(last, Number(state.page) || first));
  const query = state.query.trim();
  const searchMatches = [];
  if (query) for (const page of pages) {
    const source = page.text || '', lower = source.toLocaleLowerCase(), needle = query.toLocaleLowerCase();
    let offset = 0;
    while ((offset = lower.indexOf(needle, offset)) !== -1) {
      searchMatches.push({page:page.n, offset, length:query.length, index:searchMatches.length});
      offset += Math.max(1, query.length);
    }
  }
  state.searchMatches = searchMatches;
  const hitsByPage = new Map(pages.map(page => [page.n, searchMatches.filter(hit => hit.page === page.n)]));
  const modeContent = state.readerMode === 'pdf'
    ? `<iframe id="chapter-pdf" name="chapter-pdf" class="pdf-viewer chapter-pdf-viewer" src="${esc(pdf)}#page=${activePage-first+1}&view=FitH" title="${esc(currentChapter.name)} chapter PDF"></iframe>`
    : state.readerMode === 'text'
      ? `<div class="chapter-document chapter-searchable">${pages.map(page => `<section class="chapter-document-page" id="chapter-page-${page.n}" data-source-page="${page.n}"><div class="chapter-page-label">${esc(state.data.course.title)} · source page ${page.n}</div><div class="paper-text">${highlightOccurrences(page.text, hitsByPage.get(page.n))}</div></section>`).join('')}</div>`
      : `<div class="chapter-document chapter-typeset">${pages.map(page => `<section class="chapter-document-page" id="chapter-page-${page.n}" data-source-page="${page.n}"><iframe class="typeset-viewer chapter-typeset-viewer" src="assets/${esc(state.courseId)}-typeset/page-${page.n}.html" title="${esc(currentChapter.name)}, source page ${page.n}" loading="lazy"></iframe></section>`).join('')}</div>`;
  const chapterDone = Boolean(readChapters[currentChapter.id]) || isPreviousYearCourse(state.courseId);
  root.innerHTML = `<div class="learn-head"><div><span class="eyebrow green">${esc(currentChapter.name.toUpperCase())}</span><h1>Learn the notes</h1><p class="chapter-read-intro">This chapter is shown as one continuous document. Use the section links to jump to a topic.</p></div><div class="notes-search-group"><label class="search-wrap"><span>⌕</span><input id="notes-search" value="${esc(state.query)}" placeholder="Search this chapter…" aria-label="Search this chapter"></label><div class="search-occurrence-controls"><button id="search-prev" aria-label="Previous occurrence" title="Previous occurrence" ${searchMatches.length ? '' : 'disabled'}>↑</button><span id="search-position">${searchMatches.length ? `${Math.min(state.searchIndex+1,searchMatches.length)} / ${searchMatches.length}` : '0 / 0'}</span><button id="search-next" aria-label="Next occurrence" title="Next occurrence" ${searchMatches.length ? '' : 'disabled'}>↓</button></div></div></div>
    <div class="reader-layout chapter-reader-layout"><article class="paper-card chapter-paper-card"><div class="paper-tools"><div><span class="page-meta">CHAPTER · ${pages.length} PAGES</span><a class="full-course-pdf" href="${esc(state.data.course.source)}" target="_blank" rel="noreferrer">Full course PDF ↗</a></div><div class="reader-modes"><button class="reader-mode ${state.readerMode === 'pdf' ? 'active' : ''}" data-reader-mode="pdf">Chapter PDF</button><button class="reader-mode ${state.readerMode === 'typeset' ? 'active' : ''}" data-reader-mode="typeset">Typeset transcript</button><button class="reader-mode ${state.readerMode === 'text' ? 'active' : ''}" data-reader-mode="text">Searchable text</button></div></div>${modeContent}${!chapterDone ? `<div class="chapter-unlock"><div><strong>Finished reading this chapter?</strong><p>${chapterCards(currentChapter).length} recall cards will unlock and enter your review queue.</p></div><button class="primary-button" id="mark-read">Mark read &amp; unlock cards →</button></div>` : `<div class="chapter-unlock"><div><strong>Chapter cards unlocked</strong><p>Review them now or continue reading.</p></div><button class="secondary-button" id="review-chapter">Review due cards →</button></div>`}</article>
    <aside class="outline-card chapter-outline-card"><span class="eyebrow">IN THIS CHAPTER</span><h3 class="chapter-outline-title">${esc(currentChapter.name)}</h3><label class="outline-search"><input id="section-search" placeholder="Filter sections…" aria-label="Filter section links"></label><nav class="section-list" aria-label="Chapter sections">${sections.map((section,index) => `<a class="section-link level-${section.level} ${section.sourcePage === activePage ? 'active' : ''}" href="${esc(pdf)}#page=${section.localPage}&view=FitH" target="chapter-pdf" data-section-index="${index}" data-source-page="${section.sourcePage}" data-local-page="${section.localPage}" title="Source page ${section.sourcePage}">${esc(section.title)}</a>`).join('')}</nav></aside></div>`;
  $('#notes-search').oninput = event => {
    state.query = event.target.value;
    state.searchIndex = 0;
    const position = event.target.selectionStart;
    state.readerMode = 'text';
    learn(); const input = $('#notes-search'); input?.focus(); input?.setSelectionRange(position, position);
    navigateSearchMatch(0);
  };
  $('#section-search').oninput = event => {
    const q = event.target.value.toLowerCase();
    document.querySelectorAll('.section-link').forEach(button => button.hidden = !button.textContent.toLowerCase().includes(q));
  };
  document.querySelectorAll('[data-reader-mode]').forEach(button => button.onclick = () => {
    state.readerMode = button.dataset.readerMode; const sourcePage = state.page; learn();
    if (state.searchMatches.length) navigateSearchMatch(state.searchIndex);
    else if (state.readerMode !== 'pdf') requestAnimationFrame(() => $(`#chapter-page-${sourcePage}`)?.scrollIntoView({block:'start'}));
  });
  $('#notes-search').onkeydown = event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    navigateSearchMatch(state.searchIndex + (event.shiftKey ? -1 : 1));
  };
  $('#search-prev').onclick = () => navigateSearchMatch(state.searchIndex - 1);
  $('#search-next').onclick = () => navigateSearchMatch(state.searchIndex + 1);
  document.querySelectorAll('[data-section-index]').forEach(link => link.onclick = event => {
    const sourcePage = Number(link.dataset.sourcePage);
    state.page = sourcePage;
    syncRoute({replace:true});
    if (state.readerMode === 'pdf') {
      document.querySelectorAll('.section-link').forEach(item => item.classList.toggle('active', item === link));
      return;
    } else {
      event.preventDefault();
      const target = $(`#chapter-page-${sourcePage}`);
      target?.scrollIntoView({behavior:'smooth',block:'start'});
    }
    document.querySelectorAll('.section-link').forEach(item => item.classList.toggle('active', item === link));
  });
  $('#mark-read')?.addEventListener('click', () => { readChapters[currentChapter.id] = true; saveChapters(); awardXP(25,'lesson',state.courseId,currentChapter.id); state.recall = []; state.recallIndex = 0; state.showAnswer = false; goto('review'); });
  $('#review-chapter')?.addEventListener('click', () => { state.recall = []; state.recallIndex = 0; state.showAnswer = false; goto('review'); });
}
function results() {
  const anyUnlocked = unlockedEntries().length > 0;
  const matches = unlockedEntries().filter(item =>
    (state.filter === 'All' || item.kind === state.filter) &&
    (!state.query || `${item.title} ${item.kind} ${item.number} ${item.text}`.toLowerCase().includes(state.query.toLowerCase()))
  );
  const pdf = state.data.course.source;
  root.innerHTML = `<div class="learn-head"><div><span class="eyebrow green">THE COURSE INDEX</span><h1>Study index</h1><p style="color:var(--muted);margin:5px 0">${anyUnlocked ? `${matches.length} unlocked entries: formal results, worked examples, derivations, and key methods.` : 'Read the first chapter to unlock its study index entries.'}</p></div><label class="search-wrap"><span>⌕</span><input id="result-search" value="${esc(state.query)}" placeholder="Search the study index…" aria-label="Search study index"></label></div>
    <div class="results-filter">${['All','Definition','Theorem','Lemma','Proposition','Corollary','Example','Derivation','Method'].map(filter => `<button class="filter-chip ${state.filter === filter ? 'active' : ''}" data-filter="${filter}">${filter}</button>`).join('')}</div>
    <div class="result-list">${matches.map(item => {const cardBlocks = item.statementBlocks?.length ? item.statementBlocks : (item.blocks || []); return `<article class="result-card"><div class="result-top"><span class="tag">${esc(item.kind)}</span><span class="result-ref">${esc(item.number)} · p. ${item.page}${item.endPage > item.page ? `–${item.endPage}` : ''}</span></div><h3>${esc(item.title)}</h3><div class="result-typeset">${renderBlocks(cardBlocks.slice(0, 8), state.query)}</div><div class="result-actions"><button data-source="${item.page}">Open original source ↗</button><button data-study="${esc(item.id)}">${progress[item.id] ? '✓ Recalled' : 'Practise recall'}</button><span style="font-size:10px;color:#8c8e84">${esc(item.proofNote)}</span></div></article>`;}).join('') || (anyUnlocked ? '<p class="empty-state">No entries match this search.</p>' : '<p class="empty-state">Read a chapter to unlock its notes, statements, proofs, examples, and methods for review.</p>')}</div>`;
  $('#result-search').oninput = event => { state.query = event.target.value; results(); $('#result-search')?.focus(); };
  document.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => { state.filter = button.dataset.filter; results(); });
  document.querySelectorAll('[data-source]').forEach(button => button.onclick = () => window.open(`${pdf}#page=${button.dataset.source}&view=FitH`, '_blank'));
  document.querySelectorAll('[data-study]').forEach(button => button.onclick = () => {
    const item = entries().find(entry => entry.id === button.dataset.study);
    state.recall = [item]; state.recallIndex = 0; state.showAnswer = false; goto('review');
  });
}

function saveCustomCards() { setStudyItem(storageKey('custom-cards'), state.customCards); }
function customCardId() { return globalThis.crypto?.randomUUID?.() || `custom-${Date.now()}-${Math.random().toString(36).slice(2,8)}`; }
function exportCustomCards() {
  const payload = JSON.stringify({course:state.courseId, exportedAt:new Date().toISOString(), cards:state.customCards}, null, 2);
  const blob = new Blob([payload], {type:'application/json'}), url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = `proof-garden-${state.courseId}-custom-cards.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
async function importCustomCards(file) {
  try {
    const owner = accountId(), courseId = state.courseId;
    const raw = await file.text();
    if (owner !== accountId() || courseId !== state.courseId) return;
    const parsed = JSON.parse(raw), incoming = Array.isArray(parsed) ? parsed : parsed.cards;
    if (!Array.isArray(incoming)) throw new Error('The file does not contain a card list.');
    const cards = incoming.filter(card => typeof card?.prompt === 'string' && typeof card?.answer === 'string')
      .map(card => ({id:customCardId(), prompt:card.prompt.trim().slice(0,600), answer:card.answer.trim().slice(0,6000), createdAt:Date.now()}))
      .filter(card => card.prompt && card.answer);
    if (!cards.length) throw new Error('No valid prompt and answer pairs were found.');
    if (state.customCards.length && !window.confirm(`Merge ${cards.length} imported card${cards.length === 1 ? '' : 's'} into this deck?`)) return;
    const existing = new Set(state.customCards.map(card => `${card.prompt}\u0000${card.answer}`));
    state.customCards = [...state.customCards, ...cards.filter(card => !existing.has(`${card.prompt}\u0000${card.answer}`))];
    saveCustomCards(); customCards();
  } catch (error) { window.alert(error.message || 'That custom-card file could not be imported.'); }
}
function beginCustomPractice(ids) {
  state.customSession=ids.filter(id=>state.customCards.some(card=>card.id===id));
  state.customSessionIndex=0; state.customShowAnswer=false; customCards();
}
function customCards() {
  if (state.customSession?.length) {
    const card=state.customCards.find(item=>item.id===state.customSession[state.customSessionIndex]);
    if (!card) { state.customSession=null; return customCards(); }
    root.innerHTML=`<div class="learn-head"><div><span class="eyebrow green">PERSONAL PRACTICE · ${esc(state.data.course.title.toUpperCase())}</span><h1>Custom card practice</h1><p>Self-paced practice with no review timer or due count. Trying a card earns effort XP.</p></div><button class="secondary-button" id="finish-custom-practice">Finish practice</button></div><article class="custom-study-card"><div class="custom-study-meta"><span>CUSTOM CARD</span><span>${state.customSessionIndex+1} / ${state.customSession.length}</span></div><h2>${esc(card.prompt)}</h2>${state.customShowAnswer?`<div class="custom-study-answer"><span class="eyebrow">ANSWER</span><div>${esc(card.answer)}</div></div>`:`<button class="primary-button" id="reveal-custom-answer">I’ve tried it · reveal answer <small>+5 XP</small></button>`}<div class="custom-practice-controls"><button id="custom-previous" ${state.customSession.length===1?'disabled':''}>← Previous</button><button id="custom-next" ${state.customSession.length===1?'disabled':''}>Next →</button></div></article>`;
    $('#finish-custom-practice').onclick=()=>{state.customSession=null;state.customShowAnswer=false;customCards();};
    $('#reveal-custom-answer')?.addEventListener('click',()=>{awardXP(5,'practice',state.courseId,`custom-${card.id}`,true);state.customShowAnswer=true;customCards();});
    $('#custom-previous').onclick=()=>{state.customSessionIndex=(state.customSessionIndex+state.customSession.length-1)%state.customSession.length;state.customShowAnswer=false;customCards();};
    $('#custom-next').onclick=()=>{state.customSessionIndex=(state.customSessionIndex+1)%state.customSession.length;state.customShowAnswer=false;customCards();};
    return;
  }
  const editing=state.customCards.find(card=>card.id===state.customEditingId);
  root.innerHTML=`<div class="learn-head"><div><span class="eyebrow green">PERSONAL PRACTICE · ${esc(state.data.course.title.toUpperCase())}</span><h1>Custom recall cards</h1><p>Add your own prompts and answers for this course. They stay outside scheduled course reviews and card totals; practice attempts still earn effort XP.</p></div><div class="custom-card-tools"><button class="primary-button" id="practice-all-custom" ${state.customCards.length?'':'disabled'}>Practice all ${state.customCards.length} →</button><button class="secondary-button" id="export-custom-cards" ${state.customCards.length?'':'disabled'}>Export JSON</button><button class="secondary-button" id="import-custom-cards">Import JSON</button><input id="custom-card-import" type="file" accept="application/json,.json" hidden></div></div>
    <div class="custom-card-layout"><section class="panel custom-editor"><span class="eyebrow">${editing?'EDIT A CARD':'MAKE A CARD'}</span><h2>${editing?'Update your card':'Create a recall card'}</h2><form id="custom-card-form"><label for="custom-prompt">Prompt</label><textarea id="custom-prompt" required maxlength="600" placeholder="What do you want to recall?">${esc(editing?.prompt||'')}</textarea><label for="custom-answer">Answer</label><textarea id="custom-answer" required maxlength="6000" placeholder="Write the answer, method, or explanation…">${esc(editing?.answer||'')}</textarea><p class="custom-card-note">Saved only in this browser for ${esc(state.data.course.title)}. Export JSON regularly if you want a backup or to move cards to another browser. Use text or Unicode maths notation.</p><div class="custom-editor-actions"><button class="primary-button" type="submit">${editing?'Save changes':'Add custom card'}</button>${editing?'<button class="secondary-button" type="button" id="cancel-custom-edit">Cancel</button>':''}</div></form></section>
    <section class="custom-library"><div class="custom-library-heading"><div><span class="eyebrow">YOUR OWN DECK</span><h2>${state.customCards.length} custom card${state.customCards.length===1?'':'s'}</h2></div><span class="custom-separation-label">Outside course review</span></div>${state.customCards.length?state.customCards.map((card,index)=>`<article class="custom-card-item"><div class="custom-card-number">CUSTOM ${String(index+1).padStart(2,'0')}</div><h3>${esc(card.prompt)}</h3><details><summary>Show answer</summary><div class="custom-list-answer">${esc(card.answer)}</div></details><div class="custom-card-actions"><button data-practice-custom="${esc(card.id)}">Practice</button><button data-edit-custom="${esc(card.id)}">Edit</button><button data-delete-custom="${esc(card.id)}">Delete</button></div></article>`).join(''):'<div class="custom-empty"><span>✎</span><h3>Your deck is ready</h3><p>Add a prompt and answer to make your first personal card. It will stay outside the course review schedule.</p></div>'}</section></div>`;
  $('#practice-all-custom').onclick=()=>beginCustomPractice(state.customCards.map(card=>card.id));
  $('#export-custom-cards')?.addEventListener('click', exportCustomCards);
  $('#import-custom-cards')?.addEventListener('click', () => $('#custom-card-import').click());
  $('#custom-card-import')?.addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (file) importCustomCards(file);
    event.target.value = '';
  });
  $('#custom-card-form').onsubmit=event=>{
    event.preventDefault();
    const prompt=$('#custom-prompt').value.trim(),answer=$('#custom-answer').value.trim();
    if(!prompt||!answer)return;
    const current=state.customCards.find(card=>card.id===state.customEditingId);
    if(current){current.prompt=prompt;current.answer=answer;current.updatedAt=Date.now();}
    else state.customCards.unshift({id:customCardId(),prompt,answer,createdAt:Date.now()});
    state.customEditingId=null;saveCustomCards();customCards();$('#custom-prompt').focus();
  };
  $('#cancel-custom-edit')?.addEventListener('click',()=>{state.customEditingId=null;customCards();});
  document.querySelectorAll('[data-practice-custom]').forEach(button=>button.onclick=()=>beginCustomPractice([button.dataset.practiceCustom]));
  document.querySelectorAll('[data-edit-custom]').forEach(button=>button.onclick=()=>{state.customEditingId=button.dataset.editCustom;customCards();$('#custom-prompt').focus();});
  document.querySelectorAll('[data-delete-custom]').forEach(button=>button.onclick=()=>{
    const card=state.customCards.find(item=>item.id===button.dataset.deleteCustom);
    if(!card||!window.confirm('Delete this custom recall card?'))return;
    state.customCards=state.customCards.filter(item=>item.id!==card.id);saveCustomCards();customCards();
  });
}

function beginCourseCardSession(items) {
  const unique=[...new Map(items.map(item=>[item.id,item])).values()];
  state.courseSession=unique.map(item=>item.id); state.courseSessionIndex=0;
  state.courseSessionShowAnswer=false; state.courseSessionComplete=false;
  goto('custom-session');
}
function customSession() {
  if (state.courseSessionComplete) {
    root.innerHTML=`<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">CUSTOM SESSION COMPLETE</span><h1>Nice work.</h1><p>Your course review schedule, due dates, and recalled-card totals were left unchanged. Any missed answers were recorded separately for future topic picks.</p><button class="primary-button" id="build-another-session">Build another session →</button><button class="secondary-button" id="finish-course-session" style="margin-left:8px">Return to course reviews</button></div></div>`;
    $('#build-another-session').onclick=()=>{state.courseSessionComplete=false;state.courseSession=null;customSession();};
    $('#finish-course-session').onclick=()=>{state.courseSessionComplete=false;state.courseSession=null;goto('review');};
    return;
  }
  if (state.courseSession?.length) {
    const item=entries().find(entry=>entry.id===state.courseSession[state.courseSessionIndex]);
    if (!item) {state.courseSession=null;return customSession();}
    const owner=chapterForItem(item), prompt=item.kind==='Method'?'Can you reconstruct the steps and explain why they work?':item.kind==='Derivation'?'Can you reproduce the derivation and justify its key steps?':item.kind==='Example'?'Can you work through the example again without looking?':item.kind==='Definition'?'Can you state the definition precisely and explain its conditions?':item.proofBlocks?.length?'Can you state the result and reconstruct its proof?':'Can you state the result and explain why it matters?';
    const title=item.recallCue||item.title, blocks=['Method','Example','Derivation'].includes(item.kind)?(item.blocks||[]):(item.statementBlocks||item.blocks||[]);
    const hasProof=['Definition','Theorem','Lemma','Proposition','Corollary'].includes(item.kind)&&(item.proofBlocks||[]).length>0;
    const hasSupplement=(item.supplementBlocks||[]).length>0;
    root.innerHTML=`<div class="learn-head"><div><span class="eyebrow green">CUSTOM SESSION · ${esc(state.data.course.title.toUpperCase())}</span><h1>Practice selected cards</h1><p>No cards in this session enter the due queue or change their review intervals.</p></div><button class="secondary-button" id="end-course-session">End session</button></div><article class="recall-card custom-course-session-card"><div class="custom-study-meta"><span>${esc(item.kind.toUpperCase())} · CUSTOM SESSION</span><span>${state.courseSessionIndex+1} / ${state.courseSession.length}</span></div><h2>${esc(title)}<br><small style="font:12px var(--sans);color:#777c72">${prompt}</small></h2>${state.courseSessionShowAnswer?`<div class="flashcard-answer"><section class="statement-block"><h3>${item.kind==='Method'?'Method guide':item.kind==='Derivation'?'Derivation':item.kind==='Example'?'Worked example':'Statement'}</h3>${renderBlocks(blocks)}${['Method','Example','Derivation','Definition'].includes(item.kind)?'':`<p class="answer-status">${esc(item.proofNote||'')}</p>`}</section>${hasProof?`<details class="proof-reveal"><summary>Reveal source proof</summary>${renderBlocks(item.proofBlocks)}</details>`:''}${hasSupplement?`<details class="proof-reveal supplement-reveal"><summary>Supplementary proof</summary>${renderBlocks(item.supplementBlocks)}</details>`:''}<a class="source-link" href="${esc(state.data.course.source)}#page=${item.page}&view=FitH" target="_blank">Source PDF page ${item.page} ↗</a></div>`:''}<div class="recall-controls">${state.courseSessionShowAnswer?'<button class="custom-session-result" data-session-result="miss">Need another look</button><button class="custom-session-result known" data-session-result="known">I recalled it</button>':'<button class="show-answer" id="reveal-course-session">I’ve tried it · reveal answer <small>+5 XP</small></button>'}<button class="text-button" id="revisit-session-topic">${esc(owner?.name||'Topic')} · open notes</button></div><p class="custom-session-note">Your answers here do not change course review progress or scheduling.</p></article>`;
    $('#end-course-session').onclick=()=>{state.courseSession=null;state.courseSessionShowAnswer=false;customSession();};
    $('#reveal-course-session')?.addEventListener('click',()=>{awardXP(5,'practice',state.courseId,item.id,true);state.courseSessionShowAnswer=true;customSession();});
    $('#revisit-session-topic').onclick=()=>owner&&goto('learn',{chapter:owner.id,page:owner.range[0]});
    document.querySelectorAll('[data-session-result]').forEach(button=>button.onclick=()=>{
      if(button.dataset.sessionResult==='miss'){
        recordMistake(item);markTrickyItem(item);awardXP(4,'tricky',state.courseId,item.id,true);
      } else clearTrickyItem(item);
      state.courseSessionIndex+=1;state.courseSessionShowAnswer=false;
      if(state.courseSessionIndex>=state.courseSession.length)state.courseSessionComplete=true;
      customSession();
    });
    return;
  }
  const topics=state.data.chapters;
  const selected=new Set(state.sessionTopics);
  const topicCount=topics.filter(ch=>selected.has(ch.id)).reduce((sum,ch)=>sum+chapterCards(ch).length,0);
  const missed=entries().map(item=>({item,count:mistakeCount(item)})).filter(row=>row.count>0).sort((a,b)=>b.count-a.count||((Number(mistakes[b.item.id]?.lastAt)||0)-(Number(mistakes[a.item.id]?.lastAt)||0)));
  const limit=state.sessionMissedLimit==='all'?missed.length:Number(state.sessionMissedLimit)||10;
  const missedPicks=missed.slice(0,limit);
  root.innerHTML=`<div class="learn-head"><div><span class="eyebrow green">PERSONAL PRACTICE · ${esc(state.data.course.title.toUpperCase())}</span><h1>Build a custom session</h1><p>Choose topics or focus on cards you’ve marked incorrect. You can use every course card at any time, even before its chapter is unlocked.</p></div><button class="secondary-button" id="usual-reviews">Scheduled course reviews</button></div>
    <div class="custom-session-builder"><section class="panel session-choice-panel"><div class="session-choice-heading"><span class="session-choice-icon">⌖</span><div><span class="eyebrow">CHOOSE BY TOPIC</span><h2>Pick one or more areas</h2><p>Every existing course card in the chosen topics will be included.</p></div></div><div class="session-topic-list">${topics.map((topic,index)=>`<label class="session-topic-option"><input type="checkbox" data-session-topic="${esc(topic.id)}" ${selected.has(topic.id)?'checked':''}><span class="session-topic-number">${String(index+1).padStart(2,'0')}</span><span class="session-topic-name">${esc(topic.name)}</span><small>${chapterCards(topic).length} cards</small></label>`).join('')}</div><div class="session-choice-footer"><span id="topic-session-total">${topicCount} cards selected</span><button class="primary-button" id="start-topic-session" ${topicCount?'':'disabled'}>Start topic session →</button></div></section>
    <section class="panel session-choice-panel missed-session-panel"><div class="session-choice-heading"><span class="session-choice-icon missed">↻</span><div><span class="eyebrow">FOCUS ON WHAT’S HARD</span><h2>Most marked incorrect</h2><p>Cards you’ve marked “Again” in scheduled reviews or “Need another look” here.</p></div></div><div class="missed-session-controls"><label for="missed-limit">Include</label><select id="missed-limit"><option value="5" ${state.sessionMissedLimit==='5'?'selected':''}>Top 5 cards</option><option value="10" ${state.sessionMissedLimit==='10'?'selected':''}>Top 10 cards</option><option value="20" ${state.sessionMissedLimit==='20'?'selected':''}>Top 20 cards</option><option value="all" ${state.sessionMissedLimit==='all'?'selected':''}>All marked cards</option></select></div>${missedPicks.length?`<div class="missed-card-list">${missedPicks.map(({item,count})=>{const owner=chapterForItem(item);return `<div class="missed-card-row"><span class="missed-count">${count}×</span><div><strong>${esc(item.recallCue||item.title)}</strong><small>${esc(owner?.name||item.kind)} · ${esc(item.kind)}</small></div></div>`;}).join('')}</div><button class="primary-button" id="start-missed-session">Practice these ${missedPicks.length} →</button>`:`<div class="missed-empty"><strong>No marked cards yet</strong><p>Use “Again” in scheduled reviews or “Need another look” in a custom session. New misses will appear here. Older attempts before miss tracking was added are not included.</p></div>`}</section></div><p class="custom-session-footnote">A custom session never changes due dates, intervals, or the course’s recalled-card total. Miss counts are stored separately and help you find difficult topics.</p>`;
  $('#usual-reviews').onclick=()=>goto('review');
  $('#missed-limit').onchange=event=>{state.sessionMissedLimit=event.target.value;customSession();};
  document.querySelectorAll('[data-session-topic]').forEach(input=>input.onchange=()=>{
    state.sessionTopics=[...document.querySelectorAll('[data-session-topic]:checked')].map(box=>box.dataset.sessionTopic);
    const count=topics.filter(ch=>state.sessionTopics.includes(ch.id)).reduce((sum,ch)=>sum+chapterCards(ch).length,0);
    $('#topic-session-total').textContent=`${count} card${count===1?'':'s'} selected`;
    $('#start-topic-session').disabled=!count;
  });
  $('#start-topic-session').onclick=()=>beginCourseCardSession(topics.filter(ch=>state.sessionTopics.includes(ch.id)).flatMap(ch=>chapterCards(ch)));
  $('#start-missed-session')?.addEventListener('click',()=>beginCourseCardSession(missedPicks.map(row=>row.item)));
}

function sheets() {
  const group = state.sheetLibrary[state.courseId];
  if (!group?.sheets?.length) {
    root.innerHTML = `<div class="learn-head"><div><span class="eyebrow green">PRACTICE BY COURSE</span><h1>Example sheets</h1></div></div><section class="panel"><p>No example sheets have been added for ${esc(state.data.course.title)} yet.</p></section>`;
    return;
  }
  const selected = group.sheets.find(item => item.id === state.selectedSheetId) || group.sheets[0];
  state.selectedSheetId = selected.id;
  const chapterOrder = new Map(state.data.chapters.map((item, i) => [item.id, i]));
  const requiredIds = [...new Set(selected.questions.flatMap(question => question.requiredChapters))]
    .sort((a, b) => (chapterOrder.get(a) ?? 999) - (chapterOrder.get(b) ?? 999));
  const chapterTag = id => {
    const item = chapter(id);
    if (!item) return '';
    const complete = Boolean(readChapters[id]);
    const open = canOpenChapter(id);
    return `<button class="sheet-chapter-tag ${complete ? 'complete' : ''}" data-sheet-chapter="${esc(id)}" title="${open ? 'Open chapter' : 'Chapter is locked until earlier chapters are read'}">${complete ? '✓ ' : ''}${esc(item.name)}</button>`;
  };
  root.innerHTML = `<div class="learn-head"><div><span class="eyebrow green">PRACTICE BY COURSE · ${esc(state.data.course.title.toUpperCase())}</span><h1>Example sheets</h1><p class="sheets-intro">Read the sheet as supplied, then use the chapter map and question hints when you need them.</p></div></div>
    <div class="sheet-tabs" role="tablist" aria-label="Example sheets">${group.sheets.map(sheet => `<button class="sheet-tab ${sheet.id === selected.id ? 'active' : ''}" role="tab" aria-selected="${sheet.id === selected.id}" data-sheet="${esc(sheet.id)}">${esc(sheet.title)}</button>`).join('')}</div>
    <div class="sheet-layout"><section class="sheet-pdf-card"><div class="sheet-pdf-heading"><div><span class="eyebrow">ORIGINAL SHEET</span><h2>${esc(selected.title)}</h2></div><a class="text-button" href="${esc(selected.source)}" target="_blank" rel="noreferrer">Open PDF ↗</a></div><iframe class="sheet-pdf-viewer" title="${esc(selected.title)} PDF" src="${esc(selected.source)}#page=1&view=FitH"></iframe></section>
    <aside class="sheet-guide"><section class="sheet-prereqs"><span class="eyebrow">ROADMAP PREREQUISITES</span><h2>Chapters needed</h2><p>Complete these chapters before attempting every question on this sheet.</p><div class="sheet-chapter-tags">${requiredIds.map(chapterTag).join('')}</div></section>
    <section class="sheet-question-list"><div class="sheet-question-heading"><div><span class="eyebrow">QUESTION GUIDE</span><h2>Hints by question</h2></div><span class="question-count">${selected.questions.length} prompts</span></div>${selected.questions.map(question => `<article class="sheet-question"><div class="sheet-question-title"><strong>Question ${esc(question.number)}</strong><div class="sheet-chapter-tags">${question.requiredChapters.map(chapterTag).join('')}</div></div><details><summary>Show required theorems, definitions, and methods</summary><ul>${question.hints.map(hint => `<li>${esc(hint)}</li>`).join('')}</ul></details></article>`).join('')}</section></aside></div>`;
  document.querySelectorAll('[data-sheet]').forEach(button => button.onclick = () => { state.selectedSheetId = button.dataset.sheet; sheets(); });
  document.querySelectorAll('[data-sheet-chapter]').forEach(button => button.onclick = () => {
    const item = chapter(button.dataset.sheetChapter);
    if (item && canOpenChapter(item.id)) goto('learn', {chapter:item.id, page:item.range[0]});
  });
}

function legacyReview() {
  if (!state.recall.length) {
    const now = Date.now();
    const pauseNewCards = examDaysRemaining() !== null && examDaysRemaining() <= 5;
    const eligible = unlockedEntries().filter(item => !pauseNewCards || schedule[item.id]);
    if (!eligible.length) {
      const nextChapter = state.data.chapters.find(ch => canOpenChapter(ch.id));
      root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">READ TO UNLOCK</span><h1>Your recall path starts with a chapter.</h1><p>Read the first available chapter to unlock its cards. Each finished chapter adds its cards to continuous review.</p><button class="primary-button" id="read-first">Read ${esc(nextChapter?.name || 'the next chapter')} →</button></div></div>`;
      $('#read-first').onclick = () => nextChapter && goto('learn', {chapter:nextChapter.id,page:nextChapter.range[0]}); return;
    }
    const ready = eligible.filter(item => !schedule[item.id] || schedule[item.id].due <= now);
    state.recall = pickRecallSet(ready);
    if (!state.recall.length) {
      const dueDates = eligible.map(item => schedule[item.id]?.due || Infinity).filter(time => time > now);
      const next = dueDates.length ? new Date(Math.min(...dueDates)).toLocaleString() : 'later';
      root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">REVIEWS UP TO DATE</span><h1>Good work.</h1><p>All available cards have been reviewed. Your next scheduled review is ${esc(next)}.${pauseNewCards ? ' New cards are paused for the final exam push; use timed questions and weak-topic repair.' : ' Newly unlocked chapter cards join this same review queue.'}</p><button class="primary-button" id="home-button">Return to overview →</button></div></div>`;
      $('#home-button').onclick = () => goto('home'); return;
    }
  }
  const item = state.recall[state.recallIndex];
  if (!item) {
    root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">DUE CARDS COMPLETE</span><h1>Keep the rhythm going.</h1><p>You have finished every card that was due when this review run began. Check again for any cards whose review time has arrived.</p><button class="primary-button" id="again">Check for due cards →</button><button class="secondary-button" id="home-button" style="margin-left:9px">Course roadmap</button></div></div>`;
    $('#again').onclick = () => { state.recall = []; state.recallIndex = 0; review(); };
    $('#home-button').onclick = () => goto('home');
    return;
  }
  const prompt = item.kind === 'Method' ? 'Can you reconstruct the method and explain why each step works?' :
    item.kind === 'Derivation' ? 'Can you write the next step, then reproduce the full derivation and justify it?' :
    item.kind === 'Example' ? 'Can you work through the example again without looking?' :
    item.kind === 'Definition' ? 'Can you state the definition precisely and explain its conditions?' :
    item.supplementBlocks?.length ? 'Can you state the result and reconstruct the available proof steps?' :
    item.proofBlocks?.length && !/not lectured/i.test(item.proofNote || '') ? 'Can you state the result and reconstruct its proof?' :
    'Can you state the result and explain why it matters?';
  const cardTitle = item.recallCue || item.title;
  const pdf = state.data.course.source;
  const blocks = item.kind === 'Method' || item.kind === 'Example' || item.kind === 'Derivation' ? (item.blocks || []) : (item.statementBlocks || item.blocks || []);
  const hasProof = ['Definition','Theorem','Lemma','Proposition','Corollary'].includes(item.kind) && (item.proofBlocks || []).length > 0;
  const finalIntervals = final14Mode(), intervalNames = finalIntervals ? ['15 minutes','6 hours','1 day','2 days','4 days','7 days'] : ['30 minutes','1 day','2 days','7 days','14 days','1 month'];
  const stage = reviewStage(item);
  const againStage = Math.max(0, stage - 1);
  const gotStage = Math.min(stage + 1, intervalNames.length - 1);
  root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">ACTIVE RECALL · ${esc(state.data.course.title.toUpperCase())}</span><h1>Build mathematical fluency.</h1><p>Continuous review: ${state.recall.length - state.recallIndex} due cards remain in this run. New chapter cards join after you finish reading.</p></div>
    <article class="recall-card"><span class="recall-progress">CARD ${state.recallIndex + 1} OF ${state.recall.length}</span><span class="recall-kind">${esc(item.kind)}</span><h2>${esc(cardTitle)}<br><small style="font:12px var(--sans);color:#777c72">${prompt}</small></h2>
    ${state.showAnswer ? `<div class="flashcard-answer"><section class="statement-block"><h3>${item.kind === 'Method' ? 'Method guide' : item.kind === 'Derivation' ? 'Derivation' : item.kind === 'Example' ? 'Worked example' : 'Statement'}</h3>${renderBlocks(blocks)}${['Method','Example','Derivation','Definition'].includes(item.kind) ? '' : `<p class="answer-status">${esc(item.proofNote)}</p>`}</section>${hasProof ? `<details class="proof-reveal"><summary>Reveal source proof</summary>${renderBlocks(item.proofBlocks)}</details>` : ''}${item.supplementBlocks?.length ? `<details class="proof-reveal supplement-reveal"><summary>Supplementary proof (added for study)</summary><p class="answer-status">This explanation fills a gap marked “Not lectured” in the source notes.</p>${renderBlocks(item.supplementBlocks)}</details>` : ''}${!hasProof && !item.supplementBlocks?.length && ['Theorem','Lemma','Proposition','Corollary'].includes(item.kind) ? '<p class="answer-status">The notes do not include a proof heading for this result.</p>' : ''}<a class="source-link" href="${esc(pdf)}#page=${item.page}&view=FitH" target="_blank">View source PDF page ${item.page} ↗</a></div>` : ''}
    <div class="recall-controls">${state.showAnswer ? `<div class="rating-row"><button data-rate="again">Again · ${intervalNames[againStage]} <small>+4 XP · tricky topic</small></button><button data-rate="hard">Unsure · ${intervalNames[Math.max(0,stage)]} <small>Keep this interval</small></button><button data-rate="got">Got it · ${intervalNames[gotStage]}</button></div>` : `<label class="confidence-prompt" for="review-confidence">Before revealing, how confident are you?<select id="review-confidence">${[1,2,3,4,5].map(value=>`<option value="${value}" ${Number(state.confidenceRating)===value?'selected':''}>${value}/5</option>`).join('')}</select></label><button class="show-answer" id="show-answer">I’ve tried it · reveal answer <small>+5 XP</small></button>`}<button class="text-button" id="revisit-topic">Revisit this topic</button><a class="text-button" href="${esc(pdf)}#page=${item.page}&view=FitH" target="_blank">Source ↗</a></div></article><p style="text-align:center;color:#8b8d84;font-size:10px;margin-top:13px">Confidence is captured before the answer. Final-14 reviews use shorter intervals and prioritise weak cards.</p></div>`;
  $('#review-confidence')?.addEventListener('change', event => { state.confidenceRating = Number(event.target.value) || 3; });
  $('#show-answer')?.addEventListener('click', () => { state.confidenceRating = Number($('#review-confidence')?.value) || 3; awardXP(5,'practice',state.courseId,item.id,true); state.showAnswer = true; review(); });
  $('#revisit-topic')?.addEventListener('click', () => { const owner=chapterForItem(item); if(owner)goto('learn',{chapter:owner.id,page:owner.range[0]}); });
  document.querySelectorAll('[data-rate]').forEach(button => button.onclick = () => {
    const now = Date.now(), previous = schedule[item.id] || {};
    const oldStage = reviewStage(item), intervals = examAwareIntervals();
    previous.confidenceHistory = Array.isArray(previous.confidenceHistory) ? previous.confidenceHistory : [];
    previous.confidenceHistory.push({confidence:Number(state.confidenceRating)||3,correct:button.dataset.rate==='got',at:now});
    previous.confidenceHistory = previous.confidenceHistory.slice(-30);
    if (button.dataset.rate === 'got') {
      progress[item.id] = true; previous.stage = Math.min(oldStage + 1, intervals.length - 1); clearTrickyItem(item);
    } else if (button.dataset.rate === 'hard') { previous.stage = Math.max(0, oldStage); recordMistake(item); markTrickyItem(item); }
    else { previous.stage = Math.max(0, oldStage - 1); recordMistake(item); markTrickyItem(item); awardXP(4,'tricky',state.courseId,item.id,true); }
    previous.due = now + intervals[previous.stage];
    schedule[item.id] = previous; saveProgress();
    setStudyItem(recallStorageKey('schedule'), schedule);
    state.recallIndex += 1; state.showAnswer = false; review();
  });
}

function reviewStore(courseId) {
  ensureRecallMigration(courseId);
  const history = readStorage(recallStorageKey('history', courseId));
  return {
    progress: readStorage(recallStorageKey('progress', courseId)),
    schedule: readStorage(recallStorageKey('schedule', courseId)),
    mistakes: readStorage(recallStorageKey('mistakes', courseId)),
    history: Array.isArray(history) ? history : []
  };
}
function saveReviewStore(courseId, store) {
  setStudyItem(recallStorageKey('progress', courseId), store.progress);
  setStudyItem(recallStorageKey('schedule', courseId), store.schedule);
  setStudyItem(recallStorageKey('mistakes', courseId), store.mistakes);
  setStudyItem(recallStorageKey('history', courseId), store.history.slice(-2000));
}
function reviewStageFor(item, storeSchedule) {
  const record = storeSchedule[item.id];
  if (!record) return -1;
  if (Number.isInteger(record.stage)) return record.stage;
  return Math.max(0, Math.min(5, Number(record.streak || 0) - 1));
}
function courseDataForCard(item) {
  return item.courseData || state.allCourseData[item.courseId] || state.data;
}
function beginCrossCourseReview(cards) {
  state.crossCourseMode = true;
  state.crossCourseCards = cards;
  state.recall = cards;
  state.recallIndex = 0;
  state.showAnswer = false;
  state.reviewResponse = '';
  state.reviewRubric = [];
  state.reviewErrorTags = [];
  state.view = 'review';
  setActiveNav('review');
  syncRoute();
  render();
  window.scrollTo(0, 0);
}
function reviewCompletion() {
  const mixed = state.crossCourseMode;
  state.crossCourseMode = false;
  state.crossCourseCards = [];
  root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">${mixed ? 'MIXED FOUNDATION REVIEW COMPLETE' : 'DUE CARDS COMPLETE'}</span><h1>${mixed ? 'Foundations are getting stronger.' : 'Keep the rhythm going.'}</h1><p>${mixed ? 'Your typed attempts, rubric checks, confidence, and error tags were saved against their courses. Use the dashboard to repair the weakest outcomes or start a timed question session.' : 'You have finished every card that was due when this review run began. Check again for any cards whose review time has arrived.'}</p><button class="primary-button" id="review-complete-dashboard">${mixed ? 'Open foundation dashboard →' : 'Check for due cards →'}</button><button class="secondary-button" id="review-complete-home" style="margin-left:9px">${mixed ? 'Return to course roadmap' : 'Course roadmap'}</button></div></div>`;
  $('#review-complete-dashboard').onclick = () => mixed ? goto('foundation-dashboard') : (() => { state.recall = []; state.recallIndex = 0; review(); })();
  $('#review-complete-home').onclick = () => goto('roadmap');
}
function review() {
  if (!state.recall.length && !state.crossCourseMode) {
    const now = Date.now();
    const pauseNewCards = examDaysRemaining() !== null && examDaysRemaining() <= 5;
    const eligible = unlockedEntries().filter(item => !pauseNewCards || schedule[item.id]);
    if (!eligible.length) {
      const nextChapter = state.data.chapters.find(ch => canOpenChapter(ch.id));
      root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">READ TO UNLOCK</span><h1>Your recall path starts with a chapter.</h1><p>Read the first available chapter to unlock its cards. Each finished chapter adds its cards to continuous review.</p><button class="primary-button" id="read-first">Read ${esc(nextChapter?.name || 'the next chapter')} →</button></div></div>`;
      $('#read-first').onclick = () => nextChapter && goto('learn', {chapter:nextChapter.id,page:nextChapter.range[0]});
      return;
    }
    const ready = eligible.filter(item => !schedule[item.id] || schedule[item.id].due <= now);
    state.recall = pickRecallSet(ready);
    if (!state.recall.length) {
      const dueDates = eligible.map(item => schedule[item.id]?.due || Infinity).filter(time => time > now);
      const next = dueDates.length ? new Date(Math.min(...dueDates)).toLocaleString() : 'later';
      root.innerHTML = `<div class="recall-wrap"><div class="recall-intro"><span class="eyebrow green">REVIEWS UP TO DATE</span><h1>Good work.</h1><p>All available cards have been reviewed. Your next scheduled review is ${esc(next)}.${pauseNewCards ? ' New cards are paused for the final exam push; use timed questions and weak-topic repair.' : ' Newly unlocked chapter cards join this same review queue.'}</p><button class="primary-button" id="home-button">Return to overview →</button></div></div>`;
      $('#home-button').onclick = () => goto('home');
      return;
    }
  }
  const item = state.recall[state.recallIndex];
  if (!item) { reviewCompletion(); return; }
  const itemCourseId = item.courseId || state.courseId;
  const itemData = courseDataForCard(item);
  const itemCourse = itemData.course || state.data.course;
  const owner = itemData.chapters?.find(ch => item.page >= ch.range[0] && item.page <= ch.range[1]);
  const store = state.crossCourseMode ? reviewStore(itemCourseId) : {progress, schedule, mistakes, history: state.reviewHistory};
  const stage = reviewStageFor(item, store.schedule);
  const finalIntervals = final14Mode();
  const intervalNames = finalIntervals ? ['15 minutes','6 hours','1 day','2 days','4 days','7 days'] : ['30 minutes','1 day','2 days','7 days','14 days','1 month'];
  const againStage = Math.max(0, stage - 1), gotStage = Math.min(stage + 1, intervalNames.length - 1);
  const blocks = ['method','derivation','worked-example'].includes(item.recallRole) || ['Method','Example','Derivation'].includes(item.kind) ? (item.blocks || []) : (item.statementBlocks || item.blocks || []);
  const hasProof = ['Definition','Theorem','Lemma','Proposition','Corollary'].includes(item.kind) && (item.proofBlocks || []).length > 0;
  const title = item.title || item.recallCue || 'Recall card';
  const prompt = item.recallPrompt || item.recallCue || `Explain ${title} from memory.`;
  const checkedRubric = new Set(state.reviewRubric);
  const checkedErrors = new Set(state.reviewErrorTags);
  const rubricMarkup = (item.rubric || []).map((criterion, index) => `<label class="rubric-check"><input type="checkbox" data-review-rubric="${index}" ${checkedRubric.has(index) ? 'checked' : ''}><span>${esc(criterion)}</span></label>`).join('');
  const errorMarkup = RECALL_ERROR_TAGS.filter(([key]) => (item.commonErrorTags || []).includes(key)).map(([key, label]) => `<label class="error-tag-check"><input type="checkbox" data-review-error="${key}" ${checkedErrors.has(key) ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('');
  const answerMarkup = `<div class="flashcard-answer"><div class="typed-response-review"><span class="eyebrow">YOUR TYPED ATTEMPT</span><p>${state.reviewResponse.trim() ? safeText(state.reviewResponse) : '<em>No response entered.</em>'}</p></div><section class="statement-block"><h3>${item.recallRole === 'method' ? 'Method guide' : item.recallRole === 'derivation' ? 'Derivation' : item.recallRole === 'worked-example' ? 'Worked example' : 'Model answer'}</h3>${renderBlocks(blocks)}${['Method','Example','Derivation','Definition'].includes(item.kind) ? '' : `<p class="answer-status">${esc(item.proofNote || '')}</p>`}</section>${hasProof ? `<details class="proof-reveal"><summary>Reveal source proof</summary>${renderBlocks(item.proofBlocks)}</details>` : ''}${item.supplementBlocks?.length ? `<details class="proof-reveal supplement-reveal"><summary>Supplementary proof</summary>${renderBlocks(item.supplementBlocks)}</details>` : ''}<div class="rubric-panel"><div class="rubric-heading"><span class="eyebrow">SELF-CHECK RUBRIC</span><small>Tick every point your answer earned.</small></div><div class="rubric-list">${rubricMarkup}</div></div>${errorMarkup ? `<div class="error-tag-panel"><div class="rubric-heading"><span class="eyebrow">ERROR TAGS</span><small>Record what needs repair.</small></div><div class="error-tag-list">${errorMarkup}</div></div>` : ''}<a class="source-link" href="${esc(itemCourse.source)}#page=${item.page}&view=FitH" target="_blank">View source PDF page ${item.page} ↗</a></div>`;
  const links = (item.examQuestionLinks || []).length ? `<div class="recall-links"><span class="eyebrow">EXAM CONNECTIONS</span><a class="text-button" href="${esc(routeHash('past-questions', itemCourseId))}">Review linked past-paper questions (${item.examQuestionLinks.length}) →</a></div>` : '';
  const prerequisiteLinks = (item.prerequisiteIds || []).map(id => id.split(':').slice(1).join(':')).filter(Boolean).map(id => `<button class="text-button" data-review-prereq="${esc(id)}">Prerequisite notes →</button>`).join('');
  root.innerHTML = `<div class="recall-wrap ${state.crossCourseMode ? 'mixed-review-wrap' : ''}"><div class="recall-intro"><span class="eyebrow green">${state.crossCourseMode ? 'MIXED FOUNDATION REVIEW' : 'ACTIVE RECALL'} · ${esc(itemCourse.title.toUpperCase())}</span><h1>${state.crossCourseMode ? 'Build transferable fluency.' : 'Build mathematical fluency.'}</h1><p>${state.recall.length - state.recallIndex} card${state.recall.length - state.recallIndex === 1 ? '' : 's'} remain · ${esc(item.outcomeLabel || owner?.name || 'Course foundation')} · ${esc(item.recallRole || item.kind)} · about ${item.expectedSeconds || 60}s</p></div><article class="recall-card reform-recall-card"><div class="reform-card-meta"><span class="recall-progress">CARD ${state.recallIndex + 1} OF ${state.recall.length}</span><span class="recall-kind">${esc(item.responseType || 'short-answer')} · DIFFICULTY ${item.difficulty || 3}/5</span></div><h2>${esc(title)}</h2><p class="reform-prompt">${esc(prompt)}</p>${state.showAnswer ? answerMarkup : `<label class="typed-response-label" for="review-response"><span>Type your response before revealing the model answer.</span><textarea id="review-response" rows="${item.responseType === 'proof-outline' || item.responseType === 'worked-method' ? 7 : 4}" placeholder="Write the answer, proof skeleton, formula, or method…">${esc(state.reviewResponse)}</textarea></label>`}<div class="recall-controls">${state.showAnswer ? `<div class="rating-row"><button data-rate="again">Again · ${intervalNames[againStage]} <small>Needs repair</small></button><button data-rate="hard">Unsure · ${intervalNames[Math.max(0,stage)]} <small>Keep interval</small></button><button data-rate="got">Got it · ${intervalNames[gotStage]}</button></div>` : `<label class="confidence-prompt" for="review-confidence">Before revealing, confidence<select id="review-confidence">${[1,2,3,4,5].map(value => `<option value="${value}" ${Number(state.confidenceRating) === value ? 'selected' : ''}>${value}/5</option>`).join('')}</select></label><button class="show-answer" id="submit-review">Submit attempt · reveal answer</button>`}</div><div class="recall-support-links">${prerequisiteLinks}${links}<button class="text-button" id="revisit-topic">Open source notes →</button></div></article><p class="review-footnote">Self-checking is intentional: compare your typed work with the rubric, then record the error type that should shape your next repair session.</p></div>`;
  $('#review-response')?.addEventListener('input', event => { state.reviewResponse = event.target.value; });
  $('#review-confidence')?.addEventListener('change', event => { state.confidenceRating = Number(event.target.value) || 3; });
  $('#submit-review')?.addEventListener('click', () => { state.reviewResponse = $('#review-response')?.value || ''; state.showAnswer = true; awardXP(5, 'practice', itemCourseId, item.id, true); review(); });
  $('#revisit-topic')?.addEventListener('click', () => { const go = () => goto('learn', {chapter: owner?.id || null, page: owner?.range?.[0] || item.page}); if (state.crossCourseMode && itemCourseId !== state.courseId) loadCourse(itemCourseId).then(go).catch(showLoadError); else go(); });
  document.querySelectorAll('[data-review-prereq]').forEach(button => button.onclick = () => { const go = () => goto('learn', {chapter: button.dataset.reviewPrereq, page: itemData.chapters.find(ch => ch.id === button.dataset.reviewPrereq)?.range?.[0] || item.page}); if (state.crossCourseMode && itemCourseId !== state.courseId) loadCourse(itemCourseId).then(go).catch(showLoadError); else go(); });
  document.querySelectorAll('[data-review-rubric]').forEach(input => input.onchange = () => { state.reviewRubric = [...document.querySelectorAll('[data-review-rubric]:checked')].map(box => Number(box.dataset.reviewRubric)); });
  document.querySelectorAll('[data-review-error]').forEach(input => input.onchange = () => { state.reviewErrorTags = [...document.querySelectorAll('[data-review-error]:checked')].map(box => box.dataset.reviewError); });
  document.querySelectorAll('[data-rate]').forEach(button => button.onclick = () => {
    const now = Date.now(), rubric = [...document.querySelectorAll('[data-review-rubric]:checked')].map(box => Number(box.dataset.reviewRubric)), errors = [...document.querySelectorAll('[data-review-error]:checked')].map(box => box.dataset.reviewError);
    const current = state.crossCourseMode ? reviewStore(itemCourseId) : {progress, schedule, mistakes, history: state.reviewHistory};
    const previous = current.schedule[item.id] || {}, oldStage = reviewStageFor(item, current.schedule), correct = button.dataset.rate === 'got';
    const rubricComplete = !item.rubric?.length || rubric.length === item.rubric.length;
    const confidence = Number(state.confidenceRating) || 3;
    const effectiveCorrect = correct && rubricComplete && confidence >= 3;
    const record = {...previous, confidenceHistory: Array.isArray(previous.confidenceHistory) ? previous.confidenceHistory : [], errorTags: unique([...(previous.errorTags || []), ...errors]), lastReviewed: now, lastResponse: state.reviewResponse, lastRubricScore: rubric.length, rubricTotal: item.rubric?.length || 0};
    record.confidenceHistory.push({confidence, correct: effectiveCorrect, at: now});
    record.confidenceHistory = record.confidenceHistory.slice(-30);
    if (effectiveCorrect) { current.progress[item.id] = true; record.stage = Math.min(oldStage + 1, examAwareIntervals().length - 1); }
    else { record.stage = button.dataset.rate === 'hard' ? Math.max(0, oldStage) : Math.max(0, oldStage - 1); current.mistakes[item.id] = {...(current.mistakes[item.id] || {}), count: Number(current.mistakes[item.id]?.count || current.mistakes[item.id] || 0) + 1, lastAt: now, tags: unique([...(current.mistakes[item.id]?.tags || []), ...errors])}; }
    record.due = now + examAwareIntervals()[record.stage];
    current.schedule[item.id] = record;
    current.history.push({cardId:item.id, courseId:itemCourseId, outcomeId:item.outcomeId, correct:effectiveCorrect, confidence, rubricScore:rubric.length, rubricTotal:item.rubric?.length || 0, errors, at:now});
    saveReviewStore(itemCourseId, current);
    if (!state.crossCourseMode) { progress=current.progress; schedule=current.schedule; mistakes=current.mistakes; state.reviewHistory=current.history; }
    state.reviewResponse = ''; state.reviewRubric = []; state.reviewErrorTags = []; state.confidenceRating = 3; state.showAnswer = false; state.recallIndex += 1; review();
  });
}

function render() {
  if (!state.data) { root.innerHTML = '<div class="loading">Loading your course…</div>'; return; }
  document.querySelector('.app-shell').classList.toggle('is-roadmap', state.view === 'roadmap');
  $('#active-course').textContent = ['roadmap', 'foundation-dashboard'].includes(state.view) ? 'ALL COURSES' : state.data.course.title.toUpperCase();
  updateGamificationHeader();
  if (state.view !== 'roadmap') chapterNav();
  $('#result-count').textContent = indexCount();
  ({roadmap,home,learn,results,sheets,'past-questions':pastQuestions,'exam-mode':examMode,review,'custom-cards':customCards,'custom-session':customSession,'foundation-dashboard':foundationDashboard}[state.view] || roadmap)();
}

window.addEventListener('message', event => { if (event.origin !== location.origin || event.data?.type !== 'pg-page-size') return; const frame = [...document.querySelectorAll('.typeset-viewer')].find(item => item.contentWindow === event.source); if (frame && Number.isFinite(event.data.height)) frame.style.height = `${Math.ceil(event.data.height)}px`; });
document.querySelectorAll('.nav-item').forEach(button => button.onclick = () => goto(button.dataset.view));
$('#brand-home').onclick = event => { event.preventDefault(); goto('roadmap'); };
$('#menu-toggle').onclick = () => $('#sidebar').classList.contains('open') ? closeSidebar({focus:true}) : openSidebar();
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('#sidebar').classList.contains('open')) { closeSidebar({focus:true}); return; }
  if (event.key !== 'Tab' || !$('#sidebar').classList.contains('open')) return;
  const focusable = [...$('#sidebar').querySelectorAll('a, button:not([disabled]), input, select, textarea')].filter(item => item.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});
const profileButton = $('#profile-button');
const profileMenu = $('#profile-menu');
loadAccessibility();
function toggleProfileMenu(open) {
  const next = open ?? profileMenu.hidden;
  profileMenu.hidden = !next;
  profileButton.setAttribute('aria-expanded', String(next));
}
profileButton.onclick = event => { event.stopPropagation(); toggleProfileMenu(); };
$('#study-year').onchange = event => setStudyYear(event.target.value);
$('#text-size-setting').onchange = saveAccessibility;
$('#reader-width-setting').onchange = saveAccessibility;
$('#contrast-setting').onchange = saveAccessibility;
document.addEventListener('click', event => { if (!event.target.closest('.profile-wrap')) toggleProfileMenu(false); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !profileMenu.hidden) {
    toggleProfileMenu(false);
    profileButton.focus();
  }
});
document.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  if (target.matches('input, textarea, select, button, [contenteditable="true"]')) return;
  if (state.view === 'review') {
    if (!state.showAnswer && event.code === 'Space') { event.preventDefault(); $('#show-answer')?.click(); return; }
    if (state.showAnswer && ['1','2','3'].includes(event.key)) { event.preventDefault(); document.querySelector(`[data-rate="${event.key === '1' ? 'again' : event.key === '2' ? 'hard' : 'got'}"]`)?.click(); return; }
  }
  if (state.view === 'exam-mode') {
    if (event.key === 'ArrowLeft') { event.preventDefault(); document.querySelector('[data-exam-nav="prev"]')?.click(); return; }
    if (event.key === 'ArrowRight') { event.preventDefault(); document.querySelector('[data-exam-nav="next"]')?.click(); return; }
    const outcomes = {1:'independent',2:'hint',3:'solution',4:'incorrect'};
    if (outcomes[event.key]) { event.preventDefault(); document.querySelector(`[data-exam-outcome="${outcomes[event.key]}"]`)?.click(); }
  }
});
const resetDialog = $('#reset-dialog');
const resetScope = $('#reset-scope');
function updateResetDescription() {
  const all = resetScope.value === 'all';
  $('#reset-description').textContent = all
    ? `This clears read chapters, recall and miss history, XP, study-day and streak history, and review schedules for all ${state.catalog.length} courses. This cannot be undone.`
    : `This clears read chapters, recall and miss history, review schedules, and XP earned in ${state.data.course.title}. Your overall study-day and streak history is kept. This cannot be undone.`;
  $('#reset-confirm').textContent = all ? 'Reset all progress' : 'Reset this course';
}
$('#reset-progress').onclick = () => {
  if (!state.data) return;
  toggleProfileMenu(false);
  resetScope.value = 'course';
  updateResetDescription();
  resetDialog.showModal();
};
resetScope.onchange = updateResetDescription;
$('#reset-close').onclick = () => resetDialog.close();
$('#reset-cancel').onclick = () => resetDialog.close();
$('#reset-form').addEventListener('submit', event => {
  event.preventDefault();
  const scope = resetScope.value;
  resetDialog.close();
  resetSavedProgress(scope);
});

function showLoadError(error) { root.innerHTML = `<div class="panel"><h2>Course data could not be loaded</h2><p>${esc(error.message)}. See the README for the free import steps.</p></div>`; }

async function applyLocationRoute() {
  if (!state.catalog.length) return;
  const route = readRoute();
  if (route.view === 'foundation-dashboard' && !route.courseId) {
    state.view = 'foundation-dashboard';
    setActiveNav('foundation-dashboard');
    render();
    return;
  }
  if (route.view === 'roadmap' || (!route.courseId && route.view !== 'foundation-dashboard')) {
    state.view = route.view === 'foundation-dashboard' ? 'foundation-dashboard' : 'roadmap';
    setActiveNav(state.view);
    render();
    return;
  }
  const target = state.catalog.find(item => item.id === route.courseId);
  if (!target) {
    history.replaceState({}, '', '#roadmap');
    return applyLocationRoute();
  }
  if (!state.data || state.courseId !== target.id) await loadCourse(target.id, {syncUrl:false});
  state.view = route.view;
  state.chapter = route.chapter && state.data.chapters.some(item => item.id === route.chapter) ? route.chapter : state.data.chapters[0]?.id || null;
  state.page = route.page || state.data.chapters.find(item => item.id === state.chapter)?.range[0] || 1;
  setActiveNav(state.view);
  render();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => applyLocationRoute().catch(showLoadError));
window.addEventListener('popstate', () => applyLocationRoute().catch(showLoadError));

const accountReady = initializeAccounts({
  closeProfile: () => toggleProfileMenu(false),
  onChange: ({ ready, changed }) => {
    root.hidden = !ready;
    if (!changed) return;
    if (resetDialog.open) resetDialog.close();
    game = loadGameState();
    loadStudyYear();
    loadAccessibility();
    updateGamificationHeader();
    if (state.data) {
      loadCourseStudy();
      render();
    }
  }
});

Promise.all([fetch('./courses.json'), fetch('./example-sheets.json'), fetch('./chapter-sections.json'), fetch('./past-questions.json'), accountReady]).then(async ([coursesResponse, sheetsResponse, sectionsResponse, pastQuestionsResponse]) => {
  if (!coursesResponse.ok) throw new Error('Could not load the course library');
  if (!sheetsResponse.ok) throw new Error('Could not load the example sheet guide');
  if (!sectionsResponse.ok) throw new Error('Could not load chapter sections');
  if (!pastQuestionsResponse.ok) throw new Error('Could not load past questions');
  const [catalog, sheetLibrary, sectionLibrary, pastQuestions] = await Promise.all([coursesResponse.json(), sheetsResponse.json(), sectionsResponse.json(), pastQuestionsResponse.json()]);
  state.catalog = catalog;
  state.sheetLibrary = sheetLibrary.courses || {};
  state.sectionLibrary = sectionLibrary.courses || {};
  state.pastQuestions = pastQuestions || {};
  loadStudyYear();
  const route = readRoute();
  const preferred = localStorage.getItem('proof-garden:last-course');
  const initial = catalog.find(item => item.id === route.courseId) || catalog.find(item => item.id === preferred) || catalog[0];
  if (!initial) throw new Error('No courses are listed in courses.json');
  await loadCourse(initial.id, {syncUrl:false});
  await applyLocationRoute();
  if (!location.hash) syncRoute({replace:true});
}).catch(showLoadError);
