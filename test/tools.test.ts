import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { YazioApi } from '../src/api/index.js';
import { createServer } from '../src/server.js';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** A server on a fake Yazio. Returns its answer to one request and what Yazio received. */
async function serve(name: string, args: Record<string, unknown>, routes: Record<string, unknown>) {
  const posted: { products?: { id: string }[]; simple_products?: { id: string }[]; recipe_portions?: { id: string }[] }[] = [];
  const requests: { method: string; url: string; body: any }[] = [];
  const fetchMock = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    if (url.endsWith('/oauth/token')) {
      return json({ token_type: 'bearer', access_token: 'access', refresh_token: 'refresh', expires_in: 3600 });
    }
    requests.push({ method: init.method ?? 'GET', url, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (url.endsWith('/user/consumed-items') && init.method === 'POST') {
      posted.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    const path = Object.keys(routes).find((route) => url.endsWith(route));
    if (!path) return new Response(null, { status: 204 });
    return routes[path] instanceof Response ? routes[path] : json(routes[path]);
  };
  const server = createServer(
    new YazioApi({ username: 'user@example.com', password: 'secret' }, { fetch: fetchMock as typeof fetch })
  );
  const [client, transport] = InMemoryTransport.createLinkedPair();
  await server.connect(transport);

  const answers = new Map<number, (message: any) => void>();
  client.onmessage = (message: any) => answers.get(message.id)?.(message);
  await client.start();
  let nextId = 1;
  const request = (method: string, params: unknown) =>
    new Promise<any>((resolve) => {
      const id = nextId++;
      answers.set(id, resolve);
      void client.send({ jsonrpc: '2.0', id, method, params } as any);
    });

  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' } as any);
  const answer = await request(name === LIST ? 'tools/list' : 'tools/call', { name, arguments: args });
  await server.close();
  return { answer, posted, requests };
}

const LIST = Symbol('tools/list') as unknown as string;

async function callTool(name: string, args: Record<string, unknown>, routes: Record<string, unknown> = {}) {
  const { answer, posted, requests } = await serve(name, args, routes);
  assert.equal(answer.result?.isError, undefined, JSON.stringify(answer));
  return { text: answer.result.content[0].text as string, posted, requests };
}

async function callToolRaw(name: string, args: Record<string, unknown>) {
  return (await serve(name, args, {})).answer;
}

async function listTools(): Promise<{ name: string; annotations: { readOnlyHint?: boolean } }[]> {
  return (await serve(LIST, {}, {})).answer.result.tools;
}

test('log_food returns the ID of the entry it created', async () => {
  const { text, posted } = await callTool('log_food', {
    date: '2026-01-15 08:30:00',
    daytime: 'breakfast',
    entries: [{ type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 150 }],
  });

  const sent = posted[0].products!.map((entry) => entry.id);
  assert.equal(sent.length, 1);
  assert.deepEqual(text.match(UUID), sent);
});

test('update_diary_entry clears the old serving when only the amount changes', async () => {
  const id = '9dd69912-becf-11e6-8839-e0071b8a0001';
  const { requests } = await callTool('update_diary_entry', { id, daytime: 'breakfast', amount: 120 });

  assert.equal(requests[0].method, 'PATCH');
  assert.ok(requests[0].url.endsWith(`/user/consumed-items/${id}`));
  assert.deepEqual(requests[0].body, { daytime: 'breakfast', amount: 120, serving: null, serving_quantity: null });
});

test('update_diary_entry changes the portions of a recipe portion', async () => {
  const id = '9dd69912-becf-11e6-8839-e0071b8a0002';
  const { requests } = await callTool('update_diary_entry', { id, daytime: 'dinner', portion_count: 1.5 });

  assert.deepEqual(requests[0].body, { daytime: 'dinner', portion_count: 1.5 });
});

test('log_food sends a null serving when none is given, or the app hides the entry', async () => {
  const { posted } = await callTool('log_food', {
    date: '2026-01-15 08:30:00',
    daytime: 'breakfast',
    entries: [{ type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 150 }],
  });

  assert.deepEqual(posted[0].products, [
    {
      id: posted[0].products![0].id,
      product_id: '9dd69912-becf-11e6-8839-e0071b8a8723',
      date: '2026-01-15 08:30:00',
      daytime: 'breakfast',
      amount: 150,
      serving: null,
      serving_quantity: null,
    },
  ]);
});

test('log_food logs every item of a saved meal and returns the ID of each new entry', async () => {
  const meal = {
    id: 'e06ffe5c-6fae-441d-b8e9-847d4437f576',
    name: 'Coffee',
    products: [
      { product_id: '9e721086-becf-11e6-9c03-e0071b8a8723', amount: 60, serving: 'mug.small', serving_quantity: 1, type: 'product' },
      { product_id: '8b8de2f4-e91f-4cbf-a78c-9ad14ddf96ab', amount: 25, serving: null, serving_quantity: null, type: 'product' },
    ],
    simple_products: [{ name: 'Biscuit', nutrients: { 'energy.energy': 50 }, type: 'simple_product' }],
    recipe_portions: [{ recipe_id: '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc', portion_count: 0.5, type: 'recipe_portion' }],
  };
  const { text, posted } = await callTool(
    'log_food',
    { date: '2026-01-15 09:00:00', daytime: 'breakfast', entries: [{ type: 'meal', meal_id: meal.id }] },
    { '/user/meals': [meal] }
  );

  const body = posted[0];
  const sent = [...body.products!, ...body.simple_products!, ...body.recipe_portions!].map((entry) => entry.id);
  assert.equal(sent.length, 4);
  assert.deepEqual(
    body.products!.map((entry: any) => [entry.serving, entry.serving_quantity]),
    [['mug.small', 1], [null, null]]
  );
  // The meal ID itself is in the request, not in the answer: only the new entries are listed
  assert.deepEqual(text.match(UUID), sent);
});

test('update_recipe recalculates the nutrients per portion and replaces the recipe', async () => {
  const id = '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc';
  const product = (name: string, kcalPerGram: number) => ({ name, producer: null, base_unit: 'g', nutrients: { 'energy.energy': kcalPerGram } });
  const { requests } = await callTool(
    'update_recipe',
    {
      id,
      name: 'Porridge',
      portion_count: 2,
      ingredients: [
        { product_id: '9e721086-becf-11e6-9c03-e0071b8a8723', amount: 100 },
        { product_id: '8b8de2f4-e91f-4cbf-a78c-9ad14ddf96ab', amount: 200 },
      ],
    },
    {
      '/products/9e721086-becf-11e6-9c03-e0071b8a8723': product('Oats', 3.7),
      '/products/8b8de2f4-e91f-4cbf-a78c-9ad14ddf96ab': product('Milk', 0.5),
    }
  );

  const put = requests.find((r) => r.method === 'PUT')!;
  assert.ok(put.url.endsWith(`/user/recipes/${id}`));
  assert.equal(put.body.id, id);
  // (100 g × 3.7 + 200 g × 0.5) / 2 portions
  assert.equal(put.body.nutrients['energy.energy'], 235);
  assert.deepEqual(put.body.servings.map((s: { name: string }) => s.name), ['Oats', 'Milk']);
});

test('get_my_foods lists the user\'s products with their ids', async () => {
  const { text } = await callTool('get_my_foods', { sources: ['own_products'] }, {
    '/user/products': ['9e721086-becf-11e6-9c03-e0071b8a8723'],
    '/products/9e721086-becf-11e6-9c03-e0071b8a8723': { name: 'Granola', nutrients: { 'energy.energy': 4.5 } },
  });

  assert.match(text, /"id": "9e721086-becf-11e6-9c03-e0071b8a8723"/);
  assert.match(text, /"name": "Granola"/);
});

const favoritesOf = (text: string) => JSON.parse(text.slice(text.indexOf('{'))).favorites;

test('get_my_foods names each favorite product and recipe', async () => {
  const { text } = await callTool('get_my_foods', { sources: ['favorites'] }, {
    '/user/favorites/product': [
      { id: '4aa6dd13-d417-47da-ac1b-823b873ea303', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 150, serving: 'fruit.regular', serving_quantity: 1 },
    ],
    '/user/favorites/recipe': [{ id: 'e06ffe5c-6fae-441d-b8e9-847d4437f576', recipe_id: '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc', portion_count: 2 }],
    '/products/9dd69912-becf-11e6-8839-e0071b8a8723': { name: 'Banana', producer: 'Farm', nutrients: { 'energy.energy': 0.9 } },
    '/recipes/17c69708-1e7b-4e8d-92a9-a5bcd9715bbc': { name: 'Nut mix' },
  });

  const favorites = favoritesOf(text);
  assert.equal(favorites.products[0].name, 'Banana (Farm)');
  assert.equal(favorites.products[0].product_id, '9dd69912-becf-11e6-8839-e0071b8a8723');
  assert.equal(favorites.products[0].amount, 150);
  assert.equal(favorites.recipes[0].name, 'Nut mix');
  assert.equal(favorites.recipes[0].id, 'e06ffe5c-6fae-441d-b8e9-847d4437f576');
});

test('get_my_foods still lists a favorite whose name cannot be read', async () => {
  const log = console.error;
  console.error = () => {};
  let text: string;
  try {
    ({ text } = await callTool('get_my_foods', { sources: ['favorites'] }, {
      '/user/favorites/product': [{ id: '4aa6dd13-d417-47da-ac1b-823b873ea303', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 100 }],
      '/user/favorites/recipe': [],
    }));
  } finally {
    console.error = log;
  }

  const favorites = favoritesOf(text);
  assert.equal(favorites.products.length, 1);
  assert.equal(favorites.products[0].name, null);
  assert.equal(favorites.products[0].product_id, '9dd69912-becf-11e6-8839-e0071b8a8723');
});

/** Runs fn with the schema warnings of partial mock responses silenced */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const log = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = log;
  }
}

