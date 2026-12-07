import { PRODUCTS, PRODUCT_GROUPS, groupOf } from './index'

describe('product shelves', () => {
  it('puts every bundled product on exactly one known shelf', () => {
    const homeless = PRODUCTS.filter((product) => !groupOf(product.id)).map((product) => product.id)
    expect(homeless).toEqual([])
    expect(PRODUCT_GROUPS).toHaveLength(13)
  })

  it('has no empty shelf and knows nothing outside the table', () => {
    for (const group of PRODUCT_GROUPS) {
      expect(PRODUCTS.some((product) => groupOf(product.id) === group)).toBe(true)
    }
    expect(groupOf('carrot')).toBe('vegetables')
    expect(groupOf('salt')).toBe('spices')
    expect(groupOf('no-such-product')).toBeNull()
  })
})
