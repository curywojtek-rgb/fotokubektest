'use strict';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const zl = (g) => (g / 100).toFixed(2).replace('.', ',') + ' zł';
const escapeHtml = (str) => String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (iso) => new Date(iso).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' });

const STATUSES = {
  pending_payment: 'Oczekuje na płatność',
  paid: 'Opłacone',
  processing: 'W realizacji',
  shipped: 'Wysłane',
  cancelled: 'Anulowane'
};

const state = { orders: [], products: [], search: '', filter: '' };

/* ---------- API ---------- */
async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  if (res.status === 401 && !url.includes('/login')) {
    showLogin();
    throw new Error('Sesja wygasła. Zaloguj się ponownie.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Wystąpił błąd.');
  return data;
}

/* ---------- widoki ---------- */
function showLogin() {
  $('#dashboard-view').hidden = true;
  $('#login-view').hidden = false;
}

async function showDashboard(user, role) {
  $('#login-view').hidden = true;
  $('#dashboard-view').hidden = false;
  $('#admin-user').textContent = 'Zalogowano: ' + user + (role ? ` · ${role}` : '');
  await Promise.all([loadOrders(), loadProducts(), loadStats()]);
}

/* ---------- logowanie ---------- */
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const errBox = $('#login-error');
  const btn = e.target.querySelector('button[type="submit"]');
  errBox.hidden = true;
  btn.disabled = true;
  btn.textContent = 'Logowanie…';
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username: fd.get('username'), password: fd.get('password') })
    });
    e.target.reset();
    await showDashboard(data.user, data.role);
  } catch (err) {
    let message = err.message;
    if (/failed to fetch|networkerror|load failed/i.test(message)) {
      message = 'Brak połączenia z serwerem. Sprawdź, czy serwer działa (node server.js) i odśwież stronę.';
    }
    errBox.textContent = message;
    errBox.hidden = false;
    const pass = e.target.querySelector('input[name="password"]');
    pass.focus();
    pass.select();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Zaloguj się';
  }
});

