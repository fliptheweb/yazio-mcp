import * as z from "zod";
import {
  DateTimeStringSchema,
  DaytimeSchema,
  ProductCategorySchema,
  ServingNameSchema,
  TrainingNameSchema,
  BodyValueTypeSchema,
  BasicNutrientsSchema,
  ProductNutrientsSchema,
} from './api/schemas.js';

export { DaytimeSchema, ProductCategorySchema, ServingNameSchema };
export const DateStringSchema = z.iso.date().describe('Date in YYYY-MM-DD format');
const IdSchema = z.uuid();
const ServingTypeSchema = z.string().describe('Serving type (e.g. portion, fruit, glass, cup, slice, piece, bar, gram, bottle, can, etc.)');
const ServingQuantitySchema = z.number().positive().describe('Quantity of servings');
const servingPair = {
  check: (item: { serving?: string; serving_quantity?: number }) => (item.serving === undefined) === (item.serving_quantity === undefined),
  message: 'Pass serving and serving_quantity together, or neither',
};

// "YYYY-MM-DD HH:mm:ss" keeps the time, date only logs it at 00:00
const ConsumedAtSchema = z
  .union([DateStringSchema, DateTimeStringSchema])
  .describe('Date and time when the food was eaten, "YYYY-MM-DD HH:mm:ss" (e.g. "2025-12-18 12:30:00"), or date only (logged at 00:00)');

const MAX_SEARCH_RESULTS = 20;
const MAX_RECENT_ITEMS = 500;
const MIN_RECIPE_INGREDIENTS = 2;

const BODY_UNITS = 'weight in kg, ratio.fat and ratio.muscle in %, glucoselevel in mg/dL, circumference.* in cm, bloodpressure in mmHg';

export const GetDayInputSchema = z.object({
  date: DateStringSchema.optional().describe('The day to read (defaults to today)'),
});

const ExtraNutrientKeySchema = z.enum(
  Object.keys(ProductNutrientsSchema.shape).filter((key) => !(key in BasicNutrientsSchema.shape)) as [string, ...string[]]
);
export const GetNutritionHistoryInputSchema = z.object({
  start: DateStringSchema.describe('First date, included'),
  end: DateStringSchema.optional().describe('Last date, included (defaults to today)'),
  nutrients: z
    .array(ExtraNutrientKeySchema)
    .optional()
    .describe('More nutrients to add to each day, e.g. nutrient.sugar or nutrient.dietaryfiber; in grams. One extra request each'),
});

export const GetBodyValuesInputSchema = z.object({
  date: DateStringSchema.optional().describe('The day to read (defaults to today)'),
});

export const GetBodyHistoryInputSchema = z.object({
  type: BodyValueTypeSchema.describe(BODY_UNITS),
  start: DateStringSchema.describe('First date, included. For the latest weight, start some months back'),
  end: DateStringSchema.optional().describe('Last date, included (defaults to today)'),
});

export const PROFILE_PARTS = ['profile', 'settings', 'dietary_preferences', 'streak', 'fastings'] as const;
export const GetProfileInputSchema = z.object({
  include: z
    .array(z.enum(PROFILE_PARTS))
    .min(1)
    .default(['profile', 'settings', 'dietary_preferences'])
    .describe('Parts to read (defaults to profile, settings and dietary_preferences). streak is the tracking streak by day, fastings the fasting timer and the completed fasts'),
});

export const SearchFoodsInputSchema = z.object({
  query: z.string().min(1).describe('Search query. For recipes, in English: Yazio recipes are English only'),
  type: z.enum(['product', 'recipe']).default('product').describe('Search products (default) or Yazio recipes'),
  limit: z.number().int().min(1).max(MAX_SEARCH_RESULTS).optional().describe('Maximum number of results; recipes default to 5, because each recipe is loaded with its own request'),
  sex: z.enum(['male', 'female']).default('male').describe('Products only'),
  countries: z.array(z.string()).min(1).default(['US']).describe('Products only: country codes, e.g. ["US", "DE"]'),
  locales: z.array(z.string()).min(1).default(['en_US']).describe('Products only: locale codes, e.g. ["en_US", "de_DE"]'),
});

