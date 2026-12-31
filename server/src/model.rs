use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};

pub type Cid = u16;
pub type Pid = u32;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProvinceState {
    pub owner: Cid,
    pub controller: Cid,
    /// Controller's hold on the province, 0..100. Rises after capture; never drops without battle/peace.
    pub control: f32,
    /// Resistance in occupied provinces (owner != controller), 0..100.
    pub resistance: f32,
    pub infra: f32,
    pub defense: f32,
    pub industry: f32,
    pub fort: u8,
    pub factory: u8,
    pub farm: u8,
    pub refinery: u8,
    pub port: u8,
    pub airbase: u8,
    pub airdefense: u8,
    pub recruitment: u8,
    /// Logistics supply at this province, 0..100. Fed from the capital along roads/rail/ports.
    #[serde(default)]
    pub supply: f32,
    /// Local collaboration under occupation, 0..100.
    #[serde(default)]
    pub collaboration: f32,
    /// Local weather: clear, rain, snow, storm, sandstorm, heat, mud.
    #[serde(default = "default_weather")]
    pub weather: String,
    #[serde(default)]
    pub demilitarized: bool,
    #[serde(default)]
    pub devastated: bool,
    #[serde(default)]
    pub highway: u8,
    #[serde(default)]
    pub railway: u8,
    #[serde(default)]
    pub bridge: u8,
    #[serde(default)]
    pub canal: u8,
    #[serde(default)]
    pub shipyard: u8,
}

