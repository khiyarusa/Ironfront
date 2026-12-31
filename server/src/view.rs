use crate::model::*;
use crate::world::World;
use std::collections::{BTreeSet, HashMap, HashSet};

pub fn pair(a: Cid, b: Cid) -> (Cid, Cid) { if a <= b { (a, b) } else { (b, a) } }

impl GameState {
    pub fn are_allied(&self, a: Cid, b: Cid) -> bool {
        a == b || self.alliances.contains(&pair(a, b))
    }
    pub fn at_war(&self, a: Cid, b: Cid) -> bool {
        self.wars.contains(&pair(a, b))
    }
    pub fn team(&self, viewer: Cid) -> HashSet<Cid> {
        let mut t = HashSet::new();
        t.insert(viewer);
        for &(a, b) in &self.alliances {
            if a == viewer { t.insert(b); }
            if b == viewer { t.insert(a); }
        }
        t
    }

    /// Provinces currently seen by a player: owned/controlled by viewer or allies,
    /// plus land/road neighbours, plus provinces occupied by friendly units and their neighbours.
    pub fn visible_provinces(&self, world: &World, viewer: Option<Cid>) -> HashSet<Pid> {
        let mut vis = HashSet::new();
        let Some(v) = viewer else { return vis; };
        let team = self.team(v);
        let n = self.provinces.len();
        for pid in 0..n {
            let p = &self.provinces[pid];
            if team.contains(&p.owner) || team.contains(&p.controller) {
                vis.insert(pid as Pid);
                for &(nb, _) in world.land_adj[pid].iter().chain(world.road_adj[pid].iter()).chain(world.rail_adj[pid].iter()) {
                    vis.insert(nb as Pid);
                }
            }
        }
        for u in self.units.values() {
            if team.contains(&u.owner) {
                let pid = u.location as usize;
                vis.insert(u.location);
                if pid < n {
                    for &(nb, _) in world.land_adj[pid].iter().chain(world.road_adj[pid].iter()).chain(world.rail_adj[pid].iter()) {
                        vis.insert(nb as Pid);
                    }
                }
            }
        }
        vis
    }

    pub fn country_public(&self, cid: usize) -> CountryPublic {
        let c = &self.countries[cid];
        let mut owned = 0u32;
        let mut controlled = 0u32;
        for p in &self.provinces {
            if p.owner as usize == cid { owned += 1; }
            if p.controller as usize == cid { controlled += 1; }
        }
        let at_war = self.wars.iter().any(|&(a, b)| a as usize == cid || b as usize == cid);
        CountryPublic {
            cid: cid as Cid,
            alive: c.alive,
            is_ai: c.is_ai,
            username: c.username.clone(),
            score: (c.score * 100.0).round() / 100.0,
            provinces: owned,
            controlled,
            at_war,
            ai_personality: c.ai_personality.clone(),
            tech_industry: c.tech_industry,
            tech_arms: c.tech_arms,
            tech_logistics: c.tech_logistics,
            war_weariness: (c.war_weariness * 10.0).round() / 10.0,
            refugees: (c.refugees * 10.0).round() / 10.0,
            medals: c.medals.clone(),
            capitals_taken: c.capitals_taken,
            battles_won: c.battles_won,
            nukes: c.nukes,
            war_economy: c.war_economy,
            grudges: c.grudges.clone(),
        }
    }

