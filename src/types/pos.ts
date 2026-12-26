import { StoreDivision } from './ledger';

export type PosCategory =
  | 'accessories'
  | 'parts'
  | 'repair_service'
  | 'electronics'
  | 'gaming'
  | 'gadgets';

export const POS_CATEGORIES: Array<{ key: PosCategory; label: string }> = [
  { key: 'accessories', label: 'Cell Accessories' },
  { key: 'parts', label: 'Phone Parts' },
  { key: 'repair_service', label: 'Repair Services' },
  { key: 'electronics', label: 'Electronics' },
  { key: 'gaming', label: 'Gaming' },
  { key: 'gadgets', label: 'Other Gadgets' },
];

export function getPosCategoryLabel(cat: PosCategory): string {
  return POS_CATEGORIES.find((c) => c.key === cat)?.label || cat;
}

/**
 * Master shared product catalog across ALL branches.
 * - Wholesale branches ALL share `wholesalePrice`.
 * - Retail shops automatically treat `wholesalePrice` as their COST,
 *   and set their own selling price independently in `posBranchPrices`.
 */
export interface PosProductDoc {
  id: string;
  ownerId: string;
  createdBy: string;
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
  notes: string;
  active: boolean;
}

/**
 * Per-retail-branch custom selling price override.
 * Effective cost in a retail shop is always `product.wholesalePrice`.
 */
export interface PosBranchPriceDoc {
  id: string;
  ownerId: string;
  updatedBy: string;
  storeId: string;
  division: StoreDivision;
  productId: string;
  sellingPrice: number;
  minPrice: number;
  notes: string;
}

/**
 * Per-branch stock quantity for a shared master product.
 */
export interface PosBranchInventoryDoc {
  id: string;
  ownerId: string;
  updatedBy: string;
  storeId: string;
  division: StoreDivision;
  productId: string;
  qty: number;
  reorderLevel: number;
  shelfLocation: string;
}

/**
 * Branch-isolated customer base (each branch handles its own customers).
 */
export interface PosCustomerDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  name: string;
  phone: string;
  email: string;
  address: string;
  customerType: 'walkin' | 'retail' | 'wholesale' | 'dealer';
  balanceOwed: number;
  creditLimit: number;
  notes: string;
  active: boolean;
}

export interface PosSaleItem {
  productId: string;
  sku: string;
  name: string;
  category: PosCategory;
  qty: number;
  costPrice: number;
  unitPrice: number;
  lineTotal: number;
}

export type PosPaymentMethod = 'Cash' | 'Card' | 'EFT' | 'Split' | 'Account';

export interface PosSaleDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  receiptNo: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  dateIso: string;
  year: number;
  monthKey: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  items: PosSaleItem[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  totalCost: number;
  grossProfit: number;
  paymentMethod: PosPaymentMethod;
  amountPaid: number;
  changeGiven: number;
  balanceDue: number;
  linkedRepairId: string;
  notes: string;
  status: 'completed' | 'voided';
}

export type PosRepairStatus =
  | 'intake'
  | 'diagnosing'
  | 'waiting_parts'
  | 'in_repair'
  | 'ready'
  | 'collected'
  | 'cancelled';

export const POS_REPAIR_STATUSES: Array<{ key: PosRepairStatus; label: string }> = [
  { key: 'intake', label: 'Intake' },
  { key: 'diagnosing', label: 'Diagnosing' },
  { key: 'waiting_parts', label: 'Waiting Parts' },
  { key: 'in_repair', label: 'In Repair' },
  { key: 'ready', label: 'Ready' },
  { key: 'collected', label: 'Collected' },
  { key: 'cancelled', label: 'Cancelled' },
];

export const REPAIR_FAULT_CATEGORIES = [
  'Screen / LCD',
  'Battery',
  'Charging Port',
  'Back Glass / Housing',
  'Motherboard / IC',
  'Camera / Lens',
  'Speaker / Mic / Earpiece',
  'Software / FRP / Unlock',
  'Water Damage',
  'Buttons / Flex Cable',
  'Other',
];

