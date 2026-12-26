/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowLeftRight,
  BarChart3,
  Boxes,
  CalendarDays,
  Clock,
  CreditCard,
  FileCheck2,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Repeat2,
  Shield,
  ShoppingCart,
  Smartphone,
  Store,
  TrendingUp,
  Truck,
  Upload,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { googleSignIn, initAuth, logout, staffSignIn } from './lib/firebaseAuth';
import {
  ensureUserProfile,
  ensureWorkspaceConfig,
  loadAllUsers,
  loadDailySheetRows,
  loadDailySheetSummaries,
  loadImportHistory,
  loadLedgerEntries,
  loadPiRecEntries,
  loadRmbAgents,
  loadRmbLedgerEntries,
  loadRoleInvites,
  loadStores,
  loadSuppliers,
  loadWarehouseEntries,
} from './lib/firestoreStore';
import {
  DEFAULT_INVENTORY_SETTINGS,
  loadPosBranchInventory,
  loadPosBranchPrices,
  loadPosCustomModels,
  loadPosCustomers,
  loadPosInventorySettings,
  loadPosProducts,
  loadPosRepairs,
  loadPosSales,
  loadPosStockMovements,
} from './lib/posStore';
import {
  PosBranchInventoryDoc,
  PosBranchPriceDoc,
  PosCustomModelDoc,
  PosCustomerDoc,
  PosInventorySettingsDoc,
  PosProductDoc,
  PosRepairDoc,
  PosSaleDoc,
  PosStockMovementDoc,
} from './types/pos';
import {
  DailySheetRowDoc,
  DailySheetSummaryDoc,
  EntryCategory,
  ImportBatchDoc,
  NormalizedRecord,
  PendingConfirmation,
  PiRecEntryDoc,
  RecordCategory,
  RmbAgentDoc,
  RmbLedgerEntryDoc,
  RoleInviteDoc,
  StaffFeatureKey,
  StoreDoc,
  SupplierDoc,
  UserProfileDoc,
  UserRole,
  WarehouseEntryDoc,
  WorkspaceConfigDoc,
} from './types/ledger';
import {
  canRoleAccessFeature,
  canRoleEditCategory,
  canRoleViewAllEmployees,
  canRoleViewEmployees,
  getEffectiveEmployeeScope,
  getEffectiveFeatures,
} from './lib/permissions';
import { SignedOutLanding } from './components/SignedOutLanding';
import { OverviewDashboard } from './components/OverviewDashboard';
import { LedgerTableView } from './components/LedgerTableView';
import { MonthlyReportsView } from './components/MonthlyReportsView';
import { StoresView } from './components/StoresView';
import { ImportWizardView } from './components/ImportWizardView';
import { AccessControlView } from './components/AccessControlView';
import { NewEntryModal } from './components/NewEntryModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { PWAInstallButton } from './components/PWAInstallButton';
import { DailySheetView } from './components/DailySheetView';
import { RmbExchangeView } from './components/RmbExchangeView';
import { EmployeeLedgerView } from './components/EmployeeLedgerView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { DropdownSelect } from './components/DropdownSelect';
import { SuppliersView } from './components/SuppliersView';
import { WarehouseView } from './components/WarehouseView';
import { PiRecView } from './components/PiRecView';
import { PosView } from './components/PosView';
import { InventoryView } from './components/InventoryView';

type NavView =
  | 'overview'
  | 'pos'
  | 'inventory'
  | 'daily_sheet'
  | 'sales'
  | 'purchases'
  | 'transactions'
  | 'payments'
  | 'rmb_exchange'
  | 'suppliers'
  | 'pi_rec'
  | 'warehouse'
  | 'employees'
  | 'reports'
  | 'stores'
  | 'import'
  | 'access';

