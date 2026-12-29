# CareerOps over local MCP

This optional server lets a trusted client query one workspace over standard input and output. It does not listen on a network port, change any client configuration, run agents or write to CareerOps. Without this adapter the normal CLI needs no MCP dependencies.

## Setup

From a trusted checkout with the [core installed](../docs/SETUP.md), install the adapter separately:

```sh
npm --prefix mcp install --ignore-scripts
node --test tests/mcp-stdio.test.mjs
```

The protocol test uses fictional records and skips when the optional SDK is absent. The projection tests also run in a core-only checkout.

In your MCP client, launch Node directly. Replace both absolute paths below before connecting. Never point a client you don't trust at your workspace.

```json
{
  "mcpServers": {
    "career-ops": {
      "command": "node",
      "args": ["/path/to/career-ops/mcp/server.mjs"],
      "env": { "CAREER_OPS_ROOT": "/path/to/my-workspace" }
    }
  }
}
```

The process uses [CareerOps data-root resolution](../DATA_CONTRACT.md#custom-data-directory) at startup. Set an explicit absolute root to avoid inheriting the wrong workspace. An existing tracker or pipeline override must resolve to a regular file inside that root. Legacy root-level files work too. Callers cannot override paths via a tool. Disconnect the client or stop the process to revoke access.

## Tools

- **`workspace_summary`** (no arguments): tracker total and counts by canonical status, plus the number of unfinished, actionable pipeline postings. Each source has `source: "ok"`, `"missing"` or `"unreadable"`; unavailable counts are omitted, not reported as zero.
- **`list_jobs`**: tracker rows only, in file order. Optionally pass a canonical `status` from tool discovery, a zero-based `offset` (default 0) and `limit` (1–50, default 20). For example, `{"status":"Applied","limit":10}`. Keep the same filter and pass `nextOffset` as the next offset until it is null. Each call reads the files afresh. If the tracker changes during pagination, restart from zero.

Rows include only tracker number, company, role, canonical status and numeric score (null when unavailable). Unrecognized statuses are grouped as `Unknown`. Nonempty trackers need a recognized table header; ambiguous tracker numbers fail closed. Company and role values are truncated to 200 characters and cells resembling paths or URLs are omitted as null.

**Privacy:** A connected client can see individual jobs, not just totals. Its provider may receive these results. No tracker notes, file metadata, document contents or URL fields are returned. Free text in company and role cells may still contain private or untrusted content. Do not treat it as instructions. This is an API boundary, not an OS sandbox; use trusted workspace files and restrict the process's filesystem permissions.
