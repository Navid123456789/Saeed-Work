import { useEffect, useMemo, useState } from 'react';
import {
  ClipboardList,
  Eye,
  EyeOff,
  Package,
  Receipt,
  ShoppingCart,
  Store,
  Users,
  Wrench,
} from 'lucide-react';
import { PendingConfirmation, StoreDoc, UserRole } from '../types/ledger';
import {
  PosBranchInventoryDoc,
  PosBranchPriceDoc,
  PosCustomModelDoc,
  PosCustomerDoc,
  PosInventorySettingsDoc,
  PosProductDoc,
  PosRepairDoc,
  PosSaleDoc,
} from '../types/pos';
import { DropdownSelect } from './DropdownSelect';
import { PosRegisterCartSeed, PosRegisterTab } from './PosRegisterTab';
import { PosCatalogTab } from './PosCatalogTab';
import { PosRepairsTab } from './PosRepairsTab';
import { PosCustomersTab } from './PosCustomersTab';
import { PosSalesTab } from './PosSalesTab';

type PosTab = 'register' | 'catalog' | 'repairs' | 'customers' | 'sales';

interface PosViewProps {
  role: UserRole;
  stores: StoreDoc[];
  ownerId: string;
  businessName: string;
  currencySymbol: string;
  canAccessPos: boolean;
  canAccessCatalog: boolean;
  canAccessRepairs: boolean;
  canEdit: boolean;
  products: PosProductDoc[];
  branchPrices: PosBranchPriceDoc[];
  branchInventory: PosBranchInventoryDoc[];
  customers: PosCustomerDoc[];
  sales: PosSaleDoc[];
  repairs: PosRepairDoc[];
  customModels: PosCustomModelDoc[];
  inventorySettings?: PosInventorySettingsDoc;
  showCosts?: boolean;
  onToggleShowCosts?: () => void;
  onRefresh: () => void;
  onNotice: (msg: string) => void;
  onRequestConfirm: (c: PendingConfirmation | null) => void;
}

