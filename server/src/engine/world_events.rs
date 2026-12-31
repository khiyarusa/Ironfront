use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub fn refresh_weather(&mut self, world: &World) {
        let seed = self.seed;
        let tick = self.tick;
        for (pid, p) in self.provinces.iter_mut().enumerate() {
            let terrain = world.meta.provinces[pid].terrain.as_str();
            p.weather = weather_for(seed, tick, pid, terrain);
        }
    }

    pub(crate) fn tick_world_events(&mut self, world: &World) {
        let tick = self.tick;
        self.world_events.retain(|e| e.until_tick > tick);
        self.closed_straits.retain(|c| c.until_tick > tick);
        let wars_n = self.wars.len() as f32;
        let blockades_n = self.units.values().filter(|u| u.kind.is_naval() && u.mission.as_deref() == Some("blockade")).count() as f32;
        self.world_tension = (10.0 + wars_n * 1.5 + blockades_n * 2.0 + self.world_events.len() as f32 * 3.0).clamp(0.0, 100.0);
        if tick < 12 || tick % 18 != 0 { return; }
        let h = stable_hash(self.seed ^ 0xE7E, tick, 7);
        let kinds = ["oil_shock", "disaster", "chokepoint_closure", "coup"];
        let kind = kinds[(h % 4) as usize];
        let nprov = self.provinces.len();
        let (pid, fa, en): (Option<Pid>, String, String) = match kind {
            "oil_shock" => {
                let pid = (0..nprov).max_by(|&a, &b| {
                    world.meta.provinces[a].res.oil.partial_cmp(&world.meta.provinces[b].res.oil)
                        .unwrap_or(std::cmp::Ordering::Equal).then(b.cmp(&a))
                }).unwrap_or(0);
                self.oil_price = (self.oil_price + 10.0 + (h % 13) as f64).min(220.0);
                self.world_tension = (self.world_tension + 5.0).min(100.0);
                (Some(pid as Pid), "شوک نفتی".to_string(), "Oil shock".to_string())
            }
            "disaster" => {
                let pid = (h as usize) % nprov;
                let p = &mut self.provinces[pid];
                p.industry = (p.industry - 3.0).max(0.0);
                p.supply = (p.supply - 35.0).max(0.0);
                p.farm = p.farm.saturating_sub(1);
                p.resistance = (p.resistance + 8.0).min(100.0);
                self.world_tension = (self.world_tension + 2.0).min(100.0);
                let pfa = world.meta.provinces[pid].fa.clone();
                let pen = world.meta.provinces[pid].name.clone();
                let ckind = ["climate_drought", "climate_flood", "climate_quake", "climate_heat"][((h >> 3) % 4) as usize];
                (Some(pid as Pid), format!("بلای اقلیمی در {pfa}"), format!("Climate disaster in {pen}"))
            }
            "chokepoint_closure" => {
                if let Some(s) = world.graph.straits.get((h as usize) % world.graph.straits.len().max(1)) {
                    let until = tick + 18;
                    self.closed_straits.retain(|c| c.id != s.id);
                    self.closed_straits.push(Closure { id: s.id.clone(), until_tick: until });
                    self.oil_price = (self.oil_price + 7.0).min(220.0);
                    self.world_tension = (self.world_tension + 8.0).min(100.0);
                    let pid = (0..nprov).find(|&p| world.port_zones[p].iter().any(|z| s.zones.contains(z)));
                    let sfa = s.fa.clone(); let sen = s.name.clone();
                    (pid.map(|p| p as Pid), format!("بستن {sfa}"), format!("{sen} closed"))
                } else { (None, "بستن تنگه".to_string(), "Chokepoint closed".to_string()) }
            }
            _ => {
                let ais: Vec<usize> = self.countries.iter().enumerate()
                    .filter(|(_, c)| c.alive && c.is_ai).map(|(i, _)| i).collect();
                if ais.is_empty() {
                    (None, "کودتا".to_string(), "Coup".to_string())
                } else {
                    let ci = ais[(h as usize) % ais.len()];
                    let next = match self.countries[ci].ai_personality.as_str() {
                        "defensive" => "trader", "trader" => "expansionist", "expansionist" => "opportunist", _ => "defensive",
                    };
                    self.countries[ci].ai_personality = next.to_string();
                    let pid = world.meta.countries[ci].capital.or_else(|| world.country_provinces(ci).first().copied());
                    self.world_tension = (self.world_tension + 4.0).min(100.0);
                    let cfa = world.meta.countries[ci].fa.clone(); let cen = world.meta.countries[ci].name.clone();
                    (pid.map(|p| p as Pid), format!("کودتا در {cfa}"), format!("Coup in {cen}"))
                }
            }
        };
        let id = tick;
        self.next_event_id += 1;
        let until = tick + 18;
        let stored_kind = if kind == "disaster" {
            ["climate_drought", "climate_flood", "climate_quake", "climate_heat"][((h >> 3) % 4) as usize].to_string()
        } else { kind.to_string() };
        self.world_events.push(WorldEventActive {
            id, kind: stored_kind, title_fa: fa.clone(), title_en: en.clone(), pid, until_tick: until,
        });
        if self.world_events.len() > 12 { let cut = self.world_events.len() - 12; self.world_events.drain(0..cut); }
        self.push_event("world_event", &fa, &en, pid, None, 2);
    }

    pub(crate) fn tick_market(&mut self) {
        if self.tick % 4 != 0 { return; }
        let target = 55.0 + self.world_tension as f64 * 0.75 + self.world_events.len() as f64 * 4.0;
        self.oil_price = (self.oil_price * 0.72 + target * 0.28).clamp(20.0, 220.0);
        let food_target = 18.0 + self.world_tension as f64 * 0.35 + self.oil_price * 0.06;
        self.food_price = (self.food_price * 0.72 + food_target * 0.28).clamp(8.0, 120.0);
        let goods_target = 26.0 + self.world_tension as f64 * 0.5 + self.oil_price * 0.10;
        self.goods_price = (self.goods_price * 0.72 + goods_target * 0.28).clamp(12.0, 180.0);
    }

    pub(crate) fn tick_climate(&mut self) {
        let active: Vec<WorldEventActive> = self.world_events.iter().filter(|e| e.kind.starts_with("climate_")).cloned().collect();
        for ev in active {
            let Some(pid) = ev.pid else { continue };
            let pidx = pid as usize;
            if pidx >= self.provinces.len() { continue; }
            match ev.kind.as_str() {
                "climate_drought" => {
                    let p = &mut self.provinces[pidx];
                    p.supply = (p.supply - 0.8).max(0.0);
                    let owner = p.owner as usize;
                    if owner < self.countries.len() { self.countries[owner].food = (self.countries[owner].food - 0.3).max(0.0); }
                }
                "climate_flood" => {
                    let p = &mut self.provinces[pidx];
                    p.supply = (p.supply - 1.4).max(0.0);
                    p.infra = (p.infra - 0.01).max(0.0);
                    let owner = p.owner as usize;
                    if owner < self.countries.len() { self.countries[owner].food = (self.countries[owner].food - 0.15).max(0.0); }
                }
                "climate_quake" => {
                    let p = &mut self.provinces[pidx];
                    p.supply = (p.supply - 1.0).max(0.0);
                    p.industry = (p.industry - 0.05).max(0.0);
                }
                "climate_heat" => {
                    let p = &mut self.provinces[pidx];
                    p.supply = (p.supply - 1.1).max(0.0);
                    let owner = p.owner as usize;
                    if owner < self.countries.len() { self.countries[owner].war_weariness = (self.countries[owner].war_weariness + 0.03).min(100.0); }
                }
                _ => {}
            }
        }
    }

    pub(crate) fn record_anomaly(&mut self, cid: Option<Cid>, kind: &str, detail: &str) {
        let id = self.next_anomaly_id.max(1);
        self.next_anomaly_id = id + 1;
        self.anomalies.push(Anomaly { id, tick: self.tick, cid, kind: kind.to_string(), detail: detail.to_string() });
        if self.anomalies.len() > 200 { let cut = self.anomalies.len() - 200; self.anomalies.drain(0..cut); }
    }

    pub(crate) fn tick_pending_orders(&mut self, world: &World) {
        let tick = self.tick;
        let mut due: Vec<PendingOrder> = self.pending_orders.iter().filter(|p| p.execute_tick <= tick).cloned().collect();
        self.pending_orders.retain(|p| p.execute_tick > tick);
        due.sort_by_key(|p| p.id);
        for po in due {
            if !self.countries.get(po.actor as usize).map(|c| c.alive).unwrap_or(false) { continue; }
            if self.pending_orders.iter().filter(|p| p.actor == po.actor).count() >= 10 { continue; }
            match self.apply_order_inner(world, po.actor, po.order.clone()) {
                Ok(_) => {
                    self.push_event("offline_order",
                        "فرمان زمان‌بندی‌شده اجرا شد.",
                        "Scheduled order executed.",
                        None, Some(po.actor), 1);
                }
                Err(_) => {
                    self.record_anomaly(Some(po.actor), "offline_order_failed", "scheduled order rejected");
                }
            }
        }
    }

    /// Defensive caretaker AI for inactive human countries: defend only, never launch attacks or wars.
    pub(crate) fn tick_caretaker(&mut self, _world: &World) {
        let n = self.countries.len();
        let tick = self.tick;
        let mut idle_humans: Vec<Cid> = Vec::new();
        for cid in 0..n {
            let c = &self.countries[cid];
            if !c.alive || c.is_ai { continue; }
            if tick.saturating_sub(c.last_active_tick) > 25 { idle_humans.push(cid as Cid); }
        }
        if idle_humans.is_empty() { return; }
        let mut cancelled = Vec::new();
        for u in self.units.values_mut() {
            if !idle_humans.contains(&u.owner) { continue; }
            let offensive_mission = matches!(u.mission.as_deref(), Some("bombing") | Some("superiority") | Some("blockade"));
            if u.state == UnitState::Attacking || offensive_mission {
                u.state = UnitState::Defending;
                u.target = None;
                u.route.clear(); u.route_idx = 0; u.progress = 0.0;
                u.mission = None;
                cancelled.push(u.owner);
            }
        }
        for cid in idle_humans {
            let idx = cid as usize;
            // Defensive recruitment only when at war and threatened; no offensive orders.
            let at_war = self.wars.iter().any(|&(a, b)| a == cid || b == cid);
            if at_war && self.countries[idx].queues.len() < 2 && self.tick % 6 == 0 {
                if let Some(cap) = self.provinces.iter().enumerate()
                    .find(|(_, p)| p.owner == cid && p.controller == cid).map(|(i, _)| i as Pid) {
                    let _ = self.ai_enqueue(cid, cap, "recruit_infantry", 5, 220.0, 900.0);
                }
            }
            if cancelled.iter().any(|c| *c == cid) && self.tick % 12 == 0 {
                self.push_event("caretaker_defense", "وضعیت دفاعی خودکار.", "Auto defense stance.", None, Some(cid), 1);
            }
        }
    }

}
