import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { YazioApi } from '../src/api/index.js';
import { createServer } from '../src/server.js';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** A server on a fake Yazio. Returns what the tool answered and the diary entries that Yazio received. */
async function callTool(name: string, args: Record<string, unknown>, routes: Record<string, unknown> = {}) {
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
  const answer = await request('tools/call', { name, arguments: args });
  await server.close();

  assert.equal(answer.result?.isError, undefined, JSON.stringify(answer));
  return { text: answer.result.content[0].text as string, structured: answer.result.structuredContent, posted, requests };
}

test('add_user_consumed_item returns the ID of the entry it created', async () => {
  const { text, posted } = await callTool('add_user_consumed_item', {
    product_id: '9dd69912-becf-11e6-8839-e0071b8a8723',
    date: '2026-01-15 08:30:00',
    daytime: 'breakfast',
    amount: 150,
  });

  const sent = posted[0].products!.map((entry) => entry.id);
  assert.equal(sent.length, 1);
  assert.deepEqual(text.match(UUID), sent);
});

test('update_user_consumed_item clears the old serving when only the amount changes', async () => {
  const id = '9dd69912-becf-11e6-8839-e0071b8a0001';
  const { requests } = await callTool('update_user_consumed_item', { id, daytime: 'breakfast', amount: 120 });

  assert.equal(requests[0].method, 'PATCH');
  assert.ok(requests[0].url.endsWith(`/user/consumed-items/${id}`));
  assert.deepEqual(requests[0].body, { daytime: 'breakfast', amount: 120, serving: null, serving_quantity: null });
});

test('update_user_consumed_item changes the portions of a recipe portion', async () => {
  const id = '9dd69912-becf-11e6-8839-e0071b8a0002';
  const { requests } = await callTool('update_user_consumed_item', { id, daytime: 'dinner', portion_count: 1.5 });

  assert.deepEqual(requests[0].body, { daytime: 'dinner', portion_count: 1.5 });
});

