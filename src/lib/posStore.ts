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
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { makeSafeId } from './firestoreStore';
import { StoreDivision, StoreDoc, UserRole } from '../types/ledger';
import {
  PosBranchInventoryDoc,
  PosBranchPriceDoc,
  PosCategory,
  PosCustomModelDoc,
  PosCustomerDoc,
  PosInventorySettingsDoc,
  PosPaymentMethod,
  PosProductDoc,
  PosRepairDoc,
  PosRepairStatus,
  PosSaleDoc,
  PosSaleItem,
  PosStockMovementDoc,
  PosStockMovementType,
} from '../types/pos';

function clampStr(val: string | undefined | null, maxLen: number, fallback = ''): string {
  const s = String(val ?? fallback).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampNonNeg(val: number | null | undefined): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1_000_000_000, Math.round(n * 100) / 100));
}

function clampNum(val: number | null | undefined): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-1_000_000_000, Math.min(1_000_000_000, Math.round(n * 100) / 100));
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeDateIso(raw?: string | null): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return todayIso();
}

export function makeBranchPairId(storeId: string, productId: string): string {
  const cleanStore = storeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 56);
  const cleanProd = productId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
  return `${cleanStore}__${cleanProd}`.slice(0, 120);
}

function chunkStoreIds(ids: string[]): string[][] {
  const unique = Array.from(new Set(ids.filter((id) => Boolean(id))));
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 10) {
    chunks.push(unique.slice(i, i + 10));
  }
  return chunks;
}

async function queryBranchScopedCollection<T>(
  collectionName: string,
  role: UserRole,
  assignedStoreIds: string[],
  maxDocs: number,
  mapper: (id: string, data: Record<string, unknown>) => T
): Promise<T[]> {
  try {
    const colRef = collection(db, collectionName);
    if (role === 'owner') {
      const snap = await getDocs(query(colRef, limit(maxDocs)));
      return snap.docs.map((d) => mapper(d.id, d.data() as Record<string, unknown>));
    }
    if (role === 'wholesale_manager' || role === 'retail_manager') {
      const div = role === 'wholesale_manager' ? 'wholesale' : 'retail';
      const snap = await getDocs(query(colRef, where('division', '==', div), limit(maxDocs)));
      return snap.docs.map((d) => mapper(d.id, d.data() as Record<string, unknown>));
    }
    if (role === 'staff') {
      const chunks = chunkStoreIds(assignedStoreIds);
      if (chunks.length === 0) return [];
      const results = new Map<string, T>();
      for (const ch of chunks) {
        const snap = await getDocs(query(colRef, where('storeId', 'in', ch), limit(maxDocs)));
        for (const d of snap.docs) {
          results.set(d.id, mapper(d.id, d.data() as Record<string, unknown>));
        }
      }
      return Array.from(results.values());
    }
    return [];
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collectionName);
    return [];
  }
}

export async function loadPosProducts(): Promise<PosProductDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'posProducts'), limit(1500)));
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          createdBy: String(data.createdBy || ''),
          sku: String(data.sku || ''),
          barcode: String(data.barcode || ''),
          name: String(data.name || ''),
          category: (data.category as PosCategory) || 'accessories',
          brand: String(data.brand || ''),
          compatibleModels: String(data.compatibleModels || ''),
          unit: String(data.unit || 'pcs'),
          baseCost: Number(data.baseCost || 0),
          wholesalePrice: Number(data.wholesalePrice || 0),
          defaultRetailPrice: Number(data.defaultRetailPrice || 0),
          notes: String(data.notes || ''),
          active: data.active !== false,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'posProducts');
    return [];
  }
}

export async function loadPosBranchPrices(
  role: UserRole,
  assignedStoreIds: string[]
): Promise<PosBranchPriceDoc[]> {
  return queryBranchScopedCollection<PosBranchPriceDoc>(
    'posBranchPrices',
    role,
    assignedStoreIds,
    2000,
    (id, data) => ({
      id,
      ownerId: String(data.ownerId || ''),
      updatedBy: String(data.updatedBy || ''),
      storeId: String(data.storeId || ''),
      division: (data.division as StoreDivision) || 'retail',
      productId: String(data.productId || ''),
      sellingPrice: Number(data.sellingPrice || 0),
      minPrice: Number(data.minPrice || 0),
      notes: String(data.notes || ''),
    })
  );
}

export async function loadPosBranchInventory(
  role: UserRole,
  assignedStoreIds: string[]
): Promise<PosBranchInventoryDoc[]> {
  return queryBranchScopedCollection<PosBranchInventoryDoc>(
    'posBranchInventory',
    role,
    assignedStoreIds,
    2000,
    (id, data) => ({
      id,
      ownerId: String(data.ownerId || ''),
      updatedBy: String(data.updatedBy || ''),
      storeId: String(data.storeId || ''),
      division: (data.division as StoreDivision) || 'retail',
      productId: String(data.productId || ''),
      qty: Number(data.qty || 0),
      reorderLevel: Number(data.reorderLevel || 0),
      shelfLocation: String(data.shelfLocation || ''),
    })
  );
}

