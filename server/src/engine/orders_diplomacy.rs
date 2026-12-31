use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use std::collections::BTreeSet;

impl GameState {
    pub(crate) fn apply_diplomacy_order(&mut self, world: &World, actor: Cid, order: Order) -> OrderResult {
        let aidx = actor as usize;
        let nprov = self.provinces.len();
        match order {
            Order::DeclareWar { target_country } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || tidx == aidx { return Err("invalid_target".into()); }
                if !self.countries[tidx].alive { return Err("invalid_target".into()); }
                if self.at_war(actor, target_country) { return Err("already_at_war".into()); }
                if self.are_allied(actor, target_country) { return Err("ally_target".into()); }
                if self.countries[aidx].money < 120.0 { return Err("insufficient_money".into()); }
                self.countries[aidx].money -= 120.0;
                let actor_team = self.team(actor);
                let mut target_team = self.team(target_country);
                let prot: Vec<Cid> = target_team.iter().copied().collect();
                for p in prot {
                    for g in self.guarantees.iter().filter(|g| g.protected == p) {
                        if g.guarantor != actor { target_team.insert(g.guarantor); }
                    }
                }
                let mut joined: Vec<Cid> = Vec::new();
                for &a in &actor_team {
                    for &t in &target_team {
                        if a == t { continue; }
                        let pr = pair(a, t);
                        if self.wars.insert(pr) { joined.push(t); }
                    }
                }
                self.wars.insert(pair(actor, target_country));
                self.peace_offers.retain(|o| !((o.from == actor && o.to == target_country) || (o.from == target_country && o.to == actor)));
                self.update_trade_routes();
                let a_fa = world.meta.countries[aidx].fa.clone();
                let t_fa = world.meta.countries[tidx].fa.clone();
                let a_en = world.meta.countries[aidx].name.clone();
                let t_en = world.meta.countries[tidx].name.clone();
                self.push_event("war_declared",
                    &format!("{a_fa} به {t_fa} جنگ اعلام کرد."),
                    &format!("{a_en} declared war on {t_en}."),
                    None, Some(actor), 3);
                let allies: Vec<Cid> = target_team.iter().copied().filter(|t| *t != target_country && *t != actor && joined.contains(t)).collect();
                for ally in allies {
                    let afa = world.meta.countries[ally as usize].fa.clone();
                    let aen = world.meta.countries[ally as usize].name.clone();
                    self.push_event("alliance_war_join",
                        &format!("{afa} وارد جنگ شد."),
                        &format!("{aen} joined the war."),
                        None, Some(ally), 2);
                }
                Ok("war_declared".into())
            }
            Order::ProposePeace { target_country, mut take } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || tidx == aidx { return Err("invalid_target".into()); }
                if !self.at_war(actor, target_country) { return Err("not_at_war".into()); }
                take.sort_unstable(); take.dedup();
                let team = self.team(actor);
                for &pid in &take {
                    let pidx = pid as usize;
                    if pidx >= nprov { return Err("no_such_province".into()); }
                    if self.provinces[pidx].owner != target_country { return Err("not_enemy_province".into()); }
                    if !team.contains(&self.provinces[pidx].controller) { return Err("not_occupied_by_you".into()); }
                }
                let id = self.next_offer_id; self.next_offer_id += 1;
                let ai_target = self.countries[tidx].is_ai;
                self.peace_offers.retain(|o| !(o.from == actor && o.to == target_country));
                self.peace_offers.push(PeaceOffer {
                    id, from: actor, to: target_country, take: take.clone(),
                    created_tick: self.tick,
                    ai_decide_tick: if ai_target { Some(self.tick + 4) } else { None },
                    reparations: 0.0, demilitarized: Vec::new(), guarantees: Vec::new(),
                });
                let a_fa = world.meta.countries[aidx].fa.clone();
                let t_fa = world.meta.countries[tidx].fa.clone();
                let a_en = world.meta.countries[aidx].name.clone();
                let t_en = world.meta.countries[tidx].name.clone();
                self.push_event("peace_offered",
                    &format!("{a_fa} به {t_fa} صلح پیشنهاد داد."),
                    &format!("{a_en} offered peace to {t_en}."),
                    None, Some(actor), 2);
                Ok("peace_offered".into())
            }
            Order::RespondPeace { from_country, accept } => {
                let fidx = from_country as usize;
                if fidx >= self.countries.len() { return Err("invalid_target".into()); }
                let offer = self.peace_offers.iter().find(|o| o.from == from_country && o.to == actor).cloned().ok_or("peace_offer_missing")?;
                self.peace_offers.retain(|o| o.id != offer.id);
                if accept {
                    self.apply_peace_full(world, offer.from, offer.to, &offer.take, offer.reparations, &offer.demilitarized, &offer.guarantees);
                    Ok("peace_accepted".into())
                } else {
                    let a_fa = world.meta.countries[aidx].fa.clone();
                    let a_en = world.meta.countries[aidx].name.clone();
                    self.push_event("peace_rejected",
                        &format!("{a_fa} صلح را رد کرد."),
                        &format!("{a_en} rejected peace."),
                        None, Some(actor), 2);
                    Ok("peace_rejected".into())
                }
            }
            Order::ProposeAlliance { target_country } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || tidx == aidx || !self.countries[tidx].alive { return Err("invalid_target".into()); }
                if self.are_allied(actor, target_country) { return Err("already_allied".into()); }
                if self.at_war(actor, target_country) { return Err("at_war_target".into()); }
                let id = self.next_offer_id; self.next_offer_id += 1;
                let ai_target = self.countries[tidx].is_ai;
                self.alliance_offers.retain(|o| !(o.from == actor && o.to == target_country));
                self.alliance_offers.push(AllianceOffer {
                    id, from: actor, to: target_country, created_tick: self.tick,
                    ai_decide_tick: if ai_target { Some(self.tick + 3) } else { None },
                });
                let a_fa = world.meta.countries[aidx].fa.clone();
                let t_fa = world.meta.countries[tidx].fa.clone();
                let a_en = world.meta.countries[aidx].name.clone();
                let t_en = world.meta.countries[tidx].name.clone();
                self.push_event("alliance_offered",
                    &format!("{a_fa} به {t_fa} اتحاد پیشنهاد داد."),
                    &format!("{a_en} offered alliance to {t_en}."),
                    None, Some(actor), 2);
                Ok("alliance_offered".into())
            }
            Order::RespondAlliance { from_country, accept } => {
                let fidx = from_country as usize;
                if fidx >= self.countries.len() { return Err("invalid_target".into()); }
                let offer = self.alliance_offers.iter().find(|o| o.from == from_country && o.to == actor).cloned().ok_or("alliance_offer_missing")?;
                self.alliance_offers.retain(|o| o.id != offer.id);
                if accept {
                    if self.at_war(actor, from_country) { return Err("at_war_target".into()); }
                    self.alliances.insert(pair(actor, from_country));
                    let a_fa = world.meta.countries[aidx].fa.clone();
                    let b_fa = world.meta.countries[fidx].fa.clone();
                    let a_en = world.meta.countries[aidx].name.clone();
                    let b_en = world.meta.countries[fidx].name.clone();
                    self.push_event("alliance_formed",
                        &format!("{a_fa} و {b_fa} متحد شدند."),
                        &format!("{a_en} and {b_en} allied."),
                        None, Some(actor), 2);
                    Ok("alliance_accepted".into())
                } else {
                    let a_fa = world.meta.countries[aidx].fa.clone();
                    let a_en = world.meta.countries[aidx].name.clone();
                    self.push_event("alliance_rejected",
                        &format!("{a_fa} اتحاد را نپذیرفت."),
                        &format!("{a_en} declined alliance."),
                        None, Some(actor), 1);
                    Ok("alliance_rejected".into())
                }
            }
            Order::Sanction { target_country } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || tidx == aidx || !self.countries[tidx].alive { return Err("invalid_target".into()); }
                if self.sanctions.contains(&pair(actor, target_country)) { return Err("already_sanctioned".into()); }
                self.sanctions.insert(pair(actor, target_country));
                if !self.countries[tidx].sanctioned_by.contains(&actor) { self.countries[tidx].sanctioned_by.push(actor); }
                self.update_trade_routes();
                let a_fa = world.meta.countries[aidx].fa.clone();
                let t_fa = world.meta.countries[tidx].fa.clone();
                let a_en = world.meta.countries[aidx].name.clone();
                let t_en = world.meta.countries[tidx].name.clone();
                self.push_event("sanction_imposed",
                    &format!("{a_fa} {t_fa} را تحریم کرد."),
                    &format!("{a_en} sanctioned {t_en}."),
                    None, Some(actor), 2);
                Ok("sanction_imposed".into())
            }
            Order::SetStance { army_id, stance } => {
                if !STANCES.contains(&stance.as_str()) { return Err("invalid_stance".into()); }
                let army_owner = self.armies.get(&army_id).map(|a| a.owner).ok_or("no_such_army")?;
                if army_owner != actor { return Err("not_your_army".into()); }
                let unit_ids = self.armies.get(&army_id).map(|a| a.unit_ids.clone()).unwrap_or_default();
                if let Some(a) = self.armies.get_mut(&army_id) { a.stance = stance.clone(); }
                for uid in unit_ids {
                    if let Some(u) = self.units.get_mut(&uid) { u.stance = stance.clone(); }
                }
                Ok(format!("stance:{stance}"))
            }
            Order::AssignFront { army_id, target_country } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || target_country == actor { return Err("invalid_target".into()); }
                if !self.countries[tidx].alive { return Err("invalid_target".into()); }
                if !self.at_war(actor, target_country) { return Err("not_at_war".into()); }
                let army_owner = self.armies.get(&army_id).map(|a| a.owner).ok_or("no_such_army")?;
                if army_owner != actor { return Err("not_your_army".into()); }
                if let Some(a) = self.armies.get_mut(&army_id) { a.front_country = Some(target_country); }
                Ok("front_assigned".into())
            }
            Order::PlanCreate { kind, target_country, army_id, targets, points, execute_tick } => {
                if !PLAN_KINDS.contains(&kind.as_str()) { return Err("invalid_plan_kind".into()); }
                if target_country as usize >= self.countries.len() { return Err("invalid_target".into()); }
                if target_country != actor && !self.countries[target_country as usize].alive { return Err("invalid_target".into()); }
                if points.len() > 64 { return Err("plan_too_large".into()); }
                for &[lon, lat] in &points {
                    if !lon.is_finite() || !lat.is_finite() || lon < -180.0 || lon > 180.0 || lat < -90.0 || lat > 90.0 {
                        return Err("invalid_point".into());
                    }
                }
                let mut clean_targets = targets;
                clean_targets.sort_unstable();
                clean_targets.dedup();
                for &t in &clean_targets {
                    if t as usize >= nprov { return Err("no_such_province".into()); }
                }
                let chosen_army = match army_id {
                    Some(aid) => {
                        let a = self.armies.get(&aid).ok_or("no_such_army")?;
                        if a.owner != actor { return Err("not_your_army".into()); }
                        Some(aid)
                    }
                    None => self.armies.values().filter(|a| a.owner == actor).min_by_key(|a| a.id).map(|a| a.id),
                };
                let pid = self.next_plan_id.max(1);
                self.next_plan_id = pid + 1;
                let plan = BattlePlan {
                    id: pid, owner: actor, army_id: chosen_army, target_country,
                    kind: kind.clone(), targets: clean_targets, points,
                    state: "planning".to_string(), planning: 0.0, progress: 0.0,
                    created_tick: self.tick, execute_tick, started_tick: None,
                };
                self.plans.insert(pid, plan.clone());
                if let Some(aid) = chosen_army {
                    if let Some(a) = self.armies.get_mut(&aid) { a.plan_id = Some(pid); }
                }
                let kind_fa = match kind.as_str() {
                    "offensive" => "حمله", "fallback" => "عقب‌نشینی", "encircle" => "محاصره",
                    "hold" => "دفاع", "invasion" => "پیاده‌سازی", _ => "پشتیبانی هوایی",
                };
                self.push_event("plan_created",
                    &format!("طرح {kind_fa} کشیده شد."),
                    &format!("{} plan drawn.", kind),
                    plan.targets.first().copied(), Some(actor), 2);
                Ok(format!("plan:{pid}"))
            }
            Order::PlanControl { plan_id, action, points, targets, execute_tick } => {
                let Some(mut plan) = self.plans.get(&plan_id).cloned() else { return Err("no_such_plan".into()); };
                if plan.owner != actor { return Err("not_your_plan".into()); }
                match action.as_str() {
                    "execute" | "resume" => {
                        if plan.state == "cancelled" || plan.state == "done" { return Err("plan_finished".into()); }
                        plan.state = "executing".to_string();
                        if plan.started_tick.is_none() { plan.started_tick = Some(self.tick); }
                        self.push_event("plan_executed",
                            &format!("طرح {} اجرا شد.", plan.kind),
                            &format!("{} plan executing.", plan.kind),
                            plan.targets.first().copied(), Some(actor), 2);
                        self.plans.insert(plan_id, plan);
                        Ok("plan_executed".into())
                    }
                    "pause" => {
                        if !matches!(plan.state.as_str(), "planning" | "executing") { return Err("plan_finished".into()); }
                        plan.state = "paused".to_string();
                        self.plans.insert(plan_id, plan);
                        Ok("plan_paused".into())
                    }
                    "cancel" => {
                        plan.state = "cancelled".to_string();
                        if let Some(aid) = plan.army_id {
                            if let Some(a) = self.armies.get_mut(&aid) { if a.plan_id == Some(plan_id) { a.plan_id = None; } }
                        }
                        self.plans.insert(plan_id, plan);
                        Ok("plan_cancelled".into())
                    }
                    "edit" => {
                        if matches!(plan.state.as_str(), "cancelled" | "done") { return Err("plan_finished".into()); }
                        if let Some(pts) = points {
                            if pts.len() > 64 { return Err("plan_too_large".into()); }
                            for &[lon, lat] in &pts {
                                if !lon.is_finite() || !lat.is_finite() || lon < -180.0 || lon > 180.0 || lat < -90.0 || lat > 90.0 {
                                    return Err("invalid_point".into());
                                }
                            }
                            plan.points = pts;
                        }
                        if let Some(mut ts) = targets {
                            ts.sort_unstable(); ts.dedup();
                            for &t in &ts { if t as usize >= nprov { return Err("no_such_province".into()); } }
                            plan.targets = ts;
                        }
                        if execute_tick.is_some() { plan.execute_tick = execute_tick; }
                        self.plans.insert(plan_id, plan);
                        Ok("plan_edited".into())
                    }
                    _ => Err("invalid_plan_action".into()),
                }
            }
            Order::CovertOp { unit_id, target, mission } => {
                if target as usize >= nprov { return Err("no_such_province".into()); }
                if !matches!(mission.as_str(), "recon" | "sabotage" | "unrest") { return Err("invalid_mission".into()); }
                let (from, is_special, supply) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    (u.location as usize, u.kind.is_special(), u.supply)
                };
                if !is_special { return Err("not_special".into()); }
                if supply < 20.0 { return Err("unit_tired".into()); }
                let ctrl = self.provinces[target as usize].controller;
                if ctrl == actor { return Err("friendly_target".into()); }
                if mission != "recon" && !self.at_war(actor, ctrl) { return Err("not_at_war".into()); }
                let pa = &world.meta.provinces[from];
                let pb = &world.meta.provinces[target as usize];
                if haversine((pa.lon, pa.lat), (pb.lon, pb.lat)) > 2600.0 { return Err("out_of_range".into()); }
                let cost = if mission == "recon" { 80.0 } else { 180.0 };
                if self.countries[aidx].money < cost { return Err("insufficient_money".into()); }
                self.countries[aidx].money = (self.countries[aidx].money - cost).max(0.0);
                if let Some(u) = self.units.get_mut(&unit_id) {
                    u.supply = (u.supply - 15.0).max(0.0);
                    u.xp = (u.xp + 5.0).min(100.0);
                }
                let tpid = target as usize;
                let tfa = world.meta.countries.get(ctrl as usize).map(|c| c.fa.clone()).unwrap_or_default();
                let ten = world.meta.countries.get(ctrl as usize).map(|c| c.name.clone()).unwrap_or_default();
                let id = self.next_intel_id.max(1); self.next_intel_id = id + 1;
                let (fa, en) = match mission.as_str() {
                    "recon" => {
                        let nprov = world.country_provinces(ctrl as usize).iter().filter(|&&p| self.provinces[p].controller == ctrl).count();
                        (format!("نیروی ویژه از {tfa}: {nprov} استان."), format!("Special recon on {ten}: {nprov} provinces."))
                    }
                    "sabotage" => {
                        let p = &mut self.provinces[tpid];
                        p.industry = (p.industry * 0.5).max(0.0);
                        p.defense = (p.defense * 0.6).max(0.0);
                        p.supply = (p.supply - 30.0).max(0.0);
                        self.add_strike(target, actor, "sabotage", 15.0, false);
                        let pfa = world.meta.provinces[tpid].fa.clone();
                        (format!("خرابکاری ویژه در {pfa}."), format!("Special sabotage in {}", world.meta.provinces[tpid].name))
                    }
                    _ => {
                        let p = &mut self.provinces[tpid];
                        p.resistance = (p.resistance + 25.0).min(100.0);
                        p.control = (p.control - 15.0).max(0.0);
                        let pfa = world.meta.provinces[tpid].fa.clone();
                        (format!("ناآرامی در {pfa}."), format!("Unrest fomented in {}", world.meta.provinces[tpid].name))
                    }
                };
                self.intel_reports.push(IntelReport { id, tick: self.tick, owner: actor, target: ctrl, mission: format!("special_{mission}"), target_pid: Some(target), text_fa: fa.clone(), text_en: en.clone() });
                if self.intel_reports.len() > 120 { let cut = self.intel_reports.len() - 120; self.intel_reports.drain(0..cut); }
                self.push_event("covert_op", &fa, &en, Some(target), Some(actor), 2);
                Ok(format!("covert:{mission}"))
            }
            Order::AmphibiousAssault { unit_id, target } => {
                if target as usize >= nprov { return Err("no_such_province".into()); }
                let (from, is_ground) = {
                    let u = self.units.get(&unit_id).ok_or("no_such_unit")?;
                    if u.owner != actor { return Err("not_your_unit".into()); }
                    (u.location as usize, u.kind.is_ground())
                };
                if !is_ground { return Err("not_ground_unit".into()); }
                let from_port = world.meta.provinces[from].port > 0 || !world.port_zones[from].is_empty();
                let to_port = world.meta.provinces[target as usize].port > 0 || !world.port_zones[target as usize].is_empty();
                if !from_port || !to_port { return Err("need_port".into()); }
                let ctrl = self.provinces[target as usize].controller;
                if self.team(actor).contains(&ctrl) { return Err("friendly_target".into()); }
                if !self.at_war(actor, ctrl) { return Err("not_at_war".into()); }
                let (path, km) = world.find_path(false, from, target as usize).ok_or("no_path")?;
                if path.len() < 2 { return Err("no_path".into()); }
                ensure(path.first() == Some(&from) && path.last() == Some(&(target as usize)), "path_invalid")?;
                let u = self.units.get_mut(&unit_id).unwrap();
                u.route = path.into_iter().map(|p| p as Pid).collect();
                u.route_idx = 0; u.progress = 0.0;
                u.state = UnitState::Attacking;
                u.target = Some(target);
                u.mission = Some("amphibious".to_string());
                u.strength = (u.strength * 0.92).max(10.0);
                u.morale = (u.morale * 0.90).max(10.0);
                u.supply = (u.supply - 20.0).max(0.0);
                let pfa = world.meta.provinces[target as usize].fa.clone();
                let pname = world.meta.provinces[target as usize].name.clone();
                self.push_event("amphibious_assault",
                    &format!("پیاده‌سازی در {pfa}."),
                    &format!("Amphibious landing at {pname}."),
                    Some(target), Some(actor), 3);
                Ok(format!("amphibious:{}km", km.round()))
            }
            Order::BreakAlliance { target_country } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || tidx == aidx || !self.countries[tidx].alive { return Err("invalid_target".into()); }
                let pr = pair(actor, target_country);
                if !self.alliances.contains(&pr) { return Err("not_allied".into()); }
                self.alliances.remove(&pr);
                if !self.countries[tidx].grudges.contains(&actor) { self.countries[tidx].grudges.push(actor); }
                let a_fa = world.meta.countries[aidx].fa.clone();
                let t_fa = world.meta.countries[tidx].fa.clone();
                let a_en = world.meta.countries[aidx].name.clone();
                let t_en = world.meta.countries[tidx].name.clone();
                self.push_event("alliance_broken",
                    &format!("{a_fa} اتحاد با {t_fa} را شکست."),
                    &format!("{a_en} broke the alliance with {t_en}."),
                    None, Some(actor), 2);
                Ok("alliance_broken".into())
            }
            Order::SetWarEconomy { enabled } => {
                let at_war = self.wars.iter().any(|&(a, b)| a == actor || b == actor);
                if enabled && !at_war { return Err("not_at_war".into()); }
                self.countries[aidx].war_economy = enabled;
                let a_fa = world.meta.countries[aidx].fa.clone();
                let a_en = world.meta.countries[aidx].name.clone();
                if enabled {
                    self.push_event("war_economy_on", &format!("اقتصاد جنگی {a_fa} روشن شد."), &format!("{a_en} switched to war economy."), None, Some(actor), 2);
                } else {
                    self.push_event("war_economy_off", &format!("اقتصاد جنگی {a_fa} خاموش شد."), &format!("{a_en} switched to normal economy."), None, Some(actor), 1);
                }
                Ok(format!("war_economy:{enabled}"))
            }
            Order::AssignGeneral { army_id, name } => {
                let army_owner = self.armies.get(&army_id).map(|a| a.owner).ok_or("no_such_army")?;
                if army_owner != actor { return Err("not_your_army".into()); }
                let name = name.trim().to_string();
                if name.is_empty() || name.chars().count() > 24 { return Err("invalid_general".into()); }
                let unit_ids = self.armies.get(&army_id).map(|a| a.unit_ids.clone()).unwrap_or_default();
                if let Some(a) = self.armies.get_mut(&army_id) { a.general = name.clone(); }
                for uid in unit_ids {
                    if let Some(u) = self.units.get_mut(&uid) { u.general = name.clone(); }
                }
                Ok(format!("general:{name}"))
            }
            Order::Spy { target_country, mission } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || target_country == actor || !self.countries[tidx].alive { return Err("invalid_target".into()); }
                let cost = match mission.as_str() { "recon" => 100.0, "sabotage" => 250.0, _ => return Err("invalid_mission".into()) };
                if self.countries[aidx].money < cost { return Err("insufficient_money".into()); }
                self.countries[aidx].money = (self.countries[aidx].money - cost).max(0.0);
                let tfa = world.meta.countries[tidx].fa.clone();
                let ten = world.meta.countries[tidx].name.clone();
                let id = self.next_intel_id.max(1);
                self.next_intel_id = id + 1;
                let (pid, fa, en) = if mission == "recon" {
                    let nprov = world.country_provinces(tidx).iter().filter(|&&p| self.provinces[p].controller == target_country).count();
                    let nunits = self.units.values().filter(|u| u.owner == target_country).count();
                    let cap = world.meta.countries[tidx].capital.filter(|&p| p < self.provinces.len()).map(|p| p as Pid);
                    (cap, format!("گزارش از {tfa}: {nprov} استان، {nunits} نیرو."), format!("Report on {ten}: {nprov} provinces, {nunits} units."))
                } else {
                    let target_pid = world.country_provinces(tidx).iter().copied()
                        .filter(|&p| self.provinces[p].controller == target_country)
                        .max_by(|&a, &b| self.provinces[a].industry.partial_cmp(&self.provinces[b].industry).unwrap_or(std::cmp::Ordering::Equal).then(b.cmp(&a)));
                    if let Some(pid) = target_pid {
                        let p = &mut self.provinces[pid];
                        p.industry = (p.industry * 0.6).max(0.0);
                        p.defense = (p.defense * 0.75).max(0.0);
                        p.supply = (p.supply - 25.0).max(0.0);
                        let pfa = world.meta.provinces[pid].fa.clone();
                        self.add_strike(pid as Pid, actor, "sabotage", 12.0, false);
                        (Some(pid as Pid), format!("خرابکاری در {pfa}."), format!("Sabotage in {}", world.meta.provinces[pid].name))
                    } else { (None, format!("خرابکاری در {tfa}."), format!("Sabotage in {ten}.")) }
                };
                self.intel_reports.push(IntelReport { id, tick: self.tick, owner: actor, target: target_country, mission: mission.clone(), target_pid: pid, text_fa: fa.clone(), text_en: en.clone() });
                if self.intel_reports.len() > 120 { let cut = self.intel_reports.len() - 120; self.intel_reports.drain(0..cut); }
                self.push_event("intel_report",
                    &format!("اطلاعات از {tfa}."),
                    &format!("Intel from {ten}."),
                    pid, Some(actor), 1);
                Ok(format!("spy:{mission}"))
            }
            Order::Nuclear { action, target } => {
                match action.as_str() {
                    "develop" => {
                        if self.countries[aidx].money < 2200.0 || self.countries[aidx].oil < 150.0 || self.countries[aidx].manpower < 200.0 {
                            return Err("nuclear_cost".into());
                        }
                        self.countries[aidx].money = (self.countries[aidx].money - 2200.0).max(0.0);
                        self.countries[aidx].oil = (self.countries[aidx].oil - 150.0).max(0.0);
                        self.countries[aidx].manpower = (self.countries[aidx].manpower - 200.0).max(0.0);
                        self.countries[aidx].nukes = self.countries[aidx].nukes.saturating_add(1);
                        self.world_tension = (self.world_tension + 18.0).min(100.0);
                        self.global_backlash(actor);
                        let cfa = world.meta.countries[aidx].fa.clone();
                        let cen = world.meta.countries[aidx].name.clone();
                        self.push_event("nuclear_developed",
                            &format!("{cfa} سلاح هسته‌ای ساخت."),
                            &format!("{cen} built a nuclear weapon."),
                            None, Some(actor), 3);
                        Ok("nuclear:developed".into())
                    }
                    "launch" => {
                        if self.countries[aidx].nukes == 0 { return Err("no_nukes".into()); }
                        let target = target.ok_or("invalid_target")?;
                        let tpid = target as usize;
                        if tpid >= nprov { return Err("no_such_province".into()); }
                        let ctrl = self.provinces[tpid].controller;
                        if self.team(actor).contains(&ctrl) { return Err("friendly_target".into()); }
                        if !self.at_war(actor, ctrl) { return Err("not_at_war".into()); }
                        self.countries[aidx].nukes = self.countries[aidx].nukes.saturating_sub(1);
                        let p = &mut self.provinces[tpid];
                        p.control = 0.0;
                        p.resistance = 100.0;
                        p.industry = 0.0;
                        p.defense = 0.0;
                        p.fort = 0;
                        p.factory = 0;
                        p.farm = 0;
                        p.refinery = 0;
                        p.port = 0;
                        p.airbase = 0;
                        p.airdefense = 0;
                        p.recruitment = 0;
                        p.supply = 0.0;
                        p.devastated = true;
                        self.add_strike(target, actor, "nuclear", 999.0, false);
                        self.world_tension = 100.0;
                        self.oil_price = (self.oil_price + 25.0).min(220.0);
                        self.global_backlash(actor);
                        let pfa = world.meta.provinces[tpid].fa.clone();
                        let pen = world.meta.provinces[tpid].name.clone();
                        self.push_event("nuclear_strike",
                            &format!("حمله هسته‌ای به {pfa}."),
                            &format!("Nuclear strike on {pen}."),
                            Some(target), Some(actor), 3);
                        Ok("nuclear:launched".into())
                    }
                    _ => Err("invalid_nuclear_action".into()),
                }
            }
            Order::ProposeTreaty { target_country, take, reparations, demilitarized, guarantees } => {
                let tidx = target_country as usize;
                if tidx >= self.countries.len() || tidx == aidx { return Err("invalid_target".into()); }
                if !self.at_war(actor, target_country) { return Err("not_at_war".into()); }
                let mut take = take;
                take.sort_unstable(); take.dedup();
                let team = self.team(actor);
                for &pid in &take {
                    let pidx = pid as usize;
                    if pidx >= nprov { return Err("no_such_province".into()); }
                    if self.provinces[pidx].owner != target_country { return Err("not_enemy_province".into()); }
                    if !team.contains(&self.provinces[pidx].controller) { return Err("not_occupied_by_you".into()); }
                }
                for &pid in &demilitarized {
                    if pid as usize >= nprov { return Err("no_such_province".into()); }
                }
                for &g in &guarantees {
                    if g as usize >= self.countries.len() || !self.countries[g as usize].alive || g == target_country || g == actor { return Err("invalid_target".into()); }
                }
                let id = self.next_offer_id; self.next_offer_id += 1;
                let ai_target = self.countries[tidx].is_ai;
                let reparations = reparations.max(0.0).min(10000.0);
                self.peace_offers.retain(|o| !(o.from == actor && o.to == target_country));
                self.peace_offers.push(PeaceOffer {
                    id, from: actor, to: target_country, take: take.clone(),
                    created_tick: self.tick,
                    ai_decide_tick: if ai_target { Some(self.tick + 4) } else { None },
                    reparations, demilitarized: demilitarized.clone(), guarantees: guarantees.clone(),
                });
                let a_fa = world.meta.countries[aidx].fa.clone();
                let t_fa = world.meta.countries[tidx].fa.clone();
                let a_en = world.meta.countries[aidx].name.clone();
                let t_en = world.meta.countries[tidx].name.clone();
                self.push_event("treaty_offered",
                    &format!("{a_fa} به {t_fa} پیمان پیشنهاد داد."),
                    &format!("{a_en} offered a treaty to {t_en}."),
                    None, Some(actor), 2);
                Ok("treaty_offered".into())
            }
            _ => Err("bad_order".into()),
        }
    }
}
