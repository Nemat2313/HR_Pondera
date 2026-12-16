"""
Pondera HR & Powerise Gosuslugi RPA Worker (Python + Playwright)
Automated Foreign Worker Dismissal Notification to MVD (Gosuslugi Service 600585/1)

Ported from Powerise (gosuslugi_dismissal_robot.py) and upgraded with Pondera VKS State-Machine Engine:
1. Attaches to open Chrome with active Gosuslugi/Rutoken session (CDP: http://localhost:9222)
2. Launches Chrome with Persistent User Profile if not open
3. Processes data from Pondera HR UI Queue (active_dismissal_queue.json) or GosUsluga_ увольнения.xlsx
4. Uses MVD-style non-blocking JS + physical mouse coordinate selection for OKVED 43.29
   ('43.29, Производство прочих строительно-монтажных работ'), Organization Status, Citizenship,
   Patent Region, DaData Work Address, and MVD Department.
"""

import sys
import os
import re
import time
import json
import shutil
import argparse
import logging
from datetime import datetime
from typing import Dict, Any, List, Optional
import openpyxl
from openpyxl.styles import PatternFill

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding="utf-8")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler(f"gosuslugi_dismissal_rpa_{datetime.now().strftime('%Y%m%d')}.log", encoding="utf-8")
    ]
)
logger = logging.getLogger("PonderaGosuslugiDismissalRPA")

try:
    from playwright.sync_api import sync_playwright, Page
except ImportError:
    logger.error("Playwright is not installed! Run: pip install playwright")
    sys.exit(1)

MANUAL_CONTINUE_SIGNAL = os.path.join(os.path.dirname(os.path.abspath(__file__)), "manual_continue.signal")
PAUSE_SIGNAL_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rpa_pause.signal")

_SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)
from company_guard import (
    WrongCompanyAccountError,
    resolve_effective_expected_company,
    verify_gosuslugi_header_company,
    verify_verno_screen_company,
)

DEFAULT_CONFIG = {
    "FORM_URL": "https://www.gosuslugi.ru/600585/1/form",
    "EXPECTED_COMPANY_NAME": 'ООО "ПОНДЕРА-ИНДУСТРИ"',
    "TYPE_COMPANY": "Юридическое лицо",
    "OKVED_TEXT": "Строительство жилых и нежилых зданий",
    "OKVED_CODE": "41.20",
    "PATENT_REGION": "Ленинградская",
    "PATENT_REGION_FULL": "Ленинградская область",
    "WORK_ADDRESS": "188471, обл. Ленинградская, р-н. Кингисеппский, п. Усть-Луга",
    "WORK_POSTAL_CODE": "188471",
    "UFMS_DEPARTMENT": "",
    "DEFAULT_EXCEL_PATH": r"C:\Users\nemat\Downloads\GosUsluga_ увольнения.xlsx",
    "CDP_PORT": 9222,
    "TIMEOUT_MS": 120000,
    "MAX_SCREEN_WAIT_SEC": 180,
    "DELETE_OLD_DRAFTS": True,
    "DRAFT_ONLY_MODE": False,
    "ACTION_DELAY_SEC": 0.5,
}

PATENT_SERIES_TO_REGION = {
    "72": ("Тюменская", "Тюменская область"),
    "47": ("Ленинградская", "Ленинградская область"),
    "78": ("Санкт-Петербург", "г. Санкт-Петербург"),
    "77": ("Москва", "г. Москва"),
    "99": ("Москва", "г. Москва"),
    "50": ("Московская", "Московская область"),
    "28": ("Амурская", "Амурская область"),
    "16": ("Татарстан", "Республика Татарстан"),
    "02": ("Башкортостан", "Республика Башкортостан"),
    "52": ("Нижегородская", "Нижегородская область"),
    "23": ("Краснодарский", "Краснодарский край"),
    "66": ("Свердловская", "Свердловская область"),
    "86": ("Ханты-Мансийский", "Ханты-Мансийский автономный округ"),
    "89": ("Ямало-Ненецкий", "Ямало-Ненецкий автономный округ"),
}


class InsufficientPermissionsError(Exception):
    """Raised when Gosuslugi blocks submission due to missing power of attorney ('У вас недостаточно полномочий для отправки уведомлений')."""
    pass