export interface PosRepairDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  ticketNo: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  dateIso: string;
  year: number;
  monthKey: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  brand: string;
  modelName: string;
  modelCode: string;
  imeiSerial: string;
  faultCategory: string;
  faultDetails: string;
  conditionNotes: string;
  technicianName: string;
  partsUsed: string;
  partsCost: number;
  labourPrice: number;
  totalPrice: number;
  depositPaid: number;
  balanceDue: number;
  status: PosRepairStatus;
  promisedDate: string;
  linkedSaleId: string;
  notes: string;
}

export interface PosCustomModelDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  brand: string;
  series: string;
  name: string;
  codes: string;
}

export interface PosInventorySettingsDoc {
  ownerId: string;
  updatedBy: string;
  unsharedWholesaleStoreIds: string[];
  defaultReorderLevel: number;
  ownerPinHash?: string;
  ownerPinSalt?: string;
  managerPinHash?: string;
  managerPinSalt?: string;
}

export type PosStockMovementType =
  | 'sale'
  | 'restock'
  | 'adjustment'
  | 'opening'
  | 'return'
  | 'void';

export interface PosStockMovementDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  productId: string;
  productSku: string;
  productName: string;
  dateIso: string;
  type: PosStockMovementType;
  qtyChange: number;
  qtyBefore: number;
  qtyAfter: number;
  unitCost: number;
  unitPrice: number;
  reference: string;
  notes: string;
}

export type PosPriceMode =
  | 'shared_wholesale'
  | 'independent_wholesale'
  | 'custom_retail'
  | 'default_retail';

export function resolveBranchPricing(
  product: PosProductDoc,
  storeDivision: StoreDivision,
  branchPrice?: PosBranchPriceDoc | null,
  options?: {
    storeId?: string;
    unsharedWholesaleStoreIds?: string[];
  }
): {
  effectiveCost: number;
  effectiveSellPrice: number;
  marginAmount: number;
  marginPercent: number;
  isCustomRetailPrice: boolean;
  isCustomWholesalePrice: boolean;
  priceMode: PosPriceMode;
} {
  if (storeDivision === 'wholesale') {
    const cost = Number(product.baseCost) || 0;
    const isUnshared = Boolean(
      options?.storeId &&
        options?.unsharedWholesaleStoreIds &&
        options.unsharedWholesaleStoreIds.includes(options.storeId)
    );
    const hasOverride =
      isUnshared &&
      branchPrice !== undefined &&
      branchPrice !== null &&
      branchPrice.sellingPrice > 0;
    const sell = hasOverride
      ? Number(branchPrice.sellingPrice)
      : Number(product.wholesalePrice) || 0;
    const margin = sell - cost;
    return {
      effectiveCost: cost,
      effectiveSellPrice: sell,
      marginAmount: margin,
      marginPercent: sell > 0 ? (margin / sell) * 100 : 0,
      isCustomRetailPrice: false,
      isCustomWholesalePrice: hasOverride,
      priceMode: isUnshared ? 'independent_wholesale' : 'shared_wholesale',
    };
  }
  // RETAIL SHOP RULE:
  // Cost for a Retail shop is automatically the shared Wholesale Price!
  // Retail shop sets its own selling price independently (fallback to defaultRetailPrice).
  const retailCost = Number(product.wholesalePrice) || 0;
  const hasOverride =
    branchPrice !== undefined && branchPrice !== null && branchPrice.sellingPrice > 0;
  const sell = hasOverride
    ? Number(branchPrice.sellingPrice)
    : Number(product.defaultRetailPrice) > 0
    ? Number(product.defaultRetailPrice)
    : retailCost;
  const margin = sell - retailCost;
  return {
    effectiveCost: retailCost,
    effectiveSellPrice: sell,
    marginAmount: margin,
    marginPercent: sell > 0 ? (margin / sell) * 100 : 0,
    isCustomRetailPrice: hasOverride,
    isCustomWholesalePrice: false,
    priceMode: hasOverride ? 'custom_retail' : 'default_retail',
  };
}
