import tr from './locales/tr.js';
import en from './locales/en.js';
import zh from './locales/zh.js';
import es from './locales/es.js';

export const SUPPORTED_UI_LANGS = ['tr', 'en', 'zh', 'es'];

const DICTS = { tr, en, zh, es };
const STORAGE_KEY = 'masiva-ui-lang';

function normalizeUiLang(raw) {
  const code = String(raw || '').trim().toLowerCase().split('-')[0];
  if (SUPPORTED_UI_LANGS.includes(code)) return code;
  return 'en';
}

let currentLang = (() => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return normalizeUiLang(saved);
  } catch {
    /* ignore */
  }
  return 'tr';
})();

export function getUiLang() {
  return currentLang;
}

export function setUiLang(lang) {
  const next = normalizeUiLang(lang);
  currentLang = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = next;
  }
  return next;
}

export function t(key, vars) {
  const dict = DICTS[currentLang] || DICTS.en || DICTS.tr;
  let str = dict[key] ?? DICTS.en?.[key] ?? DICTS.tr?.[key] ?? key;
  if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v ?? ''));
    }
  }
  return str;
}

export function applyDomTranslations(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    const k = el.getAttribute('data-i18n');
    if (k) el.textContent = t(k);
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    const k = el.getAttribute('data-i18n-placeholder');
    if (k) el.setAttribute('placeholder', t(k));
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    const k = el.getAttribute('data-i18n-title');
    if (k) el.setAttribute('title', t(k));
  }
  for (const el of root.querySelectorAll('[data-i18n-prompt]')) {
    const k = el.getAttribute('data-i18n-prompt');
    if (k) el.setAttribute('data-prompt', t(k));
  }
}
