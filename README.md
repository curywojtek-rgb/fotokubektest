# ☕ FotoKubek – sklep z kubkami ze zdjęciem

Kompletny sklep: strona sprzedaży, formularz zamówienia z uploadem zdjęcia, płatności
(Stripe lub tryb testowy) oraz panel administratora.

**Zero zależności** – wystarczy Node.js ≥ 18, bez `npm install`.

## Co jest w środku

| Plik | Rola |
|---|---|
| `server.js` | Serwer HTTP, API, sesje admina, zapis zdjęć i zamówień |
| `public/index.html` | Strona sklepu |
| `public/admin.html` | Panel administratora (`/admin`) |
| `public/platnosc.html` | Strona płatności testowej |
| `public/sukces.html` / `anulowano.html` | Strony po płatności |
| `data/products.json` | Produkty (tworzone automatycznie) |
| `data/orders.json` | Zamówienia (tworzone automatycznie) |
| `uploads/` | Zdjęcia od klientów |

## Uruchomienie lokalne

```bash
node server.js
```

Sklep: http://localhost:3000
Panel admina: http://localhost:3000/admin

## Logowanie do panelu admina

| Login | Hasło | Rola |
|---|---|---|
| `admin` | `jbl123troche` | Administrator |
| `wojtula` | `wojtek12!` | Właściciel |

Konta tworzą się przy pierwszym uruchomieniu w `data/users.json` (hasła są hashowane).
Możesz je nadpisać zmiennymi `ADMIN_USER`, `ADMIN_PASS`, `OWNER_USER`, `OWNER_PASS` w `.env`
(usuń wtedy `data/users.json`, aby konta zostały utworzone od nowa).

⚠️ Zmień hasła przed publikacją.

## Konfiguracja (.env)

Skopiuj `.env.example` jako `.env` i uzupełnij:

```
BASE_URL=http://localhost:3000
ADMIN_USER=admin
ADMIN_PASS=jbl123troche
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

Bez kluczy Stripe sklep działa w **trybie testowym** – płatność jest symulowana,
żeby cały proces dało się sprawdzić od początku do końca.

## Płatności Stripe (BLIK, karta, przelew)

1. Załóż konto na [stripe.com](https://stripe.com) i przejdź do trybu testowego.
2. Skopiuj **Secret key** z https://dashboard.stripe.com/test/apikeys do `STRIPE_SECRET_KEY`.
3. Po wdrożeniu dodaj webhook: Dashboard → Developers → Webhooks → Add endpoint
   - URL: `https://TWOJ-ADRES/api/stripe/webhook`
   - Zdarzenie: `checkout.session.completed`
   - Skopiuj **Signing secret** do `STRIPE_WEBHOOK_SECRET`.
4. W `BASE_URL` ustaw publiczny adres sklepu.
5. Gdy wszystko działa w trybie testowym, przełącz Stripe na tryb produkcyjny
   i podmien klucze na „live”.

> Alternatywa dla Stripe w Polsce: Przelewy24 / PayU / Tpay – wymagają konta firmowego.
> Stripe też wymaga zweryfikowanego konta, ale działa też w trybie testowym od razu.

## Darmowy hosting (Render)

1. Wrzuć folder na GitHub (nowe repozytorium).
2. Wejdź na [render.com](https://render.com) → **New → Web Service** → połącz repozytorium.
3. Ustawienia:
   - Runtime: **Node**
   - Build Command: *(puste)*
   - Start Command: `node server.js`
4. W sekcji **Environment** dodaj zmienne z `.env`
   (`BASE_URL` = adres przydzielony przez Render, np. `https://fotokubek.onrender.com`,
   `ADMIN_PASS`, klucze Stripe…).
5. Deploy. Gotowe – sklep i `/admin` działają pod publicznym adresem.

Uwagi do hostingu:
- Zdjęcia i zamówienia zapisują się na dysku serwera. Na darmowych planach dysk bywa
  ulotny (restart = utrata danych). Przy realnej sprzedaży podłącz trwały dysk
  (Render Disk) lub bazę (np. Supabase).
- Darmowy plan Rendera „zasypia” po braku ruchu – pierwsze wejście może trwać ~30 s.

## Bezpieczeństwo

- Hasło admina jest domyślnie słabe (zgodnie z życzeniem) – **zmień je** przed publikacją.
- Sesje admina wygasają po 12 h, logowanie ma limit prób.
- Wszystko działa po HTTP lokalnie; na hostingu użyj HTTPS (Render daje je domyślnie).
- Zdjęcia klientów trzymaj tylko tak długo, jak potrzebujesz – to dane osobowe.
