// JSON responses with CORS for the Chrome extension. Extension pages call the API from a
// chrome-extension://<id> origin; only those origins (optionally only EXTENSION_IDS) get CORS headers.

import { extensionIds } from './env';

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin') ?? '';
  const id = origin.match(/^chrome-extension:\/\/([a-p]{32})$/)?.[1];
  if (!id || (extensionIds.length > 0 && !extensionIds.includes(id))) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

export function json(request: Request, data: unknown, status = 200) {
  return Response.json(data, { status, headers: { ...corsHeaders(request), 'cache-control': 'no-store' } });
}

export function preflight(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}
