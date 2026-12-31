use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub(crate) fn ai_enqueue(&mut self, cid: Cid, province: Pid, kind: &str, ticks: u32, money_cost: f64, mp_cost: f64) -> bool {
        let idx = cid as usize;
        if idx >= self.countries.len() { return false; }
        if self.countries[idx].queues.len() >= 6 { return false; }
        if self.countries[idx].money < money_cost || self.countries[idx].manpower < mp_cost { return false; }
        let id = self.next_queue_id;
        self.next_queue_id += 1;
        let c = &mut self.countries[idx];
        c.money = (c.money - money_cost).max(0.0);
        c.manpower = (c.manpower - mp_cost).max(0.0);
        c.queues.push(QueueItem { id, kind: kind.to_string(), province, ticks_left: ticks, total_ticks: ticks });
        true
    }

    pub(crate) fn tick_ai(&mut self, world: &World) {
        let n = self.countries.len();
        let mut actors: Vec<Cid> = Vec::new();
        for cid in 0..n {
            if !self.countries[cid].alive || !self.countries[cid].is_ai { continue; }
            if ((self.tick + cid as u64) % 6) != 0 { continue; }
            actors.push(cid as Cid);
        }
        for cid in actors {
            self.ai_country_act(world, cid);
        }
    }

    pub(crate) fn ai_country_act(&mut self, world: &World, cid: Cid) {
        let cidx = cid as usize;
        if cidx >= self.countries.len() || !self.countries[cidx].alive { return; }
        let personality = self.countries[cidx].ai_personality.clone();
        let owned: Vec<usize> = world.country_provinces(cidx).iter().copied()
            .filter(|&p| self.provinces[p].controller == cid).collect();
        if owned.is_empty() { return; }
        let capital = world.meta.countries[cidx].capital
            .filter(|&p| p < self.provinces.len() && self.provinces[p].controller == cid)
            .unwrap_or(owned[0]);
        let at_war = self.wars.iter().any(|&(a, b)| a == cid || b == cid);
        let money = self.countries[cidx].money;
        let manpower = self.countries[cidx].manpower;
        let qlen = self.countries[cidx].queues.len();
        if qlen < 2 {
            if (at_war || personality == "expansionist") && money >= 220.0 && manpower >= 900.0 {
                self.ai_enqueue(cid, capital as Pid, "recruit_infantry", 5, 220.0, 900.0);
            } else if money >= 520.0 && self.tick > 8 {
                let pick = owned[(stable_hash(self.seed, cid as u64, self.tick) as usize) % owned.len()];
                let building = match personality.as_str() {
                    "defensive" => if self.provinces[pick].fort < 4 { "fortification" } else { "factory" },
                    "trader" => if self.provinces[pick].factory < 4 { "factory" } else { "farm" },
                    "expansionist" => if self.provinces[pick].factory < 5 { "factory" } else { "recruitment" },
                    _ => if self.provinces[pick].farm < 4 { "farm" } else { "infrastructure" },
                };
                if let Some((cost, ticks)) = building_spec(building) {
                    if money >= cost {
                        self.ai_enqueue(cid, pick as Pid, building, ticks, cost, 0.0);
                    }
                }
            } else if money >= 650.0 && manpower >= 1400.0 && (at_war || personality == "expansionist") {
                self.ai_enqueue(cid, capital as Pid, "recruit_armor", 8, 620.0, 1400.0);
            }
        }
        // Defend / push adjacent enemy provinces while at war.
        if at_war {
            let mut unit_ids: Vec<u64> = self.units.values()
                .filter(|u| u.owner == cid && matches!(u.state, UnitState::Idle | UnitState::Defending))
                .map(|u| u.id).collect();
            unit_ids.sort_unstable();
            unit_ids.truncate(2);
            for uid in unit_ids {
                let Some(u) = self.units.get(&uid) else { continue };
                let from = u.location as usize;
                if from >= self.provinces.len() { continue; }
                let team = self.team(cid);
                let mut targets: Vec<usize> = Vec::new();
                for &(nb, _) in world.road_adj[from].iter().chain(world.land_adj[from].iter()) {
                    if nb >= self.provinces.len() { continue; }
                    let ctrl = self.provinces[nb].controller;
                    if team.contains(&ctrl) { continue; }
                    if self.at_war(cid, ctrl) { targets.push(nb); }
                }
                targets.sort_unstable();
                if let Some(&target) = targets.first() {
                    let _ = self.apply_order_inner(world, cid, Order::Attack { unit_id: uid, target: target as Pid });
                }
            }
        }
        // Expansion: occasionally declare war on a weaker neighbour (deterministic, throttled).
        let can_expand = match personality.as_str() {
            "expansionist" => true,
            "opportunist" => !self.wars.is_empty(),
            _ => false,
        };
        let expand_mod = if personality == "expansionist" { 61 } else { 113 };
        if !at_war && can_expand
            && self.tick >= 16 && money >= 140.0 && self.wars.len() < 60
            && stable_hash(self.seed ^ 0xA11CE, cid as u64, self.tick) % expand_mod == 0
        {
            let own_count = owned.len();
            let mut cands: Vec<usize> = world.country_adj.get(cidx).into_iter().flatten().copied()
                .filter(|&t| t != cidx && t < self.countries.len() && self.countries[t].alive
                    && !self.are_allied(cid, t as Cid) && !self.at_war(cid, t as Cid)
                    && !self.nuke_deterrence(cid, t as Cid)
                    && world.country_provinces(t).len() <= own_count.max(2))
                .collect();
            cands.sort_unstable();
            cands.dedup();
            if !cands.is_empty() {
                let pick = cands[(stable_hash(self.seed, cid as u64, self.tick ^ 77) as usize) % cands.len()];
                let _ = self.apply_order_inner(world, cid, Order::DeclareWar { target_country: pick as Cid });
            }
        }
    }

    pub fn nuke_deterrence(&self, challenger: Cid, target: Cid) -> bool {
        self.countries.get(target as usize).map(|c| c.nukes > 0).unwrap_or(false)
            && self.countries.get(challenger as usize).map(|c| c.nukes == 0).unwrap_or(false)
    }

    pub fn country_combat_factor(&self, cid: Cid) -> f32 {
        let c = &self.countries[cid as usize];
        let tech = 1.0 + c.tech_arms as f32 * 0.05;
        let weary = (1.0 - c.war_weariness / 300.0).clamp(0.60, 1.0);
        tech * weary
    }

    pub(crate) fn terrain_defense(world: &World, pid: usize) -> f32 {
        match world.meta.provinces[pid].terrain.as_str() {
            "mountain" => 1.45, "plateau" => 1.25, "jungle" => 1.30, "marsh" => 1.15,
            "tundra" => 1.15, "desert" => 1.08, "basin" => 1.05, _ => 1.0,
        }
    }

    pub(crate) fn deterministic_jitter(&self, pid: Pid) -> f32 {
        let mut x = self.seed ^ (self.tick.wrapping_mul(0x9E3779B97F4A7C15)) ^ ((pid as u64) << 17);
        x ^= x >> 33; x = x.wrapping_mul(0xff51afd7ed558ccd); x ^= x >> 33;
        let unit = (x & 0xFFFF) as f32 / 65535.0;
        0.92 + unit * 0.16
    }

}
