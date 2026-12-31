use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub(crate) fn tick_battles(&mut self, world: &World) {
        // Group attacking units by target province.
        let mut attack_groups: HashMap<Pid, Vec<u64>> = HashMap::new();
        for u in self.units.values() {
            if u.state == UnitState::Attacking && matches!(u.kind, UnitKind::Infantry | UnitKind::Armor | UnitKind::Artillery | UnitKind::Special) {
                if let Some(t) = u.target {
                    if u.location == t && u.route_idx + 1 >= u.route.len() {
                        attack_groups.entry(t).or_default().push(u.id);
                    }
                }
            }
        }
        // Also detect defenders present in any province with attackers.
        let mut pids: Vec<Pid> = attack_groups.keys().copied().collect();
        pids.sort_unstable();
        let mut destroy_units: Vec<u64> = Vec::new();
        let mut battle_updates: Vec<(Pid, Option<Battle>)> = Vec::new();
        for pid in pids {
            let pidx = pid as usize;
            if pidx >= self.provinces.len() { continue; }
            let mut attacker_ids = attack_groups.remove(&pid).unwrap_or_default();
            attacker_ids.sort_unstable();
            if attacker_ids.is_empty() { continue; }
            let primary = self.units.get(&attacker_ids[0]).map(|u| u.owner).unwrap_or(0);
            let controller = self.provinces[pidx].controller;
            let attack_team = self.team(primary);
            if attack_team.contains(&controller) {
                for id in &attacker_ids {
                    if let Some(u) = self.units.get_mut(id) {
                        if u.state == UnitState::Attacking {
                            u.state = UnitState::Defending; u.target = None;
                            u.route.clear(); u.route_idx = 0; u.progress = 0.0;
                        }
                    }
                }
                battle_updates.push((pid, None));
                continue;
            }
            // Defenders = units in province belonging to controller's team that are not attacking.
            let defender_team = self.team(controller);
            let mut defender_ids: Vec<u64> = self.units.values()
                .filter(|u| u.location == pid && defender_team.contains(&u.owner) && u.state != UnitState::Attacking
                    && matches!(u.kind, UnitKind::Infantry | UnitKind::Armor | UnitKind::Artillery | UnitKind::Special))
                .map(|u| u.id).collect();
            defender_ids.sort_unstable();
            let attacker_power: f32 = attacker_ids.iter().filter_map(|id| self.units.get(id)).map(|u| {
                let stance_mult = match u.stance.as_str() { "push" => 1.25, "advance" => 1.10, "hold" => 0.92, _ => 1.0 };
                let xp_mult = 1.0 + (u.xp.min(100.0) / 100.0) * 0.25;
                let gen_mult = if u.general.is_empty() { 1.0 } else { 1.08 };
                (u.strength / 100.0).max(0.05) * (u.morale / 100.0).max(0.15) * u.kind.power()
                    * (0.5 + 0.5 * (u.supply / 100.0).clamp(0.2, 1.0)) * stance_mult * self.plan_bonus_for(u.owner, pid)
                    * self.country_combat_factor(u.owner) * xp_mult * gen_mult
                    * weather_attack_mult(&self.provinces[pidx].weather)
            }).sum();
            let jitter = self.deterministic_jitter(pid);
            if defender_ids.is_empty() {
                // Occupation progress toward capture (gradual).
                let mut b = self.battles.get(&pid).cloned().unwrap_or(Battle {
                    pid, attacker: primary, defender: controller, control: 0.0,
                    attacker_casualties: 0.0, defender_casualties: 0.0,
                    started_tick: self.tick, attackers: attacker_ids.len() as u32, defenders: 0,
                });
                if b.attacker != primary && b.defenders == 0 && b.control < 1.0 { b.attacker = primary; }
                if b.defender != controller { b.defender = controller; b.control = 0.0; }
                b.attackers = attacker_ids.len() as u32;
                b.defenders = 0;
                let rate = (10.0 + attacker_power * 0.9).min(35.0);
                b.control = (b.control + rate).min(100.0);
                if b.control >= 100.0 {
                    let prov = &mut self.provinces[pidx];
                    prov.controller = b.attacker;
                    prov.control = 35.0;
                    prov.resistance = 20.0;
                    let cap = world.meta.provinces[pidx].cap;
                    let cname_fa = world.meta.countries[b.attacker as usize].fa.clone();
                    let cname_en = world.meta.countries[b.attacker as usize].name.clone();
                    let pname_fa = world.meta.provinces[pidx].fa.clone();
                    let pname_en = world.meta.provinces[pidx].name.clone();
                    self.push_event("province_captured",
                        &format!("{cname_fa} {pname_fa} را گرفت."),
                        &format!("{cname_en} took {pname_en}."),
                        Some(pid), Some(b.attacker), if cap { 3 } else { 2 });
                    if cap {
                        if let Some(ac) = self.countries.get_mut(b.attacker as usize) {
                            ac.capitals_taken = ac.capitals_taken.saturating_add(1);
                            if !ac.medals.iter().any(|m| m == "capital_taker") { ac.medals.push("capital_taker".into()); }
                        }
                        self.push_event("capital_occupied",
                            &format!("پایتخت {pname_fa} اشغال شد."),
                            &format!("{pname_en} capital occupied."),
                            Some(pid), Some(b.attacker), 3);
                    }
                    battle_updates.push((pid, None));
                    let att_team_capture = self.team(b.attacker);
                    for id in &attacker_ids {
                        let is_team = self.units.get(id).map(|u| u.owner == b.attacker || att_team_capture.contains(&u.owner)).unwrap_or(false);
                        if is_team {
                            if let Some(u) = self.units.get_mut(id) {
                                u.state = UnitState::Defending; u.target = None;
                                u.route.clear(); u.route_idx = 0; u.progress = 0.0;
                                u.mission = None;
                                u.xp = (u.xp + 12.0).min(100.0);
                            }
                        }
                    }
                } else {
                    self.battles.insert(pid, b.clone());
                    battle_updates.push((pid, Some(b)));
                }
                continue;
            }
            // Active battle with defenders.
            let p = &self.provinces[pidx];
            let defense_mult = Self::terrain_defense(world, pidx)
                * (1.0 + p.defense / 28.0 + p.fort as f32 * 0.09 + p.airdefense as f32 * 0.07 + p.control / 260.0
                    + p.bridge as f32 * 0.035);
            let defender_power: f32 = defender_ids.iter().filter_map(|id| self.units.get(id)).map(|u| {
                let stance_mult = match u.stance.as_str() { "hold" => 1.20, "push" => 1.10, "fallback" => 0.9, "reserve" => 0.8, _ => 1.0 };
                let xp_mult = 1.0 + (u.xp.min(100.0) / 100.0) * 0.25;
                let gen_mult = if u.general.is_empty() { 1.0 } else { 1.08 };
                (u.strength / 100.0).max(0.05) * (u.morale / 100.0).max(0.15) * u.kind.power()
                    * (0.5 + 0.5 * (u.supply / 100.0).clamp(0.2, 1.0)) * stance_mult
                    * self.country_combat_factor(u.owner) * xp_mult * gen_mult
            }).sum::<f32>() * defense_mult * weather_defense_mult(&self.provinces[pidx].weather);
            let att_eff = attacker_power * jitter;
            let def_eff = defender_power / jitter.max(0.5);
            let total = (att_eff + def_eff).max(0.001);
            let mut b = self.battles.get(&pid).cloned().unwrap_or(Battle {
                pid, attacker: primary, defender: controller, control: 0.0,
                attacker_casualties: 0.0, defender_casualties: 0.0,
                started_tick: self.tick, attackers: attacker_ids.len() as u32, defenders: defender_ids.len() as u32,
            });
            if b.defender != controller { b.defender = controller; b.control = 0.0; }
            if b.defenders == 0 && b.control == 0.0 { b.attacker = primary; }
            let att_loss_frac = (0.035 + 0.13 * (def_eff / total)).min(0.35);
            let def_loss_frac = (0.035 + 0.13 * (att_eff / total)).min(0.35);
            let mut att_cas = 0.0f64;
            let mut def_cas = 0.0f64;
            for id in &attacker_ids {
                if let Some(u) = self.units.get_mut(id) {
                    let before = u.strength;
                    u.strength = (u.strength * (1.0 - att_loss_frac)).max(0.0);
                    u.morale = (u.morale - 4.0 - att_loss_frac * 28.0).max(5.0);
                    u.supply = (u.supply - 2.5).max(10.0);
                    att_cas += (before - u.strength) as f64 * 12.0;
                    if u.strength <= 5.0 { destroy_units.push(*id); }
                }
            }
            for id in &defender_ids {
                if let Some(u) = self.units.get_mut(id) {
                    let before = u.strength;
                    u.strength = (u.strength * (1.0 - def_loss_frac)).max(0.0);
                    u.morale = (u.morale - 4.0 - def_loss_frac * 28.0).max(5.0);
                    u.supply = (u.supply - 2.5).max(10.0);
                    def_cas += (before - u.strength) as f64 * 12.0;
                    if u.strength <= 5.0 { destroy_units.push(*id); }
                }
            }
            for id in &attacker_ids {
                if let Some(u) = self.units.get_mut(id) { u.xp = (u.xp + 0.5).min(100.0); }
            }
            for id in &defender_ids {
                if let Some(u) = self.units.get_mut(id) { u.xp = (u.xp + 0.5).min(100.0); }
            }
            b.attacker_casualties += att_cas;
            b.defender_casualties += def_cas;
            b.attackers = attacker_ids.len() as u32;
            b.defenders = defender_ids.len() as u32;
            let delta = ((att_eff - def_eff) / total) * 26.0;
            b.control = (b.control + delta).clamp(0.0, 100.0);
            let remaining_defenders: Vec<u64> = defender_ids.iter().copied().filter(|id| !destroy_units.contains(id)).collect();
            let remaining_attackers: Vec<u64> = attacker_ids.iter().copied().filter(|id| !destroy_units.contains(id)).collect();
            if remaining_defenders.is_empty() || b.control >= 100.0 {
                for id in &remaining_attackers {
                    if let Some(u) = self.units.get_mut(id) { u.xp = (u.xp + 15.0).min(100.0); }
                }
                // Defenders routed: retreat to an adjacent friendly province if possible, else destroyed.
                for id in remaining_defenders {
                    let dest = self.units.get(&id).and_then(|u| {
                        let cur = u.location as usize;
                        world.land_adj.get(cur).into_iter().flatten()
                            .chain(world.road_adj.get(cur).into_iter().flatten())
                            .map(|&(n, _)| n)
                            .find(|&n| defender_team.contains(&self.provinces[n].controller))
                    });
                    if let Some(dest) = dest {
                        if let Some(u) = self.units.get_mut(&id) {
                            u.location = dest as Pid;
                            u.state = UnitState::Idle;
                            u.route.clear(); u.route_idx = 0; u.progress = 0.0; u.target = None;
                            u.strength = (u.strength * 0.8).max(8.0);
                            u.morale = (u.morale * 0.75).max(10.0);
                        }
                    } else {
                        destroy_units.push(id);
                    }
                }
                // Occupation restarts at 0 for the attacker; battle bar reaches full then capture next ticks.
                b.control = 0.0;
                b.defenders = 0;
                let pname_fa = world.meta.provinces[pidx].fa.clone();
                let pname_en = world.meta.provinces[pidx].name.clone();
                if let Some(pc) = self.countries.get_mut(primary as usize) {
                    pc.battles_won = pc.battles_won.saturating_add(1);
                    if !pc.medals.iter().any(|m| m == "first_win") { pc.medals.push("first_win".into()); }
                }
                self.push_event("battle_won",
                    &format!("مدافعان {pname_fa} شکست خوردند."),
                    &format!("Defenders lost {pname_en}."),
                    Some(pid), Some(primary), 2);
                self.battles.insert(pid, b.clone());
                battle_updates.push((pid, Some(b)));
            } else if remaining_attackers.is_empty() {
                let pname_fa = world.meta.provinces[pidx].fa.clone();
                let pname_en = world.meta.provinces[pidx].name.clone();
                self.push_event("attack_repelled",
                    &format!("حمله به {pname_fa} دفع شد."),
                    &format!("Attack on {pname_en} failed."),
                    Some(pid), Some(controller), 2);
                self.battles.remove(&pid);
                battle_updates.push((pid, None));
            } else {
                self.battles.insert(pid, b.clone());
                battle_updates.push((pid, Some(b)));
            }
        }
        // Clean battles that no longer have attackers and are not occupation?
        for id in destroy_units {
            if self.units.remove(&id).is_some() {
                // Event is intentionally concise; battle casualties already recorded.
            }
        }
        for (pid, b) in battle_updates {
            match b {
                Some(b) => { self.battles.insert(pid, b); }
                None => { self.battles.remove(&pid); }
            }
        }
        // Contract (doc 05): no battle exists without hostile units physically in contact at that province.
        let mut valid_battles: HashSet<Pid> = HashSet::new();
        for (pid, b) in &self.battles {
            let attacker_team = self.team(b.attacker);
            let defender_team = self.team(b.defender);
            let attacker_present = self.units.values().any(|u| u.location == *pid && attacker_team.contains(&u.owner));
            let defender_present = if b.defenders > 0 {
                self.units.values().any(|u| u.location == *pid && defender_team.contains(&u.owner) && u.state != UnitState::Attacking)
            } else { true };
            if attacker_present && defender_present { valid_battles.insert(*pid); }
        }
        self.battles.retain(|pid, _| valid_battles.contains(pid));
    }

    #[allow(dead_code)]
    pub(crate) fn team_of(&self, viewer: Cid) -> HashSet<Cid> { self.team(viewer) }

    pub(crate) fn tick_control(&mut self) {
        for p in &mut self.provinces {
            if p.owner != p.controller {
                p.control = (p.control + 2.2).min(100.0);
                p.collaboration = (p.collaboration + 0.12).min(100.0);
                let resist_gain = (0.45 - p.collaboration * 0.012).max(-0.65);
                p.resistance = (p.resistance + resist_gain).clamp(0.0, 100.0);
            } else {
                p.control = (p.control + 1.0).min(100.0);
                p.collaboration = (p.collaboration - 0.35).max(0.0);
                p.resistance = (p.resistance - 0.8).max(0.0);
            }
        }
    }

}
