// Interface texts of one feature: [English, Ukrainian]. Merged into STRINGS in ../strings.ts.
export const COOKING_STRINGS = {
  'cooking.start': ['Cooking mode', 'Режим готування'],
  'cooking.stop': ['Finish cooking', 'Завершити готування'],
  'cooking.on': [
    'Cooking mode: larger text, the screen stays on, steps can be ticked off.',
    'Режим готування: більший текст, екран не гасне, кроки можна відмічати.',
  ],
  'cooking.noWakeLock': [
    'Cooking mode: larger text, steps can be ticked off. This browser cannot keep the screen on, so it may dim.',
    'Режим готування: більший текст, кроки можна відмічати. Цей браузер не вміє тримати екран увімкненим, тож він може згаснути.',
  ],
  'cooking.step.done': ['Step done', 'Крок виконано'],
} as const satisfies Record<string, readonly [en: string, uk: string]>
