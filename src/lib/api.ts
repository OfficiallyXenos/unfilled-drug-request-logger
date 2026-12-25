import { getOrCreateTerminalId } from './branch-storage.ts';

export class ApiError extends Error {
  status: number;
  isNetworkError: boolean;

  constructor(message: string, status = 0, isNetworkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

export function isOfflineError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (error instanceof ApiError) {
    return (
      error.isNetworkError ||
      error.status === 0 ||
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504
    );
  }
  if (error instanceof TypeError) {
    return true;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('auth/network-request-failed') ||
      msg.includes('load failed') ||
      msg.includes('connection unavailable')
    );
  }
  return false;
}

function getTerminalHeaders(): Record<string, string> {
  return {
    'X-Terminal-Id': getOrCreateTerminalId(),
  };
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const authHeaders = getTerminalHeaders();
  const headers: Record<string, string> = {
    ...authHeaders,
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError('Network connection lost.', 0, true);
  }

  const contentType = res.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json')
    ? await res.json().catch(() => null)
    : null;

  if (!res.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed (${res.status})`;
    const isGatewayOffline = res.status === 502 || res.status === 503 || res.status === 504;
    throw new ApiError(message, res.status, isGatewayOffline);
  }

  return data as T;
}

export async function apiDownloadCsv(url: string, fallbackFilename: string): Promise<void> {
  const authHeaders = getTerminalHeaders();
  let res: Response;
  try {
    res = await fetch(url, { headers: authHeaders });
  } catch {
    throw new ApiError('Network connection lost while exporting CSV.', 0, true);
  }
  if (!res.ok) {
    let message = `Export failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore non-JSON error
    }
    throw new ApiError(message, res.status, res.status >= 502);
  }

  const disposition = res.headers.get('content-disposition') ?? '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? fallbackFilename;

  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);
}
