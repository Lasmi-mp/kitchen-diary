import { IMAGE_ID_PATTERN } from '../domain/doc'
import type { Recipe, RichDoc } from './model'

// Which pictures a recipe (or a draft) refers to. A picture lives in the `images` store and is
// referred to by id: from an image node of the document (`attrs.imageId`) or as the cover.

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Ids of the image nodes of a document, in order, without repeats. */
export function imageIdsInDoc(doc: RichDoc | null | undefined): string[] {
  const out = new Set<string>()
  const visit = (node: unknown): void => {
    if (!isObject(node)) return
    if (node.type === 'image' && isObject(node.attrs)) {
      const id = node.attrs.imageId
      if (typeof id === 'string' && IMAGE_ID_PATTERN.test(id)) out.add(id)
    }
    if (Array.isArray(node.content)) node.content.forEach(visit)
  }
  visit(doc)
  return [...out]
}

/** What a recipe's `imageIds` must be: the pictures in its text plus its cover. */
export function recipeImageIds(content: RichDoc, coverImageId: string | null): string[] {
  const ids = imageIdsInDoc(content)
  if (coverImageId && !ids.includes(coverImageId)) ids.push(coverImageId)
  return ids
}

/** Every picture a stored recipe refers to (whatever its `imageIds` claim, the text counts too). */
export function referencedImageIds(recipe: Recipe): string[] {
  const ids = new Set([...recipe.imageIds, ...imageIdsInDoc(recipe.content)])
  if (recipe.coverImageId) ids.add(recipe.coverImageId)
  return [...ids]
}

/** Every picture id anything inside `value` refers to: image nodes anywhere, `coverImageId` and
    `imageIds` fields anywhere. Used on drafts, whose shape belongs to the editor. */
export function imageRefsIn(value: unknown, out: Set<string> = new Set(), depth = 0): Set<string> {
  if (depth > 200 || !isObject(value)) return out
  if (Array.isArray(value)) {
    value.forEach((item) => imageRefsIn(item, out, depth + 1))
    return out
  }
  if (value.type === 'image' && isObject(value.attrs) && typeof value.attrs.imageId === 'string') out.add(value.attrs.imageId)
  if (typeof value.coverImageId === 'string') out.add(value.coverImageId)
  if (Array.isArray(value.imageIds)) value.imageIds.forEach((id) => typeof id === 'string' && out.add(id))
  for (const child of Object.values(value)) imageRefsIn(child, out, depth + 1)
  return out
}
