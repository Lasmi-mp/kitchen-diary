import type { Category, Recipe } from '../model'
import { referencedImageIds } from '../recipe-images'
import { KdiaryError, rewriteDocImageIds } from './format'
import type { ParsedFile, ParsedImage } from './read'

// What to write after a file was read (architecture §8.2, §8.4). Pure planning: the caller
// shows the summary, then puts `put`, `categories` and `images` into storage as they are
// (reading each image's bytes with `readBytes()` one at a time).

export type RestoreStrategy = 'skip' | 'replace-newer' | 'copies'

export interface RestorePlan {
  /** Recipes to write, all `dirty: true`. */
  put: Recipe[]
  /** The whole categories list after the merge: existing first, in their order, then new ones. */
  categories: Category[]
  /** Pictures referenced by the recipes in `put`, re-keyed where needed. */
  images: ParsedImage[]
  summary: { added: number; replaced: number; skipped: number; copied: number }
}

export interface RecipeImportPlan {
  recipe: Recipe
  images: ParsedImage[]
  matchedCategoryIds: string[]
  /** Names from the file with no category of that name here; the UI may offer to create them. */
  unknownCategoryNames: string[]
}

export interface ExistingDiary {
  recipes: readonly Recipe[]
  categories: readonly Category[]
  /** Pictures already stored here (id and owner), so an incoming id cannot overwrite one. */
  images?: readonly { id: string; recipeId: string }[]
}

const fold = (name: string) => name.trim().toLocaleLowerCase()

/** The recipe with its picture references renamed by `map` (list, cover and document alike). */
function renameImages(recipe: Recipe, map: ReadonlyMap<string, string>): Recipe {
  if (map.size === 0) return recipe
  return {
    ...recipe,
    imageIds: recipe.imageIds.map((id) => map.get(id) ?? id),
    coverImageId: recipe.coverImageId ? (map.get(recipe.coverImageId) ?? recipe.coverImageId) : null,
    content: rewriteDocImageIds(recipe.content, map),
  }
}

/** A new recipe id and a fresh id for every picture it refers to, with copies of the pictures. */
function rekey(
  recipe: Recipe,
  files: ReadonlyMap<string, ParsedImage>,
  newId: () => string,
): { recipe: Recipe; images: ParsedImage[] } {
  const id = newId()
  const map = new Map<string, string>()
  // Also references with no file: the old id could happen to name a picture of this diary.
  for (const ref of referencedImageIds(recipe)) map.set(ref, newId())
  const images: ParsedImage[] = []
  for (const [from, to] of map) {
    const image = files.get(from)
    if (image) images.push({ ...image, id: to, recipeId: id })
  }
  return { recipe: { ...renameImages(recipe, map), id }, images }
}

