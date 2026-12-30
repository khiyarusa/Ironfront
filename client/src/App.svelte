<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { MapRenderer, defaultLayers, type Layers } from './lib/map';
  import { loadWorldBase, loadWorldDetail } from './lib/world';
  import { t, fmtNum, countryName } from './lib/i18n';
  import {
    getToken, setToken, apiMe, apiRegister, apiLogin, apiGuest, apiListRooms, apiCreateRoom,
    apiJoinRoom, apiPickCountry, apiStartRoom, apiEndRoom, apiSnapshot, apiArchive,
    GameSocket, applyDelta, searchWorld, type SearchEntry,
  } from './lib/api';
  import type { Lang, WorldData, PlayerView, RoomInfo, User, ArchiveEntry, Order, UnitView } from './lib/types';

  let canvas: HTMLCanvasElement;
  let map: MapRenderer | null = null;
  let world: WorldData | null = null;
  let lang: Lang = 'fa';
  let progress = 0;
  let progressKey = 'loadingWorld';
  let ready = false;
  let layers: Layers = { ...defaultLayers };
  let showLabels = true;
  let showLayers = false;
  let showCreator = false;
  let showRooms = false;
  let showDiplomacy = false;
  let toast = '';
  let toastTimer: any = null;

  const layerDefs: Array<[keyof Layers, string]> = [
    ['ownership', 'layerOwnership'],
    ['provinces', 'layerProvinces'],
    ['roads', 'layerRoads'],
    ['seas', 'layerSeas'],
    ['points', 'layerPoints'],
    ['terrain', 'layerTerrain'],
    ['live', 'layerLive'],
  ];

  // ---- Account ----
  let user: User | null = null;
  let showAuth = false;
  let authMode: 'login' | 'register' | 'guest' = 'login';
  let authName = '';
  let authPass = '';
  let authGuestName = '';
  let authError = '';
  let authBusy = false;

  // ---- Search ----
  let searchQuery = '';
  let searchFocus = false;
  let searchResults: SearchEntry[] = [];

  // ---- Rooms ----
  let roomsList: RoomInfo[] = [];
  let archiveList: ArchiveEntry[] = [];
  let roomsError = '';
  let joinCodeInput = '';
  let createName = '';
  let createKind: 'quick' | 'season' = 'quick';
  let createSpeed = 1;
  let createMaxPlayers = 8;
  let createPrivate = false;
  let createDays = 30;

  // ---- Current room / live game ----
  let room: RoomInfo | null = null;
  let view: PlayerView | null = null;
  let spectate = false;
  let socket: GameSocket | null = null;
  let wsStatus = 'disconnected';
  let lobbyCountryCid: number | null = null;
  let selectedPid: number | null = null;
  let selectedUnitId: number | null = null;
  let pendingProposal: { from: number; to: number; kind: 'move' | 'attack' } | null = null;
  let provinceTab: 'info' | 'orders' | 'diplomacy' = 'info';

  $: tr = (key: string) => t(lang, key);
  $: if (map) map.setLang(lang);
  $: if (map) map.setLayers(layers);
  $: if (map) map.setShowLabels(showLabels);
  $: if (map && world) map.setWorld(world);
  $: if (map) map.setRoom(room);
  $: if (map) map.setView(view);
  $: if (map) map.setSelection(selectedPid, selectedUnitId, pendingProposal);

  $: {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    }
  }

  $: searchResults = world && searchQuery.trim() ? searchWorld(world, lang, searchQuery, 10) : [];

  // Reactive province / room derivations (explicit args so Svelte tracks them).
  $: selectedProv = metaProv(world, selectedPid);
  $: selectedState = viewProv(view, selectedPid);
  $: selectedCountry = metaCountry(world, selectedProv ? selectedProv.c : null);
  $: ownerCountry = metaCountry(world, selectedState ? selectedState.owner : null);
  $: controllerCountry = metaCountry(world, selectedState ? selectedState.controller : null);
  $: provinceUnits = viewUnitsAt(view, selectedPid);
  $: selectedUnit = viewUnit(view, selectedUnitId);
  $: pendingProposal = computePending(view, selectedUnit, selectedState, selectedPid);
  $: myCountryCid = view ? view.your_country : null;
  $: myCountry = metaCountry(world, myCountryCid);
  $: lobbyCountry = metaCountry(world, lobbyCountryCid);
  $: topEvents = view ? view.events.slice(-3).reverse() : [];
  $: myOwned = !!(view && view.your_country !== null && selectedState && selectedState.controller === view.your_country);
  $: warWithSelected = isAtWarWith(selectedProv ? selectedProv.c : null, view);
  $: alliedWithSelected = isAlliedWith(selectedProv ? selectedProv.c : null, view);
  $: sanctionedWithSelected = isSanctioned(selectedState ? selectedState.controller : null, view);
  $: myRankNum = computeMyRank(view);
  $: myScore = computeMyScore(view);
  $: myPeaceOffers = view ? view.peace_offers.filter((o) => view && o.to === view.your_country) : [];
  $: myAllianceOffers = view ? view.alliance_offers.filter((o) => view && o.to === view.your_country) : [];

  function metaProv(w: WorldData | null, pid: number | null) {
    if (!w || pid === null) return null;
    return w.meta.provinces[pid] || null;
  }
  function metaCountry(w: WorldData | null, cid: number | null) {
    if (!w || cid === null || cid === undefined) return null;
    return w.meta.countries[cid] || null;
  }
  function viewProv(v: PlayerView | null, pid: number | null) {
    if (!v || pid === null) return null;
    return v.provinces[pid] || null;
  }
  function viewUnitsAt(v: PlayerView | null, pid: number | null): UnitView[] {
    if (!v || pid === null) return [];
    return v.units.filter((u) => u.location === pid);
  }
  function viewUnit(v: PlayerView | null, id: number | null): UnitView | null {
    if (!v || id === null) return null;
    return v.units.find((u) => u.id === id) || null;
  }

  function computePending(v: PlayerView | null, unit: UnitView | null, ps: any, pid: number | null) {
    if (!v || !unit || !ps || pid === null) return null;
    if (v.your_country === null || unit.owner !== v.your_country) return null;
    if (unit.location === pid) return null;
    const ctrl = ps.controller;
    const friendly = ctrl === v.your_country || v.alliances.some(([a, b]) =>
      (a === v.your_country && b === ctrl) || (b === v.your_country && a === ctrl));
    if (friendly) return { from: unit.location, to: pid, kind: 'move' as const };
    const atWar = v.wars.some(([a, b]) =>
      (a === unit.owner && b === ctrl) || (b === unit.owner && a === ctrl));
    if (atWar) return { from: unit.location, to: pid, kind: 'attack' as const };
    return null;
  }

  // ---- Helpers ----
  function ls(c: { name: string; fa: string } | null, lang: Lang): string {
    if (!c) return '—';
    return lang === 'fa' ? (c.fa || c.name) : c.name;
  }
  function showToast(msg: string) {
    toast = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast = ''; }, 2600);
  }
  function countryLabel(cid: number | null | undefined, l: Lang): string {
    if (!world || cid === null || cid === undefined) return '—';
    const c = world.meta.countries[cid];
    if (!c) return '—';
    return l === 'fa' ? (c.fa || c.name) : c.name;
  }
  function provLabel(pid: number): string {
    if (!world) return '—';
    const p = world.meta.provinces[pid];
    return p ? (lang === 'fa' ? (p.fa || p.name) : p.name) : '—';
  }
  function unitKindLabel(k: string): string {
    return tr('unit_' + k);
  }
  function buildingLabel(k: string): string {
    if (k.startsWith('recruit_')) return tr('unit_' + k.slice(8));
    return tr('building_' + k);
  }
  function terrainLabel(k: string, l: Lang): string {
    const key = 'terrain_' + k;
    const v = t(l, key);
    return v === key ? k : v;
  }
  function eventText(e: { text_fa: string; text_en: string }): string {
    return lang === 'fa' ? e.text_fa : e.text_en;
  }
  function isAtWarWith(cid: number | null, v: PlayerView | null): boolean {
    if (!v || v.your_country === null || cid === null) return false;
    const me = v.your_country;
    return v.wars.some(([a, b]) => (a === me && b === cid) || (b === me && a === cid));
  }
  function isAlliedWith(cid: number | null, v: PlayerView | null): boolean {
    if (!v || v.your_country === null || cid === null) return false;
    const me = v.your_country;
    return me === cid || v.alliances.some(([a, b]) => (a === me && b === cid) || (b === me && a === cid));
  }
  function isSanctioned(cid: number | null, v: PlayerView | null): boolean {
    if (!v || v.your_country === null || cid === null) return false;
    const me = v.your_country;
    return v.sanctions.some(([a, b]) => (a === me && b === cid) || (b === me && a === cid));
  }
  function computeMyRank(v: PlayerView | null): number {
    if (!v || v.your_country === null) return 0;
    return v.ranking.findIndex((r) => r.cid === v.your_country) + 1;
  }
  function computeMyScore(v: PlayerView | null): number {
    if (!v || v.your_country === null) return 0;
    return v.ranking.find((r) => r.cid === v.your_country)?.score || 0;
  }

  // ---- World load ----
  onMount(() => {
    map = new MapRenderer(canvas, {
      onTap: (pid, _lon, _lat) => handleMapTap(pid),
    });
    map.setShowLabels(showLabels);
    (window as any).__ironfrontMap = map;
    map.start();
    if (getToken()) {
      apiMe().then((u) => { user = u; }).catch(() => { setToken(null); });
    }
    (async () => {
      try {
        progress = 0; progressKey = 'loadingWorld';
        const w = await loadWorldBase((p) => { progress = p; });
        world = w;
        (window as any).__ironfrontWorld = w;
        map?.setWorld(w);
        ready = true;
        map?.fitWorld();
        progress = 45; progressKey = 'loadingDetail';
        await loadWorldDetail(w, (p) => { progress = p; });
        map?.refreshWorldData();
        progress = 100;
      } catch (e) {
        console.error('world load failed', e);
      }
    })();
    return () => { socket?.close(); map?.dispose(); };
  });

  onDestroy(() => {
    socket?.close();
    map?.dispose();
    clearTimeout(toastTimer);
  });

  // ---- Map interactions ----
  function handleMapTap(pid: number | null) {
    if (room && room.status === 'lobby') {
      if (pid !== null && world) {
        const p = world.meta.provinces[pid];
        if (p) lobbyCountryCid = p.c;
      }
      return;
    }
    if (pid === null) {
      selectedPid = null;
      return;
    }
    selectedPid = pid;
    provinceTab = 'info';
    if (view && selectedUnitId !== null) {
      const u = view.units.find((x) => x.id === selectedUnitId);
      if (!u) selectedUnitId = null;
    }
  }

  function toggleLang() {
    lang = lang === 'fa' ? 'en' : 'fa';
  }
  function toggleLayer(k: keyof Layers) { layers = { ...layers, [k]: !layers[k] }; }
  function zoom(f: number) { map?.zoomBy(f); }
  function resetView() { map?.fitWorld(); }

  function focusSearch(e: SearchEntry) {
    if (!map) return;
    if (e.kind === 'province') {
      selectedPid = e.id;
      map.flyTo(e.lon, e.lat, 22);
    } else if (e.kind === 'country') {
      map.flyTo(e.lon, e.lat, 9);
      if (world) {
        const c = world.meta.countries[e.id];
        if (c && c.capital !== null) selectedPid = c.capital;
      }
    } else {
      map.flyTo(e.lon, e.lat, 30);
    }
    searchFocus = false;
    searchQuery = '';
  }

  // ---- Auth ----
  function openAuth(mode: 'login' | 'register' | 'guest' = 'login') {
    authMode = mode; authError = ''; showAuth = true; showRooms = false;
  }
  async function submitAuth() {
    authError = ''; authBusy = true;
    try {
      let res: { token: string; user: User };
      if (authMode === 'guest') res = await apiGuest(authGuestName);
      else if (authMode === 'register') res = await apiRegister(authName.trim(), authPass);
      else res = await apiLogin(authName.trim(), authPass);
      setToken(res.token);
      user = res.user;
      showAuth = false;
      authPass = '';
      showRooms = true;
      await refreshRooms();
    } catch (e: any) {
      authError = e?.message || tr('serverError');
    } finally {
      authBusy = false;
    }
  }
  function logout() {
    setToken(null);
    user = null;
    leaveRoom();
    showRooms = false;
    showDiplomacy = false;
  }

  // ---- Rooms ----
  async function refreshRooms() {
    roomsError = '';
    try {
      const [r, a] = await Promise.all([apiListRooms(), apiArchive().catch(() => [])]);
      roomsList = r;
      archiveList = a;
    } catch (e: any) {
      roomsError = e?.message || tr('serverError');
    }
  }
  async function openRoomsPanel() {
    showRooms = !showRooms;
    if (showRooms) {
      showLayers = false;
      if (!user) openAuth('guest');
      else await refreshRooms();
    }
  }
  async function createRoom() {
    roomsError = '';
    if (!user) { openAuth('login'); return; }
    try {
      const r = await apiCreateRoom({
        name: createName || undefined, kind: createKind, speed: createSpeed,
        max_players: createMaxPlayers, private: createPrivate, season_days: createDays,
      });
      joinRoomObj(r);
    } catch (e: any) { roomsError = e?.message || tr('serverError'); }
  }
  async function joinByCode() {
    roomsError = '';
    if (!user) { openAuth('login'); return; }
    const code = joinCodeInput.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await apiJoinRoom({ code });
      joinRoomObj(res.room);
    } catch (e: any) { roomsError = e?.message || tr('serverError'); }
  }
  async function joinRoomClick(r: RoomInfo) {
    if (!user) { openAuth('login'); return; }
    roomsError = '';
    try {
      const res = await apiJoinRoom({ room_id: r.id });
      joinRoomObj(res.room);
    } catch (e: any) { roomsError = e?.message || tr('serverError'); }
  }
  function joinRoomObj(r: RoomInfo) {
    socket?.close(); socket = null; view = null; selectedPid = null; selectedUnitId = null;
    lobbyCountryCid = null; showRooms = false; showDiplomacy = false;
    room = r;
    map?.setView(null);
    if (r.status !== 'lobby') {
      spectate = false;
      enterLive(r.id, false);
    }
  }
  async function pickLobbyCountry() {
    if (!room || lobbyCountryCid === null) return;
    roomsError = '';
    try {
      const updated = await apiPickCountry(room.id, lobbyCountryCid);
      room = updated;
      lobbyCountryCid = null;
    } catch (e: any) { roomsError = e?.message || tr('serverError'); }
  }
  async function startLobby() {
    if (!room) return;
    roomsError = '';
    try {
      const updated = await apiStartRoom(room.id);
      room = updated;
      spectate = false;
      enterLive(room.id, false);
    } catch (e: any) { roomsError = e?.message || tr('serverError'); }
  }
  async function enterSpectate(r: RoomInfo) {
    if (r.status === 'lobby') { roomsError = tr('waiting'); return; }
    spectate = true;
    showRooms = false; showDiplomacy = false;
    room = r;
    enterLive(r.id, true);
  }
  async function endCurrentRoom() {
    if (!room) return;
    try {
      const updated = await apiEndRoom(room.id);
      room = updated;
      if (socket && view) {
        const snap = await apiSnapshot(room.id);
        if (snap.view) { view = snap.view; map?.setView(view); }
      }
    } catch (e: any) { showToast(e?.message || tr('serverError')); }
  }
  function spectateLobby() {
    if (!room) return;
    spectate = true;
    enterLive(room.id, true);
  }
  function enterLive(roomId: string, isSpectate: boolean) {
    socket?.close();
    wsStatus = 'connecting';
    socket = new GameSocket(roomId, {
      onHello: (v, info) => {
        view = { ...v };
        room = info;
        map?.setView(view);
        map?.setRoom(room);
      },
      onDelta: (delta) => {
        if (!view) return;
        view = { ...applyDelta(view, delta) };
        map?.setView(view);
      },
      onRoom: (info) => { room = info; },
      onAck: (msg) => {
        if (msg.ok) showToast(tr('actionAccepted'));
        else showToast(`${tr('actionFailed')}: ${msg.error || ''}`);
      },
      onStatus: (s) => { wsStatus = s; },
    }, isSpectate || spectate);
  }
  function leaveRoom() {
    socket?.close(); socket = null;
    view = null; room = null; spectate = false; selectedPid = null; selectedUnitId = null;
    lobbyCountryCid = null; pendingProposal = null; wsStatus = 'disconnected';
    map?.setView(null); map?.setRoom(null); map?.setSelection(null, null, null);
    showDiplomacy = false;
    if (user) { showRooms = true; refreshRooms(); }
  }

  // ---- Orders ----
  function sendOrder(order: Order) {
    if (!socket) { showToast(tr('serverError')); return false; }
    const ok = socket.sendOrder(order);
    if (!ok) showToast(tr('serverError'));
    return ok;
  }
  function selectUnit(u: UnitView) {
    selectedUnitId = selectedUnitId === u.id ? null : u.id;
    provinceTab = 'orders';
  }
  function confirmPending() {
    if (!selectedUnit || !pendingProposal) return;
    if (pendingProposal.kind === 'move') {
      if (sendOrder({ type: 'move', unit_id: selectedUnit.id, target: pendingProposal.to })) {
        selectedUnitId = null;
      }
    } else {
      if (sendOrder({ type: 'attack', unit_id: selectedUnit.id, target: pendingProposal.to })) {
        selectedUnitId = null;
      }
    }
  }
  function orderDefend() {
    if (!selectedUnit) return;
    sendOrder({ type: 'defend', unit_id: selectedUnit.id });
    selectedUnitId = null;
  }
  function orderRetreat() {
    if (!selectedUnit) return;
    sendOrder({ type: 'retreat', unit_id: selectedUnit.id });
    selectedUnitId = null;
  }
  function recruit(kind: 'infantry' | 'armor' | 'artillery' | 'air') {
    if (selectedPid === null) return;
    sendOrder({ type: 'recruit', province: selectedPid, kind });
  }
  function build(building: string) {
    if (selectedPid === null) return;
    sendOrder({ type: 'build', province: selectedPid, building });
  }
  function declareWarOn(cid: number) { sendOrder({ type: 'declare_war', target_country: cid }); }
  function proposeAlliance(cid: number) { sendOrder({ type: 'propose_alliance', target_country: cid }); }
  function sanctionCountry(cid: number) { sendOrder({ type: 'sanction', target_country: cid }); }
  function proposePeace(cid: number, take: number[]) { sendOrder({ type: 'propose_peace', target_country: cid, take }); }
  function respondPeace(from: number, accept: boolean) { sendOrder({ type: 'respond_peace', from_country: from, accept }); }
  function respondAlliance(from: number, accept: boolean) { sendOrder({ type: 'respond_alliance', from_country: from, accept }); }

  const buildOptions = ['factory', 'infrastructure', 'fortification', 'port', 'airbase', 'airdefense', 'refinery', 'farm', 'recruitment'];
  const recruitOptions: Array<{ kind: 'infantry' | 'armor' | 'artillery' | 'air'; cost: string }> = [
    { kind: 'infantry', cost: '220 / 900' },
    { kind: 'armor', cost: '620 / 1400' },
    { kind: 'artillery', cost: '380 / 700' },
    { kind: 'air', cost: '900 / 500' },
  ];

