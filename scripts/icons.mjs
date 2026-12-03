// Draws the QuestionBank app icon and writes every size the app serves:
//   app/icon.svg        browser tab (vector)
//   app/favicon.ico     16, 32 and 48 px for older browsers
//   app/icon1.png       192 px, app/icon2.png 512 px (home screen, web app manifest)
//   app/apple-icon.png  512 px full-bleed square: iOS rounds its corners itself,
//                       and the manifest uses it as the maskable icon.
// Run with `node scripts/icons.mjs` after changing the drawing. It uses sharp, which
// Next.js already installs.
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const navy = '#274b83';
const navyDeep = '#1b365f';
const paper = '#ffffff';
const edge = '#a9bfe0';
const ink = '#c3d2e8';
const check = '#f2b544';

// An open book: a lined left page and a right page with a check mark.
// `detail` drops the text lines for the smallest sizes, where they would blur.
function book({ detail = true } = {}) {
  const lines = detail ? `
    <g stroke="${ink}" stroke-width="15" stroke-linecap="round" fill="none">
      <path d="M146 212 C178 206 208 208 228 216" />
      <path d="M146 254 C178 248 208 250 228 258" />
      <path d="M146 296 C178 290 208 292 228 300" />
    </g>` : '';
  return `
    <path d="M100 178 V370 C162 360 220 366 256 392 C292 366 350 360 412 370 V178 Z" fill="${edge}" />
    <path d="M248 182 C214 158 160 150 114 160 V352 C160 344 214 350 248 374 Z" fill="${paper}" />
    <path d="M264 182 C298 158 352 150 398 160 V352 C352 344 298 350 264 374 Z" fill="${paper}" />${lines}
    <path d="M${detail ? '292 266 L320 296 L368 230' : '284 262 L318 300 L374 222'}" fill="none" stroke="${check}"
      stroke-width="${detail ? 28 : 40}" stroke-linecap="round" stroke-linejoin="round" />`;
}

// `scale` enlarges the book around the centre. The full-bleed square keeps 1, so the
// book stays inside the circle Android may crop a maskable icon to (80% of the width).
function icon({ rounded = true, detail = true, scale = 1.14 } = {}) {
  const corner = rounded ? ' rx="112"' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="qb-bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${navy}" />
      <stop offset="1" stop-color="${navyDeep}" />
    </linearGradient>
  </defs>
  <rect width="512" height="512"${corner} fill="url(#qb-bg)" />
  <g transform="translate(256 256) scale(${scale}) translate(-256 -271)">${book({ detail })}
  </g>
</svg>
`;
}

const png = (svg, size) => sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toBuffer();

// An .ico file whose entries are PNG images (understood by every current browser).
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, index) => {
    const entry = 6 + 16 * index;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map(image => image.data)]);
}

const app = new URL('../app/', import.meta.url);
const main = icon();
const small = icon({ detail: false, scale: 1.3 });
await writeFile(new URL('icon.svg', app), main);
await writeFile(new URL('icon1.png', app), await png(main, 192));
await writeFile(new URL('icon2.png', app), await png(main, 512));
await writeFile(new URL('apple-icon.png', app), await png(icon({ rounded: false, scale: 1 }), 512));
await writeFile(new URL('favicon.ico', app), ico(await Promise.all([16, 32, 48].map(async size => ({ size, data: await png(small, size) })))));
console.log('Wrote app/icon.svg, icon1.png, icon2.png, apple-icon.png and favicon.ico');
