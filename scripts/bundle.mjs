// Builds the game into ONE self-contained HTML file (release/pet-the-damn-cat.html) that works
// by double-clicking it (file://) or from any web host. No server, no install.
// Usage: npm run bundle
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

execSync('npx vite build', { stdio: 'inherit' });
let html = readFileSync('dist/index.html', 'utf8');
const assets = (name) => readFileSync(join('dist', name), 'utf8');

// Module scripts cannot be fetched from file://, but INLINE module scripts work.
html = html.replace(/<script type="module"[^>]*src="\.?\/?([^"]+)"[^>]*><\/script>/g, (_m, src) => {
  const js = assets(src).replace(/<\/script/gi, '<\\/script');
  return `<script type="module">${js}</script>`;
});
html = html.replace(/<link rel="stylesheet"[^>]*href="\.?\/?([^"]+)"[^>]*>/g, (_m, href) => `<style>${assets(href)}</style>`);
html = html.replace(/<link rel="modulepreload"[^>]*>/g, '');
if (/src="\.?\/?assets\//.test(html) || /href="\.?\/?assets\//.test(html)) throw new Error('unbundled asset left in html');
mkdirSync('release', { recursive: true });
writeFileSync('release/pet-the-damn-cat.html', html);
console.log(`release/pet-the-damn-cat.html  ${(html.length / 1024).toFixed(0)} KB`);
