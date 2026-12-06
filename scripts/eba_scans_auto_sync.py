#!/usr/bin/env python3
"""
Pondera HR — Automated eBA (pearl.pondera.network) Scanned Documents Control Downloader
Downloads Document_Control.xlsx in batches of up to 500 sicil numbers per request.

Reads JSON config from stdin:
  {
    "login_url": "https://pearl.pondera.network/eba.net/Desktop/Login.aspx",
    "username": "...",
    "password": "...",
    "sicils": ["800313", "800773", ...],
    "batch_size": 500,
    "output_dir": "/path/to/uploads/eba_scans_batches/run_...",
    "progress_file": "/path/to/uploads/eba_scans_sync_progress.json"
  }

Outputs a single JSON line to stdout:
  {
    "success": true,
    "downloadedFiles": [".../Document_Control_batch_001.xlsx", ...],
    "batchesCompleted": 12,
    "totalBatches": 12,
    "failedBatches": [],
    "totalSicils": 5712,
    "durationSec": 312.4
  }
"""

import json
import os
import re
import sys
import time
from datetime import datetime


def write_progress(
    progress_file: str,
    percent: int,
    message: str,
    current_batch: int = 0,
    total_batches: int = 0,
    processed_sicils: int = 0,
    total_sicils: int = 0,
):
    if not progress_file:
        return
    try:
        os.makedirs(os.path.dirname(progress_file), exist_ok=True)
        with open(progress_file, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "percent": max(0, min(100, int(percent))),
                    "message": message,
                    "currentBatch": current_batch,
                    "totalBatches": total_batches,
                    "processedSicils": processed_sicils,
                    "totalSicils": total_sicils,
                    "updatedAt": datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
                },
                f,
                ensure_ascii=False,
            )
    except Exception:
        pass


def launch_browser(p):
    launch_args = ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]
    try:
        return p.chromium.launch(headless=True, args=launch_args)
    except Exception:
        return p.chromium.launch(headless=True, channel="chrome", args=launch_args)


def find_frame_with_text(page, patterns, prefer_url_substrings=None):
    prefer = prefer_url_substrings or []
    frames = list(page.frames)
    # Sort preferred URL frames first
    frames.sort(
        key=lambda fr: (
            0 if any(sub.lower() in (fr.url or "").lower() for sub in prefer) else 1
        )
    )
    for fr in frames:
        try:
            body_text = fr.evaluate("() => (document.body && document.body.innerText) || ''")
            low = body_text.lower()
            if any(pat.lower() in low for pat in patterns):
                return fr
        except Exception:
            continue
    return None


def find_frame_with_button(page, labels, prefer_url_substrings=None):
    prefer = prefer_url_substrings or []
    frames = list(page.frames)
    frames.sort(
        key=lambda fr: (
            0 if any(sub.lower() in (fr.url or "").lower() for sub in prefer) else 1
        )
    )
    for fr in frames:
        for lbl in labels:
            try:
                loc = fr.locator(
                    f"input[value*='{lbl}' i], button:has-text('{lbl}'), a:has-text('{lbl}')"
                ).first
                if loc.count() > 0 and loc.is_visible():
                    return fr, loc
            except Exception:
                continue
    return None, None


def get_personnel_count(mdl) -> int:
    try:
        txt = mdl.evaluate("() => (document.body && document.body.innerText) || ''")
        m = re.search(r"Personnel\s*Count\s*[:：]\s*(\d+)", txt, re.IGNORECASE)
        if m:
            return int(m.group(1))
    except Exception:
        pass
    return -1


def dump_frame_diag(fr) -> str:
    try:
        info = fr.evaluate(
            """() => {
                const els = Array.from(document.querySelectorAll('input,select,textarea,button,a')).slice(0, 80);
                return els.map(el => ({
                    tag: el.tagName,
                    id: el.id || '',
                    name: el.name || '',
                    type: el.type || '',
                    val: (el.value || '').slice(0, 40),
                    txt: (el.innerText || el.textContent || '').trim().slice(0, 40),
                    vis: !!(el.offsetWidth || el.offsetHeight)
                }));
            }"""
        )
        return json.dumps(info[:35], ensure_ascii=False)
    except Exception as e:
        return f"diag_err:{e}"


