use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub(crate) fn tick_air(&mut self, world: &World) {
        let mut ids: Vec<u64> = self.units.values()
            .filter(|u| u.kind.is_air() && u.mission.is_some())
            .map(|u| u.id).collect();
        ids.sort_unstable();
        let nprov = self.provinces.len();
        for id in ids {
            let Some(u) = self.units.get(&id).cloned() else { continue };
            let Some(mission) = u.mission.clone() else { continue };
            let Some(target) = u.target else { continue };
            let tpid = target as usize;
            if tpid >= nprov { continue; }
            if u.location != target { continue; }
            let ctrl = self.provinces[tpid].controller;
            let team = self.team(u.owner);
            if team.contains(&ctrl) || !self.at_war(u.owner, ctrl) {
                if let Some(um) = self.units.get_mut(&id) {
                    um.mission = None;
                    um.state = UnitState::Defending;
                    um.target = None;
                    um.route.clear(); um.route_idx = 0; um.progress = 0.0;
                }
                continue;
            }
            let enemy_team = self.team(ctrl);
            let enemy_air_at = self.units.values()
                .filter(|e| e.kind.is_air() && e.location == target && enemy_team.contains(&e.owner) && e.owner != u.owner)
                .count() as f32;
            let extra_intercept = match mission.as_str() {
                "strategic" => 0.10 + enemy_air_at * 0.12,
                "bombing" | "sead" | "superiority" => enemy_air_at * 0.12,
                _ => 0.0,
            };
            let intercepted = self.intercept_roll_extra(tpid, id, extra_intercept);
            let mut dmg = 0.0f32;
            if mission == "bombing" {
                if !intercepted {
                    dmg = 10.0 + u.kind.power() * 0.35;
                    let p = &mut self.provinces[tpid];
                    p.supply = (p.supply - dmg * 1.5).max(0.0);
                    p.defense = (p.defense - dmg * 0.16).max(0.0);
                    p.industry = (p.industry - dmg * 0.10).max(0.0);
                    if p.airdefense > 0 && (dmg > 9.0) { p.airdefense = p.airdefense.saturating_sub(1); }
                } else {
                    dmg = 2.0;
                    if let Some(um) = self.units.get_mut(&id) { um.strength = (um.strength - 6.0).max(5.0); }
                }
                self.add_strike(target, u.owner, "air", dmg, intercepted);
                if self.tick % 3 == 0 {
                    let pname = world.meta.provinces[tpid].name.clone();
                    let pfa = world.meta.provinces[tpid].fa.clone();
                    self.push_event("air_bombing", &format!("بمباران {pfa}."), &format!("Bombing {pname}."), Some(target), Some(u.owner), 2);
                }
            } else if mission == "strategic" {
                if !intercepted {
                    dmg = 16.0 + u.kind.power() * 0.5;
                    let p = &mut self.provinces[tpid];
                    p.supply = (p.supply - dmg * 1.8).max(0.0);
                    p.industry = (p.industry - dmg * 0.30).max(0.0);
                    p.defense = (p.defense - dmg * 0.20).max(0.0);
                    if p.factory > 0 && dmg > 20.0 { p.factory = p.factory.saturating_sub(1); }
                    if p.refinery > 0 && dmg > 24.0 { p.refinery = p.refinery.saturating_sub(1); }
                } else {
                    dmg = 3.0;
                    if let Some(um) = self.units.get_mut(&id) { um.strength = (um.strength - 9.0).max(5.0); }
                }
                self.add_strike(target, u.owner, "strategic", dmg, intercepted);
                if self.tick % 3 == 0 {
                    let pname = world.meta.provinces[tpid].name.clone();
                    let pfa = world.meta.provinces[tpid].fa.clone();
                    self.push_event("strategic_bombing", &format!("بمباران راهبردی {pfa}."), &format!("Strategic bombing of {pname}."), Some(target), Some(u.owner), 3);
                }
            } else if mission == "sead" {
                if !intercepted {
                    let p = &mut self.provinces[tpid];
                    let before = p.airdefense;
                    p.airdefense = p.airdefense.saturating_sub(2);
                    if before > 0 { dmg = 12.0; }
                    p.defense = (p.defense - 3.0).max(0.0);
                    p.supply = (p.supply - 8.0).max(0.0);
                } else {
                    dmg = 2.0;
                    if let Some(um) = self.units.get_mut(&id) { um.strength = (um.strength - 6.0).max(5.0); }
                }
                self.add_strike(target, u.owner, "sead", dmg, intercepted);
                if self.tick % 3 == 0 {
                    let pname = world.meta.provinces[tpid].name.clone();
                    let pfa = world.meta.provinces[tpid].fa.clone();
                    self.push_event("air_sead", &format!("سرکوب پدافند {pfa}."), &format!("SEAD over {pname}."), Some(target), Some(u.owner), 2);
                }
            } else if mission == "superiority" {
                let mut targets: Vec<u64> = self.units.values()
                    .filter(|e| e.kind.is_air() && e.location == target && enemy_team.contains(&e.owner) && e.owner != u.owner)
                    .map(|e| e.id).collect();
                targets.sort_unstable();
                if targets.is_empty() {
                    if self.provinces[tpid].airdefense > 0 && !intercepted {
                        self.provinces[tpid].airdefense = self.provinces[tpid].airdefense.saturating_sub(1);
                        dmg = 2.0;
                    }
                } else {
                    for tid in targets {
                        if let Some(e) = self.units.get_mut(&tid) {
                            let hit = if intercepted { 1.5 } else { 5.0 + u.kind.power() * 0.15 };
                            e.strength = (e.strength - hit).max(0.0);
                            e.morale = (e.morale - 2.0).max(5.0);
                            dmg += hit;
                        }
                    }
                }
                self.add_strike(target, u.owner, "air", dmg, intercepted);
            }
            if let Some(um) = self.units.get_mut(&id) {
                um.supply = (um.supply - 1.2).max(0.0);
                if um.supply <= 10.0 {
                    um.mission = None;
                    um.state = UnitState::Defending;
                    um.target = None;
                    um.route.clear(); um.route_idx = 0; um.progress = 0.0;
                }
            }
            // Destroy depleted air wings.
            if let Some(um) = self.units.get(&id) {
                if um.strength <= 5.0 { self.units.remove(&id); }
            }
        }
    }

    pub(crate) fn tick_navy(&mut self, world: &World) {
        let nprov = self.provinces.len();
        // Active blockade / patrol effects and fuel use.
        let mut ids: Vec<u64> = self.units.values().filter(|u| u.kind.is_naval()).map(|u| u.id).collect();
        ids.sort_unstable();
        for id in &ids {
            let Some(u) = self.units.get(id).cloned() else { continue };
            if let (Some(mission), Some(target)) = (u.mission.as_deref(), u.target) {
                if u.location == target && (target as usize) < nprov {
                    let ctrl = self.provinces[target as usize].controller;
                    if mission == "blockade" && ctrl != u.owner && self.at_war(u.owner, ctrl) {
                        let p = &mut self.provinces[target as usize];
                        p.supply = (p.supply - 5.0).max(0.0);
                        p.control = (p.control - 1.5).max(0.0);
                        if self.tick % 4 == 0 {
                            let pname = world.meta.provinces[target as usize].name.clone();
                            let pfa = world.meta.provinces[target as usize].fa.clone();
                            self.push_event("port_blockaded",
                                &format!("بندر {pfa} محاصره شد."),
                                &format!("{pname} port blockaded."),
                                Some(target), Some(u.owner), 2);
                        }
                    }
                }
            }
            if let Some(um) = self.units.get_mut(id) {
                um.supply = (um.supply - 0.4).max(5.0);
                let loc = um.location as usize;
                if loc < nprov && self.provinces[loc].controller == um.owner && self.provinces[loc].shipyard > 0 {
                    let sy = self.provinces[loc].shipyard as f32;
                    um.strength = (um.strength + 0.3 * sy).min(100.0);
                    um.supply = (um.supply + 0.6 * sy).min(100.0);
                }
            }
        }
        // Contact-driven naval combat: hostile fleets at the same port fight each tick.
        let mut by_pid: HashMap<Pid, Vec<u64>> = HashMap::new();
        for u in self.units.values() {
            if u.kind.is_naval() { by_pid.entry(u.location).or_default().push(u.id); }
        }
        let mut destroyed: Vec<u64> = Vec::new();
        let mut fleet_pids: Vec<Pid> = by_pid.keys().copied().collect();
        fleet_pids.sort_unstable();
        for pid in fleet_pids {
            let mut fleet = by_pid.remove(&pid).unwrap_or_default();
            fleet.sort_unstable();
            if fleet.len() < 2 { continue; }
            let owners: Vec<Cid> = fleet.iter().filter_map(|id| self.units.get(id).map(|u| u.owner)).collect();
            let hostile = owners.iter().enumerate().any(|(i, a)| owners.iter().skip(i + 1).any(|b| a != b && self.at_war(*a, *b)));
            if !hostile { continue; }
            let mut power_by_cid: HashMap<Cid, f32> = HashMap::new();
            for id in &fleet {
                if let Some(u) = self.units.get(id) {
                    let p = (u.strength / 100.0).max(0.05) * (u.morale / 100.0).max(0.15) * u.kind.power()
                        * (0.5 + 0.5 * (u.supply / 100.0).clamp(0.2, 1.0));
                    *power_by_cid.entry(u.owner).or_insert(0.0) += p;
                }
            }
            let total: f32 = power_by_cid.values().sum();
            if total <= 0.001 { continue; }
            let mut dmg_any = 0.0f32;
            for id in &fleet {
                if let Some(u) = self.units.get(id) {
                    if !owners.iter().any(|o| *o != u.owner && self.at_war(u.owner, *o)) { continue; }
                    let mut keys: Vec<Cid> = power_by_cid.keys().copied().collect();
                    keys.sort_unstable();
                    let enemy_power = keys.iter().filter(|c| **c != u.owner && self.at_war(u.owner, **c)).map(|c| power_by_cid[c]).sum::<f32>();
                    let frac = (0.03 + 0.10 * (enemy_power / total)).min(0.30);
                    let before = u.strength;
                    if let Some(um) = self.units.get_mut(id) {
                        um.strength = (um.strength * (1.0 - frac)).max(0.0);
                        um.morale = (um.morale - 2.5).max(5.0);
                        um.supply = (um.supply - 2.0).max(5.0);
                    }
                    dmg_any += before - self.units[id].strength;
                    if self.units[id].strength <= 5.0 { destroyed.push(*id); }
                }
            }
            if dmg_any > 0.0 && self.tick % 2 == 0 {
                let owner = owners[0];
                self.add_strike(pid, owner, "naval", dmg_any, false);
                let pname = world.meta.provinces[pid as usize].name.clone();
                let pfa = world.meta.provinces[pid as usize].fa.clone();
                self.push_event("naval_battle",
                    &format!("نبرد دریایی در {pfa}."),
                    &format!("Naval battle at {pname}."),
                    Some(pid), Some(owner), 2);
            }
        }
        for id in destroyed {
            self.units.remove(&id);
        }
    }

}
