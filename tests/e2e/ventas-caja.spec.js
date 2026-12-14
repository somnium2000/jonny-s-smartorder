/* global process, Buffer */
import { test, expect } from '@playwright/test';

const QA_HOST_PATTERN = /(^|\.)qa\.jonnyshn\.com$/i;
const LOCAL_E2E_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const GEOMETRY_TOLERANCE_PX = 4;

const ensureQaOnly = (baseURL) => {
  const url = new URL(baseURL);
  if (!QA_HOST_PATTERN.test(url.hostname)) {
    throw new Error(`E2E de Caja bloqueado: E2E_BASE_URL debe apuntar a QA, recibido ${url.hostname}.`);
  }
};

const ensureLocalOnly = (baseURL) => {
  const url = new URL(baseURL);
  if (!LOCAL_E2E_HOSTS.has(url.hostname)) {
    throw new Error(`E2E responsive de Caja bloqueado: E2E_BASE_URL debe apuntar a localhost, recibido ${url.hostname}.`);
  }
};

const ensureQaOrLocal = (baseURL) => {
  const url = new URL(baseURL);
  if (!QA_HOST_PATTERN.test(url.hostname) && !LOCAL_E2E_HOSTS.has(url.hostname)) {
    throw new Error(`E2E seguro de Caja bloqueado: host no permitido ${url.hostname}.`);
  }
};

const parseMoney = (value) => {
  const normalized = String(value || '')
    .replace(/[^\d.,-]/g, '')
    .replace(/,/g, '');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
};

const getEnvText = (name) => String(process.env[name] || '').trim();

const catalogByKind = {
  PRODUCTO: 'Productos',
  COMBO: 'Combos',
  RECETA: 'Recetas',
  DESCUENTOS: 'Descuentos'
};

const catalogSearchPlaceholderByKind = {
  PRODUCTO: /Buscar productos/i,
  COMBO: /Buscar combos/i,
  RECETA: /Buscar recetas/i,
  DESCUENTOS: /Buscar items con descuento/i
};

const E2E_CATEGORY_ID = 5;
const E2E_PRODUCTS = Object.freeze([
  {
    id_producto: 990048,
    id_categoria_producto: E2E_CATEGORY_ID,
    nombre_producto: 'E2E Producto Stock 48',
    descripcion_producto: 'Catalogo determinista Fase 2',
    precio: 10,
    cantidad: 48,
    estado: true
  },
  {
    id_producto: 990000,
    id_categoria_producto: E2E_CATEGORY_ID,
    nombre_producto: 'E2E Producto Stock 0',
    descripcion_producto: 'Catalogo determinista Fase 2 con descuento',
    precio: 20,
    cantidad: 0,
    estado: true
  },
  {
    id_producto: 990005,
    id_categoria_producto: E2E_CATEGORY_ID,
    nombre_producto: 'E2E Producto Stock -5',
    descripcion_producto: 'Catalogo determinista Fase 2',
    precio: 30,
    cantidad: -5,
    estado: true
  }
]);

const E2E_CATEGORIES = Object.freeze([
  {
    id_categoria_producto: E2E_CATEGORY_ID,
    nombre_categoria: 'E2E Fase 2',
    estado: true
  }
]);

const E2E_DISCOUNTS = Object.freeze([
  {
    id_descuento_catalogo: 990001,
    nombre_descuento: 'E2E Descuento Stock 0',
    nombre_tipo_descuento: 'PORCENTAJE',
    valor_descuento: 10,
    alcance: 'PRODUCTO',
    productos: [990000],
    estado: true
  }
]);

const E2E_DISCOUNT_TYPES = Object.freeze([
  {
    id_tipo_descuento: 990001,
    nombre_tipo_descuento: 'PORCENTAJE',
    estado: true
  }
]);

const installDeterministicStockCatalog = async (page) => {
  const mutationAttempts = [];

  await page.route('**/*', async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    const url = new URL(request.url());
    const requestOrigin = await request.headerValue('origin');

    if (method === 'OPTIONS' && url.hostname === 'api-qa.jonnyshn.com') {
      await route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': requestOrigin || 'https://qa.jonnyshn.com',
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET, HEAD, OPTIONS',
          'access-control-allow-headers': await request.headerValue('access-control-request-headers') || 'content-type'
        }
      });
      return;
    }

    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      mutationAttempts.push({ method, pathname: url.pathname });
      await route.abort('blockedbyclient');
      return;
    }

    const jsonByPath = new Map([
      ['/ventas/catalogos/categorias', E2E_CATEGORIES],
      ['/ventas/catalogos/productos', E2E_PRODUCTS],
      ['/ventas/catalogos/descuentos', E2E_DISCOUNTS],
      ['/ventas/catalogos/tipos-descuento', E2E_DISCOUNT_TYPES]
    ]);
    const match = [...jsonByPath.entries()].find(([pathname]) => url.pathname.endsWith(pathname));
    if (match) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(match[1])
      });
      return;
    }

    if (url.hostname === 'api-qa.jonnyshn.com') {
      const response = await page.request.get(request.url());
      await route.fulfill({
        status: response.status(),
        headers: {
          ...response.headers(),
          'access-control-allow-origin': requestOrigin || 'https://qa.jonnyshn.com',
          'access-control-allow-credentials': 'true'
        },
        body: await response.body()
      });
      return;
    }

    await route.continue();
  });

  return mutationAttempts;
};

const catalogCardByName = (page, name) =>
  page.locator('[data-testid="ventas-catalog-card"][data-catalog-kind="PRODUCTO"]')
    .filter({ has: page.locator('.vcp-card__name', { hasText: name }) });

const cartLineByName = (page, name) =>
  page.locator('[data-testid="ventas-cart-item"][data-cart-kind="PRODUCTO"]')
    .filter({ hasText: name });

const confirmBulkQuantity = async (page, quantity) => {
  const confirmModal = page.getByRole('alertdialog', { name: /Confirmar cantidad/i });
  await expect(confirmModal).toBeVisible();
  await confirmModal.getByRole('button', { name: new RegExp(`Aplicar ${quantity} ordenes`, 'i') }).click();
  await expect(confirmModal).toBeHidden();
};

