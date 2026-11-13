// Datos de ejemplo de los bocetos. Ninguno es del cliente: sirven para ver cómo se llena cada pantalla.
// Dinero en centavos y cantidades en milésimas de la unidad base, igual que en la app (RD-26).
import { addDays, fromIso, toIso } from '../../../inventario-temporal/public/js/shared/calendar.js';
import { todayLocal } from '../../../inventario-temporal/public/js/shared/format.js';

export const TODAY = todayLocal();
export const inDays = (days) => toIso(addDays(fromIso(TODAY), days));

export const settings = {
  branch: 'Sucursal Principal',
  yellowDays: 90,
  redDays: 30,
  minQty: 5000,
  cashFund: 100000,
  ticketWidth: 80,
};

export const CATEGORIES = ['Medicinas', 'Vacunas', 'Alimento', 'Accesorios'];

const unit = (key, label, factor, price) => ({ key, label, factor, price });
const lot = (code, expiresOn, qty, cost) => ({ code, expiresOn, qty, cost });

export const items = [
  {
    id: 'p1',
    kind: 'product',
    code: 'MED-001',
    name: 'Ivermectina 1 % frasco 50 ml',
    category: 'Medicinas',
    baseUnit: 'frasco',
    expires: true,
    saleUnits: [unit('frasco', 'Frasco', 1000, 18500)],
    lots: [lot('L-2309', inDays(-4), 2000, 11000), lot('L-2401', inDays(22), 3000, 11500), lot('L-2412', inDays(210), 12000, 12000)],
  },
  {
    id: 'p2',
    kind: 'product',
    code: 'MED-014',
    name: 'Meloxicam 15 mg',
    category: 'Medicinas',
    baseUnit: 'pastilla',
    expires: true,
    saleUnits: [unit('caja', 'Caja de 30 pastillas', 30000, 45000), unit('pastilla', 'Pastilla', 1000, 1800)],
    lots: [lot('M-118', inDays(75), 47000, 1100)],
  },
  {
    id: 'p3',
    kind: 'product',
    code: 'VAC-003',
    name: 'Vacuna triple felina, dosis',
    category: 'Vacunas',
    baseUnit: 'dosis',
    expires: true,
    saleUnits: [unit('dosis', 'Dosis', 1000, 32000)],
    lots: [lot('V-77', inDays(140), 8000, 21000)],
  },
  {
    id: 'p4',
    kind: 'product',
    code: 'VAC-010',
    name: 'Vacuna antirrábica, dosis',
    category: 'Vacunas',
    baseUnit: 'dosis',
    expires: true,
    saleUnits: [unit('dosis', 'Dosis', 1000, 25000)],
    lots: [lot('R-31', inDays(55), 4000, 15000)],
  },
  {
    id: 'p5',
    kind: 'product',
    code: 'ALI-002',
    name: 'Alimento para perro adulto, saco 40 lb',
    category: 'Alimento',
    baseUnit: 'libra',
    expires: true,
    saleUnits: [unit('saco', 'Saco de 40 lb', 40000, 120000), unit('libra', 'Libra', 1000, 3500)],
    lots: [lot('A-0912', inDays(160), 97500, 2600)],
  },
  {
    id: 'p6',
    kind: 'product',
    code: 'ALI-007',
    name: 'Concentrado para ganado, saco 100 lb',
    category: 'Alimento',
    baseUnit: 'libra',
    expires: false,
    saleUnits: [unit('saco', 'Saco de 100 lb', 100000, 95000), unit('libra', 'Libra', 1000, 1100)],
    lots: [lot('', null, 3500, 780)],
  },
  {
    id: 'p7',
    kind: 'product',
    code: 'ACC-021',
    name: 'Collar antipulgas para perro',
    category: 'Accesorios',
    baseUnit: 'unidad',
    expires: false,
    saleUnits: [unit('unidad', 'Unidad', 1000, 22000)],
    lots: [lot('', null, 0, 14000)],
  },
  {
    id: 'p8',
    kind: 'product',
    code: 'ACC-030',
    name: 'Jeringa desechable 5 ml',
    category: 'Accesorios',
    baseUnit: 'unidad',
    expires: false,
    saleUnits: [unit('unidad', 'Unidad', 1000, 800)],
    lots: [lot('', null, 140000, 350)],
  },
  {
    id: 'p9',
    kind: 'product',
    code: 'MED-022',
    name: 'Desparasitante oral, frasco 100 ml',
    category: 'Medicinas',
    baseUnit: 'frasco',
    expires: true,
    saleUnits: [unit('frasco', 'Frasco', 1000, 15000)],
    lots: [lot('D-55', inDays(320), 9000, 9000)],
  },
  { id: 's1', kind: 'service', code: 'SER-001', name: 'Consulta', price: 50000 },
  { id: 's2', kind: 'service', code: 'SER-002', name: 'Baño', price: 55000 },
  { id: 's3', kind: 'service', code: 'SER-003', name: 'Cirugía', price: 250000 },
  { id: 's4', kind: 'service', code: 'SER-004', name: 'Servicio de campo', price: 80000 },
];

