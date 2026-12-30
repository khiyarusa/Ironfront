# Tech Architecture

## Stack (with rationale)
- **Rust authoritative server core** — Amin's fast-language rule; simulation, pathfinding on
  province/road/sea graphs, combat, economy ticks; one binary, low RAM for Moz4 (4GiB/15GiB).
- **WebSocket realtime** (tokio + axum or equivalent), delta protocol, snapshot catch-up.
- **TypeScript + Svelte client**, Canvas/WebGL vector map renderer, PWA installable Android+PC.
  Client is UI/rendering only; no game truth, no slow-language simulation shell.
- **SQLite** for v1 on Moz4 (single server, seasons as databases, WAL, backups) with documented
  migration path to PostgreSQL when seasons outgrow one box; choice recorded with measurements.
- Map data pipeline in Rust offline; versioned tiles/graphs served static + CDN-cacheable.

## Deployment on Moz4
Single Rust binary + static client + SQLite; systemd-style boot hook; health endpoint; log rotation;
daily backup of season DB; disk budget watched (15GiB): map data, DB, logs capped with alerts.
Building agent: DeepSeek V4.1 Flash 1214 free, High thinking, no subagents, on Moz4.
Moz supervises, writes docs/prompts, verifies real artifact; agent codes.

## Repository rules
Public repo khiyarusa/Ironfront. Docs in repo are source of truth. Stage = pushed commit +
green CI + PROGRESS evidence + screenshots. Never read binary files into agent context.
