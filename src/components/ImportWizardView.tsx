import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Link2,
  RefreshCw,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import {
  EntryCategory,
  ImportBatchDoc,
  ParsedSheetTab,
  RecordCategory,
  SheetColumnMapping,
  SheetTabOverride,
  StoreDivision,
  StoreDoc,
} from '../types/ledger';
import {
  analyzeSheetTab,
  normalizeRecordsFromTab,
} from '../lib/sheetAnalyzer';
import {
  AuthExpiredError,
  extractSpreadsheetId,
  fetchAllTabValues,
  fetchSpreadsheetMetadata,
  listAllSpreadsheets,
} from '../lib/googleSheetsApi';
import { parseCsvToRows } from '../lib/csvParser';
import { importRecordsToFirestore } from '../lib/firestoreStore';
import { DropdownSelect } from './DropdownSelect';

interface ImportWizardViewProps {
  accessToken: string | null;
  existingStores: StoreDoc[];
  importHistory: ImportBatchDoc[];
  onRequestGoogleReconnect: () => Promise<string | null>;
  onImportComplete: () => Promise<void>;
  onNotice: (message: string) => void;
}

const ENTRY_CATEGORIES: { value: EntryCategory; label: string }[] = [
  { value: 'sales', label: 'Sales' },
  { value: 'purchases', label: 'Purchases' },
  { value: 'transactions', label: 'Daily Transactions' },
  { value: 'payments', label: 'Payments' },
  { value: 'employees', label: 'Employees (Taken / Owed)' },
];

