import { PosInventorySettingsDoc } from '../types/pos';

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[a-f0-9]+$/.test(clean)) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isValidOverridePin(pin: string): boolean {
  const clean = pin.trim();
  return clean.length >= 4 && clean.length <= 20;
}

async function deriveHashHex(pin: string, saltBytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Secure PIN verification is unavailable in this browser.');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(pin.trim()),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derived = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    KEY_BITS
  );
  return bytesToHex(new Uint8Array(derived));
}

export async function hashOverridePin(
  pin: string
): Promise<{ hash: string; salt: string }> {
  if (!isValidOverridePin(pin)) {
    throw new Error('PIN must be between 4 and 20 digits or characters.');
  }
  const saltBytes = globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await deriveHashHex(pin, saltBytes);
  return { hash, salt: bytesToHex(saltBytes) };
}

export async function verifyOverridePin(
  pin: string,
  expectedHash?: string,
  saltHex?: string
): Promise<boolean> {
  if (!expectedHash || !saltHex || !pin.trim()) return false;
  const saltBytes = hexToBytes(saltHex);
  if (saltBytes.length === 0) return false;
  const candidate = await deriveHashHex(pin, saltBytes);
  return constantTimeEqualHex(candidate, expectedHash.toLowerCase());
}

export function hasAnyOverridePin(settings?: PosInventorySettingsDoc): boolean {
  if (!settings) return false;
  const hasOwner = Boolean(settings.ownerPinHash && settings.ownerPinSalt);
  const hasManager = Boolean(settings.managerPinHash && settings.managerPinSalt);
  return hasOwner || hasManager;
}

export async function verifyAnyOverridePin(
  pin: string,
  settings?: PosInventorySettingsDoc
): Promise<'owner' | 'manager' | null> {
  if (!settings) return null;
  if (
    settings.ownerPinHash &&
    settings.ownerPinSalt &&
    (await verifyOverridePin(pin, settings.ownerPinHash, settings.ownerPinSalt))
  ) {
    return 'owner';
  }
  if (
    settings.managerPinHash &&
    settings.managerPinSalt &&
    (await verifyOverridePin(pin, settings.managerPinHash, settings.managerPinSalt))
  ) {
    return 'manager';
  }
  return null;
}
