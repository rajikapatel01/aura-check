'use strict';

// Owner dashboard: who has come, who has shared. Needs the admin passcode.
const app = document.getElementById('app');
const { url: SUPABASE_URL, key: SUPABASE_KEY } = window.AURA_CONFIG || {};
const KEY_SLOT = 'aura-admin-key';

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

const saved = {
  get() { try { return sessionStorage.getItem(KEY_SLOT); } catch { return null; } },
  set(v) { try { sessionStorage.setItem(KEY_SLOT, v); } catch { /* ignore */ } },
  clear() { try { sessionStorage.removeItem(KEY_SLOT); } catch { /* ignore */ } },
};

async function load(key) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/aura_admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
      body: JSON.stringify({ p_key: key }),
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error((data && data.code === 'P0001' && data.message) || 'Something went wrong.');
  if (data && data.error) throw new Error(data.error);
  return data;
}

const brand = () => h('a', { class: 'brand', href: '/' }, h('span', { class: 'dot' }), h('b', null, 'aura'), 'check');

function renderLogin(message) {
  const error = h('div', { class: 'error' }, message || '');
  const input = h('input', { type: 'password', id: 'key', required: true, autocomplete: 'current-password', placeholder: 'Admin passcode', style: 'width:100%;padding:13px 14px;border-radius:10px;border:1px solid var(--line);background:var(--soft);font:inherit;font-size:16px' });
  const button = h('button', { class: 'btn block', type: 'submit' }, 'Open dashboard');
  app.replaceChildren(
    brand(),
    h('section', { class: 'card', style: 'max-width:420px;margin:60px auto 0' },
      h('h2', null, 'Admin'),
      h('p', { class: 'sub' }, 'Enter the admin passcode to see who is using Aura Check.'),
      h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          button.disabled = true;
          error.textContent = '';
          try {
            const data = await load(input.value);
            saved.set(input.value);
            renderDashboard(data);
          } catch (err) {
            error.textContent = err.message;
            button.disabled = false;
          }
        },
      }, h('label', { for: 'key' }, 'Passcode'), input, button, error)));
  input.focus();
}

const when = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function renderDashboard(d) {
  const stat = (n, label, sub) => h('div', { class: 'stat' },
    h('div', { class: 'n' }, n), h('div', { class: 'l' }, label), sub && h('div', { class: 's' }, sub));
  const search = h('input', {
    type: 'text', placeholder: 'Search a name or board', 'aria-label': 'Search', style: 'max-width:260px',
    oninput: () => {
      const q = search.value.trim().toLowerCase();
      for (const tr of app.querySelectorAll('tbody tr')) tr.hidden = Boolean(q) && !tr.dataset.find.includes(q);
    },
  });

  app.replaceChildren(
    h('div', { class: 'topbar' },
      brand(),
      h('div', { class: 'row', style: 'flex:none' },
        h('button', { class: 'btn ghost small', onclick: () => refresh() }, 'Refresh'),
        h('button', { class: 'btn ghost small', onclick: () => { saved.clear(); renderLogin(); } }, 'Lock'))),
    h('header', { class: 'squad-head', style: 'text-align:left' },
      h('p', { class: 'eyebrow' }, 'Admin'),
      h('h1', null, 'Who is using Aura Check')),
    h('div', { class: 'stats' },
      stat(d.visitors, 'Visitors', `${d.visitorsToday} active today`),
      stat(d.people, 'Names entered', `${d.peopleToday} joined today`),
      stat(d.publicPeople, 'On the old open board', 'closed'),
      stat(d.squads, 'Squads created'),
      stat(d.ratings, 'Ratings given'),
      stat(d.shares, 'Share taps', `by ${d.sharers} ${d.sharers === 1 ? 'person' : 'people'}`)),
    h('section', { class: 'card' },
      h('div', { class: 'head-row' },
        h('div', null,
          h('h2', null, 'Everyone who entered a name'),
          h('p', { class: 'sub' }, d.list.length < d.people ? `Latest ${d.list.length} of ${d.people}, newest first.` : 'Newest first.')),
        search),
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('thead', null, h('tr', null,
            h('th', null, 'Name'), h('th', null, 'Board'), h('th', null, 'Joined'),
            h('th', { class: 'num' }, 'Rated others'), h('th', { class: 'num' }, 'Got rated'), h('th', { class: 'num' }, 'Shared'))),
          h('tbody', null, d.list.map((p) => h('tr', { 'data-find': `${p.name} ${p.board}`.toLowerCase() },
            h('td', { class: 'name' }, p.name),
            h('td', null, p.code === 'EVERYONE' ? 'Old open board' : `${p.board} (${p.code})`),
            h('td', null, when(p.joined)),
            h('td', { class: 'num' }, p.given),
            h('td', { class: 'num' }, p.received),
            h('td', { class: 'num' }, p.shares > 0 ? h('span', { class: 'tag' }, `${p.shares}×`) : '–')))))),
      d.list.length === 0 && h('p', { class: 'sub center', style: 'margin-top:14px' }, 'Nobody has entered a name yet.')),
    h('p', { class: 'foot' }, 'Visitors are counted once per browser. A share tap means someone pressed a share button, not that the message was sent.'));
}

async function refresh() {
  const key = saved.get();
  if (!key) { renderLogin(); return; }
  try { renderDashboard(await load(key)); } catch (err) { saved.clear(); renderLogin(err.message); }
}

refresh();
