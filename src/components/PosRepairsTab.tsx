import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  History,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  Send,
  Smartphone,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { PendingConfirmation, StoreDoc, UserRole } from '../types/ledger';
import {
  POS_REPAIR_STATUSES,
  PosCustomModelDoc,
  PosCustomerDoc,
  PosRepairDoc,
  PosRepairStatus,
  REPAIR_FAULT_CATEGORIES,
} from '../types/pos';
import {
  PHONE_BRANDS,
  PHONE_MODELS_CATALOG,
} from '../data/phoneModels';
import {
  deletePosCustomModel,
  deletePosRepair,
  generateRepairTicketNo,
  savePosCustomModel,
  savePosCustomer,
  savePosRepair,
  updatePosRepairStatus,
} from '../lib/posStore';
import {
  CustomerRepairStats,
  findMatchingBranchCustomer,
  getCustomerRepairStats,
  getRepairAmountPaid,
} from '../lib/repairCustomers';
import {
  buildRepairEmailSubject,
  buildRepairEmailUrl,
  buildRepairWhatsAppMessage,
  buildWhatsAppWebUrl,
  fetchWhatsAppServerStatus,
  isValidRepairEmail,
  normalizeWhatsAppPhone,
  RepairWhatsAppPayload,
  sendRepairWhatsAppUpdate,
  WhatsAppServerStatus,
} from '../lib/whatsapp';
import { exportRepairTicketPdf } from '../lib/posExport';
import { DropdownSelect } from './DropdownSelect';

interface UnifiedPhoneModel {
  brand: string;
  series?: string;
  name: string;
  codes: string[];
  isCustom?: boolean;
  customId?: string;
}

interface PosRepairsTabProps {
  store: StoreDoc;
  ownerId: string;
  businessName: string;
  role: UserRole;
  currencySymbol: string;
  canEdit: boolean;
  canCheckout: boolean;
  repairs: PosRepairDoc[];
  customModels: PosCustomModelDoc[];
  branchCustomers: PosCustomerDoc[];
  onSendToPosCheckout: (repair: PosRepairDoc) => void;
  onRefresh: () => void;
  onNotice: (msg: string) => void;
  onRequestConfirm: (c: PendingConfirmation | null) => void;
}

