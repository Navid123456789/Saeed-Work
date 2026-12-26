import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Lock,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { PendingConfirmation, StoreDoc, UserRole } from '../types/ledger';
import {
  getPosCategoryLabel,
  POS_CATEGORIES,
  PosBranchInventoryDoc,
  PosBranchPriceDoc,
  PosCategory,
  PosCustomerDoc,
  PosInventorySettingsDoc,
  PosPaymentMethod,
  PosProductDoc,
  PosSaleDoc,
  PosSaleItem,
  resolveBranchPricing,
} from '../types/pos';
import { completePosSale, savePosCustomer } from '../lib/posStore';
import { exportPosReceiptPdf } from '../lib/posExport';
import { DropdownSelect } from './DropdownSelect';
import { OverridePinModal } from './OverridePinModal';

export interface PosRegisterCartSeed {
  key: string;
  item: PosSaleItem;
  linkedRepairId?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  notes?: string;
}

interface PosRegisterTabProps {
  store: StoreDoc;
  ownerId: string;
  role: UserRole;
  businessName: string;
  currencySymbol: string;
  canEdit: boolean;
  products: PosProductDoc[];
  branchPrices: PosBranchPriceDoc[];
  branchInventory: PosBranchInventoryDoc[];
  branchCustomers: PosCustomerDoc[];
  cartSeed: PosRegisterCartSeed | null;
  onClearCartSeed: () => void;
  onSaleCompleted: (sale: PosSaleDoc) => void;
  onRefresh: () => void;
  onNotice: (msg: string) => void;
  onRequestConfirm?: (c: PendingConfirmation | null) => void;
  unsharedWholesaleStoreIds?: string[];
  inventorySettings?: PosInventorySettingsDoc;
}

