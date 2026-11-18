'use strict';

const FACTORS = [
  { key: 'rizz', name: 'Rizz', desc: 'Charm that hits different' },
  { key: 'drip', name: 'Drip', desc: 'Fits that always eat' },
  { key: 'humor', name: 'Banter', desc: 'Has the group chat crying' },
  { key: 'loyalty', name: 'Real One', desc: 'Day one, shows up fr' },
  { key: 'brains', name: 'Big Brain', desc: 'Lowkey a genius' },
  { key: 'vibes', name: 'Vibe Check', desc: 'Immaculate energy' },
];
const RING_LENGTH = 326.73; // circumference of the score ring (r = 52)
const PUBLIC_CODE = 'EVERYONE'; // the open board on the landing page
const LIST_LIMIT = 100; // rows shown before you need to search

const app = document.getElementById('app');
const state = { code: null, group: null, modal: null, timer: null, animate: false };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isPublic = () => state.code === PUBLIC_CODE;

// --- helpers ---------------------------------------------------------------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode */ } },
};
const tokenKey = (code) => `aura-token:${code}`;

// Squads this device has joined, so the dashboard can link back to them.
function mySquads() {
  try {
    const list = JSON.parse(store.get('aura-squads') || '[]');
    return Array.isArray(list) ? list.filter((s) => s && typeof s.code === 'string' && typeof s.name === 'string') : [];
  } catch { return []; }
}
function rememberSquad(code, name) {
  if (code === PUBLIC_CODE) return;
  const list = mySquads().filter((s) => s.code !== code);
  list.unshift({ code, name });
  store.set('aura-squads', JSON.stringify(list.slice(0, 20)));
}

// One random secret per browser ties this person's names on different boards
// together, so the open board can show a single universal score.
function personKey() {
  let key = store.get('aura-person');
  if (!key) {
    const part = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
    key = `${part()}${part()}`;
    store.set('aura-person', key);
  }
  return key;
}
async function linkBoards() {
  const tokens = [PUBLIC_CODE, ...mySquads().map((s) => s.code)].map((code) => store.get(tokenKey(code))).filter(Boolean);
  if (!tokens.length) return;
  try { await rpc('aura_link', { p_person: personKey(), p_tokens: tokens.slice(0, 30) }); } catch { /* scores just stay per board */ }
}

// Member count and this person's score in each of their squads, shown on the dashboard.
const squadInfo = {};
async function loadSquadInfo() {
  const results = await Promise.all(mySquads().map(async (s) => {
    const token = store.get(tokenKey(s.code));
    if (!token) return false;
    try {
      const g = await rpc('aura_group', { p_code: s.code, p_token: token });
      const mine = g.members.find((m) => m.id === g.me);
      squadInfo[s.code] = { members: g.members.length, score: mine ? mine.score : null };
      return true;
    } catch { return false; }
  }));
  // Fill the numbers in, unless someone is rating or typing right now.
  if (results.some(Boolean) && state.code === PUBLIC_CODE && state.group && !state.modal
    && document.activeElement?.tagName !== 'INPUT') render();
}

// The database lives in Supabase; the site only calls the aura_* functions there.
const { url: SUPABASE_URL, key: SUPABASE_KEY } = window.AURA_CONFIG || {};
const myToken = () => (state.code && store.get(tokenKey(state.code))) || null;

async function rpc(fn, args) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      body: JSON.stringify(args),
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Messages we raise ourselves come back with code P0001; anything else is a real fault.
    const ours = data && data.code === 'P0001' && data.message;
    throw Object.assign(new Error(ours || 'Something went wrong. Try again in a moment.'), { status: res.status });
  }
  return data;
}

