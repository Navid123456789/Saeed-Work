import React, { useMemo, useState } from 'react';
import { Ban, Download, Eye, EyeOff, Printer, Receipt, Search, Trash2, X } from 'lucide-react';
import { PendingConfirmation, StoreDoc, UserRole } from '../types/ledger';
import { PosPaymentMethod, PosSaleDoc } from '../types/pos';
import { deletePosSale, voidPosSale } from '../lib/posStore';
import { exportPosReceiptPdf, exportPosSalesExcel } from '../lib/posExport';
import { DropdownSelect } from './DropdownSelect';

interface PosSalesTabProps {
  store: StoreDoc;
  businessName: string;
  role: UserRole;
  currencySymbol: string;
  sales: PosSaleDoc[];
  showCosts?: boolean;
  onToggleShowCosts?: () => void;
  onRefresh: () => void;
  onNotice: (msg: string) => void;
  onRequestConfirm: (c: PendingConfirmation | null) => void;
}

function fmt(val: number, symbol: string): string {
  return `${symbol}${Number(val || 0).toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PosSalesTab({
  store,
  businessName,
  role,
  currencySymbol,
  sales,
  showCosts: controlledShowCosts,
  onToggleShowCosts,
  onRefresh,
  onNotice,
  onRequestConfirm,
}: PosSalesTabProps) {
  const [localShowCosts, setLocalShowCosts] = useState(false);
  const showCosts = controlledShowCosts !== undefined ? controlledShowCosts : localShowCosts;
  const toggleShowCosts =
    onToggleShowCosts || (() => setLocalShowCosts((v) => !v));
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<PosPaymentMethod | 'all'>('all');
  const [selectedSale, setSelectedSale] = useState<PosSaleDoc | null>(null);

  const canVoid =
    role === 'owner' ||
    (role === 'wholesale_manager' && store.division === 'wholesale') ||
    (role === 'retail_manager' && store.division === 'retail');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (methodFilter !== 'all' && s.paymentMethod !== methodFilter) return false;
      if (!q) return true;
      return (
        s.receiptNo.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.customerPhone.toLowerCase().includes(q) ||
        s.items.some((it) => it.name.toLowerCase().includes(q))
      );
    });
  }, [sales, search, methodFilter]);

  const stats = useMemo(() => {
    const active = filtered.filter((s) => s.status !== 'voided');
    const revenue = active.reduce((sum, s) => sum + s.totalAmount, 0);
    const cost = active.reduce((sum, s) => sum + s.totalCost, 0);
    const profit = active.reduce((sum, s) => sum + s.grossProfit, 0);
    return { count: active.length, revenue, cost, profit };
  }, [filtered]);

  return (
    <div className="space-y-4">
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Receipts</p>
          <p className="font-display font-bold font-mono tabular-nums text-xl text-slate-900 mt-0.5">
            {stats.count}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Total Sales</p>
          <p className="font-display font-bold font-mono tabular-nums text-xl text-slate-900 mt-0.5">
            {fmt(stats.revenue, currencySymbol)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">
              Total Cost {showCosts && store.division === 'retail' ? '(= Wholesale)' : ''}
            </p>
            <button
              type="button"
              onClick={toggleShowCosts}
              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              title={showCosts ? 'Hide cost & profit' : 'Show cost & profit'}
              aria-label={showCosts ? 'Hide cost & profit' : 'Show cost & profit'}
            >
              {showCosts ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <p className="font-display font-bold font-mono tabular-nums text-xl text-slate-700 mt-0.5">
            {showCosts ? fmt(stats.cost, currencySymbol) : '••••••'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Gross Profit</p>
            <button
              type="button"
              onClick={toggleShowCosts}
              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              title={showCosts ? 'Hide profit' : 'Show profit'}
              aria-label={showCosts ? 'Hide profit' : 'Show profit'}
            >
              {showCosts ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <p
            className={`font-display font-bold font-mono tabular-nums text-xl mt-0.5 ${
              showCosts
                ? stats.profit >= 0
                  ? 'text-teal-700'
                  : 'text-red-600'
                : 'text-slate-700'
            }`}
          >
            {showCosts ? fmt(stats.profit, currencySymbol) : '••••••'}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt no, customer, or item…"
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
          />
        </div>
        <DropdownSelect
          value={methodFilter}
          onChange={(v) => setMethodFilter(v as PosPaymentMethod | 'all')}
          ariaLabel="Filter payment method"
          options={[
            { value: 'all', label: 'All Payments' },
            { value: 'Cash', label: 'Cash' },
            { value: 'Card', label: 'Card' },
            { value: 'EFT', label: 'EFT' },
            { value: 'Split', label: 'Split' },
            { value: 'Account', label: 'Account' },
          ]}
          className="px-3 py-2 text-xs text-slate-800 min-w-[140px]"
        />
        <button
          type="button"
          onClick={() => exportPosSalesExcel(store.name, filtered)}
          className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Excel
        </button>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">Receipt / Date</th>
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Items</th>
                <th className="py-2.5 px-3">Payment</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={toggleShowCosts}
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                    title={showCosts ? 'Hide profit' : 'Show profit'}
                  >
                    <span>Profit</span>
                    {showCosts ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                  </button>
                </th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500">
                    No POS sales recorded for {store.name} yet.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => (
                  <tr
                    key={s.id}
                    className={`hover:bg-slate-50/70 ${s.status === 'voided' ? 'opacity-60' : ''}`}
                  >
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <p className="font-mono font-semibold text-slate-900">{s.receiptNo}</p>
                      <p className="text-[11px] font-mono text-slate-500">{s.dateIso}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-medium text-slate-800">{s.customerName}</p>
                      {s.customerPhone && (
                        <p className="text-[11px] font-mono text-slate-500">{s.customerPhone}</p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 max-w-[240px] truncate">
                      {s.items.map((it) => `${it.name} ×${it.qty}`).join(', ')}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">{s.paymentMethod}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {fmt(s.totalAmount, currencySymbol)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                        showCosts
                          ? s.grossProfit >= 0
                            ? 'text-teal-700'
                            : 'text-red-600'
                          : 'text-slate-400'
                      }`}
                    >
                      {showCosts ? fmt(s.grossProfit, currencySymbol) : '•••••'}
                    </td>
                    <td className="py-2.5 px-3 capitalize">
                      <span
                        className={
                          s.status === 'voided'
                            ? 'text-red-600 font-medium'
                            : 'text-teal-700 font-medium'
                        }
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedSale(s)}
                        className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                        title="View receipt"
                      >
                        <Receipt className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => exportPosReceiptPdf(s, businessName, currencySymbol)}
                        className="p-1.5 text-slate-500 hover:text-teal-700 cursor-pointer"
                        title="Download PDF receipt"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      {canVoid && s.status !== 'voided' && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestConfirm({
                              title: 'Void POS Receipt',
                              description: `Mark receipt ${s.receiptNo} (${fmt(s.totalAmount, currencySymbol)}) as voided?`,
                              details: [
                                { label: 'Receipt', value: s.receiptNo },
                                { label: 'Customer', value: s.customerName },
                                { label: 'Total', value: fmt(s.totalAmount, currencySymbol) },
                              ],
                              confirmLabel: 'Void Receipt',
                              destructive: true,
                              onConfirm: async () => {
                                await voidPosSale(s.id, `Voided by ${role}`);
                                onRefresh();
                                onNotice(`Receipt ${s.receiptNo} voided.`);
                              },
                            })
                          }
                          className="p-1.5 text-slate-400 hover:text-amber-700 cursor-pointer"
                          title="Void receipt"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {role === 'owner' && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestConfirm({
                              title: 'Delete POS Receipt',
                              description: `Permanently delete receipt ${s.receiptNo}?`,
                              details: [
                                { label: 'Receipt', value: s.receiptNo },
                                { label: 'Total', value: fmt(s.totalAmount, currencySymbol) },
                              ],
                              confirmLabel: 'Delete',
                              destructive: true,
                              requireConfirmText: 'DELETE',
                              onConfirm: async () => {
                                await deletePosSale(s.id);
                                onRefresh();
                                onNotice(`Deleted receipt ${s.receiptNo}.`);
                              },
                            })
                          }
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Delete receipt"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Receipt Preview Modal */}
      {selectedSale && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between no-print">
              <h3 className="font-display font-semibold text-sm text-slate-900">
                Receipt {selectedSale.receiptNo}
              </h3>
              <button
                type="button"
                onClick={() => setSelectedSale(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-3 text-xs">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <p className="font-display font-bold text-base text-slate-900">
                  {businessName || 'LedgerGrid POS'}
                </p>
                <p className="text-slate-500">
                  {selectedSale.storeName} · {selectedSale.dateIso}
                </p>
                <p className="text-slate-600 mt-0.5">Customer: {selectedSale.customerName}</p>
              </div>
              <div className="space-y-1.5">
                {selectedSale.items.map((it, idx) => (
                  <div key={`${it.productId}-${idx}`} className="flex justify-between gap-2">
                    <span>
                      {it.name} <span className="font-mono text-slate-400">×{it.qty}</span>
                    </span>
                    <span className="font-mono tabular-nums">
                      {fmt(it.lineTotal, currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="border-t border-dashed border-slate-300 pt-2.5 space-y-1">
                <div className="flex justify-between font-bold text-sm text-slate-900">
                  <span>TOTAL</span>
                  <span className="font-mono tabular-nums">
                    {fmt(selectedSale.totalAmount, currencySymbol)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Paid ({selectedSale.paymentMethod})</span>
                  <span className="font-mono tabular-nums">
                    {fmt(selectedSale.amountPaid, currencySymbol)}
                  </span>
                </div>
                {selectedSale.balanceDue > 0 && (
                  <div className="flex justify-between text-amber-700 font-medium">
                    <span>Balance Due</span>
                    <span className="font-mono tabular-nums">
                      {fmt(selectedSale.balanceDue, currencySymbol)}
                    </span>
                  </div>
                )}
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => exportPosReceiptPdf(selectedSale, businessName, currencySymbol)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
