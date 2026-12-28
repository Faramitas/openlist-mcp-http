import { z } from 'zod';
import { ApiError } from './openlist.js';

const name = z.string().min(1).max(512).refine(
  s => !/[\\/\x00-\x1f]/.test(s) && !['.', '..', ''].includes(s.trim()), '文件名不能包含路径');
const path = z.string().max(4096).refine(
  s => s.startsWith('/') && !/[\\\x00-\x1f]/.test(s) &&
    s.split('/').every(part => !['.', '..'].includes(part.trim())), '请用 / 开头的完整网盘路径');
const pwd = z.string().max(256).default('');
const location = {path: path.default('/'), password: pwd};
const pagination = {page: z.int().min(1).max(1000000).default(1), per_page: z.int().min(1).max(100).default(30)};
const scan = {...location, max_depth: z.int().min(1).max(5).default(2)};
const task = z.enum(['copy','move','upload','offline_download','offline_download_transfer','decompress','decompress_upload']);
const transfer = {src_dir: path, dst_dir: path, names: z.array(name).min(1).max(100)};

// Bound requests per invocation. Report partial totals instead of implying full coverage.
async function walk(call, {path, password, max_depth}, stats) {
  const queue = [{dir: path.replace(/\/+$/, '') || '/', depth: 1, page: 1}];
  const entries = [];
  let requests = 0, files = 0, folders = 0, bytes = 0, unknownSizes = 0, depthLimit = false;
  while (queue.length && requests < 12 && entries.length < 300) {
    const {dir, depth, page} = queue.shift();
    const data = await call('fs/list', {path: dir, page, per_page: 50, password});
    requests++;
    const items = data.content ?? [];
    for (const item of items) {
      if (!name.safeParse(item.name).success) throw new ApiError('目录中出现无效名称。');
      const child = (dir === '/' ? '' : dir) + '/' + item.name;
      if (item.is_dir) {
        folders++;
        if (depth < max_depth) queue.push({dir: child, depth: depth + 1, page: 1});
        else depthLimit = true;
      } else {
        files++;
        if (Number.isFinite(item.size) && item.size >= 0) bytes += item.size;
        else unknownSizes++;
      }
      entries.push({path: child, is_dir: item.is_dir, size: item.size});
    }
    if (items.length && (data.total == null ? items.length === 50 : page * 50 < data.total))
      queue.unshift({dir, depth, page: page + 1});
  }
  const summary = {files, folders, bytes, unknownSizes, truncated: queue.length > 0 || depthLimit};
  return stats ? summary : {...summary, entries};
}

export function register(server, call, organize) {
  function add(id, description, schema, run, write = false) {
    server.registerTool(id, {
      description, inputSchema: z.strictObject(schema),
      annotations: {readOnlyHint: !write, destructiveHint: write, openWorldHint: true}
    }, async args => {
      try {
        const text = JSON.stringify(await run(args));
        if (text.length > 350000) throw new ApiError('结果过大，请缩小查询范围。');
        return {content: [{type: 'text', text}]};
      } catch (err) {
        const text = err instanceof ApiError ? err.message :
          'OpenList 连接失败，请检查 HTTPS 地址、网络和响应格式。写操作请先核对结果再重试。';
        return {isError: true, content: [{type: 'text', text}]};
      }
    });
  }
  add('list_files', '分页列出目录中的文件和子目录。', {...location, ...pagination}, a => call('fs/list', a));
  add('list_dirs', '列出子目录。', {...location, force_root: z.boolean().default(false)}, a => call('fs/dirs', a));
  add('get_file_info', '获取文件或目录详情。', location, a => call('fs/get', a));
  add('search_files', '按文件名关键词搜索，需启用 OpenList 索引。', {
    parent: path.default('/'), keywords: z.string().min(1).max(256),
    scope: z.int().min(0).max(2).default(0), password: pwd, ...pagination
  }, a => call('fs/search', a));
  add('get_download_url', '获取文件的临时下载地址。仅在用户明确需要时使用。',
    {path, password: pwd}, async a => {
      const data = await call('fs/get', a);
      if (!data.raw_url) throw new ApiError('此文件没有可用的下载地址。');
      return {path: a.path, download_url: data.raw_url};
    });
  add('tree', '递归列出路径，truncated 表示结果不完整。', scan, a => walk(call, a, false));
  add('disk_usage', '统计文件夹和文件数、字节数。truncated 为真时只统计了部分目录。',
    scan, a => walk(call, a, true));
  if (!organize) return;

  const change = endpoint => args => call('fs/' + endpoint, args, 'POST', true);
  add('create_folder', '新建目录。', {path}, change('mkdir'), true);
  add('rename', '重命名一个文件或目录。', {path, name}, change('rename'), true);
  add('batch_rename', '批量重命名同一目录中的项目。', {
    src_dir: path, rename_objects: z.array(z.strictObject({src_name: name, new_name: name})).min(1).max(100)
  }, change('batch_rename'), true);
  add('copy', '复制指定文件或目录。后台任务需另行检查完成状态。', transfer, change('copy'), true);
  add('move', '移动指定文件或目录，会改变原路径。后台任务需另行检查。', transfer, change('move'), true);
  add('list_tasks', '按任务类型和状态查看任务列表。', {
    task_type: task, status: z.enum(['done','undone']).default('undone'), ...pagination
  }, ({task_type, status, page, per_page}) => call(
    'task/' + task_type + '/' + status + '?page=' + page + '&per_page=' + per_page, undefined, 'GET'));
  add('get_task_info', '查询单个任务。', {task_type: task, task_id: z.string().min(1).max(256)},
    ({task_type, task_id}) => call('task/' + task_type + '/info?tid=' + encodeURIComponent(task_id), {}));
}
