const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const { chromium } = require('playwright');

(async () => {
  const bundle = path.join(os.tmpdir(), `wbd-dispatch-fixture-${process.pid}.js`);
  await esbuild.build({ entryPoints: ['scripts/dispatch-makeover-fixture.tsx'], outfile: bundle, bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic' });
  const css = fs.readdirSync('.next/static/css').filter(name => name.endsWith('.css')).map(name => fs.readFileSync(path.join('.next/static/css', name), 'utf8')).join('\n');
  const html = `<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body style="background:#0e1926;margin:0;padding:12px"><div id="root"></div><script>${fs.readFileSync(bundle, 'utf8')}</script></body></html>`;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
    await page.setContent(html);
    await page.getByRole('heading', { name: 'Dispatch command board' }).waitFor();
    const output = 'D:/dev/AI-packets';
    await page.screenshot({ path: `${output}/2026-12-06-wbd-dispatch-board-desktop.png`, fullPage: true });
    const order = await page.locator('[aria-label="Drivers"] article strong').allTextContents();
    if (order[0] !== 'Jordan Lee') throw Error(`Available driver not first: ${order.join(', ')}`);
    await page.locator('[aria-label="Available work"] article').first().getByRole('button', { name: 'Assign' }).click();
    await page.getByRole('button', { name: 'Assign now' }).click();
    if (await page.locator('[aria-label="Available work"] article').count() !== 1) throw Error('Assigned card remained Available');
    if (!(await page.locator('[aria-label="Active jobs"]').getByText('ICEMAN FED CTB').isVisible())) throw Error('Assigned card missing from Active');
    await page.locator('[aria-label="Drivers"] article').filter({ hasText: 'Alex Morgan' }).dragTo(page.locator('[aria-label="Available work"] article').first());
    if (!(await page.getByText('This driver is busy. Queue next is not available', { exact: false }).isVisible())) throw Error('Busy driver was silently assigned');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${output}/2026-12-06-wbd-dispatch-board-phone.png`, fullPage: true });
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    if (width > 390) throw Error(`Mobile horizontal overflow: ${width}`);
    console.log('PASS: free driver ordering, Assign now moves card, busy driver cannot silently queue, phone has no horizontal overflow.');
  } finally { await browser.close(); fs.unlinkSync(bundle); }
})().catch(error => { console.error(error); process.exitCode = 1; });
