import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/server';
import { randomUUID } from "node:crypto";

import {
  GetFoodEntriesInputSchema,
  GetDailySummaryInputSchema,
  GetUserInfoInputSchema,
  GetUserWeightInputSchema,
  GetUserWeightHistoryInputSchema,
  GetWaterIntakeInputSchema,
  SearchProductsInputSchema,
  GetProductInputSchema,
  GetRecipeInputSchema,
  SearchRecipesInputSchema,
  GetUserRecipesInputSchema,
  DeleteUserRecipeInputSchema,
  GetUserExercisesInputSchema,
  GetUserSettingsInputSchema,
  GetUserSuggestedProductsInputSchema,
  AddConsumedItemInputSchema,
  RemoveConsumedItemInputSchema,
  UpdateConsumedItemInputSchema,
  AddWaterIntakeInputSchema,
  GetDietaryPreferencesInputSchema,
  GetUserGoalsInputSchema,
  SetUserGoalsInputSchema,
  GetUserConsumedItemsLatestInputSchema,
  GetUserFastingsInputSchema,
  GetUserStreakInputSchema,
  CreateProductInputSchema,
  AddQuickEntryInputSchema,
  AddConsumedRecipeInputSchema,
  CreateUserRecipeInputSchema,
  GetUserNoteInputSchema,
  SetUserNoteInputSchema,
  GetUserMealsInputSchema,
  CreateUserMealInputSchema,
  DeleteUserMealInputSchema,
  AddConsumedMealInputSchema,
  AddUserWeightInputSchema,
  DeleteUserWeightInputSchema,
  GetUserBodyValuesInputSchema,
  GetUserBodyValueHistoryInputSchema,
  AddUserBodyValueInputSchema,
  DeleteUserBodyValueInputSchema,
  AddUserExerciseInputSchema,
  DeleteUserExerciseInputSchema,
  UpdateUserRecipeInputSchema,
  UpdateUserBodyValueInputSchema,
  SetUserActivityInputSchema,
  GetUserDailyNutrientsInputSchema,
  GetUserProductsInputSchema,
  DeleteUserProductInputSchema,
  GetUserFavoritesInputSchema,
  AddUserFavoriteProductInputSchema,
  AddUserFavoriteRecipeInputSchema,
  RemoveUserFavoriteProductInputSchema,
  RemoveUserFavoriteRecipeInputSchema,
  SearchProductsOutputSchema,
  GetProductOutputSchema,
  GetUserGoalsOutputSchema,
  GetUserDailySummaryOutputSchema,
  type GetFoodEntriesInput,
  type GetDailySummaryInput,
  type GetWaterIntakeInput,
  type SearchProductsInput,
  type GetProductInput,
  type GetRecipeInput,
  type SearchRecipesInput,
  type DeleteUserRecipeInput,
  type GetUserExercisesInput,
  type GetUserGoalsInput,
  type SetUserGoalsInput,
  type GetUserConsumedItemsLatestInput,
  type GetUserWeightInput,
  type GetUserWeightHistoryInput,
  type GetUserSuggestedProductsInput,
  type AddConsumedItemInput,
  type RemoveConsumedItemInput,
  type UpdateConsumedItemInput,
  type AddWaterIntakeInput,
  type CreateProductInput,
  type AddQuickEntryInput,
  type AddConsumedRecipeInput,
  type CreateUserRecipeInput,
  type GetUserNoteInput,
  type SetUserNoteInput,
  type CreateUserMealInput,
  type DeleteUserMealInput,
  type AddConsumedMealInput,
  type AddUserWeightInput,
  type DeleteUserWeightInput,
  type GetUserBodyValuesInput,
  type GetUserBodyValueHistoryInput,
  type AddUserBodyValueInput,
  type DeleteUserBodyValueInput,
  type AddUserExerciseInput,
  type DeleteUserExerciseInput,
  type UpdateUserRecipeInput,
  type UpdateUserBodyValueInput,
  type SetUserActivityInput,
  type GetUserDailyNutrientsInput,
  type DeleteUserProductInput,
  type AddUserFavoriteProductInput,
  type AddUserFavoriteRecipeInput,
  type RemoveUserFavoriteProductInput,
  type RemoveUserFavoriteRecipeInput,
} from './schemas.js';
import { YazioApi, type CreateUserRecipeDto, type YazioDailySummary, type YazioProduct, type YazioRecipe } from './api/index.js';

const require = createRequire(import.meta.url);
const { version } = require('../package.json') as { version: string };

const SERVER_INSTRUCTIONS = `Access to the signed-in user's Yazio nutrition and fitness data via an unofficial API.

When to use: Yazio is the user's food and body diary. Use these tools whenever the user talks about what they ate or drank, calories, macros (protein, fat, carbs), water, weight, body measurements, exercise or their nutrition goals, even when they don't name Yazio. A plain "I had two eggs for breakfast" or "track my lunch" means: log it. Questions such as "how much protein today?" or "am I under my calories?" mean: read the diary and the goals first, then answer. Short or spoken requests count too; when the food, amount or meal is unclear, ask or make a reasonable estimate and say so.

Conventions:
- Dates are YYYY-MM-DD; diary and water entries also take "YYYY-MM-DD HH:mm:ss". Amounts are in base units, grams (g) or milliliters (ml).
- daytime (meal) is one of: breakfast, lunch, dinner, snack.
- get_*, search_products and search_recipes only read. add_*, create_*, update_*, delete_*, remove_* and set_* change the user's data.

Logging food: search_products, then get_product for its servings and base unit, then add_user_consumed_item. For food that isn't in the database, use add_quick_entry for a one-off entry or create_product for something eaten again. For a recipe, use add_user_consumed_recipe; search_recipes finds Yazio recipes. For a saved meal (get_user_meals), use add_user_consumed_meal.

Water: add_user_water_intake with add_ml adds to the day's total.

Notes: get_user_note reads the day's diary note and feeling tags, set_user_note changes them.

Weight and exercises: add_user_weight and add_user_exercise log them; delete_user_weight and delete_user_exercise remove them by id. set_user_activity sets the day's steps.

Overviews: get_user_daily_nutrients gives the daily energy and macro totals of a date range in one call, and other nutrients such as sugar or fiber on request.

Goals: use daily_nutrient_goals from get_user_daily_summary for diary comparisons. It already accounts for the activity setting. get_user_goals reads configured goals, set_user_goals changes some of them from a date on.

Other body values (body fat, muscle, blood glucose, circumferences, blood pressure): get_user_body_values reads a day, get_user_body_value_history one type over a date range, add_user_body_value logs one, delete_user_body_value removes one by id. update_user_body_value changes a weight or body value entry. Values are always metric, whatever units the app shows.

Favorites and own items: get_user_favorites, add_user_favorite_product/recipe and remove_user_favorite_product/recipe manage favorites. get_user_products and delete_user_product manage the user's own products; update_user_recipe changes a recipe.

Changing or removing a diary entry: get_user_consumed_items gives the entry's id (not its product_id) for update_user_consumed_item and remove_user_consumed_item.`;

const LOOKUPS_AT_ONCE = 8;