test('get_day names each product and recipe portion and adds the nutrients of the eaten amount', async () => {
  const { text, requests } = await quietly(() =>
    callTool('get_day', { date: '2026-01-15' }, {
      '/user/consumed-items?date=2026-01-15': {
        products: [
          { id: 'a1', date: '2026-01-15 08:30:00', daytime: 'breakfast', type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 150, serving: null, serving_quantity: null },
          { id: 'a2', date: '2026-01-15 16:00:00', daytime: 'snack', type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 100, serving: null, serving_quantity: null },
          { id: 'a3', date: '2026-01-15 12:00:00', daytime: 'lunch', type: 'product', product_id: 'f0a0d6b2-0000-4000-8000-000000000000', amount: 50, serving: null, serving_quantity: null },
        ],
        recipe_portions: [{ id: 'r1', date: '2026-01-15 19:00:00', daytime: 'dinner', recipe_id: '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc', portion_count: 2 }],
        simple_products: [{ id: 's1', date: '2026-01-15 10:00:00', daytime: 'snack', name: 'Cookie', nutrients: { 'energy.energy': 120 } }],
      },
      '/products/9dd69912-becf-11e6-8839-e0071b8a8723': {
        name: 'Banana',
        producer: 'Farm',
        nutrients: { 'energy.energy': 0.89, 'nutrient.carb': 0.228, 'nutrient.protein': 0.011, 'nutrient.fat': 0.003, 'vitamin.c': 0.0001 },
      },
      '/recipes/17c69708-1e7b-4e8d-92a9-a5bcd9715bbc': { name: 'Nut mix', nutrients: { 'energy.energy': 300, 'nutrient.protein': 10 } },
    })
  );

  const items = JSON.parse(text.slice(text.indexOf('{'))).entries;
  assert.equal(items.products[0].name, 'Banana (Farm)');
  assert.equal(items.products[0].id, 'a1');
  assert.deepEqual(items.products[0].nutrients, { 'energy.energy': 133.5, 'nutrient.carb': 34.2, 'nutrient.protein': 1.7, 'nutrient.fat': 0.5 });
  assert.equal(items.products[1].nutrients['energy.energy'], 89);
  // A product that cannot be read stays listed
  assert.equal(items.products[2].name, null);
  assert.equal(items.products[2].product_id, 'f0a0d6b2-0000-4000-8000-000000000000');
  assert.equal(items.recipe_portions[0].name, 'Nut mix');
  assert.deepEqual(items.recipe_portions[0].nutrients, { 'energy.energy': 600, 'nutrient.protein': 20 });
  assert.deepEqual(items.simple_products[0], { id: 's1', date: '2026-01-15 10:00:00', daytime: 'snack', name: 'Cookie', nutrients: { 'energy.energy': 120 } });
  // Each product is loaded once
  assert.equal(requests.filter((r) => r.url.includes('/products/9dd69912')).length, 1);
});

