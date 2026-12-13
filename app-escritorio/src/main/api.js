import { getBranchSettings, getSettings, getTestMode, setTestMode, setTheme, updateBranchSettings } from './settings.js';
import { auditFilterOptions, listAudit } from './audit.js';
import { toResponse } from './errors.js';
import { runSetup, setupNeeded } from './auth/sessions.js';
import { createCatalogEntry, listCatalog, renameCatalogEntry, setCatalogEntryActive } from './catalog.js';
import {
  createProduct,
  createSaleUnit,
  getProduct,
  listProducts,
  productOptions,
  setProductActive,
  setSaleUnitActive,
  updateProduct,
  updateSaleUnit,
} from './items.js';
import {
  getInventoryItem,
  inventoryAlertSummary,
  listInventory,
  listKardex,
  registerAdjustment,
  registerEntries,
  registerEntry,
  voidOperation,
} from './inventory.js';
import { getSale, listSales, registerReturn, registerSale, salesSummary, searchSellable, voidSale } from './sales.js';
import {
  createCustomer,
  getCreditPayment,
  getCustomer,
  listCustomerHistory,
  listCustomers,
  registerCreditPayment,
  searchCustomers,
  setCustomerActive,
  updateCustomer,
  voidCreditPayment,
} from './credit.js';
import { createService, listServices, setServiceActive, updateService } from './services.js';
import {
  closeCash,
  getCashSession,
  getCashStatus,
  listCashSessions,
  openCash,
  registerWithdrawal,
  reopenCash,
  voidWithdrawal,
} from './cash.js';
import { createUser, listUsers, resetPassword, setUserActive, updateUser } from './users.js';
import { getReport } from './reports.js';
import { downloadReport } from './report-download.js';
import { getPrinterSettings, listPrinters, printSaleTicket, printTestTicket, updatePrinterSettings } from './tickets.js';

// Sin impresora conectada a la app (las pruebas que no la usan): Windows no tiene ninguna instalada.
const NO_PRINTERS = {
  list: async () => [],
  print: async () => {
    throw new Error('Sin impresoras');
  },
};

// Sin diálogo para guardar (las pruebas que no descargan reportes).
const NO_REPORT_FILES = {
  chooseSavePath: async () => {
    throw new Error('Sin diálogo para guardar');
  },
  renderPdf: async () => {
    throw new Error('Sin conversión a PDF');
  },
};

function text(value) {
  return typeof value === 'string' ? value : null;
}

// Sin respaldo externo conectado a la app (las pruebas que no lo usan).
const NO_CLOUD = { requestPackage: () => {} };

function cloud(cloudBackup) {
  if (!cloudBackup.status) throw new Error('El respaldo externo no está disponible en esta computadora');
  return cloudBackup;
}

