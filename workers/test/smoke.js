// Run after wrangler deploy --dry-run --outdir dist. No cloud credentials needed.
import assert from 'node:assert/strict';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const token = 't'.repeat(64);
const upstream = [];
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, scriptPath: './dist/index.js',
  compatibilityDate: '2026-04-01', compatibilityFlags: ['nodejs_compat'],
  bindings: {OPENLIST_URL:'https://files.example.org', OPENLIST_USERNAME:'demo',
    OPENLIST_PASSWORD:'demo', MCP_TOKEN:token, OPENLIST_MODE:'readonly'},
  outboundService: async request => {
    const path = new URL(request.url).pathname;
    upstream.push(path);
    if (path === '/api/auth/login') return Response.json({code:200,data:{token:'local'}});
    assert.equal(request.headers.get('Authorization'),'local');
    return Response.json({code:200,data:{content:[{name:'demo.txt',size:5}],total:1}});
  }
}));
const client = new Client({name:'local-verify',version:'1'});
try {
  const endpoint = new URL('/mcp',await mf.ready);
  const anonymous = await fetch(endpoint);
  assert.equal(anonymous.status,401);
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit:{headers:{Authorization:'Bearer '+token}}
  });
  await client.connect(transport);
  assert.equal((await client.listTools()).tools.length,7);
  const result = await client.callTool({name:'list_files',arguments:{path:'/'}});
  assert.ok(!result.isError,JSON.stringify(result));
  assert.match(result.content[0].text,/demo.txt/);
  assert.deepEqual(upstream,['/api/auth/login','/api/fs/list']);
  console.log('workerd + SDK client: auth, initialize, listTools, list_files OK');
} finally {
  await client.close();
  await mf.dispose();
}
