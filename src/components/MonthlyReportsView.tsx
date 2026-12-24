import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import {
  DailySheetRowDoc,
  Division,
  NormalizedRecord,
  PendingConfirmation,
  RmbLedgerEntryDoc,
  StoreDoc,
  SupplierDoc,
  UserRole,
} from '../types/ledger';
import {
  buildMonthlyReport,
  formatCompactMoney,
  formatMoney,
  getAvailableMonths,
  getMonthLabel,
} from '../lib/analytics';
import { createSpreadsheetWithData } from '../lib/googleSheetsApi';
import { exportFullWorkspaceExcel, exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface MonthlyReportsViewProps {
  role: UserRole;
  showEmployeeStats?: boolean;
  records: NormalizedRecord[];
  stores: StoreDoc[];
  suppliers: SupplierDoc[];
  dailyRows: DailySheetRowDoc[];
  rmbEntries: RmbLedgerEntryDoc[];
  accessToken: string | null;
  currencySymbol: string;
  businessName: string;
  defaultYear: number;
  onRequestGoogleReconnect: () => Promise<string | null>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

export function MonthlyReportsView({
  role,
  showEmployeeStats = true,
  records,
  stores,
  suppliers,
  dailyRows,
  rmbEntries,
  accessToken,
  currencySymbol,
  businessName,
  defaultYear,
  onRequestGoogleReconnect,
  onRequestConfirm,
  onNotice,
}: MonthlyReportsViewProps) {
  const availableMonths = useMemo(() => getAvailableMonths(records), [records]);
  const [selectedMonth, setSelectedMonth] = useState<string>(
    availableMonths[0] || `${defaultYear}-01`
  );
  const [divisionFilter, setDivisionFilter] = useState<Division | 'all'>('all');

  const activeMonth = availableMonths.includes(selectedMonth)
    ? selectedMonth
    : availableMonths[0] || selectedMonth;

  const effectiveDivision: Division | 'all' =
    role === 'wholesale_manager'
      ? 'wholesale'
      : role === 'retail_manager'
      ? 'retail'
      : divisionFilter;

  const scopedRecords = useMemo(
    () =>
      effectiveDivision === 'all'
        ? records
        : records.filter((r) => r.division === effectiveDivision),
    [records, effectiveDivision]
  );

  const report = useMemo(
    () => buildMonthlyReport(scopedRecords, activeMonth),
    [scopedRecords, activeMonth]
  );

  const buildReportRows = (): (string | number)[][] => {
    const rows: (string | number)[][] = [
      [`${businessName} — Monthly Financial Report`],
      ['Period', report.label],
      ['Scope', effectiveDivision === 'all' ? 'All Stores (Wholesale + Retail)' : effectiveDivision],
      ['Generated', new Date().toISOString().slice(0, 10)],
      [],
      ['Summary Metric', 'Amount'],
      ['Total Sales', Number(report.totalSales.toFixed(2))],
      ['Wholesale Sales', Number(report.wholesaleSales.toFixed(2))],
      ['Retail Sales', Number(report.retailSales.toFixed(2))],
      ['Total Purchases', Number(report.totalPurchases.toFixed(2))],
      ['Gross Profit', Number(report.grossProfit.toFixed(2))],
      ['Gross Margin %', `${report.marginPercent.toFixed(1)}%`],
      ['Daily Transactions / Expenses', Number(report.totalExpenses.toFixed(2))],
      ['Payments Recorded', Number(report.totalPayments.toFixed(2))],
      ...(showEmployeeStats
        ? [
            ['Employee Money Taken', Number(report.totalEmployeeTaken.toFixed(2))],
            ['Employee Money Owed', Number(report.totalEmployeeOwed.toFixed(2))],
          ]
        : []),
      ['Net Cash Flow', Number(report.netCashFlow.toFixed(2))],
      ['Previous Month Sales', Number(report.prevMonthSales.toFixed(2))],
      [
        'Month-over-Month Sales Change',
        report.salesDeltaPercent === null
          ? 'N/A'
          : `${report.salesDeltaPercent.toFixed(1)}%`,
      ],
      [],
      ['Store / Shop Breakdown'],
      showEmployeeStats
        ? ['Store', 'Division', 'Sales', 'Purchases', 'Gross Profit', 'Expenses', 'Payments', 'Employee Owed', 'Net Cash Flow']
        : ['Store', 'Division', 'Sales', 'Purchases', 'Gross Profit', 'Expenses', 'Payments', 'Net Cash Flow'],
    ];

    for (const s of report.storeBreakdown) {
      rows.push(
        showEmployeeStats
          ? [
              s.storeName,
              s.division,
              Number(s.sales.toFixed(2)),
              Number(s.purchases.toFixed(2)),
              Number(s.grossProfit.toFixed(2)),
              Number(s.transactions.toFixed(2)),
              Number(s.payments.toFixed(2)),
              Number(s.employeeOwed.toFixed(2)),
              Number(s.netCashFlow.toFixed(2)),
            ]
          : [
              s.storeName,
              s.division,
              Number(s.sales.toFixed(2)),
              Number(s.purchases.toFixed(2)),
              Number(s.grossProfit.toFixed(2)),
              Number(s.transactions.toFixed(2)),
              Number(s.payments.toFixed(2)),
              Number(s.netCashFlow.toFixed(2)),
            ]
      );
    }
    return rows;
  };

  const handleExportCsv = () => {
    const rows = buildReportRows();
    const csv = rows
      .map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `monthly-financial-report-${activeMonth}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportExcel = () => {
    exportToExcel(`monthly-report-${activeMonth}`, [
      {
        name: 'Summary',
        headers: ['Metric', 'Value'],
        rows: [
          ['Business', businessName],
          ['Period', report.label],
          ['Scope', effectiveDivision === 'all' ? 'All Stores' : effectiveDivision],
          ['Total Sales', Number(report.totalSales.toFixed(2))],
          ['Wholesale Sales', Number(report.wholesaleSales.toFixed(2))],
          ['Retail Sales', Number(report.retailSales.toFixed(2))],
          ['Total Purchases', Number(report.totalPurchases.toFixed(2))],
          ['Gross Profit', Number(report.grossProfit.toFixed(2))],
          ['Gross Margin %', `${report.marginPercent.toFixed(1)}%`],
          ['Daily Expenses', Number(report.totalExpenses.toFixed(2))],
          ['Payments Recorded', Number(report.totalPayments.toFixed(2))],
          ...(showEmployeeStats
            ? [
                ['Employee Taken', Number(report.totalEmployeeTaken.toFixed(2))],
                ['Employee Owed', Number(report.totalEmployeeOwed.toFixed(2))],
              ]
            : []),
          ['Net Cash Flow', Number(report.netCashFlow.toFixed(2))],
        ],
      },
      {
        name: 'Store Breakdown',
        headers: showEmployeeStats
          ? [
              'Store',
              'Division',
              'Sales',
              'Purchases',
              'Gross Profit',
              'Expenses',
              'Payments',
              'Employee Owed',
              'Net Cash Flow',
            ]
          : [
              'Store',
              'Division',
              'Sales',
              'Purchases',
              'Gross Profit',
              'Expenses',
              'Payments',
              'Net Cash Flow',
            ],
        rows: report.storeBreakdown.map((s) =>
          showEmployeeStats
            ? [
                s.storeName,
                s.division,
                Number(s.sales.toFixed(2)),
                Number(s.purchases.toFixed(2)),
                Number(s.grossProfit.toFixed(2)),
                Number(s.transactions.toFixed(2)),
                Number(s.payments.toFixed(2)),
                Number(s.employeeOwed.toFixed(2)),
                Number(s.netCashFlow.toFixed(2)),
              ]
            : [
                s.storeName,
                s.division,
                Number(s.sales.toFixed(2)),
                Number(s.purchases.toFixed(2)),
                Number(s.grossProfit.toFixed(2)),
                Number(s.transactions.toFixed(2)),
                Number(s.payments.toFixed(2)),
                Number(s.netCashFlow.toFixed(2)),
              ]
        ),
      },
    ]);
  };

  const handleExportPdf = () => {
    exportToPdf({
      filenameBase: `monthly-report-${activeMonth}`,
      title: `${businessName} — Monthly Report (${report.label})`,
      subtitle:
        effectiveDivision === 'all'
          ? 'All Stores (Wholesale + Retail)'
          : `${effectiveDivision} division`,
      orientation: 'landscape',
      summary: [
        { label: 'Total Sales', value: formatMoney(report.totalSales, currencySymbol) },
        { label: 'Total Purchases', value: formatMoney(report.totalPurchases, currencySymbol) },
        { label: 'Gross Profit', value: formatMoney(report.grossProfit, currencySymbol) },
        { label: 'Expenses', value: formatMoney(report.totalExpenses, currencySymbol) },
        { label: 'Net Cash Flow', value: formatMoney(report.netCashFlow, currencySymbol) },
      ],
      headers: showEmployeeStats
        ? [
            'Store',
            'Division',
            'Sales',
            'Purchases',
            'Gross Profit',
            'Expenses',
            'Payments',
            'Emp. Owed',
            'Net Cash Flow',
          ]
        : [
            'Store',
            'Division',
            'Sales',
            'Purchases',
            'Gross Profit',
            'Expenses',
            'Payments',
            'Net Cash Flow',
          ],
      rows: report.storeBreakdown.map((s) =>
        showEmployeeStats
          ? [
              s.storeName,
              s.division,
              formatMoney(s.sales, currencySymbol),
              formatMoney(s.purchases, currencySymbol),
              formatMoney(s.grossProfit, currencySymbol),
              formatMoney(s.transactions, currencySymbol),
              formatMoney(s.payments, currencySymbol),
              formatMoney(s.employeeOwed, currencySymbol),
              formatMoney(s.netCashFlow, currencySymbol),
            ]
          : [
              s.storeName,
              s.division,
              formatMoney(s.sales, currencySymbol),
              formatMoney(s.purchases, currencySymbol),
              formatMoney(s.grossProfit, currencySymbol),
              formatMoney(s.transactions, currencySymbol),
              formatMoney(s.payments, currencySymbol),
              formatMoney(s.netCashFlow, currencySymbol),
            ]
      ),
    });
  };

  const handleFullBackup = () => {
    exportFullWorkspaceExcel({
      businessName,
      stores,
      suppliers,
      records: showEmployeeStats ? records : records.filter((r) => r.category !== 'employees'),
      dailyRows,
      rmbEntries,
    });
    onNotice('Downloaded full workspace Excel backup (.xlsx).');
  };

  const handleBackupToSheets = () => {
    const fileTitle = `${businessName} - Financial Report ${report.label}`;
    const tabTitle = `Report ${report.label}`;
    const rows = buildReportRows();

    onRequestConfirm({
      title: 'Export backup report to Google Sheets?',
      description: `Optional backup: creates a new spreadsheet named "${fileTitle}" in your Google Drive.`,
      details: [
        { label: 'Spreadsheet', value: fileTitle },
        { label: 'Tab Name', value: tabTitle },
        { label: 'Total Rows', value: String(rows.length) },
      ],
      confirmLabel: 'Export Backup',
      onConfirm: async () => {
        const tok = accessToken || (await onRequestGoogleReconnect());
        if (!tok) throw new Error('Google sign-in required for optional Sheets backup.');
        await createSpreadsheetWithData(tok, fileTitle, tabTitle, rows);
        onNotice(`Backed up ${report.label} report to Google Sheets.`);
      },
    });
  };

  return (
    <div className="space-y-6 print-container">
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            Automated Monthly Financial Reports
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Generated directly from LedgerGrid's built-in database
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="px-3 py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={handleFullBackup}
            className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Full Backup (.xlsx)
          </button>
          <button
            type="button"
            onClick={handleBackupToSheets}
            className="px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Backup to Sheets
          </button>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3 no-print">
        <label className="text-xs font-medium text-slate-600">Report Month</label>
        <DropdownSelect
          value={activeMonth}
          ariaLabel="Report month"
          onChange={(val) => setSelectedMonth(val)}
          options={
            availableMonths.length === 0
              ? [{ value: activeMonth, label: getMonthLabel(activeMonth) }]
              : availableMonths.map((mk) => ({
                  value: mk,
                  label: getMonthLabel(mk),
                }))
          }
          className="px-3 py-1.5 text-sm text-slate-900 min-w-[170px]"
        />

        {role === 'owner' && (
          <DropdownSelect
            value={divisionFilter}
            ariaLabel="Filter by division"
            onChange={(val) => setDivisionFilter(val as Division | 'all')}
            options={[
              { value: 'all', label: 'All Divisions' },
              { value: 'wholesale', label: 'Wholesale Only' },
              { value: 'retail', label: 'Retail Only' },
            ]}
            className="px-3 py-1.5 text-xs text-slate-800 min-w-[145px]"
          />
        )}
      </div>

      {/* Formal Report Sheet */}
      <article className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-6">
        <header className="border-b border-slate-200 pb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-teal-800">
              {businessName} · Monthly Financial Statement
            </p>
            <h2 className="mt-1 font-display font-bold text-2xl text-slate-900">
              {report.label}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Scope: {effectiveDivision === 'all' ? 'All Wholesale & Retail Stores' : `${effectiveDivision} division`} ·{' '}
              {report.recordCount} entries included
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-500">Month-over-Month Sales</p>
            <p
              className={`font-mono text-lg font-semibold tabular-nums ${
                report.salesDeltaPercent === null
                  ? 'text-slate-600'
                  : report.salesDeltaPercent >= 0
                  ? 'text-teal-800'
                  : 'text-red-700'
              }`}
            >
              {report.salesDeltaPercent === null
                ? 'No prior month data'
                : `${report.salesDeltaPercent >= 0 ? '+' : ''}${report.salesDeltaPercent.toFixed(1)}%`}
            </p>
          </div>
        </header>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Total Sales</p>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
              {formatMoney(report.totalSales, currencySymbol)}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              WS {formatCompactMoney(report.wholesaleSales, currencySymbol)} · RT{' '}
              {formatCompactMoney(report.retailSales, currencySymbol)}
            </p>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Purchases &amp; Expenses</p>
            <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
              {formatMoney(report.totalPurchases + report.totalExpenses, currencySymbol)}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              Purchases {formatCompactMoney(report.totalPurchases, currencySymbol)} · Exp{' '}
              {formatCompactMoney(report.totalExpenses, currencySymbol)}
            </p>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Gross Profit</p>
            <p
              className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                report.grossProfit >= 0 ? 'text-teal-800' : 'text-red-700'
              }`}
            >
              {formatMoney(report.grossProfit, currencySymbol)}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {report.marginPercent.toFixed(1)}% margin
            </p>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <p className="text-xs text-slate-500">Net Cash Flow</p>
            <p
              className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                report.netCashFlow >= 0 ? 'text-teal-800' : 'text-red-700'
              }`}
            >
              {formatMoney(report.netCashFlow, currencySymbol)}
            </p>
            {showEmployeeStats && (
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                Emp. owed {formatCompactMoney(report.totalEmployeeOwed, currencySymbol)}
              </p>
            )}
          </div>
        </div>

        {report.storeBreakdown.length > 0 && (
          <div className="pt-2">
            <h3 className="font-display font-semibold text-sm text-slate-900 mb-3">
              Store-by-Store Monthly Comparison
            </h3>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.storeBreakdown} margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="storeName"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => formatCompactMoney(Number(v), currencySymbol)}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      formatMoney(Number(value), currencySymbol),
                      String(name),
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="sales" name="Sales" fill="#0F766E" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="purchases" name="Purchases" fill="#D97706" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="grossProfit" name="Gross Profit" fill="#2563EB" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-300 text-left text-xs font-medium text-slate-600">
                <th className="py-2.5 pr-3">Store / Shop</th>
                <th className="py-2.5 px-3">Division</th>
                <th className="py-2.5 px-3 text-right">Sales</th>
                <th className="py-2.5 px-3 text-right">Purchases</th>
                <th className="py-2.5 px-3 text-right">Gross Profit</th>
                <th className="py-2.5 px-3 text-right">Expenses</th>
                {showEmployeeStats && (
                  <th className="py-2.5 px-3 text-right">Emp. Owed</th>
                )}
                <th className="py-2.5 pl-3 text-right">Net Cash Flow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.storeBreakdown.length === 0 ? (
                <tr>
                  <td
                    colSpan={showEmployeeStats ? 8 : 7}
                    className="py-8 text-center text-sm text-slate-500"
                  >
                    No transactions recorded for {report.label}.
                  </td>
                </tr>
              ) : (
                report.storeBreakdown.map((s) => (
                  <tr key={`${s.division}-${s.storeName}`}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{s.storeName}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 capitalize">{s.division}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-900">
                      {formatMoney(s.sales, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-600">
                      {formatMoney(s.purchases, currencySymbol)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono text-xs tabular-nums font-medium ${
                        s.grossProfit >= 0 ? 'text-teal-800' : 'text-red-700'
                      }`}
                    >
                      {formatMoney(s.grossProfit, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-600">
                      {formatMoney(s.transactions, currencySymbol)}
                    </td>
                    {showEmployeeStats && (
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-amber-700">
                        {formatMoney(s.employeeOwed, currencySymbol)}
                      </td>
                    )}
                    <td
                      className={`py-2.5 pl-3 text-right font-mono text-xs tabular-nums font-semibold ${
                        s.netCashFlow >= 0 ? 'text-slate-900' : 'text-red-700'
                      }`}
                    >
                      {formatMoney(s.netCashFlow, currencySymbol)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
}