function fmt(val: number, symbol: string): string {
  return `${symbol}${Number(val || 0).toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PosRegisterTab({
  store,
  ownerId,
  role,
  businessName,
  currencySymbol,
  canEdit,
  products,
  branchPrices,
  branchInventory,
  branchCustomers,
  cartSeed,
  onClearCartSeed,
  onSaleCompleted,
  onRefresh,
  onNotice,
  unsharedWholesaleStoreIds = [],
  inventorySettings,
}: PosRegisterTabProps) {
  const [profitUnlockRole, setProfitUnlockRole] = useState<'owner' | 'manager' | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<PosCategory | 'all'>('all');
  const [cart, setCart] = useState<PosSaleItem[]>(() => (cartSeed ? [cartSeed.item] : []));
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() =>
    cartSeed?.customerId && branchCustomers.some((c) => c.id === cartSeed.customerId)
      ? cartSeed.customerId
      : ''
  );
  const [paymentMethod, setPaymentMethod] = useState<PosPaymentMethod>('Cash');
  const [discountInput, setDiscountInput] = useState('0');
  const [amountPaidInput, setAmountPaidInput] = useState('');
  const [notes, setNotes] = useState(() => cartSeed?.notes || '');
  const [linkedRepairId, setLinkedRepairId] = useState(() => cartSeed?.linkedRepairId || '');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [completedReceipt, setCompletedReceipt] = useState<PosSaleDoc | null>(null);

  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcPhone, setQcPhone] = useState('');
  const [qcSaving, setQcSaving] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const prevStoreIdRef = useRef<string>(store.id);

  useEffect(() => {
    if (!cartSeed) return;
    setCart((prev) => {
      const exists = prev.find((i) => i.productId === cartSeed.item.productId);
      if (exists) return prev;
      return [...prev, cartSeed.item];
    });
    if (cartSeed.linkedRepairId) setLinkedRepairId(cartSeed.linkedRepairId);
    if (cartSeed.customerId && branchCustomers.some((c) => c.id === cartSeed.customerId)) {
      setSelectedCustomerId(cartSeed.customerId);
    }
    if (cartSeed.notes) setNotes(cartSeed.notes);
    onClearCartSeed();
  }, [cartSeed, branchCustomers, onClearCartSeed]);

  // Only clear cart when the user actually switches to a different branch
  // (never on initial mount when arriving from the Repairs tab with a seeded item).
  useEffect(() => {
    if (prevStoreIdRef.current === store.id) return;
    prevStoreIdRef.current = store.id;
    setCart([]);
    setSelectedCustomerId('');
    setLinkedRepairId('');
    setDiscountInput('0');
    setAmountPaidInput('');
    setNotes('');
    setProfitUnlockRole(null);
  }, [store.id]);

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

  const activeProducts = useMemo(
    () => products.filter((p) => p.active !== false),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.compatibleModels.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, search, categoryFilter]);

  const addProductToCart = (product: PosProductDoc) => {
    const resolved = resolveBranchPricing(product, store.division, priceMap.get(product.id), {
      storeId: store.id,
      unsharedWholesaleStoreIds,
    });
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === product.id);
      if (idx >= 0) {
        const next = [...prev];
        const qty = next[idx].qty + 1;
        next[idx] = { ...next[idx], qty, lineTotal: qty * next[idx].unitPrice };
        return next;
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          category: product.category,
          qty: 1,
          costPrice: resolved.effectiveCost,
          unitPrice: resolved.effectiveSellPrice,
          lineTotal: resolved.effectiveSellPrice,
        },
      ];
    });
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = search.trim().toLowerCase();
    if (!q) return;
    const exactBarcode = activeProducts.find(
      (p) => p.barcode.toLowerCase() === q || p.sku.toLowerCase() === q
    );
    if (exactBarcode) {
      e.preventDefault();
      addProductToCart(exactBarcode);
      setSearch('');
      return;
    }
    if (filteredProducts.length === 1) {
      e.preventDefault();
      addProductToCart(filteredProducts[0]);
      setSearch('');
    }
  };

  const updateCartItem = (productId: string, patch: { qty?: number; unitPrice?: number }) => {
    setCart((prev) =>
      prev
        .map((it) => {
          if (it.productId !== productId) return it;
          const qty = patch.qty !== undefined ? Math.max(0, patch.qty) : it.qty;
          const unitPrice =
            patch.unitPrice !== undefined ? Math.max(0, patch.unitPrice) : it.unitPrice;
          return { ...it, qty, unitPrice, lineTotal: qty * unitPrice };
        })
        .filter((it) => it.qty > 0)
    );
  };

  const subtotal = useMemo(() => cart.reduce((s, it) => s + it.qty * it.unitPrice, 0), [cart]);
  const totalCost = useMemo(() => cart.reduce((s, it) => s + it.qty * it.costPrice, 0), [cart]);
  const discount = Math.min(subtotal, Math.max(0, Number(discountInput) || 0));
  const totalAmount = Math.max(0, subtotal - discount);
  const grossProfit = totalAmount - totalCost;

  const amountPaidNum =
    amountPaidInput.trim() === ''
      ? paymentMethod === 'Account'
        ? 0
        : totalAmount
      : Math.max(0, Number(amountPaidInput) || 0);
  const changeDue =
    paymentMethod === 'Cash' && amountPaidNum > totalAmount ? amountPaidNum - totalAmount : 0;
  const balanceDue = amountPaidNum < totalAmount ? totalAmount - amountPaidNum : 0;

  const selectedCustomer = branchCustomers.find((c) => c.id === selectedCustomerId) || null;

  const handleCompleteSale = async () => {
    if (!canEdit) {
      onNotice('Your account is view-only for this branch.');
      return;
    }
    if (cart.length === 0) {
      onNotice('Add at least one item to the cart first.');
      return;
    }
    if (paymentMethod === 'Account' && !selectedCustomer) {
      onNotice('Select a branch customer for an Account sale.');
      return;
    }
    setIsSubmitting(true);
    try {
      const sale = await completePosSale({
        ownerId,
        store,
        customer: selectedCustomer,
        items: cart,
        discount,
        paymentMethod,
        amountPaid: amountPaidNum,
        linkedRepairId,
        notes,
        currentInventory: branchInventory,
      });
      setCompletedReceipt(sale);
      setCart([]);
      setDiscountInput('0');
      setAmountPaidInput('');
      setNotes('');
      setLinkedRepairId('');
      setProfitUnlockRole(null);
      onSaleCompleted(sale);
      onRefresh();
      onNotice(`Sale ${sale.receiptNo} completed (${fmt(sale.totalAmount, currencySymbol)}).`);
      searchInputRef.current?.focus();
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to complete sale.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qcName.trim()) return;
    setQcSaving(true);
    try {
      const newId = await savePosCustomer({
        ownerId,
        store,
        name: qcName.trim(),
        phone: qcPhone.trim(),
        customerType: store.division === 'wholesale' ? 'wholesale' : 'retail',
      });
      setQuickCustOpen(false);
      setQcName('');
      setQcPhone('');
      setSelectedCustomerId(newId);
      onRefresh();
      onNotice(`Customer "${qcName.trim()}" added to ${store.name}.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to add customer.');
    } finally {
      setQcSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Product Search & Grid */}
      <div className="lg:col-span-7 xl:col-span-8 space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Scan barcode or search SKU, product, brand, or phone model (Enter to add)…"
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All ({activeProducts.length})
            </button>
            {POS_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCategoryFilter(cat.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
                  categoryFilter === cat.key
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
            <ShoppingBag className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-700">No matching products found</p>
            <p className="text-xs text-slate-500 mt-1">
              {products.length === 0
                ? 'Switch to the Products & Pricing tab to load starter items or add products.'
                : 'Try clearing the search or selecting another category.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredProducts.map((product) => {
              const resolved = resolveBranchPricing(
                product,
                store.division,
                priceMap.get(product.id),
                { storeId: store.id, unsharedWholesaleStoreIds }
              );
              const inv = invMap.get(product.id);
              const qty = inv?.qty ?? 0;
              const isService = product.category === 'repair_service';
              const lowStock = !isService && qty <= (inv?.reorderLevel ?? 5);
              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => addProductToCart(product)}
                  className="text-left bg-white border border-slate-200 hover:border-teal-600 rounded-lg p-3.5 transition-colors cursor-pointer flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[11px] font-mono text-slate-500">
                        {product.sku}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {getPosCategoryLabel(product.category)}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 leading-snug line-clamp-2">
                      {product.name}
                    </p>
                    {(product.brand || product.compatibleModels) && (
                      <p className="text-[11px] text-slate-500 truncate">
                        {[product.brand, product.compatibleModels].filter(Boolean).join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-end justify-between gap-2">
                    <div>
                      <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                        {fmt(resolved.effectiveSellPrice, currencySymbol)}
                      </p>
                    </div>
                    <div className="text-right">
                      {isService ? (
                        <span className="text-[11px] font-medium text-teal-700">Service</span>
                      ) : (
                        <span
                          className={`text-[11px] font-mono tabular-nums font-medium ${
                            qty <= 0
                              ? 'text-red-600'
                              : lowStock
                              ? 'text-amber-600'
                              : 'text-slate-600'
                          }`}
                        >
                          Stock: {qty}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right: Cart & Checkout */}
      <div className="lg:col-span-5 xl:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-4 lg:sticky lg:top-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="font-display font-semibold text-base text-slate-900">
              Current Sale
            </h2>
            <p className="text-[11px] text-slate-500">
              {store.name} ·{' '}
              {store.division === 'wholesale'
                ? unsharedWholesaleStoreIds.includes(store.id)
                  ? 'Independent Wholesale Price'
                  : 'Shared Wholesale Price'
                : 'Branch Retail Price'}
            </p>
          </div>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setCart([]);
                setLinkedRepairId('');
              }}
              className="text-xs text-slate-500 hover:text-red-600 cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        {/* Branch-isolated customer selector */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-700">
              Customer ({store.name})
            </label>
            {canEdit && (
              <button
                type="button"
                onClick={() => setQuickCustOpen((v) => !v)}
                className="text-[11px] font-medium text-teal-700 hover:text-teal-800 flex items-center gap-1 cursor-pointer"
              >
                <UserPlus className="w-3 h-3" />
                Quick Add
              </button>
            )}
          </div>
          <DropdownSelect
            value={selectedCustomerId}
            onChange={setSelectedCustomerId}
            ariaLabel="Select branch customer"
            options={[
              { value: '', label: 'Walk-in Customer' },
              ...branchCustomers.map((c) => ({
                value: c.id,
                label: c.phone ? `${c.name} · ${c.phone}` : c.name,
              })),
            ]}
            className="w-full px-3 py-2 text-xs text-slate-800"
          />
          {selectedCustomer && selectedCustomer.balanceOwed > 0 && (
            <p className="text-[11px] font-mono tabular-nums text-amber-700">
              Current balance owed: {fmt(selectedCustomer.balanceOwed, currencySymbol)}
            </p>
          )}

          {quickCustOpen && (
            <form
              onSubmit={handleQuickAddCustomer}
              className="p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-2 mt-1"
            >
              <input
                type="text"
                required
                value={qcName}
                onChange={(e) => setQcName(e.target.value)}
                placeholder="Customer name"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={qcPhone}
                  onChange={(e) => setQcPhone(e.target.value)}
                  placeholder="Phone number"
                  className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <button
                  type="submit"
                  disabled={qcSaving}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded cursor-pointer disabled:opacity-60"
                >
                  Save
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Cart lines */}
        <div className="border-t border-b border-slate-100 py-2 max-h-64 overflow-y-auto divide-y divide-slate-100">
          {cart.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-6">
              Tap a product on the left or scan a barcode to start a sale.
            </p>
          ) : (
            cart.map((it) => (
              <div key={it.productId} className="py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">{it.name}</p>
                    <p className="text-[11px] font-mono text-slate-400">{it.sku}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateCartItem(it.productId, { qty: 0 })}
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    aria-label="Remove item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center border border-slate-200 rounded">
                    <button
                      type="button"
                      onClick={() => updateCartItem(it.productId, { qty: it.qty - 1 })}
                      className="px-2 py-1 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={it.qty}
                      onChange={(e) =>
                        updateCartItem(it.productId, {
                          qty: Math.max(1, Number(e.target.value) || 1),
                        })
                      }
                      className="w-12 text-center text-xs font-mono tabular-nums py-1 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => updateCartItem(it.productId, { qty: it.qty + 1 })}
                      className="px-2 py-1 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-400">@</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={it.unitPrice}
                      onChange={(e) =>
                        updateCartItem(it.productId, {
                          unitPrice: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-20 text-right text-xs font-mono tabular-nums px-2 py-1 border border-slate-200 rounded focus:outline-none focus:border-teal-700"
                    />
                  </div>

                  <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 w-20 text-right">
                    {fmt(it.qty * it.unitPrice, currencySymbol)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Totals */}
        <div className="space-y-2 text-xs">
          <div className="flex justify-between text-slate-600">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">{fmt(subtotal, currencySymbol)}</span>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <span>Discount ({currencySymbol})</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={discountInput}
              onChange={(e) => setDiscountInput(e.target.value)}
              className="w-24 text-right font-mono tabular-nums px-2 py-1 border border-slate-300 rounded text-xs"
            />
          </div>
          <div className="flex justify-between items-baseline pt-2 border-t border-slate-200">
            <span className="font-display font-semibold text-sm text-slate-900">Total Due</span>
            <span className="font-display font-bold font-mono tabular-nums text-xl text-slate-900">
              {fmt(totalAmount, currencySymbol)}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <span>Est. Cost / Profit</span>
              {profitUnlockRole ? (
                <button
                  type="button"
                  onClick={() => setProfitUnlockRole(null)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                  title="Lock Est. Cost / Profit"
                  aria-label="Lock Est. Cost / Profit"
                >
                  <Lock className="w-2.5 h-2.5" />
                  <span>{profitUnlockRole === 'owner' ? 'Owner · Lock' : 'Manager · Lock'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPinModalOpen(true)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                  title="Enter Manager or Owner PIN to view Est. Cost / Profit"
                  aria-label="Enter Manager or Owner PIN to view Est. Cost / Profit"
                >
                  <Lock className="w-2.5 h-2.5" />
                  <span>PIN</span>
                </button>
              )}
            </span>
            <span className="font-mono tabular-nums">
              {profitUnlockRole ? (
                <>
                  {fmt(totalCost, currencySymbol)} /{' '}
                  <span className={grossProfit >= 0 ? 'text-teal-700 font-medium' : 'text-red-600'}>
                    {fmt(grossProfit, currencySymbol)}
                  </span>
                </>
              ) : (
                '••••• / •••••'
              )}
            </span>
          </div>
        </div>

        {/* Payment */}
        <div className="space-y-2.5 pt-2 border-t border-slate-100">
          <div className="grid grid-cols-5 gap-1">
            {(['Cash', 'Card', 'EFT', 'Split', 'Account'] as PosPaymentMethod[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setPaymentMethod(m);
                  if (m === 'Account') setAmountPaidInput('0');
                  else setAmountPaidInput('');
                }}
                className={`py-1.5 text-[11px] font-medium rounded border cursor-pointer ${
                  paymentMethod === m
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <label className="text-slate-600">
              {paymentMethod === 'Cash' ? 'Cash Tendered' : 'Amount Paid'}
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={amountPaidInput}
              placeholder={totalAmount.toFixed(2)}
              onChange={(e) => setAmountPaidInput(e.target.value)}
              className="w-28 text-right font-mono tabular-nums px-2 py-1.5 border border-slate-300 rounded text-xs"
            />
          </div>

          {changeDue > 0 && (
            <div className="flex justify-between text-xs font-medium text-teal-800 bg-teal-50 px-2.5 py-1.5 rounded">
              <span>Change Due</span>
              <span className="font-mono tabular-nums">{fmt(changeDue, currencySymbol)}</span>
            </div>
          )}
          {balanceDue > 0 && (
            <div className="flex justify-between text-xs font-medium text-amber-800 bg-amber-50 px-2.5 py-1.5 rounded">
              <span>Balance to Account</span>
              <span className="font-mono tabular-nums">{fmt(balanceDue, currencySymbol)}</span>
            </div>
          )}

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Receipt note (optional)"
            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded"
          />

          <button
            type="button"
            disabled={!canEdit || cart.length === 0 || isSubmitting}
            onClick={handleCompleteSale}
            className="w-full py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSubmitting
              ? 'Completing Sale…'
              : `Complete Sale · ${fmt(totalAmount, currencySymbol)}`}
          </button>
        </div>
      </div>

      {/* Receipt Modal */}
      {completedReceipt && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between no-print">
              <div className="flex items-center gap-2 text-teal-700">
                <CheckCircle2 className="w-4 h-4" />
                <span className="text-sm font-semibold text-slate-900">Sale Completed</span>
              </div>
              <button
                type="button"
                onClick={() => setCompletedReceipt(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <p className="font-display font-bold text-base text-slate-900">
                  {businessName || 'LedgerGrid POS'}
                </p>
                <p className="text-slate-500">
                  {completedReceipt.storeName} ·{' '}
                  {completedReceipt.division === 'wholesale' ? 'Wholesale' : 'Retail'}
                </p>
                <p className="font-mono text-slate-600 mt-1">
                  {completedReceipt.receiptNo} · {completedReceipt.dateIso}
                </p>
                <p className="text-slate-600 mt-0.5">
                  Customer: {completedReceipt.customerName}
                </p>
              </div>

              <div className="space-y-1.5">
                {completedReceipt.items.map((it, idx) => (
                  <div key={`${it.productId}-${idx}`} className="flex justify-between gap-2">
                    <span className="text-slate-700">
                      {it.name} <span className="font-mono text-slate-400">×{it.qty}</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 shrink-0">
                      {fmt(it.lineTotal, currencySymbol)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-slate-300 pt-3 space-y-1">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {fmt(completedReceipt.subtotal, currencySymbol)}
                  </span>
                </div>
                {completedReceipt.discount > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">
                      -{fmt(completedReceipt.discount, currencySymbol)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-slate-900 pt-1">
                  <span>TOTAL</span>
                  <span className="font-mono tabular-nums">
                    {fmt(completedReceipt.totalAmount, currencySymbol)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Paid ({completedReceipt.paymentMethod})</span>
                  <span className="font-mono tabular-nums">
                    {fmt(completedReceipt.amountPaid, currencySymbol)}
                  </span>
                </div>
                {completedReceipt.changeGiven > 0 && (
                  <div className="flex justify-between text-teal-700 font-medium">
                    <span>Change</span>
                    <span className="font-mono tabular-nums">
                      {fmt(completedReceipt.changeGiven, currencySymbol)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => exportPosReceiptPdf(completedReceipt, businessName, currencySymbol)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                PDF Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      <OverridePinModal
        open={pinModalOpen}
        role={role}
        ownerId={ownerId}
        inventorySettings={inventorySettings}
        onUnlocked={(unlockedBy) => {
          setProfitUnlockRole(unlockedBy);
          setPinModalOpen(false);
        }}
        onPinConfigured={onRefresh}
        onClose={() => setPinModalOpen(false)}
        onNotice={onNotice}
      />
    </div>
  );
}
