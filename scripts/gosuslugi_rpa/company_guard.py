#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Shared Gosuslugi Corporate Cabinet Safety Guard for Pondera HR RPA Robots.

Provides a two-layer defense so an employee from one legal entity
(e.g. ООО "ПОНДЕРА-ИНДУСТРИ" vs ООО "РХИ" vs any future Pondera entity)
can NEVER be submitted under the wrong Gosuslugi corporate account:

  Layer 1 (Header Check):
    Verifies the active corporate account displayed in the top-right corner
    of Gosuslugi (and blocks if still on the "Войти как" picker screen or
    logged in as "Частное лицо").

  Layer 2 ("Верно" Auto-Filled Company Info Check):
    Right before clicking "Верно" on Gosuslugi's auto-filled employer details
    screen ("Проверьте сведения об организации и руководителе" —
    Наименование / Сокращённое наименование / ОГРН / ИНН / КПП),
    verifies that the auto-filled organization matches the expected legal
    entity. Aborts the ENTIRE batch BEFORE clicking "Верно" if a mismatch
    is detected.
"""

import re
from typing import Any, Dict, List, Optional, Tuple


class WrongCompanyAccountError(Exception):
    """
    Fatal guard error raised when the active Gosuslugi corporate cabinet
    does NOT match the employee's legal entity selected in Pondera HR / 1C.
    Robots must catch this and halt the ENTIRE batch immediately.
    """
    pass


# Canonical known legal entities (plus generic CUSTOM:<core> fallback for ANY future company!)
KNOWN_COMPANIES: List[Dict[str, Any]] = [
    {
        "key": "PONDERA",
        "display": 'ООО "ПОНДЕРА-ИНДУСТРИ"',
        "input_aliases": (
            "ПОНДЕРА ИНДУСТРИ",
            "ПОНДЕРА ИНДАСТРИ",
            "PONDERA INDUSTRY",
            "PONDERA 1C ZUP",
        ),
        # Exact cleaned core aliases (so a future 'ООО "ПОНДЕРА СТРОЙ"' does NOT falsely map to PONDERA)
        "exact_core_aliases": ("ПОНДЕРА", "PONDERA"),
        "dom_tokens": ("ПОНДЕРА ИНДУСТРИ", "ПОНДЕРА ИНДАСТРИ"),
    },
    {
        "key": "RHI",
        "display": 'ООО "РХИ"',
        "input_aliases": (
            "РЕНКОНС ХЭВИ ИНДАСТРИС",
            "RENCONS HEAVY INDUSTRIES",
            "ООО РХИ",
            "РХИ",
            "RHI",
        ),
        "exact_core_aliases": ("РХИ", "RHI"),
        "dom_tokens": ("РЕНКОНС ХЭВИ ИНДАСТРИС", "РЕНКОНС", "ООО РХИ"),
    },
    {
        "key": "MONTEK",
        "display": 'ООО "2А МОНТЕК"',
        "input_aliases": ("2А МОНТЕК", "2A МОНТЕК", "2A MONTEK", "МОНТЕК", "MONTEK"),
        "exact_core_aliases": (),
        "dom_tokens": ("2А МОНТЕК", "2A МОНТЕК", "МОНТЕК"),
    },
    {
        "key": "MES",
        "display": 'ООО "МОНТАЖЭНЕРГОСТРОЙ"',
        "input_aliases": ("МОНТАЖЭНЕРГОСТРОЙ", "MONTAZHENERGOSTROY", "МЭС", "MES"),
        "exact_core_aliases": (),
        "dom_tokens": ("МОНТАЖЭНЕРГОСТРОЙ",),
    },
    {
        "key": "KALKEDON",
        "display": 'ООО "КАЛЬКЕДОН СТРОЙ"',
        "input_aliases": ("КАЛЬКЕДОН СТРОЙ", "КАЛЬКЕДОН", "KALKEDON"),
        "exact_core_aliases": (),
        "dom_tokens": ("КАЛЬКЕДОН",),
    },
]

_LEGAL_FORM_PREFIXES = (
    "ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ",
    "ПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО",
    "НЕПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО",
    "ЗАКРЫТОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО",
    "ОТКРЫТОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО",
    "АКЦИОНЕРНОЕ ОБЩЕСТВО",
    "ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ",
    "ООО",
    "ОАО",
    "ЗАО",
    "ПАО",
    "АО",
    "ИП",
)

_ORG_SCREEN_STRONG_CUES = (
    "ПРОВЕРЬТЕ СВЕДЕНИЯ ОБ ОРГАНИЗАЦ",
    "ПРОВЕРЬТЕ ДАННЫЕ ОРГАНИЗАЦ",
    "СВЕДЕНИЯ ОБ ОРГАНИЗАЦ",
    "ДАННЫЕ ОРГАНИЗАЦ",
    "НАИМЕНОВАНИЕ ОРГАНИЗАЦ",
    "ПОЛНОЕ НАИМЕНОВАНИЕ",
    "СОКРАЩЕННОЕ НАИМЕНОВАНИЕ",
    "НАЗВАНИЕ ОРГАНИЗАЦ",
    "ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ",
    "ОГРН",
    "КПП",
)


def normalize_ru_text(raw: Any) -> str:
    """Uppercases, folds Ё->Е, strips quotes/punctuation into clean single spaces."""
    if not raw:
        return ""
    s = str(raw).upper().replace("Ё", "Е")
    s = re.sub(r'[«»„“”"\'\'`()\[\]{}.,:;!?/\\|—–\-]+', " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _strip_legal_form(norm: str) -> str:
    core = norm
    for prefix in _LEGAL_FORM_PREFIXES:
        core = re.sub(rf"(?:^| ){re.escape(prefix)}(?: |$)", " ", core)
    return re.sub(r"\s+", " ", core).strip() or norm


def _has_token_boundary(norm_text: str, token: str) -> bool:
    """Checks whole-token match in space-normalized text."""
    if not norm_text or not token:
        return False
    tok = normalize_ru_text(token)
    if not tok:
        return False
    return bool(re.search(rf"(?:^| ){re.escape(tok)}(?: |$)", norm_text))


def resolve_company_identity(raw_name: Any) -> Optional[Dict[str, Any]]:
    """
    Resolves a raw company name (e.g. 'ООО "ПОНДЕРА-ИНДУСТРИ"', 'PONDERA', 'ООО "РХИ"',
    or any future legal entity like 'ООО "ПОНДЕРА СТРОЙ"') into a canonical identity dict.
    """
    norm = normalize_ru_text(raw_name)
    if not norm or len(norm) < 2:
        return None
    core = _strip_legal_form(norm)

    for comp in KNOWN_COMPANIES:
        if core in comp.get("exact_core_aliases", ()):
            return {
                "key": comp["key"],
                "display": comp["display"],
                "dom_tokens": comp["dom_tokens"],
                "core": comp["dom_tokens"][0],
            }
        for alias in comp["input_aliases"]:
            alias_norm = normalize_ru_text(alias)
            if len(alias_norm) <= 3:
                if _has_token_boundary(norm, alias_norm):
                    return {
                        "key": comp["key"],
                        "display": comp["display"],
                        "dom_tokens": comp["dom_tokens"],
                        "core": comp["dom_tokens"][0],
                    }
            else:
                if alias_norm in norm:
                    return {
                        "key": comp["key"],
                        "display": comp["display"],
                        "dom_tokens": comp["dom_tokens"],
                        "core": comp["dom_tokens"][0],
                    }

    # Generic fallback for ANY future legal entity (e.g. ООО "ПОНДЕРА СТРОЙ", ООО "АЛЬФА")
    return {
        "key": f"CUSTOM:{core}",
        "display": str(raw_name).strip(),
        "dom_tokens": (core,),
        "core": core,
    }


def detect_known_companies_in_text(raw_text: Any) -> List[Tuple[str, str]]:
    """
    Returns deduplicated list of (key, display) for known companies mentioned in raw_text.
    """
    norm = normalize_ru_text(raw_text)
    if not norm:
        return []
    found: List[Tuple[str, str]] = []
    seen = set()
    for comp in KNOWN_COMPANIES:
        for tok in comp["dom_tokens"]:
            tok_norm = normalize_ru_text(tok)
            if tok_norm and _has_token_boundary(norm, tok_norm):
                if comp["key"] not in seen:
                    seen.add(comp["key"])
                    found.append((comp["key"], comp["display"]))
                break
    return found


def text_matches_expected_company(raw_text: Any, expected_identity: Dict[str, Any]) -> bool:
    """Returns True if raw_text contains the expected organization's distinctive token(s)."""
    norm = normalize_ru_text(raw_text)
    if not norm or not expected_identity:
        return False
    for tok in expected_identity.get("dom_tokens", ()):
        tok_norm = normalize_ru_text(tok)
        if tok_norm and _has_token_boundary(norm, tok_norm):
            return True
    core = normalize_ru_text(expected_identity.get("core", ""))
    if core and len(core) >= 3 and _has_token_boundary(norm, core):
        return True
    return False


