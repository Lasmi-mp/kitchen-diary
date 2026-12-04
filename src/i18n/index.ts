import { useSyncExternalStore } from 'react';
import { readLocal, writeLocal } from '../storage';
import { STRINGS, type StringKey } from './strings';

export type Lang = 'en' | 'uk';

const LANG_KEY = 'kd.lang';
const INDEX: Record<Lang, 0 | 1> = { en: 0, uk: 1 };

export function detectLang(languages: readonly string[]): Lang {
  const first = (languages[0] ?? '').toLowerCase();
  return first === 'uk' || first.startsWith('uk-') ? 'uk' : 'en';
}

function isLang(value: string | null): value is Lang {
  return value === 'en' || value === 'uk';
}

// Used only when storage rejected the write (private mode), so a switch still takes effect.
let fallback: Lang | null = null;

export function getLang(): Lang {
  if (fallback) return fallback;
  const saved = readLocal(LANG_KEY);
  return isLang(saved) ? saved : detectLang(navigator.languages ?? []);
}

const listeners = new Set<() => void>();

// Startup: reflect the current language in the document without persisting it as a choice.
export function initLang(): void {
  document.documentElement.lang = getLang();
}

export function setLang(lang: Lang): void {
  fallback = writeLocal(LANG_KEY, lang) ? null : lang;
  document.documentElement.lang = lang;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function interpolate(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

export function t(key: StringKey, vars?: Record<string, string | number>): string {
  return interpolate(STRINGS[key][INDEX[getLang()]], vars);
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang);
}
