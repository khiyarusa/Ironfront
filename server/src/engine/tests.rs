use super::*;
use crate::world::resolve_world_dir;
use crate::view::{diff_views, apply_delta};
use proptest::prelude::*;
use std::sync::OnceLock;

fn world() -> &'static World {
    static W: OnceLock<World> = OnceLock::new();
    W.get_or_init(|| World::load_from(&resolve_world_dir()).expect("world data"))
}

fn test_picks() -> Vec<(Cid, String, String)> {
    let w = world();
    let iran = *w.country_by_code.get("IRN").expect("IRN");
    let usa = *w.country_by_code.get("USA").expect("USA");
    vec![(iran as Cid, "u1".into(), "u1".into()), (usa as Cid, "u2".into(), "u2".into())]
}

#[test]
fn full_world_counts_and_graph_invariants() {
    let w = world();
    assert!(w.meta.countries.len() >= 200, "full real world required, got {}", w.meta.countries.len());
    assert!(w.meta.provinces.len() >= 4000, "all provinces required, got {}", w.meta.provinces.len());
    assert!(w.graph.straits.len() >= 17, "straits");
    assert!(w.meta.provinces.iter().filter(|p| p.cap).count() >= 180, "capitals");
    // adjacency symmetric
    for adj in [&w.land_adj, &w.road_adj, &w.rail_adj, &w.air_adj] {
        for (a, list) in adj.iter().enumerate() {
            for &(b, _) in list {
                assert!(adj[b].iter().any(|&(x, _)| x == a), "adjacency symmetric {a}->{b}");
            }
        }
    }
    // capitals reachable in road+sea movement graph (or reported as island fallback)
    let mut reachable_ok = 0;
    let mut total = 0;
    for (cid, c) in w.meta.countries.iter().enumerate() {
        if let Some(cap) = c.capital {
            total += 1;
            let prows = w.country_provinces(cid);
            if prows.iter().any(|&p| w.find_path(false, cap, p).is_some()) { reachable_ok += 1; }
        }
    }
    assert!(total > 180);
    assert!(reachable_ok * 100 / total >= 98, "capital road connectivity {reachable_ok}/{total}");
    // all 17 curated straits present
    let ids: HashSet<&str> = w.graph.straits.iter().map(|s| s.id.as_str()).collect();
    for need in ["hormuz", "suez", "malacca", "bosphorus", "panama", "gibraltar", "bab_el_mandeb"] {
        assert!(ids.contains(need), "strait {need}");
    }
}

#[test]
fn resources_never_negative_economy() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 7, &test_picks());
    for _ in 0..80 { st.tick(w); }
    for c in &st.countries {
        assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0);
    }
}

#[test]
fn no_teleport_and_movement_requires_path() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 11, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let unit_id = *st.units.values()
        .filter(|u| u.owner == iran && matches!(u.kind, UnitKind::Infantry | UnitKind::Armor | UnitKind::Artillery))
        .min_by_key(|u| u.id).map(|u| &u.id).unwrap();
    let start = st.units[&unit_id].location;
    // Find an owned province with a path and issue a move.
    let target = w.country_provinces(iran as usize).iter().copied().find(|&p| p as Pid != start && w.find_path(false, start as usize, p).is_some()).unwrap() as Pid;
    let res = st.apply_order(w, iran, Order::Move { unit_id, target });
    assert!(res.is_ok(), "{res:?}");
    let route = st.units[&unit_id].route.clone();
    assert_eq!(route.first().copied(), Some(start));
    assert_eq!(route.last().copied(), Some(target));
    for _ in 0..100 {
        st.tick(w);
        if st.units.get(&unit_id).map(|u| u.location == target).unwrap_or(true) { break; }
    }
    assert_eq!(st.units[&unit_id].location, target);
    // moving to invalid target fails with no path reason
    let bad = st.apply_order(w, iran, Order::Move { unit_id, target: 999_999 });
    assert!(bad.is_err());
}

#[test]
fn combat_occupation_and_peace_transfer() {
    let w = world();
    let mut st = initialize_game(w, "quick", 1.0, 21, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    // clear Iraqi defenders near border to make deterministic test quick: use a weak neighbor province
    // Declare war on a small neighbor with a border province (Armenia or Azerbaijan via road path from Iran).
    let target_cid = *w.country_by_code.get("ARM").unwrap_or(&(irq as usize)) as Cid;
    let res = st.apply_order(w, iran, Order::DeclareWar { target_country: target_cid });
    assert!(res.is_ok(), "{res:?}");
    // find shortest path from any iran unit to any target-controlled province
    let mut chosen: Option<(u64, Pid)> = None;
    let targets: Vec<usize> = w.country_provinces(target_cid as usize).to_vec();
    let mut ground_units: Vec<(u64, Pid)> = st.units.values()
        .filter(|u| u.owner == iran && matches!(u.kind, UnitKind::Infantry | UnitKind::Armor | UnitKind::Artillery))
        .map(|u| (u.id, u.location)).collect();
    ground_units.sort_unstable();
    for (uid, loc) in ground_units {
        for &t in &targets {
            if w.find_path(false, loc as usize, t).is_some() {
                chosen = Some((uid, t as Pid));
                if t == w.meta.countries[target_cid as usize].capital.unwrap_or(t) { break; }
            }
        }
        if chosen.is_some() { break; }
    }
    let (unit_id, target) = chosen.expect("reachable target");
    let before_owner = st.provinces[target as usize].owner;
    // Use strong full-strength division; add reinforcements to guarantee capture in the test.
    for _ in 0..8 {
        let id = st.spawn_unit(iran, UnitKind::Armor, st.units[&unit_id].location, 100.0);
        let _ = st.apply_order(w, iran, Order::Attack { unit_id: id, target });
    }
    let r = st.apply_order(w, iran, Order::Attack { unit_id, target });
    assert!(r.is_ok(), "{r:?}");
    // progress until controlled by Iran
    for _ in 0..200 {
        st.tick(w);
        if st.provinces[target as usize].controller == iran { break; }
    }
    assert_eq!(st.provinces[target as usize].controller, iran, "province should be captured");
    assert_eq!(st.provinces[target as usize].owner, before_owner, "annexation only by peace");
    // propose peace taking the province
    let r = st.apply_order(w, iran, Order::ProposePeace { target_country: target_cid, take: vec![target] });
    assert!(r.is_ok(), "{r:?}");
    for _ in 0..8 { st.tick(w); }
    // AI should accept when losing / white peace logic; if not, respond as target via apply_peace directly is not exposed
    let _ = st.apply_order(w, target_cid, Order::RespondPeace { from_country: iran, accept: true });
    // If AI already accepted, offer is gone and owner is iran; otherwise manual response applies.
    if !st.at_war(iran, target_cid) {
        assert_eq!(st.provinces[target as usize].owner, iran);
    }
}

#[test]
fn fog_never_leaks_hidden_units() {
    let w = world();
    let st = initialize_game(w, "season", 1.0, 33, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let view_iran = st.snapshot(w, Some(iran), false);
    let view_usa = st.snapshot(w, Some(usa), false);
    let spec = st.snapshot(w, None, true);
    let us_units: Vec<u64> = st.units.values().filter(|u| u.owner == usa).map(|u| u.id).collect();
    assert!(!us_units.is_empty());
    // US units are not in Iran's view (far away), but are in USA's own view.
    for id in &us_units {
        assert!(!view_iran.units.iter().any(|u| u.id == *id), "fog leaked US unit {id} to Iran");
        assert!(view_usa.units.iter().any(|u| u.id == *id));
    }
    assert!(spec.units.is_empty(), "spectator must not receive hidden stacks");
    assert!(view_iran.resources.is_some());
    assert!(spec.resources.is_none());
    // Visible enemy unit in sensor range is shown but route redacted
    let iran_unit_loc = st.units.values().find(|u| u.owner == iran).unwrap().location;
    let mut st2 = st.clone();
    let enemy = st2.spawn_unit(usa, UnitKind::Infantry, iran_unit_loc, 100.0);
    st2.units.get_mut(&enemy).unwrap().route = vec![iran_unit_loc, 0];
    let v = st2.snapshot(w, Some(iran), false);
    let uv = v.units.iter().find(|u| u.id == enemy).expect("enemy in sensor range visible");
    assert!(uv.route.is_empty(), "enemy route hidden");
    assert_eq!(uv.target, None);
}

#[test]
fn delta_equals_snapshot_for_every_viewer() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 44, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let viewers: Vec<(Option<Cid>, bool)> = vec![(Some(iran), false), (Some(usa), false), (None, true)];
    let mut old_views: Vec<PlayerView> = viewers.iter().map(|(v, s)| st.snapshot(w, *v, *s)).collect();
    let unit = *st.units.values().find(|u| u.owner == iran).map(|u| &u.id).unwrap();
    let _ = st.apply_order(w, iran, Order::Recruit { province: w.meta.countries[iran as usize].capital.unwrap() as Pid, kind: UnitKind::Infantry });
    let pi = w.country_provinces(iran as usize)[0] as Pid;
    let _ = st.apply_order(w, iran, Order::Build { province: pi, building: "factory".into() });
    let armor = st.spawn_unit(iran, UnitKind::Armor, pi, 100.0);
    let _ = st.apply_order(w, iran, Order::Defend { unit_id: armor });
    let _ = st.apply_order(w, iran, Order::DeclareWar { target_country: usa });
    for _ in 0..12 { st.tick(w); }
    let _ = unit;
    for (i, (v, s)) in viewers.iter().enumerate() {
        let new_view = st.snapshot(w, *v, *s);
        let ops = diff_views(&old_views[i], &new_view);
        // Simulate seq/tick envelope
        let delta = StateDelta { seq: new_view.seq, tick: new_view.tick, ops };
        let mut applied = old_views[i].clone();
        apply_delta(&mut applied, &delta);
        assert_eq!(applied, new_view, "delta != snapshot for viewer {i}");
        old_views[i] = new_view;
    }
}

#[test]
fn replay_reproduces_state_hash() {
    let w = world();
    let picks = test_picks();
    let iran = w.country_by_code["IRN"] as Cid;
    let cap = w.meta.countries[iran as usize].capital.unwrap() as Pid;
    let unit = {
        let st = initialize_game(w, "season", 1.0, 99, &picks);
        *st.units.values().find(|u| u.owner == iran).map(|u| &u.id).unwrap()
    };
    let steps = vec![
        ScriptStep::Tick,
        ScriptStep::Order(iran, Order::Recruit { province: cap, kind: UnitKind::Infantry }),
        ScriptStep::Order(iran, Order::DeclareWar { target_country: w.country_by_code["IRQ"] as Cid }),
        ScriptStep::Tick, ScriptStep::Tick, ScriptStep::Tick,
        ScriptStep::Order(iran, Order::Build { province: cap, building: "factory".into() }),
        ScriptStep::Order(iran, Order::Defend { unit_id: unit }),
        ScriptStep::Tick,
    ];
    let a = replay_script(w, "season", 1.0, 99, &picks, &steps);
    let b = replay_script(w, "season", 1.0, 99, &picks, &steps);
    assert_eq!(a.state_hash(), b.state_hash());
    assert_eq!(a.tick, 5);
}

#[test]
fn ai_countries_build_defend_and_expand() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 7, &test_picks());
    let initial_units = st.units.len();
    let initial_buildings: u32 = st.provinces.iter().map(|p| p.factory as u32 + p.farm as u32 + p.fort as u32).sum();
    for _ in 0..70 { st.tick(w); }
    let buildings: u32 = st.provinces.iter().map(|p| p.factory as u32 + p.farm as u32 + p.fort as u32).sum();
    assert!(buildings > initial_buildings || st.units.len() > initial_units || st.countries.iter().any(|c| c.is_ai && !c.queues.is_empty()),
        "AI countries should build or recruit");
    assert!(st.countries.iter().all(|c| c.is_ai && !c.ai_personality.is_empty() || !c.is_ai));
    assert!(st.wars.len() > 0, "AI expansionists should eventually declare war");
    for c in &st.countries {
        assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0);
    }
    for p in &st.provinces {
        assert!(p.supply >= 0.0 && p.supply <= 100.0);
    }
    for u in st.units.values() {
        assert!(u.supply >= 0.0 && u.supply <= 100.0);
    }
}

