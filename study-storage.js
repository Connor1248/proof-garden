export const accountId = () => null;

export function watchStudy() {}

export function getStudyItem(key) {
  return localStorage.getItem(key);
}

export function setStudyItem(key, value) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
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
