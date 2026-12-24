import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  DailySheetRowDoc,
  DailySheetSummaryDoc,
  EmployeeVisibilityScope,
  EntryCategory,
  EntryStatus,
  ImportBatchDoc,
  NormalizedRecord,
  PiRecEntryDoc,
  PiRecEntryType,
  PiRecShipmentStatus,
  RmbAgentDoc,
  RmbEntryType,
  RmbForeignCurrency,
  RmbLedgerEntryDoc,
  RmbSheetFormat,
  RoleInviteDoc,
  StaffAccessLevel,
  StaffFeatureKey,
  StoreDivision,
  StoreDoc,
  SupplierCurrency,
  SupplierDoc,
  UserProfileDoc,
  UserRole,
  WarehouseEntryDoc,
  WarehouseEntryType,
  WorkspaceConfigDoc,
} from '../types/ledger';
import { createStaffAuthUser } from './firebaseAuth';
import {
  getEffectiveFeatures,
  sanitizeFeatureList,
} from './permissions';

export const BOOTSTRAPPED_OWNER_EMAIL = 'cellcentre157@gmail.com';

const VALID_STATUSES: EntryStatus[] = [
  'Paid',
  'Pending',
  'Partial',
  'Overdue',
  'Settled',
];
const VALID_CATEGORIES: EntryCategory[] = [
  'sales',
  'purchases',
  'transactions',
  'payments',
  'employees',
];

function clampStr(val: string | undefined | null, maxLen: number, fallback = ''): string {
  const s = String(val ?? fallback).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampNum(val: number | null | undefined): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-1_000_000_000, Math.min(1_000_000_000, n));
}

function normalizeStatus(raw: string | undefined | null): EntryStatus {
  const lower = String(raw || '').trim().toLowerCase();
  if (lower.includes('settle')) return 'Settled';
  if (lower.includes('overdue')) return 'Overdue';
  if (lower.includes('partial')) return 'Partial';
  if (lower.includes('pending') || lower.includes('unpaid') || lower.includes('due')) {
    return 'Pending';
  }
  const exact = VALID_STATUSES.find((s) => s.toLowerCase() === lower);
  return exact || 'Paid';
}

function normalizeDateIso(raw: string | null | undefined): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const y = Number(raw.slice(0, 4));
    if (y >= 1990 && y <= 2100) return raw;
  }
  return new Date().toISOString().slice(0, 10);
}

export function makeSafeId(prefix: string, seed?: string): string {
  const base = seed
    ? seed
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60)
    : `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const combined = `${prefix}_${base || 'item'}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  return combined.slice(0, 120);
}

function isTransientNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('network') ||
    msg.includes('failed to fetch')
  );
}

async function getDocWithRetry(ref: ReturnType<typeof doc>, attempts = 3) {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await getDoc(ref);
    } catch (err) {
      lastErr = err;
      if (!isTransientNetworkError(err) || i === attempts - 1) throw err;
      await new Promise((res) => setTimeout(res, 350 * (i + 1)));
    }
  }
  throw lastErr;
}

