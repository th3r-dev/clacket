"""Renders the Cleaning-mode tray animation: the tray keycap with a shine band wiping across it
and two sparkles twinkling. Template images (black + alpha), 44x44 like icons/tray.png.

    ~/.venvs/diagram-design/bin/python scripts/gen-cleaning-tray.py
writes brand/cleaning-tray.svg (frame 0, for review) and src-tauri/icons/cleaning-{0..5}.png,
plus the tray-menu row icon: brand/cleaning-menu.svg and src-tauri/icons/cleaning-menu.png
(36 px for muda's 18 pt menu image, brand orange since muda doesn't mark menu images as templates).
"""
import pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
N = 6


def sparkle(cx, cy, r):
    # four-point star
    k = r * 0.28
    return (f'<path d="M{cx} {cy - r}L{cx + k} {cy - k}L{cx + r} {cy}L{cx + k} {cy + k}'
            f'L{cx} {cy + r}L{cx - k} {cy + k}L{cx - r} {cy}L{cx - k} {cy - k}Z" fill="#000"/>')


def frame(i):
    band_x = 2 + i * 3  # shine band sweeps left to right across the cap top, visible every frame
    big = [3.6, 4.4, 3.6, 2.4, 1.6, 2.4][i]
    small = [1.6, 2.4, 3.2, 2.4, 1.6, 1.2][i]
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="44" height="44">
  <defs><mask id="m"><rect width="32" height="32" fill="#fff"/>
    <path d="M{band_x} 22L{band_x + 3} 22L{band_x + 7} 7L{band_x + 4} 7Z" fill="#000"/></mask></defs>
  <rect x="3" y="7" width="18" height="18" rx="4" fill="none" stroke="#000" stroke-width="2.4"/>
  <rect x="7" y="10" width="10" height="9" rx="2" fill="#000" mask="url(#m)"/>
  {sparkle(26, 9, big)}
  {sparkle(27.5, 20, small)}
</svg>'''


def menu_icon():
    # frame 1 (the fullest sparkle) in brand orange, sized for an 18 pt menu row
    return frame(1).replace('#000', '#E8622C').replace('width="44" height="44"', 'width="36" height="36"')


def main():
    (ROOT / "brand/cleaning-tray.svg").write_text(frame(0))
    (ROOT / "brand/cleaning-menu.svg").write_text(menu_icon())
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 44, "height": 44})
        for i in range(N):
            page.set_content(f'<body style="margin:0;background:transparent">{frame(i)}</body>')
            page.locator("svg").screenshot(path=str(ROOT / f"src-tauri/icons/cleaning-{i}.png"), omit_background=True)
        page = b.new_page(viewport={"width": 36, "height": 36})
        page.set_content(f'<body style="margin:0;background:transparent">{menu_icon()}</body>')
        page.locator("svg").screenshot(path=str(ROOT / "src-tauri/icons/cleaning-menu.png"), omit_background=True)
        b.close()


if __name__ == "__main__":
    main()
