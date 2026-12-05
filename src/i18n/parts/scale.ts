// Interface texts of one feature: [English, Ukrainian]. Merged into STRINGS in ../strings.ts.
export const SCALE_STRINGS = {
  'scale.open': ['Recalculate', 'Перерахувати'],
  'scale.reset': ['As in the recipe', 'Як у рецепті'],
  'scale.servings': ['Servings', 'Порцій'],
  'scale.less': ['One serving less', 'На порцію менше'],
  'scale.more': ['One serving more', 'На порцію більше'],
  'scale.hint': [
    'Change any amount and the rest will follow. The recipe itself stays as written.',
    'Змініть будь-яку кількість — решта перерахується. Сам рецепт лишається як записано.',
  ],
  'scale.amountOf': ['Amount: {name}', 'Кількість: {name}'],
  'scale.approx': ['approximately', 'приблизно'],
  'scale.rounded': ['≈ rounded to a handy amount', '≈ округлено до зручної кількості'],
  'scale.factor': ['×{n} of the recipe', '×{n} від рецепта'],
} as const satisfies Record<string, readonly [en: string, uk: string]>
