// Email one-time-code sign-in. A 6-digit code is emailed, kept only as a
// salted hash for 10 minutes, and allows 5 tries. A correct code starts a
// 60-day session: the browser keeps a random token in an HttpOnly cookie and
// the database keeps only its hash.
import type { Customer } from '../../account';
import type { OrdersEnv } from '../orders/types';
import { accountStore, type LoginCode } from './store';

export const SESSION_COOKIE = 'fm_session';
export const SESSION_DAYS = 60;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const MAX_SENDS_PER_HOUR = 5;

export class AuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const randomHex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** A fresh 6-digit code (000000–999999, no modulo bias worth caring about at this size). */
function newCode(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, '0');
}

const hashCode = async (email: string, code: string, salt: string) => `${salt}:${await sha256(`${salt}|${email}|${code}`)}`;

async function codeMatches(row: LoginCode, code: string): Promise<boolean> {
  const [salt] = row.code_hash.split(':');
  const want = await hashCode(row.email, code, salt);
  if (want.length !== row.code_hash.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ row.code_hash.charCodeAt(i);
  return diff === 0;
}

/** Makes and stores a new code for `email`, enforcing the resend limits. Returns the code to send. */
export async function issueCode(env: OrdersEnv, email: string): Promise<string> {
  const store = accountStore(env);
  const nowMs = Date.now();
  const prev = await store.getCode(email);
  let windowStart = new Date(nowMs).toISOString();
  let sends = 1;
  if (prev) {
    const sinceSent = (nowMs - Date.parse(prev.sent_at)) / 1000;
    if (sinceSent < RESEND_SECONDS) throw new AuthError(429, `Please wait ${Math.ceil(RESEND_SECONDS - sinceSent)} seconds before asking for another code.`);
    if (nowMs - Date.parse(prev.window_start) < 3600_000) {
      if (prev.sends >= MAX_SENDS_PER_HOUR) throw new AuthError(429, 'Too many codes asked for this email. Please try again in an hour.');
      windowStart = prev.window_start;
      sends = prev.sends + 1;
    }
  }
  const code = newCode();
  await store.putCode({
    email,
    code_hash: await hashCode(email, code, randomHex(8)),
    expires_at: new Date(nowMs + CODE_MINUTES * 60_000).toISOString(),
    attempts: 0,
    sent_at: new Date(nowMs).toISOString(),
    window_start: windowStart,
    sends,
  });
  return code;
}

/** Checks a code; on success returns the customer (created on first sign-in) and a new session token. */
export async function verifyCode(env: OrdersEnv, email: string, code: string, prefill: () => Promise<{ name: string; phone: string }>): Promise<{ customer: Customer; token: string; expires: Date }> {
  const store = accountStore(env);
  const row = await store.getCode(email);
  if (!row || Date.parse(row.expires_at) < Date.now()) throw new AuthError(400, 'That code has expired. Ask for a new one.');
  if (row.attempts >= MAX_ATTEMPTS) throw new AuthError(429, 'Too many wrong tries. Ask for a new code.');
  if (!/^\d{6}$/.test(code) || !(await codeMatches(row, code))) {
    await store.addAttempt(email);
    const left = MAX_ATTEMPTS - row.attempts - 1;
    throw new AuthError(400, left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong tries. Ask for a new code.');
  }
  await store.deleteCode(email);
  let customer = await store.byEmail(email);
  if (!customer) customer = await store.create({ email, ...(await prefill()) });
  await store.touchLogin(customer.id);
  const token = randomHex(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await store.createSession(await sha256(token), customer.id, expires.toISOString());
  return { customer, token, expires };
}

/** The signed-in customer for this cookie value, or null. */
export async function customerFromToken(env: OrdersEnv, token: string | undefined | null): Promise<Customer | null> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  return accountStore(env).sessionCustomer(await sha256(token));
}

export async function endSession(env: OrdersEnv, token: string | undefined | null) {
  if (token && /^[0-9a-f]{64}$/.test(token)) await accountStore(env).deleteSession(await sha256(token));
}

/** Cookie options for the session (Secure everywhere but local http). */
export const sessionCookie = (url: URL, expires?: Date) => ({
  httpOnly: true,
  secure: url.protocol === 'https:',
  sameSite: 'lax' as const,
  path: '/',
  ...(expires ? { expires } : {}),
});

/** Account changes must come from this site (the cookie is SameSite=Lax too). */
export function sameOrigin(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  return !origin || origin === url.origin;
}
