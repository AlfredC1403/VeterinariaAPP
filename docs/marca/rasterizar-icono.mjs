// Genera los PNG y el icono.ico de la app de escritorio a partir de icono-app/icono.svg.
// Uso, desde la raíz del repositorio y después de npm ci en inventario-temporal: node docs/marca/rasterizar-icono.mjs
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const DIR = new URL('icono-app/', import.meta.url);
export const PNG_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
export const ICO_SIZES = [16, 24, 32, 48, 64, 256];

/** Arma un .ico con una entrada PNG por tamaño; Windows lee PNG dentro del .ico desde Vista. */
export function packIco(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + 16 * i;
    // En el directorio del .ico, 0 significa 256 px.
    header.writeUInt8(size % 256, entry);
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

async function main() {
  // Playwright y su Chromium son los que instala npm ci en inventario-temporal.
  const require = createRequire(new URL('../../inventario-temporal/package.json', import.meta.url));
  const { chromium } = require('playwright');
  const svg = await readFile(new URL('icono.svg', DIR));
  const src = `data:image/svg+xml;base64,${svg.toString('base64')}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const pngs = new Map();
  try {
    for (const size of PNG_SIZES) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<body style="margin:0;background:transparent"><img src="${src}" width="${size}" height="${size}" style="display:block"></body>`,
      );
      await page.locator('img').evaluate((img) => img.decode());
      const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
      pngs.set(size, png);
      await writeFile(new URL(`icono-${size}.png`, DIR), png);
    }
    console.log('Chromium', browser.version());
  } finally {
    await browser.close();
  }
  const ico = packIco(ICO_SIZES.map((size) => ({ size, png: pngs.get(size) })));
  await writeFile(new URL('icono.ico', DIR), ico);
  for (const size of PNG_SIZES) console.log(`docs/marca/icono-app/icono-${size}.png`, pngs.get(size).length, 'bytes');
  console.log('docs/marca/icono-app/icono.ico', ico.length, 'bytes');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
