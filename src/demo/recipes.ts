import type { Lang } from '../i18n'

// Sample content for the design preview. Stage 2 replaces it with recipes from IndexedDB.
export type Pair = readonly [en: string, uk: string]

export const loc = (pair: Pair, lang: Lang): string => pair[lang === 'uk' ? 1 : 0]

export interface DemoCategory {
  id: string
  name: Pair
}

export interface DemoRecipe {
  id: string
  title: Pair
  categoryId: string
  minutes: number
  servings: number
  ingredients: readonly { name: Pair; amount: Pair }[]
  method: Pair
}

export const DEMO_CATEGORIES: readonly DemoCategory[] = [
  { id: 'breakfast', name: ['Breakfast', 'Сніданки'] },
  { id: 'soups', name: ['Soups', 'Супи'] },
  { id: 'baking', name: ['Baking', 'Випічка'] },
  { id: 'meat', name: ['Meat', 'Мʼясо'] },
  { id: 'desserts', name: ['Desserts', 'Десерти'] },
  { id: 'salads', name: ['Salads', 'Салати'] },
  { id: 'sides', name: ['Side dishes', 'Гарніри'] },
  { id: 'sauces', name: ['Sauces', 'Соуси'] },
  { id: 'drinks', name: ['Drinks', 'Напої'] },
  { id: 'preserves', name: ['Preserves', 'Заготовки'] },
]

