# Tool design

This document explains why the server has 25 tools and how they are organized. It collects public best practices for MCP tool design, the ways people use the server, and a map from each earlier tool to its new tool.

## Before and after

| Measure | Before | After |
|---|---|---|
| Tools | 54 | 25 |
| Size of the `tools/list` result | 57,814 characters, about 14,500 tokens | 34,600 characters, about 8,650 tokens |
| Size of the server instructions | 2,774 characters | 640 characters |
| Prompts | 3 | 0 |
| Calls to log "two eggs, toast and a coffee" | 9 (search, get product, add, for each food) | 4 (3 searches, 1 `log_food`) |
| Calls for a day overview with exercises and the note | 4 | 1 (`get_day`) |

The sizes are the compact JSON of the `tools/list` result through `InMemoryTransport`, divided by 4 for tokens. Many clients send the tool list to the model on each turn. Clients that load tools on demand pay less.

## What the sources say

### Tool count

No source and no part of the MCP specification gives a hard limit. The [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) sets rules for tool names only. The sources agree on the direction:

- The [Microsoft MCP guide](https://microsoft.github.io/mcp-azure-security-guide/adoption/build/tool-design/) gives a rule of thumb: one domain for each server, with 15 tools or fewer.
- [Anthropic](https://www.anthropic.com/engineering/writing-tools-for-agents) writes that more tools do not always give better results, and that overlapping tools distract agents.
- [Amplitude](https://amplitude.com/blog/lessons-from-consolidating-our-mcp-server) had 96 tools. For one customer, the tool list alone used 57% of a 200K context window. After the merge, more people used the server, and existing users did more with it.
- [Block](https://engineering.block.xyz/blog/blocks-playbook-for-designing-mcp-servers) replaced more than 30 Linear tools with 2 tools.
- The [RAG-MCP paper](https://arxiv.org/html/2505.03275v1) and informal benchmarks report that tool selection becomes less accurate as the tool count grows. The other MCP servers of the user add to the same count.

### Organization

- **Design from workflows, not from endpoints.** Block, Microsoft and Amplitude give this rule in almost the same words.
- **Merge variants into one tool with an enum.** Microsoft replaces `get_active_orders`, `get_pending_orders` and similar tools with one `get_orders` that has a `status` enum.
- **Do the chain on the server.** In an Amplitude flow of three steps, less than 5% of users got to the last step. A single call fixed it.
- **Keep one risk level in each tool.** Block recommends that a tool only reads or only writes. Clients use `readOnlyHint` and `destructiveHint` to decide when to ask the user.
- **Do not trust a `confirm: true` parameter.** Amplitude found that the model sets it every time.

### Names, descriptions and results

- Names and parameters act as prompts. Name a tool after the task of the user (Microsoft, Block).
- Write a description in 2 or 3 sentences: an action verb, the side effects, and when to use the tool (Microsoft).
- Return errors with `isError: true` and a message that tells the model how to fix the call (MCP specification, Anthropic).
- Only 1 client in 10 reads MCP resources (Amplitude), so do not put necessary information only in a resource or a prompt.

## How people use the server

The sources for this section are the issues of this repository, the README, and other nutrition MCP servers in the public directories.

Clients:

- Claude Desktop and Claude Code with `npx`.
- Cursor, next to many coding servers, where the tool count matters more.
- claude.ai and the mobile apps, through the planned remote server ([#25](https://github.com/fliptheweb/yazio-mcp/issues/25)). A user on a phone speaks short requests.

Scenarios, with the tool calls after the change:

| Scenario | Example request | Tool calls |
|---|---|---|
| Log a meal | "I had two eggs, toast and a coffee for breakfast" | `search_foods` for each food, then one `log_food` |
| Log a meal from a photo | "Log this plate" | `log_food` with quick entries, or search and `log_food` |
| Repeat a meal | "Log my usual breakfast" | `get_my_foods` (meals, recent, favorites), then `log_food` |
| Daily check | "How much protein do I still need today?" | `get_day` |
| Weekly analysis | "Analyze my eating last week" | `get_nutrition_history` |
| Correct the diary | "That was 150 g, not 200 g" and "Remove the cake" | `get_day`, then `update_diary_entry` or `delete_entries` |
| Weight and body | "Log 78.4 kg" and "How did my weight change this month?" | `log_body_value`, `get_body_history` |
| Water and exercise | "I drank 500 ml" and "I ran 30 minutes" | `log_water`, `log_exercise` |
| Cook | "Save this recipe as a Yazio recipe" | `search_foods` for each ingredient, then `create_recipe` |

## The design

Each tool keeps one risk level, and a test checks that only the `get_*` and `search_*` tools are read-only. Names drop the `user_` part, because every tool works on the signed-in user.

Some merges were not done, because they would mix two risk levels or give one parameter two meanings:

- `create_recipe` and `update_recipe` stay separate. A merged tool must be destructive, so clients would ask for confirmation on each new recipe.
- `log_exercise` and `set_activity` stay separate. One adds an entry, and the other replaces the day's values.
- `search_foods` searches one type at a time, with products as the default. A recipe search loads each recipe with its own request.
- `remove_favorite` takes the `recipe_id` of a recipe. The server finds the ID of the favorite.
- `log_food` takes a flat entry with a `type` field, in place of a union of four schemas. The server checks each entry and tells the model which field is missing.

The logging flow uses the default serving that `search_foods` returns, so `get_food` is necessary only for another serving. The 3 prompts are removed: few clients show them, and the instructions give the same steps. The 4 resources stay.

### Logic in the tools, not in the instructions

The instructions keep only when to use the server and the logging flow. The schemas and the annotations give the rest: date formats, meal names, units, which ID to use, and which tools change data. Some rules that the model had to follow are now server code:

- `log_food` calculates the amount of a product from a serving and its quantity. Before, the model multiplied the serving amount from `get_product` by hand. For an unknown serving, the error lists the servings of the product.
- `log_food`, `log_water`, `log_body_value` and `log_exercise` take an optional date. Without a date, the server uses the current time. A date without a time gets the current time of day. Before, `log_water`, `log_body_value` and `log_exercise` rejected a date without a time.
- `log_water` takes only `add_ml`, and a negative amount corrects a wrong entry. Before, a second parameter set the day's total directly. A large negative amount can still lower the total to 0. Yazio keeps one water total for each day, and the last write sets it, whatever its time.
- `log_food` returns the amount and the serving of each product entry, so the user can see how many grams were logged.
- `set_note` keeps the fields that the call leaves out. This rule was in the code before; the instructions no longer repeat it.
- `get_day` and `get_my_foods` still answer when one part fails. The failed part gets an `error` field.
- `delete_entries` returns an error when any group of entries fails, and the message says which groups were deleted.

Some things from the earlier server are left out on purpose:

- The output schemas and `structuredContent` of product search, product, goals and daily summary. Text results are enough, and the schemas cost tokens.
- A read of the last weight up to a date. `get_body_history` returns the entries newest first.
- A separate read of the goals. `get_day` returns them in `summary.goals`.

`update_diary_entry` still needs `daytime`, because Yazio requires it on each update, and the server cannot read the current meal from the entry ID alone.

### Performance

One tool can send many requests to Yazio. The server sends independent requests in parallel, and a request takes about 100 ms. A tool call of the model costs a full turn, which takes seconds, so one tool with 4 requests is faster than 4 tool calls. The sizes of the results cost more than the requests, because each result goes into the context of the model.

Three rules keep the requests and the results small:

- The server keeps each product and recipe that it loads in memory for the session, up to 1,000 of each. When the memory is full, the server drops the oldest food. The same product is in recent items, favorites, suggestions and meals, so it is loaded once. `get_food`, `log_food`, `create_recipe` and `update_recipe` always load the food again, because the user can change their own food in the Yazio app. So a write never uses old servings or nutrients. The lists of `get_day` and `get_my_foods` can show old nutrients until `get_food` loads that food again.
- `get_my_foods` gives names to the first 20 suggestions by default. Yazio returns about 100 suggestions, and each name needs one request.
- `search_foods` returns 10 products by default, without the search score, the countries and the language.

Live measurements on a real account, in the order of the calls, so later calls use the products in memory:

| Call | Before | After |
|---|---|---|
| `get_day` | 4 requests, 1,772 characters | the same |
| `search_foods` for products | 1 request, 25,870 characters | 1 request, 4,199 characters |
| `get_my_foods` suggested | 97 requests, 1.1 s, 33,117 characters | 14 requests, 0.4 s, 7,018 characters |
| `get_my_foods` with all 6 sources | 136 requests, 1.2 s, 66,345 characters | 7 requests, 0.1 s, 40,246 characters |

### Map from the earlier tools

| New tool | Earlier tools |
|---|---|
| `get_day` | `get_user_consumed_items`, `get_user_daily_summary`, `get_user_water_intake`, `get_user_exercises`, `get_user_note`, `get_user_goals` |
| `get_nutrition_history` | `get_user_daily_nutrients` |
| `get_body_values` | `get_user_body_values` |
| `get_body_history` | `get_user_weight`, `get_user_weight_history`, `get_user_body_value_history` |
| `get_profile` | `get_user`, `get_user_settings`, `get_user_dietary_preferences`, `get_user_streak`, `get_user_fastings` |
| `search_foods` | `search_products`, `search_recipes` |
| `get_food` | `get_product`, `get_recipe` |
| `get_my_foods` | `get_user_consumed_items_latest`, `get_user_suggested_products`, `get_user_favorites`, `get_user_products`, `get_user_meals`, `get_user_recipes` |
| `log_food` | `add_user_consumed_item`, `add_quick_entry`, `add_user_consumed_recipe`, `add_user_consumed_meal` |
| `update_diary_entry` | `update_user_consumed_item` |
| `log_water` | `add_user_water_intake` |
| `log_body_value` | `add_user_weight`, `add_user_body_value` |
| `update_body_value` | `update_user_body_value` |
| `log_exercise` | `add_user_exercise` |
| `set_activity` | `set_user_activity` |
| `set_note` | `set_user_note` |
| `set_goals` | `set_user_goals` |
| `delete_entries` | `remove_user_consumed_item`, `delete_user_exercise`, `delete_user_weight`, `delete_user_body_value` |
| `create_product` | `create_product` |
| `create_recipe` | `create_user_recipe` |
| `update_recipe` | `update_user_recipe` |
| `create_meal` | `create_user_meal` |
| `add_favorite` | `add_user_favorite_product`, `add_user_favorite_recipe` |
| `remove_favorite` | `remove_user_favorite_product`, `remove_user_favorite_recipe` |
| `delete_from_library` | `delete_user_product`, `delete_user_recipe`, `delete_user_meal` |

## Open questions

- **Result size.** Most tools return the raw API JSON. `get_my_foods` with all sources, `get_profile` and a recipe search return more than 25,000 characters. A later change can drop fields that the model does not need.
- **Evaluation.** A test checks the tool count, the annotations and the size of the tool list. An evaluation with a model and realistic requests does not exist yet.
- **Time zone for a remote server.** `get_day` without a date and the `log_*` tools without a date use the clock of the server. For the stdio server this is the clock of the user. A remote server must use the time zone of the user.
