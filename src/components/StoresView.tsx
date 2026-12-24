import { useMemo, useState } from 'react';
import { Building2, Edit3, Plus, Search, Store, Trash2, X } from 'lucide-react';
import {
  DailySheetRowDoc,
  NormalizedRecord,
  PendingConfirmation,
  RmbLedgerEntryDoc,
  StoreDivision,
  StoreDoc,
  UserRole,
  WarehouseEntryDoc,
} from '../types/ledger';
import { computeStoreSummaries, formatMoney } from '../lib/analytics';
import { createStore, deleteStore, updateStore } from '../lib/firestoreStore';
import { exportStoreBackupExcel } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface StoresViewProps {
  role: UserRole;
  stores: StoreDoc[];
  records: NormalizedRecord[];
  allRecords?: NormalizedRecord[];
  dailyRows?: DailySheetRowDoc[];
  rmbEntries?: RmbLedgerEntryDoc[];
  warehouseEntries?: WarehouseEntryDoc[];
  currencySymbol: string;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

export function StoresView({
  role,
  stores,
  records,
  allRecords,
  dailyRows = [],
  rmbEntries = [],
  warehouseEntries = [],
  currencySymbol,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: StoresViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [divisionFilter, setDivisionFilter] = useState<StoreDivision | 'all'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingStore, setEditingStore] = useState<StoreDoc | null>(null);
  const [name, setName] = useState('');
  const [division, setDivision] = useState<StoreDivision>('wholesale');
  const [location, setLocation] = useState('');
  const [managerName, setManagerName] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const statsMap = useMemo(() => {
    const summaries = computeStoreSummaries(records);
    const map = new Map<string, (typeof summaries)[number]>();
    for (const s of summaries) {
      map.set(`${s.division}::${s.storeName.toLowerCase()}`, s);
    }
    return map;
  }, [records]);

  const filteredStores = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stores.filter((s) => {
      if (divisionFilter !== 'all' && s.division !== divisionFilter) return false;
      if (q) {
        const hay = [s.name, s.division, s.location, s.managerName, s.active ? 'active' : 'inactive']
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [stores, search, divisionFilter]);

  const visibleTotals = useMemo(() => {
    return filteredStores.reduce(
      (acc, store) => {
        const stat = statsMap.get(`${store.division}::${store.name.toLowerCase()}`);
        return {
          sales: acc.sales + (stat?.sales || 0),
          purchases: acc.purchases + (stat?.purchases || 0),
          profit: acc.profit + (stat?.grossProfit || 0),
        };
      },
      { sales: 0, purchases: 0, profit: 0 }
    );
  }, [filteredStores, statsMap]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput);
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setSearch('');
  };

  const openCreate = (defaultDiv: StoreDivision = 'wholesale') => {
    setEditingStore(null);
    setName('');
    setDivision(defaultDiv);
    setLocation('');
    setManagerName('');
    setActive(true);
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (store: StoreDoc) => {
    setEditingStore(store);
    setName(store.name);
    setDivision(store.division);
    setLocation(store.location);
    setManagerName(store.managerName);
    setActive(store.active);
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      if (editingStore) {
        await updateStore(editingStore.id, {
          name: name.trim(),
          division,
          location: location.trim(),
          managerName: managerName.trim(),
          active,
        });
        onNotice(`Updated "${name.trim()}".`);
      } else {
        await createStore({
          name: name.trim(),
          division,
          location: location.trim(),
          managerName: managerName.trim(),
          active,
        });
        onNotice(`Added ${division} store "${name.trim()}".`);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save store.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (store: StoreDoc) => {
    const sourceRecords = allRecords || records;
    const storeNameLower = store.name.trim().toLowerCase();
    const storeRecords = sourceRecords.filter(
      (r) =>
        r.storeId === store.id ||
        (r.storeName || '').trim().toLowerCase() === storeNameLower
    );
    const storeDailyRows = dailyRows.filter(
      (d) =>
        d.storeId === store.id ||
        (d.storeName || '').trim().toLowerCase() === storeNameLower
    );
    const storeRmbEntries = rmbEntries.filter(
      (e) =>
        e.sourceStoreId === store.id ||
        (e.sourceStoreName || '').trim().toLowerCase() === storeNameLower
    );
    const storeWarehouseEntries = warehouseEntries.filter(
      (w) =>
        w.branchId === store.id ||
        (w.branchName || '').trim().toLowerCase() === storeNameLower
    );
    const totalTransactions =
      storeRecords.length +
      storeDailyRows.length +
      storeRmbEntries.length +
      storeWarehouseEntries.length;

    onRequestConfirm({
      title: `Delete "${store.name}"?`,
      description:
        totalTransactions > 0
          ? `This store has ${totalTransactions} recorded transaction${
              totalTransactions === 1 ? '' : 's'
            }. You must back them up to Excel before removing the store from the directory.`
          : 'Removes this store from the directory. Existing ledger records keep their historical store name.',
      details: [
        { label: 'Store', value: store.name },
        { label: 'Division', value: store.division },
        ...(totalTransactions > 0
          ? [
              { label: 'Daily Cashbook Rows', value: String(storeDailyRows.length) },
              { label: 'Ledger Entries', value: String(storeRecords.length) },
              ...(storeRmbEntries.length > 0
                ? [{ label: 'Linked Agent Payments', value: String(storeRmbEntries.length) }]
                : []),
              ...(storeWarehouseEntries.length > 0
                ? [{ label: 'WH Balance Sheets Entries', value: String(storeWarehouseEntries.length) }]
                : []),
            ]
          : []),
      ],
      confirmLabel: 'Delete Store',
      destructive: true,
      requireConfirmText: store.name,
      ...(totalTransactions > 0
        ? {
            requireBackup: {
              label: `Back Up ${store.name} Transactions (.xlsx)`,
              recordCount: totalTransactions,
              helperText: `Downloads all daily cashbook rows, ledger entries${
                storeRmbEntries.length > 0 ? ', linked agent payments' : ''
              }${
                storeWarehouseEntries.length > 0 ? ', and WH Balance Sheets entries' : ''
              } for ${store.name} across all years.`,
              onDownloadBackup: () => {
                exportStoreBackupExcel({
                  store,
                  records: storeRecords,
                  dailyRows: storeDailyRows,
                  rmbEntries: storeRmbEntries,
                  warehouseEntries: storeWarehouseEntries,
                });
              },
            },
          }
        : {}),
      onConfirm: async () => {
        await deleteStore(store.id);
        await onRefresh();
        onNotice(`Deleted store "${store.name}".`);
      },
    });
  };

  const wholesaleCount = stores.filter((s) => s.division === 'wholesale').length;
  const retailCount = stores.filter((s) => s.division === 'retail').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            Stores &amp; Shops Directory
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {wholesaleCount} wholesale stores · {retailCount} retail shops
          </p>
        </div>
        {role === 'owner' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openCreate('wholesale')}
              className="px-3.5 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Wholesale Store
            </button>
            <button
              type="button"
              onClick={() => openCreate('retail')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Retail Shop
            </button>
          </div>
        )}
      </div>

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
            placeholder="Search store name, division, location, manager…"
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
          value={divisionFilter}
          ariaLabel="Filter store division"
          onChange={(val) => setDivisionFilter(val as StoreDivision | 'all')}
          options={[
            { value: 'all', label: 'All Divisions' },
            { value: 'wholesale', label: 'Wholesale' },
            { value: 'retail', label: 'Retail' },
          ]}
          className="px-3 py-1.5 text-xs text-slate-800 min-w-[130px]"
        />
      </form>

      {filteredStores.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
          <Store className="w-10 h-10 text-slate-400 mx-auto" />
          <h2 className="mt-4 font-display font-semibold text-base text-slate-900">
            {stores.length === 0 ? 'No stores created yet' : 'No matching stores'}
          </h2>
          <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
            {stores.length === 0
              ? 'Add your wholesale stores and retail shops manually, or import your existing Google Sheets to create them automatically.'
              : 'Try clearing your search or division filter.'}
          </p>
          {role === 'owner' && stores.length === 0 && (
            <button
              type="button"
              onClick={() => openCreate('wholesale')}
              className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
            >
              Create First Store
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-600 font-semibold whitespace-nowrap">
                  <th className="py-2.5 px-4">Store / Shop</th>
                  <th className="py-2.5 px-3">Division</th>
                  <th className="py-2.5 px-3">Location</th>
                  <th className="py-2.5 px-3">Manager</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Sales</th>
                  <th className="py-2.5 px-3 text-right">Purchases</th>
                  <th className="py-2.5 px-3 text-right">Profit</th>
                  {role === 'owner' && (
                    <th className="py-2.5 px-4 text-right no-print">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStores.map((store) => {
                  const stat = statsMap.get(
                    `${store.division}::${store.name.toLowerCase()}`
                  );
                  const profit = stat?.grossProfit || 0;
                  return (
                    <tr key={store.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          {store.division === 'wholesale' ? (
                            <Building2 className="w-4 h-4 text-blue-700 shrink-0" />
                          ) : (
                            <Store className="w-4 h-4 text-teal-700 shrink-0" />
                          )}
                          <span className="font-semibold text-slate-900">
                            {store.name}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap capitalize text-slate-700">
                        {store.division}
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                        {store.location || '—'}
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                        {store.managerName || '—'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded ${
                            store.active
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {store.active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatMoney(stat?.sales || 0, currencySymbol)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                        {formatMoney(stat?.purchases || 0, currencySymbol)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                          profit >= 0 ? 'text-teal-800' : 'text-red-700'
                        }`}
                      >
                        {formatMoney(profit, currencySymbol)}
                      </td>
                      {role === 'owner' && (
                        <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                          <button
                            type="button"
                            onClick={() => openEdit(store)}
                            className="p-1 text-slate-400 hover:text-teal-700 rounded cursor-pointer"
                            title="Edit store"
                            aria-label={`Edit ${store.name}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(store)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer ml-1"
                            title="Delete store"
                            aria-label={`Delete ${store.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                  <td colSpan={5} className="py-2.5 px-4 text-xs text-slate-600">
                    Total ({filteredStores.length} store{filteredStores.length === 1 ? '' : 's'})
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatMoney(visibleTotals.sales, currencySymbol)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {formatMoney(visibleTotals.purchases, currencySymbol)}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                      visibleTotals.profit >= 0 ? 'text-teal-800' : 'text-red-700'
                    }`}
                  >
                    {formatMoney(visibleTotals.profit, currencySymbol)}
                  </td>
                  {role === 'owner' && <td className="no-print" />}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Store Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display font-semibold text-base text-slate-900">
                {editingStore ? 'Edit Store' : 'Add Store / Shop'}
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
                  Store / Shop Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Main Wholesale Depot or City Retail Shop"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Division
                </label>
                <DropdownSelect
                  value={division}
                  ariaLabel="Division"
                  onChange={(val) => setDivision(val as StoreDivision)}
                  options={[
                    { value: 'wholesale', label: 'Wholesale Store' },
                    { value: 'retail', label: 'Retail Shop' },
                  ]}
                  className="w-full px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Location / Address (optional)
                </label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Market Road"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Manager Name (optional)
                </label>
                <input
                  type="text"
                  value={managerName}
                  onChange={(e) => setManagerName(e.target.value)}
                  placeholder="e.g. Tariq Mahmood"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                <span>Active store (shown in 2027 data entry forms)</span>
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
                  {saving ? 'Saving…' : editingStore ? 'Save Changes' : 'Add Store'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