/** Restoring a backup into a diary that may already hold some of its recipes. */
export function planBackupRestore(
  parsed: ParsedFile,
  existing: ExistingDiary,
  strategy: RestoreStrategy,
  options: { newId: () => string; now: number },
): RestorePlan {
  if (parsed.kind !== 'backup') throw new KdiaryError('bad-manifest', 'not a backup')
  const { newId, now } = options

  // Categories: same id is the same category; otherwise the same name (any case) is.
  const categories: Category[] = existing.categories.map((category) => ({ ...category }))
  const byId = new Set(categories.map((category) => category.id))
  const byName = new Map<string, string>()
  for (const category of categories) if (!byName.has(fold(category.name))) byName.set(fold(category.name), category.id)
  const categoryMap = new Map<string, string>()
  for (const category of parsed.categories) {
    if (byId.has(category.id)) {
      categoryMap.set(category.id, category.id)
      continue
    }
    const sameName = byName.get(fold(category.name))
    if (sameName && fold(category.name)) {
      categoryMap.set(category.id, sameName)
      continue
    }
    categories.push({ ...category })
    byId.add(category.id)
    if (fold(category.name)) byName.set(fold(category.name), category.id)
    categoryMap.set(category.id, category.id)
  }
  // An id the file never described stays only if this diary knows it.
  const mapCategories = (ids: readonly string[]) => [
    ...new Set(ids.map((id) => categoryMap.get(id) ?? (byId.has(id) ? id : null)).filter((id): id is string => id !== null)),
  ]

  // A clock that ran ahead on the exporting device must not make a restored recipe win every
  // future "last write wins" comparison. Only the local clock counts: `exportedAt` comes from
  // the file, and a far-future value there would let the file's dates through.
  const ceiling = now

  const local = new Map(existing.recipes.map((recipe) => [recipe.id, recipe]))
  const localImages = new Map((existing.images ?? []).map((image) => [image.id, image.recipeId]))
  const files = new Map(parsed.images.map((image) => [image.id, image]))
  const summary = { added: 0, replaced: 0, skipped: 0, copied: 0 }
  const asIs: Recipe[] = []
  const copies: Recipe[] = []
  const images: ParsedImage[] = []

  for (const fromFile of parsed.recipes) {
    const recipe: Recipe = {
      ...fromFile,
      categoryIds: mapCategories(fromFile.categoryIds),
      created: Math.min(fromFile.created, ceiling),
      updated: Math.min(fromFile.updated, ceiling),
      purged: false,
      dirty: true,
    }
    const mine = local.get(recipe.id)
    if (!mine || mine.purged) {
      // Not here, or only a purged tombstone: the person asked for it back. The restored copy
      // must outrank the tombstone, or the next sync would delete it again.
      asIs.push(mine ? { ...recipe, updated: Math.max(recipe.updated, mine.updated + 1) } : recipe)
      summary.added++
    } else if (strategy === 'skip') {
      summary.skipped++
    } else if (strategy === 'replace-newer') {
      if (recipe.updated > mine.updated) {
        asIs.push(recipe)
        summary.replaced++
      } else {
        summary.skipped++
      }
    } else {
      const copy = rekey(recipe, files, newId)
      copies.push(copy.recipe)
      images.push(...copy.images)
      summary.copied++
    }
  }

  // Recipes kept under their own ids keep their pictures' ids too, but only where that cannot
  // touch a picture of a recipe this plan leaves alone. A picture belongs to its owner in the
  // file when that recipe is written here, otherwise to the first written recipe showing it; it
  // keeps its id only when the id is free here or already that same recipe's picture. Anything
  // else gets a fresh id, so the plan never writes a picture of a local recipe it does not write.
  const putIds = new Set(asIs.map((recipe) => recipe.id))
  const decided = new Map<string, string>()
  const put: Recipe[] = []
  for (const recipe of asIs) {
    const map = new Map<string, string>()
    for (const ref of referencedImageIds(recipe)) {
      const image = files.get(ref)
      if (image) {
        let id = decided.get(ref)
        if (id === undefined) {
          const owner = putIds.has(image.recipeId) ? image.recipeId : recipe.id
          const here = localImages.get(ref)
          id = here === undefined || here === owner ? ref : newId()
          decided.set(ref, id)
          images.push({ ...image, id, recipeId: owner })
        }
        if (id !== ref) map.set(ref, id)
      } else if (localImages.get(ref) !== recipe.id) {
        // A document node without a picture (the viewer shows a placeholder): a fresh id, so it
        // cannot start showing some other picture of this diary.
        map.set(ref, newId())
      }
    }
    put.push(renameImages(recipe, map))
  }
  put.push(...copies)
  return { put, categories, images, summary }
}

/** Saving someone else's recipe (§8.4): always new ids, nothing of the sender's diary kept. */
export function planRecipeImport(
  parsed: ParsedFile,
  existing: { categories: readonly Category[] },
  options: { newId: () => string; now: number },
): RecipeImportPlan {
  const original = parsed.recipes[0]
  if (parsed.kind !== 'recipe' || !original) throw new KdiaryError('bad-manifest', 'not a shared recipe')
  const names = parsed.shared?.categoryNames ?? []
  const authorName = parsed.shared?.authorName ?? null

  const matchedCategoryIds: string[] = []
  const unknownCategoryNames: string[] = []
  for (const name of names) {
    const match = existing.categories.find((category) => fold(category.name) === fold(name))
    if (match) {
      if (!matchedCategoryIds.includes(match.id)) matchedCategoryIds.push(match.id)
    } else if (!unknownCategoryNames.some((known) => fold(known) === fold(name))) {
      unknownCategoryNames.push(name)
    }
  }

  const { recipe, images } = rekey(original, new Map(parsed.images.map((image) => [image.id, image])), options.newId)
  return {
    recipe: {
      ...recipe,
      categoryIds: matchedCategoryIds,
      favorite: false,
      difficulty: null,
      taste: null,
      source: authorName ? { kind: 'imported', authorName, importedAt: options.now } : { kind: 'imported', importedAt: options.now },
      created: options.now,
      updated: options.now,
      deleted: false,
      purged: false,
      dirty: true,
    },
    images,
    matchedCategoryIds,
    unknownCategoryNames,
  }
}

