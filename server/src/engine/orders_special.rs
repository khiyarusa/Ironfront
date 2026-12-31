use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use std::collections::BTreeSet;

impl GameState {
    pub(crate) fn apply_special_order(&mut self, world: &World, actor: Cid, order: Order) -> OrderResult {
        let aidx = actor as usize;
        let nprov = self.provinces.len();
        match order {
            Order::Schedule { delay_ticks, order } => {
                if delay_ticks == 0 || delay_ticks > 120 { return Err("invalid_delay".into()); }
                if self.pending_orders.iter().filter(|p| p.actor == actor).count() >= 10 { return Err("offline_queue_full".into()); }
                let id = self.next_pending_id.max(1);
                self.next_pending_id = id + 1;
                self.pending_orders.push(PendingOrder { id, actor, order: *order, execute_tick: self.tick + delay_ticks });
                Ok(format!("scheduled:{id}"))
            }
            Order::Chat { channel, to, text } => {
                let text = text.trim().to_string();
                if text.is_empty() { return Err("chat_empty".into()); }
                if text.chars().count() > 200 { return Err("chat_too_long".into()); }
                let lower = text.to_lowercase();
                for bad in ["badword", "spamlink", "slur"] {
                    if lower.contains(bad) { return Err("chat_blocked".into()); }
                }
                if !matches!(channel.as_str(), "world" | "alliance" | "private") { return Err("invalid_channel".into()); }
                let target = if channel == "private" {
                    let t = to.ok_or("chat_no_target")?;
                    let tidx = t as usize;
                    if tidx >= self.countries.len() || !self.countries[tidx].alive || t == actor { return Err("invalid_target".into()); }
                    Some(t)
                } else { None };
                let id = self.next_chat_id.max(1);
                self.next_chat_id = id + 1;
                self.chat.push(ChatMessage { id, tick: self.tick, from: actor, channel: channel.clone(), to: target, text });
                if self.chat.len() > 200 { let cut = self.chat.len() - 200; self.chat.drain(0..cut); }
                Ok("chat_sent".into())
            }
            Order::Govern { province, policy } => {
                if province as usize >= nprov { return Err("no_such_province".into()); }
                if self.provinces[province as usize].controller != actor { return Err("not_controlled".into()); }
                if self.provinces[province as usize].owner == actor { return Err("not_occupied".into()); }
                let cost = if policy == "collaborate" { 80.0 } else if policy == "repress" { 50.0 } else { return Err("invalid_policy".into()); };
                if self.countries[aidx].money < cost { return Err("insufficient_money".into()); }
                self.countries[aidx].money = (self.countries[aidx].money - cost).max(0.0);
                let p = &mut self.provinces[province as usize];
                if policy == "collaborate" {
                    p.resistance = (p.resistance - 26.0).max(0.0);
                    p.collaboration = (p.collaboration + 24.0).min(100.0);
                    p.control = (p.control + 8.0).min(100.0);
                } else {
                    p.resistance = (p.resistance - 12.0).max(0.0);
                    p.control = (p.control + 4.0).min(100.0);
                    self.countries[aidx].war_weariness = (self.countries[aidx].war_weariness + 2.0).min(100.0);
                }
                let pfa = world.meta.provinces[province as usize].fa.clone();
                let pen = world.meta.provinces[province as usize].name.clone();
                if policy == "collaborate" {
                    self.push_event("govern_collaborate", &format!("همکاری در {pfa}."), &format!("Collaboration in {pen}."), Some(province), Some(actor), 1);
                } else {
                    self.push_event("govern_repress", &format!("سرکوب در {pfa}."), &format!("Crackdown in {pen}."), Some(province), Some(actor), 2);
                }
                Ok(format!("govern:{policy}"))
            }
            Order::Research { branch } => {
                let level = match branch.as_str() {
                    "industry" => self.countries[aidx].tech_industry,
                    "arms" => self.countries[aidx].tech_arms,
                    "logistics" => self.countries[aidx].tech_logistics,
                    _ => return Err("invalid_research".into()),
                };
                if self.countries[aidx].queues.len() >= 6 { return Err("queue_full".into()); }
                let cost = 160.0 + level as f64 * 200.0;
                if self.countries[aidx].money < cost { return Err("insufficient_money".into()); }
                let ticks = 5 + level as u32 * 2;
                let id = self.next_queue_id; self.next_queue_id += 1;
                let c = &mut self.countries[aidx];
                c.money = (c.money - cost).max(0.0);
                c.queues.push(QueueItem { id, kind: format!("research_{branch}"), province: world.meta.countries[aidx].capital.unwrap_or(0) as Pid, ticks_left: ticks, total_ticks: ticks });
                Ok(format!("research:{branch}"))
            }
            Order::AirMission { unit_id, target, kind } => {
                if !matches!(kind.as_str(), "superiority" | "bombing" | "sead" | "strategic") { return Err("invalid_mission".into()); }
                if target as usize >= nprov { return Err("no_such_province".into()); }
                let (from, is_air) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    (u.location as usize, u.kind.is_air())
                };
                if !is_air { return Err("not_air_unit".into()); }
                let ctrl = self.provinces[target as usize].controller;
                if self.team(actor).contains(&ctrl) { return Err("friendly_target".into()); }
                if !self.at_war(actor, ctrl) { return Err("not_at_war".into()); }
                let (path, km) = if from == target as usize { (vec![from, target as usize], 0.0) } else {
                    world.find_path(true, from, target as usize).ok_or("no_path")?
                };
                let u = self.units.get_mut(&unit_id).unwrap();
                u.route = path.into_iter().map(|p| p as Pid).collect();
                u.route_idx = 0; u.progress = 0.0;
                u.state = if from == target as usize { UnitState::Attacking } else { UnitState::Moving };
                u.target = Some(target);
                u.mission = Some(kind.clone());
                Ok(format!("air:{}:{}km", kind, km.round()))
            }
            Order::NavalMission { unit_id, target, kind } => {
                if !matches!(kind.as_str(), "patrol" | "blockade") { return Err("invalid_mission".into()); }
                if target as usize >= nprov { return Err("no_such_province".into()); }
                let (from, is_navy) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    (u.location as usize, u.kind.is_naval())
                };
                if !is_navy { return Err("not_navy_unit".into()); }
                if self.provinces[target as usize].port == 0 && world.port_zones[target as usize].is_empty() {
                    return Err("need_port".into());
                }
                let ctrl = self.provinces[target as usize].controller;
                if kind == "blockade" && ctrl != actor && !self.at_war(actor, ctrl) {
                    return Err("not_at_war".into());
                }
                let (path, km) = if from == target as usize { (vec![from, target as usize], 0.0) } else {
                    self.naval_path(world, from, target as usize, actor).ok_or("no_naval_path")?
                };
                let u = self.units.get_mut(&unit_id).unwrap();
                u.route = path.into_iter().map(|p| p as Pid).collect();
                u.route_idx = 0; u.progress = 0.0;
                u.state = if from == target as usize { UnitState::Defending } else { UnitState::Moving };
                u.target = Some(target);
                u.mission = Some(kind.clone());
                Ok(format!("naval:{}:{}km", kind, km.round()))
            }
            Order::LaunchMissile { unit_id, target } => {
                if target as usize >= nprov { return Err("no_such_province".into()); }
                let (from, owner, supply) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    if !u.kind.is_missile() { return Err("not_missile_unit".into()); }
                    (u.location as usize, u.owner, u.supply)
                };
                if supply < 60.0 { return Err("missile_reloading".into()); }
                let ctrl = self.provinces[target as usize].controller;
                if self.team(actor).contains(&ctrl) { return Err("friendly_target".into()); }
                if !self.at_war(actor, ctrl) { return Err("not_at_war".into()); }
                let pa = &world.meta.provinces[from];
                let pb = &world.meta.provinces[target as usize];
                let dist = haversine((pa.lon, pa.lat), (pb.lon, pb.lat));
                if dist > 2600.0 { return Err("out_of_range".into()); }
                let intercepted = self.intercept_roll(target as usize, unit_id);
                let mut dmg = 0.0f32;
                if !intercepted {
                    dmg = 28.0 + stable_hash(self.seed, self.tick, unit_id) as f32 % 15.0;
                    let p = &mut self.provinces[target as usize];
                    p.supply = (p.supply - dmg * 1.6).max(0.0);
                    p.defense = (p.defense - dmg * 0.35).max(0.0);
                    p.industry = (p.industry - dmg * 0.22).max(0.0);
                    p.airbase = p.airbase.saturating_sub(if dmg > 34.0 { 1 } else { 0 });
                    if p.airdefense > 0 { p.airdefense = p.airdefense.saturating_sub(1); }
                    if p.port > 0 && dmg > 32.0 { p.port = p.port.saturating_sub(1); }
                } else {
                    dmg = 3.0;
                    self.provinces[target as usize].supply = (self.provinces[target as usize].supply - 3.0).max(0.0);
                }
                self.add_strike(target, owner, "missile", dmg, intercepted);
                if let Some(u) = self.units.get_mut(&unit_id) {
                    u.supply = (u.supply - 45.0).max(0.0);
                    u.state = UnitState::Defending;
                    u.mission = None;
                }
                let pfa = world.meta.provinces[target as usize].fa.clone();
                let pname = world.meta.provinces[target as usize].name.clone();
                if intercepted {
                    self.push_event("missile_intercepted",
                        &format!("موشک به {pfa} رهگیری شد."),
                        &format!("Missile at {pname} intercepted."),
                        Some(target), Some(owner), 2);
                } else {
                    self.push_event("missile_strike",
                        &format!("موشک به {pfa} خورد."),
                        &format!("Missile hit {pname}."),
                        Some(target), Some(owner), 3);
                }
                Ok(format!("missile:{}:{}", if intercepted { "intercepted" } else { "hit" }, dmg.round()))
            }
            _ => Err("bad_order".into()),
        }
    }
}
