// Render the real header with synthetic authentication; never reads live accounts.
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { chromium } = require('playwright');

function load(file, dependencies) {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const result = { exports: {} };
  new Function('require', 'module', 'exports', code)((id) => id in dependencies ? dependencies[id] : require(id), result, result.exports);
  return result.exports;
}
const tabs = load('src/lib/tabs.ts', {});
const { AppHeader } = load('src/components/AppHeader.tsx', {
  'next/link': { default: ({ children, ...props }) => React.createElement('a', props, children) },
  'next/navigation': { usePathname: () => '/dispatch', useRouter: () => ({ push() {} }) },
  '@/contexts/AuthContext': { useAuth: () => ({ user: { uid: 'fixture', email: 'test@example.com', role: 'admin' }, userCompany: {}, signOut: async () => {}, operatingCompanyId: null }) },
  '@/lib/tabs': tabs,
  '@/lib/auth': { getRoleLabel: () => 'Owner', hasCapability: () => true, hasEQuipmentAccess: () => true, hasRole: () => true, isPlatformAdmin: () => false },
  './NotificationBell': { NotificationBell: () => React.createElement('button', null, 'Alerts') },
  './chat/ChatIcon': { ChatIcon: () => React.createElement('button', null, 'Chat') },
  './chat/ChatSidebar': { ChatSidebar: () => null },
  '@/lib/dashboardReturnState': { rememberedTabHref: (_user, _company, _tab, href) => href, rememberTabHref() {} },
  '@/lib/independentDispatchPackage': { hasFreeOwnerWorkspace: () => false, hasOnlyIndependentDispatchPackage: () => false },
});

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const css = fs.readdirSync('.next/static/css').filter(name => name.endsWith('.css')).map(name => fs.readFileSync(path.join('.next/static/css', name), 'utf8')).join('\n');
    await page.setContent(`<style>${css}</style>${renderToStaticMarkup(React.createElement(AppHeader))}`);
    const expectedPrimary = ['Home', 'WB Mobile', 'WB Tickets', 'Dispatch'];
    for (const label of expectedPrimary) if (!(await page.getByRole('navigation', { name: 'Main navigation' }).getByText(label, { exact: true }).count())) throw Error(`Missing ${label}`);
    await page.locator('.dashboard-more-nav').evaluate(element => element.setAttribute('open', ''));
    for (const label of ['eQuipment', 'WB Billing', 'WB Payroll', 'Driver Logs', 'Safety', 'Settings', 'Administration', 'Job history', 'Location review', 'Sync alerts', 'Chat']) {
      if (!(await page.getByRole('navigation', { name: 'Main navigation' }).getByText(label, { exact: true }).count())) throw Error(`Missing ${label}`);
    }
    for (const width of [320, 390, 768, 1024, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) throw Error(`Header overflows at ${width}`);
      if (width === 390 || width === 1600) await page.screenshot({ path: `D:/dev/AI-packets/2026-12-06-wbd-header-${width}.png` });
    }
    const viewerHeader = load('src/components/AppHeader.tsx', {
      'next/link': { default: ({ children, ...props }) => React.createElement('a', props, children) },
      'next/navigation': { usePathname: () => '/dispatch', useRouter: () => ({ push() {} }) },
      '@/contexts/AuthContext': { useAuth: () => ({ user: { uid: 'viewer', email: 'viewer@example.com', role: 'viewer' }, userCompany: {}, signOut: async () => {}, operatingCompanyId: null }) },
      '@/lib/tabs': tabs,
      '@/lib/auth': { getRoleLabel: () => 'Viewer', hasCapability: (_user, cap) => cap === 'viewDispatch', hasEQuipmentAccess: () => false, hasRole: () => false, isPlatformAdmin: () => false },
      './NotificationBell': { NotificationBell: () => null }, './chat/ChatIcon': { ChatIcon: () => null }, './chat/ChatSidebar': { ChatSidebar: () => null },
      '@/lib/dashboardReturnState': { rememberedTabHref: (_user, _company, _tab, href) => href, rememberTabHref() {} },
      '@/lib/independentDispatchPackage': { hasFreeOwnerWorkspace: () => false, hasOnlyIndependentDispatchPackage: () => false },
    }).AppHeader;
    const viewerMarkup = renderToStaticMarkup(React.createElement(viewerHeader));
    if (viewerMarkup.includes('Administration') || viewerMarkup.includes('WB Billing') || viewerMarkup.includes('Sync alerts')) throw Error('Unauthorized routes leaked into viewer navigation');
    console.log('PASS: primary and gated secondary destinations present; no horizontal overflow at 320–1600px.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
