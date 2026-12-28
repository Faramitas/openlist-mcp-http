// The only outbound destination is the site configured by the operator.
const sessions = new WeakMap();
export class ApiError extends Error {}

export function site(env, workerHost) {
  const url = new URL(env.OPENLIST_URL);
  if (url.protocol !== 'https:' || url.username || url.password || url.search ||
      url.hash || url.hostname === workerHost || !env.OPENLIST_USERNAME ||
      !env.OPENLIST_PASSWORD) throw new Error('configuration');
  const root = url.href.replace(/\/+$/, '');
  if (/\/(api|mcp)$/i.test(root)) throw new Error('configuration');
  return root;
}

export async function readLimited(stream, max) {
  if (!stream) return '';
  const reader = stream.getReader();
  let total = 0, text = '';
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        throw new ApiError('数据量过大，请减小分页或缩小目录范围。');
      }
      text += decoder.decode(value, {stream: true});
    }
  } finally {
    reader.releaseLock();
  }
}

export function openlist(env, root, send = fetch) {
  async function request(path, params, token, method = 'POST') {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = token;
    const res = await send(root + '/api/' + path, {
      method, headers, redirect: 'manual', signal: AbortSignal.timeout(15000),
      body: method === 'POST' ? JSON.stringify(params) : undefined
    });
    if (!res.ok) {
      await res.body?.cancel();
      return {code: res.status};
    }
    return JSON.parse(await readLimited(res.body, 2 * 1024 * 1024));
  }

  async function login() {
    const result = await request('auth/login', {
      username: env.OPENLIST_USERNAME, password: env.OPENLIST_PASSWORD
    });
    if (result.code !== 200 || typeof result.data?.token !== 'string' || !result.data.token)
      throw new ApiError('OpenList 登录失败，请检查专用账号、密码和二步验证。');
    const session = {token: result.data.token, expires: Date.now() + 300000};
    sessions.set(env, session);
    return session;
  }

  return async function call(path, data, method = 'POST', write = false) {
    let session = sessions.get(env);
    if (!session || session.expires <= Date.now()) session = await login();
    let result = await request(path, data, session.token, method);
    if (result.code === 401) {
      sessions.delete(env);
      // A write must never be submitted twice on an ambiguous failure.
      if (!write) {
        session = await login();
        result = await request(path, data, session.token, method);
      }
    }
    if (result.code !== 200) {
      const code = Number.isInteger(result.code) ? result.code : '未知';
      throw new ApiError('OpenList 请求失败（' + code + '），请检查权限、路径和服务配置。');
    }
    return result.data ?? {ok: true};
  };
}
