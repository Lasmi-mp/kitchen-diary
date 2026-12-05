// Interface texts of one feature: [English, Ukrainian]. Merged into STRINGS in ../strings.ts.
export const CATEGORIES_STRINGS = {
  // The starting set of categories, created once in the language of the first start.
  'categories.default.baking': ['Baking', 'Випічка'],
  'categories.default.soups': ['Soups', 'Супи'],
  'categories.default.porridge': ['Porridge', 'Каші'],
  'categories.default.meat': ['Meat', 'Мʼясо'],
  'categories.default.fish': ['Fish', 'Риба'],
  'categories.default.salads': ['Salads', 'Салати'],
  'categories.default.desserts': ['Desserts', 'Десерти'],
  'categories.default.drinks': ['Drinks', 'Напої'],
} as const satisfies Record<string, readonly [en: string, uk: string]>
