import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { McpServer, type StandardSchemaWithJSON, type ToolAnnotations, type ToolCallback } from '@modelcontextprotocol/server';
import type * as z from 'zod';

import {
  GetDayInputSchema,
  GetNutritionHistoryInputSchema,
  GetBodyValuesInputSchema,
  GetBodyHistoryInputSchema,
  GetProfileInputSchema,
  SearchFoodsInputSchema,
  GetFoodInputSchema,
  GetMyFoodsInputSchema,
  LogFoodInputSchema,
  UpdateDiaryEntryInputSchema,
  LogWaterInputSchema,
  LogBodyValueInputSchema,
  UpdateBodyValueInputSchema,
  LogExerciseInputSchema,
  SetActivityInputSchema,
  SetNoteInputSchema,
  SetGoalsInputSchema,
  DeleteEntriesInputSchema,
  CreateProductInputSchema,
  CreateRecipeInputSchema,
  UpdateRecipeInputSchema,
  CreateMealInputSchema,
  AddFavoriteInputSchema,
  RemoveFavoriteInputSchema,
  DeleteFromLibraryInputSchema,
  type GetDayInput,
  type GetNutritionHistoryInput,
  type GetBodyValuesInput,
  type GetBodyHistoryInput,
  type GetProfileInput,
  type SearchFoodsInput,
  type GetFoodInput,
  type GetMyFoodsInput,
  type LogFoodInput,
  type FoodEntry,
  type UpdateDiaryEntryInput,
  type LogWaterInput,
  type LogBodyValueInput,
  type UpdateBodyValueInput,
  type LogExerciseInput,
  type SetActivityInput,
  type SetNoteInput,
  type SetGoalsInput,
  type DeleteEntriesInput,
  type CreateProductInput,
  type CreateRecipeInput,
  type UpdateRecipeInput,
  type CreateMealInput,
  type AddFavoriteInput,
  type RemoveFavoriteInput,
  type DeleteFromLibraryInput,
} from './schemas.js';
import {
  YazioApi,
  today,
  type ConsumedProductDto,
  type DateTimeString,
  type ConsumedRecipePortionDto,
  type ConsumedSimpleProductDto,
  type CreateUserRecipeDto,
  type YazioMeal,
  type YazioProduct,
  type YazioRecipe,
} from './api/index.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json') as { version: string };

const SERVER_INSTRUCTIONS = `The signed-in user's Yazio food and body diary, through an unofficial API.

When to use: whenever the user talks about what they ate or drank, calories, macros, water, weight, body measurements, exercise or nutrition goals, even when they don't name Yazio. "I had two eggs for breakfast" means: log it. "How much protein today?" means: read get_day, then answer. When the food, amount or meal is unclear, ask, or estimate and say so.

Logging food: search_foods for each food (get_my_foods first for food the user eats often), then log the whole meal with one log_food call. Use a quick entry for a one-off food that is not in the database.`;

const LOOKUPS_AT_ONCE = 8;
const DEFAULT_RECIPE_RESULTS = 5;
const DEFAULT_RECENT_ITEMS = 50;
const DEFAULT_SUGGESTED_ITEMS = 20;
const DEFAULT_SEARCH_RESULTS = 10;
const MAX_CACHED_FOODS = 1000;
const JSON_INDENT = 2;
const TENTHS = 10;
const LABEL_AMOUNT = 100;
const DATE_LENGTH = 'YYYY-MM-DD'.length;

/** Loads each ID, a few at a time, in the order of the IDs */
function inBatches<T>(ids: string[], load: (id: string) => Promise<T>): Promise<T[]> {
  const batches = Array.from({ length: Math.ceil(ids.length / LOOKUPS_AT_ONCE) }, (_, i) =>
    ids.slice(i * LOOKUPS_AT_ONCE, (i + 1) * LOOKUPS_AT_ONCE),
  );
  return batches.reduce<Promise<T[]>>(
    async (loaded, batch) => [...(await loaded), ...(await Promise.all(batch.map(load)))],
    Promise.resolve([]),
  );
}

/** Keeps each loaded food for the session, and drops the oldest when full; a failed load is not kept */
function cached<T>(cache: Map<string, Promise<T>>, id: string, load: () => Promise<T>, fresh: boolean): Promise<T> {
  const hit = cache.get(id);
  if (hit && !fresh) return hit;
  cache.delete(id);
  if (cache.size >= MAX_CACHED_FOODS) cache.delete(cache.keys().next().value!);
  const loading = load();
  cache.set(id, loading);
  loading.catch(() => cache.get(id) === loading && cache.delete(id));
  return loading;
}

const productName = (product: YazioProduct) => (product.producer ? `${product.name} (${product.producer})` : product.name);

