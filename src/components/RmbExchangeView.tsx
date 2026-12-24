import { useMemo, useState } from 'react';
import { Download, Edit3, FileSpreadsheet, FileText, Plus, Search, Trash2, X } from 'lucide-react';
import {
  DailySheetRowDoc,
  DailySheetSummaryDoc,
  PendingConfirmation,
  RmbAgentDoc,
  RmbEntryType,
  RmbForeignCurrency,
  RmbLedgerEntryDoc,
  RmbSheetFormat,
  StoreDoc,
  SupplierDoc,
} from '../types/ledger';
import {
  createRmbAgent,
  deleteRmbAgent,
  deleteRmbLedgerEntry,
  resolveRmbSheetFormat,
  saveRmbLedgerEntry,
  syncAgentPaymentDailySheetCashOut,
  updateRmbAgentFormat,
} from '../lib/firestoreStore';
import { exportAgentBackupExcel, exportToExcel, exportToPdf } from '../lib/exportUtils';
import { DropdownSelect } from './DropdownSelect';

interface RmbExchangeViewProps {
  isActualOwner: boolean;
  canEdit?: boolean;
  canEditDailySheet?: boolean;
  stores?: StoreDoc[];
  dailyRows?: DailySheetRowDoc[];
  dailySummaries?: DailySheetSummaryDoc[];
  entries: RmbLedgerEntryDoc[];
  savedAgents: RmbAgentDoc[];
  suppliers: SupplierDoc[];
  ownerId: string;
  defaultYear: number;
  onRefresh: () => Promise<void>;
  onRequestConfirm: (confirmation: PendingConfirmation) => void;
  onNotice: (message: string) => void;
}

const DEFAULT_BUILT_IN_AGENTS = ['JOE', 'TARIQ'];

function cleanZero(val: number): number {
  return Math.abs(val) < 0.005 ? 0 : val;
}

