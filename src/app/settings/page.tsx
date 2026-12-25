'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { hasCapability } from '@/lib/auth';
import { SettingsNavigation, SettingsSection, type SettingsSectionId } from '@/components/settings/SettingsNavigation';
import { AdministrationLinks } from '@/components/settings/AdministrationLinks';
import { AppHeader } from '@/components/AppHeader';
import {
  type CompanyConfig,
  loadCompanyById,
  loadAllCompanies,
} from '@/lib/companySettings';
import { CompanyProfileCard } from '@/components/settings/CompanyProfileCard';
import { CompanyJoinCodeCard } from '@/components/admin/CompanyJoinCodeCard';
import { InvoiceConfigCard } from '@/components/settings/InvoiceConfigCard';
import { NumberSeriesCard } from '@/components/settings/NumberSeriesCard';
import { OperationsCard } from '@/components/settings/OperationsCard';
import { OilCompaniesCard } from '@/components/settings/OilCompaniesCard';
import { RateSheetsCard } from '@/components/settings/RateSheetsCard';
import { PayConfigCard } from '@/components/settings/PayConfigCard';
import { BrandingCard } from '@/components/settings/BrandingCard';
import { BillingConfigCard } from '@/components/settings/BillingConfigCard';
import { TicketTemplateCard } from '@/components/settings/TicketTemplateCard';
import { PayrollTemplateCard } from '@/components/settings/PayrollTemplateCard';
import { PackagesCard } from '@/components/settings/PackagesCard';
import { IndependentDispatchSetupCard } from '@/components/settings/IndependentDispatchSetupCard';
import { SWDDirectoryCard } from '@/components/settings/SWDDirectoryCard';
import { CustomJobTypesCard } from '@/components/settings/CustomJobTypesCard';
import { PhotosCard } from '@/components/settings/PhotosCard';
import { JsaCard } from '@/components/settings/JsaCard';
import { SpillNotificationCard } from '@/components/settings/SpillNotificationCard';
import { EtcEndCard } from '@/components/settings/EtcEndCard';
import { WorkPeriodCard } from '@/components/settings/WorkPeriodCard';
import { LevelReportsCard } from '@/components/settings/LevelReportsCard';
import { JobTypeRnDCard } from '@/components/settings/JobTypeRnDCard';
import { RolesCard } from '@/components/settings/RolesCard';
import { hasFreeOwnerWorkspace, hasOnlyIndependentDispatchPackage } from '@/lib/independentDispatchPackage';

export default function SettingsPage() {
  const { user, userCompany, authResolved } = useAuth();
  if (authResolved && user?.companyId && hasOnlyIndependentDispatchPackage(userCompany?.activePackages))
    return <IndependentSettingsPage />;
  if (authResolved && user && !hasCapability(user, 'viewSettings', userCompany)
    && (hasCapability(user, 'viewAdmin', userCompany) || hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany) || (!user.companyId && (hasCapability(user, 'viewTruthDebug', userCompany) || hasCapability(user, 'viewDiagnostics', userCompany))))) {
    return <div className="settings-page min-h-screen bg-gray-900"><AppHeader /><main className="settings-page-main max-w-7xl mx-auto w-full px-4 py-4">
      <SettingsNavigation active="administration" onChange={() => {}} administrationOnly>
        <SettingsSection id="administration" title="Administration" active><AdministrationLinks /></SettingsSection>
      </SettingsNavigation>
    </main></div>;
  }
  return <StandardSettingsPage />;
}

function IndependentSettingsPage() {
  const { user, userCompany } = useAuth();
  if (!user || !userCompany) return null;
  return (
    <div className="min-h-screen bg-gray-900 text-white">
      <AppHeader />
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-8">
        <div><h2 className="text-2xl font-bold">Independent Dispatch settings</h2><p className="mt-1 text-sm text-gray-400">{userCompany.name}</p></div>
        <PackagesCard company={userCompany} canEdit={hasCapability(user, 'manageCompany', userCompany)} onSave={async () => { window.location.reload(); }} />
        <IndependentDispatchSetupCard companyId={userCompany.id} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
      </main>
    </div>
  );
}

