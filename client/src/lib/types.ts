export type Lang = 'fa' | 'en';

export interface ResourceMeta { oil: number; gas: number; food: number; minerals: number }

export interface CountryMeta {
  id: string; name: string; fa: string; iso2: string; continent?: string;
  pop: number; gdp: number; area: number; lat: number; lon: number; capital: number | null;
  color: string; military: number; tier: number; disputed: boolean; res: ResourceMeta;
  provinceCount: number;
}

export interface ProvinceMeta {
  c: number; name: string; fa: string; lat: number; lon: number; area: number;
  pop: number; gdp: number; industry: number; terrain: string; port: number; air: number;
  cap: boolean; disputed: boolean; res: ResourceMeta; infra: number; defense: number;
}

export interface WorldMeta {
  version: string; generated: string; source?: string;
  bounds: { east: number; north: number; south: number; west: number };
  counts: Record<string, number>;
  countries: CountryMeta[];
  provinces: ProvinceMeta[];
}

export type Rings = number[][][]; // [province/country][ring][lon,lat,...]

export interface SeaZone {
  id?: number; name: string; fa: string; class: string; lat: number; lon: number;
  polys: number[][];
}

export interface Strait {
  id: string; name: string; fa: string; lat: number; lon: number; zones: number[];
}

export interface GraphFile {
  land: [number, number, number][];
  road: [number, number, number][];
  rail: [number, number, number][];
  air: [number, number, number][];
  seaEdges: [number, number, number][];
  portZones: [number, number][];
  straits: Strait[];
  hubs: number[];
  countryAdj?: [number, number][];
}

export interface CityPoint { n: string; fa: string; lat: number; lon: number; pop: number; cap: boolean; c: number; p: number }
export interface PortPoint { n?: string; lat: number; lon: number; p: number; z?: number | null }
export interface AirportPoint { n?: string; fa?: string; code: string; lat: number; lon: number; p: number; k?: string }
export interface CuratedPoint { cat: string; name: string; fa: string; lat: number; lon: number; pid: number; c: number }

export interface PointsFile {
  cities: CityPoint[]; ports: PortPoint[]; airports: AirportPoint[]; curated: CuratedPoint[];
}

export interface LineFeature { l: number[][]; r?: number; k?: number; }
export interface LakeFeature { n: string; fa: string; r: number; l: number[][][]; }

export interface WorldData {
  meta: WorldMeta;
  lod0: Rings;
  lod1: Rings;
  lod2: Rings;
  graph: GraphFile;
  seas: SeaZone[];
  points: PointsFile;
  roads: LineFeature[];
  rails: LineFeature[];
  rivers: LineFeature[];
  lakes: LakeFeature[];
  provinceBBox: Float32Array;
  countryBBox: Float32Array;
  loaded: { base: boolean; detail: boolean; roads: boolean };
}

