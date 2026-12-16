'use client';

import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  Bot,
  FileSpreadsheet,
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
  Check,
  Edit3,
  Sparkles,
  ShieldCheck,
  Users,
  Activity,
  ShieldAlert,
  UserMinus,
  RefreshCw,
  FileText,
  ChevronUp,
  ChevronDown,
  RotateCcw,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import {
  exportGosuslugiDismissalExcel,
  GosuslugiDismissalWorkerRecord,
  VKS_MOSCOW_MVD,
} from '@/lib/exportGosuslugiDismissalExcel';
import { useAuth } from '@/context/AuthContext';
import SicilPasteButton, { buildSicilLookupSet, matchesSicilLookup } from '@/components/common/SicilPasteButton';
import { useLanguage } from '@/context/LanguageContext';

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
  fatal_error?: string | null;
  completed_codes?: string[];
  error_codes?: string[];
  submissions?:
  | Array<{
    sicil?: string;
    sicil_no?: string;
    notification_type?: string;
    application_no?: string;
    gosuslugi_status?: string;
    pdf_filename?: string;
  }>
  | Record<
    string,
    {
      sicil?: string;
      sicil_no?: string;
      notification_type?: string;
      application_no?: string;
      gosuslugi_status?: string;
      pdf_filename?: string;
    }
  >;
  logs: Array<{ time: string; text: string }>;
}

export interface DismissalValidationIssue {
  field:
  | 'name'
  | 'birthDate'
  | 'citizenship'
  | 'passport'
  | 'patent'
  | 'dates'
  | 'position';
  ru: string;
  tr: string;
}

export interface DismissalValidationResult {
  isValid: boolean;
  issues: DismissalValidationIssue[];
  fieldErrors: Partial<Record<DismissalValidationIssue['field'], string[]>>;
}

type QueueFilterMode = 'all' | 'ready' | 'invalid' | 'sent' | 'notified' | 'unnotified';
type DismissalPeriodFilter = '1d' | '3d' | '7d' | '30d' | 'all';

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
};

const EMPTY_NAME_PLACEHOLDERS = new Set([
  '-', '—', '–', 'нет', 'не указано', 'не заполнено', 'yok', 'none', 'null', '.',
]);

function normalizeNameRequiredToDot(val?: string | null): string {
  const v = String(val ?? '').trim();
  if (!v || EMPTY_NAME_PLACEHOLDERS.has(v.toLowerCase())) {
    return '.';
  }
  return v;
}

function normalizeOptionalPatronymic(val?: string | null): string {
  const v = String(val ?? '').trim();
  if (!v || EMPTY_NAME_PLACEHOLDERS.has(v.toLowerCase())) {
    return '';
  }
  return v;
}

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

export function inferWorkerDocumentType(
  w: GosuslugiDismissalWorkerRecord
): 'PATENT' | 'RNR' | 'NO_DOC' {
  if (w.documentType === 'PATENT' || w.documentType === 'RNR' || w.documentType === 'NO_DOC') {
    return w.documentType;
  }
  const cat = String(w.permitCategory || '').toLowerCase();
  if (
    cat.includes('вкс') ||
    cat.includes('квот') ||
    cat.includes('виз') ||
    cat.includes('рнр') ||
    cat.includes('vks') ||
    cat.includes('quota') ||
    cat.includes('visa')
  ) {
    return 'RNR';
  }
  if (cat.includes('патент') || cat.includes('patent')) return 'PATENT';
  if (
    cat.includes('еаэс') ||
    cat.includes('eaes') ||
    cat.includes('внж') ||
    cat.includes('рвп') ||
    cat.includes('без')
  ) {
    return 'NO_DOC';
  }

  const b1 = String(w.blankSeries || '').trim().toUpperCase();
  if (b1 === 'ПР' || b1 === 'PR') return 'PATENT';
  if (['ВВ', 'РВ', 'РП', 'КС', 'ВИ', 'BB', 'RV', 'RP'].includes(b1)) return 'RNR';

  const cit = String(w.citizenship || '').toUpperCase();
  if (
    cit.includes('КЫРГЫЗ') ||
    cit.includes('КИРГИЗ') ||
    cit.includes('КАЗАХ') ||
    cit.includes('АРМЕН') ||
    cit.includes('БЕЛАРУС')
  ) {
    return 'NO_DOC';
  }
  if (
    cit.includes('ИНДИ') ||
    cit.includes('ТУРЦ') ||
    cit.includes('ВЬЕТНАМ') ||
    cit.includes('ТУРКМЕН') ||
    cit.includes('КИТА') ||
    cit.includes('ПАКИСТАН') ||
    cit.includes('БАНГЛАДЕШ') ||
    cit.includes('ФИЛИППИН')
  ) {
    return 'RNR';
  }
  return w.patentNumber && w.patentNumber.trim() ? 'PATENT' : 'NO_DOC';
}

