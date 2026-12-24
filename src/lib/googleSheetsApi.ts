import { DriveSpreadsheetFile } from '../types/ledger';

export class AuthExpiredError extends Error {
  constructor(message = 'Your Google session expired. Please sign in again.') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export interface SheetTabMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  colCount: number;
}

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl?: string;
  tabs: SheetTabMeta[];
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

async function apiFetch<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });

  if (res.status === 401) {
    throw new AuthExpiredError();
  }

  if (!res.ok) {
    let errMsg = `Google API error (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) {
        errMsg = errBody.error.message;
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(errMsg);
  }

  return (await res.json()) as T;
}

/**
 * Discovers ALL non-trashed Google Sheets spreadsheets accessible in the user's Drive.
 */
export async function listAllSpreadsheets(
  accessToken: string,
  maxPages = 5
): Promise<DriveSpreadsheetFile[]> {
  const results: DriveSpreadsheetFile[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const params = new URLSearchParams({
      q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
      fields:
        'nextPageToken,files(id,name,modifiedTime,webViewLink,owners(emailAddress))',
      orderBy: 'modifiedTime desc',
      pageSize: '100',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const data = await apiFetch<{
      nextPageToken?: string;
      files?: Array<{
        id: string;
        name: string;
        modifiedTime?: string;
        webViewLink?: string;
        owners?: Array<{ emailAddress?: string }>;
      }>;
    }>(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, accessToken);

    if (data.files) {
      for (const file of data.files) {
        results.push({
          id: file.id,
          name: file.name,
          modifiedTime: file.modifiedTime,
          webViewLink: file.webViewLink,
          ownerEmail: file.owners?.[0]?.emailAddress,
        });
      }
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return results;
}

/**
 * Reads metadata (actual tab names, grid dimensions) for a spreadsheet.
 * Never hardcodes "Sheet1".
 */
export async function fetchSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMeta> {
  const fields =
    'spreadsheetId,properties.title,spreadsheetUrl,sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))';
  const data = await apiFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=${encodeURIComponent(fields)}`,
    accessToken
  );

  const tabs: SheetTabMeta[] = (data.sheets || [])
    .filter((s) => Boolean(s.properties?.title))
    .map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: s.properties?.title || 'Untitled',
      rowCount: s.properties?.gridProperties?.rowCount ?? 0,
      colCount: s.properties?.gridProperties?.columnCount ?? 0,
    }));

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    spreadsheetUrl: data.spreadsheetUrl,
    tabs,
  };
}

function escapeSheetTitleForRange(title: string): string {
  const escaped = title.replace(/'/g, "''");
  return `'${escaped}'!A1:AZ2500`;
}

/**
 * Batch-reads values for all tabs in a spreadsheet (chunked for API safety).
 */
export async function fetchAllTabValues(
  accessToken: string,
  spreadsheetId: string,
  tabTitles: string[]
): Promise<Record<string, string[][]>> {
  const output: Record<string, string[][]> = {};
  if (tabTitles.length === 0) return output;

  const chunkSize = 15;
  for (let i = 0; i < tabTitles.length; i += chunkSize) {
    const chunk = tabTitles.slice(i, i + chunkSize);
    const params = new URLSearchParams();
    for (const title of chunk) {
      params.append('ranges', escapeSheetTitleForRange(title));
    }
    params.set('valueRenderOption', 'FORMATTED_VALUE');

    const data = await apiFetch<{
      valueRanges?: Array<{
        range?: string;
        values?: string[][];
      }>;
    }>(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchGet?${params.toString()}`,
      accessToken
    );

    const valueRanges = data.valueRanges || [];
    chunk.forEach((title, idx) => {
      const values = valueRanges[idx]?.values || [];
      output[title] = values.map((row) => row.map((cell) => String(cell ?? '')));
    });
  }

  return output;
}

/**
 * Appends a single row to a specific spreadsheet tab.
 */
export async function appendRowToSheet(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  values: (string | number)[]
): Promise<{ updatedRange?: string }> {
  const escaped = tabTitle.replace(/'/g, "''");
  const range = encodeURIComponent(`'${escaped}'!A:AZ`);
  const data = await apiFetch<{ updates?: { updatedRange?: string } }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ values: [values] }),
    }
  );
  return { updatedRange: data.updates?.updatedRange };
}

/**
 * Updates an existing row (1-based index) inside a specific tab.
 */
export async function updateSheetRow(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  rowIndex1Based: number,
  values: (string | number)[]
): Promise<void> {
  const escaped = tabTitle.replace(/'/g, "''");
  const endColIndex = Math.max(values.length, 1);
  const endColLetter = columnIndexToLetter(endColIndex - 1);
  const range = encodeURIComponent(
    `'${escaped}'!A${rowIndex1Based}:${endColLetter}${rowIndex1Based}`
  );
  await apiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${range}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values: [values] }),
    }
  );
}

/**
 * Creates a new Google Spreadsheet populated with rows (e.g., for monthly financial reports or master store config).
 */
export async function createSpreadsheetWithData(
  accessToken: string,
  spreadsheetTitle: string,
  tabTitle: string,
  rows: (string | number)[][]
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  const created = await apiFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
  }>('https://sheets.googleapis.com/v4/spreadsheets', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: spreadsheetTitle },
      sheets: [{ properties: { title: tabTitle } }],
    }),
  });

  if (rows.length > 0) {
    const escaped = tabTitle.replace(/'/g, "''");
    const range = encodeURIComponent(`'${escaped}'!A1`);
    await apiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        created.spreadsheetId
      )}/values/${range}?valueInputOption=USER_ENTERED`,
      accessToken,
      {
        method: 'PUT',
        body: JSON.stringify({ values: rows }),
      }
    );
  }

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl:
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
  };
}

/**
 * Adds a new tab (or replaces values if tab exists) in an existing spreadsheet to write a report.
 */
export async function writeReportTabToSpreadsheet(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  rows: (string | number)[][]
): Promise<void> {
  const meta = await fetchSpreadsheetMetadata(accessToken, spreadsheetId);
  const exists = meta.tabs.some(
    (t) => t.title.toLowerCase() === tabTitle.toLowerCase()
  );

  if (!exists) {
    await apiFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: tabTitle,
                },
              },
            },
          ],
        }),
      }
    );
  }

  const escaped = tabTitle.replace(/'/g, "''");
  const range = encodeURIComponent(`'${escaped}'!A1`);
  await apiFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${range}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({ values: rows }),
    }
  );
}

export function columnIndexToLetter(index: number): string {
  let result = '';
  let n = index;
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}
