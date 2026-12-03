import {loadColumns, loadsCsv, loadsXml, loadsXlsx, type LoadExportFormat} from './loadExports';
import {registerExportRows, registerTotals, type ArchiveRow, type ArchiveFilter} from './wbpRegister';
const COVERAGE = 'Loads recorded through WBP';
export async function reconciliationPdf(rows: ArchiveRow[], filter: ArchiveFilter): Promise<Uint8Array> {
  if(rows.length>2000)throw Error('Narrow PDF reports to 2,000 records; use CSV or Excel for larger windows.');
  const [{jsPDF},{default:autoTable}]=await Promise.all([import('jspdf'),import('jspdf-autotable')]);
  const pdf=new jsPDF({orientation:'landscape',format:'letter'}), totals=registerTotals(rows);
  const stamp=(v:string|null)=>v?new Intl.DateTimeFormat('en-US',{timeZone:filter.timeZone,dateStyle:'short',timeStyle:'short',hourCycle:'h23'}).format(new Date(v)):'Not recorded';
  const basis={startedAtUTC:'Ticket start',actualPickupTimeUTC:'Actual pickup',completedAtUTC:'Completed',firstRecordedAtUTC:'First recorded by WBP'}[filter.timeBasis];
  pdf.setFontSize(16);pdf.text('WBP load reconciliation',14,15);
  pdf.setFontSize(9);pdf.text(COVERAGE,14,22);
  pdf.text(`From ${stamp(filter.startUTC)} to before ${stamp(filter.endUTC)} | ${filter.timeZone} | ${basis}`,14,29);
  const filters=pdf.splitTextToSize(`Pickup: ${filter.well||'All'} | Destination: ${filter.destination||'All'} | Search: ${filter.search||'All'}`,250);
  pdf.text(filters,14,36);
  const summaryY=39+filters.length*4;
  pdf.setFontSize(11);pdf.text(`${totals.loads} load records | ${totals.knownBarrels.toLocaleString('en-US')} bbl ${totals.missingBarrels?'known subtotal':'recorded total'}`,14,summaryY);
  pdf.setFontSize(9);
  pdf.text(totals.missingBarrels?`${totals.missingBarrels} ${totals.missingBarrels===1?'load has':'loads have'} unknown barrels. The total is incomplete.`:'All matched load records have a recorded barrel quantity.',14,summaryY+6);
  autoTable(pdf,{head:[['Ticket','Printed carrier','Driver','Pickup','Destination','Barrels',basis,'Stage']],
    body:rows.map(row=>[row.capture.ticketNumber,row.capture.haulingCompany,row.capture.driverName,row.capture.wellName,row.capture.destinationName||'Not recorded',
      row.capture.barrelsPulled===null?'Unknown':String(row.capture.barrelsPulled),stamp(row[filter.timeBasis]),row.capture.stage.replace('_',' ')]),
    startY:summaryY+11,styles:{fontSize:8.5,cellPadding:2},margin:{top:14,left:14,right:14,bottom:18}});
  for(let i=1;i<=pdf.getNumberOfPages();i++){
    pdf.setPage(i);pdf.setFontSize(8);pdf.setTextColor(80);
    pdf.text(`WBP records only. Reprints count once. ${totals.prePickup} pre-pickup records excluded from the volume total.`,14,204);
    pdf.text(`Page ${i} of ${pdf.getNumberOfPages()}`,250,204,{align:'right'});
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}
export function reconciliationExportData(rows:ArchiveRow[],companyId:string,filter:ArchiveFilter){
  const columns=[...loadColumns,'Printed carrier','Time basis','Window start UTC','Window end UTC','Time zone','Coverage'];
  const records=registerExportRows(rows,companyId,filter.timeBasis).map((row,i)=>[...row,rows[i].capture.haulingCompany,filter.timeBasis,filter.startUTC,filter.endUTC,filter.timeZone,COVERAGE]);
  return {columns,records};
}
export async function downloadReconciliation(rows:ArchiveRow[],companyId:string,filter:ArchiveFilter,format:LoadExportFormat){
  const {columns,records}=reconciliationExportData(rows,companyId,filter);
  const content=format==='pdf'?await reconciliationPdf(rows,filter):format==='csv'?'\uFEFF'+loadsCsv(records,columns):format==='xml'?loadsXml(records,columns)
    :format==='xlsx'?loadsXlsx(records,columns):JSON.stringify({schemaVersion:1,coverage:COVERAGE,filter,totals:registerTotals(rows),
      records:records.map(row=>Object.fromEntries(columns.map((name,i)=>[name,row[i]??null])))},null,2);
  const mime={pdf:'application/pdf',csv:'text/csv;charset=utf-8',xml:'application/xml',json:'application/json',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}[format];
  const blob=new Blob([typeof content==='string'?content:new Uint8Array(content).buffer],{type:mime});
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`wbp-loads-${filter.startUTC.slice(0,10)}.${format}`;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
