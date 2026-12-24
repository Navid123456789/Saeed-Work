import { useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Download,
  Edit3,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  Ship,
  Trash2,
  X,
} from 'lucide-react';
import {
  DailySheetRowDoc,
  DailySheetSummaryDoc,
  PendingConfirmation,
  PiRecEntryDoc,
  PiRecEntryType,
  PiRecShipmentStatus,
  RmbAgentDoc,
  RmbLedgerEntryDoc,
  StoreDoc,
  SupplierCurrency,
  SupplierDoc,
} from '../types/ledger';
import {
  deletePiRecEntry,
  deleteRmbLedgerEntry,
  resolveRmbSheetFormat,
  savePiRecEntry,
  saveRmbLedgerEntry,
  syncDailySheetCashColumn,
} from '../lib/firestoreStore';
import {
  EnerpizeSyncResult,
  syncSuppliersFromEnerpize,
} from '../lib/enerpizeSync';
import { exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface PiRecViewProps {
  isActualOwner: boolean;
  canEdit?: boolean;
  canEditDailySheet?: boolean;
  canEditRmb?: boolean;
  suppliers: SupplierDoc[];
  stores: StoreDoc[];
  entries: PiRecEntryDoc[];
  dailyRows?: DailySheetRowDoc[];
  dailySummaries?: DailySheetSummaryDoc[];
  rmbAgents?: RmbAgentDoc[];
  rmbEntries?: RmbLedgerEntryDoc[];
  ownerId: string;
  defaultYear: number;
  initialSupplierName?: string;
  onClearInitialSupplier?: () => void;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

type PiRecTab = 'overview' | 'sheet';

const ENTRY_TYPE_LABELS: Record<PiRecEntryType, string> = {
  opening: 'Opening Bal',
  pi_invoice: 'Full PI (Shipped)',
  payment: 'Payment',
  adjustment: 'Adjustment',
};

const SHIPMENT_STATUS_LABELS: Record<PiRecShipmentStatus, string> = {
  shipped: 'Shipped',
  partial: 'Partial',
  received: 'Received',
};

function cleanZero(val: number): number {
  return Math.abs(val) < 0.005 ? 0 : val;
}

function currencySymbolFor(curr: SupplierCurrency): string {
  if (curr === 'RMB') return '¥';
  if (curr === 'USD') return '$';
  if (curr === 'ZAR') return 'R';
  return '';
}

function formatSupplierMoney(amount: number, curr: SupplierCurrency): string {
  const sym = currencySymbolFor(curr);
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${amount < -0.004 ? '-' : ''}${sym}${sym ? '' : `${curr} `}${formatted}`;
}

function getBalanceTone(val: number): 'owe' | 'credit' | 'settled' {
  const safe = cleanZero(val);
  if (safe > 0) return 'owe'; // Red = we owe supplier
  if (safe < 0) return 'credit'; // Green = supplier owes us (our money)
  return 'settled';
}

function balanceColorClass(val: number): string {
  const tone = getBalanceTone(val);
  if (tone === 'owe') return 'text-red-700';
  if (tone === 'credit') return 'text-emerald-700';
  return 'text-slate-600';
}

function balanceLabelText(val: number): string {
  const tone = getBalanceTone(val);
  if (tone === 'owe') return 'We owe supplier';
  if (tone === 'credit') return 'Owes us (our money)';
  return 'Settled';
}

function buildPiRecRemarkTag(supplierName: string, label: string): string {
  const cleanSup = supplierName.trim().slice(0, 32);
  const cleanLabel = label.trim().slice(0, 48);
  return `[PI Rec - ${cleanSup}${cleanLabel ? `: ${cleanLabel}` : ''}]`;
}

export function PiRecView({
  isActualOwner,
  canEdit = true,
  canEditDailySheet = false,
  canEditRmb = false,
  suppliers,
  stores,
  entries,
  dailyRows = [],
  dailySummaries = [],
  rmbAgents = [],
  rmbEntries = [],
  ownerId,
  defaultYear,
  initialSupplierName,
  onClearInitialSupplier,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: PiRecViewProps) {
  const [activeTab, setActiveTab] = useState<PiRecTab>('overview');
  const [selectedSupplier, setSelectedSupplier] = useState<string>('');
  const [currencyFilter, setCurrencyFilter] = useState<SupplierCurrency | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<PiRecShipmentStatus | 'all'>('all');
  const [search, setSearch] = useState('');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [entryType, setEntryType] = useState<PiRecEntryType>('pi_invoice');
  const [dateIso, setDateIso] = useState(() => new Date().toISOString().slice(0, 10));
  const [supplierId, setSupplierId] = useState('');
  const [supplierNameInput, setSupplierNameInput] = useState('');
  const [currency, setCurrency] = useState<SupplierCurrency>('RMB');
  const [piReference, setPiReference] = useState('');
  const [containerRef, setContainerRef] = useState('');
  const [shipmentStatus, setShipmentStatus] = useState<PiRecShipmentStatus>('shipped');
  const [description, setDescription] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [receivedInput, setReceivedInput] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('EFT');
  const [notes, setNotes] = useState('');

  // Optional COH deduction when paying supplier
  const [takeFromCoh, setTakeFromCoh] = useState(false);
  const [sourceStoreId, setSourceStoreId] = useState('');

  // Optional Rand <-> RMB link when paying supplier
  const [linkToRmbAgent, setLinkToRmbAgent] = useState(false);
  const [selectedRmbAgent, setSelectedRmbAgent] = useState('');
  const [rmbExchangeRate, setRmbExchangeRate] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncingEnerpize, setSyncingEnerpize] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<EnerpizeSyncResult | null>(null);

  const handleSyncEnerpize = async () => {
    if (syncingEnerpize) return;
    setSyncingEnerpize(true);
    setSyncFeedback(null);
    const result = await syncSuppliersFromEnerpize({
      suppliers,
      ownerId,
      onRefresh,
    });
    setSyncFeedback(result);
    if (result.kind === 'ok') onNotice(result.message);
    setSyncingEnerpize(false);
  };

  useEffect(() => {
    if (initialSupplierName) {
      setSelectedSupplier(initialSupplierName);
      setActiveTab('sheet');
      setSearch('');
      onClearInitialSupplier?.();
    }
  }, [initialSupplierName, onClearInitialSupplier]);

  const editingRow = useMemo(
    () => (editingId ? entries.find((e) => e.id === editingId) || null : null),
    [editingId, entries]
  );

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name)),
    [suppliers]
  );

  const activeAllStores = useMemo(
    () => stores.filter((s) => s.active !== false).sort((a, b) => a.name.localeCompare(b.name)),
    [stores]
  );

  const rmbAgentOptions = useMemo(() => {
    const map = new Map<string, { name: string; format: 'rmb_balance' | 'rand_balance' }>();
    map.set('JOE', { name: 'JOE', format: 'rmb_balance' });
    map.set('TARIQ', { name: 'TARIQ', format: 'rand_balance' });
    for (const ag of rmbAgents) {
      if (ag.active === false) continue;
      const clean = ag.name.trim().toUpperCase();
      if (!clean) continue;
      map.set(clean, { name: clean, format: resolveRmbSheetFormat(clean, ag.sheetFormat) });
    }
    for (const e of rmbEntries) {
      const clean = (e.agentName || '').trim().toUpperCase();
      if (!clean || map.has(clean)) continue;
      map.set(clean, { name: clean, format: resolveRmbSheetFormat(clean) });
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

  // Unified list of suppliers (directory + any names present in piRecLedger)
  const supplierList = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        currency: SupplierCurrency;
        country: string;
        enerpizeId?: string;
        enerpizeSyncedAt?: string;
      }
    >();
    for (const s of activeSuppliers) {
      map.set(s.name.trim().toLowerCase(), {
        id: s.id,
        name: s.name,
        currency: s.currency,
        country: s.country,
        enerpizeId: s.enerpizeId,
        enerpizeSyncedAt: s.enerpizeSyncedAt,
      });
    }
    for (const e of entries) {
      const key = (e.supplierName || '').trim().toLowerCase();
      if (!key || map.has(key)) continue;
      map.set(key, {
        id: e.supplierId || '',
        name: e.supplierName,
        currency: e.currency,
        country: '',
      });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [activeSuppliers, entries]);

  const activeSupplierObj = useMemo(() => {
    if (selectedSupplier) {
      const found = supplierList.find(
        (s) => s.name.toLowerCase() === selectedSupplier.toLowerCase()
      );
      if (found) return found;
    }
    return supplierList[0] || null;
  }, [selectedSupplier, supplierList]);

  const activeSupplierName = activeSupplierObj?.name || '';
  const activeSupplierCurrency: SupplierCurrency = activeSupplierObj?.currency || 'RMB';

  // Per-supplier summaries for Overview tab
  const supplierSummaries = useMemo(() => {
    return supplierList
      .filter((s) => (currencyFilter === 'all' ? true : s.currency === currencyFilter))
      .map((s) => {
        const key = s.name.trim().toLowerCase();
        let opening = 0;
        let shippedTotal = 0;
        let receivedTotal = 0;
        let paymentsTotal = 0;
        let adjustmentsTotal = 0;
        let openPiCount = 0;
        let txCount = 0;

        for (const e of entries) {
          if ((e.supplierName || '').trim().toLowerCase() !== key && (!s.id || e.supplierId !== s.id)) {
            continue;
          }
          txCount++;
          if (e.entryType === 'opening') opening += e.amount;
          else if (e.entryType === 'pi_invoice') {
            shippedTotal += e.amount;
            const rec = e.shipmentStatus === 'received' ? e.amount : e.receivedAmount || 0;
            receivedTotal += Math.min(e.amount, Math.max(0, rec));
            if (e.shipmentStatus !== 'received') openPiCount++;
          } else if (e.entryType === 'payment') {
            paymentsTotal += e.amount;
          } else if (e.entryType === 'adjustment') {
            adjustmentsTotal += e.amount;
          }
        }

        const pendingSplit = Math.max(0, shippedTotal - receivedTotal);
        const piRecBalance = opening + shippedTotal + adjustmentsTotal - paymentsTotal;

        return {
          ...s,
          opening,
          shippedTotal,
          receivedTotal,
          pendingSplit,
          paymentsTotal,
          adjustmentsTotal,
          piRecBalance,
          openPiCount,
          txCount,
        };
      })
      .filter((s) => {
        const q = search.trim().toLowerCase();
        if (!q) return true;
        return [s.name, s.country, s.currency].join(' ').toLowerCase().includes(q);
      });
  }, [supplierList, entries, currencyFilter, search]);

  // Statement rows with running balance for the selected supplier
  const statementRows = useMemo(() => {
    if (!activeSupplierObj) return [];
    const targetName = activeSupplierObj.name.trim().toLowerCase();
    const filtered = entries
      .filter(
        (e) =>
          (e.supplierName || '').trim().toLowerCase() === targetName ||
          (activeSupplierObj.id && e.supplierId === activeSupplierObj.id)
      )
      .sort(
        (a, b) =>
          a.dateIso.localeCompare(b.dateIso) ||
          (a.entryType === 'opening' ? -1 : b.entryType === 'opening' ? 1 : 0) ||
          a.id.localeCompare(b.id)
      );

    let running = 0;
    return filtered.map((e) => {
      if (e.entryType === 'opening' || e.entryType === 'pi_invoice' || e.entryType === 'adjustment') {
        running += e.amount;
      } else if (e.entryType === 'payment') {
        running -= e.amount;
      }
      const received =
        e.entryType === 'pi_invoice'
          ? e.shipmentStatus === 'received'
            ? e.amount
            : Math.min(e.amount, Math.max(0, e.receivedAmount || 0))
          : 0;
      const pendingSplit = e.entryType === 'pi_invoice' ? Math.max(0, e.amount - received) : 0;
      return { ...e, runningBalance: running, effectiveReceived: received, pendingSplit };
    });
  }, [entries, activeSupplierObj]);

  const visibleStatementRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return statementRows
      .filter((r) =>
        statusFilter === 'all' ? true : r.entryType === 'pi_invoice' && r.shipmentStatus === statusFilter
      )
      .filter((r) => {
        if (!q) return true;
        return [
          r.dateIso,
          ENTRY_TYPE_LABELS[r.entryType],
          r.piReference,
          r.containerRef,
          r.description,
          r.paymentMethod,
          r.sourceStoreName || '',
          r.linkedRmbAgent || '',
          r.notes,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      });
  }, [statementRows, statusFilter, search]);

  const activeSupplierTotals = useMemo(() => {
    let shipped = 0;
    let received = 0;
    let paid = 0;
    for (const r of statementRows) {
      if (r.entryType === 'pi_invoice') {
        shipped += r.amount;
        received += r.effectiveReceived;
      } else if (r.entryType === 'payment') {
        paid += r.amount;
      }
    }
    const closing =
      statementRows.length > 0 ? statementRows[statementRows.length - 1].runningBalance : 0;
    return {
      shipped,
      received,
      pendingSplit: Math.max(0, shipped - received),
      paid,
      closing,
    };
  }, [statementRows]);

  // Live overview counters
  const openPisCount = useMemo(
    () => entries.filter((e) => e.entryType === 'pi_invoice' && e.shipmentStatus !== 'received').length,
    [entries]
  );

  // Live previews inside modal
  const liveAmt = Number(amountInput) || 0;
  const liveRec = Number(receivedInput) || 0;
  const livePending =
    shipmentStatus === 'received' ? 0 : Math.max(0, liveAmt - Math.max(0, liveRec));
  const liveRmbRate = Number(rmbExchangeRate) || 0;
  const liveRmbConverted =
    liveAmt > 0 && liveRmbRate > 0 ? Number((liveAmt * liveRmbRate).toFixed(2)) : 0;

  const openModal = (type: PiRecEntryType, prefillSupplier?: string) => {
    setEditingId(null);
    setEntryType(type);
    setDateIso(new Date().toISOString().slice(0, 10));

    const targetName = prefillSupplier || activeSupplierName || activeSuppliers[0]?.name || '';
    const matched = activeSuppliers.find((s) => s.name.toLowerCase() === targetName.toLowerCase());
    setSupplierId(matched?.id || '');
    setSupplierNameInput(matched ? matched.name : targetName);
    setCurrency(matched?.currency || activeSupplierCurrency || 'RMB');

    setPiReference('');
    setContainerRef('');
    setShipmentStatus('shipped');
    setDescription(type === 'opening' ? `Opening Balance (${defaultYear || 2027})` : '');
    setAmountInput('');
    setReceivedInput('');
    setPaymentMethod(type === 'payment' ? 'EFT' : '');
    setNotes('');

    setTakeFromCoh(false);
    setSourceStoreId(activeAllStores[0]?.id || '');

    setLinkToRmbAgent(false);
    setSelectedRmbAgent(rmbAgentOptions[0]?.name || 'TARIQ');
    setRmbExchangeRate('');

    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (row: PiRecEntryDoc) => {
    setEditingId(row.id);
    setEntryType(row.entryType);
    setDateIso(row.dateIso);
    const matched = activeSuppliers.find(
      (s) => s.id === row.supplierId || s.name.toLowerCase() === row.supplierName.toLowerCase()
    );
    setSupplierId(matched?.id || row.supplierId || '');
    setSupplierNameInput(row.supplierName || matched?.name || '');
    setCurrency(row.currency || matched?.currency || 'RMB');
    setPiReference(row.piReference || '');
    setContainerRef(row.containerRef || '');
    setShipmentStatus(row.shipmentStatus || 'shipped');
    setDescription(row.description || '');
    setAmountInput(row.amount ? String(row.amount) : '');
    setReceivedInput(row.receivedAmount ? String(row.receivedAmount) : '');
    setPaymentMethod(row.paymentMethod || '');
    setNotes(row.notes || '');

    setTakeFromCoh(Boolean(row.linkedDailySheetId && (row.linkedCashOutAmount || 0) > 0));
    setSourceStoreId(row.sourceStoreId || activeAllStores[0]?.id || '');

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
      let chosenSupId = '';
      let chosenSupName = '';
      if (activeSuppliers.length > 0 && supplierId) {
        const sup = activeSuppliers.find((s) => s.id === supplierId);
        if (sup) {
          chosenSupId = sup.id;
          chosenSupName = sup.name;
        }
      }
      if (!chosenSupName) chosenSupName = supplierNameInput.trim();
      if (!chosenSupName) {
        setError('Please select or enter a supplier.');
        setSaving(false);
        return;
      }

      const finalAmount = Number(amountInput) || 0;
      if ((entryType === 'pi_invoice' || entryType === 'payment') && finalAmount <= 0) {
        setError('Enter an amount greater than 0.');
        setSaving(false);
        return;
      }

      const isPi = entryType === 'pi_invoice';
      const isPayment = entryType === 'payment';
      const finalReceived = isPi
        ? shipmentStatus === 'received'
          ? finalAmount
          : Math.min(finalAmount, Math.max(0, Number(receivedInput) || 0))
        : 0;

      const defaultDesc =
        entryType === 'pi_invoice'
          ? piReference.trim()
            ? `Shipped ${piReference.trim()}`
            : 'Shipped Proforma Invoice'
          : entryType === 'payment'
          ? 'Supplier Payment'
          : entryType === 'opening'
          ? `Opening Balance (${defaultYear || 2027})`
          : 'Adjustment';
      const finalDescription = description.trim() || defaultDesc;

      const wantsCohDeduction = isPayment && takeFromCoh && canEditDailySheet;
      const chosenStore = wantsCohDeduction
        ? activeAllStores.find((s) => s.id === sourceStoreId) || null
        : null;
      if (wantsCohDeduction && !chosenStore) {
        setError('Select which shop COH the payment was taken from.');
        setSaving(false);
        return;
      }

      const wantsRmbLink = isPayment && linkToRmbAgent && canEditRmb;
      if (wantsRmbLink && !selectedRmbAgent.trim()) {
        setError('Select a Rand ↔ RMB supplier / agent.');
        setSaving(false);
        return;
      }

      // 1. Optional Daily Store Sheet Cash Out sync
      const oldDailySheetId = editingRow?.linkedDailySheetId || '';
      const oldCashOutAmt = editingRow?.linkedCashOutAmount || 0;
      const oldRemarkTag =
        oldDailySheetId && editingRow
          ? buildPiRecRemarkTag(editingRow.supplierName, editingRow.description)
          : '';

      let sourceStoreIdOut = '';
      let sourceStoreNameOut = '';
      let linkedDailySheetId = '';
      let linkedCashOutAmount = 0;

      if (wantsCohDeduction && chosenStore) {
        const matchingRow = dailyRows.find(
          (r) => r.storeId === chosenStore.id && r.dateIso === dateIso
        );
        const res = await syncDailySheetCashColumn({
          column: 'cashOut',
          oldDailySheetId,
          oldColumn: 'cashOut',
          oldAmount: oldCashOutAmt,
          oldRemarkTag,
          targetStore: chosenStore,
          targetDateIso: dateIso,
          targetAmount: finalAmount,
          targetRemarkTag: buildPiRecRemarkTag(chosenSupName, finalDescription),
          existingTargetRowId: matchingRow?.id,
          ownerId,
        });
        sourceStoreIdOut = res.storeId;
        sourceStoreNameOut = res.storeName;
        linkedDailySheetId = res.linkedDailySheetId;
        linkedCashOutAmount = res.linkedAmount;
      } else if (oldDailySheetId && oldCashOutAmt > 0 && canEditDailySheet) {
        await syncDailySheetCashColumn({
          column: 'cashOut',
          oldDailySheetId,
          oldColumn: 'cashOut',
          oldAmount: oldCashOutAmt,
          oldRemarkTag,
          targetStore: null,
          targetDateIso: dateIso,
          targetAmount: 0,
          targetRemarkTag: '',
          ownerId,
        });
      } else if (oldDailySheetId && oldCashOutAmt > 0 && !canEditDailySheet) {
        sourceStoreIdOut = editingRow?.sourceStoreId || '';
        sourceStoreNameOut = editingRow?.sourceStoreName || '';
        linkedDailySheetId = oldDailySheetId;
        linkedCashOutAmount = oldCashOutAmt;
      }

      // 2. Optional Rand <-> RMB link
      const oldRmbEntryId = editingRow?.linkedRmbEntryId || '';
      const oldRmbAgent = editingRow?.linkedRmbAgent || '';
      const oldRmbAmount = editingRow?.linkedRmbAmount || 0;
      let linkedRmbAgent = '';
      let linkedRmbEntryId = '';
      let linkedRmbAmount = 0;

      if (wantsRmbLink) {
        const cleanAgent = selectedRmbAgent.trim().toUpperCase();
        const canReuse = Boolean(oldRmbEntryId && oldRmbAgent.toUpperCase() === cleanAgent);
        if (oldRmbEntryId && !canReuse) {
          await deleteRmbLedgerEntry(oldRmbEntryId);
        }
        const rateNum =
          selectedAgentFormat === 'rmb_balance' ? Math.max(0, Number(rmbExchangeRate) || 0) : 0;
        const rmbInNum =
          selectedAgentFormat === 'rmb_balance' && rateNum > 0
            ? Number((finalAmount * rateNum).toFixed(2))
            : currency === 'RMB' && selectedAgentFormat === 'rmb_balance'
            ? finalAmount
            : 0;
        const randAmtNum = currency === 'RMB' && selectedAgentFormat === 'rmb_balance' ? 0 : finalAmount;

        linkedRmbEntryId = await saveRmbLedgerEntry({
          id: canReuse ? oldRmbEntryId : undefined,
          ownerId,
          agentName: cleanAgent,
          dateIso,
          entryTime: '',
          entryType:
            selectedAgentFormat === 'rand_balance'
              ? 'payout'
              : currency === 'RMB'
              ? 'payout'
              : 'deposit',
          foreignCurrency: 'RMB',
          description: chosenSupName,
          randAmount: randAmtNum,
          exchangeRate: rateNum,
          rmbIn: rmbInNum,
          takenRmb: currency === 'RMB' && selectedAgentFormat === 'rmb_balance' ? finalAmount : 0,
          notes: [
            piReference.trim() ? `PI: ${piReference.trim()}` : '',
            finalDescription,
            'Linked from Supp INV & Bal',
          ]
            .filter(Boolean)
            .join(' · '),
        });
        linkedRmbAgent = cleanAgent;
        linkedRmbAmount = finalAmount;
      } else if (oldRmbEntryId && canEditRmb) {
        await deleteRmbLedgerEntry(oldRmbEntryId);
      } else if (oldRmbEntryId && !canEditRmb) {
        linkedRmbAgent = oldRmbAgent;
        linkedRmbEntryId = oldRmbEntryId;
        linkedRmbAmount = oldRmbAmount;
      }

      // 3. Save PI Rec Sheet entry
      await savePiRecEntry({
        id: editingId || undefined,
        ownerId,
        dateIso,
        entryType,
        supplierId: chosenSupId,
        supplierName: chosenSupName,
        currency,
        piReference: piReference.trim(),
        containerRef: containerRef.trim(),
        shipmentStatus: isPi ? shipmentStatus : 'shipped',
        description: finalDescription,
        amount: finalAmount,
        receivedAmount: finalReceived,
        paymentMethod: isPayment ? paymentMethod : '',
        sourceStoreId: sourceStoreIdOut,
        sourceStoreName: sourceStoreNameOut,
        linkedDailySheetId,
        linkedCashOutAmount,
        linkedRmbAgent,
        linkedRmbEntryId,
        linkedRmbAmount,
        notes: notes.trim(),
      });

      setModalOpen(false);
      setSelectedSupplier(chosenSupName);
      setActiveTab('sheet');
      await onRefresh();

      const extra: string[] = [];
      if (sourceStoreNameOut) {
        extra.push(`Deducted from ${sourceStoreNameOut} Cash Out.`);
      }
      if (linkedRmbAgent) {
        extra.push(`Linked to ${linkedRmbAgent} (Rand ↔ RMB).`);
      }
      onNotice(
        `Saved ${ENTRY_TYPE_LABELS[entryType]} (${formatSupplierMoney(finalAmount, currency)}) for ${chosenSupName}.${
          extra.length > 0 ? ` ${extra.join(' ')}` : ''
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Supp INV & Bal entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (row: PiRecEntryDoc) => {
    const label = ENTRY_TYPE_LABELS[row.entryType];
    const extras: string[] = [];
    if (row.linkedDailySheetId && (row.linkedCashOutAmount || 0) > 0) {
      extras.push(
        `Will reverse ${formatSupplierMoney(row.linkedCashOutAmount || 0, row.currency)} from ${
          row.sourceStoreName || 'Daily Store Sheet'
        } Cash Out.`
      );
    }
    if (row.linkedRmbEntryId && row.linkedRmbAgent) {
      extras.push(`Will also remove the linked entry from ${row.linkedRmbAgent} (Rand ↔ RMB).`);
    }

    onRequestConfirm({
      title: `Delete ${label}?`,
      description: `Removes "${row.description}" (${row.dateIso}) from ${row.supplierName}'s Supp INV & Bal.${
        extras.length > 0 ? ` ${extras.join(' ')}` : ''
      }`,
      details: [
        { label: 'Supplier', value: row.supplierName },
        { label: 'Type', value: label },
        { label: 'Date', value: row.dateIso },
        ...(row.piReference ? [{ label: 'PI #', value: row.piReference }] : []),
        { label: 'Amount', value: formatSupplierMoney(row.amount, row.currency) },
      ],
      confirmLabel: 'Delete Entry',
      destructive: true,
      onConfirm: async () => {
        if (row.linkedDailySheetId && (row.linkedCashOutAmount || 0) > 0 && canEditDailySheet) {
          await syncDailySheetCashColumn({
            column: 'cashOut',
            oldDailySheetId: row.linkedDailySheetId,
            oldColumn: 'cashOut',
            oldAmount: row.linkedCashOutAmount || 0,
            oldRemarkTag: buildPiRecRemarkTag(row.supplierName, row.description),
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
        await deletePiRecEntry(row.id);
        await onRefresh();
        onNotice(`Deleted ${label} from ${row.supplierName}'s Supp INV & Bal.`);
      },
    });
  };

  // Exports
  const exportOverviewExcel = () => {
    const headers = [
      'Supplier',
      'Currency',
      'Full PIs Shipped',
      'Received So Far',
      'Pending Split (In Transit)',
      'Payments (This App)',
      'Supp INV & Bal',
      'Enerpize Balance',
      'Open PIs',
    ];
    const rows = supplierSummaries.map((s) => [
      s.name,
      s.currency,
      Number(s.shippedTotal.toFixed(2)),
      Number(s.receivedTotal.toFixed(2)),
      Number(s.pendingSplit.toFixed(2)),
      Number(s.paymentsTotal.toFixed(2)),
      Number(cleanZero(s.piRecBalance).toFixed(2)),
      s.enerpizeId ? 'Linked (balance pending API)' : 'Balance pending API',
      s.openPiCount,
    ]);
    exportToExcel(`supp-inv-bal-overview-${new Date().toISOString().slice(0, 10)}`, [
      { name: 'Supp INV & Bal', headers, rows },
    ]);
  };

  const exportSupplierExcel = () => {
    if (!activeSupplierName) return;
    const headers = [
      'Date',
      'Type',
      'PI #',
      'Container / Shipment',
      'Status',
      'Description',
      'Full PI / Debit',
      'Payment / Credit',
      'Received So Far',
      'Pending Split',
      'Supp INV & Bal',
      'Method',
      'Source Branch / RMB Agent',
      'Notes',
    ];
    const rows = statementRows.map((r) => [
      r.dateIso,
      ENTRY_TYPE_LABELS[r.entryType],
      r.piReference,
      r.containerRef,
      r.entryType === 'pi_invoice' ? SHIPMENT_STATUS_LABELS[r.shipmentStatus] : '',
      r.description,
      r.entryType !== 'payment' ? Number(r.amount.toFixed(2)) : '',
      r.entryType === 'payment' ? Number(r.amount.toFixed(2)) : '',
      r.entryType === 'pi_invoice' ? Number(r.effectiveReceived.toFixed(2)) : '',
      r.entryType === 'pi_invoice' ? Number(r.pendingSplit.toFixed(2)) : '',
      Number(cleanZero(r.runningBalance).toFixed(2)),
      r.paymentMethod,
      [
        r.sourceStoreName ? `From ${r.sourceStoreName}` : '',
        r.linkedRmbAgent ? `Via ${r.linkedRmbAgent}` : '',
      ]
        .filter(Boolean)
        .join(' / '),
      r.notes,
    ]);
    exportToExcel(`supp-inv-bal-${activeSupplierName}-${new Date().toISOString().slice(0, 10)}`, [
      { name: `${activeSupplierName} INV & Bal`, headers, rows },
    ]);
  };

  const exportSupplierPdf = () => {
    if (!activeSupplierName) return;
    exportToPdf({
      filenameBase: `supp-inv-bal-${activeSupplierName}-${new Date().toISOString().slice(0, 10)}`,
      title: `Supp INV & Bal — ${activeSupplierName} (${activeSupplierCurrency})`,
      subtitle: 'Full shipped Proforma Invoices, split-container status, payments & balance',
      summary: [
        {
          label: 'Full PIs Shipped',
          value: formatSupplierMoney(activeSupplierTotals.shipped, activeSupplierCurrency),
        },
        {
          label: 'Received So Far',
          value: formatSupplierMoney(activeSupplierTotals.received, activeSupplierCurrency),
        },
        {
          label: 'Pending Split',
          value: formatSupplierMoney(activeSupplierTotals.pendingSplit, activeSupplierCurrency),
        },
        {
          label: 'Payments (App)',
          value: formatSupplierMoney(activeSupplierTotals.paid, activeSupplierCurrency),
        },
        {
          label: 'Supp INV & Bal',
          value:
            cleanZero(activeSupplierTotals.closing) === 0
              ? 'Settled'
              : formatSupplierMoney(activeSupplierTotals.closing, activeSupplierCurrency),
        },
      ],
      headers: [
        'Date',
        'Type',
        'PI # / Container',
        'Status',
        'Description',
        'Shipped / Debit',
        'Payment',
        'Balance',
      ],
      rows: statementRows.map((r) => [
        r.dateIso,
        ENTRY_TYPE_LABELS[r.entryType],
        [r.piReference, r.containerRef].filter(Boolean).join(' · ') || '—',
        r.entryType === 'pi_invoice' ? SHIPMENT_STATUS_LABELS[r.shipmentStatus] : '—',
        r.description,
        r.entryType !== 'payment' ? formatSupplierMoney(r.amount, r.currency) : '—',
        r.entryType === 'payment' ? formatSupplierMoney(r.amount, r.currency) : '—',
        cleanZero(r.runningBalance) === 0
          ? 'Settled'
          : formatSupplierMoney(r.runningBalance, r.currency),
      ]),
      cellTextColor: (rowIdx, colIdx) => {
        if (colIdx !== 7) return null;
        const tone = getBalanceTone(statementRows[rowIdx]?.runningBalance ?? 0);
        if (tone === 'owe') return [185, 28, 28];
        if (tone === 'credit') return [4, 120, 87];
        return null;
      },
      footerNote: "Red = We owe supplier (supplier's money) · Green = Supplier owes us (our money).",
    });
  };

  const exportSupplierCsv = () => {
    if (!activeSupplierName) return;
    const headers = [
      'Date',
      'Type',
      'PI #',
      'Container',
      'Status',
      'Description',
      'Shipped / Debit',
      'Payment',
      'Received',
      'Pending',
      'Balance',
      'Method',
      'Notes',
    ];
    const data = statementRows.map((r) => [
      r.dateIso,
      ENTRY_TYPE_LABELS[r.entryType],
      r.piReference,
      r.containerRef,
      r.entryType === 'pi_invoice' ? SHIPMENT_STATUS_LABELS[r.shipmentStatus] : '',
      r.description,
      r.entryType !== 'payment' ? r.amount.toFixed(2) : '',
      r.entryType === 'payment' ? r.amount.toFixed(2) : '',
      r.entryType === 'pi_invoice' ? r.effectiveReceived.toFixed(2) : '',
      r.entryType === 'pi_invoice' ? r.pendingSplit.toFixed(2) : '',
      cleanZero(r.runningBalance).toFixed(2),
      r.paymentMethod,
      r.notes,
    ]);
    const csv = [headers, ...data]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `supp-inv-bal-${activeSupplierName.toLowerCase().replace(/\s+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isPiModal = entryType === 'pi_invoice';
  const isPaymentModal = entryType === 'payment';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <FileCheck2 className="w-6 h-6 text-teal-700 shrink-0" />
            <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
              Supp INV &amp; Bal
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Supplier dual balances: full shipped Proforma Invoices &amp; payments from this app vs. live Enerpize received-goods balance
          </p>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleSyncEnerpize}
              disabled={syncingEnerpize}
              className="px-3 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncingEnerpize ? 'animate-spin' : ''}`}
              />
              {syncingEnerpize ? 'Syncing…' : 'Sync Enerpize'}
            </button>
            <button
              type="button"
              onClick={() => openModal('opening')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Set Opening Bal
            </button>
            <button
              type="button"
              onClick={() => openModal('pi_invoice')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Ship className="w-3.5 h-3.5" />
              Add Shipped PI
            </button>
            <button
              type="button"
              onClick={() => openModal('payment')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Record Payment
            </button>
          </div>
        )}
      </div>

      {syncFeedback && (
        <div
          className={`flex items-start justify-between gap-3 px-4 py-2.5 text-xs rounded-md border no-print ${
            syncFeedback.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : syncFeedback.kind === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
          role="status"
        >
          <span>{syncFeedback.message}</span>
          <button
            type="button"
            onClick={() => setSyncFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Info Banner explaining Enerpize vs Supp INV & Bal */}
      <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="text-slate-700 space-y-0.5">
          <p>
            <strong className="text-slate-900">Supp INV &amp; Bal (This App):</strong> Full shipped PI amounts + payments recorded here (tracks split containers accurately).
          </p>
          <p>
            <strong className="text-slate-900">Enerpize Balance (Live API):</strong> Supplier directory sync is ready via <strong>Sync Enerpize</strong> (only <code>ENERPIZE_API_KEY</code> needed in Secrets). Live balance totals are waiting on the <em>Purchase Invoices</em> / <em>Purchase Refunds</em> GET list endpoints — no mock figures shown.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0 font-medium text-slate-700">
          <span>
            <strong className="text-red-700">Red</strong> = we owe supplier
          </span>
          <span>·</span>
          <span>
            <strong className="text-emerald-700">Green</strong> = supplier owes us (our money)
          </span>
        </div>
      </div>

      {/* Tabs + Quick Stats */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex bg-white border border-slate-200 rounded-md p-1 gap-1 no-print">
          {(
            [
              { id: 'overview', label: `Dual Balances (${supplierSummaries.length})` },
              { id: 'sheet', label: 'Supplier INV & Bal Sheet' },
            ] as { id: PiRecTab; label: string }[]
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

        <p className="text-xs text-slate-600">
          <strong className="font-mono text-slate-900">{entries.length}</strong> Supp INV &amp; Bal entr{entries.length === 1 ? 'y' : 'ies'}
          {' · '}
          <strong className="font-mono text-amber-800">{openPisCount}</strong> shipped / partial PI{openPisCount === 1 ? '' : 's'} still pending full arrival
        </p>
      </div>

      {/* ===== TAB 1: DUAL BALANCES OVERVIEW ===== */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-2.5 no-print">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search supplier name, country, currency…"
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <DropdownSelect
              value={currencyFilter}
              ariaLabel="Filter currency"
              onChange={(val) => setCurrencyFilter(val as SupplierCurrency | 'all')}
              options={[
                { value: 'all', label: 'All Currencies' },
                { value: 'RMB', label: 'RMB (¥ Yuan)' },
                { value: 'ZAR', label: 'ZAR (Rand)' },
                { value: 'USD', label: 'USD ($)' },
                { value: 'OTHER', label: 'Other' },
              ]}
              className="px-3 py-1.5 text-xs text-slate-800 min-w-[140px]"
            />
            <button
              type="button"
              onClick={exportOverviewExcel}
              disabled={supplierSummaries.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel (.xlsx)
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {supplierSummaries.length === 0 ? (
              <div className="p-12 text-center">
                <FileCheck2 className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="mt-3 text-sm font-medium text-slate-800">No suppliers found</p>
                <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                  Add suppliers under Suppliers or click <strong>Add Shipped PI</strong> above to start a Supp INV &amp; Bal sheet right away.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-600 font-semibold whitespace-nowrap">
                      <th className="py-2.5 px-4">Supplier</th>
                      <th className="py-2.5 px-3">Currency</th>
                      <th className="py-2.5 px-3 text-right">Full PIs Shipped</th>
                      <th className="py-2.5 px-3 text-right">Received</th>
                      <th className="py-2.5 px-3 text-right">Pending Split</th>
                      <th className="py-2.5 px-3 text-right">Payments (App)</th>
                      <th className="py-2.5 px-3 text-right bg-slate-900 text-white">
                        Supp INV &amp; Bal
                      </th>
                      <th className="py-2.5 px-3 text-right bg-blue-50 text-blue-900">
                        Enerpize Balance
                      </th>
                      <th className="py-2.5 px-4 text-right no-print">Sheet</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {supplierSummaries.map((s) => (
                      <tr
                        key={s.name}
                        onClick={() => {
                          setSelectedSupplier(s.name);
                          setActiveTab('sheet');
                        }}
                        className="hover:bg-slate-50 cursor-pointer"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {s.name}
                          <span className="ml-2 text-[10px] font-normal text-slate-400">
                            {s.txCount} entr{s.txCount === 1 ? 'y' : 'ies'}
                          </span>
                          {s.openPiCount > 0 && (
                            <span className="ml-2 px-1.5 py-0.5 text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded">
                              {s.openPiCount} open
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-700 font-medium whitespace-nowrap">
                          {s.currency}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {s.shippedTotal ? formatSupplierMoney(s.shippedTotal, s.currency) : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {s.receivedTotal ? formatSupplierMoney(s.receivedTotal, s.currency) : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-amber-800 font-medium whitespace-nowrap">
                          {s.pendingSplit ? formatSupplierMoney(s.pendingSplit, s.currency) : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                          {s.paymentsTotal ? formatSupplierMoney(s.paymentsTotal, s.currency) : '—'}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            getBalanceTone(s.piRecBalance) === 'owe'
                              ? 'bg-red-50 text-red-800'
                              : getBalanceTone(s.piRecBalance) === 'credit'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'text-slate-600'
                          }`}
                        >
                          {cleanZero(s.piRecBalance) === 0
                            ? 'Settled'
                            : formatSupplierMoney(Math.abs(s.piRecBalance), s.currency)}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap bg-blue-50/30">
                          {s.enerpizeId ? (
                            <div className="leading-tight">
                              <div className="text-[11px] font-medium text-blue-800">
                                Linked
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {s.enerpizeSyncedAt
                                  ? `Synced ${s.enerpizeSyncedAt}`
                                  : 'Balance pending API'}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">
                              Balance pending API
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                          <span className="text-teal-700 font-medium hover:underline">Open →</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===== TAB 2: SUPPLIER PI REC SHEET ===== */}
      {activeTab === 'sheet' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {supplierList.length > 0 && (
                <DropdownSelect
                  value={activeSupplierName}
                  ariaLabel="Select supplier for Supp INV & Bal"
                  onChange={(val) => setSelectedSupplier(val)}
                  options={supplierList.map((s) => ({
                    value: s.name,
                    label: `${s.name} (${s.currency})`,
                  }))}
                  className="px-3 py-2 text-xs font-semibold text-slate-900 bg-white min-w-[220px]"
                />
              )}
            </div>

            {activeSupplierName && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-right">
                <div>
                  <p className="text-[10px] font-medium text-slate-500">Full PIs Shipped</p>
                  <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {formatSupplierMoney(activeSupplierTotals.shipped, activeSupplierCurrency)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-medium text-slate-500">Pending Split</p>
                  <p className="font-mono text-xs font-semibold text-amber-800 tabular-nums">
                    {formatSupplierMoney(activeSupplierTotals.pendingSplit, activeSupplierCurrency)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-medium text-slate-500">Supp INV &amp; Bal</p>
                  <p
                    className={`font-mono text-sm font-bold tabular-nums ${balanceColorClass(
                      activeSupplierTotals.closing
                    )}`}
                  >
                    {cleanZero(activeSupplierTotals.closing) === 0
                      ? 'Settled'
                      : formatSupplierMoney(
                          Math.abs(activeSupplierTotals.closing),
                          activeSupplierCurrency
                        )}
                  </p>
                  <p
                    className={`text-[10px] font-medium ${balanceColorClass(
                      activeSupplierTotals.closing
                    )}`}
                  >
                    {balanceLabelText(activeSupplierTotals.closing)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-medium text-blue-700">Enerpize Balance</p>
                  {activeSupplierObj.enerpizeId ? (
                    <p className="text-[11px] font-medium text-blue-800 mt-0.5">
                      Linked{activeSupplierObj.enerpizeSyncedAt ? ` (${activeSupplierObj.enerpizeSyncedAt})` : ''}
                    </p>
                  ) : (
                    <p className="text-[11px] italic text-slate-400 mt-0.5">
                      Balance pending API
                    </p>
                  )}
                </div>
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
                placeholder="Search PI #, container #, description, method…"
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <DropdownSelect
              value={statusFilter}
              ariaLabel="Filter shipment status"
              onChange={(val) => setStatusFilter(val as PiRecShipmentStatus | 'all')}
              options={[
                { value: 'all', label: 'All Entries' },
                { value: 'shipped', label: 'Shipped (Unreceived)' },
                { value: 'partial', label: 'Partial Container' },
                { value: 'received', label: 'Fully Received' },
              ]}
              className="px-3 py-1.5 text-xs text-slate-800 min-w-[160px]"
            />
            <button
              type="button"
              onClick={exportSupplierExcel}
              disabled={statementRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={exportSupplierPdf}
              disabled={statementRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={exportSupplierCsv}
              disabled={statementRows.length === 0}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {visibleStatementRows.length === 0 ? (
              <div className="p-12 text-center">
                <Ship className="w-9 h-9 text-slate-300 mx-auto" />
                <p className="mt-3 text-sm font-medium text-slate-700">
                  {activeSupplierName
                    ? `No entries recorded yet for ${activeSupplierName}`
                    : 'Select or add a supplier to view their Supp INV & Bal sheet'}
                </p>
                {canEdit && activeSupplierName && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => openModal('pi_invoice', activeSupplierName)}
                      className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Shipped PI
                    </button>
                    <button
                      type="button"
                      onClick={() => openModal('payment', activeSupplierName)}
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
                      <th className="py-2.5 px-3">PI # / Container</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Description</th>
                      <th className="py-2.5 px-3 text-right bg-amber-400 text-slate-900 font-bold">
                        Full PI / Debit
                      </th>
                      <th className="py-2.5 px-3 text-right bg-emerald-800 text-white">
                        Payment
                      </th>
                      <th className="py-2.5 px-3 text-right">Pending Split</th>
                      <th className="py-2.5 px-4 text-right">Supp INV &amp; Bal</th>
                      {canEdit && <th className="py-2.5 px-3 text-right no-print">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleStatementRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {row.dateIso}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                          {ENTRY_TYPE_LABELS[row.entryType]}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                          <div>{row.piReference || '—'}</div>
                          {row.containerRef && (
                            <div className="text-[10px] font-sans text-slate-500">
                              {row.containerRef}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {row.entryType === 'pi_invoice' ? (
                            <span
                              className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                                row.shipmentStatus === 'received'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : row.shipmentStatus === 'partial'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-blue-50 text-blue-800 border-blue-200'
                              }`}
                            >
                              {SHIPMENT_STATUS_LABELS[row.shipmentStatus]}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-900">
                          <div>{row.description}</div>
                          {(row.paymentMethod ||
                            row.sourceStoreName ||
                            row.linkedRmbAgent ||
                            row.effectiveReceived > 0 ||
                            row.notes) && (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-0.5">
                              {row.paymentMethod && <span>{row.paymentMethod}</span>}
                              {row.entryType === 'pi_invoice' && row.effectiveReceived > 0 && (
                                <span className="text-emerald-800">
                                  Received: {formatSupplierMoney(row.effectiveReceived, row.currency)}
                                </span>
                              )}
                              {row.sourceStoreName && (
                                <span className="text-amber-800 font-medium">
                                  From {row.sourceStoreName} COH
                                </span>
                              )}
                              {row.linkedRmbAgent && (
                                <span className="text-teal-800 font-medium">
                                  Via {row.linkedRmbAgent} (Rand↔RMB)
                                </span>
                              )}
                              {row.notes && <span>{row.notes}</span>}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {row.entryType !== 'payment'
                            ? formatSupplierMoney(row.amount, row.currency)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-emerald-700 whitespace-nowrap">
                          {row.entryType === 'payment'
                            ? formatSupplierMoney(row.amount, row.currency)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-800 whitespace-nowrap">
                          {row.entryType === 'pi_invoice' && row.pendingSplit > 0
                            ? formatSupplierMoney(row.pendingSplit, row.currency)
                            : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                            getBalanceTone(row.runningBalance) === 'owe'
                              ? 'bg-red-50 text-red-800'
                              : getBalanceTone(row.runningBalance) === 'credit'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'text-slate-600'
                          }`}
                        >
                          {cleanZero(row.runningBalance) === 0
                            ? 'Settled'
                            : formatSupplierMoney(Math.abs(row.runningBalance), row.currency)}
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
                {editingId ? 'Edit Supp INV & Bal Entry' : 'New Supp INV & Bal Entry'}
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
              {/* Type switcher */}
              <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-md">
                {(
                  [
                    { value: 'pi_invoice', label: 'Shipped PI' },
                    { value: 'payment', label: 'Payment' },
                    { value: 'opening', label: 'Opening' },
                    { value: 'adjustment', label: 'Adjust' },
                  ] as { value: PiRecEntryType; label: string }[]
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

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    required
                    value={dateIso}
                    onChange={(e) => setDateIso(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
                  <DropdownSelect
                    value={currency}
                    ariaLabel="Currency"
                    onChange={(val) => setCurrency(val as SupplierCurrency)}
                    options={[
                      { value: 'RMB', label: 'RMB (¥ Yuan)' },
                      { value: 'ZAR', label: 'ZAR (Rand)' },
                      { value: 'USD', label: 'USD ($)' },
                      { value: 'OTHER', label: 'Other' },
                    ]}
                    className="w-full px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Supplier</label>
                {activeSuppliers.length > 0 ? (
                  <DropdownSelect
                    value={supplierId}
                    ariaLabel="Supplier"
                    onChange={(val) => {
                      setSupplierId(val);
                      const sup = activeSuppliers.find((s) => s.id === val);
                      if (sup) {
                        setSupplierNameInput(sup.name);
                        setCurrency(sup.currency);
                      }
                    }}
                    options={[
                      { value: '', label: 'Select supplier…' },
                      ...activeSuppliers.map((s) => ({
                        value: s.id,
                        label: `${s.name} (${s.currency})`,
                      })),
                    ]}
                    className="w-full px-3 py-2 text-sm"
                  />
                ) : (
                  <input
                    type="text"
                    required
                    value={supplierNameInput}
                    onChange={(e) => setSupplierNameInput(e.target.value)}
                    placeholder="Enter supplier name"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {isPiModal ? 'PI / Invoice #' : 'Reference # (optional)'}
                  </label>
                  <input
                    type="text"
                    value={piReference}
                    onChange={(e) => setPiReference(e.target.value)}
                    placeholder={isPiModal ? 'e.g. PI-2027-014' : 'e.g. EFT / PI Ref'}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                {isPiModal ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Container / Split Ref
                    </label>
                    <input
                      type="text"
                      value={containerRef}
                      onChange={(e) => setContainerRef(e.target.value)}
                      placeholder="e.g. Ctnr 1 (Split 1/2)"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                ) : isPaymentModal ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Payment Method
                    </label>
                    <DropdownSelect
                      value={paymentMethod}
                      ariaLabel="Payment method"
                      onChange={setPaymentMethod}
                      options={[
                        { value: 'EFT', label: 'EFT' },
                        { value: 'Cash', label: 'Cash' },
                        { value: 'Bank Transfer', label: 'Bank Transfer' },
                        { value: 'Agent / RMB', label: 'Agent / RMB' },
                        { value: 'Other', label: 'Other' },
                      ]}
                      className="w-full px-3 py-2 text-sm"
                    />
                  </div>
                ) : (
                  <div />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {isPiModal
                      ? `Full PI Amount (${currency})`
                      : isPaymentModal
                      ? `Payment Amount (${currency})`
                      : `Amount (${currency})`}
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
                  {(entryType === 'opening' || entryType === 'adjustment') && (
                    <p className="text-[11px] text-slate-500 mt-1">
                      Positive = we owe supplier · Negative = credit
                    </p>
                  )}
                </div>

                {isPiModal && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Shipment Status
                    </label>
                    <DropdownSelect
                      value={shipmentStatus}
                      ariaLabel="Shipment status"
                      onChange={(val) => setShipmentStatus(val as PiRecShipmentStatus)}
                      options={[
                        { value: 'shipped', label: 'Shipped (In Transit)' },
                        { value: 'partial', label: 'Partial Received' },
                        { value: 'received', label: 'Fully Received' },
                      ]}
                      className="w-full px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>

              {isPiModal && shipmentStatus !== 'received' && (
                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-md grid grid-cols-2 gap-3 items-center">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Received So Far (optional)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={receivedInput}
                      onChange={(e) => setReceivedInput(e.target.value)}
                      placeholder="0.00"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] text-slate-600">Pending in Transit / Split</p>
                    <p className="font-mono text-sm font-bold text-amber-900">
                      {formatSupplierMoney(livePending, currency)}
                    </p>
                  </div>
                </div>
              )}

              {/* Payment linking options */}
              {isPaymentModal && (
                <div className="space-y-2.5">
                  {canEditDailySheet && activeAllStores.length > 0 && (
                    <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-md space-y-2">
                      <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={takeFromCoh}
                          onChange={(e) => setTakeFromCoh(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <span>
                          <strong className="font-semibold">
                            Money taken from a shop&apos;s COH
                          </strong>
                          <span className="block text-[11px] text-slate-600">
                            Deducts from that branch&apos;s Daily Store Sheet (Cash Out)
                          </span>
                        </span>
                      </label>
                      {takeFromCoh && (
                        <div className="pl-6">
                          <DropdownSelect
                            value={sourceStoreId}
                            ariaLabel="Shop COH source"
                            onChange={setSourceStoreId}
                            options={activeAllStores.map((s) => ({
                              value: s.id,
                              label: `${s.name} — COH ${formatSupplierMoney(
                                storeCohById.get(s.id) ?? 0,
                                'ZAR'
                              )}`,
                            }))}
                            required
                            className="w-full px-3 py-1.5 text-xs bg-white"
                          />
                        </div>
                      )}
                    </div>
                  )}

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
                            Also record on Rand ↔ RMB agent sheet
                          </strong>
                          <span className="block text-[11px] text-slate-600">
                            Links this supplier payment to your agent statement
                          </span>
                        </span>
                      </label>
                      {linkToRmbAgent && (
                        <div className="space-y-2 pl-6">
                          <DropdownSelect
                            value={selectedRmbAgent}
                            ariaLabel="Select RMB agent"
                            onChange={setSelectedRmbAgent}
                            options={rmbAgentOptions.map((ag) => ({
                              value: ag.name,
                              label: `${ag.name} (${ag.format === 'rand_balance' ? 'Rand Sheet' : 'RMB Sheet'})`,
                            }))}
                            required
                            className="w-full px-3 py-1.5 text-xs bg-white"
                          />
                          {selectedAgentFormat === 'rmb_balance' && currency !== 'RMB' && (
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
                                  : 'Optional conversion'}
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
                    isPiModal
                      ? 'e.g. Full PI shipped — half loaded Ctnr 1'
                      : isPaymentModal
                      ? 'e.g. Deposit / balance payment to supplier'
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
                  placeholder="Optional container remarks or invoice note"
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