export async function loadPosCustomers(
  role: UserRole,
  assignedStoreIds: string[]
): Promise<PosCustomerDoc[]> {
  const rows = await queryBranchScopedCollection<PosCustomerDoc>(
    'posCustomers',
    role,
    assignedStoreIds,
    1500,
    (id, data) => ({
      id,
      ownerId: String(data.ownerId || ''),
      createdBy: String(data.createdBy || ''),
      storeId: String(data.storeId || ''),
      storeName: String(data.storeName || ''),
      division: (data.division as StoreDivision) || 'retail',
      name: String(data.name || ''),
      phone: String(data.phone || ''),
      email: String(data.email || ''),
      address: String(data.address || ''),
      customerType: (data.customerType as PosCustomerDoc['customerType']) || 'retail',
      balanceOwed: Number(data.balanceOwed || 0),
      creditLimit: Number(data.creditLimit || 0),
      notes: String(data.notes || ''),
      active: data.active !== false,
    })
  );
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function loadPosSales(
  role: UserRole,
  assignedStoreIds: string[]
): Promise<PosSaleDoc[]> {
  const rows = await queryBranchScopedCollection<PosSaleDoc>(
    'posSales',
    role,
    assignedStoreIds,
    1000,
    (id, data) => ({
      id,
      ownerId: String(data.ownerId || ''),
      createdBy: String(data.createdBy || ''),
      receiptNo: String(data.receiptNo || ''),
      storeId: String(data.storeId || ''),
      storeName: String(data.storeName || ''),
      division: (data.division as StoreDivision) || 'retail',
      dateIso: String(data.dateIso || ''),
      year: Number(data.year || 2026),
      monthKey: String(data.monthKey || ''),
      customerId: String(data.customerId || ''),
      customerName: String(data.customerName || 'Walk-in Customer'),
      customerPhone: String(data.customerPhone || ''),
      items: Array.isArray(data.items) ? (data.items as PosSaleItem[]) : [],
      subtotal: Number(data.subtotal || 0),
      discount: Number(data.discount || 0),
      totalAmount: Number(data.totalAmount || 0),
      totalCost: Number(data.totalCost || 0),
      grossProfit: Number(data.grossProfit || 0),
      paymentMethod: (data.paymentMethod as PosPaymentMethod) || 'Cash',
      amountPaid: Number(data.amountPaid || 0),
      changeGiven: Number(data.changeGiven || 0),
      balanceDue: Number(data.balanceDue || 0),
      linkedRepairId: String(data.linkedRepairId || ''),
      notes: String(data.notes || ''),
      status: data.status === 'voided' ? 'voided' : 'completed',
    })
  );
  return rows.sort((a, b) => b.receiptNo.localeCompare(a.receiptNo) || b.dateIso.localeCompare(a.dateIso));
}

export async function loadPosRepairs(
  role: UserRole,
  assignedStoreIds: string[]
): Promise<PosRepairDoc[]> {
  const rows = await queryBranchScopedCollection<PosRepairDoc>(
    'posRepairs',
    role,
    assignedStoreIds,
    1000,
    (id, data) => ({
      id,
      ownerId: String(data.ownerId || ''),
      createdBy: String(data.createdBy || ''),
      ticketNo: String(data.ticketNo || ''),
      storeId: String(data.storeId || ''),
      storeName: String(data.storeName || ''),
      division: (data.division as StoreDivision) || 'retail',
      dateIso: String(data.dateIso || ''),
      year: Number(data.year || 2026),
      monthKey: String(data.monthKey || ''),
      customerId: String(data.customerId || ''),
      customerName: String(data.customerName || ''),
      customerPhone: String(data.customerPhone || ''),
      customerEmail: String(data.customerEmail || ''),
      brand: String(data.brand || ''),
      modelName: String(data.modelName || ''),
      modelCode: String(data.modelCode || ''),
      imeiSerial: String(data.imeiSerial || ''),
      faultCategory: String(data.faultCategory || ''),
      faultDetails: String(data.faultDetails || ''),
      conditionNotes: String(data.conditionNotes || ''),
      technicianName: String(data.technicianName || ''),
      partsUsed: String(data.partsUsed || ''),
      partsCost: Number(data.partsCost || 0),
      labourPrice: Number(data.labourPrice || 0),
      totalPrice: Number(data.totalPrice || 0),
      depositPaid: Number(data.depositPaid || 0),
      balanceDue: Number(data.balanceDue || 0),
      status: (data.status as PosRepairStatus) || 'intake',
      promisedDate: String(data.promisedDate || ''),
      linkedSaleId: String(data.linkedSaleId || ''),
      notes: String(data.notes || ''),
    })
  );
  return rows.sort((a, b) => b.ticketNo.localeCompare(a.ticketNo) || b.dateIso.localeCompare(a.dateIso));
}

export async function loadPosCustomModels(): Promise<PosCustomModelDoc[]> {
  try {
    const snap = await getDocs(query(collection(db, 'posCustomModels'), limit(1000)));
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId || ''),
          createdBy: String(data.createdBy || ''),
          brand: String(data.brand || ''),
          series: String(data.series || ''),
          name: String(data.name || ''),
          codes: String(data.codes || ''),
        };
      })
      .sort((a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'posCustomModels');
    return [];
  }
}

