import {
  Division,
  NormalizedRecord,
  ParsedSheetTab,
  RecordCategory,
  SheetColumnMapping,
  SheetTabOverride,
} from '../types/ledger';
import { SheetTabMeta } from './googleSheetsApi';

const WHOLESALE_KEYWORDS = [
  'wholesale',
  'ws',
  'w/s',
  'bulk',
  'dist',
  'distributor',
  'distribution',
  'depot',
  'warehouse',
  'godown',
  'main store',
  'b2b',
];

const RETAIL_KEYWORDS = [
  'retail',
  'shop',
  'outlet',
  'branch',
  'showroom',
  'counter',
  'pos',
  'walk-in',
  'walkin',
  'b2c',
  'kiosk',
  'mart',
];

const CATEGORY_PATTERNS: Record<RecordCategory, string[]> = {
  sales: ['sale', 'sales', 'revenue', 'invoice', 'billing', 'bill', 'order', 'income', 'pos', 'sold'],
  purchases: [
    'purchase',
    'purchases',
    'buying',
    'procurement',
    'stock in',
    'restock',
    'supplier',
    'vendor',
    'inventory in',
    'po',
    'grn',
  ],
  payments: [
    'payment',
    'payments',
    'receipt',
    'receipts',
    'collection',
    'settlement',
    'paid',
    'remittance',
    'bank',
    'deposit',
    'transfer',
  ],
  employees: [
    'employee',
    'employees',
    'staff',
    'salary',
    'salaries',
    'payroll',
    'advance',
    'advances',
    'loan',
    'loans',
    'taken',
    'owed',
    'wage',
    'wages',
    'worker',
  ],
  transactions: [
    'transaction',
    'transactions',
    'daily',
    'expense',
    'expenses',
    'cashbook',
    'cash book',
    'ledger',
    'petty',
    'daybook',
    'day book',
    'journal',
    'entry',
    'entries',
    'cashflow',
    'cash flow',
    'outflow',
  ],
  general: [],
};

function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function parseCurrencyNumber(raw: string | undefined | null): number {
  if (!raw) return 0;
  let s = String(raw).trim();
  if (!s) return 0;

  let isNeg = false;
  if (/^\(.*\)$/.test(s)) {
    isNeg = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    isNeg = true;
    s = s.slice(1);
  }

  // Strip currency codes/symbols (including Chinese Yuan CNY/RMB/¥/￥ and South African Rand ZAR/R) and spaces/commas
  s = s.replace(/^r(?=\s*[\d])/i, '');
  s = s.replace(/[₹$£€¥￥,\s]|rs\.?|usd|eur|gbp|inr|aed|sar|pkr|bdt|ngn|kes|zar|cny|rmb|cad|aud|cr|dr/gi, '');
  const match = s.match(/-?\d+(\.\d+)?/);
  if (!match) return 0;
  const num = parseFloat(match[0]);
  if (!Number.isFinite(num)) return 0;
  return isNeg ? -Math.abs(num) : num;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export function parseFlexibleDate(raw: string | undefined | null): Date | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]) - 1;
    const d = Number(isoMatch[3]);
    const dt = new Date(y, m, d);
    if (!Number.isNaN(dt.getTime()) && y >= 1990 && y <= 2100) return dt;
  }

  // DD/MM/YYYY or MM/DD/YYYY or DD-MM-YYYY
  const slashMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    let y = Number(slashMatch[3]);
    if (y < 100) y += 2000;
    if (y < 1990 || y > 2100) return null;

    // Disambiguate day vs month
    let day = a;
    let month = b - 1;
    if (b > 12 && a <= 12) {
      month = a - 1;
      day = b;
    }
    const dt = new Date(y, month, day);
    if (!Number.isNaN(dt.getTime())) return dt;
  }

  // DD Mon YYYY or Mon DD, YYYY
  const textMatch1 = s.match(/^(\d{1,2})[\s\-,.]+([a-zA-Z]{3,9})[\s\-,.]+(\d{2,4})/);
  if (textMatch1) {
    const d = Number(textMatch1[1]);
    const m = MONTH_MAP[textMatch1[2].toLowerCase()];
    let y = Number(textMatch1[3]);
    if (y < 100) y += 2000;
    if (m !== undefined && y >= 1990 && y <= 2100) {
      return new Date(y, m, d);
    }
  }

  const textMatch2 = s.match(/^([a-zA-Z]{3,9})[\s\-,.]+(\d{1,2})[\s\-,.]+(\d{2,4})/);
  if (textMatch2) {
    const m = MONTH_MAP[textMatch2[1].toLowerCase()];
    const d = Number(textMatch2[2]);
    let y = Number(textMatch2[3]);
    if (y < 100) y += 2000;
    if (m !== undefined && y >= 1990 && y <= 2100) {
      return new Date(y, m, d);
    }
  }

  // Fallback JS Date parser (guarded for reasonable years)
  const fallback = new Date(s);
  if (
    !Number.isNaN(fallback.getTime()) &&
    fallback.getFullYear() >= 1990 &&
    fallback.getFullYear() <= 2100 &&
    /[a-zA-Z0-9]{4}/.test(s)
  ) {
    return fallback;
  }

  return null;
}

