import { THEMES, THEME_IDS, type Tokens } from '../theme/themes'
import { contrastRatio } from '../theme/contrast'

// Text colour on background pairs used by the categories, editor chips, nutrition and product
// styles (categories.css, editor.css, nutrition.css, products.css, suggest-input.css). WCAG AA:
// 4.5:1 for normal text.
type Key = keyof Pick<Tokens, 'surface' | 'surface2' | 'text' | 'textMuted' | 'accent' | 'onAccent' | 'danger'>
const PAIRS: readonly [text: Key, background: Key, where: string][] = [
  ['text', 'surface2', 'chips, emoji buttons, own-product form, nutrition add button'],
  ['text', 'surface', 'nutrition values, chips, category names, partial mark'],
  ['textMuted', 'surface', 'counts, hints, macros'],
  ['textMuted', 'surface2', 'product form labels'],
  ['onAccent', 'accent', 'pressed chips, highlighted suggestion, submit buttons'],
  ['danger', 'surface', 'delete buttons, errors'],
  ['danger', 'surface2', 'errors inside the product form'],
  ['accent', 'surface2', 'add buttons, tag chips, nutrition add button, arrows'],
  ['accent', 'surface', 'partly calculated mark, links'],
]

test.each(THEME_IDS)('AA contrast of the screens’ text in the %s theme', (id) => {
  const theme = THEMES[id]
  for (const [text, background, where] of PAIRS) {
    const ratio = contrastRatio(theme[text], theme[background])
    expect({ where, ratio: ratio >= 4.5 }).toEqual({ where, ratio: true })
  }
})
