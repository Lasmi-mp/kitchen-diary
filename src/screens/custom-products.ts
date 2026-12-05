import { useMemo } from 'react'
import { readSetting, useSetting, writeSetting } from '../data/library'
import type { CustomProduct } from '../data/nutrition'

// The user's own products (architecture §17.1), kept in the synced setting `customProducts`.

/** One shared empty list: useSetting needs a stable fallback, or it would re-render forever. */
const NONE: readonly unknown[] = []

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** The stored list with anything unreadable left out (it may come from another device). */
export function cleanProducts(raw: readonly unknown[]): CustomProduct[] {
  const out: CustomProduct[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const p = item as Record<string, unknown>
    if (typeof p.id !== 'string' || !p.id || typeof p.name !== 'string' || !p.name.trim() || !finite(p.kcal)) continue
    const product: CustomProduct = { id: p.id, name: p.name, kcal: p.kcal }
    if (finite(p.protein)) product.protein = p.protein
    if (finite(p.fat)) product.fat = p.fat
    if (finite(p.carbs)) product.carbs = p.carbs
    if (finite(p.gPerMl) && p.gPerMl > 0) product.gPerMl = p.gPerMl
    if (finite(p.gPerPiece) && p.gPerPiece > 0) product.gPerPiece = p.gPerPiece
    out.push(product)
  }
  return out
}

/** The user's own products; re-renders when they change. */
export function useCustomProducts(): CustomProduct[] {
  const raw = useSetting<readonly unknown[]>('customProducts', NONE)
  return useMemo(() => cleanProducts(Array.isArray(raw) ? raw : []), [raw])
}

function stored(): readonly unknown[] {
  const raw = readSetting<readonly unknown[]>('customProducts', NONE)
  return Array.isArray(raw) ? raw : []
}

const idOf = (item: unknown) => (typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : undefined)

/** Adds the product, or replaces the one with its id. Other stored entries are kept as they are. */
export function saveCustomProduct(product: CustomProduct): Promise<boolean> {
  const list = stored()
  const at = list.findIndex((item) => idOf(item) === product.id)
  const next = at < 0 ? [...list, product] : list.map((item, index) => (index === at ? product : item))
  return writeSetting('customProducts', next)
}

export function removeCustomProduct(id: string): Promise<boolean> {
  return writeSetting(
    'customProducts',
    stored().filter((item) => idOf(item) !== id),
  )
}