export function ImportWizardView({
  accessToken,
  existingStores,
  importHistory,
  onRequestGoogleReconnect,
  onImportComplete,
  onNotice,
}: ImportWizardViewProps) {
  const [discoveredTabs, setDiscoveredTabs] = useState<ParsedSheetTab[]>([]);
  const [overrides, setOverrides] = useState<Record<string, SheetTabOverride>>({});
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());

  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const [linkInput, setLinkInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [editingTab, setEditingTab] = useState<ParsedSheetTab | null>(null);
  const [draftCategory, setDraftCategory] = useState<EntryCategory>('sales');
  const [draftDivision, setDraftDivision] = useState<StoreDivision>('wholesale');
  const [draftStoreName, setDraftStoreName] = useState('');
  const [draftMapping, setDraftMapping] = useState<SheetColumnMapping | null>(null);

  const effectiveTabs = useMemo(() => {
    return discoveredTabs.map((t) => {
      const ov = overrides[t.key];
      if (!ov) return t;
      return analyzeSheetTab({
        spreadsheetId: t.spreadsheetId,
        spreadsheetName: t.spreadsheetName,
        spreadsheetUrl: t.spreadsheetUrl,
        tabMeta: {
          sheetId: t.sheetId,
          title: t.sheetTitle,
          rowCount: t.rowCount,
          colCount: t.colCount,
        },
        rawRows: t.rawRows,
        lastModified: t.lastModified,
        override: ov,
      });
    });
  }, [discoveredTabs, overrides]);

  const ensureToken = async (): Promise<string | null> => {
    if (accessToken) return accessToken;
    return await onRequestGoogleReconnect();
  };

  const handleScanAllDriveSheets = async () => {
    setScanError(null);
    setScanning(true);
    setScanStatus('Connecting to Google Drive…');
    try {
      const tok = await ensureToken();
      if (!tok) {
        setScanError('Google Sheets connection is required to scan your Drive.');
        return;
      }

      setScanStatus('Finding all spreadsheets in your Google Drive…');
      const files = await listAllSpreadsheets(tok);
      if (files.length === 0) {
        setScanStatus(null);
        setScanError('No Google Spreadsheets found in your Drive.');
        return;
      }

      const tabs: ParsedSheetTab[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setScanStatus(`Reading ${i + 1} of ${files.length}: ${f.name}`);
        try {
          const meta = await fetchSpreadsheetMetadata(tok, f.id);
          const vals = await fetchAllTabValues(
            tok,
            f.id,
            meta.tabs.map((t) => t.title)
          );
          for (const tm of meta.tabs) {
            const rawRows = vals[tm.title] || [];
            if (rawRows.length === 0) continue;
            tabs.push(
              analyzeSheetTab({
                spreadsheetId: f.id,
                spreadsheetName: meta.title || f.name,
                spreadsheetUrl: meta.spreadsheetUrl || f.webViewLink,
                tabMeta: tm,
                rawRows,
                lastModified: f.modifiedTime,
              })
            );
          }
        } catch (err) {
          if (err instanceof AuthExpiredError) throw err;
          console.warn(`Skipped ${f.name}:`, err);
        }
      }

      setDiscoveredTabs(tabs);
      setSelectedKeys(new Set(tabs.filter((t) => t.rowCount > 0).map((t) => t.key)));
      setScanStatus(null);
      onNotice(`Discovered ${tabs.length} populated sheet tabs from ${files.length} spreadsheet(s).`);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to scan Drive.');
      setScanStatus(null);
    } finally {
      setScanning(false);
    }
  };

  const handleLinkSingleSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setScanError(null);
    const id = extractSpreadsheetId(linkInput);
    if (!id) {
      setScanError('Paste a valid Google Sheets URL or spreadsheet ID.');
      return;
    }

    setScanning(true);
    setScanStatus('Reading linked spreadsheet…');
    try {
      const tok = await ensureToken();
      if (!tok) {
        setScanError('Google connection cancelled.');
        return;
      }
      const meta = await fetchSpreadsheetMetadata(tok, id);
      const vals = await fetchAllTabValues(
        tok,
        id,
        meta.tabs.map((t) => t.title)
      );
      const newTabs: ParsedSheetTab[] = [];
      for (const tm of meta.tabs) {
        const rawRows = vals[tm.title] || [];
        if (rawRows.length === 0) continue;
        newTabs.push(
          analyzeSheetTab({
            spreadsheetId: id,
            spreadsheetName: meta.title,
            spreadsheetUrl: meta.spreadsheetUrl,
            tabMeta: tm,
            rawRows,
          })
        );
      }

      setDiscoveredTabs((prev) => {
        const existingKeys = new Set(newTabs.map((t) => t.key));
        return [...prev.filter((p) => !existingKeys.has(p.key)), ...newTabs];
      });
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        newTabs.forEach((t) => next.add(t.key));
        return next;
      });
      setLinkInput('');
      setScanStatus(null);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Could not read spreadsheet.');
      setScanStatus(null);
    } finally {
      setScanning(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const added: ParsedSheetTab[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const text = await file.text();
      const rawRows = parseCsvToRows(text);
      if (rawRows.length === 0) continue;
      const cleanName = file.name.replace(/\.csv$/i, '');
      added.push(
        analyzeSheetTab({
          spreadsheetId: `csv_${Date.now()}_${i}`,
          spreadsheetName: 'CSV Upload',
          tabMeta: {
            sheetId: i,
            title: cleanName,
            rowCount: rawRows.length,
            colCount: rawRows[0]?.length || 0,
          },
          rawRows,
        })
      );
    }

    if (added.length > 0) {
      setDiscoveredTabs((prev) => [...prev, ...added]);
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        added.forEach((t) => next.add(t.key));
        return next;
      });
      onNotice(`Loaded ${added.length} CSV file(s) ready for import.`);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const openMapper = (tab: ParsedSheetTab) => {
    setEditingTab(tab);
    setDraftCategory(tab.category === 'general' ? 'sales' : tab.category);
    setDraftDivision(tab.division === 'retail' ? 'retail' : 'wholesale');
    setDraftStoreName(tab.storeName);
    setDraftMapping({ ...tab.mapping });
  };

  const saveMapper = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTab || !draftMapping) return;
    setOverrides((prev) => ({
      ...prev,
      [editingTab.key]: {
        category: draftCategory,
        division: draftDivision,
        storeName: draftStoreName.trim() || editingTab.storeName,
        mapping: draftMapping,
      },
    }));
    setEditingTab(null);
  };

  const handleImportSelected = async () => {
    const chosen = effectiveTabs.filter((t) => selectedKeys.has(t.key));
    if (chosen.length === 0) return;

    setImporting(true);
    setScanError(null);
    setImportStatus('Preparing normalized records…');
    try {
      const batches = chosen.map((tab) => {
        const cat: EntryCategory =
          tab.category === 'general' ? 'sales' : tab.category;
        const div: StoreDivision =
          tab.division === 'retail' ? 'retail' : 'wholesale';
        const records = normalizeRecordsFromTab(tab);
        return {
          spreadsheetId: tab.spreadsheetId,
          spreadsheetName: tab.spreadsheetName,
          sheetTitle: tab.sheetTitle,
          category: cat,
          division: div,
          storeName: tab.storeName,
          records,
        };
      });

      const res = await importRecordsToFirestore({
        batches,
        existingStores,
        onProgress: setImportStatus,
      });

      setImportStatus(null);
      onNotice(
        `Migration complete: created ${res.storesCreated} store(s) and imported ${res.entriesImported} records into LedgerGrid's database. You can now manage 2027 directly here!`
      );
      await onImportComplete();
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Import failed.');
      setImportStatus(null);
    } finally {
      setImporting(false);
    }
  };

  const mappingFields: { key: keyof Omit<SheetColumnMapping, 'headerRowIndex'>; label: string }[] = [
    { key: 'dateCol', label: 'Date Column' },
    { key: 'amountCol', label: 'Amount / Total Column' },
    { key: 'partyCol', label: 'Customer / Supplier Column' },
    { key: 'itemCol', label: 'Item / Description Column' },
    { key: 'quantityCol', label: 'Quantity Column' },
    { key: 'unitPriceCol', label: 'Unit Price Column' },
    { key: 'paymentMethodCol', label: 'Payment Method Column' },
    { key: 'employeeCol', label: 'Employee Name Column' },
    { key: 'takenCol', label: 'Money Taken / Advance Column' },
    { key: 'repaidCol', label: 'Money Repaid Column' },
    { key: 'owedCol', label: 'Money Owed / Balance Column' },
    { key: 'storeCol', label: 'Store / Branch Column' },
    { key: 'statusCol', label: 'Status Column' },
    { key: 'referenceCol', label: 'Invoice / Ref Column' },
    { key: 'notesCol', label: 'Notes Column' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display font-bold text-2xl tracking-tight text-slate-900">
          Import from Google Sheets or CSV
        </h1>
        <p className="text-xs text-slate-500 mt-1">
          Migrate all historical sheets into LedgerGrid's built-in database once—then run
          2027 directly in the app with no spreadsheets needed.
        </p>
      </div>

      {/* Source Action Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display font-semibold text-sm text-slate-900">
                Scan All Google Sheets in Drive
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Automatically reads every spreadsheet and tab in your Google Drive so you
                can review mappings and import them in one click.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleScanAllDriveSheets}
              disabled={scanning || importing}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              {scanning ? 'Scanning Drive…' : 'Scan All Google Sheets'}
            </button>
          </div>

          <form onSubmit={handleLinkSingleSheet} className="pt-2 border-t border-slate-100 flex items-center gap-2">
            <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={linkInput}
              onChange={(e) => setLinkInput(e.target.value)}
              placeholder="Or paste a specific Google Sheet URL / ID"
              className="flex-1 min-w-0 px-3 py-1.5 text-xs border border-slate-300 rounded-md"
            />
            <button
              type="submit"
              disabled={scanning}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer shrink-0"
            >
              Load Sheet
            </button>
          </form>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div className="flex items-start gap-3">
            <Upload className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-display font-semibold text-sm text-slate-900">
                Upload CSV Exports
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Upload one or more `.csv` files exported from Google Sheets or Excel to
                map and import straight into the 2027 database.
              </p>
            </div>
          </div>

          <div className="mt-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              multiple
              onChange={handleCsvUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className="px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Choose CSV Files
            </button>
          </div>
        </div>
      </div>

      {/* Live Status Banners */}
      {(scanStatus || importStatus) && (
        <div className="px-4 py-3 bg-teal-50 border border-teal-200 rounded-md text-xs text-teal-900 flex items-center gap-2.5">
          <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
          <span>{importStatus || scanStatus}</span>
        </div>
      )}

      {scanError && (
        <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          {scanError}
        </div>
      )}

      {/* Discovered Tabs Staging Table */}
      {effectiveTabs.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-semibold text-base text-slate-900">
                Review &amp; Import Staging ({selectedKeys.size} of {effectiveTabs.length} selected)
              </h2>
              <p className="text-xs text-slate-500">
                Confirm the Division (Wholesale/Retail), Store Name, and Category before
                migrating into Firestore.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedKeys(
                    selectedKeys.size === effectiveTabs.length
                      ? new Set()
                      : new Set(effectiveTabs.map((t) => t.key))
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                {selectedKeys.size === effectiveTabs.length ? 'Clear All' : 'Select All'}
              </button>
              <button
                type="button"
                onClick={handleImportSelected}
                disabled={importing || selectedKeys.size === 0}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Database className="w-3.5 h-3.5" />
                {importing ? 'Importing…' : `Import ${selectedKeys.size} Tab(s) to App`}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4 w-10">Use</th>
                  <th className="py-2.5 px-3">Source File / Tab</th>
                  <th className="py-2.5 px-3">Store Name</th>
                  <th className="py-2.5 px-3">Division</th>
                  <th className="py-2.5 px-3">Category</th>
                  <th className="py-2.5 px-3 text-right">Rows</th>
                  <th className="py-2.5 px-4 text-right">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {effectiveTabs.map((tab) => {
                  const checked = selectedKeys.has(tab.key);
                  const displayCat: EntryCategory =
                    tab.category === 'general' ? 'sales' : tab.category;
                  const displayDiv: StoreDivision =
                    tab.division === 'retail' ? 'retail' : 'wholesale';
                  return (
                    <tr key={tab.key} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelect(tab.key)}
                          className="cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <p className="font-medium text-slate-900">{tab.sheetTitle}</p>
                        <p className="text-slate-500 truncate max-w-[220px]">
                          {tab.spreadsheetName}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-800">
                        {tab.storeName}
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <DropdownSelect
                          value={displayDiv}
                          ariaLabel="Tab division"
                          onChange={(val) =>
                            setOverrides((prev) => ({
                              ...prev,
                              [tab.key]: {
                                ...(prev[tab.key] || {}),
                                division: val as StoreDivision,
                              },
                            }))
                          }
                          options={[
                            { value: 'wholesale', label: 'Wholesale' },
                            { value: 'retail', label: 'Retail' },
                          ]}
                          className="px-2.5 py-1 text-xs min-w-[115px]"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-xs">
                        <DropdownSelect
                          value={displayCat}
                          ariaLabel="Tab category"
                          onChange={(val) =>
                            setOverrides((prev) => ({
                              ...prev,
                              [tab.key]: {
                                ...(prev[tab.key] || {}),
                                category: val as RecordCategory,
                              },
                            }))
                          }
                          options={ENTRY_CATEGORIES.map((c) => ({
                            value: c.value,
                            label: c.label,
                          }))}
                          className="px-2.5 py-1 text-xs min-w-[140px]"
                        />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-700">
                        {tab.rowCount}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => openMapper(tab)}
                          className="px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          Columns
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Completed Migration Audit History */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display font-semibold text-base text-slate-900">
            Completed Migrations
          </h2>
          <span className="text-xs text-slate-500">
            {importHistory.length} imported tabs
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Spreadsheet / Tab</th>
                <th className="py-2.5 px-3">Store</th>
                <th className="py-2.5 px-3">Division</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3 text-right">Records</th>
                <th className="py-2.5 px-4 text-right">Imported On</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {importHistory.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                    No sheets imported yet. Scan your Google Drive or upload a CSV above to migrate historical records.
                  </td>
                </tr>
              ) : (
                importHistory.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-700" />
                        {h.sheetTitle}
                      </span>
                      <span className="text-slate-400 ml-1.5">({h.spreadsheetName})</span>
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-700">{h.storeName}</td>
                    <td className="py-2.5 px-3 text-xs capitalize text-slate-600">{h.division}</td>
                    <td className="py-2.5 px-3 text-xs capitalize text-slate-600">{h.category}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-900">
                      {h.recordsImported}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-500">
                      {h.createdAtIso ? h.createdAtIso.slice(0, 10) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Column Mapping Modal */}
      {editingTab && draftMapping && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="font-display font-semibold text-base text-slate-900">
                  Map Columns Before Import
                </h2>
                <p className="text-xs text-slate-500">
                  {editingTab.spreadsheetName} / {editingTab.sheetTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTab(null)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={saveMapper} className="p-6 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <DropdownSelect
                    value={draftCategory}
                    ariaLabel="Category"
                    onChange={(val) => setDraftCategory(val as EntryCategory)}
                    options={ENTRY_CATEGORIES.map((c) => ({
                      value: c.value,
                      label: c.label,
                    }))}
                    className="w-full px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Division
                  </label>
                  <DropdownSelect
                    value={draftDivision}
                    ariaLabel="Division"
                    onChange={(val) => setDraftDivision(val as StoreDivision)}
                    options={[
                      { value: 'wholesale', label: 'Wholesale' },
                      { value: 'retail', label: 'Retail' },
                    ]}
                    className="w-full px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Store Name
                  </label>
                  <input
                    type="text"
                    value={draftStoreName}
                    onChange={(e) => setDraftStoreName(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Header Row (1-based)
                </label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(editingTab.rawRows.length, 10)}
                  value={draftMapping.headerRowIndex + 1}
                  onChange={(e) =>
                    setDraftMapping({
                      ...draftMapping,
                      headerRowIndex: Math.max(0, Number(e.target.value) - 1),
                    })
                  }
                  className="w-28 px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                {mappingFields.map((field) => {
                  const rowHeaders =
                    editingTab.rawRows[draftMapping.headerRowIndex] ||
                    editingTab.headers;
                  return (
                    <div key={field.key}>
                      <label className="block text-xs text-slate-600 mb-1">
                        {field.label}
                      </label>
                      <DropdownSelect
                        value={
                          draftMapping[field.key] === null
                            ? ''
                            : String(draftMapping[field.key])
                        }
                        ariaLabel={field.label}
                        onChange={(val) =>
                          setDraftMapping({
                            ...draftMapping,
                            [field.key]: val === '' ? null : Number(val),
                          })
                        }
                        options={[
                          { value: '', label: '— Not mapped —' },
                          ...rowHeaders.map((h, i) => ({
                            value: String(i),
                            label: `Col ${i + 1}: ${h || '(empty)'}`,
                          })),
                        ]}
                        className="w-full px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTab(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md cursor-pointer"
                >
                  Apply Mapping
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
