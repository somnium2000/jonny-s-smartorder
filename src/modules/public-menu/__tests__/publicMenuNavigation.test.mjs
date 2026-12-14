import assert from 'node:assert/strict';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { chromium, expect, webkit } from '@playwright/test';
import { createServer } from 'vite';

const widths = [320, 360, 390, 430, 600, 630, 768, 1024, 1280, 1440, 1920];
const branchNames = ["Jonny's # 1", "Jonny's # 2"];
const branches = branchNames.map((nombre_sucursal, index) => ({
  id_sucursal: index === 0 ? 1 : 6,
  nombre_sucursal,
  isOpen: true
}));
const names = [
  'Hamburguesas', 'Tacos mexicanos', 'Alitas y Tenders', 'Tacos de Birria', 'Hot Dogs',
  'Jugos Naturales', 'Refrescos - Agua', 'Cervezas', 'Helados', 'Salsas', 'Extras especiales'
];
const items = names.map((name, index) => ({
  id_detalle_menu: index + 11,
  tipo_item: 'PRODUCTO',
  id_item_base: index + 100,
  nombre: 'Producto ' + name,
  categoria: { nombre: name },
  precio: { final: 20 },
  disponibilidad: { available: true },
  extras_opciones: [],
  salsas_permitidas: []
}));
const paginatedItems = [
  ...Array.from({ length: 20 }, (_, index) => ({
    ...items[0],
    id_detalle_menu: 200 + index,
    id_item_base: 200 + index,
    nombre: 'Hamburguesa ' + (index + 1)
  })),
  { ...items[1], nombre: 'Hamburguesa fuera de categoría' }
];
const customizableItem = {
  ...items[2],
  nombre: 'Tenders unidad',
  descripcion: 'Tenders de pollo con papas sazonadas.',
  precio: { final: 18 },
  extras_opciones: [{ id_extra: 'ranch', codigo: 'RANCH', nombre: 'Extra Ranch', precio_adicional: 10 }],
  salsas_permitidas: [
    { id_salsa: 11, nombre: 'Búfalo', orden: 1, disponible: true },
    { id_salsa: 12, nombre: 'Chipotle con BBQ', orden: 2, disponible: true },
    { id_salsa: 13, nombre: 'Cajún', orden: 3, disponible: false }
  ],
  salsas_requiere_seleccion: true,
  salsas_componentes: [{
    id_receta: 101,
    unidades_base: 6,
    multiplicador: 1,
    reglas: [
      { min_unidades: 1, max_unidades: 6, salsas_requeridas: 1 },
      { min_unidades: 7, max_unidades: null, salsas_requeridas: 2 }
    ]
  }]
};
const longCartItems = [
  customizableItem,
  ...Array.from({ length: 11 }, (_, index) => ({
    ...items[2],
    id_detalle_menu: 400 + index,
    id_item_base: 400 + index,
    nombre: 'Producto de prueba ' + (index + 1)
  }))
];
const cartCustomer = {
  id_usuario: 301,
  id_cliente: 302,
  tipo_usuario: 'CLIENTE',
  sid: 'sesion-sintetica-carrito',
  nombre_completo: 'Cliente Sintético',
  telefono_cliente: '12345678',
  correo_cliente: 'cliente@prueba.invalid'
};
const heroTitles = [
  'alitas-de-pollo-bbq',
  'alitas-de-pollo-bbq-1024x683',
  'alitas-de-pollo-fritas-con-salsa',
  'alitas-chipotle'
];

const layout = (width, orientation) => ({
  width,
  height: orientation === 'vertical'
    ? Math.max(620, Math.round(width * 1.4))
    : Math.max(200, Math.round(width * 0.625))
});

const inside = async (element, viewport) => {
  const rect = await element.boundingBox();
  assert.ok(rect);
  assert.ok(rect.x >= -1 && rect.x + rect.width <= viewport.width + 1, JSON.stringify(rect));
  assert.ok(rect.y >= -1 && rect.y + rect.height <= viewport.height + 1, JSON.stringify(rect));
  return rect;
};

const measure = (element) => element.evaluate((node) => {
  const box = node.getBoundingClientRect();
  return {
    x: box.x, y: box.y, width: box.width, height: box.height,
    scrollWidth: node.scrollWidth, clientWidth: node.clientWidth
  };
});

const measureCategoryGrid = (categories) => categories.evaluate((grid) => {
  const bounds = grid.getBoundingClientRect();
  const cards = Array.from(grid.querySelectorAll('button'), (card) => {
    const box = card.getBoundingClientRect();
    const label = card.querySelector('span').getBoundingClientRect();
    const chevron = card.querySelector('.bi-chevron-right').getBoundingClientRect();
    const cardStyle = getComputedStyle(card);
    return {
      column: Math.round(box.left),
      fits: box.left >= bounds.left && box.right <= bounds.right + 1 &&
        label.right <= chevron.left + 1 && chevron.right <= box.right + 1 &&
        label.top >= box.top && label.bottom <= box.bottom,
      border: cardStyle.borderInlineStartWidth,
      surface: cardStyle.backgroundColor
    };
  });
  return {
    cards,
    columns: new Set(cards.map((card) => card.column)).size,
    horizontalOverflow: grid.scrollWidth > grid.clientWidth ||
      document.documentElement.scrollWidth > window.innerWidth
  };
});

