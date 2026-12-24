import { useMemo, useState } from 'react';
import {
  Edit3,
  FileSpreadsheet,
  FileText,
  Globe,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  NormalizedRecord,
  PendingConfirmation,
  PiRecEntryDoc,
  RmbAgentDoc,
  RmbLedgerEntryDoc,
  SupplierCurrency,
  SupplierDoc,
} from '../types/ledger';
import {
  createSupplier,
  deleteSupplier,
  resolveRmbSheetFormat,
  updateSupplier,
} from '../lib/firestoreStore';
import { syncSuppliersFromEnerpize } from '../lib/enerpizeSync';
import { formatMoney } from '../lib/analytics';
import { exportSupplierBackupExcel, exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface SuppliersViewProps {
  isActualOwner: boolean;
  canEdit?: boolean;
  suppliers: SupplierDoc[];
  records: NormalizedRecord[];
  allRecords?: NormalizedRecord[];
  rmbEntries: RmbLedgerEntryDoc[];
  rmbAgents?: RmbAgentDoc[];
  piRecEntries?: PiRecEntryDoc[];
  ownerId: string;
  currencySymbol: string;
  onOpenPiRec?: (supplierName: string) => void;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

const CURRENCY_LABELS: Record<SupplierCurrency, string> = {
  ZAR: 'ZAR (Rand)',
  RMB: 'RMB (¥ Yuan)',
  USD: 'USD ($)',
  OTHER: 'Other',
};

export function SuppliersView({
  isActualOwner,
  canEdit = true,
  suppliers,
  records,
  allRecords,
  rmbEntries,
  rmbAgents = [],
  piRecEntries = [],
  ownerId,
  currencySymbol,
  onOpenPiRec,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: SuppliersViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [currencyFilter, setCurrencyFilter] = useState<SupplierCurrency | 'all'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierDoc | null>(null);
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState('');
  const [currency, setCurrency] = useState<SupplierCurrency>('ZAR');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncingEnerpize, setSyncingEnerpize] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    kind: 'ok' | 'error' | 'info';
    message: string;
  } | null>(null);

  const supplierStats = useMemo(() => {
    const purchasesMap = new Map<string, { total: number; count: number; balance: number }>();
    for (const r of records) {
      if (r.category !== 'purchases') continue;
      const key = r.party.trim().toLowerCase();
      if (!key) continue;
      const prev = purchasesMap.get(key) || { total: 0, count: 0, balance: 0 };
      const st = (r.status || '').toLowerCase();
      let rowBalance = 0;
      if (r.moneyOwed > 0) {
        rowBalance = r.moneyOwed;
      } else if (st !== 'paid' && st !== 'settled') {
        rowBalance = r.amount - (r.moneyRepaid || 0);
      } else if ((r.moneyRepaid || 0) > r.amount) {
        rowBalance = r.amount - (r.moneyRepaid || 0);
      }
      purchasesMap.set(key, {
        total: prev.total + r.amount,
        count: prev.count + 1,
        balance: prev.balance + rowBalance,
      });
    }

    const agentFormatMap = new Map<string, string>();
    for (const a of rmbAgents) {
      if (a.name) {
        agentFormatMap.set(a.name.toUpperCase(), resolveRmbSheetFormat(a.name, a.sheetFormat));
      }
    }

    const rmbMap = new Map<string, { total: number; count: number }>();
    for (const e of rmbEntries) {
      const fmt = resolveRmbSheetFormat(
        e.agentName,
        agentFormatMap.get((e.agentName || '').toUpperCase())
      );
      const isRandModeSupplierOrder =
        fmt === 'rand_balance' &&
        e.entryType === 'deposit' &&
        e.foreignCurrency !== 'PKR' &&
        e.rmbIn > 0;
      const isRmbModeSupplierPayout = fmt === 'rmb_balance' && e.entryType === 'payout' && e.takenRmb > 0;
      if (!isRandModeSupplierOrder && !isRmbModeSupplierPayout) continue;
      const key = e.description.trim().toLowerCase();
      if (!key) continue;
      const prev = rmbMap.get(key) || { total: 0, count: 0 };
      const rmbVal = isRandModeSupplierOrder ? e.rmbIn : e.takenRmb;
      rmbMap.set(key, { total: prev.total + rmbVal, count: prev.count + 1 });
    }

    const piRecMap = new Map<string, { balance: number; count: number; currency: SupplierCurrency }>();
    for (const e of piRecEntries) {
      const key = (e.supplierName || '').trim().toLowerCase();
      if (!key) continue;
      const prev = piRecMap.get(key) || { balance: 0, count: 0, currency: e.currency };
      const delta = e.entryType === 'payment' ? -e.amount : e.amount;
      piRecMap.set(key, {
        balance: prev.balance + delta,
        count: prev.count + 1,
        currency: e.currency,
      });
    }

    return { purchasesMap, rmbMap, piRecMap };
  }, [records, rmbEntries, rmbAgents, piRecEntries]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (currencyFilter !== 'all' && s.currency !== currencyFilter) return false;
      if (q) {
        const hay = [s.name, s.contactName, s.phone, s.country, s.currency, s.notes]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [suppliers, search, currencyFilter]);

  const visibleTotals = useMemo(() => {
    return filteredSuppliers.reduce(
      (acc, sup) => {
        const key = sup.name.trim().toLowerCase();
        const purch = supplierStats.purchasesMap.get(key) || { total: 0, count: 0, balance: 0 };
        const rmb = supplierStats.rmbMap.get(key) || { total: 0, count: 0 };
        return {
          purchases: acc.purchases + purch.total,
          purchaseCount: acc.purchaseCount + purch.count,
          balance: acc.balance + purch.balance,
          rmb: acc.rmb + rmb.total,
          rmbCount: acc.rmbCount + rmb.count,
        };
      },
      { purchases: 0, purchaseCount: 0, balance: 0, rmb: 0, rmbCount: 0 }
    );
  }, [filteredSuppliers, supplierStats]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput);
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setSearch('');
  };

  const handleSyncEnerpize = async () => {
    if (syncingEnerpize) return;
    setSyncingEnerpize(true);
    setSyncFeedback(null);
    const result = await syncSuppliersFromEnerpize({
      suppliers,
      ownerId,
      onRefresh,
    });
    setSyncFeedback(result);
    if (result.kind === 'ok') onNotice(result.message);
    setSyncingEnerpize(false);
  };

  const openCreate = () => {
    setEditingSupplier(null);
    setName('');
    setContactName('');
    setPhone('');
    setCountry('');
    setCurrency('RMB');
    setNotes('');
    setActive(true);
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (sup: SupplierDoc) => {
    setEditingSupplier(sup);
    setName(sup.name);
    setContactName(sup.contactName);
    setPhone(sup.phone);
    setCountry(sup.country);
    setCurrency(sup.currency);
    setNotes(sup.notes);
    setActive(sup.active);
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      if (editingSupplier) {
        await updateSupplier(editingSupplier.id, {
          name: name.trim(),
          contactName: contactName.trim(),
          phone: phone.trim(),
          country: country.trim(),
          currency,
          notes: notes.trim(),
          active,
        });
        onNotice(`Updated supplier "${name.trim()}".`);
      } else {
        await createSupplier({
          ownerId,
          name: name.trim(),
          contactName: contactName.trim(),
          phone: phone.trim(),
          country: country.trim(),
          currency,
          notes: notes.trim(),
          active,
        });
        onNotice(`Added supplier "${name.trim()}".`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save supplier.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (sup: SupplierDoc) => {
    const sourceRecords = allRecords || records;
    const supNameLower = sup.name.trim().toLowerCase();
    const supRecords = sourceRecords.filter(
      (r) => (r.party || '').trim().toLowerCase() === supNameLower
    );
    const supRmbEntries = rmbEntries.filter(
      (e) => (e.description || '').trim().toLowerCase() === supNameLower
    );
    const supPiRecEntries = piRecEntries.filter(
      (e) =>
        (e.supplierName || '').trim().toLowerCase() === supNameLower ||
        (sup.id && e.supplierId === sup.id)
    );
    const totalTransactions = supRecords.length + supRmbEntries.length + supPiRecEntries.length;

    onRequestConfirm({
      title: `Delete supplier "${sup.name}"?`,
      description:
        totalTransactions > 0
          ? `This supplier has ${totalTransactions} recorded transaction${
              totalTransactions === 1 ? '' : 's'
            }. You must back them up to Excel before removing the supplier from your directory.`
          : 'Removes this supplier from your directory. Existing purchase invoices and RMB payouts keep their recorded supplier name.',
      details: [
        { label: 'Supplier', value: sup.name },
        { label: 'Currency', value: CURRENCY_LABELS[sup.currency] },
        ...(totalTransactions > 0
          ? [
              { label: 'Ledger Transactions', value: String(supRecords.length) },
              { label: 'Agent Statement Entries', value: String(supRmbEntries.length) },
              { label: 'Supp INV & Bal Entries', value: String(supPiRecEntries.length) },
            ]
          : []),
      ],
      confirmLabel: 'Delete Supplier',
      destructive: true,
      requireConfirmText: sup.name,
      ...(totalTransactions > 0
        ? {
            requireBackup: {
              label: `Back Up ${sup.name} Transactions (.xlsx)`,
              recordCount: totalTransactions,
              helperText: `Downloads all ledger transactions, agent statement entries, and Supp INV & Bal entries recorded for ${sup.name}.`,
              onDownloadBackup: () => {
                exportSupplierBackupExcel({
                  supplier: sup,
                  records: supRecords,
                  rmbEntries: supRmbEntries,
                  piRecEntries: supPiRecEntries,
                });
              },
            },
          }
        : {}),
      onConfirm: async () => {
        await deleteSupplier(sup.id);
        await onRefresh();
        onNotice(`Deleted supplier "${sup.name}".`);
      },
    });
  };

  const getRowData = (sup: SupplierDoc) => {
    const key = sup.name.trim().toLowerCase();
    const purch = supplierStats.purchasesMap.get(key) || { total: 0, count: 0, balance: 0 };
    const rmb = supplierStats.rmbMap.get(key) || { total: 0, count: 0 };
    const piRec = supplierStats.piRecMap.get(key) || { balance: 0, count: 0, currency: sup.currency };
    return { purch, rmb, piRec };
  };

  const fmtPiRecMoney = (bal: number, curr: SupplierCurrency) => {
    const sym = curr === 'RMB' ? '¥' : curr === 'USD' ? '$' : curr === 'ZAR' ? 'R' : '';
    return `${sym}${sym ? '' : `${curr} `}${Math.abs(bal).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  };

  const supplierBalanceColor = (bal: number) => {
    const clean = Math.abs(bal) < 0.005 ? 0 : bal;
    if (clean > 0) return 'text-red-700';
    if (clean < 0) return 'text-emerald-700';
    return 'text-slate-600';
  };

  const handleExportExcel = () => {
    const headers = [
      'Supplier Name',
      'Contact Person',
      'Phone / WeChat',
      'Country',
      'Currency',
      'Status',
      `Purchases Total (${currencySymbol})`,
      `Balance (${currencySymbol})`,
      'RMB Payouts (¥)',
      'Notes',
    ];
    const rows = filteredSuppliers.map((sup) => {
      const { purch, rmb } = getRowData(sup);
      return [
        sup.name,
        sup.contactName,
        sup.phone,
        sup.country,
        sup.currency,
        sup.active ? 'Active' : 'Inactive',
        Number(purch.total.toFixed(2)),
        Number((Math.abs(purch.balance) < 0.005 ? 0 : purch.balance).toFixed(2)),
        Number(rmb.total.toFixed(2)),
        sup.notes,
      ];
    });
    exportToExcel(`suppliers-${new Date().toISOString().slice(0, 10)}`, [
      { name: 'Suppliers', headers, rows },
    ]);
  };

  const handleExportPdf = () => {
    const headers = [
      'Supplier Name',
      'Contact',
      'Phone / WeChat',
      'Country',
      'Currency',
      'Purchases',
      'Balance',
      'RMB Paid',
      'Status',
    ];
    const rowBalances: number[] = [];
    const rows = filteredSuppliers.map((sup) => {
      const { purch, rmb } = getRowData(sup);
      const bal = Math.abs(purch.balance) < 0.005 ? 0 : purch.balance;
      rowBalances.push(bal);
      return [
        sup.name,
        sup.contactName || '—',
        sup.phone || '—',
        sup.country || '—',
        sup.currency,
        purch.total ? formatMoney(purch.total, currencySymbol) : '—',
        bal === 0 ? 'Settled' : formatMoney(Math.abs(bal), currencySymbol),
        rmb.total
          ? `¥${rmb.total.toLocaleString('en-US', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}`
          : '—',
        sup.active ? 'Active' : 'Inactive',
      ];
    });
    exportToPdf({
      filenameBase: `suppliers-${new Date().toISOString().slice(0, 10)}`,
      title: 'Suppliers Directory',
      subtitle: `${filteredSuppliers.length} suppliers listed`,
      headers,
      rows,
      cellTextColor: (rowIdx, colIdx) => {
        if (colIdx !== 6) return null;
        const bal = rowBalances[rowIdx] ?? 0;
        if (bal > 0) return [185, 28, 28];
        if (bal < 0) return [4, 120, 87];
        return null;
      },
      footerNote: "Red = We owe supplier (supplier's money) · Green = Supplier owes us (our money).",
    });
  };

  const rmbCount = suppliers.filter((s) => s.currency === 'RMB').length;
  const zarCount = suppliers.filter((s) => s.currency === 'ZAR').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            Suppliers Directory
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {suppliers.length} total suppliers · {zarCount} ZAR · {rmbCount} RMB
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredSuppliers.length === 0}
            className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel (.xlsx)
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={filteredSuppliers.length === 0}
            className="px-3 py-2 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            PDF
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={handleSyncEnerpize}
              disabled={syncingEnerpize}
              className="px-3 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncingEnerpize ? 'animate-spin' : ''}`}
              />
              {syncingEnerpize ? 'Syncing…' : 'Sync Enerpize'}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={openCreate}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Supplier
            </button>
          )}
        </div>
      </div>

      {syncFeedback && (
        <div
          className={`flex items-start justify-between gap-3 px-4 py-2.5 text-xs rounded-md border no-print ${
            syncFeedback.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : syncFeedback.kind === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
          role="status"
        >
          <span>{syncFeedback.message}</span>
          <button
            type="button"
            onClick={() => setSyncFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search & Filter Bar */}
      <form
        onSubmit={handleSearchSubmit}
        className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-2.5 no-print"
      >
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setSearch(e.target.value);
            }}
            placeholder="Search supplier name, contact, phone, country, notes…"
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
          />
        </div>
        <button
          type="submit"
          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Search className="w-3.5 h-3.5" />
          Search
        </button>
        {(searchInput || search) && (
          <button
            type="button"
            onClick={handleClearSearch}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer shrink-0"
          >
            Clear
          </button>
        )}
        <DropdownSelect
          value={currencyFilter}
          ariaLabel="Filter supplier currency"
          onChange={(val) => setCurrencyFilter(val as SupplierCurrency | 'all')}
          options={[
            { value: 'all', label: 'All Currencies' },
            { value: 'ZAR', label: 'ZAR (Rand)' },
            { value: 'RMB', label: 'RMB (¥ Yuan)' },
            { value: 'USD', label: 'USD ($)' },
            { value: 'OTHER', label: 'Other' },
          ]}
          className="px-3 py-1.5 text-xs text-slate-800 min-w-[140px]"
        />
      </form>

      <p className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-md">
        <span className="text-red-700 font-semibold">Red</span> = we owe supplier (supplier&apos;s money)
        {' · '}
        <span className="text-emerald-700 font-semibold">Green</span> = supplier owes us (our money)
      </p>

      {filteredSuppliers.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <Truck className="w-10 h-10 text-slate-400 mx-auto" />
          <h2 className="mt-4 font-display font-semibold text-base text-slate-900">
            {suppliers.length === 0 ? 'No suppliers added yet' : 'No matching suppliers'}
          </h2>
          <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
            {suppliers.length === 0
              ? 'Save your local and overseas suppliers here so you can quickly pick them when logging Purchase Invoices or Rand ↔ RMB payouts.'
              : 'Try clearing your search or currency filter.'}
          </p>
          {canEdit && suppliers.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
            >
              Add First Supplier
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-600 font-semibold whitespace-nowrap">
                  <th className="py-2.5 px-4">Supplier Name</th>
                  <th className="py-2.5 px-3">Contact</th>
                  <th className="py-2.5 px-3">Phone / WeChat</th>
                  <th className="py-2.5 px-3">Country</th>
                  <th className="py-2.5 px-3">Currency</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Purchases</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                  <th className="py-2.5 px-3 text-right">Supp INV &amp; Bal</th>
                  <th className="py-2.5 px-3 text-right">Enerpize</th>
                  <th className="py-2.5 px-3 text-right">RMB Payouts</th>
                  <th className="py-2.5 px-3">Notes</th>
                  {(canEdit || onOpenPiRec) && (
                    <th className="py-2.5 px-4 text-right no-print">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSuppliers.map((sup) => {
                  const { purch, rmb, piRec } = getRowData(sup);
                  return (
                    <tr key={sup.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <Truck className="w-4 h-4 text-teal-700 shrink-0" />
                          <span className="font-semibold text-slate-900">
                            {sup.name}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                        {sup.contactName || '—'}
                      </td>
                      <td className="py-3 px-3 text-slate-600 font-mono whitespace-nowrap">
                        {sup.phone ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-slate-400 shrink-0" />
                            {sup.phone}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                        {sup.country ? (
                          <span className="inline-flex items-center gap-1">
                            <Globe className="w-3 h-3 text-slate-400 shrink-0" />
                            {sup.country}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700 font-medium whitespace-nowrap">
                        {sup.currency}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded ${
                            sup.active
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {sup.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-medium text-slate-900">
                          {formatMoney(purch.total, currencySymbol)}
                        </div>
                        {purch.count > 0 && (
                          <div className="text-[10px] font-sans text-slate-400">
                            {purch.count} invoice{purch.count === 1 ? '' : 's'}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className={`font-semibold ${supplierBalanceColor(purch.balance)}`}>
                          {Math.abs(purch.balance) < 0.005
                            ? 'Settled'
                            : formatMoney(Math.abs(purch.balance), currencySymbol)}
                        </div>
                        {Math.abs(purch.balance) >= 0.005 && (
                          <div className={`text-[10px] font-sans ${supplierBalanceColor(purch.balance)}`}>
                            {purch.balance > 0 ? 'We owe supplier' : 'Owes us (our money)'}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {piRec.count === 0 ? (
                          <span className="text-[11px] font-sans text-slate-400">—</span>
                        ) : (
                          <>
                            <div className={`font-semibold ${supplierBalanceColor(piRec.balance)}`}>
                              {Math.abs(piRec.balance) < 0.005
                                ? 'Settled'
                                : fmtPiRecMoney(piRec.balance, piRec.currency)}
                            </div>
                            <div className="text-[10px] font-sans text-slate-400">
                              {piRec.count} entr{piRec.count === 1 ? 'y' : 'ies'}
                            </div>
                          </>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        {sup.enerpizeId ? (
                          <div className="leading-tight">
                            <div className="text-[11px] font-medium text-blue-800">
                              Linked
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {sup.enerpizeSyncedAt
                                ? `Synced ${sup.enerpizeSyncedAt}`
                                : 'Balance pending API'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] italic text-slate-400">
                            Pending API
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-medium text-blue-800">
                          ¥{rmb.total.toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </div>
                        {rmb.count > 0 && (
                          <div className="text-[10px] font-sans text-slate-400">
                            {rmb.count} payout{rmb.count === 1 ? '' : 's'}
                          </div>
                        )}
                      </td>
                      <td
                        className="py-3 px-3 text-slate-500 max-w-[200px] truncate"
                        title={sup.notes || undefined}
                      >
                        {sup.notes || '—'}
                      </td>
                      {(canEdit || onOpenPiRec) && (
                        <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                          {onOpenPiRec && (
                            <button
                              type="button"
                              onClick={() => onOpenPiRec(sup.name)}
                              className="px-2 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer mr-1.5"
                              title={`Open ${sup.name} Supp INV & Bal`}
                            >
                              Supp INV &amp; Bal →
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEdit(sup)}
                              className="p-1 text-slate-400 hover:text-teal-700 rounded cursor-pointer"
                              title="Edit supplier"
                              aria-label={`Edit ${sup.name}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canEdit && isActualOwner && (
                            <button
                              type="button"
                              onClick={() => handleDelete(sup)}
                              className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer ml-1"
                              title="Delete supplier"
                              aria-label={`Delete ${sup.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  <td colSpan={6} className="py-2.5 px-4 text-xs text-slate-600">
                    Total ({filteredSuppliers.length} supplier{filteredSuppliers.length === 1 ? '' : 's'})
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatMoney(visibleTotals.purchases, currencySymbol)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${supplierBalanceColor(
                      visibleTotals.balance
                    )}`}
                  >
                    {Math.abs(visibleTotals.balance) < 0.005
                      ? 'Settled'
                      : formatMoney(Math.abs(visibleTotals.balance), currencySymbol)}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                  <td className="py-2.5 px-3 text-right text-slate-400">—</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800 whitespace-nowrap">
                    ¥{visibleTotals.rmb.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </td>
                  <td colSpan={canEdit || onOpenPiRec ? 2 : 1} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Supplier Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display font-semibold text-base text-slate-900">
                {editingSupplier ? 'Edit Supplier' : 'Add Supplier'}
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
                  Supplier Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. AMY LCD, TEENA YASIDO, DHE CARGO"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Primary Currency
                  </label>
                  <DropdownSelect
                    value={currency}
                    ariaLabel="Supplier currency"
                    onChange={(val) => setCurrency(val as SupplierCurrency)}
                    options={[
                      { value: 'ZAR', label: 'ZAR (Rand)' },
                      { value: 'RMB', label: 'RMB (¥ Yuan)' },
                      { value: 'USD', label: 'USD ($)' },
                      { value: 'OTHER', label: 'Other' },
                    ]}
                    className="w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Country (optional)
                  </label>
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="e.g. China, South Africa"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contact Person (optional)
                  </label>
                  <input
                    type="text"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Name"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Phone / WeChat (optional)
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+86 / +27 / ID"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Bank details, cargo terms, products…"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                <span>Active supplier (shown in dropdowns)</span>
              </label>

              {error && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                  {error}
                </p>
              )}

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving…' : editingSupplier ? 'Save Changes' : 'Add Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
