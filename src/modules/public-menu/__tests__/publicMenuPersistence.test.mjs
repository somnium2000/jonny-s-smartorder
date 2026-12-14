import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { chromium, devices, expect, webkit } from '@playwright/test';
import { createServer } from 'vite';
import { isDefinitivePublicOrderRejection } from '../utils/publicMenuApiError.js';
import { PUBLIC_MENU_CATALOG_REFRESH_EVENT } from '../utils/publicMenuCatalogRefresh.js';
import { buildCartLine, reconcileCartItems } from '../utils/publicMenuCartItems.js';

const DRAFT_KEY = 'public-menu-draft-v2';
const PICKUP_CATALOG_KEY = 'pm_catalog_snapshot::1::pickup';
const JOURNAL_PREFIX = 'public-menu-order-v1:';
const CSRF = 'a'.repeat(64);
const BRANCH_A = 'Sucursal Norte';
const BRANCH_B = 'Sucursal Sur';
const SIMPLE = 'Papas Norte';
const SOUTH = 'Papas Sur';
const CONFIGURED = 'Tacos Birria';
const DRINK = 'ADRENALINA PEQUENA';
const NOTE = 'nota de prueba privada';
const ADDRESS = 'dirección sintética';
const REFERENCE = 'referencia sintética';
const PROOF = 'comprobante sintético';

const customer = (id, sid) => ({
  id_usuario: id + 10,
  id_cliente: id,
  tipo_usuario: 'CLIENTE',
  sid,
  nombre_completo: 'Cliente Sintético',
  telefono_cliente: '12345678',
  correo_cliente: 'cliente@prueba.invalid'
});

const item = (id, nombre, price) => ({
  id_detalle_menu: id,
  tipo_item: 'RECETA',
  id_item_base: id + 100,
  nombre,
  categoria: { nombre: 'Snacks', nombre_producto: 'Snacks' },
  precio: { final: price },
  disponibilidad: { available: true },
  extras_opciones: [],
  salsas_permitidas: []
});

const testApi = () => ({
  user: customer(1, 'sesion-sintetica-A'),
  branches: [
    { id_sucursal: 1, nombre_sucursal: BRANCH_A, slug: 'norte', isOpen: true },
    { id_sucursal: 2, nombre_sucursal: BRANCH_B, slug: 'sur', isOpen: true }
  ],
  catalog: {
    1: [
      item(11, SIMPLE, 50),
      {
        ...item(12, CONFIGURED, 70),
        extras_opciones: [{ id_extra: 'bacon', nombre: 'Bacon', precio_adicional: 10 }],
        salsas_permitidas: [{ id_salsa: 4, nombre: 'BBQ', disponible: true }],
        salsas_requiere_seleccion: true,
        salsas_componentes: [{
          id_receta: 112, unidades_base: 6, multiplicador: 1,
          reglas: [{ min_unidades: 1, max_unidades: null, salsas_requeridas: 1 }]
        }]
      }
    ],
    2: [item(21, SOUTH, 110)]
  },
  catalogResponses: new Map(),
  catalogRequests: [],
  creates: [],
  recoveries: [],
  closures: [],
  meRequests: 0,
  unexpected: [],
  failCreateResponse: false,
  createResponses: [],
  recoveryResponses: [],
  closeResponses: [],
  closed: new Set(),
  committed: new Map()
});

const setupPage = async (page, origin, { type = /Retiro en local/, branch = BRANCH_A } = {}) => {
  await page.goto(origin + '/menu-publico/menu');
  const chooser = page.getByRole('dialog', { name: /seleccione la sucursal/i });
  await chooser.getByRole('button', { name: new RegExp(branch, 'i') }).click();
  await chooser.getByRole('button', { name: type }).click();
  await chooser.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('button', { name: 'Sucursal: ' + branch })).toBeVisible();
};

const selectCategory = async (page) => {
  const navigation = page.getByRole('navigation', { name: 'Categorias del menu' });
  const toggle = page.getByRole('button', { name: 'Menú', exact: true });
  await expect(navigation.or(toggle).first()).toBeVisible();
  if (await toggle.isVisible() && !await navigation.isVisible()) await toggle.click();
  await navigation.getByRole('button', { name: 'Snacks' }).click();
};

const orderButton = (page, name) =>
  page.locator('.pm-menu-product-card')
    .filter({ has: page.getByRole('heading', { name, exact: true }) })
    .getByRole('button', { name: 'Ordenar' });

const addSimple = async (page, name = SIMPLE) => {
  await selectCategory(page);
  await orderButton(page, name).click();
};

const readDraft = (page) => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key)), DRAFT_KEY);
const readCatalogCache = (page) => page.evaluate((key) => [
  sessionStorage.getItem(key),
  localStorage.getItem(key)
], PICKUP_CATALOG_KEY);
const readJournal = (page) => page.evaluate((prefix) => {
  const key = Object.keys(localStorage).find((entry) => entry.startsWith(prefix));
  return key ? JSON.parse(localStorage.getItem(key)) : null;
}, JOURNAL_PREFIX);
const openCart = async (page) => {
  await page.getByRole('button', { name: 'Carrito', exact: true }).click();
  return page.locator('.pm-cart-sheet');
};

const selectBranch = async (page, current, next) => {
  await page.getByRole('button', { name: 'Sucursal: ' + current }).click();
  await page.getByRole('group', { name: 'Sucursales disponibles' }).getByRole('button', { name: next }).click();
  await expect(page.getByRole('button', { name: 'Sucursal: ' + next })).toBeVisible();
};

const holdNextCatalog = (api, branchId = 1) => {
  const gate = Promise.withResolvers();
  let started = false;
  api.catalogResponses.set(branchId, async ({ ok, data }) => {
    api.catalogResponses.delete(branchId);
    const snapshot = structuredClone(data);
    started = true;
    await gate.promise;
    return ok(snapshot);
  });
  return { started: () => started, release: gate.resolve };
};

const startCatalogRead = (page, name, forceRefresh = true) => page.evaluate(async (args) => {
  const { publicMenuBootstrapService } = await import('/src/modules/public-menu/services/publicMenuBootstrapService.js');
  window[args.name] = publicMenuBootstrapService.getCatalog({
    idSucursal: 1, orderType: 'pickup', forceRefresh: args.forceRefresh
  }).then(
    ({ items }) => ({ price: items[0].precio.final }),
    (error) => ({ error: error.message })
  );
}, { name, forceRefresh });

const readCatalogResult = (page, name) => page.evaluate((key) => window[key], name);

const signalCatalogRefresh = (page) => page.evaluate((eventName) => {
  window.dispatchEvent(new CustomEvent(eventName, { detail: { branchId: 1 } }));
}, PUBLIC_MENU_CATALOG_REFRESH_EVENT);

const addConfigured = async (page) => {
  await selectCategory(page);
  await orderButton(page, CONFIGURED).click();
  const detail = page.locator('.pm-detail-sheet');
  await detail.getByRole('button', { name: /Bacon/ }).click();
  await detail.getByRole('button', { name: /personalizacion mas popular.*BBQ/i }).click();
  await detail.getByPlaceholder(/sin cebolla/i).fill(NOTE);
  await detail.getByRole('button', { name: /Agregar al Carrito/i }).click();
  await expect(detail).toHaveCount(0);
};

test('solo los rechazos definitivos documentados permiten liberar un intento de creación', () => {
  const rejection = (status, code) => ({ status, data: { ok: false, request_id: 'pm-fixture-rejection', code } });
  for (const [status, code] of [
    [400, 'PUBLIC_MENU_VALIDATION_ERROR'],
    [400, 'PUBLIC_MENU_BAD_REQUEST'],
    [401, 'PUBLIC_MENU_UNAUTHORIZED'],
    [403, 'PUBLIC_MENU_FORBIDDEN'],
    [429, 'PUBLIC_MENU_RATE_LIMIT']
  ]) {
    assert.equal(isDefinitivePublicOrderRejection(rejection(status, code)), true);
  }
  for (const [status, code] of [
    [0, 'FETCH_ERROR'],
    [400, 'HTTP_ERROR'],
    [404, 'PUBLIC_MENU_ORDER_RECOVERY_UNCONFIRMED'],
    [408, 'REQUEST_TIMEOUT'],
    [409, 'PUBLIC_MENU_CONFLICT'],
    [500, 'PUBLIC_MENU_INTERNAL_ERROR'],
    [404, 'PUBLIC_MENU_VALIDATION_ERROR']
  ]) {
    assert.equal(isDefinitivePublicOrderRejection(rejection(status, code)), false);
  }
  assert.equal(isDefinitivePublicOrderRejection({ status: 400, code: 'PUBLIC_MENU_VALIDATION_ERROR' }), false);
});

