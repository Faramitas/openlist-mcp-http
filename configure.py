"""Interactive Debian setup. Run from a trusted SSH terminal."""
import getpass
import json
import os
import re
import secrets
import socket
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

BASE = Path(__file__).resolve().parent
PRIVATE = BASE / "private"
SECRET = PRIVATE / "openlist.json"


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True).strip()


def write_secret(obj):
    tmp = PRIVATE / ("tmp-" + secrets.token_hex(8))
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf8")
    os.chown(tmp, 65532, 65532)
    os.replace(tmp, SECRET)


def main():
    if os.geteuid() != 0:
        raise SystemExit("请用 sudo python3 configure.py 运行")
    os.chdir(BASE)
    os.umask(0o077)
    PRIVATE.mkdir(mode=0o700, exist_ok=True)
    if SECRET.exists():
        raise SystemExit("配置已存在。修改请看 README.md，脚本不会覆盖现有凭据。")
    print("请确认服务与网络模式。这里只查看容器名称、端口和网络。")
    print(docker("compose", "version"))
    print(docker("ps", "--format", "{{.Names}}  {{.Ports}}  networks={{.Networks}}"))
    domain = input("MCP 独立子域名，例如 mcp.example.com（不带 https://）> ").strip().lower()
    if len(domain) > 253 or "." not in domain or not all(
            re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", x)
            for x in domain.split(".")):
        raise SystemExit("请输入有效的独立域名")
    proxy = input("反代直接运行在宿主机请回车，容器反代请输入 Nginx/OpenResty 容器名 > ").strip()
    network = ""
    if proxy:
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", proxy):
            raise SystemExit("容器名无效")
        mode = docker("inspect", "-f", "{{.HostConfig.NetworkMode}}", proxy)
        if mode != "host":
            nets = json.loads(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", proxy))
            options = [n for n in nets if n not in ("bridge", "host", "none") and
                       re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", n) and
                       docker("network", "inspect", "-f", "{{.Driver}}", n) == "bridge"]
            if not options:
                raise SystemExit("反代没有可用的自定义 bridge 网络，请先看 README.md。")
            print("反代可用的网络", ", ".join(options))
            network = input("选一个受信任的网络，回车使用第一个 > ").strip() or options[0]
            if network not in options:
                raise SystemExit("无效网络")
    if not network:
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1", 5245))
            except OSError:
                raise SystemExit("本机 TCP 5245 已被占用，未修改现有服务。")
    hint = "例如 http://openlist:5244 或现有 OpenList HTTPS 地址" if network else "默认 http://127.0.0.1:5244"
    url = input("OpenList 站点根地址（" + hint + "）> ").strip().rstrip("/")
    if not url and not network:
        url = "http://127.0.0.1:5244"
    parsed = urlsplit(url)
    if (parsed.scheme not in ("http","https") or not parsed.hostname or parsed.username is not None
            or parsed.query or parsed.fragment or parsed.hostname == domain
            or parsed.path.endswith(("/api", "/mcp"))):
        raise SystemExit("请检查 OpenList 地址，不能填写 MCP 地址、/api 或凭据。")
    local = parsed.hostname in ("localhost", "127.0.0.1", "::1")
    if network and local:
        raise SystemExit("独立容器不能用本机地址访问另一个容器。")
    if parsed.scheme == "http" and not local:
        if not network or input("确认是同一受信任 Docker 网络的内部服务名？输入 yes > ") != "yes":
            raise SystemExit("请使用原 OpenList 站点的 HTTPS 地址。")
    username = input("独立的 OpenList 普通用户名 > ").strip()
    password = getpass.getpass("OpenList 用户密码（不回显）> ")
    if not username or not password:
        raise SystemExit("账号与密码不能为空")
    token = secrets.token_hex(32)
    data = dict(domain=domain, url=url, username=username, password=password, token=token, organize=False)
    upstream = "openlist-mcp-http" if network else "127.0.0.1"
    compose = "compose.bridge.yaml" if network else "compose.yaml"
    Path(".env").write_text("COMPOSE_FILE=" + compose + "\nPROXY_NETWORK=" + network + "\n")
    Path("nginx-location.conf").write_text(Path("nginx.template").read_text().replace("UPSTREAM", upstream))
    Path("codex.toml").write_text(Path("codex.template").read_text().replace("DOMAIN", domain))
    (PRIVATE / "token").write_text(token + "\n")
    write_secret(data)
    print("反向代理目标  http://" + upstream + ":5245")
    print("客户端地址  https://" + domain + "/mcp")
    print("已生成 nginx-location.conf 和 codex.toml。令牌保存在 private/token。")
    print("下一步  sudo docker compose up -d --build")


if __name__ == "__main__":
    main()
