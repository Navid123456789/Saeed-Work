import { auth } from './firebase';
import { createSupplier, updateSupplier } from './firestoreStore';
import { SupplierCurrency, SupplierDoc } from '../types/ledger';

export interface EnerpizeSyncResult {
  kind: 'ok' | 'error' | 'info';
  message: string;
}

interface RemoteEnerpizeSupplier {
  enerpizeId: string;
  name: string;
  contactName: string;
  phone: string;
  country: string;
  currency: SupplierCurrency;
  notes: string;
  active: boolean;
}

export async function syncSuppliersFromEnerpize(params: {
  suppliers: SupplierDoc[];
  ownerId: string;
  onRefresh: () => Promise<void>;
}): Promise<EnerpizeSyncResult> {
  const { suppliers, ownerId, onRefresh } = params;
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      kind: 'error',
      message: 'Please sign in again before syncing from Enerpize.',
    };
  }

  try {
    const idToken = await currentUser.getIdToken();
    const resp = await fetch('/api/enerpize/suppliers', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    const payload = (await resp.json().catch(() => ({}))) as {
      error?: string;
      syncedAtIso?: string;
      suppliers?: RemoteEnerpizeSupplier[];
    };

    if (!resp.ok) {
      const msg =
        resp.status === 503
          ? 'Enerpize API key is not configured yet. Add ENERPIZE_API_KEY in Settings → Secrets, refresh, and try again.'
          : payload.error || `Failed to sync from Enerpize (HTTP ${resp.status}).`;
      return { kind: 'error', message: msg };
    }

    const incoming = Array.isArray(payload.suppliers) ? payload.suppliers : [];
    const syncedAtIso =
      payload.syncedAtIso && /^\d{4}-\d{2}-\d{2}$/.test(payload.syncedAtIso)
        ? payload.syncedAtIso
        : new Date().toISOString().slice(0, 10);

    if (incoming.length === 0) {
      return {
        kind: 'info',
        message: 'Connected to Enerpize, but no suppliers were returned.',
      };
    }

    const byEnerpizeId = new Map<string, SupplierDoc>();
    const byLowerName = new Map<string, SupplierDoc>();
    for (const s of suppliers) {
      if (s.enerpizeId) byEnerpizeId.set(s.enerpizeId, s);
      byLowerName.set(s.name.trim().toLowerCase(), s);
    }

    let createdCount = 0;
    let updatedCount = 0;

    for (const remote of incoming) {
      const remoteId = (remote.enerpizeId || '').trim();
      const remoteNameKey = (remote.name || '').trim().toLowerCase();
      if (!remoteNameKey) continue;

      const existing =
        (remoteId ? byEnerpizeId.get(remoteId) : undefined) ||
        byLowerName.get(remoteNameKey);

      if (existing) {
        const mergedNotes = remote.notes?.trim()
          ? remote.notes.trim()
          : existing.notes;
        await updateSupplier(existing.id, {
          name: remote.name,
          contactName: remote.contactName || existing.contactName,
          phone: remote.phone || existing.phone,
          country: remote.country || existing.country,
          currency: remote.currency || existing.currency,
          notes: mergedNotes,
          active: remote.active,
          ...(remoteId ? { enerpizeId: remoteId } : {}),
          enerpizeSyncedAt: syncedAtIso,
        });
        updatedCount += 1;
      } else {
        const created = await createSupplier({
          ownerId,
          name: remote.name,
          contactName: remote.contactName,
          phone: remote.phone,
          country: remote.country,
          currency: remote.currency,
          notes: remote.notes,
          active: remote.active,
          ...(remoteId ? { enerpizeId: remoteId } : {}),
          enerpizeSyncedAt: syncedAtIso,
        });
        if (remoteId) byEnerpizeId.set(remoteId, created);
        byLowerName.set(remoteNameKey, created);
        createdCount += 1;
      }
    }

    await onRefresh();
    return {
      kind: 'ok',
      message: `Synced ${incoming.length} supplier${
        incoming.length === 1 ? '' : 's'
      } from Enerpize (${createdCount} new, ${updatedCount} updated).`,
    };
  } catch (err) {
    return {
      kind: 'error',
      message:
        err instanceof Error
          ? err.message
          : 'Unable to sync suppliers from Enerpize right now.',
    };
  }
}
