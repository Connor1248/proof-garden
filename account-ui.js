import { watchStudy } from './study-storage.js';

export async function initializeAccounts({ onChange }) {
  const entry = document.getElementById('account-entry');
  const signout = document.getElementById('account-signout');
  const importGuest = document.getElementById('import-guest-study');
  const banner = document.getElementById('account-sync-banner');
  const reset = document.getElementById('reset-progress');

  entry.disabled = true;
  entry.textContent = 'This device';
  signout.hidden = true;
  importGuest.hidden = true;
  banner.hidden = true;
  document.getElementById('profile-name').textContent = 'This device';
  document.getElementById('profile-sync').textContent = 'Progress is saved in this browser.';
  reset.disabled = false;

  watchStudy(({ ready, changed }) => onChange({ ready, changed }));
  onChange({ ready: true, changed: false });
}