const BASIC_NUTRIENTS = ['energy.energy', 'nutrient.carb', 'nutrient.protein', 'nutrient.fat'] as const;

/** The energy and macros of an amount, from nutrients per unit of it */
function basicNutrients(perUnit: Record<string, unknown>, amount: number): Record<string, number> {
  return Object.fromEntries(
    BASIC_NUTRIENTS.flatMap((key) => {
      const value = perUnit[key];
      return typeof value === 'number' ? [[key, Math.round(value * amount * TENTHS) / TENTHS]] : [];
    }),
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A full "YYYY-MM-DD HH:mm:ss": now, or the date at the current time of day */
function dateTime(when?: string): DateTimeString {
  if (when && when.length > DATE_LENGTH) return when as DateTimeString;
  const now = new Date();
  const date = when ?? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `${date} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}` as DateTimeString;
}

const json = (title: string, data: unknown) => `${title}\n\n${JSON.stringify(data, null, JSON_INDENT)}`;

const READ: ToolAnnotations = { readOnlyHint: true, idempotentHint: true };
const READ_CATALOG: ToolAnnotations = { ...READ, openWorldHint: true };
const ADD: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };
const EDIT: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };
const REPLACE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true };

type DiaryItem =
  | { list: 'products'; item: ConsumedProductDto }
  | { list: 'simple_products'; item: ConsumedSimpleProductDto }
  | { list: 'recipe_portions'; item: ConsumedRecipePortionDto };

type ConsumedEntryLike = { product_id?: unknown; amount?: unknown; recipe_id?: unknown; portion_count?: unknown };

export function createServer(client: YazioApi): McpServer {
  return new YazioMcpServer(client).createServer();
}

class YazioMcpServer {
  private readonly products = new Map<string, Promise<YazioProduct>>();
  private readonly recipes = new Map<string, Promise<YazioRecipe>>();

  constructor(private readonly client: YazioApi) {}

  /** Lists read from memory; get_food and the writes load fresh, because the user can change a food in the app */
  private product(id: string, fresh = false): Promise<YazioProduct> {
    return cached(this.products, id, () => this.client.getProduct(id), fresh);
  }

  private recipe(id: string, fresh = false): Promise<YazioRecipe> {
    return cached(this.recipes, id, () => this.client.getRecipe(id), fresh);
  }

  createServer(): McpServer {
    const server = new McpServer(
      {
        name: 'yazio-mcp',
        version,
        title: 'Yazio',
        description: "Log and read the signed-in user's Yazio diary: food, calories, water, weight, body values and exercise (unofficial)",
        websiteUrl: 'https://github.com/fliptheweb/yazio-mcp',
      },
      { instructions: SERVER_INSTRUCTIONS },
    );
    this.setupTools(server);
    this.setupResources(server);
    return server;
  }