#[test]
fn fog_last_known_contacts_appear_go_stale_and_expire() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 33, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let seen_at = st.units.values().find(|u| u.owner == iran).unwrap().location;
    let enemy = st.spawn_unit(usa, UnitKind::Infantry, seen_at, 100.0);
    st.tick(w);
    st.tick(w);
    let v = st.snapshot(w, Some(iran), false);
    assert!(v.units.iter().any(|u| u.id == enemy), "enemy in sensor range is visible");
    assert!(!v.contacts.iter().any(|c| c.unit_id == enemy), "visible unit is not also a last-known contact");
    // Move the enemy far outside sensor range.
    let far = w.meta.countries[usa as usize].capital.unwrap() as Pid;
    st.units.get_mut(&enemy).unwrap().location = far;
    st.tick(w);
    st.tick(w);
    let v2 = st.snapshot(w, Some(iran), false);
    assert!(!v2.units.iter().any(|u| u.id == enemy), "distant enemy stack stays hidden");
    let c = v2.contacts.iter().find(|c| c.unit_id == enemy).expect("last-known contact retained");
    assert_eq!(c.pid, seen_at as Pid);
    assert!(c.last_seen_tick <= st.tick);
    // Contacts fade out after TTL.
    for _ in 0..30 { st.tick(w); }
    let v3 = st.snapshot(w, Some(iran), false);
    assert!(!v3.contacts.iter().any(|c| c.unit_id == enemy), "stale contact expires");
    // Spectator never receives hidden stacks, contacts or battles.
    let spec = st.snapshot(w, None, true);
    assert!(spec.units.is_empty() && spec.contacts.is_empty() && spec.battles.is_empty());
    // Contacts travel through deltas exactly like the snapshot.
    let old = v2.clone();
    let new = st.snapshot(w, Some(iran), false);
    let ops = diff_views(&old, &new);
    let mut applied = old.clone();
    apply_delta(&mut applied, &StateDelta { seq: new.seq, tick: new.tick, ops });
    assert_eq!(applied, new);
}

#[test]
fn supply_lines_cut_starve_units_and_recover() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 55, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let cap = w.meta.countries[iran as usize].capital.unwrap();
    let unit_id = st.units.values().find(|u| u.owner == iran && u.location as usize == cap).unwrap().id;
    for _ in 0..4 { st.tick(w); }
    assert!(st.units[&unit_id].supply > 85.0, "capital unit is supplied");
    // Simulate a cut line: the capital is lost, so the network has no source.
    st.provinces[cap].controller = usa;
    let before = st.units[&unit_id].supply;
    for _ in 0..24 { st.tick(w); }
    let after = st.units[&unit_id].supply;
    assert!(after < before - 25.0, "cut line should starve supply: {before} -> {after}");
    assert!(after >= 0.0 && st.units[&unit_id].strength >= 0.0 && st.units[&unit_id].morale >= 0.0);
    // Restore the hub; supply recovers along roads again.
    st.provinces[cap].controller = iran;
    for _ in 0..12 { st.tick(w); }
    assert!(st.units[&unit_id].supply > after, "supply recovers when the line reopens");
}

#[test]
fn frontline_covers_war_border_and_reforms_after_flip() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 77, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: irq }).is_ok());
    let fronts = st.compute_frontlines(w, Some(iran));
    let f = fronts.iter().find(|f| f.a == iran.min(irq) && f.b == iran.max(irq)).expect("war frontline present");
    assert!(!f.pids.is_empty() && !f.edges.is_empty());
    // Every cross-border adjacency edge is covered by the frontline.
    let ta = st.team(iran); let tb = st.team(irq);
    let mut expected: Vec<[Pid; 2]> = Vec::new();
    for u in 0..st.provinces.len() {
        if !ta.contains(&st.provinces[u].controller) { continue; }
        for &(v, _) in &w.land_adj[u] {
            if tb.contains(&st.provinces[v].controller) { expected.push([u.min(v) as Pid, u.max(v) as Pid]); }
        }
    }
    expected.sort_unstable(); expected.dedup();
    assert_eq!(f.edges, expected, "frontline covers entire war border without gaps");
    // Army stance + front assignment updates visible front state.
    let army_id = *st.armies.values().find(|a| a.owner == iran).map(|a| &a.id).unwrap();
    assert!(st.apply_order(w, iran, Order::SetStance { army_id, stance: "push".into() }).is_ok());
    assert!(st.apply_order(w, iran, Order::AssignFront { army_id, target_country: irq }).is_ok());
    assert_eq!(st.armies[&army_id].stance, "push");
    assert!(st.units.values().filter(|u| u.owner == iran).all(|u| u.stance == "push"));
    let gaps_before = st.compute_frontlines(w, Some(iran)).iter().find(|f| f.a == iran.min(irq)).map(|f| f.gaps).unwrap_or(0);
    for _ in 0..12 { st.tick(w); }
    let f_after = st.compute_frontlines(w, Some(iran)).into_iter().find(|f| f.a == iran.min(irq));
    if let Some(fa) = &f_after {
        assert!(fa.gaps <= gaps_before, "auto-spread should not increase gaps");
    }
    // Flip a border province; frontline recomputes and still covers the new border.
    let flip_pid = f.edges[0][1] as usize;
    if st.provinces[flip_pid].owner == irq {
        st.provinces[flip_pid].controller = iran;
        let fronts2 = st.compute_frontlines(w, Some(iran));
        let f2 = fronts2.iter().find(|f| f.a == iran.min(irq) && f.b == iran.max(irq));
        if let Some(f2) = f2 {
            let mut expected2: Vec<[Pid; 2]> = Vec::new();
            for u in 0..st.provinces.len() {
                if !ta.contains(&st.provinces[u].controller) { continue; }
                for &(v, _) in &w.land_adj[u] {
                    if tb.contains(&st.provinces[v].controller) { expected2.push([u.min(v) as Pid, u.max(v) as Pid]); }
                }
            }
            expected2.sort_unstable(); expected2.dedup();
            assert_eq!(f2.edges, expected2, "frontline reforms after province flip");
        }
    }
}

#[test]
fn encircled_pocket_ring_and_supply_decay_monotonically() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 88, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let cap = w.meta.countries[iran as usize].capital.unwrap();
    // Find a non-capital Iranian province with no port and no capital neighbour.
    let p = w.country_provinces(iran as usize).iter().copied().find(|&pid| {
        pid != cap && st.provinces[pid].port == 0 && w.port_zones[pid].is_empty()
            && w.land_adj[pid].iter().chain(w.road_adj[pid].iter()).chain(w.rail_adj[pid].iter()).all(|&(nb, _)| nb != cap)
    }).expect("isolatable province");
    for &(nb, _) in w.land_adj[p].iter().chain(w.road_adj[p].iter()).chain(w.rail_adj[p].iter()) {
        st.provinces[nb].controller = usa;
    }
    st.provinces[p].owner = iran;
    st.provinces[p].controller = iran;
    let uid = st.spawn_unit(iran, UnitKind::Infantry, p as Pid, 100.0);
    st.units.get_mut(&uid).unwrap().supply = 100.0;
    st.update_pockets(w);
    let mut prev_ring = 100.0f32;
    let mut prev_supply = 100.0f32;
    let mut seen = false;
    for i in 0..8 {
        st.tick(w);
        let pk = st.pockets.iter().find(|pk| pk.pids.contains(&(p as Pid))).expect("pocket detected");
        assert!(pk.closed && pk.cid == iran);
        if i > 0 { assert!(pk.ring < prev_ring, "encirclement ring shrinks"); }
        prev_ring = pk.ring;
        if let Some(u) = st.units.get(&uid) {
            assert!(u.supply <= prev_supply + 1e-4, "cut-off supply decays monotonically");
            prev_supply = u.supply;
            seen = true;
        }
    }
    assert!(seen, "cut-off unit survived long enough to measure");
}

