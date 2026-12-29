import {settingsPatch} from '../saveOwnDriverSettings';
test('patch only the fields explicitly changed, including an empty trailer',()=>{
 expect(settingsPatch({truckNumber:' 102 ',trailerNumber:''})).toEqual({truckNumber:'102','profile/truckNumber':'102',trailerNumber:'','profile/trailerNumber':''});
});
test('identity, roles and shifts cannot be supplied as preferences',()=>{
 for(const item of [{},{roles:[]},{driverId:'a'},{isAdmin:true},{companyId:'x'},{shiftId:'x'},{'profile/x':'a'},{truckNumber:42},{signature:'<svg>'},{language:'xx'}])expect(()=>settingsPatch(item)).toThrow();
});
