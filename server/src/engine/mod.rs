use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

pub type OrderResult = Result<String, String>;

const CONTACT_STALE_TICKS: u64 = 8;
const CONTACT_TTL_TICKS: u64 = 24;
const STANCES: [&str; 5] = ["hold", "advance", "push", "fallback", "reserve"];
const PLAN_KINDS: [&str; 6] = ["offensive", "fallback", "encircle", "hold", "invasion", "air_zone"];

pub fn weather_move_factor(w: &str) -> f32 {
    match w { "rain" => 0.82, "snow" => 0.62, "storm" => 0.55, "sandstorm" => 0.68, "heat" => 0.88, "mud" => 0.58, _ => 1.0 }
}
pub fn weather_defense_mult(w: &str) -> f32 {
    match w { "rain" => 1.08, "snow" => 1.12, "storm" => 1.15, "sandstorm" => 0.95, "heat" => 0.98, "mud" => 1.05, _ => 1.0 }
}
pub fn weather_attack_mult(w: &str) -> f32 {
    match w { "rain" => 0.93, "snow" => 0.84, "storm" => 0.80, "sandstorm" => 0.84, "heat" => 0.94, "mud" => 0.86, _ => 1.0 }
}
fn weather_for(seed: u64, tick: u64, pid: usize, terrain: &str) -> String {
    let h = stable_hash(seed ^ 0xAE7, tick / 8, pid as u64);
    let opts: [&str; 3] = match terrain {
        "mountain" | "tundra" => ["clear", "snow", "storm"],
        "desert" | "plateau" => ["clear", "heat", "sandstorm"],
        "jungle" | "forest" | "delta" => ["clear", "rain", "storm"],
        "marsh" => ["clear", "rain", "mud"],
        _ => ["clear", "rain", "mud"],
    };
    opts[(h % 3) as usize].to_string()
}

pub fn stable_hash(a: u64, b: u64, c: u64) -> u64 {
    let mut x = a ^ b.wrapping_mul(0x9E3779B97F4A7C15) ^ c.wrapping_mul(0xBF58476D1CE4E5B9);
    x ^= x >> 30; x = x.wrapping_mul(0xBF58476D1CE4E5B9);
    x ^= x >> 27; x = x.wrapping_mul(0x94D049BB133111EB);
    x ^ (x >> 31)
}

fn ai_personality_for(seed: u64, cid: usize) -> String {
    let kinds = ["defensive", "trader", "expansionist", "opportunist"];
    kinds[(stable_hash(seed, cid as u64, 4242) % 4) as usize].to_string()
}

/// Contract helper (doc 13): requires/ensures guarded checks.
pub fn ensure(cond: bool, reason: &str) -> Result<(), String> {
    if cond { Ok(()) } else { Err(reason.to_string()) }
}

pub fn building_spec(building: &str) -> Option<(f64, u32)> {
    match building {
        "factory" => Some((480.0, 6)),
        "infrastructure" => Some((320.0, 5)),
        "fortification" => Some((360.0, 5)),
        "port" => Some((420.0, 6)),
        "airbase" => Some((520.0, 7)),
        "airdefense" => Some((390.0, 6)),
        "refinery" => Some((560.0, 7)),
        "farm" => Some((260.0, 4)),
        "recruitment" => Some((340.0, 5)),
        "highway" => Some((380.0, 5)),
        "railway" => Some((440.0, 6)),
        "bridge" => Some((300.0, 5)),
        "canal" => Some((520.0, 7)),
        "shipyard" => Some((700.0, 9)),
        _ => None,
    }
}

fn kind_from_queue(kind: &str) -> Option<UnitKind> {
    match kind {
        "recruit_infantry" => Some(UnitKind::Infantry),
        "recruit_armor" => Some(UnitKind::Armor),
        "recruit_artillery" => Some(UnitKind::Artillery),
        "recruit_air" => Some(UnitKind::Air),
        "recruit_navy" => Some(UnitKind::Navy),
        "recruit_missile" => Some(UnitKind::Missile),
        "recruit_special" => Some(UnitKind::Special),
        _ => None,
    }
}

pub fn initial_country_resources(world: &World, cid: usize) -> CountryResources {
    let c = &world.meta.countries[cid];
    let money = ((c.gdp / 120.0).clamp(250.0, 25000.0) + c.pop / 1_000_000.0).round();
    let oil = (c.res.oil * 18.0 + 80.0).round();
    let food = (c.res.food * 18.0 + 80.0).round();
    let manpower = (c.pop / 900.0 + 500.0).round();
    CountryResources { money, oil, food, manpower }
}

