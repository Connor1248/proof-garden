import { studyKeys } from './study-keys.js';
import { supabase } from './supabase-client.js';

let active = null;
let syncTimer;
let notify = () => {};

export const accountId = () => active?.user.id ?? null;

export function watchStudy(listener) {
  notify = listener;
}

function guestData() {
  return Object.fromEntries(studyKeys.flatMap(key => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? [] : [[key, JSON.parse(raw)]];
    } catch { return []; }
  }));
}

function readCache(session) {
  try { return JSON.parse(localStorage.getItem(session.key)) ?? session.cache; }
  catch { return session.cache; }
}

function saveCache(session, cache) {
  session.cache = cache;
  try {
    localStorage.setItem(session.key, JSON.stringify(cache));
    session.savedLocally = true;
  } catch { session.savedLocally = false; }
}

function displayStudy(changed = false) {
  notify({
    user: active?.user ?? null,
    ready: !active || active.cache.ready,
    status: active?.status ?? 'guest',
    canImport: Boolean(active?.cache.canImport && Object.keys(guestData()).length),
    changed
  });
}

async function readRemote(session) {
  const { data, error } = await supabase
    .from('study_progress')
    .select('data')
    .eq('user_id', session.user.id)
    .maybeSingle()
    .abortSignal(AbortSignal.timeout(10000));
  if (error) throw error;
  return data?.data ?? {};
}

async function writeRemote(session, values) {
  const { error } = await supabase.from('study_progress').upsert({
    user_id: session.user.id,
    data: values,
    updated_at: new Date().toISOString()
  }).abortSignal(AbortSignal.timeout(10000));
  if (error) throw error;
}

export function getStudyItem(key) {
  if (!active) return localStorage.getItem(key);
  const value = (active.savedLocally ? readCache(active) : active.cache).values[key];
  return value == null ? null : JSON.stringify(value);
}

export function setStudyItem(key, value) {
  if (!active) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    displayStudy(true);
    return;
  }
  const cache = active.savedLocally ? readCache(active) : active.cache;
  const values = { ...cache.values };
  if (value === null) delete values[key];
  else values[key] = value;
  saveCache(active, { ...cache, values, pending: { ...cache.pending, [key]: value } });
  active.status = 'saving';
  displayStudy(true);
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncStudy(), 350);
}

export async function setStudyAccount(user) {
  if ((user?.id ?? null) === accountId()) return true;
  clearTimeout(syncTimer);
  active = user && supabase ? {
    user,
    key: `proof-garden:account:${user.id}`,
    status: 'loading',
    cache: { ready: false, values: {}, pending: {}, canImport: false },
    savedLocally: true
  } : null;
  if (!active) {
    displayStudy(true);
    return true;
  }
  active.cache = { ...readCache(active), ready: true };
  displayStudy(true);
  // Do not block the app while a cloud request is slow or unavailable.
  void syncStudy({ refresh: true });
  return true;
}

export async function syncStudy({ refresh = false } = {}) {
  const session = active;
  if (!session || !supabase) return true;
  session.refresh ||= refresh;
  if (session.working) return session.working;
  session.working = (async () => {
    try {
      const local = session.savedLocally ? readCache(session) : session.cache;
      const remote = await readRemote(session);
      const pending = local.pending ?? {};
      const values = { ...remote, ...Object.fromEntries(Object.entries(pending).filter(([, value]) => value !== null)) };
      for (const [key, value] of Object.entries(pending)) if (value === null) delete values[key];
      if (Object.keys(pending).length || session.refresh) await writeRemote(session, values);
      session.refresh = false;
      saveCache(session, { ready: true, values, pending: {}, canImport: !Object.keys(remote).length });
      session.status = 'saved';
      displayStudy(true);
      return true;
    } catch (error) {
      console.error('Study progress sync failed:', error);
      session.status = session.savedLocally ? 'offline' : 'unsaved';
      displayStudy();
      return false;
    } finally { session.working = null; }
  })();
  return session.working;
}

export async function importGuestStudy() {
  const session = active;
  const data = guestData();
  if (!session || !Object.keys(data).length) return false;
  const local = session.savedLocally ? readCache(session) : session.cache;
  const remote = await readRemote(session);
  await writeRemote(session, { ...remote, ...data });
  saveCache(session, { ready: true, values: { ...remote, ...data }, pending: {}, canImport: false });
  displayStudy(true);
  return true;
}