export async function ensureUserProfile(user: User): Promise<UserProfileDoc> {
  const uid = user.uid;
  const email = (user.email || '').toLowerCase();
  const isBootOwner = Boolean(
    user.emailVerified && email === BOOTSTRAPPED_OWNER_EMAIL
  );
  const ref = doc(db, 'users', uid);

  let snap;
  try {
    snap = await getDocWithRetry(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  try {
    if (snap.exists()) {
      const data = snap.data() as UserProfileDoc;
      const role = isBootOwner ? 'owner' : data.role;
      const hasExplicitFeatures = Array.isArray(data.allowedFeatures);
      const safeFeatures = hasExplicitFeatures
        ? sanitizeFeatureList(data.allowedFeatures)
        : undefined;
      const safeEmployeeScope: EmployeeVisibilityScope | undefined =
        data.employeeScope === 'all' ||
        data.employeeScope === 'self' ||
        data.employeeScope === 'none'
          ? data.employeeScope
          : undefined;
      return {
        uid: data.uid,
        email: data.email,
        username: data.username,
        displayName: data.displayName,
        role,
        accessLevel: isBootOwner
          ? 'full'
          : data.accessLevel || (data.role === 'staff' ? 'view' : 'full'),
        divisionScope: isBootOwner ? 'all' : data.divisionScope,
        assignedStores: Array.isArray(data.assignedStores) ? data.assignedStores : [],
        ...(safeFeatures !== undefined ? { allowedFeatures: safeFeatures } : {}),
        ...(safeEmployeeScope !== undefined ? { employeeScope: safeEmployeeScope } : {}),
        ...(typeof data.linkedEmployeeName === 'string'
          ? { linkedEmployeeName: data.linkedEmployeeName }
          : {}),
        canAccessRmb: isBootOwner
          ? true
          : Boolean(data.canAccessRmb || safeFeatures?.includes('rmb_exchange')),
        active: isBootOwner ? true : data.active !== false,
      };
    }

    let initialRole: UserProfileDoc['role'] = isBootOwner ? 'owner' : 'pending';
    let initialScope: UserProfileDoc['divisionScope'] = isBootOwner ? 'all' : 'none';
    let initialStores: string[] = [];

    if (!isBootOwner && user.emailVerified && email) {
      try {
        const inviteSnap = await getDoc(doc(db, 'roleInvites', email));
        if (inviteSnap.exists()) {
          const inv = inviteSnap.data() as RoleInviteDoc;
          if (
            inv.role === 'owner' ||
            inv.role === 'wholesale_manager' ||
            inv.role === 'retail_manager'
          ) {
            initialRole = inv.role;
            initialScope = inv.divisionScope;
            initialStores = Array.isArray(inv.assignedStores) ? inv.assignedStores : [];
          }
        }
      } catch {
        // Ignore if no invite exists or not readable
      }
    }

    const newProfile: UserProfileDoc = {
      uid,
      email: clampStr(email || 'unknown@local', 200),
      displayName: clampStr(user.displayName || email.split('@')[0] || 'User', 120, 'User'),
      role: initialRole,
      divisionScope: initialScope,
      assignedStores: initialStores,
    };

    await setDoc(ref, {
      ...newProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function ensureWorkspaceConfig(
  user: User,
  isOwner: boolean
): Promise<WorkspaceConfigDoc> {
  const ref = doc(db, 'config', 'workspace');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data() as WorkspaceConfigDoc;
      return {
        ownerId: d.ownerId,
        ownerEmail: d.ownerEmail,
        businessName: d.businessName,
        currencyCode: d.currencyCode,
        currencySymbol: d.currencySymbol,
        activeYear: Number(d.activeYear) || 2027,
      };
    }

    const fallback: WorkspaceConfigDoc = {
      ownerId: user.uid,
      ownerEmail: clampStr((user.email || BOOTSTRAPPED_OWNER_EMAIL).toLowerCase(), 200),
      businessName: 'Multi-Store Operations',
      currencyCode: 'USD',
      currencySymbol: '$',
      activeYear: 2027,
    };

    if (isOwner) {
      await setDoc(ref, {
        ...fallback,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return fallback;
  } catch (error) {
    if (!isOwner) {
      return {
        ownerId: '',
        ownerEmail: BOOTSTRAPPED_OWNER_EMAIL,
        businessName: 'Multi-Store Operations',
        currencyCode: 'USD',
        currencySymbol: '$',
        activeYear: 2027,
      };
    }
    handleFirestoreError(error, OperationType.GET, 'config/workspace');
  }
}

export async function updateWorkspaceConfig(
  updates: Pick<
    WorkspaceConfigDoc,
    'businessName' | 'currencyCode' | 'currencySymbol' | 'activeYear'
  >
): Promise<void> {
  const ref = doc(db, 'config', 'workspace');
  try {
    await updateDoc(ref, {
      businessName: clampStr(updates.businessName, 120, 'Multi-Store Operations'),
      currencyCode: clampStr(updates.currencyCode, 6, 'USD'),
      currencySymbol: clampStr(updates.currencySymbol, 10, '$'),
      activeYear: Math.max(2000, Math.min(2100, Math.round(updates.activeYear))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'config/workspace');
  }
}

export async function loadAllUsers(): Promise<UserProfileDoc[]> {
  try {
    const q = query(collection(db, 'users'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as UserProfileDoc;
      const hasExplicitFeatures = Array.isArray(data.allowedFeatures);
      const safeFeatures = hasExplicitFeatures
        ? sanitizeFeatureList(data.allowedFeatures)
        : undefined;
      const safeEmployeeScope: EmployeeVisibilityScope | undefined =
        data.employeeScope === 'all' ||
        data.employeeScope === 'self' ||
        data.employeeScope === 'none'
          ? data.employeeScope
          : undefined;
      return {
        uid: data.uid,
        email: data.email,
        username: data.username,
        displayName: data.displayName,
        role: data.role,
        accessLevel: data.accessLevel || (data.role === 'staff' ? 'view' : 'full'),
        divisionScope: data.divisionScope,
        assignedStores: Array.isArray(data.assignedStores) ? data.assignedStores : [],
        ...(safeFeatures !== undefined ? { allowedFeatures: safeFeatures } : {}),
        ...(safeEmployeeScope !== undefined ? { employeeScope: safeEmployeeScope } : {}),
        ...(typeof data.linkedEmployeeName === 'string'
          ? { linkedEmployeeName: data.linkedEmployeeName }
          : {}),
        canAccessRmb: Boolean(data.canAccessRmb || safeFeatures?.includes('rmb_exchange')),
        active: data.active !== false,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function createStaffAccount(input: {
  displayName: string;
  username: string;
  pin: string;
  accessLevel: 'view' | 'edit';
  assignedStoreIds: string[];
  allowedFeatures: StaffFeatureKey[];
  employeeScope: EmployeeVisibilityScope;
  linkedEmployeeName?: string;
  canAccessRmb?: boolean;
}): Promise<UserProfileDoc> {
  if (!auth.currentUser?.uid) throw new Error('Owner must be signed in.');
  const safeFeatures = sanitizeFeatureList(input.allowedFeatures);
  const effectiveRmb = Boolean(input.canAccessRmb || safeFeatures.includes('rmb_exchange'));
  if (effectiveRmb && !safeFeatures.includes('rmb_exchange')) {
    safeFeatures.push('rmb_exchange');
  }
  const safeEmployeeScope: EmployeeVisibilityScope = safeFeatures.includes('employees')
    ? input.employeeScope
    : 'none';
  const safeLinkedName =
    safeEmployeeScope === 'self' ? clampStr(input.linkedEmployeeName, 120) : '';

  const hasValidAccess =
    input.assignedStoreIds.length > 0 ||
    effectiveRmb ||
    (safeFeatures.includes('employees') && safeEmployeeScope === 'self');

  if (!hasValidAccess) {
    throw new Error(
      'Select at least one store, Rand ↔ RMB access, or Own Salary Only access.'
    );
  }
  if (safeFeatures.length === 0) {
    throw new Error('Enable at least one function/page for this staff member.');
  }

  // Step 1: Create Auth login using secondary app so Owner stays signed in
  const { uid, email, username } = await createStaffAuthUser(
    input.username,
    input.pin
  );

  // Step 2: Write store-scoped profile doc as Owner
  const cleanName = clampStr(input.displayName || username, 120, username);
  const storeIds = input.assignedStoreIds.slice(0, 30).map((s) => clampStr(s, 120));
  const profileDoc: UserProfileDoc = {
    uid,
    email,
    username,
    displayName: cleanName,
    role: 'staff',
    accessLevel: input.accessLevel,
    divisionScope: 'stores',
    assignedStores: storeIds,
    allowedFeatures: safeFeatures,
    employeeScope: safeEmployeeScope,
    linkedEmployeeName: safeLinkedName,
    canAccessRmb: effectiveRmb,
    active: true,
  };

  try {
    await setDoc(doc(db, 'users', uid), {
      ...profileDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profileDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${uid}`);
  }
}

export async function updateStaffPermissions(
  uid: string,
  updates: {
    displayName: string;
    accessLevel: 'view' | 'edit';
    assignedStoreIds: string[];
    allowedFeatures: StaffFeatureKey[];
    employeeScope: EmployeeVisibilityScope;
    linkedEmployeeName?: string;
    canAccessRmb?: boolean;
    active: boolean;
  }
): Promise<void> {
  const safeFeatures = sanitizeFeatureList(updates.allowedFeatures);
  const effectiveRmb = Boolean(updates.canAccessRmb || safeFeatures.includes('rmb_exchange'));
  if (effectiveRmb && !safeFeatures.includes('rmb_exchange')) {
    safeFeatures.push('rmb_exchange');
  }
  const safeEmployeeScope: EmployeeVisibilityScope = safeFeatures.includes('employees')
    ? updates.employeeScope
    : 'none';
  const safeLinkedName =
    safeEmployeeScope === 'self' ? clampStr(updates.linkedEmployeeName, 120) : '';

  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: clampStr(updates.displayName, 120, 'Staff'),
      role: 'staff',
      accessLevel: updates.accessLevel,
      divisionScope: 'stores',
      assignedStores: updates.assignedStoreIds.slice(0, 30).map((s) => clampStr(s, 120)),
      allowedFeatures: safeFeatures,
      employeeScope: safeEmployeeScope,
      linkedEmployeeName: safeLinkedName,
      canAccessRmb: effectiveRmb,
      active: Boolean(updates.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateUserRole(
  uid: string,
  role: UserRole | 'pending',
  assignedStores: string[],
  accessLevel?: StaffAccessLevel
): Promise<void> {
  const divisionScope =
    role === 'owner'
      ? 'all'
      : role === 'wholesale_manager'
      ? 'wholesale'
      : role === 'retail_manager'
      ? 'retail'
      : role === 'staff'
      ? 'stores'
      : 'none';
  try {
    const patch: Record<string, unknown> = {
      role,
      divisionScope,
      assignedStores: assignedStores.slice(0, 30).map((s) => clampStr(s, 120)),
      updatedAt: serverTimestamp(),
    };
    if (accessLevel) patch.accessLevel = accessLevel;
    await updateDoc(doc(db, 'users', uid), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function removeUserProfile(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

export async function loadStores(
  role: UserRole,
  assignedStoreIds: string[] = []
): Promise<StoreDoc[]> {
  try {
    if (role === 'staff') {
      if (assignedStoreIds.length === 0) return [];
      const snaps = await Promise.all(
        assignedStoreIds.slice(0, 30).map((id) => getDoc(doc(db, 'stores', id)))
      );
      return snaps
        .filter((s) => s.exists())
        .map((s) => ({
          id: s.id,
          ...(s.data() as Omit<StoreDoc, 'id'>),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }

    const colRef = collection(db, 'stores');
    const q =
      role === 'owner'
        ? query(colRef, limit(200))
        : query(
            colRef,
            where('division', '==', role === 'wholesale_manager' ? 'wholesale' : 'retail'),
            limit(200)
          );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<StoreDoc, 'id'>),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'stores');
  }
}

export async function createStore(input: {
  id?: string;
  name: string;
  division: StoreDivision;
  location: string;
  managerName: string;
  active?: boolean;
}): Promise<StoreDoc> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const cleanName = clampStr(input.name, 120, 'Store');
  let storeId = input.id || makeSafeId(`store_${input.division}`, cleanName);

  // Check if a store with this deterministic ID already exists so we never
  // accidentally hit an update path with a fresh createdAt timestamp.
  if (!input.id) {
    try {
      const existingSnap = await getDoc(doc(db, 'stores', storeId));
      if (existingSnap.exists()) {
        const existingData = existingSnap.data() as Partial<StoreDoc>;
        const existingName = String(existingData.name || '').trim().toLowerCase();
        if (existingName === cleanName.trim().toLowerCase()) {
          throw new Error(
            `A ${input.division} store named "${cleanName}" already exists. You can edit it from the list instead.`
          );
        }
        storeId = makeSafeId(
          `store_${input.division}`,
          `${cleanName}_${Date.now().toString(36)}`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('already exists')) {
        throw err;
      }
      // Otherwise proceed with unique ID fallback if read fails unexpectedly
    }
  }

  const payload = {
    ownerId: uid,
    name: cleanName,
    division: input.division,
    location: clampStr(input.location, 200),
    managerName: clampStr(input.managerName, 120),
    active: input.active ?? true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'stores', storeId), payload);
    return {
      id: storeId,
      ownerId: uid,
      name: payload.name,
      division: payload.division,
      location: payload.location,
      managerName: payload.managerName,
      active: payload.active,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `stores/${storeId}`);
  }
}

export async function updateStore(
  storeId: string,
  updates: Pick<StoreDoc, 'name' | 'division' | 'location' | 'managerName' | 'active'>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      name: clampStr(updates.name, 120, 'Store'),
      division: updates.division,
      location: clampStr(updates.location, 200),
      managerName: clampStr(updates.managerName, 120),
      active: Boolean(updates.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${storeId}`);
  }
}

export async function deleteStore(storeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `stores/${storeId}`);
  }
}

function mapLedgerDoc(d: { id: string; data: () => Record<string, unknown> }): NormalizedRecord {
  const data = d.data();
  const dateIso = String(data.dateIso || '');
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(dateIso)
    ? new Date(
        Number(dateIso.slice(0, 4)),
        Number(dateIso.slice(5, 7)) - 1,
        Number(dateIso.slice(8, 10))
      )
    : null;
  const rawCategory = String(data.category || 'sales') as EntryCategory;

  return {
    id: d.id,
    ownerId: String(data.ownerId || ''),
    createdBy: String(data.createdBy || ''),
    storeId: String(data.storeId || ''),
    tabKey: String(data.source === 'sheets_import' ? 'imported' : 'app'),
    spreadsheetId: '',
    spreadsheetName: data.source === 'sheets_import' ? 'Imported Sheet' : 'LedgerGrid 2027',
    sheetTitle: String(data.storeName || ''),
    rowIndex1Based: 0,
    category: VALID_CATEGORIES.includes(rawCategory) ? rawCategory : 'sales',
    division: data.division === 'wholesale' ? 'wholesale' : 'retail',
    storeName: String(data.storeName || 'Store'),
    date: parsedDate,
    dateIso: dateIso || null,
    year: Number(data.year) || undefined,
    monthKey: String(data.monthKey || ''),
    amount: Number(data.amount) || 0,
    quantity: Number(data.quantity) || null,
    unitPrice: Number(data.unitPrice) || null,
    party: String(data.party || ''),
    item: String(data.item || ''),
    paymentMethod: String(data.paymentMethod || ''),
    employeeName: String(data.employeeName || ''),
    employeeUid: typeof data.employeeUid === 'string' ? data.employeeUid : '',
    moneyTaken: Number(data.moneyTaken) || 0,
    moneyRepaid: Number(data.moneyRepaid) || 0,
    moneyOwed: Number(data.moneyOwed) || 0,
    status: String(data.status || 'Paid'),
    reference: String(data.reference || ''),
    notes: String(data.notes || ''),
    source: data.source === 'sheets_import' ? 'sheets_import' : 'app',
    rawRow: [],
  };
}

export interface StaffLedgerQueryScope {
  uid: string;
  allowedFeatures: StaffFeatureKey[];
  employeeScope: EmployeeVisibilityScope;
  linkedEmployeeName?: string;
}

export async function loadLedgerEntries(
  role: UserRole,
  maxItems = 1500,
  assignedStoreIds: string[] = [],
  staffScope?: StaffLedgerQueryScope
): Promise<NormalizedRecord[]> {
  try {
    const colRef = collection(db, 'ledgerEntries');

    if (role === 'staff') {
      const storeSlice = Array.from(
        new Set(assignedStoreIds.map((s) => s.trim()).filter(Boolean))
      ).slice(0, 30);
      const allowedFeatures = staffScope
        ? sanitizeFeatureList(staffScope.allowedFeatures)
        : getEffectiveFeatures(null);
      const empScope = staffScope?.employeeScope ?? 'none';
      const linkedName = (staffScope?.linkedEmployeeName || '').trim();
      const storeConstraint = (sidList: string[]) =>
        sidList.length === 1
          ? where('storeId', '==', sidList[0])
          : where('storeId', 'in', sidList);
      const queries: Array<{ label: string; q: ReturnType<typeof query> }> = [];

      const operationalCategories: EntryCategory[] = [
        'sales',
        'purchases',
        'transactions',
        'payments',
      ];
      if (storeSlice.length > 0) {
        for (const cat of operationalCategories) {
          if (allowedFeatures.includes(cat)) {
            queries.push({
              label: cat,
              q: query(
                colRef,
                storeConstraint(storeSlice),
                where('category', '==', cat),
                limit(maxItems)
              ),
            });
          }
        }
      }

      if (allowedFeatures.includes('employees')) {
        if (empScope === 'all' && storeSlice.length > 0) {
          queries.push({
            label: 'employees_all',
            q: query(
              colRef,
              storeConstraint(storeSlice),
              where('category', '==', 'employees'),
              limit(maxItems)
            ),
          });
        } else if (empScope === 'self') {
          if (linkedName) {
            queries.push({
              label: 'employees_self_name',
              q: query(
                colRef,
                where('category', '==', 'employees'),
                where('employeeName', '==', linkedName),
                limit(500)
              ),
            });
          }
          if (staffScope?.uid) {
            queries.push({
              label: 'employees_self_uid',
              q: query(
                colRef,
                where('category', '==', 'employees'),
                where('employeeUid', '==', staffScope.uid),
                limit(500)
              ),
            });
          }
        }
      }

      if (queries.length === 0) return [];
      const snaps = await Promise.all(
        queries.map(async ({ label, q }) => {
          try {
            return await getDocs(q);
          } catch (error) {
            handleFirestoreError(error, OperationType.LIST, `ledgerEntries/${label}`);
          }
        })
      );
      const deduped = new Map<string, NormalizedRecord>();
      for (const snap of snaps) {
        for (const d of snap.docs) {
          if (!deduped.has(d.id)) {
            deduped.set(d.id, mapLedgerDoc(d as { id: string; data: () => Record<string, unknown> }));
          }
        }
      }
      return Array.from(deduped.values());
    }

    const q =
      role === 'owner'
        ? query(colRef, limit(maxItems))
        : query(
            colRef,
            where('division', '==', role === 'wholesale_manager' ? 'wholesale' : 'retail'),
            limit(maxItems)
          );
    const snap = await getDocs(q);

    return snap.docs.map((d) => mapLedgerDoc(d as { id: string; data: () => Record<string, unknown> }));
  } catch (error) {
    if (error instanceof Error && error.message.includes('"operationType"')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, 'ledgerEntries');
  }
}

export interface CreateLedgerEntryInput {
  ownerId: string;
  storeId: string;
  storeName: string;
  category: EntryCategory;
  division: StoreDivision;
  dateIso: string;
  amount: number;
  quantity?: number;
  unitPrice?: number;
  party?: string;
  item?: string;
  paymentMethod?: string;
  employeeName?: string;
  employeeUid?: string;
  moneyTaken?: number;
  moneyRepaid?: number;
  moneyOwed?: number;
  status?: string;
  reference?: string;
  notes?: string;
  source?: 'app' | 'sheets_import';
}

function clampSafeUid(raw: string | undefined | null): string {
  const s = clampStr(raw, 128);
  return /^[a-zA-Z0-9_-]*$/.test(s) ? s : '';
}

export function buildLedgerPayload(
  input: CreateLedgerEntryInput,
  createdBy: string,
  includeCreatedAt = true
) {
  const safeDate = normalizeDateIso(input.dateIso);
  const year = Number(safeDate.slice(0, 4));
  const monthKey = safeDate.slice(0, 7);
  const safeTaken = clampNum(input.moneyTaken);
  const safeRepaid = clampNum(input.moneyRepaid);
  const safeOwed =
    input.moneyOwed !== undefined
      ? clampNum(input.moneyOwed)
      : input.category === 'employees'
      ? Math.max(0, safeTaken - safeRepaid)
      : 0;
  const safeEmployeeUid = clampSafeUid(input.employeeUid);

  const base: Record<string, unknown> = {
    ownerId: clampStr(input.ownerId, 128, createdBy),
    createdBy: clampStr(createdBy, 128),
    storeId: clampStr(input.storeId, 128),
    storeName: clampStr(input.storeName, 120, 'Store'),
    category: VALID_CATEGORIES.includes(input.category) ? input.category : 'sales',
    division: input.division === 'wholesale' ? 'wholesale' : 'retail',
    dateIso: safeDate,
    year: Math.max(1990, Math.min(2100, year)),
    monthKey,
    amount: clampNum(input.amount),
    quantity: clampNum(input.quantity),
    unitPrice: clampNum(input.unitPrice),
    party: clampStr(input.party, 160),
    item: clampStr(input.item, 240),
    paymentMethod: clampStr(input.paymentMethod, 60),
    employeeName: clampStr(input.employeeName, 120),
    moneyTaken: safeTaken,
    moneyRepaid: safeRepaid,
    moneyOwed: safeOwed,
    status: normalizeStatus(input.status),
    reference: clampStr(input.reference, 100),
    notes: clampStr(input.notes, 500),
    source: input.source === 'sheets_import' ? 'sheets_import' : 'app',
    updatedAt: serverTimestamp(),
  };

  if (safeEmployeeUid) {
    base.employeeUid = safeEmployeeUid;
  }

  return includeCreatedAt ? { ...base, createdAt: serverTimestamp() } : base;
}

export async function createLedgerEntry(
  input: CreateLedgerEntryInput
): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const entryId = makeSafeId('entry');
  const payload = buildLedgerPayload(input, uid, true);
  try {
    await setDoc(doc(db, 'ledgerEntries', entryId), payload);
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ledgerEntries/${entryId}`);
  }
}

export async function updateLedgerEntry(
  entryId: string,
  updates: {
    storeId?: string;
    storeName?: string;
    category?: EntryCategory;
    division?: StoreDivision;
    dateIso: string;
    amount: number;
    quantity?: number;
    unitPrice?: number;
    party?: string;
    item?: string;
    paymentMethod?: string;
    employeeName?: string;
    employeeUid?: string;
    moneyTaken?: number;
    moneyRepaid?: number;
    moneyOwed?: number;
    status?: string;
    reference?: string;
    notes?: string;
  },
  isOwner: boolean
): Promise<void> {
  const safeDate = normalizeDateIso(updates.dateIso);
  const baseFields: Record<string, unknown> = {
    dateIso: safeDate,
    year: Number(safeDate.slice(0, 4)),
    monthKey: safeDate.slice(0, 7),
    amount: clampNum(updates.amount),
    quantity: clampNum(updates.quantity),
    unitPrice: clampNum(updates.unitPrice),
    party: clampStr(updates.party, 160),
    item: clampStr(updates.item, 240),
    paymentMethod: clampStr(updates.paymentMethod, 60),
    employeeName: clampStr(updates.employeeName, 120),
    moneyTaken: clampNum(updates.moneyTaken),
    moneyRepaid: clampNum(updates.moneyRepaid),
    moneyOwed: clampNum(updates.moneyOwed),
    status: normalizeStatus(updates.status),
    reference: clampStr(updates.reference, 100),
    notes: clampStr(updates.notes, 500),
    updatedAt: serverTimestamp(),
  };
  if (updates.employeeUid !== undefined) {
    baseFields.employeeUid = clampSafeUid(updates.employeeUid);
  }

  if (isOwner) {
    if (updates.storeId) baseFields.storeId = clampStr(updates.storeId, 128);
    if (updates.storeName) baseFields.storeName = clampStr(updates.storeName, 120);
    if (updates.category) baseFields.category = updates.category;
    if (updates.division) baseFields.division = updates.division;
  }

  try {
    await updateDoc(doc(db, 'ledgerEntries', entryId), baseFields);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ledgerEntries/${entryId}`);
  }
}

export async function deleteLedgerEntry(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'ledgerEntries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ledgerEntries/${entryId}`);
  }
}

export async function loadImportHistory(): Promise<ImportBatchDoc[]> {
  try {
    const q = query(collection(db, 'imports'), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : '';
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          spreadsheetId: String(data.spreadsheetId || ''),
          spreadsheetName: String(data.spreadsheetName || ''),
          sheetTitle: String(data.sheetTitle || ''),
          category: data.category as EntryCategory,
          division: data.division as StoreDivision,
          storeName: String(data.storeName || ''),
          recordsImported: Number(data.recordsImported) || 0,
          createdAtIso: ts,
        };
      })
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'imports');
  }
}

/**
 * Migrates normalized records from Google Sheets (or CSV) into Firestore.
 * Creates all referenced Stores FIRST so security rule `exists()` checks succeed.
 */
export async function importRecordsToFirestore(params: {
  batches: Array<{
    spreadsheetId: string;
    spreadsheetName: string;
    sheetTitle: string;
    category: EntryCategory;
    division: StoreDivision;
    storeName: string;
    records: NormalizedRecord[];
  }>;
  existingStores: StoreDoc[];
  onProgress?: (msg: string) => void;
}): Promise<{ storesCreated: number; entriesImported: number }> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');

  const { batches, existingStores, onProgress } = params;

  // Map existing stores by division::lowercaseName
  const storeMap = new Map<string, StoreDoc>();
  for (const s of existingStores) {
    storeMap.set(`${s.division}::${s.name.toLowerCase().trim()}`, s);
  }

  // Step 1: Collect & create missing stores first (deduplicated by both key & Firestore ID)
  const existingStoreIds = new Set(existingStores.map((s) => s.id));
  const missingStores: Array<{ key: string; id: string; name: string; division: StoreDivision }> = [];
  const registerMissing = (division: StoreDivision, rawName: string) => {
    const cleanName = clampStr(rawName, 120, 'Main Store');
    const key = `${division}::${cleanName.toLowerCase()}`;
    if (storeMap.has(key)) return;
    const candidateId = makeSafeId(`store_${division}`, cleanName);
    if (existingStoreIds.has(candidateId)) {
      const existing = existingStores.find((s) => s.id === candidateId);
      if (existing) {
        storeMap.set(key, existing);
        return;
      }
    }
    const alreadyQueued = missingStores.find((m) => m.id === candidateId);
    if (alreadyQueued) {
      storeMap.set(key, {
        id: alreadyQueued.id,
        ownerId: uid,
        name: alreadyQueued.name,
        division: alreadyQueued.division,
        location: '',
        managerName: '',
        active: true,
      });
      return;
    }
    missingStores.push({
      key,
      id: candidateId,
      name: cleanName,
      division,
    });
  };

  for (const b of batches) {
    const cleanName = clampStr(b.storeName, 120, 'Main Store');
    registerMissing(b.division, cleanName);
    for (const r of b.records) {
      registerMissing(b.division, r.storeName || cleanName);
    }
  }

  if (missingStores.length > 0) {
    onProgress?.(`Checking ${missingStores.length} store(s) in database…`);
    const checks = await Promise.all(
      missingStores.map(async (ms) => {
        try {
          const snap = await getDoc(doc(db, 'stores', ms.id));
          return { ms, exists: snap.exists(), data: snap.exists() ? (snap.data() as Partial<StoreDoc>) : null };
        } catch {
          return { ms, exists: false, data: null };
        }
      })
    );

    const toCreate = checks.filter((c) => !c.exists);
    for (const c of checks) {
      storeMap.set(c.ms.key, {
        id: c.ms.id,
        ownerId: c.data?.ownerId || uid,
        name: c.data?.name || c.ms.name,
        division: c.data?.division || c.ms.division,
        location: c.data?.location || '',
        managerName: c.data?.managerName || '',
        active: c.data?.active ?? true,
      });
    }

    if (toCreate.length > 0) {
      onProgress?.(`Creating ${toCreate.length} new store(s) in database…`);
      const storeBatch = writeBatch(db);
      for (const { ms } of toCreate) {
        storeBatch.set(doc(db, 'stores', ms.id), {
          ownerId: uid,
          name: ms.name,
          division: ms.division,
          location: '',
          managerName: '',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await storeBatch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'stores');
      }
    }
  }

  // Step 2: Commit ledger entries in chunks of 350
  let totalImported = 0;
  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    const b = batches[bIdx];
    const records = b.records;
    onProgress?.(
      `Importing tab ${bIdx + 1} of ${batches.length}: ${b.sheetTitle} (${records.length} rows)…`
    );

    const chunkSize = 350;
    for (let i = 0; i < records.length; i += chunkSize) {
      const chunk = records.slice(i, i + chunkSize);
      const batch = writeBatch(db);

      for (let j = 0; j < chunk.length; j++) {
        const rec = chunk[j];
        const targetStoreName = clampStr(rec.storeName || b.storeName, 120, b.storeName);
        const storeDoc =
          storeMap.get(`${b.division}::${targetStoreName.toLowerCase()}`) ||
          storeMap.get(`${b.division}::${b.storeName.toLowerCase()}`);
        if (!storeDoc) continue;

        const entryId = makeSafeId(
          'imp',
          `${b.spreadsheetId.slice(0, 12)}_${b.sheetTitle.slice(0, 12)}_${rec.rowIndex1Based || i + j}`
        );

        const payload = buildLedgerPayload(
          {
            ownerId: uid,
            storeId: storeDoc.id,
            storeName: storeDoc.name,
            category: b.category,
            division: b.division,
            dateIso: rec.dateIso || new Date().toISOString().slice(0, 10),
            amount: rec.amount,
            quantity: rec.quantity ?? 0,
            unitPrice: rec.unitPrice ?? 0,
            party: rec.party,
            item: rec.item,
            paymentMethod: rec.paymentMethod,
            employeeName: rec.employeeName,
            moneyTaken: rec.moneyTaken,
            moneyRepaid: rec.moneyRepaid,
            moneyOwed: rec.moneyOwed,
            status: rec.status,
            reference: rec.reference,
            notes: rec.notes,
            source: 'sheets_import',
          },
          uid,
          true
        );

        batch.set(doc(db, 'ledgerEntries', entryId), payload);
      }

      try {
        await batch.commit();
        totalImported += chunk.length;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'ledgerEntries');
      }
    }

    // Step 3: Record audit batch doc
    const importId = makeSafeId('batch');
    try {
      await setDoc(doc(db, 'imports', importId), {
        ownerId: uid,
        spreadsheetId: clampStr(b.spreadsheetId, 128, 'csv_upload'),
        spreadsheetName: clampStr(b.spreadsheetName, 200, 'Spreadsheet'),
        sheetTitle: clampStr(b.sheetTitle, 200, 'Sheet'),
        category: b.category,
        division: b.division,
        storeName: clampStr(b.storeName, 120, 'Store'),
        recordsImported: records.length,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `imports/${importId}`);
    }
  }

  return {
    storesCreated: missingStores.length,
    entriesImported: totalImported,
  };
}

// ===== Role Invites (Pre-assign Roles by Email) =====

export function roleToDivisionScope(role: UserRole): 'all' | 'wholesale' | 'retail' {
  return role === 'owner'
    ? 'all'
    : role === 'wholesale_manager'
    ? 'wholesale'
    : 'retail';
}

export async function loadRoleInvites(): Promise<RoleInviteDoc[]> {
  try {
    const q = query(collection(db, 'roleInvites'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const ts = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : '';
      return {
        id: d.id,
        ownerId: String(data.ownerId || ''),
        email: String(data.email || d.id),
        displayName: String(data.displayName || ''),
        role: data.role as UserRole,
        divisionScope: data.divisionScope as RoleInviteDoc['divisionScope'],
        assignedStores: Array.isArray(data.assignedStores) ? data.assignedStores : [],
        createdAtIso: ts,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'roleInvites');
  }
}

export async function upsertRoleInvite(input: {
  email: string;
  displayName: string;
  role: UserRole;
  assignedStores?: string[];
  existingUsers: UserProfileDoc[];
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const cleanEmail = input.email.trim().toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(cleanEmail)) {
    throw new Error('Please enter a valid Google email address.');
  }
  const cleanName = clampStr(input.displayName || cleanEmail.split('@')[0], 120, 'Manager');
  const divisionScope = roleToDivisionScope(input.role);
  const assignedStores = (input.assignedStores || [])
    .slice(0, 20)
    .map((s) => clampStr(s, 120));

  // If this user has already signed in before, update their live profile too
  const matchedUser = input.existingUsers.find(
    (u) => u.email.trim().toLowerCase() === cleanEmail
  );
  if (matchedUser && matchedUser.uid !== uid) {
    await updateUserRole(matchedUser.uid, input.role, assignedStores);
  }

  const ref = doc(db, 'roleInvites', cleanEmail);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName: cleanName,
        role: input.role,
        divisionScope,
        assignedStores,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        email: cleanEmail,
        displayName: cleanName,
        role: input.role,
        divisionScope,
        assignedStores,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `roleInvites/${cleanEmail}`);
  }
}

export async function deleteRoleInvite(emailId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'roleInvites', emailId.toLowerCase()));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `roleInvites/${emailId}`);
  }
}

// ===== Daily Store Cashbook (CCB 2026 Format) =====

export async function loadDailySheetRows(
  role: UserRole,
  maxItems = 1000,
  assignedStoreIds: string[] = []
): Promise<DailySheetRowDoc[]> {
  try {
    const cleanStoreIds = Array.from(
      new Set(assignedStoreIds.map((s) => s.trim()).filter(Boolean))
    ).slice(0, 30);
    if (role === 'staff' && cleanStoreIds.length === 0) return [];
    const colRef = collection(db, 'dailySheets');
    const q =
      role === 'owner'
        ? query(colRef, limit(maxItems))
        : role === 'staff'
        ? query(
            colRef,
            cleanStoreIds.length === 1
              ? where('storeId', '==', cleanStoreIds[0])
              : where('storeId', 'in', cleanStoreIds),
            limit(maxItems)
          )
        : query(
            colRef,
            where('division', '==', role === 'wholesale_manager' ? 'wholesale' : 'retail'),
            limit(maxItems)
          );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const x = d.data();
        return {
          id: d.id,
          ownerId: String(x.ownerId || ''),
          createdBy: String(x.createdBy || ''),
          storeId: String(x.storeId || ''),
          storeName: String(x.storeName || ''),
          division: x.division === 'wholesale' ? 'wholesale' : 'retail',
          dateIso: String(x.dateIso || ''),
          year: Number(x.year) || 2026,
          monthKey: String(x.monthKey || ''),
          netCash: Number(x.netCash) || 0,
          cardSale: Number(x.cardSale) || 0,
          eftSale: Number(x.eftSale) || 0,
          totalSale: Number(x.totalSale) || 0,
          tillCashOut: Number(x.tillCashOut) || 0,
          expense: Number(x.expense) || 0,
          expenseDetails: String(x.expenseDetails || ''),
          stockTransferIn: Number(x.stockTransferIn) || 0,
          purchases: Number(x.purchases) || 0,
          cashIn: Number(x.cashIn) || 0,
          cashOut: Number(x.cashOut) || 0,
          remarks: String(x.remarks || ''),
        } as DailySheetRowDoc;
      })
      .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'dailySheets');
  }
}

