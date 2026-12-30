import type {
  User, RoomInfo, PlayerView, StateDelta, Order, ArchiveEntry, Lang,
} from './types';

const TOKEN_KEY = 'ironfront_token_v1';
let token: string | null = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch { token = null; }

export function getToken(): string | null { return token; }
export function setToken(t: string | null) {
  token = t;
  try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}

async function request<T>(path: string, opts: { method?: string; body?: any; auth?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false && token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(path, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });
  let data: any = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) throw new ApiError(res.status, data?.error || `http_${res.status}`);
  return data as T;
}

export async function apiRegister(username: string, password: string): Promise<{ token: string; user: User }> {
  return request('/api/auth/register', { body: { username, password }, auth: false });
}
export async function apiLogin(username: string, password: string): Promise<{ token: string; user: User }> {
  return request('/api/auth/login', { body: { username, password }, auth: false });
}
export async function apiGuest(name?: string): Promise<{ token: string; user: User }> {
  return request('/api/auth/guest', { body: { name: name || '' }, auth: false });
}
export async function apiMe(): Promise<User> {
  const r = await request<{ user: User }>('/api/me');
  return r.user;
}
export async function apiWorldStats(): Promise<any> { return request('/api/world/stats', { auth: false }); }
export async function apiListRooms(): Promise<RoomInfo[]> {
  const r = await request<{ rooms: RoomInfo[] }>('/api/rooms', { auth: false });
  return r.rooms;
}
export async function apiCreateRoom(body: {
  name?: string; kind?: string; speed?: number; max_players?: number; private?: boolean; season_days?: number;
}): Promise<RoomInfo> {
  const r = await request<{ room: RoomInfo }>('/api/rooms', { body });
  return r.room;
}
export async function apiJoinRoom(body: { code?: string; room_id?: string }): Promise<{ room: RoomInfo; reconnected?: boolean }> {
  return request('/api/rooms/join', { body });
}
export async function apiPickCountry(roomId: string, cid: number): Promise<RoomInfo> {
  const r = await request<{ room: RoomInfo }>(`/api/rooms/${roomId}/pick`, { body: { cid } });
  return r.room;
}
export async function apiStartRoom(roomId: string): Promise<RoomInfo> {
  const r = await request<{ room: RoomInfo }>(`/api/rooms/${roomId}/start`, { body: {} });
  return r.room;
}
export async function apiEndRoom(roomId: string): Promise<RoomInfo> {
  const r = await request<{ room: RoomInfo }>(`/api/rooms/${roomId}/end`, { body: {} });
  return r.room;
}
export async function apiGetRoom(roomId: string): Promise<RoomInfo> {
  const r = await request<{ room: RoomInfo }>(`/api/rooms/${roomId}`);
  return r.room;
}
export async function apiSnapshot(roomId: string): Promise<{ room: RoomInfo; view: PlayerView | null }> {
  return request(`/api/rooms/${roomId}/snapshot`, { auth: true });
}
export async function apiArchive(): Promise<ArchiveEntry[]> {
  const r = await request<{ archives: ArchiveEntry[] }>('/api/archive', { auth: false });
  return r.archives;
}

export function applyDelta(view: PlayerView, delta: StateDelta): PlayerView {
  const next: PlayerView = view;
  for (const op of delta.ops) {
    switch (op.op) {
      case 'set_resources': next.resources = op.resources; break;
      case 'set_province': {
        const pid = op.pid as number;
        if (next.provinces[pid]) next.provinces[pid] = op.province;
        break;
      }
      case 'upsert_unit': {
        const u = op.unit;
        const idx = next.units.findIndex((x) => x.id === u.id);
        if (idx >= 0) next.units[idx] = u; else { next.units.push(u); next.units.sort((a, b) => a.id - b.id); }
        break;
      }
      case 'remove_unit': next.units = next.units.filter((u) => u.id !== op.unit_id); break;
      case 'set_battle': {
        next.battles = next.battles.filter((b) => b.pid !== op.pid);
        if (op.battle) { next.battles.push(op.battle); next.battles.sort((a, b) => a.pid - b.pid); }
        break;
      }
      case 'set_diplomacy':
        next.wars = op.wars; next.alliances = op.alliances; next.sanctions = op.sanctions;
        next.peace_offers = op.peace_offers; next.alliance_offers = op.alliance_offers;
        break;
      case 'set_queues': next.queues = op.queues; break;
      case 'add_event':
        if (!next.events.some((e) => e.id === op.event.id)) next.events.push(op.event);
        if (next.events.length > 60) next.events.splice(0, next.events.length - 60);
        break;
      case 'set_country': {
        const c = op.country;
        if (next.countries[c.cid]) next.countries[c.cid] = c;
        break;
      }
      case 'set_ranking': next.ranking = op.ranking; break;
      case 'set_trade_routes': next.trade_routes = op.routes; break;
      case 'set_finished': next.finished = op.finished; break;
    }
  }
  next.seq = delta.seq;
  next.tick = delta.tick;
  return next;
}

