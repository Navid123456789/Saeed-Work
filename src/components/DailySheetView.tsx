import { useEffect, useMemo, useState } from 'react';
import { Download, Edit3, FileSpreadsheet, FileText, Plus, Printer, Save, Trash2, X } from 'lucide-react';
import {
  DailySheetRowDoc,
  DailySheetSummaryDoc,
  PendingConfirmation,
  StoreDoc,
} from '../types/ledger';
import {
  deleteDailySheetRow,
  saveDailySheetRow,
  saveDailySheetSummary,
} from '../lib/firestoreStore';
import { formatMoney } from '../lib/analytics';
import { exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface DailySheetViewProps {
  isActualOwner: boolean;
  canEdit?: boolean;
  stores: StoreDoc[];
  rows: DailySheetRowDoc[];
  summaries: DailySheetSummaryDoc[];
  ownerId: string;
  currencySymbol: string;
  defaultYear: number;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

export function DailySheetView({
  isActualOwner,
  canEdit = true,
  stores,
  rows,
  summaries,
  ownerId,
  currencySymbol,
  defaultYear,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: DailySheetViewProps) {
  const [selectedStoreId, setSelectedStoreId] = useState(stores[0]?.id || '');
  const [monthKey, setMonthKey] = useState(() => {
    const now = new Date();
    const y = defaultYear || now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  });

  // Row modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [dateIso, setDateIso] = useState(`${monthKey}-01`);
  const [netCash, setNetCash] = useState('');
  const [cardSale, setCardSale] = useState('');
  const [eftSale, setEftSale] = useState('');
  const [tillCashOut, setTillCashOut] = useState('');
  const [expense, setExpense] = useState('');
  const [expenseDetails, setExpenseDetails] = useState('');
  const [stockTransferIn, setStockTransferIn] = useState('');
  const [purchases, setPurchases] = useState('');
  const [cashIn, setCashIn] = useState('');
  const [cashOut, setCashOut] = useState('');
  const [remarks, setRemarks] = useState('');
  const [savingRow, setSavingRow] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // End-of-month summary editor state
  const [openingCash, setOpeningCash] = useState('0');
  const [rent, setRent] = useState('0');
  const [otherExpenses, setOtherExpenses] = useState('0');
  const [stockValue, setStockValue] = useState('0');
  const [balanceReceivable, setBalanceReceivable] = useState('0');
  const [balancePayable, setBalancePayable] = useState('0');
  const [savingSummary, setSavingSummary] = useState(false);

  useEffect(() => {
    if (!stores.some((s) => s.id === selectedStoreId) && stores.length > 0) {
      setSelectedStoreId(stores[0].id);
    }
  }, [stores, selectedStoreId]);

  const activeStore = stores.find((s) => s.id === selectedStoreId) || stores[0] || null;

  const activeSummary = useMemo(() => {
    if (!activeStore) return null;
    return (
      summaries.find(
        (s) => s.storeId === activeStore.id && s.monthKey === monthKey
      ) || null
    );
  }, [summaries, activeStore, monthKey]);

  useEffect(() => {
    setOpeningCash(String(activeSummary?.openingCash ?? 0));
    setRent(String(activeSummary?.rent ?? 0));
    setOtherExpenses(String(activeSummary?.otherExpenses ?? 0));
    setStockValue(String(activeSummary?.stockValue ?? 0));
    setBalanceReceivable(String(activeSummary?.balanceReceivable ?? 0));
    setBalancePayable(String(activeSummary?.balancePayable ?? 0));
  }, [activeSummary, selectedStoreId, monthKey]);

  const sheetRows = useMemo(() => {
    if (!activeStore) return [];
    const filtered = rows
      .filter((r) => r.storeId === activeStore.id && r.monthKey === monthKey)
      .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

    let runningCoh = Number(openingCash) || 0;
    return filtered.map((r) => {
      const totalSale = r.netCash + r.cardSale + r.eftSale;
      runningCoh = runningCoh + r.netCash + r.cashIn - r.cashOut - r.expense - r.tillCashOut;
      return {
        ...r,
        totalSale,
        coh: runningCoh,
      };
    });
  }, [rows, activeStore, monthKey, openingCash]);

  const totals = useMemo(() => {
    return sheetRows.reduce(
      (acc, r) => ({
        netCash: acc.netCash + r.netCash,
        cardSale: acc.cardSale + r.cardSale,
        eftSale: acc.eftSale + r.eftSale,
        totalSale: acc.totalSale + r.totalSale,
        tillCashOut: acc.tillCashOut + r.tillCashOut,
        expense: acc.expense + r.expense,
        stockTransferIn: acc.stockTransferIn + r.stockTransferIn,
        purchases: acc.purchases + r.purchases,
        cashIn: acc.cashIn + r.cashIn,
        cashOut: acc.cashOut + r.cashOut,
        finalCoh: r.coh,
      }),
      {
        netCash: 0,
        cardSale: 0,
        eftSale: 0,
        totalSale: 0,
        tillCashOut: 0,
        expense: 0,
        stockTransferIn: 0,
        purchases: 0,
        cashIn: 0,
        cashOut: 0,
        finalCoh: Number(openingCash) || 0,
      }
    );
  }, [sheetRows, openingCash]);

  const openAddModal = () => {
    setEditingRowId(null);
    const today = new Date().toISOString().slice(0, 10);
    setDateIso(today.startsWith(monthKey) ? today : `${monthKey}-01`);
    setNetCash('');
    setCardSale('');
    setEftSale('');
    setTillCashOut('');
    setExpense('');
    setExpenseDetails('');
    setStockTransferIn('');
    setPurchases('');
    setCashIn('');
    setCashOut('');
    setRemarks('');
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (r: DailySheetRowDoc) => {
    setEditingRowId(r.id);
    setDateIso(r.dateIso);
    setNetCash(r.netCash ? String(r.netCash) : '');
    setCardSale(r.cardSale ? String(r.cardSale) : '');
    setEftSale(r.eftSale ? String(r.eftSale) : '');
    setTillCashOut(r.tillCashOut ? String(r.tillCashOut) : '');
    setExpense(r.expense ? String(r.expense) : '');
    setExpenseDetails(r.expenseDetails || '');
    setStockTransferIn(r.stockTransferIn ? String(r.stockTransferIn) : '');
    setPurchases(r.purchases ? String(r.purchases) : '');
    setCashIn(r.cashIn ? String(r.cashIn) : '');
    setCashOut(r.cashOut ? String(r.cashOut) : '');
    setRemarks(r.remarks || '');
    setError(null);
    setModalOpen(true);
  };

  const handleSaveRow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStore) return;
    setSavingRow(true);
    setError(null);
    try {
      await saveDailySheetRow({
        id: editingRowId || undefined,
        ownerId: activeStore.ownerId || ownerId,
        storeId: activeStore.id,
        storeName: activeStore.name,
        division: activeStore.division,
        dateIso,
        netCash: Number(netCash) || 0,
        cardSale: Number(cardSale) || 0,
        eftSale: Number(eftSale) || 0,
        tillCashOut: Number(tillCashOut) || 0,
        expense: Number(expense) || 0,
        expenseDetails,
        stockTransferIn: Number(stockTransferIn) || 0,
        purchases: Number(purchases) || 0,
        cashIn: Number(cashIn) || 0,
        cashOut: Number(cashOut) || 0,
        remarks,
      });
      setModalOpen(false);
      await onRefresh();
      onNotice(`Saved daily record for ${activeStore.name} (${dateIso}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save daily record.');
    } finally {
      setSavingRow(false);
    }
  };

  const handleDeleteRow = (row: DailySheetRowDoc) => {
    onRequestConfirm({
      title: 'Delete daily row?',
      description: `Removes ${row.dateIso} from ${row.storeName}.`,
      details: [
        { label: 'Total Sale', value: formatMoney(row.totalSale, currencySymbol) },
        { label: 'Expense', value: formatMoney(row.expense, currencySymbol) },
      ],
      confirmLabel: 'Delete Row',
      destructive: true,
      onConfirm: async () => {
        await deleteDailySheetRow(row.id);
        await onRefresh();
        onNotice(`Deleted daily row ${row.dateIso}.`);
      },
    });
  };

  const handleSaveSummary = async () => {
    if (!activeStore) return;
    setSavingSummary(true);
    try {
      await saveDailySheetSummary({
        ownerId: activeStore.ownerId || ownerId,
        storeId: activeStore.id,
        storeName: activeStore.name,
        division: activeStore.division,
        monthKey,
        openingCash: Number(openingCash) || 0,
        rent: Number(rent) || 0,
        otherExpenses: Number(otherExpenses) || 0,
        stockValue: Number(stockValue) || 0,
        balanceReceivable: Number(balanceReceivable) || 0,
        balancePayable: Number(balancePayable) || 0,
      });
      await onRefresh();
      onNotice(`Saved ${monthKey} end-of-month balances for ${activeStore.name}.`);
    } finally {
      setSavingSummary(false);
    }
  };

  const exportCsv = () => {
    const headers = [
      'DATE',
      'Net Cash',
      'CARD SALE',
      'EFT',
      'TOTAL SALE',
      'Till Cash Out',
      'Expense',
      'EXP Details',
      'Stock Transfer In',
      'Purchases',
      'Cash In',
      'CASH Out',
      'COH',
      'Remarks',
    ];
    const dataRows = sheetRows.map((r) => [
      r.dateIso,
      r.netCash.toFixed(2),
      r.cardSale.toFixed(2),
      r.eftSale.toFixed(2),
      r.totalSale.toFixed(2),
      r.tillCashOut.toFixed(2),
      r.expense.toFixed(2),
      r.expenseDetails,
      r.stockTransferIn.toFixed(2),
      r.purchases.toFixed(2),
      r.cashIn.toFixed(2),
      r.cashOut.toFixed(2),
      r.coh.toFixed(2),
      r.remarks,
    ]);
    const csv = [headers, ...dataRows]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeStore?.name || 'store'}-daily-${monthKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportExcel = () => {
    if (!activeStore) return;
    const headers = [
      'Date',
      'Net Cash',
      'Card Sale',
      'EFT',
      'Total Sale',
      'Till Cash Out',
      'Expense',
      'EXP Details',
      'Stock Transfer In',
      'Purchases',
      'Cash In',
      'Cash Out',
      'COH',
      'Remarks',
    ];
    const rows = sheetRows.map((r) => [
      r.dateIso,
      Number(r.netCash.toFixed(2)),
      Number(r.cardSale.toFixed(2)),
      Number(r.eftSale.toFixed(2)),
      Number(r.totalSale.toFixed(2)),
      Number(r.tillCashOut.toFixed(2)),
      Number(r.expense.toFixed(2)),
      r.expenseDetails,
      Number(r.stockTransferIn.toFixed(2)),
      Number(r.purchases.toFixed(2)),
      Number(r.cashIn.toFixed(2)),
      Number(r.cashOut.toFixed(2)),
      Number(r.coh.toFixed(2)),
      r.remarks,
    ]);
    exportToExcel(`${activeStore.name}-daily-${monthKey}`, [
      { name: `Daily ${monthKey}`, headers, rows },
      {
        name: 'Summary',
        headers: ['Metric', 'Amount'],
        rows: [
          ['Store', activeStore.name],
          ['Month', monthKey],
          ['Opening Cash', Number(openingCash) || 0],
          ['Total Sale', Number(totals.totalSale.toFixed(2))],
          ['Total Purchases', Number(totals.purchases.toFixed(2))],
          ['Total Expense', Number(totals.expense.toFixed(2))],
          ['Closing COH', Number(totals.finalCoh.toFixed(2))],
          ['Rent', Number(rent) || 0],
          ['Other Expenses', Number(otherExpenses) || 0],
          ['Stock Value', Number(stockValue) || 0],
          ['Balance Receivable', Number(balanceReceivable) || 0],
          ['Balance Payable', Number(balancePayable) || 0],
        ],
      },
    ]);
  };

  const exportPdf = () => {
    if (!activeStore) return;
    exportToPdf({
      filenameBase: `${activeStore.name}-daily-${monthKey}`,
      title: `Daily Store Sheet — ${activeStore.name} (${monthKey})`,
      subtitle: 'Cash, Card, EFT sales, expenses, stock transfers, purchases & running cash on hand',
      orientation: 'landscape',
      summary: [
        { label: 'Total Sale', value: formatMoney(totals.totalSale, currencySymbol) },
        { label: 'Purchases', value: formatMoney(totals.purchases, currencySymbol) },
        { label: 'Expense', value: formatMoney(totals.expense, currencySymbol) },
        { label: 'Opening Cash', value: formatMoney(Number(openingCash) || 0, currencySymbol) },
        { label: 'Closing COH', value: formatMoney(totals.finalCoh, currencySymbol) },
      ],
      headers: [
        'Date',
        'Net Cash',
        'Card',
        'EFT',
        'Total Sale',
        'Till Out',
        'Expense',
        'Details',
        'Stock In',
        'Purchases',
        'Cash In',
        'Cash Out',
        'COH',
        'Remarks',
      ],
      rows: sheetRows.map((r) => [
        r.dateIso,
        formatMoney(r.netCash, currencySymbol),
        formatMoney(r.cardSale, currencySymbol),
        formatMoney(r.eftSale, currencySymbol),
        formatMoney(r.totalSale, currencySymbol),
        r.tillCashOut ? formatMoney(r.tillCashOut, currencySymbol) : '—',
        r.expense ? formatMoney(r.expense, currencySymbol) : '—',
        r.expenseDetails,
        r.stockTransferIn ? formatMoney(r.stockTransferIn, currencySymbol) : '—',
        r.purchases ? formatMoney(r.purchases, currencySymbol) : '—',
        r.cashIn ? formatMoney(r.cashIn, currencySymbol) : '—',
        r.cashOut ? formatMoney(r.cashOut, currencySymbol) : '—',
        formatMoney(r.coh, currencySymbol),
        r.remarks,
      ]),
    });
  };

  const previewTotalSale =
    (Number(netCash) || 0) + (Number(cardSale) || 0) + (Number(eftSale) || 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            Daily Store Sheet
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Daily sales (Cash / Card / EFT), expenses, stock transfers, purchases &amp; running cash on hand
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <DropdownSelect
            value={selectedStoreId}
            ariaLabel="Select store"
            onChange={(val) => setSelectedStoreId(val)}
            options={
              stores.length === 0
                ? [{ value: '', label: 'No stores yet', disabled: true }]
                : stores.map((s) => ({
                    value: s.id,
                    label: `${s.name} (${s.division})`,
                  }))
            }
            placeholder="No stores yet"
            className="px-3 py-2 text-xs text-slate-900 font-medium min-w-[170px]"
          />

          <input
            type="month"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-md bg-white"
          />

          <button
            type="button"
            onClick={exportExcel}
            disabled={sheetRows.length === 0}
            className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel
          </button>
          <button
            type="button"
            onClick={exportPdf}
            disabled={sheetRows.length === 0}
            className="px-3 py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={sheetRows.length === 0}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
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
          {canEdit && (
            <button
              type="button"
              disabled={!activeStore}
              onClick={openAddModal}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Day
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Total Sale</p>
          <p className="mt-1 font-mono text-xl font-semibold text-teal-800 tabular-nums">
            {formatMoney(totals.totalSale, currencySymbol)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Cash {formatMoney(totals.netCash, currencySymbol)} · Card {formatMoney(totals.cardSale, currencySymbol)} · EFT {formatMoney(totals.eftSale, currencySymbol)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Total Purchases</p>
          <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totals.stockTransferIn + totals.purchases, currencySymbol)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Transfers + direct invoices
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Till Cash Out</p>
          <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totals.tillCashOut, currencySymbol)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Daily Expenses</p>
          <p className="mt-1 font-mono text-xl font-semibold text-amber-700 tabular-nums">
            {formatMoney(totals.expense, currencySymbol)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Closing COH</p>
          <p
            className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
              totals.finalCoh < 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {formatMoney(totals.finalCoh, currencySymbol)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Opening {formatMoney(Number(openingCash) || 0, currencySymbol)}
          </p>
        </div>
      </div>

      {/* Main Daily Sheet Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-900 text-white text-left whitespace-nowrap">
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-2.5 text-right">Net Cash</th>
                <th className="py-2.5 px-2.5 text-right">Card Sale</th>
                <th className="py-2.5 px-2.5 text-right">EFT</th>
                <th className="py-2.5 px-2.5 text-right bg-teal-800">Total Sale</th>
                <th className="py-2.5 px-2.5 text-right">Till Out</th>
                <th className="py-2.5 px-2.5 text-right">Expense</th>
                <th className="py-2.5 px-2.5">EXP Details</th>
                <th className="py-2.5 px-2.5 text-right">Stock In</th>
                <th className="py-2.5 px-2.5 text-right">Purchases</th>
                <th className="py-2.5 px-2.5 text-right">Cash In</th>
                <th className="py-2.5 px-2.5 text-right">Cash Out</th>
                <th className="py-2.5 px-2.5 text-right bg-slate-800">COH</th>
                <th className="py-2.5 px-2.5">Remarks</th>
                {canEdit && <th className="py-2.5 px-3 text-right no-print">Edit</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sheetRows.length === 0 ? (
                <tr>
                  <td colSpan={15} className="py-12 text-center text-sm text-slate-500">
                    {activeStore
                      ? `No daily entries for ${activeStore.name} in ${monthKey}. Click Add Day to start.`
                      : 'Add a store under Stores & Shops first.'}
                  </td>
                </tr>
              ) : (
                sheetRows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 whitespace-nowrap">
                    <td className="py-2 px-3 font-mono text-slate-700">{r.dateIso}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">{r.netCash ? formatMoney(r.netCash, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">{r.cardSale ? formatMoney(r.cardSale, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">{r.eftSale ? formatMoney(r.eftSale, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold bg-teal-50/70 text-teal-900">
                      {formatMoney(r.totalSale, currencySymbol)}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">{r.tillCashOut ? formatMoney(r.tillCashOut, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums text-amber-800">{r.expense ? formatMoney(r.expense, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-slate-600 max-w-[160px] truncate">{r.expenseDetails || '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">{r.stockTransferIn ? formatMoney(r.stockTransferIn, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">{r.purchases ? formatMoney(r.purchases, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums text-teal-700">{r.cashIn ? formatMoney(r.cashIn, currencySymbol) : '—'}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums text-red-700">{r.cashOut ? formatMoney(r.cashOut, currencySymbol) : '—'}</td>
                    <td
                      className={`py-2 px-2.5 text-right font-mono tabular-nums font-semibold bg-slate-50 ${
                        r.coh < 0 ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {formatMoney(r.coh, currencySymbol)}
                    </td>
                    <td className="py-2 px-2.5 text-slate-500 max-w-[140px] truncate">{r.remarks || '—'}</td>
                    {canEdit && (
                      <td className="py-2 px-3 text-right no-print">
                        <button
                          type="button"
                          onClick={() => openEditModal(r)}
                          className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                          title="Edit day"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {isActualOwner && (
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(r)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer ml-1"
                            title="Delete day"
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
            {sheetRows.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-100 font-semibold text-slate-900 whitespace-nowrap">
                  <td className="py-2.5 px-3">Total</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.netCash, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.cardSale, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.eftSale, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums bg-teal-100 text-teal-900">{formatMoney(totals.totalSale, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.tillCashOut, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.expense, currencySymbol)}</td>
                  <td />
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.stockTransferIn, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.purchases, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.cashIn, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.cashOut, currencySymbol)}</td>
                  <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">{formatMoney(totals.finalCoh, currencySymbol)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* End-of-Month Summary Block (mirrors CCB 2026 PDF) */}
      {activeStore && (
        <div className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                End-of-Month Summary — {activeStore.name} ({monthKey})
              </h2>
              <p className="text-xs text-slate-500">
                Record Opening Cash, Rent, Stock Value, Receivable, and Payable balances for the month.
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                disabled={savingSummary}
                onClick={handleSaveSummary}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-60 no-print"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSummary ? 'Saving…' : 'Save Summary'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-3 rounded-md bg-teal-50/70 border border-teal-200">
              <p className="text-[11px] font-medium text-teal-800">TOTAL SALE (auto)</p>
              <p className="mt-1 font-mono text-base font-bold text-teal-900 tabular-nums">
                {formatMoney(totals.totalSale, currencySymbol)}
              </p>
            </div>
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
              <p className="text-[11px] font-medium text-slate-600">TOTAL PURCHASES (auto)</p>
              <p className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {formatMoney(totals.stockTransferIn + totals.purchases, currencySymbol)}
              </p>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Opening Cash ({currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!canEdit}
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Rent ({currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!canEdit}
                value={rent}
                onChange={(e) => setRent(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Other Expenses ({currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!canEdit}
                value={otherExpenses}
                onChange={(e) => setOtherExpenses(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Stock Value ({currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!canEdit}
                value={stockValue}
                onChange={(e) => setStockValue(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Balance Receivable ({currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!canEdit}
                value={balanceReceivable}
                onChange={(e) => setBalanceReceivable(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Balance Payable ({currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                disabled={!canEdit}
                value={balancePayable}
                onChange={(e) => setBalancePayable(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md disabled:bg-slate-50"
              />
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Day Modal */}
      {modalOpen && activeStore && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  {editingRowId ? 'Edit Daily Entry' : 'Add Daily Store Entry'} — {activeStore.name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Total Sale auto-calculates from Net Cash + Card Sale + EFT.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRow} className="p-6 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                <div className="p-2.5 rounded-md bg-teal-50 border border-teal-200 flex items-center justify-between">
                  <span className="text-xs font-medium text-teal-800">Auto Total Sale</span>
                  <span className="font-mono text-lg font-bold text-teal-900 tabular-nums">
                    {formatMoney(previewTotalSale, currencySymbol)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Net Cash ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={netCash}
                    onChange={(e) => setNetCash(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Card Sale ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={cardSale}
                    onChange={(e) => setCardSale(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    EFT ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={eftSale}
                    onChange={(e) => setEftSale(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Till Cash Out ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={tillCashOut}
                    onChange={(e) => setTillCashOut(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expense ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={expense}
                    onChange={(e) => setExpense(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  EXP Details (e.g. Salary, Petrol, Repairs)
                </label>
                <input
                  type="text"
                  value={expenseDetails}
                  onChange={(e) => setExpenseDetails(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Stock Transfer In
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={stockTransferIn}
                    onChange={(e) => setStockTransferIn(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Purchases
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={purchases}
                    onChange={(e) => setPurchases(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cash In
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={cashIn}
                    onChange={(e) => setCashIn(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cash Out
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={cashOut}
                    onChange={(e) => setCashOut(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Remarks
                </label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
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
                  disabled={savingRow}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {savingRow ? 'Saving…' : editingRowId ? 'Save Changes' : 'Save Day'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
