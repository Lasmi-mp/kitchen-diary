import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { setLang } from '../i18n'
import {
  DRAFT_NEW,
  addRecipeImage,
  allRecipes,
  collectUnusedImages,
  findRecipe,
  readDraft,
  saveDraft,
  saveRecipe,
  setLibrary,
} from '../data/library'
import { makeThumbnail } from '../data/image-process'
import { blockSize, EditorScreen, landingSpots, moveBlock } from './EditorScreen'

vi.mock('../data/library', async (original) => ({
  ...(await original<typeof import('../data/library')>()),
  addRecipeImage: vi.fn(),
  collectUnusedImages: vi.fn(async () => 0),
}))

vi.mock('../data/image-process', async (original) => ({
  ...(await original<typeof import('../data/image-process')>()),
  makeThumbnail: vi.fn(async () => 'data:image/webp;base64,THUMB'),
}))

// The real editor (TipTap) has its own tests; this stand-in offers a picture through onAddImage
// and shows the document it got back.
vi.mock('../editor/RichTextEditor', async () => {
  const { docToPlainText } = await import('../domain/doc')
  type Doc = Parameters<typeof docToPlainText>[0]
  function RichTextEditor({ value, onChange, onAddImage }: { value: Doc; onChange(doc: Doc): void; onAddImage?: (file: Blob) => Promise<string | null> }) {
    return (
      <div>
        <p data-testid="method">{JSON.stringify(value)}</p>
        <button
          type="button"
          onClick={async () => {
            const id = await onAddImage?.(new Blob(['x'], { type: 'image/png' }))
            if (id) onChange({ type: 'doc', content: [{ type: 'image', attrs: { imageId: id } }] } as Doc)
          }}
        >
          Insert picture (test)
        </button>
      </div>
    )
  }
  return { RichTextEditor }
})

const add = vi.mocked(addRecipeImage)
const collect = vi.mocked(collectUnusedImages)
const photo = () => new File(['data'], 'photo.jpg', { type: 'image/jpeg' })
const coverInput = () => screen.getByLabelText('Choose a cover picture', { selector: 'input' })

async function chooseCover() {
  await act(async () => {
    fireEvent.change(coverInput(), { target: { files: [photo()] } })
  })
}

beforeEach(() => {
  localStorage.clear()
  location.hash = '#/new'
  act(() => setLang('en'))
  setLibrary([], [])
  add.mockReset()
  collect.mockClear()
  vi.mocked(makeThumbnail).mockClear()
})