test('get_my_foods recent names the products in the list and asks for the limit', async () => {
  const product = {
    id: 'c1b66657-00de-40ea-bee0-399919b4b993',
    date: '2026-02-09 00:02:43',
    daytime: 'dinner',
    type: 'product',
    product_id: '9dd69912-becf-11e6-8839-e0071b8a8723',
    amount: 100,
    serving: null,
    serving_quantity: null,
  };
  const simple = {
    id: 'c7d11334-f8d6-4da1-813d-57d9cc818532',
    date: '2026-02-09 00:01:00',
    daytime: 'dinner',
    type: 'simple_product',
    name: 'Pancakes',
    nutrients: { 'energy.energy': 368 },
  };
  const { text, requests } = await quietly(() =>
    callTool('get_my_foods', { sources: ['recent'] }, {
      '/user/consumed-items/latest?limit=50': [product, simple],
      '/products/9dd69912-becf-11e6-8839-e0071b8a8723': { name: 'Banana', producer: null, nutrients: { 'energy.energy': 0.89 } },
    })
  );

  assert.ok(requests.some((r) => r.url.endsWith('/user/consumed-items/latest?limit=50')));
  const items = JSON.parse(text.slice(text.indexOf('{'))).recent;
  assert.equal(items.length, 2);
  assert.equal(items[0].name, 'Banana');
  assert.equal(items[0].nutrients['energy.energy'], 89);
  assert.deepEqual(items[1], simple);
});

