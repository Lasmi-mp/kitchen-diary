import { DOC_LIMITS } from '../domain/doc'

// Attribute clean-up shared by the image node and its React view (kept apart to avoid an
// import cycle between the two). Same rules as sanitizeDoc's image().

export function cleanCaption(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/[\u0000-\u001F\u007F]/g, ' ').slice(0, DOC_LIMITS.maxCaptionLength)
  return text === '' ? undefined : text
}

export function cleanWidth(value: unknown): 'half' | undefined {
  // 'full' is the default look, so it is not stored: the document stays minimal.
  return value === 'half' ? 'half' : undefined
}