export function formatDateIso(date: Date | null): string | null {
  if (!date) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Picks the most likely header row within the first 8 rows of a sheet.
 */
function detectHeaderRowIndex(rows: string[][]): number {
  const limit = Math.min(rows.length, 8);
  let bestIdx = 0;
  let bestScore = -1;

  const headerHints = [
    'date',
    'amount',
    'total',
    'sales',
    'purchase',
    'price',
    'qty',
    'quantity',
    'item',
    'product',
    'customer',
    'supplier',
    'vendor',
    'employee',
    'staff',
    'name',
    'payment',
    'mode',
    'method',
    'taken',
    'owed',
    'balance',
    'due',
    'advance',
    'paid',
    'status',
    'description',
    'particular',
    'notes',
    'remark',
    'store',
    'shop',
    'branch',
    'invoice',
    'bill',
    'debit',
    'credit',
    'expense',
  ];

  for (let i = 0; i < limit; i++) {
    const row = rows[i];
    if (!row) continue;
    const nonEmpty = row.filter((c) => String(c || '').trim().length > 0);
    if (nonEmpty.length < 2) continue;

    let score = nonEmpty.length;
    let textCount = 0;
    for (const cell of nonEmpty) {
      const norm = normalizeHeader(cell);
      if (/[a-z]/.test(norm)) textCount++;
      if (headerHints.some((hint) => norm.includes(hint))) {
        score += 4;
      }
      // Penalize pure dates or pure big numbers as header rows
      if (/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(cell.trim())) {
        score -= 5;
      }
      if (/^[\d,.$₹£€\s-]+$/.test(cell.trim())) {
        score -= 3;
      }
    }
    if (textCount < 2) score -= 5;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

function findColumn(headers: string[], keywords: string[], exclude: string[] = []): number | null {
  const normalized = headers.map(normalizeHeader);

  // Pass 1: exact matches
  for (const kw of keywords) {
    const idx = normalized.findIndex(
      (h) => h === kw && !exclude.some((ex) => h.includes(ex))
    );
    if (idx !== -1) return idx;
  }

  // Pass 2: word/substring matches
  for (const kw of keywords) {
    const idx = normalized.findIndex(
      (h) => h.length > 0 && h.includes(kw) && !exclude.some((ex) => h.includes(ex))
    );
    if (idx !== -1) return idx;
  }

  return null;
}

export function detectColumnMapping(rawRows: string[][]): {
  headers: string[];
  mapping: SheetColumnMapping;
} {
  if (rawRows.length === 0) {
    return {
      headers: [],
      mapping: {
        headerRowIndex: 0,
        dateCol: null,
        amountCol: null,
        quantityCol: null,
        unitPriceCol: null,
        partyCol: null,
        itemCol: null,
        paymentMethodCol: null,
        employeeCol: null,
        takenCol: null,
        owedCol: null,
        repaidCol: null,
        statusCol: null,
        referenceCol: null,
        storeCol: null,
        notesCol: null,
      },
    };
  }

  const headerRowIndex = detectHeaderRowIndex(rawRows);
  const headers = (rawRows[headerRowIndex] || []).map((h, i) => {
    const t = String(h || '').trim();
    return t || `Column ${i + 1}`;
  });

  const dateCol = findColumn(headers, ['date', 'day', 'month', 'timestamp', 'time', 'txn date']);
  const quantityCol = findColumn(headers, ['qty', 'quantity', 'units', 'pcs', 'count', 'volume']);
  const unitPriceCol = findColumn(headers, ['unit price', 'rate', 'price per', 'unit cost', 'rate/unit']);
  const takenCol = findColumn(headers, [
    'money taken',
    'amount taken',
    'taken',
    'advance',
    'borrowed',
    'loan',
    'withdrawn',
    'draw',
    'debit',
    'given',
  ]);
  const repaidCol = findColumn(headers, [
    'repaid',
    'returned',
    'recovered',
    'deducted',
    'paid back',
    'settled',
    'credit',
  ]);
  const owedCol = findColumn(headers, [
    'money owed',
    'amount owed',
    'owed',
    'balance',
    'due',
    'remaining',
    'pending',
    'outstanding',
    'receivable',
    'payable',
  ]);
  const amountCol = findColumn(
    headers,
    [
      'net total',
      'grand total',
      'total amount',
      'net amount',
      'total',
      'amount',
      'sales',
      'revenue',
      'bill amount',
      'invoice amount',
      'cost',
      'expense',
      'payment',
      'value',
      'price',
      'cash',
      'sum',
    ],
    ['unit price', 'qty', 'quantity', 'date', 'owed', 'taken', 'repaid']
  );

  const employeeCol = findColumn(headers, [
    'employee',
    'staff',
    'worker',
    'person',
    'member',
    'salesperson',
    'cashier',
    'manager',
  ]);
  const partyCol = findColumn(
    headers,
    [
      'customer',
      'client',
      'buyer',
      'supplier',
      'vendor',
      'party',
      'company',
      'wholesaler',
      'account',
      'recipient',
      'from/to',
    ],
    ['id', 'phone', 'email', 'address']
  );
  const itemCol = findColumn(headers, [
    'item',
    'product',
    'goods',
    'particular',
    'particulars',
    'category',
    'type',
    'service',
    'description',
    'details',
    'purpose',
  ]);
  const paymentMethodCol = findColumn(headers, [
    'payment method',
    'payment mode',
    'pay mode',
    'method',
    'mode',
    'channel',
    'via',
    'tender',
    'bank/cash',
    'cash/card',
  ]);
  const statusCol = findColumn(headers, ['status', 'state', 'paid/unpaid', 'settlement']);
  const referenceCol = findColumn(headers, [
    'invoice',
    'bill no',
    'receipt',
    'ref',
    'reference',
    'voucher',
    'txn id',
    'id',
    'order no',
    'po no',
  ]);
  const storeCol = findColumn(headers, ['store', 'shop', 'branch', 'outlet', 'location', 'division', 'depot']);
  const notesCol = findColumn(headers, ['notes', 'note', 'remark', 'remarks', 'comment', 'comments', 'memo']);

  return {
    headers,
    mapping: {
      headerRowIndex,
      dateCol,
      amountCol: amountCol ?? takenCol ?? owedCol,
      quantityCol,
      unitPriceCol,
      partyCol,
      itemCol,
      paymentMethodCol,
      employeeCol,
      takenCol,
      owedCol,
      repaidCol,
      statusCol,
      referenceCol,
      storeCol,
      notesCol,
    },
  };
}

export function detectDivision(spreadsheetName: string, sheetTitle: string): Division {
  const combined = `${spreadsheetName} ${sheetTitle}`.toLowerCase();
  const isWholesale = WHOLESALE_KEYWORDS.some((kw) => combined.includes(kw));
  const isRetail = RETAIL_KEYWORDS.some((kw) => combined.includes(kw));
  if (isWholesale && !isRetail) return 'wholesale';
  if (isRetail && !isWholesale) return 'retail';
  // Prefer tab-level hint if both appear across spreadsheet + tab
  const tabLower = sheetTitle.toLowerCase();
  if (WHOLESALE_KEYWORDS.some((kw) => tabLower.includes(kw))) return 'wholesale';
  if (RETAIL_KEYWORDS.some((kw) => tabLower.includes(kw))) return 'retail';
  return 'unassigned';
}

export function detectCategory(
  spreadsheetName: string,
  sheetTitle: string,
  headers: string[],
  mapping: SheetColumnMapping
): { category: RecordCategory; confidence: 'high' | 'medium' | 'low' } {
  const tabLower = normalizeHeader(sheetTitle);
  const fileLower = normalizeHeader(spreadsheetName);
  const headerStr = headers.map(normalizeHeader).join(' ');

  const scores: Record<RecordCategory, number> = {
    sales: 0,
    purchases: 0,
    transactions: 0,
    payments: 0,
    employees: 0,
    general: 0,
  };

  (Object.keys(CATEGORY_PATTERNS) as RecordCategory[]).forEach((cat) => {
    for (const kw of CATEGORY_PATTERNS[cat]) {
      if (tabLower.includes(kw)) scores[cat] += 6;
      if (fileLower.includes(kw)) scores[cat] += 3;
      if (headerStr.includes(kw)) scores[cat] += 2;
    }
  });

  // Strong structural signals
  if (mapping.takenCol !== null || mapping.owedCol !== null) {
    scores.employees += 7;
  }
  if (mapping.employeeCol !== null && (mapping.takenCol !== null || mapping.repaidCol !== null)) {
    scores.employees += 8;
  }
  if (headers.some((h) => /supplier|vendor/i.test(h))) {
    scores.purchases += 4;
  }
  if (headers.some((h) => /customer|invoice|revenue/i.test(h))) {
    scores.sales += 4;
  }

  let bestCat: RecordCategory = 'general';
  let bestScore = 0;
  (['employees', 'purchases', 'payments', 'sales', 'transactions'] as RecordCategory[]).forEach(
    (cat) => {
      if (scores[cat] > bestScore) {
        bestScore = scores[cat];
        bestCat = cat;
      }
    }
  );

  if (bestScore >= 6) return { category: bestCat, confidence: 'high' };
  if (bestScore >= 3) return { category: bestCat, confidence: 'medium' };
  return { category: bestCat === 'general' ? 'general' : bestCat, confidence: 'low' };
}

export function deriveStoreName(spreadsheetName: string, sheetTitle: string): string {
  const genericTabs = /^(sheet\s*\d+|data|log|records|master|summary|main|sales|purchases|payments|transactions|daily|expenses|employees|staff|ledger|cashbook|report|overview)$/i;
  const cleanTab = sheetTitle.trim();
  const cleanFile = spreadsheetName.trim();

  if (cleanTab && !genericTabs.test(cleanTab)) {
    // Strip trailing category keywords to keep store name readable if tab is e.g. "Downtown Shop - Sales"
    const stripped = cleanTab
      .replace(/[-–_|]\s*(sales|purchases|payments|transactions|expenses|employees|staff|ledger|daily|summary|report)$/i, '')
      .trim();
    if (stripped.length >= 2) return stripped;
  }
  return cleanFile || cleanTab || 'Unnamed Store';
}

export function analyzeSheetTab(params: {
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl?: string;
  tabMeta: SheetTabMeta;
  rawRows: string[][];
  lastModified?: string;
  override?: SheetTabOverride;
}): ParsedSheetTab {
  const {
    spreadsheetId,
    spreadsheetName,
    spreadsheetUrl,
    tabMeta,
    rawRows,
    lastModified,
    override,
  } = params;
  const key = `${spreadsheetId}::${tabMeta.title}`;

  const detected = detectColumnMapping(rawRows);
  const mapping: SheetColumnMapping = {
    ...detected.mapping,
    ...(override?.mapping || {}),
  };

  const effectiveHeaderIdx = mapping.headerRowIndex;
  const headers = (rawRows[effectiveHeaderIdx] || detected.headers).map((h, i) => {
    const t = String(h || '').trim();
    return t || `Column ${i + 1}`;
  });

  const dataRows = rawRows
    .slice(effectiveHeaderIdx + 1)
    .filter((row) => row && row.some((cell) => String(cell || '').trim() !== ''));

  const autoCat = detectCategory(spreadsheetName, tabMeta.title, headers, mapping);
  const category = override?.category || autoCat.category;
  const division = override?.division || detectDivision(spreadsheetName, tabMeta.title);
  const storeName = override?.storeName || deriveStoreName(spreadsheetName, tabMeta.title);

  return {
    key,
    spreadsheetId,
    spreadsheetName,
    spreadsheetUrl,
    sheetId: tabMeta.sheetId,
    sheetTitle: tabMeta.title,
    rowCount: dataRows.length,
    colCount: headers.length,
    headers,
    rawRows,
    dataRows,
    category,
    division,
    storeName,
    mapping,
    confidence: override?.category ? 'high' : autoCat.confidence,
    lastModified,
  };
}

function isSummaryOrTotalRow(row: string[]): boolean {
  const joined = row.slice(0, 3).join(' ').toLowerCase();
  return /\b(grand total|sub ?total|total\s*:|summary|balance c\/f|balance b\/f)\b/.test(
    joined
  );
}

export function normalizeRecordsFromTab(tab: ParsedSheetTab): NormalizedRecord[] {
  const records: NormalizedRecord[] = [];
  const { mapping } = tab;
  const startRowOffset = mapping.headerRowIndex + 2; // 1-based row number of first data row

  let actualRowOffset = 0;
  for (let i = mapping.headerRowIndex + 1; i < tab.rawRows.length; i++) {
    const row = tab.rawRows[i];
    if (!row || !row.some((cell) => String(cell || '').trim() !== '')) continue;
    actualRowOffset++;
    if (isSummaryOrTotalRow(row)) continue;

    const getCell = (col: number | null) =>
      col !== null && col >= 0 && col < row.length ? String(row[col] ?? '').trim() : '';

    const rawDate = getCell(mapping.dateCol);
    const date = parseFlexibleDate(rawDate);
    const dateIso = formatDateIso(date);

    const qtyRaw = getCell(mapping.quantityCol);
    const quantity = qtyRaw ? parseCurrencyNumber(qtyRaw) : null;
    const unitRaw = getCell(mapping.unitPriceCol);
    const unitPrice = unitRaw ? parseCurrencyNumber(unitRaw) : null;

    let amount = parseCurrencyNumber(getCell(mapping.amountCol));
    if (amount === 0 && quantity !== null && unitPrice !== null && quantity > 0 && unitPrice > 0) {
      amount = quantity * unitPrice;
    }

    const moneyTaken = parseCurrencyNumber(getCell(mapping.takenCol));
    const moneyRepaid = parseCurrencyNumber(getCell(mapping.repaidCol));
    let moneyOwed = parseCurrencyNumber(getCell(mapping.owedCol));
    if (tab.category === 'employees' && mapping.owedCol === null && (moneyTaken > 0 || moneyRepaid > 0)) {
      moneyOwed = Math.max(0, moneyTaken - moneyRepaid);
    }

    const storeOverride = getCell(mapping.storeCol);
    const storeName = storeOverride || tab.storeName;
    let division = tab.division;
    if (storeOverride) {
      const storeDiv = detectDivision(storeOverride, '');
      if (storeDiv !== 'unassigned') division = storeDiv;
    }

    // Check if an employee row has its amount in amountCol instead of takenCol
    const effectiveTaken =
      tab.category === 'employees'
        ? moneyTaken > 0
          ? moneyTaken
          : amount > 0 && moneyRepaid === 0
          ? amount
          : 0
        : moneyTaken;

    const effectiveOwed =
      tab.category === 'employees'
        ? mapping.owedCol !== null
          ? moneyOwed
          : Math.max(0, effectiveTaken - moneyRepaid)
        : moneyOwed;

    records.push({
      id: `${tab.key}::r${i + 1}`,
      tabKey: tab.key,
      spreadsheetId: tab.spreadsheetId,
      spreadsheetName: tab.spreadsheetName,
      sheetTitle: tab.sheetTitle,
      rowIndex1Based: i + 1 || startRowOffset + actualRowOffset - 1,
      category: tab.category,
      division,
      storeName,
      date,
      dateIso,
      amount: tab.category === 'employees' ? effectiveTaken || effectiveOwed : amount,
      quantity,
      unitPrice,
      party: getCell(mapping.partyCol),
      item: getCell(mapping.itemCol),
      paymentMethod: getCell(mapping.paymentMethodCol),
      employeeName:
        getCell(mapping.employeeCol) ||
        (tab.category === 'employees' ? getCell(mapping.partyCol) : ''),
      moneyTaken: effectiveTaken,
      moneyOwed: effectiveOwed,
      moneyRepaid,
      status: getCell(mapping.statusCol),
      reference: getCell(mapping.referenceCol),
      notes: getCell(mapping.notesCol),
      rawRow: row,
    });
  }

  return records;
}