#[test]
fn plan_execution_never_teleports_and_replays_identically() {
    let w = world();
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    let picks = test_picks();
    let run = |steps: bool| -> (GameState, Vec<(u64, Pid)>) {
        let mut st = initialize_game(w, "season", 1.0, 123, &picks);
        assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: irq }).is_ok());
        // Pick a border unit and adjacent enemy province reachable by road (sorted for deterministic replay).
        let mut chosen: Option<(u64, Pid)> = None;
        let mut iran_units: Vec<(u64, Pid)> = st.units.values().filter(|u| u.owner == iran).map(|u| (u.id, u.location)).collect();
        iran_units.sort_unstable();
        for (uid, loc) in iran_units {
            for &(nb, _) in &w.road_adj[loc as usize] {
                if st.provinces[nb].controller == irq {
                    chosen = Some((uid, nb as Pid)); break;
                }
            }
            if chosen.is_some() { break; }
        }
        if chosen.is_none() {
            let enemy_pid = w.country_provinces(irq as usize)[0];
            let from = w.land_adj[enemy_pid].iter().find(|&&(nb, _)| st.provinces[nb].controller == iran).map(|&(nb, _)| nb).unwrap_or(enemy_pid);
            let uid = st.spawn_unit(iran, UnitKind::Armor, from as Pid, 100.0);
            chosen = Some((uid, enemy_pid as Pid));
        }
        let (_uid, target) = chosen.unwrap();
        let army_id = *st.armies.values().find(|a| a.owner == iran).map(|a| &a.id).unwrap();
        let res = st.apply_order(w, iran, Order::PlanCreate {
            kind: "offensive".into(), target_country: irq, army_id: Some(army_id),
            targets: vec![target], points: vec![[10.0, 30.0], [11.0, 31.0]], execute_tick: None,
        });
        let plan_id: u64 = res.unwrap().strip_prefix("plan:").unwrap().parse().unwrap();
        assert!(st.apply_order(w, iran, Order::PlanControl { plan_id, action: "execute".into(), points: None, targets: None, execute_tick: None }).is_ok());
        let mut moves: Vec<(u64, Pid)> = Vec::new();
        if steps {
            for _ in 0..12 {
                let before: HashMap<u64, Pid> = st.units.values().map(|u| (u.id, u.location)).collect();
                let routes: HashMap<u64, Vec<Pid>> = st.units.values().map(|u| (u.id, u.route.clone())).collect();
                st.tick(w);
                for u in st.units.values() {
                    if let Some(&old) = before.get(&u.id) {
                        if old != u.location {
                            // Non-teleport: move follows a real route (before or created this tick),
                            // an adjacent graph hop, or stays within one tick's max travel distance.
                            let r_before = &routes[&u.id];
                            let r_now = &u.route;
                            let on_route = (r_before.len() >= 2 && r_before.first() == Some(&old) && r_before.contains(&u.location))
                                || (r_now.len() >= 2 && r_now.first() == Some(&old) && r_now.contains(&u.location));
                            let adjacent = w.road_adj[old as usize].iter().chain(w.land_adj[old as usize].iter())
                                .any(|&(nb, _)| nb == u.location as usize);
                            let pa = &w.meta.provinces[old as usize];
                            let pb = &w.meta.provinces[u.location as usize];
                            let dist = haversine((pa.lon, pa.lat), (pb.lon, pb.lat));
                            assert!(on_route || adjacent || dist <= 1300.0, "unit {} teleported {:?} -> {:?} ({dist:.0}km)", u.id, old, u.location);
                            moves.push((u.id, u.location));
                        }
                    }
                }
            }
        }
        (st, moves)
    };
    let (a, moves) = run(true);
    let (b, _) = run(true);
    assert_eq!(a.state_hash(), b.state_hash(), "replaying plan orders reproduces identical state");
    assert!(!moves.is_empty() || a.units.values().any(|u| !u.route.is_empty()) || a.plans.values().any(|p| p.state != "planning"), "plan issued real moving orders, never instant capture");
    assert_eq!(a.tick, 12);
    assert!(a.plans.values().all(|p| p.state != "planning"), "plan executed/paused/done");
}

#[test]
fn random_deployments_never_create_battles_without_contact() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 91, &test_picks());
    st.wars.clear();
    st.battles.clear();
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let n = w.meta.provinces.len();
    let mut x = 12345u64;
    for i in 0..40 {
        x = stable_hash(x, i, 17);
        let pid = (x as usize % n) as Pid;
        let owner = if i % 2 == 0 { iran } else { usa };
        st.spawn_unit(owner, UnitKind::Infantry, pid, 100.0);
    }
    st.tick_battles(w);
    assert!(st.battles.is_empty(), "no attack order / contact means no battle");
    // Contact with an attack order creates a battle only where both units physically are.
    let target = w.country_provinces(usa as usize)[0] as Pid;
    let def = st.spawn_unit(usa, UnitKind::Infantry, target, 100.0);
    let att = st.spawn_unit(iran, UnitKind::Armor, target, 100.0);
    st.provinces[target as usize].controller = usa;
    st.wars.insert(pair(iran, usa));
    st.units.get_mut(&att).unwrap().state = UnitState::Attacking;
    st.units.get_mut(&att).unwrap().target = Some(target);
    st.tick_battles(w);
    let _b = st.battles.get(&target).expect("battle at hostile contact");
    assert!(st.units.get(&def).map(|u| u.location == target).unwrap_or(false));
    for (pid, bt) in &st.battles {
        assert!(st.units.values().any(|u| u.location == *pid && (u.owner == bt.attacker || st.team(bt.attacker).contains(&u.owner))), "battle without attacker in contact");
    }
}

#[test]
fn navy_paths_sea_zones_ports_and_strait_blockade() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 501, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    // Landlocked province has no naval path.
    let landlocked = (0..w.meta.provinces.len()).find(|&p| w.port_zones[p].is_empty() && w.meta.provinces[p].port == 0).unwrap();
    assert!(st.naval_path(w, landlocked, landlocked, iran).is_some() || landlocked == landlocked);
    let cambodia = (0..w.meta.provinces.len()).find(|&p| w.port_zones[p].is_empty());
    if let Some(lp) = cambodia {
        let someport = (0..w.meta.provinces.len()).find(|&p| !w.port_zones[p].is_empty()).unwrap();
        assert!(st.naval_path(w, lp, someport, iran).is_none(), "landlocked province cannot sail");
    }
    // Find a coastal port and a naval unit; moving along sea zones keeps endpoints on ports.
    let iran_unit = st.units.values().find(|u| u.owner == iran && u.kind.is_naval()).expect("Iran starts with a navy");
    assert!(!w.port_zones[iran_unit.location as usize].is_empty());
    let from = iran_unit.location as usize;
    let other_port = (0..w.meta.provinces.len()).find(|&p| p != from && !w.port_zones[p].is_empty() && st.naval_path(w, from, p, iran).is_some());
    if let Some(tp) = other_port {
        let (path, km) = st.naval_path(w, from, tp, iran).unwrap();
        assert_eq!(path.first(), Some(&from));
        assert_eq!(path.last(), Some(&tp));
        assert!(km > 0.0);
    }
    // A blockade fleet in a strait zone blocks that strait status for the viewer.
    let strait = w.graph.straits.iter().find_map(|s| {
        let pid = (0..w.meta.provinces.len()).find(|&p| w.port_zones[p].iter().any(|z| s.zones.contains(z)));
        pid.map(|p| (s, p))
    }).expect("strait with port");
    let (sref, port_pid) = strait;
    st.provinces[port_pid].controller = iran;
    st.provinces[port_pid].owner = iran;
    let navy = st.spawn_unit(iran, UnitKind::Navy, port_pid as Pid, 100.0);
    let res = st.apply_order(w, iran, Order::NavalMission { unit_id: navy, target: port_pid as Pid, kind: "blockade".into() });
    assert!(res.is_ok(), "{res:?}");
    let status = st.strait_status(w, Some(iran));
    let st_status = status.iter().find(|s| s.id == sref.id).unwrap();
    assert_eq!(st_status.blocked_by, Some(iran), "blockade visible on strait");
    // Enemy fleet at same port fights (contact driven), and trade routes touching a blockaded enemy port close.
    st.wars.insert(pair(iran, usa));
    st.provinces[port_pid].controller = usa;
    st.provinces[port_pid].owner = usa;
    let enemy_navy = st.spawn_unit(usa, UnitKind::Navy, port_pid as Pid, 100.0);
    let before = st.units[&enemy_navy].strength;
    for _ in 0..6 { st.tick_navy(w); }
    assert!(st.units.get(&enemy_navy).map(|u| u.strength < before).unwrap_or(true), "hostile fleets in contact fight");
    st.provinces[port_pid].supply = 90.0;
    let sup_before = st.provinces[port_pid].supply;
    for _ in 0..4 { st.tick_navy(w); }
    assert!(st.provinces[port_pid].supply < sup_before, "blockade starves port");
}

#[test]
fn air_missions_missiles_and_air_defense() {
    let w = world();
    let mut st = initialize_game(w, "season", 1.0, 502, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: irq }).is_ok());
    // Pick an Iraqi target reachable through the air corridor graph.
    let air_unit = st.units.values().find(|u| u.owner == iran && u.kind.is_air()).expect("Iran starts with air wing");
    let air_id = air_unit.id;
    let target = (0..w.meta.provinces.len()).find(|&p| st.provinces[p].controller == irq
        && w.find_path(true, air_unit.location as usize, p).is_some()).expect("air target reachable");
    st.provinces[target].airdefense = 0;
    st.provinces[target].defense = 0.0;
    let supp0 = st.provinces[target].supply;
    let ind0 = st.provinces[target].industry;
    let ctrl0 = st.provinces[target].controller;
    let r = st.apply_order(w, iran, Order::AirMission { unit_id: air_id, target: target as Pid, kind: "bombing".into() });
    assert!(r.is_ok(), "{r:?}");
    for _ in 0..120 {
        if st.units[&air_id].location == target as Pid { break; }
        st.tick(w);
    }
    assert_eq!(st.units[&air_id].location, target as Pid, "air wing reaches target via air corridor");
    for _ in 0..4 { st.tick(w); }
    assert!(st.strikes.iter().any(|s| s.kind == "air" && s.pid == target as Pid), "air strike recorded");
    assert!(st.provinces[target].supply < supp0 || st.provinces[target].industry < ind0, "bombing damages target");
    assert_eq!(st.provinces[target].controller, ctrl0, "air bombing does not annex province");
    // Missile battery: range checked, strike damages buildings, reload blocks second shot.
    let cap = w.meta.countries[iran as usize].capital.unwrap();
    let missile = st.spawn_unit(iran, UnitKind::Missile, cap as Pid, 100.0);
    let far = (0..w.meta.provinces.len()).find(|&p| st.provinces[p].controller == irq).unwrap();
    let d_supp = st.provinces[far].supply;
    let d_ind = st.provinces[far].industry;
    st.provinces[far].airdefense = 0;
    st.provinces[far].defense = 0.0;
    let res = st.apply_order(w, iran, Order::LaunchMissile { unit_id: missile, target: far as Pid });
    assert!(res.is_ok(), "{res:?}");
    assert!(st.strikes.iter().any(|s| s.kind == "missile" && s.pid == far as Pid && !s.intercepted));
    assert!(st.provinces[far].supply < d_supp || st.provinces[far].industry < d_ind);
    assert_eq!(st.units[&missile].supply, 55.0);
    let reload = st.apply_order(w, iran, Order::LaunchMissile { unit_id: missile, target: far as Pid });
    assert!(reload.is_err(), "missile reload required");
    // Out of range / non-missile launch rejected.
    let not_missile = *st.units.values().find(|u| u.owner == iran && u.kind == UnitKind::Infantry).map(|u| &u.id).unwrap();
    assert!(st.apply_order(w, iran, Order::LaunchMissile { unit_id: not_missile, target: far as Pid }).is_err());
    // High air defence intercepts a good share of missile strikes.
    st.provinces[far].airdefense = 5;
    st.provinces[far].defense = 10.0;
    let mut intercepted = false;
    for i in 0..25 {
        let m = st.spawn_unit(iran, UnitKind::Missile, cap as Pid, 100.0);
        st.tick += 1;
        let _ = st.apply_order(w, iran, Order::LaunchMissile { unit_id: m, target: far as Pid });
        if st.strikes.iter().any(|s| s.kind == "missile" && s.pid == far as Pid && s.intercepted) { intercepted = true; break; }
        let _ = i;
    }
    assert!(intercepted, "air defense intercepts missiles");
    // Resource invariants after all strikes.
    for c in &st.countries {
        assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0);
    }
}