export async function saveDailySheetRow(input: {
  id?: string;
  ownerId: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  dateIso: string;
  netCash: number;
  cardSale: number;
  eftSale: number;
  tillCashOut: number;
  expense: number;
  expenseDetails: string;
  stockTransferIn: number;
  purchases: number;
  cashIn: number;
  cashOut: number;
  remarks: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const safeDate = normalizeDateIso(input.dateIso);
  const netCash = clampNum(input.netCash);
  const cardSale = clampNum(input.cardSale);
  const eftSale = clampNum(input.eftSale);
  const totalSale = clampNum(netCash + cardSale + eftSale);

  const mutable = {
    dateIso: safeDate,
    year: Number(safeDate.slice(0, 4)),
    monthKey: safeDate.slice(0, 7),
    netCash,
    cardSale,
    eftSale,
    totalSale,
    tillCashOut: clampNum(input.tillCashOut),
    expense: clampNum(input.expense),
    expenseDetails: clampStr(input.expenseDetails, 300),
    stockTransferIn: clampNum(input.stockTransferIn),
    purchases: clampNum(input.purchases),
    cashIn: clampNum(input.cashIn),
    cashOut: clampNum(input.cashOut),
    remarks: clampStr(input.remarks, 300),
    updatedAt: serverTimestamp(),
  };

  if (input.id) {
    try {
      await updateDoc(doc(db, 'dailySheets', input.id), mutable);
      return input.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `dailySheets/${input.id}`);
    }
  }

  const rowId = makeSafeId('day', `${input.storeId.slice(0, 20)}_${safeDate}_${Date.now().toString(36)}`);
  try {
    await setDoc(doc(db, 'dailySheets', rowId), {
      ownerId: clampStr(input.ownerId, 128, uid),
      createdBy: uid,
      storeId: clampStr(input.storeId, 128),
      storeName: clampStr(input.storeName, 120, 'Store'),
      division: input.division === 'wholesale' ? 'wholesale' : 'retail',
      ...mutable,
      createdAt: serverTimestamp(),
    });
    return rowId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `dailySheets/${rowId}`);
  }
}

