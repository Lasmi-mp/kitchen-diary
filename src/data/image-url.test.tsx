import { act, render } from '@testing-library/react'
import { heldImageCount, refreshImageUrl, setImageGetter, useImageUrl } from './image-url'

let created: string[]
let revoked: string[]

beforeEach(() => {
  created = []
  revoked = []
  let n = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${++n}`
    created.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revoked.push(url)
  })
})

afterEach(() => setImageGetter(null))

function Show({ id }: { id: string | null }) {
  const url = useImageUrl(id)
  return <span data-testid={`img-${id}`}>{url ?? 'none'}</span>
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

test('null while loading, then the URL; one load and one URL for several users', async () => {
  const pending = deferred<Blob | null>()
  const getter = vi.fn(() => pending.promise)
  setImageGetter(getter)
  const { getAllByTestId } = render(
    <>
      <Show id="a" />
      <Show id="a" />
    </>,
  )
  expect(getAllByTestId('img-a').map((el) => el.textContent)).toEqual(['none', 'none'])
  await act(async () => pending.resolve(new Blob(['x'])))
  expect(getAllByTestId('img-a').map((el) => el.textContent)).toEqual(['blob:test/1', 'blob:test/1'])
  expect(getter).toHaveBeenCalledTimes(1)
  expect(created).toHaveLength(1)
})

test('the URL is revoked only when the last user goes away', async () => {
  setImageGetter(async () => new Blob(['x']))
  const { rerender, unmount } = render(
    <>
      <Show id="a" />
      <Show id="a" />
    </>,
  )
  await act(async () => {})
  rerender(<Show id="a" />)
  expect(revoked).toEqual([])
  expect(heldImageCount()).toBe(1)
  unmount()
  expect(revoked).toEqual(['blob:test/1'])
  expect(heldImageCount()).toBe(0)
})

test('switching ids releases the old picture', async () => {
  setImageGetter(async () => new Blob(['x']))
  const { rerender, getByTestId } = render(<Show id="a" />)
  await act(async () => {})
  rerender(<Show id="b" />)
  await act(async () => {})
  expect(getByTestId('img-b')).toHaveTextContent('blob:test/2')
  expect(revoked).toEqual(['blob:test/1'])
})

test('missing pictures, failing reads and a null id give null', async () => {
  setImageGetter(async (id) => {
    if (id === 'broken') throw new Error('read failed')
    return undefined
  })
  const { getByTestId } = render(
    <>
      <Show id="gone" />
      <Show id="broken" />
      <Show id={null} />
    </>,
  )
  await act(async () => {})
  expect(getByTestId('img-gone')).toHaveTextContent('none')
  expect(getByTestId('img-broken')).toHaveTextContent('none')
  expect(getByTestId('img-null')).toHaveTextContent('none')
  expect(created).toEqual([])
})

test('an answer that arrives after the picture was released creates no URL', async () => {
  const pending = deferred<Blob | null>()
  setImageGetter(() => pending.promise)
  const { unmount } = render(<Show id="a" />)
  unmount()
  await act(async () => pending.resolve(new Blob(['x'])))
  expect(created).toEqual([])
  expect(heldImageCount()).toBe(0)
})

test('refresh loads a picture again (arrived from sync) and revokes the old URL', async () => {
  let blob: Blob | null = null
  setImageGetter(async () => blob)
  const { getByTestId } = render(<Show id="a" />)
  await act(async () => {})
  expect(getByTestId('img-a')).toHaveTextContent('none')
  blob = new Blob(['x'])
  await act(async () => refreshImageUrl('a'))
  expect(getByTestId('img-a')).toHaveTextContent('blob:test/1')
  await act(async () => refreshImageUrl('a'))
  expect(getByTestId('img-a')).toHaveTextContent('blob:test/2')
  expect(revoked).toEqual(['blob:test/1'])
})