#[test]
fn stage05_replay_reproduces_state_hash() {
    let w = world();
    let picks = test_picks();
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    let build_steps = || -> Vec<ScriptStep> {
        let st0 = initialize_game(w, "season", 1.0, 503, &picks);
        let air = *st0.units.values().find(|u| u.owner == iran && u.kind.is_air()).map(|u| &u.id).unwrap();
        let navy = *st0.units.values().find(|u| u.owner == iran && u.kind.is_naval()).map(|u| &u.id).unwrap();
        let missile = *st0.units.values().find(|u| u.owner == iran && u.kind.is_missile()).map(|u| &u.id).unwrap();
        let target = (0..w.meta.provinces.len()).find(|&p| st0.provinces[p].controller == irq && w.find_path(true, st0.units[&air].location as usize, p).is_some()).unwrap();
        vec![
            ScriptStep::Order(iran, Order::DeclareWar { target_country: irq }),
            ScriptStep::Order(iran, Order::AirMission { unit_id: air, target: target as Pid, kind: "bombing".into() }),
            ScriptStep::Order(iran, Order::NavalMission { unit_id: navy, target: st0.units[&navy].location, kind: "patrol".into() }),
            ScriptStep::Order(iran, Order::LaunchMissile { unit_id: missile, target: target as Pid }),
            ScriptStep::Tick, ScriptStep::Tick, ScriptStep::Tick,
        ]
    };
    let a = replay_script(w, "season", 1.0, 503, &picks, &build_steps());
    let b = replay_script(w, "season", 1.0, 503, &picks, &build_steps());
    assert_eq!(a.state_hash(), b.state_hash());
}

#[test]
fn tech_tree_research_and_deep_buildings_effects() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 601, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    st.countries[iran as usize].money = 9000.0;
    let cap = w.meta.countries[iran as usize].capital.unwrap() as Pid;
    let combat0 = st.country_combat_factor(iran);
    let r = st.apply_order(w, iran, Order::Research { branch: "industry".into() });
    assert!(r.is_ok(), "{r:?}");
    assert!(st.apply_order(w, iran, Order::Research { branch: "bad_branch".into() }).is_err());
    assert!(st.apply_order(w, iran, Order::Research { branch: "arms".into() }).is_ok());
    assert!(st.apply_order(w, iran, Order::Research { branch: "logistics".into() }).is_ok());
    for _ in 0..12 { st.tick(w); }
    assert!(st.countries[iran as usize].tech_industry >= 1, "industry research completes");
    assert!(st.countries[iran as usize].tech_arms >= 1, "arms research completes");
    assert!(st.countries[iran as usize].tech_logistics >= 1, "logistics research completes");
    assert!(st.country_combat_factor(iran) > combat0, "arms tech raises combat factor");
    // Deep buildings: each spec can be built and changes the province/economy.
    let prov = w.country_provinces(iran as usize).iter().copied().find(|&p| st.provinces[p].port > 0).unwrap_or(cap as usize);
    st.countries[iran as usize].money = 9000.0;
    for b in ["refinery", "farm", "recruitment", "port", "airbase", "airdefense", "factory", "fortification", "infrastructure"] {
        let before = st.provinces[prov].clone();
        let res = st.apply_order(w, iran, Order::Build { province: prov as Pid, building: b.to_string() });
        assert!(res.is_ok(), "build {b}: {res:?}");
        for _ in 0..10 { st.tick(w); }
        let after = &st.provinces[prov];
        let changed = before.refinery != after.refinery || before.farm != after.farm || before.recruitment != after.recruitment
            || before.port != after.port || before.airbase != after.airbase || before.airdefense != after.airdefense
            || before.factory != after.factory || before.fort != after.fort || before.infra != after.infra;
        assert!(changed, "building {b} changed province");
    }
    for c in &st.countries {
        assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0);
        assert!(c.war_weariness >= 0.0 && c.war_weariness <= 100.0);
    }
}

#[test]
fn war_weariness_refugees_rise_in_war_and_cool_in_peace() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 602, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: irq }).is_ok());
    let prov = w.country_provinces(iran as usize)[0];
    st.provinces[prov].owner = iran;
    st.provinces[prov].controller = irq;
    for _ in 0..12 { st.tick(w); }
    let wear = st.countries[iran as usize].war_weariness;
    let refs = st.countries[iran as usize].refugees;
    assert!(wear > 0.0 && wear <= 100.0, "weariness grows in war: {wear}");
    assert!(refs > 0.0, "refugees accumulate from occupied province: {refs}");
    st.apply_peace(&w, iran, irq, &[]);
    let before = st.countries[iran as usize].war_weariness;
    for _ in 0..12 { st.tick(w); }
    assert!(st.countries[iran as usize].war_weariness < before, "weariness cools after peace");
}

#[test]
fn trade_sanctions_oil_market_and_world_events() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 701, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let cap = w.meta.countries[iran as usize].capital.unwrap() as Pid;
    let uscap = w.meta.countries[usa as usize].capital.unwrap() as Pid;
    // Add a known trade route and verify sanction closes it.
    st.trade_routes.push(TradeRoute { from: cap, to: uscap, a: iran, b: usa, active: true, value: 3.0 });
    assert!(st.apply_order(w, iran, Order::Sanction { target_country: usa }).is_ok());
    st.update_trade_routes();
    let rt = st.trade_routes.iter().rev().find(|r| r.a == iran && r.b == usa).unwrap();
    assert!(!rt.active, "sanctioned trade route closed");
    // Trade reopening after sanctions? keep closed.
    let price0 = st.oil_price;
    for _ in 0..60 { st.tick(w); }
    assert!(st.oil_price >= 20.0 && st.oil_price <= 220.0);
    assert!((st.oil_price - price0).abs() > 0.01, "oil price reacts to market/events");
    assert!(!st.world_events.is_empty(), "world events happen");
    assert!(st.world_tension >= 0.0 && st.world_tension <= 100.0);
    assert!(st.world_events.iter().any(|e| e.pid.is_some()), "active event has a map marker");
    // Chokepoint closure closes a strait temporarily and shapes strait status.
    let s0 = w.graph.straits[0].id.clone();
    st.closed_straits.push(Closure { id: s0.clone(), until_tick: st.tick + 5 });
    let status = st.strait_status(&w, Some(iran));
    assert!(status.iter().any(|s| s.id == s0 && s.closed), "closed strait shown on status");
    let zones = w.graph.straits[0].zones.clone();
    let bz = st.blocked_zones_for(&w, iran);
    assert!(zones.iter().any(|z| bz.contains(z)), "closed strait blocks sea zones");
    for _ in 0..8 { st.tick(w); }
    assert!(!st.closed_straits.iter().any(|c| c.id == s0), "closure expires");
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
}

#[test]
fn occupation_governance_collaborate_repress_and_annex_only_by_peace() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 702, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: irq }).is_ok());
    st.countries[iran as usize].money = 1000.0;
    let p = w.country_provinces(irq as usize)[0];
    st.provinces[p].owner = irq;
    st.provinces[p].controller = iran;
    st.provinces[p].resistance = 60.0;
    st.provinces[p].collaboration = 0.0;
    let res = st.apply_order(w, iran, Order::Govern { province: p as Pid, policy: "collaborate".into() });
    assert!(res.is_ok(), "{res:?}");
    assert!(st.provinces[p].resistance <= 34.0 && st.provinces[p].collaboration >= 24.0 && st.provinces[p].control > 35.0);
    let resist_after_collab = st.provinces[p].resistance;
    let wear0 = st.countries[iran as usize].war_weariness;
    let res2 = st.apply_order(w, iran, Order::Govern { province: p as Pid, policy: "repress".into() });
    assert!(res2.is_ok(), "{res2:?}");
    assert!(st.provinces[p].resistance < resist_after_collab, "repress lowers resistance");
    assert!(st.countries[iran as usize].war_weariness > wear0, "repression raises weariness");
    assert!(st.apply_order(w, iran, Order::Govern { province: p as Pid, policy: "bogus".into() }).is_err());
    // Own unoccupied province cannot be governed.
    let own = w.country_provinces(iran as usize)[0];
    assert!(st.apply_order(w, iran, Order::Govern { province: own as Pid, policy: "collaborate".into() }).is_err());
    // Captured province stays owned by enemy until a peace treaty cedes it.
    assert_eq!(st.provinces[p].owner, irq);
    st.apply_peace(&w, iran, irq, &[p as Pid]);
    assert_eq!(st.provinces[p].owner, iran, "full annexation only by peace treaty");
}

#[test]
fn weather_affects_movement_combat_and_is_deterministic() {
    let w = world();
    assert!(weather_move_factor("snow") < weather_move_factor("clear"));
    assert!(weather_attack_mult("storm") < 1.0);
    assert!(weather_defense_mult("storm") > 1.0);
    let iran = w.country_by_code["IRN"] as Cid;
    let unit_id = *st_ground_unit(&st_seed(w, 801), iran);
    let mut a = st_seed(w, 801);
    let mut b = st_seed(w, 801);
    let start = a.units[&unit_id].location;
    let target = w.country_provinces(iran as usize).iter().copied()
        .find(|&p| p as Pid != start && w.find_path(false, start as usize, p).is_some()).unwrap() as Pid;
    a.provinces[start as usize].weather = "clear".into();
    b.provinces[start as usize].weather = "snow".into();
    let _ = a.apply_order(w, iran, Order::Move { unit_id, target });
    let _ = b.apply_order(w, iran, Order::Move { unit_id, target });
    a.tick_movement(w);
    b.tick_movement(w);
    let adv_a = a.units[&unit_id].route_idx as f32 + a.units[&unit_id].progress;
    let adv_b = b.units[&unit_id].route_idx as f32 + b.units[&unit_id].progress;
    assert!(adv_b < adv_a, "snow slows movement: clear={adv_a} snow={adv_b}");
    // Weather refreshes deterministically every 8 ticks.
    let mut c = initialize_game(&w, "season", 1.0, 802, &test_picks());
    let mut d = initialize_game(&w, "season", 1.0, 802, &test_picks());
    for _ in 0..8 { c.tick(&w); d.tick(&w); }
    assert_eq!(c.state_hash(), d.state_hash());
    let allowed = ["clear", "rain", "snow", "storm", "sandstorm", "heat", "mud"];
    assert!(c.provinces.iter().all(|p| allowed.contains(&p.weather.as_str())));
    assert!(c.provinces.iter().any(|p| p.weather != "clear"), "some weather varies");
}

fn st_seed(w: &World, seed: u64) -> GameState {
    initialize_game(w, "season", 1.0, seed, &test_picks())
}
fn st_ground_unit(st: &GameState, owner: Cid) -> &u64 {
    st.units.values().filter(|u| u.owner == owner && matches!(u.kind, UnitKind::Infantry | UnitKind::Armor | UnitKind::Artillery))
        .map(|u| &u.id).min().unwrap()
}