test('Navegación pública y carrusel', { timeout: 240_000 }, async (t) => {
  const previous = process.env.VITE_API_URL;
  process.env.VITE_API_URL = '';
  t.after(() => {
    if (previous === undefined) delete process.env.VITE_API_URL;
    else process.env.VITE_API_URL = previous;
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
  const evidence = process.env.LND_NAV_EVIDENCE;
  const assetDir = process.env.LND_NAV_ORIGINALS;
  if (evidence) await mkdir(evidence, { recursive: true });

  const slides = assetDir
    ? JSON.parse((await readFile(path.join(assetDir, 'slides.json'), 'utf8')).replace(/^\uFEFF/, ''))
    : heroTitles.map((title, index) => ({ title, file: 'slide-' + index, id: index + 1 }));
  assert.deepEqual(slides.map((slide) => slide.title), heroTitles);
  const logo = await readFile(new URL('../../../assets/images/logo-sin-fondo.png', import.meta.url));

  const open = async (browser, theme, catalogItems = items, customer = null) => {
    const context = await browser.newContext({
      viewport: layout(390, 'vertical'), reducedMotion: 'reduce', serviceWorkers: 'block'
    });
    const writes = [];
    const browserErrors = [];
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.addInitScript((mode) => localStorage.setItem('pm_menu_theme_v2', mode), theme);
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET') {
        writes.push(url.pathname);
        return route.abort();
      }
      if (url.origin !== origin) {
        const font = ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname);
        return evidence && font ? route.continue() : route.abort();
      }
      if (customer && url.pathname === '/__cart-test-session') {
        return route.fulfill({ contentType: 'text/html', body: '<title>Sesión de prueba</title>' });
      }
      if (customer && url.pathname === '/me') {
        return route.fulfill({ json: { usuario: customer, csrfToken: 'csrf-sintetico-carrito' } });
      }
      if (url.pathname === '/api/public-menu/sucursales') {
        return route.fulfill({ json: { ok: true, data: branches } });
      }
      if (url.pathname === '/api/public-menu/carrusel-config') {
        return route.fulfill({ json: { ok: true, data: {
          customByBranch: { 0: slides.map((slide) => ({
            id: slide.id, title: slide.title, imageUrl: origin + '/lnd-audit-carousel/' + slide.file
          })) }
        } } });
      }
      if (url.pathname.startsWith('/lnd-audit-carousel/')) {
        const slide = slides.find((candidate) => url.pathname.endsWith('/' + candidate.file));
        if (!slide) return route.abort();
        if (assetDir) return route.fulfill({ path: path.join(assetDir, slide.file), contentType: 'image/webp' });
        return route.fulfill({ body: logo, contentType: 'image/png' });
      }
      if (url.pathname === '/api/public-menu/catalogo') {
        return route.fulfill({ json: { ok: true, data: {
          menu: { id_menu: 101, id_menu_vigente: 1, id_sucursal: Number(url.searchParams.get('id_sucursal')) },
          tipo_pedido: url.searchParams.get('tipo_pedido'),
          stats: { total: catalogItems.length, disponibles: catalogItems.length, agotados: 0 },
          items: catalogItems
        } } });
      }
      if (/^\/(?:api|me|status|perfil)\b/.test(url.pathname)) {
        return route.fulfill({ status: 404, json: {} });
      }
      return route.continue();
    });

    const page = await context.newPage();
    page.on('pageerror', (error) => browserErrors.push(error.message));
    if (customer) {
      await page.goto(origin + '/__cart-test-session');
      await page.evaluate(async () => {
        const { bootstrapClientStorage } = await import('/src/utils/appBoot.js');
        bootstrapClientStorage();
        localStorage.setItem('smartorder_auth_session_hint', '1');
      });
    }
    await page.goto(origin + '/menu-publico/menu');
    const entry = page.getByRole('dialog', { name: 'Seleccione la sucursal y modalidad' });
    await entry.getByRole('button', { name: /Jonny's # 1/ }).click();
    await entry.getByRole('button', { name: /Comer en restaurante/ }).click();
    await entry.getByRole('button', { name: 'Continuar', exact: true }).click();

    const header = page.locator('.pm-landing-nav');
    const categories = header.getByRole('navigation', { name: 'Categorias del menu' });
    const menu = header.getByRole('button', { name: 'Menú', exact: true });
    const branch = header.getByRole('button', { name: /^Sucursal:/ });
    const order = header.getByRole('button', { name: /^Tipo de pedido:/ });
    const hero = page.getByRole('region', { name: 'Destacados del menu' });
    await expect(hero.getByRole('tab')).toHaveCount(4);
    return { context, page, header, categories, menu, branch, order, hero, writes, browserErrors };
  };

  for (const [browserName, engine, options] of [
    ['Chromium', chromium, { channel: 'chrome' }],
    ['WebKit', webkit, {}]
  ]) {
    const browser = await engine.launch(options);
    try {
      for (const theme of ['light', 'dark']) {
        await t.test(browserName + ' ' + theme + ': checkout por modalidad', async () => {
          const customer = { ...cartCustomer, telefono_cliente: '', correo_cliente: '' };
          const { context, page, categories, menu, header, writes, browserErrors } = await open(browser, theme, [items[0]], customer);
          try {
            await page.setViewportSize({ width: 1440, height: 900 });
            await menu.click();
            await categories.getByRole('button', { name: 'Hamburguesas', exact: true }).click();
            await page.locator('.pm-menu-product-card').getByRole('button', { name: 'Ordenar' }).click();
            await header.getByRole('button', { name: 'Carrito', exact: true }).click();
            const cart = page.getByRole('dialog', { name: 'Tu pedido' });
            await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
            const checkout = page.getByRole('dialog', { name: 'Completa tu pedido' });
            const title = checkout.getByRole('heading', { name: 'Completa tu pedido' });
            const body = checkout.getByRole('region', { name: 'Datos y total del pedido' });
            const close = checkout.getByRole('button', { name: 'Cerrar checkout' });
            const back = checkout.getByRole('button', { name: 'Volver al carrito' });
            const next = checkout.getByRole('button', { name: 'Revisar y continuar' });
            const address = checkout.getByRole('textbox', { name: 'Dirección de entrega' });
            const reference = checkout.getByRole('textbox', { name: 'Referencia de entrega' });
            const proof = checkout.getByRole('textbox', { name: /comprobante de transferencia/ });
            const phone = checkout.getByRole('textbox', { name: 'Teléfono de contacto' });
            const email = checkout.getByRole('textbox', { name: 'Correo electrónico' });
            await expect(title).toBeFocused();
            await expect(checkout).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 253, 249)' : 'rgb(32, 22, 15)');
            await expect(next).toHaveCSS('color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(38, 20, 6)');
            await page.keyboard.press('Shift+Tab');
            await expect(next).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(close).toBeFocused();
            const escaped = await page.locator('.pm-landing-nav button[aria-label="Carrito"]').evaluate((button) => {
              button.focus();
              return button.ownerDocument.activeElement === button;
            });
            assert.equal(escaped, false);

            await expect(checkout.getByRole('button', { name: 'Local', pressed: true })).toBeVisible();
            await expect(address).toHaveCount(0);
            await expect(proof).toHaveCount(0);
            await next.click();
            await expect(phone).toHaveAttribute('aria-invalid', 'true');
            await expect(phone).toBeFocused();
            await phone.fill('89161389');
            await email.fill('checkout@prueba.invalid');
            await expect(phone).toHaveAttribute('aria-invalid', 'false');
            if (evidence) {
              await page.evaluate(() => document.fonts.ready);
              await page.screenshot({ path: path.join(evidence, [browserName, theme, 1440, 'local', 'checkout'].join('-') + '.png') });
            }
            await checkout.getByRole('button', { name: 'Retiro', exact: true }).click();
            await expect(checkout.getByRole('button', { name: 'Retiro', pressed: true })).toBeVisible();
            await expect(body.getByText('Método de pago · En caja')).toBeVisible();
            await expect(address).toHaveCount(0);
            await expect(proof).toHaveCount(0);
            await expect(phone).toHaveValue('8916-1389');
            if (evidence) {
              await page.screenshot({ path: path.join(evidence, [browserName, theme, 1440, 'retiro', 'checkout'].join('-') + '.png') });
            }
            await checkout.getByRole('button', { name: 'Delivery', exact: true }).click();
            await expect(checkout.getByRole('button', { name: 'Delivery', pressed: true })).toBeVisible();
            await expect(next).toBeEnabled();
            await next.click();
            await expect(address).toBeFocused();
            await expect(address).toHaveAttribute('aria-invalid', 'true');
            await expect(reference).toHaveAttribute('aria-invalid', 'true');
            await expect(proof).toHaveAttribute('aria-invalid', 'true');
            assert.deepEqual(writes, []);
            await address.fill('Colonia de prueba, casa 12');
            await reference.fill('Frente al parque');
            await proof.fill('Transferencia de prueba 4582');
            await expect(body.locator('.pm-checkout__total strong')).toContainText('20.00');

            for (const orientation of ['vertical', 'horizontal']) {
              for (const width of widths) {
                const viewport = layout(width, orientation);
                await page.setViewportSize(viewport);
                await body.evaluate((element) => { element.scrollTop = 0; });
                const dialogBox = await inside(checkout, viewport);
                await inside(close, viewport);
                await inside(back, viewport);
                const footer = await inside(next, viewport);
                assert.ok(footer.y + footer.height <= dialogBox.y + dialogBox.height);
                const scroll = await body.evaluate((element) => {
                  const pageScroll = window.scrollY;
                  element.scrollTop = element.scrollHeight;
                  return {
                    hasOverflow: element.scrollHeight > element.clientHeight,
                    scroll: element.scrollTop,
                    wide: element.scrollWidth > element.clientWidth,
                    samePage: window.scrollY === pageScroll
                  };
                });
                assert.equal(scroll.wide, false, JSON.stringify(viewport));
                assert.equal(scroll.samePage, true);
                if (scroll.hasOverflow) assert.ok(scroll.scroll > 0, JSON.stringify(viewport));
                assert.deepEqual(await next.boundingBox(), footer);
                if (evidence && [320, 390, 768, 1440].includes(width)) {
                  if (orientation === 'vertical') await body.evaluate((element) => { element.scrollTop = 0; });
                  await page.evaluate(() => document.fonts.ready);
                  await page.screenshot({
                    path: path.join(evidence, [browserName, theme, width, orientation, 'checkout'].join('-') + '.png')
                  });
                }
              }
            }

            await back.click();
            await expect(checkout).toHaveCount(0);
            await expect(cart.getByRole('heading', { name: 'Tu pedido' })).toBeFocused();
            await expect(cart.getByText('Producto Hamburguesas', { exact: true })).toBeVisible();
            await cart.getByRole('button', { name: 'Confirmar pedido' }).click();
            await expect(checkout).toBeVisible();
            await page.keyboard.press('Escape');
            await expect(checkout).toHaveCount(0);
            await expect(cart).toBeVisible();
            assert.deepEqual(writes, []);
            assert.deepEqual(browserErrors, []);
          } finally {
            await context.close();
          }
        });

        await t.test(browserName + ' ' + theme + ': carrito largo y acceso', async () => {
          const { context, page, categories, menu, header, writes, browserErrors } = await open(browser, theme, longCartItems);
          try {
            await page.setViewportSize({ width: 1440, height: 900 });
            await menu.click();
            await categories.getByRole('button', { name: 'Alitas y Tenders', exact: true }).click();
            const catalog = page.locator('.pm-menu-layout');
            const findProduct = (name) => catalog.getByRole('article').filter({
              has: page.getByRole('heading', { name, exact: true })
            });
            const addProduct = (name) => findProduct(name).getByRole('button', { name: 'Ordenar' }).click();
            await addProduct('Tenders unidad');
            const customization = page.getByRole('dialog', { name: 'Tenders unidad' });
            await customization.getByRole('button', { name: /Extra Ranch/ }).click();
            await customization.getByRole('button', { name: 'Aumentar cantidad' }).click();
            await customization.getByRole('button', { name: 'Agregar salsa Búfalo' }).click();
            await customization.getByRole('button', { name: 'Agregar salsa Chipotle con BBQ' }).click();
            await customization.getByRole('textbox', { name: 'Nota para cocina' }).fill('Sin cebolla');
            await customization.getByRole('button', { name: 'Agregar al carrito' }).click();
            for (let index = 1; index <= 8; index += 1) await addProduct('Producto de prueba ' + index);
            await catalog.getByRole('button', { name: 'Página siguiente' }).click();
            for (let index = 9; index <= 11; index += 1) await addProduct('Producto de prueba ' + index);

            const cartButton = header.getByRole('button', { name: 'Carrito', exact: true });
            await cartButton.click();
            const cart = page.getByRole('dialog', { name: 'Tu pedido' });
            const title = cart.getByRole('heading', { name: 'Tu pedido' });
            const close = cart.getByRole('button', { name: 'Cerrar carrito' });
            const body = cart.getByRole('region', { name: 'Productos de tu pedido' });
            const footer = cart.locator('.pm-cart-sheet__footer');
            const total = footer.locator('strong');
            const signIn = footer.getByRole('button', { name: 'Iniciar sesión para continuar' });
            const lines = body.getByRole('listitem');
            await expect(title).toBeFocused();
            await expect(signIn).toBeEnabled();
            await expect(cart).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 253, 249)' : 'rgb(32, 22, 15)');
            await expect(signIn).toHaveCSS('color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(38, 20, 6)');
            await page.keyboard.press('Shift+Tab');
            await expect(signIn).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(close).toBeFocused();
            const focusEscaped = await page.locator('.pm-landing-nav button[aria-label="Carrito"]').evaluate((button) => {
              button.focus();
              return button.ownerDocument.activeElement === button;
            });
            assert.equal(focusEscaped, false);
            await expect(lines).toHaveCount(12);
            await expect(lines.first().getByText('Extras: Extra Ranch')).toBeVisible();
            await expect(lines.first().getByText(/Salsas:.*Búfalo.*Chipotle con BBQ/)).toBeVisible();
            await expect(lines.first().getByText('Nota: Sin cebolla')).toBeVisible();
            await expect(lines.first().getByText(/56\.00/)).toBeVisible();
            await expect(total).toContainText('276.00');
            await lines.nth(1).getByRole('button', { name: '+', exact: true }).click();
            await expect(total).toContainText('296.00');
            await lines.nth(1).getByRole('button', { name: '-', exact: true }).click();
            await expect(total).toContainText('276.00');
            await lines.last().getByRole('button', { name: 'Quitar', exact: true }).click();
            await expect(lines).toHaveCount(11);
            await expect(total).toContainText('256.00');

            for (const orientation of ['vertical', 'horizontal']) {
              for (const width of widths) {
                const viewport = layout(width, orientation);
                await page.setViewportSize(viewport);
                await body.evaluate((element) => { element.scrollTop = 0; });
                const bounds = await inside(cart, viewport);
                const cta = await inside(signIn, viewport);
                await inside(close, viewport);
                await inside(total, viewport);
                assert.ok(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) <= 1);
                assert.ok(await signIn.evaluate((button) => {
                  const { x, y, width, height } = button.getBoundingClientRect();
                  return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
                }));
                const scroll = await body.evaluate((element) => {
                  const pageScroll = window.scrollY;
                  element.scrollTop = element.scrollHeight;
                  return {
                    overflowing: element.scrollHeight > element.clientHeight,
                    top: element.scrollTop,
                    horizontal: element.scrollWidth > element.clientWidth,
                    pageScrollUnchanged: pageScroll === window.scrollY
                  };
                });
                assert.equal(scroll.horizontal, false, JSON.stringify(viewport));
                assert.equal(scroll.pageScrollUnchanged, true);
                if (scroll.overflowing) assert.ok(scroll.top > 0, JSON.stringify(viewport));
                assert.deepEqual(await signIn.boundingBox(), cta);
                if (evidence && [320, 390, 768, 1440].includes(width)) {
                  if (orientation === 'vertical') await body.evaluate((element) => { element.scrollTop = 0; });
                  await page.evaluate(() => document.fonts.ready);
                  await page.screenshot({
                    path: path.join(evidence, [browserName, theme, width, orientation, 'carrito'].join('-') + '.png')
                  });
                }
              }
            }

            await page.setViewportSize(layout(390, 'vertical'));
            await page.keyboard.press('Escape');
            await expect(cart).toHaveCount(0);
            await expect(cartButton).toBeFocused();
            await cartButton.click();
            await page.mouse.click(2, 2);
            await expect(cart).toHaveCount(0);
            await expect(cartButton).toBeFocused();
            await page.reload();
            await cartButton.click();
            await expect(lines).toHaveCount(11);
            await expect(total).toContainText('256.00');
            const acknowledge = body.getByRole('button', { name: 'Continuar sin las notas omitidas' });
            await expect(acknowledge).toBeVisible();
            await expect(cart.getByRole('button', { name: 'Revisa las notas de cocina' })).toBeDisabled();
            await acknowledge.click();
            await signIn.click();
            await expect(cart).toHaveCount(0);
            await expect(page.getByRole('dialog', { name: 'Envíalo en pocos segundos...' })).toBeVisible();
            assert.deepEqual(writes, []);
            assert.deepEqual(browserErrors, []);
          } finally {
            await context.close();
          }

          const client = await open(browser, theme, [items[0]], cartCustomer);
          try {
            await client.menu.click();
            await client.categories.getByRole('button', { name: 'Hamburguesas', exact: true }).click();
            await client.page.locator('.pm-menu-product-card').getByRole('button', { name: 'Ordenar' }).click();
            await client.header.getByRole('button', { name: 'Carrito', exact: true }).click();
            const cart = client.page.getByRole('dialog', { name: 'Tu pedido' });
            await expect(cart.getByRole('button', { name: 'Confirmar pedido' })).toBeEnabled();
            await expect(cart.getByRole('button', { name: 'Iniciar sesión para continuar' })).toHaveCount(0);
            await expect(client.page.locator('.pm-category-content')).toHaveCSS('isolation', 'isolate');
            if (evidence) {
              await expect(client.page.locator('.pm-category-switch-loader')).toHaveCount(0);
              await client.page.evaluate(() => document.fonts.ready);
              await client.page.screenshot({
                path: path.join(evidence, [browserName, theme, 390, 'vertical', 'carrito-cliente'].join('-') + '.png')
              });
            }
            assert.deepEqual(client.writes, []);
            assert.deepEqual(client.browserErrors, []);
          } finally {
            await client.context.close();
          }
        });

        await t.test(browserName + ' ' + theme + ': personalización de producto', async () => {
          const product = { ...customizableItem, imagen_url: origin + '/lnd-audit-carousel/' + slides[0].file };
          const { context, page, categories, menu, header, writes, browserErrors } = await open(browser, theme, [product]);
          try {
            await menu.click();
            await categories.getByRole('button', { name: 'Alitas y Tenders', exact: true }).click();
            const trigger = page.locator('.pm-menu-product-card').getByRole('button', { name: 'Ordenar' });
            await trigger.click();
            const dialog = page.getByRole('dialog', { name: 'Tenders unidad' });
            const title = dialog.getByRole('heading', { name: 'Tenders unidad' });
            const close = dialog.getByRole('button', { name: 'Cerrar detalle' });
            const body = dialog.getByRole('region', { name: 'Opciones de personalización' });
            const footer = dialog.locator('.pm-detail-sheet__footer');
            const add = footer.getByRole('button', { name: 'Agregar al carrito' });
            const total = footer.locator('strong');
            const photo = dialog.getByRole('img', { name: 'Tenders unidad' });
            await expect(title).toBeFocused();
            await expect(dialog).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 253, 249)' : 'rgb(32, 22, 15)');
            await expect(add).toHaveCSS('color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(38, 20, 6)');
            await expect(photo).toBeVisible();
            await expect.poll(() => photo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
            await expect(body.getByText(product.descripcion, { exact: true })).toBeVisible();
            await expect(body.locator('.pm-detail-sheet__price-value')).toContainText('18.00');
            await page.keyboard.press('Shift+Tab');
            await expect(add).toBeFocused();
            await page.keyboard.press('Tab');
            await expect(close).toBeFocused();
            const focusEscaped = await header.getByRole('button', { name: 'Inicio', exact: true }).evaluate((button) => {
              button.focus();
              return button.ownerDocument.activeElement === button;
            });
            assert.equal(focusEscaped, false);
            await expect(close).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
            await expect(trigger).toBeFocused();

            await trigger.click();
            await expect(dialog).toBeVisible();
            await page.mouse.click(2, 2);
            await expect(dialog).toHaveCount(0);
            await expect(trigger).toBeFocused();

            await trigger.click();
            const extra = dialog.getByRole('button', { name: /Extra Ranch/ });
            await extra.click();
            await expect(extra).toHaveAttribute('aria-pressed', 'true');
            await dialog.getByRole('button', { name: 'Aumentar cantidad' }).click();
            await expect(total).toContainText('56.00');
            await add.click();
            await expect(body.getByRole('alert')).toContainText('exactamente 2');
            await expect(dialog.getByRole('button', { name: 'Agregar salsa Cajún' })).toBeDisabled();
            await dialog.getByRole('button', { name: 'Agregar salsa Búfalo' }).click();
            await dialog.getByRole('button', { name: 'Agregar salsa Chipotle con BBQ' }).click();
            await expect(dialog.getByRole('button', { name: 'Agregar salsa Búfalo' })).toBeDisabled();
            const note = dialog.getByRole('textbox', { name: 'Nota para cocina' });
            await note.fill('Sin cebolla');

            for (const orientation of ['vertical', 'horizontal']) {
              for (const width of widths) {
                const viewport = layout(width, orientation);
                await page.setViewportSize(viewport);
                await body.evaluate((element) => { element.scrollTop = 0; });
                const bounds = await inside(dialog, viewport);
                assert.ok(Math.abs(bounds.x + bounds.width / 2 - viewport.width / 2) <= 1);
                if (width >= 768 || viewport.height <= 450) {
                  assert.ok(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) <= 1);
                } else {
                  assert.ok(Math.abs(viewport.height - bounds.y - bounds.height - 8) <= 1);
                }
                const cta = await inside(add, viewport);
                await inside(close, viewport);
                await inside(total, viewport);
                assert.ok(cta.x >= bounds.x && cta.x + cta.width <= bounds.x + bounds.width + 1);
                assert.ok(await add.evaluate((button) => {
                  const { x, y, width, height } = button.getBoundingClientRect();
                  return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
                }));
                const scroll = await body.evaluate((element) => {
                  const pageScroll = window.scrollY;
                  element.scrollTop = element.scrollHeight;
                  return {
                    overflowing: element.scrollHeight > element.clientHeight,
                    top: element.scrollTop,
                    horizontal: element.scrollWidth > element.clientWidth,
                    pageScrollUnchanged: pageScroll === window.scrollY
                  };
                });
                assert.equal(scroll.horizontal, false, JSON.stringify(viewport));
                assert.equal(scroll.pageScrollUnchanged, true);
                if (scroll.overflowing) assert.ok(scroll.top > 0, JSON.stringify(viewport));
                assert.deepEqual(await add.boundingBox(), cta);
                if (evidence && [320, 390, 768, 1440].includes(width)) {
                  if (orientation === 'vertical') await body.evaluate((element) => { element.scrollTop = 0; });
                  await page.evaluate(() => document.fonts.ready);
                  await page.screenshot({
                    path: path.join(evidence, [browserName, theme, width, orientation, 'personalizacion'].join('-') + '.png')
                  });
                }
              }
            }

            await page.setViewportSize(layout(390, 'vertical'));
            await expect(note).toHaveValue('Sin cebolla');
            await add.click();
            await expect(dialog).toHaveCount(0);
            await expect(trigger).toBeFocused();
            const openCart = async () => {
              await header.getByRole('button', { name: /^Carrito/ }).click();
              return page.getByRole('dialog', { name: 'Tu pedido' });
            };
            const cart = await openCart();
            await expect(cart.getByText('Nota: Sin cebolla', { exact: true })).toBeVisible();
            await expect(cart.getByText(/Extras: Extra Ranch/)).toBeVisible();
            await expect(cart.getByText(/Salsas:.*Búfalo.*Chipotle con BBQ/)).toBeVisible();
            await expect(cart.getByText(/56\.00/).first()).toBeVisible();
            await page.reload();
            const restored = await openCart();
            await expect(restored.getByText(/Extras: Extra Ranch/)).toBeVisible();
            await expect(restored.getByText(/Salsas:.*Búfalo.*Chipotle con BBQ/)).toBeVisible();
            await expect(restored.getByText(/56\.00/).first()).toBeVisible();
            await expect(restored.getByText('Nota: Sin cebolla', { exact: true })).toHaveCount(0);
            assert.deepEqual(writes, []);
            assert.deepEqual(browserErrors, []);
          } finally {
            await context.close();
          }
        });

        await t.test(browserName + ' ' + theme + ': catálogo y pedido', async () => {
          const { context, page, categories, menu, writes, browserErrors } = await open(browser, theme, paginatedItems);
          try {
            await page.setViewportSize({ width: 1440, height: 900 });
            await menu.click();
            await categories.getByRole('button', { name: 'Hamburguesas', exact: true }).click();
            const layout = page.locator('.pm-menu-layout');
            const catalog = layout.getByRole('main');
            const results = catalog.locator('.pm-menu-layout__results');
            const products = results.getByRole('article');
            const search = catalog.getByRole('searchbox');
            const pagination = catalog.getByRole('navigation', { name: 'Paginación de productos' });
            const order = layout.locator('.pm-order-summary-panel');
            const orderBody = order.locator('.pm-order-summary-panel__body');
            const lines = order.getByRole('listitem');
            const total = order.locator('.pm-order-summary-panel__total strong');
            const confirm = order.getByRole('button', { name: 'Continuar' });
            const take = async (label) => {
              if (!evidence) return;
              const size = page.viewportSize();
              await page.evaluate(() => document.fonts.ready);
              await page.screenshot({
                path: path.join(evidence, [browserName, theme, size.width, label].join('-') + '.png')
              });
            };
            const centered = async () => {
              const workspace = await layout.boundingBox();
              const box = await order.boundingBox();
              assert.ok(Math.abs((box.y + box.height / 2) - (workspace.y + workspace.height / 2)) <= 2);
              assert.ok(box.y >= workspace.y - 1 && box.y + box.height <= workspace.y + workspace.height + 1);
              await inside(confirm, page.viewportSize());
              await inside(total, page.viewportSize());
              return box;
            };

            await expect(products.first()).toBeVisible();
            await expect(pagination).toHaveCount(1);
            assert.ok((await pagination.boundingBox()).y > (await products.last().boundingBox()).y);
            await expect(confirm).toBeDisabled();
            const empty = await centered();
            await take('pedido-vacio');

            await pagination.scrollIntoViewIfNeeded();
            await take('paginacion-inferior');
            await pagination.getByRole('button', { name: 'Página siguiente' }).click();
            await expect(pagination.getByRole('status')).toHaveText('10–18 de 20 productos');
            await expect(products.first().getByRole('heading')).toHaveText('Hamburguesa 10');
            await search.fill('fuera de categoría');
            await expect(products).toHaveCount(0);
            await expect(catalog.getByText('No encontramos productos', { exact: true })).toBeVisible();
            await search.fill('Hamburguesa 20');
            await expect(products).toHaveCount(1);
            await expect(products.first().getByRole('heading')).toHaveText('Hamburguesa 20');
            await expect(pagination).toHaveCount(0);
            await catalog.getByRole('button', { name: 'Limpiar búsqueda' }).click();
            await expect(search).toBeFocused();
            await expect(pagination.getByRole('status')).toHaveText('1–9 de 20 productos');
            await expect(products.first().getByRole('heading')).toHaveText('Hamburguesa 1');

            const add = (index) => products.nth(index).getByRole('button', { name: 'Ordenar' }).click();
            await add(0);
            await expect(lines).toHaveCount(1);
            await products.first().getByRole('button', { name: 'Agregar unidad' }).click();
            await expect(total).toContainText('40.00');
            await lines.first().getByRole('button', { name: 'Quitar unidad' }).click();
            await expect(total).toContainText('20.00');
            await add(1);
            await expect(lines).toHaveCount(2);
            const small = await centered();
            assert.ok(small.y < empty.y && small.y + small.height > empty.y + empty.height);
            await take('pedido-pequeno');

            for (let index = 2; index < 9; index += 1) await add(index);
            await expect(lines).toHaveCount(9);
            await expect(total).toContainText('180.00');
            await centered();
            await take('pedido-largo');
            await page.setViewportSize({ width: 1024, height: 600 });
            await expect(products).toHaveCount(8);
            const footerBefore = await confirm.boundingBox();
            const pageScroll = await page.evaluate(() => window.scrollY);
            await results.evaluate((element) => { element.scrollTop = element.scrollHeight; });
            const catalogBefore = await results.evaluate((element) => element.scrollTop);
            assert.ok(catalogBefore > 0);
            assert.deepEqual(await confirm.boundingBox(), footerBefore);
            await orderBody.evaluate((element) => { element.scrollTop = element.scrollHeight; });
            assert.ok(await orderBody.evaluate((element) => element.scrollTop > 0));
            assert.equal(await results.evaluate((element) => element.scrollTop), catalogBefore);
            assert.deepEqual(await confirm.boundingBox(), footerBefore);
            await results.evaluate((element) => { element.scrollTop = 0; });
            assert.deepEqual(await confirm.boundingBox(), footerBefore);
            assert.equal(await page.evaluate(() => window.scrollY), pageScroll);

            for (const [width, height, productCount] of [
              [320, 620, 6], [390, 844, 6], [600, 375, 6], [767, 620, 6],
              [768, 1024, 8], [768, 340, 8], [1099, 650, 8], [1100, 650, 9],
              [1599, 900, 9], [1600, 900, 12], [1920, 1080, 12]
            ]) {
              await page.setViewportSize({ width, height });
              await page.evaluate(() => window.scrollTo(0, 0));
              await expect(products).toHaveCount(productCount);
              assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
              if (width >= 768) {
                await expect(order).toBeVisible();
                await centered();
              } else {
                await expect(order).toBeHidden();
                const mobileBar = page.getByRole('button', { name: 'Abrir carrito' });
                await expect(mobileBar).toBeVisible();
                if (width === 390) {
                  await expect(mobileBar).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 250, 244)' : 'rgb(32, 21, 14)');
                  await mobileBar.click();
                  const cart = page.getByRole('dialog', { name: 'Tu pedido' });
                  await expect(cart.getByRole('listitem')).toHaveCount(9);
                  await cart.getByRole('button', { name: 'Cerrar carrito' }).click();
                }
              }
              if ([390, 600, 768].includes(width) && height > 350) await take('catalogo');
            }
            assert.deepEqual(writes, []);
            assert.deepEqual(browserErrors, []);
          } finally {
            await context.close();
          }
        });

        await t.test(browserName + ' ' + theme + ': cuadrícula de categorías', async () => {
          const { context, page, header, categories, menu, writes, browserErrors } = await open(browser, theme);
          try {
            const close = header.getByRole('button', { name: 'Cerrar menú', exact: true });
            const evidenceWidths = [390, 600, 768, 1440];
            const sizes = [
              [320, 200, 2], [390, 844, 2], [460, 620, 2], [461, 620, 3],
              [600, 375, 3], [767, 480, 3], [768, 1024, 4], [1100, 690, 4],
              [1101, 690, 5], [1440, 900, 5], [1920, 1080, 5]
            ];
            const category = categories.getByRole('button', { name: /Extras especiales/i });
            await menu.click();
            await category.click();
            await expect(page.getByRole('heading', { name: 'Producto Extras especiales', exact: true })).toBeAttached();
            await page.evaluate(() => window.scrollTo(0, 0));

            for (const [width, height, columns] of sizes) {
              const viewport = { width, height };
              await page.setViewportSize(viewport);
              await menu.click();
              await expect(menu).toHaveAttribute('aria-expanded', 'true');
              await expect(close).toBeFocused();
              await expect(header.getByRole('heading', { name: 'Elige una categoría' })).toBeVisible();
              await expect(categories.getByRole('button')).toHaveCount(names.length);
              const grid = await inside(categories, viewport);
              const trigger = await inside(menu, viewport);
              assert.ok(grid.y >= trigger.y + trigger.height);
              const measured = await measureCategoryGrid(categories);
              assert.equal(measured.columns, columns, JSON.stringify(viewport));
              assert.equal(measured.horizontalOverflow, false, JSON.stringify(viewport));
              assert.ok(measured.cards.every((card) => card.fits && card.border === '1px'), JSON.stringify(viewport));
              const selected = categories.getByRole('button', { pressed: true });
              await expect(selected).toHaveCount(1);
              await expect(category).toHaveAttribute('aria-pressed', 'true');
              const selectedSurface = await selected.evaluate((card) => getComputedStyle(card).backgroundColor);
              assert.ok(measured.cards.some((card) => card.surface !== selectedSurface));
              if (evidence && evidenceWidths.includes(width)) {
                await page.evaluate(() => document.fonts.ready);
                await page.screenshot({
                  path: path.join(evidence, [browserName, theme, width, 'categorias'].join('-') + '.png')
                });
              }
              await close.click();
              await expect(categories).toHaveCount(0);
              await expect(menu).toBeFocused();
            }

            await page.setViewportSize({ width: 390, height: 844 });
            await menu.click();
            await page.keyboard.press('Escape');
            await expect(categories).toHaveCount(0);
            await expect(menu).toBeFocused();
            assert.deepEqual(writes, []);
            assert.deepEqual(browserErrors, []);
          } finally {
            await context.close();
          }
        });

        await t.test(browserName + ' ' + theme + ': geometría y navegación responsivas', async () => {
          const { context, page, header, categories, menu, branch, order, hero, writes, browserErrors } =
            await open(browser, theme);
          try {
            for (const orientation of ['vertical', 'horizontal']) {
              for (const width of widths) {
                const viewport = layout(width, orientation);
                await page.setViewportSize(viewport);

                const headerBounds = await inside(header, viewport);
                const primary = await measure(header.getByRole('navigation', { name: 'Navegación del menú público' }));
                const contextRow = await measure(header.getByRole('group', { name: 'Contexto del pedido' }));
                if (width >= 600) {
                  assert.ok(Math.abs(primary.y + primary.height / 2 - contextRow.y - contextRow.height / 2) < 2);
                  assert.ok(primary.x + primary.width <= contextRow.x);
                } else {
                  assert.ok(primary.y + primary.height <= contextRow.y);
                }
                assert.ok(contextRow.x + contextRow.width <= headerBounds.x + headerBounds.width + 1);
                if (width >= 600) {
                  const labelLines = await header.locator('.pm-landing-nav__context button > span').evaluateAll((labels) =>
                    labels.map((label) => {
                      const range = document.createRange();
                      range.selectNodeContents(label);
                      return { text: label.textContent, lines: range.getClientRects().length };
                    })
                  );
                  assert.ok(labelLines.every(({ lines }) => lines === 1), JSON.stringify({ width, labelLines }));
                }

                const buttons = await header.getByRole('button').all();
                assert.equal(buttons.length, 7);
                for (const button of buttons) {
                  await inside(button, viewport);
                  const size = await measure(button);
                  assert.ok(size.scrollWidth <= size.clientWidth + 1, JSON.stringify(size));
                }

                await menu.click();
                await expect(menu).toHaveAttribute('aria-expanded', 'true');
                const close = header.getByRole('button', { name: 'Cerrar menú', exact: true });
                await inside(close, viewport);
                await inside(categories, viewport);
                const columns = await categories.getByRole('button').evaluateAll((entries) =>
                  entries.map((entry) => Math.round(entry.getBoundingClientRect().x))
                );
                assert.equal(new Set(columns).size, 2 + [461, 768, 1101].filter((breakpoint) => width >= breakpoint).length);
                await expect(categories.getByRole('button', { name: /Extras especiales/i })).toBeAttached();
                if (evidence && orientation === 'horizontal' && [600, 768, 1280].includes(width)) {
                  await page.screenshot({ path: path.join(evidence, [browserName, theme, width, 'menu'].join('-') + '.png') });
                }
                await close.click();
                await expect(categories).toHaveCount(0);
                await expect(menu).toBeFocused();

                await branch.click();
                const branchPanel = header.getByRole('group', { name: 'Sucursales disponibles' });
                const anchorBranch = await inside(branch, viewport);
                const popBranch = await inside(branchPanel, viewport);
                assert.ok(popBranch.y >= anchorBranch.y + anchorBranch.height - 1);
                assert.ok(Math.abs(popBranch.x - anchorBranch.x) < 2);
                if (evidence && orientation === 'horizontal' && width === 630) {
                  await page.screenshot({ path: path.join(evidence, [browserName, theme, width, 'sucursal'].join('-') + '.png') });
                }

                await order.click();
                await expect(branchPanel).toHaveCount(0);
                const orderPanel = header.getByRole('group', { name: 'Tipos de pedido' });
                const anchorOrder = await inside(order, viewport);
                const popOrder = await inside(orderPanel, viewport);
                assert.ok(popOrder.y >= anchorOrder.y + anchorOrder.height - 1);
                assert.ok(Math.abs(popOrder.x + popOrder.width - anchorOrder.x - anchorOrder.width) < 2);
                if (evidence && orientation === 'horizontal' && width === 600) {
                  await page.screenshot({ path: path.join(evidence, [browserName, theme, width, 'modalidad'].join('-') + '.png') });
                }
                await page.keyboard.press('Escape');
                await expect(orderPanel).toHaveCount(0);
                await expect(order).toBeFocused();

                if (evidence && ((orientation === 'vertical' && width === 320) ||
                    (orientation === 'horizontal' && [600, 630, 1280, 1920].includes(width)))) {
                  await page.screenshot({ path: path.join(evidence, [browserName, theme, width, 'inicio'].join('-') + '.png') });
                }
              }
            }

            await page.setViewportSize(layout(390, 'vertical'));
            for (const [index, title] of heroTitles.entries()) {
              const indicator = hero.getByRole('tab', { name: 'Ir a imagen ' + (index + 1), exact: true });
              const target = await indicator.boundingBox();
              assert.ok(target.width >= 24 && target.height >= 24);
              await indicator.click();
              await expect(indicator).toHaveAttribute('aria-selected', 'true');
              await expect.poll(() => hero.getByRole('img', { name: title, exact: true })
                .evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
            }

            await menu.click();
            await categories.getByRole('button', { name: /Extras especiales/i }).click();
            await expect(categories).toHaveCount(0);
            await expect(page.getByRole('heading', { name: 'Producto Extras especiales', exact: true })).toBeAttached();
            await page.evaluate(() => window.scrollTo(0, 0));
            await menu.click();
            await expect(categories.getByRole('button', { name: /Extras especiales/i })).toHaveAttribute('aria-pressed', 'true');
            await page.keyboard.press('Escape');

            await branch.click();
            await header.getByRole('group', { name: 'Sucursales disponibles' })
              .getByRole('button', { name: branchNames[1], exact: true }).click();
            await expect(branch).toHaveAccessibleName('Sucursal: ' + branchNames[1]);
            await order.click();
            await header.getByRole('group', { name: 'Tipos de pedido' })
              .getByRole('button', { name: 'Retiro en local', exact: true }).click();
            await expect(order).toHaveAccessibleName('Tipo de pedido: Retiro en local');
            await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('public-menu-draft-v2'))))
              .toMatchObject({ branchId: 6, orderType: 'pickup', payment: 'caja' });

            const themeButton = header.getByRole('button', { name: /^Cambiar a modo / });
            await themeButton.click();
            await expect(page.locator('.pm-shell')).toHaveClass(new RegExp(theme === 'light' ? 'pm-theme-dark' : 'pm-theme-light'));
            await header.getByRole('button', { name: 'Carrito', exact: true }).click();
            await expect(page.locator('.pm-cart-sheet')).toBeVisible();
            await page.getByRole('button', { name: 'Cerrar carrito' }).click();
            await header.getByRole('button', { name: 'Inicio', exact: true }).click();
            await expect(hero).toBeVisible();
            await header.getByRole('button', { name: /Mi cuenta/ }).click();
            await expect(page).toHaveURL(/\/auth\/login\?from=public-menu/);

            assert.deepEqual(writes, []);
            assert.deepEqual(browserErrors, []);
          } finally {
            await context.close();
          }
        });
      }
    } finally {
      await browser.close();
    }
  }
});
