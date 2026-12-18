'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import dynamic from 'next/dynamic';
import {
  Bot,
  FileSpreadsheet,
  FileText,
  Download,
  Upload,
  Play,
  Pause,
  Square,
  Globe,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Terminal,
  Loader2,
  Search,
  Database,
  Trash2,
  Settings2,
  Calendar,
  MapPin,
  Copy,
  Check,
  Edit3,
  Sparkles,
  ShieldCheck,
  Users,
  Activity,
  ChevronRight,
  Info,
  HelpCircle,
  Filter,
  X,
  ShieldAlert,
  UserPlus,
  UserMinus,
  Clock,
  RefreshCw,
  Mail,
  ExternalLink,
  Zap,
  Bell,
  BellOff,
  Archive,
  Plus,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  exportGosuslugiVksExcel,
  GosuslugiVksWorkerRecord,
} from '@/lib/exportGosuslugiVksExcel';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import GosuslugiDismissalPanel from './GosuslugiDismissalPanel';
import GosuslugiRegistrationPanel from './GosuslugiRegistrationPanel';
import VksAddQuarterModal from './VksAddQuarterModal';
import WindowsTabBar from '@/components/common/WindowsTabBar';
import SicilPasteButton, { buildSicilLookupSet, matchesSicilLookup } from '@/components/common/SicilPasteButton';

export interface GosuslugiSubmissionEntry {
  sicil_no?: string;
  worker_name?: string;
  citizenship?: string;
  notification_type?: string;
  period_code?: string;
  application_no: string;
  gosuslugi_status?: string;
  status_detail?: string;
  pdf_filename?: string;
  status_pdf_filename?: string;
  submitted_at?: string;
  checked_at?: string;
}

interface BridgeStatus {
  status: 'online' | 'offline';
  running: boolean;
  paused?: boolean;
  mode?: string;
  chrome_ready: boolean;
  total: number;
  processed: number;
  success: number;
  errors: number;
  active_worker_code?: string | null;
  active_worker_name?: string | null;
  waiting_for_manual?: boolean;
  manual_message?: string | null;
  mvd_cooldown_remaining?: number;
  mvd_cooldown_message?: string | null;
  fatal_error?: string | null;
  completed_codes?: string[];
  error_codes?: string[];
  submissions?: GosuslugiSubmissionEntry[] | Record<string, GosuslugiSubmissionEntry>;
  logs: Array<{ time: string; text: string }>;
}

function normalizeSicilKey(val?: string | null): string {
  return String(val || '')
    .trim()
    .replace(/[а-яёa-z]+$/i, '');
}

function doesSubMatchWorker(
  sub: GosuslugiSubmissionEntry | undefined,
  w: GosuslugiVksWorkerRecord
): boolean {
  if (!sub) return false;
  const wCode = normalizeSicilKey(w.sicil || w.code);
  const sCode = normalizeSicilKey(sub.sicil_no);
  if (wCode && sCode && wCode === sCode) {
    return true;
  }
  if (w.applicationNo && sub.application_no && w.applicationNo === sub.application_no) {
    return true;
  }
  if (wCode && sCode && wCode !== sCode) {
    return false;
  }
  const stopWords = new Set(['нет', 'не', 'заполнено', 'отсутствует', 'no', 'none', 'null', '-']);
  const sTokens = String(sub.worker_name || '')
    .toLowerCase()
    .replace(/[^а-яёa-z0-9\s]/gi, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !stopWords.has(tok));
  const sName = sTokens.join(' ');
  if (sName) {
    const wTokens = [w.lastName, w.firstName]
      .map((p) => String(p || '').toLowerCase().trim())
      .flatMap((p) => p.replace(/[^а-яёa-z0-9\s]/gi, ' ').split(/\s+/))
      .filter((tok) => tok.length >= 2 && !stopWords.has(tok));
    if (wTokens.length > 0 && wTokens.every((tok) => sName.includes(tok))) {
      return true;
    }
  }
  return false;
}

export interface VksValidationIssue {
  field:
    | 'name'
    | 'birthDate'
    | 'citizenship'
    | 'passport'
    | 'inn'
    | 'rnr'
    | 'contract'
    | 'period'
    | 'salary'
    | 'address';
  ru: string;
  tr: string;
}

export interface VksValidationResult {
  isValid: boolean;
  issues: VksValidationIssue[];
  fieldErrors: Partial<Record<VksValidationIssue['field'], string[]>>;
}

type QueueFilterMode =
  | 'all'
  | 'ready'
  | 'invalid'
  | 'sent'
  | 'has_status_pdf'
  | 'mvd_not_found'
  | 'error';

const BRIDGE_URLS = ['http://127.0.0.1:8088', 'http://localhost:8088'];

const CITIZENSHIP_MAP_RU: Record<string, string> = {
  TURKIYE: 'Турция',
  TÜRKİYE: 'Турция',
  OZBEKISTAN: 'Узбекистан',
  ÖZBEKİSTAN: 'Узбекистан',
  TACIKISTAN: 'Таджикистан',
  TACİKİSTAN: 'Таджикистан',
  HINDISTAN: 'Индия',
  HİNDİSTAN: 'Индия',
  AZERBAYCAN: 'Азербайджан',
  KIRGIZISTAN: 'Кыргызстан',
  KAZAKISTAN: 'Казахстан',
  TURKMENISTAN: 'Туркменистан',
  BELARUS: 'Беларусь',
  CIN: 'Китай',
  FILIPINLER: 'Филиппины',
  BANGLADES: 'Бангладеш',
  PAKISTAN: 'Пакистан',
  RUSYA: 'Россия',
  INDIA: 'Индия',
  TURKEY: 'Турция',
};

const LATIN_TO_CYRILLIC_PLACES: Array<[RegExp, string]> = [
  [/\bUTTAR\s+PRADESH\b/gi, 'УТТАР ПРАДЕШ'],
  [/\bWEST\s+BENGAL\b/gi, 'ЗАПАДНАЯ БЕНГАЛИЯ'],
  [/\bANDHRA\s+PRADESH\b/gi, 'АНДХРА-ПРАДЕШ'],
  [/\bMADHYA\s+PRADESH\b/gi, 'МАДХЬЯ-ПРАДЕШ'],
  [/\bHIMACHAL\s+PRADESH\b/gi, 'ХИМАЧАЛ-ПРАДЕШ'],
  [/\bARUNACHAL\s+PRADESH\b/gi, 'АРУНАЧАЛ-ПРАДЕШ'],
  [/\bTAMIL\s+NADU\b/gi, 'ТАМИЛНАД'],
  [/\bNEW\s+DELHI\b/gi, 'НЬЮ-ДЕЛИ'],
  [/\bJAMMU\s+AND\s+KASHMIR\b/gi, 'ДЖАММУ И КАШМИР'],
  [/\bKUSHINAGAR\b/gi, 'КУШИНАГАР'],
  [/\bBIHAR\b/gi, 'БИХАР'],
  [/\bPATNA\b/gi, 'ПАТНА'],
  [/\bLUCKNOW\b/gi, 'ЛАКХНАУ'],
  [/\bGORAKHPUR\b/gi, 'ГОРАКХПУР'],
  [/\bDEORIA\b/gi, 'ДЕОРИЯ'],
  [/\bSIWAN\b/gi, 'СИВАН'],
  [/\bGOPALGANJ\b/gi, 'ГОПАЛГАНДЖ'],
  [/\bCHAPRA\b/gi, 'ЧАПРА'],
  [/\bMUZAFFARPUR\b/gi, 'МУЗАФФАРПУР'],
  [/\bDARBHANGA\b/gi, 'ДАРБХАНГА'],
  [/\bMOTIHARI\b/gi, 'МОТИХАРИ'],
  [/\bBETTIAH\b/gi, 'БЕТТИЯ'],
  [/\bAZAMGARH\b/gi, 'АЗАМГАРХ'],
  [/\bJAUNPUR\b/gi, 'ДЖАУНПУР'],
  [/\bGHAZIPUR\b/gi, 'ГАЗИПУР'],
  [/\bBALLIA\b/gi, 'БАЛЛИЯ'],
  [/\bVARANASI\b/gi, 'ВАРАНАСИ'],
  [/\bALLAHABAD\b/gi, 'АЛЛАХАБАД'],
  [/\bPRAYAGRAJ\b/gi, 'ПРАЯГРАДЖ'],
  [/\bKANPUR\b/gi, 'КАНПУР'],
  [/\bAGRA\b/gi, 'АГРА'],
  [/\bMEERUT\b/gi, 'МИРУТ'],
  [/\bBAREILLY\b/gi, 'БАРЕЙЛИ'],
  [/\bMORADABAD\b/gi, 'МОРАДАБАД'],
  [/\bALIGARH\b/gi, 'АЛИГАРХ'],
  [/\bSAHARANPUR\b/gi, 'САХАРАНПУР'],
  [/\bFAIZABAD\b/gi, 'ФАЙЗАБАД'],
  [/\bAYODHYA\b/gi, 'АЙОДХЬЯ'],
  [/\bBASTI\b/gi, 'БАСТИ'],
  [/\bGONDA\b/gi, 'ГОНДА'],
  [/\bBAHRAICH\b/gi, 'БАХРАЙЧ'],
  [/\bSULTANPUR\b/gi, 'СУЛТАНПУР'],
  [/\bKOLKATA\b/gi, 'КОЛКАТА'],
  [/\bCALCUTTA\b/gi, 'КАЛЬКУТТА'],
  [/\bMUMBAI\b/gi, 'МУМБАИ'],
  [/\bDELHI\b/gi, 'ДЕЛИ'],
  [/\bCHENNAI\b/gi, 'ЧЕННАИ'],
  [/\bHYDERABAD\b/gi, 'ХАЙДАРАБАД'],
  [/\bBENGALURU\b/gi, 'БЕНГАЛУРУ'],
  [/\bBANGALORE\b/gi, 'БАНГАЛОР'],
  [/\bAHMEDABAD\b/gi, 'АХМАДАБАД'],
  [/\bJAIPUR\b/gi, 'ДЖАЙПУР'],
  [/\bSURAT\b/gi, 'СУРАТ'],
  [/\bPUNE\b/gi, 'ПУНА'],
  [/\bPUNJAB\b/gi, 'ПЕНДЖАБ'],
  [/\bHARYANA\b/gi, 'ХАРЬЯНА'],
  [/\bRAJASTHAN\b/gi, 'РАДЖАСТХАН'],
  [/\bGUJARAT\b/gi, 'ГУДЖАРАТ'],
  [/\bMAHARASHTRA\b/gi, 'МАХАРАШТРА'],
  [/\bKARNATAKA\b/gi, 'КАРНАТАКА'],
  [/\bKERALA\b/gi, 'КЕРАЛА'],
  [/\bTELANGANA\b/gi, 'ТЕЛАНГАНА'],
  [/\bODISHA\b/gi, 'ОДИША'],
  [/\bASSAM\b/gi, 'АССАМ'],
  [/\bJHARKHAND\b/gi, 'ДЖАРКХАНД'],
  [/\bRANCHI\b/gi, 'РАНЧИ'],
  [/\bJAMSHEDPUR\b/gi, 'ДЖАМШЕДПУР'],
  [/\bDHANBAD\b/gi, 'ДХАНБАД'],
  [/\bBOKARO\b/gi, 'БОКАРО'],
  [/\bHAZARIBAGH\b/gi, 'ХАЗАРИБАГХ'],
  [/\bGIRIDIH\b/gi, 'ГИРИДИХ'],
  [/\bDEOGHAR\b/gi, 'ДЕОГХАР'],
  [/\bCHHATTISGARH\b/gi, 'ЧХАТТИСГАРХ'],
  [/\bUTTARAKHAND\b/gi, 'УТТАРАКХАНД'],
  [/\bINDIA\b/gi, 'ИНДИЯ'],
  [/\bTURKEY\b/gi, 'ТУРЦИЯ'],
  [/\bISTANBUL\b/gi, 'СТАМБУЛ'],
  [/\bANKARA\b/gi, 'АНКАРА'],
  [/\bIZMIR\b/gi, 'ИЗМИР'],
  [/\bANTALYA\b/gi, 'АНТАЛЬЯ'],
  [/\bBURSA\b/gi, 'БУРСА'],
  [/\bADANA\b/gi, 'АДАНА'],
  [/\bKONYA\b/gi, 'КОНЬЯ'],
  [/\bGAZIANTEP\b/gi, 'ГАЗИАНТЕП'],
  [/\bMERSIN\b/gi, 'МЕРСИН'],
  [/\bKAYSERI\b/gi, 'КАЙСЕРИ'],
  [/\bSAMSUN\b/gi, 'САМСУН'],
  [/\bTRABZON\b/gi, 'ТРАБЗОН'],
  [/\bHATAY\b/gi, 'ХАТАЙ'],
];

/**
 * Automatically converts Latin/Turkish characters to Russian Cyrillic and strips characters
 * forbidden by Gosuslugi's Step 6 / Step 7 validators:
 * - 'Место рождения может содержать символы кириллицы, пробел, дефис, запятые, точки, цифры, до 99 символов'
 */
const EMPTY_VKS_NAME_RE = /^(нет|-|—|–|не указано|не заполнено|yok|none|null|\.)$/i;

function normalizeVksNameRequiredToDot(val?: string | null): string {
  const s = String(val ?? '').trim();
  if (!s || EMPTY_VKS_NAME_RE.test(s)) return '.';
  return s;
}

function normalizeVksOptionalPatronymic(val?: string | null): string {
  const s = String(val ?? '').trim();
  if (!s || EMPTY_VKS_NAME_RE.test(s)) return '';
  return s;
}

export function sanitizeCyrillicGosuslugiText(
  raw: string | undefined | null,
  fallback = '',
  allowDigitsPunct = true
): string {
  let s = String(raw || '').trim();
  if (!s) return fallback;
  if (fallback === '.' && s === '.') return '.';

  for (const [rx, rep] of LATIN_TO_CYRILLIC_PLACES) {
    s = s.replace(rx, rep);
  }

  if (/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(s)) {
    const digraphs: Array<[RegExp, string]> = [
      [/SHCH/gi, 'Щ'],
      [/SH/gi, 'Ш'],
      [/CH/gi, 'Ч'],
      [/KH/gi, 'Х'],
      [/TH/gi, 'Т'],
      [/DH/gi, 'Д'],
      [/BH/gi, 'БХ'],
      [/GH/gi, 'ГХ'],
      [/PH/gi, 'Ф'],
      [/ZH/gi, 'Ж'],
      [/YA/gi, 'Я'],
      [/YU/gi, 'Ю'],
      [/YE/gi, 'Е'],
      [/YO/gi, 'Ё'],
      [/TS/gi, 'Ц'],
      [/CK/gi, 'К'],
    ];
    for (const [rx, rep] of digraphs) {
      s = s.replace(rx, rep);
    }

    const charMap: Record<string, string> = {
      A: 'А', B: 'Б', V: 'В', G: 'Г', D: 'Д', E: 'Е', Z: 'З',
      I: 'И', J: 'ДЖ', K: 'К', L: 'Л', M: 'М', N: 'Н', O: 'О',
      P: 'П', R: 'Р', S: 'С', T: 'Т', U: 'У', F: 'Ф', H: 'Х',
      C: 'К', W: 'В', Q: 'К', X: 'КС', Y: 'Й',
      Ç: 'Ч', Ğ: 'Г', İ: 'И', Ö: 'О', Ş: 'Ш', Ü: 'У',
      a: 'а', b: 'б', v: 'в', g: 'г', d: 'д', e: 'е', z: 'з',
      i: 'и', j: 'дж', k: 'к', l: 'л', m: 'м', n: 'н', o: 'о',
      p: 'п', r: 'р', s: 'с', t: 'т', u: 'у', f: 'ф', h: 'х',
      c: 'к', w: 'в', q: 'к', x: 'кс', y: 'й',
      ç: 'ч', ğ: 'г', ı: 'ы', ö: 'о', ş: 'ш', ü: 'у',
    };
    s = s
      .split('')
      .map((ch) => charMap[ch] ?? ch)
      .join('');
  }

  s = s.replace(/[/\\|()[\]{};:]+/g, allowDigitsPunct ? ', ' : ' ');

  if (allowDigitsPunct) {
    s = s.replace(/[^А-Яа-яЁё0-9\s\-,.]/g, '');
    s = s.replace(/\s*,\s*/g, ', ').replace(/(,\s*){2,}/g, ', ').replace(/^[\s,.-]+|[\s,.-]+$/g, '');
  } else {
    s = s.replace(/[^А-Яа-яЁё\s\-]/g, '').replace(/^[\s-]+|[\s-]+$/g, '');
  }

  s = s.replace(/\s+/g, ' ').trim();
  if (s.length > 99) {
    s = s.slice(0, 99).replace(/[\s,.-]+$/g, '');
  }
  return s || fallback;
}

// Strict DD.MM.YYYY calendar parser & validator
function parseStrictDateRu(val: string | undefined | null): {
  valid: boolean;
  empty: boolean;
  ts: number;
} {
  const raw = String(val || '').trim();
  if (!raw) return { valid: false, empty: true, ts: 0 };
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw);
  if (!m) return { valid: false, empty: false, ts: 0 };
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const yyyy = Number(m[3]);
  if (yyyy < 1930 || yyyy > 2050 || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
    return { valid: false, empty: false, ts: 0 };
  }
  const d = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (
    d.getUTCFullYear() !== yyyy ||
    d.getUTCMonth() !== mm - 1 ||
    d.getUTCDate() !== dd
  ) {
    return { valid: false, empty: false, ts: 0 };
  }
  return { valid: true, empty: false, ts: d.getTime() };
}

// Format salary amount with mandatory 2 decimal places (kopecks) for Gosuslugi Step 11 ('До копеек')
function formatSalaryWithKopecks(val: any): string {
  let s = String(val ?? '').trim();
  if (!s) return '';
  s = s.replace(/[\s\u00a0₽рРУБруб]/g, '');
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const num = Number(s);
  if (!Number.isNaN(num) && num > 0) {
    return num.toFixed(2);
  }
  return s;
}

export interface QuarterMonthSlice {
  monthIdx: 1 | 2 | 3;
  start: string;
  end: string;
  active: boolean;
}