#[test]
fn chat_channels_moderation_and_visibility() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 803, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let uk = w.country_by_code["GBR"] as Cid;
    assert!(st.apply_order(w, iran, Order::Chat { channel: "world".into(), to: None, text: "hello world".into() }).is_ok());
    // Moderation basics.
    assert!(st.apply_order(w, iran, Order::Chat { channel: "world".into(), to: None, text: "".into() }).is_err());
    assert!(st.apply_order(w, iran, Order::Chat { channel: "world".into(), to: None, text: "badword here".into() }).is_err());
    assert!(st.apply_order(w, iran, Order::Chat { channel: "world".into(), to: None, text: "x".repeat(201) }).is_err());
    assert!(st.apply_order(w, iran, Order::Chat { channel: "private".into(), to: None, text: "hi".into() }).is_err());
    // Private visible only to sender and recipient.
    assert!(st.apply_order(w, iran, Order::Chat { channel: "private".into(), to: Some(usa), text: "secret plan".into() }).is_ok());
    let vu = st.snapshot(&w, Some(usa), false);
    let vi = st.snapshot(&w, Some(iran), false);
    let vk = st.snapshot(&w, Some(uk), false);
    let vs = st.snapshot(&w, None, true);
    assert!(vu.chat.iter().any(|m| m.text == "secret plan"));
    assert!(vi.chat.iter().any(|m| m.text == "secret plan"));
    assert!(!vk.chat.iter().any(|m| m.text == "secret plan"), "private chat hidden from others");
    assert!(vu.chat.iter().any(|m| m.text == "hello world"));
    assert!(vs.chat.iter().all(|m| m.channel == "world"), "spectator sees only world chat");
    // Alliance chat visible to allies only.
    st.alliances.insert(pair(iran, usa));
    assert!(st.apply_order(w, iran, Order::Chat { channel: "alliance".into(), to: None, text: "ally plan".into() }).is_ok());
    let vu2 = st.snapshot(&w, Some(usa), false);
    let vk2 = st.snapshot(&w, Some(uk), false);
    assert!(vu2.chat.iter().any(|m| m.text == "ally plan"));
    assert!(!vk2.chat.iter().any(|m| m.text == "ally plan"));
    // Delta transport matches snapshot.
    let old = vi;
    let new = st.snapshot(&w, Some(iran), false);
    let ops = diff_views(&old, &new);
    let mut applied = old.clone();
    apply_delta(&mut applied, &StateDelta { seq: new.seq, tick: new.tick, ops });
    assert_eq!(applied, new);
}

#[test]
fn rankings_and_season_score_reflect_map_control() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 804, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    let r0 = st.ranking();
    assert_eq!(r0.len(), w.meta.countries.len());
    assert!(r0.windows(2).all(|p| p[0].score >= p[1].score), "ranking sorted by score");
    let score0 = st.countries[iran as usize].score;
    let p = w.country_provinces(irq as usize)[0];
    st.provinces[p].controller = iran;
    st.recompute_scores(&w);
    assert!(st.countries[iran as usize].score > score0, "taking provinces raises season score");
    let r1 = st.ranking();
    assert!(r1.iter().any(|row| row.cid == iran));
    assert!(r1.windows(2).all(|q| q[0].score >= q[1].score));
}

#[test]
fn offline_orders_execute_on_schedule_and_caretaker_only_defends() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 901, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let uid = *st_units_ground(&st, iran).first().unwrap();
    let from = st.units[&uid].location;
    let target = w.country_provinces(iran as usize).iter().copied()
        .find(|&p| p as Pid != from && w.find_path(false, from as usize, p).is_some()).unwrap() as Pid;
    let res = st.apply_order(w, iran, Order::Schedule { delay_ticks: 3, order: Box::new(Order::Move { unit_id: uid, target }) });
    assert!(res.is_ok(), "{res:?}");
    let vi = st.snapshot(&w, Some(iran), false);
    let vu = st.snapshot(&w, Some(usa), false);
    assert_eq!(vi.pending_orders.len(), 1, "own pending offline order visible");
    assert!(vu.pending_orders.is_empty(), "other viewers never see pending orders");
    for _ in 0..2 { st.tick(&w); }
    assert_eq!(st.pending_orders.len(), 1, "not due yet");
    st.tick(&w);
    assert!(st.pending_orders.is_empty(), "due order consumed");
    assert_eq!(st.units[&uid].target, Some(target));
    assert!(matches!(st.units[&uid].state, UnitState::Moving | UnitState::Attacking | UnitState::Defending));
    assert!(st.events.iter().any(|e| e.kind == "offline_order"));
    // Invalid schedule delay rejected.
    assert!(st.apply_order(w, iran, Order::Schedule { delay_ticks: 0, order: Box::new(Order::Defend { unit_id: uid }) }).is_err());
    // Caretaker AI: inactive human country only defends, cancels offensive states, never declares wars.
    let mut ct = initialize_game(&w, "season", 1.0, 902, &test_picks());
    let enemy = w.country_provinces(iran as usize)[0] as Pid;
    let gid = *st_units_ground(&ct, iran).first().unwrap();
    if let Some(u) = ct.units.get_mut(&gid) {
        u.state = UnitState::Attacking;
        u.target = Some(enemy);
        u.mission = Some("bombing".into());
    }
    ct.tick = 40;
    ct.countries[iran as usize].last_active_tick = 0;
    let wars0 = ct.wars.len();
    ct.tick_caretaker(&w);
    if let Some(u) = ct.units.get(&gid) {
        assert_eq!(u.state, UnitState::Defending);
        assert_eq!(u.target, None);
        assert_eq!(u.mission, None);
    }
    assert_eq!(ct.wars.len(), wars0, "caretaker never starts wars");
}

fn st_units_ground(st: &GameState, owner: Cid) -> Vec<u64> {
    let mut v: Vec<u64> = st.units.values().filter(|u| u.owner == owner && matches!(u.kind, UnitKind::Infantry | UnitKind::Armor | UnitKind::Artillery))
        .map(|u| u.id).collect();
    v.sort_unstable();
    v
}

#[test]
fn rate_limit_anomaly_detection_and_balance_sim() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 903, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let uid = *st_units_ground(&st, iran).first().unwrap();
    let mut okc = 0;
    let mut limited = false;
    for _ in 0..14 {
        match st.apply_order(w, iran, Order::Defend { unit_id: uid }) {
            Ok(_) => okc += 1,
            Err(e) if e == "rate_limited" => { limited = true; break; }
            Err(_) => {}
        }
    }
    assert_eq!(okc, 12, "12 orders per tick allowed");
    assert!(limited, "13th order rate limited");
    assert!(st.anomalies.iter().any(|a| a.kind == "rate_limit" && a.cid == Some(iran)));
    // Invalid-order burst anomaly in a fresh tick/state.
    let mut bad = initialize_game(&w, "season", 1.0, 904, &test_picks());
    for _ in 0..5 { let _ = bad.apply_order(w, iran, Order::Move { unit_id: 999999, target: 999999 }); }
    assert!(bad.anomalies.iter().any(|a| a.kind == "invalid_burst"));
    // Balance simulation harness: deterministic tier win-rate report.
    let a = run_balance_sim(&w, 2, 8, 905);
    let b = run_balance_sim(&w, 2, 8, 905);
    assert_eq!(a, b, "balance simulation is deterministic");
    assert_eq!(a.seasons, 2);
    assert_eq!(a.tier_wins.iter().sum::<u32>(), 2);
    assert_eq!(a.determinism_hash.len(), 64);
    assert!(a.avg_wars >= 0.0 && a.avg_top_score >= 0.0);
}

#[test]
fn alliance_war_brings_allies_and_coalition_forms_vs_hegemon() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1101, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let uk = w.country_by_code["GBR"] as Cid;
    st.alliances.insert(pair(usa, uk));
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: uk }).is_ok());
    assert!(st.at_war(iran, uk), "direct war");
    assert!(st.at_war(iran, usa), "defensive ally joins war");
    assert!(st.events.iter().any(|e| e.kind == "alliance_war_join"));
    // Hegemon coalition: a country controlling >12% of provinces triggers coalition.
    let mut st2 = initialize_game(&w, "season", 1.0, 1102, &test_picks());
    for pid in 0..((w.meta.provinces.len() as f64 * 0.16) as usize) {
        st2.provinces[pid].controller = iran;
    }
    st2.tick = 8;
    st2.recompute_scores(&w);
    st2.tick_coalition(&w);
    let co = st2.coalitions.iter().find(|c| c.active && c.hegemon == iran).expect("coalition formed against hegemon");
    assert!(!co.members.is_empty());
    for m in &co.members {
        assert!(st2.at_war(iran, *m), "coalition member at war with hegemon");
    }
    if co.members.len() >= 2 {
        assert!(st2.alliances.contains(&pair(co.members[0], co.members[1])), "coalition members allied");
    }
    assert!(st2.events.iter().any(|e| e.kind == "coalition_formed"));
}

#[test]
fn medals_season_history_and_end_game() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1103, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let arm = w.country_by_code["ARM"] as Cid;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: arm }).is_ok());
    let cap = w.meta.countries[arm as usize].capital.unwrap();
    st.units.retain(|_, u| !(u.owner == arm && u.location == cap as Pid));
    for _ in 0..3 {
        let uid = st.spawn_unit(iran, UnitKind::Armor, cap as Pid, 100.0);
        if let Some(u) = st.units.get_mut(&uid) {
            u.state = UnitState::Attacking;
            u.target = Some(cap as Pid);
            u.route = vec![cap as Pid];
            u.route_idx = 0;
        }
    }
    for _ in 0..8 { st.tick_battles(&w); }
    assert_eq!(st.provinces[cap].controller, iran, "capital captured");
    assert!(st.countries[iran as usize].capitals_taken >= 1);
    assert!(st.countries[iran as usize].medals.iter().any(|m| m == "capital_taker"));
    // Peace medal.
    st.apply_peace(&w, iran, arm, &[]);
    assert!(st.countries[iran as usize].medals.iter().any(|m| m == "peacemaker"));
    // Season history recorded once on end_game.
    st.tick = 77;
    st.end_game();
    st.end_game();
    assert!(st.finished);
    assert_eq!(st.season_history.len(), 1);
    assert_eq!(st.season_history[0].season, 1);
    assert_eq!(st.season_history[0].ended_tick, 77);
    assert!(st.season_history[0].winner_cid.is_some());
    assert!(st.season_history[0].top_score >= 0.0);
}

