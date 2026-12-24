import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CreditCard,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  Package,
  Plus,
  Receipt,
  Repeat2,
  Search,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import {
  DailySheetRowDoc,
  DailySheetSummaryDoc,
  PendingConfirmation,
  RmbAgentDoc,
  RmbLedgerEntryDoc,
  StoreDoc,
  SupplierDoc,
  WarehouseEntryDoc,
  WarehouseEntryType,
} from '../types/ledger';
import {
  deleteRmbLedgerEntry,
  deleteWarehouseEntry,
  resolveRmbSheetFormat,
  saveRmbLedgerEntry,
  saveWarehouseEntry,
  syncDailySheetCashColumn,
} from '../lib/firestoreStore';
import { formatMoney } from '../lib/analytics';
import { exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface WarehouseViewProps {
  isActualOwner: boolean;
  canEdit?: boolean;
  canEditDailySheet?: boolean;
  canEditRmb?: boolean;
  stores: StoreDoc[];
  suppliers: SupplierDoc[];
  entries: WarehouseEntryDoc[];
  dailyRows?: DailySheetRowDoc[];
  dailySummaries?: DailySheetSummaryDoc[];
  rmbAgents?: RmbAgentDoc[];
  rmbEntries?: RmbLedgerEntryDoc[];
  ownerId: string;
  currencySymbol: string;
  defaultYear: number;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

type WarehouseTab = 'overview' | 'branch_sheet' | 'pos';
type PaymentKind = 'branch_payment' | 'other_payment' | 'other_charge';

const DEFAULT_MARKUP_PERCENT = 7;

const EXPENSE_CATEGORIES = [
  'Rent',
  'Salaries',
  'Utilities',
  'Transport / Courier',
  'Other Expense',
];

const ENTRY_TYPE_LABELS: Record<WarehouseEntryType, string> = {
  opening: 'Opening Bal',
  po_china: 'China PO',
  po_local: 'Local PO',
  transfer_out: 'Stock Transfer',
  branch_payment: 'Stock Payment',
  other_payment: 'Other Payment',
  other_charge: 'Other Charge',
  branch_expense: 'Expense',
};

function cleanZero(val: number): number {
  return Math.abs(val) < 0.005 ? 0 : val;
}

function getBranchBalanceTone(val: number): 'owed' | 'credit' | 'settled' {
  const safe = cleanZero(val);
  if (safe > 0) return 'owed'; // Branch owes WH (red)
  if (safe < 0) return 'credit'; // Branch overpaid / credit (green)
  return 'settled';
}

function branchBalanceColor(val: number): string {
  const tone = getBranchBalanceTone(val);
  if (tone === 'owed') return 'text-red-700';
  if (tone === 'credit') return 'text-emerald-700';
  return 'text-slate-600';
}

function branchBalanceLabel(val: number): string {
  const tone = getBranchBalanceTone(val);
  if (tone === 'owed') return 'Branch owes WH';
  if (tone === 'credit') return 'Branch credit (overpaid)';
  return 'Settled';
}

function isDebitToBranch(type: WarehouseEntryType): boolean {
  return type === 'transfer_out' || type === 'other_charge' || type === 'branch_expense';
}

function isPaymentFromBranch(type: WarehouseEntryType): boolean {
  return type === 'branch_payment' || type === 'other_payment';
}

function buildWhRemarkTag(kind: 'cashIn' | 'cashOut', branchName: string, label: string): string {
  const prefix = kind === 'cashIn' ? '[WH Cash In' : '[WH Expense';
  const cleanBranch = branchName.trim().slice(0, 32);
  const cleanLabel = label.trim().slice(0, 48);
  return `${prefix} - ${cleanBranch}${cleanLabel ? `: ${cleanLabel}` : ''}]`;
}

export function WarehouseView({
  isActualOwner,
  canEdit = true,
  canEditDailySheet = false,
  canEditRmb = false,
  stores,
  suppliers,
  entries,
  dailyRows = [],
  dailySummaries = [],
  rmbAgents = [],
  rmbEntries = [],
  ownerId,
  currencySymbol,
  defaultYear,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: WarehouseViewProps) {
  const [activeTab, setActiveTab] = useState<WarehouseTab>('overview');
  const [selectedBranch, setSelectedBranch] = useState<string>('');
  const [poOriginFilter, setPoOriginFilter] = useState<'all' | 'po_china' | 'po_local'>('all');
  const [search, setSearch] = useState('');

  // Entry modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [entryType, setEntryType] = useState<WarehouseEntryType>('transfer_out');
  const [dateIso, setDateIso] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState('');
  const [branchNameInput, setBranchNameInput] = useState('');
  const [poReference, setPoReference] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [description, setDescription] = useState('');
  const [costAmount, setCostAmount] = useState('');
  const [markupPercent, setMarkupPercent] = useState(String(DEFAULT_MARKUP_PERCENT));
  const [amountInput, setAmountInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('EFT');
  const [notes, setNotes] = useState('');

  // Expense fields
  const [expenseCategory, setExpenseCategory] = useState('Rent');
  const [takenFromBranch, setTakenFromBranch] = useState(false);
  const [sourceStoreId, setSourceStoreId] = useState('');
  const [syncExpenseCashOut, setSyncExpenseCashOut] = useState(false);

  // Payment -> Branch Daily Store Sheet (Cash In) fields
  const [paidIntoBranch, setPaidIntoBranch] = useState(false);
  const [targetStoreId, setTargetStoreId] = useState('');

  // Payment -> Rand <-> RMB supplier / agent link fields
  const [linkToRmbAgent, setLinkToRmbAgent] = useState(false);
  const [selectedRmbAgent, setSelectedRmbAgent] = useState('');
  const [rmbExchangeRate, setRmbExchangeRate] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editingRow = useMemo(
    () => (editingId ? entries.find((e) => e.id === editingId) || null : null),
    [editingId, entries]
  );

  const wholesaleStores = useMemo(
    () =>
      stores
        .filter((s) => s.division === 'wholesale' && s.active !== false)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [stores]
  );

  const activeAllStores = useMemo(
    () =>
      stores
        .filter((s) => s.active !== false)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [stores]
  );

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name)),
    [suppliers]
  );

  // Build list of available Rand <-> RMB suppliers / agents
  const rmbAgentOptions = useMemo(() => {
    const map = new Map<string, { name: string; format: 'rmb_balance' | 'rand_balance' }>();
    map.set('JOE', { name: 'JOE', format: 'rmb_balance' });
    map.set('TARIQ', { name: 'TARIQ', format: 'rand_balance' });
    for (const ag of rmbAgents) {
      if (ag.active === false) continue;
      const clean = ag.name.trim().toUpperCase();
      if (!clean) continue;
      map.set(clean, {
        name: clean,
        format: resolveRmbSheetFormat(clean, ag.sheetFormat),
      });
    }
    for (const e of rmbEntries) {
      const clean = (e.agentName || '').trim().toUpperCase();
      if (!clean || map.has(clean)) continue;
      map.set(clean, {
        name: clean,
        format: resolveRmbSheetFormat(clean),
      });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [rmbAgents, rmbEntries]);

  const selectedAgentFormat = useMemo(() => {
    if (!selectedRmbAgent) return 'rand_balance' as const;
    const found = rmbAgentOptions.find(
      (a) => a.name.toUpperCase() === selectedRmbAgent.toUpperCase()
    );
    return found ? found.format : resolveRmbSheetFormat(selectedRmbAgent);
  }, [rmbAgentOptions, selectedRmbAgent]);

  // Month COH snapshot per store for helpful preview
  const selectedMonthKey = useMemo(
    () => (dateIso && /^\d{4}-\d{2}/.test(dateIso) ? dateIso.slice(0, 7) : `${defaultYear || 2027}-01`),
    [dateIso, defaultYear]
  );

  const storeCohById = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of activeAllStores) {
      const sumDoc = dailySummaries.find(
        (d) => d.storeId === s.id && d.monthKey === selectedMonthKey
      );
      let coh = Number(sumDoc?.openingCash) || 0;
      const rows = dailyRows.filter(
        (r) => r.storeId === s.id && r.monthKey === selectedMonthKey
      );
      for (const r of rows) {
        coh = coh + r.netCash + r.cashIn - r.cashOut - r.expense - r.tillCashOut;
      }
      map.set(s.id, coh);
    }
    return map;
  }, [activeAllStores, dailySummaries, dailyRows, selectedMonthKey]);

  // Merge registered wholesale stores with any historical branch names in warehouseLedger
  const branchList = useMemo(() => {
    const map = new Map<string, { id: string; name: string; isRegistered: boolean }>();
    for (const s of wholesaleStores) {
      map.set(s.name.trim().toLowerCase(), { id: s.id, name: s.name, isRegistered: true });
    }
    for (const e of entries) {
      if (e.entryType === 'po_china' || e.entryType === 'po_local') continue;
      const cleanName = (e.branchName || '').trim();
      if (!cleanName) continue;
      const key = cleanName.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { id: e.branchId || '', name: cleanName, isRegistered: false });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [wholesaleStores, entries]);

  const activeBranchName =
    selectedBranch && branchList.some((b) => b.name.toLowerCase() === selectedBranch.toLowerCase())
      ? branchList.find((b) => b.name.toLowerCase() === selectedBranch.toLowerCase())!.name
      : branchList[0]?.name || '';

  // Compute global WH KPIs
  const warehouseTotals = useMemo(() => {
    let chinaPo = 0;
    let localPo = 0;
    let chinaCount = 0;
    let localCount = 0;
    let transferredCost = 0;
    let totalMarkup = 0;
    let totalBilled = 0;
    let stockPayments = 0;
    let otherPayments = 0;
    let otherCharges = 0;
    let expensesTotal = 0;
    let openingNet = 0;

    for (const e of entries) {
      if (e.entryType === 'po_china') {
        chinaPo += e.costAmount || e.totalAmount;
        chinaCount++;
      } else if (e.entryType === 'po_local') {
        localPo += e.costAmount || e.totalAmount;
        localCount++;
      } else if (e.entryType === 'transfer_out') {
        transferredCost += e.costAmount;
        totalMarkup += e.markupAmount;
        totalBilled += e.totalAmount;
      } else if (e.entryType === 'branch_payment') {
        stockPayments += e.totalAmount;
      } else if (e.entryType === 'other_payment') {
        otherPayments += e.totalAmount;
      } else if (e.entryType === 'other_charge') {
        otherCharges += e.totalAmount;
      } else if (e.entryType === 'branch_expense') {
        expensesTotal += e.totalAmount;
      } else if (e.entryType === 'opening') {
        openingNet += e.totalAmount;
      }
    }

    const totalPo = chinaPo + localPo;
    const totalCollected = stockPayments + otherPayments;
    const netBranchBalance =
      openingNet + totalBilled + otherCharges + expensesTotal - totalCollected;
    const estStockLeft = totalPo - transferredCost;

    return {
      chinaPo,
      localPo,
      chinaCount,
      localCount,
      totalPo,
      transferredCost,
      totalMarkup,
      totalBilled,
      stockPayments,
      otherPayments,
      otherCharges,
      expensesTotal,
      totalCollected,
      netBranchBalance,
      estStockLeft,
    };
  }, [entries]);

  // Per-branch summary rows for the Branches Overview tab
  const branchSummaries = useMemo(() => {
    return branchList.map((b) => {
      const key = b.name.trim().toLowerCase();
      let opening = 0;
      let costTransferred = 0;
      let markupTotal = 0;
      let billedTotal = 0;
      let stockPayments = 0;
      let otherPayments = 0;
      let otherCharges = 0;
      let expensesTotal = 0;
      let txCount = 0;

      for (const e of entries) {
        if (e.entryType === 'po_china' || e.entryType === 'po_local') continue;
        if ((e.branchName || '').trim().toLowerCase() !== key && (!b.id || e.branchId !== b.id)) {
          continue;
        }
        txCount++;
        if (e.entryType === 'opening') opening += e.totalAmount;
        else if (e.entryType === 'transfer_out') {
          costTransferred += e.costAmount;
          markupTotal += e.markupAmount;
          billedTotal += e.totalAmount;
        } else if (e.entryType === 'branch_payment') {
          stockPayments += e.totalAmount;
        } else if (e.entryType === 'other_payment') {
          otherPayments += e.totalAmount;
        } else if (e.entryType === 'other_charge') {
          otherCharges += e.totalAmount;
        } else if (e.entryType === 'branch_expense') {
          expensesTotal += e.totalAmount;
        }
      }

      const balance =
        opening + billedTotal + otherCharges + expensesTotal - (stockPayments + otherPayments);
      return {
        ...b,
        opening,
        costTransferred,
        markupTotal,
        billedTotal,
        stockPayments,
        otherPayments,
        otherCharges,
        expensesTotal,
        balance,
        txCount,
      };
    });
  }, [branchList, entries]);

  // Statement rows with running balance for the selected branch
  const branchStatementRows = useMemo(() => {
    if (!activeBranchName) return [];
    const targetName = activeBranchName.trim().toLowerCase();
    const targetObj = branchList.find((b) => b.name.toLowerCase() === targetName);
    const filtered = entries
      .filter(
        (e) =>
          e.entryType !== 'po_china' &&
          e.entryType !== 'po_local' &&
          ((e.branchName || '').trim().toLowerCase() === targetName ||
            (targetObj?.id && e.branchId === targetObj.id))
      )
      .sort(
        (a, b) =>
          a.dateIso.localeCompare(b.dateIso) ||
          (a.entryType === 'opening' ? -1 : b.entryType === 'opening' ? 1 : 0) ||
          a.id.localeCompare(b.id)
      );

    let running = 0;
    return filtered.map((e) => {
      if (e.entryType === 'opening' || isDebitToBranch(e.entryType)) {
        running += e.totalAmount;
      } else if (isPaymentFromBranch(e.entryType)) {
        running -= e.totalAmount;
      }
      return { ...e, runningBalance: running };
    });
  }, [entries, activeBranchName, branchList]);

  const visibleBranchRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return branchStatementRows;
    return branchStatementRows.filter((r) =>
      [
        r.dateIso,
        ENTRY_TYPE_LABELS[r.entryType],
        r.poReference,
        r.description,
        r.paymentMethod,
        r.expenseCategory || '',
        r.sourceStoreName || '',
        r.targetStoreName || '',
        r.linkedRmbAgent || '',
        r.notes,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [branchStatementRows, search]);

  const activeBranchClosing =
    branchStatementRows.length > 0
      ? branchStatementRows[branchStatementRows.length - 1].runningBalance
      : 0;

  // China & Local PO rows
  const poRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries
      .filter((e) => e.entryType === 'po_china' || e.entryType === 'po_local')
      .filter((e) => (poOriginFilter === 'all' ? true : e.entryType === poOriginFilter))
      .filter((e) => {
        if (!q) return true;
        return [e.dateIso, e.poReference, e.supplierName, e.description, e.notes]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.id.localeCompare(a.id));
  }, [entries, poOriginFilter, search]);

  const visiblePoTotal = useMemo(
    () => poRows.reduce((sum, r) => sum + (r.costAmount || r.totalAmount), 0),
    [poRows]
  );

  // Live transfer calculation preview
  const liveTransferCost = Number(costAmount) || 0;
  const liveMarkupPct = Math.max(0, Math.min(100, Number(markupPercent) || 0));
  const liveMarkupAmt = Number(((liveTransferCost * liveMarkupPct) / 100).toFixed(2));
  const liveTotalBilled = Number((liveTransferCost + liveMarkupAmt).toFixed(2));

  // Live Rand -> RMB preview
  const livePaymentNum = Number(amountInput) || 0;
  const liveRmbRateNum = Number(rmbExchangeRate) || 0;
  const liveRmbConverted =
    livePaymentNum > 0 && liveRmbRateNum > 0
      ? Number((livePaymentNum * liveRmbRateNum).toFixed(2))
      : 0;

  const openModal = (type: WarehouseEntryType, prefillBranch?: string) => {
    setEditingId(null);
    setEntryType(type);
    setDateIso(new Date().toISOString().slice(0, 10));

    const targetBranchName = prefillBranch || activeBranchName || branchList[0]?.name || '';
    const matched = wholesaleStores.find(
      (s) => s.name.toLowerCase() === targetBranchName.toLowerCase()
    );
    setBranchId(matched?.id || wholesaleStores[0]?.id || '');
    setBranchNameInput(matched ? matched.name : targetBranchName);

    setPoReference('');
    setSupplierName('');
    setDescription(
      type === 'opening' ? `Opening Balance (${defaultYear || 2027})` : ''
    );
    setCostAmount('');
    setMarkupPercent(type === 'transfer_out' ? String(DEFAULT_MARKUP_PERCENT) : '0');
    setAmountInput('');
    setPaymentMethod(type === 'branch_payment' || type === 'other_payment' ? 'EFT' : '');
    setNotes('');

    setExpenseCategory('Rent');
    setTakenFromBranch(false);
    setSourceStoreId(activeAllStores[0]?.id || '');
    setSyncExpenseCashOut(false);

    setPaidIntoBranch(false);
    setTargetStoreId(activeAllStores[0]?.id || '');

    setLinkToRmbAgent(false);
    setSelectedRmbAgent(rmbAgentOptions[0]?.name || 'TARIQ');
    setRmbExchangeRate('');

    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (row: WarehouseEntryDoc) => {
    setEditingId(row.id);
    setEntryType(row.entryType);
    setDateIso(row.dateIso);
    const matched = wholesaleStores.find(
      (s) => s.id === row.branchId || s.name.toLowerCase() === (row.branchName || '').toLowerCase()
    );
    setBranchId(matched?.id || row.branchId || '');
    setBranchNameInput(row.branchName || matched?.name || '');
    setPoReference(row.poReference || '');
    setSupplierName(row.supplierName || '');
    setDescription(row.description || '');
    setCostAmount(row.costAmount ? String(row.costAmount) : '');
    setMarkupPercent(
      row.entryType === 'transfer_out'
        ? String(row.markupPercent ?? DEFAULT_MARKUP_PERCENT)
        : String(row.markupPercent || 0)
    );
    setAmountInput(row.totalAmount ? String(row.totalAmount) : '');
    setPaymentMethod(row.paymentMethod || '');
    setNotes(row.notes || '');

    setExpenseCategory(row.expenseCategory || 'Rent');
    setTakenFromBranch(Boolean(row.sourceStoreId || row.sourceStoreName));
    setSourceStoreId(row.sourceStoreId || activeAllStores[0]?.id || '');
    setSyncExpenseCashOut(Boolean(row.linkedDailySheetId && row.linkedDailySheetField === 'cashOut'));

    setPaidIntoBranch(Boolean(row.targetStoreId || row.targetStoreName));
    setTargetStoreId(row.targetStoreId || activeAllStores[0]?.id || '');

    const hasRmb = Boolean(row.linkedRmbAgent && row.linkedRmbEntryId);
    setLinkToRmbAgent(hasRmb);
    setSelectedRmbAgent(row.linkedRmbAgent || rmbAgentOptions[0]?.name || 'TARIQ');
    if (hasRmb && row.linkedRmbEntryId) {
      const existingRmb = rmbEntries.find((r) => r.id === row.linkedRmbEntryId);
      setRmbExchangeRate(existingRmb?.exchangeRate ? String(existingRmb.exchangeRate) : '');
    } else {
      setRmbExchangeRate('');
    }

    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const isPo = entryType === 'po_china' || entryType === 'po_local';
      const isTransfer = entryType === 'transfer_out';
      const isExpense = entryType === 'branch_expense';
      const isPayment = entryType === 'branch_payment' || entryType === 'other_payment';

      let chosenBranchId = '';
      let chosenBranchName = '';
      if (!isPo) {
        if (wholesaleStores.length > 0 && branchId) {
          const st = wholesaleStores.find((s) => s.id === branchId);
          if (st) {
            chosenBranchId = st.id;
            chosenBranchName = st.name;
          }
        }
        if (!chosenBranchName) {
          chosenBranchName = branchNameInput.trim();
        }
        if (!chosenBranchName) {
          setError('Please select or enter a wholesale branch.');
          setSaving(false);
          return;
        }
      } else {
        chosenBranchName = 'WH Balance Sheets';
      }

      let finalCost = 0;
      let finalMarkupPct = 0;
      let finalMarkupAmt = 0;
      let finalTotal = 0;

      if (isPo) {
        finalCost = Number(costAmount) || 0;
        if (finalCost <= 0) {
          setError('Enter the PO cost amount greater than 0.');
          setSaving(false);
          return;
        }
        finalTotal = finalCost;
      } else if (isTransfer) {
        finalCost = Number(costAmount) || 0;
        if (finalCost <= 0) {
          setError('Enter the stock cost value greater than 0.');
          setSaving(false);
          return;
        }
        finalMarkupPct = Math.max(0, Math.min(100, Number(markupPercent) || 0));
        finalMarkupAmt = Number(((finalCost * finalMarkupPct) / 100).toFixed(2));
        finalTotal = Number((finalCost + finalMarkupAmt).toFixed(2));
      } else {
        finalTotal = Number(amountInput) || 0;
        if (entryType !== 'opening' && finalTotal <= 0) {
          setError('Enter an amount greater than 0.');
          setSaving(false);
          return;
        }
      }

      const defaultDesc =
        entryType === 'po_china'
          ? supplierName.trim()
            ? `China PO — ${supplierName.trim()}`
            : 'China Purchase Order'
          : entryType === 'po_local'
          ? supplierName.trim()
            ? `Local PO — ${supplierName.trim()}`
            : 'Local Purchase Order'
          : entryType === 'transfer_out'
          ? poReference.trim()
            ? `Stock Transfer (${poReference.trim()})`
            : `Stock Transfer (+${finalMarkupPct}%)`
          : entryType === 'branch_payment'
          ? 'Payment Against Stock'
          : entryType === 'other_payment'
          ? 'Other Payment'
          : entryType === 'other_charge'
          ? 'Other Charge'
          : entryType === 'branch_expense'
          ? `${expenseCategory} Expense`
          : `Opening Balance (${defaultYear || 2027})`;

      const finalDescription = description.trim() || defaultDesc;

      // Resolve selected source store (expense taken from another branch)
      const chosenSourceStore =
        isExpense && takenFromBranch
          ? activeAllStores.find((s) => s.id === sourceStoreId) || null
          : null;
      if (isExpense && takenFromBranch && !chosenSourceStore) {
        setError('Select which branch this expense was taken from.');
        setSaving(false);
        return;
      }

      // Resolve selected target store (payment made into a branch)
      const chosenTargetStore =
        isPayment && paidIntoBranch
          ? activeAllStores.find((s) => s.id === targetStoreId) || null
          : null;
      if (isPayment && paidIntoBranch && !chosenTargetStore) {
        setError('Select which branch the payment was made into.');
        setSaving(false);
        return;
      }

      // Resolve RMB supplier / agent link
      const wantsRmbLink = isPayment && linkToRmbAgent && canEditRmb;
      if (wantsRmbLink && !selectedRmbAgent.trim()) {
        setError('Select a Rand ↔ RMB supplier / agent to record this payment against.');
        setSaving(false);
        return;
      }

      // --- 1. Daily Store Sheet Cash In / Cash Out sync ---
      const oldDailySheetId = editingRow?.linkedDailySheetId || '';
      const oldDailySheetField = editingRow?.linkedDailySheetField || '';
      const oldDailySheetAmount = editingRow?.linkedDailySheetAmount || 0;
      const oldRemarkTag =
        oldDailySheetId && editingRow
          ? buildWhRemarkTag(
              oldDailySheetField === 'cashOut' ? 'cashOut' : 'cashIn',
              editingRow.branchName || '',
              editingRow.description || ''
            )
          : '';

      const wantsCashInSync =
        isPayment && paidIntoBranch && paymentMethod === 'Cash' && Boolean(chosenTargetStore) && canEditDailySheet;
      const wantsCashOutSync =
        isExpense && takenFromBranch && syncExpenseCashOut && Boolean(chosenSourceStore) && canEditDailySheet;

      let linkedDailySheetId = '';
      let linkedDailySheetField: 'cashIn' | 'cashOut' | '' = '';
      let linkedDailySheetAmount = 0;

      if (wantsCashInSync && chosenTargetStore) {
        const matchingRow = dailyRows.find(
          (r) => r.storeId === chosenTargetStore.id && r.dateIso === dateIso
        );
        const res = await syncDailySheetCashColumn({
          column: 'cashIn',
          oldDailySheetId,
          oldColumn: oldDailySheetField,
          oldAmount: oldDailySheetAmount,
          oldRemarkTag,
          targetStore: chosenTargetStore,
          targetDateIso: dateIso,
          targetAmount: finalTotal,
          targetRemarkTag: buildWhRemarkTag('cashIn', chosenBranchName, finalDescription),
          existingTargetRowId: matchingRow?.id,
          ownerId,
        });
        linkedDailySheetId = res.linkedDailySheetId;
        linkedDailySheetField = res.linkedField;
        linkedDailySheetAmount = res.linkedAmount;
      } else if (wantsCashOutSync && chosenSourceStore) {
        const matchingRow = dailyRows.find(
          (r) => r.storeId === chosenSourceStore.id && r.dateIso === dateIso
        );
        const res = await syncDailySheetCashColumn({
          column: 'cashOut',
          oldDailySheetId,
          oldColumn: oldDailySheetField,
          oldAmount: oldDailySheetAmount,
          oldRemarkTag,
          targetStore: chosenSourceStore,
          targetDateIso: dateIso,
          targetAmount: finalTotal,
          targetRemarkTag: buildWhRemarkTag('cashOut', chosenBranchName, finalDescription),
          existingTargetRowId: matchingRow?.id,
          ownerId,
        });
        linkedDailySheetId = res.linkedDailySheetId;
        linkedDailySheetField = res.linkedField;
        linkedDailySheetAmount = res.linkedAmount;
      } else if (oldDailySheetId && oldDailySheetAmount > 0 && canEditDailySheet) {
        // Reverse previous link since it is no longer applicable (e.g. switched to EFT or unchecked)
        await syncDailySheetCashColumn({
          column: oldDailySheetField === 'cashOut' ? 'cashOut' : 'cashIn',
          oldDailySheetId,
          oldColumn: oldDailySheetField,
          oldAmount: oldDailySheetAmount,
          oldRemarkTag,
          targetStore: null,
          targetDateIso: dateIso,
          targetAmount: 0,
          targetRemarkTag: '',
          ownerId,
        });
      } else if (oldDailySheetId && oldDailySheetAmount > 0 && !canEditDailySheet) {
        // Preserve link metadata if user lacks daily sheet permission
        linkedDailySheetId = oldDailySheetId;
        linkedDailySheetField = oldDailySheetField;
        linkedDailySheetAmount = oldDailySheetAmount;
      }

      // --- 2. Rand <-> RMB Supplier / Agent sync ---
      const oldRmbEntryId = editingRow?.linkedRmbEntryId || '';
      const oldRmbAgent = editingRow?.linkedRmbAgent || '';
      const oldRmbAmount = editingRow?.linkedRmbAmount || 0;

      let linkedRmbAgent = '';
      let linkedRmbEntryId = '';
      let linkedRmbAmount = 0;

      if (wantsRmbLink) {
        const cleanAgent = selectedRmbAgent.trim().toUpperCase();
        const agentFormat = selectedAgentFormat;
        const canReuseOldId = Boolean(oldRmbEntryId && oldRmbAgent.toUpperCase() === cleanAgent);

        if (oldRmbEntryId && !canReuseOldId) {
          await deleteRmbLedgerEntry(oldRmbEntryId);
        }

        const rateNum = agentFormat === 'rmb_balance' ? Math.max(0, Number(rmbExchangeRate) || 0) : 0;
        const rmbInNum =
          agentFormat === 'rmb_balance' && rateNum > 0
            ? Number((finalTotal * rateNum).toFixed(2))
            : 0;

        const rmbDesc = `From ${chosenBranchName} — ${finalDescription}`.slice(0, 200);
        const rmbNotes = [
          poReference.trim() ? `Ref: ${poReference.trim()}` : '',
          paymentMethod ? `Method: ${paymentMethod}` : '',
          chosenTargetStore ? `Paid into: ${chosenTargetStore.name}` : '',
          'Linked from WH Balance Sheets',
        ]
          .filter(Boolean)
          .join(' · ');

        linkedRmbEntryId = await saveRmbLedgerEntry({
          id: canReuseOldId ? oldRmbEntryId : undefined,
          ownerId,
          agentName: cleanAgent,
          dateIso,
          entryTime: '',
          entryType: agentFormat === 'rand_balance' ? 'payout' : 'deposit',
          foreignCurrency: 'RMB',
          description: rmbDesc,
          randAmount: finalTotal,
          exchangeRate: rateNum,
          rmbIn: rmbInNum,
          takenRmb: 0,
          notes: rmbNotes,
        });
        linkedRmbAgent = cleanAgent;
        linkedRmbAmount = finalTotal;
      } else if (oldRmbEntryId && canEditRmb) {
        await deleteRmbLedgerEntry(oldRmbEntryId);
      } else if (oldRmbEntryId && !canEditRmb) {
        linkedRmbAgent = oldRmbAgent;
        linkedRmbEntryId = oldRmbEntryId;
        linkedRmbAmount = oldRmbAmount;
      }

      // --- 3. Save WH Balance Sheet entry ---
      await saveWarehouseEntry({
        id: editingId || undefined,
        ownerId,
        dateIso,
        entryType,
        branchId: chosenBranchId,
        branchName: chosenBranchName,
        poReference: poReference.trim(),
        supplierName: isPo ? supplierName.trim() : '',
        description: finalDescription,
        costAmount: finalCost,
        markupPercent: finalMarkupPct,
        markupAmount: finalMarkupAmt,
        totalAmount: finalTotal,
        paymentMethod: isPo || isTransfer ? '' : paymentMethod,
        expenseCategory: isExpense ? expenseCategory : '',
        sourceStoreId: chosenSourceStore ? chosenSourceStore.id : '',
        sourceStoreName: chosenSourceStore ? chosenSourceStore.name : '',
        targetStoreId: chosenTargetStore ? chosenTargetStore.id : '',
        targetStoreName: chosenTargetStore ? chosenTargetStore.name : '',
        linkedDailySheetId,
        linkedDailySheetField,
        linkedDailySheetAmount,
        linkedRmbAgent,
        linkedRmbEntryId,
        linkedRmbAmount,
        notes: notes.trim(),
      });

      setModalOpen(false);
      await onRefresh();

      const extraNotes: string[] = [];
      if (linkedDailySheetField === 'cashIn' && chosenTargetStore) {
        extraNotes.push(`Added ${formatMoney(finalTotal, currencySymbol)} to ${chosenTargetStore.name} Cash In.`);
      } else if (linkedDailySheetField === 'cashOut' && chosenSourceStore) {
        extraNotes.push(`Deducted ${formatMoney(finalTotal, currencySymbol)} from ${chosenSourceStore.name} Cash Out.`);
      }
      if (linkedRmbAgent) {
        extraNotes.push(`Recorded against ${linkedRmbAgent} (Rand ↔ RMB).`);
      }
      const suffix = extraNotes.length > 0 ? ` ${extraNotes.join(' ')}` : '';

      if (isTransfer) {
        setSelectedBranch(chosenBranchName);
        setActiveTab('branch_sheet');
        onNotice(
          `Transferred ${formatMoney(finalCost, currencySymbol)} + ${finalMarkupPct}% (${formatMoney(
            finalTotal,
            currencySymbol
          )}) to ${chosenBranchName}.`
        );
      } else if (isPo) {
        setActiveTab('pos');
        onNotice(
          `Recorded ${entryType === 'po_china' ? 'China' : 'Local'} PO (${formatMoney(
            finalCost,
            currencySymbol
          )}) in WH Balance Sheets.`
        );
      } else {
        setSelectedBranch(chosenBranchName);
        setActiveTab('branch_sheet');
        onNotice(
          `Recorded ${ENTRY_TYPE_LABELS[entryType]} (${formatMoney(
            finalTotal,
            currencySymbol
          )}) for ${chosenBranchName}.${suffix}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (row: WarehouseEntryDoc) => {
    const label = ENTRY_TYPE_LABELS[row.entryType];
    const extraWarning: string[] = [];
    if (row.linkedDailySheetId && row.linkedDailySheetAmount) {
      const colLabel = row.linkedDailySheetField === 'cashOut' ? 'Cash Out' : 'Cash In';
      const storeLabel =
        row.linkedDailySheetField === 'cashOut'
          ? row.sourceStoreName || 'Daily Store Sheet'
          : row.targetStoreName || 'Daily Store Sheet';
      extraWarning.push(
        `Will also reverse ${formatMoney(row.linkedDailySheetAmount, currencySymbol)} from ${storeLabel} (${colLabel}).`
      );
    }
    if (row.linkedRmbEntryId && row.linkedRmbAgent) {
      extraWarning.push(
        `Will also remove the linked payment from ${row.linkedRmbAgent} (Rand ↔ RMB).`
      );
    }

    onRequestConfirm({
      title: `Delete ${label} entry?`,
      description: `Removes "${row.description}" (${row.dateIso}) from ${
        row.entryType === 'po_china' || row.entryType === 'po_local'
          ? 'WH Balance Sheets POs'
          : row.branchName || 'WH Balance Sheets'
      }.${extraWarning.length > 0 ? ` ${extraWarning.join(' ')}` : ''}`,
      details: [
        { label: 'Type', value: label },
        { label: 'Date', value: row.dateIso },
        ...(row.poReference ? [{ label: 'POS / Ref', value: row.poReference }] : []),
        ...(row.sourceStoreName ? [{ label: 'From Branch', value: row.sourceStoreName }] : []),
        ...(row.targetStoreName ? [{ label: 'Into Branch', value: row.targetStoreName }] : []),
        ...(row.linkedRmbAgent ? [{ label: 'RMB Agent', value: row.linkedRmbAgent }] : []),
        { label: 'Amount', value: formatMoney(row.totalAmount, currencySymbol) },
      ],
      confirmLabel: 'Delete Entry',
      destructive: true,
      onConfirm: async () => {
        if (row.linkedDailySheetId && row.linkedDailySheetAmount && canEditDailySheet) {
          const oldField = row.linkedDailySheetField === 'cashOut' ? 'cashOut' : 'cashIn';
          await syncDailySheetCashColumn({
            column: oldField,
            oldDailySheetId: row.linkedDailySheetId,
            oldColumn: oldField,
            oldAmount: row.linkedDailySheetAmount,
            oldRemarkTag: buildWhRemarkTag(oldField, row.branchName || '', row.description || ''),
            targetStore: null,
            targetDateIso: row.dateIso,
            targetAmount: 0,
            targetRemarkTag: '',
            ownerId,
          });
        }
        if (row.linkedRmbEntryId && canEditRmb) {
          await deleteRmbLedgerEntry(row.linkedRmbEntryId);
        }
        await deleteWarehouseEntry(row.id);
        await onRefresh();
        onNotice(`Deleted ${label} entry.`);
      },
    });
  };

  // Exports
  const exportOverviewExcel = () => {
    const headers = [
      'Branch',
      'Opening Bal',
      'Stock Cost Transferred',
      'Markup (7%)',
      'Total Billed',
      'Expenses',
      'Stock Payments',
      'Other Payments',
      'Other Charges',
      'Current Balance',
    ];
    const rows = branchSummaries.map((b) => [
      b.name,
      Number(b.opening.toFixed(2)),
      Number(b.costTransferred.toFixed(2)),
      Number(b.markupTotal.toFixed(2)),
      Number(b.billedTotal.toFixed(2)),
      Number(b.expensesTotal.toFixed(2)),
      Number(b.stockPayments.toFixed(2)),
      Number(b.otherPayments.toFixed(2)),
      Number(b.otherCharges.toFixed(2)),
      Number(cleanZero(b.balance).toFixed(2)),
    ]);
    exportToExcel(`wh-balance-sheets-summary-${new Date().toISOString().slice(0, 10)}`, [
      { name: 'Branches Summary', headers, rows },
    ]);
  };

  const formatRowDetailNote = (r: WarehouseEntryDoc): string => {
    const parts: string[] = [];
    if (r.expenseCategory) parts.push(`Category: ${r.expenseCategory}`);
    if (r.sourceStoreName) {
      parts.push(
        `From ${r.sourceStoreName}${r.linkedDailySheetField === 'cashOut' ? ' (Cash Out synced)' : ''}`
      );
    }
    if (r.targetStoreName) {
      parts.push(
        `Into ${r.targetStoreName}${r.linkedDailySheetField === 'cashIn' ? ' (Cash In synced)' : ''}`
      );
    }
    if (r.linkedRmbAgent) {
      parts.push(`To ${r.linkedRmbAgent} (Rand↔RMB)`);
    }
    if (r.notes) parts.push(r.notes);
    return parts.join(' · ');
  };

  const exportBranchExcel = () => {
    if (!activeBranchName) return;
    const headers = [
      'Date',
      'Type',
      'POS / Ref',
      'Description',
      'Base Cost',
      'Markup %',
      'Markup Amt',
      'Debit / Billed',
      'Payment / Credit',
      'Method',
      'From / Into / Agent',
      'Balance',
      'Notes',
    ];
    const rows = branchStatementRows.map((r) => [
      r.dateIso,
      ENTRY_TYPE_LABELS[r.entryType],
      r.poReference,
      r.description,
      r.entryType === 'transfer_out' ? Number(r.costAmount.toFixed(2)) : '',
      r.entryType === 'transfer_out' ? r.markupPercent : '',
      r.entryType === 'transfer_out' ? Number(r.markupAmount.toFixed(2)) : '',
      isDebitToBranch(r.entryType) || r.entryType === 'opening'
        ? Number(r.totalAmount.toFixed(2))
        : '',
      isPaymentFromBranch(r.entryType) ? Number(r.totalAmount.toFixed(2)) : '',
      r.paymentMethod,
      [
        r.sourceStoreName ? `From ${r.sourceStoreName}` : '',
        r.targetStoreName ? `Into ${r.targetStoreName}` : '',
        r.linkedRmbAgent ? `To ${r.linkedRmbAgent}` : '',
      ]
        .filter(Boolean)
        .join(' / '),
      Number(cleanZero(r.runningBalance).toFixed(2)),
      r.notes,
    ]);
    exportToExcel(`wh-balance-sheet-${activeBranchName}-${new Date().toISOString().slice(0, 10)}`, [
      { name: `${activeBranchName} Balance`, headers, rows },
    ]);
  };

  const exportBranchPdf = () => {
    if (!activeBranchName) return;
    const totalBilled = branchStatementRows
      .filter((r) => r.entryType === 'transfer_out')
      .reduce((s, r) => s + r.totalAmount, 0);
    const totalExpenses = branchStatementRows
      .filter((r) => r.entryType === 'branch_expense')
      .reduce((s, r) => s + r.totalAmount, 0);
    const totalMarkup = branchStatementRows
      .filter((r) => r.entryType === 'transfer_out')
      .reduce((s, r) => s + r.markupAmount, 0);
    const totalPaid = branchStatementRows
      .filter((r) => isPaymentFromBranch(r.entryType))
      .reduce((s, r) => s + r.totalAmount, 0);

    exportToPdf({
      filenameBase: `wh-balance-sheet-${activeBranchName}-${new Date().toISOString().slice(0, 10)}`,
      title: `WH Balance Sheet — ${activeBranchName}`,
      subtitle: 'Stock transfers (cost + markup), branch expenses, stock/other payments & running balance',
      summary: [
        { label: 'Total Billed', value: formatMoney(totalBilled, currencySymbol) },
        { label: 'Markup Earned', value: formatMoney(totalMarkup, currencySymbol) },
        { label: 'Expenses', value: formatMoney(totalExpenses, currencySymbol) },
        { label: 'Payments Received', value: formatMoney(totalPaid, currencySymbol) },
        { label: 'Balance', value: formatMoney(activeBranchClosing, currencySymbol) },
      ],
      headers: [
        'Date',
        'Type',
        'POS / Ref',
        'Description',
        'Details',
        'Debit / Billed',
        'Payment',
        'Balance',
      ],
      rows: branchStatementRows.map((r) => [
        r.dateIso,
        ENTRY_TYPE_LABELS[r.entryType],
        r.poReference || '—',
        r.description,
        formatRowDetailNote(r) || (r.entryType === 'transfer_out' ? `${r.markupPercent}% markup` : '—'),
        isDebitToBranch(r.entryType) || r.entryType === 'opening'
          ? formatMoney(r.totalAmount, currencySymbol)
          : '—',
        isPaymentFromBranch(r.entryType) ? formatMoney(r.totalAmount, currencySymbol) : '—',
        formatMoney(r.runningBalance, currencySymbol),
      ]),
      cellTextColor: (rowIdx, colIdx) => {
        if (colIdx !== 7) return null;
        const tone = getBranchBalanceTone(branchStatementRows[rowIdx]?.runningBalance ?? 0);
        if (tone === 'owed') return [185, 28, 28];
        if (tone === 'credit') return [4, 120, 87];
        return null;
      },
      footerNote:
        'Red = Branch owes WH Balance Sheets · Green = Branch credit / overpaid.',
    });
  };

  const exportBranchCsv = () => {
    if (!activeBranchName) return;
    const headers = [
      'Date',
      'Type',
      'POS / Ref',
      'Description',
      'Base Cost',
      'Markup %',
      'Debit / Billed',
      'Payment / Credit',
      'Method',
      'From / Into / Agent',
      'Balance',
      'Notes',
    ];
    const data = branchStatementRows.map((r) => [
      r.dateIso,
      ENTRY_TYPE_LABELS[r.entryType],
      r.poReference,
      r.description,
      r.entryType === 'transfer_out' ? r.costAmount.toFixed(2) : '',
      r.entryType === 'transfer_out' ? String(r.markupPercent) : '',
      isDebitToBranch(r.entryType) || r.entryType === 'opening' ? r.totalAmount.toFixed(2) : '',
      isPaymentFromBranch(r.entryType) ? r.totalAmount.toFixed(2) : '',
      r.paymentMethod,
      [
        r.sourceStoreName ? `From ${r.sourceStoreName}` : '',
        r.targetStoreName ? `Into ${r.targetStoreName}` : '',
        r.linkedRmbAgent ? `To ${r.linkedRmbAgent}` : '',
      ]
        .filter(Boolean)
        .join(' / '),
      cleanZero(r.runningBalance).toFixed(2),
      r.notes,
    ]);
    const csv = [headers, ...data]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wh-balance-sheet-${activeBranchName.toLowerCase().replace(/\s+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportPosExcel = () => {
    const headers = ['Date', 'Origin', 'POS PO #', 'Supplier', 'Description', 'Cost Value', 'Notes'];
    const rows = poRows.map((r) => [
      r.dateIso,
      r.entryType === 'po_china' ? 'China' : 'Local',
      r.poReference,
      r.supplierName,
      r.description,
      Number((r.costAmount || r.totalAmount).toFixed(2)),
      r.notes,
    ]);
    exportToExcel(`wh-balance-sheets-pos-${new Date().toISOString().slice(0, 10)}`, [
      { name: 'WH Purchase Orders', headers, rows },
    ]);
  };

  const exportPosPdf = () => {
    exportToPdf({
      filenameBase: `wh-balance-sheets-pos-${new Date().toISOString().slice(0, 10)}`,
      title: 'WH Balance Sheets — China & Local Purchase Orders',
      subtitle: 'All goods received before transfer to wholesale branches',
      summary: [
        { label: 'China POs', value: formatMoney(warehouseTotals.chinaPo, currencySymbol) },
        { label: 'Local POs', value: formatMoney(warehouseTotals.localPo, currencySymbol) },
        { label: 'Total Received', value: formatMoney(warehouseTotals.totalPo, currencySymbol) },
      ],
      headers: ['Date', 'Origin', 'POS PO #', 'Supplier', 'Description', 'Cost Value'],
      rows: poRows.map((r) => [
        r.dateIso,
        r.entryType === 'po_china' ? 'China' : 'Local',
        r.poReference || '—',
        r.supplierName || '—',
        r.description,
        formatMoney(r.costAmount || r.totalAmount, currencySymbol),
      ]),
    });
  };

  const isPoModal = entryType === 'po_china' || entryType === 'po_local';
  const isTransferModal = entryType === 'transfer_out';
  const isExpenseModal = entryType === 'branch_expense';
  const isPaymentModal = entryType === 'branch_payment' || entryType === 'other_payment';
  const isPaymentOrChargeModal = isPaymentModal || entryType === 'other_charge';

  return (
    <div className="space-y-6">
      {/* Header + Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Warehouse className="w-6 h-6 text-teal-700 shrink-0" />
            <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
              WH Balance Sheets
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            China &amp; local POs, wholesale branch stock transfers (default 7% markup), expenses, and payments
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={() => openModal('opening')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Set Opening Bal
            </button>
            <button
              type="button"
              onClick={() => openModal('po_china')}
              className="px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Package className="w-3.5 h-3.5" />
              Receive PO
            </button>
            <button
              type="button"
              onClick={() => openModal('transfer_out')}
              className="px-3 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              Transfer (+7%)
            </button>
            <button
              type="button"
              onClick={() => openModal('branch_expense')}
              className="px-3 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Receipt className="w-3.5 h-3.5" />
              Add Expense
            </button>
            <button
              type="button"
              onClick={() => openModal('branch_payment')}
              className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Record Payment
            </button>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">POs Received (Cost)</p>
          <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {formatMoney(warehouseTotals.totalPo, currencySymbol)}
          </p>
          <p className="text-[11px] text-slate-500 truncate">
            China {formatMoney(warehouseTotals.chinaPo, currencySymbol)} · Local{' '}
            {formatMoney(warehouseTotals.localPo, currencySymbol)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Transferred (Cost)</p>
          <p className="mt-1 font-mono text-lg font-semibold text-blue-800 tabular-nums">
            {formatMoney(warehouseTotals.transferredCost, currencySymbol)}
          </p>
          <p className="text-[11px] text-slate-500">Base value sent out</p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Markup Earned</p>
          <p className="mt-1 font-mono text-lg font-semibold text-teal-800 tabular-nums">
            {formatMoney(warehouseTotals.totalMarkup, currencySymbol)}
          </p>
          <p className="text-[11px] text-slate-500">Default 7% on transfers</p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Billed + Expenses</p>
          <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {formatMoney(
              warehouseTotals.totalBilled + warehouseTotals.expensesTotal,
              currencySymbol
            )}
          </p>
          <p className="text-[11px] text-slate-500 truncate">
            Expenses {formatMoney(warehouseTotals.expensesTotal, currencySymbol)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Payments Collected</p>
          <p className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
            {formatMoney(warehouseTotals.totalCollected, currencySymbol)}
          </p>
          <p className="text-[11px] text-slate-500">
            Stock {formatMoney(warehouseTotals.stockPayments, currencySymbol)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs font-medium text-slate-500">Total Branch Balance</p>
          <p
            className={`mt-1 font-mono text-lg font-bold tabular-nums ${branchBalanceColor(
              warehouseTotals.netBranchBalance
            )}`}
          >
            {formatMoney(Math.abs(warehouseTotals.netBranchBalance), currencySymbol)}
          </p>
          <p
            className={`text-[11px] font-medium ${branchBalanceColor(
              warehouseTotals.netBranchBalance
            )}`}
          >
            {branchBalanceLabel(warehouseTotals.netBranchBalance)}
          </p>
        </div>
      </div>

      {/* Tabs + Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex bg-white border border-slate-200 rounded-md p-1 gap-1 no-print">
          {(
            [
              { id: 'overview', label: `Branches Overview (${branchSummaries.length})` },
              { id: 'branch_sheet', label: 'Branch Balance Sheet' },
              {
                id: 'pos',
                label: `China & Local POs (${warehouseTotals.chinaCount + warehouseTotals.localCount})`,
              },
            ] as { id: WarehouseTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setSearch('');
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer transition-colors ${
                activeTab === t.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <p className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-md">
          <span className="text-red-700 font-semibold">Red</span> = branch owes WH
          {' · '}
          <span className="text-emerald-700 font-semibold">Green</span> = branch credit / overpaid
          {warehouseTotals.totalPo > 0 && (
            <>
              {' · '}
              <span className="text-slate-600">
                Est. stock left:{' '}
                <strong className="font-mono text-slate-900">
                  {formatMoney(warehouseTotals.estStockLeft, currencySymbol)}
                </strong>
              </span>
            </>
          )}
        </p>
      </div>

      {/* ===== TAB 1: BRANCHES OVERVIEW ===== */}
      {activeTab === 'overview' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-sm text-slate-900">
                Wholesale Branch Balance Summary
              </h2>
              <p className="text-xs text-slate-500">
                Click any branch row to open its full running balance sheet
              </p>
            </div>
            <button
              type="button"
              onClick={exportOverviewExcel}
              disabled={branchSummaries.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 no-print"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel (.xlsx)
            </button>
          </div>

          {branchSummaries.length === 0 ? (
            <div className="p-12 text-center">
              <Warehouse className="w-9 h-9 text-slate-300 mx-auto" />
              <p className="mt-3 text-sm font-medium text-slate-800">
                No wholesale branches found yet
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                Add your wholesale branches under Stores &amp; Shops, or click Transfer (+7%) above and enter a branch name to start immediately.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-600 font-semibold whitespace-nowrap">
                    <th className="py-2.5 px-4">Wholesale Branch</th>
                    <th className="py-2.5 px-3 text-right">Stock Cost</th>
                    <th className="py-2.5 px-3 text-right">Markup (7%)</th>
                    <th className="py-2.5 px-3 text-right">Total Billed</th>
                    <th className="py-2.5 px-3 text-right">Expenses</th>
                    <th className="py-2.5 px-3 text-right">Stock Payments</th>
                    <th className="py-2.5 px-3 text-right">Other Payments</th>
                    <th className="py-2.5 px-3 text-right">Other Charges</th>
                    <th className="py-2.5 px-4 text-right">Balance</th>
                    <th className="py-2.5 px-4 text-right no-print">Sheet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {branchSummaries.map((b) => (
                    <tr
                      key={b.name}
                      onClick={() => {
                        setSelectedBranch(b.name);
                        setActiveTab('branch_sheet');
                      }}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                        {b.name}
                        <span className="ml-2 text-[10px] font-normal text-slate-400">
                          {b.txCount} entr{b.txCount === 1 ? 'y' : 'ies'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(b.costTransferred, currencySymbol)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-teal-800 whitespace-nowrap">
                        {formatMoney(b.markupTotal, currencySymbol)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        {formatMoney(b.billedTotal, currencySymbol)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-800 whitespace-nowrap">
                        {b.expensesTotal ? formatMoney(b.expensesTotal, currencySymbol) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatMoney(b.stockPayments, currencySymbol)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                        {formatMoney(b.otherPayments, currencySymbol)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {b.otherCharges ? formatMoney(b.otherCharges, currencySymbol) : '—'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${branchBalanceColor(
                          b.balance
                        )}`}
                      >
                        {cleanZero(b.balance) === 0
                          ? 'Settled'
                          : formatMoney(Math.abs(b.balance), currencySymbol)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                        <span className="text-teal-700 font-medium hover:underline">
                          Open →
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                    <td className="py-2.5 px-4 text-xs text-slate-600">
                      Total ({branchSummaries.length} branch{branchSummaries.length === 1 ? '' : 'es'})
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatMoney(warehouseTotals.transferredCost, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-800 whitespace-nowrap">
                      {formatMoney(warehouseTotals.totalMarkup, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatMoney(warehouseTotals.totalBilled, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-800 whitespace-nowrap">
                      {formatMoney(warehouseTotals.expensesTotal, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatMoney(warehouseTotals.stockPayments, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                      {formatMoney(warehouseTotals.otherPayments, currencySymbol)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatMoney(warehouseTotals.otherCharges, currencySymbol)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${branchBalanceColor(
                        warehouseTotals.netBranchBalance
                      )}`}
                    >
                      {cleanZero(warehouseTotals.netBranchBalance) === 0
                        ? 'Settled'
                        : formatMoney(Math.abs(warehouseTotals.netBranchBalance), currencySymbol)}
                    </td>
                    <td className="no-print" />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ===== TAB 2: BRANCH BALANCE SHEET ===== */}
      {activeTab === 'branch_sheet' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {branchList.map((b) => (
                <button
                  key={b.name}
                  type="button"
                  onClick={() => setSelectedBranch(b.name)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md border cursor-pointer ${
                    activeBranchName === b.name
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {b.name}
                </button>
              ))}
            </div>

            {activeBranchName && (
              <div className="text-right">
                <p className="text-[11px] text-slate-500">Current Balance ({activeBranchName})</p>
                <p
                  className={`font-mono text-lg font-bold tabular-nums ${branchBalanceColor(
                    activeBranchClosing
                  )}`}
                >
                  {cleanZero(activeBranchClosing) === 0
                    ? 'Settled'
                    : formatMoney(Math.abs(activeBranchClosing), currencySymbol)}
                  <span className="ml-2 text-xs font-sans font-medium">
                    {branchBalanceLabel(activeBranchClosing)}
                  </span>
                </p>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-2.5 no-print">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search POS #, description, branch, agent…"
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
            {canEdit && activeBranchName && (
              <button
                type="button"
                onClick={() => openModal('branch_expense', activeBranchName)}
                className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 flex items-center gap-1.5 cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                Add Expense
              </button>
            )}
            <button
              type="button"
              onClick={exportBranchExcel}
              disabled={branchStatementRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={exportBranchPdf}
              disabled={branchStatementRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={exportBranchCsv}
              disabled={branchStatementRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {visibleBranchRows.length === 0 ? (
              <div className="p-12 text-center">
                <p className="text-sm font-medium text-slate-700">
                  {activeBranchName
                    ? `No transfers, expenses, or payments recorded yet for ${activeBranchName}`
                    : 'Select or add a wholesale branch to view its balance sheet'}
                </p>
                {canEdit && activeBranchName && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => openModal('transfer_out', activeBranchName)}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                    >
                      + Transfer Stock (+7%)
                    </button>
                    <button
                      type="button"
                      onClick={() => openModal('branch_expense', activeBranchName)}
                      className="px-3.5 py-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer"
                    >
                      + Add Expense
                    </button>
                    <button
                      type="button"
                      onClick={() => openModal('branch_payment', activeBranchName)}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                    >
                      + Record Payment
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-white text-left whitespace-nowrap">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">POS / Ref</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-3 text-right">Base Cost</th>
                      <th className="py-2.5 px-3 text-right">Markup</th>
                      <th className="py-2.5 px-3 text-right bg-amber-400 text-slate-900 font-bold">
                        Billed / Debit
                      </th>
                      <th className="py-2.5 px-3 text-right bg-emerald-800 text-white">
                        Payment / Credit
                      </th>
                      <th className="py-2.5 px-4 text-right">Balance</th>
                      {canEdit && <th className="py-2.5 px-3 text-right no-print">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleBranchRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {row.dateIso}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                          <span
                            className={
                              row.entryType === 'branch_expense' ? 'text-amber-800 font-semibold' : ''
                            }
                          >
                            {ENTRY_TYPE_LABELS[row.entryType]}
                          </span>
                          {row.expenseCategory && (
                            <span className="block text-[10px] text-slate-500">
                              {row.expenseCategory}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {row.poReference || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-900">
                          <div>{row.description}</div>
                          {(row.paymentMethod ||
                            row.sourceStoreName ||
                            row.targetStoreName ||
                            row.linkedRmbAgent ||
                            row.notes) && (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-0.5">
                              {row.paymentMethod && <span>{row.paymentMethod}</span>}
                              {row.sourceStoreName && (
                                <span className="text-amber-800 font-medium">
                                  From {row.sourceStoreName}
                                  {row.linkedDailySheetField === 'cashOut' ? ' · Cash Out synced' : ''}
                                </span>
                              )}
                              {row.targetStoreName && (
                                <span className="text-emerald-800 font-medium">
                                  Into {row.targetStoreName}
                                  {row.linkedDailySheetField === 'cashIn' ? ' · Cash In synced' : ''}
                                </span>
                              )}
                              {row.linkedRmbAgent && (
                                <span className="text-teal-800 font-medium">
                                  To {row.linkedRmbAgent} (Rand↔RMB)
                                </span>
                              )}
                              {row.notes && <span>{row.notes}</span>}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {row.entryType === 'transfer_out'
                            ? formatMoney(row.costAmount, currencySymbol)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-800 whitespace-nowrap">
                          {row.entryType === 'transfer_out'
                            ? `${row.markupPercent}% (${formatMoney(row.markupAmount, currencySymbol)})`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {isDebitToBranch(row.entryType) || row.entryType === 'opening'
                            ? formatMoney(row.totalAmount, currencySymbol)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                          {isPaymentFromBranch(row.entryType)
                            ? formatMoney(row.totalAmount, currencySymbol)
                            : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            getBranchBalanceTone(row.runningBalance) === 'owed'
                              ? 'bg-red-50 text-red-800'
                              : getBranchBalanceTone(row.runningBalance) === 'credit'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'text-slate-600'
                          }`}
                        >
                          {cleanZero(row.runningBalance) === 0
                            ? 'Settled'
                            : formatMoney(Math.abs(row.runningBalance), currencySymbol)}
                        </td>
                        {canEdit && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap no-print">
                            <button
                              type="button"
                              onClick={() => openEditModal(row)}
                              className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                              title="Edit entry"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {isActualOwner && (
                              <button
                                type="button"
                                onClick={() => handleDelete(row)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer ml-1"
                                title="Delete entry"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===== TAB 3: CHINA & LOCAL POs ===== */}
      {activeTab === 'pos' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-2.5 no-print">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search POS PO #, supplier, description, notes…"
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <DropdownSelect
              value={poOriginFilter}
              ariaLabel="Filter PO origin"
              onChange={(val) => setPoOriginFilter(val as 'all' | 'po_china' | 'po_local')}
              options={[
                { value: 'all', label: 'All Origins' },
                { value: 'po_china', label: 'China POs' },
                { value: 'po_local', label: 'Local POs' },
              ]}
              className="px-3 py-1.5 text-xs text-slate-800 min-w-[130px]"
            />
            <button
              type="button"
              onClick={exportPosExcel}
              disabled={poRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={exportPosPdf}
              disabled={poRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              PDF
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {poRows.length === 0 ? (
              <div className="p-12 text-center">
                <Package className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="mt-3 text-sm font-medium text-slate-700">
                  No purchase orders received yet
                </p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openModal('po_china')}
                    className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Receive First PO
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-600 font-semibold whitespace-nowrap">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-3">Origin</th>
                      <th className="py-2.5 px-3">POS PO #</th>
                      <th className="py-2.5 px-3">Supplier</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-4 text-right">Cost Value</th>
                      <th className="py-2.5 px-3">Notes</th>
                      {canEdit && <th className="py-2.5 px-3 text-right no-print">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {poRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {row.dateIso}
                        </td>
                        <td className="py-2.5 px-3 font-medium whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 text-[11px] rounded border ${
                              row.entryType === 'po_china'
                                ? 'bg-blue-50 text-blue-800 border-blue-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {row.entryType === 'po_china' ? 'China' : 'Local'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                          {row.poReference || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                          {row.supplierName || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800">{row.description}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {formatMoney(row.costAmount || row.totalAmount, currencySymbol)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 max-w-[200px] truncate">
                          {row.notes || '—'}
                        </td>
                        {canEdit && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap no-print">
                            <button
                              type="button"
                              onClick={() => openEditModal(row)}
                              className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                              title="Edit PO"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {isActualOwner && (
                              <button
                                type="button"
                                onClick={() => handleDelete(row)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer ml-1"
                                title="Delete PO"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-900">
                      <td colSpan={5} className="py-2.5 px-4 text-xs text-slate-600">
                        Total ({poRows.length} PO{poRows.length === 1 ? '' : 's'})
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatMoney(visiblePoTotal, currencySymbol)}
                      </td>
                      <td colSpan={canEdit ? 2 : 1} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===== CREATE / EDIT MODAL ===== */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display font-semibold text-base text-slate-900">
                {editingId ? 'Edit WH Balance Sheet Entry' : 'New WH Balance Sheet Entry'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {/* Entry Type Switcher */}
              {isPoModal ? (
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-md">
                  {(
                    [
                      { value: 'po_china', label: 'China PO (Goods In)' },
                      { value: 'po_local', label: 'Local PO (Goods In)' },
                    ] as { value: WarehouseEntryType; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setEntryType(opt.value)}
                      className={`py-1.5 text-xs font-semibold rounded cursor-pointer ${
                        entryType === opt.value
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : isPaymentOrChargeModal ? (
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-md">
                  {(
                    [
                      { value: 'branch_payment', label: 'Stock Payment' },
                      { value: 'other_payment', label: 'Other Payment' },
                      { value: 'other_charge', label: 'Other Charge' },
                    ] as { value: PaymentKind; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setEntryType(opt.value)}
                      className={`py-1.5 text-xs font-semibold rounded cursor-pointer ${
                        entryType === opt.value
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={dateIso}
                    onChange={(e) => setDateIso(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {isPoModal ? 'POS PO Number' : isTransferModal ? 'POS Transfer / Ref #' : 'Reference #'}
                  </label>
                  <input
                    type="text"
                    value={poReference}
                    onChange={(e) => setPoReference(e.target.value)}
                    placeholder={isPoModal ? 'e.g. PO-1042' : isTransferModal ? 'e.g. TRF-088' : 'e.g. Ref / Receipt #'}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {!isPoModal && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Wholesale Branch
                  </label>
                  {wholesaleStores.length > 0 ? (
                    <DropdownSelect
                      value={branchId}
                      ariaLabel="Wholesale Branch"
                      onChange={(val) => {
                        setBranchId(val);
                        const st = wholesaleStores.find((s) => s.id === val);
                        if (st) setBranchNameInput(st.name);
                      }}
                      options={wholesaleStores.map((s) => ({
                        value: s.id,
                        label: s.name,
                      }))}
                      required
                      className="w-full px-3 py-2 text-sm"
                    />
                  ) : (
                    <input
                      type="text"
                      required
                      value={branchNameInput}
                      onChange={(e) => setBranchNameInput(e.target.value)}
                      placeholder="Enter wholesale branch name"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  )}
                </div>
              )}

              {isPoModal && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Supplier (optional)
                  </label>
                  {activeSuppliers.length > 0 ? (
                    <div className="space-y-1.5">
                      <DropdownSelect
                        value={
                          activeSuppliers.some((s) => s.name === supplierName)
                            ? supplierName
                            : ''
                        }
                        ariaLabel="Select supplier"
                        onChange={(val) => {
                          if (val) setSupplierName(val);
                        }}
                        options={[
                          { value: '', label: 'Select from Suppliers directory…' },
                          ...activeSuppliers.map((s) => ({
                            value: s.name,
                            label: `${s.name} (${s.currency})`,
                          })),
                        ]}
                        className="w-full px-3 py-2 text-sm"
                      />
                      <input
                        type="text"
                        value={supplierName}
                        onChange={(e) => setSupplierName(e.target.value)}
                        placeholder="Or type supplier name"
                        className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md"
                      />
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={supplierName}
                      onChange={(e) => setSupplierName(e.target.value)}
                      placeholder="e.g. Guangzhou Supplier / Local Wholesaler"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  )}
                </div>
              )}

              {isPoModal && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Total PO Cost Value ({currencySymbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={costAmount}
                    onChange={(e) => setCostAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              )}

              {isTransferModal && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Base Stock Cost ({currencySymbol})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={costAmount}
                        onChange={(e) => setCostAmount(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Markup (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="100"
                        required
                        value={markupPercent}
                        onChange={(e) => setMarkupPercent(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                  <div className="p-3 bg-teal-50 border border-teal-200 rounded-md flex items-center justify-between text-xs">
                    <div className="text-teal-900">
                      Markup ({liveMarkupPct}%):{' '}
                      <strong className="font-mono">
                        {formatMoney(liveMarkupAmt, currencySymbol)}
                      </strong>
                    </div>
                    <div className="text-teal-900">
                      Total Billed:{' '}
                      <strong className="font-mono text-sm">
                        {formatMoney(liveTotalBilled, currencySymbol)}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {/* Branch Expense fields */}
              {isExpenseModal && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Expense Category
                      </label>
                      <DropdownSelect
                        value={expenseCategory}
                        ariaLabel="Expense category"
                        onChange={setExpenseCategory}
                        options={EXPENSE_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
                        className="w-full px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Expense Amount ({currencySymbol})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={amountInput}
                        onChange={(e) => setAmountInput(e.target.value)}
                        placeholder="0.00"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-md space-y-2.5">
                    <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={takenFromBranch}
                        onChange={(e) => {
                          setTakenFromBranch(e.target.checked);
                          if (!e.target.checked) setSyncExpenseCashOut(false);
                        }}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <span>
                        <strong className="font-semibold">
                          Expense taken from another branch
                        </strong>
                        <span className="block text-[11px] text-slate-600">
                          Track rentals, salaries, or costs paid out by another branch
                        </span>
                      </span>
                    </label>

                    {takenFromBranch && (
                      <div className="space-y-2 pl-6">
                        {activeAllStores.length > 0 ? (
                          <DropdownSelect
                            value={sourceStoreId}
                            ariaLabel="Source branch for expense"
                            onChange={setSourceStoreId}
                            options={activeAllStores.map((s) => ({
                              value: s.id,
                              label: `${s.name} (${s.division === 'wholesale' ? 'Wholesale' : 'Retail'}) — COH ${formatMoney(
                                storeCohById.get(s.id) ?? 0,
                                currencySymbol
                              )}`,
                            }))}
                            required
                            className="w-full px-3 py-1.5 text-xs bg-white"
                          />
                        ) : (
                          <p className="text-[11px] text-amber-800">
                            No active branches found in Stores &amp; Shops.
                          </p>
                        )}

                        {canEditDailySheet && activeAllStores.length > 0 && (
                          <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={syncExpenseCashOut}
                              onChange={(e) => setSyncExpenseCashOut(e.target.checked)}
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <span>
                              Also deduct from that branch&apos;s Daily Store Sheet (<strong>Cash Out</strong>)
                            </span>
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {(isPaymentOrChargeModal || entryType === 'opening') && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {entryType === 'opening'
                        ? `Opening Balance (${currencySymbol})`
                        : `Amount (${currencySymbol})`}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                    {entryType === 'opening' && (
                      <p className="text-[11px] text-slate-500 mt-1">
                        Positive = branch owes WH · Negative = credit
                      </p>
                    )}
                  </div>
                  {isPaymentOrChargeModal && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Payment Method
                      </label>
                      <DropdownSelect
                        value={paymentMethod}
                        ariaLabel="Payment method"
                        onChange={(val) => setPaymentMethod(val)}
                        options={[
                          { value: 'EFT', label: 'EFT' },
                          { value: 'Cash', label: 'Cash' },
                          { value: 'Bank Transfer', label: 'Bank Transfer' },
                          { value: 'Card', label: 'Card' },
                          { value: 'Other', label: 'Other' },
                        ]}
                        className="w-full px-3 py-2 text-sm"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Payment options: Paid into branch (Cash In sync) & Paid to Rand <-> RMB supplier */}
              {isPaymentModal && (
                <div className="space-y-2.5">
                  <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-md space-y-2">
                    <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={paidIntoBranch}
                        onChange={(e) => setPaidIntoBranch(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <span>
                        <strong className="font-semibold">Payment was made into a branch</strong>
                        <span className="block text-[11px] text-slate-600">
                          {paymentMethod === 'Cash' && canEditDailySheet
                            ? 'Since method is Cash, this amount will be added to that branch’s Daily Store Sheet “Cash in” cell.'
                            : 'Select the branch that received this payment. Cash payments automatically sync to “Cash in”.'}
                        </span>
                      </span>
                    </label>

                    {paidIntoBranch && (
                      <div className="space-y-1.5 pl-6">
                        {activeAllStores.length > 0 ? (
                          <DropdownSelect
                            value={targetStoreId}
                            ariaLabel="Branch receiving payment"
                            onChange={setTargetStoreId}
                            options={activeAllStores.map((s) => ({
                              value: s.id,
                              label: `${s.name} (${s.division === 'wholesale' ? 'Wholesale' : 'Retail'})`,
                            }))}
                            required
                            className="w-full px-3 py-1.5 text-xs bg-white"
                          />
                        ) : (
                          <p className="text-[11px] text-amber-800">
                            No active branches found in Stores &amp; Shops.
                          </p>
                        )}
                        {paymentMethod === 'Cash' && canEditDailySheet && livePaymentNum > 0 && (
                          <p className="text-[11px] text-emerald-800 font-medium">
                            Will record +{formatMoney(livePaymentNum, currencySymbol)} in{' '}
                            {activeAllStores.find((s) => s.id === targetStoreId)?.name || 'branch'}{' '}
                            Daily Store Sheet &ldquo;Cash in&rdquo; ({dateIso}).
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {canEditRmb && (
                    <div className="p-3 bg-teal-50/70 border border-teal-200 rounded-md space-y-2">
                      <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={linkToRmbAgent}
                          onChange={(e) => setLinkToRmbAgent(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <span>
                          <strong className="font-semibold flex items-center gap-1">
                            <Repeat2 className="w-3.5 h-3.5 text-teal-700" />
                            Payment done to Rand ↔ RMB supplier / agent
                          </strong>
                          <span className="block text-[11px] text-slate-600">
                            Automatically records this payment against that supplier&apos;s balance sheet
                          </span>
                        </span>
                      </label>

                      {linkToRmbAgent && (
                        <div className="space-y-2 pl-6">
                          <DropdownSelect
                            value={selectedRmbAgent}
                            ariaLabel="Select Rand ↔ RMB supplier or agent"
                            onChange={setSelectedRmbAgent}
                            options={rmbAgentOptions.map((ag) => ({
                              value: ag.name,
                              label: `${ag.name} (${ag.format === 'rand_balance' ? 'Rand Sheet' : 'RMB Sheet'})`,
                            }))}
                            required
                            className="w-full px-3 py-1.5 text-xs bg-white"
                          />
                          {selectedAgentFormat === 'rmb_balance' && (
                            <div className="grid grid-cols-2 gap-2 items-end">
                              <div>
                                <label className="block text-[11px] text-slate-600 mb-0.5">
                                  Exchange Rate (optional)
                                </label>
                                <input
                                  type="number"
                                  step="0.0001"
                                  min="0"
                                  value={rmbExchangeRate}
                                  onChange={(e) => setRmbExchangeRate(e.target.value)}
                                  placeholder="e.g. 0.39"
                                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                                />
                              </div>
                              <p className="text-[11px] text-teal-900 pb-1.5">
                                {liveRmbConverted > 0
                                  ? `RMB In: ¥${liveRmbConverted.toLocaleString('en-US', {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    })}`
                                  : 'Leave rate blank to record Rand only'}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={
                    isPoModal
                      ? 'e.g. Container #14 accessories'
                      : isTransferModal
                      ? 'e.g. Weekly stock transfer from POS'
                      : isExpenseModal
                      ? 'e.g. Monthly shop rental / staff salary'
                      : entryType === 'branch_payment'
                      ? 'e.g. Payment against stock transferred'
                      : 'Details'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes (optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional reference or remarks"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              {error && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                  {error}
                </p>
              )}

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