export function validateDismissalWorkerRecord(
  w: GosuslugiDismissalWorkerRecord,
  lang: 'ru' | 'tr' = 'ru',
  notificationMode: 'dismissal' | 'hiring' = 'dismissal'
): DismissalValidationResult {
  const issues: DismissalValidationIssue[] = [];
  const docType = inferWorkerDocumentType(w);
  const addIssue = (field: DismissalValidationIssue['field'], ru: string, tr: string) => {
    issues.push({ field, ru, tr });
  };

  // 1. Name (allow empty Фамилия OR empty Имя — robot enters '.' for the missing one)
  if (!w.firstName?.trim() && !w.lastName?.trim()) {
    addIssue('name', 'Не указаны ФИО (Имя / Фамилия)', 'Ad / Soyad (ФИО) alanı boş');
  }

  // 2. Citizenship
  if (!w.citizenship || !w.citizenship.trim()) {
    addIssue('citizenship', 'Не указано гражданство', 'Uyruk (Гражданство) eksik');
  }

  // 3. Birth Date
  const bDate = parseStrictDateRu(w.birthDate);
  if (bDate.empty) {
    addIssue('birthDate', 'Отсутствует дата рождения', 'Doğum tarihi eksik');
  } else if (!bDate.valid) {
    addIssue('birthDate', `Неверный формат даты рождения (${w.birthDate})`, `Geçersiz doğum tarihi (${w.birthDate})`);
  }

  // 4. Passport
  if (!w.passportNumber || !w.passportNumber.trim()) {
    addIssue('passport', 'Отсутствует номер паспорта', 'Pasaport numarası eksik');
  }
  if (!w.passportIssuedBy || !w.passportIssuedBy.trim()) {
    addIssue('passport', 'Не указано, кем выдан паспорт', 'Pasaportu veren makam eksik');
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
  }

  // 5. Patent / RNR (skipped for EAES / NO_DOC citizens)
  if (docType !== 'NO_DOC') {
    const docLabelRu = docType === 'RNR' ? 'РНР (виза/квота)' : 'патента';
    const docLabelTr = docType === 'RNR' ? 'Çalışma İzni (RNR/Vize)' : 'Patent';
    if (!w.patentSeries || !w.patentSeries.trim()) {
      addIssue('patent', `Отсутствует серия ${docLabelRu}`, `${docLabelTr} seri no eksik`);
    }
    if (!w.patentNumber || !w.patentNumber.trim()) {
      addIssue('patent', `Отсутствует номер ${docLabelRu}`, `${docLabelTr} numarası eksik`);
    }
    if (!w.blankSeries || !w.blankSeries.trim()) {
      addIssue('patent', 'Отсутствует серия бланка (СерийныйНомер1)', 'Бланк seri no (СерийныйНомер1) eksik');
    }
    if (!w.blankNumber || !w.blankNumber.trim()) {
      addIssue('patent', 'Отсутствует номер бланка (СерийныйНомер2)', 'Бланк numarası (СерийныйНомер2) eksik');
    }
  }

  // 6. Hire Date & Dismissal Date
  const dDismiss = parseStrictDateRu(w.dismissalDate);
  const dHire = parseStrictDateRu(w.hireDate);
  if (notificationMode === 'hiring') {
    if (dHire.empty) {
      addIssue('dates', 'Отсутствует дата приема (ДатаПриема)', 'İşe giriş tarihi (ДатаПриема) eksik');
    } else if (!dHire.valid) {
      addIssue(
        'dates',
        `Некорректная дата приема (${w.hireDate})`,
        `Geçersiz işe giriş tarihi (${w.hireDate})`
      );
    }
  } else {
    if (dDismiss.empty) {
      addIssue('dates', 'Отсутствует дата увольнения (ДатаУволь)', 'İşten çıkış tarihi (ДатаУволь) eksik');
    } else if (!dDismiss.valid) {
      addIssue(
        'dates',
        `Некорректная дата увольнения (${w.dismissalDate})`,
        `Geçersiz işten çıkış tarihi (${w.dismissalDate})`
      );
    }
    if (!dHire.empty && !dHire.valid) {
      addIssue(
        'dates',
        `Некорректная дата приема (${w.hireDate})`,
        `Geçersiz işe giriş tarihi (${w.hireDate})`
      );
    }
    if (dHire.valid && dDismiss.valid && dDismiss.ts < dHire.ts) {
      addIssue(
        'dates',
        `Дата увольнения (${w.dismissalDate}) раньше даты приема (${w.hireDate})`,
        `Çıkış tarihi (${w.dismissalDate}) giriş tarihinden (${w.hireDate}) önce olamaz`
      );
    }
  }

  // 7. Position
  if (!w.position || !w.position.trim()) {
    addIssue('position', 'Не указана должность', 'Görev / Ünvan (Должность) eksik');
  }

  const fieldErrors: Partial<Record<DismissalValidationIssue['field'], string[]>> = {};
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

interface GosuslugiDismissalPanelProps {
  notificationMode?: 'dismissal' | 'hiring';
  activeBridgeUrl: string;
  bridgeStatus: BridgeStatus;
  onOpenChrome: () => Promise<void>;
  isLaunchingChrome: boolean;
  onShowAgentGuide: () => void;
}

export default function GosuslugiDismissalPanel({
  notificationMode = 'dismissal',
  activeBridgeUrl,
  bridgeStatus,
  onOpenChrome,
  isLaunchingChrome,
  onShowAgentGuide,
}: GosuslugiDismissalPanelProps) {
  const isHiring = notificationMode === 'hiring';
  const { user, showPermissionDenied } = useAuth();
  const { lang } = useLanguage();

  // Dismissal Default Form Configuration (Pondera 600585/1 — Auto MVD by address for non-VKS; Moscow MVD only for VKS)
  const [patentRegion, setPatentRegion] = useState('Тюменская');
  const [patentRegionFull, setPatentRegionFull] = useState('Тюменская область');
  const [workAddress, setWorkAddress] = useState(
    '626150, обл. Тюменская, г. Тобольск, тер. Восточный промышленный район, кв-л. 5-й'
  );
  const [ufmsDept, setUfmsDept] = useState('');
  const [okvedCode, setOkvedCode] = useState('43.29');
  const [okvedText, setOkvedText] = useState('Производство прочих строительно-монтажных работ');
  const [defaultVoluntary, setDefaultVoluntary] = useState('Да');
  const [deleteOldDrafts, setDeleteOldDrafts] = useState(true);
  const [maxScreenWaitSec, setMaxScreenWaitSec] = useState(120);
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
  const [showConfigPanel, setShowConfigPanel] = useState(false);

  const [workers, setWorkers] = useState<GosuslugiDismissalWorkerRecord[]>([]);
  const [allDbPool, setAllDbPool] = useState<GosuslugiDismissalWorkerRecord[]>([]);
  const [dbReferenceDateTs, setDbReferenceDateTs] = useState<number>(0);
  const [dbReferenceDateLabel, setDbReferenceDateLabel] = useState<string>('—');
  const [zupMetaInfo, setZupMetaInfo] = useState<{
    zupFullTimestamp: string;
    ebaFullTimestamp: string;
    hasZupDismissalDateColumn: boolean;
    excludedTransfersCount: number;
    ebaEnrichedCount: number;
  } | null>(null);
  const [exitPeriod, setExitPeriod] = useState<DismissalPeriodFilter>(() => {
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem(`pondera_gosuslugi_period_${notificationMode}`);
      if (saved === '1d' || saved === '3d' || saved === '7d' || saved === '30d' || saved === 'all') {
        return saved;
      }
    }
    return '3d';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [showOverdue, setShowOverdue] = useState(false);
  const [activeSubTab, setActiveSubTab] = useState<'candidates' | 'submitted'>('candidates');
  const [pastedSicils, setPastedSicils] = useState<string[]>([]);
  const pastedSicilLookup = useMemo(() => buildSicilLookupSet(pastedSicils), [pastedSicils]);
  const [queueFilter, setQueueFilter] = useState<QueueFilterMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem(`pondera_gosuslugi_queue_${notificationMode}`);
      if (saved === 'all' || saved === 'ready' || saved === 'unnotified' || saved === 'notified' || saved === 'invalid' || saved === 'sent') {
        return saved;
      }
    }
    return 'all';
  });
  useEffect(() => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(`pondera_gosuslugi_period_${notificationMode}`, exitPeriod);
    }
  }, [exitPeriod, notificationMode]);
  useEffect(() => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(`pondera_gosuslugi_queue_${notificationMode}`, queueFilter);
    }
  }, [queueFilter, notificationMode]);
  const [isLoadingDb, setIsLoadingDb] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [isRefreshingServer, setIsRefreshingServer] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [showServerArchive, setShowServerArchive] = useState(true);
  const [serverSearchQuery, setServerSearchQuery] = useState('');
  const [serverSubmissions, setServerSubmissions] = useState<Record<string, any>>({});
  const [serverSubmittedList, setServerSubmittedList] = useState<any[]>([]);
  const lastPushedBridgeSigRef = useRef<string>('');
  const uploadedBridgePdfsRef = useRef<Set<string>>(new Set());

  const fetchServerSubmissions = async (showSpinner = false) => {
    if (showSpinner) setIsRefreshingServer(true);
    try {
      const res = await fetch(`/api/gosuslugi/submissions?type=${encodeURIComponent(notificationMode)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      const list = Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.records)
          ? json.records
          : Array.isArray(json?.submissions)
            ? json.submissions
            : [];
      setServerSubmittedList(list);
      const map: Record<string, any> = {};
      for (const item of list) {
        const k = String(item?.sicil_no || item?.sicil || '').trim();
        if (k && !map[k]) map[k] = item;
      }
      setServerSubmissions(map);
    } catch {
      // ignore transient network errors
    } finally {
      if (showSpinner) setIsRefreshingServer(false);
    }
  };

  useEffect(() => {
    fetchServerSubmissions();
    const timer = setInterval(() => {
      fetchServerSubmissions();
    }, 20000);
    return () => clearInterval(timer);
  }, [notificationMode]);

  const prevBridgeRunningRef = useRef<boolean>(false);
  useEffect(() => {
    if (prevBridgeRunningRef.current && !bridgeStatus.running) {
      fetchServerSubmissions();
    }
    prevBridgeRunningRef.current = Boolean(bridgeStatus.running);
  }, [bridgeStatus.running, notificationMode]);

  // Fail-safe Browser -> Central Server auto-sync for Hiring/Dismissal submissions & PDFs
  // Works even if a PC is running an older local RPA agent!
  useEffect(() => {
    const rawSubs = bridgeStatus.submissions;
    const subsArr = Array.isArray(rawSubs)
      ? rawSubs
      : rawSubs && typeof rawSubs === 'object'
        ? Object.values(rawSubs)
        : [];

    const modeSubs: any[] = [];
    const seenSicils = new Set<string>();
    for (const s of subsArr) {
      if (!s || typeof s !== 'object') continue;
      const sType = String(s.notification_type || '').toLowerCase().trim();
      if (sType !== notificationMode) continue;
      const sic = String(s.sicil || s.sicil_no || '').trim();
      if (!sic) continue;
      seenSicils.add(sic);
      modeSubs.push(s);
    }

    // Also capture completed_codes from current run (even if older robot didn't emit APPLICATION_REGISTERED)
    if (bridgeStatus.mode === notificationMode && Array.isArray(bridgeStatus.completed_codes)) {
      for (const codeRaw of bridgeStatus.completed_codes) {
        const sic = String(codeRaw || '').trim();
        if (!sic || seenSicils.has(sic)) continue;
        const matchedW = workers.find((w) => w.sicil === sic || w.code === sic);
        if (!matchedW) continue;
        seenSicils.add(sic);
        modeSubs.push({
          sicil_no: matchedW.sicil,
          worker_name: `${matchedW.lastName && matchedW.lastName !== '.' ? matchedW.lastName : ''} ${matchedW.firstName}`.trim(),
          citizenship: matchedW.citizenship || '',
          notification_type: notificationMode,
          period_code: isHiring ? matchedW.hireDate || '' : matchedW.dismissalDate || '',
          application_no: matchedW.applicationNo || '',
          gosuslugi_status: matchedW.gosuslugiStatus || 'Заявление зарегистрировано',
          status_detail: matchedW.statusDetail || '',
          pdf_filename: matchedW.pdfFilename || '',
          status_pdf_filename: matchedW.statusPdfFilename || '',
          submitted_at: matchedW.submittedAt || '',
        });
      }
    }

    if (modeSubs.length === 0) return;

    const sig = modeSubs
      .map(
        (s) =>
          `${s.sicil_no || s.sicil || ''}|${s.period_code || ''}|${s.application_no || ''}|${s.gosuslugi_status || ''}|${s.status_detail || ''}|${s.pdf_filename || ''}|${s.status_pdf_filename || ''}`
      )
      .sort()
      .join('||');

    if (sig === lastPushedBridgeSigRef.current) return;
    lastPushedBridgeSigRef.current = sig;

    const pushToServer = async () => {
      try {
        const recordsPayload = modeSubs.map((s) => ({
          sicil_no: String(s.sicil_no || s.sicil || '').trim(),
          worker_name: String(s.worker_name || '').trim(),
          citizenship: String(s.citizenship || '').trim(),
          notification_type: notificationMode,
          period_code: String(s.period_code || '').trim(),
          application_no: String(s.application_no || '').trim(),
          gosuslugi_status: String(s.gosuslugi_status || 'Заявление зарегистрировано').trim(),
          status_detail: String(s.status_detail || '').trim(),
          pdf_filename: String(s.pdf_filename || '').trim(),
          status_pdf_filename: String(s.status_pdf_filename || '').trim(),
          submitted_at: String(s.submitted_at || '').trim(),
          checked_at: String(s.checked_at || s.status_checked_at || '').trim(),
        }));
        await fetch('/api/gosuslugi/submissions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ records: recordsPayload }),
        });

        // Also upload any local receipt PDF or A4 status PDF from bridge to central server
        if (bridgeStatus.status === 'online' && activeBridgeUrl) {
          for (const rec of recordsPayload) {
            for (const isStatusPdf of [false, true]) {
              const fn = isStatusPdf ? rec.status_pdf_filename : rec.pdf_filename;
              if (!fn) continue;
              const uploadKey = `${rec.sicil_no}|${fn}`;
              if (uploadedBridgePdfsRef.current.has(uploadKey)) continue;
              uploadedBridgePdfsRef.current.add(uploadKey);
              try {
                const pdfRes = await fetch(`${activeBridgeUrl}/pdf-base64?file=${encodeURIComponent(fn)}`, {
                  cache: 'no-store',
                });
                if (!pdfRes.ok) {
                  uploadedBridgePdfsRef.current.delete(uploadKey);
                  continue;
                }
                const pdfJson = await pdfRes.json();
                if (!pdfJson?.pdf_base64) {
                  uploadedBridgePdfsRef.current.delete(uploadKey);
                  continue;
                }
                await fetch('/api/gosuslugi/pdf', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    filename: pdfJson.filename || fn,
                    pdf_base64: pdfJson.pdf_base64,
                    application_no: rec.application_no,
                    sicil_no: rec.sicil_no,
                    notification_type: notificationMode,
                    period_code: rec.period_code,
                    gosuslugi_status: rec.gosuslugi_status,
                    is_screenshot: isStatusPdf,
                  }),
                });
              } catch {
                uploadedBridgePdfsRef.current.delete(uploadKey);
              }
            }
          }
        }
        fetchServerSubmissions();
      } catch {
        // non-fatal
      }
    };

    pushToServer();
  }, [bridgeStatus.submissions, bridgeStatus.completed_codes, bridgeStatus.mode, bridgeStatus.status, activeBridgeUrl, notificationMode, isHiring, workers]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/gosuslugi/zup-candidates?mode=${notificationMode}&metaOnly=true`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled || !j?.success || !j?.metadata) return;
        const m = j.metadata;
        if (m.zupDate) {
          setDbReferenceDateLabel(m.zupFullTimestamp || m.zupDate);
        }
        setZupMetaInfo((prev) => ({
          zupFullTimestamp: m.zupFullTimestamp || m.zupDate || '',
          ebaFullTimestamp: m.ebaFullTimestamp || m.ebaDate || '',
          hasZupDismissalDateColumn: Boolean(m.hasZupDismissalDateColumn),
          excludedTransfersCount: prev?.excludedTransfersCount || 0,
          ebaEnrichedCount: prev?.ebaEnrichedCount || 0,
        }));
      })
      .catch(() => { });
    // Auto-load 1C ZUP + eBA candidates on mount / tab switch so lists & "Daha Önce Bildirilenler" never reset to 0
    handleLoadFromDatabase();
    return () => {
      cancelled = true;
    };
  }, [notificationMode]);
  const [isStartingRobot, setIsStartingRobot] = useState(false);
  const [isStoppingRobot, setIsStoppingRobot] = useState(false);
  const [isTogglingPause, setIsTogglingPause] = useState(false);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const terminalEndRef = useRef<HTMLDivElement>(null);

  const showNotice = (type: 'success' | 'error' | 'info', text: string) => {
    setToastMsg({ type, text });
    setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, 5500);
  };

  const formatDateRu = (val: any): string => {
    if (!val && val !== 0) return '';
    const numVal = typeof val === 'number' ? val : /^\d{5}(\.0)?$/.test(String(val).trim()) ? Number(val) : NaN;
    if (!Number.isNaN(numVal) && numVal > 15000 && numVal < 80000) {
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

  const isWorkerWithinPeriod = (
    w: GosuslugiDismissalWorkerRecord,
    period: DismissalPeriodFilter,
    refTs: number
  ): boolean => {
    if (period === 'all' || !refTs) return true;
    const parsed = parseStrictDateRu(isHiring ? w.hireDate : w.dismissalDate);
    if (!parsed.valid) return false;
    const daysMap: Record<Exclude<DismissalPeriodFilter, 'all'>, number> = {
      '1d': 1,
      '3d': 3,
      '7d': 7,
      '30d': 30,
    };
    const maxDiffMs = daysMap[period] * 86400 * 1000;
    const diff = refTs - parsed.ts;
    return diff >= -86400 * 1000 && diff <= maxDiffMs;
  };

  // Sync saved server submissions + live Gosuslugi MVD response from bridgeStatus
  const syncedWorkers = useMemo(() => {
    const rawSubs = bridgeStatus.submissions;
    const subs = Array.isArray(rawSubs)
      ? rawSubs
      : rawSubs && typeof rawSubs === 'object'
        ? Object.values(rawSubs)
        : [];
    const subBySicil = new Map<string, any>();
    for (const s of subs) {
      const sType = String(s.notification_type || '').toLowerCase();
      if (sType && sType !== notificationMode) continue;
      const k = String(s.sicil || s.sicil_no || '').trim();
      if (k) subBySicil.set(k, s);
    }

    return workers.map((w) => {
      const codeKey = w.code || w.sicil;
      const srvSub = serverSubmissions[w.sicil] || serverSubmissions[codeKey] || null;
      const liveSub = subBySicil.get(w.sicil) || subBySicil.get(codeKey) || null;
      const pickBestAppNo = (...vals: Array<string | undefined | null>) => {
        for (const v of vals) {
          const s = String(v || '').trim();
          if (/^\d{7,14}$/.test(s)) return s;
        }
        for (const v of vals) {
          const s = String(v || '').trim();
          if (s) return s;
        }
        return '';
      };
      const mergedSub = liveSub || srvSub;
      const livePatch = mergedSub
        ? {
          applicationNo: pickBestAppNo(liveSub?.application_no, srvSub?.application_no, w.applicationNo),
          gosuslugiStatus: liveSub?.gosuslugi_status || srvSub?.gosuslugi_status || w.gosuslugiStatus,
          statusDetail: liveSub?.status_detail || srvSub?.status_detail || w.statusDetail || '',
          pdfFilename: liveSub?.pdf_filename || srvSub?.pdf_filename || w.pdfFilename || '',
          statusPdfFilename:
            liveSub?.status_pdf_filename || srvSub?.status_pdf_filename || w.statusPdfFilename || '',
          submittedAt: liveSub?.submitted_at || srvSub?.submitted_at || w.submittedAt || '',
          checkedAt: liveSub?.checked_at || srvSub?.checked_at || w.checkedAt || '',
          status: 'success' as const,
          alreadyNotified: true,
        }
        : {};
      if (
        bridgeStatus.mode === notificationMode &&
        bridgeStatus.completed_codes &&
        codeKey &&
        bridgeStatus.completed_codes.includes(codeKey)
      ) {
        return { ...w, ...livePatch, status: 'success' as const, alreadyNotified: true };
      }
      if (
        bridgeStatus.mode === notificationMode &&
        bridgeStatus.error_codes &&
        codeKey &&
        bridgeStatus.error_codes.includes(codeKey)
      ) {
        return { ...w, ...livePatch, status: 'error' as const };
      }
      const isCurrent =
        bridgeStatus.running &&
        bridgeStatus.mode === notificationMode &&
        ((bridgeStatus.active_worker_code && codeKey === bridgeStatus.active_worker_code) ||
          (bridgeStatus.active_worker_name &&
            `${w.lastName} ${w.firstName}`
              .toLowerCase()
              .includes(bridgeStatus.active_worker_name.toLowerCase())));
      if (isCurrent) {
        return { ...w, ...livePatch, status: 'processing' as const };
      }
      return mergedSub ? { ...w, ...livePatch } : w;
    });
  }, [workers, bridgeStatus, serverSubmissions, notificationMode]);

  const validationMap = useMemo(() => {
    const map: Record<string, DismissalValidationResult> = {};
    for (const w of syncedWorkers) {
      map[w.id] = validateDismissalWorkerRecord(w, lang === 'ru' ? 'ru' : 'tr', notificationMode);
    }
    return map;
  }, [syncedWorkers, lang, notificationMode]);

  const isWorkerOverdueForMvd = (w: GosuslugiDismissalWorkerRecord): boolean => {
    if (w.alreadyNotified || w.status === 'success') return false;
    const rawDate = isHiring ? w.hireDate : w.dismissalDate;
    const parsed = parseStrictDateRu(rawDate);
    if (!parsed.valid) return false;
    const deadline = new Date(parsed.ts);
    let added = 0;
    while (added < 3) {
      deadline.setUTCDate(deadline.getUTCDate() + 1);
      const day = deadline.getUTCDay();
      if (day !== 0 && day !== 6) added++;
    }
    const now = new Date();
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return todayUtc > deadline.getTime();
  };

  const showOverduePenaltyNotice = (w?: GosuslugiDismissalWorkerRecord, skippedCount = 1) => {
    if (w) {
      const fullName = `${w.lastName || ''} ${w.firstName || ''}`.trim() || w.sicil;
      const evDate = (isHiring ? w.hireDate : w.dismissalDate) || '—';
      showNotice(
        'error',
        lang === 'ru'
          ? `⚠️ Предупреждение о штрафе МВД: для ${fullName} (${evDate}) истёк законный срок 3 раб. дня! Поздняя подача влечёт крупный штраф (400 000–800 000 ₽). Отметка автоматически снята.`
          : `⚠️ Yasal Ceza Uyarısı: ${fullName} (${evDate}) için 3 iş günlük MVD bildirim süresi geçmiştir! Eski tarihli başvuru yapmak yüksek idari para cezasına (400.000–800.000 ₽) yol açar. İşaret otomatik kaldırıldı.`
      );
    } else {
      showNotice(
        'info',
        lang === 'ru'
          ? `⚠️ Пропущено ${skippedCount} просроченных записей (>3 раб. дн.) — подача с опозданием ведёт к штрафу МВД.`
          : `⚠️ Süresi 3 iş gününü geçen ${skippedCount} eski kayıt ceza riski nedeniyle işaretlenmedi.`
      );
    }
  };

  const applyInitialValidationSelection = (list: GosuslugiDismissalWorkerRecord[]) => {
    let validCnt = 0;
    let invalidCnt = 0;
    let notifiedCnt = 0;
    const processed = list.map((w) => {
      const v = validateDismissalWorkerRecord(w, lang === 'ru' ? 'ru' : 'tr', notificationMode);
      const overdue = isWorkerOverdueForMvd(w);
      if (w.alreadyNotified) {
        notifiedCnt++;
      }
      if (v.isValid && !w.alreadyNotified && !overdue) {
        validCnt++;
        return { ...w, selected: true };
      } else {
        if (!v.isValid) invalidCnt++;
        return { ...w, selected: false };
      }
    });
    return { processed, validCnt, invalidCnt, notifiedCnt };
  };

  const applyPeriodSlice = (
    pool: GosuslugiDismissalWorkerRecord[],
    period: DismissalPeriodFilter,
    refTs: number,
    refLabel: string
  ) => {
    const sliced = pool.filter((w) => isWorkerWithinPeriod(w, period, refTs));
    const { processed, validCnt, invalidCnt, notifiedCnt } = applyInitialValidationSelection(sliced);
    setWorkers(processed);
    setQueueFilter('all');

    const periodLabelsTr: Record<DismissalPeriodFilter, string> = {
      '1d': 'Son 1 Gün',
      '3d': 'Son 3 Gün',
      '7d': 'Son 1 Hafta',
      '30d': 'Son 1 Ay',
      all: 'Tüm 2026 Çıkışları',
    };
    const periodLabelsRu: Record<DismissalPeriodFilter, string> = {
      '1d': 'За 1 день',
      '3d': 'За 3 дня',
      '7d': 'За 1 неделю',
      '30d': 'За 1 месяц',
      all: 'Все увольнения 2026',
    };

    showNotice(
      processed.length > 0 ? 'success' : 'info',
      lang === 'ru'
        ? `${periodLabelsRu[period]} (база ${refLabel}): найдено ${processed.length} ${isHiring ? 'принятых' : 'уволенных'} (${validCnt} готовы, ${notifiedCnt} уже подано, ${invalidCnt} с пропусками).`
        : `${periodLabelsTr[period]} (Baz: ${refLabel}): ${processed.length} ${isHiring ? 'işe alınan' : 'işten çıkan'} personel listelendi (${validCnt} gönderime hazır, ${notifiedCnt} daha önce bildirilmiş, ${invalidCnt} eksik verili).`
    );
  };

  const handleSelectPeriod = (newPeriod: DismissalPeriodFilter) => {
    setExitPeriod(newPeriod);
    setActiveSubTab('candidates');
    setShowOverdue(newPeriod === '7d' || newPeriod === '30d' || newPeriod === 'all');
    if (allDbPool.length > 0) {
      applyPeriodSlice(allDbPool, newPeriod, dbReferenceDateTs, dbReferenceDateLabel);
    }
  };

  // Load officially hired / dismissed foreign employees from 1C ZUP + enrich missing permit/blank fields from eBA
  const handleLoadFromDatabase = async (overridePeriod?: DismissalPeriodFilter) => {
    let targetPeriod = overridePeriod || exitPeriod;
    if (overridePeriod) setExitPeriod(overridePeriod);
    setIsLoadingDb(true);
    try {
      const res = await fetch(`/api/gosuslugi/zup-candidates?mode=${notificationMode}`);
      const json = await res.json();

      if (!json.success || !Array.isArray(json.data) || json.data.length === 0) {
        showNotice(
          'info',
          lang === 'ru'
            ? `В списке 1С ЗУП не найдено ${isHiring ? 'принятых' : 'уволенных'} иностранных сотрудников за 2026 г.`
            : `1C ZUP resmi listesinde 2026 yılına ait ${isHiring ? 'işe alınan' : 'işten ayrılan'} yabancı personel bulunamadı.`
        );
        return;
      }

      const meta = json.metadata || {};
      setZupMetaInfo({
        zupFullTimestamp: meta.zupFullTimestamp || meta.zupDate || '',
        ebaFullTimestamp: meta.ebaFullTimestamp || meta.ebaDate || '',
        hasZupDismissalDateColumn: Boolean(meta.hasZupDismissalDateColumn),
        excludedTransfersCount: Number(meta.excludedTransfersCount || 0),
        ebaEnrichedCount: Number(meta.ebaEnrichedCount || 0),
      });

      const rawMapped: GosuslugiDismissalWorkerRecord[] = json.data.map((w: any) => ({
        ...w,
        lastName: normalizeNameRequiredToDot(w.lastName),
        middleName: normalizeOptionalPatronymic(w.middleName),
        voluntaryResignation: w.voluntaryResignation || defaultVoluntary,
      }));

      const finalRefTs = Number(meta.referenceDateTs) || Date.now();
      const finalRefLabel = String(
        meta.zupFullTimestamp || meta.referenceDateLabel || meta.zupDate || ''
      );

      // Keep default period strictly on '3d' (Son 3 Gün) so old penalty-risk records are never auto-loaded into the queue.
      setAllDbPool(rawMapped);
      setDbReferenceDateTs(finalRefTs);
      setDbReferenceDateLabel(finalRefLabel);

      applyPeriodSlice(rawMapped, targetPeriod, finalRefTs, finalRefLabel);
    } catch {
      showNotice(
        'error',
        lang === 'ru'
          ? 'Ошибка при загрузке уволенных из 1С ЗУП + eBA.'
          : '1C ZUP + eBA veritabanından işten çıkanlar yüklenirken hata oluştu.'
      );
    } finally {
      setIsLoadingDb(false);
    }
  };

  // Prepare notification list directly from pasted sicils — fetches active & dismissed staff from 1C ZUP + eBA,
  // automatically defaulting missing/stale dismissal or hire dates to today so HR can notify before 1C exit/hire.
  const handleApplyPastedSicils = async (list: string[]) => {
    const cleanList = Array.from(new Set(list.map((s) => String(s || '').trim()).filter(Boolean)));
    if (cleanList.length === 0) {
      setPastedSicils([]);
      return;
    }

    const lookup = buildSicilLookupSet(cleanList);
    setPastedSicils(cleanList);
    setQueueFilter('all');
    setIsLoadingDb(true);
    try {
      const res = await fetch('/api/gosuslugi/zup-candidates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: notificationMode,
          sicils: cleanList,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success || !Array.isArray(json.data)) {
        // Fallback: filter whatever is already loaded in memory
        let matched = 0;
        setWorkers((prev) =>
          prev.map((w) => {
            const hit = matchesSicilLookup(lookup, w.sicil, w.passportNumber);
            if (hit) matched++;
            return { ...w, selected: hit };
          })
        );
        showNotice(
          'error',
          lang === 'ru'
            ? `Не удалось загрузить из БД — отфильтровано локально: ${matched} из ${cleanList.length}.`
            : `Veritabanından çekilemedi — mevcut listeden ${cleanList.length} sicilden ${matched} kişi seçildi.`
        );
        return;
      }

      const fetched: GosuslugiDismissalWorkerRecord[] = json.data.map((w: any) => {
        const normalized: GosuslugiDismissalWorkerRecord = {
          ...w,
          lastName: normalizeNameRequiredToDot(w.lastName),
          middleName: normalizeOptionalPatronymic(w.middleName),
          voluntaryResignation: w.voluntaryResignation || defaultVoluntary,
        };
        const v = validateDismissalWorkerRecord(
          normalized,
          lang === 'ru' ? 'ru' : 'tr',
          notificationMode
        );
        return {
          ...normalized,
          selected: !normalized.alreadyNotified && v.isValid,
        };
      });

      const fetchedSicilSet = buildSicilLookupSet(fetched.map((w) => w.sicil));

      setWorkers((prev) => {
        // Keep existing non-pasted rows unselected (so clearing the filter restores previous pool),
        // replace/add all pasted rows from the fresh DB lookup.
        const keptExisting = prev
          .filter((w) => !matchesSicilLookup(fetchedSicilSet, w.sicil))
          .map((w) => ({ ...w, selected: false }));
        return [...fetched, ...keptExisting];
      });

      const meta = json.metadata || {};
      const todayRu: string = meta.todayRu || '';
      const defaultedCount = Number(meta.defaultedToTodayCount || 0);
      const notFound: string[] = Array.isArray(meta.notFoundSicils) ? meta.notFoundSicils : [];

      if (fetched.length === 0) {
        showNotice(
          'error',
          lang === 'ru'
            ? `Ни один из ${cleanList.length} вставленных сиджилов не найден в базе 1С ЗУП / eBA.`
            : `Yapıştırılan ${cleanList.length} sicilden hiçbiri 1C ZUP / eBA veritabanında bulunamadı.`
        );
      } else {
        const dateNoteRu =
          defaultedCount > 0
            ? ` Для ${defaultedCount} чел. подставлена сегодняшняя дата (${todayRu}) — дату можно изменить прямо в строке.`
            : '';
        const dateNoteTr =
          defaultedCount > 0
            ? ` ${defaultedCount} kişi için bugünün tarihi (${todayRu}) atandı — satırdan tek tek değiştirebilirsiniz.`
            : '';
        const missingNoteRu =
          notFound.length > 0
            ? ` Не найдены (${notFound.length}): ${notFound.slice(0, 8).join(', ')}${notFound.length > 8 ? '…' : ''}`
            : '';
        const missingNoteTr =
          notFound.length > 0
            ? ` Bulunamayanlar (${notFound.length}): ${notFound.slice(0, 8).join(', ')}${notFound.length > 8 ? '…' : ''}`
            : '';

        showNotice(
          notFound.length > 0 ? 'info' : 'success',
          lang === 'ru'
            ? `Подготовлено по сиджилам: ${fetched.length} из ${cleanList.length} чел.${dateNoteRu}${missingNoteRu}`
            : `${cleanList.length} sicilden ${fetched.length} kişi veritabanından hazırlandı.${dateNoteTr}${missingNoteTr}`
        );
      }
    } catch {
      showNotice(
        'error',
        lang === 'ru'
          ? 'Ошибка при поиске вставленных сиджилов в базе данных.'
          : 'Yapıştırılan siciller veritabanında aranırken hata oluştu.'
      );
    } finally {
      setIsLoadingDb(false);
    }
  };

  // Upload & Parse Excel File (Powerise 25-column format including optional per-worker Region/Address/MVD)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const sheetName = isHiring
          ? wb.SheetNames.includes('Sheet1')
            ? 'Sheet1'
            : wb.SheetNames[0]
          : wb.SheetNames.includes('Лист2')
            ? 'Лист2'
            : wb.SheetNames.includes('Sheet1')
              ? 'Sheet1'
              : wb.SheetNames[0];
        const ws = wb.Sheets[sheetName];
        const data: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1 });

        if (data.length <= 1) {
          showNotice(
            'error',
            lang === 'ru'
              ? 'Файл Excel пуст или содержит только заголовки.'
              : 'Excel dosyası boş veya sadece başlık içeriyor.'
          );
          return;
        }

        const header = data[0].map((h: any) => String(h || '').trim());
        const rows = data.slice(1);

        const findCol = (candidates: string[], fallbackIdx: number): number => {
          for (const c of candidates) {
            const idx = header.findIndex((h) => h.toLowerCase() === c.toLowerCase());
            if (idx !== -1) return idx;
          }
          return fallbackIdx;
        };

        const idxSicil = findCol(['Sicil', 'Sicil No', 'Табельный'], 0);
        const idxCode = findCol(['Код', 'Code', 'Sicil'], 1);
        const idxLastName = findCol(['Фамилия', 'Soyadı (Kiril)', 'Soyadı'], 2);
        const idxFirstName = findCol(['Имя', 'Adı (Kiril)', 'Adı'], 3);
        const idxMiddleName = findCol(['Отчество', 'Baba Adı (Kiril)', 'Baba Adı'], 4);
        const idxBirthDate = findCol(['ДатаРождения', 'Дата рождения', 'Doğum Tarihi'], 5);
        const idxGender = findCol(['Пол', 'Cinsiyet'], 6);
        const idxHireDate = findCol(['ДатаПриема', 'Дата приема', 'İşe Giriş Tarihi'], 7);
        const idxDismissDate = findCol(['ДатаУволь', 'Дата увольнения', 'İşten Çıkış Tarihi'], 8);
        const idxCitizenship = findCol(['ТекущееГражданство', 'Гражданство', 'Uyruk'], 9);
        const idxPassSeries = findCol(['СерияПаспорта', 'Pasaport Seri No'], 10);
        const idxPassNumber = findCol(['НомерПаспорта', 'Pasaport No'], 11);
        const idxPassIssueDate = findCol(['ДатаВыдачи', 'Pasaport Düzenleme Tarihi'], 12);
        const idxPassIssuedBy = findCol(['ПаспортКемВыдан', 'Pasaportu Veren Makam (Kiril)'], 13);
        const idxPatentSeries = findCol(['Серия', 'Çalışma Kart Seri No'], 14);
        const idxPatentNumber = findCol(['Номер', 'Çalışma Kart No'], 15);
        const idxPatentIssueDate = findCol(['ДатаВыдачиВКС', 'Çalışma Kart Alış Tarihi'], 16);
        const idxPatentExpiryDate = findCol(['ДатаОкончанияВКС', 'Дата окончания', 'Bitiş Tarihi'], -1);
        const idxBlank1 = findCol(['СерийныйНомер1', 'Patent Form Seri No'], idxPatentExpiryDate === 17 ? 18 : 17);
        const idxBlank2 = findCol(['СерийныйНомер2', 'Patent Form No'], idxPatentExpiryDate === 17 ? 19 : 18);
        const idxPosition = findCol(['Должность', 'Resmi Görevi', 'Görevi'], idxPatentExpiryDate === 17 ? 20 : 19);
        const idxVoluntary = findCol(['УвПоСобствЖел'], idxPatentExpiryDate === 17 ? 21 : 20);
        const idxPatentRegion = findCol(['РегионПатента', 'Регион патента', 'Patent Bölgesi (Kısa)', 'Patent Bölgesi'], 21);
        const idxPatentRegionFull = findCol(['РегионПатентаПолный', 'Регион патента (полное)', 'Patent Bölgesi (Tam Adı)'], 22);
        const idxWorkAddress = findCol(['АдресРаботы', 'Адрес работы', 'Çalışma Adresi', 'WORK_ADDRESS'], 23);
        const idxUfmsDept = findCol(['ПодразделениеМВД', 'Подразделение МВД', 'MVD Birimi', 'UFMS'], 24);
        const idxPermitCat = findCol(['КатегорияРазрешения', 'Категория', 'Çalışma Kart Türü', 'Статус'], -1);

        const getVal = (r: any[], colIdx: number) => {
          if (colIdx < 0 || colIdx >= r.length) return '';
          const v = r[colIdx];
          return v !== undefined && v !== null ? String(v).trim() : '';
        };

        // Cross-reference loaded DB pool so VKS employees in uploaded Excel files also get Moscow MVD automatically
        const dbVksBySicil = new Map<string, 'VKS_LIST' | '1C_ZUP' | 'EBA'>();
        for (const dbW of allDbPool) {
          if (dbW.isVks) {
            const sk = String(dbW.sicil || '').trim().toUpperCase();
            const skNorm = sk.replace(/[^0-9]/g, '').replace(/^0+/, '');
            const src = dbW.vksSource || 'VKS_LIST';
            if (sk) dbVksBySicil.set(sk, src);
            if (skNorm) dbVksBySicil.set(skNorm, src);
          }
        }

        const rawMapped: GosuslugiDismissalWorkerRecord[] = [];
        rows.forEach((r, idx) => {
          if (!r || r.length === 0) return;
          const lName = getVal(r, idxLastName);
          const fName = getVal(r, idxFirstName);
          const sicilCell = getVal(r, idxSicil);
          if (!lName && !fName && !sicilCell) return;

          const sicilVal = sicilCell || String(idx + 1);
          const codeVal = getVal(r, idxCode) || sicilVal;
          const citVal = getVal(r, idxCitizenship) || 'Узбекистан';
          const excelPermitCat = idxPermitCat >= 0 ? getVal(r, idxPermitCat) : '';
          const skUp = sicilVal.trim().toUpperCase();
          const skNorm = skUp.replace(/[^0-9]/g, '').replace(/^0+/, '');
          const matchedVksSrc = dbVksBySicil.get(skUp) || (skNorm ? dbVksBySicil.get(skNorm) : undefined);
          const excelIsVks = Boolean(
            matchedVksSrc ||
            /(^|[^А-ЯЁA-Z])(ВКС|VKS)([^А-ЯЁA-Z]|$)|ВЫСОКОКВАЛИФИЦИРОВАН/i.test(excelPermitCat)
          );
          const excelMvdRaw = getVal(r, idxUfmsDept);
          const resolvedExcelMvd = excelMvdRaw || (excelIsVks ? VKS_MOSCOW_MVD : '');

          rawMapped.push({
            id: `excel-dis-${idx}`,
            selected: true,
            status: 'pending',
            sicil: sicilVal,
            code: codeVal,
            lastName: normalizeNameRequiredToDot(lName),
            firstName: fName,
            middleName: normalizeOptionalPatronymic(getVal(r, idxMiddleName)),
            birthDate: formatDateRu(r[idxBirthDate]),
            gender: getVal(r, idxGender) || 'Мужской',
            hireDate: formatDateRu(r[idxHireDate]),
            dismissalDate: formatDateRu(r[idxDismissDate]),
            citizenship: CITIZENSHIP_MAP_RU[citVal.toUpperCase()] || citVal,
            passportSeries: getVal(r, idxPassSeries),
            passportNumber: getVal(r, idxPassNumber),
            passportIssueDate: formatDateRu(r[idxPassIssueDate]),
            passportIssuedBy: getVal(r, idxPassIssuedBy),
            patentSeries: getVal(r, idxPatentSeries),
            patentNumber: getVal(r, idxPatentNumber),
            patentIssueDate: formatDateRu(r[idxPatentIssueDate]),
            patentExpiryDate: idxPatentExpiryDate >= 0 ? formatDateRu(r[idxPatentExpiryDate]) : '',
            blankSeries: getVal(r, idxBlank1),
            blankNumber: getVal(r, idxBlank2),
            position: getVal(r, idxPosition) || 'Монтажник',
            voluntaryResignation: getVal(r, idxVoluntary) || defaultVoluntary,
            patentRegion: getVal(r, idxPatentRegion),
            patentRegionFull: getVal(r, idxPatentRegionFull),
            workAddress: getVal(r, idxWorkAddress),
            ufmsDepartment: resolvedExcelMvd,
            isVks: excelIsVks,
            vksSource: matchedVksSrc,
            permitCategory: excelPermitCat || (excelIsVks ? 'VKS' : undefined),
          });
        });

        const { processed, validCnt, invalidCnt } = applyInitialValidationSelection(rawMapped);
        setWorkers(processed);
        setQueueFilter('all');

        if (invalidCnt > 0) {
          showNotice(
            'info',
            lang === 'ru'
              ? `Импортировано ${processed.length} строк из Excel (${sheetName}): ${validCnt} готовы, ${invalidCnt} содержат ошибки/пропуски.`
              : `Excel'den (${sheetName}) ${processed.length} satır yüklendi: ${validCnt} satır hazır, ${invalidCnt} satırda eksik/hatalı veri var.`
          );
        } else {
          showNotice(
            'success',
            lang === 'ru'
              ? `Импортировано ${processed.length} записей увольнения из Excel (${sheetName}) — все данные корректны!`
              : `Excel (${sheetName}) dosyasından ${processed.length} işten çıkış kaydı yüklendi — tüm veriler geçerli!`
          );
        }
      } catch {
        showNotice(
          'error',
          lang === 'ru' ? 'Ошибка чтения файла Excel.' : 'Excel dosyası okunurken hata oluştu.'
        );
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  const getSampleDismissalRecord = (): GosuslugiDismissalWorkerRecord => ({
    id: 'sample-dis-1',
    selected: true,
    status: 'pending',
    sicil: '482556',
    code: '482556',
    lastName: 'ИБРАГИМОВ',
    firstName: 'РУСТАМ',
    middleName: 'АЛИШЕРОВИЧ',
    birthDate: '14.05.1991',
    gender: 'Мужской',
    hireDate: '10.03.2026',
    dismissalDate: '15.10.2026',
    citizenship: 'Узбекистан',
    passportSeries: 'FA',
    passportNumber: '4829103',
    passportIssueDate: '12.08.2021',
    passportIssuedBy: 'МВД РЕСПУБЛИКИ УЗБЕКИСТАН',
    patentSeries: '72',
    patentNumber: '2600148291',
    patentIssueDate: '01.03.2026',
    blankSeries: 'АА',
    blankNumber: '1948201',
    position: 'Монтажник',
    voluntaryResignation: 'Да',
    patentRegion: patentRegion,
    patentRegionFull: patentRegionFull,
    workAddress: workAddress,
    ufmsDepartment: '',
    isVks: false,
  });

  const handleLoadSample = () => {
    setWorkers([getSampleDismissalRecord()]);
    setQueueFilter('all');
    showNotice(
      'success',
      lang === 'ru'
        ? 'Тестовая запись на увольнение (ИБРАГИМОВ РУСТАМ) загружена!'
        : 'Örnek işten çıkış kaydı (ИБРАГИМОВ РУСТАМ) listeye yüklendi!'
    );
  };

  const canDownloadExcel = user?.role === 'admin' || user?.role === 'hr_specialist';

  const handleExportExcel = () => {
    if (!canDownloadExcel) {
      showPermissionDenied({
        actionLabelTr: 'Gosuslugi Excel İndirme',
        actionLabelRu: 'Выгрузка Excel Госуслуги',
        titleTr: 'Yetkisiz İşlem — Admin veya Personelci Yetkisi Gerekli',
        titleRu: 'Недостаточно прав — Требуется роль Администратора или Кадровика',
        messageTr:
          'Gosuslugi robotları sayfasında Excel indirme işlemi yalnızca Admin ve Personelci (İK Uzmanı) rollerine sahip kullanıcılar tarafından yapılabilir.',
        messageRu:
          'Выгрузка Excel на странице роботов Госуслуг доступна только пользователям с ролью Администратора (Admin) или Кадровика (HR).',
      });
      return;
    }
    const excelDefaults = {
      patentRegion,
      patentRegionFull,
      workAddress,
      ufmsDepartment: ufmsDept,
    };
    if (workers.length === 0) {
      exportGosuslugiDismissalExcel([getSampleDismissalRecord()], undefined, excelDefaults);
      showNotice(
        'info',
        lang === 'ru'
          ? 'Скачан шаблон Excel для увольнений (GosUsluga_uvolneniya).'
          : 'Örnek işten çıkış Excel şablonu indirildi.'
      );
      return;
    }
    exportGosuslugiDismissalExcel(workers, undefined, excelDefaults);
    showNotice(
      'success',
      lang === 'ru' ? 'Список увольнений выгружен в Excel!' : 'İşten çıkış listesi Excel olarak indirildi!'
    );
  };

  const ruDateToIsoInput = (ru?: string): string => {
    const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(String(ru || '').trim());
    if (!m) return '';
    return `${m[3]}-${m[2]}-${m[1]}`;
  };

  const isoInputToRuDate = (iso?: string): string => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
    if (!m) return '';
    return `${m[3]}.${m[2]}.${m[1]}`;
  };

  const handleInlineEventDateChange = (
    id: string,
    field: 'hireDate' | 'dismissalDate',
    isoVal: string
  ) => {
    const ruVal = isoInputToRuDate(isoVal);
    if (!ruVal) return;
    setWorkers((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        const wasValid = validateDismissalWorkerRecord(w, lang === 'ru' ? 'ru' : 'tr', notificationMode).isValid;
        const updated: GosuslugiDismissalWorkerRecord = {
          ...w,
          [field]: ruVal,
          ...(field === 'hireDate' && (!w.contractDate || w.contractDate === w.hireDate)
            ? { contractDate: ruVal }
            : {}),
          dismissalDateSource: 'MANUAL',
        };
        const nowValid = validateDismissalWorkerRecord(updated, lang === 'ru' ? 'ru' : 'tr', notificationMode).isValid;
        return {
          ...updated,
          selected: !nowValid ? false : !wasValid && nowValid ? true : updated.selected,
        };
      })
    );
  };

  const handleUpdateWorkerField = (
    id: string,
    field: keyof GosuslugiDismissalWorkerRecord,
    val: string
  ) => {
    setWorkers((prev) =>
      prev.map((w) => {
        if (w.id !== id) return w;
        const wasValid = validateDismissalWorkerRecord(w, lang === 'ru' ? 'ru' : 'tr', notificationMode).isValid;
        const updated = { ...w, [field]: val };
        const nowValid = validateDismissalWorkerRecord(updated, lang === 'ru' ? 'ru' : 'tr', notificationMode).isValid;
        return {
          ...updated,
          selected: !nowValid ? false : !wasValid && nowValid ? true : updated.selected,
        };
      })
    );
  };

  const handleToggleSelectAll = () => {
    const scopeRows =
      pastedSicilLookup.size > 0
        ? syncedWorkers.filter((w) => matchesSicilLookup(pastedSicilLookup, w.sicil, w.passportNumber))
        : syncedWorkers;
    const validRows = scopeRows.filter((w) => validationMap[w.id]?.isValid && !isWorkerOverdueForMvd(w));
    const skippedOverdue = scopeRows.filter((w) => isWorkerOverdueForMvd(w)).length;
    const allValidSelected = validRows.length > 0 && validRows.every((w) => w.selected);
    const targetIds = new Set(validRows.map((w) => w.id));
    setWorkers((prev) =>
      prev.map((w) => {
        if (isWorkerOverdueForMvd(w)) return { ...w, selected: false };
        if (!targetIds.has(w.id)) {
          return pastedSicilLookup.size > 0 ? { ...w, selected: false } : w;
        }
        return { ...w, selected: !allValidSelected };
      })
    );
    if (!allValidSelected && skippedOverdue > 0) {
      showOverduePenaltyNotice(undefined, skippedOverdue);
    }
  };

  const handleToggleWorker = (id: string) => {
    const target = syncedWorkers.find((w) => w.id === id);
    if (target && !target.selected && isWorkerOverdueForMvd(target)) {
      setWorkers((prev) => prev.map((w) => (w.id === id ? { ...w, selected: false } : w)));
      showOverduePenaltyNotice(target);
      return;
    }
    const v = validationMap[id];
    if (v && !v.isValid) {
      setEditingRowId(id);
      showNotice(
        'error',
        lang === 'ru'
          ? `Строка содержит ошибки (${v.issues.map((i) => i.ru).join('; ')})! Исправьте выделенные поля перед выбором.`
          : `Bu satırda eksik/hatalı veri var (${v.issues.map((i) => i.tr).join('; ')})! İşleme almak için önce hatalı alanları düzeltin.`
      );
      return;
    }
    setWorkers((prev) => prev.map((w) => (w.id === id ? { ...w, selected: !w.selected } : w)));
  };

  const buildPayloadRecords = (list: GosuslugiDismissalWorkerRecord[]) =>
    list.map((w) => ({
      Sicil: w.sicil,
      Код: w.code || w.sicil,
      Фамилия: normalizeNameRequiredToDot(w.lastName),
      Имя: normalizeNameRequiredToDot(w.firstName),
      Отчество: normalizeOptionalPatronymic(w.middleName),
      ДатаРождения: w.birthDate,
      Пол: w.gender,
      ДатаПриема: w.hireDate,
      ДатаУволь: w.dismissalDate,
      ТекущееГражданство: w.citizenship,
      СерияПаспорта: w.passportSeries,
      НомерПаспорта: w.passportNumber,
      ДатаВыдачи: w.passportIssueDate,
      ПаспортКемВыдан: w.passportIssuedBy,
      Серия: w.patentSeries,
      Номер: w.patentNumber,
      ДатаВыдачиВКС: w.patentIssueDate,
      ДатаОкончанияВКС: w.patentExpiryDate || '',
      СерийныйНомер1: w.blankSeries,
      СерийныйНомер2: w.blankNumber,
      ТипДокумента: inferWorkerDocumentType(w),
      КатегорияРазрешения: w.permitCategory || '',
      Должность: w.position,
      УвПоСобствЖел: w.voluntaryResignation || defaultVoluntary,
      РегионПатента: (w.patentRegion || '').trim() || patentRegion,
      РегионПатентаПолный: (w.patentRegionFull || '').trim() || patentRegionFull,
      АдресРаботы: (w.workAddress || '').trim() || workAddress,
      ПодразделениеМВД: (w.ufmsDepartment || '').trim() || (ufmsDept || '').trim(),
      isVks: Boolean(w.isVks),
    }));

  const handleStartRobot = async (limit: number = 0, singleWorker?: GosuslugiDismissalWorkerRecord) => {
    if (user?.role === 'viewer') {
      showPermissionDenied({
        actionLabelTr: isHiring ? 'Gosuslugi İşe Alım Robotu Çalıştırma' : 'Gosuslugi İşten Çıkış Robotu Çalıştırma',
        actionLabelRu: isHiring ? 'Запуск робота приема на работу Госуслуги' : 'Запуск робота увольнений Госуслуги',
      });
      return;
    }
    if (singleWorker) {
      if (isWorkerOverdueForMvd(singleWorker)) {
        showOverduePenaltyNotice(singleWorker);
        return;
      }
      const singleVal = validationMap[singleWorker.id];
      if (singleVal && !singleVal.isValid) {
        setEditingRowId(singleWorker.id);
        showNotice(
          'error',
          lang === 'ru'
            ? `Невозможно запустить: строка содержит ошибки (${singleVal.issues.map((i) => i.ru).join('; ')})!`
            : `Başlatılamaz: bu satırda hatalı/eksik veri var (${singleVal.issues.map((i) => i.tr).join('; ')})!`
        );
        return;
      }
    }

    const targetWorkers = singleWorker
      ? [singleWorker]
      : syncedWorkers.filter((w) => w.selected && validationMap[w.id]?.isValid && !isWorkerOverdueForMvd(w));

    if (targetWorkers.length === 0) {
      showNotice(
        'error',
        lang === 'ru'
          ? `Выберите хотя бы одного сотрудника без ошибок для отправки уведомления о ${isHiring ? 'приеме на работу' : 'увольнении'}!`
          : `${isHiring ? 'İşe alım' : 'İşten çıkış'} bildirimi göndermek için hatasız en az bir personel seçin!`
      );
      return;
    }

    setIsStartingRobot(true);
    try {
      const payloadRecords = buildPayloadRecords(targetWorkers);
      const res = await fetch(`${activeBridgeUrl}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: notificationMode,
          limit: limit > 0 ? limit : payloadRecords.length,
          sheet: 'Sheet1',
          records: payloadRecords,
          config: {
            EXPECTED_COMPANY_NAME: expectedCompanyName.trim() || 'ООО "ПОНДЕРА-ИНДУСТРИ"',
            PATENT_REGION: patentRegion,
            PATENT_REGION_FULL: patentRegionFull,
            WORK_ADDRESS: workAddress,
            UFMS_DEPARTMENT: ufmsDept,
            OKVED_CODE: okvedCode,
            OKVED_TEXT: okvedText,
            DELETE_OLD_DRAFTS: deleteOldDrafts,
            MAX_SCREEN_WAIT_SEC: maxScreenWaitSec,
          },
        }),
      });

      if (res.ok) {
        showNotice(
          'success',
          lang === 'ru'
            ? `Робот Госуслуги (${isHiring ? 'Прием на работу' : 'Увольнение'} / 600585/1) запущен для ${payloadRecords.length} чел.!`
            : `Gosuslugi ${isHiring ? 'İşe Alım' : 'İşten Çıkış'} Robotu (600585/1) ${payloadRecords.length} kişi için başlatıldı!`
        );
      } else {
        const err = await res.json().catch(() => ({}));
        showNotice('error', err.error || 'Robot başlatılamadı.');
      }
    } catch {
      onShowAgentGuide();
      showNotice(
        'error',
        lang === 'ru'
          ? 'Не удалось подключиться к локальному RPA мосту (порт 8088)!'
          : 'Yerel RPA Köprüsüne (Port 8088) bağlanılamadı!'
      );
    } finally {
      setIsStartingRobot(false);
    }
  };

  const handleCheckStatuses = async (
    captureScreenshots: boolean,
    singleWorker?: GosuslugiDismissalWorkerRecord,
    serverRecordsOverride?: any[]
  ) => {
    if (bridgeStatus.status !== 'online') {
      onShowAgentGuide();
      showNotice(
        'error',
        lang === 'ru'
          ? 'Локальный RPA агент (порт 8088) не запущен!'
          : 'Yerel RPA Ajanı (Port 8088) kapalı!'
      );
      return;
    }

    let checkRecords: any[] = [];
    if (Array.isArray(serverRecordsOverride) && serverRecordsOverride.length > 0) {
      checkRecords = serverRecordsOverride.map((r) => ({
        sicil: String(r.sicil_no || r.sicil || '').trim(),
        sicil_no: String(r.sicil_no || r.sicil || '').trim(),
        worker_name: String(r.worker_name || '').trim(),
        application_no: String(r.application_no || '').trim(),
        notification_type: notificationMode,
        period_code: String(r.period_code || '').trim(),
        gosuslugi_status: String(r.gosuslugi_status || 'Заявление зарегистрировано').trim(),
        pdf_filename: String(r.pdf_filename || '').trim(),
        status_pdf_filename: String(r.status_pdf_filename || '').trim(),
        submitted_at: String(r.submitted_at || '').trim(),
      }));
    } else if (singleWorker) {
      checkRecords = [
        {
          sicil: singleWorker.sicil,
          sicil_no: singleWorker.sicil,
          worker_name: `${singleWorker.lastName && singleWorker.lastName !== '.' ? singleWorker.lastName : ''} ${singleWorker.firstName}`.trim(),
          application_no: singleWorker.applicationNo || '',
          notification_type: notificationMode,
          period_code: isHiring ? singleWorker.hireDate || '' : singleWorker.dismissalDate || '',
          gosuslugi_status: singleWorker.gosuslugiStatus || 'Заявление зарегистрировано',
          pdf_filename: singleWorker.pdfFilename || '',
          status_pdf_filename: singleWorker.statusPdfFilename || '',
          submitted_at: singleWorker.submittedAt || '',
          company_name: String((singleWorker as any).orgName || expectedCompanyName || '').trim(),
        },
      ];
    } else {
      const fromTable = syncedWorkers.filter(
        (w) => Boolean(w.applicationNo) || w.status === 'success' || w.alreadyNotified
      );
      const seen = new Set<string>();
      for (const w of fromTable) {
        const key = `${w.sicil}|${isHiring ? w.hireDate || '' : w.dismissalDate || ''}`;
        seen.add(key);
        checkRecords.push({
          sicil: w.sicil,
          sicil_no: w.sicil,
          worker_name: `${w.lastName && w.lastName !== '.' ? w.lastName : ''} ${w.firstName}`.trim(),
          application_no: w.applicationNo || '',
          notification_type: notificationMode,
          period_code: isHiring ? w.hireDate || '' : w.dismissalDate || '',
          gosuslugi_status: w.gosuslugiStatus || 'Заявление зарегистрировано',
          pdf_filename: w.pdfFilename || '',
          status_pdf_filename: w.statusPdfFilename || '',
          submitted_at: w.submittedAt || '',
          company_name: String((w as any).orgName || expectedCompanyName || '').trim(),
        });
      }
      for (const r of serverSubmittedList) {
        const sic = String(r.sicil_no || r.sicil || '').trim();
        const per = String(r.period_code || '').trim();
        const key = `${sic}|${per}`;
        if (!sic || seen.has(key)) continue;
        seen.add(key);
        checkRecords.push({
          sicil: sic,
          sicil_no: sic,
          worker_name: String(r.worker_name || '').trim(),
          application_no: String(r.application_no || '').trim(),
          notification_type: notificationMode,
          period_code: per,
          gosuslugi_status: String(r.gosuslugi_status || 'Заявление зарегистрировано').trim(),
          pdf_filename: String(r.pdf_filename || '').trim(),
          status_pdf_filename: String(r.status_pdf_filename || '').trim(),
          submitted_at: String(r.submitted_at || '').trim(),
          company_name: String(r.company_name || r.org_name || expectedCompanyName || '').trim(),
        });
      }
    }

    if (checkRecords.length === 0) {
      showNotice(
        'info',
        lang === 'ru'
          ? 'Нет отправленных заявлений для проверки статуса.'
          : 'Statüsü sorgulanacak gönderilmiş başvuru bulunamadı.'
      );
      return;
    }
    setIsCheckingStatus(true);
    try {
      const isSingleMode = Boolean(singleWorker) || (Array.isArray(serverRecordsOverride) && serverRecordsOverride.length === 1);
      const res = await fetch(`${activeBridgeUrl}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: captureScreenshots || isSingleMode ? 'check_status_single' : 'check_status_fast',
          search_scope: 'all_from_start',
          capture_screenshots: captureScreenshots,
          skip_central_merge: true,
          records: checkRecords,
        }),
      });
      if (res.ok) {
        showNotice(
          'success',
          lang === 'ru'
            ? `Запущена проверка статусов и PDF для ${checkRecords.length} заявл.!`
            : `${checkRecords.length} başvuru için statü ve PDF sorgulaması başlatıldı!`
        );
      } else {
        const err = await res.json().catch(() => ({}));
        showNotice('error', err.error || 'Statü sorgulaması başlatılamadı.');
      }
    } catch {
      onShowAgentGuide();
      showNotice(
        'error',
        lang === 'ru'
          ? 'Ошибка связи с RPA мостом (порт 8088).'
          : 'RPA Köprüsü (8088) bağlantı hatası.'
      );
    } finally {
      setIsCheckingStatus(false);
    }
  };

  const handleDownloadServerPdfZip = async (pdfType: 'receipt' | 'status') => {
    const srvFiles = serverSubmittedList
      .map((r) => String(pdfType === 'status' ? r.status_pdf_filename || '' : r.pdf_filename || '').trim())
      .filter(Boolean);
    const workerFiles = syncedWorkers
      .filter((w) => w.alreadyNotified || w.status === 'success' || Boolean(w.applicationNo))
      .map((w) => String(pdfType === 'status' ? w.statusPdfFilename || '' : w.pdfFilename || '').trim())
      .filter(Boolean);
    const filenames = Array.from(new Set([...srvFiles, ...workerFiles]));

    const srvApps = serverSubmittedList
      .map((r) => String(r.application_no || '').trim())
      .filter(Boolean);
    const workerApps = syncedWorkers
      .filter((w) => w.alreadyNotified || w.status === 'success' || Boolean(w.applicationNo))
      .map((w) => String(w.applicationNo || '').trim())
      .filter(Boolean);
    const appNos = Array.from(new Set([...srvApps, ...workerApps]));
    if (filenames.length === 0 && appNos.length === 0) {
      showNotice(
        'info',
        lang === 'ru'
          ? 'На сервере пока нет загруженных PDF для скачивания.'
          : 'Sunucuda indirilecek PDF henüz bulunmuyor.'
      );
      return;
    }
    setIsDownloadingZip(true);
    try {
      const res = await fetch('/api/gosuslugi/pdf/zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: pdfType,
          notification_type: notificationMode,
          filenames,
          appNos,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showNotice('error', err?.message || 'PDF ZIP indirilemedi.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const dateTag = new Date().toISOString().slice(0, 10);
      a.download = `Pondera_${isHiring ? 'Hiring' : 'Dismissal'}_${pdfType === 'status' ? 'A4_Status' : 'Receipts'}_${dateTag}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      showNotice(
        'success',
        lang === 'ru' ? 'ZIP-архив PDF скачан!' : 'PDF ZIP arşivi indirildi!'
      );
    } catch {
      showNotice('error', 'PDF ZIP indirme hatası.');
    } finally {
      setIsDownloadingZip(false);
    }
  };

  const handleExportServerSubmissionsExcel = () => {
    if (serverSubmittedList.length === 0) return;
    const rows = serverSubmittedList.map((r, idx) => ({
      '№': idx + 1,
      'Сиджил': r.sicil_no || '',
      'ФИО': r.worker_name || '',
      'Гражданство': r.citizenship || '',
      'Тип': isHiring ? 'Приём на работу' : 'Увольнение',
      'Дата события': r.period_code || '',
      'Заявка №': r.application_no || '',
      'Статус Госуслуг': r.gosuslugi_status || '',
      'Детали / Причина отказа': r.status_detail || '',
      'PDF квитанция': r.pdf_filename || '',
      'A4 Статус PDF': r.status_pdf_filename || '',
      'Отправлено': r.submitted_at || '',
      'Проверено': r.checked_at || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, isHiring ? 'Прием_Отправленные' : 'Увольнение_Отправленные');
    XLSX.writeFile(
      wb,
      `Pondera_Gosuslugi_${isHiring ? 'Hiring' : 'Dismissal'}_Server_${new Date().toISOString().slice(0, 10)}.xlsx`
    );
  };

  const handleStopRobot = async () => {
    if (isStoppingRobot) return;
    setIsStoppingRobot(true);
    try {
      await fetch(`${activeBridgeUrl}/stop`, { method: 'POST' });
      showNotice(
        'info',
        lang === 'ru' ? 'Робот остановлен пользователем.' : 'Robot kullanıcı tarafından durduruldu.'
      );
    } catch {
      // ignore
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
      // ignore
    } finally {
      setIsTogglingPause(false);
    }
  };

  const validWorkersCount = syncedWorkers.filter(
    (w) => validationMap[w.id]?.isValid && !w.alreadyNotified
  ).length;
  const invalidWorkersCount = syncedWorkers.filter(
    (w) => !validationMap[w.id]?.isValid && !w.alreadyNotified
  ).length;
  const alreadyNotifiedCount = syncedWorkers.filter((w) => w.alreadyNotified).length;
  const unnotifiedCount = syncedWorkers.length - alreadyNotifiedCount;
  const selectedValidCount = syncedWorkers.filter(
    (w) => w.selected && validationMap[w.id]?.isValid
  ).length;
  const sentCount = syncedWorkers.filter((w) => w.status === 'success').length;

  const periodCounts = useMemo(() => {
    if (allDbPool.length === 0) return null;
    return {
      '1d': allDbPool.filter((w) => isWorkerWithinPeriod(w, '1d', dbReferenceDateTs)).length,
      '3d': allDbPool.filter((w) => isWorkerWithinPeriod(w, '3d', dbReferenceDateTs)).length,
      '7d': allDbPool.filter((w) => isWorkerWithinPeriod(w, '7d', dbReferenceDateTs)).length,
      '30d': allDbPool.filter((w) => isWorkerWithinPeriod(w, '30d', dbReferenceDateTs)).length,
      all: allDbPool.length,
    };
  }, [allDbPool, dbReferenceDateTs]);

  const overdueUnsentCount = syncedWorkers.filter((w) => isWorkerOverdueForMvd(w)).length;

  const filteredWorkers = syncedWorkers.filter((w) => {
    const v = validationMap[w.id];
    const overdue = isWorkerOverdueForMvd(w);
    if (queueFilter === 'ready' && (!v?.isValid || w.alreadyNotified || overdue)) return false;
    if (queueFilter === 'invalid' && (v?.isValid || w.alreadyNotified)) return false;
    if (queueFilter === 'unnotified' && w.alreadyNotified) return false;
    if (queueFilter === 'notified' && !w.alreadyNotified) return false;
    if (queueFilter === 'sent' && w.status !== 'success') return false;

    if (
      overdue &&
      !showOverdue &&
      !searchQuery.trim() &&
      pastedSicilLookup.size === 0 &&
      queueFilter !== 'notified' &&
      queueFilter !== 'sent'
    ) {
      return false;
    }

    if (pastedSicilLookup.size > 0 && !matchesSicilLookup(pastedSicilLookup, w.sicil, w.passportNumber)) {
      return false;
    }

    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      w.sicil.toLowerCase().includes(q) ||
      w.lastName.toLowerCase().includes(q) ||
      w.firstName.toLowerCase().includes(q) ||
      w.passportNumber.toLowerCase().includes(q) ||
      w.patentNumber.toLowerCase().includes(q) ||
      w.citizenship.toLowerCase().includes(q) ||
      (w.notificationInfo && w.notificationInfo.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-4">
      {/* Top Action & Configuration Bar (Connected directly to the top Tab Bar) */}
      <div className="p-4 sm:p-5 bg-white dark:bg-[#111F38] rounded-b-2xl border border-t-0 border-slate-200/90 dark:border-slate-800 shadow-xs space-y-3.5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Load Dismissed from DB */}
            <button
              onClick={() => handleLoadFromDatabase()}
              disabled={isLoadingDb}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-100/85 hover:bg-rose-200/80 dark:bg-rose-500/20 dark:hover:bg-rose-500/30 text-rose-950 dark:text-rose-100 text-xs font-bold shadow-2xs transition-all cursor-pointer disabled:opacity-50"
            >
              {isLoadingDb ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-700 dark:text-rose-300" />
              ) : (
                <Database className="w-3.5 h-3.5 text-rose-700 dark:text-rose-300" />
              )}
              <span>
                {isHiring
                  ? lang === 'ru'
                    ? 'Загрузить принятых (1С ЗУП)'
                    : "DB'den İşe Alınanları Yükle (1C ZUP)"
                  : lang === 'ru'
                    ? 'Загрузить уволенных (1С ЗУП)'
                    : "DB'den İşten Çıkanları Yükle (1C ZUP)"}
              </span>
            </button>

            {/* Upload Excel */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              onClick={() => {
                if (user?.role === 'viewer') {
                  showPermissionDenied({
                    actionLabelTr: isHiring ? 'İşe Alım Excel Yükleme' : 'İşten Çıkış Excel Yükleme',
                    actionLabelRu: isHiring ? 'Загрузка Excel приема' : 'Загрузка Excel увольнений',
                  });
                  return;
                }
                fileInputRef.current?.click();
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold transition-all cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {isHiring
                  ? lang === 'ru'
                    ? 'Импорт Excel (GosUsluga / Прием)'
                    : 'Excel Yükle (İşe Alım)'
                  : lang === 'ru'
                    ? 'Импорт Excel (Увольнения)'
                    : 'Excel Yükle (Çıkış)'}
              </span>
            </button>

            {/* Export Excel (Admin & Personelci only) */}
            {canDownloadExcel && (
              <button
                onClick={handleExportExcel}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-bold transition-all cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{lang === 'ru' ? 'Экспорт / Шаблон Excel' : 'Excel İndir / Şablon'}</span>
              </button>
            )}

            {/* Sample Record */}
            <button
              onClick={handleLoadSample}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 text-xs font-bold transition-all cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{lang === 'ru' ? 'Тестовая запись' : 'Örnek Kayıt'}</span>
            </button>

            {/* Toggle Config Panel */}
            <button
              onClick={() => setShowConfigPanel(!showConfigPanel)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${showConfigPanel
                ? 'bg-teal-600 text-white border-teal-600'
                : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>
                {lang === 'ru' ? 'Параметры МВД / Регион' : 'MVD / Bölge Ayarları'}
              </span>
            </button>
          </div>

          {/* Right: Start / Stop Robot Controls */}
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenChrome}
              disabled={isLaunchingChrome}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-50 hover:bg-cyan-100 dark:bg-cyan-950/60 dark:hover:bg-cyan-900/70 text-cyan-800 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800 text-xs font-bold transition-all cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang === 'ru' ? '1. Открыть Chrome (9222)' : '1. Chrome Aç (9222)'}</span>
            </button>

            {bridgeStatus.running ? (
              <>
                <button
                  onClick={handleTogglePauseRobot}
                  disabled={isTogglingPause || isStoppingRobot}
                  className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-white text-xs font-extrabold shadow-md transition-all cursor-pointer active:scale-95 disabled:opacity-60 ${bridgeStatus.paused || bridgeStatus.waiting_for_manual
                    ? 'bg-emerald-600 hover:bg-emerald-500 animate-pulse'
                    : 'bg-amber-500 hover:bg-amber-600'
                    }`}
                >
                  {isTogglingPause ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : bridgeStatus.paused || bridgeStatus.waiting_for_manual ? (
                    <Play className="w-3.5 h-3.5 fill-white" />
                  ) : (
                    <Pause className="w-3.5 h-3.5 fill-white" />
                  )}
                  <span>
                    {bridgeStatus.paused || bridgeStatus.waiting_for_manual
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
                  className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-extrabold shadow-md transition-all cursor-pointer active:scale-95 ${isStoppingRobot
                    ? 'bg-rose-800 ring-2 ring-rose-400 cursor-wait'
                    : 'bg-rose-600 hover:bg-rose-700'
                    }`}
                >
                  {isStoppingRobot ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Square className="w-3.5 h-3.5 fill-white" />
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
                <button
                  onClick={() => handleCheckStatuses(false)}
                  disabled={
                    isCheckingStatus ||
                    bridgeStatus.running ||
                    (sentCount === 0 && alreadyNotifiedCount === 0 && serverSubmittedList.length === 0)
                  }
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 text-xs font-bold transition-all cursor-pointer disabled:opacity-45"
                  title={
                    lang === 'ru'
                      ? 'Проверить актуальные статусы на Госуслугах и скачать недостающие PDF'
                      : 'Gosuslugi üzerinden güncel statüleri sorgula ve eksik PDF dosyalarını indir'
                  }
                >
                  {isCheckingStatus ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span>{lang === 'ru' ? 'Статусы' : 'Statü Sorgula'}</span>
                </button>
                <button
                  onClick={() => handleCheckStatuses(true)}
                  disabled={
                    isCheckingStatus ||
                    bridgeStatus.running ||
                    (sentCount === 0 && alreadyNotifiedCount === 0 && serverSubmittedList.length === 0)
                  }
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-50 hover:bg-violet-100 dark:bg-violet-950/60 dark:hover:bg-violet-900/70 text-violet-800 dark:text-violet-200 border border-violet-200 dark:border-violet-800 text-xs font-bold transition-all cursor-pointer disabled:opacity-45"
                  title={
                    lang === 'ru'
                      ? 'Проверить статусы + скачать PDF квитанции и скриншот статуса A4 на сервер'
                      : 'Statü sorgula + PDF dekont ve A4 durum ekran görüntüsünü sunucuya kaydet'
                  }
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{lang === 'ru' ? 'Статусы + PDF/A4' : 'Statü + PDF/A4'}</span>
                </button>
                <button
                  onClick={() => handleStartRobot(0)}
                  disabled={isStartingRobot || selectedValidCount === 0}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-extrabold shadow-md transition-all cursor-pointer disabled:opacity-50"
                >
                  {isStartingRobot ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {lang === 'ru'
                      ? `2. Запустить робот (${selectedValidCount} чел.)`
                      : `2. Robotu Başlat (${selectedValidCount} Kişi)`}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Exit Date Period Selector Bar (Son 1 Gün, Son 3 Gün, Son 1 Hafta, Son 1 Ay, Tümü) */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-rose-50/60 dark:bg-rose-950/25 border border-rose-200/70 dark:border-rose-900/50">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-rose-800 dark:text-rose-300">
              <Calendar className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              {isHiring
                ? lang === 'ru'
                  ? 'Период приема на работу (БД):'
                  : 'İşe Giriş Tarihi Periyodu (DB):'
                : lang === 'ru'
                  ? 'Период увольнения (БД):'
                  : 'Çıkış Tarihi Periyodu (DB):'}
            </span>
            {(
              [
                { id: '1d', tr: 'Son 1 Gün', ru: 'За 1 день' },
                { id: '3d', tr: 'Son 3 Gün', ru: 'За 3 дня' },
                { id: '7d', tr: 'Son 1 Hafta', ru: 'За 1 неделю' },
                { id: '30d', tr: 'Son 1 Ay', ru: 'За 1 месяц' },
                { id: 'all', tr: 'Tümü (2026)', ru: 'Все (2026)' },
              ] as Array<{ id: DismissalPeriodFilter; tr: string; ru: string }>
            ).map((p) => {
              const isActive = exitPeriod === p.id;
              const cnt = periodCounts ? periodCounts[p.id] : null;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    if (allDbPool.length === 0) {
                      handleLoadFromDatabase(p.id);
                    } else {
                      handleSelectPeriod(p.id);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${isActive
                    ? 'bg-rose-600 text-white shadow-2xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-rose-200/80 dark:border-slate-700 hover:bg-rose-100/60 dark:hover:bg-slate-800'
                    }`}
                >
                  <span>{lang === 'ru' ? p.ru : p.tr}</span>
                  {cnt !== null && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] ${isActive
                        ? 'bg-rose-800/80 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                    >
                      {cnt}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[11px] font-medium text-slate-500 dark:text-slate-400">
            {zupMetaInfo && zupMetaInfo.excludedTransfersCount > 0 && (
              <span
                className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold"
                title={
                  lang === 'ru'
                    ? 'Межобъектные переводы / активные сотрудники в 1С ЗУП исключены из увольнений'
                    : 'Şantiyeler arası transfer veya 1C ZUP aktif kaydı olanlar çıkış listesinden hariç tutuldu'
                }
              >
                {lang === 'ru'
                  ? `Переводы исключены: ${zupMetaInfo.excludedTransfersCount}`
                  : `Transfer Hariç: ${zupMetaInfo.excludedTransfersCount}`}
              </span>
            )}
            <span>
              {zupMetaInfo?.zupFullTimestamp
                ? lang === 'ru'
                  ? `1С ЗУП: ${zupMetaInfo.zupFullTimestamp} • Док. eBA: ${zupMetaInfo.ebaFullTimestamp}`
                  : `1C ZUP Baz: ${zupMetaInfo.zupFullTimestamp} • eBA Evrak: ${zupMetaInfo.ebaFullTimestamp}`
                : lang === 'ru'
                  ? `Актуальность 1С ЗУП: ${dbReferenceDateLabel}`
                  : `1C ZUP Baz Tarihi: ${dbReferenceDateLabel}`}
            </span>
          </div>
        </div>

        {/* Fatal Stop / Company Guard Alert Banner */}
        {bridgeStatus.fatal_error && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border-2 border-rose-400 dark:border-rose-700 text-rose-900 dark:text-rose-100 flex items-start gap-2.5 text-xs">
            <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-rose-800 dark:text-rose-200 mb-0.5">
                {lang === 'ru'
                  ? 'Остановка безопасности робота Госуслуг'
                  : 'Gosuslugi Robot Güvenlik Durdurması'}
              </div>
              <div className="font-medium leading-relaxed">{bridgeStatus.fatal_error}</div>
            </div>
          </div>
        )}

        {/* Collapsible Dismissal Form Settings (Powerise 600585/1 Parameters) */}
        {showConfigPanel && (
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs animate-in fade-in duration-150">
            <div className="md:col-span-3">
              <label className="block font-bold text-emerald-700 dark:text-emerald-400 mb-1 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                {lang === 'ru'
                  ? 'Ожидаемая организация в Госуслугах (Проверка шапки и экрана «Верно»)'
                  : 'Beklenen Resmi Şirket (Gosuslugi Üst Bilgi ve «Верно» Ekran Kontrolü)'}
              </label>
              <input
                type="text"
                value={expectedCompanyName}
                onChange={(e) => setExpectedCompanyName(e.target.value)}
                placeholder='ООО "ПОНДЕРА-ИНДУСТРИ"'
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-slate-900 dark:text-white font-semibold"
              />
            </div>
            <div className="md:col-span-3 flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-800/60 text-[11px] text-indigo-900 dark:text-indigo-200">
              <span>
                {lang === 'ru'
                  ? '💡 ОКВЭД — общий для компании. Подразделение МВД: для сотрудников ВКС (подтвержденных по списку ВКС / 1С ЗУП) автоматически ставится Москва («Изменить»), для остальных поле пустое — Госуслуги отправляют в МВД по адресу работы без нажатия «Изменить».'
                  : '💡 OKVED şirket genelidir. MVD Birimi: VKS çalışanlarında (VKS listesi / 1C ZUP teyitli) otomatik Moskova MVD seçilir («Изменить»); diğer çalışanlarda boş bırakılır ve robot «Изменить» yapmadan Gosuslugi\'nin çalışma adresine göre çıkardığı MVD ile ilerler.'}
              </span>
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ru' ? 'Регион патента по умолч. (кратко)' : 'Varsayılan Patent Bölgesi (Kısa)'}
              </label>
              <input
                type="text"
                value={patentRegion}
                onChange={(e) => setPatentRegion(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-medium"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ru' ? 'Регион патента по умолч. (полное)' : 'Varsayılan Patent Bölgesi (Tam Adı)'}
              </label>
              <input
                type="text"
                value={patentRegionFull}
                onChange={(e) => setPatentRegionFull(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-medium"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ru' ? 'Код ОКВЭД (Общий)' : 'OKVED Kodu (Genel)'}
              </label>
              <input
                type="text"
                value={okvedCode}
                onChange={(e) => setOkvedCode(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div className="md:col-span-3">
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ru' ? 'Текст поиска ОКВЭД (OKVED_TEXT — Общий)' : 'OKVED Arama Metni (OKVED_TEXT — Genel)'}
              </label>
              <input
                type="text"
                value={okvedText}
                onChange={(e) => setOkvedText(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-medium"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ru' ? 'Адрес места работы по умолч. (WORK_ADDRESS)' : 'Varsayılan Çalışma Adresi (WORK_ADDRESS)'}
              </label>
              <input
                type="text"
                value={workAddress}
                onChange={(e) => setWorkAddress(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-medium"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ru'
                  ? 'МВД по умолч. для не-ВКС (пусто = Авто)'
                  : 'VKS Dışı Varsayılan MVD (Boş = Oto / Изменить yok)'}
              </label>
              <input
                type="text"
                value={ufmsDept}
                onChange={(e) => setUfmsDept(e.target.value)}
                placeholder={lang === 'ru' ? 'Пусто = авто по адресу работы' : 'Boş = adrese göre otomatik (Изменить yok)'}
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-medium"
              />
            </div>
            <div className="md:col-span-2 flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div>
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  {lang === 'ru'
                    ? 'Автоудаление старых черновиков Госуслуг (как в ВКС)'
                    : 'Eski Gosuslugi Taslaklarını Otomatik Sil (VKS Gibi)'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'ru'
                    ? 'Если черновиков много и кнопка «Начать заново / Создать заявление» неактивна, робот удаляет самые старые черновики снизу списка.'
                    : 'Taslak sayısı fazlaysa ve «Yeni Başvuru (Начать заново)» butonu aktif değilse en alttaki eski taslakları otomatik siler.'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={deleteOldDrafts}
                onChange={(e) => setDeleteOldDrafts(e.target.checked)}
                className="w-4 h-4 accent-teal-600 rounded cursor-pointer shrink-0"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'ru'
                  ? 'Ожидание медленного экрана (сек)'
                  : 'Yavaş Ekran Bekleme Süresi (sn)'}
              </label>
              <input
                type="number"
                min={60}
                max={300}
                step={15}
                value={maxScreenWaitSec}
                onChange={(e) => setMaxScreenWaitSec(Math.max(60, Number(e.target.value) || 120))}
                className="w-full px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
              />
            </div>
          </div>
        )}

        {/* Filter Pills & Search (Light & Dark Mode Harmonized) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-[11px] font-bold gap-1 flex-wrap">
            <button
              onClick={() => setQueueFilter('all')}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${queueFilter === 'all'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
            >
              {lang === 'ru' ? 'Все' : 'Tümü'} ({syncedWorkers.length})
            </button>
            <button
              onClick={() => setQueueFilter('unnotified')}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 ${queueFilter === 'unnotified'
                ? 'bg-amber-600 text-white shadow-2xs'
                : 'text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                }`}
            >
              <span>
                {lang === 'ru' ? 'Не поданные' : 'Bildirimi Bekleyen'} ({unnotifiedCount})
              </span>
            </button>
            <button
              onClick={() => setQueueFilter('ready')}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 ${queueFilter === 'ready'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {lang === 'ru' ? 'Готовы к отправке' : 'Gönderime Hazır'} ({validWorkersCount})
              </span>
            </button>
            <button
              onClick={() => setQueueFilter('notified')}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 ${queueFilter === 'notified'
                ? 'bg-indigo-600 text-white shadow-2xs'
                : alreadyNotifiedCount > 0
                  ? 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {lang === 'ru' ? 'Уже подано (МВД/ФНС)' : 'Daha Önce Bildirilenler'} ({alreadyNotifiedCount})
              </span>
            </button>
            <button
              onClick={() => setQueueFilter('invalid')}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 ${queueFilter === 'invalid'
                ? 'bg-rose-600 text-white shadow-2xs'
                : invalidWorkersCount > 0
                  ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>
                {lang === 'ru' ? 'С ошибками (Блок)' : 'Eksik / Hatalı (Bloke)'} ({invalidWorkersCount})
              </span>
            </button>
            <button
              onClick={() => setQueueFilter('sent')}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${queueFilter === 'sent'
                ? 'bg-teal-600 text-white shadow-2xs'
                : 'text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40'
                }`}
            >
              {lang === 'ru' ? 'Отправлено сейчас' : 'Şimdi Gönderilen'} ({sentCount})
            </button>
            {overdueUnsentCount > 0 && (
              <button
                type="button"
                onClick={() => setShowOverdue((v) => !v)}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 border ${showOverdue
                  ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                  : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-100'
                  }`}
                title={
                  lang === 'ru'
                    ? 'Скрыты по умолчанию, чтобы избежать штрафа МВД за просрочку (>3 раб. дн.)'
                    : 'MVD geç bildirim cezasını önlemek için varsayılan olarak gizlidir (>3 iş günü)'
                }
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  {showOverdue
                    ? lang === 'ru'
                      ? `Скрыть просроченные (${overdueUnsentCount})`
                      : `Eski Kayıtları Gizle (${overdueUnsentCount})`
                    : lang === 'ru'
                      ? `Показать просроченные (${overdueUnsentCount})`
                      : `Eski Kayıtları Göster (${overdueUnsentCount})`}
                </span>
              </button>
            )}

            {/* Sub-Tab Switcher: Candidate Queue vs Central Server Submitted Archive */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/90 dark:bg-slate-800/80 p-0.5 ml-1">
              <button
                type="button"
                onClick={() => setActiveSubTab('candidates')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition cursor-pointer ${
                  activeSubTab === 'candidates'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                <span>
                  {isHiring
                    ? lang === 'ru' ? 'Кандидаты (Приём)' : 'İşe Alım Adayları'
                    : lang === 'ru' ? 'Кандидаты (Увольн.)' : 'İşten Çıkış Adayları'}
                </span>
                <span className="px-1.5 py-0.2 rounded-full bg-slate-200/80 dark:bg-slate-700 text-[10px]">
                  {filteredWorkers.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveSubTab('submitted')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs transition cursor-pointer ${
                  activeSubTab === 'submitted'
                    ? 'bg-indigo-600 text-white shadow-2xs'
                    : 'text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50/80 dark:hover:bg-indigo-950/40'
                }`}
              >
                <Database className="w-3.5 h-3.5" />
                <span>
                  {isHiring
                    ? lang === 'ru' ? 'Отправленные (Сервер)' : 'Gönderilmiş Bildirimler'
                    : lang === 'ru' ? 'Отправленные (Сервер)' : 'Gönderilmiş Bildirimler'}
                </span>
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                    activeSubTab === 'submitted'
                      ? 'bg-white/20 text-white'
                      : 'bg-indigo-600 text-white'
                  }`}
                >
                  {serverSubmittedList.length}
                </span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {(queueFilter === 'notified' || alreadyNotifiedCount > 0 || serverSubmittedList.length > 0) && (
              <>
                <button
                  type="button"
                  onClick={() => handleDownloadServerPdfZip('receipt')}
                  disabled={isDownloadingZip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/70 dark:hover:bg-blue-900/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-bold cursor-pointer disabled:opacity-45 shadow-2xs"
                  title={
                    lang === 'ru'
                      ? 'Скачать все PDF квитанции отправленных заявлений (ZIP)'
                      : 'Daha önce gönderilenlerin dekont PDF dosyalarını indir (ZIP)'
                  }
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{lang === 'ru' ? 'Скачать PDF' : 'PDF İndir'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadServerPdfZip('status')}
                  disabled={isDownloadingZip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-50 hover:bg-violet-100 dark:bg-violet-950/70 dark:hover:bg-violet-900/70 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800 text-xs font-bold cursor-pointer disabled:opacity-45 shadow-2xs"
                  title={
                    lang === 'ru'
                      ? 'Скачать все A4 Статус PDF отправленных заявлений (ZIP)'
                      : 'Daha önce gönderilenlerin A4 Statü PDF dosyalarını indir (ZIP)'
                  }
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{lang === 'ru' ? 'Скачать Статус PDF' : 'Statü PDF İndir'}</span>
                </button>
              </>
            )}
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'ru'
                    ? 'Поиск по ФИО, Таб. №, Паспорту...'
                    : 'Ad, Sicil, Pasaport ara...'
                }
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <SicilPasteButton
              activeSicils={pastedSicils}
              onApply={(list) => {
                handleApplyPastedSicils(list);
              }}
              onClear={() => setPastedSicils([])}
              lang={lang}
              compact
            />
            {workers.length > 0 && (
              <button
                onClick={() => setWorkers([])}
                className="p-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 hover:bg-rose-100 border border-rose-200 dark:border-rose-800/60 cursor-pointer"
                title={lang === 'ru' ? 'Очистить список' : 'Listeyi Temizle'}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`p-3 rounded-xl border flex items-center justify-between gap-3 shadow-xs animate-in fade-in duration-200 ${toastMsg.type === 'success'
            ? 'bg-emerald-50 dark:bg-emerald-950/70 border-emerald-200 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
            : toastMsg.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/70 border-rose-200 dark:border-rose-700 text-rose-900 dark:text-rose-200'
              : 'bg-teal-50 dark:bg-teal-950/70 border-teal-200 dark:border-teal-700 text-teal-900 dark:text-teal-200'
            }`}
        >
          <div className="flex items-center gap-2.5 text-xs font-bold">
            {toastMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : toastMsg.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
            )}
            <span>{toastMsg.text}</span>
          </div>
          <button
            onClick={() => setToastMsg(null)}
            className="text-xs font-bold opacity-70 hover:opacity-100 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Central Server Archive Tab */}
      {activeSubTab === 'submitted' && (
      <div className="bg-white dark:bg-[#131C31] rounded-2xl border border-indigo-200/80 dark:border-indigo-900/60 shadow-xs overflow-hidden">
        <div className="px-4 py-3 bg-gradient-to-r from-indigo-50/90 via-white to-teal-50/70 dark:from-indigo-950/50 dark:via-[#131C31] dark:to-teal-950/30 border-b border-indigo-100 dark:border-indigo-900/50 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => setShowServerArchive((v) => !v)}
              className="flex items-center gap-2 text-left cursor-pointer"
            >
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-xl bg-indigo-600 text-white shadow-xs">
                <Database className="w-4 h-4" />
              </span>
              <div>
                <div className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span>
                    {isHiring
                      ? lang === 'ru'
                        ? 'Отправленные уведомления о приёме (База сервера)'
                        : 'Gönderilmiş İşe Alım Bildirimleri (Merkezi Sunucu)'
                      : lang === 'ru'
                        ? 'Отправленные уведомления об увольнении (База сервера)'
                        : 'Gönderilmiş İşten Çıkış Bildirimleri (Merkezi Sunucu)'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold">
                    {serverSubmittedList.length}
                  </span>
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                  {lang === 'ru'
                    ? 'Все заявки со всех ПК: Заявка №, статус МВД, PDF квитанции и A4 статус-PDF'
                    : 'Tüm bilgisayarlardan gönderilen başvurular: Заявка №, MVD durumu, PDF dekont ve A4 statü PDF'}
                </div>
              </div>
            </button>

            {serverSubmittedList.length > 0 && (() => {
              const okazanaCnt = serverSubmittedList.filter((r) => /оказан|исполнен/i.test(String(r.gosuslugi_status || ''))).length;
              const refusedCnt = serverSubmittedList.filter((r) => /отказ|ошибк|не найден/i.test(String(r.gosuslugi_status || ''))).length;
              const pendingCnt = serverSubmittedList.length - okazanaCnt - refusedCnt;
              const pdfCnt = serverSubmittedList.filter((r) => Boolean(r.pdf_filename)).length;
              const a4Cnt = serverSubmittedList.filter((r) => Boolean(r.status_pdf_filename)).length;
              return (
                <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] font-bold">
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    ✓ Оказана: {okazanaCnt}
                  </span>
                  {refusedCnt > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                      ✕ Отказ/Ошиб.: {refusedCnt}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    ⏳ {lang === 'ru' ? 'В работе' : 'Bekleyen'}: {pendingCnt}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                    PDF: {pdfCnt}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800">
                    A4: {a4Cnt}
                  </span>
                </div>
              );
            })()}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => fetchServerSubmissions(true)}
              disabled={isRefreshingServer}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingServer ? 'animate-spin' : ''}`} />
              <span>{lang === 'ru' ? 'Обновить' : 'Yenile'}</span>
            </button>
            {serverSubmittedList.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => handleCheckStatuses(false, undefined, serverSubmittedList)}
                  disabled={isCheckingStatus || bridgeStatus.running}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold cursor-pointer disabled:opacity-45"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{lang === 'ru' ? 'Проверить статусы' : 'Statü Sorgula'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCheckStatuses(true, undefined, serverSubmittedList)}
                  disabled={isCheckingStatus || bridgeStatus.running}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-50 hover:bg-violet-100 dark:bg-violet-950/70 text-violet-800 dark:text-violet-200 border border-violet-200 dark:border-violet-800 text-[11px] font-bold cursor-pointer disabled:opacity-45"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{lang === 'ru' ? 'Статусы + PDF/A4' : 'Statü + PDF/A4'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadServerPdfZip('receipt')}
                  disabled={isDownloadingZip}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-bold cursor-pointer disabled:opacity-45"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PDF ZIP</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadServerPdfZip('status')}
                  disabled={isDownloadingZip}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 text-[11px] font-bold cursor-pointer disabled:opacity-45"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>A4 ZIP</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportServerSubmissionsExcel}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Excel</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setShowServerArchive((v) => !v)}
              className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 cursor-pointer"
            >
              {showServerArchive ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {showServerArchive && (
          <div>
            {serverSubmittedList.length === 0 ? (
              <div className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                <span>
                  {lang === 'ru'
                    ? 'В центральной базе сервера пока нет сохранённых отправленных уведомлений этого типа. Как только робот отправит заявку (или обновите RPA-агент), все записи, Заявка № и PDF автоматически появятся здесь.'
                    : 'Merkezi sunucuda bu türe ait kayıtlı gönderilmiş bildirim henüz yok. Robot başvuru gönderdiğinde (veya gönderim yapan PC güncel ajana / sayfaya geçtiğinde) tüm Заявка №, statüler ve PDF dosyaları burada otomatik listelenir.'}
                </span>
              </div>
            ) : (
              <>
                <div className="px-4 py-2 bg-slate-50/70 dark:bg-slate-900/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="relative w-72">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={serverSearchQuery}
                      onChange={(e) => setServerSearchQuery(e.target.value)}
                      placeholder={
                        lang === 'ru'
                          ? 'Поиск по ФИО, сиджилу, № заявки, статусу...'
                          : 'Ad, sicil, Заявка № veya statü ara...'
                      }
                      className="w-full pl-8 pr-3 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'ru' ? 'Автообновление каждые 20 сек.' : 'Her 20 sn otomatik yenilenir'}
                  </span>
                </div>
                <div className="overflow-x-auto max-h-[340px]">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead className="bg-slate-50 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10px] tracking-wider sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-3">#</th>
                        <th className="py-2 px-3">{lang === 'ru' ? 'Таб. №' : 'Sicil'}</th>
                        <th className="py-2 px-3">{lang === 'ru' ? 'ФИО' : 'Ad Soyad'}</th>
                        <th className="py-2 px-3">{lang === 'ru' ? 'Гражданство' : 'Uyruk'}</th>
                        <th className="py-2 px-3">{isHiring ? (lang === 'ru' ? 'Дата приёма' : 'Giriş Tarihi') : (lang === 'ru' ? 'Дата увольн.' : 'Çıkış Tarihi')}</th>
                        <th className="py-2 px-3">{lang === 'ru' ? 'Заявка №' : 'Заявка №'}</th>
                        <th className="py-2 px-3 min-w-[210px]">{lang === 'ru' ? 'Статус Госуслуг' : 'Gosuslugi Durumu'}</th>
                        <th className="py-2 px-3">{lang === 'ru' ? 'PDF / A4' : 'PDF / A4'}</th>
                        <th className="py-2 px-3">{lang === 'ru' ? 'Отправлено / Проверено' : 'Gönderim / Kontrol'}</th>
                        <th className="py-2 px-3 text-right">{lang === 'ru' ? 'Проверка' : 'Sorgula'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {serverSubmittedList
                        .filter((r) => {
                          if (!serverSearchQuery.trim()) return true;
                          const q = serverSearchQuery.toLowerCase();
                          return (
                            String(r.sicil_no || '').toLowerCase().includes(q) ||
                            String(r.worker_name || '').toLowerCase().includes(q) ||
                            String(r.application_no || '').toLowerCase().includes(q) ||
                            String(r.gosuslugi_status || '').toLowerCase().includes(q) ||
                            String(r.status_detail || '').toLowerCase().includes(q)
                          );
                        })
                        .map((r, idx) => {
                          const st = String(r.gosuslugi_status || 'Заявление зарегистрировано');
                          const isOk = /оказан|исполнен/i.test(st);
                          const isRef = /отказ|ошибк|не найден/i.test(st);
                          return (
                            <tr
                              key={`${r.id || idx}-${r.sicil_no}-${r.application_no}`}
                              className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                            >
                              <td className="py-2 px-3 text-slate-400 font-mono">{idx + 1}</td>
                              <td className="py-2 px-3 font-mono font-bold text-slate-900 dark:text-white">
                                {r.sicil_no || '—'}
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-900 dark:text-white">
                                {r.worker_name || '—'}
                              </td>
                              <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                                {r.citizenship || '—'}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">
                                {r.period_code || '—'}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold text-indigo-700 dark:text-indigo-300">
                                {r.application_no ? `№ ${r.application_no}` : <span className="text-amber-600">—</span>}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${isOk
                                    ? 'bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                    : isRef
                                      ? 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                      : 'bg-amber-50 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                    }`}
                                >
                                  {st}
                                </span>
                                {r.status_detail && (
                                  <div
                                    className="text-[10px] text-rose-600 dark:text-rose-400 truncate max-w-[230px] mt-0.5"
                                    title={r.status_detail}
                                  >
                                    {r.status_detail}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3">
                                <div className="flex items-center gap-1.5">
                                  {r.pdf_filename ? (
                                    <a
                                      href={`/api/gosuslugi/pdf?file=${encodeURIComponent(r.pdf_filename)}&type=${encodeURIComponent(notificationMode)}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-blue-50 hover:bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10px] font-bold"
                                      title={r.pdf_filename}
                                    >
                                      <FileText className="w-3 h-3" />
                                      PDF
                                    </a>
                                  ) : (
                                    <span className="text-[10px] text-slate-400">PDF —</span>
                                  )}
                                  {r.status_pdf_filename ? (
                                    <a
                                      href={`/api/gosuslugi/pdf?file=${encodeURIComponent(r.status_pdf_filename)}&screenshot=1&type=${encodeURIComponent(notificationMode)}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-violet-50 hover:bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800 text-[10px] font-bold"
                                      title={r.status_pdf_filename}
                                    >
                                      <FileText className="w-3 h-3" />
                                      A4
                                    </a>
                                  ) : (
                                    <span className="text-[10px] text-slate-400">A4 —</span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3 font-mono text-[10.5px] text-slate-600 dark:text-slate-400">
                                <div>{r.submitted_at || '—'}</div>
                                {r.checked_at && (
                                  <div className="text-[9.5px] text-slate-400">↻ {r.checked_at}</div>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleCheckStatuses(true, undefined, [r])}
                                    disabled={bridgeStatus.running || isCheckingStatus}
                                    className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 disabled:opacity-40 cursor-pointer"
                                    title={
                                      lang === 'ru'
                                        ? 'Проверить статус и скачать PDF/A4 для этой заявки'
                                        : 'Bu başvuru için statü sorgula ve PDF/A4 indir'
                                    }
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const sic = String(r.sicil_no || '').trim();
                                      setWorkers((prev) =>
                                        prev.map((w) =>
                                          String(w.sicil || '').trim() === sic
                                            ? { ...w, selected: true }
                                            : w
                                        )
                                      );
                                      setSearchQuery(sic);
                                      setActiveSubTab('candidates');
                                      setToastMsg({
                                        type: 'info',
                                        text:
                                          lang === 'ru'
                                            ? `${r.worker_name || sic} открыт для повторной отправки (предыдущее № ${r.application_no || '—'}). Новая заявка заменит старую.`
                                            : `${r.worker_name || sic} yeniden gönderim için açıldı (önceki № ${r.application_no || '—'}). Yeni başvuru eskisinin yerini alacaktır.`,
                                      });
                                    }}
                                    className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 cursor-pointer"
                                    title={
                                      lang === 'ru'
                                        ? 'Повторно отправить (Resend — заменит старую заявку)'
                                        : 'Tekrar Gönder (Resend — eski başvurunun yerini alır)'
                                    }
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      )}

      {/* Workers Table Tab */}
      {activeSubTab === 'candidates' && (
      <div className="bg-white dark:bg-[#131C31] rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="overflow-x-auto max-h-[540px]">
          <table className="w-full text-left text-[11px] leading-tight">
            <thead className="bg-slate-50 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 font-bold uppercase text-[9.5px] tracking-wide sticky top-0 z-10 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 px-2 w-7">
                  <input
                    type="checkbox"
                    checked={validWorkersCount > 0 && selectedValidCount === validWorkersCount}
                    onChange={handleToggleSelectAll}
                    className="rounded border-slate-300 cursor-pointer"
                  />
                </th>
                <th className="py-2 px-2 w-[142px]">{lang === 'ru' ? 'Статус / Заявка / PDF' : 'Durum / Заявка / PDF'}</th>
                <th className="py-2 px-2 w-[88px]">{lang === 'ru' ? 'Таб. №' : 'Sicil'}</th>
                <th className="py-2 px-2 w-[148px]">{lang === 'ru' ? 'ФИО (Кириллица)' : 'Ad Soyad (Kiril)'}</th>
                <th className="py-2 px-2 w-[98px]">{lang === 'ru' ? 'Д.Р. / Гражд.' : 'Doğum / Uyruk'}</th>
                <th className="py-2 px-2 w-[124px]">{lang === 'ru' ? 'Паспорт' : 'Pasaport'}</th>
                <th className="py-2 px-2 w-[118px]">{lang === 'ru' ? 'Патент / Бланк' : 'Patent & Blank'}</th>
                <th className="py-2 px-2 w-[130px]">{lang === 'ru' ? 'Приём / Увольн.' : 'Giriş / Çıkış'}</th>
                <th className="py-2 px-2 w-[122px]">{lang === 'ru' ? 'Должность' : 'Görev / İstifa'}</th>
                <th className="py-2 px-2 w-[138px]">{lang === 'ru' ? 'Регион / Адрес / МВД' : 'Bölge / Adres / MVD'}</th>
                <th className="py-2 px-2 w-[80px] text-right">{lang === 'ru' ? 'Действия' : 'İşlem'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredWorkers.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    <UserMinus className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p className="font-bold text-sm text-slate-700 dark:text-slate-300">
                      {lang === 'ru'
                        ? 'Список уведомлений о расторжении ТД пуст'
                        : 'İşten çıkış bildirimi listesi boş'}
                    </p>
                    <p className="text-xs mt-1">
                      {lang === 'ru'
                        ? 'Выберите период выше или нажмите «Загрузить уволенных из БД».'
                        : 'Yukarıdan bir periyod seçin veya «DB\'den İşten Çıkanları Yükle» butonunu kullanın.'}
                    </p>
                  </td>
                </tr>
              ) : (
                filteredWorkers.map((w) => {
                  const v = validationMap[w.id];
                  const isEditing = editingRowId === w.id;
                  const effPatentRegion = (w.patentRegion || '').trim() || patentRegion;
                  const effPatentRegionFull = (w.patentRegionFull || '').trim() || patentRegionFull;
                  const effWorkAddress = (w.workAddress || '').trim() || workAddress;
                  const effUfmsDept = (w.ufmsDepartment || '').trim() || ufmsDept;
                  const fullNameStr = `${w.lastName} ${w.firstName}${w.middleName ? ` ${w.middleName}` : ''}`.trim();
                  const genderShort = String(w.gender || '').toLowerCase().startsWith('ж') ? 'Ж' : 'М';
                  return (
                    <React.Fragment key={w.id}>
                      <tr
                        className={`transition-colors ${w.status === 'processing'
                          ? 'bg-cyan-50/80 dark:bg-cyan-950/40'
                          : w.status === 'success'
                            ? 'bg-emerald-50/50 dark:bg-emerald-950/25'
                            : w.alreadyNotified
                              ? 'bg-indigo-50/40 dark:bg-indigo-950/20'
                              : !v?.isValid
                                ? 'bg-rose-50/40 dark:bg-rose-950/20'
                                : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                          }`}
                      >
                        <td className="py-1.5 px-2 align-middle">
                          <input
                            type="checkbox"
                            checked={w.selected && !!v?.isValid}
                            onChange={() => handleToggleWorker(w.id)}
                            className="rounded border-slate-300 cursor-pointer"
                          />
                        </td>
                        <td className="py-1.5 px-2 align-middle max-w-[148px]">
                          {w.status === 'processing' ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-cyan-100 dark:bg-cyan-900 text-cyan-800 dark:text-cyan-200">
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              {lang === 'ru' ? 'В процессе...' : 'İşleniyor...'}
                            </span>
                          ) : w.status === 'success' || w.alreadyNotified || w.applicationNo ? (
                            (() => {
                              const stLow = String(w.gosuslugiStatus || '').toLowerCase();
                              const isApproved = stLow.includes('оказан') || stLow.includes('исполнен');
                              const isRejected = stLow.includes('отказ') || stLow.includes('ошибк');
                              const badgeCls = isApproved
                                ? 'bg-emerald-600 text-white'
                                : isRejected
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-sky-600 text-white';
                              const label =
                                w.gosuslugiStatus ||
                                (w.status === 'success'
                                  ? lang === 'ru'
                                    ? 'Отправлено'
                                    : 'Gönderildi'
                                  : lang === 'ru'
                                    ? 'Подано'
                                    : 'Bildirimi Yapılmış');
                              return (
                                <div className="space-y-0.5">
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold max-w-full truncate ${badgeCls}`}
                                    title={w.statusDetail ? `${label}: ${w.statusDetail}` : label}
                                  >
                                    {isRejected ? <AlertCircle className="w-2.5 h-2.5 shrink-0" /> : <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />}
                                    <span className="truncate">{label}</span>
                                  </span>
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {w.applicationNo ? (
                                      <span className="text-[9.5px] font-mono font-bold text-slate-700 dark:text-slate-300">
                                        № {w.applicationNo}
                                      </span>
                                    ) : w.notificationInfo ? (
                                      <span className="text-[9.5px] text-indigo-700 dark:text-indigo-300 font-medium truncate max-w-[138px]" title={w.notificationInfo}>
                                        {w.notificationInfo}
                                      </span>
                                    ) : null}
                                    {w.pdfFilename && (
                                      <a
                                        href={`/api/gosuslugi/pdf?file=${encodeURIComponent(w.pdfFilename)}&type=${encodeURIComponent(notificationMode)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 text-[9px] font-bold"
                                        title={w.pdfFilename}
                                      >
                                        PDF
                                      </a>
                                    )}
                                    {w.statusPdfFilename && (
                                      <a
                                        href={`/api/gosuslugi/pdf?file=${encodeURIComponent(w.statusPdfFilename)}&screenshot=1&type=${encodeURIComponent(notificationMode)}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-violet-100 hover:bg-violet-200 dark:bg-violet-900/60 text-violet-800 dark:text-violet-200 text-[9px] font-bold"
                                        title={w.statusPdfFilename}
                                      >
                                        A4
                                      </a>
                                    )}
                                  </div>
                                </div>
                              );
                            })()
                          ) : v?.isValid ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              {lang === 'ru' ? 'Готов к МВД' : 'MVD Hazır'}
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                                <AlertTriangle className="w-2.5 h-2.5" />
                                {lang === 'ru'
                                  ? `Блок: ${v?.issues.length}`
                                  : `Bloke: ${v?.issues.length}`}
                              </span>
                              <p className="text-[9.5px] text-rose-600 dark:text-rose-400 font-medium truncate max-w-[138px]" title={v?.issues.map((i) => (lang === 'ru' ? i.ru : i.tr)).join(', ')}>
                                {v?.issues[0] ? (lang === 'ru' ? v.issues[0].ru : v.issues[0].tr) : ''}
                              </p>
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 px-2 align-middle font-mono font-bold text-slate-900 dark:text-white max-w-[92px]">
                          <div className="truncate">{w.sicil}</div>
                          {w.zupDepartment && (
                            <div
                              className="text-[9px] font-sans font-semibold text-indigo-600 dark:text-indigo-400 truncate"
                              title={w.zupDepartment}
                            >
                              {w.zupDepartment}
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 px-2 align-middle max-w-[152px]">
                          <div
                            className="font-bold text-slate-900 dark:text-white line-clamp-2 break-words"
                            title={fullNameStr}
                          >
                            {fullNameStr}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 align-middle max-w-[100px]">
                          <div className="font-mono text-slate-900 dark:text-slate-200 whitespace-nowrap">
                            {w.birthDate || '—'} <span className="text-[9px] font-sans text-slate-400">{genderShort}</span>
                          </div>
                          <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-300 truncate" title={w.citizenship}>
                            {w.citizenship}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 align-middle max-w-[128px]">
                          <div className="font-mono font-bold text-slate-900 dark:text-white truncate">
                            {w.passportSeries} {w.passportNumber || '—'}
                          </div>
                          <div className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate" title={`${w.passportIssueDate} ${w.passportIssuedBy}`}>
                            {w.passportIssueDate} • {w.passportIssuedBy}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 align-middle max-w-[122px]">
                          <div className="font-mono font-bold text-teal-700 dark:text-teal-300 truncate">
                            {w.patentSeries || '—'} № {w.patentNumber || '—'}
                          </div>
                          <div className="text-[9.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {w.blankSeries || '—'} {w.blankNumber || '—'}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 align-middle font-mono max-w-[134px]">
                          {isHiring ? (
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between gap-1 text-[9.5px]">
                                <span className="font-sans font-bold text-emerald-700 dark:text-emerald-400">
                                  {lang === 'ru' ? 'Приём' : 'Giriş'}
                                </span>
                                {w.dismissalDateSource === 'MANUAL_TODAY' && (
                                  <span className="px-1 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[8.5px] font-sans font-bold">
                                    {lang === 'ru' ? 'Сегодня' : 'Bugün'}
                                  </span>
                                )}
                                {w.dismissalDateSource === 'MANUAL' && (
                                  <span className="px-1 rounded bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300 text-[8.5px] font-sans font-bold">
                                    {lang === 'ru' ? 'Ручн.' : 'Manuel'}
                                  </span>
                                )}
                                {w.dismissalDateSource === 'EBA_FALLBACK' && (
                                  <span className="px-1 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[8.5px] font-sans font-bold">eBA</span>
                                )}
                                {(w.dismissalDateSource === '1C_ZUP' || w.dismissalDateSource === '1C_ZUP_TRANSITION') && (
                                  <span className="px-1 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 text-[8.5px] font-sans font-bold">ZUP</span>
                                )}
                              </div>
                              <input
                                type="date"
                                value={ruDateToIsoInput(w.hireDate)}
                                onChange={(e) => handleInlineEventDateChange(w.id, 'hireDate', e.target.value)}
                                className="w-[112px] px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-emerald-300/80 dark:border-emerald-700 text-[10.5px] font-mono font-bold text-emerald-800 dark:text-emerald-200 focus:outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                                title={lang === 'ru' ? 'Изменить дату приёма' : 'İşe giriş tarihini değiştir'}
                              />
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <div className="flex items-center justify-between gap-1 text-[9.5px] text-slate-500 dark:text-slate-400">
                                <span className="truncate">{w.hireDate || '—'}</span>
                                {w.dismissalDateSource === 'MANUAL_TODAY' && (
                                  <span className="px-1 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[8.5px] font-sans font-bold shrink-0">
                                    {lang === 'ru' ? 'Сегодня' : 'Bugün'}
                                  </span>
                                )}
                                {w.dismissalDateSource === 'MANUAL' && (
                                  <span className="px-1 rounded bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300 text-[8.5px] font-sans font-bold shrink-0">
                                    {lang === 'ru' ? 'Ручн.' : 'Manuel'}
                                  </span>
                                )}
                                {w.dismissalDateSource === 'EBA_FALLBACK' && (
                                  <span className="px-1 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[8.5px] font-sans font-bold shrink-0">eBA</span>
                                )}
                                {(w.dismissalDateSource === '1C_ZUP' || w.dismissalDateSource === '1C_ZUP_TRANSITION') && (
                                  <span className="px-1 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 text-[8.5px] font-sans font-bold shrink-0">ZUP</span>
                                )}
                              </div>
                              <input
                                type="date"
                                value={ruDateToIsoInput(w.dismissalDate)}
                                onChange={(e) => handleInlineEventDateChange(w.id, 'dismissalDate', e.target.value)}
                                className="w-[112px] px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-rose-300/80 dark:border-rose-700 text-[10.5px] font-mono font-bold text-rose-700 dark:text-rose-300 focus:outline-none focus:ring-1 focus:ring-rose-500 cursor-pointer"
                                title={lang === 'ru' ? 'Изменить дату увольнения' : 'İşten çıkış tarihini değiştir'}
                              />
                            </div>
                          )}
                        </td>
                        <td className="py-1.5 px-2 align-middle max-w-[126px]">
                          <div className="font-semibold text-slate-900 dark:text-white truncate" title={w.position}>
                            {w.position}
                          </div>
                          <div className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate" title={w.exitReason || ''}>
                            Собств.: <strong>{w.voluntaryResignation}</strong>
                            {w.exitReason ? ` • ${w.exitReason}` : ''}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 align-middle max-w-[144px]">
                          <div className="flex items-center gap-1">
                            <span
                              className="font-bold text-slate-800 dark:text-slate-200 truncate"
                              title={`${effPatentRegion} (${effPatentRegionFull})`}
                            >
                              {effPatentRegion}
                            </span>
                            {effUfmsDept ? (
                              <span
                                className={`px-1 rounded text-[8.5px] font-bold shrink-0 ${w.isVks || effUfmsDept.toUpperCase().includes('МОСКВ')
                                  ? 'bg-purple-100 dark:bg-purple-950/80 text-purple-800 dark:text-purple-300'
                                  : 'bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300'
                                  }`}
                                title={
                                  w.isVks
                                    ? `VKS (${w.vksSource === 'VKS_LIST' ? 'VKS Listesi' : w.vksSource === '1C_ZUP' ? '1C ZUP' : 'eBA'}) → Изменить: ${effUfmsDept}`
                                    : `Изменить: ${effUfmsDept}`
                                }
                              >
                                {w.isVks
                                  ? lang === 'ru' ? 'ВКС•МСК' : 'VKS•MSK'
                                  : lang === 'ru' ? 'МВД' : 'Özel MVD'}
                              </span>
                            ) : (
                              <span
                                className="px-1 rounded text-[8.5px] font-bold shrink-0 bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300"
                                title={
                                  lang === 'ru'
                                    ? 'Авто МВД Госуслуг по адресу работы (без нажатия «Изменить»)'
                                    : 'Gosuslugi çalışma adresine göre otomatik MVD (Изменить yapılmaz)'
                                }
                              >
                                {lang === 'ru' ? 'Авто МВД' : 'Oto MVD'}
                              </span>
                            )}
                          </div>
                          <div
                            className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate"
                            title={
                              effUfmsDept
                                ? `${effUfmsDept} | ${effWorkAddress}`
                                : `${lang === 'ru' ? 'Авто МВД по адресу:' : 'Oto MVD (adrese göre):'} ${effWorkAddress}`
                            }
                          >
                            {effUfmsDept || effWorkAddress}
                          </div>
                        </td>
                        <td className="py-1.5 px-2 align-middle text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => setEditingRowId(isEditing ? null : w.id)}
                              className="p-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                              title={lang === 'ru' ? 'Редактировать строку' : 'Satırı Düzenle'}
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                            {(w.status === 'success' || w.alreadyNotified || w.applicationNo) && (
                              <button
                                onClick={() => handleCheckStatuses(true, w)}
                                disabled={bridgeStatus.running || isCheckingStatus}
                                className="p-1 rounded-md bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 disabled:opacity-40 cursor-pointer"
                                title={lang === 'ru' ? 'Проверить статус и скачать PDF для этой заявки' : 'Bu başvuru için statü sorgula ve PDF indir'}
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              onClick={() => handleStartRobot(1, w)}
                              disabled={bridgeStatus.running || !v?.isValid}
                              className="p-1 rounded-md bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 disabled:opacity-40 cursor-pointer"
                              title={lang === 'ru' ? 'Отправить только этого сотрудника' : 'Sadece bu personeli gönder'}
                            >
                              <Play className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Inline Row Editor */}
                      {isEditing && (
                        <tr className="bg-slate-50/95 dark:bg-slate-900/95">
                          <td colSpan={11} className="p-4">
                            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Фамилия</label>
                                <input
                                  type="text"
                                  value={w.lastName}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'lastName', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Имя</label>
                                <input
                                  type="text"
                                  value={w.firstName}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'firstName', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Отчество</label>
                                <input
                                  type="text"
                                  value={w.middleName}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'middleName', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">ДатаРождения</label>
                                <input
                                  type="text"
                                  value={w.birthDate}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'birthDate', e.target.value)}
                                  placeholder="ДД.ММ.ГГГГ"
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Гражданство</label>
                                <input
                                  type="text"
                                  value={w.citizenship}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'citizenship', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">СерияПаспорта</label>
                                <input
                                  type="text"
                                  value={w.passportSeries}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'passportSeries', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">НомерПаспорта</label>
                                <input
                                  type="text"
                                  value={w.passportNumber}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'passportNumber', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">ДатаВыдачи паспорта</label>
                                <input
                                  type="text"
                                  value={w.passportIssueDate}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'passportIssueDate', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">ПаспортКемВыдан</label>
                                <input
                                  type="text"
                                  value={w.passportIssuedBy}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'passportIssuedBy', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Серия Патента</label>
                                <input
                                  type="text"
                                  value={w.patentSeries}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'patentSeries', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Номер Патента</label>
                                <input
                                  type="text"
                                  value={w.patentNumber}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'patentNumber', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">СерийныйНомер1 (Бланк)</label>
                                <input
                                  type="text"
                                  value={w.blankSeries}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'blankSeries', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">СерийныйНомер2 (№ Бланка)</label>
                                <input
                                  type="text"
                                  value={w.blankNumber}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'blankNumber', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">ДатаПриема</label>
                                <input
                                  type="text"
                                  value={w.hireDate}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'hireDate', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">ДатаУволь</label>
                                <input
                                  type="text"
                                  value={w.dismissalDate}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'dismissalDate', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white font-mono"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Должность</label>
                                <input
                                  type="text"
                                  value={w.position}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'position', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-0.5">УвПоСобствЖел</label>
                                <select
                                  value={w.voluntaryResignation}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'voluntaryResignation', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white"
                                >
                                  <option value="Да">Да</option>
                                  <option value="Нет">Нет</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] font-bold text-indigo-600 dark:text-indigo-400 mb-0.5">
                                  РегионПатента {lang === 'ru' ? '(пусто = общий)' : '(Boş = Genel)'}
                                </label>
                                <input
                                  type="text"
                                  value={w.patentRegion || ''}
                                  placeholder={patentRegion}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'patentRegion', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label className="block text-[10px] font-bold text-indigo-600 dark:text-indigo-400 mb-0.5">
                                  РегионПатентаПолный {lang === 'ru' ? '(пусто = общий)' : '(Boş = Genel)'}
                                </label>
                                <input
                                  type="text"
                                  value={w.patentRegionFull || ''}
                                  placeholder={patentRegionFull}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'patentRegionFull', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <label className="block text-[10px] font-bold text-indigo-600 dark:text-indigo-400 mb-0.5">
                                  АдресРаботы {lang === 'ru' ? '(пусто = общий сверху)' : '(Boş bırakılırsa üstteki genel adres kullanılır)'}
                                </label>
                                <input
                                  type="text"
                                  value={w.workAddress || ''}
                                  placeholder={workAddress}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'workAddress', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <div className="flex items-center justify-between gap-1 mb-0.5">
                                  <label className="block text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                                    ПодразделениеМВД {lang === 'ru' ? '(пусто = Авто / без Изменить)' : '(Boş = Oto / Изменить yok)'}
                                  </label>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateWorkerField(w.id, 'ufmsDepartment', VKS_MOSCOW_MVD)}
                                      className="px-1.5 py-0.5 rounded bg-purple-100 hover:bg-purple-200 dark:bg-purple-950 dark:text-purple-200 text-purple-800 text-[9px] font-bold cursor-pointer"
                                    >
                                      Moskova VKS
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateWorkerField(w.id, 'ufmsDepartment', '')}
                                      className="px-1.5 py-0.5 rounded bg-emerald-100 hover:bg-emerald-200 dark:bg-emerald-950 dark:text-emerald-200 text-emerald-800 text-[9px] font-bold cursor-pointer"
                                    >
                                      {lang === 'ru' ? 'Авто' : 'Oto'}
                                    </button>
                                  </div>
                                </div>
                                <input
                                  type="text"
                                  value={w.ufmsDepartment || ''}
                                  placeholder={lang === 'ru' ? 'Пусто = Авто МВД по адресу работы' : 'Boş = Adrese göre otomatik MVD'}
                                  onChange={(e) => handleUpdateWorkerField(w.id, 'ufmsDepartment', e.target.value)}
                                  className="w-full px-2 py-1 rounded bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-slate-900 dark:text-white"
                                />
                              </div>
                              <div className="flex items-end">
                                <button
                                  onClick={() => setEditingRowId(null)}
                                  className="w-full py-1.5 px-3 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/85 hover:bg-emerald-200/80 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-950 dark:text-emerald-100 font-bold cursor-pointer flex items-center justify-center gap-1 shadow-2xs"
                                >
                                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                                  <span>{lang === 'ru' ? 'Готово' : 'Tamam'}</span>
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Live Playwright Robot Log Panel (Light & Dark Mode Harmonized) */}
      <div className="rounded-2xl bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-xs">
        <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 font-mono">
          <div className="flex items-center gap-2 font-sans font-bold text-slate-700 dark:text-slate-200">
            <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>
              {lang === 'ru'
                ? 'Журнал выполнения RPA (Увольнение — Госуслуги 600585/1)'
                : 'Canlı RPA Robot Günlüğü (İşten Çıkış — Gosuslugi 600585/1)'}
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {lang === 'ru' ? 'Успешно:' : 'Başarılı:'}{' '}
            <strong className="text-emerald-600 dark:text-emerald-400">{bridgeStatus.success}</strong> •{' '}
            {lang === 'ru' ? 'Ошибок:' : 'Hata:'}{' '}
            <strong className="text-rose-600 dark:text-rose-400">{bridgeStatus.errors}</strong>
          </span>
        </div>
        <div className="p-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-h-40 overflow-y-auto space-y-1 bg-slate-50/50 dark:bg-slate-950/70">
          {bridgeStatus.logs.length === 0 ? (
            <p className="text-slate-400 dark:text-slate-500 italic">
              {lang === 'ru'
                ? 'Ожидание запуска робота (Увольнение)...'
                : 'İşten çıkış robotunun başlatılması bekleniyor...'}
            </p>
          ) : (
            bridgeStatus.logs.map((l, idx) => (
              <div key={idx} className="flex items-start gap-2 leading-snug">
                <span className="text-slate-400 dark:text-slate-500 shrink-0">[{l.time}]</span>
                <span
                  className={
                    l.text.includes('SUCCESS')
                      ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                      : l.text.includes('ERROR') || l.text.includes('Ошибка')
                        ? 'text-rose-600 dark:text-rose-400 font-bold'
                        : l.text.includes('Step')
                          ? 'text-teal-700 dark:text-teal-300 font-bold'
                          : 'text-slate-700 dark:text-slate-300'
                  }
                >
                  {l.text}
                </span>
              </div>
            ))
          )}
          <div ref={terminalEndRef} />
        </div>
      </div>
    </div>
  );
}