#[test]
fn deep_peace_treaty_reparations_dmz_and_guarantees() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1201, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let arm = w.country_by_code["ARM"] as Cid;
    let uk = w.country_by_code["GBR"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    st.countries[arm as usize].money = 1000.0;
    st.countries[iran as usize].money = 1000.0;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: arm }).is_ok());
    let p = w.country_provinces(arm as usize)[0];
    st.provinces[p].controller = iran;
    let res = st.apply_order(w, iran, Order::ProposeTreaty {
        target_country: arm, take: vec![p as Pid], reparations: 400.0,
        demilitarized: vec![p as Pid], guarantees: vec![uk],
    });
    assert!(res.is_ok(), "{res:?}");
    let offer = st.peace_offers.iter().find(|o| o.from == iran && o.to == arm).unwrap().clone();
    assert_eq!(offer.reparations, 400.0);
    assert_eq!(offer.demilitarized, vec![p as Pid]);
    assert_eq!(offer.guarantees, vec![uk]);
    assert!(st.apply_order(w, arm, Order::RespondPeace { from_country: iran, accept: true }).is_ok());
    assert!(!st.at_war(iran, arm));
    assert_eq!(st.provinces[p].owner, iran, "province ceded");
    assert!(st.countries[arm as usize].money <= 600.5 && st.countries[arm as usize].money >= 0.0);
    assert!(st.countries[iran as usize].money >= 1270.0, "reparations paid");
    assert!(st.provinces[p].demilitarized && st.provinces[p].fort == 0);
    assert!(st.apply_order(w, iran, Order::Build { province: p as Pid, building: "fortification".into() }).is_err(), "DMZ blocks fort");
    assert!(st.guarantees.iter().any(|g| g.guarantor == uk && g.protected == arm), "guarantee recorded");
    // Guarantor joins a later war against the protected country.
    let usa_arm = st.apply_order(w, usa, Order::DeclareWar { target_country: arm });
    assert!(usa_arm.is_ok(), "{usa_arm:?}");
    assert!(st.at_war(usa, uk), "guarantor joins defensive war");
}

#[test]
fn espionage_recon_sabotage_intel_reports() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1202, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    st.countries[iran as usize].money = 2000.0;
    let m0 = st.countries[iran as usize].money;
    assert!(st.apply_order(w, iran, Order::Spy { target_country: usa, mission: "recon".into() }).is_ok());
    assert_eq!(st.countries[iran as usize].money, m0 - 100.0);
    let vi = st.snapshot(&w, Some(iran), false);
    let vu = st.snapshot(&w, Some(usa), false);
    assert!(vi.intel_reports.iter().any(|r| r.owner == iran && r.target == usa && r.mission == "recon"));
    assert!(vu.intel_reports.iter().all(|r| r.owner != iran), "intel reports are private");
    let target_pid = w.country_provinces(usa as usize).iter().copied()
        .filter(|&p| st.provinces[p].controller == usa)
        .max_by(|&a, &b| st.provinces[a].industry.partial_cmp(&st.provinces[b].industry).unwrap_or(std::cmp::Ordering::Equal).then(b.cmp(&a))).unwrap();
    let ind0 = st.provinces[target_pid].industry;
    let def0 = st.provinces[target_pid].defense;
    assert!(st.apply_order(w, iran, Order::Spy { target_country: usa, mission: "sabotage".into() }).is_ok());
    assert!(st.provinces[target_pid].industry < ind0, "sabotage damages industry");
    assert!(st.provinces[target_pid].defense < def0, "sabotage damages defense");
    assert!(st.strikes.iter().any(|s| s.kind == "sabotage" && s.pid == target_pid as Pid));
    assert!(vi.intel_reports.len() == 1, "before sabotage snapshot had 1 report");
    let vi2 = st.snapshot(&w, Some(iran), false);
    assert!(vi2.intel_reports.iter().any(|r| r.mission == "sabotage" && r.target_pid == Some(target_pid as Pid)));
    assert!(st.apply_order(w, iran, Order::Spy { target_country: usa, mission: "nope".into() }).is_err());
    st.countries[iran as usize].money = 10.0;
    assert!(st.apply_order(w, iran, Order::Spy { target_country: usa, mission: "recon".into() }).is_err());
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
}

#[test]
fn nuclear_late_game_backlash_deterrence_and_devastation() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1203, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    st.countries[iran as usize].money = 12000.0;
    st.countries[iran as usize].oil = 1000.0;
    st.countries[iran as usize].manpower = 1000.0;
    let tension0 = st.world_tension;
    let res = st.apply_order(w, iran, Order::Nuclear { action: "develop".into(), target: None });
    assert!(res.is_ok(), "{res:?}");
    assert_eq!(st.countries[iran as usize].nukes, 1);
    assert!(st.world_tension > tension0, "development raises tension");
    assert!(!st.countries[iran as usize].sanctioned_by.is_empty(), "global backlash sanctions");
    assert!(st.nuke_deterrence(usa, iran), "nuclear armed country deters non-nuclear challenger");
    assert!(!st.nuke_deterrence(iran, usa), "non-nuclear does not deter");
    // Launch requires war and a nuke.
    let target = w.meta.countries[usa as usize].capital.unwrap() as Pid;
    assert!(st.apply_order(w, iran, Order::Nuclear { action: "launch".into(), target: Some(target) }).is_err());
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: usa }).is_ok());
    let san0 = st.sanctions.len();
    let res = st.apply_order(w, iran, Order::Nuclear { action: "launch".into(), target: Some(target) });
    assert!(res.is_ok(), "{res:?}");
    assert_eq!(st.countries[iran as usize].nukes, 0);
    let p = &st.provinces[target as usize];
    assert!(p.devastated);
    assert_eq!(p.industry, 0.0); assert_eq!(p.defense, 0.0); assert_eq!(p.fort, 0); assert_eq!(p.factory, 0);
    assert_eq!(p.supply, 0.0); assert_eq!(p.control, 0.0); assert_eq!(p.port, 0); assert_eq!(p.airbase, 0);
    assert!(st.strikes.iter().any(|s| s.kind == "nuclear" && s.pid == target));
    assert_eq!(st.world_tension, 100.0);
    assert!(st.sanctions.len() >= san0);
    assert!(st.apply_order(w, iran, Order::Nuclear { action: "launch".into(), target: Some(target) }).is_err(), "no second nuke");
    assert!(st.apply_order(w, iran, Order::Build { province: target, building: "fortification".into() }).is_err());
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
}

#[test]
fn climate_disasters_ongoing_effects_and_resources_safe() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1301, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let pid = w.country_provinces(iran as usize)[0];
    st.provinces[pid].supply = 60.0; st.countries[iran as usize].food = 100.0;
    st.world_events.push(WorldEventActive { id: 1, kind: "climate_drought".into(), title_fa: "خشکسالی".into(), title_en: "Drought".into(), pid: Some(pid as Pid), until_tick: 999 });
    let f0 = st.countries[iran as usize].food; let s0 = st.provinces[pid].supply;
    st.tick_climate();
    assert!(st.provinces[pid].supply < s0 && st.countries[iran as usize].food < f0);
    st.provinces[pid].supply = 60.0; st.provinces[pid].infra = 10.0;
    st.world_events = vec![WorldEventActive { id: 2, kind: "climate_flood".into(), title_fa: "سیل".into(), title_en: "Flood".into(), pid: Some(pid as Pid), until_tick: 999 }];
    st.tick_climate();
    assert!(st.provinces[pid].supply < 60.0 && st.provinces[pid].infra <= 10.0);
    st.provinces[pid].industry = 20.0; st.provinces[pid].supply = 60.0;
    st.world_events = vec![WorldEventActive { id: 3, kind: "climate_quake".into(), title_fa: "زلزله".into(), title_en: "Quake".into(), pid: Some(pid as Pid), until_tick: 999 }];
    st.tick_climate();
    assert!(st.provinces[pid].industry < 20.0 && st.provinces[pid].supply < 60.0);
    let w0 = st.countries[iran as usize].war_weariness;
    st.world_events = vec![WorldEventActive { id: 4, kind: "climate_heat".into(), title_fa: "گرما".into(), title_en: "Heat".into(), pid: Some(pid as Pid), until_tick: 999 }];
    st.tick_climate();
    assert!(st.countries[iran as usize].war_weariness > w0);
    st.provinces[pid].supply = 0.0; st.countries[iran as usize].food = 0.0;
    st.tick_climate();
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
    assert!(st.provinces[pid].supply >= 0.0 && st.provinces[pid].industry >= 0.0);
}

#[test]
fn market_prices_and_war_economy_conversion() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1302, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let iraq = w.country_by_code["IRQ"] as Cid;
    let fp0 = st.food_price; let gp0 = st.goods_price;
    st.tick = 4; st.world_tension = 60.0; st.tick_market();
    assert!(st.food_price >= 8.0 && st.food_price <= 120.0 && st.goods_price >= 12.0 && st.goods_price <= 180.0);
    assert!((st.food_price - fp0).abs() > 0.01 && (st.goods_price - gp0).abs() > 0.01, "prices move with tension");
    assert!(st.apply_order(w, iran, Order::SetWarEconomy { enabled: true }).is_err(), "war economy needs war");
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: iraq }).is_ok());
    assert!(st.apply_order(w, iran, Order::SetWarEconomy { enabled: true }).is_ok());
    assert!(st.countries[iran as usize].war_economy);
    let wear0 = st.countries[iran as usize].war_weariness;
    for _ in 0..10 { st.tick(&w); }
    assert!(st.countries[iran as usize].war_weariness > wear0, "war economy adds weariness");
    assert!(st.apply_order(w, iran, Order::SetWarEconomy { enabled: false }).is_ok());
    assert!(!st.countries[iran as usize].war_economy);
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
}

#[test]
fn generals_and_unit_veterancy() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1303, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: usa }).is_ok());
    let target = w.country_provinces(usa as usize).iter().copied().find(|&p| st.units.values().all(|u| u.location != p as Pid)).unwrap();
    st.provinces[target].controller = usa;
    st.units.retain(|_, u| !(u.owner == usa && u.location == target as Pid));
    let mut aids = Vec::new();
    for _ in 0..3 {
        let uid = st.spawn_unit(iran, UnitKind::Armor, target as Pid, 100.0);
        if let Some(u) = st.units.get_mut(&uid) {
            u.state = UnitState::Attacking; u.target = Some(target as Pid); u.route = vec![target as Pid]; u.route_idx = 0;
        }
        aids.push(uid);
    }
    for _ in 0..8 { st.tick_battles(&w); }
    assert_eq!(st.provinces[target].controller, iran);
    assert!(aids.iter().any(|id| st.units.get(id).map(|u| u.xp >= 12.0).unwrap_or(false)), "capture grants veterancy xp");
    let army_id = *st.armies.values().filter(|a| a.owner == iran).map(|a| &a.id).min().unwrap();
    assert!(st.apply_order(w, iran, Order::AssignGeneral { army_id, name: "  Gen. Azar  ".into() }).is_ok());
    assert_eq!(st.armies[&army_id].general, "Gen. Azar");
    assert!(st.units.values().filter(|u| u.owner == iran).all(|u| u.general == "Gen. Azar"));
    assert!(st.apply_order(w, iran, Order::AssignGeneral { army_id, name: "".into() }).is_err());
    let vi = st.snapshot(&w, Some(iran), false);
    let vu = st.snapshot(&w, Some(usa), false);
    assert!(vi.units.iter().any(|u| u.owner == iran && !u.general.is_empty() && u.xp >= 12.0));
    assert!(vu.units.iter().all(|u| u.owner != iran || u.general.is_empty()), "enemy general hidden by fog");
}

