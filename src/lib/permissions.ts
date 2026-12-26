import {
  EmployeeVisibilityScope,
  EntryCategory,
  StaffFeatureKey,
  UserProfileDoc,
  UserRole,
} from '../types/ledger';

export interface StaffFeatureDefinition {
  key: StaffFeatureKey;
  label: string;
  shortLabel: string;
  description: string;
}

export const STAFF_FEATURES: StaffFeatureDefinition[] = [
  {
    key: 'overview',
    label: 'Overview Dashboard',
    shortLabel: 'Overview',
    description: 'Summary KPIs & charts for assigned stores',
  },
  {
    key: 'daily_sheet',
    label: 'Daily Store Sheet',
    shortLabel: 'Daily Sheet',
    description: 'Daily cash, card, EFT & till cashbook',
  },
  {
    key: 'sales',
    label: 'Sales Invoices',
    shortLabel: 'Sales',
    description: 'View or add sales invoices',
  },
  {
    key: 'purchases',
    label: 'Purchases Invoices',
    shortLabel: 'Purchases',
    description: 'View or add supplier purchase invoices',
  },
  {
    key: 'transactions',
    label: 'Daily Expenses',
    shortLabel: 'Expenses',
    description: 'Daybook expenses & petty cash',
  },
  {
    key: 'payments',
    label: 'Payments & Settlements',
    shortLabel: 'Payments',
    description: 'Collections, payouts & transfers',
  },
  {
    key: 'rmb_exchange',
    label: 'Rand ↔ RMB / PKR',
    shortLabel: 'RMB/PKR',
    description: 'Exchange agent statements & payouts',
  },
  {
    key: 'suppliers',
    label: 'Suppliers Directory',
    shortLabel: 'Suppliers',
    description: 'Supplier contacts & totals',
  },
  {
    key: 'employees',
    label: 'Employees (Salaries & Advances)',
    shortLabel: 'Employees',
    description: 'Salary credits & cash advances',
  },
  {
    key: 'stores',
    label: 'Stores & Shops',
    shortLabel: 'Stores',
    description: 'View assigned store details & summaries',
  },
  {
    key: 'warehouse',
    label: 'WH Balance Sheets',
    shortLabel: 'WH Balance Sheets',
    description: 'China/local POs, 7% branch transfers, expenses & branch balances',
  },
  {
    key: 'pos',
    label: 'POS Register & Sales',
    shortLabel: 'POS',
    description: 'Ring up sales, receipts & branch customers',
  },
  {
    key: 'pos_catalog',
    label: 'POS Products & Pricing',
    shortLabel: 'Catalog & Prices',
    description: 'Shared products, branch stock & selling prices',
  },
  {
    key: 'repairs',
    label: 'Phone Repairs Bench',
    shortLabel: 'Repairs',
    description: 'Repair tickets & 13-brand model/code lookup',
  },
  {
    key: 'reports',
    label: 'Monthly Reports',
    shortLabel: 'Reports',
    description: 'Monthly statements & Excel/PDF exports',
  },
];

export const ALL_FEATURE_KEYS: StaffFeatureKey[] = STAFF_FEATURES.map((f) => f.key);

export const LEGACY_DEFAULT_STAFF_FEATURES: StaffFeatureKey[] = [
  'overview',
  'daily_sheet',
  'sales',
  'purchases',
  'transactions',
  'payments',
  'suppliers',
  'stores',
  'reports',
];

export interface StaffPermissionPreset {
  id: string;
  label: string;
  description: string;
  accessLevel: 'view' | 'edit';
  features: StaffFeatureKey[];
  employeeScope: EmployeeVisibilityScope;
}

export const STAFF_PERMISSION_PRESETS: StaffPermissionPreset[] = [
  {
    id: 'cashier',
    label: 'Cashier / Sales Clerk',
    description: 'POS register, repairs intake, daily sheet & expenses only.',
    accessLevel: 'edit',
    features: ['overview', 'pos', 'repairs', 'daily_sheet', 'sales', 'transactions'],
    employeeScope: 'none',
  },
  {
    id: 'store_manager',
    label: 'Store Manager',
    description: 'All assigned store operations + POS, pricing, repairs & own salary.',
    accessLevel: 'edit',
    features: [
      'overview',
      'pos',
      'pos_catalog',
      'repairs',
      'daily_sheet',
      'sales',
      'purchases',
      'transactions',
      'payments',
      'suppliers',
      'stores',
      'reports',
      'employees',
    ],
    employeeScope: 'self',
  },
  {
    id: 'accountant',
    label: 'Accountant',
    description: 'Full financial view across assigned stores, including all staff salaries.',
    accessLevel: 'view',
    features: [
      'overview',
      'daily_sheet',
      'sales',
      'purchases',
      'transactions',
      'payments',
      'suppliers',
      'employees',
      'stores',
      'reports',
    ],
    employeeScope: 'all',
  },
  {
    id: 'self_service',
    label: 'Own Salary Only',
    description: 'Can only log in to check their own salary & cash advances.',
    accessLevel: 'view',
    features: ['employees'],
    employeeScope: 'self',
  },
];