function fmt(val: number, symbol: string): string {
  return `${symbol}${Number(val || 0).toLocaleString('en-ZA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PosRepairsTab({
  store,
  ownerId,
  businessName,
  role,
  currencySymbol,
  canEdit,
  canCheckout,
  repairs,
  customModels,
  branchCustomers,
  onSendToPosCheckout,
  onRefresh,
  onNotice,
  onRequestConfirm,
}: PosRepairsTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PosRepairStatus | 'all'>('all');

  // Model directory modal (all brands searchable by name or back-cover code)
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catBrand, setCatBrand] = useState<string>('all');
  const [catQuery, setCatQuery] = useState('');

  // Repair ticket modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<PosRepairDoc | null>(null);
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [brand, setBrand] = useState<string>('');
  const [modelName, setModelName] = useState('');
  const [modelCode, setModelCode] = useState('');
  const [imeiSerial, setImeiSerial] = useState('');
  const [faultCategory, setFaultCategory] = useState(REPAIR_FAULT_CATEGORIES[0]);
  const [faultDetails, setFaultDetails] = useState('');
  const [conditionNotes, setConditionNotes] = useState('');
  const [technicianName, setTechnicianName] = useState('');
  const [partsUsed, setPartsUsed] = useState('');
  const [partsCost, setPartsCost] = useState('0');
  const [labourPrice, setLabourPrice] = useState('0');
  const [depositPaid, setDepositPaid] = useState('0');
  const [status, setStatus] = useState<PosRepairStatus>('intake');
  const [promisedDate, setPromisedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Inline "Add Model" creator state inside New/Edit Repair Ticket modal
  const [addModelOpen, setAddModelOpen] = useState(false);
  const [newModelBrand, setNewModelBrand] = useState('');
  const [newModelName, setNewModelName] = useState('');
  const [newModelCodes, setNewModelCodes] = useState('');
  const [newModelSeries, setNewModelSeries] = useState('');
  const [savingNewModel, setSavingNewModel] = useState(false);

  // Printable job card modal
  const [printTicket, setPrintTicket] = useState<PosRepairDoc | null>(null);

  // Customer repair history modal
  const [historyTarget, setHistoryTarget] = useState<{
    customerId?: string;
    name?: string;
    phone?: string;
    email?: string;
  } | null>(null);

  // WhatsApp update state
  const [notifyWhatsApp, setNotifyWhatsApp] = useState(true);
  const [waStatus, setWaStatus] = useState<WhatsAppServerStatus>({
    configured: false,
    defaultCountryCode: '27',
    usingTemplate: false,
  });
  const [waModal, setWaModal] = useState<{
    payload: RepairWhatsAppPayload;
    message: string;
    errorNote?: string;
    copied?: boolean;
  } | null>(null);
  const [waSending, setWaSending] = useState(false);

  useEffect(() => {
    let active = true;
    fetchWhatsAppServerStatus().then((st) => {
      if (active) setWaStatus(st);
    });
    return () => {
      active = false;
    };
  }, []);

  const triggerWhatsAppUpdate = async (
    payload: RepairWhatsAppPayload,
    options?: { forcePreview?: boolean }
  ) => {
    const cleanPhone = payload.customerPhone.trim();
    const defaultMsg = buildRepairWhatsAppMessage(payload);
    if (!cleanPhone) {
      if (options?.forcePreview) {
        onNotice('Add a customer phone number to send a WhatsApp update.');
      }
      return;
    }

    if (options?.forcePreview) {
      setWaModal({ payload, message: defaultMsg });
      return;
    }

    if (waStatus.configured) {
      setWaSending(true);
      const res = await sendRepairWhatsAppUpdate({
        ...payload,
        customMessage: defaultMsg,
      });
      setWaSending(false);
      if (res.sent) {
        onNotice(`WhatsApp update sent to ${payload.customerName || cleanPhone} (${payload.ticketNo}).`);
        return;
      }
      setWaModal({
        payload,
        message: defaultMsg,
        errorNote: res.error || 'Could not send automatically via WhatsApp API.',
      });
      return;
    }

    // API not configured yet -> open one-click WhatsApp link modal with ready message
    setWaModal({ payload, message: defaultMsg });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return repairs.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.ticketNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.customerPhone.toLowerCase().includes(q) ||
        r.customerEmail.toLowerCase().includes(q) ||
        r.brand.toLowerCase().includes(q) ||
        r.modelName.toLowerCase().includes(q) ||
        r.modelCode.toLowerCase().includes(q) ||
        r.imeiSerial.toLowerCase().includes(q) ||
        r.faultCategory.toLowerCase().includes(q)
      );
    });
  }, [repairs, search, statusFilter]);

  const allPhoneModels = useMemo<UnifiedPhoneModel[]>(() => {
    const builtIn: UnifiedPhoneModel[] = PHONE_MODELS_CATALOG.map((m) => ({
      brand: m.brand,
      series: m.series,
      name: m.name,
      codes: m.codes,
    }));
    const custom: UnifiedPhoneModel[] = customModels.map((m) => ({
      brand: m.brand,
      series: m.series || 'Custom',
      name: m.name,
      codes: m.codes
        ? m.codes
            .split(/\s*[\/,;]\s*/)
            .map((c) => c.trim())
            .filter(Boolean)
        : [],
      isCustom: true,
      customId: m.id,
    }));
    return [...custom, ...builtIn];
  }, [customModels]);

  const allBrands = useMemo<string[]>(() => {
    const seen = new Set<string>(PHONE_BRANDS);
    const extras: string[] = [];
    for (const m of customModels) {
      const b = m.brand.trim();
      if (b && !seen.has(b)) {
        seen.add(b);
        extras.push(b);
      }
    }
    return [...PHONE_BRANDS, ...extras.sort((a, b) => a.localeCompare(b))];
  }, [customModels]);

  const modelsForSelectedBrand = useMemo<UnifiedPhoneModel[]>(() => {
    const target = brand.trim().toLowerCase();
    if (!target) {
      return [...allPhoneModels].sort(
        (a, b) => a.brand.localeCompare(b.brand) || a.name.localeCompare(b.name)
      );
    }
    return allPhoneModels
      .filter((m) => m.brand.trim().toLowerCase() === target)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [allPhoneModels, brand]);

  const selectedModelDropdownValue = useMemo(() => {
    const targetName = modelName.trim().toLowerCase();
    if (!targetName) return '';
    const found = modelsForSelectedBrand.find((m) => m.name.trim().toLowerCase() === targetName);
    return found ? `${found.brand}::${found.name}` : '';
  }, [modelsForSelectedBrand, modelName]);

  const brandDropdownOptions = useMemo(() => {
    const opts = [
      { value: '', label: 'All brands (no filter)' },
      ...allBrands.map((b) => ({ value: b, label: b })),
    ];
    if (brand.trim() && !allBrands.some((b) => b.toLowerCase() === brand.trim().toLowerCase())) {
      opts.splice(1, 0, { value: brand, label: `${brand} (Manual)` });
    }
    return opts;
  }, [allBrands, brand]);

  const modelDropdownOptions = useMemo(() => {
    const showBrandPrefix = !brand.trim();
    const base = modelsForSelectedBrand.map((m) => ({
      value: `${m.brand}::${m.name}`,
      label: `${showBrandPrefix ? `${m.brand} · ` : ''}${m.name}${
        m.codes.length > 0 ? ` (${m.codes.slice(0, 3).join(' / ')})` : ''
      }`,
      searchText: `${m.brand} ${m.series || ''} ${m.name} ${m.codes.join(' ')}`,
    }));
    return [
      {
        value: '',
        label:
          modelsForSelectedBrand.length > 0
            ? 'Search or select a model…'
            : 'No models for this brand',
      },
      ...base,
    ];
  }, [modelsForSelectedBrand, brand]);

  const directoryMatches = useMemo(() => {
    const q = catQuery.trim().toLowerCase();
    const list = allPhoneModels.filter((m) => {
      if (catBrand !== 'all' && m.brand.toLowerCase() !== catBrand.toLowerCase()) return false;
      if (!q) return true;
      if (m.brand.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) return true;
      if (m.series && m.series.toLowerCase().includes(q)) return true;
      return m.codes.some((c) => c.toLowerCase().includes(q));
    });
    return list.slice(0, 150);
  }, [allPhoneModels, catQuery, catBrand]);

  const openNewTicket = (
    preset?: UnifiedPhoneModel,
    presetCustomer?: { customerId?: string; name?: string; phone?: string; email?: string }
  ) => {
    setEditing(null);
    setCustomerId(presetCustomer?.customerId || '');
    setCustomerName(presetCustomer?.name || '');
    setCustomerPhone(presetCustomer?.phone || '');
    setCustomerEmail(presetCustomer?.email || '');
    setBrand(preset?.brand || '');
    setModelName(preset?.name || '');
    setModelCode(preset ? preset.codes.join(' / ') : '');
    setAddModelOpen(false);
    setNewModelBrand(preset?.brand || '');
    setNewModelName('');
    setNewModelCodes('');
    setNewModelSeries('');
    setImeiSerial('');
    setFaultCategory(REPAIR_FAULT_CATEGORIES[0]);
    setFaultDetails('');
    setConditionNotes('');
    setTechnicianName('');
    setPartsUsed('');
    setPartsCost('0');
    setLabourPrice('0');
    setDepositPaid('0');
    setStatus('intake');
    setPromisedDate('');
    setNotes('');
    setNotifyWhatsApp(true);
    setCatalogOpen(false);
    setHistoryTarget(null);
    setModalOpen(true);
  };

  const openEditTicket = (r: PosRepairDoc) => {
    setEditing(r);
    setCustomerId(r.customerId);
    setCustomerName(r.customerName);
    setCustomerPhone(r.customerPhone);
    setCustomerEmail(r.customerEmail || '');
    setBrand(r.brand);
    setModelName(r.modelName);
    setModelCode(r.modelCode);
    setAddModelOpen(false);
    setNewModelBrand(r.brand || 'Samsung');
    setNewModelName('');
    setNewModelCodes('');
    setNewModelSeries('');
    setImeiSerial(r.imeiSerial);
    setFaultCategory(r.faultCategory);
    setFaultDetails(r.faultDetails);
    setConditionNotes(r.conditionNotes);
    setTechnicianName(r.technicianName);
    setPartsUsed(r.partsUsed);
    setPartsCost(String(r.partsCost));
    setLabourPrice(String(r.labourPrice));
    setDepositPaid(String(r.depositPaid));
    setStatus(r.status);
    setPromisedDate(r.promisedDate);
    setNotes(r.notes);
    setNotifyWhatsApp(true);
    setModalOpen(true);
  };

  const handleSelectBrandFromDropdown = (nextBrand: string) => {
    setBrand(nextBrand);
    setNewModelBrand(nextBrand);
    if (!nextBrand) {
      setModelName('');
      setModelCode('');
      return;
    }
    // Clear previous model selection if it doesn't belong to the newly chosen brand
    const stillValid = allPhoneModels.some(
      (m) =>
        m.brand.toLowerCase() === nextBrand.toLowerCase() &&
        m.name.toLowerCase() === modelName.trim().toLowerCase()
    );
    if (!stillValid) {
      setModelName('');
      setModelCode('');
    }
  };

  const handleSelectModelFromDropdown = (key: string) => {
    if (!key) {
      setModelName('');
      setModelCode('');
      return;
    }
    const found = allPhoneModels.find((m) => `${m.brand}::${m.name}` === key);
    if (found) {
      setBrand(found.brand);
      setModelName(found.name);
      setModelCode(found.codes.join(' / '));
    }
  };

  const handleOpenAddModel = () => {
    setNewModelBrand(brand.trim());
    setNewModelName('');
    setNewModelCodes('');
    setNewModelSeries('');
    setAddModelOpen(true);
  };

  const handleCreateCustomModel = async () => {
    const cleanBrand = newModelBrand.trim() || brand.trim() || 'Other';
    const cleanName = newModelName.trim();
    if (!cleanName) {
      onNotice('Enter a model name to add.');
      return;
    }
    setSavingNewModel(true);
    try {
      await savePosCustomModel({
        ownerId,
        brand: cleanBrand,
        name: cleanName,
        codes: newModelCodes.trim(),
        series: newModelSeries.trim(),
      });
      setBrand(cleanBrand);
      setModelName(cleanName);
      setModelCode(newModelCodes.trim());
      setAddModelOpen(false);
      setNewModelName('');
      setNewModelCodes('');
      setNewModelSeries('');
      onRefresh();
      onNotice(`Added ${cleanBrand} ${cleanName} to phone models.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save new phone model.');
    } finally {
      setSavingNewModel(false);
    }
  };

  // Live returning-customer lookup while typing phone or email inside ticket modal
  const returningCustomerPreview = useMemo<CustomerRepairStats | null>(() => {
    if (!modalOpen) return null;
    const phoneDigits = customerPhone.replace(/\D/g, '');
    const emailTrim = customerEmail.trim();
    if (!customerId && phoneDigits.length < 7 && !emailTrim.includes('@')) return null;

    const matched = findMatchingBranchCustomer(
      branchCustomers,
      { customerId, phone: customerPhone, email: customerEmail },
      waStatus.defaultCountryCode
    );
    const stats = getCustomerRepairStats(
      repairs,
      branchCustomers,
      {
        customerId: matched?.id || customerId,
        name: matched?.name || customerName,
        phone: customerPhone,
        email: customerEmail,
      },
      waStatus.defaultCountryCode
    );
    // Avoid flagging a brand-new customer when editing their own sole ticket with no saved profile
    const otherTicketCount = editing
      ? stats.tickets.filter((t) => t.id !== editing.id).length
      : stats.tickets.length;
    if (!matched && otherTicketCount === 0) return null;
    return stats;
  }, [
    modalOpen,
    customerId,
    customerName,
    customerPhone,
    customerEmail,
    branchCustomers,
    repairs,
    editing,
    waStatus.defaultCountryCode,
  ]);

  const activeHistoryStats = useMemo<CustomerRepairStats | null>(() => {
    if (!historyTarget) return null;
    return getCustomerRepairStats(
      repairs,
      branchCustomers,
      historyTarget,
      waStatus.defaultCountryCode
    );
  }, [historyTarget, repairs, branchCustomers, waStatus.defaultCountryCode]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhone = customerPhone.trim();
    const cleanEmail = customerEmail.trim();
    const cleanName = customerName.trim();
    if (!cleanName || !cleanPhone || !brand.trim() || !modelName.trim()) {
      onNotice('Enter customer name, phone number, phone brand, and phone model.');
      return;
    }
    if (cleanEmail && !isValidRepairEmail(cleanEmail)) {
      onNotice('Enter a valid customer email address or leave email blank.');
      return;
    }
    const cleanPartsCost = Math.max(0, Number(partsCost) || 0);
    const cleanLabourPrice = Math.max(0, Number(labourPrice) || 0);
    const cleanDeposit = Math.max(0, Number(depositPaid) || 0);
    const cleanTotal = cleanPartsCost + cleanLabourPrice;
    const cleanBalance = Math.max(0, cleanTotal - cleanDeposit);
    const ticketNoToUse = editing?.ticketNo || generateRepairTicketNo(store.name);
    const statusChanged = !editing || editing.status !== status;

    setSaving(true);
    try {
      // Returning-customer resolution: NEVER create duplicates.
      // Match existing branch customer by customerId, normalized phone, or email.
      const matchedExisting = findMatchingBranchCustomer(
        branchCustomers,
        { customerId, phone: cleanPhone, email: cleanEmail },
        waStatus.defaultCountryCode
      );
      let resolvedCustomerId = matchedExisting?.id || '';
      let resolvedCustomerName = cleanName;
      let isReturningCustomer = false;

      if (matchedExisting) {
        isReturningCustomer = true;
        resolvedCustomerId = matchedExisting.id;
        // Keep the saved customer profile name intact if user only typed phone/email
        if (!cleanName) resolvedCustomerName = matchedExisting.name;
        // Enrich missing phone/email on the existing profile without overwriting other fields
        const needsEmailUpdate = Boolean(cleanEmail && !matchedExisting.email.trim());
        const needsPhoneUpdate = Boolean(cleanPhone && !matchedExisting.phone.trim());
        if (needsEmailUpdate || needsPhoneUpdate) {
          await savePosCustomer({
            id: matchedExisting.id,
            ownerId,
            store,
            name: matchedExisting.name,
            phone: matchedExisting.phone.trim() || cleanPhone,
            email: matchedExisting.email.trim() || cleanEmail,
            address: matchedExisting.address,
            customerType: matchedExisting.customerType,
            balanceOwed: matchedExisting.balanceOwed,
            creditLimit: matchedExisting.creditLimit,
            notes: matchedExisting.notes,
            active: matchedExisting.active,
          });
        }
      } else {
        // Brand-new customer: save once in this branch's customer base for future visits
        resolvedCustomerId = await savePosCustomer({
          ownerId,
          store,
          name: cleanName,
          phone: cleanPhone,
          email: cleanEmail,
          customerType: store.division === 'wholesale' ? 'wholesale' : 'retail',
          balanceOwed: 0,
          creditLimit: 0,
          notes: 'Created from Repair Bench',
          active: true,
        });
      }

      await savePosRepair({
        id: editing?.id,
        ticketNo: ticketNoToUse,
        ownerId,
        store,
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        brand: brand.trim() || 'Other',
        modelName: modelName.trim(),
        modelCode: modelCode.trim(),
        imeiSerial: imeiSerial.trim(),
        faultCategory,
        faultDetails: faultDetails.trim(),
        conditionNotes: conditionNotes.trim(),
        technicianName: technicianName.trim(),
        partsUsed: partsUsed.trim(),
        partsCost: cleanPartsCost,
        labourPrice: cleanLabourPrice,
        depositPaid: cleanDeposit,
        status,
        promisedDate,
        linkedSaleId: editing?.linkedSaleId || '',
        notes: notes.trim(),
      });
      setModalOpen(false);
      onRefresh();
      onNotice(
        editing
          ? `Updated ticket ${ticketNoToUse}.`
          : isReturningCustomer
          ? `Booked ${ticketNoToUse} under returning customer ${matchedExisting!.name}.`
          : `Created ticket ${ticketNoToUse} and saved new customer ${resolvedCustomerName}.`
      );
      if (notifyWhatsApp && statusChanged && (cleanPhone || cleanEmail)) {
        void triggerWhatsAppUpdate({
          ticketNo: ticketNoToUse,
          customerName: resolvedCustomerName,
          customerPhone: cleanPhone,
          customerEmail: cleanEmail,
          brand: brand.trim() || 'Other',
          modelName: modelName.trim(),
          modelCode: modelCode.trim(),
          status,
          storeName: store.name,
          businessName,
          totalPrice: cleanTotal,
          balanceDue: cleanBalance,
          currencySymbol,
        });
      }
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to save repair ticket.');
    } finally {
      setSaving(false);
    }
  };

  const totalQuote = (Number(partsCost) || 0) + (Number(labourPrice) || 0);
  const balancePreview = Math.max(0, totalQuote - (Number(depositPaid) || 0));

  const statusCounts = useMemo(() => {
    const map: Record<string, number> = { all: repairs.length };
    for (const r of repairs) map[r.status] = (map[r.status] || 0) + 1;
    return map;
  }, [repairs]);

  return (
    <div className="space-y-4">
      {/* Header & controls */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="text-xs text-slate-600">
          <span className="font-semibold text-slate-900">Repair Bench ({store.name})</span> ·{' '}
          <span className="font-mono">{allPhoneModels.length}</span> models &amp; back codes
          across {allBrands.length} brands
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCatalogOpen(true)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Model &amp; Code Lookup
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => openNewTicket()}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Repair Ticket
            </button>
          )}
        </div>
      </div>

      {/* Status filter strip */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
            statusFilter === 'all'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
          }`}
        >
          All ({statusCounts.all || 0})
        </button>
        {POS_REPAIR_STATUSES.map((st) => (
          <button
            key={st.key}
            type="button"
            onClick={() => setStatusFilter(st.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
              statusFilter === st.key
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {st.label} ({statusCounts[st.key] || 0})
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative max-w-lg">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search ticket, customer, phone model, back code (e.g. NTH-NX9, SM-A546), or IMEI…"
          className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
        />
      </div>

      {/* Repair Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-3">Ticket / Date</th>
                <th className="py-2.5 px-3">Customer</th>
                <th className="py-2.5 px-3">Device &amp; Back Code</th>
                <th className="py-2.5 px-3">Fault</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Total / Bal</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500">
                    No repair tickets match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const rowCustStats = getCustomerRepairStats(
                    repairs,
                    branchCustomers,
                    {
                      customerId: r.customerId,
                      name: r.customerName,
                      phone: r.customerPhone,
                      email: r.customerEmail,
                    },
                    waStatus.defaultCountryCode
                  );
                  return (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <p className="font-mono font-semibold text-slate-900">{r.ticketNo}</p>
                      <p className="text-[11px] font-mono text-slate-500">{r.dateIso}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() =>
                          setHistoryTarget({
                            customerId: r.customerId,
                            name: r.customerName,
                            phone: r.customerPhone,
                            email: r.customerEmail,
                          })
                        }
                        className="text-left group cursor-pointer"
                        title="View full customer repair history"
                      >
                        <p className="font-medium text-slate-900 group-hover:text-teal-700 group-hover:underline">
                          {r.customerName}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {r.customerPhone || '—'}
                        </p>
                        {r.customerEmail && (
                          <p className="text-[11px] text-slate-500 truncate max-w-[180px]">
                            {r.customerEmail}
                          </p>
                        )}
                        <p
                          className={`text-[10px] font-mono mt-0.5 ${
                            rowCustStats.totalDevices > 1
                              ? 'text-teal-700 font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          {rowCustStats.totalDevices > 1 ? 'Returning · ' : ''}
                          {rowCustStats.totalDevices} device
                          {rowCustStats.totalDevices === 1 ? '' : 's'} ·{' '}
                          {fmt(rowCustStats.totalPaid, currencySymbol)} paid
                        </p>
                      </button>
                    </td>
                    <td className="py-2.5 px-3 min-w-[200px]">
                      <p className="font-semibold text-slate-900">
                        {r.brand} {r.modelName}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {r.modelCode || '—'}
                        {r.imeiSerial ? ` · IMEI ${r.imeiSerial}` : ''}
                      </p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="text-slate-800">{r.faultCategory}</p>
                      {r.faultDetails && (
                        <p className="text-[11px] text-slate-500 truncate max-w-[180px]">
                          {r.faultDetails}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {canEdit ? (
                        <select
                          value={r.status}
                          onChange={async (e) => {
                            const next = e.target.value as PosRepairStatus;
                            if (next === r.status) return;
                            try {
                              await updatePosRepairStatus(r.id, next);
                              onRefresh();
                              const statusLabel =
                                POS_REPAIR_STATUSES.find((s) => s.key === next)?.label || next;
                              onNotice(`Ticket ${r.ticketNo} moved to ${statusLabel}.`);
                              if (r.customerPhone.trim() || r.customerEmail.trim()) {
                                void triggerWhatsAppUpdate({
                                  ticketNo: r.ticketNo,
                                  customerName: r.customerName,
                                  customerPhone: r.customerPhone,
                                  customerEmail: r.customerEmail,
                                  brand: r.brand,
                                  modelName: r.modelName,
                                  modelCode: r.modelCode,
                                  status: next,
                                  storeName: r.storeName || store.name,
                                  businessName,
                                  totalPrice: r.totalPrice,
                                  balanceDue: r.balanceDue,
                                  currencySymbol,
                                });
                              }
                            } catch (err) {
                              onNotice(err instanceof Error ? err.message : 'Status update failed.');
                            }
                          }}
                          className="text-[11px] font-medium border border-slate-300 rounded px-2 py-1 bg-white"
                        >
                          {POS_REPAIR_STATUSES.map((st) => (
                            <option key={st.key} value={st.key}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="capitalize text-slate-700">
                          {r.status.replace('_', ' ')}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <p className="font-semibold text-slate-900">
                        {fmt(r.totalPrice, currencySymbol)}
                      </p>
                      <p
                        className={`text-[11px] ${
                          r.balanceDue > 0 ? 'text-amber-700 font-medium' : 'text-teal-700'
                        }`}
                      >
                        Bal {fmt(r.balanceDue, currencySymbol)}
                      </p>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canCheckout && r.status !== 'collected' && r.status !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => onSendToPosCheckout(r)}
                            className="px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded cursor-pointer flex items-center gap-1"
                            title="Send repair balance to POS checkout"
                          >
                            <ArrowRightCircle className="w-3 h-3" />
                            POS
                          </button>
                        )}
                        {r.customerPhone.trim() && (
                          <button
                            type="button"
                            onClick={() =>
                              void triggerWhatsAppUpdate(
                                {
                                  ticketNo: r.ticketNo,
                                  customerName: r.customerName,
                                  customerPhone: r.customerPhone,
                                  customerEmail: r.customerEmail,
                                  brand: r.brand,
                                  modelName: r.modelName,
                                  modelCode: r.modelCode,
                                  status: r.status,
                                  storeName: r.storeName || store.name,
                                  businessName,
                                  totalPrice: r.totalPrice,
                                  balanceDue: r.balanceDue,
                                  currencySymbol,
                                },
                                { forcePreview: true }
                              )
                            }
                            className="p-1.5 text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 rounded cursor-pointer"
                            title="Send WhatsApp / customer status update"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isValidRepairEmail(r.customerEmail) && (
                          <button
                            type="button"
                            onClick={() =>
                              void triggerWhatsAppUpdate(
                                {
                                  ticketNo: r.ticketNo,
                                  customerName: r.customerName,
                                  customerPhone: r.customerPhone,
                                  customerEmail: r.customerEmail,
                                  brand: r.brand,
                                  modelName: r.modelName,
                                  modelCode: r.modelCode,
                                  status: r.status,
                                  storeName: r.storeName || store.name,
                                  businessName,
                                  totalPrice: r.totalPrice,
                                  balanceDue: r.balanceDue,
                                  currencySymbol,
                                },
                                { forcePreview: true }
                              )
                            }
                            className="p-1.5 text-sky-700 hover:text-sky-800 hover:bg-sky-50 rounded cursor-pointer"
                            title="Email status update to customer"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPrintTicket(r)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                          title="Print job card"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditTicket(r)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                            title="Edit ticket"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {role === 'owner' && (
                          <button
                            type="button"
                            onClick={() =>
                              onRequestConfirm({
                                title: 'Delete Repair Ticket',
                                description: `Delete ticket ${r.ticketNo} (${r.brand} ${r.modelName})?`,
                                details: [
                                  { label: 'Ticket', value: r.ticketNo },
                                  { label: 'Customer', value: r.customerName },
                                  { label: 'Device', value: `${r.brand} ${r.modelName}` },
                                ],
                                confirmLabel: 'Delete',
                                destructive: true,
                                requireConfirmText: 'DELETE',
                                onConfirm: async () => {
                                  await deletePosRepair(r.id);
                                  onRefresh();
                                  onNotice(`Deleted ticket ${r.ticketNo}.`);
                                },
                              })
                            }
                            className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Delete ticket"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 13-Brand Phone Model & Back-Cover Code Directory Modal */}
      {catalogOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-teal-700" />
                <h3 className="font-display font-semibold text-base text-slate-900">
                  Phone Models &amp; Back-Cover Codes ({allBrands.length} Brands)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCatalogOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 border-b border-slate-100 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={catQuery}
                  onChange={(e) => setCatQuery(e.target.value)}
                  placeholder="Type model name or back code (e.g. NTH-NX9, SM-A546, A3106, X6833B, TA-1516, HLTE)…"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCatBrand('all')}
                  className={`px-2.5 py-1 text-xs font-medium rounded border cursor-pointer ${
                    catBrand === 'all'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All Brands
                </button>
                {allBrands.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setCatBrand(b)}
                    className={`px-2.5 py-1 text-xs font-medium rounded border cursor-pointer ${
                      catBrand === b
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {directoryMatches.map((m, idx) => (
                <div
                  key={`${m.brand}-${m.name}-${m.customId || idx}`}
                  className="px-5 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-50 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">
                      {m.brand} · {m.name}
                      {m.isCustom && (
                        <span className="ml-2 text-[10px] font-medium text-teal-700">
                          Custom
                        </span>
                      )}
                    </p>
                    <p className="font-mono text-[11px] text-slate-600">
                      {m.codes.length > 0 ? m.codes.join(' / ') : '—'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openNewTicket(m)}
                        className="px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                      >
                        Book Repair
                      </button>
                    )}
                    {role === 'owner' && m.isCustom && m.customId && (
                      <button
                        type="button"
                        onClick={() =>
                          onRequestConfirm({
                            title: 'Delete Custom Model',
                            description: `Remove ${m.brand} ${m.name} from the shared phone model list?`,
                            details: [
                              { label: 'Brand', value: m.brand },
                              { label: 'Model', value: m.name },
                              { label: 'Code(s)', value: m.codes.join(' / ') || '—' },
                            ],
                            confirmLabel: 'Delete',
                            destructive: true,
                            onConfirm: async () => {
                              await deletePosCustomModel(m.customId!);
                              onRefresh();
                              onNotice(`Deleted custom model ${m.brand} ${m.name}.`);
                            },
                          })
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Delete custom model"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {directoryMatches.length === 0 && (
                <p className="py-12 text-center text-xs text-slate-500">
                  No models matched &ldquo;{catQuery}&rdquo;. You can add missing models using &ldquo;+ Add Model&rdquo; inside New Repair Ticket.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New / Edit Repair Ticket Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-slate-900">
                {editing ? `Edit Repair Ticket · ${editing.ticketNo}` : `New Repair Ticket · ${store.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Customer */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Saved Branch Customer</span>
                  <DropdownSelect
                    value={customerId}
                    onChange={(id) => {
                      setCustomerId(id);
                      const found = branchCustomers.find((c) => c.id === id);
                      if (found) {
                        setCustomerName(found.name);
                        setCustomerPhone(found.phone);
                        setCustomerEmail(found.email || '');
                      }
                    }}
                    ariaLabel="Saved customer"
                    options={[
                      { value: '', label: 'Manual / Walk-in' },
                      ...branchCustomers.map((c) => ({ value: c.id, label: c.name })),
                    ]}
                    className="w-full px-2.5 py-2 text-xs text-slate-800"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Customer Name *</span>
                  <input
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Full name"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Phone *</span>
                  <input
                    required
                    type="tel"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="071 000 0000"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Email (optional)</span>
                  <input
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    placeholder="customer@example.com"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
              </div>

              {returningCustomerPreview && (
                <div className="p-3 bg-teal-50/70 border border-teal-200 rounded-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-1.5 text-teal-900 font-semibold">
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Returning Customer: {returningCustomerPreview.customerName}
                      </span>
                    </div>
                    <p className="text-[11px] text-teal-800 font-mono tabular-nums">
                      {returningCustomerPreview.totalDevices} device
                      {returningCustomerPreview.totalDevices === 1 ? '' : 's'} booked
                      {returningCustomerPreview.openDevices > 0
                        ? ` (${returningCustomerPreview.openDevices} open)`
                        : ''}
                      {' · '}Paid {fmt(returningCustomerPreview.totalPaid, currencySymbol)}
                      {' · '}Bal {fmt(returningCustomerPreview.totalBalance, currencySymbol)}
                    </p>
                    <p className="text-[11px] text-teal-700">
                      This ticket will link to the existing customer profile instead of creating a duplicate.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {returningCustomerPreview.savedCustomer &&
                      (customerId !== returningCustomerPreview.savedCustomer.id ||
                        customerName !== returningCustomerPreview.savedCustomer.name) && (
                        <button
                          type="button"
                          onClick={() => {
                            const c = returningCustomerPreview.savedCustomer!;
                            setCustomerId(c.id);
                            setCustomerName(c.name);
                            if (c.phone) setCustomerPhone(c.phone);
                            if (c.email && !customerEmail.trim()) setCustomerEmail(c.email);
                          }}
                          className="px-2.5 py-1 text-[11px] font-semibold text-teal-900 bg-white border border-teal-300 hover:bg-teal-100 rounded cursor-pointer"
                        >
                          Use Saved Profile
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() =>
                        setHistoryTarget({
                          customerId: returningCustomerPreview.customerId,
                          name: returningCustomerPreview.customerName,
                          phone: returningCustomerPreview.customerPhone,
                          email: returningCustomerPreview.customerEmail,
                        })
                      }
                      className="px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-white border border-teal-200 hover:bg-teal-100 rounded flex items-center gap-1 cursor-pointer"
                    >
                      <History className="w-3 h-3" />
                      History
                    </button>
                  </div>
                </div>
              )}

              {/* Brand & Model Dropdown Selector + Add Missing Model */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Device Brand &amp; Model</span>
                  {canEdit && !addModelOpen && (
                    <button
                      type="button"
                      onClick={handleOpenAddModel}
                      className="px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-white border border-teal-300 hover:bg-teal-50 rounded flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add Model
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Brand (optional filter)</span>
                    <DropdownSelect
                      value={brand}
                      onChange={handleSelectBrandFromDropdown}
                      ariaLabel="Phone brand"
                      placeholder="All brands…"
                      options={brandDropdownOptions}
                      className="w-full px-2.5 py-2 text-xs text-slate-800"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">
                      Model ({modelsForSelectedBrand.length}) *
                    </span>
                    <DropdownSelect
                      value={selectedModelDropdownValue}
                      onChange={handleSelectModelFromDropdown}
                      ariaLabel="Phone model"
                      placeholder={brand ? `Search ${brand} models…` : 'Search all models or codes…'}
                      options={modelDropdownOptions}
                      searchable
                      searchPlaceholder="Type brand, model name, or back code (e.g. NTH-NX9)…"
                      className="w-full px-2.5 py-2 text-xs text-slate-800"
                    />
                  </label>
                </div>

                {addModelOpen && (
                  <div className="p-3 bg-white border border-teal-200 rounded-md space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-teal-900">
                        Create New Phone Model
                      </span>
                      <button
                        type="button"
                        onClick={() => setAddModelOpen(false)}
                        className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label="Close add model form"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="space-y-1">
                        <span className="font-medium text-slate-700">Brand *</span>
                        <input
                          type="text"
                          value={newModelBrand}
                          onChange={(e) => setNewModelBrand(e.target.value)}
                          placeholder="e.g. Samsung, Honor, Tecno"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-700">Model Name *</span>
                        <input
                          type="text"
                          value={newModelName}
                          onChange={(e) => setNewModelName(e.target.value)}
                          placeholder="e.g. Galaxy A56 5G"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-700">Back Cover Code(s)</span>
                        <input
                          type="text"
                          value={newModelCodes}
                          onChange={(e) => setNewModelCodes(e.target.value)}
                          placeholder="e.g. SM-A566B / NTH-NX9"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-mono"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-slate-700">Series (optional)</span>
                        <input
                          type="text"
                          value={newModelSeries}
                          onChange={(e) => setNewModelSeries(e.target.value)}
                          placeholder="e.g. A Series, Note"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs"
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setAddModelOpen(false)}
                        className="px-3 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingNewModel}
                        onClick={handleCreateCustomModel}
                        className="px-3 py-1 text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded cursor-pointer disabled:opacity-60"
                      >
                        {savingNewModel ? 'Saving…' : 'Save Model'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Model Name *</span>
                    <input
                      required
                      value={modelName}
                      onChange={(e) => setModelName(e.target.value)}
                      placeholder="e.g. Honor 50"
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Back Cover Model Code</span>
                    <input
                      value={modelCode}
                      onChange={(e) => setModelCode(e.target.value)}
                      placeholder="e.g. NTH-NX9"
                      className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded font-mono"
                    />
                  </label>
                </div>
              </div>

              {/* Fault & details */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Fault Category</span>
                  <DropdownSelect
                    value={faultCategory}
                    onChange={setFaultCategory}
                    ariaLabel="Fault category"
                    options={REPAIR_FAULT_CATEGORIES.map((f) => ({ value: f, label: f }))}
                    className="w-full px-2.5 py-2 text-xs text-slate-800"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">IMEI / Serial</span>
                  <input
                    value={imeiSerial}
                    onChange={(e) => setImeiSerial(e.target.value)}
                    placeholder="15-digit IMEI"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Status</span>
                  <DropdownSelect
                    value={status}
                    onChange={(v) => setStatus(v as PosRepairStatus)}
                    ariaLabel="Repair status"
                    options={POS_REPAIR_STATUSES.map((s) => ({ value: s.key, label: s.label }))}
                    className="w-full px-2.5 py-2 text-xs text-slate-800"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Fault Details</span>
                  <input
                    value={faultDetails}
                    onChange={(e) => setFaultDetails(e.target.value)}
                    placeholder="Cracked LCD, no touch, won't charge…"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Device Condition / Accessories</span>
                  <input
                    value={conditionNotes}
                    onChange={(e) => setConditionNotes(e.target.value)}
                    placeholder="Scratched frame, no SIM tray…"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Parts Used</span>
                  <input
                    value={partsUsed}
                    onChange={(e) => setPartsUsed(e.target.value)}
                    placeholder="LCD frame assembly"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Technician</span>
                  <input
                    value={technicianName}
                    onChange={(e) => setTechnicianName(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Promised Date</span>
                  <input
                    type="date"
                    value={promisedDate}
                    onChange={(e) => setPromisedDate(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono"
                  />
                </label>
              </div>

              {/* Pricing */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Parts Cost</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={partsCost}
                    onChange={(e) => setPartsCost(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Labour Price</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={labourPrice}
                    onChange={(e) => setLabourPrice(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Deposit Paid</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={depositPaid}
                    onChange={(e) => setDepositPaid(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded font-mono tabular-nums"
                  />
                </label>
                <div className="bg-slate-50 border border-slate-200 rounded px-3 py-1.5 flex flex-col justify-center">
                  <span className="text-[10px] text-slate-500">Total / Balance</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900">
                    {fmt(totalQuote, currencySymbol)}
                  </span>
                  <span className="font-mono tabular-nums text-[10px] text-amber-700">
                    Due {fmt(balancePreview, currencySymbol)}
                  </span>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Internal Notes</span>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-300 rounded"
                />
              </label>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={notifyWhatsApp}
                  onChange={(e) => setNotifyWhatsApp(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                />
                <MessageCircle className="w-3.5 h-3.5 text-emerald-700" />
                <span>
                  {editing
                    ? 'Send WhatsApp update if status changed'
                    : 'Send WhatsApp confirmation on save'}
                </span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save Ticket'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Printable Job Card Modal */}
      {printTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between no-print">
              <h3 className="font-display font-semibold text-sm text-slate-900">
                Repair Job Card · {printTicket.ticketNo}
              </h3>
              <button
                type="button"
                onClick={() => setPrintTicket(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-2.5 text-xs">
              <div className="text-center border-b border-dashed border-slate-300 pb-3">
                <p className="font-display font-bold text-base text-slate-900">
                  {businessName || 'Repair Centre'}
                </p>
                <p className="text-slate-500">{printTicket.storeName} · Repair Job Card</p>
                <p className="font-mono text-slate-700 mt-1">
                  {printTicket.ticketNo} · {printTicket.dateIso}
                </p>
              </div>
              <div className="grid grid-cols-3 gap-y-1.5 text-[11px]">
                <span className="text-slate-500">Customer</span>
                <span className="col-span-2 font-medium text-slate-900">
                  {printTicket.customerName} {printTicket.customerPhone && `· ${printTicket.customerPhone}`}
                  {printTicket.customerEmail && (
                    <span className="block font-normal text-slate-600">
                      {printTicket.customerEmail}
                    </span>
                  )}
                </span>
                <span className="text-slate-500">Device</span>
                <span className="col-span-2 font-semibold text-slate-900">
                  {printTicket.brand} {printTicket.modelName}
                </span>
                <span className="text-slate-500">Model Code</span>
                <span className="col-span-2 font-mono text-slate-800">{printTicket.modelCode || '—'}</span>
                <span className="text-slate-500">IMEI / Serial</span>
                <span className="col-span-2 font-mono text-slate-800">{printTicket.imeiSerial || '—'}</span>
                <span className="text-slate-500">Fault</span>
                <span className="col-span-2 text-slate-800">
                  {printTicket.faultCategory}
                  {printTicket.faultDetails ? ` — ${printTicket.faultDetails}` : ''}
                </span>
                <span className="text-slate-500">Total Quote</span>
                <span className="col-span-2 font-mono font-bold text-slate-900">
                  {fmt(printTicket.totalPrice, currencySymbol)}
                </span>
                <span className="text-slate-500">Deposit Paid</span>
                <span className="col-span-2 font-mono text-slate-700">
                  {fmt(printTicket.depositPaid, currencySymbol)}
                </span>
                <span className="text-slate-500">Balance Due</span>
                <span className="col-span-2 font-mono font-bold text-amber-700">
                  {fmt(printTicket.balanceDue, currencySymbol)}
                </span>
              </div>
            </div>
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => exportRepairTicketPdf(printTicket, businessName, currencySymbol)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                PDF Card
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Repair Status Update Modal (WhatsApp & Optional Email) */}
      {waModal && (() => {
        const formattedPhone = normalizeWhatsAppPhone(
          waModal.payload.customerPhone,
          waStatus.defaultCountryCode
        );
        const waUrl = buildWhatsAppWebUrl(
          waModal.payload.customerPhone,
          waModal.message,
          waStatus.defaultCountryCode
        );
        const emailSubject = buildRepairEmailSubject(waModal.payload);
        const emailUrl = waModal.payload.customerEmail
          ? buildRepairEmailUrl(waModal.payload.customerEmail, emailSubject, waModal.message)
          : null;
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MessageCircle className="w-4 h-4 text-emerald-700" />
                  <h3 className="font-display font-semibold text-sm text-slate-900">
                    Customer Update · {waModal.payload.ticketNo}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setWaModal(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Close customer update dialog"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs">
                <div className="space-y-1 text-slate-600">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      To:{' '}
                      <span className="font-semibold text-slate-900">
                        {waModal.payload.customerName || 'Customer'}
                      </span>
                    </span>
                    <span className="font-mono text-slate-800">
                      {formattedPhone ? `+${formattedPhone}` : waModal.payload.customerPhone}
                    </span>
                  </div>
                  {waModal.payload.customerEmail && (
                    <div className="flex items-center justify-end gap-1.5 text-[11px] text-slate-600">
                      <Mail className="w-3 h-3 text-sky-700" />
                      <span>{waModal.payload.customerEmail}</span>
                    </div>
                  )}
                </div>

                {waModal.errorNote && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                    {waModal.errorNote} You can still send it below using Open in WhatsApp{emailUrl ? ' or Email' : ''}.
                  </p>
                )}

                {!waStatus.configured && !waModal.errorNote && (
                  <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                    Click <strong>Open in WhatsApp</strong>{emailUrl ? <> or <strong>Open in Email</strong></> : null} to send now. For automatic WhatsApp background sending, add{' '}
                    <span className="font-mono">WHATSAPP_ACCESS_TOKEN</span> and{' '}
                    <span className="font-mono">WHATSAPP_PHONE_NUMBER_ID</span> in Settings → Secrets.
                  </p>
                )}

                <label className="block space-y-1">
                  <span className="font-medium text-slate-700">Message Preview (editable)</span>
                  <textarea
                    rows={6}
                    value={waModal.message}
                    onChange={(e) =>
                      setWaModal((prev) =>
                        prev ? { ...prev, message: e.target.value, copied: false } : null
                      )
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded text-xs leading-relaxed focus:outline-none focus:border-teal-700"
                  />
                </label>

                {!waUrl && !emailUrl && (
                  <p className="text-[11px] text-red-700">
                    Phone number &ldquo;{waModal.payload.customerPhone}&rdquo; does not look like a valid WhatsApp number.
                  </p>
                )}
              </div>
              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(waModal.message);
                      setWaModal((prev) => (prev ? { ...prev, copied: true } : null));
                      onNotice('Copied update message to clipboard.');
                    } catch {
                      onNotice('Could not copy automatically — select the text and copy.');
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md flex items-center gap-1.5 cursor-pointer"
                >
                  {waModal.copied ? <Check className="w-3.5 h-3.5 text-teal-700" /> : <Copy className="w-3.5 h-3.5" />}
                  {waModal.copied ? 'Copied' : 'Copy'}
                </button>
                {emailUrl && (
                  <a
                    href={emailUrl}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md flex items-center gap-1.5 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Email
                  </a>
                )}
                {waStatus.configured && waUrl && (
                  <button
                    type="button"
                    disabled={waSending}
                    onClick={async () => {
                      setWaSending(true);
                      const res = await sendRepairWhatsAppUpdate({
                        ...waModal.payload,
                        customMessage: waModal.message,
                      });
                      setWaSending(false);
                      if (res.sent) {
                        onNotice(
                          `WhatsApp update sent to ${waModal.payload.customerName || waModal.payload.customerPhone}.`
                        );
                        setWaModal(null);
                      } else {
                        setWaModal((prev) =>
                          prev
                            ? { ...prev, errorNote: res.error || 'Failed to send via WhatsApp API.' }
                            : null
                        );
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {waSending ? 'Sending…' : 'Send Auto'}
                  </button>
                )}
                {waUrl ? (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setWaModal(null)}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    WhatsApp
                  </a>
                ) : !emailUrl ? (
                  <button
                    type="button"
                    onClick={() => setWaModal(null)}
                    className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                  >
                    Close
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        );
      })()}
      {/* Customer Repair History Modal */}
      {activeHistoryStats && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-teal-700 shrink-0" />
                  <h3 className="font-display font-semibold text-base text-slate-900 truncate">
                    {activeHistoryStats.customerName}
                  </h3>
                  {activeHistoryStats.totalDevices > 1 && (
                    <span className="text-[11px] font-medium text-teal-700">
                      Returning Customer
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 truncate">
                  {[
                    activeHistoryStats.customerPhone,
                    activeHistoryStats.customerEmail,
                    activeHistoryStats.savedCustomer?.address,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No contact details saved'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close customer history"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-200 bg-slate-50/70 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 text-xs">
              <div className="px-4 py-3">
                <p className="text-[11px] text-slate-500">Devices Booked</p>
                <p className="font-mono tabular-nums font-bold text-lg text-slate-900">
                  {activeHistoryStats.totalDevices}
                </p>
                <p className="text-[10px] text-slate-500">
                  {activeHistoryStats.openDevices} open
                  {activeHistoryStats.cancelledDevices > 0
                    ? ` · ${activeHistoryStats.cancelledDevices} cancelled`
                    : ''}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-[11px] text-slate-500">Total Quoted</p>
                <p className="font-mono tabular-nums font-bold text-lg text-slate-900">
                  {fmt(activeHistoryStats.totalQuoted, currencySymbol)}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-[11px] text-slate-500">Total Paid</p>
                <p className="font-mono tabular-nums font-bold text-lg text-teal-700">
                  {fmt(activeHistoryStats.totalPaid, currencySymbol)}
                </p>
              </div>
              <div className="px-4 py-3">
                <p className="text-[11px] text-slate-500">Balance Due</p>
                <p
                  className={`font-mono tabular-nums font-bold text-lg ${
                    activeHistoryStats.totalBalance > 0 ? 'text-amber-700' : 'text-slate-600'
                  }`}
                >
                  {fmt(activeHistoryStats.totalBalance, currencySymbol)}
                </p>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-white border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
                    <th className="py-2.5 px-4">Ticket / Date</th>
                    <th className="py-2.5 px-3">Device &amp; Code</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Quoted</th>
                    <th className="py-2.5 px-3 text-right">Paid</th>
                    <th className="py-2.5 px-3 text-right">Bal</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeHistoryStats.tickets.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        No repair tickets recorded for this customer yet.
                      </td>
                    </tr>
                  ) : (
                    activeHistoryStats.tickets.map((t) => {
                      const paid = getRepairAmountPaid(t);
                      const statusLabel =
                        POS_REPAIR_STATUSES.find((s) => s.key === t.status)?.label || t.status;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <p className="font-mono font-semibold text-slate-900">{t.ticketNo}</p>
                            <p className="text-[11px] font-mono text-slate-500">{t.dateIso}</p>
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-medium text-slate-900">
                              {t.brand} {t.modelName}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {t.modelCode ? `${t.modelCode} · ` : ''}
                              {t.faultCategory}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {statusLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {fmt(t.totalPrice, currencySymbol)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-700 font-medium whitespace-nowrap">
                            {fmt(paid, currencySymbol)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                              t.balanceDue > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'
                            }`}
                          >
                            {fmt(t.balanceDue, currencySymbol)}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setHistoryTarget(null);
                                    openEditTicket(t);
                                  }}
                                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                                  title="Edit ticket"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {t.customerPhone.trim() && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void triggerWhatsAppUpdate(
                                      {
                                        ticketNo: t.ticketNo,
                                        customerName: t.customerName,
                                        customerPhone: t.customerPhone,
                                        customerEmail: t.customerEmail,
                                        brand: t.brand,
                                        modelName: t.modelName,
                                        modelCode: t.modelCode,
                                        status: t.status,
                                        storeName: t.storeName || store.name,
                                        businessName,
                                        totalPrice: t.totalPrice,
                                        balanceDue: t.balanceDue,
                                        currencySymbol,
                                      },
                                      { forcePreview: true }
                                    )
                                  }
                                  className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                                  title="WhatsApp / Email update"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
              >
                Close
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    openNewTicket(undefined, {
                      customerId: activeHistoryStats.customerId,
                      name: activeHistoryStats.customerName,
                      phone: activeHistoryStats.customerPhone,
                      email: activeHistoryStats.customerEmail,
                    })
                  }
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Book Another Device
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
