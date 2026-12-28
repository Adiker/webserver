const THEME_KEY = 'adiker.theme';
const LANG_KEY = 'adiker.lang';
const STATUS_HISTORY_KEY = 'adiker.statusHistory.v1';
const THEME_ORDER = ['dark', 'light', 'oled'];
const HISTORY_LIMIT = 24;
const HISTORY_MAX_AGE = 48 * 60 * 60 * 1000;
const REQUEST_TIMEOUT = 2500;
const MIN_STABLE_SAMPLES = 6;

let currentTheme = 'dark';
let currentLang = 'en';
let polling = false;
let __animTheme = false;
let lastCheckAt = null;
let _saveTimer = null;

const DETECTED_OS = detectClientOS();
const DETECTED_BROWSER = detectClientBrowser();
const DETECTED_DEVICE = detectClientDevice();

const SERVICES = [
    { key: 'jf', url: 'https://jellyfin.adiker.eu/health' },
    { key: 'fb', url: 'https://files.adiker.eu/health' },
    { key: 'ab', url: 'https://autobrr.adiker.eu/api/healthz/liveness' },
    { key: 'st', url: 'https://speedtest.adiker.eu/health' },
    { key: 'mu', url: 'https://muse.adiker.eu/health' },
    { key: 'am', url: 'https://automorph.adiker.eu/health' }
];

const SERVICE_STATE = Object.fromEntries(SERVICES.map(({ key }) => [key, {
    status: 'unknown',
    latency: null,
    latencySamples: [],
    warmedUp: false,
    failCount: 0,
    history: [],
    timer: null,
    cancel: null
}]));