function formatTsToRuDate(ts: number): string {
  const d = new Date(ts);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

/**
 * Computes the 3 calendar months of the quarter corresponding to [periodStart, periodEnd],
 * clamping each month's [start, end] to [periodStart, periodEnd].
 * E.g. for 01.07.2026 - 19.08.2026:
 *   1-месяц: 01.07.2026 - 31.07.2026 (active: true)
 *   2-месяц: 01.08.2026 - 19.08.2026 (active: true)
 *   3-месяц: 01.09.2026 - 30.09.2026 (active: false)
 */
export function computeQuarterMonthSlices(
  periodStartStr: string,
  periodEndStr: string
): QuarterMonthSlice[] {
  const pStart = parseStrictDateRu(periodStartStr);
  const pEnd = parseStrictDateRu(periodEndStr);
  if (!pStart.valid || !pEnd.valid || pEnd.ts < pStart.ts) {
    return [
      { monthIdx: 1, start: periodStartStr || '01.07.2026', end: periodEndStr || '31.07.2026', active: true },
      { monthIdx: 2, start: '01.08.2026', end: '31.08.2026', active: false },
      { monthIdx: 3, start: '01.09.2026', end: '30.09.2026', active: false },
    ];
  }

  const startD = new Date(pStart.ts);
  const baseYear = startD.getUTCFullYear();
  const startMonth0 = startD.getUTCMonth(); // 0..11
  // Align to the start of the calendar quarter (Jan=0, Apr=3, Jul=6, Oct=9)
  const quarterStartMonth0 = Math.floor(startMonth0 / 3) * 3;

  const slices: QuarterMonthSlice[] = [];
  for (let i = 0; i < 3; i++) {
    const m0 = quarterStartMonth0 + i;
    const yr = baseYear + Math.floor(m0 / 12);
    const normM0 = m0 % 12;
    const monthFirstTs = Date.UTC(yr, normM0, 1);
    const monthLastTs = Date.UTC(yr, normM0 + 1, 0); // last day of normM0

    const effStartTs = Math.max(monthFirstTs, pStart.ts);
    const effEndTs = Math.min(monthLastTs, pEnd.ts);
    const isActive = effStartTs <= effEndTs;

    slices.push({
      monthIdx: (i + 1) as 1 | 2 | 3,
      start: isActive ? formatTsToRuDate(effStartTs) : formatTsToRuDate(monthFirstTs),
      end: isActive ? formatTsToRuDate(effEndTs) : formatTsToRuDate(monthLastTs),
      active: isActive,
    });
  }
  return slices;
}

/**
 * If an employee started working within the reporting period (contractStart > globalPeriodStart and contractStart <= globalPeriodEnd),
 * their periodStart is their contractStartDate (e.g. 10.08.2026); otherwise it is globalPeriodStart (e.g. 01.07.2026).
 */
function resolveEffectivePeriodStart(
  globalStart: string,
  globalEnd: string,
  contractStartStr?: string
): string {
  const gStart = parseStrictDateRu(globalStart);
  const gEnd = parseStrictDateRu(globalEnd);
  const cs = parseStrictDateRu(contractStartStr);
  if (cs.valid && gStart.valid && cs.ts > gStart.ts && (!gEnd.valid || cs.ts <= gEnd.ts)) {
    return contractStartStr!.trim();
  }
  return globalStart;
}

/**
 * If an employee exited within the reporting period (exitDate <= globalPeriodEnd and exitDate >= globalPeriodStart),
 * their periodEnd is their exitDate; otherwise it is globalPeriodEnd (e.g. 30.09.2026).
 */
function resolveEffectivePeriodEnd(
  globalStart: string,
  globalEnd: string,
  exitDateStr?: string
): string {
  const gStart = parseStrictDateRu(globalStart);
  const gEnd = parseStrictDateRu(globalEnd);
  const ex = parseStrictDateRu(exitDateStr);
  if (ex.valid && gEnd.valid && ex.ts <= gEnd.ts && (!gStart.valid || ex.ts >= gStart.ts)) {
    return exitDateStr!.trim();
  }
  return globalEnd;
}

function sumMonthlySalaries(m1?: string, m2?: string, m3?: string): string {
  const n1 = Number(formatSalaryWithKopecks(m1) || 0);
  const n2 = Number(formatSalaryWithKopecks(m2) || 0);
  const n3 = Number(formatSalaryWithKopecks(m3) || 0);
  const total = (Number.isNaN(n1) ? 0 : n1) + (Number.isNaN(n2) ? 0 : n2) + (Number.isNaN(n3) ? 0 : n3);
  return total > 0 ? total.toFixed(2) : '';
}

export function buildWorkerMonthlyPeriods(
  w: GosuslugiVksWorkerRecord,
  fallbackStart: string,
  fallbackEnd: string
): Array<{ monthIdx: 1 | 2 | 3; start: string; end: string; amount: string }> {
  const pStart = w.periodStart || fallbackStart;
  const pEnd = w.periodEnd || fallbackEnd;
  const slices = computeQuarterMonthSlices(pStart, pEnd);
  const mAmounts: Record<1 | 2 | 3, string> = {
    1: formatSalaryWithKopecks(w.month1Salary),
    2: formatSalaryWithKopecks(w.month2Salary),
    3: formatSalaryWithKopecks(w.month3Salary),
  };

  const hasAnyMonthly =
    Number(mAmounts[1] || 0) > 0 ||
    Number(mAmounts[2] || 0) > 0 ||
    Number(mAmounts[3] || 0) > 0;

  const result: Array<{ monthIdx: 1 | 2 | 3; start: string; end: string; amount: string }> = [];

  if (hasAnyMonthly) {
    for (const s of slices) {
      const amt = mAmounts[s.monthIdx];
      if (s.active && amt && Number(amt) > 0) {
        result.push({
          monthIdx: s.monthIdx,
          start: s.start,
          end: s.end,
          amount: amt,
        });
      }
    }
    if (result.length > 0) {
      return result;
    }
  }

  // Fallback if 1-месяц / 2-месяц / 3-месяц were not filled separately: split total across active months
  const activeSlices = slices.filter((s) => s.active);
  const totalFormatted = formatSalaryWithKopecks(w.salaryAmount);
  const totalNum = Number(totalFormatted || 0);
  if (activeSlices.length > 0 && totalNum > 0) {
    const perMonth = Math.floor((totalNum / activeSlices.length) * 100) / 100;
    let remainder = Number((totalNum - perMonth * activeSlices.length).toFixed(2));
    return activeSlices.map((s, idx) => {
      const val = idx === activeSlices.length - 1 ? Number((perMonth + remainder).toFixed(2)) : perMonth;
      return {
        monthIdx: s.monthIdx,
        start: s.start,
        end: s.end,
        amount: val.toFixed(2),
      };
    });
  }

  return [];
}

// Comprehensive Gosuslugi VKS Pre-Flight Validator
export function validateVksWorkerRecord(
  w: GosuslugiVksWorkerRecord,
  lang: 'ru' | 'tr' = 'ru'
): VksValidationResult {
  const issues: VksValidationIssue[] = [];

  const addIssue = (
    field: VksValidationIssue['field'],
    ru: string,
    tr: string
  ) => {
    issues.push({ field, ru, tr });
  };

  // 1. Name (Фамилия / Имя / Отчество — Gosuslugi requires Russian Cyrillic; empty Фамилия or Имя uses '.')
  if (!w.firstName?.trim() && !w.lastName?.trim()) {
    addIssue('name', 'Не указаны ФИО (Имя / Фамилия)', 'Ad / Soyad (ФИО) alanı boş');
  }
  if (w.firstName?.trim() && w.firstName.trim() !== '.' && /[A-Za-z]/.test(w.firstName)) {
    addIssue('name', 'Имя должно быть на кириллице', 'Ad (Имя) Rusça Kiril harfleriyle olmalı');
  }
  if (w.lastName?.trim() && w.lastName.trim() !== '.' && /[A-Za-z]/.test(w.lastName)) {
    addIssue('name', 'Фамилия должна быть на кириллице', 'Soyadı (Фамилия) Rusça Kiril harfleriyle olmalı');
  }

  // 2. Citizenship & Birthplace (Место рождения может содержать только кириллицу, пробел, дефис, запятые, точки, цифры, до 99 символов)
  if (!w.citizenship || !w.citizenship.trim()) {
    addIssue('citizenship', 'Не указано гражданство', 'Uyruk (Гражданство) eksik');
  }
  if (!w.placeOfBirth || !w.placeOfBirth.trim()) {
    addIssue('citizenship', 'Не указано место рождения', 'Doğum yeri (Место рождения) eksik');
  } else if (/[A-Za-z]/.test(w.placeOfBirth)) {
    addIssue(
      'citizenship',
      `Место рождения содержит латиницу (${w.placeOfBirth}) — требуется кириллица`,
      `Doğum yeri Latin harfi içeriyor (${w.placeOfBirth}) — Kiril olmalı`
    );
  }

  // 3. Birth Date
  const bDate = parseStrictDateRu(w.birthDate);
  const nowTs = Date.now();
  if (bDate.empty) {
    addIssue('birthDate', 'Отсутствует дата рождения', 'Doğum tarihi eksik');
  } else if (!bDate.valid) {
    addIssue(
      'birthDate',
      `Неверный формат даты рождения (${w.birthDate})`,
      `Geçersiz doğum tarihi (${w.birthDate})`
    );
  } else {
    const minAdultTs = Date.UTC(new Date().getUTCFullYear() - 18, new Date().getUTCMonth(), new Date().getUTCDate());
    if (bDate.ts > minAdultTs) {
      addIssue(
        'birthDate',
        `Недопустимая дата рождения (${w.birthDate} — младше 18 лет или будущая дата)`,
        `Hatalı doğum tarihi (${w.birthDate} — 18 yaş altı veya gelecek tarih)`
      );
    }
  }

  // 4. Passport (Номер, Дата выдачи, Кем выдан)
  const cleanPassNum = String(w.passportNumber || '').trim();
  if (!cleanPassNum) {
    addIssue('passport', 'Отсутствует номер паспорта', 'Pasaport numarası eksik');
  } else if (/\s|\d{2}\.\d{2}\.\d{4}/.test(cleanPassNum) || cleanPassNum.length > 12) {
    addIssue(
      'passport',
      `Некорректный номер паспорта (${cleanPassNum})`,
      `Pasaport numarası hatalı/boşluklu (${cleanPassNum})`
    );
  }
  if (!w.passportIssuedBy || !w.passportIssuedBy.trim()) {
    addIssue('passport', 'Не указано, кем выдан паспорт', 'Pasaportu veren makam eksik');
  } else if (/[A-Za-z]/.test(w.passportIssuedBy)) {
    addIssue(
      'passport',
      `Поле «Кем выдан паспорт» содержит латиницу (${w.passportIssuedBy})`,
      `Pasaportu veren makam Latin harfi içeriyor (${w.passportIssuedBy})`
    );
  }
  const pIssue = parseStrictDateRu(w.passportIssueDate);
  if (pIssue.empty) {
    addIssue('passport', 'Отсутствует дата выдачи паспорта', 'Pasaport veriliş tarihi eksik');
  } else if (!pIssue.valid) {
    addIssue(
      'passport',
      `Некорректная дата выдачи паспорта (${w.passportIssueDate})`,
      `Geçersiz pasaport veriliş tarihi (${w.passportIssueDate})`
    );
  } else {
    if (bDate.valid && pIssue.ts <= bDate.ts) {
      addIssue(
        'passport',
        'Дата выдачи паспорта раньше или равна дате рождения',
        'Pasaport veriliş tarihi doğum tarihinden önce olamaz'
      );
    }
    if (pIssue.ts > nowTs + 86400000) {
      addIssue(
        'passport',
        `Дата выдачи паспорта в будущем (${w.passportIssueDate})`,
        `Pasaport veriliş tarihi gelecekte olamaz (${w.passportIssueDate})`
      );
    }
  }

  // 4b. Foreigner INN (12 digits required by Gosuslugi Step 8)
  const cleanInn = String(w.inn || '').replace(/\s+/g, '');
  if (!cleanInn || !/^\d{12}$/.test(cleanInn)) {
    addIssue(
      'inn',
      `ИНН иностранца должен состоять из 12 цифр (сейчас: «${w.inn || 'пусто'}»)`,
      `ИНН 12 haneli rakam olmalıdır (mevcut: «${w.inn || 'boş'}»)`
    );
  }

  // 5. Work Permit (РНР Серия, Номер, Бланк Серия/Номер, Дата выдачи РНР)
  const cleanRnrSeries = String(w.rnrSeries || '').trim();
  const cleanRnrNum = String(w.rnrNumber || '').trim();
  const cleanBlankNum = String(w.blankNumber || '').trim();
  if (!cleanRnrSeries) {
    addIssue('rnr', 'Отсутствует серия РНР', 'Çalışma izni (РНР) seri no eksik');
  } else if (!/^\d{2}$/.test(cleanRnrSeries)) {
    addIssue(
      'rnr',
      `Серия РНР должна состоять из 2 цифр (${cleanRnrSeries})`,
      `Çalışma izni (РНР) serisi 2 haneli rakam olmalı (${cleanRnrSeries})`
    );
  }
  if (!cleanRnrNum) {
    addIssue('rnr', 'Отсутствует номер РНР', 'Çalışma izni (РНР) numarası eksik');
  } else if (!/^\d{10}$/.test(cleanRnrNum)) {
    addIssue(
      'rnr',
      `Номер РНР должен состоять из 10 цифр (сейчас ${cleanRnrNum.length}: «${cleanRnrNum}»)`,
      `Çalışma izni (РНР) numarası 10 haneli rakam olmalı (mevcut ${cleanRnrNum.length} haneli: «${cleanRnrNum}»)`
    );
  }
  if (!w.blankSeries || !w.blankSeries.trim()) {
    addIssue('rnr', 'Отсутствует серия бланка РНР (напр. ВВ)', 'Бланк seri no (örn. ВВ) eksik');
  }
  if (!cleanBlankNum) {
    addIssue('rnr', 'Отсутствует номер бланка РНР', 'Бланк numarası eksik');
  } else if (!/^\d{7}$/.test(cleanBlankNum)) {
    addIssue(
      'rnr',
      `Номер бланка РНР должен состоять из 7 цифр (сейчас: «${cleanBlankNum}»)`,
      `Бланк numarası 7 haneli rakam olmalı (mevcut: «${cleanBlankNum}»)`
    );
  }
  const rnrIssue = parseStrictDateRu(w.rnrIssueDate);
  if (!rnrIssue.empty && !rnrIssue.valid) {
    addIssue(
      'rnr',
      `Некорректная дата выдачи РНР (${w.rnrIssueDate})`,
      `Geçersiz çalışma izni alış tarihi (${w.rnrIssueDate})`
    );
  }

  // 6. Contract Dates (Дата заключения, Дата начала, Дата окончания) & Chronological Order
  const cDate = parseStrictDateRu(w.contractDate);
  const cStart = parseStrictDateRu(w.contractStartDate);
  const cEnd = parseStrictDateRu(w.contractEndDate);

  if (cDate.empty) {
    addIssue('contract', 'Отсутствует дата заключения договора', 'Sözleşme imza tarihi eksik');
  } else if (!cDate.valid) {
    addIssue(
      'contract',
      `Некорректная дата заключения договора (${w.contractDate})`,
      `Geçersiz sözleşme imza tarihi (${w.contractDate})`
    );
  }

  if (cStart.empty) {
    addIssue('contract', 'Отсутствует дата начала договора', 'Sözleşme başlangıç tarihi eksik');
  } else if (!cStart.valid) {
    addIssue(
      'contract',
      `Некорректная дата начала договора (${w.contractStartDate})`,
      `Geçersiz sözleşme başlangıç tarihi (${w.contractStartDate})`
    );
  }

  // Empty contractEndDate (ДатаОканчанияДействия) is valid and means 'Договор бессрочный' (Indefinite Contract)
  const isIndefiniteEnd =
    cEnd.empty ||
    /^(бессрочн|нет|-|süresiz|suresiz)$/i.test(String(w.contractEndDate || '').trim());
  if (!isIndefiniteEnd && !cEnd.valid) {
    addIssue(
      'contract',
      `Некорректная дата окончания договора (${w.contractEndDate})`,
      `Geçersiz bitiş tarihi (${w.contractEndDate})`
    );
  }

  // Cross-date checks: End date cannot be before Start date, Contract date, or RNR Issue date
  if (cDate.valid && cStart.valid && cStart.ts < cDate.ts) {
    addIssue(
      'contract',
      `Дата начала (${w.contractStartDate}) раньше даты заключения (${w.contractDate})`,
      `Başlangıç tarihi (${w.contractStartDate}) imza tarihinden (${w.contractDate}) önce olamaz`
    );
  }
  if (cStart.valid && cEnd.valid && cEnd.ts <= cStart.ts) {
    addIssue(
      'contract',
      `Дата окончания (${w.contractEndDate}) раньше или равна дате начала (${w.contractStartDate})`,
      `Bitiş tarihi (${w.contractEndDate}) başlangıç tarihinden (${w.contractStartDate}) önce olamaz`
    );
  } else if (cDate.valid && cEnd.valid && cEnd.ts <= cDate.ts) {
    addIssue(
      'contract',
      `Дата окончания (${w.contractEndDate}) раньше даты заключения (${w.contractDate})`,
      `Bitiş tarihi (${w.contractEndDate}) sözleşme tarihinden (${w.contractDate}) önce olamaz`
    );
  }
  if (rnrIssue.valid && cEnd.valid && cEnd.ts <= rnrIssue.ts) {
    addIssue(
      'rnr',
      `Дата окончания (${w.contractEndDate}) раньше даты выдачи РНР (${w.rnrIssueDate})`,
      `Bitiş tarihi (${w.contractEndDate}) kart alış tarihinden (${w.rnrIssueDate}) önce olamaz`
    );
  }

  // 7. Salary Payment Period (НачалоПериода — КонецПериода)
  const pStart = parseStrictDateRu(w.periodStart);
  const pEnd = parseStrictDateRu(w.periodEnd);
  if (pStart.empty || !pStart.valid) {
    addIssue(
      'period',
      `Некорректная дата начала периода ЗП (${w.periodStart || 'пусто'})`,
      `Geçersiz dönem başlangıç tarihi (${w.periodStart || 'boş'})`
    );
  }
  if (pEnd.empty || !pEnd.valid) {
    addIssue(
      'period',
      `Некорректная дата конца периода ЗП (${w.periodEnd || 'пусто'})`,
      `Geçersiz dönem bitiş tarihi (${w.periodEnd || 'boş'})`
    );
  }
  if (pStart.valid && pEnd.valid && pEnd.ts < pStart.ts) {
    addIssue(
      'period',
      `Конец периода ЗП (${w.periodEnd}) раньше начала периода (${w.periodStart})`,
      `Dönem bitiş tarihi (${w.periodEnd}) dönem başlangıcından (${w.periodStart}) önce olamaz`
    );
  }

  // 8. Salary Amount (РазмерВыплаты — stripped from network JSON for non-admin users, who receive hasSalaryReady)
  const cleanSal = String(w.salaryAmount || '')
    .replace(/\s+/g, '')
    .replace(',', '.');
  const salNum = Number(cleanSal);
  if (!w.hasSalaryReady && (!cleanSal || Number.isNaN(salNum) || salNum <= 0)) {
    addIssue(
      'salary',
      'Не указана сумма квартального отчёта ВКС',
      'Dönem tutar kaydı eksik'
    );
  }

  // 9. Address & 6-digit Postal Code
  if (!w.workAddress || !w.workAddress.trim()) {
    addIssue('address', 'Отсутствует адрес места работы', 'Çalışma adresi eksik');
  }
  const cleanPostal = String(w.postalCode || '').trim();
  if (!/^\d{6}$/.test(cleanPostal)) {
    addIssue(
      'address',
      `Индекс должен состоять ровно из 6 цифр (сейчас: «${cleanPostal || 'пусто'}»)`,
      `Posta kodu (Индекс) 6 haneli rakam olmalıdır (mevcut: «${cleanPostal || 'boş'}»)`
    );
  }

  const fieldErrors: Partial<Record<VksValidationIssue['field'], string[]>> = {};
  for (const item of issues) {
    const msg = lang === 'ru' ? item.ru : item.tr;
    if (!fieldErrors[item.field]) {
      fieldErrors[item.field] = [];
    }
    fieldErrors[item.field]!.push(msg);
  }

  return {
    isValid: issues.length === 0,
    issues,
    fieldErrors,
  };
}

function normalizeSentGosuslugiStatus(rawStatus?: string): string {
  const s = String(rawStatus || '').trim();
  if (!s) return '';
  if (/Target page, context or browser has been closed|Browser has been closed|Context or browser has been closed/i.test(s)) {
    return '';
  }
  // If a Step 16 post-submission PDF error occurred after Step 15 ('Уведомление отправлено'),
  // the notification WAS sent to Gosuslugi — only the PDF receipt was not downloaded yet.
  if (/GosuslugiVksBot|Step 16|PDF не скачан/i.test(s)) {
    return 'Отправлено (PDF не скачан)';
  }
  return s;
}

function getGosuslugiStatusRank(st?: string): number {
  const s = String(st || '').trim();
  if (!s) return 0;
  if (
    /Услуга оказана|Услуга отказана|Ошибка отправки заявления|Ошибка получения заявления/i.test(s)
  ) {
    return 4;
  }
  if (/Промежуточные результаты/i.test(s)) {
    return 3;
  }
  if (/Отправлено в ведомство|Заявление зарегистрировано/i.test(s)) {
    return 2;
  }
  if (/^Отправлено|В обработке/i.test(s)) {
    return 1;
  }
  return 1;
}

function pickBetterGosuslugiStatus(existing?: string, incoming?: string): string {
  const normEx = normalizeSentGosuslugiStatus(existing);
  const normIn = normalizeSentGosuslugiStatus(incoming);
  if (!normIn) return normEx;
  if (!normEx) return normIn;
  const rankEx = getGosuslugiStatusRank(normEx);
  const rankIn = getGosuslugiStatusRank(normIn);
  if (rankEx > rankIn) {
    return normEx;
  }
  return normIn;
}

function isWorkerMvdNotFound(w: {
  status?: string;
  gosuslugiStatus?: string;
}): boolean {
  const normStatus = normalizeSentGosuslugiStatus(w.gosuslugiStatus);
  return (
    w.status === 'mvd_not_found' ||
    /не найден[ыо]?\s+в\s+базе\s+мвд/i.test(normStatus)
  );
}

function isWorkerAlreadySentToGosuslugi(w: {
  status?: string;
  applicationNo?: string;
  gosuslugiStatus?: string;
  pdfFilename?: string;
}): boolean {
  const normStatus = normalizeSentGosuslugiStatus(w.gosuslugiStatus);
  if (w.status === 'error' || w.status === 'mvd_not_found' || /^ошибк|не найден[ыо]?\s+в\s+базе\s+мвд/i.test(normStatus)) {
    return false;
  }
  if (w.status === 'success') return true;
  if (w.applicationNo && String(w.applicationNo).trim() !== '') return true;
  if (w.pdfFilename && String(w.pdfFilename).trim() !== '') return true;
  if (
    normStatus &&
    /отправлен|зарегистрирован|оказан|исполнен|принят|промежуточн|обработк|PDF не скачан/i.test(
      normStatus
    )
  ) {
    return true;
  }
  return false;
}

function isWorkerOkazana(w: { gosuslugiStatus?: string }): boolean {
  const normStatus = normalizeSentGosuslugiStatus(w.gosuslugiStatus);
  return /оказан|исполнен|принят/i.test(normStatus);
}

const GosuslugiAnalyticsPanel = dynamic(() => import('./GosuslugiAnalyticsView'), { ssr: false });

export default function GosuslugiVksView({
  initialSubTab,
}: {
  initialSubTab?: 'vks' | 'hiring' | 'dismissal' | 'registration' | 'analytics';
} = {}) {
  const { user, isAdmin, showPermissionDenied, showSalaryPdfPermissionDenied } = useAuth();
  const { lang } = useLanguage();
  const [serviceTab, setServiceTab] = useState<'vks' | 'hiring' | 'dismissal' | 'registration' | 'analytics'>(
    initialSubTab || 'vks'
  );
  useEffect(() => {
    if (initialSubTab) setServiceTab(initialSubTab);
  }, [initialSubTab]);

  const requireWritePermission = (actionLabelTr: string, actionLabelRu?: string): boolean => {
    if (user?.role === 'viewer') {
      showPermissionDenied({ actionLabelTr, actionLabelRu });
      return false;
    }
    return true;
  };

  const canDownloadExcel = user?.role === 'admin' || user?.role === 'hr_specialist';

  const requireExcelDownloadPermission = (actionLabelTr: string, actionLabelRu?: string): boolean => {
    if (!canDownloadExcel) {
      showPermissionDenied({
        actionLabelTr,
        actionLabelRu,
        titleTr: 'Yetkisiz İşlem — Admin veya Personelci Yetkisi Gerekli',
        titleRu: 'Недостаточно прав — Требуется роль Администратора или Кадровика',
        messageTr:
          'Gosuslugi robotları sayfasında Excel indirme işlemi yalnızca Admin ve Personelci (İK Uzmanı) rollerine sahip kullanıcılar tarafından yapılabilir.',
        messageRu:
          'Выгрузка Excel на странице роботов Госуслуг доступна только пользователям с ролью Администратора (Admin) или Кадровика (HR).',
      });
      return false;
    }
    return true;
  };

  const requireAdminPermission = (actionLabelTr: string, actionLabelRu?: string): boolean => {
    if (!isAdmin) {
      showPermissionDenied({ actionLabelTr, actionLabelRu });
      return false;
    }
    return true;
  };

  const [activeBridgeUrl, setActiveBridgeUrl] = useState(BRIDGE_URLS[0]);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>({
    status: 'offline',
    running: false,
    chrome_ready: false,
    total: 0,
    processed: 0,
    success: 0,
    errors: 0,
    active_worker_code: null,
    active_worker_name: null,
    waiting_for_manual: false,
    manual_message: null,
    completed_codes: [],
    error_codes: [],
    logs: [],
  });

  // Global PAD Form Configuration (Default view resolves to last completed quarter, e.g. 2026 Q3 until 31.12.2026 passes)
  const [periodStart, setPeriodStart] = useState('01.07.2026');
  const [periodEnd, setPeriodEnd] = useState('30.09.2026');
  const [periodCode, setPeriodCode] = useState('2026-3');
  const [selectedQuarter, setSelectedQuarter] = useState<string>('');
  const selectedQuarterRef = useRef<string>('');
  const [selectedQuarterStatus, setSelectedQuarterStatus] = useState<'active' | 'archived' | 'planned'>('archived');
  const [isArchivedQuarter, setIsArchivedQuarter] = useState<boolean>(false);
  const [isToggling15Min, setIsToggling15Min] = useState<boolean>(false);
  const [isArchivingQuarter, setIsArchivingQuarter] = useState<boolean>(false);
  const [isActivatingQuarter, setIsActivatingQuarter] = useState<boolean>(false);
  const [showAddQuarterModal, setShowAddQuarterModal] = useState<boolean>(false);
  const [quarterOverview, setQuarterOverview] = useState<{
    activeQuarter: string;
    defaultQuarter: string;
    defaultLabelTr: string;
    defaultLabelRu: string;
    activeLabelTr: string;
    activeLabelRu: string;
    shortLabelTr: string;
    shortLabelRu: string;
    periodStart: string;
    periodEnd: string;
    nextQuarterCode: string;
    suggestedNextQuarterCode?: string;
    notifications15MinEnabled: boolean;
    activeMasterCount: number;
    activeSentCount: number;
    archives: Array<{
      quarter_code: string;
      quarter_label: string;
      period_start: string;
      period_end: string;
      master_count: number;
      sent_count: number;
      completed_count: number;
    }>;
    quarters?: Array<{
      quarter_code: string;
      year: number;
      quarter: number;
      quarter_label: string;
      quarter_label_ru: string;
      short_label_tr: string;
      short_label_ru: string;
      period_start: string;
      period_end: string;
      has_ended: boolean;
      is_active: boolean;
      is_archived: boolean;
      status: 'active' | 'archived' | 'planned';
      master_count: number;
      sent_count: number;
      completed_count: number;
    }>;
  } | null>(null);
  const [workAddress, setWorkAddress] = useState(
    '626150, обл. Тюменская, г. Тобольск, тер. Восточный промышленный район, кв-л. 5-й'
  );
  const [postalCode, setPostalCode] = useState('626150');
  const [expectedCompanyName, setExpectedCompanyName] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('pondera_gosuslugi_expected_company') || 'ООО "ПОНДЕРА-ИНДУСТРИ"';
    }
    return 'ООО "ПОНДЕРА-ИНДУСТРИ"';
  });
  useEffect(() => {
    if (typeof window !== 'undefined' && expectedCompanyName.trim()) {
      localStorage.setItem('pondera_gosuslugi_expected_company', expectedCompanyName.trim());
    }
  }, [expectedCompanyName]);
  const [ufmsDept] = useState('ОТДЕЛ ВНЕШНЕЙ ТРУДОВОЙ МИГРАЦИИ УВМ ГУ МВД РОССИИ ПО Г. МОСКВЕ');
  const [showConfigPanel, setShowConfigPanel] = useState(false);
  const [showAgentGuide, setShowAgentGuide] = useState(false);
  const [showRobotWidget, setShowRobotWidget] = useState(false);

  const [workers, setWorkers] = useState<GosuslugiVksWorkerRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [pastedSicils, setPastedSicils] = useState<string[]>([]);
  const pastedSicilLookup = useMemo(() => buildSicilLookupSet(pastedSicils), [pastedSicils]);
  const [queueFilter, setQueueFilter] = useState<QueueFilterMode>('all');
  const [isLoadingDb, setIsLoadingDb] = useState(false);
  const [isLaunchingChrome, setIsLaunchingChrome] = useState(false);
  const [isStartingRobot, setIsStartingRobot] = useState(false);
  const [isStoppingRobot, setIsStoppingRobot] = useState(false);
  const [isTogglingPause, setIsTogglingPause] = useState(false);
  const [isCheckingStatuses, setIsCheckingStatuses] = useState(false);
  const [isUploadingExcel, setIsUploadingExcel] = useState(false);
  const [sendPdfMode, setSendPdfMode] = useState<'no_pdf' | 'with_pdf'>('no_pdf');
  const [statusPdfMode, setStatusPdfMode] = useState<'no_pdf' | 'with_pdf' | 'single'>('no_pdf');
  const [showSingleStatusSearchModal, setShowSingleStatusSearchModal] = useState(false);
  const [singleSearchScope, setSingleSearchScope] = useState<'pending_only' | 'all_from_start'>('pending_only');
  const [captureStatusScreenshots, setCaptureStatusScreenshots] = useState(false);
  const [mvdCooldownSeconds, setMvdCooldownSeconds] = useState(0);
  const [savedSubmissions, setSavedSubmissions] = useState<Record<string, GosuslugiSubmissionEntry>>({});
  const syncedAppsRef = useRef<Set<string>>(new Set());
  const uploadedPdfsRef = useRef<Set<string>>(new Set());
  const archivedAppsRef = useRef<Set<string>>(new Set());
  const reopenedSicilsRef = useRef<Set<string>>(new Set());

  // Central Backend Master VKS List (3,088 records & 4-Computer Queue Partitioning)
  const [masterSummary, setMasterSummary] = useState<{
    totalMaster: number;
    totalPdf?: number;
    totalStatusPdf?: number;
    computers: Record<
      number,
      {
        total: number;
        sent: number;
        error: number;
        pending: number;
        minRow: number;
        maxRow: number;
      }
    >;
  } | null>(null);
  const [activeComputerFilter, setActiveComputerFilter] = useState<'all' | '1' | '2' | '3' | '4'>('all');
  const [isLoadingMaster, setIsLoadingMaster] = useState(true);
  const [isSplittingMaster, setIsSplittingMaster] = useState(false);
  const [isRetryingErrors, setIsRetryingErrors] = useState(false);
  const [tablePage, setTablePage] = useState(1);
  const [tablePageSize, setTablePageSize] = useState(100);

  // Mail.ru IMAP Background Status Checker State
  const [showMailRuModal, setShowMailRuModal] = useState(false);
  const [mailRuEmail, setMailRuEmail] = useState('');
  const [mailRuPassword, setMailRuPassword] = useState('');
  const [mailRuHasPassword, setMailRuHasPassword] = useState(false);
  const [mailRuAutoSync, setMailRuAutoSync] = useState(true);
  const [mailRuLastSyncAt, setMailRuLastSyncAt] = useState('');
  const [mailRuLastResult, setMailRuLastResult] = useState('');
  const [mailRuEvents, setMailRuEvents] = useState<
    Array<{
      id: number;
      application_no: string;
      service_title?: string;
      gosuslugi_status: string;
      status_detail?: string;
      email_date?: string;
      order_url?: string;
      folder_name?: string;
      synced_at?: string;
      sicil_no?: string;
      worker_name?: string;
    }>
  >([]);
  const [isSyncingMailRu, setIsSyncingMailRu] = useState(false);

  const [toastMsg, setToastMsg] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const terminalEndRef = useRef<HTMLDivElement>(null);

  const triggerExcelFileSelect = () => {
    if (!requireWritePermission('VKS Excel Yükle', 'Загрузка Excel ВКС')) return;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const showNotice = (type: 'success' | 'error' | 'info', text: string) => {
    setToastMsg({ type, text });
    setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  };

  const sanitizePdfForAppNo = (filename?: string, appNo?: string): string => {
    const fn = String(filename || '').trim();
    if (!fn) return '';
    const targetApp = String(appNo || '').trim();
    if (!targetApp) return fn;
    const m = fn.match(/(?:^|[_-])([789]\d{9})(?:[_.-]|$)/);
    if (m && m[1] !== targetApp) return '';
    return fn;
  };

  const refreshSavedSubmissionsFromDb = async (
    quarterOverride?: string
  ): Promise<Record<string, GosuslugiSubmissionEntry>> => {
    try {
      const qVal = quarterOverride ?? selectedQuarterRef.current;
      const qQuery = qVal ? `&quarter=${encodeURIComponent(qVal)}` : '';
      const res = await fetch(`/api/gosuslugi/submissions?type=VKS_SALARY${qQuery}`);
      if (!res.ok) return savedSubmissions;
      const json = await res.json();
      if (json.quarterOverview) {
        setQuarterOverview(json.quarterOverview);
      }
      if (Array.isArray(json.archivedAppNos)) {
        for (const a of json.archivedAppNos) {
          const cleanA = String(a || '').trim();
          if (cleanA) archivedAppsRef.current.add(cleanA);
        }
      }
      if (json.success && Array.isArray(json.data)) {
        const bySicil: Record<string, GosuslugiSubmissionEntry> = {};
        for (const rawRow of json.data as GosuslugiSubmissionEntry[]) {
          const row = {
            ...rawRow,
            gosuslugi_status: normalizeSentGosuslugiStatus(rawRow.gosuslugi_status),
          };
          if (row.sicil_no) {
            const rawKey = String(row.sicil_no).trim();
            const normKey = normalizeSicilKey(rawKey);
            for (const key of normKey && normKey !== rawKey ? [rawKey, normKey] : [rawKey]) {
              const existing = bySicil[key];
              const exNum = existing?.application_no && /^\d+$/.test(existing.application_no) ? Number(existing.application_no) : 0;
              const rowNum = row.application_no && /^\d+$/.test(row.application_no) ? Number(row.application_no) : 0;
              if (!existing || rowNum > exNum || (!existing.application_no && row.application_no)) {
                bySicil[key] = row;
              }
            }
          }
          if (row.application_no) {
            bySicil[`app:${row.application_no}`] = row;
            syncedAppsRef.current.add(`${row.application_no}:${row.gosuslugi_status || ''}`);
          }
        }
        setSavedSubmissions(bySicil);
        setWorkers((prev) =>
          prev.length === 0
            ? prev
            : prev.map((w) => {
            const sicilKey = String(w.sicil || '').trim();
            const codeKey = String(w.code || w.sicil || '').trim();
            const normKey = normalizeSicilKey(sicilKey || codeKey);
            const subByCode =
              (sicilKey ? bySicil[sicilKey] : undefined) ||
              (normKey ? bySicil[normKey] : undefined) ||
              (codeKey ? bySicil[codeKey] : undefined);
            const subByApp =
              w.applicationNo && !archivedAppsRef.current.has(w.applicationNo)
                ? bySicil[`app:${w.applicationNo}`]
                : undefined;
            const matchedSub =
              (doesSubMatchWorker(subByCode, w) ? subByCode : undefined) || subByApp;
            const isRowValid = validateVksWorkerRecord(w, lang === 'ru' ? 'ru' : 'tr').isValid;
            if (!matchedSub) {
              if (
                w.status === 'error' ||
                w.status === 'mvd_not_found' ||
                (w.applicationNo && archivedAppsRef.current.has(w.applicationNo)) ||
                /^ошибк|отказан|зарегистрирован|промежуточн|не найден/i.test(w.gosuslugiStatus || '')
              ) {
                return {
                  ...w,
                  applicationNo: '',
                  gosuslugiStatus: undefined,
                  pdfFilename: undefined,
                  status: 'pending',
                  selected: isRowValid,
                };
              }
              if (!isRowValid && w.selected) {
                return { ...w, selected: false };
              }
              return w;
            }
            const nextAppNo = matchedSub.application_no || '';
            const nextGosStatus = normalizeSentGosuslugiStatus(
              matchedSub.gosuslugi_status || w.gosuslugiStatus || 'Отправлено'
            );
            const nextPdf =
              sanitizePdfForAppNo(matchedSub.pdf_filename || '', nextAppNo) ||
              sanitizePdfForAppNo(w.pdfFilename, nextAppNo) ||
              '';
            const nextStatusPdf =
              sanitizePdfForAppNo(matchedSub.status_pdf_filename, nextAppNo) ||
              sanitizePdfForAppNo(w.statusPdfFilename, nextAppNo) ||
              '';
            const alreadySent = isWorkerAlreadySentToGosuslugi({
              status: w.status === 'success' ? 'success' : undefined,
              applicationNo: nextAppNo,
              gosuslugiStatus: nextGosStatus,
              pdfFilename: nextPdf,
            });
            const isMvdNotFound = !alreadySent && /не найден[ыо]?\s+в\s+базе\s+мвд/i.test(nextGosStatus);
            const isErr = !alreadySent && !isMvdNotFound && /^ошибк/i.test(nextGosStatus);
            const nextStatus = alreadySent
              ? 'success'
              : isMvdNotFound
              ? 'mvd_not_found'
              : isErr
              ? 'error'
              : 'pending';
            const nextSelected =
              alreadySent || isMvdNotFound || !isRowValid
                ? false
                : isErr && w.status !== 'error'
                ? false
                : w.selected;
            if (
              (w.applicationNo || '') === nextAppNo &&
              (w.gosuslugiStatus || '') === nextGosStatus &&
              (w.pdfFilename || '') === nextPdf &&
              (w.statusPdfFilename || '') === (nextStatusPdf || '') &&
              w.status === nextStatus &&
              w.selected === nextSelected
            ) {
              return w;
            }
            return {
              ...w,
              applicationNo: nextAppNo,
              gosuslugiStatus: nextGosStatus,
              pdfFilename: nextPdf,
              statusPdfFilename: nextStatusPdf || undefined,
              status: nextStatus,
              selected: nextSelected,
            };
          })
        );
        return bySicil;
      }
    } catch {
      // Silent fallback
    }
    return savedSubmissions;
  };

  const refreshMasterListSummary = async (quarterOverride?: string) => {
    try {
      const qVal = quarterOverride ?? selectedQuarterRef.current;
      const qQuery = qVal ? `&quarter=${encodeURIComponent(qVal)}` : '';
      const res = await fetch(`/api/gosuslugi/master-list?summaryOnly=1${qQuery}`);
      if (!res.ok) return;
      const json = await res.json();
      if (json.quarterOverview) {
        setQuarterOverview(json.quarterOverview);
      }
      if (json.success && json.computers) {
        setMasterSummary({
          totalMaster: json.totalMaster || 0,
          totalPdf: json.summary?.totalPdf ?? 0,
          totalStatusPdf: json.summary?.totalStatusPdf ?? 0,
          computers: json.computers,
        });
      }
    } catch {
      // Silent fallback
    }
  };

  // Load saved Gosuslugi application numbers and Mail.ru config from Pondera HR DB,
  // and poll every 15 seconds so multiple computers see newly submitted applications in real time
  useEffect(() => {
    let initialComp: 'all' | '1' | '2' | '3' | '4' = 'all';
    try {
      const savedComp = localStorage.getItem('pondera_vks_computer_filter_v1');
      if (savedComp && ['all', '1', '2', '3', '4'].includes(savedComp)) {
        initialComp = savedComp as 'all' | '1' | '2' | '3' | '4';
        setActiveComputerFilter(initialComp);
      }
      localStorage.removeItem('pondera_vks_active_workers_v1');
    } catch {
      // Ignore localStorage quota/parse issues
    }
    handleLoadFromMasterList(initialComp, 'all', true);
    fetch('/api/gosuslugi/mail-sync')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.success) {
          if (json.config) {
            setMailRuEmail(json.config.email || '');
            setMailRuHasPassword(Boolean(json.config.has_password));
            setMailRuAutoSync(Boolean(json.config.auto_sync_enabled));
            setMailRuLastSyncAt(json.config.last_sync_at || '');
            setMailRuLastResult(json.config.last_sync_result || '');
          }
          if (Array.isArray(json.events)) {
            setMailRuEvents(json.events);
          }
        }
      })
      .catch(() => {});

    const multiPcSyncTimer = setInterval(() => {
      refreshSavedSubmissionsFromDb();
      refreshMasterListSummary();
    }, 15000);
    return () => clearInterval(multiPcSyncTimer);
  }, []);

  const handleSyncMailRu = async (silent = false) => {
    if (!mailRuEmail && !mailRuHasPassword) {
      if (!silent) setShowMailRuModal(true);
      return;
    }
    setIsSyncingMailRu(true);
    try {
      const res = await fetch('/api/gosuslugi/mail-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: mailRuEmail,
          app_password: mailRuPassword || undefined,
          auto_sync_enabled: mailRuAutoSync,
        }),
      });
      const json = await res.json();
      if (json.success) {
        if (mailRuPassword) {
          setMailRuHasPassword(true);
          setMailRuPassword('');
        }
        setMailRuLastSyncAt(json.lastSyncAt || '');
        setMailRuLastResult(json.summary || '');
        if (Array.isArray(json.events)) {
          setMailRuEvents(json.events);
        }
        await refreshSavedSubmissionsFromDb();
        if (!silent) {
          showNotice(
            'success',
            lang === 'ru'
              ? `Почта Mail.ru проверена (Входящие + Спам): найдено заявлений — ${json.uniqueApplications}, обновлено статусов — ${json.updatedSubmissions}!`
              : `Mail.ru (Gelen Kutusu + Spam) kontrol edildi: ${json.uniqueApplications} başvuru bulundu, ${json.updatedSubmissions} kayıt güncellendi!`
          );
        }
      } else if (!silent) {
        showNotice('error', json.message || 'Mail.ru bağlantı hatası.');
      }
    } catch {
      if (!silent) {
        showNotice(
          'error',
          lang === 'ru'
            ? 'Ошибка подключения к сервису синхронизации Mail.ru.'
            : 'Mail.ru senkronizasyon servisine bağlanılamadı.'
        );
      }
    } finally {
      setIsSyncingMailRu(false);
    }
  };

  // Persist active computer filter in localStorage so browser refresh (F5) remembers which PC tab is active
  useEffect(() => {
    try {
      localStorage.setItem('pondera_vks_computer_filter_v1', activeComputerFilter);
    } catch {
      // Ignore storage quota warnings
    }
  }, [activeComputerFilter]);

  // Automatic background Mail.ru check every 3 minutes when configured and enabled
  useEffect(() => {
    if (!mailRuHasPassword || !mailRuAutoSync) return;
    const timer = setInterval(() => {
      handleSyncMailRu(true);
    }, 180000);
    return () => clearInterval(timer);
  }, [mailRuHasPassword, mailRuAutoSync, mailRuEmail]);

  const handleLinkMailApplicationToWorker = async (
    appNo: string,
    gosStatus: string,
    workerId: string
  ) => {
    const targetW = workers.find((w) => w.id === workerId);
    if (!targetW || !appNo) return;
    const fullWorkerName = [targetW.lastName, targetW.firstName, targetW.middleName]
      .filter((p) => p && p.trim().toLowerCase() !== 'нет')
      .join(' ')
      .trim();
    try {
      await fetch('/api/gosuslugi/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: [
            {
              sicil_no: targetW.sicil || targetW.code,
              worker_name: fullWorkerName || `${targetW.lastName} ${targetW.firstName}`.trim(),
              citizenship: targetW.citizenship,
              notification_type: 'vks_salary',
              period_code: periodCode,
              application_no: appNo,
              gosuslugi_status: gosStatus || 'Заявление зарегистрировано',
            },
          ],
        }),
      });
      await refreshSavedSubmissionsFromDb();
      const syncRes = await fetch('/api/gosuslugi/mail-sync');
      if (syncRes.ok) {
        const sj = await syncRes.json();
        if (Array.isArray(sj.events)) setMailRuEvents(sj.events);
      }
      showNotice(
        'success',
        lang === 'ru'
          ? `Заявление № ${appNo} привязано к сотруднику ${fullWorkerName} (${targetW.sicil})!`
          : `Başvuru № ${appNo}, ${fullWorkerName} (${targetW.sicil}) personeline bağlandı!`
      );
    } catch {
      showNotice('error', 'Привязка не удалась.');
    }
  };

  // Format YYYY-MM-DD or Excel serial date to DD.MM.YYYY
  const formatDateRu = (val: any): string => {
    if (!val && val !== 0) return '';
    const numVal = typeof val === 'number' ? val : /^\d{5}$/.test(String(val).trim()) ? Number(val) : NaN;
    if (!Number.isNaN(numVal) && numVal > 10000 && numVal < 80000) {
      const utcDays = Math.floor(numVal - 25569);
      const d = new Date(utcDays * 86400 * 1000);
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const yyyy = d.getUTCFullYear();
      return `${dd}.${mm}.${yyyy}`;
    }
    const str = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      const [y, m, d] = str.slice(0, 10).split('-');
      return `${d}.${m}.${y}`;
    }
    return str;
  };

  // Compute live validation map for all loaded rows
  const validationMap = useMemo(() => {
    const map: Record<string, VksValidationResult> = {};
    for (const w of workers) {
      map[w.id] = validateVksWorkerRecord(w, lang === 'ru' ? 'ru' : 'tr');
    }
    return map;
  }, [workers, lang]);

  // Apply initial validation when loading rows from Excel or DB:
  // All unsent rows (including re-queued / errored rows) -> selected: true; Already-sent rows -> selected: false
  const applyInitialValidationSelection = (
    list: GosuslugiVksWorkerRecord[],
    customSubmissions?: Record<string, GosuslugiSubmissionEntry>,
    selectErroredRows: boolean = false
  ) => {
    const subsMap = customSubmissions || savedSubmissions;
    let validCnt = 0;
    let invalidCnt = 0;
    const processed = list.map((w) => {
      const sicilKey = String(w.sicil || '').trim();
      const codeKey = String(w.code || w.sicil || '').trim();
      const normKey = normalizeSicilKey(sicilKey || codeKey);
      const candidateSub: GosuslugiSubmissionEntry | undefined =
        (sicilKey ? subsMap[sicilKey] : undefined) ||
        (normKey ? subsMap[normKey] : undefined) ||
        (codeKey ? subsMap[codeKey] : undefined) ||
        (w.applicationNo ? subsMap[`app:${w.applicationNo}`] : undefined);
      const savedSub = doesSubMatchWorker(candidateSub, w) ? candidateSub : undefined;
      const wAppN = w.applicationNo && /^\d+$/.test(w.applicationNo) ? Number(w.applicationNo) : 0;
      const sAppN =
        savedSub?.application_no && /^\d+$/.test(savedSub.application_no)
          ? Number(savedSub.application_no)
          : 0;
      const nextAppNo =
        sAppN >= wAppN
          ? savedSub?.application_no || w.applicationNo
          : w.applicationNo || savedSub?.application_no;
      const nextGosStatus = normalizeSentGosuslugiStatus(
        sAppN > wAppN
          ? savedSub?.gosuslugi_status || 'Отправлено'
          : w.gosuslugiStatus || savedSub?.gosuslugi_status || (savedSub ? 'Отправлено' : '')
      );
      const nextPdf =
        sanitizePdfForAppNo(w.pdfFilename, nextAppNo) ||
        sanitizePdfForAppNo(savedSub?.pdf_filename, nextAppNo) ||
        undefined;
      const nextStatusPdf =
        sanitizePdfForAppNo(w.statusPdfFilename, nextAppNo) ||
        sanitizePdfForAppNo(savedSub?.status_pdf_filename, nextAppNo) ||
        undefined;
      const alreadySent = isWorkerAlreadySentToGosuslugi({
        status: w.status === 'success' ? 'success' : undefined,
        applicationNo: nextAppNo,
        gosuslugiStatus: nextGosStatus,
        pdfFilename: nextPdf,
      });
      const isMvdNotFound =
        !alreadySent &&
        (w.status === 'mvd_not_found' || /не найден[ыо]?\s+в\s+базе\s+мвд/i.test(nextGosStatus));
      const isErr =
        !alreadySent && !isMvdNotFound && (w.status === 'error' || /^ошибк/i.test(nextGosStatus));

      const enriched: GosuslugiVksWorkerRecord = savedSub
        ? {
            ...w,
            applicationNo: nextAppNo,
            gosuslugiStatus: nextGosStatus || 'Отправлено',
            pdfFilename: nextPdf,
            statusPdfFilename: nextStatusPdf,
            status: alreadySent
              ? 'success'
              : isMvdNotFound
              ? 'mvd_not_found'
              : isErr
              ? 'error'
              : w.status,
          }
        : {
            ...w,
            pdfFilename: sanitizePdfForAppNo(w.pdfFilename, w.applicationNo) || undefined,
            statusPdfFilename: sanitizePdfForAppNo(w.statusPdfFilename, w.applicationNo) || undefined,
          };

      const v = validateVksWorkerRecord(enriched, lang === 'ru' ? 'ru' : 'tr');
      if (v.isValid) {
        validCnt++;
      } else {
        invalidCnt++;
      }
      // Only select rows that are unsent, not in 'Данные не найдены в базе МВД', not in 'Ошибка' (unless selectErroredRows is true), AND pass required field validation!
      return {
        ...enriched,
        selected: !alreadySent && !isMvdNotFound && (!isErr || selectErroredRows) && v.isValid,
      };
    });
    return { processed, validCnt, invalidCnt };
  };

  // Poll local RPA Bridge status (http://127.0.0.1:8088/health)
  useEffect(() => {
    let isMounted = true;
    const blockedMismatchedBySicil: Record<string, string> = {
      '902127': '8324568212',
      '941180': '8286574341',
      '937975': '8294240592',
      '934977': '8310552187',
      '927061': '8311177673',
      '937851': '8290698264',
      '941976': '8287106492',
      '938730': '8287534774',
      '940683': '8291445402',
      '938390': '8291785562',
      '935934': '8304165921',
      '930970': '8304949515',
      '937133': '8291182665',
      '931095': '8306890167',
      '937526': '8292385071',
      '900701': '8303416245',
      '929073': '8306932902',
      '941091': '8306428687',
      '900088': '8303994182',
      '938033': '8316624567',
      '931246': '8291571654',
      '937909': '8291937845',
      '902773': '8317594914',
      '935312': '8316021625',
      '938789': '8291098061',
      '931391': '8291264938',
      '936243': '8307402667',
      '932622': '8305657900',
      '939622': '8288949057',
      '936545': '8305756556',
      '933532': '8284206508',
      '937332': '8284083499',
      '941737': '8269035605',
    };
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    const checkBridge = async () => {
      for (const url of BRIDGE_URLS) {
        try {
          const res = await fetch(`${url}/health`, {
            method: 'GET',
            signal: AbortSignal.timeout(900),
          });
          if (res.ok) {
            const data: BridgeStatus = await res.json();
            if (isMounted) {
              setActiveBridgeUrl(url);
              setBridgeStatus(data);
              if (typeof data.mvd_cooldown_remaining === 'number' && data.mvd_cooldown_remaining > 0) {
                setMvdCooldownSeconds(data.mvd_cooldown_remaining);
              } else if (!data.mvd_cooldown_remaining && !data.mvd_cooldown_message) {
                setMvdCooldownSeconds(0);
              }

              // Sync any newly registered applications or updated statuses from RPA bridge to Pondera DB
              const validBridgeSubs =
                data.submissions && Object.keys(data.submissions).length > 0
                  ? Object.values(data.submissions)
                      .map((s) => ({
                        ...s,
                        gosuslugi_status: normalizeSentGosuslugiStatus(s.gosuslugi_status),
                      }))
                      .filter((s) => {
                        const appNo = String(s.application_no || '').trim();
                        const sicNo = String(s.sicil_no || '').trim();
                        const st = String(s.gosuslugi_status || '').trim();
                        const pdfFn = String(s.pdf_filename || '').trim();
                        const subAt = String(s.submitted_at || '').trim();
                        if (appNo && archivedAppsRef.current.has(appNo)) return false;
                        if (sicNo && appNo && blockedMismatchedBySicil[sicNo] === appNo) return false;
                        if (sicNo && reopenedSicilsRef.current.has(sicNo) && !data.running) return false;
                        if (/^829[567]\d{6}$/.test(appNo) && /отказан/i.test(st)) return false;
                        if (!appNo && /^ошибк/i.test(st)) return false;
                        if (
                          !pdfFn &&
                          (st === 'Отправлено (PDF не скачан)' || st === 'Отправлено') &&
                          subAt !== '' &&
                          subAt < '2026-10-26 10:15:00' &&
                          (!/^\d{10}$/.test(appNo) || Number(appNo) < 8320000000)
                        ) {
                          return false;
                        }
                        return true;
                      })
                      .sort((a, b) => {
                        const na = /^\d+$/.test(String(a.application_no || '')) ? Number(a.application_no) : 0;
                        const nb = /^\d+$/.test(String(b.application_no || '')) ? Number(b.application_no) : 0;
                        return nb - na;
                      })
                  : [];

              let hasUnsyncedBridgeSubs = false;
              if (validBridgeSubs.length > 0) {
                const subValues = validBridgeSubs;
                const unsynced = subValues.filter((s) => {
                  const keyId = s.application_no || s.sicil_no || '';
                  if (!keyId) return false;
                  const sig = `${keyId}:${s.gosuslugi_status || ''}:${s.pdf_filename || ''}:${s.status_pdf_filename || ''}`;
                  if (syncedAppsRef.current.has(sig)) return false;
                  syncedAppsRef.current.add(sig);
                  return true;
                });

                if (unsynced.length > 0) {
                  hasUnsyncedBridgeSubs = true;
                  setSavedSubmissions((prev) => {
                    const next = { ...prev };
                    for (const s of unsynced) {
                      if (s.sicil_no) {
                        const k = String(s.sicil_no);
                        const ex = next[k];
                        const exN = ex?.application_no && /^\d+$/.test(ex.application_no) ? Number(ex.application_no) : 0;
                        const sN = s.application_no && /^\d+$/.test(s.application_no) ? Number(s.application_no) : 0;
                        if (!ex || sN >= exN) {
                          next[k] = s;
                        }
                      }
                      if (s.application_no) next[`app:${s.application_no}`] = s;
                    }
                    return next;
                  });
                  fetch('/api/gosuslugi/submissions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ records: unsynced }),
                  }).catch(() => {});
                }

                // Also sync any downloaded PDF receipts AND Status A4 PDFs to central server storage so other PCs can download them
                for (const s of subValues) {
                  for (const candidateFn of [s.pdf_filename, s.status_pdf_filename]) {
                    if (candidateFn && !uploadedPdfsRef.current.has(candidateFn)) {
                      uploadedPdfsRef.current.add(candidateFn);
                      fetch(`${url}/pdf-base64?file=${encodeURIComponent(candidateFn)}`)
                        .then((r) => (r.ok ? r.json() : null))
                        .then((pdfJson) => {
                          if (pdfJson?.success && pdfJson.pdf_base64) {
                            return fetch('/api/gosuslugi/pdf', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                filename: pdfJson.filename || candidateFn,
                                pdf_base64: pdfJson.pdf_base64,
                                application_no: s.application_no || '',
                                sicil_no: s.sicil_no || '',
                              }),
                            });
                          }
                          return null;
                        })
                        .catch(() => {});
                    }
                  }
                }
              }

              // When robot is NOT running and no new submissions arrived from the bridge,
              // only clear any stuck 'processing' badge and NEVER overwrite user checkbox selections or server queue state!
              if (!data.running && !hasUnsyncedBridgeSubs) {
                setWorkers((prev) =>
                  prev.some((w) => w.status === 'processing')
                    ? prev.map((w) => (w.status === 'processing' ? { ...w, status: 'pending' } : w))
                    : prev
                );
              } else {
                setWorkers((prev) =>
                  prev.map((w) => {
                    const codeKey = w.code || w.sicil;
                    let nextW = w;
                    const isErrored = Boolean(
                      data.running &&
                        (!data.mode || data.mode === 'vks') &&
                        data.error_codes &&
                        codeKey &&
                        data.error_codes.includes(codeKey)
                    );

                    if (validBridgeSubs.length > 0) {
                      const matchedSub = validBridgeSubs.find((s) =>
                        doesSubMatchWorker(s, w)
                      );
                      if (matchedSub) {
                        const wAppNum = w.applicationNo && /^\d+$/.test(w.applicationNo) ? Number(w.applicationNo) : 0;
                        const mAppNum = matchedSub.application_no && /^\d+$/.test(matchedSub.application_no) ? Number(matchedSub.application_no) : 0;
                        if (wAppNum > 0 && mAppNum > 0 && mAppNum < wAppNum) {
                          return nextW;
                        }
                        const nextAppNo =
                          mAppNum >= wAppNum
                            ? matchedSub.application_no || w.applicationNo
                            : w.applicationNo;
                        const nextGosStatus =
                          mAppNum > wAppNum
                            ? matchedSub.gosuslugi_status || 'Отправлено'
                            : pickBetterGosuslugiStatus(w.gosuslugiStatus, matchedSub.gosuslugi_status) ||
                              (isErrored ? '' : 'Отправлено');
                        const nextPdf =
                          sanitizePdfForAppNo(matchedSub.pdf_filename, nextAppNo) ||
                          sanitizePdfForAppNo(w.pdfFilename, nextAppNo) ||
                          undefined;
                        const nextStatusPdf =
                          sanitizePdfForAppNo(matchedSub.status_pdf_filename, nextAppNo) ||
                          sanitizePdfForAppNo(w.statusPdfFilename, nextAppNo) ||
                          undefined;
                        const alreadySent = isWorkerAlreadySentToGosuslugi({
                          applicationNo: nextAppNo,
                          gosuslugiStatus: nextGosStatus,
                          pdfFilename: nextPdf,
                        });
                        const isSubMvdNotFound =
                          !alreadySent &&
                          /не найден[ыо]?\s+в\s+базе\s+мвд/i.test(String(nextGosStatus || '').trim());
                        const isSubErr =
                          !alreadySent &&
                          !isSubMvdNotFound &&
                          (isErrored || /^ошибк/i.test(String(nextGosStatus || '').trim()));
                        if (
                          nextAppNo !== w.applicationNo ||
                          nextGosStatus !== w.gosuslugiStatus ||
                          nextPdf !== w.pdfFilename ||
                          nextStatusPdf !== w.statusPdfFilename ||
                          ((alreadySent || isSubErr || isSubMvdNotFound) && w.selected)
                        ) {
                          nextW = {
                            ...nextW,
                            applicationNo: nextAppNo,
                            gosuslugiStatus: nextGosStatus,
                            pdfFilename: nextPdf,
                            statusPdfFilename: nextStatusPdf,
                            status: isSubMvdNotFound
                              ? 'mvd_not_found'
                              : isSubErr
                              ? 'error'
                              : 'success',
                            selected:
                              alreadySent || isSubErr || isSubMvdNotFound ? false : nextW.selected,
                          };
                        }
                      }
                    }

                    const isNowSent = isWorkerAlreadySentToGosuslugi(nextW);
                    if (isNowSent) {
                      return nextW.status === 'success' && !nextW.selected
                        ? nextW
                        : { ...nextW, status: 'success', selected: false };
                    }
                    if (
                      data.running &&
                      data.completed_codes &&
                      codeKey &&
                      data.completed_codes.includes(codeKey) &&
                      !reopenedSicilsRef.current.has(codeKey)
                    ) {
                      return nextW.status === 'success' && !nextW.selected
                        ? nextW
                        : { ...nextW, status: 'success', selected: false };
                    }
                    if (isErrored) {
                      return nextW.status === 'error' && !nextW.selected
                        ? nextW
                        : { ...nextW, status: 'error', selected: false };
                    }
                    const isCurrent =
                      data.running &&
                      ((data.active_worker_code && codeKey === data.active_worker_code) ||
                        (data.active_worker_name &&
                          `${w.lastName} ${w.firstName}`
                            .toLowerCase()
                            .includes(data.active_worker_name.toLowerCase())));
                    if (isCurrent) {
                      return nextW.status === 'processing' ? nextW : { ...nextW, status: 'processing' };
                    }
                    if (!data.running && nextW.status === 'processing') {
                      return { ...nextW, status: 'pending' };
                    }
                    return nextW;
                  })
                );
              }
            }
            if (isMounted) {
              pollTimer = setTimeout(checkBridge, 1500);
            }
            return;
          }
        } catch {
          // Try next local URL
        }
      }
      if (isMounted) {
        setBridgeStatus((prev) =>
          prev.status === 'offline' && !prev.running
            ? prev
            : { ...prev, status: 'offline', running: false }
        );
        pollTimer = setTimeout(checkBridge, 4000);
      }
    };

    checkBridge();
    return () => {
      isMounted = false;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, []);

  // Smooth 1-second local countdown tick for MVD 10-minute cooldown timer
  useEffect(() => {
    if (mvdCooldownSeconds <= 0) return;
    const t = setInterval(() => {
      setMvdCooldownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [mvdCooldownSeconds > 0]);

  // Ensure page starts at the top when opening Gosuslugi view
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  // Auto-scroll ONLY inside the terminal log box (never scroll the main page window!)
  const lastLogSig =
    bridgeStatus.logs.length > 0
      ? `${bridgeStatus.logs.length}:${bridgeStatus.logs[bridgeStatus.logs.length - 1]?.time}:${bridgeStatus.logs[bridgeStatus.logs.length - 1]?.text}`
      : '';
  useEffect(() => {
    const container = terminalEndRef.current?.parentElement;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [lastLogSig]);

  // Load VKS specialists directly from Pondera HR SQLite database
  const handleLoadFromDatabase = async () => {
    if (!requireWritePermission('Sistemden VKS Çek', 'Загрузка ВКС из базы')) return;
    setIsLoadingDb(true);
    try {
      const params = new URLSearchParams({
        permit: 'VKS',
        status: 'all',
        includeDetails: 'true',
        limit: '50000',
      });
      if (user) {
        params.set('userScopeType', user.scope_type);
        params.set('userScopeValue', user.scope_value);
      }

      const res = await fetch(`/api/personnel?${params.toString()}`);
      const json = await res.json();

      if (!json.success || !json.data || json.data.length === 0) {
        showNotice(
          'info',
          lang === 'ru'
            ? 'В базе не найдено активных специалистов ВКС. Попробуйте загрузить Excel.'
            : 'Veritabanında aktif VKS uzmanı bulunamadı. Excel yüklemeyi deneyin.'
        );
        return;
      }

      const pStartParsed = parseStrictDateRu(periodStart);
      const rawMapped: GosuslugiVksWorkerRecord[] = [];

      json.data.forEach((emp: any, idx: number) => {
        const raw = emp.raw || {};
        const exitDateRu = formatDateRu(
          raw['Resmi Çıkış Tarihi'] || raw['Çıkış Tarihi'] || emp.cikis_tarihi
        );
        const exitParsed = parseStrictDateRu(exitDateRu);
        // Skip employees who exited BEFORE the start of the reporting quarter (e.g. before 01.07.2026)
        if (exitParsed.valid && pStartParsed.valid && exitParsed.ts < pStartParsed.ts) {
          return;
        }
        // If employee is not Mevcut and has no valid exitDate in/after the quarter, skip
        const genelDurum = String(emp.genel_durum || raw['Genel Durumu'] || 'Mevcut').trim();
        if (genelDurum !== 'Mevcut' && !exitParsed.valid) {
          return;
        }

        const sicil = String(emp.sicil_no || raw['Sicil No'] || '');
        const rawLastRu = String(raw['Soyadı (Kiril)'] || emp.soyadi || '').trim();
        const lastNameRu = normalizeVksNameRequiredToDot(rawLastRu);
        const firstNameRu = String(raw['Adı (Kiril)'] || emp.adi || '').trim();
        const rawMidRu = String(raw['Baba Adı (Kiril)'] || emp.baba_adi || '').trim();
        const middleNameRu = normalizeVksOptionalPatronymic(rawMidRu);
        const rawNat = String(emp.uyruk || raw['Uyruk'] || 'TURKIYE').toUpperCase();
        const citizenshipRu = CITIZENSHIP_MAP_RU[rawNat] || rawNat;
        const genderRaw = String(emp.cinsiyet || raw['Cinsiyet'] || 'Erkek');
        const genderRu =
          genderRaw.toLowerCase().startsWith('k') || genderRaw.toLowerCase().startsWith('ж')
            ? 'Женский'
            : 'Мужской';

        // Employees hired within Q3 get their contractStartDate as periodStart; exited employees get exitDate as periodEnd
        const contractStartRu = formatDateRu(raw['İş Sözleşmesi Giriş Tarihi'] || emp.ise_giris_tarihi);
        const workerPeriodStart = resolveEffectivePeriodStart(periodStart, periodEnd, contractStartRu);
        const workerPeriodEnd = resolveEffectivePeriodEnd(workerPeriodStart, periodEnd, exitDateRu);
        const slices = computeQuarterMonthSlices(workerPeriodStart, workerPeriodEnd);
        const monthlyBase = formatSalaryWithKopecks('217400.00');
        const m1 = slices[0]?.active ? monthlyBase : '';
        const m2 = slices[1]?.active ? monthlyBase : '';
        const m3 = slices[2]?.active ? monthlyBase : '';
        const totalSalary = sumMonthlySalaries(m1, m2, m3) || monthlyBase;

        rawMapped.push({
          id: `db-vks-${emp.id || idx}`,
          selected: true,
          status: 'pending',
          sicil,
          code: sicil,
          lastName: lastNameRu,
          firstName: firstNameRu,
          middleName: middleNameRu,
          birthDate: formatDateRu(emp.dogum_tarihi || raw['Doğum Tarihi']),
          gender: genderRu,
          citizenship: citizenshipRu,
          placeOfBirth: String(raw['Doğum Yeri'] || citizenshipRu),
          passportSeries: String(raw['Pasaport Seri No'] || ''),
          passportNumber: String(emp.pasaport_no || raw['Pasaport No'] || ''),
          passportIssueDate: formatDateRu(raw['Pasaport Düzenleme Tarihi']),
          passportIssuedBy: String(raw['Pasaportu Veren Makam (Kiril)'] || ''),
          inn: String(emp.inn_no || raw['INN No'] || ''),
          rnrSeries: String(raw['Çalışma Kart Seri No'] || ''),
          rnrNumber: String(raw['Çalışma Kart No'] || ''),
          rnrIssueDate: formatDateRu(
            raw['Çalışma Kart Alış Tarihi'] || raw['Çalışma Kart Başlangıç Tarihi']
          ),
          blankSeries: String(raw['Patent Form Seri No'] || ''),
          blankNumber: String(raw['Patent Form No'] || ''),
          contractDate: formatDateRu(raw['İş Sözleşmesi İmza Tarihi'] || emp.ise_giris_tarihi),
          contractStartDate: formatDateRu(raw['İş Sözleşmesi Giriş Tarihi'] || emp.ise_giris_tarihi),
          contractEndDate: formatDateRu(raw['Çalışma Kart Bitiş Tarihi']),
          workAddress,
          postalCode,
          periodStart: workerPeriodStart,
          periodEnd: workerPeriodEnd,
          exitDate: exitDateRu || undefined,
          month1Salary: m1,
          month2Salary: m2,
          month3Salary: m3,
          salaryAmount: totalSalary,
          position: String(raw['Resmi Görevi'] || raw['Çalışma Kart Görevi'] || 'СПЕЦИАЛИСТ'),
        });
      });

      const { processed, validCnt, invalidCnt } = applyInitialValidationSelection(rawMapped);
      setWorkers(processed);
      setQueueFilter('all');

      if (invalidCnt > 0) {
        showNotice(
          'info',
          lang === 'ru'
            ? `Загружено ${processed.length} ВКС: ${validCnt} готовы к отправке, ${invalidCnt} заблокированы из-за неполных/ошибочных данных.`
            : `${processed.length} VKS yüklendi: ${validCnt} satır işleme hazır, ${invalidCnt} satır eksik/hatalı veri nedeniyle düzeltilene kadar bloke edildi.`
        );
      } else {
        showNotice(
          'success',
          lang === 'ru'
            ? `Загружено ${processed.length} специалистов ВКС — все данные корректны!`
            : `${processed.length} VKS uzmanı yüklendi — tüm veriler eksiksiz ve geçerli!`
        );
      }
    } catch {
      showNotice(
        'error',
        lang === 'ru'
          ? 'Ошибка при загрузке ВКС из базы данных.'
          : 'Veritabanından VKS yüklenirken hata oluştu.'
      );
    } finally {
      setIsLoadingDb(false);
    }
  };

  const handleSwitchQuarterView = async (nextQ: string) => {
    selectedQuarterRef.current = nextQ;
    setSelectedQuarter(nextQ);
    await handleLoadFromMasterList(activeComputerFilter, 'all', true, nextQ);
  };

  const handleToggle15MinNotifications = async () => {
    if (!requireWritePermission('15 Dk Bildirim Ayarı', 'Настройка 15-минутных уведомлений')) return;
    const currentlyEnabled = Boolean(quarterOverview?.notifications15MinEnabled);
    setIsToggling15Min(true);
    try {
      const res = await fetch('/api/gosuslugi/quarters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_15min_notifications',
          enabled: !currentlyEnabled,
        }),
      });
      const json = await res.json();
      if (json?.success) {
        if (json.overview) setQuarterOverview(json.overview);
        showNotice('success', json.message || '15 dakikalık VKS bildirim ayarı güncellendi.');
      } else {
        showNotice('error', json?.message || 'Bildirim ayarı değiştirilemedi.');
      }
    } catch {
      showNotice('error', 'Bildirim ayarı güncellenirken bağlantı hatası oluştu.');
    } finally {
      setIsToggling15Min(false);
    }
  };

  const handleArchiveActiveQuarter = async () => {
    if (!quarterOverview) return;
    const confirmed = window.confirm(
      `${quarterOverview.activeLabelTr} dönemindeki tüm VKS ana listesi (${quarterOverview.activeMasterCount} kayıt) ve başvurular arşivlenerek yeni aktif döneme (${quarterOverview.nextQuarterCode}) geçilecek ve 15 dk bildirimleri durdurulacak.\n\nOnaylıyor musunuz?`
    );
    if (!confirmed) return;

    setIsArchivingQuarter(true);
    try {
      const res = await fetch('/api/gosuslugi/quarters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'archive_and_advance' }),
      });
      const json = await res.json();
      if (json?.success) {
        const nextAct = json.overview?.activeQuarter || 'active';
        selectedQuarterRef.current = nextAct;
        setSelectedQuarter(nextAct);
        if (json.overview) setQuarterOverview(json.overview);
        showNotice('success', json.message || 'Mevcut çeyrek başarıyla arşivlendi.');
        await handleLoadFromMasterList('all', 'all', true, nextAct);
      } else {
        showNotice('error', json?.message || 'Arşivleme işlemi başarısız oldu.');
      }
    } catch {
      showNotice('error', 'Arşivleme sırasında bağlantı hatası oluştu.');
    } finally {
      setIsArchivingQuarter(false);
    }
  };

  const handleActivateSelectedQuarter = async (targetQuarterCode: string) => {
    if (!targetQuarterCode) return;
    const activeCount =
      (quarterOverview?.activeMasterCount || 0) + (quarterOverview?.activeSentCount || 0);
    if (activeCount > 0) {
      const ok = window.confirm(
        `Mevcut aktif dönemde (${quarterOverview?.shortLabelTr}) kayıtlar bulunuyor. Bu kayıtlar arşivlenerek ${targetQuarterCode} aktif çalışma dönemi yapılacaktır. Onaylıyor musunuz?`
      );
      if (!ok) return;
    }
    setIsActivatingQuarter(true);
    try {
      const res = await fetch('/api/gosuslugi/quarters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'activate_quarter', quarterCode: targetQuarterCode }),
      });
      const json = await res.json();
      if (json?.success) {
        selectedQuarterRef.current = targetQuarterCode;
        setSelectedQuarter(targetQuarterCode);
        if (json.overview) setQuarterOverview(json.overview);
        showNotice('success', json.message || `${targetQuarterCode} aktif çalışma dönemi yapıldı.`);
        await handleLoadFromMasterList('all', 'all', true, targetQuarterCode);
      } else {
        showNotice('error', json?.message || 'Dönem aktif edilemedi.');
      }
    } catch {
      showNotice('error', 'Dönem değiştirilirken bağlantı hatası oluştu.');
    } finally {
      setIsActivatingQuarter(false);
    }
  };

  // Load directly from Central Backend Master VKS List (3,088 records partitioned across 4 Computers)
  const handleLoadFromMasterList = async (
    computerFilter: 'all' | '1' | '2' | '3' | '4' = 'all',
    statusFilter: 'all' | 'pending' | 'error' = 'all',
    silent: boolean = false,
    quarterOverride?: string
  ) => {
    const qVal = quarterOverride ?? selectedQuarterRef.current;
    const qQuery = qVal ? `&quarter=${encodeURIComponent(qVal)}` : '';
    setIsLoadingMaster(true);
    setActiveComputerFilter(computerFilter);
    setTablePage(1);
    try {
      const [freshSubs, res] = await Promise.all([
        refreshSavedSubmissionsFromDb(qVal),
        fetch(`/api/gosuslugi/master-list?computer=${computerFilter}&status=${statusFilter}${qQuery}`),
      ]);
      const json = await res.json();
      if (json.selectedQuarter && (!selectedQuarterRef.current || quarterOverride !== undefined)) {
        selectedQuarterRef.current = json.selectedQuarter;
        setSelectedQuarter(json.selectedQuarter);
      }
      if (json.selectedQuarterStatus) {
        setSelectedQuarterStatus(json.selectedQuarterStatus);
      }
      if (json.quarterOverview) {
        setQuarterOverview(json.quarterOverview);
        setIsArchivedQuarter(Boolean(json.isArchivedQuarter));
        if (!json.isArchivedQuarter) {
          setPeriodStart(json.quarterOverview.periodStart || '01.10.2026');
          setPeriodEnd(json.quarterOverview.periodEnd || '31.12.2026');
          setPeriodCode(json.quarterOverview.activeQuarter || '2026-4');
        } else {
          const qMatch =
            (json.quarterOverview.quarters || []).find(
              (q: any) => q.quarter_code === json.selectedQuarter
            ) ||
            (json.quarterOverview.archives || []).find(
              (a: any) => a.quarter_code === json.selectedQuarter
            );
          if (qMatch) {
            setPeriodStart(qMatch.period_start);
            setPeriodEnd(qMatch.period_end);
            setPeriodCode(qMatch.quarter_code);
          }
        }
      }
      if (json.computers) {
        setMasterSummary({
          totalMaster: json.totalMaster || 0,
          totalPdf: json.summary?.totalPdf ?? 0,
          totalStatusPdf: json.summary?.totalStatusPdf ?? 0,
          computers: json.computers,
        });
      }
      if (!json.success || !Array.isArray(json.data) || json.data.length === 0) {
        setWorkers([]);
        if (!silent) {
          showNotice(
            'info',
            lang === 'ru'
              ? 'В активном квартале список ВКС еще не загружен. Вы можете загрузить Excel для нового квартала.'
              : `${json.quarterOverview?.activeLabelTr || '2026 4. Çeyrek'} için henüz VKS listesi yüklenmedi. "Excel Yükle" veya "Sistemden Çek" ile yeni dönem listesini yükleyebilirsiniz.`
          );
        }
        return;
      }

      const rawMapped: GosuslugiVksWorkerRecord[] = json.data.map((item: any, idx: number) => {
        const wRec = item.worker || item || {};
        const sicilVal = String(
          item.sicil_no || item.sicil || wRec.Sicil || wRec.Код || idx + 1
        ).trim();
        const rowPStart =
          formatDateRu(item.periodStart || wRec.НачалоПериода) || periodStart;
        const rowPEnd =
          formatDateRu(item.periodEnd || wRec.КонецПериода) || periodEnd;
        const m1 = formatSalaryWithKopecks(item.month1Salary || wRec['1-месяц'] || '');
        const m2 = formatSalaryWithKopecks(item.month2Salary || wRec['2-месяц'] || '');
        const m3 = formatSalaryWithKopecks(item.month3Salary || wRec['3-месяц'] || '');
        const totSal =
          sumMonthlySalaries(m1, m2, m3) ||
          formatSalaryWithKopecks(item.salaryAmount || wRec.РазмерВыплаты || '');

        return {
          id: `master-vks-${item.row_order || item.rowOrder || idx + 1}-${sicilVal}`,
          selected: true,
          status:
            item.status === 'success'
              ? 'success'
              : item.status === 'mvd_not_found'
              ? 'mvd_not_found'
              : item.status === 'error'
              ? 'error'
              : 'pending',
          sicil: sicilVal,
          code: sicilVal,
          lastName: normalizeVksNameRequiredToDot(item.lastName || wRec.Фамилия),
          firstName: String(item.firstName || wRec.Имя || '').trim(),
          middleName: normalizeVksOptionalPatronymic(item.middleName || wRec.Отчество),
          birthDate: formatDateRu(item.birthDate || wRec.ДатаРождения),
          gender: String(item.gender || wRec.Пол || 'Мужской').trim(),
          citizenship: String(item.citizenship || wRec.ТекущееГражданство || 'Турция').trim(),
          placeOfBirth: String(
            item.placeOfBirth || wRec.МестоРождения || item.citizenship || wRec.ТекущееГражданство || 'Турция'
          ).trim(),
          passportSeries: String(item.passportSeries || wRec.СерияПаспорта || '').trim(),
          passportNumber: String(item.passportNumber || wRec.НомерПаспорта || '').trim(),
          passportIssueDate: formatDateRu(item.passportIssueDate || wRec.ДатаВыдачи),
          passportIssuedBy: String(item.passportIssuedBy || wRec.ПаспортКемВыдан || 'МВД').trim(),
          inn: String(item.inn || wRec.ИНН || '').trim(),
          rnrSeries: String(item.rnrSeries || wRec.Серия || '').trim(),
          rnrNumber: String(item.rnrNumber || wRec.Номер || '').trim(),
          rnrIssueDate: formatDateRu(item.rnrIssueDate || wRec.ДатаВыдачиВКС),
          blankSeries: String(item.blankSeries || wRec.СерийныйНомер1 || '').trim(),
          blankNumber: String(item.blankNumber || wRec.СерийныйНомер2 || '').trim(),
          contractDate: formatDateRu(item.contractDate || wRec.ДатаЗаключения),
          contractStartDate:
            formatDateRu(item.contractStartDate || wRec.ДатаНачалаДействия) ||
            formatDateRu(item.contractDate || wRec.ДатаЗаключения),
          contractEndDate: formatDateRu(item.contractEndDate || wRec.ДатаОканчанияДействия),
          periodStart: rowPStart,
          periodEnd: rowPEnd,
          month1Salary: m1,
          month2Salary: m2,
          month3Salary: m3,
          salaryAmount: totSal,
          position: String(item.position || wRec.Должность || 'СПЕЦИАЛИСТ').trim(),
          workAddress: String(item.workAddress || wRec.АдресРаботы || workAddress).trim(),
          postalCode: String(item.postalCode || wRec.Индекс || postalCode).trim(),
          applicationNo: item.application_no || item.applicationNo || undefined,
          gosuslugiStatus: item.gosuslugi_status || item.gosuslugiStatus || undefined,
          pdfFilename: item.pdf_filename || item.pdfFilename || undefined,
          statusPdfFilename: item.status_pdf_filename || item.statusPdfFilename || undefined,
        };
      });

      const { processed, validCnt, invalidCnt } = applyInitialValidationSelection(
        rawMapped,
        freshSubs,
        statusFilter === 'error'
      );
      setWorkers(processed);
      setQueueFilter(statusFilter === 'error' ? 'error' : 'all');

      const sentInSlice = processed.filter((w) => isWorkerAlreadySentToGosuslugi(w)).length;
      const errInSlice = processed.filter((w) => w.status === 'error').length;
      const readyUnsent = processed.filter((w) => w.selected).length;

      const pcLabel =
        computerFilter === 'all'
          ? lang === 'ru'
            ? 'Все 4 ПК (Общий список)'
            : 'Tüm Liste (4 Bilgisayar)'
          : `Bilgisayar ${computerFilter}`;

      if (!silent) {
        showNotice(
          'success',
          statusFilter === 'error'
            ? lang === 'ru'
              ? `${pcLabel}: в очередь загружено ${processed.length} записей с ошибкой (Ошибка) — отмечено для повторной отправки: ${readyUnsent} (требуют правки данных: ${invalidCnt}).`
              : `${pcLabel}: Hata (Ошибка) veren ${processed.length} kayıt tabloya yüklendi ve tekrar gönderim için seçildi (${readyUnsent} hazır seçili, ${invalidCnt} veri düzeltmesi bekliyor)!`
            : lang === 'ru'
            ? `${pcLabel}: загружено ${processed.length} ВКС (Отправлено: ${sentInSlice}, Готовы к отправке: ${readyUnsent}, Ошибки ГУ: ${errInSlice}, Пропуски данных: ${invalidCnt}).`
            : `${pcLabel}: ${processed.length} VKS yüklendi (Gönderilmiş: ${sentInSlice}, Gönderime Hazır Seçili: ${readyUnsent}, Gosuslugi Hatası: ${errInSlice}, Eksik Veri: ${invalidCnt}).`
        );
      }
    } catch {
      if (!silent) {
        showNotice(
          'error',
          lang === 'ru'
            ? 'Ошибка загрузки центрального списка ВКС.'
            : 'Merkezi VKS listesi yüklenirken hata oluştu.'
        );
      }
    } finally {
      setIsLoadingMaster(false);
    }
  };

  // Partition 3,088 records across 4 Computers (transfer last 500 or 600 from PC 1 -> PC 3 and PC 2 -> PC 4, or equal 4-way split)
  const handleSplit4Computers = async (
    strategy: 'tail_transfer' | 'equal_4',
    tailCount: number = 600
  ) => {
    setIsSplittingMaster(true);
    try {
      const res = await fetch('/api/gosuslugi/master-list', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'split_4_computers',
          strategy,
          tailCount,
        }),
      });
      const json = await res.json();
      if (json.success) {
        await refreshMasterListSummary();
        if (workers.length > 0) {
          await handleLoadFromMasterList(activeComputerFilter, 'all');
        }
        showNotice('success', json.message || '4 bilgisayar kuyruk dağılımı güncellendi!');
      } else {
        showNotice('error', json.message || 'Dağıtım güncellenemedi.');
      }
    } catch {
      showNotice('error', 'Sunucu bağlantı hatası.');
    } finally {
      setIsSplittingMaster(false);
    }
  };

  // Reset 'Ошибка' records and load them directly into the queue table checked & ready to re-send,
  // or reset a single worker's 'Ошибка' status when clicked on a single row
  const handleRetryErrors = async (
    scope: 'all' | 'computer' | 'selected',
    singleWorker?: GosuslugiVksWorkerRecord
  ) => {
    setIsRetryingErrors(true);
    try {
      if (!singleWorker) {
        const compErrCount =
          activeComputerFilter !== 'all' && masterSummary?.computers?.[Number(activeComputerFilter)]
            ? masterSummary.computers[Number(activeComputerFilter)].error
            : -1;
        const targetCompFilter =
          activeComputerFilter !== 'all' && compErrCount === 0 ? 'all' : activeComputerFilter;

        await fetch('/api/gosuslugi/master-list', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'retry_errors',
            scope: targetCompFilter === 'all' ? 'all' : 'computer',
            computer: targetCompFilter !== 'all' ? Number(targetCompFilter) : 0,
            clearFromDb: true,
          }),
        });
        await refreshSavedSubmissionsFromDb();
        await refreshMasterListSummary();
        await handleLoadFromMasterList(targetCompFilter, 'pending', true);
        setQueueFilter('ready');
        showNotice(
          'success',
          lang === 'ru'
            ? 'Записи со статусом «Ошибка» возвращены в очередь и отмечены галочкой для повторной отправки!'
            : 'Hata (Ошибка) veren kayıtlar sıfırlanarak aktif tikli (seçili) olarak tekrar gönderim kuyruğuna alındı!'
        );
        return;
      }

      const sicilsToReset = [String(singleWorker.sicil || singleWorker.code).trim()];

      const res = await fetch('/api/gosuslugi/master-list', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'retry_errors',
          scope: 'selected',
          clearFromDb: true,
          sicils: sicilsToReset,
        }),
      });
      const json = await res.json();
      if (json.success) {
        await refreshSavedSubmissionsFromDb();
        await refreshMasterListSummary();
        const resetSet = new Set(sicilsToReset);
        setWorkers((prev) =>
          prev.map((w) => {
            const codeKey = String(w.sicil || w.code).trim();
            if (w.status === 'error' && resetSet.has(codeKey)) {
              return {
                ...w,
                status: 'pending',
                gosuslugiStatus: undefined,
                selected: true,
              };
            }
            return w;
          })
        );
        showNotice(
          'success',
          json.message || 'Hatalı (Ошибка) kayıt tekrar gönderim için sıraya alındı!'
        );
      } else {
        showNotice('error', json.message || 'Hatalı kayıt sıfırlanamadı.');
      }
    } catch {
      showNotice('error', 'Sunucu bağlantı hatası.');
    } finally {
      setIsRetryingErrors(false);
    }
  };

  // Reopen 'Услуга отказана' (Refused) records and load them directly into the queue table checked & ready to re-send
  const handleReopenRefused = async (scope: 'all' | 'computer' = 'all') => {
    setIsRetryingErrors(true);
    try {
      const res = await fetch('/api/gosuslugi/master-list', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reopen_refused',
          scope,
          computer: activeComputerFilter !== 'all' ? Number(activeComputerFilter) : 0,
        }),
      });
      const json = await res.json();
      if (json.success) {
        await refreshSavedSubmissionsFromDb();
        await refreshMasterListSummary();
        await handleLoadFromMasterList(activeComputerFilter, 'pending', true);
        setQueueFilter('ready');
        showNotice(
          'success',
          json.message ||
            `${json.reopenedCount || 0} Red (Услуга отказана) kaydı tekrar gönderime açıldı ve kuyruğa seçili olarak yüklendi!`
        );
      } else {
        showNotice('error', json.message || 'Red kayıtları tekrar gönderime açılamadı.');
      }
    } catch {
      showNotice('error', 'Sunucu bağlantı hatası.');
    } finally {
      setIsRetryingErrors(false);
    }
  };

  // Reopen any non-'Услуга оказана' sent worker(s) ('Отправлено в ведомство', 'Заявление зарегистрировано', 'Отправлено', 'Услуга отказана')
  // so they immediately become 'Готов к отправке' (checked & ready in queue)
  const handleReopenSentForResend = async (
    targetWorkers: GosuslugiVksWorkerRecord[],
    silentNotice: boolean = false
  ) => {
    if (!requireWritePermission('Tekrar Gönderime Aç', 'Повторная отправка')) return;
    const eligible = targetWorkers.filter((w) => !isWorkerOkazana(w));
    if (eligible.length === 0) return;

    const sicilsToReopen = Array.from(
      new Set(
        eligible
          .map((w) => String(w.sicil || w.code || '').trim())
          .filter(Boolean)
      )
    );
    const appNosToArchive = Array.from(
      new Set(
        eligible
          .map((w) => String(w.applicationNo || '').trim())
          .filter(Boolean)
      )
    );

    for (const appNo of appNosToArchive) {
      archivedAppsRef.current.add(appNo);
    }
    for (const sic of sicilsToReopen) {
      reopenedSicilsRef.current.add(sic);
    }

    const sicilSet = new Set(sicilsToReopen);
    setSavedSubmissions((prev) => {
      const next = { ...prev };
      for (const sic of sicilsToReopen) {
        delete next[sic];
      }
      for (const appNo of appNosToArchive) {
        delete next[`app:${appNo}`];
      }
      return next;
    });

    setWorkers((prev) =>
      prev.map((w) => {
        const codeKey = String(w.sicil || w.code || '').trim();
        if (sicilSet.has(codeKey) && !isWorkerOkazana(w)) {
          return {
            ...w,
            status: 'pending',
            applicationNo: undefined,
            gosuslugiStatus: undefined,
            pdfFilename: undefined,
            statusPdfFilename: undefined,
            selected: true,
          };
        }
        return w;
      })
    );

    if (!silentNotice) {
      showNotice(
        'success',
        lang === 'ru'
          ? `${sicilsToReopen.length} зап. возвращено в очередь («Готов к отправке») и отмечено галочкой для повторной отправки!`
          : `${sicilsToReopen.length} kayıt tekrar gönderime açıldı («İşleme Hazır») ve seçili olarak sıraya alındı!`
      );
    }

    try {
      await Promise.allSettled([
        fetch('/api/gosuslugi/master-list', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'reopen_registered',
            scope: 'selected',
            sicils: sicilsToReopen,
          }),
        }),
        fetch(`${activeBridgeUrl}/purge-sicils`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sicils: sicilsToReopen,
            app_nos: appNosToArchive,
          }),
        }),
      ]);
      await refreshSavedSubmissionsFromDb();
      await refreshMasterListSummary();
    } catch {}
  };

  // Persist a single edited worker row to the central master list & clear its error status if it had 'Ошибка'
  const saveWorkerRowToMasterList = async (w: GosuslugiVksWorkerRecord) => {
    try {
      const payloadRecs = buildPayloadRecords([w]);
      await fetch('/api/gosuslugi/master-list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: payloadRecs,
          mode: 'merge',
          clearErrorsForUpdated: true,
          sourceTag: 'ui_inline_edit',
        }),
      });
      await refreshSavedSubmissionsFromDb();
      await refreshMasterListSummary();
    } catch {
      // Silent background sync
    }
  };

  // Upload & Parse Excel File (supports 34-column HR Master Excel, 28/32-column template, partial fix templates, and 1C exports)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingExcel(true);
    showNotice(
      'info',
      lang === 'ru'
        ? `Чтение и обновление из файла «${file.name}»...`
        : `«${file.name}» dosyası okunuyor ve güncelleniyor...`
    );

    const reader = new FileReader();
    reader.onerror = () => {
      setIsUploadingExcel(false);
      showNotice(
        'error',
        lang === 'ru' ? 'Не удалось прочитать выбранный файл.' : 'Seçilen dosya okunamadı.'
      );
    };
    reader.onload = async (evt) => {
      try {
        const arrayBuf = evt.target?.result;
        if (!arrayBuf) {
          throw new Error('Empty file buffer');
        }
        const wb = XLSX.read(new Uint8Array(arrayBuf as ArrayBuffer), { type: 'array' });

        const headerMarkers = [
          'табельный номер',
          'табельный',
          'sicil',
          'sicil no',
          'sicil no (код)',
          'код',
          'code',
          'фамилия',
          'сотрудник',
          'фио',
          'soyadı',
        ];

        const findSheetHeaderRowIdx = (rows2d: any[][]): number => {
          const scanLim = Math.min(rows2d.length, 12);
          for (let rIdx = 0; rIdx < scanLim; rIdx++) {
            const rowCells = Array.from(rows2d[rIdx] || [], (c: any) =>
              String(c ?? '')
                .trim()
                .toLowerCase()
            );
            const matchCnt = rowCells.filter(
              (cell) => cell && headerMarkers.some((m) => cell === m || cell.includes(m))
            ).length;
            if (matchCnt >= 1 && rowCells.filter(Boolean).length >= 2) {
              return rIdx;
            }
          }
          return -1;
        };

        // Prefer the first sheet if it has valid headers and data rows (so partial sheets like '87' or '124' are respected!)
        let sheetName = wb.SheetNames[0];
        const firstSheetRows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], {
          header: 1,
          defval: '',
        });
        const firstSheetHdrIdx = findSheetHeaderRowIdx(firstSheetRows);

        if (firstSheetHdrIdx === -1 || firstSheetRows.length <= firstSheetHdrIdx + 1) {
          if (wb.SheetNames.includes('latest')) {
            sheetName = 'latest';
          } else if (wb.SheetNames.includes('Sheet1')) {
            sheetName = 'Sheet1';
          } else {
            for (const sn of wb.SheetNames) {
              const testRows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[sn], {
                header: 1,
                defval: '',
              });
              const hIdx = findSheetHeaderRowIdx(testRows);
              if (hIdx !== -1 && testRows.length > hIdx + 1) {
                sheetName = sn;
                break;
              }
            }
          }
        }

        // Build lookup map of existing loaded workers by normalized Sicil so partial/1C Excel files preserve missing columns
        const existingBySicil = new Map<string, GosuslugiVksWorkerRecord>();
        workers.forEach((w) => {
          const k = normalizeSicilKey(w.sicil || w.code);
          if (k) existingBySicil.set(k, w);
        });

        // Always fetch latest savedSubmissions from central server BEFORE mapping Excel rows
        await refreshSavedSubmissionsFromDb();

        const rawMappedBySicil = new Map<string, GosuslugiVksWorkerRecord>();
        const parsedSheetNames: string[] = [];

        const parseSheetIntoMapped = (sn: string) => {
          const ws = wb.Sheets[sn];
          if (!ws) return;
          const data: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
          const detectedHdrIdx = findSheetHeaderRowIdx(data);
          if (detectedHdrIdx === -1 && sn !== sheetName) return;
          const headerRowIdx = detectedHdrIdx !== -1 ? detectedHdrIdx : 0;
          if (data.length <= headerRowIdx + 1) return;

          // Use Array.from so sparse Excel rows (<1 empty item>) never produce undefined entries
          const header = Array.from(data[headerRowIdx] || [], (h: any) =>
            String(h ?? '')
              .replace(/\s+/g, ' ')
              .trim()
          );
          const rows = data.slice(headerRowIdx + 1);

          // Determine if this sheet has recognized named column headers
          const namedMatches = header.filter((h) => {
            const hl = (h || '').toLowerCase();
            return (
              Boolean(hl) &&
              (headerMarkers.some((m) => hl === m || hl.includes(m)) ||
                hl.includes('паспорт') ||
                hl.includes('удостоверение') ||
                hl.includes('гражданство') ||
                hl.includes('инн') ||
                hl.includes('серия'))
            );
          }).length;
          const hasNamedHeaders = namedMatches >= 2;

          const findCol = (
            candidates: string[],
            fallbackIdx: number,
            startFrom: number = 0
          ): number => {
            for (const c of candidates) {
              const cl = c.toLowerCase();
              const idx = header.findIndex(
                (h, i) => i >= startFrom && (h || '').toLowerCase() === cl
              );
              if (idx !== -1) return idx;
            }
            for (const c of candidates) {
              const cl = c.toLowerCase();
              if (cl.length < 4) continue;
              const idx = header.findIndex(
                (h, i) => i >= startFrom && (h || '').toLowerCase().includes(cl)
              );
              if (idx !== -1) return idx;
            }
            return hasNamedHeaders ? -1 : fallbackIdx;
          };

          const isHrMasterFormat = header.some(
            (h) =>
              (h || '').toLowerCase() === 'табельный номер' ||
              (h || '').toLowerCase() === 'серия бланка'
          );
          const hasLeadingRowNum =
            header[0] === '#' ||
            header[0] === '№' ||
            (header[0] || '').toLowerCase().includes('п/п') ||
            (header[0] || '').toLowerCase() === 'sıra';
          const hasDupTabNum =
            (header[1] || '').toLowerCase() === 'табельный номер' &&
            (header[2] || '').toLowerCase() === 'табельный номер';
          const baseShift = hasLeadingRowNum || hasDupTabNum ? 1 : 0;

          const idxSicil = findCol(
            [
              'Табельный номер',
              'Sicil No (Код)',
              'Sicil No',
              'Sicil',
              'Табельный',
              'Код',
              'Code',
            ],
            hasLeadingRowNum || isHrMasterFormat ? 1 : 0
          );
          const idxCode = findCol(
            ['Код', 'Code', 'Табельный номер', 'Sicil No (Код)', 'Sicil', 'Sicil No'],
            hasDupTabNum ? 2 : idxSicil
          );
          const idxLastName = findCol(
            ['Фамилия', 'Фамилия (Кириллица)', 'Soyadı (Kiril)', 'Soyadı'],
            2 + baseShift
          );
          const idxFirstName = findCol(
            ['Имя', 'Имя (Кириллица)', 'Adı (Kiril)', 'Adı'],
            3 + baseShift
          );
          const idxMiddleName = findCol(
            ['Отчество', 'Отчество (Кириллица)', 'Baba Adı (Kiril)', 'Baba Adı'],
            4 + baseShift
          );
          const idxFullName = findCol(
            ['Сотрудник', 'ФИО (Кириллица)', 'ФИО', 'Ad Soyad (Rusça)', 'Ad Soyad', 'FIO'],
            -1
          );
          const idxBirthDate = findCol(
            ['ДатаРождения', 'Дата рождения', 'Doğum Tarihi'],
            5 + baseShift
          );
          const idxGender = findCol(['Пол', 'Cinsiyet'], 6 + baseShift);
          const idxCitizenship = findCol(
            [
              'ТекущееГражданство',
              'Гражданство',
              'Страна гражданства',
              'Гражданство (Кириллица)',
              'Uyruk',
            ],
            7 + baseShift
          );
          const idxPlaceOfBirth = findCol(
            ['МестоРождения', 'Место рождения', 'Doğum Yeri'],
            8 + baseShift
          );

          const idxPassSeries = findCol(
            ['СерияПаспорта', 'Pasaport Seri No', 'Удостоверение.Серия', 'Серия паспорта', 'Серия'],
            9 + baseShift
          );
          const idxPassNumber = findCol(
            ['НомерПаспорта', 'Pasaport No', 'Удостоверение.Номер', 'Номер паспорта', 'Номер'],
            10 + baseShift
          );
          const idxPassIssueDate = findCol(
            [
              'ДатаВыдачи',
              'Pasaport Düzenleme Tarihi',
              'Удостоверение.Дата выдачи',
              'Дата выдачи паспорта',
            ],
            11 + baseShift
          );
          const idxPassIssuedBy = findCol(
            [
              'ПаспортКемВыдан',
              'КемВыдан',
              'Pasaportu Veren Makam (Kiril)',
              'Удостоверение.Кем выдан',
              'Кем выдан паспорт',
            ],
            12 + baseShift
          );
          const idxInn = findCol(['ИНН', 'инн', 'INN No', 'INN'], 13 + baseShift);

          const rnrSearchStart = idxPassNumber !== -1 ? idxPassNumber + 1 : 13 + baseShift;
          const idxRnrSeries = findCol(
            ['Серия РНР', 'Çalışma Kart Seri No', 'Серия'],
            14 + baseShift,
            rnrSearchStart
          );
          const idxRnrNumber = findCol(
            ['Номер РНР', 'VKS RNR No', 'Çalışma Kart No', 'Номер'],
            15 + baseShift,
            rnrSearchStart
          );
          const idxRnrIssueDate = findCol(
            ['ДатаВыдачиВКС', 'Дата выдачи РНР', 'Çalışma Kart Alış Tarihi'],
            isHrMasterFormat ? -1 : 16 + baseShift
          );
          const idxBlank1 = findCol(
            ['СерийныйНомер1', 'Серия бланка', 'Patent Form Seri No', 'Бланк серия'],
            17 + baseShift
          );
          const idxBlank2 = findCol(
            ['СерийныйНомер2', 'Номер бланка', 'Patent Form No', 'Бланк номер'],
            18 + baseShift
          );
          const idxContractDate = findCol(
            [
              'ДатаЗаключения',
              'ДатаПриема',
              'Дата приема',
              'Дата договора',
              'Sözleşme Tarihi',
              'İş Sözleşmesi İmza Tarihi',
            ],
            (isHrMasterFormat ? 19 : 19) + baseShift
          );
          const idxContractStart = findCol(
            [
              'ДатаНачалаДействия',
              'ДатаНачала действия',
              'Дата начала',
              'İş Sözleşmesi Giriş Tarihi',
            ],
            20 + baseShift
          );
          const idxContractEnd = findCol(
            [
              'ДатаОканчанияДействия',
              'ДатаОканчания действия',
              'ДатаОкончанияДействия',
              'ДатаОкончания действия',
              'Дата окончания',
              'Çalışma Kart Bitiş Tarihi',
            ],
            21 + baseShift
          );
          const idxPeriodStart = findCol(['НачалоПериода', 'Начало периода'], 22 + baseShift);
          const idxPeriodEnd = findCol(['КонецПериода', 'Конец периода'], 23 + baseShift);
          const idxMonth1 = findCol(
            ['1-месяц', '1 месяц', 'Месяц 1', '1. Ay', 'Month1', 'Июль'],
            -1
          );
          const idxMonth2 = findCol(
            ['2-месяц', '2 месяц', 'Месяц 2', '2. Ay', 'Month2', 'август'],
            -1
          );
          const idxMonth3 = findCol(
            ['3-месяц', '3 месяц', 'Месяц 3', '3. Ay', 'Month3', 'сентябрь'],
            -1
          );
          const idxExitDate = findCol(
            ['ДатаУвольнения', 'Дата увольнения', 'Resmi Çıkış Tarihi', 'Çıkış Tarihi'],
            -1
          );
          const hasMonthlyCols = idxMonth1 !== -1 || idxMonth2 !== -1 || idxMonth3 !== -1;
          const idxSalary = findCol(
            ['РазмерВыплаты', 'Сумма выплаты (Руб)', 'Resmi Maaş', 'Сумма', 'Toplam'],
            isHrMasterFormat ? 31 : hasMonthlyCols ? 27 : 24
          );
          const idxPosition = findCol(
            ['Должность', 'Resmi Görevi', 'Görevi'],
            isHrMasterFormat ? 32 : hasMonthlyCols ? 28 : 25
          );
          const idxWorkAddr = findCol(
            ['АдресРаботы', 'Фактический адрес работы иностранца'],
            isHrMasterFormat ? 33 : hasMonthlyCols ? 29 : 26
          );
          const idxPostal = findCol(['Индекс'], isHrMasterFormat ? -1 : hasMonthlyCols ? 30 : 27);

          const getVal = (r: any[], colIdx: number) => {
            if (colIdx < 0 || !r || colIdx >= r.length) return '';
            const v = r[colIdx];
            return v !== undefined && v !== null ? String(v).trim() : '';
          };

          // If this is a large general 1C roster (>500 rows) without VKS RNR or Salary columns, only update Sicils already in VKS Master List
          const isLargeGeneralRoster =
            rows.length > 500 &&
            hasNamedHeaders &&
            idxRnrNumber === -1 &&
            idxSalary === -1 &&
            !hasMonthlyCols;

          let addedFromSheet = 0;
          rows.forEach((r, idx) => {
            if (!r || r.length === 0) return;
            let lName = getVal(r, idxLastName);
            let fName = getVal(r, idxFirstName);
            let mName = getVal(r, idxMiddleName);
            const fullNameCell = getVal(r, idxFullName);
            if ((!lName || !fName) && fullNameCell) {
              const parts = fullNameCell.replace(/\s+/g, ' ').trim().split(' ');
              if (!lName && parts[0]) lName = parts[0];
              if (!fName && parts[1]) fName = parts[1];
              if (!mName && parts.length > 2) mName = parts.slice(2).join(' ');
            }

            const sicilCell = getVal(r, idxSicil).replace(/\.0$/, '');
            if (!lName && !fName && !sicilCell) return;

            const sicilVal = sicilCell || String(idx + 1);
            const normKey = normalizeSicilKey(sicilVal) || sicilVal;
            const prevW = existingBySicil.get(normKey) || rawMappedBySicil.get(normKey);

            // Skip non-VKS employees when uploading a large general 1C roster (e.g. 4900-row 1C export)
            if (isLargeGeneralRoster && existingBySicil.size > 0 && !prevW) {
              return;
            }

            const codeVal = getVal(r, idxCode).replace(/\.0$/, '') || prevW?.code || sicilVal;
            const citRaw = getVal(r, idxCitizenship);
            const citVal = citRaw || prevW?.citizenship || 'Турция';

            const rawContractDate =
              (idxContractDate !== -1 ? formatDateRu(r[idxContractDate]) : '') ||
              prevW?.contractDate ||
              '';
            const rawContractStart =
              (idxContractStart !== -1 ? formatDateRu(r[idxContractStart]) : '') ||
              prevW?.contractStartDate ||
              rawContractDate;
            const rawContractEnd =
              (idxContractEnd !== -1 ? formatDateRu(r[idxContractEnd]) : '') ||
              prevW?.contractEndDate ||
              '';

            const rawPeriodStartCell =
              (idxPeriodStart !== -1 ? formatDateRu(r[idxPeriodStart]) : '') ||
              prevW?.periodStart ||
              periodStart;
            const rowPeriodStart = resolveEffectivePeriodStart(
              rawPeriodStartCell,
              periodEnd,
              rawContractStart
            );
            const exitDateVal =
              (idxExitDate !== -1 ? formatDateRu(r[idxExitDate]) : '') || prevW?.exitDate || '';
            const rawPeriodEndCell =
              (idxPeriodEnd !== -1 ? formatDateRu(r[idxPeriodEnd]) : '') || prevW?.periodEnd || '';
            const rowPeriodEnd = rawPeriodEndCell
              ? resolveEffectivePeriodEnd(rowPeriodStart, rawPeriodEndCell, exitDateVal)
              : resolveEffectivePeriodEnd(rowPeriodStart, periodEnd, exitDateVal);

            let m1 =
              idxMonth1 !== -1
                ? formatSalaryWithKopecks(getVal(r, idxMonth1))
                : prevW?.month1Salary || '';
            let m2 =
              idxMonth2 !== -1
                ? formatSalaryWithKopecks(getVal(r, idxMonth2))
                : prevW?.month2Salary || '';
            let m3 =
              idxMonth3 !== -1
                ? formatSalaryWithKopecks(getVal(r, idxMonth3))
                : prevW?.month3Salary || '';
            const rawTotalCell =
              (idxSalary !== -1 ? formatSalaryWithKopecks(getVal(r, idxSalary)) : '') ||
              prevW?.salaryAmount ||
              '';

            if (!m1 && !m2 && !m3 && rawTotalCell && Number(rawTotalCell) > 0) {
              const slices = computeQuarterMonthSlices(rowPeriodStart, rowPeriodEnd);
              const activeSlices = slices.filter((s) => s.active);
              if (activeSlices.length > 0) {
                const totalNum = Number(rawTotalCell);
                const perM = Math.floor((totalNum / activeSlices.length) * 100) / 100;
                const rem = Number((totalNum - perM * activeSlices.length).toFixed(2));
                activeSlices.forEach((s, aIdx) => {
                  const amtStr = (aIdx === activeSlices.length - 1 ? perM + rem : perM).toFixed(2);
                  if (s.monthIdx === 1) m1 = amtStr;
                  if (s.monthIdx === 2) m2 = amtStr;
                  if (s.monthIdx === 3) m3 = amtStr;
                });
              }
            }

            const computedSum = sumMonthlySalaries(m1, m2, m3);
            const finalTotal = computedSum || rawTotalCell;

            const mappedCit =
              CITIZENSHIP_MAP_RU[citVal.toUpperCase()] ||
              sanitizeCyrillicGosuslugiText(citVal, prevW?.citizenship || 'Турция', false);

            const rawAddr = getVal(r, idxWorkAddr) || prevW?.workAddress || workAddress;
            const addrMatch = rawAddr.match(/\b(\d{6})\b/);
            const rowPostal =
              getVal(r, idxPostal) ||
              prevW?.postalCode ||
              (addrMatch ? addrMatch[1] : '') ||
              postalCode;

            // Normalize Latin B -> Cyrillic В in blank series
            const rawBlank1Cell = getVal(r, idxBlank1)
              .replace(/\s+/g, '')
              .toUpperCase()
              .replace(/B/g, 'В')
              .replace(/A/g, 'А');
            const rawBlank1 = rawBlank1Cell || prevW?.blankSeries || '';

            let cleanBlank2 = getVal(r, idxBlank2).replace(/\.0$/, '').replace(/\s+/g, '');
            if (/^\d{5,6}$/.test(cleanBlank2)) {
              cleanBlank2 = cleanBlank2.padStart(7, '0');
            }
            if (!cleanBlank2 && prevW?.blankNumber) {
              cleanBlank2 = prevW.blankNumber;
            }

            const cyrToLatPass: Record<string, string> = {
              А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', О: 'O', Р: 'P', Т: 'T', Х: 'X', У: 'Y',
              а: 'A', в: 'B', с: 'C', е: 'E', н: 'H', к: 'K', м: 'M', о: 'O', р: 'P', т: 'T', х: 'X', у: 'Y',
            };
            let cleanPassNum = getVal(r, idxPassNumber)
              .replace(/\.0$/, '')
              .replace(/(\d{2}\.\d{2}\.\d{4})$/, '')
              .replace(/\s+/g, '');
            if (/^[АВЕКМНОРСТУХавекмнорстухA-Za-z]{1,3}\d{5,9}$/.test(cleanPassNum)) {
              cleanPassNum = cleanPassNum
                .replace(/[АВЕКМНОРСТУХавекмнорстух]/g, (ch) => cyrToLatPass[ch] || ch)
                .toUpperCase();
            }
            if (!cleanPassNum && prevW?.passportNumber) {
              cleanPassNum = prevW.passportNumber;
            }

            let cleanInnVal = getVal(r, idxInn).replace(/\.0$/, '').trim();
            const cleanInnDigits = cleanInnVal.replace(/\s+/g, '');
            if (/^\d{10,12}$/.test(cleanInnDigits)) {
              cleanInnVal = cleanInnDigits;
            } else if (cleanInnVal && !/^\d+$/.test(cleanInnDigits)) {
              // Ignore non-numeric text notes in INN column (e.g. "yarin hazir olacak")
              cleanInnVal = '';
            }
            if ((!cleanInnVal || /^0+$/.test(cleanInnVal)) && prevW?.inn && !/^0+$/.test(prevW.inn)) {
              cleanInnVal = prevW.inn;
            } else if (!cleanInnVal && prevW?.inn) {
              cleanInnVal = prevW.inn;
            }

            const resolvedLastName = lName
              ? normalizeVksNameRequiredToDot(sanitizeCyrillicGosuslugiText(lName, '.', false))
              : normalizeVksNameRequiredToDot(prevW?.lastName);
            const resolvedFirstName = fName
              ? sanitizeCyrillicGosuslugiText(fName, prevW?.firstName || '', false)
              : prevW?.firstName || '';
            const cleanIncomingMid = normalizeVksOptionalPatronymic(mName);
            const resolvedMiddleName = cleanIncomingMid
              ? sanitizeCyrillicGosuslugiText(cleanIncomingMid, '', false)
              : normalizeVksOptionalPatronymic(prevW?.middleName);

            const record: GosuslugiVksWorkerRecord = {
              id: prevW?.id || `excel-vks-${sn}-${idx}`,
              selected: true,
              status: 'pending',
              sicil: sicilVal,
              code: codeVal,
              lastName: resolvedLastName,
              firstName: resolvedFirstName,
              middleName: resolvedMiddleName,
              birthDate:
                (idxBirthDate !== -1 ? formatDateRu(r[idxBirthDate]) : '') ||
                prevW?.birthDate ||
                '',
              gender: getVal(r, idxGender) || prevW?.gender || 'Мужской',
              citizenship: mappedCit,
              placeOfBirth: sanitizeCyrillicGosuslugiText(
                getVal(r, idxPlaceOfBirth) || prevW?.placeOfBirth || mappedCit,
                mappedCit,
                true
              ),
              passportSeries:
                getVal(r, idxPassSeries).replace(/\.0$/, '') || prevW?.passportSeries || '',
              passportNumber: cleanPassNum,
              passportIssueDate:
                (idxPassIssueDate !== -1 ? formatDateRu(r[idxPassIssueDate]) : '') ||
                prevW?.passportIssueDate ||
                '',
              passportIssuedBy: sanitizeCyrillicGosuslugiText(
                getVal(r, idxPassIssuedBy) || prevW?.passportIssuedBy || 'МВД',
                'МВД',
                true
              ),
              inn: cleanInnVal,
              rnrSeries:
                getVal(r, idxRnrSeries).replace(/\.0$/, '').replace(/\s+/g, '') ||
                prevW?.rnrSeries ||
                '',
              rnrNumber:
                getVal(r, idxRnrNumber).replace(/\.0$/, '').replace(/\s+/g, '') ||
                prevW?.rnrNumber ||
                '',
              rnrIssueDate:
                (idxRnrIssueDate !== -1 ? formatDateRu(r[idxRnrIssueDate]) : '') ||
                prevW?.rnrIssueDate ||
                '',
              blankSeries: rawBlank1,
              blankNumber: cleanBlank2,
              contractDate: rawContractDate,
              contractStartDate: rawContractStart,
              contractEndDate: rawContractEnd,
              periodStart: rowPeriodStart,
              periodEnd: rowPeriodEnd,
              exitDate: exitDateVal || undefined,
              month1Salary: m1,
              month2Salary: m2,
              month3Salary: m3,
              salaryAmount: finalTotal,
              position: getVal(r, idxPosition) || prevW?.position || 'СПЕЦИАЛИСТ',
              workAddress: rawAddr,
              postalCode: rowPostal,
            };

            rawMappedBySicil.set(normKey, record);
            existingBySicil.set(normKey, record);
            addedFromSheet++;
          });

          if (addedFromSheet > 0) {
            parsedSheetNames.push(sn);
          }
        };

        // 1) Parse primary selected sheet first
        parseSheetIntoMapped(sheetName);

        // 2) If primary sheet is a partial update (<1500 rows), also parse any other small partial update sheets (<500 rows)
        // in the same workbook (e.g. '86.xlsx' having both '87' and 'Sheet1' with extra INN updates)
        if (rawMappedBySicil.size > 0 && rawMappedBySicil.size < 1500 && wb.SheetNames.length > 1) {
          for (const otherSn of wb.SheetNames) {
            if (otherSn === sheetName) continue;
            const otherRows: any[][] = XLSX.utils.sheet_to_json(wb.Sheets[otherSn], {
              header: 1,
              defval: '',
            });
            if (otherRows.length > 1 && otherRows.length < 500 && findSheetHeaderRowIdx(otherRows) !== -1) {
              parseSheetIntoMapped(otherSn);
            }
          }
        }

        const rawMapped = Array.from(rawMappedBySicil.values());
        const sheetLabel = parsedSheetNames.join(' + ') || sheetName;

        if (rawMapped.length === 0) {
          showNotice(
            'error',
            lang === 'ru'
              ? 'В файле Excel не найдено подходящих записей ВКС для обновления.'
              : 'Excel dosyasında güncellenecek uygun VKS kaydı bulunamadı.'
          );
          return;
        }

        // 1) Sync uploaded rows into Central Master List in chunks of 200 to prevent Nginx 413 Request Entity Too Large
        const payloadForMaster = buildPayloadRecords(rawMapped);
        let updatedMasterCnt = 0;
        let clearedErrorsCnt = 0;
        let reopenedRefusedCnt = 0;
        let reopenedPendingCnt = 0;
        let skippedOkazanaCnt = 0;
        let readyToQueueCnt = 0;
        let anyChunkOk = false;

        const CHUNK_SIZE = 200;
        for (let i = 0; i < payloadForMaster.length; i += CHUNK_SIZE) {
          const chunk = payloadForMaster.slice(i, i + CHUNK_SIZE);
          try {
            const masterRes = await fetch('/api/gosuslugi/master-list', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                records: chunk,
                mode: 'merge',
                clearErrorsForUpdated: true,
                reopenNonOkazana: rawMapped.length < 1500,
                skipBackup: i > 0,
                sourceTag: `excel_${file.name}`,
              }),
            });
            if (masterRes.ok) {
              anyChunkOk = true;
              const mJson = await masterRes.json();
              updatedMasterCnt += Number(mJson.updated || 0) + Number(mJson.inserted || 0);
              clearedErrorsCnt += Number(mJson.clearedErrors || 0);
              reopenedRefusedCnt += Number(mJson.reopenedRefused || 0);
              reopenedPendingCnt += Number(mJson.reopenedPending || 0);
              skippedOkazanaCnt += Number(mJson.skippedOkazana || 0);
              readyToQueueCnt = Number(mJson.readyToQueue || readyToQueueCnt);
            }
          } catch {}
        }

        if (!anyChunkOk) {
          showNotice(
            'error',
            lang === 'ru'
              ? 'Ошибка сохранения данных на сервере при обновлении из Excel.'
              : 'Excel verileri sunucuya kaydedilirken hata oluştu.'
          );
          return;
        }

        // 2) Reload authoritative merged Master List & submissions so edited rows are unlocked and ready in queue
        const freshSubsAfterMerge = await refreshSavedSubmissionsFromDb();
        await refreshMasterListSummary();
        await handleLoadFromMasterList(activeComputerFilter, 'all', true);

        const { processed, invalidCnt } = applyInitialValidationSelection(
          rawMapped,
          freshSubsAfterMerge,
          true
        );

        if (rawMapped.length < 1500 && (readyToQueueCnt > 0 || clearedErrorsCnt + reopenedRefusedCnt + reopenedPendingCnt > 0)) {
          setQueueFilter('ready');
        } else {
          setQueueFilter('all');
        }

        const readyUnsentCnt = readyToQueueCnt || processed.filter((w) => w.selected).length;
        const okazanaNote =
          skippedOkazanaCnt > 0
            ? lang === 'ru'
              ? ` (${skippedOkazanaCnt} со статусом «Услуга оказана» не затронуты)`
              : ` (${skippedOkazanaCnt} «Услуга оказана» kaydına dokunulmadı)`
            : '';
        const unlockedExtraText =
          clearedErrorsCnt + reopenedRefusedCnt + reopenedPendingCnt > 0
            ? lang === 'ru'
              ? `, возвращено в очередь: ${clearedErrorsCnt + reopenedRefusedCnt + reopenedPendingCnt}`
              : `, toplam ${clearedErrorsCnt + reopenedRefusedCnt + reopenedPendingCnt} eski statü sıfırlanıp kuyruğa alındı`
            : '';

        if (invalidCnt > 0) {
          showNotice(
            'info',
            lang === 'ru'
              ? `Обновлено из «${file.name}» (лист «${sheetLabel}»): ${updatedMasterCnt || processed.length} стр.${okazanaNote}${unlockedExtraText}. Готовы к отправке: ${readyUnsentCnt}, требуют правки: ${invalidCnt}.`
              : `«${file.name}» («${sheetLabel}» sayfası) ile ${updatedMasterCnt || processed.length} kayıt güncellendi${okazanaNote}${unlockedExtraText}. ${readyUnsentCnt} kayıt gönderime hazır, ${invalidCnt} kayıtta eksik veri var.`
          );
        } else {
          showNotice(
            'success',
            lang === 'ru'
              ? `Из файла «${file.name}» (лист «${sheetLabel}») успешно обновлено ${updatedMasterCnt || processed.length} записей${okazanaNote}${unlockedExtraText} — ${readyUnsentCnt} готовы к отправке!`
              : `«${file.name}» («${sheetLabel}» sayfası) ile ${updatedMasterCnt || processed.length} kayıt başarıyla güncellendi${okazanaNote}${unlockedExtraText} — ${readyUnsentCnt} kayıt gönderime hazır!`
          );
        }
      } catch {
        showNotice(
          'error',
          lang === 'ru' ? 'Ошибка чтения файла Excel.' : 'Excel dosyası okunurken bir hata oluştu.'
        );
      } finally {
        setIsUploadingExcel(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Apply global Period / Address to all loaded rows and re-validate selection
  const handleApplyGlobalParamsToRows = () => {
    setWorkers((prev) =>
      prev.map((w) => {
        // Preserve exitDate if worker exited before global periodEnd (30.09.2026)
        const nextPeriodEnd = resolveEffectivePeriodEnd(periodStart, periodEnd, w.exitDate);
        const updated = {
          ...w,
          periodStart,
          periodEnd: nextPeriodEnd,
          workAddress,
          postalCode,
        };
        const alreadySent = isWorkerAlreadySentToGosuslugi(updated);
        const isMvdNotFound = isWorkerMvdNotFound(updated);
        const isValidRow = validateVksWorkerRecord(updated, lang === 'ru' ? 'ru' : 'tr').isValid;
        return {
          ...updated,
          selected: !alreadySent && !isMvdNotFound && isValidRow ? w.selected || true : false,
        };
      })
    );
    showNotice(
      'success',
      lang === 'ru'
        ? 'Период выплаты (с учётом дат увольнения) и адрес работы применены ко всем строкам списка!'
        : 'Ödeme dönemi (çıkışlı personellerin çıkış tarihi korunarak) ve çalışma adresi tüm satırlara uygulandı!'
    );
  };

  // Update a single field in a row
  const handleUpdateWorkerField = (
    id: string,
    field: keyof GosuslugiVksWorkerRecord,
    val: string
  ) => {
    setWorkers((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        const updated: GosuslugiVksWorkerRecord = { ...w, [field]: val };
        if (field === 'month1Salary' || field === 'month2Salary' || field === 'month3Salary') {
          const newSum = sumMonthlySalaries(
            updated.month1Salary,
            updated.month2Salary,
            updated.month3Salary
          );
          if (newSum) {
            updated.salaryAmount = newSum;
          }
        }
        const alreadySent = isWorkerAlreadySentToGosuslugi(updated);
        const isValidRow = validateVksWorkerRecord(updated, lang === 'ru' ? 'ru' : 'tr').isValid;
        return {
          ...updated,
          selected: alreadySent || !isValidRow ? false : true,
        };
      })
    );
  };

  const getSample933532Record = (): GosuslugiVksWorkerRecord => ({
    id: 'sample-933532',
    selected: true,
    status: 'pending',
    sicil: '933532',
    code: '933532',
    lastName: 'Нет',
    firstName: 'АБДУЛ РАШИД',
    middleName: 'НЕТ',
    birthDate: '12.02.1982',
    gender: 'Мужской',
    citizenship: 'Индия',
    placeOfBirth: 'Лаксмипур, Бихар',
    passportSeries: '',
    passportNumber: 'S2074432',
    passportIssueDate: '27.07.2018',
    passportIssuedBy: 'ПАТНА',
    inn: '',
    rnrSeries: '77',
    rnrNumber: '2500379969',
    rnrIssueDate: '28.07.2025',
    blankSeries: 'ВВ',
    blankNumber: '0924102',
    contractDate: '16.06.2025',
    contractStartDate: '28.07.2025',
    contractEndDate: '19.08.2026',
    periodStart: '01.07.2026',
    periodEnd: '19.08.2026',
    exitDate: '19.08.2026',
    month1Salary: '410000.00',
    month2Salary: '254655.12',
    month3Salary: '',
    salaryAmount: '664655.12',
    position: 'СПЕЦИАЛИСТ',
    workAddress:
      '626150, обл. Тюменская, г. Тобольск, тер. Восточный промышленный район, кв-л. 5-й',
    postalCode: '626150',
  });

  const handleLoadSample933532 = () => {
    setWorkers([getSample933532Record()]);
    setQueueFilter('all');
    showNotice(
      'success',
      lang === 'ru'
        ? 'Тестовая запись 933532 (АБДУЛ РАШИД — Индия) загружена в список!'
        : '933532 (АБДУЛ РАШИД — Hindistan) test verisi listeye yüklendi!'
    );
  };

  const handleExportExcel = () => {
    if (!requireExcelDownloadPermission('Gosuslugi VKS Excel İndirme', 'Выгрузка Excel ВКС')) return;
    if (workers.length === 0) {
      exportGosuslugiVksExcel([getSample933532Record()], `GosUsluga_VKS_Shablon_${periodCode || 'sample'}.xlsx`, true);
      showNotice(
        'info',
        lang === 'ru'
          ? 'Скачан шаблон Excel (с колонками 1-месяц, 2-месяц, 3-месяц, РазмерВыплаты) с тестовой записью 933532.'
          : '1-месяц, 2-месяц, 3-месяц, РазмерВыплаты sütunlu örnek VKS Excel şablonu indirildi.'
      );
      return;
    }
    exportGosuslugiVksExcel(workers, undefined, isAdmin);
    showNotice(
      'success',
      lang === 'ru' ? 'Список ВКС выгружен в Excel!' : 'VKS listesi Excel olarak indirildi!'
    );
  };

  const handleDownloadVksTemplate = () => {
    exportGosuslugiVksExcel(
      [getSample933532Record()],
      `GosUsluga_VKS_Shablon_${periodCode || 'new'}.xlsx`,
      true
    );
    showNotice(
      'info',
      lang === 'ru'
        ? 'Скачан актуальный шаблон ВКС Excel (включая 1-месяц, 2-месяц, 3-месяц, РазмерВыплаты и ДатаУвольнения).'
        : 'Güncel VKS Excel şablonu indirildi (1-месяц, 2-месяц, 3-месяц, РазмерВыплаты ve ДатаУвольнения sütunları dahil).'
    );
  };

  // Toggle select all — toggles all VALID, non-MVD-not-found rows that have NOT been sent yet!
  // If a search query is active and only non-'Услуга оказана' sent rows are visible, unlocks & selects them for re-send!
  const handleToggleSelectAll = () => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const searchMatches = workers.filter(
        (w) =>
          w.lastName.toLowerCase().includes(q) ||
          w.firstName.toLowerCase().includes(q) ||
          w.code.toLowerCase().includes(q) ||
          w.sicil.toLowerCase().includes(q) ||
          w.passportNumber.toLowerCase().includes(q) ||
          w.inn.toLowerCase().includes(q) ||
          w.rnrNumber.toLowerCase().includes(q) ||
          (w.applicationNo || '').toLowerCase().includes(q)
      );
      const unsentInSearch = searchMatches.filter(
        (w) =>
          !isWorkerAlreadySentToGosuslugi(w) &&
          !isWorkerMvdNotFound(w) &&
          (validationMap[w.id]?.isValid ?? true)
      );
      const reopenableInSearch = searchMatches.filter(
        (w) => isWorkerAlreadySentToGosuslugi(w) && !isWorkerOkazana(w)
      );
      if (unsentInSearch.length === 0 && reopenableInSearch.length > 0) {
        void handleReopenSentForResend(reopenableInSearch);
        return;
      }
    }

    const unsentValidRows = workers.filter(
      (w) =>
        !isWorkerAlreadySentToGosuslugi(w) &&
        !isWorkerMvdNotFound(w) &&
        (validationMap[w.id]?.isValid ?? true)
    );
    const allUnsentSelected =
      unsentValidRows.length > 0 && unsentValidRows.every((w) => w.selected);
    setWorkers((prev) =>
      prev.map((w) => {
        if (
          isWorkerAlreadySentToGosuslugi(w) ||
          isWorkerMvdNotFound(w) ||
          !(validationMap[w.id]?.isValid ?? true)
        ) {
          return { ...w, selected: false };
        }
        return { ...w, selected: !allUnsentSelected };
      })
    );
  };

  // Toggle selection on any row without blocking; if clicking an already-sent row that is NOT 'Услуга оказана',
  // automatically reopen & unlock it into 'Готов к отправке' so it can be re-sent immediately!
  const handleToggleWorker = (id: string) => {
    const targetW = workers.find((w) => w.id === id);
    if (
      targetW &&
      !targetW.selected &&
      isWorkerAlreadySentToGosuslugi(targetW) &&
      !isWorkerOkazana(targetW)
    ) {
      void handleReopenSentForResend([targetW]);
      return;
    }
    setWorkers((prev) => prev.map((w) => (w.id === id ? { ...w, selected: !w.selected } : w)));
  };

  const handleOpenChrome = async () => {
    if (!requireWritePermission('Gosuslugi Chrome Başlat', 'Запуск Chrome Госуслуги')) return;
    setIsLaunchingChrome(true);
    try {
      const res = await fetch(`${activeBridgeUrl}/open-chrome`, { method: 'POST' });
      // Also trigger a 1-second __OPEN_CHROME_ONLY__ robot wakeup when idle so even un-restarted local agents
      // auto-update from the server, launch/attach to Chrome on port 9222, and bring the window to the foreground.
      if (!bridgeStatus.running) {
        fetch(`${activeBridgeUrl}/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'vks',
            limit: 1,
            skip_pdf: true,
            records: [{ Sicil: '__OPEN_CHROME_ONLY__', Код: '__OPEN_CHROME_ONLY__' }],
          }),
        }).catch(() => {});
      }
      if (res.ok) {
        showNotice(
          'success',
          lang === 'ru'
            ? 'Окно Google Chrome (порт 9222) открыто и выведено на передний план! Войдите в Госуслуги.'
            : 'Google Chrome (Port 9222) penceresi açıldı ve ekrana getirildi! Gosuslugi hesabınıza giriş yapın.'
        );
      } else {
        showNotice('error', 'Chrome başlatılamadı.');
      }
    } catch {
      setShowAgentGuide(true);
      showNotice(
        'error',
        lang === 'ru'
          ? 'Локальный RPA агент (порт 8088) не запущен! Скачайте пакет агента и запустите START_PONDERA_RPA_BRIDGE.bat'
          : 'Yerel RPA Ajanı (Port 8088) açık değil! Ajan paketini indirip START_PONDERA_RPA_BRIDGE.bat dosyasını çalıştırın.'
      );
    } finally {
      setIsLaunchingChrome(false);
    }
  };

  const buildPayloadRecords = (list: GosuslugiVksWorkerRecord[]) =>
    list.map((w) => {
      const monthlyPeriods = buildWorkerMonthlyPeriods(w, periodStart, periodEnd);
      const cleanCit = sanitizeCyrillicGosuslugiText(w.citizenship, 'Турция', false);
      const safeLast = normalizeVksNameRequiredToDot(w.lastName);
      const safeFirst = normalizeVksNameRequiredToDot(w.firstName);
      const safeMid = normalizeVksOptionalPatronymic(w.middleName);
      return {
        Sicil: w.sicil,
        Код: w.code || w.sicil,
        Фамилия: safeLast === '.' ? '.' : sanitizeCyrillicGosuslugiText(safeLast, '.', false),
        Имя: safeFirst === '.' ? '.' : sanitizeCyrillicGosuslugiText(safeFirst, '.', false),
        Отчество: safeMid ? sanitizeCyrillicGosuslugiText(safeMid, '', false) : '',
        ДатаРождения: w.birthDate,
        Пол: w.gender,
        ТекущееГражданство: cleanCit,
        МестоРождения: sanitizeCyrillicGosuslugiText(w.placeOfBirth || cleanCit, cleanCit, true),
        СерияПаспорта: w.passportSeries,
        НомерПаспорта: w.passportNumber,
        ДатаВыдачи: w.passportIssueDate,
        ПаспортКемВыдан: sanitizeCyrillicGosuslugiText(w.passportIssuedBy, 'МВД', true),
        ИНН: w.inn,
        Серия: w.rnrSeries,
        Номер: w.rnrNumber,
        ДатаВыдачиВКС: w.rnrIssueDate,
        СерийныйНомер1: w.blankSeries,
        СерийныйНомер2: w.blankNumber,
        ДатаЗаключения: w.contractDate,
        ДатаНачалаДействия: w.contractStartDate,
        ДатаОканчанияДействия: w.contractEndDate,
        НачалоПериода: w.periodStart || periodStart,
        КонецПериода: w.periodEnd || periodEnd,
        ПериодКод: periodCode,
        '1-месяц': formatSalaryWithKopecks(w.month1Salary),
        '2-месяц': formatSalaryWithKopecks(w.month2Salary),
        '3-месяц': formatSalaryWithKopecks(w.month3Salary),
        РазмерВыплаты: formatSalaryWithKopecks(w.salaryAmount),
        ПериодыВыплаты: monthlyPeriods,
        Должность: w.position,
        АдресРаботы: w.workAddress || workAddress,
        Индекс: w.postalCode || postalCode,
      };
    });

  const handleSaveQueueJson = () => {
    if (!isAdmin) {
      showSalaryPdfPermissionDenied();
      return;
    }
    const validSelected = workers.filter((w) => w.selected && !isWorkerAlreadySentToGosuslugi(w));
    const recordsToSave = buildPayloadRecords(validSelected);
    if (recordsToSave.length === 0) {
      showNotice(
        'error',
        lang === 'ru'
          ? 'Нет выбранных строк для выгрузки в очередь!'
          : 'Kuyruğa aktarılacak seçili satır bulunamadı!'
      );
      return;
    }
    const blob = new Blob([JSON.stringify(recordsToSave, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'active_vks_queue.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showNotice(
      'success',
      lang === 'ru'
        ? `Очередь active_vks_queue.json (${recordsToSave.length} чел.) скачана!`
        : `active_vks_queue.json kuyruk dosyası (${recordsToSave.length} kişi) indirildi!`
    );
  };

  const handleStartRobot = async (
    limit: number = 0,
    singleWorker?: GosuslugiVksWorkerRecord,
    skipPdfDownload: boolean = false
  ) => {
    if (!requireAdminPermission('Gosuslugi VKS Maaş Bildirimi Robotu Başlatma', 'Запуск робота уведомлений ВКС')) return;
    if (bridgeStatus.status !== 'online') {
      setShowAgentGuide(true);
      showNotice(
        'error',
        lang === 'ru'
          ? 'Локальный RPA агент не запущен! Скачайте агент и дважды нажмите START_PONDERA_RPA_BRIDGE.bat'
          : 'Yerel RPA Ajanı çalışmıyor! Lütfen ajan paketini indirip START_PONDERA_RPA_BRIDGE.bat dosyasına çift tıklayın.'
      );
      return;
    }

    setIsStartingRobot(true);
    try {
      const candidates = singleWorker
        ? [singleWorker]
        : workers.filter(
            (w) =>
              w.selected &&
              !isWorkerAlreadySentToGosuslugi(w) &&
              (validationMap[w.id]?.isValid ?? true)
          );
      const recordsToSend = limit > 0 ? candidates.slice(0, limit) : candidates;

      if (recordsToSend.length === 0) {
        showNotice(
          'error',
          lang === 'ru'
            ? 'Нет выбранных сотрудников для отправки!'
            : 'Gönderim için seçili personel yok!'
        );
        return;
      }

      const erroredSicilsToReset = recordsToSend
        .filter((r) => r.status === 'error' || /^ошибк/i.test(r.gosuslugiStatus || ''))
        .map((r) => String(r.sicil || r.code || '').trim())
        .filter(Boolean);
      if (erroredSicilsToReset.length > 0) {
        try {
          await fetch('/api/gosuslugi/master-list', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'retry_errors',
              scope: 'selected',
              clearFromDb: true,
              sicils: erroredSicilsToReset,
            }),
          });
        } catch {}
      }

      const sentReopenable = recordsToSend.filter(
        (r) => isWorkerAlreadySentToGosuslugi(r) && !isWorkerOkazana(r)
      );
      if (sentReopenable.length > 0) {
        await handleReopenSentForResend(sentReopenable, true);
      }

      for (const r of recordsToSend) {
        const sic = String(r.sicil || r.code || '').trim();
        if (sic) reopenedSicilsRef.current.delete(sic);
      }

      const targetIds = new Set(recordsToSend.map((r) => r.id));
      setWorkers((prev) =>
        prev.map((w) =>
          targetIds.has(w.id)
            ? { ...w, status: 'pending', gosuslugiStatus: undefined, applicationNo: undefined }
            : w
        )
      );

      const payload = {
        mode: 'vks',
        limit: limit > 0 ? limit : 0,
        sheet: 'Sheet1',
        records: buildPayloadRecords(recordsToSend),
        config: {
          EXPECTED_COMPANY_NAME: expectedCompanyName.trim() || 'ООО "ПОНДЕРА-ИНДУСТРИ"',
          WORK_ADDRESS: workAddress,
          WORK_POSTAL_CODE: postalCode,
          UFMS_DEPARTMENT: ufmsDept,
          PERIOD_START: periodStart,
          PERIOD_END: periodEnd,
          PERIOD_CODE: periodCode,
          SKIP_STEP16_PDF: skipPdfDownload,
          RETRY_ERRORS: true,
        },
      };

      const res = await fetch(`${activeBridgeUrl}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        showNotice(
          'success',
          skipPdfDownload
            ? lang === 'ru'
              ? `Запущена быстрая отправка без PDF (${recordsToSend.length} чел.)! № заявления фиксируется сразу, PDF можно скачать позже.`
              : `PDF'siz Hızlı Gönderim (${recordsToSend.length} kişi) başlatıldı! Başvuru No formdan/mailden alınır, PDF sonradan indirilebilir.`
            : lang === 'ru'
            ? `Запущена отправка уведомлений ВКС (${recordsToSend.length} чел.) в Госуслуги!`
            : `Gosuslugi VKS bildirimi (${recordsToSend.length} kişi) başlatıldı!`
        );
      } else {
        const err = await res.json();
        showNotice('error', err.error || 'Robot başlatılamadı.');
      }
    } catch {
      showNotice('error', 'RPA Bridge bağlantı hatası.');
    } finally {
      setIsStartingRobot(false);
    }
  };

  const handleStopRobot = async () => {
    if (isStoppingRobot) return;
    setIsStoppingRobot(true);
    try {
      const res = await fetch(`${activeBridgeUrl}/stop`, { method: 'POST' });
      if (res.ok) {
        setBridgeStatus((prev) => ({
          ...prev,
          running: false,
          paused: false,
          waiting_for_manual: false,
          manual_message: null,
          active_worker_code: null,
          active_worker_name: null,
        }));
        setWorkers((prev) =>
          prev.map((w) => (w.status === 'processing' ? { ...w, status: 'pending' } : w))
        );
        showNotice('info', lang === 'ru' ? 'Робот остановлен.' : 'Robot durduruldu.');
      }
    } catch {
      showNotice('error', 'Durdurma komutu gönderilemedi.');
    } finally {
      setTimeout(() => setIsStoppingRobot(false), 400);
    }
  };

  const handleTogglePauseRobot = async () => {
    if (isTogglingPause) return;
    setIsTogglingPause(true);
    const currentlyPaused = Boolean(bridgeStatus.paused || bridgeStatus.waiting_for_manual);
    try {
      const endpoint = currentlyPaused ? '/resume' : '/pause';
      const res = await fetch(`${activeBridgeUrl}${endpoint}`, { method: 'POST' });
      if (res.ok) {
        setBridgeStatus((prev) => ({
          ...prev,
          paused: !currentlyPaused,
          waiting_for_manual: !currentlyPaused,
          manual_message: !currentlyPaused
            ? lang === 'ru'
              ? 'Робот поставлен на паузу. Нажмите «Продолжить», чтобы возобновить работу.'
              : 'Robot duraklatıldı. Devam etmek için «Devam Et» butonuna tıklayın.'
            : null,
        }));
        showNotice(
          'info',
          currentlyPaused
            ? lang === 'ru'
              ? 'Робот возобновил работу!'
              : 'Robot kaldığı yerden devam ediyor!'
            : lang === 'ru'
            ? 'Робот поставлен на паузу.'
            : 'Robot duraklatıldı.'
        );
      }
    } catch {
      showNotice('error', currentlyPaused ? 'Devam et komutu gönderilemedi.' : 'Duraklatma komutu gönderilemedi.');
    } finally {
      setIsTogglingPause(false);
    }
  };

  const handleManualContinue = async () => {
    try {
      const res = await fetch(`${activeBridgeUrl}/manual-continue`, { method: 'POST' });
      if (res.ok) {
        setBridgeStatus((prev) => ({
          ...prev,
          paused: false,
          waiting_for_manual: false,
          manual_message: null,
        }));
        showNotice(
          'success',
          lang === 'ru'
            ? 'Сигнал продолжения отправлен роботу!'
            : 'Devam et sinyali robota gönderildi!'
        );
      }
    } catch {
      showNotice('error', 'Сигнал продолжения не отправлен.');
    }
  };

  // Second Button (Item 5): Scan downloaded PDFs & Query Gosuslugi statuses by application_no (№ Заявления)
  const handleCheckGosuslugiStatuses = async (statusOnly = false) => {
    if (bridgeStatus.status !== 'online') {
      setShowAgentGuide(true);
      showNotice(
        'error',
        lang === 'ru'
          ? 'Локальный RPA агент не запущен! Скачайте обновлённый агент и запустите START_PONDERA_RPA_BRIDGE.bat'
          : 'Yerel RPA Ajanı çalışmıyor! Lütfen güncel ajan paketini indirip START_PONDERA_RPA_BRIDGE.bat dosyasını çalıştırın.'
      );
      return;
    }

    setIsCheckingStatuses(true);
    try {
      if (statusOnly) {
        const res = await fetch(`${activeBridgeUrl}/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'check_status_fast',
          }),
        });
        if (res.ok) {
          showNotice(
            'success',
            lang === 'ru'
              ? 'Запущена быстрая JSON-проверка 1200 заявлений Госуслуг (без скачивания PDF)...'
              : "Gosuslugi JSON üzerinden 1.200 başvurunun hızlı statü kontrolü (PDF'siz) başlatıldı..."
          );
        } else {
          const err = await res.json();
          showNotice('error', err.error || 'Hızlı statü kontrolü başlatılamadı.');
        }
        return;
      }

      // 0. Refresh saved submissions from central DB first so we always have the newest application_no
      const freshSubs = await refreshSavedSubmissionsFromDb();

      // 1. Scan ~/Downloads on the bridge for any existing PDFs (<Sicil>_<AppNo>_... or <AppNo>_...)
      let scannedList: GosuslugiSubmissionEntry[] = [];
      try {
        const scanRes = await fetch(`${activeBridgeUrl}/scan-pdfs`, { method: 'POST' });
        if (scanRes.ok) {
          const scanJson = await scanRes.json();
          if (scanJson.submissions) {
            scannedList = Object.values(scanJson.submissions);
          }
        }
      } catch {
        // Ignore scan error
      }

      // 2. Merge with workers that have applicationNo and savedSubmissions from DB, deduplicating strictly by sicil_no
      //    and ALWAYS choosing the highest integer application_no so an older application is never checked instead of the newest!
      const appMap = new Map<string, GosuslugiSubmissionEntry>();
      const putLatestBySicil = (entry: GosuslugiSubmissionEntry) => {
        const sicilKey = String(entry.sicil_no || '').trim();
        const appNoVal = String(entry.application_no || '').trim();
        const mapKey = sicilKey ? `sicil:${sicilKey}` : appNoVal ? `app:${appNoVal}` : '';
        if (!mapKey) return;
        const existing = appMap.get(mapKey);
        const exNum = existing?.application_no && /^\d+$/.test(existing.application_no) ? Number(existing.application_no) : 0;
        const inNum = appNoVal && /^\d+$/.test(appNoVal) ? Number(appNoVal) : 0;
        if (!existing || inNum > exNum || (inNum === exNum && !existing.application_no && appNoVal)) {
          const bestApp = inNum >= exNum ? appNoVal || existing?.application_no || '' : existing?.application_no || appNoVal;
          appMap.set(mapKey, {
            ...(existing || {}),
            ...entry,
            application_no: bestApp,
            pdf_filename:
              sanitizePdfForAppNo(entry.pdf_filename, bestApp) ||
              sanitizePdfForAppNo(existing?.pdf_filename, bestApp) ||
              '',
            status_pdf_filename:
              sanitizePdfForAppNo(entry.status_pdf_filename, bestApp) ||
              sanitizePdfForAppNo(existing?.status_pdf_filename, bestApp) ||
              '',
          });
        } else if (inNum === exNum) {
          const bestApp = existing.application_no || appNoVal;
          appMap.set(mapKey, {
            ...entry,
            ...existing,
            pdf_filename:
              sanitizePdfForAppNo(existing.pdf_filename, bestApp) ||
              sanitizePdfForAppNo(entry.pdf_filename, bestApp) ||
              '',
            status_pdf_filename:
              sanitizePdfForAppNo(existing.status_pdf_filename, bestApp) ||
              sanitizePdfForAppNo(entry.status_pdf_filename, bestApp) ||
              '',
          });
        }
      };

      for (const s of Object.values(freshSubs)) {
        if (s.application_no) {
          putLatestBySicil(s);
        }
      }
      for (const s of scannedList) {
        if (s.application_no) {
          putLatestBySicil(s);
        }
      }
      for (const w of workers) {
        const sicilVal = String(w.sicil || w.code || '').trim();
        const dbSub = sicilVal ? freshSubs[sicilVal] : undefined;
        const wNum = w.applicationNo && /^\d+$/.test(w.applicationNo) ? Number(w.applicationNo) : 0;
        const dbNum = dbSub?.application_no && /^\d+$/.test(dbSub.application_no) ? Number(dbSub.application_no) : 0;
        const bestAppNo = dbNum >= wNum ? dbSub?.application_no || w.applicationNo || '' : w.applicationNo || '';
        const bestStatus =
          dbNum > wNum
            ? dbSub?.gosuslugi_status || 'Отправлено'
            : w.gosuslugiStatus || dbSub?.gosuslugi_status || 'Отправлено';
        const fullWorkerName = [w.lastName, w.firstName, w.middleName]
          .filter((p) => p && p.trim().toLowerCase() !== 'нет')
          .join(' ')
          .trim();
        putLatestBySicil({
          sicil_no: sicilVal,
          worker_name: fullWorkerName || `${w.lastName} ${w.firstName}`.trim(),
          citizenship: w.citizenship,
          notification_type: 'VKS_SALARY',
          period_code: periodCode,
          application_no: bestAppNo,
          gosuslugi_status: bestStatus,
          pdf_filename:
            sanitizePdfForAppNo(w.pdfFilename, bestAppNo) ||
            sanitizePdfForAppNo(dbSub?.pdf_filename, bestAppNo) ||
            '',
          status_pdf_filename:
            sanitizePdfForAppNo(w.statusPdfFilename, bestAppNo) ||
            sanitizePdfForAppNo(dbSub?.status_pdf_filename, bestAppNo) ||
            '',
        });
      }

      const getPendingStatusPriority = (stRaw?: string) => {
        const s = String(stRaw || '').trim();
        if (!s || /^Отправлено(\s*\(PDF не скачан\))?$|^В обработке$/i.test(s)) return 0;
        if (/^Отправлено в ведомство$/i.test(s)) return 1;
        if (/^Заявление зарегистрировано$|^Промежуточные результаты/i.test(s)) return 2;
        return 3;
      };

      const recordsToCheck = Array.from(appMap.values()).sort((a, b) => {
        const pa = getPendingStatusPriority(a.gosuslugi_status);
        const pb = getPendingStatusPriority(b.gosuslugi_status);
        if (pa !== pb) return pa - pb;
        const na = /^\d+$/.test(String(a.application_no || '')) ? Number(a.application_no) : 0;
        const nb = /^\d+$/.test(String(b.application_no || '')) ? Number(b.application_no) : 0;
        return nb - na;
      });

      const scannedWithAppNo = scannedList.filter((r) => Boolean(r.application_no));
      if (scannedWithAppNo.length > 0) {
        // Persist newly scanned PDF application numbers to Pondera DB immediately
        fetch('/api/gosuslugi/submissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ records: scannedWithAppNo }),
        }).catch(() => {});
      }

      // 3. Launch the standalone Gosuslugi Status Checker script on the bridge
      const res = await fetch(`${activeBridgeUrl}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'check_status',
          records: recordsToCheck,
        }),
      });

      if (res.ok) {
        showNotice(
          'success',
          lang === 'ru'
            ? `Запущена массовая проверка статусов в «Заявления» (lk.gosuslugi.ru/orders) без поштучного поиска...`
            : `Gosuslugi «Заявления» (lk.gosuslugi.ru/orders) üzerinden toplu başvuru durum sorgulama başlatıldı...`
        );
      } else {
        const err = await res.json();
        showNotice('error', err.error || 'Durum sorgulama başlatılamadı.');
      }
    } catch {
      showNotice(
        'error',
        lang === 'ru'
          ? 'Ошибка запуска проверки статусов Госуслуг.'
          : 'Gosuslugi durum sorgulama başlatılırken hata oluştu.'
      );
    } finally {
      setIsCheckingStatuses(false);
    }
  };

  // Manual One-by-One Status Search ('Tek Tek Statü Ara') with Scope & A4 Cropped Screenshot Option
  const handleStartSingleStatusSearch = async () => {
    if (bridgeStatus.status !== 'online') {
      setShowSingleStatusSearchModal(false);
      setShowAgentGuide(true);
      showNotice(
        'error',
        lang === 'ru'
          ? 'Локальный RPA агент не запущен! Скачайте обновлённый агент и запустите START_PONDERA_RPA_BRIDGE.bat'
          : 'Yerel RPA Ajanı çalışmıyor! Lütfen güncel ajan paketini indirip START_PONDERA_RPA_BRIDGE.bat dosyasını çalıştırın.'
      );
      return;
    }

    setIsCheckingStatuses(true);
    try {
      const freshSubs = await refreshSavedSubmissionsFromDb();
      const orderedRecords: GosuslugiSubmissionEntry[] = [];
      const seenAppNos = new Set<string>();
      const seenSicils = new Set<string>();

      for (const w of workers) {
        const sicilVal = String(w.sicil || w.code || '').trim();
        const dbSub = sicilVal ? freshSubs[sicilVal] : undefined;
        const wNum = w.applicationNo && /^\d+$/.test(w.applicationNo) ? Number(w.applicationNo) : 0;
        const dbNum = dbSub?.application_no && /^\d+$/.test(dbSub.application_no) ? Number(dbSub.application_no) : 0;
        const appNo = String(
          dbNum >= wNum ? dbSub?.application_no || w.applicationNo || '' : w.applicationNo || ''
        ).trim();
        if (!appNo || !/^\d{8,14}$/.test(appNo)) continue;
        const st = String(
          dbNum > wNum
            ? dbSub?.gosuslugi_status || 'Отправлено'
            : w.gosuslugiStatus || dbSub?.gosuslugi_status || ''
        ).trim();
        const stPdf =
          sanitizePdfForAppNo(dbSub?.status_pdf_filename, appNo) ||
          sanitizePdfForAppNo(w.statusPdfFilename, appNo);
        const regPdf =
          sanitizePdfForAppNo(dbSub?.pdf_filename, appNo) ||
          sanitizePdfForAppNo(w.pdfFilename, appNo);
        const alreadyHasStatusSc =
          (stPdf.toUpperCase().includes('_STATUS_A4') && stPdf.includes(appNo)) ||
          (regPdf.toUpperCase().includes('_STATUS_A4') && regPdf.includes(appNo));

        // User rule: If 'Услуга оказана' already has an A4 screenshot taken previously, never re-check/re-capture it;
        // for all other statuses, always re-check and capture!
        if (st === 'Услуга оказана' && (alreadyHasStatusSc || !captureStatusScreenshots || singleSearchScope === 'pending_only')) {
          continue;
        }
        const isFinalOrError =
          st === 'Услуга оказана' ||
          st === 'Услуга отказана' ||
          /^ошибк/i.test(st) ||
          w.status === 'error';

        if (singleSearchScope === 'pending_only' && !captureStatusScreenshots && isFinalOrError) {
          continue;
        }
        if (seenAppNos.has(appNo) || (sicilVal && seenSicils.has(sicilVal))) continue;
        seenAppNos.add(appNo);
        if (sicilVal) seenSicils.add(sicilVal);

        const fullWorkerName = [w.lastName, w.firstName, w.middleName]
          .filter((p) => p && p.trim().toLowerCase() !== 'нет')
          .join(' ')
          .trim();

        orderedRecords.push({
          sicil_no: sicilVal,
          worker_name: fullWorkerName || `${w.lastName} ${w.firstName}`.trim(),
          citizenship: w.citizenship,
          notification_type: 'VKS_SALARY',
          period_code: periodCode,
          application_no: appNo,
          gosuslugi_status: st || 'Отправлено',
          pdf_filename: regPdf,
          status_pdf_filename: stPdf,
        });
      }

      // If table is not loaded yet, fall back to freshSubs
      if (orderedRecords.length === 0) {
        for (const s of Object.values(freshSubs)) {
          const sicilVal = String(s.sicil_no || '').trim();
          const appNo = String(s.application_no || '').trim();
          if (
            !appNo ||
            !/^\d{8,14}$/.test(appNo) ||
            seenAppNos.has(appNo) ||
            (sicilVal && seenSicils.has(sicilVal))
          ) {
            continue;
          }
          const st = String(s.gosuslugi_status || '').trim();
          const stPdf = sanitizePdfForAppNo(s.status_pdf_filename, appNo);
          const regPdf = sanitizePdfForAppNo(s.pdf_filename, appNo);
          const alreadyHasStatusSc =
            (stPdf.toUpperCase().includes('_STATUS_A4') && stPdf.includes(appNo)) ||
            (regPdf.toUpperCase().includes('_STATUS_A4') && regPdf.includes(appNo));

          if (st === 'Услуга оказана' && (alreadyHasStatusSc || !captureStatusScreenshots || singleSearchScope === 'pending_only')) {
            continue;
          }
          const isFinalOrError =
            st === 'Услуга оказана' || st === 'Услуга отказана' || /^ошибк/i.test(st);
          if (singleSearchScope === 'pending_only' && !captureStatusScreenshots && isFinalOrError) continue;
          seenAppNos.add(appNo);
          if (sicilVal) seenSicils.add(sicilVal);
          orderedRecords.push({
            ...s,
            pdf_filename: regPdf,
            status_pdf_filename: stPdf,
          });
        }
      }

      if (orderedRecords.length === 0) {
        showNotice(
          'info',
          lang === 'ru'
            ? 'Нет заявлений, подходящих под выбранный фильтр для поштучного поиска.'
            : 'Seçilen kritere uygun tek tek aranacak başvuru numarası bulunamadı.'
        );
        return;
      }

      if (singleSearchScope === 'pending_only') {
        const getPendingPri = (stRaw?: string) => {
          const s = String(stRaw || '').trim();
          if (!s || /^Отправлено(\s*\(PDF не скачан\))?$|^В обработке$/i.test(s)) return 0;
          if (/^Отправлено в ведомство$/i.test(s)) return 1;
          if (/^Заявление зарегистрировано$|^Промежуточные результаты/i.test(s)) return 2;
          return 3;
        };
        orderedRecords.sort((a, b) => {
          const pa = getPendingPri(a.gosuslugi_status);
          const pb = getPendingPri(b.gosuslugi_status);
          if (pa !== pb) return pa - pb;
          const na = /^\d+$/.test(String(a.application_no || '')) ? Number(a.application_no) : 0;
          const nb = /^\d+$/.test(String(b.application_no || '')) ? Number(b.application_no) : 0;
          return nb - na;
        });
      }

      const res = await fetch(`${activeBridgeUrl}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'check_status_single',
          search_scope: singleSearchScope,
          capture_screenshots: captureStatusScreenshots,
          records: orderedRecords,
        }),
      });

      if (res.ok) {
        setShowSingleStatusSearchModal(false);
        showNotice(
          'success',
          lang === 'ru'
            ? `Запущен поштучный поиск статусов (${orderedRecords.length} заявл.)${
                captureStatusScreenshots ? ' + сохранение A4 скриншотов' : ''
              }...`
            : `Tek tek statü sorgulama (${orderedRecords.length} başvuru)${
                captureStatusScreenshots ? ' + A4 Print Screen kaydı' : ''
              } başlatıldı...`
        );
      } else {
        const err = await res.json();
        showNotice('error', err.error || 'Tek tek statü arama başlatılamadı.');
      }
    } catch {
      showNotice(
        'error',
        lang === 'ru'
          ? 'Ошибка запуска поштучного поиска статусов.'
          : 'Tek tek statü sorgulama başlatılırken hata oluştu.'
      );
    } finally {
      setIsCheckingStatuses(false);
    }
  };

  const isOnline = bridgeStatus.status === 'online';
  const isRunning = bridgeStatus.running;
  const isPaused = Boolean(bridgeStatus.paused && isRunning);
  const isWaitingManual = Boolean((bridgeStatus.waiting_for_manual || bridgeStatus.paused) && isRunning);

  // Reset table pagination when filter or search changes
  useEffect(() => {
    setTablePage(1);
  }, [queueFilter, searchQuery, activeComputerFilter]);

  // Validation & Queue Statistics (single-pass memoized over 3,088 rows)
  const {
    validWorkers,
    invalidWorkers,
    selectedValidCount,
    validCount,
    invalidCount,
    completedCount,
    receiptPdfCount,
    statusPdfCount,
    mvdNotFoundCount,
    errorCount,
  } = useMemo(() => {
    const validArr: GosuslugiVksWorkerRecord[] = [];
    const invalidArr: GosuslugiVksWorkerRecord[] = [];
    let selectedValid = 0;
    let completed = 0;
    let receiptPdf = 0;
    let statusPdf = 0;
    let mvdNotFound = 0;
    let errCnt = 0;

    for (const w of workers) {
      const alreadySent = isWorkerAlreadySentToGosuslugi(w);
      const mvdMissing = isWorkerMvdNotFound(w);
      const isRowValid = validationMap[w.id]?.isValid ?? true;

      if (!alreadySent && !mvdMissing && isRowValid) {
        validArr.push(w);
        if (w.selected) selectedValid++;
      }
      if (!alreadySent && !isRowValid) {
        invalidArr.push(w);
      }
      if (w.status === 'success') completed++;
      if (w.pdfFilename && !w.pdfFilename.toUpperCase().includes('_STATUS_A4')) {
        receiptPdf++;
      }
      if (
        w.statusPdfFilename ||
        (w.pdfFilename && w.pdfFilename.toUpperCase().includes('_STATUS_A4'))
      ) {
        statusPdf++;
      }
      if (mvdMissing) {
        mvdNotFound++;
      } else if (w.status === 'error') {
        errCnt++;
      }
    }

    return {
      validWorkers: validArr,
      invalidWorkers: invalidArr,
      selectedValidCount: selectedValid,
      validCount: selectedValid,
      invalidCount: invalidArr.length,
      completedCount: completed || bridgeStatus.success,
      receiptPdfCount: Math.max(receiptPdf, masterSummary?.totalPdf || 0),
      statusPdfCount: Math.max(statusPdf, masterSummary?.totalStatusPdf || 0),
      mvdNotFoundCount: mvdNotFound,
      errorCount: errCnt || bridgeStatus.errors,
    };
  }, [
    workers,
    validationMap,
    bridgeStatus.success,
    bridgeStatus.errors,
    masterSummary?.totalPdf,
    masterSummary?.totalStatusPdf,
  ]);

  // Filtered rows by tab ('all' | 'ready' | 'invalid' | 'sent' | 'has_status_pdf' | 'mvd_not_found' | 'error') + search query
  const filteredWorkers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workers.filter((w) => {
      const isRowValid = validationMap[w.id]?.isValid ?? true;
      const isSentRow = w.status === 'success' || isWorkerAlreadySentToGosuslugi(w);
      const hasStatusPdfRow =
        Boolean(w.statusPdfFilename) ||
        Boolean(w.pdfFilename && w.pdfFilename.toUpperCase().includes('_STATUS_A4'));
      const isMvdNotFoundRow = isWorkerMvdNotFound(w);
      if (queueFilter === 'ready' && (isSentRow || isMvdNotFoundRow || !isRowValid || !w.selected))
        return false;
      if (queueFilter === 'invalid' && (isSentRow || isRowValid)) return false;
      if (queueFilter === 'sent' && !isSentRow) return false;
      if (queueFilter === 'has_status_pdf' && !hasStatusPdfRow) return false;
      if (queueFilter === 'mvd_not_found' && !isMvdNotFoundRow) return false;
      if (queueFilter === 'error' && (w.status !== 'error' || isMvdNotFoundRow)) return false;

      if (pastedSicilLookup.size > 0 && !matchesSicilLookup(pastedSicilLookup, w.sicil, w.code, w.passportNumber, w.inn)) {
        return false;
      }

      if (!q) return true;
      return (
        w.lastName.toLowerCase().includes(q) ||
        w.firstName.toLowerCase().includes(q) ||
        w.code.toLowerCase().includes(q) ||
        w.sicil.toLowerCase().includes(q) ||
        w.passportNumber.toLowerCase().includes(q) ||
        w.inn.toLowerCase().includes(q) ||
        w.rnrNumber.toLowerCase().includes(q) ||
        Boolean(w.applicationNo && w.applicationNo.toLowerCase().includes(q))
      );
    });
  }, [workers, validationMap, queueFilter, searchQuery, pastedSicilLookup]);

  const totalTablePages = Math.max(1, Math.ceil(filteredWorkers.length / tablePageSize));
  const safeTablePage = Math.min(tablePage, totalTablePages);
  const paginatedWorkers = useMemo(() => {
    const startIdx = (safeTablePage - 1) * tablePageSize;
    return filteredWorkers.slice(startIdx, startIdx + tablePageSize);
  }, [filteredWorkers, safeTablePage, tablePageSize]);

  // Find active row index for step banner
  const activeWorkerObj = workers.find((w) => {
    const codeKey = w.code || w.sicil;
    return (
      w.status === 'processing' ||
      (isRunning &&
        ((bridgeStatus.active_worker_code && codeKey === bridgeStatus.active_worker_code) ||
          (bridgeStatus.active_worker_name &&
            `${w.lastName} ${w.firstName}`
              .toLowerCase()
              .includes(bridgeStatus.active_worker_name.toLowerCase()))))
    );
  });

  const descriptionTooltipText =
    lang === 'ru'
      ? 'Полная замена Power Automate Desktop (PAD). Загрузите список ВКС из Excel или базы Pondera HR и отслеживайте заполнение каждой строки на Госуслугах в реальном времени.'
      : 'Power Automate Desktop (PAD) yerine doğrudan tarayıcı otomasyonu. Excel yükleyin veya veritabanından VKS uzmanlarını çekin; hangi satırın Gosuslugi üzerinde işlendiğini canlı takip edin.';

  return (
    <div className="pondera-3d-page p-3 sm:p-5 lg:p-6 space-y-4 max-w-[1600px] mx-auto [overflow-anchor:none]">
      {/* Animations for RPA Assistant */}
      <style>{`
        @keyframes rpaBotRoam {
          0%, 100% { transform: translate(0px, 0px) rotate(0deg); }
          25% { transform: translate(-6px, -7px) rotate(-1.5deg); }
          50% { transform: translate(0px, -11px) rotate(0deg); }
          75% { transform: translate(6px, -6px) rotate(1.5deg); }
        }
        @keyframes rpaWaveArm {
          0%, 100% { transform: rotate(0deg); }
          25% { transform: rotate(-22deg); }
          50% { transform: rotate(8deg); }
          75% { transform: rotate(-18deg); }
        }
        @keyframes rpaEyeScan {
          0%, 100% { transform: translateX(0px); }
          30% { transform: translateX(-2.5px); }
          70% { transform: translateX(2.5px); }
        }
        @keyframes rpaEyeBlink {
          0%, 46%, 50%, 96%, 100% { transform: scaleY(1); }
          48%, 98% { transform: scaleY(0.15); }
        }
        @keyframes rpaThrusterPulse {
          0%, 100% { transform: scaleX(0.9) scaleY(1); opacity: 0.7; }
          50% { transform: scaleX(1.18) scaleY(1.25); opacity: 1; }
        }
        @keyframes rpaAntennaPing {
          0% { transform: scale(0.9); opacity: 0.9; }
          100% { transform: scale(2.1); opacity: 0; }
        }
        .rpa-bot-roam {
          animation: rpaBotRoam 4.2s ease-in-out infinite;
        }
        .rpa-wave-arm {
          transform-origin: 68px 54px;
          animation: rpaWaveArm 2.2s ease-in-out infinite;
        }
        .rpa-eye-scan {
          animation: rpaEyeScan 3.4s ease-in-out infinite;
        }
        .rpa-eye-blink {
          transform-origin: 48px 34px;
          animation: rpaEyeBlink 4.5s ease-in-out infinite;
        }
        .rpa-thruster-pulse {
          transform-origin: 48px 84px;
          animation: rpaThrusterPulse 1.3s ease-in-out infinite;
        }
        .rpa-antenna-ping {
          transform-origin: 48px 10px;
          animation: rpaAntennaPing 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;
        }
      `}</style>

      {/* PAGE-CONNECTED 3D SLANTED RIBBON TAB BAR (LEFT-ALIGNED, EQUAL COMPACT WIDTH) */}
      <div>
        <WindowsTabBar
          activeId={serviceTab}
          onChange={(id) =>
            setServiceTab(id as 'vks' | 'hiring' | 'dismissal' | 'registration')
          }
          tabs={[
            {
              id: 'vks',
              label: lang === 'ru' ? '1. ВКС Зарплата' : '1. VKS Maaş',
              badge: '600585/1',
              icon: <Bot className="w-3.5 h-3.5" />,
              accent: 'emerald',
              title: '1. VKS Maaş Bildirimi (600585/1)',
            },
            {
              id: 'hiring',
              label: lang === 'ru' ? '2. Приём (МВД)' : '2. İşe Alım',
              badge: '600585/1',
              icon: <UserPlus className="w-3.5 h-3.5" />,
              accent: 'indigo',
              title: '2. İşe Alım Bildirimi (600585/1)',
            },
            {
              id: 'dismissal',
              label: lang === 'ru' ? '3. Увольнение' : '3. İşten Çıkış',
              badge: '600585/1',
              icon: <UserMinus className="w-3.5 h-3.5" />,
              accent: 'indigo',
              title: '3. İşten Çıkış Bildirimi (600585/1)',
            },
            {
              id: 'registration',
              label: lang === 'ru' ? '4. Регистрация' : '4. Registre',
              badge: '600380/1',
              icon: <MapPin className="w-3.5 h-3.5" />,
              accent: 'emerald',
              title: '4. Registre — Göç Kaydı (600380/1)',
            },
            {
              id: 'analytics',
              label: lang === 'ru' ? '5. ВКС Статистика' : '5. VKS İstatistik',
              badge: lang === 'ru' ? 'Анализ' : 'Analiz',
              icon: <Activity className="w-3.5 h-3.5" />,
              accent: 'emerald',
              title: lang === 'ru' ? '5. ВКС Статистика и Аналитика' : '5. VKS İstatistik & Analiz',
            },
          ]}
          rightSlot={
            <div className="flex items-center gap-2">
              <a
                href="/Pondera_Gosuslugi_Agent.zip"
                download="Pondera_Gosuslugi_Agent.zip"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/70 dark:hover:bg-amber-900/70 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 transition no-underline"
                title="Güncel Python RPA dosyalarını (.zip) bilgisayarınıza yeniden indirin"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{lang === 'ru' ? 'Скачать RPA (.zip)' : 'RPA Paketi İndir (.zip)'}</span>
              </a>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] border ${
                  bridgeStatus.status === 'online'
                    ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    bridgeStatus.status === 'online' ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                  }`}
                />
                <span>{bridgeStatus.status === 'online' ? 'RPA Köprüsü Aktif (8088)' : 'RPA Köprüsü Kapalı'}</span>
              </span>
            </div>
          }
        />

        {/* TAB 5: VKS ANALYTICS & STATISTICS */}
        {serviceTab === 'analytics' && (
          <div className="mt-1">
            <GosuslugiAnalyticsPanel />
          </div>
        )}

        {/* TAB 4: MIGRATION REGISTRATION (REGISTRE — GOSUSLUGI 600380/1) */}
        {serviceTab === 'registration' && (
          <div className="mt-0">
            <GosuslugiRegistrationPanel
              activeBridgeUrl={activeBridgeUrl}
              bridgeStatus={bridgeStatus}
              onOpenChrome={handleOpenChrome}
              isLaunchingChrome={isLaunchingChrome}
            />
          </div>
        )}

        {/* TAB 2: HIRING NOTIFICATION (UNIFIED PATENT + VISA/RNR + EAES — GOSUSLUGI 600585/1) */}
        {serviceTab === 'hiring' && (
          <div className="mt-0">
            <GosuslugiDismissalPanel
              notificationMode="hiring"
              activeBridgeUrl={activeBridgeUrl}
              bridgeStatus={bridgeStatus}
              onOpenChrome={handleOpenChrome}
              isLaunchingChrome={isLaunchingChrome}
              onShowAgentGuide={() => setShowAgentGuide(true)}
            />
          </div>
        )}
      </div>

      {/* TAB 3: DISMISSAL NOTIFICATION (PORTED FROM POWERISE WITH FULL PONDERA HR CONTROLS) */}
      {serviceTab === 'dismissal' && (
        <div className="-mt-4">
          <GosuslugiDismissalPanel
            notificationMode="dismissal"
            activeBridgeUrl={activeBridgeUrl}
            bridgeStatus={bridgeStatus}
            onOpenChrome={handleOpenChrome}
            isLaunchingChrome={isLaunchingChrome}
            onShowAgentGuide={() => setShowAgentGuide(true)}
          />
        </div>
      )}

      {/* TAB 1: VKS SALARY NOTIFICATION */}
      {serviceTab === 'vks' && (
        <>
      {/* Hidden Excel File Input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileUpload}
        accept=".xlsx,.xls"
        className="hidden"
      />

      {/* COMPACT TOP HEADER BAR (CONNECTED DIRECTLY TO TAB BAR ABOVE) */}
      <div className="-mt-4 bg-white dark:bg-[#111F38] rounded-b-2xl border border-slate-300/80 dark:border-slate-800 px-3 sm:px-4 py-3 text-slate-900 dark:text-white shadow-xs relative overflow-x-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
          {/* Left: Icon + Title + Hover Tooltip + Status Badges */}
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div
              className="inline-flex items-center p-1 rounded-lg bg-white dark:bg-white/95 border border-slate-200/90 dark:border-slate-300 shadow-2xs select-none"
              title="Госуслуги (ЕПГУ 600585/1)"
            >
              <img
                src="/gosuslugi-logo.png"
                alt="госуслуги"
                className="h-7 w-7 object-contain block"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-semibold tracking-tight text-slate-950 dark:text-white">
                {lang === 'ru'
                  ? 'Уведомление МВД о выплате ЗП ВКС'
                  : 'VKS Maaş Bildirimi (МВД)'}
              </h1>

              {/* Hover Tooltip Icon for Description */}
              <div className="relative group inline-flex items-center">
                <button
                  type="button"
                  className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 border border-slate-300/80 dark:border-slate-700 flex items-center justify-center transition cursor-help"
                  aria-label="Info"
                >
                  <Info className="w-3 h-3" />
                </button>
                <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-200 absolute left-0 top-7 z-50 w-80 sm:w-96 p-3 rounded-xl bg-slate-900 text-white text-xs leading-relaxed shadow-xl border border-slate-700">
                  <div className="font-semibold text-indigo-400 mb-1 flex items-center gap-1.5">
                    <Bot className="w-3.5 h-3.5" />
                    <span>Pondera Playwright RPA (Форма ЕПГУ 600585/1)</span>
                  </div>
                  {descriptionTooltipText}
                </div>
              </div>

              {/* Single Live Agent Status Pill */}
              {isOnline ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-300 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  {lang === 'ru' ? 'RPA Онлайн (8088)' : 'RPA Aktif (8088)'}
                </span>
              ) : (
                <button
                  onClick={() => setShowAgentGuide(!showAgentGuide)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 dark:bg-amber-500/15 border border-amber-300/90 dark:border-amber-500/30 text-amber-900 dark:text-amber-300 hover:bg-amber-100 cursor-pointer transition"
                >
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span>{lang === 'ru' ? 'Агент выкл. (8088)' : 'Ajan Kapalı (8088)'}</span>
                  <HelpCircle className="w-3 h-3 opacity-75" />
                </button>
              )}

              {bridgeStatus.chrome_ready && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 dark:bg-blue-500/15 border border-blue-300 dark:border-blue-500/30 text-blue-800 dark:text-blue-300">
                  <Globe className="w-3 h-3" />
                  Chrome (9222)
                </span>
              )}
            </div>
          </div>

          {/* Right: Clean Consolidated Toolbar */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            {/* Quarter / Archive Selector */}
            <div className="h-8 px-2.5 rounded-lg border border-indigo-300 dark:border-indigo-500/40 bg-indigo-50/90 dark:bg-indigo-950/60 inline-flex items-center gap-1.5 max-w-full min-w-0">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <select
                value={selectedQuarter || quarterOverview?.defaultQuarter || '2026-3'}
                onChange={(e) => handleSwitchQuarterView(e.target.value)}
                className="bg-transparent text-xs font-semibold text-indigo-950 dark:text-indigo-100 focus:outline-none cursor-pointer pr-1 max-w-full truncate"
                title="Çeyrek dönem verilerini seçin (bitmeyen çeyreklerde tamamlanan bir önceki çeyrek varsayılan seçilidir)"
              >
                {quarterOverview?.quarters && quarterOverview.quarters.length > 0 ? (
                  quarterOverview.quarters.map((q) => (
                    <option
                      key={q.quarter_code}
                      value={q.quarter_code}
                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    >
                      {q.is_active
                        ? `🟢 ${lang === 'ru' ? `Активный: ${q.short_label_ru}` : `Aktif: ${q.short_label_tr}`} (${q.period_start}–${q.period_end})`
                        : q.is_archived
                        ? `📦 ${lang === 'ru' ? q.short_label_ru : q.short_label_tr} (${q.master_count} VKS / ${q.completed_count} ${lang === 'ru' ? 'Оказ.' : 'Onay'})`
                        : `🗓️ ${lang === 'ru' ? `План: ${q.short_label_ru}` : `Planlanan: ${q.short_label_tr}`} (${q.period_start}–${q.period_end})`}
                    </option>
                  ))
                ) : (
                  <>
                    <option
                      value={quarterOverview?.activeQuarter || '2026-4'}
                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    >
                      🟢 Aktif: {quarterOverview?.shortLabelTr || '2026 4. Çeyrek'} ({quarterOverview?.periodStart || '01.10.2026'}–{quarterOverview?.periodEnd || '31.12.2026'})
                    </option>
                    {(quarterOverview?.archives || []).map((arch) => (
                      <option
                        key={arch.quarter_code}
                        value={arch.quarter_code}
                        className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        📦 {arch.quarter_code} ({arch.master_count} VKS / {arch.completed_count} Onay)
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>

            {/* Add New Quarter Button (e.g. 2027 Q1) */}
            <button
              type="button"
              onClick={() => {
                if (!requireWritePermission('Yeni Çeyrek Ekleme', 'Добавление нового квартала')) return;
                setShowAddQuarterModal(true);
              }}
              className="h-8 px-2.5 rounded-lg border border-indigo-300 dark:border-indigo-400/40 bg-indigo-100/85 hover:bg-indigo-200/80 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 text-indigo-950 dark:text-indigo-100 font-semibold text-xs inline-flex items-center gap-1 cursor-pointer transition shadow-2xs"
              title={
                lang === 'ru'
                  ? 'Добавить новый квартал ВКС (например, 1 Квартал 2027)'
                  : 'Uygulamaya yeni çeyrek dönemi ekle (örn: 2027 1. Çeyrek)'
              }
            >
              <Plus className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300" />
              <span>{lang === 'ru' ? 'Новый квартал' : 'Yeni Çeyrek'}</span>
            </button>

            {/* 15-Minute VKS Notification Stop / Enable Toggle Button */}
            <button
              type="button"
              onClick={handleToggle15MinNotifications}
              disabled={isToggling15Min}
              title={
                quarterOverview?.notifications15MinEnabled
                  ? '15 dakikalık VKS bildirimlerini durdurmak için tıklayın'
                  : 'VKS bildirim döneminde 15 dakikalık otomatik Telegram & E-posta özetini tekrar aktif etmek için tıklayın'
              }
              className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50 ${
                quarterOverview?.notifications15MinEnabled
                  ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/90 hover:bg-emerald-200/80 dark:bg-emerald-500/20 text-emerald-950 dark:text-emerald-200'
                  : 'border-amber-300 dark:border-amber-600/50 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
              }`}
            >
              {quarterOverview?.notifications15MinEnabled ? (
                <>
                  <Bell className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300 animate-pulse" />
                  <span>{isToggling15Min ? '...' : '15 Dk Bildirimi: Aktif'}</span>
                </>
              ) : (
                <>
                  <BellOff className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
                  <span>{isToggling15Min ? '...' : '15 Dk Bildirimi: Durduruldu'}</span>
                </>
              )}
            </button>

            {/* Admin Quarter Archive Button */}
            {!isArchivedQuarter &&
              ((quarterOverview?.activeMasterCount || 0) > 0 ||
                (quarterOverview?.activeSentCount || 0) > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    if (!requireAdminPermission('Dönemi Arşivle', 'Архивация квартала')) return;
                    handleArchiveActiveQuarter();
                  }}
                  disabled={isArchivingQuarter}
                  className="h-8 px-2.5 rounded-lg border border-purple-300 dark:border-purple-600/50 bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/50 text-purple-900 dark:text-purple-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                  title="Mevcut çeyrek verilerini arşivleyip bir sonraki çeyreğe temiz kuyrukla geç"
                >
                  <Archive className="w-3.5 h-3.5 text-purple-700 dark:text-purple-300" />
                  <span>{isArchivingQuarter ? 'Arşivleniyor...' : 'Dönemi Arşivle'}</span>
                </button>
              )}

            <button
              onClick={triggerExcelFileSelect}
              disabled={isUploadingExcel || isArchivedQuarter}
              className="h-8 px-3 rounded-lg border border-indigo-300 dark:border-indigo-400/40 bg-indigo-100/85 hover:bg-indigo-200/80 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 text-indigo-950 dark:text-indigo-100 font-semibold text-xs inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition disabled:opacity-50"
              title={
                isArchivedQuarter
                  ? 'Arşiv görünümünde Excel yüklenemez — önce Aktif Döneme geçin'
                  : 'Yeni çeyrek VKS listesi veya düzeltilmiş şablon Excel dosyasını yükle'
              }
            >
              {isUploadingExcel ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-700 dark:text-indigo-300" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300" />
              )}
              <span>
                {isUploadingExcel
                  ? lang === 'ru'
                    ? 'Загрузка...'
                    : 'Yükleniyor...'
                  : lang === 'ru'
                  ? 'Загрузить Excel'
                  : 'Excel Yükle'}
              </span>
            </button>

            <button
              onClick={handleLoadFromDatabase}
              disabled={isLoadingDb || isArchivedQuarter}
              className="h-8 px-2.5 rounded-lg border border-slate-300/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
            >
              {isLoadingDb ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-700" />
              ) : (
                <Database className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
              )}
              <span>{lang === 'ru' ? 'Из базы' : 'Sistemden Çek'}</span>
            </button>

            {canDownloadExcel && (
              <>
                <button
                  onClick={handleExportExcel}
                  className="h-8 px-2.5 rounded-lg border border-slate-300/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Download className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300" />
                  <span>{lang === 'ru' ? 'Экспорт' : 'Excel İndir'}</span>
                </button>

                <button
                  onClick={handleDownloadVksTemplate}
                  title={
                    lang === 'ru'
                      ? 'Скачать актуальный шаблон Excel для ВКС (с колонками 1-месяц, 2-месяц, 3-месяц, РазмерВыплаты, ДатаУвольнения)'
                      : 'Güncel VKS Excel şablonunu indir (1-месяц, 2-месяц, 3-месяц, РазмерВыплаты, ДатаУвольнения dahil)'
                  }
                  className="h-8 px-2.5 rounded-lg border border-emerald-300/90 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-900 dark:text-emerald-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{lang === 'ru' ? 'Шаблон Excel' : 'Excel Şablonu'}</span>
                </button>

                <a
                  href={`/api/gosuslugi/master-list/export-errors?mode=only_data_errors&computer=${activeComputerFilter}${selectedQuarter ? `&quarter=${encodeURIComponent(selectedQuarter)}` : ''}`}
                  download
                  title="SADECE bizim eksik/hatalı girdiğimiz veri hatalarını (ИНН, РНР, Blank, Sözleşme Tarihi) açıklamalı ve renkli şablon formatında indir"
                  className="h-8 px-2.5 rounded-lg border border-amber-300/90 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition no-underline"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span>{lang === 'ru' ? 'Шаблон Ошибок Данных' : 'Veri Hatalı Şablon'}</span>
                </a>

                <a
                  href={`/api/gosuslugi/master-list/export-errors?computer=${activeComputerFilter}${selectedQuarter ? `&quarter=${encodeURIComponent(selectedQuarter)}` : ''}`}
                  download
                  title="Tüm Hatalı (Ошибка / Eksik Veri) kayıtları şablon formatında indir"
                  className="h-8 px-2.5 rounded-lg border border-slate-300/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-800 dark:text-slate-100 font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer transition no-underline"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                  <span>{lang === 'ru' ? 'Шаблон Всех Ошибок' : 'Tüm Hatalı Şablon'}</span>
                </a>

                <a
                  href={`/api/gosuslugi/master-list/export-errors?mode=refused&computer=${activeComputerFilter}${selectedQuarter ? `&quarter=${encodeURIComponent(selectedQuarter)}` : ''}`}
                  download
                  title="Услуга отказана (МВД Red) alan kayıtları şablon formatında indir"
                  className="h-8 px-2.5 rounded-lg border border-slate-300/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-orange-50 dark:hover:bg-orange-950/40 text-slate-800 dark:text-slate-100 font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer transition no-underline"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
                  <span>{lang === 'ru' ? 'Шаблон Отказов' : 'Red Şablon'}</span>
                </a>
              </>
            )}

            <a
              href={isAdmin ? '/api/gosuslugi/pdf/zip?type=receipt' : '#'}
              download={isAdmin ? 'Pondera_VKS_Gosuslugi_Receipt_PDFs_2026-3.zip' : undefined}
              onClick={(e) => {
                if (!isAdmin) {
                  e.preventDefault();
                  showSalaryPdfPermissionDenied();
                }
              }}
              title="İndirilen tüm VKS başvuru makbuzu (Заявка) PDF'lerini tek ZIP arşivi olarak indir (Admin Yetkisi)"
              className="h-8 px-2.5 rounded-lg border border-slate-300/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer transition no-underline"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>
                {lang === 'ru'
                  ? `Заявка PDF ZIP (${receiptPdfCount})`
                  : `Başvuru PDF ZIP (${receiptPdfCount})`}
              </span>
            </a>

            <a
              href="/api/gosuslugi/pdf/zip?type=status"
              download="Pondera_VKS_Gosuslugi_Status_A4_PDFs_2026-3.zip"
              title="İndirilen tüm Gosuslugi A4 Statü Ekran Görüntüsü (_STATUS_A4.pdf) dosyalarını tek ZIP arşivi olarak indir"
              className="h-8 px-2.5 rounded-lg border border-indigo-300/90 dark:border-indigo-700 bg-indigo-50/90 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-900 dark:text-indigo-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition no-underline"
            >
              <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>
                {lang === 'ru'
                  ? `Статус PDF ZIP (${statusPdfCount})`
                  : `Statü PDF ZIP (${statusPdfCount})`}
              </span>
            </a>

            <button
              onClick={() => setShowMailRuModal(true)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
              title="Mail.ru üzerinden otomatik başvuru durumu kontrolü"
            >
              <Mail className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Mail.ru</span>
              {mailRuHasPassword && (
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              )}
            </button>

            <button
              onClick={() => setShowConfigPanel(!showConfigPanel)}
              className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                showConfigPanel
                  ? 'border-indigo-300 dark:border-indigo-500/50 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{lang === 'ru' ? 'Параметры' : 'Ayarlar'}</span>
            </button>
          </div>
        </div>

        {/* Archive / Planned / Active Quarter Readiness Banner */}
        {selectedQuarterStatus === 'planned' ? (
          <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-indigo-50/95 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950 dark:text-indigo-200">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>
                <strong>
                  🗓️ {lang === 'ru' ? 'Планируемый квартал' : 'Planlanan Yeni Dönem'} ({periodCode} • {periodStart}–{periodEnd}):
                </strong>{' '}
                {lang === 'ru'
                  ? 'Период добавлен в список. Когда начнется подача уведомлений, сделайте его активным рабочим периодом для загрузки Excel.'
                  : 'Bu çeyrek dönem listesine eklendi. Bildirim zamanı geldiğinde aktif çalışma dönemine alarak Excel listesini yükleyebilirsiniz.'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={isActivatingQuarter}
                onClick={() => {
                  if (!requireAdminPermission('Bu Çeyreği Aktif Dönem Yap', 'Сделать активным периодом')) return;
                  handleActivateSelectedQuarter(periodCode);
                }}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs cursor-pointer transition disabled:opacity-50"
              >
                {isActivatingQuarter
                  ? '...'
                  : lang === 'ru'
                  ? '🟢 Сделать активным периодом'
                  : '🟢 Bu Çeyreği Aktif Dönem Yap'}
              </button>
              {quarterOverview?.defaultQuarter && quarterOverview.defaultQuarter !== periodCode && (
                <button
                  type="button"
                  onClick={() => handleSwitchQuarterView(quarterOverview.defaultQuarter)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer transition"
                >
                  📊 {quarterOverview.defaultQuarter} {lang === 'ru' ? 'Данные' : 'Verilerine Dön'}
                </button>
              )}
            </div>
          </div>
        ) : isArchivedQuarter ? (
          <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-sky-50/95 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800/70 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-950 dark:text-sky-200">
            <div className="flex items-center gap-2">
              <Archive className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span>
                <strong>
                  📊 {periodCode} ({periodStart} – {periodEnd}):
                </strong>{' '}
                {periodCode === quarterOverview?.defaultQuarter
                  ? lang === 'ru'
                    ? `Текущий квартал (${quarterOverview?.shortLabelRu || '4 Кв. 2026'}) еще не завершен (до ${quarterOverview?.periodEnd || '31.12.2026'}), поэтому по умолчанию открыты данные завершенного квартала.`
                    : `${quarterOverview?.shortLabelTr || '2026 4. Çeyrek'} son günü (${quarterOverview?.periodEnd || '31.12.2026'}) henüz dolmadığı için tamamlanan bu çeyrek varsayılan olarak gösterilmektedir. Yeni liste yüklemek için Aktif Döneme geçebilirsiniz.`
                  : lang === 'ru'
                  ? 'Просмотр архивных данных квартала (только чтение).'
                  : 'Tamamlanmış çeyrek arşiv verilerini görüntülüyorsunuz (Salt Okunur).'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => handleSwitchQuarterView(quarterOverview?.activeQuarter || 'active')}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs cursor-pointer transition"
            >
              🟢 {lang === 'ru' ? 'К активному периоду' : 'Aktif Döneme Geç'} ({quarterOverview?.shortLabelTr || '2026 4. Çeyrek'})
            </button>
          </div>
        ) : (
          workers.length === 0 &&
          !isLoadingMaster && (
            <div className="mt-3 px-3.5 py-2.5 rounded-xl bg-emerald-50/85 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/70 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950 dark:text-emerald-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>
                  <strong>{quarterOverview?.activeLabelTr || '2026 4. Çeyrek (01.10.2026 – 31.12.2026)'} Liste Yüklemeye Hazır:</strong>{' '}
                  {quarterOverview?.periodEnd || '31.12.2026'} son gününden sonra bu dönem otomatik varsayılan olarak açılacaktır. Yeni dönem VKS maaş listesini <strong>Excel Yükle</strong> butonuyla yükleyebilirsiniz.
                </span>
              </div>
              {quarterOverview?.defaultQuarter &&
                quarterOverview.defaultQuarter !== quarterOverview.activeQuarter && (
                  <button
                    type="button"
                    onClick={() => handleSwitchQuarterView(quarterOverview.defaultQuarter)}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer transition"
                  >
                    📊 {quarterOverview.defaultQuarter} Verilerine Dön
                  </button>
                )}
            </div>
          )
        )}

        {/* Collapsible PAD Form Parameters (Period, Address, Postal Code, PDF Period Code) */}
        {showConfigPanel && (
          <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 md:grid-cols-5 gap-3 bg-slate-50/90 dark:bg-slate-900/70 p-3.5 rounded-xl border border-slate-200/60 dark:border-slate-800">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {lang === 'ru' ? 'Начало периода (di17_start)' : 'Dönem Başlangıcı (НачалоПериода)'}
              </label>
              <input
                type="text"
                value={periodStart}
                onChange={(e) => {
                  const val = e.target.value;
                  setPeriodStart(val);
                  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(val.trim());
                  if (m) {
                    const mm = Number(m[2]);
                    const yyyy = Number(m[3]);
                    if (mm >= 1 && mm <= 12) {
                      setPeriodCode(`${yyyy}-${Math.floor((mm - 1) / 3) + 1}`);
                    }
                  }
                }}
                placeholder="01.10.2026"
                className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {lang === 'ru' ? 'Конец периода (di17_end)' : 'Dönem Bitişi (КонецПериода)'}
              </label>
              <input
                type="text"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                placeholder="31.12.2026"
                className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {lang === 'ru' ? 'Период для имени PDF' : 'PDF Dosya Adı Dönemi'}
              </label>
              <input
                type="text"
                value={periodCode}
                onChange={(e) => setPeriodCode(e.target.value)}
                placeholder="2026-4"
                title="<GosuslugiNo>_<ФИО>_<Период>.pdf"
                className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                {lang === 'ru' ? 'Почтовый индекс (#index)' : 'Posta Kodu (Индекс)'}
              </label>
              <input
                type="text"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                placeholder="626150"
                className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div className="flex items-end">
              <button
                onClick={handleApplyGlobalParamsToRows}
                className="w-full h-8 px-3 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/85 hover:bg-emerald-200/80 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-950 dark:text-emerald-100 font-bold text-xs shadow-2xs cursor-pointer transition"
              >
                {lang === 'ru' ? 'Применить ко всем строкам' : 'Tüm Satırlara Uygula'}
              </button>
            </div>

            <div className="md:col-span-5 flex flex-col md:flex-row md:items-center gap-3">
              <div className="flex-1">
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  {lang === 'ru'
                    ? 'Адрес места работы (Month1End в PAD)'
                    : 'Çalışma Yeri Adresi (PAD Month1End değişkeni)'}
                </label>
                <input
                  type="text"
                  value={workAddress}
                  onChange={(e) => setWorkAddress(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div className="md:w-72">
                <label className="block text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mb-1 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {lang === 'ru'
                    ? 'Организация (Контроль Госуслуг)'
                    : 'Resmi Şirket (Gosuslugi Kontrolü)'}
                </label>
                <input
                  type="text"
                  value={expectedCompanyName}
                  onChange={(e) => setExpectedCompanyName(e.target.value)}
                  placeholder='ООО "ПОНДЕРА-ИНДУСТРИ"'
                  className="w-full h-8 px-2.5 rounded-lg bg-white dark:bg-slate-950 border border-emerald-300 dark:border-emerald-700 text-xs font-semibold text-slate-900 dark:text-white"
                />
              </div>
              <div className="md:w-88 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-800 dark:text-emerald-300">
                <div className="font-bold">
                  {lang === 'ru'
                    ? 'Формат PDF (с табельным № для EBA):'
                    : 'İndirilen PDF Formatı (EBA Sicil No ile):'}
                </div>
                <div className="font-mono font-bold truncate">
                  {`<Sicil>_<GosuslugiNo>_<Ad Soyad>_${periodCode || '2026-3'}.pdf`}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* FATAL STOP BANNER (E.G. INSUFFICIENT PERMISSIONS ON GOSUSLUGI ACCOUNT - IMAGE 3) */}
        {bridgeStatus.fatal_error && (
          <div className="mt-3 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/75 border-2 border-rose-500 dark:border-rose-500/80 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center font-bold shrink-0 shadow-xs">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-rose-900 dark:text-rose-200">
                  {bridgeStatus.fatal_error.includes('Сервис МВД не отвечает') ||
                  bridgeStatus.fatal_error.includes('Шлюз Госуслуг')
                    ? lang === 'ru'
                      ? 'РОБОТ ОСТАНОВЛЕН: СЕРВИС МВД НА ГОСУСЛУГАХ СЕЙЧАС НЕ РАБОТАЕТ'
                      : 'ROBOT DURDURULDU: GOSUSLUGİ ÜZERİNDE МВД SERVİSİ ŞU ANDA ÇALIŞMIYOR'
                    : lang === 'ru'
                    ? 'РОБОТ ОСТАНОВЛЕН: НЕДОСТАТОЧНО ПОЛНОМОЧИЙ НА ГОСУСЛУГАХ'
                    : 'ROBOT DURDURULDU: GOSUSLUGİ HESABINDA GÖNDERİM YETKİSİ YOK'}
                </div>
                <div className="text-xs text-rose-800 dark:text-rose-200 mt-0.5 font-medium">
                  {bridgeStatus.fatal_error}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* HUMAN-IN-THE-LOOP: MANUAL INTERVENTION / LOGOUT / PAUSE BANNER */}
        {isWaitingManual && (
          <div className="mt-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/70 border-2 border-amber-400 dark:border-amber-500/70 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center font-bold shrink-0 shadow-xs animate-pulse">
                <Pause className="w-5 h-5 fill-white" />
              </div>
              <div>
                <div className="text-xs font-extrabold uppercase tracking-wider text-amber-900 dark:text-amber-300">
                  {bridgeStatus.manual_message &&
                  /Сервис недоступен|Hotspot|IP/i.test(bridgeStatus.manual_message)
                    ? lang === 'ru'
                      ? 'РОБОТ НА ПАУЗЕ: «СЕРВИС НЕДОСТУПЕН» (СМЕНИТЕ IP / WI-FI HOTSPOT И ПРОДОЛЖИТЕ)'
                      : 'ROBOT DURAKLATILDI: «СЕРВИС НЕДОСТУПЕН» (IP / WI-FI HOTSPOT DEĞİŞTİRİP DEVAM EDİN)'
                    : lang === 'ru'
                    ? 'РОБОТ НА ПАУЗЕ: ОЖИДАНИЕ ВХОДА В ГОСУСЛУГИ ИЛИ ПРОДОЛЖЕНИЯ'
                    : 'ROBOT DURAKLATILDI: GOSUSLUGİ GİRİŞİ VEYA DEVAM KOMUTU BEKLENİYOR'}
                </div>
                <div className="text-xs text-amber-800 dark:text-amber-200 mt-0.5">
                  {bridgeStatus.manual_message ||
                    (lang === 'ru'
                      ? 'Если произошёл выход из Госуслуг — войдите в аккаунт в открытом окне Chrome и нажмите «Продолжить (Resume)», чтобы робот продолжил с текущей строки!'
                      : "Gosuslugi oturumu kapandıysa açık Chrome penceresinden tekrar giriş (Login) yapın ve «Devam Et (Resume)» butonuna tıklayın; robot kaldığı satırdan devam edecektir!")}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleManualContinue}
                className="h-9 px-4 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100 hover:bg-emerald-200/85 dark:bg-emerald-500/25 dark:hover:bg-emerald-500/35 active:scale-95 text-emerald-950 dark:text-emerald-100 font-extrabold text-xs inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition"
              >
                <Play className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300 fill-emerald-600/30" />
                <span>
                  {lang === 'ru'
                    ? 'Продолжить (Resume)'
                    : 'Devam Et (Resume)'}
                </span>
              </button>
              <button
                onClick={handleStopRobot}
                disabled={isStoppingRobot}
                className="h-9 px-3.5 rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-100 hover:bg-rose-200/85 dark:bg-rose-500/25 dark:hover:bg-rose-500/35 active:scale-95 text-rose-950 dark:text-rose-100 font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition disabled:opacity-70"
              >
                {isStoppingRobot ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-700 dark:text-rose-300" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-rose-700 dark:text-rose-300 fill-rose-600/30" />
                )}
                <span>
                  {isStoppingRobot
                    ? lang === 'ru'
                      ? 'Остановка...'
                      : 'Durduruluyor...'
                    : lang === 'ru'
                    ? 'Стоп'
                    : 'Durdur'}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Active Row Progress Banner (Real-Time Row Indicator) */}
        {(isRunning || activeWorkerObj || bridgeStatus.processed > 0) && (
          <div className="mt-3 p-3 rounded-xl bg-teal-50/90 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-500/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {isRunning ? (
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold shadow-sm animate-pulse">
                  <Loader2 className="w-4 h-4 animate-spin" />
                </div>
              ) : (
                <div className="w-9 h-9 rounded-xl bg-emerald-100 dark:bg-emerald-500/20 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-bold">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
              )}
              <div>
                <div className="text-[10.5px] uppercase tracking-wider font-extrabold text-teal-700 dark:text-teal-300 flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  {isRunning
                    ? lang === 'ru'
                      ? 'СЕЙЧАС ОБРАБАТЫВАЕТСЯ СТРОКА НА ГОСУСЛУГАХ:'
                      : 'ŞU ANDA GOSUSLUGİ ÜZERİNDE İŞLENEN SATIR:'
                    : lang === 'ru'
                    ? 'СТАТУС ПАКЕТНОЙ ОТПРАВКИ:'
                    : 'TOPLU GÖNDERİM DURUMU:'}
                </div>
                <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                  {activeWorkerObj ? (
                    <>
                      {activeWorkerObj.lastName} {activeWorkerObj.firstName}{' '}
                      {activeWorkerObj.middleName}{' '}
                      <span className="text-teal-700 dark:text-teal-300 font-mono text-xs font-semibold">
                        (Sicil/Код: {activeWorkerObj.code || activeWorkerObj.sicil} • ИНН:{' '}
                        {activeWorkerObj.inn || '—'})
                      </span>
                    </>
                  ) : bridgeStatus.active_worker_name ? (
                    <>
                      {bridgeStatus.active_worker_name}{' '}
                      <span className="text-teal-700 dark:text-teal-300 font-mono text-xs font-semibold">
                        (Код: {bridgeStatus.active_worker_code})
                      </span>
                    </>
                  ) : (
                    <span>
                      {lang === 'ru'
                        ? `Обработано ${bridgeStatus.processed} из ${bridgeStatus.total || validCount}`
                        : `Toplam ${bridgeStatus.total || validCount} kayıttan ${bridgeStatus.processed} tanesi işlendi`}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 text-xs font-mono">
              <div className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                <span className="text-slate-500">{lang === 'ru' ? 'Прогресс: ' : 'İlerleme: '}</span>
                <strong className="text-slate-900 dark:text-white">
                  {bridgeStatus.processed} / {bridgeStatus.total || selectedValidCount}
                </strong>
              </div>
              <div className="px-2.5 py-1 rounded-lg bg-emerald-100/80 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300">
                <span>{lang === 'ru' ? 'Успешно: ' : 'Başarılı: '}</span>
                <strong>{bridgeStatus.success}</strong>
              </div>
              {bridgeStatus.errors > 0 && (
                <div className="px-2.5 py-1 rounded-lg bg-rose-100/80 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-500/30 text-rose-800 dark:text-rose-300">
                  <span>{lang === 'ru' ? 'Ошибок: ' : 'Hatalı: '}</span>
                  <strong>{bridgeStatus.errors}</strong>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Toast Notification Banner */}
      {toastMsg && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between shadow-sm transition-all ${
            toastMsg.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/80 text-emerald-800 dark:text-emerald-200'
              : toastMsg.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200'
              : 'bg-teal-50 dark:bg-teal-950/60 border-teal-200 dark:border-teal-800/80 text-teal-800 dark:text-teal-200'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {toastMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span>{toastMsg.text}</span>
          </div>
          <button
            onClick={() => setToastMsg(null)}
            className="px-2 py-0.5 rounded-lg text-[11px] hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* CENTRAL BACKEND MASTER LIST & 4-COMPUTER QUEUE PARTITIONING PANEL */}
      <div className="p-3.5 rounded-2xl bg-white dark:bg-[#131C31] text-slate-900 dark:text-white border border-slate-200/90 dark:border-slate-800 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-400/30 text-indigo-900 dark:text-indigo-200 text-xs font-semibold">
              <Database className="w-3.5 h-3.5" />
              {lang === 'ru'
                ? `Серверная очередь ВКС (${masterSummary?.totalMaster || 0})`
                : `Merkezi VKS Kuyruğu (${masterSummary?.totalMaster || 0})`}
            </span>
            <span className="text-[11.5px] text-slate-700 dark:text-slate-300 font-normal">
              {lang === 'ru'
                ? 'Распределение на 4 ПК • Защита от дублей'
                : '4 Bilgisayar Dağılımı • Mükerrer Korumalı'}
            </span>
          </div>

          {/* Clean Partitioning & Retry Controls (No Duplicate Download/Upload Buttons) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => handleSplit4Computers('tail_transfer', 600)}
              disabled={isSplittingMaster}
              className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
              title="1. ve 2. bilgisayarların listelerinin sonundan 600'er kişiyi 3. ve 4. bilgisayarlara aktarır"
            >
              <Zap className="w-3 h-3 text-amber-500" />
              <span>{lang === 'ru' ? 'По 600 -> ПК 3-4' : '600 Aktar (PC 3-4)'}</span>
            </button>
            <button
              onClick={() => handleSplit4Computers('tail_transfer', 500)}
              disabled={isSplittingMaster}
              className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
              title="1. ve 2. bilgisayarların listelerinin sonundan 500'er kişiyi 3. ve 4. bilgisayarlara aktarır"
            >
              <Zap className="w-3 h-3 text-teal-600" />
              <span>{lang === 'ru' ? 'По 500 -> ПК 3-4' : '500 Aktar (PC 3-4)'}</span>
            </button>
            <button
              onClick={() => handleSplit4Computers('equal_4', 600)}
              disabled={isSplittingMaster}
              className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300/80 dark:border-slate-700 text-slate-800 dark:text-slate-100 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
              title="Kalan gönderilmemiş tüm başvuruları 4 bilgisayara eşit böler"
            >
              <Users className="w-3 h-3 text-indigo-600" />
              <span>{lang === 'ru' ? 'Поровну (4 ПК)' : '4 PC Eşit Böl'}</span>
            </button>
            <button
              onClick={() =>
                handleRetryErrors(activeComputerFilter === 'all' ? 'all' : 'computer')
              }
              disabled={isRetryingErrors}
              className="h-7 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/20 dark:hover:bg-rose-500/30 border border-rose-300/90 dark:border-rose-400/40 text-rose-800 dark:text-rose-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
              title="Hata (Ошибка) veren kayıtların hata statüsünü sıfırlayıp tekrar gönderim kuyruğuna alır"
            >
              <RefreshCw className={`w-3 h-3 ${isRetryingErrors ? 'animate-spin' : ''}`} />
              <span>{lang === 'ru' ? 'Повторить ошибки' : 'Hatalıları Sıraya Al'}</span>
            </button>
            <button
              onClick={() =>
                handleReopenRefused(activeComputerFilter === 'all' ? 'all' : 'computer')
              }
              disabled={isRetryingErrors}
              className="h-7 px-2.5 rounded-lg bg-orange-50 hover:bg-orange-100 dark:bg-orange-500/20 dark:hover:bg-orange-500/30 border border-orange-300/90 dark:border-orange-400/40 text-orange-800 dark:text-orange-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition disabled:opacity-50"
              title="Red (Услуга отказана) alan kayıtları tekrar gönderim kuyruğuna alır"
            >
              <RefreshCw className={`w-3 h-3 ${isRetryingErrors ? 'animate-spin' : ''}`} />
              <span>{lang === 'ru' ? 'Повторить отказы' : 'Redleri Sıraya Al'}</span>
            </button>
          </div>
        </div>

        {/* 5 Computer Queue Buttons (All + PC 1, PC 2, PC 3, PC 4) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <button
            onClick={() => handleLoadFromMasterList('all', 'all')}
            disabled={isLoadingMaster}
            className={`p-2.5 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
              activeComputerFilter === 'all' && workers.length > 0
                ? 'bg-indigo-50/90 dark:bg-indigo-600/25 border-indigo-400 ring-1 ring-indigo-400/50'
                : 'bg-slate-50/90 hover:bg-slate-100 dark:bg-white/5 dark:hover:bg-white/10 border-slate-300/90 dark:border-white/10'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs sm:text-[13px] font-medium text-slate-950 dark:text-white">
                {lang === 'ru' ? '🌐 Весь список' : '🌐 Tüm Liste'}
              </span>
              {isLoadingMaster && activeComputerFilter === 'all' && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 dark:text-indigo-400" />
              )}
            </div>
            <div className="text-[12.5px] text-slate-800 dark:text-slate-200 mt-1.5 flex items-center justify-between font-normal">
              <span className="text-slate-900 dark:text-slate-100">Top: {masterSummary?.totalMaster || '—'}</span>
              <span className="text-emerald-800 dark:text-emerald-300 font-medium">
                ✓{' '}
                {masterSummary
                  ? Object.values(masterSummary.computers).reduce((a, b) => a + b.sent, 0)
                  : '—'}
              </span>
              <span className="text-amber-800 dark:text-amber-300 font-medium">
                ⏳{' '}
                {masterSummary
                  ? Object.values(masterSummary.computers).reduce((a, b) => a + b.pending, 0)
                  : '—'}
              </span>
              <span className="text-rose-800 dark:text-rose-300 font-medium">
                ⚠{' '}
                {masterSummary
                  ? Object.values(masterSummary.computers).reduce((a, b) => a + b.error, 0)
                  : '—'}
              </span>
            </div>
          </button>

          {([1, 2, 3, 4] as const).map((pcNum) => {
            const pcStat = masterSummary?.computers?.[pcNum];
            const pcStr = String(pcNum) as '1' | '2' | '3' | '4';
            const isSelectedPc = activeComputerFilter === pcStr && workers.length > 0;
            const rangeText =
              pcStat && pcStat.minRow > 0 ? `${pcStat.minRow}–${pcStat.maxRow}` : '—';
            return (
              <div
                key={pcNum}
                className={`p-2.5 rounded-xl border transition flex flex-col justify-between ${
                  isSelectedPc
                    ? 'bg-indigo-50/90 dark:bg-indigo-600/25 border-indigo-400 ring-1 ring-indigo-400/50'
                    : 'bg-slate-50/90 hover:bg-slate-100 dark:bg-white/5 dark:hover:bg-white/10 border-slate-300/90 dark:border-white/10'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <button
                    onClick={() => handleLoadFromMasterList(pcStr, 'all')}
                    disabled={isLoadingMaster}
                    className="text-xs sm:text-[13px] font-medium text-slate-950 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-300 cursor-pointer text-left flex-1 truncate"
                  >
                    💻 PC {pcNum}{' '}
                    <span className="text-[11.5px] text-slate-700 dark:text-slate-300">({rangeText})</span>
                  </button>
                  {pcStat && pcStat.error > 0 && (
                    <button
                      onClick={() => handleLoadFromMasterList(pcStr, 'error')}
                      className="px-2 py-0.5 rounded bg-rose-100 hover:bg-rose-200 dark:bg-rose-500/30 dark:hover:bg-rose-500/50 border border-rose-300 dark:border-rose-400/40 text-rose-800 dark:text-rose-200 text-[11px] font-medium cursor-pointer"
                      title={`PC ${pcNum} üzerindeki ${pcStat.error} hatalı kaydı göster`}
                    >
                      ⚠ {pcStat.error}
                    </button>
                  )}
                </div>
                <div
                  onClick={() => handleLoadFromMasterList(pcStr, 'all')}
                  className="text-[12.5px] text-slate-800 dark:text-slate-200 mt-1.5 flex items-center justify-between font-normal cursor-pointer"
                >
                  <span className="text-slate-900 dark:text-slate-100">Top: {pcStat?.total ?? '—'}</span>
                  <span className="text-emerald-800 dark:text-emerald-300 font-medium">✓ {pcStat?.sent ?? 0}</span>
                  <span className="text-amber-800 dark:text-amber-300 font-medium">⏳ {pcStat?.pending ?? 0}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unified Gosuslugi VKS Action Bar: Excel Update & Streamlined Robot Controls with PDF/No-PDF Mode Selectors */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white dark:bg-[#131C31] px-3.5 py-2.5 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={triggerExcelFileSelect}
            disabled={isUploadingExcel}
            className="h-9 px-3.5 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/85 hover:bg-emerald-200/80 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-950 dark:text-emerald-100 text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition disabled:opacity-60"
            title="Düzeltilmiş Excel dosyasını yükleyerek verileri günceller ve («Услуга оказана» hariç) gönderime hazır kuyruğa alır"
          >
            {isUploadingExcel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700 dark:text-emerald-300" />
            ) : (
              <Upload className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
            )}
            <span>
              {isUploadingExcel
                ? lang === 'ru'
                  ? 'Обновление...'
                  : 'Güncelleniyor...'
                : lang === 'ru'
                ? 'Обновить из Excel'
                : 'Excel ile Güncelle'}
            </span>
          </button>

          {workers.length > 0 && (
            <button
              onClick={() => {
                setWorkers([]);
                setQueueFilter('all');
              }}
              className="h-9 px-2.5 rounded-xl border border-slate-300/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
              title={lang === 'ru' ? 'Очистить список' : 'Listeyi Temizle'}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Streamlined Robot Action Buttons (Unified Style + PDF/No-PDF Mode Options, Default = No-PDF) */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 1. Open Chrome Button with Google Chrome Multicolor SVG Icon */}
          <button
            onClick={handleOpenChrome}
            disabled={isLaunchingChrome}
            className="h-9 px-3.5 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold text-xs inline-flex items-center gap-2 cursor-pointer shadow-2xs transition disabled:opacity-60"
            title={
              lang === 'ru'
                ? 'Открыть окно Google Chrome (порт 9222) и вывести на передний план'
                : 'Google Chrome (Port 9222) penceresini aç ve ekrana getir'
            }
          >
            {isLaunchingChrome ? (
              <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
            ) : (
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M24 4C14.05 4 5.8 11.26 4.26 20.8L13.1 36.1l6.45-11.17C18.61 23.35 18 21.75 18 20c0-3.31 2.69-6 6-6h19.1C39.88 8.03 32.49 4 24 4z"
                />
                <path
                  fill="#FBBC05"
                  d="M24 44c8.97 0 16.56-5.91 19.1-14.04L34.26 14.6H24c3.31 0 6 2.69 6 6 0 1.3-.42 2.5-1.13 3.48L20.1 39.27A20.09 20.09 0 0 0 24 44z"
                />
                <path
                  fill="#34A853"
                  d="M4.26 20.8A19.93 19.93 0 0 0 4 24c0 10.42 7.97 18.98 18.14 19.91l8.84-15.31c-.97.87-2.25 1.4-3.66 1.4-3.04 0-5.55-2.26-5.94-5.2L12.54 9.5A19.93 19.93 0 0 0 4.26 20.8z"
                />
                <circle cx="24" cy="24" r="7.5" fill="#FFFFFF" />
                <circle cx="24" cy="24" r="5.8" fill="#4285F4" />
              </svg>
            )}
            <span>
              {bridgeStatus.chrome_ready
                ? lang === 'ru'
                  ? '1. Chrome Открыт'
                  : '1. Chrome Açık'
                : lang === 'ru'
                ? '1. Открыть Chrome'
                : '1. Chrome Aç'}
            </span>
          </button>

          {isRunning ? (
            <>
              <button
                onClick={handleTogglePauseRobot}
                disabled={isTogglingPause || isStoppingRobot}
                className={`h-9 px-3.5 rounded-xl font-semibold text-xs inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition active:scale-95 disabled:opacity-60 ${
                  isPaused || isWaitingManual
                    ? 'border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100 hover:bg-emerald-200/85 dark:bg-emerald-500/25 dark:hover:bg-emerald-500/35 text-emerald-950 dark:text-emerald-100 ring-2 ring-emerald-400/40 animate-pulse'
                    : 'border border-amber-300 dark:border-amber-500/40 bg-amber-100 hover:bg-amber-200/85 dark:bg-amber-500/25 dark:hover:bg-amber-500/35 text-amber-950 dark:text-amber-100'
                }`}
                title={
                  isPaused || isWaitingManual
                    ? lang === 'ru'
                      ? 'Возобновить работу робота с текущего места'
                      : 'Robotu kaldığı satırdan devam ettir'
                    : lang === 'ru'
                    ? 'Поставить робота на паузу'
                    : 'Robotu geçici olarak duraklat (Pause)'
                }
              >
                {isTogglingPause ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isPaused || isWaitingManual ? (
                  <Play className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300 fill-emerald-600/30" />
                ) : (
                  <Pause className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 fill-amber-600/30" />
                )}
                <span>
                  {isPaused || isWaitingManual
                    ? lang === 'ru'
                      ? 'Продолжить'
                      : 'Devam Et'
                    : lang === 'ru'
                    ? 'Пауза'
                    : 'Duraklat'}
                </span>
              </button>

              <button
                onClick={handleStopRobot}
                disabled={isStoppingRobot}
                className={`h-9 px-4 rounded-xl border border-rose-300 dark:border-rose-500/40 text-rose-950 dark:text-rose-100 font-semibold text-xs inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition active:scale-95 ${
                  isStoppingRobot
                    ? 'bg-rose-200 dark:bg-rose-500/35 ring-2 ring-rose-400/40 cursor-wait'
                    : 'bg-rose-100 hover:bg-rose-200/85 dark:bg-rose-500/25 dark:hover:bg-rose-500/35'
                }`}
              >
                {isStoppingRobot ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-700 dark:text-rose-300" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-rose-700 dark:text-rose-300 fill-rose-600/30" />
                )}
                <span>
                  {isStoppingRobot
                    ? lang === 'ru'
                      ? 'Остановка...'
                      : 'Durduruluyor...'
                    : lang === 'ru'
                    ? 'Стоп'
                    : 'Durdur'}
                </span>
              </button>
            </>
          ) : (
            <>
              {/* Test (1 Row) Button */}
              <button
                onClick={() => handleStartRobot(1, undefined, sendPdfMode === 'no_pdf')}
                disabled={isStartingRobot || selectedValidCount === 0}
                className="h-9 px-3 rounded-xl border border-slate-300/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-40 transition"
                title={
                  sendPdfMode === 'no_pdf'
                    ? '1 satırı PDF indirmeden hızlı test et'
                    : '1 satırı PDF indirerek test et'
                }
              >
                <Play className="w-3.5 h-3.5 text-emerald-500" />
                <span>{lang === 'ru' ? 'Тест (1)' : 'Test (1)'}</span>
              </button>

              {/* 2. Unified Send Button + Mode Selector (Default = Без PDF / PDF'siz) */}
              <div className="inline-flex items-center h-9 rounded-xl overflow-hidden shadow-2xs border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/90 dark:bg-emerald-500/15">
                <button
                  onClick={() => handleStartRobot(0, undefined, sendPdfMode === 'no_pdf')}
                  disabled={isStartingRobot || selectedValidCount === 0}
                  className="h-full px-3.5 bg-emerald-100/80 hover:bg-emerald-200/80 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-950 dark:text-emerald-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition"
                  title={
                    sendPdfMode === 'no_pdf'
                      ? 'Seçili kayıtları PDF indirmeden hızlı gönder'
                      : 'Seçili kayıtları PDF makbuzlarıyla birlikte gönder'
                  }
                >
                  {sendPdfMode === 'no_pdf' ? (
                    <Zap className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300 fill-emerald-600/25" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300 fill-emerald-600/25" />
                  )}
                  <span>
                    {lang === 'ru'
                      ? `2. Отправить (${selectedValidCount})`
                      : `2. Gönder (${selectedValidCount})`}
                  </span>
                </button>
                <select
                  value={sendPdfMode}
                  onChange={(e) => setSendPdfMode(e.target.value as 'no_pdf' | 'with_pdf')}
                  aria-label="Send PDF mode"
                  className="h-full px-2.5 bg-emerald-200/60 hover:bg-emerald-200/90 dark:bg-emerald-500/30 dark:hover:bg-emerald-500/40 text-emerald-950 dark:text-emerald-100 font-semibold text-[11px] border-l border-emerald-300 dark:border-emerald-500/40 focus:outline-none cursor-pointer"
                >
                  <option value="no_pdf" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                    {lang === 'ru' ? '⚡ Без PDF' : "⚡ PDF'siz"}
                  </option>
                  <option value="with_pdf" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                    {lang === 'ru' ? '📄 С PDF' : "📄 PDF'li"}
                  </option>
                </select>
              </div>

              {/* 3. Unified Status Check Button + Mode Selector (Default = Без PDF / PDF'siz) */}
              <div className="inline-flex items-center h-9 rounded-xl overflow-hidden shadow-2xs border border-indigo-300 dark:border-indigo-400/40 bg-indigo-50/90 dark:bg-indigo-500/15">
                <button
                  onClick={() => {
                    if (statusPdfMode === 'single') {
                      setShowSingleStatusSearchModal(true);
                    } else {
                      handleCheckGosuslugiStatuses(statusPdfMode === 'no_pdf');
                    }
                  }}
                  disabled={isCheckingStatuses}
                  className="h-full px-3.5 bg-indigo-100/80 hover:bg-indigo-200/80 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 text-indigo-950 dark:text-indigo-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition"
                  title={
                    statusPdfMode === 'no_pdf'
                      ? 'PDF indirmeden Gosuslugi JSON üzerinden statüleri birkaç saniyede hızlıca sorgula'
                      : statusPdfMode === 'with_pdf'
                      ? 'Gosuslugi durumlarını sorgula ve eksik başvuru + statü PDF dosyalarını indir'
                      : 'Başvuru numaralarını Gosuslugi üzerinde tek tek aratarak statü kontrol et ve A4 ekran görüntüsü al'
                  }
                >
                  {isCheckingStatuses ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-700 dark:text-indigo-300" />
                  ) : statusPdfMode === 'no_pdf' ? (
                    <Zap className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300 fill-indigo-600/25" />
                  ) : statusPdfMode === 'single' ? (
                    <Search className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300" />
                  )}
                  <span>{lang === 'ru' ? '3. Статус' : '3. Statü'}</span>
                </button>
                <select
                  value={statusPdfMode}
                  onChange={(e) =>
                    setStatusPdfMode(e.target.value as 'no_pdf' | 'with_pdf' | 'single')
                  }
                  aria-label="Status PDF mode"
                  className="h-full px-2.5 bg-indigo-200/60 hover:bg-indigo-200/90 dark:bg-indigo-500/30 dark:hover:bg-indigo-500/40 text-indigo-950 dark:text-indigo-100 font-semibold text-[11px] border-l border-indigo-300 dark:border-indigo-400/40 focus:outline-none cursor-pointer"
                >
                  <option value="no_pdf" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                    {lang === 'ru' ? '⚡ Без PDF' : "⚡ PDF'siz"}
                  </option>
                  <option value="with_pdf" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                    {lang === 'ru' ? '📄 С PDF' : "📄 PDF'li"}
                  </option>
                  <option value="single" className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                    {lang === 'ru' ? '🔍 Поштучно' : '🔍 Tek Tek'}
                  </option>
                </select>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Main VKS Queue Table */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#131C31] overflow-hidden shadow-xs">
        {/* Single-Line Search + Filter Row Directly Above Table Header */}
        {workers.length > 0 && (
          <div className="flex items-center gap-2.5 px-3 py-2 bg-slate-50/90 dark:bg-slate-900/75 border-b border-slate-200/90 dark:border-slate-800 overflow-x-auto whitespace-nowrap">
            {/* Left: Search Input on Same Line */}
            <div className="relative w-64 sm:w-72 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'ru'
                    ? 'Поиск по ФИО, табельному, ИНН...'
                    : 'Ad Soyad, Sicil, Pasaport, INN ara...'
                }
                className="w-full h-8 pl-8 pr-7 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  title={lang === 'ru' ? 'Очистить поиск' : 'Aramayı temizle'}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <SicilPasteButton
              activeSicils={pastedSicils}
              onApply={(list) => {
                const lookup = buildSicilLookupSet(list);
                setPastedSicils(list);
                setTablePage(1);
                let matched = 0;
                setWorkers((prev) =>
                  prev.map((w) => {
                    const hit = matchesSicilLookup(lookup, w.sicil, w.code, w.passportNumber, w.inn);
                    if (hit) matched++;
                    return { ...w, selected: hit };
                  })
                );
                showNotice(
                  'info',
                  lang === 'ru'
                    ? `По списку (${list.length}) найдено и выбрано: ${matched} чел.`
                    : `${list.length} sicilden ${matched} çalışan eşleştirilip seçildi.`
                );
              }}
              onClear={() => setPastedSicils([])}
              lang={lang}
              compact
            />

            {/* Right: Single-Row Status Filter Pills */}
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-200/70 dark:bg-slate-950/80 border border-slate-300/80 dark:border-slate-800 text-xs font-medium gap-1 shrink-0 flex-nowrap">
              <button
                onClick={() => setQueueFilter('all')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition whitespace-nowrap ${
                  queueFilter === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-white shadow-2xs font-semibold'
                    : 'text-slate-700 dark:text-slate-300 hover:text-black dark:hover:text-white'
                }`}
              >
                {lang === 'ru' ? `Все (${workers.length})` : `Tümü (${workers.length})`}
              </button>
              <button
                onClick={() => setQueueFilter('ready')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition inline-flex items-center gap-1 whitespace-nowrap ${
                  queueFilter === 'ready'
                    ? 'bg-indigo-100/95 dark:bg-indigo-500/25 border border-indigo-300 dark:border-indigo-400/40 text-indigo-950 dark:text-indigo-100 shadow-2xs font-semibold'
                    : 'text-indigo-800 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                }`}
              >
                <CheckCircle2 className="w-3 h-3 shrink-0" />
                <span>
                  {lang === 'ru' ? `Готовы (${selectedValidCount})` : `Hazır (${selectedValidCount})`}
                </span>
              </button>
              <button
                onClick={() => setQueueFilter('sent')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition inline-flex items-center gap-1 whitespace-nowrap ${
                  queueFilter === 'sent'
                    ? 'bg-emerald-100/95 dark:bg-emerald-500/25 border border-emerald-300 dark:border-emerald-500/40 text-emerald-950 dark:text-emerald-100 shadow-2xs font-semibold'
                    : 'text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                }`}
              >
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span>
                  {lang === 'ru' ? `Отправлено (${completedCount})` : `Gönderilen (${completedCount})`}
                </span>
              </button>
              <button
                onClick={() => setQueueFilter('has_status_pdf')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition inline-flex items-center gap-1 whitespace-nowrap ${
                  queueFilter === 'has_status_pdf'
                    ? 'bg-indigo-100/95 dark:bg-indigo-500/25 border border-indigo-300 dark:border-indigo-400/40 text-indigo-950 dark:text-indigo-100 shadow-2xs font-semibold'
                    : statusPdfCount > 0
                    ? 'text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
                title="Gosuslugi A4 Statü Ekran Görüntüsü (_STATUS_A4.pdf) indirilen kayıtlar"
              >
                <FileText className="w-3 h-3 shrink-0" />
                <span>
                  {lang === 'ru'
                    ? `Статус PDF (${statusPdfCount})`
                    : `Statü PDF (${statusPdfCount})`}
                </span>
              </button>
              <button
                onClick={() => setQueueFilter('mvd_not_found')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition inline-flex items-center gap-1 whitespace-nowrap ${
                  queueFilter === 'mvd_not_found'
                    ? 'bg-purple-100/95 dark:bg-purple-500/25 border border-purple-300 dark:border-purple-400/40 text-purple-950 dark:text-purple-100 shadow-2xs font-semibold'
                    : mvdNotFoundCount > 0
                    ? 'text-purple-800 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 hover:bg-purple-100'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
                title="Gosuslugi Adım 9'da «Данные не найдены в базе МВД» uyarısı veren ve gönderilmeyen kayıtlar"
              >
                <AlertCircle className="w-3 h-3 shrink-0" />
                <span>
                  {lang === 'ru'
                    ? `Не найдено в МВД (${mvdNotFoundCount})`
                    : `MVD Bulunamadı (${mvdNotFoundCount})`}
                </span>
              </button>
              <button
                onClick={() => setQueueFilter('error')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition inline-flex items-center gap-1 whitespace-nowrap ${
                  queueFilter === 'error'
                    ? 'bg-rose-100/95 dark:bg-rose-500/25 border border-rose-300 dark:border-rose-500/40 text-rose-950 dark:text-rose-100 shadow-2xs font-semibold'
                    : errorCount > 0
                    ? 'text-rose-800 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <AlertCircle className="w-3 h-3 shrink-0" />
                <span>
                  {lang === 'ru' ? `Ошибки (${errorCount})` : `Hata (${errorCount})`}
                </span>
              </button>
              <button
                onClick={() => setQueueFilter('invalid')}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition inline-flex items-center gap-1 whitespace-nowrap ${
                  queueFilter === 'invalid'
                    ? 'bg-amber-100/95 dark:bg-amber-500/25 border border-amber-300 dark:border-amber-500/40 text-amber-950 dark:text-amber-100 shadow-2xs font-semibold'
                    : invalidCount > 0
                    ? 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100'
                    : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>
                  {lang === 'ru' ? `Пропуски (${invalidCount})` : `Eksik Veri (${invalidCount})`}
                </span>
              </button>
            </div>
          </div>
        )}

        {workers.length === 0 && (isLoadingMaster || isLoadingDb || isUploadingExcel) ? (
          <div className="p-12 sm:p-16 text-center flex flex-col items-center justify-center space-y-3.5">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-xs">
              <Loader2 className="w-7 h-7 animate-spin" />
            </div>
            <div className="max-w-md space-y-1">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                {lang === 'ru'
                  ? 'Загрузка списка уведомлений ВКС...'
                  : 'VKS Bildirim Listesi Yükleniyor...'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {lang === 'ru'
                  ? 'Подгружаем центральную очередь и актуальные статусы заявлений Госуслуг...'
                  : 'Merkezi VKS kuyruğu ve güncel Gosuslugi başvuru durumları hazırlanıyor, lütfen bekleyin...'}
              </p>
            </div>
          </div>
        ) : workers.length === 0 ? (
          <div className="p-10 sm:p-12 text-center flex flex-col items-center justify-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-emerald-50 to-teal-50 dark:from-emerald-950/60 dark:to-teal-950/60 border border-emerald-200/70 dark:border-emerald-800/60 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-xs">
              <FileSpreadsheet className="w-7 h-7" />
            </div>
            <div className="max-w-xl space-y-1">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                {lang === 'ru'
                  ? 'Список уведомлений ВКС пока пуст'
                  : 'VKS Bildirim Listesi Henüz Boş'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {lang === 'ru'
                  ? 'Загрузите файл Excel (GosUsluga_ ЗП.xlsx), чтобы сформировать список, или подтяните специалистов ВКС напрямую из базы данных Pondera HR. Система автоматически проверит даты и обязательные поля перед отправкой.'
                  : 'Listeyi oluşturmak için Excel dosyanızı (GosUsluga_ ЗП.xlsx) yükleyin veya doğrudan Pondera HR veritabanındaki VKS uzmanlarını çekin. Sistem eksik verileri ve hatalı tarihleri otomatik analiz eder.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                onClick={triggerExcelFileSelect}
                disabled={isUploadingExcel}
                className="h-9 px-4 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/85 hover:bg-emerald-200/80 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-950 dark:text-emerald-100 font-bold text-xs inline-flex items-center gap-2 cursor-pointer shadow-2xs transition disabled:opacity-60"
              >
                <Upload className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                <span>
                  {lang === 'ru'
                    ? 'Загрузить Excel (GosUsluga_ ЗП.xlsx)'
                    : 'Excel Yükle (GosUsluga_ ЗП.xlsx)'}
                </span>
              </button>
              <button
                onClick={handleLoadSample933532}
                className="h-9 px-4 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-200 font-bold text-xs inline-flex items-center gap-2 cursor-pointer transition"
              >
                <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>
                  {lang === 'ru'
                    ? 'Загрузить тест: 933532 Абдул Рашид (PDF)'
                    : 'Örnek Test Yükle: 933532 Абдул Рашид (PDF)'}
                </span>
              </button>
              <button
                onClick={handleLoadFromDatabase}
                disabled={isLoadingDb}
                className="h-9 px-4 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-teal-800 dark:text-teal-200 font-bold text-xs inline-flex items-center gap-2 cursor-pointer transition"
              >
                <Database className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <span>
                  {lang === 'ru'
                    ? 'Загрузить специалистов ВКС из базы'
                    : 'Veritabanından VKS Uzmanlarını Yükle'}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div>
            {(isLoadingMaster || isLoadingDb || isUploadingExcel) && (
              <div className="px-4 py-2 bg-emerald-50/80 dark:bg-emerald-950/40 border-b border-emerald-200/70 dark:border-emerald-800/50 flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>
                  {lang === 'ru'
                    ? 'Обновление списка уведомлений ВКС...'
                    : 'VKS bildirim listesi güncelleniyor...'}
                </span>
              </div>
            )}
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900/95 border-b border-slate-300 dark:border-slate-800 text-slate-800 dark:text-slate-200 font-semibold uppercase text-[11px] tracking-wider whitespace-nowrap">
                  <tr>
                    <th className="py-2.5 px-2.5 w-9 text-center">
                      <input
                        type="checkbox"
                        checked={validWorkers.length > 0 && selectedValidCount === validWorkers.length}
                        onChange={handleToggleSelectAll}
                        className="rounded border-slate-300 dark:border-slate-600 accent-emerald-600 cursor-pointer"
                        title={
                          lang === 'ru'
                            ? 'Выбрать все готовые к отправке строки (без ошибок и пропусков)'
                            : 'Eksik verisi olmayan gönderime hazır tüm satırları seç/kaldır'
                        }
                      />
                    </th>
                    <th className="py-2.5 px-2 w-9 text-center font-semibold">№</th>
                    <th className="py-2.5 px-2.5 min-w-[205px]">Статус ГУ / № Заявления</th>
                    <th className="py-2.5 px-2.5">Код / Sicil</th>
                    <th className="py-2.5 px-2.5 min-w-[210px]">ФИО (Кириллица)</th>
                    <th className="py-2.5 px-2.5 min-w-[125px]">Гражданство / Д.Р.</th>
                    <th className="py-2.5 px-2.5 min-w-[175px]">Паспорт (Серия № / Выдан)</th>
                    <th className="py-2.5 px-2.5">ИНН</th>
                    <th className="py-2.5 px-2.5 min-w-[165px]">Разрешение ВКС (РНР / Бланк)</th>
                    <th className="py-2.5 px-3 min-w-[185px]">Договор (Закл. / Начало / Конец)</th>
                    <th className="py-2.5 px-2.5 min-w-[155px]">Период отчёта / Индекс</th>
                    <th className="py-2.5 px-2.5 text-right">Действие</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/90 dark:divide-slate-800/80 text-[12px] font-normal text-slate-900 dark:text-slate-100">
                  {paginatedWorkers.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                        {lang === 'ru'
                          ? 'По выбранному фильтру или поисковому запросу записей не найдено.'
                          : 'Seçili filtre veya arama kriterine uygun VKS kaydı bulunamadı.'}
                      </td>
                    </tr>
                  ) : (
                    paginatedWorkers.map((w, idx) => {
                      const globalRowIndex = (safeTablePage - 1) * tablePageSize + idx + 1;
                      const codeKey = w.code || w.sicil;
                      const rowVal = validationMap[w.id] || {
                        isValid: true,
                        issues: [],
                        fieldErrors: {},
                      };
                      const isRowValid = rowVal.isValid;
                      const fErr = rowVal.fieldErrors;

                      const isProcessing =
                        w.status === 'processing' ||
                        (isRunning &&
                          ((bridgeStatus.active_worker_code &&
                            codeKey === bridgeStatus.active_worker_code) ||
                            (bridgeStatus.active_worker_name &&
                              `${w.lastName} ${w.firstName}`
                                .toLowerCase()
                                .includes(bridgeStatus.active_worker_name.toLowerCase()))));

                      const isEditing = editingRowId === w.id;

                      return (
                        <tr
                          key={w.id}
                          className={`transition-colors align-top ${
                            isProcessing
                              ? 'bg-teal-50/90 dark:bg-teal-950/50 border-l-4 border-l-emerald-500 font-semibold'
                              : !isRowValid
                              ? 'bg-rose-50/60 dark:bg-rose-950/25 border-l-4 border-l-rose-500'
                              : w.status === 'success' || isWorkerAlreadySentToGosuslugi(w)
                              ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                              : isWorkerMvdNotFound(w)
                              ? 'bg-purple-50/60 dark:bg-purple-950/25 border-l-4 border-l-purple-500'
                              : w.status === 'error'
                              ? 'bg-rose-50/50 dark:bg-rose-950/20'
                              : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={w.selected}
                              onChange={() => handleToggleWorker(w.id)}
                              className="rounded border-slate-300 dark:border-slate-600 accent-emerald-600 cursor-pointer"
                            />
                          </td>
                          <td className="py-2.5 px-2 text-center text-slate-600 dark:text-slate-400 font-normal whitespace-nowrap">
                            {globalRowIndex}
                          </td>

                      {/* Status & Application Number Column (Max 3 lines) */}
                      <td
                        className="py-2.5 px-2.5 min-w-[205px] max-w-[245px]"
                        title={
                          !isRowValid
                            ? rowVal.issues.map((iss) => (lang === 'ru' ? iss.ru : iss.tr)).join('\n')
                            : w.pdfFilename || undefined
                        }
                      >
                        {isProcessing && isWaitingManual ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-amber-500 text-white shadow-xs animate-pulse whitespace-nowrap">
                            <AlertCircle className="w-3 h-3" />
                            {lang === 'ru' ? 'Ручная правка...' : 'Manuel Düzeltme...'}
                          </span>
                        ) : isProcessing ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-600 text-white shadow-xs animate-pulse whitespace-nowrap">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            {lang === 'ru' ? 'Заполняется...' : 'İşleniyor...'}
                          </span>
                        ) : (w.status === 'success' || w.applicationNo || isWorkerAlreadySentToGosuslugi(w)) &&
                          !isWorkerMvdNotFound(w) ? (
                          <div className="space-y-0.5 leading-tight">
                            {w.gosuslugiStatus &&
                            /отказан|возврат|не оказан|^ошибк/i.test(w.gosuslugiStatus) ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-rose-100 dark:bg-rose-500/25 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 whitespace-nowrap">
                                <AlertCircle className="w-3 h-3 shrink-0" />
                                {w.gosuslugiStatus}
                              </span>
                            ) : w.gosuslugiStatus &&
                              /оказан|исполнен|принят/i.test(w.gosuslugiStatus) ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-emerald-100 dark:bg-emerald-500/25 border border-emerald-300 dark:border-emerald-500/40 text-emerald-900 dark:text-emerald-200 whitespace-nowrap">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                {w.gosuslugiStatus}
                              </span>
                            ) : w.gosuslugiStatus &&
                              /промежуточн|обработк|зарегистрирован|отправлено в ведомство|получено ведомством/i.test(
                                w.gosuslugiStatus
                              ) ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-amber-100 dark:bg-amber-500/20 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 whitespace-nowrap">
                                <RefreshCw className="w-3 h-3 shrink-0" />
                                {w.gosuslugiStatus}
                              </span>
                            ) : !w.pdfFilename ||
                              (w.gosuslugiStatus && /PDF не скачан/i.test(w.gosuslugiStatus)) ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-sky-100 dark:bg-sky-500/20 border border-sky-300 dark:border-sky-500/40 text-sky-900 dark:text-sky-200 whitespace-nowrap"
                                title={
                                  lang === 'ru'
                                    ? 'Заявление отправлено в Госуслуги, статус ещё ожидает проверки («3. Проверить статусы ГУ»).'
                                    : "Bildirim Gosuslugi'ye gönderildi, statüsü henüz sorgulanmadı («3. Başvuru Durumlarını Sorgula» ile güncelleyebilirsiniz)."
                                }
                              >
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                {lang === 'ru'
                                  ? 'Отправлено (PDF не скачан)'
                                  : 'Gönderildi (PDF Alınamadı)'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-emerald-100 dark:bg-emerald-500/20 border border-emerald-300 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                {w.gosuslugiStatus || (lang === 'ru' ? 'Отправлено' : 'Gönderildi')}
                              </span>
                            )}
                            {w.applicationNo && (
                              <div className="text-[11px] font-medium text-indigo-900 dark:text-indigo-300 truncate">
                                № {w.applicationNo}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-1.5">
                              {sanitizePdfForAppNo(w.pdfFilename, w.applicationNo) &&
                                !sanitizePdfForAppNo(w.pdfFilename, w.applicationNo)
                                  .toUpperCase()
                                  .includes('_STATUS_A4') && (
                                <a
                                  href={
                                    isAdmin
                                      ? `/api/gosuslugi/pdf?file=${encodeURIComponent(
                                          sanitizePdfForAppNo(w.pdfFilename, w.applicationNo)
                                        )}&appNo=${encodeURIComponent(
                                          w.applicationNo || ''
                                        )}&sicil=${encodeURIComponent(w.sicil || w.code || '')}`
                                      : '#'
                                  }
                                  target={isAdmin ? '_blank' : undefined}
                                  rel={isAdmin ? 'noreferrer' : undefined}
                                  onClick={(e) => {
                                    if (!isAdmin) {
                                      e.preventDefault();
                                      showSalaryPdfPermissionDenied();
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                                  title={
                                    lang === 'ru'
                                      ? `Открыть квитанцию PDF (Admin): ${w.pdfFilename}`
                                      : `Başvuru Makbuzu PDF Aç (Admin Yetkisi): ${w.pdfFilename}`
                                  }
                                >
                                  <Download className="w-2.5 h-2.5 shrink-0" />
                                  <span>{lang === 'ru' ? 'PDF Aç' : 'PDF Aç'}</span>
                                </a>
                              )}
                              {w.applicationNo && (
                                <>
                                  <a
                                    href={`/api/gosuslugi/pdf?appNo=${encodeURIComponent(
                                      w.applicationNo
                                    )}&sicil=${encodeURIComponent(w.sicil || w.code || '')}&screenshot=1`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                      sanitizePdfForAppNo(w.statusPdfFilename, w.applicationNo) ||
                                      sanitizePdfForAppNo(w.pdfFilename, w.applicationNo)
                                        .toUpperCase()
                                        .includes('_STATUS_A4')
                                        ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                                        : 'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                    }`}
                                    title={
                                      lang === 'ru'
                                        ? `Открыть A4 статус / скриншот Госуслуг (№ ${w.applicationNo})`
                                        : `Gosuslugi A4 Statü Ekran Görüntüsünü / Kartını Aç (№ ${w.applicationNo})`
                                    }
                                  >
                                    <FileText className="w-2.5 h-2.5 shrink-0" />
                                    <span>
                                      {lang === 'ru' ? 'Статус PDF' : 'Statü PDF Aç'}
                                      {sanitizePdfForAppNo(w.statusPdfFilename, w.applicationNo) ||
                                      sanitizePdfForAppNo(w.pdfFilename, w.applicationNo)
                                        .toUpperCase()
                                        .includes('_STATUS_A4')
                                        ? ' ✓'
                                        : ''}
                                    </span>
                                  </a>
                                  <a
                                    href={`/api/gosuslugi/pdf?appNo=${encodeURIComponent(
                                      w.applicationNo
                                    )}&sicil=${encodeURIComponent(w.sicil || w.code || '')}&screenshot=1&download=1`}
                                    download
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700"
                                    title={
                                      lang === 'ru'
                                        ? `Скачать A4 Статус PDF (№ ${w.applicationNo})`
                                        : `Gosuslugi A4 Statü PDF İndir (№ ${w.applicationNo})`
                                    }
                                  >
                                    <Download className="w-2.5 h-2.5 shrink-0" />
                                    <span>{lang === 'ru' ? 'Скачать Статус' : 'Statü PDF İndir'}</span>
                                  </a>
                                </>
                              )}
                              {!isWorkerOkazana(w) && (
                                <button
                                  type="button"
                                  onClick={() => handleReopenSentForResend([w])}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/80 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 cursor-pointer transition"
                                  title={
                                    lang === 'ru'
                                      ? 'Сбросить текущий статус («Отправлено в ведомство» / «Зарегистрировано») и отметить галочкой для повторной отправки'
                                      : 'Mevcut statüyü sıfırlayıp tekrar gönderime hazır (seçili) hale getir'
                                  }
                                >
                                  <RefreshCw className="w-2.5 h-2.5 shrink-0" />
                                  <span>{lang === 'ru' ? 'К отправке' : 'Gönderime Aç'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ) : isWorkerMvdNotFound(w) ? (
                          <div className="space-y-0.5 leading-tight">
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-purple-100 dark:bg-purple-500/20 border border-purple-300 dark:border-purple-500/40 text-purple-900 dark:text-purple-200 whitespace-nowrap"
                              title="Gosuslugi Adım 9'da «Данные не найдены в базе МВД» uyarısı çıktı; hatalı kayıt olmaması için gönderilmedi."
                            >
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              {lang === 'ru'
                                ? 'Данные не найдены в базе МВД'
                                : 'MVD Bazasında Bulunamadı'}
                            </span>
                            <div className="text-[9.5px] text-purple-700 dark:text-purple-300 truncate max-w-[225px]">
                              {lang === 'ru'
                                ? 'Отправка пропущена (проверьте РНР/паспорт)'
                                : 'Gönderilmedi (VKS izni / pasaport kontrol edin)'}
                            </div>
                          </div>
                        ) : w.status === 'error' ? (
                          <div className="space-y-0.5 leading-tight">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-rose-100 dark:bg-rose-500/20 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-300 whitespace-nowrap">
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              {lang === 'ru' ? 'Ошибка ЕПГУ (Готов к повтору)' : 'Gosuslugi Hatası (Tekrar Gönderime Hazır)'}
                            </span>
                            {w.gosuslugiStatus && (
                              <div
                                className="text-[9.5px] text-rose-600 dark:text-rose-300 truncate max-w-[225px]"
                                title={w.gosuslugiStatus}
                              >
                                {w.gosuslugiStatus}
                              </div>
                            )}
                          </div>
                        ) : !isRowValid ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-100 dark:bg-amber-500/20 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-300 whitespace-nowrap">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {lang === 'ru'
                                ? `Неполные данные (${rowVal.issues.length})`
                                : `Eksik Veri — Gönderime Kapalı (${rowVal.issues.length})`}
                            </span>
                            <ul className="text-[10px] leading-tight text-amber-800 dark:text-amber-300 space-y-0.5 pl-0.5">
                              {rowVal.issues.slice(0, 2).map((iss, iIdx) => (
                                <li key={iIdx} className="flex items-center gap-1 truncate max-w-[220px]">
                                  <span className="text-amber-600 font-bold shrink-0">•</span>
                                  <span className="truncate">
                                    {lang === 'ru' ? iss.ru : iss.tr}
                                    {iIdx === 1 && rowVal.issues.length > 2
                                      ? ` (+${rowVal.issues.length - 2})`
                                      : ''}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-medium bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300 whitespace-nowrap">
                            <CheckCircle2 className="w-3 h-3" />
                            {lang === 'ru' ? 'Готов к отправке' : 'İşleme Hazır'}
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-2.5 text-teal-800 dark:text-teal-300 font-medium whitespace-nowrap">
                        {w.code || w.sicil}
                      </td>

                      {/* Full Name & Position (Max 3 lines) */}
                      <td className="py-2.5 px-2.5 font-medium text-slate-950 dark:text-white min-w-[210px] max-w-[250px]">
                        {isEditing ? (
                          <div className="flex flex-col gap-1 min-w-[150px]">
                            <input
                              value={w.lastName}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'lastName', e.target.value)
                              }
                              className={`w-full px-1.5 py-0.5 rounded border text-xs ${
                                fErr.name
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                              placeholder="Фамилия (или Нет)"
                            />
                            <input
                              value={w.firstName}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'firstName', e.target.value)
                              }
                              className={`w-full px-1.5 py-0.5 rounded border text-xs ${
                                fErr.name
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                              placeholder="Имя"
                            />
                            <input
                              value={w.middleName}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'middleName', e.target.value)
                              }
                              className="w-full px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                              placeholder="Отчество (или НЕТ)"
                            />
                          </div>
                        ) : (
                          <div className="flex items-start gap-1">
                            {isProcessing && (
                              <ChevronRight className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            )}
                            <span
                              className={`line-clamp-2 leading-snug ${
                                fErr.name ? 'text-rose-600 dark:text-rose-400' : ''
                              }`}
                              title={`${w.lastName || '—'} ${w.firstName || '—'} ${w.middleName || ''}`}
                            >
                              {w.lastName || '—'} {w.firstName || '—'}{' '}
                              <span className="text-slate-400 font-normal">{w.middleName}</span>
                            </span>
                          </div>
                        )}
                        <div
                          className="text-[10.5px] text-slate-700 dark:text-slate-300 font-normal mt-0.5 truncate max-w-[235px]"
                          title={w.position}
                        >
                          {w.position}
                        </div>
                      </td>

                      {/* Citizenship, Place of Birth & BirthDate (2 lines) */}
                      <td className="py-2.5 px-2.5 min-w-[125px] whitespace-nowrap">
                        {isEditing ? (
                          <div className="flex flex-col gap-1 min-w-[130px]">
                            <input
                              value={w.citizenship}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'citizenship', e.target.value)
                              }
                              placeholder="Гражданство"
                              className={`w-full px-1.5 py-0.5 rounded border text-xs ${
                                fErr.citizenship
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                            <input
                              value={w.placeOfBirth}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'placeOfBirth', e.target.value)
                              }
                              placeholder="Место рождения"
                              className={`w-full px-1.5 py-0.5 rounded border text-xs ${
                                fErr.citizenship
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                            <input
                              value={w.birthDate}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'birthDate', e.target.value)
                              }
                              placeholder="ДД.ММ.ГГГГ"
                              className={`w-full px-1.5 py-0.5 rounded border text-xs ${
                                fErr.birthDate
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                          </div>
                        ) : (
                          <>
                            <div
                              className={`font-medium truncate max-w-[140px] ${
                                fErr.citizenship
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                              title={w.citizenship}
                            >
                              {w.citizenship || '—'}
                            </div>
                            <div
                              className={`text-[11px] whitespace-nowrap ${
                                fErr.birthDate
                                  ? 'text-rose-600 dark:text-rose-400 font-medium underline decoration-wavy'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {w.birthDate || (lang === 'ru' ? 'Нет Д.Р.' : 'D.T. Yok')}
                            </div>
                          </>
                        )}
                      </td>

                      {/* Passport (2 lines) */}
                      <td className="py-2.5 px-2.5 min-w-[175px] whitespace-nowrap">
                        {isEditing ? (
                          <div className="flex flex-col gap-1 min-w-[145px]">
                            <div className="flex gap-1">
                              <input
                                value={w.passportSeries}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'passportSeries', e.target.value)
                                }
                                placeholder="Серия"
                                className="w-14 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs"
                              />
                              <input
                                value={w.passportNumber}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'passportNumber', e.target.value)
                                }
                                placeholder="Номер паспорта"
                                className={`flex-1 px-1.5 py-0.5 rounded border text-xs ${
                                  fErr.passport && !w.passportNumber
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                            </div>
                            <input
                              value={w.passportIssueDate}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'passportIssueDate', e.target.value)
                              }
                              placeholder="Дата выдачи (ДД.ММ.ГГГГ)"
                              className={`w-full px-1.5 py-0.5 rounded border text-xs ${
                                fErr.passport
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                            <input
                              value={w.passportIssuedBy}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'passportIssuedBy', e.target.value)
                              }
                              placeholder="Кем выдан"
                              className={`w-full px-1.5 py-0.5 rounded border text-xs ${
                                fErr.passport && !w.passportIssuedBy
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                          </div>
                        ) : (
                          <>
                            <div
                              className={`font-medium whitespace-nowrap ${
                                fErr.passport
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {w.passportSeries} {w.passportNumber || '—'}
                            </div>
                            <div
                              className={`text-[10.5px] truncate max-w-[180px] font-normal ${
                                fErr.passport ? 'text-rose-600 font-medium' : 'text-slate-700 dark:text-slate-300'
                              }`}
                              title={`${w.passportIssueDate} ${w.passportIssuedBy}`}
                            >
                              {w.passportIssueDate || '—'} • {w.passportIssuedBy || '—'}
                            </div>
                          </>
                        )}
                      </td>

                      {/* INN (1 line) */}
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        {isEditing ? (
                          <input
                            value={w.inn}
                            onChange={(e) => handleUpdateWorkerField(w.id, 'inn', e.target.value)}
                            placeholder="12-значный ИНН"
                            className={`w-28 px-1.5 py-0.5 rounded border text-xs ${
                              fErr.inn
                                ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-medium'
                                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                            }`}
                          />
                        ) : (
                          <span
                            className={
                              fErr.inn
                                ? 'text-rose-600 dark:text-rose-400 font-medium underline decoration-wavy'
                                : 'text-slate-900 dark:text-slate-100 font-normal'
                            }
                            title={fErr.inn ? fErr.inn.join('; ') : w.inn}
                          >
                            {w.inn || 'Нет ИНН'}
                          </span>
                        )}
                      </td>

                      {/* RNR & Blank (2 lines, widened) */}
                      <td className="py-2.5 px-2.5 min-w-[165px] whitespace-nowrap">
                        {isEditing ? (
                          <div className="flex flex-col gap-1 min-w-[155px]">
                            <div className="flex gap-1">
                              <input
                                value={w.rnrSeries}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'rnrSeries', e.target.value)
                                }
                                placeholder="Сер. РНР (77)"
                                className={`w-14 px-1 py-0.5 rounded border text-[10.5px] ${
                                  fErr.rnr && !w.rnrSeries
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                              <input
                                value={w.rnrNumber}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'rnrNumber', e.target.value)
                                }
                                placeholder="Номер РНР"
                                className={`flex-1 px-1 py-0.5 rounded border text-[10.5px] ${
                                  fErr.rnr && !w.rnrNumber
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                            </div>
                            <div className="flex gap-1">
                              <input
                                value={w.blankSeries}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'blankSeries', e.target.value)
                                }
                                placeholder="Бланк (ВВ)"
                                className={`w-14 px-1 py-0.5 rounded border text-[10.5px] ${
                                  fErr.rnr && !w.blankSeries
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                              <input
                                value={w.blankNumber}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'blankNumber', e.target.value)
                                }
                                placeholder="№ бланка"
                                className={`flex-1 px-1 py-0.5 rounded border text-[10.5px] ${
                                  fErr.rnr && !w.blankNumber
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                            </div>
                            <input
                              value={w.rnrIssueDate}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'rnrIssueDate', e.target.value)
                              }
                              placeholder="Дата выдачи РНР"
                              className="w-full px-1 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[10.5px]"
                            />
                          </div>
                        ) : (
                          <>
                            <div
                              className={`font-medium whitespace-nowrap ${
                                fErr.rnr
                                  ? 'text-rose-600 dark:text-rose-400 font-medium'
                                  : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              РНР: {w.rnrSeries || '—'} {w.rnrNumber || '—'}
                            </div>
                            <div
                              className={`text-[10.5px] whitespace-nowrap font-normal ${
                                fErr.rnr ? 'text-rose-600 font-medium' : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              Бланк: {w.blankSeries || '—'} {w.blankNumber || '—'}
                            </div>
                          </>
                        )}
                      </td>

                      {/* Contract Dates: Widened column, strictly 3 lines (Закл / С / По) instead of 6 lines */}
                      <td className="py-2.5 px-3 min-w-[185px] whitespace-nowrap text-[10.5px] text-slate-600 dark:text-slate-400">
                        {isEditing ? (
                          <div className="flex flex-col gap-1 min-w-[155px]">
                            <div className="flex items-center gap-1">
                              <span className="w-10 text-[9.5px] text-slate-400">Закл:</span>
                              <input
                                value={w.contractDate}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'contractDate', e.target.value)
                                }
                                placeholder="ДД.ММ.ГГГГ"
                                className={`flex-1 px-1 py-0.5 rounded border text-[10.5px] ${
                                  fErr.contract
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="w-10 text-[9.5px] text-slate-400">Нач:</span>
                              <input
                                value={w.contractStartDate}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'contractStartDate', e.target.value)
                                }
                                placeholder="ДД.ММ.ГГГГ"
                                className={`flex-1 px-1 py-0.5 rounded border text-[10.5px] ${
                                  fErr.contract
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="w-10 text-[9.5px] text-slate-400">Кон:</span>
                              <input
                                value={w.contractEndDate}
                                onChange={(e) =>
                                  handleUpdateWorkerField(w.id, 'contractEndDate', e.target.value)
                                }
                                placeholder="ДД.ММ.ГГГГ"
                                className={`flex-1 px-1 py-0.5 rounded border text-[10.5px] ${
                                  fErr.contract
                                    ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                    : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                                }`}
                              />
                            </div>
                          </div>
                        ) : (
                          <div
                            className={`leading-snug space-y-0.5 font-normal ${
                              fErr.contract ? 'text-rose-600 dark:text-rose-400 font-medium' : ''
                            }`}
                          >
                            <div className="whitespace-nowrap">
                              Закл.:{' '}
                              <span className="text-slate-900 dark:text-slate-100 font-medium">
                                {w.contractDate || '—'}
                              </span>
                            </div>
                            <div className="whitespace-nowrap">
                              С: <span className="text-slate-800 dark:text-slate-200">{w.contractStartDate || '—'}</span>
                            </div>
                            <div className="whitespace-nowrap">
                              По:{' '}
                              <span
                                className={
                                  fErr.contract
                                    ? 'underline decoration-wavy text-rose-600 dark:text-rose-400 font-medium'
                                    : !w.contractEndDate
                                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                    : 'text-slate-800 dark:text-slate-200'
                                }
                              >
                                {w.contractEndDate ||
                                  (lang === 'ru' ? 'Бессрочный ✓' : 'Бессрочный (Süresiz) ✓')}
                              </span>
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Salary Period & Postal Code (2 lines) */}
                      <td className="py-2.5 px-2.5 min-w-[155px] text-[10.5px] whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {isEditing ? (
                          <div className="flex flex-col gap-1 min-w-[115px]">
                            <input
                              value={w.periodStart}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'periodStart', e.target.value)
                              }
                              placeholder="Начало периода"
                              className={`w-full px-1 py-0.5 rounded border text-[10px] ${
                                fErr.period
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                            <input
                              value={w.periodEnd}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'periodEnd', e.target.value)
                              }
                              placeholder="Конец периода"
                              className={`w-full px-1 py-0.5 rounded border text-[10px] ${
                                fErr.period
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                            <input
                              value={w.postalCode}
                              onChange={(e) =>
                                handleUpdateWorkerField(w.id, 'postalCode', e.target.value)
                              }
                              placeholder="Индекс (6 цифр)"
                              className={`w-full px-1 py-0.5 rounded border text-[10px] ${
                                fErr.address
                                  ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/40'
                                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                              }`}
                            />
                          </div>
                        ) : (
                          <>
                            <div
                              className={`font-medium text-slate-900 dark:text-slate-100 ${
                                fErr.period ? 'text-rose-600 dark:text-rose-400 font-medium' : ''
                              }`}
                            >
                              {w.periodStart} — {w.periodEnd}
                            </div>
                            {w.exitDate && (
                              <div className="text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                {lang === 'ru' ? `Уволен: ${w.exitDate}` : `Çıkış: ${w.exitDate}`}
                              </div>
                            )}
                            <div
                              className={`text-[10.5px] font-normal ${
                                fErr.address
                                  ? 'text-rose-600 dark:text-rose-400 font-medium'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              Индекс: {w.postalCode || '—'}
                            </div>
                          </>
                        )}
                      </td>

                      {/* Row Actions: Edit, Reset Error, or Send Single Row */}
                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              if (!requireWritePermission('Satır Düzenleme', 'Редактирование строки')) return;
                              if (isEditing) {
                                setEditingRowId(null);
                                saveWorkerRowToMasterList(w);
                                showNotice(
                                  'success',
                                  lang === 'ru'
                                    ? `Изменения сотрудника ${w.sicil} сохранены в центральный список на сервере!`
                                    : `${w.sicil} personelinin düzeltilen verileri merkezi sunucu listesine kaydedildi!`
                                );
                              } else {
                                setEditingRowId(w.id);
                              }
                            }}
                            className={`p-1.5 rounded-lg border cursor-pointer transition ${
                              isEditing
                                ? 'border-emerald-500 bg-emerald-600 text-white'
                                : !isRowValid
                                ? 'border-rose-300 dark:border-rose-700 bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-200 hover:bg-rose-200'
                                : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                            title={
                              isEditing
                                ? lang === 'ru'
                                  ? 'Готово (сохранить строку на сервере и сбросить ошибку)'
                                  : 'Düzenlemeyi Tamamla & Merkezi Sunucuya Kaydet'
                                : lang === 'ru'
                                ? 'Редактировать поля строки'
                                : 'Satırdaki Hataları Düzenle'
                            }
                          >
                            {isEditing ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Edit3 className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {w.status === 'error' ? (
                            <button
                              onClick={() => handleRetryErrors('selected', w)}
                              disabled={isRetryingErrors}
                              className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-sans font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer transition"
                              title={
                                lang === 'ru'
                                  ? 'Сбросить статус Ошибка и вернуть в очередь'
                                  : 'Hata (Ошибка) statüsünü sıfırla ve tekrar sıraya al'
                              }
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                              <span>{lang === 'ru' ? 'Сброс' : 'Sıraya Al'}</span>
                            </button>
                          ) : isWorkerAlreadySentToGosuslugi(w) && !isWorkerOkazana(w) ? (
                            <button
                              onClick={() => handleReopenSentForResend([w])}
                              disabled={isRetryingErrors}
                              className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-sans font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer transition"
                              title={
                                lang === 'ru'
                                  ? 'Сбросить статус («Отправлено в ведомство» / «Зарегистрировано») и вернуть в очередь'
                                  : 'Mevcut statüyü sıfırla ve tekrar gönderim kuyruğuna al'
                              }
                            >
                              <RefreshCw className="w-2.5 h-2.5" />
                              <span>{lang === 'ru' ? 'Сброс' : 'Sıraya Al'}</span>
                            </button>
                          ) : null}
                          <button
                            onClick={() => handleStartRobot(1, w)}
                            disabled={isRunning}
                            className="px-2.5 py-1 rounded-lg border font-sans font-bold text-[10.5px] inline-flex items-center gap-1 transition bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 cursor-pointer disabled:opacity-50"
                            title={
                              lang === 'ru'
                                ? 'Отправить только эту строку в Госуслуги'
                                : "Sadece bu satırı Gosuslugi'ye gönder"
                            }
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>{lang === 'ru' ? 'Старт' : 'Başlat'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
                  )}
                </tbody>
              </table>
            </div>

            {filteredWorkers.length > 0 && (
              <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-slate-900/80 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-medium">
                    {lang === 'ru'
                      ? `Показано ${(safeTablePage - 1) * tablePageSize + 1}–${Math.min(
                          safeTablePage * tablePageSize,
                          filteredWorkers.length
                        )} из ${filteredWorkers.length}`
                      : `${(safeTablePage - 1) * tablePageSize + 1}–${Math.min(
                          safeTablePage * tablePageSize,
                          filteredWorkers.length
                        )} / ${filteredWorkers.length.toLocaleString('tr-TR')} kayıt gösteriliyor`}
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                    <span>{lang === 'ru' ? 'На странице:' : 'Sayfa boyutu:'}</span>
                    <select
                      value={tablePageSize}
                      onChange={(e) => {
                        setTablePageSize(Number(e.target.value));
                        setTablePage(1);
                      }}
                      className="h-7 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                    >
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={250}>250</option>
                      <option value={500}>500</option>
                    </select>
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTablePage(1)}
                    disabled={safeTablePage <= 1}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed font-medium cursor-pointer transition"
                  >
                    {lang === 'ru' ? '« Первая' : '« İlk'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTablePage((p) => Math.max(1, p - 1))}
                    disabled={safeTablePage <= 1}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed font-medium cursor-pointer transition"
                  >
                    {lang === 'ru' ? '‹ Назад' : '‹ Önceki'}
                  </button>
                  <span className="px-2.5 font-semibold text-slate-700 dark:text-slate-200">
                    {lang === 'ru'
                      ? `Стр. ${safeTablePage} / ${totalTablePages}`
                      : `Sayfa ${safeTablePage} / ${totalTablePages}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTablePage((p) => Math.min(totalTablePages, p + 1))}
                    disabled={safeTablePage >= totalTablePages}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed font-medium cursor-pointer transition"
                  >
                    {lang === 'ru' ? 'Далее ›' : 'Sonraki ›'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTablePage(totalTablePages)}
                    disabled={safeTablePage >= totalTablePages}
                    className="h-7 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed font-medium cursor-pointer transition"
                  >
                    {lang === 'ru' ? 'Последняя »' : 'Son »'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Offline Helper Banner + 1-Click Agent ZIP Download for HR Managers */}
      {!isOnline && (
        <div className="p-3.5 rounded-2xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/90 dark:border-amber-800/60 text-amber-900 dark:text-amber-200 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                {lang === 'ru' ? (
                  <>
                    <strong>Локальный агент Госуслуг не запущен на этом ПК.</strong> Скачайте архив
                    агента и дважды нажмите{' '}
                    <code className="bg-amber-100/90 dark:bg-black/40 border border-amber-200 dark:border-amber-800 px-1.5 py-0.5 rounded font-mono text-amber-900 dark:text-amber-300 font-semibold">
                      START_PONDERA_RPA_BRIDGE.bat
                    </code>
                  </>
                ) : (
                  <>
                    <strong>Bu bilgisayarda Gosuslugi Yerel Ajanı açık değil.</strong> Ajan paketini
                    indirip klasöre çıkarın ve{' '}
                    <code className="bg-amber-100/90 dark:bg-black/40 border border-amber-200 dark:border-amber-800 px-1.5 py-0.5 rounded font-mono text-amber-900 dark:text-amber-300 font-semibold">
                      START_PONDERA_RPA_BRIDGE.bat
                    </code>{' '}
                    dosyasına çift tıklayın.
                  </>
                )}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/Pondera_Gosuslugi_Agent.zip"
                download="Pondera_Gosuslugi_Agent.zip"
                className="h-8 px-3.5 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-100/90 hover:bg-amber-200/85 dark:bg-amber-500/20 dark:hover:bg-amber-500/30 text-amber-950 dark:text-amber-100 font-bold text-[11px] inline-flex items-center gap-1.5 shadow-2xs transition no-underline"
              >
                <Download className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" />
                <span>
                  {lang === 'ru'
                    ? 'Скачать Агент для ПК (.zip)'
                    : 'Bilgisayar İçin RPA Ajanını İndir (.zip)'}
                </span>
              </a>

              <button
                onClick={() => setShowAgentGuide(!showAgentGuide)}
                className="h-8 px-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-amber-900/40 hover:bg-amber-100/60 text-amber-900 dark:text-amber-100 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span>{lang === 'ru' ? 'Как запустить?' : 'Nasıl Çalıştırılır?'}</span>
              </button>

              <button
                onClick={() => {
                  navigator.clipboard.writeText(
                    'cd c:\\Users\\nemat\\HR_Pondera\\scripts\\gosuslugi_rpa && START_PONDERA_RPA_BRIDGE.bat'
                  );
                  setCopiedCmd(true);
                  setTimeout(() => setCopiedCmd(false), 2500);
                }}
                className="h-8 px-2.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-amber-900/40 hover:bg-amber-100/60 text-amber-900 dark:text-amber-100 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition"
                title={lang === 'ru' ? 'Скопировать команду' : 'Komutu Kopyala'}
              >
                {copiedCmd ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {showAgentGuide && (
            <div className="pt-2.5 border-t border-amber-200/80 dark:border-amber-800/60 grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/80 border border-amber-200/60 dark:border-amber-800/50">
                <strong className="block text-amber-900 dark:text-amber-300 mb-0.5">
                  {lang === 'ru'
                    ? 'Шаг 1: Скачайте и распакуйте'
                    : 'Adım 1: İndirin ve Klasöre Çıkarın'}
                </strong>
                <span className="text-slate-600 dark:text-slate-300">
                  {lang === 'ru'
                    ? 'Скачайте Pondera_Gosuslugi_Agent.zip на рабочий стол. Если запускаете впервые — дважды нажмите 0_INSTALL_FIRST_TIME.bat.'
                    : 'Pondera_Gosuslugi_Agent.zip dosyasını masaüstüne çıkarın. İlk kez kuruyorsanız 0_INSTALL_FIRST_TIME.bat dosyasına çift tıklayın.'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/80 border border-amber-200/60 dark:border-amber-800/50">
                <strong className="block text-amber-900 dark:text-amber-300 mb-0.5">
                  {lang === 'ru'
                    ? 'Шаг 2: Дважды нажмите батник'
                    : 'Adım 2: Çift Tıklayıp Açık Bırakın'}
                </strong>
                <span className="text-slate-600 dark:text-slate-300">
                  {lang === 'ru'
                    ? 'Дважды нажмите START_PONDERA_RPA_BRIDGE.bat. Откроется окно моста, а здесь на сайте статус станет зеленым «RPA Агент Онлайн».'
                    : 'START_PONDERA_RPA_BRIDGE.bat dosyasına çift tıklayın. Pencere açık kaldığı sürece bu ekranda yeşil "RPA Ajanı Aktif" yazacaktır.'}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/80 border border-amber-200/60 dark:border-amber-800/50">
                <strong className="block text-amber-900 dark:text-amber-300 mb-0.5">
                  {lang === 'ru'
                    ? 'Шаг 3: Войдите в Госуслуги и отправьте'
                    : 'Adım 3: Gosuslugi Girişi & Gönderim'}
                </strong>
                <span className="text-slate-600 dark:text-slate-300">
                  {lang === 'ru'
                    ? 'Нажмите «1. Открыть Chrome», войдите в свой аккаунт Госуслуг (с ЭЦП/Рутокен) и нажмите «2. Отправить в Госуслуги»!'
                    : '"1. Chrome Aç" butonuna basıp kendi E-İmza/Rutoken\'ınızla Gosuslugi\'ye girin ve "2. Gönder" butonuna basın!'}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Live Execution Log Panel */}
      <div className="rounded-2xl bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 font-mono">
          <div className="flex items-center gap-2 font-sans font-bold text-slate-700 dark:text-slate-200">
            <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              {lang === 'ru'
                ? 'Журнал выполнения робота Госуслуг (Live Log — Шаги 1–16 из 11.docx)'
                : 'Gosuslugi Robotu Canlı İşlem Günlüğü (Live Log — 11.docx Adım 1–16)'}
            </span>
          </div>
          {isRunning && (
            <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-bold">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>
                {lang === 'ru' ? 'Заполнение формы ЕПГУ...' : 'Gosuslugi formu dolduruluyor...'}
              </span>
            </div>
          )}
        </div>

        <div className="p-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-h-40 overflow-y-auto space-y-1 bg-slate-50/50 dark:bg-slate-950/70">
          {bridgeStatus.logs.length === 0 ? (
            <div className="text-slate-400 dark:text-slate-500 italic">
              {lang === 'ru'
                ? 'Журнал пуст. Загрузите Excel-файл ВКС или список из базы и нажмите «Отправить в Госуслуги».'
                : 'Günlük boş. VKS Excel dosyasını yükleyin veya veritabanından çekip "Gosuslugi\'ye Gönder" butonuna tıklayın.'}
            </div>
          ) : (
            bridgeStatus.logs.map((log, idx) => (
              <div key={idx} className="flex items-start gap-2 leading-snug">
                <span className="text-slate-400 dark:text-slate-500 shrink-0">[{log.time}]</span>
                <span
                  className={
                    log.text.includes('SUCCESS')
                      ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                      : log.text.includes('Error') || log.text.includes('ERROR')
                      ? 'text-rose-600 dark:text-rose-400 font-bold'
                      : log.text.includes('Starting Gosuslugi VKS')
                      ? 'text-teal-700 dark:text-teal-300 font-bold'
                      : 'text-slate-700 dark:text-slate-300'
                  }
                >
                  {log.text}
                </span>
              </div>
            ))
          )}
          <div ref={terminalEndRef} />
        </div>
      </div>
        </>
      )}

      {/* FLOATING AI/RPA ASSISTANT ROBOT COMPANION (Zero Layout Space, Bottom-Right Like Website AI Chatbot Launchers) */}
      <div className="fixed bottom-5 right-6 z-40 flex flex-col items-end pointer-events-none select-none">
        {/* Interactive Popup Card when Robot is Clicked */}
        {showRobotWidget && (
          <div className="mb-3 w-72 sm:w-80 rounded-2xl bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md border border-emerald-200/90 dark:border-emerald-500/40 shadow-2xl p-3.5 pointer-events-auto animate-in fade-in slide-in-from-bottom-2 duration-200">
            <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-xs font-extrabold text-slate-900 dark:text-white">
                  {lang === 'ru' ? 'Робот-ассистент Госуслуги' : 'Gosuslugi RPA Robot Asistanı'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowRobotWidget(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs px-1.5 py-0.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-[11px]">
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200/70 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400 font-semibold">
                  {lang === 'ru' ? 'Мост RPA (8088):' : 'RPA Köprüsü (8088):'}
                </span>
                <span className={`font-bold ${isOnline ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                  {isOnline
                    ? lang === 'ru' ? '● Активен' : '● Aktif (Bağlı)'
                    : lang === 'ru' ? '○ Офлайн' : '○ Kapalı'}
                </span>
              </div>

              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/90 border border-slate-200/70 dark:border-slate-800">
                <span className="text-slate-500 dark:text-slate-400 font-semibold">
                  {lang === 'ru' ? 'Браузер Chrome (9222):' : 'Chrome Oturumu (9222):'}
                </span>
                <span className={`font-bold ${bridgeStatus.chrome_ready ? 'text-sky-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {bridgeStatus.chrome_ready
                    ? lang === 'ru' ? '● Готов' : '● Hazır'
                    : lang === 'ru' ? '○ Не открыт' : '○ Açık Değil'}
                </span>
              </div>

              <div className="px-2.5 py-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-800/50 text-slate-700 dark:text-slate-200 leading-snug">
                {isRunning ? (
                  <span className="font-bold text-emerald-700 dark:text-emerald-300">
                    ⚡ {bridgeStatus.active_worker_name || (lang === 'ru' ? 'Заполнение формы ЕПГУ...' : 'Gosuslugi formu dolduruluyor...')}
                  </span>
                ) : bridgeStatus.logs.length > 0 ? (
                  <span className="font-mono text-[10px] line-clamp-2">
                    {bridgeStatus.logs[bridgeStatus.logs.length - 1]?.text}
                  </span>
                ) : (
                  <span>
                    {lang === 'ru'
                      ? 'Робот готов автоматически заполнять формы МВД (ВКС ЗП и Увольнение) на портале Госуслуг.'
                      : 'Robot; Gosuslugi MVD (VKS Maaş ve İşten Çıkış) formlarını otomatik doldurmaya hazır.'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={handleOpenChrome}
                  disabled={isLaunchingChrome}
                  className="flex-1 py-1.5 px-2.5 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/85 hover:bg-emerald-200/80 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-950 dark:text-emerald-100 font-bold text-[11px] shadow-2xs transition cursor-pointer disabled:opacity-50"
                >
                  {lang === 'ru' ? '1. Открыть Chrome' : '1. Chrome Aç (9222)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAgentGuide(true);
                    setShowRobotWidget(false);
                  }}
                  className="py-1.5 px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-[11px] transition cursor-pointer"
                >
                  {lang === 'ru' ? 'Инструкция' : 'Kurulum'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Floating Robot Launcher + Speech Bubble */}
        <div className="flex items-center gap-2.5 pointer-events-auto group">
          {/* Speech Bubble Pill */}
          <button
            type="button"
            onClick={() => setShowRobotWidget((prev) => !prev)}
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-emerald-200/90 dark:border-emerald-500/40 shadow-lg text-[11px] font-bold text-slate-800 dark:text-slate-100 hover:border-emerald-400 transition-all cursor-pointer"
          >
            <span className={`w-2 h-2 rounded-full ${isRunning ? 'bg-amber-500 animate-ping' : isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            <span>
              {isRunning
                ? lang === 'ru' ? 'Робот заполняет ЕПГУ...' : 'Robot Formu Dolduruyor...'
                : isOnline
                ? lang === 'ru' ? 'RPA Робот Готов' : 'RPA Robotu Hazır'
                : lang === 'ru' ? 'RPA Робот' : 'Gosuslugi RPA Robotu'}
            </span>
          </button>

          {/* 3D-Style Animated Roaming/Floating AI Robot Avatar */}
          <button
            type="button"
            onClick={() => setShowRobotWidget((prev) => !prev)}
            title={lang === 'ru' ? 'Открыть ассистента Робота Госуслуг' : 'Gosuslugi RPA Robot Asistanını Aç'}
            className="relative w-16 h-16 sm:w-18 sm:h-18 flex items-center justify-center cursor-pointer focus:outline-none rpa-bot-roam"
          >
            {/* Ambient Glow Behind Robot */}
            <span className="absolute inset-1 rounded-full bg-gradient-to-tr from-emerald-500/25 via-sky-500/20 to-teal-400/25 blur-md group-hover:scale-110 transition-transform" />

            <svg
              viewBox="0 0 96 96"
              fill="none"
              className="w-full h-full drop-shadow-[0_8px_16px_rgba(16,185,129,0.32)]"
              aria-label="Floating Gosuslugi RPA Robot"
            >
              <defs>
                <linearGradient id="botShell3D" x1="20" y1="14" x2="76" y2="74" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="55%" stopColor="#e0f2fe" />
                  <stop offset="100%" stopColor="#a7f3d0" />
                </linearGradient>
                <linearGradient id="botAccentGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#0066B3" />
                  <stop offset="100%" stopColor="#10b981" />
                </linearGradient>
                <linearGradient id="botVisorGrad" x1="28" y1="24" x2="68" y2="44" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#0f172a" />
                  <stop offset="100%" stopColor="#1e293b" />
                </linearGradient>
              </defs>

              {/* Hover Jet Thruster Glow Ring at Bottom */}
              <ellipse
                cx="48"
                cy="86"
                rx="16"
                ry="4"
                fill="#10b981"
                fillOpacity="0.45"
                className="rpa-thruster-pulse"
              />
              <ellipse
                cx="48"
                cy="84"
                rx="9"
                ry="2.5"
                fill="#38bdf8"
                className="rpa-thruster-pulse"
              />

              {/* Antenna Radar Ping */}
              <circle cx="48" cy="10" r="4.5" fill="#10b981" className="rpa-antenna-ping" />
              <line x1="48" y1="11" x2="48" y2="19" stroke="#0066B3" strokeWidth="3" strokeLinecap="round" />
              <circle cx="48" cy="10" r="3.5" fill="#0066B3" />
              <circle cx="47" cy="9" r="1.2" fill="#ffffff" />

              {/* Left Floating Arm */}
              <g>
                <rect
                  x="13"
                  y="49"
                  width="9"
                  height="18"
                  rx="4.5"
                  transform="rotate(14 13 49)"
                  fill="url(#botShell3D)"
                  stroke="#0284c7"
                  strokeWidth="1.5"
                />
                <circle cx="15" cy="66" r="3.2" fill="#0066B3" />
              </g>

              {/* Right Waving Arm (Animated) */}
              <g className="rpa-wave-arm">
                <rect
                  x="73"
                  y="42"
                  width="9"
                  height="19"
                  rx="4.5"
                  transform="rotate(-28 73 42)"
                  fill="url(#botShell3D)"
                  stroke="#10b981"
                  strokeWidth="1.5"
                />
                <circle cx="71" cy="40" r="3.5" fill="#10b981" />
              </g>

              {/* Robot Floating Torso / Body */}
              <path
                d="M31 50C31 46.6863 33.6863 44 37 44H59C62.3137 44 65 46.6863 65 50V63C65 71.2843 58.2843 78 50 78H46C37.7157 78 31 71.2843 31 63V50Z"
                fill="url(#botShell3D)"
                stroke="url(#botAccentGrad)"
                strokeWidth="2"
              />

              {/* Chest Core Badge (Gosuslugi Blue & Red + Pondera Emerald Ring) */}
              <rect x="38" y="52" width="20" height="12" rx="6" fill="#0f172a" />
              <circle cx="44" cy="58" r="2.8" fill="#38bdf8" />
              <circle cx="52" cy="58" r="2.8" fill="#fb7185" />
              <path d="M40 69H56" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.5" />

              {/* Side Head Headphones / Ears */}
              <rect x="18" y="27" width="5" height="13" rx="2.5" fill="#0066B3" />
              <rect x="73" y="27" width="5" height="13" rx="2.5" fill="#EE2F53" />

              {/* Robot 3D Glossy Head */}
              <rect
                x="22"
                y="18"
                width="52"
                height="30"
                rx="14"
                fill="url(#botShell3D)"
                stroke="url(#botAccentGrad)"
                strokeWidth="2.2"
              />
              {/* Head Gloss Highlight */}
              <path
                d="M32 22H64"
                stroke="#ffffff"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeOpacity="0.9"
              />

              {/* Cyber Face Visor Screen */}
              <rect x="28" y="24" width="40" height="18" rx="9" fill="url(#botVisorGrad)" />

              {/* Animated Scanning & Blinking Eyes + Happy Cyber Smile */}
              <g className="rpa-eye-scan">
                <g className="rpa-eye-blink">
                  {/* Left Glowing Eye */}
                  <circle cx="39" cy="32.5" r="4.2" fill="#38bdf8" />
                  <circle cx="37.8" cy="31.2" r="1.4" fill="#ffffff" />
                  {/* Right Glowing Eye */}
                  <circle cx="57" cy="32.5" r="4.2" fill="#34d399" />
                  <circle cx="55.8" cy="31.2" r="1.4" fill="#ffffff" />
                </g>
                {/* Friendly Robot Smile Arc */}
                <path
                  d="M44 37.5C45.3 39.2 50.7 39.2 52 37.5"
                  stroke="#a7f3d0"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </g>
            </svg>
          </button>
        </div>
      </div>

      {/* MAIL.RU IMAP AUTO-STATUS MODAL */}
      {showMailRuModal && (
        <div className="fixed inset-0 z-[120] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#111F38] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden my-8">
            {/* Modal Header */}
            <div className="px-5 py-4 bg-gradient-to-r from-blue-600 to-indigo-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold">
                    {lang === 'ru'
                      ? 'Фоновая проверка статусов Госуслуг через Почту Mail.ru (IMAP)'
                      : 'Mail.ru Üzerinden Arka Planda Otomatik Başvuru (Zayavka) Durum Kontrolü'}
                  </h3>
                  <p className="text-[11px] text-blue-100">
                    {lang === 'ru'
                      ? 'Автоматически проверяет папки «Входящие» и «Спам» по № заявления без входа в Госуслуги'
                      : 'Tarayıcı veya Mail.ru açmadan «Входящие» (Gelen Kutusu) ve «Спам» (Spam) klasörlerini tarar'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowMailRuModal(false)}
                className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer transition"
              >
                {lang === 'ru' ? 'Закрыть ✕' : 'Kapat ✕'}
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Info Alert on how to create Mail.ru App Password */}
              <div className="p-3.5 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 text-xs text-slate-700 dark:text-slate-200 space-y-1.5">
                <div className="font-extrabold text-blue-800 dark:text-blue-300 flex items-center gap-1.5">
                  <Info className="w-4 h-4 shrink-0" />
                  <span>
                    {lang === 'ru'
                      ? 'Как подключить почту Захид бея (Mail.ru) за 20 секунд:'
                      : 'Zahid Bey’in Mail.ru Adresi 20 Saniyede Nasıl Bağlanır?'}
                  </span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11.5px] text-slate-600 dark:text-slate-300">
                  <li>
                    {lang === 'ru'
                      ? 'В почте Mail.ru откройте: Настройки (⚙️) → Все настройки → Безопасность → Пароли для внешних приложений.'
                      : 'Mail.ru hesabında: Настройки (Ayarlar ⚙️) → Все настройки → Безопасность (Güvenlik) → Пароли для внешних приложений bölümüne girin.'}
                  </li>
                  <li>
                    {lang === 'ru'
                      ? 'Нажмите «Добавить», введите название (например, Pondera HR) и скопируйте сгенерированный 16-значный пароль.'
                      : '«Добавить» (Ekle) butonuna basıp (örn. Pondera HR) oluşturulan 16 haneli uygulama şifresini kopyalayın.'}
                  </li>
                  <li>
                    {lang === 'ru'
                      ? 'Система автоматически читает письма от Госуслуг как во «Входящих», так и в папке «Спам», сопоставляя № заявления (например, № 8281910041) со списком сотрудников.'
                      : 'Sistem hem «Входящие» (Gelen Kutusu) hem de «Спам» (Spam) klasöründeki Gosuslugi maillerini arka planda okur ve № 8281910041 gibi başvuru numaralarını personellerle otomatik eşleştirir.'}
                  </li>
                </ol>
              </div>

              {/* Credentials Form */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 dark:bg-slate-900/70 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                    {lang === 'ru' ? 'Адрес почты Mail.ru' : 'Mail.ru E-posta Adresi'}
                  </label>
                  <input
                    type="email"
                    value={mailRuEmail}
                    onChange={(e) => setMailRuEmail(e.target.value)}
                    placeholder="user@mail.ru"
                    className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                    {lang === 'ru'
                      ? 'Пароль для внешнего приложения (IMAP)'
                      : 'Uygulama Şifresi (Пароль внешнего прил.)'}
                  </label>
                  <input
                    type="password"
                    value={mailRuPassword}
                    onChange={(e) => setMailRuPassword(e.target.value)}
                    placeholder={
                      mailRuHasPassword
                        ? lang === 'ru'
                          ? '•••••••• (сохранён в базе)'
                          : '•••••••• (veritabanında kayıtlı)'
                        : lang === 'ru'
                        ? 'Введите 16-значный пароль приложения'
                        : '16 haneli uygulama şifresini girin'
                    }
                    className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div className="flex flex-col justify-end gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mailRuAutoSync}
                      onChange={async (e) => {
                        const nextVal = e.target.checked;
                        setMailRuAutoSync(nextVal);
                        await fetch('/api/gosuslugi/mail-sync', {
                          method: 'PUT',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            email: mailRuEmail,
                            app_password: mailRuPassword || undefined,
                            auto_sync_enabled: nextVal,
                          }),
                        }).catch(() => {});
                      }}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      {lang === 'ru'
                        ? 'Авто-проверка каждые 3 мин.'
                        : 'Her 3 dk’da bir otomatik kontrol et'}
                    </span>
                  </label>

                  <button
                    onClick={() => handleSyncMailRu(false)}
                    disabled={isSyncingMailRu}
                    className="h-9 px-4 rounded-xl border border-sky-300 dark:border-sky-500/40 bg-sky-100/85 hover:bg-sky-200/80 dark:bg-sky-500/20 dark:hover:bg-sky-500/30 text-sky-950 dark:text-sky-100 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition shadow-2xs"
                  >
                    {isSyncingMailRu ? (
                      <Loader2 className="w-4 h-4 animate-spin text-sky-700 dark:text-sky-300" />
                    ) : (
                      <RefreshCw className="w-4 h-4 text-sky-700 dark:text-sky-300" />
                    )}
                    <span>
                      {lang === 'ru'
                        ? 'Сохранить и проверить почту сейчас'
                        : 'Kaydet ve Şimdi Mailleri Kontrol Et'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Last sync summary */}
              {(mailRuLastSyncAt || mailRuLastResult) && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 text-xs">
                  <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                    {mailRuLastResult}
                  </span>
                  {mailRuLastSyncAt && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {lang === 'ru' ? 'Последняя проверка:' : 'Son kontrol:'} {mailRuLastSyncAt}
                    </span>
                  )}
                </div>
              )}

              {/* Table of Gosuslugi Emails parsed from Mail.ru (INBOX + Spam) */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
                    {lang === 'ru'
                      ? `Уведомления Госуслуг из почты Mail.ru (${mailRuEvents.length})`
                      : `Mail.ru'дан Çekilen Gosuslugi Bildirimleri (${mailRuEvents.length})`}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {lang === 'ru' ? 'Папки: Входящие + Спам' : 'Klasörler: Gelen Kutusu + Spam'}
                  </span>
                </div>

                {mailRuEvents.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    {lang === 'ru'
                      ? 'Пока нет загруженных писем. Введите адрес Mail.ru и пароль приложения выше, затем нажмите «Сохранить и проверить почту сейчас».'
                      : 'Henüz çekilen e-posta yok. Yukarıya Mail.ru adresini ve uygulama şifresini girip «Kaydet ve Şimdi Mailleri Kontrol Et» butonuna tıklayın.'}
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 text-[11px] text-slate-500 uppercase sticky top-0">
                        <tr>
                          <th className="py-2 px-3">№ Заявления</th>
                          <th className="py-2 px-3">{lang === 'ru' ? 'Статус в письме' : 'Maildeki Statü'}</th>
                          <th className="py-2 px-3">{lang === 'ru' ? 'Дата и время' : 'Tarih & Saat'}</th>
                          <th className="py-2 px-3">{lang === 'ru' ? 'Папка' : 'Klasör'}</th>
                          <th className="py-2 px-3">{lang === 'ru' ? 'Сотрудник (ВКС)' : 'Personel (VKS)'}</th>
                          <th className="py-2 px-3 text-right">{lang === 'ru' ? 'Ссылка' : 'Bağlantı'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                        {mailRuEvents.map((ev) => {
                          const stLow = (ev.gosuslugi_status || '').toLowerCase();
                          const isPositive =
                            stLow.includes('оказана') ||
                            stLow.includes('зарегистрировано') ||
                            stLow.includes('принято');
                          const isNegative = stLow.includes('отказ') || stLow.includes('ошибка');
                          return (
                            <tr
                              key={ev.id}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-900/40"
                            >
                              <td className="py-2 px-3 font-mono font-bold text-indigo-700 dark:text-indigo-300">
                                № {ev.application_no}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold ${
                                    isNegative
                                      ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300'
                                      : isPositive
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                                      : 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300'
                                  }`}
                                >
                                  {ev.gosuslugi_status}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                                {ev.email_date || ev.synced_at || '—'}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10.5px] font-semibold ${
                                    ev.folder_name === 'Спам'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                                      : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                  }`}
                                >
                                  {ev.folder_name || 'Входящие'}
                                </span>
                              </td>
                              <td className="py-2 px-3">
                                {ev.worker_name ? (
                                  <span className="font-bold text-slate-800 dark:text-slate-200">
                                    {ev.worker_name}{' '}
                                    {ev.sicil_no ? (
                                      <span className="text-[10.5px] font-mono text-slate-500">
                                        ({ev.sicil_no})
                                      </span>
                                    ) : null}
                                  </span>
                                ) : workers.length > 0 ? (
                                  <select
                                    defaultValue=""
                                    onChange={(e) => {
                                      if (e.target.value) {
                                        handleLinkMailApplicationToWorker(
                                          ev.application_no,
                                          ev.gosuslugi_status,
                                          e.target.value
                                        );
                                      }
                                    }}
                                    className="h-7 px-2 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-300"
                                  >
                                    <option value="">
                                      {lang === 'ru'
                                        ? '+ Привязать к сотруднику...'
                                        : '+ Personele bağla...'}
                                    </option>
                                    {workers.map((w) => (
                                      <option key={w.id} value={w.id}>
                                        {w.sicil} — {w.lastName} {w.firstName}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <span className="text-slate-400 italic">
                                    {lang === 'ru' ? 'Не привязано' : 'Eşleşmedi'}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {ev.order_url ? (
                                  <a
                                    href={ev.order_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline"
                                  >
                                    <span>{lang === 'ru' ? 'Открыть' : 'Aç'}</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MANUAL ONE-BY-ONE STATUS SEARCH ('TEK TEK STATÜ ARA') MODAL */}
      {showSingleStatusSearchModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 bg-gradient-to-r from-indigo-600 to-blue-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Search className="w-5 h-5" />
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold">
                    {lang === 'ru'
                      ? 'Поштучный поиск статуса на Госуслугах'
                      : 'Gosuslugi Tek Tek Statü Arama'}
                  </h3>
                  <p className="text-[11px] text-indigo-100">
                    {lang === 'ru'
                      ? 'Проверка заявлений по № на lk.gosuslugi.ru/orders'
                      : 'Başvuru numaralarını (№ Заявления) tek tek aratarak statü sorgulama'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSingleStatusSearchModal(false)}
                className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center text-white font-bold cursor-pointer transition"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              <div className="space-y-2.5">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  {lang === 'ru'
                    ? 'Выберите режим поштучного поиска:'
                    : 'Arama Kapsamını Seçin:'}
                </div>

                {/* Option 1 (Default): Statü Bekleyenler */}
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition ${
                    singleSearchScope === 'pending_only'
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 ring-1 ring-indigo-500/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="singleSearchScope"
                    checked={singleSearchScope === 'pending_only'}
                    onChange={() => setSingleSearchScope('pending_only')}
                    className="mt-0.5 accent-indigo-600 cursor-pointer"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {lang === 'ru'
                        ? '1. Ожидающие статуса (по умолчанию)'
                        : '1. Statü Bekleyenler (Varsayılan)'}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      {lang === 'ru'
                        ? 'Проверяет только заявления в ожидании ответа МВД (исключая «Услуга оказана», «Услуга отказана» и «Ошибка»).'
                        : 'Sadece sonucu beklenen başvuruları («Услуга оказана», «Услуга отказана» ve Hatalı olanlar hariç) tek tek arar.'}
                    </div>
                  </div>
                </label>

                {/* Option 2: Tüm Listeyi Baştan */}
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition ${
                    singleSearchScope === 'all_from_start'
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 ring-1 ring-indigo-500/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <input
                    type="radio"
                    name="singleSearchScope"
                    checked={singleSearchScope === 'all_from_start'}
                    onChange={() => setSingleSearchScope('all_from_start')}
                    className="mt-0.5 accent-indigo-600 cursor-pointer"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {lang === 'ru'
                        ? '2. Весь список сначала'
                        : '2. Tüm Listeyi Baştan'}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      {lang === 'ru'
                        ? 'Проверяет все заявления с номерами с самого начала списка (включая «Услуга оказана» и «Услуга отказана»).'
                        : 'Başvuru numarası (№ Заявления) olan tüm listeyi baştan sona tek tek kontrol eder.'}
                    </div>
                  </div>
                </label>
              </div>

              {/* Bottom Checkbox: A4 Cropped Print Screen */}
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800">
                <label className="flex items-start gap-3 p-3 rounded-xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-800/60 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={captureStatusScreenshots}
                    onChange={(e) => setCaptureStatusScreenshots(e.target.checked)}
                    className="mt-0.5 rounded accent-teal-600 cursor-pointer"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-teal-950 dark:text-teal-200">
                      {lang === 'ru'
                        ? '📸 Сделать Print Screen статусов (формат A4) и сохранить в систему'
                        : '📸 Statülerin Print Screen (Ekran Görüntüsü) kaydını A4 formatına uygun keserek al ve sisteme kaydet'}
                    </div>
                    <div className="text-[11px] text-teal-800/90 dark:text-teal-300/80 leading-relaxed">
                      {lang === 'ru'
                        ? 'Обрезает верхнюю область с поисковой строкой и карточкой статуса под формат A4. Для «Услуга оказана» повторно скриншот не делается (если уже сохранён), а остальные статусы проверяются и обновляются заново.'
                        : 'Arama çubuğu (başvuru no) ve statü kartını A4 dikey formatta keser. Daha önce ekran görüntüsü alınmış «Услуга оказана» kayıtlarını atlar; diğer tüm statüleri tekrar kontrol edip ekran görüntüsünü günceller.'}
                    </div>
                  </div>
                </label>
              </div>

              {/* Modal Footer Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSingleStatusSearchModal(false)}
                  className="h-9 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-xs cursor-pointer transition"
                >
                  {lang === 'ru' ? 'Отмена' : 'İptal'}
                </button>
                <button
                  type="button"
                  onClick={handleStartSingleStatusSearch}
                  disabled={isCheckingStatuses}
                  className="h-9 px-4 rounded-xl border border-indigo-300 dark:border-indigo-400/40 bg-indigo-100/85 hover:bg-indigo-200/80 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 text-indigo-950 dark:text-indigo-100 font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs cursor-pointer disabled:opacity-50 transition"
                >
                  <Search className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300" />
                  <span>
                    {lang === 'ru'
                      ? 'Начать поштучный поиск'
                      : 'Tek Tek Statü Aramayı Başlat'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <VksAddQuarterModal
        open={showAddQuarterModal}
        onClose={() => setShowAddQuarterModal(false)}
        suggestedNextQuarterCode={quarterOverview?.suggestedNextQuarterCode || '2027-1'}
        activeQuarterLabel={quarterOverview?.activeLabelTr}
        existingQuarters={quarterOverview?.quarters || []}
        canMakeActive={!user || user.role === 'admin'}
        lang={lang}
        onSuccess={({ quarterCode, makeActive, overview, message }) => {
          if (overview) setQuarterOverview(overview);
          showNotice('success', message);
          if (makeActive) {
            handleSwitchQuarterView(quarterCode);
          } else {
            refreshMasterListSummary();
          }
        }}
      />
    </div>
  );
}
