import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrast, launchApp, signIn, signOut, tempDataDir, waitForScreen } from './helpers.js';

const setTheme = (page, theme) => page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
const token = (page, name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const style = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el)[p], prop);
const pseudo = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el, '::before')[p], prop);

test('diseño Terracota con los colores actuales: menú blanco por secciones y rojo solo en la pantalla abierta', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.evaluate(() => (location.hash = '#/usuarios'));
    await waitForScreen(page, '#/usuarios', 'Usuarios');
    assert.deepEqual(await page.locator('.nav-group').allTextContents(), ['General', 'Administración']);
    assert.equal(await page.locator('.brand-sub').textContent(), 'Clínica & Farmacia');

    const sidebar = page.locator('.sidebar');
    const current = page.locator('.nav a[aria-current="page"]');
    const other = page.locator('.nav a[data-nav="inicio"]');
    assert.equal(await current.getAttribute('data-nav'), 'usuarios');
    const colors = {
      light: { surface: 'rgb(255, 255, 255)', soft: 'rgb(248, 235, 232)', text: 'rgb(139, 40, 33)' },
      dark: { surface: 'rgb(28, 25, 23)', soft: 'rgb(58, 31, 27)', text: 'rgb(240, 137, 124)' },
    };
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      const expected = colors[theme];
      assert.equal(await style(sidebar, 'backgroundColor'), expected.surface, theme);
      assert.equal(await style(current, 'backgroundColor'), expected.soft, theme);
      assert.equal(await style(current, 'color'), expected.text, theme);
      // La raya de la izquierda marca la pantalla abierta sin depender solo del color.
      assert.equal(await pseudo(current, 'backgroundColor'), expected.text, theme);
      assert.equal(await pseudo(other, 'content'), 'none', theme);
      const pairs = [
        [await style(current, 'color'), expected.soft],
        [await style(other, 'color'), expected.surface],
        [await style(page.locator('.nav-group').first(), 'color'), expected.surface],
        [await style(page.locator('.brand-sub'), 'color'), expected.surface],
        [await style(page.locator('.branch-name'), 'color'), await style(page.locator('.topbar-branch'), 'backgroundColor')],
      ];
      for (const [fg, bg] of pairs) assert.ok(contrast(fg, bg) >= 4.5, `${theme}: ${fg} sobre ${bg} da ${contrast(fg, bg).toFixed(2)}:1`);
    }

    // Ayuda y Modo oscuro quedan solo con su ícono, con nombre para el lector de pantalla y tooltip al pasar el mouse.
    await setTheme(page, 'light');
    const help = page.getByRole('button', { name: 'Ayuda', exact: true });
    await help.hover();
    await page.getByRole('tooltip', { name: 'Ayuda de esta pantalla (F1)' }).waitFor();
    assert.equal((await help.textContent()).trim(), '');
    const toggle = page.getByRole('button', { name: 'Modo oscuro' });
    await toggle.hover();
    await page.getByRole('tooltip', { name: 'Modo oscuro', exact: true }).waitFor();
    await toggle.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await help.press('Enter');
    await waitForScreen(page, '#/ayuda/usuarios', 'Ayuda: Usuarios');

    // El cajero solo tiene Inicio: el menú muestra un solo grupo.
    await signOut(page, 'Administrador');
    await signIn(page, 'cajero');
    assert.deepEqual(await page.locator('.nav-group').allTextContents(), ['General']);
  } finally {
    await app.close();
  }
});

test('el recuadro Vendido hoy conserva el rojo de arriba abajo y el aro del diseño actual en los dos temas', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    const expected = {
      light: { from: '#a3332a', to: '#8b2821', ink: '#fdfbf7' },
      dark: { from: '#6b231d', to: '#4a1612', ink: '#fdfbf7' },
    };
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      // Las variables pueden apuntar a otras: se leen ya resueltas en un elemento de prueba.
      const resolved = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.cssText =
          'background-color: var(--stat-hero-from); color: var(--stat-hero-to); border: 1px solid var(--stat-hero-ring); outline-color: var(--stat-hero-ink)';
        document.body.append(probe);
        const s = getComputedStyle(probe);
        const result = { from: s.backgroundColor, to: s.color, ring: s.borderTopColor, ink: s.outlineColor };
        probe.remove();
        return result;
      });
      const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
      assert.equal(resolved.from, rgb(expected[theme].from), theme);
      assert.equal(resolved.to, rgb(expected[theme].to), theme);
      assert.equal(resolved.ink, rgb(expected[theme].ink), theme);
      assert.notEqual(resolved.ring, 'rgba(0, 0, 0, 0)', `${theme}: el aro se ve`);
      // El texto claro se lee sobre los dos extremos del degradado.
      for (const end of [resolved.from, resolved.to]) assert.ok(contrast(resolved.ink, end) >= 4.5, `${theme}: ${end}`);
      assert.ok((await token(page, '--stat-hero-ring-size')).length > 0);
    }
  } finally {
    await app.close();
  }
});
