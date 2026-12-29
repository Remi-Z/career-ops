# Read a private workspace from an MCP client over SSH

This is an optional setup for **one operator**. The workspace stays on your
host. The client launches `ssh` as a [stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio);
SSH runs one fixed command on the host and carries the protocol over its
standard streams. There is no new HTTP endpoint or dashboard port.

Use this only if the client can start a local process, and only with a host
you already administer over SSH. A hosted client that accepts only an HTTPS
URL cannot use this example. It would need a supported private bridge or a
separately maintained adapter with authentication, authorization, encrypted
transport and revocation. Do **not** point it at the web dashboard.

## Know what the client will see

This example uses the independent [community workspace-mcp plugin](https://github.com/theridgerugby/career-ops-plugin-workspace-mcp)
at the [registry revision](../plugins-registry/workspace-mcp.json), not a
built-in server. Its stdio entry point is separate from the finite export
hook. Review the exact checkout before running it. Enabling or disabling
the hook does not start or revoke a stdio session.

Version 0.1.2 exposes **all four** read-only tools: summary, list, job detail,
and application file metadata. A client can obtain employers, roles, URLs,
scores and absolute file paths. Its model provider may receive those values.
SSH limits who connects, not which of those tools they can call. If only
counts are allowed, **stop here**: use a reviewed server that enforces that
restriction at dispatch. Prompts and client-side tool hiding are not enough.

## Set up on the host

Use an unprivileged account without access to unrelated files or credentials.
Give it read-only access to a trusted code checkout, the reviewed plugin and a
separate test data directory. Keep code, dependencies, keys and launcher
outside the writable data tree. Install [core dependencies](SETUP.md) in the
code checkout first. Replace the example paths throughout, including the
absolute path to Node on the host.

Start with a **new, empty** test directory, never a real workspace. As the
operator who owns this fixture, replace the directory with one you can
create. Grant the reader read-only access after writing the two inputs:

```sh
umask 077
mkdir /srv/career-demo && mkdir /srv/career-demo/data || exit 1
cat > /srv/career-demo/data/applications.md <<'TABLE'
| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-01-01 | Example Labs | Tester | 4.2 | Evaluated | — | — | Demo | — |
TABLE
printf '%s\n' '- [ ] https://example.invalid/jobs/2 | Fictional | QA' > /srv/career-demo/data/pipeline.md
```

Save this as an executable, operator-controlled `/opt/career-mcp-demo`:

```sh
#!/bin/sh
exec /usr/bin/node /opt/workspace-mcp/bin/server.mjs \
  --code-root /opt/career-ops --data-root /srv/career-demo
```

Run the plugin's `node test/smoke.mjs --code-root /opt/career-ops` from its
checkout first. Test the launcher locally with an MCP client. Set roots only
in the launch command. Keep shell startup messages off stdout.

## Restrict and connect the client

Give each device a dedicated key. For an OpenSSH server supporting the
[authorized_keys restrictions](https://man.openbsd.org/sshd#AUTHORIZED_KEYS_FILE_FORMAT),
the corresponding public key line for the reader account can look like this
(replace the key placeholder; keep it all on one line):

```text
restrict,command="/opt/career-mcp-demo" ssh-ed25519 PUBLIC_KEY_BASE64 career-demo-device
```

The forced command must not evaluate `SSH_ORIGINAL_COMMAND`. Do not grant
a shell, forwarding or a PTY to that key. Verify the host key independently
and provision it in the client's known hosts before using noninteractive SSH.
In the client's SSH config, choose a dedicated alias:

```sshconfig
Host career-demo
    HostName host.example.invalid
    User career-reader
    IdentityFile ~/.ssh/career-demo
    IdentitiesOnly yes
    BatchMode yes
    StrictHostKeyChecking yes
    ClearAllForwardings yes
    ForwardAgent no
    ControlPath none
```

Use an actual private hostname instead of the reserved example name.
Configure a client that supports the following command/args format:

```json
{
  "mcpServers": {
    "career-demo": {
      "command": "ssh",
      "args": ["-T", "career-demo", "career-mcp"]
    }
  }
}
```

The final argument is a fixed request, **not** a shell. The server's key
restriction replaces it with the launcher. An unrestricted login that merely
runs an arbitrary command is not equivalent.

## Acceptance and revocation

1. Compare `workspace_summary` locally and through the SSH client. Compare
   totals, not timestamps: one application, one inbox entry, one pending.
2. Check discovery against the four tools above. Calling `workspace_summary`
   with a `dataRoot` argument or calling `set_status` must fail. Check the
   two fixture files are unchanged.
3. Disconnect. Remove the dedicated public key from the reader's authorized
   keys, terminate any existing sessions using it, and confirm a new connection
   cannot initialize. Revoking one device should not affect another device's key.

If the remote result differs, check the forced command, absolute paths,
file permissions and client tool cache. Do not turn off host-key checking,
grant write access or expose an HTTP port to troubleshoot. Only replace the
fictional data after reviewing the returned fields and the client's data policy.
