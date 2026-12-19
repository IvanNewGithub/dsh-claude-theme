#!/usr/bin/env python3
"""Geometry + screenshot harness for the sidebar navigation block (Zone B).

Verifies against the *running* DSH web GUI (never restarting it):
* every visible text label in the nav block has scrollWidth <= clientWidth
  (no truncated Russian labels),
* zero rect intersections between nav items,
* every item passes an elementFromPoint hit test (clickable),
* the collapsed rail mode still stacks icons without overlap,
* light and dark palettes both captured at the same viewport.

Usage: python3 scripts/verify-sidebar-nav.py --tag after-light [--proxy URL]
Exit code 0 only when every check passes.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

EXE = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

MEASURE_JS = r"""
() => {
  const out = { errors: [], items: [], overlaps: [], truncations: [], hitFailures: [] };
  const list = document.querySelector('[class*="panelList"]');
  if (!list) { out.errors.push('no panelList'); return out; }
  const lr = list.getBoundingClientRect();
  out.listRect = lr.toJSON();
  const entries = [...list.children];
  for (const el of entries) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const btn = el.querySelector('[class*="panelRow"]') || (el.matches('[class*="panelRow"]') ? el : null);
    const title = el.querySelector('[class*="panelTitle"]');
    const label = el.getAttribute('aria-label') || (title && title.textContent.trim()) || '';
    const rec = {
      label,
      cls: (el.className || '').toString(),
      rect: r.toJSON(),
      rowRect: btn ? btn.getBoundingClientRect().toJSON() : null,
      titleVisible: !!(title && getComputedStyle(title).display !== 'none' && title.textContent.trim()),
      titleTruncated: !!(title && title.scrollWidth > title.clientWidth + 1),
      titleScroll: title ? title.scrollWidth : null,
      titleClient: title ? title.clientWidth : null,
      iconVisible: !!(el.querySelector('[class*="panelGlyph"] svg') || el.querySelector('[class*="panelGlyph"] span[data-plugin]')),
      active: /panelEntryActive/.test((el.className || '').toString()),
    };
    if (rec.active) {
      const af = getComputedStyle(el, '::after');
      rec.activeDot = { w: af.width, h: af.height, bg: af.backgroundColor, radius: af.borderRadius };
    }
    out.items.push(rec);
    if (rec.titleVisible && rec.titleTruncated) out.truncations.push(label);
    if (btn) {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      if (!hit || !(btn.contains(hit) || hit.contains(btn) || hit === btn)) {
        out.hitFailures.push({ label, hit: hit ? (hit.className || hit.tagName).toString().slice(0, 60) : null });
      }
    }
  }
  for (let i = 0; i < out.items.length; i++) {
    for (let j = i + 1; j < out.items.length; j++) {
      const a = out.items[i].rect, b = out.items[j].rect;
      const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
      const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
      if (x > 0.5 && y > 0.5) out.overlaps.push([out.items[i].label, out.items[j].label, +x.toFixed(1), +y.toFixed(1)]);
    }
  }
  const dark = !!document.querySelector('body[data-ds-dark-theme]');
  out.dark = dark;
  out.collapsed = !!document.querySelector('[data-sidebar-collapsed="true"]');
  return out;
}
"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", required=True)
    ap.add_argument("--proxy", default="http://127.0.0.1:55325/")
    ap.add_argument("--out", default="backup")
    ap.add_argument("--dark", action="store_true")
    ap.add_argument("--rail", action="store_true")
    ap.add_argument("--width", type=int, default=1440)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--activate", default="")
    args = ap.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=EXE)
        page = browser.new_page(viewport={"width": args.width, "height": args.height})
        page.goto(args.proxy, wait_until="domcontentloaded")
        page.wait_for_timeout(6000)
        if args.dark:
            page.evaluate("document.body.setAttribute('data-ds-dark-theme','')")
            page.wait_for_timeout(800)
        if args.rail:
            page.click('button[aria-label="Свернуть боковую панель"]')
            page.wait_for_timeout(1200)
        if args.activate:
            page.click(f'[class*="panelList"] button[aria-label="{args.activate}"]')
            page.wait_for_timeout(1500)
        data = page.evaluate(MEASURE_JS)
        # Screenshot the sidebar column.
        sb = page.evaluate("""() => {
            const el = document.querySelector('[class*="sidebarCol"]');
            return el ? el.getBoundingClientRect().toJSON() : null; }""")
        if sb:
            page.screenshot(
                path=str(out_dir / f"{args.tag}.png"),
                clip={"x": max(0, sb["x"]), "y": max(0, sb["y"]),
                      "width": min(args.width - sb["x"], sb["width"]),
                      "height": min(args.height - sb["y"], sb["height"])},
            )
        (out_dir / f"{args.tag}.json").write_text(json.dumps(data, ensure_ascii=False, indent=2))
        ok = (not data["errors"] and not data["truncations"] and not data["overlaps"]
              and not data["hitFailures"])
        print(json.dumps({
            "tag": args.tag, "ok": ok, "errors": data["errors"],
            "truncations": data["truncations"], "overlaps": data["overlaps"],
            "hitFailures": data["hitFailures"], "dark": data["dark"],
            "collapsed": data["collapsed"], "itemCount": len(data["items"]),
            "items": [{"label": it["label"], "w": round(it["rect"]["width"], 1),
                       "h": round(it["rect"]["height"], 1), "top": round(it["rect"]["top"], 1),
                       "trunc": it["titleTruncated"], "icon": it["iconVisible"],
                       "active": it.get("active", False), "activeDot": it.get("activeDot")}
                      for it in data["items"]],
        }, ensure_ascii=False, indent=2))
        browser.close()
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())