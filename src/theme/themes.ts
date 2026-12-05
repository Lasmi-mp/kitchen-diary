export type ThemeName = 'rose' | 'cherry' | 'cream' | 'night' | 'lavender'
export type ThemeId = ThemeName | 'system'

export const THEME_IDS: readonly ThemeId[] = ['rose', 'cherry', 'cream', 'night', 'lavender', 'system']

export interface Tokens {
  base: 'light' | 'dark'
  bg: string
  surface: string
  surface2: string
  text: string
  textMuted: string
  accent: string
  onAccent: string
  border: string
  success: string
  danger: string
  patternColor: string
  patternOpacity: number
  radiusS: string
  radiusM: string
  radiusL: string
  shadow: string
  fontHeading: string
  fontBody: string
}

const FONT_BODY = "'Nunito', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
const FONT_HEADING = "'Caveat', 'Segoe Script', 'Comic Sans MS', cursive"

interface Palette {
  base: 'light' | 'dark'
  bg: string
  surface: string
  surface2: string
  text: string
  textMuted: string
  accent: string
  onAccent: string
  success: string
  danger: string
  shadow: string
  border?: string
  patternColor?: string
  patternOpacity?: number
}

function make(p: Palette): Tokens {
  return {
    ...p,
    border: p.border ?? p.surface2,
    patternColor: p.patternColor ?? p.accent,
    patternOpacity: p.patternOpacity ?? 0.3,
    radiusS: '8px',
    radiusM: '14px',
    radiusL: '22px',
    fontHeading: FONT_HEADING,
    fontBody: FONT_BODY,
  }
}

const LIGHT_SHADOW = '0 2px 8px rgba(60, 30, 40, 0.12)'
const DARK_SHADOW = '0 2px 8px rgba(0, 0, 0, 0.4)'

// rose is the approved "notebook" design; the other four are still provisional recolours of it.
export const THEMES: Record<ThemeName, Tokens> = {
  rose: make({
    base: 'light', bg: '#FFE6EF', surface: '#FFFDF6', surface2: '#F9DCE7', text: '#2B2A33',
    textMuted: '#5E5763', accent: '#B02A5B', onAccent: '#FFFFFF',
    border: '#D3DEEA', patternColor: '#E0789F', patternOpacity: 1,
    success: '#2E7D4F', danger: '#B3261E', shadow: LIGHT_SHADOW,
  }),
  cherry: make({
    base: 'light', bg: '#FBEFE6', surface: '#FFF8F1', surface2: '#F6DDD0', text: '#3A1014',
    textMuted: '#7A4A4C', accent: '#B3122E', onAccent: '#FFFFFF',
    success: '#2E7D4F', danger: '#B3261E', shadow: LIGHT_SHADOW,
  }),
  cream: make({
    base: 'light', bg: '#FAF3E7', surface: '#FFFBF3', surface2: '#F1E6D2', text: '#3B2F26',
    textMuted: '#7A6A5A', accent: '#B84E28', onAccent: '#FFFFFF',
    success: '#2E7D4F', danger: '#B3261E', shadow: LIGHT_SHADOW,
  }),
  night: make({
    base: 'dark', bg: '#1E1519', surface: '#2A1D23', surface2: '#37262E', text: '#F6E6EB',
    textMuted: '#B99AA5', accent: '#FF7FA8', onAccent: '#2A0A16',
    success: '#7FD6A0', danger: '#FF8A80', shadow: DARK_SHADOW,
  }),
  lavender: make({
    base: 'light', bg: '#F3EEFA', surface: '#FBF8FF', surface2: '#E6DCF5', text: '#2E2440',
    textMuted: '#6B5E82', accent: '#7A4FC4', onAccent: '#FFFFFF',
    success: '#2E7D4F', danger: '#B3261E', shadow: LIGHT_SHADOW,
  }),
}
