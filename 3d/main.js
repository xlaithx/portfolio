// main.js: boots the studio and wires the HTML shell to the 3D world.
// Routes: #/ (studio), #/work/<id>, #/about, #/contact
import theme, { lightFor, ammanHour } from './theme.js';
import { profile, projects, experience, activities } from './content.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const body = document.body;
const ids = projects.map((p) => p.id);
const byId = Object.fromEntries(projects.map((p) => [p.id, p]));

let world = null;
let current = null; // focused project id
let sheet = null;   // 'about' | 'contact' | null
let silent = false; // true while we move the world ourselves

/* ---------- mood: the light follows the hour in Amman ---------- */
function renderMood() {
  const mood = lightFor(ammanHour());
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit' }).format(new Date());
  $('#mood').textContent = `${mood.label} · ${t}`;
}
renderMood();
setInterval(renderMood, 30_000);

/* ---------- rail ---------- */
$('#rail-list').innerHTML = projects
  .map((p, i) => `<li><button data-id="${p.id}" aria-label="${esc(p.title)}"><span class="n">${pad(i + 1)}</span><span class="t">${esc(p.title)}</span></button></li>`)
  .join('');
$('#rail-list').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-id]');
  if (b) go(`#/work/${b.dataset.id}`);
});
function markRail(id) {
  for (const b of document.querySelectorAll('#rail-list button')) {
    const on = b.dataset.id === id;
    b.setAttribute('aria-current', on ? 'true' : 'false');
    if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }
}

/* ---------- project panel ---------- */
const panel = $('#panel');
function renderPanel(id) {
  const p = byId[id];
  const i = ids.indexOf(id);
  const prev = byId[ids[(i - 1 + ids.length) % ids.length]];
  const next = byId[ids[(i + 1) % ids.length]];
  const meta = [
    p.status && `<span class="${p.upcoming ? '' : 'live'}">${esc(p.status)}</span>`,
    p.year && `<span>${esc(p.year)}</span>`,
    p.role && `<span>${esc(p.role)}</span>`,
  ].filter(Boolean).join('');
  const film = p.film
    ? `<figure class="p-film" id="p-film"><img src="${esc(p.poster)}" alt="" loading="lazy"><button aria-label="Play the ${esc(p.title)} film"><span>Play film</span></button></figure>`
    : '';
  $('#panel-in').innerHTML = `
    <div class="p-top mono"><span>${pad(i + 1)} / ${pad(ids.length)} · ${esc(p.group === 'robotics' ? 'Robotics' : 'Software')}</span>
      <button class="p-close mono" data-act="close" aria-label="Back to the studio">Close <i></i></button></div>
    <h2 class="p-title" id="p-title">${esc(p.title)}</h2>
    <p class="p-kicker">${esc(p.kicker || '')}</p>
    <div class="p-meta mono">${meta}</div>
    ${film}
    <div class="p-body"><p>${esc(p.summary || '')}</p></div>
    ${p.points?.length ? `<ul class="p-points">${p.points.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
    ${p.stack?.length ? `<ul class="p-stack" aria-label="Built with">${p.stack.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
    ${p.credit ? `<p class="p-credit">${esc(p.credit)}</p>` : ''}
    ${p.links?.length ? `<div class="p-links">${p.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('')}</div>` : ''}
    <div class="p-nav">
      <button data-go="${prev.id}"><small>Previous</small>${esc(prev.title)}</button>
      <button data-go="${next.id}"><small>Next</small>${esc(next.title)}</button>
    </div>`;
  panel.setAttribute('aria-labelledby', 'p-title');
  $('#panel-in').scrollTop = 0;
}
panel.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act],[data-go],.p-film button');
  if (!t) return;
  if (t.dataset.act === 'close') go('#/');
  else if (t.dataset.go) go(`#/work/${t.dataset.go}`);
  else playFilm();
});
function playFilm() {
  const fig = $('#p-film');
  const p = byId[current];
  if (!fig || !p) return;
  const v = document.createElement('video');
  Object.assign(v, { src: p.film, poster: p.poster, controls: true, playsInline: true, autoplay: true, preload: 'auto' });
  v.setAttribute('playsinline', '');
  fig.querySelector('img')?.remove();
  fig.prepend(v);
  fig.classList.add('is-playing');
  v.play().catch(() => {});
  world?.setPaused?.(true); // save the GPU while a film plays
  v.addEventListener('pause', () => world?.setPaused?.(false));
  v.addEventListener('ended', () => world?.setPaused?.(false));
}
function stopFilm() {
  const v = $('#p-film video');
  if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
  world?.setPaused?.(false);
}
// phone: drag/tap the grip to expand the sheet
$('#panel-grip').addEventListener('click', () => {
  const x = panel.classList.toggle('is-expanded');
  $('#panel-grip').setAttribute('aria-label', x ? 'Collapse details' : 'Expand details');
});
let gripY = null;
$('#panel-grip').addEventListener('touchstart', (e) => { gripY = e.touches[0].clientY; }, { passive: true });
$('#panel-grip').addEventListener('touchend', (e) => {
  if (gripY == null) return;
  const dy = e.changedTouches[0].clientY - gripY; gripY = null;
  if (dy < -30) panel.classList.add('is-expanded');
  else if (dy > 30) panel.classList.contains('is-expanded') ? panel.classList.remove('is-expanded') : go('#/');
});