def open_scanned_documents_control(page):
    """Navigate from eBA Startup.aspx to Personnel Module -> Scanned Documents Control."""
    # Step 1: Open Pondera Personnel / Personnel left menu
    menu_candidates = [
        page.locator("text=Pondera Personnel").first,
        page.locator("text=Pondera Personel").first,
        page.locator("text=Personnel").first,
    ]
    clicked_menu = False
    for loc in menu_candidates:
        try:
            if loc.count() > 0 and loc.is_visible():
                loc.click(timeout=15000)
                clicked_menu = True
                break
        except Exception:
            continue

    if not clicked_menu:
        # Fallback: click Applications then Personnel
        apps = page.locator("text=Applications").first
        if apps.count() > 0:
            apps.click(timeout=15000)
            page.wait_for_timeout(2000)
            pers = page.locator("text=Personnel").first
            if pers.count() > 0:
                pers.click(timeout=15000)

    page.wait_for_timeout(3000)

    # Step 2: Click "Scanned Documents Control"
    sdc = None
    for _ in range(8):
        for target_frame in [page] + list(page.frames):
            try:
                loc = target_frame.locator("text=Scanned Documents Control").first
                if loc.count() > 0 and loc.is_visible():
                    sdc = loc
                    break
            except Exception:
                continue
        if sdc is not None:
            break
        # Maybe Personnel Module accordion needs clicking
        try:
            pm = page.locator("text=Personnel Module").first
            if pm.count() > 0 and pm.is_visible():
                pm.click()
        except Exception:
            pass
        page.wait_for_timeout(1500)

    if sdc is None:
        raise RuntimeError("eBA menüsünde 'Scanned Documents Control' öğesi bulunamadı.")

    sdc.click(timeout=20000)
    page.wait_for_timeout(4500)

    # Wait for FrmDocumentControl iframe containing Select Personnels & Download Excel
    for _ in range(20):
        doc_frame, sel_btn = find_frame_with_button(
            page,
            ["Select Personnels", "Select Personnel"],
            prefer_url_substrings=["DocumentViewer", "FrmDocumentControl", "Workflow"],
        )
        if doc_frame and sel_btn:
            return doc_frame
        page.wait_for_timeout(1000)

    raise RuntimeError("FrmDocumentControl ('Select Personnels') ekranı açılamadı.")


def wait_for_modal_frame(page, timeout_sec=30):
    t_end = time.time() + timeout_sec
    while time.time() < t_end:
        mdl = find_frame_with_text(
            page,
            ["Add Personnels", "Choose Data Type", "Clear Personnels", "Personnel Count"],
            prefer_url_substrings=["WorkflowModalForm", "MdlPersonnelPicker", "Modal"],
        )
        if mdl:
            return mdl
        page.wait_for_timeout(700)
    return None


def click_exact_add_row_button(mdl, page):
    """Click the small 'Add' button inside the filter table (NOT 'Add Personnels')."""
    # Check if row 1 already has a Choose Data Type select/input
    has_row = mdl.evaluate(
        """() => {
            const selects = Array.from(document.querySelectorAll('select')).filter(s => s.offsetWidth > 0 && s.offsetHeight > 0);
            for (const s of selects) {
                const opts = Array.from(s.options).map(o => (o.text || '').trim());
                if (opts.some(t => t === 'Sicil No')) return true;
            }
            const inputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type])')).filter(i => i.offsetWidth > 0 && i.offsetHeight > 0);
            if (inputs.length >= 2) return true;
            return false;
        }"""
    )
    if has_row:
        return True

    # Find exact 'Add' button (input/button/a whose exact text/value is 'Add')
    clicked = mdl.evaluate(
        """() => {
            const nodes = Array.from(document.querySelectorAll('input[type="submit"], input[type="button"], button, a, span'));
            for (const el of nodes) {
                if (!(el.offsetWidth || el.offsetHeight)) continue;
                const label = (el.value || el.innerText || el.textContent || '').trim();
                if (label === 'Add' || label === 'Ekle') {
                    el.click();
                    return true;
                }
            }
            return false;
        }"""
    )
    if not clicked:
        add_loc = mdl.locator("input[value='Add'], button:text-is('Add'), a:text-is('Add')").first
        if add_loc.count() > 0:
            add_loc.click(force=True)
            clicked = True

    if clicked:
        page.wait_for_timeout(2500)
    return clicked


