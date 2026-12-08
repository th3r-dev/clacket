"""Renders docs/images/cleaning.png (1400x1018, like the other site screenshots): the real
countdown window (ui/cleaning.html, Tauri API stubbed) under a menu-bar strip showing the tray
icon with its time-left title, as Clacket draws them during a 10-minute Cleaning mode.

    ~/.venvs/diagram-design/bin/python scripts/gen-site-cleaning.py
"""
import base64
import pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
STUB = """window.__TAURI__={core:{invoke:async()=>null},event:{listen:(n,f)=>{window._tick=f;return Promise.resolve()}}};
window.CLEANING_MODE={secs:600};"""


def b64(path):
    return base64.b64encode(pathlib.Path(path).read_bytes()).decode()


def main():
    with sync_playwright() as p:
        b = p.chromium.launch()
        win = b.new_page(viewport={"width": 420, "height": 280}, device_scale_factor=2, color_scheme="light")
        win.add_init_script(STUB)
        win.goto((ROOT / "ui/cleaning.html").as_uri())
        win.wait_for_timeout(400)
        win.evaluate("window._tick({payload:{status:'9:41',spaces:0}})")
        shot = base64.b64encode(win.screenshot()).decode()

        icon = b64(ROOT / "src-tauri/icons/cleaning-1.png")
        html = f"""<!doctype html><html><head><style>
@font-face {{ font-family: Mali; font-weight: 600; src: url('{(ROOT / 'ui/fonts/mali-latin-600-normal.woff2').as_uri()}'); }}
body {{ margin: 0; width: 520px; height: 378px; background: #efe9dd; font-family: -apple-system, system-ui, sans-serif; overflow: hidden; }}
.bar {{ height: 26px; background: rgb(255 255 255 / .72); border-bottom: 1px solid #ddd5c6; display: flex; justify-content: flex-end; align-items: center; gap: 16px; padding: 0 14px; font-size: 13px; color: #1d1d1f; }}
.tray {{ display: flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 5px; background: rgb(0 0 0 / .08); font-variant-numeric: tabular-nums; font-weight: 500; }}
.tray img {{ width: 18px; height: 18px; }}
.win {{ position: absolute; left: 50px; top: 62px; width: 420px; height: 280px; border-radius: 12px; overflow: hidden;
        box-shadow: 0 0 0 1px rgb(0 0 0 / .1), 0 24px 60px -12px rgb(0 0 0 / .35); }}
.win img {{ width: 420px; height: 280px; display: block; }}
</style></head><body>
<div class="bar"><span class="tray"><img src="data:image/png;base64,{icon}" alt="">9:41</span><span>Mon 8 Dec</span><span>10:24</span></div>
<div class="win"><img src="data:image/png;base64,{shot}" alt=""></div>
</body></html>"""
        page = b.new_page(viewport={"width": 520, "height": 378}, device_scale_factor=1400 / 520)
        page.set_content(html)
        page.wait_for_timeout(300)
        page.screenshot(path=str(ROOT / "docs/images/cleaning.png"))
        b.close()


if __name__ == "__main__":
    main()
