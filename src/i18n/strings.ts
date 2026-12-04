export const STRINGS = {
  'app.name': ['Kitchen Diary', 'Kitchen Diary'],
  'nav.recipes': ['Recipes', 'Рецепти'],
  'nav.categories': ['Categories', 'Категорії'],
  'nav.settings': ['Settings', 'Налаштування'],
  'nav.new': ['New recipe', 'Новий рецепт'],
  'screen.list.empty': [
    'No recipes yet. Add your first one!',
    'Рецептів поки немає. Додайте перший!',
  ],
  'screen.recipe.title': ['Recipe', 'Рецепт'],
  'screen.editor.title': ['Edit recipe', 'Редагування рецепта'],
  'screen.categories.title': ['Categories', 'Категорії'],
  'screen.settings.title': ['Settings', 'Налаштування'],
  'screen.shared.title': ['Shared recipe', 'Рецепт, яким поділились'],
  'settings.language': ['Language', 'Мова'],
  'settings.theme': ['Theme', 'Тема'],
  'lang.en': ['English', 'English'],
  'lang.uk': ['Українська', 'Українська'],
  'theme.rose': ['Rose', 'Троянда'],
  'theme.cherry': ['Cherry', 'Вишня'],
  'theme.cream': ['Cream', 'Вершки'],
  'theme.night': ['Night', 'Ніч'],
  'theme.lavender': ['Lavender', 'Лаванда'],
  'theme.system': ['System', 'Як у системі'],
  'pwa.update.text': [
    'A new version is available.',
    'Доступна нова версія.',
  ],
  'pwa.update.action': ['Update', 'Оновити'],
  'pwa.update.later': ['Later', 'Пізніше'],
} as const satisfies Record<string, readonly [en: string, uk: string]>;

export type StringKey = keyof typeof STRINGS;
