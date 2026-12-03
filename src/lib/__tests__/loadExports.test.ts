import {test} from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync, strFromU8} from 'fflate';
import type {Ticket} from '../tickets';
import {loadsCsv, loadsXml, loadsJson, loadsXlsx, loadsPdf, ticketExportRows} from '../loadExports';
const t = {id:'test-record', ticketNumber:'TEST-1', companyId:'test-hauler', company:'Test Operator',
  location:'Test Well', notes:' \t=HYPERLINK("bad")\nNote & < >', pickupBbls:140, dropoffBbls:0,
  top:'', bottom:'', startTime:'', stopTime:'', hours:''} as Ticket;
test('export enforces a selected tenant and does not turn unknowns into zero', () => {
  assert.throws(() => ticketExportRows([t], 'other'));
  assert.throws(() => ticketExportRows([t], ''));
  const row=ticketExportRows([t], 'test-hauler')[0];
  assert.equal(row[13],140); assert.equal(row[14],0); assert.equal(row[15],null); assert.equal(row[17],null);
});
test('CSV quotes embedded newlines/quotes and prevents spreadsheet formulas', () => {
  const csv=loadsCsv(ticketExportRows([t], 'test-hauler'));
  assert(csv.includes('"\' \t=HYPERLINK(""bad"")\nNote & < >"'));
});
test('XML escapes content and explicitly marks unavailable fields', () => {
  const xml=loadsXml(ticketExportRows([t], 'test-hauler'));
  assert(xml.includes('Note &amp; &lt; &gt;')); assert(xml.includes('name="Top level" unavailable="true"'));
});
test('JSON preserves numeric zero separately from unknown', () => {
  const out=JSON.parse(loadsJson(ticketExportRows([t], 'test-hauler'))).loads[0];
  assert.equal(out['Drop-off barrels'],0); assert.equal(out['Top level'],null);
});
test('XLSX is a real OOXML workbook with text cells, not executable formulas', () => {
  const zip=unzipSync(loadsXlsx(ticketExportRows([t], 'test-hauler')));
  assert(zip['[Content_Types].xml']); assert(zip['xl/workbook.xml']);
  const sheet=strFromU8(zip['xl/worksheets/sheet1.xml']);
  assert(sheet.includes('<c r="N2"><v>140</v></c>'));
  assert(sheet.includes('<c r="O2"><v>0</v></c>'));
  assert(sheet.includes('t="inlineStr"')); assert(!sheet.includes('<f>'));
});
test('PDF renderer produces a real document using the same exported rows', async () => {
  const pdf=await loadsPdf(ticketExportRows([t], 'test-hauler'));
  assert.equal(new TextDecoder().decode(pdf.slice(0,5)),'%PDF-');
  assert(pdf.length>1000);
});
test('extended report columns beyond Z have valid Excel addresses',()=>{
  const columns=Array.from({length:29},(_,i)=>'Column '+i);
  const sheet=strFromU8(unzipSync(loadsXlsx([columns],columns))['xl/worksheets/sheet1.xml']);
  assert(sheet.includes('r="AA1"'));assert(sheet.includes('r="AC2"'));
});
