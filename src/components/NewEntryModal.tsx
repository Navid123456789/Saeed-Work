import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  EntryCategory,
  RecordCategory,
  StoreDoc,
  SupplierDoc,
} from '../types/ledger';
import { createLedgerEntry } from '../lib/firestoreStore';
import { DropdownSelect } from './DropdownSelect';

interface NewEntryModalProps {
  open: boolean;
  defaultCategory: RecordCategory;
  allowedCategories?: EntryCategory[];
  stores: StoreDoc[];
  suppliers?: SupplierDoc[];
  ownerId: string;
  activeYear: number;
  currencySymbol: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}

const CATEGORY_LABELS: Record<EntryCategory, string> = {
  sales: 'Sale',
  purchases: 'Purchase',
  transactions: 'Daily Transaction',
  payments: 'Payment',
  employees: 'Employee Advance / Repayment',
};

const ALL_ENTRY_CATEGORIES: EntryCategory[] = [
  'sales',
  'purchases',
  'transactions',
  'payments',
  'employees',
];

export function NewEntryModal({
  open,
  defaultCategory,
  allowedCategories = ALL_ENTRY_CATEGORIES,
  stores,
  suppliers = [],
  ownerId,
  activeYear,
  currencySymbol,
  onClose,
  onSaved,
}: NewEntryModalProps) {
  const effectiveCategories =
    allowedCategories.length > 0 ? allowedCategories : [];
  const resolveInitialCategory = (): EntryCategory => {
    const requested = defaultCategory === 'general' ? 'sales' : defaultCategory;
    if (effectiveCategories.includes(requested)) return requested;
    return effectiveCategories[0] || 'sales';
  };
  const [category, setCategory] = useState<EntryCategory>(resolveInitialCategory());
  const [storeId, setStoreId] = useState<string>(stores[0]?.id || '');

  const defaultDate = () => {
    const now = new Date();
    if (now.getFullYear() === activeYear) {
      return now.toISOString().slice(0, 10);
    }
    return `${activeYear}-01-01`;
  };

  const [dateIso, setDateIso] = useState(defaultDate());
  const [amount, setAmount] = useState('');
  const [party, setParty] = useState('');
  const [item, setItem] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [employeeName, setEmployeeName] = useState('');
  const [moneyTaken, setMoneyTaken] = useState('');
  const [moneyRepaid, setMoneyRepaid] = useState('');
  const [moneyOwed, setMoneyOwed] = useState('');
  const [status, setStatus] = useState('Paid');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCategory(resolveInitialCategory());
      setStoreId((prev) =>
        stores.some((s) => s.id === prev) ? prev : stores[0]?.id || ''
      );
      setDateIso(defaultDate());
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultCategory, stores, activeYear, allowedCategories.join(',')]);

  if (!open || effectiveCategories.length === 0) return null;

  const selectedStore = stores.find((s) => s.id === storeId) || stores[0] || null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStore) {
      setError('Create or import a store first before logging entries.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const takenNum = Number(moneyTaken) || 0;
      const repaidNum = Number(moneyRepaid) || 0;
      const owedNum =
        moneyOwed !== ''
          ? Number(moneyOwed)
          : category === 'employees'
          ? Math.max(0, takenNum - repaidNum)
          : 0;
      const computedAmount =
        category === 'employees'
          ? takenNum || owedNum
          : Number(amount) || 0;
      const isInvoiceCategory = category === 'sales' || category === 'purchases';

      await createLedgerEntry({
        ownerId: selectedStore.ownerId || ownerId,
        storeId: selectedStore.id,
        storeName: selectedStore.name,
        category,
        division: selectedStore.division,
        dateIso,
        amount: computedAmount,
        quantity: 0,
        unitPrice: 0,
        party,
        item: isInvoiceCategory ? '' : item,
        paymentMethod,
        employeeName,
        moneyTaken: takenNum,
        moneyRepaid: repaidNum,
        moneyOwed: owedNum,
        status,
        reference,
        notes,
        source: 'app',
      });

      setAmount('');
      setParty('');
      setItem('');
      setEmployeeName('');
      setMoneyTaken('');
      setMoneyRepaid('');
      setMoneyOwed('');
      setReference('');
      setNotes('');
      onClose();
      await onSaved(`Saved ${CATEGORY_LABELS[category]} to ${selectedStore.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900">
              Record New Entry
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Saved straight to your built-in LedgerGrid database — no spreadsheets required.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 p-1 rounded cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Entry Type
            </label>
            <div className="flex flex-wrap gap-1.5">
              {effectiveCategories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                    category === cat
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Store / Shop
            </label>
            {stores.length === 0 ? (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                No stores exist yet. Add one in Stores &amp; Shops or import your Google Sheets first.
              </p>
            ) : (
              <DropdownSelect
                value={selectedStore?.id || ''}
                ariaLabel="Store or shop"
                onChange={(val) => setStoreId(val)}
                options={stores.map((s) => ({
                  value: s.id,
                  label: `${s.name} (${s.division})`,
                }))}
                required
                className="w-full px-3 py-2 text-sm text-slate-900"
              />
            )}
          </div>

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

            {category === 'employees' ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Employee Name
                </label>
                <input
                  type="text"
                  value={employeeName}
                  onChange={(e) => setEmployeeName(e.target.value)}
                  required
                  placeholder="e.g. Rahim Khan"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {category === 'sales' || category === 'purchases'
                    ? `Invoice Total (${currencySymbol})`
                    : `Total Amount (${currencySymbol})`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  required
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                />
              </div>
            )}
          </div>

          {category === 'employees' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Money Taken ({currencySymbol})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={moneyTaken}
                  onChange={(e) => setMoneyTaken(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Repaid ({currencySymbol})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={moneyRepaid}
                  onChange={(e) => setMoneyRepaid(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Owed Balance ({currencySymbol})
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={moneyOwed}
                  onChange={(e) => setMoneyOwed(e.target.value)}
                  placeholder={String(
                    Math.max(0, (Number(moneyTaken) || 0) - (Number(moneyRepaid) || 0))
                  )}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                />
              </div>
            </div>
          ) : category === 'sales' || category === 'purchases' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {category === 'purchases' ? 'Supplier / Vendor' : 'Customer / Buyer'}
                </label>
                {category === 'purchases' &&
                  suppliers.filter((s) => s.active !== false).length > 0 && (
                    <DropdownSelect
                      value={
                        suppliers
                          .filter((s) => s.active !== false)
                          .find(
                            (s) =>
                              s.name.toLowerCase() === party.trim().toLowerCase()
                          )?.name || ''
                      }
                      ariaLabel="Pick saved supplier"
                      placeholder="Pick saved supplier (optional)"
                      onChange={(val) => {
                        if (val) setParty(val);
                      }}
                      options={[
                        { value: '', label: '— Choose saved supplier or type below —' },
                        ...suppliers
                          .filter((s) => s.active !== false)
                          .map((s) => ({
                            value: s.name,
                            label: `${s.name} (${s.currency})`,
                          })),
                      ]}
                      className="w-full px-3 py-1.5 text-xs text-slate-800"
                    />
                  )}
                <input
                  type="text"
                  value={party}
                  onChange={(e) => setParty(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Method
                </label>
                <DropdownSelect
                  value={paymentMethod}
                  ariaLabel="Payment method"
                  onChange={(val) => setPaymentMethod(val)}
                  options={[
                    { value: 'Cash', label: 'Cash' },
                    { value: 'Card', label: 'Card' },
                    { value: 'EFT', label: 'EFT' },
                    { value: 'Bank Transfer', label: 'Bank Transfer' },
                    { value: 'Credit', label: 'Credit' },
                    { value: 'Cheque', label: 'Cheque' },
                  ]}
                  className="w-full px-3 py-2 text-sm"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Party / Counterparty
                </label>
                <input
                  type="text"
                  value={party}
                  onChange={(e) => setParty(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Details
                </label>
                <input
                  type="text"
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                  placeholder="e.g. Salary, Rent, Fuel"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Method
                </label>
                <DropdownSelect
                  value={paymentMethod}
                  ariaLabel="Payment method"
                  onChange={(val) => setPaymentMethod(val)}
                  options={[
                    { value: 'Cash', label: 'Cash' },
                    { value: 'Card', label: 'Card' },
                    { value: 'EFT', label: 'EFT' },
                    { value: 'Bank Transfer', label: 'Bank Transfer' },
                    { value: 'Credit', label: 'Credit' },
                    { value: 'Cheque', label: 'Cheque' },
                  ]}
                  className="w-full px-3 py-2 text-sm"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Invoice / Reference No.
              </label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Optional"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status
              </label>
              <DropdownSelect
                value={status}
                ariaLabel="Status"
                onChange={(val) => setStatus(val)}
                options={[
                  { value: 'Paid', label: 'Paid' },
                  { value: 'Pending', label: 'Pending' },
                  { value: 'Partial', label: 'Partial' },
                  { value: 'Overdue', label: 'Overdue' },
                  { value: 'Settled', label: 'Settled' },
                ]}
                className="w-full px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Notes
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional remarks"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
              {error}
            </p>
          )}

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedStore || saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save Entry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
