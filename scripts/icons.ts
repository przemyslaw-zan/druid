// Builds Druid's icons from its picture, assets/druid.png (`pnpm icons`):
//
//   assets/druid.ico                 Druid.exe's icon (pnpm package puts it in the exe)
//   assets/druid-256.png             the README's
//   packages/ui/public/favicon.ico   the browser tab's
//   packages/ui/public/druid-192.png the UI's header, and the tab's on large screens
//   packages/server/src/automation/resting-icons.ts
//                                    the page Druid's game tab rests on: its tab's icon
//                                    and picture, as data URLs
//
// Edge does the resizing (Windows only, like packaging). The results are committed, so
// neither packaging nor CI runs this: run it again when the picture changes.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..');
const picture = path.join(root, 'assets', 'druid.png');

/**
 * Each file with its sizes in pixels: one is a PNG, more an icon file; a .ts module gets a
 * data URL of each, FAVICON and PICTURE.
 */
const OUTPUTS: { file: string; sizes: number[] }[] = [
  // Windows picks among these for each place and scale: Explorer, the taskbar, the window.
  { file: 'assets/druid.ico', sizes: [16, 20, 24, 32, 40, 48, 64, 96, 128, 256] },
  { file: 'assets/druid-256.png', sizes: [256] },
  { file: 'packages/ui/public/favicon.ico', sizes: [16, 32, 48] },
  { file: 'packages/ui/public/druid-192.png', sizes: [192] },
  { file: 'packages/server/src/automation/resting-icons.ts', sizes: [32, 96] },
];

/**
 * Runs in Edge, as plain JavaScript (this project has no browser types): the picture at
 * each size as a base64 PNG, scaled down with the browser's best filter.
 */
const RESIZE = `async ({ data, sizes }) => {
  const picture = await (await fetch('data:image/png;base64,' + data)).blob();
  const pngs = {};
  for (const size of sizes) {
    const bitmap = await createImageBitmap(picture, {
      resizeWidth: size,
      resizeHeight: size,
      resizeQuality: 'high',
    });
    const canvas = new OffscreenCanvas(size, size);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    const bytes = new Uint8Array(await png.arrayBuffer());
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    pngs[size] = btoa(binary);
  }
  return pngs;
}`;

async function main(): Promise<void> {
  if (process.platform !== 'win32') throw new Error('The icons are built on Windows only.');
  const data = (await readFile(picture)).toString('base64');
  const sizes = [...new Set(OUTPUTS.flatMap((output) => output.sizes))];
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  let pngs: Record<string, string>;
  try {
    const page = await browser.newPage();
    pngs = await page.evaluate<Record<string, string>>(
      `(${RESIZE})(${JSON.stringify({ data, sizes })})`,
    );
  } finally {
    await browser.close();
  }

  for (const { file, sizes: wanted } of OUTPUTS) {
    const images = wanted.map((size) => {
      const png = pngs[String(size)];
      if (!png) throw new Error(`Edge made no ${size} px image.`);
      return { size, png: Buffer.from(png, 'base64') };
    });
    const bytes = file.endsWith('.ts')
      ? Buffer.from(dataUrlModule(images))
      : images.length === 1 && file.endsWith('.png')
        ? images[0]!.png
        : iconFile(images);
    await writeFile(path.join(root, file), bytes);
    console.log(`${file}  ${wanted.join(', ')} px  ${Math.ceil(bytes.length / 1024)} KB`);
  }
}

/** A module with the images as data URLs: the small one the tab's icon, the other a picture. */
function dataUrlModule(images: { size: number; png: Buffer }[]): string {
  const [icon, picture] = images;
  if (!icon || !picture) throw new Error('A module takes two sizes: the icon, the picture.');
  const url = ({ png }: { png: Buffer }) => `data:image/png;base64,${png.toString('base64')}`;
  return [
    "// Druid's picture for the page its game tab rests on between tasks (see resting-page.ts).",
    '// Made by `pnpm icons` from assets/druid.png: run it again rather than editing this.',
    '',
    `/** ${icon.size} px, for the tab. */`,
    `export const FAVICON = '${url(icon)}';`,
    '',
    `/** ${picture.size} px, on the page. */`,
    `export const PICTURE = '${url(picture)}';`,
    '',
  ].join('\n');
}

/**
 * An .ico file of PNG images, as Windows (since Vista) and browsers read them: a header,
 * one 16-byte entry per image, then the images.
 */
function iconFile(images: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // an icon, not a cursor
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, index) => {
    const entry = 6 + 16 * index;
    // Width and height in a byte each: 0 stands for 256.
    header.writeUInt8(size % 256, entry);
    header.writeUInt8(size % 256, entry + 1);
    header.writeUInt8(0, entry + 2); // no palette
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4); // colour planes
    header.writeUInt16LE(32, entry + 6); // bits per pixel
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

await main();