export async function savePosCustomModel(input: {
  ownerId: string;
  brand: string;
  series?: string;
  name: string;
  codes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const cleanBrand = clampStr(input.brand, 60, 'Other');
  const cleanName = clampStr(input.name, 120);
  if (!cleanName) throw new Error('Enter a model name.');
  const id = makeSafeId('mdl', `${cleanBrand}_${cleanName}`);
  try {
    await setDoc(doc(db, 'posCustomModels', id), {
      ownerId: input.ownerId,
      createdBy: uid,
      brand: cleanBrand,
      series: clampStr(input.series, 60),
      name: cleanName,
      codes: clampStr(input.codes, 200),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'posCustomModels');
    throw err;
  }
}

export async function deletePosCustomModel(modelId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'posCustomModels', modelId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'posCustomModels');
    throw err;
  }
}

export const DEFAULT_INVENTORY_SETTINGS: PosInventorySettingsDoc = {
  ownerId: '',
  updatedBy: '',
  unsharedWholesaleStoreIds: [],
  defaultReorderLevel: 5,
};

export async function loadPosInventorySettings(): Promise<PosInventorySettingsDoc> {
  try {
    const snap = await getDoc(doc(db, 'posInventorySettings', 'workspace'));
    if (!snap.exists()) return { ...DEFAULT_INVENTORY_SETTINGS };
    const data = snap.data();
    return {
      ownerId: String(data.ownerId || ''),
      updatedBy: String(data.updatedBy || ''),
      unsharedWholesaleStoreIds: Array.isArray(data.unsharedWholesaleStoreIds)
        ? data.unsharedWholesaleStoreIds.filter((x): x is string => typeof x === 'string')
        : [],
      defaultReorderLevel: Math.max(0, Number(data.defaultReorderLevel ?? 5)),
      ownerPinHash: typeof data.ownerPinHash === 'string' ? data.ownerPinHash : '',
      ownerPinSalt: typeof data.ownerPinSalt === 'string' ? data.ownerPinSalt : '',
      managerPinHash: typeof data.managerPinHash === 'string' ? data.managerPinHash : '',
      managerPinSalt: typeof data.managerPinSalt === 'string' ? data.managerPinSalt : '',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'posInventorySettings/workspace');
    return { ...DEFAULT_INVENTORY_SETTINGS };
  }
}

export async function savePosOverridePin(input: {
  ownerId: string;
  target: 'owner' | 'manager';
  hash: string;
  salt: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const cleanHash = input.hash.trim().toLowerCase();
  const cleanSalt = input.salt.trim().toLowerCase();
  if (!/^[a-f0-9]{0,128}$/.test(cleanHash) || !/^[a-f0-9]{0,128}$/.test(cleanSalt)) {
    throw new Error('Invalid PIN digest format.');
  }
  const fields =
    input.target === 'owner'
      ? { ownerPinHash: cleanHash, ownerPinSalt: cleanSalt }
      : { managerPinHash: cleanHash, managerPinSalt: cleanSalt };
  try {
    const ref = doc(db, 'posInventorySettings', 'workspace');
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        updatedBy: uid,
        ...fields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: input.ownerId,
        updatedBy: uid,
        unsharedWholesaleStoreIds: [],
        defaultReorderLevel: 5,
        ...fields,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'posInventorySettings/workspace');
    throw err;
  }
}

export async function savePosInventorySettings(input: {
  ownerId: string;
  unsharedWholesaleStoreIds: string[];
  defaultReorderLevel: number;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const cleanIds = Array.from(
    new Set(
      input.unsharedWholesaleStoreIds
        .map((s) => String(s || '').trim())
        .filter((s) => s.length > 0 && s.length <= 128)
    )
  ).slice(0, 50);
  const reorder = Math.max(0, Math.min(100000, Math.round(Number(input.defaultReorderLevel) || 0)));
  try {
    const ref = doc(db, 'posInventorySettings', 'workspace');
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        updatedBy: uid,
        unsharedWholesaleStoreIds: cleanIds,
        defaultReorderLevel: reorder,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: input.ownerId,
        updatedBy: uid,
        unsharedWholesaleStoreIds: cleanIds,
        defaultReorderLevel: reorder,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'posInventorySettings/workspace');
    throw err;
  }
}