describe('cover picture', () => {
  test('choose, replace and remove; saved with its thumbnail under the id the editor opened with', async () => {
    add.mockResolvedValueOnce({ id: 'pic1' }).mockResolvedValueOnce({ id: 'pic2' })
    render(<EditorScreen />)
    expect(screen.getByText('No cover picture yet')).toBeInTheDocument()
    await chooseCover()
    const recipeId = add.mock.calls[0][0]
    expect(recipeId).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(makeThumbnail).toHaveBeenCalledTimes(1)
    // No picture store in tests: the thumbnail stands in for the picture.
    expect(screen.getByRole('group', { name: 'Cover picture' }).querySelector('img')).toHaveAttribute('src', 'data:image/webp;base64,THUMB')

    fireEvent.click(screen.getByRole('button', { name: 'Replace the cover' }))
    await chooseCover()
    expect(add).toHaveBeenLastCalledWith(recipeId, expect.any(File))

    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Pie' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(findRecipe(recipeId)).toMatchObject({ title: 'Pie', coverImageId: 'pic2', coverThumb: 'data:image/webp;base64,THUMB' })
    expect(location.hash).toBe(`#/recipe/${recipeId}`)
  })

  test('removing the cover saves the recipe without it', () => {
    act(() => saveRecipe({ id: 'pie', title: 'Pie', coverImageId: 'old', coverThumb: 'data:image/webp;base64,OLD' }))
    render(<EditorScreen id="pie" />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove the cover' }))
    expect(screen.getByText('No cover picture yet')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(findRecipe('pie')).toMatchObject({ coverImageId: null, coverThumb: null })
  })

  test.each([
    ['limit', 'A recipe can hold up to 20 pictures.'],
    ['not-image', 'This file is not a picture.'],
    ['too-large', 'This picture is too large.'],
    ['failed', 'Could not add the picture.'],
  ] as const)('a refused cover (%s) is explained and changes nothing', async (error, text) => {
    add.mockResolvedValueOnce({ error })
    render(<EditorScreen />)
    await chooseCover()
    expect(screen.getByRole('alert')).toHaveTextContent(text)
    expect(screen.getByText('No cover picture yet')).toBeInTheDocument()
    expect(makeThumbnail).not.toHaveBeenCalled()
  })
})

describe('while a cover is being stored', () => {
  test('Save and Cancel wait; a result after leaving the editor is let go', async () => {
    let finishUpload: (value: { id: string }) => void = () => {}
    add.mockImplementationOnce(() => new Promise((resolve) => (finishUpload = resolve)))
    const view = render(<EditorScreen />)
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Pie' } })
    await act(async () => {
      fireEvent.change(coverInput(), { target: { files: [photo()] } })
    })
    const save = screen.getByRole('button', { name: 'Save' })
    const cancel = screen.getByRole('link', { name: 'Cancel' })
    expect(save).toBeDisabled()
    expect(cancel).toHaveAttribute('aria-disabled', 'true')
    fireEvent.submit(save.closest('form')!)
    fireEvent.click(cancel)
    expect(allRecipes()).toEqual([])
    expect(collect).not.toHaveBeenCalled()

    await act(async () => finishUpload({ id: 'late' }))
    expect(save).not.toBeDisabled()
    fireEvent.click(save)
    expect(allRecipes()[0]).toMatchObject({ title: 'Pie', coverImageId: 'late' })

    // Leaving while a picture is still being stored: the picture is let go, nothing breaks.
    view.unmount()
    add.mockImplementationOnce(() => new Promise((resolve) => (finishUpload = resolve)))
    render(<EditorScreen />)
    await act(async () => {
      fireEvent.change(coverInput(), { target: { files: [photo()] } })
    })
    const recipeId = add.mock.calls.at(-1)![0]
    cleanup()
    await act(async () => finishUpload({ id: 'orphan' }))
    expect(collect).toHaveBeenLastCalledWith(recipeId)
  })

  test('a refused cover keeps everything typed', async () => {
    add.mockResolvedValueOnce({ error: 'too-large' })
    render(<EditorScreen />)
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Pie' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Ingredient 1' }), { target: { value: 'flour' } })
    await chooseCover()
    expect(screen.getByRole('alert')).toHaveTextContent('This picture is too large.')
    expect(screen.getByLabelText('Recipe name')).toHaveValue('Pie')
    expect(screen.getByRole('combobox', { name: 'Ingredient 1' })).toHaveValue('flour')
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled()
  })
})

describe('pictures in the method', () => {
  test('a picture goes in through addRecipeImage; a refusal is explained', async () => {
    add.mockResolvedValueOnce({ id: 'inText' }).mockResolvedValueOnce({ error: 'limit' })
    render(<EditorScreen />)
    const insert = await screen.findByRole('button', { name: 'Insert picture (test)' })
    await act(async () => {
      fireEvent.click(insert)
    })
    expect(screen.getByTestId('method')).toHaveTextContent('inText')
    await act(async () => {
      fireEvent.click(insert)
    })
    expect(screen.getByRole('alert')).toHaveTextContent('A recipe can hold up to 20 pictures.')
  })
})

describe('the id of a new recipe', () => {
  test('is kept in the draft, comes back with it, and unused pictures go on cancel', async () => {
    await act(async () => {
      await saveDraft(DRAFT_NEW, { form: { title: 'Soup', rows: [], coverImageId: 'c1' }, baseUpdated: null, recipeId: 'draftedId' })
    })
    add.mockResolvedValue({ id: 'pic' })
    const view = render(<EditorScreen />)
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    // The id it opened with was given up: its pictures (none here) are let go.
    expect(collect).toHaveBeenCalledTimes(1)
    await chooseCover()
    expect(add).toHaveBeenCalledWith('draftedId', expect.any(File))
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(await readDraft(DRAFT_NEW)).toMatchObject({ content: { recipeId: 'draftedId', form: { coverImageId: 'pic' } } })

    await act(async () => {
      fireEvent.click(screen.getByRole('link', { name: 'Cancel' }))
    })
    await act(async () => {})
    expect(collect).toHaveBeenLastCalledWith('draftedId')
    expect(await readDraft(DRAFT_NEW)).toBeUndefined()
    expect(allRecipes()).toEqual([])
    view.unmount()
  })

  test('discarding an offered draft lets its pictures go but keeps what the form shows', async () => {
    act(() => saveRecipe({ id: 'pie', title: 'Pie', coverImageId: 'kept' }))
    await act(async () => {
      await saveDraft('pie', { form: { title: 'Pie!', rows: [], coverImageId: 'drafted' }, baseUpdated: 1, recipeId: 'pie' })
    })
    render(<EditorScreen id="pie" />)
    await act(async () => {})
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    })
    expect(collect).toHaveBeenCalledWith('pie', ['kept'])
  })
})

