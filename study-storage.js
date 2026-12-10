let notify = () => {};

export const accountId = () => null;

export function watchStudy(listener) {
  notify = listener;
}

export function getStudyItem(key) {
  return localStorage.getItem(key);
}

export function setStudyItem(key, value) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
  notify({ ready: true, changed: true });
}

export function setStudyAccount() {
  return Promise.resolve(true);
}

export function syncStudy() {
  return Promise.resolve(true);
}

export function importGuestStudy() {
  return Promise.resolve(false);
}
