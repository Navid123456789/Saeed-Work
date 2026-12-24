import { AlertTriangle, CheckCircle2, Download, ShieldAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PendingConfirmation } from '../types/ledger';

interface ConfirmDialogProps {
  confirmation: PendingConfirmation | null;
  onClose: () => void;
}

export function ConfirmDialog({ confirmation, onClose }: ConfirmDialogProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmInput, setConfirmInput] = useState('');
  const [backupCompleted, setBackupCompleted] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);

  useEffect(() => {
    setConfirmInput('');
    setError(null);
    setSubmitting(false);
    setBackupCompleted(false);
    setDownloadingBackup(false);
  }, [confirmation]);

  if (!confirmation) return null;

  const isDestructive = Boolean(confirmation.destructive);
  const backupReq =
    isDestructive && confirmation.requireBackup && confirmation.requireBackup.recordCount > 0
      ? confirmation.requireBackup
      : null;
  const backupSatisfied = !backupReq || backupCompleted;

  const requiredPhrase = isDestructive
    ? confirmation.requireConfirmText?.trim() || 'DELETE'
    : '';
  const phraseMatched = !isDestructive || confirmInput.trim() === requiredPhrase;
  const canConfirm = backupSatisfied && phraseMatched;

  const handleDownloadBackup = async () => {
    if (!backupReq) return;
    setDownloadingBackup(true);
    setError(null);
    try {
      await backupReq.onDownloadBackup();
      setBackupCompleted(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Backup download failed. Deletion remains locked until backup succeeds.'
      );
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setSubmitting(true);
    setError(null);
    try {
      await confirmation.onConfirm();
      setConfirmInput('');
      setBackupCompleted(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {isDestructive ? (
              <ShieldAlert className="w-5 h-5 mt-0.5 shrink-0 text-red-600" />
            ) : (
              <AlertTriangle className="w-5 h-5 mt-0.5 shrink-0 text-amber-600" />
            )}
            <div>
              <h2
                id="confirm-dialog-title"
                className="font-display font-semibold text-base text-slate-900"
              >
                {confirmation.title}
              </h2>
              <p className="mt-1 text-sm text-slate-600">{confirmation.description}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || downloadingBackup}
            className="text-slate-400 hover:text-slate-600 p-1 rounded cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {confirmation.details.length > 0 && (
          <div className="px-6 py-4 bg-slate-50 border-b border-slate-200">
            <dl className="divide-y divide-slate-200/70 text-sm">
              {confirmation.details.map((item, idx) => (
                <div key={idx} className="py-2 flex items-start justify-between gap-4">
                  <dt className="text-slate-500 shrink-0">{item.label}</dt>
                  <dd className="font-mono text-xs text-slate-900 text-right break-all">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {backupReq && (
          <div
            className={`mx-6 mt-4 p-3.5 rounded-md border space-y-2.5 ${
              backupCompleted
                ? 'bg-emerald-50 border-emerald-200'
                : 'bg-amber-50 border-amber-300'
            }`}
          >
            <div className="flex items-start gap-2">
              {backupCompleted ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
              )}
              <div className="text-xs leading-relaxed">
                <p
                  className={`font-semibold ${
                    backupCompleted ? 'text-emerald-900' : 'text-amber-900'
                  }`}
                >
                  Step 1 of 2 (Required): Back up all {backupReq.recordCount} recorded transaction
                  {backupReq.recordCount === 1 ? '' : 's'}
                </p>
                <p className={backupCompleted ? 'text-emerald-800 mt-0.5' : 'text-amber-800 mt-0.5'}>
                  {backupCompleted
                    ? 'Backup file downloaded. Step 2 below is now unlocked.'
                    : backupReq.helperText ||
                      'This ledger has transactions recorded. You must download a backup (.xlsx) before deletion is allowed.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadBackup}
              disabled={downloadingBackup || submitting}
              className={`w-full py-2 px-3 text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 ${
                backupCompleted
                  ? 'bg-white text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                  : 'bg-amber-600 text-white hover:bg-amber-700'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingBackup
                ? 'Preparing backup…'
                : backupCompleted
                ? `Download Again (${backupReq.label})`
                : backupReq.label}
            </button>
          </div>
        )}

        {isDestructive && (
          <div
            className={`mx-6 mt-4 p-3.5 rounded-md border space-y-2.5 ${
              backupSatisfied
                ? 'bg-red-50 border-red-200'
                : 'bg-slate-50 border-slate-200 opacity-70'
            }`}
          >
            <p
              className={`text-xs font-medium ${
                backupSatisfied ? 'text-red-800' : 'text-slate-600'
              }`}
            >
              {backupReq ? 'Step 2 of 2: ' : ''}
              This action is permanent and cannot be undone. To prevent accidental deletion, type{' '}
              <span className="font-mono font-bold select-all px-1 py-0.5 bg-white border border-red-200 rounded">
                {requiredPhrase}
              </span>{' '}
              below to unlock the delete button.
            </p>
            <input
              type="text"
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              placeholder={
                backupSatisfied
                  ? `Type ${requiredPhrase} to confirm`
                  : 'Complete Step 1 backup download first'
              }
              disabled={submitting || !backupSatisfied}
              autoFocus={backupSatisfied}
              autoComplete="off"
              spellCheck={false}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-red-300 rounded-md text-slate-900 focus:outline-none focus:border-red-600 disabled:bg-slate-100 disabled:border-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
              aria-label={`Type ${requiredPhrase} to confirm deletion`}
            />
          </div>
        )}

        {error && (
          <div className="mx-6 mt-4 px-3 py-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded">
            {error}
          </div>
        )}

        <div className="px-6 py-4 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || downloadingBackup}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting || downloadingBackup || !canConfirm}
            className={`px-4 py-2 text-sm font-semibold text-white rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isDestructive
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-teal-700 hover:bg-teal-800'
            }`}
          >
            {submitting
              ? isDestructive
                ? 'Deleting…'
                : 'Processing…'
              : confirmation.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
