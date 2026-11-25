import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERMISSIONS, can, resolveBranch } from './domain/permissions.js';
import { ENTRY_REASONS, OUTPUT_REASONS, ValidationError, cleanText } from './domain/validation.js';
import { withTransaction } from './db/pool.js';
import { HttpError, createRouter, parseCookies, parsePage, readJson, sendCsv, sendJson, serializeCookie } from './http/http.js';
import { logEvent } from './log.js';
import { SERVICE_WORKER_FILE, serviceWorkerSource } from './http/shell.js';
import { todayLocal } from '../public/js/shared/format.js';
import { listAudit } from './services/audit.js';
import {
  createBranch,
  createCategory,
  createUnit,
  getSettings,
  listCategoriesPage,
  listUnitsPage,
  updateCategory,
  updateUnit,
  listBranches,
  listBranchesPage,
  listCategories,
  listUnits,
  requireBranch,
  updateBranch,
  updateSettings,
} from './services/catalog.js';
import { inventoryCsv, operationsCsv } from './services/export.js';
import { expiringCsv, listExpiringBatches } from './services/expiring.js';
import {
  correctOperation,
  findOwnCorrection,
  findOwnOperation,
  listOperations,
  operationUsers,
  withCurrentProductId,
  registerEntry,
  registerOutput,
  updateBatch,
  voidOperation,
} from './services/inventory.js';
import {
  copyProduct,
  copyTargets,
  createProduct,
  createProductInBranches,
  getProduct,
  inventoryAlerts,
  listFinishedBatches,
  listInventory,
  offlineCatalog,
  updateProduct,
} from './services/products.js';
import { inventoryReport, movementsReport, productsReport, reportFilters } from './services/reports.js';
import { login, logout, resolveSession } from './services/sessions.js';
import { createUser, listUsers, setPassword, updateUser } from './services/users.js';
import { designErrorPage, listDesigns, readDesign } from './services/designs.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const SESSION_COOKIE = 'sid';
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};
// Los bocetos traen su código y sus estilos dentro del archivo. Se abren en un sandbox sin el origen de la app: no leen
// la cookie de sesión ni lo guardado en el navegador, y solo se pueden mostrar dentro de la propia app.
const DESIGN_HEADERS = {
  'Content-Security-Policy':
    "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN',
  'Cache-Control': 'no-cache',
};