export function sanitizeFeatureList(list: unknown): StaffFeatureKey[] {
  if (!Array.isArray(list)) return [];
  const validSet = new Set<string>(ALL_FEATURE_KEYS);
  const out: StaffFeatureKey[] = [];
  for (const item of list) {
    if (typeof item === 'string' && validSet.has(item) && !out.includes(item as StaffFeatureKey)) {
      out.push(item as StaffFeatureKey);
    }
  }
  return out;
}

export function getEffectiveFeatures(
  profile: UserProfileDoc | null | undefined
): StaffFeatureKey[] {
  if (!profile) return [];
  if (profile.role === 'owner' || profile.role === 'wholesale_manager') {
    return [...ALL_FEATURE_KEYS];
  }
  if (profile.role === 'retail_manager') {
    return ALL_FEATURE_KEYS.filter((k) => k !== 'rmb_exchange' && k !== 'warehouse');
  }
  if (profile.role === 'staff') {
    if (Array.isArray(profile.allowedFeatures)) {
      return sanitizeFeatureList(profile.allowedFeatures);
    }
    return profile.canAccessRmb
      ? [...LEGACY_DEFAULT_STAFF_FEATURES, 'rmb_exchange']
      : [...LEGACY_DEFAULT_STAFF_FEATURES];
  }
  return [];
}

export function getEffectiveEmployeeScope(
  profile: UserProfileDoc | null | undefined
): EmployeeVisibilityScope {
  if (!profile) return 'none';
  if (
    profile.role === 'owner' ||
    profile.role === 'wholesale_manager' ||
    profile.role === 'retail_manager'
  ) {
    return 'all';
  }
  if (profile.role === 'staff') {
    if (
      profile.employeeScope === 'all' ||
      profile.employeeScope === 'self' ||
      profile.employeeScope === 'none'
    ) {
      return profile.employeeScope;
    }
    return 'none';
  }
  return 'none';
}

export function canRoleAccessFeature(
  effectiveRole: UserRole,
  profile: UserProfileDoc | null | undefined,
  feature: StaffFeatureKey
): boolean {
  if (effectiveRole === 'owner') return true;
  if (effectiveRole === 'wholesale_manager') return true;
  if (effectiveRole === 'retail_manager') {
    return feature !== 'rmb_exchange' && feature !== 'warehouse';
  }
  const feats = getEffectiveFeatures(profile);
  return feats.includes(feature);
}

export function canRoleViewEmployees(
  effectiveRole: UserRole,
  profile: UserProfileDoc | null | undefined
): boolean {
  if (effectiveRole !== 'staff') return true;
  return (
    canRoleAccessFeature(effectiveRole, profile, 'employees') &&
    getEffectiveEmployeeScope(profile) !== 'none'
  );
}

export function canRoleViewAllEmployees(
  effectiveRole: UserRole,
  profile: UserProfileDoc | null | undefined
): boolean {
  if (effectiveRole !== 'staff') return true;
  return (
    canRoleAccessFeature(effectiveRole, profile, 'employees') &&
    getEffectiveEmployeeScope(profile) === 'all'
  );
}

export function canRoleEditCategory(
  effectiveRole: UserRole,
  profile: UserProfileDoc | null | undefined,
  category: EntryCategory
): boolean {
  if (effectiveRole === 'owner' || effectiveRole === 'wholesale_manager' || effectiveRole === 'retail_manager') {
    return true;
  }
  if (profile?.accessLevel !== 'edit') return false;
  if (category === 'employees') {
    return canRoleViewAllEmployees(effectiveRole, profile);
  }
  return canRoleAccessFeature(effectiveRole, profile, category);
}

export function getFeatureLabel(key: StaffFeatureKey): string {
  return STAFF_FEATURES.find((f) => f.key === key)?.shortLabel || key;
}

export function describeEmployeeScope(scope: EmployeeVisibilityScope | undefined): string {
  if (scope === 'all') return 'All Staff Salaries';
  if (scope === 'self') return 'Own Salary Only';
  return 'Salaries Hidden';
}
