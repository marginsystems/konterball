import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';
import * as sass from 'sass';
import nunjucks from 'nunjucks';
import { convertFontToThreeJson } from './ttf-to-three-font.mjs';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'dist-owa');

function copyDir(src, dst, filter = () => true) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d, filter);
    } else if (filter(s, entry.name)) {
      fs.copyFileSync(s, d);
    }
  }
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'javascripts'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'stylesheets'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });

  // 1. Bundle JavaScript via esbuild
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src/javascripts/app.js')],
    outfile: path.join(OUT, 'javascripts/app.js'),
    bundle: true,
    minify: true,
    platform: 'browser',
    target: ['es2018'],
    define: {
      'process.env.NODE_ENV': '"production"',
      global: 'window',
    },
  });
  console.log('Bundled javascripts/app.js');

  // 2. Compile Sass stylesheet
  const compiled = sass.compile(path.join(ROOT, 'src/stylesheets/app.sass'), {
    loadPaths: [
      path.join(ROOT, 'src/stylesheets'),
      path.join(ROOT, 'node_modules/normalize.css'),
    ],
    style: 'compressed',
    silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'legacy-js-api'],
  });
  fs.writeFileSync(path.join(OUT, 'stylesheets/app.css'), compiled.css);
  console.log('Compiled stylesheets/app.css');

  // 3. Render Nunjucks HTML
  const globalData = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/html/data/global.json'), 'utf8'));
  const env = nunjucks.configure(path.join(ROOT, 'src/html'), { autoescape: false });
  const html = env.render('index.html', globalData);
  fs.writeFileSync(path.join(OUT, 'index.html'), html);
  console.log('Rendered index.html');

  // 4. Copy images and static assets (filtering disallowed/unused files)
  const DISALLOWED_EXTS = new Set(['.ac3', '.sh', '.xml', '.md', '.xcf', '.map']);
  const DISALLOWED_NAMES = new Set(['README.md', 'how-to.txt', 'browserconfig.xml', 'generate_sprite.sh']);
  const assetFilter = (_full, name) => !DISALLOWED_NAMES.has(name) && !DISALLOWED_EXTS.has(path.extname(name).toLowerCase());

  copyDir(path.join(ROOT, 'src/images'), path.join(OUT, 'images'), assetFilter);
  copyDir(path.join(ROOT, 'src/static'), OUT, assetFilter);

  // 5. Copy SIL OFL replacement fonts & generate Three.js FontLoader JSONs
  // Archivo Black (SIL OFL) -> AntiqueOlive
  // Jost Regular / Italic (SIL OFL, geometric Futura-inspired) -> Futura / FuturaItalic
  const archivoDir = path.join(ROOT, 'node_modules/@fontsource/archivo-black/files');
  const jostDir = path.join(ROOT, 'node_modules/@fontsource/jost/files');

  const archivoWoff = path.join(archivoDir, 'archivo-black-latin-400-normal.woff');
  const archivoWoff2 = path.join(archivoDir, 'archivo-black-latin-400-normal.woff2');
  const jostRegWoff = path.join(jostDir, 'jost-latin-500-normal.woff');
  const jostRegWoff2 = path.join(jostDir, 'jost-latin-500-normal.woff2');
  const jostItalWoff = path.join(jostDir, 'jost-latin-500-italic.woff');
  const jostItalWoff2 = path.join(jostDir, 'jost-latin-500-italic.woff2');

  fs.copyFileSync(archivoWoff, path.join(OUT, 'fonts/AntiqueOlive.woff'));
  fs.copyFileSync(archivoWoff2, path.join(OUT, 'fonts/AntiqueOlive.woff2'));
  fs.copyFileSync(jostRegWoff, path.join(OUT, 'fonts/Futura.woff'));
  fs.copyFileSync(jostRegWoff2, path.join(OUT, 'fonts/Futura.woff2'));
  fs.copyFileSync(jostItalWoff, path.join(OUT, 'fonts/FuturaItalic.woff'));
  fs.copyFileSync(jostItalWoff2, path.join(OUT, 'fonts/FuturaItalic.woff2'));

  convertFontToThreeJson(archivoWoff, path.join(OUT, 'fonts/AntiqueOlive.json'));
  convertFontToThreeJson(jostRegWoff, path.join(OUT, 'fonts/Futura.json'));
  console.log('Generated SIL OFL web + Three.js JSON fonts');

  // 6. Include licenses
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(OUT, 'LICENSE'));
  fs.copyFileSync(path.join(ROOT, 'FONTS-LICENSE.txt'), path.join(OUT, 'FONTS-LICENSE.txt'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