const STR = {
    en: {
        documentTitle: 'Homepage',
        nav: {
            jellyfin: 'Jellyfin',
            filebrowser: 'Filebrowser',
            autobrr: 'Autobrr',
            openspeedtest: 'OpenSpeedTest',
            muse: 'Muse',
            automorph: 'AutoMorph'
        },
        navCompact: {
            jellyfin: 'Jellyfin',
            filebrowser: 'Files',
            autobrr: 'autobrr',
            openspeedtest: 'Speed',
            muse: 'Muse',
            automorph: 'AutoMorph'
        },
        subtitle: 'My Playground',
        availability: 'Usually available: 9:00 AM – 1:00 AM CEST',
        ui: {
            theme: 'Theme',
            themeTitle: 'Toggle theme',
            language: 'Language',
            sections: 'Sections',
            services: 'Service details',
            skipLink: 'Skip to main content',
            clientInfo: 'This device',
            latency: 'Latency',
            source: 'Measured from this browser',
            dark: 'Dark',
            light: 'Light',
            oled: 'OLED'
        },
        dashboard: {
            title: 'Service status',
            sub: 'Live measurements from this browser',
            overall: 'online',
            checking: 'Checking…',
            unreachable: 'unreachable',
            unknown: 'No current data',
            lastCheck: 'Last update',
            notYet: '--',
            historyTitle: 'Recent measurements (last 24)',
            avgLatency: 'Avg',
            noData: 'No data yet',
            collecting: 'Collecting data',
            stable: 'Stable',
            recovering: 'Recovering',
            issues: 'Issues detected'
        },
        jf: { title: 'Jellyfin', sub: 'Your media server', open: 'Open Jellyfin in a new tab', short: 'Jellyfin' },
        fb: { title: 'FileBrowser Quantum', sub: 'Your file manager', open: 'Open FileBrowser Quantum in a new tab', short: 'FileBrowser' },
        ab: { title: 'autobrr', sub: 'Automated torrent management', open: 'Open autobrr in a new tab', short: 'autobrr' },
        st: { title: 'OpenSpeedTest', sub: 'Network speed test', open: 'Open OpenSpeedTest in a new tab', short: 'OpenSpeedTest' },
        mu: { title: 'Muse', sub: 'Discord music bot', note: 'Status only · no web interface', short: 'Muse' },
        am: { title: 'AutoMorph', sub: 'Android app patching', open: 'Open AutoMorph in a new tab', short: 'AutoMorph' },
        projects: {
            eyebrow: 'OPEN SOURCE / GITHUB',
            title: 'Selected projects',
            sub: 'Things I build and share',
            profile: 'See all repositories ↗',
            pinned: 'PINNED',
            fork: 'FEATURED FORK',
            open: 'Open {name} on GitHub in a new tab',
            descriptions: {
                limusic: 'Native YouTube Music client with managed offline downloads.',
                'keyboard-volume-app': 'Control the volume of individual Linux apps with keyboard shortcuts.',
                meteolens: 'Explore Polish weather and hydrological data on interactive maps.',
                iconpack: 'Convert Android icon packs into MIUI and HyperOS MTZ themes locally.',
                webserver: 'The source for this service hub, with live status and theme controls.'
            }
        },
        status: { checking: 'Checking…', online: 'Online', unreachable: 'Unreachable', unknown: 'Unknown' },
        statusSource: 'Status measured from this browser',
        pc: {
            osPrefix: 'OS',
            browserPrefix: 'Browser',
            devicePrefix: 'Device',
            os: {
                windows: 'Windows',
                android: 'Android',
                ios: 'iOS',
                macos: 'macOS',
                linux: 'Linux',
                other: 'Other'
            },
            browser: {
                chrome: 'Chrome',
                edge: 'Microsoft Edge',
                brave: 'Brave',
                vivaldi: 'Vivaldi',
                arc: 'Arc',
                firefox: 'Firefox',
                safari: 'Safari',
                opera: 'Opera',
                samsung: 'Samsung Internet',
                yandex: 'Yandex Browser',
                duckduckgo: 'DuckDuckGo Browser',
                ie: 'Internet Explorer',
                other: 'Other'
            },
            device: {
                phone: 'Phone',
                tablet: 'Tablet',
                desktop: 'Desktop',
                other: 'Other'
            }
        },
        footer: { served: 'Served by GitHub/Caddy', campaign: 'Keep Android Open' }
    },
    pl: {
        documentTitle: 'Strona główna',
        nav: {
            jellyfin: 'Jellyfin',
            filebrowser: 'Filebrowser',
            autobrr: 'Autobrr',
            openspeedtest: 'OpenSpeedTest',
            muse: 'Muse',
            automorph: 'AutoMorph'
        },
        navCompact: {
            jellyfin: 'Jellyfin',
            filebrowser: 'Pliki',
            autobrr: 'autobrr',
            openspeedtest: 'Speed',
            muse: 'Muse',
            automorph: 'AutoMorph'
        },
        subtitle: 'Mój plac zabaw',
        availability: 'Zwykle dostępny: 09:00 – 01:00 CEST',
        ui: {
            theme: 'Motyw',
            themeTitle: 'Przełącz motyw',
            language: 'Język',
            sections: 'Sekcje',
            services: 'Szczegóły usług',
            skipLink: 'Przejdź do treści głównej',
            clientInfo: 'To urządzenie',
            latency: 'Opóźnienie',
            source: 'Pomiar z tej przeglądarki',
            dark: 'Ciemny',
            light: 'Jasny',
            oled: 'OLED'
        },
        dashboard: {
            title: 'Status usług',
            sub: 'Bieżące pomiary z tej przeglądarki',
            overall: 'online',
            checking: 'Sprawdzanie…',
            unreachable: 'bez odpowiedzi',
            unknown: 'Brak bieżących danych',
            lastCheck: 'Ostatnia aktualizacja',
            notYet: '--',
            historyTitle: 'Ostatnie pomiary (24)',
            avgLatency: 'Śr.',
            noData: 'Brak danych',
            collecting: 'Zbieranie danych',
            stable: 'Stabilnie',
            recovering: 'Wraca do normy',
            issues: 'Wykryto problemy'
        },
        jf: { title: 'Jellyfin', sub: 'Twój serwer multimediów', open: 'Otwórz Jellyfin w nowej karcie', short: 'Jellyfin' },
        fb: { title: 'FileBrowser Quantum', sub: 'Twój menedżer plików', open: 'Otwórz FileBrowsera Quantum w nowej karcie', short: 'FileBrowser' },
        ab: { title: 'autobrr', sub: 'Automatyzacja torrentów', open: 'Otwórz autobrr w nowej karcie', short: 'autobrr' },
        st: { title: 'OpenSpeedTest', sub: 'Test prędkości sieci', open: 'Otwórz OpenSpeedTest w nowej karcie', short: 'OpenSpeedTest' },
        mu: { title: 'Muse', sub: 'Bot muzyczny Discorda', note: 'Tylko status · brak interfejsu WWW', short: 'Muse' },
        am: { title: 'AutoMorph', sub: 'Modyfikowanie aplikacji Android', open: 'Otwórz AutoMorph w nowej karcie', short: 'AutoMorph' },
        projects: {
            eyebrow: 'OPEN SOURCE / GITHUB',
            title: 'Wybrane projekty',
            sub: 'Projekty, które tworzę i udostępniam',
            profile: 'Zobacz wszystkie repozytoria ↗',
            pinned: 'PRZYPIĘTY',
            fork: 'WYRÓŻNIONY FORK',
            open: 'Otwórz {name} na GitHubie w nowej karcie',
            descriptions: {
                limusic: 'Natywny klient YouTube Music z pobieraniem utworów do słuchania offline.',
                'keyboard-volume-app': 'Steruj głośnością poszczególnych aplikacji w Linuksie skrótami klawiszowymi.',
                meteolens: 'Przeglądaj dane pogodowe i hydrologiczne Polski na interaktywnych mapach.',
                iconpack: 'Lokalnie konwertuj paczki ikon Androida na motywy MTZ dla MIUI i HyperOS.',
                webserver: 'Kod tego huba usług, ze statusem na żywo i przełączaniem motywów.'
            }
        },
        status: { checking: 'Sprawdzanie…', online: 'Online', unreachable: 'Brak odpowiedzi', unknown: 'Nieznany' },
        statusSource: 'Status mierzony z tej przeglądarki',
        pc: {
            osPrefix: 'OS',
            browserPrefix: 'Przeglądarka',
            devicePrefix: 'Urządzenie',
            os: {
                windows: 'Windows',
                android: 'Android',
                ios: 'iOS',
                macos: 'macOS',
                linux: 'Linux',
                other: 'Inny'
            },
            browser: {
                chrome: 'Chrome',
                edge: 'Microsoft Edge',
                brave: 'Brave',
                vivaldi: 'Vivaldi',
                arc: 'Arc',
                firefox: 'Firefox',
                safari: 'Safari',
                opera: 'Opera',
                samsung: 'Samsung Internet',
                yandex: 'Yandex Browser',
                duckduckgo: 'DuckDuckGo Browser',
                ie: 'Internet Explorer',
                other: 'Inna'
            },
            device: {
                phone: 'Telefon',
                tablet: 'Tablet',
                desktop: 'Komputer',
                other: 'Inne'
            }
        },
        footer: { served: 'Hostowane przez GitHub/Caddy', campaign: 'Keep Android Open' }
    }
};

