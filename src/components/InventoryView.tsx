import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Barcode,
  Boxes,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  History,
  Lock,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShoppingCart,
  Sparkles,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { PendingConfirmation, StoreDivision, StoreDoc, UserRole } from '../types/ledger';
import {
  getPosCategoryLabel,
  POS_CATEGORIES,
  PosBranchInventoryDoc,
  PosBranchPriceDoc,
  PosCategory,
  PosInventorySettingsDoc,
  PosProductDoc,
  PosSaleDoc,
  PosStockMovementDoc,
  PosStockMovementType,
  resolveBranchPricing,
} from '../types/pos';
import {
  deletePosProduct,
  recordPosStockMovement,
  savePosBranchInventory,
  savePosBranchPrice,
  savePosInventorySettings,
  savePosOverridePin,
  savePosProduct,
  seedStarterPosCatalog,
} from '../lib/posStore';
import { hashOverridePin, isValidOverridePin } from '../lib/overridePin';
import { exportDetailedInventoryExcel } from '../lib/posExport';
import { DropdownSelect } from './DropdownSelect';

type StoreViewScope = 'all' | 'wholesale' | 'retail';
type StockStatusFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock';
type ItemKindTab = 'products' | 'services';
type SortKey = 'name_asc' | 'sku_asc' | 'stock_desc' | 'stock_asc' | 'price_desc';
type DetailTab = 'stores' | 'transactions';
type TxTypeFilter = 'all' | 'sales' | 'movements';

interface InventoryViewProps {
  role: UserRole;
  stores: StoreDoc[];
  ownerId: string;
  currencySymbol: string;
  canEditCatalog: boolean;
  products: PosProductDoc[];
  branchPrices: PosBranchPriceDoc[];
  branchInventory: PosBranchInventoryDoc[];
  sales: PosSaleDoc[];
  stockMovements: PosStockMovementDoc[];
  inventorySettings: PosInventorySettingsDoc;
  onRefresh: () => void;
  onNotice: (msg: string) => void;
  onRequestConfirm: (c: PendingConfirmation | null) => void;
  showCosts?: boolean;
  onToggleShowCosts?: () => void;
}

interface CombinedProductTx {
  id: string;
  dateIso: string;
  kind: 'sale' | 'movement';
  badge: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  reference: string;
  partyOrNote: string;
  qtyChange: number;
  qtyBefore?: number;
  qtyAfter?: number;
  unitCost: number;
  unitPrice: number;
  totalValue: number;
  profit?: number;
  voided?: boolean;
}

