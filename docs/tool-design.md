# Tool design: research and proposal

This document collects public best practices for MCP tool design. It compares them with the current server and proposes a smaller set of tools. It changes no code. Each step of the plan at the end is one separate pull request.

## The current server

| Measure | Value |
|---|---|
| Tools | 54 |
| Size of the `tools/list` result | 60,924 characters, about 15,200 tokens |
| Size of the server instructions | about 700 tokens |
| Prompts | 3 |
| Resources | 1 group of JSON resources |

Most clients send the full tool list to the model on each turn. Thus a user pays about 15,000 tokens of context before the first message, also when the conversation is not about food.

The tools mirror the Yazio API, with one tool for each endpoint. Many tools are variants of one operation:

- 4 tools add a diary entry: `add_user_consumed_item`, `add_quick_entry`, `add_user_consumed_recipe`, `add_user_consumed_meal`.
- 4 tools remove an entry of a different type: `remove_user_consumed_item`, `delete_user_weight`, `delete_user_body_value`, `delete_user_exercise`.
- 4 tools manage favorites: add and remove, for products and for recipes.
- 6 tools read one part of a day: items, summary, water, exercises, note, goals.
- 6 tools list the food of the user: recent, suggested, favorites, own products, saved meals, own recipes.

## What the sources say

### Tool count

No source and no part of the MCP specification gives a hard limit. The [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) sets rules for tool names only. The sources agree on the direction:

