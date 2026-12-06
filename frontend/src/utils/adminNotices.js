// What an admin should know on the start page (GET /api/system/notices, services/adminNotices.js): backup problems and a
// newer app version. "Später" hides the backup card until the next browser session or until another problem comes up;
// "Ausblenden" hides the update card for that version.
import api from './api.js';

// DashboardHeader opens the system dialog on this event (the update card's "Ansehen")
export const OPEN_SYSTEM_EVENT = 'mangashelf:open-system';
const BACKUP_KEY = 'mangashelf_admin_backup_hidden';
const UPDATE_KEY = 'mangashelf_update_hint_hidden';

export const loadAdminNotices = () => api.get('/api/system/notices');

/** The kinds of the backup problems as one text: a new kind shows the card again. */
export const backupSignature = (problems = []) => problems.map((p) => p.kind).sort().join('|');

const read = (storage, key) => {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
};
const write = (storage, key, value) => {
  try {
    storage.setItem(key, value);
  } catch {
    /* private mode: hidden for this page only */
  }
};

export const backupHidden = (problems) => Boolean(problems?.length) && read(sessionStorage, BACKUP_KEY) === backupSignature(problems);
export const hideBackup = (problems) => write(sessionStorage, BACKUP_KEY, backupSignature(problems));
export const updateHidden = (version) => Boolean(version) && read(localStorage, UPDATE_KEY) === version;
export const hideUpdate = (version) => write(localStorage, UPDATE_KEY, version);