/* ---------- about / contact sheets ---------- */
function renderAbout() {
  const exp = experience.map((x) => `<div class="s-row"><span class="when">${esc(x.dates)}</span><div><b>${esc(x.title)}</b><span>${esc(x.org)}${x.place ? ' · ' + esc(x.place) : ''}</span>${x.summary ? `<p>${esc(x.summary)}</p>` : ''}</div></div>`).join('');
  const ed = profile.education;
  const roles = (activities.roles || []).map((r) => `<div class="s-row"><span class="when">${esc(r.how)}</span><div><b>${esc(r.what)}</b></div></div>`).join('');
  const photos = (activities.photos || []).slice(0, 6).map((ph) => `<img src="${esc(ph.src)}" alt="${esc(ph.alt)}" loading="lazy">`).join('');
  const method = (profile.method || []).map((m, i) => `<div class="s-row"><span class="when">Rule ${pad(i + 1)}</span><div><b>${esc(m.title)}</b><p>${esc(m.body)}</p></div></div>`).join('');
  $('#about-in').innerHTML = `
    <p class="mono" style="color:var(--dim);margin-bottom:18px">About · ${esc(profile.location || '')}</p>
    <h2 class="s-h" id="about-h">${esc(profile.first)} builds with <span class="it">agents</span>.</h2>
    <p class="s-lead">${esc(profile.role)}. ${esc(profile.intro || '')}</p>
    <div class="s-sec"><h3 class="mono">Work</h3>${exp}
      ${ed ? `<div class="s-row"><span class="when">${esc(ed.dates)}</span><div><b>${esc(ed.degree)}</b><span>${esc(ed.school)}</span></div></div>` : ''}</div>
    ${method ? `<div class="s-sec"><h3 class="mono">How I work with agents</h3>${method}</div>` : ''}
    <div class="s-sec"><h3 class="mono">${esc(activities.title)}</h3><p class="s-lead" style="margin-top:14px">${esc(activities.summary)}</p>${roles}
      <div class="s-photos">${photos}</div><p class="s-note">${esc(activities.credit || '')}</p></div>
    <div class="s-sec"><p class="s-note">${esc(profile.footer || '')}</p></div>`;
}
function renderContact() {
  const c = profile.contact;
  $('#contact-in').innerHTML = `
    <p class="mono" style="color:var(--dim);margin-bottom:18px">Contact</p>
    <h2 class="s-h" id="contact-h">Let's build <span class="it">something</span>.</h2>
    <a class="c-big" href="mailto:${esc(c.email)}">${esc(c.email)}</a>
    <ul class="c-list">
      <li><a href="${esc(c.linkedin)}" target="_blank" rel="noopener">LinkedIn <span>↗</span></a></li>
      <li><a href="${esc(c.github)}" target="_blank" rel="noopener">GitHub <span>↗</span></a></li>
      <li><a href="mailto:${esc(c.email)}">Email <span>↗</span></a></li>
    </ul>
    <p class="s-note" style="margin-top:24px">${esc(profile.location || 'Amman')} · Asia/Amman time</p>`;
}
renderAbout();
renderContact();