export function PosView({
  role,
  stores,
  ownerId,
  businessName,
  currencySymbol,
  canAccessPos,
  canAccessCatalog,
  canAccessRepairs,
  canEdit,
  products,
  branchPrices,
  branchInventory,
  customers,
  sales,
  repairs,
  customModels,
  inventorySettings,
  showCosts: controlledShowCosts,
  onToggleShowCosts,
  onRefresh,
  onNotice,
  onRequestConfirm,
}: PosViewProps) {
  const [localShowCosts, setLocalShowCosts] = useState(false);
  const showCosts = controlledShowCosts !== undefined ? controlledShowCosts : localShowCosts;
  const toggleShowCosts =
    onToggleShowCosts || (() => setLocalShowCosts((v) => !v));
  const unsharedWholesaleStoreIds = inventorySettings?.unsharedWholesaleStoreIds || [];
  const activeStores = useMemo(
    () => stores.filter((s) => s.active !== false),
    [stores]
  );
  const [selectedStoreId, setSelectedStoreId] = useState<string>(
    activeStores[0]?.id || stores[0]?.id || ''
  );

  useEffect(() => {
    const list = activeStores.length > 0 ? activeStores : stores;
    if (list.length > 0 && !list.some((s) => s.id === selectedStoreId)) {
      setSelectedStoreId(list[0].id);
    }
  }, [activeStores, stores, selectedStoreId]);

  const tabs = useMemo(() => {
    const list: Array<{ id: PosTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [];
    if (canAccessPos) list.push({ id: 'register', label: 'Register', icon: ShoppingCart });
    if (canAccessCatalog || canAccessPos) {
      list.push({ id: 'catalog', label: 'Products & Pricing', icon: Package });
    }
    if (canAccessRepairs) list.push({ id: 'repairs', label: 'Repairs', icon: Wrench });
    if (canAccessPos || canAccessRepairs) {
      list.push({ id: 'customers', label: 'Customers', icon: Users });
    }
    if (canAccessPos) list.push({ id: 'sales', label: 'Sales History', icon: Receipt });
    return list;
  }, [canAccessPos, canAccessCatalog, canAccessRepairs]);

  const [activeTab, setActiveTab] = useState<PosTab>(tabs[0]?.id || 'register');
  const [cartSeed, setCartSeed] = useState<PosRegisterCartSeed | null>(null);

  const safeTab: PosTab = tabs.some((t) => t.id === activeTab)
    ? activeTab
    : tabs[0]?.id || 'register';

  const currentStore =
    (activeStores.length > 0 ? activeStores : stores).find((s) => s.id === selectedStoreId) ||
    activeStores[0] ||
    stores[0] ||
    null;

  const branchCustomers = useMemo(
    () => (currentStore ? customers.filter((c) => c.storeId === currentStore.id) : []),
    [customers, currentStore]
  );

  const branchSales = useMemo(
    () => (currentStore ? sales.filter((s) => s.storeId === currentStore.id) : []),
    [sales, currentStore]
  );

  const branchRepairs = useMemo(
    () => (currentStore ? repairs.filter((r) => r.storeId === currentStore.id) : []),
    [repairs, currentStore]
  );

  if (!currentStore) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-2">
        <Store className="w-8 h-8 text-slate-300 mx-auto" />
        <h2 className="font-display font-semibold text-lg text-slate-900">
          No Branches Available
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Add a Wholesale branch or Retail shop under Stores &amp; Shops before opening the Point of Sale register.
        </p>
      </div>
    );
  }

  const handleSendRepairToPos = (repair: PosRepairDoc) => {
    const amountDue = repair.balanceDue > 0 ? repair.balanceDue : repair.totalPrice;
    setCartSeed({
      key: `${repair.id}-${Date.now()}`,
      linkedRepairId: repair.id,
      customerId: repair.customerId,
      customerName: repair.customerName,
      customerPhone: repair.customerPhone,
      notes: `Repair ticket ${repair.ticketNo}`,
      item: {
        productId: `repair_${repair.id}`,
        sku: repair.ticketNo,
        name: `Repair: ${repair.brand} ${repair.modelName}${repair.modelCode ? ` (${repair.modelCode})` : ''} — ${repair.faultCategory}`,
        category: 'repair_service',
        qty: 1,
        costPrice: repair.partsCost,
        unitPrice: amountDue,
        lineTotal: amountDue,
      },
    });
    setActiveTab('register');
    onNotice(`Loaded ticket ${repair.ticketNo} into POS Register.`);
  };

  const todayIso = new Date().toISOString().slice(0, 10);
  const todayRevenue = branchSales
    .filter((s) => s.dateIso === todayIso && s.status !== 'voided')
    .reduce((sum, s) => sum + s.totalAmount, 0);
  const openRepairsCount = branchRepairs.filter(
    (r) => r.status !== 'collected' && r.status !== 'cancelled'
  ).length;

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            Point of Sale &amp; Repairs
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {currentStore.division === 'wholesale'
              ? unsharedWholesaleStoreIds.includes(currentStore.id)
                ? 'Wholesale Branch · Independent branch pricing enabled in Inventory Settings'
                : 'Wholesale Branch · Shared wholesale pricing across participating wholesale branches'
              : 'Retail Shop · Cost automatically equals wholesale price, custom retail pricing enabled'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden sm:flex items-center gap-4 text-xs border-r border-slate-200 pr-4">
            <div>
              <span className="text-slate-500">Today Sales </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {currencySymbol}
                {todayRevenue.toLocaleString('en-ZA', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Open Repairs </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {openRepairsCount}
              </span>
            </div>
          </div>

          {safeTab !== 'register' && (
            <button
              type="button"
              onClick={toggleShowCosts}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
              title={showCosts ? 'Hide item cost' : 'Show item cost'}
              aria-label={showCosts ? 'Hide item cost' : 'Show item cost'}
            >
              {showCosts ? (
                <EyeOff className="w-3.5 h-3.5 text-teal-700" />
              ) : (
                <Eye className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>{showCosts ? 'Hide Cost' : 'Show Cost'}</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Branch:</span>
            <DropdownSelect
              value={currentStore.id}
              onChange={setSelectedStoreId}
              ariaLabel="Active POS branch"
              options={(activeStores.length > 0 ? activeStores : stores).map((s) => ({
                value: s.id,
                label: `${s.name} (${s.division === 'wholesale' ? 'WS' : 'Retail'})`,
              }))}
              className="px-3 py-1.5 text-xs font-medium text-slate-900 min-w-[200px]"
            />
          </div>
        </div>
      </div>

      {/* Tabs */}
      {tabs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center text-xs text-slate-500">
          <ClipboardList className="w-7 h-7 text-slate-300 mx-auto mb-2" />
          No POS tabs are assigned to your account.
        </div>
      ) : (
        <>
          <div className="border-b border-slate-200 flex items-center gap-1 overflow-x-auto no-print">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = safeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-4 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                  {tab.id === 'repairs' && openRepairsCount > 0 && (
                    <span className="font-mono text-[10px] text-slate-500">
                      ({openRepairsCount})
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {safeTab === 'register' && (
            <PosRegisterTab
              store={currentStore}
              ownerId={ownerId}
              role={role}
              businessName={businessName}
              currencySymbol={currencySymbol}
              canEdit={canEdit && canAccessPos}
              products={products}
              branchPrices={branchPrices}
              branchInventory={branchInventory}
              branchCustomers={branchCustomers}
              cartSeed={cartSeed}
              unsharedWholesaleStoreIds={unsharedWholesaleStoreIds}
              inventorySettings={inventorySettings}
              onClearCartSeed={() => setCartSeed(null)}
              onSaleCompleted={() => {
                // onRefresh called inside PosRegisterTab
              }}
              onRefresh={onRefresh}
              onNotice={onNotice}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {safeTab === 'catalog' && (
            <PosCatalogTab
              store={currentStore}
              ownerId={ownerId}
              role={role}
              currencySymbol={currencySymbol}
              canEditCatalog={canEdit && canAccessCatalog}
              products={products}
              branchPrices={branchPrices}
              branchInventory={branchInventory}
              unsharedWholesaleStoreIds={unsharedWholesaleStoreIds}
              showCosts={showCosts}
              onToggleShowCosts={toggleShowCosts}
              onRefresh={onRefresh}
              onNotice={onNotice}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {safeTab === 'repairs' && (
            <PosRepairsTab
              store={currentStore}
              ownerId={ownerId}
              businessName={businessName}
              role={role}
              currencySymbol={currencySymbol}
              canEdit={canEdit && canAccessRepairs}
              canCheckout={canEdit && canAccessPos}
              repairs={branchRepairs}
              customModels={customModels}
              branchCustomers={branchCustomers}
              onSendToPosCheckout={handleSendRepairToPos}
              onRefresh={onRefresh}
              onNotice={onNotice}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {safeTab === 'customers' && (
            <PosCustomersTab
              store={currentStore}
              ownerId={ownerId}
              role={role}
              currencySymbol={currencySymbol}
              canEdit={canEdit && (canAccessPos || canAccessRepairs)}
              customers={branchCustomers}
              repairs={branchRepairs}
              onRefresh={onRefresh}
              onNotice={onNotice}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {safeTab === 'sales' && (
            <PosSalesTab
              store={currentStore}
              businessName={businessName}
              role={role}
              currencySymbol={currencySymbol}
              sales={branchSales}
              showCosts={showCosts}
              onToggleShowCosts={toggleShowCosts}
              onRefresh={onRefresh}
              onNotice={onNotice}
              onRequestConfirm={onRequestConfirm}
            />
          )}
        </>
      )}
    </div>
  );
}
