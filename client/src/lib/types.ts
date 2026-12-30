export type Lang = 'fa' | 'en';

export interface ResourceMeta { oil: number; gas: number; food: number; minerals: number }

export interface CountryMeta {
  id: string; name: string; fa: string; iso2: string; continent: string; subregion: string;
  economy: string; income: string; type?: string; sovereign: string;
  pop: number; gdp: number; area: number; lat: number; lon: number; capital: number | null;
  color: string; military: number; tier: number; disputed: boolean; res: ResourceMeta;
  provinceCount: number;
}

export interface ProvinceMeta {
  c: number; name: string; fa: string; type: string; lat: number; lon: number; area: number;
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
  seaZones: SeaZone[];
  seaEdges: [number, number, number][];
  portZones: [number, number][];
  straits: Strait[];
  hubs: number[];
  countryAdj?: [number, number][];
}

export interface CityPoint { n: string; fa: string; lat: number; lon: number; pop: number; cap: boolean; c: number; p: number }
export interface PortPoint { n: string; lat: number; lon: number; p: number; z?: number | null }
export interface AirportPoint { n: string; fa: string; code: string; lat: number; lon: number; p: number; k?: string }
export interface CuratedPoint { cat: string; name: string; fa: string; lat: number; lon: number; pid: number; c: number }

export interface PointsFile {
  cities: CityPoint[]; ports: PortPoint[]; airports: AirportPoint[]; curated: CuratedPoint[];
}

export interface LineFeature { l: number[][]; t?: string; r?: number; n?: string }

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
  provinceBBox: Float32Array; // 4 per province minLon,minLat,maxLon,maxLat
  countryBBox: Float32Array;
  loaded: { base: boolean; detail: boolean; roads: boolean };
}

// ---------- Server state types ----------
export interface ProvinceState {
  owner: number; controller: number; control: number; resistance: number; infra: number; defense: number;
  industry: number; fort: number; factory: number; farm: number; refinery: number; port: number;
  airbase: number; airdefense: number; recruitment: number;
}
export interface CountryPublic {
  cid: number; alive: boolean; is_ai: boolean; username: string | null; score: number;
  provinces: number; controlled: number; at_war: boolean;
}
export interface UnitView {
  id: number; owner: number; kind: 'infantry' | 'armor' | 'artillery' | 'air';
  strength: number; morale: number; supply: number; location: number; route: number[];
  route_idx: number; progress: number; state: string; target: number | null;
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
export interface OfferView { id: number; from: number; to: number; take?: number[] }
export interface RankingRow {
  cid: number; score: number; provinces: number; controlled: number; alive: boolean; username: string | null;
}
export interface CountryResources { money: number; oil: number; food: number; manpower: number }
export interface PlayerView {
  spectator: boolean; your_country: number | null; tick: number; seq: number; speed: number;
  room_kind: string; finished: boolean; ranking: RankingRow[]; countries: CountryPublic[];
  provinces: ProvinceState[]; units: UnitView[]; battles: Battle[];
  wars: [number, number][]; alliances: [number, number][]; sanctions: [number, number][];
  peace_offers: OfferView[]; alliance_offers: OfferView[];
  resources: CountryResources | null; queues: QueueItem[]; events: GameEvent[];
  trade_routes: TradeRoute[];
}
export interface DeltaOp { op: string; [k: string]: any }
export interface StateDelta { seq: number; tick: number; ops: DeltaOp[] }

export interface RoomPlayer {
  user_id: string; username: string; guest: boolean; cid: number | null;
  country_code: string; country_name: string; country_fa: string;
}
export interface RoomInfo {
  id: string; code: string; name: string; kind: 'quick' | 'season'; speed: number;
  max_players: number; private: boolean; status: 'lobby' | 'running' | 'finished';
  host_user: string; host_name: string; created_at: string; end_tick: number;
  tick: number; seq: number; players: RoomPlayer[];
}
export interface User { id: string; username: string; guest: boolean }
export interface ArchiveEntry {
  id: string; room_id: string; name: string; kind: string; speed: number; ended_at: string;
  winner_cid: number | null; winner_name: string | null;
  ranking: Array<{ cid: number; code: string; name: string; fa: string; score: number; provinces: number; controlled: number; username: string | null }>;
  summary: any;
}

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
  | { type: 'sanction'; target_country: number };
