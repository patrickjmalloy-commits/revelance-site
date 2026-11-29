#!/usr/bin/env node
// Hero readability rule: on every page with a photo hero, the subtitle must
// measure at least 4.5:1 and the headline gold at least 3:1 against the
// brightest pixel behind them, at 1440 and 390 wide. Serves the repo on a
// local port, renders with Playwright, hides the text and samples the pixels.
// Usage: node .github/scripts/hero_contrast.js   (exit 1 on any failure)
const fs = require('fs'), path = require('path'), http = require('http'), cp = require('child_process');
const ROOT = path.resolve(__dirname, '../..');
let chromium;
try { chromium = require('playwright').chromium; }
catch (e) { chromium = require(cp.execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const PNG = (() => { try { return require('pngjs').PNG; } catch (e) { return null; } })();

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
function serve() {
  return new Promise(res => {
    const srv = http.createServer((q, r) => {
      let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
      const f = path.join(ROOT, p);
      fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(d); });
    }).listen(0, '127.0.0.1', () => res(srv));
  });
}
function pages() {
  const out = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { if (!['.git', 'node_modules', 'netlify', 'staff', 'images', 'css'].includes(e.name)) walk(f); }
    else if (e.name === 'index.html' && fs.readFileSync(f, 'utf8').includes('class="hero-overlay"')) out.push('/' + path.relative(ROOT, d).replace(/\\/g, '/') + (d === ROOT ? '' : '/'));
  });
  walk(ROOT);
  if (!out.length) { console.error('Hero readability: no hero pages found under ' + ROOT); process.exit(1); }
  return out.sort();
}
const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
function brightest(buf) {
  if (PNG) { const png = PNG.sync.read(buf); let best = null, bl = -1; for (let i = 0; i < png.data.length; i += 4) { const c = [png.data[i], png.data[i + 1], png.data[i + 2]]; const l = lum(c); if (l > bl) { bl = l; best = c; } } return best; }
  const txt = cp.execSync('convert png:- -depth 8 txt:-', { input: buf, maxBuffer: 1 << 28 }).toString();
  let best = null, bl = -1; for (const m of txt.matchAll(/\((\d+),(\d+),(\d+)/g)) { const c = [+m[1], +m[2], +m[3]]; const l = lum(c); if (l > bl) { bl = l; best = c; } } return best;
}
(async () => {
  const srv = await serve(); const base = 'http://127.0.0.1:' + srv.address().port;
  const b = await chromium.launch(); const fails = []; const rows = [];
  for (const u of pages()) for (const w of [1440, 390]) {
    const p = await b.newPage({ viewport: { width: w, height: w < 500 ? 844 : 800 } });
    await p.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());
    await p.goto(base + u, { waitUntil: 'load' }); await p.waitForTimeout(1500);
    const info = await p.evaluate(() => {
      const vis = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
      const sub = [...document.querySelectorAll('.hero-sub, .hero-desc, .hero .subtext')].find(vis);
      const h1 = document.querySelector('.hero h1');
      const rect = e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
      const subColor = sub ? getComputedStyle(sub).color : null;
      const out = { sub: sub ? rect(sub) : null, h1: h1 ? rect(h1) : null, subColor };
      document.querySelectorAll('.hero .container *, .hero-content *, .hero-inner *').forEach(e => e.style.visibility = 'hidden');
      return out;
    });
    await p.waitForTimeout(100);
    let subR = null, goldR = null;
    if (info.sub && info.sub.width > 0 && info.sub.height > 0) {
      const bg = brightest(await p.screenshot({ clip: info.sub }));
      const m = info.subColor.match(/[\d.]+/g).map(Number); const a = m[3] ?? 1;
      subR = ratio([0, 1, 2].map(i => Math.round(m[i] * a + bg[i] * (1 - a))), bg);
    }
    if (info.h1 && info.h1.width > 0) goldR = ratio([0xD4, 0xBA, 0x85], brightest(await p.screenshot({ clip: info.h1 })));
    const bad = (subR !== null && subR < 4.5) || (goldR !== null && goldR < 3);
    rows.push(`${bad ? 'FAIL' : 'ok  '} ${String(w).padEnd(4)} ${u.padEnd(20)} subtitle ${subR === null ? 'n/a' : subR.toFixed(2)}  headline gold ${goldR === null ? 'n/a' : goldR.toFixed(2)}`);
    if (bad) fails.push(u + ' @' + w);
    await p.close();
  }
  await b.close(); srv.close();
  console.log(rows.join('\n'));
  if (fails.length) { console.error('\nHero readability: ' + fails.length + ' failing render(s): ' + fails.join(', ')); process.exit(1); }
  console.log('\nHero readability: all heroes pass (subtitle >= 4.5:1, headline gold >= 3:1).');
})();
