import {zipSync, strToU8} from 'fflate';
import type {Ticket} from './tickets';

export const loadColumns = ['Source', 'Record ID', 'Ticket', 'Company ID', 'Customer', 'Date', 'Status',
  'Pickup', 'Destination', 'Type', 'Driver', 'Truck', 'Trailer', 'Pickup barrels', 'Drop-off barrels',
  'Top level', 'Bottom level', 'Recorded start', 'Recorded stop', 'Recorded hours', 'Notes',
  'Pickup API number', 'Destination API number', 'Destination ID'] as const;
export type LoadExportRow = Array<string | number | null>;
export type LoadExportFormat = 'csv' | 'xml' | 'json' | 'xlsx' | 'pdf';

export function ticketExportRows(tickets: Ticket[], companyId: string): LoadExportRow[] {
  if (!companyId || companyId === '__no_company_access__') throw Error('Select a company before exporting.');
  if (tickets.some(t => t.companyId !== companyId)) throw Error('Export contains a ticket from another company.');
  if (tickets.length > 10000) throw Error('Narrow the search to 10,000 tickets or fewer.');
  return tickets.map(t => ['WB Tickets', t.id, t.ticketNumber, t.companyId, t.company || t.customer,
    t.date, t.status, t.location, t.hauledTo, t.type, t.driver, t.truck, t.trailer,
    t.pickupBbls ?? (t.bbls || t.qty || null), t.dropoffBbls ?? null,
    t.top || null, t.bottom || null, t.startTime || null, t.stopTime || null, t.hours || null, t.notes || '',
    t.apiNo || null, t.disposalApiNo || null, null]);
}
function clean(value: string | number | null): string {
  return value === null ? '' : String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}
const xml = (value: string | number | null) => clean(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export function loadsCsv(rows: LoadExportRow[], columns: readonly string[] = loadColumns): string {
  const cell = (value: string | number | null) => {
    let text = clean(value);
    // Spreadsheet formula injection includes formulas hidden behind whitespace.
    if (typeof value !== 'number' && /^[\s]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return [Array.from(columns), ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
export function loadsXml(rows: LoadExportRow[], columns: readonly string[] = loadColumns): string {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<WellBuiltLoads schemaVersion="1">' + rows.map(row =>
    '<Load>' + columns.map((column, i) => row[i] === null ? `<Field name="${xml(column)}" unavailable="true"/>`
      : `<Field name="${xml(column)}">${xml(row[i] ?? null)}</Field>`).join('') + '</Load>').join('') + '</WellBuiltLoads>';
}
export function loadsJson(rows: LoadExportRow[]): string {
  return JSON.stringify({schemaVersion: 1, loads: rows.map(row => Object.fromEntries(loadColumns.map((name, i) => [name, row[i] ?? null])))}, null, 2);
}
export function loadsXlsx(rows: LoadExportRow[], columns: readonly string[] = loadColumns): Uint8Array {
  const col = (i: number) => {let label='';for(let n=i+1;n>0;n=Math.floor((n-1)/26))label=String.fromCharCode(65+(n-1)%26)+label;return label;};
  const sheet = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><sheetData>' +
    [Array.from(columns), ...rows].map((row, r) => `<row r="${r + 1}">` + row.map((v, i) => {
      const ref = col(i) + (r + 1);
      return typeof v === 'number' && Number.isFinite(v) ? `<c r="${ref}"><v>${v}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    }).join('') + '</row>').join('') + '</sheetData></worksheet>';
  const files: Record<string, string> = {
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Loads" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheet,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}

export async function loadsPdf(rows: LoadExportRow[]): Promise<Uint8Array> {
    if (rows.length > 500) throw Error('Narrow PDF exports to 500 records or fewer; use CSV or Excel for larger batches.');
    const [{jsPDF}, {default: autoTable}] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    const pdf = new jsPDF({format: 'letter'});
    rows.forEach((row, i) => {
      if (i) pdf.addPage();
      pdf.setFontSize(16); pdf.text('WellBuilt load record', 14, 16);
      pdf.setFontSize(10); pdf.text(`Ticket ${clean(row[2])} | Record ${i + 1} of ${rows.length}`, 14, 24);
      autoTable(pdf, {head: [['Field', 'Recorded value']],
        body: loadColumns.map((label, index) => [label, row[index] === null || row[index] === '' || row[index] === undefined
          ? 'Not recorded' : clean(row[index])]), startY: 30,
        styles: {fontSize: 9, cellPadding: 2.2, overflow: 'linebreak'},
        columnStyles: {0: {cellWidth: 42}}, margin: {top: 14, right: 14, bottom: 18, left: 14}});
    });
    for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      pdf.setPage(page); pdf.setFontSize(8); pdf.setTextColor(90);
      pdf.text(`Recorded data only | Page ${page} of ${pdf.getNumberOfPages()}`, 14, 270);
      pdf.setTextColor(0);
    }
    return new Uint8Array(pdf.output('arraybuffer'));
}

export async function downloadLoads(rows: LoadExportRow[], format: LoadExportFormat): Promise<void> {
  const name = 'wellbuilt-loads-' + new Date().toISOString().slice(0, 10);
  const content = format === 'csv' ? '\uFEFF' + loadsCsv(rows) : format === 'xml' ? loadsXml(rows)
    : format === 'json' ? loadsJson(rows) : format === 'pdf' ? await loadsPdf(rows) : loadsXlsx(rows);
  const type = {csv: 'text/csv;charset=utf-8', xml: 'application/xml;charset=utf-8', json: 'application/json',
    pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}[format];
  const blob = new Blob([typeof content === 'string' ? content : new Uint8Array(content).buffer], {type});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = name + '.' + format; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
