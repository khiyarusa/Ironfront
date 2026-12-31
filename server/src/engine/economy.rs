use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub(crate) fn global_backlash(&mut self, actor: Cid) {
        let others: Vec<(Cid, usize)> = self.countries.iter().enumerate()
            .filter(|(i, c)| c.alive && *i != actor as usize).map(|(i, c)| (c.cid, i)).collect();
        for (cid, idx) in others {
            self.sanctions.insert(pair(cid, actor));
            if !self.countries[idx].sanctioned_by.contains(&actor) { self.countries[idx].sanctioned_by.push(actor); }
            if !self.countries[actor as usize].sanctioned_by.contains(&cid) { self.countries[actor as usize].sanctioned_by.push(cid); }
        }
        self.update_trade_routes();
    }

    pub(crate) fn tick_coalition(&mut self, world: &World) {
        if self.tick % 8 != 0 || self.tick == 0 { return; }
        let total_provs = self.provinces.len().max(1) as f64;
        let total_score: f64 = self.countries.iter().filter(|c| c.alive).map(|c| c.score).sum::<f64>().max(1.0);
        let mut controlled = vec![0u32; self.countries.len()];
        for p in &self.provinces {
            if (p.controller as usize) < controlled.len() { controlled[p.controller as usize] += 1; }
        }
        let hegemon = (0..self.countries.len())
            .filter(|&c| self.countries[c].alive && controlled[c] as f64 > total_provs * 0.12 || (self.countries[c].alive && self.countries[c].score > total_score * 0.35))
            .max_by(|&a, &b| controlled[a].cmp(&controlled[b]).then(self.countries[a].score.partial_cmp(&self.countries[b].score).unwrap_or(std::cmp::Ordering::Equal)))
            .map(|c| c as Cid);
        for c in &mut self.coalitions {
            if !c.active { continue; }
            if Some(c.hegemon) != hegemon { c.active = false; }
        }
        let Some(h) = hegemon else { return; };
        if self.coalitions.iter().any(|c| c.active && c.hegemon == h) { return; }
        let h_team = self.team(h);
        let mut cands: Vec<(f64, Cid)> = (0..self.countries.len())
            .filter(|&c| self.countries[c].alive && !h_team.contains(&(c as Cid)) && c as Cid != h)
            .map(|c| (self.countries[c].score + controlled[c] as f64 * 5.0, c as Cid))
            .collect();
        cands.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
        let members: Vec<Cid> = cands.into_iter().take(8).map(|(_, c)| c).collect();
        if members.is_empty() { return; }
        // Coalition members coordinate: mutual alliances + war on the hegemon.
        for i in 0..members.len() {
            for j in (i + 1)..members.len() {
                self.alliances.insert(pair(members[i], members[j]));
            }
            self.wars.insert(pair(members[i], h));
        }
        let id = (self.tick << 16) ^ (h as u64);
        self.coalitions.push(Coalition { id, hegemon: h, members: members.clone(), formed_tick: self.tick, active: true });
        let hfa = world.meta.countries[h as usize].fa.clone();
        let hen = world.meta.countries[h as usize].name.clone();
        self.push_event("coalition_formed",
            &format!("ائتلاف علیه {hfa} ساخته شد."),
            &format!("Coalition formed against {hen}."),
            None, Some(h), 3);
    }

    /// War weariness, refugees from occupied provinces, population/manpower pressure.
    pub(crate) fn tick_weariness(&mut self, world: &World) {
        let n = self.countries.len();
        let mut at_war = vec![false; n];
        for &(a, b) in &self.wars {
            if (a as usize) < n { at_war[a as usize] = true; }
            if (b as usize) < n { at_war[b as usize] = true; }
        }
        let mut occupied_pops = vec![0.0f64; n];
        for (pid, p) in self.provinces.iter().enumerate() {
            if p.owner != p.controller && (p.owner as usize) < n {
                occupied_pops[p.owner as usize] += world.meta.provinces[pid].pop;
            }
        }
        let mut high_weary_owners: Vec<Cid> = Vec::new();
        for cid in 0..n {
            if !self.countries[cid].alive { continue; }
            let c = &mut self.countries[cid];
            if at_war[cid] {
                c.war_weariness = (c.war_weariness + 0.09 + ((occupied_pops[cid] / 1_000_000.0).min(2.0) * 0.02) as f32).min(100.0);
            } else {
                c.war_weariness = (c.war_weariness - 0.14).max(0.0);
            }
            if occupied_pops[cid] > 0.0 {
                c.refugees += (occupied_pops[cid] / 1_000_000.0) * 0.04;
            }
            if c.war_weariness > 70.0 { high_weary_owners.push(cid as Cid); }
        }
        for u in self.units.values_mut() {
            if high_weary_owners.contains(&u.owner) {
                u.morale = (u.morale - 0.15).max(5.0);
            }
        }
    }

    pub(crate) fn settle_economy(&mut self, world: &World) {
        let ncountry = self.countries.len();
        let mut pop = vec![0.0f64; ncountry];
        let mut industry = vec![0.0f64; ncountry];
        let mut res_oil = vec![0.0f64; ncountry];
        let mut res_food = vec![0.0f64; ncountry];
        let mut occupied = vec![0u32; ncountry];
        let mut refineries = vec![0u32; ncountry];
        let mut farms = vec![0u32; ncountry];
        let mut recruiting = vec![0u32; ncountry];
        let mut airbases = vec![0u32; ncountry];
        for (pid, p) in self.provinces.iter().enumerate() {
            let c = p.controller as usize;
            if c >= ncountry { continue; }
            let m = &world.meta.provinces[pid];
            pop[c] += m.pop;
            industry[c] += p.industry as f64 + p.factory as f64 * 6.0;
            res_oil[c] += m.res.oil;
            res_food[c] += m.res.food;
            refineries[c] += p.refinery as u32;
            farms[c] += p.farm as u32;
            recruiting[c] += p.recruitment as u32;
            airbases[c] += p.airbase as u32;
            if p.owner != p.controller { occupied[c] += 1; }
        }
        let mut unit_counts = vec![0u32; ncountry];
        let mut fuel_units = vec![0u32; ncountry];
        for u in self.units.values() {
            let c = u.owner as usize;
            if c < ncountry {
                unit_counts[c] += 1;
                if matches!(u.kind, UnitKind::Armor | UnitKind::Artillery | UnitKind::Air) { fuel_units[c] += 1; }
            }
        }
        for cid in 0..ncountry {
            if !self.countries[cid].alive { continue; }
            let sanctions = self.countries[cid].sanctioned_by.len() as f64;
            let trade_factor = (1.0 - 0.16 * sanctions).max(0.25);
            let at_war = self.wars.iter().any(|&(a, b)| a as usize == cid || b as usize == cid);
            let weariness = self.countries[cid].war_weariness as f64;
            let tech_ind = 1.0 + self.countries[cid].tech_industry as f64 * 0.06;
            let war_eco = self.countries[cid].war_economy;
            let oil_rev = res_oil[cid] * 0.02 * (self.oil_price / 60.0) * trade_factor;
            let goods_mult = (self.goods_price / 30.0).clamp(0.5, 4.0) * if war_eco { 1.2 } else { 1.0 };
            let tax = (pop[cid] / 1_000_000.0) * 0.42 * trade_factor
                + industry[cid] * 0.11 * trade_factor * tech_ind * goods_mult
                + oil_rev
                + if at_war { 0.0 } else { 2.5 };
            let upkeep = unit_counts[cid] as f64 * 0.65 + occupied[cid] as f64 * 0.8
                + fuel_units[cid] as f64 * 0.05 * (self.oil_price / 60.0);
            let oil_gain = res_oil[cid] * 0.045 + 0.4 + refineries[cid] as f64 * 0.55 - fuel_units[cid] as f64 * 0.28;
            let food_gain = (res_food[cid] * 0.05 + 0.5 + farms[cid] as f64 * 0.42 - (unit_counts[cid] as f64 * 0.05))
                * (self.food_price / 20.0).clamp(0.5, 3.0) * if war_eco { 0.8 } else { 1.0 };
            let mp_gain = (pop[cid] / 1_000_000.0) * if at_war { 0.22 } else { 0.34 }
                * (1.0 - self.countries[cid].sanctioned_by.len() as f64 * 0.05).max(0.5)
                * (1.0 - weariness / 220.0).max(0.35)
                * (1.0 + recruiting[cid] as f64 * 0.035 + airbases[cid] as f64 * 0.01)
                * if war_eco { 1.2 } else { 1.0 };
            let c = &mut self.countries[cid];
            c.money = (c.money + tax - upkeep).max(0.0);
            c.oil = (c.oil + oil_gain).max(0.0);
            c.food = (c.food + food_gain).max(0.0);
            c.manpower = (c.manpower + mp_gain).max(0.0);
            if war_eco { c.war_weariness = (c.war_weariness + 0.05).min(100.0); }
        }
    }

    pub(crate) fn tick_queues(&mut self, world: &World) {
        let ncountry = self.countries.len();
        for cid in 0..ncountry {
            if !self.countries[cid].alive { continue; }
            let mut completed: Vec<QueueItem> = Vec::new();
            {
                let q = &mut self.countries[cid].queues;
                let mut i = 0;
                while i < q.len() {
                    if q[i].ticks_left > 0 { q[i].ticks_left -= 1; }
                    if q[i].ticks_left == 0 {
                        completed.push(q.remove(i));
                    } else { i += 1; }
                }
            }
            for item in completed {
                if let Some(branch) = item.kind.strip_prefix("research_") {
                    let c = &mut self.countries[cid];
                    match branch {
                        "industry" => c.tech_industry = c.tech_industry.saturating_add(1).min(8),
                        "arms" => c.tech_arms = c.tech_arms.saturating_add(1).min(8),
                        "logistics" => c.tech_logistics = c.tech_logistics.saturating_add(1).min(8),
                        _ => {}
                    }
                    self.push_event("tech_done",
                        &format!("فناوری {branch} تمام شد."),
                        &format!("{branch} tech done."),
                        None, Some(cid as Cid), 1);
                    continue;
                }
                if let Some(kind) = kind_from_queue(&item.kind) {
                    let pidx = item.province as usize;
                    if pidx < self.provinces.len() && self.team(cid as Cid).contains(&self.provinces[pidx].controller) {
                        self.spawn_unit(cid as Cid, kind, item.province, 88.0);
                        let pfa = world.meta.provinces[pidx].fa.clone();
                        let pen = world.meta.provinces[pidx].name.clone();
                        self.push_event("unit_recruited",
                            &format!("نیروی جدید در {pfa} آماده شد."),
                            &format!("New unit ready in {pen}."),
                            Some(item.province), Some(cid as Cid), 1);
                    } else {
                        self.push_event("queue_cancelled",
                            "صف ساخت لغو شد؛ استان از دست رفت.",
                            "Build cancelled; province lost.",
                            Some(item.province), Some(cid as Cid), 2);
                    }
                } else if let Some(_) = building_spec(&item.kind) {
                    let pidx = item.province as usize;
                    if pidx < self.provinces.len() && self.provinces[pidx].controller == cid as Cid {
                        let p = &mut self.provinces[pidx];
                        p.control = p.control.min(100.0);
                        match item.kind.as_str() {
                            "factory" => { p.factory = p.factory.saturating_add(1); p.industry += 6.0; }
                            "infrastructure" => { p.infra = (p.infra + 1.0).min(20.0); }
                            "fortification" => { p.fort = p.fort.saturating_add(1); p.defense += 1.5; }
                            "port" => { p.port = p.port.saturating_add(1).min(10); }
                            "airbase" => { p.airbase = p.airbase.saturating_add(1).min(10); }
                            "airdefense" => { p.airdefense = p.airdefense.saturating_add(1); }
                            "refinery" => { p.refinery = p.refinery.saturating_add(1); }
                            "farm" => { p.farm = p.farm.saturating_add(1); }
                            "recruitment" => { p.recruitment = p.recruitment.saturating_add(1); }
                            "highway" => { p.highway = p.highway.saturating_add(1); p.infra = (p.infra + 1.5).min(20.0); }
                            "railway" => { p.railway = p.railway.saturating_add(1); p.infra = (p.infra + 1.0).min(20.0); }
                            "bridge" => { p.bridge = p.bridge.saturating_add(1); p.defense += 1.0; }
                            "canal" => { p.canal = p.canal.saturating_add(1); p.supply = (p.supply + 5.0).min(100.0); }
                            "shipyard" => { p.shipyard = p.shipyard.saturating_add(1); }
                            _ => {}
                        }
                        let pfa = world.meta.provinces[pidx].fa.clone();
                        let pen = world.meta.provinces[pidx].name.clone();
                        self.push_event("building_completed",
                            &format!("ساخت در {pfa} تمام شد."),
                            &format!("Build done in {pen}."),
                            Some(item.province), Some(cid as Cid), 1);
                    }
                }
            }
        }
    }

    pub(crate) fn tick_ai_diplomacy(&mut self, world: &World) {
        let tick = self.tick;
        let decisions: Vec<PeaceOffer> = self.peace_offers.iter()
            .filter(|o| self.countries.get(o.to as usize).map(|c| c.is_ai).unwrap_or(false)
                && o.ai_decide_tick.map(|d| d <= tick).unwrap_or(false))
            .cloned().collect();
        for offer in decisions {
            self.peace_offers.retain(|o| o.id != offer.id);
            let ai_cid = offer.to;
            let ai_provs = world.country_provinces(ai_cid as usize).len().max(1);
            let ai_controlled = self.provinces.iter().filter(|p| p.owner == ai_cid && p.controller == ai_cid).count();
            let cap = world.meta.countries[ai_cid as usize].capital;
            let cap_lost = cap.map(|c| self.provinces[c].controller != ai_cid).unwrap_or(false);
            let has_units = self.units.values().any(|u| u.owner == ai_cid);
            let losing = cap_lost || ai_controlled * 4 <= ai_provs * 3 || !has_units;
            if losing || offer.take.is_empty() {
                self.apply_peace_full(world, offer.from, offer.to, &offer.take, offer.reparations, &offer.demilitarized, &offer.guarantees);
            } else {
                let to_fa = world.meta.countries[offer.to as usize].fa.clone();
                let to_en = world.meta.countries[offer.to as usize].name.clone();
                self.push_event("peace_rejected",
                    &format!("{to_fa} صلح را رد کرد."),
                    &format!("{to_en} rejected peace."),
                    None, Some(offer.to), 2);
            }
        }
        let alliance_decisions: Vec<AllianceOffer> = self.alliance_offers.iter()
            .filter(|o| self.countries.get(o.to as usize).map(|c| c.is_ai).unwrap_or(false)
                && o.ai_decide_tick.map(|d| d <= tick).unwrap_or(false))
            .cloned().collect();
        for offer in alliance_decisions {
            self.alliance_offers.retain(|o| o.id != offer.id);
            let ai = &self.countries[offer.to as usize];
            let grudge = ai.grudges.contains(&offer.from);
            let common_enemy = self.wars.iter().any(|&(a, b)| (a == offer.from || b == offer.from) && (a == offer.to || b == offer.to));
            let ai_provs = self.provinces.iter().filter(|p| p.controller == offer.to).count() as u32;
            let from_provs = self.provinces.iter().filter(|p| p.controller == offer.from).count() as u32;
            let personality_ok = match ai.ai_personality.as_str() {
                "defensive" => true,
                "trader" => true,
                "expansionist" => common_enemy || from_provs >= ai_provs,
                "opportunist" => common_enemy || from_provs > ai_provs,
                _ => true,
            };
            let accepts = !self.at_war(offer.from, offer.to)
                && !self.sanctions.contains(&pair(offer.from, offer.to))
                && !grudge && personality_ok;
            if accepts {
                self.alliances.insert(pair(offer.from, offer.to));
                let a_fa = world.meta.countries[offer.from as usize].fa.clone();
                let b_fa = world.meta.countries[offer.to as usize].fa.clone();
                let a_en = world.meta.countries[offer.from as usize].name.clone();
                let b_en = world.meta.countries[offer.to as usize].name.clone();
                self.push_event("alliance_formed",
                    &format!("{a_fa} و {b_fa} متحد شدند."),
                    &format!("{a_en} and {b_en} allied."),
                    None, Some(offer.from), 2);
            } else {
                let to_fa = world.meta.countries[offer.to as usize].fa.clone();
                let to_en = world.meta.countries[offer.to as usize].name.clone();
                self.push_event("alliance_rejected",
                    &format!("{to_fa} اتحاد را نپذیرفت."),
                    &format!("{to_en} declined alliance."),
                    None, Some(offer.to), 1);
            }
        }
        // AI personalities proactively seek allies (defensive/trader/opportunist), avoiding grudges.
        if self.tick > 0 && self.tick % 16 == 0 && self.alliance_offers.len() < 12 {
            let actors: Vec<Cid> = (0..self.countries.len())
                .filter(|&i| self.countries[i].alive && self.countries[i].is_ai
                    && matches!(self.countries[i].ai_personality.as_str(), "defensive" | "trader" | "opportunist"))
                .map(|i| i as Cid).collect();
            for cid in actors {
                let h = stable_hash(self.seed ^ 0xA11, cid as u64, self.tick);
                if h % 3 != 0 { continue; }
                let mut cands: Vec<Cid> = world.country_adj.get(cid as usize).into_iter().flatten().copied()
                    .filter(|&t| t != cid as usize && t < self.countries.len() && self.countries[t].alive
                        && !self.are_allied(cid, t as Cid) && !self.at_war(cid, t as Cid)
                        && !self.countries[t].grudges.contains(&cid) && !self.countries[cid as usize].grudges.contains(&(t as Cid)))
                    .map(|t| t as Cid).collect();
                cands.sort_unstable(); cands.dedup();
                if cands.is_empty() { continue; }
                if self.alliance_offers.iter().any(|o| o.from == cid) { continue; }
                let to = cands[(h as usize) % cands.len()];
                let id = self.next_offer_id; self.next_offer_id += 1;
                let ai_target = self.countries[to as usize].is_ai;
                self.alliance_offers.push(AllianceOffer { id, from: cid, to, created_tick: self.tick, ai_decide_tick: if ai_target { Some(self.tick + 3) } else { None } });
            }
        }
    }

}
