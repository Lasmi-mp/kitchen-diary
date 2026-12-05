import { docFromPlainText, docToPlainText } from '../domain/doc'
import { SCHEMA_VERSION, ingredientKeys, type Category, type Ingredient, type Recipe } from './library'

// Sample content used by tests only; the app itself starts with an empty diary.
// Written compactly (one category, the method as text) and expanded into the v2 model below.

interface SampleRecipe {
  id: string
  title: string
  categoryId: string
  minutes: number | null
  servings: number | null
  ingredients: Ingredient[]
  method: string
  created: number
  favorite: boolean
  difficulty: number | null
  taste: number | null
}

function toRecipe({ categoryId, method, ...sample }: SampleRecipe): Recipe {
  const content = docFromPlainText(method)
  return {
    ...sample,
    schemaVersion: SCHEMA_VERSION,
    categoryIds: [categoryId],
    tags: [],
    ingredientKeys: ingredientKeys(sample.ingredients),
    content,
    plainText: docToPlainText(content),
    coverImageId: null,
    coverThumb: null,
    imageIds: [],
    appearance: null,
    source: { kind: 'own' },
    updated: sample.created,
    deleted: false,
    purged: false,
    dirty: false,
  }
}

const CATEGORIES: readonly Omit<Category, 'emoji'>[] = [
  {
    "id": "breakfast",
    "name": "Breakfast"
  },
  {
    "id": "soups",
    "name": "Soups"
  },
  {
    "id": "baking",
    "name": "Baking"
  },
  {
    "id": "meat",
    "name": "Meat"
  },
  {
    "id": "desserts",
    "name": "Desserts"
  },
  {
    "id": "salads",
    "name": "Salads"
  },
  {
    "id": "sides",
    "name": "Side dishes"
  },
  {
    "id": "sauces",
    "name": "Sauces"
  },
  {
    "id": "drinks",
    "name": "Drinks"
  },
  {
    "id": "preserves",
    "name": "Preserves"
  }
]

