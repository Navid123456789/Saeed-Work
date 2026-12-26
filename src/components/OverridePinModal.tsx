import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { UserRole } from '../types/ledger';
import { PosInventorySettingsDoc } from '../types/pos';
import {
  hasAnyOverridePin,
  hashOverridePin,
  isValidOverridePin,
  verifyAnyOverridePin,
} from '../lib/overridePin';
import { savePosOverridePin } from '../lib/posStore';

interface OverridePinModalProps {
  open: boolean;
  role: UserRole;
  ownerId: string;
  inventorySettings?: PosInventorySettingsDoc;
  title?: string;
  description?: string;
  onUnlocked: (unlockedBy: 'owner' | 'manager') => void;
  onPinConfigured?: () => void;
  onClose: () => void;
  onNotice?: (msg: string) => void;
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 30_000;

export function OverridePinModal({
  open,
  role,
  ownerId,
  inventorySettings,
  title = 'Manager / Owner PIN Required',
  description = 'Enter an Owner or Manager PIN to view Est. Cost / Profit for this sale.',
  onUnlocked,
  onPinConfigured,
  onClose,
  onNotice,
}: OverridePinModalProps) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const pinConfigured = hasAnyOverridePin(inventorySettings);
  const canConfigurePin =
    role === 'owner' || role === 'wholesale_manager' || role === 'retail_manager';
  const setupTarget: 'owner' | 'manager' = role === 'owner' ? 'owner' : 'manager';

  useEffect(() => {
    if (!open) {
      setPin('');
      setConfirmPin('');
      setShowPin(false);
      setError('');
      setBusy(false);
    }
  }, [open]);

  useEffect(() => {
    if (lockedUntil <= Date.now()) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [lockedUntil]);

  if (!open) return null;

  const remainingLockSec = Math.max(0, Math.ceil((lockedUntil - nowMs) / 1000));
  const isLockedOut = remainingLockSec > 0;

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut || busy) return;
    if (!pin.trim()) {
      setError('Enter your Owner or Manager PIN.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const matched = await verifyAnyOverridePin(pin, inventorySettings);
      if (matched) {
        setFailedAttempts(0);
        setLockedUntil(0);
        setPin('');
        onUnlocked(matched);
      } else {
        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        setPin('');
        if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
          const until = Date.now() + LOCKOUT_MS;
          setLockedUntil(until);
          setNowMs(Date.now());
          setFailedAttempts(0);
          setError('Too many incorrect PIN attempts. Wait 30 seconds and try again.');
        } else {
          setError(
            `Incorrect PIN (${MAX_FAILED_ATTEMPTS - nextAttempts} attempt${
              MAX_FAILED_ATTEMPTS - nextAttempts === 1 ? '' : 's'
            } remaining).`
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify PIN.');
    } finally {
      setBusy(false);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!isValidOverridePin(pin)) {
      setError('PIN must be 4 to 20 digits or characters.');
      return;
    }
    if (pin.trim() !== confirmPin.trim()) {
      setError('PINs do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { hash, salt } = await hashOverridePin(pin);
      await savePosOverridePin({
        ownerId,
        target: setupTarget,
        hash,
        salt,
      });
      setPin('');
      setConfirmPin('');
      onNotice?.(
        setupTarget === 'owner'
          ? 'Owner override PIN saved securely.'
          : 'Manager override PIN saved securely.'
      );
      onPinConfigured?.();
      onUnlocked(setupTarget);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="override-pin-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-sm w-full overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {pinConfigured ? (
              <Lock className="w-4 h-4 text-teal-700" />
            ) : (
              <KeyRound className="w-4 h-4 text-teal-700" />
            )}
            <h3
              id="override-pin-title"
              className="font-display font-semibold text-sm text-slate-900"
            >
              {pinConfigured ? title : canConfigurePin ? `Set ${setupTarget === 'owner' ? 'Owner' : 'Manager'} PIN` : 'Override PIN Not Set'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Close PIN prompt"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {pinConfigured ? (
          <form onSubmit={handleVerifySubmit} className="p-5 space-y-4 text-xs">
            <p className="text-slate-600 leading-relaxed">{description}</p>

            <div className="space-y-1">
              <label className="font-medium text-slate-700 block">
                Owner or Manager PIN
              </label>
              <div className="relative">
                <input
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="off"
                  autoFocus
                  disabled={isLockedOut || busy}
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Enter PIN"
                  className="w-full pl-3 pr-9 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-md focus:outline-none focus:border-teal-700 disabled:bg-slate-50"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  title={showPin ? 'Hide PIN' : 'Show PIN'}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <p className="text-[11px] font-medium text-red-600 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                {error}
              </p>
            )}

            {isLockedOut && (
              <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                Locked for {remainingLockSec}s due to repeated failed attempts.
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || isLockedOut || !pin.trim()}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Checking…' : 'Unlock'}
              </button>
            </div>
          </form>
        ) : canConfigurePin ? (
          <form onSubmit={handleSetupSubmit} className="p-5 space-y-3.5 text-xs">
            <div className="flex items-start gap-2 bg-teal-50 border border-teal-200 text-teal-900 rounded-md p-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-teal-700" />
              <p className="leading-relaxed">
                No override PIN is configured yet. Create your {setupTarget === 'owner' ? 'Owner' : 'Manager'} PIN (4–20 digits) to protect Est. Cost / Profit on the sales screen.
              </p>
            </div>

            <div className="space-y-1">
              <label className="font-medium text-slate-700 block">New PIN</label>
              <div className="relative">
                <input
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="new-password"
                  autoFocus
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="4–20 digits"
                  className="w-full pl-3 pr-9 py-2 text-sm font-mono tracking-widest border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  title={showPin ? 'Hide PIN' : 'Show PIN'}
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Confirm PIN</span>
              <input
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete="new-password"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
                placeholder="Re-enter PIN"
                className="w-full px-3 py-2 text-sm font-mono tracking-widest border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
              />
            </label>

            {error && (
              <p className="text-[11px] font-medium text-red-600 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Save PIN & Unlock'}
              </button>
            </div>
          </form>
        ) : (
          <div className="p-5 space-y-4 text-xs">
            <p className="text-slate-600 leading-relaxed">
              No Manager or Owner override PIN has been configured yet. Ask your Manager or Owner to set one under <span className="font-semibold text-slate-800">Inventory → Settings</span> before viewing Est. Cost / Profit.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