    pub fn ranking(&self) -> Vec<RankingRow> {
        let mut rows: Vec<RankingRow> = (0..self.countries.len()).map(|cid| {
            let cp = self.country_public(cid);
            RankingRow { cid: cp.cid, score: cp.score, provinces: cp.provinces, controlled: cp.controlled, alive: cp.alive, username: cp.username }
        }).collect();
        rows.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal).then(a.cid.cmp(&b.cid)));
        rows
    }

    pub fn snapshot(&self, world: &World, viewer: Option<Cid>, spectator: bool) -> PlayerView {
        let vis = self.visible_provinces(world, viewer);
        let mut units: Vec<UnitView> = self.units.values().filter_map(|u| {
            let team = viewer.map(|v| self.team(v)).unwrap_or_default();
            let friendly = viewer.map(|_v| team.contains(&u.owner)).unwrap_or(false);
            if spectator && viewer.is_none() { return None; }
            if !friendly && !vis.contains(&u.location) { return None; }
            Some(u.redacted(friendly))
        }).collect();
        units.sort_by_key(|u| u.id);
        // Fog never leaks hidden battles or hidden stack counts.
        let mut battles: Vec<Battle> = if spectator || viewer.is_none() {
            Vec::new()
        } else {
            self.battles.values().filter(|b| vis.contains(&b.pid)).cloned().collect()
        };
        battles.sort_by_key(|b| b.pid);
        let countries: Vec<CountryPublic> = (0..self.countries.len()).map(|c| self.country_public(c)).collect();
        let resources = viewer.and_then(|v| self.countries.get(v as usize)).map(|c| CountryResources {
            money: (c.money * 100.0).round() / 100.0,
            oil: (c.oil * 100.0).round() / 100.0,
            food: (c.food * 100.0).round() / 100.0,
            manpower: (c.manpower * 100.0).round() / 100.0,
        });
        let queues = viewer.and_then(|v| self.countries.get(v as usize)).map(|c| c.queues.clone()).unwrap_or_default();
        let events: Vec<GameEvent> = self.events.iter().rev().take(60).cloned().collect::<Vec<_>>().into_iter().rev().collect();
        let visible_unit_ids: HashSet<u64> = units.iter().map(|u| u.id).collect();
        let mut contacts: Vec<Contact> = if spectator || viewer.is_none() {
            Vec::new()
        } else {
            self.contacts.get(&viewer.unwrap())
                .map(|m| m.values().filter(|c| !visible_unit_ids.contains(&c.unit_id)).cloned().collect())
                .unwrap_or_default()
        };
        contacts.sort_by_key(|c| c.unit_id);
        let mut armies: Vec<Army> = viewer.map(|v| {
            let mut a: Vec<Army> = self.armies.values().filter(|a| a.owner == v).cloned().collect();
            a.sort_by_key(|a| a.id);
            a
        }).unwrap_or_default();
        let mut plans: Vec<BattlePlan> = viewer.map(|v| {
            let mut p: Vec<BattlePlan> = self.plans.values().filter(|p| p.owner == v).cloned().collect();
            p.sort_by_key(|p| p.id);
            p
        }).unwrap_or_default();
        let chat: Vec<ChatMessage> = self.chat.iter().filter(|m| match &viewer {
            None => m.channel == "world",
            Some(v) => match m.channel.as_str() {
                "world" => true,
                "alliance" => m.from == *v || self.are_allied(m.from, *v),
                "private" => m.from == *v || m.to == Some(*v),
                _ => false,
            },
        }).rev().take(60).cloned().collect::<Vec<_>>().into_iter().rev().collect();
        let mut pending_orders: Vec<PendingOrder> = viewer.map(|v| {
            let mut p: Vec<PendingOrder> = self.pending_orders.iter().filter(|p| p.actor == v).cloned().collect();
            p.sort_by_key(|p| p.id);
            p
        }).unwrap_or_default();
        pending_orders.sort_by_key(|p| p.id);
        let intel_reports: Vec<IntelReport> = viewer.map(|v| {
            let mut r: Vec<IntelReport> = self.intel_reports.iter().filter(|r| r.owner == v).cloned().collect();
            r.sort_by_key(|r| r.id);
            r
        }).unwrap_or_default();
        let frontlines = self.compute_frontlines(world, viewer);
        let strikes = self.visible_strikes(world, viewer);
        let straits = self.strait_status(world, viewer);
        let mut pockets: Vec<Pocket> = if spectator || viewer.is_none() {
            Vec::new()
        } else {
            let v = viewer.unwrap();
            let team = self.team(v);
            self.pockets.iter().filter(|p| team.contains(&p.cid) || p.pids.iter().any(|pid| vis.contains(pid))).cloned().collect()
        };
        pockets.sort_by_key(|p| (p.cid, p.id));
        armies.sort_by_key(|a| a.id);
        plans.sort_by_key(|p| p.id);
        PlayerView {
            spectator: spectator || viewer.is_none(),
            your_country: viewer,
            tick: self.tick,
            seq: self.seq,
            speed: self.speed,
            finished: self.finished,
            ranking: self.ranking(),
            countries,
            provinces: self.provinces.clone(),
            units,
            battles,
            wars: self.wars.iter().map(|&(a, b)| [a, b]).collect(),
            alliances: self.alliances.iter().map(|&(a, b)| [a, b]).collect(),
            sanctions: self.sanctions.iter().map(|&(a, b)| [a, b]).collect(),
            peace_offers: self.peace_offers.iter().map(|o| PeaceOfferView {
                id: o.id, from: o.from, to: o.to, take: o.take.clone(),
                reparations: o.reparations, demilitarized: o.demilitarized.clone(), guarantees: o.guarantees.clone(),
            }).collect(),
            alliance_offers: self.alliance_offers.iter().map(|o| AllianceOfferView { id: o.id, from: o.from, to: o.to }).collect(),
            resources,
            queues,
            events,
            trade_routes: self.trade_routes.clone(),
            contacts,
            armies,
            plans,
            frontlines,
            pockets,
            strikes,
            straits,
            oil_price: (self.oil_price * 100.0).round() / 100.0,
            world_tension: (self.world_tension * 10.0).round() / 10.0,
            world_events: self.world_events.clone(),
            chat,
            pending_orders,
            coalitions: self.coalitions.clone(),
            intel_reports,
            food_price: (self.food_price * 100.0).round() / 100.0,
            goods_price: (self.goods_price * 100.0).round() / 100.0,
        }
    }
}