fn default_weather() -> String { "clear".to_string() }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CountryResources {
    pub money: f64,
    pub oil: f64,
    pub food: f64,
    pub manpower: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CountryState {
    pub cid: Cid,
    pub alive: bool,
    pub is_ai: bool,
    pub user_id: Option<String>,
    pub username: Option<String>,
    pub money: f64,
    pub oil: f64,
    pub food: f64,
    pub manpower: f64,
    pub score: f64,
    pub queues: Vec<QueueItem>,
    pub sanctioned_by: Vec<Cid>,
    #[serde(default)]
    pub ai_personality: String,
    #[serde(default)]
    pub tech_industry: u8,
    #[serde(default)]
    pub tech_arms: u8,
    #[serde(default)]
    pub tech_logistics: u8,
    #[serde(default)]
    pub war_weariness: f32,
    #[serde(default)]
    pub refugees: f64,
    #[serde(default)]
    pub last_active_tick: u64,
    #[serde(default)]
    pub medals: Vec<String>,
    #[serde(default)]
    pub capitals_taken: u32,
    #[serde(default)]
    pub battles_won: u32,
    #[serde(default)]
    pub nukes: u32,
    #[serde(default)]
    pub war_economy: bool,
    #[serde(default)]
    pub grudges: Vec<Cid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CountryPublic {
    pub cid: Cid,
    pub alive: bool,
    pub is_ai: bool,
    pub username: Option<String>,
    pub score: f64,
    pub provinces: u32,
    pub controlled: u32,
    pub at_war: bool,
    #[serde(default)]
    pub ai_personality: String,
    #[serde(default)]
    pub tech_industry: u8,
    #[serde(default)]
    pub tech_arms: u8,
    #[serde(default)]
    pub tech_logistics: u8,
    #[serde(default)]
    pub war_weariness: f32,
    #[serde(default)]
    pub refugees: f64,
    #[serde(default)]
    pub medals: Vec<String>,
    #[serde(default)]
    pub capitals_taken: u32,
    #[serde(default)]
    pub battles_won: u32,
    #[serde(default)]
    pub nukes: u32,
    #[serde(default)]
    pub war_economy: bool,
    #[serde(default)]
    pub grudges: Vec<Cid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum UnitKind { Infantry, Armor, Artillery, Air, Navy, Missile, Special }

impl UnitKind {
    pub fn speed_km(&self) -> f64 {
        match self {
            UnitKind::Infantry => 230.0, UnitKind::Armor => 340.0, UnitKind::Artillery => 190.0,
            UnitKind::Air => 950.0, UnitKind::Navy => 520.0, UnitKind::Missile => 0.0,
            UnitKind::Special => 280.0,
        }
    }
    pub fn is_air(&self) -> bool { matches!(self, UnitKind::Air) }
    pub fn is_naval(&self) -> bool { matches!(self, UnitKind::Navy) }
    pub fn is_missile(&self) -> bool { matches!(self, UnitKind::Missile) }
    pub fn is_special(&self) -> bool { matches!(self, UnitKind::Special) }
    pub fn is_ground(&self) -> bool { matches!(self, UnitKind::Infantry | UnitKind::Armor | UnitKind::Artillery | UnitKind::Special) }
    pub fn recruit_cost(&self) -> (f64, f64) {
        match self {
            UnitKind::Infantry => (220.0, 900.0),
            UnitKind::Armor => (620.0, 1400.0),
            UnitKind::Artillery => (380.0, 700.0),
            UnitKind::Air => (900.0, 500.0),
            UnitKind::Navy => (1100.0, 600.0),
            UnitKind::Missile => (1400.0, 300.0),
            UnitKind::Special => (520.0, 300.0),
        }
    }
    pub fn recruit_ticks(&self) -> u32 {
        match self { UnitKind::Infantry => 5, UnitKind::Armor => 8, UnitKind::Artillery => 6, UnitKind::Air => 10, UnitKind::Navy => 12, UnitKind::Missile => 14, UnitKind::Special => 7 }
    }
    pub fn power(&self) -> f32 {
        match self { UnitKind::Infantry => 10.0, UnitKind::Armor => 19.0, UnitKind::Artillery => 15.0, UnitKind::Air => 24.0, UnitKind::Navy => 22.0, UnitKind::Missile => 20.0, UnitKind::Special => 26.0 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum UnitState { Idle, Moving, Attacking, Defending, Retreating }

fn default_stance() -> String { "hold".to_string() }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Unit {
    pub id: u64,
    pub owner: Cid,
    pub kind: UnitKind,
    pub strength: f32,
    pub morale: f32,
    pub supply: f32,
    pub location: Pid,
    pub route: Vec<Pid>,
    pub route_idx: usize,
    pub progress: f32,
    pub state: UnitState,
    pub target: Option<Pid>,
    pub created_tick: u64,
    /// Army/front stance: hold, advance, push, fallback, reserve.
    #[serde(default = "default_stance")]
    pub stance: String,
    /// Naval/air mission: bombing, superiority, patrol, blockade.
    #[serde(default)]
    pub mission: Option<String>,
    #[serde(default)]
    pub xp: f32,
    #[serde(default)]
    pub general: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct UnitView {
    pub id: u64,
    pub owner: Cid,
    pub kind: UnitKind,
    pub strength: f32,
    pub morale: f32,
    pub supply: f32,
    pub location: Pid,
    pub route: Vec<Pid>,
    pub route_idx: usize,
    pub progress: f32,
    pub state: UnitState,
    pub target: Option<Pid>,
    #[serde(default = "default_stance")]
    pub stance: String,
    #[serde(default)]
    pub mission: Option<String>,
    #[serde(default)]
    pub xp: f32,
    #[serde(default)]
    pub general: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Army {
    pub id: u64,
    pub owner: Cid,
    pub name: String,
    pub unit_ids: Vec<u64>,
    pub stance: String,
    #[serde(default)]
    pub front_country: Option<Cid>,
    #[serde(default)]
    pub plan_id: Option<u64>,
    #[serde(default)]
    pub general: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BattlePlan {
    pub id: u64,
    pub owner: Cid,
    #[serde(default)]
    pub army_id: Option<u64>,
    pub target_country: Cid,
    /// offensive, fallback, encircle, hold, invasion, air_zone
    pub kind: String,
    #[serde(default)]
    pub targets: Vec<Pid>,
    /// Drawn line/arrow points as [lon, lat] pairs.
    #[serde(default)]
    pub points: Vec<[f32; 2]>,
    /// planning, executing, paused, done, cancelled
    pub state: String,
    pub planning: f32,
    pub progress: f32,
    pub created_tick: u64,
    #[serde(default)]
    pub execute_tick: Option<u64>,
    #[serde(default)]
    pub started_tick: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FrontlineView {
    pub a: Cid,
    pub b: Cid,
    /// Border provinces on both sides, de-duplicated.
    pub pids: Vec<Pid>,
    /// Cross-border adjacency pairs [pid_a, pid_b].
    pub edges: Vec<[Pid; 2]>,
    pub a_power: f32,
    pub b_power: f32,
    /// Positive pushes toward b, negative toward a. 0 = balanced.
    pub pressure: f32,
    pub pushing: Option<Cid>,
    pub a_stance: String,
    pub b_stance: String,
    /// Border provinces of the viewer's side without a friendly unit on them.
    pub gaps: u32,
    pub contact: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Pocket {
    pub id: u64,
    /// Country whose cut-off provinces form this pocket.
    pub cid: Cid,
    pub pids: Vec<Pid>,
    /// Supply ring 0..100, shrinks while closed.
    pub ring: f32,
    pub closed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Coalition {
    pub id: u64,
    pub hegemon: Cid,
    pub members: Vec<Cid>,
    pub formed_tick: u64,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SeasonRecord {
    pub season: u32,
    pub ended_tick: u64,
    pub winner_cid: Option<Cid>,
    pub winner_name: String,
    pub top_score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Guarantee {
    pub guarantor: Cid,
    pub protected: Cid,
    pub since_tick: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct IntelReport {
    pub id: u64,
    pub tick: u64,
    pub owner: Cid,
    pub target: Cid,
    pub mission: String,
    pub target_pid: Option<Pid>,
    pub text_fa: String,
    pub text_en: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ChatMessage {
    pub id: u64,
    pub tick: u64,
    pub from: Cid,
    pub channel: String,
    #[serde(default)]
    pub to: Option<Cid>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorldEventActive {
    pub id: u64,
    pub kind: String,
    pub title_fa: String,
    pub title_en: String,
    pub pid: Option<Pid>,
    pub until_tick: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Closure {
    pub id: String,
    pub until_tick: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Strike {
    pub id: u64,
    pub tick: u64,
    pub pid: Pid,
    pub owner: Cid,
    pub kind: String,
    pub damage: f32,
    pub intercepted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StraitStatus {
    pub id: String,
    pub name: String,
    pub fa: String,
    pub lon: f32,
    pub lat: f32,
    pub blocked_by: Option<Cid>,
    #[serde(default)]
    pub closed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Battle {
    pub pid: Pid,
    pub attacker: Cid,
    pub defender: Cid,
    /// Attacker progress toward taking the province, 0..100.
    pub control: f32,
    pub attacker_casualties: f64,
    pub defender_casualties: f64,
    pub started_tick: u64,
    pub attackers: u32,
    pub defenders: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct QueueItem {
    pub id: u64,
    pub kind: String,
    pub province: Pid,
    pub ticks_left: u32,
    pub total_ticks: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PeaceOffer {
    pub id: u64,
    pub from: Cid,
    pub to: Cid,
    pub take: Vec<Pid>,
    pub created_tick: u64,
    pub ai_decide_tick: Option<u64>,
    #[serde(default)]
    pub reparations: f64,
    #[serde(default)]
    pub demilitarized: Vec<Pid>,
    #[serde(default)]
    pub guarantees: Vec<Cid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PeaceOfferView {
    pub id: u64,
    pub from: Cid,
    pub to: Cid,
    pub take: Vec<Pid>,
    #[serde(default)]
    pub reparations: f64,
    #[serde(default)]
    pub demilitarized: Vec<Pid>,
    #[serde(default)]
    pub guarantees: Vec<Cid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AllianceOffer {
    pub id: u64,
    pub from: Cid,
    pub to: Cid,
    pub created_tick: u64,
    pub ai_decide_tick: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AllianceOfferView {
    pub id: u64,
    pub from: Cid,
    pub to: Cid,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GameEvent {
    pub id: u64,
    pub tick: u64,
    pub kind: String,
    pub text_fa: String,
    pub text_en: String,
    pub pid: Option<Pid>,
    pub cid: Option<Cid>,
    pub severity: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TradeRoute {
    pub from: Pid,
    pub to: Pid,
    pub a: Cid,
    pub b: Cid,
    pub active: bool,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RankingRow {
    pub cid: Cid,
    pub score: f64,
    pub provinces: u32,
    pub controlled: u32,
    pub alive: bool,
    pub username: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PendingOrder {
    pub id: u64,
    pub actor: Cid,
    pub order: Order,
    pub execute_tick: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Anomaly {
    pub id: u64,
    pub tick: u64,
    pub cid: Option<Cid>,
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BalanceReport {
    pub seasons: u32,
    pub ticks: u32,
    pub tier_wins: Vec<u32>,
    pub avg_wars: f64,
    pub avg_top_score: f64,
    pub determinism_hash: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OrderRecord {
    pub seq: u64,
    pub tick: u64,
    pub actor: Cid,
    pub order: serde_json::Value,
    pub ok: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Order {
    Move { unit_id: u64, target: Pid },
    Attack { unit_id: u64, target: Pid },
    Defend { unit_id: u64 },
    Retreat { unit_id: u64 },
    Recruit { province: Pid, kind: UnitKind },
    Build { province: Pid, building: String },
    DeclareWar { target_country: Cid },
    ProposePeace { target_country: Cid, take: Vec<Pid> },
    RespondPeace { from_country: Cid, accept: bool },
    ProposeAlliance { target_country: Cid },
    RespondAlliance { from_country: Cid, accept: bool },
    Sanction { target_country: Cid },
    /// Set army/front stance: hold, advance, push, fallback, reserve.
    SetStance { army_id: u64, stance: String },
    /// Assign an army to a war border; server spreads units and fills gaps.
    AssignFront { army_id: u64, target_country: Cid },
    /// Draw a battle plan on the map (offensive, fallback, encircle, hold, invasion, air_zone).
    PlanCreate {
        kind: String,
        target_country: Cid,
        #[serde(default)]
        army_id: Option<u64>,
        #[serde(default)]
        targets: Vec<Pid>,
        #[serde(default)]
        points: Vec<[f32; 2]>,
        #[serde(default)]
        execute_tick: Option<u64>,
    },
    /// Live plan control: execute, pause, resume, cancel, edit (points/targets/execute_tick).
    PlanControl {
        plan_id: u64,
        action: String,
        #[serde(default)]
        points: Option<Vec<[f32; 2]>>,
        #[serde(default)]
        targets: Option<Vec<Pid>>,
        #[serde(default)]
        execute_tick: Option<u64>,
    },
    /// Break an alliance; the betrayed country remembers the betrayal.
    BreakAlliance { target_country: Cid },
    /// Toggle war economy (conversion) while at war.
    SetWarEconomy { enabled: bool },
    /// Assign a general to an army.
    AssignGeneral { army_id: u64, name: String },
    /// Special forces covert operation against a target province.
    CovertOp { unit_id: u64, target: Pid, mission: String },
    /// Amphibious landing by a ground unit from a coastal province onto an enemy coast.
    AmphibiousAssault { unit_id: u64, target: Pid },
    /// Espionage mission: mission = recon | sabotage against target_country.
    Spy { target_country: Cid, mission: String },
    /// Nuclear programme: action = develop | launch (target pid for launch).
    Nuclear { action: String, #[serde(default)] target: Option<Pid> },
    /// Deep peace treaty: ceded provinces, reparations, demilitarized zones, guarantors.
    ProposeTreaty {
        target_country: Cid,
        take: Vec<Pid>,
        #[serde(default)]
        reparations: f64,
        #[serde(default)]
        demilitarized: Vec<Pid>,
        #[serde(default)]
        guarantees: Vec<Cid>,
    },
    /// Queue an offline/scheduled order to execute after delay_ticks realtime ticks.
    Schedule { delay_ticks: u64, order: Box<Order> },
    /// Chat message: channel = world | alliance | private (to country).
    Chat { channel: String, #[serde(default)] to: Option<Cid>, text: String },
    /// Occupation policy: collaborate | repress on an occupied province you control.
    Govern { province: Pid, policy: String },
    /// Start small tech tree research: branch = industry | arms | logistics.
    Research { branch: String },
    /// Air wing mission: kind = superiority | bombing.
    AirMission { unit_id: u64, target: Pid, kind: String },
    /// Naval mission: kind = patrol | blockade.
    NavalMission { unit_id: u64, target: Pid, kind: String },
    /// Missile battery launch at an enemy province.
    LaunchMissile { unit_id: u64, target: Pid },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GameState {
    pub seed: u64,
    pub tick: u64,
    pub seq: u64,
    pub speed: f32,
    pub kind: String,
    pub next_unit_id: u64,
    pub next_event_id: u64,
    pub next_offer_id: u64,
    pub next_queue_id: u64,
    pub provinces: Vec<ProvinceState>,
    pub countries: Vec<CountryState>,
    pub units: HashMap<u64, Unit>,
    pub battles: HashMap<Pid, Battle>,
    pub wars: BTreeSet<(Cid, Cid)>,
    pub alliances: BTreeSet<(Cid, Cid)>,
    pub sanctions: BTreeSet<(Cid, Cid)>,
    pub peace_offers: Vec<PeaceOffer>,
    pub alliance_offers: Vec<AllianceOffer>,
    pub events: Vec<GameEvent>,
    pub trade_routes: Vec<TradeRoute>,
    pub finished: bool,
    pub order_log: Vec<OrderRecord>,
    pub rng_counter: u64,
    #[serde(default)]
    pub contacts: HashMap<Cid, HashMap<u64, Contact>>,
    #[serde(default)]
    pub armies: HashMap<u64, Army>,
    #[serde(default)]
    pub plans: HashMap<u64, BattlePlan>,
    #[serde(default)]
    pub pockets: Vec<Pocket>,
    #[serde(default)]
    pub next_army_id: u64,
    #[serde(default)]
    pub next_plan_id: u64,
    #[serde(default)]
    pub strikes: Vec<Strike>,
    #[serde(default)]
    pub next_strike_id: u64,
    #[serde(default = "default_oil_price")]
    pub oil_price: f64,
    #[serde(default = "default_tension")]
    pub world_tension: f32,
    #[serde(default)]
    pub world_events: Vec<WorldEventActive>,
    #[serde(default)]
    pub closed_straits: Vec<Closure>,
    #[serde(default)]
    pub chat: Vec<ChatMessage>,
    #[serde(default)]
    pub next_chat_id: u64,
    #[serde(default)]
    pub pending_orders: Vec<PendingOrder>,
    #[serde(default)]
    pub next_pending_id: u64,
    #[serde(default)]
    pub anomalies: Vec<Anomaly>,
    #[serde(default)]
    pub next_anomaly_id: u64,
    #[serde(default)]
    pub order_tick: HashMap<Cid, (u64, u32)>,
    #[serde(default)]
    pub invalid_tick: HashMap<Cid, (u64, u32)>,
    #[serde(default)]
    pub coalitions: Vec<Coalition>,
    #[serde(default)]
    pub season_history: Vec<SeasonRecord>,
    #[serde(default)]
    pub guarantees: Vec<Guarantee>,
    #[serde(default)]
    pub intel_reports: Vec<IntelReport>,
    #[serde(default)]
    pub next_intel_id: u64,
    #[serde(default = "default_food_price")]
    pub food_price: f64,
    #[serde(default = "default_goods_price")]
    pub goods_price: f64,
    #[serde(default)]
    pub initial_picks: Vec<(Cid, String, String)>,
}

fn default_oil_price() -> f64 { 60.0 }
fn default_food_price() -> f64 { 20.0 }
fn default_goods_price() -> f64 { 30.0 }
fn default_tension() -> f32 { 15.0 }

/// Last-known enemy contact kept for a viewer after the unit leaves sensor range.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Contact {
    pub unit_id: u64,
    pub owner: Cid,
    pub kind: UnitKind,
    pub pid: Pid,
    pub last_seen_tick: u64,
    pub strength_est: f32,
    pub stale: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PlayerView {
    pub spectator: bool,
    pub your_country: Option<Cid>,
    pub tick: u64,
    pub seq: u64,
    pub speed: f32,
    pub finished: bool,
    pub ranking: Vec<RankingRow>,
    pub countries: Vec<CountryPublic>,
    pub provinces: Vec<ProvinceState>,
    pub units: Vec<UnitView>,
    pub battles: Vec<Battle>,
    pub wars: Vec<[Cid; 2]>,
    pub alliances: Vec<[Cid; 2]>,
    pub sanctions: Vec<[Cid; 2]>,
    pub peace_offers: Vec<PeaceOfferView>,
    pub alliance_offers: Vec<AllianceOfferView>,
    pub resources: Option<CountryResources>,
    pub queues: Vec<QueueItem>,
    pub events: Vec<GameEvent>,
    pub trade_routes: Vec<TradeRoute>,
    #[serde(default)]
    pub contacts: Vec<Contact>,
    #[serde(default)]
    pub armies: Vec<Army>,
    #[serde(default)]
    pub plans: Vec<BattlePlan>,
    #[serde(default)]
    pub frontlines: Vec<FrontlineView>,
    #[serde(default)]
    pub pockets: Vec<Pocket>,
    #[serde(default)]
    pub strikes: Vec<Strike>,
    #[serde(default)]
    pub straits: Vec<StraitStatus>,
    #[serde(default)]
    pub oil_price: f64,
    #[serde(default)]
    pub world_tension: f32,
    #[serde(default)]
    pub world_events: Vec<WorldEventActive>,
    #[serde(default)]
    pub chat: Vec<ChatMessage>,
    #[serde(default)]
    pub pending_orders: Vec<PendingOrder>,
    #[serde(default)]
    pub coalitions: Vec<Coalition>,
    #[serde(default)]
    pub intel_reports: Vec<IntelReport>,
    #[serde(default)]
    pub food_price: f64,
    #[serde(default)]
    pub goods_price: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct StateDelta {
    pub seq: u64,
    pub tick: u64,
    pub ops: Vec<DeltaOp>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum DeltaOp {
    SetResources { country: Cid, resources: CountryResources },
    SetProvince { pid: Pid, province: ProvinceState },
    UpsertUnit { unit: UnitView },
    RemoveUnit { unit_id: u64 },
    SetBattle { pid: Pid, battle: Option<Battle> },
    SetDiplomacy {
        wars: Vec<[Cid; 2]>,
        alliances: Vec<[Cid; 2]>,
        sanctions: Vec<[Cid; 2]>,
        peace_offers: Vec<PeaceOfferView>,
        alliance_offers: Vec<AllianceOfferView>,
    },
    SetQueues { queues: Vec<QueueItem> },
    AddEvent { event: GameEvent },
    SetCountry { country: CountryPublic },
    SetRanking { ranking: Vec<RankingRow> },
    SetTradeRoutes { routes: Vec<TradeRoute> },
    SetContacts { contacts: Vec<Contact> },
    SetArmies { armies: Vec<Army> },
    SetPlans { plans: Vec<BattlePlan> },
    SetFrontlines { frontlines: Vec<FrontlineView> },
    SetPockets { pockets: Vec<Pocket> },
    SetStrikes { strikes: Vec<Strike> },
    SetStraits { straits: Vec<StraitStatus> },
    SetMarket { oil_price: f64, world_tension: f32, #[serde(default)] food_price: f64, #[serde(default)] goods_price: f64 },
    SetWorldEvents { events: Vec<WorldEventActive> },
    SetChat { chat: Vec<ChatMessage> },
    SetPendingOrders { pending: Vec<PendingOrder> },
    SetCoalitions { coalitions: Vec<Coalition> },
    SetIntelReports { reports: Vec<IntelReport> },
    SetFinished { finished: bool },
}