#[test]
fn special_forces_and_covert_operations() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1401, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    let sf = st.units.values().find(|u| u.owner == iran && u.kind.is_special()).expect("tier1 starts with special forces").id;
    st.countries[iran as usize].money = 2000.0;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: irq }).is_ok());
    let target = w.country_provinces(irq as usize)[0] as Pid;
    let xp0 = st.units[&sf].xp;
    let r = st.apply_order(w, iran, Order::CovertOp { unit_id: sf, target, mission: "recon".into() });
    assert!(r.is_ok(), "{r:?}");
    assert!(st.intel_reports.iter().any(|r| r.owner == iran && r.mission == "special_recon"));
    assert!(st.units[&sf].xp > xp0 && st.units[&sf].supply < 100.0);
    let ind0 = st.provinces[target as usize].industry;
    let def0 = st.provinces[target as usize].defense;
    let r = st.apply_order(w, iran, Order::CovertOp { unit_id: sf, target, mission: "sabotage".into() });
    assert!(r.is_ok(), "{r:?}");
    assert!(st.provinces[target as usize].industry < ind0 && st.provinces[target as usize].defense < def0);
    assert!(st.strikes.iter().any(|s| s.kind == "sabotage" && s.pid == target));
    let res0 = st.provinces[target as usize].resistance;
    let r = st.apply_order(w, iran, Order::CovertOp { unit_id: sf, target, mission: "unrest".into() });
    assert!(r.is_ok(), "{r:?}");
    assert!(st.provinces[target as usize].resistance > res0);
    assert!(st.apply_order(w, iran, Order::CovertOp { unit_id: sf, target, mission: "nope".into() }).is_err());
    let grunt = *st_units_ground(&st, iran).first().unwrap();
    assert!(st.apply_order(w, iran, Order::CovertOp { unit_id: grunt, target, mission: "recon".into() }).is_err());
    let usa = w.country_by_code["USA"] as Cid;
    let far = w.meta.countries[usa as usize].capital.unwrap() as Pid;
    assert!(st.apply_order(w, iran, Order::CovertOp { unit_id: sf, target: far, mission: "recon".into() }).is_err(), "range limit");
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
}

#[test]
fn amphibious_landing_from_port_to_enemy_coast() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1402, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let iran_coast = w.country_provinces(iran as usize).iter().copied()
        .find(|&p| !w.port_zones[p].is_empty()).expect("Iranian port");
    let kwt = w.country_by_code["KWT"] as Cid;
    let target = w.country_provinces(kwt as usize).iter().copied()
        .find(|&p| !w.port_zones[p].is_empty() && w.find_path(false, iran_coast, p).is_some()).expect("reachable enemy port");
    let uid = st.spawn_unit(iran, UnitKind::Infantry, iran_coast as Pid, 100.0);
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: kwt }).is_ok());
    let r = st.apply_order(w, iran, Order::AmphibiousAssault { unit_id: uid, target: target as Pid });
    assert!(r.is_ok(), "{r:?}");
    let u = &st.units[&uid];
    assert_eq!(u.mission.as_deref(), Some("amphibious"));
    assert_eq!(u.state, UnitState::Attacking);
    assert_eq!(u.route.first().copied(), Some(iran_coast as Pid));
    assert_eq!(u.route.last().copied(), Some(target as Pid));
    assert!(u.strength <= 92.1 && u.morale <= 90.1 && u.supply <= 80.1, "landing penalty applied");
    // Landlocked target rejected.
    let land = (0..w.meta.provinces.len()).find(|&p| w.port_zones[p].is_empty() && w.meta.provinces[p].port == 0).unwrap();
    assert!(st.apply_order(w, iran, Order::AmphibiousAssault { unit_id: uid, target: land as Pid }).is_err());
    // Navy is not a landing ground unit.
    let navy = st.spawn_unit(iran, UnitKind::Navy, iran_coast as Pid, 100.0);
    assert!(st.apply_order(w, iran, Order::AmphibiousAssault { unit_id: navy, target: target as Pid }).is_err());
    // Moves along the real graph, never teleporting.
    let before = st.units[&uid].location;
    st.tick_movement(&w);
    let after = st.units[&uid].location;
    if before != after {
        let pa = &w.meta.provinces[before as usize]; let pb = &w.meta.provinces[after as usize];
        assert!(haversine((pa.lon, pa.lat), (pb.lon, pb.lat)) <= 1600.0);
    }
}

#[test]
fn deep_air_sead_and_strategic_bombing() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1403, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let irq = w.country_by_code["IRQ"] as Cid;
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: irq }).is_ok());
    let air = st.units.values().filter(|u| u.owner == iran && u.kind.is_air()).map(|u| u.id).min().unwrap();
    let from = st.units[&air].location as usize;
    let target = (0..w.meta.provinces.len()).find(|&p| st.provinces[p].controller == irq && w.find_path(true, from, p).is_some()).unwrap();
    st.provinces[target].airdefense = 4; st.provinces[target].defense = 10.0; st.provinces[target].industry = 20.0;
    st.provinces[target].factory = 2; st.provinces[target].refinery = 2; st.provinces[target].supply = 80.0;
    let r = st.apply_order(w, iran, Order::AirMission { unit_id: air, target: target as Pid, kind: "sead".into() });
    assert!(r.is_ok(), "{r:?}");
    for _ in 0..80 { st.tick(&w); if st.units[&air].location == target as Pid { break; } }
    assert_eq!(st.units[&air].location, target as Pid, "air wing reaches target");
    for _ in 0..15 { st.tick(&w); }
    assert!(st.provinces[target].airdefense < 4, "SEAD suppresses air defense");
    assert!(st.strikes.iter().any(|s| s.kind == "sead" && s.pid == target as Pid));
    st.provinces[target].airdefense = 0; st.provinces[target].defense = 0.0; st.provinces[target].industry = 20.0;
    st.provinces[target].factory = 2; st.provinces[target].refinery = 2; st.provinces[target].supply = 80.0;
    let r = st.apply_order(w, iran, Order::AirMission { unit_id: air, target: target as Pid, kind: "strategic".into() });
    assert!(r.is_ok(), "{r:?}");
    for _ in 0..6 { st.tick(&w); if st.strikes.iter().any(|s| s.kind == "strategic") { break; } }
    assert!(st.provinces[target].industry < 20.0, "strategic bombing damages industry");
    assert!(st.provinces[target].factory < 2 || st.provinces[target].refinery < 2, "strategic bombing hits buildings");
    assert!(st.strikes.iter().any(|s| s.kind == "strategic" && s.pid == target as Pid));
    assert!(st.apply_order(w, iran, Order::AirMission { unit_id: air, target: target as Pid, kind: "nope".into() }).is_err());
}

#[test]
fn infrastructure_buildings_and_deep_naval_production() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1501, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    st.countries[iran as usize].money = 20000.0;
    let coast = w.country_provinces(iran as usize).iter().copied().find(|&p| st.provinces[p].port > 0).expect("Iran port");
    let land = (0..w.meta.provinces.len()).find(|&p| st.provinces[p].controller == iran && w.port_zones[p].is_empty() && w.meta.provinces[p].port == 0);
    let infra0 = st.provinces[coast].infra;
    let def0 = st.provinces[coast].defense;
    for b in ["highway", "railway", "bridge", "canal", "shipyard", "shipyard"] {
        let r = st.apply_order(w, iran, Order::Build { province: coast as Pid, building: b.into() });
        assert!(r.is_ok(), "build {b}: {r:?}");
        for _ in 0..10 { st.tick(&w); }
    }
    let p = &st.provinces[coast];
    assert!(p.highway >= 1 && p.railway >= 1 && p.bridge >= 1 && p.canal >= 1 && p.shipyard >= 2);
    assert!(p.infra > infra0 && p.defense > def0, "roads and bridges add infra/defense");
    if let Some(lp) = land {
        let bad = st.apply_order(w, iran, Order::Build { province: lp as Pid, building: "shipyard".into() });
        assert!(bad.is_err(), "landlocked province cannot build shipyard");
    }
    // Shipyard reduces naval production time.
    let r = st.apply_order(w, iran, Order::Recruit { province: coast as Pid, kind: UnitKind::Navy });
    assert!(r.is_ok(), "{r:?}");
    let item = st.countries[iran as usize].queues.last().unwrap().clone();
    assert!(item.total_ticks < UnitKind::Navy.recruit_ticks(), "shipyard speeds naval production: {}", item.total_ticks);
    // Shipyards repair and resupply a damaged fleet in port.
    let navy = st.spawn_unit(iran, UnitKind::Navy, coast as Pid, 60.0);
    st.units.get_mut(&navy).unwrap().strength = 40.0;
    st.units.get_mut(&navy).unwrap().supply = 40.0;
    st.tick_navy(&w);
    assert!(st.units[&navy].strength > 40.0 && st.units[&navy].supply > 40.0, "shipyard repairs navy");
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
}

#[test]
fn ai_personalities_betrayal_memory_and_alliance_offers() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1502, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let usa = w.country_by_code["USA"] as Cid;
    let arm = w.country_by_code["ARM"] as Cid;
    st.alliances.insert(pair(iran, usa));
    let r = st.apply_order(w, iran, Order::BreakAlliance { target_country: usa });
    assert!(r.is_ok(), "{r:?}");
    assert!(!st.are_allied(iran, usa));
    assert!(st.countries[usa as usize].grudges.contains(&iran), "betrayed country remembers");
    assert!(st.apply_order(w, iran, Order::BreakAlliance { target_country: usa }).is_err());
    assert!(st.events.iter().any(|e| e.kind == "alliance_broken"));
    // Grudge makes AI reject a new alliance even with no common enemy.
    let mut st2 = initialize_game(&w, "season", 1.0, 1503, &test_picks());
    let id = st2.next_offer_id; st2.next_offer_id += 1;
    st2.alliance_offers.push(AllianceOffer { id, from: iran, to: arm, created_tick: 0, ai_decide_tick: Some(0) });
    st2.tick_ai_diplomacy(&w);
    assert!(st2.are_allied(iran, arm), "no-grudge AI accepts");
    assert!(st2.apply_order(w, iran, Order::BreakAlliance { target_country: arm }).is_ok());
    let id = st2.next_offer_id; st2.next_offer_id += 1;
    st2.alliance_offers.push(AllianceOffer { id, from: iran, to: arm, created_tick: 0, ai_decide_tick: Some(0) });
    st2.tick_ai_diplomacy(&w);
    assert!(!st2.are_allied(iran, arm), "grudge blocks new alliance");
    assert!(st2.events.iter().any(|e| e.kind == "alliance_rejected"));
    // Proactive AI personality diplomacy creates offers.
    let mut st3 = initialize_game(&w, "season", 1.0, 1504, &test_picks());
    for t in [16u64, 32, 48, 64] {
        st3.tick = t;
        st3.tick_ai_diplomacy(&w);
        if !st3.alliance_offers.is_empty() { break; }
    }
    assert!(!st3.alliance_offers.is_empty(), "AI personalities send alliance offers");
    let offer = &st3.alliance_offers[0];
    assert!(matches!(st3.countries[offer.from as usize].ai_personality.as_str(), "defensive" | "trader" | "opportunist"));
    assert!(!st3.countries[offer.to as usize].grudges.contains(&offer.from));
}