export async function deleteDailySheetRow(rowId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'dailySheets', rowId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `dailySheets/${rowId}`);
  }
}

export async function loadDailySheetSummaries(
  role: UserRole,
  assignedStoreIds: string[] = []
): Promise<DailySheetSummaryDoc[]> {
  try {
    const cleanStoreIds = Array.from(
      new Set(assignedStoreIds.map((s) => s.trim()).filter(Boolean))
    ).slice(0, 30);
    if (role === 'staff' && cleanStoreIds.length === 0) return [];
    const colRef = collection(db, 'dailySheetSummaries');
    const q =
      role === 'owner'
        ? query(colRef, limit(500))
        : role === 'staff'
        ? query(
            colRef,
            cleanStoreIds.length === 1
              ? where('storeId', '==', cleanStoreIds[0])
              : where('storeId', 'in', cleanStoreIds),
            limit(500)
          )
        : query(
            colRef,
            where('division', '==', role === 'wholesale_manager' ? 'wholesale' : 'retail'),
            limit(500)
          );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        ownerId: String(x.ownerId || ''),
        storeId: String(x.storeId || ''),
        storeName: String(x.storeName || ''),
        division: x.division === 'wholesale' ? 'wholesale' : 'retail',
        monthKey: String(x.monthKey || ''),
        openingCash: Number(x.openingCash) || 0,
        rent: Number(x.rent) || 0,
        otherExpenses: Number(x.otherExpenses) || 0,
        stockValue: Number(x.stockValue) || 0,
        balanceReceivable: Number(x.balanceReceivable) || 0,
        balancePayable: Number(x.balancePayable) || 0,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'dailySheetSummaries');
  }
}