export const DEMO_RECIPES: readonly DemoRecipe[] = [
  {
    id: 'syrnyky',
    title: ['Syrnyky with vanilla', 'Сирники з ваніллю'],
    categoryId: 'breakfast',
    minutes: 25,
    servings: 4,
    ingredients: [
      { name: ['Farmer cheese', 'Сир кисломолочний'], amount: ['500 g', '500 г'] },
      { name: ['Egg', 'Яйце'], amount: ['1', '1 шт.'] },
      { name: ['Flour', 'Борошно'], amount: ['3 tbsp', '3 ст. л.'] },
      { name: ['Sugar and vanilla sugar', 'Цукор і ванільний цукор'], amount: ['to taste', 'за смаком'] },
    ],
    method: [
      'Mash the cheese with the egg and sugar, add the flour. The dough must not stick to your hands. Shape small rounds, dust with flour and fry over medium heat until golden. Serve with sour cream and berries.',
      'Перетерти сир з яйцем і цукром, додати борошно. Тісто не має липнути до рук. Зліпити кружальця, обкачати в борошні й смажити на середньому вогні до золотавої скоринки. Подавати зі сметаною та ягодами.',
    ],
  },
  {
    id: 'borshch',
    title: ['Borshch with garlic buns', 'Борщ із пампушками'],
    categoryId: 'soups',
    minutes: 90,
    servings: 6,
    ingredients: [
      { name: ['Beetroot', 'Буряк'], amount: ['2', '2 шт.'] },
      { name: ['Cabbage', 'Капуста'], amount: ['300 g', '300 г'] },
      { name: ['Potatoes', 'Картопля'], amount: ['3', '3 шт.'] },
      { name: ['Beans', 'Квасоля'], amount: ['1 cup', '1 склянка'] },
      { name: ['Garlic', 'Часник'], amount: ['3 cloves', '3 зубчики'] },
    ],
    method: [
      'Simmer the beans until soft. Stew grated beetroot with a spoon of vinegar. Add potatoes, then cabbage, then the beetroot. Rest for half an hour before serving with garlic buns.',
      'Зварити квасолю до мʼякості. Натертий буряк протушкувати з ложкою оцту. Додати картоплю, потім капусту, потім буряк. Дати настоятися пів години й подавати з часниковими пампушками.',
    ],
  },
  {
    id: 'sharlotka',
    title: ['Apple sharlotka with cinnamon', 'Шарлотка з корицею'],
    categoryId: 'baking',
    minutes: 50,
    servings: 8,
    ingredients: [
      { name: ['Tart apples', 'Яблука кислі'], amount: ['4', '4 шт.'] },
      { name: ['Eggs', 'Яйця'], amount: ['4', '4 шт.'] },
      { name: ['Sugar', 'Цукор'], amount: ['180 g', '180 г'] },
      { name: ['Flour', 'Борошно'], amount: ['160 g', '160 г'] },
      { name: ['Cinnamon', 'Кориця'], amount: ['1 tsp', '1 ч. л.'] },
    ],
    method: [
      'Beat the eggs with sugar until fluffy. Gently fold in the flour. Slice the apples, toss with cinnamon, pour the batter over. Bake for 40 minutes at 180°C.',
      'Збити яйця з цукром до пишної піни. Обережно ввести борошно. Яблука нарізати часточками, пересипати корицею, залити тістом. Пекти 40 хв при 180°.',
    ],
  },
  {
    id: 'varenyky',
    title: ['Varenyky with cherries', 'Вареники з вишнями'],
    categoryId: 'desserts',
    minutes: 60,
    servings: 4,
    ingredients: [
      { name: ['Flour', 'Борошно'], amount: ['400 g', '400 г'] },
      { name: ['Kefir', 'Кефір'], amount: ['200 ml', '200 мл'] },
      { name: ['Cherries', 'Вишні'], amount: ['400 g', '400 г'] },
      { name: ['Sugar', 'Цукор'], amount: ['4 tbsp', '4 ст. л.'] },
    ],
    method: [
      'Knead a soft dough with kefir and let it rest. Roll out, cut rounds, fill with pitted cherries and sugar. Boil for 3 minutes after they float. Serve with sour cream.',
      'Замісити мʼяке тісто на кефірі й дати відпочити. Розкачати, вирізати кружальця, покласти вишні без кісточок і цукор. Варити 3 хвилини після спливання. Подавати зі сметаною.',
    ],
  },
  {
    id: 'pumpkin-soup',
    title: ['Pumpkin cream soup', 'Гарбузовий крем-суп'],
    categoryId: 'soups',
    minutes: 40,
    servings: 4,
    ingredients: [
      { name: ['Pumpkin', 'Гарбуз'], amount: ['700 g', '700 г'] },
      { name: ['Cream', 'Вершки'], amount: ['150 ml', '150 мл'] },
      { name: ['Ginger', 'Імбир'], amount: ['1 tsp', '1 ч. л.'] },
      { name: ['Pumpkin seeds', 'Гарбузове насіння'], amount: ['a handful', 'жменя'] },
    ],
    method: [
      'Roast the pumpkin until soft, blend with hot stock and ginger. Stir in the cream and warm through. Sprinkle with toasted seeds.',
      'Запекти гарбуз до мʼякості, збити блендером з гарячим бульйоном та імбиром. Влити вершки й прогріти. Посипати підсмаженим насінням.',
    ],
  },
  {
    id: 'deruny',
    title: ['Deruny with sour cream', 'Деруни зі сметаною'],
    categoryId: 'breakfast',
    minutes: 35,
    servings: 4,
    ingredients: [
      { name: ['Potatoes', 'Картопля'], amount: ['6', '6 шт.'] },
      { name: ['Onion', 'Цибуля'], amount: ['1', '1 шт.'] },
      { name: ['Egg', 'Яйце'], amount: ['1', '1 шт.'] },
      { name: ['Flour', 'Борошно'], amount: ['2 tbsp', '2 ст. л.'] },
    ],
    method: [
      'Grate the potatoes and onion finely, squeeze out the juice. Mix with the egg and flour, salt. Fry thin pancakes until crisp on both sides.',
      'Натерти картоплю й цибулю на дрібній тертці, відтиснути сік. Змішати з яйцем і борошном, посолити. Смажити тонкі оладки до хрусткої скоринки з обох боків.',
    ],
  },
  {
    id: 'honey-chicken',
    title: ['Honey glazed chicken', 'Курка в медовій глазурі'],
    categoryId: 'meat',
    minutes: 55,
    servings: 4,
    ingredients: [
      { name: ['Chicken thighs', 'Курячі стегна'], amount: ['800 g', '800 г'] },
      { name: ['Honey', 'Мед'], amount: ['2 tbsp', '2 ст. л.'] },
      { name: ['Mustard', 'Гірчиця'], amount: ['1 tbsp', '1 ст. л.'] },
      { name: ['Garlic', 'Часник'], amount: ['2 cloves', '2 зубчики'] },
    ],
    method: [
      'Mix honey, mustard and crushed garlic. Coat the chicken and leave for 20 minutes. Bake at 200°C for 35 minutes, basting with the juices.',
      'Змішати мед, гірчицю й подрібнений часник. Обмазати курку й залишити на 20 хвилин. Запікати при 200° 35 хвилин, поливаючи соком.',
    ],
  },
  {
    id: 'zapikanka',
    title: ['Cottage cheese bake', 'Сирна запіканка'],
    categoryId: 'desserts',
    minutes: 45,
    servings: 6,
    ingredients: [
      { name: ['Farmer cheese', 'Сир кисломолочний'], amount: ['600 g', '600 г'] },
      { name: ['Semolina', 'Манка'], amount: ['3 tbsp', '3 ст. л.'] },
      { name: ['Eggs', 'Яйця'], amount: ['2', '2 шт.'] },
      { name: ['Raisins', 'Родзинки'], amount: ['50 g', '50 г'] },
    ],
    method: [
      'Blend the cheese with eggs, sugar and semolina, fold in the raisins. Leave for 15 minutes, then bake at 180°C for 35 minutes.',
      'Збити сир з яйцями, цукром і манкою, вмішати родзинки. Залишити на 15 хвилин і пекти при 180° 35 хвилин.',
    ],
  },
]

export function findRecipe(id: string): DemoRecipe | undefined {
  return DEMO_RECIPES.find((recipe) => recipe.id === id)
}

export function categoryName(id: string, lang: Lang): string {
  const category = DEMO_CATEGORIES.find((item) => item.id === id)
  return category ? loc(category.name, lang) : ''
}

const fold = (text: string) => text.toLocaleLowerCase()

/** Title or any ingredient contains the query; an empty query matches everything. */
export function filterRecipes(query: string, categoryId: string | null, lang: Lang): DemoRecipe[] {
  const needle = fold(query.trim())
  return DEMO_RECIPES.filter((recipe) => {
    if (categoryId && recipe.categoryId !== categoryId) return false
    if (!needle) return true
    return (
      fold(loc(recipe.title, lang)).includes(needle) ||
      recipe.ingredients.some((item) => fold(loc(item.name, lang)).includes(needle))
    )
  })
}

/** Categories whose name starts with the query: offered as a quick filter under the search box. */
export function suggestCategories(query: string, lang: Lang): DemoCategory[] {
  const needle = fold(query.trim())
  if (needle.length < 2) return []
  return DEMO_CATEGORIES.filter((category) => fold(loc(category.name, lang)).startsWith(needle))
}
