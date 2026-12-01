'use client';

import type { ReactNode } from 'react';

export const SETTINGS_SECTIONS = [
  { id: 'company', title: 'Company', description: 'Profile, registration, packages and branding' },
  { id: 'field', title: 'Field work', description: 'Job types, operations, levels, photos and locations' },
  { id: 'safety', title: 'Safety & shifts', description: 'JSA, spill notifications and work periods' },
  { id: 'billing', title: 'Billing & rates', description: 'Numbering, customer rates, billing and ticket layouts' },
  { id: 'payroll', title: 'Payroll', description: 'Driver pay and payroll layouts' },
  { id: 'administration', title: 'Administration', description: 'Driver administration, reviews and platform tools' },
  { id: 'access', title: 'Access & advanced', description: 'Roles, permissions and platform tools' },
] as const;
export type SettingsSectionId = typeof SETTINGS_SECTIONS[number]['id'];

export function SettingsNavigation({ active, onChange, children, showAdministration = false, administrationOnly = false }: {
  showAdministration?: boolean; administrationOnly?: boolean; active: SettingsSectionId; onChange: (id: SettingsSectionId) => void; children: ReactNode;
}) {
  return <div className="settings-workspace grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
    <nav aria-label="Settings categories" className="settings-categories grid grid-cols-2 gap-2 rounded-xl border border-gray-700 bg-gray-800/60 p-2 lg:sticky lg:top-4 lg:grid-cols-1">
      {SETTINGS_SECTIONS.filter(section => administrationOnly ? section.id === 'administration' : section.id !== 'administration' || showAdministration).map(section => <button key={section.id} type="button"
        aria-current={active === section.id ? 'page' : undefined}
        aria-controls={`settings-${section.id}`} onClick={() => onChange(section.id)}
        className={`rounded-lg border px-3 py-2 text-left transition-colors ${active === section.id ? 'border-blue-500/70 bg-blue-600/20 text-white' : 'border-transparent text-gray-300 hover:bg-gray-700'}`}>
        <span className="block text-sm font-semibold">{section.title}</span>
        <span className="mt-1 block text-xs leading-4 text-gray-400">{section.description}</span>
      </button>)}
    </nav>
    <div className="settings-content min-w-0">{children}</div>
  </div>;
}

export function SettingsSection({ id, title, active, children }: {
  id: SettingsSectionId; title: string; active: boolean; children: ReactNode;
}) {
  // Keep the same mounted cards and their drafts when navigating categories.
  return <section id={`settings-${id}`} aria-label={title} hidden={!active}>
    <h3 className="mb-4 text-xl font-semibold text-white">{title}</h3>
    <div className="space-y-4">{children}</div>
  </section>;
}
