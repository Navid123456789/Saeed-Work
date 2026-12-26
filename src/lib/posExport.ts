import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { exportToExcel } from './exportUtils';
import {
  getPosCategoryLabel,
  PosProductDoc,
  PosRepairDoc,
  PosSaleDoc,
  resolveBranchPricing,
  PosBranchPriceDoc,
  PosBranchInventoryDoc,
} from '../types/pos';
import { StoreDoc } from '../types/ledger';

function money(val: number, symbol: string): string {
  return `${symbol}${Number(val || 0).toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function exportPosReceiptPdf(
  sale: PosSaleDoc,
  businessName: string,
  currencySymbol: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a5' });
  const w = doc.internal.pageSize.getWidth();

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(businessName || 'LedgerGrid POS', w / 2, 34, { align: 'center' });

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${sale.storeName} (${sale.division === 'wholesale' ? 'Wholesale' : 'Retail'})`,
    w / 2,
    48,
    { align: 'center' }
  );
  doc.text(`Receipt: ${sale.receiptNo}   |   Date: ${sale.dateIso}`, w / 2, 62, {
    align: 'center',
  });
  doc.text(
    `Customer: ${sale.customerName}${sale.customerPhone ? ` (${sale.customerPhone})` : ''}`,
    w / 2,
    76,
    { align: 'center' }
  );

  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: 92,
    margin: { left: 24, right: 24 },
    head: [['Item', 'Qty', 'Price', 'Total']],
    body: sale.items.map((it) => [
      it.name,
      String(it.qty),
      money(it.unitPrice, currencySymbol),
      money(it.lineTotal, currencySymbol),
    ]),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [15, 118, 110], textColor: 255 },
    columnStyles: {
      1: { halign: 'right', cellWidth: 38 },
      2: { halign: 'right', cellWidth: 68 },
      3: { halign: 'right', cellWidth: 72 },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 220;
  let y = finalY + 18;
  doc.setFontSize(9);
  doc.text(`Subtotal:`, w - 150, y);
  doc.text(money(sale.subtotal, currencySymbol), w - 24, y, { align: 'right' });
  if (sale.discount > 0) {
    y += 14;
    doc.text(`Discount:`, w - 150, y);
    doc.text(`-${money(sale.discount, currencySymbol)}`, w - 24, y, { align: 'right' });
  }
  y += 16;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`TOTAL:`, w - 150, y);
  doc.text(money(sale.totalAmount, currencySymbol), w - 24, y, { align: 'right' });

  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Payment (${sale.paymentMethod}):`, w - 150, y);
  doc.text(money(sale.amountPaid, currencySymbol), w - 24, y, { align: 'right' });
  if (sale.changeGiven > 0) {
    y += 13;
    doc.text(`Change:`, w - 150, y);
    doc.text(money(sale.changeGiven, currencySymbol), w - 24, y, { align: 'right' });
  }
  if (sale.balanceDue > 0) {
    y += 13;
    doc.text(`Balance Due:`, w - 150, y);
    doc.text(money(sale.balanceDue, currencySymbol), w - 24, y, { align: 'right' });
  }

  if (sale.status === 'voided') {
    y += 22;
    doc.setTextColor(185, 28, 28);
    doc.setFont('helvetica', 'bold');
    doc.text('*** VOIDED RECEIPT ***', w / 2, y, { align: 'center' });
  }

  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Thank you for your business.', w / 2, doc.internal.pageSize.getHeight() - 24, {
    align: 'center',
  });

  doc.save(`receipt-${sale.receiptNo}.pdf`);
}

export function exportRepairTicketPdf(
  repair: PosRepairDoc,
  businessName: string,
  currencySymbol: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a5' });
  const w = doc.internal.pageSize.getWidth();

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(businessName || 'Repair Centre', w / 2, 34, { align: 'center' });

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`REPAIR JOB CARD · ${repair.storeName}`, w / 2, 49, { align: 'center' });
  doc.text(`Ticket: ${repair.ticketNo}   |   Date: ${repair.dateIso}`, w / 2, 63, {
    align: 'center',
  });

  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: 82,
    margin: { left: 24, right: 24 },
    head: [['Field', 'Details']],
    body: [
      ['Customer', `${repair.customerName}${repair.customerPhone ? ` · ${repair.customerPhone}` : ''}`],
      ['Device', `${repair.brand} ${repair.modelName}`],
      ['Back Model Code', repair.modelCode || '—'],
      ['IMEI / Serial', repair.imeiSerial || '—'],
      ['Fault', `${repair.faultCategory}${repair.faultDetails ? ` — ${repair.faultDetails}` : ''}`],
      ['Condition Notes', repair.conditionNotes || '—'],
      ['Technician', repair.technicianName || '—'],
      ['Parts Used', repair.partsUsed || '—'],
      ['Status', repair.status.replace('_', ' ').toUpperCase()],
      ['Promised Date', repair.promisedDate || '—'],
      ['Total Quote', money(repair.totalPrice, currencySymbol)],
      ['Deposit Paid', money(repair.depositPaid, currencySymbol)],
      ['Balance Due', money(repair.balanceDue, currencySymbol)],
    ],
    styles: { fontSize: 8.5, cellPadding: 5 },
    headStyles: { fillColor: [15, 118, 110], textColor: 255 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 105 } },
  });

  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.5);
  doc.text(
    'Please bring this job card when collecting your device.',
    w / 2,
    doc.internal.pageSize.getHeight() - 24,
    { align: 'center' }
  );

  doc.save(`repair-${repair.ticketNo}.pdf`);
}

export function exportPosCatalogExcel(
  store: StoreDoc,
  products: PosProductDoc[],
  branchPrices: PosBranchPriceDoc[],
  branchInventory: PosBranchInventoryDoc[],
  unsharedWholesaleStoreIds: string[] = []
): void {
  const priceMap = new Map(
    branchPrices.filter((p) => p.storeId === store.id).map((p) => [p.productId, p])
  );
  const invMap = new Map(
    branchInventory.filter((i) => i.storeId === store.id).map((i) => [i.productId, i])
  );

  const headers = [
    'SKU',
    'Barcode',
    'Product',
    'Category',
    'Brand',
    'Compatible Models',
    'Base Cost',
    'Wholesale Price (Shared)',
    'Branch Cost',
    'Branch Sell Price',
    'Unit Profit',
    'Margin %',
    'Branch Stock',
    'Reorder Level',
    'Shelf',
  ];

  const rows = products.map((p) => {
    const resolved = resolveBranchPricing(p, store.division, priceMap.get(p.id), {
      storeId: store.id,
      unsharedWholesaleStoreIds,
    });
    const inv = invMap.get(p.id);
    return [
      p.sku,
      p.barcode,
      p.name,
      getPosCategoryLabel(p.category),
      p.brand,
      p.compatibleModels,
      p.baseCost,
      p.wholesalePrice,
      resolved.effectiveCost,
      resolved.effectiveSellPrice,
      resolved.marginAmount,
      Number(resolved.marginPercent.toFixed(1)),
      inv?.qty ?? 0,
      inv?.reorderLevel ?? 5,
      inv?.shelfLocation || '',
    ];
  });

  exportToExcel(`pos-catalog-${store.name.toLowerCase().replace(/\s+/g, '-')}`, [
    { name: 'Catalog & Pricing', headers, rows },
  ]);
}

export function exportDetailedInventoryExcel(
  scopeLabel: string,
  stores: StoreDoc[],
  products: PosProductDoc[],
  branchPrices: PosBranchPriceDoc[],
  branchInventory: PosBranchInventoryDoc[],
  unsharedWholesaleStoreIds: string[]
): void {
  const invLookup = new Map<string, PosBranchInventoryDoc>();
  for (const inv of branchInventory) {
    invLookup.set(`${inv.storeId}__${inv.productId}`, inv);
  }
  const priceLookup = new Map<string, PosBranchPriceDoc>();
  for (const bp of branchPrices) {
    priceLookup.set(`${bp.storeId}__${bp.productId}`, bp);
  }

  const wsStores = stores.filter((s) => s.division === 'wholesale');
  const rtStores = stores.filter((s) => s.division === 'retail');

  const headers = [
    'SKU / Code',
    'Barcode',
    'Product Name',
    'Category',
    'Brand',
    'Compatible Models',
    'Base Cost',
    'Master Wholesale Price',
    'Suggested Retail Price',
    'Wholesale Stock',
    'Retail Stock',
    'Total Stock',
    ...stores.map((s) => `${s.name} (${s.division === 'wholesale' ? 'WS' : 'RT'}) Qty`),
    ...stores.map((s) => `${s.name} Sell Price`),
  ];

  const rows = products.map((p) => {
    const wsQty = wsStores.reduce(
      (sum, s) => sum + (invLookup.get(`${s.id}__${p.id}`)?.qty ?? 0),
      0
    );
    const rtQty = rtStores.reduce(
      (sum, s) => sum + (invLookup.get(`${s.id}__${p.id}`)?.qty ?? 0),
      0
    );
    return [
      p.sku,
      p.barcode,
      p.name,
      getPosCategoryLabel(p.category),
      p.brand,
      p.compatibleModels,
      p.baseCost,
      p.wholesalePrice,
      p.defaultRetailPrice,
      wsQty,
      rtQty,
      wsQty + rtQty,
      ...stores.map((s) => invLookup.get(`${s.id}__${p.id}`)?.qty ?? 0),
      ...stores.map((s) => {
        const res = resolveBranchPricing(
          p,
          s.division,
          priceLookup.get(`${s.id}__${p.id}`),
          { storeId: s.id, unsharedWholesaleStoreIds }
        );
        return res.effectiveSellPrice;
      }),
    ];
  });

  exportToExcel(`inventory-${scopeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, [
    { name: 'Detailed Inventory', headers, rows },
  ]);
}

export function exportPosSalesExcel(storeName: string, sales: PosSaleDoc[]): void {
  const headers = [
    'Receipt No',
    'Date',
    'Branch',
    'Division',
    'Customer',
    'Phone',
    'Items',
    'Subtotal',
    'Discount',
    'Total',
    'Cost',
    'Gross Profit',
    'Payment',
    'Paid',
    'Balance Due',
    'Status',
  ];

  const rows = sales.map((s) => [
    s.receiptNo,
    s.dateIso,
    s.storeName,
    s.division,
    s.customerName,
    s.customerPhone,
    s.items.map((it) => `${it.name} x${it.qty}`).join('; '),
    s.subtotal,
    s.discount,
    s.totalAmount,
    s.totalCost,
    s.grossProfit,
    s.paymentMethod,
    s.amountPaid,
    s.balanceDue,
    s.status,
  ]);

  exportToExcel(`pos-sales-${storeName.toLowerCase().replace(/\s+/g, '-')}`, [
    { name: 'POS Sales', headers, rows },
  ]);
}