export const GetFoodInputSchema = z.object({
  type: z.enum(['product', 'recipe']),
  id: IdSchema.describe('product_id or recipe_id'),
});

export const FOOD_SOURCES = ['recent', 'suggested', 'favorites', 'own_products', 'meals', 'recipes'] as const;
export const GetMyFoodsInputSchema = z.object({
  sources: z
    .array(z.enum(FOOD_SOURCES))
    .min(1)
    .describe('recent: latest logged items; suggested: suggestions for a meal; favorites; own_products: products the user created; meals: saved meals; recipes: own recipes. For "my usual breakfast", ask for meals, recent and favorites'),
  limit: z.number().int().min(1).max(MAX_RECENT_ITEMS).optional().describe('Maximum items for recent (defaults to 50) and suggested'),
  date: DateStringSchema.optional().describe('Day for suggested (defaults to today)'),
  daytime: DaytimeSchema.optional().describe('Meal for suggested (defaults to breakfast)'),
});

const FoodEntrySchema = z
  .object({
    type: z.enum(['product', 'recipe', 'meal', 'quick']).describe('product: a product with an amount; recipe: portions of a recipe; meal: every item of a saved meal; quick: a name with total nutrition, without a product'),
    product_id: IdSchema.optional().describe('product: from search_foods, get_my_foods or create_product'),
    amount: z.number().positive().optional().describe('product: amount in base units (g or ml); for a serving, the serving amount times serving_quantity'),
    serving: ServingTypeSchema.optional().describe('product: serving type, e.g. piece; pass with serving_quantity'),
    serving_quantity: ServingQuantitySchema.optional(),
    recipe_id: IdSchema.optional().describe('recipe: from search_foods or get_my_foods'),
    portion_count: z.number().positive().optional().describe('recipe: number of portions, e.g. 1 or 0.5'),
    meal_id: IdSchema.optional().describe('meal: from get_my_foods with source meals'),
    name: z.string().min(1).optional().describe('quick: entry name'),
    energy: z.number().nonnegative().optional().describe('quick: total kcal of the eaten amount (not per 100 g)'),
    protein: z.number().nonnegative().optional().describe('quick: total protein in g'),
    fat: z.number().nonnegative().optional().describe('quick: total fat in g'),
    carb: z.number().nonnegative().optional().describe('quick: total carbohydrates in g'),
  })
  .superRefine((entry, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (entry.type === 'product') {
      if (!entry.product_id || entry.amount === undefined) fail('A product entry needs product_id and amount');
      if (!servingPair.check(entry)) fail(servingPair.message);
    }
    if (entry.type === 'recipe' && (!entry.recipe_id || entry.portion_count === undefined)) fail('A recipe entry needs recipe_id and portion_count');
    if (entry.type === 'meal' && !entry.meal_id) fail('A meal entry needs meal_id');
    if (entry.type === 'quick' && (!entry.name || entry.energy === undefined)) fail('A quick entry needs name and energy');
  });
export const LogFoodInputSchema = z.object({
  date: ConsumedAtSchema,
  daytime: DaytimeSchema.describe('Meal: breakfast, lunch, dinner or snack'),
  entries: z.array(FoodEntrySchema).min(1).describe('Every food of the meal, in one call'),
});
export type FoodEntry = z.infer<typeof FoodEntrySchema>;

export const UpdateDiaryEntryInputSchema = z.object({
  id: IdSchema.describe('Entry ID from get_day (not its product_id or recipe_id)'),
  daytime: DaytimeSchema.describe('Meal of the entry; pass its current meal to keep it'),
  amount: z.number().positive().optional().describe('New amount in base units (g or ml); for a product entry'),
  serving: ServingTypeSchema.optional().describe('Serving of the new amount; without it the entry has no serving'),
  serving_quantity: ServingQuantitySchema.optional(),
  portion_count: z.number().positive().optional().describe('New number of portions, e.g. 1 or 0.5; for a recipe portion'),
}).refine(
  (args) =>
    args.portion_count !== undefined
      ? args.amount === undefined && args.serving === undefined && args.serving_quantity === undefined
      : args.amount !== undefined && servingPair.check(args),
  { message: 'Provide amount (with serving and serving_quantity together, or neither) for a product, or portion_count for a recipe portion' }
);

