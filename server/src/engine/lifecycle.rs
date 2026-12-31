use super::*;
use crate::model::*;
use crate::view::pair;
use crate::world::{haversine, World};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

impl GameState {
    pub fn end_game(&mut self) {
        if !self.finished {
            let ranking = self.ranking();
            let top = ranking.first().cloned();
            self.season_history.push(SeasonRecord {
                season: self.season_history.len() as u32 + 1,
                ended_tick: self.tick,
                winner_cid: top.as_ref().map(|r| r.cid),
                winner_name: top.as_ref().and_then(|r| r.username.clone()).unwrap_or_else(|| "AI".to_string()),
                top_score: top.map(|r| r.score).unwrap_or(0.0),
            });
            self.finished = true;
            self.push_event("season_ended", "دور تمام شد.", "The round ended.", None, None, 3);
            self.seq += 1;
        }
    }

    pub fn state_canonical_json(&self) -> serde_json::Value {
        let mut units: Vec<&Unit> = self.units.values().collect();
        units.sort_by_key(|u| u.id);
        let mut battles: Vec<&Battle> = self.battles.values().collect();
        battles.sort_by_key(|b| b.pid);
        let mut contact_rows: Vec<(Cid, Vec<Contact>)> = self.contacts.iter().map(|(cid, m)| {
            let mut v: Vec<Contact> = m.values().cloned().collect();
            v.sort_by_key(|c| c.unit_id);
            (*cid, v)
        }).collect();
        contact_rows.sort_by_key(|(cid, _)| *cid);
        let mut armies: Vec<&Army> = self.armies.values().collect();
        armies.sort_by_key(|a| a.id);
        let mut plans: Vec<&BattlePlan> = self.plans.values().collect();
        plans.sort_by_key(|p| p.id);
        let canonical = json!({
            "seed": self.seed, "tick": self.tick, "kind": self.kind, "speed": self.speed,
            "next_unit_id": self.next_unit_id, "next_queue_id": self.next_queue_id,
            "next_army_id": self.next_army_id, "next_plan_id": self.next_plan_id,
            "next_strike_id": self.next_strike_id, "strikes": self.strikes,
            "provinces": self.provinces, "countries": self.countries,
            "units": units, "battles": battles,
            "wars": self.wars, "alliances": self.alliances, "sanctions": self.sanctions,
            "peace_offers": self.peace_offers, "alliance_offers": self.alliance_offers,
            "trade_routes": self.trade_routes, "finished": self.finished,
            "contacts": contact_rows, "armies": armies, "plans": plans, "pockets": self.pockets,
            "oil_price": self.oil_price, "world_tension": self.world_tension,
            "world_events": self.world_events, "closed_straits": self.closed_straits,
            "chat": self.chat, "next_chat_id": self.next_chat_id,
            "pending_orders": self.pending_orders, "next_pending_id": self.next_pending_id,
            "anomalies": self.anomalies, "next_anomaly_id": self.next_anomaly_id,
            "coalitions": self.coalitions, "season_history": self.season_history,
            "guarantees": self.guarantees, "intel_reports": self.intel_reports, "next_intel_id": self.next_intel_id,
            "food_price": self.food_price, "goods_price": self.goods_price,
            "initial_picks": self.initial_picks,
        });
        canonical
    }

    pub fn state_hash(&self) -> String {
        let canonical = self.state_canonical_json();
        let mut h = Sha256::new();
        h.update(canonical.to_string().as_bytes());
        hex::encode(h.finalize())
    }

    /// Record a system mutation (guest release, admin edit) in the same order log so
    /// spectator replay sees every state change, not only player orders.
    pub fn record_system_mutation(&mut self, actor: Cid, order: serde_json::Value) {
        let seq = self.order_log.len() as u64 + 1;
        let tick = self.tick;
        self.order_log.push(OrderRecord { seq, tick, actor, order, ok: true, reason: None });
        if self.order_log.len() > 5000 { self.order_log.drain(0..1000); }
    }

    /// Deterministic spectator/audit replay from the persistent order log.
    pub fn replay_from_log(&self, world: &World) -> Result<GameState, String> {
        let mut st = initialize_game(world, &self.kind, self.speed, self.seed, &self.initial_picks);
        let mut records = self.order_log.clone();
        records.sort_by_key(|r| r.seq);
        for rec in records {
            let guard = 0u32;
            let _ = guard;
            while st.tick < rec.tick { st.tick(world); }
            let rec_type = rec.order.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if rec_type == "_pick" {
                let cid = rec.actor as usize;
                if let Some(c) = st.countries.get_mut(cid) {
                    c.user_id = rec.order.get("user_id").and_then(|v| v.as_str()).map(|s| s.to_string());
                    c.username = rec.order.get("username").and_then(|v| v.as_str()).map(|s| s.to_string());
                    c.is_ai = false;
                    c.ai_personality = "player".to_string();
                }
                continue;
            }
            if rec_type == "_release" {
                let cid = rec.actor as usize;
                if let Some(c) = st.countries.get_mut(cid) {
                    c.user_id = None;
                    c.username = None;
                    c.is_ai = true;
                    c.ai_personality = "opportunist".to_string();
                }
                continue;
            }
            if let Ok(order) = serde_json::from_value::<Order>(rec.order.clone()) {
                let _ = st.apply_order(world, rec.actor, order);
            }
        }
        while st.tick < self.tick { st.tick(world); }
        Ok(st)
    }
}
