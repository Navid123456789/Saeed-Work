import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { PendingConfirmation, StoreDoc, UserRole } from '../types/ledger';
import { PosCustomerDoc, PosRepairDoc } from '../types/pos';
import { deletePosCustomer, savePosCustomer } from '../lib/posStore';
import { getCustomerRepairStats } from '../lib/repairCustomers';
import { DropdownSelect } from './DropdownSelect';

interface PosCustomersTabProps {
  store: StoreDoc;
  ownerId: string;
  role: UserRole;
  currencySymbol: string;
  canEdit: boolean;
  customers: PosCustomerDoc[];
  repairs: PosRepairDoc[];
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

export function PosCustomersTab({
  store,
  ownerId,
  role,
  currencySymbol,
  canEdit,
  customers,
  repairs,
  onRefresh,
  onNotice,
  onRequestConfirm,
}: PosCustomersTabProps) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PosCustomerDoc | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [customerType, setCustomerType] = useState<PosCustomerDoc['customerType']>(
    store.division === 'wholesale' ? 'wholesale' : 'retail'
  );
  const [balanceOwed, setBalanceOwed] = useState('0');
  const [creditLimit, setCreditLimit] = useState('0');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });
  }, [customers, search]);

  const totalOwed = useMemo(
    () => customers.reduce((s, c) => s + (c.balanceOwed > 0 ? c.balanceOwed : 0), 0),
    [customers]
  );

  const openNew = () => {
    setEditing(null);
    setName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCustomerType(store.division === 'wholesale' ? 'wholesale' : 'retail');
    setBalanceOwed('0');
    setCreditLimit('0');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (c: PosCustomerDoc) => {
    setEditing(c);
    setName(c.name);
    setPhone(c.phone);
    setEmail(c.email);
    setAddress(c.address);
    setCustomerType(c.customerType);
    setBalanceOwed(String(c.balanceOwed));
    setCreditLimit(String(c.creditLimit));
    setNotes(c.notes);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await savePosCustomer({
        id: editing?.id,
        ownerId,
        store,
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        customerType,
        balanceOwed: Number(balanceOwed) || 0,
        creditLimit: Math.max(0, Number(creditLimit) || 0),
        notes: notes.trim(),
      });
      setModalOpen(false);
      onRefresh();
      onNotice(editing ? `Updated "${name.trim()}".` : `Added "${name.trim()}" to ${store.name}.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
          <span className="text-slate-600">
            Branch customers for <span className="font-semibold text-slate-900">{store.name}</span>{' '}
            (isolated from other branches)
          </span>
          <span className="font-mono tabular-nums text-slate-700">
            Total: <strong>{customers.length}</strong>
          </span>
          <span className="font-mono tabular-nums text-amber-700">
            Receivable: <strong>{fmt(totalOwed, currencySymbol)}</strong>
          </span>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openNew}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Customer
          </button>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search customer name, phone, or email…"
          className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Phone</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3 text-right">Repairs / Paid</th>
                <th className="py-2.5 px-3 text-right">Credit Limit</th>
                <th className="py-2.5 px-3 text-right">Balance Owed</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    No customers recorded for {store.name} yet.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => {
                  const repStats = getCustomerRepairStats(repairs, customers, {
                    customerId: c.id,
                    name: c.name,
                    phone: c.phone,
                    email: c.email,
                  });
                  return (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-slate-900">{c.name}</p>
                      {(c.email || c.address) && (
                        <p className="text-[11px] text-slate-500">
                          {[c.email, c.address].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700">{c.phone || '—'}</td>
                    <td className="py-2.5 px-3 capitalize text-slate-600">{c.customerType}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {repStats.totalDevices > 0 ? (
                        <div>
                          <p className="font-semibold text-slate-900">
                            {repStats.totalDevices} device{repStats.totalDevices === 1 ? '' : 's'}
                          </p>
                          <p className="text-[11px] text-teal-700">
                            Paid {fmt(repStats.totalPaid, currencySymbol)}
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {fmt(c.creditLimit, currencySymbol)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                        c.balanceOwed > 0 ? 'text-amber-700' : 'text-slate-600'
                      }`}
                    >
                      {fmt(c.balanceOwed, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                          title="Edit customer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {role === 'owner' && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestConfirm({
                              title: 'Delete Customer',
                              description: `Delete customer "${c.name}" from ${store.name}?`,
                              details: [
                                { label: 'Customer', value: c.name },
                                { label: 'Branch', value: store.name },
                                { label: 'Balance Owed', value: fmt(c.balanceOwed, currencySymbol) },
                              ],
                              confirmLabel: 'Delete',
                              destructive: true,
                              requireConfirmText: c.balanceOwed > 0 ? 'DELETE' : undefined,
                              onConfirm: async () => {
                                await deletePosCustomer(c.id);
                                onRefresh();
                                onNotice(`Deleted customer "${c.name}".`);
                              },
                            })
                          }
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                          title="Delete customer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-slate-900">
                {editing ? 'Edit Customer' : `New Customer · ${store.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Customer Name *</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Phone</span>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Type</span>
                  <DropdownSelect
                    value={customerType}
                    onChange={(v) => setCustomerType(v as PosCustomerDoc['customerType'])}
                    ariaLabel="Customer type"
                    options={[
                      { value: 'retail', label: 'Retail' },
                      { value: 'wholesale', label: 'Wholesale' },
                      { value: 'dealer', label: 'Dealer / Reseller' },
                      { value: 'walkin', label: 'Walk-in' },
                    ]}
                    className="w-full px-2.5 py-2 text-xs text-slate-800"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Address</span>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Balance Owed</span>
                  <input
                    type="number"
                    step="0.01"
                    value={balanceOwed}
                    onChange={(e) => setBalanceOwed(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Credit Limit</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Notes</span>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded"
                />
              </label>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
              >
                {saving ? 'Saving…' : 'Save Customer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