export const LogWaterInputSchema = z.object({
  date: DateTimeStringSchema.describe('Date and time, "YYYY-MM-DD HH:mm:ss"'),
  add_ml: z.number().int().positive().optional().describe('Amount drunk in ml; the server adds it to the day\'s total. Provide this or water_intake'),
  water_intake: z.number().int().nonnegative().optional().describe('Corrected absolute daily total in ml (0 is allowed). Provide this or add_ml'),
}).refine((args) => (args.add_ml === undefined) !== (args.water_intake === undefined), {
  message: 'Provide either add_ml or water_intake',
});

export const LogBodyValueInputSchema = z.object({
  type: BodyValueTypeSchema.describe(`${BODY_UNITS}. Always these units, whatever units the app shows`),
  date: DateTimeStringSchema.describe('Date and time of the measurement, "YYYY-MM-DD HH:mm:ss"'),
  value: z.number().positive().optional().describe('The measurement; for every type but bloodpressure'),
  systolic: z.number().positive().optional().describe('Systolic pressure in mmHg; only for bloodpressure'),
  diastolic: z.number().positive().optional().describe('Diastolic pressure in mmHg; only for bloodpressure'),
}).refine(
  (args) =>
    args.type === 'bloodpressure'
      ? args.systolic !== undefined && args.diastolic !== undefined && args.value === undefined
      : args.value !== undefined && args.systolic === undefined && args.diastolic === undefined,
  { message: 'Provide value, or systolic and diastolic for bloodpressure' }
);

export const UpdateBodyValueInputSchema = z.object({
  id: IdSchema.describe('Entry ID from get_body_values, get_body_history or log_body_value'),
  value: z.number().nonnegative().optional().describe('New value in the metric unit: kg, %, mg/dL or cm; for every type but blood pressure'),
  systolic: z.number().positive().optional().describe('New systolic pressure in mmHg; only for blood pressure'),
  diastolic: z.number().positive().optional().describe('New diastolic pressure in mmHg; only for blood pressure'),
}).refine(
  (args) =>
    args.value !== undefined
      ? args.systolic === undefined && args.diastolic === undefined
      : args.systolic !== undefined && args.diastolic !== undefined,
  { message: 'Provide value, or systolic and diastolic for blood pressure' }
);

export const LogExerciseInputSchema = z.object({
  date: DateTimeStringSchema.describe('Start date and time, "YYYY-MM-DD HH:mm:ss"'),
  name: z
    .union([TrainingNameSchema, z.string().min(1)])
    .describe('A Yazio training: one of the listed names, or another training name, which the API may reject. With custom: true, any name'),
  custom: z.boolean().default(false).describe('Log a custom exercise with a free name instead of a Yazio training'),
  duration: z.number().int().positive().describe('Duration in minutes'),
  energy: z.number().nonnegative().describe('Burned energy in kcal; Yazio does not calculate it'),
  note: z.string().optional(),
});

export const SetActivityInputSchema = z.object({
  date: DateStringSchema,
  steps: z.number().int().nonnegative().optional().describe("The day's total step count; replaces the current value"),
  energy: z.number().nonnegative().optional().describe("The day's total energy burned by activity, in kcal; replaces the current value"),
}).refine((args) => args.steps !== undefined || args.energy !== undefined, {
  message: 'Provide steps, energy or both',
});

export const SetNoteInputSchema = z.object({
  date: DateStringSchema,
  note: z.string().nullable().optional().describe('Note text for the day; null clears it; leave out to keep the current note'),
  tags: z
    .array(z.string())
    .optional()
    .describe('Feeling tags as in the Yazio app, e.g. ["happy", "motivated", "headache"]; the API rejects unknown tags. [] clears them; leave out to keep the current tags'),
}).refine((args) => args.note !== undefined || args.tags !== undefined, {
  message: 'Provide note, tags or both',
});

