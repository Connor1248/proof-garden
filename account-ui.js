import { supabase, supabaseConfigured } from './supabase-client.js';
import { accountId, importGuestStudy, setStudyAccount, syncStudy, watchStudy } from './study-storage.js';

const byId = id => document.getElementById(id);
const entry = byId('account-entry');
const dialog = byId('account-dialog');
const email = byId('account-email');
const password = byId('account-password');
const message = byId('account-message');
const submit = byId('account-submit');
const switchMode = byId('account-switch');
const forgot = byId('account-forgot');
const close = byId('account-close');
const retry = byId('account-sync-retry');
const signout = byId('account-signout');
const importGuest = byId('import-guest-study');
const banner = byId('account-sync-banner');
const bannerMessage = byId('account-sync-message');
const modes = {
  login: ['Sign in', 'Pick up your progress and custom cards on any device.', 'Sign in'],
  signup: ['Create an account', 'Keep your study progress and custom cards private to your account.', 'Create account'],
  recover: ['Reset your password', 'Enter your email to get a password reset link.', 'Send reset link'],
  password: ['Choose a new password', 'Use at least 8 characters.', 'Save new password']
};
const statusMessages = {
  guest: 'Progress stays in this browser.', loading: 'Loading saved study data…', saving: 'Saving study progress…',
  saved: 'Study progress synced.', offline: 'Offline — changes are saved on this device.', unsaved: 'Could not save locally.',
  session: 'Your session needs attention.', size: 'This update is too large to sync.'
};
let mode = 'login';
let busy = false;

function showMessage(text = '', error = false) {
  message.hidden = !text;
  message.textContent = text;
  message.classList.toggle('account-error', error);
}

function changeMode(next, feedback = '', error = false) {
  mode = next;
  const [title, description, action] = modes[mode];
  byId('account-title').textContent = title;
  byId('account-description').textContent = description;
  submit.textContent = action;
  email.hidden = byId('account-email-label').hidden = mode === 'password';
  password.hidden = byId('account-password-label').hidden = mode === 'recover';
  email.required = !email.hidden;
  password.required = !password.hidden;
  password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  password.minLength = mode === 'signup' || mode === 'password' ? 8 : 0;
  switchMode.hidden = mode === 'password';
  switchMode.textContent = mode === 'login' ? 'Create account' : 'Back to sign in';
  forgot.hidden = mode !== 'login';
  showMessage(feedback, error);
  if (dialog.open) (email.hidden ? password : email).focus();
}

function showDialog(next, feedback = '', error = false) {
  changeMode(next, feedback, error);
  if (!dialog.open) dialog.showModal();
  (email.hidden ? password : email).focus();
}

function setBusy(value) {
  busy = value;
  for (const control of [email, password, submit, switchMode, forgot, close]) control.disabled = busy;
  submit.textContent = busy ? 'Please wait…' : modes[mode][2];
  dialog.setAttribute('aria-busy', String(busy));
}

function authError(error) {
  if (/invalid login credentials/i.test(error.message)) return 'That email and password did not match.';
  if (/already registered/i.test(error.message)) return 'An account with that email already exists.';
  return error.message || 'Account access is temporarily unavailable.';
}

export async function initializeAccounts({ onChange, closeProfile }) {
  watchStudy(({ user, ready, status, canImport, changed }) => {
    entry.hidden = Boolean(user);
    signout.hidden = !user;
    importGuest.hidden = !canImport;
    byId('reset-progress').disabled = !ready;
    byId('profile-name').textContent = user?.email ?? 'Guest';
    byId('profile-sync').textContent = statusMessages[status] ?? statusMessages.guest;
    byId('profile-button').classList.toggle('is-signed-in', Boolean(user));
    const failed = ['offline', 'unsaved', 'session', 'size'].includes(status);
    banner.hidden = ready && !failed;
    bannerMessage.textContent = statusMessages[status] ?? '';
    retry.hidden = !failed;
    onChange({ ready, changed });
  });

  if (!supabaseConfigured) {
    entry.disabled = true;
    entry.textContent = 'Sync not configured';
    byId('profile-sync').textContent = 'Local progress only — add Supabase settings to sync.';
  } else entry.onclick = () => { closeProfile(); showDialog('login'); };
  close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => { password.value = ''; };
  switchMode.onclick = () => changeMode(mode === 'login' ? 'signup' : 'login');
  forgot.onclick = () => changeMode('recover');
  retry.onclick = async () => { retry.disabled = true; try { await syncStudy({ refresh: true }); } finally { retry.disabled = false; } };
  signout.onclick = async () => {
    signout.disabled = true;
    closeProfile();
    try { await supabase.auth.signOut(); await setStudyAccount(null); }
    catch { banner.hidden = false; bannerMessage.textContent = 'Could not sign out. Try again.'; }
    finally { signout.disabled = false; }
  };
  importGuest.onclick = async () => {
    closeProfile();
    if (!window.confirm('Copy all browser progress to your account? The original stays in this browser.')) return;
    importGuest.disabled = true;
    try { await importGuestStudy(); }
    catch { banner.hidden = false; bannerMessage.textContent = 'Could not copy browser progress. Try again.'; }
    finally { importGuest.disabled = false; }
  };
  byId('account-form').onsubmit = async event => {
    event.preventDefault();
    setBusy(true); showMessage();
    try {
      if (mode === 'recover') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: location.href });
        if (error) throw error;
        changeMode('login', 'If an account exists for this email, a reset link is on its way.');
      } else if (mode === 'password') {
        const { error } = await supabase.auth.updateUser({ password: password.value });
        if (error) throw error;
        changeMode('login', 'Password updated.');
      } else if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email: email.value.trim(), password: password.value, options: { emailRedirectTo: location.href } });
        if (error) throw error;
        if (data.session) { await setStudyAccount(data.user); dialog.close(); }
        else changeMode('login', 'Check your email to confirm your account, then sign in.');
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
        if (error) throw error;
        await setStudyAccount(data.user); dialog.close();
      }
    } catch (error) { showMessage(authError(error), true); }
    finally { setBusy(false); }
  };

  if (supabase) {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) await setStudyAccount(session.user);
    supabase.auth.onAuthStateChange((_event, sessionState) => {
      setTimeout(() => void setStudyAccount(sessionState?.user ?? null), 0);
      if (_event === 'PASSWORD_RECOVERY') showDialog('password');
    });
    const refresh = () => { if (accountId()) void syncStudy({ refresh: true }); };
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' ? refresh() : void syncStudy());
  }
  entry.disabled = !supabaseConfigured;
  onChange({ ready: true, changed: false });
}
