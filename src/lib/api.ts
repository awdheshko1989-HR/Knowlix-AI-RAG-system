import type { OccupationDomain } from '../../shared/types.ts';

// In-memory session token (never stored in localStorage/sessionStorage)
let sessionToken: string | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (!isFormData && options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: text.slice(0, 200) };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof json.error === 'string' ? json.error : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status, json);
  }

  return json as T;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(sec: number | null): string {
  if (sec === null || Number.isNaN(sec)) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatLocalizedDate(
  iso: string | null | undefined,
  locale = 'en-GB',
  timezone = 'UTC',
  mode: 'iso' | 'locale' = 'iso'
): string {
  if (!iso) return '—';
  if (mode === 'iso') return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      timeZone: timezone,
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

export const OCCUPATION_OPTIONS: Array<{ value: OccupationDomain; label: string }> = [
  { value: 'general', label: 'General Office & Teams' },
  { value: 'manufacturing', label: 'Manufacturing & Quality' },
  { value: 'engineering', label: 'Engineering' },
  { value: 'operations', label: 'Operations & Logistics' },
  { value: 'healthcare_admin', label: 'Healthcare Administration' },
  { value: 'education', label: 'Education & Training' },
  { value: 'research', label: 'Research & Analysis' },
  { value: 'finance', label: 'Finance & Accounting' },
  { value: 'hr', label: 'Human Resources' },
  { value: 'sales', label: 'Sales & Revenue' },
  { value: 'customer_support', label: 'Customer Support' },
  { value: 'construction', label: 'Construction & Field Ops' },
];

export function occupationLabel(value: OccupationDomain | string): string {
  return OCCUPATION_OPTIONS.find((o) => o.value === value)?.label || 'General';
}
