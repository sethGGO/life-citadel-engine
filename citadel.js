(() => {
  /* Theme first, before anything is drawn: saved choice wins, otherwise the device setting. */
  try {
    let v = null;
    try { v = window.localStorage.getItem('lc-theme'); } catch (_) {}
    if (!v) { try { v = window.sessionStorage.getItem('lc-theme'); } catch (_) {} }
    if (!v) { try { const m = /(?:^|;)lc-theme=([a-z]+)/.exec(window.name || ''); v = m && m[1]; } catch (_) {} }
    const sysDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = (v === 'dark' || ((v !== 'light') && sysDark)) ? 'dark' : 'light';
  } catch (_) {}
  const DATA = window.__CITADEL_DATA__;
  if (!DATA) return;
  const AREAS = DATA.areas || [];
  const LONDON = 'Europe/London';
  const app = document.getElementById('app');
  const mapWrap = document.getElementById('map-wrap');
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');
  const pinsBox = document.getElementById('pins');
  const panel = document.getElementById('panel');
  const sheetBackdrop = document.getElementById('sheet-backdrop');
  const sheetContent = document.getElementById('sheet-content');
  const sheetTitle = document.getElementById('sheet-title');
  const sheetSub = document.getElementById('sheet-sub');

  /* District positions and pin anchor points in the 1600x1000 illustrated city. */
  const DIST = {
    venture:      { x: 865,  y: 430, ax: 865,  ay: 238, tile: '#1F4463' },
    relationships: { x: 1010, y: 625, ax: 1010, ay: 526, tile: '#A4533B' },
    family:        { x: 1120, y: 378, ax: 1120, ay: 208, tile: '#2E7D5B' },
    money:         { x: 585,  y: 520, ax: 585,  ay: 382, tile: '#6A5A8C' },
    health:        { x: 748,  y: 322, ax: 748,  ay: 220, tile: '#2E7D8C' },
    learning:      { x: 1325, y: 548, ax: 1325, ay: 386, tile: '#8A5A12' },
  };
  const TONE = {
    amber: { dot:'#B37212', ring:'#E0A23E', soft:'rgba(224,162,62,.18)' },
    red:   { dot:'#B94137', ring:'#E07A6F', soft:'rgba(185,65,55,.16)' },
    green: { dot:'#2E7D5B', ring:'#6FBF97', soft:'rgba(46,125,91,.16)' },
  };
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let selected = Math.max(0, AREAS.findIndex(a => a.focus));
  if (selected < 0) selected = 0;
  let hoverIdx = -1;
  let panelMode = 'today';
  let activeTab = 'city';
  let phase = 'day';
  let zoom = 1, panX = 0, panY = 0;
  let W = 0, H = 0, DPR = 1, scale = 1, ox = 0, oy = 0;
  let worldCanvas = null, worldPhase = null, LIT = [];
  const pinEls = [];
  const areaByIndex = (i) => AREAS[i] || AREAS[0];

  /* ---------- time + formatting ---------- */
  function londonParts(d) {
    const parts = new Intl.DateTimeFormat('en-GB',{timeZone:LONDON,weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(d);
    const o = {}; for (const p of parts) o[p.type] = p.value; return o;
  }
  function londonTime(d, opts={hour:'2-digit',minute:'2-digit',hourCycle:'h23'}) {
    return new Intl.DateTimeFormat('en-GB',{timeZone:LONDON,...opts}).format(d);
  }
  function londonDayKey(d) {
    if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    const dt = d instanceof Date ? d : new Date(d);
    if (isNaN(dt)) return '';
    return new Intl.DateTimeFormat('en-CA',{timeZone:LONDON,year:'numeric',month:'2-digit',day:'2-digit'}).format(dt);
  }
  function parseDate(v) {
    if (!v) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + 'T00:00:00Z');
    const d = new Date(v);
    return isNaN(d) ? null : d;
  }
  function humanGap(ms) {
    if (ms <= 0) return 'now';
    const m = Math.round(ms/60000);
    if (m < 1) return 'under 1 min';
    if (m < 60) return m + ' min';
    const h = Math.floor(m/60), mm = m%60;
    if (h < 24) return mm ? h + 'h ' + mm + 'm' : h + 'h';
    const d = Math.floor(h/24), hh = h%24;
    return hh ? d + 'd ' + hh + 'h' : d + 'd';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function badgeFor(area, now = new Date()) {
    const c = area.countdown;
    if (!c) return area.when || '';
    if (c.mode === 'since') {
      const d = parseDate(c.date); if (!d) return '';
      const days = Math.max(1, Math.floor((now - d) / 86400000));
      return 'day ' + days;
    }
    if (c.mode === 'today') return 'today';
    const d = parseDate(c.date); if (!d) return area.when || '';
    if (now >= d) {
      if (c.end) { const e = parseDate(c.end); if (e && now < e) return 'now'; }
      return c.label ? 'passed' : '';
    }
    const todayKey = londonDayKey(now), targetKey = londonDayKey(d);
    if (todayKey === targetKey) return 'today';
    const tomorrow = new Date(now.getTime() + 86400000);
    if (londonDayKey(tomorrow) === targetKey) return 'tomorrow';
    const days = Math.ceil((d - now) / 86400000);
    if (days <= 14) return days + 'd';
    return londonTime(d,{day:'numeric',month:'short'});
  }
  function milestoneDate(c) {
    if (!c) return '';
    if (c.mode === 'today') return 'Today';
    if (c.mode === 'since') {
      const d = parseDate(c.date);
      return d ? 'Since ' + londonTime(d,{day:'numeric',month:'short',year:'numeric'}) : '';
    }
    const d = parseDate(c.date);
    return d ? londonTime(d,{weekday:'short',day:'numeric',month:'short',year:'numeric'}) : '';
  }

  /* ---------- weather, daylight, clock ---------- */
  const WX = {0:['Clear','☀'],1:['Mostly clear','◐'],2:['Partly cloudy','⛅'],3:['Cloudy','☁'],45:['Fog','≋'],48:['Fog','≋'],51:['Light drizzle','☂'],53:['Drizzle','☂'],55:['Heavy drizzle','☂'],56:['Freezing drizzle','☂'],57:['Freezing drizzle','☂'],61:['Light rain','☂'],63:['Rain','☂'],65:['Heavy rain','☂'],66:['Freezing rain','☂'],67:['Freezing rain','☂'],71:['Light snow','❄'],73:['Snow','❄'],75:['Heavy snow','❄'],77:['Snow grains','❄'],80:['Showers','☂'],81:['Showers','☂'],82:['Heavy showers','☂'],85:['Snow showers','❄'],86:['Snow showers','❄'],95:['Thunder','⚡'],96:['Thunder','⚡'],99:['Thunder','⚡']};
  const WXN = {clear:['Clear','☀'],partly:['Partly cloudy','⛅'],overcast:['Cloudy','☁'],fog:['Fog','≋'],drizzle:['Drizzle','☂'],rain:['Rain','☂'],heavy:['Heavy rain','☂'],thunder:['Thunder','⚡'],snow:['Snow','❄']};
  const SKY = { day:'#BFE0F3', dusk:'#8FA3C7', night:'#141B2E' };
  const FX = {
    clear:   {tint:null, a:0},
    partly:  {tint:null, a:0, clouds:4},
    overcast:{tint:'#9AA5B1', a:.18},
    fog:     {tint:'#E8EDF0', a:.35, bands:3},
    drizzle: {tint:'#8F9BA8', a:.22, rain:60, slant:.16},
    rain:    {tint:'#7D8A99', a:.30, rain:150, slant:.28, ripples:true},
    heavy:   {tint:'#6C7988', a:.38, rain:250, slant:.42, ripples:true},
    thunder: {tint:'#6C7988', a:.38, rain:250, slant:.42, ripples:true, flash:true},
    snow:    {tint:'#F2F6FA', a:.25, snow:120}
  };
  function wxStateFrom(w) {
    if (!w) return null;
    const c = w.code;
    if (c === 95 || c === 96 || c === 99) return 'thunder';
    if ([71,73,75,77,85,86].includes(c) || (w.snowfall || 0) > 0.05) return 'snow';
    if (c === 45 || c === 48) return 'fog';
    if ([65,67,82].includes(c)) return 'heavy';
    if ([63,66,80,81].includes(c) || ((w.rain || 0) + (w.showers || 0)) > 0.5) return 'rain';
    if ([51,53,55,56,57,61].includes(c) || (w.precipitation || 0) > 0.05) return 'drizzle';
    if (c === 0 || c === 1) return 'clear';
    if (c === 2) return 'partly';
    if (c === 3) return 'overcast';
    if (w.cloudCover != null) return w.cloudCover < 25 ? 'clear' : (w.cloudCover < 60 ? 'partly' : 'overcast');
    return null;
  }
  function minsOf(iso) { const m = /T(\d{2}):(\d{2})/.exec(iso || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; }
  function londonMins(d) { const p = londonParts(d); return (+p.hour) * 60 + (+p.minute); }
  function weatherAgeMs(now) { const w = DATA.weather; if (!w || !w.fetchedAt) return Infinity; const f = new Date(w.fetchedAt); return isNaN(f) ? Infinity : now - f; }
  /* Day phase follows London sunrise/sunset from the last build plus the live clock, so dusk arrives on time between refreshes. */
  function livePhase(now) {
    const w = DATA.weather || {};
    const sr = minsOf(w.sunrise), ss = minsOf(w.sunset), m = londonMins(now);
    if (sr != null && ss != null) {
      if (m >= sr - 45 && m < sr + 15) return {world:'dusk', label:'Dawn'};
      if (m >= sr + 15 && m < ss - 30) return {world:'day', label:'Day'};
      if (m >= ss - 30 && m < ss + 45) return {world:'dusk', label:'Dusk'};
      return {world:'night', label:'Night'};
    }
    if (weatherAgeMs(now) < 3 * 3600e3 && w.isDay != null) return w.isDay ? {world:'day', label:'Day'} : {world:'night', label:'Night'};
    if (m >= 8 * 60 && m < 16 * 60) return {world:'day', label:'Day'};
    if (m >= 7 * 60 && m < 17 * 60 + 30) return {world:'dusk', label:'Dusk'};
    return {world:'night', label:'Night'};
  }
  function liveWx(now) {
    const w = DATA.weather;
    if (!w || w.temp == null || weatherAgeMs(now) > 3 * 3600e3) return null;
    return wxStateFrom(w);
  }
  /* Time of day (tpv) and weather layers (wxSet) are independent. Layers: cloud 0-2, fog, rain 0-3, snow, thunder. */
  let tpv = 'auto', wxMan = false;
  const wxSet = new Set();
  const RAIN_NAME = ['', 'Drizzle', 'Rain', 'Heavy rain'];
  function layersFrom(w) {
    if (!w) return null;
    const c = w.code, L = {cloud:0, fog:0, rain:0, snow:0, thunder:0};
    if (c === 95 || c === 96 || c === 99) { L.thunder = 1; L.rain = 3; }
    else if ([71,73,75,77,85,86].includes(c) || (w.snowfall || 0) > 0) L.snow = 1;
    else if ([65,67,82].includes(c)) L.rain = 3;
    else if ([63,66,80,81].includes(c) || ((w.rain || 0) + (w.showers || 0)) > 0.5) L.rain = 2;
    else if ([51,53,55,56,57,61].includes(c) || (w.precipitation || 0) > 0) L.rain = 1;
    if (c === 45 || c === 48 || (w.visibility != null && w.visibility < 1000)) L.fog = 1;
    const byCode = c === 3 ? 2 : (c === 2 ? 1 : 0);
    const cc = w.cloudCover, byCover = cc == null ? 0 : (cc >= 60 ? 2 : (cc >= 40 ? 1 : 0));
    L.cloud = Math.max(byCode, byCover);
    return L;
  }
  function layersOfSet() {
    const L = {cloud: wxSet.has('cloud') ? 2 : 0, fog: wxSet.has('fog') ? 1 : 0, rain: 0, snow: wxSet.has('snow') ? 1 : 0, thunder: wxSet.has('thunder') ? 1 : 0};
    if (wxSet.has('rain')) L.rain = L.thunder ? 3 : 2;
    return L;
  }
  function layerNames(L) {
    if (!L) return [];
    const n = [];
    if (L.cloud) n.push('Cloud'); if (L.fog) n.push('Fog');
    if (L.rain) n.push(RAIN_NAME[L.rain]); if (L.snow) n.push('Snow'); if (L.thunder) n.push('Thunder');
    return n;
  }
  function layerIcons(L, world) {
    if (!L) return '◌';
    const i = [];
    if (L.cloud) i.push('☁'); if (L.fog) i.push('≋');
    if (L.rain && !L.thunder) i.push('☂'); if (L.snow) i.push('❄'); if (L.thunder) i.push('⚡');
    if (!i.length) return world === 'night' ? '☾' : '☀';
    if (i.length > 3) i.splice(i.indexOf('☁'), 1);
    return i.join('');
  }
  function mixHex(parts) {
    let r = 0, g = 0, b = 0, t = 0;
    parts.forEach(([h, a]) => { const n = parseInt(h.slice(1), 16); r += (n >> 16 & 255) * a; g += (n >> 8 & 255) * a; b += (n & 255) * a; t += a; });
    const x = (v) => ('0' + Math.round(v / t).toString(16)).slice(-2);
    return '#' + x(r) + x(g) + x(b);
  }
  /* Turns a layer set into drawing settings. Overlay strength combines and is capped so the city stays readable. */
  function composeFx(L) {
    const fx = {tint:null, a:0, bands:0, rain:0, slant:0, ripples:false, snow:0, flash:false, clouds:0, sunA:0};
    if (!L) { fx.sunA = .30; return fx; }
    const parts = [];
    if (L.cloud === 1) fx.clouds = 4;
    if (L.cloud === 2) parts.push(['#9AA5B1', .18]);
    if (L.fog) { parts.push(['#E8EDF0', .35]); fx.bands = 3; }
    if (L.rain === 1) { parts.push(['#8F9BA8', .22]); fx.rain = 60; fx.slant = .16; }
    if (L.rain === 2) { parts.push(['#7D8A99', .30]); fx.rain = 150; fx.slant = .28; fx.ripples = true; }
    if (L.rain === 3) { parts.push(['#6C7988', .38]); fx.rain = 250; fx.slant = .42; fx.ripples = true; }
    if (L.snow) { parts.push(['#F2F6FA', .25]); fx.snow = 120; }
    if (L.thunder) fx.flash = true;
    if (parts.length) { fx.tint = mixHex(parts); fx.a = Math.min(.45, 1 - parts.reduce((k, p) => k * (1 - p[1]), 1)); }
    if (!L.fog && !L.rain && !L.snow && L.cloud < 2) fx.sunA = L.cloud === 1 ? .30 : .44;
    return fx;
  }
  function liveLayers(now) {
    const w = DATA.weather;
    if (!w || w.temp == null || weatherAgeMs(now) > 3 * 3600e3) return null;
    return layersFrom(w);
  }
  /* Colour mode (v5): theme only changes the chrome. It never touches the city time, the weather layers or the Preview chips.
     'system' (nothing saved) follows the device live; 'light' or 'dark' is a saved choice. localStorage first; sessionStorage and window.name for sandboxed frames. */
  const THEME_KEY = 'lc-theme';
  let pref = 'system';
  let sysMq = null;
  let persistOK = true;
  let hostTheme = null;   /* 'dark' | 'light' | null: colour scheme the dashboard host reports (see hostThemeFrom) */
  function canPersist(){ try { const k = THEME_KEY + '-probe'; window.localStorage.setItem(k, '1'); const ok = window.localStorage.getItem(k) === '1'; window.localStorage.removeItem(k); return ok; } catch (_) { return false; } }
  function hostThemeFrom(d){
    try {
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (_) { return null; } }
      if (!d || typeof d !== 'object') return null;
      const tagged = d.type === 'chatVisualThemeMessage' || d.kind === 'chatVisualThemeMessage' || d.name === 'chatVisualThemeMessage' || d.event === 'chatVisualThemeMessage' || Object.prototype.hasOwnProperty.call(d, 'chatVisualThemeMessage');
      if (!tagged) return null;
      const objs = [d, d.payload, d.data, d.message, d.detail, d.chatVisualThemeMessage];
      for (const o of objs) {
        if (!o || typeof o !== 'object') { if (o === 'dark' || o === 'light') return o; continue; }
        for (const k of ['theme', 'colorScheme', 'colourScheme', 'mode', 'resolvedTheme', 'appearance', 'scheme']) { if (o[k] === 'dark' || o[k] === 'light') return o[k]; }
        for (const k of ['dark', 'isDark', 'darkMode']) { if (typeof o[k] === 'boolean') return o[k] ? 'dark' : 'light'; }
      }
    } catch (_) {}
    return null;
  }
  function readTheme(){
    let v = null;
    try { v = window.localStorage.getItem(THEME_KEY); } catch (_) {}
    if (!v) { try { v = window.sessionStorage.getItem(THEME_KEY); } catch (_) {} }
    if (!v) { try { const m = /(?:^|;)lc-theme=([a-z]+)/.exec(window.name || ''); v = m && m[1]; } catch (_) {} }
    return (v === 'dark' || v === 'light') ? v : 'system';
  }
  function saveTheme(v){
    if (v === 'system') {
      try { window.localStorage.removeItem(THEME_KEY); } catch (_) {}
      try { window.sessionStorage.removeItem(THEME_KEY); } catch (_) {}
      try { window.name = (window.name || '').replace(/(?:^|;)lc-theme=[a-z]+/g, '').replace(/^;/, ''); } catch (_) {}
      return;
    }
    try { window.localStorage.setItem(THEME_KEY, v); } catch (_) {}
    try { window.sessionStorage.setItem(THEME_KEY, v); } catch (_) {}
    try { window.name = ((window.name || '').replace(/(?:^|;)lc-theme=[a-z]+/g, '') + ';lc-theme=' + v).replace(/^;/, ''); } catch (_) {}
  }
  function sysIsDark(){ try { return !!(sysMq && sysMq.matches); } catch (_) { return false; } }
  function isDark(){ return pref === 'dark' || (pref === 'system' && (hostTheme ? hostTheme === 'dark' : sysIsDark())); }
  function paintTheme(){
    const d = isDark();
    document.documentElement.dataset.theme = d ? 'dark' : 'light';
    try { const m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', d ? '#141B2E' : '#F5F2EB'); } catch (_) {}
    const b = document.getElementById('theme-toggle');
    if (b) { b.setAttribute('aria-checked', d ? 'true' : 'false'); b.title = 'Dark mode: ' + (d ? 'on' : 'off') + (pref === 'system' ? ' (following your device)' : ''); }
    const hint = document.getElementById('tc-hint'), rs = document.getElementById('tc-reset');
    if (hint) hint.hidden = pref !== 'system';
    if (rs) rs.hidden = pref === 'system';
    const nt = document.getElementById('tc-note'); if (nt) nt.hidden = !(pref !== 'system' && !persistOK);
  }
  function placeThemeCard(){
    const card = document.getElementById('theme-card'), t = document.getElementById('theme-toggle');
    if (!card || !t) return;
    const r = t.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    card.style.top = Math.round(r.bottom + 6) + 'px';
    card.style.left = 'auto';
    let right = Math.max(8, Math.round(vw - r.right));
    /* Desktop: keep the card off the Preview controls. If it would sit on them, move it left of that cluster. */
    try {
      const cl = vw > 760 ? document.querySelector('.controls') : null;
      if (cl && cl.offsetParent) {
        const q = cl.getBoundingClientRect(), top = r.bottom + 6, h = card.offsetHeight || 60;
        if (q.width > 0 && q.top < top + h && q.bottom > top) right = Math.max(right, Math.round(vw - (q.left - 8)));
      }
    } catch (_) {}
    card.style.right = right + 'px';
  }
  let themeCardTimer = 0;
  function openThemeCard(){ const c = document.getElementById('theme-card'); if (!c) return; c.hidden = false; placeThemeCard(); clearTimeout(themeCardTimer); themeCardTimer = setTimeout(()=>{ if (!c.contains(document.activeElement)) c.hidden = true; }, 7000); }
  function closeThemeCard(){ const c = document.getElementById('theme-card'); if (c) c.hidden = true; }
  function currentEnv(now = new Date()) {
    const lp = livePhase(now);
    const e = {world: lp.world, label: lp.label, layers: liveLayers(now), preview: false};
    if (wxMan) { e.preview = true; e.layers = layersOfSet(); }
    if (tpv !== 'auto') { e.preview = true; e.world = tpv; e.label = tpv.charAt(0).toUpperCase() + tpv.slice(1); }
    return e;
  }
  let curL = null, curFx = null, envLabel = 'Day';
  function renderWeather(e, now = new Date()) {
    const pill = document.getElementById('weather');
    const ic = document.getElementById('wx-icon'), tp = document.getElementById('wx-temp'), ds = document.getElementById('wx-desc');
    const w = DATA.weather;
    pill.classList.toggle('preview', !!e.preview);
    pill.setAttribute('role', 'img');
    const say = (L) => { const n = layerNames(L); return n.length ? n.join(', ') : 'Clear'; };
    if (e.preview) {
      ic.textContent = layerIcons(e.layers, e.world); ic.classList.toggle('multi', ic.textContent.length > 1);
      tp.textContent = '';
      ds.textContent = 'Preview · ' + (wxMan ? say(e.layers) : e.label);
      pill.title = 'Preview only. Auto resumes on reload.';
      pill.setAttribute('aria-label', 'London weather preview: ' + (wxMan ? say(e.layers) : 'live weather') + ', ' + e.label.toLowerCase());
      return;
    }
    if (!w || w.temp == null) { ic.textContent = '◌'; ic.classList.remove('multi'); tp.textContent = ''; ds.textContent = 'Weather offline'; pill.title = 'London weather unavailable. Day and night follow the clock.'; pill.setAttribute('aria-label', 'London weather unavailable'); return; }
    const L = layersFrom(w);
    ic.textContent = layerIcons(L, e.world); ic.classList.toggle('multi', ic.textContent.length > 1);
    tp.textContent = Math.round(w.temp) + '°C';
    const stale = weatherAgeMs(now) > 3 * 3600e3;
    ds.textContent = stale ? 'Weather as of ' + londonTime(new Date(w.fetchedAt)) : say(L);
    pill.title = 'London' + (w.wind != null ? ' · wind ' + Math.round(w.wind) + ' km/h' : '') + ' · ' + envLabel.toLowerCase();
    pill.setAttribute('aria-label', 'London weather: ' + say(L) + ', ' + Math.round(w.temp) + ' degrees' + (stale ? ', as of ' + londonTime(new Date(w.fetchedAt)) : ''));
  }
  function renderFreshness(now = new Date()) {
    const g = DATA.generatedAt ? new Date(DATA.generatedAt) : null;
    const el = document.getElementById('ready'), tx = document.getElementById('ready-text'), up = document.getElementById('updated-at');
    if (!g || isNaN(g)) { tx.textContent = 'Data time unknown'; el.classList.add('stale'); up.textContent = ''; return; }
    const age = now - g, hm = londonTime(g);
    const stale = age > 75 * 60000;
    el.classList.toggle('stale', stale);
    tx.textContent = stale ? 'Data as of ' + hm : 'Data live';
    up.textContent = 'Updated ' + hm;
  }
  function clockTick() {
    const now = new Date();
    const p = londonParts(now);
    document.getElementById('clock-date').textContent = p.weekday.slice(0,3) + ' ' + p.day + ' ' + p.month.slice(0,3);
    document.getElementById('clock-time').textContent = p.hour + ':' + p.minute;
    document.getElementById('locale-time').textContent = p.hour + ':' + p.minute;
  }


  /* ---------- world illustration (Canvas 2D, cached at 2x) ---------- */
  const PAL = {
    day: { phase:'day', groundTop:'#ECF3EE', groundMid:'#E9E1D0', groundBot:'#DCCFB9', roadEdge:'#CFC4B0', road:'#DCD2BF', roadLine:'rgba(255,255,255,.68)', park:'#A9CB96', parkDark:'#8DB57E', parkLight:'#BFDBA9', water:'#68AFC8', waterLight:'#A5D6E3', bank:'#E8DBC3', embankment:'#D1C1A4', far:'#CBDCDF', far2:'#BED2D6', landmark:'#9EB7BB', landmarkDark:'#78959D', shadow:'rgba(64,55,40,.16)', window:'#98C0D2', windowGlow:'#FFD98A', treeDark:'#5C8858', tree:'#7CA96E', treeLight:'#A0C78A', trunk:'#8A6A4A', haze:'rgba(231,241,241,.75)' },
    dusk: { phase:'dusk', groundTop:'#CFCDD3', groundMid:'#D1C5B9', groundBot:'#C0B0A0', roadEdge:'#B6A496', road:'#C9B7A6', roadLine:'rgba(255,244,225,.50)', park:'#8BA681', parkDark:'#718D70', parkLight:'#A2BC94', water:'#718FA9', waterLight:'#B7C6D4', bank:'#D4BFA8', embankment:'#B8A188', far:'#A9A8B6', far2:'#9798AA', landmark:'#8C8D9C', landmarkDark:'#6D7385', shadow:'rgba(60,34,58,.34)', window:'#8FA7BE', windowGlow:'#FFCB76', treeDark:'#4E744F', tree:'#6B8D62', treeLight:'#89AA78', trunk:'#765A44', haze:'rgba(190,176,176,.24)' },
    night: { phase:'night', groundTop:'#5B687D', groundMid:'#555A68', groundBot:'#454650', roadEdge:'#3F3E49', road:'#4F4D56', roadLine:'rgba(230,220,190,.30)', park:'#3A5246', parkDark:'#2F4439', parkLight:'#48614F', water:'#2B4A66', waterLight:'#4A6883', bank:'#58555B', embankment:'#444550', far:'#3A485F', far2:'#33415A', landmark:'#46546A', landmarkDark:'#364258', shadow:'rgba(2,4,14,.45)', window:'#5A6E88', windowGlow:'#FFD27A', treeDark:'#243A30', tree:'#314A3D', treeLight:'#3F5C4C', trunk:'#3A302D', haze:'rgba(20,32,60,.20)' }
  };
  function shade(hex, amt) {
    const s = hex.replace('#','');
    const n = parseInt(s.length === 3 ? s.split('').map(x=>x+x).join('') : s, 16);
    let r=(n>>16)&255, g=(n>>8)&255, b=n&255;
    r=Math.max(0,Math.min(255,Math.round(r+amt))); g=Math.max(0,Math.min(255,Math.round(g+amt))); b=Math.max(0,Math.min(255,Math.round(b+amt)));
    return 'rgb('+r+','+g+','+b+')';
  }
  function rgba(hex, a) {
    const s = hex.replace('#',''); const n = parseInt(s.length===3?s.split('').map(x=>x+x).join(''):s,16);
    return 'rgba('+((n>>16)&255)+','+((n>>8)&255)+','+(n&255)+','+a+')';
  }
  function ell(c,x,y,rx,ry,fill){ c.beginPath(); c.ellipse(x,y,rx,ry,0,0,Math.PI*2); c.fillStyle=fill; c.fill(); }
  function poly(c,pts,fill,stroke,lw){ c.beginPath(); c.moveTo(pts[0][0],pts[0][1]); for(let i=1;i<pts.length;i++) c.lineTo(pts[i][0],pts[i][1]); c.closePath(); if(fill){c.fillStyle=fill;c.fill();} if(stroke){c.strokeStyle=stroke;c.lineWidth=lw||1;c.stroke();} }
  function rounded(c,x,y,w,h,r){ c.beginPath(); c.moveTo(x+r,y); c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r); c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath(); }


  /* ---------- lit 2.5D: one sun, soft shadows, procedural materials (all drawn in code, no assets) ---------- */
  const SUN = {
    day:   { sx: .70,  sy: .22, shade: 'rgba(52,60,84,.38)',  top: 'rgba(255,247,222,.30)', rim: 'rgba(255,252,238,.70)', ao: .26 },
    dusk:  { sx: 1.15, sy: .18, shade: 'rgba(66,40,76,.48)',  top: 'rgba(255,190,130,.30)', rim: 'rgba(255,208,152,.72)', ao: .32 },
    night: { sx: -.55, sy: .20, shade: 'rgba(2,5,16,.50)',    top: 'rgba(170,198,255,.16)', rim: 'rgba(176,204,255,.55)', ao: .40 }
  };
  function rgbOf(col){
    let m = /^#([0-9a-f]{3,6})$/i.exec(col);
    if (m) { let h = m[1]; if (h.length === 3) h = h.split('').map(x=>x+x).join(''); const n = parseInt(h, 16); return [(n>>16)&255, (n>>8)&255, n&255]; }
    m = /rgba?\(([^)]+)\)/.exec(col);
    if (m) { const a = m[1].split(',').map(Number); return [a[0], a[1], a[2]]; }
    return [128, 128, 128];
  }
  function tintC(col, amt){ return 'rgb(' + rgbOf(col).map(v => Math.max(0, Math.min(255, Math.round(v + amt)))).join(',') + ')'; }
  const PAT = {};
  function pat(name){
    if (PAT[name]) return PAT[name];
    const n = 48, cv = document.createElement('canvas'); cv.width = cv.height = n;
    const q = cv.getContext('2d'), R = mulberry(name.length * 977 + 13);
    if (name === 'brick') {
      for (let r = 0; r < 8; r++) for (let k = -1; k < 5; k++) { q.fillStyle = 'rgba(40,16,8,' + (.05 + R() * .13).toFixed(3) + ')'; q.fillRect(k * 12 + (r % 2 ? 6 : 0), r * 6, 11, 5); }
      q.fillStyle = 'rgba(255,240,226,.16)'; for (let r = 0; r < 8; r++) q.fillRect(0, r * 6 + 5, n, 1);
    } else {
      for (let i = 0; i < 300; i++) { q.fillStyle = R() < .5 ? 'rgba(0,0,0,.10)' : 'rgba(255,255,255,.13)'; q.fillRect((R() * n) | 0, (R() * n) | 0, 1 + ((R() * 2) | 0), 1); }
    }
    return PAT[name] = q.createPattern(cv, 'repeat');
  }
  function hull(p){
    p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0]-o[0]) * (b[1]-o[1]) - (a[1]-o[1]) * (b[0]-o[0]), lo = [], up = [];
    for (const q of p) { while (lo.length > 1 && cr(lo[lo.length-2], lo[lo.length-1], q) <= 0) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length > 1 && cr(up[up.length-2], up[up.length-1], q) <= 0) up.pop(); up.push(q); }
    lo.pop(); up.pop(); return lo.concat(up);
  }
  function ellipsePts(cx, cy, rx, ry){ const o = []; for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; o.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return o; }
  /* Soft-edged shadow: the shape is drawn far off-canvas and only its blurred shadow lands in place. */
  function softPoly(c, pts, P, blur, col){
    c.save();
    c.shadowColor = col || (SUN[P.phase] || SUN.day).shade; c.shadowBlur = blur * WS; c.shadowOffsetX = 4000 * WS; c.shadowOffsetY = 0;
    c.translate(-4000, 0); c.fillStyle = '#000'; c.beginPath();
    pts.forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])); c.closePath(); c.fill(); c.restore();
  }
  function softEll(c, x, y, rx, ry, P){ const S = SUN[P.phase] || SUN.day; softPoly(c, ellipsePts(x + rx * S.sx * .10, y + ry * S.sy * .4, rx, ry), P, 6); }
  /* Shadow of a tall landmark: footprint swept along the one sun direction. */
  function castTall(c, x, y, w, h, P, k){
    const S = SUN[P.phase] || SUN.day, f = (k == null ? .55 : k), sx = h * S.sx * f, sy = h * S.sy * f;
    const fp = [[x - w/2, y], [x + w/2, y], [x + w/2 + 6, y - 4], [x - w/2 + 6, y - 4]];
    softPoly(c, hull(fp.concat(fp.map(p => [p[0] + sx, p[1] + sy]))), P, 5 + h * .05);
    softPoly(c, ellipsePts(x + 2, y, w * .62, Math.max(5, w * .17)), P, 3, 'rgba(0,0,0,' + S.ao + ')');
  }
  function ellFill(c, x, y, rx, ry, fill){ c.fillStyle = fill; c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); c.fill(); }

  function tree(c,x,y,r,P){
    const S = SUN[P.phase] || SUN.day, R = mulberry((Math.round(x) * 73856093) ^ (Math.round(y) * 19349663)), L = S.sx > 0 ? -1 : 1;
    softPoly(c, ellipsePts(x + r * S.sx * .95, y + r * .66 + r * S.sy * .3, r * 1.25, r * .46), P, 4);
    c.strokeStyle = P.trunk; c.lineWidth = Math.max(1.5, r * .22); c.beginPath(); c.moveTo(x, y + r * .5); c.lineTo(x, y + 2); c.stroke();
    const cl = [[-.42,-.02,.60],[.40,.0,.56],[0,-.30,.70],[-.12,-.62,.50],[.30,-.50,.42]];
    for (const q of cl) { c.fillStyle = tintC(P.treeDark, -10); c.beginPath(); c.arc(x + q[0] * r, y + (q[1] + .10) * r, q[2] * r, 0, Math.PI * 2); c.fill(); }
    for (const q of cl) { c.fillStyle = P.tree; c.beginPath(); c.arc(x + (q[0] - L * .06) * r, y + (q[1] - .02) * r, q[2] * r * .86, 0, Math.PI * 2); c.fill(); }
    for (const q of cl) { c.fillStyle = P.treeLight; c.beginPath(); c.arc(x + (q[0] - L * .20) * r, y + (q[1] - .16) * r, q[2] * r * .46, 0, Math.PI * 2); c.fill(); }
    if (r > 9) for (let i = 0; i < 9; i++) {
      const a = R() * Math.PI * 2, d = R() * r * .8;
      c.fillStyle = R() < .5 ? 'rgba(255,255,230,.20)' : 'rgba(10,30,18,.18)';
      c.fillRect(x + Math.cos(a) * d - 1, y - r * .3 + Math.sin(a) * d * .8, 2, 1.6);
    }
  }
  function windows(c, x, y, w, h, cols, rows, P, fill, q){
    if (cols < 1 || rows < 1 || w < cols*3 || h < rows*3) return;
    q = q == null ? 1 : q;
    const gx = w / cols, gy = h / rows, ww = Math.max(2, gx * 0.46), wh = Math.max(2.5, gy * 0.52), day = P.phase === 'day';
    for (let r=0; r<rows; r++) for (let k=0; k<cols; k++) {
      const wx = x + gx*(k+0.27), wy = y + gy*(r+0.24);
      c.fillStyle = fill || P.window;
      c.fillRect(wx, wy, ww, wh);
      c.fillStyle = day ? 'rgba(255,255,255,' + (.26 * q + .06).toFixed(2) + ')' : 'rgba(150,180,230,.10)';
      c.fillRect(wx, wy, ww, wh * .46);
      c.fillStyle = 'rgba(20,36,52,' + (.16 * q).toFixed(2) + ')'; c.fillRect(wx, wy + wh - 1, ww, 1);
      if (day && q > .5) { c.fillStyle = 'rgba(255,255,255,.40)'; c.fillRect(wx - .4, wy + wh, ww + .8, .9); }
      if (P.phase !== 'day') {
        const hash = (r*17 + k*31 + Math.round(x) + Math.round(y)) % 100;
        if (hash < (P.phase === 'night' ? 64 : 36)) LIT.push({x:wx, y:wy, w:ww, h:wh, a:P.phase==='night'?0.95:0.8});
      }
    }
  }
  /* Lit oblique block: sun-lit top, mid front, shaded right side, soft cast shadow, baked contact shadow, edge light. */
  function block(c, x, y, w, h, d, body, side, roof, P, opts={}) {
    const S = SUN[P.phase] || SUN.day, dx = d * 0.55, dy = -d * 0.34;
    const x1 = x - w/2, x2 = x + w/2, yt = y - h;
    const rr = rgbOf(roof || body), q = opts.q != null ? opts.q : (opts.roofDetail ? .62 : 1);
    const brick = opts.brick != null ? opts.brick : (rr[0] - rr[2] > 40);
    const fp = [[x1,y],[x2,y],[x2+dx,y+dy],[x1+dx,y+dy]], sx = h * S.sx * .55, sy = h * S.sy * .55;
    softPoly(c, hull(fp.concat(fp.map(p => [p[0] + sx, p[1] + sy]))), P, 4 + h * .06);
    softPoly(c, fp.map(p => [p[0] + (p[0] < x ? -2 : 2), p[1] + (p[1] > y - 1 ? 2.5 : 0)]), P, 3, 'rgba(0,0,0,' + (S.ao * q + .06).toFixed(2) + ')');
    // right side: shaded, darker toward the ground
    const sc = side || shade(body, -34), rg = c.createLinearGradient(0, yt, 0, y);
    rg.addColorStop(0, tintC(sc, 8)); rg.addColorStop(1, tintC(sc, -16));
    poly(c, [[x2,yt],[x2+dx,yt+dy],[x2+dx,y+dy],[x2,y]], rg, rgba('#000000',.08), 0.7);
    // front: sky light at the top, warm ground bounce at the foot
    const fg = c.createLinearGradient(0, yt, 0, y);
    fg.addColorStop(0, tintC(body, 10)); fg.addColorStop(.7, body); fg.addColorStop(1, tintC(body, -12));
    c.fillStyle = fg; c.fillRect(x1, yt, w, h);
    if (opts.mat !== 'none' && w > 20) {
      c.save(); c.beginPath(); c.rect(x1, yt, w, h); c.clip();
      c.globalAlpha = (brick ? .85 : .5) * q; c.fillStyle = pat(brick ? 'brick' : 'grain'); c.fillRect(x1, yt, w, h); c.restore();
    }
    c.strokeStyle = rgba('#000000',.07); c.lineWidth = 0.8; c.strokeRect(x1, yt, w, h);
    // top: sun-lit
    const tp = [[x1,yt],[x2,yt],[x2+dx,yt+dy],[x1+dx,yt+dy]], tg = c.createLinearGradient(x1, yt, x2 + dx, yt + dy);
    tg.addColorStop(0, tintC(roof || body, 18)); tg.addColorStop(1, tintC(roof || body, -4));
    poly(c, tp, tg, rgba('#000000',.06), 0.7);
    poly(c, tp, S.top, null);
    // edge light on the sun side and a bright parapet line
    c.globalAlpha = Math.min(1, .55 * q + .2); c.fillStyle = S.rim;
    c.fillRect(S.sx > 0 ? x1 : x2 - 1.2, yt, 1.2, h); c.fillRect(x1, yt, w, 1); c.globalAlpha = 1;
    // baked ambient occlusion where the wall meets the ground
    const ag = c.createLinearGradient(0, y - 9, 0, y); ag.addColorStop(0, 'rgba(0,0,0,0)'); ag.addColorStop(1, 'rgba(0,0,0,' + (S.ao * .6).toFixed(2) + ')');
    c.fillStyle = ag; c.fillRect(x1, y - 9, w, 9);
    if (opts.windows !== false) {
      const rows = Math.max(1, Math.round(h / (opts.row || 18)));
      const cols = Math.max(1, Math.round(w / (opts.col || 15)));
      windows(c, x1 + w*0.10, yt + h*0.13, w*0.80, h*0.74, cols, rows, P, opts.windowFill, q);
    }
    if (opts.roofDetail) {
      c.fillStyle = shade(roof || body, -16);
      c.fillRect(x + w*0.22, yt + dy*0.45 - 7, w*0.12, 10);
      c.fillRect(x - w*0.28, yt + dy*0.40 - 5, w*0.10, 9);
      c.fillStyle = S.rim; c.globalAlpha = .35; c.fillRect(x + w*0.22, yt + dy*0.45 - 7, w*0.12, 1); c.fillRect(x - w*0.28, yt + dy*0.40 - 5, w*0.10, 1); c.globalAlpha = 1;
    }
    return {x1,x2,yt,y};
  }
  function parkDapple(c, cx, cy, rx, ry, P){
    const R = mulberry(Math.round(cx * 31 + cy * 17)), night = P.phase === 'night';
    c.save(); c.beginPath(); c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); c.clip();
    const n = Math.round(rx * ry / 140);
    for (let i = 0; i < n; i++) {
      const a = R() * Math.PI * 2, d = Math.sqrt(R()), px = cx + Math.cos(a) * d * rx, py = cy + Math.sin(a) * d * ry, r = 2 + R() * 5;
      c.fillStyle = R() < .5 ? rgba('#000000', night ? .10 : .06) : rgba('#FFFFFF', night ? .04 : .11);
      c.beginPath(); c.ellipse(px, py, r * 1.4, r * .8, 0, 0, Math.PI * 2); c.fill();
    }
    c.strokeStyle = rgba(P.parkDark, .55); c.lineWidth = 6; c.beginPath(); c.ellipse(cx, cy, rx - 3, ry - 3, 0, 0, Math.PI * 2); c.stroke();
    c.restore();
  }
  function roadStroke(c, path, w, P){
    const S = SUN[P.phase] || SUN.day, night = P.phase === 'night';
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.save(); c.translate(S.sx > 0 ? -.8 : .8, -1.3); c.strokeStyle = night ? 'rgba(190,210,255,.20)' : 'rgba(255,255,255,.55)'; c.lineWidth = w + 9; c.stroke(path); c.restore();
    c.strokeStyle = P.roadEdge; c.lineWidth = w + 8; c.stroke(path);
    c.strokeStyle = P.road; c.lineWidth = w; c.stroke(path);
    c.save(); c.globalAlpha = .9; c.strokeStyle = pat('grain'); c.lineWidth = w; c.stroke(path); c.restore();
    c.strokeStyle = 'rgba(40,36,30,.07)'; c.lineWidth = w * .42; c.stroke(path);
    c.strokeStyle = P.roadLine; c.lineWidth = 2; c.setLineDash([10,13]); c.stroke(path); c.setLineDash([]);
  }
  /* Tilt-shift: the far top and the near bottom edge are softened by a cheap down/up-scale blur, faded in through a mask. */
  function tiltShift(cv){
    const w = cv.width, h = cv.height, c = cv.getContext('2d');
    function band(y0, y1, aTop, aBot){
      const bh = y1 - y0, k = 3, sm = document.createElement('canvas'); sm.width = Math.ceil(w / k); sm.height = Math.ceil(bh / k);
      const sc = sm.getContext('2d'); sc.imageSmoothingQuality = 'high'; sc.drawImage(cv, 0, y0, w, bh, 0, 0, sm.width, sm.height);
      const t = document.createElement('canvas'); t.width = w; t.height = bh; const tc = t.getContext('2d');
      tc.imageSmoothingEnabled = true; tc.imageSmoothingQuality = 'high'; tc.drawImage(sm, 0, 0, sm.width, sm.height, 0, 0, w, bh);
      tc.globalCompositeOperation = 'destination-in';
      const g = tc.createLinearGradient(0, 0, 0, bh); g.addColorStop(0, 'rgba(0,0,0,' + aTop + ')'); g.addColorStop(1, 'rgba(0,0,0,' + aBot + ')');
      tc.fillStyle = g; tc.fillRect(0, 0, w, bh);
      c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(t, 0, y0); c.restore();
    }
    band(0, Math.round(h * .17), .9, 0);
    band(Math.round(h * .88), h, 0, .8);
  }

  function pitchedRoof(c,x,y,w,h,roof,side,P){
    const dx=16, dy=-10;
    poly(c, [[x-w/2,y-h],[x+w/2,y-h],[x+w/2+dx,y-h+dy],[x-w/2+dx,y-h+dy]], roof, rgba('#000000',.08), .8);
    poly(c, [[x+w/2,y-h],[x+w/2+dx,y-h+dy],[x+w/2+dx,y+dy],[x+w/2,y]], side, rgba('#000000',.06), .7);
    poly(c, [[x-w/2,y-h],[x-w/2+dx,y-h+dy],[x-w/2+dx,y+dy],[x-w/2,y]], shade(roof,-12), rgba('#000000',.06), .7);
  }
  function drawTreeLine(c, pts, P){
    for (const [x,y,r] of pts) tree(c,x,y,r,P);
  }
  function drawGround(c, P){
    const g = c.createLinearGradient(0,0,0,1000);
    g.addColorStop(0,P.groundTop); g.addColorStop(.42,P.groundMid); g.addColorStop(1,P.groundBot);
    c.fillStyle=g; c.fillRect(-WOFF,0,WW,1000);
    // warm light wash from the top right
    let sun = c.createRadialGradient(300,90,10,300,90,760);
    sun.addColorStop(0, P.phase==='night' ? 'rgba(120,150,200,.12)' : 'rgba(255,244,206,.42)');
    sun.addColorStop(1,'rgba(255,244,206,0)');
    c.fillStyle=sun; c.fillRect(-WOFF,0,WW,1000);
    c.save(); c.globalAlpha=P.phase==='night'?.55:.8; c.fillStyle=pat('grain'); c.fillRect(-WOFF,0,WW,1000); c.restore();

    // parks
    ell(c, 748, 292, 194, 132, P.park); parkDapple(c, 748, 292, 194, 132, P);
    ell(c, 704, 262, 116, 72, P.parkLight);
    ell(c, 305, 788, 270, 158, P.park); parkDapple(c, 305, 788, 270, 158, P);
    ell(c, 365, 765, 155, 80, P.parkLight);
    ell(c, 1460, 402, 112, 170, P.park); parkDapple(c, 1460, 402, 112, 170, P);
    ell(c, 1488, 374, 62, 88, P.parkLight);

    // park paths
    c.strokeStyle='rgba(248,239,220,.72)'; c.lineWidth=12; c.lineCap='round';
    c.beginPath(); c.moveTo(642,352); c.bezierCurveTo(700,294,790,292,852,326); c.stroke();
    c.beginPath(); c.moveTo(540,840); c.bezierCurveTo(620,760,735,798,806,886); c.stroke();
    c.lineWidth=7; c.beginPath(); c.moveTo(1392,288); c.bezierCurveTo(1452,372,1468,470,1438,560); c.stroke();

    // roads
    function road(path, width){ roadStroke(c, path, width, P); }
    let p1 = new Path2D('M 370 756 C 610 706 880 738 1180 674 S 1510 640 1650 622');
    road(p1, 44);
    let p2 = new Path2D('M 1508 -30 C 1442 170 1445 340 1476 520 C 1512 716 1406 886 1328 1030');
    road(p2, 38);
    let p3 = new Path2D('M -40 560 C 210 566 388 584 558 626 C 692 658 806 660 902 666');
    road(p3, 32);

    // little road markings and crossings
    c.strokeStyle='rgba(255,255,255,.62)'; c.lineWidth=4; c.lineCap='butt';
    for (const x of [478,498,518,538,558,578]) { c.beginPath(); c.moveTo(x, 668); c.lineTo(x-3, 694); c.stroke(); }
    for (const x of [1060,1080,1100,1120]) { c.beginPath(); c.moveTo(x, 716); c.lineTo(x+2, 742); c.stroke(); }
  }

  function drawRiver(c, P){
    function riverPath(){ return riverPath2D(); }
    const p = riverPath();
    c.lineCap='round'; c.lineJoin='round';
    c.strokeStyle=P.bank; c.lineWidth=194; c.stroke(p);
    c.strokeStyle=P.embankment; c.lineWidth=166; c.stroke(p);
    const wg = c.createLinearGradient(300,720,1400,960);
    wg.addColorStop(0,P.waterLight); wg.addColorStop(.45,P.water); wg.addColorStop(1,P.waterLight);
    c.strokeStyle='rgba(255,255,255,.55)'; c.lineWidth=151; c.stroke(p);
    c.strokeStyle=wg; c.lineWidth=146; c.stroke(p);
    const night = P.phase==='night';
    c.strokeStyle = night ? 'rgba(6,20,44,.22)' : 'rgba(18,64,102,.14)'; c.lineWidth=104; c.stroke(p);
    c.strokeStyle = night ? 'rgba(6,20,44,.22)' : 'rgba(18,64,102,.12)'; c.lineWidth=58; c.stroke(p);
    c.strokeStyle = night ? 'rgba(160,190,235,.10)' : 'rgba(255,255,255,.20)'; c.lineWidth=118; c.setLineDash([2,26]); c.stroke(p); c.setLineDash([]);
    c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth=2; c.setLineDash([14,9,3,12]); c.stroke(p); c.setLineDash([]);
    // ripples
    c.lineCap='round';
    const ripples = [[430,845,44],[560,874,55],[690,889,36],[820,895,60],[945,882,42],[1078,845,55],[1192,816,42],[1326,792,62],[1456,790,45],[1538,798,32]];
    for (let i=0;i<ripples.length;i++) {
      const [x,y,w] = ripples[i];
      c.strokeStyle = P.phase==='night' ? 'rgba(176,206,230,.22)' : 'rgba(255,255,255,.42)';
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(x-w/2,y); c.bezierCurveTo(x-w/5,y-3,x+w/5,y+3,x+w/2,y); c.stroke();
    }
  }
  function drawBoat(c,x,y,s,P){
    c.save(); c.translate(x,y); c.scale(s,s);
    c.fillStyle=P.shadow; c.beginPath(); c.ellipse(0,4,28,7,0,0,Math.PI*2); c.fill();
    c.fillStyle='#F5F1E8'; c.beginPath(); c.moveTo(-26,0); c.quadraticCurveTo(-18,10,18,8); c.quadraticCurveTo(28,2,30,-3); c.lineTo(-24,-3); c.closePath(); c.fill();
    c.fillStyle='#1F4463'; c.fillRect(-20,-3,36,3);
    c.fillStyle='rgba(255,255,255,.55)'; c.fillRect(-24,-3.4,52,1); c.fillStyle='rgba(20,30,50,.18)'; c.fillRect(-24,4,44,3);
    c.fillStyle='rgba(255,255,255,.7)'; c.beginPath(); c.ellipse(29,5,5,1.8,0,0,Math.PI*2); c.fill();
    c.fillStyle='#E0A23E'; c.fillRect(-4,-12,16,9);
    c.fillStyle='#FBF5E8'; c.fillRect(0,-10,7,5);
    c.fillStyle='rgba(255,255,255,.65)'; c.beginPath(); c.moveTo(-34,5); c.lineTo(-48,7); c.strokeStyle='rgba(255,255,255,.55)'; c.lineWidth=1.5; c.stroke();
    c.restore();
  }
  function drawTowerBridge(c, x, y, P){
    // a compact stylised two-tower bridge across the Thames
    c.save(); c.translate(x,y);
    // deck
    c.strokeStyle='#C8BAA0'; c.lineWidth=12; c.lineCap='round'; c.beginPath(); c.moveTo(2,-94); c.lineTo(10,94); c.stroke();
    c.strokeStyle='#EADFC8'; c.lineWidth=7; c.beginPath(); c.moveTo(2,-94); c.lineTo(10,94); c.stroke();
    c.strokeStyle='rgba(31,68,99,.55)'; c.lineWidth=2; c.beginPath(); c.moveTo(2,-94); c.lineTo(10,94); c.stroke();
    // suspension cables
    for (const [tx,ty] of [[-5,-36],[1,35]]) {
      c.strokeStyle='rgba(31,68,99,.7)'; c.lineWidth=1.6;
      c.beginPath(); c.moveTo(tx,ty-34); c.lineTo(tx-2, ty-66); c.stroke();
      c.beginPath(); c.moveTo(tx+4,ty-34); c.lineTo(tx+2, ty+62); c.stroke();
    }
    // towers
    for (const [tx,ty] of [[-8,-52],[0,48]]) {
      c.fillStyle=P.shadow; c.beginPath(); c.ellipse(tx,ty+5,17,7,0,0,Math.PI*2); c.fill();
      c.fillStyle='#D8C9AE'; c.fillRect(tx-10,ty-34,20,55);
      c.fillStyle='#C2B195'; c.fillRect(tx+5,ty-34,5,55);
      c.fillStyle='#8A5A12'; c.beginPath(); c.moveTo(tx-12,ty-34); c.lineTo(tx,ty-53); c.lineTo(tx+12,ty-34); c.closePath(); c.fill();
      c.fillStyle='#F0E3CB'; c.fillRect(tx-6,ty-25,4,9); c.fillRect(tx+2,ty-25,4,9);
      c.fillStyle='rgba(31,68,99,.65)'; c.fillRect(tx-2,ty+3,4,13);
    }
    // high walkway
    c.strokeStyle='#8A5A12'; c.lineWidth=2; c.beginPath(); c.moveTo(-8,-66); c.lineTo(0,15); c.stroke();
    c.restore();
  }
  function drawBackLandmarks(c, P){
    // distant buildings along the upper edge, faded into haze
    c.globalAlpha = P.phase==='night' ? 0.55 : 0.78;
    for (const [x,y,w,h,d,col] of [[120,150,72,38,18,'#C6D8DC'],[238,118,56,30,14,'#D0DEE0'],[310,176,88,46,20,'#C7D9DC'],[402,108,52,34,14,'#D8E3E3'],[700,122,76,42,18,'#C9DADD'],[790,94,46,34,12,'#D8E3E2'],[1080,132,68,40,16,'#C7D9DC'],[1238,108,58,32,14,'#D6E1E2'],[1410,140,82,46,20,'#C8DADD'],[1502,102,48,28,12,'#D6E2E3']]) {
      block(c,x,y,w,h,d,col,shade(col,-18),shade(col,22),P,{windows:false});
    }
    c.globalAlpha = 1;

    // Big Ben / Elizabeth Tower
    c.save(); c.translate(620, 354);
    castTall(c,0,4,40,200,P);
    const bbg=c.createLinearGradient(-18,0,18,0); bbg.addColorStop(0,tintC(P.landmark,28)); bbg.addColorStop(.6,P.landmark); bbg.addColorStop(1,tintC(P.landmark,-36));
    c.fillStyle=bbg; c.fillRect(-18,-160,36,160);
    c.fillStyle='rgba(0,0,0,.05)'; for (let k=1;k<12;k++) c.fillRect(-18,-160+k*13,36,1);
    c.fillStyle=SUN[P.phase].rim; c.globalAlpha=.7; c.fillRect(SUN[P.phase].sx>0?-18:17,-160,1.3,160); c.globalAlpha=1;
    const bag=c.createLinearGradient(0,-12,0,0); bag.addColorStop(0,'rgba(0,0,0,0)'); bag.addColorStop(1,'rgba(0,0,0,.28)'); c.fillStyle=bag; c.fillRect(-18,-12,36,12);
    c.fillStyle=P.landmarkDark; c.fillRect(-22,-165,44,10); c.fillRect(-20,-115,40,6);
    c.fillStyle='#F4E9CA'; c.beginPath(); c.arc(0,-144,15,0,Math.PI*2); c.fill();
    c.strokeStyle=P.landmarkDark; c.lineWidth=2; c.stroke();
    c.strokeStyle=P.landmarkDark; c.lineWidth=2; c.beginPath(); c.moveTo(0,-144); c.lineTo(0,-154); c.moveTo(0,-144); c.lineTo(7,-141); c.stroke();
    c.fillStyle=P.landmarkDark; c.beginPath(); c.moveTo(-20,-165); c.lineTo(0,-207); c.lineTo(20,-165); c.closePath(); c.fill();
    c.fillStyle='rgba(255,255,255,.16)'; c.beginPath(); c.moveTo(-20,-165); c.lineTo(0,-207); c.lineTo(0,-165); c.closePath(); c.fill();
    c.fillStyle='rgba(0,0,0,.20)'; c.beginPath(); c.moveTo(20,-165); c.lineTo(0,-207); c.lineTo(0,-165); c.closePath(); c.fill();
    c.fillStyle=P.landmark; c.beginPath(); c.moveTo(-12,-190); c.lineTo(0,-218); c.lineTo(12,-190); c.closePath(); c.fill();
    for (let i=0;i<4;i++) { c.fillStyle='rgba(255,248,231,.48)'; c.fillRect(-11+i*7,-94,4,20); }
    c.restore();

    // The Shard
    c.save(); c.translate(978, 254);
    castTall(c,0,3,76,240,P,.5);
    const sg = c.createLinearGradient(-36,-210,36,0); sg.addColorStop(0,'#CEE4EA'); sg.addColorStop(.45,'#9FC4D2'); sg.addColorStop(1,'#779DAF');
    poly(c, [[-38,0],[-15,-218],[15,-218],[38,0]], sg, rgba('#FFFFFF',.45), 1);
    poly(c, [[0,0],[-4,-218],[15,-218],[38,0]], 'rgba(16,48,84,.26)', null);
    poly(c, [[-38,0],[-15,-218],[-4,-218],[0,0]], 'rgba(255,255,255,.16)', null);
    c.strokeStyle=SUN[P.phase].rim; c.lineWidth=1.4; c.beginPath(); c.moveTo(SUN[P.phase].sx>0?-38:38,0); c.lineTo(SUN[P.phase].sx>0?-15:15,-218); c.stroke();
    for (const x of [-23,-8,10,24]) { c.strokeStyle='rgba(255,255,255,.26)'; c.lineWidth=1; c.beginPath(); c.moveTo(x,0); c.lineTo(x*0.42,-210); c.stroke(); }
    c.strokeStyle='rgba(255,255,255,.55)'; c.lineWidth=1.6; c.beginPath(); c.moveTo(0,-218); c.lineTo(0,-244); c.stroke();
    c.restore();

    // St Paul's-inspired dome
    c.save(); c.translate(1246, 318);
    castTall(c,0,5,100,120,P,.5);
    c.fillStyle=P.landmark; c.fillRect(-42,-20,84,26);
    const dsg=c.createLinearGradient(-42,0,42,0); dsg.addColorStop(0,'rgba(255,255,255,.18)'); dsg.addColorStop(1,'rgba(0,0,0,.18)'); c.fillStyle=dsg; c.fillRect(-42,-20,84,26);
    c.fillStyle=shade(P.landmark,-12); c.fillRect(20,-20,22,26);
    const dtg=c.createLinearGradient(-34,0,34,0); dtg.addColorStop(0,tintC(P.landmarkDark,18)); dtg.addColorStop(1,tintC(P.landmarkDark,-30)); c.fillStyle=dtg; c.fillRect(-34,-58,68,38);
    const dmg=c.createRadialGradient(-12,-78,3,0,-58,36); dmg.addColorStop(0,tintC(P.landmark,34)); dmg.addColorStop(.55,P.landmark); dmg.addColorStop(1,tintC(P.landmark,-42)); c.fillStyle=dmg; c.beginPath(); c.arc(0,-58,32,Math.PI,0); c.closePath(); c.fill();
    c.strokeStyle=rgba('#FFFFFF',.35); c.lineWidth=1.4; c.beginPath(); c.arc(0,-58,32,Math.PI*1.1,Math.PI*1.9); c.stroke();
    c.fillStyle=P.landmarkDark; c.fillRect(-3,-108,6,24); c.beginPath(); c.arc(0,-112,5,0,Math.PI*2); c.fill();
    for (let i=0;i<5;i++) { c.fillStyle=rgba('#FFFFFF',.32); c.fillRect(-29+i*13,-52,5,28); }
    c.restore();
  }

  function drawFillers(c, P){
    const blocks = [
      // west side
      [95,236,76,46,22,'#DCCDB7','#B9735B'],[188,286,58,34,18,'#E6D6BC','#7E8C94'],[106,342,86,52,24,'#D9C5AD','#A5674F'],
      [234,388,68,38,20,'#E5D8C4','#8B959B'],[92,486,90,55,24,'#DDCEB9','#B66F55'],[214,538,74,48,20,'#E7DAC4','#7B8C94'],
      [312,456,54,30,16,'#D6C6B0','#9A634E'],[140,660,110,58,26,'#E2D2BB','#B06B50'],[306,690,76,42,20,'#E9DCC7','#7E8D91'],
      [420,690,62,34,16,'#D8C8B2','#8D5D4B'],[248,238,58,40,16,'#E0D2BD','#8F999D'],[364,146,66,28,16,'#D8E3E1','#A9B8BA'],
      [458,186,86,40,18,'#D6E1DE','#9BB0B4'],[540,128,58,28,14,'#DCE5E1','#A3B3B4'],[650,216,74,32,16,'#D8E2DF','#99AEB1'],
      // centre-top and right-top
      [812,172,80,36,18,'#D8E3DF','#9DB0B3'],[1032,174,72,36,16,'#DAE4E0','#9AAEB1'],[1146,204,60,38,16,'#E0D7C6','#8D9A9E'],
      [1298,188,88,44,20,'#D9E3DF','#9BAEB0'],[1434,258,72,42,20,'#E2D7C0','#AD6752'],[1532,322,62,34,16,'#D8CBB8','#89979C'],
      [1364,682,78,38,18,'#E3D3B9','#A96650'],[1510,632,64,34,16,'#DFCFB9','#8C989A'],
      // around centre
      [466,418,66,36,18,'#E6D6BC','#9C6B56'],[932,514,60,32,16,'#E7D9C3','#879297'],[1190,590,76,38,18,'#E5D2B9','#A96752'],
      [1286,660,62,34,16,'#DCCCB8','#8E989B'],[900,724,68,34,16,'#E6D7C0','#9A6B58'],[1428,758,68,30,16,'#DACBB7','#8E989B'],
      // south bank low buildings
      [470,846,88,32,16,'#E4D3B9','#9D6753'],[670,816,58,25,14,'#E8DCC8','#879297'],[1430,910,90,30,16,'#DACBB6','#938E91'],
      [1544,842,68,28,14,'#E0D0BA','#8C8F92'],[302,930,74,26,14,'#E7D8C1','#8A9296']
    ];
    for (const [x,y,w,h,d,body,roof] of blocks) {
      block(c,x,y,w,h,d,body,shade(body,-24),roof,P,{row:17,col:15,roofDetail:true});
    }
    // scattered trees
    const trees = [[430,310,18],[468,284,13],[860,292,15],[902,264,12],[1272,352,14],[1318,336,12],[1398,300,16],[1422,322,11],[690,418,12],[842,482,13],[1156,446,13],[1200,462,11],[926,650,15],[1094,652,13],[436,772,20],[500,812,16],[250,734,16],[1446,446,15],[1482,466,12],[1532,486,13],[706,744,12],[956,806,11],[1326,690,12]];
    for (const [x,y,r] of trees) tree(c,x,y,r,P);
  }

  function drawBank(c, P){
    const x=585,y=520;
    softEll(c,x+18,y+8,108,28,P);
    // steps
    for (let i=0;i<3;i++) { c.fillStyle = i%2 ? '#E6D9C1' : '#EFE3CC'; c.fillRect(x-79+i*6, y+3+i*6, 158-i*12, 7); c.strokeStyle='rgba(95,83,64,.22)'; c.lineWidth=.8; c.strokeRect(x-79+i*6, y+3+i*6, 158-i*12, 7); }
    block(c,x,y,128,66,28,'#EEE1C8','#D3C3A8','#D9CBAF',P,{windows:false});
    // side windows
    windows(c,x+64+8,y-55,0,0,1,1,P);
    // columns
    for (let i=0;i<6;i++) {
      const cx=x-52+i*20.8;
      c.fillStyle='#F8F0DF'; c.fillRect(cx-4,y-72,8,52);
      c.fillStyle='#D9CAB0'; c.fillRect(cx+2,y-72,2,52);
      c.fillStyle='#EFE3CC'; c.fillRect(cx-6,y-75,12,4); c.fillRect(cx-6,y-22,12,4);
    }
    // pediment
    poly(c, [[x-67,y-73],[x,y-104],[x+67,y-73]], '#E9DCC3','rgba(115,98,72,.28)',1.2);
    poly(c, [[x-48,y-76],[x,y-96],[x+48,y-76]], 'rgba(255,255,255,.25)',null);
    c.fillStyle='#8A5A12'; c.beginPath(); c.arc(x,y-83,8,0,Math.PI*2); c.fill();
    c.fillStyle='#F3E6CA'; c.font='700 9px '+getComputedStyle(document.body).fontFamily; c.textAlign='center'; c.fillText('£',x,y-80);
    // door / windows behind columns
    c.fillStyle='#315068'; c.fillRect(x-14,y-66,28,42);
    c.fillStyle='rgba(255,255,255,.18)'; c.fillRect(x-14,y-66,12,42);
    // little roof flag
    c.strokeStyle='#6D5B45'; c.lineWidth=1.4; c.beginPath(); c.moveTo(x,y-104); c.lineTo(x,y-122); c.stroke();
    poly(c, [[x,y-122],[x+16,y-117],[x,y-112]], '#1F4463', null);
  }
  function drawHealth(c, P){
    const x=748,y=322;
    softEll(c,x+10,y+8,94,24,P);
    // low modern wellness pavilion with green roof
    block(c,x,y,118,46,24,'#F1E8D7','#D4C9B5','#8DAF8B',P,{row:15,col:16,windowFill:'#A8D1DD'});
    // glass atrium
    block(c,x-4,y+2,48,54,20,'#B8D5DA','#79A2AE','#E0D5C0',P,{windows:false});
    windows(c,x-24,y-42,38,38,3,2,P,'#CBE4EA');
    // green roof canopy detail and brass plus
    c.fillStyle='#6F9A75'; c.fillRect(x+8,y-56,52,12);
    c.fillStyle='#8FB893'; c.fillRect(x+8,y-56,52,5);
    c.fillStyle='#FFF5DF'; c.beginPath(); c.arc(x+34,y-72,12,0,Math.PI*2); c.fill();
    c.fillStyle='#2E7D5B'; c.fillRect(x+31,y-79,6,14); c.fillRect(x+27,y-75,14,6);
    // surrounding trees
    [[666,290,17],[688,350,13],[812,282,16],[830,338,14],[779,252,12],[714,248,11]].forEach(([tx,ty,r])=>tree(c,tx,ty,r,P));
  }
  function drawVenture(c, P){
    const x=865,y=432;
    castTall(c,x,y+2,80,190,P,.5);
    // podium
    block(c,x,y,92,22,24,'#2C4B66','#1F3650','#3B607F',P,{windows:false});
    // bullet/tapered glass tower with brass rings
    const bottomY=y-20, topY=y-166;
    const b=34, tp=19, dx=14, dy=-10;
    // right side facet
    poly(c, [[x+b,bottomY],[x+tp,topY],[x+tp+dx,topY+dy],[x+b+dx,bottomY+dy]], '#1C3850', rgba('#FFFFFF',.10), 1);
    // front glass facet
    const tg=c.createLinearGradient(x-b,bottomY,x+b,topY); tg.addColorStop(0,'#254C6C'); tg.addColorStop(.45,'#3C6C8F'); tg.addColorStop(1,'#6A9AB8');
    poly(c, [[x-b,bottomY],[x-tp,topY],[x+tp,topY],[x+b,bottomY]], tg, rgba('#FFFFFF',.25), 1);
    poly(c, [[x-b+6,bottomY],[x-tp+3,topY],[x-tp+12,topY],[x-b+18,bottomY]], P.phase==='day' ? 'rgba(255,255,255,.17)' : 'rgba(190,215,255,.08)', null);
    poly(c, [[x+b-14,bottomY],[x+tp-8,topY],[x+tp,topY],[x+b,bottomY]], 'rgba(8,24,44,.20)', null);
    c.strokeStyle = P.phase==='dusk' ? 'rgba(255,214,140,.95)' : 'rgba(255,230,180,.75)'; c.lineWidth = P.phase==='dusk' ? 2.4 : 1.6; c.beginPath(); c.moveTo(x-b,bottomY); c.lineTo(x-tp,topY); c.stroke();
    // rounded crown
    c.fillStyle='#7EA9C0'; c.beginPath(); c.ellipse(x,topY-1,tp+1,8,0,0,Math.PI*2); c.fill();
    c.fillStyle='#A9CCD9'; c.beginPath(); c.ellipse(x,topY-3,tp-5,4,0,0,Math.PI*2); c.fill();
    // glass vertical mullions and brass bands
    for (let i=0;i<5;i++) { const f=i/4; const xx=x-b+2*f*b*(1-(bottomY-topY)*0.0); const tx=x-tp+2*f*tp; c.strokeStyle='rgba(224,162,62,.32)'; c.lineWidth=1.4; c.beginPath(); c.moveTo(x-b+2*f*b,bottomY); c.lineTo(tx,topY); c.stroke(); }
    for (let k=0;k<5;k++) {
      const f=(k+1)/6, yy=bottomY+(topY-bottomY)*f, half=b+(tp-b)*f;
      c.strokeStyle='rgba(224,162,62,.78)'; c.lineWidth=2.2;
      c.beginPath(); c.moveTo(x-half,yy); c.lineTo(x+half,yy); c.stroke();
      c.strokeStyle='rgba(224,162,62,.35)'; c.lineWidth=1.2;
      c.beginPath(); c.moveTo(x+half,yy); c.lineTo(x+half+dx*0.8,yy+dy*0.8); c.stroke();
    }
    // lit windows on front
    for (let r=0;r<5;r++) for (let k=0;k<4;k++) { const f=(r+0.5)/5, yy=bottomY+(topY-bottomY)*f; const half=(b+(tp-b)*f)*0.82; const xx=x-half+ (k+0.5)/4 * half*2; c.fillStyle = P.phase==='day' ? 'rgba(213,239,247,.48)' : (P.phase==='night' ? 'rgba(255,217,138,.82)' : 'rgba(255,211,136,.56)'); c.fillRect(xx-3, yy-4, 6, 6); }
    // brass antenna/beacon
    c.strokeStyle='#D9B36C'; c.lineWidth=2; c.beginPath(); c.moveTo(x,topY-7); c.lineTo(x,topY-34); c.stroke();
    c.fillStyle='#F6D48D'; c.beginPath(); c.arc(x,topY-37,4.5,0,Math.PI*2); c.fill();
    c.strokeStyle='rgba(224,162,62,.42)'; c.lineWidth=5; c.beginPath(); c.moveTo(x,y-22); c.lineTo(x,y-214); c.stroke();
    // brass 'B' monogram plate at base
    if (P.phase==='day') { c.fillStyle='rgba(255,242,210,.78)'; c.fillRect(x-28,y-7,20,11); c.fillStyle='#7A4D0D'; c.font='700 8px '+getComputedStyle(document.body).fontFamily; c.textAlign='center'; c.fillText('BK',x-18,y+1); }
  }
  function drawStation(c, P){
    const x=1120,y=378;
    softEll(c,x+22,y+8,126,28,P);
    // train shed glass arch behind the red brick front
    c.save();
    c.fillStyle='#9ABEC9'; c.beginPath(); c.moveTo(x-76,y-32); c.quadraticCurveTo(x-60,y-112,x+26,y-114); c.quadraticCurveTo(x+86,y-104,x+96,y-32); c.closePath(); c.fill();
    c.strokeStyle='rgba(255,255,255,.62)'; c.lineWidth=2; c.beginPath(); c.moveTo(x-74,y-36); c.quadraticCurveTo(x-56,y-104,x+26,y-112); c.quadraticCurveTo(x+82,y-102,x+92,y-36); c.stroke();
    for (let i=0;i<6;i++) { const f=i/5; c.strokeStyle='rgba(31,68,99,.25)'; c.lineWidth=1.1; c.beginPath(); c.moveTo(x-70+140*f,y-34); c.quadraticCurveTo(x-58+126*f,y-96,x+26,y-113); c.stroke(); }
    for (let i=0;i<3;i++) { c.strokeStyle='rgba(255,255,255,.35)'; c.lineWidth=1; c.beginPath(); c.moveTo(x-74,y-54-i*13); c.quadraticCurveTo(x+10,y-78-i*10,x+92,y-52-i*13); c.stroke(); }
    c.restore();
    // red brick front
    block(c,x,y,152,62,26,'#B96852','#8F4D3D','#9E5141',P,{row:16,col:17,windowFill:'#F4E4BF'});
    // arches
    for (let i=0;i<5;i++) { const ax=x-58+i*29; c.fillStyle='#F4E5C7'; c.beginPath(); c.moveTo(ax-9,y-12); c.lineTo(ax-9,y-40); c.arc(ax,y-40,9,Math.PI,0); c.lineTo(ax+9,y-12); c.closePath(); c.fill(); c.fillStyle='#4F6E7D'; c.beginPath(); c.moveTo(ax-5,y-14); c.lineTo(ax-5,y-40); c.arc(ax,y-40,5,Math.PI,0); c.lineTo(ax+5,y-14); c.closePath(); c.fill(); }
    // clock tower on the left
    const tx=1048, ty=384;
    c.fillStyle='#B36550'; c.fillRect(tx-16,ty-112,32,112);
    c.fillStyle='#8F4D3D'; c.fillRect(tx+7,ty-112,9,112);
    c.fillStyle='#F2E4C5'; c.fillRect(tx-19,ty-118,38,9); c.fillRect(tx-18,ty-78,36,5);
    c.fillStyle='#E8C97D'; c.beginPath(); c.moveTo(tx-22,ty-118); c.lineTo(tx,ty-158); c.lineTo(tx+22,ty-118); c.closePath(); c.fill();
    c.fillStyle='#565A6C'; c.beginPath(); c.moveTo(tx-14,ty-140); c.lineTo(tx,ty-170); c.lineTo(tx+14,ty-140); c.closePath(); c.fill();
    c.fillStyle='#FBF3DF'; c.beginPath(); c.arc(tx,ty-98,12,0,Math.PI*2); c.fill();
    c.strokeStyle='#5B4B3E'; c.lineWidth=2; c.stroke();
    c.beginPath(); c.moveTo(tx,ty-98); c.lineTo(tx,ty-106); c.moveTo(tx,ty-98); c.lineTo(tx+5,ty-95); c.stroke();
    c.fillStyle='#8A5A12'; c.beginPath(); c.arc(tx,ty-169,3,0,Math.PI*2); c.fill();
    // steps
    c.fillStyle='#EADCC2'; c.fillRect(x-70,y+1,140,7);
    // little flag near front
    c.strokeStyle='#746554'; c.lineWidth=1.4; c.beginPath(); c.moveTo(x+62,y-64); c.lineTo(x+62,y-88); c.stroke();
    poly(c, [[x+62,y-88],[x+82,y-83],[x+62,y-78]], '#1F4463', null);
  }
  function drawTownhouses(c, P){
    const x=1010,y=625;
    softEll(c,x+16,y+6,118,24,P);
    const cols = ['#F0DFC7','#C4D0BC','#E4B9AA','#B9CDD6'];
    const roofs = ['#7C8B90','#657A7C','#8A7B76','#6A7F8A'];
    const doors = ['#1F4463','#8A3B32','#2E6B53','#6B4B7A'];
    for (let i=0;i<4;i++) {
      const hx=x-63+i*42;
      // house body
      block(c,hx,y,37,62,20,cols[i],shade(cols[i],-22),roofs[i],P,{row:18,col:12,windowFill:'#D8ECF2'});
      // pitched slate roof
      poly(c, [[hx-19,y-62],[hx+19,y-62],[hx+13,y-82],[hx-13,y-82]], roofs[i], rgba('#000000',.08), .9);
      // white trim / cornice
      c.fillStyle='rgba(255,253,245,.78)'; c.fillRect(hx-18,y-64,36,4); c.fillRect(hx-17,y-32,34,3);
      // door
      c.fillStyle=doors[i]; c.fillRect(hx-6,y-26,11,25); c.fillStyle='#E0A23E'; c.beginPath(); c.arc(hx+2,y-14,1.4,0,Math.PI*2); c.fill();
      // bay window trim
      c.fillStyle='rgba(255,255,255,.45)'; c.fillRect(hx-15,y-52,11,17); c.fillRect(hx+4,y-52,11,17);
      // chimney
      c.fillStyle=shade(roofs[i],18); c.fillRect(hx-13,y-86,7,12); c.fillRect(hx+7,y-84,6,10);
    }
    // railings and pavement
    c.strokeStyle='rgba(31,68,99,.45)'; c.lineWidth=1; c.beginPath(); c.moveTo(x-88,y+5); c.lineTo(x+88,y+5); c.stroke();
    for (let i=0;i<18;i++) { c.beginPath(); c.moveTo(x-84+i*9.8,y+2); c.lineTo(x-84+i*9.8,y+10); c.stroke(); }
    // street lamp + trees
    tree(c,920,600,18,P); tree(c,1096,596,17,P);
    c.strokeStyle='#4B4B50'; c.lineWidth=2.2; c.beginPath(); c.moveTo(944,660); c.lineTo(944,604); c.lineTo(956,596); c.stroke();
    c.fillStyle='#F4D68C'; c.beginPath(); c.arc(957,595,4,0,Math.PI*2); c.fill();
  }
  function drawMuseum(c, P){
    const x=1325,y=548;
    softEll(c,x+18,y+8,110,27,P);
    // steps
    for (let i=0;i<3;i++) { c.fillStyle=i%2?'#E4D7BF':'#EFE3CC'; c.fillRect(x-84+i*6,y+2+i*6,168-i*12,7); }
    // main block
    block(c,x,y,146,66,26,'#EADFC7','#D0C1A6','#D8CAB0',P,{windows:false});
    // central dome behind pediment
    c.fillStyle='#A9BFC1'; c.beginPath(); c.arc(x+2,y-86,31,Math.PI,0); c.closePath(); c.fill();
    c.fillStyle='#8CA7AC'; c.fillRect(x-29,y-86,62,24);
    c.fillStyle='#CBD9D7'; c.beginPath(); c.arc(x+2,y-86,25,Math.PI,0); c.closePath(); c.fill();
    c.fillStyle='#8A5A12'; c.beginPath(); c.arc(x+2,y-121,5,0,Math.PI*2); c.fill();
    // portico columns
    for (let i=0;i<7;i++) { const cx=x-60+i*20; c.fillStyle='#F8F0DF'; c.fillRect(cx-4,y-68,8,48); c.fillStyle='#D8C9AE'; c.fillRect(cx+2,y-68,2,48); c.fillStyle='#EFE3CC'; c.fillRect(cx-6,y-72,12,4); c.fillRect(cx-6,y-22,12,4); }
    // pediment
    poly(c, [[x-75,y-70],[x,y-104],[x+75,y-70]], '#E7D9BE','rgba(115,98,72,.28)',1.2);
    c.fillStyle='rgba(255,255,255,.30)'; c.beginPath(); c.arc(x,y-83,9,0,Math.PI*2); c.fill();
    // banners
    for (const bx of [x-38,x+38]) { c.fillStyle='#1F4463'; c.fillRect(bx-7,y-55,14,34); c.fillStyle='#E0A23E'; c.beginPath(); c.moveTo(bx-7,y-21); c.lineTo(bx,y-13); c.lineTo(bx+7,y-21); c.closePath(); c.fill(); }
    tree(c,1264,602,17,P); tree(c,1390,592,18,P);
  }
  function drawForegroundDetails(c, P){
    // red double-decker bus on the main road
    c.save(); c.translate(720, 726);
    c.fillStyle=P.shadow; c.beginPath(); c.ellipse(2,8,27,6,0,0,Math.PI*2); c.fill();
    c.fillStyle='#C84B3D'; c.beginPath(); c.roundRect(-24,-10,48,18,4); c.fill();
    c.fillStyle='#A53A30'; c.fillRect(-22,-3,44,2);
    c.fillStyle='#D9EDF3'; c.fillRect(-19,-7,8,6); c.fillRect(-9,-7,8,6); c.fillRect(1,-7,8,6); c.fillRect(11,-7,7,6);
    c.fillStyle='#D9EDF3'; c.fillRect(-19,0,8,5); c.fillRect(-9,0,8,5); c.fillRect(1,0,8,5);
    c.fillStyle='#2B2B2F'; c.beginPath(); c.arc(-14,8,4,0,Math.PI*2); c.arc(14,8,4,0,Math.PI*2); c.fill();
    c.restore();
    // black cab
    c.save(); c.translate(614, 648);
    c.fillStyle=P.shadow; c.beginPath(); c.ellipse(0,5,19,5,0,0,Math.PI*2); c.fill();
    c.fillStyle='#2D2F34'; c.beginPath(); c.roundRect(-18,-2,36,11,4); c.fill(); c.beginPath(); c.roundRect(-11,-11,22,10,4); c.fill();
    c.fillStyle='#BBD7E0'; c.fillRect(-8,-9,7,6); c.fillRect(1,-9,7,6);
    c.fillStyle='#1B1B1E'; c.beginPath(); c.arc(-11,8,3.4,0,Math.PI*2); c.arc(11,8,3.4,0,Math.PI*2); c.fill();
    c.restore();
    // red phone box near townhouses
    c.save(); c.translate(1090, 650);
    c.fillStyle='#B93F35'; c.fillRect(-5,-24,10,24); c.fillStyle='#992E27'; c.fillRect(2,-24,3,24); c.fillStyle='#FFE5B4'; c.fillRect(-3,-18,5,14); c.fillStyle='#D2594C'; c.fillRect(-6,-27,12,4);
    c.restore();
    // little plane in the far right sky? no, keep city grounded; maybe a small park bench
    // foreground trees framing lower corners
    (WIDE ? [[1370,920,24],[1548,940,22]] : [[170,940,27],[1370,920,24],[1548,940,22],[82,848,22]]).forEach(([x,y,r])=>tree(c,x,y,r,P));
  }
  /* ---------- ultrawide extension: generic London either side of the six districts (only when WIDE) ---------- */
  let WIDE = false, WW = 1600, WOFF = 0;
  function mulberry(seed){ return function(){ seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const EXT_ROADS = [
    ['M -1000 690 C -700 682 -420 692 -300 704 C -150 718 40 738 140 748 C 250 756 330 758 370 756', 34],
    ['M -1000 548 C -700 552 -300 552 -40 560', 30],
    ['M -110 -30 C -130 200 -90 400 -110 556', 26], ['M -110 556 C -120 620 -100 690 -80 724', 26],
    ['M -390 -30 C -370 150 -410 330 -390 550', 26], ['M -670 -30 C -690 150 -650 330 -670 550', 26], ['M -950 -30 C -930 150 -970 330 -950 550', 26],
    ['M 1650 622 C 1760 606 1880 614 2010 590 C 2200 556 2400 570 2520 566', 34],
    ['M 1490 222 C 1600 214 1700 226 1760 232 C 1900 244 2100 236 2520 240', 26],
    ['M 1740 -30 C 1720 200 1750 420 1735 612', 26], ['M 1960 -30 C 1980 200 1950 400 1965 586', 26], ['M 2180 -30 C 2160 200 2190 400 2175 566', 26], ['M 2420 -30 C 2440 200 2410 400 2430 566', 26]
  ];
  function extGround(c, P){
    // parks and paths
    ell(c, -250, 330, 100, 96, P.park); parkDapple(c, -250, 330, 100, 96, P); ell(c, -272, 308, 56, 52, P.parkLight);
    ell(c, -240, 805, 120, 46, P.park); parkDapple(c, -240, 805, 120, 46, P);
    ell(c, -770, 330, 110, 100, P.park); parkDapple(c, -770, 330, 110, 100, P); ell(c, -790, 308, 60, 54, P.parkLight);
    ell(c, 1850, 330, 92, 110, P.park); parkDapple(c, 1850, 330, 92, 110, P); ell(c, 1868, 304, 50, 62, P.parkLight);
    ell(c, 2080, 330, 90, 96, P.park); parkDapple(c, 2080, 330, 90, 96, P); ell(c, 2300, 400, 100, 90, P.park); parkDapple(c, 2300, 400, 100, 90, P);
    ell(c, 1900, 985, 150, 36, P.park); parkDapple(c, 1900, 985, 150, 36, P); ell(c, 2200, 962, 130, 40, P.park); parkDapple(c, 2200, 962, 130, 40, P);
    c.strokeStyle = 'rgba(248,239,220,.72)'; c.lineWidth = 8; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-318, 346); c.bezierCurveTo(-270, 290, -220, 290, -176, 340); c.stroke();
    c.beginPath(); c.moveTo(1790, 350); c.bezierCurveTo(1830, 290, 1880, 290, 1912, 346); c.stroke();
    for (const [d, w] of EXT_ROADS) {
      const path = new Path2D(d);
      roadStroke(c, path, w, P);
    }
  }
  function riverPath2D(){
    const p = new Path2D();
    if (WIDE) { p.moveTo(-1000, 950); p.bezierCurveTo(-400, 950, 100, 985, 316, 934); p.bezierCurveTo(484.4, 868, 681.4, 896.8, 848, 908); }
    else { p.moveTo(120, 1080); p.bezierCurveTo(310, 840, 610, 892, 848, 908); }
    p.bezierCurveTo(1046, 922, 1150, 816, 1374, 790); p.bezierCurveTo(1478, 780, 1568, 808, 1664, 788);
    if (WIDE) { p.bezierCurveTo(1760, 768, 1920, 800, 2100, 860); p.bezierCurveTo(2260, 915, 2420, 880, 2600, 900); }
    return p;
  }
  function extRiverY(x){ return x < 330 ? (x < 0 ? 960 : 960 - x * .09) : null; }
  function extObjects(c, P){
    const R = mulberry(20261220), EW = WOFF;
    // distant buildings along the upper edge, faded into haze
    c.globalAlpha = P.phase === 'night' ? .55 : .78;
    const far = ['#C6D8DC','#D0DEE0','#C7D9DC','#D8E3E3','#C9DADD','#D8E3E2'];
    for (const side of [-1, 1]) {
      for (let x = side < 0 ? -EW + 30 : 1640; x < (side < 0 ? -20 : 1600 + EW - 20); x += 62 + R() * 70) {
        const col = far[Math.floor(R() * far.length)], w = 44 + R() * 52, h = 24 + R() * 24;
        block(c, x, 96 + R() * 96, w, h, 12 + R() * 8, col, shade(col, -18), shade(col, 22), P, {windows:false});
      }
    }
    c.globalAlpha = 1;
    // roads and rivers to keep clear of
    const bands = [
      (x) => (x < -300 ? 690 : x < 150 ? 690 + (x + 300) * .12 : 748), (x) => 556,
      (x) => 622 - (x - 1650) * .1, (x) => 226
    ];
    const verts = [-110, -390, -670, -950, 1740, 1960, 2180, 2420];
    function clear(x0, x1, y0, y1){
      for (const v of verts) if (x1 > v - 26 && x0 < v + 26 && y0 < (v === -110 ? 730 : (v > 1000 ? 610 : 560))) return false;
      for (const f of bands) for (let x = x0; x <= x1; x += 10) { const y = f(x); if (y1 > y - 34 && y0 < y + 34) return false; }
      if (x1 > 1490 && x0 < 1760 && y1 > 196 && y0 < 250) return false;
      // rivers
      if (x1 < 330 && y1 > 842) return false;
      if (x0 > 1560) { const ry = 788 + Math.max(0, x1 - 1660) * .2 + 40; if (y1 > ry - 150 && y0 < ry + 150) return false; }
      if (y0 < 190 && y1 > 160) return false;
      return true;
    }
    const pal = [['#DCCDB7','#B9735B'],['#E6D6BC','#7E8C94'],['#D9C5AD','#A5674F'],['#E5D8C4','#8B959B'],['#DDCEB9','#B66F55'],['#E7DAC4','#7B8C94'],['#D6C6B0','#9A634E'],['#E2D2BB','#B06B50'],['#E9DCC7','#7E8D91'],['#D8C8B2','#8D5D4B'],['#E0D2BD','#8F999D'],['#D8E3E1','#A9B8BA'],['#E4D3B9','#9D6753'],['#DACBB7','#8E989B']];
    const items = [], boxes = [];
    function free(x0, x1, y0, y1, m){ for (const b of boxes) if (x1 + m > b[0] && x0 - m < b[1] && y1 + m > b[2] && y0 - m < b[3]) return false; return true; }
    for (const side of [-1, 1]) {
      const xa = side < 0 ? -EW + 25 : 1635, xb = side < 0 ? -25 : 1600 + EW - 25;
      for (let n = 0; n < 1400 && items.length < (side < 0 ? 70 : 140); n++) {
        const w = 44 + R() * 56, h = 26 + R() * 28, d = 14 + R() * 10, x = xa + R() * (xb - xa), y = 205 + R() * 640 * (R() < .8 ? .55 : 1);
        const x0 = x - w / 2 - 4, x1 = x + w / 2 + d + 4, y0 = y - h - 14, y1 = y + 8;
        if (x0 < (side < 0 ? -EW : 1600) || x1 > (side < 0 ? 0 : 1600 + EW)) continue;
        if (!clear(x0, x1, y0, y1) || !free(x0, x1, y0, y1, 8)) continue;
        boxes.push([x0, x1, y0, y1]);
        const [body, roof] = pal[Math.floor(R() * pal.length)];
        items.push({y, f: () => block(c, x, y, w, h, d, body, shade(body, -24), roof, P, {row:17, col:15, roofDetail:true})});
      }
    }
    for (const side of [-1, 1]) {
      const xa = side < 0 ? -EW + 20 : 1630, xb = side < 0 ? -20 : 1600 + EW - 20;
      for (let n = 0, k = 0; n < 900 && k < 80; n++) {
        const r = 11 + R() * 9, x = xa + R() * (xb - xa), y = 215 + R() * 830;
        if (y > (side < 0 ? 836 : 1000)) continue;
        if (!clear(x - r, x + r, y - r * 1.6, y + 6)) continue;
        if (!free(x - r, x + r, y - r * 1.6, y + 6, 2)) continue;
        boxes.push([x - r, x + r, y - r * 1.6, y + 6]); k++;
        items.push({y, f: () => tree(c, x, y, r, P)});
      }
    }
    items.sort((a, b) => a.y - b.y);
    for (const it of items) it.f();
    // ripples on the extended river
    for (const [x, y, w] of [[-760,958,50],[-560,962,60],[-380,960,44],[-190,968,56],[10,964,46],[170,948,50],[1720,800,50],[1840,826,60],[1960,852,46],[2080,878,52],[2220,906,50],[2360,930,44]]) {
      if (x < -EW || x > 1600 + EW) continue;
      c.strokeStyle = P.phase === 'night' ? 'rgba(176,206,230,.22)' : 'rgba(255,255,255,.42)'; c.lineWidth = 2;
      c.beginPath(); c.moveTo(x - w / 2, y); c.bezierCurveTo(x - w / 5, y - 3, x + w / 5, y + 3, x + w / 2, y); c.stroke();
    }
  }
  function sampleRoad(d, step, offY, flip){
    const p = document.createElementNS('http://www.w3.org/2000/svg','path'); p.setAttribute('d', d);
    const L = p.getTotalLength(), pts = []; let k = 0;
    for (let s = step / 2; s < L; s += step, k++) { const q = p.getPointAtLength(s); pts.push([q.x, q.y + offY * ((k % 2) ? flip : 1)]); }
    return pts;
  }
  function drawWheel(c, P){
    const x = 1500, y = 858, r = 34;
    c.save(); c.translate(x, y);
    c.fillStyle = P.shadow; c.beginPath(); c.ellipse(0, r + 8, 30, 6, 0, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#D9D3C4'; c.lineWidth = 4; c.lineCap = 'round';
    c.beginPath(); c.moveTo(-24, r + 8); c.lineTo(0, 0); c.lineTo(24, r + 8); c.stroke();
    c.strokeStyle = '#F5F1E8'; c.lineWidth = 3; c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(31,68,99,.55)'; c.lineWidth = 1; c.beginPath(); c.arc(0, 0, r - 5, 0, Math.PI * 2); c.stroke();
    c.lineWidth = 1; c.strokeStyle = 'rgba(245,241,232,.85)';
    for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * r, Math.sin(a) * r); c.stroke(); }
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2 + .26, px = Math.cos(a) * r, py = Math.sin(a) * r;
      c.fillStyle = '#E0A23E'; c.beginPath(); c.arc(px, py, 3.2, 0, Math.PI * 2); c.fill();
      if (P.phase !== 'day') LIT.push({x: x + px - 2, y: y + py - 2, w: 4, h: 4, a: P.phase === 'night' ? .9 : .8});
    }
    c.fillStyle = '#1F4463'; c.beginPath(); c.arc(0, 0, 3.4, 0, Math.PI * 2); c.fill();
    c.restore();
  }
  function drawStreetLights(c, P){
    if (P.phase === 'day') return;
    const roads = ['M 370 756 C 610 706 880 738 1180 674 S 1510 640 1650 622', 'M 1508 -30 C 1442 170 1445 340 1476 520 C 1512 716 1406 886 1328 1030', 'M -40 560 C 210 566 388 584 558 626 C 692 658 806 660 902 666'];
    const night = P.phase === 'night';
    const pts = [];
    if (WIDE) EXT_ROADS.forEach(r => roads.push(r[0]));
    const calm = q => Object.keys(DIST).some(k => { const D = DIST[k]; return q[0] > D.ax - 150 && q[0] < D.ax + 150 && q[1] > D.ay - 125 && q[1] < D.ay + 35; });
    roads.forEach((d, i) => sampleRoad(d, 124, -30, 1).forEach(q => { if (q[0] > -WOFF - 10 && q[0] < 1610 + WOFF && !calm(q)) pts.push(q); }));
    c.save();
    for (const [x, y] of pts) { c.strokeStyle = 'rgba(40,36,34,.75)'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(x, y + 14); c.lineTo(x, y); c.stroke(); }
    c.globalCompositeOperation = night ? 'lighter' : 'source-over';
    for (const [x, y] of pts) {
      c.save(); c.translate(x, y + 15); c.scale(1, .42); const pg = c.createRadialGradient(0, 0, 1, 0, 0, 30); pg.addColorStop(0, 'rgba(255,196,110,' + (night ? .13 : .07) + ')'); pg.addColorStop(1, 'rgba(255,196,110,0)'); c.fillStyle = pg; c.beginPath(); c.arc(0, 0, 30, 0, Math.PI * 2); c.fill(); c.restore();
    }
    for (const [x, y] of pts) {
      const R = night ? 7 : 6, g = c.createRadialGradient(x, y, 1, x, y, R);
      g.addColorStop(0, 'rgba(255,200,110,' + (night ? .32 : .22) + ')'); g.addColorStop(1, 'rgba(255,200,110,0)');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2); c.fill();
      c.fillStyle = night ? '#FFE3A0' : '#FFD98A'; c.beginPath(); c.arc(x, y, 1.7, 0, Math.PI * 2); c.fill();
    }
    c.restore();
  }
  function drawWorld(c, phase){
    const P = PAL[phase] || PAL.day;
    LIT = [];
    c.save(); if (WOFF) c.translate(WOFF, 0);
    drawGround(c, P);
    if (WIDE) extGround(c, P);
    drawRiver(c, P);
    drawTowerBridge(c, 1218, 802, P);
    drawBackLandmarks(c, P);
    drawFillers(c, P);
    if (WIDE) extObjects(c, P);
    drawBank(c, P);
    drawHealth(c, P);
    drawVenture(c, P);
    drawStation(c, P);
    drawTownhouses(c, P);
    drawMuseum(c, P);
    drawWheel(c, P);
    drawForegroundDetails(c, P);

    if (phase === 'dusk') {
      const wg = c.createLinearGradient(0,0,500,1000); wg.addColorStop(0,'rgba(255,150,92,.30)'); wg.addColorStop(.45,'rgba(236,150,140,.14)'); wg.addColorStop(1,'rgba(52,66,126,.34)');
      c.fillStyle = wg; c.fillRect(-WOFF,0,WW,1000);
    } else if (phase === 'night') {
      c.save(); c.globalCompositeOperation = 'multiply'; c.fillStyle = '#566597'; c.fillRect(-WOFF,0,WW,1000); c.restore();
      c.fillStyle = 'rgba(8,12,30,.30)'; c.fillRect(-WOFF,0,WW,1000);
      const mg = c.createRadialGradient(1380,90,10,1380,90,520); mg.addColorStop(0,'rgba(190,210,255,.20)'); mg.addColorStop(1,'rgba(190,210,255,0)');
      c.fillStyle = mg; c.fillRect(-WOFF,0,WW,1000);
      // moonlight and lamplight on the water
      const river = riverPath2D();
      c.save(); c.lineCap = 'round'; c.strokeStyle = 'rgba(150,180,235,.16)'; c.lineWidth = 70; c.setLineDash([5,19]); c.stroke(river);
      c.strokeStyle = 'rgba(255,215,140,.10)'; c.lineWidth = 120; c.setLineDash([3,30]); c.stroke(river); c.restore();
    }
    drawStreetLights(c, P);
    if (phase !== 'day' && LIT.length) {
      c.save();
      c.globalCompositeOperation = phase === 'night' ? 'lighter' : 'source-over';
      for (const w of LIT) { c.fillStyle = rgba(P.windowGlow, w.a); c.fillRect(w.x,w.y,w.w,w.h); }
      c.restore();
    }
    const hazeC = phase === 'day' ? 'rgba(191,224,243,.62)' : (phase === 'dusk' ? 'rgba(255,160,108,.62)' : 'rgba(20,27,46,.5)');
    const hz = c.createLinearGradient(0,0,0,300); hz.addColorStop(0,hazeC); hz.addColorStop(.45,hazeC.replace(/[\d.]+\)$/, m => (parseFloat(m) * .38).toFixed(2) + ')')); hz.addColorStop(1,'rgba(255,255,255,0)');
    c.fillStyle = hz; c.fillRect(-WOFF,0,WW,300);
    const vg = c.createRadialGradient(800,500,330,800,500,980); vg.addColorStop(0,'rgba(0,0,0,0)'); vg.addColorStop(1, phase === 'night' ? 'rgba(4,6,16,.28)' : 'rgba(63,48,29,.14)');
    c.fillStyle = vg; c.fillRect(-WOFF,0,WW,1000);
    c.restore();
  }

  /* ---------- pins ---------- */
  const STATE = {
    attention: {label:'Needs you today', ring:'#E0A23E'},
    overdue:   {label:'Overdue', ring:'#B94137'},
    steady:    {label:'Steady', ring:'#1F4463'}
  };
  function stateOf(a) { return a.tone === 'red' ? 'overdue' : (a.tone === 'green' ? 'steady' : 'attention'); }
  function ringColour(a) { const s = stateOf(a); return (s === 'steady' && phase !== 'day') ? '#76A4C7' : STATE[s].ring; }
  function buildPins(){
    pinsBox.innerHTML = '';
    pinEls.length = 0;
    AREAS.forEach((a,i)=>{
      const b = document.createElement('button');
      b.type='button'; b.className='pin'; b.dataset.idx=i;
      const d = DIST[a.id] || DIST.relationships;
      b.style.setProperty('--tile', d.tile || '#1F4463');
      b.innerHTML = '<span class="pin-num">'+(i+1)+'</span><span class="pin-name">'+esc(a.short || a.name)+'</span><span class="pin-count"></span>';
      b.addEventListener('mouseenter', ()=>{ hoverIdx=i; });
      b.addEventListener('mouseleave', ()=>{ hoverIdx=-1; });
      b.addEventListener('click', ()=>{ selectArea(i); });
      pinsBox.appendChild(b);
      pinEls.push(b);
    });
    updatePinBadges();
  }
  function updatePinBadges(){
    AREAS.forEach((a,i)=>{
      const el = pinEls[i]; if (!el) return;
      const st = stateOf(a);
      el.dataset.state = st;
      const n = (a.items || []).length;
      const cnt = el.querySelector('.pin-count');
      cnt.textContent = n > 9 ? '9+' : String(n);
      el.classList.toggle('nocount', n < 1);
      el.classList.toggle('active', panelMode !== 'today' && i === selected);
      const bd = badgeFor(a);
      el.setAttribute('aria-label', (a.name || 'Area') + ' district · ' + STATE[st].label + (bd ? ' · ' + bd : '') + (n ? ' · ' + n + ' open' : ''));
    });
    layoutPins();
  }
  let lastLayoutKey = '';
  function syncPinPositions(){
    const phone = window.innerWidth <= 760;
    const sheetH = (app.dataset.snap === 'half' ? H * .52 : (app.dataset.snap === 'full' ? H * .92 : 176)) + 62;
    const lim = {l: 38, r: W - 38, t: 80, b: Math.max(150, H - sheetH - 52)};
    const docks = [];
    AREAS.forEach((a,i)=>{
      const d = DIST[a.id] || DIST.relationships;
      const el = pinEls[i]; if (!el) return;
      let px = ox + (d.ax + WOFF) * scale, py = oy + d.ay * scale, dock = '';
      if (phone) {
        let cx = px, cy = py - 34;
        if (cx < lim.l) { cx = lim.l; dock = 'l'; } else if (cx > lim.r) { cx = lim.r; dock = 'r'; }
        if (cy < lim.t) { cy = lim.t; dock = dock || 't'; } else if (cy > lim.b) { cy = lim.b; dock = dock || 'b'; }
        if (dock) { px = cx; py = cy; docks.push({el, dock, px, py}); }
      }
      el.dataset.dock = dock; el.classList.toggle('docked', !!dock);
      el.style.left = px.toFixed(1) + 'px';
      el.style.top = py.toFixed(1) + 'px';
    });
    ['l','r','t','b'].forEach(side=>{
      const g = docks.filter(q => q.dock === side).sort((p,q)=> (side === 'l' || side === 'r') ? p.py - q.py : p.px - q.px);
      for (let k = 1; k < g.length; k++) {
        if (side === 'l' || side === 'r') { if (g[k].py - g[k-1].py < 38) g[k].py = g[k-1].py + 38; g[k].el.style.top = g[k].py.toFixed(1) + 'px'; }
        else { if (g[k].px - g[k-1].px < 44) g[k].px = g[k-1].px + 44; g[k].el.style.left = g[k].px.toFixed(1) + 'px'; }
      }
    });
    const key = [Math.round(W), Math.round(H), scale.toFixed(3), Math.round(ox), Math.round(oy), selected, panelMode].join('|');
    if (key !== lastLayoutKey) { lastLayoutKey = key; layoutPins(); }
  }
  /* If two pills collide: hide the count first, then shorten to the district number. */
  function layoutPins(){
    if (!pinEls.length || !W) return;
    pinEls.forEach((el,i)=>{ el.classList.remove('short'); el.classList.remove('compact'); el.classList.toggle('nocount', ((AREAS[i] && AREAS[i].items) || []).length < 1); });
    const rects = () => pinEls.map(el => el.getBoundingClientRect());
    const hit = (a, b) => !(a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top);
    const mobile = window.innerWidth <= 760;
    if (mobile) return;
    const r = rects();
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) {
      if (hit(r[i], r[j])) { pinEls[j].classList.add('nocount'); pinEls[i].classList.add('nocount'); }
    }
    const r2 = rects();
    for (let i = 0; i < r2.length; i++) for (let j = i + 1; j < r2.length; j++) {
      if (hit(r2[i], r2[j])) { pinEls[i].classList.add('compact'); pinEls[j].classList.add('compact'); }
    }
    const r3 = rects(), nameLen = k => ((AREAS[k] && (AREAS[k].short || AREAS[k].name)) || '').length;
    for (let i = 0; i < r3.length; i++) for (let j = i + 1; j < r3.length; j++) {
      if (hit(r3[i], r3[j])) pinEls[nameLen(i) > nameLen(j) ? i : j].classList.add('short');
    }
  }

  /* ---------- camera ---------- */
  let canvasDPR = 0;
  function computeCamera(){
    const wrap = mapWrap.getBoundingClientRect();
    DPR = Math.min(window.innerWidth <= 760 ? 1.5 : 2, window.devicePixelRatio || 1);
    const nw = Math.max(1, Math.round(wrap.width)), nh = Math.max(1, Math.round(wrap.height));
    if (nw !== W || nh !== H || canvasDPR !== DPR) {
      W = nw; H = nh; canvasDPR = DPR;
      canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    updateWide();
    const base = Math.max(W / WW, H / 1000);   /* cover fit: the city always fills the whole frame (ultrawide: the whole height is shown) */
    scale = base * zoom;
    ox = W/2 + panX - (WW / 2) * scale;
    oy = H/2 + panY - 500 * scale;
  }
  function clampPan(){
    const base = Math.max(W / WW, H / 1000) * zoom;
    const worldW = WW * base, worldH = 1000 * base;
    const maxX = Math.max(0, (worldW - W) / 2);
    const maxY = Math.max(0, (worldH - H) / 2);
    panX = Math.max(-maxX, Math.min(maxX, panX));
    panY = Math.max(-maxY, Math.min(maxY, panY));
  }
  /* Phone: the city is wider than the screen, so bring the chosen district into view above the bottom sheet. */
  function centerOn(i, instant){
    const a = AREAS[i]; if (!a) return;
    const d = DIST[a.id] || DIST.relationships;
    const base = Math.max(W / WW, H / 1000) * zoom;
    const sheetH = window.innerWidth <= 760 ? (app.dataset.snap === 'half' ? H * .52 : (app.dataset.snap === 'full' ? H * .92 : 176)) + 62 : 0;
    const targetX = W / 2, targetY = Math.max(90, (H - sheetH) / 2 + 24);
    panX = targetX - (W/2 - (WW/2) * base + (d.ax + WOFF) * base);
    panY = targetY - (H/2 - 500 * base + d.ay * base);
    if (window.innerWidth > 760) { panX *= 0; panY *= 0; }
    clampPan();
  }

  /* ---------- world resolution + cache ---------- */
  let fadeTimer = 0; let WS = 2, worldWS = 0, prevWorld = null, fadeStart = 0;
  function pickWS(){ return wideNow() ? 1.5 : (Math.min(window.innerWidth, window.innerHeight) < 700 ? 1.25 : 2); }
  /* ---------- ultrawide: wider drawn city + one scale variable for the chrome ---------- */
  const wideMQ = window.matchMedia('(min-aspect-ratio: 2/1) and (min-width: 2200px)');
  function wideNow(){ return wideMQ.matches; }
  let lastUI = 0;
  function updateWide(){
    const w = wideNow();
    const ww = w ? Math.min(3200, Math.max(2400, Math.ceil(W / Math.max(1, H) * 10) * 100)) : 1600;
    if (w !== WIDE || ww !== WW) { WIDE = w; WW = ww; WOFF = (ww - 1600) / 2; worldCanvas = null; prevWorld = null; }
    const ui = w ? Math.max(1.25, Math.min(2, window.innerHeight / 720)) : 1;
    if (ui !== lastUI) {
      lastUI = ui; const k = ui - 1, st = app.style;
      st.setProperty('--zt', (1 + k * .5).toFixed(3)); st.setProperty('--zp', (1 + k * .36).toFixed(3));
      st.setProperty('--zc', (1 + k * .45).toFixed(3)); st.setProperty('--zpin', (1 + k * .45).toFixed(3));
    }
  }
  function ensureWorld(ph){
    if (worldCanvas && worldPhase === ph && worldWS === WS) return worldCanvas;
    const cv = document.createElement('canvas');
    cv.width = Math.round(WW * WS); cv.height = Math.round(1000 * WS);
    const wc = cv.getContext('2d');
    wc.scale(WS, WS);
    drawWorld(wc, ph);
    tiltShift(cv);
    worldCanvas = cv; worldPhase = ph; worldWS = WS;
    return worldCanvas;
  }
  function changePhase(next, instant){
    if (next === phase && worldCanvas) return;
    if (!instant && !reduceMotion && worldCanvas) { prevWorld = worldCanvas; fadeStart = performance.now(); clearTimeout(fadeTimer); fadeTimer = setTimeout(()=>{ prevWorld = null; drawScene(); }, 1700); }
    phase = next;
    worldCanvas = null;
    ensureWorld(phase);
    app.dataset.phase = phase;
  }
  function applyEnv(first){
    const e = currentEnv(new Date());
    envLabel = e.label;
    changePhase(e.world, !!first);
    curL = e.layers; curFx = composeFx(curL);
    app.dataset.wx = curL ? (layerNames(curL).join('-').toLowerCase().replace(/ /g, '') || 'clear') : 'none';
    renderWeather(e);
    renderFreshness();
    if (pinEls.length) updatePinBadges();
  }

  /* ---------- river geometry for boats, glints and ripples ---------- */
  const RIVER = [[[120,1080],[310,840],[610,892],[848,908]],[[848,908],[1046,922],[1150,816],[1374,790]],[[1374,790],[1478,780],[1568,808],[1664,788]]];
  function riverPt(u){
    u = Math.max(0, Math.min(.9999, u)) * 3;
    const i = Math.floor(u), t = u - i, s = RIVER[i], m = 1 - t;
    return [m*m*m*s[0][0] + 3*m*m*t*s[1][0] + 3*m*t*t*s[2][0] + t*t*t*s[3][0],
            m*m*m*s[0][1] + 3*m*m*t*s[1][1] + 3*m*t*t*s[2][1] + t*t*t*s[3][1]];
  }
  const SEEDS = Array.from({length:260}, (_, i) => { const r = (n) => { const x = Math.sin((i + 1) * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); }; return {a:r(1), b:r(2), v:.7 + r(3) * .8, l:7 + r(4) * 9, s:1 + r(5) * 1.6}; });
  let flashUntil = 0, nextFlash = 0, lampSprite = null;

  /* Traffic along the existing roads (small, slow; paused with the tab and off in reduced motion). */
  let ROADS = null, roadsWide = null;
  function roadSet(){
    if (ROADS && roadsWide === WIDE) return ROADS;
    const ds = ['M 370 756 C 610 706 880 738 1180 674 S 1510 640 1650 622', 'M 1508 -30 C 1442 170 1445 340 1476 520 C 1512 716 1406 886 1328 1030', 'M -40 560 C 210 566 388 584 558 626 C 692 658 806 660 902 666'];
    if (WIDE) [0, 1, 6, 7].forEach(i => ds.push(EXT_ROADS[i][0]));
    ROADS = ds.map(d => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d);
      const L = p.getTotalLength(), pts = []; for (let k = 0; k <= L; k += 5) { const q = p.getPointAtLength(k); pts.push([q.x, q.y]); }
      return {pts, L};
    });
    roadsWide = WIDE; return ROADS;
  }
  const CAR_COL = ['#F4F1EA', '#2D3A4C', '#B24A3E', '#C9B27A', '#6E8A9A', '#F4F1EA', '#3F6B58'];
  function drawCars(c, t, P){
    const rs = roadSet(), night = P.phase === 'night', phone = window.innerWidth <= 760;
    rs.forEach((r, i) => {
      const n = (i < 3 ? 4 : 3) - (phone ? 1 : 0) - (night ? 1 : 0), dir = i % 2 ? -1 : 1;
      for (let k = 0; k < n; k++) {
        const u = (((i * .27 + k / n + dir * t * (11 + i * 1.7) / r.L) % 1) + 1) % 1, j = Math.min(r.pts.length - 2, Math.floor(u * (r.pts.length - 1)));
        const a = r.pts[j], b = r.pts[j + 1]; if (!a || !b) continue;
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]) + (dir < 0 ? Math.PI : 0), off = (dir < 0 ? 5 : -5);
        c.save(); c.translate(a[0], a[1] + off * .5); c.rotate(ang);
        c.fillStyle = 'rgba(0,0,0,.20)'; c.beginPath(); c.ellipse(1.5, 2.6, 7.5, 2.4, 0, 0, Math.PI * 2); c.fill();
        c.fillStyle = CAR_COL[(i * 3 + k * 2) % CAR_COL.length]; c.beginPath(); c.roundRect(-6, -2.7, 12, 5.4, 1.8); c.fill();
        c.fillStyle = 'rgba(255,255,255,.28)'; c.beginPath(); c.roundRect(-6, -2.7, 12, 1.6, 1); c.fill();
        c.fillStyle = 'rgba(20,34,50,.55)'; c.beginPath(); c.roundRect(-2.4, -2, 5, 4, 1); c.fill();
        if (night || P.phase === 'dusk') {
          if (night) { c.fillStyle = 'rgba(130,150,200,.30)'; c.beginPath(); c.roundRect(-6, -2.7, 12, 5.4, 1.8); c.fill(); }
          for (const [lx, ly, rr, col] of [[6, -1.4, 3.2, '255,233,176'], [6, 1.5, 3.2, '255,233,176'], [-6.2, -1.4, 2.4, '255,70,55'], [-6.2, 1.5, 2.4, '255,70,55']]) { const lg = c.createRadialGradient(lx, ly, .3, lx, ly, rr); lg.addColorStop(0, 'rgba(' + col + ',.75)'); lg.addColorStop(1, 'rgba(' + col + ',0)'); c.fillStyle = lg; c.beginPath(); c.arc(lx, ly, rr, 0, Math.PI * 2); c.fill(); }
          if (night) { c.globalCompositeOperation = 'lighter'; const g = c.createRadialGradient(9, 0, 1, 9, 0, 11); g.addColorStop(0, 'rgba(255,226,160,.22)'); g.addColorStop(1, 'rgba(255,226,160,0)'); c.fillStyle = g; c.fillRect(-2, -11, 24, 22); c.globalCompositeOperation = 'source-over'; }
        }
        c.restore();
      }
    });
  }
  function drawBirds(c, t){
    c.strokeStyle = 'rgba(52,64,84,.55)'; c.lineWidth = 1.2; c.lineCap = 'round';
    for (let i = 0; i < 5; i++) {
      const sd = SEEDS[i + 40], x = ((sd.a + t * .0065 * sd.v) % 1.3 - .15) * 1600, y = 70 + sd.b * 110 + Math.sin(t * .4 + i) * 6, f = Math.sin(t * 5 + i * 2) * 2.4;
      c.beginPath(); c.moveTo(x - 5, y - f); c.quadraticCurveTo(x - 2.5, y - 2 + f * .4, x, y); c.quadraticCurveTo(x + 2.5, y - 2 + f * .4, x + 5, y - f); c.stroke();
    }
  }

  /* World-space layer: boats, cloud shadows, water glints, ripples. */
  function drawWorldFx(c, t){
    const P = PAL[phase] || PAL.day;
    const fx = curFx || composeFx(null);
    // moving boats on the Thames
    for (let k = 0; k < 3; k++) {
      const dir = k % 2 ? -1 : 1;
      const u = 0.42 + (((k / 3) + t * 0.0045 * dir) % 1 + 1) % 1 * 0.54;
      const [x, y] = riverPt(u);
      c.save(); c.translate(x, y); c.scale(dir, 1); drawBoat(c, 0, 0, [1, .85, .9][k], P); c.restore();
    }
    if (WIDE) {
      for (let k = 0; k < 3; k++) {
        const dir = k % 2 ? -1 : 1, u = (((k * .37) + t * .0035 * dir) % 1 + 1) % 1;
        const left = k < 2, x = left ? -WOFF + 60 + u * (WOFF + 260) : 1680 + u * (WOFF - 120);
        const y = left ? (x < 0 ? 962 : 962 - x * .09) : 788 + Math.max(0, x - 1660) * .2;
        c.save(); c.translate(x, y); c.scale(dir, 1); drawBoat(c, 0, 0, [.95, .85, .9][k], P); c.restore();
      }
    }
    drawCars(c, t, P);
    if (phase === 'day' && !fx.rain && !fx.snow && !reduceMotion) drawBirds(c, t);
    if (phase === 'night' && !reduceMotion && LIT.length) {
      c.fillStyle = 'rgba(26,34,58,.92)';
      for (let i = 0; i < 16; i++) { if (Math.sin(t * .12 + i * 2.7) > .86) { const w = LIT[(i * 37) % LIT.length]; c.fillRect(w.x, w.y, w.w, w.h); } }
    }
    // glints on the water in clear daylight
    if (fx.sunA > 0 && phase === 'day') {
      c.fillStyle = 'rgba(255,255,255,.9)';
      for (let i = 0; i < 12; i++) {
        const [x, y] = riverPt(.3 + SEEDS[i].a * .68);
        const a = .15 + .5 * Math.abs(Math.sin(t * 1.3 + i * 1.7));
        c.globalAlpha = a; c.fillRect(x - 5, y + SEEDS[i].b * 12 - 6 - 0.5, 10, 1.4); c.fillRect(x - .7, y + SEEDS[i].b * 12 - 11, 1.4, 10);
      }
      c.globalAlpha = 1;
    }
    // ripples in rain
    if (fx.ripples) {
      c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 1.4;
      for (let i = 0; i < 10; i++) {
        const ph = (t * .6 + SEEDS[i].a * 3) % 1;
        const [x, y] = riverPt(.25 + SEEDS[i + 20].a * .72);
        c.globalAlpha = (1 - ph) * .7; c.beginPath(); c.ellipse(x + SEEDS[i].b * 20 - 10, y + SEEDS[i + 20].b * 30 - 15, 3 + ph * 16, 1.4 + ph * 6, 0, 0, Math.PI * 2); c.stroke();
      }
      c.globalAlpha = 1;
    }
    // fog at night: street and window lights bloom softly
    if (fx.bands && phase === 'night' && LIT.length) {
      if (!lampSprite) {
        lampSprite = document.createElement('canvas'); lampSprite.width = lampSprite.height = 48;
        const lc = lampSprite.getContext('2d'), g = lc.createRadialGradient(24, 24, 1, 24, 24, 24);
        g.addColorStop(0, 'rgba(255,214,140,.55)'); g.addColorStop(1, 'rgba(255,214,140,0)');
        lc.fillStyle = g; lc.fillRect(0, 0, 48, 48);
      }
      const step = Math.max(1, Math.floor(LIT.length / 90));
      for (let i = 0; i < LIT.length; i += step) { const w = LIT[i]; c.drawImage(lampSprite, w.x + w.w / 2 - 17, w.y + w.h / 2 - 17, 34, 34); }
    }
    // drifting cloud shadows
    if (fx.clouds && phase !== 'night') {
      c.fillStyle = 'rgba(42,58,74,.08)';
      for (let k = 0; k < fx.clouds; k++) {
        const cx = (((SEEDS[k].a + t * .0065 * (1 + k * .15)) % 1.5) - .25) * WW - WOFF;
        const cy = 160 + k * 230 + SEEDS[k].b * 60;
        c.beginPath(); c.ellipse(cx, cy, 210 + k * 18, 84 + k * 8, -.2, 0, Math.PI * 2); c.fill();
        c.beginPath(); c.ellipse(cx + 120, cy + 26, 130, 56, -.2, 0, Math.PI * 2); c.fill();
      }
    }
  }

  /* Screen-space layer: tint, sun glow, fog, rain, snow, thunder. */
  function drawScreenFx(c, t){
    const fx = curFx || composeFx(null);
    const nightK = phase === 'night' ? 2/3 : 1;
    if (fx.tint && fx.a) { c.globalAlpha = Math.min(.5, fx.a * (phase === 'night' ? .5 : (phase === 'dusk' ? 1.2 : 1))); c.fillStyle = phase === 'night' ? '#18233D' : (phase === 'dusk' ? '#8793A3' : fx.tint); c.fillRect(0, 0, W, H); c.globalAlpha = 1; }
    if (fx.sunA > 0 && phase === 'day') {
      const g = c.createRadialGradient(W * .14, -H * .05, 10, W * .14, -H * .05, Math.max(W, H) * .8);
      g.addColorStop(0, 'rgba(255,241,201,' + fx.sunA + ')'); g.addColorStop(1, 'rgba(255,241,201,0)');
      c.fillStyle = g; c.fillRect(0, 0, W, H);
    }
    if (reduceMotion) return;
    if (fx.bands) {
      for (let k = 0; k < fx.bands; k++) {
        const cx = W * (.5 + .16 * Math.sin(t * .05 + k * 2.1)), cy = H * (.3 + k * .22);
        const g = c.createRadialGradient(cx, cy, 10, cx, cy, W * .6);
        if (phase === 'night') { g.addColorStop(0, 'rgba(150,170,205,.16)'); g.addColorStop(1, 'rgba(150,170,205,0)'); } else { g.addColorStop(0, 'rgba(236,241,243,.30)'); g.addColorStop(1, 'rgba(236,241,243,0)'); }
        c.save(); c.translate(0, cy); c.scale(1, .26); c.translate(0, -cy); c.fillStyle = g; c.fillRect(0, cy - W, W, W * 2); c.restore();
      }
    }
    const lowPower = window.innerWidth <= 760;
    if (fx.rain) {
      const n = Math.round(fx.rain * (lowPower ? .7 : 1));
      c.strokeStyle = phase === 'night' ? 'rgba(190,210,235,.42)' : 'rgba(235,242,248,.62)'; c.lineWidth = 1.1; c.beginPath();
      for (let i = 0; i < n; i++) {
        const p = SEEDS[i];
        const y0 = ((p.b + t * p.v * 1.15) % 1) * (H + 30) - 15;
        const x0 = ((p.a + (y0 / H) * fx.slant * .35) % 1) * (W + 40) - 20;
        c.moveTo(x0, y0); c.lineTo(x0 - fx.slant * p.l, y0 + p.l);
      }
      c.stroke();
    }
    if (fx.snow) {
      c.fillStyle = 'rgba(255,255,255,.88)';
      const n = Math.round(fx.snow * (lowPower ? .7 : 1));
      for (let i = 0; i < n; i++) {
        const p = SEEDS[i];
        const y0 = ((p.b + t * .035 * p.v) % 1) * (H + 20) - 10;
        const x0 = p.a * W + Math.sin(t * .7 + p.a * 20) * 14;
        c.beginPath(); c.arc(x0, y0, p.s, 0, Math.PI * 2); c.fill();
      }
    }
    if (fx.flash) {
      const now = performance.now() / 1000;
      if (!nextFlash) nextFlash = now + 6;
      if (now > nextFlash) { flashUntil = now + .12; nextFlash = now + 25 + Math.random() * 15; }
      if (now < flashUntil) { c.fillStyle = 'rgba(255,255,255,.25)'; c.fillRect(0, 0, W, H); }
    }
  }

  function drawScene(){
    if (!mapWrap) return;
    computeCamera();
    if (!W || !H) return;
    const nowMs = performance.now();
    const t = reduceMotion ? 0 : nowMs / 1000;
    ctx.setTransform(DPR,0,0,DPR,0,0);
    ctx.fillStyle = SKY[phase] || SKY.day; ctx.fillRect(0,0,W,H);
    const wc = ensureWorld(phase);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const dw = WW * scale, dh = 1000 * scale;
    if (prevWorld) {
      ctx.drawImage(prevWorld, 0, 0, prevWorld.width, prevWorld.height, ox, oy, dw, dh);
      const k = Math.min(1, (nowMs - fadeStart) / 1500);
      ctx.globalAlpha = k; ctx.drawImage(wc, 0, 0, wc.width, wc.height, ox, oy, dw, dh); ctx.globalAlpha = 1;
      if (k >= 1) prevWorld = null;
    } else {
      ctx.drawImage(wc, 0, 0, wc.width, wc.height, ox, oy, dw, dh);
    }
    ctx.save(); ctx.translate(ox + WOFF * scale, oy); ctx.scale(scale, scale); drawWorldFx(ctx, t); ctx.restore();
    drawScreenFx(ctx, t);

    // anchor rings at each landmark: ring colour = state
    AREAS.forEach((a,i)=>{
      const d = DIST[a.id] || DIST.relationships;
      const sx = ox + (d.ax + WOFF) * scale, sy = oy + d.ay * scale;
      const ring = ringColour(a);
      const isSel = (panelMode !== 'today' && i===selected) || i===hoverIdx;
      if (isSel) {
        const pulse = reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(nowMs / 420);
        const r = 18 + pulse * 4;
        const gr = ctx.createRadialGradient(sx,sy,2,sx,sy,r);
        gr.addColorStop(0, rgba('#E0A23E', .42)); gr.addColorStop(1, rgba('#E0A23E', 0));
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(sx,sy,r,0,Math.PI*2); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(sx,sy,7.5,0,Math.PI*2); ctx.fillStyle='rgba(255,253,248,.96)'; ctx.fill();
      ctx.lineWidth=2.5; ctx.strokeStyle=ring; ctx.stroke();
      ctx.beginPath(); ctx.arc(sx,sy,3.2,0,Math.PI*2); ctx.fillStyle=ring; ctx.fill();
    });
    syncPinPositions();
  }
  let lastFrame = 0;
  function animateScene(){
    if (reduceMotion) return;
    function tick(ts){
      requestAnimationFrame(tick);
      if (document.hidden) return;
      const heavy = !!(curFx && (curFx.rain || curFx.snow));
      const phone = window.innerWidth <= 760;
      const gap = heavy ? (phone ? 42 : 33) : (phone ? 66 : 50);
      if (ts - lastFrame < gap) return;
      lastFrame = ts; drawScene();
    }
    requestAnimationFrame(tick);
  }

  /* ---------- panel (five blocks) ---------- */
  const IS_PHONE = () => window.innerWidth <= 760;
  function cleanTask(s){ return String(s || '').trim(); }
  function stateChip(a){ const s = stateOf(a); const c = ringColour(a); return '<span class="chip" style="--tone:'+c+'"><i></i>'+esc(STATE[s].label)+'</span>'; }
  function primaryFocus(){
    const today = DATA.today || [];
    if (today.length) {
      const item = today[0];
      const idx = AREAS.findIndex(a => a.id === item.areaId);
      return { text:item.text, areaIdx: idx >= 0 ? idx : 0, rest: today.slice(1, 3), total: today.length };
    }
    return null;
  }
  function renderTodayPanel(){
    if (!AREAS.length) return;
    const now = new Date(); const p = londonParts(now);
    const f = primaryFocus();
    let html = '<button class="grab" type="button" id="grab" aria-label="Resize panel"><i></i></button>' + minBtn();
    html += '<div class="panel-head hide-peek"><div class="date-label"><span class="cal">▦</span>'+esc(p.weekday)+', '+p.day+' '+esc(p.month)+'</div>';
    html += '<button class="tiny-link" type="button" data-open-tab="today">Open day plan</button></div>';
    if (f) {
      const area = areaByIndex(f.areaIdx);
      const nm = area ? (area.short || area.name) : 'Today';
      html += '<p class="eyebrow">Today’s focus · '+f.total+' live '+(f.total === 1 ? 'priority' : 'priorities')+'</p>';
      html += '<h1 class="focus-title">'+esc(cleanTask(f.text))+'</h1>';
      html += '<div class="focus-context hide-peek">'+(area ? stateChip(area) : '')+'<span class="area-chip">'+esc(nm)+'</span></div>';
      const note = area && area.flag && area.flag !== area.status ? area.flag : '';
      if (note) html += '<p class="focus-note hide-peek">'+esc(note)+'</p>';
      html += '<button class="btn-primary" type="button" data-start-area="'+f.areaIdx+'"><span>Start in '+esc(nm)+'</span><span class="arr">→</span></button>';
      if (f.rest.length) {
        html += '<div class="hide-peek"><div class="section-title">Up next</div><div class="upnext">';
        for (const item of f.rest) {
          const idx = Math.max(0, AREAS.findIndex(a => a.id === item.areaId));
          const col = ringColour(areaByIndex(idx));
          html += '<button class="upnext-row" type="button" data-start-area="'+idx+'"><span class="rdot" style="background:'+col+'"></span><span class="un">'+esc(cleanTask(item.text))+'</span><span class="uarr">→</span></button>';
        }
        html += '</div></div>';
      }
    } else {
      html += '<p class="eyebrow">Today’s focus</p>';
      html += '<h1 class="focus-title">Nothing urgent.</h1>';
      html += '<p class="focus-note">Pick one thing and start small.</p>';
      html += '<button class="btn-primary" type="button" data-open-tab="areas"><span>Choose an area</span><span class="arr">→</span></button>';
    }
    html += '<div class="hide-peek"><div class="section-title">Districts</div><div class="area-list">';
    AREAS.forEach((a,i)=>{
      const col = ringColour(a);
      html += '<button class="area-row'+(i===selected && panelMode!=='today'?' active':'')+'" type="button" data-start-area="'+i+'"><span class="adot" style="background:'+col+'"></span><span class="aname">'+esc(a.name)+'</span>'+(badgeFor(a,now) ? '<span class="abadge">'+esc(badgeFor(a,now))+'</span>' : '')+'<span class="aarr">→</span></button>';
    });
    html += '</div></div>';
    panel.innerHTML = html;
    bindPanel();
  }
  function renderAreaPanel(idx){
    const a = areaByIndex(idx);
    if (!a) { renderTodayPanel(); return; }
    const now = new Date();
    let html = '<button class="grab" type="button" id="grab" aria-label="Resize panel"><i></i></button>' + minBtn();
    html += '<div class="back-row"><button class="back-btn" type="button" data-back-today>← Today’s focus</button><a class="tiny-link" href="'+esc(a.todosUrl || DATA.myTodosUrl || '#')+'" target="_blank" rel="noreferrer">My To-dos ↗</a></div>';
    html += '<p class="eyebrow">District '+String(idx+1).padStart(2,'0')+(badgeFor(a,now) ? ' · '+esc(badgeFor(a,now)) : '')+'</p>';
    html += '<h1 class="focus-title">'+esc(a.name || 'Area')+'</h1>';
    html += '<div class="focus-context">'+stateChip(a)+(a.status ? '<span>'+esc(a.status)+'</span>' : '')+'</div>';
    html += '<p class="focus-note"><b class="nx-l">Next:</b> '+esc(a.next || 'Nothing due')+'</p>';
    html += '<div class="hide-peek">';
    if (a.flag) html += '<div class="flag-box">'+esc(a.flag)+'</div>';
    const items = a.items || [];
    html += '<div class="section-title">Open items <span>'+items.length+' shown</span></div>';
    if (!items.length) html += '<div class="items-empty">No open items for this area.</div>';
    else { html += '<div class="items">'; for (const it of items.slice(0,4)) html += '<a class="item" href="'+esc(it.url || DATA.myTodosUrl || '#')+'" target="_blank" rel="noreferrer"><span class="it">'+esc(it.title)+'</span><span class="iarr">↗</span></a>'; html += '</div>'; }
    html += '<div class="section-title">All districts</div><div class="area-list">';
    AREAS.forEach((aa,i)=>{ html += '<button class="area-row'+(i===idx?' active':'')+'" type="button" data-start-area="'+i+'"><span class="adot" style="background:'+ringColour(aa)+'"></span><span class="aname">'+esc(aa.name)+'</span>'+(badgeFor(aa,now) ? '<span class="abadge">'+esc(badgeFor(aa,now))+'</span>' : '')+'<span class="aarr">→</span></button>'; });
    html += '</div></div>';
    panel.innerHTML = html;
    bindPanel();
  }
  function minBtn(){ const m = app.classList.contains('panel-min'); return '<button class="min-toggle" type="button" id="min-toggle" aria-expanded="'+(m ? 'false' : 'true')+'" aria-label="'+(m ? 'Expand panel' : 'Collapse panel')+'">'+(m ? '+' : '–')+'</button>'; }
  function setSnap(s){ app.dataset.snap = s; if (panelMode !== 'today' && IS_PHONE()) centerOn(selected); drawScene(); }
  function bindPanel(){
    panel.querySelectorAll('[data-open-tab]').forEach(b=>b.addEventListener('click', ()=>openSheet(b.dataset.openTab)));
    panel.querySelectorAll('[data-start-area]').forEach(b=>b.addEventListener('click', ()=>selectArea(Number(b.dataset.startArea))));
    panel.querySelectorAll('[data-back-today]').forEach(b=>b.addEventListener('click', goTodayPanel));
    const mt = panel.querySelector('#min-toggle');
    if (mt) mt.addEventListener('click', ()=>{ const m = app.classList.toggle('panel-min'); mt.textContent = m ? '+' : '–'; mt.setAttribute('aria-expanded', m ? 'false' : 'true'); mt.setAttribute('aria-label', m ? 'Expand panel' : 'Collapse panel'); });
    const g = panel.querySelector('#grab');
    if (g) {
      let sy = null, moved = false;
      g.addEventListener('pointerdown', e=>{ sy = e.clientY; moved = false; try{g.setPointerCapture(e.pointerId);}catch(_){} });
      g.addEventListener('pointermove', e=>{ if (sy == null) return; const dy = e.clientY - sy; if (Math.abs(dy) > 24) { moved = true; const order = ['peek','half','full']; let i = order.indexOf(app.dataset.snap); i = dy < 0 ? Math.min(2, i + 1) : Math.max(0, i - 1); sy = e.clientY; setSnap(order[i]); } });
      g.addEventListener('pointerup', ()=>{ if (sy != null && !moved) { const order = ['peek','half','full']; setSnap(order[(order.indexOf(app.dataset.snap) + 1) % 3]); } sy = null; });
    }
  }
  function selectArea(i){
    if (!AREAS.length) return;
    selected = ((i % AREAS.length) + AREAS.length) % AREAS.length;
    panelMode = 'area';
    if (activeTab !== 'city') closeSheet();
    if (IS_PHONE()) { app.dataset.snap = 'half'; zoom = 1.5; }
    renderAreaPanel(selected);
    if (IS_PHONE()) centerOn(selected);
    updatePinBadges();
    drawScene();
  }
  function goTodayPanel(){
    panelMode = 'today'; selected = Math.max(0, AREAS.findIndex(a=>a.focus)); if (selected < 0) selected = 0;
    if (IS_PHONE()) { app.dataset.snap = 'peek'; zoom = 1; panX = 0; panY = 0; }
    renderTodayPanel(); updatePinBadges(); if (IS_PHONE()) centerOn(selected); drawScene();
  }

  /* ---------- sheets ---------- */
  const TABS = ['city','today','week','areas','playbook'];
  const AREA_SUB = {venture:'Build, plan and the next step.', relationships:'People and place.', family:'Time together and getting away.', money:'Bills, forms and decisions.', health:'Move, rest and check-ups.', learning:'Skills, reading and reviews.'};
  function openSheet(tab){
    activeTab = tab;
    document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active', b.dataset.tab===tab));
    if (tab === 'city') { closeSheet(); return; }
    sheetBackdrop.classList.add('open');
    sheetBackdrop.setAttribute('aria-hidden','false');
    if (tab === 'today') renderTodaySheet();
    else if (tab === 'week') renderWeekSheet();
    else if (tab === 'areas') renderAreasSheet();
    else renderPlaybookSheet();
  }
  function closeSheet(){
    activeTab = 'city';
    document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('active', b.dataset.tab==='city'));
    sheetBackdrop.classList.remove('open');
    sheetBackdrop.setAttribute('aria-hidden','true');
  }
  function wireSheet(){
    sheetContent.querySelectorAll('[data-sheet-area]').forEach(b=>b.addEventListener('click', ()=>{ closeSheet(); selectArea(Number(b.dataset.sheetArea)); }));
  }
  function renderTodaySheet(){
    sheetTitle.textContent = 'Today at a glance';
    const now = new Date(); const p = londonParts(now);
    sheetSub.textContent = p.weekday + ', ' + p.day + ' ' + p.month;
    let html = '';
    const events = (DATA.events || []).filter(ev => !ev.allDay && londonDayKey(ev.start) === londonDayKey(now)).sort((a,b)=> new Date(a.start)-new Date(b.start));
    html += '<div class="sheet-section"><h3>Today’s calendar</h3><div class="sheet-list">';
    if (!events.length) html += '<div class="items-empty">No timed events today.</div>';
    else for (const ev of events) html += '<div class="sheet-row"><span class="sdot" style="background:var(--slate)"></span><span style="flex:1"><b style="font-size:12px">'+esc(ev.title)+'</b><span class="smeta">'+esc(londonTime(new Date(ev.start)))+' – '+esc(londonTime(new Date(ev.end||ev.start)))+'</span></span></div>';
    html += '</div></div>';
    html += '<div class="sheet-section"><h3>Priorities</h3><div class="sheet-list">';
    const today = DATA.today || [];
    if (!today.length) html += '<div class="items-empty">Nothing urgent. Pick one thing and start small.</div>';
    else today.forEach(item=>{ const idx = Math.max(0, AREAS.findIndex(a=>a.id===item.areaId)); html += '<div class="sheet-row"><span class="sdot" style="background:'+ringColour(areaByIndex(idx))+'"></span><button type="button" data-sheet-area="'+idx+'">'+esc(item.text)+'</button></div>'; });
    html += '</div></div>';
    html += '<div class="sheet-section"><h3>Next action by area</h3><div class="sheet-list">';
    AREAS.forEach((a,i)=>{ html += '<div class="sheet-row"><span class="sdot" style="background:'+ringColour(a)+'"></span><button type="button" data-sheet-area="'+i+'"><b>'+esc(a.short||a.name)+'</b><span class="smeta">'+esc(a.next||'Nothing due')+'</span></button><span class="sdate">'+esc(badgeFor(a,now)||'')+'</span></div>'; });
    html += '</div></div>';
    const qv = DATA.quickVotes || {};
    html += '<div class="sheet-links"><a href="'+esc(DATA.myTodosUrl || '#')+'" target="_blank" rel="noreferrer">My To-dos ↗</a>'+(qv.count>0 ? '<a href="'+esc(qv.url||'#')+'" target="_blank" rel="noreferrer">Quick votes · '+qv.count+' ↗</a>' : '')+'<button type="button" data-add-now><span class="plus">+</span> Add task</button></div>';
    sheetContent.innerHTML = html; wireSheet();
    const add = sheetContent.querySelector('[data-add-now]'); if (add) add.addEventListener('click', ()=>{ closeSheet(); openCapture('add'); });
  }
  function windowLabel(){
    const d = Number(DATA.eventsWindowDays) || 2;
    return d <= 2 ? 'next 48 hours' : 'next ' + d + ' days';
  }
  function renderWeekSheet(){
    sheetTitle.textContent = 'Week ahead';
    const days = Number(DATA.eventsWindowDays) || 2;
    sheetSub.textContent = 'Calendar for the ' + windowLabel() + ', plus your milestones';
    const now = new Date();
    const horizon = new Date(now.getTime() + days * 86400000);
    const events = (DATA.events || []).filter(ev => { const s = parseDate(ev.start); return s && s >= new Date(now.getTime() - 3600e3) && s <= horizon; }).sort((a,b)=> new Date(a.start)-new Date(b.start));
    let html = '<div class="sheet-section"><h3>Calendar · '+esc(windowLabel())+'</h3><div class="sheet-list">';
    if (!events.length) html += '<div class="items-empty">No events in the '+esc(windowLabel())+'.</div>';
    else events.forEach(ev=>{ const d = parseDate(ev.start); html += '<div class="sheet-row"><span class="sdot" style="background:var(--slate)"></span><span style="flex:1"><b style="font-size:12px">'+esc(ev.title)+'</b><span class="smeta">'+esc(londonTime(d,{weekday:'short',day:'numeric',month:'short'}))+(ev.allDay ? ' · all day' : ' · '+esc(londonTime(d)))+'</span></span></div>'; });
    html += '</div></div>';
    html += '<div class="sheet-section"><h3>Milestones and countdowns</h3><div class="sheet-list">';
    const ms = [];
    AREAS.forEach((a,i)=>{ if (a.countdown) { const d = parseDate(a.countdown.date); ms.push({area:a, idx:i, countdown:a.countdown, when:d ? d.getTime() : 9e15, text:milestoneDate(a.countdown)}); } });
    ms.sort((a,b)=>a.when-b.when);
    if (!ms.length) html += '<div class="items-empty">No milestones set.</div>';
    ms.forEach(m=>{ const label = m.countdown.label || m.area.short || m.area.name; html += '<div class="sheet-row"><span class="sdot" style="background:'+ringColour(m.area)+'"></span><button type="button" data-sheet-area="'+m.idx+'"><b>'+esc(label)+' · '+esc(m.area.short || m.area.name)+'</b><span class="smeta">'+esc(m.text || badgeFor(m.area,now))+'</span></button><span class="sdate">'+esc(badgeFor(m.area,now))+'</span></div>'; });
    html += '</div></div>';
    sheetContent.innerHTML = html; wireSheet();
  }
  function renderAreasSheet(){
    sheetTitle.textContent = 'Areas';
    sheetSub.textContent = 'Six districts. Tap one to open it in the city.';
    let html = '<div class="area-cards">';
    AREAS.forEach((a,i)=>{
      const n = (a.items || []).length;
      html += '<button class="area-card" type="button" data-sheet-area="'+i+'"><h4>'+esc(a.name)+'</h4><p>'+esc(AREA_SUB[a.id] || '')+'</p>'+stateChip(a)+(n ? '<span class="chip" style="margin-left:5px">'+n+' open</span>' : '')+'<div class="nx"><b>Next</b>'+esc(a.next || 'Nothing due')+'</div></button>';
    });
    html += '</div>';
    sheetContent.innerHTML = html; wireSheet();
  }
  function renderPlaybookSheet(){
    sheetTitle.textContent = 'Playbook';
    sheetSub.textContent = 'How this page works';
    let html = '<div class="sheet-section"><h3>Find your way</h3><div class="guide-grid">';
    html += '<div class="guide-card"><b>Tap a district</b><span>Pick a numbered pin to see that area’s next action and open items.</span></div>';
    html += '<div class="guide-card"><b>Today’s focus</b><span>The panel shows the first live priority, with up to two more under Up next.</span></div>';
    html += '<div class="guide-card"><b>Quick capture</b><span>In your OpenBot dashboard, Add task, Log result and Ask fill the Ask bar for you. Press Send there; nothing is sent until you do. On the published link or a phone browser there is no Ask bar, so they copy your words instead. Paste them into OpenBot chat.</span></div>';
    html += '<div class="guide-card"><b>Move around</b><span>Drag the city, use + and − to zoom, or ⌂ to recentre. Arrow keys switch district.</span></div>';
    html += '<div class="guide-card"><b>Sky and weather</b><span>Day, dusk and night follow London sunrise and sunset. The weather is London’s current weather, and cloud, fog, rain or snow can show together. Dark mode only changes the page colours; it follows your device until you choose. Where the dashboard blocks storage, your choice lasts until the page reloads. Preview tries other skies and weather mixes for this visit only.</span></div>';
    html += '</div></div>';
    html += '<div class="sheet-section"><h3>Pin colours</h3>';
    html += '<div class="legend-row"><i style="background:'+STATE.attention.ring+'"></i><span><b class="lg">Brass</b> · needs you today</span></div>';
    html += '<div class="legend-row"><i style="background:'+STATE.overdue.ring+'"></i><span><b class="lg">Red</b> · overdue</span></div>';
    html += '<div class="legend-row"><i style="background:'+STATE.steady.ring+'"></i><span><b class="lg">Slate</b> · steady</span></div></div>';
    const g = DATA.generatedAt ? new Date(DATA.generatedAt) : null;
    html += '<div class="sheet-section"><h3>Freshness</h3><div class="guide-card"><b>Refreshes about every 30 minutes</b><span>Last update: '+esc(g && !isNaN(g) ? londonTime(g,{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}) : 'unknown')+'.</span></div><div class="sheet-links"><a href="'+esc(DATA.myTodosUrl || '#')+'" target="_blank" rel="noreferrer">My To-dos ↗</a>'+(DATA.quickVotes&&DATA.quickVotes.count>0?'<a href="'+esc(DATA.quickVotes.url||'#')+'" target="_blank" rel="noreferrer">Quick votes · '+DATA.quickVotes.count+' ↗</a>':'')+'</div></div>';
    sheetContent.innerHTML = html;
  }

  /* ---------- quick capture: fills the Ask bar (dashboard) or copies (published link / phone) ---------- */
  const capPop = document.getElementById('capture-pop');
  const capInput = document.getElementById('cap-input');
  const capNote = document.getElementById('cap-note');
  const capLabel = document.getElementById('cap-label');
  const capCopy = document.getElementById('cap-copy');
  const capToast = document.getElementById('cap-toast');
  const capSubmit = document.querySelector('#cap-form button[type="submit"]');
  const CAP = {add:{label:'Add task', prefix:'Add to My To-dos: ', ph:'What needs doing?'}, log:{label:'Log result', prefix:'Log result: ', ph:'What happened?'}, ask:{label:'Ask', prefix:'', ph:'Ask anything'}};
  let capMode = 'add', capBusy = false, capToastTimer = 0, capCopyTimer = 0;
  const CAP_IDLE = 'Type it here. In your dashboard it fills the Ask bar and you press Send.';
  function capSetNote(kind, msg){ capNote.className = 'capture-note' + (kind ? ' ' + kind : ''); capNote.textContent = msg; }
  function capShowCopy(on){ capCopy.hidden = !on; capCopy.textContent = 'Copy'; clearTimeout(capCopyTimer); }
  function capFail(msg){ capSetNote('warn', msg); capShowCopy(true); }
  function capSay(msg){
    capToast.textContent = msg; capToast.classList.add('show');
    clearTimeout(capToastTimer); capToastTimer = setTimeout(()=>capToast.classList.remove('show'), 5000);
  }
  function capLegacyCopy(t){
    const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta); ta.select(); try{ ta.setSelectionRange(0, t.length); }catch(_){}
    let ok = false; try{ ok = document.execCommand('copy'); }catch(_){}
    document.body.removeChild(ta); return ok;
  }
  function capCopyText(t){
    return new Promise(res=>{
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try { navigator.clipboard.writeText(t).then(()=>res(true), ()=>res(capLegacyCopy(t))); return; } catch(_){}
      }
      res(capLegacyCopy(t));
    });
  }
  function openCapture(mode){
    if (activeTab !== 'city') closeSheet();
    capToast.classList.remove('show');
    if (capPop.classList.contains('open') && capMode === mode) { capPop.classList.remove('open'); return; }
    capMode = mode;
    capLabel.textContent = CAP[mode].label; capInput.placeholder = CAP[mode].ph;
    capSetNote('', CAP_IDLE); capShowCopy(false);
    capPop.classList.add('open');
    setTimeout(()=>capInput.focus(), 40);
  }
  document.getElementById('cap-form').addEventListener('submit', e=>{
    e.preventDefault();
    if (capBusy) return;
    const text = (capInput.value || '').trim();
    if (!text) { capInput.focus(); return; }
    const msg = CAP[capMode].prefix + text;
    const api = window.openbotPage;
    if (!api || typeof api.sendMessage !== 'function') { capFail('This published link is view-only. Copy and paste into OpenBot chat.'); return; }
    let p;
    try { p = api.sendMessage(msg); } catch(_) { capFail('Could not stage in Ask. Copy and paste into OpenBot chat.'); return; }
    capBusy = true; if (capSubmit) capSubmit.disabled = true;
    Promise.resolve(p).then(()=>{
      capInput.value = ''; capShowCopy(false); capSetNote('', CAP_IDLE);
      capPop.classList.remove('open');
      capSay('Ready in Ask below. Press Send there.');
    }, ()=>{
      capFail('Could not stage in Ask. Copy and paste into OpenBot chat.');
    }).then(()=>{ capBusy = false; if (capSubmit) capSubmit.disabled = false; });
  });
  capCopy.addEventListener('click', ()=>{
    const text = (capInput.value || '').trim();
    if (!text) { capInput.focus(); return; }
    capCopyText(CAP[capMode].prefix + text).then(ok=>{
      if (ok) {
        capSetNote('ok', 'Copied. Paste it into OpenBot chat.'); capCopy.textContent = 'Copied';
        clearTimeout(capCopyTimer); capCopyTimer = setTimeout(()=>{ capCopy.textContent = 'Copy'; }, 2500);
      } else {
        capSetNote('warn', 'Could not copy. Select the text in the box, copy it by hand and paste into OpenBot chat.'); capInput.focus(); capInput.select();
      }
    });
  });
  document.querySelectorAll('[data-cap]').forEach(b=>b.addEventListener('click', ()=>openCapture(b.dataset.cap)));

  /* ---------- controls, keyboard, drag ---------- */
  function setZoom(next){ zoom = Math.max(0.9, Math.min(1.9, next)); clampPan(); drawScene(); }
  document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click', ()=>openSheet(b.dataset.tab)));
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  sheetBackdrop.addEventListener('click', e=>{ if (e.target === sheetBackdrop) closeSheet(); });
  const controlsEl = document.getElementById('controls');
  const pvToggle = document.getElementById('preview-toggle');
  pvToggle.addEventListener('click', ()=>{ const o = controlsEl.classList.toggle('open'); pvToggle.setAttribute('aria-expanded', o ? 'true' : 'false'); });
  function syncPreviewChips(){
    document.querySelectorAll('#pv-time .phase-btn').forEach(x=>{ const on = x.dataset.time === tpv; x.classList.toggle('active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    document.querySelectorAll('#pv-wx .phase-btn').forEach(x=>{
      const k = x.dataset.wx;
      const on = k === 'live' ? !wxMan : (k === 'clear' ? (wxMan && !wxSet.size) : wxSet.has(k));
      x.classList.toggle('active', on); x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  document.querySelectorAll('#pv-time .phase-btn').forEach(b=>b.addEventListener('click', ()=>{
    tpv = b.dataset.time; syncPreviewChips(); applyEnv(true); drawScene();
  }));
  document.querySelectorAll('#pv-wx .phase-btn').forEach(b=>b.addEventListener('click', ()=>{
    const k = b.dataset.wx;
    if (k === 'live') { wxMan = false; wxSet.clear(); }
    else if (k === 'clear') { wxMan = true; wxSet.clear(); }
    else {
      wxMan = true;
      if (wxSet.has(k)) { wxSet.delete(k); if (k === 'rain') wxSet.delete('thunder'); }
      else {
        wxSet.add(k);
        if (k === 'rain') wxSet.delete('snow');
        if (k === 'snow') { wxSet.delete('rain'); wxSet.delete('thunder'); }
        if (k === 'thunder') { wxSet.add('rain'); wxSet.delete('snow'); }
      }
    }
    syncPreviewChips(); applyEnv(true); drawScene();
  }));
  document.getElementById('theme-toggle').addEventListener('click', ()=>{
    pref = isDark() ? 'light' : 'dark'; saveTheme(pref); paintTheme(); openThemeCard();
  });
  document.getElementById('tc-reset').addEventListener('click', ()=>{
    pref = 'system'; saveTheme('system'); paintTheme(); openThemeCard();   /* shows the 'Following your device' hint for a few seconds as confirmation */
    const t = document.getElementById('theme-toggle'); if (t) t.focus();
  });
  document.addEventListener('pointerdown', e=>{ const c = document.getElementById('theme-card'); if (c && !c.hidden && !c.contains(e.target) && !(e.target.closest && e.target.closest('#theme-toggle'))) closeThemeCard(); });
  document.addEventListener('keydown', e=>{ if (e.key === 'Escape') closeThemeCard(); });
  window.addEventListener('resize', ()=>{ const c = document.getElementById('theme-card'); if (c && !c.hidden) placeThemeCard(); });
  document.getElementById('zoom-in').addEventListener('click', ()=>setZoom(zoom + 0.15));
  document.getElementById('zoom-out').addEventListener('click', ()=>setZoom(zoom - 0.15));
  document.getElementById('zoom-reset').addEventListener('click', ()=>{ zoom=1; panX=0; panY=0; clampPan(); drawScene(); });
  window.addEventListener('keydown', e=>{
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) { if (e.key === 'Escape') { e.target.blur(); capPop.classList.remove('open'); } return; }
    if (e.key === 'Escape') { if (capPop.classList.contains('open')) capPop.classList.remove('open'); else if (sheetBackdrop.classList.contains('open')) closeSheet(); else if (panelMode !== 'today') goTodayPanel(); }
    if (e.key === 'ArrowRight') selectArea(selected + 1);
    if (e.key === 'ArrowLeft') selectArea(selected - 1);
  });
  let dragging=false, lastX=0, lastY=0;
  canvas.addEventListener('pointerdown', e=>{ dragging=true; lastX=e.clientX; lastY=e.clientY; canvas.classList.add('dragging'); try{canvas.setPointerCapture(e.pointerId);}catch(_){} });
  canvas.addEventListener('pointermove', e=>{ if (!dragging) return; panX += e.clientX - lastX; panY += e.clientY - lastY; lastX=e.clientX; lastY=e.clientY; clampPan(); drawScene(); });
  function endDrag(e){ if(!dragging) return; dragging=false; canvas.classList.remove('dragging'); try{canvas.releasePointerCapture(e.pointerId);}catch(_){} }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', e=>{ if (!e.ctrlKey && Math.abs(e.deltaY) < 4) return; e.preventDefault(); setZoom(zoom + (e.deltaY < 0 ? 0.08 : -0.08)); }, {passive:false});

  /* ---------- full-frame sizing ---------- */
  function setVh(){
    const vv = window.visualViewport;
    const h = Math.max(360, Math.round((vv && vv.height) || window.innerHeight || 600));
    document.documentElement.style.setProperty('--vh', h + 'px');
  }

  /* ---------- init ---------- */
  function init(){
    try { sysMq = window.matchMedia('(prefers-color-scheme: dark)'); } catch (_) { sysMq = null; }
    persistOK = canPersist();
    pref = readTheme(); paintTheme();
    try { window.addEventListener('message', ev=>{ if (ev.source !== window.parent) return; const t = hostThemeFrom(ev.data); if (!t) return; hostTheme = t; if (pref === 'system') paintTheme(); }); } catch (_) {}
    try { if (sysMq) { const onSys = ()=>{ if (pref === 'system') paintTheme(); }; if (sysMq.addEventListener) sysMq.addEventListener('change', onSys); else if (sysMq.addListener) sysMq.addListener(onSys); } } catch (_) {}
    /* Phone: the Dark button sits before the weather chip. Move it in the DOM too, so reading and focus order match what is on screen. */
    try {
      const mq = window.matchMedia('(max-width:760px)');
      const placeToggle = ()=>{
        const t = document.getElementById('theme-toggle'), w = document.getElementById('weather'), r = document.getElementById('ready');
        if (!t || !w || !r) return;
        if (mq.matches) { if (t.nextElementSibling !== w) w.parentNode.insertBefore(t, w); }
        else if (t.previousElementSibling !== r) { r.parentNode.insertBefore(t, r.nextSibling); }
        const tc = document.getElementById('theme-card'); if (tc && t.nextElementSibling !== tc) t.parentNode.insertBefore(tc, t.nextSibling);
      };
      placeToggle();
      if (mq.addEventListener) mq.addEventListener('change', placeToggle); else if (mq.addListener) mq.addListener(placeToggle);
    } catch (_) {}
    app.classList.add('boot'); requestAnimationFrame(()=>requestAnimationFrame(()=>app.classList.remove('boot')));
    setVh();
    if (window.innerWidth > 760 && window.innerWidth <= 1180) app.classList.add('panel-min');
    WS = pickWS();
    clockTick();
    buildPins();
    renderTodayPanel();
    applyEnv(true);
    computeCamera();
    if (IS_PHONE()) { zoom = 1; centerOn(selected); }
    drawScene();
    renderFreshness();
    setInterval(()=>{ clockTick(); renderFreshness(); }, 1000);
    setInterval(()=>{ applyEnv(false); }, 20000);
    const relayout = ()=>{ setVh(); const w = pickWS(); if (w !== WS) { WS = w; worldCanvas = null; } clampPan(); computeCamera(); drawScene(); };
    if ('ResizeObserver' in window) new ResizeObserver(relayout).observe(mapWrap);
    window.addEventListener('resize', relayout);
    window.addEventListener('orientationchange', ()=>setTimeout(relayout, 120));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', relayout);
    animateScene();
  }
  init();
})();
