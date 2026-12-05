import type { HighlightKey, TextColorKey } from '../domain/doc'

export type ThemeName = 'rose' | 'paper' | 'ink'
export type ThemeId = ThemeName

export const THEME_IDS: readonly ThemeId[] = ['rose', 'paper', 'ink']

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
  /** Filled stars and thumbs */
  rating: string
  /** Outline of stars and thumbs, filled or empty */
  ratingLine: string
  patternColor: string
  patternOpacity: number
  /** Rich text: colour of each text-colour key (see TEXT_COLORS in domain/doc) */
  rtColors: Record<TextColorKey, string>
  /** Rich text: extra text-decoration per text-colour key, so colourless themes still tell them apart */
  rtDecorations: Record<TextColorKey, string>
  /** Rich text: marker-pen background of each highlight key */
  rtHighlights: Record<HighlightKey, string>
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
  rating: string
  ratingLine: string
  shadow: string
  rtColors: Record<TextColorKey, string>
  rtDecorations: Record<TextColorKey, string>
  rtHighlights: Record<HighlightKey, string>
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

const NO_DECORATIONS: Record<TextColorKey, string> = { red: 'none', green: 'none', blue: 'none', brown: 'none' }
// In the monochrome themes the "colours" are shades plus a line style under the words.
const MONO_DECORATIONS: Record<TextColorKey, string> = {
  red: 'underline dotted',
  green: 'underline dashed',
  blue: 'underline double',
  brown: 'none',
}

const LIGHT_SHADOW = '0 2px 8px rgba(60, 30, 40, 0.12)'
const DARK_SHADOW = '0 2px 8px rgba(0, 0, 0, 0.4)'

// One design, three colourings: the approved rose notebook and two strict monochromes.
export const THEMES: Record<ThemeName, Tokens> = {
  rose: make({
    base: 'light', bg: '#FFE6EF', surface: '#FFFDF6', surface2: '#F9DCE7', text: '#2B2A33',
    textMuted: '#5E5763', accent: '#B02A5B', onAccent: '#FFFFFF',
    border: '#D3DEEA', patternColor: '#E0789F', patternOpacity: 1,
    success: '#2E7D4F', danger: '#B3261E', shadow: LIGHT_SHADOW,
    rating: '#F2B705', ratingLine: '#9A6B00',
    rtColors: { red: '#B3261E', green: '#2E6B3F', blue: '#1F4E9A', brown: '#7A4A12' },
    rtDecorations: NO_DECORATIONS,
    rtHighlights: { yellow: '#FFF0A8', pink: '#FBD3E2', green: '#D4EFD6', blue: '#D6E6FA' },
  }),
  paper: make({
    base: 'light', bg: '#F2F2F2', surface: '#FFFFFF', surface2: '#E4E4E4', text: '#111111',
    textMuted: '#4D4D4D', accent: '#111111', onAccent: '#FFFFFF',
    border: '#CFCFCF', patternColor: '#BEBEBE', patternOpacity: 1,
    success: '#2E7D4F', danger: '#B3261E', shadow: LIGHT_SHADOW,
    // The monochrome colourings stay colourless on purpose
    rating: '#111111', ratingLine: '#111111',
    rtColors: { red: '#111111', green: '#333333', blue: '#111111', brown: '#4D4D4D' },
    rtDecorations: MONO_DECORATIONS,
    rtHighlights: { yellow: '#F0F0F0', pink: '#E0E0E0', green: '#D0D0D0', blue: '#C4C4C4' },
  }),
  ink: make({
    base: 'dark', bg: '#000000', surface: '#141414', surface2: '#2B2B2B', text: '#F5F5F5',
    textMuted: '#B5B5B5', accent: '#FFFFFF', onAccent: '#000000',
    border: '#3A3A3A', patternColor: '#3F3F3F', patternOpacity: 1,
    success: '#7FD6A0', danger: '#FF8A80', shadow: DARK_SHADOW,
    rating: '#FFFFFF', ratingLine: '#FFFFFF',
    rtColors: { red: '#F5F5F5', green: '#D9D9D9', blue: '#F5F5F5', brown: '#C8C8C8' },
    rtDecorations: MONO_DECORATIONS,
    rtHighlights: { yellow: '#2A2A2A', pink: '#363636', green: '#414141', blue: '#4B4B4B' },
  }),
}
