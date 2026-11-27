import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { api, launchTemp, readDb } from '../e2e/helpers.js';
import { PRINT_FAILED, printerMissing } from '../../src/main/tickets.js';

// Corre en el CI de Windows, con una impresora virtual que Windows instala antes (ver .github/workflows/app-escritorio.yml):
// el controlador Microsoft Print To PDF con un puerto que escribe el PDF en VETCASTRO_VIRTUAL_PRINTER_FILE.
const PRINTER = process.env.VETCASTRO_VIRTUAL_PRINTER?.trim();
const OUTPUT = process.env.VETCASTRO_VIRTUAL_PRINTER_FILE?.trim();

function powershell(command) {
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { stdio: 'inherit' });
}

async function waitForPdf() {
  for (let i = 0; i < 150; i += 1) {
    if (fs.existsSync(OUTPUT) && fs.statSync(OUTPUT).size > 0) {
      const head = fs.readFileSync(OUTPUT).subarray(0, 5).toString('latin1');
      if (head === '%PDF-') return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return false;
}

test(
  'el ticket sale en una impresora instalada en Windows y, si la desconectan, la venta queda guardada',
  { timeout: 180000 },
  async (t) => {
    assert.ok(
      PRINTER && OUTPUT,
      'Falta la impresora virtual: correr esta prueba con VETCASTRO_VIRTUAL_PRINTER y VETCASTRO_VIRTUAL_PRINTER_FILE.',
    );
    assert.equal(process.platform, 'win32', 'La impresora virtual es de Windows.');
    // launchTemp cierra la app antes de borrar la carpeta, así un fallo no queda tapado por el archivo abierto en Windows.
    const { page, dataDir } = await launchTemp(t, { user: 'cajero' });

    const { printers } = await api(page, 'printer.list');
    assert.ok(
      printers.some((p) => p.name === PRINTER),
      `Windows no lista ${PRINTER}: ${printers.map((p) => p.name).join(', ')}`,
    );
    const category = await api(page, 'categories.create', { name: 'Medicinas' });
    const unit = await api(page, 'units.create', { name: 'pastilla' });
    const item = await api(page, 'products.create', {
      code: 'MED-001',
      name: 'Meloxicam 15 mg',
      categoryId: category.id,
      unitId: unit.id,
      allowsFraction: false,
      tracksExpiry: false,
      costCents: 150,
      priceCents: 300,
    });
    await api(page, 'inventory.entry', { id: crypto.randomUUID(), itemId: item.id, quantityMilli: 10000, unitCostCents: 150 });
    const { sale } = await api(page, 'sales.create', {
      id: crypto.randomUUID(),
      lines: [{ itemId: item.id, saleUnitId: null, quantityMilli: 2000, priceCents: 300, discount: null }],
      totalDiscount: null,
      payments: [{ method: 'cash', amountCents: 600 }],
      cashReceivedCents: 1000,
    });

    for (const width of [80, 58]) {
      fs.rmSync(OUTPUT, { force: true });
      await api(page, 'printer.update', { printerName: PRINTER, ticketWidthMm: width });
      assert.deepEqual(await api(page, 'tickets.print', { saleId: sale.id, whenConfigured: true }), { printed: true });
      assert.ok(await waitForPdf(), `La impresora virtual no dejó el ticket de ${width} mm en ${OUTPUT}`);
    }
    fs.rmSync(OUTPUT, { force: true });
    assert.deepEqual(await api(page, 'printer.test'), { printed: true });
    assert.ok(await waitForPdf(), 'La impresora virtual no dejó el ticket de prueba');

    // Se desconecta la impresora con la app abierta: la reimpresión avisa y la venta no cambia.
    powershell(`Remove-Printer -Name '${PRINTER}'`);
    t.after(() =>
      powershell(
        `if (-not (Get-Printer -Name '${PRINTER}' -ErrorAction SilentlyContinue)) { Add-Printer -Name '${PRINTER}' -DriverName 'Microsoft Print To PDF' -PortName '${OUTPUT}' }`,
      ),
    );
    const missing = await page.evaluate((id) => window.api.call('tickets.print', { saleId: id, reprint: true }), sale.id);
    assert.equal(missing.ok, false);
    assert.ok([printerMissing(PRINTER), PRINT_FAILED].includes(missing.message), missing.message);
    assert.equal(readDb(dataDir, 'SELECT count(*) AS n FROM sales')[0].n, 1);
    assert.equal((await api(page, 'sales.get', { id: sale.id })).status, 'active');

    // Al volver a conectarla, la reimpresión sale.
    powershell(`Add-Printer -Name '${PRINTER}' -DriverName 'Microsoft Print To PDF' -PortName '${OUTPUT}'`);
    fs.rmSync(OUTPUT, { force: true });
    assert.deepEqual(await api(page, 'tickets.print', { saleId: sale.id, reprint: true }), { printed: true });
    assert.ok(await waitForPdf(), 'La reimpresión no salió en la impresora virtual');
  },
);