def select_sicil_no_in_modal(mdl, page):
    """Select 'Sicil No' in the first column ('Choose Data Type') of row 1."""
    # Strategy 1: Native <select> containing option 'Sicil No'
    native_selected = mdl.evaluate(
        """() => {
            const selects = Array.from(document.querySelectorAll('select')).filter(s => s.offsetWidth > 0 && s.offsetHeight > 0);
            for (const s of selects) {
                const opts = Array.from(s.options);
                const match = opts.find(o => (o.text || '').trim() === 'Sicil No');
                if (match) {
                    if (s.value !== match.value) {
                        s.value = match.value;
                        s.dispatchEvent(new Event('change', { bubbles: true }));
                        if (typeof s.onchange === 'function') {
                            try { s.onchange(); } catch (e) {}
                        }
                        return 'changed';
                    }
                    return 'already';
                }
            }
            return '';
        }"""
    )
    if native_selected == "changed":
        page.wait_for_timeout(2500)
        return True
    if native_selected == "already":
        return True

    # Strategy 2: DevExpress / Telerik / custom combobox in row 1
    # Check if 'Sicil No' is already displayed in the first combo input
    already_custom = mdl.evaluate(
        """() => {
            const inputs = Array.from(document.querySelectorAll('input')).filter(i => i.offsetWidth > 0 && i.offsetHeight > 0);
            return inputs.some(i => (i.value || '').trim() === 'Sicil No');
        }"""
    )
    if already_custom:
        return True

    # Click the dropdown arrow or first combobox input inside the filter table
    opened = mdl.evaluate(
        """() => {
            // Find table containing 'Choose Data Type'
            const tables = Array.from(document.querySelectorAll('table'));
            for (const tbl of tables) {
                if (!tbl.innerText || !tbl.innerText.includes('Choose Data Type')) continue;
                // Find first visible dropdown button/arrow or text input inside data row
                const arrow = tbl.querySelector('td.dxeButtonEditButton, .dxeButton, .rcbActionCell a, [id*="B-1"], [id*="Arrow"]');
                if (arrow && (arrow.offsetWidth || arrow.offsetHeight)) {
                    arrow.click();
                    return 'arrow';
                }
                const inp = tbl.querySelector('input[type="text"], input:not([type])');
                if (inp && (inp.offsetWidth || inp.offsetHeight)) {
                    inp.click();
                    return 'input';
                }
            }
            return '';
        }"""
    )
    if not opened:
        # Broad fallback: click first visible dropdown button in modal
        arrow = mdl.locator(".dxeButton, .rcbActionCell a, [id*='Arrow'], [id*='B-1']").first
        if arrow.count() > 0:
            arrow.click(force=True)
            opened = "fallback_arrow"

    page.wait_for_timeout(1200)

    # Now find and click exact 'Sicil No' item in popup (check mdl first, then page)
    for scope in [mdl, page]:
        try:
            opt = scope.locator("td:text-is('Sicil No'), li:text-is('Sicil No'), div:text-is('Sicil No'), option:text-is('Sicil No')").first
            if opt.count() > 0:
                opt.scroll_into_view_if_needed(timeout=5000)
                opt.click(force=True, timeout=5000)
                page.wait_for_timeout(2500)
                return True
        except Exception:
            continue

    # Last fallback: type 'Sicil No' + Enter into focused element
    try:
        page.keyboard.type("Sicil No", delay=40)
        page.wait_for_timeout(600)
        page.keyboard.press("Enter")
        page.wait_for_timeout(2500)
        return True
    except Exception:
        return False


