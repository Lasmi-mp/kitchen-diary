import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { setLang } from '../i18n'
import { allRecipes, findRecipe, readSetting, saveRecipe, setLibrary, trashedRecipes, writeSetting } from '../data/library'
import { exportBackup, exportRecipe, readKdiary } from '../data/kdiary'
import { CATEGORIES, NOW, borshch, recipe } from '../data/kdiary/test-kit'
import { peekPendingImport, setPendingImport } from '../data/backup'
import { BackupPanel } from './BackupPanel'

// importRecords can be made to fail, to see that a failed write changes nothing.
const failImport = vi.hoisted(() => ({ on: false }))
vi.mock('../data/library', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/library')>()
  return {
    ...actual,
    importRecords: (...args: Parameters<typeof actual.importRecords>) =>
      failImport.on ? Promise.reject(new Error('Kitchen Diary: storage is unavailable')) : actual.importRecords(...args),
  }
})

/** What the download link was given, read back as bytes. */
let downloaded: Blob[] = []

function readBlob(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.readAsArrayBuffer(blob)
  })
}

function setShare(share?: (data: ShareData) => Promise<void>, canShare = true) {
  Object.defineProperty(navigator, 'share', { value: share && vi.fn(share), configurable: true })
  Object.defineProperty(navigator, 'canShare', { value: share && (() => canShare), configurable: true })
}

const fileInput = () => document.querySelector('input[type="file"]') as HTMLInputElement
const pick = (bytes: Uint8Array | string, name = 'copy.kdiary') =>
  act(async () => {
    fireEvent.change(fileInput(), { target: { files: [new File([bytes as BlobPart], name)] } })
  })

beforeEach(async () => {
  localStorage.clear()
  act(() => setLang('en'))
  setLibrary([recipe({ id: 'r1', title: 'Mine 1', updated: NOW - 1_000 }), recipe({ id: 'r2', title: 'Mine 2', updated: NOW - 9_000 })], CATEGORIES)
  await act(async () => {
    await writeSetting('lastBackupAt', undefined)
    await writeSetting('recipeChangesSinceBackup', undefined)
    await writeSetting('customProducts', undefined)
    await writeSetting('fridge', undefined)
  })
  downloaded = []
  URL.createObjectURL = vi.fn((blob: Blob) => {
    downloaded.push(blob)
    return `blob:test/${downloaded.length}`
  })
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  setShare(undefined)
  window.location.hash = '#/settings'
})

afterEach(() => {
  failImport.on = false
  setShare(undefined)
  setPendingImport(null)
  setLibrary([], [])
})

test('no copy yet: the reminder shows; saving downloads a readable copy and marks it done', async () => {
  render(<BackupPanel />)
  expect(screen.getByRole('group', { name: 'Backup copy' })).toBeInTheDocument()
  expect(screen.getByText('No copy has been saved yet.')).toBeInTheDocument()
  expect(screen.getByText(/Your recipes are only on this device/)).toBeInTheDocument()

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save a copy of the diary' }))
  })
  expect(await screen.findByText(/The copy was saved to your downloads: kitchen-diary-.*\.kdiary/)).toBeInTheDocument()
  expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1)
  expect(downloaded).toHaveLength(1)
  expect((downloaded[0] as File).type).toBe('application/zip')
  const parsed = readKdiary(await readBlob(downloaded[0]))
  expect(parsed.recipes.map((item) => item.id).sort()).toEqual(['r1', 'r2'])
  expect(typeof readSetting('lastBackupAt', null)).toBe('number')
  expect(screen.queryByText(/Your recipes are only on this device/)).not.toBeInTheDocument()
  expect(screen.getByText(/Changes since the last copy: 0/)).toBeInTheDocument()
})

test('a closed share sheet marks nothing; a refused one offers fresh buttons', async () => {
  setShare(async () => {
    throw new DOMException('closed', 'AbortError')
  })
  render(<BackupPanel />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save a copy of the diary' }))
  })
  expect(await screen.findByText('Sharing was cancelled, so the copy was not saved.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(readSetting('lastBackupAt', null)).toBeNull()

  setShare(async () => {
    throw new DOMException('no tap', 'NotAllowedError')
  })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save a copy of the diary' }))
  })
  // The status region is already there with the earlier message: wait for the new one.
  await vi.waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The copy is ready. Choose how to save it.'))
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Share the file' })).toHaveFocus())
  expect(readSetting('lastBackupAt', null)).toBeNull()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Download the file' }))
  })
  expect(await screen.findByText(/saved to your downloads/)).toBeInTheDocument()
  expect(typeof readSetting('lastBackupAt', null)).toBe('number')
})