// access dice quién puede pedir cada función, y la capa de datos lo revisa antes de correrla (RD-32):
// 'public' sin sesión, 'session' con sesión aunque falte cambiar la clave, o el nombre de un permiso.
export function createApi({
  db,
  version,
  logError,
  sessions,
  printer = NO_PRINTERS,
  reportFiles = NO_REPORT_FILES,
  cloudBackup = NO_CLOUD,
  now = () => new Date(),
}) {
  const clock = { now };
  const printing = { printer, logError, now };
  const downloads = { files: reportFiles, logError, now, state: { running: false } };
  // Categorías y unidades: todos las consultan; el cajero y el administrador las cambian (RD-32).
  const catalogHandlers = (kind, plural) => ({
    [`${plural}.list`]: { access: 'business.view', run: (args) => listCatalog(db, kind, args) },
    [`${plural}.create`]: { access: 'products.manage', run: (args, user) => createCatalogEntry(db, kind, user, args, clock) },
    [`${plural}.rename`]: { access: 'products.manage', run: (args, user) => renameCatalogEntry(db, kind, user, args, clock) },
    [`${plural}.setActive`]: { access: 'products.manage', run: (args, user) => setCatalogEntryActive(db, kind, user, args, clock) },
  });
  const handlers = {
    'app.info': { access: 'public', run: () => ({ version }) },
    'settings.get': { access: 'public', run: () => getSettings(db) },
    // El tema es de la computadora, no de cada usuario, y no toca datos del negocio: no pide sesión.
    'settings.setTheme': { access: 'public', run: (args) => setTheme(db, args?.theme) },
    // Errores de la pantalla: el detalle va al log y la pantalla muestra un mensaje simple (RD-35).
    'errors.report': {
      access: 'public',
      run: (args) => {
        const error = { message: text(args?.message) ?? 'Error sin mensaje', stack: text(args?.stack) };
        logError({ source: 'renderer', screen: text(args?.screen), userId: sessions.currentUserId(), error });
        return null;
      },
    },
    'setup.status': { access: 'public', run: () => ({ needed: setupNeeded(db) }) },
    'setup.run': { access: 'public', run: (args) => runSetup(db, args) },
    'session.status': { access: 'public', run: () => sessions.status() },
    'session.login': { access: 'public', run: (args) => sessions.login(args) },
    'session.logout': { access: 'public', run: () => sessions.logout() },
    'session.touch': { access: 'public', run: () => sessions.touch() },
    'session.changePassword': { access: 'session', run: (args) => sessions.changePassword(args) },
    'settings.branch': { access: 'settings.manage', run: () => getBranchSettings(db) },
    'settings.update': { access: 'settings.manage', run: (args, user) => updateBranchSettings(db, user, args, clock) },
    'settings.testMode': { access: 'tools.technical', run: () => getTestMode(db) },
    'settings.setTestMode': { access: 'tools.technical', run: (args) => setTestMode(db, args, clock) },
    'audit.list': { access: 'audit.view', run: (args) => listAudit(db, args) },
    'audit.options': { access: 'audit.view', run: () => auditFilterOptions(db) },
    'users.list': { access: 'users.view', run: (args) => listUsers(db, args, clock) },
    'users.create': { access: 'users.manage', run: (args, user, recheck) => createUser(db, user, args, { ...clock, recheck }) },
    'users.update': { access: 'users.manage', run: (args, user) => updateUser(db, user, args, clock) },
    'users.setActive': { access: 'users.manage', run: (args, user) => setUserActive(db, user, args, clock) },
    'users.resetPassword': {
      access: 'users.manage',
      run: (args, user, recheck) => resetPassword(db, user, args, { ...clock, recheck }),
    },
    ...catalogHandlers('category', 'categories'),
    ...catalogHandlers('unit', 'units'),
    'products.list': { access: 'business.view', run: (args) => listProducts(db, args) },
    'products.get': { access: 'business.view', run: (args) => getProduct(db, args) },
    'products.options': { access: 'business.view', run: (args) => productOptions(db, args) },
    'products.create': { access: 'products.manage', run: (args, user) => createProduct(db, user, args, clock) },
    'products.update': { access: 'products.manage', run: (args, user) => updateProduct(db, user, args, clock) },
    'products.setActive': { access: 'products.manage', run: (args, user) => setProductActive(db, user, args, clock) },
    'saleUnits.create': { access: 'products.manage', run: (args, user) => createSaleUnit(db, user, args, clock) },
    'saleUnits.update': { access: 'products.manage', run: (args, user) => updateSaleUnit(db, user, args, clock) },
    'saleUnits.setActive': { access: 'products.manage', run: (args, user) => setSaleUnitActive(db, user, args, clock) },
    'services.list': { access: 'business.view', run: (args) => listServices(db, args) },
    'services.create': { access: 'products.manage', run: (args, user) => createService(db, user, args, clock) },
    'services.update': { access: 'products.manage', run: (args, user) => updateService(db, user, args, clock) },
    'services.setActive': { access: 'products.manage', run: (args, user) => setServiceActive(db, user, args, clock) },
    'inventory.list': { access: 'business.view', run: (args) => listInventory(db, args, clock) },
    'inventory.get': { access: 'business.view', run: (args) => getInventoryItem(db, args, clock) },
    'inventory.summary': { access: 'business.view', run: (args) => inventoryAlertSummary(db, args, clock) },
    'inventory.kardex': { access: 'business.view', run: (args) => listKardex(db, args) },
    'inventory.entry': { access: 'inventory.entry', run: (args, user) => registerEntry(db, user, args, clock) },
    'inventory.entries': { access: 'inventory.entry', run: (args, user) => registerEntries(db, user, args, clock) },
    'inventory.adjust': { access: 'inventory.adjust', run: (args, user) => registerAdjustment(db, user, args, clock) },
    'inventory.void': { access: 'inventory.void', run: (args, user) => voidOperation(db, user, args, clock) },
    'sales.search': { access: 'business.view', run: (args) => searchSellable(db, args, clock) },
    'sales.list': { access: 'business.view', run: (args) => listSales(db, args) },
    'sales.get': { access: 'business.view', run: (args) => getSale(db, args) },
    'sales.summary': { access: 'business.view', run: (args) => salesSummary(db, args, clock) },
    'sales.create': { access: 'sales.create', run: (args, user) => registerSale(db, user, args, clock) },
    'sales.void': { access: 'sales.void', run: (args, user) => voidSale(db, user, args, clock) },
    'sales.return': { access: 'sales.return', run: (args, user) => registerReturn(db, user, args, clock) },
    'customers.list': { access: 'business.view', run: (args) => listCustomers(db, args) },
    'customers.search': { access: 'business.view', run: (args) => searchCustomers(db, args) },
    'customers.get': { access: 'business.view', run: (args) => getCustomer(db, args) },
    'customers.history': { access: 'business.view', run: (args) => listCustomerHistory(db, args) },
    'customers.create': { access: 'customers.manage', run: (args, user) => createCustomer(db, user, args, clock) },
    'customers.update': { access: 'customers.manage', run: (args, user) => updateCustomer(db, user, args, clock) },
    'customers.setActive': { access: 'customers.manage', run: (args, user) => setCustomerActive(db, user, args, clock) },
    'credit.payment': { access: 'business.view', run: (args) => getCreditPayment(db, args) },
    'credit.pay': { access: 'credit.pay', run: (args, user) => registerCreditPayment(db, user, args, clock) },
    'credit.voidPayment': { access: 'credit.pay', run: (args, user) => voidCreditPayment(db, user, args, clock) },
    'cash.status': { access: 'business.view', run: (args) => getCashStatus(db, args, clock) },
    'cash.list': { access: 'business.view', run: (args) => listCashSessions(db, args, clock) },
    'cash.get': { access: 'business.view', run: (args) => getCashSession(db, args, clock) },
    'cash.open': { access: 'cash.open', run: (args, user) => openCash(db, user, args, clock) },
    'cash.withdraw': { access: 'cash.withdraw', run: (args, user) => registerWithdrawal(db, user, args, clock) },
    'cash.voidWithdrawal': { access: 'cash.withdraw', run: (args, user) => voidWithdrawal(db, user, args, clock) },
    'cash.close': {
      access: 'cash.close',
      run: (args, user) => {
        const result = closeCash(db, user, args, clock);
        // Plan, sección 5: después de cada cierre de caja se arma un paquete de cambios.
        cloudBackup.requestPackage();
        return result;
      },
    },
    'cash.reopen': { access: 'cash.reopen', run: (args, user) => reopenCash(db, user, args, clock) },
    'printer.get': { access: 'printer.manage', run: () => getPrinterSettings(db) },
    'printer.list': { access: 'printer.manage', run: () => listPrinters(printing) },
    'printer.update': {
      access: 'printer.manage',
      run: (args, user, recheck) => updatePrinterSettings(db, user, args, { ...printing, recheck }),
    },
    'printer.test': { access: 'printer.manage', run: (_args, user) => printTestTicket(db, user, printing) },
    'tickets.print': { access: 'tickets.print', run: (args) => printSaleTicket(db, args, printing) },
    // Respaldo externo: solo el superadmin (plan, sección 5). Por la excepción a RD-33, no deja auditoría.
    'cloud.status': { access: 'tools.technical', run: () => cloud(cloudBackup).status() },
    'cloud.connect': { access: 'tools.technical', run: (args) => cloud(cloudBackup).connect(args) },
    'cloud.cancelConnect': { access: 'tools.technical', run: () => cloud(cloudBackup).cancelConnect() },
    'cloud.setRateLimit': { access: 'tools.technical', run: (args) => cloud(cloudBackup).setRateLimit(args) },
    'cloud.uploadNow': { access: 'tools.technical', run: () => cloud(cloudBackup).uploadNow() },
    'reports.get': { access: 'reports.view', run: (args) => getReport(db, args, clock) },
    'reports.download': {
      access: 'reports.view',
      run: (args, _user, recheck) => downloadReport(db, args, { ...downloads, recheck }),
    },
  };

  return {
    names: () => Object.keys(handlers),
    accessOf: (name) => handlers[name]?.access ?? null,
    call(name, args, { screen = null } = {}) {
      return toResponse(
        () => {
          if (!Object.hasOwn(handlers, name)) throw new TypeError(`Función desconocida: ${String(name)}`);
          const { access, run } = handlers[name];
          let user = null;
          if (access === 'session') user = sessions.authorize({ allowPendingPassword: true });
          else if (access !== 'public') user = sessions.authorize({ permission: access });
          // recheck: para las funciones que esperan antes de guardar, vuelve a revisar la sesión y el permiso.
          const recheck = () => sessions.authorizeAgain(user, { permission: access });
          return run(args ?? {}, user, recheck);
        },
        { logError, screen, userId: sessions.currentUserId() },
      );
    },
  };
}
