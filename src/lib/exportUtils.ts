import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  DailySheetRowDoc,
  NormalizedRecord,
  PiRecEntryDoc,
  RmbLedgerEntryDoc,
  StoreDoc,
  SupplierDoc,
  WarehouseEntryDoc,
} from '../types/ledger';

export type CellValue = string | number | boolean | null | undefined;

export interface ExcelSheetSpec {
  name: string;
  headers?: string[];
  rows: CellValue[][];
}

function sanitizeSheetName(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[\\/?*[\]:]/g, ' ').trim();
  const capped = (cleaned || fallback).slice(0, 31);
  return capped || 'Sheet';
}

function sanitizeFilename(raw: string, ext: string): string {
  const base = raw
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return `${base || 'ledgergrid-export'}.${ext}`;
}

export function exportToExcel(filenameBase: string, sheets: ExcelSheetSpec[]): void {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  for (let idx = 0; idx < sheets.length; idx++) {
    const spec = sheets[idx];
    let name = sanitizeSheetName(spec.name, `Sheet ${idx + 1}`);
    if (usedNames.has(name)) {
      let suffix = 2;
      while (usedNames.has(`${name.slice(0, 27)}_${suffix}`)) {
        suffix++;
      }
      name = `${name.slice(0, 27)}_${suffix}`;
    }
    usedNames.add(name);

    const aoa: CellValue[][] = [];
    if (spec.headers && spec.headers.length > 0) {
      aoa.push(spec.headers);
    }
    for (const r of spec.rows) {
      aoa.push(r.map((cell) => (cell === null || cell === undefined ? '' : cell)));
    }

    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Auto-size columns reasonably based on content
    const colWidths: { wch: number }[] = [];
    for (const row of aoa) {
      row.forEach((cell, cIdx) => {
        const len = String(cell ?? '').length;
        const clamped = Math.min(48, Math.max(10, len + 2));
        if (!colWidths[cIdx] || clamped > colWidths[cIdx].wch) {
          colWidths[cIdx] = { wch: clamped };
        }
      });
    }
    ws['!cols'] = colWidths;

    XLSX.utils.book_append_sheet(wb, ws, name);
  }

  XLSX.writeFile(wb, sanitizeFilename(filenameBase, 'xlsx'));
}

export interface PdfExportOptions {
  filenameBase: string;
  title: string;
  subtitle?: string;
  summary?: { label: string; value: string }[];
  headers: string[];
  rows: CellValue[][];
  cellTextColor?: (rowIndex: number, colIndex: number, value: string) => [number, number, number] | null;
  footerNote?: string;
  orientation?: 'portrait' | 'landscape';
}