test('set_goals sends only the goals given, with the date', async () => {
  const { requests } = await quietly(() =>
    callTool('set_goals', { goals: { 'energy.energy': 2000, 'nutrient.protein': 150 }, date: '2026-01-15' }, {
      '/user/goals?date=2026-01-15': { 'energy.energy': 2000 },
    })
  );

  const patch = requests.find((r) => r.method === 'PATCH');
  assert.ok(patch?.url.endsWith('/user/goals'));
  assert.deepEqual(patch.body, { goals: { 'energy.energy': 2000, 'nutrient.protein': 150 }, date: '2026-01-15' });
});

test('get_profile reads no fasting countdown as null', async () => {
  const { text } = await quietly(() => callTool('get_profile', { include: ['fastings'] }, {
      '/user/fasting-countdowns': new Response('', { status: 404, headers: { 'Content-Type': 'text/html' } }),
      '/user/fasting-countdowns/history': [],
    }));

  assert.deepEqual(JSON.parse(text.slice(text.indexOf('{'))), { fastings: { active_countdown: null, completed: [] } });
});

test('get_nutrition_history adds the nutrients asked for to each day', async () => {
  const { text } = await callTool(
    'get_nutrition_history',
    { start: '2026-11-01', end: '2026-11-02', nutrients: ['nutrient.sugar'] },
    {
      '/nutrients-daily?start=2026-11-01&end=2026-11-02': [
        { date: '2026-11-01', energy: 1800, carb: 200, protein: 90, fat: 60, energy_goal: 2000 },
      ],
      '/specific-nutrient-daily?start=2026-11-01&end=2026-11-02&nutrient=nutrient.sugar': { '2026-11-01': 40, '2026-11-02': 5 },
    }
  );

  const days = JSON.parse(text.slice(text.indexOf('[')));
  assert.deepEqual(days, [
    { date: '2026-11-01', energy: 1800, carb: 200, protein: 90, fat: 60, energy_goal: 2000, 'nutrient.sugar': 40 },
    { date: '2026-11-02', 'nutrient.sugar': 5 },
  ]);
});