export async function loadPosStockMovements(
  role: UserRole,
  assignedStoreIds: string[]
): Promise<PosStockMovementDoc[]> {
  const rows = await queryBranchScopedCollection<PosStockMovementDoc>(
    'posStockMovements',
    role,
    assignedStoreIds,
    1500,
    (id, data) => ({
      id,
      ownerId: String(data.ownerId || ''),
      createdBy: String(data.createdBy || ''),
      storeId: String(data.storeId || ''),
      storeName: String(data.storeName || ''),
      division: (data.division as StoreDivision) || 'retail',
      productId: String(data.productId || ''),
      productSku: String(data.productSku || ''),
      productName: String(data.productName || ''),
      dateIso: String(data.dateIso || ''),
      type: (data.type as PosStockMovementType) || 'adjustment',
      qtyChange: Number(data.qtyChange || 0),
      qtyBefore: Number(data.qtyBefore || 0),
      qtyAfter: Number(data.qtyAfter || 0),
      unitCost: Number(data.unitCost || 0),
      unitPrice: Number(data.unitPrice || 0),
      reference: String(data.reference || ''),
      notes: String(data.notes || ''),
    })
  );
  return rows.sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.id.localeCompare(a.id));
}

export async function recordPosStockMovement(input: {
  ownerId: string;
  store: StoreDoc;
  productId: string;
  productSku: string;
  productName: string;
  dateIso?: string;
  type: PosStockMovementType;
  qtyBefore: number;
  qtyAfter: number;
  unitCost?: number;
  unitPrice?: number;
  reference?: string;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const dateIso = normalizeDateIso(input.dateIso);
  const stamp = `${dateIso.replace(/-/g, '')}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
  const id = makeSafeId('mov', stamp);
  const qtyBefore = clampNum(input.qtyBefore);
  const qtyAfter = clampNum(input.qtyAfter);
  const qtyChange = clampNum(qtyAfter - qtyBefore);
  try {
    await setDoc(doc(db, 'posStockMovements', id), {
      ownerId: input.ownerId,
      createdBy: uid,
      storeId: input.store.id,
      storeName: clampStr(input.store.name, 120, 'Branch'),
      division: input.store.division,
      productId: clampStr(input.productId, 128, 'item'),
      productSku: clampStr(input.productSku, 64),
      productName: clampStr(input.productName, 160, 'Item'),
      dateIso,
      type: input.type,
      qtyChange,
      qtyBefore,
      qtyAfter,
      unitCost: clampNonNeg(input.unitCost),
      unitPrice: clampNonNeg(input.unitPrice),
      reference: clampStr(input.reference, 100),
      notes: clampStr(input.notes, 300),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'posStockMovements');
    throw err;
  }
}

// ===== Mutations =====

export async function savePosProduct(input: {
  id?: string;
  ownerId: string;
  sku: string;
  barcode?: string;
  name: string;
  category: PosCategory;
  brand?: string;
  compatibleModels?: string;
  unit?: string;
  baseCost: number;
  wholesalePrice: number;
  defaultRetailPrice: number;
  notes?: string;
  active?: boolean;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const id = input.id || makeSafeId('prod', input.sku || input.name);
  const ref = doc(db, 'posProducts', id);
  try {
    if (input.id) {
      await updateDoc(ref, {
        sku: clampStr(input.sku, 64, 'SKU'),
        barcode: clampStr(input.barcode, 64),
        name: clampStr(input.name, 160, 'Unnamed Product'),
        category: input.category,
        brand: clampStr(input.brand, 80),
        compatibleModels: clampStr(input.compatibleModels, 240),
        unit: clampStr(input.unit, 30, 'pcs'),
        baseCost: clampNonNeg(input.baseCost),
        wholesalePrice: clampNonNeg(input.wholesalePrice),
        defaultRetailPrice: clampNonNeg(input.defaultRetailPrice),
        notes: clampStr(input.notes, 300),
        active: input.active !== false,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: input.ownerId,
        createdBy: uid,
        sku: clampStr(input.sku, 64, 'SKU'),
        barcode: clampStr(input.barcode, 64),
        name: clampStr(input.name, 160, 'Unnamed Product'),
        category: input.category,
        brand: clampStr(input.brand, 80),
        compatibleModels: clampStr(input.compatibleModels, 240),
        unit: clampStr(input.unit, 30, 'pcs'),
        baseCost: clampNonNeg(input.baseCost),
        wholesalePrice: clampNonNeg(input.wholesalePrice),
        defaultRetailPrice: clampNonNeg(input.defaultRetailPrice),
        notes: clampStr(input.notes, 300),
        active: input.active !== false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, input.id ? OperationType.UPDATE : OperationType.CREATE, 'posProducts');
    throw err;
  }
}

export async function deletePosProduct(productId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'posProducts', productId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'posProducts');
    throw err;
  }
}

export async function savePosBranchPrice(input: {
  ownerId: string;
  store: StoreDoc;
  productId: string;
  sellingPrice: number;
  minPrice?: number;
  notes?: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const docId = makeBranchPairId(input.store.id, input.productId);
  try {
    await setDoc(doc(db, 'posBranchPrices', docId), {
      ownerId: input.ownerId,
      updatedBy: uid,
      storeId: input.store.id,
      division: input.store.division,
      productId: input.productId,
      sellingPrice: clampNonNeg(input.sellingPrice),
      minPrice: clampNonNeg(input.minPrice),
      notes: clampStr(input.notes, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'posBranchPrices');
    throw err;
  }
}

export async function savePosBranchInventory(input: {
  ownerId: string;
  store: StoreDoc;
  productId: string;
  qty: number;
  reorderLevel?: number;
  shelfLocation?: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const docId = makeBranchPairId(input.store.id, input.productId);
  try {
    await setDoc(doc(db, 'posBranchInventory', docId), {
      ownerId: input.ownerId,
      updatedBy: uid,
      storeId: input.store.id,
      division: input.store.division,
      productId: input.productId,
      qty: clampNum(input.qty),
      reorderLevel: clampNonNeg(input.reorderLevel),
      shelfLocation: clampStr(input.shelfLocation, 60),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'posBranchInventory');
    throw err;
  }
}

export async function savePosCustomer(input: {
  id?: string;
  ownerId: string;
  store: StoreDoc;
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  customerType: PosCustomerDoc['customerType'];
  balanceOwed?: number;
  creditLimit?: number;
  notes?: string;
  active?: boolean;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const phoneKey = String(input.phone || '').replace(/\D/g, '').slice(-12);
  const uniqueSeed = phoneKey
    ? `${input.store.id.slice(0, 10)}_${phoneKey}`
    : `${input.store.id.slice(0, 10)}_${input.name}_${Math.random().toString(36).slice(2, 6)}`;
  const id = input.id || makeSafeId('cust', uniqueSeed);
  const ref = doc(db, 'posCustomers', id);
  try {
    if (input.id) {
      await updateDoc(ref, {
        name: clampStr(input.name, 120, 'Customer'),
        phone: clampStr(input.phone, 60),
        email: clampStr(input.email, 160),
        address: clampStr(input.address, 240),
        customerType: input.customerType,
        balanceOwed: clampNum(input.balanceOwed),
        creditLimit: clampNonNeg(input.creditLimit),
        notes: clampStr(input.notes, 300),
        active: input.active !== false,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: input.ownerId,
        createdBy: uid,
        storeId: input.store.id,
        storeName: clampStr(input.store.name, 120, 'Branch'),
        division: input.store.division,
        name: clampStr(input.name, 120, 'Customer'),
        phone: clampStr(input.phone, 60),
        email: clampStr(input.email, 160),
        address: clampStr(input.address, 240),
        customerType: input.customerType,
        balanceOwed: clampNum(input.balanceOwed),
        creditLimit: clampNonNeg(input.creditLimit),
        notes: clampStr(input.notes, 300),
        active: input.active !== false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, input.id ? OperationType.UPDATE : OperationType.CREATE, 'posCustomers');
    throw err;
  }
}

export async function deletePosCustomer(customerId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'posCustomers', customerId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'posCustomers');
    throw err;
  }
}

export function generateReceiptNo(storeName: string): string {
  const prefix = storeName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'POS';
  const now = new Date();
  const stamp = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${stamp}-${rand}`;
}

export function generateRepairTicketNo(storeName: string): string {
  const prefix = storeName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 3).toUpperCase() || 'REP';
  const now = new Date();
  const stamp = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const rand = Math.floor(100 + Math.random() * 900);
  return `R-${prefix}-${stamp}-${rand}`;
}

