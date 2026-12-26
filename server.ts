import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type SupplierCurrency = 'ZAR' | 'RMB' | 'USD' | 'OTHER';

interface NormalizedEnerpizeSupplier {
  enerpizeId: string;
  supplierNumber: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  country: string;
  currency: SupplierCurrency;
  rawCurrency: string;
  notes: string;
  active: boolean;
}

interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    }
  } catch {
    // Ignore unreadable config file; auth checks will safely reject.
  }
  return {};
}

const firebaseConfig = loadFirebaseConfig();

function getEnerpizeBaseUrl(): string {
  const raw = (process.env.ENERPIZE_BASE_URL || 'https://cellcentre.co.za').trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('ENERPIZE_BASE_URL must be a valid https:// URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('ENERPIZE_BASE_URL must use https://.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('ENERPIZE_BASE_URL cannot point to a private or local network address.');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

function mapCurrency(rawCode: string): SupplierCurrency {
  const code = rawCode.trim().toUpperCase();
  if (code === 'ZAR' || code === 'R' || code === 'RAND') return 'ZAR';
  if (code === 'RMB' || code === 'CNY' || code === 'YUAN') return 'RMB';
  if (code === 'USD' || code === 'US$') return 'USD';
  return 'ZAR';
}

function cleanText(val: unknown, maxLen: number): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function normalizeEnerpizeSupplier(rawWrapper: unknown): NormalizedEnerpizeSupplier | null {
  if (!rawWrapper || typeof rawWrapper !== 'object') return null;
  const wrapper = rawWrapper as Record<string, unknown>;
  const s =
    wrapper.Supplier && typeof wrapper.Supplier === 'object'
      ? (wrapper.Supplier as Record<string, unknown>)
      : wrapper;

  const rawId = s.id !== undefined && s.id !== null ? String(s.id).trim() : '';
  const supplierNumber =
    s.supplier_number !== undefined && s.supplier_number !== null
      ? String(s.supplier_number).trim()
      : '';
  const businessName = cleanText(s.business_name, 120);
  const contactName = cleanText([s.first_name, s.last_name].filter(Boolean).join(' '), 120);
  const displayName = businessName || contactName;
  if (!displayName) return null;

  const phone = cleanText([s.phone1, s.phone2].filter(Boolean).join(' / '), 60);
  const email = cleanText(s.email, 120);
  const country = cleanText(s.country_code || s.country, 80);
  const rawCurrency = cleanText(s.default_currency_code, 10).toUpperCase();
  const currency = rawCurrency ? mapCurrency(rawCurrency) : 'ZAR';

  const existingNotes = cleanText(s.notes, 200);
  const noteParts: string[] = [];
  if (email && !existingNotes.toLowerCase().includes(email.toLowerCase())) {
    noteParts.push(email);
  }
  if (rawCurrency && currency !== rawCurrency && !['ZAR', 'RMB', 'CNY', 'USD'].includes(rawCurrency)) {
    noteParts.push(`Currency: ${rawCurrency}`);
  }
  if (existingNotes) {
    noteParts.push(existingNotes);
  }
  const notes = noteParts.join(' · ').slice(0, 300);

  const isSuspended = s.suspend === true || s.suspend === 1 || s.suspend === '1';

  return {
    enerpizeId: rawId,
    supplierNumber,
    name: displayName,
    contactName: businessName ? contactName : '',
    phone,
    email,
    country,
    currency,
    rawCurrency,
    notes,
    active: !isSuspended,
  };
}

async function verifyFirebaseAuth(
  req: express.Request,
  res: express.Response
): Promise<{ uid: string; email: string } | null> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in and try again.' });
    return null;
  }
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken || idToken.length < 20) {
    res.status(401).json({ error: 'Invalid sign-in session. Please refresh and sign in again.' });
    return null;
  }
  const apiKey = firebaseConfig.apiKey || process.env.VITE_FIREBASE_API_KEY || '';
  if (!apiKey) {
    res.status(500).json({ error: 'Server auth configuration is missing.' });
    return null;
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) {
      res.status(401).json({ error: 'Your sign-in session has expired. Please sign in again.' });
      return null;
    }
    const payload = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; disabled?: boolean }>;
    };
    const user = payload.users?.[0];
    if (!user || !user.localId || user.disabled) {
      res.status(403).json({ error: 'Account is not permitted to access this sync.' });
      return null;
    }
    return { uid: user.localId, email: user.email || '' };
  } catch {
    res.status(502).json({ error: 'Unable to verify your sign-in session right now.' });
    return null;
  }
}

