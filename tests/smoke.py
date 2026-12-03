"""Smoke test + screenshots for Solana Launchpad Survival.
Serves dist/ with `vite preview` (respects the /solana-launchpad-survival/ base),
loads the app, asserts real data renders with zero console errors, walks the
tabs, opens a token detail, and saves 4 screenshots for the README.
Usage: python tests/smoke.py [--url http://localhost:4173/solana-launchpad-survival/]
Exit code 0 = all checks passed.
"""
import json
import subprocess
import sys
import time
import urllib.request

from playwright.sync_api import sync_playwright

BASE = "http://localhost:4173/solana-launchpad-survival/"
OUT = "docs/screenshots"

CHECKS = []


def check(name, ok, detail=""):
    CHECKS.append((name, bool(ok), detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name} {detail}")


def wait_for_server(url, timeout=30):
    for _ in range(timeout * 2):
        try:
            urllib.request.urlopen(url, timeout=2)
            return True
        except Exception:
            time.sleep(0.5)
    return False


def main():
    url = sys.argv[sys.argv.index("--url") + 1] if "--url" in sys.argv else BASE
    preview = None
    if url.startswith("http://localhost:4173"):
        preview = subprocess.Popen(
            ["npx", "vite", "preview", "--port", "4173", "--strictPort"],
            cwd=".",
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if not wait_for_server(url):
            print("preview server did not start")
            preview.terminate()
            sys.exit(1)
    try:
        run(url)
    finally:
        if preview:
            preview.terminate()
    failed = [c for c in CHECKS if not c[1]]
    print(f"\n{len(CHECKS) - len(failed)}/{len(CHECKS)} checks passed")
    sys.exit(1 if failed else 0)


def run(url):
    import os

    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        errors = []
        failed_reqs = []
        # The sandboxed browser cannot reach external hosts (egress proxy);
        # only same-origin failures and app code errors count here. External
        # CoinGecko/image failures are handled gracefully by the app.
        page.on(
            "console",
            lambda m: errors.append(m.text)
            if m.type == "error" and "Failed to load resource" not in m.text
            else None,
        )
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on(
            "requestfailed",
            lambda r: failed_reqs.append(f"{r.url} {r.failure}")
            if r.url.startswith("http://localhost:4173")
            else None,
        )

        page.goto(url, wait_until="networkidle", timeout=60000)
        page.wait_for_timeout(1500)

        check("title mentions Launchpad Survival", "Launchpad Survival" in (page.title() or ""))
        check("no console errors on load", not errors, "; ".join(errors[:3]))
        check("no failed same-origin requests on load", not failed_reqs, "; ".join(failed_reqs[:3]))

        body = page.inner_text("body").lower()
        check("overview headline present", "tokens launched" in body)
        check("survival stat rendered", "still alive" in body)
        check(
            "no placeholder em-dash stats",
            page.locator(".stat .value").count() > 0
            and "—" not in page.locator(".stat .value").first.inner_text(),
        )
        check("charts rendered (svg present)", page.locator("svg.recharts-surface").count() >= 2,
              f"found {page.locator('svg.recharts-surface').count()} recharts surfaces")
        check("attribution present", "data by coingecko" in body)
        page.screenshot(path=f"{OUT}/overview.png")

        # Cohorts tab
        page.get_by_role("button", name="Cohorts").click()
        page.wait_for_timeout(800)
        body = page.inner_text("body").lower()
        check("cohorts table present", "launched" in body and "survival" in body)
        page.screenshot(path=f"{OUT}/cohorts.png")

        # Explorer tab
        page.get_by_role("button", name="Token explorer").click()
        page.wait_for_timeout(800)
        body = page.inner_text("body").lower()
        check("explorer table present", "new launches" in body)
        rows = page.locator("tbody tr")
        check("explorer has rows", rows.count() > 5, f"{rows.count()} rows")
        page.screenshot(path=f"{OUT}/explorer.png")

        # Token detail
        if rows.count() > 0:
            rows.first.click()
            page.wait_for_timeout(1000)
            body = page.inner_text("body").lower()
            check("detail view opened", "back" in body and ("liquidity" in body or "market cap" in body))
            check("detail has explorer links", "solana explorer" in body)
            page.screenshot(path=f"{OUT}/detail.png")
        else:
            check("detail view opened", False, "no rows to click")

        # Methodology tab
        page.get_by_role("button", name="Back").click()
        page.wait_for_timeout(500)
        page.get_by_role("button", name="Methodology").click()
        page.wait_for_timeout(800)
        body = page.inner_text("body").lower()
        check("methodology content present", "survival definitions" in body and "data sources" in body)

        # Dataset sanity: real numbers, not placeholders
        data = json.loads(urllib.request.urlopen(url + "data/dataset.json", timeout=15).read())
        pools = sum(c["launched"] for c in data["launchCohorts"])
        check("dataset has launch pools", pools >= 50, f"{pools} pools")
        check("dataset has survivors", len(data["survivors"]) >= 10, f"{len(data['survivors'])} survivors")
        check("dataset mode recorded", data["meta"]["dataMode"] in ("interim", "canonical"), data["meta"]["dataMode"])
        browser.close()


if __name__ == "__main__":
    main()