export async function saveDailySheetSummary(input: {
  ownerId: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  monthKey: string;
  openingCash: number;
  rent: number;
  otherExpenses: number;
  stockValue: number;
  balanceReceivable: number;
  balancePayable: number;
}): Promise<DailySheetSummaryDoc> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const summaryId = makeSafeId('sum', `${input.storeId.slice(0, 60)}__${input.monthKey}`);
  const ref = doc(db, 'dailySheetSummaries', summaryId);
  const mutable = {
    openingCash: clampNum(input.openingCash),
    rent: clampNum(input.rent),
    otherExpenses: clampNum(input.otherExpenses),
    stockValue: clampNum(input.stockValue),
    balanceReceivable: clampNum(input.balanceReceivable),
    balancePayable: clampNum(input.balancePayable),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, mutable);
    } else {
      await setDoc(ref, {
        ownerId: clampStr(input.ownerId, 128, uid),
        storeId: clampStr(input.storeId, 128),
        storeName: clampStr(input.storeName, 120, 'Store'),
        division: input.division === 'wholesale' ? 'wholesale' : 'retail',
        monthKey: clampStr(input.monthKey, 7, '2027-01'),
        ...mutable,
      });
    }
    return {
      id: summaryId,
      ownerId: input.ownerId || uid,
      storeId: input.storeId,
      storeName: input.storeName,
      division: input.division,
      monthKey: input.monthKey,
      openingCash: mutable.openingCash,
      rent: mutable.rent,
      otherExpenses: mutable.otherExpenses,
      stockValue: mutable.stockValue,
      balanceReceivable: mutable.balanceReceivable,
      balancePayable: mutable.balancePayable,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `dailySheetSummaries/${summaryId}`);
  }
}

// ===== Rand <-> RMB Supplier Exchange Ledger =====

function normalizeEntryTime(raw: string | undefined | null): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  return /^\d{2}:\d{2}(:\d{2})?$/.test(s) ? s : '';
}

export function resolveRmbSheetFormat(
  agentName: string,
  explicit?: RmbSheetFormat | string
): RmbSheetFormat {
  if (explicit === 'rand_balance' || explicit === 'rmb_balance') return explicit;
  return agentName.trim().toUpperCase() === 'TARIQ' ? 'rand_balance' : 'rmb_balance';
}