export async function completePosSale(input: {
  ownerId: string;
  store: StoreDoc;
  customer?: PosCustomerDoc | null;
  items: PosSaleItem[];
  discount: number;
  paymentMethod: PosPaymentMethod;
  amountPaid: number;
  linkedRepairId?: string;
  notes?: string;
  currentInventory: PosBranchInventoryDoc[];
}): Promise<PosSaleDoc> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  if (input.items.length === 0) throw new Error('Cart is empty.');

  const dateIso = todayIso();
  const year = Number(dateIso.slice(0, 4));
  const monthKey = dateIso.slice(0, 7);
  const receiptNo = generateReceiptNo(input.store.name);
  const saleId = makeSafeId('sale', receiptNo);

  const sanitizedItems: PosSaleItem[] = input.items.slice(0, 50).map((it) => ({
    productId: clampStr(it.productId, 128, 'item'),
    sku: clampStr(it.sku, 64),
    name: clampStr(it.name, 160, 'Item'),
    category: it.category,
    qty: Math.max(0.01, clampNonNeg(it.qty)),
    costPrice: clampNonNeg(it.costPrice),
    unitPrice: clampNonNeg(it.unitPrice),
    lineTotal: clampNonNeg(it.qty * it.unitPrice),
  }));

  const subtotal = clampNonNeg(sanitizedItems.reduce((s, it) => s + it.lineTotal, 0));
  const discount = Math.min(subtotal, clampNonNeg(input.discount));
  const totalAmount = clampNonNeg(subtotal - discount);
  const totalCost = clampNonNeg(sanitizedItems.reduce((s, it) => s + it.costPrice * it.qty, 0));
  const grossProfit = clampNum(totalAmount - totalCost);
  const amountPaid = clampNonNeg(input.amountPaid);
  const changeGiven = input.paymentMethod === 'Cash' && amountPaid > totalAmount ? clampNonNeg(amountPaid - totalAmount) : 0;
  const balanceDue = amountPaid < totalAmount ? clampNonNeg(totalAmount - amountPaid) : 0;

  const invMap = new Map<string, PosBranchInventoryDoc>();
  for (const inv of input.currentInventory) {
    if (inv.storeId === input.store.id) invMap.set(inv.productId, inv);
  }

  try {
    const batch = writeBatch(db);
    const saleRef = doc(db, 'posSales', saleId);
    batch.set(saleRef, {
      ownerId: input.ownerId,
      createdBy: uid,
      receiptNo,
      storeId: input.store.id,
      storeName: clampStr(input.store.name, 120, 'Branch'),
      division: input.store.division,
      dateIso,
      year,
      monthKey,
      customerId: input.customer?.id || '',
      customerName: clampStr(input.customer?.name || 'Walk-in Customer', 120, 'Walk-in Customer'),
      customerPhone: clampStr(input.customer?.phone || '', 60),
      items: sanitizedItems,
      subtotal,
      discount,
      totalAmount,
      totalCost,
      grossProfit,
      paymentMethod: input.paymentMethod,
      amountPaid,
      changeGiven,
      balanceDue,
      linkedRepairId: clampStr(input.linkedRepairId, 128),
      notes: clampStr(input.notes, 300),
      status: 'completed',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Decrement branch-isolated inventory & write immutable movement log for physical items
    let movIdx = 0;
    for (const item of sanitizedItems) {
      if (item.category === 'repair_service' || item.productId.startsWith('repair_')) continue;
      const existingInv = invMap.get(item.productId);
      const qtyBefore = clampNum(existingInv?.qty ?? 0);
      const nextQty = clampNum(qtyBefore - item.qty);
      const invRef = doc(db, 'posBranchInventory', makeBranchPairId(input.store.id, item.productId));
      batch.set(invRef, {
        ownerId: input.ownerId,
        updatedBy: uid,
        storeId: input.store.id,
        division: input.store.division,
        productId: item.productId,
        qty: nextQty,
        reorderLevel: clampNonNeg(existingInv?.reorderLevel ?? 5),
        shelfLocation: clampStr(existingInv?.shelfLocation || '', 60),
        updatedAt: serverTimestamp(),
      });
      movIdx += 1;
      const movId = makeSafeId('mov', `${receiptNo}_${movIdx}_${item.productId.slice(0, 12)}`);
      batch.set(doc(db, 'posStockMovements', movId), {
        ownerId: input.ownerId,
        createdBy: uid,
        storeId: input.store.id,
        storeName: clampStr(input.store.name, 120, 'Branch'),
        division: input.store.division,
        productId: item.productId,
        productSku: clampStr(item.sku, 64),
        productName: clampStr(item.name, 160, 'Item'),
        dateIso,
        type: 'sale',
        qtyChange: clampNum(-item.qty),
        qtyBefore,
        qtyAfter: nextQty,
        unitCost: clampNonNeg(item.costPrice),
        unitPrice: clampNonNeg(item.unitPrice),
        reference: receiptNo,
        notes: clampStr(`Sold to ${input.customer?.name || 'Walk-in Customer'}`, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Update customer balance if credit / partial balance due
    if (input.customer && balanceDue > 0) {
      const custRef = doc(db, 'posCustomers', input.customer.id);
      batch.update(custRef, {
        balanceOwed: clampNum((input.customer.balanceOwed || 0) + balanceDue),
        updatedAt: serverTimestamp(),
      });
    }

    // Mark linked repair job card collected
    if (input.linkedRepairId) {
      const repRef = doc(db, 'posRepairs', input.linkedRepairId);
      batch.update(repRef, {
        status: 'collected',
        linkedSaleId: saleId,
        balanceDue: 0,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    return {
      id: saleId,
      ownerId: input.ownerId,
      createdBy: uid,
      receiptNo,
      storeId: input.store.id,
      storeName: input.store.name,
      division: input.store.division,
      dateIso,
      year,
      monthKey,
      customerId: input.customer?.id || '',
      customerName: input.customer?.name || 'Walk-in Customer',
      customerPhone: input.customer?.phone || '',
      items: sanitizedItems,
      subtotal,
      discount,
      totalAmount,
      totalCost,
      grossProfit,
      paymentMethod: input.paymentMethod,
      amountPaid,
      changeGiven,
      balanceDue,
      linkedRepairId: input.linkedRepairId || '',
      notes: input.notes || '',
      status: 'completed',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'posSales');
    throw err;
  }
}

export async function voidPosSale(saleId: string, reason?: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'posSales', saleId), {
      status: 'voided',
      notes: clampStr(reason || 'Voided', 300),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'posSales');
    throw err;
  }
}

export async function deletePosSale(saleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'posSales', saleId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'posSales');
    throw err;
  }
}

export async function savePosRepair(input: {
  id?: string;
  ticketNo?: string;
  ownerId: string;
  store: StoreDoc;
  dateIso?: string;
  customerId?: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  brand: string;
  modelName: string;
  modelCode?: string;
  imeiSerial?: string;
  faultCategory: string;
  faultDetails?: string;
  conditionNotes?: string;
  technicianName?: string;
  partsUsed?: string;
  partsCost: number;
  labourPrice: number;
  depositPaid: number;
  status: PosRepairStatus;
  promisedDate?: string;
  linkedSaleId?: string;
  notes?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');
  const dateIso = normalizeDateIso(input.dateIso);
  const year = Number(dateIso.slice(0, 4));
  const monthKey = dateIso.slice(0, 7);
  const ticketNo = input.ticketNo || generateRepairTicketNo(input.store.name);
  const id = input.id || makeSafeId('rep', ticketNo);
  const totalPrice = clampNonNeg(input.partsCost + input.labourPrice);
  const depositPaid = clampNonNeg(input.depositPaid);
  const balanceDue = clampNonNeg(Math.max(0, totalPrice - depositPaid));

  const promised = input.promisedDate && /^\d{4}-\d{2}-\d{2}$/.test(input.promisedDate)
    ? input.promisedDate
    : '';

  const cleanPhone = clampStr(input.customerPhone, 60);
  if (!cleanPhone) throw new Error('Customer phone number is required.');
  const cleanEmail = clampStr(input.customerEmail, 160);

  try {
    const ref = doc(db, 'posRepairs', id);
    if (input.id) {
      await updateDoc(ref, {
        customerId: clampStr(input.customerId, 128),
        customerName: clampStr(input.customerName, 120, 'Walk-in Customer'),
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        brand: clampStr(input.brand, 60, 'Other'),
        modelName: clampStr(input.modelName, 120, 'Unknown Model'),
        modelCode: clampStr(input.modelCode, 120),
        imeiSerial: clampStr(input.imeiSerial, 64),
        faultCategory: clampStr(input.faultCategory, 80, 'Other'),
        faultDetails: clampStr(input.faultDetails, 300),
        conditionNotes: clampStr(input.conditionNotes, 240),
        technicianName: clampStr(input.technicianName, 100),
        partsUsed: clampStr(input.partsUsed, 240),
        partsCost: clampNonNeg(input.partsCost),
        labourPrice: clampNonNeg(input.labourPrice),
        totalPrice,
        depositPaid,
        balanceDue,
        status: input.status,
        promisedDate: promised,
        linkedSaleId: clampStr(input.linkedSaleId, 128),
        notes: clampStr(input.notes, 300),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: input.ownerId,
        createdBy: uid,
        ticketNo,
        storeId: input.store.id,
        storeName: clampStr(input.store.name, 120, 'Branch'),
        division: input.store.division,
        dateIso,
        year,
        monthKey,
        customerId: clampStr(input.customerId, 128),
        customerName: clampStr(input.customerName, 120, 'Walk-in Customer'),
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        brand: clampStr(input.brand, 60, 'Other'),
        modelName: clampStr(input.modelName, 120, 'Unknown Model'),
        modelCode: clampStr(input.modelCode, 120),
        imeiSerial: clampStr(input.imeiSerial, 64),
        faultCategory: clampStr(input.faultCategory, 80, 'Other'),
        faultDetails: clampStr(input.faultDetails, 300),
        conditionNotes: clampStr(input.conditionNotes, 240),
        technicianName: clampStr(input.technicianName, 100),
        partsUsed: clampStr(input.partsUsed, 240),
        partsCost: clampNonNeg(input.partsCost),
        labourPrice: clampNonNeg(input.labourPrice),
        totalPrice,
        depositPaid,
        balanceDue,
        status: input.status,
        promisedDate: promised,
        linkedSaleId: clampStr(input.linkedSaleId, 128),
        notes: clampStr(input.notes, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, input.id ? OperationType.UPDATE : OperationType.CREATE, 'posRepairs');
    throw err;
  }
}

export async function updatePosRepairStatus(
  repairId: string,
  status: PosRepairStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'posRepairs', repairId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'posRepairs');
    throw err;
  }
}

export async function deletePosRepair(repairId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'posRepairs', repairId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'posRepairs');
    throw err;
  }
}

/**
 * Explicit user-triggered starter catalog covering Cell Phone Accessories, Parts,
 * Repair Services, Electronics, Gaming, and Gadgets.
 * Wholesale price is shared across wholesale branches and becomes cost for retail shops.
 */
export async function seedStarterPosCatalog(
  ownerId: string,
  existingSkus: Set<string>
): Promise<number> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Please sign in first.');

  const starter: Array<{
    sku: string;
    barcode: string;
    name: string;
    category: PosCategory;
    brand: string;
    compatibleModels: string;
    unit: string;
    baseCost: number;
    wholesalePrice: number;
    defaultRetailPrice: number;
  }> = [
    {
      sku: 'ACC-CHG-25W',
      barcode: '600100100001',
      name: '25W USB-C Fast Charger Adapter',
      category: 'accessories',
      brand: 'Samsung',
      compatibleModels: 'S21 / S22 / S23 / S24 / A54 (SM-A546)',
      unit: 'pcs',
      baseCost: 65,
      wholesalePrice: 100,
      defaultRetailPrice: 220,
    },
    {
      sku: 'ACC-CBL-PD20',
      barcode: '600100100002',
      name: '20W USB-C to Lightning Braided Cable (1m)',
      category: 'accessories',
      brand: 'iPhone',
      compatibleModels: 'iPhone 11 / 12 / 13 / 14 Series',
      unit: 'pcs',
      baseCost: 22,
      wholesalePrice: 40,
      defaultRetailPrice: 99,
    },
    {
      sku: 'ACC-GLS-9D',
      barcode: '600100100003',
      name: '9D Full-Glue Tempered Glass Protector',
      category: 'accessories',
      brand: 'Universal',
      compatibleModels: 'Samsung / iPhone / Honor / Redmi / Infinix',
      unit: 'pcs',
      baseCost: 8,
      wholesalePrice: 18,
      defaultRetailPrice: 60,
    },
    {
      sku: 'PRT-LCD-A54',
      barcode: '600100200001',
      name: 'Samsung Galaxy A54 5G LCD Assembly (Frame)',
      category: 'parts',
      brand: 'Samsung',
      compatibleModels: 'SM-A546B / SM-A546E / SM-A546U',
      unit: 'pcs',
      baseCost: 420,
      wholesalePrice: 580,
      defaultRetailPrice: 950,
    },
    {
      sku: 'PRT-LCD-IP13',
      barcode: '600100200002',
      name: 'iPhone 13 Incell Display Screen',
      category: 'parts',
      brand: 'iPhone',
      compatibleModels: 'A2482 / A2631 / A2633 / A2634 / A2635',
      unit: 'pcs',
      baseCost: 590,
      wholesalePrice: 780,
      defaultRetailPrice: 1350,
    },
    {
      sku: 'PRT-BAT-H50',
      barcode: '600100200003',
      name: 'Honor 50 Replacement Battery (HB486586ECW)',
      category: 'parts',
      brand: 'Honor',
      compatibleModels: 'Honor 50 (NTH-NX9 / NTH-AN00)',
      unit: 'pcs',
      baseCost: 95,
      wholesalePrice: 145,
      defaultRetailPrice: 320,
    },
    {
      sku: 'PRT-CHG-RN12',
      barcode: '600100200004',
      name: 'Redmi Note 12 Charging Port Flex Board',
      category: 'parts',
      brand: 'Redmi',
      compatibleModels: '23021RAAEG / 23021RAA2Y',
      unit: 'pcs',
      baseCost: 35,
      wholesalePrice: 65,
      defaultRetailPrice: 180,
    },
    {
      sku: 'SRV-SCR-STD',
      barcode: '',
      name: 'Screen Replacement Labour (Standard)',
      category: 'repair_service',
      brand: 'Service',
      compatibleModels: 'All Smartphone Brands',
      unit: 'job',
      baseCost: 0,
      wholesalePrice: 150,
      defaultRetailPrice: 250,
    },
    {
      sku: 'ELC-SPK-BT10',
      barcode: '600100300001',
      name: 'Portable Waterproof Bluetooth Speaker 10W',
      category: 'electronics',
      brand: 'Audio',
      compatibleModels: 'USB / BT / TF / FM',
      unit: 'pcs',
      baseCost: 115,
      wholesalePrice: 165,
      defaultRetailPrice: 320,
    },
    {
      sku: 'GAM-CTRL-PS4',
      barcode: '600100400001',
      name: 'Wireless Dual-Vibration Gamepad (PS4 / PC)',
      category: 'gaming',
      brand: 'Gaming',
      compatibleModels: 'PS4 / PC / Android',
      unit: 'pcs',
      baseCost: 190,
      wholesalePrice: 260,
      defaultRetailPrice: 490,
    },
    {
      sku: 'GAD-PWR-20K',
      barcode: '600100500001',
      name: '20,000mAh PD Fast Charge Power Bank',
      category: 'gadgets',
      brand: 'Power',
      compatibleModels: 'USB-C / Dual USB-A',
      unit: 'pcs',
      baseCost: 160,
      wholesalePrice: 225,
      defaultRetailPrice: 399,
    },
    {
      sku: 'GAD-EAR-TWS',
      barcode: '600100500002',
      name: 'TWS ANC Wireless Earbuds w/ Charging Case',
      category: 'gadgets',
      brand: 'Audio',
      compatibleModels: 'Bluetooth 5.3 · Universal',
      unit: 'pcs',
      baseCost: 95,
      wholesalePrice: 140,
      defaultRetailPrice: 299,
    },
  ];

  const toAdd = starter.filter((it) => !existingSkus.has(it.sku.toUpperCase()));
  if (toAdd.length === 0) return 0;

  try {
    const batch = writeBatch(db);
    for (const item of toAdd) {
      const id = makeSafeId('prod', item.sku);
      batch.set(doc(db, 'posProducts', id), {
        ownerId,
        createdBy: uid,
        sku: item.sku,
        barcode: item.barcode,
        name: item.name,
        category: item.category,
        brand: item.brand,
        compatibleModels: item.compatibleModels,
        unit: item.unit,
        baseCost: item.baseCost,
        wholesalePrice: item.wholesalePrice,
        defaultRetailPrice: item.defaultRetailPrice,
        notes: '',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return toAdd.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'posProducts');
    throw err;
  }
}