// Anonymous usage counts for the admin page: site opens and share taps.
function visitorId() {
  let id = store.get('aura-visitor');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : `v-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
    store.set('aura-visitor', id);
  }
  return id;
}
function track(event, kind) {
  rpc('aura_track', { p_visitor: visitorId(), p_event: event, p_kind: kind || null, p_code: state.code, p_token: myToken() }).catch(() => {});
}

let toastTimer;
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function tier(score) {
  if (score == null) return 'Unrated';
  if (score >= 900) return 'Infinite Aura';
  if (score >= 800) return 'Main Character';
  if (score >= 700) return 'Certified Sigma';
  if (score >= 550) return 'Lowkey Slaying';
  return 'Still Aura Farming';
}

function initials(name) {
  const words = name.trim().split(/\s+/);
  const letters = words.length > 1 ? [words[0], words[1]].map((w) => Array.from(w)[0]) : Array.from(words[0]).slice(0, 2);
  return letters.join('').toUpperCase();
}

const brand = () => h('a', { class: 'brand', href: '/', onclick: (e) => { e.preventDefault(); go('/'); } },
  h('span', { class: 'dot' }), h('b', null, 'aura'), 'check');

// Link to the current board; with rateId it opens straight on rating that person.
function boardUrl(rateId) {
  const path = isPublic() ? '/' : `/g/${state.code}`;
  return `${location.origin}${path}${rateId ? `?rate=${rateId}` : ''}`;
}

async function share(text, url, kind) {
  track('share', kind);
  if (navigator.share) {
    try { await navigator.share({ title: 'Aura Check', text, url }); return; } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Link copied. Drop it in the group chat.');
  } catch {
    window.prompt('Copy this link:', url);
  }
}

const waLink = (text, url) => `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`;

function form(onSubmit, ...children) {
  const error = h('div', { class: 'error' });
  const el = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const button = el.querySelector('button[type=submit]');
      button.disabled = true;
      error.textContent = '';
      try { await onSubmit(new FormData(el)); } catch (err) { error.textContent = err.message; }
      button.disabled = false;
    },
  }, ...children, error);
  return el;
}

const nameInput = (id) => h('input', {
  type: 'text', id, name: 'name', maxlength: 24, required: true, value: store.get('aura-name') || '',
  placeholder: isPublic() ? 'Name people know you by' : 'What your friends call you', autocomplete: 'nickname',
});

// --- board pieces (shared by the public board and squads) -------------------
function podium(ranked) {
  const slot = (m, cls, place) => h('div', { class: `pod ${cls}${m ? '' : ' empty'}` },
    h('div', { class: 'avatar' }, m ? initials(m.name) : '?'),
    h('div', { class: 'pname' }, m ? m.name : 'Open spot'),
    h('div', { class: 'pscore' }, m ? m.score : '—'),
    h('div', { class: 'step' }, place));
  return h('div', { class: 'podium' },
    slot(ranked[1], 'second', 2), slot(ranked[0], 'first', 1), slot(ranked[2], 'third', 3));
}

function scoreRing(score) {
  const offset = score == null ? RING_LENGTH : RING_LENGTH * (1 - score / 1000);
  const svgEl = (tag, attrs) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  const svg = svgEl('svg', { viewBox: '0 0 120 120', 'aria-hidden': 'true' });
  svg.append(
    svgEl('circle', { class: 'ring-track', cx: 60, cy: 60, r: 52 }),
    svgEl('circle', { class: 'ring-fill', cx: 60, cy: 60, r: 52, 'stroke-dasharray': RING_LENGTH, 'stroke-dashoffset': offset.toFixed(2) }));
  return h('div', { class: 'ring' }, svg, h('div', { class: 'ring-num' }, score ?? '—'));
}

function applyFilter() {
  const input = document.getElementById('filter');
  const query = (input ? input.value : '').trim().toLowerCase();
  let shown = 0;
  for (const li of app.querySelectorAll('.list li')) {
    const match = !query || li.dataset.name.includes(query);
    li.hidden = !(match && shown < LIST_LIMIT);
    if (match) shown += 1;
  }
  const empty = document.getElementById('no-match');
  if (empty) empty.hidden = shown > 0;
}

function boardSections() {
  const g = state.group;
  const me = g.members.find((m) => m.id === g.me);
  const ranked = g.members.filter((m) => m.score != null);
  const wantRate = Number(new URLSearchParams(location.search).get('rate'));
  const inviter = g.members.find((m) => m.id === wantRate);
  const open = isPublic();
  const sections = [];

  if (!me) {
    sections.push(h('section', { class: 'card accent' },
      h('h2', null, inviter ? `${inviter.name} wants an aura check` : open ? 'Get on the board' : 'Pull up to this squad'),
      h('p', { class: 'sub' }, open
        ? 'Drop your name to rate anyone here and get your own aura score.'
        : 'Drop your name to rate the squad and get your own aura score.'),
      form(async (data) => {
        const res = await rpc('aura_join', { p_code: g.code, p_name: data.get('name') });
        store.set(tokenKey(g.code), res.token);
        store.set('aura-name', res.member.name);
        rememberSquad(g.code, g.name);
        await linkBoards();
        await refresh();
        const target = state.group.members.find((m) => m.id === wantRate);
        if (target) openRate(target);
      },
      h('label', { for: 'joinName' }, 'Your name'),
      nameInput('joinName'),
      h('button', { class: 'btn block', type: 'submit' }, inviter ? 'Join and rate' : "I'm in"))));
  }

  // Scores between people only show on the open board. In a squad you only see your own.
  if (open) {
    sections.push(h('section', { class: 'card' },
      h('h2', null, 'Top 3 aura farmers'),
      h('p', { class: 'sub' }, !ranked.length ? 'No ratings yet. Be the first to rate someone.'
        : 'Universal aura, out of everyone on Aura Check. They ate.'),
      podium(ranked)));
  }

  if (me) {
    const text = 'Aura check. Rate me, be real, no glazing.';
    const url = boardUrl(me.id);
    sections.push(h('section', { class: 'card my-aura' },
      h('p', { class: 'eyebrow' }, open ? 'Your universal aura' : 'Your aura · this squad'),
      scoreRing(me.score),
      h('div', { class: 'tier' }, me.score == null ? 'No ratings yet. Go farm some aura.' : tier(me.score)),
      me.score != null && h('p', { class: 'sub' }, open
        ? `Rank ${ranked.indexOf(me) + 1} of ${ranked.length} · ${me.count} ${me.count === 1 ? 'rating' : 'ratings'} from all your boards`
        : `Rated by ${me.count} ${me.count === 1 ? 'person' : 'people'} here · only you can see this`),
      me.score != null && h('div', { class: 'bars' }, FACTORS.map((f) => h('div', { class: 'bar-row' },
        h('span', null, f.name),
        h('div', { class: 'bar' }, h('i', { style: `width:${me.factors[f.key] * 10}%` })),
        h('span', { class: 'v' }, me.factors[f.key].toFixed(1))))),
      h('div', { class: 'row', style: 'margin-top:20px' },
        h('button', { class: 'btn', onclick: () => share(text, url, 'personal') }, 'Get my aura checked'),
        h('a', { class: 'btn ghost', href: waLink(text, url), target: '_blank', rel: 'noopener', onclick: () => track('share', 'whatsapp') }, 'WhatsApp'))));
  }

  const big = g.members.length > 8;
  sections.push(h('section', { class: 'card' },
    h('h2', null, open ? 'Rate anyone' : 'Rate the squad'),
    h('p', { class: 'sub' }, !me ? 'Join to start rating.'
      : open ? 'Everyone on Aura Check. Tap Rate on anybody. It stays anonymous, fr.'
        : 'Tap Rate to drop your rating. It stays anonymous, and scores here stay private.'),
    big && h('input', { type: 'text', id: 'filter', class: 'filter', placeholder: 'Search a name', autocomplete: 'off', 'aria-label': 'Search a name', oninput: applyFilter }),
    h('ul', { class: 'list' }, g.members.map((m, i) => {
      const rankNo = ranked.indexOf(m);
      const rated = Boolean(g.myRatings[m.id]);
      return h('li', { class: m.id === g.me ? 'is-me' : null, style: `--i:${Math.min(i, 12)}`, 'data-name': m.name.toLowerCase() },
        open && h('span', { class: `rank${rankNo >= 0 && rankNo < 3 ? ' top' : ''}` }, rankNo < 0 ? '–' : String(rankNo + 1).padStart(2, '0')),
        h('span', { class: 'avatar-sm' }, initials(m.name)),
        h('div', { class: 'who' },
          h('div', { class: 'name' }, m.name, m.id === g.me && h('span', { class: 'you-tag' }, 'You')),
          (open || m.id === g.me) && h('div', { class: 'meta' }, m.count ? `${tier(m.score)} · ${m.count} ${m.count === 1 ? 'rating' : 'ratings'}` : 'Not rated yet')),
        (open || m.id === g.me) && h('span', { class: `score${m.score == null ? ' none' : ''}` }, m.score ?? '—'),
        me && m.id !== g.me && h('button', { class: `btn small${rated ? ' ghost' : ''}`, onclick: () => openRate(m) }, rated ? 'Edit' : 'Rate'));
    })),
    h('p', { class: 'sub center', id: 'no-match', hidden: true }, 'Nobody by that name yet.'),
    g.members.length > LIST_LIMIT && h('p', { class: 'sub center' }, `Showing the ${open ? 'top' : 'first'} ${LIST_LIMIT}. Search to find anyone.`)));

  return { sections, me };
}

// --- home: the combined dashboard --------------------------------------------
function renderHome() {
  document.title = 'Aura Check';
  const { sections, me } = boardSections();
  const squads = mySquads();

  const page = [
    h('div', { class: 'topbar' },
      brand(),
      h('button', { class: 'btn ghost small', onclick: () => share('Aura check. Pull up, rate people and get rated.', boardUrl(), 'site') }, 'Share')),
    h('section', { class: 'hero' },
      h('div', { class: 'rings', 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
      h('p', { class: 'eyebrow' }, 'No cap, just aura'),
      h('h1', null, "What's your ", h('em', null, 'aura'), '?'),
      h('p', { class: 'lead' }, 'Rate anyone. Get rated by everyone. Or start a squad for just your people. No glazing allowed.')),
    ...sections,
    h('h3', { class: 'section-title' }, 'Squads'),
    h('section', { class: 'card' },
      h('h2', null, squads.length > 0 ? `Your squads (${squads.length})` : 'Your squads'),
      squads.length === 0
        ? h('p', { class: 'sub' }, 'No squads yet. Start one below or pull up with a code, and it will show here.')
        : h('ul', { class: 'squads' }, squads.map((s) => {
          const info = squadInfo[s.code];
          const meta = info
            ? `${info.members} ${info.members === 1 ? 'member' : 'members'} · ${info.score == null ? 'not rated yet' : `your aura ${info.score}`}`
            : `Code ${s.code}`;
          return h('li', null,
            h('a', { href: `/g/${s.code}`, onclick: (e) => { e.preventDefault(); go(`/g/${s.code}`); } },
              h('span', { class: 'avatar-sm' }, initials(s.name)),
              h('span', { class: 'who' }, h('span', { class: 'name' }, s.name), h('span', { class: 'meta' }, meta)),
              h('span', { class: 'chev', 'aria-hidden': 'true' }, '→')));
        }))),
    h('section', { class: 'card' },
      h('h2', null, squads.length > 0 ? 'Start another squad' : 'Start a squad'),
      h('p', { class: 'sub' }, 'A separate board for just your group. You get a link to drop in the group chat. Make as many as you want.'),
      form(async (data) => {
        const res = await rpc('aura_create_group', { p_group_name: data.get('groupName'), p_name: data.get('name') });
        store.set(tokenKey(res.code), res.token);
        store.set('aura-name', res.member.name);
        rememberSquad(res.code, String(data.get('groupName')).trim());
        await linkBoards();
        go(`/g/${res.code}`);
      },
      h('label', { for: 'groupName' }, 'Squad name'),
      h('input', { type: 'text', id: 'groupName', name: 'groupName', maxlength: 24, required: true, placeholder: 'e.g. BBA Section B', autocomplete: 'off' }),
      h('label', { for: 'name' }, 'Your name'),
      nameInput('name'),
      h('button', { class: 'btn block', type: 'submit' }, 'Start aura farming'))),
    h('section', { class: 'card' },
      h('h2', null, 'Got a squad code?'),
      form(async (data) => {
        const code = String(data.get('code')).trim().toUpperCase();
        await rpc('aura_group', { p_code: code, p_token: null });
        go(`/g/${code}`);
      },
      h('label', { for: 'code' }, 'Squad code'),
      h('div', { class: 'row' },
        h('input', { type: 'text', id: 'code', name: 'code', maxlength: 12, required: true, placeholder: 'ABC123', autocomplete: 'off', style: 'text-transform:uppercase;flex:2 1 140px' }),
        h('button', { class: 'btn ghost', type: 'submit', style: 'flex:1 1 90px' }, 'Pull up')))),
    h('p', { class: 'foot' }, 'Ratings are anonymous. Only averages show. Keep it a W.'),
  ];
  mount(page, me);
}

// --- squad page --------------------------------------------------------------
function renderSquad() {
  const g = state.group;
  document.title = `${g.name} · Aura Check`;
  const { sections, me } = boardSections();
  if (me) rememberSquad(g.code, g.name);
  mount([
    h('div', { class: 'topbar' },
      brand(),
      h('button', { class: 'btn ghost small', onclick: () => share(`Join "${g.name}" on Aura Check and rate everyone's aura. No glazing.`, boardUrl(), 'squad') }, 'Invite the squad')),
    h('header', { class: 'squad-head' },
      h('p', { class: 'eyebrow' }, 'Squad'),
      h('h1', null, g.name),
      h('p', null, `${g.members.length} ${g.members.length === 1 ? 'member' : 'members'} · code `, h('span', { class: 'code-pill' }, g.code))),
    ...sections,
    h('p', { class: 'foot' }, 'Aura is the average of all six ratings × 100, out of 1000. Only averages show, so nobody sees who gave what.'),
  ], me);
}

