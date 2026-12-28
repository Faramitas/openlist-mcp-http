"""Check MCP authentication and a non-mutating call without displaying secrets."""
import json
from pathlib import Path
import sys
import httpx


def check(config, url):
    domain = config["domain"]
    base = {"Host": domain, "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json"}
    hello = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-06-18", "capabilities": {},
        "clientInfo": {"name": "openlist-check", "version": "1"}}}
    with httpx.Client(headers=base, trust_env=False, follow_redirects=False, timeout=60) as client:
        if client.post(url, json=hello).status_code != 401:
            raise RuntimeError("匿名请求未返回 401，请检查反代及访问控制")
        client.headers["Authorization"] = "Bearer " + config["token"]
        def rpc(body):
            r = client.post(url, json=body)
            if not r.is_success:
                raise RuntimeError("HTTP " + str(r.status_code) + " " + body["method"])
            if "id" not in body:
                return
            doc = r.json()
            if "result" not in doc or doc["result"].get("isError"):
                raise RuntimeError(body["method"] + " 失败。请检查 OpenList 地址、账号、权限及二步验证。")
            return doc["result"]
        init = rpc(hello)
        client.headers["MCP-Protocol-Version"] = init["protocolVersion"]
        rpc({"jsonrpc":"2.0","method":"notifications/initialized"})
        tools = rpc({"jsonrpc":"2.0","id":2,"method":"tools/list"})["tools"]
        names = {t["name"] for t in tools}
        if "list_files" not in names or "remove" in names or (
                not config.get("organize") and "move" in names):
            raise RuntimeError("工具权限与预期不符")
        print("认证与 MCP 握手通过，工具数", len(names))
        rpc({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{
            "name":"list_files","arguments":{"path":"/","page":1,"per_page":1}}})
        print("OpenList 根目录读取成功，未显示文件名。")


if __name__ == "__main__":
    cfg = json.loads(Path("/run/openlist.json").read_text(encoding="utf8"))
    address = "https://" + cfg["domain"] + "/mcp" if "--public" in sys.argv else "http://127.0.0.1:5245/mcp"
    try:
        check(cfg, address)
    except Exception as e:
        sys.exit(str(e) if isinstance(e, RuntimeError) else type(e).__name__ + " 请检查地址、DNS、证书和网络。")