// ---------- Server state types ----------
export interface ProvinceState {
  owner: number; controller: number; control: number; resistance: number; infra: number; defense: number;
  industry: number; fort: number; factory: number; farm: number; refinery: number; port: number;
  airbase: number; airdefense: number; recruitment: number; supply: number; collaboration: number; weather: string;
  demilitarized?: boolean; devastated?: boolean;
  highway?: number; railway?: number; bridge?: number; canal?: number; shipyard?: number;
}
export interface CountryPublic {
  cid: number; alive: boolean; is_ai: boolean; username: string | null; score: number;
  provinces: number; controlled: number; at_war: boolean; ai_personality?: string;
  tech_industry?: number; tech_arms?: number; tech_logistics?: number;
  war_weariness?: number; refugees?: number;
  medals?: string[]; capitals_taken?: number; battles_won?: number; nukes?: number; war_economy?: boolean; grudges?: number[];
}
export interface UnitView {
  id: number; owner: number; kind: 'infantry' | 'armor' | 'artillery' | 'air' | 'navy' | 'missile' | 'special';
  strength: number; morale: number; supply: number; location: number; route: number[];
  route_idx: number; progress: number; state: string; target: number | null;
  stance: string; mission?: string | null; xp?: number; general?: string;
}
export interface Army {
  id: number; owner: number; name: string; unit_ids: number[]; stance: string;
  front_country: number | null; plan_id: number | null; general?: string;
}
export interface BattlePlan {
  id: number; owner: number; army_id: number | null; target_country: number;
  kind: 'offensive' | 'fallback' | 'encircle' | 'hold' | 'invasion' | 'air_zone' | string;
  targets: number[]; points: [number, number][]; state: string; planning: number;
  progress: number; created_tick: number; execute_tick: number | null; started_tick: number | null;
}
export interface FrontlineView {
  a: number; b: number; pids: number[]; edges: [number, number][];
  a_power: number; b_power: number; pressure: number; pushing: number | null;
  a_stance: string; b_stance: string; gaps: number; contact: boolean;
}
export interface Pocket {
  id: number; cid: number; pids: number[]; ring: number; closed: boolean;
}
export interface Strike {
  id: number; tick: number; pid: number; owner: number; kind: string; damage: number; intercepted: boolean;
}
export interface StraitStatus {
  id: string; name: string; fa: string; lon: number; lat: number; blocked_by: number | null; closed?: boolean;
}
export interface IntelReport {
  id: number; tick: number; owner: number; target: number; mission: string; target_pid: number | null; text_fa: string; text_en: string;
}
export interface ChatMessage {
  id: number; tick: number; from: number; channel: string; to?: number | null; text: string;
}
export interface Coalition {
  id: number; hegemon: number; members: number[]; formed_tick: number; active: boolean;
}
export interface PendingOrder {
  id: number; actor: number; order: any; execute_tick: number;
}
export interface WorldEventActive {
  id: number; kind: string; title_fa: string; title_en: string; pid: number | null; until_tick: number;
}
export interface Battle {
  pid: number; attacker: number; defender: number; control: number;
  attacker_casualties: number; defender_casualties: number; started_tick: number;
  attackers: number; defenders: number;
}
export interface QueueItem { id: number; kind: string; province: number; ticks_left: number; total_ticks: number }
export interface GameEvent {
  id: number; tick: number; kind: string; text_fa: string; text_en: string;
  pid: number | null; cid: number | null; severity: number;
}
export interface TradeRoute { from: number; to: number; a: number; b: number; active: boolean; value: number }
export interface Contact {
  unit_id: number; owner: number; kind: 'infantry' | 'armor' | 'artillery' | 'air'; pid: number;
  last_seen_tick: number; strength_est: number; stale: boolean;
}
export interface OfferView { id: number; from: number; to: number; take?: number[]; reparations?: number; demilitarized?: number[]; guarantees?: number[] }
export interface RankingRow {
  cid: number; score: number; provinces: number; controlled: number; alive: boolean; username: string | null;
}
export interface CountryResources { money: number; oil: number; food: number; manpower: number }
export interface PlayerView {
  spectator: boolean; your_country: number | null; tick: number; seq: number; speed: number;
  finished: boolean; ranking: RankingRow[]; countries: CountryPublic[];
  provinces: ProvinceState[]; units: UnitView[]; battles: Battle[];
  wars: [number, number][]; alliances: [number, number][]; sanctions: [number, number][];
  peace_offers: OfferView[]; alliance_offers: OfferView[];
  resources: CountryResources | null; queues: QueueItem[]; events: GameEvent[];
  trade_routes: TradeRoute[]; contacts: Contact[];
  armies: Army[]; plans: BattlePlan[]; frontlines: FrontlineView[]; pockets: Pocket[];
  strikes: Strike[]; straits: StraitStatus[];
  oil_price: number; world_tension: number; world_events: WorldEventActive[]; chat: ChatMessage[];
  pending_orders: PendingOrder[];
  coalitions: Coalition[];
  intel_reports: IntelReport[];
  food_price: number; goods_price: number;
}
export interface DeltaOp { op: string; [k: string]: any }
export interface StateDelta { seq: number; tick: number; ops: DeltaOp[] }

export interface User { id: string; username: string }

export type Order =
  | { type: 'move'; unit_id: number; target: number }
  | { type: 'attack'; unit_id: number; target: number }
  | { type: 'defend'; unit_id: number }
  | { type: 'retreat'; unit_id: number }
  | { type: 'recruit'; province: number; kind: string }
  | { type: 'build'; province: number; building: string }
  | { type: 'declare_war'; target_country: number }
  | { type: 'propose_peace'; target_country: number; take: number[] }
  | { type: 'respond_peace'; from_country: number; accept: boolean }
  | { type: 'propose_alliance'; target_country: number }
  | { type: 'respond_alliance'; from_country: number; accept: boolean }
  | { type: 'sanction'; target_country: number }
  | { type: 'set_stance'; army_id: number; stance: string }
  | { type: 'assign_front'; army_id: number; target_country: number }
  | { type: 'plan_create'; kind: string; target_country: number; army_id?: number | null; targets: number[]; points: [number, number][]; execute_tick?: number | null }
  | { type: 'plan_control'; plan_id: number; action: string; points?: [number, number][] | null; targets?: number[] | null; execute_tick?: number | null }
  | { type: 'air_mission'; unit_id: number; target: number; kind: string }
  | { type: 'naval_mission'; unit_id: number; target: number; kind: string }
  | { type: 'launch_missile'; unit_id: number; target: number }
  | { type: 'research'; branch: string }
  | { type: 'govern'; province: number; policy: string }
  | { type: 'chat'; channel: string; to?: number | null; text: string }
  | { type: 'schedule'; delay_ticks: number; order: Order }
  | { type: 'spy'; target_country: number; mission: string }
  | { type: 'nuclear'; action: string; target?: number | null }
  | { type: 'propose_treaty'; target_country: number; take: number[]; reparations?: number; demilitarized?: number[]; guarantees?: number[] }
  | { type: 'set_war_economy'; enabled: boolean }
  | { type: 'assign_general'; army_id: number; name: string }
  | { type: 'covert_op'; unit_id: number; target: number; mission: string }
  | { type: 'amphibious_assault'; unit_id: number; target: number }
  | { type: 'break_alliance'; target_country: number };
