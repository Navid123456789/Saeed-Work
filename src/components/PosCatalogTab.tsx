import React, { useMemo, useState } from 'react';
import { Download, Eye, EyeOff, PackagePlus, Plus, Search, Sparkles, Trash2, X, Pencil } from 'lucide-react';
import { PendingConfirmation, StoreDoc, UserRole } from '../types/ledger';
import {
  getPosCategoryLabel,
  POS_CATEGORIES,
  PosBranchInventoryDoc,
  PosBranchPriceDoc,
  PosCategory,
  PosProductDoc,
  resolveBranchPricing,
} from '../types/pos';
import {
  deletePosProduct,
  recordPosStockMovement,
  savePosBranchInventory,
  savePosBranchPrice,
  savePosProduct,
  seedStarterPosCatalog,
} from '../lib/posStore';
import { exportPosCatalogExcel } from '../lib/posExport';
import { DropdownSelect } from './DropdownSelect';

interface PosCatalogTabProps {
  store: StoreDoc;
  ownerId: string;
  role: UserRole;
  currencySymbol: string;
  canEditCatalog: boolean;
  products: PosProductDoc[];
  branchPrices: PosBranchPriceDoc[];
  branchInventory: PosBranchInventoryDoc[];
  onRefresh: () => void;
  onNotice: (msg: string) => void;
  onRequestConfirm: (c: PendingConfirmation | null) => void;
  unsharedWholesaleStoreIds?: string[];
  showCosts?: boolean;
  onToggleShowCosts?: () => void;
}

