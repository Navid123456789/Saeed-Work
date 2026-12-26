import { PosCustomerDoc, PosRepairDoc } from '../types/pos';
import { normalizeWhatsAppPhone } from './whatsapp';

export interface CustomerRepairStats {
  key: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  savedCustomer: PosCustomerDoc | null;
  totalDevices: number;
  openDevices: number;
  cancelledDevices: number;
  totalQuoted: number;
  totalPaid: number;
  totalBalance: number;
  tickets: PosRepairDoc[];
}

export function normalizeMatchPhone(rawPhone: string, defaultCc = '27'): string {
  const norm = normalizeWhatsAppPhone(rawPhone, defaultCc);
  if (norm) return norm;
  return String(rawPhone || '').replace(/\D/g, '');
}

export function normalizeMatchEmail(rawEmail: string): string {
  return String(rawEmail || '').trim().toLowerCase();
}

/**
 * Matches a returning branch customer by customerId, normalized phone number
 * (so "071 123 4567" and "+27 71 123 4567" match), or exact case-insensitive email.
 */
export function findMatchingBranchCustomer(
  customers: PosCustomerDoc[],
  lookup: { customerId?: string; phone?: string; email?: string },
  defaultCc = '27'
): PosCustomerDoc | null {
  if (lookup.customerId) {
    const byId = customers.find((c) => c.id === lookup.customerId);
    if (byId) return byId;
  }

  const targetPhone = normalizeMatchPhone(lookup.phone || '', defaultCc);
  if (targetPhone.length >= 7) {
    const byPhone = customers.find(
      (c) => normalizeMatchPhone(c.phone, defaultCc) === targetPhone
    );
    if (byPhone) return byPhone;
  }

  const targetEmail = normalizeMatchEmail(lookup.email || '');
  if (targetEmail && targetEmail.includes('@')) {
    const byEmail = customers.find(
      (c) => normalizeMatchEmail(c.email) === targetEmail
    );
    if (byEmail) return byEmail;
  }

  return null;
}

export function getRepairAmountPaid(repair: PosRepairDoc): number {
  const total = Math.max(0, Number(repair.totalPrice) || 0);
  const bal = Math.max(0, Number(repair.balanceDue) || 0);
  return Math.max(0, total - bal);
}

/**
 * Groups all repair tickets for a single customer by customerId, normalized phone,
 * or normalized email so even older tickets without a linked customerId roll up cleanly.
 */
export function getCustomerRepairStats(
  repairs: PosRepairDoc[],
  customers: PosCustomerDoc[],
  target: {
    customerId?: string;
    name?: string;
    phone?: string;
    email?: string;
  },
  defaultCc = '27'
): CustomerRepairStats {
  const matchedCustomer = findMatchingBranchCustomer(
    customers,
    {
      customerId: target.customerId,
      phone: target.phone,
      email: target.email,
    },
    defaultCc
  );

  const matchId = matchedCustomer?.id || target.customerId || '';
  const matchPhone = normalizeMatchPhone(
    matchedCustomer?.phone || target.phone || '',
    defaultCc
  );
  const altPhone = normalizeMatchPhone(target.phone || '', defaultCc);
  const matchEmail = normalizeMatchEmail(matchedCustomer?.email || target.email || '');
  const altEmail = normalizeMatchEmail(target.email || '');

  const tickets = repairs
    .filter((r) => {
      if (matchId && r.customerId && r.customerId === matchId) return true;
      const rPhone = normalizeMatchPhone(r.customerPhone, defaultCc);
      if (rPhone.length >= 7 && (rPhone === matchPhone || rPhone === altPhone)) return true;
      const rEmail = normalizeMatchEmail(r.customerEmail);
      if (rEmail && rEmail.includes('@') && (rEmail === matchEmail || rEmail === altEmail)) {
        return true;
      }
      return false;
    })
    .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.ticketNo.localeCompare(a.ticketNo));

  let totalDevices = 0;
  let openDevices = 0;
  let cancelledDevices = 0;
  let totalQuoted = 0;
  let totalPaid = 0;
  let totalBalance = 0;

  for (const t of tickets) {
    if (t.status === 'cancelled') {
      cancelledDevices += 1;
      continue;
    }
    totalDevices += 1;
    if (t.status !== 'collected') openDevices += 1;
    totalQuoted += Math.max(0, Number(t.totalPrice) || 0);
    totalPaid += getRepairAmountPaid(t);
    totalBalance += Math.max(0, Number(t.balanceDue) || 0);
  }

  return {
    key: matchId || matchPhone || matchEmail || target.name || 'customer',
    customerId: matchId,
    customerName: matchedCustomer?.name || target.name || tickets[0]?.customerName || 'Customer',
    customerPhone: matchedCustomer?.phone || target.phone || tickets[0]?.customerPhone || '',
    customerEmail: matchedCustomer?.email || target.email || tickets[0]?.customerEmail || '',
    savedCustomer: matchedCustomer,
    totalDevices,
    openDevices,
    cancelledDevices,
    totalQuoted,
    totalPaid,
    totalBalance,
    tickets,
  };
}
