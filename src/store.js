/** Drafts and preferences. Storage can be full, blocked or empty, so every call is guarded. */
const DRAFT = 'rs.draft';
const DRAFT_LIMIT = 2_000_000;

function read(storage, key) {
  try {
    return JSON.parse(storage().getItem(key));
  } catch {
    return null;
  }
}

/** This tab's draft first, then the most recent one from any tab. */
export const loadDraft = () => read(() => sessionStorage, DRAFT) ?? read(() => localStorage, DRAFT);

/** Returns false when the draft could not be kept. */
export function saveDraft(draft) {
  try {
    if (draft.text.length > DRAFT_LIMIT) {
      localStorage.removeItem(DRAFT);
      sessionStorage.removeItem(DRAFT);
      return false;
    }
    const value = JSON.stringify(draft);
    localStorage.setItem(DRAFT, value);
    try {
      sessionStorage.setItem(DRAFT, value);
    } catch { /* the shared copy is enough */ }
    return true;
  } catch {
    return false;
  }
}

export function preference(key, fallback) {
  return read(() => localStorage, `rs.${key}`) ?? fallback;
}

export function setPreference(key, value) {
  try {
    localStorage.setItem(`rs.${key}`, JSON.stringify(value));
  } catch { /* preferences are optional */ }
}

export function setTheme(value) {
  try {
    localStorage.setItem('rs.theme', value);
  } catch { /* falls back to the system theme */ }
}