function fmt(val: number, symbol: string): string {
  return `${symbol}${Number(val || 0).toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PosCatalogTab({
  store,
  ownerId,
  role,
  currencySymbol,
  canEditCatalog,
  products,
  branchPrices,
  branchInventory,
  onRefresh,
  onNotice,
  onRequestConfirm,
  unsharedWholesaleStoreIds = [],
  showCosts,
  onToggleShowCosts,
}: PosCatalogTabProps) {
  const [localShowCosts, setLocalShowCosts] = useState(false);
  const costsVisible = showCosts ?? localShowCosts;
  const toggleShowCosts = () => {
    if (onToggleShowCosts) {
      onToggleShowCosts();
    } else {
      setLocalShowCosts((v) => !v);
    }
  };

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<PosCategory | 'all'>('all');
  const [isSeeding, setIsSeeding] = useState(false);

  // Master product modal (Owner & Wholesale Manager only)
  const canEditMaster = role === 'owner' || role === 'wholesale_manager';
  const isUnsharedWholesale =
    store.division === 'wholesale' && unsharedWholesaleStoreIds.includes(store.id);
  const canEditRetailPrice =
    (store.division === 'retail' &&
      (role === 'owner' || role === 'retail_manager' || canEditCatalog)) ||
    (isUnsharedWholesale &&
      (role === 'owner' || role === 'wholesale_manager' || canEditCatalog));
  const canEditStock = canEditCatalog || role === 'owner' || role === 'wholesale_manager' || role === 'retail_manager';

  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProd, setEditingProd] = useState<PosProductDoc | null>(null);
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<PosCategory>('accessories');
  const [brand, setBrand] = useState('');
  const [compatibleModels, setCompatibleModels] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [baseCost, setBaseCost] = useState('0');
  const [wholesalePrice, setWholesalePrice] = useState('0');
  const [defaultRetailPrice, setDefaultRetailPrice] = useState('0');
  const [notes, setNotes] = useState('');
  const [savingProd, setSavingProd] = useState(false);

  // Branch retail price / stock quick modal
  const [branchEditProd, setBranchEditProd] = useState<PosProductDoc | null>(null);
  const [editSellPrice, setEditSellPrice] = useState('0');
  const [editStockQty, setEditStockQty] = useState('0');
  const [editReorder, setEditReorder] = useState('5');
  const [editShelf, setEditShelf] = useState('');
  const [savingBranch, setSavingBranch] = useState(false);

  const priceMap = useMemo(
    () =>
      new Map(
        branchPrices.filter((p) => p.storeId === store.id).map((p) => [p.productId, p])
      ),
    [branchPrices, store.id]
  );

  const invMap = useMemo(
    () =>
      new Map(
        branchInventory.filter((i) => i.storeId === store.id).map((i) => [i.productId, i])
      ),
    [branchInventory, store.id]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (catFilter !== 'all' && p.category !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.compatibleModels.toLowerCase().includes(q)
      );
    });
  }, [products, search, catFilter]);

  const openNewProduct = () => {
    setEditingProd(null);
    setSku('');
    setBarcode('');
    setName('');
    setCategory('accessories');
    setBrand('');
    setCompatibleModels('');
    setUnit('pcs');
    setBaseCost('0');
    setWholesalePrice('0');
    setDefaultRetailPrice('0');
    setNotes('');
    setProdModalOpen(true);
  };

  const openEditProduct = (p: PosProductDoc) => {
    setEditingProd(p);
    setSku(p.sku);
    setBarcode(p.barcode);
    setName(p.name);
    setCategory(p.category);
    setBrand(p.brand);
    setCompatibleModels(p.compatibleModels);
    setUnit(p.unit || 'pcs');
    setBaseCost(String(p.baseCost));
    setWholesalePrice(String(p.wholesalePrice));
    setDefaultRetailPrice(String(p.defaultRetailPrice));
    setNotes(p.notes);
    setProdModalOpen(true);
  };

  const openBranchEdit = (p: PosProductDoc) => {
    const resolved = resolveBranchPricing(p, store.division, priceMap.get(p.id), {
      storeId: store.id,
      unsharedWholesaleStoreIds,
    });
    const inv = invMap.get(p.id);
    setBranchEditProd(p);
    setEditSellPrice(String(resolved.effectiveSellPrice));
    setEditStockQty(String(inv?.qty ?? 0));
    setEditReorder(String(inv?.reorderLevel ?? 5));
    setEditShelf(inv?.shelfLocation || '');
  };

  const handleSaveMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sku.trim() || !name.trim()) return;
    setSavingProd(true);
    try {
      await savePosProduct({
        id: editingProd?.id,
        ownerId,
        sku: sku.trim().toUpperCase(),
        barcode: barcode.trim(),
        name: name.trim(),
        category,
        brand: brand.trim(),
        compatibleModels: compatibleModels.trim(),
        unit: unit.trim() || 'pcs',
        baseCost: Math.max(0, Number(baseCost) || 0),
        wholesalePrice: Math.max(0, Number(wholesalePrice) || 0),
        defaultRetailPrice: Math.max(0, Number(defaultRetailPrice) || 0),
        notes: notes.trim(),
        active: true,
      });
      setProdModalOpen(false);
      onRefresh();
      onNotice(editingProd ? `Updated "${name.trim()}".` : `Added "${name.trim()}" to shared catalog.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSavingProd(false);
    }
  };

  const handleSaveBranchEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchEditProd) return;
    setSavingBranch(true);
    try {
      const tasks: Promise<unknown>[] = [];
      const existingInv = invMap.get(branchEditProd.id);
      const qtyBefore = existingInv?.qty ?? 0;
      const qtyAfter = Number(editStockQty) || 0;
      if (canEditRetailPrice) {
        tasks.push(
          savePosBranchPrice({
            ownerId,
            store,
            productId: branchEditProd.id,
            sellingPrice: Math.max(0, Number(editSellPrice) || 0),
          })
        );
      }
      if (canEditStock) {
        tasks.push(
          savePosBranchInventory({
            ownerId,
            store,
            productId: branchEditProd.id,
            qty: qtyAfter,
            reorderLevel: Math.max(0, Number(editReorder) || 0),
            shelfLocation: editShelf.trim(),
          })
        );
        if (qtyAfter !== qtyBefore) {
          tasks.push(
            recordPosStockMovement({
              ownerId,
              store,
              productId: branchEditProd.id,
              productSku: branchEditProd.sku,
              productName: branchEditProd.name,
              type: 'adjustment',
              qtyBefore,
              qtyAfter,
              unitCost:
                store.division === 'retail'
                  ? branchEditProd.wholesalePrice
                  : branchEditProd.baseCost,
              unitPrice: Math.max(0, Number(editSellPrice) || 0),
              notes: `Catalog stock update (${qtyBefore} → ${qtyAfter})`,
            })
          );
        }
      }
      await Promise.all(tasks);
      setBranchEditProd(null);
      onRefresh();
      onNotice(`Updated ${store.name} stock & pricing for "${branchEditProd.name}".`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to update branch settings.');
    } finally {
      setSavingBranch(false);
    }
  };

  const handleSeedStarter = async () => {
    setIsSeeding(true);
    try {
      const existing = new Set(products.map((p) => p.sku.toUpperCase()));
      const added = await seedStarterPosCatalog(ownerId, existing);
      onRefresh();
      onNotice(
        added > 0
          ? `Loaded ${added} starter products across Accessories, Parts, Repairs, Electronics, Gaming & Gadgets.`
          : 'All starter products are already in your catalog.'
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to load starter catalog.');
    } finally {
      setIsSeeding(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Pricing rule callout */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
        <div className="text-slate-600">
          <span className="font-semibold text-slate-900">
            {store.division === 'wholesale'
              ? isUnsharedWholesale
                ? 'Independent Wholesale Mode'
                : 'Wholesale Pricing Mode'
              : 'Retail Pricing Mode'}
            :
          </span>{' '}
          {store.division === 'wholesale'
            ? isUnsharedWholesale
              ? `${store.name} is set to independent pricing in Inventory Settings. Set this branch's own selling price below.`
              : 'Participating Wholesale branches share the master Wholesale Price. Manage branch sharing in Inventory Settings.'
            : `For ${store.name}, Cost automatically equals the shared Wholesale Price (e.g. R100 wholesale → R100 retail cost). Set this shop's own selling price independently.`}
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={toggleShowCosts}
            className={`px-3 py-1.5 text-xs font-medium border rounded-md flex items-center gap-1.5 cursor-pointer transition-colors ${
              costsVisible
                ? 'bg-teal-50 text-teal-800 border-teal-300 hover:bg-teal-100'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
            title={costsVisible ? 'Hide item costs & profits' : 'Show item costs & profits'}
            aria-pressed={costsVisible}
          >
            {costsVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {costsVisible ? 'Hide Cost' : 'Show Cost'}
          </button>
          <button
            type="button"
            onClick={() =>
              exportPosCatalogExcel(
                store,
                products,
                branchPrices,
                branchInventory,
                unsharedWholesaleStoreIds
              )
            }
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          {canEditMaster && (
            <button
              type="button"
              onClick={handleSeedStarter}
              disabled={isSeeding}
              className="px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {isSeeding ? 'Loading…' : 'Load Starter Items'}
            </button>
          )}
          {canEditMaster && (
            <button
              type="button"
              onClick={openNewProduct}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Product
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, barcode, name, brand, or compatible model code…"
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
          />
        </div>
        <DropdownSelect
          value={catFilter}
          onChange={(v) => setCatFilter(v as PosCategory | 'all')}
          ariaLabel="Filter category"
          options={[
            { value: 'all', label: 'All Categories' },
            ...POS_CATEGORIES.map((c) => ({ value: c.key, label: c.label })),
          ]}
          className="px-3 py-2 text-xs text-slate-800 min-w-[180px]"
        />
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">SKU / Product</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={toggleShowCosts}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    title={costsVisible ? 'Hide cost' : 'Show cost'}
                  >
                    <span>Base Cost</span>
                    {costsVisible ? (
                      <EyeOff className="w-3 h-3 text-teal-700" />
                    ) : (
                      <Eye className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Wholesale (Shared)</th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={toggleShowCosts}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    title={costsVisible ? 'Hide cost' : 'Show cost'}
                  >
                    <span>{store.division === 'retail' ? 'Shop Cost (= WS)' : 'Branch Cost'}</span>
                    {costsVisible ? (
                      <EyeOff className="w-3 h-3 text-teal-700" />
                    ) : (
                      <Eye className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  {store.division === 'retail' ? 'Shop Sell Price' : 'Branch Sell'}
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={toggleShowCosts}
                    className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                    title={costsVisible ? 'Hide profit' : 'Show profit'}
                  >
                    <span>Unit Profit</span>
                    {costsVisible ? (
                      <EyeOff className="w-3 h-3 text-teal-700" />
                    ) : (
                      <Eye className="w-3 h-3 text-slate-400" />
                    )}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">Branch Stock</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-500">
                    No products found. {canEditMaster ? 'Click "Load Starter Items" or "New Product" to start.' : ''}
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const resolved = resolveBranchPricing(p, store.division, priceMap.get(p.id), {
                    storeId: store.id,
                    unsharedWholesaleStoreIds,
                  });
                  const inv = invMap.get(p.id);
                  const qty = inv?.qty ?? 0;
                  const low = p.category !== 'repair_service' && qty <= (inv?.reorderLevel ?? 5);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 min-w-[220px]">
                        <p className="font-semibold text-slate-900">{p.name}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {p.sku}
                          {p.brand ? ` · ${p.brand}` : ''}
                          {p.compatibleModels ? ` · ${p.compatibleModels}` : ''}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                        {getPosCategoryLabel(p.category)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                        {costsVisible ? (
                          fmt(p.baseCost, currencySymbol)
                        ) : (
                          <span className="tracking-widest text-slate-400">•••••</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-800">
                        {fmt(p.wholesalePrice, currencySymbol)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 bg-slate-50/60">
                        {costsVisible ? (
                          fmt(resolved.effectiveCost, currencySymbol)
                        ) : (
                          <span className="tracking-widest text-slate-400">•••••</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {fmt(resolved.effectiveSellPrice, currencySymbol)}
                        {store.division === 'retail' && resolved.isCustomRetailPrice && (
                          <span className="block text-[10px] font-sans font-normal text-teal-700">
                            custom
                          </span>
                        )}
                        {store.division === 'wholesale' && resolved.isCustomWholesalePrice && (
                          <span className="block text-[10px] font-sans font-normal text-teal-700">
                            independent
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {costsVisible ? (
                          <>
                            <span
                              className={
                                resolved.marginAmount >= 0 ? 'text-teal-700 font-medium' : 'text-red-600 font-medium'
                              }
                            >
                              {fmt(resolved.marginAmount, currencySymbol)}
                            </span>
                            <span className="block text-[10px] text-slate-500">
                              {resolved.marginPercent.toFixed(1)}%
                            </span>
                          </>
                        ) : (
                          <span className="tracking-widest text-slate-400">•••••</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {p.category === 'repair_service' ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span
                            className={`font-semibold ${
                              qty <= 0 ? 'text-red-600' : low ? 'text-amber-600' : 'text-slate-800'
                            }`}
                          >
                            {qty}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {(canEditStock || canEditRetailPrice) && (
                            <button
                              type="button"
                              onClick={() => openBranchEdit(p)}
                              className="px-2 py-1 text-[11px] font-medium text-teal-800 border border-teal-200 bg-teal-50 hover:bg-teal-100 rounded cursor-pointer flex items-center gap-1"
                              title="Edit branch stock & selling price"
                            >
                              <PackagePlus className="w-3 h-3" />
                              {canEditRetailPrice ? 'Price / Stock' : 'Stock'}
                            </button>
                          )}
                          {canEditMaster && (
                            <button
                              type="button"
                              onClick={() => openEditProduct(p)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                              title="Edit master product"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {role === 'owner' && (
                            <button
                              type="button"
                              onClick={() =>
                                onRequestConfirm({
                                  title: 'Delete Shared Product',
                                  description: `Delete "${p.name}" from the master catalog across all branches?`,
                                  details: [
                                    { label: 'SKU', value: p.sku },
                                    { label: 'Product', value: p.name },
                                  ],
                                  confirmLabel: 'Delete Product',
                                  destructive: true,
                                  requireConfirmText: 'DELETE',
                                  onConfirm: async () => {
                                    await deletePosProduct(p.id);
                                    onRefresh();
                                    onNotice(`Deleted "${p.name}".`);
                                  },
                                })
                              }
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                              title="Delete product"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Master Product Modal */}
      {prodModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveMaster}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-slate-900">
                {editingProd ? 'Edit Shared Product' : 'New Shared Product'}
              </h3>
              <button
                type="button"
                onClick={() => setProdModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">SKU *</span>
                  <input
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="ACC-CHG-25W"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Barcode</span>
                  <input
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="Scan or type"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Product Name *</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Samsung A54 5G LCD Screen"
                  className="w-full px-2.5 py-2 border border-slate-300 rounded"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Category</span>
                  <DropdownSelect
                    value={category}
                    onChange={(v) => setCategory(v as PosCategory)}
                    ariaLabel="Product category"
                    options={POS_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))}
                    className="w-full px-2.5 py-2 text-xs text-slate-800"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Brand</span>
                  <input
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Samsung, Honor, Gaming…"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label className="col-span-2 space-y-1">
                  <span className="font-medium text-slate-700">Compatible Models / Codes</span>
                  <input
                    value={compatibleModels}
                    onChange={(e) => setCompatibleModels(e.target.value)}
                    placeholder="e.g. NTH-NX9, SM-A546B"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Unit</span>
                  <input
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="pcs"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
              </div>

              <div className="pt-2 border-t border-slate-100 grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <span className="font-medium text-slate-700 block">Base Cost</span>
                  <div className="relative">
                    <input
                      type={costsVisible ? 'number' : 'password'}
                      min={costsVisible ? '0' : undefined}
                      step={costsVisible ? '0.01' : undefined}
                      value={baseCost}
                      onChange={(e) => setBaseCost(e.target.value)}
                      aria-label="Base Cost"
                      className="w-full pl-2.5 pr-8 py-2 border border-slate-300 rounded font-mono tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={toggleShowCosts}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      title={costsVisible ? 'Hide base cost' : 'Show base cost'}
                      aria-label={costsVisible ? 'Hide base cost' : 'Show base cost'}
                    >
                      {costsVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                <label className="space-y-1">
                  <span className="font-medium text-teal-800">Wholesale Price *</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={wholesalePrice}
                    onChange={(e) => setWholesalePrice(e.target.value)}
                    className="w-full px-2.5 py-2 border border-teal-400 bg-teal-50/40 rounded font-mono tabular-nums font-semibold"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Suggested Retail</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={defaultRetailPrice}
                    onChange={(e) => setDefaultRetailPrice(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                  />
                </label>
              </div>
              <p className="text-[11px] text-slate-500">
                Wholesale Price is shared by all Wholesale branches and automatically becomes the Cost Price for every Retail shop.
              </p>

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
                onClick={() => setProdModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProd}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
              >
                {savingProd ? 'Saving…' : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Branch Stock & Retail Price Override Modal */}
      {branchEditProd && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBranchEdit}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display font-semibold text-sm text-slate-900">
                  {branchEditProd.name}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {store.name} ({store.division === 'retail' ? 'Retail Shop' : 'Wholesale Branch'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBranchEditProd(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              {canEditRetailPrice && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                  <div className="flex items-center justify-between text-slate-600">
                    <span>
                      {store.division === 'retail'
                        ? 'Shop Cost (= Shared Wholesale Price)'
                        : 'Branch Base Cost'}
                    </span>
                    <button
                      type="button"
                      onClick={toggleShowCosts}
                      className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900 hover:text-teal-800 cursor-pointer"
                      title={costsVisible ? 'Hide cost & profit' : 'Show cost & profit'}
                    >
                      {costsVisible ? (
                        fmt(
                          store.division === 'retail'
                            ? branchEditProd.wholesalePrice
                            : branchEditProd.baseCost,
                          currencySymbol
                        )
                      ) : (
                        <span className="tracking-widest text-slate-400">•••••</span>
                      )}
                      {costsVisible ? (
                        <EyeOff className="w-3.5 h-3.5 text-teal-700" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                  </div>
                  <label className="block space-y-1">
                    <span className="font-semibold text-teal-800">
                      {store.name} Selling Price ({currencySymbol})
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={editSellPrice}
                      onChange={(e) => setEditSellPrice(e.target.value)}
                      className="w-full px-2.5 py-2 bg-white border border-teal-400 rounded font-mono tabular-nums font-semibold text-sm"
                    />
                  </label>
                  <p className="text-[11px] font-mono text-teal-700">
                    Unit profit:{' '}
                    {costsVisible ? (
                      fmt(
                        (Number(editSellPrice) || 0) -
                          (store.division === 'retail'
                            ? branchEditProd.wholesalePrice
                            : branchEditProd.baseCost),
                        currencySymbol
                      )
                    ) : (
                      <span className="tracking-widest text-slate-400">•••••</span>
                    )}
                  </p>
                </div>
              )}

              {canEditStock && (
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Stock Quantity</span>
                    <input
                      type="number"
                      step="1"
                      value={editStockQty}
                      onChange={(e) => setEditStockQty(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Low-Stock Alert At</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={editReorder}
                      onChange={(e) => setEditReorder(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                    />
                  </label>
                </div>
              )}
              {canEditStock && (
                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">Shelf / Bin Location</span>
                  <input
                    value={editShelf}
                    onChange={(e) => setEditShelf(e.target.value)}
                    placeholder="e.g. Rack B2"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
              )}
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBranchEditProd(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingBranch}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
              >
                {savingBranch ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
