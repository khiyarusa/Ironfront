use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub fn apply_peace(&mut self, world: &World, proposer: Cid, target: Cid, take: &[Pid]) {
        self.apply_peace_full(world, proposer, target, take, 0.0, &[], &[]);
    }

    pub fn apply_peace_full(&mut self, world: &World, proposer: Cid, target: Cid, take: &[Pid], reparations: f64, demilitarized: &[Pid], guarantees: &[Cid]) {
        self.wars.remove(&pair(proposer, target));
        if let Some(c) = self.countries.get_mut(proposer as usize) {
            if !c.medals.iter().any(|m| m == "peacemaker") { c.medals.push("peacemaker".into()); }
        }
        let prop_team = self.team(proposer);
        let target_team = self.team(target);
        for &pid in take {
            let pidx = pid as usize;
            if pidx >= self.provinces.len() { continue; }
            if self.provinces[pidx].owner == target && prop_team.contains(&self.provinces[pidx].controller) {
                let new_owner = self.provinces[pidx].controller;
                let p = &mut self.provinces[pidx];
                p.owner = new_owner;
                p.controller = new_owner;
                p.control = (p.control.max(60.0)).min(100.0);
                p.resistance = (p.resistance * 0.4).max(5.0);
                let pfa = world.meta.provinces[pidx].fa.clone();
                let pen = world.meta.provinces[pidx].name.clone();
                self.push_event("province_ceded",
                    &format!("{pfa} در صلح واگذار شد."),
                    &format!("{pen} ceded in peace."),
                    Some(pid), Some(new_owner), 2);
            }
        }
        // Deep treaty effects: reparations, demilitarized zones, guarantees.
        if reparations > 0.0 {
            let pay = reparations.min(self.countries[target as usize].money.max(0.0));
            self.countries[target as usize].money = (self.countries[target as usize].money - pay).max(0.0);
            self.countries[proposer as usize].money = (self.countries[proposer as usize].money + pay).max(0.0);
        }
        for &pid in demilitarized {
            if (pid as usize) < self.provinces.len() {
                let p = &mut self.provinces[pid as usize];
                p.demilitarized = true;
                p.fort = 0;
                p.defense = p.defense.min(1.0);
            }
        }
        for &g in guarantees {
            let gidx = g as usize;
            if gidx < self.countries.len() && self.countries[gidx].alive && g != target && g != proposer {
                if !self.guarantees.iter().any(|x| x.guarantor == g && x.protected == target) {
                    self.guarantees.push(Guarantee { guarantor: g, protected: target, since_tick: self.tick });
                }
            }
        }
        // Restore other occupied provinces between the two sides to their owners.
        for p in &mut self.provinces {
            if p.owner == proposer && target_team.contains(&p.controller) {
                p.controller = p.owner; p.control = (p.control.max(70.0)).min(100.0); p.resistance = 0.0;
            } else if p.owner == target && prop_team.contains(&p.controller) {
                p.controller = p.owner; p.control = (p.control.max(70.0)).min(100.0); p.resistance = 0.0;
            }
        }
        self.peace_offers.retain(|o| !((o.from == proposer && o.to == target) || (o.from == target && o.to == proposer)));
        // Units that were attacking the other side stop.
        for u in self.units.values_mut() {
            if (u.owner == proposer || u.owner == target) && u.state == UnitState::Attacking {
                let target_ctrl = u.target.and_then(|t| self.provinces.get(t as usize)).map(|p| p.controller);
                if let Some(tc) = target_ctrl {
                    if self.alliances.contains(&pair(u.owner, tc)) || u.owner == tc {
                        u.state = UnitState::Defending; u.target = None; u.route.clear(); u.route_idx = 0; u.progress = 0.0;
                    }
                }
            }
        }
        let p_fa = world.meta.countries[proposer as usize].fa.clone();
        let t_fa = world.meta.countries[target as usize].fa.clone();
        let p_en = world.meta.countries[proposer as usize].name.clone();
        let t_en = world.meta.countries[target as usize].name.clone();
        self.push_event("peace_signed",
            &format!("{p_fa} و {t_fa} صلح کردند."),
            &format!("{p_en} and {t_en} made peace."),
            None, Some(proposer), 3);
        self.recompute_scores(world);
    }

}