function detectClientOS() {
    const uaDataPlatform = navigator.userAgentData && typeof navigator.userAgentData.platform === 'string'
        ? navigator.userAgentData.platform
        : '';
    const platform = typeof navigator.platform === 'string' ? navigator.platform : '';
    const userAgent = typeof navigator.userAgent === 'string' ? navigator.userAgent : '';
    const source = `${uaDataPlatform} ${platform} ${userAgent}`.toLowerCase();

    if (source.includes('android')) return 'android';
    if (source.includes('iphone') || source.includes('ipad') || source.includes('ipod') || source.includes('ios')) return 'ios';
    if (source.includes('mac')) return 'macos';
    if (source.includes('win')) return 'windows';
    if (source.includes('linux') || source.includes('x11')) return 'linux';
    return 'other';
}

function detectClientBrowser() {
    const userAgent = typeof navigator.userAgent === 'string' ? navigator.userAgent.toLowerCase() : '';
    const brands = Array.isArray(navigator.userAgentData?.brands)
        ? navigator.userAgentData.brands.map((b) => String(b.brand || '').toLowerCase())
        : [];

    const hasBrand = (name) => brands.some((b) => b.includes(name));

    const BROWSER_RULES = [
        { key: 'edge', brand: ['microsoft edge'], ua: ['edg/'] },
        { key: 'opera', brand: ['opera'], ua: ['opr/', 'opera'] },
        { key: 'vivaldi', brand: ['vivaldi'], ua: ['vivaldi'] },
        { key: 'brave', brand: ['brave'], ua: ['brave'] },
        { key: 'arc', brand: ['arc'], ua: [' arc/'] },
        { key: 'duckduckgo', brand: ['duckduckgo'], ua: ['duckduckgo'] },
        { key: 'yandex', brand: ['yandex'], ua: ['yabrowser'] },
        { key: 'samsung', brand: ['samsung internet'], ua: ['samsungbrowser'] },
        { key: 'ie', brand: [], ua: ['trident/', 'msie'] },
        { key: 'firefox', brand: ['firefox'], ua: ['firefox/'] }
    ];

    const matchedRule = BROWSER_RULES.find((rule) => {
        const byBrand = rule.brand.some((name) => hasBrand(name));
        const byUA = rule.ua.some((token) => userAgent.includes(token));
        return byBrand || byUA;
    });

    if (matchedRule) return matchedRule.key;

    const isSafari = (hasBrand('safari') || userAgent.includes('safari/'))
        && !userAgent.includes('chrome/')
        && !userAgent.includes('chromium')
        && !userAgent.includes('crios/')
        && !userAgent.includes('edg/')
        && !userAgent.includes('opr/')
        && !userAgent.includes('vivaldi');

    if (isSafari) return 'safari';
    if (hasBrand('google chrome') || hasBrand('chromium') || userAgent.includes('chrome/') || userAgent.includes('crios/')) return 'chrome';

    return 'other';
}