function buildRoutes() {
  const r = createRouter();

  const requireUser = (ctx) => {
    if (!ctx.session) throw new HttpError(401, 'La sesión terminó. Iniciar sesión de nuevo.', { code: 'unauthenticated' });
    return ctx.session.user;
  };
  const requirePermission = (ctx, permission) => {
    const user = requireUser(ctx);
    if (!can(user, permission)) throw new HttpError(403, 'Este usuario no tiene permiso para esta acción.', { code: 'forbidden' });
    return user;
  };
  const branchFor = async (ctx, user, requested) => {
    const branch = await requireBranch(ctx.pool, resolveBranch(user, requested));
    return branch.id;
  };
  // Al escribir, una sucursal que ya no es la del cajero se rechaza: una operación guardada sin
  // conexión antes de que lo cambiaran de sucursal no debe aplicarse en la nueva.
  const writeBranchFor = (ctx, user, requested) => {
    if (requested && !can(user, 'branches.all') && requested !== user.branchId) {
      throw new HttpError(
        409,
        'La operación es de una sucursal que no es la de este usuario, así que no se registró. Si hace falta, registrarla en la sucursal del usuario.',
        { code: 'branch_changed' },
      );
    }
    return branchFor(ctx, user, requested);
  };
  const tx = (ctx, work) => withTransaction(ctx.pool, work);
  const today = (ctx) => todayLocal(ctx.config.timeZone);

  r.post('/api/auth/login', async (ctx) => {
    const body = await ctx.body();
    // Sin transacción: los intentos fallidos y su auditoría tienen que quedar guardados aunque el login falle.
    const result = await login(ctx.pool, { username: body.username, password: body.password, ip: ctx.ip, timeZone: ctx.config.timeZone });
    return {
      body: { user: result.user },
      cookies: [serializeCookie(SESSION_COOKIE, result.token, { secure: ctx.config.secureCookies })],
    };
  });

  r.post('/api/auth/logout', async (ctx) => {
    if (ctx.session) await logout(ctx.pool, ctx.session, ctx.ip);
    return { body: { ok: true }, cookies: [serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure: ctx.config.secureCookies })] };
  });

  r.get('/api/auth/me', async (ctx) => {
    const user = requireUser(ctx);
    const allBranches = can(user, 'branches.all');
    const branches = allBranches ? await listBranches(ctx.pool) : [{ id: user.branchId, name: user.branchName, active: true }];
    return {
      body: {
        user,
        branches,
        categories: await listCategories(ctx.pool),
        settings: await getSettings(ctx.pool),
        // Solo para pestañas abiertas con la versión 0.2, que leen los permisos de aquí.
        permissions: Object.fromEntries(PERMISSIONS.map((p) => [p, can(user, p)])),
        timeZone: ctx.config.timeZone,
        today: today(ctx),
        idleMinutes: ctx.config.sessionIdleMinutes,
        units: await listUnits(ctx.pool),
        entryReasons: ENTRY_REASONS,
        outputReasons: OUTPUT_REASONS,
      },
    };
  });

  r.get('/api/inventory', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    const settings = await getSettings(ctx.pool);
    const filters = {
      branchId,
      q: cleanText(ctx.query.get('q'), 200),
      categoryId: ctx.query.get('categoryId'),
      status: ctx.query.get('status') ?? 'all',
      includeInactive: ctx.query.get('includeInactive') === 'true' && can(user, 'products.edit'),
      sort: ctx.query.get('sort'),
      dir: ctx.query.get('dir'),
    };
    return { body: await listInventory(ctx.pool, filters, parsePage(ctx.query), settings, today(ctx)) };
  });

  r.get('/api/inventory/alerts', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    return { body: await inventoryAlerts(ctx.pool, branchId, await getSettings(ctx.pool), today(ctx)) };
  });

  r.get('/api/inventory/catalog', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    return { body: { items: await offlineCatalog(ctx.pool, branchId, await getSettings(ctx.pool), today(ctx)) } };
  });

  r.get('/api/products/:id', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    return { body: await getProduct(ctx.pool, ctx.params.id, branchId, await getSettings(ctx.pool), today(ctx)) };
  });

  r.get('/api/products/:id/finished-batches', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    return { body: await listFinishedBatches(ctx.pool, ctx.params.id, branchId, parsePage(ctx.query)) };
  });

  r.post('/api/products', async (ctx) => {
    const user = requirePermission(ctx, 'products.create');
    const body = await ctx.body();
    if (body.branches !== undefined) {
      requirePermission(ctx, 'branches.all');
      const result = await tx(ctx, (db) => createProductInBranches(db, user, body));
      return { status: result.duplicate ? 200 : 201, body: result };
    }
    if (can(user, 'branches.all') && !body.branchId) throw new ValidationError({ branchId: 'Seleccionar la sucursal del producto.' });
    const branchId = await writeBranchFor(ctx, user, body.branchId);
    const result = await tx(ctx, (db) => createProduct(db, user, branchId, body));
    return { status: result.duplicate ? 200 : 201, body: result };
  });

  // Copiar a otras sucursales es del administrador y el superadmin: son los únicos que ven todas.
  r.get('/api/products/:id/copy-targets', async (ctx) => {
    requirePermission(ctx, 'branches.all');
    const user = requirePermission(ctx, 'products.create');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    return { body: { items: await copyTargets(ctx.pool, ctx.params.id, branchId) } };
  });

  r.post('/api/products/:id/copy', async (ctx) => {
    requirePermission(ctx, 'branches.all');
    const user = requirePermission(ctx, 'products.create');
    const body = await ctx.body();
    const branchId = await branchFor(ctx, user, body.branchId);
    const result = await tx(ctx, (db) => copyProduct(db, user, branchId, ctx.params.id, body));
    return { status: result.duplicate ? 200 : 201, body: result };
  });

  r.put('/api/products/:id', async (ctx) => {
    const user = requirePermission(ctx, 'products.edit');
    const body = await ctx.body();
    const branchId = await writeBranchFor(ctx, user, body.branchId);
    await tx(ctx, (db) => updateProduct(db, user, branchId, ctx.params.id, body));
    return { body: { ok: true } };
  });

  r.post('/api/operations/entry', async (ctx) => {
    const actor = requireUser(ctx);
    const body = await withCurrentProductId(ctx.pool, actor, await ctx.body());
    const retried = await findOwnOperation(ctx.pool, actor, 'entry', body);
    if (retried) return { body: retried };
    const user = requirePermission(ctx, 'inventory.entry');
    const branchId = await writeBranchFor(ctx, user, body.branchId);
    const result = await tx(ctx, (db) => registerEntry(db, user, branchId, body, ctx.config.timeZone));
    return { status: result.duplicate ? 200 : 201, body: result };
  });

  r.post('/api/operations/output', async (ctx) => {
    const actor = requireUser(ctx);
    const body = await withCurrentProductId(ctx.pool, actor, await ctx.body());
    const retried = await findOwnOperation(ctx.pool, actor, 'output', body);
    if (retried) return { body: retried };
    const user = requirePermission(ctx, 'inventory.output');
    const branchId = await writeBranchFor(ctx, user, body.branchId);
    const result = await tx(ctx, (db) => registerOutput(db, user, branchId, body, today(ctx), ctx.config.timeZone));
    return { status: result.duplicate ? 200 : 201, body: result };
  });

  r.post('/api/operations/:id/void', async (ctx) => {
    const actor = requireUser(ctx);
    const body = await ctx.body();
    const retried = await findOwnOperation(ctx.pool, actor, 'void', body, ctx.params.id);
    if (retried) return { body: retried };
    const user = requirePermission(ctx, 'inventory.void');
    const result = await tx(ctx, (db) => voidOperation(db, user, ctx.params.id, body));
    return { status: result.duplicate ? 200 : 201, body: result };
  });

  // La corrección necesita conexión: se decide con la existencia actual, así que no pasa por la cola sin conexión.
  r.post('/api/operations/:id/correct', async (ctx) => {
    const actor = requireUser(ctx);
    const body = await ctx.body();
    const retried = await findOwnCorrection(ctx.pool, actor, ctx.params.id, body);
    if (retried) return { body: retried };
    const user = requirePermission(ctx, 'inventory.void');
    const result = await tx(ctx, (db) => correctOperation(db, user, ctx.params.id, body, today(ctx)));
    return { status: result.duplicate ? 200 : 201, body: result };
  });

  r.put('/api/batches/:id', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.entry');
    const body = await ctx.body();
    const branchId = await writeBranchFor(ctx, user, body.branchId);
    return { body: await tx(ctx, (db) => updateBatch(db, user, branchId, ctx.params.id, body)) };
  });

  const operationQuery = async (ctx, user) => ({
    branchId: await branchFor(ctx, user, ctx.query.get('branchId')),
    productId: ctx.query.get('productId'),
    kind: ctx.query.get('kind'),
    from: ctx.query.get('from'),
    to: ctx.query.get('to'),
    q: ctx.query.get('q') ?? '',
    reason: ctx.query.get('reason'),
    userId: ctx.query.get('userId'),
    timeZone: ctx.config.timeZone,
  });

  r.get('/api/operations', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    return { body: await listOperations(ctx.pool, await operationQuery(ctx, user), parsePage(ctx.query)) };
  });

  r.get('/api/operations/users', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    return { body: { items: await operationUsers(ctx.pool, branchId) } };
  });

  const expiringFilters = async (ctx, user) => ({
    branchId: await branchFor(ctx, user, ctx.query.get('branchId')),
    status: ctx.query.get('status') ?? 'soon',
    q: cleanText(ctx.query.get('q'), 100),
    categoryId: ctx.query.get('categoryId'),
  });

  r.get('/api/batches/expiring', async (ctx) => {
    const user = requirePermission(ctx, 'inventory.view');
    const filters = await expiringFilters(ctx, user);
    return { body: await listExpiringBatches(ctx.pool, filters, parsePage(ctx.query), await getSettings(ctx.pool), today(ctx)) };
  });

  r.get('/api/export/expiring.csv', async (ctx) => {
    const user = requirePermission(ctx, 'export.csv');
    const filters = await expiringFilters(ctx, user);
    const content = await expiringCsv(ctx.pool, filters, await getSettings(ctx.pool), today(ctx));
    return { csv: { filename: `lotes-por-vencer-${today(ctx)}.csv`, content } };
  });

  r.get('/api/export/inventory.csv', async (ctx) => {
    const user = requirePermission(ctx, 'export.csv');
    const branchId = await branchFor(ctx, user, ctx.query.get('branchId'));
    return { csv: { filename: `inventario-${today(ctx)}.csv`, content: await inventoryCsv(ctx.pool, branchId) } };
  });

  r.get('/api/export/operations.csv', async (ctx) => {
    const user = requirePermission(ctx, 'export.csv');
    const content = await operationsCsv(ctx.pool, await operationQuery(ctx, user));
    return { csv: { filename: `movimientos-${today(ctx)}.csv`, content } };
  });

  // Filtros de los reportes en la URL: branchId y categoryId vacíos cubren todas.
  const filtersOf = (ctx) => reportFilters(ctx.pool, { branchId: ctx.query.get('branchId'), categoryId: ctx.query.get('categoryId') });
  const periodOf = (ctx) => ({ from: ctx.query.get('from'), to: ctx.query.get('to'), timeZone: ctx.config.timeZone });

  r.get('/api/reports/inventory', async (ctx) => {
    requirePermission(ctx, 'reports.view');
    return { body: await inventoryReport(ctx.pool, await getSettings(ctx.pool), today(ctx), await filtersOf(ctx)) };
  });

  r.get('/api/reports/movements', async (ctx) => {
    requirePermission(ctx, 'reports.view');
    return { body: await movementsReport(ctx.pool, periodOf(ctx), await filtersOf(ctx)) };
  });

  r.get('/api/reports/products', async (ctx) => {
    requirePermission(ctx, 'reports.view');
    const options = { ...periodOf(ctx), q: cleanText(ctx.query.get('q'), 100) };
    return { body: await productsReport(ctx.pool, options, await filtersOf(ctx), parsePage(ctx.query)) };
  });

  r.get('/api/users', async (ctx) => {
    requirePermission(ctx, 'users.manage');
    return { body: await listUsers(ctx.pool, parsePage(ctx.query), { q: cleanText(ctx.query.get('q'), 100) }) };
  });
  r.post('/api/users', async (ctx) => {
    const user = requirePermission(ctx, 'users.manage');
    const body = await ctx.body();
    return { status: 201, body: await tx(ctx, (db) => createUser(db, user, body)) };
  });
  r.put('/api/users/:id', async (ctx) => {
    const user = requirePermission(ctx, 'users.manage');
    const body = await ctx.body();
    return { body: await tx(ctx, (db) => updateUser(db, user, ctx.params.id, body)) };
  });
  r.post('/api/users/:id/password', async (ctx) => {
    const user = requirePermission(ctx, 'users.manage');
    const body = await ctx.body();
    await tx(ctx, (db) => setPassword(db, user, ctx.params.id, body.password));
    return { body: { ok: true } };
  });

  r.get('/api/branches', async (ctx) => {
    requirePermission(ctx, 'settings.manage');
    return { body: await listBranchesPage(ctx.pool, parsePage(ctx.query)) };
  });
  r.post('/api/branches', async (ctx) => {
    const user = requirePermission(ctx, 'settings.manage');
    const body = await ctx.body();
    return { status: 201, body: await tx(ctx, (db) => createBranch(db, user, body)) };
  });
  r.put('/api/branches/:id', async (ctx) => {
    const user = requirePermission(ctx, 'settings.manage');
    const body = await ctx.body();
    return { body: await tx(ctx, (db) => updateBranch(db, user, ctx.params.id, body)) };
  });

  r.post('/api/categories', async (ctx) => {
    const user = requirePermission(ctx, 'catalog.manage');
    const body = await ctx.body();
    return { status: 201, body: await tx(ctx, (db) => createCategory(db, user, body)) };
  });
  r.get('/api/categories', async (ctx) => {
    requirePermission(ctx, 'catalog.manage');
    return { body: await listCategoriesPage(ctx.pool, parsePage(ctx.query)) };
  });
  r.put('/api/categories/:id', async (ctx) => {
    const user = requirePermission(ctx, 'catalog.manage');
    const body = await ctx.body();
    return { body: await tx(ctx, (db) => updateCategory(db, user, ctx.params.id, body)) };
  });
  r.get('/api/units', async (ctx) => {
    requirePermission(ctx, 'catalog.manage');
    return { body: await listUnitsPage(ctx.pool, parsePage(ctx.query)) };
  });
  r.put('/api/units/:id', async (ctx) => {
    const user = requirePermission(ctx, 'catalog.manage');
    const body = await ctx.body();
    return { body: await tx(ctx, (db) => updateUnit(db, user, ctx.params.id, body)) };
  });
  r.post('/api/units', async (ctx) => {
    const user = requirePermission(ctx, 'catalog.manage');
    const body = await ctx.body();
    return { status: 201, body: await tx(ctx, (db) => createUnit(db, user, body)) };
  });

  r.put('/api/settings', async (ctx) => {
    const user = requirePermission(ctx, 'settings.manage');
    const body = await ctx.body();
    return { body: await tx(ctx, (db) => updateSettings(db, user, body)) };
  });

  r.get('/api/audit', async (ctx) => {
    requirePermission(ctx, 'audit.view');
    return { body: await listAudit(ctx.pool, parsePage(ctx.query)) };
  });

  r.get('/api/designs', async (ctx) => {
    requirePermission(ctx, 'designs.view');
    return { body: { items: await listDesigns() } };
  });

  // Lo abren el marco de la sección Diseños y la pestaña aparte, que piden HTML: un error se ve como una página legible.
  r.get('/api/designs/:id', async (ctx) => {
    const wantsHtml = /\btext\/html\b/.test(ctx.headers.accept ?? '');
    try {
      requirePermission(ctx, 'designs.view');
      const html = await readDesign(ctx.params.id);
      if (!html) throw new HttpError(404, 'Ese diseño no está disponible.', { code: 'not_found' });
      return { designHtml: html };
    } catch (error) {
      if (!wantsHtml) throw error;
      if (error instanceof HttpError) return { status: error.status, designHtml: designErrorPage(error.message) };
      logEvent('error', 'request_failed', {
        method: 'GET',
        path: `/api/designs/${ctx.params.id}`,
        user: ctx.session?.user.username ?? null,
        error: error.message,
        stack: error.stack,
      });
      return { status: 500, designHtml: designErrorPage('No se pudo cargar el diseño. Volver a intentar en un momento.') };
    }
  });

  r.post('/api/client-errors', async (ctx) => {
    const body = await ctx.body();
    logEvent('error', 'client_error', {
      user: ctx.session?.user.username ?? null,
      screen: cleanText(body.screen, 200),
      error: cleanText(body.message, 1000),
      stack: cleanText(body.stack, 4000),
    });
    return { status: 204 };
  });

  return r;
}

