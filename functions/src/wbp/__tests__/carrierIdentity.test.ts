import {carrierIdentity,verifiedCarrierAccess} from '../carrierIdentity';
test('carrier key golden vector matches both native producers without guessing aliases',()=>{
  expect(carrierIdentity('Example Hauling LLC').key).toBe('5bc2e38665bc99407a95c5163106db9d9a52101e6f31a3649b3486613b5547e7');
  expect(carrierIdentity(' EXAMPLE  HAULING LLC ').key).toBe(carrierIdentity('Example Hauling LLC').key);
  expect(carrierIdentity('Example Hauling, LLC').key).not.toBe(carrierIdentity('Example Hauling LLC').key);
  expect(carrierIdentity('Example Hauling').key).not.toBe(carrierIdentity('Example Hauling LLC').key);
  expect(carrierIdentity('EHL').key).not.toBe(carrierIdentity('Example Hauling LLC').key);
  expect(carrierIdentity(' Example  Hauling LLC ').printedName).toBe('Example  Hauling LLC');
});
test('missing and placeholder carriers never become a guessed company or public catchall',()=>{
  for(const value of [null,'',' ','Unknown','N/A','not recorded','—','x\ny']) expect(()=>carrierIdentity(value)).toThrow();
});
test('only an enabled verified grant to the exact account permits carrier access',()=>{
  expect(verifiedCarrierAccess({companyId:'one',verified:true,enabled:true},'one')).toBe(true);
  for(const grant of [null,{companyId:'one'},{companyId:'two',verified:true,enabled:true},{companyId:'one',verified:false,enabled:true},{companyId:'one',verified:true,enabled:false}])
    expect(verifiedCarrierAccess(grant,'one')).toBe(false);
});
