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
import { Download, FileSpreadsheet, FileText, Plus, Trash2, X } from 'lucide-react';
import {
  NormalizedRecord,
  PendingConfirmation,
  StoreDoc,
} from '../types/ledger';
import {
  computeEmployeeSummaries,
  formatCompactMoney,
  formatMoney,
} from '../lib/analytics';
import { createLedgerEntry, deleteLedgerEntry } from '../lib/firestoreStore';
import { exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface EmployeeLedgerViewProps {
  isActualOwner: boolean;
  canEdit?: boolean;
  selfOnly?: boolean;
  linkedEmployeeName?: string;
  records: NormalizedRecord[];
  stores: StoreDoc[];
  ownerId: string;
  currencySymbol: string;
  defaultYear: number;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

export function EmployeeLedgerView({
  isActualOwner,
  canEdit = true,
  selfOnly = false,
  linkedEmployeeName = '',
  records,
  stores,
  ownerId,
  currencySymbol,
  defaultYear,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: EmployeeLedgerViewProps) {
  const effectiveCanEdit = canEdit && !selfOnly;
  const employeeRecords = useMemo(
    () => records.filter((r) => r.category === 'employees'),
    [records]
  );

  const employeeSummaries = useMemo(
    () => computeEmployeeSummaries(employeeRecords),
    [employeeRecords]
  );

  const [selectedEmployee, setSelectedEmployee] = useState<string>('');
  const [modalOpen, setModalOpen] = useState(false);
  const [mode, setMode] = useState<'taken' | 'salary'>('taken');
  const [empNameInput, setEmpNameInput] = useState('');
  const [storeId, setStoreId] = useState(stores[0]?.id || '');
  const [dateIso, setDateIso] = useState(`${defaultYear || 2027}-01-01`);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeEmployeeName = selfOnly
    ? employeeSummaries[0]?.employeeName || linkedEmployeeName.trim()
    : selectedEmployee || employeeSummaries[0]?.employeeName || '';

  const statementRows = useMemo(() => {
    if (!activeEmployeeName) return [];
    const target = activeEmployeeName.toLowerCase().trim();
    const rows = employeeRecords
      .filter(
        (r) => (r.employeeName || r.party || '').toLowerCase().trim() === target
      )
      .sort((a, b) => (a.dateIso || '').localeCompare(b.dateIso || ''));

    let balance = 0;
    return rows.map((r) => {
      balance = balance - r.moneyTaken + r.moneyRepaid;
      return {
        ...r,
        runningBalance: balance,
      };
    });
  }, [employeeRecords, activeEmployeeName]);

  const totals = useMemo(() => {
    return employeeRecords.reduce(
      (acc, r) => ({
        taken: acc.taken + r.moneyTaken,
        salary: acc.salary + r.moneyRepaid,
        owed: acc.owed + Math.max(0, r.moneyTaken - r.moneyRepaid),
      }),
      { taken: 0, salary: 0, owed: 0 }
    );
  }, [employeeRecords]);

  const activeBalance =
    statementRows.length > 0
      ? statementRows[statementRows.length - 1].runningBalance
      : 0;

  const openQuickModal = (nextMode: 'taken' | 'salary', prefillName?: string) => {
    setMode(nextMode);
    setEmpNameInput(prefillName ?? activeEmployeeName);
    setStoreId((prev) =>
      stores.some((s) => s.id === prev) ? prev : stores[0]?.id || ''
    );
    const today = new Date().toISOString().slice(0, 10);
    setDateIso(today);
    setDescription(nextMode === 'salary' ? 'Monthly Salary' : '');
    setAmount(nextMode === 'salary' ? '7000' : '');
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetStore = stores.find((s) => s.id === storeId) || stores[0];
    if (!targetStore) {
      setError('Add a store under Stores & Shops first.');
      return;
    }
    const num = Number(amount) || 0;
    if (num <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await createLedgerEntry({
        ownerId: targetStore.ownerId || ownerId,
        storeId: targetStore.id,
        storeName: targetStore.name,
        category: 'employees',
        division: targetStore.division,
        dateIso,
        amount: num,
        quantity: 0,
        unitPrice: 0,
        party: empNameInput.trim(),
        item: description.trim() || (mode === 'salary' ? 'Monthly Salary' : 'Cash Taken'),
        paymentMethod: 'Cash',
        employeeName: empNameInput.trim(),
        moneyTaken: mode === 'taken' ? num : 0,
        moneyRepaid: mode === 'salary' ? num : 0,
        moneyOwed: mode === 'taken' ? num : 0,
        status: mode === 'salary' ? 'Settled' : 'Pending',
        reference: '',
        notes: description.trim(),
        source: 'app',
      });
      setSelectedEmployee(empNameInput.trim());
      setModalOpen(false);
      await onRefresh();
      onNotice(
        mode === 'salary'
          ? `Credited salary (${formatMoney(num, currencySymbol)}) to ${empNameInput.trim()}.`
          : `Recorded cash taken (${formatMoney(num, currencySymbol)}) for ${empNameInput.trim()}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (rec: NormalizedRecord) => {
    onRequestConfirm({
      title: 'Delete employee entry?',
      description: `Removes ${rec.dateIso || 'entry'} from ${rec.employeeName || activeEmployeeName}'s statement.`,
      details: [
        { label: 'Description', value: rec.item || rec.notes || '—' },
        { label: 'Taken', value: formatMoney(rec.moneyTaken, currencySymbol) },
        { label: 'Salary / Credit', value: formatMoney(rec.moneyRepaid, currencySymbol) },
      ],
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: async () => {
        await deleteLedgerEntry(rec.id);
        await onRefresh();
        onNotice('Deleted employee entry.');
      },
    });
  };

  const exportCsv = () => {
    const headers = ['Date', 'Description', 'Taken', 'Salary', 'Balance'];
    const data = statementRows.map((r) => [
      r.dateIso || '',
      r.item || r.notes || '',
      r.moneyTaken ? r.moneyTaken.toFixed(2) : '',
      r.moneyRepaid ? r.moneyRepaid.toFixed(2) : '',
      r.runningBalance.toFixed(2),
    ]);
    const csv = [headers, ...data]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `employee-${(activeEmployeeName || 'statement').toLowerCase().replace(/\s+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportExcel = () => {
    const label = activeEmployeeName || 'Employee';
    const headers = ['Date', 'Description', 'Store', 'Taken', 'Salary / Credit', 'Balance'];
    const rows = statementRows.map((r) => [
      r.dateIso || '',
      r.item || r.notes || '',
      r.storeName,
      r.moneyTaken ? Number(r.moneyTaken.toFixed(2)) : '',
      r.moneyRepaid ? Number(r.moneyRepaid.toFixed(2)) : '',
      Number(r.runningBalance.toFixed(2)),
    ]);
    exportToExcel(`employee-${label.toLowerCase().replace(/\s+/g, '-')}`, [
      { name: label.slice(0, 31), headers, rows },
    ]);
  };

  const exportPdf = () => {
    const label = activeEmployeeName || 'Employee';
    const totalEmpTaken = statementRows.reduce((s, r) => s + r.moneyTaken, 0);
    const totalEmpSalary = statementRows.reduce((s, r) => s + r.moneyRepaid, 0);
    exportToPdf({
      filenameBase: `employee-${label.toLowerCase().replace(/\s+/g, '-')}`,
      title: `Employee Statement — ${label}`,
      subtitle: 'Advances taken, monthly salary credits & running balance',
      summary: [
        { label: 'Total Taken', value: formatMoney(totalEmpTaken, currencySymbol) },
        { label: 'Total Salary / Credit', value: formatMoney(totalEmpSalary, currencySymbol) },
        {
          label: 'Current Balance',
          value: formatMoney(activeBalance, currencySymbol),
        },
      ],
      headers: ['Date', 'Description', 'Taken', 'Salary / Credit', 'Balance'],
      rows: statementRows.map((r) => [
        r.dateIso || '',
        r.item || r.notes || '',
        r.moneyTaken ? formatMoney(r.moneyTaken, currencySymbol) : '—',
        r.moneyRepaid ? formatMoney(r.moneyRepaid, currencySymbol) : '—',
        formatMoney(r.runningBalance, currencySymbol),
      ]),
      footerNote: 'Negative balance means the employee owes the business.',
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            {selfOnly ? 'My Salary & Advances Statement' : 'Employee Advances & Salary Statements'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {selfOnly
              ? 'View your own cash advances taken, monthly salary credits, and current balance'
              : 'Track cash taken, monthly salary credits, and live running balances for every employee'}
          </p>
        </div>

        {effectiveCanEdit && (
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => openQuickModal('salary')}
              className="px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Credit Salary
            </button>
            <button
              type="button"
              onClick={() => openQuickModal('taken')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Record Advance Taken
            </button>
          </div>
        )}
      </div>

      {/* Totals Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 bg-white border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Total Taken</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totals.taken, currencySymbol)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {selfOnly ? 'Your advances taken' : `Across ${employeeSummaries.length} employee(s)`}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Total Salary / Credits</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-teal-800 tabular-nums">
            {formatMoney(totals.salary, currencySymbol)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Net Outstanding Balance</p>
          <p
            className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
              totals.salary - totals.taken < 0 ? 'text-red-700' : 'text-teal-800'
            }`}
          >
            {formatMoney(totals.salary - totals.taken, currencySymbol)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {selfOnly
              ? 'Negative balance = advance owed'
              : 'Negative balance = owed by employees'}
          </p>
        </div>
      </div>

      {/* Chart + Employee Selector List */}
      {!selfOnly && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-display font-semibold text-sm text-slate-900">
              Employees
            </h2>
            {canEdit && (
              <button
                type="button"
                onClick={() => openQuickModal('taken', '')}
                className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
              >
                + New Employee
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
            {employeeSummaries.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center">
                No employee advances logged yet. Click Record Advance Taken to start.
              </p>
            ) : (
              employeeSummaries.map((emp) => {
                const netBal = emp.totalRepaid - emp.totalTaken;
                const active = emp.employeeName === activeEmployeeName;
                return (
                  <button
                    key={emp.employeeName}
                    type="button"
                    onClick={() => setSelectedEmployee(emp.employeeName)}
                    className={`w-full text-left px-5 py-3 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      active ? 'bg-teal-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{emp.employeeName}</p>
                      <p className="text-[11px] text-slate-500">
                        {emp.entriesCount} entries · {emp.stores.join(', ')}
                      </p>
                    </div>
                    <span
                      className={`font-mono text-xs font-bold tabular-nums ${
                        netBal < 0 ? 'text-red-700' : 'text-teal-800'
                      }`}
                    >
                      {formatMoney(netBal, currencySymbol)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="font-display font-semibold text-sm text-slate-900 mb-3">
            Taken vs Salary / Credit
          </h2>
          {employeeSummaries.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400">
              Chart appears once employee entries are added.
            </div>
          ) : (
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
                  <Bar dataKey="totalTaken" name="Taken" fill="#DC2626" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="totalRepaid" name="Salary / Credit" fill="#0F766E" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>
      )}

      {selfOnly && statementRows.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-xs text-slate-500">
          {activeEmployeeName
            ? `No salary or advance entries found yet for "${activeEmployeeName}".`
            : 'No employee name is linked to your account yet. Ask the owner to link your name under Roles & Settings.'}
        </div>
      )}

      {/* Individual Statement (mirrors Umer Ali Guj 2026 PDF) */}
      {activeEmployeeName && (!selfOnly || statementRows.length > 0) && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-bold text-base text-slate-900">
                Statement: {activeEmployeeName}
              </h2>
              <p className="text-xs text-slate-500">
                Current running balance:{' '}
                <span
                  className={`font-mono font-bold ${
                    activeBalance < 0 ? 'text-red-700' : 'text-teal-800'
                  }`}
                >
                  {formatMoney(activeBalance, currencySymbol)}
                </span>{' '}
                {activeBalance < 0 ? '(employee owes business)' : '(credit)'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 no-print">
              <button
                type="button"
                onClick={exportExcel}
                disabled={statementRows.length === 0}
                className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={exportPdf}
                disabled={statementRows.length === 0}
                className="px-3 py-1.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF
              </button>
              <button
                type="button"
                onClick={exportCsv}
                disabled={statementRows.length === 0}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100 text-left text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">Taken</th>
                  <th className="py-2.5 px-3 text-right">Salary / Credit</th>
                  <th className="py-2.5 px-4 text-right">Balance</th>
                  {isActualOwner && (
                    <th className="py-2.5 px-3 text-right no-print">Del</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statementRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {row.dateIso || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-900">
                      {row.item || row.notes || 'Cash Advance'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {row.moneyTaken ? formatMoney(row.moneyTaken, currencySymbol) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-800 whitespace-nowrap">
                      {row.moneyRepaid ? formatMoney(row.moneyRepaid, currencySymbol) : '—'}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                        row.runningBalance < 0
                          ? 'bg-red-50 text-red-800'
                          : 'bg-teal-50 text-teal-900'
                      }`}
                    >
                      {formatMoney(row.runningBalance, currencySymbol)}
                    </td>
                    {isActualOwner && (
                      <td className="py-2.5 px-3 text-right no-print">
                        <button
                          type="button"
                          onClick={() => handleDelete(row)}
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Quick Add Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display font-semibold text-base text-slate-900">
                {mode === 'salary' ? 'Credit Employee Salary' : 'Record Advance Taken'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Employee Name
                </label>
                <input
                  type="text"
                  value={empNameInput}
                  onChange={(e) => setEmpNameInput(e.target.value)}
                  placeholder="e.g. Umer Ali"
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={dateIso}
                    onChange={(e) => setDateIso(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Store
                  </label>
                  <DropdownSelect
                    value={storeId}
                    ariaLabel="Store"
                    onChange={(val) => setStoreId(val)}
                    options={stores.map((s) => ({
                      value: s.id,
                      label: s.name,
                    }))}
                    required
                    className="w-full px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {mode === 'salary'
                    ? `Salary / Credit Amount (${currencySymbol})`
                    : `Cash / Advance Taken (${currencySymbol})`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  required
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description (e.g. Cash Ali self, Given by Saeed, Monthly Salary)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              {error && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                  {error}
                </p>
              )}

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
