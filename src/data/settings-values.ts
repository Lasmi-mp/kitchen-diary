// Small key-value settings (architecture §4.3), in the `meta` store:
//   `settings`        — { values, updated, dirty }: ONE record, synced as a whole (fridge, own
//                       products, …); the sync adapter (src/sync/idb-local.ts) reads it as is;
//   `device.<name>`   — one key per value that belongs to this device only (backup reminders);
//                       never synced.
// The library keeps them mirrored in memory so reads are synchronous.

export const SETTINGS_KEY = 'settings'
/** Prefix of the meta keys of device-only values: `device.lastBackupAt`, … */
export const DEVICE_PREFIX = 'device.'
/** Marker written by the very first creation of the database (see db.ts): defaults are due. */
export const FIRST_RUN_KEY = 'firstRun'

/** Settings that stay on this device and are never synced. */
export const DEVICE_SETTINGS: ReadonlySet<string> = new Set(['lastBackupAt', 'recipeChangesSinceBackup'])

export interface Fridge {
  /** What is at home right now. */
  have: string[]
  /** What is always at home (salt, oil): counted as present without asking. */
  alwaysHave: string[]
  updated: number
}

export interface SettingsRecord {
  values: Record<string, unknown>
  updated: number
  dirty: boolean
}


const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** A stored value of a known key in its proper shape; undefined when it cannot be read (the
    caller's fallback is used then). Unknown keys pass through untouched. */
export function normalizeSettingValue(key: string, value: unknown): unknown {
  if (value === undefined) return undefined
  switch (key) {
    case 'fridge':
      if (!isObject(value)) return undefined
      return {
        have: strings(value.have),
        alwaysHave: strings(value.alwaysHave),
        updated: isCount(value.updated) ? value.updated : 0,
      } satisfies Fridge
    case 'customProducts':
      return Array.isArray(value) ? value.filter(isObject) : undefined
    case 'lastBackupAt':
    case 'recipeChangesSinceBackup':
      return isCount(value) ? value : undefined
    default:
      return value
  }
}

function values(raw: unknown): Record<string, unknown> {
  if (!isObject(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    const clean = normalizeSettingValue(key, value)
    if (clean !== undefined) out[key] = clean
  }
  return out
}

export function normalizeSettingsRecord(raw: unknown): SettingsRecord {
  if (!isObject(raw)) return { values: {}, updated: 0, dirty: false }
  return {
    values: values(raw.values),
    updated: isCount(raw.updated) ? raw.updated : 0,
    dirty: raw.dirty === true,
  }
}

/** Device-only values as read: unreadable ones are left out. */
export function normalizeDeviceValues(raw: Record<string, unknown>): Record<string, unknown> {
  return values(raw)
}
