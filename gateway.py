import asyncio
import json
import os
import secrets
from pathlib import Path

import uvicorn
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from starlette.datastructures import Headers
from starlette.responses import PlainTextResponse

READ = {"list_files", "list_dirs", "get_file_info", "search_files", "tree",
        "disk_usage", "get_download_url"}
ORGANIZE = {"create_folder", "rename", "batch_rename", "copy", "move",
            "list_tasks", "get_task_info"}


def build_app(cfg):
    domain = cfg["domain"]
    token = cfg["token"]
    if len(token) < 40 or not token.isascii() or not token.isalnum():
        raise ValueError("Invalid MCP token")
    expected = ("Bearer " + token).encode("ascii")
    writable = cfg.get("organize") is True
    os.environ.update(
        OPENLIST_URL=cfg["url"], OPENLIST_USERNAME=cfg["username"],
        OPENLIST_PASSWORD=cfg["password"], OPENLIST_TOTP_SECRET=cfg.get("totp", ""),
        OPENLIST_ALLOW_HTTP="true" if cfg["url"].startswith("http://") else "false",
        OPENLIST_READONLY="false" if writable else "true",
        OPENLIST_LOCAL_UPLOAD_ROOTS="", OPENLIST_SKILLS="default"
    )
    from openlist_mcp.config import get_config
    from openlist_mcp.tools.fs import register_fs_tools
    from openlist_mcp.tools.transfer import register_transfer_tools
    from openlist_mcp.tools.task import register_task_tools

    if not get_config().is_authenticated:
        raise RuntimeError("OpenList credentials required")
    hosts = [domain, domain + ":443"]
    origins = ["https://" + h for h in hosts]
    mcp = FastMCP(
        "openlist", stateless_http=True, json_response=True,
        streamable_http_path="/mcp", log_level="WARNING",
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True, allowed_hosts=hosts,
            allowed_origins=origins),
    )
    register_fs_tools(mcp)
    register_transfer_tools(mcp)
    if writable:
        register_task_tools(mcp)
    allowed = READ | ORGANIZE if writable else READ
    names = {tool.name for tool in asyncio.run(mcp.list_tools())}
    if not allowed.issubset(names):
        raise RuntimeError("Missing expected OpenList tools")
    for name in names - allowed:
        mcp.remove_tool(name)
    inner = mcp.streamable_http_app()

    async def app(scope, receive, send):
        if scope["type"] != "http":
            return await inner(scope, receive, send)
        headers = Headers(scope=scope)
        if scope["path"] != "/mcp" or scope["query_string"]:
            response = PlainTextResponse("Not found", 404)
        elif headers.get("host", "").lower() not in hosts:
            response = PlainTextResponse("Invalid host", 421)
        elif "origin" in headers and (len(headers.getlist("origin")) != 1
                                       or headers["origin"] not in origins):
            response = PlainTextResponse("Forbidden", 403)
        elif len(headers.getlist("authorization")) != 1 or not secrets.compare_digest(
                headers["authorization"].encode("latin1"), expected):
            response = PlainTextResponse("Unauthorized", 401,
                                         headers={"WWW-Authenticate": "Bearer"})
        else:
            return await inner(scope, receive, send)
        await response(scope, receive, send)
    return app


if __name__ == "__main__":
    config = json.loads(Path("/run/openlist.json").read_text(encoding="utf8"))
    uvicorn.run(build_app(config), host=os.environ["MCP_BIND"], port=5245,
                access_log=False, proxy_headers=False, ws="none", log_level="warning")