describe('ingredient names', () => {
  test('suggestions from the dictionary: arrows, Enter, Escape; free text stays allowed', () => {
    render(<EditorScreen />)
    const field = screen.getByRole('combobox', { name: 'Ingredient 1' })
    expect(field).toHaveAttribute('aria-expanded', 'false')
    fireEvent.change(field, { target: { value: 'eg' } })
    expect(field).toHaveAttribute('aria-expanded', 'true')
    const list = screen.getByRole('listbox', { name: 'Products from the dictionary' })
    const options = within(list).getAllByRole('option')
    expect(options[0]).toHaveTextContent('Egg')

    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(field).toHaveAttribute('aria-activedescendant', options[0].id)
    expect(options[0]).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(field).toHaveValue('Egg')
    expect(field).toHaveAttribute('aria-expanded', 'false')
    // Enter on a chosen suggestion did not save the form.
    expect(allRecipes()).toEqual([])

    fireEvent.change(field, { target: { value: 'egg y' } })
    expect(field).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(field).toHaveAttribute('aria-expanded', 'false')
    expect(field).toHaveValue('egg y')

    // A tap takes a suggestion; the name is written in the language of the interface.
    fireEvent.change(field, { target: { value: 'бор' } })
    const first = within(screen.getByRole('listbox')).getAllByRole('option')[0]
    expect(first.textContent).toMatch(/^[A-Z][a-z ]+$/)
    fireEvent.click(first)
    expect(field).toHaveValue(first.textContent)
  })

  test('an ingredient is chosen from the product list', () => {
    render(<EditorScreen />)
    const open = screen.getByRole('button', { name: 'Choose ingredient 1 from the list' })
    fireEvent.click(open)
    const dialog = screen.getByRole('dialog', { name: 'Choose a product' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Kind of product' }), { target: { value: 'legumes' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Lentils/ }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Ingredient 1' })).toHaveValue('Lentils')
    expect(open).toHaveFocus()

    // Closing without a choice leaves the name alone.
    fireEvent.click(open)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Ingredient 1' })).toHaveValue('Lentils')
  })

  test('an ingredient that is not in the product list cannot be saved by accident', async () => {
    render(<EditorScreen />)
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Soup' } })
    const field = screen.getByRole('combobox', { name: 'Ingredient 1' })

    // A spelling the list knows becomes the name the list has.
    fireEvent.change(field, { target: { value: 'Carrots' } })
    fireEvent.blur(field)
    expect(field).toHaveValue('Carrot')
    expect(screen.getByText('41 kcal per 100 g')).toBeInTheDocument()

    fireEvent.change(field, { target: { value: 'kartoshka' } })
    fireEvent.blur(field)
    expect(field).toHaveValue('kartoshka')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('“kartoshka” is not in the product list.')).toBeInTheDocument()

    fireEvent.submit(field.closest('form')!)
    expect(screen.getByRole('alert')).toHaveTextContent('Some ingredients are not from the product list.')
    expect(allRecipes()).toEqual([])
    expect(field).toHaveFocus()

    // The list opens searched for what was typed; choosing a product settles the row.
    fireEvent.click(screen.getByRole('button', { name: 'Choose from the list' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose a product' })
    expect(within(dialog).getByLabelText('Find a product')).toHaveValue('kartoshka')
    fireEvent.change(within(dialog).getByLabelText('Find a product'), { target: { value: 'potato' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Potato\s*77/ }))
    expect(field).toHaveValue('Potato')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('a product that really is missing is added as a separate step', async () => {
    render(<EditorScreen />)
    const field = screen.getByRole('combobox', { name: 'Ingredient 1' })
    fireEvent.change(field, { target: { value: 'Babusia mix' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add as my own product' }))
    const form = screen.getByRole('group', { name: 'Add a product' })
    expect(within(form).getByLabelText('Product name')).toHaveValue('Babusia mix')
    fireEvent.change(within(form).getByLabelText('kcal per 100 g'), { target: { value: '300' } })
    await act(async () => {
      fireEvent.click(within(form).getByRole('button', { name: 'Save product' }))
    })
    expect(screen.queryByRole('group', { name: 'Add a product' })).not.toBeInTheDocument()
    expect(field).toHaveValue('Babusia mix')
    expect(screen.getByText('300 kcal per 100 g')).toBeInTheDocument()
  })

  test('Ukrainian names in Ukrainian', () => {
    act(() => setLang('uk'))
    render(<EditorScreen />)
    const field = screen.getByRole('combobox', { name: 'Інгредієнт 1' })
    fireEvent.change(field, { target: { value: 'яй' } })
    expect(within(screen.getByRole('listbox', { name: 'Продукти зі словника' })).getAllByRole('option')[0]).toHaveTextContent('Яйце')
  })
})

describe('groups of ingredients', () => {
  /** The rows of the form in order: a group heading as "[Dough]", an ingredient by its name. */
  const rows = () =>
    [...document.querySelectorAll('.kd-row')].map((row) => {
      const value = (row.querySelector('.kd-row-name input') as HTMLInputElement).value
      return row.classList.contains('kd-row-group') ? `[${value}]` : value
    })
  const name = (n: number) => screen.getByRole('combobox', { name: `Ingredient ${n}` })
  const save = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })

  test('"+ Group" adds a heading; the rows under it belong to it', async () => {
    render(<EditorScreen />)
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Pie' } })
    fireEvent.change(name(1), { target: { value: 'Egg' } })

    fireEvent.click(screen.getByRole('button', { name: '+ Group' }))
    const heading = screen.getByRole('textbox', { name: 'Group 2' })
    // The cursor is in the new row, and a heading asks for no amount, unit or product.
    expect(heading).toHaveFocus()
    expect(screen.queryByLabelText('Amount 2')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Unit 2')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Choose ingredient 2 from the list' })).not.toBeInTheDocument()
    fireEvent.change(heading, { target: { value: 'Dough' } })

    fireEvent.click(screen.getByRole('button', { name: '+ Add ingredient' }))
    expect(name(3)).toHaveFocus()
    fireEvent.change(name(3), { target: { value: 'Flour' } })
    expect(rows()).toEqual(['Egg', '[Dough]', 'Flour'])
    expect(document.querySelectorAll('.kd-row-in-group')).toHaveLength(1)

    await save()
    expect(allRecipes()[0].ingredients.map((item) => [item.name, item.group])).toEqual([
      ['Egg', undefined],
      ['Flour', 'Dough'],
    ])
  })

  test('the button under a group adds to that very group, also when others follow', async () => {
    const ingredients = [
      { name: 'Salt', amount: 1, unit: 'tsp' as const },
      { name: 'Flour', amount: 500, unit: 'g' as const, group: 'Dough' },
      { name: 'Potato', amount: 600, unit: 'g' as const, group: 'Filling' },
    ]
    act(() => saveRecipe({ id: 'pie', title: 'Pie', ingredients }))
    render(<EditorScreen id="pie" />)
    // One button per group, none for the ingredient outside of them.
    expect(screen.getAllByRole('button', { name: /Add to/ })).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '+ Add to “Dough”' }))
    expect(rows()).toEqual(['Salt', '[Dough]', 'Flour', '', '[Filling]', 'Potato'])
    expect(name(4)).toHaveFocus()
    fireEvent.change(name(4), { target: { value: 'Egg' } })

    await save()
    expect(findRecipe('pie')?.ingredients.map((item) => [item.name, item.group])).toEqual([
      ['Salt', undefined],
      ['Flour', 'Dough'],
      ['Egg', 'Dough'],
      ['Potato', 'Filling'],
    ])
  })

  test('a group still empty has its button; a heading without a name has none', () => {
    render(<EditorScreen />)
    fireEvent.click(screen.getByRole('button', { name: '+ Group' }))
    expect(screen.queryByRole('button', { name: /Add to/ })).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'Group 2' }), { target: { value: 'Cream' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Add to “Cream”' }))
    expect(rows()).toEqual(['', '[Cream]', ''])
    expect(name(3)).toHaveFocus()
  })

  test('Enter leads on through the rows instead of saving the recipe', () => {
    render(<EditorScreen />)
    fireEvent.change(name(1), { target: { value: 'Flour' } })
    fireEvent.keyDown(name(1), { key: 'Escape' })
    fireEvent.keyDown(name(1), { key: 'Enter' })
    expect(screen.getByLabelText('Amount 1')).toHaveFocus()
    fireEvent.keyDown(screen.getByLabelText('Amount 1'), { key: 'Enter' })
    expect(name(2)).toHaveFocus()

    // Enter in a group's name starts its first ingredient right under it.
    fireEvent.click(screen.getByRole('button', { name: '+ Group' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Group 3' }), { key: 'Enter' })
    expect(name(4)).toHaveFocus()
    expect(allRecipes()).toEqual([])
    expect(location.hash).toBe('#/new')
  })

  test('a name typed with a colon becomes a group heading', () => {
    render(<EditorScreen />)
    fireEvent.change(name(1), { target: { value: 'Dough :' } })
    expect(rows()).toEqual(['[Dough]'])
    expect(screen.getByRole('textbox', { name: 'Group 1' })).toHaveFocus()
  })

  test('a recipe with groups opens with its headings and is saved back as it was', async () => {
    const ingredients = [
      { name: 'Flour', amount: 500, unit: 'g' as const, group: 'Dough' },
      { name: 'Salt', amount: 1, unit: 'tsp' as const, group: 'Dough' },
      { name: 'Potato', amount: 600, unit: 'g' as const, group: 'Filling' },
      { name: 'Egg', amount: 1, unit: 'pcs' as const },
    ]
    act(() => saveRecipe({ id: 'pie', title: 'Pie', ingredients }))
    render(<EditorScreen id="pie" />)
    // A heading without a name ends the last group: the egg belongs to none.
    expect(rows()).toEqual(['[Dough]', 'Flour', 'Salt', '[Filling]', 'Potato', '[]', 'Egg'])
    await save()
    expect(findRecipe('pie')?.ingredients).toEqual(ingredients)
  })

  const restored = async (draftRows: unknown[]) => {
    await act(async () => {
      await saveDraft(DRAFT_NEW, { form: { title: 'Pie', rows: draftRows }, baseUpdated: null, recipeId: 'draftedId' })
    })
    render(<EditorScreen />)
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    return rows()
  }

  test('a draft from before headings, with the group on every row, becomes headings', async () => {
    expect(
      await restored([
        { name: 'Flour', amount: '500', unit: 'g', group: 'Dough' },
        { name: 'Egg', amount: '1', unit: 'pcs' },
      ]),
    ).toEqual(['[Dough]', 'Flour', '[]', 'Egg'])
  })

  test('a draft with headings comes back as it was left, also one written with colons', async () => {
    expect(
      await restored([
        { name: 'Egg', amount: '1', unit: 'pcs' },
        { name: 'Dough', amount: '', unit: 'g', heading: true },
        { name: 'Flour', amount: '500', unit: 'g' },
        { name: 'Filling:', amount: '', unit: 'g' },
        { name: 'Potato', amount: '600', unit: 'g' },
      ]),
    ).toEqual(['Egg', '[Dough]', 'Flour', '[Filling]', 'Potato'])
  })
})

describe('moving ingredients and groups', () => {
  const rows = () =>
    [...document.querySelectorAll('.kd-row')].map((row) => {
      const value = (row.querySelector('.kd-row-name input') as HTMLInputElement).value
      return row.classList.contains('kd-row-group') ? `[${value}]` : value
    })
  const h = { heading: true as const }
  const i = {}

  test('an ingredient travels alone, a group with everything under it', () => {
    const list = [i, h, i, i, h, i]
    expect(blockSize(list, 0)).toBe(1)
    expect(blockSize(list, 1)).toBe(3)
    expect(blockSize(list, 2)).toBe(1)
    expect(blockSize(list, 4)).toBe(2)
  })

  test('an ingredient may land anywhere, a group only between groups', () => {
    const rest = [i, h, i, i, h, i]
    expect(landingSpots(rest, false)).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(landingSpots(rest, true)).toEqual([0, 1, 4, 6])
  })

  test('a block is put at a place among the other rows', () => {
    expect(moveBlock(['a', 'b', 'c', 'd'], 0, 1, 3)).toEqual(['b', 'c', 'd', 'a'])
    expect(moveBlock(['a', 'B', 'b1', 'b2', 'C', 'c1'], 1, 3, 3)).toEqual(['a', 'C', 'c1', 'B', 'b1', 'b2'])
    expect(moveBlock(['a', 'b', 'c'], 2, 1, 0)).toEqual(['c', 'a', 'b'])
  })

  async function pie() {
    await saveRecipe({
      id: 'pie',
      title: 'Pie',
      ingredients: [
        { name: 'Egg', amount: 1, unit: 'pcs' },
        { name: 'Flour', amount: 500, unit: 'g', group: 'Dough' },
        { name: 'Salt', amount: 1, unit: 'tsp', group: 'Dough' },
        { name: 'Potato', amount: 600, unit: 'g', group: 'Filling' },
      ],
    })
    render(<EditorScreen id="pie" />)
    expect(rows()).toEqual(['Egg', '[Dough]', 'Flour', 'Salt', '[Filling]', 'Potato'])
  }
  const arrow = (label: string, key: 'ArrowUp' | 'ArrowDown') => fireEvent.keyDown(screen.getByRole('button', { name: label }), { key })
  const save = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    })

  test('arrows on the handle move an ingredient into a group, and the group is saved with it', async () => {
    await pie()
    arrow('Move ingredient 1', 'ArrowDown')
    arrow('Move ingredient 2', 'ArrowDown')
    expect(rows()).toEqual(['[Dough]', 'Flour', 'Egg', 'Salt', '[Filling]', 'Potato'])
    // The handle keeps the focus, and the new place is said aloud.
    expect(screen.getByRole('button', { name: 'Move ingredient 3' })).toHaveFocus()
    expect(screen.getByText('Moved: place 3 of 6')).toBeInTheDocument()

    await save()
    expect(allRecipes()[0].ingredients.map((item) => [item.name, item.group])).toEqual([
      ['Flour', 'Dough'],
      ['Egg', 'Dough'],
      ['Salt', 'Dough'],
      ['Potato', 'Filling'],
    ])
  })

  test('an ingredient moved above the first group belongs to no group', async () => {
    await pie()
    arrow('Move ingredient 3', 'ArrowUp')
    expect(rows()).toEqual(['Egg', 'Flour', '[Dough]', 'Salt', '[Filling]', 'Potato'])
    await save()
    expect(allRecipes()[0].ingredients.find((item) => item.name === 'Flour')?.group).toBeUndefined()
  })

  test('a group moves whole and never lands inside another group', async () => {
    await pie()
    arrow('Move group 2', 'ArrowDown')
    expect(rows()).toEqual(['Egg', '[Filling]', 'Potato', '[Dough]', 'Flour', 'Salt'])
    arrow('Move group 4', 'ArrowDown')
    expect(rows()).toEqual(['Egg', '[Filling]', 'Potato', '[Dough]', 'Flour', 'Salt'])
    arrow('Move group 4', 'ArrowUp')
    arrow('Move group 2', 'ArrowUp')
    expect(rows()).toEqual(['[Dough]', 'Flour', 'Salt', 'Egg', '[Filling]', 'Potato'])
  })

  test('a row dragged by its handle lands where it is let go; a tap moves nothing', async () => {
    await pie()
    // Every row is 100 px tall, one under another.
    const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const at = [...document.querySelectorAll('.kd-row')].indexOf(this)
      return { top: at * 100, bottom: at * 100 + 100, left: 0, right: 300, width: 300, height: 100, x: 0, y: at * 100, toJSON: () => ({}) }
    })
    try {
      const egg = screen.getByRole('button', { name: 'Move ingredient 1' })
      fireEvent.pointerDown(egg, { clientY: 50, pointerId: 1, button: 0 })
      fireEvent.pointerUp(egg, { clientY: 60, pointerId: 1 })
      expect(rows()).toEqual(['Egg', '[Dough]', 'Flour', 'Salt', '[Filling]', 'Potato'])

      fireEvent.pointerDown(egg, { clientY: 50, pointerId: 1, button: 0 })
      fireEvent.pointerMove(egg, { clientY: 310, pointerId: 1 })
      expect(document.querySelector('.kd-row-dragging .kd-row-name input')).toHaveValue('Egg')
      expect(document.querySelector('.kd-row-drop-before .kd-row-name input')).toHaveValue('Salt')
      fireEvent.pointerUp(egg, { clientY: 310, pointerId: 1 })
      expect(rows()).toEqual(['[Dough]', 'Flour', 'Egg', 'Salt', '[Filling]', 'Potato'])
      expect(document.querySelector('.kd-row-dragging, .kd-row-drop-before, .kd-row-drop-after')).toBeNull()
    } finally {
      box.mockRestore()
    }
  })
})
