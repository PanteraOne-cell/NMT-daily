import { build, context } from 'esbuild';
import { cp, mkdir, readFile, rm } from 'node:fs/promises';

const options = {
  entryPoints: { app: 'src/main.js' },
  bundle: true,
  minify: true,
  charset: 'utf8',
  outdir: 'www',
  format: 'iife',
  target: 'chrome80',
  loader: { '.woff2': 'file', '.woff': 'empty', '.ttf': 'empty' },
  assetNames: 'fonts/[name]-[hash]',
};

await rm('www', { recursive: true, force: true });
await mkdir('www', { recursive: true });
await cp('src/index.html', 'www/index.html');
const images = JSON.parse(await readFile('src/images.json', 'utf8'));
for (const name of Object.values(images)) await cp(`images/${name}`, `www/images/${name}`);

if (process.argv.includes('--serve')) {
  const ctx = await context(options);
  const { port } = await ctx.serve({ servedir: 'www', port: 5173 });
  console.log(`http://localhost:${port}`);
} else {
  await build(options);
}