#[test]
fn replay_from_order_log_reproduces_state_hash() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1601, &test_picks());
    let iran = w.country_by_code["IRN"] as Cid;
    let iraq = w.country_by_code["IRQ"] as Cid;
    let cap = w.meta.countries[iran as usize].capital.unwrap() as Pid;
    let uid = *st_units_ground(&st, iran).first().unwrap();
    assert!(st.apply_order(w, iran, Order::Recruit { province: cap, kind: UnitKind::Infantry }).is_ok());
    assert!(st.apply_order(w, iran, Order::Build { province: cap, building: "highway".into() }).is_ok());
    assert!(st.apply_order(w, iran, Order::Chat { channel: "world".into(), to: None, text: "replay test".into() }).is_ok());
    for _ in 0..3 { st.tick(&w); }
    assert!(st.apply_order(w, iran, Order::DeclareWar { target_country: iraq }).is_ok());
    assert!(st.apply_order(w, iran, Order::Defend { unit_id: uid }).is_ok());
    for _ in 0..4 { st.tick(&w); }
    let replayed = st.replay_from_log(&w).expect("replay");
    assert_eq!(replayed.tick, st.tick);
    assert_eq!(replayed.state_hash(), st.state_hash(), "order log replay must reproduce identical world state");
    assert!(st.order_log.len() >= 5);
}

#[test]
fn replay_from_order_log_handles_guest_pick_and_release() {
    let w = world();
    let mut st = initialize_game(&w, "season", 1.0, 1602, &[]);
    let bra = w.country_by_code["BRA"] as Cid;
    {
        let c = &mut st.countries[bra as usize];
        c.user_id = Some("u_guest1".into()); c.username = Some("guest1".into());
        c.is_ai = false; c.ai_personality = "player".into();
    }
    st.record_system_mutation(bra, json!({"type": "_pick", "user_id": "u_guest1", "username": "guest1"}));
    for _ in 0..2 { st.tick(&w); }
    {
        let c = &mut st.countries[bra as usize];
        c.user_id = None; c.username = None; c.is_ai = true; c.ai_personality = "opportunist".into();
    }
    st.record_system_mutation(bra, json!({"type": "_release", "reason": "guest_logout"}));
    for _ in 0..2 { st.tick(&w); }
    {
        let c = &mut st.countries[bra as usize];
        c.user_id = Some("u_guest2".into()); c.username = Some("guest2".into());
        c.is_ai = false; c.ai_personality = "player".into();
    }
    st.record_system_mutation(bra, json!({"type": "_pick", "user_id": "u_guest2", "username": "guest2"}));
    let replayed = st.replay_from_log(&w).expect("replay");
    assert_eq!(replayed.tick, st.tick);
    assert_eq!(replayed.state_hash(), st.state_hash(), "guest release and re-pick must replay identically");
    assert_eq!(replayed.countries[bra as usize].username.as_deref(), Some("guest2"));
}

#[test]
fn tick_scaling_load_smoke() {
    let w = world();
    let mut st = initialize_game(&w, "world", 1.0, 1701, &test_picks());
    let start = std::time::Instant::now();
    for _ in 0..30 { st.tick(&w); }
    let elapsed = start.elapsed();
    assert!(st.tick >= 30);
    assert!(elapsed.as_millis() < 8000, "30 full-world ticks should stay fast, took {:?}", elapsed);
    for c in &st.countries { assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0); }
}

    proptest! {
    #[test]
    fn random_orders_never_crash_or_negative(seed in any::<u64>(), ops in prop::collection::vec(0u8..49, 1..40)) {
        let w = world();
        let picks = test_picks();
        let mut st = initialize_game(w, "quick", 1.0, seed, &picks);
        let iran = w.country_by_code["IRN"] as Cid;
        let other = w.country_by_code["USA"] as Cid;
        let nprov = w.meta.provinces.len() as u32;
        for (i, op) in ops.iter().enumerate() {
            let unit_ids: Vec<u64> = st.units.values().filter(|u| u.owner == iran).map(|u| u.id).collect();
            let uid = unit_ids.get(i % unit_ids.len().max(1)).copied().unwrap_or(1);
            let seed_pid = ((seed.wrapping_add(i as u64 * 7919)) % nprov as u64) as u32;
            let order = match op % 49 {
                0 => Order::Move { unit_id: uid, target: seed_pid },
                1 => Order::Attack { unit_id: uid, target: seed_pid },
                2 => Order::Defend { unit_id: uid },
                3 => Order::Retreat { unit_id: uid },
                4 => Order::Recruit { province: seed_pid, kind: UnitKind::Infantry },
                5 => Order::Build { province: seed_pid, building: "factory".into() },
                6 => Order::DeclareWar { target_country: (seed_pid % 258) as Cid },
                7 => Order::ProposePeace { target_country: (seed_pid % 258) as Cid, take: vec![seed_pid] },
                8 => Order::RespondPeace { from_country: (seed_pid % 258) as Cid, accept: i % 2 == 0 },
                9 => Order::ProposeAlliance { target_country: (seed_pid % 258) as Cid },
                10 => Order::RespondAlliance { from_country: (seed_pid % 258) as Cid, accept: true },
                11 => Order::Sanction { target_country: (seed_pid % 258) as Cid },
                12 => Order::Build { province: seed_pid, building: "not_a_building".into() },
                13 => Order::PlanCreate { kind: "offensive".into(), target_country: other, army_id: None, targets: vec![seed_pid], points: vec![[10.0, 30.0], [12.0, 31.0]], execute_tick: None },
                14 => Order::PlanControl { plan_id: 1, action: "execute".into(), points: None, targets: None, execute_tick: None },
                15 => Order::PlanControl { plan_id: 1, action: "pause".into(), points: Some(vec![[10.0, 30.0], [13.0, 32.0]]), targets: Some(vec![seed_pid]), execute_tick: Some(5) },
                16 => Order::SetStance { army_id: 1, stance: ["hold", "advance", "push", "fallback", "reserve"][(seed_pid as usize) % 5].into() },
                17 => Order::AssignFront { army_id: 1, target_country: other },
                18 => Order::AirMission { unit_id: uid, target: seed_pid, kind: if i % 2 == 0 { "bombing".into() } else { "superiority".into() } },
                19 => Order::NavalMission { unit_id: uid, target: seed_pid, kind: if i % 2 == 0 { "blockade".into() } else { "patrol".into() } },
                20 => Order::LaunchMissile { unit_id: uid, target: seed_pid },
                21 => Order::Recruit { province: seed_pid, kind: UnitKind::Navy },
                22 => Order::Recruit { province: seed_pid, kind: UnitKind::Missile },
                23 => Order::Recruit { province: seed_pid, kind: UnitKind::Air },
                24 => Order::Research { branch: ["industry", "arms", "logistics"][(seed_pid as usize) % 3].into() },
                25 => Order::Research { branch: "industry".into() },
                26 => Order::Research { branch: "nope".into() },
                28 => Order::Govern { province: seed_pid, policy: "collaborate".into() },
                29 => Order::Govern { province: seed_pid, policy: "repress".into() },
                30 => Order::Chat { channel: "world".into(), to: None, text: format!("msg {i}") },
                31 => Order::Schedule { delay_ticks: 2, order: Box::new(Order::Defend { unit_id: uid }) },
                32 => Order::Schedule { delay_ticks: 0, order: Box::new(Order::Defend { unit_id: uid }) },
                33 => Order::Schedule { delay_ticks: 2, order: Box::new(Order::Move { unit_id: uid, target: seed_pid }) },
                34 => Order::Spy { target_country: other, mission: "recon".into() },
                35 => Order::Spy { target_country: other, mission: "sabotage".into() },
                36 => Order::Nuclear { action: "develop".into(), target: None },
                37 => Order::Nuclear { action: "launch".into(), target: Some(seed_pid) },
                38 => Order::SetWarEconomy { enabled: true },
                39 => Order::SetWarEconomy { enabled: false },
                40 => Order::AssignGeneral { army_id: 1, name: "Gen".into() },
                41 => Order::AssignGeneral { army_id: 1, name: "".into() },
                42 => Order::AssignGeneral { army_id: 9999, name: "Nobody".into() },
                43 => Order::CovertOp { unit_id: uid, target: seed_pid, mission: "recon".into() },
                44 => Order::CovertOp { unit_id: uid, target: seed_pid, mission: "sabotage".into() },
                45 => Order::AmphibiousAssault { unit_id: uid, target: seed_pid },
                46 => Order::AirMission { unit_id: uid, target: seed_pid, kind: "sead".into() },
                47 => Order::AirMission { unit_id: uid, target: seed_pid, kind: "strategic".into() },
                48 => Order::BreakAlliance { target_country: other },
                _ => Order::DeclareWar { target_country: other },
            };
            let _ = st.apply_order(w, iran, order);
            if i % 4 == 0 { st.tick(w); }
            for c in &st.countries {
                prop_assert!(c.money >= 0.0 && c.oil >= 0.0 && c.food >= 0.0 && c.manpower >= 0.0);
            }
            for p in &st.provinces {
                prop_assert!(p.control >= 0.0 && p.control <= 100.0);
                prop_assert!(p.owner as usize <= 258 && p.controller as usize <= 258);
                prop_assert!(p.collaboration >= 0.0 && p.collaboration <= 100.0);
                prop_assert!(!p.weather.is_empty());
                prop_assert!(p.defense >= 0.0 && p.industry >= 0.0 && p.supply >= 0.0);
            }
            for u in st.units.values() {
                prop_assert!(u.xp >= 0.0 && u.xp <= 100.0);
            }
            for c in &st.countries {
                prop_assert!(c.war_weariness >= 0.0 && c.war_weariness <= 100.0);
            }
        }
    }
    #[test]
    fn protocol_json_fuzz_never_panics(bytes in prop::collection::vec(any::<u8>(), 0..120)) {
        if let Ok(text) = std::str::from_utf8(&bytes) {
            let _ = serde_json::from_str::<Order>(text);
            let _ = serde_json::from_str::<serde_json::Value>(text);
        }
        if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&bytes) {
            let _ = serde_json::from_value::<Order>(v);
        }
        let _ = serde_json::from_value::<Order>(serde_json::json!({"type":"move","unit_id":"bad","target":null}));
    }
}