function detectClientDevice() {
    const userAgent = typeof navigator.userAgent === 'string' ? navigator.userAgent.toLowerCase() : '';
    const uaMobile = typeof navigator.userAgentData?.mobile === 'boolean' ? navigator.userAgentData.mobile : null;

    if (uaMobile === true) return 'phone';

    if (userAgent.includes('ipad') || userAgent.includes('tablet') || userAgent.includes('sm-t') || userAgent.includes('tab')) {
        return 'tablet';
    }

    if (userAgent.includes('mobi') || userAgent.includes('iphone') || userAgent.includes('android')) {
        return 'phone';
    }

    if (uaMobile === false) return 'desktop';
    if (userAgent.includes('windows') || userAgent.includes('macintosh') || userAgent.includes('linux') || userAgent.includes('x11')) {
        return 'desktop';
    }

    return 'other';
}

function readStorage(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeStorage(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Preferences and history remain available in memory for this page.
    }
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

function setTabLabel(id, fullLabel, compactLabel) {
    const tab = document.getElementById(id);
    if (!tab) return;

    const full = tab.querySelector('.tab-label-full');
    const compact = tab.querySelector('.tab-label-compact');
    if (full) full.textContent = fullLabel;
    if (compact) compact.textContent = compactLabel;
    tab.setAttribute('aria-label', fullLabel);
}

function getServiceLabel(key, lang = currentLang) {
    const L = STR[lang] || STR.en;
    if (L[key] && L[key].short) return L[key].short;
    const service = SERVICES.find((s) => s.key === key);
    return service ? new URL(service.url).hostname : key;
}

function recentHistory(entries) {
    const now = Date.now();
    return entries.filter((entry) => entry && typeof entry.online === 'boolean'
        && Number.isFinite(entry.at) && entry.at >= now - HISTORY_MAX_AGE && entry.at <= now)
        .slice(-HISTORY_LIMIT);
}

function loadStatusHistory() {
    let parsed;
    try {
        parsed = JSON.parse(readStorage(STATUS_HISTORY_KEY));
    } catch {
        return;
    }

    SERVICES.forEach(({ key }) => {
        if (!Array.isArray(parsed?.[key])) return;
        SERVICE_STATE[key].history = recentHistory(parsed[key]).map(({ at, online, latency }) => ({
            at,
            online,
            latency: online && Number.isFinite(latency) && latency >= 0 && latency <= REQUEST_TIMEOUT
                ? latency : null
        }));
    });
}

function saveStatusHistory() {
    const history = {};
    SERVICES.forEach(({ key }) => {
        history[key] = recentHistory(SERVICE_STATE[key].history);
    });
    writeStorage(STATUS_HISTORY_KEY, JSON.stringify(history));
}

function scheduleSaveHistory() {
    if (_saveTimer !== null) return;
    _saveTimer = setTimeout(() => {
        _saveTimer = null;
        saveStatusHistory();
    }, 30000);
}

function flushSaveHistory() {
    if (_saveTimer === null) return;
    clearTimeout(_saveTimer);
    _saveTimer = null;
    saveStatusHistory();
}

function addStatusHistoryEntry(key, ok, latency) {
    const state = SERVICE_STATE[key];
    if (!state) return;

    state.history.push({
        at: Date.now(),
        online: !!ok,
        latency: Number.isFinite(latency) ? latency : null
    });

    if (state.history.length > HISTORY_LIMIT) state.history.shift();
    scheduleSaveHistory();
}

function getAverageHistoryLatency(history) {
    const samples = history
        .filter((entry) => entry.online && Number.isFinite(entry.latency))
        .map((entry) => entry.latency);

    if (!samples.length) return null;
    const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
    return Math.round(avg);
}

function getHistorySummaryType(history) {
    if (!history.length) return 'noData';

    const recent = history.slice(-6);
    const failures = recent.filter((entry) => !entry.online).length;
    const lastOnline = history[history.length - 1].online;

    if (failures >= 2) return 'issues';
    if (failures === 0 && history.length < MIN_STABLE_SAMPLES) return 'collecting';
    if (failures === 0) return 'stable';
    return lastOnline ? 'recovering' : 'issues';
}

function getHistorySummary(history, L) {
    return L.dashboard[getHistorySummaryType(history)];
}

function renderHistoryTimeline(key, lang, L) {
    const state = SERVICE_STATE[key];
    if (!state) return;

    state.history = recentHistory(state.history);
    const history = state.history;
    const label = getServiceLabel(key, lang);
    const summaryType = getHistorySummaryType(history);
    const summary = L.dashboard[summaryType];
    const avgLatency = getAverageHistoryLatency(history);
    const onlineCount = history.filter((entry) => entry.online).length;
    const unreachableCount = history.length - onlineCount;

    setText(`history-${key}-name`, label);
    const summaryEl = document.getElementById(`history-${key}-summary`);
    if (summaryEl) {
        summaryEl.textContent = summary;
        summaryEl.classList.remove('is-stable', 'is-collecting', 'is-recovering', 'is-issues');
        if (summaryType !== 'noData') summaryEl.classList.add(`is-${summaryType}`);
    }
    setText(`history-${key}-avg`, `${L.dashboard.avgLatency}: ${avgLatency ?? '--'} ms`);

    const line = document.getElementById(`history-${key}-line`);
    if (!line) return;

    if (line.children.length !== HISTORY_LIMIT) {
        line.innerHTML = '';
        for (let i = 0; i < HISTORY_LIMIT; i += 1) {
            const segment = document.createElement('span');
            segment.className = 'history-segment';
            segment.setAttribute('aria-hidden', 'true');
            line.appendChild(segment);
        }
    }

    const timeOpts = { hour: '2-digit', minute: '2-digit' };
    const locale = lang === 'pl' ? 'pl-PL' : 'en-GB';
    for (let i = 0; i < HISTORY_LIMIT; i += 1) {
        const segment = line.children[i];
        const entry = history[i];
        segment.classList.remove('is-online', 'is-unreachable', 'is-unknown');
        if (!entry) {
            segment.classList.add('is-unknown');
            segment.title = L.dashboard.noData;
        } else {
            segment.classList.add(entry.online ? 'is-online' : 'is-unreachable');
            const time = new Date(entry.at).toLocaleTimeString(locale, timeOpts);
            const status = entry.online ? L.status.online : L.status.unreachable;
            segment.title = entry.online && entry.latency != null
                ? `${status} — ${entry.latency} ms — ${time}`
                : `${status} — ${time}`;
        }
    }

    const ariaText = history.length
        ? `${label}: ${summary}. ${onlineCount} ${L.status.online}, ${unreachableCount} ${L.status.unreachable}, ${L.dashboard.avgLatency}: ${avgLatency ?? L.dashboard.notYet} ms`
        : `${label}: ${L.dashboard.noData}`;
    line.setAttribute('aria-label', ariaText);
}

function renderPcStatus(lang = currentLang) {
    const L = STR[lang] || STR.en;
    const pcStatus = document.getElementById('pc-status');
    if (!pcStatus) return;

    const osLabel = L.pc.os[DETECTED_OS] || L.pc.os.other;
    const browserLabel = L.pc.browser[DETECTED_BROWSER] || L.pc.browser.other;
    const deviceLabel = L.pc.device[DETECTED_DEVICE] || L.pc.device.other;
    pcStatus.innerHTML = `
        <span class="client-metric" aria-label="${L.pc.osPrefix}: ${osLabel}">
            <span class="client-key">${L.pc.osPrefix}</span><strong class="client-value">${osLabel}</strong>
        </span>
        <span class="client-metric" aria-label="${L.pc.browserPrefix}: ${browserLabel}">
            <span class="client-key">${L.pc.browserPrefix}</span><strong class="client-value">${browserLabel}</strong>
        </span>
        <span class="client-metric" aria-label="${L.pc.devicePrefix}: ${deviceLabel}">
            <span class="client-key">${L.pc.devicePrefix}</span><strong class="client-value">${deviceLabel}</strong>
        </span>
    `;
}

function renderDashboardService(key, lang, L) {
    const state = SERVICE_STATE[key];
    const row = document.getElementById(`dash-${key}-status`);
    if (!state || !row) return;

    const statusLabel = L.status[state.status] || L.status.unknown;
    row.classList.remove('status-checking', 'status-online', 'status-unreachable', 'status-unknown');
    row.classList.add(`status-${state.status}`);
    setText(`dash-${key}-name`, getServiceLabel(key, lang));
    setText(`dash-${key}-text`, statusLabel);
    setText(`dash-${key}-latency`, `${state.latency ?? '--'} ms`);
    row.setAttribute('aria-label', `${getServiceLabel(key, lang)}: ${statusLabel}. ${L.statusSource}`);
}

function renderDashboard(lang = currentLang) {
    const L = STR[lang] || STR.en;
    const total = SERVICES.length;
    const states = Object.values(SERVICE_STATE);
    const onlineCount = states.filter((s) => s.status === 'online').length;
    const checkingCount = states.filter((s) => s.status === 'checking').length;
    const unknownCount = states.filter((s) => s.status === 'unknown').length;
    const unreachableCount = states.filter((s) => s.status === 'unreachable').length;

    setText('dash-title', L.dashboard.title);
    setText('dash-sub', L.dashboard.sub);

    const overall = document.getElementById('dash-overall');
    if (overall) {
        const details = [];
        if (checkingCount) details.push(`${L.dashboard.checking} ${checkingCount}`);
        else if (unreachableCount) details.push(`${unreachableCount} ${L.dashboard.unreachable}`);
        else if (unknownCount) details.push(`${L.status.unknown}: ${unknownCount}`);
        details.push(`${onlineCount}/${total} ${L.dashboard.overall}`);
        overall.textContent = unknownCount === total ? L.dashboard.unknown : details.join(' · ');
        overall.classList.toggle('is-checking', checkingCount > 0);
        overall.classList.toggle('is-unreachable', checkingCount === 0 && unreachableCount > 0);
    }

    const lastText = lastCheckAt
        ? new Date(lastCheckAt).toLocaleTimeString(lang === 'pl' ? 'pl-PL' : 'en-GB')
        : L.dashboard.notYet;
    setText('dash-lastcheck', `${L.dashboard.lastCheck}: ${lastText}`);
    setText('history-title', L.dashboard.historyTitle);
    setText('client-title', L.ui.clientInfo);

    SERVICES.forEach((service) => {
        renderDashboardService(service.key, lang, L);
        renderHistoryTimeline(service.key, lang, L);
    });
}

function applyLang(lang) {
    currentLang = lang;
    const L = STR[lang];

    document.documentElement.lang = lang;
    document.title = `adiker.eu — ${L.documentTitle}`;
    setText('skip-link', L.ui.skipLink);
    setText('jf-title', L.jf.title);
    setText('jf-sub', L.jf.sub);
    setText('fb-title', L.fb.title);
    setText('fb-sub', L.fb.sub);
    setText('ab-title', L.ab.title);
    setText('ab-sub', L.ab.sub);
    setText('st-title', L.st.title);
    setText('st-sub', L.st.sub);
    setText('mu-title', L.mu.title);
    setText('mu-sub', L.mu.sub);
    setText('mu-note', L.mu.note);
    setText('am-title', L.am.title);
    setText('am-sub', L.am.sub);

    setText('projects-eyebrow', L.projects.eyebrow);
    setText('projects-title', L.projects.title);
    setText('projects-sub', L.projects.sub);
    setText('projects-profile', L.projects.profile);
    const projectNames = {
        limusic: 'LiMusic',
        'keyboard-volume-app': 'keyboard-volume-app',
        meteolens: 'MeteoLens',
        iconpack: 'IconPack-to-MTZ',
        webserver: 'webserver'
    };
    Object.entries(projectNames).forEach(([key, name]) => {
        setText(`project-${key}-kind`, key === 'limusic' ? L.projects.fork : L.projects.pinned);
        setText(`project-${key}-description`, L.projects.descriptions[key]);
        document.getElementById(`project-${key}`).setAttribute('aria-label', L.projects.open.replace('{name}', name));
    });

    setText('subtitle', L.subtitle);
    setText('availability', L.availability);
    setText('served', L.footer.served);
    setText('campaign-link', L.footer.campaign);

    const jfBtn = document.getElementById('jf-btn');
    const fbBtn = document.getElementById('fb-btn');
    const abBtn = document.getElementById('ab-btn');
    const stBtn = document.getElementById('st-btn');
    const amBtn = document.getElementById('am-btn');
    if (jfBtn) jfBtn.setAttribute('aria-label', L.jf.open);
    if (fbBtn) fbBtn.setAttribute('aria-label', L.fb.open);
    if (abBtn) abBtn.setAttribute('aria-label', L.ab.open);
    if (stBtn) stBtn.setAttribute('aria-label', L.st.open);
    if (amBtn) amBtn.setAttribute('aria-label', L.am.open);

    setTabLabel('tab-jellyfin', L.nav.jellyfin, L.navCompact.jellyfin);
    setTabLabel('tab-filebrowser', L.nav.filebrowser, L.navCompact.filebrowser);
    setTabLabel('tab-autobrr', L.nav.autobrr, L.navCompact.autobrr);
    setTabLabel('tab-speedtest', L.nav.openspeedtest, L.navCompact.openspeedtest);
    setTabLabel('tab-muse', L.nav.muse, L.navCompact.muse);
    setTabLabel('tab-automorph', L.nav.automorph, L.navCompact.automorph);

    const tabsNav = document.querySelector('nav.tabs');
    if (tabsNav) tabsNav.setAttribute('aria-label', L.ui.sections);
    const dashboardServices = document.getElementById('dashboard-services');
    if (dashboardServices) dashboardServices.setAttribute('aria-label', L.ui.services);

    const langGroup = document.querySelector('[role="group"]');
    if (langGroup) langGroup.setAttribute('aria-label', L.ui.language);

    const enBtn = document.getElementById('lang-en');
    const plBtn = document.getElementById('lang-pl');
    const langSwitch = document.querySelector('.lang-switch');
    if (enBtn) enBtn.setAttribute('aria-pressed', String(lang === 'en'));
    if (plBtn) plBtn.setAttribute('aria-pressed', String(lang === 'pl'));
    if (langSwitch) {
        langSwitch.classList.toggle('is-en', lang === 'en');
        langSwitch.classList.toggle('is-pl', lang === 'pl');
    }

    updateThemeUI(lang);
    renderPcStatus(lang);
    SERVICES.forEach((service) => setText(`${service.key}-source`, L.ui.source));
    renderDashboard(lang);
    SERVICES.forEach((service) => renderServiceCard(service.key, lang));
}

function setTheme(mode) {
    const normalizedMode = THEME_ORDER.includes(mode) ? mode : 'dark';
    document.documentElement.classList.toggle('theme-light', normalizedMode === 'light');
    document.documentElement.classList.toggle('theme-oled', normalizedMode === 'oled');

    const themeColor = normalizedMode === 'light'
        ? '#f7f9fc'
        : (normalizedMode === 'oled' ? '#000000' : '#080d14');
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) themeColorMeta.setAttribute('content', themeColor);

    currentTheme = normalizedMode;
}

