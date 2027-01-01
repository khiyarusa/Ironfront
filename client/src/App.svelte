<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { MapRenderer, defaultLayers } from './lib/map';
  import { loadWorldBase, loadWorldDetail } from './lib/world';
  import { t, fmtNum, countryName, countryBadge, errorText, cleanDisplayName } from './lib/i18n';
  import {
    getToken, setToken, apiMe, apiRegister, apiLogin, apiLogout, apiPickCountry, apiSnapshot,
    GameSocket, applyDelta, searchWorld, apiProfile, apiReplay, type SearchEntry,
  } from './lib/api';
  import type { Lang, WorldData, PlayerView, User, Order, UnitView } from './lib/types';
  import AuthMenu from './components/AuthMenu.svelte';
  import LiveMenu from './components/LiveMenu.svelte';
  import PickSheet from './components/PickSheet.svelte';
  import AboutModal from './components/AboutModal.svelte';
  import ChatPanel from './components/ChatPanel.svelte';
  import ReplayPanel from './components/ReplayPanel.svelte';
  import ProfilePanel from './components/ProfilePanel.svelte';
  import LoadingScreen from './components/LoadingScreen.svelte';
  import { iconSvg } from './lib/icons';

  let canvas: HTMLCanvasElement;
  let map: MapRenderer | null = null;
  let world: WorldData | null = null;
  let lang: Lang = 'fa';
  let progress = 0;
  let progressKey = 'loadingWorld';
  let ready = false;
  let toast = '';
  let toastTimer: any = null;

  // account
  let user: User | null = null;
  let showAuth = false;
  let authMode: 'login' | 'register' = 'login';
  let showMenu = false;

  // shared world socket
  let view: PlayerView | null = null;
  let socket: GameSocket | null = null;
  let wsStatus = 'connecting';

  // map / selection
  let selectedPid: number | null = null;
  let selectedUnitId: number | null = null;
  let cardTab: 'main' | 'build' | 'recruit' | 'army' = 'main';
  let pickCid: number | null = null;
  let picking = false;
  let pickError = '';
  let showDiplomacy = false;
  let showSearch = false;
  let searchQuery = '';
  let searchResults: SearchEntry[] = [];
  let showAbout = false;
  let showLayers = false;
  let showPlans = false;
  let showTech = false;
  let showChat = false;
  let chatText = '';
  let chatChannel: 'world' | 'alliance' = 'world';
  let soundOn = false;
  let colorBlind = false;
  let reduceMotionUI = false;
  let keyHandler: ((e: KeyboardEvent) => void) | null = null;
  let showProfile = false;
  let showReplay = false;
  let replayData: any = null;
  let replayLoading = false;
  let profileData: any = null;
  let profileLoading = false;
  let showTutorial = false;
  let tutorialInit = false;
  let tutorialStep = 0;
  let canInstall = false;
  let updateReady = false;
  let deferredPrompt: any = null;
  let swWaiting: ServiceWorker | null = null;
  let audioCtx: AudioContext | null = null;
  let selectedArmyId: number | null = null;
  let planMode: string | null = null;
  let editingPlanId: number | null = null;
  let draftFrom: number | null = null;
  let selectedArmy: any = null;
  let myArmies: any[] = [];
  let warEnemies: number[] = [];
  let myPlans: any[] = [];
  let recruitOptions: Array<{ kind: string; money: number; manpower: number }> = [];
  let myCountryPub: any = null;
  let chatMessages: any[] = [];
  let rankingTop: any[] = [];
  let myAlliances: Array<{ other: number }> = [];
  let buildOptions: Array<{ key: string; cost: number }> = [];

  let layers = { ...defaultLayers };

  $: tr = (key: string) => t(lang, key);
  $: if (map) map.setLang(lang);
  $: if (map && world) map.setWorld(world);
  $: if (map) map.setView(view);
  $: if (map) map.setLayers(layers);
  $: if (map) map.setSelection(selectedPid, selectedUnitId, pendingProposal);
  $: if (map) map.setDraftPlan(planMode ? { kind: planMode, from: draftFrom, to: null } : null);
  $: {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
      document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    }
  }
  $: searchResults = world && searchQuery.trim() ? searchWorld(world, lang, searchQuery, 7) : [];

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
  $: myCountryPub = view && myCountryCid !== null ? view.countries[myCountryCid] : null;
  $: myDisplayName = cleanDisplayName(user?.username, myCountry ? countryName(myCountry, lang) : null, lang);
  $: pickingMode = !!user && !!view && view.your_country === null;
  $: pickedCountry = pickingMode && pickCid !== null ? metaCountry(world, pickCid) : null;
  $: pickedCountryPub = pickingMode && pickCid !== null && view ? view.countries[pickCid] : null;
  $: pickedTaken = !!(pickedCountryPub && !pickedCountryPub.is_ai && pickedCountryPub.username && pickedCountryPub.username !== user?.username);
  $: freeSuggestions = pickingMode && world && view
    ? world.meta.countries.map((c, i) => ({ c, i, pub: view!.countries[i] }))
        .filter((x) => x.pub && x.pub.is_ai && !x.pub.username && x.c.provinceCount >= 8 && x.c.provinceCount <= 70 && x.c.tier >= 2)
        .sort((a, b) => Math.abs(a.c.provinceCount - 24) - Math.abs(b.c.provinceCount - 24))
        .slice(0, 4)
    : [];
  $: topEvent = view && view.events.length ? view.events[view.events.length - 1] : null;
  $: myOwned = !!(view && view.your_country !== null && selectedState && selectedState.controller === view.your_country);
  $: warWithSelected = isAtWarWith(selectedState ? selectedState.controller : null, view);
  $: alliedWithSelected = isAlliedWith(selectedState ? selectedState.controller : null, view);
  $: controllerPub = view && selectedState ? view.countries[selectedState.controller] : null;
  $: controllerTrait = controllerPub?.ai_personality || '';
  $: myPeaceOffers = view ? view.peace_offers.filter((o) => view && o.to === view.your_country) : [];
  $: myAllianceOffers = view ? view.alliance_offers.filter((o) => view && o.to === view.your_country) : [];
  $: sheetOpen = !!(selectedProv && selectedState && !pickingMode) || showDiplomacy || !!pickedCountry;
  $: myArmies = view && view.your_country !== null ? (view.armies || []).filter((a) => a.owner === view!.your_country) : [];
  $: if (myArmies.length && !myArmies.some((a) => a.id === selectedArmyId)) selectedArmyId = myArmies[0].id;
  $: selectedArmy = myArmies.find((a) => a.id === selectedArmyId) || null;
  $: warEnemies = view && view.your_country !== null
    ? view.wars.map(([a, b]) => (a === view!.your_country ? b : b === view!.your_country ? a : null)).filter((x): x is number => x !== null)
    : [];
  $: myPlans = view && view.your_country !== null ? (view.plans || []).filter((p) => p.owner === view!.your_country && p.state !== 'cancelled') : [];
  $: chatMessages = view ? (view.chat || []) : [];
  $: rankingTop = view ? view.ranking.slice(0, 5) : [];
  $: myAlliances = view && view.your_country !== null
    ? view.alliances.filter(([a, b]) => a === view!.your_country || b === view!.your_country)
      .map(([a, b]) => ({ other: a === view!.your_country ? b : a }))
    : [];
  $: if (!tutorialInit && view && view.your_country !== null) {
    tutorialInit = true;
    try { showTutorial = localStorage.getItem('ironfront_tutorial_done') !== '1'; } catch { showTutorial = true; }
  }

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
  function labelOf(c: { name: string; fa: string } | null | undefined, l: Lang): string {
    if (!c) return '—';
    return l === 'fa' ? (c.fa || c.name) : c.name;
  }
  function countryLabel(cid: number | null | undefined): string {
    if (!world || cid === null || cid === undefined) return '—';
    return labelOf(world.meta.countries[cid], lang);
  }
  function showToast(msg: string) {
    toast = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast = ''; }, 2200);
  }
  function eventText(e: { text_fa: string; text_en: string }): string {
    return lang === 'fa' ? e.text_fa : e.text_en;
  }
  function myFlag(cid: number | null): string {
    if (!world || cid === null) return '—';
    return countryBadge(world.meta.countries[cid]?.iso2);
  }

  // ---- world + socket ----
  onMount(() => {
    map = new MapRenderer(canvas, { onTap: (pid) => handleMapTap(pid) });
    (window as any).__ironfrontMap = map;
    map.start();
    try { soundOn = localStorage.getItem('ironfront_sound') === '1'; } catch { /* ignore */ }
    try { colorBlind = localStorage.getItem('ironfront_cb') === '1'; reduceMotionUI = localStorage.getItem('ironfront_rm') === '1'; } catch { /* ignore */ }
    map.setColorBlind(colorBlind);
    map.setReducedMotion(reduceMotionUI);
    keyHandler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!map) return;
      let handled = true;
      if (e.key === 'ArrowLeft') map.panBy(60, 0);
      else if (e.key === 'ArrowRight') map.panBy(-60, 0);
      else if (e.key === 'ArrowUp') map.panBy(0, 60);
      else if (e.key === 'ArrowDown') map.panBy(0, -60);
      else if (e.key === '+' || e.key === '=') map.zoomBy(1.25);
      else if (e.key === '-' || e.key === '_') map.zoomBy(0.8);
      else if (e.key === '0') map.fitWorld(true);
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', keyHandler);
    window.addEventListener('beforeinstallprompt', (e: any) => { e.preventDefault(); deferredPrompt = e; canInstall = true; });
    window.addEventListener('appinstalled', () => { canInstall = false; deferredPrompt = null; showToast(tr('installDone')); });
    if ('serviceWorker' in navigator) {
      let refreshing = false;
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!refreshing && hadController) { refreshing = true; location.reload(); }
      });
      navigator.serviceWorker.register('/sw.js').then((reg) => {
        if (reg.waiting) { swWaiting = reg.waiting; updateReady = true; }
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) { swWaiting = nw; updateReady = true; }
          });
        });
      }).catch(() => {});
    }
    if (getToken()) {
      apiMe().then((u) => { user = u; reconnectSocket(); void refreshSnapshot(); }).catch(() => { setToken(null); });
    }
    connectSocket();
    (async () => {
      try {
        progress = 0; progressKey = 'loadingWorld';
        const w = await loadWorldBase((p) => { progress = p; if (p < 30) progressKey = 'loadingWorld'; });
        world = w;
        (window as any).__ironfrontWorld = w;
        map?.setWorld(w);
        map?.fitWorld(false);
        ready = true;
        progress = 45; progressKey = 'loadingDetail';
        // Sharpen the first-paint base texture only after the interactive map is on screen,
        // so the first load stays under budget while the relief tiles stream in lazily.
        setTimeout(() => map?.enableTiles(), 90);
        // Load the Persian font after the map is usable, then redraw labels once.
        setTimeout(() => {
          try {
            const ff = new (window as any).FontFace('Vazirmatn', 'url(/fonts/Vazirmatn-Regular.woff2)', { weight: '400 800', display: 'swap' });
            ff.load().then((f: any) => { (document as any).fonts.add(f); map?.dirtyStatic(); }).catch(() => {});
          } catch { /* ignore */ }
        }, 450);
        // Load the heavy detail layers after the living base map is already usable;
        // first paint stays far below the 1 MB budget and weak phones paint instantly.
        const loadRest = async () => {
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              await loadWorldDetail(w, (p) => { progress = p; });
              map?.refreshWorldData();
              progress = 100;
              return;
            } catch (e) {
              if (attempt === 1) console.error('world detail load failed', e);
              await new Promise((r) => setTimeout(r, 1200));
            }
          }
        };
        if (typeof setTimeout === 'function') {
          setTimeout(() => { void loadRest(); }, 1400);
        } else {
          void loadRest();
        }
      } catch (e) {
        console.error('world load failed', e);
      }
    })();
    return () => { socket?.close(); map?.dispose(); if (keyHandler) window.removeEventListener('keydown', keyHandler); };
  });
  onDestroy(() => {
    socket?.close();
    map?.dispose();
    clearTimeout(toastTimer);
  });

  function connectSocket() {
    socket?.close();
    socket = new GameSocket({
      onHello: (v) => { view = { ...v }; },
      onDelta: (delta) => { if (view) view = { ...applyDelta(view, delta) }; },
      onAck: (msg) => {
        if (msg.ok) { showToast(tr('orderSent')); playTone(720, 0.05, 'sine'); }
        else { showToast(errorText(lang, msg.error || 'generic')); playTone(180, 0.12, 'sawtooth'); }
      },
      onStatus: (s) => { wsStatus = s; (window as any).__ironfrontSocketStatus = s; },
    });
  }
  function reconnectSocket() {
    connectSocket();
  }

  // ---- map taps ----
  function handleMapTap(pid: number | null) {
    if (pid === null) {
      selectedPid = null; selectedUnitId = null; pickCid = null;
      return;
    }
    if (planMode) {
      if (draftFrom === null) {
        draftFrom = pid;
        showToast(tr('drawTarget'));
      } else if (draftFrom !== pid) {
        createPlan(draftFrom, pid);
      }
      return;
    }
    if (pickingMode) {
      selectedPid = pid;
      const prov = world?.meta.provinces[pid];
      pickCid = prov ? prov.c : null;
      pickError = '';
      return;
    }
    selectedPid = pid;
    cardTab = 'main';
    if (view && selectedUnitId !== null) {
      const u = view.units.find((x) => x.id === selectedUnitId);
      if (!u) selectedUnitId = null;
    }
  }
  function toggleLang() { lang = lang === 'fa' ? 'en' : 'fa'; }
  const planKindOptions = ['offensive', 'fallback', 'encircle', 'hold', 'invasion', 'air_zone'];
  const stanceOptions = ['hold', 'advance', 'push', 'fallback', 'reserve'];
  function startPlan(kind: string) {
    if (editingPlanId !== null) editingPlanId = null;
    planMode = planMode === kind ? null : kind;
    draftFrom = null;
    showPlans = true;
  }
  function startEditPlan(p: { id: number; kind: string }) {
    editingPlanId = p.id;
    planMode = p.kind;
    draftFrom = null;
    showPlans = true;
  }
  function planPoints(fromPid: number, toPid: number): [number, number][] {
    const a = world?.meta.provinces[fromPid];
    const b = world?.meta.provinces[toPid];
    if (!a || !b) return [];
    const mx = (a.lon + b.lon) / 2 + (b.lat - a.lat) * 0.10;
    const my = (a.lat + b.lat) / 2 - (b.lon - a.lon) * 0.10;
    return [[+a.lon.toFixed(4), +a.lat.toFixed(4)], [+mx.toFixed(4), +my.toFixed(4)], [+b.lon.toFixed(4), +b.lat.toFixed(4)]];
  }
  function createPlan(fromPid: number, toPid: number) {
    if (!view || view.your_country === null || !planMode) return;
    const me = view.your_country;
    const pts = planPoints(fromPid, toPid);
    if (pts.length < 2) { showToast(tr('invalid_point')); return; }
    const ctrl = view.provinces[toPid]?.controller ?? me;
    const targetCid = ctrl !== me && warEnemies.includes(ctrl) ? ctrl : (warEnemies[0] ?? me);
    const kind = planMode;
    if (editingPlanId !== null) {
      sendOrder({ type: 'plan_control', plan_id: editingPlanId, action: 'edit', points: pts, targets: [toPid] });
    } else {
      sendOrder({ type: 'plan_create', kind, target_country: targetCid, army_id: selectedArmyId, targets: [toPid], points: pts });
    }
    showToast(tr('planSent'));
    planMode = null;
    editingPlanId = null;
    draftFrom = null;
  }
  function researchBranch(branch: string) {
    sendOrder({ type: 'research', branch });
  }
  function breakAlliance(cid: number) {
    sendOrder({ type: 'break_alliance', target_country: cid });
  }
  function spyMission(mission: string) {
    if (!selectedState) return;
    sendOrder({ type: 'spy', target_country: selectedState.controller, mission });
  }
  function toggleWarEconomy() {
    sendOrder({ type: 'set_war_economy', enabled: !myCountryPub?.war_economy });
  }
  function assignGeneral() {
    if (selectedArmyId === null) return;
    sendOrder({ type: 'assign_general', army_id: selectedArmyId, name: 'General' });
  }
  function unitRank(xp: number | undefined, l: Lang): string {
    const v = xp || 0;
    if (v >= 30) return t(l, 'elite');
    if (v >= 8) return t(l, 'veteran');
    return '';
  }
  function developNuke() {
    sendOrder({ type: 'nuclear', action: 'develop' });
  }
  function launchNuke() {
    if (selectedPid === null) return;
    sendOrder({ type: 'nuclear', action: 'launch', target: selectedPid });
  }
  function govern(policy: string) {
    if (selectedPid === null) return;
    sendOrder({ type: 'govern', province: selectedPid, policy });
  }
  function sendChat() {
    const text = chatText.trim();
    if (!text) return;
    if (sendOrder({ type: 'chat', channel: chatChannel, text })) chatText = '';
  }
  function toggleColorBlind() {
    colorBlind = !colorBlind;
    try { localStorage.setItem('ironfront_cb', colorBlind ? '1' : '0'); } catch { /* ignore */ }
    map?.setColorBlind(colorBlind);
  }
  function toggleReducedMotion() {
    reduceMotionUI = !reduceMotionUI;
    try { localStorage.setItem('ironfront_rm', reduceMotionUI ? '1' : '0'); } catch { /* ignore */ }
    map?.setReducedMotion(reduceMotionUI);
  }
  function toggleSound() {
    soundOn = !soundOn;
    try { localStorage.setItem('ironfront_sound', soundOn ? '1' : '0'); } catch { /* ignore */ }
    if (soundOn) playTone(660, 0.07, 'sine');
  }
  function playTone(freq: number, dur: number, type: OscillatorType = 'sine') {
    if (!soundOn) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.value = 0.03;
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch { /* ignore */ }
  }
  async function installApp() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch { /* ignore */ }
      deferredPrompt = null;
      canInstall = false;
    } else {
      showToast(tr('installHint'));
    }
  }
  function applyUpdate() {
    if (swWaiting) { swWaiting.postMessage({ type: 'SKIP_WAITING' }); }
    else location.reload();
  }
  function nextTutorial() {
    if (tutorialStep >= 3) {
      showTutorial = false;
      try { localStorage.setItem('ironfront_tutorial_done', '1'); } catch { /* ignore */ }
    } else tutorialStep++;
  }
  function skipTutorial() {
    showTutorial = false;
    try { localStorage.setItem('ironfront_tutorial_done', '1'); } catch { /* ignore */ }
  }
  async function openReplay() {
    showReplay = !showReplay;
    if (!showReplay) return;
    replayLoading = true;
    try { replayData = await apiReplay(false); } catch { replayData = null; }
    replayLoading = false;
  }
  async function verifyReplay() {
    replayLoading = true;
    try { replayData = await apiReplay(true); } catch { replayData = null; }
    replayLoading = false;
  }
  async function openProfile() {
    showProfile = !showProfile;
    if (!showProfile) return;
    profileLoading = true;
    try { profileData = await apiProfile(); } catch { profileData = null; }
    profileLoading = false;
  }
  function shareMap() {
    const c = map?.canvas || document.querySelector('canvas');
    if (!c) return;
    c.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `ironfront-map-${view?.tick ?? 0}.png`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(tr('mapSaved'));
    }, 'image/png');
  }
  function setStance(stance: string) {
    if (selectedArmyId === null) return;
    sendOrder({ type: 'set_stance', army_id: selectedArmyId, stance });
  }
  function assignFront(enemyCid: number) {
    if (selectedArmyId === null) return;
    sendOrder({ type: 'assign_front', army_id: selectedArmyId, target_country: enemyCid });
  }
  function planControl(planId: number, action: string) {
    sendOrder({ type: 'plan_control', plan_id: planId, action });
  }
  function toggleLayer(k: 'ownership' | 'provinces' | 'roads' | 'seas' | 'points' | 'terrain' | 'live' | 'supply' | 'fog') {
    layers = { ...layers, [k]: !layers[k] };
  }
  const layerOptions: Array<{ key: 'ownership' | 'provinces' | 'roads' | 'seas' | 'points' | 'terrain' | 'live' | 'supply' | 'fog' }> = [
    { key: 'ownership' }, { key: 'provinces' }, { key: 'roads' }, { key: 'seas' }, { key: 'points' }, { key: 'terrain' }, { key: 'live' }, { key: 'supply' }, { key: 'fog' },
  ];
  function zoom(f: number) { map?.zoomBy(f); }
  function resetView() { map?.fitWorld(true); }
  function focusSearch(e: SearchEntry) {
    if (!map) return;
    if (e.kind === 'province') {
      selectedPid = e.id;
      if (pickingMode) {
        const p = world?.meta.provinces[e.id];
        pickCid = p ? p.c : null;
        pickError = '';
      }
      map.flyTo(e.lon, e.lat, 26);
    } else if (e.kind === 'country') {
      if (pickingMode) {
        const c = world?.meta.countries[e.id];
        pickCid = e.id;
        pickError = '';
        if (c && c.capital !== null && c.capital !== undefined && world) {
          const p = world.meta.provinces[c.capital];
          if (p) map.flyTo(p.lon, p.lat, 18);
        } else map.flyTo(e.lon, e.lat, 14);
      } else {
        map.flyTo(e.lon, e.lat, 13);
      }
    } else {
      map.flyTo(e.lon, e.lat, 32);
    }
    showSearch = false;
    searchQuery = '';
  }

  // ---- auth ----
  function openAuth(mode: 'login' | 'register' = 'login') {
    authMode = mode; showAuth = true;
  }
  async function refreshSnapshot() {
    try {
      const snap = await apiSnapshot();
      if (snap?.view) view = { ...snap.view };
    } catch { /* the live socket will deliver the current snapshot when it reconnects */ }
  }
  async function handleLogin(mode: 'login' | 'register', username: string, password: string) {
    const res = mode === 'register'
      ? await apiRegister(username, password)
      : await apiLogin(username, password);
    setToken(res.token);
    user = res.user;
    showAuth = false;
    reconnectSocket();
    await refreshSnapshot();
  }
  async function logout() {
    try { await apiLogout(); } catch { /* clear local session even if offline */ }
    setToken(null);
    user = null;
    selectedPid = null;
    selectedUnitId = null;
    pickCid = null;
    pickError = '';
    showDiplomacy = false;
    showPlans = false;
    planMode = null;
    editingPlanId = null;
    draftFrom = null;
    reconnectSocket();
    await refreshSnapshot();
  }
  const panelsNeedingCountry = ['diplomacy', 'plans', 'tech', 'chat', 'profile'];
  function openFromMenu(panel: string) {
    if (panelsNeedingCountry.includes(panel)) {
      if (!user) {
        showMenu = false;
        openAuth('login');
        showToast(tr('menuNeedLogin'));
        return;
      }
      if (!view || view.your_country === null) {
        showMenu = false;
        showToast(tr('pickPrompt'));
        return;
      }
    }
    if (panel === 'diplomacy') showDiplomacy = true;
    else if (panel === 'plans') showPlans = true;
    else if (panel === 'tech') showTech = true;
    else if (panel === 'chat') showChat = true;
    else if (panel === 'profile') openProfile();
    else if (panel === 'replay') openReplay();
    else if (panel === 'layers') showLayers = true;
    else if (panel === 'search') showSearch = true;
    else if (panel === 'about') showAbout = true;
  }

  // ---- pick / orders ----
  async function pickCountry() {
    if (picking) return;
    if (pickCid === null) {
      pickError = errorText(lang, 'cid_required');
      showToast(pickError);
      return;
    }
    picking = true;
    pickError = '';
    try {
      await apiPickCountry(pickCid);
      showToast(tr('saved'));
      const cap = metaCountry(world, pickCid)?.capital;
      if (cap !== null && cap !== undefined && world && map) {
        const p = world.meta.provinces[cap];
        if (p) map.flyTo(p.lon, p.lat, 15);
      }
      pickCid = null;
      selectedPid = null;
      // Refresh immediately from the authoritative snapshot so the map and resource HUD
      // switch out of picking mode even if the WebSocket delta is delayed.
      await refreshSnapshot();
    } catch (e: any) {
      const code = e?.code || e?.message || 'generic';
      pickError = errorText(lang, code);
      showToast(pickError);
    } finally {
      picking = false;
    }
  }
  function sendOrder(order: Order) {
    if (!socket) { showToast(tr('notReady')); return false; }
    const ok = socket.sendOrder(order);
    if (!ok) showToast(tr('notReady'));
    return ok;
  }
  function selectUnit(u: UnitView) {
    selectedUnitId = selectedUnitId === u.id ? null : u.id;
  }
  function confirmPending() {
    if (!selectedUnit || !pendingProposal) return;
    const type = pendingProposal.kind;
    let sent = false;
    if (type === 'move') {
      sent = sendOrder({ type: 'move', unit_id: selectedUnit.id, target: pendingProposal.to });
    } else if (selectedUnit.kind === 'missile') {
      sent = sendOrder({ type: 'launch_missile', unit_id: selectedUnit.id, target: pendingProposal.to });
    } else if (selectedUnit.kind === 'air') {
      sent = sendOrder({ type: 'air_mission', unit_id: selectedUnit.id, target: pendingProposal.to, kind: 'bombing' });
    } else if (selectedUnit.kind === 'navy') {
      sent = sendOrder({ type: 'naval_mission', unit_id: selectedUnit.id, target: pendingProposal.to, kind: 'blockade' });
    } else {
      sent = sendOrder({ type: 'attack', unit_id: selectedUnit.id, target: pendingProposal.to });
    }
    if (sent) selectedUnitId = null;
  }
  function schedulePending() {
    if (!selectedUnit || !pendingProposal) return;
    const type = pendingProposal.kind;
    let inner: any = null;
    if (type === 'move') inner = { type: 'move', unit_id: selectedUnit.id, target: pendingProposal.to };
    else if (selectedUnit.kind === 'missile') inner = { type: 'launch_missile', unit_id: selectedUnit.id, target: pendingProposal.to };
    else if (selectedUnit.kind === 'air') inner = { type: 'air_mission', unit_id: selectedUnit.id, target: pendingProposal.to, kind: 'bombing' };
    else if (selectedUnit.kind === 'navy') inner = { type: 'naval_mission', unit_id: selectedUnit.id, target: pendingProposal.to, kind: 'blockade' };
    else inner = { type: 'attack', unit_id: selectedUnit.id, target: pendingProposal.to };
    if (sendOrder({ type: 'schedule', delay_ticks: 5, order: inner as Order })) {
      showToast(tr('offlineOrderQueued'));
      selectedUnitId = null;
    }
  }
  function airMission(kind: string) {
    if (!selectedUnit || !pendingProposal) return;
    if (sendOrder({ type: 'air_mission', unit_id: selectedUnit.id, target: pendingProposal.to, kind })) {
      selectedUnitId = null;
    }
  }
  function orderDefend() {
    if (!selectedUnit) return;
    if (sendOrder({ type: 'defend', unit_id: selectedUnit.id })) selectedUnitId = null;
  }
  function build(building: string) {
    if (selectedPid === null) return;
    sendOrder({ type: 'build', province: selectedPid, building });
    cardTab = 'main';
  }
  function recruit(kind: string) {
    if (selectedPid === null) return;
    sendOrder({ type: 'recruit', province: selectedPid, kind });
    cardTab = 'main';
  }
  function declareWarOn(cid: number) { sendOrder({ type: 'declare_war', target_country: cid }); }
  function proposeAlliance(cid: number) { sendOrder({ type: 'propose_alliance', target_country: cid }); }
  function proposePeace(cid: number) {
    const take: number[] = [];
    if (view && view.your_country !== null) {
      for (let i = 0; i < view.provinces.length; i++) {
        const p = view.provinces[i];
        if (p.owner === cid && p.controller === view.your_country) take.push(i);
      }
    }
    sendOrder({ type: 'propose_peace', target_country: cid, take });
  }
  function respondPeace(from: number, accept: boolean) { sendOrder({ type: 'respond_peace', from_country: from, accept }); }
  function respondAlliance(from: number, accept: boolean) { sendOrder({ type: 'respond_alliance', from_country: from, accept }); }
  function closePicking() { pickCid = null; selectedPid = null; pickError = ''; }
  function pickSuggestion(cid: number) {
    pickCid = cid; pickError = '';
    const c = metaCountry(world, cid);
    const cap = c?.capital;
    if (cap !== null && cap !== undefined && world && map) {
      const p = world.meta.provinces[cap];
      if (p) map.flyTo(p.lon, p.lat, 18);
    }
  }

  function makeBuildOptions(prov: any) {
    const factory = { key: 'factory', cost: 480 };
    if (prov && prov.port > 0) return [factory, { key: 'port', cost: 420 }, { key: 'refinery', cost: 560 }];
    if (prov && prov.air > 0) return [factory, { key: 'airbase', cost: 520 }, { key: 'airdefense', cost: 390 }];
    if (prov && prov.cap) return [factory, { key: 'fortification', cost: 360 }, { key: 'recruitment', cost: 340 }];
    return [factory, { key: 'fortification', cost: 360 }, { key: 'farm', cost: 260 }];
  }
  $: buildOptions = makeBuildOptions(selectedProv);
  const techBranches = [
    { key: 'industry', field: 'tech_industry' },
    { key: 'arms', field: 'tech_arms' },
    { key: 'logistics', field: 'tech_logistics' },
  ];
  function makeRecruitOptions(prov: any) {
    const base = { kind: 'infantry', money: 220, manpower: 900 };
    const air = { kind: 'air', money: 900, manpower: 500 };
    if (prov && prov.port > 0) {
      return [base, { kind: 'navy', money: 1100, manpower: 600 }, air];
    }
    if (prov && prov.air > 0) {
      return [base, air, { kind: 'missile', money: 1400, manpower: 300 }];
    }
    return [base, { kind: 'armor', money: 620, manpower: 1400 }, { kind: 'artillery', money: 380, manpower: 700 }];
  }
  $: recruitOptions = makeRecruitOptions(selectedProv);
  function focusOnMount(node: HTMLElement) {
    setTimeout(() => node.focus(), 0);
  }