export const customers = [
  { id: 'c1', name: 'Cliente de ejemplo 1', identity: '0801-1980-00001', limit: 500000 },
  { id: 'c2', name: 'Cliente de ejemplo 2', identity: '0801-1975-00002', limit: 300000 },
  { id: 'c3', name: 'Cliente de ejemplo 3', identity: '', limit: 100000 },
];

export const users = { cajero: 'Cajero de ejemplo', administrador: 'Administrador de ejemplo' };

// Usuarios de la sucursal que ve el administrador. El superadmin y Soporte técnico no aparecen (propuesta, sección 5).
export const branchUsers = [
  { username: 'cajero1', name: users.cajero, role: 'cajero', active: true },
  { username: 'admin', name: users.administrador, role: 'administrador', active: true },
  { username: 'cajero2', name: 'Cajero de ejemplo 2', role: 'cajero', active: false },
];

const at = (days, time) => `${inDays(days)} ${time}`;

// Ventas ya registradas. credit es lo que quedó a crédito.
export const sales = [
  {
    number: 'P-000118',
    at: at(-2, '09:12'),
    user: users.cajero,
    lines: [{ itemId: 'p5', unitKey: 'saco', qty: 1000, price: 120000, discount: 0 }],
    payments: [{ method: 'Efectivo', amount: 120000 }],
    customerId: null,
    credit: 0,
    status: 'activa',
  },
  {
    number: 'P-000119',
    at: at(-2, '15:40'),
    user: users.cajero,
    lines: [
      { itemId: 's4', qty: 1000, price: 90000, discount: 0, suggested: 80000 },
      { itemId: 'p1', unitKey: 'frasco', qty: 2000, price: 18500, discount: 0 },
    ],
    payments: [{ method: 'Efectivo', amount: 50000 }],
    customerId: 'c1',
    credit: 77000,
    status: 'activa',
  },
  {
    number: 'P-000120',
    at: at(-1, '07:50'),
    user: users.cajero,
    lines: [{ itemId: 'p6', unitKey: 'saco', qty: 2000, price: 95000, discount: 0 }],
    payments: [],
    customerId: 'c2',
    credit: 190000,
    status: 'activa',
  },
  {
    number: 'P-000121',
    at: at(-1, '08:31'),
    user: users.cajero,
    lines: [
      { itemId: 's1', qty: 1000, price: 50000, discount: 0, suggested: 50000 },
      { itemId: 'p4', unitKey: 'dosis', qty: 1000, price: 25000, discount: 0 },
    ],
    payments: [
      { method: 'Efectivo', amount: 40000 },
      { method: 'Transferencia', amount: 35000 },
    ],
    customerId: null,
    credit: 0,
    status: 'activa',
  },
  {
    number: 'P-000122',
    at: at(-1, '09:50'),
    user: users.cajero,
    lines: [{ itemId: 'p2', unitKey: 'pastilla', qty: 10000, price: 1800, discount: 1800 }],
    payments: [{ method: 'Tarjeta', amount: 16200 }],
    customerId: null,
    credit: 0,
    status: 'activa',
  },
  {
    number: 'P-000123',
    at: at(-1, '10:20'),
    user: users.cajero,
    lines: [{ itemId: 'p8', unitKey: 'unidad', qty: 5000, price: 800, discount: 0 }],
    payments: [{ method: 'Efectivo', amount: 4000 }],
    customerId: null,
    credit: 0,
    status: 'anulada',
    voidReason: 'Se registró dos veces',
  },
];

export const creditPayments = [{ customerId: 'c1', at: at(-1, '16:10'), amount: 20000, payments: [{ method: 'Efectivo', amount: 20000 }] }];

export const cashWithdrawals = [{ at: at(-1, '09:05'), amount: 15000, reason: 'Agua purificada para la sucursal', user: users.cajero }];

export const adjustments = [{ at: at(-2, '17:30'), itemId: 'p9', reason: 'Dañado', qty: 1000, cost: 9000, user: users.cajero }];

export const closings = [
  { date: inDays(-2), expected: 290000, counted: 290000, user: users.cajero, reopened: false },
  { date: inDays(-1), expected: 145000, counted: 140000, user: users.cajero, reopened: false },
];
