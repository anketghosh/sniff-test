// Sign in with Google through Supabase Auth, using Chrome's identity flow (no Supabase SDK needed).
// chrome.identity.launchWebAuthFlow opens Google's sign-in in a popup and hands back Supabase's redirect,
// whose URL fragment carries the access and refresh tokens. The session lives in chrome.storage.local.
// Dev builds (SNIFF_DEV_AUTH=1) skip Google and use a "dev-<email>" token that only a dev server accepts.

import { CONFIG } from './config';

export interface Session {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // ms
  email: string | null;
}

const KEY = 'session';

function emailFromJwt(token: string): string | null {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { email?: string };
    return payload.email ?? null;
  } catch {
    return null;
  }
}

export async function loadSession(): Promise<Session | null> {
  const stored = await chrome.storage.local.get(KEY);
  return (stored[KEY] as Session | undefined) ?? null;
}

async function save(session: Session | null) {
  if (session) await chrome.storage.local.set({ [KEY]: session });
  else await chrome.storage.local.remove(KEY);
}

export async function signIn(devEmail?: string): Promise<Session> {
  if (CONFIG.devAuth) {
    const email = devEmail?.trim().toLowerCase() ?? '';
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new Error('Enter an email address.');
    const session = { accessToken: `dev-${email}`, refreshToken: '', expiresAt: Number.MAX_SAFE_INTEGER, email };
    await save(session);
    return session;
  }
  if (!CONFIG.supabaseUrl) throw new Error('Sign-in isn’t set up in this build.');

  const redirect = chrome.identity.getRedirectURL();
  const url = `${CONFIG.supabaseUrl}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirect)}`;
  const result = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  if (!result) throw new Error('Sign-in was cancelled.');
  const params = new URLSearchParams(new URL(result).hash.slice(1));
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (!accessToken || !refreshToken) throw new Error(params.get('error_description') ?? 'Sign-in didn’t complete.');
  const session = {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + Number(params.get('expires_in') ?? 3600) * 1000,
    email: emailFromJwt(accessToken),
  };
  await save(session);
  return session;
}

let refreshing: Promise<Session | null> | null = null;

/** A valid access token, refreshed when it's about to expire. Null means the user must sign in again. */
export async function accessToken(): Promise<string | null> {
  const session = await loadSession();
  if (!session) return null;
  if (session.expiresAt - 60_000 > Date.now()) return session.accessToken;
  refreshing ??= refresh(session).finally(() => (refreshing = null));
  return (await refreshing)?.accessToken ?? null;
}

async function refresh(session: Session): Promise<Session | null> {
  const res = await fetch(`${CONFIG.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: CONFIG.supabaseAnonKey, 'content-type': 'application/json' },
    body: JSON.stringify({ refresh_token: session.refreshToken }),
  }).catch(() => null);
  if (!res?.ok) {
    if (res && res.status >= 400 && res.status < 500) await save(null); // refresh token revoked or expired
    return null;
  }
  const data = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
  const next = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
    email: emailFromJwt(data.access_token) ?? session.email,
  };
  await save(next);
  return next;
}

export async function signOut() {
  const session = await loadSession();
  await save(null);
  if (session && !CONFIG.devAuth && CONFIG.supabaseUrl) {
    await fetch(`${CONFIG.supabaseUrl}/auth/v1/logout`, {
      method: 'POST',
      headers: { apikey: CONFIG.supabaseAnonKey, authorization: `Bearer ${session.accessToken}` },
    }).catch(() => {});
  }
}
