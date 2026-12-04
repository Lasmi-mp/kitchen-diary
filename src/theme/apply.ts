import { useSyncExternalStore } from 'react'
import { readLocal, writeLocal } from '../storage'
import { THEME_IDS, THEMES, type ThemeId, type ThemeName, type Tokens } from './themes'

const THEME_KEY = 'kd.theme'
const BG_KEY = 'kd.theme.bg'
const DARK_QUERY = '(prefers-color-scheme: dark)'

const VARIABLES: Record<string, (k: Tokens) => string> = {
  '--kd-bg': (k) => k.bg,
  '--kd-surface': (k) => k.surface,
  '--kd-surface-2': (k) => k.surface2,
  '--kd-text': (k) => k.text,
  '--kd-text-muted': (k) => k.textMuted,
  '--kd-accent': (k) => k.accent,
  '--kd-on-accent': (k) => k.onAccent,
  '--kd-border': (k) => k.border,
  '--kd-success': (k) => k.success,
  '--kd-danger': (k) => k.danger,
  '--kd-pattern-color': (k) => k.patternColor,
  '--kd-pattern-opacity': (k) => String(k.patternOpacity),
  '--kd-radius-s': (k) => k.radiusS,
  '--kd-radius-m': (k) => k.radiusM,
  '--kd-radius-l': (k) => k.radiusL,
  '--kd-shadow': (k) => k.shadow,
  '--kd-font-heading': (k) => k.fontHeading,
  '--kd-font-body': (k) => k.fontBody,
}

function isThemeId(value: string | null): value is ThemeId {
  return value !== null && (THEME_IDS as readonly string[]).includes(value)
}

export function resolveTheme(id: ThemeId, prefersDark: boolean): ThemeName {
  if (id === 'system') return prefersDark ? 'night' : 'cream'
  return id
}

export function applyTheme(name: ThemeName): void {
  const tokens = THEMES[name]
  const root = document.documentElement
  for (const [variable, pick] of Object.entries(VARIABLES)) {
    root.style.setProperty(variable, pick(tokens))
  }
  // Drop the anti-flash colour set inline by index.html: base.css paints var(--kd-bg) from here on.
  root.style.removeProperty('background')
  root.dataset.theme = name
  root.dataset.base = tokens.base
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tokens.bg)
  writeLocal(BG_KEY, tokens.bg)
}

// Used only when storage rejected the write (private mode), so a choice still takes effect.
let fallback: ThemeId | null = null

export function getThemeId(): ThemeId {
  if (fallback) return fallback
  const saved = readLocal(THEME_KEY)
  return isThemeId(saved) ? saved : 'rose'
}

const listeners = new Set<() => void>()
let mediaQuery: MediaQueryList | null = null

function prefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia(DARK_QUERY).matches
}

function applyCurrent(): void {
  applyTheme(resolveTheme(getThemeId(), prefersDark()))
}

function followSystem(follow: boolean): void {
  if (follow && !mediaQuery && typeof matchMedia === 'function') {
    mediaQuery = matchMedia(DARK_QUERY)
    mediaQuery.addEventListener('change', applyCurrent)
  } else if (!follow && mediaQuery) {
    mediaQuery.removeEventListener('change', applyCurrent)
    mediaQuery = null
  }
}

function refresh(): void {
  followSystem(getThemeId() === 'system')
  applyCurrent()
}

export function initTheme(): void {
  refresh()
}

export function setThemeId(id: ThemeId): void {
  fallback = writeLocal(THEME_KEY, id) ? null : id
  refresh()
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useThemeId(): ThemeId {
  return useSyncExternalStore(subscribe, getThemeId)
}
