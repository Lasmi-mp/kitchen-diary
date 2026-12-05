import { t } from '../i18n'
import type { StringKey } from '../i18n/strings'
import type { Category } from './model'

// The starting set of categories (architecture §4.3): created once, on the very first start of an
// empty diary, in the language chosen at that moment. After that they are the person's own
// categories like any other: renamed, deleted, never re-created and never translated.

export const DEFAULT_CATEGORIES: readonly { id: string; key: StringKey; emoji: string }[] = [
  { id: 'default-baking', key: 'categories.default.baking', emoji: '🥐' },
  { id: 'default-soups', key: 'categories.default.soups', emoji: '🍲' },
  { id: 'default-porridge', key: 'categories.default.porridge', emoji: '🥣' },
  { id: 'default-meat', key: 'categories.default.meat', emoji: '🍖' },
  { id: 'default-fish', key: 'categories.default.fish', emoji: '🐟' },
  { id: 'default-salads', key: 'categories.default.salads', emoji: '🥗' },
  { id: 'default-desserts', key: 'categories.default.desserts', emoji: '🍰' },
  { id: 'default-drinks', key: 'categories.default.drinks', emoji: '🥤' },
]

export function defaultCategories(): Category[] {
  return DEFAULT_CATEGORIES.map(({ id, key, emoji }) => ({ id, name: t(key), emoji }))
}
