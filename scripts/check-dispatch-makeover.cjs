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
    const projectCard = page.locator('[aria-label="Active jobs"] article').filter({ hasText: 'Field campaign' });
    if (await projectCard.count() !== 1) throw Error('Multi-driver project produced multiple Active cards');
    if (!(await projectCard.getByText('Casey Doe').isVisible()) || !(await projectCard.getByText('Sam Rivera').isVisible())) throw Error('Project crew is missing from the job card');
    if (!(await page.locator('[aria-label="Drivers"] article').filter({ hasText: 'Casey Doe' }).getByText('WORKING').isVisible())) throw Error('Project driver disappeared from roster');
    if (await page.locator('[aria-label="Active jobs"] article .card-top strong').filter({ hasText: /^North Pad$/ }).count() !== 1) throw Error('Driver-created job was duplicated or omitted');
    if (!(await page.locator('[aria-label="Drivers"] article').filter({ hasText: 'Mara Driver' }).getByText('WORKING').isVisible())) throw Error('Driver-created work left its driver Available');
    await page.locator('[aria-label="Available work"] article').first().getByRole('button', { name: 'Assign' }).click();
    await page.getByRole('button', { name: 'Assign now' }).click();
    if (await page.locator('[aria-label="Available work"] article').count() !== 1) throw Error('Assigned card remained Available');
    if (!(await page.locator('[aria-label="Active jobs"]').getByText('ICEMAN FED CTB').isVisible())) throw Error('Assigned card missing from Active');
    if (await page.locator('[aria-label="Active jobs"] article').filter({ hasText: 'ICEMAN FED CTB' }).count() !== 1) throw Error('Assignment produced duplicate Active cards');
    const assignedDriver = page.locator('[aria-label="Drivers"] article').filter({ hasText: 'Jordan Lee' });
    if (!(await assignedDriver.getByText('WORKING').isVisible()) || !(await assignedDriver.getByText('ICEMAN FED CTB').isVisible())) throw Error('Assigned driver disappeared or did not update in roster');
    await page.locator('[aria-label="Drivers"] article').filter({ hasText: 'Taylor Reed' }).dragTo(projectCard);
    await page.getByRole('button', { name: 'Add to job' }).click();
    if (await projectCard.count() !== 1 || !(await projectCard.getByText('Taylor Reed').isVisible())) throw Error('Active-card drop did not keep one job card with new crew');
    if (!(await page.locator('[aria-label="Drivers"] article').filter({ hasText: 'Taylor Reed' }).getByText('WORKING').isVisible())) throw Error('Replacement driver did not become committed');
    await page.screenshot({ path: `${output}/2026-12-06-wbd-dispatch-board-assigned.png`, fullPage: true });
    await page.locator('[aria-label="Drivers"] article').filter({ hasText: 'Alex Morgan' }).dragTo(page.locator('[aria-label="Available work"] article').first());
    if (!(await page.getByText('This driver is busy. Queue next is not available', { exact: false }).isVisible())) throw Error('Busy driver was silently assigned');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${output}/2026-12-06-wbd-dispatch-board-phone.png`, fullPage: true });
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    if (width > 390) throw Error(`Mobile horizontal overflow: ${width}`);
    console.log('PASS: active-card driver drop and crew; driver-created job projects once and commits roster driver; busy driver cannot silently queue; phone has no horizontal overflow.');
  } finally { await browser.close(); fs.unlinkSync(bundle); }
})().catch(error => { console.error(error); process.exitCode = 1; });