class GosuslugiDismissalBot:
    def __init__(self, page: Page, config: Dict[str, Any] = None, notification_type: str = "dismissal"):
        self.page = page
        self.current_row: Dict[str, Any] = {}
        self.notification_type = "hiring" if str(notification_type or "").lower() == "hiring" else "dismissal"
        self.cfg = {**DEFAULT_CONFIG, **(config or {})}
        # Respect company-specific OKVED, Work Address, and UFMS_DEPARTMENT from Powerise config.
        # Empty UFMS_DEPARTMENT means auto-mode: keep Gosuslugi's default regional MVD by work address.
        self.cfg["OKVED_CODE"] = str(self.cfg.get("OKVED_CODE") or DEFAULT_CONFIG["OKVED_CODE"]).strip()
        self.cfg["OKVED_TEXT"] = str(self.cfg.get("OKVED_TEXT") or DEFAULT_CONFIG["OKVED_TEXT"]).strip()
        self.cfg["WORK_ADDRESS"] = str(self.cfg.get("WORK_ADDRESS") or DEFAULT_CONFIG["WORK_ADDRESS"]).strip()
        self.cfg["WORK_POSTAL_CODE"] = str(self.cfg.get("WORK_POSTAL_CODE") or "").strip()
        self.cfg["UFMS_DEPARTMENT"] = str(self.cfg.get("UFMS_DEPARTMENT") or "").strip()

    def wait_for_page_stable(
        self,
        expected_selectors: str = "",
        gone_selectors: str = "",
        step_label: str = "Page",
        timeout_sec: int = 45,
        settle_ms: int = 350,
    ) -> bool:
        """
        Waits until Gosuslugi finishes rendering the target step:
        - No visible loaders/spinners ('button.loader', 'lib-spinner', 'Это может занять несколько секунд')
        - Any previous-step selectors (`gone_selectors`) have disappeared
        - At least one target selector (`expected_selectors`) is visible and interactive (width > 10, height > 10)
        Then pauses briefly (`settle_ms`) so Angular binds inputs before the robot types.
        """
        # Strip any Playwright-only pseudo-selectors so document.querySelectorAll never fails silently
        def _clean_css(s: str) -> str:
            if not s:
                return ""
            return ", ".join(
                p.replace(":visible", "").strip()
                for p in s.split(",")
                if p.strip() and ":has-text(" not in p and ":text(" not in p
            )

        expected_selectors = _clean_css(expected_selectors)
        gone_selectors = _clean_css(gone_selectors)
        ticks = max(4, int(timeout_sec * 4))
        for tick in range(ticks):
            if os.path.exists(PAUSE_SIGNAL_FILE):
                self.wait_if_paused_or_logged_out()
            self.check_and_handle_error_modal()
            try:
                ready = bool(
                    self.page.evaluate(
                        """({ expSel, goneSel }) => {
                            const vis = (el) => {
                                if (!el) return false;
                                const r = el.getBoundingClientRect();
                                if (r.width <= 5 || r.height <= 5) return false;
                                const st = window.getComputedStyle(el);
                                return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05;
                            };
                            // 1) Wait while any loader/spinner or wait banner is visible
                            const loaders = document.querySelectorAll('button.loader, lib-spinner, .epgu-loader, .loader-overlay');
                            for (const l of loaders) {
                                if (vis(l)) return false;
                            }
                            const bodyTxt = (document.body && document.body.innerText) || '';
                            if (bodyTxt.includes('Это может занять несколько секунд')) return false;

                            // 2) Wait until previous step elements are gone
                            if (goneSel) {
                                const goneEls = document.querySelectorAll(goneSel);
                                for (const g of goneEls) {
                                    if (vis(g)) return false;
                                }
                            }

                            // 3) Wait until at least one expected element is visible and non-disabled
                            if (expSel) {
                                const expEls = document.querySelectorAll(expSel);
                                let found = false;
                                for (const e of expEls) {
                                    if (vis(e)) {
                                        const r = e.getBoundingClientRect();
                                        if (r.width > 10 && r.height > 10) {
                                            found = true;
                                            break;
                                        }
                                    }
                                }
                                if (!found) return false;
                            }
                            return true;
                        }""",
                        {"expSel": expected_selectors, "goneSel": gone_selectors},
                    )
                )
                if ready:
                    if settle_ms > 0:
                        self.page.wait_for_timeout(settle_ms)
                    return True
            except Exception:
                pass
            if tick > 0 and tick % 40 == 0:
                logger.info(f"{step_label}: Ожидание полной загрузки страницы... ({int(tick * 0.25)} сек)")
            self.page.wait_for_timeout(250)
        return False

    def enable_background_focus_emulation(self):
        """Ensures Chrome CDP tab processes focus/input/dropdown events even when behind another window or over AnyDesk."""
        try:
            cdp = self.page.context.new_cdp_session(self.page)
            cdp.send("Emulation.setFocusEmulationEnabled", {"enabled": True})
        except Exception:
            pass

    def check_and_stop_if_insufficient_permissions(self):
        try:
            body_text = ""
            try:
                body_text = self.page.locator("body").inner_text(timeout=2000)
            except Exception:
                pass
            body_lower = (body_text or "").lower()
            has_no_poa = (
                "недостаточно полномочий для отправки" in body_lower
                or (
                    "недостаточно полномочий" in body_lower
                    and ("сохранится в черновиках" in body_lower or "выдать вам доверенность" in body_lower or "отправить ещё раз" in body_lower)
                )
            )
            if has_no_poa:
                err_msg = (
                    "У вас недостаточно полномочий для отправки уведомлений! "
                    "Заявление сохранено в черновиках (требуется доверенность с полномочием «Подача заявлений»). Робот остановлен."
                )
                logger.error(f"FATAL_STOP: {err_msg}")
                raise InsufficientPermissionsError(err_msg)
        except InsufficientPermissionsError:
            raise
        except Exception:
            pass

    def is_on_login_page(self) -> bool:
        try:
            cur_url = (self.page.url or "").lower()
            if "esia.gosuslugi.ru/login" in cur_url or "esia.gosuslugi.ru/idp" in cur_url:
                return True
            login_inputs = self.page.locator(
                "input#login:visible, input#password:visible, input[name='login']:visible, input[type='password']:visible"
            )
            if login_inputs.count() > 0:
                return True
            body_text = self.page.locator("body").inner_text(timeout=1200)
            if (
                ("Телефон / Эл. почта / СНИЛС" in body_text and "Войти" in body_text)
                or ("Другой пользователь" in body_text and "Пароль" in body_text)
                or "Не удаётся войти" in body_text
                or ("Пароль" in body_text and "Восстановить" in body_text and "Войти" in body_text)
            ):
                return True
        except Exception:
            pass
        return False

    def is_service_unavailable_ip_block(self) -> bool:
        try:
            cur_url = (self.page.url or "").lower()
            if "gosuslugi.ru" not in cur_url:
                return False
            body_text = self.page.locator("body").inner_text(timeout=1200)
            if "Сервис МВД не отвечает" in body_text:
                return False
            if "Сервис недоступен" in body_text and (
                "Служба поддержки знает о проблеме" in body_text or "Попробуйте зайти позже" in body_text
            ):
                return True
            if "Доступ ограничен" in body_text or "Подозрительная активность" in body_text:
                return True
        except Exception:
            pass
        return False

    def is_mvd_service_down(self) -> bool:
        try:
            cur_url = (self.page.url or "").lower()
            if "gosuslugi.ru" not in cur_url:
                return False
            body_text = self.page.locator("body").inner_text(timeout=1200)
            if "Сервис МВД не отвечает" in body_text:
                return True
        except Exception:
            pass
        return False

    def wait_if_paused_or_logged_out(self) -> bool:
        paused_once = False
        while True:
            logged_out = self.is_on_login_page()
            mvd_down = False
            service_unavail = False
            if not logged_out:
                mvd_down = self.is_mvd_service_down()
                if not mvd_down and self.is_service_unavailable_ip_block():
                    self.page.wait_for_timeout(1500)
                    service_unavail = self.is_service_unavailable_ip_block()
            manual_paused = os.path.exists(PAUSE_SIGNAL_FILE)
            if not logged_out and not mvd_down and not service_unavail and not manual_paused:
                break
            paused_once = True
            if os.path.exists(MANUAL_CONTINUE_SIGNAL):
                try:
                    os.remove(MANUAL_CONTINUE_SIGNAL)
                except Exception:
                    pass
            if mvd_down:
                try:
                    with open(PAUSE_SIGNAL_FILE, "w", encoding="utf-8") as pf:
                        pf.write("paused_for_mvd_down")
                except Exception:
                    pass
                logger.warning(
                    "ROBOT_PAUSED: Gosuslugi «Сервис МВД не отвечает» uyarısı verdi — robot otomatik DURAKLATILDI (PAUSE). "
                    "MVD servisi düzeldiğinde «Devam Et (Продолжить)» butonuna basın."
                )
                logger.warning(
                    "WAITING_FOR_USER: «Сервис МВД не отвечает» — Robot otomatik duraklatıldı. "
                    "Hazır olduğunuzda «Devam Et (Продолжить)» butonuna basın."
                )
            elif service_unavail:
                try:
                    with open(PAUSE_SIGNAL_FILE, "w", encoding="utf-8") as pf:
                        pf.write("paused_for_ip_block")
                except Exception:
                    pass
                logger.warning(
                    "PAUSED_FOR_IP_BLOCK: Gosuslugi «Сервис недоступен» uyarısı verdi (IP kısıtlaması). "
                    "Telefon Wi-Fi Hotspot / farklı bir IP'ye geçip «Devam Et (Resume)» butonuna basın."
                )
            elif logged_out:
                try:
                    with open(PAUSE_SIGNAL_FILE, "w", encoding="utf-8") as pf:
                        pf.write("paused_for_login")
                except Exception:
                    pass
                logger.warning(
                    "PAUSED_FOR_LOGIN: Сессия Госуслуг завершилась (выход из аккаунта). "
                    "Робот поставлен на ПАУЗУ! Войдите в аккаунт Госуслуг в окне Chrome, а затем нажмите кнопку «Продолжить (Devam Et)»."
                )
            else:
                logger.info(
                    "ROBOT_PAUSED: Робот поставлен на паузу пользователем. Ожидание нажатия кнопки «Продолжить (Devam Et)»..."
                )
            while os.path.exists(PAUSE_SIGNAL_FILE):
                if os.path.exists(MANUAL_CONTINUE_SIGNAL):
                    try:
                        os.remove(MANUAL_CONTINUE_SIGNAL)
                    except Exception:
                        pass
                    try:
                        if os.path.exists(PAUSE_SIGNAL_FILE):
                            os.remove(PAUSE_SIGNAL_FILE)
                    except Exception:
                        pass
                    break
                self.page.wait_for_timeout(1000)
            if mvd_down:
                try:
                    self.page.goto(self.cfg["FORM_URL"], wait_until="domcontentloaded", timeout=30000)
                    self.page.wait_for_timeout(2000)
                except Exception:
                    pass
                if self.is_mvd_service_down():
                    logger.warning(
                        "ROBOT_PAUSED: «Сервис МВД не отвечает» hâlâ devam ediyor — robot tekrar duraklatıldı. "
                        "Bir süre bekleyip tekrar «Devam Et (Продолжить)» butonuna basın."
                    )
                    try:
                        with open(PAUSE_SIGNAL_FILE, "w", encoding="utf-8") as pf:
                            pf.write("paused_for_mvd_down")
                    except Exception:
                        pass
                    continue
            if service_unavail:
                try:
                    self.page.reload(wait_until="domcontentloaded", timeout=30000)
                    self.page.wait_for_timeout(2000)
                except Exception:
                    pass
                if self.is_service_unavailable_ip_block():
                    logger.warning(
                        "PAUSED_FOR_IP_BLOCK: Gosuslugi hâlâ «Сервис недоступен» gösteriyor! "
                        "Farklı bir IP / telefon Wi-Fi Hotspot bağlantısına geçip tekrar «Devam Et (Resume)» butonuna basın."
                    )
                    try:
                        with open(PAUSE_SIGNAL_FILE, "w", encoding="utf-8") as pf:
                            pf.write("paused_for_ip_block")
                    except Exception:
                        pass
                    continue
            if self.is_on_login_page():
                logger.warning(
                    "PAUSED_FOR_LOGIN: Вход в Госуслуги ещё не выполнен! Сначала войдите в Госуслуги в Chrome, затем нажмите «Продолжить (Devam Et)»."
                )
                try:
                    with open(PAUSE_SIGNAL_FILE, "w", encoding="utf-8") as pf:
                        pf.write("paused_for_login")
                except Exception:
                    pass
                continue
            logger.info("LOGIN_RESTORED: Работа робота возобновлена! Продолжаем с текущего сотрудника...")
            self.page.wait_for_timeout(1500)
            break
        return paused_once

    def wait_for_manual_intervention(self, step_msg: str):
        """Pauses the robot and notifies the Pondera HR UI so the user can manually fix a field and click Continue."""
        if os.path.exists(MANUAL_CONTINUE_SIGNAL):
            try:
                os.remove(MANUAL_CONTINUE_SIGNAL)
            except Exception:
                pass

        logger.warning(f"WAITING_FOR_USER: {step_msg}")
        for _ in range(600):  # Wait up to 10 minutes
            if os.path.exists(MANUAL_CONTINUE_SIGNAL):
                try:
                    os.remove(MANUAL_CONTINUE_SIGNAL)
                except Exception:
                    pass
                logger.info("USER_RESOLVED: Пользователь продолжил выполнение.")
                return
            self.page.wait_for_timeout(1000)

    def check_and_handle_error_modal(self) -> bool:
        """Check if Gosuslugi displays error modals, 'Сервис МВД не отвечает', or MVD check warnings and handle them."""
        if self.is_mvd_service_down():
            self.wait_if_paused_or_logged_out()
            return True
        handled = False
        try:
            retry_btn = self.page.locator("button:has-text('Попробовать ещё раз')")
            if retry_btn.count() > 0 and retry_btn.first.is_visible():
                logger.warning("Detected Gosuslugi retry modal ('Попробовать ещё раз'). Clicking retry...")
                retry_btn.first.click()
                self.page.wait_for_timeout(2000)
                handled = True
        except Exception:
            pass

        try:
            has_mvd_warning = False
            try:
                has_mvd_warning = bool(
                    self.page.evaluate(
                        """() => {
                            const txt = ((document.body && document.body.innerText) || '').toLowerCase();
                            return txt.includes('данные не найдены в базе мвд') || txt.includes('мвд может отказать');
                        }"""
                    )
                )
            except Exception:
                pass

            if not has_mvd_warning:
                mvd_warning = self.page.locator(
                    "h1:has-text('Данные не найдены в базе МВД'):visible, "
                    "h2:has-text('Данные не найдены в базе МВД'):visible, "
                    "h3:has-text('Данные не найдены в базе МВД'):visible, "
                    "div:has-text('Данные не найдены в базе МВД'):visible, "
                    "p:has-text('МВД может отказать'):visible, "
                    "span:has-text('Данные не найдены в базе МВД'):visible"
                )
                has_mvd_warning = mvd_warning.count() > 0 and mvd_warning.first.is_visible()

            if has_mvd_warning:
                logger.warning("Detected MVD warning screen ('Данные не найдены в базе МВД'). Clicking 'Продолжить'...")
                clicked_mvd = False
                cont_btn = self.page.locator(
                    "button:has-text('Продолжить'):visible, button:has-text('Все равно продолжить'):visible, button:has-text('Продолжить без проверки'):visible"
                ).last
                try:
                    if cont_btn.count() > 0 and cont_btn.is_visible():
                        cont_btn.scroll_into_view_if_needed(timeout=1500)
                        cont_btn.click(timeout=3000)
                        clicked_mvd = True
                except Exception:
                    pass
                if not clicked_mvd:
                    self._click_continue_js_and_mouse()
                # Wait up to 4s until 'Данные не найдены в базе МВД' actually disappears
                for _w in range(16):
                    self.page.wait_for_timeout(250)
                    still_mvd = False
                    try:
                        still_mvd = bool(
                            self.page.evaluate(
                                """() => ((document.body && document.body.innerText) || '').toLowerCase().includes('данные не найдены в базе мвд')"""
                            )
                        )
                    except Exception:
                        pass
                    if not still_mvd:
                        break
                    if _w == 6:
                        # Retry JS + mouse click if first click didn't navigate
                        self._click_continue_js_and_mouse()
                handled = True
        except Exception:
            pass

        return handled

    def _is_continue_ready_js(self) -> bool:
        """Non-blocking JS check: returns True if the visible 'Продолжить' button is enabled (blue) and not disabled."""
        try:
            return bool(
                self.page.evaluate(
                    """() => {
                        const btns = Array.from(document.querySelectorAll(
                            "lib-button[data-button-type='nextstep'] button, button"
                        ));
                        let cont = null;
                        for (const b of btns) {
                            const txt = (b.innerText || b.textContent || '').trim();
                            const r = b.getBoundingClientRect();
                            if ((txt.includes('Продолжить') || txt === 'Далее' || txt.includes('Далее')) && r.width > 30 && r.height > 15) {
                                const st = window.getComputedStyle(b);
                                if (st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05) {
                                    cont = b;
                                }
                            }
                        }
                        if (!cont) return false;
                        const st = window.getComputedStyle(cont);
                        const libWrap = cont.closest('lib-button, epgu-cf-ui-button');
                        const isDisabled =
                            cont.disabled ||
                            cont.getAttribute('disabled') !== null ||
                            cont.getAttribute('aria-disabled') === 'true' ||
                            st.pointerEvents === 'none' ||
                            (cont.className || '').includes('disabled') ||
                            (cont.className || '').includes('loader') ||
                            (libWrap && (
                                (libWrap.className || '').includes('disabled') ||
                                libWrap.getAttribute('disabled') !== null ||
                                libWrap.getAttribute('aria-disabled') === 'true'
                            ));
                        return !isDisabled;
                    }"""
                )
            )
        except Exception:
            return False

    def _collect_step_validation_errors(self) -> List[str]:
        """
        Scans the visible Gosuslugi form for any red validation errors
        (e.g. 'Обязательно для заполнения', 'Неверный формат', invalid fields)
        and returns a deduplicated list of 'FieldLabel: ErrorText' strings.
        """
        try:
            errs = self.page.evaluate(
                """() => {
                    const out = [];
                    const seen = new Set();
                    const isVis = (el) => {
                        if (!el) return false;
                        const r = el.getBoundingClientRect();
                        if (r.width < 2 || r.height < 2) return false;
                        const st = window.getComputedStyle(el);
                        return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') > 0.05;
                    };
                    const errCues = [
                        'обязательно для заполнения',
                        'неверный формат',
                        'некорректн',
                        'заполните поле',
                        'выберите значение',
                        'должно содержать',
                        'не может быть',
                    ];
                    const candidates = Array.from(document.querySelectorAll(
                        '.error-label, .error-text, .field-error, .invalid-feedback, lib-error-label, [class*="error-label"], [class*="error-text"], span, p'
                    ));
                    for (const el of candidates) {
                        if (!isVis(el)) continue;
                        if (el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3') continue;
                        if (el.children && el.children.length > 0) continue;
                        const txt = (el.innerText || '').trim();
                        if (!txt || txt.length > 100 || txt.includes('\\n')) continue;
                        const low = txt.toLowerCase();
                        const isCue = errCues.some(c => low.includes(c));
                        const cls = (el.className || '').toString().toLowerCase();
                        const isErrClass = (cls.includes('error-label') || cls.includes('error-text') || cls.includes('field-error')) && !cls.includes('modal');
                        if (!isCue && !isErrClass) continue;
                        if (isErrClass && txt.length < 4) continue;
                        // Try to find the closest field label
                        let label = '';
                        const wrap = el.closest('lib-lookup, lib-input, lib-date-picker, epgu-cf-ui-input, .form-group, .field-wrapper, .control-wrapper') || el.parentElement;
                        if (wrap) {
                            const lblEl = wrap.querySelector('label, .label, .field-label, .title');
                            if (lblEl && lblEl !== el) {
                                label = (lblEl.innerText || '').trim().split('\\n')[0].slice(0, 50);
                            }
                        }
                        const msg = label && !txt.toLowerCase().startsWith(label.toLowerCase()) ? `${label}: ${txt}` : txt;
                        if (!seen.has(msg)) {
                            seen.add(msg);
                            out.push(msg);
                        }
                    }
                    return out.slice(0, 8);
                }"""
            )
            if isinstance(errs, list):
                return [str(x) for x in errs if str(x).strip()]
        except Exception:
            pass
        return []

    def _verify_and_advance_step(
        self,
        step_name: str,
        fill_fn,
        next_expected_selectors: str,
        current_gone_selectors: str,
        max_repair_attempts: int = 3,
        transition_timeout_sec: int = 12,
    ) -> bool:
        """
        Fast & Strict Step Gate + Auto-Repair Loop:
        1) Runs `fill_fn(attempt)` to fill (or repair) all fields on the current page.
        2) Immediately checks if 'Продолжить' is enabled (blue) and zero red validation errors exist.
           - If ready -> clicks 'Продолжить' right away (no wasted delay!) and waits ~0.3-1s until
             the current page's pure-CSS `current_gone_selectors` disappear.
           - If disabled or has a red error (e.g. 'Гражданство: Обязательно для заполнения') ->
             re-runs `fill_fn(attempt)` up to `max_repair_attempts` times instead of advancing blindly!
        3) NEVER re-fills if the page already left the current step (e.g. transitioned to MVD warning modal).
        """
        # Strip any Playwright-only pseudo-selectors so document.querySelectorAll NEVER throws SyntaxError!
        def _to_pure_css(sel: str) -> str:
            if not sel:
                return ""
            parts = []
            for p in sel.split(","):
                c = p.replace(":visible", "").strip()
                if ":has-text(" in c or ":text(" in c:
                    continue
                if c:
                    parts.append(c)
            return ", ".join(parts)

        pure_gone = _to_pure_css(current_gone_selectors)
        pure_next = _to_pure_css(next_expected_selectors)

        def _is_still_on_current_step() -> bool:
            if not pure_gone:
                return False
            try:
                return bool(
                    self.page.evaluate(
                        """(sel) => {
                            const els = document.querySelectorAll(sel);
                            for (const el of els) {
                                const r = el.getBoundingClientRect();
                                if (r.width > 5 && r.height > 5) {
                                    const st = window.getComputedStyle(el);
                                    if (st.display !== 'none' && st.visibility !== 'hidden') return true;
                                }
                            }
                            return false;
                        }""",
                        pure_gone,
                    )
                )
            except Exception:
                return False

        last_err_summary = ""
        for attempt in range(1, max_repair_attempts + 1):
            self.check_and_handle_error_modal()

            # If the page ALREADY left this step (e.g. modal dismissed to next screen), finish immediately!
            if attempt > 1 and not _is_still_on_current_step():
                return True

            if attempt > 1:
                logger.warning(
                    f"🔁 [{step_name}] Авто-исправление (Попытка {attempt}/{max_repair_attempts}): "
                    f"повторно заполняем поля ({last_err_summary or 'кнопка «Продолжить» была неактивна'})..."
                )
                try:
                    self.page.evaluate("() => window.scrollTo(0, 0)")
                except Exception:
                    pass
                self.page.wait_for_timeout(300)

            # 1) Populate / repair all fields on this page
            fill_fn(attempt)

            # 2) Blur active input so Angular validates immediately
            try:
                self.page.evaluate(
                    "() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }"
                )
            except Exception:
                pass

            # Quick check (up to 1.5s) for 'Продолжить' to become enabled (blue)
            continue_ready = False
            for _chk in range(8):
                if self._is_continue_ready_js():
                    continue_ready = True
                    break
                self.page.wait_for_timeout(200)
                self.check_and_handle_error_modal()

            # If 'Продолжить' is DISABLED (grey), inspect validation errors and auto-repair this page.
            # If 'Продолжить' IS ENABLED (blue), trust Gosuslugi and click it immediately!
            if not continue_ready:
                val_errors = self._collect_step_validation_errors()
                last_err_summary = "; ".join(val_errors) if val_errors else "кнопка «Продолжить» неактивна (серая)"
                logger.warning(
                    f"⚠️ [{step_name}] Кнопка «Продолжить» неактивна (Попытка {attempt}/{max_repair_attempts}): {last_err_summary}"
                )
                if attempt < max_repair_attempts:
                    continue
                err_msg = (
                    f"Ошибка [{step_name}]: Не удалось активировать кнопку «Продолжить» после "
                    f"{max_repair_attempts} попыток ({last_err_summary}). Переход к следующему шагу отменён."
                )
                logger.error(err_msg)
                raise RuntimeError(err_msg)

            # 3) Click 'Продолжить' and poll fast (every 200ms) until current step disappears & loader stops!
            logger.info(f"✅ [{step_name}] Поля готовы, нажимаем «Продолжить»...")
            self._click_continue_js_and_mouse()
            ticks = max(10, int(transition_timeout_sec * 5))
            for _t in range(ticks):
                self.page.wait_for_timeout(200)
                self.check_and_handle_error_modal()
                if not _is_still_on_current_step():
                    # Wait briefly if a loader spinner is still active
                    loader_active = False
                    try:
                        loader_active = bool(
                            self.page.evaluate(
                                """() => {
                                    const ls = document.querySelectorAll('button.loader, lib-spinner, .epgu-loader');
                                    for (const l of ls) {
                                        const r = l.getBoundingClientRect();
                                        if (r.width > 5 && r.height > 5) return true;
                                    }
                                    return ((document.body && document.body.innerText) || '').includes('Это может занять несколько секунд');
                                }"""
                            )
                        )
                    except Exception:
                        pass
                    if not loader_active:
                        # Wait briefly and check if an MVD interstitial ('Данные не найдены в базе МВД') appeared right after the loader!
                        self.page.wait_for_timeout(350)
                        if self.check_and_handle_error_modal():
                            self.page.wait_for_timeout(500)
                            self.check_and_handle_error_modal()
                        return True
                else:
                    # If we're still on the current step and a new validation error popped up, break immediately to repair!
                    post_errors = self._collect_step_validation_errors()
                    if post_errors:
                        last_err_summary = "; ".join(post_errors)
                        break

            # Still on current step after timeout -> try repair on next attempt
            if not _is_still_on_current_step():
                return True
            if not last_err_summary:
                last_err_summary = "форма осталась на текущем шаге"

        err_msg = (
            f"Ошибка [{step_name}]: Страница не перешла к следующему шагу после {max_repair_attempts} попыток "
            f"({last_err_summary or 'кнопка «Продолжить» не сработала'}). Ввод данных следующего шага отменён."
        )
        logger.error(err_msg)
        raise RuntimeError(err_msg)

    def _click_continue_js_and_mouse(self) -> bool:
        """Clicks the active 'Продолжить' button via BOTH DOM JS events and physical mouse coordinates (x, y)."""
        try:
            coords = self.page.evaluate(
                """() => {
                    const btns = Array.from(document.querySelectorAll(
                        "lib-button[data-button-type='nextstep'] button, button"
                    ));
                    let cont = null;
                    for (const b of btns) {
                        const txt = (b.innerText || b.textContent || '').trim();
                        const r = b.getBoundingClientRect();
                        if (txt.includes('Продолжить') && r.width > 30 && r.height > 15) {
                            const st = window.getComputedStyle(b);
                            if (st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05) {
                                cont = b;
                            }
                        }
                    }
                    if (!cont) return null;
                    cont.scrollIntoView({ block: 'center' });
                    const r = cont.getBoundingClientRect();
                    cont.focus();
                    cont.click();
                    cont.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                    cont.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                    cont.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                }"""
            )
            if coords and coords.get("x") and coords.get("y"):
                self.page.mouse.click(float(coords["x"]), float(coords["y"]))
                return True
        except Exception:
            pass
        return False

    def select_lookup_option_mvd_style(
        self,
        input_selector: str,
        type_text: str,
        match_keywords: List[str],
        step_label: str = "Lookup",
        click_continue_after: bool = True,
        max_attempts: int = 6,
        progressive_prefix_words: int = 0,
    ) -> bool:
        """
        Battle-tested Gosuslugi lookup selection (ported directly from VKS Step 12 MVD selector):
        1) Focuses & clicks the lookup input via JS + physical mouse coordinates
        2) Types `type_text` (or its short first N words when `progressive_prefix_words > 0` for fast dropdown match,
           appending the remainder only if the dropdown didn't match after ~3s!) AND sets it via
           HTMLInputElement.prototype native setter + InputEvent('input') so Angular's dropdown filter always fires
        3) Polls every 250ms via non-blocking page.evaluate to find the tightest visible option element
           (80 <= width, 16 <= height <= 180 — never matching outer wrapper <div>s!)
        4) Dispatches pointerdown/mousedown/mouseup/click AND clicks physical (x, y) coordinates with page.mouse
        5) Verifies 'Продолжить' is enabled (blue) and optionally clicks 'Продолжить'.
        """
        self.enable_background_focus_emulation()
        keywords_up = [str(k).strip().upper() for k in match_keywords if str(k).strip()]
        full_text = str(type_text or "").strip()
        words = full_text.split()
        use_progressive = progressive_prefix_words > 0 and len(words) > progressive_prefix_words and len(full_text) > 28
        prefix_text = " ".join(words[:progressive_prefix_words]) if use_progressive else full_text
        remainder_text = (" " + " ".join(words[progressive_prefix_words:])) if use_progressive else ""

        for attempt in range(1, max_attempts + 1):
            self.check_and_handle_error_modal()

            # Verify the target input actually exists on the current screen before doing anything
            try:
                inp_present = bool(
                    self.page.evaluate(
                        """(sel) => {
                            const el = document.querySelector(sel);
                            if (!el) return false;
                            const r = el.getBoundingClientRect();
                            return r.width > 10 && r.height > 10;
                        }""",
                        input_selector,
                    )
                )
                if not inp_present:
                    return False
            except Exception:
                pass

            # If already selected (.displayed.lookup-item matches)
            already_selected = False
            try:
                already_selected = bool(
                    self.page.evaluate(
                        """(kwList) => {
                            const disp = document.querySelector('lib-lookup .displayed.lookup-item, .displayed.lookup-item');
                            if (disp && disp.getBoundingClientRect().width > 20) {
                                const dt = (disp.innerText || disp.textContent || '').replace(/\\s+/g, ' ').trim().toUpperCase();
                                if (kwList.some(k => dt.includes(k))) return true;
                            }
                            return false;
                        }""",
                        keywords_up,
                    )
                )
            except Exception:
                already_selected = False

            if already_selected and (not click_continue_after or self._is_continue_ready_js()):
                logger.info(f"{step_label}: Значение уже выбрано!")
                if click_continue_after:
                    self._click_continue_js_and_mouse()
                    self.page.wait_for_timeout(1500)
                return True

            active_text = prefix_text if (use_progressive and attempt <= 2) else full_text
            pending_remainder = remainder_text if (use_progressive and attempt <= 2) else ""
            logger.info(
                f"{step_label} (Попытка {attempt}/{max_attempts}): Вводим «{active_text}» для выбора из выпадающего списка..."
            )
            try:
                inp_coords = self.page.evaluate(
                    """(sel) => {
                        const inp = document.querySelector(sel);
                        if (!inp) return null;
                        const wrap = inp.closest('lib-lookup, .form-field, div') || document;
                        const clr = wrap.querySelector('button.search-clear, .search-clear');
                        if (clr && clr.getBoundingClientRect().width > 5) {
                            clr.click();
                        }
                        inp.scrollIntoView({ block: 'center' });
                        const r = inp.getBoundingClientRect();
                        if (r.width <= 10) return null;
                        inp.focus();
                        inp.click();
                        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                    }""",
                    input_selector,
                )
                if not inp_coords:
                    return False

                self.page.mouse.click(float(inp_coords["x"]), float(inp_coords["y"]))
                self.page.wait_for_timeout(160)
                self.page.keyboard.press("Control+A")
                self.page.keyboard.press("Backspace")
                self.page.wait_for_timeout(100)
                self.page.keyboard.type(active_text, delay=28 if use_progressive else 45)
                self.page.wait_for_timeout(120)

                # Background-window guarantee: set value via native HTMLInputElement prototype setter & dispatch InputEvent
                self.page.evaluate(
                    """({ sel, word }) => {
                        const inp = document.querySelector(sel);
                        if (!inp) return;
                        inp.focus();
                        inp.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
                        inp.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
                        const cur = (inp.value || '').trim().toUpperCase();
                        const targetUp = word.trim().toUpperCase();
                        if (!cur || !targetUp.startsWith(cur.slice(0, 6))) {
                            const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                            if (nativeSetter) nativeSetter.call(inp, word);
                            else inp.value = word;
                            const lastCh = word.slice(-1) || ' ';
                            inp.dispatchEvent(new KeyboardEvent('keydown', { key: lastCh, bubbles: true, cancelable: true }));
                            try {
                                inp.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: word, inputType: 'insertText' }));
                            } catch (e) {
                                inp.dispatchEvent(new Event('input', { bubbles: true }));
                            }
                            inp.dispatchEvent(new KeyboardEvent('keyup', { key: lastCh, bubbles: true, cancelable: true }));
                            inp.dispatchEvent(new Event('change', { bubbles: true }));
                        } else {
                            const lastCh = word.slice(-1) || ' ';
                            try {
                                inp.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: lastCh, inputType: 'insertText' }));
                            } catch (e) {
                                inp.dispatchEvent(new Event('input', { bubbles: true }));
                            }
                            inp.dispatchEvent(new KeyboardEvent('keyup', { key: lastCh, bubbles: true, cancelable: true }));
                        }
                    }""",
                    {"sel": input_selector, "word": active_text},
                )
            except Exception as e:
                logger.warning(f"{step_label} input typing note: {e}")

            # Poll every 250ms (up to 60 ticks = 15s) using non-blocking page.evaluate
            remainder_typed = False
            for tick in range(60):
                self.check_and_handle_error_modal()
                self.page.wait_for_timeout(250)

                # Progressive fallback: if short prefix didn't trigger a match within 3s, type the rest!
                if pending_remainder and not remainder_typed and tick == 12:
                    remainder_typed = True
                    logger.info(
                        f"{step_label}: Список по короткому запросу «{active_text}» не найден — дописываем остаток текста..."
                    )
                    try:
                        self.page.evaluate(
                            """({ sel, fullWord }) => {
                                const inp = document.querySelector(sel);
                                if (!inp) return;
                                inp.focus();
                                const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                                if (nativeSetter) nativeSetter.call(inp, fullWord);
                                else inp.value = fullWord;
                                const lastCh = fullWord.slice(-1) || ' ';
                                try {
                                    inp.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: fullWord, inputType: 'insertText' }));
                                } catch (e) {
                                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                                }
                                inp.dispatchEvent(new KeyboardEvent('keyup', { key: lastCh, bubbles: true, cancelable: true }));
                                inp.dispatchEvent(new Event('change', { bubbles: true }));
                            }""",
                            {"sel": input_selector, "fullWord": full_text},
                        )
                    except Exception:
                        pass

                # Check if option is already displayed in .displayed.lookup-item
                try:
                    disp_ready = bool(
                        self.page.evaluate(
                            """(kwList) => {
                                const disp = document.querySelector('lib-lookup .displayed.lookup-item, .displayed.lookup-item');
                                if (disp && disp.getBoundingClientRect().width > 20) {
                                    const dt = (disp.innerText || disp.textContent || '').replace(/\\s+/g, ' ').trim().toUpperCase();
                                    if (kwList.some(k => dt.includes(k))) return true;
                                }
                                return false;
                            }""",
                            keywords_up,
                        )
                    )
                    if disp_ready and (not click_continue_after or self._is_continue_ready_js()):
                        logger.info(f"{step_label}: Элемент выбран в поле!")
                        if click_continue_after:
                            self._click_continue_js_and_mouse()
                            self.page.wait_for_timeout(1500)
                        return True
                except Exception:
                    pass

                # Find visible dropdown option in DOM via instant JS and click it
                dom_opt = None
                try:
                    dom_opt = self.page.evaluate(
                        """({ sel, kwList }) => {
                            const inp = document.querySelector(sel);
                            const inpRect = inp ? inp.getBoundingClientRect() : null;

                            // ONLY search actual dropdown list items (never generic div/span that could match the input wrapper!)
                            const all = Array.from(document.querySelectorAll(
                                '#lookup-list-wrap .lookup-item:not(.nothing-found), ' +
                                'lib-lookup .lookup-item:not(.nothing-found):not(.displayed), ' +
                                '.lookup-item:not(.nothing-found):not(.displayed), ' +
                                '.search-input-drop-down-item, .select-item, [role="option"], #lookup-list-wrap li'
                            ));
                            let best = null;
                            let bestScore = Infinity;

                            for (const el of all) {
                                if (!el || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'BUTTON') continue;
                                if (el.querySelector && el.querySelector('input.search-input, input#dic12, input#dic11_UL_TD, input#dic13_ctz')) continue;
                                if (el.classList && (el.classList.contains('nothing-found') || el.classList.contains('displayed'))) continue;
                                if (el.closest && el.closest('.nothing-found, .displayed')) continue;

                                const r = el.getBoundingClientRect();
                                if (r.width < 60 || r.height < 16 || r.height > 180) continue;
                                const st = window.getComputedStyle(el);
                                if (st.visibility === 'hidden' || st.display === 'none' || parseFloat(st.opacity || '1') < 0.05) continue;

                                const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().toUpperCase();
                                if (!txt || txt.length > 260 || txt === 'ПРОДОЛЖИТЬ' || txt === 'ИЗМЕНИТЬ' || txt === 'НАЗАД') continue;
                                if (txt.includes('НИЧЕГО НЕ НАЙДЕНО') || txt.includes('НЕ НАЙДЕНО') || txt.startsWith('ПО ЗАПРОСУ')) continue;

                                const matchesKw = kwList.some(k => txt.includes(k));
                                if (!matchesKw) continue;

                                if (inpRect && inpRect.width > 20) {
                                    if (r.top < inpRect.top - 15 || r.top > inpRect.bottom + 320) continue;
                                }

                                const area = r.width * r.height;
                                const exactMatchBonus = kwList.some(k => txt === k) ? 0.05 : 1.0;
                                const score = area * exactMatchBonus;
                                if (score < bestScore) {
                                    bestScore = score;
                                    best = { el, r, txt };
                                }
                            }

                            if (best) {
                                const itemContainer = best.el.closest('.lookup-item, .search-input-drop-down-item, .select-item, [role="option"], li') || best.el;
                                const targetRect = itemContainer.getBoundingClientRect();
                                const useRect = (targetRect.width > 60 && targetRect.height >= 16 && targetRect.height <= 180) ? targetRect : best.r;

                                for (const node of [best.el, itemContainer]) {
                                    try {
                                        node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, view: window }));
                                        node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                                        node.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, view: window }));
                                        node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                                        node.click();
                                        node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                                    } catch (e) {}
                                }

                                return {
                                    x: useRect.left + useRect.width / 2,
                                    y: useRect.top + useRect.height / 2,
                                    text: best.txt
                                };
                            }
                            return null;
                        }""",
                        {"sel": input_selector, "kwList": keywords_up},
                    )
                except Exception:
                    dom_opt = None

                if dom_opt and dom_opt.get("x") and dom_opt.get("y"):
                    cx = float(dom_opt["x"])
                    cy = float(dom_opt["y"])
                    logger.info(
                        f"{step_label}: Кликаем по найденному пункту списка «{dom_opt.get('text')}» в ({int(cx)}, {int(cy)})..."
                    )
                    try:
                        self.page.mouse.move(cx, cy)
                        self.page.wait_for_timeout(50)
                        self.page.mouse.down()
                        self.page.wait_for_timeout(50)
                        self.page.mouse.up()
                    except Exception:
                        pass
                    self.page.wait_for_timeout(450)

                    # When click_continue_after=False (e.g. Citizenship or Profession in the middle of a multi-field form),
                    # 'Продолжить' at the bottom of the page will NOT be enabled yet because fields below are still empty!
                    if not click_continue_after:
                        logger.info(f"{step_label}: Пункт успешно выбран!")
                        return True

                    if self._is_continue_ready_js():
                        logger.info(f"{step_label}: Пункт успешно выбран -> нажимаем «Продолжить»...")
                        self._click_continue_js_and_mouse()
                        self.page.wait_for_timeout(1500)
                        return True

                    # Also try ArrowDown + Enter if dropdown remained open
                    try:
                        self.page.keyboard.press("ArrowDown")
                        self.page.wait_for_timeout(150)
                        self.page.keyboard.press("Enter")
                        self.page.wait_for_timeout(450)
                    except Exception:
                        pass

                    if self._is_continue_ready_js():
                        logger.info(f"{step_label}: Пункт выбран через клавиатуру -> нажимаем «Продолжить»...")
                        self._click_continue_js_and_mouse()
                        self.page.wait_for_timeout(1500)
                        return True

                # Fast in-place nudge at 1.5s (tick==6) and 3.25s (tick==13) if dropdown option hasn't appeared yet
                if tick in (6, 13) and not dom_opt:
                    try:
                        self.enable_background_focus_emulation()
                        last_ch = type_text[-1] if type_text else "т"
                        self.page.keyboard.press("End")
                        self.page.keyboard.press("Backspace")
                        self.page.wait_for_timeout(80)
                        self.page.keyboard.type(last_ch, delay=50)
                        self.page.evaluate(
                            """({ sel, word, lastCh }) => {
                                const inp = document.querySelector(sel);
                                if (!inp) return;
                                inp.focus();
                                inp.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
                                const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                                if (nativeSetter) nativeSetter.call(inp, word);
                                else inp.value = word;
                                try {
                                    inp.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: lastCh, inputType: 'insertText' }));
                                } catch (e) {
                                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                                }
                                inp.dispatchEvent(new KeyboardEvent('keyup', { key: lastCh, bubbles: true, cancelable: true }));
                            }""",
                            {"sel": input_selector, "word": type_text, "lastCh": last_ch},
                        )
                    except Exception:
                        pass

        return False

    def ensure_okved_selected(self) -> bool:
        """
        Step 7 ('Укажите вид деятельности по ОКВЭД'):
        Waits for #dic12 to be fully rendered, types the first 3 words of OKVED_TEXT fast so the dropdown
        appears quickly (falling back to the remaining text or OKVED_CODE only if needed), selects the
        matching option, clicks 'Продолжить', and waits for Step 8 (#si13_lastNameRu) to fully load.
        """
        okved_code = str(self.cfg.get("OKVED_CODE") or DEFAULT_CONFIG["OKVED_CODE"]).strip()
        okved_text = str(self.cfg.get("OKVED_TEXT") or DEFAULT_CONFIG["OKVED_TEXT"]).strip()

        # Company-specific OKVED guarantee:
        # ООО "МОНТАЖЭНЕРГОСТРОЙ" (MES) -> 42.21, Строительство инженерных коммуникаций для водоснабжения и водоотведения, газоснабжения
        # ООО "2А МОНТЕК" (MONTEK)      -> 41.20, Строительство жилых и нежилых зданий (existing default)
        try:
            comp_ident = resolve_effective_expected_company(self.cfg, self.current_row)
            if comp_ident and comp_ident.get("key") == "MES":
                okved_code = "42.21"
                okved_text = "Строительство инженерных коммуникаций для водоснабжения и водоотведения, газоснабжения"
        except Exception:
            pass

        logger.info(f"Step 7: Selecting OKVED {okved_code} ({okved_text})...")

        self.wait_for_page_stable(
            expected_selectors="input#dic12, input[id*='dic12']",
            step_label=f"Step 7 (ОКВЭД {okved_code})",
            timeout_sec=30,
            settle_ms=300,
        )

        # Strict match keywords: match ONLY the exact OKVED code or full text (never short 3-word prefixes that could match 42.22!)
        match_kws = [okved_code] if okved_code else []
        if okved_text:
            match_kws.append(okved_text)

        ok = self.select_lookup_option_mvd_style(
            input_selector="input#dic12, input[id*='dic12']",
            type_text=okved_text or okved_code,
            match_keywords=match_kws,
            step_label=f"Step 7 (ОКВЭД {okved_code})",
            click_continue_after=True,
            max_attempts=3,
            progressive_prefix_words=5 if len((okved_text or "").split()) >= 5 else 3,
        )
        # Fallback: try searching directly by OKVED code (e.g. '42.21') if text lookup didn't select
        if not ok and okved_code and okved_code != okved_text:
            logger.info(f"Step 7: Пробуем поиск ОКВЭД по коду «{okved_code}»...")
            ok = self.select_lookup_option_mvd_style(
                input_selector="input#dic12, input[id*='dic12']",
                type_text=okved_code,
                match_keywords=match_kws,
                step_label=f"Step 7 (ОКВЭД код {okved_code})",
                click_continue_after=True,
                max_attempts=2,
            )

        # Wait up to 180 seconds for Step 8 (#si13_lastNameRu) to appear and finish loading
        max_wait_s = max(180, int(self.cfg.get("MAX_SCREEN_WAIT_SEC") or 180))
        for _w in range(max_wait_s * 2):
            if os.path.exists(PAUSE_SIGNAL_FILE):
                self.wait_if_paused_or_logged_out()
            self.check_and_handle_error_modal()
            if self.page.locator("#si13_lastNameRu:visible, input[name*='lastNameRu']:visible").count() > 0:
                self.wait_for_page_stable(
                    expected_selectors="#si13_lastNameRu, input[name*='lastNameRu']",
                    gone_selectors="input#dic12",
                    step_label="Step 8 (ФИО)",
                    timeout_sec=15,
                    settle_ms=350,
                )
                break
            # If Gosuslugi retry modal kicked back to Drafts Modal ('Выберите черновик' / 'Создать заявление'), stop waiting instead of hanging 180s
            if self.page.locator("button:has-text('Создать заявление'):visible, .draft-list .draft:visible").count() > 0:
                raise RuntimeError("Ошибка [Шаг 7->8]: Госуслуги сбросили форму в список черновиков после «Попробовать ещё раз».")
            if _w > 0 and _w % 20 == 0:
                logger.info(f"Step 7->8: Ожидание перехода к данным сотрудника... ({int(_w * 0.5)} сек / до {max_wait_s} сек)")
            self.page.wait_for_timeout(500)
        return ok

    def sanitize_cyrillic_field(
        self,
        value: str,
        fallback: str = "",
        allow_digits: bool = False,
        allow_dot_placeholder: bool = False,
    ) -> str:
        """
        Ensures a string contains ONLY Russian Cyrillic letters, spaces, and hyphens (plus digits if allow_digits=True).
        When `allow_dot_placeholder=True`, preserves a single '.' placeholder (used for Indian workers with no surname).
        Replaces common Latin lookalikes (A, B, C, E, H, K, M, O, P, T, X, Y, I) with Cyrillic equivalents
        so Gosuslugi never complains 'Поле может содержать только русские буквы'.
        """
        s = str(value or "").strip()
        if not s:
            return fallback
        if allow_dot_placeholder and s == ".":
            return "."
        latin_to_cyr = str.maketrans({
            "A": "А", "B": "В", "C": "С", "E": "Е", "H": "Н", "K": "К",
            "M": "М", "O": "О", "P": "Р", "T": "Т", "X": "Х", "Y": "У",
            "a": "а", "b": "в", "c": "с", "e": "е", "h": "н", "k": "к",
            "m": "м", "o": "о", "p": "р", "t": "т", "x": "х", "y": "у",
            "İ": "И", "I": "И", "ı": "и", "i": "и", "Ş": "Ш", "ş": "ш",
            "Ğ": "Г", "ğ": "г", "Ç": "Ч", "ç": "ч", "Ö": "О", "ö": "о",
            "Ü": "У", "ü": "у",
        })
        s = s.translate(latin_to_cyr)
        if allow_digits:
            s = re.sub(r"[^А-Яа-яЁё0-9\s\-№.]", " ", s)
        else:
            s = re.sub(r"[^А-Яа-яЁё\s\-]", " ", s)
        s = re.sub(r"\s+", " ", s).strip(" -")
        return s if s else fallback

    def normalize_past_or_today_date_ru(self, date_str: str) -> str:
        """
        Ensures a DD.MM.YYYY date is not in the future (Gosuslugi rejects future 'Дата расторжения' with ng-invalid).
        If an Excel typo has '.11.2026' in the future (e.g. '28.11.2026' instead of '28.10.2026'), normalizes it to '.10.2026'.
        """
        raw = str(date_str or "").strip()
        m = re.match(r"^(\d{2})\.(\d{2})\.(\d{4})$", raw)
        if not m:
            return raw
        dd, mm, yyyy = int(m.group(1)), int(m.group(2)), int(m.group(3))
        try:
            dt = datetime(yyyy, mm, dd).date()
            today = datetime.now().date()
            if dt > today:
                if mm == 11 and yyyy == today.year:
                    alt = datetime(yyyy, 10, min(dd, 31)).date()
                    if alt <= today:
                        fixed = alt.strftime("%d.%m.%Y")
                        logger.warning(f"Normalized future dismissal date '{raw}' -> '{fixed}' (Gosuslugi max date is today)")
                        return fixed
                fixed = today.strftime("%d.%m.%Y")
                logger.warning(f"Clamped future dismissal date '{raw}' -> '{fixed}' (Gosuslugi max date is today)")
                return fixed
        except Exception:
            pass
        return raw

    def type_masked_input(self, selector: str, value: str, delay: int = 35):
        """Clicks an input, clears it with Ctrl+A + Backspace, and types character-by-character so Angular masks trigger."""
        val = str(value or "").strip()
        if not val:
            return
        try:
            loc = self.page.locator(selector)
            if loc.count() > 0 and loc.first.is_visible():
                inp = loc.first
                inp.scroll_into_view_if_needed()
                inp.click(timeout=2500)
                self.page.wait_for_timeout(80)
                self.page.keyboard.press("Control+A")
                self.page.keyboard.press("Backspace")
                if val == ".":
                    # insert_text inserts literal '.' regardless of OS keyboard layout (avoids RU 'ю' mapping)
                    self.page.keyboard.insert_text(".")
                else:
                    self.page.keyboard.type(val, delay=delay)
                self.page.wait_for_timeout(120)
                # Verify input actually received value (background-window / layout fallback)
                try:
                    cur_v = (inp.input_value() or "").strip()
                    if not cur_v or (val == "." and cur_v != "."):
                        self.page.evaluate(
                            """({ sel, text }) => {
                                const el = document.querySelector(sel);
                                if (!el) return;
                                el.focus();
                                const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                                if (setter) setter.call(el, text);
                                else el.value = text;
                                el.dispatchEvent(new Event('input', { bubbles: true }));
                                el.dispatchEvent(new Event('change', { bubbles: true }));
                            }""",
                            {"sel": selector.replace(":visible", ""), "text": val},
                        )
                except Exception:
                    pass
                self.page.keyboard.press("Tab")
                return
        except Exception as e:
            logger.debug(f"type_masked_input({selector}) primary note: {e}")

        # Non-blocking JS + physical mouse fallback
        try:
            pos = self.page.evaluate(
                """(sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return null;
                    el.scrollIntoView({ block: 'center' });
                    const r = el.getBoundingClientRect();
                    if (r.width <= 0 || r.height <= 0) return null;
                    el.focus();
                    return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 };
                }""",
                selector.replace(":visible", ""),
            )
            if pos and pos.get("x") and pos.get("y"):
                self.page.mouse.click(float(pos["x"]), float(pos["y"]))
                self.page.wait_for_timeout(80)
                self.page.keyboard.press("Control+A")
                self.page.keyboard.press("Backspace")
                self.page.keyboard.type(val, delay=delay)
                self.page.wait_for_timeout(120)
                self.page.keyboard.press("Tab")
        except Exception as e:
            logger.debug(f"type_masked_input({selector}) JS fallback note: {e}")

    def fill_date_input_smart(self, primary_selector: str, label_keywords: List[str], value: str, delay: int = 35) -> bool:
        """
        Reliably locates and fills a Gosuslugi Angular date field (e.g. 'Дата рождения' [di13_birth],
        'Дата выдачи' [di14_issue / di15], 'Дата расторжения' [di16]) without ever hanging on placeholder selectors.
        """
        val = str(value or "").strip()
        if not val:
            return False

        self.enable_background_focus_emulation()
        kw_lower = [str(k).strip().lower() for k in label_keywords if str(k).strip()]
        clean_sel = primary_selector.replace(":visible", "")

        try:
            target_info = self.page.evaluate(
                """({ sel, kwList }) => {
                    const isVis = (el) => {
                        if (!el) return false;
                        const r = el.getBoundingClientRect();
                        if (r.width < 20 || r.height < 14) return false;
                        const st = window.getComputedStyle(el);
                        return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05;
                    };

                    // 1. Collect all visible candidate date inputs
                    const candidates = [];
                    const seen = new Set();
                    const addCand = (inp, priorityBonus) => {
                        if (!inp || seen.has(inp) || !isVis(inp)) return;
                        seen.add(inp);
                        // Gather context text from surrounding form group / label / date-picker
                        const wrapper = inp.closest('lib-date-picker, .form-field, .input-group, .field-wrap, epgu-constructor-form-field, div') || inp.parentElement;
                        const parentWrap = (wrapper && wrapper.parentElement) ? wrapper.parentElement : wrapper;
                        const ctxText = ((parentWrap ? parentWrap.innerText : '') || (wrapper ? wrapper.innerText : '') || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                        const nameId = ((inp.getAttribute('name') || '') + ' ' + (inp.getAttribute('id') || '') + ' ' + (inp.getAttribute('placeholder') || '')).toLowerCase();
                        let score = priorityBonus;
                        for (const kw of kwList) {
                            if (ctxText.includes(kw)) score += 50;
                            if (nameId.includes(kw)) score += 30;
                        }
                        if (inp.closest('lib-date-picker')) score += 20;
                        candidates.push({ inp, score, curVal: (inp.value || '').trim() });
                    };

                    if (sel) {
                        try {
                            document.querySelectorAll(sel).forEach(el => addCand(el, 40));
                        } catch (e) {}
                    }
                    document.querySelectorAll("lib-date-picker input, input[name^='di'], input[id^='di'], input[placeholder*='__']").forEach(el => addCand(el, 15));

                    // Also search labels matching kwList and find input inside the same container
                    if (kwList.length > 0) {
                        const labels = Array.from(document.querySelectorAll('label, .label, .field-label, .form-label, span, p, div'));
                        for (const lbl of labels) {
                            if (!isVis(lbl)) continue;
                            const t = (lbl.innerText || lbl.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                            if (t.length > 100) continue;
                            if (kwList.some(k => t.includes(k))) {
                                let container = lbl.parentElement;
                                for (let depth = 0; depth < 4 && container; depth++) {
                                    const inp = container.querySelector('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
                                    if (inp && isVis(inp)) {
                                        addCand(inp, 60 - depth * 5);
                                        break;
                                    }
                                    container = container.parentElement;
                                }
                            }
                        }
                    }

                    if (candidates.length === 0) return null;
                    candidates.sort((a, b) => b.score - a.score);
                    const chosen = candidates[0].inp;
                    chosen.scrollIntoView({ block: 'center' });
                    const r = chosen.getBoundingClientRect();
                    chosen.focus();
                    chosen.click();
                    return {
                        x: r.left + Math.min(45, r.width / 2),
                        y: r.top + r.height / 2,
                        name: chosen.getAttribute('name') || chosen.getAttribute('id') || 'date-input'
                    };
                }""",
                {"sel": clean_sel, "kwList": kw_lower},
            )
        except Exception as e:
            logger.debug(f"fill_date_input_smart evaluate note: {e}")
            target_info = None

        if target_info and target_info.get("x") and target_info.get("y"):
            try:
                cx = float(target_info["x"])
                cy = float(target_info["y"])
                self.page.mouse.click(cx, cy)
                self.page.wait_for_timeout(80)
                self.page.keyboard.press("Control+A")
                self.page.keyboard.press("Backspace")
                self.page.wait_for_timeout(50)
                self.page.keyboard.type(val, delay=delay)
                self.page.wait_for_timeout(120)
                self.page.keyboard.press("Tab")
                self.page.wait_for_timeout(200)
                return True
            except Exception as e:
                logger.debug(f"fill_date_input_smart mouse/keyboard note: {e}")

        # Fallback via Playwright locator with short timeout (never 30s)
        try:
            loc = self.page.locator(primary_selector)
            if loc.count() > 0 and loc.first.is_visible():
                loc.first.click(timeout=2500)
                self.page.keyboard.press("Control+A")
                self.page.keyboard.press("Backspace")
                self.page.keyboard.type(val, delay=delay)
                self.page.keyboard.press("Tab")
                self.page.wait_for_timeout(200)
                return True
        except Exception as e:
            logger.debug(f"fill_date_input_smart fallback note: {e}")

        return False

    def fill_citizenship_strict(self, citizenship_raw: str) -> bool:
        """
        Reliably fills 'Гражданство' (#dic13_ctz) on Step 8 without looping or waiting for 'Продолжить':
        1) Types the country name (e.g. 'Узбекистан') into #dic13_ctz
        2) Immediately clicks the matching dropdown option once it appears (~0.3s)
        3) Returns immediately so 'Место рождения' and 'Пол' can be filled next.
        """
        raw = str(citizenship_raw or "").strip().upper()
        ctz_val = "Узбекистан"
        if "ТУРЦ" in raw or "ТУРЕЦ" in raw or "TURK" in raw:
            ctz_val = "Турция"
        elif "ТАДЖ" in raw:
            ctz_val = "Таджикистан"
        elif "КАЗАХ" in raw:
            ctz_val = "Казахстан"
        elif "КЫРГ" in raw or "КИРГ" in raw:
            ctz_val = "Кыргызстан"
        elif "БЕЛАР" in raw or "БЕЛОР" in raw:
            ctz_val = "Беларусь"
        elif "АЗЕРБ" in raw:
            ctz_val = "Азербайджан"
        elif "АРМЕН" in raw:
            ctz_val = "Армения"
        elif "ИНДИ" in raw:
            ctz_val = "Индия"
        elif "СЕРБ" in raw:
            ctz_val = "Сербия"
        elif citizenship_raw and len(citizenship_raw.strip()) >= 3:
            ctz_val = self.sanitize_cyrillic_field(citizenship_raw.strip(), "Узбекистан")

        ctz_lower = ctz_val.lower()

        def _is_citizenship_confirmed() -> str:
            try:
                return str(
                    self.page.evaluate(
                        """(want) => {
                            const el = document.querySelector('lib-lookup .displayed.lookup-item, .displayed.lookup-item');
                            if (el) {
                                const r = el.getBoundingClientRect();
                                if (r.width > 5 && r.height > 5) {
                                    const txt = (el.innerText || el.textContent || '').trim();
                                    if (txt && txt.toLowerCase().includes(want)) return txt;
                                }
                            }
                            const inp = document.querySelector("#dic13_ctz, input[id*='ctz']");
                            if (inp) {
                                const wrap = inp.closest('lib-lookup') || inp.parentElement;
                                const hasErr = wrap && /обязательно|некорректн/i.test(wrap.innerText || '');
                                const val = (inp.value || '').trim();
                                // Only trust input value if no error and lookup list is closed
                                const listOpen = !!document.querySelector('#lookup-list-wrap .lookup-item:not(.displayed)');
                                if (!hasErr && !listOpen && val.toLowerCase().includes(want)) {
                                    const disp = wrap && wrap.querySelector('.displayed');
                                    if (disp) return val;
                                }
                            }
                            return '';
                        }""",
                        ctz_lower,
                    )
                    or ""
                )
            except Exception:
                return ""

        for attempt in range(1, 5):
            self.check_and_handle_error_modal()
            try:
                # 1) Quick check if `.displayed.lookup-item` already shows the right country
                already_selected = _is_citizenship_confirmed()
                if already_selected:
                    logger.info(f"Step 8: Гражданство already verified as '{already_selected}'.")
                    return True

                # Clear if another value (e.g. accidental text) was inside #dic13_ctz
                self.page.evaluate(
                    """() => {
                        const clr = document.querySelector('lib-lookup button.search-clear, button.search-clear');
                        if (clr) {
                            const r = clr.getBoundingClientRect();
                            if (r.width > 0 && r.height > 0) clr.click();
                        }
                    }"""
                )
                self.page.wait_for_timeout(120)

                ctz_inp = self.page.locator(
                    "#dic13_ctz:visible, input[id*='ctz']:visible, lib-lookup input.search-input:visible"
                ).first
                if ctz_inp.count() == 0:
                    return False

                try:
                    ctz_inp.scroll_into_view_if_needed(timeout=1500)
                except Exception:
                    pass

                # 2) Focus #dic13_ctz, clear any text, and type so Angular filters the list
                query_text = ctz_val if attempt <= 2 else (ctz_val[:4] if len(ctz_val) > 4 else ctz_val)
                ctz_inp.click(timeout=2000)
                self.page.wait_for_timeout(150)
                self.page.keyboard.press("Control+A")
                self.page.keyboard.press("Backspace")
                self.page.wait_for_timeout(120)
                ctz_inp.press_sequentially(query_text, delay=40 if attempt == 1 else 65)

                # 3) Poll every 150ms (up to 5.25s max) and click the matching country option once it appears
                clicked_country = False
                for _ in range(35):
                    self.check_and_handle_error_modal()
                    self.page.wait_for_timeout(150)
                    try:
                        dom_clicked = self.page.evaluate(
                            """(targetCountry) => {
                                const want = targetCountry.trim().toLowerCase();
                                const items = Array.from(document.querySelectorAll(
                                    '#lookup-list-wrap .lookup-item:not(.nothing-found):not(.displayed), ' +
                                    'lib-lookup .lookup-item:not(.nothing-found):not(.displayed), ' +
                                    '.lookup-item:not(.nothing-found):not(.displayed), ' +
                                    '[role="option"]'
                                ));
                                let chosen = null;
                                for (const el of items) {
                                    const r = el.getBoundingClientRect();
                                    if (r.width < 10 || r.height < 10) continue;
                                    const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
                                    if (txt.includes('ничего не найдено') || txt.includes('не найдено')) continue;
                                    if (txt === want) { chosen = { el, r, txt }; break; }
                                }
                                if (!chosen) {
                                    for (const el of items) {
                                        const r = el.getBoundingClientRect();
                                        if (r.width < 10 || r.height < 10) continue;
                                        const txt = (el.innerText || el.textContent || '').trim().toLowerCase();
                                        if (txt.includes('ничего не найдено') || txt.includes('не найдено')) continue;
                                        if (txt.includes(want)) { chosen = { el, r, txt }; break; }
                                    }
                                }
                                if (chosen) {
                                    const clickable = chosen.el.closest('.lookup-item, [role="option"], li') || chosen.el;
                                    clickable.scrollIntoView({ block: 'nearest' });
                                    const cr = clickable.getBoundingClientRect();
                                    clickable.click();
                                    clickable.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                                    clickable.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                                    clickable.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                                    return { x: cr.left + cr.width / 2, y: cr.top + cr.height / 2, text: chosen.txt };
                                }
                                return null;
                            }""",
                            ctz_val,
                        )
                        if isinstance(dom_clicked, dict) and dom_clicked.get("x") and dom_clicked.get("y"):
                            logger.info(f"Step 8: Selecting Гражданство option '{dom_clicked.get('text')}' (attempt {attempt}/4)...")
                            self.page.mouse.click(float(dom_clicked["x"]), float(dom_clicked["y"]))
                            clicked_country = True
                            self.page.wait_for_timeout(350)
                            break
                    except Exception:
                        pass

                if not clicked_country:
                    # Keyboard fallback ONLY if dropdown failed to match via DOM — still MUST verify below!
                    self.page.keyboard.press("ArrowDown")
                    self.page.wait_for_timeout(150)
                    self.page.keyboard.press("Enter")
                    self.page.wait_for_timeout(300)

                # 4) STRICT VERIFICATION: confirm '.displayed.lookup-item' actually locked the country!
                confirmed = _is_citizenship_confirmed()
                if confirmed:
                    logger.info(f"Step 8: ✅ Гражданство подтверждено в поле: '{confirmed}'.")
                    return True

                logger.warning(
                    f"Step 8: ⚠️ Гражданство «{ctz_val}» не зафиксировалось в поле (попытка {attempt}/4) — повторяем..."
                )
                self.page.wait_for_timeout(400)
            except Exception as e:
                logger.debug(f"fill_citizenship_strict attempt {attempt} note: {e}")
                self.page.wait_for_timeout(350)

        logger.warning(f"Step 8: ❌ Не удалось выбрать гражданство «{ctz_val}» за 4 попытки.")
        return False

    def set_address_checkbox(self, label_text: str, form_control_name: str, should_check: bool):
        """Reliably sets 'Нет дома' or 'Нет квартиры' checkbox to should_check (True/False) without matching parent divs."""
        try:
            cb_containers = self.page.locator(
                f"lib-checkbox[formcontrolname='{form_control_name}']:visible, "
                f"lib-checkbox:has-text('{label_text}'):visible"
            )
            if cb_containers.count() > 0:
                target_cb = cb_containers.last
                inp = target_cb.locator("input[type='checkbox']").first
                is_currently_checked = False
                if inp.count() > 0:
                    try:
                        is_currently_checked = inp.is_checked()
                    except Exception:
                        cls_str = (target_cb.get_attribute("class") or "") + " " + (inp.get_attribute("class") or "")
                        is_currently_checked = "checked" in cls_str
                if is_currently_checked != should_check:
                    lbl = target_cb.locator("label.check, label").first
                    if lbl.count() > 0 and lbl.is_visible():
                        lbl.click(timeout=2000)
                    else:
                        target_cb.click(timeout=2000)
                    self.page.wait_for_timeout(250)
                return

            lbl_loc = self.page.locator(f"label:has-text('{label_text}'):visible").last
            if lbl_loc.count() > 0 and lbl_loc.is_visible() and should_check:
                lbl_loc.click(timeout=2000)
                self.page.wait_for_timeout(250)
        except Exception as e:
            logger.debug(f"set_address_checkbox({label_text}, {should_check}) note: {e}")

    def select_dadata_work_address(self, work_addr: str) -> bool:
        """
        Fills the work address textarea (`epgu-constructor-address-input textarea`),
        triggers the DaData/FIAS dropdown using real keystrokes, and clicks the matching suggestion item
        so Gosuslugi never complains 'Проверьте адрес'.
        Supports Tobolsk ('626150, обл. Тюменская, г. Тобольск, тер. Восточный промышленный район, кв-л. 5-й')
        and any other Russian site address.
        """
        is_tobolsk_kv5 = "Восточный промышленный район" in work_addr and (
            "5-й" in work_addr or "квартал 5" in work_addr or "кв-л 5" in work_addr
        )
        cleaned_for_fias = re.sub(
            r",?\s*(?:этаж|эт\.|офис|оф\.|помещ\.|пом\.|ком\.|каб\.)\s*[^,]+",
            "",
            work_addr,
            flags=re.IGNORECASE,
        ).strip(" ,")
        cleaned_for_fias = re.sub(r"\bзд\.?\s*", "д. ", cleaned_for_fias, flags=re.IGNORECASE)

        primary_query = (
            "Тюменская обл, г Тобольск, тер Восточный промышленный район-квартал 5"
            if is_tobolsk_kv5
            else cleaned_for_fias
        )
        street_fallback_query = re.sub(
            r",?\s*(?:д\.|дом|вл\.|зд\.|стр\.|корп\.|к\.)\s*[0-9].*$",
            "",
            cleaned_for_fias,
            flags=re.IGNORECASE,
        ).strip(" ,")

        queries_to_try = [primary_query]
        if not is_tobolsk_kv5 and street_fallback_query and street_fallback_query != primary_query:
            queries_to_try.append(street_fallback_query)

        addr_textarea = self.page.locator(
            "epgu-constructor-address-input textarea:visible, "
            "epgu-constructor-address-input input:not([type='checkbox']):not([type='radio']):visible, "
            "epgu-constructor-fias-address textarea:visible, "
            "epgu-constructor-fias-address input:not([type='checkbox']):not([type='radio']):visible, "
            "lib-dadata-widget textarea:visible, "
            "lib-dadata-widget input:not([type='checkbox']):not([type='radio']):visible, "
            "textarea.search-input:visible, "
            "input.search-input:visible, "
            "input[placeholder*='адрес' i]:visible, "
            "textarea[placeholder*='адрес' i]:visible"
        ).first
        if addr_textarea.count() == 0:
            # Fallback on dedicated 'Укажите фактический адрес места работы иностранца' screen
            addr_textarea = self.page.locator(
                "textarea:visible, input[type='text']:visible, input:not([type]):visible"
            ).first

        lookup_selector = (
            "epgu-constructor-address-input .lookup-item:not(.nothing-found):visible, "
            "epgu-constructor-fias-address .lookup-item:not(.nothing-found):visible, "
            "lib-dadata-widget .lookup-item:not(.nothing-found):visible, "
            "#lookup-list-wrap .lookup-item:not(.nothing-found):visible, "
            ".lookup-item:not(.nothing-found):visible, "
            "[role='option']:visible, "
            ".dropdown-item:visible"
        )

        for dadata_query in queries_to_try:
            logger.info(f"Step 11b (Work Address): Entering '{dadata_query}' into address field...")
            if addr_textarea.count() > 0 and addr_textarea.is_visible():
                addr_textarea.click()
                self.page.wait_for_timeout(150)
                addr_textarea.fill("")
                self.page.wait_for_timeout(150)
                addr_textarea.fill(dadata_query)
                self.page.wait_for_timeout(150)
                self.page.keyboard.press("Space")
                self.page.wait_for_timeout(120)
                self.page.keyboard.press("Backspace")
            else:
                self.page.keyboard.press("Tab")
                self.page.wait_for_timeout(200)
                self.page.keyboard.type(dadata_query, delay=25)

            lookup_items = self.page.locator(lookup_selector)
            for _ in range(8):
                self.page.wait_for_timeout(300)
                if lookup_items.count() > 0:
                    break

            try:
                item_count = lookup_items.count()
                if is_tobolsk_kv5 and item_count > 0:
                    for idx_i in range(item_count):
                        txt_i = lookup_items.nth(idx_i).inner_text().strip()
                        if txt_i.endswith("квартал 5") or txt_i.endswith("кв-л 5") or txt_i.endswith("5-й"):
                            lookup_items.nth(idx_i).click()
                            self.page.wait_for_timeout(800)
                            return True
                    lookup_items.first.click()
                    self.page.wait_for_timeout(800)
                    return True
                elif item_count > 0:
                    lookup_items.first.click()
                    self.page.wait_for_timeout(800)
                    return True
            except Exception:
                pass

        return False

    def fill_postal_code_strict(self, postal_code: str):
        """Fills 6-digit postal code into input#index and selects the autocomplete dropdown item if shown."""
        if not postal_code:
            return
        try:
            idx_input = self.page.locator("input#index:visible").first
            if idx_input.count() == 0:
                return
            for _ in range(3):
                cur_val = idx_input.input_value().strip()
                if cur_val == postal_code:
                    idx_opt = self.page.locator(
                        f".lookup-item:has-text('{postal_code}'):visible, "
                        f"li:has-text('{postal_code}'):visible, "
                        f"div.lookup-item:has-text('{postal_code}'):visible"
                    ).first
                    if idx_opt.count() > 0 and idx_opt.is_visible():
                        try:
                            idx_opt.click(timeout=1500)
                            self.page.wait_for_timeout(250)
                        except Exception:
                            pass
                    break

                idx_input.click()
                self.page.wait_for_timeout(120)
                self.page.keyboard.press("Control+A")
                self.page.keyboard.press("Backspace")
                self.page.wait_for_timeout(120)
                idx_input.press_sequentially(postal_code, delay=65)
                self.page.wait_for_timeout(450)

                idx_opt = self.page.locator(
                    f".lookup-item:has-text('{postal_code}'):visible, "
                    f"li:has-text('{postal_code}'):visible, "
                    f"div.lookup-item:has-text('{postal_code}'):visible"
                ).first
                if idx_opt.count() > 0 and idx_opt.is_visible():
                    try:
                        idx_opt.click(timeout=1500)
                        self.page.wait_for_timeout(300)
                    except Exception:
                        self.page.keyboard.press("ArrowDown")
                        self.page.keyboard.press("Enter")
                        self.page.wait_for_timeout(250)
                else:
                    self.page.keyboard.press("Tab")
                    self.page.wait_for_timeout(250)
        except Exception as e:
            logger.warning(f"Postal code input warning: {e}")

    def _is_on_step12_mvd_screen_js(self) -> bool:
        """Returns True ONLY if the browser is currently displaying Step 12 (Подразделение МВД / #dic18 / #dic18_byHand).
        Explicitly returns False on Contract / OKVED / Passport / Patent screens so 'МОСКВЕ' is never typed into Профессия."""
        try:
            return bool(
                self.page.evaluate(
                    """() => {
                        const vis = (el) => {
                            if (!el) return false;
                            const r = el.getBoundingClientRect();
                            return r.width > 5 && r.height > 5;
                        };
                        const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
                            .filter(vis)
                            .map(h => (h.innerText || '').toLowerCase());
                        if (headings.some(t =>
                            t.includes('договор') ||
                            t.includes('оквэд') ||
                            t.includes('паспорт') ||
                            t.includes('патент') ||
                            t.includes('разрешени')
                        )) {
                            return false;
                        }
                        const dic = document.querySelector('input#dic18, input#dic18_byHand');
                        if (vis(dic)) return true;
                        const isMvdHeading = headings.some(t =>
                            t.includes('подразделение мвд') ||
                            t.includes('орган мвд') ||
                            t.includes('куда отправится уведомление')
                        );
                        if (isMvdHeading) {
                            const anyLookup = document.querySelector('lib-lookup input.search-input');
                            return vis(anyLookup) || true;
                        }
                        return false;
                    }"""
                )
            )
        except Exception:
            return False

    def _click_step13_confirm_js(self) -> bool:
        """
        Detects the Step 13 Employee Consent screen ('Подтвердите, что получили согласие работника' -> 'Подтвердить')
        via non-blocking JS and clicks 'Подтвердить' using BOTH DOM JS events and physical mouse coordinates (x, y).
        """
        try:
            coords = self.page.evaluate(
                """() => {
                    const btns = Array.from(document.querySelectorAll('button, lib-button button, epgu-cf-ui-button button, a.button'));
                    let target = null;
                    for (const b of btns) {
                        const txt = (b.innerText || b.textContent || '').trim();
                        const r = b.getBoundingClientRect();
                        if (txt.includes('Подтвердить') && r.width > 30 && r.height > 15) {
                            const st = window.getComputedStyle(b);
                            if (st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05) {
                                target = b;
                            }
                        }
                    }
                    if (!target) return null;
                    target.scrollIntoView({ behavior: 'instant', block: 'center' });
                    const r = target.getBoundingClientRect();
                    target.focus();
                    target.click();
                    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                    target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                }"""
            )
            if isinstance(coords, dict) and coords.get("x") and coords.get("y"):
                logger.info(
                    f"Step 13: Clicking 'Подтвердить' on employee consent modal at ({int(coords['x'])}, {int(coords['y'])})..."
                )
                self.page.mouse.click(float(coords["x"]), float(coords["y"]))
                for _ in range(10):
                    self.page.wait_for_timeout(250)
                    try:
                        still_confirm = self.page.evaluate(
                            """() => {
                                const btns = Array.from(document.querySelectorAll('button'));
                                return btns.some(b => (b.innerText || '').trim().includes('Подтвердить') && b.getBoundingClientRect().width > 30);
                            }"""
                        )
                        if not still_confirm:
                            break
                    except Exception:
                        break
                return True
        except Exception:
            pass
        return False

    def _has_advanced_past_step12_js(self) -> bool:
        """Returns True if the form has already transitioned from Step 12 (Подразделение МВД) to Step 13/14/15."""
        try:
            return bool(
                self.page.evaluate(
                    """() => {
                        const txt = (document.body && document.body.innerText) || '';
                        if (
                            txt.includes('Подтвердите, что получили согласие') ||
                            txt.includes('Согласие на обработку персональных данных') ||
                            txt.includes('Уведомление готово к отправке') ||
                            txt.includes('Уведомление отправлено') ||
                            txt.includes('Заявление отправлено')
                        ) {
                            return true;
                        }
                        return false;
                    }"""
                )
            )
        except Exception:
            return False

    def _is_step12_continue_ready_js(self, target_dept_override: Optional[str] = None) -> bool:
        """Non-blocking JS check: returns True if 'Продолжить' on Step 12/14 is visible, enabled, and matches the effective per-row MVD mode (auto when empty, or custom MVD when non-empty)."""
        try:
            eff_raw = (
                target_dept_override
                if target_dept_override is not None
                else (self.cfg.get("UFMS_DEPARTMENT") or "")
            )
            cfg_ufms = str(eff_raw or "").strip().upper()
            is_moscow_cfg = bool(cfg_ufms and "МОСКВ" in cfg_ufms)
            return bool(
                self.page.evaluate(
                    """({ cfgUfms, isMoscowCfg }) => {
                        const vis = (el) => {
                            if (!el) return false;
                            const r = el.getBoundingClientRect();
                            if (r.width <= 5 || r.height <= 5) return false;
                            const st = window.getComputedStyle(el);
                            return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05;
                        };
                        const dic18 = document.querySelector('input#dic18');
                        const disp = document.querySelector('lib-lookup .displayed.lookup-item, .displayed.lookup-item');
                        const izmBtn = Array.from(document.querySelectorAll("lib-button[data-button-type='skipstep'] button, button"))
                            .find(b => vis(b) && (b.innerText || '').trim().includes('Изменить'));
                        // Only require a specific MVD match when UFMS_DEPARTMENT is explicitly configured;
                        // when empty (auto mode), keep Gosuslugi's auto-selected regional MVD!
                        if (cfgUfms && (vis(dic18) || vis(disp) || izmBtn)) {
                            const valUp = ((dic18 ? dic18.value : '') || (disp ? disp.innerText : '') || '').trim().toUpperCase();
                            if (isMoscowCfg) {
                                const isExactVks = valUp.includes('ВНЕШНЕЙ ТРУДОВОЙ МИГРАЦИИ') && valUp.includes('МОСКВ') && !valUp.includes('РАЙОН');
                                if (!isExactVks) return false;
                            } else if (!valUp || (!valUp.includes(cfgUfms) && !cfgUfms.includes(valUp))) {
                                return false;
                            }
                        }

                        const btns = Array.from(document.querySelectorAll(
                            "lib-button[data-button-type='nextstep'] button, button"
                        ));
                        let cont = null;
                        for (const b of btns) {
                            const txt = (b.innerText || b.textContent || '').trim();
                            const r = b.getBoundingClientRect();
                            if (txt.includes('Продолжить') && r.width > 30 && r.height > 15) {
                                cont = b;
                            }
                        }
                        if (!cont) return false;
                        const libWrap = cont.closest('lib-button, epgu-cf-ui-button');
                        const isDisabled =
                            cont.disabled ||
                            cont.getAttribute('disabled') !== null ||
                            (cont.className || '').includes('disabled') ||
                            (libWrap && ((libWrap.className || '').includes('disabled') || libWrap.getAttribute('disabled') !== null));
                        return !isDisabled;
                    }""",
                    {"cfgUfms": cfg_ufms, "isMoscowCfg": is_moscow_cfg},
                )
            )
        except Exception:
            return False

    def _click_step12_continue_js(self) -> bool:
        """Non-blocking JS + physical mouse click on the active 'Продолжить' button on Step 12/14."""
        try:
            coords = self.page.evaluate(
                """() => {
                    const btns = Array.from(document.querySelectorAll(
                        "lib-button[data-button-type='nextstep'] button, button"
                    ));
                    let cont = null;
                    for (const b of btns) {
                        const txt = (b.innerText || b.textContent || '').trim();
                        const r = b.getBoundingClientRect();
                        if (txt.includes('Продолжить') && r.width > 30 && r.height > 15) {
                            cont = b;
                        }
                    }
                    if (!cont) return null;
                    cont.scrollIntoView({ block: 'center' });
                    const r = cont.getBoundingClientRect();
                    cont.focus();
                    cont.click();
                    cont.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                    cont.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                    cont.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                }"""
            )
            if coords and coords.get("x") and coords.get("y"):
                self.page.mouse.click(float(coords["x"]), float(coords["y"]))
                for _ in range(18):
                    self.page.wait_for_timeout(250)
                    if self._click_step13_confirm_js():
                        break
                    if self._has_advanced_past_step12_js():
                        break
                return True
        except Exception:
            pass
        return False

    def ensure_moscow_mvd_department(self, target_dept_override: Optional[str] = None) -> bool:
        """
        Handles Step 12 ('Подразделение МВД, куда отправится уведомление' /
        'Выберите подразделение МВД, куда отправится уведомление'):
        - When effective target MVD is EMPTY (non-VKS default auto mode):
          Keeps whatever regional MVD Gosuslugi pre-selected based on the work address
          WITHOUT clicking 'Изменить', and clicks 'Продолжить'.
        - When a target MVD department is specified (e.g., Moscow MVD for VKS workers):
          If the pre-selected MVD does not match, clicks 'Изменить' and selects the target department.
        """
        if self._click_step13_confirm_js():
            return True
        if self._has_advanced_past_step12_js():
            return False

        raw_target = str(
            target_dept_override
            if target_dept_override is not None
            else (self.cfg.get("UFMS_DEPARTMENT") or "")
        ).strip()
        auto_mode = not bool(raw_target)
        is_moscow_target = (not auto_mode) and ("МОСКВ" in raw_target.upper())
        target_dept = (
            "ОТДЕЛ ВНЕШНЕЙ ТРУДОВОЙ МИГРАЦИИ УВМ ГУ МВД РОССИИ ПО Г. МОСКВЕ"
            if (is_moscow_target and len(raw_target) < 20)
            else raw_target
        )
        search_word = "МОСКВЕ" if (is_moscow_target and "ВНЕШНЕЙ ТРУДОВОЙ" in target_dept.upper()) else target_dept

        # Hard guard: NEVER type MVD department on Contract / OKVED / Passport / Patent screens!
        if not self._is_on_step12_mvd_screen_js():
            logger.warning("Step 12: Not on MVD department screen -> skipping MVD input to avoid typing into wrong field.")
            return False

        self.wait_for_page_stable(
            expected_selectors="input#dic18, input#dic18_byHand, lib-lookup .displayed.lookup-item, lib-lookup input.search-input, button",
            step_label="Step 12 (Подразделение МВД)",
            timeout_sec=20,
            settle_ms=300,
        )

        state = {}
        try:
            state = self.page.evaluate(
                """() => {
                    const vis = (el) => {
                        if (!el) return false;
                        const r = el.getBoundingClientRect();
                        if (r.width <= 5 || r.height <= 5) return false;
                        const st = window.getComputedStyle(el);
                        return st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05;
                    };
                    const dic18 = document.querySelector('input#dic18');
                    const disp = document.querySelector('lib-lookup .displayed.lookup-item, .displayed.lookup-item');
                    const byHand = document.querySelector('input#dic18_byHand, lib-lookup input.search-input');
                    const izmBtn = Array.from(document.querySelectorAll("lib-button[data-button-type='skipstep'] button, button"))
                        .find(b => vis(b) && (b.innerText || '').trim().includes('Изменить'));
                    const h1 = Array.from(document.querySelectorAll('h1, h2, h3'))
                        .find(h => vis(h) && (h.innerText || '').toLowerCase().includes('подразделение мвд'));
                    return {
                        hasReadonly: vis(dic18) || vis(disp),
                        readonlyVal: ((dic18 ? dic18.value : '') || (disp ? disp.innerText : '') || '').trim(),
                        hasIzmenit: !!izmBtn,
                        hasByHand: vis(byHand),
                        hasMvdHeading: !!h1
                    };
                }"""
            ) or {}
        except Exception:
            state = {}

        # Case A: Pre-selected MVD screen ('Подразделение МВД, куда отправится уведомление') with #dic18 & 'Изменить' button
        if state.get("hasReadonly") or state.get("hasIzmenit"):
            cur_dept = str(state.get("readonlyVal") or "").strip()
            if auto_mode:
                logger.info(
                    f"Step 12: Авто-режим МВД (настройка пустая) -> оставляем подразделение Госуслуг по адресу работы ('{cur_dept or 'по умолчанию'}') и нажимаем 'Продолжить'..."
                )
                self._click_step12_continue_js()
                self.page.wait_for_timeout(1500)
                return True

            cur_dept_up = cur_dept.upper()
            if is_moscow_target and "ВНЕШНЕЙ ТРУДОВОЙ" in target_dept.upper():
                is_matching_dept = (
                    "ВНЕШНЕЙ ТРУДОВОЙ МИГРАЦИИ" in cur_dept_up
                    and "МОСКВ" in cur_dept_up
                    and "РАЙОН" not in cur_dept_up
                )
            else:
                target_up = target_dept.upper()
                is_matching_dept = bool(cur_dept_up and (target_up in cur_dept_up or cur_dept_up in target_up))
            if not is_matching_dept:
                logger.info(
                    f"Step 12: Pre-selected MVD is '{cur_dept or 'non-matching'}' -> clicking 'Изменить' to select '{target_dept}'..."
                )
                byhand_visible = False
                for _izm_try in range(1, 4):
                    try:
                        izm_box = self.page.evaluate(
                            """() => {
                                const btns = Array.from(document.querySelectorAll("lib-button[data-button-type='skipstep'] button, button"));
                                for (const b of btns) {
                                    const r = b.getBoundingClientRect();
                                    if (r.width > 20 && r.height > 10 && (b.innerText || '').trim().includes('Изменить')) {
                                        b.scrollIntoView({ block: 'center' });
                                        b.focus();
                                        b.click();
                                        b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                                        b.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                                        b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                                        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                                    }
                                }
                                return null;
                            }"""
                        )
                        if izm_box:
                            self.page.mouse.click(float(izm_box["x"]), float(izm_box["y"]))
                    except Exception:
                        pass
                    for _ in range(12):
                        self.page.wait_for_timeout(250)
                        try:
                            if self.page.evaluate("() => { const el = document.querySelector('input#dic18_byHand, lib-lookup input.search-input'); return !!(el && el.getBoundingClientRect().width > 20); }"):
                                byhand_visible = True
                                break
                        except Exception:
                            pass
                    if byhand_visible:
                        break
                self.page.wait_for_timeout(500)
                state["hasByHand"] = True
            else:
                logger.info(f"Step 12: MVD department already set to '{cur_dept}' -> clicking 'Продолжить'...")
                self._click_step12_continue_js()
                self.page.wait_for_timeout(1500)
                return True

        # Case B: Manual MVD lookup screen ('Выберите подразделение МВД, куда отправится уведомление') with #dic18_byHand
        if state.get("hasByHand") or state.get("hasMvdHeading"):
            if auto_mode:
                fallback_reg = str(self.cfg.get("PATENT_REGION_FULL") or self.cfg.get("PATENT_REGION") or "").strip()
                if fallback_reg:
                    logger.info(f"Step 12 (Авто-режим, ручной поиск): Выбираем МВД по региону «{fallback_reg}»...")
                    ok_auto = self.select_lookup_option_mvd_style(
                        input_selector="input#dic18_byHand, lib-lookup input.search-input",
                        type_text=fallback_reg,
                        match_keywords=[fallback_reg, str(self.cfg.get("PATENT_REGION") or "").strip()],
                        step_label=f"Step 12 (Авто МВД: {fallback_reg})",
                        click_continue_after=True,
                        progressive_prefix_words=3,
                    )
                    if ok_auto:
                        self.page.wait_for_timeout(1200)
                        self.check_and_stop_if_insufficient_permissions()
                        return True
                return False

            if not is_moscow_target:
                ok_custom = self.select_lookup_option_mvd_style(
                    input_selector="input#dic18_byHand, lib-lookup input.search-input",
                    type_text=search_word,
                    match_keywords=[target_dept, search_word],
                    step_label=f"Step 12 (Подразделение МВД: {target_dept})",
                    click_continue_after=True,
                    progressive_prefix_words=4,
                )
                if ok_custom:
                    self.page.wait_for_timeout(1200)
                    self.check_and_stop_if_insufficient_permissions()
                    return True

            self.enable_background_focus_emulation()
            for mvd_try in range(1, 7):
                self.check_and_handle_error_modal()
                if self._click_step13_confirm_js():
                    return True
                if self._has_advanced_past_step12_js():
                    logger.info("Step 12: Page already advanced past MVD department selection -> continuing!")
                    return True
                if mvd_try >= 2 and not self._is_on_step12_mvd_screen_js():
                    logger.info("Step 12: MVD lookup input is no longer on screen -> advancing!")
                    return True
                if self._is_step12_continue_ready_js():
                    logger.info("Step 12: MVD department is selected and 'Продолжить' is active -> clicking 'Продолжить'...")
                    self._click_step12_continue_js()
                    self.page.wait_for_timeout(1500)
                    self.check_and_stop_if_insufficient_permissions()
                    return True

                logger.info(
                    f"Step 12 (Attempt {mvd_try}/6): Typing 'МОСКВЕ' in #dic18_byHand to select '{target_dept}'..."
                )
                self.enable_background_focus_emulation()
                try:
                    inp_coords = self.page.evaluate(
                        """() => {
                            const clr = document.querySelector('lib-lookup button.search-clear, button.search-clear');
                            if (clr && clr.getBoundingClientRect().width > 5) {
                                clr.click();
                            }
                            const inp = document.querySelector('input#dic18_byHand, lib-lookup input.search-input');
                            if (!inp) return null;
                            inp.scrollIntoView({ block: 'center' });
                            const r = inp.getBoundingClientRect();
                            if (r.width <= 10) return null;
                            inp.focus();
                            inp.click();
                            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                        }"""
                    )
                    if inp_coords:
                        self.page.mouse.click(float(inp_coords["x"]), float(inp_coords["y"]))
                        self.page.wait_for_timeout(250)
                        self.page.keyboard.press("Control+A")
                        self.page.keyboard.press("Backspace")
                        self.page.wait_for_timeout(150)
                        self.page.keyboard.type("МОСКВЕ", delay=75)
                        self.page.wait_for_timeout(150)

                    self.page.evaluate(
                        """() => {
                            const inp = document.querySelector('input#dic18_byHand, lib-lookup input.search-input');
                            if (!inp) return;
                            inp.focus();
                            inp.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
                            inp.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
                            const cur = (inp.value || '').trim().toUpperCase();
                            if (!cur.includes('МОСКВ')) {
                                const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                                const word = 'МОСКВЕ';
                                let acc = '';
                                for (const ch of word) {
                                    acc += ch;
                                    if (nativeSetter) nativeSetter.call(inp, acc);
                                    else inp.value = acc;
                                    inp.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true }));
                                    try {
                                        inp.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: ch, inputType: 'insertText' }));
                                    } catch (e) {
                                        inp.dispatchEvent(new Event('input', { bubbles: true }));
                                    }
                                    inp.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true, cancelable: true }));
                                }
                                inp.dispatchEvent(new Event('change', { bubbles: true }));
                            } else {
                                try {
                                    inp.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: 'Е', inputType: 'insertText' }));
                                } catch (e) {
                                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                                }
                                inp.dispatchEvent(new KeyboardEvent('keyup', { key: 'Е', bubbles: true, cancelable: true }));
                            }
                        }"""
                    )
                except Exception as e:
                    logger.warning(f"Step 12 input typing note: {e}")

                for tick in range(32):
                    self.check_and_handle_error_modal()
                    self.page.wait_for_timeout(250)
                    if self._click_step13_confirm_js():
                        return True
                    if self._has_advanced_past_step12_js():
                        return True
                    if tick >= 4 and not self._is_on_step12_mvd_screen_js():
                        return True
                    if self._is_step12_continue_ready_js():
                        logger.info("Step 12: 'Продолжить' is active (blue) -> clicking 'Продолжить' immediately!")
                        self._click_step12_continue_js()
                        self.page.wait_for_timeout(1500)
                        self.check_and_stop_if_insufficient_permissions()
                        return True

                    dom_opt = None
                    try:
                        dom_opt = self.page.evaluate(
                            """() => {
                                const inp = document.querySelector('input#dic18_byHand, lib-lookup input.search-input');
                                const inpRect = inp ? inp.getBoundingClientRect() : null;
                                const all = Array.from(document.querySelectorAll(
                                    '#lookup-list-wrap .lookup-item, lib-lookup .lookup-item, .lookup-item, [role="option"], #lookup-list-wrap li, #lookup-list-wrap div, lib-lookup li, lib-lookup div, div, li, span, p, a'
                                ));
                                let best = null;
                                let bestScore = Infinity;

                                for (const el of all) {
                                    if (!el || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') continue;
                                    if (el.querySelector && el.querySelector('input#dic18_byHand, input.search-input')) continue;
                                    if (el.classList && (el.classList.contains('nothing-found') || el.classList.contains('displayed'))) continue;

                                    const r = el.getBoundingClientRect();
                                    if (r.width < 80 || r.height < 16 || r.height > 180) continue;
                                    const st = window.getComputedStyle(el);
                                    if (st.visibility === 'hidden' || st.display === 'none' || parseFloat(st.opacity || '1') < 0.05) continue;

                                    const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().toUpperCase();
                                    if (!txt || txt.length > 240 || txt === 'ПРОДОЛЖИТЬ' || txt === 'ИЗМЕНИТЬ' || txt === 'НАЗАД') continue;

                                    const isMoscowMvd =
                                        !txt.includes('РАЙОН') && (
                                            (txt.includes('ТРУДОВОЙ МИГРАЦИИ') && txt.includes('МОСКВ')) ||
                                            txt.includes('УВМ ГУ МВД РОССИИ ПО Г. МОСКВЕ')
                                        );
                                    if (!isMoscowMvd) continue;

                                    if (inpRect && inpRect.width > 20) {
                                        if (r.top < inpRect.top - 10 || r.top > inpRect.bottom + 260) continue;
                                    }

                                    const isLookupItem = el.classList && el.classList.contains('lookup-item');
                                    const area = r.width * r.height;
                                    const score = isLookupItem ? area * 0.1 : area;
                                    if (score < bestScore) {
                                        bestScore = score;
                                        best = { el, r, txt };
                                    }
                                }

                                if (best) {
                                    const itemContainer = best.el.closest('.lookup-item, [role="option"], li') || best.el;
                                    const targetRect = itemContainer.getBoundingClientRect();
                                    const useRect = (targetRect.width > 60 && targetRect.height >= 16 && targetRect.height <= 180) ? targetRect : best.r;

                                    for (const node of [best.el, itemContainer]) {
                                        try {
                                            node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, view: window }));
                                            node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                                            node.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, view: window }));
                                            node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                                            node.click();
                                            node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                                        } catch (e) {}
                                    }

                                    return {
                                        x: useRect.left + useRect.width / 2,
                                        y: useRect.top + useRect.height / 2,
                                        text: best.txt
                                    };
                                }
                                return null;
                            }"""
                        )
                    except Exception:
                        dom_opt = None

                    if dom_opt and dom_opt.get("x") and dom_opt.get("y"):
                        cx = float(dom_opt["x"])
                        cy = float(dom_opt["y"])
                        logger.info(f"Step 12: Clicking MVD dropdown option '{dom_opt.get('text')}' at ({int(cx)}, {int(cy)})...")
                        try:
                            self.page.mouse.move(cx, cy)
                            self.page.wait_for_timeout(50)
                            self.page.mouse.down()
                            self.page.wait_for_timeout(50)
                            self.page.mouse.up()
                        except Exception:
                            pass
                        self.page.wait_for_timeout(450)

                        if self._is_step12_continue_ready_js():
                            logger.info("Step 12: MVD option selected -> clicking 'Продолжить'...")
                            self._click_step12_continue_js()
                            self.page.wait_for_timeout(1500)
                            self.check_and_stop_if_insufficient_permissions()
                            return True

                        try:
                            self.page.keyboard.press("ArrowDown")
                            self.page.wait_for_timeout(150)
                            self.page.keyboard.press("Enter")
                            self.page.wait_for_timeout(450)
                        except Exception:
                            pass

                        if self._is_step12_continue_ready_js():
                            logger.info("Step 12: MVD option selected via keyboard -> clicking 'Продолжить'...")
                            self._click_step12_continue_js()
                            self.page.wait_for_timeout(1500)
                            self.check_and_stop_if_insufficient_permissions()
                            return True

                    if tick in (6, 13) and not dom_opt:
                        try:
                            self.enable_background_focus_emulation()
                            self.page.keyboard.press("End")
                            self.page.keyboard.press("Backspace")
                            self.page.wait_for_timeout(80)
                            self.page.keyboard.type("Е", delay=50)
                            self.page.evaluate(
                                """() => {
                                    const inp = document.querySelector('input#dic18_byHand, lib-lookup input.search-input');
                                    if (!inp) return;
                                    inp.focus();
                                    inp.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
                                    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
                                    if (nativeSetter) nativeSetter.call(inp, 'МОСКВЕ');
                                    else inp.value = 'МОСКВЕ';
                                    try {
                                        inp.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, data: 'Е', inputType: 'insertText' }));
                                    } catch (e) {
                                        inp.dispatchEvent(new Event('input', { bubbles: true }));
                                    }
                                    inp.dispatchEvent(new KeyboardEvent('keyup', { key: 'Е', bubbles: true, cancelable: true }));
                                }"""
                            )
                        except Exception:
                            pass

                if self._click_step13_confirm_js() or self._has_advanced_past_step12_js():
                    return True
                if self._is_step12_continue_ready_js():
                    self._click_step12_continue_js()
                    self.page.wait_for_timeout(1500)
                    self.check_and_stop_if_insufficient_permissions()
                    return True

        return False

    def click_otpravit_bulletproof(self):
        """Clicks the blue 'Отправить' button using Playwright click, physical mouse click, and DOM JS dispatch."""
        try:
            coords = self.page.evaluate(
                """() => {
                    const btns = Array.from(document.querySelectorAll(
                        "epgu-cf-ui-constructor-screen-pad button, epgu-cf-ui-button button, lib-button button, button, a.button"
                    ));
                    let target = null;
                    for (const b of btns) {
                        const txt = (b.innerText || b.textContent || '').trim();
                        const r = b.getBoundingClientRect();
                        if (txt.includes('Отправить') && !txt.includes('ещё раз') && !txt.includes('еще раз') && r.width > 30 && r.height > 15) {
                            const st = window.getComputedStyle(b);
                            if (st.visibility !== 'hidden' && st.display !== 'none' && parseFloat(st.opacity || '1') > 0.05) {
                                target = b;
                            }
                        }
                    }
                    if (!target) return null;
                    target.scrollIntoView({ behavior: 'instant', block: 'center' });
                    const r = target.getBoundingClientRect();
                    target.focus();
                    target.click();
                    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
                    target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
                    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
                }"""
            )
            if isinstance(coords, dict) and coords.get("x") and coords.get("y"):
                self.page.mouse.click(float(coords["x"]), float(coords["y"]))
                logger.info(">>> 'Отправить' CLICKED! <<<")
        except Exception:
            pass

    def complete_mvd_and_submit_flow(self, target_dept_override: Optional[str] = None) -> bool:
        """
        State-machine loop for Steps 12 -> 13 -> 14 -> 15:
        Advances through 'Подразделение МВД' (auto-keeping Gosuslugi's regional MVD when empty,
        or clicking 'Изменить' to select the target MVD for VKS / custom rows),
        'Подтвердить' consent modal, 'Согласие на обработку ПДн',
        and clicks 'Отправить' until 'Уведомление отправлено' / 'Заявление отправлено' is reached.
        """
        eff_dept = str(
            target_dept_override
            if target_dept_override is not None
            else (self.cfg.get("UFMS_DEPARTMENT") or "")
        ).strip()
        dept_label = eff_dept if eff_dept else "АВТО (по адресу работы — без Изменить)"
        logger.info(f"Steps 12-15: Advancing through MVD division ('{dept_label}'), consents, and final 'Отправить' screen...")
        for _tick in range(65):
            self.check_and_handle_error_modal()
            self.wait_if_paused_or_logged_out()
            self.check_and_stop_if_insufficient_permissions()

            cur_url = self.page.url or ""
            sent_text = self.page.locator(
                "h1:has-text('Уведомление отправлено'):visible, "
                "h1:has-text('Заявление отправлено'):visible, "
                "h1:has-text('Заявление зарегистрировано'):visible, "
                "h2:has-text('Уведомление отправлено'):visible, "
                "h2:has-text('Заявление отправлено'):visible, "
                "h2:has-text('Заявление зарегистрировано'):visible, "
                "h3:has-text('Уведомление отправлено'):visible, "
                "div.title:has-text('Уведомление отправлено'):visible, "
                "button:has-text('В личный кабинет'):visible"
            )
            if (sent_text.count() > 0 or "lk.gosuslugi.ru/order/" in cur_url) and not self.is_service_unavailable_ip_block():
                self.check_and_stop_if_insufficient_permissions()
                logger.info(">>> Final confirmation screen ('Уведомление отправлено') reached! <<<")
                return True

            ready_to_send_heading = self.page.locator(
                "h1:has-text('Уведомление готово к отправке'):visible, "
                "h2:has-text('Уведомление готово к отправке'):visible, "
                "h3:has-text('Уведомление готово к отправке'):visible"
            )
            submit_candidates = self.page.locator(
                "button:has-text('Отправить уведомление'):visible, "
                "button:has-text('Отправить'):not(:has-text('ещё раз')):not(:has-text('еще раз')):visible, "
                "epgu-cf-ui-button:has-text('Отправить'):not(:has-text('ещё раз')):visible, "
                "lib-button:has-text('Отправить'):not(:has-text('ещё раз')):visible, "
                "a.button:has-text('Отправить'):not(:has-text('ещё раз')):visible"
            )
            if ready_to_send_heading.count() > 0 or submit_candidates.count() > 0:
                if bool(self.cfg.get("DRAFT_ONLY_MODE", False)):
                    logger.info(
                        ">>> DRAFT_ONLY_MODE (ТЕСТ / ЧЕРНОВИК): Достигнут финальный экран 'Уведомление готово к отправке'. "
                        "Кнопка 'Отправить' НЕ нажата — черновик сохранён в Госуслугах, переходим к следующему сотруднику! <<<"
                    )
                    self.page.wait_for_timeout(800)
                    return True
                logger.info("Step 13: 'Уведомление готово к отправке' detected — clicking 'Отправить'...")
                self.click_otpravit_bulletproof()
                self.page.wait_for_timeout(1400)
                self.check_and_stop_if_insufficient_permissions()
                continue

            if self._click_step13_confirm_js():
                continue

            if self.ensure_moscow_mvd_department(target_dept_override=eff_dept):
                continue

            if self._is_step12_continue_ready_js(target_dept_override=eff_dept):
                logger.info("Steps 12/14: Clicking active 'Продолжить'...")
                self._click_step12_continue_js()
                self.page.wait_for_timeout(1500)
                self.check_and_stop_if_insufficient_permissions()
                continue

            self.page.wait_for_timeout(700)

        self.check_and_stop_if_insufficient_permissions()
        return False

    def resolve_document_type(self, row: Dict[str, Any]) -> str:
        """
        Determines Gosuslugi 600585/1 work-authorization branch for an employee:
        - 'PATENT': Патент (безвизовые: Узбекистан, Таджикистан, Азербайджан, Молдова и т.д.)
        - 'RNR': Разрешение на работу (визовые / квота / ВКС: Индия, Турция, Вьетнам, Туркменистан и т.д.)
        - 'NO_DOC': Документ не нужен (ЕАЭС: Кыргызстан, Казахстан, Армения, Беларусь / ВНЖ / РВП)
        """
        explicit = str(row.get("ТипДокумента") or "").strip().upper()
        if explicit in ("PATENT", "RNR", "NO_DOC"):
            return explicit

        cat = str(row.get("КатегорияРазрешения") or row.get("permitCategory") or "").strip().lower()
        if any(k in cat for k in ("вкс", "квот", "виз", "рнр", "разрешен", "quota", "visa")):
            return "RNR"
        if any(k in cat for k in ("патент", "patent")):
            return "PATENT"
        if any(k in cat for k in ("еаэс", "eaes", "внж", "рвп", "без разреш", "не нужен")):
            return "NO_DOC"

        b1 = str(row.get("СерийныйНомер1") or "").strip().upper()
        if b1 in ("ПР", "PR"):
            return "PATENT"
        if b1 in ("ВВ", "РВ", "РП", "КС", "ВИ", "BB", "RV", "RP"):
            return "RNR"

        cit = str(row.get("ТекущееГражданство") or "").strip().upper()
        has_num = bool(str(row.get("Номер") or "").strip())
        if any(k in cit for k in ("КЫРГЫЗ", "КИРГИЗ", "КАЗАХ", "АРМЕН", "БЕЛАРУС")):
            return "NO_DOC"
        if any(
            k in cit
            for k in (
                "ИНДИ",
                "ТУРЦ",
                "ВЬЕТНАМ",
                "ТУРКМЕН",
                "КИТА",
                "ПАКИСТАН",
                "БАНГЛАДЕШ",
                "ФИЛИППИН",
                "СЕРБ",
                "ЕГИПЕТ",
            )
        ):
            return "RNR"
        return "PATENT" if has_num else "NO_DOC"

    def _download_pdf_via_gosuslugi_storage_api(self, app_no: str, target_pdf_path: str) -> bool:
        """Fast CORS-free direct PDF download via Gosuslugi Storage API using Playwright context.request (with JS fallback)."""
        clean_no = re.sub(r"\D", "", str(app_no or ""))
        if len(clean_no) < 7:
            return False

        # Tier 0: CORS-free Playwright APIRequestContext (shares authenticated Chrome cookies across www & lk origins!)
        try:
            for ver in ("2", "1", "0", "3"):
                url = f"https://www.gosuslugi.ru/api/storage/v1/files/{clean_no}/{ver}/download?mnemonic=req_preview.pdf&zipWithSign=false"
                resp = self.page.context.request.get(url, timeout=8000)
                if resp.ok:
                    raw_bytes = resp.body()
                    if raw_bytes and len(raw_bytes) >= 1000 and raw_bytes[:4] == b"%PDF":
                        with open(target_pdf_path, "wb") as f_out:
                            f_out.write(raw_bytes)
                        logger.info(f"Step 14: Downloaded Gosuslugi receipt PDF via Storage API -> {os.path.basename(target_pdf_path)}")
                        return True
        except Exception as e:
            logger.debug(f"Playwright context.request PDF download note for № {clean_no}: {e}")

        # Tier 1: Same-origin JS fetch fallback
        try:
            if "gosuslugi.ru" not in (self.page.url or "").lower():
                return False
            b64_pdf = self.page.evaluate(
                """async (orderNo) => {
                    for (const ver of ["2", "1", "0"]) {
                        try {
                            const url = `https://www.gosuslugi.ru/api/storage/v1/files/${orderNo}/${ver}/download?mnemonic=req_preview.pdf&zipWithSign=false`;
                            const resp = await fetch(url, { credentials: "include" });
                            if (!resp.ok) continue;
                            const buf = await resp.arrayBuffer();
                            if (!buf || buf.byteLength < 1000) continue;
                            const bytes = new Uint8Array(buf);
                            if (bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) continue;
                            let binary = "";
                            const chunk = 0x8000;
                            for (let i = 0; i < bytes.length; i += chunk) {
                                binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
                            }
                            return btoa(binary);
                        } catch (e) {}
                    }
                    return "";
                }""",
                clean_no,
            )
            if b64_pdf and isinstance(b64_pdf, str):
                import base64
                raw_bytes = base64.b64decode(b64_pdf)
                if len(raw_bytes) >= 1000 and raw_bytes[:4] == b"%PDF":
                    with open(target_pdf_path, "wb") as f_out:
                        f_out.write(raw_bytes)
                    logger.info(f"Step 14: Downloaded Gosuslugi receipt PDF via Storage API -> {os.path.basename(target_pdf_path)}")
                    return True
        except Exception as e:
            logger.debug(f"Storage API PDF download note for № {clean_no}: {e}")
        return False

    def _find_recent_order_info_from_lk_feed(self, worker_label: str) -> Dict[str, str]:
        """
        CORS-free lookup of the newly submitted 10-digit Gosuslugi order number AND internal LK feed_id
        via /api/lk/v1/feeds/ using Playwright's context.request.
        """
        tokens = [
            t.lower().replace("ё", "е")
            for t in re.split(r"[\s_\-]+", str(worker_label or ""))
            if len(t) >= 3 and t.lower() not in ("нет", "none", "null")
        ]

        def _match_items(items: Any) -> Dict[str, str]:
            if not isinstance(items, list):
                return {}
            for it in items:
                if not isinstance(it, dict):
                    continue
                txt = json.dumps(it, ensure_ascii=False).lower().replace("ё", "е")
                if "трудовой деятельности" not in txt:
                    continue
                if tokens:
                    if len(tokens) >= 2:
                        hit = (tokens[0] in txt and tokens[1] in txt) or all(t in txt for t in tokens[:2])
                    else:
                        hit = tokens[0] in txt
                    if not hit:
                        continue
                data_obj = it.get("data") or {}
                raw_id = str(it.get("extId") or data_obj.get("orderId") or it.get("orderId") or it.get("number") or "")
                m = re.search(r"([789]\d{9}|\d{7,14})", raw_id)
                if m:
                    feed_id = str(it.get("id") or data_obj.get("id") or "").strip()
                    return {
                        "gos_num": m.group(1),
                        "feed_id": feed_id,
                        "raw_text": txt,
                    }
            return {}

        query_qs = (
            "?unread=false&isArchive=false&isHide="
            "&types=ORDER,EQUEUE,APPEAL,CLAIM,SIGN,KND_APPEAL,LICENSING,LICENSING_APPEAL"
            "&pageSize=20&status=&startDate="
        )
        try:
            for base_url in (
                f"https://lk.gosuslugi.ru/api/lk/v1/feeds/{query_qs}",
                f"https://www.gosuslugi.ru/api/lk/v1/feeds/{query_qs}",
            ):
                resp = self.page.context.request.get(
                    base_url,
                    headers={"Accept": "application/json, text/plain, */*", "Referer": "https://lk.gosuslugi.ru/orders"},
                    timeout=8000,
                )
                if resp.ok:
                    j = resp.json()
                    items = j.get("items") or (j.get("data") or {}).get("items") or j.get("feed") or []
                    found = _match_items(items)
                    if found.get("gos_num"):
                        return found
        except Exception as e:
            logger.debug(f"Playwright context.request LK feed note: {e}")

        try:
            res = self.page.evaluate(
                r"""async ({ nameTokens, qs }) => {
                    for (const base of [
                        `/api/lk/v1/feeds/${qs}`,
                        `https://lk.gosuslugi.ru/api/lk/v1/feeds/${qs}`,
                    ]) {
                        try {
                            const r = await fetch(base, { credentials: 'include' });
                            if (!r.ok) continue;
                            const j = await r.json();
                            const items = j?.items || j?.data?.items || j?.feed || [];
                            for (const it of items) {
                                const txt = JSON.stringify(it).toLowerCase().replace(/ё/g, 'е');
                                if (!txt.includes('трудовой деятельности')) continue;
                                if (nameTokens.length >= 2) {
                                    if (!(txt.includes(nameTokens[0]) && txt.includes(nameTokens[1]))) continue;
                                } else if (nameTokens.length === 1 && !txt.includes(nameTokens[0])) {
                                    continue;
                                }
                                const rawId = String(it?.extId || it?.data?.orderId || it?.orderId || it?.number || '');
                                const m = rawId.match(/([789]\d{9}|\d{7,14})/);
                                if (m) {
                                    return {
                                        gos_num: m[1],
                                        feed_id: String(it?.id || it?.data?.id || ''),
                                        raw_text: txt,
                                    };
                                }
                            }
                        } catch (e) {}
                    }
                    return {};
                }""",
                {"nameTokens": tokens, "qs": query_qs},
            )
            return res if isinstance(res, dict) else {}
        except Exception:
            return {}

    def _find_recent_order_no_from_lk_feed(self, worker_label: str) -> str:
        info = self._find_recent_order_info_from_lk_feed(worker_label)
        return str(info.get("gos_num") or "").strip()

    def _check_instant_okazana_and_capture_a4(
        self, gos_num: str, feed_id: str, target_status_pdf_path: str
    ) -> tuple:
        """
        Inspects the full order timeline (not just the LK list summary!) right after submission.
        Some Gosuslugi notifications become 'Услуга оказана' ('Уведомление принято.') within seconds,
        even while /orders list still displays 'Заявление зарегистрировано'.
        When detected, opens lk.gosuslugi.ru/order/<feed_id> and saves the A4 Status PDF immediately!
        Returns (status_str, status_detail, saved_a4_filename).
        """
        status_str = "Заявление зарегистрировано"
        status_detail = ""
        saved_a4 = ""
        is_okazana = False

        # 1) Fast API timeline check (checks full JSON including nested statuses/history)
        candidate_urls = []
        if feed_id:
            candidate_urls.append(f"https://lk.gosuslugi.ru/api/lk/v1/feeds/{feed_id}")
            candidate_urls.append(f"https://www.gosuslugi.ru/api/lk/v1/feeds/{feed_id}")
        if gos_num:
            candidate_urls.append(f"https://lk.gosuslugi.ru/api/lk/v1/orders/{gos_num}")
            candidate_urls.append(f"https://www.gosuslugi.ru/api/lk/v1/orders/{gos_num}")

        for api_url in candidate_urls:
            try:
                resp = self.page.context.request.get(
                    api_url,
                    headers={"Accept": "application/json, text/plain, */*", "Referer": "https://lk.gosuslugi.ru/orders"},
                    timeout=6000,
                )
                if resp.ok:
                    body_low = (resp.text() or "").lower()
                    if "услуга оказана" in body_low or "уведомление принято" in body_low:
                        is_okazana = True
                        break
            except Exception:
                pass

        # 2) Open the order detail page (if feed_id is available) to verify live DOM timeline & capture A4 PDF if 'Услуга оказана'
        order_url = f"https://lk.gosuslugi.ru/order/{feed_id}" if feed_id else ""
        if order_url:
            try:
                self.page.goto(order_url, wait_until="domcontentloaded", timeout=20000)
                self.page.wait_for_timeout(1800)
                page_txt_low = (self.page.locator("body").inner_text(timeout=3000) or "").lower()
                if "услуга оказана" in page_txt_low or "уведомление принято" in page_txt_low:
                    is_okazana = True

                if is_okazana and target_status_pdf_path:
                    status_str = "Услуга оказана"
                    status_detail = "Уведомление принято."
                    try:
                        # Capture crisp A4 PDF of the order status page via Chromium CDP Page.printToPDF
                        cdp = self.page.context.new_cdp_session(self.page)
                        pdf_res = cdp.send(
                            "Page.printToPDF",
                            {
                                "printBackground": True,
                                "preferCSSPageSize": False,
                                "paperWidth": 8.27,
                                "paperHeight": 11.69,
                                "marginTop": 0.35,
                                "marginBottom": 0.35,
                                "marginLeft": 0.35,
                                "marginRight": 0.35,
                                "scale": 0.85,
                            },
                        )
                        try:
                            cdp.detach()
                        except Exception:
                            pass
                        b64_data = pdf_res.get("data") if isinstance(pdf_res, dict) else ""
                        if b64_data:
                            import base64
                            raw_a4 = base64.b64decode(b64_data)
                            if len(raw_a4) > 1000 and raw_a4[:4] == b"%PDF":
                                with open(target_status_pdf_path, "wb") as f_a4:
                                    f_a4.write(raw_a4)
                                saved_a4 = os.path.basename(target_status_pdf_path)
                                logger.info(
                                    f"Step 14: Instant 'Услуга оказана' detected on order page! Saved A4 Status PDF -> {saved_a4}"
                                )
                    except Exception as e_a4:
                        logger.debug(f"Step 14 A4 capture note: {e_a4}")
            except Exception as e_ord:
                logger.debug(f"Step 14 order page inspect note: {e_ord}")
        elif is_okazana:
            status_str = "Услуга оказана"
            status_detail = "Уведомление принято."

        return status_str, status_detail, saved_a4

    def _post_submission_to_pondera_if_enabled(self, entry: Dict[str, Any]):
        if self.cfg.get("SKIP_CENTRAL_SYNC"):
            return
        try:
            import urllib.request
            import ssl
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            for api_url in (
                "https://hr.pondera.network/api/gosuslugi/submissions",
                "http://localhost:3000/api/gosuslugi/submissions",
            ):
                try:
                    req = urllib.request.Request(
                        api_url,
                        data=json.dumps({"records": [entry]}, ensure_ascii=False).encode("utf-8"),
                        headers={"Content-Type": "application/json; charset=utf-8"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=3.5, context=ctx if api_url.startswith("https") else None) as _:
                        break
                except Exception:
                    pass
        except Exception:
            pass

    def fetch_instant_order_status(self, gos_num: str, entry: Dict[str, Any], target_pdf_path: str = ""):
        """
        Polls Gosuslugi LK orders feed inside the authenticated browser session right after submission
        (up to 3 fast checks over ~10s) to capture instant MVD decisions (status + rejection detail)
        and retry downloading the official receipt PDF if it wasn't ready immediately on Step 14.
        """
        clean_no = re.sub(r"\D", "", str(gos_num or ""))
        if len(clean_no) < 7:
            return
        logger.info(f"Step 15: Checking instant Gosuslugi status for № {clean_no}...")
        final_status = ""
        final_detail = ""
        for attempt in range(3):
            self.page.wait_for_timeout(3500 if attempt > 0 else 2500)
            try:
                res = self.page.evaluate(
                    """async (appNo) => {
                        try {
                            const url = `https://lk.gosuslugi.ru/api/lk/v1/feeds/?pageSize=15&q=${encodeURIComponent(appNo)}&types=ORDER,EQUEUE,APPEAL,CLAIM,SIGN`;
                            const r = await fetch(url, { credentials: 'include' });
                            if (!r.ok) return null;
                            const j = await r.json();
                            const items = j?.items || j?.data?.items || j?.feed || [];
                            for (const it of items) {
                                const idStr = String(it?.extId || it?.orderId || it?.number || it?.id || '');
                                if (idStr.includes(appNo)) {
                                    const st = String(it?.statusName || it?.orderStatusName || it?.status || it?.subStatus || '').trim();
                                    const det = String(it?.statusDescription || it?.subTitle || it?.description || '').trim();
                                    return { status: st, detail: det };
                                }
                            }
                            return null;
                        } catch (e) {
                            return null;
                        }
                    }""",
                    clean_no,
                )
                if isinstance(res, dict) and res.get("status"):
                    st = str(res["status"]).strip()
                    det = str(res.get("detail") or "").strip()
                    final_status = st
                    if det:
                        final_detail = det
                    low = st.lower()
                    if any(k in low for k in ("оказан", "отказ", "исполнен", "ошибк")):
                        break
            except Exception:
                pass

        # Retry Storage API PDF download if receipt PDF wasn't ready right after submit
        pdf_ready_name = str(entry.get("pdf_filename") or "").strip()
        if not pdf_ready_name and target_pdf_path:
            if self._download_pdf_via_gosuslugi_storage_api(clean_no, target_pdf_path):
                pdf_ready_name = os.path.basename(target_pdf_path)

        status_changed = bool(final_status and final_status != entry.get("gosuslugi_status"))
        detail_changed = bool(final_detail and final_detail != entry.get("status_detail"))
        pdf_added = bool(pdf_ready_name and pdf_ready_name != entry.get("pdf_filename"))
        if status_changed or detail_changed or pdf_added:
            updated = {
                **entry,
                "application_no": clean_no,
                "gosuslugi_status": final_status or entry.get("gosuslugi_status") or "Заявление зарегистрировано",
                "status_detail": final_detail or entry.get("status_detail") or "",
                "pdf_filename": pdf_ready_name,
                "status_checked_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            }
            logger.info(f"Instant Gosuslugi status for № {clean_no}: {updated['gosuslugi_status']} | PDF: {pdf_ready_name or '—'}")
            logger.info(f"APPLICATION_STATUS_UPDATED: {json.dumps(updated, ensure_ascii=False)}")
            self._post_submission_to_pondera_if_enabled(updated)

    def download_and_rename_receipt_pdf(self, row: Dict[str, Any]):
        """Captures the REAL 7-14 digit Gosuslugi application_no, downloads the receipt PDF, and emits registration/status."""
        try:
            logger.info("Step 14: Capturing real Gosuslugi Application Number (Заявка №) & PDF Receipt...")
            sicil = re.sub(r'[\\/*?:"<>|]', "", str(row.get("Sicil") or row.get("Код") or "").strip())
            last_n = str(row.get("Фамилия", "")).strip()
            first_n = str(row.get("Имя", "")).strip()
            worker_label = f"{last_n} {first_n}".strip() if last_n.lower() not in ["нет", "", ".", "-"] else first_n
            worker_label = re.sub(r'[\\/*?:"<>|]', "_", worker_label)

            # Fast capture (~1-4.5s max) of the REAL 7-14 digit Gosuslugi application_no + internal feed_id
            gos_num = ""
            feed_id = ""
            for _poll in range(5):
                if _poll > 0:
                    self.page.wait_for_timeout(900)
                else:
                    self.page.wait_for_timeout(500)
                try:
                    m_url = re.search(r"/order/(\d{7,16})", self.page.url or "")
                    if m_url:
                        url_id = m_url.group(1)
                        if len(url_id) >= 15:
                            feed_id = url_id
                        else:
                            gos_num = url_id
                except Exception:
                    pass
                if not gos_num:
                    try:
                        body_text = self.page.locator("body").inner_text(timeout=1500)
                        m_body = re.search(r"(?:№|номер(?:ом)?\s*заявлени[яе]?)\s*[:#№]?\s*(\d{7,14})", body_text, re.IGNORECASE)
                        if m_body:
                            gos_num = m_body.group(1)
                    except Exception:
                        pass
                feed_info = self._find_recent_order_info_from_lk_feed(worker_label)
                if feed_info.get("gos_num"):
                    gos_num = re.sub(r"\D", "", str(feed_info["gos_num"]))
                    if feed_info.get("feed_id"):
                        feed_id = str(feed_info["feed_id"]).strip()
                    logger.info(f"Step 14: Found real Gosuslugi № {gos_num} (feed_id={feed_id or '-'}) via LK feeds API for {worker_label}.")
                    break
                if gos_num:
                    break

            is_hiring = self.notification_type == "hiring"
            type_suffix = "Прием" if is_hiring else "Увольнение"
            period_val = str(row.get("ДатаПриема" if is_hiring else "ДатаУволь", "")).strip()

            downloads_dir = os.path.expandvars(r"%USERPROFILE%\Downloads")
            os.makedirs(downloads_dir, exist_ok=True)
            target_pdf_name = ""
            target_pdf_path = ""
            actual_pdf_name = ""
            detected_status = "Заявление зарегистрировано"
            detected_detail = ""
            actual_status_pdf_name = ""

            if gos_num:
                if sicil and sicil != gos_num:
                    target_pdf_name = f"{sicil}_{gos_num}_{worker_label}_{type_suffix}.pdf"
                    target_status_pdf_name = f"{sicil}_{gos_num}_{worker_label}_{type_suffix}_Status_A4.pdf"
                else:
                    target_pdf_name = f"{gos_num}_{worker_label}_{type_suffix}.pdf"
                    target_status_pdf_name = f"{gos_num}_{worker_label}_{type_suffix}_Status_A4.pdf"
                target_pdf_path = os.path.join(downloads_dir, target_pdf_name)
                target_status_pdf_path = os.path.join(downloads_dir, target_status_pdf_name)

                # Tier 1: Fast CORS-free Storage API download (2 attempts: immediate + after 1.5s if PDF is still generating)
                for _pdf_try in range(2):
                    if self._download_pdf_via_gosuslugi_storage_api(gos_num, target_pdf_path):
                        actual_pdf_name = target_pdf_name
                        break
                    if _pdf_try == 0:
                        self.page.wait_for_timeout(1500)

                if not actual_pdf_name:
                    # Tier 2: Fresh req_preview.pdf in Downloads if browser auto-saved it
                    req_preview = os.path.join(downloads_dir, "req_preview.pdf")
                    if os.path.exists(req_preview) and (time.time() - os.path.getmtime(req_preview)) < 120:
                        shutil.copy2(req_preview, target_pdf_path)
                        actual_pdf_name = target_pdf_name
                        logger.info(f"Copied req_preview.pdf -> {target_pdf_path}")

                # Check full order timeline right away — if Gosuslugi already marked 'Услуга оказана',
                # capture the A4 Status PDF immediately!
                detected_status, detected_detail, actual_status_pdf_name = self._check_instant_okazana_and_capture_a4(
                    gos_num, feed_id, target_status_pdf_path
                )
            else:
                logger.warning(f"Step 14: Could not capture 7-14 digit Gosuslugi № immediately for {worker_label} — status checker will auto-discover it.")

            entry = {
                "sicil": sicil,
                "sicil_no": sicil,
                "worker_name": worker_label,
                "citizenship": str(row.get("ТекущееГражданство", "")).strip(),
                "notification_type": self.notification_type,
                "period_code": period_val,
                "application_no": gos_num,
                "gosuslugi_status": detected_status,
                "status_detail": detected_detail,
                "pdf_filename": actual_pdf_name,
                "status_pdf_filename": actual_status_pdf_name,
                "submitted_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            }
            logger.info(f"APPLICATION_REGISTERED: {json.dumps(entry, ensure_ascii=False)}")
            self._post_submission_to_pondera_if_enabled(entry)
        except Exception as e:
            logger.warning(f"PDF receipt download note: {e}")

    def fill_notification(self, row: Dict[str, Any]) -> bool:
        """
        Executes the complete Gosuslugi Form 600585/1 notification filling process
        for both Hiring ('О заключении договора') and Dismissal ('О расторжении договора'),
        automatically branching for Patent ('Патент'), Visa/Quota/VKS ('Разрешение на работу'),
        and EAES ('Документ не нужен').
        """
        self.enable_background_focus_emulation()
        is_hiring = self.notification_type == "hiring"
        doc_type = self.resolve_document_type(row)
        full_name = f"{row.get('Фамилия', '')} {row.get('Имя', '')} {row.get('Отчество', '')}".strip()
        start_prefix = "Starting Gosuslugi Hiring for:" if is_hiring else "Starting Gosuslugi Dismissal for:"
        logger.info(f"=== {start_prefix} {full_name} (Код: {row.get('Код', '')}, Док: {doc_type}) ===")

        # Strict pre-validation BEFORE opening Gosuslugi so we never waste time or create broken drafts
        if doc_type != "NO_DOC":
            raw_ser = str(row.get("Серия", "")).replace(".0", "").strip()
            raw_num = re.sub(r"\D+", "", str(row.get("Номер", "")).replace(".0", "").strip())
            raw_b_ser = str(row.get("СерийныйНомер1", "")).strip()
            raw_b_num = re.sub(r"\D+", "", str(row.get("СерийныйНомер2", "")).replace(".0", "").strip())
            if raw_b_ser and raw_b_num.startswith(raw_b_ser):
                raw_b_num = raw_b_num[len(raw_b_ser):].strip()
            if not raw_ser or not raw_num or len(raw_b_ser) < 2 or not re.match(r"^\d{7}$", raw_b_num):
                doc_label = "Патент" if doc_type == "PATENT" else "РНР"
                err_doc_msg = (
                    f"Ошибка [Шаг 10: {doc_label}]: Не заполнены обязательные данные документа "
                    f"(Серия: «{raw_ser or 'пусто'}», Номер: «{raw_num or 'пусто'}», "
                    f"Бланк: «{raw_b_ser or 'пусто'} {raw_b_num or 'пусто'}»)"
                )
                logger.error(err_doc_msg)
                raise RuntimeError(err_doc_msg)

        logger.info("Step 1: Navigating to Gosuslugi Service 600585/1...")
        try:
            self.page.goto(self.cfg["FORM_URL"], wait_until="domcontentloaded", timeout=60000)
        except Exception as e:
            logger.warning(f"Navigation warning: {e}")
        self.page.wait_for_timeout(1500)
        self.check_and_handle_error_modal()

        # Check #1: Verify active Gosuslugi corporate cabinet in top-right header (and block 'Войти как' / 'Частное лицо')
        verify_gosuslugi_header_company(self.page, self.cfg, row, logger=logger)

        # Steps 2 & 3a Unified State-Machine Polling Loop:
        # Handles Drafts Modal ('Начать заново' / 'Создать заявление' + automatic old draft deletion if limit reached),
        # 'Начать' landing screen, and 'О расторжении договора' option button. Never advances until 'О расторжении договора' is clicked!
        step3a_selected = False
        create_click_attempts = 0
        delete_old_drafts_enabled = bool(self.cfg.get("DELETE_OLD_DRAFTS", True))
        max_wait_sec = max(120, int(self.cfg.get("MAX_SCREEN_WAIT_SEC") or 120))

        for _tick in range(120):
            if os.path.exists(PAUSE_SIGNAL_FILE):
                self.wait_if_paused_or_logged_out()
            self.check_and_handle_error_modal()

            # Priority 1: Drafts Modal ('Выберите черновик' -> delete old drafts if needed -> 'Начать заново' / 'Создать заявление')
            draft_items = self.page.locator(".draft-list .draft, epgu-constructor-draft-list .draft")
            create_btn = self.page.locator(
                "button:has-text('Начать заново'), "
                "button:has-text('Создать заявление'), "
                "button:has-text('Создать новое заявление'), "
                "button:has-text('Новое заявление'), "
                "lib-button.conf-modal__button button"
            ).first

            if (create_btn.count() > 0 and create_btn.is_visible()) or draft_items.count() > 0:
                logger.info("Detected Gosuslugi draft modal. Scrolling modal to bottom...")
                try:
                    self.page.evaluate(
                        """() => {
                            const scrollTargets = document.querySelectorAll(
                                'ng-scrollbar, .ng-scroll-viewport, .ng-scroll-content, .conf-modal__body, .conf-modal__content, .modal-body'
                            );
                            scrollTargets.forEach(el => {
                                try { el.scrollTop = el.scrollHeight; } catch (e) {}
                            });
                            document.querySelectorAll('div').forEach(el => {
                                if (el.scrollHeight > el.clientHeight + 10) {
                                    try { el.scrollTop = el.scrollHeight; } catch (e) {}
                                }
                            });
                            const btn = Array.from(document.querySelectorAll('button')).find(
                                b => (b.innerText || '').includes('Начать заново') || (b.innerText || '').includes('Создать заявление') || (b.innerText || '').includes('Создать новое')
                            ) || document.querySelector('lib-button.conf-modal__button button');
                            if (btn) {
                                let p = btn.parentElement;
                                while (p) {
                                    if (p.scrollHeight > p.clientHeight) {
                                        try { p.scrollTop = p.scrollHeight; } catch (e) {}
                                    }
                                    p = p.parentElement;
                                }
                                btn.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
                            }
                            window.scrollTo(0, document.body.scrollHeight);
                        }"""
                    )
                except Exception:
                    pass
                self.page.wait_for_timeout(300)

                # Check via JS if 'Начать заново' / 'Создать заявление' (or its parent lib-button) is disabled OR if draft count >= 8
                draft_state = {}
                try:
                    draft_state = self.page.evaluate(
                        """() => {
                            const drafts = document.querySelectorAll('.draft-list .draft, epgu-constructor-draft-list .draft, .conf-modal .draft');
                            const delBtns = Array.from(document.querySelectorAll(
                                ".draft-list .draft button.draft-link, epgu-constructor-draft-list button, button.draft-link, .draft button, button, a"
                            )).filter(el => (el.innerText || el.textContent || '').trim() === 'Удалить' && el.getBoundingClientRect().width > 5);
                            const createBtn = Array.from(document.querySelectorAll('button')).find(
                                b => {
                                    const t = (b.innerText || b.textContent || '').trim();
                                    return t.includes('Начать заново') || t.includes('Создать заявление') || t.includes('Создать новое') || t.includes('Новое заявление');
                                }
                            ) || document.querySelector('lib-button.conf-modal__button button');
                            let btnDisabled = true;
                            if (createBtn) {
                                const wrap = createBtn.closest('lib-button, epgu-cf-ui-button');
                                const st = window.getComputedStyle(createBtn);
                                btnDisabled = !!(
                                    createBtn.disabled ||
                                    createBtn.getAttribute('disabled') !== null ||
                                    (createBtn.className || '').includes('disabled') ||
                                    st.pointerEvents === 'none' ||
                                    (wrap && ((wrap.className || '').includes('disabled') || wrap.getAttribute('disabled') !== null))
                                );
                            }
                            return {
                                draftCount: Math.max(drafts.length, delBtns.length),
                                delCount: delBtns.length,
                                btnDisabled
                            };
                        }"""
                    ) or {}
                except Exception:
                    draft_state = {}

                btn_disabled = bool(draft_state.get("btnDisabled", True))
                draft_cnt = int(draft_state.get("draftCount", draft_items.count()) or 0)

                if delete_old_drafts_enabled and (btn_disabled or draft_cnt >= 8 or create_click_attempts >= 1):
                    for _del_round in range(3):
                        del_btns = self.page.locator(
                            ".draft-list .draft button.draft-link:has-text('Удалить'), "
                            "epgu-constructor-draft-list button:has-text('Удалить'), "
                            "button.draft-link:has-text('Удалить'), "
                            ".draft button:has-text('Удалить')"
                        )
                        if del_btns.count() == 0:
                            break
                        oldest_del = del_btns.last
                        logger.info(
                            f"Step 2: Удаление самого старого черновика (всего черновиков: {del_btns.count()}), чтобы активировать кнопку «Начать заново / Создать заявление»..."
                        )
                        try:
                            oldest_del.scroll_into_view_if_needed(timeout=1500)
                        except Exception:
                            pass
                        try:
                            oldest_del.click(timeout=2500)
                        except Exception:
                            try:
                                oldest_del.evaluate("el => el.click()")
                            except Exception:
                                pass
                        self.page.wait_for_timeout(850)

                        # Re-check if 'Начать заново' / 'Создать заявление' is now active and draft count < 9
                        still_disabled = bool(
                            self.page.evaluate(
                                """() => {
                                    const createBtn = Array.from(document.querySelectorAll('button')).find(
                                        b => {
                                            const t = (b.innerText || b.textContent || '').trim();
                                            return t.includes('Начать заново') || t.includes('Создать заявление') || t.includes('Создать новое') || t.includes('Новое заявление');
                                        }
                                    ) || document.querySelector('lib-button.conf-modal__button button');
                                    if (!createBtn) return false;
                                    const wrap = createBtn.closest('lib-button, epgu-cf-ui-button');
                                    return !!(
                                        createBtn.disabled ||
                                        createBtn.getAttribute('disabled') !== null ||
                                        (createBtn.className || '').includes('disabled') ||
                                        (wrap && ((wrap.className || '').includes('disabled') || wrap.getAttribute('disabled') !== null))
                                    );
                                }"""
                            )
                        )
                        if not still_disabled and del_btns.count() < 9:
                            break

                if create_btn.count() > 0:
                    try:
                        create_btn.scroll_into_view_if_needed(timeout=1500)
                    except Exception:
                        pass
                    disabled_now = (
                        (create_btn.get_attribute("disabled") is not None)
                        or ("disabled" in (create_btn.get_attribute("class") or ""))
                        or (not create_btn.is_enabled())
                    )
                    if not disabled_now:
                        logger.info("Step 2: Clicking 'Начать заново' / 'Создать заявление'...")
                        create_click_attempts += 1
                        try:
                            create_btn.click(timeout=2500)
                        except Exception:
                            try:
                                box = create_btn.bounding_box()
                                if box and box["width"] > 5 and box["height"] > 5:
                                    self.page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
                                else:
                                    create_btn.evaluate("el => el.click()")
                            except Exception:
                                pass
                self.page.wait_for_timeout(900)
                continue

            # Priority 2: 'Начать' button on the service landing screen
            start_btn = self.page.locator(
                "button:has-text('Начать'):visible, "
                "lib-button:has-text('Начать') button:visible, "
                "epgu-cf-ui-button:has-text('Начать') button:visible, "
                "a.button:has-text('Начать'):visible"
            ).first
            if start_btn.count() > 0 and start_btn.is_visible():
                logger.info("Step 2: Clicking start/new application button ('Начать')...")
                try:
                    start_btn.scroll_into_view_if_needed(timeout=1500)
                except Exception:
                    pass
                try:
                    start_btn.click(timeout=2500)
                except Exception:
                    try:
                        box = start_btn.bounding_box()
                        if box and box["width"] > 5 and box["height"] > 5:
                            self.page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
                        else:
                            self.page.evaluate(
                                """() => {
                                    const b = Array.from(document.querySelectorAll('button, a.button')).find(
                                        el => (el.innerText || '').trim() === 'Начать'
                                    );
                                    if (b) b.click();
                                }"""
                            )
                    except Exception:
                        pass
                self.page.wait_for_timeout(900)
                continue

            # Priority 3: Step 3a ('О заключении договора' for hiring, 'О расторжении договора' for dismissal)
            step3a_text = "О заключении договора" if is_hiring else "О расторжении договора"
            step3a_short = "О заключении" if is_hiring else "О расторжении"
            term_btn = self.page.locator(
                f"epgu-cf-ui-long-button:has-text('{step3a_text}'):visible, "
                f"button:has-text('{step3a_text}'):visible, "
                f"div.long-button:has-text('{step3a_short}'):visible"
            ).first
            if term_btn.count() > 0 and term_btn.is_visible():
                logger.info(f"Step 3a: Selecting '{step3a_text}'...")
                try:
                    term_btn.scroll_into_view_if_needed(timeout=1500)
                except Exception:
                    pass
                try:
                    term_btn.click(timeout=2500)
                except Exception:
                    try:
                        self.page.evaluate(
                            """(targetTxt) => {
                                const b = Array.from(document.querySelectorAll('epgu-cf-ui-long-button, button, div.long-button')).find(
                                    el => (el.innerText || '').includes(targetTxt)
                                );
                                if (b) b.click();
                            }""",
                            step3a_text,
                        )
                    except Exception:
                        pass
                step3a_selected = True
                self.page.wait_for_timeout(1200)
                break

            self.page.wait_for_timeout(500)

        if not step3a_selected:
            step3a_text = "О заключении договора" if is_hiring else "О расторжении договора"
            logger.info(f"Step 3a (Fallback): Waiting up to 120s for '{step3a_text}'...")
            term_btn = self.page.locator(
                f"epgu-cf-ui-long-button:has-text('{step3a_text}'), "
                f"button:has-text('{step3a_text}')"
            ).first
            term_btn.wait_for(state="visible", timeout=max_wait_sec * 1000)
            term_btn.click()
            self.page.wait_for_timeout(1200)

        # Steps 3b -> 4 -> 5 -> 6 -> 7 Smart Transition Polling Loop until Step 8 (#si13_lastNameRu) appears!
        # Waits up to 2+ minutes (max_wait_sec = 120s+) if Gosuslugi shows 'Это может занять несколько секунд' after Screen 2 ('Верно').
        last_name_input = self.page.locator("#si13_lastNameRu, input[name*='lastNameRu'], input[id*='lastNameRu']").first
        verno_clicks = 0
        okved_done = False
        total_step_ticks = max(260, int(max_wait_sec * 2.2))
        spinner_ticks = 0

        for _step_tick in range(total_step_ticks):
            if os.path.exists(PAUSE_SIGNAL_FILE):
                self.wait_if_paused_or_logged_out()
            self.check_and_handle_error_modal()

            # Check if we have reached Step 8 (Personal Info)
            try:
                if last_name_input.count() > 0 and last_name_input.is_visible():
                    break
            except Exception:
                pass

            # 1) Step 3b: Select document type ('Патент' / 'Разрешение на работу' / 'Документ не нужен')
            try:
                doc_btn_label = (
                    "Разрешение на работу"
                    if doc_type == "RNR"
                    else "Документ не нужен"
                    if doc_type == "NO_DOC"
                    else "Патент"
                )
                doc_btn = self.page.locator(
                    f"epgu-cf-ui-long-button:has-text('{doc_btn_label}'):visible, "
                    f"button:has-text('{doc_btn_label}'):visible, "
                    f"div.long-button:has-text('{doc_btn_label}'):visible"
                ).first
                if doc_btn.count() > 0 and doc_btn.is_visible():
                    logger.info(f"Step 3b: Selecting '{doc_btn_label}' ({doc_type})...")
                    doc_btn.click()
                    self.page.wait_for_timeout(1400)
                    continue
            except Exception:
                pass

            # 1b) Step 3c (Hiring Patent ONLY): 'Иностранец работает в двух регионах?' -> 'Нет'
            try:
                two_reg_q = self.page.locator(
                    "h1:has-text('двух регионах'):visible, h2:has-text('двух регионах'):visible, div:has-text('Иностранец работает в двух регионах'):visible"
                ).first
                if two_reg_q.count() > 0 and two_reg_q.is_visible():
                    no_btn = self.page.locator(
                        "epgu-cf-ui-long-button:has-text('Нет'):visible, "
                        "button:has-text('Нет'):visible, "
                        "div.long-button:has-text('Нет'):visible"
                    ).first
                    if no_btn.count() > 0 and no_btn.is_visible():
                        logger.info("Step 3c: Answering 'Нет' to 'Иностранец работает в двух регионах?'...")
                        no_btn.click()
                        self.page.wait_for_timeout(1400)
                        continue
            except Exception:
                pass

            # 2) Step 4: Click 'Перейти к уведомлению' / 'Перейти к заявлению'
            try:
                go_btn = self.page.locator(
                    "button:has-text('Перейти к уведомлению'):visible, "
                    "button:has-text('Перейти к заявлению'):visible, "
                    "lib-button:has-text('Перейти к уведомлению') button:visible, "
                    "span:has-text('Перейти к уведомлению'):visible"
                ).first
                if go_btn.count() > 0 and go_btn.is_visible():
                    logger.info("Step 4: Clicking 'Перейти к уведомлению'...")
                    go_btn.click()
                    self.page.wait_for_timeout(1400)
                    continue
            except Exception:
                pass

            # 3) Step 5: Confirm company & manager info ('Верно')
            try:
                verno_btn = self.page.locator(
                    "button:has-text('Верно'):visible, "
                    "button.primary:has-text('Верно'):visible, "
                    "span:has-text('Верно'):visible"
                ).first
                if verno_btn.count() > 0 and verno_btn.is_visible():
                    # Check #2: Verify auto-filled organization details BEFORE clicking 'Верно'
                    verify_verno_screen_company(self.page, self.cfg, self.current_row, logger=logger)
                    verno_clicks += 1
                    logger.info(f"Step 5: Clicking 'Верно' (screen {verno_clicks})...")
                    verno_btn.click()
                    spinner_ticks = 0
                    self.page.wait_for_timeout(1500)
                    continue
            except WrongCompanyAccountError:
                raise
            except Exception:
                pass

            # 4) Step 6: Select Organization Status ('Укажите статус организации' -> #dic11_UL_TD)
            try:
                status_input = self.page.locator("#dic11_UL_TD:visible").first
                if status_input.count() > 0 and status_input.is_visible():
                    logger.info("Step 6: Selecting Organization Status ('Статус организации')...")
                    self.select_lookup_option_mvd_style(
                        input_selector="input#dic11_UL_TD",
                        type_text=self.cfg["TYPE_COMPANY"],
                        match_keywords=[self.cfg["TYPE_COMPANY"], "ЮРИДИЧЕСКОЕ ЛИЦО", "КОММЕРЧЕСКАЯ ОРГАНИЗАЦИЯ"],
                        step_label="Step 6 (Статус организации)",
                        click_continue_after=True,
                    )
                    spinner_ticks = 0
                    continue
            except Exception:
                pass

            # 5) Step 7: Select OKVED 43.29 ('Укажите вид деятельности по ОКВЭД' -> #dic12) — ONLY ONCE!
            if not okved_done:
                try:
                    is_okved_screen = bool(
                        self.page.evaluate(
                            """() => {
                                const vis = (el) => el && el.getBoundingClientRect().width > 5 && el.getBoundingClientRect().height > 5;
                                const step8 = document.querySelector('#si13_lastNameRu, input[name*="lastNameRu"]');
                                if (vis(step8)) return false;
                                const dic12 = document.querySelector('input#dic12, input[id*="dic12"]');
                                return vis(dic12);
                            }"""
                        )
                    )
                    if is_okved_screen:
                        if self.ensure_okved_selected():
                            okved_done = True
                            break
                        continue
                except Exception:
                    pass

            # Log every 10 seconds if Gosuslugi is showing 'Это может занять несколько секунд' after Screen 2
            spinner_ticks += 1
            if spinner_ticks % 20 == 0:
                try:
                    is_slow_loading = bool(
                        self.page.evaluate(
                            """() => {
                                const txt = (document.body && document.body.innerText) || '';
                                return txt.includes('Это может занять несколько секунд') || txt.includes('Подождите');
                            }"""
                        )
                    )
                    if is_slow_loading:
                        logger.info(
                            f"Step 5->7: Ожидание ответа Госуслуг («Это может занять несколько секунд»)... прошло {int(spinner_ticks * 0.5)} сек / макс. {max_wait_sec} сек"
                        )
                except Exception:
                    pass

            self.page.wait_for_timeout(500)

        # Step 8: Fill Employee Personal Details
        logger.info(f"Step 8: Filling Personal Info for {row.get('Фамилия') or row.get('Имя')}...")
        self.check_and_handle_error_modal()
        self.wait_for_page_stable(
            expected_selectors="#si13_lastNameRu, input[name*='lastNameRu']",
            gone_selectors="input#dic12",
            step_label="Step 8 (ФИО)",
            timeout_sec=max_wait_sec,
            settle_ms=350,
        )
        last_name_input.wait_for(state="visible", timeout=max_wait_sec * 1000)

        # For workers genuinely without a surname or first name (e.g., Indian citizens), Gosuslugi requires '.' so 'Продолжить' activates
        empty_placeholders = ("нет", "-", "—", "не заполнено", "none", "null", ".")
        fam_raw = str(row.get("Фамилия") or "").strip()
        if not fam_raw or fam_raw.lower() in empty_placeholders:
            fam_clean = "."
            logger.info("Step 8: Фамилия отсутствует -> подставляем «.» (точка), чтобы кнопка «Продолжить» активировалась.")
        else:
            fam_clean = self.sanitize_cyrillic_field(fam_raw, fallback=".", allow_dot_placeholder=True)
            if not fam_clean or fam_clean.lower() in empty_placeholders:
                fam_clean = "."

        imya_raw = str(row.get("Имя") or "").strip()
        if not imya_raw or imya_raw.lower() in empty_placeholders:
            imya_clean = "."
            logger.info("Step 8: Имя отсутствует -> подставляем «.» (точка), чтобы кнопка «Продолжить» активировалась.")
        else:
            imya_clean = self.sanitize_cyrillic_field(imya_raw, fallback=".", allow_dot_placeholder=True)
            if not imya_clean or imya_clean.lower() in empty_placeholders:
                imya_clean = "."

        # Patronymic ('Отчество (При наличии)') must remain BLANK when absent (never type 'Нет'!)
        otch_raw = str(row.get("Отчество") or "").strip()
        if not otch_raw or otch_raw.lower() in empty_placeholders:
            otch_clean = ""
            logger.info("Step 8: Отчество отсутствует -> оставляем поле пустым (без «Нет»).")
        else:
            otch_clean = self.sanitize_cyrillic_field(otch_raw, "")
            if otch_clean.lower() in empty_placeholders:
                otch_clean = ""

        bdate_str = str(row.get("ДатаРождения", "")).strip()
        citizenship = str(row.get("ТекущееГражданство", "Узбекистан")).strip()
        pob_val = self.sanitize_cyrillic_field(
            str(row.get("МестоРождения") or citizenship).strip(),
            "Республика Узбекистан",
        )
        gender = str(row.get("Пол", "Мужской")).strip()
        gender_label = "Женский" if gender.lower().startswith("ж") or gender.lower().startswith("k") else "Мужской"

        def _fill_step8_personal(attempt_no: int):
            self.type_masked_input(
                "#si13_lastNameRu:visible, input[name*='lastNameRu']:visible, input[id*='lastNameRu']:visible",
                fam_clean,
            )
            self.type_masked_input(
                "#si13_firstNameRu:visible, input[name*='firstNameRu']:visible, input[id*='firstNameRu']:visible",
                imya_clean,
            )
            if otch_clean:
                self.type_masked_input(
                    "#si13_secondNameRu:visible, input[name*='secondNameRu']:visible, input[id*='secondNameRu']:visible",
                    otch_clean,
                )
            else:
                try:
                    sec_loc = self.page.locator(
                        "#si13_secondNameRu:visible, input[name*='secondNameRu']:visible, input[id*='secondNameRu']:visible"
                    ).first
                    if sec_loc.count() > 0 and (sec_loc.input_value() or "").strip():
                        sec_loc.click(timeout=1500)
                        self.page.keyboard.press("Control+A")
                        self.page.keyboard.press("Backspace")
                        self.page.keyboard.press("Tab")
                except Exception:
                    pass

            # Birth date (uses di13_birth / lib-date-picker input / label 'Дата рождения')
            self.fill_date_input_smart(
                primary_selector="input[name='di13_birth']:visible, input#di13_birth:visible, input[id*='birth']:visible, lib-date-picker input:visible",
                label_keywords=["дата рождения", "рождения"],
                value=bdate_str,
            )
            self.page.wait_for_timeout(300)

            # Citizenship (#dic13_ctz via strict lookup with DOM confirmation)
            self.fill_citizenship_strict(citizenship)

            # Place of birth (#si13_pob)
            self.type_masked_input(
                "#si13_pob:visible, input[name*='pob']:visible, input[id*='pob']:visible",
                pob_val,
            )

            # Gender selection
            gender_loc = self.page.locator(
                f"label.radio:has-text('{gender_label}'):visible, "
                f"lib-radio:has-text('{gender_label}') label:visible, "
                f"span:has-text('{gender_label}'):visible, "
                f"label:has-text('{gender_label}'):visible"
            )
            if gender_loc.count() > 0:
                try:
                    gender_loc.first.click(timeout=2500)
                except Exception:
                    pass
            self.page.wait_for_timeout(400)

        # Strict verification + auto-repair loop: NEVER advance to Step 9 (Паспорт) unless Step 8 is valid & transitioned!
        self._verify_and_advance_step(
            step_name="Step 8 (ФИО и Гражданство)",
            fill_fn=_fill_step8_personal,
            next_expected_selectors="#number, input[name*='number'], #si14_issuedBy_125, input[name*='issuedBy']",
            current_gone_selectors="#si13_lastNameRu:visible, input[name*='lastNameRu']:visible",
            max_repair_attempts=3,
            transition_timeout_sec=15,
        )

        # Step 9: Passport Details
        logger.info(f"Step 9: Filling Passport {row.get('СерияПаспорта')} {row.get('НомерПаспорта')}...")
        self.check_and_handle_error_modal()
        self.wait_for_page_stable(
            expected_selectors="#number, input[name*='number'], input[id*='number']",
            gone_selectors="#si13_lastNameRu, input[name*='lastNameRu']",
            step_label="Step 9 (Паспорт)",
            timeout_sec=max_wait_sec,
            settle_ms=350,
        )
        pass_num = self.page.locator("#number:visible, input[name*='number']:visible, input[id*='number']:visible").first
        pass_num.wait_for(state="visible", timeout=max_wait_sec * 1000)

        p_series_val = str(row.get("СерияПаспорта", "")).strip()
        p_number_val = str(row.get("НомерПаспорта", "")).strip()
        pass_date = str(row.get("ДатаВыдачи", "")).strip()
        issued_by = self.sanitize_cyrillic_field(
            str(row.get("ПаспортКемВыдан", "")).strip() or "МВД",
            "МВД",
            allow_digits=True,
        )

        def _fill_step9_passport(attempt_no: int):
            if p_series_val and p_series_val.lower() not in ("нет", "-", "не заполнено"):
                self.type_masked_input(
                    "#series:visible, input[name*='series']:visible, input[id*='series']:visible",
                    p_series_val,
                )
            self.type_masked_input(
                "#number:visible, input[name*='number']:visible, input[id*='number']:visible",
                p_number_val,
            )
            self.fill_date_input_smart(
                primary_selector="input[name='di14_issue']:visible, input#di14_issue:visible, input[id*='issue']:visible, lib-date-picker input:visible",
                label_keywords=["дата выдачи", "выдачи"],
                value=pass_date,
            )
            self.type_masked_input(
                "#si14_issuedBy_125:visible, input[name*='issuedBy']:visible, input[id*='issuedBy']:visible",
                issued_by,
            )
            self.page.wait_for_timeout(400)

        self._verify_and_advance_step(
            step_name="Step 9 (Паспорт)",
            fill_fn=_fill_step9_passport,
            next_expected_selectors="#s15_dict_2_seriaBlank, input[name*='numberBlank'], input[id*='region'], input#dic15, input#dic16, input#si16, input[name='di16_2'], input[name*='inn']",
            current_gone_selectors="#si14_issuedBy_125:visible, input[id*='issuedBy']:visible, input[name='di14_issue']:visible",
            max_repair_attempts=3,
            transition_timeout_sec=15,
        )

        # Step 10: Wait for and handle optional INN (Step 9b), Permit/Patent Region (Step 10a), and Patent/RNR Details (Step 10)
        # For EAES ('NO_DOC'), Gosuslugi skips Step 10 and goes directly to Step 11 (contract details).
        patent_series_str = str(row.get("Серия", "")).strip()
        if doc_type != "NO_DOC":
            logger.info(f"Step 10: Filling {doc_type} Series {patent_series_str} No {row.get('Номер')}...")
            row_reg_short = str(row.get("РегионПатента") or "").strip()
            row_reg_full = str(row.get("РегионПатентаПолный") or "").strip()
            if row_reg_short or row_reg_full:
                reg_short = row_reg_short or row_reg_full.split()[0]
                reg_full = row_reg_full or row_reg_short
            else:
                reg_short, reg_full = PATENT_SERIES_TO_REGION.get(
                    patent_series_str,
                    (self.cfg["PATENT_REGION"], self.cfg["PATENT_REGION_FULL"]),
                )

            reached_step11_early = False
            for _step10_tick in range(int(max_wait_sec * 2.2)):
                if os.path.exists(PAUSE_SIGNAL_FILE):
                    self.wait_if_paused_or_logged_out()
                self.check_and_handle_error_modal()

                # Break if we reached Step 10 (Patent or RNR Details) OR jumped directly to Step 11
                step10_state = self.page.evaluate(
                    """() => {
                        const vis = (el) => el && el.getBoundingClientRect().width > 5 && el.getBoundingClientRect().height > 5;
                        if (vis(document.querySelector("#si14_issuedBy_125, input[id*='issuedBy'], input[name='di14_issue']"))) return 'step9';
                        if (vis(document.querySelector("input#dic16, input#si16, input[name='di16_2'], input[name='ri16_type']"))) return 'step11';
                        const blankInp = document.querySelector("#s15_dict_2_seriaBlank, input[name*='seriaBlank'], input[name*='numberBlank']");
                        if (vis(blankInp)) return 'step10';
                        const h1 = Array.from(document.querySelectorAll("h1, h2, h3")).find(h => {
                            if (!vis(h)) return false;
                            const t = (h.innerText || "").toLowerCase();
                            return t.includes("данные патента") || t.includes("данные разрешения") || t.includes("разрешения на работу");
                        });
                        if (h1 && vis(document.querySelector("#series, input[name*='series']"))) return 'step10';
                        return '';
                    }"""
                )
                if step10_state == "step10":
                    break
                if step10_state == "step11":
                    reached_step11_early = True
                    break

                # Optional Step 9b: Foreigner INN ('ИНН иностранного гражданина')
                inn_loc = self.page.locator("#c_foreignerINN:visible, input[id*='foreignerINN']:visible, input[name*='foreignerINN']:visible")
                if inn_loc.count() > 0 and inn_loc.first.is_visible():
                    inn_val = re.sub(r"\D", "", str(row.get("ИНН") or ""))
                    if len(inn_val) == 12:
                        self.type_masked_input("#c_foreignerINN:visible, input[id*='foreignerINN']:visible", inn_val)
                    self._click_continue_js_and_mouse()
                    self.page.wait_for_timeout(1200)
                    continue

                # Step 10a: Patent/RNR Region ('В каком регионе выдан патент?')
                region_input = self.page.locator(
                    "input[placeholder*='Регион']:visible, input[name*='region']:visible, input[id*='region']:visible, lib-lookup input.search-input:visible"
                )
                if region_input.count() > 0 and region_input.first.is_visible():
                    self.select_lookup_option_mvd_style(
                        input_selector="input[placeholder*='Регион'], input[name*='region'], input[id*='region'], lib-lookup input.search-input",
                        type_text=reg_short,
                        match_keywords=[reg_full, reg_short],
                        step_label=f"Step 10a (Регион {doc_type}: {reg_full})",
                        click_continue_after=True,
                    )
                    self.page.wait_for_timeout(1000)
                    continue

                self.page.wait_for_timeout(500)

            if not reached_step11_early:
                # Patent / RNR Series & Number, Blank Series & Number
                self.wait_for_page_stable(
                    expected_selectors="#series, input[name*='series'], input[id*='series']",
                    gone_selectors="#si14_issuedBy_125, input[id*='issuedBy']",
                    step_label=f"Step 10 ({doc_type})",
                    timeout_sec=max_wait_sec,
                    settle_ms=350,
                )
                patent_series_inputs = self.page.locator("#series:visible, input[name*='series']:visible, input[id*='series']:visible").first
                patent_series_inputs.wait_for(state="visible", timeout=max_wait_sec * 1000)

                patent_number_val = str(row.get("Номер", "")).strip()
                blank_series_val = self.sanitize_cyrillic_field(str(row.get("СерийныйНомер1", "")).strip()).replace(" ", "")
                blank_num_val = str(row.get("СерийныйНомер2", "")).strip()
                # Strip duplicate blank series prefix if present in Excel (e.g. 'ВВ 1294231' or 'ПР 6329333' -> '1294231')
                if blank_series_val and blank_num_val.upper().startswith(blank_series_val.upper()):
                    blank_num_val = blank_num_val[len(blank_series_val):].strip()
                patent_issue_date = str(row.get("ДатаВыдачиВКС", "")).strip()
                patent_expiry_date = str(row.get("ДатаОкончанияВКС", "")).strip()

                def _fill_step10_permit(attempt_no: int):
                    self.type_masked_input(
                        "#series:visible, input[name*='series']:visible, input[id*='series']:visible",
                        patent_series_str,
                    )
                    self.type_masked_input(
                        "#number:visible, input[name*='number']:visible, input[id*='number']:visible",
                        patent_number_val,
                    )
                    if blank_series_val:
                        self.type_masked_input(
                            "#s15_dict_2_seriaBlank:visible, #dic15_seriaBlank:visible, input[name*='seriaBlank']:visible, input[id*='seriaBlank']:visible, input[placeholder*='Серия бланка']:visible",
                            blank_series_val,
                        )
                        try:
                            lookup_item = self.page.locator("#lookup-list-wrap .lookup-item:visible, lib-lookup .lookup-item:visible").first
                            if lookup_item.count() > 0 and lookup_item.is_visible():
                                lookup_item.click(timeout=1500)
                                self.page.wait_for_timeout(200)
                        except Exception:
                            pass
                    if blank_num_val:
                        self.type_masked_input(
                            "input[name='s15_dict_2_numberBlank']:visible, input[name='s15_numberBlank']:visible, input[name*='numberBlank']:visible, input[id*='numberBlank']:visible, input[placeholder*='Номер бланка']:visible",
                            blank_num_val,
                        )
                    if patent_issue_date and self.page.locator("input[name*='di15']:visible, lib-date-picker input:visible").count() > 0:
                        self.fill_date_input_smart(
                            primary_selector="input[name*='di15']:visible, input[id*='di15']:visible, lib-date-picker input:visible",
                            label_keywords=["дата выдачи", "выдачи"],
                            value=patent_issue_date,
                        )
                    if patent_expiry_date and self.page.locator("lib-date-picker input:visible").count() >= 2:
                        self.fill_date_input_smart(
                            primary_selector="input[name*='end']:visible, input[id*='end']:visible, lib-date-picker input:visible",
                            label_keywords=["действует до", "окончания", "срок действия"],
                            value=patent_expiry_date,
                        )
                    self.page.wait_for_timeout(400)

                self._verify_and_advance_step(
                    step_name=f"Step 10 ({doc_type})",
                    fill_fn=_fill_step10_permit,
                    next_expected_selectors="input#dic16, input#si16, input[name='di16_2'], input[name='ri16_type'], h1:has-text('договора')",
                    current_gone_selectors="#s15_dict_2_seriaBlank:visible, input[name*='numberBlank']:visible, input[id*='seriaBlank']:visible",
                    max_repair_attempts=3,
                    transition_timeout_sec=15,
                )

        # Step 11: Contract Details ('Укажите сведения о заключении договора' OR 'Укажите информацию о расторжении договора')
        raw_dismiss_date = str(row.get("ДатаУволь", "")).strip()
        dismiss_date = self.normalize_past_or_today_date_ru(raw_dismiss_date) if raw_dismiss_date else ""
        raw_hire_date = str(row.get("ДатаПриема", "")).strip()
        hire_date = self.normalize_past_or_today_date_ru(raw_hire_date) if raw_hire_date else ""
        pos_str = self.sanitize_cyrillic_field(str(row.get("Должность", "Монтажник")).strip(), "Монтажник", allow_digits=True)
        logger.info(
            f"Step 11: Setting {'Hire Date ' + hire_date if is_hiring else 'Termination Date ' + dismiss_date} & Position {pos_str}..."
        )
        self.check_and_handle_error_modal()
        for _ in range(int(max_wait_sec * 2.2)):
            if os.path.exists(PAUSE_SIGNAL_FILE):
                self.wait_if_paused_or_logged_out()
            # Handle 'Данные не найдены в базе МВД' warning screen if it arrives asynchronously after Step 10
            self.check_and_handle_error_modal()
            # Handle optional INN screen for NO_DOC employees before Step 11
            inn_loc = self.page.locator("#c_foreignerINN:visible, input[id*='foreignerINN']:visible, input[name*='foreignerINN']:visible")
            if inn_loc.count() > 0 and inn_loc.first.is_visible():
                inn_val = re.sub(r"\D", "", str(row.get("ИНН") or ""))
                if len(inn_val) == 12:
                    self.type_masked_input("#c_foreignerINN:visible, input[id*='foreignerINN']:visible", inn_val)
                self._click_continue_js_and_mouse()
                self.page.wait_for_timeout(1200)
                continue
            if (
                self.page.locator(
                    "h1:has-text('расторжении договора'):visible, "
                    "h1:has-text('заключении договора'):visible, "
                    "input#dic16:visible, input#si16:visible, input[name='di16_2']:visible, "
                    "lib-radio:has-text('Трудовой'):visible"
                ).count()
                > 0
            ):
                self.wait_for_page_stable(
                    expected_selectors="input#dic16, input#si16, input[name='di16_2'], lib-radio",
                    gone_selectors="#s15_dict_2_seriaBlank, input[name*='numberBlank']",
                    step_label="Step 11 (Договор)",
                    timeout_sec=20,
                    settle_ms=350,
                )
                break
            self.page.wait_for_timeout(500)

        # 11a. Contract type radio ('Трудовой' -> input[name='ri16_type'])
        try:
            self.page.evaluate(
                """() => {
                    const radios = Array.from(document.querySelectorAll("lib-radio"));
                    for (const r of radios) {
                        const txt = (r.innerText || "").trim();
                        if (txt.includes("Трудовой")) {
                            const lbl = r.querySelector("label.radio") || r;
                            lbl.click();
                        }
                    }
                }"""
            )
        except Exception:
            pass
        trudovoy_lbl = self.page.locator("lib-radio:has-text('Трудовой') label.radio:visible, label.radio:has-text('Трудовой'):visible").first
        if trudovoy_lbl.count() > 0 and trudovoy_lbl.is_visible():
            try:
                trudovoy_lbl.click(timeout=2000)
            except Exception:
                pass
        self.page.wait_for_timeout(200)

        # 11b. Profession ('Профессия')
        # Strategy: FIRST search official Gosuslugi profession dictionary (#dic16) for exact/matching profession.
        # ONLY if not found in the official dictionary, check 'Нет подходящей профессии' (#cb16_ -> 'Да' in PDF)
        # and type the exact position from Excel into #si16.
        matched_official_prof = False
        try:
            # Ensure 'Нет подходящей профессии' is initially unchecked so #dic16 is enabled
            self.page.evaluate(
                """() => {
                    const cb = document.querySelector("input#cb16_");
                    const libCb = cb ? cb.closest("lib-checkbox") : Array.from(document.querySelectorAll("lib-checkbox")).find(el => (el.innerText || "").includes("Нет подходящей профессии"));
                    if (libCb) {
                        const inp = libCb.querySelector("input[type='checkbox']");
                        if (inp && inp.checked) {
                            const lbl = libCb.querySelector("label.check") || libCb;
                            lbl.click();
                        }
                    }
                }"""
            )
            self.page.wait_for_timeout(200)
        except Exception:
            pass

        if self.page.locator("input#dic16:visible, input#dic16_prof:visible, input[id*='dic16']:visible").count() > 0:
            try:
                matched_official_prof = self.select_lookup_option_mvd_style(
                    input_selector="input#dic16, input#dic16_prof, input[id*='dic16']",
                    type_text=pos_str,
                    match_keywords=[pos_str],
                    step_label=f"Step 11 (Профессия по справочнику: {pos_str})",
                    click_continue_after=False,
                    max_attempts=2,
                )
            except Exception as e:
                logger.debug(f"Step 11 official profession lookup note: {e}")

            # STRICT EXACT-MATCH VERIFICATION:
            # Never accept an unrelated partial match like 'Агрономы и специалисты родственных профессий' for 'Специалист'!
            if matched_official_prof:
                try:
                    def _norm_prof(s: str) -> str:
                        return re.sub(r"[^a-zа-я0-9]+", " ", (s or "").lower().replace("ё", "е")).strip()

                    dic_inp = self.page.locator("input#dic16:visible, input#dic16_prof:visible, input[id*='dic16']:visible").first
                    selected_prof = (dic_inp.input_value() or "").strip() if dic_inp.count() > 0 else ""
                    if not selected_prof:
                        selected_prof = str(
                            self.page.evaluate(
                                """() => {
                                    const inp = document.querySelector("input#dic16, input#dic16_prof, input[id*='dic16']");
                                    if (!inp) return "";
                                    if (inp.value && inp.value.trim()) return inp.value.trim();
                                    const wrap = inp.closest("lib-dictionary, epgu-constructor-dictionary, .dictionary-wrapper, .field-wrapper") || inp.parentElement;
                                    if (!wrap) return "";
                                    const txt = (wrap.innerText || "").replace(/^Профессия\\s*/i, "").trim();
                                    return txt.split("\\n")[0].trim();
                                }"""
                            )
                            or ""
                        ).strip()
                    if selected_prof and _norm_prof(selected_prof) != _norm_prof(pos_str):
                        logger.warning(
                            f"Step 11: Справочник выбрал неподходящую профессию «{selected_prof}» вместо «{pos_str}» -> очищаем и вводим вручную!"
                        )
                        # Clear the wrong dropdown selection via its 'x' button or input reset
                        try:
                            self.page.evaluate(
                                """() => {
                                    const inp = document.querySelector("input#dic16, input#dic16_prof, input[id*='dic16']");
                                    if (!inp) return;
                                    const wrap = inp.closest("lib-dictionary, epgu-constructor-dictionary, .input-wrapper, .field-wrapper") || inp.parentElement;
                                    const clearBtn = wrap && wrap.querySelector("button.clear, .clear-icon, .icon-close, button[aria-label*='Очистить' i], svg");
                                    if (clearBtn && typeof clearBtn.click === 'function') {
                                        clearBtn.click();
                                    }
                                    inp.value = '';
                                    inp.dispatchEvent(new Event('input', { bubbles: true }));
                                    inp.dispatchEvent(new Event('change', { bubbles: true }));
                                }"""
                            )
                        except Exception:
                            pass
                        self.page.wait_for_timeout(300)
                        matched_official_prof = False
                except Exception as e:
                    logger.debug(f"Step 11 profession verification note: {e}")

        # Safety check: clicking the dropdown item can occasionally overlap 'Нет подходящей профессии' right below #dic16.
        # If official dictionary match succeeded, ensure 'Нет подходящей профессии' is NOT checked!
        if matched_official_prof:
            try:
                was_checked = self.page.evaluate(
                    """() => {
                        const cb = document.querySelector("input#cb16_");
                        const libCb = cb ? cb.closest("lib-checkbox") : Array.from(document.querySelectorAll("lib-checkbox")).find(el => (el.innerText || "").includes("Нет подходящей профессии"));
                        if (!libCb) return false;
                        const inp = libCb.querySelector("input[type='checkbox']");
                        if (inp && inp.checked) {
                            const lbl = libCb.querySelector("label.check") || libCb;
                            lbl.click();
                            return true;
                        }
                        return false;
                    }"""
                )
                if was_checked:
                    logger.info("Step 11: Unchecked accidental 'Нет подходящей профессии' after dictionary match.")
                    self.page.wait_for_timeout(300)
            except Exception:
                pass

        if not matched_official_prof:
            logger.info(
                f"Step 11: Профессия «{pos_str}» не найдена в справочнике -> отмечаем «Нет подходящей профессии» и вводим вручную..."
            )
            try:
                self.page.evaluate(
                    """() => {
                        const cb = document.querySelector("input#cb16_");
                        const libCb = cb ? cb.closest("lib-checkbox") : Array.from(document.querySelectorAll("lib-checkbox")).find(el => (el.innerText || "").includes("Нет подходящей профессии"));
                        if (libCb) {
                            const inp = libCb.querySelector("input[type='checkbox']");
                            if (!inp || !inp.checked) {
                                const lbl = libCb.querySelector("label.check") || libCb;
                                lbl.click();
                            }
                        }
                    }"""
                )
                self.page.wait_for_timeout(300)
            except Exception:
                pass

            manual_prof_sel = (
                "input#si16:visible, input[name='si16']:visible, "
                "epgu-constructor-string-input input:visible, "
                "lib-plain-input input[type='text']:visible"
            )
            if self.page.locator(manual_prof_sel).count() > 0:
                self.type_masked_input(manual_prof_sel, pos_str)
                logger.info(f"Step 11: Вручную введена профессия «{pos_str}» (Нет подходящей профессии).")

        # 11c & 11d: Dates & Contract flags (Hiring vs Dismissal)
        if is_hiring:
            # On Hiring Step 11 ('Укажите информацию о договоре'), there are TWO mandatory date fields:
            #   [0] Дата заключения
            #   [1] Дата начала действия
            # Fill BOTH explicitly by index so 'Дата начала действия' is NEVER left empty!
            for attempt_d in range(3):
                date_inputs = self.page.locator("lib-date-picker input:visible")
                d_cnt = date_inputs.count()
                if d_cnt == 0:
                    date_inputs = self.page.locator("input[name*='di16']:visible, input[id*='di16']:visible")
                    d_cnt = date_inputs.count()
                all_filled = True
                for d_idx in range(min(d_cnt, 2)):
                    inp = date_inputs.nth(d_idx)
                    try:
                        cur_v = (inp.input_value() or "").strip()
                        if re.fullmatch(r"\d{2}\.\d{2}\.\d{4}", cur_v):
                            continue
                        all_filled = False
                        inp.scroll_into_view_if_needed(timeout=2000)
                        inp.click(timeout=2000)
                        self.page.wait_for_timeout(120)
                        self.page.keyboard.press("Control+A")
                        self.page.keyboard.press("Backspace")
                        self.page.wait_for_timeout(100)
                        inp.press_sequentially(hire_date, delay=45)
                        self.page.wait_for_timeout(150)
                        self.page.keyboard.press("Tab")
                        self.page.wait_for_timeout(200)
                    except Exception as e:
                        all_filled = False
                        logger.debug(f"Hiring date field #{d_idx} fill attempt {attempt_d + 1} note: {e}")
                if all_filled and d_cnt >= 2:
                    break
                # Re-verify after filling
                try:
                    if d_cnt >= 2:
                        v0 = (date_inputs.nth(0).input_value() or "").strip()
                        v1 = (date_inputs.nth(1).input_value() or "").strip()
                        if re.fullmatch(r"\d{2}\.\d{2}\.\d{4}", v0) and re.fullmatch(r"\d{2}\.\d{2}\.\d{4}", v1):
                            logger.info(f"Step 11 (Hiring): Both dates filled -> Дата заключения={v0}, Дата начала действия={v1}")
                            break
                except Exception:
                    pass
                self.page.wait_for_timeout(250)

            # Check 'Договор бессрочный' checkbox (from PAD Hiring flows)
            try:
                self.page.evaluate(
                    """() => {
                        const cbs = Array.from(document.querySelectorAll("lib-checkbox, label"));
                        for (const el of cbs) {
                            const txt = (el.innerText || "").toLowerCase();
                            if (txt.includes("бессрочный")) {
                                const inp = el.querySelector("input[type='checkbox']");
                                if (!inp || !inp.checked) {
                                    const lbl = el.querySelector("label.check") || el;
                                    lbl.click();
                                }
                                break;
                            }
                        }
                    }"""
                )
                self.page.wait_for_timeout(300)
            except Exception:
                pass
        else:
            if hire_date and self.page.locator("lib-date-picker input:visible").count() >= 2:
                self.fill_date_input_smart(
                    primary_selector="input[name*='start']:visible, input[id*='start']:visible",
                    label_keywords=["дата заключения", "заключения"],
                    value=hire_date,
                )

            self.fill_date_input_smart(
                primary_selector="input[name='di16_2']:visible, input[name*='di16']:visible, input[id*='di16']:visible, lib-date-picker input:visible",
                label_keywords=["дата расторжения", "дата прекращения", "расторжения", "прекращения", "увольнения", "дата"],
                value=dismiss_date,
            )

            # 11d. Voluntary termination radio ('По инициативе работника' -> input[name='ri16_2_ini'][value='Y'|'N'])
            is_voluntary = str(row.get("УвПоСобствЖел", self.cfg.get("DEFAULT_VOLUNTARY", "Да"))).strip()
            vol_val = "Y" if is_voluntary.lower() in ["да", "yes", "true", "1"] else "N"
            vol_label = "Да" if vol_val == "Y" else "Нет"
            try:
                vol_box = self.page.evaluate(
                    """(val) => {
                        const inp = document.querySelector(`input[name='ri16_2_ini'][value='${val}']`);
                        if (!inp) return null;
                        const libRadio = inp.closest("lib-radio");
                        const lbl = libRadio ? (libRadio.querySelector("label.radio") || libRadio) : inp;
                        lbl.scrollIntoView({ block: 'center' });
                        const r = lbl.getBoundingClientRect();
                        lbl.click();
                        return (r.width > 5 && r.height > 5) ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
                    }""",
                    vol_val,
                )
                if vol_box and not self.page.evaluate(f"() => !!(document.querySelector(\"input[name='ri16_2_ini'][value='{vol_val}']\")?.checked)"):
                    self.page.mouse.click(float(vol_box["x"]), float(vol_box["y"]))
            except Exception:
                vol_loc = self.page.locator(f"lib-radio:has-text('{vol_label}') label.radio:visible").last
                if vol_loc.count() > 0:
                    try:
                        vol_loc.click(timeout=2000)
                    except Exception:
                        pass
            self.page.wait_for_timeout(400)

        # 11e. Work Address (on Step 11 OR on dedicated Step 11b 'Укажите фактический адрес места работы иностранца')
        raw_work_addr = str(row.get("АдресРаботы") or "").strip()
        work_addr = raw_work_addr if raw_work_addr else self.cfg["WORK_ADDRESS"]
        m_post = re.search(r"\b(\d{6})\b", work_addr)
        postal_code = m_post.group(1) if m_post else str(self.cfg.get("WORK_POSTAL_CODE") or "")

        def _fill_work_address_if_visible() -> bool:
            # Never confuse the Contract screen's profession dropdown (.search-input) with the Work Address screen!
            has_addr_widget = (
                self.page.locator(
                    "epgu-constructor-address-input textarea:visible, "
                    "epgu-constructor-address-input input:not([type='checkbox']):not([type='radio']):visible, "
                    "epgu-constructor-fias-address textarea:visible, "
                    "epgu-constructor-fias-address input:not([type='checkbox']):not([type='radio']):visible, "
                    "lib-dadata-widget textarea:visible, "
                    "lib-dadata-widget input:not([type='checkbox']):not([type='radio']):visible"
                ).count() > 0
            )
            if not has_addr_widget:
                try:
                    has_addr_widget = bool(
                        self.page.evaluate(
                            """() => Array.from(document.querySelectorAll('h1, h2, h3, label')).some(el => {
                                const r = el.getBoundingClientRect();
                                const low = (el.innerText || '').toLowerCase();
                                return r.width > 5 && (
                                    low.includes('фактический адрес места работы') ||
                                    low.includes('адрес места работы')
                                );
                            })"""
                        )
                    )
                except Exception:
                    has_addr_widget = False
            if has_addr_widget:
                logger.info(f"Step 11b: Detected work address screen -> filling «{work_addr}»...")
                self.select_dadata_work_address(work_addr)
                # Extract real house/building and apartment/office numbers from work_addr if present
                m_house = re.search(
                    r"(?:д\.|дом|зд\.|здание|стр\.|строение|соор\.|сооружение|вл\.|владение)\s*([0-9]+[А-Яа-яA-Za-z0-9/\-]*)",
                    work_addr,
                    flags=re.IGNORECASE,
                )
                m_apt = re.search(
                    r"(?:кв\.|квартира|оф\.|офис|пом\.|помещ\.|помещение|ком\.|комната|каб\.)\s*([0-9]+[А-Яа-яA-Za-z0-9/\-]*)",
                    work_addr,
                    flags=re.IGNORECASE,
                )
                parsed_house = m_house.group(1).strip() if m_house else ""
                parsed_apt = m_apt.group(1).strip() if m_apt else ""

                # Open 'Уточнить адрес' if index/house/apartment fields are collapsed
                try:
                    if self.page.locator("input#index:visible").count() == 0:
                        clarify_btn = self.page.locator(
                            "button.clarify-address:visible, "
                            "button:has-text('Уточнить адрес'):visible, "
                            "span:has-text('Уточнить адрес'):visible"
                        ).first
                        if clarify_btn.count() > 0 and clarify_btn.is_visible():
                            clarify_btn.click(timeout=2500)
                            self.page.wait_for_timeout(700)
                except Exception:
                    pass

                self.fill_postal_code_strict(postal_code)

                # Smart House handling: keep DaData house or fill real house number; ONLY check 'Нет дома' if address has NO house!
                house_inp = self.page.locator("input#house:visible, input[formcontrolname='house']:visible, input[name='house']:visible").first
                cur_house = ""
                if house_inp.count() > 0:
                    try:
                        cur_house = (house_inp.input_value() or "").strip()
                    except Exception:
                        cur_house = ""
                if cur_house:
                    self.set_address_checkbox("Нет дома", "houseCheckbox", False)
                elif parsed_house and house_inp.count() > 0:
                    self.set_address_checkbox("Нет дома", "houseCheckbox", False)
                    self.type_masked_input("input#house:visible, input[formcontrolname='house']:visible, input[name='house']:visible", parsed_house)
                else:
                    self.set_address_checkbox("Нет дома", "houseCheckbox", True)

                # Smart Apartment/Office handling: keep DaData apt or fill real apt/office number; ONLY check 'Нет квартиры' if address has NO apt/office!
                apt_inp = self.page.locator("input#apartment:visible, input[formcontrolname='apartment']:visible, input[name='apartment']:visible").first
                cur_apt = ""
                if apt_inp.count() > 0:
                    try:
                        cur_apt = (apt_inp.input_value() or "").strip()
                    except Exception:
                        cur_apt = ""
                if cur_apt:
                    self.set_address_checkbox("Нет квартиры", "apartmentCheckbox", False)
                elif parsed_apt and apt_inp.count() > 0:
                    self.set_address_checkbox("Нет квартиры", "apartmentCheckbox", False)
                    self.type_masked_input("input#apartment:visible, input[formcontrolname='apartment']:visible, input[name='apartment']:visible", parsed_apt)
                else:
                    self.set_address_checkbox("Нет квартиры", "apartmentCheckbox", True)

                # Blur active input so Angular flushes address/index/checkbox validation before Continue
                try:
                    self.page.evaluate("() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }")
                except Exception:
                    pass
                self.page.wait_for_timeout(450)
                return True
            return False

        addr_filled = _fill_work_address_if_visible()

        # Before clicking 'Продолжить', verify button is enabled (and if 'Нет подходящей профессии' is checked with empty manual field, fill it)
        def _is_continue_enabled_js() -> bool:
            try:
                return bool(
                    self.page.evaluate(
                        """() => {
                            const btns = Array.from(document.querySelectorAll("button, lib-button button"));
                            const cont = btns.find(b => {
                                const r = b.getBoundingClientRect();
                                const t = (b.innerText || "").trim();
                                return r.width > 10 && r.height > 10 && (t === "Продолжить" || t === "Далее");
                            });
                            if (!cont) return false;
                            return !cont.disabled && !cont.classList.contains("disabled") && cont.getAttribute("aria-disabled") !== "true";
                        }"""
                    )
                )
            except Exception:
                return False

        for _wait_en in range(16):
            if _is_continue_enabled_js():
                break
            # Self-heal: if 'Нет подходящей профессии' is checked but manual input (#si16) is empty, fill pos_str
            try:
                if self.page.locator("input#si16:visible, input[name='si16']:visible").count() > 0:
                    cur_si = (self.page.locator("input#si16:visible, input[name='si16']:visible").first.input_value() or "").strip()
                    if not cur_si and pos_str:
                        logger.info(f"Step 11: Filling empty manual profession field (#si16) with «{pos_str}» so 'Продолжить' activates...")
                        self.type_masked_input("input#si16:visible, input[name='si16']:visible", pos_str)
            except Exception:
                pass
            self.page.wait_for_timeout(300)

        self.page.wait_for_timeout(300)
        for _ in range(8):
            # Wait briefly for 'Продолжить' / 'Далее' to activate (especially right after Step 11b work address)
            for _en_wait in range(12):
                if _is_continue_enabled_js():
                    break
                self.page.wait_for_timeout(250)
            if _is_continue_enabled_js():
                self._click_continue_js_and_mouse()
            for _w in range(12):
                self.page.wait_for_timeout(300)
                self.check_and_handle_error_modal()
                if not addr_filled and _fill_work_address_if_visible():
                    addr_filled = True
                    # Immediately wait for button activation on Step 11b address screen and click Continue/Next
                    for _aw in range(16):
                        if _is_continue_enabled_js():
                            self._click_continue_js_and_mouse()
                            break
                        self.page.wait_for_timeout(250)
                    break
                if self._is_on_step12_mvd_screen_js() or self._has_advanced_past_step12_js():
                    break
            if self._is_on_step12_mvd_screen_js() or self._has_advanced_past_step12_js():
                break

        # Never proceed to Step 12 MVD if still stuck on Contract screen!
        still_on_contract = False
        try:
            still_on_contract = bool(
                self.page.evaluate(
                    """() => Array.from(document.querySelectorAll('h1, h2, h3')).some(h => {
                        const r = h.getBoundingClientRect();
                        const low = (h.innerText || '').toLowerCase();
                        return r.width > 5 && (
                            low.includes('информацию о договоре') ||
                            low.includes('сведения о заключении договора') ||
                            low.includes('расторжении договора')
                        );
                    })"""
                )
            )
        except Exception:
            pass
        if still_on_contract:
            step11_errs = self._collect_step_validation_errors()
            err_detail = f" ({'; '.join(step11_errs)})" if step11_errs else ""
            raise RuntimeError(
                f"Step 11: Кнопка «Продолжить» осталась неактивной на экране договора{err_detail}"
            )

        # Steps 12 -> 13 -> 14 -> 15: MVD Destination Division:
        # Respect explicit per-row 'ПодразделениеМВД' strictly: empty string = Auto MVD by work address (NO 'Изменить');
        # non-empty (e.g., Moscow MVD for VKS workers) = click 'Изменить' and select that department.
        if "ПодразделениеМВД" in row:
            row_mvd_dept = str(row.get("ПодразделениеМВД") or "").strip()
        else:
            row_mvd_dept = str(self.cfg.get("UFMS_DEPARTMENT") or "").strip()
        self.complete_mvd_and_submit_flow(target_dept_override=row_mvd_dept)

        if bool(self.cfg.get("DRAFT_ONLY_MODE", False)):
            logger.info(
                f"DRAFT_ONLY_MODE: Черновик для {full_name} оставлен на финальном шаге (без отправки в МВД)."
            )
            logger.info(f"SUCCESS: Draft saved (not submitted) for {full_name}!")
            return True

        # Step 14: Fast Order № Capture & PDF Receipt Archiving (no useless redirect to cabinet!)
        self.download_and_rename_receipt_pdf(row)

        logger.info(f"SUCCESS: Notification submitted for {full_name}!")
        return True


def load_excel_records(file_path: str, sheet_name: str = "Sheet1") -> List[Dict[str, Any]]:
    logger.info(f"Loading records from Excel: {file_path} (Sheet: {sheet_name})")
    wb = openpyxl.load_workbook(file_path, data_only=True)
    if sheet_name not in wb.sheetnames:
        sheet_name = wb.sheetnames[0]

    sheet = wb[sheet_name]
    header = [cell.value for cell in sheet[1]]
    records = []

    for row_idx in range(2, sheet.max_row + 1):
        vals = [sheet.cell(row_idx, c).value for c in range(1, len(header) + 1)]
        if not any(vals):
            continue
        row_dict = {str(header[i]): (vals[i] if vals[i] is not None else "") for i in range(len(header))}
        row_dict["_row_idx"] = row_idx
        records.append(row_dict)

    logger.info(f"Loaded {len(records)} records from Excel.")
    return records


def mark_row_completed(file_path: str, row_idx: int, success: bool, note: str = ""):
    try:
        wb = openpyxl.load_workbook(file_path)
        sheet = wb["Sheet1"] if "Sheet1" in wb.sheetnames else wb.active
        status_col = sheet.max_column + 1
        cell = sheet.cell(row_idx, status_col)
        cell.value = f"OK: {datetime.now().strftime('%d.%m.%Y %H:%M')}" if success else f"ERROR: {note}"
        color = "C6EFCE" if success else "FFC7CE"
        cell.fill = PatternFill(start_color=color, end_color=color, fill_type="solid")
        wb.save(file_path)
    except Exception as e:
        logger.warning(f"Could not update Excel status for row {row_idx}: {e}")


def prevent_windows_sleep():
    if sys.platform != "win32":
        return
    try:
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001 | 0x00000002 | 0x00000040)
    except Exception:
        pass


def main():
    prevent_windows_sleep()
    parser = argparse.ArgumentParser(description="Pondera HR & Powerise Gosuslugi Dismissal RPA Bot")
    parser.add_argument("--excel", default=DEFAULT_CONFIG["DEFAULT_EXCEL_PATH"], help="Path to GosUsluga_ увольнения.xlsx")
    parser.add_argument("--sheet", default="Sheet1", help="Sheet name to process (e.g. Sheet1, Лист2)")
    parser.add_argument("--json", default="", help="Path to JSON file with worker records")
    parser.add_argument("--config-json", default="", help="Path to JSON file with config overrides")
    parser.add_argument("--attach", action="store_true", default=True, help="Attach to running Chrome session on port 9222")
    parser.add_argument("--cdp-port", type=int, default=9222, help="Chrome Remote Debugging Port (default 9222)")
    parser.add_argument("--notification-type", default="dismissal", choices=["dismissal", "hiring"], help="Gosuslugi 600585/1 notification type")
    parser.add_argument("--limit", type=int, default=0, help="Limit number of rows to process (0 = all)")
    args = parser.parse_args()

    config_overrides = {}
    if args.config_json and os.path.exists(args.config_json):
        try:
            with open(args.config_json, "r", encoding="utf-8") as cf:
                config_overrides = json.load(cf)
            logger.info(f"Loaded dismissal config overrides: {list(config_overrides.keys())}")
        except Exception as e:
            logger.warning(f"Could not read config JSON {args.config_json}: {e}")

    records = []
    json_candidates = [
        args.json,
        os.path.join(os.path.dirname(__file__), "active_dismissal_queue.json"),
        os.path.join(os.path.dirname(__file__), "active_queue.json"),
        os.path.expandvars(r"%USERPROFILE%\Downloads\active_dismissal_queue.json"),
    ]
    for jpath in json_candidates:
        if jpath and os.path.exists(jpath):
            try:
                with open(jpath, "r", encoding="utf-8") as f:
                    records = json.load(f)
                logger.info(f"Loaded {len(records)} dismissal records from queue: {jpath}")
                break
            except Exception as e:
                logger.warning(f"Could not load JSON queue {jpath}: {e}")

    if not records:
        excel_candidates = [
            args.excel,
            os.path.expandvars(r"%USERPROFILE%\Downloads\GosUsluga_uvolneniya_2026-09-02.xlsx"),
            os.path.expandvars(r"%USERPROFILE%\Downloads\GosUsluga_ увольнения.xlsx"),
        ]
        for epath in excel_candidates:
            if epath and os.path.exists(epath):
                try:
                    records = load_excel_records(epath, args.sheet)
                    if records:
                        break
                except Exception as e:
                    logger.warning(f"Could not load Excel file {epath}: {e}")

    if not records:
        logger.warning("No records found to process.")
        return

    if args.limit > 0:
        records = records[:args.limit]

    with sync_playwright() as p:
        logger.info(f"Connecting to Chrome on http://localhost:{args.cdp_port}...")
        try:
            browser = p.chromium.connect_over_cdp(f"http://localhost:{args.cdp_port}")
            context = browser.contexts[0] if browser.contexts else browser.new_context()
            page = None
            if context.pages:
                for p_item in context.pages:
                    if "gosuslugi.ru" in p_item.url and "chrome-error" not in p_item.url:
                        page = p_item
                        break
                if not page:
                    page = context.pages[0]
            else:
                page = context.new_page()

            page.bring_to_front()
            logger.info(f"Successfully connected to Chrome! Active Tab URL: {page.url}")
        except Exception:
            logger.info(f"Chrome remote debugging not detected on port {args.cdp_port}. Launching Chrome automatically...")
            chrome_paths = [
                r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
            ]
            chrome_exe = next((cp for cp in chrome_paths if os.path.exists(cp)), "chrome.exe")
            user_data = os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\User Data RPA")
            import subprocess
            subprocess.Popen([
                chrome_exe,
                f"--remote-debugging-port={args.cdp_port}",
                f"--user-data-dir={user_data}",
                DEFAULT_CONFIG["FORM_URL"]
            ])
            time.sleep(3)
            try:
                browser = p.chromium.connect_over_cdp(f"http://localhost:{args.cdp_port}")
                context = browser.contexts[0] if browser.contexts else browser.new_context()
                page = context.pages[0] if context.pages else context.new_page()
                page.bring_to_front()
                logger.info(f"Successfully launched Chrome and connected! Active Tab URL: {page.url}")
            except Exception as ex2:
                logger.error(f"Could not connect to Chrome on port {args.cdp_port} ({ex2})!")
                return

        bot = GosuslugiDismissalBot(page, config=config_overrides, notification_type=args.notification_type)

        success_count = 0
        fail_count = 0

        for idx, record in enumerate(records):
            bot.wait_if_paused_or_logged_out()
            logger.info(f"\n--- Processing Dismissal Record {idx+1}/{len(records)} ---")
            row_idx = record.get("_row_idx")
            try:
                ok = bot.fill_notification(record)
                if ok:
                    success_count += 1
                    if args.excel and row_idx is not None:
                        mark_row_completed(args.excel, row_idx, True)
                else:
                    fail_count += 1
                    if args.excel and row_idx is not None:
                        mark_row_completed(args.excel, row_idx, False, "Submission failed")
            except WrongCompanyAccountError as comp_ex:
                fail_count += 1
                logger.error(f"FATAL_STOP: {comp_ex}")
                if args.excel and row_idx is not None:
                    mark_row_completed(args.excel, row_idx, False, str(comp_ex))
                logger.error("=== ОСТАНОВКА РОБОТА (КОНТРОЛЬ КОМПАНИИ): Активный кабинет Госуслуг не совпадает с компанией сотрудника ===")
                break
            except InsufficientPermissionsError as perm_ex:
                fail_count += 1
                logger.error(f"Error processing {record.get('Фамилия')}: {perm_ex}")
                if args.excel and row_idx is not None:
                    mark_row_completed(args.excel, row_idx, False, str(perm_ex))
                logger.error("=== ОСТАНОВКА РОБОТА: В текущем аккаунте Госуслуг недостаточно полномочий для отправки уведомлений ===")
                break
            except Exception as ex:
                if bot.is_on_login_page() or bot.is_service_unavailable_ip_block():
                    bot.wait_if_paused_or_logged_out()
                    try:
                        ok_retry = bot.fill_notification(record)
                        if ok_retry:
                            success_count += 1
                            if args.excel and row_idx is not None:
                                mark_row_completed(args.excel, row_idx, True)
                            continue
                    except WrongCompanyAccountError as comp_ex2:
                        fail_count += 1
                        logger.error(f"FATAL_STOP: {comp_ex2}")
                        break
                    except InsufficientPermissionsError as perm_ex2:
                        fail_count += 1
                        logger.error(f"Error processing {record.get('Фамилия')}: {perm_ex2}")
                        break
                    except Exception as ex2:
                        ex = ex2
                fail_count += 1
                logger.error(f"Error processing {record.get('Фамилия')}: {ex}")
                if args.excel and row_idx is not None:
                    mark_row_completed(args.excel, row_idx, False, str(ex))

            time.sleep(0.4)

        logger.info(f"\n=== Dismissal RPA Batch Complete ===\nTotal: {len(records)}, Success: {success_count}, Failed: {fail_count}")


if __name__ == "__main__":
    main()
