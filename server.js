'use strict';
/*
 * FotoKubek - sklep z kubkami ze zdjęciem
 * Zero zależności: czysty Node.js (>= 18).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- konfiguracja ----------
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
}
loadEnv();

const PORT = Number(process.env.PORT || 3000);
const BASE_URL = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'jbl123troche';
const OWNER_USER = process.env.OWNER_USER || 'wojtula';
const OWNER_PASS = process.env.OWNER_PASS || 'wojtek12!';
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || '';
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');

const DEFAULT_PRODUCTS = [
  { id: 'classic', name: 'Kubek klasyczny', desc: 'Biały kubek ceramiczny 330 ml z Twoim zdjęciem.', price: 4900, active: true },
  { id: 'magic', name: 'Kubek magiczny', desc: 'Czarny kubek, który po zalaniu gorącym odsłania zdjęcie. 330 ml.', price: 5900, active: true },
  { id: 'premium', name: 'Kubek premium', desc: 'Grubsza ceramika 400 ml, nadruk najwyższej jakości.', price: 6900, active: true }
];
const ORDER_STATUSES = ['pending_payment', 'paid', 'processing', 'shipped', 'cancelled'];

// ---------- pomocnicze ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (!fs.existsSync(PRODUCTS_FILE)) writeJson(PRODUCTS_FILE, DEFAULT_PRODUCTS);
  if (!fs.existsSync(ORDERS_FILE)) writeJson(ORDERS_FILE, []);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

const products = () => readJson(PRODUCTS_FILE, DEFAULT_PRODUCTS);
const orders = () => readJson(ORDERS_FILE, []);
const saveOrders = (list) => writeJson(ORDERS_FILE, list);

function money(grosze) {
  return (grosze / 100).toFixed(2).replace('.', ',') + ' zł';
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Przesłane dane są za duże.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, limit) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'Nieprawidłowy JSON.'); }
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// ---------- sesje admina ----------
const sessions = new Map(); // token -> { user, expires }
const loginAttempts = new Map(); // ip -> { fails, blockedUntil }

function newSession(user, role) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { user, role, expires: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSession(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const s = sessions.get(token);
  if (!s) return null;
  if (s.expires < Date.now()) { sessions.delete(token); return null; }
  return s;
}

function requireAdmin(req) {
  const s = getSession(req);
  if (!s) throw new HttpError(401, 'Wymagane zalogowanie.');
  return s;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// ---------- konta admina ----------
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 32).toString('hex') };
}

function makeUser(username, password, role) {
  const { salt, hash } = hashPassword(password);
  return { username, salt, hash, role };
}

function loadUsers() {
  let users = readJson(USERS_FILE, null);
  if (!Array.isArray(users) || !users.length) {
    users = [
      makeUser(ADMIN_USER, ADMIN_PASS, 'Administrator'),
      makeUser(OWNER_USER, OWNER_PASS, 'Właściciel')
    ];
    writeJson(USERS_FILE, users);
  }
  return users;
}

function verifyPassword(user, password) {
  const { hash } = hashPassword(String(password || ''), user.salt);
  return safeEqual(hash, user.hash);
}

// ---------- zdjęcia ----------
function savePhoto(dataUrl, orderId) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl || '');
  if (!m) throw new HttpError(400, 'Dodaj zdjęcie w formacie JPG, PNG lub WEBP.');
  const ext = m[1] === 'jpg' ? 'jpeg' : m[1];
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'Zdjęcie może mieć maksymalnie 8 MB.');
  if (buf.length < 100) throw new HttpError(400, 'Zdjęcie wygląda na uszkodzone.');
  const file = `${orderId}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, file), buf);
  return file;
}

// ---------- walidacja zamówienia ----------
function validateCustomer(c) {
  c = c || {};
  const name = String(c.name || '').trim();
  const email = String(c.email || '').trim();
  const phone = String(c.phone || '').trim();
  const address = String(c.address || '').trim();
  const postalCode = String(c.postalCode || '').trim();
  const city = String(c.city || '').trim();
  if (name.length < 2) throw new HttpError(400, 'Podaj imię i nazwisko.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'Podaj poprawny adres e-mail.');
  if (phone && !/^[0-9+\s()-]{7,20}$/.test(phone)) throw new HttpError(400, 'Podaj poprawny numer telefonu.');
  if (address.length < 3) throw new HttpError(400, 'Podaj adres dostawy.');
  if (!/^\d{2}-\d{3}$/.test(postalCode)) throw new HttpError(400, 'Kod pocztowy podaj w formacie 00-000.');
  if (city.length < 2) throw new HttpError(400, 'Podaj miejscowość.');
  return { name, email, phone, address, postalCode, city };
}

function validateItems(items) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Wybierz przynajmniej jeden kubek.');
  const catalog = products();
  const result = [];
  for (const it of items) {
    const p = catalog.find((x) => x.id === it.productId && x.active);
    if (!p) throw new HttpError(400, 'Wybrany produkt jest niedostępny.');
    const qty = Math.max(1, Math.min(20, parseInt(it.qty, 10) || 1));
    const existing = result.find((r) => r.productId === p.id);
    if (existing) existing.qty = Math.min(20, existing.qty + qty);
    else result.push({ productId: p.id, name: p.name, price: p.price, qty });
  }
  return result;
}

// ---------- Stripe ----------
async function stripeRequest(pathname, params) {
  const res = await fetch('https://api.stripe.com/v1/' + pathname, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params.toString()
  });
  const data = await res.json();
  if (!res.ok) throw new HttpError(502, 'Błąd płatności: ' + (data.error?.message || res.status));
  return data;
}

async function createStripeCheckout(order) {
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('success_url', `${BASE_URL}/sukces.html?order=${order.id}`);
  params.set('cancel_url', `${BASE_URL}/anulowano.html?order=${order.id}`);
  params.set('customer_email', order.customer.email);
  params.set('client_reference_id', order.id);
  params.set('metadata[order_id]', order.id);
  params.set('shipping_address_collection[allowed_countries][0]', 'PL');
  order.items.forEach((it, i) => {
    params.set(`line_items[${i}][quantity]`, String(it.qty));
    params.set(`line_items[${i}][price_data][currency]`, 'pln');
    params.set(`line_items[${i}][price_data][unit_amount]`, String(it.price));
    params.set(`line_items[${i}][price_data][product_data][name]`, it.name + ' ze zdjęciem');
  });
  const session = await stripeRequest('checkout/sessions', params);
  return session;
}

async function verifyStripeSession(order) {
  if (!STRIPE_SECRET_KEY || !order.payment?.sessionId) return;
  const res = await fetch('https://api.stripe.com/v1/checkout/sessions/' + order.payment.sessionId, {
    headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` }
  });
  if (!res.ok) return;
  const session = await res.json();
  if (session.payment_status === 'paid') {
    const list = orders();
    const o = list.find((x) => x.id === order.id);
    if (o && o.status === 'pending_payment') {
      o.status = 'paid';
      o.payment.paidAt = new Date().toISOString();
      saveOrders(list);
    }
  }
}

function verifyStripeWebhook(rawBody, signatureHeader) {
  if (!STRIPE_WEBHOOK_SECRET || !signatureHeader) return false;
  const parts = Object.fromEntries(signatureHeader.split(',').map((p) => p.split('=')));
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  const expected = crypto.createHmac('sha256', STRIPE_WEBHOOK_SECRET).update(`${t}.${rawBody}`).digest('hex');
  return safeEqual(expected, v1);
}

// ---------- pliki statyczne ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function serveStatic(res, baseDir, relPath) {
  let decoded;
  try { decoded = decodeURIComponent(relPath); } catch { decoded = relPath; }
  const normalized = path.normalize(decoded).replace(/^([.][.][\\/])+/, '');
  const full = path.resolve(baseDir, '.' + path.sep + normalized);
  if (!full.startsWith(path.resolve(baseDir) + path.sep) && full !== path.resolve(baseDir)) {
    res.writeHead(404); res.end('Nie znaleziono'); return;
  }
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Nie znaleziono'); return; }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    fs.createReadStream(full).pipe(res);
  });
}

// ---------- router ----------
async function handle(req, res) {
  const url = new URL(req.url, BASE_URL);
  const pathname = url.pathname;
  const method = req.method;

  // --- awaryjne logowanie bez JavaScriptu (zwykły formularz) ---
  if (method === 'POST' && pathname === '/admin-login') {
    const ip = req.socket.remoteAddress || '?';
    const attempt = loginAttempts.get(ip) || { fails: 0, blockedUntil: 0 };
    const raw = await readBody(req, 64 * 1024);
    const params = new URLSearchParams(raw.toString('utf8'));
    const username = String(params.get('username') || '').trim().toLowerCase();
    const user = loadUsers().find((u) => safeEqual(u.username.toLowerCase(), username));
    if (user && verifyPassword(user, params.get('password') || '')) {
      loginAttempts.delete(ip);
      const token = newSession(user.username, user.role);
      res.writeHead(303, {
        'Set-Cookie': `sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
        Location: '/admin'
      });
      return res.end();
    }
    if (attempt.blockedUntil <= Date.now()) {
      attempt.fails += 1;
      if (attempt.fails >= 5) { attempt.blockedUntil = Date.now() + 60 * 1000; attempt.fails = 0; }
      loginAttempts.set(ip, attempt);
    }
    res.writeHead(303, { Location: '/admin?login=failed' });
    return res.end();
  }

  // --- API ---
  if (pathname.startsWith('/api/')) {
    // Publiczne: produkty
    if (method === 'GET' && pathname === '/api/products') {
      return sendJson(res, 200, products().filter((p) => p.active));
    }

    // Nowe zamówienie
    if (method === 'POST' && pathname === '/api/orders') {
      const body = await readJsonBody(req);
      const customer = validateCustomer(body.customer);
      const items = validateItems(body.items);
      const total = items.reduce((sum, it) => sum + it.price * it.qty, 0);
      const id = 'ord_' + crypto.randomBytes(8).toString('hex');
      const photo = savePhoto(body.photo, id);
      const order = {
        id,
        createdAt: new Date().toISOString(),
        customer,
        items,
        photo,
        total,
        status: 'pending_payment',
        payment: { provider: STRIPE_SECRET_KEY ? 'stripe' : 'mock', sessionId: null, paidAt: null }
      };
      if (STRIPE_SECRET_KEY) {
        try {
          const session = await createStripeCheckout(order);
          order.payment.sessionId = session.id;
          const list = orders();
          list.unshift(order);
          saveOrders(list);
          return sendJson(res, 201, { orderId: id, mode: 'stripe', checkoutUrl: session.url });
        } catch (e) {
          fs.rmSync(path.join(UPLOADS_DIR, photo), { force: true });
          throw e;
        }
      }
      const list = orders();
      list.unshift(order);
      saveOrders(list);
      return sendJson(res, 201, { orderId: id, mode: 'mock', checkoutUrl: `/platnosc.html?order=${id}` });
    }

    // Podsumowanie zamówienia (do stron płatności/sukcesu)
    const summaryMatch = pathname.match(/^\/api\/orders\/(ord_[a-f0-9]+)\/summary$/);
    if (method === 'GET' && summaryMatch) {
      const list = orders();
      const order = list.find((o) => o.id === summaryMatch[1]);
      if (!order) throw new HttpError(404, 'Nie znaleziono zamówienia.');
      if (order.status === 'pending_payment' && order.payment?.provider === 'stripe') {
        await verifyStripeSession(order).catch(() => {});
      }
      const fresh = orders().find((o) => o.id === order.id);
      return sendJson(res, 200, {
        id: fresh.id,
        status: fresh.status,
        items: fresh.items,
        total: fresh.total,
        createdAt: fresh.createdAt,
        customerName: fresh.customer.name.split(' ')[0]
      });
    }

    // Płatność testowa (bez Stripe)
    const mockPayMatch = pathname.match(/^\/api\/orders\/(ord_[a-f0-9]+)\/mock-pay$/);
    if (method === 'POST' && mockPayMatch) {
      if (STRIPE_SECRET_KEY) throw new HttpError(403, 'Płatności testowe są wyłączone, gdy Stripe jest skonfigurowany.');
      const list = orders();
      const order = list.find((o) => o.id === mockPayMatch[1]);
      if (!order) throw new HttpError(404, 'Nie znaleziono zamówienia.');
      if (order.status === 'pending_payment') {
        order.status = 'paid';
        order.payment.paidAt = new Date().toISOString();
        saveOrders(list);
      }
      return sendJson(res, 200, { ok: true, status: order.status });
    }

    // Webhook Stripe
    if (method === 'POST' && pathname === '/api/stripe/webhook') {
      const raw = await readBody(req, 1024 * 1024);
      const rawStr = raw.toString('utf8');
      if (!verifyStripeWebhook(rawStr, req.headers['stripe-signature'])) {
        return sendJson(res, 400, { error: 'Nieprawidłowa sygnatura webhooka.' });
      }
      const event = JSON.parse(rawStr);
      if (event.type === 'checkout.session.completed') {
        const orderId = event.data?.object?.metadata?.order_id || event.data?.object?.client_reference_id;
        const list = orders();
        const order = list.find((o) => o.id === orderId);
        if (order && order.status === 'pending_payment') {
          order.status = 'paid';
          order.payment.paidAt = new Date().toISOString();
          saveOrders(list);
        }
      }
      return sendJson(res, 200, { received: true });
    }

    // --- Admin ---
    if (method === 'POST' && pathname === '/api/admin/login') {
      const ip = req.socket.remoteAddress || '?';
      const attempt = loginAttempts.get(ip) || { fails: 0, blockedUntil: 0 };
      const body = await readJsonBody(req, 64 * 1024);
      const username = String(body.username || '').trim().toLowerCase();
      const user = loadUsers().find((u) => safeEqual(u.username.toLowerCase(), username));
      const valid = !!user && verifyPassword(user, body.password);

      // Poprawne dane zawsze wpuszczają - blokada dotyczy tylko zgadywania hasła.
      if (!valid) {
        if (attempt.blockedUntil > Date.now()) {
          const seconds = Math.ceil((attempt.blockedUntil - Date.now()) / 1000);
          throw new HttpError(429, `Zbyt wiele prób logowania. Spróbuj ponownie za ${seconds} s.`);
        }
        attempt.fails += 1;
        if (attempt.fails >= 5) { attempt.blockedUntil = Date.now() + 60 * 1000; attempt.fails = 0; }
        loginAttempts.set(ip, attempt);
        if (!user) throw new HttpError(401, `Nie ma konta o logonie „${username}”. Dostępne konta: ${loadUsers().map((u) => u.username).join(', ')}.`);
        throw new HttpError(401, `Nieprawidłowe hasło dla konta „${user.username}”.`);
      }

      loginAttempts.delete(ip);
      const token = newSession(user.username, user.role);
      res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`);
      return sendJson(res, 200, { ok: true, user: user.username, role: user.role });
    }

    if (method === 'POST' && pathname === '/api/admin/logout') {
      const token = parseCookies(req).sid;
      if (token) sessions.delete(token);
      res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/admin/session') {
      const s = getSession(req);
      return sendJson(res, 200, { loggedIn: !!s, user: s ? s.user : null, role: s ? s.role : null });
    }

    if (method === 'GET' && pathname === '/api/admin/orders') {
      requireAdmin(req);
      return sendJson(res, 200, orders());
    }

    const orderStatusMatch = pathname.match(/^\/api\/admin\/orders\/(ord_[a-f0-9]+)$/);
    if (method === 'PATCH' && orderStatusMatch) {
      requireAdmin(req);
      const body = await readJsonBody(req, 64 * 1024);
      if (!ORDER_STATUSES.includes(body.status)) throw new HttpError(400, 'Nieprawidłowy status.');
      const list = orders();
      const order = list.find((o) => o.id === orderStatusMatch[1]);
      if (!order) throw new HttpError(404, 'Nie znaleziono zamówienia.');
      order.status = body.status;
      saveOrders(list);
      return sendJson(res, 200, order);
    }

    if (method === 'GET' && pathname === '/api/admin/products') {
      requireAdmin(req);
      return sendJson(res, 200, products());
    }

    const productMatch = pathname.match(/^\/api\/admin\/products\/([a-z0-9-]+)$/);
    if (method === 'PUT' && productMatch) {
      requireAdmin(req);
      const body = await readJsonBody(req, 64 * 1024);
      const list = products();
      const product = list.find((p) => p.id === productMatch[1]);
      if (!product) throw new HttpError(404, 'Nie znaleziono produktu.');
      if (typeof body.name === 'string' && body.name.trim()) product.name = body.name.trim().slice(0, 80);
      if (typeof body.desc === 'string') product.desc = body.desc.trim().slice(0, 300);
      if (Number.isInteger(body.price) && body.price >= 100 && body.price <= 100000) product.price = body.price;
      if (typeof body.active === 'boolean') product.active = body.active;
      writeJson(PRODUCTS_FILE, list);
      return sendJson(res, 200, product);
    }

    if (method === 'GET' && pathname === '/api/admin/stats') {
      requireAdmin(req);
      const list = orders();
      const paid = list.filter((o) => ['paid', 'processing', 'shipped'].includes(o.status));
      return sendJson(res, 200, {
        orders: list.length,
        toProcess: list.filter((o) => o.status === 'paid').length,
        inProgress: list.filter((o) => o.status === 'processing').length,
        revenue: paid.reduce((s, o) => s + o.total, 0)
      });
    }

    throw new HttpError(404, 'Nie znaleziono.');
  }

  // --- przekierowania i pliki ---
  if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    return serveStatic(res, PUBLIC_DIR, 'index.html');
  }
  if (method === 'GET' && pathname === '/admin') {
    return serveStatic(res, PUBLIC_DIR, 'admin.html');
  }
  if (method === 'GET' && pathname.startsWith('/uploads/')) {
    return serveStatic(res, UPLOADS_DIR, pathname.slice('/uploads/'.length));
  }
  if (method === 'GET') {
    return serveStatic(res, PUBLIC_DIR, pathname);
  }
  res.writeHead(405); res.end();
}

// ---------- start ----------
ensureDirs();
const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: err.message || 'Błąd serwera.' });
    else res.end();
  });
});

server.listen(PORT, () => {
  console.log(`FotoKubek działa: ${BASE_URL}`);
  console.log(`Panel admina:    ${BASE_URL}/admin`);
  console.log(`Płatności:       ${STRIPE_SECRET_KEY ? 'Stripe' : 'tryb testowy (bez Stripe)'}`);
  console.log(`Konta admina:    ${loadUsers().map((u) => `${u.username} (${u.role})`).join(', ')}`);
});
