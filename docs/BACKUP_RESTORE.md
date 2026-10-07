# MarineDrive Local Backup & Restore (MD-BACKUP-01)

Disaster-recovery snapshots of the durable LOCAL state that is **not** recoverable
from GitHub, written to an external folder (default
`~/Documents/TradingBackups/MarineDriveOne`). Configure with
`MARINEDRIVE_BACKUP_DIR`; disable with `MARINEDRIVE_BACKUP_DISABLE=true`.

## Backed up (durable state)
- `trade_evidence.sqlite` — snapshotted **transactionally** (sql.js `export()`), never by copying a live file.
- `empirical_outcomes_durable_mirror.json`, trade records (`orders_live/shadow.json`, `trade_journal.json`, `rejected_trades.json`).
- Server/AutoTrader: `autotrader_executor_state.json` (open Shadow positions), `autotrader_state.json` (desired/running + launch config).
- Books: `marinedrive_live_book.json`, `marinedrive_lite_book.json`, `live_position_metadata.json`.
- Brain/learning/research: `marinedrive_brain.json`, `marinedrive_selection_ledger.json`, `marinedrive_exit_paths.json`, `historical_research.json`.
- Risk: `server_risk_state.json` (+ `.backup.json`).
- Execution identity: `live_entry_intents.json`, `alpaca_provider_protection.json` (when present).
- Verification + EOD: `verification_evidence.json`, `verification_store.json`, `eod_evidence_report_*`, `eod_learning_digest.json`.

## Excluded (never copied to a synced folder)
- **Secrets/auth:** `alpaca_credentials.json`, `marinedrive_alpaca_credential.json`, `terminal_owner_*.json`, `terminal_revocation.json`.
- **Ephemeral:** `*.executor_lease.json` (leases) — a fresh process must re-acquire.
- **Logs/caches/temp:** `*.log`, `*.jsonl`, `price_feed_errors.json`, `free_tier_quota_errors.json`, `system_audit_logs.json`, `signal_performance_telemetry.json`, `*.tmp`, `*-journal`.
- **Regenerable:** `seed_*.json`, `eod_archive_*.json`, `trade_evidence_snapshot.json`.

## Layout / guarantees
```
TradingBackups/MarineDriveOne/
  latest.json                     # atomic pointer to the newest snapshot
  snapshots/<UTC-stamp>-<seq>-<reason>/
    manifest.json                 # sha256 per file + excluded list + commit
    ...files...
```
- Versioned snapshots; **atomic publication** (temp dir → rename).
- **Bounded retention**: newest `MARINEDRIVE_BACKUP_KEEP` (default 10); interrupted `.tmp-*` dirs older than 1h are pruned.
- **Integrity**: sha256 per file; SQLite `PRAGMA integrity_check` on verify.
- **Non-blocking**: own unref'd timer (default 15 min) + startup (30s) + shutdown snapshot; failures are recorded (`getBackupStatus`) and never stop trading.

## Manual commands
```bash
npm run backup                    # create a snapshot + verify
npm run backup -- --list          # list snapshots
npm run backup -- --verify [id]   # verify checksums + sqlite integrity
npm run restore -- --list
npm run restore -- --verify <id>
npm run restore -- --restore <id> [--data-dir <path>]
npm run restore -- --restore-latest [--data-dir <path>]
```
Run `npm run backup` from a shell when you want an ad-hoc snapshot. For a
guaranteed-consistent SQLite copy, prefer the server's periodic snapshots (or
stop the server first), since the standalone script copies the on-disk file.

## Restore procedure (total disk loss)
1. Fresh clone of this repo; `npm ci`; `npm run build`.
2. `npm run restore -- --restore-latest` (or a chosen `<id>`) into the repo `data/`.
3. Start the server (`npm run start:local`, or the launchd daemon).
4. **Reconnect Alpaca** (re-enter credentials in the UI — they are intentionally
   excluded from backups).
5. **Reconcile**: the broker (account/positions/orders) is authoritative for LIVE
   state; the server reconciles the canonical LIVE book before any new autonomous
   LIVE exposure. Shadow/learning/risk/books/Brain state are restored from the snapshot.