</script>

<div class="map-root" class:sheet-open={sheetOpen} class:cb-mode={colorBlind} class:reduce-motion={reduceMotionUI}>
  <div class="map-canvas-wrap">
    <canvas bind:this={canvas} aria-label={tr('appTitle')}></canvas>
    <div class="map-vignette"></div>
  </div>

  <header class="topbar">
    <div class="brand">
      <button class="menu-trigger" on:click={() => (showMenu = true)} aria-label={tr('openMenu')} data-testid="menu-open">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h11M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="18.5" cy="12" r="2" fill="currentColor"/></svg>
      </button>
      <div class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M12 2l8 3v6c0 5.2-3.4 9-8 11-4.6-2-8-5.8-8-11V5l8-3z" fill="url(#g1)"/><path d="M12 6.2l1.5 3.1 3.4.5-2.5 2.4.6 3.4-3-1.6-3 1.6.6-3.4-2.5-2.4 3.4-.5L12 6.2z" fill="#0a1726"/><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffd98a"/><stop offset="1" stop-color="#b97e2d"/></linearGradient></defs></svg>
      </div>
      <div class="brand-text">
        <div class="brand-name">{tr('appTitle')}</div>
        <div class="brand-sub"><span class="live-dot"></span>{view && view.countries ? fmtNum(view.countries.filter((c) => !c.is_ai && c.username).length, lang) : '0'} {tr('online')}</div>
      </div>
    </div>
    <div class="top-spacer"></div>

    {#if view && view.resources}
      <div class="top-resources" data-testid="resources">
        <span class="res money" title={tr('money')}>
          <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2" fill="#f2c14e"/><path d="M8 4.2v7.6M6 6.1h3.2a1.5 1.5 0 010 3H6.8a1.5 1.5 0 000 3H10" stroke="#5b3a08" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>
          <b>{fmtNum(view.resources.money, lang)}</b>
        </span>
        <span class="res oil" title={tr('oil')}>
          <svg viewBox="0 0 16 16"><path d="M8 1.7c2.2 2.8 4 4.9 4 7.3a4 4 0 11-8 0c0-2.4 1.8-4.5 4-7.3z" fill="#4fb6ec"/><path d="M6.4 9.2a2 2 0 001.6 2" stroke="#d8f4ff" stroke-width="1" fill="none" stroke-linecap="round"/></svg>
          <b>{fmtNum(view.resources.oil, lang)}</b>
        </span>
        <span class="res food" title={tr('food')}>
          <svg viewBox="0 0 16 16"><path d="M8 14V5.2" stroke="#e2c15c" stroke-width="1.3" stroke-linecap="round"/><path d="M8 6.4C6.2 6 4.6 4.7 4.4 2.6 6.4 2.8 7.8 4 8 6.4zm0 2.7c1.9-.4 3.5-1.7 3.7-3.9-2 .2-3.5 1.5-3.7 3.9zm0 2.6c-1.8-.3-3.3-1.4-3.6-3.3 1.9.1 3.3 1.3 3.6 3.3z" fill="#8fd37f"/></svg>
          <b>{fmtNum(view.resources.food, lang)}</b>
        </span>
        <span class="res manpower" title={tr('manpower')}>
          <svg viewBox="0 0 16 16"><circle cx="8" cy="5.2" r="2.4" fill="#ec9c86"/><path d="M3.4 13.2c.4-2.6 2.2-4 4.6-4s4.2 1.4 4.6 4z" fill="#ec9c86"/></svg>
          <b>{fmtNum(view.resources.manpower, lang)}</b>
        </span>
        {#if myCountryPub && ((myCountryPub.war_weariness || 0) >= 1 || (myCountryPub.refugees || 0) >= 1)}
          <span class="clock weariness-chip" data-testid="weariness" title={tr('weariness')}>
            <b>{fmtNum(myCountryPub.war_weariness || 0, lang)}%</b>
          </span>
        {/if}
        {#if view.oil_price !== undefined}
          <span class="clock oil-price-chip" data-testid="oil-price" title={tr('oilPrice')}>
            <b>◈ {fmtNum(view.oil_price || 0, lang)} $</b>
          </span>
        {/if}
        <span class="clock"><b>{tr('tick')} {fmtNum(view.tick, lang)}</b></span>
      </div>
    {:else if world}
      <div class="top-stats">
        <span><b>{fmtNum(world.meta.countries.length, lang)}</b> {tr('countries')}</span>
        <span><b>{fmtNum(world.meta.provinces.length || world.meta.counts.provinces || 0, lang)}</b> {tr('provinces')}</span>
      </div>
    {/if}

    <div class="top-actions">
      {#if updateReady}
        <button class="update-btn" on:click={applyUpdate} data-testid="update-app">{tr('updateApp')}</button>
      {/if}
      {#if view}
        <button class="icon-btn" class:active={showReplay} on:click={openReplay} aria-label={tr('replay')} data-testid="replay-toggle">
          <svg viewBox="0 0 20 20"><path d="M4 10a6 6 0 106-6H6M6 2L4 4l2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 7.5l4 2.5-4 2.5z" fill="currentColor"/></svg>
        </button>
      {/if}
      {#if view && view.your_country !== null}
        <button class="icon-btn" class:active={showProfile} on:click={openProfile} aria-label={tr('profile')} data-testid="profile-toggle">
          <svg viewBox="0 0 20 20"><circle cx="10" cy="7" r="3.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 17c.6-3.4 3-5 6-5s5.4 1.6 6 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        </button>
      {/if}
      <button class="icon-btn" class:active={soundOn} on:click={toggleSound} aria-label={soundOn ? tr('soundOn') : tr('soundOff')} aria-pressed={soundOn} title={soundOn ? tr('soundOn') : tr('soundOff')} data-testid="sound-toggle">
        <svg viewBox="0 0 20 20"><path d="M4 8h3l4-3v10l-4-3H4z" fill="currentColor"/><path d="M14 7c1.3 1.6 1.3 4.4 0 6M16.2 5c2.4 2.8 2.4 7.2 0 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity={soundOn ? 1 : 0.25}/></svg>
      </button>
      {#if view && view.your_country !== null}
        <button class="icon-btn" class:active={showTech} on:click={() => (showTech = !showTech)} aria-label={tr('tech')} data-testid="tech-toggle">
          <svg viewBox="0 0 20 20"><path d="M8 3h4M9 3v4l-4 7a2 2 0 001.8 3h6.4A2 2 0 0015 14l-4-7V3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button class="icon-btn" class:active={showChat} on:click={() => (showChat = !showChat)} aria-label={tr('chat')} data-testid="chat-toggle">
          <svg viewBox="0 0 20 20"><path d="M3.5 4.5h13v9H8l-4.5 3v-3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M6.5 7.5h7M6.5 10.2h4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
        </button>
        <button class="icon-btn" class:active={showPlans} on:click={() => (showPlans = !showPlans)} aria-label={tr('plans')} data-testid="plans-toggle">
          <svg viewBox="0 0 20 20"><path d="M3 16c4-1 5-8 9-9 2-.5 4 0 5 1M14 5l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="4" cy="16" r="1.8" fill="currentColor"/></svg>
        </button>
      {/if}
      <button class="icon-btn" class:active={showLayers} on:click={() => (showLayers = !showLayers)} aria-label={tr('layers')} data-testid="layers-toggle">
        <svg viewBox="0 0 20 20"><path d="M10 3l7 4-7 4-7-4 7-4zM3 10l7 4 7-4M3 13l7 4 7-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
      </button>
      <button class="icon-btn" on:click={() => (showSearch = !showSearch)} aria-label={tr('search')} data-testid="search-toggle">
        <svg viewBox="0 0 20 20"><circle cx="8.6" cy="8.6" r="5.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12.8 12.8l4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      </button>
      <button class="lang-btn" on:click={toggleLang} data-testid="lang-toggle">{tr('language')}</button>
      {#if view && view.your_country !== null}
        <button class="icon-btn diplo-btn" class:active={showDiplomacy} on:click={() => { showDiplomacy = !showDiplomacy; }} aria-label={tr('diplomacy')} data-testid="diplomacy-toggle">
          <svg viewBox="0 0 20 20"><path d="M3 5.5h14v9H3z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3 6l7 5 7-5" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
          {#if myPeaceOffers.length + myAllianceOffers.length > 0}<span class="badge-dot"></span>{/if}
        </button>
      {/if}
      {#if user}
        <button class="user-chip" on:click={() => (showDiplomacy = !showDiplomacy)} title={tr('myCountry')}>
          {#if myCountry}<span class="flag">{countryBadge(myCountry.iso2)}</span>{/if}
          <span class="user-name">{myDisplayName}</span>
        </button>
        <button class="icon-btn" on:click={logout} aria-label={tr('logout')} title={tr('logout')} data-testid="logout-btn">
          <svg viewBox="0 0 20 20"><path d="M8 4H4v12h4M12.5 6.5L16 10l-3.5 3.5M16 10H8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      {:else}
        <button class="login-btn" on:click={() => openAuth('login')} data-testid="auth-open">{tr('login')}</button>
      {/if}
      <button class="icon-btn about-btn" on:click={() => (showAbout = true)} aria-label={tr('about')} title={tr('about')}>
        <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5M10 6.2v.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      </button>
    </div>
  </header>

  {#if showSearch}
    <div class="search-wrap" data-testid="search-panel">
      <div class="search-box">
        <svg viewBox="0 0 20 20"><circle cx="8.6" cy="8.6" r="5.6" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12.8 12.8l4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        <input type="text" placeholder={tr('searchPlaceholder')} bind:value={searchQuery} data-testid="search-input" use:focusOnMount />
        <button class="x-btn" on:click={() => { showSearch = false; searchQuery = ''; }}>×</button>
      </div>
      {#if searchQuery.trim()}
        <div class="search-results" data-testid="search-results">
          {#if searchResults.length === 0}
            <div class="search-empty">{tr('noResults')}</div>
          {:else}
            {#each searchResults as e}
              <button class="search-item" on:click={() => focusSearch(e)}>
                <span class="search-kind">{e.kind === 'country' ? '▣' : e.kind === 'province' ? '◆' : '●'}</span>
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
  {/if}

  {#if showTutorial && view && view.your_country !== null && !pickingMode}
    <div class="tutorial-hint" data-testid="tutorial-hint">
      <div class="tutorial-step">{tr('tutorial')} {fmtNum(tutorialStep + 1, lang)}/۴</div>
      <div class="tutorial-text">{tr('tut_' + tutorialStep)}</div>
      <div class="tutorial-dots">{#each [0, 1, 2, 3] as i}<span class:on={i <= tutorialStep}></span>{/each}</div>
      <div class="tutorial-actions">
        <button class="primary small-btn" on:click={nextTutorial} data-testid="tutorial-next">{tutorialStep >= 3 ? tr('close') : tr('tutorialNext')}</button>
        <button class="small-btn" on:click={skipTutorial} data-testid="tutorial-skip">{tr('tutorialSkip')}</button>
      </div>
    </div>
  {/if}

  {#if showReplay && view}
    <ReplayPanel {lang} data={replayData} loading={replayLoading} {eventText} onClose={() => (showReplay = false)} onVerify={verifyReplay} />
  {/if}

  {#if showProfile && view && view.your_country !== null}
    <ProfilePanel {lang} {view} data={profileData} loading={profileLoading} {myCountryCid} {myFlag} onClose={() => (showProfile = false)} />
  {/if}

  {#if showChat && view && view.your_country !== null}
    <ChatPanel {lang} {view} {chatMessages} {chatChannel} {countryLabel}
      onClose={() => (showChat = false)}
      onChannel={(ch) => (chatChannel = ch)}
      onSend={(text) => { if (sendOrder({ type: 'chat', channel: chatChannel, text })) showToast(tr('orderSent')); }} />
  {/if}

  {#if showTech && view && view.your_country !== null}
    <div class="tech-panel" data-testid="tech-panel">
      <div class="plans-panel-head">
        <span class="mini-title">{tr('tech')}</span>
        <button class="x-btn" on:click={() => (showTech = false)} aria-label={tr('close')}>×</button>
      </div>
      <div class="tech-stats">
        <span>{tr('weariness')}: <b>{fmtNum(myCountryPub?.war_weariness || 0, lang)}%</b></span>
        <span>{tr('refugees')}: <b>{fmtNum(myCountryPub?.refugees || 0, lang)}</b></span>
      </div>
      <div class="tech-grid">
        {#each techBranches as b}
          {@const lvl = myCountryPub?.[b.field] || 0}
          <button class="tech-btn" on:click={() => researchBranch(b.key)} data-testid={'tech-' + b.key}>
            <span class="tech-ico">{@html iconSvg(b.key === 'arms' ? 'fortification' : b.key === 'logistics' ? 'factory' : 'farm')}</span>
            <span class="grow"><b>{tr('tech_' + b.key)}</b><small>{tr('techLevel')} {fmtNum(lvl, lang)} · {fmtNum(160 + lvl * 200, lang)} $</small></span>
            <span class="tech-level">{fmtNum(lvl, lang)}</span>
          </button>
        {/each}
      </div>
      <div class="market-box">
        <div class="mini-title">{tr('market')}</div>
        <div class="market-row">
          <span>{tr('oilPrice')} <b>{fmtNum(view.oil_price || 0, lang)}$</b></span>
          <span>{tr('foodPrice')} <b>{fmtNum(view.food_price || 0, lang)}$</b></span>
          <span>{tr('goodsPrice')} <b>{fmtNum(view.goods_price || 0, lang)}$</b></span>
        </div>
        <button class="war-btn" class:active={myCountryPub?.war_economy} on:click={toggleWarEconomy} data-testid="war-economy-btn">{tr('warEconomy')}: {myCountryPub?.war_economy ? '●' : '○'}</button>
      </div>
      <div class="nuclear-box">
        <div class="mini-title">{tr('nuclear')} · {tr('nukes')}: {fmtNum(myCountryPub?.nukes || 0, lang)}</div>
        <div class="govern-row">
          <button class="small-btn" on:click={developNuke} data-testid="nuclear-develop">{tr('developNuke')} · ۲۲۰۰$</button>
          <button class="small-btn danger" on:click={launchNuke} data-testid="nuclear-launch">{tr('launchNuke')}</button>
        </div>
      </div>
    </div>
  {/if}

  {#if showPlans && view && view.your_country !== null}
    <div class="plans-panel" data-testid="plans-panel">
      <div class="plans-panel-head">
        <span class="mini-title">{tr('plans')}</span>
        <button class="x-btn" on:click={() => { showPlans = false; planMode = null; draftFrom = null; editingPlanId = null; }} aria-label={tr('close')}>×</button>
      </div>
      <div class="plan-section">
        <div class="mini-title">{tr('armySelect')}</div>
        <div class="army-row">
          {#each myArmies.slice(0, 4) as a}
            <button class="army-chip" class:active={selectedArmyId === a.id} on:click={() => (selectedArmyId = a.id)} data-testid="army-chip">
              <b>{a.name}</b><small>{a.general ? a.general : fmtNum(a.unit_ids.length, lang)}</small>
            </button>
          {/each}
        </div>
        {#if selectedArmyId !== null}
          <button class="front-btn" on:click={assignGeneral} data-testid="assign-general">{tr('assignGeneral')}{selectedArmy?.general ? ' · ' + selectedArmy.general : ''}</button>
        {/if}
        <div class="stance-row">
          {#each stanceOptions as st}
            <button class="stance-btn" class:active={selectedArmy?.stance === st} on:click={() => setStance(st)} data-testid={'stance-' + st}>{tr('stance_' + st)}</button>
          {/each}
        </div>
        {#if warEnemies.length}
          <div class="front-row">
            {#each warEnemies.slice(0, 2) as e}
              <button class="front-btn" class:active={selectedArmy?.front_country === e} on:click={() => assignFront(e)} data-testid="assign-front-btn">
                {tr('assignFront')} · {countryLabel(e)}
              </button>
            {/each}
          </div>
        {/if}
      </div>
      <div class="plan-section">
        <div class="kind-row">
          {#each planKindOptions as k}
            <button class="kind-btn kind-{k}" class:active={planMode === k} on:click={() => startPlan(k)} data-testid={'plan-kind-' + k}>
              <span class="kind-dot"></span>{tr('plan_' + k)}
            </button>
          {/each}
        </div>
        {#if planMode}
          <div class="plan-hint" data-testid="plan-hint">{draftFrom === null ? tr('drawStart') : tr('drawTarget')}</div>
        {/if}
      </div>
      {#if myPlans.length}
        <div class="plan-list">
          {#each myPlans as p}
            <div class="plan-row state-{p.state}" data-testid="plan-row">
              <div class="plan-info">
                <span class="plan-kind-dot kind-{p.kind}"></span>
                <span class="grow"><b>{tr('plan_' + p.kind)}</b><small>{tr(p.state)} · {fmtNum(p.planning, lang)}%</small></span>
              </div>
              <div class="plan-progress"><span style="width: {Math.max(0, Math.min(100, p.progress))}%"></span></div>
              <div class="plan-actions">
                {#if p.state === 'planning' || p.state === 'paused'}
                  <button class="primary tiny-btn" on:click={() => planControl(p.id, 'execute')} data-testid="plan-execute">{tr('execute')}</button>
                {/if}
                {#if p.state === 'executing'}
                  <button class="tiny-btn" on:click={() => planControl(p.id, 'pause')} data-testid="plan-pause">{tr('pause')}</button>
                {/if}
                {#if p.state !== 'done'}
                  <button class="tiny-btn" on:click={() => startEditPlan(p)} data-testid="plan-edit">{tr('edit')}</button>
                  <button class="tiny-btn danger" on:click={() => planControl(p.id, 'cancel')} data-testid="plan-cancel">{tr('cancelPlan')}</button>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if showLayers}
    <div class="layers-panel" data-testid="layers-panel">
      <div class="mini-title">{tr('layers')}</div>
      {#each layerOptions as l}
        <button class="layer-row" class:on={layers[l.key]} on:click={() => toggleLayer(l.key)} data-testid={'layer-' + l.key}>
          <span class="layer-dot"></span>
          <span class="grow">{tr('layer_' + l.key)}</span>
          <span class="layer-state">{layers[l.key] ? '●' : '○'}</span>
        </button>
      {/each}
    </div>
  {/if}

  <!-- First-run / picking hint -->
  {#if pickingMode}
    <div class="pick-stage" data-testid="pick-hint">
      <span class="pick-pulse"></span>
      <div><b>{tr('pickPrompt')}</b><small>{tr('pickLiveHint')}</small></div>
    </div>
    {#if pickedCountry && world}
      <PickSheet {lang} {pickedCountry} {pickedTaken} {pickError} {picking} {freeSuggestions} {pickCid}
        onPick={pickCountry} onClose={closePicking} onSuggestion={pickSuggestion} />
    {/if}
  {/if}

  <!-- Province card (map-first bottom sheet on mobile) -->
  {#if selectedProv && selectedState && world && !pickingMode}
    <aside class="sheet province-card" data-testid="province-card">
      <div class="sheet-grab"></div>
      <div class="sheet-head">
        <span class="sheet-flag">{countryBadge(selectedCountry?.iso2)}</span>
        <div class="grow">
          <b class="sheet-title">{labelOf(selectedProv, lang)}{#if selectedProv.cap}<span class="cap-badge">{tr('capital')}</span>{/if}</b>
          <small class="sheet-sub">
            <span style="color: {controllerCountry?.color || '#8fb4d8'}">●</span>
            {labelOf(controllerCountry, lang)}
            {#if selectedState.owner !== selectedState.controller} · {tr('occupied')} ({labelOf(ownerCountry, lang)}){/if}
          </small>
        </div>
        <button class="close-btn" on:click={() => { selectedPid = null; selectedUnitId = null; }} aria-label={tr('close')} data-testid="close-sheet">×</button>
      </div>
      <div class="sheet-body">
        <div class="control-bar" title={tr('control')}>
          <div class="control-fill" style="width: {Math.max(0, Math.min(100, selectedState.control))}%"></div>
          <span>{tr('control')} {fmtNum(selectedState.control, lang)}%</span>
        </div>
        {#if selectedState.supply !== undefined}
          <div class="control-bar supply-bar" class:cut={selectedState.supply < 45} title={tr('supply')}>
            <div class="supply-fill" style="width: {Math.max(0, Math.min(100, selectedState.supply))}%"></div>
            <span>{selectedState.supply < 45 ? tr('supplyCut') : tr('supply')} {fmtNum(selectedState.supply, lang)}%</span>
          </div>
        {/if}
        <div class="terrain-weather-chip" data-testid="terrain-weather">
          <span>{tr('terrain')}: {tr('terrain_' + (selectedProv.terrain || 'plains'))}</span>
          <span>{tr('weather')}: {tr('weather_' + (selectedState.weather || 'clear'))}</span>
          {#if selectedState.demilitarized}<span class="chip-warn">{tr('demilitarized')}</span>{/if}
          {#if selectedState.devastated}<span class="chip-danger">{tr('devastated')}</span>{/if}
        </div>
        {#if (selectedState.highway || 0) + (selectedState.railway || 0) + (selectedState.bridge || 0) + (selectedState.canal || 0) + (selectedState.shipyard || 0) > 0}
          <div class="infra-chips" data-testid="infra-chips">
            {#if selectedState.highway}<span>{tr('infra_highway')} {fmtNum(selectedState.highway, lang)}</span>{/if}
            {#if selectedState.railway}<span>{tr('infra_railway')} {fmtNum(selectedState.railway, lang)}</span>{/if}
            {#if selectedState.bridge}<span>{tr('infra_bridge')} {fmtNum(selectedState.bridge, lang)}</span>{/if}
            {#if selectedState.canal}<span>〰 {tr('infra_canal')} {fmtNum(selectedState.canal, lang)}</span>{/if}
            {#if selectedState.shipyard}<span>{tr('infra_shipyard')} {fmtNum(selectedState.shipyard, lang)}</span>{/if}
          </div>
        {/if}
        {#if selectedState.owner !== selectedState.controller}
          <div class="control-bar resist-bar" title={tr('resistance')}>
            <div class="resist-fill" style="width: {Math.max(0, Math.min(100, selectedState.resistance || 0))}%"></div>
            <span>{tr('resistance')} {fmtNum(selectedState.resistance || 0, lang)}%</span>
          </div>
          <div class="control-bar collab-bar" title={tr('collaboration')}>
            <div class="collab-fill" style="width: {Math.max(0, Math.min(100, selectedState.collaboration || 0))}%"></div>
            <span>{tr('collaboration')} {fmtNum(selectedState.collaboration || 0, lang)}%</span>
          </div>
          {#if myOwned}
            <div class="govern-row">
              <button class="small-btn" on:click={() => govern('collaborate')} data-testid="govern-collaborate">{tr('collaborate')}</button>
              <button class="small-btn danger" on:click={() => govern('repress')} data-testid="govern-repress">{tr('repress')}</button>
            </div>
          {/if}
        {/if}
        {#if controllerPub?.is_ai && controllerTrait && controllerTrait !== 'player'}
          <div class="trait-chip" data-testid="ai-trait">{tr('aiTrait')}: {tr('ai_' + controllerTrait)}</div>
        {/if}

        {#if selectedUnit && selectedUnit.owner === view?.your_country}
          <div class="unit-selected">
            <span class="unit-badge">{@html iconSvg(selectedUnit.kind)}</span>
            <span class="grow"><b>{tr('unit_' + selectedUnit.kind)}</b> <small>{fmtNum(selectedUnit.strength, lang)}% · {tr('supply')} {fmtNum(selectedUnit.supply, lang)}%</small></span>
            {#if pendingProposal}
              <button class="primary small-btn" on:click={confirmPending} data-testid="confirm-order">
                {pendingProposal.kind === 'move' ? tr('moveHere') : selectedUnit.kind === 'missile' ? tr('missileStrike') : selectedUnit.kind === 'air' ? tr('bombing') : selectedUnit.kind === 'navy' ? tr('blockade') : tr('attackHere')}
              </button>
              {#if selectedUnit.kind === 'air' && pendingProposal.kind === 'attack'}
                <button class="small-btn" on:click={() => airMission('superiority')} data-testid="superiority-btn">{tr('superiority')}</button>
                <button class="small-btn" on:click={() => airMission('sead')} data-testid="sead-btn">{tr('sead')}</button>
                <button class="small-btn" on:click={() => airMission('strategic')} data-testid="strategic-btn">{tr('strategic')}</button>
              {/if}
              <button class="small-btn" on:click={schedulePending} data-testid="schedule-order">{tr('schedule')}</button>
              <button class="small-btn" on:click={() => (selectedUnitId = null)}>{tr('cancel')}</button>
            {:else if selectedUnit.location === selectedPid}
              <button class="small-btn" on:click={orderDefend}>{tr('defend')}</button>
            {:else}
              <button class="small-btn" on:click={() => (selectedUnitId = null)}>{tr('cancel')}</button>
            {/if}
          </div>
        {/if}

        {#if myOwned && view && view.your_country !== null}
          <div class="action-row">
            <button class="action-btn" class:active={cardTab === 'build'} on:click={() => (cardTab = cardTab === 'build' ? 'main' : 'build')} data-testid="action-build">
              <svg viewBox="0 0 20 20"><path d="M3 16h14M5 16V8l5-4 5 4v8M8 16v-4h4v4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
              <span>{tr('build')}</span>
            </button>
            <button class="action-btn" class:active={cardTab === 'recruit'} on:click={() => (cardTab = cardTab === 'recruit' ? 'main' : 'recruit')} data-testid="action-recruit">
              <svg viewBox="0 0 20 20"><path d="M10 3l2 4 4 .6-3 2.8.8 4.1L10 12.4 6.2 14.5 7 10.4 4 7.6 8 7z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
              <span>{tr('recruit')}</span>
            </button>
            <button class="action-btn" class:active={cardTab === 'army'} on:click={() => (cardTab = cardTab === 'army' ? 'main' : 'army')} data-testid="action-army">
              <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.4" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.6 6.6l6.8 6.8M13.4 6.6l-6.8 6.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
              <span>{tr('army')}</span>
            </button>
          </div>

          {#if cardTab === 'build'}
            <div class="choice-row">
              {#each buildOptions as b}
                <button class="choice-btn" on:click={() => build(b.key)} data-testid="build-btn">
                  <span class="choice-ico">{@html iconSvg(b.key)}</span>
                  <b>{tr('building_' + b.key)}</b>
                  <small>{fmtNum(b.cost, lang)} $</small>
                </button>
              {/each}
            </div>
          {/if}

          {#if cardTab === 'recruit'}
            <div class="choice-row">
              {#each recruitOptions as r}
                <button class="choice-btn" on:click={() => recruit(r.kind)} data-testid="recruit-btn">
                  <span class="choice-ico">{@html iconSvg(r.kind)}</span>
                  <b>{tr('unit_' + r.kind)}</b>
                  <small>{fmtNum(r.money, lang)} $ · {fmtNum(r.manpower, lang)}</small>
                </button>
              {/each}
            </div>
          {/if}

          {#if cardTab === 'army'}
            {#if provinceUnits.length === 0}
              <div class="empty-note">{tr('noUnits')}</div>
            {:else}
              <div class="unit-list">
                {#each provinceUnits as u}
                  <button class="unit-chip {selectedUnitId === u.id ? 'selected' : ''} {u.owner === view.your_country ? 'mine' : 'foreign'}"
                    on:click={() => selectUnit(u)} data-testid="unit-chip">
                    <span class="unit-badge">{@html iconSvg(u.kind)}</span>
                    <span class="grow">
                      <b>{tr('unit_' + u.kind)}</b>
                      <small>{fmtNum(u.strength, lang)}% · {tr('supply')} {fmtNum(u.supply, lang)}% · {u.mission ? tr(u.mission) : tr('state_' + (u.state || 'idle'))}{#if (u.xp || 0) > 0} · {fmtNum(u.xp || 0, lang)} {unitRank(u.xp, lang)}{/if}{#if u.general} · {u.general}{/if}</small>
                    </span>
                  </button>
                {/each}
              </div>
            {/if}
          {/if}
        {:else if view && view.your_country !== null && selectedState.controller !== view.your_country}
          <div class="action-row diplo-row">
            {#if !warWithSelected && !alliedWithSelected}
              <button class="action-btn danger" on:click={() => declareWarOn(selectedState.controller)} data-testid="declare-war-btn">
                <svg viewBox="0 0 20 20"><path d="M4 16L15 5M12 4l4 1-1 4M7 13l-3-1 1-3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
                <span>{tr('declareWar')}</span>
              </button>
              <button class="action-btn" on:click={() => proposeAlliance(selectedState.controller)} data-testid="alliance-btn">
                <svg viewBox="0 0 20 20"><path d="M3 10l4-4 3 3-4 4zM17 10l-4-4-3 3 4 4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>
                <span>{tr('proposeAlliance')}</span>
              </button>
            {:else if warWithSelected}
              <button class="action-btn" on:click={() => spyMission('recon')} data-testid="spy-recon-btn">
                <svg viewBox="0 0 20 20"><circle cx="9" cy="9" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12.5 12.5l3.5 3.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
                <span>{tr('recon')}</span>
              </button>
              <button class="action-btn" on:click={() => spyMission('sabotage')} data-testid="spy-sabotage-btn">
                <svg viewBox="0 0 20 20"><path d="M10 3l6 3v4c0 3.6-2.4 6-6 7-3.6-1-6-3.4-6-7V6l6-3z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7 7l6 6M13 7l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                <span>{tr('sabotage')}</span>
              </button>
              <button class="action-btn" on:click={() => proposePeace(selectedState.controller)} data-testid="peace-btn">
                <svg viewBox="0 0 20 20"><path d="M4 10c2-4 5-4 7 0s5 4 7 0M4 14c2-4 5-4 7 0s5 4 7 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                <span>{tr('proposePeace')}</span>
              </button>
            {:else}
              <div class="allied-note">{tr('alliances')}: {labelOf(controllerCountry, lang)}</div>
            {/if}
          </div>
        {/if}
      </div>
    </aside>
  {/if}

  <!-- Diplomacy sheet -->
  {#if view && view.your_country !== null && showDiplomacy && world && myCountry}
    <aside class="sheet diplo-panel" data-testid="diplomacy-panel">
      <div class="sheet-grab"></div>
      <div class="sheet-head">
        <span class="sheet-flag">{countryBadge(myCountry.iso2)}</span>
        <div class="grow">
          <b class="sheet-title">{countryName(myCountry, lang)}</b>
          <small class="sheet-sub">{tr('score')} {fmtNum(view.countries[view.your_country]?.score || 0, lang)}</small>
        </div>
        <button class="close-btn" on:click={() => (showDiplomacy = false)} aria-label={tr('close')} data-testid="close-diplomacy">×</button>
      </div>
      <div class="sheet-body diplo-body">
        {#if myPeaceOffers.length || myAllianceOffers.length}
          {#each myPeaceOffers as o}
            <div class="offer-row">
              <span class="grow"><b>{countryLabel(o.from)}</b> · {tr('peaceOffer')}</span>
              <button class="primary small-btn" on:click={() => respondPeace(o.from, true)}>{tr('accept')}</button>
              <button class="small-btn" on:click={() => respondPeace(o.from, false)}>{tr('reject')}</button>
            </div>
          {/each}
          {#each myAllianceOffers as o}
            <div class="offer-row">
              <span class="grow"><b>{countryLabel(o.from)}</b> · {tr('allianceOffer')}</span>
              <button class="primary small-btn" on:click={() => respondAlliance(o.from, true)}>{tr('accept')}</button>
              <button class="small-btn" on:click={() => respondAlliance(o.from, false)}>{tr('reject')}</button>
            </div>
          {/each}
        {/if}
        {#if view.pending_orders && view.pending_orders.length}
          <div class="pending-orders" data-testid="pending-orders">
            <div class="mini-title">{tr('pendingOrders')}</div>
            {#each view.pending_orders.slice(0, 4) as po}
              <div class="mini-row"><span>{tr(po.order?.type || 'order')}</span><b>#{fmtNum(po.execute_tick, lang)}</b></div>
            {/each}
          </div>
        {/if}
        <div class="diplo-cols">
          <div>
            <div class="mini-title">{tr('wars')}</div>
            {#if view.wars.length === 0}<div class="empty-note">{tr('none')}</div>{:else}
              {#each view.wars.slice(0, 4) as [a, b]}
                <div class="mini-row"><span>{countryLabel(a)}</span><span class="vs">VS</span><span>{countryLabel(b)}</span></div>
              {/each}
            {/if}
            <div class="mini-title">{tr('alliances')}</div>
            {#if myAlliances.length === 0}
              <div class="empty-note">{tr('none')}</div>
            {:else}
              {#each myAlliances.slice(0, 4) as al}
                <div class="mini-row"><span>{countryLabel(al.other)}</span><button class="tiny-btn danger" on:click={() => breakAlliance(al.other)} data-testid="break-alliance-btn">{tr('breakAlliance')}</button></div>
              {/each}
            {/if}
          </div>
          <div>
            <div class="mini-title">{tr('rankingTitle')}</div>
            <div class="ranking-list" data-testid="ranking-list">
              {#each rankingTop as row, i}
                <div class="mini-row"><span>{fmtNum(i + 1, lang)}. {countryLabel(row.cid)}</span><b>{fmtNum(row.score, lang)}</b></div>
              {/each}
            </div>
          </div>
        </div>
      </div>
    </aside>
  {/if}

  {#if topEvent}
    <div class="events-ticker" data-testid="events-ticker">
      <span class="live-dot"></span>
      <span class="ticker-item sev-{topEvent.severity}">{eventText(topEvent)}</span>
    </div>
  {/if}

  <div class="zoom-controls">
    <button on:click={() => zoom(1.5)} aria-label={tr('zoomIn')} data-testid="zoom-in">+</button>
    <button on:click={() => zoom(1 / 1.5)} aria-label={tr('zoomOut')} data-testid="zoom-out">−</button>
    <button on:click={resetView} aria-label={tr('worldView')} data-testid="reset-view">◎</button>
  </div>

  {#if toast}
    <div class="toast" data-testid="toast">{toast}</div>
  {/if}

  {#if !ready}
    <LoadingScreen {lang} {progress} {progressKey} {world} />
  {/if}

  {#if showAuth}
    <AuthMenu
      {lang}
      {world}
      {view}
      initialMode={authMode}
      onLogin={handleLogin}
      onClose={() => (showAuth = false)}
    />
  {/if}

  {#if showMenu}
    <LiveMenu
      {lang}
      {user}
      {view}
      {world}
      {myCountry}
      {myCountryPub}
      {soundOn}
      {colorBlind}
      {reduceMotionUI}
      {canInstall}
      {updateReady}
      onClose={() => (showMenu = false)}
      onAuth={(mode) => openAuth(mode)}
      onLogout={logout}
      onOpen={openFromMenu}
      onToggleLang={toggleLang}
      onToggleSound={toggleSound}
      onToggleColorBlind={toggleColorBlind}
      onToggleReducedMotion={toggleReducedMotion}
      onInstall={installApp}
      onShare={shareMap}
      onApplyUpdate={applyUpdate}
    />
  {/if}

  {#if showAbout}
    <AboutModal {lang} {world} {colorBlind} {reduceMotionUI}
      onClose={() => (showAbout = false)} onToggleColorBlind={toggleColorBlind} onToggleReducedMotion={toggleReducedMotion} onInstall={installApp} onShare={shareMap} />
  {/if}
</div>
