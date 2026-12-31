import type { User, PlayerView, StateDelta, Order, Lang } from './types';

const TOKEN_KEY = 'ironfront_token_v2';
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

async function request<T>(path: string, opts: { method?: string; body?: any; auth?: boolean; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.auth !== false && token) headers['Authorization'] = `Bearer ${token}`;
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 15000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
  } catch (e: any) {
    clearTimeout(timer);
    if (e?.name === 'AbortError') throw new ApiError(0, 'timeout');
    throw new ApiError(0, 'network');
  }
  clearTimeout(timer);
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
export async function apiPickCountry(cid: number): Promise<{ ok: boolean; cid: number }> {
  return request('/api/world/pick', { body: { cid } });
}
export async function apiSnapshot(): Promise<{ view: PlayerView }> {
  return request('/api/world/snapshot', { auth: true });
}
export async function apiProfile(): Promise<any> {
  return request('/api/world/profile', { auth: true });
}
export async function apiReplay(verify = false): Promise<any> {
  return request(`/api/world/replay${verify ? '?verify=1' : ''}`, { auth: false });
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
        const idx = next.units.findIndex((x: any) => x.id === u.id);
        if (idx >= 0) next.units[idx] = u; else { next.units.push(u); next.units.sort((a: any, b: any) => a.id - b.id); }
        break;
      }
      case 'remove_unit': next.units = next.units.filter((u: any) => u.id !== op.unit_id); break;
      case 'set_battle': {
        next.battles = next.battles.filter((b: any) => b.pid !== op.pid);
        if (op.battle) { next.battles.push(op.battle); next.battles.sort((a: any, b: any) => a.pid - b.pid); }
        break;
      }
      case 'set_diplomacy':
        next.wars = op.wars; next.alliances = op.alliances; next.sanctions = op.sanctions;
        next.peace_offers = op.peace_offers; next.alliance_offers = op.alliance_offers;
        break;
      case 'set_queues': next.queues = op.queues; break;
      case 'add_event':
        if (!next.events.some((e: any) => e.id === op.event.id)) next.events.push(op.event);
        if (next.events.length > 60) next.events.splice(0, next.events.length - 60);
        break;
      case 'set_country': {
        const c = op.country;
        if (next.countries[c.cid]) next.countries[c.cid] = c;
        break;
      }
      case 'set_ranking': next.ranking = op.ranking; break;
      case 'set_trade_routes': next.trade_routes = op.routes; break;
      case 'set_contacts': next.contacts = op.contacts || []; break;
      case 'set_armies': next.armies = op.armies || []; break;
      case 'set_plans': next.plans = op.plans || []; break;
      case 'set_frontlines': next.frontlines = op.frontlines || []; break;
      case 'set_pockets': next.pockets = op.pockets || []; break;
      case 'set_strikes': next.strikes = op.strikes || []; break;
      case 'set_straits': next.straits = op.straits || []; break;
      case 'set_market': next.oil_price = op.oil_price; next.world_tension = op.world_tension; next.food_price = op.food_price ?? next.food_price; next.goods_price = op.goods_price ?? next.goods_price; break;
      case 'set_world_events': next.world_events = op.events || []; break;
      case 'set_chat': next.chat = op.chat || []; break;
      case 'set_pending_orders': next.pending_orders = op.pending || []; break;
      case 'set_coalitions': next.coalitions = op.coalitions || []; break;
      case 'set_intel_reports': next.intel_reports = op.reports || []; break;
      case 'set_finished': next.finished = op.finished; break;
    }
  }
  next.seq = delta.seq;
  next.tick = delta.tick;
  return next;
}

export interface SocketHandlers {
  onHello?: (view: PlayerView) => void;
  onDelta?: (delta: StateDelta) => void;
  onAck?: (msg: any) => void;
  onStatus?: (status: 'connecting' | 'open' | 'closed' | 'reconnecting') => void;
}

export class GameSocket {
  private ws: WebSocket | null = null;
  private handlers: SocketHandlers;
  private closed = false;
  private retry = 0;
  private timer: any = null;

  constructor(handlers: SocketHandlers) {
    this.handlers = handlers;
    this.connect();
  }

  private connect() {
    if (this.closed) return;
    this.handlers.onStatus?.(this.retry ? 'reconnecting' : 'connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const qs = new URLSearchParams();
    if (token) qs.set('token', token);
    const url = `${proto}://${location.host}/ws${qs.toString() ? '?' + qs.toString() : ''}`;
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
      if (msg.type === 'hello') this.handlers.onHello?.(msg.view);
      else if (msg.type === 'delta') this.handlers.onDelta?.(msg.delta);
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

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

export interface SearchEntry {
  kind: 'country' | 'province' | 'city';
  id: number;
  lon: number;
  lat: number;
  nameFa: string;
  nameEn: string;
  subFa?: string;
  subEn?: string;
  zoom: number;
}

export function searchWorld(world: any, lang: Lang, query: string, limit = 8): SearchEntry[] {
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
        nameFa: c.fa || c.name, nameEn: c.name, subFa: 'کشور', subEn: 'Country', zoom: 11,
      });
    }
  }
  for (let i = 0; i < meta.provinces.length; i++) {
    const p = meta.provinces[i];
    const hay = `${p.name} ${p.fa}`.toLowerCase();
    if (hay.includes(q)) {
      const c = meta.countries[p.c];
      entries.push({
        kind: 'province', id: i, lon: p.lon, lat: p.lat,
        nameFa: p.fa || p.name, nameEn: p.name,
        subFa: c?.fa || '', subEn: c?.name || '', zoom: 24,
      });
      if (entries.length > 200) break;
    }
  }
  if (world.loaded.detail && world.points?.cities) {
    for (const c of world.points.cities) {
      const hay = `${c.n} ${c.fa}`.toLowerCase();
      if (hay.includes(q)) {
        const prov = meta.provinces[c.p];
        const country = prov ? meta.countries[prov.c] : null;
        entries.push({
          kind: 'city', id: c.p, lon: c.lon, lat: c.lat,
          nameFa: c.fa || c.n, nameEn: c.n,
          subFa: `شهر · ${country?.fa || ''}`, subEn: `City · ${country?.name || ''}`, zoom: 30,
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
