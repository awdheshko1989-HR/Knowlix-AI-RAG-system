import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import path from 'path';

// Ephemeral fallback signing secret if SESSION_SECRET is unset (never hardcoded)
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || process.env.SUPABASE_SECRET_KEY || EPHEMERAL_SECRET;
}

/**
 * Hash a user password using scrypt with a unique random salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Constant-time password verification.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

/**
 * Sign a short-lived opaque HMAC token (sessions, password reset, email confirm, expiring file downloads).
 */
export function signToken(payload: Record<string, unknown>, ttlSeconds: number): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken<T extends Record<string, unknown>>(token: string): (T & { exp: number }) | null {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', getSigningSecret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { exp: number };
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function sha256Text(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Strict path confinement helper to prevent path traversal.
 */
export function safeResolveWithin(baseDir: string, ...segments: string[]): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, ...segments);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Blocked unsafe file path access');
  }
  return resolved;
}

export function sanitizeFileName(raw: string): string {
  const base = path.basename(raw || 'document');
  const clean = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return clean.slice(0, 120) || 'document';
}

/**
 * Lightweight binary signature verification so renamed executables/corrupt files are rejected cleanly.
 */
export function validateFileMagicBytes(ext: string, buffer: Buffer): { valid: boolean; reason?: string } {
  if (buffer.length === 0) {
    return { valid: false, reason: 'The uploaded file is empty.' };
  }
  const head = buffer.subarray(0, 16);
  const asciiHead = head.toString('latin1');

  // Block common executable headers regardless of extension
  if (
    (head[0] === 0x4d && head[1] === 0x5a) || // PE/EXE
    (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) || // ELF
    (head[0] === 0xca && head[1] === 0xfe && head[2] === 0xba && head[3] === 0xbe) // Mach-O
  ) {
    return { valid: false, reason: 'Executable files are not permitted.' };
  }

  if (ext === '.pdf' && !asciiHead.includes('%PDF-')) {
    return { valid: false, reason: 'File has a .pdf extension but does not appear to be a valid PDF document.' };
  }
  if ((ext === '.docx' || ext === '.xlsx') && !(head[0] === 0x50 && head[1] === 0x4b)) {
    return { valid: false, reason: `File has a ${ext} extension but is not a valid Office Open XML archive.` };
  }
  if (ext === '.png' && !(head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47)) {
    return { valid: false, reason: 'File does not match a valid PNG image header.' };
  }
  if ((ext === '.jpg' || ext === '.jpeg') && !(head[0] === 0xff && head[1] === 0xd8)) {
    return { valid: false, reason: 'File does not match a valid JPEG image header.' };
  }
  if (ext === '.webp' && !(asciiHead.startsWith('RIFF') && buffer.subarray(8, 12).toString('latin1') === 'WEBP')) {
    return { valid: false, reason: 'File does not match a valid WEBP image header.' };
  }
  return { valid: true };
}

/**
 * Neutralize obvious prompt-injection control tokens inside untrusted document excerpts
 * while preserving the underlying readable text.
 */
export function frameUntrustedExcerpt(excerpt: string): string {
  return excerpt
    .replace(/<\/?(?:system|instruction|developer|assistant|prompt)[^>]*>/gi, '[bracketed-tag]')
    .trim();
}

export function isPrivateIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (normalized === '::1' || normalized === '0.0.0.0' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80:')) return true;
  if (normalized.startsWith('::ffff:')) {
    return isPrivateIp(normalized.slice(7));
  }
  if (net.isIPv4(normalized)) {
    const octets = normalized.split('.').map(Number);
    const [a, b] = octets;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

/**
 * Validate a user-supplied URL to block private/internal/non-HTTP(S) addresses.
 */
export async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid web address starting with https:// or http://.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only public http:// and https:// addresses are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs containing embedded credentials are not allowed.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Private or internal network addresses cannot be imported.');
  }

  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error('Private or loopback IP addresses cannot be imported.');
  }

  if (!net.isIP(host)) {
    try {
      const addresses = await dns.lookup(host, { all: true });
      if (addresses.length === 0) {
        throw new Error('Could not resolve that domain name.');
      }
      for (const addr of addresses) {
        if (isPrivateIp(addr.address)) {
          throw new Error('That domain resolves to a private network address and cannot be imported.');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Domain lookup failed.';
      if (msg.includes('private network') || msg.includes('Could not resolve')) {
        throw err;
      }
      throw new Error('Unable to verify that domain is a public website right now.');
    }
  }

  return parsed;
}

/**
 * Strip untrusted HTML scripts/styles and return readable plain text (never used with innerHTML).
 */
export function htmlToReadableText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '')
    .replace(/\s+/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|tr|br|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text: cleaned };
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeId(id: string): string {
  return String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

// =============================================================================
// Sliding-window Rate Limiter (In-memory, per bucket + key)
// =============================================================================

interface RateBucket {
  hits: number[];
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(params: {
  bucket: string;
  key: string;
  maxRequests: number;
  windowMs: number;
}): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const composite = `${params.bucket}:${params.key}`;
  const entry = rateBuckets.get(composite) || { hits: [] };
  const cutoff = now - params.windowMs;
  entry.hits = entry.hits.filter((ts) => ts > cutoff);

  if (entry.hits.length >= params.maxRequests) {
    const oldest = entry.hits[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + params.windowMs - now) / 1000));
    rateBuckets.set(composite, entry);
    return { allowed: false, retryAfterSec };
  }

  entry.hits.push(now);
  rateBuckets.set(composite, entry);

  // Light periodic cleanup to keep memory bounded
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets.entries()) {
      v.hits = v.hits.filter((ts) => ts > cutoff);
      if (v.hits.length === 0) rateBuckets.delete(k);
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimitsForTests(): void {
  rateBuckets.clear();
}

// =============================================================================
// Non-sensitive Structured Logger (never logs secrets, passwords, or document text)
// =============================================================================

const REDACT_KEYS = /password|secret|token|apikey|api_key|authorization|content|rawtext|cleanedtext|excerpt|quote|body/i;

export function safeLog(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>): void {
  const cleanMeta: Record<string, unknown> = {};
  if (meta) {
    for (const [k, v] of Object.entries(meta)) {
      if (REDACT_KEYS.test(k)) {
        cleanMeta[k] = '[REDACTED]';
      } else if (typeof v === 'string') {
        cleanMeta[k] = v.slice(0, 140);
      } else {
        cleanMeta[k] = v;
      }
    }
  }
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...cleanMeta });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.info(line);
}