const themeBtn = document.getElementById('theme-toggle');
function updateThemeUI(lang) {
    if (!themeBtn) return;
    const L = STR[lang] || STR.en;
    const mode = currentTheme;
    const icon = mode === 'light' ? '☀️' : (mode === 'oled' ? '🖤' : '🌙');
    const modeLabel = mode === 'light' ? L.ui.light : (mode === 'oled' ? L.ui.oled : L.ui.dark);
    themeBtn.setAttribute('aria-pressed', String(mode !== 'dark'));
    themeBtn.innerHTML = `<span class="emoji">${icon}</span> ${L.ui.theme}: ${modeLabel}`;
    themeBtn.title = L.ui.themeTitle;

    if (__animTheme) {
        const e = themeBtn.querySelector('.emoji');
        if (e) {
            e.classList.add('flip');
            setTimeout(() => e.classList.remove('flip'), 320);
        }
        __animTheme = false;
    }
}

function renderServiceCard(prefix, lang = currentLang) {
    const L = STR[lang] || STR.en;
    const state = SERVICE_STATE[prefix];
    if (!state) return;

    const pill = document.getElementById(`${prefix}-pill`);
    const txt = document.getElementById(`${prefix}-text`);
    const latencyEl = document.getElementById(`${prefix}-latency`);
    const label = getServiceLabel(prefix, lang);
    const statusLabel = L.status[state.status] || L.status.unknown;

    if (pill) {
        pill.classList.remove('status-checking', 'status-online', 'status-unreachable', 'status-unknown');
        pill.classList.add(`status-${state.status}`);
        pill.setAttribute('aria-label', `${label}: ${statusLabel}. ${L.statusSource}`);
    }
    if (txt) txt.textContent = statusLabel;
    if (latencyEl) latencyEl.textContent = `${L.ui.latency}: ${state.latency ?? '--'} ms`;
}

