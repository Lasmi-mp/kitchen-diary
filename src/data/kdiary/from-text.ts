import { strToU8 } from 'fflate'
import type { DocNode, Unit } from '../model'
import { KdiaryError } from './format'
import { decodeRecipeLink } from './link'
import { readSharedRecipeJson, type ParsedFile } from './read'

// A recipe pasted as text (architecture §8.4): the reverse of "Share as text" (text.ts). The text
// is read loosely, because people also paste recipes typed by hand or copied from a chat: the
// first line is the name, "Ingredients:" and "Method:" open the two parts, and text without those
// headings becomes the method as it is. Whatever comes out goes through the same schema and
// sanitising as a shared recipe file, and is only a preview until "Save to my diary".
//
// Words (headings, units, "serves 4") are injected by the caller in every language of the app,
// so this module has no i18n dependency and reads a text shared in either language.

export interface TextVocabulary {
  /** "ingredients", "інгредієнти": lower case, without the colon. */
  ingredients: readonly string[]
  /** "method", "як готувати". */
  method: readonly string[]
  /** Lower-case unit words to units: "g", "г", "ст. л.", "tbsp". */
  units: Readonly<Record<string, Unit>>
  /** "to taste", "за смаком". */
  taste: readonly string[]
  /** The number of servings in "serves 4" / "порцій: 4", or null. */
  servings: (text: string) => number | null
  /** Minutes in "45 min" / "1 год 35 хв", or null. */
  minutes: (text: string) => number | null
}

/** Longest text taken at all: far more than any recipe, far less than would freeze a phone. */
export const MAX_PASTED_TEXT = 200_000

const LINK = /#\/s\/(v[0-9]{1,4}\.[A-Za-z0-9_-]+)/
const BULLET = /^\s*(?:[•·●▪◦*]|[-–—](?=\s))\s*/
const ORDERED = /^\s*(\d{1,3})[.)]\s+/
const TASK = /^\s*([☐☑✅✔])\s*/
const RULE = /^\s*(?:—{3,}|-{3,}|_{3,}|\*{3,})\s*$/
const DASH = /\s+[—–-]\s+/g

const key = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ')
const headingOf = (line: string): string => key(line.replace(/[:：]\s*$/, ''))

interface PastedIngredient {
  name: string
  amount: number | null
  unit: Unit
  group?: string
}

function parseQuantity(text: string, vocabulary: TextVocabulary): { amount: number | null; unit: Unit } | null {
  const value = key(text)
  if (vocabulary.taste.includes(value)) return { amount: null, unit: 'taste' }
  const match = /^(\d+(?:[.,]\d+)?)\s*(.+)$/.exec(value)
  if (!match) return null
  const amount = Number(match[1].replace(',', '.'))
  const word = match[2].trim()
  const unit = vocabulary.units[word] ?? vocabulary.units[word.replace(/\.$/, '')] ?? vocabulary.units[`${word}.`]
  if (!unit || !Number.isFinite(amount) || amount <= 0) return null
  return { amount, unit }
}

function parseIngredient(line: string, vocabulary: TextVocabulary): Omit<PastedIngredient, 'group'> {
  // "Flour — 500 g": the amount is after the last dash that is followed by something readable.
  const dashes = [...line.matchAll(DASH)]
  for (let i = dashes.length - 1; i >= 0; i--) {
    const at = dashes[i].index
    const quantity = parseQuantity(line.slice(at + dashes[i][0].length), vocabulary)
    const name = line.slice(0, at).trim()
    if (quantity && name) return { name, ...quantity }
  }
  // An amount we cannot read stays in the name, so nothing the person wrote is lost.
  return { name: line.trim(), amount: null, unit: 'g' }
}

const paragraph = (text: string): DocNode => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })

/** The method lines as a document: paragraphs, with bullet, numbered and tick lists kept as lists. */
function methodDoc(lines: readonly string[]): DocNode {
  const blocks: DocNode[] = []
  // The list being filled, if the previous line was an item of one.
  const open: { list: DocNode | null } = { list: null }
  const item = (type: 'bulletList' | 'orderedList' | 'taskList', text: string, attrs?: { start?: number; checked?: boolean }) => {
    if (!open.list || open.list.type !== type) {
      open.list = { type, content: [], ...(type === 'orderedList' && attrs?.start ? { attrs: { start: attrs.start } } : {}) }
      blocks.push(open.list)
    }
    open.list.content!.push(
      type === 'taskList'
        ? { type: 'taskItem', attrs: { checked: attrs?.checked === true }, content: [paragraph(text)] }
        : { type: 'listItem', content: [paragraph(text)] },
    )
  }
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) {
      open.list = null
      continue
    }
    if (RULE.test(line)) {
      open.list = null
      blocks.push({ type: 'horizontalRule' })
      continue
    }
    const task = TASK.exec(line)
    const ordered = ORDERED.exec(line)
    const bullet = BULLET.exec(line)
    const items = open.list?.content
    if (task) item('taskList', line.slice(task[0].length).trim(), { checked: task[1] !== '☐' })
    else if (ordered) item('orderedList', line.slice(ordered[0].length).trim(), { start: Number(ordered[1]) })
    else if (bullet && bullet[0].trim()) item('bulletList', line.slice(bullet[0].length).trim())
    else if (items && items.length > 0 && /^\s{2,}\S/.test(line)) {
      // A line hung under a list item belongs to that item.
      items[items.length - 1].content?.push(paragraph(line.trim()))
    } else {
      open.list = null
      blocks.push(paragraph(line.trim()))
    }
  }
  return { type: 'doc', content: blocks }
}

/**
 * The recipe a pasted text holds: a recipe link found in it, or the text itself read as a recipe.
 * Throws KdiaryError('corrupt') when there is nothing to read, RecipeLinkError for a bad link.
 */
export function parseRecipeText(text: string, vocabulary: TextVocabulary): { parsed: ParsedFile; from: 'link' | 'text' } {
  if (text.length > MAX_PASTED_TEXT) throw new KdiaryError('too-big', 'the pasted text is too long')
  const link = LINK.exec(text)
  if (link) return { parsed: decodeRecipeLink(link[1]), from: 'link' }

  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let at = lines.findIndex((line) => line.trim())
  if (at < 0) throw new KdiaryError('corrupt', 'no text')
  const title = lines[at].trim().replace(/^#+\s*/, '')
  at++

  const isIngredients = (line: string) => vocabulary.ingredients.includes(headingOf(line))
  const isMethod = (line: string) => vocabulary.method.includes(headingOf(line))

  // The line right under the name: "Soups · serves 4 · 45 min".
  let servings: number | null = null
  let minutes: number | null = null
  const categoryNames: string[] = []
  const metaLine = lines[at]?.trim() ?? ''
  if (metaLine && !isIngredients(metaLine) && !isMethod(metaLine)) {
    const parts = metaLine.split(/\s+·\s+/)
    const read = parts.map((part) => ({ part, servings: vocabulary.servings(part), minutes: vocabulary.minutes(part) }))
    const next = lines.slice(at + 1).find((line) => line.trim())
    const known = read.some((item) => item.servings !== null || item.minutes !== null)
    // Without a number in it, the line is a list of categories only when the ingredients follow.
    if (known || (metaLine.length <= 120 && next !== undefined && isIngredients(next))) {
      for (const item of read) {
        if (item.servings !== null) servings = item.servings
        else if (item.minutes !== null) minutes = item.minutes
        else categoryNames.push(...item.part.split(/,\s*/).map((name) => name.trim()).filter(Boolean))
      }
      at++
    }
  }

  const ingredients: PastedIngredient[] = []
  const method: string[] = []
  let part: 'before' | 'ingredients' | 'method' = 'before'
  let group = ''
  for (const line of lines.slice(at)) {
    if (part !== 'method' && isIngredients(line)) {
      part = 'ingredients'
      continue
    }
    if (isMethod(line)) {
      part = 'method'
      continue
    }
    if (part !== 'ingredients') {
      method.push(line)
      continue
    }
    if (!line.trim()) continue
    const bullet = BULLET.exec(line) ?? ORDERED.exec(line)
    const body = bullet ? line.slice(bullet[0].length).trim() : line.trim()
    if (!bullet && /[:：]$/.test(body)) {
      group = body.replace(/[:：]$/, '').trim()
      continue
    }
    if (body) ingredients.push({ ...parseIngredient(body, vocabulary), ...(group ? { group } : {}) })
  }

  const file = {
    id: 'pasted',
    title,
    categoryNames,
    ingredients,
    content: methodDoc(method),
    servings,
    minutes,
  }
  const read = readSharedRecipeJson(strToU8(JSON.stringify(file)))
  return {
    from: 'text',
    parsed: {
      kind: 'recipe',
      version: 1,
      exportedAt: '',
      app: { name: '', version: '' },
      recipes: [read.recipe],
      categories: [],
      settings: null,
      images: [],
      shared: read.shared,
      skipped: [],
    },
  }
}