/** Loads each ID, a few at a time, in the order of the IDs */
async function inBatches<T>(ids: string[], load: (id: string) => Promise<T>): Promise<T[]> {
  const results: T[] = [];
  for (let start = 0; start < ids.length; start += LOOKUPS_AT_ONCE) {
    results.push(...(await Promise.all(ids.slice(start, start + LOOKUPS_AT_ONCE).map(load))));
  }
  return results;
}

const productName = (product: YazioProduct) => (product.producer ? `${product.name} (${product.producer})` : product.name);

const BASIC_NUTRIENTS = ['energy.energy', 'nutrient.carb', 'nutrient.protein', 'nutrient.fat'] as const;

/** The energy and macros of an amount, from nutrients per unit of it */
function basicNutrients(perUnit: Record<string, unknown>, amount: number): Record<string, number> {
  const nutrients: Record<string, number> = {};
  for (const key of BASIC_NUTRIENTS) {
    const value = perUnit[key];
    if (typeof value === 'number') nutrients[key] = Math.round(value * amount * 10) / 10;
  }
  return nutrients;
}

/** The API adjusts the energy goal for activity but leaves macros at their base values. */
function dailyNutrientGoals(summary: YazioDailySummary) {
  const { goals, activity_energy: activity, consume_activity_energy: enabled } = summary;
  const energy = goals?.['energy.energy'];
  if (!Number.isFinite(energy) || energy <= 0 || typeof enabled !== 'boolean') return null;
  if (enabled && (!Number.isFinite(activity) || activity < 0 || activity >= energy)) return null;

  const factor = enabled ? energy / (energy - activity) : 1;
  const result: Record<string, number> = { 'energy.energy': energy };
  for (const key of BASIC_NUTRIENTS) {
    if (key === 'energy.energy') continue;
    const value = goals[key];
    if (Number.isFinite(value) && value >= 0) result[key] = value * factor;
  }
  return result;
}

type ConsumedEntryLike = { product_id?: unknown; amount?: unknown; recipe_id?: unknown; portion_count?: unknown };

export function createServer(client: YazioApi): McpServer {
  return new YazioMcpServer(client).createServer();
}