  private setupTools(server: McpServer): void {
    const tool = <S extends z.ZodType & StandardSchemaWithJSON>(
      name: string,
      config: { title: string; description: string; inputSchema: S; annotations: ToolAnnotations },
      run: (args: z.infer<S>) => Promise<string>,
    ) =>
      server.registerTool<StandardSchemaWithJSON, S>(name, config, (async (args: z.infer<S>) => ({
        content: [{ type: 'text' as const, text: await run(args) }],
      })) as ToolCallback<S>);

    tool(
      'get_day',
      {
        title: 'Get Day',
        description:
          'Read one diary day in one call: every food entry with its name and the energy and macros of the eaten amount, the daily totals and goals by meal, water, steps, exercises and the diary note. Use it to answer "how am I doing today" and to find entry IDs.',
        inputSchema: GetDayInputSchema,
        annotations: READ,
      },
      (args: GetDayInput) => this.getDay(args),
    );

    tool(
      'get_nutrition_history',
      {
        title: 'Get Nutrition History',
        description:
          'Get the energy (kcal), carb, protein and fat totals and the energy goal for each day of a date range in one call, plus other nutrients on request. Use it for weekly or monthly overviews.',
        inputSchema: GetNutritionHistoryInputSchema,
        annotations: READ,
      },
      (args: GetNutritionHistoryInput) => this.getNutritionHistory(args),
    );

    tool(
      'get_body_values',
      {
        title: 'Get Body Values',
        description: 'Get every weight and body value entry of one day, by type, with entry IDs. Always metric.',
        inputSchema: GetBodyValuesInputSchema,
        annotations: READ,
      },
      async ({ date }: GetBodyValuesInput) => json('Body values:', await this.client.getBodyValues(date)),
    );

    tool(
      'get_body_history',
      {
        title: 'Get Body History',
        description:
          'Get every entry of one body value type (weight, body fat, muscle, blood glucose, a circumference or blood pressure) between two dates, newest first, with entry IDs. Use it for trends and for the latest value. Always metric.',
        inputSchema: GetBodyHistoryInputSchema,
        annotations: READ,
      },
      async ({ type, start, end }: GetBodyHistoryInput) => {
        const entries = await this.client.getBodyValueHistory(type, start, end);
        return json(`${type} from ${start} (${entries.length} entries):`, entries);
      },
    );

    tool(
      'get_profile',
      {
        title: 'Get Profile',
        description:
          "Get the user's profile (sex, height, birth date, units), app settings and dietary preferences, and on request the tracking streak and the fasting timer and history.",
        inputSchema: GetProfileInputSchema,
        annotations: READ,
      },
      (args: GetProfileInput) => this.getProfile(args),
    );

    tool(
      'search_foods',
      {
        title: 'Search Foods',
        description:
          'Search the Yazio food database for products (default), or Yazio recipes. A product result has its product_id, nutrients per base unit and a default serving with its amount, which is often enough to log it.',
        inputSchema: SearchFoodsInputSchema,
        annotations: READ_CATALOG,
      },
      (args: SearchFoodsInput) => this.searchFoods(args),
    );

    tool(
      'get_food',
      {
        title: 'Get Food',
        description:
          'Get one product (all its servings, base unit and nutrients per base unit) or one recipe (ingredients, portion count and nutrients per portion) by ID.',
        inputSchema: GetFoodInputSchema,
        annotations: READ_CATALOG,
      },
      async ({ type, id }: GetFoodInput) =>
        type === 'product'
          ? json(`Product ${id}:`, await this.product(id, true))
          : json(`Recipe ${id}:`, await this.recipe(id, true)),
    );

    tool(
      'get_my_foods',
      {
        title: 'Get My Foods',
        description:
          "Get the user's own foods, with names: recently logged items, suggestions for a meal, favorites, products they created, saved meals and their recipes. Look here first for food the user eats often.",
        inputSchema: GetMyFoodsInputSchema,
        annotations: READ,
      },
      (args: GetMyFoodsInput) => this.getMyFoods(args),
    );

    tool(
      'log_food',
      {
        title: 'Log Food',
        description:
          'Log every food of one meal in one call: products with an amount or a serving, recipe portions, all items of a saved meal, or quick entries with a name and total nutrition. Returns the ID of each new entry, and the amount of each product.',
        inputSchema: LogFoodInputSchema,
        annotations: ADD,
      },
      (args: LogFoodInput) => this.logFood(args),
    );

    tool(
      'update_diary_entry',
      {
        title: 'Update Diary Entry',
        description:
          'Change the amount, serving or meal of a product entry, or the portions of a recipe portion, in place; the entry keeps its ID. It cannot change the date, or a quick entry: delete and log those again.',
        inputSchema: UpdateDiaryEntryInputSchema,
        annotations: EDIT,
      },
      (args: UpdateDiaryEntryInput) => this.updateDiaryEntry(args),
    );

    tool(
      'log_water',
      {
        title: 'Log Water',
        description:
          "Log water: add_ml adds the amount drunk to the day's total; a negative amount corrects a wrong entry. Returns the day's total.",
        inputSchema: LogWaterInputSchema,
        annotations: ADD,
      },
      (args: LogWaterInput) => this.logWater(args),
    );

    tool(
      'log_body_value',
      {
        title: 'Log Body Value',
        description:
          'Log a weight, body fat or muscle percentage, blood glucose level, circumference or blood pressure (systolic and diastolic instead of value). Convert to the metric unit first. Returns the entry ID.',
        inputSchema: LogBodyValueInputSchema,
        annotations: ADD,
      },
      (args: LogBodyValueInput) => this.logBodyValue(args),
    );

    tool(
      'update_body_value',
      {
        title: 'Update Body Value',
        description: 'Change the value of a weight or other body value entry by its ID. Blood pressure takes systolic and diastolic instead of value.',
        inputSchema: UpdateBodyValueInputSchema,
        annotations: REPLACE,
      },
      async ({ id, value, systolic, diastolic }: UpdateBodyValueInput) => {
        await this.client.updateBodyValue(id, value !== undefined ? { value } : { systolic: systolic!, diastolic: diastolic! });
        return `Updated entry ${id} to ${value ?? `${systolic}/${diastolic}`}`;
      },
    );

    tool(
      'log_exercise',
      {
        title: 'Log Exercise',
        description:
          'Log a workout: a Yazio training (e.g. running) or, with custom: true, an exercise with any name. Pass the burned energy, because Yazio does not calculate it. Returns the entry ID. For the day\'s steps, use set_activity.',
        inputSchema: LogExerciseInputSchema,
        annotations: ADD,
      },
      async ({ custom, date, ...exercise }: LogExerciseInput) => {
        const id = randomUUID();
        await this.client.addExercises({ [custom ? 'custom_training' : 'training']: [{ ...exercise, date: dateTime(date), id }] });
        return `Logged ${exercise.name} (${exercise.duration} min, ${exercise.energy} kcal) with id: ${id}`;
      },
    );

    tool(
      'set_activity',
      {
        title: 'Set Activity',
        description:
          "Set the day's total step count and/or energy burned by activity (kcal), as a step counter would. It replaces the day's values; a value left out keeps its current value.",
        inputSchema: SetActivityInputSchema,
        annotations: EDIT,
      },
      async ({ date, steps, energy }: SetActivityInput) => {
        await this.client.addActivity([{ date: `${date} 00:00:00`, steps, energy }]);
        return `Set the activity of ${date}`;
      },
    );

    tool(
      'set_note',
      {
        title: 'Set Note',
        description:
          'Set the diary note and/or feeling tags of a day. Fields you leave out keep their value; the note text replaces the old text, so include it to append. To clear the day, pass note: null and tags: [].',
        inputSchema: SetNoteInputSchema,
        annotations: REPLACE,
      },
      (args: SetNoteInput) => this.setNote(args),
    );

    tool(
      'set_goals',
      {
        title: 'Set Goals',
        description: "Change some of the user's daily goals (energy, macros, steps, target weight, water) from a date on. Goals you leave out keep their value.",
        inputSchema: SetGoalsInputSchema,
        annotations: REPLACE,
      },
      async ({ goals, date }: SetGoalsInput) => {
        await this.client.updateGoals(goals, date);
        return json('Updated the goals. Goals now:', await this.client.getGoals(date));
      },
    );

    tool(
      'delete_entries',
      {
        title: 'Delete Entries',
        description:
          'Delete diary food entries, exercises and weight or body value entries by their IDs, several in one call. They cannot be restored.',
        inputSchema: DeleteEntriesInputSchema,
        annotations: REPLACE,
      },
      (args: DeleteEntriesInput) => this.deleteEntries(args),
    );

    tool(
      'create_product',
      {
        title: 'Create Product',
        description:
          'Create a custom product (e.g. a restaurant dish or a brand missing in search) from label values per 100 g/ml. Returns its product_id. Search first: duplicates clutter the database.',
        inputSchema: CreateProductInputSchema,
        annotations: ADD,
      },
      (args: CreateProductInput) => this.createProduct(args),
    );

    tool(
      'create_recipe',
      {
        title: 'Create Recipe',
        description:
          'Create a recipe from products and their amounts in the whole recipe. The nutrients per portion are calculated from the products. Returns the recipe ID.',
        inputSchema: CreateRecipeInputSchema,
        annotations: ADD,
      },
      async (args: CreateRecipeInput) => {
        const recipe = await this.buildRecipe(randomUUID(), args);
        await this.client.createUserRecipe(recipe);
        return json(`Created recipe "${args.name}" with id: ${recipe.id}. Nutrients per portion:`, recipe.nutrients);
      },
    );

    tool(
      'update_recipe',
      {
        title: 'Update Recipe',
        description:
          "Replace one of the user's own recipes: name, portions, ingredients and instructions. Pass the whole recipe; the nutrients per portion are recalculated.",
        inputSchema: UpdateRecipeInputSchema,
        annotations: REPLACE,
      },
      async ({ id, ...args }: UpdateRecipeInput) => {
        const recipe = await this.buildRecipe(id, args);
        this.recipes.delete(id);
        await this.client.updateUserRecipe(recipe);
        return json(`Updated recipe "${args.name}" with id: ${id}. Nutrients per portion:`, recipe.nutrients);
      },
    );

    tool(
      'create_meal',
      {
        title: 'Create Saved Meal',
        description: 'Save a set of products as a meal, to log it again later with log_food. Returns the meal ID.',
        inputSchema: CreateMealInputSchema,
        annotations: ADD,
      },
      (args: CreateMealInput) => this.createMeal(args),
    );

    tool(
      'add_favorite',
      {
        title: 'Add Favorite',
        description: 'Add a product (with the amount it is usually eaten in) or a recipe (with the usual portions) to the favorites.',
        inputSchema: AddFavoriteInputSchema,
        annotations: ADD,
      },
      (args: AddFavoriteInput) => this.addFavorite(args),
    );

    tool(
      'remove_favorite',
      {
        title: 'Remove Favorite',
        description: 'Remove a product or a recipe from the favorites by its product_id or recipe_id.',
        inputSchema: RemoveFavoriteInputSchema,
        annotations: REPLACE,
      },
      (args: RemoveFavoriteInput) => this.removeFavorite(args),
    );

    tool(
      'delete_from_library',
      {
        title: 'Delete From Library',
        description:
          "Permanently delete one of the user's own products, own recipes or saved meals. Diary entries logged from it stay. It can't be restored, so confirm with the user first.",
        inputSchema: DeleteFromLibraryInputSchema,
        annotations: REPLACE,
      },
      async ({ type, id }: DeleteFromLibraryInput) => {
        const remove = { product: this.client.deleteUserProduct, recipe: this.client.deleteUserRecipe, meal: this.client.deleteMeal }[type];
        if (type === 'product') this.products.delete(id);
        if (type === 'recipe') this.recipes.delete(id);
        await remove(id);
        return `Deleted ${type} ${id}`;
      },
    );
  }

