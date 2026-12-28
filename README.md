# OpenList MCP HTTP

通过 Streamable HTTP 把 OpenList 接入 Codex 等 MCP 客户端。默认提供 7 个只读工具，可选整理模式共 14 个工具。两种部署方式任选一种。

## Cloudflare Workers 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Faramitas/openlist-mcp-http/tree/main/workers)

已有可从公网访问的 OpenList HTTPS 站点时，点击按钮，填写站点地址、专用账号、密码和独立的 MCP 令牌。部署后连接 `https://你的Worker域名/mcp`，无需在服务器安装网关。

**[查看 Workers 部署、权限和 Codex 接入指南](workers/README.md)**

| 部署方式 | 适合的环境 | 凭据保存位置 |
|---|---|---|
| [Cloudflare Workers](workers/) | Cloudflare 可直接访问的 OpenList HTTPS 站点，账号密码登录 | Cloudflare Secrets |
| [Docker](#docker) | OpenList 仅内网可用、需 TOTP 或希望自行运维 | 自己的 Debian 服务器 |

## Docker

适合已经有 Nginx、宝塔或 1Panel OpenResty 的单人私用服务器。Windows 上的 Codex 通过 HTTPS 访问 /mcp，网关用专用账号连接 OpenList 的普通 REST API，无需打开官方 MCP。请使用独立子域名，勿修改现有 OpenList 网站的根路径。

## 1　准备域名和账号

- 把 mcp.你的域名 的 A 记录指向云服务器。只有 IPv6 确实可用时才加 AAAA 记录。
- 在现有面板添加这个独立网站，申请并启用受信任证书，开启 HTTPS。保留现有证书续签规则。公网无需开放 5245，也无需为 MCP 新开 5244。仅在客户端填写 https 地址。
- 为 OpenList 新建一个仅能看到所需目录的普通用户，先不给写权限。在网页上确认该账号能列出自己的根目录。搜索功能需要 OpenList 索引。不要用管理员账号。
- 准备 Debian 的 Python 3.9+、普通的 rootful Docker Engine 和 Docker Compose v2 插件。运行 sudo docker compose version 检查。网关的 Python 依赖会在镜像内安装，构建时需要访问 Docker Hub 和 PyPI。
- 本包使用一个共享账号。持有网关令牌的人都能以这个账号读取文件、生成下载链接。请将令牌当作密码保护，多用户隔离请用不同实例。

## 2　安装、检查和启动

### 直接克隆

在服务器的目标目录执行以下命令。

~~~bash
git clone https://github.com/Faramitas/openlist-mcp-http.git openlist-http
cd openlist-http
sudo python3 configure.py
sudo docker compose up -d --build
sudo docker compose ps
sudo docker compose exec -T mcp python verify.py
sudo cat nginx-location.conf
~~~

### 使用部署包

也可以在 [Docker 部署包](https://github.com/Faramitas/openlist-mcp-http/releases/tag/v0.1.0) 下载附件 openlist-http.tar.gz。两种安装方式任选一种。

把 openlist-http.tar.gz 上传到服务器个人主目录，在 SSH 终端执行。也可在 Windows PowerShell 的压缩包所在目录用 scp .\openlist-http.tar.gz 用户名@服务器地址:~/ 上传。

~~~bash
cd ~
tar -xzf openlist-http.tar.gz
cd openlist-http
sudo python3 configure.py
sudo docker compose up -d --build
sudo docker compose ps
sudo docker compose exec -T mcp python verify.py
sudo cat nginx-location.conf
~~~

配置程序展示现有容器的名称、网络和端口，不修改原容器。依次输入新子域名、反代容器名、OpenList 地址和账号密码。程序不会申请证书或自动改动 Nginx。检查失败请先排查，再进行下一步。

| 反代的运行方式 | 配置时如何填 | 网关如何访问 OpenList |
|---|---|---|
| Debian 宿主机上的 Nginx 或宝塔 | 反代容器名留空 | 如果 OpenList 在宿主机映射 5244，直接回车。否则填现有 OpenList 的 HTTPS 根地址 |
| 1Panel 或其他 Docker 反代，使用 host 网络 | 填反代容器名，程序识别 host | 与宿主机方式相同 |
| 反代使用自定义 bridge 网络 | 填反代容器名，选它所在的受信任网络 | 同一网络填 http://实际OpenList容器名:5244，使用容器内部端口。不同网络填现有 OpenList 的 HTTPS 根地址 |

非 host 模式下 127.0.0.1 指向 MCP 容器自己。自定义 bridge 模式不发布端口，只在所选 Docker 网络监听。若反代只有 Docker 默认 bridge，请先用管理面板将反代加入一个专用的自定义 bridge 网络，再运行配置。不要把 Docker 管理套接字挂进网关。若已有 OpenList HTTPS 地址前面有额外登录页，请优先使用可直达其 API 的内网地址。

## 3　接入已有反代与证书

在新子域名对应的 HTTPS server { } 内加入上一步输出的 location = /mcp { ... } 整段，保存前先备份原配置。不要把整个 server 嵌入另一个 server，也不要让面板再生成第二个相同的 location。面板会自动生成配置时，选择编辑该站点配置文件或自定义配置。只需这一个精确路径，保留原始 Host、Authorization 和 /mcp 路径。不要附加 Basic Auth 或浏览器验证码。

- 使用面板时，在面板中检查配置并重载。直接管理宿主机 Nginx 时可执行 sudo nginx -t && sudo systemctl reload nginx。
- 在 bridge 模式先启动 MCP 再重载反代。若容器重建后返回 502，重载反代以重新解析容器名称。
- 启用 HTTPS 后在服务器上执行下列检查。它会验证证书并测试匿名拒绝、认证握手、工具列表、读取至多一条根目录记录，不输出文件名。若云服务不支持回访自己的公网地址，可从 Windows Codex 验证。

~~~bash
sudo docker compose exec -T mcp python verify.py --public
sudo cat codex.toml
~~~

## 4　Windows 上的 Codex

将 codex.toml 输出的配置块合并到 %USERPROFILE%\.codex\config.toml。若已有同名 openlist_http 配置块，更新原块，不要重复添加。不要覆盖整个配置文件。

在可信 SSH 终端运行 sudo cat private/token，只将这一行复制到本机。它是本包生成的随机网关令牌，不是 OpenList 的登录凭据。不要在聊天里粘贴。打开 Windows PowerShell 执行以下命令，按提示粘贴令牌，不加 Bearer 前缀。

~~~powershell
$secret = Read-Host 'MCP token' -AsSecureString
$credential = [System.Net.NetworkCredential]::new('', $secret)
[Environment]::SetEnvironmentVariable('OPENLIST_MCP_TOKEN', $credential.Password.Trim(), 'User')
Remove-Variable secret,credential
~~~

Windows 用户环境变量会明文持久化，当前用户的进程可读取它。清空剪贴板和终端回滚记录。完全退出 Codex 再启动，若仍提示找不到变量，请注销 Windows 后重新登录。新建对话试用“用 openlist_http 列出根目录前 5 项，不打开文件”。浏览器直接打开 /mcp 得到 401 属于预期，不能用浏览器页面判断 MCP 是否正常。

## 5　权限和维护

默认开放 7 个只读工具，支持列表、子目录、详情、搜索、目录树、空间统计和下载链接。服务仅注册允许的工具。需要整理时，先给普通账号授予目标目录所需权限，在 sudo nano private/openlist.json 中把 "organize" 从 false 改为 true。另加 7 个工具，支持新建目录、重命名、批量重命名、复制、移动及两种任务查询。移动和重命名会改变原路径。不会开放删除、上传、分享、用户配置或服务器管理。部分网盘不支持跨存储操作。

开启二步验证的专用账号可在同一 JSON 里增加字符串字段 "totp" 存放 TOTP 密钥，这会把两个登录因素放在同一台服务器，请评估后使用。修改 URL、密码或权限后执行：

~~~bash
sudo chown 65532:65532 private/openlist.json
sudo chmod 600 private/openlist.json
sudo docker compose up -d --force-recreate
sudo docker compose exec -T mcp python verify.py
~~~

若要轮换令牌，在当前目录执行下面命令，再按第 4 步更新客户端。私密文件保存在 private/，切勿把已经配置的目录整体分享或提交到版本库。

~~~bash
sudo python3 - <<'PY'
import json, secrets
from configure import SECRET, PRIVATE, write_secret
data = json.loads(SECRET.read_text())
data["token"] = secrets.token_hex(32)
write_secret(data)
(PRIVATE / "token").write_text(data["token"] + "\n")
PY
sudo docker compose up -d --force-recreate
~~~

排查可用 sudo docker compose logs --tail=60 mcp。401 检查网关令牌和反代授权头，421 检查域名与 Host，403 检查 Origin，502 检查网络和上游。握手成功但读取失败时检查 OpenList 的地址、账号权限和二步验证。不要贴出带令牌、直链或文件名的完整日志。停止本项目用 sudo docker compose down，并在面板移除新站点的反代规则。

## 来源和范围

内附 [hbestm/openlist-mcp-server v0.7.1](https://github.com/hbestm/openlist-mcp-server/releases/tag/v0.7.1) 原始源码包及 MIT 许可，构建时检查 SHA-256。gateway.py 是额外的 HTTP 入口，使用 MCP Python SDK 1.30.0 的无状态 Streamable HTTP，网页端 TLS 由原有反代终止。网关通过普通 OpenList API 访问数据。此部署面向使用预先配置 Bearer 令牌的客户端，没有 OAuth 登录流程。

参考 [Codex MCP](https://developers.openai.com/codex/mcp/)、[Nginx 反代](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)、[Docker 网络](https://docs.docker.com/compose/how-tos/networking/)。
