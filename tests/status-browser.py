"""Optional Chromium regression against the last pre-polling site. Run from the repo root."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
import threading
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


BASE = "7dd47bfe8d0b1f037cebd36faa1f12c2f569a536"
OLD = {name: subprocess.check_output(["git", "show", f"{BASE}:{name}"]) for name in ("index.html", "js/app.js")}
KEYS = ["jf", "fb", "ab", "st", "mu", "am"]


class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/":
            data = OLD["index.html"] if self.server.old else Path("index.html").read_bytes()
            self.reply(data, "text/html")
        elif path == "/js/app.js":
            self.server.scripts.append(self.path)
            data = OLD["js/app.js"] if self.server.old else Path("js/app.js").read_bytes()
            self.reply(data, "application/javascript", cache="public, max-age=86400, immutable")
        elif path == "/css/styles.css":
            self.reply(Path("css/styles.css").read_bytes(), "text/css")
        elif path == "/away":
            self.reply(b"<title>away</title>", "text/html")
        elif path == "/health":
            self.reply(b"{}", "application/json", status=self.server.status)
        else:
            self.send_error(404)

    def reply(self, body, mime, status=200, cache="no-cache"):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src data: 'self'")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def check(browser, server, width):
    server.old = True
    server.scripts = []
    server.status = 200
    base = f"http://localhost:{server.server_port}"
    context = browser.new_context(viewport={"width": width, "height": 900})
    # Playwright routing disables the HTTP cache. Redirect fetch at the page
    # boundary instead, and block external requests independently with CSP.
    context.add_init_script("""
        const localFetch = window.fetch.bind(window);
        window.polls = [];
        window.fetch = (url, options) => {
            window.polls.push(url);
            return localFetch('/health', options);
        };
        window.addEventListener('pageshow', event => window.restored = event.persisted);
    """)
    page = context.new_page()
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))

    def expect_all(label):
        page.wait_for_function("""([keys, label]) => keys.every(key =>
            document.getElementById(key + '-text').textContent === label &&
            document.getElementById('dash-' + key + '-text').textContent === label
        )""", arg=[KEYS, label])

    for step in ("prime", "cached"):
        page.goto(f"{base}/?{step}")
        expect_all("Online")
    assert server.scripts == ["/js/app.js?v=20260928-servicecards"], server.scripts
    server.old = False
    page.goto(base + "/")
    expect_all("Online")
    assert len(set(server.scripts)) == 2, server.scripts
    page.wait_for_function(r"""keys => keys.every(key =>
        /^\d+ ms$/.test(document.getElementById('dash-' + key + '-latency').textContent)
    )""", arg=KEYS)
    assert page.evaluate("new Set(window.polls).size") == len(KEYS)
    assert page.inner_text("#dash-overall") == "6/6 online"
    assert "--" not in page.inner_text("#dash-lastcheck")
    page.keyboard.press("Tab")
    assert page.locator("#skip-link:focus-visible").count() == 1
    page.locator("#tab-jellyfin").focus()
    for key in KEYS[1:] + KEYS[:1]:
        page.keyboard.press("ArrowRight")
        assert page.is_visible("#section-muse" if key == "mu" else "#section-" + key)
        assert page.locator('[role="tab"]:focus-visible[aria-selected="true"]').count() == 1
    for theme in ("light", "oled", "dark"):
        page.click("#theme-toggle")
        assert page.evaluate("localStorage['adiker.theme']") == theme

    for lang, unknown, down in (("pl", "Nieznany", "Brak odpowiedzi"), ("en", "Unknown", "Unreachable")):
        page.click("#lang-" + lang)
        assert page.get_attribute("html", "lang") == lang
        context.set_offline(True)
        expect_all(unknown)
        assert page.evaluate("""keys => keys.every(key =>
            document.getElementById('dash-' + key + '-latency').textContent === '-- ms'
        )""", KEYS)
        server.status = 503
        context.set_offline(False)
        expect_all(down)
        before = page.evaluate("window.polls.length")
        page.goto(base + "/away")
        server.status = 200
        page.go_back(wait_until="commit")
        page.wait_for_function("window.restored === true")
        expect_all("Online")
        assert page.evaluate("window.polls.length") >= before + len(KEYS)
        assert page.get_attribute("html", "lang") == lang
    assert not errors, errors
    print(width, server.scripts, "warm cache, EN/PL, six services, offline and BFCache passed")
    context.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 8080), Site) as site, sync_playwright() as pw:
        threading.Thread(target=site.serve_forever, daemon=True).start()
        browser = pw.chromium.launch(
            executable_path=shutil.which("chromium"), ignore_default_args=["--disable-back-forward-cache"],
            args=["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"],
        )
        try:
            for width in (390, 1440):
                check(browser, site, width)
        finally:
            browser.close()
            site.shutdown()