def fill_enter_values(mdl, page, sicil_str: str) -> bool:
    """Fill the 'Enter Value/s' text input in row 1 with space-separated sicil numbers."""
    # Find the exact input under the 'Enter Value/s' header column, or fallback to editable text input in filter grid
    filled = mdl.evaluate(
        """(val) => {
            const setVal = (el) => {
                if (el.maxLength && el.maxLength > 0 && el.maxLength < val.length) {
                    el.removeAttribute('maxlength');
                }
                el.focus();
                el.value = val;
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
                el.dispatchEvent(new Event('blur', { bubbles: true }));
                return el.value === val;
            };

            // 1. Match by column header 'Enter Value'
            const tables = Array.from(document.querySelectorAll('table'));
            for (const tbl of tables) {
                const headerCells = Array.from(tbl.querySelectorAll('th, tr:first-child td'));
                let targetColIdx = -1;
                headerCells.forEach((cell, idx) => {
                    const t = (cell.innerText || cell.textContent || '').trim().toLowerCase();
                    if (t.includes('enter value')) targetColIdx = idx;
                });
                if (targetColIdx !== -1) {
                    const rows = Array.from(tbl.querySelectorAll('tr'));
                    for (let r = 1; r < rows.length; r++) {
                        const cells = Array.from(rows[r].children);
                        if (cells.length > targetColIdx) {
                            const inp = cells[targetColIdx].querySelector('input[type="text"], input:not([type]), textarea');
                            if (inp && (inp.offsetWidth || inp.offsetHeight) && !inp.disabled && !inp.readOnly) {
                                return setVal(inp);
                            }
                        }
                    }
                }
            }

            // 2. Fallback: look for input with id/name hinting value/text, or non-readonly text input that isn't 'Sicil No' / 'AND' / 'OR'
            const allInputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type]), textarea'))
                .filter(i => (i.offsetWidth || i.offsetHeight) && !i.disabled && !i.readOnly);

            // Prefer input whose id/name contains Value / txt / Enter
            for (const inp of allInputs) {
                const hint = ((inp.id || '') + ' ' + (inp.name || '')).toLowerCase();
                if (hint.includes('val') || hint.includes('txt') || hint.includes('text')) {
                    const cur = (inp.value || '').trim();
                    if (cur !== 'Sicil No' && cur !== 'AND' && cur !== 'OR') {
                        return setVal(inp);
                    }
                }
            }

            // Last fallback: pick editable input whose value is not 'Sicil No' / 'AND' / 'OR'
            for (const inp of allInputs) {
                const cur = (inp.value || '').trim();
                if (cur !== 'Sicil No' && cur !== 'AND' && cur !== 'OR') {
                    return setVal(inp);
                }
            }
            return false;
        }""",
        sicil_str,
    )
    if filled:
        page.wait_for_timeout(400)
        return True
    return False


def is_modal_open(page) -> bool:
    for fr in page.frames:
        try:
            u = (fr.url or "").lower()
            if "workflowmodalform" in u or "mdlpersonnelpicker" in u:
                # Also verify frame's iframe element is visible in parent
                el = fr.frame_element()
                if el and el.is_visible():
                    return True
        except Exception:
            continue
    mdl = find_frame_with_text(
        page,
        ["Add Personnels", "Clear Personnels"],
        prefer_url_substrings=["WorkflowModalForm", "MdlPersonnelPicker"],
    )
    if mdl:
        try:
            el = mdl.frame_element()
            if el and el.is_visible():
                return True
        except Exception:
            return True
    return False


