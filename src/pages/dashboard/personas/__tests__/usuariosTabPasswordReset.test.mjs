import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import react from '@vitejs/plugin-react-swc';
import { createServer } from 'vite';

const pagePath = '/__usuarios-tab-reset-test';
const entryPath = '/__usuarios-tab-reset-test.js';
const serviceFixture = 'virtual:usuarios-tab-reset-service';
const permissionsFixture = 'virtual:usuarios-tab-reset-permissions';
const roles = [{ id_rol: 7, nombre: 'ROL SINTETICO' }];
const firstUser = { id_usuario: 51, id_empleado: 151, nombre_completo: 'Usuario Uno', nombre_usuario: 'usuario-uno', estado: true, roles };
const secondUser = { id_usuario: 52, id_empleado: 152, nombre_completo: 'Usuario Dos', nombre_usuario: 'usuario-dos', estado: true, roles };

const failedEmail = (user) => ({
  ok: true,
  nombre_usuario: user.nombre_usuario,
  email_notification: { sent: false },
  temp_password: `credencial-sintetica-${user.nombre_usuario}`
});

const sentEmail = { ok: true, email_notification: { sent: true, to: 'usuario@prueba.invalid' } };

const usuariosTestFixture = () => ({
  name: 'usuarios-tab-reset-test',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === entryPath) return entryPath;
    if (source === serviceFixture) return '\0' + serviceFixture;
    if (!importer?.replaceAll('\\', '/').endsWith('/src/pages/dashboard/personas/UsuariosTab.jsx')) return;
    if (source === '../../../services/personasService') return '\0' + serviceFixture;
    if (source === '../../../context/PermisosContext') return '\0' + permissionsFixture;
  },
  load(id) {
    if (id === '\0' + permissionsFixture) {
      return 'export const usePermisos = () => ({ canAny: () => true });';
    }
    if (id === '\0' + serviceFixture) {
      return `
        import { personaService as actualService } from '/src/services/personasService.js';

        export const requests = [];
        export const personaService = {
          ...actualService,
          resetPasswordUsuarioV2(id) {
            return new Promise((resolve, reject) => requests.push({ id, resolve, reject }));
          }
        };
      `;
    }
    if (id === entryPath) {
      return `
        import React, { StrictMode, act } from 'react';
        import { createRoot } from 'react-dom/client';
        import UsuariosTab from '/src/pages/dashboard/personas/UsuariosTab.jsx';
        import { requests } from '${serviceFixture}';

        const root = createRoot(document.getElementById('root'));
        const toasts = [];
        const update = async (callback) => {
          globalThis.IS_REACT_ACT_ENVIRONMENT = true;
          try {
            await act(async () => { callback(); });
          } finally {
            delete globalThis.IS_REACT_ACT_ENVIRONMENT;
          }
        };

        window.usuariosTabTest = {
          requests,
          toasts,
          settle: ({ index, response, error }) => update(() => {
            if (error) requests[index].reject(new Error(error));
            else requests[index].resolve(response);
          }),
          unmount: () => update(() => root.unmount())
        };

        await update(() => root.render(
          React.createElement(StrictMode, null,
            React.createElement(UsuariosTab, { openToast: (title, message, variant) => toasts.push({ title, message, variant }) })
          )
        ));
      `;
    }
  },
  configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      if (request.url !== pagePath) return next();
      const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="${entryPath}"></script></body></html>`;
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(await server.transformIndexHtml(pagePath, html));
    });
  }
});

test('UsuariosTab invalida las respuestas del reset cuando cambia el formulario', { timeout: 120_000 }, async (t) => {
  const previousApiUrl = process.env.VITE_API_URL;
  process.env.VITE_API_URL = '';
  t.after(() => {
    if (previousApiUrl === undefined) delete process.env.VITE_API_URL;
    else process.env.VITE_API_URL = previousApiUrl;
  });

  const vite = await createServer({
    root: fileURLToPath(new URL('../../../../../', import.meta.url)),
    configFile: false,
    envFile: false,
    mode: 'test',
    plugins: [usuariosTestFixture(), react()],
    cacheDir: 'node_modules/.vite-usuarios-tab-reset',
    server: { host: '127.0.0.1', port: 0, open: false, hmr: false }
  });
  t.after(() => vite.close());
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());

  const open = async (sub) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const errors = [];
    sub.after(async () => {
      await context.close();
      assert.deepEqual(errors, []);
    });
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (request.method() !== 'GET') {
        errors.push(`Solicitud no simulada: ${request.method()} ${url.pathname}`);
        return route.abort();
      }
      if (url.pathname === '/usuarios/v2/list') {
        return route.fulfill({ json: { items: [firstUser, secondUser], total: 2, totalPages: 1 } });
      }
      if (url.pathname === '/usuarios/v2/roles') return route.fulfill({ json: { data: roles } });
      if (url.pathname.startsWith('/usuarios/v2/catalogos/')) return route.fulfill({ json: { items: [] } });
      return route.continue();
    });
    await context.addInitScript(() => localStorage.setItem('usuariosViewMode', 'table'));

    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(origin + pagePath);

    const drawer = page.locator('#usr-form-drawer');
    const fallback = page.getByRole('dialog', { name: 'CORREO NO ENVIADO' });
    const resetButton = drawer.getByRole('button', { name: 'Generar nueva contraseña temporal' });
    const pendingButton = drawer.getByRole('button', { name: 'Reseteando...' });
    const editButton = (user) => page.getByRole('row', {
      name: new RegExp(user.nombre_completo)
    }).getByTitle('Editar', { exact: true });

    const edit = async (user) => {
      await editButton(user).click();
      await expect(drawer).toHaveAttribute('aria-modal', 'true');
    };
    const startReset = async () => {
      await resetButton.click();
      await expect(pendingButton).toBeDisabled();
    };
    const settle = (index, response, error) => page.evaluate(
      (result) => window.usuariosTabTest.settle(result), { index, response, error }
    );
    const toasts = () => page.evaluate(() => window.usuariosTabTest.toasts);

    return {
      page, drawer, fallback, resetButton, pendingButton, editButton, edit, startReset, settle, toasts
    };
  };

  for (const [name, close] of [
    ['el botón de cierre', ({ drawer }) => drawer.getByTitle('Cerrar', { exact: true }).click()],
    ['el fondo del formulario', ({ page }) => page.locator('.inv-prod-drawer-backdrop.show').dispatchEvent('click')]
  ]) {
    await t.test(`descarta el resultado pendiente al cerrar desde ${name}`, async (sub) => {
      const fixture = await open(sub);
      await fixture.edit(firstUser);
      await fixture.startReset();
      await close(fixture);
      await expect(fixture.drawer).not.toHaveAttribute('aria-modal', 'true');
      await fixture.settle(0, failedEmail(firstUser));
      await expect(fixture.fallback).toHaveCount(0);
      assert.deepEqual(await fixture.toasts(), []);
    });
  }

  await t.test('reabrir al mismo usuario deja inválida la primera respuesta', async (sub) => {
    const fixture = await open(sub);
    await fixture.edit(firstUser);
    await fixture.startReset();
    await fixture.drawer.getByTitle('Cerrar', { exact: true }).click();
    await fixture.edit(firstUser);
    await fixture.settle(0, failedEmail(firstUser));
    await expect(fixture.resetButton).toBeEnabled();
    await expect(fixture.fallback).toHaveCount(0);
    assert.deepEqual(await fixture.toasts(), []);
  });

  await t.test('un error anterior no quita el estado pendiente de la solicitud nueva', async (sub) => {
    const fixture = await open(sub);
    await fixture.edit(firstUser);
    await fixture.startReset();
    await fixture.drawer.getByTitle('Cerrar', { exact: true }).click();
    await fixture.edit(firstUser);
    await fixture.startReset();
    await fixture.settle(0, null, 'Error anterior simulado');
    await expect(fixture.pendingButton).toBeDisabled();
    await expect(fixture.fallback).toHaveCount(0);
    assert.deepEqual(await fixture.toasts(), []);
    await fixture.settle(1, sentEmail);
    await expect(fixture.resetButton).toBeEnabled();
    assert.deepEqual((await fixture.toasts()).map(({ title }) => title), ['OK']);
  });

  await t.test('el resultado del usuario anterior no sobrescribe la credencial más reciente', async (sub) => {
    const fixture = await open(sub);
    await fixture.edit(firstUser);
    await fixture.startReset();
    await fixture.editButton(secondUser).dispatchEvent('click');
    await fixture.startReset();
    assert.deepEqual(
      await fixture.page.evaluate(() => window.usuariosTabTest.requests.map(({ id }) => id)),
      [firstUser.id_usuario, secondUser.id_usuario]
    );
    await fixture.settle(1, failedEmail(secondUser));
    await expect(fixture.fallback).toBeVisible();
    await fixture.settle(0, failedEmail(firstUser));
    await expect(fixture.fallback.locator('code')).toHaveText(failedEmail(secondUser).temp_password);
    await expect(fixture.fallback.getByText(secondUser.nombre_usuario, { exact: true })).toBeVisible();
    assert.deepEqual((await fixture.toasts()).map(({ title }) => title), ['ATENCION']);
  });

  await t.test('desmontar UsuariosTab invalida la solicitud pendiente', async (sub) => {
    const fixture = await open(sub);
    await fixture.edit(firstUser);
    await fixture.startReset();
    await fixture.page.evaluate(() => window.usuariosTabTest.unmount());
    await fixture.settle(0, failedEmail(firstUser));
    await expect(fixture.fallback).toHaveCount(0);
    assert.deepEqual(await fixture.toasts(), []);
  });

  await t.test('el correo exitoso mantiene el aviso de envío con el formulario abierto', async (sub) => {
    const fixture = await open(sub);
    await fixture.edit(firstUser);
    await fixture.startReset();
    await fixture.settle(0, sentEmail);
    await expect(fixture.resetButton).toBeEnabled();
    await expect(fixture.fallback).toHaveCount(0);
    assert.deepEqual((await fixture.toasts()).map(({ variant }) => variant), ['success']);
  });

  await t.test('el correo fallido muestra la credencial vigente y la retira al cerrar', async (sub) => {
    const fixture = await open(sub);
    await fixture.edit(firstUser);
    await fixture.startReset();
    await fixture.settle(0, failedEmail(firstUser));
    await expect(fixture.fallback).toBeVisible();
    await expect(fixture.fallback.locator('code')).toHaveText(failedEmail(firstUser).temp_password);
    assert.deepEqual((await fixture.toasts()).map(({ variant }) => variant), ['warning']);
    await fixture.fallback.getByRole('button', { name: 'Cerrar', exact: true }).last().click();
    await expect(fixture.fallback).toHaveCount(0);
    await fixture.drawer.getByTitle('Cerrar', { exact: true }).click();
    await fixture.edit(firstUser);
    await expect(fixture.fallback).toHaveCount(0);
  });
});