export async function loadRmbLedgerEntries(
  maxItems = 1000
): Promise<RmbLedgerEntryDoc[]> {
  try {
    const q = query(collection(db, 'rmbLedger'), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const x = d.data();
        return {
          id: d.id,
          ownerId: String(x.ownerId || ''),
          createdBy: String(x.createdBy || ''),
          agentName: String(x.agentName || 'JOE'),
          dateIso: String(x.dateIso || ''),
          entryTime: normalizeEntryTime(x.entryTime),
          year: Number(x.year) || 2026,
          monthKey: String(x.monthKey || ''),
          entryType: (x.entryType === 'payout' || x.entryType === 'opening'
            ? x.entryType
            : 'deposit') as RmbEntryType,
          foreignCurrency: (x.foreignCurrency === 'PKR' ? 'PKR' : 'RMB') as RmbForeignCurrency,
          description: String(x.description || ''),
          randAmount: Number(x.randAmount) || 0,
          exchangeRate: Number(x.exchangeRate) || 0,
          rmbIn: Number(x.rmbIn) || 0,
          pkrAmount: Number(x.pkrAmount) || 0,
          takenRmb: Number(x.takenRmb) || 0,
          sourceStoreId: typeof x.sourceStoreId === 'string' ? x.sourceStoreId : '',
          sourceStoreName: typeof x.sourceStoreName === 'string' ? x.sourceStoreName : '',
          linkedDailySheetId:
            typeof x.linkedDailySheetId === 'string' ? x.linkedDailySheetId : '',
          linkedCashOutAmount: Number(x.linkedCashOutAmount) || 0,
          notes: String(x.notes || ''),
        };
      })
      .sort((a, b) => {
        const typeOrder = (t: RmbEntryType) => (t === 'opening' ? 0 : 1);
        return (
          a.dateIso.localeCompare(b.dateIso) ||
          typeOrder(a.entryType) - typeOrder(b.entryType) ||
          (a.entryTime || '').localeCompare(b.entryTime || '')
        );
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rmbLedger');
  }
}

function stripRemarkTag(remarks: string, tag: string): string {
  if (!tag) return remarks;
  return remarks
    .split(' | ')
    .map((part) => part.trim())
    .filter((part) => part && part !== tag.trim())
    .join(' | ');
}

function appendRemarkTag(remarks: string, tag: string, oldTag?: string): string {
  const cleaned = oldTag ? stripRemarkTag(remarks, oldTag) : remarks.trim();
  const safeTag = tag.trim();
  if (!safeTag) return clampStr(cleaned, 300);
  const parts = cleaned
    ? cleaned
        .split(' | ')
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  if (!parts.includes(safeTag)) parts.push(safeTag);
  return clampStr(parts.join(' | '), 300);
}

export async function syncAgentPaymentDailySheetCashOut(params: {
  oldDailySheetId?: string;
  oldAmount?: number;
  oldRemarkTag?: string;
  targetStore?: StoreDoc | null;
  targetDateIso: string;
  targetAmount: number;
  targetRemarkTag: string;
  existingTargetRowId?: string;
  ownerId: string;
}): Promise<{
  sourceStoreId: string;
  sourceStoreName: string;
  linkedDailySheetId: string;
  linkedCashOutAmount: number;
}> {
  const oldRowId = clampSafeUid(params.oldDailySheetId);
  const oldAmt = Math.max(0, clampNum(params.oldAmount));
  const safeNewAmt = Math.max(0, clampNum(params.targetAmount));
  const hasNewLink = Boolean(params.targetStore && safeNewAmt > 0);
  const safeDate = normalizeDateIso(params.targetDateIso);
  const candidateTargetRowId = hasNewLink
    ? clampSafeUid(params.existingTargetRowId)
    : '';
  const isSameRow = Boolean(hasNewLink && oldRowId && oldRowId === candidateTargetRowId);

  // If old linkage is on a different row (or removed), reverse old Cash Out first.
  if (oldRowId && oldAmt > 0 && !isSameRow) {
    try {
      const oldRef = doc(db, 'dailySheets', oldRowId);
      const oldSnap = await getDoc(oldRef);
      if (oldSnap.exists()) {
        const x = oldSnap.data();
        const prevCashOut = Number(x.cashOut) || 0;
        const nextCashOut = clampNum(Math.max(0, prevCashOut - oldAmt));
        const nextRemarks = stripRemarkTag(String(x.remarks || ''), params.oldRemarkTag || '');
        await updateDoc(oldRef, {
          cashOut: nextCashOut,
          remarks: clampStr(nextRemarks, 300),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `dailySheets/${oldRowId}`);
    }
  }

  if (!hasNewLink || !params.targetStore) {
    return {
      sourceStoreId: '',
      sourceStoreName: '',
      linkedDailySheetId: '',
      linkedCashOutAmount: 0,
    };
  }

  const store = params.targetStore;

  if (candidateTargetRowId) {
    try {
      const targetRef = doc(db, 'dailySheets', candidateTargetRowId);
      const targetSnap = await getDoc(targetRef);
      if (targetSnap.exists()) {
        const x = targetSnap.data();
        const prevCashOut = Number(x.cashOut) || 0;
        const subtractOld = isSameRow ? oldAmt : 0;
        const nextCashOut = clampNum(Math.max(0, prevCashOut - subtractOld + safeNewAmt));
        const nextRemarks = appendRemarkTag(
          String(x.remarks || ''),
          params.targetRemarkTag,
          isSameRow ? params.oldRemarkTag : undefined
        );
        await updateDoc(targetRef, {
          cashOut: nextCashOut,
          remarks: nextRemarks,
          updatedAt: serverTimestamp(),
        });
        return {
          sourceStoreId: clampStr(store.id, 128),
          sourceStoreName: clampStr(store.name, 120, 'Store'),
          linkedDailySheetId: candidateTargetRowId,
          linkedCashOutAmount: safeNewAmt,
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `dailySheets/${candidateTargetRowId}`);
    }
  }

  const createdRowId = await saveDailySheetRow({
    ownerId: store.ownerId || params.ownerId,
    storeId: store.id,
    storeName: store.name,
    division: store.division,
    dateIso: safeDate,
    netCash: 0,
    cardSale: 0,
    eftSale: 0,
    tillCashOut: 0,
    expense: 0,
    expenseDetails: '',
    stockTransferIn: 0,
    purchases: 0,
    cashIn: 0,
    cashOut: safeNewAmt,
    remarks: clampStr(params.targetRemarkTag, 300),
  });

  return {
    sourceStoreId: clampStr(store.id, 128),
    sourceStoreName: clampStr(store.name, 120, 'Store'),
    linkedDailySheetId: createdRowId,
    linkedCashOutAmount: safeNewAmt,
  };
}

export async function syncDailySheetCashColumn(params: {
  column: 'cashIn' | 'cashOut';
  oldDailySheetId?: string;
  oldColumn?: 'cashIn' | 'cashOut' | '';
  oldAmount?: number;
  oldRemarkTag?: string;
  targetStore?: StoreDoc | null;
  targetDateIso: string;
  targetAmount: number;
  targetRemarkTag: string;
  existingTargetRowId?: string;
  ownerId: string;
}): Promise<{
  storeId: string;
  storeName: string;
  linkedDailySheetId: string;
  linkedField: 'cashIn' | 'cashOut' | '';
  linkedAmount: number;
}> {
  const oldRowId = clampSafeUid(params.oldDailySheetId);
  const oldCol: 'cashIn' | 'cashOut' = params.oldColumn === 'cashOut' ? 'cashOut' : 'cashIn';
  const oldAmt = Math.max(0, clampNum(params.oldAmount));
  const safeNewAmt = Math.max(0, clampNum(params.targetAmount));
  const hasNewLink = Boolean(params.targetStore && safeNewAmt > 0);
  const safeDate = normalizeDateIso(params.targetDateIso);
  const candidateTargetRowId = hasNewLink ? clampSafeUid(params.existingTargetRowId) : '';
  const isSameRowAndCol = Boolean(
    hasNewLink && oldRowId && oldRowId === candidateTargetRowId && oldCol === params.column
  );

  // Reverse previous link if moved to a different row/column or removed.
  if (oldRowId && oldAmt > 0 && !isSameRowAndCol) {
    try {
      const oldRef = doc(db, 'dailySheets', oldRowId);
      const oldSnap = await getDoc(oldRef);
      if (oldSnap.exists()) {
        const x = oldSnap.data();
        const prevVal = Number(x[oldCol]) || 0;
        const nextVal = clampNum(Math.max(0, prevVal - oldAmt));
        const nextRemarks = stripRemarkTag(String(x.remarks || ''), params.oldRemarkTag || '');
        await updateDoc(oldRef, {
          [oldCol]: nextVal,
          remarks: clampStr(nextRemarks, 300),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `dailySheets/${oldRowId}`);
    }
  }

  if (!hasNewLink || !params.targetStore) {
    return {
      storeId: '',
      storeName: '',
      linkedDailySheetId: '',
      linkedField: '',
      linkedAmount: 0,
    };
  }

  const store = params.targetStore;

  if (candidateTargetRowId) {
    try {
      const targetRef = doc(db, 'dailySheets', candidateTargetRowId);
      const targetSnap = await getDoc(targetRef);
      if (targetSnap.exists()) {
        const x = targetSnap.data();
        const prevVal = Number(x[params.column]) || 0;
        const subtractOld = isSameRowAndCol ? oldAmt : 0;
        const nextVal = clampNum(Math.max(0, prevVal - subtractOld + safeNewAmt));
        const nextRemarks = appendRemarkTag(
          String(x.remarks || ''),
          params.targetRemarkTag,
          isSameRowAndCol ? params.oldRemarkTag : undefined
        );
        await updateDoc(targetRef, {
          [params.column]: nextVal,
          remarks: nextRemarks,
          updatedAt: serverTimestamp(),
        });
        return {
          storeId: clampStr(store.id, 128),
          storeName: clampStr(store.name, 120, 'Store'),
          linkedDailySheetId: candidateTargetRowId,
          linkedField: params.column,
          linkedAmount: safeNewAmt,
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `dailySheets/${candidateTargetRowId}`);
    }
  }

  const createdRowId = await saveDailySheetRow({
    ownerId: store.ownerId || params.ownerId,
    storeId: store.id,
    storeName: store.name,
    division: store.division,
    dateIso: safeDate,
    netCash: 0,
    cardSale: 0,
    eftSale: 0,
    tillCashOut: 0,
    expense: 0,
    expenseDetails: '',
    stockTransferIn: 0,
    purchases: 0,
    cashIn: params.column === 'cashIn' ? safeNewAmt : 0,
    cashOut: params.column === 'cashOut' ? safeNewAmt : 0,
    remarks: clampStr(params.targetRemarkTag, 300),
  });

  return {
    storeId: clampStr(store.id, 128),
    storeName: clampStr(store.name, 120, 'Store'),
    linkedDailySheetId: createdRowId,
    linkedField: params.column,
    linkedAmount: safeNewAmt,
  };
}

export async function saveRmbLedgerEntry(input: {
  id?: string;
  ownerId?: string;
  agentName: string;
  dateIso: string;
  entryTime?: string;
  entryType: RmbEntryType;
  foreignCurrency?: RmbForeignCurrency;
  description: string;
  randAmount: number;
  exchangeRate: number;
  rmbIn: number;
  pkrAmount?: number;
  takenRmb: number;
  sourceStoreId?: string;
  sourceStoreName?: string;
  linkedDailySheetId?: string;
  linkedCashOutAmount?: number;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const safeDate = normalizeDateIso(input.dateIso);
  const safeTime = normalizeEntryTime(input.entryTime);
  const safeForeignCurrency: RmbForeignCurrency =
    input.foreignCurrency === 'PKR' ? 'PKR' : 'RMB';
  const mutable = {
    agentName: clampStr(input.agentName, 80, 'JOE'),
    dateIso: safeDate,
    entryTime: safeTime,
    year: Number(safeDate.slice(0, 4)),
    monthKey: safeDate.slice(0, 7),
    entryType: input.entryType,
    foreignCurrency: safeForeignCurrency,
    description: clampStr(input.description, 200, input.entryType === 'opening' ? 'Opening Balance' : 'Transaction'),
    randAmount: clampNum(input.randAmount),
    exchangeRate: clampNum(input.exchangeRate),
    rmbIn: clampNum(input.rmbIn),
    pkrAmount: clampNum(input.pkrAmount),
    takenRmb: clampNum(input.takenRmb),
    sourceStoreId: clampSafeUid(input.sourceStoreId),
    sourceStoreName: clampStr(input.sourceStoreName, 120),
    linkedDailySheetId: clampSafeUid(input.linkedDailySheetId),
    linkedCashOutAmount: clampNum(input.linkedCashOutAmount),
    notes: clampStr(input.notes, 300),
    updatedAt: serverTimestamp(),
  };

  if (input.id) {
    try {
      await updateDoc(doc(db, 'rmbLedger', input.id), mutable);
      return input.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `rmbLedger/${input.id}`);
    }
  }

  const entryId = makeSafeId('rmb');
  try {
    await setDoc(doc(db, 'rmbLedger', entryId), {
      ownerId: clampStr(input.ownerId, 128, uid),
      createdBy: uid,
      ...mutable,
      createdAt: serverTimestamp(),
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `rmbLedger/${entryId}`);
  }
}

export async function deleteRmbLedgerEntry(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'rmbLedger', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `rmbLedger/${entryId}`);
  }
}

// ===== Persistent Rand <-> RMB Exchange Agents =====

export async function loadRmbAgents(maxItems = 200): Promise<RmbAgentDoc[]> {
  try {
    const q = query(collection(db, 'rmbAgents'), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const x = d.data();
        const name = String(x.name || '').toUpperCase();
        return {
          id: d.id,
          ownerId: String(x.ownerId || ''),
          createdBy: String(x.createdBy || ''),
          name,
          sheetFormat: resolveRmbSheetFormat(name, x.sheetFormat),
          notes: String(x.notes || ''),
          active: x.active !== false,
        };
      })
      .filter((a) => Boolean(a.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'rmbAgents');
  }
}

export async function createRmbAgent(input: {
  ownerId?: string;
  name: string;
  sheetFormat?: RmbSheetFormat;
  notes?: string;
}): Promise<RmbAgentDoc> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const cleanName = clampStr(input.name, 80).toUpperCase();
  if (!cleanName) throw new Error('Enter an agent name.');
  const safeFormat = resolveRmbSheetFormat(cleanName, input.sheetFormat);

  const agentId = makeSafeId('agent', cleanName);
  const ref = doc(db, 'rmbAgents', agentId);
  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Partial<RmbAgentDoc>;
      const existingName = String(existingData.name || cleanName).toUpperCase();
      if (input.sheetFormat && existingData.sheetFormat !== input.sheetFormat) {
        await updateDoc(ref, {
          sheetFormat: safeFormat,
          updatedAt: serverTimestamp(),
        });
      }
      return {
        id: existingSnap.id,
        ownerId: String(existingData.ownerId || input.ownerId || uid),
        createdBy: String(existingData.createdBy || uid),
        name: existingName,
        sheetFormat: input.sheetFormat
          ? safeFormat
          : resolveRmbSheetFormat(existingName, existingData.sheetFormat),
        notes: String(existingData.notes || ''),
        active: existingData.active !== false,
      };
    }

    const payload = {
      ownerId: clampStr(input.ownerId, 128, uid),
      createdBy: uid,
      name: cleanName,
      sheetFormat: safeFormat,
      notes: clampStr(input.notes, 200),
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      id: agentId,
      ownerId: payload.ownerId,
      createdBy: payload.createdBy,
      name: payload.name,
      sheetFormat: payload.sheetFormat,
      notes: payload.notes,
      active: payload.active,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `rmbAgents/${agentId}`);
  }
}

export async function updateRmbAgentFormat(
  agentId: string,
  sheetFormat: RmbSheetFormat
): Promise<void> {
  try {
    await updateDoc(doc(db, 'rmbAgents', agentId), {
      sheetFormat,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `rmbAgents/${agentId}`);
  }
}

export async function deleteRmbAgent(agentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'rmbAgents', agentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `rmbAgents/${agentId}`);
  }
}

// ===== Suppliers Directory =====

const VALID_SUPPLIER_CURRENCIES: SupplierCurrency[] = ['ZAR', 'RMB', 'USD', 'OTHER'];

function sanitizeEnerpizeId(raw: string | undefined | null): string {
  const s = clampStr(raw, 64).replace(/[^a-zA-Z0-9_-]/g, '');
  return s.slice(0, 64);
}

function sanitizeOptionalDateIso(raw: string | undefined | null): string {
  const s = String(raw ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

export async function loadSuppliers(maxItems = 500): Promise<SupplierDoc[]> {
  try {
    const q = query(collection(db, 'suppliers'), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const x = d.data();
        const curr = String(x.currency || 'ZAR').toUpperCase() as SupplierCurrency;
        const enerpizeId = sanitizeEnerpizeId(
          typeof x.enerpizeId === 'string' ? x.enerpizeId : ''
        );
        const enerpizeSyncedAt = sanitizeOptionalDateIso(
          typeof x.enerpizeSyncedAt === 'string' ? x.enerpizeSyncedAt : ''
        );
        return {
          id: d.id,
          ownerId: String(x.ownerId || ''),
          createdBy: String(x.createdBy || ''),
          name: String(x.name || ''),
          contactName: String(x.contactName || ''),
          phone: String(x.phone || ''),
          country: String(x.country || ''),
          currency: VALID_SUPPLIER_CURRENCIES.includes(curr) ? curr : 'ZAR',
          notes: String(x.notes || ''),
          active: x.active !== false,
          ...(enerpizeId ? { enerpizeId } : {}),
          ...(enerpizeSyncedAt ? { enerpizeSyncedAt } : {}),
        };
      })
      .filter((s) => Boolean(s.name))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'suppliers');
  }
}

export async function createSupplier(input: {
  ownerId?: string;
  name: string;
  contactName?: string;
  phone?: string;
  country?: string;
  currency: SupplierCurrency;
  notes?: string;
  active?: boolean;
  enerpizeId?: string;
  enerpizeSyncedAt?: string;
}): Promise<SupplierDoc> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const cleanName = clampStr(input.name, 120);
  if (!cleanName) throw new Error('Enter a supplier name.');

  const safeEnerpizeId = sanitizeEnerpizeId(input.enerpizeId);
  const safeEnerpizeSyncedAt = sanitizeOptionalDateIso(input.enerpizeSyncedAt);

  let supplierId = safeEnerpizeId
    ? makeSafeId('sup_epz', safeEnerpizeId)
    : makeSafeId('sup', cleanName);
  try {
    const existingSnap = await getDoc(doc(db, 'suppliers', supplierId));
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Partial<SupplierDoc>;
      if (String(existingData.name || '').trim().toLowerCase() === cleanName.toLowerCase()) {
        throw new Error(
          `A supplier named "${cleanName}" already exists. You can edit it from the list instead.`
        );
      }
      supplierId = makeSafeId('sup', `${cleanName}_${Date.now().toString(36)}`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already exists')) {
      throw err;
    }
  }

  const safeCurrency: SupplierCurrency = VALID_SUPPLIER_CURRENCIES.includes(input.currency)
    ? input.currency
    : 'ZAR';
  const payload: Record<string, unknown> = {
    ownerId: clampStr(input.ownerId, 128, uid),
    createdBy: uid,
    name: cleanName,
    contactName: clampStr(input.contactName, 120),
    phone: clampStr(input.phone, 60),
    country: clampStr(input.country, 80),
    currency: safeCurrency,
    notes: clampStr(input.notes, 300),
    active: input.active ?? true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (safeEnerpizeId) payload.enerpizeId = safeEnerpizeId;
  if (safeEnerpizeSyncedAt) payload.enerpizeSyncedAt = safeEnerpizeSyncedAt;

  try {
    await setDoc(doc(db, 'suppliers', supplierId), payload);
    return {
      id: supplierId,
      ownerId: String(payload.ownerId),
      createdBy: uid,
      name: cleanName,
      contactName: String(payload.contactName),
      phone: String(payload.phone),
      country: String(payload.country),
      currency: safeCurrency,
      notes: String(payload.notes),
      active: Boolean(payload.active),
      ...(safeEnerpizeId ? { enerpizeId: safeEnerpizeId } : {}),
      ...(safeEnerpizeSyncedAt ? { enerpizeSyncedAt: safeEnerpizeSyncedAt } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `suppliers/${supplierId}`);
  }
}

export async function updateSupplier(
  supplierId: string,
  updates: {
    name: string;
    contactName?: string;
    phone?: string;
    country?: string;
    currency: SupplierCurrency;
    notes?: string;
    active: boolean;
    enerpizeId?: string;
    enerpizeSyncedAt?: string;
  }
): Promise<void> {
  const safeCurrency: SupplierCurrency = VALID_SUPPLIER_CURRENCIES.includes(updates.currency)
    ? updates.currency
    : 'ZAR';
  const patch: Record<string, unknown> = {
    name: clampStr(updates.name, 120, 'Supplier'),
    contactName: clampStr(updates.contactName, 120),
    phone: clampStr(updates.phone, 60),
    country: clampStr(updates.country, 80),
    currency: safeCurrency,
    notes: clampStr(updates.notes, 300),
    active: Boolean(updates.active),
    updatedAt: serverTimestamp(),
  };
  if (updates.enerpizeId !== undefined) {
    patch.enerpizeId = sanitizeEnerpizeId(updates.enerpizeId);
  }
  if (updates.enerpizeSyncedAt !== undefined) {
    patch.enerpizeSyncedAt = sanitizeOptionalDateIso(updates.enerpizeSyncedAt);
  }
  try {
    await updateDoc(doc(db, 'suppliers', supplierId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `suppliers/${supplierId}`);
  }
}

export async function deleteSupplier(supplierId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'suppliers', supplierId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `suppliers/${supplierId}`);
  }
}

// ===== A2 Warehouse Ledger (China/Local POs, 7% Branch Transfers & Payments) =====

const VALID_WAREHOUSE_TYPES: WarehouseEntryType[] = [
  'opening',
  'po_china',
  'po_local',
  'transfer_out',
  'branch_payment',
  'other_payment',
  'other_charge',
  'branch_expense',
];

export async function loadWarehouseEntries(maxItems = 1500): Promise<WarehouseEntryDoc[]> {
  try {
    const q = query(collection(db, 'warehouseLedger'), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const x = d.data();
        const rawType = String(x.entryType || 'transfer_out') as WarehouseEntryType;
        const rawField = String(x.linkedDailySheetField || '');
        return {
          id: d.id,
          ownerId: String(x.ownerId || ''),
          createdBy: String(x.createdBy || ''),
          dateIso: String(x.dateIso || ''),
          year: Number(x.year) || 2027,
          monthKey: String(x.monthKey || ''),
          entryType: VALID_WAREHOUSE_TYPES.includes(rawType) ? rawType : 'transfer_out',
          branchId: String(x.branchId || ''),
          branchName: String(x.branchName || ''),
          poReference: String(x.poReference || ''),
          supplierName: String(x.supplierName || ''),
          description: String(x.description || ''),
          costAmount: Number(x.costAmount) || 0,
          markupPercent: Number(x.markupPercent) || 0,
          markupAmount: Number(x.markupAmount) || 0,
          totalAmount: Number(x.totalAmount) || 0,
          paymentMethod: String(x.paymentMethod || ''),
          expenseCategory: String(x.expenseCategory || ''),
          sourceStoreId: String(x.sourceStoreId || ''),
          sourceStoreName: String(x.sourceStoreName || ''),
          targetStoreId: String(x.targetStoreId || ''),
          targetStoreName: String(x.targetStoreName || ''),
          linkedDailySheetId: String(x.linkedDailySheetId || ''),
          linkedDailySheetField:
            rawField === 'cashIn' || rawField === 'cashOut' ? rawField : '',
          linkedDailySheetAmount: Number(x.linkedDailySheetAmount) || 0,
          linkedRmbAgent: String(x.linkedRmbAgent || ''),
          linkedRmbEntryId: String(x.linkedRmbEntryId || ''),
          linkedRmbAmount: Number(x.linkedRmbAmount) || 0,
          notes: String(x.notes || ''),
        } as WarehouseEntryDoc;
      })
      .sort(
        (a, b) =>
          a.dateIso.localeCompare(b.dateIso) ||
          (a.entryType === 'opening' ? -1 : b.entryType === 'opening' ? 1 : 0) ||
          a.id.localeCompare(b.id)
      );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'warehouseLedger');
  }
}

