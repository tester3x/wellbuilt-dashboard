import {buildProcessedRecord, ProcessedComputedFields} from '../processedRecord';
test('optional destination survives canonical processing without changing measurements',()=>{
  const raw={packetId:'test-packet',wellName:'Test Well',tankLevelFeet:18.5,bblsTaken:140,
    destinationName:'Hydro Clear',destinationId:'facility-1',destinationApiNumber:'03-001-00001'};
  const result=buildProcessedRecord(raw,{packetId:'test-packet',tankTopInches:222,tankAfterInches:200} as ProcessedComputedFields);
  expect(result).toMatchObject(raw);expect(result.tankTopInches).toBe(222);expect(result.tankAfterInches).toBe(200);
  expect(result.destinationApiNumber).toBe('03-001-00001');
});
test('legacy packets remain valid without destination',()=>{
  const result=buildProcessedRecord({packetId:'legacy',wellName:'Test Well',bblsTaken:140},{packetId:'legacy'} as ProcessedComputedFields);
  expect(result).not.toHaveProperty('destinationName');expect(result.bblsTaken).toBe(140);
});