test('add_user_consumed_item sends a null serving when none is given, or the app hides the entry', async () => {
  const { posted } = await callTool('add_user_consumed_item', {
    product_id: '9dd69912-becf-11e6-8839-e0071b8a8723',
    date: '2026-01-15 08:30:00',
    daytime: 'breakfast',
    amount: 150,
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

test('add_user_consumed_meal returns the ID of every entry it created', async () => {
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
    'add_user_consumed_meal',
    { meal_id: meal.id, date: '2026-01-15 09:00:00', daytime: 'breakfast' },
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

test('update_user_recipe recalculates the nutrients per portion and replaces the recipe', async () => {
  const id = '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc';
  const product = (name: string, kcalPerGram: number) => ({ name, producer: null, base_unit: 'g', nutrients: { 'energy.energy': kcalPerGram } });
  const { requests } = await callTool(
    'update_user_recipe',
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

test('get_user_products lists the user\'s products with their ids', async () => {
  const { text } = await callTool('get_user_products', {}, {
    '/user/products': ['9e721086-becf-11e6-9c03-e0071b8a8723'],
    '/products/9e721086-becf-11e6-9c03-e0071b8a8723': { name: 'Granola', nutrients: { 'energy.energy': 4.5 } },
  });

  assert.match(text, /"id": "9e721086-becf-11e6-9c03-e0071b8a8723"/);
  assert.match(text, /"name": "Granola"/);
});

const favoritesOf = (text: string) => JSON.parse(text.slice(text.indexOf('{')));

test('get_user_favorites names each favorite product and recipe', async () => {
  const { text } = await callTool('get_user_favorites', {}, {
    '/user/favorites/product': [
      { id: '4aa6dd13-d417-47da-ac1b-823b873ea303', product_id: '9dd69912-becf-11e6-8839-e0071b8a8723', amount: 150, serving: 'fruit.regular', serving_quantity: 1 },
    ],
    '/user/favorites/recipe': [{ id: 'e06ffe5c-6fae-441d-b8e9-847d4437f576', recipe_id: '17c69708-1e7b-4e8d-92a9-a5bcd9715bbc', portion_count: 2 }],
    '/products/9dd69912-becf-11e6-8839-e0071b8a8723': { name: 'Banana', producer: 'Farm', nutrients: { 'energy.energy': 0.9 } },
    '/recipes/17c69708-1e7b-4e8d-92a9-a5bcd9715bbc': { name: 'Nut mix' },
  });

  const favorites = favoritesOf(text);
  assert.match(text, /^Favorites \(1 products, 1 recipes\)/);
  assert.equal(favorites.products[0].name, 'Banana (Farm)');
  assert.equal(favorites.products[0].product_id, '9dd69912-becf-11e6-8839-e0071b8a8723');
  assert.equal(favorites.products[0].amount, 150);
  assert.equal(favorites.recipes[0].name, 'Nut mix');
  assert.equal(favorites.recipes[0].id, 'e06ffe5c-6fae-441d-b8e9-847d4437f576');
});

test('get_user_favorites still lists a favorite whose name cannot be read', async () => {
  const log = console.error;
  console.error = () => {};
  let text: string;
  try {
    ({ text } = await callTool('get_user_favorites', {}, {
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

test('get_user_consumed_items names each product and recipe portion and adds the nutrients of the eaten amount', async () => {
  const { text, requests } = await quietly(() =>
    callTool('get_user_consumed_items', { date: '2026-01-15' }, {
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

  const items = JSON.parse(text.slice(text.indexOf('{')));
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

test('get_user_consumed_items_latest names the products in the list and asks for the limit', async () => {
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
    callTool('get_user_consumed_items_latest', {}, {
      '/user/consumed-items/latest?limit=50': [product, simple],
      '/products/9dd69912-becf-11e6-8839-e0071b8a8723': { name: 'Banana', producer: null, nutrients: { 'energy.energy': 0.89 } },
    })
  );

  assert.ok(requests.some((r) => r.url.endsWith('/user/consumed-items/latest?limit=50')));
  const items = JSON.parse(text.slice(text.indexOf('[')));
  assert.equal(items.length, 2);
  assert.equal(items[0].name, 'Banana');
  assert.equal(items[0].nutrients['energy.energy'], 89);
  assert.deepEqual(items[1], simple);
});

test('set_user_goals sends only the goals given, with the date', async () => {
  const { requests } = await quietly(() =>
    callTool('set_user_goals', { goals: { 'energy.energy': 2000, 'nutrient.protein': 150 }, date: '2026-01-15' }, {
      '/user/goals?date=2026-01-15': { 'energy.energy': 2000 },
    })
  );

  const patch = requests.find((r) => r.method === 'PATCH');
  assert.ok(patch?.url.endsWith('/user/goals'));
  assert.deepEqual(patch.body, { goals: { 'energy.energy': 2000, 'nutrient.protein': 150 }, date: '2026-01-15' });
});

test('get_user_fastings reads no countdown and no history as text', async () => {
  const { text } = await quietly(() => callTool('get_user_fastings', {}, {
      '/user/fasting-countdowns': new Response('', { status: 404, headers: { 'Content-Type': 'text/html' } }),
      '/user/fasting-countdowns/history': [],
    }));

  assert.equal(text, 'No fasting countdown is active.\n\nNo completed fasting periods.');
});

test('get_user_daily_nutrients adds the nutrients asked for to each day', async () => {
  const { text } = await callTool(
    'get_user_daily_nutrients',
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

test('search_recipes loads only as many recipes as the limit', async () => {
  const recipe = { id: 'b1e0c7a4-0000-4000-8000-000000000001', name: 'Pasta', portion_count: 2, locale: 'en', nutrients: {}, servings: [] };
  const { text, requests } = await callTool('search_recipes', { query: 'pasta', limit: 1 }, {
    '/recipes/search?query=pasta&locale=en_US': [recipe.id, 'b1e0c7a4-0000-4000-8000-000000000002'],
    [`/recipes/${recipe.id}`]: recipe,
  });

  assert.ok(text.includes('"name": "Pasta"'));
  assert.deepEqual(requests.map((r) => r.url.replace(/^.*\/v15/, '')), ['/recipes/search?query=pasta&locale=en_US', `/recipes/${recipe.id}`]);
});

test('update_user_body_value changes blood pressure with systolic and diastolic', async () => {
  const id = 'b1e0c7a4-0000-4000-8000-000000000003';
  const { text, requests } = await callTool('update_user_body_value', { id, systolic: 118, diastolic: 76 });

  assert.equal(requests[0].method, 'PUT');
  assert.deepEqual(requests[0].body, { systolic: 118, diastolic: 76 });
  assert.match(text, /118\/76/);
});

test('add_user_body_value logs blood pressure with systolic and diastolic', async () => {
  const { requests } = await callTool('add_user_body_value', {
    type: 'bloodpressure',
    date: '2026-11-06 08:00:00',
    systolic: 120,
    diastolic: 80,
  });

  const entry = requests.find((r) => r.method === 'POST' && r.url.endsWith('/user/bodyvalues'))!.body.bloodpressure[0];
  assert.deepEqual({ ...entry, id: undefined }, { id: undefined, date: '2026-11-06 08:00:00', systolic: 120, diastolic: 80 });
});

test('add_user_body_value logs other types with value', async () => {
  const { requests } = await callTool('add_user_body_value', { type: 'ratio.fat', date: '2026-11-06 08:00:00', value: 18.5 });

  const entry = requests.find((r) => r.method === 'POST')!.body['ratio.fat'][0];
  assert.equal(entry.value, 18.5);
  assert.equal(entry.systolic, undefined);
});

test('daily summary adjusts macro targets once and preserves raw goals in both outputs', async () => {
  const date = '2026-01-15';
  const goals = { 'energy.energy': 2500, 'nutrient.protein': 100, 'nutrient.carb': 240, 'nutrient.fat': 60 };
  const { structured, text } = await callTool('get_user_daily_summary', { date }, {
    [`/user/widgets/daily-summary?date=${date}`]: { goals, activity_energy: 500, consume_activity_energy: true },
  });
  assert.deepEqual(structured.goals, goals);
  assert.deepEqual(structured.daily_nutrient_goals, {
    'energy.energy': 2500, 'nutrient.protein': 125, 'nutrient.carb': 300, 'nutrient.fat': 75,
  });
  assert.ok(text.includes(JSON.stringify(structured, null, 2)));
});

test('daily summary handles disabled activity, missing macros and invalid base energy', async () => {
  const date = '2026-01-15';
  const goals = { 'energy.energy': 2000, 'nutrient.protein': 100 };
  for (const [enabled, activity, expected] of [
    [false, 500, goals], [true, 0, goals], [true, 2000, null], [true, null, null],
  ]) {
    const { structured } = await callTool('get_user_daily_summary', { date }, {
      [`/user/widgets/daily-summary?date=${date}`]: { goals, activity_energy: activity, consume_activity_energy: enabled },
    });
    assert.deepEqual(structured.daily_nutrient_goals, expected);
  }
});
