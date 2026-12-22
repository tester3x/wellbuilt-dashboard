export {
  requestDriverRegistration,
  checkDriverRegistrationStatus,
  authenticateDriver,
  driverChangeOwnPasscode,
  adminListPendingRegistrations,
  adminApproveDriverRegistration,
  adminRejectDriverRegistration,
  adminSetDriverPasscode,
  adminDeleteSecureDriver,
  registerStandaloneDriver,
  adminComputeLegacyHash,
} from './driverAuthCallables';

/**
 * Governed initial company binding for a canonical secure driver — created
 * server-side so profile binding and shift authority can never disagree.
 * NOT deployed yet; selector: --only functions:adminBindDriverCompany
 */
export { adminBindDriverCompany } from './companyBindingCallable';
export { createOwnerCompany, getOwnerCompanySetup } from './ownerCompanySignup';
export {
  requestCompanyOnboarding,
  adminListCompanyOnboardingRequests,
  adminApproveCompanyOnboarding,
  adminCreateCompanyWithJoinCode,
  getCompanyJoinCode,
  rotateCompanyJoinCode,
  rotateJoinCode,
  executeRotateJoinCode,
  decideRotateCompanyJoinCodeTenantAccess,
  decideRotateCompanyJoinCodeAccess,
  decideGetCompanyJoinCodeTenantAccess,
  decideGetCompanyJoinCodeAccess,
} from './companyOnboarding';
export {
  adminGetDashboardCatalog,
  adminGetDemoDriverRoster,
  adminGetWellPool,
  adminGetWellHistory,
  adminGetWellPerformance,
} from './adminDashboardCatalog';
export { dismissDispatch } from './dismissDispatchCallable';
export { staffWriteDispatch } from './staffWriteDispatchCallable';
export { staffAvailableWork } from './staffAvailableWork';
export { staffCancelAvailableProject } from './staffCancelAvailableProjectCallable';
export { staffIssueDispatchBatch } from './staffIssueDispatchBatchCallable';
export { staffReviseProject } from './staffReviseProjectCallable';
export { staffSetDispatchRemoval } from './staffSetDispatchRemovalCallable';
export { staffQueueNextProject } from './staffQueueNextProjectCallable';
export { onQueueCurrentInvoiceWritten, onQueueCurrentDispatchUpdated, onQueueCloseReceiptCreated } from './queueNextPromotion';
export { readDriverCommitmentState } from './driverCommitmentStateCallable';
export { staffExternalAssignmentDelivery } from './externalAssignmentDeliveryCallable';
export { staffIndependentDispatchJobs } from './independentDispatchJobsCallable';
export { staffIndependentDispatchDirectory } from './independentDispatchDirectoryCallable';
export { staffIndependentDriverProfiles } from './independentDriverProfilesCallable';
export { staffSetCompanyJobPackage } from './companyJobPackagesCallable';
export { staffSetTicketCorrectionPolicy } from './staffTicketCorrectionPolicy';
export { staffCreateExternalGuestLink, externalGuestAssignment } from './externalGuestAssignmentCallable';
export { adminSetOutsideDriverAccess } from './externalDriverCompanyAccess';
export { createDriverDispatchIfAbsent } from './createDriverDispatchCallable';
export { acceptDriverDispatch } from './acceptDriverDispatchCallable';
export { resolveExecutionBinding } from './resolveExecutionBindingCallable';
export { publishJobPacketRevision } from './jobPacketPublishCallable';
export { staffWriteRoleCapabilities } from './staffWriteRoleCapabilitiesCallable';
export { staffWriteDriverAssignment } from './staffWriteDriverAssignmentCallable';
export { staffWriteWellConfig } from './staffWriteWellConfigCallable';
export { staffWriteUserRoles } from './staffWriteUserRolesCallable';
export { inviteEmployee } from './inviteEmployeeCallable';
export { staffIngestDashboardPull } from './staffIngestDashboardPullCallable';
export { staffWriteDriverRoster } from './staffWriteDriverRosterCallable';
export { staffConvertApprovedDriverSecureLogin } from './staffConvertApprovedDriverSecureLogin';
export { upgradeOwnLegacyDriverLogin } from './upgradeOwnLegacyDriverLogin';
export { staffHydrateCanonicalIdentity } from './staffHydrateCanonicalIdentity';
export { staffRetireLegacyDriverLogin } from './staffRetireLegacyDriverLogin';
export { getOwnDriverHydration } from './getOwnDriverHydration';
export { syncDriverRouteBook } from './driverRouteBook';

export {
  ingestDriverPacket,
  reconcileDriverPacket,
  ingestWbmPull,
  ingestWbmFreshWaterDelivery,
  getWbmFreshWaterSupply,
  staffConfigureFreshWaterPad,
  staffListFreshWaterPads,
  ingestWbmFreshWaterGroupDelivery,
  getWbmFreshWaterTankGroups,
  staffConfigureFreshWaterTankGroup,
  staffListFreshWaterTankGroups,
  ingestWbmEdit,
  upsertDriverShift,
  resolveActiveDriverShift,
  staffResolveCompanyDriverShifts,
  claimDriverShift,
  closeDriverShift,
  recordDepartReturn,
  recordReturnAbandoned,
  submitJsaRecord,
  updateDriverProfile,
  signalDriverLogout,
  getDriverReferenceBundle,
  getDriverWellConfig,
  getDriverOutgoingStatus,
  getDriverWellPerformance,
  bootstrapWbmSession,
  requestStorageUploadPath,
  upsertDriverInvoice,
  upsertDriverDispatch,
  sendChatMessage,
  getPublicClientMeta,
} from './operational';

/** Authenticated cold-start secure session verification (side-effect free). */
export { verifyDriverSession } from './verifyDriverSession';

/** Staff-only reviewed WhatsApp historical pull import. */
export { previewHistoricalPullImport, applyHistoricalPullImport } from '../imports/pullImportCallable';