def click_ok_to_close_modal(mdl, page) -> tuple[bool, str]:
    """Click the purple checkmark OK button on MdlPersonnelPicker and VERIFY modal closes."""
    diag_notes = []
    # Build ordered list of scopes: parent frames first (eBA toolbar is usually on the modal container or inside mdl)
    scopes = [page] + [fr for fr in page.frames if fr != page.main_frame]

    # 1. Try Playwright real clicks on visible OK buttons near MdlPersonnelPicker / Cancel
    selectors = [
        "[title='OK']",
        "[alt='OK']",
        "button:has-text('OK')",
        "a:has-text('OK')",
        "input[value='OK']",
        "td:text-is('OK')",
        "span:text-is('OK')",
        "div:text-is('OK')",
    ]

    for sc in scopes:
        for sel in selectors:
            try:
                loc = sc.locator(sel)
                cnt = loc.count()
                for i in range(min(cnt, 6)):
                    item = loc.nth(i)
                    if not item.is_visible():
                        continue
                    box = item.bounding_box()
                    if not box or box["width"] > 180 or box["height"] > 120 or box["width"] < 6:
                        continue
                    # In Screenshot 3/5, OK is in the right half modal panel (x > 400) or inside the modal iframe (x < 300 inside iframe)
                    diag_notes.append(f"try({sel}@{round(box['x'])},{round(box['y'])})")
                    try:
                        item.click(timeout=5000)
                    except Exception:
                        item.click(force=True, timeout=5000)
                    for _ in range(10):
                        page.wait_for_timeout(400)
                        if not is_modal_open(page):
                            return True, "ok_closed:" + sel
            except Exception:
                continue

    # 2. Fallback: find DOM element containing text 'OK' whose sibling/parent contains 'Cancel', and click its bounding box center via real mouse!
    for sc in scopes:
        try:
            box_info = sc.evaluate(
                """() => {
                    const all = Array.from(document.querySelectorAll('*'));
                    for (const el of all) {
                        if (!(el.offsetWidth || el.offsetHeight)) continue;
                        const txt = (el.innerText || el.textContent || '').trim();
                        if (txt !== 'OK') continue;
                        const r = el.getBoundingClientRect();
                        if (r.width <= 0 || r.width > 160 || r.height > 120) continue;
                        // Walk up 3 levels to check if Cancel is nearby
                        let p = el.parentElement;
                        let nearCancel = false;
                        for (let k = 0; k < 4 && p; k++) {
                            if ((p.innerText || '').includes('Cancel')) { nearCancel = true; break; }
                            p = p.parentElement;
                        }
                        if (nearCancel) {
                            const target = el.closest('a,button,td,li,[onclick],.dx-button,[class*="btn"],[class*="Btn"],[class*="Button"],[class*="Ribbon"]') || el.parentElement || el;
                            target.click();
                            const tr = target.getBoundingClientRect();
                            return { clicked: true, html: target.outerHTML.slice(0, 220), x: tr.x + tr.width/2, y: tr.y + tr.height/2 };
                        }
                    }
                    return null;
                }"""
            )
            if box_info:
                diag_notes.append(f"nearCancel:{box_info.get('html','')[:120]}")
                for _ in range(10):
                    page.wait_for_timeout(400)
                    if not is_modal_open(page):
                        return True, "ok_closed:nearCancel"
        except Exception:
            continue

    # Dump elements containing OK/Cancel across scopes for exact debugging
    dump = []
    for sc in scopes:
        try:
            d = sc.evaluate(
                """() => Array.from(document.querySelectorAll('*'))
                    .filter(el => (el.offsetWidth||el.offsetHeight) && ((el.innerText||'').trim()==='OK' || (el.title||'')==='OK'))
                    .slice(0,5)
                    .map(el => (el.parentElement ? el.parentElement.outerHTML : el.outerHTML).slice(0, 180))"""
            )
            if d:
                dump.extend(d)
        except Exception:
            continue
    return False, f"modal_still_open; notes={diag_notes[:6]}; dump={dump[:3]}"