pub fn initialize_game(
    world: &World,
    kind: &str,
    speed: f32,
    seed: u64,
    picks: &[(Cid, String, String)],
) -> GameState {
    let nprov = world.province_count();
    let ncountry = world.country_count();
    let mut provinces = Vec::with_capacity(nprov);
    for p in &world.meta.provinces {
        provinces.push(ProvinceState {
            owner: p.c as Cid,
            controller: p.c as Cid,
            control: 100.0,
            resistance: 0.0,
            infra: p.infra.max(1.0) as f32,
            defense: p.defense.max(1.0) as f32,
            industry: p.industry.max(0.0) as f32,
            fort: 0, factory: 0, farm: 0, refinery: 0,
            port: p.port.clamp(0, 5) as u8,
            airbase: p.air.clamp(0, 5) as u8,
            airdefense: if p.air > 0 { p.air.clamp(1, 3) as u8 } else { 0 },
            recruitment: 0,
            supply: 100.0,
            collaboration: 0.0,
            weather: weather_for(seed, 0, provinces.len(), &p.terrain),
            demilitarized: false,
            devastated: false,
            highway: 0, railway: 0, bridge: 0, canal: 0, shipyard: 0,
        });
    }
    let pick_map: HashMap<Cid, (&String, &String)> = picks.iter().map(|(c, u, n)| (*c, (u, n))).collect();
    let mut countries = Vec::with_capacity(ncountry);
    for (cid, c) in world.meta.countries.iter().enumerate() {
        let r = initial_country_resources(world, cid);
        let alive = !world.country_provinces(cid).is_empty();
        let (uid, uname) = match pick_map.get(&(cid as Cid)) {
            Some((u, n)) => (Some((*u).clone()), Some((*n).clone())),
            None => (None, None),
        };
        let is_picked = uid.is_some();
        countries.push(CountryState {
            cid: cid as Cid,
            alive,
            is_ai: uid.is_none(),
            user_id: uid,
            username: uname,
            money: r.money,
            oil: r.oil,
            food: r.food,
            manpower: r.manpower,
            score: 0.0,
            queues: Vec::new(),
            sanctioned_by: Vec::new(),
            ai_personality: if is_picked { "player".to_string() } else { ai_personality_for(seed, cid) },
            tech_industry: 0, tech_arms: 0, tech_logistics: 0,
            war_weariness: 0.0, refugees: 0.0, last_active_tick: 0,
            medals: Vec::new(), capitals_taken: 0, battles_won: 0, nukes: 0, war_economy: false,
            grudges: Vec::new(),
        });
        let _ = c;
    }
    let mut st = GameState {
        seed,
        tick: 0,
        seq: 0,
        speed,
        kind: kind.to_string(),
        next_unit_id: 1,
        next_event_id: 1,
        next_offer_id: 1,
        next_queue_id: 1,
        provinces,
        countries,
        units: HashMap::new(),
        battles: HashMap::new(),
        wars: BTreeSet::new(),
        alliances: BTreeSet::new(),
        sanctions: BTreeSet::new(),
        peace_offers: Vec::new(),
        alliance_offers: Vec::new(),
        events: Vec::new(),
        trade_routes: Vec::new(),
        finished: false,
        order_log: Vec::new(),
        rng_counter: 0,
        contacts: HashMap::new(),
        armies: HashMap::new(),
        plans: HashMap::new(),
        pockets: Vec::new(),
        next_army_id: 1,
        next_plan_id: 1,
        strikes: Vec::new(),
        next_strike_id: 1,
        oil_price: 60.0,
        world_tension: 15.0,
        world_events: Vec::new(),
        closed_straits: Vec::new(),
        chat: Vec::new(),
        next_chat_id: 1,
        pending_orders: Vec::new(),
        next_pending_id: 1,
        anomalies: Vec::new(),
        next_anomaly_id: 1,
        order_tick: HashMap::new(),
        invalid_tick: HashMap::new(),
        coalitions: Vec::new(),
        season_history: Vec::new(),
        guarantees: Vec::new(),
        intel_reports: Vec::new(),
        next_intel_id: 1,
        food_price: 20.0,
        goods_price: 30.0,
        initial_picks: picks.to_vec(),
    };
    // Starting defending units for every country (AI garrisons for the slice).
    for cid in 0..ncountry {
        if !st.countries[cid].alive { continue; }
        let tier = world.meta.countries[cid].tier;
        let military = world.meta.countries[cid].military;
        let prows: Vec<usize> = world.country_provinces(cid).to_vec();
        let cap = world.meta.countries[cid].capital
            .filter(|c| *c < nprov)
            .unwrap_or(prows[0]);
        st.spawn_unit(cid as Cid, UnitKind::Infantry, cap as Pid, 100.0);
        if military >= 25 { st.spawn_unit(cid as Cid, UnitKind::Artillery, cap as Pid, 95.0); }
        if military >= 55 { st.spawn_unit(cid as Cid, UnitKind::Armor, cap as Pid, 100.0); }
        let extra = if tier <= 1 { 4 } else if tier == 2 { 3 } else if tier == 3 { 2 } else { 1 };
        let mut added = 0;
        for &pid in prows.iter().filter(|p| **p != cap).take(extra * 3) {
            if added >= extra { break; }
            if st.units.values().any(|u| u.location == pid as Pid && u.owner == cid as Cid) { continue; }
            st.spawn_unit(cid as Cid, if tier <= 2 && added == 0 { UnitKind::Armor } else { UnitKind::Infantry }, pid as Pid, 85.0);
            added += 1;
        }
        // Stage 05: major powers start with air wings, a navy at their main port and a missile battery.
        if tier <= 2 {
            if let Some(port) = prows.iter().copied().find(|&p| world.meta.provinces[p].port > 0 || !world.port_zones[p].is_empty()) {
                st.spawn_unit(cid as Cid, UnitKind::Navy, port as Pid, 96.0);
            }
            if let Some(ab) = prows.iter().copied().find(|&p| world.meta.provinces[p].air > 0 || p == cap) {
                st.spawn_unit(cid as Cid, UnitKind::Air, ab as Pid, 98.0);
            }
            st.spawn_unit(cid as Cid, UnitKind::Missile, cap as Pid, 95.0);
            if tier <= 1 {
                st.spawn_unit(cid as Cid, UnitKind::Special, cap as Pid, 99.0);
            }
        }
    }
    // Deterministic trade routes between major economies (capital <-> main port and peer ports).
    let mut ranked: Vec<(f64, usize)> = (0..ncountry).filter(|&c| !world.country_provinces(c).is_empty()).map(|c| (world.meta.countries[c].gdp, c)).collect();
    ranked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let main_port = |cid: usize| -> Option<usize> {
        world.country_provinces(cid).iter().copied()
            .filter(|&p| !world.port_zones[p].is_empty())
            .max_by(|&a, &b| world.meta.provinces[a].pop.partial_cmp(&world.meta.provinces[b].pop).unwrap_or(std::cmp::Ordering::Equal))
    };
    let top: Vec<usize> = ranked.iter().take(26).map(|&(_, c)| c).collect();
    let mut routes: Vec<TradeRoute> = Vec::new();
    for &cid in &top {
        let cap = match world.meta.countries[cid].capital { Some(c) => c, None => continue };
        if let Some(port) = main_port(cid) {
            if port != cap {
                routes.push(TradeRoute { from: cap as Pid, to: port as Pid, a: cid as Cid, b: cid as Cid, active: true, value: world.meta.countries[cid].gdp / 20000.0 });
            }
        }
    }
    for i in 0..top.len() {
        let a = top[i];
        let b = top[(i + 1) % top.len()];
        if a == b { continue; }
        if let (Some(pa), Some(pb)) = (main_port(a).or(world.meta.countries[a].capital), main_port(b).or(world.meta.countries[b].capital)) {
            routes.push(TradeRoute {
                from: pa as Pid, to: pb as Pid, a: a as Cid, b: b as Cid, active: true,
                value: (world.meta.countries[a].gdp.min(world.meta.countries[b].gdp)) / 30000.0,
            });
        }
    }
    st.trade_routes = routes;
    st.push_event(
        "world_started",
        "جهان شروع شد.",
        "The world is live.",
        None, None, 1,
    );
    st.recompute_scores(world);
    st.update_trade_routes();
    st.tick_supply(world);
    st.update_pockets(world);
    st.update_contacts(world);
    st
}