impl Unit {
    pub fn redacted(&self, friendly: bool) -> UnitView {
        UnitView {
            id: self.id,
            owner: self.owner,
            kind: self.kind.clone(),
            strength: (self.strength * 10.0).round() / 10.0,
            morale: (self.morale * 10.0).round() / 10.0,
            supply: (self.supply * 10.0).round() / 10.0,
            location: self.location,
            route: if friendly { self.route.clone() } else { Vec::new() },
            route_idx: if friendly { self.route_idx } else { 0 },
            progress: if friendly { self.progress } else { 0.0 },
            state: self.state.clone(),
            target: if friendly { self.target } else { None },
            stance: self.stance.clone(),
            mission: if friendly { self.mission.clone() } else { None },
            xp: (self.xp * 10.0).round() / 10.0,
            general: if friendly { self.general.clone() } else { String::new() },
        }
    }
}

/// Compute minimal ops turning `old` into `new` (same viewer).
pub fn diff_views(old: &PlayerView, new: &PlayerView) -> Vec<DeltaOp> {
    let mut ops = Vec::new();
    if old.resources != new.resources {
        if let (Some(c), Some(r)) = (new.your_country, &new.resources) {
            ops.push(DeltaOp::SetResources { country: c, resources: r.clone() });
        }
    }
    for (pid, (a, b)) in old.provinces.iter().zip(new.provinces.iter()).enumerate() {
        if a != b { ops.push(DeltaOp::SetProvince { pid: pid as Pid, province: b.clone() }); }
    }
    let old_units: HashMap<u64, &UnitView> = old.units.iter().map(|u| (u.id, u)).collect();
    let new_units: HashMap<u64, &UnitView> = new.units.iter().map(|u| (u.id, u)).collect();
    let mut ids: BTreeSet<u64> = old_units.keys().chain(new_units.keys()).copied().collect();
    for id in ids.drain_filter_placeholder() {
        match (old_units.get(&id), new_units.get(&id)) {
            (Some(a), Some(b)) if *a == *b => {}
            (_, Some(b)) => ops.push(DeltaOp::UpsertUnit { unit: (*b).clone() }),
            (Some(_), None) => ops.push(DeltaOp::RemoveUnit { unit_id: id }),
            (None, None) => {}
        }
    }
    let old_battles: HashMap<Pid, &Battle> = old.battles.iter().map(|b| (b.pid, b)).collect();
    let new_battles: HashMap<Pid, &Battle> = new.battles.iter().map(|b| (b.pid, b)).collect();
    let mut bpids: BTreeSet<Pid> = old_battles.keys().chain(new_battles.keys()).copied().collect();
    for pid in bpids.drain_filter_placeholder() {
        if old_battles.get(&pid) != new_battles.get(&pid) {
            ops.push(DeltaOp::SetBattle { pid, battle: new_battles.get(&pid).map(|b| (*b).clone()) });
        }
    }
    if old.wars != new.wars || old.alliances != new.alliances || old.sanctions != new.sanctions
        || old.peace_offers != new.peace_offers || old.alliance_offers != new.alliance_offers {
        ops.push(DeltaOp::SetDiplomacy {
            wars: new.wars.clone(), alliances: new.alliances.clone(), sanctions: new.sanctions.clone(),
            peace_offers: new.peace_offers.clone(), alliance_offers: new.alliance_offers.clone(),
        });
    }
    if old.queues != new.queues {
        ops.push(DeltaOp::SetQueues { queues: new.queues.clone() });
    }
    let old_max_event = old.events.last().map(|e| e.id).unwrap_or(0);
    for e in &new.events {
        if e.id > old_max_event {
            ops.push(DeltaOp::AddEvent { event: e.clone() });
        }
    }
    for (a, b) in old.countries.iter().zip(new.countries.iter()) {
        if a != b { ops.push(DeltaOp::SetCountry { country: b.clone() }); }
    }
    if old.ranking != new.ranking { ops.push(DeltaOp::SetRanking { ranking: new.ranking.clone() }); }
    if old.trade_routes != new.trade_routes { ops.push(DeltaOp::SetTradeRoutes { routes: new.trade_routes.clone() }); }
    if old.contacts != new.contacts { ops.push(DeltaOp::SetContacts { contacts: new.contacts.clone() }); }
    if old.armies != new.armies { ops.push(DeltaOp::SetArmies { armies: new.armies.clone() }); }
    if old.plans != new.plans { ops.push(DeltaOp::SetPlans { plans: new.plans.clone() }); }
    if old.frontlines != new.frontlines { ops.push(DeltaOp::SetFrontlines { frontlines: new.frontlines.clone() }); }
    if old.pockets != new.pockets { ops.push(DeltaOp::SetPockets { pockets: new.pockets.clone() }); }
    if old.strikes != new.strikes { ops.push(DeltaOp::SetStrikes { strikes: new.strikes.clone() }); }
    if old.straits != new.straits { ops.push(DeltaOp::SetStraits { straits: new.straits.clone() }); }
    if old.oil_price != new.oil_price || old.world_tension != new.world_tension
        || old.food_price != new.food_price || old.goods_price != new.goods_price {
        ops.push(DeltaOp::SetMarket {
            oil_price: new.oil_price, world_tension: new.world_tension,
            food_price: new.food_price, goods_price: new.goods_price,
        });
    }
    if old.world_events != new.world_events { ops.push(DeltaOp::SetWorldEvents { events: new.world_events.clone() }); }
    if old.chat != new.chat { ops.push(DeltaOp::SetChat { chat: new.chat.clone() }); }
    if old.pending_orders != new.pending_orders { ops.push(DeltaOp::SetPendingOrders { pending: new.pending_orders.clone() }); }
    if old.coalitions != new.coalitions { ops.push(DeltaOp::SetCoalitions { coalitions: new.coalitions.clone() }); }
    if old.intel_reports != new.intel_reports { ops.push(DeltaOp::SetIntelReports { reports: new.intel_reports.clone() }); }
    if old.finished != new.finished { ops.push(DeltaOp::SetFinished { finished: new.finished }); }
    ops
}