function StandardSettingsPage() {
  const { user, loading: authLoading, userCompany, authResolved, operatingCompanyId, selectOperatingCompany } = useAuth();
  const router = useRouter();

  const [company, setCompany] = useState<CompanyConfig | null>(null);
  const [allCompanies, setAllCompanies] = useState<CompanyConfig[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<SettingsSectionId>('company');
  const [newJobTypeRequest, setNewJobTypeRequest] = useState<{ label: string; key: number } | null>(null);

  // Determine if WB admin (no companyId = sees all companies)
  const isWbAdmin = user ? !user.companyId : false;

  // Auth guard — redirect if not authorized (waits for authResolved to prevent bounce on refresh)
  useEffect(() => {
    if (!authResolved) return;
    if (!user) {
      router.push('/login');
      return;
    }
    if (!hasCapability(user, 'viewSettings', userCompany)) {
      router.push('/');
    }
  }, [user, authResolved, userCompany, router]);

  // Load companies
  useEffect(() => {
    if (!user || authLoading) return;

    const load = async () => {
      setDataLoading(true);
      setError(null);
      try {
        if (isWbAdmin) {
          // WB admin: load all companies, show picker
          const companies = await loadAllCompanies();
          setAllCompanies(companies);
          const selected = companies.find(c => c.id === operatingCompanyId);
          setSelectedCompanyId(selected?.id || null);
          setCompany(selected || null);
        } else if (user.companyId) {
          // Hauler admin: load their company
          const comp = await loadCompanyById(user.companyId);
          if (comp) {
            setCompany(comp);
            setSelectedCompanyId(comp.id);
          } else {
            setError('Company not found');
          }
        }
      } catch (err) {
        console.error('Failed to load company:', err);
        setError('Failed to load company data');
      } finally {
        setDataLoading(false);
      }
    };

    load();
  }, [user, authLoading, isWbAdmin, operatingCompanyId]);

  // Handle company picker change
  const handleCompanyChange = async (companyId: string) => {
    selectOperatingCompany(companyId);
    setSelectedCompanyId(companyId);
    setDataLoading(true);
    try {
      const comp = await loadCompanyById(companyId);
      setCompany(comp);
    } catch {
      setError('Failed to load company');
    } finally {
      setDataLoading(false);
    }
  };

  // Re-fetch current company after any card saves
  const handleRefresh = async () => {
    if (!selectedCompanyId) return;
    try {
      const comp = await loadCompanyById(selectedCompanyId);
      setCompany(comp);
      // Also refresh the picker list if WB admin
      if (isWbAdmin) {
        const companies = await loadAllCompanies();
        setAllCompanies(companies);
      }
    } catch {
      console.error('Failed to refresh company');
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-gray-900">
        <AppHeader />
        <div className="flex items-center justify-center py-24">
          <div className="text-gray-400">Loading...</div>
        </div>
      </div>
    );
  }

  if (!user || !hasCapability(user, 'viewSettings', userCompany)) {
    return null; // redirect will happen via useEffect
  }

  return (
    <div className="settings-page min-h-screen bg-gray-900">
      <AppHeader />

      <main className="settings-page-main max-w-7xl mx-auto px-4 py-4">
        {/* Loading / Error / Content */}
        {dataLoading ? (
          <div className="text-gray-400 text-center py-12">Loading company data...</div>
        ) : error ? (
          <div className="text-red-400 text-center py-12">{error}</div>
        ) : !company ? (
          <div className="min-h-0 flex flex-1 flex-col gap-4">
            <p className="text-sm text-gray-400">Select a company in the header to manage its settings.</p>
            <SettingsNavigation active="administration" onChange={() => {}} administrationOnly>
              <SettingsSection id="administration" title="Administration" active><AdministrationLinks /></SettingsSection>
            </SettingsNavigation>
          </div>
        ) : (
          <SettingsNavigation active={activeSection} onChange={setActiveSection} showAdministration={!hasFreeOwnerWorkspace(userCompany, user?.uid) && (hasCapability(user, 'viewAdmin', userCompany) || hasCapability(user, 'createDispatch', userCompany) || hasCapability(user, 'manageCompany', userCompany) || (!user.companyId && (hasCapability(user, 'viewTruthDebug', userCompany) || hasCapability(user, 'viewDiagnostics', userCompany))))}>
            <SettingsSection id="company" active={activeSection === 'company'} title="Company">
              <CompanyProfileCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              {user.role !== 'demo_viewer' && <CompanyJoinCodeCard companyId={company.id} />}
              <PackagesCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              {company.activePackages?.includes('independent-dispatch') &&
              <IndependentDispatchSetupCard companyId={company.id} canEdit={hasCapability(user, 'manageCompany', userCompany)} />}
              <BrandingCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
            </SettingsSection>
            <SettingsSection id="field" active={activeSection === 'field'} title="Field work">
              <CustomJobTypesCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)}
              prefillLabel={newJobTypeRequest?.label} prefillKey={newJobTypeRequest?.key} />
              <OperationsCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              <LevelReportsCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              <PhotosCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              <OilCompaniesCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              <SWDDirectoryCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
            </SettingsSection>
            <SettingsSection id="safety" active={activeSection === 'safety'} title="Safety & shifts">
              <JsaCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              {(hasCapability(user, 'viewSafety', userCompany) || hasCapability(user, 'manageSafety', userCompany) || hasCapability(user, 'viewSettings', userCompany)) && (
              <SpillNotificationCard
                company={company}
                onSave={handleRefresh}
                canEdit={hasCapability(user, 'manageSafety', userCompany)}
                actorUid={user.uid}
              />
            )}
              <EtcEndCard key={company.id} company={company} onSave={handleRefresh}
                canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              <WorkPeriodCard company={company} onSave={handleRefresh} />
            </SettingsSection>
            <SettingsSection id="billing" active={activeSection === 'billing'} title="Billing & rates">
              <InvoiceConfigCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              <NumberSeriesCard key={company.id} companyId={company.id} canEdit={hasCapability(user, 'manageCompany', userCompany)} operators={company.assignedOperators || []} />
              <RateSheetsCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)}
              onCreateJobType={label => { setActiveSection('field'); setNewJobTypeRequest({ label, key: Date.now() }); }} />
              <BillingConfigCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'editBilling', userCompany)} />
              <TicketTemplateCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
            </SettingsSection>
            <SettingsSection id="payroll" active={activeSection === 'payroll'} title="Payroll">
              <PayrollTemplateCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
              <PayConfigCard company={company} onSave={handleRefresh} canEdit={hasCapability(user, 'manageCompany', userCompany)} />
            </SettingsSection>
            <SettingsSection id="administration" active={activeSection === 'administration'} title="Administration"><AdministrationLinks /></SettingsSection>
            <SettingsSection id="access" active={activeSection === 'access'} title="Access & advanced">
              <RolesCard
              company={company}
              onSave={handleRefresh}
              canEdit={hasCapability(user, 'manageRolesAndCapabilities', userCompany)}
            />
              {isWbAdmin && <JobTypeRnDCard />}
            </SettingsSection>
          </SettingsNavigation>
        )}
      </main>
    </div>
  );
}
