import { act, fireEvent, render, screen } from '@testing-library/react'
import { strFromU8, unzipSync } from 'fflate'
import { setLang } from '../i18n'
import { findRecipe, setLibrary } from '../data/library'
import { MAX_LINK_LENGTH, decodeRecipeLink, readKdiary } from '../data/kdiary'
import { CATEGORIES, borshch, recipe } from '../data/kdiary/test-kit'
import { ShareMenu } from './ShareMenu'

let downloaded: Blob[] = []

function readBlob(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.readAsArrayBuffer(blob)
  })
}

function setNavigator(name: 'share' | 'canShare' | 'clipboard', value: unknown) {
  Object.defineProperty(navigator, name, { value, configurable: true })
}

/** A recipe whose text compresses badly and is far too long for a link. */
function long() {
  let x = 11
  let text = ''
  for (let i = 0; i < 9000; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff
    text += 'абвгдежзийклмнопрстуфхцчшщюя abcdefghijklmnopqrstuvwxyz'[x % 55]
  }
  return recipe({ id: 'r-long', title: 'Long', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] } })
}

const linkData = (url: string) => url.slice(url.indexOf('#/s/') + 4)

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Share' }))

beforeEach(() => {
  localStorage.clear()
  act(() => setLang('en'))
  setLibrary([borshch(), recipe({ id: 'other', title: 'Secret other recipe' }), long()], CATEGORIES)
  downloaded = []
  URL.createObjectURL = vi.fn((blob: Blob) => {
    downloaded.push(blob)
    return `blob:test/${downloaded.length}`
  })
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  setNavigator('share', undefined)
  setNavigator('canShare', undefined)
  setNavigator('clipboard', undefined)
})

afterEach(() => {
  setNavigator('share', undefined)
  setNavigator('canShare', undefined)
  setNavigator('clipboard', undefined)
  setLibrary([], [])
})

test('a dialog: focus moves in, Escape closes it and focus goes back; it says what a file holds', () => {
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  const button = screen.getByRole('button', { name: 'Share' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  open()
  const dialog = screen.getByRole('dialog', { name: 'Share the recipe' })
  expect(button).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByLabelText('Your name for the recipient (optional)')).toHaveFocus()
  expect(dialog).toHaveTextContent('No ratings, favourites or other recipes.')
  fireEvent.keyDown(screen.getByLabelText('Your name for the recipient (optional)'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(button).toHaveFocus()
  // The close button does the same.
  open()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(button).toHaveFocus()
})

test('as a file: downloaded where the share sheet cannot take it, with the name given, nothing personal', async () => {
  setNavigator('share', vi.fn())
  setNavigator('canShare', () => false)
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  fireEvent.change(screen.getByLabelText('Your name for the recipient (optional)'), { target: { value: 'Оля' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a file' }))
  })
  expect(await screen.findByText(/The file was saved to your downloads: .*\.kdiary/)).toBeInTheDocument()
  expect(navigator.share).not.toHaveBeenCalled()
  const bytes = await readBlob(downloaded[0])
  const parsed = readKdiary(bytes)
  expect(parsed.kind).toBe('recipe')
  expect(parsed.shared).toEqual({ categoryNames: ['Супи'], authorName: 'Оля' })
  const files = unzipSync(bytes)
  const json = JSON.parse(strFromU8(files['recipes/r-borshch.json']))
  for (const field of ['favorite', 'difficulty', 'taste', 'deleted', 'created', 'updated', 'source']) expect(json).not.toHaveProperty(field)
  expect(Object.values(files).map((file) => strFromU8(file)).join('')).not.toContain('Secret other recipe')
  // The name is remembered on this device for the next time.
  expect(localStorage.getItem('kd.shareAuthor')).toBe('Оля')
})

test('as a file through the share sheet; closing the sheet is not an error', async () => {
  const share = vi.fn(async () => {})
  setNavigator('share', share)
  setNavigator('canShare', (data: ShareData) => Boolean(data.files?.length))
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a file' }))
  })
  expect(await screen.findByText('The file was handed over.')).toBeInTheDocument()
  const [data] = share.mock.calls[0] as unknown as [ShareData]
  expect(data.files![0].name).toMatch(/\.kdiary$/)
  expect(data.files![0].type).toBe('application/zip')

  share.mockRejectedValueOnce(new DOMException('closed', 'AbortError'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a file' }))
  })
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByText('The file was handed over.')).not.toBeInTheDocument()
})

test('as text in English: copied to the clipboard, with a visible "copied"', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  setNavigator('clipboard', { writeText })
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as text' }))
  })
  expect(await screen.findByText('Copied: paste it into a message.')).toBeInTheDocument()
  const text = writeText.mock.calls[0][0] as string
  expect(text).toContain(borshch().title)
  expect(text).toContain('Ingredients')
  expect(text).toContain('serves 6')
  expect(text).toContain('2 h 30 min')
  expect(text).toContain('250 g')
  expect(text).toContain('to taste')
  expect(text).toContain('Method')
  expect(text).not.toContain('Secret other recipe')
})

test('as text in Ukrainian: through the share sheet', async () => {
  act(() => setLang('uk'))
  const share = vi.fn(async () => {})
  setNavigator('share', share)
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  fireEvent.click(screen.getByRole('button', { name: 'Поділитися' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати текстом' }))
  })
  expect(await screen.findByText('Текст передано.')).toBeInTheDocument()
  const [data] = share.mock.calls[0] as unknown as [ShareData]
  expect(data.title).toBe(borshch().title)
  for (const part of ['Інгредієнти', 'порцій: 6', '2 год 30 хв', '250 г', 'за смаком', 'Як готувати']) expect(data.text).toContain(part)
})

test('as text without share sheet or clipboard: a box with the text selected', async () => {
  setNavigator('clipboard', { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) })
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as text' }))
  })
  const box = (await screen.findByRole('textbox', { name: 'Recipe text' })) as HTMLTextAreaElement
  expect(box).toHaveAttribute('readonly')
  expect(box.value).toContain(borshch().title)
  expect(box).toHaveFocus()
})

