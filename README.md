# Ironfront

Fully online World War III grand-strategy game in the browser — Android and PC.
The main page is the living world map: **all countries of the real world, with provinces,
roads, rail, seas, straits, ports, cities and strategic points**, from the first slice.
Pick a country, build its economy and army, ally, declare war, march on the map, occupy
provinces, negotiate peace — against real players in 30–45 day seasons. Like HOI4 /
Age of History 3 in spirit, simpler in input, fully online, Persian first.

## Status
Documentation and stage plan (00–19, merged from 60 stages at Amin's order 2026-12-30). First slice 00–03 ends in a HARD STOP for Amin's
visual approval. Building agent runs on Moz4 (DeepSeek V4.1 Flash 1214 High, no subagents);
Moz supervises and verifies the real artifact.

## Read first
- docs/01-vision.md — what Amin ordered, pillars, non-goals
- docs/02-map-and-world-data.md — full-world map, layers, data provenance, perf gate
- stages/stage-00.md … stage-19.md — ordered build stages with contracts and evidence
- MASTER-PROMPT.md — the one prompt for the building agent
- PROGRESS.md — stage evidence ledger

## Stack
Rust authoritative server, WebSocket realtime, TypeScript/Svelte client with Canvas/WebGL
map renderer, SQLite on Moz4 (PostgreSQL migration path documented), PWA installable.