const openCaja = async (page) => {
  await page.goto('/dashboard/ventas?tab=caja');
  await expect(page.locator('.ventas-caja-layout__catalog')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.ventas-cart-panel')).toBeVisible();
};

const selectCatalog = async (page, kind) => {
  const tab = page.locator('.ventas-catalog-tabs').getByRole('button', { name: catalogByKind[kind], exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByPlaceholder(catalogSearchPlaceholderByKind[kind])).toBeVisible();
};

const visibleCardsByKind = async (page, kind) => {
  const dataCards = page.locator(`[data-testid="ventas-catalog-card"][data-catalog-kind="${kind}"]`).filter({ hasNotText: /Agotado|Sin stock/i });
  if (await dataCards.count()) return dataCards;
  return page.locator('.vcp-card').filter({ hasText: new RegExp(kind, 'i') }).filter({ hasNotText: /Agotado|Sin stock/i });
};

const addCatalogItem = async (page, kind, preferredName = '') => {
  await selectCatalog(page, kind);
  const search = page.getByPlaceholder(catalogSearchPlaceholderByKind[kind]);
  if (preferredName) {
    await search.fill(preferredName);
  } else {
    await search.fill('');
  }

  const cards = await visibleCardsByKind(page, kind);
  await expect(cards.first(), `No hay ${kind} disponible en el catalogo QA.`).toBeVisible({ timeout: 20_000 });

  let card = cards.first();
  if (kind === 'PRODUCTO') {
    const count = await cards.count();
    for (let index = 0; index < count; index += 1) {
      const candidate = cards.nth(index);
      const stockAttr = await candidate.getAttribute('data-catalog-stock');
      const stockText = await candidate.locator('.vcp-card__stock').innerText().catch(() => '');
      const stock = Number(stockAttr || String(stockText).match(/\d+/)?.[0] || 0);
      if (Number.isFinite(stock) && stock >= 2) {
        card = candidate;
        break;
      }
    }
  }

  const itemName = String(
    await card.getAttribute('data-catalog-name') ||
    await card.locator('.vcp-card__name').innerText().catch(() => '') ||
    kind
  );
  await card.click();
  await resolveComplementModalIfOpen(page);
  return itemName;
};

const resolveComplementModalIfOpen = async (page, optionOffset = 0) => {
  const modal = page.getByRole('dialog', { name: /Seleccionar complementos/i });
  if (!(await modal.isVisible().catch(() => false))) return;

  const options = modal.getByTestId('ventas-complemento-option')
    .or(modal.locator('.ventas-complementos-modal__option'))
    .filter({ has: page.locator('input:not(:disabled)') });
  const count = await options.count();
  if (count > 0) {
    await options.nth(Math.min(optionOffset, count - 1)).click();
  }
  await modal.getByTestId('ventas-complementos-confirmar')
    .or(modal.getByRole('button', { name: /agregar al carrito|guardar complementos/i }))
    .first()
    .click();
  await expect(modal).toBeHidden();
};

const cartLines = async (page, kind) => {
  const dataLines = page.locator(`[data-testid="ventas-cart-item"][data-cart-kind="${kind}"]`);
  if (await dataLines.count()) return dataLines;
  return page.locator('.ventas-cart__item');
};

const addExtrasToLine = async (page, kind, index, quantity) => {
  const lines = await cartLines(page, kind);
  const line = lines.nth(index);
  await expect(line).toBeVisible();
  await line.getByTestId('ventas-cart-extras')
    .or(line.getByRole('button', { name: /extra/i }))
    .first()
    .click();

  const modal = page.getByRole('dialog', { name: /Extras|Editar configuracion de \d+ ordenes/i })
    .or(page.locator('.ventas-extras-modal, .ventas-detail-modal').filter({
      has: page.getByTestId('ventas-extras-confirmar')
    }));
  await expect(modal).toBeVisible();
  let extraOptions = modal.getByTestId('ventas-extra-option').filter({
    has: page.locator('[data-testid="ventas-extra-increment"]:not(:disabled)')
  });
  if (!(await extraOptions.count())) {
    extraOptions = modal.locator('.ventas-extras-modal__card').filter({
      has: page.locator('.ventas-create-modal__qty-control button:not(:disabled)')
    });
  }
  await expect(extraOptions.first(), 'QA no tiene extras disponibles para este item.').toBeVisible();

  const option = extraOptions.first();
  for (let step = 0; step < quantity; step += 1) {
    await option.getByTestId('ventas-extra-increment')
      .or(option.locator('.ventas-create-modal__qty-control button').last())
      .first()
      .click();
  }
  await modal.getByTestId('ventas-extras-confirmar')
    .or(modal.getByRole('button', { name: /confirmar/i }))
    .first()
    .click();
  await expect(modal).toBeHidden();
};

const setLineObservation = async (page, kind, index, text) => {
  const lines = await cartLines(page, kind);
  const line = lines.nth(index);
  await expect(line).toBeVisible();
  await line.getByTestId('ventas-cart-observacion-toggle')
    .or(line.getByRole('button', { name: /obs/i }))
    .first()
    .click();
  await line.getByTestId('ventas-cart-observacion')
    .or(line.locator('textarea'))
    .first()
    .fill(text);
};

const fillCartScenario = async (page) => {
  const comboName = await addCatalogItem(page, 'COMBO', getEnvText('E2E_COMBO_NAME'));
  await addCatalogItem(page, 'COMBO', getEnvText('E2E_COMBO_NAME') || comboName);
  await expect(await cartLines(page, 'COMBO')).toHaveCount(2);
  await addExtrasToLine(page, 'COMBO', 0, 2);
  await addExtrasToLine(page, 'COMBO', 1, 3);
  await setLineObservation(page, 'COMBO', 0, `E2E combo A ${Date.now()}`);
  await setLineObservation(page, 'COMBO', 1, `E2E combo B ${Date.now()}`);

  const recetaName = await addCatalogItem(page, 'RECETA', getEnvText('E2E_RECETA_NAME'));
  await addCatalogItem(page, 'RECETA', getEnvText('E2E_RECETA_NAME') || recetaName);
  const recetaLines = await cartLines(page, 'RECETA');
  await expect(recetaLines).toHaveCount(1);
  await expect(recetaLines.first().locator('.ventas-create-modal__qty-control input')).toHaveValue('2');

  await addCatalogItem(page, 'PRODUCTO');
  await addCatalogItem(page, 'PRODUCTO');
  const productLines = await cartLines(page, 'PRODUCTO');
  await expect(productLines).toHaveCount(1);
  await expect(productLines.first().locator('.ventas-create-modal__qty-control input')).toHaveValue('2');

  return { comboName, recetaName };
};

const assertIndependentCustomLines = async (page) => {
  const comboLines = await cartLines(page, 'COMBO');
  const recetaLines = await cartLines(page, 'RECETA');
  await expect(comboLines).toHaveCount(2);
  await expect(recetaLines).toHaveCount(1);
  await expect(comboLines.nth(0).getByTestId('ventas-cart-custom-qty')).toContainText('1 unidad');
  await expect(comboLines.nth(1).getByTestId('ventas-cart-custom-qty')).toContainText('1 unidad');
  await expect(recetaLines.first().locator('.ventas-create-modal__qty-control input')).toHaveValue('2');

  const firstComboKey = await comboLines.nth(0).getAttribute('data-cart-key');
  const secondComboKey = await comboLines.nth(1).getAttribute('data-cart-key');
  expect(firstComboKey).toBeTruthy();
  expect(secondComboKey).toBeTruthy();
  expect(firstComboKey).not.toBe(secondComboKey);
};

const setRecipeQuantity = async (page, quantity) => {
  const recetaLine = (await cartLines(page, 'RECETA')).first();
  await expect(recetaLine).toBeVisible();
  const quantityInput = recetaLine.locator('.ventas-create-modal__qty-control input').first();
  await quantityInput.fill(String(quantity));
  await quantityInput.press('Enter');
  const confirmModal = page.getByRole('alertdialog', { name: /Confirmar cantidad/i });
  await expect(confirmModal).toBeVisible();
  await confirmModal.getByRole('button', { name: new RegExp(`Aplicar ${quantity} ordenes`, 'i') }).click();
  await expect(confirmModal).toBeHidden();
  await expect(recetaLine.locator('.ventas-create-modal__qty-control input')).toHaveValue(String(quantity));
};

const openFinalize = async (page) => {
  await page.getByTestId('ventas-cart-continuar').click();
  const checkout = page.getByRole('region', { name: /Finalizar operacion/i });
  await expect(checkout).toBeVisible();
  return checkout;
};

const payNow = async (page) => {
  const modal = await openFinalize(page);
  await modal.getByTestId('ventas-finalizar-tab-pagar').click();
  await modal.getByText('Agregar datos de contacto', { exact: true }).click();
  await modal.getByTestId('ventas-contacto-telefono').fill('99999999');
  const totalText = await modal.locator('[aria-label="Contexto de la venta"] strong').nth(1).innerText();
  await modal.getByTestId('ventas-pago-monto-recibido').fill(parseMoney(totalText).toFixed(2));
  await modal.getByTestId('ventas-confirmar-pago').click();
  await page.waitForLoadState('networkidle').catch(() => null);
};

const createPendingOrder = async (page) => {
  const modal = await openFinalize(page);
  await modal.getByTestId('ventas-finalizar-tab-pendiente').click();
  await modal.getByText('Agregar datos de contacto', { exact: true }).click();
  await modal.getByTestId('ventas-pendiente-nombre-contacto').fill(`E2E Pendiente ${Date.now()}`);
  await modal.getByTestId('ventas-contacto-telefono').fill('99999999');
  await modal.getByTestId('ventas-crear-pedido-pendiente').click();
  await page.waitForLoadState('networkidle').catch(() => null);
};

test.describe('Caja: deficit de stock con catalogo determinista', () => {
  test.beforeAll(async ({ baseURL }) => {
    ensureQaOrLocal(baseURL);
  });

  test('permite stock 48, 0 y -5, conserva descuentos y respeta el limite 999', async ({ page }) => {
    const mutationAttempts = await installDeterministicStockCatalog(page);
    await page.goto('/auth/login');
    await page.evaluate(() => {
      window.localStorage.setItem('smartorder_auth_session_hint', '1');
    });
    await openCaja(page);
    await selectCatalog(page, 'PRODUCTO');

    const stock48Card = catalogCardByName(page, 'E2E Producto Stock 48');
    const stock0Card = catalogCardByName(page, 'E2E Producto Stock 0');
    const negativeStockCard = catalogCardByName(page, 'E2E Producto Stock -5');
    await expect(stock48Card).toBeVisible();
    await expect(stock0Card).toBeVisible();
    await expect(negativeStockCard).toBeVisible();
    await expect(stock0Card).toHaveAttribute('role', 'button');

    await stock48Card.click();
    const stock48Line = cartLineByName(page, 'E2E Producto Stock 48');
    const stock48Quantity = stock48Line.getByRole('textbox', { name: /Cantidad de E2E Producto Stock 48/i });
    await expect(stock48Line).toBeVisible();

    await stock48Quantity.fill('48');
    await stock48Quantity.press('Enter');
    await confirmBulkQuantity(page, 48);
    const incrementStock48 = stock48Line.getByRole('button', { name: /Aumentar cantidad de E2E Producto Stock 48/i });
    await expect(incrementStock48).toBeEnabled();
    await incrementStock48.click();
    await expect(stock48Quantity).toHaveValue('49');

    await stock0Card.click();
    await expect(cartLineByName(page, 'E2E Producto Stock 0')).toBeVisible();
    await negativeStockCard.click();
    await expect(cartLineByName(page, 'E2E Producto Stock -5')).toBeVisible();

    await stock48Quantity.fill('1');
    await stock48Quantity.press('Enter');
    await expect(stock48Quantity).toHaveValue('1');
    await stock48Quantity.fill('49');
    await stock48Quantity.press('Enter');
    await confirmBulkQuantity(page, 49);
    await expect(stock48Quantity).toHaveValue('49');

    await selectCatalog(page, 'DESCUENTOS');
    await expect(catalogCardByName(page, 'E2E Producto Stock 0')).toBeVisible();

    const stock48LineAfterCatalogChange = cartLineByName(page, 'E2E Producto Stock 48');
    const technicalLimitInput = stock48LineAfterCatalogChange.getByRole('textbox', {
      name: /Cantidad de E2E Producto Stock 48/i
    });
    await technicalLimitInput.fill('999');
    await technicalLimitInput.press('Enter');
    await confirmBulkQuantity(page, 999);
    await expect(technicalLimitInput).toHaveValue('999');
    await expect(stock48LineAfterCatalogChange.getByRole('button', {
      name: /Aumentar cantidad de E2E Producto Stock 48/i
    })).toBeDisabled();

    await technicalLimitInput.fill('1000');
    await technicalLimitInput.press('Enter');
    await expect(technicalLimitInput).toHaveValue('999');
    await expect(page.locator('.ventas-create-modal__error')).toContainText(/entero entre 1 y 999/i);

    expect(mutationAttempts, 'El escenario E2E no debe intentar peticiones mutantes.').toEqual([]);
  });
});

test.describe.serial('Caja: combos y recetas independientes', () => {
  test.beforeAll(async ({ baseURL }) => {
    ensureQaOnly(baseURL);
  });

  test.beforeEach(async ({ page }) => {
    await openCaja(page);
  });

  test('pagar ahora conserva cards independientes y producto acumulado', async ({ page }, testInfo) => {
    const scenario = await fillCartScenario(page);
    await assertIndependentCustomLines(page);

    await testInfo.attach('ventas-caja-carrito-pagar-ahora', {
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify({
        caso: 'pagar ahora',
        combo: scenario.comboName,
        receta: scenario.recetaName,
        combos_en_carrito: await (await cartLines(page, 'COMBO')).count(),
        recetas_en_carrito: await (await cartLines(page, 'RECETA')).count(),
        productos_en_carrito: await (await cartLines(page, 'PRODUCTO')).count()
      }, null, 2))
    });

    await payNow(page);
    await expect(page.getByRole('dialog').or(page.locator('.ventas-detail-modal'))).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('body')).toContainText(/venta|factura|pedido/i);
  });

  test('pedido pendiente conserva lineas separadas', async ({ page }, testInfo) => {
    const scenario = await fillCartScenario(page);
    await assertIndependentCustomLines(page);

    await testInfo.attach('ventas-caja-carrito-pendiente', {
      contentType: 'application/json',
      body: Buffer.from(JSON.stringify({
        caso: 'pedido pendiente',
        combo: scenario.comboName,
        receta: scenario.recetaName,
        combos_en_carrito: await (await cartLines(page, 'COMBO')).count(),
        recetas_en_carrito: await (await cartLines(page, 'RECETA')).count(),
        productos_en_carrito: await (await cartLines(page, 'PRODUCTO')).count()
      }, null, 2))
    });

    await createPendingOrder(page);
    await expect(page.locator('body')).toContainText(/pendiente|pedido/i, { timeout: 30_000 });
  });

  test('receta configurada soporta cantidad masiva y extras por orden', async ({ page }) => {
    const recetaName = await addCatalogItem(page, 'RECETA', getEnvText('E2E_RECETA_NAME'));
    await expect(await cartLines(page, 'RECETA')).toHaveCount(1);

    await setRecipeQuantity(page, 99);
    await addExtrasToLine(page, 'RECETA', 0, 1);
    const recetaLine = (await cartLines(page, 'RECETA')).first();
    await expect(recetaLine).toContainText(/99 en total/i);

    await recetaLine.getByTestId('ventas-cart-complementos')
      .or(recetaLine.getByRole('button', { name: /complementos/i }))
      .first()
      .click();
    const complementModal = page.getByRole('dialog', { name: /Editar configuracion de 99 ordenes|Seleccionar complementos/i });
    await expect(complementModal).toBeVisible();
    await complementModal.getByTestId('ventas-complementos-confirmar')
      .or(complementModal.getByRole('button', { name: /Aplicar a las 99 ordenes|Guardar complementos/i }))
      .first()
      .click();
    await expect(complementModal).toBeHidden();
    await expect((await cartLines(page, 'RECETA')).first().locator('.ventas-create-modal__qty-control input')).toHaveValue('99');

    await addCatalogItem(page, 'RECETA', getEnvText('E2E_RECETA_NAME') || recetaName);
    await expect(await cartLines(page, 'RECETA')).toHaveCount(1);
  });
});