def main():
    t0 = time.time()
    try:
        raw = sys.stdin.read()
        cfg = json.loads(raw or "{}")
    except Exception as e:
        print(json.dumps({"success": False, "message": f"Geçersiz giriş JSON: {e}"}))
        return

    login_url = str(cfg.get("login_url") or "https://pearl.pondera.network/eba.net/Desktop/Login.aspx").strip()
    username = str(cfg.get("username") or "").strip()
    password = str(cfg.get("password") or "").strip()
    raw_sicils = cfg.get("sicils") or []
    batch_size = max(1, min(500, int(cfg.get("batch_size") or 500)))
    output_dir = str(cfg.get("output_dir") or os.path.join(os.getcwd(), "uploads", "eba_scans_batches")).strip()
    progress_file = str(cfg.get("progress_file") or "").strip()

    # Deduplicate and clean sicil numbers while preserving order
    seen = set()
    sicils = []
    for s in raw_sicils:
        clean = str(s or "").strip()
        if clean and clean not in seen:
            seen.add(clean)
            sicils.append(clean)

    if not username or not password:
        print(json.dumps({"success": False, "message": "eBA kullanıcı adı veya şifre eksik."}))
        return

    if not sicils:
        print(json.dumps({"success": False, "message": "Sorgulanacak aktif personel sicil listesi boş."}))
        return

    os.makedirs(output_dir, exist_ok=True)
    batches = [sicils[i : i + batch_size] for i in range(0, len(sicils), batch_size)]
    total_batches = len(batches)
    total_sicils = len(sicils)

    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:
        print(json.dumps({"success": False, "message": f"Sunucuda Playwright kurulu değil ({e})."}))
        return

    downloaded_files = []
    failed_batches = []

    try:
        write_progress(
            progress_file,
            4,
            f"eBA oturumu açılıyor ({total_sicils} sicil, {total_batches} paket × {batch_size})...",
            0,
            total_batches,
            0,
            total_sicils,
        )

        with sync_playwright() as p:
            browser = launch_browser(p)
            ctx = browser.new_context(viewport={"width": 1600, "height": 960}, accept_downloads=True)
            page = ctx.new_page()
            dialogs_seen = []
            page.on("dialog", lambda d: (dialogs_seen.append(d.message), d.accept()))

            page.goto(login_url, wait_until="domcontentloaded", timeout=60000)
            page.wait_for_timeout(1200)

            page.fill("input#username", username)
            page.fill("input#password", password)
            page.locator("input#password").press("Enter")
            page.wait_for_timeout(4500)

            if "Login.aspx" in page.url:
                dx_btn = page.locator(".dx-button, button:visible").first
                if dx_btn.count() > 0:
                    dx_btn.click(force=True)
                    page.wait_for_timeout(4500)

            if "Login.aspx" in page.url:
                browser.close()
                print(json.dumps({"success": False, "message": "eBA girişi başarısız. Kullanıcı adı veya şifreyi kontrol edin."}))
                return

            write_progress(
                progress_file,
                10,
                "eBA oturumu açıldı. Scanned Documents Control (FrmDocumentControl) açılıyor...",
                0,
                total_batches,
                0,
                total_sicils,
            )

            doc_frame = open_scanned_documents_control(page)

            processed_sicils = 0
            for b_idx, batch in enumerate(batches, start=1):
                batch_ok = False
                last_err = ""
                for attempt in range(1, 3):
                    try:
                        base_pct = 12 + int(((b_idx - 1) / max(1, total_batches)) * 78)
                        write_progress(
                            progress_file,
                            base_pct,
                            f"Paket {b_idx}/{total_batches} ({len(batch)} sicil) — Select Personnels açılıyor...",
                            b_idx,
                            total_batches,
                            processed_sicils,
                            total_sicils,
                        )

                        # Re-locate FrmDocumentControl frame & Select Personnels button
                        doc_frame, sel_btn = find_frame_with_button(
                            page,
                            ["Select Personnels", "Select Personnel"],
                            prefer_url_substrings=["DocumentViewer", "FrmDocumentControl", "Workflow"],
                        )
                        if not doc_frame or not sel_btn:
                            doc_frame = open_scanned_documents_control(page)
                            doc_frame, sel_btn = find_frame_with_button(
                                page,
                                ["Select Personnels", "Select Personnel"],
                                prefer_url_substrings=["DocumentViewer", "FrmDocumentControl", "Workflow"],
                            )
                        if not sel_btn:
                            raise RuntimeError("Select Personnels butonu bulunamadı.")

                        sel_btn.click(timeout=20000)
                        mdl = wait_for_modal_frame(page, timeout_sec=30)
                        if not mdl:
                            raise RuntimeError("MdlPersonnelPicker penceresi açılamadı.")

                        # Clear previously selected personnels if any
                        cur_cnt = get_personnel_count(mdl)
                        if cur_cnt > 0:
                            clr_btn = mdl.locator(
                                "input[value*='Clear Personnels' i], button:has-text('Clear Personnels'), a:has-text('Clear Personnels')"
                            ).first
                            if clr_btn.count() > 0:
                                clr_btn.click(force=True)
                                for _ in range(20):
                                    page.wait_for_timeout(500)
                                    if get_personnel_count(mdl) == 0:
                                        break

                        # Ensure filter row 1 exists
                        if not click_exact_add_row_button(mdl, page):
                            raise RuntimeError(f"MdlPersonnelPicker 'Add' butonu bulunamadı. Diag={dump_frame_diag(mdl)}")

                        # Select 'Sicil No' in Choose Data Type
                        if not select_sicil_no_in_modal(mdl, page):
                            raise RuntimeError(f"'Sicil No' seçeneği seçilemedi. Diag={dump_frame_diag(mdl)}")

                        # Fill Enter Value/s with space-separated sicils
                        sicil_str = " ".join(batch)
                        if not fill_enter_values(mdl, page, sicil_str):
                            raise RuntimeError(f"'Enter Value/s' alanı doldurulamadı. Diag={dump_frame_diag(mdl)}")

                        write_progress(
                            progress_file,
                            base_pct + 2,
                            f"Paket {b_idx}/{total_batches} ({len(batch)} sicil) — Add Personnels listeleniyor...",
                            b_idx,
                            total_batches,
                            processed_sicils,
                            total_sicils,
                        )

                        # Click Add Personnels
                        add_p_btn = mdl.locator(
                            "input[value*='Add Personnels' i], button:has-text('Add Personnels'), a:has-text('Add Personnels')"
                        ).first
                        if add_p_btn.count() == 0:
                            raise RuntimeError(f"'Add Personnels' butonu bulunamadı. Diag={dump_frame_diag(mdl)}")
                        add_p_btn.click(force=True)

                        # Wait for Personnel Count > 0 (up to 150 seconds for 500-sicil batches)
                        loaded_cnt = 0
                        for _ in range(300):
                            page.wait_for_timeout(500)
                            c = get_personnel_count(mdl)
                            if c > 0:
                                loaded_cnt = c
                                break

                        if loaded_cnt <= 0:
                            # Large batches should not silently skip on attempt 1 (eBA postback may still be processing)
                            if len(batch) >= 20 and attempt == 1:
                                raise RuntimeError(
                                    f"Paket {b_idx} için 'Add Personnels' 150 sn içinde sonuç dönmedi (Personnel Count=0); tekrar deneniyor."
                                )
                            click_ok_to_close_modal(mdl, page)
                            processed_sicils += len(batch)
                            batch_ok = True
                            break

                        # Click OK to confirm selection & close modal
                        ok_closed, ok_diag = click_ok_to_close_modal(mdl, page)
                        if not ok_closed:
                            raise RuntimeError(f"MdlPersonnelPicker 'OK' pencereyi kapatamadı ({ok_diag[:260]}).")

                        page.wait_for_timeout(1500)

                        write_progress(
                            progress_file,
                            base_pct + 4,
                            f"Paket {b_idx}/{total_batches} ({loaded_cnt} eşleşen sicil) — Download Excel indiriliyor...",
                            b_idx,
                            total_batches,
                            processed_sicils,
                            total_sicils,
                        )

                        # Click Download Excel on FrmDocumentControl
                        doc_frame, dl_btn = find_frame_with_button(
                            page,
                            ["Download Excel"],
                            prefer_url_substrings=["DocumentViewer", "FrmDocumentControl", "Workflow"],
                        )
                        if not dl_btn:
                            raise RuntimeError("FrmDocumentControl 'Download Excel' butonu bulunamadı.")

                        dl_timeout_ms = max(90000, min(300000, 75000 + len(batch) * 450))
                        dl = None
                        popup_downloads = []

                        def _on_popup(pop):
                            pop.on("download", lambda d: popup_downloads.append(d))

                        ctx.on("page", _on_popup)
                        try:
                            with page.expect_download(timeout=dl_timeout_ms) as dl_info:
                                dl_btn.click(timeout=20000)
                            dl = dl_info.value
                        except Exception as dl_err:
                            if popup_downloads:
                                dl = popup_downloads[0]
                            else:
                                dl_html = ""
                                try:
                                    dl_html = dl_btn.evaluate("el => el.outerHTML").strip()[:180]
                                except Exception:
                                    pass
                                raise RuntimeError(
                                    f"Download Excel indirilemedi ({dl_err}); btn={dl_html}; dialogs={dialogs_seen[-3:]}; modalOpen={is_modal_open(page)}"
                                )
                        finally:
                            try:
                                ctx.remove_listener("page", _on_popup)
                            except Exception:
                                pass

                        out_path = os.path.join(output_dir, f"Document_Control_batch_{b_idx:03d}.xlsx")
                        dl.save_as(out_path)

                        sz = os.path.getsize(out_path) if os.path.exists(out_path) else 0
                        if sz < 1500:
                            raise RuntimeError(f"İndirilen paket {b_idx} dosyası çok küçük ({sz} byte).")

                        downloaded_files.append(out_path)
                        processed_sicils += len(batch)
                        batch_ok = True
                        break
                    except Exception as e:
                        last_err = str(e)
                        # Close any lingering modal before retry
                        try:
                            mdl_retry = wait_for_modal_frame(page, timeout_sec=2)
                            if mdl_retry:
                                cancel_loc = page.locator("text=Cancel").first
                                if cancel_loc.count() > 0 and cancel_loc.is_visible():
                                    cancel_loc.click(force=True)
                                    page.wait_for_timeout(1500)
                        except Exception:
                            pass
                        if attempt < 2:
                            page.wait_for_timeout(2000)

                if not batch_ok:
                    failed_batches.append({"batch": b_idx, "size": len(batch), "error": last_err[:400]})
                    # If very first batch failed, abort early with diagnostic so user sees exact issue quickly
                    if b_idx == 1 and not downloaded_files:
                        browser.close()
                        print(
                            json.dumps(
                                {
                                    "success": False,
                                    "message": f"1. paket indirilemedi: {last_err[:380]}",
                                    "failedBatches": failed_batches,
                                    "durationSec": round(time.time() - t0, 1),
                                },
                                ensure_ascii=False,
                            )
                        )
                        return

            browser.close()

        if not downloaded_files:
            print(
                json.dumps(
                    {
                        "success": False,
                        "message": "Hiçbir eBA Evrak Skan paketi indirilemedi.",
                        "failedBatches": failed_batches,
                        "durationSec": round(time.time() - t0, 1),
                    },
                    ensure_ascii=False,
                )
            )
            return

        write_progress(
            progress_file,
            92,
            f"{len(downloaded_files)}/{total_batches} paket indirildi. Excel dosyaları birleştirilip veritabanına işleniyor...",
            total_batches,
            total_batches,
            processed_sicils,
            total_sicils,
        )

        print(
            json.dumps(
                {
                    "success": True,
                    "downloadedFiles": downloaded_files,
                    "batchesCompleted": len(downloaded_files),
                    "totalBatches": total_batches,
                    "failedBatches": failed_batches,
                    "totalSicils": total_sicils,
                    "durationSec": round(time.time() - t0, 1),
                },
                ensure_ascii=False,
            )
        )
    except Exception as e:
        print(
            json.dumps(
                {
                    "success": False,
                    "message": f"eBA Evrak Skan otomasyon hatası: {e}",
                    "durationSec": round(time.time() - t0, 1),
                },
                ensure_ascii=False,
            )
        )


if __name__ == "__main__":
    main()
