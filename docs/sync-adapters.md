# Sync adapters: contract notes

For whoever writes the real Google Drive storage (`RemoteStorage`, `src/sync/storage.ts`) and the
IndexedDB adapter (`LocalStore`, `src/sync/local.ts`). The engine (`src/sync/engine.ts`) is tested
against the in-memory versions (`memory-storage.ts`, `memory-local.ts`); an adapter is correct
when it behaves exactly like them. The interface files hold the per-method contracts; this file
lists what is easy to get wrong.

## Drive storage (`RemoteStorage`)

### Files and properties

- Everything lives in the hidden `appDataFolder`. Names: `r-{recipeId}.json`, `i-{imageId}.webp`,
  `categories.json`, `settings.json` (see `parseName` / `recipeFileName` / `imageFileName`).
- `RemoteProps` are stored as Drive `appProperties`. These are **strings**, at most **124 bytes
  per key + value**. Write numbers as decimal strings, booleans as `"true"`/`"false"`, leave
  `undefined` keys out. When reading, parse them back; if a required one (`kind`, `id`, `updated`)
  is missing or invalid, return `props: null` for that entry (the engine then ignores the file
  instead of guessing).
- Write content and properties in **one** multipart request (`files.create` / `files.update`
  with `uploadType=multipart`), so they never disagree.

### No conditional writes

- Drive has no compare-and-swap for file content. `write` is unconditional; two devices can
  overwrite each other. Do **not** try to emulate CAS with ETags or read-before-write: the engine
  detects overwrites afterwards from the `history` list inside every recipe body (and `prev` in
  the properties). Just write what you are given.

### Names are not unique in Drive

- Drive allows several files with the same name. Keep a deterministic name → file mapping:
  when a listing shows duplicates for one name, use the one with the highest `updated` property
  (ties: highest `modifiedTime`, then fileId), and delete the others when convenient. `write`
  updates the mapped file if one exists, otherwise creates it.

### Listing (`listChanges`)

- Always pass `spaces=appDataFolder` and loop over **all pages** (`nextPageToken`) before
  returning. Return each name at most once.
- `cursor === null` (or an unknown/expired cursor) → full listing with `reset: true`. Take the
  start page token (`changes.getStartPageToken`) **before** listing the files, and return it as
  the cursor, so nothing written during the listing is missed (it will just come again).
- Incremental: `changes.list` with the saved token. Removed files arrive **without a name** (only
  a fileId, `removed: true`). Persist a **fileId → name** map (e.g. in localStorage, per account)
  to turn them into `{ name, props: null, removed: true }`. If the map cannot resolve a removal,
  or anything else makes removals unreliable (token rejected, folder recreated, map lost), return
  a full listing with `reset: true` instead. The engine relies on this to notice a wiped Drive
  (architecture §19.4).
- Return `newStartPageToken` (from the last page) as `cursor`.

### What the Drive adapter adds on top (`src/sync/drive-storage.ts`)

- A full listing is forced once a day even with a valid cursor, in case the folder was emptied
  in a way the change feed did not report.
- A same-name twin is deleted only when nobody has written to it for 10 minutes.
- Every request re-checks that the signed-in person is still the one the call was started for;
  if not, nothing is sent and `AuthRequiredError` is thrown. The engine drops a token only when
  the person is still the same.
- The fileId → name map is read again from localStorage at the start of every `listChanges`.

### Errors

Map every failure to the typed errors in `storage.ts`:

| Situation | Throw / return |
|---|---|
| HTTP 401, or `auth.getToken()` returned null | `AuthRequiredError` |
| HTTP 429, or 403 with reason `rateLimitExceeded` / `userRateLimitExceeded` | `RateLimitError(retryAfterMs)` from the `Retry-After` header (seconds → ms), null if absent |
| `fetch` rejected (network down, DNS, CORS failure), `navigator.onLine === false` | `OfflineError` |
| 403 quota (`storageQuotaExceeded`), permission errors, 5xx, malformed responses | `StorageError` |
| 404 on `read` | return `null` |
| 404 on `remove` | resolve normally (removing a missing file is not an error) |

- Give every request its own `AbortController` timeout (e.g. 30 s) and turn the abort into
  `OfflineError` (or `StorageError`). The engine also has a 60 s deadline per call, but a hung
  `fetch` should not keep a socket open behind its back.
- The engine retries rate limits itself (with backoff, capped at 60 s); the adapter must not
  retry internally beyond one transparent retry of a dropped connection.

### Other assumptions

- **Read-your-writes**: after `write` resolves, `read` and the next `listChanges` see the new
  version. Drive behaves like this for a single user; if a test ever shows otherwise, report it.
- **One account per storage instance**: create a new `RemoteStorage` (and drop the fileId map)
  when the signed-in person changes. The engine checks the account before every write and aborts
  the run if it changed, but the adapter must never send one person's token for another's map.
- Get the token from `auth.getToken()` for every request; never cache it beyond the call.

## IndexedDB adapter (`LocalStore`)

- `putRecipes(writes)`: in **one** `readwrite` transaction over the recipe store and the
  bookkeeping store: first check every `ifUpdated` (current `updated`, or "absent" for `null`),
  abort and resolve `false` if any differs, otherwise write every record **and** its `base` and
  `history`. All or nothing.
- `markClean(marks)`: compare-and-set in **one** transaction: clear `dirty` only where the
  current `updated` equals the mark's; for recipes also set `base = mark.updated` and
  `history = mark.history` (even when `dirty` stays).
- Never `await` anything that is not an IndexedDB request inside a transaction (no `fetch`,
  no `blob.arrayBuffer()`, no timers): the transaction auto-commits and the next request throws.
  Convert **Blob ↔ `Uint8Array` outside** the transaction (`LocalImage.bytes`).
- `base` and `history` are engine bookkeeping. Keep them beside the record (a separate object
  store keyed by recipe id, or fields the app's code never writes). **App edits must never
  change them**, and must not drop them when re-saving a recipe.
- Every app edit (including move to trash, restore, purge into a tombstone, favourite, rating)
  sets `dirty: true` and `updated = max(Date.now(), previous updated + 1)`, so versions only grow
  even with a wrong clock. Records imported from a backup file are written dirty.
- Purging a recipe locally (after 30 days in the trash) writes the tombstone
  `{ id, title, updated, deleted: true, purged: true }` as a dirty record. It may delete the
  recipe's photos, but only photos no other non-purged recipe refers to (a conflict copy can
  share a photo id).
- `clearAll()`: one transaction over **every** store: recipes, bookkeeping, images, drafts,
  categories, settings and the sync state (reset to `{ ownerId: null, cursor: null,
  lastSyncedAt: null }`).
- Default categories and settings created on first start: `updated: 0, dirty: false`, so the
  person's real ones from the cloud always win.
- `countDrafts()` counts every saved editor draft (the account-switch warning includes them).
- The app calls the scheduler's `notifyLocalChange()` after **its own** writes. The adapter must
  not call it for writes made by the engine (that would make every sync trigger another one).
- All methods return copies; the engine may mutate what it receives.
