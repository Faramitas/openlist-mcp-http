# OpenList MCP · Cloudflare Workers

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Faramitas/openlist-mcp-http/tree/main/workers)

用 HTTPS 连接现有的 OpenList 站点，让支持 Streamable HTTP 和 Bearer 令牌的客户端浏览或整理文件。无需在 OpenList 服务器上安装任何程序，也无需开启 OpenList 自带的 MCP。Worker 使用自己的 JavaScript 实现，调用普通 OpenList REST API。

## 一键部署

1. 准备一个可以从 Cloudflare 访问的 OpenList **HTTPS** 地址。确认该地址直达 OpenList，API 路径没有额外的登录页、验证码或跳转。不能填 localhost、Docker 服务名或仅内网可用的 IP。为 Worker 新建仅能访问目标目录的普通账号。此版本使用用户名密码登录，不处理 TOTP。
2. 在本机用密码管理器生成独立随机令牌，或执行 `openssl rand -hex 32`。保留副本用于客户端。请勿复用 OpenList 登录密码、管理员令牌或其他 API 密钥。
3. 点击上方按钮，登录 Cloudflare，按提示连接 GitHub 并命名新项目。Cloudflare 会将模板复制到你的仓库，构建并部署。模板中的 `.dev.vars.example` 只有空变量名。若部署界面未展示所有输入项，请在 Worker 的 **Settings → Variables and Secrets** 中将下列四项按 **Secret** 添加并重新部署。不要将实际值提交到仓库。

| Secret | 填写内容 |
|---|---|
| `OPENLIST_URL` | 已有 OpenList 站点根地址，例如 `https://files.example.com`，可含站点子路径，不加 `/api` 或 `/mcp` |
| `OPENLIST_USERNAME` | OpenList 专用普通账号 |
| `OPENLIST_PASSWORD` | 该账号的登录密码 |
| `MCP_TOKEN` | 第 2 步生成的令牌，不加 Bearer 前缀。允许 32 至 256 个英文字母、数字或 `._~-` |

4. 保持普通变量 `OPENLIST_MODE` 为 `readonly`，完成部署。将 Worker 地址末尾加上 `/mcp`。例如 `https://openlist-mcp-http.example.workers.dev/mcp`。可在 **Settings → Domains & Routes** 中添加独立域名，不要与 OpenList 原站使用相同主机名。

> 所有持有 MCP_TOKEN 的人共享同一个 OpenList 身份和访问范围。下载链接可能允许访问私有文件，请勿公开。搜索依赖 OpenList 的搜索索引。站点登录凭据托管在 Cloudflare，若只想在自己的服务器保存凭据，请使用 [Docker 版本](https://github.com/Faramitas/openlist-mcp-http#docker)。

## 在 Codex 中使用

在 `~/.codex/config.toml` 中添加如下配置，替换为自己的 Worker 域名。

```toml
[mcp_servers.openlist_workers]
url = "https://openlist-mcp-http.example.workers.dev/mcp"
bearer_token_env_var = "OPENLIST_MCP_TOKEN"
startup_timeout_sec = 30
tool_timeout_sec = 180
```

将客户端环境变量 `OPENLIST_MCP_TOKEN` 设置成第 2 步的值。Windows PowerShell 可使用下列命令，输入过程中令牌不会回显。用户级环境变量会明文保存在本机，请只在可信设备使用。

```powershell
$secret = Read-Host "MCP token" -AsSecureString
$credential = [System.Net.NetworkCredential]::new('', $secret)
[Environment]::SetEnvironmentVariable('OPENLIST_MCP_TOKEN', $credential.Password.Trim(), 'User')
Remove-Variable secret,credential
```

完全退出 Codex 并重新启动，必要时注销再登录 Windows。新建对话，发送“用 openlist_workers 列出根目录前 5 项，不打开文件”。其他兼容客户端选择 Streamable HTTP 并添加 `Authorization: Bearer <MCP_TOKEN>`。该令牌只用于客户端与 Worker 之间。

## 权限和限制

| 模式 | 开放的工具 |
|---|---|
| `readonly`，默认 7 个 | `list_files`、`list_dirs`、`get_file_info`、`search_files`、`get_download_url`、`tree`、`disk_usage` |
| `organize`，共 14 个 | 额外开放 `create_folder`、`rename`、`batch_rename`、`copy`、`move`、`list_tasks`、`get_task_info` |

仅当需要移动或重命名文件时，给对应目录授权，把部署副本中 `wrangler.jsonc` 的 `OPENLIST_MODE` 改为 `organize` 并重新部署。移动可能改变原路径，复制可能覆盖已有内容。任务是否完成请查询后台。两种模式都不提供删除、上传和系统管理工具。

- 请求体最大 64 KiB。普通分页每页最多 100 项。目录树与空间统计最多访问 12 页、300 项、5 层。返回 `truncated: true` 时仅表示已有部分，请按子目录继续查询。`unknownSizes` 统计没有可用大小的文件数。
- Worker 只获取链接和元数据，不中转文件内容。下载地址可能有签名时限或 IP 限制。部分驱动不支持跨盘操作。免费用量受 [Cloudflare 平台限制](https://developers.cloudflare.com/workers/platform/limits/) 约束。
- 未带令牌访问 `/mcp` 返回 401，带令牌的 GET 返回 405，MCP 实际使用 POST。503 请检查配置是否完整。能列工具但不能列文件时，请检查 OpenList 的 HTTPS 证书、登录方式、账号权限及 API 访问策略。Worker 不跟随跳转，不会把账号密码转发到跳转地址。不要将密钥放在 URL 里。

## 本地测试和命令行部署

推荐 Node.js 24。进入包含 `wrangler.jsonc` 的目录，在未填写任何凭据时即可测试。模拟测试使用本地 workerd 和模拟 OpenList。

```sh
npm ci
npm test
npm run smoke
```

本地连接真实站点时，将 `.dev.vars.example` 复制成 `.dev.vars`，填写后运行 `npm run dev`。该文件只用于本地开发。手动上线时，先运行 `npx wrangler login`，再用下列命令部署到自己的账号并逐项写入生产密钥。初次部署期间配置不全会拒绝请求。

```sh
npm run deploy
npx wrangler secret put OPENLIST_URL
npx wrangler secret put OPENLIST_USERNAME
npx wrangler secret put OPENLIST_PASSWORD
npx wrangler secret put MCP_TOKEN
```

参考 [Cloudflare 部署按钮](https://developers.cloudflare.com/workers/platform/deploy-buttons/)、[Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)、[Codex MCP 配置](https://developers.openai.com/codex/mcp/)。
