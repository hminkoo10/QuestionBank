import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const runtime = 'nodejs';

const packageDirectory = join(process.cwd(), 'node_modules', 'pdfjs-dist');
const assetGroups = {
  cmaps: { extensions: /\.bcmap$/, type: 'application/octet-stream' },
  standard_fonts: { extensions: /\.(pfb|ttf)$/, type: 'application/octet-stream' },
  wasm: { extensions: /\.(wasm|js)$/, type: 'application/wasm' },
  iccs: { extensions: /\.icc$/, type: 'application/octet-stream' },
};
let packageVersion;

export async function GET(_request, context) {
  const { asset: [version, group, file, ...extra] } = await context.params;
  try {
    packageVersion ??= JSON.parse(await readFile(join(packageDirectory, 'package.json'), 'utf8')).version;
    if (version !== packageVersion || extra.length) return new Response(null, { status: 404 });

    let relative;
    let type;
    if (group === 'worker.mjs' && !file) {
      relative = 'build/pdf.worker.min.mjs';
      type = 'text/javascript; charset=utf-8';
    } else {
      const allowed = Object.hasOwn(assetGroups, group) ? assetGroups[group] : null;
      if (!allowed || !file || !/^[A-Za-z0-9_.-]+$/.test(file) || !allowed.extensions.test(file)) {
        return new Response(null, { status: 404 });
      }
      relative = join(group, file);
      type = group === 'wasm' && file.endsWith('.js') ? 'text/javascript; charset=utf-8' : allowed.type;
    }

    const bytes = await readFile(join(packageDirectory, relative));
    return new Response(bytes, { headers: {
      'Content-Type': type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return new Response(null, { status: 404 });
    throw error;
  }
}