export const SetGoalsInputSchema = z.object({
  goals: z
    .object({
      'energy.energy': z.number().positive().optional().describe('Energy in kcal per day'),
      'nutrient.protein': z.number().nonnegative().optional().describe('Protein in g per day'),
      'nutrient.fat': z.number().nonnegative().optional().describe('Fat in g per day'),
      'nutrient.carb': z.number().nonnegative().optional().describe('Carbs in g per day'),
      'activity.step': z.number().int().nonnegative().optional().describe('Steps per day'),
      'bodyvalue.weight': z.number().positive().optional().describe('Target weight in kg'),
      water: z.number().nonnegative().optional().describe('Water in ml per day'),
    })
    .refine((goals) => Object.values(goals).some((value) => value !== undefined), {
      message: 'Pass at least one goal',
    })
    .describe('The goals to change; goals you leave out keep their value'),
  date: DateStringSchema.optional().describe('Date the goals apply from (defaults to today)'),
});

export const DeleteEntriesInputSchema = z.object({
  entries: z
    .array(z.object({
      type: z.enum(['food', 'exercise', 'body_value']).describe('food: a diary entry; exercise: an exercise; body_value: a weight or other body value'),
      id: IdSchema.describe('Entry ID from get_day, get_body_values, get_body_history or the log_* tools'),
    }))
    .min(1),
});

export const CreateProductInputSchema = z.object({
  name: z.string().min(1).describe('Product name as it will show in search and the diary'),
  producer: z.string().optional().describe('Brand / producer / restaurant'),
  category: ProductCategorySchema.describe('Product category'),
  base_unit: z.enum(['g', 'ml']).default('g').describe('Base unit: grams (g) or milliliters (ml)'),
  energy_per_100: z.number().nonnegative().describe('Energy in kcal per 100 g (or 100 ml), as on the label'),
  protein_per_100: z.number().nonnegative().describe('Protein in g per 100 g/ml'),
  fat_per_100: z.number().nonnegative().describe('Fat in g per 100 g/ml'),
  carb_per_100: z.number().nonnegative().describe('Carbohydrates in g per 100 g/ml'),
  extra_nutrients_per_100: z
    // A Yazio nutrient key: matches "nutrient.sugar" or "vitamin.b12", rejects "energy.energy" or "Sugar"
    .record(z.string().regex(/^(nutrient|mineral|vitamin)\.[a-z0-9]+$/), z.number().nonnegative())
    .optional()
    .describe('Other nutrients per 100 g/ml by Yazio key, e.g. {"nutrient.sugar": 5, "nutrient.dietaryfiber": 2, "nutrient.salt": 0.8}'),
  servings: z
    .array(z.object({
      serving: ServingNameSchema,
      amount: z.number().positive().describe('Size of one serving in base units (g or ml)'),
    }))
    .optional()
    .describe('Named servings, e.g. [{"serving": "slice", "amount": 25}]'),
  is_private: z.boolean().default(true).describe('Private products are visible only to this user'),
});

export const CreateRecipeInputSchema = z.object({
  name: z.string().min(1).describe('Recipe name'),
  portion_count: z.number().int().positive().describe('Number of portions the recipe makes'),
  ingredients: z
    .array(z.object({
      product_id: IdSchema.describe('Product ID from search_foods or create_product'),
      amount: z.number().positive().describe('Amount of the product in the whole recipe, in its base unit (g or ml)'),
      serving: ServingTypeSchema.optional(),
      serving_quantity: ServingQuantitySchema.optional(),
    }).refine(servingPair.check, { message: servingPair.message }))
    .min(MIN_RECIPE_INGREDIENTS)
    .describe('Products in the whole recipe; Yazio requires at least 2'),
  instructions: z.array(z.string().min(1)).optional().describe('Preparation steps'),
});
export type CreateRecipeInput = z.infer<typeof CreateRecipeInputSchema>;