test('search_foods loads only as many recipes as the limit', async () => {
  const recipe = { id: 'b1e0c7a4-0000-4000-8000-000000000001', name: 'Pasta', portion_count: 2, locale: 'en', nutrients: {}, servings: [] };
  const { text, requests } = await callTool('search_foods', { query: 'pasta', type: 'recipe', limit: 1 }, {
    '/recipes/search?query=pasta&locale=en_US': [recipe.id, 'b1e0c7a4-0000-4000-8000-000000000002'],
    [`/recipes/${recipe.id}`]: recipe,
  });

  assert.ok(text.includes('"name": "Pasta"'));
  assert.deepEqual(requests.map((r) => r.url.replace(/^.*\/v15/, '')), ['/recipes/search?query=pasta&locale=en_US', `/recipes/${recipe.id}`]);
});

test('update_body_value changes blood pressure with systolic and diastolic', async () => {
  const id = 'b1e0c7a4-0000-4000-8000-000000000003';
  const { text, requests } = await callTool('update_body_value', { id, systolic: 118, diastolic: 76 });

  assert.equal(requests[0].method, 'PUT');
  assert.deepEqual(requests[0].body, { systolic: 118, diastolic: 76 });
  assert.match(text, /118\/76/);
});

test('log_body_value logs blood pressure with systolic and diastolic', async () => {
  const { requests } = await callTool('log_body_value', {
    type: 'bloodpressure',
    date: '2026-11-06 08:00:00',
    systolic: 120,
    diastolic: 80,
  });

  const entry = requests.find((r) => r.method === 'POST' && r.url.endsWith('/user/bodyvalues'))!.body.bloodpressure[0];
  assert.deepEqual({ ...entry, id: undefined }, { id: undefined, date: '2026-11-06 08:00:00', systolic: 120, diastolic: 80 });
});

test('log_body_value logs other types with value', async () => {
  const { requests } = await callTool('log_body_value', { type: 'ratio.fat', date: '2026-11-06 08:00:00', value: 18.5 });

  const entry = requests.find((r) => r.method === 'POST')!.body['ratio.fat'][0];
  assert.equal(entry.value, 18.5);
  assert.equal(entry.systolic, undefined);
});

test('log_body_value logs weight like any other type', async () => {
  const { requests } = await callTool('log_body_value', { type: 'weight', date: '2026-11-06 08:00:00', value: 78.4 });

  assert.equal(requests.find((r) => r.method === 'POST')!.body.weight[0].value, 78.4);
});

test('log_food sends products, quick entries and recipe portions of one meal in one request', async () => {
  const { text, posted } = await callTool('log_food', {
    date: '2026-01-15 08:30:00',
    daytime: 'breakfast',
    entries: [
      { type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 120, serving: 'piece', serving_quantity: 2 },
      { type: 'quick', name: 'Coffee with milk', energy: 40, fat: 2 },
      { type: 'recipe', recipe_id: '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc', portion_count: 0.5 },
    ],
  });

  assert.equal(posted.length, 1);
  const body = posted[0] as any;
  assert.deepEqual([body.products[0].serving, body.products[0].serving_quantity], ['piece', 2]);
  assert.deepEqual(body.simple_products[0].nutrients, { 'energy.energy': 40, 'nutrient.fat': 2 });
  assert.equal(body.recipe_portions[0].portion_count, 0.5);
  assert.equal(text.match(UUID)!.length, 3);
});