function fmtRmb(val: number, bracketsForNeg = false): string {
  const safe = cleanZero(val);
  const abs = Math.abs(safe);
  const str = `¥${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  if (safe < 0) return bracketsForNeg ? `(${str})` : `-${str}`;
  return str;
}

function fmtPkr(val: number, bracketsForNeg = false): string {
  const safe = cleanZero(val);
  const abs = Math.abs(safe);
  const str = `Rs ${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  if (safe < 0) return bracketsForNeg ? `(${str})` : `-${str}`;
  return str;
}

function fmtZar(val: number, bracketsForNeg = false): string {
  const safe = cleanZero(val);
  const abs = Math.abs(safe);
  const str = `R${abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  if (safe < 0) return bracketsForNeg ? `(${str})` : `-${str}`;
  return str;
}

function buildAgentCashOutTag(agentName: string, description: string): string {
  const cleanDesc = description.trim();
  const base = cleanDesc ? `Paid ${agentName.toUpperCase()} (${cleanDesc})` : `Paid ${agentName.toUpperCase()}`;
  return base.length > 140 ? base.slice(0, 140) : base;
}

function getBalanceTone(val: number, isRandMode: boolean): 'owed' | 'credit' | 'settled' {
  const safe = cleanZero(val);
  if (safe === 0) return 'settled';
  if (isRandMode) {
    // Tariq mode: positive = we owe agent (red), negative = agent owes us / our money (green)
    return safe > 0 ? 'owed' : 'credit';
  }
  // JOE mode: negative = we owe agent (red), positive = agent owes us / our money (green)
  return safe < 0 ? 'owed' : 'credit';
}

function balanceColorClass(val: number, isRandMode: boolean): string {
  const tone = getBalanceTone(val, isRandMode);
  if (tone === 'owed') return 'text-red-700';
  if (tone === 'credit') return 'text-emerald-700';
  return 'text-slate-700';
}

function balanceLabel(val: number, isRandMode: boolean, agentName: string): string {
  const tone = getBalanceTone(val, isRandMode);
  if (tone === 'owed') return `We owe ${agentName} (${agentName}'s money)`;
  if (tone === 'credit') return `${agentName} owes us (our money)`;
  return 'Settled';
}

function resolveRowCurrency(row: RmbLedgerEntryDoc): RmbForeignCurrency {
  if (row.foreignCurrency === 'PKR') return 'PKR';
  if ((row.pkrAmount || 0) > 0 && !(row.rmbIn > 0)) return 'PKR';
  return 'RMB';
}

export function RmbExchangeView({
  isActualOwner,
  canEdit = true,
  canEditDailySheet = false,
  stores = [],
  dailyRows = [],
  dailySummaries = [],
  entries,
  savedAgents,
  suppliers,
  ownerId,
  defaultYear,
  onRefresh,
  onRequestConfirm,
  onNotice,
}: RmbExchangeViewProps) {
  const [selectedAgent, setSelectedAgent] = useState<string>('JOE');
  const [search, setSearch] = useState('');
  const [newAgentInput, setNewAgentInput] = useState('');
  const [newAgentFormat, setNewAgentFormat] = useState<RmbSheetFormat>('rand_balance');
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [addingAgent, setAddingAgent] = useState(false);
  const [savingFormat, setSavingFormat] = useState(false);

  // Entry modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRow, setEditingRow] = useState<RmbLedgerEntryDoc | null>(null);
  const [entryType, setEntryType] = useState<RmbEntryType>('deposit');
  const [foreignCurrency, setForeignCurrency] = useState<RmbForeignCurrency>('RMB');
  const [dateIso, setDateIso] = useState(`${defaultYear || 2027}-01-01`);
  const [description, setDescription] = useState('');
  const [randAmount, setRandAmount] = useState('');
  const [exchangeRate, setExchangeRate] = useState('');
  const [rmbIn, setRmbIn] = useState('');
  const [pkrAmount, setPkrAmount] = useState('');
  const [takenRmb, setTakenRmb] = useState('');
  const [takeFromCoh, setTakeFromCoh] = useState(false);
  const [sourceStoreId, setSourceStoreId] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const savedAgentByName = useMemo(() => {
    const map = new Map<string, RmbAgentDoc>();
    savedAgents.forEach((a) => {
      if (a.name) map.set(a.name.toUpperCase(), a);
    });
    return map;
  }, [savedAgents]);

  const agents = useMemo(() => {
    const set = new Set<string>(DEFAULT_BUILT_IN_AGENTS);
    savedAgents.forEach((a) => {
      if (a.name) set.add(a.name.toUpperCase());
    });
    entries.forEach((e) => {
      if (e.agentName) set.add(e.agentName.toUpperCase());
    });
    return Array.from(set).sort();
  }, [savedAgents, entries]);

  const activeAgentDoc = savedAgentByName.get(selectedAgent.toUpperCase());
  const activeFormat: RmbSheetFormat = resolveRmbSheetFormat(
    selectedAgent,
    activeAgentDoc?.sheetFormat
  );
  const isRandMode = activeFormat === 'rand_balance';

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.active !== false),
    [suppliers]
  );

  const activeStores = useMemo(
    () => stores.filter((s) => s.active !== false),
    [stores]
  );

  const selectedMonthKey = useMemo(
    () => (dateIso && /^\d{4}-\d{2}/.test(dateIso) ? dateIso.slice(0, 7) : `${defaultYear || 2027}-01`),
    [dateIso, defaultYear]
  );

  const storeCohById = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of activeStores) {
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
  }, [activeStores, dailySummaries, dailyRows, selectedMonthKey]);

  const rowsWithBalance = useMemo(() => {
    const order = (t: RmbEntryType) => (t === 'opening' ? 0 : 1);
    const agentRows = entries
      .filter((e) => e.agentName.toUpperCase() === selectedAgent.toUpperCase())
      .sort(
        (a, b) =>
          a.dateIso.localeCompare(b.dateIso) ||
          order(a.entryType) - order(b.entryType) ||
          (a.entryTime || '').localeCompare(b.entryTime || '')
      );

    let balance = 0;
    return agentRows.map((row) => {
      if (isRandMode) {
        if (row.entryType === 'opening' || row.entryType === 'deposit') {
          balance += row.randAmount;
        } else {
          balance -= row.randAmount;
        }
      } else {
        balance = balance + row.rmbIn - row.takenRmb;
      }
      return {
        ...row,
        rowCurrency: resolveRowCurrency(row),
        runningBalance: balance,
      };
    });
  }, [entries, selectedAgent, isRandMode]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rowsWithBalance;
    return rowsWithBalance.filter((r) =>
      [r.dateIso, r.description, r.sourceStoreName || '', r.notes, r.entryType, r.rowCurrency]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [rowsWithBalance, search]);

  const openingBalanceDisplay = useMemo(() => {
    if (!isRandMode) return 0;
    return rowsWithBalance
      .filter((r) => r.entryType === 'opening')
      .reduce((sum, r) => sum + r.randAmount, 0);
  }, [rowsWithBalance, isRandMode]);

  const tableRows = useMemo(() => {
    if (!isRandMode) return visibleRows;
    return visibleRows.filter((r) => r.entryType !== 'opening' || search.trim().length > 0);
  }, [visibleRows, isRandMode, search]);

  const summary = useMemo(() => {
    let totalRand = 0;
    let totalPaymentsRand = 0;
    let totalRmbIn = 0;
    let totalPkrIn = 0;
    let totalTaken = 0;
    let weightedJoeRateSum = 0;
    let joeRandWithRate = 0;
    let tariqRmbWithRate = 0;
    let tariqRmbRand = 0;
    let tariqPkrWithRate = 0;
    let tariqPkrRand = 0;

    for (const r of rowsWithBalance) {
      if (isRandMode) {
        if (r.entryType === 'deposit') {
          totalRand += r.randAmount;
          if (r.rowCurrency === 'PKR') {
            const pkrVal = r.pkrAmount || 0;
            totalPkrIn += pkrVal;
            if (pkrVal > 0 && r.randAmount > 0) {
              tariqPkrWithRate += pkrVal;
              tariqPkrRand += r.randAmount;
            }
          } else {
            totalRmbIn += r.rmbIn;
            if (r.rmbIn > 0 && r.randAmount > 0) {
              tariqRmbWithRate += r.rmbIn;
              tariqRmbRand += r.randAmount;
            }
          }
        } else if (r.entryType === 'payout') {
          totalPaymentsRand += r.randAmount;
        }
      } else {
        totalRand += r.randAmount;
        if (r.entryType !== 'opening') {
          totalRmbIn += r.rmbIn;
        }
        totalTaken += r.takenRmb;
        if (r.randAmount > 0 && r.exchangeRate > 0) {
          weightedJoeRateSum += r.randAmount * r.exchangeRate;
          joeRandWithRate += r.randAmount;
        }
      }
    }

    const closingBalance =
      rowsWithBalance.length > 0
        ? rowsWithBalance[rowsWithBalance.length - 1].runningBalance
        : 0;

    return {
      totalRand,
      totalPaymentsRand,
      totalRmbIn,
      totalPkrIn,
      totalTaken,
      closingBalance,
      avgRmbRate: isRandMode
        ? tariqRmbRand > 0
          ? tariqRmbWithRate / tariqRmbRand
          : 0
        : joeRandWithRate > 0
        ? weightedJoeRateSum / joeRandWithRate
        : 0,
      avgPkrRate: tariqPkrRand > 0 ? tariqPkrWithRate / tariqPkrRand : 0,
    };
  }, [rowsWithBalance, isRandMode]);

  const openModal = (type: RmbEntryType, currency: RmbForeignCurrency = 'RMB') => {
    setEditingId(null);
    setEditingRow(null);
    setEntryType(type);
    setForeignCurrency(currency);
    const today = new Date().toISOString().slice(0, 10);
    setDateIso(today);
    setDescription(
      type === 'opening'
        ? isRandMode
          ? `Balance as from ${defaultYear || 2026}`
          : 'Opening Balance'
        : ''
    );
    setRandAmount('');
    setExchangeRate('');
    setRmbIn('');
    setPkrAmount('');
    setTakenRmb('');
    setTakeFromCoh(false);
    setSourceStoreId(activeStores[0]?.id || '');
    setNotes('');
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (row: RmbLedgerEntryDoc) => {
    const resolvedCur = resolveRowCurrency(row);
    setEditingId(row.id);
    setEditingRow(row);
    setEntryType(row.entryType);
    setForeignCurrency(resolvedCur);
    setDateIso(row.dateIso);
    setDescription(row.description);
    setRandAmount(row.randAmount ? String(row.randAmount) : '');
    setExchangeRate(row.exchangeRate ? String(row.exchangeRate) : '');
    setRmbIn(row.rmbIn ? String(row.rmbIn) : '');
    setPkrAmount(row.pkrAmount ? String(row.pkrAmount) : '');
    setTakenRmb(row.takenRmb ? String(row.takenRmb) : '');
    const wasLinked = Boolean(row.sourceStoreId && (row.linkedCashOutAmount || 0) > 0);
    setTakeFromCoh(wasLinked);
    setSourceStoreId(row.sourceStoreId || activeStores[0]?.id || '');
    setNotes(row.notes || '');
    setError(null);
    setModalOpen(true);
  };

  const handleJoeRandOrRateChange = (nextRand: string, nextRate: string) => {
    setRandAmount(nextRand);
    setExchangeRate(nextRate);
    const r = Number(nextRand) || 0;
    const rate = Number(nextRate) || 0;
    if (r > 0 && rate > 0) {
      setRmbIn((r * rate).toFixed(2));
    }
  };

  const handleTariqForeignOrRateChange = (
    currency: RmbForeignCurrency,
    nextForeign: string,
    nextRate: string
  ) => {
    if (currency === 'PKR') {
      setPkrAmount(nextForeign);
    } else {
      setRmbIn(nextForeign);
    }
    setExchangeRate(nextRate);
    const amt = Number(nextForeign) || 0;
    const rate = Number(nextRate) || 0;
    if (amt > 0 && rate > 0) {
      setRandAmount((amt / rate).toFixed(2));
    }
  };

  const handleSwitchCurrency = (nextCur: RmbForeignCurrency) => {
    if (nextCur === foreignCurrency) return;
    setForeignCurrency(nextCur);
    const currentAmt = nextCur === 'PKR' ? rmbIn : pkrAmount;
    if (nextCur === 'PKR') {
      setPkrAmount(currentAmt);
      setRmbIn('');
    } else {
      setRmbIn(currentAmt);
      setPkrAmount('');
    }
    const amt = Number(currentAmt) || 0;
    const rate = Number(exchangeRate) || 0;
    if (amt > 0 && rate > 0) {
      setRandAmount((amt / rate).toFixed(2));
    }
  };

  const handleSwitchFormat = async (nextFormat: RmbSheetFormat) => {
    if (nextFormat === activeFormat) return;
    setSavingFormat(true);
    try {
      if (activeAgentDoc) {
        await updateRmbAgentFormat(activeAgentDoc.id, nextFormat);
      } else {
        await createRmbAgent({
          ownerId,
          name: selectedAgent.toUpperCase(),
          sheetFormat: nextFormat,
        });
      }
      await onRefresh();
      onNotice(
        `Switched ${selectedAgent} to ${
          nextFormat === 'rand_balance'
            ? 'Tariq format (RMB / PKR → Money Taken Rand)'
            : 'JOE format (Rand × Rate → RMB)'
        }.`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to update sheet format.');
    } finally {
      setSavingFormat(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let randNum = 0;
      let rateNum = 0;
      let rmbInNum = 0;
      let pkrNum = 0;
      let takenNum = 0;
      let savedCurrency: RmbForeignCurrency = 'RMB';

      if (isRandMode) {
        if (entryType === 'deposit') {
          savedCurrency = foreignCurrency;
          rateNum = Number(exchangeRate) || 0;
          if (foreignCurrency === 'PKR') {
            pkrNum = Number(pkrAmount) || 0;
            randNum =
              Number(randAmount) || (pkrNum > 0 && rateNum > 0 ? pkrNum / rateNum : 0);
          } else {
            rmbInNum = Number(rmbIn) || 0;
            randNum =
              Number(randAmount) || (rmbInNum > 0 && rateNum > 0 ? rmbInNum / rateNum : 0);
          }
        } else {
          randNum = Number(randAmount) || 0;
        }
      } else {
        randNum = entryType === 'deposit' ? Number(randAmount) || 0 : 0;
        rateNum = entryType === 'deposit' ? Number(exchangeRate) || 0 : 0;
        rmbInNum =
          entryType === 'payout'
            ? 0
            : Number(rmbIn) || (randNum > 0 && rateNum > 0 ? randNum * rateNum : 0);
        takenNum = entryType === 'payout' ? Number(takenRmb) || 0 : 0;
      }

      const isAgentPayment =
        (isRandMode && entryType === 'payout') || (!isRandMode && entryType === 'deposit');
      const wantsCohDeduction = isAgentPayment && takeFromCoh && canEditDailySheet;
      const chosenStore = wantsCohDeduction
        ? activeStores.find((s) => s.id === sourceStoreId) || null
        : null;

      if (wantsCohDeduction) {
        if (!chosenStore) {
          setError('Select which shop COH the payment was taken from.');
          setSaving(false);
          return;
        }
        if (randNum <= 0) {
          setError('Enter a valid Rand payment amount greater than 0.');
          setSaving(false);
          return;
        }
      }

      const oldLinkedId = editingRow?.linkedDailySheetId || '';
      const oldLinkedAmt = editingRow?.linkedCashOutAmount || 0;
      const oldRemarkTag = editingRow
        ? buildAgentCashOutTag(editingRow.agentName, editingRow.description)
        : '';
      const newRemarkTag = buildAgentCashOutTag(selectedAgent, description);
      const matchingRow = chosenStore
        ? dailyRows.find((r) => r.storeId === chosenStore.id && r.dateIso === dateIso)
        : undefined;

      const cohLink =
        wantsCohDeduction || (oldLinkedId && oldLinkedAmt > 0)
          ? await syncAgentPaymentDailySheetCashOut({
              oldDailySheetId: oldLinkedId,
              oldAmount: oldLinkedAmt,
              oldRemarkTag,
              targetStore: chosenStore,
              targetDateIso: dateIso,
              targetAmount: chosenStore ? randNum : 0,
              targetRemarkTag: newRemarkTag,
              existingTargetRowId: matchingRow?.id,
              ownerId,
            })
          : {
              sourceStoreId: '',
              sourceStoreName: '',
              linkedDailySheetId: '',
              linkedCashOutAmount: 0,
            };

      await saveRmbLedgerEntry({
        id: editingId || undefined,
        ownerId,
        agentName: selectedAgent.toUpperCase(),
        dateIso,
        entryTime: '',
        entryType,
        foreignCurrency: savedCurrency,
        description,
        randAmount: randNum,
        exchangeRate: rateNum,
        rmbIn: rmbInNum,
        pkrAmount: pkrNum,
        takenRmb: takenNum,
        sourceStoreId: cohLink.sourceStoreId,
        sourceStoreName: cohLink.sourceStoreName,
        linkedDailySheetId: cohLink.linkedDailySheetId,
        linkedCashOutAmount: cohLink.linkedCashOutAmount,
        notes,
      });
      setModalOpen(false);
      await onRefresh();
      const cohSuffix = cohLink.sourceStoreName
        ? ` Deducted ${fmtZar(cohLink.linkedCashOutAmount)} from ${cohLink.sourceStoreName} Cash Out.`
        : '';
      if (isRandMode) {
        onNotice(
          entryType === 'payout'
            ? `Recorded payment (${fmtZar(randNum)}) for ${selectedAgent}.${cohSuffix}`
            : entryType === 'opening'
            ? `Saved opening balance (${fmtZar(randNum)}) for ${selectedAgent}.`
            : `Recorded Money Taken — ${savedCurrency} (${fmtZar(randNum)}) for ${selectedAgent}.`
        );
      } else {
        onNotice(
          entryType === 'payout'
            ? `Recorded supplier payout (${fmtRmb(takenNum)}) via ${selectedAgent}.`
            : `Saved ${entryType} for ${selectedAgent}.${cohSuffix}`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (row: RmbLedgerEntryDoc) => {
    const cur = resolveRowCurrency(row);
    const hasCohLink = Boolean(row.linkedDailySheetId && (row.linkedCashOutAmount || 0) > 0);
    onRequestConfirm({
      title: `Delete ${isRandMode ? 'statement' : 'RMB ledger'} entry?`,
      description: `Removes "${row.description}" (${row.dateIso}) from ${row.agentName}.${
        hasCohLink && row.sourceStoreName
          ? ` Also restores ${fmtZar(row.linkedCashOutAmount || 0)} to ${row.sourceStoreName}'s Cash Out.`
          : ''
      }`,
      details: isRandMode
        ? [
            {
              label: cur === 'PKR' ? 'PKR' : 'RMB',
              value:
                cur === 'PKR'
                  ? row.pkrAmount
                    ? fmtPkr(row.pkrAmount)
                    : '—'
                  : row.rmbIn
                  ? fmtRmb(row.rmbIn)
                  : '—',
            },
            {
              label: row.entryType === 'payout' ? 'Payment' : 'Money Taken',
              value: row.randAmount ? fmtZar(row.randAmount) : '—',
            },
            ...(hasCohLink && row.sourceStoreName
              ? [{ label: 'Linked Shop COH', value: `${row.sourceStoreName} (${fmtZar(row.linkedCashOutAmount || 0)})` }]
              : []),
          ]
        : [
            { label: 'RMB In', value: fmtRmb(row.rmbIn) },
            { label: 'Taken RMB', value: fmtRmb(row.takenRmb) },
            ...(hasCohLink && row.sourceStoreName
              ? [{ label: 'Linked Shop COH', value: `${row.sourceStoreName} (${fmtZar(row.linkedCashOutAmount || 0)})` }]
              : []),
          ],
      confirmLabel: 'Delete Entry',
      destructive: true,
      onConfirm: async () => {
        if (hasCohLink) {
          await syncAgentPaymentDailySheetCashOut({
            oldDailySheetId: row.linkedDailySheetId,
            oldAmount: row.linkedCashOutAmount || 0,
            oldRemarkTag: buildAgentCashOutTag(row.agentName, row.description),
            targetStore: null,
            targetDateIso: row.dateIso,
            targetAmount: 0,
            targetRemarkTag: '',
            ownerId,
          });
        }
        await deleteRmbLedgerEntry(row.id);
        await onRefresh();
        onNotice(
          hasCohLink && row.sourceStoreName
            ? `Deleted entry and reversed ${fmtZar(row.linkedCashOutAmount || 0)} from ${row.sourceStoreName} Cash Out.`
            : 'Deleted ledger entry.'
        );
      },
    });
  };

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newAgentInput.trim().toUpperCase();
    if (!cleaned) {
      setShowAddAgent(false);
      return;
    }
    setAddingAgent(true);
    try {
      const saved = await createRmbAgent({
        ownerId,
        name: cleaned,
        sheetFormat: newAgentFormat,
      });
      await onRefresh();
      setSelectedAgent(saved.name);
      setNewAgentInput('');
      setShowAddAgent(false);
      onNotice(
        `Added exchange agent "${saved.name}" (${
          saved.sheetFormat === 'rand_balance' ? 'Tariq · Money Taken Rand' : 'JOE · RMB'
        }).`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save agent.');
    } finally {
      setAddingAgent(false);
    }
  };

  const handleDeleteAgent = (agentName: string) => {
    const docRecord = savedAgentByName.get(agentName.toUpperCase());
    if (!docRecord) return;
    const agentEntries = entries.filter(
      (e) => e.agentName.toUpperCase() === agentName.toUpperCase()
    );
    const agentFormat = resolveRmbSheetFormat(agentName, docRecord.sheetFormat);
    const agentIsRandMode = agentFormat === 'rand_balance';

    onRequestConfirm({
      title: `Remove agent "${agentName}"?`,
      description:
        agentEntries.length > 0
          ? `This agent has ${agentEntries.length} recorded transaction${
              agentEntries.length === 1 ? '' : 's'
            }. You must back up the full statement to Excel before removing this agent tab.`
          : 'Removes this agent tab from your saved list. Any existing ledger entries for this agent are preserved.',
      details: [
        { label: 'Agent', value: agentName },
        ...(agentEntries.length > 0
          ? [
              { label: 'Recorded Entries', value: String(agentEntries.length) },
              {
                label: 'Format',
                value: agentIsRandMode ? 'Rand Balance (RMB/PKR → Rand)' : 'RMB Balance (¥)',
              },
            ]
          : []),
      ],
      confirmLabel: 'Remove Agent',
      destructive: true,
      requireConfirmText: agentName,
      ...(agentEntries.length > 0
        ? {
            requireBackup: {
              label: `Back Up ${agentName} Statement (.xlsx)`,
              recordCount: agentEntries.length,
              helperText: `Downloads all ${agentEntries.length} entries and running balances for ${agentName} before removal is unlocked.`,
              onDownloadBackup: () => {
                exportAgentBackupExcel({
                  agentName,
                  isRandMode: agentIsRandMode,
                  entries: agentEntries,
                });
              },
            },
          }
        : {}),
      onConfirm: async () => {
        await deleteRmbAgent(docRecord.id);
        await onRefresh();
        if (selectedAgent.toUpperCase() === agentName.toUpperCase()) {
          setSelectedAgent('JOE');
        }
        onNotice(`Removed agent "${agentName}".`);
      },
    });
  };

  const exportCsv = () => {
    const headers = isRandMode
      ? ['Date', 'Description', 'RMB', 'PKR', 'Rate', 'Money Taken', 'Payment', 'Balance', 'Notes']
      : [
          'Date',
          'Description',
          'Rand',
          'Rate',
          'RMB',
          'Taken RMB',
          `RMB With ${selectedAgent}`,
          'Notes',
        ];
    const data = rowsWithBalance.map((r) =>
      isRandMode
        ? [
            r.dateIso,
            r.description,
            r.entryType === 'deposit' && r.rowCurrency === 'RMB' && r.rmbIn
              ? r.rmbIn.toFixed(2)
              : '',
            r.entryType === 'deposit' && r.rowCurrency === 'PKR' && r.pkrAmount
              ? r.pkrAmount.toFixed(2)
              : '',
            r.entryType === 'deposit' && r.exchangeRate ? r.exchangeRate.toString() : '',
            r.entryType === 'deposit' && r.randAmount ? r.randAmount.toFixed(2) : '',
            r.entryType === 'payout' && r.randAmount ? r.randAmount.toFixed(2) : '',
            cleanZero(r.runningBalance).toFixed(2),
            r.notes,
          ]
        : [
            r.dateIso,
            r.description,
            r.randAmount ? r.randAmount.toFixed(2) : '',
            r.exchangeRate ? r.exchangeRate.toString() : '',
            r.rmbIn.toFixed(2),
            r.takenRmb ? r.takenRmb.toFixed(2) : '',
            cleanZero(r.runningBalance).toFixed(2),
            r.notes,
          ]
    );
    const csv = [headers, ...data]
      .map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rand-rmb-${selectedAgent.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportExcel = () => {
    const headers = isRandMode
      ? [
          'Date',
          'Description',
          'RMB (¥)',
          'PKR (Rs)',
          'Rate',
          'Money Taken (R)',
          'Payment (R)',
          'Balance (R)',
          'Notes',
        ]
      : [
          'Date',
          'Description / Supplier',
          'Rand (R)',
          'Rate',
          'RMB In (¥)',
          'Taken RMB (¥)',
          `RMB With ${selectedAgent} (¥)`,
          'Notes',
        ];
    const rows = rowsWithBalance.map((r) =>
      isRandMode
        ? [
            r.dateIso,
            r.description,
            r.entryType === 'deposit' && r.rowCurrency === 'RMB' && r.rmbIn
              ? Number(r.rmbIn.toFixed(2))
              : '',
            r.entryType === 'deposit' && r.rowCurrency === 'PKR' && r.pkrAmount
              ? Number(r.pkrAmount.toFixed(2))
              : '',
            r.entryType === 'deposit' && r.exchangeRate ? r.exchangeRate : '',
            r.entryType === 'deposit' && r.randAmount ? Number(r.randAmount.toFixed(2)) : '',
            r.entryType === 'payout' && r.randAmount ? Number(r.randAmount.toFixed(2)) : '',
            Number(cleanZero(r.runningBalance).toFixed(2)),
            r.notes,
          ]
        : [
            r.dateIso,
            r.description,
            r.randAmount ? Number(r.randAmount.toFixed(2)) : '',
            r.exchangeRate || '',
            Number(r.rmbIn.toFixed(2)),
            r.takenRmb ? Number(r.takenRmb.toFixed(2)) : '',
            Number(cleanZero(r.runningBalance).toFixed(2)),
            r.notes,
          ]
    );
    exportToExcel(`rand-rmb-${selectedAgent.toLowerCase()}`, [
      { name: `Statement - ${selectedAgent}`, headers, rows },
    ]);
  };

  const exportPdf = () => {
    const pdfFooterRule = `Red = We owe ${selectedAgent} (${selectedAgent}'s money) · Green = ${selectedAgent} owes us (our money).`;
    if (isRandMode) {
      const headers = ['Date', 'Description', 'RMB', 'PKR', 'Rate', 'Money Taken', 'Payment', 'Balance'];
      const rows = rowsWithBalance.map((r) => [
        r.dateIso,
        r.description,
        r.entryType === 'deposit' && r.rowCurrency === 'RMB' && r.rmbIn ? fmtRmb(r.rmbIn) : '—',
        r.entryType === 'deposit' && r.rowCurrency === 'PKR' && r.pkrAmount
          ? fmtPkr(r.pkrAmount)
          : '—',
        r.entryType === 'deposit' && r.exchangeRate ? String(r.exchangeRate) : '—',
        r.entryType === 'deposit' && r.randAmount ? fmtZar(r.randAmount) : '—',
        r.entryType === 'payout' && r.randAmount ? fmtZar(r.randAmount) : '—',
        fmtZar(r.runningBalance),
      ]);
      exportToPdf({
        filenameBase: `rand-rmb-${selectedAgent.toLowerCase()}`,
        title: `Rand ↔ RMB / PKR Statement — ${selectedAgent}`,
        subtitle: `Balance as from ${defaultYear || 2026} · RMB & PKR taken converted to Rand (Money Taken = Amount ÷ Rate) & Rand payments`,
        summary: [
          { label: 'Total RMB Taken', value: fmtRmb(summary.totalRmbIn) },
          { label: 'Total PKR Taken', value: fmtPkr(summary.totalPkrIn) },
          { label: 'Total Money Taken', value: fmtZar(summary.totalRand) },
          { label: 'Total Payments', value: fmtZar(summary.totalPaymentsRand) },
          { label: 'Closing Balance', value: fmtZar(summary.closingBalance) },
        ],
        headers,
        rows,
        cellTextColor: (rowIdx, colIdx) => {
          if (colIdx !== 7) return null;
          const tone = getBalanceTone(rowsWithBalance[rowIdx]?.runningBalance ?? 0, true);
          if (tone === 'owed') return [185, 28, 28];
          if (tone === 'credit') return [4, 120, 87];
          return null;
        },
        footerNote: pdfFooterRule,
      });
      return;
    }

    const headers = [
      'Date',
      'Description / Supplier',
      'Rand',
      'Rate',
      'RMB In',
      'Taken RMB',
      `With ${selectedAgent}`,
    ];
    const rows = rowsWithBalance.map((r) => [
      r.dateIso,
      r.description,
      r.randAmount ? fmtZar(r.randAmount) : '—',
      r.exchangeRate ? String(r.exchangeRate) : '—',
      r.rmbIn ? fmtRmb(r.rmbIn) : '¥0.00',
      r.takenRmb ? fmtRmb(r.takenRmb) : '—',
      fmtRmb(r.runningBalance),
    ]);
    exportToPdf({
      filenameBase: `rand-rmb-${selectedAgent.toLowerCase()}`,
      title: `Rand ↔ RMB Statement — ${selectedAgent}`,
      subtitle: 'South African Rand transfers, exchange rates, RMB credits & supplier payouts',
      summary: [
        { label: 'Total Rand Sent', value: fmtZar(summary.totalRand) },
        { label: 'Avg Rate', value: summary.avgRmbRate ? summary.avgRmbRate.toFixed(4) : '—' },
        { label: 'Total RMB Added', value: fmtRmb(summary.totalRmbIn) },
        { label: 'Taken by Suppliers', value: fmtRmb(summary.totalTaken) },
        { label: `Balance With ${selectedAgent}`, value: fmtRmb(summary.closingBalance) },
      ],
      headers,
      rows,
      cellTextColor: (rowIdx, colIdx) => {
        if (colIdx !== 6) return null;
        const tone = getBalanceTone(rowsWithBalance[rowIdx]?.runningBalance ?? 0, false);
        if (tone === 'owed') return [185, 28, 28];
        if (tone === 'credit') return [4, 120, 87];
        return null;
      },
      footerNote: pdfFooterRule,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
            Rand ↔ RMB Supplier Payments
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {isRandMode
              ? 'Tariq format: Give Rand, take RMB (¥) or PKR (Rs) — Money Taken = Amount ÷ Rate — with running Rand balance'
              : 'JOE format: South African Rand (R) transfers, exchange rates, RMB credits & supplier payouts in China (¥)'}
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
              onClick={() => openModal('deposit', 'RMB')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {isRandMode ? 'Money Taken (RMB / PKR)' : 'Rand → RMB Transfer'}
            </button>
            <button
              type="button"
              onClick={() => openModal('payout')}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {isRandMode ? 'Payment (Rand)' : 'Supplier Payout (RMB)'}
            </button>
          </div>
        )}
      </div>

      {/* Agent Switcher + Format + Note */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {agents.map((ag) => {
            const docRecord = savedAgentByName.get(ag.toUpperCase());
            const agFmt = resolveRmbSheetFormat(ag, docRecord?.sheetFormat);
            const isDeletable =
              isActualOwner &&
              !DEFAULT_BUILT_IN_AGENTS.includes(ag) &&
              Boolean(docRecord);
            return (
              <div
                key={ag}
                className={`inline-flex items-center rounded-md border ${
                  selectedAgent === ag
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedAgent(ag)}
                  className="px-3.5 py-1.5 text-xs font-semibold cursor-pointer flex items-center gap-1.5"
                >
                  <span>{ag}</span>
                  <span
                    className={`text-[10px] font-normal ${
                      selectedAgent === ag ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {agFmt === 'rand_balance' ? 'R / ¥ / Rs' : '¥'}
                  </span>
                </button>
                {isDeletable && (
                  <button
                    type="button"
                    onClick={() => handleDeleteAgent(ag)}
                    className={`pr-2 py-1.5 cursor-pointer ${
                      selectedAgent === ag
                        ? 'text-slate-300 hover:text-white'
                        : 'text-slate-400 hover:text-red-600'
                    }`}
                    title={`Remove ${ag}`}
                    aria-label={`Remove agent ${ag}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
          {canEdit &&
            (showAddAgent ? (
              <form onSubmit={handleAddAgent} className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={newAgentInput}
                  onChange={(e) => setNewAgentInput(e.target.value)}
                  placeholder="Agent name"
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded-md w-28"
                  autoFocus
                />
                <DropdownSelect
                  value={newAgentFormat}
                  ariaLabel="New agent sheet format"
                  onChange={(val) => setNewAgentFormat(val as RmbSheetFormat)}
                  options={[
                    { value: 'rand_balance', label: 'Tariq (Money Taken · RMB/PKR)' },
                    { value: 'rmb_balance', label: 'JOE (RMB ¥)' },
                  ]}
                  className="px-2 py-1 text-xs text-slate-800"
                />
                <button
                  type="submit"
                  disabled={addingAgent}
                  className="px-2.5 py-1 text-xs font-semibold bg-teal-700 text-white rounded-md cursor-pointer disabled:opacity-60"
                >
                  {addingAgent ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddAgent(false);
                    setNewAgentInput('');
                  }}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Cancel"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setShowAddAgent(true)}
                className="px-2.5 py-1.5 text-xs font-medium text-teal-800 border border-dashed border-teal-400 rounded-md hover:bg-teal-50 cursor-pointer"
              >
                + Add Agent
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <DropdownSelect
              value={activeFormat}
              ariaLabel="Sheet format"
              disabled={savingFormat}
              onChange={(val) => handleSwitchFormat(val as RmbSheetFormat)}
              options={[
                { value: 'rmb_balance', label: 'Format: JOE (RMB ¥)' },
                { value: 'rand_balance', label: 'Format: Tariq (Money Taken · RMB/PKR)' },
              ]}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700"
            />
          )}
          <p className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-md">
            <span className="text-red-700 font-semibold">Red</span> = we owe {selectedAgent} ({selectedAgent}&apos;s money)
            {' · '}
            <span className="text-emerald-700 font-semibold">Green</span> = {selectedAgent} owes us (our money)
          </p>
        </div>
      </div>

      {/* KPI Strip */}
      {isRandMode ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Total RMB Taken</p>
            <p className="mt-1 font-mono text-lg font-semibold text-blue-800 tabular-nums">
              {fmtRmb(summary.totalRmbIn)}
            </p>
            <p className="text-[11px] text-slate-500">
              Avg rate: {summary.avgRmbRate ? summary.avgRmbRate.toFixed(4) : '—'}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Total PKR Taken</p>
            <p className="mt-1 font-mono text-lg font-semibold text-emerald-800 tabular-nums">
              {fmtPkr(summary.totalPkrIn)}
            </p>
            <p className="text-[11px] text-slate-500">
              Avg rate: {summary.avgPkrRate ? summary.avgPkrRate.toFixed(4) : '—'}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Total Money Taken</p>
            <p className="mt-1 font-mono text-lg font-semibold text-amber-700 tabular-nums">
              {fmtZar(summary.totalRand)}
            </p>
            <p className="text-[11px] text-slate-500">Combined Rand value</p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Total Payments</p>
            <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {fmtZar(summary.totalPaymentsRand)}
            </p>
            <p className="text-[11px] text-slate-500">Rand paid out</p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Balance</p>
            <p
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${balanceColorClass(
                summary.closingBalance,
                true
              )}`}
            >
              {fmtZar(summary.closingBalance)}
            </p>
            <p className={`text-[11px] font-medium ${balanceColorClass(summary.closingBalance, true)}`}>
              {balanceLabel(summary.closingBalance, true, selectedAgent)}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Total Rand Sent</p>
            <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {fmtZar(summary.totalRand)}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Avg Exchange Rate</p>
            <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {summary.avgRmbRate ? summary.avgRmbRate.toFixed(4) : '—'}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Total RMB Added</p>
            <p className="mt-1 font-mono text-lg font-semibold text-blue-800 tabular-nums">
              {fmtRmb(summary.totalRmbIn)}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">Taken by Suppliers</p>
            <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {fmtRmb(summary.totalTaken)}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs font-medium text-slate-500">RMB With {selectedAgent}</p>
            <p
              className={`mt-1 font-mono text-lg font-bold tabular-nums ${balanceColorClass(
                summary.closingBalance,
                false
              )}`}
            >
              {fmtRmb(summary.closingBalance)}
            </p>
            <p className={`text-[11px] font-medium ${balanceColorClass(summary.closingBalance, false)}`}>
              {balanceLabel(summary.closingBalance, false, selectedAgent)}
            </p>
          </div>
        </div>
      )}

      {/* Filter & Export Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier, currency (RMB/PKR), EFT description, notes…"
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md"
          />
        </div>
        <button
          type="button"
          onClick={exportExcel}
          disabled={rowsWithBalance.length === 0}
          className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Excel (.xlsx)
        </button>
        <button
          type="button"
          onClick={exportPdf}
          disabled={rowsWithBalance.length === 0}
          className="px-3 py-1.5 text-xs font-medium text-rose-800 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <FileText className="w-3.5 h-3.5" />
          PDF
        </button>
        <button
          type="button"
          onClick={exportCsv}
          disabled={rowsWithBalance.length === 0}
          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" />
          CSV
        </button>
      </div>

      {/* Main Statement Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          {isRandMode ? (
            /* ===== Tariq Format: Date | Description | RMB | PKR | Rate | Money Taken | Payment | Balance ===== */
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-900 text-white text-left whitespace-nowrap">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3 text-right">RMB</th>
                  <th className="py-2.5 px-3 text-right bg-emerald-800 text-white">PKR</th>
                  <th className="py-2.5 px-3 text-right">Rate</th>
                  <th className="py-2.5 px-3 text-right bg-amber-400 text-slate-900 font-bold">
                    Money Taken
                  </th>
                  <th className="py-2.5 px-3 text-right">Payment</th>
                  <th className="py-2.5 px-4 text-right">Balance</th>
                  {canEdit && <th className="py-2.5 px-3 text-right no-print">Actions</th>}
                </tr>
                <tr className="border-b border-slate-300 bg-indigo-900 text-white text-[11px] font-medium whitespace-nowrap">
                  <td colSpan={2} className="py-1.5 px-4">
                    Balance as from {defaultYear || 2026} — Red: we owe {selectedAgent} · Green: {selectedAgent} owes us (our money)
                  </td>
                  <td className="py-1.5 px-3 text-right text-indigo-100">¥</td>
                  <td className="py-1.5 px-3 text-right bg-emerald-50 text-emerald-800 font-mono">
                    Rs
                  </td>
                  <td className="py-1.5 px-3 text-right text-indigo-100">Rate</td>
                  <td className="py-1.5 px-3 text-right bg-amber-50 text-slate-700 font-mono">
                    R (÷ Rate)
                  </td>
                  <td className="py-1.5 px-3 text-right bg-white text-slate-600 font-mono">R</td>
                  <td
                    className={`py-1.5 px-4 text-right bg-white font-mono font-semibold tabular-nums ${balanceColorClass(
                      openingBalanceDisplay,
                      true
                    )}`}
                  >
                    {fmtZar(openingBalanceDisplay)}
                  </td>
                  {canEdit && <td className="py-1.5 px-3 bg-white no-print" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {tableRows.length === 0 ? (
                  <tr>
                    <td colSpan={canEdit ? 9 : 8} className="py-12 text-center text-sm text-slate-500">
                      No entries for {selectedAgent} yet. Add an opening balance, Money Taken (RMB or PKR), or a Rand Payment.
                    </td>
                  </tr>
                ) : (
                  tableRows.map((row) => {
                    const isOrder = row.entryType === 'deposit';
                    const isPayment = row.entryType === 'payout';
                    const isPkr = isOrder && row.rowCurrency === 'PKR';
                    const isRmb = isOrder && row.rowCurrency === 'RMB';
                    return (
                      <tr
                        key={row.id}
                        className={`hover:bg-slate-50 ${
                          row.entryType === 'opening' ? 'bg-indigo-50/50 font-medium' : ''
                        }`}
                      >
                        <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                          {row.dateIso}
                        </td>
                        <td className="py-2.5 px-3 text-slate-900 font-medium">
                          {row.description}
                          {row.sourceStoreName && (row.linkedCashOutAmount || 0) > 0 && (
                            <span className="ml-2 text-[11px] font-normal text-teal-700">
                              From {row.sourceStoreName} COH
                            </span>
                          )}
                          {row.notes && (
                            <span className="ml-2 text-[11px] font-normal text-slate-400">
                              {row.notes}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-900 whitespace-nowrap">
                          {isRmb && row.rmbIn ? fmtRmb(row.rmbIn) : ''}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            isPkr && row.pkrAmount
                              ? 'bg-emerald-50/70 text-emerald-900 font-medium'
                              : ''
                          }`}
                        >
                          {isPkr && row.pkrAmount ? fmtPkr(row.pkrAmount) : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {isOrder && row.exchangeRate ? row.exchangeRate : ''}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            isOrder && row.randAmount
                              ? 'bg-amber-50/70 text-slate-900 font-medium'
                              : 'text-slate-300'
                          }`}
                        >
                          {isOrder && row.randAmount ? fmtZar(row.randAmount) : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {isPayment && row.randAmount ? fmtZar(row.randAmount) : ''}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${balanceColorClass(
                            row.runningBalance,
                            true
                          )}`}
                        >
                          {fmtZar(row.runningBalance)}
                        </td>
                        {canEdit && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap no-print">
                            <button
                              type="button"
                              onClick={() => openEditModal(row)}
                              className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                              title="Edit"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {isActualOwner && (
                              <button
                                type="button"
                                onClick={() => handleDelete(row)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer ml-1"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            /* ===== JOE PDF Format: Date | Description / Supplier | Rand | Rate | RMB | Taken RMB | RMB With {Agent} ===== */
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-sky-700 text-white text-left whitespace-nowrap">
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-3">Description / Supplier</th>
                  <th className="py-2.5 px-3 text-right">Rand</th>
                  <th className="py-2.5 px-3 text-right">Rate</th>
                  <th className="py-2.5 px-3 text-right">RMB</th>
                  <th className="py-2.5 px-3 text-right">Taken RMB</th>
                  <th className="py-2.5 px-4 text-right">RMB With {selectedAgent}</th>
                  {canEdit && <th className="py-2.5 px-3 text-right no-print">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tableRows.length === 0 ? (
                  <tr>
                    <td colSpan={canEdit ? 8 : 7} className="py-12 text-center text-sm text-slate-500">
                      No entries for {selectedAgent} yet. Add an opening balance, a Rand → RMB transfer, or a supplier payout.
                    </td>
                  </tr>
                ) : (
                  tableRows.map((row) => (
                    <tr
                      key={row.id}
                      className={`hover:bg-slate-50 ${
                        row.entryType === 'opening' ? 'bg-sky-50/60 font-medium' : ''
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {row.dateIso}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900 font-medium">
                        {row.description}
                        {row.sourceStoreName && (row.linkedCashOutAmount || 0) > 0 && (
                          <span className="ml-2 text-[11px] font-normal text-teal-700">
                            From {row.sourceStoreName} COH
                          </span>
                        )}
                        {row.notes && (
                          <span className="ml-2 text-[11px] font-normal text-slate-400">
                            {row.notes}
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          row.randAmount ? 'bg-amber-50/70 text-slate-900' : 'text-slate-300'
                        }`}
                      >
                        {row.randAmount ? fmtZar(row.randAmount) : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          row.exchangeRate ? 'bg-amber-50/70 text-slate-700' : 'text-slate-300'
                        }`}
                      >
                        {row.exchangeRate ? row.exchangeRate : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800 whitespace-nowrap">
                        {row.rmbIn ? fmtRmb(row.rmbIn) : '¥0.00'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {row.takenRmb ? fmtRmb(row.takenRmb) : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${balanceColorClass(
                          row.runningBalance,
                          false
                        )}`}
                      >
                        {fmtRmb(row.runningBalance)}
                      </td>
                      {canEdit && (
                        <td className="py-2.5 px-3 text-right whitespace-nowrap no-print">
                          <button
                            type="button"
                            onClick={() => openEditModal(row)}
                            className="p-1 text-slate-400 hover:text-teal-700 cursor-pointer"
                            title="Edit"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {isActualOwner && (
                            <button
                              type="button"
                              onClick={() => handleDelete(row)}
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer ml-1"
                              title="Delete"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display font-semibold text-base text-slate-900">
                {editingId ? 'Edit' : 'New'}{' '}
                {isRandMode
                  ? entryType === 'opening'
                    ? `Opening Balance (${selectedAgent})`
                    : entryType === 'deposit'
                    ? `Money Taken — ${foreignCurrency} (${selectedAgent})`
                    : `Payment in Rand (${selectedAgent})`
                  : entryType === 'opening'
                  ? `Opening Balance (${selectedAgent})`
                  : entryType === 'deposit'
                  ? `Rand → RMB Transfer (${selectedAgent})`
                  : `Supplier Payout — Taken RMB (${selectedAgent})`}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Type
                  </label>
                  <DropdownSelect
                    value={entryType}
                    ariaLabel="Entry type"
                    onChange={(val) => setEntryType(val as RmbEntryType)}
                    options={
                      isRandMode
                        ? [
                            { value: 'deposit', label: 'Money Taken (RMB / PKR)' },
                            { value: 'payout', label: 'Payment (Rand)' },
                            { value: 'opening', label: 'Opening Balance' },
                          ]
                        : [
                            { value: 'deposit', label: 'Rand → RMB Transfer' },
                            { value: 'payout', label: 'Supplier Payout (Taken RMB)' },
                            { value: 'opening', label: 'Opening Balance' },
                          ]
                    }
                    className="w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={dateIso}
                    onChange={(e) => setDateIso(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {/* Currency switcher for Tariq Money Taken entries */}
              {isRandMode && entryType === 'deposit' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Currency Taken
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSwitchCurrency('RMB')}
                      className={`px-3 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                        foreignCurrency === 'RMB'
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      RMB (¥ Chinese Yuan)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchCurrency('PKR')}
                      className={`px-3 py-2 text-xs font-semibold rounded-md border cursor-pointer ${
                        foreignCurrency === 'PKR'
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      PKR (Rs Pakistani Rupee)
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-700">
                  {isRandMode
                    ? entryType === 'deposit'
                      ? foreignCurrency === 'PKR'
                        ? 'Description (e.g. PKR recipient or transfer note)'
                        : 'Description / Supplier'
                      : entryType === 'payout'
                      ? 'Payment Description (e.g. EFT reference)'
                      : 'Description'
                    : entryType === 'payout'
                    ? 'Supplier Name'
                    : 'Description (e.g. EFT TO Aurelion Pty Ltd)'}
                </label>
                {((!isRandMode && entryType === 'payout') ||
                  (isRandMode && entryType === 'deposit' && foreignCurrency === 'RMB')) &&
                  activeSuppliers.length > 0 && (
                    <DropdownSelect
                      value={
                        activeSuppliers.some(
                          (s) => s.name.toLowerCase() === description.trim().toLowerCase()
                        )
                          ? activeSuppliers.find(
                              (s) => s.name.toLowerCase() === description.trim().toLowerCase()
                            )?.name || ''
                          : ''
                      }
                      ariaLabel="Pick saved supplier"
                      placeholder="Pick from saved suppliers (optional)"
                      onChange={(val) => {
                        if (val) setDescription(val);
                      }}
                      options={[
                        { value: '', label: '— Choose a saved supplier or type below —' },
                        ...activeSuppliers.map((s) => ({
                          value: s.name,
                          label: `${s.name} (${s.currency})`,
                        })),
                      ]}
                      className="w-full px-3 py-2 text-xs text-slate-800"
                    />
                  )}
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={
                    isRandMode
                      ? entryType === 'payout'
                        ? 'e.g. EFT reference or bank transfer'
                        : entryType === 'opening'
                        ? `Balance as from ${defaultYear || 2026}`
                        : foreignCurrency === 'PKR'
                        ? 'e.g. PKR taken / recipient name'
                        : 'Supplier / cargo / goods description'
                      : entryType === 'payout'
                      ? 'e.g. AMY LCD, TEENA YASIDO, DHE CARGO'
                      : 'e.g. Cash Dep to Aurelion Pty Ltd'
                  }
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              {/* Tariq mode fields */}
              {isRandMode && entryType === 'deposit' && (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {foreignCurrency === 'PKR' ? 'PKR (Rs)' : 'RMB (¥)'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={foreignCurrency === 'PKR' ? pkrAmount : rmbIn}
                      onChange={(e) =>
                        handleTariqForeignOrRateChange(
                          foreignCurrency,
                          e.target.value,
                          exchangeRate
                        )
                      }
                      placeholder="0.00"
                      required
                      className={`w-full px-3 py-2 text-sm font-mono border rounded-md ${
                        foreignCurrency === 'PKR'
                          ? 'border-emerald-300 bg-emerald-50/30'
                          : 'border-slate-300'
                      }`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Rate
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      value={exchangeRate}
                      onChange={(e) =>
                        handleTariqForeignOrRateChange(
                          foreignCurrency,
                          foreignCurrency === 'PKR' ? pkrAmount : rmbIn,
                          e.target.value
                        )
                      }
                      placeholder={foreignCurrency === 'PKR' ? 'e.g. 15.5' : 'e.g. 0.374'}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Money Taken (Rand)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={randAmount}
                      onChange={(e) => setRandAmount(e.target.value)}
                      placeholder={`${foreignCurrency} ÷ Rate`}
                      required
                      className="w-full px-3 py-2 text-sm font-mono border border-amber-300 bg-amber-50/40 rounded-md"
                    />
                  </div>
                </div>
              )}

              {isRandMode && entryType === 'payout' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payment Amount (Rand R)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={randAmount}
                    onChange={(e) => setRandAmount(e.target.value)}
                    placeholder="0.00"
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              )}

              {isRandMode && entryType === 'opening' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Opening Balance (Rand R — positive = we owe {selectedAgent}, negative = our money)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={randAmount}
                    onChange={(e) => setRandAmount(e.target.value)}
                    placeholder="0.00"
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              )}

              {/* JOE mode fields */}
              {!isRandMode && entryType === 'deposit' && (
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Rand (R)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={randAmount}
                      onChange={(e) => handleJoeRandOrRateChange(e.target.value, exchangeRate)}
                      placeholder="0.00"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Rate
                    </label>
                    <input
                      type="number"
                      step="0.0001"
                      value={exchangeRate}
                      onChange={(e) => handleJoeRandOrRateChange(randAmount, e.target.value)}
                      placeholder="e.g. 0.408"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      RMB (¥)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={rmbIn}
                      onChange={(e) => setRmbIn(e.target.value)}
                      placeholder="Auto / manual"
                      required
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              )}

              {!isRandMode && entryType === 'opening' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Opening RMB Balance (positive = our money, negative = we owe {selectedAgent})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={rmbIn}
                    onChange={(e) => setRmbIn(e.target.value)}
                    placeholder="e.g. 175224.68 or -409517.51"
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              )}

              {!isRandMode && entryType === 'payout' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Taken RMB (¥ paid to supplier)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={takenRmb}
                    onChange={(e) => setTakenRmb(e.target.value)}
                    placeholder="0.00"
                    required
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              )}

              {/* Shop COH deduction option when paying an agent in Rand */}
              {((isRandMode && entryType === 'payout') || (!isRandMode && entryType === 'deposit')) &&
                canEditDailySheet &&
                activeStores.length > 0 && (
                  <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-2.5">
                    <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={takeFromCoh}
                        onChange={(e) => {
                          setTakeFromCoh(e.target.checked);
                          if (e.target.checked && !sourceStoreId) {
                            setSourceStoreId(activeStores[0]?.id || '');
                          }
                        }}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="font-semibold">Taken from a shop&apos;s Cash on Hand (COH)</strong>
                        <span className="block text-[11px] text-slate-500 mt-0.5">
                          Automatically adds this Rand amount to the shop&apos;s Cash Out column on {dateIso} and deducts it from COH.
                        </span>
                      </span>
                    </label>
                    {takeFromCoh && (
                      <div className="space-y-1.5 pt-1">
                        <label className="block text-[11px] font-medium text-slate-700">
                          Select Shop / Store
                        </label>
                        <DropdownSelect
                          value={sourceStoreId}
                          ariaLabel="Source store COH"
                          onChange={(val) => setSourceStoreId(val)}
                          options={activeStores.map((s) => ({
                            value: s.id,
                            label: `${s.name} (COH: ${fmtZar(storeCohById.get(s.id) ?? 0)})`,
                          }))}
                          className="w-full px-3 py-2 text-xs text-slate-800 bg-white"
                        />
                        {sourceStoreId && (Number(randAmount) || 0) > 0 && (
                          (() => {
                            const chosen = activeStores.find((s) => s.id === sourceStoreId);
                            const currentCoh = storeCohById.get(sourceStoreId) ?? 0;
                            const oldSameStore =
                              editingRow &&
                              editingRow.sourceStoreId === sourceStoreId &&
                              editingRow.dateIso.slice(0, 7) === selectedMonthKey
                                ? editingRow.linkedCashOutAmount || 0
                                : 0;
                            const payAmt = Number(randAmount) || 0;
                            const projectedCoh = currentCoh + oldSameStore - payAmt;
                            return chosen ? (
                              <p className="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded px-2.5 py-1.5">
                                Adds <strong className="font-mono">{fmtZar(payAmt)}</strong> to {chosen.name}&apos;s Cash Out ({dateIso}). Projected {selectedMonthKey} COH:{' '}
                                <strong className={`font-mono ${projectedCoh < 0 ? 'text-red-700' : 'text-teal-900'}`}>
                                  {fmtZar(projectedCoh)}
                                </strong>
                              </p>
                            ) : null;
                          })()
                        )}
                      </div>
                    )}
                  </div>
                )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional reference or bank note"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              {error && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                  {error}
                </p>
              )}

              <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