// Put a page on screen. Entrance animations only on the first render, and
// anything typed into a field survives the background refresh.
function mount(children, me) {
  const animate = state.animate && !reducedMotion;
  const typed = {};
  if (!state.animate) for (const input of app.querySelectorAll('input[id]')) typed[input.id] = input.value;
  state.animate = false;
  app.classList.toggle('animate', animate);
  app.replaceChildren(...children.filter(Boolean));
  for (const [id, value] of Object.entries(typed)) {
    const input = document.getElementById(id);
    if (input && value) input.value = value;
  }
  applyFilter();
  const num = app.querySelector('.ring-num');
  if (animate && num && me && me.score != null) countUp(num, me.score);
}

const render = () => (isPublic() ? renderHome() : renderSquad());

function countUp(el, to) {
  const start = performance.now() + 350;
  const duration = 1000;
  el.textContent = 0;
  const tick = (now) => {
    if (!el.isConnected) return;
    const t = Math.min(Math.max((now - start) / duration, 0), 1);
    el.textContent = Math.round(to * (1 - Math.pow(1 - t, 3)));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// --- rate sheet --------------------------------------------------------------
function openRate(target) {
  closeModal();
  const existing = state.group.myRatings[target.id];
  const scores = Object.fromEntries(FACTORS.map((f) => [f.key, existing ? existing[f.key] : 7]));
  const num = h('div', { class: 'num' });
  const tierEl = h('div', { class: 'tier' });
  const error = h('div', { class: 'error' });
  const pct = (v) => `${((v - 1) / 9) * 100}%`;
  const total = () => Math.round((FACTORS.reduce((sum, f) => sum + scores[f.key], 0) / FACTORS.length) * 100);
  const update = () => {
    num.textContent = total();
    tierEl.textContent = tier(total());
    if (!reducedMotion && num.animate) num.animate([{ transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 200, easing: 'ease-out' });
  };
  update();

  const submit = h('button', {
    class: 'btn block',
    onclick: async () => {
      submit.disabled = true;
      error.textContent = '';
      try {
        state.group = await rpc('aura_rate', { p_code: state.code, p_token: myToken(), p_target: target.id, p_scores: scores });
        closeModal();
        render();
        toast(`+${total()} aura sent to ${target.name}`);
      } catch (err) {
        error.textContent = err.message;
        submit.disabled = false;
      }
    },
  }, existing ? 'Update rating' : 'Send aura');

  const backdrop = h('div', { class: 'backdrop', onclick: (e) => { if (e.target === backdrop) closeModal(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Rate ${target.name}` },
      h('div', { class: 'sheet-head' },
        h('span', { class: 'avatar-sm' }, initials(target.name)),
        h('div', null,
          h('h2', null, `Aura check: ${target.name}`),
          h('p', { class: 'sub' }, 'Anonymous. Be real, no glazing. 1 to 10.'))),
      h('div', { class: 'preview' }, num, tierEl),
      FACTORS.map((f) => {
        const val = h('span', { class: 'fval' }, scores[f.key]);
        return h('div', { class: 'factor' },
          h('div', { class: 'top' },
            h('div', null, h('span', { class: 'fname' }, f.name), h('span', { class: 'fdesc' }, f.desc)),
            val),
          h('input', {
            type: 'range', min: 1, max: 10, step: 1, value: scores[f.key], 'aria-label': f.name, style: `--p:${pct(scores[f.key])}`,
            oninput: (e) => {
              scores[f.key] = Number(e.target.value);
              val.textContent = e.target.value;
              e.target.style.setProperty('--p', pct(scores[f.key]));
              update();
            },
          }));
      }),
      error,
      submit,
      h('button', { class: 'btn ghost block', style: 'margin-top:10px', onclick: closeModal }, 'Cancel')));
  state.modal = backdrop;
  document.body.append(backdrop);
}

function closeModal() {
  if (state.modal) state.modal.remove();
  state.modal = null;
}

// --- routing -----------------------------------------------------------------
async function refresh() {
  state.group = await rpc('aura_group', { p_code: state.code, p_token: myToken() });
  render();
}

function go(path) {
  history.pushState(null, '', path);
  route();
}

async function route() {
  clearInterval(state.timer);
  closeModal();
  const match = location.pathname.match(/^\/g\/([A-Za-z0-9]+)\/?$/);
  state.code = match ? match[1].toUpperCase() : PUBLIC_CODE;
  app.classList.remove('animate');
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    app.replaceChildren(
      brand(),
      h('section', { class: 'card center', style: 'margin-top:40px' },
        h('h2', null, 'Almost live'),
        h('p', { class: 'sub' }, 'Aura Check is being set up. Check back soon.')));
    return;
  }
  app.replaceChildren(h('p', { class: 'center muted', style: 'margin-top:80px' }, 'Loading…'));
  state.animate = true;
  try {
    await refresh();
  } catch (err) {
    app.replaceChildren(
      brand(),
      h('section', { class: 'card center', style: 'margin-top:40px' },
        h('h2', null, "That's an L"),
        h('p', { class: 'sub' }, err.message),
        h('a', { class: 'btn block', href: '/' }, 'Go home')));
    return;
  }
  window.scrollTo(0, 0);
  // Live-ish leaderboard: refresh quietly unless someone is mid-rating or typing.
  state.timer = setInterval(() => {
    if (document.hidden || state.modal || document.activeElement?.tagName === 'INPUT') return;
    refresh().catch(() => {});
  }, 8000);

  if (state.code === PUBLIC_CODE) loadSquadInfo();

  const g = state.group;
  const wantRate = Number(new URLSearchParams(location.search).get('rate'));
  const target = g.me && wantRate !== g.me && g.members.find((m) => m.id === wantRate);
  if (target && !g.myRatings[target.id]) openRate(target);
}

window.addEventListener('popstate', route);
linkBoards().finally(route);
track('visit');