</script>

<div class="map-root">
  <div class="map-canvas-wrap">
    <canvas bind:this={canvas} aria-label={tr('appTitle')}></canvas>
  </div>

  <header class="topbar">
    <div class="brand">
      <div class="brand-mark">IF</div>
      <div>
        <div class="brand-name">{tr('appTitle')}</div>
        <div class="brand-sub">{tr('tagline')}</div>
      </div>
    </div>
    <div class="top-spacer"></div>
    {#if view && view.resources}
      <div class="top-resources" data-testid="resources">
        <span class="res money"><i>$</i><b>{fmtNum(view.resources.money, lang)}</b></span>
        <span class="res oil"><i>◈</i><b>{fmtNum(view.resources.oil, lang)}</b></span>
        <span class="res food"><i>✦</i><b>{fmtNum(view.resources.food, lang)}</b></span>
        <span class="res manpower"><i>♟</i><b>{fmtNum(view.resources.manpower, lang)}</b></span>
        <span class="clock"><b>{tr('tick')} {fmtNum(view.tick, lang)}</b><small>{tr('speed')} ×{fmtNum(view.speed, lang, 1)}</small></span>
      </div>
    {:else if world}
      <div class="top-stats">
        <span><b>{fmtNum(world.meta.countries.length, lang)}</b> {tr('countries')}</span>
        <span><b>{fmtNum(world.meta.provinces.length, lang)}</b> {tr('provinces')}</span>
        <span><b>{fmtNum(world.graph.straits.length, lang)}</b> {tr('straits')}</span>
      </div>
    {/if}
    <div class="top-actions">
      {#if room}
        <span class="badge {room.status === 'running' ? 'green' : room.status === 'finished' ? 'red' : 'gold'}" data-testid="room-status">
          {room.status === 'running' ? tr('running') : room.status === 'finished' ? tr('finished') : tr('lobby')}
          {#if spectate}· {tr('spectate')}{/if}
        </span>
      {/if}
      <button class="ghost" on:click={toggleLang} data-testid="lang-toggle">{tr('language')}</button>
      <button class="ghost" on:click={() => { showLayers = !showLayers; showRooms = false; }} data-testid="layers-toggle">{tr('layers')}</button>
      {#if view}
        <button class="ghost" on:click={() => { showDiplomacy = !showDiplomacy; showLayers = false; showRooms = false; }} data-testid="diplomacy-toggle">{tr('diplomacy')}</button>
      {/if}
      {#if user}
        <button class="ghost user-chip" on:click={openRoomsPanel} data-testid="rooms-toggle">
          <span class="dot"></span>{user.username}
        </button>
        <button class="ghost hide-sm" on:click={logout} data-testid="logout-btn">{tr('logout')}</button>
      {:else}
        <button class="ghost primary-ghost" on:click={() => openAuth('login')} data-testid="auth-open">{tr('signIn')}</button>
        <button class="ghost" on:click={() => openAuth('guest')} data-testid="guest-open">{tr('enterAsGuest')}</button>
      {/if}
    </div>
  </header>

  <!-- Search -->
  <div class="search-wrap">
    <div class="search-box">
      <span class="search-icon">⌕</span>
      <input
        type="text"
        placeholder={tr('searchPlaceholder')}
        bind:value={searchQuery}
        on:focus={() => (searchFocus = true)}
        data-testid="search-input"
      />
      {#if searchQuery}
        <button class="icon ghost search-clear" on:click={() => { searchQuery = ''; }}>×</button>
      {/if}
    </div>
    {#if searchFocus && searchQuery.trim()}
      <div class="search-results" data-testid="search-results">
        {#if searchResults.length === 0}
          <div class="search-empty">{tr('noResults')}</div>
        {:else}
          {#each searchResults as e}
            <button class="search-item" on:click={() => focusSearch(e)}>
              <span class="search-kind">{e.kind === 'country' ? '▣' : e.kind === 'province' ? '◆' : e.kind === 'city' ? '●' : '★'}</span>
              <span class="grow">
                <b>{lang === 'fa' ? e.nameFa : e.nameEn}</b>
                <small>{lang === 'fa' ? (e.subFa || '') : (e.subEn || '')}</small>
              </span>
            </button>
          {/each}
        {/if}
      </div>
    {/if}
  </div>

  <!-- Layers -->
  {#if showLayers}
    <aside class="side-panel layers-panel" data-testid="layers-panel">
      <div class="panel-title"><span>{tr('layers')}</span><button class="icon ghost" on:click={() => (showLayers = false)}>×</button></div>
      {#each layerDefs as [key, label]}
        <div class="layer-row">
          <span>{tr(label)}</span>
          <button class="switch {layers[key] ? 'on' : ''}" aria-label={tr(label)} on:click={() => toggleLayer(key)}></button>
        </div>
      {/each}
      <div class="layer-row">
        <span>{tr('labels')}</span>
        <button class="switch {showLabels ? 'on' : ''}" aria-label={tr('labels')} on:click={() => (showLabels = !showLabels)} data-testid="labels-toggle"></button>
      </div>
    </aside>
  {/if}

  <!-- Rooms / Seasons -->
  {#if showRooms && !room}
    <aside class="side-panel rooms-panel" data-testid="rooms-panel">
      <div class="panel-title">
        <span>{tr('rooms')}</span>
        <div class="row">
          <button class="icon ghost" on:click={refreshRooms} aria-label={tr('refresh')}>↻</button>
          <button class="icon ghost" on:click={() => (showRooms = false)}>×</button>
        </div>
      </div>
      {#if roomsError}<div class="form-error">{roomsError}</div>{/if}

      <div class="room-form">
        <div class="form-row">
          <select bind:value={createKind} data-testid="create-kind">
            <option value="quick">{tr('quickRoom')}</option>
            <option value="season">{tr('season')}</option>
          </select>
          <input type="text" placeholder={tr('roomName')} bind:value={createName} />
        </div>
        <div class="form-row">
          <label class="mini-field"><span>{tr('speed')}</span>
            <select bind:value={createSpeed}>
              <option value={0.5}>×0.5</option>
              <option value={1}>×1</option>
              <option value={2}>×2</option>
              <option value={4}>×4</option>
            </select>
          </label>
          <label class="mini-field"><span>{tr('maxPlayers')}</span>
            <select bind:value={createMaxPlayers}>
              {#each [2, 4, 6, 8, 10, 12] as n}<option value={n}>{n}</option>{/each}
            </select>
          </label>
          {#if createKind === 'season'}
            <label class="mini-field"><span>{tr('seasonDays')}</span>
              <input type="number" min="1" max="45" bind:value={createDays} />
            </label>
          {/if}
        </div>
        <div class="form-row between">
          <label class="check-row"><input type="checkbox" bind:checked={createPrivate} /> <span>{tr('privateRoom')}</span></label>
          <button class="primary" on:click={createRoom} data-testid="create-room-btn">{tr('createRoom')}</button>
        </div>
        <div class="form-row">
          <input type="text" placeholder={tr('joinCode')} bind:value={joinCodeInput} data-testid="join-code-input" />
          <button on:click={joinByCode} data-testid="join-code-btn">{tr('joinRoom')}</button>
        </div>
      </div>

      <div class="section-title">{tr('rooms')} · {fmtNum(roomsList.length, lang)}</div>
      {#if roomsList.length === 0}
        <div class="empty-note">{tr('noRoom')}</div>
      {:else}
        <div class="room-list">
          {#each roomsList as r}
            <div class="room-card" data-testid="room-card">
              <div class="row between">
                <b>{r.name}</b>
                <span class="badge {r.status === 'running' ? 'green' : r.status === 'finished' ? 'red' : 'gold'}">
                  {r.status === 'running' ? tr('running') : r.status === 'finished' ? tr('finished') : tr('lobby')}
                </span>
              </div>
              <div class="row wrap small muted">
                <span>{r.kind === 'season' ? tr('season') : tr('quickRoom')}</span>
                <span>×{r.speed}</span>
                <span>{r.players.length}/{r.max_players} {tr('players')}</span>
                <span>{tr('roomCode')}: <b>{r.code}</b></span>
              </div>
              <div class="row">
                {#if r.status === 'lobby' && user}
                  <button on:click={() => joinRoomClick(r)}>{tr('joinRoom')}</button>
                {/if}
                {#if r.status !== 'lobby'}
                  <button class="ghost" on:click={() => enterSpectate(r)}>{tr('spectateRoom')}</button>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}

      <div class="section-title">{tr('archive')}</div>
      {#if archiveList.length === 0}
        <div class="empty-note">{tr('noArchive')}</div>
      {:else}
        {#each archiveList.slice(0, 5) as a}
          <div class="room-card archive-card">
            <div class="row between"><b>{a.name}</b><span class="badge gold">{tr('winner')}: {a.winner_name || '—'}</span></div>
            <div class="small muted">{a.kind} · ×{a.speed} · {fmtNum(a.summary?.players || 0, lang)} {tr('players')}</div>
          </div>
        {/each}
      {/if}
    </aside>
  {/if}

  <!-- Lobby -->
  {#if room && room.status === 'lobby'}
    <aside class="side-panel lobby-panel" data-testid="lobby-panel">
      <div class="panel-title">
        <span>{room.name}</span>
        <button class="icon ghost" on:click={leaveRoom}>×</button>
      </div>
      <div class="row wrap small">
        <span class="badge gold">{tr('lobby')}</span>
        <span class="badge">{tr('roomCode')}: <b>{room.code}</b></span>
        <span class="badge">{room.kind === 'season' ? tr('season') : tr('quickRoom')}</span>
        <span class="badge">×{room.speed}</span>
      </div>
      {#if roomsError}<div class="form-error">{roomsError}</div>{/if}
      <div class="section-title">{tr('players')} ({room.players.length}/{room.max_players})</div>
      <div class="player-list">
        {#each room.players as p}
          <div class="player-row">
            <span class="dot {p.user_id === user?.id ? 'gold' : ''}"></span>
            <span class="grow"><b>{p.username}</b> {#if p.user_id === room.host_user}<small class="muted">· {tr('host')}</small>{/if}</span>
            {#if p.cid !== null}
              <span class="badge green">{lang === 'fa' ? p.country_fa : p.country_name}</span>
            {:else}
              <span class="badge">{tr('waiting')}</span>
            {/if}
          </div>
        {/each}
      </div>
      <p class="small muted">{tr('pickHint')}</p>
      {#if lobbyCountry}
        <div class="pick-bar">
          <span class="grow"><small class="muted">{tr('selectedCountry')}</small><br><b>{countryName(lobbyCountry, lang)}</b></span>
          <button class="primary" on:click={pickLobbyCountry} data-testid="pick-country-btn">{tr('pickThisCountry')}</button>
        </div>
      {/if}
      <div class="row wrap">
        {#if user && room.host_user === user.id}
          <button class="primary" on:click={startLobby} data-testid="start-room-btn" disabled={room.players.some((p) => p.cid === null)}>{tr('startGame')}</button>
        {/if}
        <button on:click={() => spectateLobby()}>{tr('spectateRoom')}</button>
        <button class="ghost" on:click={leaveRoom}>{tr('leaveRoom')}</button>
      </div>
    </aside>
  {/if}

  <!-- Diplomacy / ranking panel -->
  {#if view && showDiplomacy}
    <aside class="side-panel diplo-panel" data-testid="diplomacy-panel">
      <div class="panel-title"><span>{tr('diplomacy')}</span><button class="icon ghost" on:click={() => (showDiplomacy = false)}>×</button></div>
      {#if myCountry && myCountryCid !== null}
        <div class="country-head">
          <span class="flag-dot" style="background: {myCountry.color}"></span>
          <div class="grow">
            <b>{countryName(myCountry, lang)}</b>
            <div class="small muted">{tr('myCountry')} · #{fmtNum(myRankNum, lang)} · {tr('score')} {fmtNum(myScore, lang)}</div>
          </div>
        </div>
        <div class="stat-grid">
          <div><small>{tr('provinces')}</small><b>{fmtNum(view.countries[myCountryCid]?.controlled || 0, lang)}</b></div>
          <div><small>{tr('population')}</small><b>{fmtNum(myCountry.pop, lang)}</b></div>
          <div><small>{tr('gdp')}</small><b>{fmtNum(myCountry.gdp, lang)}</b></div>
          <div><small>{tr('military')}</small><b>{fmtNum(myCountry.military, lang)}</b></div>
        </div>
      {/if}
      {#if myPeaceOffers.length || myAllianceOffers.length}
        <div class="section-title">{tr('offers')}</div>
        {#each myPeaceOffers as o}
          <div class="offer-row">
            <span class="grow small">{tr('proposePeace')}: {countryLabel(o.from, lang)} ({fmtNum(o.take?.length || 0, lang)})</span>
            <button class="primary small-btn" on:click={() => respondPeace(o.from, true)}>{tr('accept')}</button>
            <button class="small-btn" on:click={() => respondPeace(o.from, false)}>{tr('reject')}</button>
          </div>
        {/each}
        {#each myAllianceOffers as o}
          <div class="offer-row">
            <span class="grow small">{tr('proposeAlliance')}: {countryLabel(o.from, lang)}</span>
            <button class="primary small-btn" on:click={() => respondAlliance(o.from, true)}>{tr('accept')}</button>
            <button class="small-btn" on:click={() => respondAlliance(o.from, false)}>{tr('reject')}</button>
          </div>
        {/each}
      {/if}
      <div class="section-title">{tr('activeWars')}</div>
      {#if view.wars.length === 0}<div class="empty-note">{tr('none')}</div>{:else}
        {#each view.wars.slice(0, 8) as [a, b]}
          <div class="mini-row"><span>{countryLabel(a, lang)}</span><span class="red-text">⚔</span><span>{countryLabel(b, lang)}</span></div>
        {/each}
      {/if}
      <div class="section-title">{tr('activeAlliances')}</div>
      {#if view.alliances.length === 0}<div class="empty-note">{tr('none')}</div>{:else}
        {#each view.alliances.slice(0, 8) as [a, b]}
          <div class="mini-row"><span>{countryLabel(a, lang)}</span><span class="green-text">🤝</span><span>{countryLabel(b, lang)}</span></div>
        {/each}
      {/if}
      <div class="section-title">{tr('ranking')}</div>
      {#each view.ranking.slice(0, 10) as r, i}
        <div class="rank-row {r.cid === view.your_country ? 'me' : ''}">
          <span class="rank-num">{fmtNum(i + 1, lang)}</span>
          <span class="grow"><b>{countryLabel(r.cid, lang)}</b> {#if r.username}<small class="muted">· {r.username}</small>{/if}</span>
          <span class="rank-score">{fmtNum(r.score, lang)}</span>
        </div>
      {/each}
    </aside>
  {/if}

  <!-- Selected province card (map-first) -->
  {#if selectedProv && selectedState && world}
    <aside class="side-panel province-card" data-testid="province-card">
      <div class="panel-title">
        <span>
          {selectedProv.cap ? '★ ' : ''}{lang === 'fa' ? (selectedProv.fa || selectedProv.name) : selectedProv.name}
        </span>
        <button class="icon ghost" on:click={() => { selectedPid = null; selectedUnitId = null; }}>×</button>
      </div>
      <div class="row wrap small">
        <span class="badge" style="border-color: {controllerCountry?.color || '#5b8dd6'}">
          {ls(controllerCountry, lang)}
        </span>
        {#if selectedState.owner !== selectedState.controller}
          <span class="badge red">{tr('owner')}: {ls(ownerCountry, lang)}</span>
        {/if}
        {#if selectedProv.disputed}<span class="badge gold">{tr('disputed')}</span>{/if}
        <span class="badge">{terrainLabel(selectedProv.terrain, lang)}</span>
      </div>

      <div class="control-bar" title={tr('control')}>
        <div class="control-fill" style="width: {Math.max(0, Math.min(100, selectedState.control))}%"></div>
        <span>{tr('control')} {fmtNum(selectedState.control, lang)}%</span>
      </div>
      {#if selectedState.resistance > 1}
        <div class="control-bar resist" title={tr('resistance')}>
          <div class="control-fill" style="width: {Math.max(0, Math.min(100, selectedState.resistance))}%"></div>
          <span>{tr('resistance')} {fmtNum(selectedState.resistance, lang)}%</span>
        </div>
      {/if}

      <div class="tab-row">
        <button class:active={provinceTab === 'info'} on:click={() => (provinceTab = 'info')}>{tr('provinceCard')}</button>
        <button class:active={provinceTab === 'orders'} on:click={() => (provinceTab = 'orders')}>{tr('orders')}</button>
        <button class:active={provinceTab === 'diplomacy'} on:click={() => (provinceTab = 'diplomacy')}>{tr('diplomacy')}</button>
      </div>

      {#if provinceTab === 'info'}
        <div class="stat-grid">
          <div><small>{tr('populationShort')}</small><b>{fmtNum(selectedProv.pop, lang)}</b></div>
          <div><small>{tr('industry')}</small><b>{fmtNum(selectedState.industry, lang, 1)}</b></div>
          <div><small>{tr('ports')}</small><b>{fmtNum(selectedState.port, lang)}</b></div>
          <div><small>{tr('airbase')}</small><b>{fmtNum(selectedState.airbase, lang)}</b></div>
        </div>
        <div class="small muted resource-line">
          <span>◈ {fmtNum(selectedProv.res?.oil || 0, lang, 1)}</span>
          <span>✦ {fmtNum(selectedProv.res?.food || 0, lang, 1)}</span>
          <span>◆ {fmtNum(selectedProv.res?.minerals || 0, lang, 1)}</span>
          <span>◉ {tr('infrastructure')} {fmtNum(selectedState.infra, lang, 1)}</span>
        </div>
        {#if selectedCountry}
          <div class="country-brief">
            <b>{ls(selectedCountry, lang)}</b>
            <small>{tr('population')} {fmtNum(selectedCountry.pop, lang)} · {tr('gdp')} {fmtNum(selectedCountry.gdp, lang)} · {tr('military')} {fmtNum(selectedCountry.military, lang)}</small>
          </div>
        {/if}
        {#if warWithSelected && view?.your_country !== null}
          <div class="war-banner">{tr('atWarWith')}: {ls(selectedCountry, lang)}</div>
        {/if}
      {/if}

      {#if provinceTab === 'orders'}
        {#if !view}
          <div class="empty-note">{tr('viewWorld')}</div>
        {:else if view.spectator || view.your_country === null}
          <div class="empty-note">{tr('spectating')}</div>
        {:else}
          <div class="section-title">{tr('unitsHere')}</div>
          {#if provinceUnits.length === 0}
            <div class="empty-note">{tr('noUnitsHere')}</div>
          {:else}
            <div class="unit-list">
              {#each provinceUnits as u}
                <button class="unit-chip {selectedUnitId === u.id ? 'selected' : ''} {u.owner === view.your_country ? 'mine' : 'foreign'}" on:click={() => selectUnit(u)} data-testid="unit-chip">
                  <span class="unit-glyph">{u.kind === 'armor' ? '■' : u.kind === 'infantry' ? '●' : u.kind === 'artillery' ? '▲' : '✈'}</span>
                  <span class="grow">
                    <b>{tr('unit_' + u.kind)}</b>
                    <small>{ls(world.meta.countries[u.owner], lang)} · {fmtNum(u.strength, lang)}% · {u.state}</small>
                  </span>
                </button>
              {/each}
            </div>
          {/if}
          {#if selectedUnit && selectedUnit.owner === view.your_country}
            <div class="selected-unit-box">
              <div class="small"><b>{tr('selectedUnit')}:</b> {tr('unit_' + selectedUnit.kind)} · {fmtNum(selectedUnit.strength, lang)}%</div>
              {#if pendingProposal}
                <button class="primary block" on:click={confirmPending} data-testid="confirm-order">
                  {pendingProposal.kind === 'move' ? tr('confirmMove') : tr('confirmAttack')}
                </button>
              {:else}
                <div class="row">
                  <button on:click={orderDefend}>{tr('defendUnit')}</button>
                  <button on:click={orderRetreat}>{tr('retreatUnit')}</button>
                </div>
              {/if}
            </div>
          {:else}
            <div class="hint-line small muted">{tr('chooseUnit')}</div>
          {/if}

          {#if myOwned && selectedPid !== null}
            <div class="section-title">{tr('recruitHere')}</div>
            <div class="action-grid">
              {#each recruitOptions as r}
                <button on:click={() => recruit(r.kind)} data-testid="recruit-btn">
                  <b>{tr('unit_' + r.kind)}</b>
                  <small>{r.cost}</small>
                </button>
              {/each}
            </div>
            <div class="section-title">{tr('buildHere')}</div>
            <div class="action-grid build-grid">
              {#each buildOptions as b}
                <button on:click={() => build(b)} data-testid="build-btn">
                  <b>{tr('building_' + b)}</b>
                </button>
              {/each}
            </div>
          {/if}
        {/if}
      {/if}

      {#if provinceTab === 'diplomacy'}
        {#if !view || view.your_country === null}
          <div class="empty-note">{tr('spectating')}</div>
        {:else if selectedState.controller === view.your_country}
          <div class="empty-note">{tr('myCountry')}</div>
        {:else}
          <div class="small muted" style="margin-bottom: 6px;">{ls(selectedCountry, lang)}</div>
          <div class="action-grid">
            {#if !warWithSelected && !alliedWithSelected}
              <button class="danger" on:click={() => selectedState && declareWarOn(selectedState.controller)} data-testid="declare-war-btn">{tr('declareWar')}</button>
              <button on:click={() => selectedState && proposeAlliance(selectedState.controller)} data-testid="alliance-btn">{tr('proposeAlliance')}</button>
            {/if}
            {#if warWithSelected}
              <button on:click={() => selectedState && selectedPid !== null && proposePeace(selectedState.controller, [selectedPid])} data-testid="peace-btn">{tr('proposePeace')}</button>
            {/if}
            {#if !sanctionedWithSelected}
              <button on:click={() => selectedState && sanctionCountry(selectedState.controller)} data-testid="sanction-btn">{tr('sanction')}</button>
            {/if}
          </div>
        {/if}
      {/if}
    </aside>
  {/if}

  <!-- Lobby map pick hint -->
  {#if room && room.status === 'lobby' && !lobbyCountry}
    <div class="lobby-hint">{tr('pickHint')}</div>
  {/if}

  <!-- Live events ticker -->
  {#if view && topEvents.length}
    <div class="events-ticker" data-testid="events-ticker">
      <span class="live-dot"></span>
      <span class="ticker-label">{tr('liveFeed')}</span>
      <div class="ticker-items">
        {#each topEvents as e}
          <span class="ticker-item sev-{e.severity}">{eventText(e)}</span>
        {/each}
      </div>
    </div>
  {/if}

  <!-- Queue summary + end season -->
  {#if view && view.your_country !== null}
    <div class="queue-fab" title={tr('queueTitle')}>
      <span>{tr('queueTitle')}: <b>{fmtNum(view.queues.length, lang)}</b></span>
      {#if room && user && room.host_user === user.id && room.status === 'running'}
        <button class="small-btn danger" on:click={endCurrentRoom} data-testid="end-season-btn">{tr('endGame')}</button>
      {/if}
      <button class="small-btn" on:click={leaveRoom}>{tr('leaveRoom')}</button>
    </div>
  {/if}

  <!-- Finished / ranking overlay -->
  {#if view && view.finished}
    <div class="modal-backdrop">
      <div class="modal final-modal" data-testid="final-modal">
        <h2>{tr('finalRanking')}</h2>
        <p class="small">{tr('seasonEnded')} · {tr('tick')} {fmtNum(view.tick, lang)}</p>
        {#each view.ranking.slice(0, 10) as r, i}
          <div class="rank-row {r.cid === view.your_country ? 'me' : ''}">
            <span class="rank-num">{fmtNum(i + 1, lang)}</span>
            <span class="grow"><b>{countryLabel(r.cid, lang)}</b></span>
            <span class="rank-score">{fmtNum(r.score, lang)}</span>
          </div>
        {/each}
        <div class="row" style="margin-top: 12px;">
          <button class="primary" on:click={leaveRoom}>{tr('leaveRoom')}</button>
        </div>
      </div>
    </div>
  {/if}

  <div class="zoom-controls">
    <button on:click={() => zoom(1.5)} aria-label={tr('zoomIn')} data-testid="zoom-in">+</button>
    <button on:click={() => zoom(1 / 1.5)} aria-label={tr('zoomOut')} data-testid="zoom-out">−</button>
    <button class="ghost" on:click={resetView} aria-label={tr('resetView')} data-testid="reset-view">◎</button>
  </div>

  <button class="creator-corner" on:click={() => (showCreator = true)} data-testid="creator-corner">{tr('creator')}</button>

  {#if toast}
    <div class="toast" data-testid="toast">{toast}</div>
  {/if}

  {#if !ready}
    <div class="loading-overlay">
      <div class="loading-card">
        <div class="brand-mark" style="margin: 0 auto; width: 46px; height: 46px; font-size: 20px; border-radius: 13px;">IF</div>
        <h1>{tr('appTitle')}</h1>
        <p>{tr(progressKey)}</p>
        <div class="progress-track"><div class="progress-fill" style="width: {Math.max(8, progress)}%"></div></div>
      </div>
    </div>
  {/if}

  {#if showCreator}
    <div class="modal-backdrop" on:click={() => (showCreator = false)} role="presentation">
      <div class="modal" on:click|stopPropagation={() => {}} role="dialog" aria-label={tr('creatorCorner')}>
        <button class="icon ghost modal-close" on:click={() => (showCreator = false)}>×</button>
        <h2>{tr('creatorCorner')}</h2>
        <p>{tr('creatorText')}</p>
        <p class="small">{tr('attribution')}</p>
        {#if world}
          <div class="row wrap small muted" style="margin-top: 10px;">
            <span class="badge gold">{fmtNum(world.meta.countries.length, lang)} {tr('countries')}</span>
            <span class="badge gold">{fmtNum(world.meta.provinces.length, lang)} {tr('provinces')}</span>
            <span class="badge">{fmtNum(world.points.cities.length, lang)} {tr('cities')}</span>
            <span class="badge">{fmtNum(world.graph.seaEdges.length, lang)} {tr('seaZones')}</span>
            <span class="badge">{fmtNum(world.graph.straits.length, lang)} {tr('straits')}</span>
          </div>
        {/if}
      </div>
    </div>
  {/if}

  {#if showAuth}
    <div class="modal-backdrop" on:click={() => (showAuth = false)} role="presentation">
      <div class="modal auth-modal" on:click|stopPropagation={() => {}} role="dialog" aria-label={tr('account')}>
        <button class="icon ghost modal-close" on:click={() => (showAuth = false)}>×</button>
        <h2>{tr('account')}</h2>
        <p class="small">{tr('authWelcome')}</p>
        <div class="tab-row auth-tabs">
          <button class:active={authMode === 'login'} on:click={() => { authMode = 'login'; authError = ''; }}>{tr('login')}</button>
          <button class:active={authMode === 'register'} on:click={() => { authMode = 'register'; authError = ''; }}>{tr('register')}</button>
          <button class:active={authMode === 'guest'} on:click={() => { authMode = 'guest'; authError = ''; }}>{tr('guest')}</button>
        </div>
        {#if authError}<div class="form-error">{authError}</div>{/if}
        {#if authMode === 'guest'}
          <input type="text" placeholder={tr('guestNamePlaceholder')} bind:value={authGuestName} data-testid="guest-name" />
        {:else}
          <input type="text" placeholder={tr('namePlaceholder')} bind:value={authName} data-testid="auth-name" />
          <input type="password" placeholder={tr('passwordPlaceholder')} bind:value={authPass} style="margin-top: 8px;" data-testid="auth-pass" />
        {/if}
        <div class="row" style="margin-top: 12px;">
          <button class="primary grow" on:click={submitAuth} disabled={authBusy} data-testid="auth-submit">
            {authMode === 'guest' ? tr('enterAsGuest') : authMode === 'register' ? tr('register') : tr('login')}
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>

