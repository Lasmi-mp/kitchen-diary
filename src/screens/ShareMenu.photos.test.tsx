import { act, fireEvent, render, screen } from '@testing-library/react'
import { setLang } from '../i18n'
import { findRecipe, setLibrary } from '../data/library'
import { CATEGORIES, borshch } from '../data/kdiary/test-kit'
import { ShareMenu } from './ShareMenu'

// Photos beside a text or a link: the share sheet gets the recipe's pictures as files.
const photoFiles = vi.hoisted(() => ({ list: [] as File[] }))

vi.mock('../data/backup', async (original) => ({
  ...(await original<typeof import('../data/backup')>()),
  recipePhotoFiles: async () => photoFiles.list,
}))

function setNavigator(name: 'share' | 'canShare' | 'clipboard', value: unknown) {
  Object.defineProperty(navigator, name, { value, configurable: true })
}

const photo = (n: number) => new File([new Uint8Array([n])], `borshch-${n}.jpg`, { type: 'image/jpeg' })

async function openMenu() {
  render(<ShareMenu recipe={findRecipe('r-borshch')!} />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
  })
}

beforeEach(() => {
  localStorage.clear()
  act(() => setLang('en'))
  setLibrary([borshch()], CATEGORIES)
  photoFiles.list = [photo(1), photo(2)]
  setNavigator('clipboard', { writeText: vi.fn(async () => {}) })
})

afterEach(() => {
  setNavigator('share', undefined)
  setNavigator('canShare', undefined)
  setNavigator('clipboard', undefined)
  setLibrary([], [])
})

test('where files can be shared, the photos go with the text, and the text is copied as well', async () => {
  const share = vi.fn(async (_data: ShareData) => {})
  setNavigator('share', share)
  setNavigator('canShare', () => true)
  await openMenu()
  expect(await screen.findByRole('checkbox', { name: 'Send the photos along with a text or a link: 2' })).toBeChecked()

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as text' }))
  })
  expect(share).toHaveBeenCalledTimes(1)
  const sent = share.mock.calls[0][0]
  expect(sent.files).toHaveLength(2)
  expect(sent.text).toContain('Борщ')
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(sent.text)
  expect(screen.getByRole('status')).toHaveTextContent('The text and the photos (2) were handed over. The text is also copied')
})

test('the link goes as the text of the message, with the photos beside it', async () => {
  const share = vi.fn(async (_data: ShareData) => {})
  setNavigator('share', share)
  setNavigator('canShare', () => true)
  await openMenu()
  await screen.findByRole('checkbox', { name: /Send the photos along/ })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as a link' }))
  })
  const sent = share.mock.calls[0][0]
  expect(sent.files).toHaveLength(2)
  expect(sent.text).toMatch(/#\/s\/v1\./)
  expect(sent.url).toBeUndefined()
  expect(screen.getByRole('status')).toHaveTextContent('The link and the photos (2) were handed over.')
})

test('with the box unticked the text goes alone, as before', async () => {
  const share = vi.fn(async (_data: ShareData) => {})
  setNavigator('share', share)
  setNavigator('canShare', () => true)
  await openMenu()
  fireEvent.click(await screen.findByRole('checkbox', { name: /Send the photos along/ }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as text' }))
  })
  expect(share.mock.calls[0][0].files).toBeUndefined()
  expect(screen.getByRole('status')).toHaveTextContent('The text was handed over.')
})

test('a share sheet that refuses the photos still gets the text alone', async () => {
  const share = vi.fn(async (data: ShareData) => {
    if (data.files) throw new DOMException('no files', 'NotAllowedError')
  })
  setNavigator('share', share)
  setNavigator('canShare', () => true)
  await openMenu()
  await screen.findByRole('checkbox', { name: /Send the photos along/ })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send as text' }))
  })
  expect(share).toHaveBeenCalledTimes(2)
  expect(share.mock.calls[1][0].files).toBeUndefined()
  expect(screen.getByRole('status')).toHaveTextContent('The text was handed over.')
})

test('no box where the browser cannot share files, or the recipe has no photos', async () => {
  setNavigator('share', vi.fn(async () => {}))
  setNavigator('canShare', (data: ShareData) => !data.files)
  await openMenu()
  await act(async () => {})
  expect(screen.queryByRole('checkbox', { name: /Send the photos along/ })).not.toBeInTheDocument()

  photoFiles.list = []
  setNavigator('canShare', () => true)
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
  })
  expect(screen.queryByRole('checkbox', { name: /Send the photos along/ })).not.toBeInTheDocument()
})