function fmtMoney(val: number, symbol: string): string {
  return `${symbol}${Number(val || 0).toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtNum(val: number): string {
  return Number(val || 0).toLocaleString('en-ZA', {
    maximumFractionDigits: 2,
  });
}

function movementTypeLabel(type: PosStockMovementType): string {
  switch (type) {
    case 'sale':
      return 'Sale';
    case 'restock':
      return 'Restock';
    case 'adjustment':
      return 'Adjustment';
    case 'opening':
      return 'Opening Stock';
    case 'return':
      return 'Return';
    case 'void':
      return 'Void';
    default:
      return type;
  }
}

export function InventoryView({
  role,
  stores,
  ownerId,
  currencySymbol,
  canEditCatalog,
  products,
  branchPrices,
  branchInventory,
  sales,
  stockMovements,
  inventorySettings,
  onRefresh,
  onNotice,
  onRequestConfirm,
  showCosts,
  onToggleShowCosts,
}: InventoryViewProps) {
  const [localShowCosts, setLocalShowCosts] = useState(false);
  const costsVisible = showCosts ?? localShowCosts;
  const toggleShowCosts = () => {
    if (onToggleShowCosts) {
      onToggleShowCosts();
    } else {
      setLocalShowCosts((v) => !v);
    }
  };

  const canEditMaster = role === 'owner' || role === 'wholesale_manager';
  const canEditWholesaleSharing = role === 'owner' || role === 'wholesale_manager';
  const canEditSettings =
    role === 'owner' || role === 'wholesale_manager' || role === 'retail_manager';
  const canEditStock =
    canEditCatalog ||
    role === 'owner' ||
    role === 'wholesale_manager' ||
    role === 'retail_manager';

  const activeStores = useMemo(
    () => stores.filter((s) => s.active !== false),
    [stores]
  );
  const wholesaleStores = useMemo(
    () => activeStores.filter((s) => s.division === 'wholesale'),
    [activeStores]
  );
  const retailStores = useMemo(
    () => activeStores.filter((s) => s.division === 'retail'),
    [activeStores]
  );

  // Scope filters (All / Wholesale / Retail + optional specific store)
  const [storeScope, setStoreScope] = useState<StoreViewScope>(() => {
    if (role === 'wholesale_manager') return 'wholesale';
    if (role === 'retail_manager') return 'retail';
    return 'all';
  });
  const [selectedStoreId, setSelectedStoreId] = useState<string>('all');

  // Search panel inputs (matching screenshot layout)
  const [keywordInput, setKeywordInput] = useState('');
  const [categoryInput, setCategoryInput] = useState<PosCategory | 'all'>('all');
  const [brandInput, setBrandInput] = useState<string>('all');
  const [statusInput, setStatusInput] = useState<StockStatusFilter>('all');
  const [barcodeInput, setBarcodeInput] = useState('');

  // Applied filters (live updated on submit or quick changes)
  const [appliedKeyword, setAppliedKeyword] = useState('');
  const [appliedCategory, setAppliedCategory] = useState<PosCategory | 'all'>('all');
  const [appliedBrand, setAppliedBrand] = useState<string>('all');
  const [appliedStatus, setAppliedStatus] = useState<StockStatusFilter>('all');
  const [appliedBarcode, setAppliedBarcode] = useState('');

  const [itemKind, setItemKind] = useState<ItemKindTab>('products');
  const [sortKey, setSortKey] = useState<SortKey>('name_asc');
  const [isSeeding, setIsSeeding] = useState(false);

  // Detail modal
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('stores');
  const [detailStoreScope, setDetailStoreScope] = useState<StoreViewScope>('all');
  const [txTypeFilter, setTxTypeFilter] = useState<TxTypeFilter>('all');

  // Inline store stock / price adjustment state inside detail modal
  const [adjustingStore, setAdjustingStore] = useState<StoreDoc | null>(null);
  const [adjQty, setAdjQty] = useState('0');
  const [adjReorder, setAdjReorder] = useState('5');
  const [adjShelf, setAdjShelf] = useState('');
  const [adjSellPrice, setAdjSellPrice] = useState('0');
  const [adjType, setAdjType] = useState<PosStockMovementType>('restock');
  const [adjReference, setAdjReference] = useState('');
  const [adjNotes, setAdjNotes] = useState('');
  const [savingAdjust, setSavingAdjust] = useState(false);

  // Settings modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftUnsharedIds, setDraftUnsharedIds] = useState<string[]>([]);
  const [draftReorder, setDraftReorder] = useState('5');
  const [draftOwnerPin, setDraftOwnerPin] = useState('');
  const [draftManagerPin, setDraftManagerPin] = useState('');
  const [showDraftPins, setShowDraftPins] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Add/Edit master product modal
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

  const unsharedSet = useMemo(
    () => new Set(inventorySettings.unsharedWholesaleStoreIds || []),
    [inventorySettings.unsharedWholesaleStoreIds]
  );

  // Lookup maps
  const invByStoreProd = useMemo(() => {
    const map = new Map<string, PosBranchInventoryDoc>();
    for (const inv of branchInventory) {
      map.set(`${inv.storeId}__${inv.productId}`, inv);
    }
    return map;
  }, [branchInventory]);

  const priceByStoreProd = useMemo(() => {
    const map = new Map<string, PosBranchPriceDoc>();
    for (const bp of branchPrices) {
      map.set(`${bp.storeId}__${bp.productId}`, bp);
    }
    return map;
  }, [branchPrices]);

  const scopeStores = useMemo(() => {
    const base =
      storeScope === 'wholesale'
        ? wholesaleStores
        : storeScope === 'retail'
        ? retailStores
        : activeStores;
    if (selectedStoreId !== 'all' && base.some((s) => s.id === selectedStoreId)) {
      return base.filter((s) => s.id === selectedStoreId);
    }
    return base;
  }, [storeScope, selectedStoreId, wholesaleStores, retailStores, activeStores]);

  const brandOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      const b = p.brand.trim();
      if (b) set.add(b);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const handleScopeChange = (next: StoreViewScope) => {
    setStoreScope(next);
    setSelectedStoreId('all');
  };

  const handleApplySearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setAppliedKeyword(keywordInput);
    setAppliedCategory(categoryInput);
    setAppliedBrand(brandInput);
    setAppliedStatus(statusInput);
    setAppliedBarcode(barcodeInput);
  };

  const handleResetFilters = () => {
    setKeywordInput('');
    setCategoryInput('all');
    setBrandInput('all');
    setStatusInput('all');
    setBarcodeInput('');
    setAppliedKeyword('');
    setAppliedCategory('all');
    setAppliedBrand('all');
    setAppliedStatus('all');
    setAppliedBarcode('');
  };

  // Compute aggregated metrics per product for active store scope
  const enrichedProducts = useMemo(() => {
    const defaultReorder = inventorySettings.defaultReorderLevel ?? 5;
    return products.map((p) => {
      const isService = p.category === 'repair_service';
      let wsQty = 0;
      let rtQty = 0;
      let scopedQty = 0;
      let scopedReorder = 0;
      let scopedCostValue = 0;
      const sellPrices: number[] = [];
      const costPrices: number[] = [];

      for (const s of wholesaleStores) {
        wsQty += invByStoreProd.get(`${s.id}__${p.id}`)?.qty ?? 0;
      }
      for (const s of retailStores) {
        rtQty += invByStoreProd.get(`${s.id}__${p.id}`)?.qty ?? 0;
      }

      for (const s of scopeStores) {
        const inv = invByStoreProd.get(`${s.id}__${p.id}`);
        const bp = priceByStoreProd.get(`${s.id}__${p.id}`);
        const qty = inv?.qty ?? 0;
        const reorder = inv?.reorderLevel ?? defaultReorder;
        const res = resolveBranchPricing(p, s.division, bp, {
          storeId: s.id,
          unsharedWholesaleStoreIds: inventorySettings.unsharedWholesaleStoreIds,
        });
        scopedQty += qty;
        scopedReorder = Math.max(scopedReorder, reorder);
        if (!isService && qty > 0) {
          scopedCostValue += qty * res.effectiveCost;
        }
        sellPrices.push(res.effectiveSellPrice);
        costPrices.push(res.effectiveCost);
      }

      const fallbackPricing = resolveBranchPricing(
        p,
        storeScope === 'retail' ? 'retail' : 'wholesale',
        undefined,
        { unsharedWholesaleStoreIds: inventorySettings.unsharedWholesaleStoreIds }
      );
      const minSell =
        sellPrices.length > 0 ? Math.min(...sellPrices) : fallbackPricing.effectiveSellPrice;
      const maxSell =
        sellPrices.length > 0 ? Math.max(...sellPrices) : fallbackPricing.effectiveSellPrice;
      const minCost =
        costPrices.length > 0 ? Math.min(...costPrices) : fallbackPricing.effectiveCost;
      const maxCost =
        costPrices.length > 0 ? Math.max(...costPrices) : fallbackPricing.effectiveCost;

      const status: 'service' | 'in_stock' | 'low_stock' | 'out_of_stock' = isService
        ? 'service'
        : scopedQty <= 0
        ? 'out_of_stock'
        : scopedQty <= (scopedReorder || defaultReorder)
        ? 'low_stock'
        : 'in_stock';

      return {
        product: p,
        isService,
        wsQty,
        rtQty,
        scopedQty,
        scopedReorder: scopedReorder || defaultReorder,
        scopedCostValue,
        minSell,
        maxSell,
        minCost,
        maxCost,
        status,
      };
    });
  }, [
    products,
    wholesaleStores,
    retailStores,
    scopeStores,
    invByStoreProd,
    priceByStoreProd,
    inventorySettings,
    storeScope,
  ]);

  const baseMatches = useMemo(() => {
    const kw = appliedKeyword.trim().toLowerCase();
    const bc = appliedBarcode.trim().toLowerCase();
    return enrichedProducts.filter((row) => {
      const p = row.product;
      if (appliedCategory !== 'all' && p.category !== appliedCategory) return false;
      if (appliedBrand !== 'all' && p.brand.trim().toLowerCase() !== appliedBrand.toLowerCase()) {
        return false;
      }
      if (appliedStatus !== 'all' && row.status !== appliedStatus) return false;
      if (bc && !p.barcode.toLowerCase().includes(bc)) return false;
      if (kw) {
        const hay = `${p.name} ${p.sku} ${p.brand} ${p.compatibleModels} ${p.barcode}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [enrichedProducts, appliedKeyword, appliedCategory, appliedBrand, appliedStatus, appliedBarcode]);

  const productCount = useMemo(
    () => baseMatches.filter((r) => !r.isService).length,
    [baseMatches]
  );
  const serviceCount = useMemo(
    () => baseMatches.filter((r) => r.isService).length,
    [baseMatches]
  );

  const visibleRows = useMemo(() => {
    const list = baseMatches.filter((r) =>
      itemKind === 'services' ? r.isService : !r.isService
    );
    return [...list].sort((a, b) => {
      switch (sortKey) {
        case 'sku_asc':
          return a.product.sku.localeCompare(b.product.sku);
        case 'stock_desc':
          return b.scopedQty - a.scopedQty;
        case 'stock_asc':
          return a.scopedQty - b.scopedQty;
        case 'price_desc':
          return b.maxSell - a.maxSell;
        case 'name_asc':
        default:
          return a.product.name.localeCompare(b.product.name);
      }
    });
  }, [baseMatches, itemKind, sortKey]);

  const summaryStats = useMemo(() => {
    const physical = enrichedProducts.filter((r) => !r.isService);
    const totalUnits = physical.reduce((s, r) => s + r.scopedQty, 0);
    const lowOrOut = physical.filter(
      (r) => r.status === 'out_of_stock' || r.status === 'low_stock'
    ).length;
    const stockValue = physical.reduce((s, r) => s + r.scopedCostValue, 0);
    return {
      totalItems: products.length,
      totalUnits,
      lowOrOut,
      stockValue,
    };
  }, [enrichedProducts, products.length]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  );

  const detailStoresList = useMemo(() => {
    if (detailStoreScope === 'wholesale') return wholesaleStores;
    if (detailStoreScope === 'retail') return retailStores;
    return activeStores;
  }, [detailStoreScope, wholesaleStores, retailStores, activeStores]);

  // Combined product transaction history (POS sales + manual/automatic stock movements)
  const selectedProductTransactions = useMemo((): CombinedProductTx[] => {
    if (!selectedProduct) return [];
    const list: CombinedProductTx[] = [];
    const coveredSaleRefs = new Set<string>();

    // Sales receipts containing this product
    for (const sale of sales) {
      for (let i = 0; i < sale.items.length; i += 1) {
        const it = sale.items[i];
        if (it.productId !== selectedProduct.id) continue;
        coveredSaleRefs.add(`${sale.receiptNo}__${sale.storeId}`);
        const lineTotal = Number(it.lineTotal ?? it.qty * it.unitPrice);
        const lineCost = Number(it.costPrice) * Number(it.qty);
        list.push({
          id: `sale_${sale.id}_${i}`,
          dateIso: sale.dateIso,
          kind: 'sale',
          badge: sale.status === 'voided' ? 'Voided Sale' : 'POS Sale',
          storeId: sale.storeId,
          storeName: sale.storeName,
          division: sale.division,
          reference: sale.receiptNo,
          partyOrNote: `${sale.customerName}${sale.paymentMethod ? ` · ${sale.paymentMethod}` : ''}`,
          qtyChange: -Number(it.qty),
          unitCost: Number(it.costPrice),
          unitPrice: Number(it.unitPrice),
          totalValue: lineTotal,
          profit: lineTotal - lineCost,
          voided: sale.status === 'voided',
        });
      }
    }

    // Stock movements (adjustments, restocks, opening, returns, plus non-duplicated sale logs)
    for (const mov of stockMovements) {
      if (mov.productId !== selectedProduct.id) continue;
      if (mov.type === 'sale' && coveredSaleRefs.has(`${mov.reference}__${mov.storeId}`)) {
        continue;
      }
      list.push({
        id: `mov_${mov.id}`,
        dateIso: mov.dateIso,
        kind: 'movement',
        badge: movementTypeLabel(mov.type),
        storeId: mov.storeId,
        storeName: mov.storeName,
        division: mov.division,
        reference: mov.reference || '—',
        partyOrNote: mov.notes || 'Stock adjustment',
        qtyChange: mov.qtyChange,
        qtyBefore: mov.qtyBefore,
        qtyAfter: mov.qtyAfter,
        unitCost: mov.unitCost,
        unitPrice: mov.unitPrice,
        totalValue: Math.abs(mov.qtyChange) * (mov.unitCost || mov.unitPrice),
      });
    }

    return list
      .filter((tx) => {
        if (detailStoreScope !== 'all' && tx.division !== detailStoreScope) return false;
        if (txTypeFilter === 'sales' && tx.kind !== 'sale') return false;
        if (txTypeFilter === 'movements' && tx.kind !== 'movement') return false;
        return true;
      })
      .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.id.localeCompare(a.id));
  }, [selectedProduct, sales, stockMovements, detailStoreScope, txTypeFilter]);

  const canEditStoreSellingPrice = (s: StoreDoc): boolean => {
    if (s.division === 'retail') {
      return role === 'owner' || role === 'retail_manager' || canEditCatalog;
    }
    // Wholesale branch can edit its own price ONLY if opted out of shared wholesale pricing
    if (unsharedSet.has(s.id)) {
      return role === 'owner' || role === 'wholesale_manager' || canEditCatalog;
    }
    return false;
  };

  const openProductDetail = (p: PosProductDoc) => {
    setSelectedProductId(p.id);
    setDetailTab('stores');
    setDetailStoreScope(storeScope);
    setTxTypeFilter('all');
    setAdjustingStore(null);
  };

  const openAdjustForStore = (p: PosProductDoc, s: StoreDoc) => {
    const inv = invByStoreProd.get(`${s.id}__${p.id}`);
    const bp = priceByStoreProd.get(`${s.id}__${p.id}`);
    const res = resolveBranchPricing(p, s.division, bp, {
      storeId: s.id,
      unsharedWholesaleStoreIds: inventorySettings.unsharedWholesaleStoreIds,
    });
    setAdjustingStore(s);
    setAdjQty(String(inv?.qty ?? 0));
    setAdjReorder(String(inv?.reorderLevel ?? inventorySettings.defaultReorderLevel ?? 5));
    setAdjShelf(inv?.shelfLocation || '');
    setAdjSellPrice(String(res.effectiveSellPrice));
    setAdjType(inv ? 'restock' : 'opening');
    setAdjReference('');
    setAdjNotes('');
  };

  const handleSaveStoreAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct || !adjustingStore) return;
    setSavingAdjust(true);
    try {
      const inv = invByStoreProd.get(`${adjustingStore.id}__${selectedProduct.id}`);
      const qtyBefore = inv?.qty ?? 0;
      const qtyAfter = Number(adjQty) || 0;
      const canPrice = canEditStoreSellingPrice(adjustingStore);
      const nextPrice = Math.max(0, Number(adjSellPrice) || 0);
      const effectiveCost =
        adjustingStore.division === 'retail'
          ? selectedProduct.wholesalePrice
          : selectedProduct.baseCost;

      const tasks: Promise<unknown>[] = [];
      if (canEditStock) {
        tasks.push(
          savePosBranchInventory({
            ownerId,
            store: adjustingStore,
            productId: selectedProduct.id,
            qty: qtyAfter,
            reorderLevel: Math.max(0, Number(adjReorder) || 0),
            shelfLocation: adjShelf.trim(),
          })
        );
        if (qtyAfter !== qtyBefore || adjReference.trim() || adjNotes.trim()) {
          tasks.push(
            recordPosStockMovement({
              ownerId,
              store: adjustingStore,
              productId: selectedProduct.id,
              productSku: selectedProduct.sku,
              productName: selectedProduct.name,
              type: adjType,
              qtyBefore,
              qtyAfter,
              unitCost: effectiveCost,
              unitPrice: nextPrice,
              reference: adjReference.trim(),
              notes:
                adjNotes.trim() ||
                `${movementTypeLabel(adjType)} (${qtyBefore} → ${qtyAfter})`,
            })
          );
        }
      }
      if (canPrice) {
        tasks.push(
          savePosBranchPrice({
            ownerId,
            store: adjustingStore,
            productId: selectedProduct.id,
            sellingPrice: nextPrice,
          })
        );
      }

      await Promise.all(tasks);
      setAdjustingStore(null);
      onRefresh();
      onNotice(
        `Updated ${adjustingStore.name} for "${selectedProduct.name}".`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save branch adjustment.');
    } finally {
      setSavingAdjust(false);
    }
  };

  const openSettings = () => {
    setDraftUnsharedIds([...(inventorySettings.unsharedWholesaleStoreIds || [])]);
    setDraftReorder(String(inventorySettings.defaultReorderLevel ?? 5));
    setDraftOwnerPin('');
    setDraftManagerPin('');
    setShowDraftPins(false);
    setSettingsOpen(true);
  };

  const toggleWholesaleSharing = (storeId: string) => {
    // Sharing ON means storeId is NOT in draftUnsharedIds
    setDraftUnsharedIds((prev) =>
      prev.includes(storeId) ? prev.filter((id) => id !== storeId) : [...prev, storeId]
    );
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const newOwnerPin = draftOwnerPin.trim();
    const newManagerPin = draftManagerPin.trim();
    if (role === 'owner' && newOwnerPin && !isValidOverridePin(newOwnerPin)) {
      onNotice('Owner PIN must be 4 to 20 digits or characters.');
      return;
    }
    if (newManagerPin && !isValidOverridePin(newManagerPin)) {
      onNotice('Manager PIN must be 4 to 20 digits or characters.');
      return;
    }
    setSavingSettings(true);
    try {
      if (canEditWholesaleSharing) {
        await savePosInventorySettings({
          ownerId,
          unsharedWholesaleStoreIds: draftUnsharedIds,
          defaultReorderLevel: Math.max(0, Number(draftReorder) || 0),
        });
      }
      if (role === 'owner' && newOwnerPin) {
        const { hash, salt } = await hashOverridePin(newOwnerPin);
        await savePosOverridePin({ ownerId, target: 'owner', hash, salt });
      }
      if (newManagerPin) {
        const { hash, salt } = await hashOverridePin(newManagerPin);
        await savePosOverridePin({ ownerId, target: 'manager', hash, salt });
      }
      setDraftOwnerPin('');
      setDraftManagerPin('');
      setSettingsOpen(false);
      onRefresh();
      onNotice('Inventory settings saved.');
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save inventory settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleClearOverridePin = async (target: 'owner' | 'manager') => {
    setSavingSettings(true);
    try {
      await savePosOverridePin({ ownerId, target, hash: '', salt: '' });
      onRefresh();
      onNotice(target === 'owner' ? 'Owner override PIN removed.' : 'Manager override PIN removed.');
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to remove PIN.');
    } finally {
      setSavingSettings(false);
    }
  };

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
      onNotice(
        editingProd
          ? `Updated "${name.trim()}".`
          : `Added "${name.trim()}" to shared inventory.`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSavingProd(false);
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
          ? `Loaded ${added} starter products into inventory.`
          : 'Starter catalog items are already present.'
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to load starter items.');
    } finally {
      setIsSeeding(false);
    }
  };

  const scopeLabel =
    selectedStoreId !== 'all'
      ? activeStores.find((s) => s.id === selectedStoreId)?.name || 'Selected Store'
      : storeScope === 'wholesale'
      ? 'Wholesale Stores'
      : storeScope === 'retail'
      ? 'Retail Shops'
      : 'All Stores';

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            Detailed Inventory
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Viewing <span className="font-semibold text-slate-700">{scopeLabel}</span> · Click any
            product to inspect branch stock, pricing, and full transaction history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleShowCosts}
            className={`px-3 py-1.5 text-xs font-medium border rounded-md flex items-center gap-1.5 cursor-pointer transition-colors ${
              costsVisible
                ? 'bg-teal-50 text-teal-800 border-teal-300 hover:bg-teal-100'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
            title={costsVisible ? 'Hide item costs & stock value' : 'Show item costs & stock value'}
            aria-pressed={costsVisible}
          >
            {costsVisible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {costsVisible ? 'Hide Cost' : 'Show Cost'}
          </button>

          <button
            type="button"
            onClick={() =>
              exportDetailedInventoryExcel(
                scopeLabel,
                scopeStores,
                visibleRows.map((r) => r.product),
                branchPrices,
                branchInventory,
                inventorySettings.unsharedWholesaleStoreIds
              )
            }
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>

          {canEditSettings && (
            <button
              type="button"
              onClick={openSettings}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
              title="Inventory & Price-Sharing Settings"
            >
              <Settings className="w-3.5 h-3.5" />
              Settings
            </button>
          )}

          {canEditMaster && products.length === 0 && (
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
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add
            </button>
          )}
        </div>
      </div>

      {/* Wholesale / Retail / All Stores Separate Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="inline-flex items-center bg-white border border-slate-200 rounded-lg p-1 gap-1 w-fit">
          {role === 'owner' || (wholesaleStores.length > 0 && retailStores.length > 0) ? (
            <>
              <button
                type="button"
                onClick={() => handleScopeChange('all')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  storeScope === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                All Stores ({activeStores.length})
              </button>
              <button
                type="button"
                onClick={() => handleScopeChange('wholesale')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  storeScope === 'wholesale'
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Wholesale ({wholesaleStores.length})
              </button>
              <button
                type="button"
                onClick={() => handleScopeChange('retail')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  storeScope === 'retail'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Retail ({retailStores.length})
              </button>
            </>
          ) : (
            <span className="px-3 py-1 text-xs font-semibold text-slate-700">
              {storeScope === 'wholesale'
                ? `Wholesale Stores (${wholesaleStores.length})`
                : `Retail Shops (${retailStores.length})`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Store className="w-3.5 h-3.5 text-slate-400" />
          <DropdownSelect
            value={selectedStoreId}
            onChange={setSelectedStoreId}
            ariaLabel="Filter specific branch"
            options={[
              {
                value: 'all',
                label:
                  storeScope === 'wholesale'
                    ? 'All Wholesale Branches'
                    : storeScope === 'retail'
                    ? 'All Retail Shops'
                    : 'All Branches Combined',
              },
              ...(storeScope === 'wholesale'
                ? wholesaleStores
                : storeScope === 'retail'
                ? retailStores
                : activeStores
              ).map((s) => ({
                value: s.id,
                label: `${s.name} (${s.division === 'wholesale' ? 'WS' : 'Retail'})`,
              })),
            ]}
            className="px-3 py-1.5 text-xs font-medium text-slate-800 min-w-[210px]"
          />
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Catalog Items</p>
          <p className="font-display font-bold font-mono tabular-nums text-xl text-slate-900 mt-0.5">
            {fmtNum(summaryStats.totalItems)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Units Available ({scopeLabel})</p>
          <p className="font-display font-bold font-mono tabular-nums text-xl text-slate-900 mt-0.5">
            {fmtNum(summaryStats.totalUnits)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <p className="text-[11px] font-medium text-slate-500">Low / Out of Stock</p>
          <p
            className={`font-display font-bold font-mono tabular-nums text-xl mt-0.5 ${
              summaryStats.lowOrOut > 0 ? 'text-amber-600' : 'text-teal-700'
            }`}
          >
            {fmtNum(summaryStats.lowOrOut)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">
              Inventory Value {storeScope === 'retail' ? '(at WS Cost)' : '(at Cost)'}
            </p>
            <button
              type="button"
              onClick={toggleShowCosts}
              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              title={costsVisible ? 'Hide cost value' : 'Show cost value'}
              aria-label={costsVisible ? 'Hide cost value' : 'Show cost value'}
            >
              {costsVisible ? <EyeOff className="w-3.5 h-3.5 text-teal-700" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
          <p className="font-display font-bold font-mono tabular-nums text-xl text-slate-900 mt-0.5">
            {costsVisible ? (
              fmtMoney(summaryStats.stockValue, currencySymbol)
            ) : (
              <span className="tracking-widest text-slate-400">••••••</span>
            )}
          </p>
        </div>
      </div>

      {/* Search Card (matching Enerpize Products & Services screenshot layout) */}
      <form
        onSubmit={handleApplySearch}
        className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
          <span className="text-xs font-semibold text-slate-800">Search</span>
          <span className="text-[11px] text-slate-400">
            {unsharedSet.size > 0
              ? `${unsharedSet.size} wholesale branch${unsharedSet.size === 1 ? '' : 'es'} using independent pricing`
              : 'All wholesale branches share master wholesale price'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-medium text-slate-600">Search Keywords</span>
            <input
              type="text"
              value={keywordInput}
              onChange={(e) => {
                setKeywordInput(e.target.value);
                setAppliedKeyword(e.target.value);
              }}
              placeholder="Enter name, #code, or model"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-600">Category</span>
            <DropdownSelect
              value={categoryInput}
              onChange={(v) => {
                const next = v as PosCategory | 'all';
                setCategoryInput(next);
                setAppliedCategory(next);
              }}
              ariaLabel="Filter category"
              options={[
                { value: 'all', label: '[Any Category]' },
                ...POS_CATEGORIES.map((c) => ({ value: c.key, label: c.label })),
              ]}
              className="w-full px-3 py-2 text-xs text-slate-800"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-600">Brand</span>
            <DropdownSelect
              value={brandInput}
              onChange={(v) => {
                setBrandInput(v);
                setAppliedBrand(v);
              }}
              ariaLabel="Filter brand"
              searchable
              options={[
                { value: 'all', label: '[Any Brand]' },
                ...brandOptions.map((b) => ({ value: b, label: b })),
              ]}
              className="w-full px-3 py-2 text-xs text-slate-800"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end text-xs">
          <label className="space-y-1">
            <span className="font-medium text-slate-600">Status</span>
            <DropdownSelect
              value={statusInput}
              onChange={(v) => {
                const next = v as StockStatusFilter;
                setStatusInput(next);
                setAppliedStatus(next);
              }}
              ariaLabel="Filter stock status"
              options={[
                { value: 'all', label: 'All' },
                { value: 'in_stock', label: 'In Stock' },
                { value: 'low_stock', label: 'Low Stock' },
                { value: 'out_of_stock', label: 'Out of Stock' },
              ]}
              className="w-full px-3 py-2 text-xs text-slate-800"
            />
          </label>
          <label className="space-y-1">
            <span className="font-medium text-slate-600">Barcode</span>
            <input
              type="text"
              value={barcodeInput}
              onChange={(e) => {
                setBarcodeInput(e.target.value);
                setAppliedBarcode(e.target.value);
              }}
              placeholder="Scan or type barcode"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono focus:outline-none focus:border-teal-700"
            />
          </label>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              Search
            </button>
          </div>
        </div>
      </form>

      {/* Results Header & Product List */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-slate-700">Results</span>
            <span className="text-[11px] font-mono text-slate-500">
              {visibleRows.length} shown
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-slate-500">Sort:</span>
              <DropdownSelect
                value={sortKey}
                onChange={(v) => setSortKey(v as SortKey)}
                ariaLabel="Sort inventory"
                options={[
                  { value: 'name_asc', label: 'Name (A–Z)' },
                  { value: 'sku_asc', label: 'Code / SKU' },
                  { value: 'stock_desc', label: 'Stock (High → Low)' },
                  { value: 'stock_asc', label: 'Stock (Low → High)' },
                  { value: 'price_desc', label: 'Price (High → Low)' },
                ]}
                className="px-2.5 py-1 text-xs text-slate-800 min-w-[155px]"
              />
            </div>

            <div className="inline-flex border border-slate-200 rounded-md overflow-hidden bg-white text-xs">
              <button
                type="button"
                onClick={() => setItemKind('products')}
                className={`px-3 py-1 font-medium cursor-pointer ${
                  itemKind === 'products'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Products ({productCount})
              </button>
              <button
                type="button"
                onClick={() => setItemKind('services')}
                className={`px-3 py-1 font-medium border-l border-slate-200 cursor-pointer ${
                  itemKind === 'services'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Services ({serviceCount})
              </button>
            </div>
          </div>
        </div>

        {/* Clean product rows inspired by user's screenshot */}
        <div className="divide-y divide-slate-100">
          {visibleRows.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <Boxes className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">No inventory items match your filters</p>
              <p className="text-xs text-slate-500">
                Try clearing filters or click &ldquo;Add&rdquo; to create a product.
              </p>
            </div>
          ) : (
            visibleRows.map((row) => {
              const p = row.product;
              const sellText =
                row.minSell === row.maxSell
                  ? fmtMoney(row.minSell, currencySymbol)
                  : `${fmtMoney(row.minSell, currencySymbol)} – ${fmtMoney(row.maxSell, currencySymbol)}`;
              const costText =
                row.minCost === row.maxCost
                  ? fmtMoney(row.minCost, currencySymbol)
                  : `${fmtMoney(row.minCost, currencySymbol)} – ${fmtMoney(row.maxCost, currencySymbol)}`;

              return (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openProductDetail(p)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openProductDetail(p);
                    }
                  }}
                  className="w-full text-left px-4 py-3.5 hover:bg-slate-50/90 transition-colors flex flex-col md:flex-row md:items-center md:justify-between gap-3 cursor-pointer"
                >
                  {/* Name, #SKU code, Barcode */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-sm text-slate-900">{p.name}</span>
                      <span className="text-xs font-mono text-slate-400">#{p.sku}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1 font-mono text-slate-500">
                        <Barcode className="w-3.5 h-3.5 text-slate-400" />
                        {p.barcode || '—'}
                      </span>
                      <span>{getPosCategoryLabel(p.category)}</span>
                      {p.brand && <span>· {p.brand}</span>}
                      {p.compatibleModels && (
                        <span className="font-mono text-[11px] text-slate-400 truncate max-w-[320px]">
                          · {p.compatibleModels}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Stock status + X Available */}
                  <div className="flex items-center gap-6 shrink-0">
                    <div className="min-w-[140px]">
                      {row.status === 'service' ? (
                        <span className="inline-block px-2 py-0.5 text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200 rounded">
                          Service
                        </span>
                      ) : row.status === 'in_stock' ? (
                        <span className="inline-block px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                          In Stock
                        </span>
                      ) : row.status === 'low_stock' ? (
                        <span className="inline-block px-2 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 rounded">
                          Low Stock
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200 rounded">
                          Out of Stock
                        </span>
                      )}
                      {!row.isService && (
                        <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-1 font-mono tabular-nums">
                          <Package className="w-3.5 h-3.5 text-slate-400" />
                          <span>{fmtNum(row.scopedQty)} Available</span>
                        </div>
                      )}
                      {!row.isService && storeScope === 'all' && selectedStoreId === 'all' && (
                        <p className="text-[10px] font-mono text-slate-400 mt-0.5">
                          WS: {fmtNum(row.wsQty)} · RT: {fmtNum(row.rtQty)}
                        </p>
                      )}
                    </div>

                    {/* Selling Price (cart) & Cost Price (truck) */}
                    <div className="min-w-[130px] text-right space-y-1 font-mono tabular-nums text-xs">
                      <div className="inline-flex items-center justify-end gap-1.5 font-semibold text-slate-900">
                        <ShoppingCart className="w-3.5 h-3.5 text-slate-400" />
                        <span>{sellText}</span>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 text-slate-500">
                        <Truck className="w-3.5 h-3.5 text-slate-400" />
                        <span>
                          {costsVisible ? (
                            costText
                          ) : (
                            <span className="tracking-widest text-slate-400">•••••</span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleShowCosts();
                          }}
                          className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                          title={costsVisible ? 'Hide cost' : 'Show cost'}
                          aria-label={costsVisible ? 'Hide cost' : 'Show cost'}
                        >
                          {costsVisible ? (
                            <EyeOff className="w-3.5 h-3.5 text-teal-700" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 text-slate-400">
                      <MoreHorizontal className="w-4 h-4 hidden sm:block" />
                      <ChevronRight className="w-4 h-4" />
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Product Detail Drawer / Modal */}
      {selectedProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white border border-slate-200 rounded-lg max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <h2 className="font-display font-bold text-lg text-slate-900">
                    {selectedProduct.name}
                  </h2>
                  <span className="text-xs font-mono text-slate-500">#{selectedProduct.sku}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Barcode className="w-3.5 h-3.5 text-slate-400" />
                    {selectedProduct.barcode || 'No barcode'}
                  </span>
                  <span>{getPosCategoryLabel(selectedProduct.category)}</span>
                  {selectedProduct.brand && <span>· {selectedProduct.brand}</span>}
                  {selectedProduct.compatibleModels && (
                    <span className="font-mono text-slate-600">
                      · {selectedProduct.compatibleModels}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {canEditMaster && (
                  <button
                    type="button"
                    onClick={() => openEditProduct(selectedProduct)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit Product
                  </button>
                )}
                {role === 'owner' && (
                  <button
                    type="button"
                    onClick={() =>
                      onRequestConfirm({
                        title: 'Delete Shared Product',
                        description: `Delete "${selectedProduct.name}" from the master catalog across all branches?`,
                        details: [
                          { label: 'SKU', value: selectedProduct.sku },
                          { label: 'Product', value: selectedProduct.name },
                        ],
                        confirmLabel: 'Delete Product',
                        destructive: true,
                        requireConfirmText: 'DELETE',
                        onConfirm: async () => {
                          await deletePosProduct(selectedProduct.id);
                          setSelectedProductId(null);
                          onRefresh();
                          onNotice(`Deleted "${selectedProduct.name}".`);
                        },
                      })
                    }
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                    title="Delete product"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedProductId(null);
                    setAdjustingStore(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Pricing Summary Bar */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="flex items-center gap-1.5">
                  <p className="text-slate-500">Base Cost (Master)</p>
                  <button
                    type="button"
                    onClick={toggleShowCosts}
                    className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title={costsVisible ? 'Hide cost' : 'Show cost'}
                    aria-label={costsVisible ? 'Hide cost' : 'Show cost'}
                  >
                    {costsVisible ? (
                      <EyeOff className="w-3 h-3 text-teal-700" />
                    ) : (
                      <Eye className="w-3 h-3" />
                    )}
                  </button>
                </div>
                <p className="font-mono tabular-nums font-semibold text-slate-900">
                  {costsVisible ? (
                    fmtMoney(selectedProduct.baseCost, currencySymbol)
                  ) : (
                    <span className="tracking-widest text-slate-400">•••••</span>
                  )}
                </p>
              </div>
              <div>
                <p className="text-teal-800">Master Wholesale Price</p>
                <p className="font-mono tabular-nums font-semibold text-teal-800">
                  {fmtMoney(selectedProduct.wholesalePrice, currencySymbol)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Suggested Retail Price</p>
                <p className="font-mono tabular-nums font-semibold text-slate-900">
                  {fmtMoney(selectedProduct.defaultRetailPrice, currencySymbol)}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Total Stock (WS / RT)</p>
                <p className="font-mono tabular-nums font-semibold text-slate-900">
                  {fmtNum(
                    wholesaleStores.reduce(
                      (s, st) => s + (invByStoreProd.get(`${st.id}__${selectedProduct.id}`)?.qty ?? 0),
                      0
                    )
                  )}{' '}
                  /{' '}
                  {fmtNum(
                    retailStores.reduce(
                      (s, st) => s + (invByStoreProd.get(`${st.id}__${selectedProduct.id}`)?.qty ?? 0),
                      0
                    )
                  )}
                </p>
              </div>
            </div>

            {/* Sub-tabs & division filter */}
            <div className="px-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setDetailTab('stores');
                    setAdjustingStore(null);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 cursor-pointer ${
                    detailTab === 'stores'
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Store className="w-3.5 h-3.5" />
                  Stock by Store ({detailStoresList.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDetailTab('transactions');
                    setAdjustingStore(null);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 cursor-pointer ${
                    detailTab === 'transactions'
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  Transactions ({selectedProductTransactions.length})
                </button>
              </div>

              <div className="flex items-center gap-2 py-2 sm:py-0">
                <div className="inline-flex border border-slate-200 rounded overflow-hidden text-[11px] bg-white">
                  {(['all', 'wholesale', 'retail'] as StoreViewScope[]).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => setDetailStoreScope(sc)}
                      className={`px-2.5 py-1 font-medium cursor-pointer ${
                        sc !== 'all' ? 'border-l border-slate-200' : ''
                      } ${
                        detailStoreScope === sc
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {sc === 'all' ? 'All' : sc === 'wholesale' ? 'Wholesale' : 'Retail'}
                    </button>
                  ))}
                </div>

                {detailTab === 'transactions' && (
                  <DropdownSelect
                    value={txTypeFilter}
                    onChange={(v) => setTxTypeFilter(v as TxTypeFilter)}
                    ariaLabel="Filter transaction type"
                    options={[
                      { value: 'all', label: 'All Types' },
                      { value: 'sales', label: 'POS Sales' },
                      { value: 'movements', label: 'Stock Adjustments' },
                    ]}
                    className="px-2 py-1 text-[11px] text-slate-800 min-w-[130px]"
                  />
                )}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {detailTab === 'stores' && (
                <>
                  {adjustingStore && (
                    <form
                      onSubmit={handleSaveStoreAdjust}
                      className="p-4 bg-teal-50/50 border border-teal-200 rounded-lg space-y-3 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="font-semibold text-slate-900">
                            Update {adjustingStore.name}{' '}
                            <span className="text-slate-500 font-normal">
                              ({adjustingStore.division === 'wholesale' ? 'Wholesale' : 'Retail'})
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Changes to stock quantity are recorded automatically in this product&apos;s Transactions history.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAdjustingStore(null)}
                          className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">New Stock Qty</span>
                          <input
                            type="number"
                            step="1"
                            value={adjQty}
                            onChange={(e) => setAdjQty(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono tabular-nums"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">Reason / Type</span>
                          <DropdownSelect
                            value={adjType}
                            onChange={(v) => setAdjType(v as PosStockMovementType)}
                            ariaLabel="Movement type"
                            options={[
                              { value: 'restock', label: 'Restock / Stock In' },
                              { value: 'adjustment', label: 'Manual Adjustment' },
                              { value: 'opening', label: 'Opening Stock' },
                              { value: 'return', label: 'Customer Return' },
                            ]}
                            className="w-full px-2.5 py-1.5 text-xs bg-white text-slate-800"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">Low-Stock Alert</span>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={adjReorder}
                            onChange={(e) => setAdjReorder(e.target.value)}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono tabular-nums"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">Shelf / Bin</span>
                          <input
                            type="text"
                            value={adjShelf}
                            onChange={(e) => setAdjShelf(e.target.value)}
                            placeholder="e.g. Rack A3"
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {canEditStoreSellingPrice(adjustingStore) ? (
                          <label className="space-y-1">
                            <span className="font-semibold text-teal-800">
                              {adjustingStore.division === 'retail'
                                ? `Retail Selling Price (${currencySymbol})`
                                : `Independent WS Price (${currencySymbol})`}
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={adjSellPrice}
                              onChange={(e) => setAdjSellPrice(e.target.value)}
                              className="w-full px-2.5 py-1.5 bg-white border border-teal-400 rounded font-mono tabular-nums font-semibold"
                            />
                          </label>
                        ) : (
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 pt-4">
                            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>
                              Uses shared master wholesale price ({fmtMoney(selectedProduct.wholesalePrice, currencySymbol)}).
                            </span>
                          </div>
                        )}
                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">Reference (Optional)</span>
                          <input
                            type="text"
                            value={adjReference}
                            onChange={(e) => setAdjReference(e.target.value)}
                            placeholder="e.g. GRV-104 / Transfer"
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="font-medium text-slate-700">Note (Optional)</span>
                          <input
                            type="text"
                            value={adjNotes}
                            onChange={(e) => setAdjNotes(e.target.value)}
                            placeholder="Reason for adjustment"
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                          />
                        </label>
                      </div>

                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setAdjustingStore(null)}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingAdjust}
                          className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded cursor-pointer disabled:opacity-60"
                        >
                          {savingAdjust ? 'Saving…' : 'Save Update'}
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                            <th className="py-2.5 px-3">Store / Branch</th>
                            <th className="py-2.5 px-3">Division</th>
                            <th className="py-2.5 px-3">Pricing Mode</th>
                            <th className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={toggleShowCosts}
                                className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                                title={costsVisible ? 'Hide cost' : 'Show cost'}
                              >
                                <span>Cost</span>
                                {costsVisible ? (
                                  <EyeOff className="w-3 h-3 text-teal-700" />
                                ) : (
                                  <Eye className="w-3 h-3 text-slate-400" />
                                )}
                              </button>
                            </th>
                            <th className="py-2.5 px-3 text-right">Sell Price</th>
                            <th className="py-2.5 px-3 text-right">Stock Qty</th>
                            <th className="py-2.5 px-3 text-right">Reorder</th>
                            <th className="py-2.5 px-3">Shelf</th>
                            <th className="py-2.5 px-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {detailStoresList.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="py-8 text-center text-slate-500">
                                No branches in this view.
                              </td>
                            </tr>
                          ) : (
                            detailStoresList.map((s) => {
                              const inv = invByStoreProd.get(`${s.id}__${selectedProduct.id}`);
                              const bp = priceByStoreProd.get(`${s.id}__${selectedProduct.id}`);
                              const res = resolveBranchPricing(selectedProduct, s.division, bp, {
                                storeId: s.id,
                                unsharedWholesaleStoreIds:
                                  inventorySettings.unsharedWholesaleStoreIds,
                              });
                              const qty = inv?.qty ?? 0;
                              const reorder =
                                inv?.reorderLevel ?? inventorySettings.defaultReorderLevel ?? 5;
                              const isLow =
                                selectedProduct.category !== 'repair_service' && qty <= reorder;
                              const canPrice = canEditStoreSellingPrice(s);
                              return (
                                <tr key={s.id} className="hover:bg-slate-50/70">
                                  <td className="py-2.5 px-3 font-semibold text-slate-900">
                                    {s.name}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <span
                                      className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded border ${
                                        s.division === 'wholesale'
                                          ? 'bg-teal-50 text-teal-800 border-teal-200'
                                          : 'bg-amber-50 text-amber-800 border-amber-200'
                                      }`}
                                    >
                                      {s.division === 'wholesale' ? 'Wholesale' : 'Retail'}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 text-[11px] text-slate-600">
                                    {res.priceMode === 'shared_wholesale' && 'Shared Wholesale'}
                                    {res.priceMode === 'independent_wholesale' &&
                                      'Independent WS Price'}
                                    {res.priceMode === 'custom_retail' && 'Custom Retail'}
                                    {res.priceMode === 'default_retail' && 'Suggested Retail'}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                                    {costsVisible ? (
                                      fmtMoney(res.effectiveCost, currencySymbol)
                                    ) : (
                                      <span className="tracking-widest text-slate-400">•••••</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                                    {fmtMoney(res.effectiveSellPrice, currencySymbol)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                                    {selectedProduct.category === 'repair_service' ? (
                                      <span className="text-slate-400">—</span>
                                    ) : (
                                      <span
                                        className={`font-semibold ${
                                          qty <= 0
                                            ? 'text-red-600'
                                            : isLow
                                            ? 'text-amber-600'
                                            : 'text-slate-900'
                                        }`}
                                      >
                                        {fmtNum(qty)}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                                    {selectedProduct.category === 'repair_service'
                                      ? '—'
                                      : fmtNum(reorder)}
                                  </td>
                                  <td className="py-2.5 px-3 text-slate-500">
                                    {inv?.shelfLocation || '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-right">
                                    {(canEditStock || canPrice) && (
                                      <button
                                        type="button"
                                        onClick={() => openAdjustForStore(selectedProduct, s)}
                                        className="px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                                      >
                                        {canPrice ? 'Stock / Price' : 'Adjust Stock'}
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
                </>
              )}

              {detailTab === 'transactions' && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <th className="py-2.5 px-3">Date</th>
                          <th className="py-2.5 px-3">Type</th>
                          <th className="py-2.5 px-3">Store</th>
                          <th className="py-2.5 px-3">Reference</th>
                          <th className="py-2.5 px-3">Customer / Details</th>
                          <th className="py-2.5 px-3 text-right">Qty</th>
                          <th className="py-2.5 px-3 text-right">Before → After</th>
                          <th className="py-2.5 px-3 text-right">Unit Price</th>
                          <th className="py-2.5 px-3 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedProductTransactions.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="py-10 text-center text-slate-500">
                              No transactions or stock movements recorded for this product yet.
                            </td>
                          </tr>
                        ) : (
                          selectedProductTransactions.map((tx) => (
                            <tr
                              key={tx.id}
                              className={`hover:bg-slate-50/70 ${tx.voided ? 'opacity-60' : ''}`}
                            >
                              <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                                {tx.dateIso}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border ${
                                    tx.voided
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : tx.kind === 'sale'
                                      ? 'bg-slate-100 text-slate-800 border-slate-200'
                                      : tx.qtyChange >= 0
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-amber-50 text-amber-700 border-amber-200'
                                  }`}
                                >
                                  {tx.qtyChange >= 0 ? (
                                    <ArrowUpRight className="w-3 h-3" />
                                  ) : (
                                    <ArrowDownRight className="w-3 h-3" />
                                  )}
                                  {tx.badge}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span className="font-medium text-slate-800">{tx.storeName}</span>
                                <span className="block text-[10px] text-slate-400">
                                  {tx.division === 'wholesale' ? 'Wholesale' : 'Retail'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                                {tx.reference}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 max-w-[240px] truncate">
                                {tx.partyOrNote}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                  tx.qtyChange >= 0 ? 'text-emerald-700' : 'text-red-600'
                                }`}
                              >
                                {tx.qtyChange > 0 ? `+${fmtNum(tx.qtyChange)}` : fmtNum(tx.qtyChange)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                {tx.qtyBefore !== undefined && tx.qtyAfter !== undefined
                                  ? `${fmtNum(tx.qtyBefore)} → ${fmtNum(tx.qtyAfter)}`
                                  : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {tx.unitPrice > 0 ? fmtMoney(tx.unitPrice, currencySymbol) : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {tx.kind === 'movement' && tx.unitCost > 0 && !costsVisible ? (
                                  <span className="tracking-widest text-slate-400 font-normal">•••••</span>
                                ) : tx.totalValue > 0 ? (
                                  fmtMoney(tx.totalValue, currencySymbol)
                                ) : (
                                  '—'
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Inventory & Wholesale Price-Sharing Settings Modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-lg max-w-lg w-full overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-teal-700" />
                <h3 className="font-display font-semibold text-base text-slate-900">
                  Inventory &amp; Price-Sharing Settings
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              {canEditWholesaleSharing && (
                <>
                  <div className="space-y-2">
                    <p className="font-semibold text-slate-900">Wholesale Branch Price Sharing</p>
                    <p className="text-slate-500">
                      Choose which wholesale branches share the master wholesale selling price.
                      Unchecked wholesale branches can set their own independent selling price per product.
                    </p>

                    <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
                      {wholesaleStores.length === 0 ? (
                        <p className="p-3 text-slate-500">No wholesale branches configured yet.</p>
                      ) : (
                        wholesaleStores.map((s) => {
                          const isShared = !draftUnsharedIds.includes(s.id);
                          return (
                            <label
                              key={s.id}
                              className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900">{s.name}</p>
                                <p className="text-[11px] text-slate-500">
                                  {isShared
                                    ? 'Shares master wholesale selling price'
                                    : 'Independent selling price (not shared)'}
                                </p>
                              </div>
                              <input
                                type="checkbox"
                                checked={isShared}
                                onChange={() => toggleWholesaleSharing(s.id)}
                                className="w-4 h-4 accent-teal-700 cursor-pointer shrink-0"
                              />
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-100">
                    <p className="font-semibold text-slate-900">Retail Shops (Independent Pricing)</p>
                    <p className="text-slate-500">
                      Retail shops always use the shared master wholesale price as their cost and set
                      their own selling prices independently.
                    </p>
                    {retailStores.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {retailStores.map((s) => (
                          <span
                            key={s.id}
                            className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded"
                          >
                            {s.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <label className="block space-y-1 pt-2 border-t border-slate-100">
                    <span className="font-semibold text-slate-900">Default Low-Stock Reorder Level</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={draftReorder}
                      onChange={(e) => setDraftReorder(e.target.value)}
                      className="w-32 px-2.5 py-1.5 border border-slate-300 rounded font-mono tabular-nums"
                    />
                  </label>
                </>
              )}

              {/* Sales Screen Est. Cost / Profit Override PIN */}
              <div className={`space-y-3 ${canEditWholesaleSharing ? 'pt-3 border-t border-slate-100' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-teal-700" />
                    <p className="font-semibold text-slate-900">
                      Sales Screen Cost / Profit Override PIN
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDraftPins((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showDraftPins ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    <span>{showDraftPins ? 'Hide' : 'Show'}</span>
                  </button>
                </div>
                <p className="text-slate-500">
                  Required on the POS Register sales screen to unlock Est. Cost / Profit. PINs are stored securely as salted hashes — leave blank to keep the existing PIN.
                </p>

                {role === 'owner' && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-700">Owner PIN</span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                            inventorySettings.ownerPinHash
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-50 text-slate-500 border-slate-200'
                          }`}
                        >
                          {inventorySettings.ownerPinHash ? 'Configured' : 'Not set'}
                        </span>
                        {inventorySettings.ownerPinHash && (
                          <button
                            type="button"
                            disabled={savingSettings}
                            onClick={() => handleClearOverridePin('owner')}
                            className="text-[11px] text-red-600 hover:underline cursor-pointer disabled:opacity-50"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type={showDraftPins ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="new-password"
                      value={draftOwnerPin}
                      onChange={(e) => setDraftOwnerPin(e.target.value)}
                      placeholder={
                        inventorySettings.ownerPinHash
                          ? 'Enter new 4–20 digit PIN to replace'
                          : 'Set 4–20 digit Owner PIN'
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono tracking-wider"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-700">Manager PIN</span>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                          inventorySettings.managerPinHash
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-50 text-slate-500 border-slate-200'
                        }`}
                      >
                        {inventorySettings.managerPinHash ? 'Configured' : 'Not set'}
                      </span>
                      {inventorySettings.managerPinHash && (
                        <button
                          type="button"
                          disabled={savingSettings}
                          onClick={() => handleClearOverridePin('manager')}
                          className="text-[11px] text-red-600 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type={showDraftPins ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="new-password"
                    value={draftManagerPin}
                    onChange={(e) => setDraftManagerPin(e.target.value)}
                    placeholder={
                      inventorySettings.managerPinHash
                        ? 'Enter new 4–20 digit PIN to replace'
                        : 'Set 4–20 digit Manager PIN'
                    }
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono tracking-wider"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSettings}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
              >
                {savingSettings ? 'Saving…' : 'Save Settings'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Master Product Modal */}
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
                  <span className="font-medium text-slate-700">SKU / Code *</span>
                  <input
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="3832000005634"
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
                  placeholder="Honor X5DS / X5D Plus ORG LCD with Digitizer"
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
                    placeholder="Samsung, Honor, iPhone…"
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
                Wholesale Price is shared by participating Wholesale branches (configurable in
                Inventory Settings) and automatically becomes the Cost Price for every Retail shop.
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
    </div>
  );
}