export async function saveWarehouseEntry(input: {
  id?: string;
  ownerId: string;
  dateIso: string;
  entryType: WarehouseEntryType;
  branchId?: string;
  branchName?: string;
  poReference?: string;
  supplierName?: string;
  description: string;
  costAmount: number;
  markupPercent: number;
  markupAmount: number;
  totalAmount: number;
  paymentMethod?: string;
  expenseCategory?: string;
  sourceStoreId?: string;
  sourceStoreName?: string;
  targetStoreId?: string;
  targetStoreName?: string;
  linkedDailySheetId?: string;
  linkedDailySheetField?: 'cashIn' | 'cashOut' | '';
  linkedDailySheetAmount?: number;
  linkedRmbAgent?: string;
  linkedRmbEntryId?: string;
  linkedRmbAmount?: number;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const safeDate = normalizeDateIso(input.dateIso);
  const safeType: WarehouseEntryType = VALID_WAREHOUSE_TYPES.includes(input.entryType)
    ? input.entryType
    : 'transfer_out';
  const safeMarkupPct = Math.max(0, Math.min(100, clampNum(input.markupPercent)));
  const safeBranchId = clampSafeUid(input.branchId);
  const defaultDesc =
    safeType === 'po_china'
      ? 'China Purchase Order'
      : safeType === 'po_local'
      ? 'Local Purchase Order'
      : safeType === 'transfer_out'
      ? 'Stock Transfer'
      : safeType === 'branch_payment'
      ? 'Stock Payment'
      : safeType === 'other_payment'
      ? 'Other Payment'
      : safeType === 'other_charge'
      ? 'Other Charge'
      : safeType === 'branch_expense'
      ? 'Branch Expense'
      : 'Opening Balance';

  const mutable: Record<string, unknown> = {
    dateIso: safeDate,
    year: Math.max(1990, Math.min(2100, Number(safeDate.slice(0, 4)))),
    monthKey: safeDate.slice(0, 7),
    entryType: safeType,
    branchId: safeBranchId,
    branchName: clampStr(input.branchName, 120),
    poReference: clampStr(input.poReference, 100),
    supplierName: clampStr(input.supplierName, 120),
    description: clampStr(input.description || defaultDesc, 200, defaultDesc),
    costAmount: clampNum(input.costAmount),
    markupPercent: safeMarkupPct,
    markupAmount: clampNum(input.markupAmount),
    totalAmount: clampNum(input.totalAmount),
    paymentMethod: clampStr(input.paymentMethod, 60),
    expenseCategory: clampStr(input.expenseCategory, 60),
    sourceStoreId: clampSafeUid(input.sourceStoreId),
    sourceStoreName: clampStr(input.sourceStoreName, 120),
    targetStoreId: clampSafeUid(input.targetStoreId),
    targetStoreName: clampStr(input.targetStoreName, 120),
    linkedDailySheetId: clampSafeUid(input.linkedDailySheetId),
    linkedDailySheetField:
      input.linkedDailySheetField === 'cashIn' || input.linkedDailySheetField === 'cashOut'
        ? input.linkedDailySheetField
        : '',
    linkedDailySheetAmount: clampNum(input.linkedDailySheetAmount),
    linkedRmbAgent: clampStr(input.linkedRmbAgent, 80),
    linkedRmbEntryId: clampSafeUid(input.linkedRmbEntryId),
    linkedRmbAmount: clampNum(input.linkedRmbAmount),
    notes: clampStr(input.notes, 300),
    updatedAt: serverTimestamp(),
  };

  if (input.id) {
    try {
      await updateDoc(doc(db, 'warehouseLedger', input.id), mutable);
      return input.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `warehouseLedger/${input.id}`);
    }
  }

  const entryId = makeSafeId('wh', `${safeType}_${safeDate}_${Date.now().toString(36)}`);
  try {
    await setDoc(doc(db, 'warehouseLedger', entryId), {
      ownerId: clampStr(input.ownerId, 128, uid),
      createdBy: uid,
      ...mutable,
      createdAt: serverTimestamp(),
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `warehouseLedger/${entryId}`);
  }
}

export async function deleteWarehouseEntry(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'warehouseLedger', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `warehouseLedger/${entryId}`);
  }
}

