#!/usr/bin/env python3
"""Inspect the live DSH sidebar navigation block (between «Новая сессия» and «СЕССИИ»).

Read-only: dumps the DOM of the nav block, geometry of every nav item, and a
screenshot of the sidebar. Used to design the Claude Warm × Nothing OS
redesign of the navigation block (ticket d703d6757822).

Usage: python3 scripts/inspect-sidebar-nav.py [--proxy URL] [--out DIR] [--tag TAG]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

EXTRACT_JS = r"""
() => {
  const out = { errors: [] };
  const all = [...document.querySelectorAll('button, a, [role="button"]')];
  const findText = (t) => all.find((el) => (el.textContent || '').trim().includes(t));
  const newSession = findText('Новая сессия');
  const sessionsHead = [...document.querySelectorAll('*')].find(
    (el) => el.children.length === 0 && (el.textContent || '').trim().toUpperCase() === 'СЕССИИ');
  if (!newSession) { out.errors.push('no «Новая сессия» button'); return out; }
  if (!sessionsHead) { out.errors.push('no «СЕССИИ» heading'); }

  // Walk up from the new-session button to the sidebar root.
  let sidebar = newSession;
  for (let i = 0; i < 8 && sidebar.parentElement; i++) {
    sidebar = sidebar.parentElement;
    if (sidebar.getAttribute && (sidebar.className || '').toString().match(/sidebar/i)) break;
  }
  out.sidebarClass = (sidebar.className || '').toString();
  out.sidebarRect = sidebar.getBoundingClientRect().toJSON();

  // The nav block: siblings between the new-session button and the sessions head.
  // Collect every interactive element whose vertical span lies between them.
  const nsRect = newSession.getBoundingClientRect();
  const shRect = sessionsHead ? sessionsHead.getBoundingClientRect() : null;
  const items = [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (el === newSession) continue;
    if (shRect && r.top >= shRect.top - 2) continue;
    if (r.top <= nsRect.bottom + 2) continue;
    if (r.bottom > (shRect ? shRect.top : Infinity) + 2) continue;
    // skip elements nested inside another collected item
    if (items.some((it) => it.el.contains(el) || el.contains(it.el))) continue;
    items.push({ el, r });
  }
  out.navItems = items.map(({ el, r }) => {
    const label = (el.textContent || '').trim();
    const cs = getComputedStyle(el);
    return {
      tag: el.tagName,
      cls: (el.className || '').toString(),
      label,
      ariaLabel: el.getAttribute('aria-label'),
      title: el.getAttribute('title'),
      rect: r.toJSON(),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      truncated: el.scrollWidth > el.clientWidth + 1,
      display: cs.display,
      fontSize: cs.fontSize,
    };
  });

  // Container chain of the first nav item to find the wrapping flex container.
  if (items.length) {
    const chain = [];
    let node = items[0].el;
    for (let i = 0; i < 6 && node; i++) {
      const cs = getComputedStyle(node);
      chain.push({
        tag: node.tagName,
        cls: (node.className || '').toString(),
        display: cs.display,
        flexWrap: cs.flexWrap,
        flexDirection: cs.flexDirection,
        gap: cs.gap,
        rect: node.getBoundingClientRect().toJSON(),
      });
      node = node.parentElement;
    }
    out.containerChain = chain;
    // Dump the nav container HTML (the element that wraps all items).
    const wrap = items[0].el.parentElement;
    out.navHtml = wrap ? wrap.outerHTML.slice(0, 20000) : null;
  }
  out.newSessionRect = nsRect.toJSON();
  out.sessionsHeadRect = shRect ? shRect.toJSON() : null;
  out.viewport = { w: innerWidth, h: innerHeight };
  return out;
}
"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--proxy", default="http://127.0.0.1:55325/")
    ap.add_argument("--out", default="backup")
    ap.add_argument("--tag", default="inspect")
    ap.add_argument("--exe", default="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    args = ap.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=args.exe or None)
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.goto(args.proxy, wait_until="domcontentloaded")
        page.wait_for_timeout(6000)
        data = page.evaluate(EXTRACT_JS)
        (out_dir / f"{args.tag}.json").write_text(json.dumps(data, ensure_ascii=False, indent=2))
        # Screenshot the sidebar region.
        sb = data.get("sidebarRect")
        if sb:
            page.screenshot(
                path=str(out_dir / f"{args.tag}.png"),
                clip={"x": max(0, sb["x"] - 4), "y": max(0, sb["y"] - 4),
                      "width": min(1440, sb["width"] + 8), "height": min(900, sb["height"] + 8)},
            )
        print(json.dumps({
            "errors": data.get("errors"),
            "navItemCount": len(data.get("navItems", [])),
            "items": [
                {"label": it["label"], "aria": it["ariaLabel"], "truncated": it["truncated"],
                 "w": round(it["rect"]["width"], 1), "h": round(it["rect"]["height"], 1),
                 "top": round(it["rect"]["top"], 1)}
                for it in data.get("navItems", [])
            ],
        }, ensure_ascii=False, indent=2))
        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())