test('restore: a preview with each choice’s numbers first, then exactly the chosen plan', async () => {
  const file = exportBackup({
    recipes: [
      recipe({ id: 'r1', title: 'File 1', updated: NOW - 5_000 }),
      recipe({ id: 'r2', title: 'File 2', updated: NOW - 2_000 }),
      recipe({ id: 'r3', title: 'File 3' }),
      recipe({ id: 'r4', title: 'File 4', deleted: true }),
    ],
    categories: CATEGORIES,
    settings: { theme: 'mono' },
    images: [],
    now: NOW,
    appVersion: '1.2.3',
  })
  render(<BackupPanel />)
  await pick(file)
  const preview = await screen.findByRole('region', { name: 'What is in the file' })
  // The focus moves in an effect after the preview is drawn.
  await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'What is in the file' })).toHaveFocus())
  expect(within(preview).getByText(/A backup copy of a diary/)).toBeInTheDocument()
  expect(within(preview).getByText(/by Kitchen Diary 1\.2\.3/)).toBeInTheDocument()
  expect(within(preview).getByText('Recipes: 4 (in the trash: 1)')).toBeInTheDocument()
  expect(within(preview).getByText('Photos: 0')).toBeInTheDocument()
  expect(within(preview).getByText('Categories: 2')).toBeInTheDocument()
  // Nothing written yet.
  expect(findRecipe('r3')).toBeUndefined()

  const skip = within(preview).getByRole('radio', { name: /Skip the ones already here/ })
  expect(skip).toBeChecked()
  expect(skip.closest('label')).toHaveTextContent('new 2 · replaced 0 · copies 0 · skipped 2')
  const newer = within(preview).getByRole('radio', { name: /Replace them where/ })
  expect(newer.closest('label')).toHaveTextContent('new 2 · replaced 1 · copies 0 · skipped 1')
  const copies = within(preview).getByRole('radio', { name: /Add them as copies/ })
  expect(copies.closest('label')).toHaveTextContent('new 2 · replaced 0 · copies 2 · skipped 0')

  fireEvent.click(newer)
  await act(async () => {
    fireEvent.click(within(preview).getByRole('button', { name: 'Restore' }))
  })
  await vi.waitFor(() => expect(screen.getByRole('heading', { name: 'Restored' })).toHaveFocus())
  expect(screen.getByText('Recipes written: 3')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.getByRole('button', { name: 'Restore from a file' })).toHaveFocus()
  expect(findRecipe('r1')!.title).toBe('Mine 1')
  expect(findRecipe('r2')!.title).toBe('File 2')
  expect(findRecipe('r3')!.title).toBe('File 3')
  expect(trashedRecipes().map((item) => item.id)).toEqual(['r4'])
  expect(allRecipes()).toHaveLength(3)
})

test('cancel in the preview writes nothing', async () => {
  const file = exportBackup({ recipes: [recipe({ id: 'r9' })], categories: [], settings: {}, images: [], now: NOW, appVersion: '1' })
  render(<BackupPanel />)
  await pick(file)
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('region', { name: 'What is in the file' })).not.toBeInTheDocument()
  expect(findRecipe('r9')).toBeUndefined()
  expect(screen.getByRole('button', { name: 'Restore from a file' })).toHaveFocus()
})

test('a garbage file shows a sentence and writes nothing', async () => {
  const before = allRecipes()
  render(<BackupPanel />)
  await pick('just some text', 'notes.kdiary')
  expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was restored. This is not a Kitchen Diary file.')
  expect(allRecipes()).toBe(before)
  expect(screen.queryByRole('region', { name: 'What is in the file' })).not.toBeInTheDocument()
})

test('a shared-recipe file goes to the import screen', async () => {
  const file = exportRecipe({ recipe: borshch(), categoryNames: [], images: [], now: NOW, appVersion: '1' })
  render(<BackupPanel />)
  await pick(file)
  await vi.waitFor(() => expect(window.location.hash).toBe('#/import'))
  expect(peekPendingImport()?.kind).toBe('recipe')
  expect(findRecipe('r-borshch')).toBeUndefined()
})

