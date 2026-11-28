// Who is calling? The extension signs users in with Supabase (Google) and sends the access token as a
// Bearer header. Tokens are checked with Supabase and cached briefly so a scan doesn't cost an extra round trip.

import { devAuth, supabase } from './env';

export interface User {
  id: string;
  email: string | null;
}

const verified = new Map<string, { user: User; until: number }>();

export async function userFromRequest(request: Request): Promise<User | null> {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || token.length > 4096) return null;

  if (devAuth && token.startsWith('dev-')) {
    const email = token.slice(4).toLowerCase();
    return /^[^@\s]+@[^@\s]+$/.test(email) ? { id: `dev:${email}`, email } : null;
  }
  if (!supabase.url || !supabase.serviceKey) return null;

  const hit = verified.get(token);
  if (hit && hit.until > Date.now()) return hit.user;

  const res = await fetch(`${supabase.url}/auth/v1/user`, {
    headers: { apikey: supabase.serviceKey, authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { id?: string; email?: string };
  if (!data.id) return null;
  const user = { id: data.id, email: data.email ?? null };

  if (verified.size > 5000) verified.clear();
  verified.set(token, { user, until: Date.now() + 60_000 });
  return user;
}
