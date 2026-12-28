import { timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { openlist, readLimited, site } from './openlist.js';
import { register } from './tools.js';

function error(status, message, headers = {}) {
  return new Response(message, {status, headers: {...headers, 'Cache-Control': 'no-store'}});
}

function authorized(request, token) {
  const encoder = new TextEncoder();
  const actual = encoder.encode(request.headers.get('Authorization') || '');
  const expected = encoder.encode('Bearer ' + token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function handle(request, env, send = fetch) {
  const url = new URL(request.url);
  if (url.pathname !== '/mcp' || url.search) return error(404, 'Not found');
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== url.origin) return error(403, 'Forbidden');
  if (typeof env.MCP_TOKEN !== 'string' || !/^[A-Za-z0-9._~-]{32,256}$/.test(env.MCP_TOKEN))
    return error(503, 'MCP token not configured');
  if (!authorized(request, env.MCP_TOKEN))
    return error(401, 'Unauthorized', {'WWW-Authenticate': 'Bearer'});
  if (request.method !== 'POST') return error(405, 'POST required', {Allow: 'POST'});
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return error(415, 'Expected application/json');
  let root, text;
  try { root = site(env, url.hostname); }
  catch { return error(503, 'Check OpenList configuration'); }
  try { text = await readLimited(request.body, 65536); }
  catch { return error(413, 'Request too large'); }

  const server = new McpServer({name: 'openlist', version: '0.2.0'});
  try {
    register(server, openlist(env, root, send), env.OPENLIST_MODE === 'organize');
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true
    });
    await server.connect(transport);
    const rpc = new Request(request.url, {method: 'POST', headers: request.headers, body: text});
    const response = await transport.handleRequest(rpc);
    const out = new Response(response.body, response);
    out.headers.set('Cache-Control', 'no-store');
    return out;
  } catch {
    return error(500, 'MCP request failed');
  } finally {
    await server.close();
  }
}

export default { fetch: (request, env) => handle(request, env) };