test('la reconciliación valida las cantidades y salsas de las líneas que agrupa el backend', () => {
  const product = {
    ...item(23, '6 alitas', 10.125),
    extras_opciones: [{ id_extra: 'bacon', precio_adicional: 0.1 }],
    salsas_permitidas: [{ id_salsa: 4, disponible: true }]
  };
  const line = buildCartLine({
    product, extras: [{ id_extra: 'bacon' }], salsasPorUnidad: [{ id_salsa: 4, cantidad: 1 }]
  });
  assert.equal(line.precio_unitario, 10.22);
  const duplicates = [line, { ...line, line_key: 'restaurada' }];
  const merged = reconcileCartItems(duplicates, [product]);
  assert.equal(merged.items.length, 2);
  assert.match(merged.messages.join(' '), /Revisa las salsas y las cantidades/);
  const fractional = reconcileCartItems([{ ...line, cantidad: 1.5 }], [product]);
  assert.equal(fractional.items[0].cantidad, 1.5);
  assert.match(fractional.messages.join(' '), /Revisa las cantidades/);
});

test('Carrito público en navegador con StrictMode y API simulada', { timeout: 360_000 }, async (t) => {
  const previousApi = process.env.VITE_API_URL;
  process.env.VITE_API_URL = '';
  t.after(() => {
    if (previousApi === undefined) delete process.env.VITE_API_URL;
    else process.env.VITE_API_URL = previousApi;
  });
  const vite = await createServer({
    mode: 'test',
    server: {
      host: '127.0.0.1', port: 0, strictPort: false, open: false, hmr: false,
      fs: { allow: [process.cwd(), await realpath('node_modules')] }
    }
  });
  t.after(() => vite.close());
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());

  const open = async (caseContext, authenticated = true, { engine = browser, profile, restrict } = {}) => {
    const api = testApi();
    if (!authenticated) api.user = null;
    const context = await engine.newContext(profile ?? { viewport: { width: 1440, height: 900 } });
    caseContext.after(() => context.close());
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/__public-menu-test-session') return route.fulfill({ contentType: 'text/html', body: '<title>Fixture local</title>' });
      if (method === 'GET' && !/^\/(?:api|me|logout|status|uploads|perfil)\b/.test(url.pathname)) return route.continue();

      const json = (data, status = 200) => route.fulfill({ json: data, status });
      const ok = (data) => json({ ok: true, data });

      switch (url.pathname) {
        case '/me':
          api.meRequests += 1;
          return api.user ? json({ usuario: api.user, csrfToken: CSRF }) : json({ message: 'Sin sesión' }, 401);
        case '/perfil':
          return ok({ perfil: {} });
        case '/logout':
          api.user = null;
          return ok(null);
        case '/api/public-menu/sucursales':
          return ok(api.branches);
        case '/api/public-menu/carrusel-config':
          return ok({});
        case '/api/public-menu/catalogo': {
          const branchId = Number(url.searchParams.get('id_sucursal'));
          const orderType = url.searchParams.get('tipo_pedido');
          api.catalogRequests.push({
            branchId, orderType, refresh: url.searchParams.get('_refresh'), timestamp: url.searchParams.get('_ts'),
            confirmation: url.searchParams.get('confirmacion')
          });
          const items = api.catalog[branchId] || [];
          const disponibles = items.filter((item) => item.disponibilidad.available).length;
          const data = {
            menu: { id_menu: 100 + branchId, id_menu_vigente: branchId, id_sucursal: branchId },
            tipo_pedido: orderType,
            stats: { total: items.length, disponibles, agotados: items.length - disponibles },
            items
          };
          const respond = api.catalogResponses.get(branchId);
          return respond ? respond({ route, ok, data }) : ok(data);
        }
        case '/api/public-menu/pedidos': {
          assert.equal(method, 'POST');
          assert.equal(await request.headerValue('x-csrf-token'), CSRF);
          const payload = request.postDataJSON();
          api.creates.push(payload);
          if (api.closed.has(payload.idempotency_key)) {
            return json({ ok: false, code: 'PUBLIC_MENU_CONFLICT' }, 409);
          }
          const rejection = api.createResponses.shift();
          if (rejection === 'timeout') return route.abort('timedout');
          if (rejection) {
            const { status, code } = rejection;
            if (rejection.reviewReason) api.closed.add(payload.idempotency_key);
            if (rejection.priceAfter !== undefined) api.catalog[1][0].precio.final = rejection.priceAfter;
            return json({
              ok: false, code, request_id: 'pm-fixture-rejection', message: 'Pedido rechazado',
              ...(rejection.reviewReason ? { review_reason: rejection.reviewReason } : {})
            }, status);
          }
          const order = {
            id_pedido: 501, numero_ticket: 'VTA-00501',
            id_sucursal: payload.id_sucursal, id_cliente: api.user.id_cliente,
            idempotency: { key: payload.idempotency_key },
            total: payload.total, estado: 'PENDIENTE', estado_pago: 'PENDIENTE_VALIDACION'
          };
          api.committed.set(payload.idempotency_key, order);
          if (api.failCreateResponse) return route.abort('connectionreset');
          return json({ ok: true, data: order }, 201);
        }
        case '/api/public-menu/pedidos/recuperar': {
          assert.equal(method, 'POST');
          assert.equal(await request.headerValue('x-csrf-token'), CSRF);
          const payload = request.postDataJSON();
          api.recoveries.push({ payload, customer: api.user?.id_cliente });
          const status = api.recoveryResponses.shift();
          if (status === 'offline') return route.abort('internetdisconnected');
          if (status) return json({ ok: false, message: 'Resultado por verificar' }, status);
          const order = api.committed.get(payload.idempotency_key);
          if (!order || order.id_cliente !== api.user?.id_cliente || order.id_sucursal !== payload.id_sucursal) {
            return json({ ok: false, code: 'PUBLIC_MENU_ORDER_RECOVERY_UNCONFIRMED' }, 404);
          }
          const { id_pedido, numero_ticket, total, estado, estado_pago } = order;
          return ok({ id_pedido, numero_ticket, total, estado, estado_pago });
        }
        case '/api/public-menu/pedidos/cerrar-intento': {
          assert.equal(method, 'POST');
          assert.equal(await request.headerValue('x-csrf-token'), CSRF);
          const payload = request.postDataJSON();
          api.closures.push(payload);
          const outcome = api.closeResponses.shift();
          if (typeof outcome === 'number') return json({ ok: false }, outcome);
          const receipt = { ...payload, id_cliente: api.user.id_cliente };
          if (outcome === 'wrong-account') return ok({ ...receipt, id_cliente: 9, estado_intento: 'CERRADO' });
          if (outcome === 'wrong-branch') return ok({ ...receipt, id_sucursal: 2, estado_intento: 'CERRADO' });
          if (outcome === 'wrong-key') return ok({ ...receipt, idempotency_key: 'pm-otro-intento', estado_intento: 'CERRADO' });
          const order = api.committed.get(payload.idempotency_key);
          if (order) {
            if (order.id_cliente !== receipt.id_cliente || order.id_sucursal !== payload.id_sucursal) {
              return json({ ok: false }, 409);
            }
            const { id_pedido, numero_ticket, total, estado, estado_pago } = order;
            return ok({ ...receipt, estado_intento: 'REGISTRADO', pedido: { id_pedido, numero_ticket, total, estado, estado_pago } });
          }
          api.closed.add(payload.idempotency_key);
          if (outcome === 'lost-response') return route.abort('connectionreset');
          return ok({ ...receipt, estado_intento: 'CERRADO' });
        }
        default:
          api.unexpected.push(method + ' ' + url.pathname);
          return json({}, 404);
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const browserErrors = [];
    page.on('pageerror', (error) => browserErrors.push(error.message));
    caseContext.after(() => assert.deepEqual(browserErrors, []));
    if (authenticated) {
      await page.goto(origin + '/__public-menu-test-session');
      await page.evaluate(async () => {
        const { bootstrapClientStorage } = await import('/src/utils/appBoot.js');
        bootstrapClientStorage();
        localStorage.setItem('smartorder_auth_session_hint', '1');
      });
    }
    if (restrict) await page.addInitScript(restrict);
    return { context, page, api };
  };

  await t.test('F5 hidrata sucursal, modalidad, pago y carrito con StrictMode', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const added = await openCart(page);
    await added.getByRole('button', { name: '+', exact: true }).click();
    await added.getByRole('button', { name: 'Cerrar carrito' }).click();
    await page.goto(origin + '/menu-publico/tipo-pedido');
    await page.getByRole('button', { name: 'Transferencia', exact: true }).click();
    await page.getByRole('button', { name: 'Continuar', exact: true }).click();
    const before = await readDraft(page);
    assert.ok(api.meRequests > 0);
    assert.notEqual(before.owner, 'guest');
    assert.equal(before.branchId, 1);
    assert.equal(before.orderType, 'pickup');
    assert.equal(before.payment, 'transferencia');
    assert.equal(before.lines[0].cantidad, 2);
    await page.reload();
    const cart = await openCart(page);
    await expect(cart.getByText(SIMPLE)).toBeVisible();
    assert.deepEqual(await readDraft(page), before);
    assert.equal(api.creates.length, 0);
  });

  for (const authenticated of [false, true]) {
    const session = authenticated ? 'cliente autenticado' : 'invitado';
    await t.test('F5 conserva el carrito de ' + session + ' hasta recuperar el menú vigente', async (sub) => {
      const { page, api } = await open(sub, authenticated);
      api.catalog[1] = [{ ...item(49, DRINK, 45), tipo_item: 'PRODUCTO', id_item_base: 35 }];
      await setupPage(page, origin);
      await addSimple(page, DRINK);
      const before = await readDraft(page);
      const cache = await readCatalogCache(page);
      assert.equal(before.owner === 'guest', !authenticated);
      assert.equal(before.lines[0].cantidad, 1);
      assert.ok(cache.every(Boolean));

      api.catalogResponses.set(1, ({ ok, data }) => ok({
        ...data, menu: null, stats: { total: 0, disponibles: 0, agotados: 0 }, items: []
      }));
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Catálogo sin verificar' })).toBeVisible();
      const cart = await openCart(page);
      await expect(cart.getByText('Producto guardado', { exact: true })).toBeVisible();
      await expect(cart.getByRole('button', { name: 'Catálogo sin verificar' })).toBeDisabled();
      assert.deepEqual(await readDraft(page), before);
      assert.deepEqual(await readCatalogCache(page), cache);
      await cart.getByRole('button', { name: 'Cerrar carrito' }).click();

      api.catalogResponses.delete(1);
      await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
      const restored = await openCart(page);
      await expect(restored.getByText(DRINK, { exact: true })).toBeVisible();
      await expect(restored.getByRole('button', {
        name: authenticated ? 'Confirmar pedido' : 'Iniciar sesión para continuar'
      })).toBeEnabled();
      assert.deepEqual(await readDraft(page), before);
      assert.equal(api.creates.length, 0);
    });
  }

  const unverifiableCatalogs = [
    ['error de conexión', ({ route }) => route.abort('connectionreset')],
    ['menú de otra sucursal', ({ ok, data }) => ok({ ...data, menu: { ...data.menu, id_sucursal: 2 } })],
    ['menú sin sucursal', ({ ok, data }) => ok({ ...data, menu: { id_menu: data.menu.id_menu } })],
    ['disponibilidad incompleta', ({ ok, data }) => ok({
      ...data,
      items: data.items.map((item) => ({ ...item, disponibilidad: {} }))
    })]
  ];
  for (const [reason, respond] of unverifiableCatalogs) {
    await t.test('confirmación bloqueada y borrador intacto ante ' + reason, async (sub) => {
      const { page, api } = await open(sub);
      await setupPage(page, origin);
      await addSimple(page);
      const before = await readDraft(page);
      const cache = await readCatalogCache(page);
      const cart = await openCart(page);

      api.catalogResponses.set(1, respond);
      await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
      await expect(page.getByText('No pudimos verificar el menú. Intenta nuevamente.')).toBeVisible();
      await expect(cart.getByRole('button', { name: 'Catálogo sin verificar' })).toBeDisabled();
      assert.deepEqual(await readDraft(page), before);
      assert.deepEqual(await readCatalogCache(page), cache);
      assert.equal(await readJournal(page), null);
      assert.equal(api.creates.length, 0);
    });
  }

  await t.test('un catálogo vacío con menú vigente retira los productos que ya no están publicados', async (sub) => {
    const { page, api } = await open(sub, false);
    await setupPage(page, origin);
    await addSimple(page);
    const before = await readDraft(page);
    assert.equal(before.lines.length, 1);

    api.catalog[1] = [];
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Menu no disponible' })).toBeVisible();
    await expect.poll(() => readDraft(page)).toEqual({ ...before, lines: [] });
    assert.equal(api.creates.length, 0);
  });

  await t.test('la respuesta tardía de otra sucursal conserva el carrito de la sucursal seleccionada', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const pending = Promise.withResolvers();
    api.catalogResponses.set(1, async ({ ok, data }) => {
      await pending.promise;
      return ok(data);
    });

    try {
      const requestingNorth = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.pathname === '/api/public-menu/catalogo' && url.searchParams.get('id_sucursal') === '1';
      });
      await page.evaluate((eventName) => {
        window.dispatchEvent(new CustomEvent(eventName, { detail: { branchId: 1 } }));
      }, PUBLIC_MENU_CATALOG_REFRESH_EVENT);
      const north = await requestingNorth;
      await selectBranch(page, BRANCH_A, BRANCH_B);
      await addSimple(page, SOUTH);
      const south = await readDraft(page);
      assert.equal(south.branchId, 2);
      assert.equal(south.orderType, 'pickup');
      assert.deepEqual(south.lines.map(({ id_detalle_menu }) => id_detalle_menu), [21]);

      const receivingNorth = page.waitForResponse((response) => response.url() === north.url());
      pending.resolve();
      const late = await receivingNorth;
      assert.equal(late.status(), 200);
      assert.equal(await late.finished(), null);
      const cart = await openCart(page);
      await expect(cart.getByText(SOUTH, { exact: true })).toBeVisible();
      await expect(cart.getByRole('button', { name: 'Confirmar pedido' })).toBeEnabled();
      assert.deepEqual(await readDraft(page), south);
      assert.equal(api.creates.length, 0);
    } finally {
      pending.resolve();
    }
  });

  await t.test('confirmar solicita un GET propio y detecta el precio nuevo con un GET anterior retenido', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const cart = await openCart(page);
    const previous = holdNextCatalog(api);
    try {
      await startCatalogRead(page, 'olderCatalog');
      await expect.poll(previous.started).toBe(true);
      const requestCount = api.catalogRequests.length;
      api.catalog[1][0].precio.final = 85;
      await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
      await expect(page.getByText(/actualizamos los precios/i)).toBeVisible();
      assert.equal(api.catalogRequests.length, requestCount + 1);
      assert.notEqual(api.catalogRequests.at(-1).refresh, api.catalogRequests.at(-2).refresh);
      assert.equal(api.catalogRequests.at(-2).confirmation, null);
      assert.equal(api.catalogRequests.at(-1).confirmation, '1');
      assert.match(api.catalogRequests.at(-1).timestamp, /^\d+$/);
      assert.equal((await readDraft(page)).lines[0].precio_unitario, 85);
      assert.equal(api.creates.length, 0);

      previous.release();
      assert.match((await readCatalogResult(page, 'olderCatalog')).error, /consulta de catálogo más reciente/);
      await startCatalogRead(page, 'acceptedCatalog', false);
      assert.deepEqual(await readCatalogResult(page, 'acceptedCatalog'), { price: 85 });
      assert.equal(api.catalogRequests.length, requestCount + 1);
    } finally {
      previous.release();
    }
  });

  await t.test('terminar el GET anterior primero conserva la nueva petición en vuelo', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const earlier = holdNextCatalog(api);
    let newer;
    try {
      await startCatalogRead(page, 'earlierCatalog');
      await expect.poll(earlier.started).toBe(true);
      api.catalog[1][0].precio.final = 75;
      newer = holdNextCatalog(api);
      await startCatalogRead(page, 'newerCatalog');
      await expect.poll(newer.started).toBe(true);
      const requestCount = api.catalogRequests.length;

      earlier.release();
      assert.match((await readCatalogResult(page, 'earlierCatalog')).error, /consulta de catálogo más reciente/);
      await startCatalogRead(page, 'joinedCatalog', false);
      newer.release();
      assert.deepEqual(await readCatalogResult(page, 'newerCatalog'), { price: 75 });
      assert.deepEqual(await readCatalogResult(page, 'joinedCatalog'), { price: 75 });
      assert.equal(api.catalogRequests.length, requestCount);
    } finally {
      earlier.release();
      newer?.release();
    }
  });

  await t.test('una respuesta tardía o con la modalidad equivocada preserva el carrito de delivery', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.catalog[1][0].precio.final = 18;
    const pickup = holdNextCatalog(api);
    try {
      await signalCatalogRefresh(page);
      await expect.poll(pickup.started).toBe(true);
      const earlier = api.catalogRequests.at(-1);
      assert.equal(earlier.orderType, 'pickup');

      api.catalog[1][0].precio.final = 72;
      await page.getByRole('button', { name: 'Tipo de pedido: Retiro en local' }).click();
      await page.getByRole('group', { name: 'Tipos de pedido' }).getByRole('button', { name: 'Delivery' }).click();
      await expect(page.getByRole('button', { name: 'Tipo de pedido: Delivery' })).toBeVisible();
      await expect.poll(async () => (await readDraft(page)).lines[0]?.precio_unitario).toBe(72);
      const delivery = await readDraft(page);
      assert.equal(delivery.orderType, 'delivery');

      const oldResponse = page.waitForResponse((response) =>
        new URL(response.url()).searchParams.get('_refresh') === earlier.refresh);
      pickup.release();
      assert.equal(await (await oldResponse).finished(), null);
      const cart = await openCart(page);
      await expect(cart.getByText('L 72.00', { exact: true }).first()).toBeVisible();
      assert.deepEqual(await readDraft(page), delivery);
      await cart.getByRole('button', { name: 'Cerrar carrito' }).click();

      api.catalogResponses.set(1, ({ ok, data }) => ok({ ...data, tipo_pedido: 'pickup', items: [],
        stats: { total: 0, disponibles: 0, agotados: 0 } }));
      await signalCatalogRefresh(page);
      await expect(page.getByRole('heading', { name: 'Catálogo sin verificar' })).toBeVisible();
      await expect((await openCart(page)).getByRole('button', { name: 'Catálogo sin verificar' })).toBeDisabled();
      assert.deepEqual(await readDraft(page), delivery);
      assert.equal(api.creates.length, 0);
    } finally {
      pickup.release();
    }
  });

  await t.test('un menú vigente diferente exige revisar el carrito aunque los precios coincidan', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const cart = await openCart(page);
    api.catalogResponses.set(1, ({ ok, data }) => ok({ ...data, menu: { ...data.menu, id_menu_vigente: 120 } }));
    const confirm = cart.getByRole('button', { name: 'Confirmar pedido' });
    await confirm.click();
    await expect(page.getByText('El menú cambió. Revisa tu carrito antes de confirmar.')).toBeVisible();
    assert.equal(api.creates.length, 0);
    await confirm.click();
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 1);
  });

  await t.test('falta temporal de insumos y precio cero bloquean el POST y conservan el borrador', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const before = await readDraft(page);
    api.catalog[1][0].disponibilidad = { available: false, reasonCode: 'INSUMOS_INSUFICIENTES' };
    await page.reload();
    await expect(page.getByText(/productos temporalmente no disponibles/i)).toBeVisible();
    const cart = await openCart(page);
    await expect(cart.getByText(SIMPLE, { exact: true })).toBeVisible();
    assert.deepEqual(await readDraft(page), before);
    const confirm = cart.getByRole('button', { name: 'Confirmar pedido' });
    await confirm.click();
    await expect(confirm).toBeEnabled();
    assert.deepEqual(await readDraft(page), before);
    assert.equal(api.creates.length, 0);

    api.catalog[1][0].disponibilidad = { available: true };
    api.catalog[1][0].precio.final = 0;
    await confirm.click();
    await expect(confirm).toBeEnabled();
    assert.deepEqual(await readDraft(page), before);
    assert.equal(api.creates.length, 0);

    api.catalog[1][0].precio.final = 50;
    await confirm.click();
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 1);
  });

  await t.test('invalidar el catálogo mientras se reserva la llave impide el despacho', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const cart = await openCart(page);
    await page.evaluate(async () => {
      const { resolvePublicMenuIdentity } = await import('/src/modules/public-menu/utils/publicMenuStorage.js');
      const { accountKey } = await resolvePublicMenuIdentity(1, 'sesion-sintetica-A');
      const entered = Promise.withResolvers();
      const gate = Promise.withResolvers();
      window.heldOrderLock = { accountKey, release: gate.resolve };
      void navigator.locks.request(accountKey, () => {
        entered.resolve();
        return gate.promise;
      });
      await entered.promise;
    });
    try {
      await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
      await expect.poll(() => page.evaluate(async () =>
        (await navigator.locks.query()).pending.some(({ name }) => name === window.heldOrderLock.accountKey)
      )).toBe(true);
      api.catalog[1][0].precio.final = 85;
      await startCatalogRead(page, 'catalogDuringReservation');
      assert.deepEqual(await readCatalogResult(page, 'catalogDuringReservation'), { price: 85 });
      await page.evaluate(() => window.heldOrderLock.release());
      await expect(page.getByText('El catálogo o el carrito cambió. Revísalo antes de confirmar.')).toBeVisible();
      await expect.poll(async () => (await readJournal(page))?.pending ?? null).toBeNull();
      assert.equal((await readDraft(page)).lines[0]?.precio_unitario, 50);
      assert.equal(api.creates.length, 0);

      await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
      await expect(page.getByText(/actualizamos los precios/i)).toBeVisible();
      assert.equal((await readDraft(page)).lines[0]?.precio_unitario, 85);
      assert.equal(api.creates.length, 0);
    } finally {
      await page.evaluate(() => window.heldOrderLock.release());
    }
  });

  await t.test('la verificación anterior al cierre de sesión queda invalidada antes de reservar', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const cart = await openCart(page);
    const validating = holdNextCatalog(api);
    try {
      await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
      await expect.poll(validating.started).toBe(true);
      const earlier = api.catalogRequests.at(-1);
      api.user = null;
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('auth:logout')));
      await expect(page.getByRole('button', { name: 'Iniciar sesion' })).toBeVisible();
      await expect.poll(() => readDraft(page)).toMatchObject({ owner: 'guest', lines: [] });
      const guest = await readDraft(page);
      const response = page.waitForResponse((response) =>
        new URL(response.url()).searchParams.get('_refresh') === earlier.refresh);
      validating.release();
      assert.equal(await (await response).finished(), null);
      assert.deepEqual(await readDraft(page), guest);
      assert.equal(await readJournal(page), null);
      assert.equal(api.creates.length, 0);
    } finally {
      validating.release();
    }
  });

  await t.test('delivery envía producto, receta, cantidades, extras, salsas y total recalculados', async (sub) => {
    const { page, api } = await open(sub);
    api.catalog[1][0] = { ...item(49, DRINK, 45), tipo_item: 'PRODUCTO', id_item_base: 35, id_producto: 35 };
    api.catalog[1][1].precio.final = 10.125;
    api.catalog[1][1].extras_opciones[0].precio_adicional = 0.1;
    await setupPage(page, origin, { type: /Delivery/ });
    await addSimple(page, DRINK);
    let cart = await openCart(page);
    await cart.getByRole('button', { name: '+', exact: true }).click();
    await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await addConfigured(page);
    cart = await openCart(page);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    const delivery = page.getByRole('dialog', { name: 'Completa tu pedido' });
    await delivery.getByLabel('Dirección de entrega').fill(ADDRESS);
    await delivery.getByLabel('Referencia de entrega').fill(REFERENCE);
    await delivery.getByLabel('Referencia o comprobante de transferencia').fill(PROOF);
    await delivery.getByRole('button', { name: 'Revisar y continuar' }).click();

    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 1);
    const payload = api.creates[0];
    assert.equal(payload.id_sucursal, 1);
    assert.equal(payload.tipo_pedido, 'delivery');
    assert.equal(payload.origen, 'public-menu');
    assert.deepEqual(payload.entrega, { direccion: ADDRESS, referencia: REFERENCE });
    assert.deepEqual(payload.pago, { metodo: 'transferencia', comprobante_transferencia: PROOF });
    assert.equal(payload.total, 100.22);
    assert.deepEqual(payload.items.map(({ id_detalle_menu, tipo_item, id_item_origen, cantidad, precio_unitario, subtotal }) =>
      [id_detalle_menu, tipo_item, id_item_origen, cantidad, precio_unitario, subtotal]
    ), [[49, 'PRODUCTO', 35, 2, 45, 90], [12, 'RECETA', 112, 1, 10.22, 10.22]]);
    assert.deepEqual(payload.items[1].extras, [{ id_extra: 'bacon' }]);
    assert.deepEqual(payload.items[1].salsas_por_unidad.map(({ id_salsa, cantidad }) => [id_salsa, cantidad]), [[4, 1]]);
    assert.equal(payload.items[1].nota, NOTE);
  });

  await t.test('checkout cambia de delivery a retiro y descarta los datos que no aplican al envío', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin, { type: /Delivery/ });
    await addSimple(page);
    const cart = await openCart(page);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    const checkout = page.getByRole('dialog', { name: 'Completa tu pedido' });
    await checkout.getByLabel('Dirección de entrega').fill(ADDRESS);
    await checkout.getByLabel('Referencia de entrega').fill(REFERENCE);
    await checkout.getByLabel(/comprobante/i).fill(PROOF);
    api.catalogResponses.set(1, ({ ok, data }) => ok(data.tipo_pedido === 'pickup' ? {
      ...data,
      items: data.items.map((entry) => entry.nombre === SIMPLE ? { ...entry, precio: { final: 60 } } : entry)
    } : data));
    await checkout.getByRole('button', { name: 'Retiro', exact: true }).click();
    await expect(checkout.getByLabel('Dirección de entrega')).toHaveCount(0);
    await expect(checkout.getByLabel(/comprobante/i)).toHaveCount(0);
    await expect(checkout.getByText('Actualizamos los precios de tu carrito.')).toBeVisible();
    await expect(checkout.locator('.pm-checkout__total')).toContainText('60.00');
    assert.equal(api.creates.length, 0);
    await checkout.getByRole('button', { name: 'Revisar y continuar' }).click();
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 1);
    assert.equal(api.creates[0].tipo_pedido, 'pickup');
    assert.equal(api.creates[0].total, 60);
    assert.deepEqual(api.creates[0].entrega, { direccion: '', referencia: '' });
    assert.deepEqual(api.creates[0].pago, { metodo: 'caja', comprobante_transferencia: '' });
  });

  await t.test('cambio de sucursal descarta el carrito anterior y guarda solo la nueva sede', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    await selectBranch(page, BRANCH_A, BRANCH_B);
    const cart = await openCart(page);
    await expect(cart.locator('.pm-cart-sheet__empty')).toBeVisible();
    await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await addSimple(page, SOUTH);
    const draft = await readDraft(page);
    assert.equal(draft.branchId, 2);
    assert.deepEqual(draft.lines.map((line) => line.id_detalle_menu), [21]);
    await page.reload();
    const restored = await openCart(page);
    await expect(restored.getByText(SOUTH)).toBeVisible();
    await expect(restored.getByText(SIMPLE)).toHaveCount(0);
    assert.equal(api.creates.length, 0);
  });

  await t.test('almacenamiento corrupto se descarta antes de hidratar', async (sub) => {
    const { page } = await open(sub, false);
    await setupPage(page, origin);
    await addSimple(page);
    await page.evaluate((key) => sessionStorage.setItem(key, '{broken'), DRAFT_KEY);
    await page.reload();
    const cart = await openCart(page);
    await expect(cart.getByText(SIMPLE)).toHaveCount(0);
    await expect(cart.getByRole('button', { name: 'Iniciar sesión para continuar' })).toBeDisabled();
  });

  await t.test('precios actualizados requieren revisión y los productos agotados se retiran', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.catalog[1][0].precio.final = 85;
    let cart = await openCart(page);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/actualizamos los precios/i)).toBeVisible();
    assert.equal((await readDraft(page)).lines[0].precio_unitario, 85);
    assert.equal(api.creates.length, 0);
    await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
    api.catalog[1][0].disponibilidad.available = false;
    await page.reload();
    await expect(page.getByText(/productos agotados/i)).toBeVisible();
    cart = await openCart(page);
    await expect(cart.getByText(SIMPLE)).toHaveCount(0);
    assert.deepEqual((await readDraft(page)).lines, []);
  });

  await t.test('extras y salsas se revalidan con el catálogo y las notas quedan fuera del snapshot', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addConfigured(page);
    let draft = await readDraft(page);
    assert.equal(draft.lines[0].extras[0].id_extra, 'bacon');
    assert.equal(draft.lines[0].salsas_por_unidad[0].id_salsa, 4);
    assert.ok(!JSON.stringify(draft).includes(NOTE));

    api.catalog[1][1].extras_opciones[0].precio_adicional = 25;
    await page.reload();
    await expect(page.getByText(/actualizamos los precios/i)).toBeVisible();
    draft = await readDraft(page);
    assert.equal(draft.lines[0].precio_unitario, 95);
    api.catalog[1][1].extras_opciones = [];
    await page.reload();
    await expect(page.getByText(/extras que ya no están disponibles/i)).toBeVisible();
    assert.deepEqual((await readDraft(page)).lines, []);

    api.catalog[1][1].extras_opciones = [{ id_extra: 'bacon', nombre: 'Bacon', precio_adicional: 10 }];
    await page.reload();
    await addConfigured(page);
    api.catalog[1][1].salsas_permitidas[0].disponible = false;
    await page.reload();
    await expect(page.getByText(/salsas que cambiaron/i)).toBeVisible();
    assert.deepEqual((await readDraft(page)).lines, []);
    assert.equal(api.creates.length, 0);
  });

  await t.test('envío incierto recupera la misma llave con sucursal cerrada y jamás vuelve a crear', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin, { type: /Delivery/ });
    await addSimple(page);
    api.failCreateResponse = true;
    api.recoveryResponses.push(404, 409, 'offline', 404);

    const cart = await openCart(page);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    const contact = page.getByRole('dialog', { name: 'Completa tu pedido' });
    await contact.getByLabel('Dirección de entrega').fill(ADDRESS);
    await contact.getByLabel('Referencia de entrega').fill(REFERENCE);
    await contact.getByLabel(/comprobante/i).fill(PROOF);
    await contact.getByRole('button', { name: 'Revisar y continuar' }).click();
    await expect.poll(() => api.creates.length).toBe(1);
    await expect.poll(() => api.recoveries.length).toBe(1);
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    const lockedCart = await openCart(page);
    await expect(lockedCart.getByRole('button', { name: 'Pedido por verificar' })).toBeDisabled();
    await lockedCart.getByRole('button', { name: 'Cerrar carrito' }).click();

    const original = api.creates[0];
    assert.equal(original.pago.comprobante_transferencia, PROOF);
    const stored = await page.evaluate(({ journalPrefix, draftKey }) => ({
      journals: Object.entries(localStorage).filter(([key]) => key.startsWith(journalPrefix)),
      draft: sessionStorage.getItem(draftKey)
    }), { journalPrefix: JOURNAL_PREFIX, draftKey: DRAFT_KEY });
    assert.equal(stored.journals.length, 1);
    assert.equal(JSON.parse(stored.journals[0][1]).pending.key, original.idempotency_key);
    const storedText = JSON.stringify(stored);
    for (const privateValue of [ADDRESS, REFERENCE, PROOF, 'cliente@prueba.invalid', '12345678']) {
      assert.ok(!storedText.includes(privateValue));
    }

    const retry = page.getByRole('button', { name: 'Consultar pedido' });
    await retry.click();
    await expect(page.getByText(/hay un conflicto al verificar/i)).toBeVisible();
    await retry.click();
    await expect(page.getByText(/no pudimos verificar el envío/i)).toBeVisible();
    api.branches[0].isOpen = false;
    await page.reload();
    await expect(page.getByText('Pedidos cerrados por ahora')).toBeVisible();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    assert.equal(api.creates.length, 1);
    await retry.click();
    await expect(page.getByRole('heading', { name: 'Encontramos tu pedido' })).toBeVisible();
    await expect(page.getByText('VTA-00501')).toBeVisible();
    assert.equal(api.creates.length, 1);
    assert.equal(api.recoveries.length, 5);
    for (const { payload } of api.recoveries) {
      assert.deepEqual(payload, { id_sucursal: 1, idempotency_key: original.idempotency_key });
    }
    assert.deepEqual((await readDraft(page)).lines, []);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Carrito', exact: true })).toBeVisible();
    assert.equal(api.recoveries.length, 5);
    assert.deepEqual((await readDraft(page)).lines, []);
  });

  await t.test('preview no consume ni sobrescribe el carrito y cierre de sesión lo aísla', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const snapshot = await readDraft(page);
    await page.goto(origin + '/menu-publico/menu?preview_admin=1');
    const previewCart = await openCart(page);
    await expect(previewCart.getByText(SIMPLE)).toHaveCount(0);
    await previewCart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await addSimple(page);
    await expect((await openCart(page)).getByRole('button', { name: 'Vista previa' })).toBeDisabled();
    assert.deepEqual(await readDraft(page), snapshot);
    await page.goto(origin + '/menu-publico/menu');
    const cart = await openCart(page);
    await expect(cart.getByText(SIMPLE)).toBeVisible();
    await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await page.getByRole('button', { name: /usuario cliente/i }).click();
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Iniciar sesion' })).toBeVisible();
    const guestCart = await openCart(page);
    await expect(guestCart.getByText(SIMPLE)).toHaveCount(0);
    assert.equal(api.creates.length, 0);
    assert.equal(api.recoveries.length, 0);
  });

  await t.test('confirmación directa retira el carrito y bloquea un doble clic de envío', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const cart = await openCart(page);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).evaluate((button) => {
      button.click();
      button.click();
    });
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 1);
    assert.equal(api.recoveries.length, 0);
    assert.deepEqual((await readDraft(page)).lines, []);
    await page.reload();
    await expect((await openCart(page)).locator('.pm-cart-sheet__empty')).toBeVisible();
    assert.equal(api.creates.length, 1);
  });

  await t.test('la llave sigue disponible para la misma cuenta tras volver a iniciar sesión', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.failCreateResponse = true;
    api.recoveryResponses.push(404);
    const cart = await openCart(page);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect.poll(() => api.recoveries.length).toBe(1);
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await page.getByRole('button', { name: /usuario cliente/i }).click();
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Iniciar sesion' })).toBeVisible();

    const mockLogin = async (user) => {
      api.user = user;
      await page.evaluate(() => localStorage.setItem('smartorder_auth_session_hint', '1'));
      await page.reload();
      await expect(page.getByRole('button', { name: /usuario cliente/i })).toBeVisible();
    };

    await mockLogin(customer(2, 'sesion-sintetica-B'));
    await expect(page.getByText('Pedido por verificar')).toHaveCount(0);
    await expect((await openCart(page)).locator('.pm-cart-sheet__empty')).toBeVisible();
    assert.equal(api.recoveries.length, 1);
    await mockLogin(customer(1, 'sesion-sintetica-A-nueva'));
    await expect(page.getByRole('heading', { name: 'Encontramos tu pedido' })).toBeVisible();
    assert.equal(api.creates.length, 1);
    assert.deepEqual(api.recoveries.map((entry) => entry.customer), [1, 1]);
    assert.equal(api.recoveries[1].payload.idempotency_key, api.creates[0].idempotency_key);
  });

  await t.test('dos pestañas comparten la reserva y un resultado confirmado invalida el borrador anterior', async (sub) => {
    const { page, context, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const draft = await readDraft(page);

    const otherPage = await context.newPage();
    otherPage.setDefaultTimeout(10_000);
    await otherPage.goto(origin + '/__public-menu-test-session');
    await otherPage.evaluate(({ key, snapshot }) => sessionStorage.setItem(key, JSON.stringify(snapshot)), {
      key: DRAFT_KEY, snapshot: draft
    });
    await otherPage.goto(origin + '/menu-publico/menu');
    const firstCart = await openCart(page);
    const secondCart = await openCart(otherPage);
    await expect(secondCart.getByText(SIMPLE)).toBeVisible();
    api.failCreateResponse = true;
    api.recoveryResponses.push(404, 404);

    await Promise.all([firstCart, secondCart].map((cart) =>
      cart.locator('.pm-cart-sheet__confirm').evaluate((button) => button.click())
    ));
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    await expect(otherPage.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    assert.equal(api.creates.length, 1);
    await firstCart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await page.getByRole('button', { name: 'Consultar pedido' }).click();
    await expect(page.getByRole('heading', { name: 'Encontramos tu pedido' })).toBeVisible();
    await expect(secondCart.locator('.pm-cart-sheet__empty')).toBeVisible();
    await otherPage.reload();
    await expect((await openCart(otherPage)).locator('.pm-cart-sheet__empty')).toBeVisible();
    assert.equal(api.creates.length, 1);
  });

  await t.test('un registro de envío corrupto bloquea la creación aunque el carrito sea válido', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.failCreateResponse = true;
    api.recoveryResponses.push(404);
    await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    await page.evaluate((prefix) => {
      const key = Object.keys(localStorage).find((entry) => entry.startsWith(prefix));
      localStorage.setItem(key, '{invalid');
    }, JOURNAL_PREFIX);
    await page.reload();
    await expect(page.getByText('Seguimiento del pedido no disponible')).toBeVisible();
    const cart = await openCart(page);
    await expect(cart.getByText(SIMPLE)).toBeVisible();
    await expect(cart.getByRole('button', { name: 'Seguimiento no disponible' })).toBeDisabled();
    assert.equal(api.creates.length, 1);
    assert.equal(api.recoveries.length, 1);
  });

  await t.test('el rechazo comercial definitivo refresca el precio y espera una nueva confirmación', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    const cart = await openCart(page);
    api.createResponses.push({
      status: 400, code: 'PUBLIC_MENU_BAD_REQUEST', reviewReason: 'TOTAL_CHANGED', priceAfter: 85
    });
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/El servidor rechazó el envío/i)).toBeVisible();
    await expect.poll(async () => (await readDraft(page)).lines[0]?.precio_unitario).toBe(85);
    assert.equal(api.creates.length, 1);
    assert.equal(api.creates[0].total, 50);
    assert.equal(api.catalogRequests.at(-1).confirmation, '1');
    assert.equal(api.committed.size, 0);
    assert.equal((await readJournal(page)).pending, null);
    assert.ok(api.closed.has(api.creates[0].idempotency_key));

    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 2);
    assert.equal(api.creates[1].total, 85);
    assert.notEqual(api.creates[1].idempotency_key, api.creates[0].idempotency_key);
  });

  await t.test('un rechazo definitivo conserva el carrito y permite un nuevo intento expresamente confirmado', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.createResponses.push({ status: 400, code: 'PUBLIC_MENU_VALIDATION_ERROR' });
    await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/el servidor rechazó el envío/i)).toBeVisible();
    assert.equal(api.creates.length, 1);
    assert.equal(api.recoveries.length, 0);
    assert.equal(api.committed.size, 0);
    assert.equal((await readJournal(page)).pending, null);
    assert.equal((await readJournal(page)).rejectedAttempts, 1);
    await page.reload();
    const cart = await openCart(page);
    await expect(cart.getByText(SIMPLE)).toBeVisible();
    assert.equal(api.creates.length, 1);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 2);
    assert.notEqual(api.creates[0].idempotency_key, api.creates[1].idempotency_key);
    assert.equal(api.committed.size, 1);
  });

  await t.test('timeout y 404 sin pedido registrado mantienen el intento tras F5', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.createResponses.push('timeout');
    await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    const key = api.creates[0].idempotency_key;
    assert.equal(api.committed.size, 0);
    await page.reload();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    await page.getByRole('button', { name: 'Consultar pedido' }).click();
    await expect.poll(() => api.recoveries.length).toBe(3);
    const cart = await openCart(page);
    await expect(cart.getByRole('button', { name: 'Pedido por verificar' })).toBeDisabled();
    assert.equal(api.creates.length, 1);
    assert.ok(api.recoveries.every(({ payload }) => payload.idempotency_key === key));
    assert.equal((await readJournal(page)).pending.key, key);
  });

  const requestClose = async (page) => {
    await page.getByRole('button', { name: 'Cerrar intento', exact: true }).click();
    return page.getByRole('dialog', { name: '¿Cerrar este intento?' });
  };

  await t.test('cierra con confirmación expresa, conserva el carrito y espera otro envío explícito', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.createResponses.push('timeout');
    await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    const key = api.creates[0].idempotency_key;

    const dialog = await requestClose(page);
    assert.equal(api.closures.length, 0);
    await dialog.getByRole('button', { name: 'Seguir verificando' }).click();
    assert.equal((await readJournal(page)).pending.key, key);
    assert.equal(api.closures.length, 0);

    await (await requestClose(page)).getByRole('button', { name: 'Cerrar intento' }).click();
    await expect(page.getByText(/se cerró el intento/i)).toBeVisible();
    assert.deepEqual(api.closures, [{ id_sucursal: 1, idempotency_key: key }]);
    assert.equal((await readJournal(page)).pending, null);
    assert.equal(api.creates.length, 1);

    await page.reload();
    const cart = await openCart(page);
    await expect(cart.getByText(SIMPLE)).toBeVisible();
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.committed.size, 1);
    assert.notEqual(api.creates[1].idempotency_key, key);
  });

  await t.test('409, 404, recibos ajenos y pérdida de la respuesta conservan la llave hasta confirmar el cierre', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.createResponses.push('timeout');
    await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    const key = api.creates[0].idempotency_key;

    for (const outcome of [409, 404, 'wrong-account', 'wrong-branch', 'wrong-key', 'lost-response']) {
      api.closeResponses.push(outcome);
      await (await requestClose(page)).getByRole('button', { name: 'Cerrar intento' }).click();
      await expect(page.getByText(outcome === 409 ? /hay un conflicto/i : /no pudimos confirmar el cierre/i)).toBeVisible();
      assert.equal((await readJournal(page)).pending.key, key);
    }
    assert.equal(api.closed.has(key), true);
    await page.reload();
    await (await requestClose(page)).getByRole('button', { name: 'Cerrar intento' }).click();
    await expect(page.getByText(/se cerró el intento/i)).toBeVisible();
    assert.equal((await readJournal(page)).pending, null);
    assert.equal(api.creates.length, 1);
    assert.equal(api.closures.length, 7);
    assert.ok(api.closures.every(({ idempotency_key }) => idempotency_key === key));
  });

  await t.test('cerrar un intento registrado devuelve su ticket usando la sucursal original', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.failCreateResponse = true;
    api.recoveryResponses.push(404);
    const cart = await openCart(page);
    await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    const key = api.creates[0].idempotency_key;
    await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await selectBranch(page, BRANCH_A, BRANCH_B);

    await (await requestClose(page)).getByRole('button', { name: 'Cerrar intento' }).click();
    await expect(page.getByRole('heading', { name: 'Encontramos tu pedido' })).toBeVisible();
    await expect(page.getByText('VTA-00501')).toBeVisible();
    assert.deepEqual(api.closures, [{ id_sucursal: 1, idempotency_key: key }]);
    assert.equal((await readJournal(page)).pending, null);
    assert.equal((await readJournal(page)).generation, 1);
    assert.equal(api.creates.length, 1);
    assert.equal(api.closed.size, 0);
  });

  await t.test('cierra una reserva local si el flujo se desmonta antes de invocar el envío', async (sub) => {
    const { page, api } = await open(sub);
    const outcome = await page.evaluate(async () => {
      const { createPublicMenuFlowSession } = await import('/src/modules/public-menu/store/publicMenuFlowSession.js');
      const accountKey = 'test-reserva-nunca-despachada';
      const session = createPublicMenuFlowSession({ identity: { accountKey, draftOwner: null }, isPreview: false });
      const disconnect = session.connect();
      const { actions } = session;
      actions.selectBranch({ id: 1 });
      actions.selectOrderType('dine-in');
      actions.updateCart(actions.getState().cartRevision, () => [{ id_detalle_menu: 11 }]);
      const { attempt } = await actions.reserveOrder(actions.getState());
      disconnect();
      const dispatched = actions.beginOrderDispatch(attempt);
      const released = await actions.releaseUndispatchedOrder(attempt);
      return { dispatched, released, pending: JSON.parse(localStorage.getItem(accountKey)).pending };
    });
    assert.deepEqual(outcome, { dispatched: false, released: true, pending: null });
    assert.equal(api.creates.length, 0);
  });

  await t.test('una respuesta 409 de creación no libera la reserva aunque la recuperación devuelva 404', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addSimple(page);
    api.createResponses.push({ status: 409, code: 'PUBLIC_MENU_CONFLICT' });
    await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    assert.equal((await readJournal(page)).pending.key, api.creates[0].idempotency_key);
    await page.reload();
    await expect(page.getByText(/todavía no se confirma el registro/i)).toBeVisible();
    assert.equal(api.creates.length, 1);
    assert.equal(api.committed.size, 0);
  });

  await t.test('las notas de cocina omitidas bloquean el envío hasta aceptar expresamente su ausencia', async (sub) => {
    const { page, api } = await open(sub);
    await setupPage(page, origin);
    await addConfigured(page);
    await page.reload();
    await expect(page.getByText('Revisa las notas de tu carrito')).toBeVisible();
    let cart = await openCart(page);
    await expect(cart.getByRole('button', { name: 'Revisa las notas de cocina' })).toBeDisabled();
    await expect(cart.getByText(NOTE)).toHaveCount(0);
    await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
    await selectCategory(page);
    await expect(page.getByRole('complementary', { name: 'Detalle de orden' })
      .getByRole('button', { name: 'Revisa las notas de cocina' })).toBeDisabled();
    assert.equal(api.creates.length, 0);
    assert.equal(await readJournal(page), null);
    cart = await openCart(page);
    await cart.getByRole('button', { name: 'Continuar sin las notas omitidas' }).click();
    assert.equal((await readDraft(page)).omittedNotes, false);
    assert.equal(api.creates.length, 0);
    await page.reload();
    await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
    await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
    assert.equal(api.creates.length, 1);
    assert.equal(api.creates[0].items[0].nota, '');
  });

  const webkitBrowser = await webkit.launch();
  t.after(() => webkitBrowser.close());

  const evidence = process.env.LND_FEEDBACK_EVIDENCE;
  if (evidence) await mkdir(evidence, { recursive: true });
  const widths = [320, 360, 390, 430, 600, 768, 1024, 1280, 1440, 1920];
  const orientations = ['vertical', 'horizontal'];
  for (const [name, engine] of [['Chromium', browser], ['WebKit', webkitBrowser]]) {
    for (const theme of ['light', 'dark']) {
      await t.test(name + ' ' + theme + ': avisos de pedido y recuperación', async (sub) => {
        const { page, api } = await open(sub, true, { engine });
        await page.addInitScript((value) => localStorage.setItem('pm_menu_theme_v2', value), theme);
        await setupPage(page, origin);
        await addSimple(page);
        const cart = await openCart(page);
        const confirm = cart.getByRole('button', { name: 'Confirmar pedido' });

        const checkLayout = async (block, controls, state, maxWidth, centeredElements = []) => {
          for (const orientation of orientations) {
            for (const width of widths) {
              const height = orientation === 'vertical' ? Math.max(620, Math.round(width * 1.35))
                : Math.min(900, Math.round(width * 0.625));
              await page.setViewportSize({ width, height });
              await controls[0].scrollIntoViewIfNeeded();
              const bounds = await block.boundingBox();
              const label = name + ' ' + theme + ' ' + state + ' ' + width + '×' + height;
              assert.ok(bounds, label);
              assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, label);
              assert.ok(bounds.width <= maxWidth + 1, label);
              assert.ok(Math.abs(bounds.x + bounds.width / 2 - width / 2) <= 10, label);
              for (const control of controls) {
                const action = await control.boundingBox();
                assert.ok(action && action.y >= -1 && action.y + action.height <= height + 1, label);
                const coveredBy = await control.evaluate((button) => {
                  const { x, y, width, height } = button.getBoundingClientRect();
                  const hit = document.elementFromPoint(x + width / 2, y + height / 2);
                  return button.contains(hit) ? null : (hit?.className || hit?.tagName || 'viewport');
                });
                assert.equal(coveredBy, null, label);
              }
              if (centeredElements.length) {
                const panelCenter = await block.evaluate((element) =>
                  element.getBoundingClientRect().left + element.clientLeft + element.clientWidth / 2
                );
                for (const [description, element] of centeredElements) {
                  const rect = await element.boundingBox();
                  assert.ok(rect && Math.abs(rect.x + rect.width / 2 - panelCenter) <= 2,
                    label + ': ' + description + ' debe estar centrado en el panel');
                }
              }
              if (evidence && ((orientation === 'vertical' && [390, 768].includes(width)) ||
                (orientation === 'horizontal' && [320, 1440].includes(width)))) {
                await page.screenshot({
                  path: path.join(evidence, [name, theme, state, width, orientation].join('-') + '.png'),
                  animations: 'disabled'
                });
              }
            }
          }
          await page.setViewportSize({ width: 1440, height: 900 });
        };

        // Freeze the toast timer so its real rendered state can be inspected at every width.
        await page.clock.install();
        await page.clock.pauseAt(new Date(Date.now() + 1000));
        api.createResponses.push({ status: 400, code: 'PUBLIC_MENU_VALIDATION_ERROR' });
        await confirm.click();
        const rejection = page.locator('.pm-toast--error').filter({ hasText: 'El servidor rechazó el envío' });
        const redMark = rejection.locator('.pm-toast__error-mark i');
        const dismiss = rejection.getByRole('button', { name: 'Cerrar mensaje' });
        await expect(redMark).toHaveClass(/bi-x-lg/);
        await expect(redMark).toHaveCSS('animation-name', 'pm-feedback-mark');
        await expect(rejection).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 243, 241)' : 'rgb(51, 27, 25)');
        await checkLayout(rejection, [dismiss], 'rechazo', 432);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(redMark).toHaveCSS('animation-name', 'none');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await dismiss.click();
        await page.clock.resume();

        api.failCreateResponse = true;
        api.recoveryResponses.push(404);
        await confirm.click();
        const uncertain = page.locator('.pm-toast--error');
        await expect(uncertain).toContainText(/no pudimos confirmar el envío/i);
        await uncertain.getByRole('button', { name: 'Cerrar mensaje' }).click();
        const recovery = page.locator('.pm-order-recovery');
        await expect(recovery).toContainText(/todavía no se confirma el registro/i);
        await expect(cart.getByRole('button', { name: 'Pedido por verificar' })).toBeDisabled();
        await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
        await expect(recovery).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 248, 235)' : 'rgb(42, 31, 23)');
        const consult = recovery.getByRole('button', { name: 'Consultar pedido' });
        const closeAttempt = recovery.getByRole('button', { name: 'Cerrar intento' });
        await checkLayout(recovery, [consult, closeAttempt], 'recuperacion', 464);
        const key = api.creates[1].idempotency_key;
        assert.equal((await readJournal(page)).pending.key, key);
        await consult.click();
        const recovered = page.getByRole('dialog', { name: 'Encontramos tu pedido' });
        await expect(recovered.getByText('VTA-00501')).toBeVisible();
        assert.deepEqual(api.recoveries.map(({ payload }) => payload.idempotency_key), [key, key]);
        assert.equal(api.creates.length, 2);
        assert.equal(api.committed.size, 1);
        await recovered.getByRole('button', { name: 'Seguir viendo menu' }).click();

        api.failCreateResponse = false;
        await addSimple(page);
        await (await openCart(page)).getByRole('button', { name: 'Confirmar pedido' }).click();
        const success = page.getByRole('dialog', { name: 'Tu orden fue enviada correctamente' });
        const panel = success.locator('.pm-order-success');
        const greenMark = panel.locator('.pm-order-success__icon i');
        const done = panel.getByRole('button', { name: 'Seguir viendo menu' });
        await expect(greenMark).toHaveClass(/bi-check2/);
        await expect(greenMark).toHaveCSS('color', 'rgb(165, 239, 190)');
        await expect(greenMark).toHaveCSS('animation-name', 'pm-feedback-mark');
        await checkLayout(panel, [done], 'confirmacion', 520, [['check', greenMark], ['botón', done]]);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(greenMark).toHaveCSS('animation-name', 'none');
        await done.click();
        await expect(success).toHaveCount(0);
        assert.deepEqual((await readDraft(page)).lines, []);
        assert.equal(api.creates.length, 3);
        assert.equal(api.committed.size, 2);
      });
    }
  }

  for (const [name, engine, profile] of [
    ['Chromium móvil', browser, devices['Pixel 7']],
    ['WebKit móvil', webkitBrowser, devices['iPhone 13']]
  ]) {
    await t.test(name + ' conserva el carrito en el contexto privado y lo aísla de otro contexto', async (sub) => {
      const options = { engine, profile };
      const { page, api } = await open(sub, true, options);
      await setupPage(page, origin);
      await addSimple(page);
      await page.reload();
      const cart = await openCart(page);
      await expect(cart.getByText(SIMPLE)).toBeVisible();

      const separate = await open(sub, true, options);
      await setupPage(separate.page, origin);
      await expect((await openCart(separate.page)).locator('.pm-cart-sheet__empty')).toBeVisible();
      assert.equal(separate.api.creates.length, 0);
      assert.equal(await readJournal(separate.page), null);

      await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
      await expect(page.getByRole('heading', { name: 'Tu orden fue enviada correctamente' })).toBeVisible();
      assert.equal(api.creates.length, 1);
      assert.deepEqual((await readDraft(page)).lines, []);
    });

    await t.test(name + ' sigue mostrando el menú y bloquea el envío sin Web Locks', async (sub) => {
      const { page, api } = await open(sub, true, {
        engine, profile,
        restrict: () => Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
      });
      await setupPage(page, origin);
      await addSimple(page);
      await expect(page.getByText('Seguimiento del pedido no disponible')).toBeVisible();
      const cart = await openCart(page);
      await expect(cart.getByText(SIMPLE)).toBeVisible();
      await expect(cart.getByRole('button', { name: 'Seguimiento no disponible' })).toBeDisabled();
      assert.equal(await readJournal(page), null);
      assert.equal(api.creates.length, 0);
    });

    await t.test(name + ' sigue mostrando el menú y bloquea el envío con escrituras de almacenamiento denegadas', async (sub) => {
      const { page, api } = await open(sub, true, {
        engine, profile,
        restrict: () => {
          Storage.prototype.setItem = () => { throw new DOMException('Almacenamiento denegado', 'QuotaExceededError'); };
        }
      });
      await setupPage(page, origin);
      await addSimple(page);
      await expect(page.getByText('Seguimiento del pedido no disponible')).toBeVisible();
      const cart = await openCart(page);
      await expect(cart.getByText(SIMPLE)).toBeVisible();
      await expect(cart.getByRole('button', { name: 'Seguimiento no disponible' })).toBeDisabled();
      assert.equal(await readJournal(page), null);
      assert.equal(api.creates.length, 0);
    });
  }

  await t.test('WebKit permite navegar cuando ambos almacenes lanzan SecurityError', async (sub) => {
    const { page, api } = await open(sub, false, {
      engine: webkitBrowser, profile: devices['iPhone 13'],
      restrict: () => {
        for (const property of ['localStorage', 'sessionStorage']) {
          Object.defineProperty(window, property, {
            configurable: true,
            get: () => { throw new DOMException('Almacenamiento denegado', 'SecurityError'); }
          });
        }
      }
    });
    await setupPage(page, origin);
    await addSimple(page);
    await expect((await openCart(page)).getByText(SIMPLE)).toBeVisible();
    assert.equal(api.creates.length, 0);
  });
});