const RECIPES: readonly SampleRecipe[] = [
  {
    "id": "syrnyky",
    "title": "Syrnyky with vanilla",
    "categoryId": "breakfast",
    "minutes": 25,
    "servings": 4,
    "ingredients": [
      {
        "name": "Farmer cheese",
        "amount": 500,
        "unit": "g"
      },
      {
        "name": "Egg",
        "amount": 1,
        "unit": "pcs"
      },
      {
        "name": "Flour",
        "amount": 3,
        "unit": "tbsp"
      },
      {
        "name": "Sugar and vanilla sugar",
        "amount": null,
        "unit": "taste"
      }
    ],
    "method": "Mash the cheese with the egg and sugar, add the flour. The dough must not stick to your hands. Shape small rounds, dust with flour and fry over medium heat until golden. Serve with sour cream and berries.",
    "created": 1,
    "favorite": false,
    "difficulty": null,
    "taste": null
  },
  {
    "id": "borshch",
    "title": "Borshch with garlic buns",
    "categoryId": "soups",
    "minutes": 90,
    "servings": 6,
    "ingredients": [
      {
        "name": "Beetroot",
        "amount": 2,
        "unit": "pcs"
      },
      {
        "name": "Cabbage",
        "amount": 300,
        "unit": "g"
      },
      {
        "name": "Potatoes",
        "amount": 3,
        "unit": "pcs"
      },
      {
        "name": "Beans",
        "amount": 1,
        "unit": "cup"
      },
      {
        "name": "Garlic",
        "amount": 3,
        "unit": "clove"
      }
    ],
    "method": "Simmer the beans until soft. Stew grated beetroot with a spoon of vinegar. Add potatoes, then cabbage, then the beetroot. Rest for half an hour before serving with garlic buns.",
    "created": 2,
    "favorite": false,
    "difficulty": null,
    "taste": null
  },
  {
    "id": "sharlotka",
    "title": "Apple sharlotka with cinnamon",
    "categoryId": "baking",
    "minutes": 50,
    "servings": 8,
    "ingredients": [
      {
        "name": "Tart apples",
        "amount": 4,
        "unit": "pcs"
      },
      {
        "name": "Eggs",
        "amount": 4,
        "unit": "pcs"
      },
      {
        "name": "Sugar",
        "amount": 180,
        "unit": "g"
      },
      {
        "name": "Flour",
        "amount": 160,
        "unit": "g"
      },
      {
        "name": "Cinnamon",
        "amount": 1,
        "unit": "tsp"
      }
    ],
    "method": "Beat the eggs with sugar until fluffy. Gently fold in the flour. Slice the apples, toss with cinnamon, pour the batter over. Bake for 40 minutes at 180°C.",
    "created": 3,
    "favorite": false,
    "difficulty": null,
    "taste": null
  },
  {
    "id": "varenyky",
    "title": "Varenyky with cherries",
    "categoryId": "desserts",
    "minutes": 60,
    "servings": 4,
    "ingredients": [
      {
        "name": "Flour",
        "amount": 400,
        "unit": "g"
      },
      {
        "name": "Kefir",
        "amount": 200,
        "unit": "ml"
      },
      {
        "name": "Cherries",
        "amount": 400,
        "unit": "g"
      },
      {
        "name": "Sugar",
        "amount": 4,
        "unit": "tbsp"
      }
    ],
    "method": "Knead a soft dough with kefir and let it rest. Roll out, cut rounds, fill with pitted cherries and sugar. Boil for 3 minutes after they float. Serve with sour cream.",
    "created": 4,
    "favorite": false,
    "difficulty": null,
    "taste": null
  },
  {
    "id": "pumpkin-soup",
    "title": "Pumpkin cream soup",
    "categoryId": "soups",
    "minutes": 40,
    "servings": 4,
    "ingredients": [
      {
        "name": "Pumpkin",
        "amount": 700,
        "unit": "g"
      },
      {
        "name": "Cream",
        "amount": 150,
        "unit": "ml"
      },
      {
        "name": "Ginger",
        "amount": 1,
        "unit": "tsp"
      },
      {
        "name": "Pumpkin seeds",
        "amount": null,
        "unit": "handful"
      }
    ],
    "method": "Roast the pumpkin until soft, blend with hot stock and ginger. Stir in the cream and warm through. Sprinkle with toasted seeds.",
    "created": 5,
    "favorite": false,
    "difficulty": null,
    "taste": null
  },
  {
    "id": "deruny",
    "title": "Deruny with sour cream",
    "categoryId": "breakfast",
    "minutes": 35,
    "servings": 4,
    "ingredients": [
      {
        "name": "Potatoes",
        "amount": 6,
        "unit": "pcs"
      },
      {
        "name": "Onion",
        "amount": 1,
        "unit": "pcs"
      },
      {
        "name": "Egg",
        "amount": 1,
        "unit": "pcs"
      },
      {
        "name": "Flour",
        "amount": 2,
        "unit": "tbsp"
      }
    ],
    "method": "Grate the potatoes and onion finely, squeeze out the juice. Mix with the egg and flour, salt. Fry thin pancakes until crisp on both sides.",
    "created": 6,
    "favorite": false,
    "difficulty": null,
    "taste": null
  },
  {
    "id": "honey-chicken",
    "title": "Honey glazed chicken",
    "categoryId": "meat",
    "minutes": 55,
    "servings": 4,
    "ingredients": [
      {
        "name": "Chicken thighs",
        "amount": 800,
        "unit": "g"
      },
      {
        "name": "Honey",
        "amount": 2,
        "unit": "tbsp"
      },
      {
        "name": "Mustard",
        "amount": 1,
        "unit": "tbsp"
      },
      {
        "name": "Garlic",
        "amount": 2,
        "unit": "clove"
      }
    ],
    "method": "Mix honey, mustard and crushed garlic. Coat the chicken and leave for 20 minutes. Bake at 200°C for 35 minutes, basting with the juices.",
    "created": 7,
    "favorite": false,
    "difficulty": null,
    "taste": null
  },
  {
    "id": "zapikanka",
    "title": "Cottage cheese bake",
    "categoryId": "desserts",
    "minutes": 45,
    "servings": 6,
    "ingredients": [
      {
        "name": "Farmer cheese",
        "amount": 600,
        "unit": "g"
      },
      {
        "name": "Semolina",
        "amount": 3,
        "unit": "tbsp"
      },
      {
        "name": "Eggs",
        "amount": 2,
        "unit": "pcs"
      },
      {
        "name": "Raisins",
        "amount": 50,
        "unit": "g"
      }
    ],
    "method": "Blend the cheese with eggs, sugar and semolina, fold in the raisins. Leave for 15 minutes, then bake at 180°C for 35 minutes.",
    "created": 8,
    "favorite": false,
    "difficulty": null,
    "taste": null
  }
]

export const SAMPLE_CATEGORIES: readonly Category[] = CATEGORIES.map((category) => ({ ...category, emoji: '' }))

export const SAMPLE_RECIPES: readonly Recipe[] = RECIPES.map(toRecipe)
