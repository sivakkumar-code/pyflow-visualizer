"""The pass-through gateway: agents connect here, and every tool call is forwarded to the upstream server that owns it.

```
agent ──MCP──► gateway ──MCP──► upstream "customers"   (tools listed as customers__get_customer, ...)
                       ──MCP──► upstream "payments"    (from step 10)
```

Step 03 has no security: every call is forwarded. It adds what every later check needs:
- one place every call passes through,
- tool names that say which upstream owns them,
- a correlation ID on every call: in the gateway's log, sent upstream in the request's `_meta`, and returned to the
  agent in the result's `_meta`, which replaces the upstream's (the SDK then adds the gateway's own serverInfo).

One new upstream connection per request. It costs a few local round trips, but nothing is shared between agents,
and an upstream that restarts just works. (The benchmark in step 17 measures the cost.)
"""

import logging
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, cast

from mcp import Client, MCPError
from mcp.server import Server
from mcp.server.context import ServerRequestContext
from mcp.server.mcpserver import MCPServer
from mcp.types import (
    INVALID_PARAMS,
    CallToolRequestParams,
    CallToolResult,
    ListToolsResult,
    PaginatedRequestParams,
    RequestParamsMeta,
    TextContent,
    Tool,
)
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from agentshield import __version__
from agentshield.errors import first_leaf, is_mcp_connection_failure
from agentshield.gateway import CORRELATION_ID_KEY

logger = logging.getLogger("agentshield.gateway")

SEPARATOR = "__"


@dataclass(frozen=True)
class Upstream:
    name: str
    target: str | MCPServer | Server[Any]  # the MCP endpoint URL; tests pass an in-process server instead


class Gateway:
    def __init__(self, upstreams: Sequence[Upstream]) -> None:
        self._upstreams = {u.name: u for u in upstreams}

    async def list_tools(
        self, _ctx: ServerRequestContext[Any], _params: PaginatedRequestParams | None
    ) -> ListToolsResult:
        """Every upstream's tools, renamed `<upstream>__<tool>`. An upstream that is down is left out, not fatal."""
        tools: list[Tool] = []
        for upstream in self._upstreams.values():
            try:
                upstream_tools = await _all_tools(upstream)
            except Exception as error:
                if not is_mcp_connection_failure(error):
                    raise
                logger.warning(
                    "tools/list upstream=%s unavailable (%s)", upstream.name, type(first_leaf(error)).__name__
                )
                continue
            tools += [
                tool.model_copy(update={"name": f"{upstream.name}{SEPARATOR}{tool.name}"}) for tool in upstream_tools
            ]
        return ListToolsResult(tools=tools)

    async def call_tool(self, _ctx: ServerRequestContext[Any], params: CallToolRequestParams) -> CallToolResult:
        correlation_id = uuid.uuid4().hex
        started = time.perf_counter()
        upstream_name, separator, tool_name = params.name.partition(SEPARATOR)
        upstream = self._upstreams.get(upstream_name) if separator and tool_name else None
        if upstream is None:
            _log_call(correlation_id, params.name, "unknown_tool", started)
            raise MCPError(INVALID_PARAMS, f"unknown tool: {params.name}")

        # RequestParamsMeta is a TypedDict that allows extra keys (PEP 728 `extra_items`); mypy doesn't support that
        # yet, so it rejects our own key. The cast states what the SDK accepts at runtime.
        meta = cast(RequestParamsMeta, {CORRELATION_ID_KEY: correlation_id})
        try:
            async with Client(upstream.target) as client:
                result = await client.call_tool(tool_name, params.arguments or {}, meta=meta)
            outcome = "tool_error" if result.is_error else "ok"
        except Exception as error:
            if not is_mcp_connection_failure(error):
                raise
            # The agent learns only that the upstream is unavailable: not its URL, not the network error.
            result = _error_result(f"upstream '{upstream.name}' is unavailable")
            outcome = f"upstream_unavailable ({type(first_leaf(error)).__name__})"

        _log_call(correlation_id, params.name, outcome, started)
        # Replace, don't merge: the upstream's `_meta` names the server behind the gateway (its serverInfo), which
        # the agent doesn't need to know.
        return result.model_copy(update={"meta": {CORRELATION_ID_KEY: correlation_id}})


async def _all_tools(upstream: Upstream) -> list[Tool]:
    """Every page of an upstream's tool list."""
    tools: list[Tool] = []
    cursor: str | None = None
    async with Client(upstream.target) as client:
        while True:
            page = await client.list_tools(cursor=cursor)
            tools += page.tools
            cursor = page.next_cursor
            if cursor is None:
                return tools


def _error_result(message: str) -> CallToolResult:
    return CallToolResult(is_error=True, content=[TextContent(type="text", text=message)])


def _log_call(correlation_id: str, tool: str, outcome: str, started: float) -> None:
    duration_ms = (time.perf_counter() - started) * 1000
    logger.info(
        "tools/call correlation_id=%s tool=%s outcome=%s duration_ms=%.1f", correlation_id, tool, outcome, duration_ms
    )


def build_gateway(upstreams: Sequence[Upstream]) -> Server[Any]:
    gateway = Gateway(upstreams)
    return Server(
        "agentshield",
        version=__version__,
        instructions="AgentShield gateway. Tools are named <upstream>__<tool>.",
        on_list_tools=gateway.list_tools,
        on_call_tool=gateway.call_tool,
    )


async def _health(_request: Request) -> JSONResponse:
    """Liveness only: the gateway process is up. It does not check the upstreams."""
    return JSONResponse({"status": "ok"})


def build_gateway_app(upstreams: Sequence[Upstream], host: str = "127.0.0.1") -> Starlette:
    """The gateway as an ASGI app: MCP at `/mcp`, liveness at `/health`."""
    return build_gateway(upstreams).streamable_http_app(
        host=host, custom_starlette_routes=[Route("/health", _health, methods=["GET"])]
    )