/* ---------- router ---------- */
function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [kind, id] = h.split('/');
  // sheets
  sheet = kind === 'about' || kind === 'contact' ? kind : null;
  for (const name of ['about', 'contact']) {
    const el = $(`#sheet-${name}`);
    const open = sheet === name;
    el.classList.toggle('is-open', open);
    el.setAttribute('aria-hidden', open ? 'false' : 'true');
    el.inert = !open;
  }
  body.classList.toggle('is-sheet', !!sheet);
  for (const a of document.querySelectorAll('.links a')) a.toggleAttribute('aria-current', a.dataset.nav === (sheet || 'home'));
  if (sheet) a11yFocus($(`#sheet-${sheet}`));

  // project focus
  const next = kind === 'work' && byId[id] ? id : null;
  if (next !== current) stopFilm();
  current = next;
  body.classList.toggle('is-focused', !!current);
  panel.setAttribute('aria-hidden', current ? 'false' : 'true');
  panel.inert = !current;
  panel.classList.remove('is-expanded');
  markRail(current);
  if (current) {
    renderPanel(current);
    document.title = `${byId[current].title} · Laith Ellabadi`;
    silent = true; world?.focus(current); silent = false;
  } else {
    document.title = sheet ? `${sheet === 'about' ? 'About' : 'Contact'} · Laith Ellabadi` : 'Laith Ellabadi';
    silent = true; world?.overview(); silent = false;
  }
}
function a11yFocus(el) { requestAnimationFrame(() => el.focus({ preventScroll: true })); }
addEventListener('hashchange', route);

/* ---------- keyboard ---------- */
addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea,video,canvas')) return; // the canvas has its own keys
  if (e.key === 'Escape') { if (current || sheet) go('#/'); else if (embedded) $('#to-site').click(); }
  else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !sheet) {
    const i = current ? ids.indexOf(current) : -1;
    const n = e.key === 'ArrowRight' ? (i + 1) % ids.length : (i - 1 + ids.length) % ids.length;
    go(`#/work/${ids[n]}`);
  }
});

/* ---------- mode switch: back to the scrolling site ---------- */
// Inside the site this page runs in a frame; the site closes it with its lens
// transition. Opened on its own, the link simply goes to the site.
const embedded = window.parent !== window && new URLSearchParams(location.search).has('embed');
$('#to-site').addEventListener('click', (e) => {
  if (!embedded) return;
  e.preventDefault();
  stopFilm();
  parent.postMessage({ type: 'studio:close', id: current }, '*');
});
addEventListener('message', (e) => {
  if (e.source !== parent) return;
  if (e.data?.type === 'studio:pause') { stopFilm(); world?.setPaused?.(true); }
  if (e.data?.type === 'studio:open') { world?.setPaused?.(false); if (e.data.id && byId[e.data.id]) go(`#/work/${e.data.id}`); }
});

/* ---------- world ---------- */
const setLoad = (p) => $('#loader .loader-bar').style.setProperty('--p', p);
function ready() { setLoad(1); setTimeout(() => body.classList.remove('is-loading'), 250); }

function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

async function boot() {
  setLoad(0.2);
  if (!hasWebGL()) { $('#nogl').hidden = false; body.classList.add('no-gl'); route(); ready(); return; }
  try {
    const [{ createWorld }, { createObject }] = await Promise.all([import('./world.js'), import('./objects.js')]);
    setLoad(0.4);
    world = await createWorld($('#scene'), { projects, createObject, theme });
    // The world can move on its own (click, swipe, arrow keys on the canvas):
    // keep the URL and panel in step with wherever the camera is going.
    world.on?.('focus', (id) => {
      document.documentElement.style.setProperty('--acc', (id && world.accent(id)) || theme.colors.accent);
      if (silent || id === current) return;
      if (sheet) return;
      go(id ? `#/work/${id}` : '#/');
    });
    world.on?.('select', (id) => { if (!silent && id !== current) go(`#/work/${id}`); });
    world.on?.('hover', (id) => {
      for (const b of document.querySelectorAll('#rail-list button')) b.classList.toggle('is-hover', b.dataset.id === id);
      $('#scene').style.cursor = id ? 'pointer' : '';
    });
    // show the room once every piece is built, or after 5 s with whatever is ready
    await new Promise((res) => { setTimeout(res, 5000); world.on('loaded', (k) => { setLoad(0.4 + k * 0.6); if (k >= 1) res(); }); });
  } catch (err) {
    console.error('3D failed to start', err);
    $('#nogl').hidden = false;
  }
  route();
  ready();
}
document.addEventListener('visibilitychange', () => world?.setPaused?.(document.hidden));
boot();