function setServiceStatus(prefix, status, latency = null) {
    const state = SERVICE_STATE[prefix];
    if (!state) return;

    const validStatus = ['checking', 'online', 'unreachable', 'unknown'].includes(status)
        ? status
        : 'unknown';
    state.status = validStatus;
    state.latency = validStatus === 'online' && Number.isFinite(latency) ? latency : null;
    renderServiceCard(prefix);

    if (validStatus === 'online' || validStatus === 'unreachable') {
        lastCheckAt = Date.now();
        if (validStatus === 'unreachable' || state.latency !== null) {
            addStatusHistoryEntry(prefix, validStatus === 'online', state.latency);
        }
    }

    renderDashboard();
}

function getSmoothedLatency(state, latency) {
    state.latencySamples.push(latency);
    if (state.latencySamples.length > 3) state.latencySamples.shift();
    const avg = state.latencySamples.reduce((sum, v) => sum + v, 0) / state.latencySamples.length;
    return Math.round(avg);
}

function resetLatency(state) {
    state.latency = null;
    state.latencySamples = [];
    state.warmedUp = false;
}

function recordProbe(key, status, latency) {
    const state = SERVICE_STATE[key];
    if (status !== 'online') {
        resetLatency(state);
        setServiceStatus(key, status);
        state.failCount = Math.min(4, state.failCount + 1);
        return Math.min(60000, 5000 * (2 ** state.failCount));
    }

    state.failCount = 0;
    if (!state.warmedUp) {
        // A fresh connection confirms availability but includes DNS/TLS setup.
        state.warmedUp = true;
        setServiceStatus(key, 'online');
        return 800;
    }

    setServiceStatus(key, 'online', getSmoothedLatency(state, latency));
    return 15000;
}