mod core;
mod air_naval;
mod movement;
mod ai;
mod battles;
mod world_events;
mod economy;
mod diplomacy;
mod orders;
mod orders_combat;
mod orders_diplomacy;
mod orders_special;
mod lifecycle;

#[derive(Debug, Clone)]
pub enum ScriptStep {
    Tick,
    Order(Cid, Order),
}

/// Deterministic replay harness used by tests/audit (doc 13).
pub fn replay_script(world: &World, kind: &str, speed: f32, seed: u64, picks: &[(Cid, String, String)], steps: &[ScriptStep]) -> GameState {
    let mut st = initialize_game(world, kind, speed, seed, picks);
    for step in steps {
        match step {
            ScriptStep::Tick => st.tick(world),
            ScriptStep::Order(cid, o) => { let _ = st.apply_order(world, *cid, o.clone()); }
        }
    }
    st
}

pub fn run_balance_sim(world: &World, seasons: u32, ticks: u32, base_seed: u64) -> BalanceReport {
    let mut tier_wins = vec![0u32; 6];
    let mut wars_sum = 0.0f64;
    let mut score_sum = 0.0f64;
    let mut hasher = Sha256::new();
    for s in 0..seasons {
        let seed = base_seed.wrapping_add(s as u64 * 1009);
        let mut st = initialize_game(world, "sim", 1.0, seed, &[]);
        for _ in 0..ticks { st.tick(world); }
        let ranking = st.ranking();
        if let Some(top) = ranking.first() {
            let tier = world.meta.countries.get(top.cid as usize).map(|c| c.tier).unwrap_or(1).clamp(1, 5) as usize;
            tier_wins[tier] += 1;
            score_sum += top.score;
        }
        wars_sum += st.wars.len() as f64;
        hasher.update(st.state_hash().as_bytes());
    }
    BalanceReport {
        seasons, ticks, tier_wins,
        avg_wars: (wars_sum / seasons.max(1) as f64 * 100.0).round() / 100.0,
        avg_top_score: (score_sum / seasons.max(1) as f64 * 100.0).round() / 100.0,
        determinism_hash: hex::encode(hasher.finalize()),
    }
}

#[cfg(test)]
mod tests;