export interface SocketHandlers {
  onHello?: (view: PlayerView, room: RoomInfo) => void;
  onDelta?: (delta: StateDelta) => void;
  onRoom?: (room: RoomInfo) => void;
  onAck?: (msg: any) => void;
  onStatus?: (status: 'connecting' | 'open' | 'closed' | 'reconnecting') => void;
}

export class GameSocket {
  private roomId: string;
  private ws: WebSocket | null = null;
  private handlers: SocketHandlers;
  private closed = false;
  private retry = 0;
  private timer: any = null;
  private spectate: boolean;

  constructor(roomId: string, handlers: SocketHandlers, spectate = false) {
    this.roomId = roomId;
    this.handlers = handlers;
    this.spectate = spectate;
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    this.handlers.onStatus?.(this.retry ? 'reconnecting' : 'connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const qs = new URLSearchParams();
    if (token && !this.spectate) qs.set('token', token);
    if (this.spectate) qs.set('spectate', '1');
    const url = `${proto}://${location.host}/ws/${this.roomId}?${qs.toString()}`;
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.handlers.onStatus?.('open'); };
    ws.onmessage = (ev) => {
      let msg: any;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'hello') this.handlers.onHello?.(msg.view, msg.room);
      else if (msg.type === 'delta') this.handlers.onDelta?.(msg.delta);
      else if (msg.type === 'room') this.handlers.onRoom?.(msg.room);
      else if (msg.type === 'ack') this.handlers.onAck?.(msg);
    };
    ws.onclose = () => {
      this.handlers.onStatus?.('closed');
      if (!this.closed) this.scheduleReconnect();
    };
    ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
  }

  private scheduleReconnect() {
    if (this.closed) return;
    const delay = Math.min(5000, 500 * Math.pow(1.6, this.retry++));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), delay);
  }

  sendOrder(order: Order) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'order', order }));
      return true;
    }
    return false;
  }

  sendRaw(obj: any) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

export interface SearchEntry {
  kind: 'country' | 'province' | 'city' | 'point';
  id: number;
  lon: number;
  lat: number;
  nameFa: string;
  nameEn: string;
  subFa?: string;
  subEn?: string;
  zoom: number;
}

export function searchWorld(world: any, lang: Lang, query: string, limit = 12): SearchEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const entries: SearchEntry[] = [];
  const meta = world.meta;
  for (let i = 0; i < meta.countries.length; i++) {
    const c = meta.countries[i];
    const cap = c.capital !== null ? meta.provinces[c.capital] : null;
    const hay = `${c.name} ${c.fa} ${c.id} ${c.iso2}`.toLowerCase();
    if (hay.includes(q)) {
      entries.push({
        kind: 'country', id: i, lon: cap ? cap.lon : c.lon, lat: cap ? cap.lat : c.lat,
        nameFa: c.fa || c.name, nameEn: c.name, subFa: `کشور · ${c.id}`, subEn: `Country · ${c.id}`,
        zoom: 10,
      });
    }
  }
  const qFa = q;
  for (let i = 0; i < meta.provinces.length; i++) {
    const p = meta.provinces[i];
    const hay = `${p.name} ${p.fa}`.toLowerCase();
    if (hay.includes(qFa)) {
      const c = meta.countries[p.c];
      entries.push({
        kind: 'province', id: i, lon: p.lon, lat: p.lat,
        nameFa: p.fa || p.name, nameEn: p.name,
        subFa: `استان · ${c?.fa || ''}`, subEn: `Province · ${c?.name || ''}`,
        zoom: 34,
      });
      if (entries.length > 200) break;
    }
  }
  if (world.loaded.detail && world.points?.cities) {
    for (const c of world.points.cities) {
      const hay = `${c.n} ${c.fa}`.toLowerCase();
      if (hay.includes(qFa)) {
        const prov = meta.provinces[c.p];
        const country = prov ? meta.countries[prov.c] : null;
        entries.push({
          kind: 'city', id: c.p, lon: c.lon, lat: c.lat,
          nameFa: c.fa || c.n, nameEn: c.n,
          subFa: `شهر · ${country?.fa || ''}`, subEn: `City · ${country?.name || ''}`,
          zoom: 48,
        });
        if (entries.length > 400) break;
      }
    }
  }
  const score = (e: SearchEntry): number => {
    const fa = e.nameFa.toLowerCase(), en = e.nameEn.toLowerCase();
    if (fa === q || en === q) return 0;
    if (fa.startsWith(q) || en.startsWith(q)) return 1;
    if (e.kind === 'country') return 2;
    if (e.kind === 'city') return 3;
    return 4;
  };
  entries.sort((a, b) => score(a) - score(b));
  return entries.slice(0, limit);
}
