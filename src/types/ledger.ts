export type UserRole = 'owner' | 'wholesale_manager' | 'retail_manager' | 'staff';
export type ProfileRole = UserRole | 'pending';
export type StaffAccessLevel = 'view' | 'edit' | 'full';
export type EmployeeVisibilityScope = 'none' | 'self' | 'all';
export type StaffFeatureKey =
  | 'overview'
  | 'daily_sheet'
  | 'sales'
  | 'purchases'
  | 'transactions'
  | 'payments'
  | 'rmb_exchange'
  | 'suppliers'
  | 'employees'
  | 'stores'
  | 'warehouse'
  | 'pos'
  | 'pos_catalog'
  | 'repairs'
  | 'reports';

export type Division = 'wholesale' | 'retail' | 'unassigned';
export type StoreDivision = 'wholesale' | 'retail';

export type RecordCategory =
  | 'sales'
  | 'purchases'
  | 'transactions'
  | 'payments'
  | 'employees'
  | 'general';

export type EntryCategory = Exclude<RecordCategory, 'general'>;
export type EntryStatus = 'Paid' | 'Pending' | 'Partial' | 'Overdue' | 'Settled';

export interface WorkspaceConfigDoc {
  ownerId: string;
  ownerEmail: string;
  businessName: string;
  currencyCode: string;
  currencySymbol: string;
  activeYear: number;
}

export interface UserProfileDoc {
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  role: ProfileRole;
  accessLevel?: StaffAccessLevel;
  divisionScope: 'all' | 'wholesale' | 'retail' | 'stores' | 'none';
  assignedStores: string[];
  allowedFeatures?: StaffFeatureKey[];
  employeeScope?: EmployeeVisibilityScope;
  linkedEmployeeName?: string;
  canAccessRmb?: boolean;
  active?: boolean;
}

export interface StoreDoc {
  id: string;
  ownerId: string;
  name: string;
  division: StoreDivision;
  location: string;
  managerName: string;
  active: boolean;
}

export interface ImportBatchDoc {
  id: string;
  ownerId: string;
  spreadsheetId: string;
  spreadsheetName: string;
  sheetTitle: string;
  category: EntryCategory;
  division: StoreDivision;
  storeName: string;
  recordsImported: number;
  createdAtIso: string;
}

export interface DriveSpreadsheetFile {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
  ownerEmail?: string;
}

export interface SheetColumnMapping {
  headerRowIndex: number;
  dateCol: number | null;
  amountCol: number | null;
  quantityCol: number | null;
  unitPriceCol: number | null;
  partyCol: number | null;
  itemCol: number | null;
  paymentMethodCol: number | null;
  employeeCol: number | null;
  takenCol: number | null;
  owedCol: number | null;
  repaidCol: number | null;
  statusCol: number | null;
  referenceCol: number | null;
  storeCol: number | null;
  notesCol: number | null;
}

export interface SheetTabOverride {
  category?: RecordCategory;
  division?: Division;
  storeName?: string;
  hidden?: boolean;
  mapping?: Partial<SheetColumnMapping>;
}

export interface ParsedSheetTab {
  key: string;
  spreadsheetId: string;
  spreadsheetName: string;
  spreadsheetUrl?: string;
  sheetId: number;
  sheetTitle: string;
  rowCount: number;
  colCount: number;
  headers: string[];
  rawRows: string[][];
  dataRows: string[][];
  category: RecordCategory;
  division: Division;
  storeName: string;
  mapping: SheetColumnMapping;
  confidence: 'high' | 'medium' | 'low';
  lastModified?: string;
}

export interface NormalizedRecord {
  id: string;
  ownerId?: string;
  createdBy?: string;
  storeId?: string;
  tabKey: string;
  spreadsheetId: string;
  spreadsheetName: string;
  sheetTitle: string;
  rowIndex1Based: number;
  category: RecordCategory;
  division: Division;
  storeName: string;
  date: Date | null;
  dateIso: string | null;
  year?: number;
  monthKey?: string;
  amount: number;
  quantity: number | null;
  unitPrice: number | null;
  party: string;
  item: string;
  paymentMethod: string;
  employeeName: string;
  employeeUid?: string;
  moneyTaken: number;
  moneyOwed: number;
  moneyRepaid: number;
  status: string;
  reference: string;
  notes: string;
  source?: 'app' | 'sheets_import';
  rawRow: string[];
}

export interface EmployeeSummary {
  employeeName: string;
  division: Division;
  stores: string[];
  totalTaken: number;
  totalRepaid: number;
  totalOwed: number;
  entriesCount: number;
  lastDateIso: string | null;
}