// ===== Supplier PI Reconciliation Sheet (PI Rec Sheet) =====

const VALID_PI_REC_TYPES: PiRecEntryType[] = ['opening', 'pi_invoice', 'payment', 'adjustment'];
const VALID_PI_REC_STATUSES: PiRecShipmentStatus[] = ['shipped', 'partial', 'received'];

export async function loadPiRecEntries(maxItems = 1500): Promise<PiRecEntryDoc[]> {
  try {
    const q = query(collection(db, 'piRecLedger'), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const x = d.data();
        const rawType = String(x.entryType || 'pi_invoice') as PiRecEntryType;
        const rawStatus = String(x.shipmentStatus || 'shipped') as PiRecShipmentStatus;
        const rawCurr = String(x.currency || 'RMB').toUpperCase() as SupplierCurrency;
        return {
          id: d.id,
          ownerId: String(x.ownerId || ''),
          createdBy: String(x.createdBy || ''),
          dateIso: String(x.dateIso || ''),
          year: Number(x.year) || 2027,
          monthKey: String(x.monthKey || ''),
          entryType: VALID_PI_REC_TYPES.includes(rawType) ? rawType : 'pi_invoice',
          supplierId: String(x.supplierId || ''),
          supplierName: String(x.supplierName || ''),
          currency: VALID_SUPPLIER_CURRENCIES.includes(rawCurr) ? rawCurr : 'RMB',
          piReference: String(x.piReference || ''),
          containerRef: String(x.containerRef || ''),
          shipmentStatus: VALID_PI_REC_STATUSES.includes(rawStatus) ? rawStatus : 'shipped',
          description: String(x.description || ''),
          amount: Number(x.amount) || 0,
          receivedAmount: Number(x.receivedAmount) || 0,
          paymentMethod: String(x.paymentMethod || ''),
          sourceStoreId: String(x.sourceStoreId || ''),
          sourceStoreName: String(x.sourceStoreName || ''),
          linkedDailySheetId: String(x.linkedDailySheetId || ''),
          linkedCashOutAmount: Number(x.linkedCashOutAmount) || 0,
          linkedRmbAgent: String(x.linkedRmbAgent || ''),
          linkedRmbEntryId: String(x.linkedRmbEntryId || ''),
          linkedRmbAmount: Number(x.linkedRmbAmount) || 0,
          notes: String(x.notes || ''),
        } as PiRecEntryDoc;
      })
      .sort(
        (a, b) =>
          a.dateIso.localeCompare(b.dateIso) ||
          (a.entryType === 'opening' ? -1 : b.entryType === 'opening' ? 1 : 0) ||
          a.id.localeCompare(b.id)
      );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'piRecLedger');
  }
}

export async function savePiRecEntry(input: {
  id?: string;
  ownerId: string;
  dateIso: string;
  entryType: PiRecEntryType;
  supplierId?: string;
  supplierName: string;
  currency: SupplierCurrency;
  piReference?: string;
  containerRef?: string;
  shipmentStatus?: PiRecShipmentStatus;
  description: string;
  amount: number;
  receivedAmount?: number;
  paymentMethod?: string;
  sourceStoreId?: string;
  sourceStoreName?: string;
  linkedDailySheetId?: string;
  linkedCashOutAmount?: number;
  linkedRmbAgent?: string;
  linkedRmbEntryId?: string;
  linkedRmbAmount?: number;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in');
  const safeDate = normalizeDateIso(input.dateIso);
  const safeType: PiRecEntryType = VALID_PI_REC_TYPES.includes(input.entryType)
    ? input.entryType
    : 'pi_invoice';
  const safeStatus: PiRecShipmentStatus =
    input.shipmentStatus && VALID_PI_REC_STATUSES.includes(input.shipmentStatus)
      ? input.shipmentStatus
      : 'shipped';
  const safeCurr: SupplierCurrency = VALID_SUPPLIER_CURRENCIES.includes(input.currency)
    ? input.currency
    : 'RMB';
  const defaultDesc =
    safeType === 'opening'
      ? 'Opening Balance'
      : safeType === 'pi_invoice'
      ? 'Shipped Proforma Invoice'
      : safeType === 'payment'
      ? 'Supplier Payment'
      : 'Adjustment';

  const mutable: Record<string, unknown> = {
    dateIso: safeDate,
    year: Math.max(1990, Math.min(2100, Number(safeDate.slice(0, 4)))),
    monthKey: safeDate.slice(0, 7),
    entryType: safeType,
    supplierId: clampSafeUid(input.supplierId),
    supplierName: clampStr(input.supplierName, 120, 'Supplier'),
    currency: safeCurr,
    piReference: clampStr(input.piReference, 100),
    containerRef: clampStr(input.containerRef, 100),
    shipmentStatus: safeStatus,
    description: clampStr(input.description || defaultDesc, 200, defaultDesc),
    amount: clampNum(input.amount),
    receivedAmount: safeType === 'pi_invoice' ? Math.max(0, clampNum(input.receivedAmount)) : 0,
    paymentMethod: clampStr(input.paymentMethod, 60),
    sourceStoreId: clampSafeUid(input.sourceStoreId),
    sourceStoreName: clampStr(input.sourceStoreName, 120),
    linkedDailySheetId: clampSafeUid(input.linkedDailySheetId),
    linkedCashOutAmount: clampNum(input.linkedCashOutAmount),
    linkedRmbAgent: clampStr(input.linkedRmbAgent, 80),
    linkedRmbEntryId: clampSafeUid(input.linkedRmbEntryId),
    linkedRmbAmount: clampNum(input.linkedRmbAmount),
    notes: clampStr(input.notes, 300),
    updatedAt: serverTimestamp(),
  };

  if (input.id) {
    try {
      await updateDoc(doc(db, 'piRecLedger', input.id), mutable);
      return input.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `piRecLedger/${input.id}`);
    }
  }

  const entryId = makeSafeId('pirec', `${safeType}_${safeDate}_${Date.now().toString(36)}`);
  try {
    await setDoc(doc(db, 'piRecLedger', entryId), {
      ownerId: clampStr(input.ownerId, 128, uid),
      createdBy: uid,
      ...mutable,
      createdAt: serverTimestamp(),
    });
    return entryId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `piRecLedger/${entryId}`);
  }
}

export async function deletePiRecEntry(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'piRecLedger', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `piRecLedger/${entryId}`);
  }
}


