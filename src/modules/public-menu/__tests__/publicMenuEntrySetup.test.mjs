import assert from 'node:assert/strict';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { chromium, expect, webkit } from '@playwright/test';
import { createServer } from 'vite';

const widths = [320, 360, 390, 430, 600, 768, 1024, 1280, 1440];
const branches = [
  { id_sucursal: 1, nombre_sucursal: "Jonny's # 1", isOpen: true },
  { id_sucursal: 6, nombre_sucursal: "Jonny's # 2", isOpen: true }
];

const viewport = (width, orientation) => ({
  width,
  height: orientation === 'vertical'
    ? Math.max(620, Math.round(width * 1.42))
    : Math.max(200, Math.round(width * 0.625))
});

const assertInsideViewport = async (locator, size) => {
  const bounds = await locator.boundingBox();
  assert.ok(bounds);
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= size.width, JSON.stringify(bounds));
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= size.height, JSON.stringify(bounds));
};

const assertActionVisible = async (button, size) => {
  await expect(button).toBeVisible();
  await assertInsideViewport(button, size);
  assert.ok(await button.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2
    ));
  }), 'Continuar está tapado por otro elemento');
};

test('Selector público de sucursal y modalidad', { timeout: 180_000 }, async (t) => {
  const api = process.env.VITE_API_URL;
  process.env.VITE_API_URL = '';
  t.after(() => {
    if (api === undefined) delete process.env.VITE_API_URL;
    else process.env.VITE_API_URL = api;
  });

  const vite = await createServer({
    mode: 'test',
    server: {
      host: '127.0.0.1',
      port: 0,
      open: false,
      hmr: false,
      fs: { allow: [process.cwd(), await realpath('node_modules')] }
    }
  });
  t.after(() => vite.close());
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  const evidence = process.env.LND_ENTRY_EVIDENCE;
  if (evidence) await mkdir(evidence, { recursive: true });

  const open = async (browser, theme, size = viewport(390, 'vertical')) => {
    const context = await browser.newContext({ viewport: size, reducedMotion: 'reduce' });
    const writes = [];
    await context.addInitScript((value) => localStorage.setItem('pm_menu_theme_v2', value), theme);
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== 'GET') {
        writes.push(url.pathname);
        return route.abort();
      }
      if (url.origin !== origin) {
        const font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
        return evidence && font ? route.continue() : route.abort();
      }
      if (url.pathname === '/api/public-menu/sucursales') {
        return route.fulfill({ json: { ok: true, data: branches } });
      }
      if (url.pathname === '/api/public-menu/carrusel-config') {
        return route.fulfill({ json: { ok: true, data: {} } });
      }
      if (url.pathname === '/api/public-menu/catalogo') {
        return route.fulfill({ json: {
          ok: true,
          data: {
            menu: { id_menu: 101, id_menu_vigente: 1, id_sucursal: Number(url.searchParams.get('id_sucursal')) },
            tipo_pedido: url.searchParams.get('tipo_pedido'),
            stats: { total: 1, disponibles: 1, agotados: 0 },
            items: [{
              id_detalle_menu: 11,
              tipo_item: 'PRODUCTO',
              id_item_base: 21,
              nombre: 'Producto de prueba',
              categoria: { nombre: 'Bebidas' },
              precio: { final: 25 },
              disponibilidad: { available: true },
              extras_opciones: [],
              salsas_permitidas: []
            }]
          }
        } });
      }
      if (/^\/(?:api|me|status|perfil)\b/.test(url.pathname)) {
        return route.fulfill({ status: 404, json: {} });
      }
      return route.continue();
    });

    const page = await context.newPage();
    await page.goto(origin + '/menu-publico/menu');
    const dialog = page.getByRole('dialog', { name: 'Seleccione la sucursal y modalidad' });
    await expect(dialog).toBeVisible();
    return { context, page, dialog, writes };
  };

  for (const [name, engine, options] of [
    ['Chromium', chromium, { channel: 'chrome' }],
    ['WebKit', webkit, {}]
  ]) {
    const browser = await engine.launch(options);
    try {
      for (const theme of ['light', 'dark']) {
        await t.test(name + ' ' + theme + ': 18 combinaciones de ancho y orientación', async () => {
          const { context, page, dialog, writes } = await open(browser, theme);
          try {
            const branch = dialog.getByRole('button', { name: /Jonny's # 2/ });
            const pickup = dialog.getByRole('button', { name: /Retiro en local/ });
            const confirm = dialog.getByRole('button', { name: 'Continuar', exact: true });
            await expect(confirm).toBeDisabled();
            await expect(page.locator('.pm-shell')).toHaveClass(new RegExp('pm-theme-' + theme));
            await expect(dialog.getByRole('heading', { level: 2 })).toBeFocused();

            for (const orientation of ['vertical', 'horizontal']) {
              for (const width of widths) {
                const size = viewport(width, orientation);
                await page.setViewportSize(size);
                await assertInsideViewport(dialog, size);
                await assertInsideViewport(confirm, size);
                assert.ok(await dialog.evaluate((element) => element.matches(':modal')));
                assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));

                await branch.click();
                await pickup.click();
                await expect(branch).toHaveAttribute('aria-pressed', 'true');
                await expect(pickup).toHaveAttribute('aria-pressed', 'true');
                await expect(confirm).toBeEnabled();
                await assertActionVisible(confirm, size);

                if (name === 'Chromium' && evidence && [320, 390, 600, 1440].includes(width)) {
                  await dialog.locator('.pm-entry-setup-modal__content').evaluate((element) => {
                    element.scrollTop = 0;
                  });
                  await page.screenshot({
                    path: path.join(evidence, ['despues', width, orientation, theme].join('-') + '.png'),
                    animations: 'disabled'
                  });
                }
              }
            }

            const compact = viewport(320, 'horizontal');
            await page.setViewportSize(compact);
            await assertActionVisible(confirm, compact);
            await confirm.click();
            await expect(dialog).toHaveCount(0);
            await expect.poll(() => page.evaluate(() => (
              JSON.parse(sessionStorage.getItem('public-menu-draft-v2'))
            ))).toMatchObject({ branchId: 6, orderType: 'pickup', payment: 'caja' });
            await page.setViewportSize(viewport(390, 'vertical'));
            await expect(page.getByRole('button', { name: "Sucursal: Jonny's # 2" })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Tipo de pedido: Retiro en local' })).toBeVisible();
            assert.deepEqual(writes, []);
          } finally {
            await context.close();
          }
        });
      }

      await t.test(name + ': foco, puntero, scroll de fondo y salida por teclado', async () => {
        const { context, page, dialog, writes } = await open(browser, 'light', viewport(320, 'horizontal'));
        try {
          const title = dialog.getByRole('heading', { level: 2 });
          const branch = dialog.getByRole('button', { name: /Jonny's # 1/ });
          const viewMenu = dialog.getByRole('button', { name: 'Ver menú', exact: true });
          await expect(title).toBeFocused();
          await page.keyboard.press('Shift+Tab');
          await expect(viewMenu).toBeFocused();
          await page.keyboard.press('Tab');
          await expect(branch).toBeFocused();
          await page.keyboard.press('Shift+Tab');
          await expect(viewMenu).toBeFocused();

          const themeButton = page.locator('.pm-shell button[aria-label="Cambiar a modo oscuro"]');
          await themeButton.evaluate((element) => element.focus());
          await expect(viewMenu).toBeFocused();

          // Un punto de la cabecera tapado por el backdrop no debe alcanzar el toggle.
          const { x, y, width, height } = await themeButton.boundingBox();
          await page.mouse.click(x + width / 2, y + height / 2);
          await expect(page.locator('.pm-shell')).toHaveClass(/pm-theme-light/);
          await expect(dialog).toBeVisible();

          const bodyBefore = await page.evaluate(() => window.scrollY);
          await page.mouse.move(1, 1);
          await page.mouse.wheel(0, 500);
          assert.equal(await page.evaluate(() => window.scrollY), bodyBefore);

          await page.keyboard.press('Escape');
          await expect(dialog).toHaveCount(0);
          await page.reload();
          await expect(dialog).toHaveCount(0);
          assert.deepEqual(writes, []);
        } finally {
          await context.close();
        }
      });
    } finally {
      await browser.close();
    }
  }
});
