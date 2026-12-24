import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, Upload } from 'lucide-react';
import {
  Division,
  NormalizedRecord,
  RecordCategory,
  StoreDoc,
  UserRole,
} from '../types/ledger';
import {
  buildComparisonSeries,
  ComparisonGranularity,
  computeEmployeeSummaries,
  computePaymentBreakdown,
  computeStoreSummaries,
  formatCompactMoney,
  formatMoney,
} from '../lib/analytics';

interface OverviewDashboardProps {
  role: UserRole;
  canEdit?: boolean;
  showEmployeeStats?: boolean;
  records: NormalizedRecord[];
  stores: StoreDoc[];
  currencySymbol: string;
  yearLabel: string;
  onOpenNewEntry: (category: RecordCategory) => void;
  onOpenImport: () => void;
}

const PIE_COLORS = ['#0F766E', '#2563EB', '#D97706', '#64748B', '#0891B2', '#DC2626'];

export function OverviewDashboard({
  role,
  canEdit = true,
  showEmployeeStats = true,
  records,
  stores,
  currencySymbol,
  yearLabel,
  onOpenNewEntry,
  onOpenImport,
}: OverviewDashboardProps) {
  const [granularity, setGranularity] = useState<ComparisonGranularity>('monthly');
  const [divisionFilter, setDivisionFilter] = useState<Division | 'all'>('all');

  const effectiveDivision: Division | 'all' =
    role === 'wholesale_manager'
      ? 'wholesale'
      : role === 'retail_manager'
      ? 'retail'
      : divisionFilter;

  const scopedRecords = useMemo(() => {
    if (effectiveDivision === 'all') return records;
    return records.filter((r) => r.division === effectiveDivision);
  }, [records, effectiveDivision]);

  const kpis = useMemo(() => {
    let sales = 0;
    let wholesaleSales = 0;
    let retailSales = 0;
    let purchases = 0;
    let expenses = 0;
    let payments = 0;

    for (const r of scopedRecords) {
      if (r.category === 'sales') {
        sales += r.amount;
        if (r.division === 'wholesale') wholesaleSales += r.amount;
        if (r.division === 'retail') retailSales += r.amount;
      } else if (r.category === 'purchases') {
        purchases += r.amount;
      } else if (r.category === 'transactions') {
        expenses += r.amount;
      } else if (r.category === 'payments') {
        payments += r.amount;
      }
    }

    const empSummaries = showEmployeeStats ? computeEmployeeSummaries(scopedRecords) : [];
    const employeeTaken = empSummaries.reduce((a, e) => a + e.totalTaken, 0);
    const employeeOwed = empSummaries.reduce((a, e) => a + e.totalOwed, 0);
    const grossProfit = sales - purchases;
    const netCashFlow = sales + payments - purchases - expenses - employeeTaken;
    const margin = sales > 0 ? (grossProfit / sales) * 100 : 0;

    return {
      sales,
      wholesaleSales,
      retailSales,
      purchases,
      expenses,
      payments,
      grossProfit,
      netCashFlow,
      margin,
      employeeTaken,
      employeeOwed,
    };
  }, [scopedRecords, showEmployeeStats]);

  const comparisonSeries = useMemo(
    () => buildComparisonSeries(records, granularity, effectiveDivision),
    [records, granularity, effectiveDivision]
  );

  const storeSummaries = useMemo(
    () => computeStoreSummaries(scopedRecords),
    [scopedRecords]
  );

  const paymentBreakdown = useMemo(
    () => computePaymentBreakdown(scopedRecords),
    [scopedRecords]
  );

  const recentRecords = useMemo(() => {
    return [...scopedRecords]
      .sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''))
      .slice(0, 8);
  }, [scopedRecords]);

  if (stores.length === 0 && records.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
        <Upload className="w-10 h-10 text-teal-700 mx-auto" />
        <h2 className="mt-4 font-display font-semibold text-xl text-slate-900">
          Ready for your 2027 ledger
        </h2>
        <p className="mt-2 text-sm text-slate-600 max-w-lg mx-auto">
          {role === 'owner'
            ? 'Import your existing Google Sheets (or CSV exports) once to move every wholesale store, retail shop, sale, purchase, payment, and employee balance into LedgerGrid—then manage 2027 right here with no spreadsheets needed.'
            : 'No records have been added for your division yet. Ask the owner to import your stores or log the first entry.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {role === 'owner' && (
            <button
              type="button"
              onClick={onOpenImport}
              className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer inline-flex items-center gap-1.5"
            >
              <Upload className="w-4 h-4" />
              Import from Google Sheets
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => onOpenNewEntry('sales')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              Log First Entry
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            {role === 'owner'
              ? `Executive Overview — ${yearLabel}`
              : role === 'wholesale_manager'
              ? `Wholesale Operations — ${yearLabel}`
              : role === 'staff'
              ? `Assigned Stores — ${yearLabel}`
              : `Retail Operations — ${yearLabel}`}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {stores.length} stores · {scopedRecords.length.toLocaleString()} entries in view
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {role === 'owner' && (
            <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-md">
              {(['all', 'wholesale', 'retail'] as const).map((div) => (
                <button
                  key={div}
                  type="button"
                  onClick={() => setDivisionFilter(div)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    divisionFilter === div
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {div === 'all'
                    ? 'All Stores'
                    : div === 'wholesale'
                    ? 'Wholesale'
                    : 'Retail'}
                </button>
              ))}
            </div>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={() => onOpenNewEntry('sales')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Entry
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div
        className={`grid grid-cols-2 ${
          showEmployeeStats ? 'lg:grid-cols-6' : 'lg:grid-cols-5'
        } bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200`}
      >
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Total Sales</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatCompactMoney(kpis.sales, currencySymbol)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {role === 'owner' && effectiveDivision === 'all'
              ? `WS ${formatCompactMoney(kpis.wholesaleSales, currencySymbol)} · RT ${formatCompactMoney(
                  kpis.retailSales,
                  currencySymbol
                )}`
              : `${scopedRecords.filter((r) => r.category === 'sales').length} entries`}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Purchases</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatCompactMoney(kpis.purchases, currencySymbol)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {scopedRecords.filter((r) => r.category === 'purchases').length} entries
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Gross Margin</p>
          <p
            className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
              kpis.grossProfit >= 0 ? 'text-teal-800' : 'text-red-700'
            }`}
          >
            {formatCompactMoney(kpis.grossProfit, currencySymbol)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {kpis.margin.toFixed(1)}% margin
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Daily Expenses</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatCompactMoney(kpis.expenses, currencySymbol)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {scopedRecords.filter((r) => r.category === 'transactions').length} entries
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Payments</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatCompactMoney(kpis.payments, currencySymbol)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {scopedRecords.filter((r) => r.category === 'payments').length} entries
          </p>
        </div>

        {showEmployeeStats && (
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Employee Owed</p>
            <p
              className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
                kpis.employeeOwed > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {formatCompactMoney(kpis.employeeOwed, currencySymbol)}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              Taken {formatCompactMoney(kpis.employeeTaken, currencySymbol)}
            </p>
          </div>
        )}
      </div>

      {/* Primary Sales Comparison Chart */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900">
              Sales, Purchases &amp; Cash Flow Comparison
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Switch between daily, monthly, and yearly comparisons
            </p>
          </div>

          <div className="inline-flex items-center p-1 bg-slate-100 rounded-md">
            {(['daily', 'monthly', 'yearly'] as ComparisonGranularity[]).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                  granularity === g
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        {comparisonSeries.length === 0 ? (
          <div className="h-64 flex items-center justify-center border border-dashed border-slate-200 rounded-md bg-slate-50/50 text-xs text-slate-500">
            No transactions logged for {yearLabel} yet. Switch to All Years or add your first entry.
          </div>
        ) : (
          <div className="h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={comparisonSeries}
                margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => formatCompactMoney(Number(v), currencySymbol)}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    formatMoney(Number(value), currencySymbol),
                    String(name),
                  ]}
                  contentStyle={{
                    borderRadius: '6px',
                    border: '1px solid #CBD5E1',
                    fontSize: '12px',
                    backgroundColor: '#FFFFFF',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                {role === 'owner' && effectiveDivision === 'all' ? (
                  <>
                    <Bar
                      dataKey="wholesaleSales"
                      name="Wholesale Sales"
                      fill="#2563EB"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    />
                    <Bar
                      dataKey="retailSales"
                      name="Retail Sales"
                      fill="#0F766E"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={28}
                    />
                  </>
                ) : (
                  <Bar
                    dataKey="sales"
                    name="Sales"
                    fill="#0F766E"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={32}
                  />
                )}
                <Bar
                  dataKey="purchases"
                  name="Purchases"
                  fill="#D97706"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={28}
                />
                <Line
                  type="monotone"
                  dataKey="netCashFlow"
                  name="Net Cash Flow"
                  stroke="#0F172A"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#0F172A' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Two-column analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Store Performance Ranking
            </h2>
            <span className="text-xs text-slate-500">{storeSummaries.length} stores</span>
          </div>

          {storeSummaries.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No store activity for {yearLabel}.
            </p>
          ) : (
            <>
              <div className="h-52 w-full mb-5">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={storeSummaries.slice(0, 8)}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 16, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                    <XAxis
                      type="number"
                      tickFormatter={(v) => formatCompactMoney(Number(v), currencySymbol)}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="storeName"
                      width={120}
                      tick={{ fontSize: 11, fill: '#334155' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      formatter={(value: unknown, name: unknown) => [
                        formatMoney(Number(value), currencySymbol),
                        String(name),
                      ]}
                    />
                    <Bar dataKey="sales" name="Sales" fill="#0F766E" radius={[0, 3, 3, 0]} barSize={14} />
                    <Bar dataKey="purchases" name="Purchases" fill="#CBD5E1" radius={[0, 3, 3, 0]} barSize={14} />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                      <th className="py-2 pr-3">Store / Shop</th>
                      <th className="py-2 px-3">Division</th>
                      <th className="py-2 px-3 text-right">Sales</th>
                      <th className="py-2 px-3 text-right">Purchases</th>
                      <th className="py-2 pl-3 text-right">Gross Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {storeSummaries.map((s) => (
                      <tr key={`${s.division}-${s.storeName}`} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-medium text-slate-900">{s.storeName}</td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 capitalize">{s.division}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-900">
                          {formatMoney(s.sales, currencySymbol)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-600">
                          {formatMoney(s.purchases, currencySymbol)}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-mono text-xs tabular-nums font-medium ${
                            s.grossProfit >= 0 ? 'text-teal-800' : 'text-red-700'
                          }`}
                        >
                          {formatMoney(s.grossProfit, currencySymbol)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 flex flex-col">
          <div className="mb-4">
            <h2 className="font-display font-semibold text-base text-slate-900">
              Payment Method Breakdown
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Distribution across sales and payments
            </p>
          </div>

          {paymentBreakdown.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-500 py-8">
              No payment method data yet.
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between">
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={paymentBreakdown}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={80}
                      paddingAngle={2}
                    >
                      {paymentBreakdown.map((_, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={PIE_COLORS[index % PIE_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: unknown) =>
                        formatMoney(Number(value), currencySymbol)
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-4 divide-y divide-slate-100 text-xs">
                {paymentBreakdown.map((item, idx) => (
                  <div
                    key={item.name}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{
                          backgroundColor: PIE_COLORS[idx % PIE_COLORS.length],
                        }}
                      />
                      {item.name}
                    </span>
                    <span className="font-mono tabular-nums text-slate-900">
                      {formatMoney(item.value, currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Recent Ledger Activity */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display font-semibold text-base text-slate-900">
            Recent Entries
          </h2>
          <span className="text-xs text-slate-500">Latest 8 rows</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Store · Division</th>
                <th className="py-2.5 px-4">Party / Employee</th>
                <th className="py-2.5 px-4">Ref / Details</th>
                <th className="py-2.5 px-4 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-sm text-slate-500">
                    No records for {yearLabel}.
                  </td>
                </tr>
              ) : (
                recentRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {rec.dateIso || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium text-slate-700 capitalize whitespace-nowrap">
                      {rec.category}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {rec.storeName} · <span className="capitalize">{rec.division}</span>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-900">
                      {rec.employeeName || rec.party || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 max-w-xs truncate">
                      {rec.category === 'sales' || rec.category === 'purchases'
                        ? rec.reference || rec.notes || '—'
                        : rec.item || rec.notes || '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {formatMoney(rec.amount, currencySymbol)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