async function refreshService(service) {
    const state = SERVICE_STATE[service.key];
    if (!polling || state.cancel || state.timer !== null) return;

    const controller = new AbortController();
    let cancelled = false;
    state.cancel = () => {
        cancelled = true;
        controller.abort();
    };
    // The same timer slot holds either this deadline or the next poll.
    state.timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    const startedAt = Date.now();
    const started = performance.now();
    let status = 'unknown';
    try {
        const response = await fetch(service.url, {
            signal: controller.signal,
            credentials: 'omit',
            cache: 'no-store'
        });
        if (response.status !== 0) status = response.ok ? 'online' : 'unreachable';
    } catch {
        // A network error or timeout gives no evidence about the service.
    } finally {
        clearTimeout(state.timer);
        state.timer = null;
        state.cancel = null;
    }

    // Keep the slot until fetch settles, even if a resume raced with abort().
    if (cancelled) {
        if (polling) refreshService(service);
        return;
    }

    const elapsed = performance.now() - started;
    const wallTime = Date.now() - startedAt;
    if (wallTime > 2 * REQUEST_TIMEOUT) {
        // The tab or machine slept through the deadline without a visibility event.
        resetLatency(state);
        setServiceStatus(service.key, 'checking');
        refreshService(service);
        return;
    }
    if (controller.signal.aborted || elapsed >= REQUEST_TIMEOUT || wallTime >= REQUEST_TIMEOUT) {
        status = 'unknown';
    }

    const delay = recordProbe(service.key, status, Math.round(elapsed));
    const due = Date.now() + delay;
    state.timer = setTimeout(() => {
        state.timer = null;
        if (Date.now() - due > REQUEST_TIMEOUT) {
            resetLatency(state);
            setServiceStatus(service.key, 'checking');
        }
        refreshService(service);
    }, delay);
}

