import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("url")
parser.add_argument("output_dir", type=Path)
args = parser.parse_args()
args.output_dir.mkdir(parents=True, exist_ok=True)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.goto(args.url, wait_until="networkidle")
    for width, height in [(1440, 900), (360, 800)]:
        page.set_viewport_size({"width": width, "height": height})
        page.screenshot(path=str(args.output_dir / f"shell-{width}x{height}.png"))
        print(f"{width}x{height}: {page.locator('main').inner_text()}; "
              f"document width={page.evaluate('document.documentElement.scrollWidth')}")
    browser.close()