test('a refused share sheet offers fresh buttons, focused; they hand the file over once however fast they are tapped', async () => {
  let finish = () => {}
  const share = vi.fn(async () => {
    throw new DOMException('no tap', 'NotAllowedError')
  })
  setNavigator('share', share)
  setNavigator('canShare', () => true)
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a file' }))
  })
  const again = await screen.findByRole('button', { name: 'Share the file' })
  expect(screen.getByRole('status')).toHaveTextContent('The file is ready. Choose how to send it.')
  await vi.waitFor(() => expect(again).toHaveFocus())
  expect(screen.getByRole('button', { name: 'Download the file' })).toBeInTheDocument()

  share.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)) as never)
  await act(async () => {
    fireEvent.click(again)
    fireEvent.click(again)
    fireEvent.click(screen.getByRole('button', { name: 'Download the file' }))
  })
  expect(share).toHaveBeenCalledTimes(2)
  expect(downloaded).toHaveLength(0)
  await act(async () => finish())
  expect(await screen.findByText('The file was handed over.')).toBeInTheDocument()
})

test('a share sheet that fails for another reason is explained', async () => {
  setNavigator('share', vi.fn(async () => Promise.reject(new DOMException('broken', 'DataError'))))
  setNavigator('canShare', () => true)
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a file' }))
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('The file could not be made. Something went wrong (DataError); nothing was changed.')
  expect(downloaded).toHaveLength(0)
})

test('as a link in English: copied and offered to the share sheet; it carries the recipe without photos, nothing personal', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  const share = vi.fn(async () => {})
  setNavigator('clipboard', { writeText })
  setNavigator('share', share)
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  const dialog = screen.getByRole('dialog', { name: 'Share the recipe' })
  expect(dialog).toHaveTextContent('As a link')
  expect(dialog).toHaveTextContent('Photos do not travel in a link; to send them, use the file.')
  fireEvent.change(screen.getByLabelText('Your name for the recipient (optional)'), { target: { value: 'Оля' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a link' }))
  })
  expect(await screen.findByText('The link was handed over.')).toBeInTheDocument()
  const url = writeText.mock.calls[0][0] as string
  expect(url.startsWith(`${window.location.origin}${window.location.pathname}#/s/v1.`)).toBe(true)
  expect(url.length).toBeLessThanOrEqual(MAX_LINK_LENGTH)
  const [data] = share.mock.calls[0] as unknown as [ShareData]
  expect(data).toEqual({ title: borshch().title, url })
  const parsed = decodeRecipeLink(linkData(url))
  expect(parsed.recipes[0].title).toBe(borshch().title)
  expect(parsed.recipes[0].coverImageId).toBeNull()
  expect(parsed.images).toEqual([])
  expect(parsed.shared).toEqual({ categoryNames: ['Супи'], authorName: 'Оля' })
  expect(localStorage.getItem('kd.shareAuthor')).toBe('Оля')
})

test('as a link in Ukrainian: copied where there is no share sheet; closing a sheet still leaves it copied', async () => {
  act(() => setLang('uk'))
  const writeText = vi.fn(async (_text: string) => {})
  setNavigator('clipboard', { writeText })
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  fireEvent.click(screen.getByRole('button', { name: 'Поділитися' }))
  const dialog = screen.getByRole('dialog', { name: 'Поділитися рецептом' })
  expect(dialog).toHaveTextContent('Посиланням')
  expect(dialog).toHaveTextContent('Фото в посиланні не передаються; щоб надіслати їх, скористайтеся файлом.')
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати посиланням' }))
  })
  expect(await screen.findByText('Посилання скопійовано: вставте в повідомлення.')).toBeInTheDocument()
  expect(writeText.mock.calls[0][0]).toContain('#/s/v1.')

  setNavigator('share', vi.fn(async () => Promise.reject(new DOMException('closed', 'AbortError'))))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати посиланням' }))
  })
  expect(await screen.findByText('Посилання скопійовано: вставте в повідомлення.')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('as a link without share sheet or clipboard: a box with the link selected', async () => {
  setNavigator('clipboard', { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) })
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  open()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a link' }))
  })
  const box = (await screen.findByRole('textbox', { name: 'Recipe link' })) as HTMLTextAreaElement
  expect(box).toHaveAttribute('readonly')
  expect(box.value).toContain('#/s/v1.')
  expect(box).toHaveFocus()
})

test('a recipe too long for a link makes none and points to the file, in both languages', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  const share = vi.fn(async () => {})
  setNavigator('clipboard', { writeText })
  setNavigator('share', share)
  render(<ShareMenu recipe={findRecipe('r-long')!} />)
  open()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a link' }))
  })
  expect(await screen.findByRole('alert')).toHaveTextContent(`This recipe is too long for a link`)
  expect(screen.getByRole('alert')).toHaveTextContent(`at most ${MAX_LINK_LENGTH} stay whole`)
  expect(screen.getByRole('alert')).toHaveTextContent('Send it as a file')
  expect(writeText).not.toHaveBeenCalled()
  expect(share).not.toHaveBeenCalled()

  act(() => setLang('uk'))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Надіслати посиланням' }))
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('Рецепт задовгий для посилання')
  expect(screen.getByRole('alert')).toHaveTextContent('Надішліть його файлом')
})
