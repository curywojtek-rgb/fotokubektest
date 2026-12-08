'use strict';

/* ---------- pomocnicze ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const zl = (grosze) => (grosze / 100).toFixed(2).replace('.', ',') + ' zł';

function mugArt(palette) {
  return `<svg viewBox="0 0 240 200" aria-hidden="true">
    <ellipse cx="112" cy="176" rx="82" ry="12" fill="rgba(59,42,34,.10)"/>
    <path d="M164 66 h14 a34 34 0 0 1 0 68 h-14 v-16 h14 a18 18 0 0 0 0-36 h-14 z" fill="${palette.handle}"/>
    <path d="M52 44 h118 v112 a44 44 0 0 1 -44 44 h-30 a44 44 0 0 1 -44 -44 z" fill="${palette.body}"/>
    <ellipse cx="111" cy="44" rx="59" ry="11" fill="${palette.rim}"/>
    <ellipse cx="111" cy="44" rx="46" ry="7.5" fill="${palette.inner}"/>
    <rect x="70" y="66" width="82" height="70" rx="7" fill="${palette.print}"/>
    <circle cx="98" cy="88" r="9" fill="#f2b866"/>
    <path d="M76 128 l24-27 16 18 12-12 20 21 z" fill="#b7cdb9"/>
    <path d="M76 128 l24-27 16 18 12-12 20 21" fill="none" stroke="#8fae94" stroke-width="2" stroke-linejoin="round"/>
  </svg>`;
}

const PALETTES = {
  classic: { body: '#f7ede3', rim: '#e6cfbd', handle: '#efdccb', inner: '#4a2c20', print: '#ffffff' },
  magic: { body: '#34303a', rim: '#232028', handle: '#403b47', inner: '#14121a', print: '#8d8592' },
  premium: { body: '#e3cbb4', rim: '#c9ab90', handle: '#d8bda4', inner: '#4a2c20', print: '#fffdf8' }
};

/* ---------- stan ---------- */
const state = {
  products: [],
  selectedId: null,
  qty: 1,
  photoDataUrl: null
};

/* ---------- produkty ---------- */
async function loadProducts() {
  const grid = $('#product-grid');
  try {
    const res = await fetch('/api/products');
    if (!res.ok) throw new Error();
    state.products = await res.json();
  } catch {
    grid.innerHTML = '<p class="loading">Nie udało się załadować kubków. Odśwież stronę.</p>';
    return;
  }
  if (!state.products.length) {
    grid.innerHTML = '<p class="loading">Chwilowo brak dostępnych kubków.</p>';
    return;
  }
  state.selectedId = state.products[0].id;

  grid.innerHTML = state.products.map((p, i) => `
    <article class="product-card">
      <div class="product-card__art">${mugArt(PALETTES[p.id] || Object.values(PALETTES)[i % 3])}</div>
      <h3>${escapeHtml(p.name)}</h3>
      <p>${escapeHtml(p.desc)}</p>
      <div class="product-card__bottom">
        <span class="price">${zl(p.price)}</span>
        <button class="btn btn--small btn--ghost" data-select="${p.id}" type="button">Wybierz</button>
      </div>
    </article>
  `).join('');

  renderOrderProducts();
  renderSummary();
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderOrderProducts() {
  const box = $('#order-products');
  box.innerHTML = state.products.map((p) => `
    <label class="order-product">
      <input type="radio" name="product" value="${p.id}" ${p.id === state.selectedId ? 'checked' : ''}>
      <span class="order-product__name">${escapeHtml(p.name)}</span>
      <span class="order-product__price">${zl(p.price)}</span>
    </label>
  `).join('');
}

/* ---------- podsumowanie ---------- */
function selectedProduct() {
  return state.products.find((p) => p.id === state.selectedId);
}

function renderSummary() {
  const p = selectedProduct();
  if (!p) return;
  const total = p.price * state.qty;
  $('#summary-lines').innerHTML = `
    <div class="summary__line"><span>${escapeHtml(p.name)} × ${state.qty}</span><span>${zl(total)}</span></div>
    <div class="summary__line"><span>Dostawa</span><span>${total >= 14900 ? '0,00 zł' : '12,99 zł'}</span></div>
  `;
  $('#summary-total').textContent = zl(total + (total >= 14900 ? 0 : 1299));
}

/* ---------- zdjęcie ---------- */
async function fileToDataUrl(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    const max = 1400;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.87);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function bindPhoto() {
  const input = $('#photo');
  const preview = $('#photo-preview');
  const placeholder = $('#upload-placeholder');
  const removeBtn = $('#remove-photo');

  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      showError('Wybierz zdjęcie w formacie JPG, PNG lub WEBP.');
      input.value = '';
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showError('Zdjęcie jest za duże (maks. 15 MB).');
      input.value = '';
      return;
    }
    hideError();
    try {
      state.photoDataUrl = await fileToDataUrl(file);
      preview.src = state.photoDataUrl;
      preview.hidden = false;
      placeholder.hidden = true;
      removeBtn.hidden = false;
    } catch {
      showError('Nie udało się odczytać zdjęcia. Spróbuj innego pliku.');
    }
  });

  removeBtn.addEventListener('click', () => {
    state.photoDataUrl = null;
    input.value = '';
    preview.hidden = true;
    preview.src = '';
    placeholder.hidden = false;
    removeBtn.hidden = true;
  });
}

