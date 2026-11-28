// GET /api/ext/account → AccountView for the signed-in extension user (creates the account on first call).

import { connection } from 'next/server';
import { userFromRequest } from '@/lib/server/auth';
import { accountsConfigured } from '@/lib/server/env';
import { json, preflight } from '@/lib/server/http';
import { getStore, toView } from '@/lib/server/store';

export const OPTIONS = preflight;

export async function GET(request: Request) {
  await connection();
  if (!accountsConfigured) return json(request, { error: 'Accounts are not set up on this server yet.' }, 503);
  const user = await userFromRequest(request);
  if (!user) return json(request, { error: 'Please sign in again.' }, 401);
  return json(request, { account: toView(await getStore().get(user)) });
}
