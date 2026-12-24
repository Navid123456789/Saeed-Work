import {
  Division,
  EmployeeSummary,
  MonthlyReportSummary,
  NormalizedRecord,
  StoreSummary,
} from '../types/ledger';

export type ComparisonGranularity = 'daily' | 'monthly' | 'yearly';

export interface SalesComparisonPoint {
  periodKey: string;
  label: string;
  sales: number;
  wholesaleSales: number;
  retailSales: number;
  purchases: number;
  expenses: number;
  payments: number;
  netCashFlow: number;
}

export function formatMoney(value: number, symbol = '$'): string {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: abs >= 1000 ? 0 : 2,
    maximumFractionDigits: abs >= 1000 ? 0 : 2,
  });
  return value < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function formatCompactMoney(value: number, symbol = '$'): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}${symbol}${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}${symbol}${(abs / 1_000).toFixed(1)}K`;
  return `${sign}${symbol}${abs.toFixed(0)}`;
}

export function getMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

export function getDayLabel(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  if (!y || !m || !d) return dayKey;
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function computeStoreSummaries(records: NormalizedRecord[]): StoreSummary[] {
  const map = new Map<string, StoreSummary>();

  for (const rec of records) {
    const storeKey = `${rec.division}::${rec.storeName}`;
    let entry = map.get(storeKey);
    if (!entry) {
      entry = {
        storeName: rec.storeName,
        division: rec.division,
        sales: 0,
        purchases: 0,
        transactions: 0,
        payments: 0,
        grossProfit: 0,
        netCashFlow: 0,
        employeeTaken: 0,
        employeeOwed: 0,
        recordCount: 0,
        tabKeys: [],
      };
      map.set(storeKey, entry);
    }

    if (!entry.tabKeys.includes(rec.tabKey)) entry.tabKeys.push(rec.tabKey);
    entry.recordCount += 1;

    switch (rec.category) {
      case 'sales':
        entry.sales += rec.amount;
        break;
      case 'purchases':
        entry.purchases += rec.amount;
        break;
      case 'transactions':
        entry.transactions += rec.amount;
        break;
      case 'payments':
        entry.payments += rec.amount;
        break;
      case 'employees':
        entry.employeeTaken += rec.moneyTaken;
        entry.employeeOwed += rec.moneyOwed;
        break;
      default:
        break;
    }
  }

  return Array.from(map.values())
    .map((s) => ({
      ...s,
      grossProfit: s.sales - s.purchases,
      netCashFlow: s.sales + s.payments - s.purchases - s.transactions - s.employeeTaken,
    }))
    .sort((a, b) => b.sales - a.sales || b.recordCount - a.recordCount);
}

export function computeEmployeeSummaries(records: NormalizedRecord[]): EmployeeSummary[] {
  const map = new Map<string, EmployeeSummary>();

  for (const rec of records) {
    if (rec.category !== 'employees') continue;
    const rawName = rec.employeeName || rec.party || 'Unnamed Employee';
    const key = rawName.toLowerCase().trim();
    let entry = map.get(key);
    if (!entry) {
      entry = {
        employeeName: rawName.trim(),
        division: rec.division,
        stores: [],
        totalTaken: 0,
        totalRepaid: 0,
        totalOwed: 0,
        entriesCount: 0,
        lastDateIso: null,
      };
      map.set(key, entry);
    }

    if (!entry.stores.includes(rec.storeName)) entry.stores.push(rec.storeName);
    entry.totalTaken += rec.moneyTaken;
    entry.totalRepaid += rec.moneyRepaid;
    entry.totalOwed += rec.moneyOwed;
    entry.entriesCount += 1;
    if (rec.dateIso && (!entry.lastDateIso || rec.dateIso > entry.lastDateIso)) {
      entry.lastDateIso = rec.dateIso;
    }
  }

  return Array.from(map.values()).sort((a, b) => b.totalOwed - a.totalOwed || b.totalTaken - a.totalTaken);
}

export function buildComparisonSeries(
  records: NormalizedRecord[],
  granularity: ComparisonGranularity,
  divisionFilter: Division | 'all' = 'all'
): SalesComparisonPoint[] {
  const filtered =
    divisionFilter === 'all'
      ? records
      : records.filter((r) => r.division === divisionFilter);

  const buckets = new Map<string, SalesComparisonPoint>();

  for (const rec of filtered) {
    if (!rec.dateIso) continue;
    let periodKey = rec.dateIso;
    let label = getDayLabel(rec.dateIso);

    if (granularity === 'monthly') {
      periodKey = rec.dateIso.slice(0, 7);
      label = getMonthLabel(periodKey);
    } else if (granularity === 'yearly') {
      periodKey = rec.dateIso.slice(0, 4);
      label = periodKey;
    }

    let point = buckets.get(periodKey);
    if (!point) {
      point = {
        periodKey,
        label,
        sales: 0,
        wholesaleSales: 0,
        retailSales: 0,
        purchases: 0,
        expenses: 0,
        payments: 0,
        netCashFlow: 0,
      };
      buckets.set(periodKey, point);
    }

    switch (rec.category) {
      case 'sales':
        point.sales += rec.amount;
        if (rec.division === 'wholesale') point.wholesaleSales += rec.amount;
        if (rec.division === 'retail') point.retailSales += rec.amount;
        break;
      case 'purchases':
        point.purchases += rec.amount;
        break;
      case 'transactions':
        point.expenses += rec.amount;
        break;
      case 'payments':
        point.payments += rec.amount;
        break;
      default:
        break;
    }
  }

  const sorted = Array.from(buckets.values())
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey))
    .map((p) => ({
      ...p,
      netCashFlow: p.sales - p.purchases - p.expenses,
    }));

  if (granularity === 'daily') return sorted.slice(-30);
  if (granularity === 'monthly') return sorted.slice(-18);
  return sorted;
}

export function getAvailableMonths(records: NormalizedRecord[]): string[] {
  const set = new Set<string>();
  for (const rec of records) {
    if (rec.dateIso) {
      set.add(rec.dateIso.slice(0, 7));
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function getPreviousMonthKey(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const prev = new Date(y, m - 2, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
}

export function buildMonthlyReport(
  records: NormalizedRecord[],
  monthKey: string
): MonthlyReportSummary {
  const monthRecords = records.filter((r) => r.dateIso?.startsWith(monthKey));
  const prevKey = getPreviousMonthKey(monthKey);
  const prevRecords = records.filter(
    (r) => r.dateIso?.startsWith(prevKey) && r.category === 'sales'
  );

  let totalSales = 0;
  let wholesaleSales = 0;
  let retailSales = 0;
  let totalPurchases = 0;
  let wholesalePurchases = 0;
  let retailPurchases = 0;
  let totalExpenses = 0;
  let totalPayments = 0;
  let totalEmployeeTaken = 0;
  let totalEmployeeOwed = 0;

  for (const rec of monthRecords) {
    if (rec.category === 'sales') {
      totalSales += rec.amount;
      if (rec.division === 'wholesale') wholesaleSales += rec.amount;
      if (rec.division === 'retail') retailSales += rec.amount;
    } else if (rec.category === 'purchases') {
      totalPurchases += rec.amount;
      if (rec.division === 'wholesale') wholesalePurchases += rec.amount;
      if (rec.division === 'retail') retailPurchases += rec.amount;
    } else if (rec.category === 'transactions') {
      totalExpenses += rec.amount;
    } else if (rec.category === 'payments') {
      totalPayments += rec.amount;
    } else if (rec.category === 'employees') {
      totalEmployeeTaken += rec.moneyTaken;
      totalEmployeeOwed += rec.moneyOwed;
    }
  }

  const prevMonthSales = prevRecords.reduce((acc, r) => acc + r.amount, 0);
  const salesDeltaPercent =
    prevMonthSales > 0 ? ((totalSales - prevMonthSales) / prevMonthSales) * 100 : null;
  const grossProfit = totalSales - totalPurchases;
  const netCashFlow = totalSales + totalPayments - totalPurchases - totalExpenses - totalEmployeeTaken;
  const marginPercent = totalSales > 0 ? (grossProfit / totalSales) * 100 : 0;

  return {
    monthKey,
    label: getMonthLabel(monthKey),
    totalSales,
    wholesaleSales,
    retailSales,
    totalPurchases,
    wholesalePurchases,
    retailPurchases,
    totalExpenses,
    totalPayments,
    grossProfit,
    netCashFlow,
    marginPercent,
    totalEmployeeTaken,
    totalEmployeeOwed,
    storeBreakdown: computeStoreSummaries(monthRecords),
    prevMonthSales,
    salesDeltaPercent,
    recordCount: monthRecords.length,
  };
}

export function computePaymentBreakdown(records: NormalizedRecord[]): { name: string; value: number }[] {
  const map = new Map<string, number>();
  for (const rec of records) {
    if (rec.category !== 'sales' && rec.category !== 'payments') continue;
    const method = (rec.paymentMethod || 'Unspecified').trim();
    const key = method || 'Unspecified';
    map.set(key, (map.get(key) || 0) + Math.abs(rec.amount));
  }
  return Array.from(map.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
}