  // The same read-only data as get_profile, for clients that attach resources as context
  private setupResources(server: McpServer): void {
    const jsonResource = (name: string, uri: string, title: string, description: string, read: () => Promise<unknown>) => {
      server.registerResource(name, uri, { title, description, mimeType: 'application/json' }, async (url) => ({
        contents: [{ uri: url.href, mimeType: 'application/json', text: JSON.stringify(await read(), null, JSON_INDENT) }],
      }));
    };

    jsonResource('user_profile', 'yazio://user/profile', 'Yazio Profile', "The user's Yazio profile", () => this.client.getUser());
    jsonResource('user_goals', 'yazio://user/goals', 'Yazio Goals', "The user's daily nutrition and fitness goals", () => this.client.getGoals());
    jsonResource('user_settings', 'yazio://user/settings', 'Yazio Settings', "The user's app settings", () => this.client.getSettings());
    jsonResource(
      'user_dietary_preferences',
      'yazio://user/dietary-preferences',
      'Yazio Dietary Preferences',
      "The user's dietary preferences and restrictions",
      () => this.client.getDietaryPreferences(),
    );
  }

  private async getDay({ date = today() }: GetDayInput) {
    const [summary, items, exercises, note] = await Promise.all([
      this.client.getDailySummary(date),
      this.client.getConsumedItems(date),
      this.client.getExercises(date).catch((error) => ({ error: String(error) })),
      this.client.getFeeling(date).catch((error) => ({ error: String(error) })),
    ]);
    const [products, recipe_portions] = await Promise.all([this.withNames(items.products), this.withNames(items.recipe_portions)]);
    return json(`Diary of ${date}:`, { summary, entries: { ...items, products, recipe_portions }, exercises, note });
  }

