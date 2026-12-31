# adiker.eu - Personal Service Hub

> Polska wersja README znajduje się poniżej: [Przejdź do sekcji PL](#polski)

A lightweight, fast, and mobile-friendly homepage for **[adiker.eu](https://adiker.eu)**.
It gives quick access to self-hosted services, live status checks, latency display,
language and theme controls, and an accessible interface.

![Status](https://img.shields.io/badge/status-active-success)
![Stack](https://img.shields.io/badge/stack-HTML%20%7C%20CSS%20%7C%20Vanilla%20JS-informational)
![Deployment](https://img.shields.io/badge/deployment-GitHub%20Pages-blueviolet)

---

## Table of Contents

- [English](#english)
  - [Overview](#overview)
  - [Features](#features)
  - [Project Structure](#project-structure)
  - [Run Locally](#run-locally)
  - [Configuration](#configuration)
  - [Accessibility](#accessibility)
  - [AI Agent Notes](#ai-agent-notes)
  - [Deployment](#deployment)
  - [Contributing](#contributing)
- [Polski](#polski)

---

## English

### Overview

This repository contains a static single-page application used as a front page for:

- **Jellyfin**
- **FileBrowser Quantum**
- **autobrr**
- **OpenSpeedTest**
- **Muse** (Discord music bot)
- **AutoMorph**

The page is intentionally framework-free: plain HTML, CSS, and vanilla JavaScript.
That keeps it fast, portable, and easy to host on GitHub Pages or any static
server.

### Features

- Responsive service tabs with a compact status overview and one focused detail card; the entire card links to services with a web interface
- Live dashboard showing every service's status and latency as measured by this browser
- Collapsed browser-local history of the last 24 measurements with mini timelines and averages
- Health checks for all configured services
- Explicit `Checking`, `Online`, `Unreachable`, and `Unknown` service states
- Local Muse readiness probe with Discord gateway connectivity check
- Polling with warm-up measurement and failure backoff
- EN/PL language switcher
- Dark / Light / OLED themes
- Always-visible client context in the header with OS, browser, and device detection
- Keyboard-accessible tabs and visible focus states
- Responsive GitHub project cards for the four profile-pinned repositories and the LiMusic fork; each whole card is a link

### Project Structure

```text
.
├── AGENTS.md          # Canonical instructions for AI agents
├── CLAUDE.md          # Claude-specific quick context
├── CNAME              # Custom domain for GitHub Pages (adiker.eu)
├── README.md          # Project documentation
├── css/
│   └── styles.css     # Styling, themes, responsive rules
├── img/
│   ├── 505675340-c40b22c9-33da-47b7-bc4c-ce69bb5cc174.png
│   │                   # Local FileBrowser Quantum logo asset
│   └── muse-logo.png   # Local Muse logo asset
├── index.html         # Main page markup
├── index_old.html     # Legacy page backup
├── js/
│   └── app.js         # UI logic, i18n, status polling
├── tests/
│   ├── status-browser.py
│   └── status-polling.test.js
└── ops/
    ├── automorph-status/ # Caddy health-check snippet
    └── muse-status/   # Host probe, systemd/Caddy templates, and tests
```

### Run Locally

No build step is required.

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`. The page contacts the configured services.
For an offline regression check, use Node's built-in test runner with simulated
timers, fetch responses and storage. This is also part of Pages validation.

```bash
node --test tests/status-polling.test.js
```

When changing `js/app.js`, set its `?v=` in `index.html` to the first 12 hex
digits of the file's SHA-256. Pages checks this key. For an optional browser
test, stop the local server and run `python3 tests/status-browser.py` from a
clone containing commit `7dd47bf`. It uses Python Playwright and Chromium on
port 8080, primes the HTTP cache with that release and verifies the upgrade,
offline mode and back/forward cache with local responses.

### Configuration

Service endpoints are defined in `js/app.js`:

- `https://jellyfin.adiker.eu/health`
- `https://files.adiker.eu/health`
- `https://autobrr.adiker.eu/api/healthz/liveness`
- `https://speedtest.adiker.eu/health`
- `https://muse.adiker.eu/health`
- `https://automorph.adiker.eu/health`

The five existing service domains, including their error responses, advertise `Alt-Svc: h3=":8443"; ma=2592000`
for HTTP/3.
If that path becomes unavailable, use `Alt-Svc: clear` on all five service
domains, including error responses, and verify HTTPS over TCP. A browser that
cached the old alternative but cannot connect to receive an updated header may
need its network/alternative-service cache cleared or a fresh browser profile.

The AutoMorph health endpoint probes the local `/index-v2.json` and returns
only `200 {"status":"online"}` or `503 {"status":"offline"}`. It checks index
availability, not patching or scheduling. The panel remains behind Basic Auth;
the existing public index and APK paths remain available. Install the snippet as
`/etc/caddy/snippets/automorph-health.caddy` and import that absolute path inside
the AutoMorph site block before its other handlers. Validate the full Caddy
configuration and reload Caddy.
The snippet has its own error handler; merge it with an existing site error
handler if one is added later.

The Muse endpoint returns `200 {"status":"online"}` only when the local
container is running, has logged `Ready!` after its current start, and has an
established TCP connection to `gateway.discord.gg`. Otherwise it returns
`503 {"status":"offline"}`. It intentionally publishes no Discord, channel,
track, container, or failure details.

The local logo is copied from the [official Muse repository](https://github.com/museofficial/muse/blob/master/.github/logo.png).

The bridge opens its Unix socket before polling Docker or DNS. It serves
`503` until the first success, on failure and once a sample expires. Age
counts from the start of the check. The poller runs each DNS lookup in one
short-lived Python process with a three-second timeout. It kills and reaps a
stuck lookup, marks the probe offline and retries after the poll interval.
Shutdown waits for the current child to finish or time out. The socket handles
up to eight clients with a two-second request deadline. Caddy returns the same
offline JSON when the socket is unavailable or full. The unit defaults
to `MUSE_POLL_INTERVAL=5` and `MUSE_STATUS_MAX_AGE=15` seconds. Values
outside 0.1–300 seconds or invalid numbers use those defaults.

The first log read for each container ID, start time and PID checks up to
2,000 lines since that start. Later attempts check 500. The bridge remembers
an observed `Ready!` line (optionally after a success symbol) in memory for
that instance only. It checks the gateway connection and verifies the
container identity again before reporting success. If the
marker has rotated away or fallen outside the window before it was seen
(including after a bridge restart), expect `503` until a marker is observed.

**Install or upgrade Muse status.** Use Python 3.11+, the Docker CLI and
the `adiker` account with Docker group access. Back up the installed script,
unit and any existing Caddy snippet outside the import directory. For a first
install, ensure the main Caddyfile imports `/etc/caddy/conf.d/*.caddy`.
On upgrade, skip the Caddy steps if its snippet is already in place.
Run the local check once the socket exists. An initial `503` is expected.

```bash
sudo install -Dm755 ops/muse-status/muse_status.py /usr/local/lib/muse-status/muse_status.py
sudo install -Dm644 ops/muse-status/muse-status.service /etc/systemd/system/muse-status.service
sudo systemctl daemon-reload
sudo systemctl enable muse-status.service
sudo systemctl restart muse-status.service
sudo -u caddy curl -i --max-time 2 --unix-socket /run/muse-status/status.sock http://localhost/health
sudo install -Dm644 ops/muse-status/Caddyfile /etc/caddy/conf.d/muse-status.caddy
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

**Rollback.** Restore the previous script and unit, run `sudo systemctl daemon-reload`
and `sudo systemctl restart muse-status.service`, then repeat the socket check.
For a first install, use `sudo systemctl disable --now muse-status.service`,
remove only the newly installed files and run `sudo systemctl daemon-reload`.
If Caddy changed, restore its previous configuration and repeat validation
and reload. Leave the Muse container running.

Run the probe tests with fake dependencies and temporary sockets.

```bash
python3 -m unittest discover -s ops/muse-status -p 'test_*.py'
```

#### Status checks and local history

The page checks each service independently, with at most one pending request
per service. Hiding the tab, leaving the page or going offline stops polling.
When the page is visible and connected again, including after a back/forward
cache restore, checks resume immediately. Cancelled checks leave no history.

- HTTP errors such as 503 show **Unreachable** and count as failures in history.
  A network error, a 2.5-second timeout or an offline browser shows **Unknown**.
  Only HTTP results update the last check time.
- Retries wait 10, 20, 40, then 60 seconds. After startup, resume or a failure,
  the first success confirms **Online** without recording a latency or history
  entry. The next check follows 800 ms later, then every 15 seconds. Latency
  averages up to three recent samples and resets after interruptions.
- Each service keeps up to 24 measurements from the last 48 hours. Invalid
  preferences default to English and Dark. If storage is blocked, preferences
  and history stay in memory while this page is open.

The page uses these `localStorage` keys.

- `adiker.theme`
- `adiker.lang`
- `adiker.statusHistory.v1`

The projects section is a static list in `index.html`, with EN/PL descriptions
in `js/app.js`. It links to the four repositories pinned on the
[Adiker GitHub profile](https://github.com/Adiker) and the
[LiMusic fork](https://github.com/Adiker/limusic). Update the list manually when
the profile pins change; the page makes no GitHub API requests. The “See all
repositories” link opens the [full repository list](https://github.com/Adiker?tab=repositories&q=&type=&language=&sort=).

### Accessibility

- Skip link to main content
- Semantic `tablist` and `tabpanel` roles
- Keyboard navigation with left/right arrows in tabs
- `aria-live` updates for dashboard/status text
- `:focus-visible` styles
- Reduced-motion support via `prefers-reduced-motion`

### AI Agent Notes

AI agents should read [AGENTS.md](AGENTS.md) before making changes. It is the
canonical source for repository guardrails, Git workflow, branch naming, commit
style, and verification rules.

Claude-specific quick context is available in [CLAUDE.md](CLAUDE.md). If
`CLAUDE.md` conflicts with `AGENTS.md`, follow `AGENTS.md`.

### Deployment

The project is designed for static hosting, especially GitHub Pages. The
repository uses GitHub Actions to validate pull requests and publish the static
site from `main`.

Typical deployment flow:

1. Push changes to a branch.
2. Open a pull request to `main`.
3. Wait for the `Pages` workflow to pass.
4. Merge after review.
5. GitHub Actions publishes the runtime files to GitHub Pages.
6. Keep `CNAME` in the repository root for the custom domain mapping.

The workflow runs lightweight smoke checks: required file presence, `CNAME`
validation, JavaScript syntax validation, and a local static server check for
the HTML, CSS, JavaScript, and local image asset.

In repository settings, set GitHub Pages to use **GitHub Actions** as the build
and deployment source.

### Contributing

Contributions are welcome.

1. Fork the project.
2. Create a feature branch.
3. Commit your changes.
4. Open a pull request.

---

<a id="polski"></a>

## adiker.eu - Osobisty hub usług

Lekka, szybka i przyjazna mobilnie strona startowa dla **[adiker.eu](https://adiker.eu)**.
Zapewnia szybki dostęp do usług self-hosted, sprawdzanie ich statusu na żywo,
pomiar opóźnień oraz wygodny, dostępny interfejs.

### Przegląd

To repozytorium zawiera statyczną aplikację jednostronicową, używaną jako strona
główna dla:

- **Jellyfin**
- **FileBrowser Quantum**
- **autobrr**
- **OpenSpeedTest**
- **Muse** (bot muzyczny Discorda)
- **AutoMorph**

Strona celowo nie używa frameworków: to czysty HTML, CSS i vanilla JavaScript.
Dzięki temu pozostaje szybka, przenośna i łatwa w hostowaniu na GitHub Pages
albo dowolnym serwerze statycznym.

### Funkcje

- Responsywne zakładki usług z kompaktowym podsumowaniem i jednym aktywnym panelem szczegółów; cała karta prowadzi do usług z interfejsem WWW
- Dashboard pokazujący status i opóźnienie każdej usługi, mierzone z tej przeglądarki
- Zwijana lokalna historia ostatnich 24 pomiarów z mini-timeline i średnim opóźnieniem
- Health checki dla wszystkich skonfigurowanych usług
- Jawne stany usług: `Checking`, `Online`, `Unreachable` i `Unknown`
- Lokalna sonda gotowości Muse ze sprawdzeniem połączenia z gateway Discorda
- Odpytywanie z pomiarem rozgrzewkowym i backoffem przy błędach
- Przełącznik języka EN/PL
- Motywy Dark / Light / OLED
- Zawsze widoczne w nagłówku informacje o kliencie: OS, przeglądarka i typ urządzenia
- Zakładki dostępne z klawiatury i czytelne stany focus
- Responsywne karty GitHub z czterema przypiętymi repozytoriami i forkiem LiMusic; cała karta jest linkiem

### Struktura projektu

```text
.
├── AGENTS.md          # Kanoniczne instrukcje dla agentów AI
├── CLAUDE.md          # Szybki kontekst specyficzny dla Claude
├── CNAME              # Własna domena dla GitHub Pages (adiker.eu)
├── README.md          # Dokumentacja projektu
├── css/
│   └── styles.css     # Style, motywy, reguły responsywne
├── img/
│   ├── 505675340-c40b22c9-33da-47b7-bc4c-ce69bb5cc174.png
│   │                   # Lokalny zasób logo FileBrowser Quantum
│   └── muse-logo.png   # Lokalny zasób logo Muse
├── index.html         # Główny markup strony
├── index_old.html     # Kopia starszej wersji strony
├── js/
│   └── app.js         # Logika UI, i18n, odpytywanie statusów
├── tests/
│   ├── status-browser.py
│   └── status-polling.test.js
└── ops/
    ├── automorph-status/ # Fragment Caddy dla statusu
    └── muse-status/   # Sonda hosta, szablony systemd/Caddy i testy
```

### Uruchom lokalnie

Nie wymaga builda.

```bash
python3 -m http.server 8080
```

Następnie otwórz `http://localhost:8080`. Strona łączy się ze skonfigurowanymi
usługami. Test regresji działa bez sieci, korzysta z mechanizmu testów wbudowanego
w Node i symuluje zegar, odpowiedzi `fetch` oraz pamięć przeglądarki. Uruchamia
go też walidacja Pages.

```bash
node --test tests/status-polling.test.js
```

Po zmianie `js/app.js` ustaw jego parametr `?v=` w `index.html` na pierwsze
12 znaków szesnastkowych sumy SHA-256 pliku. Pages sprawdza ten klucz.
Aby wykonać opcjonalny test przeglądarkowy, zatrzymaj lokalny serwer i uruchom
`python3 tests/status-browser.py` w repozytorium z commitem `7dd47bf`.
Test używa Playwright dla Pythona i Chromium oraz lokalnego serwera na porcie
8080. Zapisuje poprzednią wersję w pamięci podręcznej i sprawdza aktualizację,
tryb offline i powrót z BFCache na lokalnych odpowiedziach.

### Konfiguracja

Endpointy usług są zdefiniowane w `js/app.js`:

- `https://jellyfin.adiker.eu/health`
- `https://files.adiker.eu/health`
- `https://autobrr.adiker.eu/api/healthz/liveness`
- `https://speedtest.adiker.eu/health`
- `https://muse.adiker.eu/health`
- `https://automorph.adiker.eu/health`

Odpowiedzi pięciu wcześniejszych usług, także błędy, ogłaszają dla HTTP/3
`Alt-Svc: h3=":8443"; ma=2592000`. Jeśli ta ścieżka przestanie działać, ustaw
`Alt-Svc: clear` dla wszystkich pięciu domen usług, również w odpowiedziach
błędów, i sprawdź HTTPS przez TCP. Jeśli przeglądarka zapamiętała poprzedni
adres i nie może połączyć się z usługą, aby odebrać nowy nagłówek, wyczyść jej
pamięć sieciową/alternatywnych usług albo użyj nowego profilu przeglądarki.

Endpoint AutoMorph sprawdza lokalny `/index-v2.json` i zwraca wyłącznie
`200 {"status":"online"}` albo `503 {"status":"offline"}`. Sprawdza dostępność
indeksu, a nie działanie patchowania lub harmonogramu. Panel nadal jest chroniony
Basic Auth; istniejące publiczne ścieżki indeksu i APK pozostają dostępne.
Zainstaluj fragment jako `/etc/caddy/snippets/automorph-health.caddy` i zaimportuj
tę ścieżkę wewnątrz bloku AutoMorph przed pozostałymi handlerami. Sprawdź całą
konfigurację i przeładuj Caddy.
Fragment zawiera obsługę błędów; jeśli później powstanie inna obsługa błędów
tej strony, połącz je.

Endpoint Muse zwraca `200 {"status":"online"}` tylko wtedy, gdy lokalny
kontener działa, po bieżącym uruchomieniu zalogował `Ready!` i ma aktywne
połączenie TCP z `gateway.discord.gg`. W przeciwnym razie zwraca
`503 {"status":"offline"}`. Publiczna odpowiedź nie ujawnia serwera Discord,
kanału, utworu, kontenera ani przyczyny awarii.

Lokalne logo pochodzi z [oficjalnego repozytorium Muse](https://github.com/museofficial/muse/blob/master/.github/logo.png).

Most otwiera socket Unix przed pierwszym zapytaniem do Dockera lub DNS.
Zwraca `503` do pierwszego sukcesu, po błędzie i po wygaśnięciu wyniku.
Wiek wyniku liczy się od początku pomiaru. Sonda wykonuje każde zapytanie DNS
w osobnym procesie Pythona z limitem trzech sekund. Po przekroczeniu limitu
kończy proces, odbiera jego status i oznacza usługę jako offline. Następna próba
następuje po zwykłej przerwie. Przy wyłączaniu sonda czeka na zakończenie
bieżącego procesu potomnego lub upływ limitu. Socket obsługuje do ośmiu
klientów z limitem dwóch sekund na żądanie. Przy braku socketu lub
wyczerpaniu limitu klientów Caddy zwraca ten sam JSON ze stanem offline.
Domyślne czasy w jednostce to `MUSE_POLL_INTERVAL=5` i `MUSE_STATUS_MAX_AGE=15`
sekund. Błędne liczby i wartości spoza zakresu 0,1–300 sekund przywracają
odpowiednie wartości domyślne.

Dla każdej kombinacji ID kontenera, czasu startu i PID pierwszy odczyt obejmuje
do 2000 ostatnich linii logu od tego startu. Kolejne próby obejmują 500 linii.
Most zapamiętuje linię zaczynającą się od `Ready!` (opcjonalnie po symbolu
sukcesu) tylko dla tej instancji, w pamięci procesu. Przed potwierdzeniem
gotowości sprawdza połączenie z bramą i tożsamość kontenera. Gdy rotacja
usunęła wpis lub wypadł on poza zakres przed odczytem (także po restarcie
mostu), odpowiedzią będzie `503` do czasu zaobserwowania markera.

**Instalacja lub aktualizacja statusu Muse.** Potrzebne są Python 3.11+, klient
Docker CLI i konto `adiker` z dostępem do grupy `docker`. Zachowaj kopie skryptu,
jednostki i istniejącego fragmentu Caddy poza katalogiem importów. Przy pierwszej
instalacji upewnij się, że główny Caddyfile importuje `/etc/caddy/conf.d/*.caddy`.
Przy aktualizacji pomiń kroki Caddy, jeśli fragment jest już zainstalowany.
Wykonaj lokalny test po utworzeniu socketu. Początkowe `503` jest oczekiwane.

```bash
sudo install -Dm755 ops/muse-status/muse_status.py /usr/local/lib/muse-status/muse_status.py
sudo install -Dm644 ops/muse-status/muse-status.service /etc/systemd/system/muse-status.service
sudo systemctl daemon-reload
sudo systemctl enable muse-status.service
sudo systemctl restart muse-status.service
sudo -u caddy curl -i --max-time 2 --unix-socket /run/muse-status/status.sock http://localhost/health
sudo install -Dm644 ops/muse-status/Caddyfile /etc/caddy/conf.d/muse-status.caddy
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

**Wycofanie zmian.** Przywróć poprzedni skrypt i jednostkę, wykonaj
`sudo systemctl daemon-reload` oraz `sudo systemctl restart muse-status.service`
i powtórz test socketu. Przy wycofaniu pierwszej instalacji wykonaj
`sudo systemctl disable --now muse-status.service`, usuń tylko dodane pliki
i wykonaj `sudo systemctl daemon-reload`. Jeśli zmieniła się konfiguracja Caddy,
przywróć poprzednią, powtórz walidację i przeładowanie. Pozostaw kontener Muse
uruchomiony.

Uruchom testy sondy z atrapami zależności i tymczasowymi socketami.

```bash
python3 -m unittest discover -s ops/muse-status -p 'test_*.py'
```

#### Sprawdzanie statusu i lokalna historia

Strona sprawdza każdą usługę osobno. Na usługę przypada najwyżej jedno trwające
żądanie. Ukrycie karty, opuszczenie strony lub utrata sieci wstrzymuje pomiary.
Gdy strona znów jest widoczna i ma połączenie, od razu wznawia sprawdzanie.
Dotyczy to też powrotu z pamięci podręcznej przeglądarki (bfcache). Anulowane
żądania nie zostawiają wpisów w historii.

- Błędy HTTP, np. 503, dają status **Brak odpowiedzi** i trafiają do historii
  jako awarie. Błąd sieci, przekroczenie limitu 2,5 s lub tryb offline oznaczają
  status **Nieznany**. Tylko odpowiedź HTTP zmienia czas ostatniej aktualizacji.
- Kolejne próby następują po 10, 20, 40, a następnie 60 sekundach. Po starcie,
  wznowieniu lub błędzie pierwszy sukces potwierdza status **Online** bez
  zapisywania opóźnienia i wpisu w historii. Następny pomiar następuje po 800 ms,
  a kolejne co 15 sekund. Opóźnienie to średnia z maksymalnie trzech ostatnich
  próbek. Po przerwie strona zbiera je od nowa.
- Historia każdej usługi obejmuje do 24 pomiarów z ostatnich 48 godzin. W razie
  błędnych ustawień strona używa domyślnie języka angielskiego i ciemnego motywu.
  Przy zablokowanym zapisie preferencje i historia pozostają w pamięci do zamknięcia
  lub przeładowania strony.

Strona używa poniższych kluczy `localStorage`.

- `adiker.theme`
- `adiker.lang`
- `adiker.statusHistory.v1`

Sekcja projektów jest statyczną listą w `index.html`, a opisy EN/PL znajdują
się w `js/app.js`. Prowadzi do czterech repozytoriów przypiętych na
[profilu Adiker w GitHubie](https://github.com/Adiker) oraz do
[forka LiMusic](https://github.com/Adiker/limusic). Po zmianie przypiętych
repozytoriów należy ręcznie zaktualizować listę; strona nie odpytuje API GitHuba.
Link „Zobacz wszystkie repozytoria” otwiera [pełną listę repozytoriów](https://github.com/Adiker?tab=repositories&q=&type=&language=&sort=).

### Dostępność

- Link skip do głównej treści
- Semantyczne role `tablist` i `tabpanel`
- Nawigacja klawiaturą przy pomocy strzałek lewo/prawo w tabach
- Aktualizacje `aria-live` dla dashboardu i statusów
- Style `:focus-visible`
- Wsparcie dla `prefers-reduced-motion`

### Notatki dla agentów AI

Agenci AI powinni przeczytać [AGENTS.md](AGENTS.md) przed wprowadzaniem zmian.
To kanoniczne źródło zasad repozytorium, workflow Git, nazewnictwa branchy,
stylu commitów i oczekiwanej weryfikacji.

Szybki kontekst dla Claude znajduje się w [CLAUDE.md](CLAUDE.md). Jeżeli
`CLAUDE.md` jest sprzeczny z `AGENTS.md`, obowiązuje `AGENTS.md`.

### Wdrożenie

Projekt jest przygotowany pod hosting statyczny, szczególnie GitHub Pages.
Repozytorium używa GitHub Actions do walidowania pull requestów i publikowania
statycznej strony z `main`.

Typowy proces wdrożenia:

1. Wypchnij zmiany na branch.
2. Otwórz pull request do `main`.
3. Poczekaj, aż workflow `Pages` przejdzie poprawnie.
4. Zmerguj po review.
5. GitHub Actions opublikuje pliki runtime na GitHub Pages.
6. Zostaw plik `CNAME` w katalogu głównym dla mapowania własnej domeny.

Workflow wykonuje lekkie smoke checki: obecność wymaganych plików, walidację
`CNAME`, sprawdzenie składni JavaScript oraz lokalny test serwera statycznego
dla HTML, CSS, JavaScriptu i lokalnego obrazka.

W ustawieniach repozytorium ustaw GitHub Pages na źródło builda i wdrożenia
**GitHub Actions**.

### Współtworzenie

Wkład jest mile widziany.

1. Zrób fork projektu.
2. Utwórz branch z funkcją albo poprawką.
3. Zacommituj zmiany.
4. Otwórz pull request.

---

## License

MIT
