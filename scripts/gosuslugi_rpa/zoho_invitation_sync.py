#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Pondera HR — Zoho Mail IMAP Sync & Russian MVD Electronic Invitation PDF Parser
Connects to Zoho IMAP (imappro.zoho.com:993 / imap.zoho.com:993), finds MVD invitation emails
('Одобрено ваше ходатайство ... о выдаче приглашения на въезд в РФ'), extracts PDF attachments,
parses all structured fields from the MVD Electronic Invitation PDF (including ToUnicode CMap
FlateDecode streams), and returns JSON to the Next.js API.
"""

import sys
import json
import imaplib
import poplib
import email
from email.header import decode_header
from email.utils import parsedate_to_datetime
import base64
import zlib
import re
import html
import subprocess
import tempfile
import os

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")


def decode_mime_str(val: str) -> str:
    if not val:
        return ""
    parts = decode_header(val)
    out = []
    for content, enc in parts:
        if isinstance(content, bytes):
            charset = enc or "utf-8"
            try:
                out.append(content.decode(charset, errors="replace"))
            except LookupError:
                out.append(content.decode("utf-8", errors="replace"))
        else:
            out.append(str(content))
    return "".join(out).strip()


def html_to_visible_text(raw_html: str) -> str:
    if not raw_html:
        return ""
    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<br\s*/?>", "\n", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"</(p|div|tr|li|h[1-6]|td)>", "\n", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = html.unescape(cleaned)
    lines = [re.sub(r"[ \t\xa0]+", " ", ln).strip() for ln in cleaned.splitlines()]
    return "\n".join(ln for ln in lines if ln)


def extract_pdf_text_multi_strategy(pdf_bytes: bytes) -> str:
    """
    Extracts Unicode text from a Russian MVD Invitation PDF using:
    1) pypdf / PyPDF2 / fitz (PyMuPDF) if installed
    2) pdftotext CLI (poppler-utils) if installed
    3) Built-in pure-Python PDF FlateDecode + ToUnicode CMap parser (zero external dependencies)
    """
    texts = []

    # Strategy 1: pypdf / PyPDF2
    for mod_name in ("pypdf", "PyPDF2"):
        try:
            mod = __import__(mod_name)
            import io
            reader = mod.PdfReader(io.BytesIO(pdf_bytes))
            page_texts = []
            for p in reader.pages:
                t = p.extract_text() or ""
                if t.strip():
                    page_texts.append(t)
            joined = "\n".join(page_texts).strip()
            if joined:
                texts.append(joined)
                break
        except Exception:
            pass

    # Strategy 2: PyMuPDF (fitz)
    if not texts:
        try:
            import fitz  # type: ignore
            doc = fitz.open(stream=pdf_bytes, filetype="pdf")
            page_texts = [page.get_text("text") for page in doc]
            joined = "\n".join(page_texts).strip()
            if joined:
                texts.append(joined)
        except Exception:
            pass

    # Strategy 3: pdftotext CLI
    if not texts:
        try:
            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tf:
                tf.write(pdf_bytes)
                temp_pdf_path = tf.name
            try:
                res = subprocess.run(
                    ["pdftotext", "-layout", "-enc", "UTF-8", temp_pdf_path, "-"],
                    capture_output=True,
                    timeout=10,
                )
                if res.returncode == 0 and res.stdout:
                    decoded = res.stdout.decode("utf-8", errors="replace").strip()
                    if decoded:
                        texts.append(decoded)
            finally:
                try:
                    os.remove(temp_pdf_path)
                except Exception:
                    pass
        except Exception:
            pass

    # Strategy 4: Pure-Python PDF FlateDecode + ToUnicode CMap parser (only needed if Strategies 1-3 found < 120 chars)
    if not texts or len(texts[0]) < 120:
        try:
            pure_text = extract_pdf_text_pure_python(pdf_bytes)
            if pure_text.strip():
                texts.append(pure_text.strip())
        except Exception:
            pass

    return "\n\n".join(texts).strip()


def extract_pdf_text_pure_python(pdf_bytes: bytes) -> str:
    """
    Decompresses all FlateDecode streams in a PDF, builds font ToUnicode mappings
    (beginbfchar / beginbfrange), and decodes all text operators (Tj, TJ, ').
    Works reliably on Russian MVD / Gosuslugi PDFs without any third-party libraries.
    """
    decompressed_streams = []
    for m in re.finditer(rb"stream[\r\n]+([\s\S]*?)[\r\n]+endstream", pdf_bytes):
        raw_stream = m.group(1)
        for wbits in (zlib.MAX_WBITS, -zlib.MAX_WBITS):
            try:
                dec = zlib.decompress(raw_stream, wbits)
                decompressed_streams.append(dec)
                break
            except Exception:
                pass

    # 1. Collect all ToUnicode CMap mappings across streams
    # Note: A PDF may have multiple fonts; we store both 2-byte (4 hex chars) and 1-byte (2 hex chars) maps
    cmap_list = []
    content_streams = []

    for dec in decompressed_streams:
        text_latin = dec.decode("latin1", errors="replace")
        if "beginbfchar" in text_latin or "beginbfrange" in text_latin:
            cmap = {}
            # Parse beginbfchar ... endbfchar
            for block in re.findall(r"beginbfchar([\s\S]*?)endbfchar", text_latin):
                for src_hex, dst_hex in re.findall(r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", block):
                    code = int(src_hex, 16)
                    # dst_hex can be 4 hex chars (1 UTF-16BE char) or multiple
                    chars = []
                    for i in range(0, len(dst_hex), 4):
                        chunk = dst_hex[i : i + 4]
                        if len(chunk) == 4:
                            chars.append(chr(int(chunk, 16)))
                    if chars:
                        cmap[(len(src_hex), code)] = "".join(chars)

            # Parse beginbfrange ... endbfrange
            for block in re.findall(r"beginbfrange([\s\S]*?)endbfrange", text_latin):
                for line in block.splitlines():
                    m_rng = re.search(
                        r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", line
                    )
                    if m_rng:
                        start_h, end_h, dst_h = m_rng.group(1), m_rng.group(2), m_rng.group(3)
                        start_c = int(start_h, 16)
                        end_c = int(end_h, 16)
                        base_u = int(dst_h, 16)
                        hlen = len(start_h)
                        for offset in range(max(0, min(512, end_c - start_c + 1))):
                            cmap[(hlen, start_c + offset)] = chr(base_u + offset)
                    else:
                        m_arr = re.search(
                            r"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]", line
                        )
                        if m_arr:
                            start_h = m_arr.group(1)
                            start_c = int(start_h, 16)
                            hlen = len(start_h)
                            targets = re.findall(r"<([0-9A-Fa-f]+)>", m_arr.group(3))
                            for idx, th in enumerate(targets):
                                cmap[(hlen, start_c + idx)] = chr(int(th[:4], 16))
            if cmap:
                cmap_list.append(cmap)
        elif "BT" in text_latin and ("Tj" in text_latin or "TJ" in text_latin):
            content_streams.append(text_latin)

    # Merge cmaps (preserving first seen or overriding cleanly)
    merged_cmap = {}
    for cm in cmap_list:
        merged_cmap.update(cm)

    def decode_hex_token(hex_str: str) -> str:
        clean_h = re.sub(r"\s+", "", hex_str)
        if not clean_h:
            return ""
        # Try 4-hex-digit (2-byte CID) first if 4-len keys exist in merged_cmap
        has_4 = any(k[0] == 4 for k in merged_cmap.keys())
        if has_4 and len(clean_h) % 4 == 0:
            out = []
            for i in range(0, len(clean_h), 4):
                code = int(clean_h[i : i + 4], 16)
                if (4, code) in merged_cmap:
                    out.append(merged_cmap[(4, code)])
                elif 32 <= code <= 126 or 0x0400 <= code <= 0x04FF:
                    out.append(chr(code))
            if out:
                return "".join(out)
        # Fallback to 2-hex-digit (1-byte)
        out = []
        for i in range(0, len(clean_h), 2):
            code = int(clean_h[i : i + 2], 16)
            if (2, code) in merged_cmap:
                out.append(merged_cmap[(2, code)])
            elif 32 <= code <= 126:
                out.append(chr(code))
        return "".join(out)

    def unescape_pdf_literal(lit: str) -> bytes:
        out = bytearray()
        i = 0
        n = len(lit)
        while i < n:
            ch = lit[i]
            if ch == "\\" and i + 1 < n:
                nxt = lit[i + 1]
                if nxt in "01234567":
                    oct_digits = lit[i + 1 : i + 4]
                    m_oct = re.match(r"^[0-7]{1,3}", oct_digits)
                    if m_oct:
                        ov = m_oct.group(0)
                        out.append(int(ov, 8) & 0xFF)
                        i += 1 + len(ov)
                        continue
                elif nxt == "n":
                    out.append(10)
                elif nxt == "r":
                    out.append(13)
                elif nxt == "t":
                    out.append(9)
                else:
                    out.append(ord(nxt) & 0xFF)
                i += 2
            else:
                out.append(ord(ch) & 0xFF)
                i += 1
        return bytes(out)

    def decode_literal_token(lit: str) -> str:
        raw_b = unescape_pdf_literal(lit)
        if not raw_b:
            return ""
        # Check if 2-byte big-endian CID matches merged_cmap
        has_4 = any(k[0] == 4 for k in merged_cmap.keys())
        if has_4 and len(raw_b) % 2 == 0:
            out = []
            matched = 0
            for i in range(0, len(raw_b), 2):
                code = (raw_b[i] << 8) | raw_b[i + 1]
                if (4, code) in merged_cmap:
                    out.append(merged_cmap[(4, code)])
                    matched += 1
                elif 32 <= code <= 126 or 0x0400 <= code <= 0x04FF:
                    out.append(chr(code))
            if matched > 0:
                return "".join(out)
        # Check 1-byte CID in merged_cmap
        has_2 = any(k[0] == 2 for k in merged_cmap.keys())
        if has_2:
            out = []
            matched = 0
            for b in raw_b:
                if (2, b) in merged_cmap:
                    out.append(merged_cmap[(2, b)])
                    matched += 1
                elif 32 <= b <= 126:
                    out.append(chr(b))
            if matched > 0:
                return "".join(out)
        # Fallback CP1251 or UTF-8
        try:
            return raw_b.decode("utf-8")
        except Exception:
            return raw_b.decode("cp1251", errors="replace")

    lines_out = []
    for cs in content_streams:
        for bt_block in re.findall(r"BT([\s\S]*?)ET", cs):
            parts = []
            for tok in re.finditer(r"<([0-9A-Fa-f\s]+)>|\(((?:\\.|[^\\()])*)\)", bt_block):
                if tok.group(1) is not None:
                    s = decode_hex_token(tok.group(1))
                else:
                    s = decode_literal_token(tok.group(2))
                if s:
                    parts.append(s)
            line_str = "".join(parts).strip()
            if line_str:
                lines_out.append(line_str)

    return "\n".join(lines_out)


def parse_mvd_invitation_fields(raw_text: str, email_subject: str = "", email_body: str = "") -> dict:
    """
    Parses all structured fields from the Russian MVD Electronic Invitation PDF text
    and accompanying forwarding email text.
    """
    combined = f"{raw_text}\n{email_subject}\n{email_body}"
    norm_text = re.sub(r"[ \t\xa0]+", " ", raw_text)

    # 1. Petition No (Ходатайство, e.g. 2Y8860086) & Petition Date (e.g. 08.10.2026)
    petition_no = ""
    petition_date = ""
    for m_pet in re.finditer(
        r"ходатайств[уао](?:\s*№\s*|\s+)([0-9A-ZА-Я]{6,14})(?:\s+от\s+(\d{2}\.\d{2}\.\d{4}))?",
        f"{email_body}\n{email_subject}",
        re.IGNORECASE,
    ):
        if not petition_no:
            petition_no = m_pet.group(1).strip().upper()
        if m_pet.group(2) and not petition_date:
            petition_date = m_pet.group(2).strip()

    # 2. Invitation Number (Номер приглашения, e.g. 7726002Y8860086)
    invitation_no = ""
    m_inv = re.search(
        r"(?:Invitation\s+number|Номер\s+приглашения)[\s\S]{0,80}?\b(\d{4,7}[0-9A-ZА-Я]{6,12})\b",
        norm_text,
        re.IGNORECASE,
    )
    if m_inv:
        invitation_no = m_inv.group(1).strip().upper()
    if not invitation_no:
        m_inv2 = re.search(r"\b(\d{6}[0-9A-ZА-Я]{7,10})\b", norm_text)
        if m_inv2:
            invitation_no = m_inv2.group(1).strip().upper()
    if not invitation_no and petition_no:
        m_inv3 = re.search(r"\b(\d{4,7}" + re.escape(petition_no) + r")\b", combined, re.IGNORECASE)
        if m_inv3:
            invitation_no = m_inv3.group(1).strip().upper()
        else:
            invitation_no = petition_no

    if not petition_no and len(invitation_no) > 9:
        petition_no = invitation_no[-9:]

    # 3. Issuing Authority (Орган, оформивший приглашение)
    issuing_authority = ""
    m_auth = re.search(
        r"(\d{3}-\d{3}\s+ОТДЕЛ\s+ОФОРМЛЕНИЯ\s+ВИЗ[\s\S]{0,120}?)(?:Дата\s+и\s+место|Date\s+and\s+place|\n\n)",
        norm_text,
        re.IGNORECASE,
    )
    if m_auth:
        issuing_authority = re.sub(r"\s+", " ", m_auth.group(1)).strip()
    elif "ОТДЕЛ ОФОРМЛЕНИЯ ВИЗ" in email_body.upper():
        m_auth_em = re.search(
            r"(ОТДЕЛ\s+ОФОРМЛЕНИЯ\s+ВИЗ[^\n.,]+)", email_body, re.IGNORECASE
        )
        if m_auth_em:
            issuing_authority = re.sub(r"\s+", " ", m_auth_em.group(1)).strip()

    # 4. Date of Birth & Place of Birth (01.01.2000, РЕСПУБЛИКА ИНДИЯ, ДЖАУНПУР УТТАР ПРАДЕШ)
    birth_date = ""
    birth_place_ru = ""
    m_dob_place = re.search(
        r"(\d{2}\.\d{2}\.(?:19\d{2}|20\d{2}))\s*,\s*([А-ЯЁA-Z0-9\s,.\-/]+?)(?=\s+(?:Пол|Sex|МУЖ|ЖЕН|Гражданство|Nationality)\b|\n)",
        norm_text,
    )
    if m_dob_place:
        birth_date = m_dob_place.group(1).strip()
        birth_place_ru = re.sub(r"\s+", " ", m_dob_place.group(2)).strip(" ,.-")

    # 5. Gender (Пол / Sex: МУЖ or ЖЕН)
    gender_ru = ""
    m_sex = re.search(r"\b(МУЖ|ЖЕН)\b", norm_text)
    if m_sex:
        gender_ru = m_sex.group(1).strip()

    # 6. Nationality (Гражданство / Nationality: ИНДИЯ)
    nationality_ru = ""
    m_nat = re.search(
        r"(?:Гражданство|Nationality)\s+([А-ЯЁA-Z\s\-]+?)(?=\s+(?:Документ|Passport|Номер|Number)\b|\n)",
        norm_text,
        re.IGNORECASE,
    )
    if m_nat:
        cand_nat = re.sub(r"\s+", " ", m_nat.group(1)).strip()
        # Strip English label if stuck together
        cand_nat = re.sub(r"^(?:Nationality|Гражданство)\s*", "", cand_nat, flags=re.IGNORECASE).strip()
        if cand_nat:
            nationality_ru = cand_nat
    if not nationality_ru and "ИНДИЯ" in birth_place_ru:
        nationality_ru = "ИНДИЯ"
    elif not nationality_ru and "ТУРЦИЯ" in birth_place_ru:
        nationality_ru = "ТУРЦИЯ"

    # 7. Masked Passport Number (*****410) & Last 3 digits (410)
    passport_masked = ""
    passport_last3 = ""
    m_pass = re.search(r"(\*{2,}[0-9A-ZА-Я]{2,5})", norm_text)
    if m_pass:
        passport_masked = m_pass.group(1).strip()
        m_l3 = re.search(r"([0-9A-ZА-Я]{3,4})$", passport_masked)
        if m_l3:
            passport_last3 = m_l3.group(1)

    # 8. All unique dates in the document in positional order:
    #   [0] Date of birth (e.g. 01.01.2000)
    #   [1] Passport Date of issue (e.g. 12.10.2020)
    #   [2] Entry from (e.g. 27.10.2026)
    #   [3] Stay until (e.g. 24.01.2027)
    all_pdf_dates = re.findall(r"\b(\d{2}\.\d{2}\.(?:19\d{2}|20\d{2}))\b", norm_text)
    unique_dates = list(dict.fromkeys(all_pdf_dates))
    if not birth_date and len(unique_dates) >= 1:
        birth_date = unique_dates[0]

    remaining_dates = [d for d in unique_dates if d != birth_date]
    passport_issue_date = remaining_dates[0] if len(remaining_dates) >= 1 else ""
    entry_from = remaining_dates[1] if len(remaining_dates) >= 2 else ""
    stay_until = remaining_dates[2] if len(remaining_dates) >= 3 else ""

    # 9. Duration days (На срок (дней), e.g. 90 or 641) - standalone integer not adjacent to dots
    duration_days = ""
    if stay_until:
        m_after_until = re.search(
            re.escape(stay_until) + r"[\s\S]{0,120}?(?<![.\d-])(\d{1,4})(?![.\d-])",
            norm_text,
        )
        if m_after_until:
            duration_days = m_after_until.group(1)
    if not duration_days:
        m_dur = re.search(
            r"(?:\(days[)f]?|\(дней[)f]?)[\s\S]{0,60}?(?<![.\d-])(\d{1,4})(?![.\d-])",
            norm_text,
            re.IGNORECASE,
        )
        if m_dur:
            duration_days = m_dur.group(1)

    # 10. Visa Category & Multiplicity
    visa_category = ""
    if "ОБЫКНОВЕННАЯ РАБОЧАЯ" in norm_text.upper():
        visa_category = "ОБЫКНОВЕННАЯ РАБОЧАЯ [ОР]"
    visa_multiplicity = ""
    if "ОДНОКРАТНАЯ" in norm_text.upper():
        visa_multiplicity = "ОДНОКРАТНАЯ [О]"
    elif "МНОГОКРАТНАЯ" in norm_text.upper():
        visa_multiplicity = "МНОГОКРАТНАЯ [М]"
    elif "ДВУКРАТНАЯ" in norm_text.upper():
        visa_multiplicity = "ДВУКРАТНАЯ [Д]"

    # 11. Place of visa issuance (Место получения визы: ИНДИЯ, НЬЮ-ДЕЛИ / ТУРЦИЯ, СТАМБУЛ)
    visa_issuance_place = ""
    m_vplace = re.search(
        r"(?:Place\s+of\s+visa\s+issuance|Место\s+получения\s+визы)([\s\S]{1,120}?)(?=\s*(?:Цель\s+поездки|Purpose\s+of\s+entry)\b)",
        norm_text,
        re.IGNORECASE,
    )
    if m_vplace:
        vp = m_vplace.group(1)
        vp = re.sub(r"(?:Place\s+of\s+visa\s+issuance|Место\s+получения\s+визы)", ",", vp, flags=re.IGNORECASE)
        vp_parts = [re.sub(r"\s+", " ", p).strip(" ,-") for p in re.split(r"[\n,]+", vp)]
        vp_parts = [p for p in vp_parts if p and not re.search(r"[a-zA-Z]", p)]
        visa_issuance_place = ", ".join(dict.fromkeys(vp_parts))

    # 12. Purpose of entry (Цель поездки: ТРУДОВАЯ ДЕЯТЕЛЬНОСТЬ / СОПРОВОЖДАЮЩИЙ ЧЛЕН СЕМЬИ)
    purpose_of_entry = ""
    if "СОПРОВОЖДАЮЩИЙ ЧЛЕН СЕМЬИ" in norm_text.upper():
        purpose_of_entry = "СОПРОВОЖДАЮЩИЙ ЧЛЕН СЕМЬИ"
    elif "ТРУДОВАЯ ДЕЯТЕЛЬНОСТЬ" in norm_text.upper():
        purpose_of_entry = "ТРУДОВАЯ ДЕЯТЕЛЬНОСТЬ"
    else:
        m_purp = re.search(
            r"(?:Purpose\s+of\s+entry|Цель\s+поездки)\s*([А-ЯЁ\s\-]+?)(?=\s*(?:Приглашающая|Invited\s+by)\b)",
            norm_text,
            re.IGNORECASE,
        )
        if m_purp:
            purpose_of_entry = re.sub(r"\s+", " ", m_purp.group(1)).strip()

    return {
        "invitation_no": invitation_no,
        "petition_no": petition_no,
        "petition_date": petition_date,
        "issuing_authority": issuing_authority,
        "birth_date": birth_date,
        "birth_place_ru": birth_place_ru,
        "gender_ru": gender_ru,
        "nationality_ru": nationality_ru,
        "passport_masked": passport_masked,
        "passport_last3": passport_last3,
        "passport_issue_date": passport_issue_date,
        "visa_category": visa_category,
        "visa_multiplicity": visa_multiplicity,
        "entry_from": entry_from,
        "stay_until": stay_until,
        "duration_days": duration_days,
        "visa_issuance_place": visa_issuance_place,
        "purpose_of_entry": purpose_of_entry,
        "extracted_text": raw_text[:4000],
    }


def connect_zoho_imap(primary_host: str, port: int, email_addr: str, password: str):
    hosts_to_try = []
    for h in [primary_host, "imappro.zoho.com", "imap.zoho.com", "imappro.zoho.eu", "imap.zoho.eu"]:
        if h and h not in hosts_to_try:
            hosts_to_try.append(h)

    primary_err = ""
    for h in hosts_to_try:
        try:
            conn = imaplib.IMAP4_SSL(h, port, timeout=20)
            conn.login(email_addr, password)
            return conn, h, ""
        except Exception as e:
            if not primary_err:
                primary_err = f"{h}: {e}"
    return None, "", primary_err


def process_raw_email_bytes(raw_email: bytes, fallback_id: str, items: list):
    msg = email.message_from_bytes(raw_email)
    subject = decode_mime_str(msg.get("Subject", ""))
    sender = decode_mime_str(msg.get("From", ""))
    msg_id_hdr = str(msg.get("Message-ID") or "").strip()
    date_hdr = str(msg.get("Date") or "").strip()

    email_received_iso = ""
    email_received_display = ""
    if date_hdr:
        try:
            from datetime import timezone, timedelta
            dt = parsedate_to_datetime(date_hdr)
            if dt.tzinfo is not None:
                dt = dt.astimezone(timezone(timedelta(hours=3)))
            email_received_iso = dt.strftime("%Y-%m-%d")
            email_received_display = dt.strftime("%d.%m.%Y %H:%M")
        except Exception:
            email_received_display = date_hdr[:25]

    plain_parts = []
    html_parts = []
    pdf_attachments = []

    if msg.is_multipart():
        for part in msg.walk():
            ctype = (part.get_content_type() or "").lower()
            fname = decode_mime_str(part.get_filename() or "")
            disp = str(part.get("Content-Disposition") or "").lower()
            if (
                ctype == "application/pdf"
                or fname.lower().endswith(".pdf")
                or (
                    ctype in ("application/octet-stream", "binary/octet-stream")
                    and ("attachment" in disp or fname)
                )
            ):
                pdf_bytes = part.get_payload(decode=True)
                if pdf_bytes and (
                    ctype == "application/pdf"
                    or fname.lower().endswith(".pdf")
                    or pdf_bytes[:5] == b"%PDF-"
                ):
                    pdf_attachments.append((fname or "Invitation.pdf", pdf_bytes))
            elif ctype == "text/plain" and not fname:
                b = part.get_payload(decode=True)
                if b:
                    ch = part.get_content_charset() or "utf-8"
                    plain_parts.append(b.decode(ch, errors="replace"))
            elif ctype == "text/html" and not fname:
                b = part.get_payload(decode=True)
                if b:
                    ch = part.get_content_charset() or "utf-8"
                    html_parts.append(b.decode(ch, errors="replace"))
    else:
        b = msg.get_payload(decode=True)
        if b:
            ch = msg.get_content_charset() or "utf-8"
            plain_parts.append(b.decode(ch, errors="replace"))

    body_text = "\n".join(plain_parts).strip()
    if not body_text and html_parts:
        body_text = html_to_visible_text("\n".join(html_parts))

    combined_check = f"{subject}\n{sender}\n{body_text}".lower()
    is_invitation_mail = (
        "ходатайств" in combined_check
        or "приглашен" in combined_check
        or "invitation@pondera.ru" in combined_check
        or "srv_pvm_invitation@mvd.ru" in combined_check
        or "@mvd.ru" in combined_check
        or "davetiye" in combined_check
        or "invitation" in combined_check
    )
    if not pdf_attachments:
        return

    for orig_fname, pdf_bytes in pdf_attachments:
        extracted_text = extract_pdf_text_multi_strategy(pdf_bytes)
        pdf_low = (extracted_text or "").lower()
        is_mvd_pdf = (
            "приглашение на въезд" in pdf_low
            or "invitation number" in pdf_low
            or "номер приглашения" in pdf_low
            or "ходатайств" in pdf_low
        )
        if not is_invitation_mail and not is_mvd_pdf:
            continue
        parsed_fields = parse_mvd_invitation_fields(extracted_text, subject, body_text)
        items.append(
            {
                "message_id": msg_id_hdr or fallback_id,
                "subject": subject,
                "sender": sender,
                "email_received_iso": email_received_iso,
                "email_received_display": email_received_display,
                "original_filename": orig_fname,
                "pdf_size_bytes": len(pdf_bytes),
                "pdf_base64": base64.b64encode(pdf_bytes).decode("ascii"),
                "fields": parsed_fields,
            }
        )


def try_pop3_fallback(email_addr: str, password: str, max_messages: int):
    for pop_host in ("poppro.zoho.com", "pop.zoho.com"):
        try:
            pop = poplib.POP3_SSL(pop_host, 995, timeout=20)
            pop.user(email_addr)
            pop.pass_(password)
            num_messages = len(pop.list()[1])
            start_idx = max(1, num_messages - max_messages + 1)
            items = []
            scanned = 0
            for i in range(num_messages, start_idx - 1, -1):
                scanned += 1
                resp, lines, octets = pop.retr(i)
                raw_email = b"\r\n".join(lines)
                process_raw_email_bytes(raw_email, f"pop3-{i}", items)
            pop.quit()
            return {
                "success": True,
                "connected_host": f"{pop_host}:995 (POP3)",
                "scanned_emails": scanned,
                "found_invitations": len(items),
                "items": items,
            }
        except Exception:
            pass
    return None


def extract_petition_no_from_subject(subject: str) -> str:
    if not subject:
        return ""
    m = re.search(r"ходатайств[уао](?:\s*№\s*|\s+)([0-9A-ZА-Я]{6,14})", subject, re.IGNORECASE)
    return m.group(1).strip().upper() if m else ""


def is_candidate_invitation_header(subject: str, sender: str) -> bool:
    subj_low = (subject or "").lower()
    sndr_low = (sender or "").lower()
    # Exclude automated Pondera HR/İK outbound summary & alert reports (often CC'd to ikbildirim@pondera.ru)
    is_pondera_report = (
        "pondera hr" in subj_low
        or "pondera ik" in subj_low
        or "pondera i̇k" in subj_low
        or "pondera i\u0307k" in subj_low
        or "günlük davetiye" in subj_low
        or "davetiye özet" in subj_low
        or "davetiyeleri raporu" in subj_low
        or "comparison and difference report" in subj_low
        or "vks" in subj_low
        or "gosuslugi" in subj_low
    )
    if is_pondera_report:
        return False

    # Always accept explicit MVD invitation approval / petition subjects (including Переслать: / Fwd:)
    if "ходатайств" in subj_low or "одобрено" in subj_low or "приглашен" in subj_low:
        return True

    # Ignore self-sent Pondera notification emails that aren't explicit MVD forwards
    if "ikbildirim@pondera.ru" in sndr_low:
        return False

    combined = f"{subj_low}\n{sndr_low}"
    if (
        "invitation@pondera.ru" in combined
        or "srv_pvm_invitation@mvd.ru" in combined
        or "@mvd.ru" in combined
        or "davetiye" in combined
        or "invitation" in combined
    ):
        return True
    return False


def fetch_headers_in_chunks(conn, msg_ids: list, chunk_size: int = 100) -> dict:
    """Fetches lightweight Subject/From/Message-ID/Date headers in batches without downloading PDFs."""
    headers_map = {}
    for idx in range(0, len(msg_ids), chunk_size):
        chunk = msg_ids[idx : idx + chunk_size]
        seq_set = b",".join(chunk)
        try:
            typ, data = conn.fetch(
                seq_set, "(BODY.PEEK[HEADER.FIELDS (SUBJECT FROM MESSAGE-ID DATE)])"
            )
            if typ != "OK" or not data:
                continue
            for part in data:
                if isinstance(part, tuple) and len(part) >= 2 and isinstance(part[0], bytes):
                    m_seq = re.match(rb"^(\d+)\s", part[0])
                    if m_seq:
                        headers_map[m_seq.group(1)] = part[1]
        except Exception:
            for mid in chunk:
                try:
                    typ, data = conn.fetch(
                        mid, "(BODY.PEEK[HEADER.FIELDS (SUBJECT FROM MESSAGE-ID DATE)])"
                    )
                    if typ == "OK" and data:
                        for part in data:
                            if isinstance(part, tuple) and len(part) >= 2:
                                headers_map[mid] = part[1]
                                break
                except Exception:
                    pass
    return headers_map


def sync_imap_invitations(payload: dict) -> dict:
    imap_host = payload.get("imap_host") or "imappro.zoho.com"
    imap_port = int(payload.get("imap_port") or 993)
    email_addr = (payload.get("email") or "").strip()
    password = payload.get("password") or ""
    max_messages = int(payload.get("max_messages") or 500)
    existing_message_ids = set(
        str(x).strip() for x in (payload.get("existing_message_ids") or []) if str(x).strip()
    )
    existing_petition_nos = set(
        str(x).strip().upper()
        for x in (payload.get("existing_petition_nos") or [])
        if str(x).strip()
    )
    existing_invitation_nos = set(
        str(x).strip().upper()
        for x in (payload.get("existing_invitation_nos") or [])
        if str(x).strip()
    )

    if not email_addr or not password:
        return {"success": False, "message": "Zoho e-posta veya şifre tanımlı değil."}

    conn, connected_host, err = connect_zoho_imap(imap_host, imap_port, email_addr, password)
    if not conn:
        pop_res = try_pop3_fallback(email_addr, password, max_messages)
        if pop_res:
            return pop_res
        return {
            "success": False,
            "message": (
                f"Zoho IMAP erişimi henüz açık değil ({err}). "
                "Zoho Mail (mail.zoho.com) → Sağ üst Ayarlar (⚙️) → Mail Accounts → IMAP sekmesinden "
                "'IMAP Access' kutucuğunu işaretleyerek IMAP erişimini aktif edin."
            ),
        }

    items = []
    scanned_count = 0
    skipped_duplicates_imap = 0
    seen_petitions_this_run = set(existing_petition_nos)
    seen_invitations_this_run = set(existing_invitation_nos)
    seen_msg_ids_this_run = set(existing_message_ids)
    latest_inbox_preview = []

    remaining_candidates = 0
    try:
        from datetime import datetime, timedelta
        months_en = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
        since_dt = datetime.utcnow() - timedelta(days=21)
        since_str = f"{since_dt.day:02d}-{months_en[since_dt.month - 1]}-{since_dt.year}"

        sel_typ, sel_data = conn.select("INBOX", readonly=False)
        total_msgs = 0
        if sel_typ == "OK" and sel_data and sel_data[0]:
            try:
                total_msgs = int(sel_data[0])
            except Exception:
                total_msgs = 0

        # Collect candidate sequence numbers from THREE sources so newly forwarded emails
        # are NEVER missed due to Zoho SEARCH index lag, read/unread flags, or ordering:
        # 1) Direct tail of INBOX (strictly newest N messages by sequence number)
        # 2) SINCE last 21 days (both read + unread)
        # 3) UNSEEN (up to 200 most recent unread messages)
        candidate_id_set = set()
        if total_msgs > 0:
            tail_count = max(120, min(max_messages, 250))
            tail_start = max(1, total_msgs - tail_count + 1)
            for seq_num in range(tail_start, total_msgs + 1):
                candidate_id_set.add(seq_num)

        try:
            typ_recent, data_recent = conn.search(None, "SINCE", since_str)
            if typ_recent == "OK" and data_recent and data_recent[0]:
                for mid in data_recent[0].split()[-max_messages:]:
                    try:
                        candidate_id_set.add(int(mid))
                    except Exception:
                        pass
        except Exception:
            pass

        try:
            typ_unseen, data_unseen = conn.search(None, "UNSEEN")
            if typ_unseen == "OK" and data_unseen and data_unseen[0]:
                unseen_limit = min(200, max_messages)
                for mid in data_unseen[0].split()[-unseen_limit:]:
                    try:
                        candidate_id_set.add(int(mid))
                    except Exception:
                        pass
        except Exception:
            pass

        if candidate_id_set:
            # Sort strictly ascending numerically for RFC-compliant IMAP chunk FETCH,
            # then iterate strictly DESCENDING (newest sequence numbers FIRST!) so old
            # unread emails can NEVER starve newly forwarded invitations.
            recent_ids_asc = [str(n).encode("ascii") for n in sorted(candidate_id_set)]
            scanned_count = len(recent_ids_asc)

            # Pass 1: Fetch lightweight headers in chunks (fast even for 500+ emails)
            headers_map = fetch_headers_in_chunks(conn, recent_ids_asc, chunk_size=80)

            ids_to_fetch = []
            for idx_rev, mid in enumerate(reversed(recent_ids_asc)):
                hdr_bytes = headers_map.get(mid)
                if not hdr_bytes and idx_rev < 60:
                    # Fallback single-message header fetch for newest messages if chunk missed it
                    try:
                        t_one, d_one = conn.fetch(
                            mid, "(BODY.PEEK[HEADER.FIELDS (SUBJECT FROM MESSAGE-ID DATE)])"
                        )
                        if t_one == "OK" and d_one:
                            for p_one in d_one:
                                if isinstance(p_one, tuple) and len(p_one) >= 2:
                                    hdr_bytes = p_one[1]
                                    break
                    except Exception:
                        pass
                if hdr_bytes:
                    hdr_msg = email.message_from_bytes(hdr_bytes)
                    subj = decode_mime_str(hdr_msg.get("Subject", ""))
                    sndr = decode_mime_str(hdr_msg.get("From", ""))
                    date_h = str(hdr_msg.get("Date") or "").strip()
                    mid_hdr = str(hdr_msg.get("Message-ID") or "").strip()

                    if len(latest_inbox_preview) < 12:
                        latest_inbox_preview.append({
                            "date": date_h[:31],
                            "from": sndr[:60],
                            "subject": subj[:100],
                        })

                    if not is_candidate_invitation_header(subj, sndr):
                        continue

                    if mid_hdr and mid_hdr in seen_msg_ids_this_run:
                        skipped_duplicates_imap += 1
                        continue

                    pet_no = extract_petition_no_from_subject(subj)
                    if pet_no and pet_no in seen_petitions_this_run:
                        skipped_duplicates_imap += 1
                        continue

                    if mid_hdr:
                        seen_msg_ids_this_run.add(mid_hdr)
                    if pet_no:
                        seen_petitions_this_run.add(pet_no)
                    ids_to_fetch.append(mid)

            # Pass 2: Download full RFC822 (with PDF) ONLY for genuinely new candidate emails (newest first, cap 25 per fast batch)
            batch_cap = 25
            remaining_candidates = max(0, len(ids_to_fetch) - batch_cap)
            for mid in ids_to_fetch[:batch_cap]:
                t_f, msg_data = conn.fetch(mid, "(RFC822)")
                if t_f != "OK" or not msg_data:
                    continue
                raw_email = None
                for part_tuple in msg_data:
                    if isinstance(part_tuple, tuple) and len(part_tuple) >= 2:
                        raw_email = part_tuple[1]
                        break
                if not raw_email:
                    continue
                before_len = len(items)
                process_raw_email_bytes(
                    raw_email,
                    f"imap-{mid.decode('utf-8', errors='ignore')}",
                    items,
                )
                # Mark processed invitation email as Read (\Seen) in Zoho Mail
                if len(items) > before_len:
                    try:
                        conn.store(mid, "+FLAGS", "\\Seen")
                    except Exception:
                        pass
                    kept = items[:before_len]
                    for new_it in items[before_len:]:
                        flds = new_it.get("fields") or {}
                        inv_no = str(flds.get("invitation_no") or "").strip().upper()
                        pet_no = str(flds.get("petition_no") or "").strip().upper()
                        if (inv_no and inv_no in seen_invitations_this_run) or (
                            pet_no and pet_no in existing_petition_nos
                        ):
                            skipped_duplicates_imap += 1
                            continue
                        if inv_no:
                            seen_invitations_this_run.add(inv_no)
                        if pet_no:
                            seen_petitions_this_run.add(pet_no)
                        kept.append(new_it)
                    items = kept
    finally:
        try:
            conn.logout()
        except Exception:
            pass

    return {
        "success": True,
        "connected_host": connected_host,
        "scanned_emails": scanned_count,
        "found_invitations": len(items),
        "skipped_duplicates_imap": skipped_duplicates_imap,
        "remaining_candidates": remaining_candidates,
        "latest_inbox_preview": latest_inbox_preview,
        "items": items,
    }


def main():
    raw_in = sys.stdin.read()
    if not raw_in.strip():
        print(json.dumps({"success": False, "message": "Empty input"}))
        return
    payload = json.loads(raw_in)
    action = payload.get("action") or "sync_imap"

    if action == "parse_pdf":
        b64 = payload.get("pdf_base64") or ""
        pdf_bytes = base64.b64decode(b64)
        extracted_text = extract_pdf_text_multi_strategy(pdf_bytes)
        fields = parse_mvd_invitation_fields(
            extracted_text,
            payload.get("subject") or "",
            payload.get("body") or "",
        )
        print(
            json.dumps(
                {
                    "success": True,
                    "pdf_size_bytes": len(pdf_bytes),
                    "fields": fields,
                },
                ensure_ascii=False,
            )
        )
    else:
        res = sync_imap_invitations(payload)
        print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()

