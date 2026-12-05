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
  'tour.title': ['What the diary can do', 'Що вміє зошит'],
  'tour.recipe': [
    'A recipe holds a cover photo, pictures in the text, several categories, tags and calories counted from the ingredients.',
    'У рецепті — фото-обкладинка, картинки в тексті, кілька категорій, теги й калорійність, порахована з інгредієнтів.',
  ],
  'tour.cooking': [
    'On the recipe page: recalculate for another amount or number of servings, and a cooking mode with larger text and steps to tick off.',
    'На сторінці рецепта — перерахунок під іншу кількість чи число порцій і режим готування з більшим текстом та галочками біля кроків.',
  ],
  'tour.find': [
    'Search with filters by category, tag and ingredient, and a list of what you can cook from what you have.',
    'Пошук із фільтрами за категорією, тегом та інгредієнтом і підбір страв із того, що є вдома.',
  ],
  'tour.find.link': ['What is in the fridge', 'Що є в холодильнику'],
  'tour.categories': ['Your own sections of the diary, in your order.', 'Власні розділи зошита у вашому порядку.'],
  'tour.categories.link': ['Set up categories', 'Налаштувати категорії'],
  'tour.backup': [
    'The whole diary in one file, so it is never lost with the device.',
    'Увесь зошит одним файлом, щоб він не зник разом із пристроєм.',
  ],
  'tour.backup.link': ['Backup in Settings', 'Резервна копія в налаштуваннях'],
  'tour.share': [
    'Send a recipe as a file or as text, and save one that was sent to you.',
    'Надішліть рецепт файлом чи текстом і збережіть собі той, яким поділились з вами.',
  ],
  'tour.share.link': ['Open a shared recipe', 'Відкрити рецепт із файла'],
  'tour.close': ['Got it', 'Зрозуміло'],
  'drop.hint': ['Drop the .kdiary file here', 'Відпустіть файл .kdiary тут'],
  'drop.reading': ['Reading the file…', 'Читаємо файл…'],
  'drop.backup': [
    'This is a backup of a whole diary. To see what is in it and restore, press “Restore from a file” here in Settings and choose it.',
    'Це резервна копія цілого зошита. Щоб побачити, що в ній, і відновити, натисніть «Відновити з файла» тут, у налаштуваннях, і оберіть її.',
  ],
  'drop.failed': ['Could not open the file. Nothing was changed.', 'Не вдалось відкрити файл. Нічого не змінено.'],
  'drop.close': ['OK', 'Гаразд'],
  'shortcuts.title': ['Keyboard', 'Клавіатура'],
  'shortcuts.text': [
    '/ — search · N — new recipe · Ctrl+S (⌘S) — save the recipe being edited. A .kdiary file can be dragged onto the window.',
    '/ — пошук · N — новий рецепт · Ctrl+S (⌘S) — зберегти рецепт, який редагуєте. Файл .kdiary можна перетягнути у вікно.',
  ],
  'recipe.print': ['Print', 'Друкувати'],
} as const satisfies Record<string, readonly [en: string, uk: string]>