async function fetchEnerpizeSuppliers(): Promise<{
  suppliers: NormalizedEnerpizeSupplier[];
  totalResults: number;
  pagesFetched: number;
  baseUrl: string;
}> {
  const apiKey = (process.env.ENERPIZE_API_KEY || '').trim();
  const bearerToken = (process.env.ENERPIZE_BEARER_TOKEN || '').trim();
  if (!apiKey) {
    const err = new Error('Enerpize API key is not configured on the server yet.');
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const baseUrl = getEnerpizeBaseUrl();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    APIKEY: apiKey,
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  const allSuppliers: NormalizedEnerpizeSupplier[] = [];
  const limit = 100;
  const maxPages = 25;
  let page = 1;
  let pageCount = 1;
  let totalResults = 0;

  const candidateBuilders: Array<{
    label: string;
    build: (p: number) => string;
  }> = [
    {
      label: '/api2/suppliers.json',
      build: (p) => `${baseUrl}/api2/suppliers.json?limit=${limit}&page=${p}`,
    },
    {
      label: '/api2/suppliers',
      build: (p) => `${baseUrl}/api2/suppliers?limit=${limit}&page=${p}`,
    },
    {
      label: '/api2/suppliers/',
      build: (p) => `${baseUrl}/api2/suppliers/?limit=${limit}&page=${p}`,
    },
    {
      label: '/api2/suppliers.json (no limit)',
      build: (p) => `${baseUrl}/api2/suppliers.json?page=${p}`,
    },
    {
      label: '/api2/suppliers (no limit)',
      build: (p) => `${baseUrl}/api2/suppliers?page=${p}`,
    },
    {
      label: '/api2/suppliers/ (no limit)',
      build: (p) => `${baseUrl}/api2/suppliers/?page=${p}`,
    },
  ];

  let activeBuilder: { label: string; build: (p: number) => string } | null = null;
  let workingEndpointLabel = '';

  while (page <= pageCount && page <= maxPages) {
    let resp: Response | null = null;
    let lastEndpoint = '';
    let lastStatus = 0;
    let lastSnippet = '';

    if (activeBuilder) {
      lastEndpoint = activeBuilder.build(page);
      resp = await fetch(lastEndpoint, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(20000),
      });
      lastStatus = resp.status;
    } else {
      const triedLabels: string[] = [];
      for (const candidate of candidateBuilders) {
        const candidateUrl = candidate.build(page);
        triedLabels.push(candidate.label);
        lastEndpoint = candidateUrl;
        const attemptResp = await fetch(candidateUrl, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(20000),
        });
        lastStatus = attemptResp.status;
        if (attemptResp.status === 404) {
          lastSnippet = cleanText(await attemptResp.text().catch(() => ''), 140);
          continue;
        }
        resp = attemptResp;
        activeBuilder = candidate;
        workingEndpointLabel = candidate.label;
        break;
      }

      if (!resp) {
        const detail = lastSnippet ? ` Details: ${lastSnippet}` : '';
        const err = new Error(
          `Enerpize returned HTTP 404 on ${baseUrl} (tried ${triedLabels.join(', ')}). Confirm the exact path under "GET All Suppliers" in Enerpize API Docs, and verify ENERPIZE_BASE_URL (currently ${baseUrl}).${detail}`
        );
        (err as Error & { statusCode?: number }).statusCode = 404;
        throw err;
      }
    }

    if (resp.status === 401 || resp.status === 403) {
      const err = new Error(
        bearerToken
          ? `Enerpize rejected the API credentials (${resp.status}) at ${workingEndpointLabel || lastEndpoint}. Double-check ENERPIZE_API_KEY and ENERPIZE_BEARER_TOKEN.`
          : `Enerpize rejected authentication (${resp.status}) at ${workingEndpointLabel || lastEndpoint}. Double-check ENERPIZE_API_KEY in Settings → Secrets.`
      );
      (err as Error & { statusCode?: number }).statusCode = resp.status;
      throw err;
    }

    if (!resp.ok) {
      const bodySnippet = cleanText(await resp.text().catch(() => ''), 140);
      const err = new Error(
        `Enerpize returned HTTP ${lastStatus || resp.status} from ${workingEndpointLabel || lastEndpoint}.${bodySnippet ? ` Details: ${bodySnippet}` : ''}`
      );
      (err as Error & { statusCode?: number }).statusCode = 502;
      throw err;
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const rawText = await resp.text();
    let json: {
      data?: unknown;
      pagination?: { page?: number; page_count?: number; total_results?: number };
    };
    try {
      json = JSON.parse(rawText) as {
        data?: unknown;
        pagination?: { page?: number; page_count?: number; total_results?: number };
      };
    } catch {
      const err = new Error(
        `Enerpize returned non-JSON content (${contentType || 'unknown'}) from ${workingEndpointLabel || lastEndpoint}. Check that ENERPIZE_BASE_URL points to your Enerpize domain.`
      );
      (err as Error & { statusCode?: number }).statusCode = 502;
      throw err;
    }

    const rawData = json?.data;
    const items: unknown[] = Array.isArray(rawData)
      ? rawData
      : rawData && typeof rawData === 'object'
      ? [rawData]
      : [];

    for (const item of items) {
      const norm = normalizeEnerpizeSupplier(item);
      if (norm) allSuppliers.push(norm);
    }

    if (json?.pagination) {
      const pc = Number(json.pagination.page_count);
      const tr = Number(json.pagination.total_results);
      if (Number.isFinite(pc) && pc >= 1) pageCount = pc;
      if (Number.isFinite(tr) && tr >= 0) totalResults = tr;
    } else if (items.length < limit) {
      break;
    }

    if (items.length === 0) break;
    page += 1;
  }

  return {
    suppliers: allSuppliers,
    totalResults: totalResults || allSuppliers.length,
    pagesFetched: Math.max(1, page - 1),
    baseUrl,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/enerpize/status', async (req, res) => {
    const authUser = await verifyFirebaseAuth(req, res);
    if (!authUser) return;

    let baseUrl = 'https://cellcentre.co.za';
    try {
      baseUrl = getEnerpizeBaseUrl();
    } catch {
      baseUrl = 'Invalid URL';
    }
    res.json({
      configured: Boolean((process.env.ENERPIZE_API_KEY || '').trim()),
      hasBearerToken: Boolean((process.env.ENERPIZE_BEARER_TOKEN || '').trim()),
      baseUrl,
    });
  });

  app.get('/api/enerpize/suppliers', async (req, res) => {
    const authUser = await verifyFirebaseAuth(req, res);
    if (!authUser) return;

    try {
      const result = await fetchEnerpizeSuppliers();
      res.json({
        ...result,
        syncedAtIso: new Date().toISOString().slice(0, 10),
      });
    } catch (err) {
      const status =
        typeof (err as Error & { statusCode?: number }).statusCode === 'number'
          ? (err as Error & { statusCode?: number }).statusCode!
          : 500;
      const message =
        err instanceof Error ? err.message : 'Failed to connect to Enerpize suppliers API.';
      res.status(status).json({ error: message });
    }
  });

  const VALID_REPAIR_STATUSES = new Set([
    'intake',
    'diagnosing',
    'waiting_parts',
    'in_repair',
    'ready',
    'collected',
    'cancelled',
  ]);

  const STATUS_LABELS: Record<string, string> = {
    intake: 'Received / Intake',
    diagnosing: 'Being Diagnosed',
    waiting_parts: 'Waiting for Parts',
    in_repair: 'In Repair',
    ready: 'Ready for Pickup',
    collected: 'Collected',
    cancelled: 'Cancelled',
  };

  function getWhatsAppConfig(): {
    configured: boolean;
    accessToken: string;
    phoneNumberId: string;
    apiVersion: string;
    defaultCountryCode: string;
    templateName: string;
    templateLang: string;
  } {
    const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    const rawPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    const phoneNumberId = /^\d{5,30}$/.test(rawPhoneId) ? rawPhoneId : '';
    const rawVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
    const apiVersion = /^v\d{1,2}\.\d{1,2}$/.test(rawVersion) ? rawVersion : 'v21.0';
    const rawCc = (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || '27').replace(/\D/g, '');
    const defaultCountryCode = rawCc.length >= 1 && rawCc.length <= 4 ? rawCc : '27';
    const rawTpl = (process.env.WHATSAPP_TEMPLATE_NAME || '').trim();
    const templateName = /^[a-z0-9_]{1,120}$/.test(rawTpl) ? rawTpl : '';
    const rawLang = (process.env.WHATSAPP_TEMPLATE_LANG || 'en').trim();
    const templateLang = /^[a-zA-Z_-]{2,10}$/.test(rawLang) ? rawLang : 'en';
    return {
      configured: Boolean(accessToken && phoneNumberId),
      accessToken,
      phoneNumberId,
      apiVersion,
      defaultCountryCode,
      templateName,
      templateLang,
    };
  }

  function normalizePhoneToE164Digits(rawPhone: string, defaultCc: string): string | null {
    const trimmed = String(rawPhone || '').trim();
    if (!trimmed) return null;
    const hasPlus = trimmed.startsWith('+');
    let digits = trimmed.replace(/\D/g, '');
    if (!digits) return null;
    if (digits.startsWith('00')) {
      digits = digits.slice(2);
    } else if (!hasPlus && digits.startsWith('0')) {
      digits = `${defaultCc}${digits.slice(1)}`;
    } else if (!hasPlus && digits.length === 9 && defaultCc === '27') {
      digits = `${defaultCc}${digits}`;
    }
    if (digits.length < 8 || digits.length > 15) return null;
    return digits;
  }

  function buildServerRepairMessage(params: {
    businessName: string;
    storeName: string;
    customerName: string;
    ticketNo: string;
    brand: string;
    modelName: string;
    modelCode: string;
    status: string;
    totalPrice: number;
    balanceDue: number;
    currencySymbol: string;
    customMessage?: string;
  }): string {
    const custom = params.customMessage
      ? String(params.customMessage)
          .replace(/\r\n/g, '\n')
          .replace(/[^\S\n]+/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
          .slice(0, 1000)
      : '';
    if (custom) return custom;

    const shop = params.storeName || params.businessName || 'Repair Centre';
    const device = [params.brand, params.modelName].filter(Boolean).join(' ').trim() || 'your device';
    const codePart = params.modelCode ? ` (${params.modelCode})` : '';
    const balStr = `${params.currencySymbol}${params.balanceDue.toLocaleString('en-ZA', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
    const totalStr = `${params.currencySymbol}${params.totalPrice.toLocaleString('en-ZA', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

    const greeting = params.customerName ? `Hi ${params.customerName},` : 'Hello,';
    const ticketLine = `Ticket: ${params.ticketNo} | Device: ${device}${codePart}`;

    switch (params.status) {
      case 'intake':
        return `${greeting}\nWe have received your ${device} for repair at ${shop}.\n${ticketLine}\nQuoted Total: ${totalStr}\nBalance Due: ${balStr}\nWe will update you on WhatsApp as soon as the status changes.`;
      case 'diagnosing':
        return `${greeting}\nOur technician at ${shop} is currently diagnosing your ${device}.\n${ticketLine}\nWe will update you shortly with the next step.`;
      case 'waiting_parts':
        return `${greeting}\nYour ${device} repair at ${shop} is currently waiting for replacement parts.\n${ticketLine}\nWe will notify you as soon as the part arrives and work resumes.`;
      case 'in_repair':
        return `${greeting}\nGood news — your ${device} is now being repaired by our technician at ${shop}.\n${ticketLine}\nWe will message you once it is ready for collection.`;
      case 'ready':
        return `${greeting}\nYour ${device} is READY FOR PICKUP at ${shop}!\n${ticketLine}\nBalance Due: ${balStr}\nPlease bring your ticket number or ID when collecting.`;
      case 'collected':
        return `${greeting}\nThank you for collecting your ${device} from ${shop}!\n${ticketLine}\nWe appreciate your business.`;
      case 'cancelled':
        return `${greeting}\nYour repair ticket at ${shop} has been marked as Cancelled.\n${ticketLine}\nPlease contact or visit ${shop} if you need to collect your device or have questions.`;
      default:
        return `${greeting}\nUpdate on your ${device} repair at ${shop}.\n${ticketLine}\nStatus: ${STATUS_LABELS[params.status] || params.status}\nBalance Due: ${balStr}`;
    }
  }

  app.get('/api/whatsapp/status', async (req, res) => {
    const authUser = await verifyFirebaseAuth(req, res);
    if (!authUser) return;

    const cfg = getWhatsAppConfig();
    res.json({
      configured: cfg.configured,
      defaultCountryCode: cfg.defaultCountryCode,
      usingTemplate: Boolean(cfg.templateName),
    });
  });

  app.post('/api/whatsapp/send-repair-update', async (req, res) => {
    const authUser = await verifyFirebaseAuth(req, res);
    if (!authUser) return;

    const cfg = getWhatsAppConfig();
    if (!cfg.configured) {
      res.status(503).json({
        error:
          'WhatsApp Cloud API is not configured on the server yet. Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Settings → Secrets.',
        code: 'WHATSAPP_NOT_CONFIGURED',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const toDigits = normalizePhoneToE164Digits(String(body.toPhone || ''), cfg.defaultCountryCode);
    if (!toDigits) {
      res.status(400).json({ error: 'Invalid customer phone number for WhatsApp.' });
      return;
    }

    const rawStatus = cleanText(body.status, 32).toLowerCase();
    if (!VALID_REPAIR_STATUSES.has(rawStatus)) {
      res.status(400).json({ error: 'Invalid repair status.' });
      return;
    }

    const ticketNo = cleanText(body.ticketNo, 40);
    if (!ticketNo) {
      res.status(400).json({ error: 'Ticket number is required.' });
      return;
    }

    const customerName = cleanText(body.customerName, 120);
    const brand = cleanText(body.brand, 60);
    const modelName = cleanText(body.modelName, 120);
    const modelCode = cleanText(body.modelCode, 120);
    const storeName = cleanText(body.storeName, 120);
    const businessName = cleanText(body.businessName, 120);
    const currencySymbol = cleanText(body.currencySymbol, 6) || 'R';
    const rawTotal = Number(body.totalPrice);
    const rawBalance = Number(body.balanceDue);
    const totalPrice = Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.min(rawTotal, 10_000_000) : 0;
    const balanceDue = Number.isFinite(rawBalance) && rawBalance >= 0 ? Math.min(rawBalance, 10_000_000) : 0;
    const customMessage =
      typeof body.customMessage === 'string' && body.customMessage.trim()
        ? body.customMessage.trim().slice(0, 1200)
        : '';

    const messageText = buildServerRepairMessage({
      businessName,
      storeName,
      customerName,
      ticketNo,
      brand,
      modelName,
      modelCode,
      status: rawStatus,
      totalPrice,
      balanceDue,
      currencySymbol,
      customMessage,
    });

    const deviceLabel = [brand, modelName].filter(Boolean).join(' ').trim() || 'Device';
    const statusLabel = STATUS_LABELS[rawStatus] || rawStatus;
    const balanceText = `${currencySymbol}${balanceDue.toLocaleString('en-ZA', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

    const graphPayload = cfg.templateName
      ? {
          messaging_product: 'whatsapp',
          to: toDigits,
          type: 'template',
          template: {
            name: cfg.templateName,
            language: { code: cfg.templateLang },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: customerName || 'Customer' },
                  { type: 'text', text: ticketNo },
                  { type: 'text', text: deviceLabel },
                  { type: 'text', text: statusLabel },
                  { type: 'text', text: balanceText },
                ],
              },
            ],
          },
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: toDigits,
          type: 'text',
          text: {
            preview_url: false,
            body: messageText,
          },
        };

    try {
      const metaUrl = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
      const metaResp = await fetch(metaUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(graphPayload),
        signal: AbortSignal.timeout(15000),
      });

      const metaJson = (await metaResp.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string; code?: number };
      };

      if (!metaResp.ok) {
        const errMsg = cleanText(metaJson?.error?.message, 200) || `WhatsApp API returned HTTP ${metaResp.status}.`;
        res.status(502).json({ error: errMsg });
        return;
      }

      res.json({
        sent: true,
        messageId: metaJson.messages?.[0]?.id || '',
        to: toDigits,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach WhatsApp Cloud API right now.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });

    // Vite 8's /@vite/client unconditionally attempts a WebSocket connection even when
    // server.hmr and server.ws are false. Skip that connect call in middleware mode.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR disabled: skip WebSocket connect */'
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '/* HMR disabled: skip forwardConsole WS */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return undefined;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`LedgerGrid server listening on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
