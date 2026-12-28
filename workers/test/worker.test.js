import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/index.js';

const config = () => ({MCP_TOKEN: 'x'.repeat(48), OPENLIST_USERNAME: 'demo',
  OPENLIST_PASSWORD: 'example', OPENLIST_URL: 'https://files.example.org/files/'});
const url = 'https://worker.example.org/mcp';
const headers = env => ({Authorization: 'Bearer ' + env.MCP_TOKEN,
  Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json'});
function rpc(env, method, params = {}, send, extra = {}) {
  const body = {jsonrpc: '2.0', method, params};
  if (!method.startsWith('notifications/')) body.id = 1;
  return handle(new Request(url, {method:'POST', headers:{...headers(env), ...extra},
    body:JSON.stringify(body)}), env, send);
}
const invoke = async (env, send, name, args = {}) =>
  (await (await rpc(env, 'tools/call', {name, arguments:args}, send)).json()).result;
const response = (data, code = 200) => Response.json({code, data});
function mock(fn) {
  const requests = [];
  async function send(url, init) {
    const path = url.replace('https://files.example.org/files/api/', '');
    requests.push({path, init});
    if (path === 'auth/login') return response({token:'session'});
    return fn(path, init);
  }
  return {send, requests};
}

test('Unauthenticated, cross-origin, unsafe configuration and oversize input fail closed', async () => {
  const e = config();
  assert.equal((await handle(new Request(url), e)).status, 401);
  assert.equal((await rpc(e, 'ping', {}, undefined, {Authorization:'Bearer wrong'})).status, 401);
  assert.equal((await rpc(e, 'ping', {}, undefined, {Origin:'https://other.example'})).status, 403);
  assert.equal((await rpc({...e, OPENLIST_URL:'http://example.org'}, 'ping')).status, 503);
  assert.equal((await rpc({...e, MCP_TOKEN:''}, 'ping')).status, 503);
  assert.equal((await rpc(e,'ping',{s:'x'.repeat(66000)})).status,413);
  assert.equal((await handle(new Request(url+'?token=x'),e)).status,404);
});

test('MCP handshake and discovery require no upstream login', async () => {
  for (const mode of ['readonly','organize','unexpected']) {
    const e = {...config(), OPENLIST_MODE:mode};
    const init = await rpc(e, 'initialize', {protocolVersion:'2025-06-18',
      capabilities:{},clientInfo:{name:'test',version:'1'}});
    assert.equal((await init.json()).result.serverInfo.name,'openlist');
    assert.equal((await rpc(e,'notifications/initialized')).status,202);
    const {result} = await (await rpc(e,'tools/list')).json();
    assert.equal(result.tools.length, mode === 'organize' ? 14 : 7);
    assert.ok(!result.tools.some(t => t.name === 'remove'));
    if (mode !== 'organize') assert.ok(result.tools.every(t => t.annotations.readOnlyHint));
  }
});

test('Read-only mode denies writes and path traversal before contacting OpenList', async () => {
  const e = config(), m = mock(() => response({}));
  for (const [tool,args] of [['move',{src_dir:'/',dst_dir:'/x',names:['abc']}],
    ['list_files',{path:'/../x'}],['list_files',{per_page:1000}]]) {
    assert.ok((await invoke(e,m.send,tool,args))?.isError);
  }
  assert.equal(m.requests.length,0);
});

test('All read tools use a fixed upstream, raw OpenList token and a scoped session', async () => {
  const e = config();
  const m = mock((path, init) => {
    if (path === 'fs/get') return response({raw_url:'https://storage.example.org/file'});
    if (path === 'fs/list') return response({total:1,content:[{name:'abc',size:73,is_dir:false}]});
    return response([]);
  });
  for (const [name,args] of [['list_files'],['list_dirs'],['get_file_info',{path:'/abc'}],
      ['search_files',{keywords:'abc'}],['get_download_url',{path:'/abc'}],['tree'],['disk_usage']]) {
    const out = await invoke(e,m.send,name,args);
    assert.ok(!out.isError, name);
    if (name==='disk_usage') assert.equal(JSON.parse(out.content[0].text).bytes,73);
  }
  assert.equal(m.requests.length,8);
  assert.equal(m.requests[0].path,'auth/login');
  for (const {path,init} of m.requests.slice(1)) {
    assert.match(path,/^fs\//);
    assert.equal(init.headers.Authorization,'session');
    assert.equal(init.redirect,'manual');
  }
});

test('Organize tools map to explicit REST routes and validate file names', async () => {
  const e = {...config(), OPENLIST_MODE:'organize'}, m = mock(() => response(null));
  const files = {src_dir:'/',dst_dir:'/other',names:['abc']};
  const calls = [
    ['create_folder',{path:'/a'},'fs/mkdir'], ['rename',{path:'/a',name:'b'},'fs/rename'],
    ['batch_rename',{src_dir:'/',rename_objects:[{src_name:'a',new_name:'b'}]},'fs/batch_rename'],
    ['copy',files,'fs/copy'], ['move',files,'fs/move'],
    ['list_tasks',{task_type:'copy'},'task/copy/undone?page=1&per_page=30'],
    ['get_task_info',{task_type:'move',task_id:'a&b'},'task/move/info?tid=a%26b']
  ];
  for (const [name, args, path] of calls) {
    const res = await invoke(e,m.send,name,args);
    assert.ok(!res.isError,name);
    assert.equal(m.requests.at(-1).path,path);
  }
  assert.ok((await invoke(e,m.send,'move',{...files,names:['../bad']})).isError);
  assert.equal(m.requests.length,8);
});

test('Auth expiry refreshes reads only and never replays writes', async () => {
  const e = {...config(), OPENLIST_MODE:'organize'};
  let calls = 0;
  const m = mock(() => response({}, ++calls === 2 ? 200 : 401));
  assert.ok(!(await invoke(e,m.send,'list_dirs')).isError);
  assert.equal(calls,2);
  assert.ok((await invoke(e,m.send,'create_folder',{path:'/a'})).isError);
  assert.equal(calls,3);
});

test('Truncated listings and untrusted error responses are handled safely', async () => {
  const m = mock(() => response({total:1,content:[{name:'nested',is_dir:true}]}));
  const out = await invoke(config(),m.send,'tree',{max_depth:1});
  assert.equal(JSON.parse(out.content[0].text).truncated,true);
  const failed = await invoke(config(),() => {throw new Error('private-value');},'list_files');
  assert.ok(failed.isError);
  assert.ok(!JSON.stringify(failed).includes('private-value'));
});
