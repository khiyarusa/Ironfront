use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use std::collections::BTreeSet;

impl GameState {
    pub(crate) fn apply_combat_order(&mut self, world: &World, actor: Cid, order: Order) -> OrderResult {
        let aidx = actor as usize;
        let nprov = self.provinces.len();
        match order {
            Order::Move { unit_id, target } => {
                if target as usize >= nprov { return Err("no_such_province".into()); }
                let team = self.team(actor);
                if !team.contains(&self.provinces[target as usize].controller) { return Err("use_attack".into()); }
                let (kind_air, kind_naval, is_missile, from) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    if u.state == UnitState::Attacking { return Err("unit_in_battle".into()); }
                    if u.location == target { return Err("already_there".into()); }
                    (u.kind.is_air(), u.kind.is_naval(), u.kind.is_missile(), u.location as usize)
                };
                if is_missile { return Err("missile_fixed".into()); }
                let (path, km) = if kind_naval {
                    self.naval_path(world, from, target as usize, actor).ok_or("no_naval_path")?
                } else {
                    world.find_path(kind_air, from, target as usize).ok_or("no_path")?
                };
                if path.len() < 2 { return Err("no_path".into()); }
                ensure(path.first() == Some(&from) && path.last() == Some(&(target as usize)), "path_invalid")?;
                let u = self.units.get_mut(&unit_id).unwrap();
                u.route = path.into_iter().map(|p| p as Pid).collect();
                u.route_idx = 0;
                u.progress = 0.0;
                u.state = UnitState::Moving;
                u.target = Some(target);
                u.mission = if kind_naval { Some("patrol".to_string()) } else { None };
                Ok(format!("move:{}km", km.round()))
            }
            Order::Attack { unit_id, target } => {
                if target as usize >= nprov { return Err("no_such_province".into()); }
                let controller = self.provinces[target as usize].controller;
                let team = self.team(actor);
                if team.contains(&controller) { return Err("friendly_target".into()); }
                if !self.at_war(actor, controller) { return Err("not_at_war".into()); }
                let (kind_air, kind_naval, is_missile, from) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    (u.kind.is_air(), u.kind.is_naval(), u.kind.is_missile(), u.location as usize)
                };
                if is_missile { return Err("use_missile".into()); }
                if kind_naval {
                    let (path, km) = self.naval_path(world, from, target as usize, actor).ok_or("no_naval_path")?;
                    if path.len() < 2 && from != target as usize { return Err("no_naval_path".into()); }
                    let u = self.units.get_mut(&unit_id).unwrap();
                    u.route = path.into_iter().map(|p| p as Pid).collect();
                    u.route_idx = 0; u.progress = 0.0;
                    u.state = if from == target as usize { UnitState::Defending } else { UnitState::Moving };
                    u.target = Some(target);
                    u.mission = Some("blockade".to_string());
                    return Ok(format!("naval:blockade:{}km", km.round()));
                }
                if from == target as usize {
                    let u = self.units.get_mut(&unit_id).unwrap();
                    u.route = vec![target];
                    u.route_idx = 0;
                    u.progress = 0.0;
                    u.state = UnitState::Attacking;
                    u.target = Some(target);
                    u.mission = if kind_air { Some("bombing".to_string()) } else { None };
                    return Ok("attack:engaged".into());
                }
                let (path, km) = world.find_path(kind_air, from, target as usize).ok_or("no_path")?;
                if path.len() < 2 { return Err("no_path".into()); }
                ensure(path.first() == Some(&from) && path.last() == Some(&(target as usize)), "path_invalid")?;
                let u = self.units.get_mut(&unit_id).unwrap();
                u.route = path.into_iter().map(|p| p as Pid).collect();
                u.route_idx = 0;
                u.progress = 0.0;
                u.state = UnitState::Attacking;
                u.target = Some(target);
                u.mission = if kind_air { Some("bombing".to_string()) } else { None };
                Ok(format!("attack:{}km", km.round()))
            }
            Order::Defend { unit_id } => {
                let u = self.units.get_mut(&unit_id).ok_or("no_such_unit")?;
                if u.owner != actor { return Err("not_your_unit".into()); }
                u.state = UnitState::Defending;
                u.target = None; u.route.clear(); u.route_idx = 0; u.progress = 0.0;
                u.mission = None;
                Ok("defend".into())
            }
            Order::Retreat { unit_id } => {
                let (from, owner) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    (u.location as usize, u.owner)
                };
                let team = self.team(owner);
                let mut dest: Option<usize> = None;
                for &(nb, _) in world.road_adj.get(from).into_iter().flatten().chain(world.land_adj.get(from).into_iter().flatten()) {
                    if team.contains(&self.provinces[nb].controller) { dest = Some(nb); break; }
                }
                let dest = match dest {
                    Some(d) => d,
                    None => {
                        // fallback: retreat toward own capital if a path exists
                        let cap = world.meta.countries[owner as usize].capital.ok_or("no_retreat_path")?;
                        if cap == from { return Err("no_retreat_path".into()); }
                        if let Some((p, _)) = world.find_path(self.units[&unit_id].kind.is_air(), from, cap) {
                            if p.len() >= 2 { dest = Some(p[1]); }
                        }
                        dest.ok_or("no_retreat_path")?
                    }
                };
                if let Some((path, _)) = world.find_path(self.units[&unit_id].kind.is_air(), from, dest) {
                    let u = self.units.get_mut(&unit_id).unwrap();
                    u.route = if path.len() >= 2 { path.into_iter().map(|p| p as Pid).collect() } else { vec![from as Pid, dest as Pid] };
                    u.route_idx = 0; u.progress = 0.0; u.state = UnitState::Retreating; u.target = Some(dest as Pid);
                    u.mission = None;
                    Ok("retreat".into())
                } else { Err("no_retreat_path".into()) }
            }
            Order::Recruit { province, kind } => {
                if province as usize >= nprov { return Err("no_such_province".into()); }
                if !self.team(actor).contains(&self.provinces[province as usize].controller) { return Err("not_controlled".into()); }
                if kind.is_naval() && self.provinces[province as usize].port == 0 && world.port_zones[province as usize].is_empty() {
                    return Err("need_port".into());
                }
                if kind.is_air() && self.provinces[province as usize].airbase == 0 {
                    return Err("need_airbase".into());
                }
                let (cm, cmp) = kind.recruit_cost();
                if self.countries[aidx].queues.len() >= 6 { return Err("queue_full".into()); }
                if self.countries[aidx].money < cm { return Err("insufficient_money".into()); }
                if self.countries[aidx].manpower < cmp { return Err("insufficient_manpower".into()); }
                let kname = match kind {
                    UnitKind::Infantry => "recruit_infantry", UnitKind::Armor => "recruit_armor",
                    UnitKind::Artillery => "recruit_artillery", UnitKind::Air => "recruit_air",
                    UnitKind::Navy => "recruit_navy", UnitKind::Missile => "recruit_missile",
                    UnitKind::Special => "recruit_special",
                };
                let shipyard = self.provinces[province as usize].shipyard as u32;
                let ticks = if kind.is_naval() { kind.recruit_ticks().saturating_sub(shipyard * 2).max(2) } else { kind.recruit_ticks() };
                let id = self.next_queue_id; self.next_queue_id += 1;
                let c = &mut self.countries[aidx];
                c.money = (c.money - cm).max(0.0);
                c.manpower = (c.manpower - cmp).max(0.0);
                c.queues.push(QueueItem { id, kind: kname.to_string(), province, ticks_left: ticks, total_ticks: ticks });
                Ok(format!("recruit:{kname}"))
            }
            Order::Build { province, building } => {
                if province as usize >= nprov { return Err("no_such_province".into()); }
                if self.provinces[province as usize].controller != actor { return Err("not_controlled".into()); }
                let (cost, ticks) = building_spec(&building).ok_or("invalid_building")?;
                if self.provinces[province as usize].demilitarized && matches!(building.as_str(), "fortification" | "recruitment" | "airbase" | "airdefense" | "port") {
                    return Err("demilitarized".into());
                }
                if self.provinces[province as usize].devastated && matches!(building.as_str(), "fortification" | "airbase" | "airdefense" | "port") {
                    return Err("devastated".into());
                }
                if building == "shipyard" && self.provinces[province as usize].port == 0 && world.port_zones[province as usize].is_empty() {
                    return Err("need_port".into());
                }
                if self.countries[aidx].queues.len() >= 6 { return Err("queue_full".into()); }
                if self.countries[aidx].money < cost { return Err("insufficient_money".into()); }
                let id = self.next_queue_id; self.next_queue_id += 1;
                let c = &mut self.countries[aidx];
                c.money = (c.money - cost).max(0.0);
                c.queues.push(QueueItem { id, kind: building.clone(), province, ticks_left: ticks, total_ticks: ticks });
                Ok(format!("build:{building}"))
            }
            _ => Err("bad_order".into()),
        }
    }
}
