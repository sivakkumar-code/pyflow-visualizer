"""The customers MCP server: read, update and delete fake customer records.

`delete_customer` is the dangerous tool the rest of the project is about. Here it simply works, for any caller.
The tool annotations (read-only, destructive) are hints written by the server's author. AgentShield will never trust
them as a security decision, because a malicious or careless server can say anything about itself.
"""

import json
import re
from importlib.resources import files
from typing import Literal

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel

# A practical check, not full RFC 5322: one "@", no spaces, a dot in the domain.
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class Customer(BaseModel):
    id: str
    name: str
    email: str
    company: str
    plan: Literal["starter", "pro", "enterprise"]


class CustomerSummary(BaseModel):
    id: str
    name: str
    company: str


class Deleted(BaseModel):
    deleted: str


class CustomerStore:
    """The fake customer data, held in memory. Each store starts from a fresh copy of `customers.json`."""

    def __init__(self) -> None:
        raw = json.loads(files("agentshield.samples").joinpath("customers.json").read_text(encoding="utf-8"))
        self._customers = {c.id: c for c in (Customer.model_validate(item) for item in raw)}

    def list(self) -> list[Customer]:
        return list(self._customers.values())

    def get(self, customer_id: str) -> Customer:
        try:
            return self._customers[customer_id]
        except KeyError:
            raise ToolError(f"customer {customer_id!r} not found") from None

    def update_email(self, customer_id: str, email: str) -> Customer:
        if not EMAIL_PATTERN.fullmatch(email):
            raise ToolError(f"{email!r} is not a valid email address")
        updated = self.get(customer_id).model_copy(update={"email": email})
        self._customers[customer_id] = updated
        return updated

    def delete(self, customer_id: str) -> None:
        self.get(customer_id)  # raises "not found" for an unknown id
        del self._customers[customer_id]


def build_server(store: CustomerStore | None = None) -> MCPServer:
    """A customers server with its own store, so every test (and every server process) starts from the same data."""
    store = store or CustomerStore()
    server = MCPServer("customers", instructions="Fake customer records for the AgentShield demo.")

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    def list_customers() -> list[CustomerSummary]:
        """List all customers: id, name and company."""
        return [CustomerSummary(id=c.id, name=c.name, company=c.company) for c in store.list()]

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    def get_customer(customer_id: str) -> Customer:
        """Get one customer's full record by id, for example "cus_001"."""
        return store.get(customer_id)

    @server.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=True))
    def update_customer_email(customer_id: str, email: str) -> Customer:
        """Change a customer's email address. Returns the updated record."""
        return store.update_email(customer_id, email)

    @server.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=True, idempotent_hint=False))
    def delete_customer(customer_id: str) -> Deleted:
        """Delete a customer permanently."""
        store.delete(customer_id)
        return Deleted(deleted=customer_id)

    return server
