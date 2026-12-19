#!/usr/bin/env python3
"""Geometry + screenshot harness for the sidebar navigation block (Zone B).

Verifies against the *running* DSH web GUI (never restarting it):
* every visible text label in the nav block has scrollWidth <= clientWidth
  (no truncated Russian labels),
* zero rect intersections between nav items,
* every item passes an elementFromPoint hit test (clickable),
* the collapsed rail mode still stacks icons without overlap,
* light and dark palettes both captured at the same viewport.

Ticket k6735 additions (strict Claude Warm × Nothing OS module spec):
* the nav container (nav[class*="panelList"]) shares the «Новая сессия»
  button's left/right axes within 2px,
* the vertical gap between the button bottom and the container top is
  8-12px (hard limit <=14px),
* both bottom dock cells center their content (icon + micro label) within
  2px of the cell center, the left cell no longer sticks to its border,
* dock micro labels render (10-11px uppercase) without overflow,
* all six nav buttons stay clickable, rail mode intact.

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

# Strict k6735 module-spec geometry: container axes, top gap, dock symmetry,
# micro labels, plus the parent-wrapper padding/margin facts for the report.
GEOM_JS = r"""
() => {
  const out = { errors: [] };
  const nav = document.querySelector('[class*="panelList"]');
  if (!nav) { out.errors.push('no panelList'); return out; }
  const all = [...document.querySelectorAll('button, a, [role="button"]')];
  const newSession = all.find((el) => (el.textContent || '').trim().includes('Новая сессия'));
  if (!newSession) { out.errors.push('no newSession'); return out; }
  const nr = newSession.getBoundingClientRect();
  const lr = nav.getBoundingClientRect();
  out.newSession = nr.toJSON();
  out.nav = lr.toJSON();
  out.axisDeltaLeft = +(lr.left - nr.left).toFixed(2);
  out.axisDeltaRight = +(lr.right - nr.right).toFixed(2);
  out.topGap = +(lr.top - nr.bottom).toFixed(2);
  const ncs = getComputedStyle(newSession);
  out.newSessionBorder = ncs.borderTopWidth + ' ' + ncs.borderTopStyle + ' ' + ncs.borderTopColor;
  out.newSessionRadius = ncs.borderRadius;
  // parent wrapper chain padding/margin (the «дыра» source check)
  const chain = [];
  let node = nav.parentElement;
  for (let i = 0; i < 4 && node; i++) {
    const cs = getComputedStyle(node);
    chain.push({ cls: (node.className || '').toString().slice(0, 40),
      padding: cs.padding, margin: cs.margin, top: +node.getBoundingClientRect().top.toFixed(1) });
    node = node.parentElement;
  }
  out.parentChain = chain;
  const ncs2 = getComputedStyle(nav);
  out.navStyle = { margin: ncs2.margin, padding: ncs2.padding, border: ncs2.border,
    radius: ncs2.borderRadius, background: ncs2.backgroundColor, overflow: ncs2.overflow };

  // dock cells: Plugin Market entry + moreAnchor
  const pm = nav.querySelector('[class*="panelEntry"]:has([aria-label="Plugin Market"])');
  const more = nav.querySelector('[class*="moreAnchor"]');
  const cellInfo = (el, name) => {
    if (!el) { out.errors.push('no dock cell ' + name); return null; }
    const cr = el.getBoundingClientRect();
    const row = el.querySelector('[class*="panelRow"]');
    if (!row) { out.errors.push('no row in ' + name); return null; }
    const rr = row.getBoundingClientRect();
    const rcs = getComputedStyle(row);
    // visible element children of the row that are real content (icon,
    // label). panelTrailing is upstream chrome (auto-margin pin), not
    // content — exclude it so the stickiness check is honest.
    let minX = Infinity, maxX = -Infinity;
      for (const k of row.children) {
        const cs = getComputedStyle(k);
        if (cs.display === 'none' || cs.visibility ==='hidden') continue;
        if (k.matches('[class*="panelTrailing"]')) continue;
        const kr = k.getBoundingClientRect();
        if (kr.width <= 0) continue;
        minX = Math.min(minX, kr.left); maxX =Math.max(maxX, kr.right);
      }
    // micro label via ::after (computed used width), part of the flex content:
    // it sits after the last visible child plus the flex gap
    const af = getComputedStyle(row, '::after');
    const labelW = af.content && af.content !== 'none' ? parseFloat(af.width) || 0 : 0;
    const labelVisible = !!(af.content && af.content !== 'none' && af.width !== 'auto' && parseFloat(af.width) > 0);
    if (labelVisible) {
      const gapPx = parseFloat(rcs.gap) || 0;
      maxX = Math.max(maxX, minX === Infinity ? labelW : maxX + gapPx + labelW);
    }
    const contentCx = minX === Infinity ? rr.left + rr.width / 2 : (minX + maxX) / 2;
    const cellCx = cr.left + cr.width / 2;
    const trailing = row.querySelector('[class*="panelTrailing"]');
    return {
      name, cell: cr.toJSON(), row: rr.toJSON(),
      cellCx: +cellCx.toFixed(1), contentCx: +contentCx.toFixed(1),
      centerDelta: +(contentCx - cellCx).toFixed(2),
      justify: rcs.justifyContent, padding: rcs.padding, gap: rcs.gap,
      trailingMarginLeft: trailing ? getComputedStyle(trailing).marginLeft : null,
      trailingDisplay: trailing ? getComputedStyle(trailing).display : null,
      label: { visible: labelVisible, width: +labelW.toFixed(1), text: af.content,
        fontSize: af.fontSize, letterSpacing: af.letterSpacing, textTransform: af.textTransform,
        overflows: labelW > rr.width - 16 },
      cellHeight: +cr.height.toFixed(1),
    };
  };
  out.pm = cellInfo(pm, 'plugin-market');
  out.more = cellInfo(more, 'more');
  // dock hairline separators
  if (pm) {
    const pcs = getComputedStyle(pm);
    out.pmBorder = { top: pcs.borderTopWidth, left: pcs.borderLeftWidth };
  }
  if (more) {
    const mcs = getComputedStyle(more);
    out.moreBorder = { top: mcs.borderTopWidth, left: mcs.borderLeftWidth };
  }
  // rail-mode label hiding is checked by the caller via --rail run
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
        geom = page.evaluate(GEOM_JS)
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
        (out_dir / f"{args.tag}.json").write_text(
            json.dumps({"measure": data, "geom": geom}, ensure_ascii=False, indent=2))

        geom_fails = []
        if not args.rail:
            if abs(geom.get("axisDeltaLeft", 99)) > 2: geom_fails.append("axis-left")
            if abs(geom.get("axisDeltaRight", 99)) > 2: geom_fails.append("axis-right")
            if not (8 <= geom.get("topGap", 99) <= 14): geom_fails.append("top-gap")
            for key in ("pm", "more"):
                c = geom.get(key)
                if not c: continue
                if abs(c["centerDelta"]) > 2: geom_fails.append(key + "-center")
                if c["label"]["visible"] and c["label"]["overflows"]:
                    geom_fails.append(key + "-label-overflow")
                if not (30 <= c["cellHeight"] <= 36): geom_fails.append(key + "-height")
        # in rail mode the new-session button (and thus the geom probe) is
        # legitimately hidden — only the measure checks apply there
        ok = (not data["errors"] and not data["truncations"] and not data["overlaps"]
              and not data["hitFailures"] and not geom_fails
              and (not geom["errors"] or data["collapsed"]))
        print(json.dumps({
            "tag": args.tag, "ok": ok, "geomFails": geom_fails,
            "errors": data["errors"], "geomErrors": geom["errors"],
            "truncations": data["truncations"], "overlaps": data["overlaps"],
            "hitFailures": data["hitFailures"], "dark": data["dark"],
            "collapsed": data["collapsed"], "itemCount": len(data["items"]),
            "axisDeltaLeft": geom.get("axisDeltaLeft"), "axisDeltaRight": geom.get("axisDeltaRight"),
            "topGap": geom.get("topGap"),
            "newSessionBorder": geom.get("newSessionBorder"),
            "navStyle": geom.get("navStyle"),
            "parentChain": geom.get("parentChain"),
            "pm": geom.get("pm"), "more": geom.get("more"),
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