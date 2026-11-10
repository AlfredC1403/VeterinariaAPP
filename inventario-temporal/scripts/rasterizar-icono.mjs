// Genera los PNG y el icono.ico de la app de escritorio a partir de docs/marca/icono-app/icono.svg.
// Uso, desde inventario-temporal y después de npm ci: node scripts/rasterizar-icono.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const ICON_DIR = new URL('../../docs/marca/icono-app/', import.meta.url);
export const PNG_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
export const ICO_SIZES = [16, 24, 32, 48, 64, 256];

export const MISSING_SVG = 'Falta docs/marca/icono-app/icono.svg. Generarlo antes con vectorizar.py.';
export const MISSING_PLAYWRIGHT = 'Falta Playwright. Ejecutar npm ci y npx playwright install chromium en inventario-temporal.';

/** Error de preparación: main() muestra solo el mensaje, sin la traza. */
export class SetupError extends Error {}

export async function readIconSvg(dir = ICON_DIR) {
  try {
    return await readFile(new URL('icono.svg', dir));
  } catch (error) {
    if (error.code === 'ENOENT') throw new SetupError(MISSING_SVG);
    throw error;
  }
}

export async function loadChromium(load = () => import('playwright')) {
  try {
    return (await load()).chromium;
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') throw new SetupError(MISSING_PLAYWRIGHT);
    throw error;
  }
}

/** Arma un .ico con una entrada PNG por tamaño; Windows lee PNG dentro del .ico desde Vista. */
export function packIco(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    if (size > 256) throw new RangeError(`El .ico admite hasta 256 px; se pidió ${size}.`);
    const entry = 6 + 16 * i;
    // En el directorio del .ico, 0 significa 256 px.
    header.writeUInt8(size === 256 ? 0 : size, entry);
    header.writeUInt8(size === 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

async function main() {
  const svg = await readIconSvg();
  const chromium = await loadChromium();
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
      await writeFile(new URL(`icono-${size}.png`, ICON_DIR), png);
    }
    console.log('Chromium', browser.version());
  } finally {
    await browser.close();
  }
  const ico = packIco(ICO_SIZES.map((size) => ({ size, png: pngs.get(size) })));
  await writeFile(new URL('icono.ico', ICON_DIR), ico);
  for (const size of PNG_SIZES) console.log(`docs/marca/icono-app/icono-${size}.png`, pngs.get(size).length, 'bytes');
  console.log('docs/marca/icono-app/icono.ico', ico.length, 'bytes');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    if (!(error instanceof SetupError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