$('#logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

$('#toggle-password').addEventListener('click', () => {
  const input = $('#login-form input[name="password"]');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('#toggle-password').textContent = show ? '🙈' : '👁';
  $('#toggle-password').setAttribute('aria-label', show ? 'Ukryj hasło' : 'Pokaż hasło');
});

/* ---------- zakładki ---------- */
$$('.tab').forEach((tab) => tab.addEventListener('click', () => {
  $$('.tab').forEach((t) => t.classList.toggle('is-active', t === tab));
  $('#tab-orders').hidden = tab.dataset.tab !== 'orders';
  $('#tab-products').hidden = tab.dataset.tab !== 'products';
}));

/* ---------- statystyki ---------- */
async function loadStats() {
  try {
    const s = await api('/api/admin/stats');
    $('#stat-orders').textContent = s.orders;
    $('#stat-to-process').textContent = s.toProcess;
    $('#stat-in-progress').textContent = s.inProgress;
    $('#stat-revenue').textContent = zl(s.revenue);
  } catch { /* ignorujemy */ }
}

/* ---------- zamówienia ---------- */
async function loadOrders() {
  try {
    state.orders = await api('/api/admin/orders');
    renderOrders();
  } catch (err) {
    $('#orders-list').innerHTML = `<p class="empty">${escapeHtml(err.message)}</p>`;
  }
}

function renderOrders() {
  const q = state.search.toLowerCase();
  const list = state.orders.filter((o) =>
    (!state.filter || o.status === state.filter) &&
    (!q || o.id.toLowerCase().includes(q) ||
      o.customer.name.toLowerCase().includes(q) ||
      o.customer.email.toLowerCase().includes(q))
  );

  if (!list.length) {
    $('#orders-list').innerHTML = '<p class="empty">Brak zamówień spełniających kryteria.</p>';
    return;
  }

  $('#orders-list').innerHTML = list.map((o) => `
    <article class="order-card" data-id="${o.id}">
      <button class="order-card__photo" data-photo="/uploads/${escapeHtml(o.photo)}" type="button" aria-label="Powiększ zdjęcie">
        <img src="/uploads/${escapeHtml(o.photo)}" alt="Zdjęcie zamówienia ${o.id}" loading="lazy">
      </button>
      <div class="order-card__head">
        <div class="order-card__id">${o.id}</div>
        <div class="order-card__date">${fmtDate(o.createdAt)}</div>
        <div class="order-card__items">${o.items.map((i) => `${escapeHtml(i.name)} × ${i.qty}`).join('<br>')}</div>
      </div>
      <div class="order-card__meta">
        <strong>${escapeHtml(o.customer.name)}</strong>
        <div>${escapeHtml(o.customer.email)}</div>
        <div>${escapeHtml(o.customer.address)}, ${escapeHtml(o.customer.postalCode)} ${escapeHtml(o.customer.city)}</div>
        ${o.customer.phone ? `<div>tel. ${escapeHtml(o.customer.phone)}</div>` : ''}
      </div>
      <div class="order-card__total">${zl(o.total)}</div>
      <div class="order-card__status">
        <select data-status="${o.id}" aria-label="Status zamówienia ${o.id}">
          ${Object.entries(STATUSES).map(([value, label]) =>
            `<option value="${value}" ${value === o.status ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <span style="font-size:.75rem;color:var(--muted)">
          <span class="status-dot status-dot--${o.status}"></span>${STATUSES[o.status] || o.status}
        </span>
      </div>
    </article>
  `).join('');
}

$('#orders-search').addEventListener('input', (e) => { state.search = e.target.value; renderOrders(); });
$('#orders-filter').addEventListener('change', (e) => { state.filter = e.target.value; renderOrders(); });
$('#refresh-orders').addEventListener('click', () => { loadOrders(); loadStats(); });

$('#orders-list').addEventListener('change', async (e) => {
  const sel = e.target.closest('select[data-status]');
  if (!sel) return;
  const id = sel.dataset.status;
  try {
    await api(`/api/admin/orders/${id}`, { method: 'PATCH', body: JSON.stringify({ status: sel.value }) });
    const order = state.orders.find((o) => o.id === id);
    if (order) order.status = sel.value;
    renderOrders();
    loadStats();
    toast('Status zamówienia zapisany');
  } catch (err) {
    toast(err.message);
    loadOrders();
  }
});

$('#orders-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-photo]');
  if (!btn) return;
  $('#photo-full').src = btn.dataset.photo;
  $('#photo-dialog').showModal();
});

/* ---------- produkty ---------- */
async function loadProducts() {
  try {
    state.products = await api('/api/admin/products');
    renderProducts();
  } catch (err) {
    $('#products-list').innerHTML = `<p class="empty">${escapeHtml(err.message)}</p>`;
  }
}

function renderProducts() {
  $('#products-list').innerHTML = state.products.map((p) => `
    <article class="product-editor" data-id="${p.id}">
      <div class="product-editor__head">
        <h3 style="margin:0">${escapeHtml(p.name)}</h3>
        <span class="product-editor__id">${p.id}</span>
      </div>
      <label>Nazwa
        <input data-field="name" value="${escapeHtml(p.name)}" maxlength="80">
      </label>
      <label>Opis
        <input data-field="desc" value="${escapeHtml(p.desc)}" maxlength="300">
      </label>
      <label>Cena (zł)
        <input data-field="price" type="number" step="0.01" min="1" max="1000" value="${(p.price / 100).toFixed(2)}">
      </label>
      <label class="switch"><input data-field="active" type="checkbox" ${p.active ? 'checked' : ''}> Widoczny w sklepie</label>
      <button class="btn btn--small btn--primary" data-save="${p.id}" type="button">Zapisz zmiany</button>
    </article>
  `).join('');
}

$('#products-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-save]');
  if (!btn) return;
  const card = btn.closest('.product-editor');
  const id = btn.dataset.save;
  const payload = {
    name: $('[data-field="name"]', card).value,
    desc: $('[data-field="desc"]', card).value,
    price: Math.round(parseFloat($('[data-field="price"]', card).value) * 100),
    active: $('[data-field="active"]', card).checked
  };
  if (!Number.isFinite(payload.price)) return toast('Podaj poprawną cenę.');
  btn.disabled = true;
  try {
    const updated = await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    state.products = state.products.map((p) => (p.id === id ? updated : p));
    renderProducts();
    toast('Produkt zapisany');
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
  }
});

/* ---------- toast ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ---------- start ---------- */
(async function init() {
  const params = new URLSearchParams(location.search);
  if (params.has('login')) {
    const errBox = $('#login-error');
    errBox.textContent = 'Nieprawidłowy login lub hasło.';
    errBox.hidden = false;
    history.replaceState(null, '', '/admin');
  }
  try {
    const s = await fetch('/api/admin/session').then((r) => r.json());
    if (s.loggedIn) await showDashboard(s.user, s.role);
    else showLogin();
  } catch {
    showLogin();
  }
})();