test('in Ukrainian', async () => {
  act(() => setLang('uk'))
  render(<BackupPanel />)
  expect(screen.getByRole('button', { name: 'Зберегти копію зошита' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Відновити з файла' })).toBeInTheDocument()
  expect(screen.getByText('Копію ще не зберігали.')).toBeInTheDocument()
})

const smallBackup = () =>
  exportBackup({
    recipes: [recipe({ id: 'r3', title: 'File 3' }), recipe({ id: 'r5', title: 'File 5' })],
    categories: [],
    settings: {},
    images: [],
    now: NOW,
    appVersion: '1',
  })

test('a diary that changed after the preview gets a new preview, not a write', async () => {
  render(<BackupPanel />)
  await pick(smallBackup())
  const preview = await screen.findByRole('region', { name: 'What is in the file' })
  expect(within(preview).getByRole('radio', { name: /Skip the ones/ }).closest('label')).toHaveTextContent('new 2 · replaced 0 · copies 0 · skipped 0')
  // Meanwhile r3 is written here (sync, another tab…).
  act(() => {
    saveRecipe({ id: 'r3', title: 'Local 3' })
  })
  await act(async () => {
    fireEvent.click(within(preview).getByRole('button', { name: 'Restore' }))
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('The diary changed since the file was read')
  expect(screen.getByRole('radio', { name: /Skip the ones/ }).closest('label')).toHaveTextContent('new 1 · replaced 0 · copies 0 · skipped 1')
  expect(findRecipe('r5')).toBeUndefined()
  expect(findRecipe('r3')!.title).toBe('Local 3')
  // The numbers now match what is shown: the second press writes.
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
  })
  expect(await screen.findByText('Recipes written: 1')).toBeInTheDocument()
  expect(findRecipe('r5')!.title).toBe('File 5')
  expect(findRecipe('r3')!.title).toBe('Local 3')
})

test('a write that fails stores nothing and says so', async () => {
  render(<BackupPanel />)
  await pick(smallBackup())
  await screen.findByRole('region', { name: 'What is in the file' })
  failImport.on = true
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }))
  })
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Nothing was restored. The diary cannot be written on this device right now; nothing was changed.',
  )
  expect(findRecipe('r3')).toBeUndefined()
  expect(findRecipe('r5')).toBeUndefined()
  expect(screen.getByRole('button', { name: 'Restore from a file' })).toHaveFocus()
})

test('the ready buttons hand the file over once, however fast they are tapped', async () => {
  let finish = () => {}
  const share = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
  setShare(async () => {
    throw new DOMException('no tap', 'NotAllowedError')
  })
  render(<BackupPanel />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save a copy of the diary' }))
  })
  const again = await screen.findByRole('button', { name: 'Share the file' })
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  await act(async () => {
    fireEvent.click(again)
    fireEvent.click(again)
  })
  expect(share).toHaveBeenCalledTimes(1)
  await act(async () => finish())
  expect(await screen.findByText(/The copy was handed over/)).toBeInTheDocument()
})

test('settings: the preview says what will be added; cancel writes nothing, restore adds it', async () => {
  await act(async () => {
    await writeSetting('customProducts', [{ id: 'p1', name: 'Mine', kcal: 100 }])
    await writeSetting('fridge', { have: ['Milk'], alwaysHave: ['salt'], updated: 5 })
  })
  const file = exportBackup({
    recipes: [],
    categories: [],
    settings: {
      customProducts: [{ id: 'p1', name: 'Theirs', kcal: 1 }, { id: 'p2', name: 'New', kcal: 50 }],
      fridge: { have: ['milk', 'Eggs', 'Cheese'], alwaysHave: ['Salt'], updated: 1 },
    },
    images: [],
    now: NOW,
    appVersion: '1',
  })
  render(<BackupPanel />)
  await pick(file)
  const preview = await screen.findByRole('region', { name: 'What is in the file' })
  expect(within(preview).getByText('Own products: +1')).toBeInTheDocument()
  expect(within(preview).getByText('In the fridge: +2')).toBeInTheDocument()
  expect(within(preview).queryByText(/Always at home/)).not.toBeInTheDocument()
  expect(within(preview).getByText(/added to yours, never replacing them/)).toBeInTheDocument()

  fireEvent.click(within(preview).getByRole('button', { name: 'Cancel' }))
  expect(readSetting('customProducts', null)).toEqual([{ id: 'p1', name: 'Mine', kcal: 100 }])
  expect(readSetting('fridge', null)).toEqual({ have: ['Milk'], alwaysHave: ['salt'], updated: 5 })

  await pick(file)
  const restoreButton = await screen.findByRole('button', { name: 'Restore' })
  await act(async () => {
    fireEvent.click(restoreButton)
  })
  expect(await screen.findByRole('heading', { name: 'Restored' })).toBeInTheDocument()
  expect(screen.getByText('Own products: +1')).toBeInTheDocument()
  expect(readSetting('customProducts', null)).toEqual([
    { id: 'p1', name: 'Mine', kcal: 100 },
    { id: 'p2', name: 'New', kcal: 50 },
  ])
  expect(readSetting<{ have: string[] }>('fridge', { have: [] }).have).toEqual(['Milk', 'Eggs', 'Cheese'])
})

test('settings in Ukrainian', async () => {
  act(() => setLang('uk'))
  const file = exportBackup({
    recipes: [],
    categories: [],
    settings: { customProducts: [{ id: 'p2', name: 'New', kcal: 50 }], fridge: { have: ['Eggs'], alwaysHave: [], updated: 1 } },
    images: [],
    now: NOW,
    appVersion: '1',
  })
  render(<BackupPanel />)
  await pick(file)
  expect(await screen.findByText('Власних продуктів: +1')).toBeInTheDocument()
  expect(screen.getByText('У холодильнику: +1')).toBeInTheDocument()
})
