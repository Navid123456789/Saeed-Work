import { auth } from './firebase';
import { PosRepairStatus } from '../types/pos';

export interface WhatsAppServerStatus {
  configured: boolean;
  defaultCountryCode: string;
  usingTemplate: boolean;
}

export interface RepairWhatsAppPayload {
  ticketNo: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  brand: string;
  modelName: string;
  modelCode?: string;
  status: PosRepairStatus;
  storeName: string;
  businessName?: string;
  totalPrice: number;
  balanceDue: number;
  currencySymbol: string;
  customMessage?: string;
}

export interface WhatsAppSendResult {
  sent: boolean;
  notConfigured?: boolean;
  error?: string;
  messageId?: string;
}

export function normalizeWhatsAppPhone(
  rawPhone: string,
  defaultCountryCode = '27'
): string | null {
  const trimmed = String(rawPhone || '').trim();
  if (!trimmed) return null;
  const cc = defaultCountryCode.replace(/\D/g, '') || '27';
  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (!hasPlus && digits.startsWith('0')) {
    digits = `${cc}${digits.slice(1)}`;
  } else if (!hasPlus && digits.length === 9 && cc === '27') {
    digits = `${cc}${digits}`;
  }
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

export function buildRepairWhatsAppMessage(payload: RepairWhatsAppPayload): string {
  const shop = payload.storeName || payload.businessName || 'Repair Centre';
  const device =
    [payload.brand, payload.modelName].filter(Boolean).join(' ').trim() || 'your device';
  const codePart = payload.modelCode ? ` (${payload.modelCode})` : '';
  const fmtMoney = (v: number) =>
    `${payload.currencySymbol}${Number(v || 0).toLocaleString('en-ZA', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  const greeting = payload.customerName ? `Hi ${payload.customerName},` : 'Hello,';
  const ticketLine = `Ticket: ${payload.ticketNo} | Device: ${device}${codePart}`;

  switch (payload.status) {
    case 'intake':
      return `${greeting}\nWe have received your ${device} for repair at ${shop}.\n${ticketLine}\nQuoted Total: ${fmtMoney(payload.totalPrice)}\nBalance Due: ${fmtMoney(payload.balanceDue)}\nWe will update you on WhatsApp as soon as the status changes.`;
    case 'diagnosing':
      return `${greeting}\nOur technician at ${shop} is currently diagnosing your ${device}.\n${ticketLine}\nWe will update you shortly with the next step.`;
    case 'waiting_parts':
      return `${greeting}\nYour ${device} repair at ${shop} is currently waiting for replacement parts.\n${ticketLine}\nWe will notify you as soon as the part arrives and work resumes.`;
    case 'in_repair':
      return `${greeting}\nGood news — your ${device} is now being repaired by our technician at ${shop}.\n${ticketLine}\nWe will message you once it is ready for collection.`;
    case 'ready':
      return `${greeting}\nYour ${device} is READY FOR PICKUP at ${shop}!\n${ticketLine}\nBalance Due: ${fmtMoney(payload.balanceDue)}\nPlease bring your ticket number or ID when collecting.`;
    case 'collected':
      return `${greeting}\nThank you for collecting your ${device} from ${shop}!\n${ticketLine}\nWe appreciate your business.`;
    case 'cancelled':
      return `${greeting}\nYour repair ticket at ${shop} has been marked as Cancelled.\n${ticketLine}\nPlease contact or visit ${shop} if you need to collect your device or have questions.`;
    default:
      return `${greeting}\nUpdate on your ${device} repair at ${shop}.\n${ticketLine}\nStatus: ${payload.status}\nBalance Due: ${fmtMoney(payload.balanceDue)}`;
  }
}

export function buildWhatsAppWebUrl(
  rawPhone: string,
  message: string,
  defaultCountryCode = '27'
): string | null {
  const digits = normalizeWhatsAppPhone(rawPhone, defaultCountryCode);
  if (!digits) return null;
  const safeDigits = digits.replace(/\D/g, '');
  if (!/^\d{8,15}$/.test(safeDigits)) return null;
  return `https://wa.me/${safeDigits}?text=${encodeURIComponent(message)}`;
}

export function isValidRepairEmail(rawEmail: string): boolean {
  const email = String(rawEmail || '').trim();
  if (!email || email.length > 160) return false;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
}

export function buildRepairEmailSubject(payload: RepairWhatsAppPayload): string {
  const device = [payload.brand, payload.modelName].filter(Boolean).join(' ').trim() || 'Device';
  const statusLabels: Record<PosRepairStatus, string> = {
    intake: 'Received / Intake',
    diagnosing: 'Diagnosing',
    waiting_parts: 'Waiting for Parts',
    in_repair: 'In Repair',
    ready: 'Ready for Pickup',
    collected: 'Collected',
    cancelled: 'Cancelled',
  };
  return `Repair Update (${statusLabels[payload.status] || payload.status}): ${payload.ticketNo} — ${device}`;
}

export function buildRepairEmailUrl(
  rawEmail: string,
  subject: string,
  message: string
): string | null {
  const email = String(rawEmail || '').trim();
  if (!isValidRepairEmail(email)) return null;
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
}

export async function fetchWhatsAppServerStatus(): Promise<WhatsAppServerStatus> {
  const user = auth.currentUser;
  if (!user) {
    return { configured: false, defaultCountryCode: '27', usingTemplate: false };
  }
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/whatsapp/status', {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!resp.ok) {
      return { configured: false, defaultCountryCode: '27', usingTemplate: false };
    }
    const data = (await resp.json()) as Partial<WhatsAppServerStatus>;
    return {
      configured: Boolean(data.configured),
      defaultCountryCode:
        typeof data.defaultCountryCode === 'string' && data.defaultCountryCode.trim()
          ? data.defaultCountryCode.trim()
          : '27',
      usingTemplate: Boolean(data.usingTemplate),
    };
  } catch {
    return { configured: false, defaultCountryCode: '27', usingTemplate: false };
  }
}

export async function sendRepairWhatsAppUpdate(
  payload: RepairWhatsAppPayload
): Promise<WhatsAppSendResult> {
  const user = auth.currentUser;
  if (!user) {
    return { sent: false, error: 'Please sign in again before sending WhatsApp updates.' };
  }
  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/whatsapp/send-repair-update', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        toPhone: payload.customerPhone,
        ticketNo: payload.ticketNo,
        customerName: payload.customerName,
        brand: payload.brand,
        modelName: payload.modelName,
        modelCode: payload.modelCode || '',
        status: payload.status,
        storeName: payload.storeName,
        businessName: payload.businessName || '',
        totalPrice: payload.totalPrice,
        balanceDue: payload.balanceDue,
        currencySymbol: payload.currencySymbol,
        customMessage: payload.customMessage || '',
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      sent?: boolean;
      messageId?: string;
      error?: string;
      code?: string;
    };
    if (!resp.ok) {
      return {
        sent: false,
        notConfigured: resp.status === 503 || data.code === 'WHATSAPP_NOT_CONFIGURED',
        error: data.error || `Failed to send WhatsApp update (HTTP ${resp.status}).`,
      };
    }
    return { sent: Boolean(data.sent), messageId: data.messageId };
  } catch {
    return { sent: false, error: 'Unable to reach WhatsApp update service.' };
  }
}
