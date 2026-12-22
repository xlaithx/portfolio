// Contact sheet of one piece. Usage: node 3d/tools/shoot.js <id> [out.jpg] ['[{"f":1,"az":0.6,"zoom":2,"y":0.6}, ...]']
// Needs the repo root served at http://localhost:8123. Prints stats and errors.
const { chromium } = require('playwright'); const fs = require('fs');
const [id, out = `/tmp/pieces/${id}/sheet.jpg`, custom] = process.argv.slice(2);
const shots = custom ? JSON.parse(custom) : [
  { f: 0, run: 3 }, { f: 1, run: 3 }, { f: 1, run: 2, az: 0.7, el: 0.22 },
  { f: 1, run: 2, zoom: 2.1, az: -0.25, y: 0.8 }, { f: 1, run: 2, az: 2.6 }, { f: 1, run: 2, el: 1.0, zoom: 0.9 }];
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 720, height: 600 } });
  p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|swiftshader|favicon|404/i.test(m.text()) && console.log(m.type().toUpperCase(), m.text().slice(0, 1500)));
  p.on('pageerror', (e) => console.log('PAGEERROR', e.stack));
  await p.goto(`http://localhost:8123/3d/piece.html?id=${id}&stop=1`);
  await p.waitForFunction('window.ready', null, { timeout: 120000 });
  const imgs = []; for (const s of shots) imgs.push(await p.evaluate((o) => window.shot(o), s));
  console.log(JSON.stringify(await p.evaluate(() => window.stats())));
  const cols = Math.min(3, shots.length);
  const s = await b.newPage({ viewport: { width: 720 * cols, height: 600 * Math.ceil(shots.length / cols) } });
  await s.setContent(`<body style="margin:0;display:grid;grid-template-columns:repeat(${cols},720px)">${imgs.map((i) => `<img src="${i}" style="display:block">`).join('')}`);
  fs.mkdirSync(require('path').dirname(out), { recursive: true });
  await s.screenshot({ path: out, quality: 85, type: 'jpeg' }); console.log('wrote', out); await b.close();
})().catch((e) => { console.log('FAILED', e.message); process.exit(1); });