export const UpdateRecipeInputSchema = CreateRecipeInputSchema.extend({
  id: IdSchema.describe('ID of one of the user\'s own recipes, from get_my_foods or create_recipe'),
});

export const CreateMealInputSchema = z.object({
  name: z.string().min(1).describe('Meal name, e.g. "Usual breakfast"'),
  products: z
    .array(z.object({
      product_id: IdSchema.describe('Product ID from search_foods or create_product'),
      amount: z.number().positive().describe('Amount in the product\'s base unit (g or ml)'),
      serving: ServingTypeSchema.optional(),
      serving_quantity: ServingQuantitySchema.optional(),
    }).refine(servingPair.check, { message: servingPair.message }))
    .min(1)
    .describe('Products in the meal'),
});

export const AddFavoriteInputSchema = z.object({
  type: z.enum(['product', 'recipe']),
  id: IdSchema.describe('product_id or recipe_id'),
  amount: z.number().positive().optional().describe('product: amount in base units (g or ml) it is usually eaten in'),
  serving: ServingTypeSchema.optional().describe('product: optional serving, with serving_quantity'),
  serving_quantity: ServingQuantitySchema.optional(),
  portion_count: z.number().positive().optional().describe('recipe: number of portions usually eaten'),
}).refine(
  (args) => (args.type === 'product' ? args.amount !== undefined && servingPair.check(args) : args.portion_count !== undefined),
  { message: 'A product needs amount (serving and serving_quantity together, or neither); a recipe needs portion_count' }
);

export const RemoveFavoriteInputSchema = z.object({
  type: z.enum(['product', 'recipe']),
  id: IdSchema.describe('product_id or recipe_id of the favorite'),
});

export const DeleteFromLibraryInputSchema = z.object({
  type: z.enum(['product', 'recipe', 'meal']).describe('An own product, an own recipe or a saved meal'),
  id: IdSchema.describe('ID from get_my_foods or a create_* tool'),
});

export type GetDayInput = z.infer<typeof GetDayInputSchema>;
export type GetNutritionHistoryInput = z.infer<typeof GetNutritionHistoryInputSchema>;
export type GetBodyValuesInput = z.infer<typeof GetBodyValuesInputSchema>;
export type GetBodyHistoryInput = z.infer<typeof GetBodyHistoryInputSchema>;
export type GetProfileInput = z.infer<typeof GetProfileInputSchema>;
export type SearchFoodsInput = z.infer<typeof SearchFoodsInputSchema>;
export type GetFoodInput = z.infer<typeof GetFoodInputSchema>;
export type GetMyFoodsInput = z.infer<typeof GetMyFoodsInputSchema>;
export type LogFoodInput = z.infer<typeof LogFoodInputSchema>;
export type UpdateDiaryEntryInput = z.infer<typeof UpdateDiaryEntryInputSchema>;
export type LogWaterInput = z.infer<typeof LogWaterInputSchema>;
export type LogBodyValueInput = z.infer<typeof LogBodyValueInputSchema>;
export type UpdateBodyValueInput = z.infer<typeof UpdateBodyValueInputSchema>;
export type LogExerciseInput = z.infer<typeof LogExerciseInputSchema>;
export type SetActivityInput = z.infer<typeof SetActivityInputSchema>;
export type SetNoteInput = z.infer<typeof SetNoteInputSchema>;
export type SetGoalsInput = z.infer<typeof SetGoalsInputSchema>;
export type DeleteEntriesInput = z.infer<typeof DeleteEntriesInputSchema>;
export type CreateProductInput = z.infer<typeof CreateProductInputSchema>;
export type UpdateRecipeInput = z.infer<typeof UpdateRecipeInputSchema>;
export type CreateMealInput = z.infer<typeof CreateMealInputSchema>;
export type AddFavoriteInput = z.infer<typeof AddFavoriteInputSchema>;
export type RemoveFavoriteInput = z.infer<typeof RemoveFavoriteInputSchema>;
export type DeleteFromLibraryInput = z.infer<typeof DeleteFromLibraryInputSchema>;