/* ---------- błędy formularza ---------- */
function showError(msg) {
  const box = $('#form-error');
  box.textContent = msg;
  box.hidden = false;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function hideError() { $('#form-error').hidden = true; }

/* ---------- wysyłka ---------- */
function bindForm() {
  const form = $('#order-form');

  form.addEventListener('change', (e) => {
    if (e.target.name === 'product') {
      state.selectedId = e.target.value;
      renderSummary();
    }
  });

  $$('.qty__btn').forEach((btn) => btn.addEventListener('click', () => {
    const input = $('#qty');
    const next = Math.min(20, Math.max(1, (parseInt(input.value, 10) || 1) + Number(btn.dataset.qty)));
    input.value = next;
    state.qty = next;
    renderSummary();
  }));
  $('#qty').addEventListener('input', (e) => {
    const v = Math.min(20, Math.max(1, parseInt(e.target.value, 10) || 1));
    state.qty = v;
    renderSummary();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError();

    const fd = new FormData(form);
    const customer = {
      name: (fd.get('name') || '').trim(),
      email: (fd.get('email') || '').trim(),
      phone: (fd.get('phone') || '').trim(),
      address: (fd.get('address') || '').trim(),
      postalCode: (fd.get('postalCode') || '').trim(),
      city: (fd.get('city') || '').trim()
    };

    if (!state.photoDataUrl) return showError('Dodaj zdjęcie, które mamy wydrukować na kubku.');
    if (customer.name.length < 2) return showError('Podaj imię i nazwisko.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customer.email)) return showError('Podaj poprawny adres e-mail.');
    if (customer.address.length < 3) return showError('Podaj adres dostawy.');
    if (!/^\d{2}-\d{3}$/.test(customer.postalCode)) return showError('Kod pocztowy podaj w formacie 00-000.');
    if (customer.city.length < 2) return showError('Podaj miejscowość.');
    if (!$('#terms').checked) return showError('Zaakceptuj regulamin, aby kontynuować.');

    const btn = $('#submit-order');
    btn.disabled = true;
    btn.textContent = 'Przetwarzanie…';

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer,
          items: [{ productId: state.selectedId, qty: state.qty }],
          photo: state.photoDataUrl
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Nie udało się złożyć zamówienia.');
      window.location.href = data.checkoutUrl;
    } catch (err) {
      showError(err.message);
      btn.disabled = false;
      btn.textContent = 'Przejdź do płatności →';
    }
  });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-select]');
    if (!btn) return;
    state.selectedId = btn.dataset.select;
    renderOrderProducts();
    renderSummary();
    $('#zamow').scrollIntoView({ behavior: 'smooth' });
  });
}

loadProducts();
bindPhoto();
bindForm();