function decodePath(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return '/';
  }
}

async function serveStatic(req, res, pathname) {
  if (pathname === `/${SERVICE_WORKER_FILE}`) {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': CONTENT_TYPES['.js'], 'Cache-Control': 'no-cache' });
    return res.end(await serviceWorkerSource(PUBLIC_DIR));
  }
  const relative = normalize(decodePath(pathname)).replace(/^([/\\])+/, '');
  let file = join(PUBLIC_DIR, relative);
  if (!file.startsWith(PUBLIC_DIR)) file = join(PUBLIC_DIR, 'index.html');
  let info = await stat(file).catch(() => null);
  if (!info || info.isDirectory() || !CONTENT_TYPES[extname(file)]) {
    file = join(PUBLIC_DIR, 'index.html');
    info = await stat(file);
  }
  // ETag débil porque Nginx convierte los fuertes en débiles al comprimir con gzip.
  const etag = `W/"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
  const headers = { ...SECURITY_HEADERS, 'Content-Type': CONTENT_TYPES[extname(file)], 'Cache-Control': 'no-cache', ETag: etag };
  const known = (req.headers['if-none-match'] ?? '').split(',').map((tag) => tag.trim());
  if (known.includes(etag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, headers);
  res.end(await readFile(file));
}

// Rechaza peticiones de escritura que vengan de otro sitio. Nginx pasa el Host
// original; X-Forwarded-Host no se usa porque lo puede escribir cualquiera.
function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return;
  let originHost = null;
  try {
    originHost = new URL(origin).host;
  } catch {
    // "Origin: null" y valores mal formados se rechazan igual que otro sitio.
  }
  if (originHost !== req.headers.host) throw new HttpError(403, 'Petición rechazada.', { code: 'bad_origin' });
}

// La pestaña envía el usuario que cree tener. La cookie es una sola para todo el navegador: si en
// otra pestaña se entró con otro usuario, lo que esta pestaña envíe quedaría a nombre de ese otro.
function checkExpectedUser(req, pathname, session) {
  const expected = req.headers['x-user-id'];
  if (!expected || !session || pathname === '/api/auth/login' || pathname === '/api/auth/logout' || expected === session.user.id) return;
  throw new HttpError(409, 'En este navegador se entró con otro usuario. Iniciar sesión de nuevo para seguir.', {
    code: 'user_changed',
  });
}

export function createApp({ pool, config }) {
  const router = buildRoutes();
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Método no permitido.' });
      return serveStatic(req, res, url.pathname).catch((error) => {
        logEvent('error', 'static_error', { path: url.pathname, error: error.message });
        sendJson(res, 500, { error: 'No se pudo cargar la página.' });
      });
    }
    // X-Real-IP se acepta tal cual porque la app solo escucha en 127.0.0.1 y nginx lo reescribe siempre.
    const ip = req.headers['x-real-ip'] ?? req.socket.remoteAddress;
    let ctx;
    try {
      if (req.method !== 'GET') checkOrigin(req);
      const cookies = parseCookies(req.headers.cookie);
      const session = await resolveSession(pool, cookies[SESSION_COOKIE], { idleMinutes: config.sessionIdleMinutes });
      checkExpectedUser(req, url.pathname, session);
      ctx = { pool, config, session, ip, headers: req.headers, query: url.searchParams, params: {}, body: () => readJson(req) };
      const { handler, params, pathMatched } = router.match(req.method, url.pathname);
      if (!handler) {
        throw pathMatched ? new HttpError(405, 'Método no permitido.') : new HttpError(404, 'La ruta no existe.', { code: 'not_found' });
      }
      ctx.params = params;
      const result = await handler(ctx);
      if (result.csv) return sendCsv(res, result.csv.filename, result.csv.content);
      if (result.designHtml) {
        res.writeHead(result.status ?? 200, { ...DESIGN_HEADERS, 'Content-Type': CONTENT_TYPES['.html'] });
        return res.end(result.designHtml);
      }
      const headers = result.cookies ? { 'Set-Cookie': result.cookies } : {};
      if (result.status === 204) {
        res.writeHead(204, headers);
        return res.end();
      }
      return sendJson(res, result.status ?? 200, result.body, headers);
    } catch (error) {
      if (error instanceof ValidationError) {
        return sendJson(res, 422, { error: error.message, code: 'validation', fields: error.fields });
      }
      if (error.code === '23505' && error.constraint === 'operations_pkey') {
        return sendJson(res, 409, {
          error: 'Esta operación ya se registró. Recargar la pantalla para ver el estado actual.',
          code: 'conflict',
        });
      }
      if (error instanceof HttpError) {
        return sendJson(res, error.status, { error: error.message, code: error.code, fields: error.fields });
      }
      logEvent('error', 'request_failed', {
        method: req.method,
        path: url.pathname,
        user: ctx?.session?.user.username ?? null,
        error: error.message,
        stack: error.stack,
      });
      return sendJson(res, 500, { error: 'No se pudo completar la acción. Volver a intentar en un momento.', code: 'server_error' });
    }
  };
}
