'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { type CompanyConfig } from '@/lib/companySettings';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { TABS, getActiveTab } from '@/lib/tabs';
import { getRoleLabel, hasCapability, hasEQuipmentAccess, hasRole, isPlatformAdmin } from '@/lib/auth';
import { NotificationBell } from './NotificationBell';
import { ChatIcon } from './chat/ChatIcon';
import { ChatSidebar } from './chat/ChatSidebar';
import { rememberedTabHref, rememberTabHref } from '@/lib/dashboardReturnState';
import { hasFreeOwnerWorkspace, hasOnlyIndependentDispatchPackage } from '@/lib/independentDispatchPackage';

const PRIMARY_TAB_IDS = new Set(['home', 'mobile', 'tickets', 'dispatch']);

export function AppHeader() {
  const { user, userCompany, signOut, operatingCompanyId, selectOperatingCompany } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const activeTabId = getActiveTab(pathname);
  const independentOnly = !!user?.companyId && hasOnlyIndependentDispatchPackage(userCompany?.activePackages);
  const freeOwner = hasFreeOwnerWorkspace(userCompany, user?.uid);
  const limitedWorkspace = independentOnly || freeOwner;
  const [chatOpen, setChatOpen] = useState(false);
  const [companies, setCompanies] = useState<CompanyConfig[]>([]);
  useEffect(() => {
    if (!isPlatformAdmin(user)) return;
    let cancelled = false;
    import('@/lib/companySettings').then(m => m.loadAllCompanies()).then(rows => { if (!cancelled) setCompanies(rows); }).catch(console.error);
    return () => { cancelled = true; };
  }, [user]);
  const [chatUnread, setChatUnread] = useState(0);
  const [returnLinks, setReturnLinks] = useState<Record<string, string>>({});
  useEffect(() => {
    setReturnLinks(user ? Object.fromEntries(TABS.map(tab => [tab.id, rememberedTabHref(user.uid, operatingCompanyId, tab.id, tab.href)])) : {});
  }, [user?.uid, operatingCompanyId, pathname]);

  if (!user) return null;

  const visibleTabs = TABS.filter(tab => {
    if (independentOnly) return tab.id === 'dispatch' || tab.id === 'settings';
    if (freeOwner) return tab.id === 'equipment' || tab.id === 'safety' || tab.id === 'settings';
    if (tab.id === 'settings' && (hasCapability(user, 'viewAdmin', userCompany) || hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany) || (!user.companyId && (hasCapability(user, 'viewTruthDebug', userCompany) || hasCapability(user, 'viewDiagnostics', userCompany))))) return true;
    if (tab.id === 'equipment') return hasEQuipmentAccess(user, userCompany);
    if (tab.capability) return hasCapability(user, tab.capability, userCompany);
    if (tab.minRole) return hasRole(user, tab.minRole);
    return true;
  });
  const utilityLinks = limitedWorkspace ? [] : [
    (user.role === 'admin' || user.role === 'it') && hasCapability(user, 'viewAdmin', userCompany) && { href: '/admin', label: 'Administration' },
    hasCapability(user, 'viewDispatch', userCompany) && { href: '/job-history', label: 'Job history' },
    (hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany)) && { href: '/location-review', label: 'Location review' },
    hasCapability(user, 'manageDrivers', userCompany) && { href: '/sync-alerts', label: 'Sync alerts' },
    hasCapability(user, 'viewChat', userCompany) && { href: '/chat', label: 'Chat' },
  ].filter((link): link is { href: string; label: string } => !!link);
  const navLink = (tab: (typeof TABS)[number]) => {
    const isActive = tab.id === activeTabId;
    const href = independentOnly && tab.id === 'dispatch' ? '/dispatch/independent'
      : tab.id === 'dispatch' ? '/dispatch'
      : freeOwner ? tab.href : returnLinks[tab.id] || tab.href;
    const className = `dashboard-nav-link ${isActive ? 'is-active' : ''}`;
    const label = independentOnly && tab.id === 'dispatch' ? 'Independent Dispatch' : tab.label;
    if (limitedWorkspace) return <a key={tab.id} href={href} className={className} aria-current={isActive ? 'page' : undefined}>{label}</a>;
    return <Link key={tab.id} href={href} aria-current={isActive ? 'page' : undefined}
      onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        rememberTabHref(user.uid, operatingCompanyId);
        const targetHref = tab.id === 'dispatch' ? '/dispatch' : rememberedTabHref(user.uid, operatingCompanyId, tab.id, tab.href);
        event.preventDefault(); router.push(targetHref);
      }} className={className}>{label}</Link>;
  };

  return (
    <header className="dashboard-global-header sticky top-0 z-40">
      {/* Compact account identity shares the tools row; navigation stays full-width. */}
      <div className="w-full min-w-0 flex flex-col items-center gap-1 px-3 pt-2">
        {/* Account identity, company selection and everyday controls */}
        <div aria-label="Account controls" className="order-2 w-full min-w-0 flex flex-wrap justify-center items-center gap-2 [&>a]:whitespace-nowrap [&>button]:whitespace-nowrap">
          <div aria-label="Signed-in account" className="mr-auto min-w-0 max-w-full text-left">
            <h1 className="text-sm font-semibold leading-tight text-white">WellBuilt Suite</h1>
            <p className="max-w-[18rem] truncate text-xs leading-tight text-gray-400" title={`${user.email} • ${getRoleLabel(user.role, userCompany)}`}>
              {user.email} &bull; <span>{getRoleLabel(user.role, userCompany)}</span>
            </p>
          </div>
        {isPlatformAdmin(user) && <label className="flex max-w-full items-center gap-2 text-xs text-gray-300">Company
          <select aria-label="Operating company" value={operatingCompanyId || ''} onChange={e => selectOperatingCompany(e.target.value)} className="min-w-0 max-w-[12rem] rounded bg-gray-700 px-2 py-1.5 text-xs text-white">
            <option value="">Show all companies</option>
            {companies.map(c => <option key={c.id} value={c.id}>{c.name || c.id}</option>)}
          </select>
        </label>}
          <button
            onClick={async () => {
              await signOut();
              if (user.uid === 'wellbuilt-demo-shared-viewer') {
                sessionStorage.removeItem('wellbuilt-demo-viewer-tab');
                window.location.assign('/');
              } else {
                router.push('/login');
              }
            }}
            className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors text-xs"
          >
            {user.uid === 'wellbuilt-demo-shared-viewer' ? 'Leave Demo' : 'Sign Out'}
          </button>
          {!limitedWorkspace && <div aria-label="Chat and notifications" className="ml-auto flex items-center gap-2">
            <ChatIcon onClick={() => setChatOpen(!chatOpen)} unreadCount={chatUnread} />
            <NotificationBell />
          </div>}
        </div>

        {/* Main navigation keeps its own centered row. */}
        <div className="contents">
          <nav aria-label="Main navigation" className="dashboard-global-nav order-3 w-full min-w-0">
            <div className="dashboard-primary-tabs">{visibleTabs.filter(tab => PRIMARY_TAB_IDS.has(tab.id)).map(navLink)}</div>
            {(visibleTabs.some(tab => !PRIMARY_TAB_IDS.has(tab.id)) || utilityLinks.length > 0) && <details className="dashboard-more-nav">
              <summary>More <span aria-hidden="true">▾</span></summary>
              <div className="dashboard-more-menu">
                {visibleTabs.filter(tab => !PRIMARY_TAB_IDS.has(tab.id)).map(navLink)}
                {utilityLinks.map(link => <Link key={link.href} href={link.href} className="dashboard-nav-link" aria-current={pathname === link.href ? 'page' : undefined}>{link.label}</Link>)}
              </div>
            </details>}
          </nav>
        </div>

      </div>

      {/* Chat Sidebar */}
      {!limitedWorkspace && <ChatSidebar
        visible={chatOpen}
        onClose={() => setChatOpen(false)}
        userId={user?.uid || ''}
        companyId={user?.companyId || ''}
        onUnreadChange={setChatUnread}
      />}
    </header>
  );
}
