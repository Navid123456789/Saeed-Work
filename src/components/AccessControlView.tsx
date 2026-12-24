import { useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  Eye,
  KeyRound,
  Lock,
  PenLine,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  EmployeeVisibilityScope,
  PendingConfirmation,
  ProfileRole,
  RoleInviteDoc,
  StaffFeatureKey,
  StoreDoc,
  UserProfileDoc,
  UserRole,
  WorkspaceConfigDoc,
} from '../types/ledger';
import {
  createStaffAccount,
  deleteRoleInvite,
  removeUserProfile,
  updateStaffPermissions,
  updateUserRole,
  updateWorkspaceConfig,
} from '../lib/firestoreStore';
import {
  ALL_FEATURE_KEYS,
  describeEmployeeScope,
  getEffectiveEmployeeScope,
  getEffectiveFeatures,
  getFeatureLabel,
  STAFF_FEATURES,
  STAFF_PERMISSION_PRESETS,
  StaffPermissionPreset,
} from '../lib/permissions';
import { DropdownSelect } from './DropdownSelect';

interface AccessControlViewProps {
  config: WorkspaceConfigDoc;
  users: UserProfileDoc[];
  invites: RoleInviteDoc[];
  stores: StoreDoc[];
  employeeNames?: string[];
  currentUserId: string;
  activeRolePreview: UserRole;
  onChangeRolePreview: (role: UserRole) => void;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

const CURRENCY_OPTIONS = [
  { code: 'ZAR', symbol: 'R ', label: 'South African Rand — ZAR (R)' },
  { code: 'CNY', symbol: '¥', label: 'Chinese Yuan — CNY (¥)' },
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'INR', symbol: '₹', label: 'INR (₹)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'AED', symbol: 'AED ', label: 'AED' },
  { code: 'SAR', symbol: 'SAR ', label: 'SAR' },
  { code: 'PKR', symbol: 'Rs.', label: 'PKR (Rs.)' },
  { code: 'NGN', symbol: '₦', label: 'NGN (₦)' },
  { code: 'KES', symbol: 'KSh ', label: 'KES (KSh)' },
];

const DEFAULT_NEW_FEATURES: StaffFeatureKey[] = [
  'overview',
  'daily_sheet',
  'sales',
  'transactions',
];

interface PermissionMatrixFieldsProps {
  features: StaffFeatureKey[];
  onChangeFeatures: (next: StaffFeatureKey[]) => void;
  employeeScope: EmployeeVisibilityScope;
  onChangeEmployeeScope: (next: EmployeeVisibilityScope) => void;
  linkedEmployeeName: string;
  onChangeLinkedEmployeeName: (next: string) => void;
  onApplyPreset: (preset: StaffPermissionPreset) => void;
  employeeNames: string[];
  idPrefix: string;
}

function PermissionMatrixFields({
  features,
  onChangeFeatures,
  employeeScope,
  onChangeEmployeeScope,
  linkedEmployeeName,
  onChangeLinkedEmployeeName,
  onApplyPreset,
  employeeNames,
  idPrefix,
}: PermissionMatrixFieldsProps) {
  const toggleFeature = (key: StaffFeatureKey) => {
    const exists = features.includes(key);
    const next = exists ? features.filter((k) => k !== key) : [...features, key];
    onChangeFeatures(next);
    if (key === 'employees' && exists) {
      onChangeEmployeeScope('none');
    } else if (key === 'employees' && !exists && employeeScope === 'none') {
      onChangeEmployeeScope('self');
    }
  };

  const hasEmployeesFeature = features.includes('employees');

  return (
    <div className="space-y-4">
      {/* Quick Presets */}
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-slate-700">Quick role presets (optional)</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {STAFF_PERMISSION_PRESETS.map((preset) => (
            <button
              key={`${idPrefix}-${preset.id}`}
              type="button"
              onClick={() => onApplyPreset(preset)}
              className="text-left px-3 py-2 rounded-md border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-400 transition-colors cursor-pointer"
            >
              <p className="text-xs font-semibold text-slate-900">{preset.label}</p>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                {preset.description}
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* Individual Functions / Pages */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-700">
            Which functions &amp; pages can they see? ({features.length} of {ALL_FEATURE_KEYS.length})
          </p>
          <div className="flex items-center gap-3 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => {
                onChangeFeatures([...ALL_FEATURE_KEYS]);
              }}
              className="text-teal-700 hover:underline cursor-pointer"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeFeatures([]);
                onChangeEmployeeScope('none');
              }}
              className="text-slate-500 hover:underline cursor-pointer"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {STAFF_FEATURES.map((feat) => {
            const checked = features.includes(feat.key);
            return (
              <label
                key={`${idPrefix}-${feat.key}`}
                className={`flex items-start gap-2.5 px-3 py-2 rounded-md border text-xs cursor-pointer transition-colors ${
                  checked
                    ? 'bg-teal-50 border-teal-600 text-teal-950'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleFeature(feat.key)}
                  className="accent-teal-700 mt-0.5"
                />
                <span className="min-w-0">
                  <span className="block font-medium">{feat.label}</span>
                  <span className="block text-[11px] text-slate-500 leading-tight mt-0.5">
                    {feat.description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {/* Employee Salary & Advance Privacy */}
      <div className="p-4 rounded-md border border-slate-200 bg-slate-50/70 space-y-3">
        <div className="flex items-start gap-2">
          <Lock className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
          <div>
            <p className="text-xs font-semibold text-slate-900">
              Employee Salary &amp; Advance Privacy
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Control whether this person can see other employees&apos; salaries and advances taken.
            </p>
          </div>
        </div>

        {!hasEmployeesFeature ? (
          <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded px-3 py-2">
            Salaries &amp; advances are completely hidden because the <strong>Employees</strong> function is unchecked above.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    value: 'none' as EmployeeVisibilityScope,
                    title: 'Hidden',
                    desc: 'Cannot view any salaries or advances',
                  },
                  {
                    value: 'self' as EmployeeVisibilityScope,
                    title: 'Own Salary Only',
                    desc: 'Sees only their own linked record',
                  },
                  {
                    value: 'all' as EmployeeVisibilityScope,
                    title: 'All in Assigned Stores',
                    desc: 'Sees all employees in their stores',
                  },
                ]
              ).map((opt) => {
                const selected = employeeScope === opt.value;
                return (
                  <button
                    key={`${idPrefix}-emp-${opt.value}`}
                    type="button"
                    onClick={() => onChangeEmployeeScope(opt.value)}
                    className={`text-left px-3 py-2 rounded-md border text-xs cursor-pointer transition-colors ${
                      selected
                        ? 'bg-white border-teal-700 text-teal-950 ring-1 ring-teal-700'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <p className="font-semibold">{opt.title}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</p>
                  </button>
                );
              })}
            </div>

            {employeeScope === 'self' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {employeeNames.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Pick Existing Employee Name
                    </label>
                    <DropdownSelect
                      value={
                        employeeNames.find(
                          (n) => n.toLowerCase() === linkedEmployeeName.trim().toLowerCase()
                        ) || ''
                      }
                      ariaLabel="Pick linked employee name"
                      placeholder="Select employee record"
                      onChange={(val) => {
                        if (val) onChangeLinkedEmployeeName(val);
                      }}
                      options={[
                        { value: '', label: '— Choose existing employee —' },
                        ...employeeNames.map((n) => ({ value: n, label: n })),
                      ]}
                      className="w-full px-3 py-2 text-xs bg-white"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Exact Linked Employee Name
                  </label>
                  <input
                    type="text"
                    value={linkedEmployeeName}
                    onChange={(e) => onChangeLinkedEmployeeName(e.target.value)}
                    placeholder="Must match employee ledger name"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function AccessControlView({
  config,
  users,
  invites,
  stores,
  employeeNames = [],
  currentUserId,
  activeRolePreview,
  onChangeRolePreview,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: AccessControlViewProps) {
  const [businessName, setBusinessName] = useState(config.businessName);
  const [currencyCode, setCurrencyCode] = useState(config.currencyCode);
  const [activeYear, setActiveYear] = useState(config.activeYear);
  const [savingConfig, setSavingConfig] = useState(false);

  // Create Staff (Username + PIN) form state
  const [staffName, setStaffName] = useState('');
  const [staffUsername, setStaffUsername] = useState('');
  const [staffPin, setStaffPin] = useState('');
  const [staffAccess, setStaffAccess] = useState<'view' | 'edit'>('view');
  const [staffStoreIds, setStaffStoreIds] = useState<string[]>([]);
  const [staffFeatures, setStaffFeatures] = useState<StaffFeatureKey[]>([...DEFAULT_NEW_FEATURES]);
  const [staffEmployeeScope, setStaffEmployeeScope] = useState<EmployeeVisibilityScope>('none');
  const [staffLinkedEmployee, setStaffLinkedEmployee] = useState('');
  const [creatingStaff, setCreatingStaff] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastCreated, setLastCreated] = useState<{
    name: string;
    username: string;
    pin: string;
    access: 'view' | 'edit';
    featureCount: number;
    employeeScope: EmployeeVisibilityScope;
  } | null>(null);

  // Edit Staff modal state
  const [editingStaff, setEditingStaff] = useState<UserProfileDoc | null>(null);
  const [editName, setEditName] = useState('');
  const [editAccess, setEditAccess] = useState<'view' | 'edit'>('view');
  const [editStoreIds, setEditStoreIds] = useState<string[]>([]);
  const [editFeatures, setEditFeatures] = useState<StaffFeatureKey[]>([]);
  const [editEmployeeScope, setEditEmployeeScope] = useState<EmployeeVisibilityScope>('none');
  const [editLinkedEmployee, setEditLinkedEmployee] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const storeNameMap = new Map(stores.map((s) => [s.id, s.name]));

  const toggleStoreId = (list: string[], setList: (next: string[]) => void, id: string) => {
    setList(list.includes(id) ? list.filter((s) => s !== id) : [...list, id]);
  };

  const applyCreatePreset = (preset: StaffPermissionPreset) => {
    setStaffAccess(preset.accessLevel);
    setStaffFeatures([...preset.features]);
    setStaffEmployeeScope(preset.employeeScope);
    if (preset.employeeScope === 'self' && !staffLinkedEmployee && staffName.trim()) {
      setStaffLinkedEmployee(staffName.trim());
    }
  };

  const applyEditPreset = (preset: StaffPermissionPreset) => {
    setEditAccess(preset.accessLevel);
    setEditFeatures([...preset.features]);
    setEditEmployeeScope(preset.employeeScope);
    if (preset.employeeScope === 'self' && !editLinkedEmployee && editName.trim()) {
      setEditLinkedEmployee(editName.trim());
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const cur =
      CURRENCY_OPTIONS.find((c) => c.code === currencyCode) || CURRENCY_OPTIONS[0];
    setSavingConfig(true);
    setFormError(null);
    try {
      await updateWorkspaceConfig({
        businessName: businessName.trim() || 'Multi-Store Operations',
        currencyCode: cur.code,
        currencySymbol: cur.symbol,
        activeYear: Number(activeYear) || 2027,
      });
      await onRefresh();
      onNotice('Saved workspace settings.');
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to save workspace settings.'
      );
    } finally {
      setSavingConfig(false);
    }
  };

  const validateStaffPermissions = (
    storeIds: string[],
    features: StaffFeatureKey[],
    employeeScope: EmployeeVisibilityScope,
    linkedName: string
  ): string | null => {
    if (features.length === 0) {
      return 'Enable at least one function/page for this staff member.';
    }
    const wantsRmb = features.includes('rmb_exchange');
    const wantsSelfSalary = features.includes('employees') && employeeScope === 'self';
    if (storeIds.length === 0 && !wantsRmb && !wantsSelfSalary) {
      return 'Select at least one store, Rand ↔ RMB / PKR, or Own Salary Only access.';
    }
    if (wantsSelfSalary && !linkedName.trim()) {
      return 'Enter or pick the exact employee name so they can see their own salary & advances.';
    }
    return null;
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const effectiveEmpScope: EmployeeVisibilityScope = staffFeatures.includes('employees')
      ? staffEmployeeScope
      : 'none';
    const validationError = validateStaffPermissions(
      staffStoreIds,
      staffFeatures,
      effectiveEmpScope,
      staffLinkedEmployee
    );
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setCreatingStaff(true);
    try {
      const created = await createStaffAccount({
        displayName: staffName,
        username: staffUsername,
        pin: staffPin,
        accessLevel: staffAccess,
        assignedStoreIds: staffStoreIds,
        allowedFeatures: staffFeatures,
        employeeScope: effectiveEmpScope,
        linkedEmployeeName: effectiveEmpScope === 'self' ? staffLinkedEmployee.trim() : '',
        canAccessRmb: staffFeatures.includes('rmb_exchange'),
      });
      setLastCreated({
        name: created.displayName,
        username: created.username || staffUsername.trim().toLowerCase(),
        pin: staffPin.trim(),
        access: staffAccess,
        featureCount: staffFeatures.length,
        employeeScope: effectiveEmpScope,
      });
      setStaffName('');
      setStaffUsername('');
      setStaffPin('');
      setStaffAccess('view');
      setStaffStoreIds([]);
      setStaffFeatures([...DEFAULT_NEW_FEATURES]);
      setStaffEmployeeScope('none');
      setStaffLinkedEmployee('');
      await onRefresh();
      onNotice(
        `Created staff login "${created.username}" (${staffFeatures.length} functions · ${describeEmployeeScope(
          effectiveEmpScope
        )}).`
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create staff login.');
    } finally {
      setCreatingStaff(false);
    }
  };

  const openEditStaff = (u: UserProfileDoc) => {
    setEditingStaff(u);
    setEditName(u.displayName);
    setEditAccess(u.accessLevel === 'edit' ? 'edit' : 'view');
    setEditStoreIds(u.assignedStores || []);
    setEditFeatures(getEffectiveFeatures(u));
    setEditEmployeeScope(getEffectiveEmployeeScope(u));
    setEditLinkedEmployee(u.linkedEmployeeName || '');
    setEditActive(u.active !== false);
    setFormError(null);
  };

  const handleSaveStaffEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    const effectiveEmpScope: EmployeeVisibilityScope = editFeatures.includes('employees')
      ? editEmployeeScope
      : 'none';
    const validationError = validateStaffPermissions(
      editStoreIds,
      editFeatures,
      effectiveEmpScope,
      editLinkedEmployee
    );
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setSavingEdit(true);
    setFormError(null);
    try {
      await updateStaffPermissions(editingStaff.uid, {
        displayName: editName.trim() || editingStaff.username || 'Staff',
        accessLevel: editAccess,
        assignedStoreIds: editStoreIds,
        allowedFeatures: editFeatures,
        employeeScope: effectiveEmpScope,
        linkedEmployeeName: effectiveEmpScope === 'self' ? editLinkedEmployee.trim() : '',
        canAccessRmb: editFeatures.includes('rmb_exchange'),
        active: editActive,
      });
      setEditingStaff(null);
      await onRefresh();
      onNotice(`Updated access for ${editName.trim()}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to update staff access.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (u: UserProfileDoc) => {
    setBusyId(u.uid);
    setFormError(null);
    try {
      const nextActive = u.active === false;
      const effectiveFeats = getEffectiveFeatures(u);
      const effectiveEmpScope = getEffectiveEmployeeScope(u);
      await updateStaffPermissions(u.uid, {
        displayName: u.displayName,
        accessLevel: u.accessLevel === 'edit' ? 'edit' : 'view',
        assignedStoreIds: u.assignedStores || [],
        allowedFeatures: effectiveFeats,
        employeeScope: effectiveEmpScope,
        linkedEmployeeName: u.linkedEmployeeName || '',
        canAccessRmb: effectiveFeats.includes('rmb_exchange'),
        active: nextActive,
      });
      await onRefresh();
      onNotice(`${u.displayName} ${nextActive ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleLegacyRoleChange = async (user: UserProfileDoc, newRole: ProfileRole) => {
    setBusyId(user.uid);
    setFormError(null);
    try {
      await updateUserRole(user.uid, newRole, user.assignedStores || []);
      await onRefresh();
      onNotice(`Updated ${user.displayName}'s role.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to update role.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveUser = (user: UserProfileDoc) => {
    const confirmLabel = user.username || user.displayName || user.email;
    onRequestConfirm({
      title: `Remove "${user.displayName}"?`,
      description:
        'Removes this user profile and immediately revokes their access to the workspace.',
      details: [
        { label: 'Name', value: user.displayName },
        { label: 'Login', value: user.username ? `@${user.username}` : user.email },
        { label: 'Role', value: user.role },
      ],
      confirmLabel: 'Remove User',
      destructive: true,
      requireConfirmText: confirmLabel,
      onConfirm: async () => {
        setBusyId(user.uid);
        setFormError(null);
        try {
          await removeUserProfile(user.uid);
          await onRefresh();
          onNotice(`Removed ${user.displayName}.`);
        } catch (err) {
          setFormError(err instanceof Error ? err.message : 'Failed to remove user.');
          throw err;
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const handleDeleteInvite = (inv: RoleInviteDoc) => {
    onRequestConfirm({
      title: `Remove invite for "${inv.email}"?`,
      description:
        'Deletes this pre-assigned role invite so this email will no longer receive automatic access.',
      details: [
        { label: 'Email', value: inv.email },
        { label: 'Role', value: inv.role },
      ],
      confirmLabel: 'Remove Invite',
      destructive: true,
      requireConfirmText: inv.email,
      onConfirm: async () => {
        setBusyId(inv.id);
        setFormError(null);
        try {
          await deleteRoleInvite(inv.id);
          await onRefresh();
          onNotice(`Removed invite for ${inv.email}.`);
        } catch (err) {
          setFormError(err instanceof Error ? err.message : 'Failed to remove invite.');
          throw err;
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
      onNotice('Copied login details.');
    } catch {
      onNotice('Copy blocked by browser.');
    }
  };

  const staffUsers = users.filter((u) => u.role === 'staff');
  const otherUsers = users.filter((u) => u.role !== 'staff' && u.uid !== currentUserId);
  const activeEmails = new Set(users.map((u) => u.email.trim().toLowerCase()));
  const pendingInvites = invites.filter(
    (inv) => !activeEmails.has(inv.email.trim().toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
          Roles, Store Access &amp; Privacy
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Choose each team member&apos;s stores, individual functions, View Only or Edit access, and whether they can see salaries &amp; advances.
        </p>
      </div>

      {formError && (
        <div
          role="alert"
          className="px-4 py-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {formError}
        </div>
      )}

      {lastCreated && (
        <div className="px-5 py-4 bg-teal-50 border border-teal-200 rounded-lg flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5 text-xs text-teal-900">
            <p className="font-semibold text-sm flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-teal-700" />
              Share these login details with {lastCreated.name}
            </p>
            <p className="font-mono">
              Link: {window.location.origin} · Username:{' '}
              <strong>{lastCreated.username}</strong> · PIN:{' '}
              <strong>{lastCreated.pin}</strong> · Access:{' '}
              {lastCreated.access === 'edit' ? 'Edit & Add' : 'View Only'} ·{' '}
              {lastCreated.featureCount} functions · {describeEmployeeScope(lastCreated.employeeScope)}
            </p>
            <p className="text-[11px] text-teal-800">
              Note: Save this PIN now—it isn&apos;t shown again for security.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                copyText(
                  `LedgerGrid Login\nLink: ${window.location.origin}\nUsername: ${lastCreated.username}\nPIN: ${lastCreated.pin}`,
                  'last-created'
                )
              }
              className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              {copiedId === 'last-created' ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              Copy Details
            </button>
            <button
              type="button"
              onClick={() => setLastCreated(null)}
              className="p-1.5 text-teal-700 hover:text-teal-900 cursor-pointer"
              aria-label="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Create Staff Login Card */}
      <form
        onSubmit={handleCreateStaff}
        className="bg-white border border-teal-200 rounded-lg p-6 space-y-5"
      >
        <div className="flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-teal-700" />
          <h2 className="font-display font-semibold text-base text-slate-900">
            Create Staff Login (Username &amp; PIN)
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Staff Name
            </label>
            <input
              type="text"
              required
              value={staffName}
              onChange={(e) => setStaffName(e.target.value)}
              placeholder="e.g. Umer Ali"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Username
            </label>
            <input
              type="text"
              required
              value={staffUsername}
              onChange={(e) => setStaffUsername(e.target.value)}
              placeholder="e.g. umerali"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              PIN (6+ digits)
            </label>
            <input
              type="text"
              required
              minLength={6}
              maxLength={32}
              value={staffPin}
              onChange={(e) => setStaffPin(e.target.value)}
              placeholder="e.g. 482910"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div className="sm:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Permission
            </label>
            <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => setStaffAccess('view')}
                className={`py-1.5 text-xs font-semibold rounded flex items-center justify-center gap-1 cursor-pointer ${
                  staffAccess === 'view'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                View
              </button>
              <button
                type="button"
                onClick={() => setStaffAccess('edit')}
                className={`py-1.5 text-xs font-semibold rounded flex items-center justify-center gap-1 cursor-pointer ${
                  staffAccess === 'edit'
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                <PenLine className="w-3.5 h-3.5" />
                Edit
              </button>
            </div>
          </div>
        </div>

        {/* Store Selection */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-700">
              Which stores can they access?
            </p>
            {stores.length > 0 && (
              <div className="flex items-center gap-3 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => setStaffStoreIds(stores.map((s) => s.id))}
                  className="text-teal-700 hover:underline cursor-pointer"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setStaffStoreIds([])}
                  className="text-slate-500 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {stores.length === 0 ? (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
              Create your stores under Stores &amp; Shops first so you can assign them here.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {stores.map((s) => {
                const checked = staffStoreIds.includes(s.id);
                return (
                  <label
                    key={s.id}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-md border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'bg-teal-50 border-teal-600 text-teal-900 font-medium'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        toggleStoreId(staffStoreIds, setStaffStoreIds, s.id)
                      }
                      className="accent-teal-700"
                    />
                    <span className="truncate">{s.name}</span>
                    <span className="ml-auto text-[10px] uppercase text-slate-500">
                      {s.division}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        <PermissionMatrixFields
          features={staffFeatures}
          onChangeFeatures={setStaffFeatures}
          employeeScope={staffEmployeeScope}
          onChangeEmployeeScope={setStaffEmployeeScope}
          linkedEmployeeName={staffLinkedEmployee}
          onChangeLinkedEmployeeName={setStaffLinkedEmployee}
          onApplyPreset={applyCreatePreset}
          employeeNames={employeeNames}
          idPrefix="create"
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <p className="text-[11px] text-slate-500">
            Forgot a staff member&apos;s PIN later? Disable or delete them and create a new Username &amp; PIN.
          </p>
          <button
            type="submit"
            disabled={creatingStaff}
            className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
          >
            {creatingStaff ? 'Creating Login…' : 'Create Staff Login'}
          </button>
        </div>
      </form>

      {/* Staff Accounts Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display font-semibold text-base text-slate-900">
            Staff Accounts ({staffUsers.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Change stores, switch between View Only and Edit, or disable access immediately.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Name</th>
                <th className="py-2.5 px-3">Username</th>
                <th className="py-2.5 px-3">Allowed Stores</th>
                <th className="py-2.5 px-3">Functions &amp; Privacy</th>
                <th className="py-2.5 px-3">Access</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staffUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-slate-500">
                    No staff logins created yet. Use the form above to add your first team member.
                  </td>
                </tr>
              ) : (
                staffUsers.map((u) => {
                  const assignedLabels = (u.assignedStores || []).map(
                    (id) => storeNameMap.get(id) || id
                  );
                  const effectiveFeats = getEffectiveFeatures(u);
                  const empScope = getEffectiveEmployeeScope(u);
                  const showsEmpBadge = effectiveFeats.includes('employees');
                  const isDisabled = u.active === false;
                  const featSummary =
                    effectiveFeats.length === ALL_FEATURE_KEYS.length
                      ? 'All functions'
                      : effectiveFeats.length <= 3
                      ? effectiveFeats.map(getFeatureLabel).join(', ')
                      : `${effectiveFeats.slice(0, 3).map(getFeatureLabel).join(', ')} +${effectiveFeats.length - 3}`;
                  return (
                    <tr
                      key={u.uid}
                      className={isDisabled ? 'bg-slate-50 text-slate-400' : 'hover:bg-slate-50'}
                    >
                      <td className="py-3 px-4 text-xs font-semibold text-slate-900">
                        {u.displayName}
                      </td>
                      <td className="py-3 px-3 text-xs font-mono text-slate-700">
                        @{u.username || u.email.split('@')[0]}
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600">
                        <div className="flex flex-wrap gap-1">
                          {assignedLabels.length > 0 ? (
                            assignedLabels.map((name, idx) => (
                              <span
                                key={`${u.uid}-st-${idx}`}
                                className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px]"
                              >
                                {name}
                              </span>
                            ))
                          ) : (
                            <span className="text-slate-400">No stores</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600">
                        <div className="space-y-1">
                          <p
                            className="text-[11px] font-medium text-slate-800"
                            title={effectiveFeats.map(getFeatureLabel).join(', ')}
                          >
                            {featSummary || 'None'}
                          </p>
                          <div className="flex items-center gap-1 text-[11px]">
                            <ShieldCheck className="w-3 h-3 shrink-0 text-slate-400" />
                            <span
                              className={
                                !showsEmpBadge || empScope === 'none'
                                  ? 'text-slate-500'
                                  : empScope === 'self'
                                  ? 'text-blue-700 font-medium'
                                  : 'text-amber-800 font-medium'
                              }
                            >
                              {!showsEmpBadge
                                ? 'Salaries Hidden'
                                : describeEmployeeScope(empScope)}
                              {showsEmpBadge && empScope === 'self' && u.linkedEmployeeName
                                ? ` (${u.linkedEmployeeName})`
                                : ''}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs font-medium whitespace-nowrap">
                        {u.accessLevel === 'edit' ? (
                          <span className="text-teal-800">Edit &amp; Add</span>
                        ) : (
                          <span className="text-slate-600">View Only</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        <button
                          type="button"
                          disabled={busyId === u.uid}
                          onClick={() => handleToggleActive(u)}
                          className={`text-xs font-medium underline cursor-pointer disabled:opacity-50 ${
                            isDisabled ? 'text-red-700' : 'text-teal-800'
                          }`}
                        >
                          {isDisabled ? 'Disabled' : 'Active'}
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              `LedgerGrid Login\nLink: ${window.location.origin}\nUsername: ${u.username || u.email.split('@')[0]}`,
                              u.uid
                            )
                          }
                          className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer mr-1"
                          title="Copy login link & username"
                        >
                          {copiedId === u.uid ? (
                            <Check className="w-3.5 h-3.5 text-teal-700" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditStaff(u)}
                          className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer mr-1"
                          title="Edit stores, functions & privacy"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === u.uid}
                          onClick={() => handleRemoveUser(u)}
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-50"
                          title="Remove staff account"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Workspace Preferences & Role Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSaveWorkspace}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <h2 className="font-display font-semibold text-base text-slate-900">
            Workspace Preferences
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Business Name
              </label>
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Currency
              </label>
              <DropdownSelect
                value={currencyCode}
                ariaLabel="Currency"
                onChange={(val) => setCurrencyCode(val)}
                options={CURRENCY_OPTIONS.map((c) => ({
                  value: c.code,
                  label: c.label,
                }))}
                className="w-full px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Default Operating Year
              </label>
              <input
                type="number"
                min={2020}
                max={2040}
                value={activeYear}
                onChange={(e) => setActiveYear(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <p className="text-xs text-slate-500">
              Primary Owner:{' '}
              <span className="font-mono text-slate-800">{config.ownerEmail}</span>
            </p>
            <button
              type="submit"
              disabled={savingConfig}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
            >
              {savingConfig ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </form>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6">
          <h2 className="font-display font-semibold text-base text-slate-900">
            Preview Division Dashboards
          </h2>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            Quickly switch your view to inspect wholesale or retail totals.
          </p>
          <div className="space-y-2">
            {(
              [
                {
                  role: 'owner' as UserRole,
                  title: 'Owner',
                  desc: 'Full access to all stores, RMB payments, reports, and staff.',
                },
                {
                  role: 'wholesale_manager' as UserRole,
                  title: 'Wholesale View',
                  desc: 'Shows only wholesale store sheets and RMB payments.',
                },
                {
                  role: 'retail_manager' as UserRole,
                  title: 'Retail View',
                  desc: 'Shows strictly retail shop data and reports.',
                },
              ]
            ).map((opt) => (
              <button
                key={opt.role}
                type="button"
                onClick={() => onChangeRolePreview(opt.role)}
                className={`w-full text-left px-4 py-2.5 rounded-md border transition-colors cursor-pointer ${
                  activeRolePreview === opt.role
                    ? 'border-teal-700 bg-teal-50/70'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">
                    {opt.title}
                  </span>
                  {activeRolePreview === opt.role && (
                    <span className="text-xs font-medium text-teal-800">Active</span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-0.5">{opt.desc}</p>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Legacy Google Accounts (only shown if any exist) */}
      {(otherUsers.length > 0 || pendingInvites.length > 0) && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display font-semibold text-sm text-slate-900">
              Other Google Accounts &amp; Invites ({otherUsers.length + pendingInvites.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                {otherUsers.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{u.displayName}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{u.email}</td>
                    <td className="py-2.5 px-3">
                      <DropdownSelect
                        value={u.role}
                        ariaLabel="Assigned role"
                        disabled={busyId === u.uid}
                        onChange={(val) =>
                          handleLegacyRoleChange(u, val as ProfileRole)
                        }
                        options={[
                          { value: 'pending', label: 'Pending' },
                          { value: 'wholesale_manager', label: 'Wholesale Manager' },
                          { value: 'retail_manager', label: 'Retail Manager' },
                          { value: 'owner', label: 'Owner' },
                        ]}
                        className="px-2.5 py-1 text-xs min-w-[155px]"
                      />
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleRemoveUser(u)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Remove"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
                {pendingInvites.map((inv) => (
                  <tr key={inv.id} className="hover:bg-slate-50 bg-amber-50/30">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{inv.displayName}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">{inv.email}</td>
                    <td className="py-2.5 px-3 text-slate-500">
                      Legacy invite ({inv.role.replace('_', ' ')})
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteInvite(inv)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Remove invite"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit Staff Permissions Modal */}
      {editingStaff && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div>
                <h3 className="font-display font-semibold text-base text-slate-900">
                  Edit Access — @{editingStaff.username || editingStaff.email.split('@')[0]}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Changes apply immediately on the database and their next page refresh.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStaffEdit} className="p-6 space-y-5 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Staff Name
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Permission
                  </label>
                  <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-md">
                    <button
                      type="button"
                      onClick={() => setEditAccess('view')}
                      className={`py-2 text-xs font-semibold rounded cursor-pointer ${
                        editAccess === 'view' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      View Only
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditAccess('edit')}
                      className={`py-2 text-xs font-semibold rounded cursor-pointer ${
                        editAccess === 'edit' ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      Edit &amp; Add
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <p className="text-xs font-medium text-slate-700">Allowed Stores</p>
                  {stores.length > 0 && (
                    <div className="flex items-center gap-3 text-[11px] font-medium">
                      <button
                        type="button"
                        onClick={() => setEditStoreIds(stores.map((s) => s.id))}
                        className="text-teal-700 hover:underline cursor-pointer"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditStoreIds([])}
                        className="text-slate-500 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-40 overflow-y-auto">
                  {stores.map((s) => {
                    const checked = editStoreIds.includes(s.id);
                    return (
                      <label
                        key={s.id}
                        className={`flex items-center gap-2 px-3 py-2 rounded-md border text-xs cursor-pointer ${
                          checked
                            ? 'bg-teal-50 border-teal-600 text-teal-900 font-medium'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            toggleStoreId(editStoreIds, setEditStoreIds, s.id)
                          }
                          className="accent-teal-700"
                        />
                        <span className="truncate">{s.name}</span>
                        <span className="ml-auto text-[10px] uppercase text-slate-500">
                          {s.division}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <PermissionMatrixFields
                features={editFeatures}
                onChangeFeatures={setEditFeatures}
                employeeScope={editEmployeeScope}
                onChangeEmployeeScope={setEditEmployeeScope}
                linkedEmployeeName={editLinkedEmployee}
                onChangeLinkedEmployeeName={setEditLinkedEmployee}
                onApplyPreset={applyEditPreset}
                employeeNames={employeeNames}
                idPrefix="edit"
              />

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                  className="accent-teal-700"
                />
                <span>Account active (uncheck to block login immediately)</span>
              </label>

              {formError && (
                <p
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2"
                >
                  {formError}
                </p>
              )}

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingStaff(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {savingEdit ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