export default function App() {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [config, setConfig] = useState<WorkspaceConfigDoc | null>(null);
  const [users, setUsers] = useState<UserProfileDoc[]>([]);
  const [invites, setInvites] = useState<RoleInviteDoc[]>([]);
  const [stores, setStores] = useState<StoreDoc[]>([]);
  const [records, setRecords] = useState<NormalizedRecord[]>([]);
  const [dailyRows, setDailyRows] = useState<DailySheetRowDoc[]>([]);
  const [dailySummaries, setDailySummaries] = useState<DailySheetSummaryDoc[]>([]);
  const [rmbEntries, setRmbEntries] = useState<RmbLedgerEntryDoc[]>([]);
  const [rmbAgents, setRmbAgents] = useState<RmbAgentDoc[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDoc[]>([]);
  const [piRecEntries, setPiRecEntries] = useState<PiRecEntryDoc[]>([]);
  const [piRecInitialSupplier, setPiRecInitialSupplier] = useState<string>('');
  const [warehouseEntries, setWarehouseEntries] = useState<WarehouseEntryDoc[]>([]);
  const [posProducts, setPosProducts] = useState<PosProductDoc[]>([]);
  const [posBranchPrices, setPosBranchPrices] = useState<PosBranchPriceDoc[]>([]);
  const [posBranchInventory, setPosBranchInventory] = useState<PosBranchInventoryDoc[]>([]);
  const [posCustomers, setPosCustomers] = useState<PosCustomerDoc[]>([]);
  const [posSales, setPosSales] = useState<PosSaleDoc[]>([]);
  const [posRepairs, setPosRepairs] = useState<PosRepairDoc[]>([]);
  const [posCustomModels, setPosCustomModels] = useState<PosCustomModelDoc[]>([]);
  const [posStockMovements, setPosStockMovements] = useState<PosStockMovementDoc[]>([]);
  const [posInventorySettings, setPosInventorySettings] = useState<PosInventorySettingsDoc>(
    DEFAULT_INVENTORY_SETTINGS
  );
  const [importHistory, setImportHistory] = useState<ImportBatchDoc[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const [activeRoleOverride, setActiveRoleOverride] = useState<UserRole | null>(null);
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [activeView, setActiveView] = useState<NavView>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toastNotice, setToastNotice] = useState<string | null>(null);
  const [showCosts, setShowCosts] = useState(false);

  const [newEntryOpen, setNewEntryOpen] = useState(false);
  const [newEntryCategory, setNewEntryCategory] = useState<RecordCategory>('sales');
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);

  const loadWorkspaceData = useCallback(async (signedInUser: User) => {
    setIsLoadingData(true);
    setDataError(null);
    try {
      const userProfile = await ensureUserProfile(signedInUser);
      setProfile(userProfile);

      if (userProfile.role === 'pending' || (userProfile.role === 'staff' && userProfile.active === false)) {
        setConfig(null);
        setStores([]);
        setRecords([]);
        setDailyRows([]);
        setDailySummaries([]);
        setRmbEntries([]);
        setRmbAgents([]);
        setSuppliers([]);
        setPiRecEntries([]);
        setWarehouseEntries([]);
        setPosProducts([]);
        setPosBranchPrices([]);
        setPosBranchInventory([]);
        setPosCustomers([]);
        setPosSales([]);
        setPosRepairs([]);
        setPosCustomModels([]);
        setPosStockMovements([]);
        setPosInventorySettings(DEFAULT_INVENTORY_SETTINGS);
        setUsers([]);
        setInvites([]);
        setImportHistory([]);
        return;
      }

      const isOwner = userProfile.role === 'owner';
      const isStaff = userProfile.role === 'staff';
      const assignedIds = userProfile.assignedStores || [];
      const effectiveFeats = getEffectiveFeatures(userProfile);
      const effectiveEmpScope = getEffectiveEmployeeScope(userProfile);
      const canUseRmb =
        isOwner ||
        userProfile.role === 'wholesale_manager' ||
        (isStaff && effectiveFeats.includes('rmb_exchange'));
      const canUseWarehouse =
        isOwner ||
        userProfile.role === 'wholesale_manager' ||
        (isStaff && effectiveFeats.includes('warehouse'));
      const canLoadDaily =
        !isStaff ||
        effectiveFeats.includes('daily_sheet') ||
        effectiveFeats.includes('reports');
      const canLoadSuppliers =
        !isStaff ||
        effectiveFeats.includes('suppliers') ||
        effectiveFeats.includes('purchases') ||
        effectiveFeats.includes('rmb_exchange') ||
        effectiveFeats.includes('warehouse');
      const [
        wsConfig,
        loadedStores,
        loadedEntries,
        loadedDaily,
        loadedSummaries,
        loadedSuppliers,
      ] = await Promise.all([
        ensureWorkspaceConfig(signedInUser, isOwner),
        loadStores(userProfile.role, assignedIds),
        loadLedgerEntries(
          userProfile.role,
          1500,
          assignedIds,
          isStaff
            ? {
                uid: signedInUser.uid,
                allowedFeatures: effectiveFeats,
                employeeScope: effectiveEmpScope,
                linkedEmployeeName: userProfile.linkedEmployeeName,
              }
            : undefined
        ),
        canLoadDaily
          ? loadDailySheetRows(userProfile.role, 1000, assignedIds)
          : Promise.resolve([]),
        canLoadDaily
          ? loadDailySheetSummaries(userProfile.role, assignedIds)
          : Promise.resolve([]),
        canLoadSuppliers ? loadSuppliers() : Promise.resolve([]),
      ]);

      setConfig(wsConfig);
      setStores(loadedStores);
      setRecords(loadedEntries);
      setDailyRows(loadedDaily);
      setDailySummaries(loadedSummaries);
      setSuppliers(loadedSuppliers);

      if (canUseRmb) {
        const [loadedRmb, loadedAgents] = await Promise.all([
          loadRmbLedgerEntries(),
          loadRmbAgents(),
        ]);
        setRmbEntries(loadedRmb);
        setRmbAgents(loadedAgents);
      } else {
        setRmbEntries([]);
        setRmbAgents([]);
      }

      if (canUseWarehouse) {
        const loadedWarehouse = await loadWarehouseEntries();
        setWarehouseEntries(loadedWarehouse);
      } else {
        setWarehouseEntries([]);
      }

      const canUsePiRec =
        !isStaff || effectiveFeats.includes('suppliers') || effectiveFeats.includes('purchases');
      if (canUsePiRec) {
        const loadedPiRec = await loadPiRecEntries();
        setPiRecEntries(loadedPiRec);
      } else {
        setPiRecEntries([]);
      }

      const canLoadPosCore =
        !isStaff ||
        effectiveFeats.includes('pos') ||
        effectiveFeats.includes('pos_catalog') ||
        effectiveFeats.includes('repairs');
      const canLoadPosOps =
        !isStaff || effectiveFeats.includes('pos') || effectiveFeats.includes('repairs');

      if (canLoadPosCore) {
        const [
          loadedProducts,
          loadedPrices,
          loadedInv,
          loadedCustomModels,
          loadedInvSettings,
          loadedMovements,
        ] = await Promise.all([
          loadPosProducts(),
          loadPosBranchPrices(userProfile.role, assignedIds),
          loadPosBranchInventory(userProfile.role, assignedIds),
          loadPosCustomModels(),
          loadPosInventorySettings(),
          loadPosStockMovements(userProfile.role, assignedIds),
        ]);
        setPosProducts(loadedProducts);
        setPosBranchPrices(loadedPrices);
        setPosBranchInventory(loadedInv);
        setPosCustomModels(loadedCustomModels);
        setPosInventorySettings(loadedInvSettings);
        setPosStockMovements(loadedMovements);
      } else {
        setPosProducts([]);
        setPosBranchPrices([]);
        setPosBranchInventory([]);
        setPosCustomModels([]);
        setPosInventorySettings(DEFAULT_INVENTORY_SETTINGS);
        setPosStockMovements([]);
      }

      if (canLoadPosOps) {
        const [loadedCustomers, loadedSales, loadedRepairs] = await Promise.all([
          loadPosCustomers(userProfile.role, assignedIds),
          loadPosSales(userProfile.role, assignedIds),
          loadPosRepairs(userProfile.role, assignedIds),
        ]);
        setPosCustomers(loadedCustomers);
        setPosSales(loadedSales);
        setPosRepairs(loadedRepairs);
      } else {
        setPosCustomers([]);
        setPosSales([]);
        setPosRepairs([]);
      }

      if (isOwner) {
        const [loadedUsers, loadedInvites, loadedImports] = await Promise.all([
          loadAllUsers(),
          loadRoleInvites(),
          loadImportHistory(),
        ]);
        setUsers(loadedUsers);
        setInvites(loadedInvites);
        setImportHistory(loadedImports);
      } else {
        setUsers([]);
        setInvites([]);
        setImportHistory([]);
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Failed to load workspace data.';
      const isOfflineErr =
        rawMsg.toLowerCase().includes('client is offline') ||
        rawMsg.toLowerCase().includes('unavailable');
      setDataError(
        isOfflineErr
          ? 'Connection dropped briefly while refreshing. Please check your internet and click Retry.'
          : rawMsg
      );
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, token) => {
        setUser(signedInUser);
        setAccessToken(token);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
        void loadWorkspaceData(signedInUser);
      },
      () => {
        setUser(null);
        setAccessToken(null);
        setProfile(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
    return unsubscribe;
  }, [loadWorkspaceData]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setUser(result.user);
        setAccessToken(result.accessToken);
        setNeedsAuth(false);
        setActiveRoleOverride(null);
        await loadWorkspaceData(result.user);
      }
    } catch (err) {
      console.error('Sign-in failed:', err);
      setAuthNotice(
        'Sign-in was cancelled or blocked. Please allow pop-ups and try again.'
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleStaffLogin = async (username: string, pin: string) => {
    setAuthNotice(null);
    const signedInUser = await staffSignIn(username, pin);
    setUser(signedInUser);
    setAccessToken(null);
    setNeedsAuth(false);
    setActiveRoleOverride(null);
    await loadWorkspaceData(signedInUser);
  };

  const handleRequestGoogleReconnect = async (): Promise<string | null> => {
    try {
      const result = await googleSignIn();
      if (result?.accessToken) {
        setAccessToken(result.accessToken);
        return result.accessToken;
      }
      return null;
    } catch {
      return null;
    }
  };

  const handleSignOut = async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setProfile(null);
    setStores([]);
    setRecords([]);
    setDailyRows([]);
    setDailySummaries([]);
    setRmbEntries([]);
    setRmbAgents([]);
    setSuppliers([]);
    setPiRecEntries([]);
    setWarehouseEntries([]);
    setPosProducts([]);
    setPosBranchPrices([]);
    setPosBranchInventory([]);
    setPosCustomers([]);
    setPosSales([]);
    setPosRepairs([]);
    setPosCustomModels([]);
    setPosStockMovements([]);
    setPosInventorySettings(DEFAULT_INVENTORY_SETTINGS);
    setNeedsAuth(true);
    setActiveRoleOverride(null);
  };

  useEffect(() => {
    if (!toastNotice) return;
    const t = setTimeout(() => setToastNotice(null), 5000);
    return () => clearTimeout(t);
  }, [toastNotice]);

  const availableYears = useMemo(() => {
    const set = new Set<string>(['2027']);
    if (config?.activeYear) set.add(String(config.activeYear));
    for (const r of records) {
      if (r.dateIso) set.add(r.dateIso.slice(0, 4));
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [records, config?.activeYear]);

  const isActualOwner = profile?.role === 'owner';
  const effectiveRole: UserRole =
    isActualOwner && activeRoleOverride
      ? activeRoleOverride
      : profile && profile.role !== 'pending'
      ? profile.role
      : 'retail_manager';

  const roleStores = useMemo(() => {
    if (effectiveRole === 'owner' || effectiveRole === 'staff') return stores;
    const div = effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail';
    return stores.filter((s) => s.division === div);
  }, [stores, effectiveRole]);

  const roleRecords = useMemo(() => {
    if (effectiveRole === 'owner' || effectiveRole === 'staff') return records;
    const div = effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail';
    return records.filter((r) => r.division === div);
  }, [records, effectiveRole]);

  const canEdit =
    effectiveRole === 'owner' ||
    effectiveRole === 'wholesale_manager' ||
    effectiveRole === 'retail_manager' ||
    (effectiveRole === 'staff' && profile?.accessLevel === 'edit');

  const canUseFeature = (feature: StaffFeatureKey) =>
    canRoleAccessFeature(effectiveRole, profile, feature);

  const canAccessRmb = canUseFeature('rmb_exchange');
  const canAccessWarehouse = canUseFeature('warehouse');
  const canSeeEmployees = canRoleViewEmployees(effectiveRole, profile);
  const canSeeAllEmployees = canRoleViewAllEmployees(effectiveRole, profile);

  const allowedEntryCategories = useMemo((): EntryCategory[] => {
    const all: EntryCategory[] = ['sales', 'purchases', 'transactions', 'payments', 'employees'];
    return all.filter((cat) => canRoleEditCategory(effectiveRole, profile, cat));
  }, [effectiveRole, profile]);

  const canEditDailySheet = canEdit && canUseFeature('daily_sheet');
  const canEditSuppliers = canEdit && canUseFeature('suppliers');
  const canEditRmb = canEdit && canAccessRmb;
  const canEditWarehouse = canEdit && canAccessWarehouse;
  const canEditEmployees = canRoleEditCategory(effectiveRole, profile, 'employees');

  const employeeNames = useMemo(() => {
    const set = new Set<string>();
    for (const r of records) {
      if (r.category === 'employees') {
        const name = (r.employeeName || r.party || '').trim();
        if (name) set.add(name);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [records]);

  const yearScopedRecords = useMemo(() => {
    if (yearFilter === 'all') return roleRecords;
    return roleRecords.filter((r) => r.dateIso?.startsWith(yearFilter));
  }, [roleRecords, yearFilter]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <RefreshCw className="w-4 h-4 animate-spin text-teal-700" />
          <span>Loading LedgerGrid…</span>
        </div>
      </div>
    );
  }

  if (needsAuth || !user) {
    return (
      <SignedOutLanding
        onSignIn={handleLogin}
        onStaffSignIn={handleStaffLogin}
        isSigningIn={isLoggingIn}
        notice={authNotice}
      />
    );
  }

  if (profile?.role === 'staff' && profile.active === false) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-8 text-center space-y-4">
          <Clock className="w-10 h-10 text-red-600 mx-auto" />
          <h1 className="font-display font-bold text-xl text-slate-900">
            Account Disabled
          </h1>
          <p className="text-sm text-slate-600">
            Your login (
            <span className="font-mono text-slate-900">
              @{profile.username || user.email?.split('@')[0]}
            </span>
            ) has been disabled by the store owner. Please contact them if you still need access.
          </p>
          <div className="pt-2 flex items-center justify-center">
            <button
              type="button"
              onClick={handleSignOut}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (profile?.role === 'pending') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-8 text-center space-y-4">
          <Clock className="w-10 h-10 text-amber-600 mx-auto" />
          <h1 className="font-display font-bold text-xl text-slate-900">
            Waiting for Owner Approval
          </h1>
          <p className="text-sm text-slate-600">
            Your account (<span className="font-mono text-slate-900">{user.email}</span>) is
            signed in and listed as Pending. Ask the business owner to assign you a role under Staff Logins &amp; Access.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => loadWorkspaceData(user)}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
            >
              Check Approval
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="flex flex-col items-center gap-3 text-sm text-slate-600 text-center max-w-md">
          <div className="flex items-center gap-3">
            {!dataError && <RefreshCw className="w-4 h-4 animate-spin text-teal-700" />}
            <span>{dataError || 'Opening workspace…'}</span>
          </div>
          {dataError && (
            <button
              type="button"
              onClick={() => loadWorkspaceData(user)}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  const navItems: {
    id: NavView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    ownerOnly?: boolean;
  }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'pos', label: 'POS & Repairs', icon: Smartphone },
    { id: 'inventory', label: 'Inventory', icon: Boxes },
    { id: 'daily_sheet', label: 'Daily Store Sheet', icon: CalendarDays },
    { id: 'sales', label: 'Sales Invoices', icon: TrendingUp },
    { id: 'purchases', label: 'Purchases Invoices', icon: ShoppingCart },
    { id: 'transactions', label: 'Daily Expenses', icon: ArrowLeftRight },
    { id: 'payments', label: 'Payments', icon: CreditCard },
    { id: 'rmb_exchange', label: 'Rand ↔ RMB (Suppliers)', icon: Repeat2 },
    { id: 'suppliers', label: 'Suppliers', icon: Truck },
    { id: 'pi_rec', label: 'Supp INV & Bal', icon: FileCheck2 },
    { id: 'warehouse', label: 'WH Balance Sheets', icon: Warehouse },
    { id: 'employees', label: 'Employees', icon: Users },
    { id: 'stores', label: 'Stores & Shops', icon: Store },
    { id: 'reports', label: 'Monthly Reports', icon: BarChart3 },
    { id: 'import', label: 'Import Sheets', icon: Upload, ownerOnly: true },
    { id: 'access', label: 'Roles & Settings', icon: Shield, ownerOnly: true },
  ];

  const visibleNavItems = navItems.filter((item) => {
    if (item.ownerOnly) return effectiveRole === 'owner';
    if (item.id === 'pos' || item.id === 'inventory') {
      return canUseFeature('pos') || canUseFeature('pos_catalog') || canUseFeature('repairs');
    }
    if (item.id === 'employees') return canSeeEmployees;
    if (item.id === 'pi_rec') return canUseFeature('suppliers') || canUseFeature('purchases');
    return canUseFeature(item.id as StaffFeatureKey);
  });

  const safeView: NavView = visibleNavItems.some((i) => i.id === activeView)
    ? activeView
    : visibleNavItems[0]?.id || 'overview';

  const roleDisplayName =
    effectiveRole === 'owner'
      ? 'Owner'
      : effectiveRole === 'wholesale_manager'
      ? 'Wholesale Manager'
      : effectiveRole === 'retail_manager'
      ? 'Retail Manager'
      : canEdit
      ? 'Staff · Edit Access'
      : 'Staff · View Only';

  const currentNavLabel =
    visibleNavItems.find((i) => i.id === safeView)?.label || 'Workspace';

  const yearLabel = yearFilter === 'all' ? 'All Years' : yearFilter;

  const handleOpenNewEntry = (category: RecordCategory) => {
    const fallbackCat = allowedEntryCategories[0];
    if (!fallbackCat) return;
    const requested = category === 'general' ? fallbackCat : category;
    setNewEntryCategory(
      allowedEntryCategories.includes(requested as EntryCategory)
        ? requested
        : fallbackCat
    );
    setNewEntryOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 bg-white border-r border-slate-200 shrink-0 no-print">
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-2.5">
          <span className="w-7 h-7 rounded-md bg-teal-700 text-white flex items-center justify-center font-display font-bold text-sm">
            L
          </span>
          <span className="font-display font-bold text-base tracking-tight text-slate-900 truncate">
            LedgerGrid
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {visibleNavItems
            .filter((item) => item.id !== 'pi_rec')
            .map((item) => {
              const Icon = item.icon;
              const active = safeView === item.id;
              const isSuppliersItem = item.id === 'suppliers';
              const showSuppSubItem =
                isSuppliersItem &&
                visibleNavItems.some((i) => i.id === 'pi_rec') &&
                (safeView === 'suppliers' || safeView === 'pi_rec');
              return (
                <div key={item.id}>
                  <button
                    type="button"
                    onClick={() => setActiveView(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-teal-50 text-teal-800'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-teal-700' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                  {showSuppSubItem && (
                    <div className="mt-1 ml-5 pl-2.5 border-l-2 border-slate-200">
                      <button
                        type="button"
                        onClick={() => setActiveView('pi_rec')}
                        className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          safeView === 'pi_rec'
                            ? 'bg-teal-50 text-teal-800'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <FileCheck2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            safeView === 'pi_rec' ? 'text-teal-700' : 'text-slate-400'
                          }`}
                        />
                        <span className="truncate">Supp INV &amp; Bal</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
        </nav>

        {isActualOwner && (
          <div className="px-4 py-3 border-t border-slate-200">
            <p className="text-[11px] font-medium text-slate-500 mb-1.5">
              Dashboard Role View
            </p>
            <DropdownSelect
              value={effectiveRole}
              ariaLabel="Dashboard Role View"
              onChange={(val) => {
                const nextRole = val as UserRole;
                setActiveRoleOverride(nextRole === 'owner' ? null : nextRole);
              }}
              options={[
                { value: 'owner', label: 'Owner (Full Access)' },
                { value: 'wholesale_manager', label: 'Wholesale Manager' },
                { value: 'retail_manager', label: 'Retail Manager' },
              ]}
              className="w-full px-2.5 py-1.5 text-xs text-slate-800"
            />
          </div>
        )}

        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-900 truncate">
              {profile?.displayName || user.displayName || profile?.username || user.email}
            </p>
            <p className="text-[11px] text-slate-500 truncate">{roleDisplayName}</p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200">
            <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
              <span className="font-display font-bold text-base text-slate-900">
                LedgerGrid
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {visibleNavItems
                .filter((item) => item.id !== 'pi_rec')
                .map((item) => {
                  const Icon = item.icon;
                  const active = safeView === item.id;
                  const showSuppSubItem =
                    item.id === 'suppliers' &&
                    visibleNavItems.some((i) => i.id === 'pi_rec') &&
                    (safeView === 'suppliers' || safeView === 'pi_rec');
                  return (
                    <div key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveView(item.id);
                          if (item.id !== 'suppliers') setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md ${
                          active ? 'bg-teal-50 text-teal-800' : 'text-slate-600'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </button>
                      {showSuppSubItem && (
                        <div className="mt-1 ml-5 pl-2.5 border-l-2 border-slate-200">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveView('pi_rec');
                              setMobileMenuOpen(false);
                            }}
                            className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-semibold rounded-md ${
                              safeView === 'pi_rec'
                                ? 'bg-teal-50 text-teal-800'
                                : 'text-slate-600'
                            }`}
                          >
                            <FileCheck2 className="w-3.5 h-3.5" />
                            <span>Supp INV &amp; Bal</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
              >
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 hidden sm:inline truncate">
                {config.businessName}
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-medium text-slate-900 truncate">
                {currentNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <DropdownSelect
              value={yearFilter}
              ariaLabel="Filter year"
              onChange={(val) => setYearFilter(val)}
              options={[
                { value: 'all', label: 'All Years' },
                ...availableYears.map((y) => ({ value: y, label: y })),
              ]}
              className="px-2.5 py-1.5 text-xs font-mono text-slate-800 min-w-[96px]"
            />

            <button
              type="button"
              onClick={() => loadWorkspaceData(user)}
              disabled={isLoadingData}
              className="p-2 text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-60"
              title="Refresh data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            </button>

            <PWAInstallButton compact />

            {allowedEntryCategories.length > 0 && (
              <button
                type="button"
                onClick={() => handleOpenNewEntry(allowedEntryCategories[0])}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Entry
              </button>
            )}
          </div>
        </header>

        {dataError && (
          <div className="px-4 sm:px-8 py-2.5 bg-red-50 border-b border-red-200 text-xs text-red-800 flex items-center justify-between gap-4 no-print">
            <span>{dataError}</span>
            <button
              type="button"
              onClick={() => loadWorkspaceData(user)}
              className="font-semibold underline shrink-0 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {toastNotice && (
          <div className="px-4 sm:px-8 py-2.5 bg-slate-900 text-white text-xs flex items-center justify-between gap-4 no-print">
            <span>{toastNotice}</span>
            <button
              type="button"
              onClick={() => setToastNotice(null)}
              className="text-slate-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {visibleNavItems.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-2">
              <Shield className="w-8 h-8 text-slate-400 mx-auto" />
              <h2 className="font-display font-semibold text-lg text-slate-900">
                No Sections Assigned Yet
              </h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Your account is active, but the owner hasn&apos;t turned on any pages for your login yet. Please contact the business owner.
              </p>
            </div>
          )}

          {visibleNavItems.length > 0 && safeView === 'overview' && (
            <OverviewDashboard
              role={effectiveRole}
              canEdit={allowedEntryCategories.length > 0}
              showEmployeeStats={canSeeAllEmployees}
              records={yearScopedRecords}
              stores={roleStores}
              currencySymbol={config.currencySymbol}
              yearLabel={yearLabel}
              onOpenNewEntry={handleOpenNewEntry}
              onOpenImport={() => setActiveView('import')}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'pos' && (
            <PosView
              role={effectiveRole}
              stores={roleStores}
              ownerId={config.ownerId || user.uid}
              businessName={config.businessName}
              currencySymbol={config.currencySymbol}
              canAccessPos={canUseFeature('pos')}
              canAccessCatalog={canUseFeature('pos_catalog')}
              canAccessRepairs={canUseFeature('repairs')}
              canEdit={canEdit}
              products={posProducts}
              branchPrices={posBranchPrices.filter((p) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : p.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              branchInventory={posBranchInventory.filter((i) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : i.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              customers={posCustomers.filter((c) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : c.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              sales={posSales.filter((s) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : s.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              repairs={posRepairs.filter((r) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : r.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              customModels={posCustomModels}
              inventorySettings={posInventorySettings}
              showCosts={showCosts}
              onToggleShowCosts={() => setShowCosts((v) => !v)}
              onRefresh={() => loadWorkspaceData(user)}
              onNotice={setToastNotice}
              onRequestConfirm={setPendingConfirm}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'inventory' && (
            <InventoryView
              role={effectiveRole}
              stores={roleStores}
              ownerId={config.ownerId || user.uid}
              currencySymbol={config.currencySymbol}
              canEditCatalog={canEdit && canUseFeature('pos_catalog')}
              products={posProducts}
              branchPrices={posBranchPrices.filter((p) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : p.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              branchInventory={posBranchInventory.filter((i) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : i.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              sales={posSales.filter((s) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : s.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              stockMovements={posStockMovements.filter((m) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : m.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              inventorySettings={posInventorySettings}
              showCosts={showCosts}
              onToggleShowCosts={() => setShowCosts((v) => !v)}
              onRefresh={() => loadWorkspaceData(user)}
              onNotice={setToastNotice}
              onRequestConfirm={setPendingConfirm}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'daily_sheet' && (
            <DailySheetView
              isActualOwner={isActualOwner}
              canEdit={canEditDailySheet}
              stores={roleStores}
              rows={dailyRows.filter((r) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : r.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              summaries={dailySummaries.filter((s) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : s.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              ownerId={config.ownerId || user.uid}
              currencySymbol={config.currencySymbol}
              defaultYear={yearFilter !== 'all' ? Number(yearFilter) : config.activeYear || 2027}
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'sales' && (
            <LedgerTableView
              category="sales"
              title={`Sales Invoices (${yearLabel})`}
              subtitle="Full invoice sums across wholesale stores and retail shops"
              role={effectiveRole}
              isActualOwner={isActualOwner}
              canEdit={canRoleEditCategory(effectiveRole, profile, 'sales')}
              records={yearScopedRecords}
              stores={roleStores}
              currencySymbol={config.currencySymbol}
              onOpenNewEntry={handleOpenNewEntry}
              onRequestConfirm={setPendingConfirm}
              onAfterWrite={() => loadWorkspaceData(user)}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'purchases' && (
            <LedgerTableView
              category="purchases"
              title={`Purchase Invoices (${yearLabel})`}
              subtitle="Full supplier invoice sums and stock in"
              role={effectiveRole}
              isActualOwner={isActualOwner}
              canEdit={canRoleEditCategory(effectiveRole, profile, 'purchases')}
              records={yearScopedRecords}
              stores={roleStores}
              currencySymbol={config.currencySymbol}
              onOpenNewEntry={handleOpenNewEntry}
              onRequestConfirm={setPendingConfirm}
              onAfterWrite={() => loadWorkspaceData(user)}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'transactions' && (
            <LedgerTableView
              category="transactions"
              title={`Daily Expenses (${yearLabel})`}
              subtitle="Daybook entries, petty cash, and store expenses"
              role={effectiveRole}
              isActualOwner={isActualOwner}
              canEdit={canRoleEditCategory(effectiveRole, profile, 'transactions')}
              records={yearScopedRecords}
              stores={roleStores}
              currencySymbol={config.currencySymbol}
              onOpenNewEntry={handleOpenNewEntry}
              onRequestConfirm={setPendingConfirm}
              onAfterWrite={() => loadWorkspaceData(user)}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'payments' && (
            <LedgerTableView
              category="payments"
              title={`Payments & Settlements (${yearLabel})`}
              subtitle="Customer collections, supplier payouts, and transfers"
              role={effectiveRole}
              isActualOwner={isActualOwner}
              canEdit={canRoleEditCategory(effectiveRole, profile, 'payments')}
              records={yearScopedRecords}
              stores={roleStores}
              currencySymbol={config.currencySymbol}
              onOpenNewEntry={handleOpenNewEntry}
              onRequestConfirm={setPendingConfirm}
              onAfterWrite={() => loadWorkspaceData(user)}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'rmb_exchange' && canAccessRmb && (
            <RmbExchangeView
              isActualOwner={isActualOwner}
              canEdit={canEditRmb}
              canEditDailySheet={canEditDailySheet}
              stores={roleStores}
              dailyRows={dailyRows.filter((r) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : r.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              dailySummaries={dailySummaries.filter((s) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : s.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              entries={rmbEntries}
              savedAgents={rmbAgents}
              suppliers={suppliers}
              ownerId={config.ownerId || user.uid}
              defaultYear={yearFilter !== 'all' ? Number(yearFilter) : config.activeYear || 2027}
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'suppliers' && (
            <SuppliersView
              isActualOwner={isActualOwner}
              canEdit={canEditSuppliers}
              suppliers={suppliers}
              records={yearScopedRecords}
              allRecords={roleRecords}
              rmbEntries={canAccessRmb ? rmbEntries : []}
              rmbAgents={canAccessRmb ? rmbAgents : []}
              piRecEntries={piRecEntries}
              ownerId={config.ownerId || user.uid}
              currencySymbol={config.currencySymbol}
              onOpenPiRec={(supplierName) => {
                setPiRecInitialSupplier(supplierName);
                setActiveView('pi_rec');
              }}
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'pi_rec' && (
            <PiRecView
              isActualOwner={isActualOwner}
              canEdit={canEditSuppliers}
              canEditDailySheet={canEditDailySheet}
              canEditRmb={canEditRmb}
              suppliers={suppliers}
              stores={stores}
              entries={piRecEntries}
              dailyRows={dailyRows.filter((r) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : r.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              dailySummaries={dailySummaries.filter((s) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : s.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              rmbAgents={canAccessRmb ? rmbAgents : []}
              rmbEntries={canAccessRmb ? rmbEntries : []}
              ownerId={config.ownerId || user.uid}
              defaultYear={yearFilter !== 'all' ? Number(yearFilter) : config.activeYear || 2027}
              initialSupplierName={piRecInitialSupplier}
              onClearInitialSupplier={() => setPiRecInitialSupplier('')}
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'employees' && canSeeEmployees && (
            <EmployeeLedgerView
              isActualOwner={isActualOwner}
              canEdit={canEditEmployees}
              selfOnly={!canSeeAllEmployees}
              linkedEmployeeName={profile?.linkedEmployeeName}
              records={yearScopedRecords}
              stores={roleStores}
              ownerId={config.ownerId || user.uid}
              currencySymbol={config.currencySymbol}
              defaultYear={yearFilter !== 'all' ? Number(yearFilter) : config.activeYear || 2027}
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'warehouse' && canAccessWarehouse && (
            <WarehouseView
              isActualOwner={isActualOwner}
              canEdit={canEditWarehouse}
              canEditDailySheet={canEditDailySheet}
              canEditRmb={canEditRmb}
              stores={stores}
              suppliers={suppliers}
              entries={warehouseEntries}
              dailyRows={dailyRows.filter((r) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : r.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              dailySummaries={dailySummaries.filter((s) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : s.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              rmbAgents={canAccessRmb ? rmbAgents : []}
              rmbEntries={canAccessRmb ? rmbEntries : []}
              ownerId={config.ownerId || user.uid}
              currencySymbol={config.currencySymbol}
              defaultYear={yearFilter !== 'all' ? Number(yearFilter) : config.activeYear || 2027}
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'stores' && (
            <StoresView
              role={effectiveRole}
              stores={roleStores}
              records={yearScopedRecords}
              allRecords={roleRecords}
              dailyRows={dailyRows.filter((r) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : r.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              rmbEntries={canAccessRmb ? rmbEntries : []}
              warehouseEntries={canAccessWarehouse ? warehouseEntries : []}
              currencySymbol={config.currencySymbol}
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'reports' && (
            <MonthlyReportsView
              role={effectiveRole}
              showEmployeeStats={canSeeAllEmployees}
              records={roleRecords}
              stores={roleStores}
              suppliers={suppliers}
              dailyRows={dailyRows.filter((r) =>
                effectiveRole === 'owner' || effectiveRole === 'staff'
                  ? true
                  : r.division === (effectiveRole === 'wholesale_manager' ? 'wholesale' : 'retail')
              )}
              rmbEntries={canAccessRmb ? rmbEntries : []}
              accessToken={accessToken}
              currencySymbol={config.currencySymbol}
              businessName={config.businessName}
              defaultYear={config.activeYear || 2027}
              onRequestGoogleReconnect={handleRequestGoogleReconnect}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'import' && effectiveRole === 'owner' && (
            <ImportWizardView
              accessToken={accessToken}
              existingStores={stores}
              importHistory={importHistory}
              onRequestGoogleReconnect={handleRequestGoogleReconnect}
              onImportComplete={() => loadWorkspaceData(user)}
              onNotice={setToastNotice}
            />
          )}

          {visibleNavItems.length > 0 && safeView === 'access' && effectiveRole === 'owner' && (
            <AccessControlView
              config={config}
              users={users}
              invites={invites}
              stores={stores}
              employeeNames={employeeNames}
              currentUserId={user.uid}
              activeRolePreview={effectiveRole}
              onChangeRolePreview={(r) =>
                setActiveRoleOverride(r === 'owner' ? null : r)
              }
              onRefresh={() => loadWorkspaceData(user)}
              onRequestConfirm={setPendingConfirm}
              onNotice={setToastNotice}
            />
          )}
        </main>
      </div>

      <NewEntryModal
        open={newEntryOpen}
        defaultCategory={
          allowedEntryCategories.includes(newEntryCategory as EntryCategory)
            ? newEntryCategory
            : allowedEntryCategories[0] || 'sales'
        }
        allowedCategories={allowedEntryCategories}
        stores={roleStores}
        suppliers={suppliers}
        ownerId={config.ownerId || user.uid}
        activeYear={yearFilter !== 'all' ? Number(yearFilter) : config.activeYear || 2027}
        currencySymbol={config.currencySymbol}
        onClose={() => setNewEntryOpen(false)}
        onSaved={async (msg) => {
          await loadWorkspaceData(user);
          setToastNotice(msg);
        }}
      />

      <ConfirmDialog
        confirmation={pendingConfirm}
        onClose={() => setPendingConfirm(null)}
      />

      <OfflineIndicator />
    </div>
  );
}