/// Small helper trait to avoid unstable drain_filter: returns collected sorted keys.
trait DrainAll<T> { fn drain_filter_placeholder(&mut self) -> Vec<T>; }
impl<T: Ord + Copy> DrainAll<T> for BTreeSet<T> {
    fn drain_filter_placeholder(&mut self) -> Vec<T> { self.iter().copied().collect() }
}

pub fn apply_delta(view: &mut PlayerView, delta: &StateDelta) {
    for op in &delta.ops {
        match op {
            DeltaOp::SetResources { resources, .. } => view.resources = Some(resources.clone()),
            DeltaOp::SetProvince { pid, province } => {
                if let Some(slot) = view.provinces.get_mut(*pid as usize) { *slot = province.clone(); }
            }
            DeltaOp::UpsertUnit { unit } => {
                if let Some(e) = view.units.iter_mut().find(|u| u.id == unit.id) { *e = unit.clone(); }
                else { view.units.push(unit.clone()); view.units.sort_by_key(|u| u.id); }
            }
            DeltaOp::RemoveUnit { unit_id } => view.units.retain(|u| u.id != *unit_id),
            DeltaOp::SetBattle { pid, battle } => {
                view.battles.retain(|b| b.pid != *pid);
                if let Some(b) = battle { view.battles.push(b.clone()); view.battles.sort_by_key(|b| b.pid); }
            }
            DeltaOp::SetDiplomacy { wars, alliances, sanctions, peace_offers, alliance_offers } => {
                view.wars = wars.clone();
                view.alliances = alliances.clone();
                view.sanctions = sanctions.clone();
                view.peace_offers = peace_offers.clone();
                view.alliance_offers = alliance_offers.clone();
            }
            DeltaOp::SetQueues { queues } => view.queues = queues.clone(),
            DeltaOp::AddEvent { event } => {
                if !view.events.iter().any(|e| e.id == event.id) { view.events.push(event.clone()); }
                let len = view.events.len();
                if len > 60 { view.events.drain(0..len - 60); }
            }
            DeltaOp::SetCountry { country } => {
                if let Some(slot) = view.countries.get_mut(country.cid as usize) { *slot = country.clone(); }
            }
            DeltaOp::SetRanking { ranking } => view.ranking = ranking.clone(),
            DeltaOp::SetTradeRoutes { routes } => view.trade_routes = routes.clone(),
            DeltaOp::SetContacts { contacts } => view.contacts = contacts.clone(),
            DeltaOp::SetArmies { armies } => view.armies = armies.clone(),
            DeltaOp::SetPlans { plans } => view.plans = plans.clone(),
            DeltaOp::SetFrontlines { frontlines } => view.frontlines = frontlines.clone(),
            DeltaOp::SetPockets { pockets } => view.pockets = pockets.clone(),
            DeltaOp::SetStrikes { strikes } => view.strikes = strikes.clone(),
            DeltaOp::SetStraits { straits } => view.straits = straits.clone(),
            DeltaOp::SetMarket { oil_price, world_tension, food_price, goods_price } => {
                view.oil_price = *oil_price; view.world_tension = *world_tension;
                view.food_price = *food_price; view.goods_price = *goods_price;
            }
            DeltaOp::SetWorldEvents { events } => view.world_events = events.clone(),
            DeltaOp::SetChat { chat } => view.chat = chat.clone(),
            DeltaOp::SetPendingOrders { pending } => view.pending_orders = pending.clone(),
            DeltaOp::SetCoalitions { coalitions } => view.coalitions = coalitions.clone(),
            DeltaOp::SetIntelReports { reports } => view.intel_reports = reports.clone(),
            DeltaOp::SetFinished { finished } => view.finished = *finished,
        }
    }
    view.seq = delta.seq;
    view.tick = delta.tick;
}