class YazioMcpServer {
  constructor(private readonly client: YazioApi) {}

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
    this.setupToolHandlers(server);
    this.setupResourceHandlers(server);
    this.setupPromptHandlers(server);
    return server;
  }

  private setupToolHandlers(server: McpServer): void {
    server.registerTool(
      'get_user',
      {
        title: 'Get User Profile',
        description: 'Get Yazio user profile information',
        inputSchema: GetUserInfoInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUser();
      }
    );

    server.registerTool(
      'get_user_consumed_items',
      {
        title: 'Get Consumed Items',
        description: 'Get food entries for a specific date. Products and recipe portions come with their name and the energy (kcal), carbs, protein and fat (g) of the eaten amount in nutrients; quick entries (simple_products) have their own name and nutrients.',
        inputSchema: GetFoodEntriesInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetFoodEntriesInput) => {
        return await this.getUserConsumedItems(args);
      }
    );

    server.registerTool(
      'get_user_dietary_preferences',
      {
        title: 'Get Dietary Preferences',
        description: 'Get user dietary preferences and restrictions',
        inputSchema: GetDietaryPreferencesInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserDietaryPreferences();
      }
    );

    server.registerTool(
      'get_user_exercises',
      {
        title: 'Get Exercises',
        description: 'Get user exercise data for a date or date range',
        inputSchema: GetUserExercisesInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserExercisesInput) => {
        return await this.getUserExercises(args);
      }
    );

    server.registerTool(
      'get_user_goals',
      {
        title: 'Get Goals',
        description: "Get the user's daily nutrition and fitness goals, including their own adjustments",
        inputSchema: GetUserGoalsInputSchema,
        outputSchema: GetUserGoalsOutputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserGoalsInput) => {
        return await this.getUserGoals(args);
      }
    );

    server.registerTool(
      'get_user_consumed_items_latest',
      {
        title: 'Get Recently Consumed Items',
        description: 'Get the items the user logged most recently, with their names, e.g. to log the same food again',
        inputSchema: GetUserConsumedItemsLatestInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserConsumedItemsLatestInput) => {
        return await this.getUserConsumedItemsLatest(args);
      }
    );

    server.registerTool(
      'set_user_goals',
      {
        title: 'Set Goals',
        description: "Change some of the user's daily goals (energy, macros, steps, target weight, water) from a date on. Goals you leave out keep their value.",
        inputSchema: SetUserGoalsInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: SetUserGoalsInput) => {
        return await this.setUserGoals(args);
      }
    );

    server.registerTool(
      'get_user_fastings',
      {
        title: 'Get Fastings',
        description: "Get the user's intermittent fasting: the active countdown (the fasting timer) and the completed fasting periods",
        inputSchema: GetUserFastingsInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserFastings();
      }
    );

    server.registerTool(
      'get_user_streak',
      {
        title: 'Get Streak',
        description: "Get the user's tracking streak: for each tracked day, the meals tracked and the streak count",
        inputSchema: GetUserStreakInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserStreak();
      }
    );

    server.registerTool(
      'get_user_settings',
      {
        title: 'Get Settings',
        description: 'Get user settings and preferences',
        inputSchema: GetUserSettingsInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserSettings();
      }
    );

    server.registerTool(
      'get_user_suggested_products',
      {
        title: 'Get Suggested Products',
        description: 'Get product suggestions for the user for a meal (daytime) on a date',
        inputSchema: GetUserSuggestedProductsInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async (args: GetUserSuggestedProductsInput) => {
        return await this.getUserSuggestedProducts(args);
      }
    );

    server.registerTool(
      'get_user_water_intake',
      {
        title: 'Get Water Intake',
        description: 'Get water intake data for a specific date',
        inputSchema: GetWaterIntakeInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetWaterIntakeInput) => {
        return await this.getUserWaterIntake(args);
      }
    );

    server.registerTool(
      'get_user_weight',
      {
        title: 'Get Weight',
        description: 'Get the last weight entry up to a date. Use get_user_weight_history for all entries in a date range.',
        inputSchema: GetUserWeightInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserWeightInput) => {
        return await this.getUserWeight(args);
      }
    );

    server.registerTool(
      'get_user_weight_history',
      {
        title: 'Get Weight History',
        description: 'Get all weight entries between two dates in one call, e.g. for trends. A day can have several entries at different times.',
        inputSchema: GetUserWeightHistoryInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserWeightHistoryInput) => {
        return await this.getUserWeightHistory(args);
      }
    );

    server.registerTool(
      'get_user_daily_summary',
      {
        title: 'Get Daily Summary',
        description: 'Get daily nutrition summary. Use daily_nutrient_goals for activity-adjusted targets and goals for raw API values.',
        inputSchema: GetDailySummaryInputSchema,
        outputSchema: GetUserDailySummaryOutputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetDailySummaryInput) => {
        return await this.getUserDailySummary(args);
      }
    );

    server.registerTool(
      'search_products',
      {
        title: 'Search Food Products',
        description: 'Search for food products in Yazio database. You can optionally specify user\'s sex, country and locale of the products to search for.',
        inputSchema: SearchProductsInputSchema,
        outputSchema: SearchProductsOutputSchema,
        // outputSchema: SearchProductsOutputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async (args: SearchProductsInput) => {
        return await this.searchProducts(args);
      }
    );

    server.registerTool(
      'get_product',
      {
        title: 'Get Product Details',
        description: 'Get detailed information about a specific product by ID',
        inputSchema: GetProductInputSchema,
        outputSchema: GetProductOutputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async (args: GetProductInput) => {
        return await this.getProduct(args);
      }
    );

    server.registerTool(
      'get_recipe',
      {
        title: 'Get Recipe',
        description: 'Get a recipe by ID with its ingredients, portion count and nutrients per portion. Use it to resolve recipe_id of recipe portions in get_user_consumed_items.',
        inputSchema: GetRecipeInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetRecipeInput) => {
        return await this.getRecipe(args);
      }
    );

    server.registerTool(
      'search_recipes',
      {
        title: 'Search Recipes',
        description: 'Search Yazio recipes by name or ingredient. Returns each recipe with its ID, ingredients, portion count and nutrients per portion, for add_user_consumed_recipe or add_user_favorite_recipe.',
        inputSchema: SearchRecipesInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      async (args: SearchRecipesInput) => {
        return await this.searchRecipes(args);
      }
    );

    server.registerTool(
      'get_user_recipes',
      {
        title: 'Get User Recipes',
        description: "Get the user's own recipes with their ingredients and nutrients",
        inputSchema: GetUserRecipesInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserRecipes();
      }
    );

    server.registerTool(
      'delete_user_recipe',
      {
        title: 'Delete Recipe',
        description: "Permanently delete one of the user's own recipes. It can't be restored, so confirm with the user first.",
        inputSchema: DeleteUserRecipeInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: DeleteUserRecipeInput) => {
        return await this.deleteUserRecipe(args);
      }
    );

    server.registerTool(
      'add_user_consumed_item',
      {
        title: 'Add Consumed Item',
        description: 'Add a food item to user consumption log. Pass date with time ("YYYY-MM-DD HH:mm:ss") to keep the time of the entry; date only (YYYY-MM-DD) logs it at 00:00. Returns the entry ID for remove_user_consumed_item.',
        inputSchema: AddConsumedItemInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddConsumedItemInput) => {
        return await this.addUserConsumedItem(args);
      }
    );

    server.registerTool(
      'update_user_consumed_item',
      {
        title: 'Update Consumed Item',
        description: 'Change the amount, serving or meal of a diary entry in place; the entry keeps its ID. Works for products (amount) and recipe portions (portion_count). It cannot change the date or time, or a quick entry: for those, remove the entry and add it again.',
        inputSchema: UpdateConsumedItemInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
        },
      },
      async (args: UpdateConsumedItemInput) => {
        return await this.updateUserConsumedItem(args);
      }
    );

    server.registerTool(
      'remove_user_consumed_item',
      {
        title: 'Remove Consumed Item',
        description: 'Remove a food item from user consumption log',
        inputSchema: RemoveConsumedItemInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: RemoveConsumedItemInput) => {
        return await this.removeUserConsumedItem(args);
      }
    );

    server.registerTool(
      'add_user_water_intake',
      {
        title: 'Add Water Intake',
        description: 'Log water intake at a date and time ("YYYY-MM-DD HH:mm:ss"). Pass add_ml (the amount drunk): the server reads the current daily total and adds to it. To correct the day\'s total, pass water_intake as the corrected absolute total in ml.',
        inputSchema: AddWaterIntakeInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddWaterIntakeInput) => {
        return await this.addUserWaterIntake(args);
      }
    );

    server.registerTool(
      'create_product',
      {
        title: 'Create Product',
        description: 'Create a custom product (e.g. a restaurant dish or a brand missing in search) from label values per 100 g/ml. Returns its product_id for add_user_consumed_item. Search first: creating duplicates clutters the database.',
        inputSchema: CreateProductInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: CreateProductInput) => {
        return await this.createProduct(args);
      }
    );

    server.registerTool(
      'add_quick_entry',
      {
        title: 'Add Quick Entry',
        description: 'Log a one-off diary entry with a name and total nutrition of the eaten amount (Yazio "quick add"), without creating a product. Yazio keeps only energy, protein, fat and carbs of a quick entry; for other nutrients, use create_product. Shows up in get_user_consumed_items as simple_products and is removed with remove_user_consumed_item.',
        inputSchema: AddQuickEntryInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddQuickEntryInput) => {
        return await this.addQuickEntry(args);
      }
    );

    server.registerTool(
      'add_user_consumed_recipe',
      {
        title: 'Add Recipe Portion',
        description: 'Log portions of a recipe to the diary. Shows up in get_user_consumed_items as recipe_portions. Use get_recipe for the nutrients per portion.',
        inputSchema: AddConsumedRecipeInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddConsumedRecipeInput) => {
        return await this.addUserConsumedRecipe(args);
      }
    );

    server.registerTool(
      'create_user_recipe',
      {
        title: 'Create Recipe',
        description: 'Create a recipe from products and their amounts in the whole recipe. The nutrients per portion are calculated from the products. Returns the recipe ID for add_user_consumed_recipe.',
        inputSchema: CreateUserRecipeInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: CreateUserRecipeInput) => {
        return await this.createUserRecipe(args);
      }
    );

    server.registerTool(
      'get_user_note',
      {
        title: 'Get Note',
        description: "Get the user's diary note and feeling tags for a date (the Notes card in the Yazio diary)",
        inputSchema: GetUserNoteInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserNoteInput) => {
        return await this.getUserNote(args);
      }
    );

    server.registerTool(
      'set_user_note',
      {
        title: 'Set Note',
        description: "Set the user's diary note and/or feeling tags for a date. Fields you leave out keep their current value; the note text replaces the old text, so include it to append. Yazio has no delete: to clear the day, pass note: null and tags: [].",
        inputSchema: SetUserNoteInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: SetUserNoteInput) => {
        return await this.setUserNote(args);
      }
    );

    server.registerTool(
      'get_user_meals',
      {
        title: 'Get Saved Meals',
        description: "Get the user's saved meals: named sets of foods that are logged together",
        inputSchema: GetUserMealsInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserMeals();
      }
    );

    server.registerTool(
      'create_user_meal',
      {
        title: 'Create Saved Meal',
        description: 'Save a set of products as a meal to log it again later with add_user_consumed_meal. Returns the meal ID.',
        inputSchema: CreateUserMealInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: CreateUserMealInput) => {
        return await this.createUserMeal(args);
      }
    );

    server.registerTool(
      'delete_user_meal',
      {
        title: 'Delete Saved Meal',
        description: "Permanently delete one of the user's saved meals. Diary entries logged from it stay. It can't be restored, so confirm with the user first.",
        inputSchema: DeleteUserMealInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: DeleteUserMealInput) => {
        return await this.deleteUserMeal(args);
      }
    );

    server.registerTool(
      'add_user_consumed_meal',
      {
        title: 'Add Saved Meal',
        description: 'Log all items of a saved meal to the diary. Each item shows up in get_user_consumed_items as a separate entry. Returns the entry IDs for remove_user_consumed_item.',
        inputSchema: AddConsumedMealInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddConsumedMealInput) => {
        return await this.addUserConsumedMeal(args);
      }
    );

    server.registerTool(
      'add_user_weight',
      {
        title: 'Add Weight',
        description: 'Log a weight measurement in kg. Returns the entry ID for delete_user_weight.',
        inputSchema: AddUserWeightInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddUserWeightInput) => {
        return await this.addUserWeight(args);
      }
    );

    server.registerTool(
      'delete_user_weight',
      {
        title: 'Delete Weight',
        description: 'Delete a weight entry by its ID, from add_user_weight or get_user_weight.',
        inputSchema: DeleteUserWeightInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: DeleteUserWeightInput) => {
        return await this.deleteUserWeight(args);
      }
    );

    server.registerTool(
      'get_user_body_values',
      {
        title: 'Get Body Values',
        description: 'Get every body value of a day, by type: weight in kg, body fat and muscle in %, blood glucose in mg/dL, circumferences in cm, blood pressure (systolic, diastolic) in mmHg. Always metric, whatever units the app shows.',
        inputSchema: GetUserBodyValuesInputSchema,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
        },
      },
      async (args: GetUserBodyValuesInput) => {
        return await this.getUserBodyValues(args);
      }
    );

    server.registerTool(
      'get_user_body_value_history',
      {
        title: 'Get Body Value History',
        description: 'Get every entry of one body value type between two dates in one call, newest first, e.g. for body fat or waist trends. Always metric.',
        inputSchema: GetUserBodyValueHistoryInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserBodyValueHistoryInput) => {
        return await this.getUserBodyValueHistory(args);
      }
    );

    server.registerTool(
      'add_user_body_value',
      {
        title: 'Add Body Value',
        description: 'Log a body fat or muscle percentage, a blood glucose level, a circumference or a blood pressure (systolic and diastolic instead of value). Convert to the metric unit first: Yazio stores metric whatever units the app shows. For weight use add_user_weight. Returns the entry ID for delete_user_body_value.',
        inputSchema: AddUserBodyValueInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddUserBodyValueInput) => {
        return await this.addUserBodyValue(args);
      }
    );

    server.registerTool(
      'delete_user_body_value',
      {
        title: 'Delete Body Value',
        description: 'Delete a body value entry by its ID, from add_user_body_value or get_user_body_values.',
        inputSchema: DeleteUserBodyValueInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: DeleteUserBodyValueInput) => {
        return await this.deleteUserBodyValue(args);
      }
    );

    server.registerTool(
      'add_user_exercise',
      {
        title: 'Add Exercise',
        description: 'Log an exercise: a Yazio training (e.g. running) or, with custom: true, an exercise with any name. Pass the burned energy, because Yazio does not calculate it. Returns the entry ID.',
        inputSchema: AddUserExerciseInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddUserExerciseInput) => {
        return await this.addUserExercise(args);
      }
    );

    server.registerTool(
      'delete_user_exercise',
      {
        title: 'Delete Exercise',
        description: 'Delete an exercise entry by its ID from get_user_exercises or add_user_exercise.',
        inputSchema: DeleteUserExerciseInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: DeleteUserExerciseInput) => {
        return await this.deleteUserExercise(args);
      }
    );

    server.registerTool(
      'update_user_recipe',
      {
        title: 'Update Recipe',
        description: "Replace one of the user's own recipes: name, portions, ingredients and instructions. Pass the whole recipe, as for create_user_recipe; the nutrients per portion are recalculated from the products.",
        inputSchema: UpdateUserRecipeInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: UpdateUserRecipeInput) => {
        return await this.updateUserRecipe(args);
      }
    );

    server.registerTool(
      'update_user_body_value',
      {
        title: 'Update Body Value',
        description: 'Change the value of a weight or other body value entry by its ID. Values are metric: kg, %, mg/dL or cm; blood pressure takes systolic and diastolic in mmHg instead of value.',
        inputSchema: UpdateUserBodyValueInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: UpdateUserBodyValueInput) => {
        return await this.updateUserBodyValue(args);
      }
    );

    server.registerTool(
      'set_user_activity',
      {
        title: 'Set Activity',
        description: "Set the day's total step count and/or energy burned by activity (kcal), as a step counter would. It replaces the day's values; a value left out keeps its current value. For a workout use add_user_exercise.",
        inputSchema: SetUserActivityInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
        },
      },
      async (args: SetUserActivityInput) => {
        return await this.setUserActivity(args);
      }
    );

    server.registerTool(
      'get_user_daily_nutrients',
      {
        title: 'Get Daily Nutrients',
        description: 'Get the energy (kcal), carb, protein and fat totals and the energy goal for each day of a date range, in one request, plus any nutrients asked for. Use it for weekly or monthly overviews.',
        inputSchema: GetUserDailyNutrientsInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async (args: GetUserDailyNutrientsInput) => {
        return await this.getUserDailyNutrients(args);
      }
    );

    server.registerTool(
      'get_user_products',
      {
        title: 'Get User Products',
        description: 'Get the products the user created, with their nutrients and servings.',
        inputSchema: GetUserProductsInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserProducts();
      }
    );

    server.registerTool(
      'delete_user_product',
      {
        title: 'Delete Product',
        description: "Permanently delete one of the user's own products. It can't be restored, so confirm with the user first.",
        inputSchema: DeleteUserProductInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: DeleteUserProductInput) => {
        return await this.deleteUserProduct(args);
      }
    );

    server.registerTool(
      'get_user_favorites',
      {
        title: 'Get Favorites',
        description: "Get the user's favorite products (with their name and the amount and serving they were favorited with) and favorite recipes (with their name and the portion count).",
        inputSchema: GetUserFavoritesInputSchema,
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
        },
      },
      async () => {
        return await this.getUserFavorites();
      }
    );

    server.registerTool(
      'add_user_favorite_product',
      {
        title: 'Add Favorite Product',
        description: "Add a product to the user's favorites, with the amount (and optionally serving) it is usually eaten in.",
        inputSchema: AddUserFavoriteProductInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddUserFavoriteProductInput) => {
        return await this.addUserFavoriteProduct(args);
      }
    );

    server.registerTool(
      'add_user_favorite_recipe',
      {
        title: 'Add Favorite Recipe',
        description: "Add a recipe to the user's favorites, with the number of portions usually eaten.",
        inputSchema: AddUserFavoriteRecipeInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
        },
      },
      async (args: AddUserFavoriteRecipeInput) => {
        return await this.addUserFavoriteRecipe(args);
      }
    );

    server.registerTool(
      'remove_user_favorite_product',
      {
        title: 'Remove Favorite Product',
        description: "Remove a product from the user's favorites by its product_id.",
        inputSchema: RemoveUserFavoriteProductInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: RemoveUserFavoriteProductInput) => {
        return await this.removeUserFavoriteProduct(args);
      }
    );

    server.registerTool(
      'remove_user_favorite_recipe',
      {
        title: 'Remove Favorite Recipe',
        description: "Remove a recipe from the user's favorites by the favorite's own id from get_user_favorites (not the recipe_id).",
        inputSchema: RemoveUserFavoriteRecipeInputSchema,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        },
      },
      async (args: RemoveUserFavoriteRecipeInput) => {
        return await this.removeUserFavoriteRecipe(args);
      }
    );
  }

  // The same read-only data as the get_* tools, for clients that attach resources as context
  private setupResourceHandlers(server: McpServer): void {
    const jsonResource = (
      name: string,
      uri: string,
      title: string,
      description: string,
      read: (client: YazioApi) => Promise<unknown>,
    ) => {
      server.registerResource(name, uri, { title, description, mimeType: 'application/json' }, async (url) => {
        const data = await read(this.client);
        return { contents: [{ uri: url.href, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] };
      });
    };

    jsonResource('user_profile', 'yazio://user/profile', 'Yazio Profile', "The user's Yazio profile", (client) => client.getUser());
    jsonResource('user_goals', 'yazio://user/goals', 'Yazio Goals', "The user's daily nutrition and fitness goals", (client) =>
      client.getGoals(),
    );
    jsonResource('user_settings', 'yazio://user/settings', 'Yazio Settings', "The user's app settings", (client) =>
      client.getSettings(),
    );
    jsonResource(
      'user_dietary_preferences',
      'yazio://user/dietary-preferences',
      'Yazio Dietary Preferences',
      "The user's dietary preferences and restrictions",
      (client) => client.getDietaryPreferences(),
    );
  }

  private setupPromptHandlers(server: McpServer): void {
    server.registerPrompt(
      'add_food_item',
      {
        title: 'Add Food Item to Log',
        description: 'Guide for adding a food item to the user\'s consumption log',
      },
      async () => {
        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `To add a food item to the user's consumption log, follow these steps:

1. **Search for the product**: Use the \`search_products\` tool with a query string (e.g., "chicken breast", "apple", "pasta"), optionally specifying user's sex, country and locale of the products to search for. This will return a list of matching products with their IDs and short information about the product and serving.

2. **Clarify the product**: If multiple products are found, ask the user to clarify which product they want to use.

3. **Get product details**: Use the \`get_product\` tool with the \`product_id\` from the search results. This will show you full information about the product and serving:
   - Available serving types (e.g., "portion", "gram", "piece", "cup") and their amounts in base units (g or ml)
   - Base unit (g or ml)

4. **Clarify the serving**: If the user doesn't provide a serving type and quantity, ask them to clarify the serving type provided by previous step and quantity they want to add.

5. **Add the consumed item**: Use the \`add_user_consumed_item\` tool with:
   - \`product_id\`: The UUID from step 1
   - \`date\`: Date and time in "YYYY-MM-DD HH:mm:ss" format (or date only in YYYY-MM-DD format)
   - \`daytime\`: One of: "breakfast", "lunch", "dinner", or "snack"
   - \`serving\`: Use a serving type from step 2 (e.g., "portion", "piece", "cup") OR base unit (g or ml)
   - \`serving_quantity\`: Quantity of the serving type (e.g., 1, 2, 0.5)
   - \`amount\`: Direct amount in base units (g or ml). If serving type is provided, use the amount of the serving type * serving_quantity. If serving type is not provided, use the amount of the base unit.

**Important Notes**:
- Always search first if you don't have a product_id
- Check product details to understand available serving types, base unit (g or ml) and amount in serving
- The date should include the time the food was consumed ("YYYY-MM-DD HH:mm:ss"); date only (YYYY-MM-DD) logs it at 00:00
- You can use serving or base unit approach:
  1. serving type + serving quantity + amount (amount for selected serving type multiplied by serving quantity)
  2. amount in g/ml - serving fields could be omitted
Example:
  1. "I ate 2 apples" - serving type "piece" which has 100g amount (from product details) + serving quantity 2 + amount 200g
  2. "I ate 200g of chicken breast" - amount 200g
- Always provide amount in base units (g or ml), not in servings.
`
              }
            }
          ]
        };
      }
    );

    server.registerPrompt(
      'remove_food_item',
      {
        title: 'Remove Food Item from Log',
        description: 'Guide for removing a food item from the user\'s consumption log',
      },
      async () => {
        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `To remove a food item from the user's consumption log, follow these steps:

1. **Get consumed items**: Use the \`get_user_consumed_items\` tool with the \`date\` parameter (in YYYY-MM-DD format) to retrieve all food entries for that date.

2. **Identify the item**: From the returned list of consumed items, identify the specific item you want to remove. Each item will have:
   - \`id\`: The unique identifier for the consumed item (this is what you need for removal)
   - \`product_id\`: The product identifier
   - \`name\`: The product name
   - \`date\`: The date it was consumed
   - \`daytime\`: The meal type (breakfast, lunch, dinner, snack)
   - Other details like amount, serving, etc.

3. **Remove the item**: Use the \`remove_user_consumed_item\` tool with:
   - \`itemId\`: The \`id\` field from the consumed item you identified in step 2

**Important Notes**:
- You must first retrieve the consumed items to get the item ID
- The \`itemId\` is different from \`product_id\` - use the \`id\` field from the consumed item
- The date should be in ISO format (YYYY-MM-DD)
- If multiple items match the description, you may need to ask the user to clarify which specific item to remove`
              }
            }
          ]
        };
      }
    );

    server.registerPrompt(
      'add_water_intake',
      {
        title: 'Add Water Intake to Log',
        description: 'Guide for adding water intake entries to the user\'s log',
      },
      async () => {
        return {
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `To add water intake to the user's log, call \`add_user_water_intake\` with:
- \`date\`: date and time as "YYYY-MM-DD HH:mm:ss" (e.g. "2025-12-18 12:00:00")
- \`add_ml\`: the amount drunk, in ml

The server reads the day's current total and adds \`add_ml\` to it, so there is no need to fetch or compute the total yourself.

To correct the day's total, e.g. after a wrong entry, pass \`water_intake\` with the corrected absolute total in ml (0 is allowed) instead of \`add_ml\`. Provide one of the two, not both.

**Example**: the user says "I drank 250ml of water" → \`{ date: "2025-12-18 12:00:00", add_ml: 250 }\`. If the day's total was 500 ml, it becomes 750 ml.`
              }
            }
          ]
        };
      }
    );
  }

  private async getUserConsumedItems(args: GetFoodEntriesInput) {
    const client = this.client;

    try {
      const items = await client.getConsumedItems(args.date);
      const [products, recipe_portions] = await Promise.all([this.withNames(items.products), this.withNames(items.recipe_portions)]);
      const foodEntries = { ...items, products, recipe_portions };

      return {
        content: [
          {
            type: 'text' as const,
            text: `Food entries for ${args.date}:\n\n${JSON.stringify(foodEntries, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get food entries: ${error}`);
    }
  }

  private async getUser() {
    const client = this.client;

    try {
      const userInfo = await client.getUser();

      return {
        content: [
          {
            type: 'text' as const,
            text: `User info:\n\n${JSON.stringify(userInfo, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get user info: ${error}`);
    }
  }

  private async getUserDailySummary(args: GetDailySummaryInput) {
    const client = this.client;

    try {
      const raw = await client.getDailySummary(args.date);
      const summary = { ...raw, daily_nutrient_goals: dailyNutrientGoals(raw) };

      return {
        content: [
          {
            type: 'text' as const,
            text: `Daily summary for ${args.date}:\n\n${JSON.stringify(summary, null, 2)}`,
          },
        ],
        structuredContent: summary,
      };
    } catch (error) {
      throw new Error(`Failed to get daily summary: ${error}`);
    }
  }

  private async getUserWeight(args: GetUserWeightInput) {
    const client = this.client;

    try {
      const weight = await client.getLastWeight(args.date);

      return {
        content: [
          {
            type: 'text' as const,
            text: `User weight data:\n\n${JSON.stringify(weight, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get user weight: ${error}`);
    }
  }

  private async getUserWeightHistory(args: GetUserWeightHistoryInput) {
    const client = this.client;

    try {
      const entries = await client.getWeightHistory(args.start, args.end);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Weight entries (${entries.length}):\n\n${JSON.stringify(entries, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get weight history: ${error}`);
    }
  }

  private async getUserWaterIntake(args: GetWaterIntakeInput) {
    const client = this.client;

    try {
      const waterIntake = await client.getWaterIntake(args.date);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Water intake for ${args.date}:\n\n${JSON.stringify(waterIntake, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get water intake: ${error}`);
    }
  }

  private async searchProducts(args: SearchProductsInput) {
    const client = this.client;

    try {
      // structuredContent has to be an object, so the list goes under `products`
      const structuredContent = { products: await client.searchProducts(args) };

      return {
        content: [
          {
            type: 'text' as const,
            text: `Products:\n\n${JSON.stringify(structuredContent.products, null, 2)}`,
          },
        ],
        structuredContent,
      };
    } catch (error) {
      throw new Error(`Failed to search products: ${error}`);
    }
  }

  private async getProduct(args: GetProductInput) {
    const client = this.client;

    try {
      const product = await client.getProduct(args.id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Product details for ID "${args.id}":\n\n${JSON.stringify(product, null, 2)}`,
          },
        ],
        structuredContent: product,
      };
    } catch (error) {
      throw new Error(`Failed to get product: ${error}`);
    }
  }

  private async getRecipe(args: GetRecipeInput) {
    const client = this.client;

    try {
      const recipe = await client.getRecipe(args.id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Recipe "${recipe.name}":\n\n${JSON.stringify(recipe, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get recipe: ${error}`);
    }
  }

  private async searchRecipes(args: SearchRecipesInput) {
    try {
      const ids = (await this.client.searchRecipes(args.query)).slice(0, args.limit ?? 5);
      const recipes = (await inBatches(ids, (id) => this.client.getRecipe(id).catch(() => null))).filter(
        (recipe) => recipe !== null
      );

      return {
        content: [
          {
            type: 'text' as const,
            text: `Recipes (${recipes.length}):\n\n${JSON.stringify(recipes, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to search recipes: ${error}`);
    }
  }

  private async getUserRecipes() {
    const client = this.client;

    try {
      // The API only lists IDs, so load each recipe
      const ids = await client.getUserRecipeIds();
      const recipes = await Promise.all(ids.map((id) => client.getRecipe(id)));

      return {
        content: [
          {
            type: 'text' as const,
            text: `User recipes (${recipes.length}):\n\n${JSON.stringify(recipes, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get user recipes: ${error}`);
    }
  }

  private async deleteUserRecipe(args: DeleteUserRecipeInput) {
    const client = this.client;

    try {
      await client.deleteUserRecipe(args.id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully deleted recipe with ID: ${args.id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete recipe: ${error}`);
    }
  }

  private async getUserExercises(args: GetUserExercisesInput) {
    const client = this.client;

    try {
      const exercises = await client.getExercises(args.date);

      return {
        content: [
          {
            type: 'text' as const,
            text: `User exercises:\n\n${JSON.stringify(exercises, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get user exercises: ${error}`);
    }
  }

  private async getUserSettings() {
    const client = this.client;

    try {
      const settings = await client.getSettings();

      return {
        content: [
          {
            type: 'text' as const,
            text: `User settings:\n\n${JSON.stringify(settings, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get user settings: ${error}`);
    }
  }

  private async getUserSuggestedProducts(args: GetUserSuggestedProductsInput) {
    const client = this.client;

    try {
      // The API doesn't support limiting, so apply it here
      const suggestions = (await client.getSuggestedProducts(args.daytime ?? 'breakfast', args.date)).slice(0, args.limit);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Product suggestions:\n\n${JSON.stringify(suggestions, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get product suggestions: ${error}`);
    }
  }

  private async addUserConsumedItem(args: AddConsumedItemInput) {
    const client = this.client;

    try {
      const { serving, serving_quantity, ...item } = args;
      const id = randomUUID();
      const product =
        serving !== undefined && serving_quantity !== undefined
          ? { ...item, id, serving, serving_quantity }
          : { ...item, id, serving: null, serving_quantity: null };
      await client.addConsumedItems({ products: [product] });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully added consumed item with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add consumed item: ${error}`);
    }
  }

  private async createProduct(args: CreateProductInput) {
    const client = this.client;

    try {
      // The API stores nutrients per 1 g/ml of the base unit, labels give them per 100
      const per100: Record<string, number> = {
        ...args.extra_nutrients_per_100,
        'energy.energy': args.energy_per_100,
        'nutrient.protein': args.protein_per_100,
        'nutrient.fat': args.fat_per_100,
        'nutrient.carb': args.carb_per_100,
      };
      const nutrients = Object.fromEntries(Object.entries(per100).map(([key, value]) => [key, value / 100]));
      const id = randomUUID();

      await client.createProduct({
        id,
        name: args.name,
        category: args.category,
        base_unit: args.base_unit,
        is_private: args.is_private,
        nutrients,
        servings: args.servings ?? [],
        producer: args.producer ?? null,
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully created product "${args.name}" with product_id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to create product: ${error}`);
    }
  }

  private async addQuickEntry(args: AddQuickEntryInput) {
    const client = this.client;

    try {
      const nutrients: Record<string, number> = { 'energy.energy': args.energy };
      if (args.protein !== undefined) nutrients['nutrient.protein'] = args.protein;
      if (args.fat !== undefined) nutrients['nutrient.fat'] = args.fat;
      if (args.carb !== undefined) nutrients['nutrient.carb'] = args.carb;
      const id = randomUUID();

      await client.addConsumedItems({
        simple_products: [{ id, date: args.date, daytime: args.daytime, name: args.name, nutrients }],
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully added quick entry "${args.name}" with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add quick entry: ${error}`);
    }
  }

  private async addUserConsumedRecipe(args: AddConsumedRecipeInput) {
    const client = this.client;

    try {
      const id = randomUUID();
      await client.addConsumedItems({ recipe_portions: [{ ...args, id }] });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully added ${args.portion_count} portion(s) of recipe ${args.recipe_id} with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add recipe portion: ${error}`);
    }
  }

  private async buildRecipe(id: string, args: CreateUserRecipeInput): Promise<CreateUserRecipeDto> {
    const products = await Promise.all(args.ingredients.map((item) => this.client.getProduct(item.product_id)));
    const totals: Record<string, number> = {};
    products.forEach((product, i) => {
      for (const [key, value] of Object.entries(product.nutrients)) {
        if (typeof value === 'number') totals[key] = (totals[key] ?? 0) + value * args.ingredients[i].amount;
      }
    });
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

  private async createUserRecipe(args: CreateUserRecipeInput) {
    try {
      const recipe = await this.buildRecipe(randomUUID(), args);
      await this.client.createUserRecipe(recipe);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully created recipe "${args.name}" with id: ${recipe.id}\n\nNutrients per portion:\n${JSON.stringify(recipe.nutrients, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to create recipe: ${error}`);
    }
  }

  private async updateUserRecipe({ id, ...args }: UpdateUserRecipeInput) {
    try {
      const recipe = await this.buildRecipe(id, args);
      await this.client.updateUserRecipe(recipe);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully updated recipe "${args.name}" with id: ${id}\n\nNutrients per portion:\n${JSON.stringify(recipe.nutrients, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to update recipe: ${error}`);
    }
  }

  private async getUserNote(args: GetUserNoteInput) {
    const client = this.client;

    try {
      const feeling = await client.getFeeling(args.date);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Note for ${args.date}:\n\n${JSON.stringify(feeling, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get note: ${error}`);
    }
  }

  private async setUserNote(args: SetUserNoteInput) {
    const client = this.client;

    try {
      // The API replaces the whole day, so keep what the caller left out
      const current = await client.getFeeling(args.date);
      const feeling = {
        note: args.note === undefined ? current.note : args.note,
        tags: args.tags ?? current.tags,
      };
      await client.setFeeling(args.date, feeling);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully set the note for ${args.date}:\n\n${JSON.stringify(feeling, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to set note: ${error}`);
    }
  }

  private async getUserMeals() {
    const client = this.client;

    try {
      const meals = await client.getMeals();

      return {
        content: [
          {
            type: 'text' as const,
            text: `Saved meals (${meals.length}):\n\n${JSON.stringify(meals, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get saved meals: ${error}`);
    }
  }

  private async createUserMeal(args: CreateUserMealInput) {
    const client = this.client;

    try {
      const id = randomUUID();
      await client.createMeal({
        id,
        name: args.name,
        products: args.products.map((item) => ({
          product_id: item.product_id,
          amount: item.amount,
          serving: item.serving ?? null,
          serving_quantity: item.serving_quantity ?? null,
        })),
        simple_products: [],
        recipe_portions: [],
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully created meal "${args.name}" with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to create meal: ${error}`);
    }
  }

  private async deleteUserMeal(args: DeleteUserMealInput) {
    const client = this.client;

    try {
      await client.deleteMeal(args.id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully deleted meal with ID: ${args.id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete meal: ${error}`);
    }
  }

  private async addUserConsumedMeal(args: AddConsumedMealInput) {
    const client = this.client;

    try {
      const meal = (await client.getMeals()).find((item) => item.id === args.meal_id);
      if (!meal) throw new Error(`No saved meal with ID ${args.meal_id}`);
      const { date, daytime } = args;

      const entries = {
        products: meal.products.map((item) =>
          item.serving !== null && item.serving_quantity !== null
            ? { id: randomUUID(), date, daytime, product_id: item.product_id, amount: item.amount, serving: item.serving, serving_quantity: item.serving_quantity }
            : { id: randomUUID(), date, daytime, product_id: item.product_id, amount: item.amount, serving: null, serving_quantity: null },
        ),
        simple_products: meal.simple_products.map((item) => ({ id: randomUUID(), date, daytime, name: item.name, nutrients: item.nutrients })),
        recipe_portions: meal.recipe_portions.map((item) => ({ id: randomUUID(), date, daytime, recipe_id: item.recipe_id, portion_count: item.portion_count })),
      };
      await client.addConsumedItems(entries);
      const ids = [...entries.products, ...entries.simple_products, ...entries.recipe_portions].map((entry) => entry.id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully logged meal "${meal.name}" (${ids.length} items) for ${daytime} with ids: ${ids.join(', ')}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to log meal: ${error}`);
    }
  }

  private async addUserWeight(args: AddUserWeightInput) {
    const client = this.client;

    try {
      const id = randomUUID();
      await client.addWeights([{ id, date: args.date, value: args.weight }]);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully logged ${args.weight} kg with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add weight: ${error}`);
    }
  }

  private async deleteUserWeight(args: DeleteUserWeightInput) {
    const client = this.client;

    try {
      await client.deleteBodyValues([args.id]);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully deleted weight entry with ID: ${args.id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete weight: ${error}`);
    }
  }

  private async getUserBodyValues(args: GetUserBodyValuesInput) {
    const client = this.client;

    try {
      const values = await client.getBodyValues(args.date);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Body values:\n\n${JSON.stringify(values, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get body values: ${error}`);
    }
  }

  private async getUserBodyValueHistory(args: GetUserBodyValueHistoryInput) {
    try {
      const values = await this.client.getBodyValueHistory(args.type, args.start, args.end);

      return {
        content: [
          {
            type: 'text' as const,
            text: `${args.type} from ${args.start} (${values.length} entries):\n\n${JSON.stringify(values, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get body value history: ${error}`);
    }
  }

  private async addUserBodyValue(args: AddUserBodyValueInput) {
    const client = this.client;

    try {
      const id = randomUUID();
      const { type, date, value, systolic, diastolic } = args;
      if (type === 'bloodpressure') {
        await client.addBodyValues(type, [{ id, date, systolic: systolic!, diastolic: diastolic! }]);
      } else {
        await client.addBodyValues(type, [{ id, date, value: value! }]);
      }
      const logged = type === 'bloodpressure' ? `${systolic}/${diastolic}` : value;

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully logged ${type} = ${logged} with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add body value: ${error}`);
    }
  }

  private async deleteUserBodyValue(args: DeleteUserBodyValueInput) {
    const client = this.client;

    try {
      await client.deleteBodyValues([args.id]);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully deleted body value entry with ID: ${args.id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete body value: ${error}`);
    }
  }

  private async addUserExercise(args: AddUserExerciseInput) {
    const client = this.client;

    try {
      const id = randomUUID();
      const { custom, ...exercise } = args;
      await client.addExercises({ [custom ? 'custom_training' : 'training']: [{ ...exercise, id }] });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully logged ${args.name} (${args.duration} min, ${args.energy} kcal) with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add exercise: ${error}`);
    }
  }

  private async deleteUserExercise(args: DeleteUserExerciseInput) {
    const client = this.client;

    try {
      await client.deleteExercises([args.id]);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully deleted exercise with ID: ${args.id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete exercise: ${error}`);
    }
  }

  private async updateUserBodyValue(args: UpdateUserBodyValueInput) {
    try {
      const { id, value, systolic, diastolic } = args;
      await this.client.updateBodyValue(id, value !== undefined ? { value } : { systolic: systolic!, diastolic: diastolic! });
      const updated = value ?? `${systolic}/${diastolic}`;

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully updated entry ${id} to ${updated}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to update body value: ${error}`);
    }
  }

  private async setUserActivity(args: SetUserActivityInput) {
    try {
      await this.client.addActivity([{ date: `${args.date} 00:00:00`, steps: args.steps, energy: args.energy }]);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully set activity for ${args.date}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to set activity: ${error}`);
    }
  }

  private async getUserDailyNutrients(args: GetUserDailyNutrientsInput) {
    try {
      const nutrients = args.nutrients ?? [];
      const [totals, ...extras] = await Promise.all([
        this.client.getDailyNutrients(args.start, args.end),
        ...nutrients.map((nutrient) => this.client.getDailyNutrient(nutrient, args.start, args.end)),
      ]);
      const byDate = new Map<string, Record<string, unknown>>(totals.map((day) => [day.date, { ...day }]));
      nutrients.forEach((nutrient, i) => {
        for (const [date, value] of Object.entries(extras[i])) {
          if (!byDate.has(date)) byDate.set(date, { date });
          byDate.get(date)![nutrient] = value;
        }
      });
      const days = [...byDate.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));

      return {
        content: [
          {
            type: 'text' as const,
            text: `Daily nutrients from ${args.start}:\n\n${JSON.stringify(days, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get daily nutrients: ${error}`);
    }
  }

  private async getUserProducts() {
    try {
      // The API only lists IDs, so load each product; a product has no id field of its own
      const ids = await this.client.getUserProductIds();
      const products = await inBatches(ids, async (id) => ({ id, ...(await this.client.getProduct(id)) }));

      return {
        content: [
          {
            type: 'text' as const,
            text: `User products (${products.length}):\n\n${JSON.stringify(products, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get user products: ${error}`);
    }
  }

  private async deleteUserProduct(args: DeleteUserProductInput) {
    try {
      await this.client.deleteUserProduct(args.id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully deleted product with ID: ${args.id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to delete product: ${error}`);
    }
  }

  private async getUserFavorites() {
    try {
      const [products, recipes] = await Promise.all([this.client.getFavoriteProducts(), this.client.getFavoriteRecipes()]);
      const productNames = await inBatches(products.map((item) => item.product_id), (id) =>
        this.client
          .getProduct(id)
          .then(productName)
          .catch(() => null),
      );
      const recipeNames = await inBatches(recipes.map((item) => item.recipe_id), (id) =>
        this.client.getRecipe(id).then((recipe) => recipe.name).catch(() => null),
      );
      const favorites = {
        products: products.map((item, i) => ({ name: productNames[i], ...item })),
        recipes: recipes.map((item, i) => ({ name: recipeNames[i], ...item })),
      };

      return {
        content: [
          {
            type: 'text' as const,
            text: `Favorites (${products.length} products, ${recipes.length} recipes):\n\n${JSON.stringify(favorites, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get favorites: ${error}`);
    }
  }

  private async addUserFavoriteProduct(args: AddUserFavoriteProductInput) {
    try {
      const id = randomUUID();
      await this.client.addFavoriteProduct({
        id,
        product_id: args.product_id,
        amount: args.amount,
        serving: args.serving ?? null,
        serving_quantity: args.serving_quantity ?? null,
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully added product ${args.product_id} to favorites with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add favorite product: ${error}`);
    }
  }

  private async addUserFavoriteRecipe(args: AddUserFavoriteRecipeInput) {
    try {
      const id = randomUUID();
      await this.client.addFavoriteRecipe({ id, recipe_id: args.recipe_id, portion_count: args.portion_count });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully added recipe ${args.recipe_id} to favorites with id: ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add favorite recipe: ${error}`);
    }
  }

  private async removeUserFavoriteProduct(args: RemoveUserFavoriteProductInput) {
    try {
      await this.client.removeFavoriteProduct(args.product_id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully removed product ${args.product_id} from favorites`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to remove favorite product: ${error}`);
    }
  }

  private async removeUserFavoriteRecipe(args: RemoveUserFavoriteRecipeInput) {
    try {
      await this.client.removeFavoriteRecipe(args.id);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully removed favorite ${args.id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to remove favorite recipe: ${error}`);
    }
  }

  private async updateUserConsumedItem(args: UpdateConsumedItemInput) {
    try {
      const { id, daytime, amount, serving, serving_quantity, portion_count } = args;
      // PATCH keeps fields that are left out, so a new amount without a serving must clear the old one
      const changes =
        portion_count !== undefined
          ? { daytime, portion_count }
          : serving !== undefined && serving_quantity !== undefined
            ? { daytime, amount: amount!, serving, serving_quantity }
            : { daytime, amount: amount!, serving: null, serving_quantity: null };
      await this.client.updateConsumedItem(id, changes);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully updated consumed item ${id}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to update consumed item: ${error}`);
    }
  }

  private async removeUserConsumedItem(args: RemoveConsumedItemInput) {
    const client = this.client;

    try {
      await client.removeConsumedItems([args.itemId]);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully removed consumed item with ID: ${args.itemId}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to remove consumed item: ${error}`);
    }
  }

  private async addUserWaterIntake(args: AddWaterIntakeInput) {
    const client = this.client;

    try {
      // Yazio stores the day's cumulative total, not single drinks
      let total = args.water_intake;
      if (args.add_ml !== undefined) {
        const current = await client.getWaterIntake(args.date.slice(0, 10));
        total = (current.water_intake ?? 0) + args.add_ml;
      }
      if (total === undefined) throw new Error('Provide either add_ml or water_intake');

      await client.addWaterIntake([{ date: args.date, water_intake: total }]);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully logged water intake. New daily total: ${total} ml`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to add water intake: ${error}`);
    }
  }

  private async getUserDietaryPreferences() {
    const client = this.client;

    try {
      const preferences = await client.getDietaryPreferences();

      return {
        content: [
          {
            type: 'text' as const,
            text: `Dietary preferences:\n\n${JSON.stringify(preferences, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get dietary preferences: ${error}`);
    }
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
      inBatches(productIds, (id) => this.client.getProduct(id).catch(() => null)),
      inBatches(recipeIds, (id) => this.client.getRecipe(id).catch(() => null)),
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

  private async getUserConsumedItemsLatest(args: GetUserConsumedItemsLatestInput) {
    try {
      const items = await this.withNames(await this.client.getLatestConsumedItems(args.limit));

      return {
        content: [
          {
            type: 'text' as const,
            text: `Recently consumed items:\n\n${JSON.stringify(items, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get recently consumed items: ${error}`);
    }
  }

  private async setUserGoals(args: SetUserGoalsInput) {
    try {
      await this.client.updateGoals(args.goals, args.date);
      const goals = await this.client.getGoals(args.date);

      return {
        content: [
          {
            type: 'text' as const,
            text: `Successfully updated goals. Goals now:\n\n${JSON.stringify(goals, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to set goals: ${error}`);
    }
  }

  private async getUserFastings() {
    try {
      const [countdowns, history] = await Promise.all([this.client.getFastingCountdowns(), this.client.getFastingHistory()]);
      const active = countdowns === null ? 'No fasting countdown is active.' : `Fasting countdowns:\n\n${JSON.stringify(countdowns, null, 2)}`;
      const completed = history.length === 0 ? 'No completed fasting periods.' : `Completed fasting periods:\n\n${JSON.stringify(history, null, 2)}`;

      return {
        content: [{ type: 'text' as const, text: `${active}\n\n${completed}` }],
      };
    } catch (error) {
      throw new Error(`Failed to get fastings: ${error}`);
    }
  }

  private async getUserStreak() {
    try {
      const streak = await this.client.getStreak();

      return {
        content: [
          {
            type: 'text' as const,
            text: `Tracking streak by day:\n\n${JSON.stringify(streak, null, 2)}`,
          },
        ],
      };
    } catch (error) {
      throw new Error(`Failed to get streak: ${error}`);
    }
  }

  private async getUserGoals(args: GetUserGoalsInput) {
    const client = this.client;

    try {
      const goals = await client.getGoals(args.date);

      return {
        content: [
          {
            type: 'text' as const,
            text: `User goals:\n\n${JSON.stringify(goals, null, 2)}`,
          },
        ],
        structuredContent: goals,
      };
    } catch (error) {
      throw new Error(`Failed to get user goals: ${error}`);
    }
  }
}
