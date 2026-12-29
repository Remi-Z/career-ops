# One private dashboard, two devices

Run career-ops on **one host you control**. Both devices connect to the same
dashboard. The host owns the tracker, pipeline, reports and background jobs;
the devices need only a browser and SSH. This is single-user access, not a
multi-user permission system. Anyone who can reach the dashboard can act as
the operator. Use a trusted, single-user host and trusted client devices.

## Rehearse with a fictional tracker

Use a clean checkout on the host and a fresh shell with no career-ops overrides
or personal `.env` files. Follow [Setup](SETUP.md) for Node and Git. From the
checkout run `npm install` and `npm --prefix web ci` as in the
[launcher guide](WEB_UI.md). An AI CLI is not needed to inspect the fixture.
The [Docker image](../DOCKER.md) alone does not install one for agent work.

Run these POSIX shell commands on the host, **not** against your real tracker.
Keep this terminal for the entire rehearsal. Use a different port if occupied.

```sh
umask 077
unset CAREER_OPS_TRACKER CAREER_OPS_PROFILE CAREER_OPS_PIPELINE CAREER_OPS_DATA_DIR
unset CAREER_OPS_WEB_ALLOWED_HOSTS
demo=$(mktemp -d "${TMPDIR:-/tmp}/career-demo.XXXXXXXX") || exit 1
export CAREER_OPS_ROOT="$demo/live"
mkdir -p "$CAREER_OPS_ROOT/data"
cat > "$CAREER_OPS_ROOT/data/applications.md" <<'TABLE'
| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-01-01 | Example Labs | Tester | 4.2 | Evaluated | — | — | Demo | — |
TABLE
: > "$CAREER_OPS_ROOT/data/pipeline.md"
printf 'Demo root: %s\n' "$CAREER_OPS_ROOT"
npm run ui -- --no-open --port=3000
```

Check that the launcher reports the demo root and **127.0.0.1:3000**. Stop
if either differs. There is [no dashboard login](../web/README.md#safety);
the allowed-hosts setting is not authentication. Do not open a public port.

## Connect and check a change

On **each device**, use your own SSH login and a host key you have verified
independently. Replace `you@host` with that destination. If both terminals are
on one test machine, change the second **local** port to 3301.

```sh
ssh -N -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes \
  -L 127.0.0.1:3300:127.0.0.1:3000 you@host
```

Leave each [SSH forward](https://man.openbsd.org/ssh#L) running. Open
`http://127.0.0.1:3300/api/pipeline` in each browser. Check for **Example Labs**
and **Evaluated**. This JSON check works even if the dashboard asks for
onboarding. Use the root URL without `/api/pipeline` for the normal dashboard.

Stop the demo server with Ctrl+C. **In that same host shell**, check the
printed path before changing the fictional row. Restart the server:

```sh
test -n "$demo" && test "$CAREER_OPS_ROOT" = "$demo/live" &&
  node set-status.mjs --row 1 Discarded --json &&
  npm run ui -- --no-open --port=3000
```

Refresh both browsers. Both should show **Discarded**. If not, check the
forward destination, resolved data root and tracker overrides before writing
anything else. Stop the server and each SSH tunnel with Ctrl+C when done.

## Prove you can restore

In the same host shell, use the demo data only. Stop on any error or unexpected
warning. A dry run creates no backup. Use new destinations on every rehearsal.

```sh
(
  set -eu
  test -n "$demo" && test "$CAREER_OPS_ROOT" = "$demo/live"
  node backup.mjs --dest "$demo/backup" --dry-run --json
  node backup.mjs --dest "$demo/backup" --json
  mkdir "$demo/restored"
  cp -R "$demo/backup/." "$demo/restored/"
  cmp "$demo/live/data/applications.md" "$demo/restored/data/applications.md"
  cmp "$demo/live/data/status-log.tsv" "$demo/restored/data/status-log.tsv"
)
```

Both comparisons should exit zero without output. Run
`CAREER_OPS_ROOT="$demo/restored" npm run ui -- --no-open --port=3000`
and inspect the restored row before relying on this procedure.

## Switch to a real workspace

1. Match the code versions. Pause local jobs and writers. Keep the original
   intact. Follow [Backup strategies](BACKUP_STRATEGIES.md) to make and
   verify a fresh private backup. Check warnings and exclusions including
   symlinks, contacts and references. Handle credentials separately. Review
   plugins, hooks and settings before trusting any restored executable content.
2. Transfer the backup over an authenticated, encrypted channel to a new
   host-only directory outside the code checkout. Never push it to a fork.
   Reserve another protected location for versioned, off-host backups.
3. Set [`CAREER_OPS_ROOT`](../DATA_CONTRACT.md#custom-data-directory) to that
   absolute directory in the launcher and each worker. Check
   `node doctor.mjs --json` and review any per-file overrides. Compare tracker and report counts
   before enabling jobs on the host alone. Do not sync two writable copies.
4. The web dashboard's saved chats can live in the data root. External AI chat
   histories, browser logins and local credentials do **not** become shared
   client sessions. Reconnect them separately where needed.

**Rollback:** stop host jobs and writes first. Back up any new changes.
If nothing has changed, resume on the original. Otherwise restore the latest
host data to a fresh local directory and reconcile it with the preserved
copy before choosing one writable root. Never overwrite a newer tracker.
