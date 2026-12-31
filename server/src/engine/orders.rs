use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub fn apply_order(&mut self, world: &World, actor: Cid, order: Order) -> OrderResult {
        if self.finished { return Err("game_over".into()); }
        let order_json = serde_json::to_value(&order).unwrap_or(json!({}));
        // Anti-cheat: hard per-tick order rate limit and anomaly trail.
        let tick = self.tick;
        let count = self.order_tick.get(&actor).copied().filter(|(t, _)| *t == tick).map(|(_, c)| c).unwrap_or(0);
        if count >= 12 {
            self.record_anomaly(Some(actor), "rate_limit", "more than 12 orders in one tick");
            let log_seq = self.order_log.len() as u64 + 1;
            self.order_log.push(OrderRecord { seq: log_seq, tick, actor, order: order_json, ok: false, reason: Some("rate_limited".into()) });
            return Err("rate_limited".into());
        }
        self.order_tick.insert(actor, (tick, count + 1));
        if let Some(c) = self.countries.get_mut(actor as usize) { c.last_active_tick = tick; }
        let result = self.apply_order_inner(world, actor, order);
        if let Err(e) = &result {
            let inv = self.invalid_tick.get(&actor).copied().filter(|(t, _)| *t == tick).map(|(_, c)| c).unwrap_or(0) + 1;
            self.invalid_tick.insert(actor, (tick, inv));
            if inv >= 5 {
                self.record_anomaly(Some(actor), "invalid_burst", &format!("{inv} rejected orders in one tick: {e}"));
            }
        }
        let log_seq = self.order_log.len() as u64 + 1;
        self.order_log.push(OrderRecord {
            seq: log_seq, tick: self.tick, actor, order: order_json,
            ok: result.is_ok(), reason: result.as_ref().err().cloned(),
        });
        if self.order_log.len() > 5000 { self.order_log.drain(0..1000); }
        if result.is_ok() { self.seq += 1; }
        result
    }

    pub(crate) fn apply_order_inner(&mut self, world: &World, actor: Cid, order: Order) -> OrderResult {
        let aidx = actor as usize;
        if aidx >= self.countries.len() || !self.countries[aidx].alive {
            return Err("not_your_country".into());
        }
        let nprov = self.provinces.len();
        match order {
            Order::Move { .. } | Order::Attack { .. } | Order::Defend { .. } | Order::Retreat { .. } | Order::Recruit { .. } | Order::Build { .. } => self.apply_combat_order(world, actor, order),
            Order::DeclareWar { .. } | Order::ProposePeace { .. } | Order::RespondPeace { .. } | Order::ProposeAlliance { .. } | Order::RespondAlliance { .. } | Order::Sanction { .. } | Order::SetStance { .. } | Order::AssignFront { .. } | Order::PlanCreate { .. } | Order::PlanControl { .. } | Order::CovertOp { .. } | Order::AmphibiousAssault { .. } | Order::BreakAlliance { .. } | Order::SetWarEconomy { .. } | Order::AssignGeneral { .. } | Order::Spy { .. } | Order::Nuclear { .. } | Order::ProposeTreaty { .. } => self.apply_diplomacy_order(world, actor, order),
            Order::Schedule { .. } | Order::Chat { .. } | Order::Govern { .. } | Order::Research { .. } | Order::AirMission { .. } | Order::NavalMission { .. } | Order::LaunchMissile { .. } => self.apply_special_order(world, actor, order),
            _ => Err("bad_order".into()),
        }
    }

}
