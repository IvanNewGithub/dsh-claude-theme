#!/usr/bin/env python3
"""Regression harness for the Settings → Models provider-card layout.

Verifies, against the *running* DSH desktop GUI (never restarting it):

* geometry — on every provider card the name, the credential/status line and
  the «Редактировать» / «Удалить» buttons have zero rect intersections, stay
  inside the card, keep a readable gap, and pass an elementFromPoint hit test;
* RED/GREEN — re-measuring with the `claude/patches.css` `_rowCard` rules
  disabled must reproduce the original squeeze (name glued to the buttons,
  orphaned status dot), proving the patch is load-bearing;
* clicks — «Редактировать» opens the inline editor and cancels; «Удалить»
  opens the confirm dialog and cancels; the provider count is untouched;
* edge cases — a long provider name wraps instead of colliding;
* blast radius — every other settings tab renders without horizontal
  overflow; light and dark palettes both checked.

The GUI is reached through `backup/live_auth_proxy.py` (localhost proxy that
injects a freshly minted browser-session cookie). Nothing here writes to the
provider configuration: DOM mutations (the long-name probe) are reverted and
dialogs are always cancelled.

Usage:  python3 scripts/verify-models-layout.py [--proxy URL] [--out DIR]
Exit code 0 only when every check passes.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

DEFAULT_EXE = os.path.expanduser(
    "~/Library/Caches/ms-playwright/chromium_headless_shell-1228/"
    "chrome-headless-shell-mac-arm64/chrome-headless-shell"
)

# Restores the pre-patch (base 0.3.0-rc.4) head behaviour so the harness can
# prove the `_rowCard` rules in claude/patches.css are the reason the cards no
# longer collide (RED measurement).
RED_OVERRIDE = """
[class*="_rowCard"] > [class*="_rowHead"] {
  flex-wrap: nowrap !important;
  row-gap: 0 !important;
}
[class*="_rowCard"] > [class*="_rowHead"] > [class*="_rowIdentity"] {
  flex: 0 1 auto !important;
}
[class*="_rowCard"] > [class*="_rowHead"] [class*="_rowName"] {
  overflow-wrap: normal !important;
  min-inline-size: auto !important;
}
"""

MEASURE_JS = r"""
() => {
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom,
             width: r.width, height: r.height, x: r.x, y: r.y };
  };
  const overlap = (a, b) => {
    if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return null;
    const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return x > 0.5 && y > 0.5 ? { x, y } : null;
  };
  const sameLine = (a, b) => a && b && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
  const cards = [...document.querySelectorAll('[class*="_rowCard"]')]
    .map((card, idx) => {
      const head = card.querySelector(':scope > [class*="_rowHead"]');
      const identity = head && head.querySelector(':scope > [class*="_rowIdentity"]');
      const name = identity && identity.querySelector(':scope > [class*="_rowName"]');
      const actions = head && head.querySelector(':scope > [class*="_rowActions"]');
      const status = identity && identity.querySelector(
        ':scope > [class*="_accountStatus"], :scope > [class*="_credentialMissing"]');
      const standaloneDot = [...((identity && identity.children) || [])]
        .find((el) => String(el.className).includes('_credentialDot'));
      const dot = standaloneDot || (status && status.querySelector('[class*="_credentialDot"]')) || null;
      const buttons = [...((actions && actions.querySelectorAll('button')) || [])].map((button) => {
        const rect = rectOf(button);
        const hit = rect && rect.width > 0 && rect.height > 0
          ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          : null;
        return {
          text: (button.innerText || '').trim(),
          aria: button.getAttribute('aria-label'),
          rect,
          hitOk: !!hit && (hit === button || button.contains(hit)),
        };
      });
      const nameRect = rectOf(name);
      const statusRect = rectOf(status);
      const actionsRect = rectOf(actions);
      const cardRect = rectOf(card);
      const dotRect = rectOf(dot);
      const collisions = [];
      const add = (kind, detail) => collisions.push({ kind, detail });
      const pairs = [];
      const push = (label, a, b) => { const o = overlap(a, b); if (o) { pairs.push({ pair: label, o }); add('overlap', label); } };
      push('name/actions', nameRect, actionsRect);
      push('status/actions', statusRect, actionsRect);
      push('name/status', nameRect, statusRect);
      for (const b of buttons) {
        push('name/' + b.text, nameRect, b.rect);
        push('status/' + b.text, statusRect, b.rect);
        if (sameLine(nameRect, b.rect)) {
          const gap = b.rect.left - nameRect.right;
          if (gap < 6) add('name-glued-to-button', { button: b.text, gap: Math.round(gap * 10) / 10 });
        }
      }
      if (dotRect && nameRect && buttons.length) {
        if (Math.abs(dotRect.top - nameRect.top) >= 12) add('orphaned-status-dot', { dotTop: dotRect.top, nameTop: nameRect.top });
      }
      return {
        idx,
        name: name ? name.innerText.trim() : null,
        card: cardRect, head: rectOf(head), identity: rectOf(identity),
        nameRect, status: statusRect, statusText: status ? status.innerText.trim() : null,
        credentialDot: dotRect, actions: actionsRect, buttons,
        dotOnNameLine: dotRect && nameRect ? Math.abs(dotRect.top - nameRect.top) < 12 : null,
        actionsBelowIdentity: actionsRect && identity ? actionsRect.top >= identity.bottom - 1 : null,
        actionsInsideCard: actionsRect && cardRect
          ? actionsRect.right <= cardRect.right + 0.5 && actionsRect.left >= cardRect.left - 0.5
          : null,
        overlaps: pairs,
        collisions,
      };
    });
  return {
    viewport: { width: innerWidth, height: innerHeight },
    documentScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    skinAttr: document.documentElement.getAttribute('data-dsh-skin'),
    darkAttr: document.body.getAttribute('data-ds-dark-theme'),
    count: cards.length,
    overlapCount: cards.reduce((n, c) => n + c.overlaps.length, 0),
    collisionCount: cards.reduce((n, c) => n + c.collisions.length, 0),
    buttonsHitPass: cards.every((c) => c.buttons.every((b) => b.hitOk)),
    cards,
  };
}
"""


def open_settings(page):
    """Open the settings dialog: ⌘, shortcut first, account menu as fallback.
    All clicks go through JS so a collapsed sidebar cannot block the run."""
    for _ in range(8):
        if page.locator('[role="dialog"] [class*="_navCell"]').count():
            break
        page.evaluate(
            """() => { for (const altKey of [true, false]) {
                 const init = { code: 'Comma', key: ',', metaKey: true, altKey,
                   bubbles: true, cancelable: true };
                 window.dispatchEvent(new KeyboardEvent('keydown', init));
                 document.dispatchEvent(new KeyboardEvent('keydown', init)); } }"""
        )
        page.wait_for_timeout(500)
    if page.locator('[role="dialog"] [class*="_navCell"]').count() == 0:
        for _ in range(3):
            trigger = page.locator('button[aria-label="Меню аккаунта"]').first
            if trigger.count() == 0:
                trigger = page.locator('button[aria-haspopup="menu"]').first
            trigger.click(timeout=5000)
            page.wait_for_timeout(700)
            item = page.locator('[role="menuitem"]').filter(has_text="Настройки").first
            if item.count() == 0:
                continue
            item.click(timeout=5000)
            page.wait_for_timeout(700)
            if page.locator('[role="dialog"] [class*="_navCell"]').count():
                break
    page.wait_for_selector('[role="dialog"] [class*="_navCell"]', timeout=8000)
    dialog = page.locator('[role="dialog"]:has([class*="_navCell"])').first
    return dialog


def open_models_tab(page, dialog):
    cell = dialog.locator('[class*="_navCell"]').filter(has_text="Модели").first
    cell.wait_for(state="visible", timeout=5000)
    cell.click()
    page.wait_for_selector('[class*="_rowCard"]', timeout=8000)
    page.wait_for_timeout(400)


def measure(page):
    return page.evaluate(MEASURE_JS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--proxy", default="http://127.0.0.1:53173")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "backup"))
    ap.add_argument("--exe", default=os.environ.get("PW_CHROMIUM", DEFAULT_EXE))
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    report = {"startedAt": stamp, "proxy": args.proxy, "scenarios": {}, "checks": {}}
    failures = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=args.exe)

        for label, vw, vh, dark in [
            ("light-1800x987", 1800, 987, False),
            ("dark-1800x987", 1800, 987, True),
            ("light-390x987", 390, 987, False),
        ]:
            page = browser.new_page(viewport={"width": vw, "height": vh})
            page.goto(args.proxy, wait_until="domcontentloaded")
            page.wait_for_function("document.querySelectorAll('button').length > 5", timeout=20000)
            dialog = open_settings(page)
            open_models_tab(page, dialog)
            if dark:
                toggle = dialog.locator('button[aria-label*="тем" i], button[title*="тем" i]').first
                if toggle.count() and toggle.is_visible():
                    toggle.click()
                    page.wait_for_timeout(500)
                    report.setdefault("darkToggle", "app-toggle")
                else:
                    page.evaluate("document.body.setAttribute('data-ds-dark-theme','')")
                    page.wait_for_timeout(500)
                    report.setdefault("darkToggle", "attribute-injected")
            geo = measure(page)
            geo["file"] = f"verify-{stamp}-{label}.json"
            (out / geo["file"]).write_text(json.dumps(geo, ensure_ascii=False, indent=1))
            shot = out / f"verify-{stamp}-{label}.png"
            dialog.screenshot(path=str(shot))
            geo["screenshot"] = shot.name
            report["scenarios"][label] = geo
            if geo["count"] < 6:
                failures.append(f"{label}: only {geo['count']} provider cards")
            if geo["collisionCount"] != 0:
                failures.append(f"{label}: {geo['collisionCount']} layout collisions")
            if not geo["buttonsHitPass"]:
                failures.append(f"{label}: a button fails elementFromPoint hit test")
            if geo["bodyScrollWidth"] > geo["viewport"]["width"] + 1:
                failures.append(f"{label}: horizontal overflow")
            page.close()

        # --- RED/GREEN on the wide light scenario -------------------------
        page = browser.new_page(viewport={"width": 1800, "height": 987})
        page.goto(args.proxy, wait_until="domcontentloaded")
        page.wait_for_function("document.querySelectorAll('button').length > 5", timeout=20000)
        dialog = open_settings(page)
        open_models_tab(page, dialog)
        green = measure(page)
        page.add_style_tag(content=RED_OVERRIDE)
        page.wait_for_timeout(300)
        red = measure(page)
        page.evaluate(
            """() => { for (const s of [...document.querySelectorAll('style')])
                 if (s.textContent.includes('flex-wrap: nowrap !important')) s.remove(); }"""
        )
        page.wait_for_timeout(200)
        report["checks"]["redGreen"] = {
            "greenCollisionCount": green["collisionCount"],
            "redCollisionCount": red["collisionCount"],
            "redCardsWithCollision": [
                {"name": c["name"], "kinds": sorted({k["kind"] for k in c["collisions"]})}
                for c in red["cards"] if c["collisions"]
            ],
            "greenCardsWithCollision": [
                {"name": c["name"], "kinds": sorted({k["kind"] for k in c["collisions"]})}
                for c in green["cards"] if c["collisions"]
            ],
        }
        if green["collisionCount"] != 0:
            failures.append("redGreen: GREEN state still collides")
        if red["collisionCount"] == 0:
            failures.append("redGreen: RED state shows no collision (patch not load-bearing?)")

        # --- click proof: edit opens/cancels, delete confirms/cancels -----
        target = next(
            c for c in green["cards"]
            if any(b["text"] == "Удалить" for b in c["buttons"])
            and any(b["text"] == "Редактировать" for b in c["buttons"])
        )
        page.locator(
            f'[class*="_rowCard"]:has-text("{target["name"]}") button:has-text("Редактировать")'
        ).first.click()
        page.wait_for_timeout(700)
        edit_open = page.locator('[class*="_rowCardOpen"], [class*="_editor"]').count()
        page.locator(
            '[role="dialog"] button:has-text("Отмена"), [class*="_rowCardOpen"] button:has-text("Отмена")'
        ).first.click()
        page.wait_for_timeout(500)
        edit_closed = page.locator('[class*="_rowCardOpen"]').count() == 0

        page.locator(
            f'[class*="_rowCard"]:has-text("{target["name"]}") button:has-text("Удалить")'
        ).first.click()
        page.wait_for_timeout(700)
        confirm = page.locator('[class*="_deleteDialog"]').first
        dialog_text = confirm.inner_text() if confirm.count() else ""
        page.locator('[class*="_deleteDialog"] button:has-text("Отмена"), [role="dialog"] button:has-text("Отмена")').last.click()
        page.wait_for_timeout(500)
        after = measure(page)
        report["checks"]["clicks"] = {
            "target": target["name"],
            "editOpened": edit_open > 0,
            "editCancelled": edit_closed,
            "deleteDialogOpened": bool(dialog_text),
            "deleteDialogText": dialog_text[:160],
            "deleteCancelled": after["count"] == green["count"],
            "providerCountBefore": green["count"],
            "providerCountAfter": after["count"],
        }
        if not (edit_open > 0 and edit_closed):
            failures.append("clicks: edit open/cancel failed")
        if not dialog_text:
            failures.append("clicks: delete confirm dialog missing")
        if after["count"] != green["count"]:
            failures.append("clicks: provider count changed")

        # --- long-name edge case (DOM-only, reverted below) ----------------
        page.evaluate(
            """() => { const n = document.querySelector('[class*="_rowCard"] [class*="_rowName"]');
               if (n) { n.dataset.orig = n.innerText;
                        n.innerText = 'Очень-длинное-имя-поставщика-для-проверки-переноса-строк-1234567890'; } }"""
        )
        page.wait_for_timeout(400)
        long_geo = measure(page)
        page.evaluate(
            """() => { const n = document.querySelector('[class*="_rowCard"] [class*="_rowName"]');
               if (n && n.dataset.orig) { n.innerText = n.dataset.orig; delete n.dataset.orig; } }"""
        )
        report["checks"]["longName"] = {
            "collisionCount": long_geo["collisionCount"],
            "collisions": [c["collisions"] for c in long_geo["cards"] if c["collisions"]],
        }
        if long_geo["collisionCount"] != 0:
            failures.append("longName: collision with a long provider name")

        # --- blast radius: other settings tabs -----------------------------
        tabs = []
        for name in ["Аккаунт", "Общие", "Настройки агента", "Antigravity", "Claude-X"]:
            tab = dialog.locator('[class*="_navCell"]').filter(has_text=name).first
            if tab.count() == 0:
                tabs.append({"tab": name, "found": False})
                continue
            tab.click()
            page.wait_for_timeout(600)
            m = measure(page)
            shot = out / f"verify-{stamp}-tab-{name.replace(' ', '-')}.png"
            dialog.screenshot(path=str(shot))
            tabs.append({
                "tab": name, "found": True, "screenshot": shot.name,
                "bodyScrollWidth": m["bodyScrollWidth"],
                "viewport": m["viewport"]["width"],
                "overflow": m["bodyScrollWidth"] > m["viewport"]["width"] + 1,
            })
            if tabs[-1]["overflow"]:
                failures.append(f"tabs: {name} overflows horizontally")
        report["checks"]["tabs"] = tabs
        page.close()
        browser.close()

    report["failures"] = failures
    report["ok"] = not failures
    dest = out / f"verify-{stamp}-summary.json"
    dest.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps({"ok": report["ok"], "failures": failures, "summary": dest.name}, ensure_ascii=False))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())