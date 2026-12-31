use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub fn tick(&mut self, world: &World) {
        if self.finished { return; }
        self.tick += 1;
        self.rng_counter = self.rng_counter.wrapping_add(1);
        self.attach_army_units();
        self.tick_pending_orders(world);
        self.tick_caretaker(world);
        self.tick_plans(world);
        self.tick_fronts(world);
        self.tick_movement(world);
        self.tick_battles(world);
        self.tick_air(world);
        self.tick_navy(world);
        self.tick_control();
        self.tick_weariness(world);
        self.update_pockets(world);
        if self.tick % 8 == 0 { self.settle_economy(world); }
        self.tick_queues(world);
        self.tick_ai(world);
        if self.tick % 2 == 0 {
            self.tick_supply(world);
            self.update_contacts(world);
        }
        self.tick_ai_diplomacy(world);
        if self.tick % 8 == 0 { self.refresh_weather(world); }
        self.tick_world_events(world);
        self.tick_climate();
        self.tick_market();
        self.recompute_scores(world);
        self.tick_coalition(world);
        self.update_trade_routes();
    }

    /// Supply network source map: capital -> controlled provinces along road/rail/land + controlled ports.
    pub fn supplied_provinces(&self, world: &World) -> Vec<bool> {
        let nprov = self.provinces.len();
        let ncountry = self.countries.len();
        let mut supplied = vec![false; nprov];
        for cid in 0..ncountry {
            if !self.countries[cid].alive { continue; }
            let Some(cap) = world.meta.countries[cid].capital else { continue };
            if cap >= nprov || self.provinces[cap].controller as usize != cid { continue; }
            let mut q: VecDeque<usize> = VecDeque::new();
            supplied[cap] = true;
            q.push_back(cap);
            while let Some(u) = q.pop_front() {
                for &(v, _) in world.road_adj[u].iter().chain(world.rail_adj[u].iter()).chain(world.land_adj[u].iter()) {
                    if v < nprov && !supplied[v] && self.provinces[v].controller as usize == cid {
                        supplied[v] = true;
                        q.push_back(v);
                    }
                }
                if self.provinces[u].port > 0 {
                    for &z in &world.port_zones[u] {
                        if let Some(ports) = world.zone_ports.get(z) {
                            for &v in ports {
                                if v < nprov && !supplied[v] && self.provinces[v].controller as usize == cid {
                                    supplied[v] = true;
                                    q.push_back(v);
                                }
                            }
                        }
                    }
                }
            }
        }
        supplied
    }

    /// Encirclement pockets: controlled provinces cut off from their own supply network.
    /// The supply ring shrinks while the pocket is closed and units inside decay monotonically.
    pub fn update_pockets(&mut self, world: &World) {
        let nprov = self.provinces.len();
        let supplied = self.supplied_provinces(world);
        let mut has_supply_country = vec![false; self.countries.len()];
        for pid in 0..nprov {
            if supplied[pid] {
                let c = self.provinces[pid].controller as usize;
                if c < has_supply_country.len() { has_supply_country[c] = true; }
            }
        }
        let mut visited = vec![false; nprov];
        let mut pockets: Vec<Pocket> = Vec::new();
        let old = self.pockets.clone();
        for start in 0..nprov {
            if visited[start] || supplied[start] { continue; }
            let ctrl = self.provinces[start].controller;
            let cidx = ctrl as usize;
            if cidx >= self.countries.len() || !self.countries[cidx].alive { visited[start] = true; continue; }
            let mut comp = Vec::new();
            let mut q = VecDeque::new();
            visited[start] = true;
            q.push_back(start);
            while let Some(u) = q.pop_front() {
                comp.push(u as Pid);
                for &(v, _) in world.land_adj[u].iter().chain(world.road_adj[u].iter()).chain(world.rail_adj[u].iter()) {
                    if v < nprov && !visited[v] && !supplied[v] && self.provinces[v].controller == ctrl {
                        visited[v] = true;
                        q.push_back(v);
                    }
                }
            }
            if comp.is_empty() { continue; }
            if !has_supply_country[cidx] { continue; }
            comp.sort_unstable();
            let id = comp[0] as u64;
            let old_ring = old.iter().find(|p| p.cid == ctrl && p.pids.iter().any(|pid| comp.contains(pid))).map(|p| p.ring);
            let ring = match old_ring { Some(r) => (r - 6.0).max(0.0), None => 100.0 };
            pockets.push(Pocket { id, cid: ctrl, pids: comp, ring, closed: true });
        }
        pockets.sort_by_key(|p| (p.cid, p.id));
        let in_pocket: HashSet<Pid> = pockets.iter().flat_map(|p| p.pids.iter().copied()).collect();
        for u in self.units.values_mut() {
            if in_pocket.contains(&u.location) {
                u.supply = (u.supply - 2.0).max(0.0);
                if u.supply <= 0.0 {
                    u.morale = (u.morale - 1.0).max(5.0);
                    u.strength = (u.strength - 0.5).max(4.0);
                }
            }
        }
        self.pockets = pockets;
    }

    /// HOI4-like living frontlines computed from current control along every war border.
    pub fn compute_frontlines(&self, world: &World, viewer: Option<Cid>) -> Vec<FrontlineView> {
        let nprov = self.provinces.len();
        // Spectators get no stack-derived pressure; players only get fronts touching their team.
        let Some(viewer_id) = viewer else { return Vec::new(); };
        let viewer_team = self.team(viewer_id);
        let vis = self.visible_provinces(world, Some(viewer_id));
        let mut out = Vec::new();
        for &(a, b) in &self.wars {
            if !viewer_team.contains(&a) && !viewer_team.contains(&b) { continue; }
            let ta = self.team(a);
            let tb = self.team(b);
            let mut pids: BTreeSet<Pid> = BTreeSet::new();
            let mut edges: Vec<[Pid; 2]> = Vec::new();
            for u in 0..nprov {
                if !ta.contains(&self.provinces[u].controller) { continue; }
                for &(v, _) in &world.land_adj[u] {
                    if v >= nprov || !tb.contains(&self.provinces[v].controller) { continue; }
                    edges.push([u.min(v) as Pid, u.max(v) as Pid]);
                    pids.insert(u as Pid);
                    pids.insert(v as Pid);
                }
            }
            edges.sort_unstable();
            edges.dedup();
            if edges.is_empty() { continue; }
            let mut a_power = 0.0f32;
            let mut b_power = 0.0f32;
            let mut a_has = false;
            let mut b_has = false;
            let can_see = |u: &Unit| -> bool {
                viewer_team.contains(&u.owner) || vis.contains(&u.location)
            };
            for u in self.units.values() {
                if !pids.contains(&u.location) { continue; }
                if !can_see(u) { continue; }
                let p = (u.strength / 100.0).max(0.05) * (u.morale / 100.0).max(0.15) * u.kind.power()
                    * (0.5 + 0.5 * (u.supply / 100.0).clamp(0.2, 1.0));
                if ta.contains(&u.owner) { a_power += p; a_has = true; }
                else if tb.contains(&u.owner) { b_power += p; b_has = true; }
            }
            let total = a_power + b_power;
            let signed = if total > 0.001 { (a_power - b_power) / total } else { 0.0 };
            let pushing = if signed > 0.08 { Some(a) } else if signed < -0.08 { Some(b) } else { None };
            let stance_for = |cid: Cid, enemy: Cid| -> String {
                let mut list: Vec<&Army> = self.armies.values().filter(|ar| ar.owner == cid).collect();
                list.sort_by_key(|ar| ar.id);
                list.iter().find(|ar| ar.front_country == Some(enemy))
                    .or_else(|| list.first())
                    .map(|ar| ar.stance.clone()).unwrap_or_else(|| "hold".to_string())
            };
            let a_stance = stance_for(a, b);
            let b_stance = stance_for(b, a);
            let mut gaps = 0u32;
            if let Some(v) = viewer {
                let side_is_a = ta.contains(&v);
                let side_is_b = tb.contains(&v);
                if side_is_a || side_is_b {
                    let side_team = if side_is_a { &ta } else { &tb };
                    let mut covered: HashSet<Pid> = HashSet::new();
                    for u in self.units.values() {
                        if side_team.contains(&u.owner) && pids.contains(&u.location) {
                            if side_team.contains(&self.provinces[u.location as usize].controller) { covered.insert(u.location); }
                        }
                    }
                    for &pid in &pids {
                        if side_team.contains(&self.provinces[pid as usize].controller) && !covered.contains(&pid) { gaps += 1; }
                    }
                }
            }
            out.push(FrontlineView {
                a, b,
                pids: pids.into_iter().collect(),
                edges,
                a_power: (a_power * 10.0).round() / 10.0,
                b_power: (b_power * 10.0).round() / 10.0,
                pressure: (signed * 1000.0).round() / 1000.0,
                pushing,
                a_stance,
                b_stance,
                gaps,
                contact: a_has && b_has,
            });
        }
        out.sort_by_key(|f| (f.a, f.b));
        out
    }

    /// Auto-spread/assign: fill frontline gaps with army units / reserves, reform when provinces flip.
    pub(crate) fn tick_fronts(&mut self, world: &World) {
        let mut army_list: Vec<Army> = self.armies.values().filter(|a| a.front_country.is_some()).cloned().collect();
        army_list.sort_by_key(|a| a.id);
        let mut orders: Vec<(Cid, Order)> = Vec::new();
        for a in army_list {
            let Some(enemy) = a.front_country else { continue };
            if !self.at_war(a.owner, enemy) { continue; }
            if self.countries.get(a.owner as usize).map(|c| !c.alive).unwrap_or(true) { continue; }
            let own_team = self.team(a.owner);
            let enemy_team = self.team(enemy);
            let nprov = self.provinces.len();
            let mut border: Vec<Pid> = Vec::new();
            for u in 0..nprov {
                if !own_team.contains(&self.provinces[u].controller) { continue; }
                if world.land_adj[u].iter().any(|&(v, _)| v < nprov && enemy_team.contains(&self.provinces[v].controller)) {
                    border.push(u as Pid);
                }
            }
            border.sort_unstable();
            let occupied: HashSet<Pid> = self.units.values()
                .filter(|u| own_team.contains(&u.owner))
                .map(|u| u.location).collect();
            let gaps: Vec<Pid> = border.into_iter().filter(|p| !occupied.contains(p)).collect();
            let Some(&gap) = gaps.first() else { continue };
            // Pick a free unit from the army (prefer reserve stance).
            let mut candidates: Vec<u64> = a.unit_ids.iter().copied().filter(|id| {
                self.units.get(id).map(|u| u.owner == a.owner && matches!(u.state, UnitState::Idle | UnitState::Defending) && u.location != gap).unwrap_or(false)
            }).collect();
            candidates.sort_by_key(|id| {
                let is_res = self.units.get(id).map(|u| u.stance == "reserve").unwrap_or(false);
                (if is_res { 0 } else { 1 }, *id)
            });
            if let Some(&uid) = candidates.first() {
                orders.push((a.owner, Order::Move { unit_id: uid, target: gap }));
            }
        }
        for (actor, order) in orders {
            let _ = self.apply_order_inner(world, actor, order);
        }
        // Recompute armies' plan_id pointer lightly (first executing plan of owner).
        for aid in self.armies.keys().copied().collect::<Vec<_>>() {
            let owner = self.armies[&aid].owner;
            let plan_id = self.plans.values().filter(|p| p.owner == owner && p.state == "executing")
                .min_by_key(|p| p.id).map(|p| p.id);
            if let Some(a) = self.armies.get_mut(&aid) { if a.plan_id != plan_id { a.plan_id = plan_id; } }
        }
    }

    pub(crate) fn plan_bonus_for(&self, owner: Cid, pid: Pid) -> f32 {
        let mut best: f32 = 0.0;
        for p in self.plans.values() {
            if p.owner != owner || p.state != "executing" { continue; }
            if !matches!(p.kind.as_str(), "offensive" | "encircle" | "invasion") { continue; }
            if p.targets.contains(&pid) || p.targets.is_empty() { best = best.max(p.planning); }
        }
        1.0 + (best / 100.0) * 0.35
    }

    pub(crate) fn tick_plans(&mut self, world: &World) {
        let mut ids: Vec<u64> = self.plans.keys().copied().collect();
        ids.sort_unstable();
        for id in ids {
            let Some(mut plan) = self.plans.get(&id).cloned() else { continue };
            if matches!(plan.state.as_str(), "cancelled" | "done") { continue; }
            if plan.state == "planning" {
                plan.planning = (plan.planning + 2.0).min(100.0);
                if plan.execute_tick.map(|t| self.tick >= t).unwrap_or(false) {
                    plan.state = "executing".to_string();
                    plan.started_tick = Some(self.tick);
                    let en = format!("Plan {} executing.", plan.kind);
                    let fa = "طرح نبرد اجرا شد.";
                    self.push_event("plan_executed", fa, &en, plan.targets.first().copied(), Some(plan.owner), 2);
                }
            }
            if plan.state == "executing" {
                plan.planning = (plan.planning + 0.5).min(100.0);
                let owner = plan.owner;
                let team = self.team(owner);
                let unit_ids: Vec<u64> = match plan.army_id {
                    Some(aid) => self.armies.get(&aid).filter(|a| a.owner == owner).map(|a| a.unit_ids.clone()).unwrap_or_default(),
                    None => self.units.values().filter(|u| u.owner == owner).map(|u| u.id).collect(),
                };
                let mut unit_ids = unit_ids;
                unit_ids.sort_unstable();
                let targets = plan.targets.clone();
                let nprov = self.provinces.len();
                let mut orders: Vec<(u64, Order)> = Vec::new();
                match plan.kind.as_str() {
                    "offensive" | "encircle" | "invasion" => {
                        let remaining: Vec<Pid> = targets.iter().copied()
                            .filter(|&t| (t as usize) < nprov && !team.contains(&self.provinces[t as usize].controller) && self.at_war(owner, self.provinces[t as usize].controller))
                            .collect();
                        if !targets.is_empty() && remaining.is_empty() {
                            plan.state = "done".to_string();
                            plan.progress = 100.0;
                        } else {
                            let mut issued = 0;
                            for uid in &unit_ids {
                                if issued >= 2 { break; }
                                let Some(u) = self.units.get(uid) else { continue };
                                if !matches!(u.state, UnitState::Idle | UnitState::Defending) { continue; }
                                for &t in &remaining {
                                    if u.location == t || world.find_path(u.kind.is_air(), u.location as usize, t as usize).is_some() {
                                        orders.push((*uid, Order::Attack { unit_id: *uid, target: t }));
                                        issued += 1;
                                        break;
                                    }
                                }
                            }
                            if !targets.is_empty() {
                                let held = targets.iter().filter(|&&t| (t as usize) < nprov && team.contains(&self.provinces[t as usize].controller)).count();
                                plan.progress = ((held as f32 / targets.len() as f32) * 100.0).min(100.0);
                            } else {
                                let moving = unit_ids.iter().filter_map(|uid| self.units.get(uid)).filter(|u| matches!(u.state, UnitState::Attacking | UnitState::Moving)).count();
                                plan.progress = ((moving as f32 / unit_ids.len().max(1) as f32) * 100.0).min(99.0);
                            }
                        }
                    }
                    "fallback" => {
                        let own_targets: Vec<Pid> = targets.iter().copied()
                            .filter(|&t| (t as usize) < nprov && team.contains(&self.provinces[t as usize].controller)).collect();
                        let mut issued = 0;
                        for uid in &unit_ids {
                            if issued >= 2 { break; }
                            let Some(u) = self.units.get(uid) else { continue };
                            if !matches!(u.state, UnitState::Idle | UnitState::Defending) { continue; }
                            if own_targets.contains(&u.location) { continue; }
                            // fallback to nearest own line province
                            let mut best: Option<Pid> = None;
                            let mut best_d = f64::INFINITY;
                            for &t in &own_targets {
                                if world.find_path(u.kind.is_air(), u.location as usize, t as usize).is_some() {
                                    let d = world.province_km(u.location as usize, t as usize);
                                    if d < best_d { best_d = d; best = Some(t); }
                                }
                            }
                            if let Some(t) = best {
                                orders.push((*uid, Order::Move { unit_id: *uid, target: t }));
                                issued += 1;
                            }
                        }
                        if !own_targets.is_empty() {
                            let at = unit_ids.iter().filter_map(|uid| self.units.get(uid)).filter(|u| own_targets.contains(&u.location)).count();
                            plan.progress = ((at as f32 / unit_ids.len().max(1) as f32) * 100.0).min(100.0);
                            if plan.progress >= 100.0 && plan.planning > 10.0 { plan.state = "done".to_string(); }
                        } else { plan.progress = 100.0; plan.state = "done".to_string(); }
                    }
                    "hold" => {
                        let mut issued = 0;
                        for uid in &unit_ids {
                            if issued >= 2 { break; }
                            if let Some(u) = self.units.get(uid) {
                                if matches!(u.state, UnitState::Idle | UnitState::Defending | UnitState::Moving) && u.state != UnitState::Defending {
                                    orders.push((*uid, Order::Defend { unit_id: *uid }));
                                    issued += 1;
                                }
                            }
                        }
                        plan.progress = (plan.progress + 2.0).min(100.0);
                        if plan.progress >= 100.0 { plan.state = "done".to_string(); }
                    }
                    "air_zone" => {
                        plan.progress = (plan.progress + 1.5).min(100.0);
                        if plan.progress >= 100.0 { plan.state = "done".to_string(); }
                    }
                    _ => { plan.state = "done".to_string(); }
                }
                for (uid, order) in orders {
                    match order {
                        Order::Attack { target, .. } => { let _ = self.apply_order_inner(world, owner, Order::Attack { unit_id: uid, target }); }
                        Order::Move { target, .. } => { let _ = self.apply_order_inner(world, owner, Order::Move { unit_id: uid, target }); }
                        Order::Defend { .. } => { let _ = self.apply_order_inner(world, owner, Order::Defend { unit_id: uid }); }
                        _ => {}
                    }
                }
            }
            self.plans.insert(id, plan);
        }
    }

    pub(crate) fn tick_movement(&mut self, world: &World) {
        let mut arrived: Vec<u64> = Vec::new();
        let pmeta = &world.meta.provinces;
        for u in self.units.values_mut() {
            if !matches!(u.state, UnitState::Moving | UnitState::Attacking | UnitState::Retreating) { continue; }
            if u.route.len() < 2 || u.route_idx + 1 >= u.route.len() {
                if u.state == UnitState::Attacking { continue; }
                u.state = UnitState::Idle;
                u.route.clear();
                u.route_idx = 0;
                u.progress = 0.0;
                u.target = None;
                continue;
            }
            let mut moved = 0.0_f64;
            let supply_factor = 0.55 + 0.45 * ((u.supply / 100.0).clamp(0.15, 1.0) as f64);
            let tech_log = self.countries.get(u.owner as usize).map(|c| c.tech_logistics as f64).unwrap_or(0.0);
            let wfac = self.provinces.get(u.location as usize).map(|p| weather_move_factor(&p.weather) as f64).unwrap_or(1.0);
            let road_fac = self.provinces.get(u.location as usize).map(|p| 1.0 + p.highway as f64 * 0.045 + p.railway as f64 * 0.035).unwrap_or(1.0);
            let step_km = u.kind.speed_km() * (0.65 + 0.35 * ((u.morale / 100.0).clamp(0.2, 1.0) as f64)) * supply_factor * (1.0 + tech_log * 0.035) * wfac * road_fac;
            let mut guard = 0;
            while u.route_idx + 1 < u.route.len() && guard < 64 {
                guard += 1;
                let from = u.route[u.route_idx] as usize;
                let to = u.route[u.route_idx + 1] as usize;
                if from >= pmeta.len() || to >= pmeta.len() { break; }
                let seg_km = haversine((pmeta[from].lon, pmeta[from].lat), (pmeta[to].lon, pmeta[to].lat)).max(80.0);
                let remain_km = seg_km * (1.0 - u.progress as f64);
                if step_km - moved >= remain_km {
                    moved += remain_km;
                    u.route_idx += 1;
                    u.location = u.route[u.route_idx];
                    u.progress = 0.0;
                } else {
                    u.progress += ((step_km - moved) / seg_km) as f32;
                    moved = step_km;
                    break;
                }
            }
            if u.route_idx + 1 >= u.route.len() {
                u.location = *u.route.last().unwrap();
                u.progress = 0.0;
                match u.state {
                    UnitState::Moving | UnitState::Retreating => {
                        u.state = UnitState::Defending;
                        u.route.clear(); u.route_idx = 0;
                        if u.mission.is_none() { u.target = None; }
                        u.progress = 0.0;
                        arrived.push(u.id);
                    }
                    UnitState::Attacking => {
                        // hold at target, battle tick resolves
                    }
                    _ => {}
                }
            }
        }
        for _ in arrived { /* events are emitted by battle/capture logic */ }
    }

    /// Supply network: capital -> controlled provinces along road/rail/land and via controlled ports.
    /// Cut lines starve units (supply decays, then morale/strength slowly decay).
    pub fn tick_supply(&mut self, world: &World) {
        let supplied = self.supplied_provinces(world);
        let nprov = self.provinces.len();
        for (pid, p) in self.provinces.iter_mut().enumerate() {
            let ctrl_tech = self.countries.get(p.controller as usize).map(|c| c.tech_logistics as f32).unwrap_or(0.0);
            if supplied[pid] {
                p.supply = (p.supply + 22.0 + p.infra * 0.6 + ctrl_tech * 1.2
                    + p.highway as f32 * 1.2 + p.railway as f32 * 1.5 + p.canal as f32 * 1.8).min(100.0);
            } else {
                p.supply = (p.supply - 16.0).max(0.0);
            }
        }
        let unit_tech: HashMap<Cid, f32> = self.countries.iter().map(|c| (c.cid, c.tech_logistics as f32)).collect();
        for u in self.units.values_mut() {
            let pid = u.location as usize;
            if pid < nprov && supplied[pid] {
                let tl = unit_tech.get(&u.owner).copied().unwrap_or(0.0);
                u.supply = (u.supply + 20.0 + tl * 2.4).min(100.0);
            } else {
                u.supply = (u.supply - 14.0).max(0.0);
                if u.supply < 30.0 {
                    u.morale = (u.morale - 1.8).max(5.0);
                    u.strength = (u.strength - 0.8).max(4.0);
                }
            }
        }
    }

    /// Sensor fog: remember last-known enemy contacts for human viewers, then fade them out.
    pub fn update_contacts(&mut self, world: &World) {
        let viewers: Vec<Cid> = self.countries.iter().filter(|c| c.alive && !c.is_ai).map(|c| c.cid).collect();
        for viewer in viewers {
            let vis = self.visible_provinces(world, Some(viewer));
            let team = self.team(viewer);
            let seen: Vec<Contact> = self.units.values().filter_map(|u| {
                if team.contains(&u.owner) || !vis.contains(&u.location) { return None; }
                Some(Contact {
                    unit_id: u.id, owner: u.owner, kind: u.kind.clone(), pid: u.location,
                    last_seen_tick: self.tick, strength_est: (u.strength * 10.0).round() / 10.0, stale: false,
                })
            }).collect();
            let tick = self.tick;
            let map = self.contacts.entry(viewer).or_default();
            for c in seen {
                map.insert(c.unit_id, c);
            }
            map.retain(|id, c| {
                if c.last_seen_tick == tick {
                    if let Some(u) = self.units.get(id) {
                        if team.contains(&u.owner) { return false; }
                        if vis.contains(&u.location) {
                            c.pid = u.location; c.stale = false;
                            c.strength_est = (u.strength * 10.0).round() / 10.0;
                            return true;
                        }
                    }
                    return true;
                }
                let age = tick.saturating_sub(c.last_seen_tick);
                if age > CONTACT_TTL_TICKS { return false; }
                c.stale = age >= CONTACT_STALE_TICKS;
                true
            });
        }
        let viewer_ids: HashSet<Cid> = self.countries.iter().filter(|c| c.alive && !c.is_ai).map(|c| c.cid).collect();
        self.contacts.retain(|cid, _| viewer_ids.contains(cid));
    }

}