export interface StoreSummary {
  storeName: string;
  division: Division;
  sales: number;
  purchases: number;
  transactions: number;
  payments: number;
  grossProfit: number;
  netCashFlow: number;
  employeeTaken: number;
  employeeOwed: number;
  recordCount: number;
  tabKeys: string[];
}

export interface BackupRequirement {
  label: string;
  recordCount: number;
  helperText?: string;
  onDownloadBackup: () => void | Promise<void>;
}

export interface PendingConfirmation {
  title: string;
  description: string;
  details: { label: string; value: string }[];
  confirmLabel: string;
  destructive?: boolean;
  requireConfirmText?: string;
  requireBackup?: BackupRequirement;
  onConfirm: () => Promise<void>;
}

export interface MonthlyReportSummary {
  monthKey: string;
  label: string;
  totalSales: number;
  wholesaleSales: number;
  retailSales: number;
  totalPurchases: number;
  wholesalePurchases: number;
  retailPurchases: number;
  totalExpenses: number;
  totalPayments: number;
  grossProfit: number;
  netCashFlow: number;
  marginPercent: number;
  totalEmployeeTaken: number;
  totalEmployeeOwed: number;
  storeBreakdown: StoreSummary[];
  prevMonthSales: number;
  salesDeltaPercent: number | null;
  recordCount: number;
}

export interface RoleInviteDoc {
  id: string;
  ownerId: string;
  email: string;
  displayName: string;
  role: UserRole;
  divisionScope: 'all' | 'wholesale' | 'retail';
  assignedStores: string[];
  createdAtIso?: string;
}

export interface DailySheetRowDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  storeId: string;
  storeName: string;
  division: StoreDivision;
  dateIso: string;
  year: number;
  monthKey: string;
  netCash: number;
  cardSale: number;
  eftSale: number;
  totalSale: number;
  tillCashOut: number;
  expense: number;
  expenseDetails: string;
  stockTransferIn: number;
  purchases: number;
  cashIn: number;
  cashOut: number;
  remarks: string;
}

export interface DailySheetSummaryDoc {
  id: string;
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
}

export type RmbEntryType = 'deposit' | 'payout' | 'opening';
export type RmbSheetFormat = 'rmb_balance' | 'rand_balance';
export type RmbForeignCurrency = 'RMB' | 'PKR';

export interface RmbLedgerEntryDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  agentName: string;
  dateIso: string;
  entryTime?: string;
  year: number;
  monthKey: string;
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
  notes: string;
}

export type SupplierCurrency = 'ZAR' | 'RMB' | 'USD' | 'OTHER';

export interface SupplierDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  name: string;
  contactName: string;
  phone: string;
  country: string;
  currency: SupplierCurrency;
  notes: string;
  active: boolean;
  enerpizeId?: string;
  enerpizeSyncedAt?: string;
}

export interface RmbAgentDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  name: string;
  sheetFormat?: RmbSheetFormat;
  notes: string;
  active: boolean;
}

export type WarehouseEntryType =
  | 'opening'
  | 'po_china'
  | 'po_local'
  | 'transfer_out'
  | 'branch_payment'
  | 'other_payment'
  | 'other_charge'
  | 'branch_expense';

export interface WarehouseEntryDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  dateIso: string;
  year: number;
  monthKey: string;
  entryType: WarehouseEntryType;
  branchId: string;
  branchName: string;
  poReference: string;
  supplierName: string;
  description: string;
  costAmount: number;
  markupPercent: number;
  markupAmount: number;
  totalAmount: number;
  paymentMethod: string;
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
  notes: string;
}

export type PiRecEntryType = 'opening' | 'pi_invoice' | 'payment' | 'adjustment';
export type PiRecShipmentStatus = 'shipped' | 'partial' | 'received';

export interface PiRecEntryDoc {
  id: string;
  ownerId: string;
  createdBy: string;
  dateIso: string;
  year: number;
  monthKey: string;
  entryType: PiRecEntryType;
  supplierId: string;
  supplierName: string;
  currency: SupplierCurrency;
  piReference: string;
  containerRef: string;
  shipmentStatus: PiRecShipmentStatus;
  description: string;
  amount: number;
  receivedAmount: number;
  paymentMethod: string;
  sourceStoreId?: string;
  sourceStoreName?: string;
  linkedDailySheetId?: string;
  linkedCashOutAmount?: number;
  linkedRmbAgent?: string;
  linkedRmbEntryId?: string;
  linkedRmbAmount?: number;
  notes: string;
}