def _extract_org_snippet(raw_text: str) -> str:
    """Extracts a human-readable snippet of the organization name found on screen."""
    if not raw_text:
        return ""
    for pat in (
        r'(?:ООО|ОАО|ЗАО|ПАО|АО)\s*[«"„“][^»"“”\n]{2,80}[»"“”]',
        r'Общество с ограниченной ответственностью\s*[«"„“][^»"“”\n]{2,80}[»"“”]',
        r'(?:ООО|ОАО|ЗАО|ПАО|АО)\s+[А-ЯЁA-Z0-9][А-ЯЁA-Z0-9\s\-]{2,60}',
        r'Общество с ограниченной ответственностью\s+[А-ЯЁA-Z0-9][А-ЯЁA-Z0-9\s\-]{2,60}',
    ):
        m = re.search(pat, raw_text, flags=re.IGNORECASE)
        if m:
            return re.sub(r"\s+", " ", m.group(0)).strip()[:100]
    return ""


def resolve_effective_expected_company(
    cfg: Optional[Dict[str, Any]] = None,
    row: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Resolves expected company from config (EXPECTED_COMPANY_NAME) and/or worker row.
    If BOTH are specified and resolve to DIFFERENT companies, immediately raises
    WrongCompanyAccountError so mixed-company batches are blocked even before Gosuslugi.
    """
    cfg_raw = ""
    if isinstance(cfg, dict):
        cfg_raw = str(cfg.get("EXPECTED_COMPANY_NAME") or "").strip()

    row_raw = ""
    if isinstance(row, dict):
        for k in ("Организация", "sourceCompanyLabel", "company_label", "Компания", "Фирма"):
            val = str(row.get(k) or "").strip()
            if val:
                row_raw = val
                break

    cfg_id = resolve_company_identity(cfg_raw) if cfg_raw else None
    row_id = resolve_company_identity(row_raw) if row_raw else None

    if cfg_id and row_id and cfg_id["key"] != row_id["key"]:
        raise WrongCompanyAccountError(
            f'ОСТАНОВКА БЕЗОПАСНОСТИ: В настройках робота выбрана организация {cfg_id["display"]}, '
            f'но сотрудник относится к {row_id["display"]}! '
            f'Проверьте организацию сотрудника перед отправкой.'
        )

    return cfg_id or row_id


def inspect_header_snapshot(
    expected_identity: Dict[str, Any],
    top_right_text: str,
    header_text: str,
    body_text: str,
) -> Tuple[str, str]:
    """
    Pure evaluation helper for Check #1 (Gosuslugi header & org-picker screen).
    Returns (status, detail_message) in {"OK", "INCONCLUSIVE", "MISMATCH"}.
    """
    exp_display = expected_identity["display"]
    exp_key = expected_identity["key"]

    body_norm = normalize_ru_text(body_text)
    header_norm = normalize_ru_text(header_text)
    tr_norm = normalize_ru_text(top_right_text)

    # 1A. Still on the "Войти как" account selection screen
    body_companies = detect_known_companies_in_text(body_text)
    if "ВОЙТИ КАК" in body_norm and ("ЧАСТНОЕ ЛИЦО" in body_norm or len(body_companies) >= 2):
        return (
            "MISMATCH",
            f'ОСТАНОВКА БЕЗОПАСНОСТИ (Экран «Войти как»): В Госуслугах не выбрана организация! '
            f'Нажмите на кабинет {exp_display} в Chrome и запустите робота повторно.',
        )

    # 1B. Check top-right corner first
    tr_known = detect_known_companies_in_text(top_right_text)
    tr_matches_expected = text_matches_expected_company(top_right_text, expected_identity)
    tr_conflicts = [disp for k, disp in tr_known if k != exp_key]
    if tr_conflicts and not tr_matches_expected:
        found_str = ", ".join(tr_conflicts)
        return (
            "MISMATCH",
            f'ОСТАНОВКА БЕЗОПАСНОСТИ (Шапка Госуслуг): В правом верхнем углу Госуслуг открыта организация '
            f'{found_str}, а отправляемые сотрудники относятся к {exp_display}! '
            f'Переключите кабинет в Госуслугах на {exp_display} и повторите запуск.',
        )

    if tr_matches_expected:
        return ("OK", f'Правый верхний угол Госуслуг подтверждён: {exp_display}')

    # 1C. Check full header bar
    hdr_known = detect_known_companies_in_text(header_text)
    hdr_matches_expected = text_matches_expected_company(header_text, expected_identity)
    hdr_conflicts = [disp for k, disp in hdr_known if k != exp_key]
    if hdr_conflicts and not hdr_matches_expected:
        found_str = ", ".join(hdr_conflicts)
        return (
            "MISMATCH",
            f'ОСТАНОВКА БЕЗОПАСНОСТИ (Шапка Госуслуг): В Госуслугах активна организация '
            f'{found_str}, а отправляемые сотрудники относятся к {exp_display}! '
            f'Переключите кабинет в Госуслугах на {exp_display} и повторите запуск.',
        )

    if hdr_matches_expected:
        return ("OK", f'Шапка Госуслуг подтверждена: {exp_display}')

    # 1D. Logged in as Private Person ("Частное лицо") in header
    if "ЧАСТНОЕ ЛИЦО" in tr_norm or "ЧАСТНОЕ ЛИЦО" in header_norm:
        return (
            "MISMATCH",
            f'ОСТАНОВКА БЕЗОПАСНОСТИ (Шапка Госуслуг): Вы вошли как «Частное лицо», '
            f'а требуется кабинет юридического лица {exp_display}! '
            f'Переключите профиль в Госуслугах на {exp_display}.',
        )

    # 1E. Another unrecognized legal entity (ООО / АО / ЗАО / ПАО) visible in top-right corner
    tr_snippet = _extract_org_snippet(top_right_text)
    if tr_snippet and not text_matches_expected_company(tr_snippet, expected_identity):
        return (
            "MISMATCH",
            f'ОСТАНОВКА БЕЗОПАСНОСТИ (Шапка Госуслуг): В правом верхнем углу открыта другая организация '
            f'({tr_snippet}), а ожидается {exp_display}! '
            f'Переключите кабинет Госуслуг на {exp_display}.',
        )

    return ("INCONCLUSIVE", "Название организации в шапке не отображается — будет проверено на экране «Верно».")


def inspect_verno_snapshot(
    expected_identity: Dict[str, Any],
    form_text: str,
) -> Tuple[str, str]:
    """
    Pure evaluation helper for Check #2 ("Проверьте сведения об организации и руководителе" -> "Верно").
    Returns (status, detail_message) in {"OK", "NOT_ORG_SCREEN", "MISMATCH"}.
    """
    exp_display = expected_identity["display"]
    exp_key = expected_identity["key"]

    norm = normalize_ru_text(form_text)
    if not norm:
        return ("NOT_ORG_SCREEN", "Пустой экран")

    # 2A. Immediate block if ANY conflicting known company appears in the form body
    known_in_form = detect_known_companies_in_text(form_text)
    matches_expected = text_matches_expected_company(form_text, expected_identity)
    conflicts = [disp for k, disp in known_in_form if k != exp_key]
    if conflicts and not matches_expected:
        found_str = ", ".join(conflicts)
        return (
            "MISMATCH",
            f'ОСТАНОВКА БЕЗОПАСНОСТИ (Экран «Верно»): Госуслуги автозаполнили данные организации '
            f'{found_str}, а выбранные сотрудники относятся к {exp_display}! '
            f'Кнопка «Верно» НЕ нажата — подача заблокирована. Переключите кабинет на {exp_display}.',
        )

    # 2B. Determine whether this "Верно" screen displays organization details
    has_strong_cue = any(cue in norm for cue in _ORG_SCREEN_STRONG_CUES)
    has_org_snippet = bool(_extract_org_snippet(form_text))
    is_org_screen = has_strong_cue or has_org_snippet

    if matches_expected and is_org_screen:
        return ("OK", f'Экран «Верно» подтверждён: автозаполнена организация {exp_display}')

    if is_org_screen and not matches_expected:
        detected = _extract_org_snippet(form_text) or "неизвестная организация"
        return (
            "MISMATCH",
            f'ОСТАНОВКА БЕЗОПАСНОСТИ (Экран «Верно»): Автозаполненные данные организации ({detected}) '
            f'НЕ совпадают с выбранной компанией {exp_display}! '
            f'Кнопка «Верно» НЕ нажата — подача заблокирована.',
        )

    if matches_expected:
        return ("OK", f'На экране «Верно» подтверждена организация {exp_display}')

    return ("NOT_ORG_SCREEN", "Экран «Верно» не содержит реквизитов организации (например, телефон/email/представитель).")


def _read_page_regions(page: Any) -> Dict[str, str]:
    """Reads top-right header, full header, form body (below header), and full body from Playwright Page."""
    try:
        data = page.evaluate(
            """() => {
                const vw = window.innerWidth || 1280;
                const headerParts = [];
                const topRightParts = [];
                const formParts = [];

                const isVisible = (el) => {
                    if (!el) return false;
                    const style = window.getComputedStyle(el);
                    if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
                    const rect = el.getBoundingClientRect();
                    return rect.width > 1 && rect.height > 1;
                };

                const headerSelectors = 'header, [role="banner"], [class*="header"], [class*="profile"], [class*="cabinet"], [class*="org"], [class*="lk-"], a, button, span, div';
                const seenHeader = new Set();
                for (const el of document.querySelectorAll(headerSelectors)) {
                    const rect = el.getBoundingClientRect();
                    if (rect.top < -5 || rect.top > 150 || rect.height <= 0 || rect.width <= 0) continue;
                    if (rect.height > 160) continue;
                    if (!isVisible(el)) continue;
                    const txt = (el.innerText || '').trim();
                    if (!txt || txt.length > 220) continue;
                    if (seenHeader.has(txt)) continue;
                    seenHeader.add(txt);
                    headerParts.push(txt);
                    if (rect.left >= vw * 0.40) {
                        topRightParts.push(txt);
                    }
                }

                const mainEl = document.querySelector('main, [role="main"], form, .form-container, .portal-form, epgu-constructor-screen');
                if (mainEl && isVisible(mainEl)) {
                    formParts.push((mainEl.innerText || '').trim());
                } else {
                    const bodyCloneText = (document.body && document.body.innerText) ? document.body.innerText : '';
                    formParts.push(bodyCloneText);
                }

                const inputRoot = mainEl || document.body;
                if (inputRoot) {
                    for (const inp of inputRoot.querySelectorAll('input, textarea')) {
                        if (!isVisible(inp)) continue;
                        const rect = inp.getBoundingClientRect();
                        if (rect.top < 120) continue;
                        const val = (inp.value || '').trim();
                        if (val && val.length >= 3 && val.length <= 250) {
                            formParts.push(val);
                        }
                    }
                }

                const bodyText = (document.body && document.body.innerText) ? document.body.innerText.slice(0, 5000) : '';
                return {
                    topRight: topRightParts.join(' | ').slice(0, 2000),
                    header: headerParts.join(' | ').slice(0, 3000),
                    form: formParts.join('\\n').slice(0, 6000),
                    body: bodyText,
                };
            }"""
        )
        if isinstance(data, dict):
            return {
                "topRight": str(data.get("topRight") or ""),
                "header": str(data.get("header") or ""),
                "form": str(data.get("form") or ""),
                "body": str(data.get("body") or ""),
            }
    except Exception:
        pass

    fallback = ""
    try:
        fallback = page.inner_text("body")[:5000]
    except Exception:
        fallback = ""
    return {"topRight": "", "header": "", "form": fallback, "body": fallback}


def verify_gosuslugi_header_company(
    page: Any,
    cfg: Optional[Dict[str, Any]] = None,
    row: Optional[Dict[str, Any]] = None,
    logger: Any = None,
) -> bool:
    """
    Check #1: Verifies active Gosuslugi corporate account in top-right header
    (and blocks 'Войти как' / 'Частное лицо'). Raises WrongCompanyAccountError on mismatch.
    """
    expected = resolve_effective_expected_company(cfg, row)
    if not expected:
        return False

    snap = _read_page_regions(page)
    status, msg = inspect_header_snapshot(
        expected_identity=expected,
        top_right_text=snap["topRight"],
        header_text=snap["header"],
        body_text=snap["body"],
    )

    if status == "MISMATCH":
        if logger:
            logger.error(f"⛔ [COMPANY_GUARD] {msg}")
        raise WrongCompanyAccountError(msg)

    if status == "OK":
        if logger:
            logger.info(f"🛡️ [COMPANY_GUARD] ✅ Проверка #1 (шапка Госуслуг): {msg}")
        return True

    if logger:
        logger.info(f"🛡️ [COMPANY_GUARD] ℹ️ Проверка #1: {msg}")
    return False


def verify_verno_screen_company(
    page: Any,
    cfg: Optional[Dict[str, Any]] = None,
    row: Optional[Dict[str, Any]] = None,
    logger: Any = None,
) -> bool:
    """
    Check #2: Runs right BEFORE clicking "Верно" on Gosuslugi's auto-filled
    organization details screen ("Проверьте сведения об организации и руководителе").
    Raises WrongCompanyAccountError BEFORE clicking "Верно" if organization mismatches.
    """
    expected = resolve_effective_expected_company(cfg, row)
    if not expected:
        return False

    snap = _read_page_regions(page)
    hdr_status, hdr_msg = inspect_header_snapshot(
        expected_identity=expected,
        top_right_text=snap["topRight"],
        header_text=snap["header"],
        body_text=snap["body"],
    )
    if hdr_status == "MISMATCH":
        if logger:
            logger.error(f"⛔ [COMPANY_GUARD] {hdr_msg}")
        raise WrongCompanyAccountError(hdr_msg)

    status, msg = inspect_verno_snapshot(
        expected_identity=expected,
        form_text=snap["form"] or snap["body"],
    )

    if status == "MISMATCH":
        if logger:
            logger.error(f"⛔ [COMPANY_GUARD] {msg}")
        raise WrongCompanyAccountError(msg)

    if status == "OK":
        if logger:
            logger.info(f"🛡️ [COMPANY_GUARD] ✅ Проверка #2 (экран «Верно»): {msg}")
        return True

    if logger:
        logger.debug(f"[COMPANY_GUARD] {msg}")
    return False
