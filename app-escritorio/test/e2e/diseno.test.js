import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import Database from 'better-sqlite3';
import { contrast, launchApp, prepareDataDir, signIn, signOut, tempDataDir, waitForScreen } from './helpers.js';

const setTheme = (page, theme) => page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
const style = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el)[p], prop);
const pseudo = (locator, prop) => locator.evaluate((el, p) => getComputedStyle(el, '::before')[p], prop);

test('diseño Terracota con los colores actuales: menú blanco por secciones y rojo solo en la pantalla abierta', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    await page.evaluate(() => (location.hash = '#/usuarios'));
    await waitForScreen(page, '#/usuarios', 'Usuarios');
    assert.deepEqual(await page.locator('.nav-group').allTextContents(), ['General', 'Inventario', 'Catálogo', 'Administración']);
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
    // El tooltip dice qué hace el botón, no repite su nombre: el lector de pantalla no lo lee dos veces.
    await page.getByRole('tooltip', { name: 'Cambiar entre colores claros y oscuros', exact: true }).waitFor();
    await toggle.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await help.press('Enter');
    await waitForScreen(page, '#/ayuda/usuarios', 'Ayuda: Usuarios');

    // En Administración el cajero solo ve Impresora: usuarios, auditoría y configuración son del administrador.
    await signOut(page, 'Administrador');
    await signIn(page, 'cajero');
    assert.deepEqual(await page.locator('.nav-group').allTextContents(), ['General', 'Inventario', 'Catálogo', 'Administración']);
    for (const name of ['Usuarios', 'Auditoría', 'Configuración']) assert.equal(await page.getByRole('link', { name }).count(), 0, name);
    await page.getByRole('link', { name: 'Impresora' }).waitFor();
  } finally {
    await app.close();
  }
});

test('los tokens del recuadro Vendido hoy conservan el rojo de arriba abajo y el aro del diseño actual en los dos temas', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    const expected = {
      light: { from: '#a3332a', to: '#8b2821', ink: '#fdfbf7', muted: '#e6d1cc' },
      dark: { from: '#6b231d', to: '#4a1612', ink: '#fdfbf7', muted: '#e6d1cc' },
    };
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      // Las variables pueden apuntar a otras: se leen ya resueltas en un elemento de prueba.
      const resolved = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.cssText =
          'background-color: var(--stat-hero-from); color: var(--stat-hero-to); border: 1px solid var(--stat-hero-ring); outline-color: var(--stat-hero-ink); text-decoration-color: var(--stat-hero-muted)';
        document.body.append(probe);
        const s = getComputedStyle(probe);
        const result = {
          from: s.backgroundColor,
          to: s.color,
          ring: s.borderTopColor,
          ink: s.outlineColor,
          muted: s.textDecorationColor,
        };
        probe.remove();
        return result;
      });
      const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
      assert.equal(resolved.from, rgb(expected[theme].from), theme);
      assert.equal(resolved.to, rgb(expected[theme].to), theme);
      assert.equal(resolved.ink, rgb(expected[theme].ink), theme);
      assert.equal(resolved.muted, rgb(expected[theme].muted), theme);
      // Sin el token, el borde tomaría el color del texto: se compara con el valor exacto.
      assert.equal(resolved.ring, 'rgba(255, 255, 255, 0.08)', theme);
      // El texto claro se lee sobre los dos extremos del degradado.
      for (const end of [resolved.from, resolved.to]) assert.ok(contrast(resolved.ink, end) >= 4.5, `${theme}: ${end}`);
    }
  } finally {
    await app.close();
  }
});

test('un nombre de sucursal de 60 caracteres se lee entero a 1024 px sin agrandar el encabezado', async (t) => {
  const dataDir = tempDataDir(t);
  await prepareDataDir(dataDir);
  const name = 'Sucursal Veterinaria Castro Colonia Kennedy, Bulevar Morazán';
  assert.equal(name.length, 60);
  const db = new Database(path.join(dataDir, 'veterinaria.db'));
  db.prepare('UPDATE branch_settings SET branch_name = ?').run(name);
  db.close();
  const { app, page } = await launchApp(dataDir);
  try {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1024, 700));
    await page.waitForFunction(() => innerWidth === 1024);
    const box = await page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
      const text = document.querySelector('.branch-name');
      return {
        clipped: text.scrollHeight > text.clientHeight + 1,
        topbar: rect('.topbar').height,
        topbarMin: parseFloat(getComputedStyle(document.querySelector('.topbar')).minHeight),
        pillRight: rect('.topbar-branch').right,
        toolsLeft: rect('.topbar-tools').left,
      };
    });
    assert.equal(box.clipped, false, 'el nombre baja a dos líneas sin cortarse');
    assert.equal(box.topbar, box.topbarMin, 'el encabezado queda de su alto normal');
    assert.ok(box.pillRight <= box.toolsLeft, `la cápsula (${box.pillRight}) no se monta sobre los botones (${box.toolsLeft})`);
  } finally {
    await app.close();
  }
});

test('el texto de ejemplo de los campos se lee con 4.5:1 o más en los dos temas', async (t) => {
  const dataDir = tempDataDir(t);
  const { app, page } = await launchApp(dataDir);
  try {
    const placeholderColors = (selector) =>
      page
        .locator(selector)
        .first()
        .evaluate((el) => {
          let bg = el;
          while (bg.parentElement && getComputedStyle(bg).backgroundColor === 'rgba(0, 0, 0, 0)') bg = bg.parentElement;
          return [getComputedStyle(el, '::placeholder').color, getComputedStyle(bg).backgroundColor];
        });
    for (const [hash, title, selector] of [
      ['#/usuarios', 'Usuarios', 'input.input[placeholder]'],
      ['#/auditoria', 'Auditoría', 'input.datepicker-input[placeholder]'],
    ]) {
      await page.evaluate((h) => (location.hash = h), hash);
      await waitForScreen(page, hash, title);
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme);
        const [fg, bg] = await placeholderColors(selector);
        assert.ok(contrast(fg, bg) >= 4.5, `${title} en ${theme}: ${fg} sobre ${bg} da ${contrast(fg, bg).toFixed(2)}:1`);
      }
    }
  } finally {
    await app.close();
  }
});