  private async getNutritionHistory(args: GetNutritionHistoryInput) {
    const nutrients = args.nutrients ?? [];
    const [totals, ...extras] = await Promise.all([
      this.client.getDailyNutrients(args.start, args.end),
      ...nutrients.map((nutrient) => this.client.getDailyNutrient(nutrient, args.start, args.end)),
    ]);
    const byDate = new Map<string, Record<string, unknown>>(totals.map((day) => [day.date, { ...day }]));
    nutrients
      .flatMap((nutrient, i) => Object.entries(extras[i]).map(([date, value]) => ({ date, nutrient, value })))
      .forEach(({ date, nutrient, value }) => byDate.set(date, { date, ...byDate.get(date), [nutrient]: value }));
    const days = [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return json(`Daily nutrients from ${args.start}:`, days);
  }

  private async getProfile({ include }: GetProfileInput) {
    const read = {
      profile: () => this.client.getUser(),
      settings: () => this.client.getSettings(),
      dietary_preferences: () => this.client.getDietaryPreferences(),
      streak: () => this.client.getStreak(),
      fastings: async () => {
        const [active_countdown, completed] = await Promise.all([this.client.getFastingCountdowns(), this.client.getFastingHistory()]);
        return { active_countdown, completed };
      },
    };
    const parts = await Promise.all(include.map(async (part) => [part, await read[part]()] as const));
    return json('Profile:', Object.fromEntries(parts));
  }

  private async searchFoods({ query, type, limit, sex, countries, locales }: SearchFoodsInput) {
    if (type === 'product') {
      const products = await this.client.searchProducts({ query, sex, countries, locales });
      const results = products
        .slice(0, limit ?? DEFAULT_SEARCH_RESULTS)
        .map(({ name, product_id, producer, is_verified, serving, serving_quantity, amount, base_unit, nutrients }) => ({
          name, product_id, producer, is_verified, serving, serving_quantity, amount, base_unit, nutrients,
        }));
      return json('Products:', results);
    }
    const ids = (await this.client.searchRecipes(query)).slice(0, limit ?? DEFAULT_RECIPE_RESULTS);
    const recipes = (await inBatches(ids, (id) => this.recipe(id).catch(() => null))).filter((recipe) => recipe !== null);
    return json(`Recipes (${recipes.length}):`, recipes);
  }

  private async getMyFoods({ sources, limit, date, daytime }: GetMyFoodsInput) {
    const read = {
      recent: async () => this.withNames(await this.client.getLatestConsumedItems(limit ?? DEFAULT_RECENT_ITEMS)),
      suggested: async () => this.withNames((await this.client.getSuggestedProducts(daytime ?? 'breakfast', date)).slice(0, limit ?? DEFAULT_SUGGESTED_ITEMS)),
      favorites: () => this.getFavorites(),
      own_products: async () => {
        // A product has no id field of its own
        const ids = await this.client.getUserProductIds();
        return inBatches(ids, (id) =>
          this.product(id).then((product) => ({ id, ...product }), (error) => ({ id, error: String(error) })),
        );
      },
      meals: async () =>
        Promise.all((await this.client.getMeals()).map(async (meal) => ({ ...meal, products: await this.withNames(meal.products) }))),
      recipes: async () => {
        const ids = await this.client.getUserRecipeIds();
        return inBatches(ids, (id) => this.recipe(id).catch((error) => ({ id, error: String(error) })));
      },
    };
    // One source that fails must not hide the others
    const parts = await Promise.all(
      sources.map(async (source) => [source, await read[source]().catch((error) => ({ error: String(error) }))] as const),
    );
    return json('My foods:', Object.fromEntries(parts));
  }

  private async getFavorites() {
    const [products, recipes] = await Promise.all([this.client.getFavoriteProducts(), this.client.getFavoriteRecipes()]);
    const [productNames, recipeNames] = await Promise.all([
      inBatches(products.map((item) => item.product_id), (id) => this.product(id).then(productName).catch(() => null)),
      inBatches(recipes.map((item) => item.recipe_id), (id) => this.recipe(id).then((recipe) => recipe.name).catch(() => null)),
    ]);
    return {
      products: products.map((item, i) => ({ name: productNames[i], ...item })),
      recipes: recipes.map((item, i) => ({ name: recipeNames[i], ...item })),
    };
  }

  private async logFood({ date: when, daytime, entries }: LogFoodInput) {
    const date = dateTime(when);
    const [meals, amounts] = await Promise.all([
      entries.some((entry) => entry.type === 'meal') ? this.client.getMeals() : [],
      Promise.all(entries.map((entry) => (entry.type === 'product' ? this.amountOf(entry) : undefined))),
    ]);
    const product = (product_id: string, amount: number, serving?: string | null, serving_quantity?: number | null): DiaryItem => {
      const id = randomUUID();
      // The app hides a product entry whose serving is missing instead of null
      const item =
        serving && serving_quantity
          ? { id, date, daytime, product_id, amount, serving, serving_quantity }
          : { id, date, daytime, product_id, amount, serving: null, serving_quantity: null };
      return { list: 'products', item };
    };
    const quick = (name: string, nutrients: Record<string, number>): DiaryItem => ({
      list: 'simple_products',
      item: { id: randomUUID(), date, daytime, name, nutrients },
    });
    const recipe = (recipe_id: string, portion_count: number): DiaryItem => ({
      list: 'recipe_portions',
      item: { id: randomUUID(), date, daytime, recipe_id, portion_count },
    });
    const fromMeal = (meal: YazioMeal): DiaryItem[] => [
      ...meal.products.map((item) => product(item.product_id, item.amount, item.serving, item.serving_quantity)),
      ...meal.simple_products.map((item) => quick(item.name, item.nutrients)),
      ...meal.recipe_portions.map((item) => recipe(item.recipe_id, item.portion_count)),
    ];
    const toItems: Record<FoodEntry['type'], (entry: FoodEntry, i: number) => DiaryItem[]> = {
      product: (entry, i) => [product(entry.product_id!, amounts[i]!, entry.serving, entry.serving_quantity)],
      recipe: (entry) => [recipe(entry.recipe_id!, entry.portion_count!)],
      quick: (entry) => [
        quick(
          entry.name!,
          Object.fromEntries(
            Object.entries({ 'energy.energy': entry.energy, 'nutrient.protein': entry.protein, 'nutrient.fat': entry.fat, 'nutrient.carb': entry.carb })
              .filter(([, value]) => value !== undefined),
          ) as Record<string, number>,
        ),
      ],
      meal: (entry) => {
        const meal = meals.find((item) => item.id === entry.meal_id);
        if (!meal) throw new Error(`No saved meal with ID ${entry.meal_id}; get_my_foods with source meals lists them`);
        return fromMeal(meal);
      },
    };

    const logged = entries.flatMap((entry, i) =>
      toItems[entry.type](entry, i).map((diaryItem) => ({ ...diaryItem, type: entry.type, meal: meals.find((item) => item.id === entry.meal_id)?.name })),
    );
    await this.client.addConsumedItems({
      products: logged.flatMap((entry) => (entry.list === 'products' ? [entry.item] : [])),
      simple_products: logged.flatMap((entry) => (entry.list === 'simple_products' ? [entry.item] : [])),
      recipe_portions: logged.flatMap((entry) => (entry.list === 'recipe_portions' ? [entry.item] : [])),
    });
    return json(
      `Logged ${logged.length} entries for ${daytime} on ${date}:`,
      logged.map(({ type, item, meal }) => ({
        type,
        id: item.id,
        ...(meal && { meal }),
        ...('amount' in item && { amount: item.amount, serving: item.serving, serving_quantity: item.serving_quantity }),
      })),
    );
  }

  /** The amount in base units of a product entry, from its serving if no amount is given */
  private async amountOf({ product_id, amount, serving, serving_quantity }: FoodEntry): Promise<number> {
    if (amount !== undefined) return amount;
    const { name, servings } = await this.product(product_id!, true);
    const size = servings.find((item) => item.serving === serving);
    if (!size) {
      const known = servings.map((item) => item.serving).join(', ') || 'none';
      throw new Error(`${name} has no serving "${serving}". Its servings: ${known}. Or pass amount in g or ml`);
    }
    return Math.round(size.amount * serving_quantity! * TENTHS) / TENTHS;
  }

  private async updateDiaryEntry({ id, daytime, amount, serving, serving_quantity, portion_count }: UpdateDiaryEntryInput) {
    // PATCH keeps fields that are left out, so a new amount without a serving must clear the old one
    const productChanges =
      serving !== undefined && serving_quantity !== undefined
        ? { daytime, amount: amount!, serving, serving_quantity }
        : { daytime, amount: amount!, serving: null, serving_quantity: null };
    const changes = portion_count !== undefined ? { daytime, portion_count } : productChanges;
    await this.client.updateConsumedItem(id, changes);
    return `Updated diary entry ${id}`;
  }

  private async logWater({ date: when, add_ml }: LogWaterInput) {
    const date = dateTime(when);
    // Yazio keeps one total for each day, and the last write sets it
    const current = (await this.client.getWaterIntake(date.slice(0, DATE_LENGTH))).water_intake ?? 0;
    const total = Math.max(0, current + add_ml);
    await this.client.addWaterIntake([{ date, water_intake: total }]);
    return `Logged water. The day's total is now ${total} ml`;
  }

  private async logBodyValue({ type, date: when, value, systolic, diastolic }: LogBodyValueInput) {
    const id = randomUUID();
    const date = dateTime(when);
    if (type === 'bloodpressure') {
      await this.client.addBodyValues(type, [{ id, date, systolic: systolic!, diastolic: diastolic! }]);
    } else {
      await this.client.addBodyValues(type, [{ id, date, value: value! }]);
    }
    return `Logged ${type} = ${type === 'bloodpressure' ? `${systolic}/${diastolic}` : value} with id: ${id}`;
  }

  private async setNote({ date, note, tags }: SetNoteInput) {
    // The API replaces the whole day, so keep what the caller left out
    const current = await this.client.getFeeling(date);
    const feeling = { note: note === undefined ? current.note : note, tags: tags ?? current.tags };
    await this.client.setFeeling(date, feeling);
    return json(`Set the note of ${date}:`, feeling);
  }

  private async deleteEntries({ entries }: DeleteEntriesInput) {
    const idsOf = (type: string) => entries.filter((entry) => entry.type === type).map((entry) => entry.id);
    const deletions = [
      { type: 'food', ids: idsOf('food'), remove: this.client.removeConsumedItems },
      { type: 'exercise', ids: idsOf('exercise'), remove: this.client.deleteExercises },
      { type: 'body_value', ids: idsOf('body_value'), remove: this.client.deleteBodyValues },
    ].filter((deletion) => deletion.ids.length > 0);
    const results = await Promise.allSettled(deletions.map((deletion) => deletion.remove(deletion.ids)));
    const lines = deletions.map((deletion, i) => {
      const result = results[i];
      return result.status === 'fulfilled'
        ? `Deleted ${deletion.ids.length} ${deletion.type} entries`
        : `Failed to delete the ${deletion.type} entries ${deletion.ids.join(', ')}: ${result.reason}`;
    });
    if (results.some((result) => result.status === 'rejected')) throw new Error(lines.join('\n'));
    return lines.join('\n');
  }

  private async createProduct(args: CreateProductInput) {
    // The API stores nutrients per 1 g/ml of the base unit, labels give them per 100
    const per100: Record<string, number> = {
      ...args.extra_nutrients_per_100,
      'energy.energy': args.energy_per_100,
      'nutrient.protein': args.protein_per_100,
      'nutrient.fat': args.fat_per_100,
      'nutrient.carb': args.carb_per_100,
    };
    const id = randomUUID();
    await this.client.createProduct({
      id,
      name: args.name,
      category: args.category,
      base_unit: args.base_unit,
      is_private: args.is_private,
      nutrients: Object.fromEntries(Object.entries(per100).map(([key, value]) => [key, value / LABEL_AMOUNT])),
      servings: args.servings ?? [],
      producer: args.producer ?? null,
    });
    return `Created product "${args.name}" with product_id: ${id}`;
  }

  private async buildRecipe(id: string, args: CreateRecipeInput): Promise<CreateUserRecipeDto> {
    const products = await Promise.all(args.ingredients.map((item) => this.product(item.product_id, true)));
    const totals = products
      .flatMap((product, i) => Object.entries(product.nutrients).map(([key, value]) => ({ key, value, amount: args.ingredients[i].amount })))
      .reduce<Record<string, number>>(
        (sum, { key, value, amount }) => (typeof value === 'number' ? { ...sum, [key]: (sum[key] ?? 0) + value * amount } : sum),
        {},
      );
    return {
      id,
      name: args.name,
      portion_count: args.portion_count,
      nutrients: Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, value / args.portion_count])),
      servings: args.ingredients.map((item, i) => ({
        product_id: item.product_id,
        name: products[i].name,
        producer: products[i].producer,
        amount: item.amount,
        base_unit: products[i].base_unit,
        serving: item.serving ?? null,
        serving_quantity: item.serving_quantity ?? null,
      })),
      instructions: args.instructions ?? [],
    };
  }

  private async createMeal({ name, products }: CreateMealInput) {
    const id = randomUUID();
    await this.client.createMeal({
      id,
      name,
      products: products.map((item) => ({
        product_id: item.product_id,
        amount: item.amount,
        serving: item.serving ?? null,
        serving_quantity: item.serving_quantity ?? null,
      })),
      simple_products: [],
      recipe_portions: [],
    });
    return `Created meal "${name}" with id: ${id}`;
  }

  private async addFavorite({ type, id, amount, serving, serving_quantity, portion_count }: AddFavoriteInput) {
    if (type === 'product') {
      await this.client.addFavoriteProduct({
        id: randomUUID(),
        product_id: id,
        amount: amount!,
        serving: serving ?? null,
        serving_quantity: serving_quantity ?? null,
      });
    } else {
      await this.client.addFavoriteRecipe({ id: randomUUID(), recipe_id: id, portion_count: portion_count! });
    }
    return `Added ${type} ${id} to the favorites`;
  }

  private async removeFavorite({ type, id }: RemoveFavoriteInput) {
    if (type === 'product') {
      await this.client.removeFavoriteProduct(id);
    } else {
      // A recipe favorite is removed by its own ID, not the recipe_id
      const favorites = (await this.client.getFavoriteRecipes()).filter((item) => item.recipe_id === id);
      if (favorites.length === 0) throw new Error(`Recipe ${id} is not a favorite`);
      await Promise.all(favorites.map((favorite) => this.client.removeFavoriteRecipe(favorite.id)));
    }
    return `Removed ${type} ${id} from the favorites`;
  }

  /**
   * Adds the name and the energy and macros of the eaten amount to each consumed product and recipe portion,
   * so an entry reads as food rather than a bare product_id. An entry whose product or recipe cannot be read
   * gets name: null. Other entries, and anything that is not a list, stay as they are.
   */
  private async withNames<T>(entries: T): Promise<T> {
    if (!Array.isArray(entries)) return entries;
    const items = entries as ConsumedEntryLike[];
    const idsOf = (values: unknown[]) => [...new Set(values.filter((id): id is string => typeof id === 'string'))];

    const productIds = idsOf(items.map((item) => item.product_id));
    const recipeIds = idsOf(items.map((item) => item.recipe_id));
    const [loadedProducts, loadedRecipes] = await Promise.all([
      inBatches(productIds, (id) => this.product(id).catch(() => null)),
      inBatches(recipeIds, (id) => this.recipe(id).catch(() => null)),
    ]);
    const productById = new Map<unknown, YazioProduct | null>(productIds.map((id, i) => [id, loadedProducts[i]]));
    const recipeById = new Map<unknown, YazioRecipe | null>(recipeIds.map((id, i) => [id, loadedRecipes[i]]));

    return items.map((item) => {
      if (typeof item.product_id === 'string') {
        const product = productById.get(item.product_id);
        if (!product) return { name: null, ...item };
        const nutrients = typeof item.amount === 'number' ? basicNutrients(product.nutrients, item.amount) : undefined;
        return { name: productName(product), ...item, nutrients };
      }
      if (typeof item.recipe_id === 'string') {
        const recipe = recipeById.get(item.recipe_id);
        if (!recipe) return { name: null, ...item };
        // A recipe's nutrients are per portion
        const nutrients = typeof item.portion_count === 'number' ? basicNutrients(recipe.nutrients, item.portion_count) : undefined;
        return { name: recipe.name, ...item, nutrients };
      }
      return item;
    }) as T;
  }
}
