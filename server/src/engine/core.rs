use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub fn spawn_unit(&mut self, owner: Cid, kind: UnitKind, location: Pid, morale: f32) -> u64 {
        let id = self.next_unit_id;
        self.next_unit_id += 1;
        self.units.insert(id, Unit {
            id, owner, kind, strength: 100.0, morale, supply: 100.0,
            location, route: Vec::new(), route_idx: 0, progress: 0.0,
            state: UnitState::Defending, target: None, created_tick: self.tick,
            stance: "hold".to_string(), mission: None, xp: 0.0, general: String::new(),
        });
        // New units join the country's first army; create one if none exists yet.
        let existing = self.armies.values().find(|a| a.owner == owner).map(|a| a.id);
        if let Some(aid) = existing {
            if let Some(a) = self.armies.get_mut(&aid) { a.unit_ids.push(id); }
        } else {
            let aid = self.next_army_id.max(1);
            self.next_army_id = aid + 1;
            let name = format!("Army {}", self.armies.values().filter(|a| a.owner == owner).count() + 1);
            self.armies.insert(aid, Army {
                id: aid, owner, name, unit_ids: vec![id], stance: "hold".to_string(),
                front_country: None, plan_id: None, general: String::new(),
            });
        }
        id
    }

    pub(crate) fn attach_army_units(&mut self) {
        // Defensive repair for older saved states: every unit belongs to exactly one army.
        let mut missing: Vec<(u64, Cid)> = self.units.values()
            .filter(|u| !self.armies.values().any(|a| a.unit_ids.contains(&u.id)))
            .map(|u| (u.id, u.owner)).collect();
        missing.sort_unstable();
        for (uid, owner) in missing {
            if let Some(aid) = self.armies.values().find(|a| a.owner == owner).map(|a| a.id) {
                if let Some(a) = self.armies.get_mut(&aid) { a.unit_ids.push(uid); }
            } else {
                let aid = self.next_army_id.max(1);
                self.next_army_id = aid + 1;
                self.armies.insert(aid, Army {
                    id: aid, owner, name: "Army 1".to_string(), unit_ids: vec![uid],
                    stance: "hold".to_string(), front_country: None, plan_id: None, general: String::new(),
                });
            }
        }
        // Drop dead unit ids from armies.
        let alive: HashSet<u64> = self.units.keys().copied().collect();
        for a in self.armies.values_mut() {
            a.unit_ids.retain(|id| alive.contains(id));
        }
    }

    pub fn push_event(&mut self, kind: &str, fa: &str, en: &str, pid: Option<Pid>, cid: Option<Cid>, severity: u8) {
        let id = self.next_event_id;
        self.next_event_id += 1;
        self.events.push(GameEvent {
            id, tick: self.tick, kind: kind.to_string(),
            text_fa: fa.to_string(), text_en: en.to_string(), pid, cid, severity,
        });
        if self.events.len() > 400 { self.events.drain(0..self.events.len() - 400); }
    }

    pub fn recompute_scores(&mut self, world: &World) {
        let mut owned = vec![0u32; self.countries.len()];
        let mut controlled = vec![0u32; self.countries.len()];
        let mut score = vec![0.0f64; self.countries.len()];
        for (pid, p) in self.provinces.iter().enumerate() {
            owned[p.owner as usize] += 1;
            controlled[p.controller as usize] += 1;
            let m = &world.meta.provinces[pid];
            let val = (m.pop / 1_000_000.0) * 1.5 + (m.gdp / 10_000.0) + (p.industry as f64 / 45.0)
                + (p.control as f64 / 100.0) * 0.8 + if m.cap { 6.0 } else { 0.0 };
            score[p.controller as usize] += val;
        }
        for (cid, c) in self.countries.iter_mut().enumerate() {
            c.score = score[cid] + owned[cid] as f64 * 0.05;
            if owned[cid] == 0 && !world.country_provinces(cid).is_empty() { c.alive = false; }
        }
    }

    pub fn update_trade_routes(&mut self) {
        let wars = &self.wars;
        let sanctions = &self.sanctions;
        // Enemy ports under blockade stop trade flows touching them.
        let mut blockaded: Vec<(Pid, Cid)> = Vec::new();
        for u in self.units.values() {
            if u.kind.is_naval() && u.mission.as_deref() == Some("blockade") {
                if let Some(prov) = self.provinces.get(u.location as usize) {
                    if prov.controller != u.owner && self.at_war(u.owner, prov.controller) {
                        blockaded.push((u.location, u.owner));
                    }
                }
            }
        }
        for r in &mut self.trade_routes {
            let blocked = blockaded.iter().any(|&(pid, by)| (pid == r.from || pid == r.to) && (wars.contains(&pair(r.a, by)) || wars.contains(&pair(r.b, by))));
            r.active = if r.a == r.b {
                self.countries.get(r.a as usize).map(|c| c.alive).unwrap_or(false)
            } else {
                !wars.contains(&pair(r.a, r.b)) && !sanctions.contains(&pair(r.a, r.b))
            } && !blocked;
        }
    }

    pub fn add_strike(&mut self, pid: Pid, owner: Cid, kind: &str, damage: f32, intercepted: bool) {
        let id = self.next_strike_id.max(1);
        self.next_strike_id = id + 1;
        self.strikes.push(Strike {
            id, tick: self.tick, pid, owner, kind: kind.to_string(),
            damage: (damage * 10.0).round() / 10.0, intercepted,
        });
        if self.strikes.len() > 48 { let cut = self.strikes.len() - 48; self.strikes.drain(0..cut); }
    }

    pub(crate) fn intercept_chance(&self, pid: usize) -> f32 {
        let p = &self.provinces[pid];
        ((p.airdefense as f32) * 0.16 + p.defense * 0.01).clamp(0.0, 0.85)
    }

    pub(crate) fn intercept_roll_extra(&self, pid: usize, salt: u64, extra: f32) -> bool {
        let chance = (self.intercept_chance(pid) + extra).clamp(0.0, 0.95);
        let roll = (stable_hash(self.seed ^ 0x5EA, self.tick, ((pid as u64) << 8) ^ salt) % 1000) as f32 / 1000.0;
        roll < chance
    }

    pub(crate) fn intercept_roll(&self, pid: usize, salt: u64) -> bool {
        self.intercept_roll_extra(pid, salt, 0.0)
    }

    /// Sea-zone path for navies: requires ports at both ends and skips zones blockaded by enemies.
    pub fn naval_path(&self, world: &World, from: usize, to: usize, actor: Cid) -> Option<(Vec<usize>, f64)> {
        let nprov = self.provinces.len();
        if from >= nprov || to >= nprov { return None; }
        if from == to { return Some((vec![from], 0.0)); }
        let pza = &world.port_zones[from];
        let pzb = &world.port_zones[to];
        if pza.is_empty() || pzb.is_empty() { return None; }
        let blocked = self.blocked_zones_for(world, actor);
        let mut q: VecDeque<usize> = VecDeque::new();
        let mut seen = vec![false; world.sea_adj.len()];
        for &z in pza {
            if z < seen.len() && !seen[z] && !blocked.contains(&z) {
                seen[z] = true; q.push_back(z);
            }
        }
        while let Some(z) = q.pop_front() {
            if pzb.contains(&z) { return Some((vec![from, to], world.province_km(from, to) * 1.15)); }
            if let Some(adj) = world.sea_adj.get(z) {
                for &(nz, _) in adj {
                    if nz < seen.len() && !seen[nz] && !blocked.contains(&nz) {
                        seen[nz] = true; q.push_back(nz);
                    }
                }
            }
        }
        None
    }

    pub(crate) fn blocked_zones_for(&self, world: &World, actor: Cid) -> HashSet<usize> {
        let mut out = HashSet::new();
        for u in self.units.values() {
            if !u.kind.is_naval() || u.mission.as_deref() != Some("blockade") { continue; }
            let hostile = u.owner != actor && self.at_war(u.owner, actor);
            if !hostile { continue; }
            if let Some(zones) = world.port_zones.get(u.location as usize) {
                for &z in zones { out.insert(z); }
            }
        }
        for c in &self.closed_straits {
            if c.until_tick <= self.tick { continue; }
            if let Some(s) = world.graph.straits.iter().find(|s| s.id == c.id) {
                for &z in &s.zones { out.insert(z); }
            }
        }
        out
    }

    /// Recent strikes visible to a viewer (own/allied strikes + any in sensor range).
    pub fn visible_strikes(&self, world: &World, viewer: Option<Cid>) -> Vec<Strike> {
        let Some(v) = viewer else { return Vec::new(); };
        let team = self.team(v);
        let vis = self.visible_provinces(world, Some(v));
        let mut out: Vec<Strike> = self.strikes.iter()
            .filter(|s| team.contains(&s.owner) || vis.contains(&s.pid))
            .cloned().collect();
        if out.len() > 24 { let cut = out.len() - 24; out.drain(0..cut); }
        out
    }

    /// Strait chokepoint status: blockaded by a hostile naval unit sitting on a port of that strait.
    pub fn strait_status(&self, world: &World, viewer: Option<Cid>) -> Vec<StraitStatus> {
        let vis = viewer.map(|v| self.visible_provinces(world, Some(v))).unwrap_or_default();
        let team = viewer.map(|v| self.team(v));
        world.graph.straits.iter().map(|s| {
            let mut blocked_by = None;
            for u in self.units.values() {
                if !u.kind.is_naval() || u.mission.as_deref() != Some("blockade") { continue; }
                let zones = world.port_zones.get(u.location as usize);
                let in_strait = zones.map(|zs| zs.iter().any(|z| s.zones.contains(z))).unwrap_or(false);
                if !in_strait { continue; }
                let visible = match (&team, viewer) {
                    (Some(t), Some(_)) => t.contains(&u.owner) || vis.contains(&u.location),
                    _ => false,
                };
                if visible { blocked_by = Some(u.owner); break; }
            }
            let closed = self.closed_straits.iter().any(|c| c.id == s.id && c.until_tick > self.tick);
            StraitStatus {
                id: s.id.clone(), name: s.name.clone(), fa: s.fa.clone(),
                lon: s.lon as f32, lat: s.lat as f32, blocked_by, closed,
            }
        }).collect()
    }

}