function initPolling() {
    let pageHidden = false;
    let online = navigator.onLine !== false;

    function syncPolling() {
        const active = !pageHidden && document.visibilityState !== 'hidden' && online;
        if (active === polling) return;
        polling = active;

        SERVICES.forEach((service) => {
            const state = SERVICE_STATE[service.key];
            if (!active) {
                clearTimeout(state.timer);
                state.timer = null;
                state.cancel?.();
                resetLatency(state);
            }
            state.status = active ? 'checking' : 'unknown';
            renderServiceCard(service.key);
            if (active) refreshService(service);
        });
        if (!active) flushSaveHistory();
        renderDashboard();
    }

    document.addEventListener('visibilitychange', syncPolling);
    window.addEventListener('pagehide', () => {
        pageHidden = true;
        syncPolling();
    });
    window.addEventListener('pageshow', () => {
        if (pageHidden) online = navigator.onLine !== false;
        pageHidden = false;
        syncPolling();
    });
    window.addEventListener('offline', () => {
        online = false;
        syncPolling();
    });
    window.addEventListener('online', () => {
        online = true;
        syncPolling();
    });
    syncPolling();
}

function initTabs() {
    const tabIds = ['tab-jellyfin', 'tab-filebrowser', 'tab-autobrr', 'tab-speedtest', 'tab-muse', 'tab-automorph'];
    const map = {
        'tab-jellyfin': 'section-jf',
        'tab-filebrowser': 'section-fb',
        'tab-autobrr': 'section-ab',
        'tab-speedtest': 'section-st',
        'tab-muse': 'section-muse',
        'tab-automorph': 'section-am'
    };

    const tabs = tabIds.map((id) => document.getElementById(id)).filter(Boolean);

    function activate(tabId) {
        tabs.forEach((tab) => {
            const active = tab.id === tabId;
            tab.setAttribute('aria-selected', String(active));
            tab.setAttribute('tabindex', active ? '0' : '-1');

            const panel = document.getElementById(map[tab.id]);
            if (panel) {
                panel.hidden = !active;
                panel.classList.toggle('active-card', active);
            }
        });
    }

    tabs.forEach((tab) => {
        tab.addEventListener('click', () => activate(tab.id));
        tab.addEventListener('keydown', (e) => {
            const index = tabs.indexOf(tab);
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault();
                const delta = e.key === 'ArrowRight' ? 1 : -1;
                const next = (index + delta + tabs.length) % tabs.length;
                tabs[next].focus();
                activate(tabs[next].id);
            }
        });
    });

    activate('tab-jellyfin');
}

function init() {
    setText('year', new Date().getFullYear());
    loadStatusHistory();

    setTheme(readStorage(THEME_KEY));

    if (themeBtn) {
        themeBtn.addEventListener('click', () => {
            __animTheme = true;
            const currentIndex = THEME_ORDER.indexOf(currentTheme);
            const newMode = THEME_ORDER[(currentIndex + 1) % THEME_ORDER.length];
            setTheme(newMode);
            updateThemeUI(currentLang);
            writeStorage(THEME_KEY, currentTheme);
        });
    }

    applyLang(readStorage(LANG_KEY) === 'pl' ? 'pl' : 'en');
    ['en', 'pl'].forEach((lang) => {
        document.getElementById(`lang-${lang}`)?.addEventListener('click', () => {
            applyLang(lang);
            writeStorage(LANG_KEY, lang);
        });
    });

    initTabs();
    initPolling();
}

init();
