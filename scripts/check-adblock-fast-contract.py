#!/usr/bin/env python3
"""Verify upstream luci-app-adblock-fast still matches the DOM and view contracts
relied on by services/adblock-fast-with-dashboard.js and menu.d override.

Usage:
  python3 scripts/check-adblock-fast-contract.py
  python3 scripts/check-adblock-fast-contract.py --ref master
  python3 scripts/check-adblock-fast-contract.py --menu-file path/to/menu.json --overview-file path/to/overview.js
"""

import argparse
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request


MENU_PATH = "applications/luci-app-adblock-fast/root/usr/share/luci/menu.d/luci-app-adblock-fast.json"
OVERVIEW_PATH = "applications/luci-app-adblock-fast/htdocs/luci-static/resources/view/adblock-fast/overview.js"
RAW_BASE = "https://raw.githubusercontent.com/openwrt/luci"

OVERVIEW_CHECKS = (
    ("exports view.extend", r"return\s+view\.extend\s*\("),
    ("defines load() returning Promise.all", r"load\s*:\s*function\s*\(\s*\)\s*\{\s*return\s+Promise\.all\s*\("),
    ("fetches getInitStatus as data[0]", r"adb\.getInitStatus\s*\(\s*pkg\.Name\s*\)"),
    ("reads initData from data[0][pkg.Name]", r"initData\s*=\s*\(\s*data\[0\]\s*&&\s*data\[0\]\[pkg\.Name\]\s*\)"),
    ("checks !initData.enabled disabled branch", r"if\s*\(\s*!initData\.enabled\s*\)"),
    ("stores form.Map on this._map", r"this\._map\s*=\s*m\b"),
    ("defines tab_basic", r'\.tab\s*\(\s*["\']tab_basic["\']'),
    ("defines tab_log", r'\.tab\s*\(\s*["\']tab_log["\']'),
    ("queries .cbi-tabmenu", r"\.cbi-tabmenu"),
    ("toggles extraSections for tab_log", r'getAttribute\s*\(\s*["\']data-tab["\']\s*\)\s*===\s*["\']tab_log["\']'),
    ("defines handleSaveApply", r"handleSaveApply\s*:\s*function\s*\("),
    ("returns Promise.all([status.render(), m.render()]) array", r"Promise\.all\s*\(\s*\[\s*status\.render\s*\(\s*\)\s*,\s*m\.render\s*\(\s*\)\s*\]\s*\)"),
    ("returns nodes from render()", r"return\s+nodes\s*;"),
)


def fetch_text(url):
    req = urllib.request.Request(url, headers={"User-Agent": "openwrt-packages-contract-check/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read().decode("utf-8")


def check_menu(menu_text):
    errors = []
    try:
        menu = json.loads(menu_text)
    except json.JSONDecodeError as exc:
        return [f"menu.d JSON parse failed: {exc}"]

    entry = menu.get("admin/services/adblock-fast")
    if not isinstance(entry, dict):
        return ["missing admin/services/adblock-fast entry"]

    action = entry.get("action")
    if action != {"type": "view", "path": "adblock-fast/overview"}:
        errors.append(f"unexpected action: {action!r} (expected view -> adblock-fast/overview)")

    depends = entry.get("depends") or {}
    acl = depends.get("acl") or []
    if "luci-app-adblock-fast" not in acl:
        errors.append(f"depends.acl missing luci-app-adblock-fast: {acl!r}")

    uci = depends.get("uci") or {}
    if uci.get("adblock-fast") is not True:
        errors.append(f"depends.uci['adblock-fast'] is not true: {uci!r}")

    return errors


def check_overview(overview_text):
    errors = []
    for label, pattern in OVERVIEW_CHECKS:
        if not re.search(pattern, overview_text, re.DOTALL):
            errors.append(f"overview.js missing expected contract: {label} (/{pattern}/)")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ref", default="openwrt-25.12", help="openwrt/luci git ref to check (default: openwrt-25.12)")
    parser.add_argument("--menu-file", type=Path, help="local luci-app-adblock-fast.json path (offline mode)")
    parser.add_argument("--overview-file", type=Path, help="local overview.js path (offline mode)")
    args = parser.parse_args()

    if bool(args.menu_file) != bool(args.overview_file):
        parser.error("--menu-file and --overview-file must be passed together")

    try:
        if args.menu_file:
            menu_text = args.menu_file.read_text(encoding="utf-8")
            overview_text = args.overview_file.read_text(encoding="utf-8")
            source = f"local files ({args.menu_file}, {args.overview_file})"
        else:
            menu_url = f"{RAW_BASE}/{args.ref}/{MENU_PATH}"
            overview_url = f"{RAW_BASE}/{args.ref}/{OVERVIEW_PATH}"
            menu_text = fetch_text(menu_url)
            overview_text = fetch_text(overview_url)
            source = f"openwrt/luci@{args.ref}"
    except (OSError, urllib.error.URLError) as exc:
        print(f"ERROR: failed to load upstream files: {exc}", file=sys.stderr)
        return 2

    errors = check_menu(menu_text) + check_overview(overview_text)
    if errors:
        print(f"FAIL: upstream contract mismatch against {source}:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"OK: upstream luci-app-adblock-fast contract matches ({source})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