- The [Microsoft MCP guide](https://microsoft.github.io/mcp-azure-security-guide/adoption/build/tool-design/) gives a rule of thumb: one domain for each server, with 15 tools or fewer.
- [Anthropic](https://www.anthropic.com/engineering/writing-tools-for-agents) writes that more tools do not always give better results, and that overlapping tools distract agents.
- [Amplitude](https://amplitude.com/blog/lessons-from-consolidating-our-mcp-server) had 96 tools. For one customer, the tool list alone used 57% of a 200K context window. After the merge, more people used the server, and existing users did more with it.
- [Block](https://engineering.block.xyz/blog/blocks-playbook-for-designing-mcp-servers) replaced more than 30 Linear tools with 2 tools.
- The [RAG-MCP paper](https://arxiv.org/html/2505.03275v1) and informal benchmarks ([example](https://dev.to/ji_ai/mcp-tool-sprawl-why-40-tools-wreck-tool-selection-accuracy-2pnk)) show that tool selection becomes less accurate somewhere between 20 and 50 tools. The other MCP servers of the user add to the same count.

### Organization

- **Design from workflows, not from endpoints.** Block, Microsoft and Amplitude give this rule in almost the same words. Do not generate one tool for each API route.
- **Merge variants into one tool with an enum.** Microsoft replaces `get_active_orders`, `get_pending_orders` and similar tools with one `get_orders` that has a `status` enum. Amplitude merged 9 cohort tools into 1.
- **Do the chain on the server.** Amplitude had a three-step flow: query, render, save. Only 20% of users got to the second step, and less than 5% got to the third. A single call fixed it. Anthropic gives the example `get_customer_context` in place of three lookups.
- **Keep one risk level in each tool.** Block recommends that a tool only reads or only writes. Clients use `readOnlyHint` and `destructiveHint` to decide when to ask the user. A merged tool must not mix a read with a delete.
- **Do not trust a `confirm: true` parameter.** Amplitude found that the model sets it every time.

### Names, descriptions and results

- Names and parameters act as prompts. Name a tool after the task of the user (Microsoft, Block).
- Write a description in 2 or 3 sentences: an action verb, the side effects, and when to use the tool (Microsoft).
- Return the fields that the model needs, such as names, and omit internal fields. Anthropic measured 72 tokens for a concise result and 206 tokens for a detailed one.
- Return errors with `isError: true` and a message that tells the model how to fix the call (MCP specification, Anthropic).
- Long instructions cost tokens on each connection. Amplitude moved them into skills that the model loads only when necessary. Only 1 client in 10 reads MCP resources, so do not put necessary information only in a resource.

## How people use the server

The sources for this section are the issues and pull requests of this repository, the README, and other nutrition MCP servers in the public directories ([Nutrition MCP](https://mcp.so/servers/nutrition-mcp), [metri](https://mcpservers.org/servers/metri-diary-com), [Remembite](https://mcpservers.org/servers/remembite-com-connect)).

### Clients

- Claude Desktop and Claude Code with `npx`. This is the main path today.
- Cursor. Users add the server next to many coding servers, so the tool count matters more there.
- claude.ai in a browser and the mobile apps. These need the remote server ([#25](https://github.com/fliptheweb/yazio-mcp/issues/25)). On a phone, the user speaks short requests, and the model must choose the correct tool on the first try.
- Self-hosted deployments, for example on a Raspberry Pi ([dm807cam/yazio-mcp](https://github.com/dm807cam/yazio-mcp)).

### Scenarios

| Scenario | Example request | Tool calls today |
|---|---|---|
| Log a meal from text or voice | "I had two eggs, toast and a coffee for breakfast" | 3 calls for each food: search, get product, add. 9 calls for this example. |
| Log a meal from a photo | "Log this plate" | The model estimates the food, then logs each part, or adds a quick entry. |
| Log a forgotten meal | "Add 200 g of salmon to yesterday's dinner" | 3 calls |
| Daily check | "How much protein do I still need today?" | 2 or 3 calls: items or summary, then goals |
| Day overview | "What did I eat today, and did I train?" | Up to 5 calls: items, water, exercises, note, goals |
| Weekly analysis | "Analyze my eating last week" | 1 call (`get_user_daily_nutrients`) |
| Weight and body | "Log 78.4 kg" and "How did my weight change this month?" | 1 call each |
| Correct the diary | "That was 150 g, not 200 g" and "Remove the cake" | 2 calls: read the day, then update or remove |
| Repeat a meal | "Log my usual breakfast" | 2 calls: list saved meals or recent items, then add |
| Cook | "Save this recipe from the web as a Yazio recipe" | 1 search for each ingredient, then create the recipe |
| Plan | "What can I eat for dinner to hit my goals?" | Day overview and goals, then search |

The most frequent scenarios are logging and the daily check. Both need many calls today. Each extra call is one more chance for the model to stop, to choose the wrong tool or to use the wrong ID ([#3](https://github.com/fliptheweb/yazio-mcp/issues/3), [#56](https://github.com/fliptheweb/yazio-mcp/issues/56)).

## Proposal: 54 tools to 22

The proposal groups the tools by the task of the user. Each tool keeps one risk level, so the annotations stay correct. Names drop the `user_` part, because every tool works on the signed-in user.

### Read (7 tools, all `readOnlyHint: true`)

| New tool | Replaces | Notes |
|---|---|---|
| `get_day` | `get_user_consumed_items`, `get_user_daily_summary`, `get_user_water_intake`, `get_user_exercises`, `get_user_note`, `get_user_goals` | One call answers "how am I doing today". It returns the named entries by meal, the totals, the goals and what is left of each goal, the water, the exercises, the steps and the note. An `include` parameter can limit the parts. |
| `get_nutrition_history` | `get_user_daily_nutrients` | Daily totals over a date range. |
| `get_body_history` | `get_user_weight`, `get_user_weight_history`, `get_user_body_values`, `get_user_body_value_history` | Weight becomes one more `type`. Without a range, it returns the last value. |
| `get_profile` | `get_user`, `get_user_settings`, `get_user_dietary_preferences`, `get_user_streak`, `get_user_fastings` | One call with an `include` parameter. |
| `search_foods` | `search_products`, `search_recipes` | A `types` parameter selects products, recipes or both. |
| `get_food` | `get_product`, `get_recipe` | A `type` parameter selects a product or a recipe. |
| `get_my_foods` | `get_user_consumed_items_latest`, `get_user_suggested_products`, `get_user_favorites`, `get_user_products`, `get_user_meals`, `get_user_recipes` | A `source` enum: `recent`, `suggested`, `favorites`, `own_products`, `meals`, `recipes`. This is the first place to look for "my usual breakfast". |

### Diary writes (8 tools)

| New tool | Replaces | Annotations |
|---|---|---|
| `log_food` | `add_user_consumed_item`, `add_quick_entry`, `add_user_consumed_recipe`, `add_user_consumed_meal` | Not destructive. It takes a list of entries, and each entry is a product, a recipe, a saved meal or a quick entry. "Eggs, toast and coffee" becomes one call. |
| `update_diary_entry` | `update_user_consumed_item` | Destructive, idempotent. |
| `log_water` | `add_user_water_intake` | Not destructive. |
| `log_body_value` | `add_user_weight`, `add_user_body_value` | Not destructive. Weight is one more `type`. |
| `update_body_value` | `update_user_body_value` | Destructive, idempotent. |
| `log_exercise` | `add_user_exercise`, `set_user_activity` | An exercise adds an entry. The steps of a day replace the old value, so this merge needs a decision (see "Open questions"). |
| `set_note` | `set_user_note` | Destructive, idempotent. |
| `set_goals` | `set_user_goals` | Destructive, idempotent. |

### Deletes (1 tool)

| New tool | Replaces | Annotations |
|---|---|---|
| `delete_entries` | `remove_user_consumed_item`, `delete_user_weight`, `delete_user_body_value`, `delete_user_exercise` | Destructive. It takes a list of `{ type, id }`. "Remove everything from lunch" becomes one call. |

### Food library (6 tools)

| New tool | Replaces | Annotations |
|---|---|---|
| `create_product` | `create_product` | Not destructive. |
| `save_recipe` | `create_user_recipe`, `update_user_recipe` | Without an `id`, it creates a recipe. With an `id`, it replaces one. Destructive. |
| `save_meal` | `create_user_meal` | Not destructive. |
| `add_favorite` | `add_user_favorite_product`, `add_user_favorite_recipe` | Not destructive. |
| `remove_favorite` | `remove_user_favorite_product`, `remove_user_favorite_recipe` | Destructive. |
| `delete_from_library` | `delete_user_product`, `delete_user_recipe`, `delete_user_meal` | Destructive. A `type` parameter selects the item. |

### Total

| Group | Tools |
|---|---|
| Read | 7 |
| Diary writes | 8 |
| Deletes | 1 |
| Food library | 6 |
| **Total** | **22** |

22 is above the rule of thumb of 15, because this server covers more than one area of the Yazio app. A count of 15 is possible if the library tools merge further. Then one tool must take very different inputs, and its schema becomes harder for the model to read. The gain in tokens is small.

### Other changes

- **Return names with every ID.** The model must not need a second call to get a name. Many tools do this already.
- **Keep the instructions short.** With 22 tools, the instructions can drop the list of tool pairs. They keep the conventions (dates, units, meals) and the logging flow.
- **Remove the prompts.** Few clients show MCP prompts, and the instructions and descriptions give the same steps. The prompts also name the old tools.
- **Keep resources optional.** Do not put information only in a resource.

## Plan

Each step is one pull request that leaves the server in a working state. The old tools go away in the same pull request as the new tool, without aliases.

1. Add a small evaluation: about 20 realistic requests from the scenario table, each with a result that a script can check. Count the tool calls, the errors and the size of `tools/list`. Run it before and after each later step (Anthropic, Amplitude).
2. `get_day`. It has the largest effect on the daily check and on corrections.
3. `log_food` with a list of entries. It has the largest effect on logging.
4. `delete_entries`.
5. The body tools: `get_body_history`, `log_body_value`.
6. `get_my_foods`, `search_foods`, `get_food`.
7. `get_profile`.
8. The library tools.
9. The instructions, the prompts, the README and `manifest.json`.

## Open questions

- **Activity steps.** `set_user_activity` replaces the steps of the day, and `add_user_exercise` adds an entry. One tool with two behaviors can surprise the model. The alternative is to keep `set_activity` as a separate tool, which gives 23 tools.
- **Breaking change.** New names break the allowed-tools lists that users keep in their clients. The release notes must list the old and the new names.
- **`log_food` and the app cache.** The app can hide entries that the server adds after the app shows a day (see the README). A list of entries does not change this. The result must still return the ID of each new entry.