test.describe('Caja: checkout integrado responsive', () => {
  test.beforeAll(async ({ baseURL }) => {
    ensureLocalOnly(baseURL);
  });

  test('conserva borrador y carrito; confirma cuenta desde checkout con transporte simulado', async ({ page }, testInfo) => {
    const mutations = [];
    let allowAccountAdd = false;
    const permissions = ['VENTAS_VER', 'VENTAS_CREAR', 'VENTAS_CARRITO_EDITAR', 'VENTAS_DESCUENTO_APLICAR', 'VENTAS_DESCUENTOS_CATALOGO_VER', 'VENTAS_METODO_PAGO_SELECCIONAR', 'VENTAS_DETALLE_VER'];
    const session = { id_sesion_caja: 19, id_caja: 3, id_sucursal: 1, nombre_caja: 'Caja principal', nombre_sucursal: 'Tegucigalpa', rol_codigo: 'RESPONSABLE', estado_codigo: 'ABIERTA' };
    const recipes = Array.from({ length: 10 }, (_, index) => ({
      id_receta: 100 + index,
      id_tipo_departamento: 5,
      nombre_receta: index === 0 ? 'Alitas seis piezas con salsa especial y nombre deliberadamente largo' : 'Alitas ' + (index * 2 + 6) + ' piezas',
      precio: 140 + index * 15,
      estado: true,
      requiere_complementos: index === 0,
      minimo_complementos: index === 0 ? 1 : 0,
      maximo_complementos: index === 0 ? 1 : 0,
      complementos_disponibles: index === 0 ? [{ id_complemento: 501, nombre: 'BBQ', disponible: true }] : []
    }));
    const bootstrap = { data: {
      id_sucursal: 1,
      sucursales_disponibles: [{ id_sucursal: 1, nombre_sucursal: 'Tegucigalpa' }],
      departamentos: [{ id_tipo_departamento: 5, nombre_departamento: 'Alitas' }],
      departamento_activo: { id_tipo_departamento: 5 },
      recetas: recipes,
      sesion_caja: session
    }, meta: {} };

    await page.route('**/*', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const method = request.method().toUpperCase();
      if (!['GET', 'HEAD'].includes(method)) {
        mutations.push({ method, path, body: request.postDataJSON() });
        if (allowAccountAdd && method === 'POST' && path === '/ventas/cuentas-abiertas/42/consumos') {
          await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
            id_cuenta_abierta: 42, id_pedido: 1004, id_sucursal: 1, version: 4,
            referencia: 'Mesa QA', numero_pedido: 'PED-01004',
            requiere_cocina: false, total: '2095.00', monto_pendiente: '2345.00'
          }) });
          return;
        }
        await route.abort('blockedbyclient');
        return;
      }
      let payload;
      if (path === '/me') payload = { usuario: { id_usuario: 91, id_sucursal: 1, nombre_usuario: 'QA Caja', roles: ['ADMIN'], permisos: permissions }, roles: ['ADMIN'], permisos: permissions };
      else if (path === '/perfil') payload = { perfil: {} };
      else if (path === '/seguridad/permisos') payload = { permisos: permissions };
      else if (path === '/ventas/caja/bootstrap') payload = bootstrap;
      else if (path === '/ventas/cajas/mi-asignacion-activa' || path === '/ventas/cajas/mi-sesion-activa') payload = { ...session, estado_operativo: 'SESION_ACTIVA_USUARIO', puede_operar: true };
      else if (path === '/ventas/pedidos-pendientes') payload = { items: [], total: 0,
        summary: { total_pedidos_pendientes: 3, monto_total_pendiente: '570.00' } };
      else if (path === '/ventas/cuentas-abiertas') payload = { items: [{ id_cuenta_abierta: 42, id_sucursal: 1, referencia: 'Mesa QA', nombre_cliente: 'Cliente QA', numero_pedido_inicial: 'PED-01001', estado: 'ABIERTA', version: 3, monto_pendiente: '250.00' }], total: 1, page_size: 20 };
      else if (path === '/ventas/cuentas-abiertas/42') payload = { id_cuenta_abierta: 42, id_sucursal: 1, referencia: 'Mesa QA', nombre_cliente: 'Cliente QA', numero_pedido_inicial: 'PED-01001', estado: 'ABIERTA', version: 3, monto_pendiente: '250.00' };
      else if (path === '/ventas/catalogos/recetas') payload = recipes;
      else if (path === '/ventas/catalogos/extras-permitidos') payload = [{ id_extra: 901, codigo: 'PAPAS', nombre: 'Papas extra', precio: 20, estado: true, disponible: true, inventario_configurado: true, id_insumo: 1, stock_disponible: 100, cantidad_consumo_base: 1 }];
      else if (path.startsWith('/ventas/catalogos/') || path.startsWith('/ventas/')) payload = [];
      if (payload === undefined) {
        if (new URL(request.url()).hostname.includes('supabase.co')) await route.abort('blockedbyclient');
        else await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/auth/login');
    await page.evaluate(() => localStorage.setItem('smartorder_auth_session_hint', '1'));
    await openCaja(page);
    await expect(page.locator('#ventas-caja-navbar-status')).toContainText('Caja activa');
    await page.getByRole('button', { name: 'Expandir detalle de caja activa' }).click();
    await expect(page.locator('#ventas-caja-navbar-status')).toContainText('Sesión');
    await page.getByRole('button', { name: 'Contraer detalle de caja activa' }).click();
    await expect(page.getByTestId('ventas-pendientes-bubble')).toContainText('3');
    const pendingPosition = await page.getByTestId('ventas-pendientes-bubble').evaluate((element) => ({
      top: element.getBoundingClientRect().top,
      cartTop: element.closest('.ventas-create-modal__cart-head').getBoundingClientRect().top
    }));
    expect(pendingPosition.top - pendingPosition.cartTop).toBeLessThan(16);
    await page.getByTestId('ventas-pendientes-bubble').click();
    await expect(page.getByRole('dialog', { name: 'Registrar pago' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Registrar pago' }).getByRole('button', { name: 'Cerrar' }).click();
    await expect(page.getByRole('button', { name: 'Alitas', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.ventas-catalog-filter').first()).toHaveText('Alitas');
    await expect(page.locator('.ventas-caja-page .vcp-card__media').first()).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('catalogo-1366.png') });
    for (let index = 0; index < recipes.length; index += 1) {
      await page.getByRole('button', { name: 'Agregar ' + recipes[index].nombre_receta }).click();
      await resolveComplementModalIfOpen(page);
    }
    await addExtrasToLine(page, 'RECETA', 0, 1);
    await expect(await cartLines(page, 'RECETA')).toHaveCount(10);
    const firstCartLine = (await cartLines(page, 'RECETA')).first();
    await firstCartLine.getByTestId('ventas-cart-observacion-toggle').click();
    await firstCartLine.getByTestId('ventas-cart-observacion').fill('Sin picante, salsa aparte');
    await firstCartLine.getByTestId('ventas-cart-observacion-toggle').click();
    await expect(firstCartLine).toContainText('Salsas:');
    await expect(firstCartLine).toContainText('Papas extra');
    await expect(firstCartLine).toContainText('Obs: Sin picante, salsa aparte');
    const cartPanel = page.locator('.ventas-caja-layout__cart');
    const summaryToggle = cartPanel.getByRole('button', { name: 'Resumen' });
    await expect(summaryToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(cartPanel.getByText('Subtotal bruto')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('carrito-10-1366-768.png') });
    await summaryToggle.click();
    await expect(summaryToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(cartPanel.getByText('Subtotal bruto')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('carrito-resumen-expandido-1366-768.png') });
    await summaryToggle.click();
    await page.setViewportSize({ width: 1366, height: 620 });
    await expect(cartPanel.getByRole('button', { name: 'Continuar' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(620 + GEOMETRY_TOLERANCE_PX);
    await page.screenshot({ path: testInfo.outputPath('carrito-10-1366-620.png') });
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByRole('searchbox', { name: 'Buscar en Recetas' }).fill('Alitas 8');
    const checkout = await openFinalize(page);
    await expect(page.locator('.ventas-caja-layout__catalog')).toBeHidden();
    await expect(page.locator('.ventas-caja-layout__cart')).toContainText('10 items');
    const checkoutGeometry = await page.evaluate(() => ({
      formBottom: document.querySelector('.ventas-finalizar-inline .ventas-modal-footer').getBoundingClientRect().top,
      modalityBottom: document.querySelector('.ventas-finalizar-inline [aria-label="Modalidad"]').getBoundingClientRect().bottom,
      documentWidth: document.documentElement.scrollWidth,
      documentHeight: document.documentElement.scrollHeight
    }));
    await page.screenshot({ path: testInfo.outputPath('checkout-1366.png') });
    expect(checkoutGeometry.modalityBottom).toBeLessThanOrEqual(checkoutGeometry.formBottom);
    expect(checkoutGeometry.documentWidth).toBeLessThanOrEqual(1366 + GEOMETRY_TOLERANCE_PX);
    expect(checkoutGeometry.documentHeight).toBeLessThanOrEqual(768 + GEOMETRY_TOLERANCE_PX);
    await page.setViewportSize({ width: 1366, height: 620 });
    await page.screenshot({ path: testInfo.outputPath('checkout-1366-viewport-620.png') });
    const compactGeometry = await page.evaluate(() => ({
      modalityBottom: document.querySelector('.ventas-finalizar-inline [aria-label="Modalidad"]').getBoundingClientRect().bottom,
      footerTop: document.querySelector('.ventas-finalizar-inline .ventas-modal-footer').getBoundingClientRect().top,
      documentHeight: document.documentElement.scrollHeight
    }));
    expect(compactGeometry.modalityBottom).toBeLessThanOrEqual(compactGeometry.footerTop);
    expect(compactGeometry.documentHeight).toBeLessThanOrEqual(620 + GEOMETRY_TOLERANCE_PX);
    await page.setViewportSize({ width: 1366, height: 768 });
    await checkout.getByRole('button', { name: 'Monto exacto' }).click();
    const amount = checkout.getByTestId('ventas-pago-monto-recibido');
    const exact = Number(await amount.inputValue());
    expect(exact).toBeGreaterThan(0);
    await amount.fill((exact + 25).toFixed(2));
    await expect(checkout).toContainText('L 25.00');
    await checkout.getByRole('button', { name: 'Volver al catálogo' }).last().click();
    await expect(page.getByRole('searchbox', { name: 'Buscar en Recetas' })).toHaveValue('Alitas 8');
    await expect(page.locator('.ventas-caja-layout__cart')).toContainText('10 items');
    await openFinalize(page);
    await expect(amount).toHaveValue((exact + 25).toFixed(2));

    await checkout.getByRole('group', { name: 'Método de pago' }).getByRole('button', { name: 'Tarjeta' }).click();
    await checkout.getByRole('textbox', { name: 'Referencia' }).fill('POS-123');
    await expect(checkout.getByTestId('ventas-confirmar-pago')).toBeEnabled();
    await checkout.getByRole('group', { name: 'Método de pago' }).getByRole('button', { name: 'Transferencia' }).click();
    await expect(checkout.getByRole('textbox', { name: 'Referencia' })).toHaveValue('POS-123');
    await checkout.getByRole('checkbox', { name: 'Dividir artículos' }).check();
    const divisionSelectors = checkout.locator('.ventas-finalizar-modal__split-body select');
    await expect(divisionSelectors).toHaveCount(10);
    await expect(checkout.getByTestId('ventas-confirmar-pago')).toBeDisabled();
    for (let index = 0; index < 10; index += 1) await divisionSelectors.nth(index).selectOption(index === 0 ? '2' : '1');
    await expect(checkout.getByTestId('ventas-confirmar-pago')).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('checkout-dividido-1366.png') });
    await checkout.getByRole('checkbox', { name: 'Dividir artículos' }).uncheck();
    await checkout.getByTestId('ventas-finalizar-tab-pendiente').click();
    await checkout.getByRole('group', { name: 'Modalidad' }).getByRole('button', { name: 'DELIVERY' }).click();
    await expect(checkout.getByText('Direccion de entrega (opcional)')).toBeVisible();
    await expect(page.locator('.ventas-cart-checkout-action__button')).toHaveText('Crear pedido pendiente');
    await expect(page.locator('.ventas-cart-checkout-action__button')).toBeVisible();
    await checkout.getByRole('tab', { name: 'Cuenta abierta' }).click();
    await expect(checkout.getByRole('button', { name: 'Nueva cuenta' })).toHaveAttribute('aria-pressed', 'true');
    await checkout.getByTestId('ventas-cuenta-referencia').fill('Mesa de prueba');
    await expect(page.getByTestId('ventas-confirmar-cuenta-carrito')).toBeEnabled();
    await checkout.getByRole('button', { name: 'Cuenta existente' }).click();
    await expect(checkout.getByRole('button', { name: 'Cuenta existente' })).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({ path: testInfo.outputPath('cuenta-checkout-1366.png') });
    await checkout.getByRole('tab', { name: 'Pagar ahora' }).click();

    await page.setViewportSize({ width: 900, height: 768 });
    await checkout.getByRole('button', { name: 'Volver al catálogo' }).last().click();
    await expect(page.locator('.ventas-caja-card')).toHaveCSS('height', /\d+px/);
    await openFinalize(page);
    await expect.poll(async () => checkout.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThan(70);
    await expect.poll(async () => checkout.locator('.ventas-modal-footer').evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThan(768);
    await page.screenshot({ path: testInfo.outputPath('checkout-900.png') });

    await page.setViewportSize({ width: 425, height: 820 });
    await expect(page.locator('.ventas-caja-mobile-cart-bar')).toBeVisible();
    const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + GEOMETRY_TOLERANCE_PX);
    await page.screenshot({ path: testInfo.outputPath('checkout-mobile.png') });
    await page.getByRole('button', { name: 'Abrir carrito de venta' }).click();
    await expect(page.getByRole('dialog', { name: /Carrito/ })).toContainText('10 items');
    await page.screenshot({ path: testInfo.outputPath('carrito-mobile.png') });
    await page.getByRole('dialog', { name: /Carrito/ }).getByRole('button', { name: 'Cerrar carrito' }).click();

    await page.getByRole('button', { name: 'Abrir menú principal' }).click();
    await expect.poll(async () => page.evaluate(() => document.querySelector('.sidebar-wrapper')?.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => document.querySelector('.sidebar-wrapper')?.contains(document.activeElement))).toBe(true);
    page.once('dialog', async (dialog) => dialog.dismiss());
    await page.getByRole('dialog', { name: 'Menú principal' }).getByRole('link', { name: 'Ventas' }).click();
    await expect(page).toHaveURL(/tab=caja/);
    await expect(page.locator('.ventas-caja-layout__cart')).toContainText('10 items');
    await page.keyboard.press('Escape');
    await expect.poll(async () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe('Abrir menú principal');
    expect(mutations.filter(({ path }) => /\/ventas\/(?:ventas|pedidos-pendientes|pedidos\/\d+\/cobrar)/.test(path))).toHaveLength(0);
    await page.setViewportSize({ width: 1366, height: 768 });
    const accountCheckout = await openFinalize(page);
    await accountCheckout.getByRole('tab', { name: 'Cuenta abierta' }).click();
    await accountCheckout.getByRole('button', { name: 'Cuenta existente' }).click();
    await accountCheckout.getByRole('button', { name: /Mesa QA/ }).click();
    await expect(accountCheckout.getByText(/Seleccionada:.*Mesa QA/)).toBeVisible();
    await expect(accountCheckout.locator('.ventas-account-choice__selected')).toContainText('PED-01001');
    await expect(accountCheckout.locator('.ventas-account-choice__selected')).not.toContainText('Cuenta #42');
    await expect(page.getByTestId('ventas-confirmar-cuenta-carrito')).toBeEnabled();
    await expect(page.locator('.ventas-caja-layout__cart')).toContainText('10 items');
    await page.setViewportSize({ width: 1920, height: 870 });
    await page.screenshot({ path: testInfo.outputPath('cuenta-checkout-1920-browser.png') });
    await page.setViewportSize({ width: 1366, height: 768 });
    expect(mutations).toHaveLength(0);
    allowAccountAdd = true;
    await page.getByTestId('ventas-confirmar-cuenta-carrito').click();
    await expect(page).toHaveURL(/tab=pedidos/);
    await expect(page.getByText(/PED-01004 confirmado/)).toBeVisible();
    await expect(page.getByRole('region', { name: 'Mesa QA' })).toBeVisible();
    expect(mutations).toHaveLength(1);
    expect(mutations[0].body.version).toBe(3);
    expect(mutations[0].body.items).toHaveLength(10);
  });
});

test.describe('Pedidos: cuentas abiertas responsive', () => {
  test.beforeAll(async ({ baseURL }) => { ensureLocalOnly(baseURL); });

  test('superadmin conserva selector de sucursal en Cuentas abiertas', async ({ page }, testInfo) => {
    const listedBranches = [];
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (route.request().method() !== 'GET') { await route.abort('blockedbyclient'); return; }
      let payload;
      if (url.pathname === '/me') payload = { usuario: { id_usuario: 91, id_sucursal: 1,
        nombre_usuario: 'QA Caja', roles: ['SUPER_ADMIN'], permisos: ['VENTAS_VER', 'VENTAS_CREAR'] },
        roles: ['SUPER_ADMIN'], permisos: ['VENTAS_VER', 'VENTAS_CREAR'] };
      else if (url.pathname === '/perfil') payload = { perfil: {} };
      else if (url.pathname === '/seguridad/permisos') payload = { permisos: ['VENTAS_VER', 'VENTAS_CREAR'] };
      else if (url.pathname === '/sucursales') payload = [
        { id_sucursal: 1, nombre_sucursal: 'Tegucigalpa', estado: true },
        { id_sucursal: 2, nombre_sucursal: 'Comayagua', estado: true }
      ];
      else if (url.pathname === '/ventas/cuentas-abiertas') {
        listedBranches.push(url.searchParams.get('id_sucursal'));
        payload = { items: [], total: 0, page_size: 20 };
      }
      else if (url.pathname === '/ventas/pedidos-menu' || url.pathname === '/ventas') payload = [];
      else if (url.pathname.startsWith('/ventas/')) payload = [];
      if (payload === undefined) {
        if (LOCAL_E2E_HOSTS.has(url.hostname)) await route.continue();
        else await route.abort('blockedbyclient');
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    await page.goto('/auth/login');
    await page.evaluate(() => localStorage.setItem('smartorder_auth_session_hint', '1'));
    await page.goto('/dashboard/ventas?tab=pedidos');
    await page.getByRole('tab', { name: 'Cuentas abiertas' }).click();
    const branch = page.getByRole('combobox', { name: 'Sucursal' });
    await expect(branch).toBeVisible();
    await branch.click();
    await page.getByRole('option', { name: 'Tegucigalpa' }).click();
    await expect(branch).toContainText('Tegucigalpa');
    await expect.poll(() => listedBranches).toContain('1');
    await page.screenshot({ path: testInfo.outputPath('cuentas-selector-sucursal.png') });
  });

  test('HTTP 202 conserva identidad y recupera con la misma clave sin otro POST', async ({ page }) => {
    const posts = [];
    const recoveries = [];
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/ventas/cuentas-abiertas/42/cobrar' && request.method() === 'POST') {
        posts.push({ key: request.headers()['idempotency-key'], body: request.postDataJSON() });
        await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ code: 'RETRY_SAME_KEY' }) });
        return;
      }
      if (url.pathname === '/ventas/cuentas-abiertas/idempotency-result' && request.method() === 'GET') {
        recoveries.push({ key: request.headers()['idempotency-key'], params: Object.fromEntries(url.searchParams) });
        await route.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ id_cuenta_abierta: 42, id_factura: 9001, estado: 'CERRADA' }) });
        return;
      }
      if (!LOCAL_E2E_HOSTS.has(url.hostname)) {
        await route.abort('blockedbyclient'); return;
      }
      await route.continue();
    });
    await page.goto('/auth/login');
    const result = await page.evaluate(async () => {
      const service = (await import('/src/services/cuentasAbiertasService.js')).default;
      let code = null;
      try { await service.charge({ idCuenta: 42, idUsuario: 91,
        payload: { id_sucursal: 1, id_sesion_caja: 19, version: 3, id_metodo_pago: 1, monto_recibido: '100.00' } }); }
      catch (error) { code = error.code; }
      const pending = service.pending();
      const recovered = await service.recover({ idUsuario: 91, idSucursal: 1 });
      return { code, pending, recovered, pendingAfter: service.pending() };
    });
    expect(result.code).toBe('RETRY_SAME_KEY');
    expect(result.pending).toMatchObject({ operation: 'COBRAR', idCuenta: 42,
      idUsuario: 91, idSucursal: 1, idSesionCaja: 19, version: 3 });
    expect(result.recovered.id_factura).toBe(9001);
    expect(result.pendingAfter).toBeNull();
    expect(posts).toHaveLength(1);
    expect(recoveries).toHaveLength(1);
    expect(recoveries[0].key).toBe(posts[0].key);
    expect(recoveries[0].params).toMatchObject({ operation: 'COBRAR', id_cuenta_abierta: '42',
      id_sucursal: '1', id_sesion_caja: '19' });
    expect(posts[0].body.version).toBe(3);
  });

  test('muestra consumos historicos, precuenta y solo el nuevo consumo', async ({ page }, testInfo) => {
    const mutations = [];
    const accountSearchTerms = [];
    let allowAccountOpen = false;
    let accountOpened = false;
    let allowAccountCharge = false;
    let accountClosed = false;
    const printJobs = [];
    const recoveries = [];
    const permissions = ['VENTAS_VER', 'VENTAS_CREAR'];
    const session = { id_sesion_caja: 19, id_caja: 3, id_sucursal: 1, estado_codigo: 'ABIERTA', rol_codigo: 'RESPONSABLE' };
    const account = {
      id_cuenta_abierta: 42, id_sucursal: 1, referencia: 'Mesa 4', nombre_cliente: 'Cliente QA',
      estado: 'ABIERTA', version: 3, fecha_apertura: '2026-12-06T12:00:00',
      monto_pendiente: '385.00', total: '385.00', pedidos_count: 3,
      numero_pedido_inicial: 'PED-01001'
    };
    const orders = [1, 2, 3].map((number) => ({
      id_pedido: 1000 + number, numero_pedido: `PED-0100${number}`,
      fecha_hora_pedido: `2026-12-06T12:0${number}:00`,
      estado_preparacion: number === 3 ? 'En preparación' : 'Entregado',
      estado_pago_control: 'PENDIENTE_PAGO', estado_pago_nombre: 'Pendiente de pago',
      monto_pendiente: number === 1 ? '0.00' : number === 3 ? '145.00' : '120.00',
      total: number === 3 ? '145.00' : '120.00',
      items: [{ id_detalle_pedido: 2000 + number, id_pedido: 1000 + number, numero_pedido: `PED-0100${number}`,
        cantidad: 1, nombre_item: 'Alitas BBQ con papas extra y nombre histórico largo',
        precio_unitario: '100.00', total: number === 3 ? '145.00' : '120.00',
        extras: [{ nombre: 'Papas extra', cantidad_total: 1, precio_unitario: '20.00' }] }]
    }));
    const recipes = [{ id_receta: 91, id_tipo_departamento: 5, nombre_receta: 'Nuevo consumo de alitas',
      precio: 140, estado: true, requiere_complementos: false }];

    await page.addInitScript(() => { window.print = () => { window.__precuentaPrinted = true; }; });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method().toUpperCase();
      if (url.hostname.endsWith('.supabase.co')) { await route.abort('blockedbyclient'); return; }
      if (allowAccountOpen && method === 'POST' && path === '/ventas/cuentas-abiertas') {
        accountOpened = true;
        mutations.push({ method, path, body: request.postDataJSON() });
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
          id_cuenta_abierta: 43, id_pedido: 1004, id_sucursal: 1, estado: 'ABIERTA', version: 1,
          total: '140.00', monto_pendiente: '140.00', numero_pedido: 'PED-01004', total_productos: 1,
          requiere_cocina: true, requiere_revision: false, accion_operativa: 'ENVIAR_COCINA', lineas_invalidas: []
        }) });
        return;
      }
      if (allowAccountCharge && method === 'POST' && path === '/ventas/cuentas-abiertas/42/cobrar') {
        mutations.push({ method, path, body: request.postDataJSON() });
        await route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ code: 'RETRY_SAME_KEY' }) });
        return;
      }
      if (allowAccountCharge && method === 'GET' && path === '/ventas/cuentas-abiertas/idempotency-result') {
        recoveries.push({ key: request.headers()['idempotency-key'], params: Object.fromEntries(url.searchParams) });
        accountClosed = true;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          id_cuenta_abierta: 42, id_factura: 9001, id_sucursal: 1, id_caja: 3,
          id_sesion_caja: 19, estado: 'CERRADA', monto_pendiente: '0.00'
        }) });
        return;
      }
      if (allowAccountCharge && method === 'POST' && path === '/ventas/9001/print-jobs') {
        printJobs.push({ key: request.headers()['idempotency-key'], body: request.postDataJSON() });
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ job: { id_trabajo: 701, estado: 'pendiente' } }) });
        return;
      }
      if (method !== 'GET' && method !== 'HEAD') {
        mutations.push({ method, path, body: request.postDataJSON() });
        await route.abort('blockedbyclient');
        return;
      }
      let payload;
      if (path === '/me') payload = { usuario: { id_usuario: 91, id_sucursal: 1, nombre_usuario: 'QA Caja', roles: ['ADMIN'], permisos: permissions }, roles: ['ADMIN'], permisos: permissions };
      else if (path === '/perfil') payload = { perfil: {} };
      else if (path === '/seguridad/permisos') payload = { permisos: permissions };
      else if (path === '/ventas/caja/bootstrap') payload = { data: { id_sucursal: 1,
        sucursales_disponibles: [{ id_sucursal: 1, nombre_sucursal: 'Tegucigalpa' }],
        departamentos: [{ id_tipo_departamento: 5, nombre_departamento: 'Alitas' }],
        departamento_activo: { id_tipo_departamento: 5 }, recetas: recipes, sesion_caja: session }, meta: {} };
      else if (path === '/ventas/cajas/mi-asignacion-activa' || path === '/ventas/cajas/mi-sesion-activa') payload = { ...session, estado_operativo: 'SESION_ACTIVA_USUARIO', puede_operar: true };
      else if (path === '/ventas/cuentas-abiertas') {
        accountSearchTerms.push(url.searchParams.get('q') || '');
        payload = { items: accountClosed ? [] : [
        ...(accountOpened ? [{ ...account, id_cuenta_abierta: 43, referencia: 'Mesa nueva', monto_pendiente: '140.00', pedidos_count: 1, version: 1 }] : []), account
      ], total: accountClosed ? 0 : accountOpened ? 2 : 1, page_size: 20,
      summary: { cuentas_abiertas: accountClosed ? 0 : accountOpened ? 2 : 1,
        saldo_pendiente: accountClosed ? '0.00' : accountOpened ? '525.00' : '385.00' } };
      }
      else if (path === '/ventas/cuentas-abiertas/metodos-pago') payload = { items: [
        { id_metodo_pago: 1, codigo: 'EFECTIVO', nombre: 'Efectivo', afecta_efectivo: true },
        { id_metodo_pago: 2, codigo: 'TARJETA', nombre: 'Tarjeta', afecta_efectivo: false },
        { id_metodo_pago: 3, codigo: 'TRANSFERENCIA', nombre: 'Transferencia', afecta_efectivo: false }
      ] };
      else if (path === '/ventas/cuentas-abiertas/42') payload = { ...account,
        ...(accountClosed ? { estado: 'CERRADA', monto_pendiente: '0.00', version: 4 } : {}), pedidos: orders };
      else if (path === '/ventas/cuentas-abiertas/43') payload = { ...account, id_cuenta_abierta: 43, referencia: 'Mesa nueva', monto_pendiente: '140.00', pedidos_count: 1, version: 1,
        numero_pedido_inicial: 'PED-01004',
        pedidos: [{ id_pedido: 1004, numero_pedido: 'PED-01004', fecha_hora_pedido: '2026-12-06T12:04:00', estado_preparacion: 'EN_COCINA', monto_pendiente: '140.00', total: '140.00', items: [{ id_detalle_pedido: 2004, cantidad: 1, nombre_item: 'Nuevo consumo de alitas', total: '140.00' }] }] };
      else if (path === '/ventas/pedidos/1004/comanda') payload = { id_pedido: 1004, numero_pedido: 'PED-01004', id_sucursal: 1, nombre_sucursal: 'Tegucigalpa',
        total_productos: 1, items: [{ id_receta: 91, tipo_item: 'RECETA', cantidad: 1, nombre_item: 'Nuevo consumo de alitas' }] };
      else if (path === '/ventas/cuentas-abiertas/42/precuenta') payload = { ...account,
        leyenda: 'Precuenta no fiscal', subtotal: '350.00', descuentos: '0.00', impuestos: '35.00',
        items: orders.flatMap((order) => order.items) };
      else if (path === '/ventas/pedidos-menu') payload = [{ id_pedido: 1001, id_cuenta_abierta: 42,
        puede_cobrar: true, estado_pago_control: 'PENDIENTE_PAGO', monto_pendiente: '120.00',
        total: '120.00', nombre_estado_pedido: 'PENDIENTE', nombre_contacto: 'Cliente QA' }];
      else if (path === '/ventas') payload = [];
      else if (path === '/ventas/catalogos/recetas') payload = recipes;
      else if (path.startsWith('/ventas/')) payload = [];
      if (payload === undefined) {
        if (!LOCAL_E2E_HOSTS.has(url.hostname)) await route.abort('blockedbyclient');
        else await route.continue();
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/auth/login');
    await page.evaluate(() => localStorage.setItem('smartorder_auth_session_hint', '1'));
    await page.goto('/dashboard/ventas?tab=pedidos');
    const linkedOrder = page.locator('.ventas-pedidos-card').filter({ hasText: 'Cuenta abierta' });
    await expect(linkedOrder).toBeVisible();
    await expect(linkedOrder.getByRole('button', { name: 'Cobrar' })).toHaveCount(0);
    await linkedOrder.getByRole('button', { name: 'Ver cuenta' }).click();
    await expect(page.getByText('Mesa 4').first()).toBeVisible();
    await expect(page.locator('.dashboard-shell')).toHaveClass(/dashboard-shell--caja/);
    await expect.poll(() => page.locator('.main-content').evaluate((element) =>
      Math.round(element.getBoundingClientRect().left))).toBe(0);
    await expect(page.locator('.ventas-pedidos-topbar h1')).toHaveText('Pedidos');
    await expect(page.getByRole('button', { name: 'Abrir cuenta' })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Cuentas abiertas/ })).toContainText('1');
    const filterRows = await page.locator('.cuentas-abiertas__filters input, .cuentas-abiertas__filters select')
      .evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().top)));
    expect(Math.abs(filterRows[0] - filterRows[1])).toBeLessThanOrEqual(4);
    await page.screenshot({ path: testInfo.outputPath('cuentas-1366.png') });
    await expect(page.locator('.cuentas-abiertas__pagination')).toContainText('Por cobrar: L 385.00');
    await expect(page.locator('.cuentas-abiertas__card')).toContainText('PED-01001');
    await expect(page.locator('.cuentas-abiertas__card strong').first()).toHaveText('Mesa 4 · Cliente QA');
    await expect(page.locator('.cuentas-abiertas__card .cuentas-abiertas__state')).toHaveClass(/is-success/);
    const accountSearch = page.getByRole('searchbox', { name: 'Buscar código de pedido, referencia o cliente' });
    await accountSearch.fill('PED-01002');
    await expect.poll(() => accountSearchTerms).toContain('PED-01002');
    await expect(page.locator('.cuentas-abiertas__card')).toContainText('PED-01001');
    await accountSearch.clear();
    const detailPanel = page.getByRole('region', { name: 'Mesa 4' });
    await expect(detailPanel).toContainText('PED-01002');
    await expect(detailPanel.locator('.cuentas-abiertas__order')).toHaveCount(3);
    await expect(detailPanel.locator('.cuentas-abiertas__order').first()).toContainText('Pendiente de pago');
    await expect(detailPanel.getByText('Pago confirmado')).toHaveCount(0);
    await expect(detailPanel.getByText('Alitas BBQ con papas extra y nombre histórico largo')).toHaveCount(3);
    const desktopGeometry = await page.evaluate(() => {
      const left = document.querySelector('.cuentas-abiertas__master').getBoundingClientRect();
      const right = document.querySelector('.cuentas-abiertas__detail').getBoundingClientRect();
      const footer = document.querySelector('.cuentas-abiertas__detail footer').getBoundingClientRect();
      return { leftRight: left.right, detailLeft: right.left, footerBottom: footer.bottom, viewportHeight: innerHeight };
    });
    expect(desktopGeometry.detailLeft).toBeGreaterThanOrEqual(desktopGeometry.leftRight);
    expect(desktopGeometry.footerBottom).toBeLessThanOrEqual(desktopGeometry.viewportHeight);
    await detailPanel.getByRole('button', { name: 'Ver cuenta' }).click();
    await expect(detailPanel.getByText('Precuenta no fiscal')).toBeVisible();
    await detailPanel.getByRole('button', { name: 'Imprimir' }).click();
    expect(await page.evaluate(() => window.__precuentaPrinted)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('cuenta-detalle-1366.png') });
    await page.setViewportSize({ width: 1366, height: 620 });
    await expect.poll(() => page.locator('.cuentas-abiertas__detail footer').evaluate((element) =>
      Math.round(element.getBoundingClientRect().bottom))).toBeLessThanOrEqual(620);
    await page.screenshot({ path: testInfo.outputPath('cuenta-detalle-1366-620.png') });
    await page.setViewportSize({ width: 900, height: 768 });
    await page.reload();
    await page.getByRole('tab', { name: /Cuentas abiertas/ }).click();
    await page.locator('.cuentas-abiertas__card').filter({ hasText: 'Mesa 4' }).click();
    await expect(page.getByRole('region', { name: 'Mesa 4' })).toBeVisible();
    await page.getByRole('region', { name: 'Mesa 4' }).getByRole('button', { name: 'Ver cuenta' }).click();
    await expect(page.getByRole('button', { name: 'Imprimir' })).toBeVisible();
    const tabletGeometry = await page.evaluate(() => ({
      listRight: document.querySelector('.cuentas-abiertas__master').getBoundingClientRect().right,
      detailLeft: document.querySelector('.cuentas-abiertas__detail').getBoundingClientRect().left,
      detailRight: document.querySelector('.cuentas-abiertas__detail').getBoundingClientRect().right,
      footerBottom: document.querySelector('.cuentas-abiertas__detail footer').getBoundingClientRect().bottom,
      viewportHeight: innerHeight
    }));
    expect(tabletGeometry.detailLeft).toBeGreaterThanOrEqual(tabletGeometry.listRight);
    expect(tabletGeometry.detailRight).toBeLessThanOrEqual(900);
    expect(tabletGeometry.footerBottom).toBeLessThanOrEqual(tabletGeometry.viewportHeight);
    await page.screenshot({ path: testInfo.outputPath('cuenta-detalle-900.png') });
    await page.setViewportSize({ width: 425, height: 820 });
    const dialog = page.getByRole('dialog', { name: 'Mesa 4' });
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('cuenta-detalle-mobile.png') });
    await dialog.getByRole('button', { name: 'Agregar consumo' }).click();
    await expect(page.getByText(/PED-01001.*acumulado/)).toBeVisible();
    await page.getByRole('button', { name: 'Agregar Nuevo consumo de alitas' }).click();
    await page.getByRole('button', { name: 'Abrir carrito de venta' }).click();
    await expect(page.getByRole('dialog', { name: /Nuevo consumo/ }).getByRole('button', { name: 'Confirmar consumo' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: /Nuevo consumo/ }).getByText('Saldo resultante')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('cuenta-consumo-mobile.png') });
    await page.getByRole('dialog', { name: /Nuevo consumo/ }).getByRole('button', { name: 'Cerrar carrito' }).click();
    await page.getByRole('button', { name: 'Volver a Pedidos' }).click();
    await page.getByRole('dialog', { name: 'Mesa 4' }).getByRole('button', { name: 'Cerrar detalle' }).click();
    await page.getByRole('button', { name: 'Abrir cuenta' }).click();
    await page.getByRole('button', { name: 'Agregar Nuevo consumo de alitas' }).click();
    await page.getByRole('textbox', { name: 'Referencia' }).fill('Mesa nueva');
    await page.getByRole('button', { name: 'Abrir carrito de venta' }).click();
    await expect(page.getByRole('textbox', { name: 'Referencia' })).toHaveValue('Mesa nueva');
    expect(mutations).toEqual([]);
    allowAccountOpen = true;
    await page.getByRole('dialog', { name: /Nuevo consumo/ }).getByRole('button', { name: 'Confirmar consumo' }).click();
    const printPrompt = page.getByRole('dialog', { name: 'Enviar comanda a cocina' });
    await expect(printPrompt).toBeVisible();
    await expect(printPrompt).toContainText('PED-01004');
    await page.screenshot({ path: testInfo.outputPath('cuenta-comanda-prompt-mobile.png') });
    expect(mutations).toHaveLength(1);
    expect(mutations[0].body.items).toHaveLength(1);
    await printPrompt.getByRole('button', { name: 'Ahora no' }).click();
    await expect(page.getByRole('dialog', { name: 'Mesa nueva' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Mesa nueva' }).getByRole('button', { name: 'Cerrar detalle' }).click();
    await page.locator('.cuentas-abiertas__card').filter({ hasText: 'Mesa 4' }).click();
    const mobileAccount = page.getByRole('dialog', { name: 'Mesa 4' });
    await expect(mobileAccount).toBeVisible();
    await mobileAccount.getByRole('button', { name: 'Cobrar' }).click();
    await mobileAccount.getByRole('checkbox', { name: 'Dividir pago por importes' }).check();
    const splitRows = mobileAccount.locator('.cuentas-abiertas__split-payment');
    await expect(splitRows).toHaveCount(2);
    await splitRows.nth(0).getByRole('spinbutton', { name: 'Monto' }).fill('200');
    await splitRows.nth(0).getByRole('combobox', { name: 'Método' }).selectOption('1');
    await splitRows.nth(0).getByRole('spinbutton', { name: 'Recibido' }).fill('210');
    await splitRows.nth(1).getByRole('spinbutton', { name: 'Monto' }).fill('185');
    await splitRows.nth(1).getByRole('combobox', { name: 'Método' }).selectOption('2');
    await splitRows.nth(1).getByRole('textbox', { name: 'Referencia' }).fill('POS-QA-185');
    await expect(mobileAccount.getByRole('button', { name: /Confirmar cobro/ })).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('cuenta-dividida-cobro-mobile.png') });
    allowAccountCharge = true;
    await mobileAccount.getByRole('button', { name: /Confirmar cobro/ }).click();
    await expect(mobileAccount.getByRole('button', { name: 'Recuperar resultado' })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('cuenta-cobro-recuperacion-mobile.png') });
    expect(printJobs).toHaveLength(0);
    await mobileAccount.getByRole('button', { name: 'Recuperar resultado' }).click();
    await expect.poll(() => printJobs.length).toBe(1);
    await page.screenshot({ path: testInfo.outputPath('cuenta-cobro-recuperado-mobile.png') });
    expect(printJobs[0]).toMatchObject({ key: 'factura:9001:inicial', body: { tipo_documento: 'factura', es_reimpresion: false } });
    expect(recoveries).toHaveLength(1);
    expect(mutations.filter((entry) => entry.path.endsWith('/cobrar'))).toHaveLength(1);
    expect(mutations.find((entry) => entry.path.endsWith('/cobrar')).body.pagos_divididos).toEqual([
      { etiqueta: 'Persona 1', monto: '200.00', id_metodo_pago: 1, monto_recibido: '210.00' },
      { etiqueta: 'Persona 2', monto: '185.00', id_metodo_pago: 2, referencia_pago: 'POS-QA-185' }
    ]);
  });
});
