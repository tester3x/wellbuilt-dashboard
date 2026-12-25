const mockUpdate = jest.fn(), mockCapability = jest.fn(), mockAdmin = jest.fn();
jest.mock('firebase-functions/v2/https', () => ({onCall: (f: unknown) => f, HttpsError: Error}));
jest.mock('firebase-admin', () => ({firestore: () => ({collection: () => ({doc: (id:string) => ({
  update: (data:unknown) => mockUpdate(id,data), get: async () => ({data:()=>({})})
})})})}));
jest.mock('../trustedStaffAuthority',()=>({requireTrustedCompanyCapability:(...args:unknown[])=>mockCapability(...args)}));
jest.mock('../../admin/authority',()=>({authorizeAdminCall:()=>mockAdmin()}));
import {staffSetEtcEndMode} from '../staffSetEtcEndMode';
const call = (mode:unknown,token={},extra={}) => (staffSetEtcEndMode as any)({auth:{uid:'actor',token},data:{companyId:'co',mode,...extra}});
beforeEach(()=>jest.clearAllMocks());
test.each(['prompt','independent','linked'])('scoped %s',async mode=>{
  mockCapability.mockResolvedValue({companyId:'co'});
  await call(mode);
  expect(mockCapability).toHaveBeenCalledWith('actor','manageCompany');
  expect(mockUpdate).toHaveBeenCalledWith('co',{etcEndMode:mode});
});
test('reject missing session, foreign company, invalid and extra fields and revoked admin',async()=>{
  mockCapability.mockResolvedValue({companyId:'other'}); mockAdmin.mockReturnValue({ok:false});
  for(const p of [(staffSetEtcEndMode as any)({}),call('linked'),call('off'),call('linked',{wellbuiltAdmin:true}),call('prompt',{}, {other:true})])
    await expect(p).rejects.toThrow();
  expect(mockUpdate).not.toHaveBeenCalled();
});