export function exportToPdf(options: PdfExportOptions): void {
  const orientation =
    options.orientation || (options.headers.length > 6 ? 'landscape' : 'portrait');
  const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 36;

  // Brand header bar
  doc.setFillColor(15, 118, 110); // teal-700
  doc.rect(0, 0, pageWidth, 10, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(options.title, marginX, 38);

  let cursorY = 54;
  if (options.subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text(options.subtitle, marginX, cursorY);
    cursorY += 14;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(`Generated ${new Date().toISOString().slice(0, 10)} · LedgerGrid`, marginX, cursorY);
  cursorY += 16;

  if (options.summary && options.summary.length > 0) {
    const gap = 8;
    const usable = pageWidth - marginX * 2;
    const boxW = (usable - gap * (options.summary.length - 1)) / options.summary.length;
    options.summary.forEach((item, i) => {
      const x = marginX + i * (boxW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, cursorY, boxW, 38, 4, 4, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(item.label, x + 8, cursorY + 13, { maxWidth: boxW - 16 });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(item.value, x + 8, cursorY + 29, { maxWidth: boxW - 16 });
    });
    cursorY += 50;
  }

  const body = options.rows.map((r) =>
    r.map((c) => (c === null || c === undefined ? '' : String(c)))
  );

  autoTable(doc, {
    startY: cursorY,
    head: [options.headers],
    body,
    margin: { left: marginX, right: marginX, bottom: 32 },
    styles: {
      fontSize: options.headers.length > 10 ? 6.5 : 8,
      cellPadding: options.headers.length > 10 ? 3.5 : 5,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: options.headers.length > 10 ? 6.5 : 8,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    didParseCell: (data) => {
      if (data.section === 'body' && options.cellTextColor) {
        const text = Array.isArray(data.cell.text) ? data.cell.text.join(' ') : String(data.cell.text || '');
        const color = options.cellTextColor(data.row.index, data.column.index, text);
        if (color) {
          data.cell.styles.textColor = color;
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      if (options.footerNote) {
        doc.text(options.footerNote, marginX, pageHeight - 16);
      }
      doc.text(
        `Page ${data.pageNumber} of ${pageCount}`,
        pageWidth - marginX,
        pageHeight - 16,
        { align: 'right' }
      );
    },
  });

  doc.save(sanitizeFilename(options.filenameBase, 'pdf'));
}

export function exportFullWorkspaceExcel(params: {
  businessName: string;
  stores: StoreDoc[];
  suppliers: SupplierDoc[];
  records: NormalizedRecord[];
  dailyRows: DailySheetRowDoc[];
  rmbEntries: RmbLedgerEntryDoc[];
}): void {
  const { businessName, stores, suppliers, records, dailyRows, rmbEntries } = params;
  const dateStamp = new Date().toISOString().slice(0, 10);

  const ledgerToRows = (list: NormalizedRecord[], isInvoice: boolean) =>
    list
      .slice()
      .sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''))
      .map((r) =>
        isInvoice
          ? [
              r.dateIso || '',
              r.reference,
              r.storeName,
              r.division,
              r.party,
              Number(r.amount.toFixed(2)),
              r.paymentMethod,
              r.status,
              r.notes,
            ]
          : [
              r.dateIso || '',
              r.reference,
              r.storeName,
              r.division,
              r.party,
              r.item,
              Number(r.amount.toFixed(2)),
              r.paymentMethod,
              r.status,
              r.notes,
            ]
      );

  const sheets: ExcelSheetSpec[] = [
    {
      name: 'Summary',
      headers: ['Metric', 'Value'],
      rows: [
        ['Business', businessName],
        ['Exported On', dateStamp],
        ['Stores', stores.length],
        ['Suppliers', suppliers.length],
        ['Daily Sheet Rows', dailyRows.length],
        ['Sales Invoices', records.filter((r) => r.category === 'sales').length],
        ['Purchase Invoices', records.filter((r) => r.category === 'purchases').length],
        ['Daily Expenses', records.filter((r) => r.category === 'transactions').length],
        ['Payments', records.filter((r) => r.category === 'payments').length],
        ['Employee Entries', records.filter((r) => r.category === 'employees').length],
        ['Rand-RMB Entries', rmbEntries.length],
      ],
    },
    {
      name: 'Daily Store Sheet',
      headers: [
        'Date',
        'Store',
        'Division',
        'Net Cash',
        'Card Sale',
        'EFT',
        'Total Sale',
        'Till Cash Out',
        'Expense',
        'EXP Details',
        'Stock In',
        'Purchases',
        'Cash In',
        'Cash Out',
        'Remarks',
      ],
      rows: dailyRows.map((d) => [
        d.dateIso,
        d.storeName,
        d.division,
        Number(d.netCash.toFixed(2)),
        Number(d.cardSale.toFixed(2)),
        Number(d.eftSale.toFixed(2)),
        Number((d.netCash + d.cardSale + d.eftSale).toFixed(2)),
        Number(d.tillCashOut.toFixed(2)),
        Number(d.expense.toFixed(2)),
        d.expenseDetails,
        Number(d.stockTransferIn.toFixed(2)),
        Number(d.purchases.toFixed(2)),
        Number(d.cashIn.toFixed(2)),
        Number(d.cashOut.toFixed(2)),
        d.remarks,
      ]),
    },
    {
      name: 'Sales Invoices',
      headers: [
        'Date',
        'Invoice / Ref',
        'Store',
        'Division',
        'Customer',
        'Invoice Total',
        'Payment Method',
        'Status',
        'Notes',
      ],
      rows: ledgerToRows(
        records.filter((r) => r.category === 'sales'),
        true
      ),
    },
    {
      name: 'Purchase Invoices',
      headers: [
        'Date',
        'Invoice / Ref',
        'Store',
        'Division',
        'Supplier',
        'Invoice Total',
        'Payment Method',
        'Status',
        'Notes',
      ],
      rows: ledgerToRows(
        records.filter((r) => r.category === 'purchases'),
        true
      ),
    },
    {
      name: 'Daily Expenses',
      headers: [
        'Date',
        'Reference',
        'Store',
        'Division',
        'Party',
        'Details',
        'Amount',
        'Payment Method',
        'Status',
        'Notes',
      ],
      rows: ledgerToRows(
        records.filter((r) => r.category === 'transactions'),
        false
      ),
    },
    {
      name: 'Payments',
      headers: [
        'Date',
        'Reference',
        'Store',
        'Division',
        'Party',
        'Details',
        'Amount',
        'Payment Method',
        'Status',
        'Notes',
      ],
      rows: ledgerToRows(
        records.filter((r) => r.category === 'payments'),
        false
      ),
    },
    {
      name: 'Employees',
      headers: [
        'Date',
        'Employee',
        'Store',
        'Division',
        'Description',
        'Money Taken',
        'Salary / Repaid',
        'Owed',
        'Status',
        'Notes',
      ],
      rows: records
        .filter((r) => r.category === 'employees')
        .map((r) => [
          r.dateIso || '',
          r.employeeName || r.party,
          r.storeName,
          r.division,
          r.item,
          Number(r.moneyTaken.toFixed(2)),
          Number(r.moneyRepaid.toFixed(2)),
          Number(r.moneyOwed.toFixed(2)),
          r.status,
          r.notes,
        ]),
    },
    {
      name: 'Suppliers',
      headers: ['Name', 'Contact', 'Phone', 'Country', 'Currency', 'Status', 'Notes'],
      rows: suppliers.map((s) => [
        s.name,
        s.contactName,
        s.phone,
        s.country,
        s.currency,
        s.active ? 'Active' : 'Inactive',
        s.notes,
      ]),
    },
    {
      name: 'Stores',
      headers: ['Store Name', 'Division', 'Location', 'Manager', 'Status'],
      rows: stores.map((s) => [
        s.name,
        s.division,
        s.location,
        s.managerName,
        s.active ? 'Active' : 'Inactive',
      ]),
    },
  ];

  if (rmbEntries.length > 0) {
    sheets.push({
      name: 'Rand-RMB Ledger',
      headers: [
        'Date',
        'Agent',
        'Type',
        'Currency',
        'Description',
        'Rand / Money Taken / Payment',
        'Rate',
        'RMB',
        'PKR',
        'Taken RMB',
        'Notes',
      ],
      rows: rmbEntries.map((e) => [
        e.dateIso,
        e.agentName,
        e.entryType,
        e.foreignCurrency || 'RMB',
        e.description,
        Number(e.randAmount.toFixed(2)),
        e.exchangeRate || '',
        Number(e.rmbIn.toFixed(2)),
        Number((e.pkrAmount || 0).toFixed(2)),
        Number(e.takenRmb.toFixed(2)),
        e.notes,
      ]),
    });
  }

  exportToExcel(`${businessName}-full-backup-${dateStamp}`, sheets);
}

export function exportStoreBackupExcel(params: {
  store: StoreDoc;
  records: NormalizedRecord[];
  dailyRows: DailySheetRowDoc[];
  rmbEntries: RmbLedgerEntryDoc[];
  warehouseEntries?: WarehouseEntryDoc[];
}): void {
  const { store, records, dailyRows, rmbEntries, warehouseEntries = [] } = params;
  const dateStamp = new Date().toISOString().slice(0, 10);

  const sheets: ExcelSheetSpec[] = [
    {
      name: 'Store Summary',
      headers: ['Field', 'Value'],
      rows: [
        ['Store Name', store.name],
        ['Division', store.division],
        ['Location', store.location || '—'],
        ['Manager', store.managerName || '—'],
        ['Status', store.active ? 'Active' : 'Inactive'],
        ['Backed Up On', dateStamp],
        ['Daily Cashbook Rows', dailyRows.length],
        ['Ledger Entries', records.length],
        ['Linked Agent Payments', rmbEntries.length],
        ['WH Balance Sheets Entries', warehouseEntries.length],
        ['Total Transactions', dailyRows.length + records.length + rmbEntries.length + warehouseEntries.length],
      ],
    },
    {
      name: 'Daily Store Sheet',
      headers: [
        'Date',
        'Store',
        'Division',
        'Net Cash',
        'Card Sale',
        'EFT',
        'Total Sale',
        'Till Cash Out',
        'Expense',
        'EXP Details',
        'Stock In',
        'Purchases',
        'Cash In',
        'Cash Out',
        'Remarks',
      ],
      rows: dailyRows
        .slice()
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .map((d) => [
          d.dateIso,
          d.storeName,
          d.division,
          Number(d.netCash.toFixed(2)),
          Number(d.cardSale.toFixed(2)),
          Number(d.eftSale.toFixed(2)),
          Number((d.netCash + d.cardSale + d.eftSale).toFixed(2)),
          Number(d.tillCashOut.toFixed(2)),
          Number(d.expense.toFixed(2)),
          d.expenseDetails,
          Number(d.stockTransferIn.toFixed(2)),
          Number(d.purchases.toFixed(2)),
          Number(d.cashIn.toFixed(2)),
          Number(d.cashOut.toFixed(2)),
          d.remarks,
        ]),
    },
    {
      name: 'Ledger Entries',
      headers: [
        'Date',
        'Category',
        'Reference',
        'Party',
        'Item / Description',
        'Employee',
        'Amount',
        'Money Taken',
        'Money Repaid',
        'Money Owed',
        'Payment Method',
        'Status',
        'Notes',
      ],
      rows: records
        .slice()
        .sort((a, b) => (a.dateIso || '').localeCompare(b.dateIso || ''))
        .map((r) => [
          r.dateIso || '',
          r.category,
          r.reference,
          r.party,
          r.item,
          r.employeeName,
          Number(r.amount.toFixed(2)),
          Number(r.moneyTaken.toFixed(2)),
          Number(r.moneyRepaid.toFixed(2)),
          Number(r.moneyOwed.toFixed(2)),
          r.paymentMethod,
          r.status,
          r.notes,
        ]),
    },
  ];

  if (rmbEntries.length > 0) {
    sheets.push({
      name: 'Linked Agent Payments',
      headers: [
        'Date',
        'Agent',
        'Type',
        'Description',
        'Amount (R)',
        'Linked Cash Out (R)',
        'Notes',
      ],
      rows: rmbEntries
        .slice()
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .map((e) => [
          e.dateIso,
          e.agentName,
          e.entryType,
          e.description,
          Number(e.randAmount.toFixed(2)),
          Number((e.linkedCashOutAmount || 0).toFixed(2)),
          e.notes,
        ]),
    });
  }

  if (warehouseEntries.length > 0) {
    sheets.push({
      name: 'WH Balance Sheets',
      headers: [
        'Date',
        'Type',
        'POS / Ref',
        'Description',
        'Base Cost',
        'Markup %',
        'Markup Amount',
        'Total Billed / Paid',
        'Method',
        'Notes',
      ],
      rows: warehouseEntries
        .slice()
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .map((w) => [
          w.dateIso,
          w.entryType,
          w.poReference,
          w.description,
          Number(w.costAmount.toFixed(2)),
          w.markupPercent || 0,
          Number(w.markupAmount.toFixed(2)),
          Number(w.totalAmount.toFixed(2)),
          w.paymentMethod,
          w.notes,
        ]),
    });
  }

  exportToExcel(`backup-store-${store.name}-${dateStamp}`, sheets);
}

export function exportSupplierBackupExcel(params: {
  supplier: SupplierDoc;
  records: NormalizedRecord[];
  rmbEntries: RmbLedgerEntryDoc[];
  piRecEntries?: PiRecEntryDoc[];
}): void {
  const { supplier, records, rmbEntries, piRecEntries = [] } = params;
  const dateStamp = new Date().toISOString().slice(0, 10);

  const sheets: ExcelSheetSpec[] = [
    {
      name: 'Supplier Summary',
      headers: ['Field', 'Value'],
      rows: [
        ['Supplier Name', supplier.name],
        ['Contact', supplier.contactName || '—'],
        ['Phone / WeChat', supplier.phone || '—'],
        ['Country', supplier.country || '—'],
        ['Currency', supplier.currency],
        ['Status', supplier.active ? 'Active' : 'Inactive'],
        ['Backed Up On', dateStamp],
        ['Ledger Transactions', records.length],
        ['Agent Statement Entries', rmbEntries.length],
        ['Supp INV & Bal Entries', piRecEntries.length],
        ['Total Transactions', records.length + rmbEntries.length + piRecEntries.length],
      ],
    },
    {
      name: 'Ledger Transactions',
      headers: [
        'Date',
        'Category',
        'Reference',
        'Store',
        'Division',
        'Item / Description',
        'Amount',
        'Money Repaid',
        'Money Owed',
        'Payment Method',
        'Status',
        'Notes',
      ],
      rows: records
        .slice()
        .sort((a, b) => (a.dateIso || '').localeCompare(b.dateIso || ''))
        .map((r) => [
          r.dateIso || '',
          r.category,
          r.reference,
          r.storeName,
          r.division,
          r.item,
          Number(r.amount.toFixed(2)),
          Number(r.moneyRepaid.toFixed(2)),
          Number(r.moneyOwed.toFixed(2)),
          r.paymentMethod,
          r.status,
          r.notes,
        ]),
    },
  ];

  if (rmbEntries.length > 0) {
    sheets.push({
      name: 'Agent Statement Entries',
      headers: [
        'Date',
        'Agent',
        'Type',
        'Currency',
        'Description',
        'Rand / Money Taken / Payment',
        'Rate',
        'RMB',
        'PKR',
        'Taken RMB',
        'Notes',
      ],
      rows: rmbEntries
        .slice()
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .map((e) => [
          e.dateIso,
          e.agentName,
          e.entryType,
          e.foreignCurrency || 'RMB',
          e.description,
          Number(e.randAmount.toFixed(2)),
          e.exchangeRate || '',
          Number(e.rmbIn.toFixed(2)),
          Number((e.pkrAmount || 0).toFixed(2)),
          Number(e.takenRmb.toFixed(2)),
          e.notes,
        ]),
    });
  }

  if (piRecEntries.length > 0) {
    sheets.push({
      name: 'Supp INV & Bal',
      headers: [
        'Date',
        'Type',
        'Currency',
        'PI #',
        'Container / Shipment',
        'Status',
        'Description',
        'Amount',
        'Received So Far',
        'Payment Method',
        'Source Branch',
        'Linked RMB Agent',
        'Notes',
      ],
      rows: piRecEntries
        .slice()
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .map((e) => [
          e.dateIso,
          e.entryType,
          e.currency,
          e.piReference,
          e.containerRef,
          e.shipmentStatus,
          e.description,
          Number(e.amount.toFixed(2)),
          Number((e.receivedAmount || 0).toFixed(2)),
          e.paymentMethod,
          e.sourceStoreName || '',
          e.linkedRmbAgent || '',
          e.notes,
        ]),
    });
  }

  exportToExcel(`backup-supplier-${supplier.name}-${dateStamp}`, sheets);
}

export function exportAgentBackupExcel(params: {
  agentName: string;
  isRandMode: boolean;
  entries: RmbLedgerEntryDoc[];
}): void {
  const { agentName, isRandMode, entries } = params;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const order = (t: RmbLedgerEntryDoc['entryType']) => (t === 'opening' ? 0 : 1);
  const sorted = entries
    .slice()
    .sort(
      (a, b) =>
        a.dateIso.localeCompare(b.dateIso) ||
        order(a.entryType) - order(b.entryType) ||
        (a.entryTime || '').localeCompare(b.entryTime || '')
    );

  let balance = 0;
  const rows = sorted.map((r) => {
    const isPkr = r.foreignCurrency === 'PKR' || ((r.pkrAmount || 0) > 0 && !(r.rmbIn > 0));
    if (isRandMode) {
      if (r.entryType === 'opening' || r.entryType === 'deposit') {
        balance += r.randAmount;
      } else {
        balance -= r.randAmount;
      }
      const cleanBal = Math.abs(balance) < 0.005 ? 0 : balance;
      return [
        r.dateIso,
        r.entryType,
        r.description,
        r.entryType === 'deposit' && !isPkr && r.rmbIn ? Number(r.rmbIn.toFixed(2)) : '',
        r.entryType === 'deposit' && isPkr && r.pkrAmount ? Number(r.pkrAmount.toFixed(2)) : '',
        r.entryType === 'deposit' && r.exchangeRate ? r.exchangeRate : '',
        r.entryType !== 'payout' && r.randAmount ? Number(r.randAmount.toFixed(2)) : '',
        r.entryType === 'payout' && r.randAmount ? Number(r.randAmount.toFixed(2)) : '',
        Number(cleanBal.toFixed(2)),
        r.sourceStoreName || '',
        r.notes,
      ];
    }

    balance = balance + r.rmbIn - r.takenRmb;
    const cleanBal = Math.abs(balance) < 0.005 ? 0 : balance;
    return [
      r.dateIso,
      r.entryType,
      r.description,
      r.randAmount ? Number(r.randAmount.toFixed(2)) : '',
      r.exchangeRate || '',
      Number(r.rmbIn.toFixed(2)),
      r.takenRmb ? Number(r.takenRmb.toFixed(2)) : '',
      Number(cleanBal.toFixed(2)),
      r.sourceStoreName || '',
      r.notes,
    ];
  });

  const headers = isRandMode
    ? [
        'Date',
        'Type',
        'Description',
        'RMB (¥)',
        'PKR (Rs)',
        'Rate',
        'Money Taken (R)',
        'Payment (R)',
        'Balance (R)',
        'Source Store COH',
        'Notes',
      ]
    : [
        'Date',
        'Type',
        'Description / Supplier',
        'Rand (R)',
        'Rate',
        'RMB In (¥)',
        'Taken RMB (¥)',
        `RMB With ${agentName} (¥)`,
        'Source Store COH',
        'Notes',
      ];

  exportToExcel(`backup-agent-${agentName}-${dateStamp}`, [
    {
      name: 'Agent Summary',
      headers: ['Field', 'Value'],
      rows: [
        ['Agent Name', agentName],
        ['Format', isRandMode ? 'Rand Balance (RMB/PKR → Rand)' : 'RMB Balance (¥)'],
        ['Backed Up On', dateStamp],
        ['Total Entries', sorted.length],
        ['Closing Balance', Number((Math.abs(balance) < 0.005 ? 0 : balance).toFixed(2))],
      ],
    },
    {
      name: `Statement - ${agentName}`,
      headers,
      rows,
    },
  ]);
}

