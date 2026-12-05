import type { DocNode, Ingredient, Recipe, Unit } from '../model'

// "Share as text" (architecture §8.3, way 3): the recipe as plain text for a messenger or the
// clipboard, for people without the app. Words and number formats are injected by the caller,
// so this module has no i18n dependency.

export interface RecipeTextLabels {
  /** "Ingredients" */
  ingredients: string
  /** "Method" */
  method: string
  /** "4 servings" */
  servings: (count: number) => string
  /** "45 min" */
  minutes: (count: number) => string
}

export interface RecipeTextOptions {
  categoryNames: readonly string[]
  labels: RecipeTextLabels
  /** "200 g", "1½ cups", "to taste"; an empty string means the name says it all. */
  formatAmount: (amount: number | null, unit: Unit) => string
}

const BULLET = '•'
const TASK_OPEN = '☐'
const TASK_DONE = '☑'
const RULE = '———'

function inline(nodes: readonly DocNode[] | undefined): string {
  let out = ''
  for (const node of nodes ?? []) {
    if (node.type === 'hardBreak') {
      out += '\n'
    } else if (typeof node.text === 'string') {
      const link = node.marks?.find((mark) => mark.type === 'link')
      const href = typeof link?.attrs?.href === 'string' ? link.attrs.href : null
      // A link becomes "text (address)" so it survives in plain text; a bare address stays bare.
      out += href && href !== node.text ? `${node.text} (${href})` : node.text
    } else {
      out += inline(node.content)
    }
  }
  return out
}

/** Lines of a block. Nested blocks of a list item hang under the item's text, past its marker. */
function blockLines(node: DocNode, depth: number): string[] {
  const pad = '  '.repeat(depth)
  switch (node.type) {
    case 'paragraph':
      return inline(node.content).split('\n').map((line) => pad + line)
    case 'heading':
      // A heading stands on its own line, with air around it.
      return ['', pad + inline(node.content), '']
    case 'horizontalRule':
      return [pad + RULE]
    case 'image': {
      const caption = typeof node.attrs?.caption === 'string' ? node.attrs.caption.trim() : ''
      return caption ? [`${pad}[${caption}]`] : []
    }
    case 'blockquote':
      return (node.content ?? []).flatMap((child) => blockLines(child, 0)).map((line) => `${pad}> ${line}`)
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const start = typeof node.attrs?.start === 'number' ? node.attrs.start : 1
      return (node.content ?? []).flatMap((item, i) => {
        const marker =
          node.type === 'bulletList'
            ? BULLET
            : node.type === 'orderedList'
              ? `${start + i}.`
              : item.attrs?.checked === true
                ? TASK_DONE
                : TASK_OPEN
        const [first = '', ...rest] = (item.content ?? []).flatMap((child) => blockLines(child, 0))
        const hang = ' '.repeat(marker.length + 1)
        return [`${pad}${marker} ${first}`, ...rest.map((line) => (line ? `${pad}${hang}${line}` : line))]
      })
    }
    default:
      return (node.content ?? []).flatMap((child) => blockLines(child, depth))
  }
}

function ingredientLine(item: Ingredient, formatAmount: RecipeTextOptions['formatAmount']): string {
  const amount = formatAmount(item.amount, item.unit).trim()
  return amount ? `${BULLET} ${item.name.trim()} — ${amount}` : `${BULLET} ${item.name.trim()}`
}

/** The recipe as plain text: title, meta line, ingredients (by group), method. */
export function recipeToText(recipe: Recipe, options: RecipeTextOptions): string {
  const { labels, formatAmount } = options
  const lines: string[] = [recipe.title.trim()]

  const meta: string[] = []
  const categories = options.categoryNames.map((name) => name.trim()).filter(Boolean)
  if (categories.length > 0) meta.push(categories.join(', '))
  if (recipe.servings) meta.push(labels.servings(recipe.servings))
  if (recipe.minutes) meta.push(labels.minutes(recipe.minutes))
  if (meta.length > 0) lines.push(meta.join(' · '))

  const items = recipe.ingredients.filter((item) => item.name.trim())
  if (items.length > 0) {
    lines.push('', `${labels.ingredients}:`)
    // Ungrouped first, then each group in the order it first appears.
    const groups = new Map<string, Ingredient[]>()
    for (const item of items) {
      const group = item.group?.trim() ?? ''
      groups.set(group, [...(groups.get(group) ?? []), item])
    }
    const ungrouped = groups.get('') ?? []
    groups.delete('')
    for (const item of ungrouped) lines.push(ingredientLine(item, formatAmount))
    for (const [group, list] of groups) {
      lines.push('', `${group}:`)
      for (const item of list) lines.push(ingredientLine(item, formatAmount))
    }
  }

  const method = (recipe.content.content ?? []).flatMap((block) => blockLines(block, 0))
  if (method.some((line) => line.trim())) lines.push('', `${labels.method}:`, ...method)

  return lines
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
