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
import { Download, Edit3, FileSpreadsheet, FileText, Plus, Search, Trash2, X } from 'lucide-react';
import {
  Division,
  NormalizedRecord,
  PendingConfirmation,
  RecordCategory,
  StoreDoc,
  UserRole,
} from '../types/ledger';
import {
  computeEmployeeSummaries,
  formatCompactMoney,
  formatMoney,
} from '../lib/analytics';
import { deleteLedgerEntry, updateLedgerEntry } from '../lib/firestoreStore';
import { exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface LedgerTableViewProps {
  category: RecordCategory;
  title: string;
  subtitle: string;
  role: UserRole;
  isActualOwner: boolean;
  canEdit?: boolean;
  records: NormalizedRecord[];
  stores: StoreDoc[];
  currencySymbol: string;
  onOpenNewEntry: (category: RecordCategory) => void;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onAfterWrite: () => Promise<void>;
  onNotice: (message: string) => void;
}

export function LedgerTableView({
  category,
  title,
  subtitle,
  role,
  isActualOwner,
  canEdit = true,
  records,
  stores,
  currencySymbol,
  onOpenNewEntry,
  onRequestConfirm,
  onAfterWrite,
  onNotice,
}: LedgerTableViewProps) {
  const [search, setSearch] = useState('');
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [divisionFilter, setDivisionFilter] = useState<Division | 'all'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [editingRecord, setEditingRecord] = useState<NormalizedRecord | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editParty, setEditParty] = useState('');
  const [editItem, setEditItem] = useState('');
  const [editPaymentMethod, setEditPaymentMethod] = useState('');
  const [editEmployee, setEditEmployee] = useState('');
  const [editTaken, setEditTaken] = useState('');
  const [editRepaid, setEditRepaid] = useState('');
  const [editOwed, setEditOwed] = useState('');
  const [editStatus, setEditStatus] = useState('Paid');
  const [editRef, setEditRef] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStoreId, setEditStoreId] = useState('');
  const [saving, setSaving] = useState(false);

  const categoryRecords = useMemo(
    () => records.filter((r) => r.category === category),
    [records, category]
  );

  const uniqueStores = useMemo(() => {
    const s = new Set<string>();
    categoryRecords.forEach((r) => s.add(r.storeName));
    return Array.from(s).sort();
  }, [categoryRecords]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categoryRecords
      .filter((r) => {
        if (storeFilter !== 'all' && r.storeName !== storeFilter) return false;
        if (role === 'owner' && divisionFilter !== 'all' && r.division !== divisionFilter) {
          return false;
        }
        if (dateFrom && r.dateIso && r.dateIso < dateFrom) return false;
        if (dateTo && r.dateIso && r.dateIso > dateTo) return false;
        if (q) {
          const hay = [
            r.storeName,
            r.party,
            r.employeeName,
            r.item,
            r.paymentMethod,
            r.reference,
            r.notes,
            r.status,
            r.dateIso || '',
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.dateIso || '').localeCompare(a.dateIso || ''));
  }, [categoryRecords, search, storeFilter, divisionFilter, dateFrom, dateTo, role]);

  const totals = useMemo(() => {
    return filteredRecords.reduce(
      (acc, r) => ({
        amount: acc.amount + r.amount,
        taken: acc.taken + r.moneyTaken,
        repaid: acc.repaid + r.moneyRepaid,
        owed: acc.owed + r.moneyOwed,
      }),
      { amount: 0, taken: 0, repaid: 0, owed: 0 }
    );
  }, [filteredRecords]);

  const employeeSummaries = useMemo(
    () => (category === 'employees' ? computeEmployeeSummaries(filteredRecords) : []),
    [category, filteredRecords]
  );

  const exportCsv = () => {
    const isInvoiceCat = category === 'sales' || category === 'purchases';
    const headers =
      category === 'employees'
        ? ['Date', 'Employee', 'Store', 'Division', 'Money Taken', 'Salary / Repaid', 'Balance', 'Status', 'Notes']
        : isInvoiceCat
        ? ['Date', 'Invoice / Ref', 'Store', 'Division', category === 'purchases' ? 'Supplier' : 'Customer', 'Invoice Total', 'Payment Method', 'Status', 'Notes']
        : ['Date', 'Reference', 'Store', 'Division', 'Party', 'Details', 'Amount', 'Payment Method', 'Status', 'Notes'];

    const rows = filteredRecords.map((r) =>
      category === 'employees'
        ? [
            r.dateIso || '',
            r.employeeName || r.party,
            r.storeName,
            r.division,
            r.moneyTaken.toFixed(2),
            r.moneyRepaid.toFixed(2),
            r.moneyOwed.toFixed(2),
            r.status,
            r.notes,
          ]
        : isInvoiceCat
        ? [
            r.dateIso || '',
            r.reference,
            r.storeName,
            r.division,
            r.party,
            r.amount.toFixed(2),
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
            r.amount.toFixed(2),
            r.paymentMethod,
            r.status,
            r.notes,
          ]
    );

    const csvContent = [headers, ...rows]
      .map((row) =>
        row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')
      )
      .join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledgergrid-${category}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const buildTableExport = () => {
    const isInvoiceCat = category === 'sales' || category === 'purchases';
    const headers =
      category === 'employees'
        ? ['Date', 'Employee', 'Store', 'Division', 'Money Taken', 'Salary / Repaid', 'Balance', 'Status', 'Notes']
        : isInvoiceCat
        ? ['Date', 'Invoice / Ref', 'Store', 'Division', category === 'purchases' ? 'Supplier' : 'Customer', 'Invoice Total', 'Payment Method', 'Status', 'Notes']
        : ['Date', 'Reference', 'Store', 'Division', 'Party', 'Details', 'Amount', 'Payment Method', 'Status', 'Notes'];
    const rows = filteredRecords.map((r) =>
      category === 'employees'
        ? [
            r.dateIso || '',
            r.employeeName || r.party,
            r.storeName,
            r.division,
            Number(r.moneyTaken.toFixed(2)),
            Number(r.moneyRepaid.toFixed(2)),
            Number(r.moneyOwed.toFixed(2)),
            r.status,
            r.notes,
          ]
        : isInvoiceCat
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
    return { headers, rows };
  };

  const exportExcel = () => {
    const { headers, rows } = buildTableExport();
    exportToExcel(`ledgergrid-${category}-${new Date().toISOString().slice(0, 10)}`, [
      { name: title.slice(0, 31), headers, rows },
    ]);
  };

  const exportPdf = () => {
    const { headers, rows } = buildTableExport();
    exportToPdf({
      filenameBase: `ledgergrid-${category}-${new Date().toISOString().slice(0, 10)}`,
      title,
      subtitle,
      orientation: 'landscape',
      summary:
        category === 'employees'
          ? [
              { label: 'Records', value: String(filteredRecords.length) },
              { label: 'Total Taken', value: formatMoney(totals.taken, currencySymbol) },
              { label: 'Salary / Repaid', value: formatMoney(totals.repaid, currencySymbol) },
              { label: 'Owed', value: formatMoney(totals.owed, currencySymbol) },
            ]
          : [
              { label: 'Records', value: String(filteredRecords.length) },
              { label: 'Total Amount', value: formatMoney(totals.amount, currencySymbol) },
            ],
      headers,
      rows: rows.map((row) =>
        row.map((cell, idx) => {
          const isMoney =
            (category === 'employees' && idx >= 4 && idx <= 6) ||
            ((category === 'sales' || category === 'purchases') && idx === 5) ||
            (category !== 'employees' && category !== 'sales' && category !== 'purchases' && idx === 6);
          return isMoney && typeof cell === 'number'
            ? formatMoney(cell, currencySymbol)
            : cell;
        })
      ),
    });
  };

  const openEditRow = (rec: NormalizedRecord) => {
    setEditingRecord(rec);
    setEditDate(rec.dateIso || new Date().toISOString().slice(0, 10));
    setEditAmount(String(rec.amount || 0));
    setEditParty(rec.party || '');
    setEditItem(rec.item || '');
    setEditPaymentMethod(rec.paymentMethod || 'Cash');
    setEditEmployee(rec.employeeName || '');
    setEditTaken(String(rec.moneyTaken || 0));
    setEditRepaid(String(rec.moneyRepaid || 0));
    setEditOwed(String(rec.moneyOwed || 0));
    setEditStatus(rec.status || 'Paid');
    setEditRef(rec.reference || '');
    setEditNotes(rec.notes || '');
    setEditStoreId(rec.storeId || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setSaving(true);
    try {
      const selectedStore = stores.find((s) => s.id === editStoreId);
      const takenNum = Number(editTaken) || 0;
      const repaidNum = Number(editRepaid) || 0;
      const owedNum =
        category === 'employees'
          ? editOwed !== ''
            ? Number(editOwed)
            : Math.max(0, takenNum - repaidNum)
          : 0;

      await updateLedgerEntry(
        editingRecord.id,
        {
          storeId: selectedStore?.id,
          storeName: selectedStore?.name,
          division: selectedStore?.division,
          dateIso: editDate,
          amount:
            category === 'employees'
              ? takenNum || owedNum
              : Number(editAmount) || 0,
          party: editParty,
          item: category === 'sales' || category === 'purchases' ? '' : editItem,
          paymentMethod: editPaymentMethod,
          employeeName: editEmployee,
          moneyTaken: takenNum,
          moneyRepaid: repaidNum,
          moneyOwed: owedNum,
          status: editStatus,
          reference: editRef,
          notes: editNotes,
        },
        isActualOwner
      );
      setEditingRecord(null);
      await onAfterWrite();
      onNotice('Updated entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (rec: NormalizedRecord) => {
    onRequestConfirm({
      title: 'Delete this record?',
      description: `Permanently removes this ${category} entry from ${rec.storeName} (${rec.dateIso || 'undated'}).`,
      details: [
        { label: 'Store', value: `${rec.storeName} (${rec.division})` },
        { label: 'Amount', value: formatMoney(rec.amount, currencySymbol) },
        { label: 'Party / Employee', value: rec.employeeName || rec.party || '—' },
      ],
      confirmLabel: 'Delete Entry',
      destructive: true,
      onConfirm: async () => {
        await deleteLedgerEntry(rec.id);
        await onAfterWrite();
        onNotice('Deleted entry.');
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            {title}
          </h1>
          <p className="text-xs text-slate-500 mt-1">{subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={exportExcel}
            disabled={filteredRecords.length === 0}
            className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={exportPdf}
            disabled={filteredRecords.length === 0}
            className="px-3 py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={filteredRecords.length === 0}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => onOpenNewEntry(category)}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Record
            </button>
          )}
        </div>
      </div>

      {/* Employee Balances Summary & Chart */}
      {category === 'employees' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 bg-white border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
            <div className="p-4">
              <p className="text-xs font-medium text-slate-500">Total Money Taken</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {formatMoney(totals.taken, currencySymbol)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Across {employeeSummaries.length} employees
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs font-medium text-slate-500">Total Repaid</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-teal-800 tabular-nums">
                {formatMoney(totals.repaid, currencySymbol)}
              </p>
              <p className="text-xs text-slate-500 mt-1">Recovered / settled</p>
            </div>
            <div className="p-4">
              <p className="text-xs font-medium text-slate-500">Total Money Owed</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                {formatMoney(totals.owed, currencySymbol)}
              </p>
              <p className="text-xs text-slate-500 mt-1">Outstanding balance due</p>
            </div>
          </div>

          {employeeSummaries.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5">
                <h2 className="font-display font-semibold text-sm text-slate-900 mb-3">
                  Employee Taken vs Owed
                </h2>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={employeeSummaries.slice(0, 10)}
                      margin={{ top: 4, right: 12, left: 0, bottom: 20 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="employeeName"
                        tick={{ fontSize: 10, fill: '#475569' }}
                        angle={-20}
                        textAnchor="end"
                        interval={0}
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
                      <Bar dataKey="totalTaken" name="Taken" fill="#2563EB" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="totalRepaid" name="Repaid" fill="#0F766E" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="totalOwed" name="Owed" fill="#D97706" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h2 className="font-display font-semibold text-sm text-slate-900">
                    Balances by Employee
                  </h2>
                </div>
                <div className="overflow-x-auto max-h-64">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-500">
                        <th className="py-2 px-4">Employee</th>
                        <th className="py-2 px-3">Store(s)</th>
                        <th className="py-2 px-3 text-right">Taken</th>
                        <th className="py-2 px-3 text-right">Repaid</th>
                        <th className="py-2 px-4 text-right">Owed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {employeeSummaries.map((emp) => (
                        <tr key={emp.employeeName} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            {emp.employeeName}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 max-w-[140px] truncate">
                            {emp.stores.join(', ')}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                            {formatMoney(emp.totalTaken, currencySymbol)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-800">
                            {formatMoney(emp.totalRepaid, currencySymbol)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-amber-700">
                            {formatMoney(emp.totalOwed, currencySymbol)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search party, employee, item, invoice…"
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
          />
        </div>

        <DropdownSelect
          value={storeFilter}
          ariaLabel="Filter by store"
          onChange={(val) => setStoreFilter(val)}
          options={[
            { value: 'all', label: 'All Stores' },
            ...uniqueStores.map((st) => ({ value: st, label: st })),
          ]}
          className="px-3 py-1.5 text-xs text-slate-800 min-w-[130px]"
        />

        {role === 'owner' && (
          <DropdownSelect
            value={divisionFilter}
            ariaLabel="Filter by division"
            onChange={(val) => setDivisionFilter(val as Division | 'all')}
            options={[
              { value: 'all', label: 'All Divisions' },
              { value: 'wholesale', label: 'Wholesale' },
              { value: 'retail', label: 'Retail' },
            ]}
            className="px-3 py-1.5 text-xs text-slate-800 min-w-[130px]"
          />
        )}

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
          aria-label="Date from"
        />
        <span className="text-xs text-slate-400">to</span>
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white text-slate-800"
          aria-label="Date to"
        />

        <span className="ml-auto text-xs font-mono tabular-nums text-slate-600">
          {filteredRecords.length} rows ·{' '}
          {category === 'employees'
            ? `Owed ${formatMoney(totals.owed, currencySymbol)}`
            : `Total ${formatMoney(totals.amount, currencySymbol)}`}
        </span>
      </div>

      {/* Main High-Density Data Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-3">Store · Division</th>
                <th className="py-2.5 px-3">
                  {category === 'employees'
                    ? 'Employee'
                    : category === 'purchases'
                    ? 'Supplier'
                    : 'Customer / Party'}
                </th>
                <th className="py-2.5 px-3">
                  {category === 'employees'
                    ? 'Notes / Reason'
                    : category === 'sales' || category === 'purchases'
                    ? 'Invoice / Ref'
                    : 'Details'}
                </th>
                {category === 'employees' ? (
                  <>
                    <th className="py-2.5 px-3 text-right">Taken</th>
                    <th className="py-2.5 px-3 text-right">Salary / Repaid</th>
                    <th className="py-2.5 px-3 text-right">Owed</th>
                  </>
                ) : (
                  <>
                    <th className="py-2.5 px-3">Payment</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">
                      {category === 'sales' || category === 'purchases' ? 'Invoice Total' : 'Amount'}
                    </th>
                  </>
                )}
                {canEdit && <th className="py-2.5 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="py-12 text-center text-sm text-slate-500"
                  >
                    No {title.toLowerCase()} records found. Click Add Record to log an
                    entry or import your historical sheets.
                  </td>
                </tr>
              ) : (
                filteredRecords.slice(0, 300).map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {rec.dateIso || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                      {rec.storeName}{' '}
                      <span className="text-slate-400">·</span>{' '}
                      <span className="capitalize text-slate-500">{rec.division}</span>
                    </td>
                    <td className="py-2.5 px-3 text-xs font-medium text-slate-900">
                      {rec.employeeName || rec.party || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 max-w-xs truncate">
                      {category === 'sales' || category === 'purchases'
                        ? rec.reference || rec.notes || '—'
                        : rec.item || rec.notes || rec.reference || '—'}
                    </td>
                    {category === 'employees' ? (
                      <>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-900">
                          {formatMoney(rec.moneyTaken, currencySymbol)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-teal-800">
                          {formatMoney(rec.moneyRepaid, currencySymbol)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums font-semibold text-amber-700">
                          {formatMoney(rec.moneyOwed, currencySymbol)}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                          {rec.paymentMethod || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                          {rec.status || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums font-medium text-slate-900 whitespace-nowrap">
                          {formatMoney(rec.amount, currencySymbol)}
                        </td>
                      </>
                    )}
                    {canEdit && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditRow(rec)}
                          className="p-1 text-slate-400 hover:text-teal-700 rounded cursor-pointer mr-1"
                          title="Edit record"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {isActualOwner && (
                          <button
                            type="button"
                            onClick={() => handleDelete(rec)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                            title="Delete record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {filteredRecords.length > 300 && (
          <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 text-xs text-slate-500">
            Showing first 300 of {filteredRecords.length} rows. Narrow filters or export CSV for all rows.
          </div>
        )}
      </div>

      {/* Edit Modal */}
      {editingRecord && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[88vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-slate-900">
                Edit Record
              </h3>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-6 overflow-y-auto space-y-3.5">
              {isActualOwner && stores.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Store
                  </label>
                  <DropdownSelect
                    value={editStoreId}
                    ariaLabel="Edit store"
                    onChange={(val) => setEditStoreId(val)}
                    options={stores.map((s) => ({
                      value: s.id,
                      label: `${s.name} (${s.division})`,
                    }))}
                    className="w-full px-3 py-1.5 text-sm"
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    required
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                {category === 'employees' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Employee
                    </label>
                    <input
                      type="text"
                      value={editEmployee}
                      onChange={(e) => setEditEmployee(e.target.value)}
                      required
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Amount ({currencySymbol})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={editAmount}
                      onChange={(e) => setEditAmount(e.target.value)}
                      required
                      className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                )}
              </div>

              {category === 'employees' ? (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Taken
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={editTaken}
                      onChange={(e) => setEditTaken(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Repaid
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={editRepaid}
                      onChange={(e) => setEditRepaid(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Owed
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={editOwed}
                      onChange={(e) => setEditOwed(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              ) : category === 'sales' || category === 'purchases' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {category === 'purchases' ? 'Supplier / Vendor' : 'Customer / Buyer'}
                  </label>
                  <input
                    type="text"
                    value={editParty}
                    onChange={(e) => setEditParty(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Party
                    </label>
                    <input
                      type="text"
                      value={editParty}
                      onChange={(e) => setEditParty(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Details
                    </label>
                    <input
                      type="text"
                      value={editItem}
                      onChange={(e) => setEditItem(e.target.value)}
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payment Method
                  </label>
                  <input
                    type="text"
                    value={editPaymentMethod}
                    onChange={(e) => setEditPaymentMethod(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Status
                  </label>
                  <DropdownSelect
                    value={editStatus}
                    ariaLabel="Edit status"
                    onChange={(val) => setEditStatus(val)}
                    options={[
                      { value: 'Paid', label: 'Paid' },
                      { value: 'Pending', label: 'Pending' },
                      { value: 'Partial', label: 'Partial' },
                      { value: 'Overdue', label: 'Overdue' },
                      { value: 'Settled', label: 'Settled' },
                    ]}
                    className="w-full px-3 py-1.5 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Reference
                  </label>
                  <input
                    type="text"
                    value={editRef}
                    onChange={(e) => setEditRef(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Notes
                  </label>
                  <input
                    type="text"
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