test('log_food refuses a product entry without an amount or a serving', async () => {
  const answer = await callToolRaw('log_food', {
    date: '2026-01-15',
    daytime: 'lunch',
    entries: [{ type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723' }],
  });

  assert.equal(answer.result.isError, true);
  assert.match(answer.result.content[0].text, /product_id, and amount or serving/);
});

test('delete_entries sends each type of entry to its own endpoint', async () => {
  const { requests } = await callTool('delete_entries', {
    entries: [
      { type: 'food', id: 'b1e0c7a4-0000-4000-8000-000000000011' },
      { type: 'food', id: 'b1e0c7a4-0000-4000-8000-000000000012' },
      { type: 'exercise', id: 'b1e0c7a4-0000-4000-8000-000000000013' },
      { type: 'body_value', id: 'b1e0c7a4-0000-4000-8000-000000000014' },
    ],
  });

  const deleted = Object.fromEntries(requests.map((r) => [r.url.replace(/^.*\/v15/, ''), r.body]));
  assert.deepEqual(deleted, {
    '/user/consumed-items': ['b1e0c7a4-0000-4000-8000-000000000011', 'b1e0c7a4-0000-4000-8000-000000000012'],
    '/user/exercises/trainings': ['b1e0c7a4-0000-4000-8000-000000000013'],
    '/user/bodyvalues': ['b1e0c7a4-0000-4000-8000-000000000014'],
  });
});

test('remove_favorite finds the favorite of a recipe by its recipe_id', async () => {
  const { requests } = await callTool('remove_favorite', { type: 'recipe', id: '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc' }, {
    '/user/favorites/recipe': [{ id: 'e06ffe5c-6fae-441d-b8e9-847d4437f576', recipe_id: '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc', portion_count: 1 }],
  });

  const removal = requests.find((r) => r.method === 'DELETE')!;
  assert.ok(removal.url.includes('e06ffe5c-6fae-441d-b8e9-847d4437f576'));
});

test('every tool that changes data says so in its annotations', async () => {
  const tools = await listTools();
  const readOnly = tools.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name);

  assert.equal(tools.length, 25);
  assert.deepEqual(readOnly, tools.filter((tool) => /^(get_|search_)/.test(tool.name)).map((tool) => tool.name));
  assert.ok(JSON.stringify(tools).length < 36000, 'the tool list stays small');
});

test('log_food calculates the amount from a serving of the product', async () => {
  const { posted, text } = await quietly(() =>
    callTool(
      'log_food',
      { daytime: 'snack', entries: [{ type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', serving: 'piece', serving_quantity: 2 }] },
      { '/products/9dd69912-becf-11e6-8839-e0071b8a8723': { name: 'Egg', servings: [{ serving: 'piece', amount: 55 }], nutrients: {} } },
    )
  );

  const entry = (posted[0] as any).products[0];
  assert.equal(entry.amount, 110);
  assert.match(text, /"amount": 110/);
  assert.match(entry.date, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

test('log_food names the servings of a product when the serving is unknown', async () => {
  const answer = await quietly(() =>
    serve(
      'log_food',
      { daytime: 'snack', entries: [{ type: 'product', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', serving: 'cup', serving_quantity: 1 }] },
      { '/products/9dd69912-becf-11e6-8839-e0071b8a8723': { name: 'Egg', servings: [{ serving: 'piece', amount: 55 }], nutrients: {} } },
    )
  );

  assert.equal(answer.answer.result.isError, true);
  assert.match(answer.answer.result.content[0].text, /Egg has no serving "cup"\. Its servings: piece/);
});

test('log_body_value gives a date without time the current time of day', async () => {
  const { requests } = await callTool('log_body_value', { type: 'weight', date: '2026-11-06', value: 78 });

  assert.match(requests.find((r) => r.method === 'POST')!.body.weight[0].date, /^2026-11-06 \d{2}:\d{2}:\d{2}$/);
});

test('get_day still answers when the note cannot be read', async () => {
  const { text } = await quietly(() =>
    callTool('get_day', { date: '2026-01-15' }, {
      '/user/consumed-items?date=2026-01-15': { products: [], recipe_portions: [], simple_products: [] },
      '/user/feeling?date=2026-01-15': new Response('', { status: 404 }),
    })
  );

  const day = JSON.parse(text.slice(text.indexOf('{')));
  assert.deepEqual(day.entries.products, []);
  assert.match(day.note.error, /404/);
});

test('delete_entries reports which groups failed as an error', async () => {
  const answer = await quietly(() =>
    serve('delete_entries', {
      entries: [
        { type: 'food', id: 'b1e0c7a4-0000-4000-8000-000000000021' },
        { type: 'exercise', id: 'b1e0c7a4-0000-4000-8000-000000000022' },
      ],
    }, { '/user/exercises/trainings': new Response('', { status: 500 }) })
  );

  assert.equal(answer.answer.result.isError, true);
  assert.match(answer.answer.result.content[0].text, /Deleted 1 food entries/);
  assert.match(answer.answer.result.content[0].text, /Failed to delete the exercise entries/);
});

test('log_water corrects the total with a negative amount, down to 0', async () => {
  const { requests } = await callTool('log_water', { date: '2026-01-15 10:00:00', add_ml: -500 }, {
    '/user/water-intake?date=2026-01-15': { water_intake: 300 },
  });

  assert.deepEqual(requests.find((r) => r.method === 'POST')!.body, [{ date: '2026-01-15 10:00:00', water_intake: 0 }]);
});

test('log_water adds to the day of a date without a time', async () => {
  const { text, requests } = await callTool('log_water', { date: '2026-01-15', add_ml: 250 }, {
    '/user/water-intake?date=2026-01-15': { water_intake: 1000 },
  });

  const entry = requests.find((r) => r.method === 'POST')!.body[0];
  assert.match(entry.date, /^2026-01-15 \d{2}:\d{2}:\d{2}$/);
  assert.equal(entry.water_intake, 1250);
  assert.match(text, /1250 ml/);
});

test('get_my_foods reads a product once when two sources list it', async () => {
  const productId = '9dd69912-becf-11e6-8839-e0071b8a8723';
  const { requests } = await quietly(() =>
    callTool('get_my_foods', { sources: ['recent', 'favorites'] }, {
      '/user/consumed-items/latest?limit=50': [
        { id: 'c1b66657-00de-40ea-bee0-399919b4b993', date: '2026-02-09 00:02:43', daytime: 'dinner', type: 'product', product_id: productId, amount: 100, serving: null, serving_quantity: null },
      ],
      '/user/favorites/product': [{ id: '4aa6dd13-d417-47da-ac1b-823b873ea303', product_id: productId, amount: 150, serving: null, serving_quantity: null }],
      '/user/favorites/recipe': [],
      [`/products/${productId}`]: { name: 'Banana', producer: null, nutrients: { 'energy.energy': 0.89 } },
    })
  );

  assert.equal(requests.filter((r) => r.url.endsWith(`/products/${productId}`)).length, 1);
});

test('get_my_foods suggested names only the first 20 suggestions by default', async () => {
  const suggestions = Array.from({ length: 30 }, (_, i) => ({
    product_id: `9dd69912-becf-11e6-8839-${String(i).padStart(12, '0')}`,
    amount: 100,
    serving: null,
    serving_quantity: null,
  }));
  const { text, requests } = await quietly(() =>
    callTool('get_my_foods', { sources: ['suggested'] }, { '&daytime=breakfast': suggestions })
  );

  assert.equal(JSON.parse(text.slice(text.indexOf('{'))).suggested.length, 20);
  assert.equal(requests.filter((r) => /\/products\/[0-9a-f-]+$/.test(r.url)).length, 20);
});

test('search_foods returns 10 products by default, without the search metadata', async () => {
  const products = Array.from({ length: 30 }, (_, i) => ({
    score: 100 - i,
    name: `Chicken ${i}`,
    product_id: `9cd77806-becf-11e6-ac9b-${String(i).padStart(12, '0')}`,
    serving: 'whole',
    serving_quantity: 1,
    amount: 58,
    base_unit: 'g',
    producer: null,
    is_verified: true,
    nutrients: { 'energy.energy': 1.97, 'nutrient.carb': 0, 'nutrient.protein': 0.298, 'nutrient.fat': 0.078 },
    countries: ['US'],
    language: 'en',
  }));
  const { text } = await callTool('search_foods', { query: 'chicken' }, { 'locales=en_US': products });

  const results = JSON.parse(text.slice(text.indexOf('[')));
  assert.equal(results.length, 10);
  assert.deepEqual(Object.keys(results[0]).sort(), ['amount', 'base_unit', 'is_verified', 'name', 'nutrients', 'producer', 'product_id', 'serving', 'serving_quantity']);
});
