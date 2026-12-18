'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Scale,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  Users,
  Search,
  Download,
  Upload,
  Send,
  Building2,
  Info,
  FileSpreadsheet,
  RefreshCw,
  FileWarning,
  UserX,
  UserCheck,
  BadgeAlert,
  IdCard,
  Hash,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  X,
  Layers,
  Filter,
  BarChart3,
  ArrowLeftRight,
  Clock,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
  LabelList,
} from 'recharts';
import * as XLSX from 'xlsx';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import SicilPasteButton, { buildSicilLookupSet, matchesSicilLookup } from '@/components/common/SicilPasteButton';
import { compareRealAndOfficialRoles, type RoleMatchStatus } from '@/lib/roleMatcher';

interface ZupMetadata {
  ebaDate: string;
  ebaTime?: string;
  ebaDateTime?: string;
  zupDate: string;
  zupTime?: string;
  zupDateTime?: string;
  zupSourceFile: string;
  zupLastUpdated: string;
  isZupOutdated: boolean;
  hasZupPassportColumn?: boolean;
  hasZupInnColumn?: boolean;
  hasZupDepartmentColumn?: boolean;
}

interface ZupDiscrepancyCounts {
  statusExitInReal: number;
  siteTransferPermitCheck?: number;
  missingInZupMainFirm: number;
  missingInZupSubcon: number;
  zupOnlyNoEba: number;
  passportMismatch: number;
  permitStatusMismatch: number;
  innMismatch: number;
  missingInnInEba: number;
  sicilFormatDiff: number;
  birthDateMismatch: number;
  kirilNameDiff: number;
  hireDateDiff: number;
}

interface ZupSummary {
  realActiveTotal: number;
  realActiveMainFirm: number;
  realActiveSubcon: number;
  zupOfficialTotal: number;
  matchedActiveBoth: number;
  matchedActiveMainFirm: number;
  matchedActiveRateAll: number;
  matchedActiveRateMainFirm: number;
  matchedExactSicilCount: number;
  matchedNormSicilCount: number;
  matchedByDocOrInnCount: number;
  realActiveNotInZupTotal: number;
  realActiveNotInZupMainFirm: number;
  realActiveNotInZupSubcon: number;
  realActiveNotInZupRecentHire: number;
  zupActiveButRealExited: number;
  zupTransferPermitCheckCount?: number;
  zupOnlyNotInRealDB: number;
  totalMatchedWithDataDiff: number;
  discrepancyCounts: ZupDiscrepancyCounts;
}

interface ProjectComparison {
  project: string;
  realActive: number;
  inZupOfficial: number;
  missingMainFirm: number;
  missingSubcon: number;
  zupActiveRealExit: number;
  transferCount?: number;
  officialRatePct: number;
}

interface RegionComparison {
  region: string;
  realActive: number;
  inZupOfficial: number;
  missingMainFirm: number;
  missingSubcon: number;
  zupActiveRealExit: number;
  transferCount?: number;
  officialRatePct: number;
  projects?: ProjectComparison[];
}

interface PermitComparison {
  key: string;
  labelTr: string;
  labelRu: string;
  shortTr?: string;
  shortRu?: string;
  zupCount: number;
  zupActiveMatched?: number;
  zupTransferCount?: number;
  zupRealExitedCount?: number;
  realActiveCount: number;
  realOnlyMainCount?: number;
  realOnlySubconCount?: number;
  diff: number;
}

interface AuditRecord {
  id: string;
  category:
  | 'ZUP_ACTIVE_REAL_EXIT'
  | 'SITE_TRANSFER_PERMIT_CHECK'
  | 'REAL_ACTIVE_NO_ZUP_MAIN'
  | 'REAL_ACTIVE_NO_ZUP_SUBCON'
  | 'ZUP_ONLY_NO_EBA'
  | 'DATA_DIFF'
  | 'FULL_MATCH';
  risk: 'Kritik' | 'Orta' | 'Dusuk';
  matchMethod: string;
  diffFlags: string[];
  sicil_no: string;
  zup_tabel_no: string;
  name: string;
  kiril_name: string;
  uyruk: string;
  region: string;
  proje_adi: string;
  firma: string;
  gorev: string;
  eba_official_role?: string;
  zup_position?: string;
  zup_department?: string;
  zup_department_tr?: string;
  zup_department_ru?: string;
  zup_work_state?: string;
  eba_status: string;
  zup_status: string;
  eba_permit: string;
  zup_permit: string;
  zup_tax_status: string;
  eba_passport: string;
  zup_passport: string;
  eba_inn: string;
  zup_inn: string;
  eba_hire_date: string;
  zup_hire_date: string;
  eba_exit_date: string;
  diffDetailsTr: string[];
  diffDetailsRu: string[];
}

interface ZupReconciliationResponse {
  success: boolean;
  metadata: ZupMetadata;
  summary: ZupSummary;
  byRegion: RegionComparison[];
  byPermitStatus: PermitComparison[];
  records: AuditRecord[];
}

type FilterCategory =
  | 'ALL_DIFFS'
  | 'ALL'
  | 'BOTH_ACTIVE'
  | 'ALL_REAL_ACTIVE'
  | 'ALL_ZUP_ACTIVE'
  | 'ONLY_REAL_ACTIVE'
  | 'ONLY_ZUP_ACTIVE'
  | 'ONLY_ZUP_ACTIVE_NO_TRANSFER'
  | 'ZUP_ACTIVE_REAL_EXIT'
  | 'SITE_TRANSFER_PERMIT_CHECK'
  | 'REAL_ACTIVE_NO_ZUP_MAIN'
  | 'REAL_ACTIVE_NO_ZUP_SUBCON'
  | 'ZUP_ONLY_NO_EBA'
  | 'PASSPORT_DIFF'
  | 'PERMIT_DIFF'
  | 'INN_DIFF'
  | 'INN_MISSING_EBA'
  | 'SICIL_FORMAT'
  | 'DOB_KIRIL_DIFF'
  | 'FULL_MATCH';

function isRecordRealActive(r: AuditRecord): boolean {
  return r.eba_status === 'Mevcut' || r.eba_status === 'Mevcut (Aktif)';
}

function isRecordZupActive(r: AuditRecord): boolean {
  return Boolean(r.zup_status && r.zup_status.includes('Aktif'));
}

function isRecordSiteTransfer(r: AuditRecord): boolean {
  if (r.category === 'SITE_TRANSFER_PERMIT_CHECK' || r.diffFlags?.includes('SITE_TRANSFER_PERMIT_CHECK')) {
    return true;
  }
  const st = String(r.eba_status || '').toLowerCase();
  return st.includes('transfer') || st.includes('şantiye transferi') || st.includes('перевод');
}

function normalizeRoleText(val?: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export default function OfficialVsRealView() {
  const { lang } = useLanguage();
  const { user, getAuthHeaders, showPermissionDenied } = useAuth();
  const [data, setData] = useState<ZupReconciliationResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);
  const [sendingTelegram, setSendingTelegram] = useState<boolean>(false);
  const [bannerMessage, setBannerMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const [selectedFilter, setSelectedFilter] = useState<FilterCategory>('ALL_DIFFS');
  const [selectedRegion, setSelectedRegion] = useState<string>('ALL');
  const [selectedProject, setSelectedProject] = useState<string>('ALL');
  const [selectedPermitKey, setSelectedPermitKey] = useState<string>('ALL');
  const [expandedRegions, setExpandedRegions] = useState<Record<string, boolean>>({ Kazan: false });
  const [search, setSearch] = useState<string>('');
  const [pastedSicils, setPastedSicils] = useState<string[]>([]);
  const pastedSicilLookup = useMemo(() => buildSicilLookupSet(pastedSicils), [pastedSicils]);
  const [page, setPage] = useState<number>(1);
  const [showExplanation, setShowExplanation] = useState<boolean>(false);
  const [showOutdatedModal, setShowOutdatedModal] = useState<boolean>(false);
  const [showExportMenu, setShowExportMenu] = useState<boolean>(false);
  const [roleViewMode, setRoleViewMode] = useState<'summary' | 'people'>('summary');
  const [roleSearch, setRoleSearch] = useState<string>('');
  const [roleStatusFilter, setRoleStatusFilter] = useState<'ALL' | 'MISMATCH' | 'RELATED' | 'MATCH'>('ALL');
  const [rolePage, setRolePage] = useState<number>(1);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const pageSize = 25;
  const tableSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const scrollToTable = () => {
    setTimeout(() => {
      tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchReconciliation = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/zup', {
        cache: 'no-store',
        headers: getAuthHeaders(),
      });
      const json = await res.json();
      if (json?.success) {
        setData(json);
      }
    } catch {
      // handled silently
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReconciliation();
  }, [user?.id, user?.scope_type, user?.scope_value]);

  const handleUploadZupExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setBannerMessage(null);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch('/api/zup', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json();
      if (json?.success) {
        setData(json);
        const countNum = Number(json.uploadedCount ?? json.summary?.zupOfficialTotal ?? 0);
        const repDate = json.reportDate || json.metadata?.zupDate || '';
        setBannerMessage({
          type: 'success',
          text:
            lang === 'ru'
              ? `Список 1С ЗУП успешно загружен (${countNum.toLocaleString('ru-RU')} сотр., дата: ${repDate}). Сверка обновлена!`
              : `1C ZUP resmi personel listesi başarıyla yüklendi (${countNum.toLocaleString('tr-TR')} personel, Tarih: ${repDate}). Karşılaştırma güncellendi!`,
        });
      } else {
        setBannerMessage({
          type: 'error',
          text: json?.message || (lang === 'ru' ? 'Ошибка загрузки файла 1С ЗУП' : '1C ZUP dosyası yüklenemedi.'),
        });
      }
    } catch {
      setBannerMessage({
        type: 'error',
        text: lang === 'ru' ? 'Ошибка соединения при загрузке файла' : 'Dosya yüklenirken bağlantı hatası oluştu.',
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleSendTelegramSummary = async () => {
    if (user?.role === 'viewer') {
      showPermissionDenied({
        actionLabelTr: 'Telegram Rapor Gönderimi',
        actionLabelRu: 'Отправка отчёта в Telegram',
      });
      return;
    }
    setSendingTelegram(true);
    setBannerMessage(null);
    try {
      const res = await fetch('/api/zup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_telegram' }),
      });
      const json = await res.json();
      if (json?.success) {
        setBannerMessage({
          type: 'success',
          text:
            lang === 'ru'
              ? 'Сводка расхождений 1С ЗУП vs eBA Real успешно отправлена в группу Telegram!'
              : '1C ZUP (Resmi) vs eBA (Real) fark özeti raporu Telegram grubuna başarıyla gönderildi!',
        });
      } else {
        setBannerMessage({
          type: 'error',
          text:
            json?.message ||
            (lang === 'ru' ? 'Не удалось отправить сообщение в Telegram' : 'Telegram mesajı gönderilemedi.'),
        });
      }
    } catch {
      setBannerMessage({
        type: 'error',
        text: lang === 'ru' ? 'Ошибка при отправке в Telegram' : 'Telegram gönderimi sırasında hata oluştu.',
      });
    } finally {
      setSendingTelegram(false);
    }
  };

  const filteredRecords = useMemo(() => {
    if (!data?.records) return [];
    const q = search.trim().toLowerCase();

    return data.records.filter((r) => {
      if (selectedRegion !== 'ALL' && r.region !== selectedRegion) {
        return false;
      }
      if (selectedProject !== 'ALL' && r.proje_adi !== selectedProject) {
        return false;
      }
      if (selectedPermitKey !== 'ALL') {
        const ebaNorm = r.eba_permit === 'RF_CITIZEN' || r.eba_permit === 'VNJ_RVP' ? 'RESIDENT' : r.eba_permit;
        if (r.zup_permit !== selectedPermitKey && ebaNorm !== selectedPermitKey) {
          return false;
        }
      }

      switch (selectedFilter) {
        case 'ALL_DIFFS':
          if (r.category === 'FULL_MATCH' || r.category === 'REAL_ACTIVE_NO_ZUP_SUBCON') return false;
          break;
        case 'BOTH_ACTIVE':
          if (!(isRecordRealActive(r) && isRecordZupActive(r))) return false;
          break;
        case 'ALL_REAL_ACTIVE':
          if (!isRecordRealActive(r) || r.category === 'REAL_ACTIVE_NO_ZUP_SUBCON') return false;
          break;
        case 'ALL_ZUP_ACTIVE':
          if (!isRecordZupActive(r)) return false;
          break;
        case 'ONLY_REAL_ACTIVE':
          if (!(isRecordRealActive(r) && !isRecordZupActive(r)) || r.category === 'REAL_ACTIVE_NO_ZUP_SUBCON') return false;
          break;
        case 'ONLY_ZUP_ACTIVE':
          if (!(!isRecordRealActive(r) && isRecordZupActive(r))) return false;
          break;
        case 'ONLY_ZUP_ACTIVE_NO_TRANSFER':
          if (!(!isRecordRealActive(r) && isRecordZupActive(r) && !isRecordSiteTransfer(r))) return false;
          break;
        case 'ZUP_ACTIVE_REAL_EXIT':
          if (r.category !== 'ZUP_ACTIVE_REAL_EXIT') return false;
          break;
        case 'SITE_TRANSFER_PERMIT_CHECK':
          if (r.category !== 'SITE_TRANSFER_PERMIT_CHECK' && !r.diffFlags.includes('SITE_TRANSFER_PERMIT_CHECK'))
            return false;
          break;
        case 'REAL_ACTIVE_NO_ZUP_MAIN':
          if (r.category !== 'REAL_ACTIVE_NO_ZUP_MAIN') return false;
          break;
        case 'REAL_ACTIVE_NO_ZUP_SUBCON':
          if (r.category !== 'REAL_ACTIVE_NO_ZUP_SUBCON') return false;
          break;
        case 'ZUP_ONLY_NO_EBA':
          if (r.category !== 'ZUP_ONLY_NO_EBA') return false;
          break;
        case 'PASSPORT_DIFF':
          if (!r.diffFlags.includes('PASSPORT_DIFF')) return false;
          break;
        case 'PERMIT_DIFF':
          if (!r.diffFlags.includes('PERMIT_DIFF')) return false;
          break;
        case 'INN_DIFF':
          if (!r.diffFlags.includes('INN_DIFF')) return false;
          break;
        case 'INN_MISSING_EBA':
          if (!r.diffFlags.includes('INN_MISSING_EBA')) return false;
          break;
        case 'SICIL_FORMAT':
          if (!r.diffFlags.includes('SICIL_FORMAT')) return false;
          break;
        case 'DOB_KIRIL_DIFF':
          if (!r.diffFlags.includes('DOB_DIFF') && !r.diffFlags.includes('KIRIL_NAME_DIFF')) return false;
          break;
        case 'FULL_MATCH':
          if (r.category !== 'FULL_MATCH') return false;
          break;
        case 'ALL':
        default:
          break;
      }

      if (pastedSicilLookup.size > 0 && !matchesSicilLookup(pastedSicilLookup, r.sicil_no, r.zup_tabel_no, r.eba_passport, r.zup_passport, r.eba_inn, r.zup_inn)) {
        return false;
      }

      if (q) {
        const hay = `${r.sicil_no} ${r.zup_tabel_no} ${r.name} ${r.kiril_name} ${r.uyruk} ${r.region} ${r.proje_adi} ${r.firma} ${r.zup_department || ''} ${r.zup_department_tr || ''} ${r.eba_passport} ${r.zup_passport} ${r.eba_inn} ${r.zup_inn}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [data, selectedFilter, selectedRegion, selectedProject, selectedPermitKey, search, pastedSicilLookup]);

  useEffect(() => {
    setPage(1);
  }, [selectedFilter, selectedRegion, selectedProject, selectedPermitKey, search, pastedSicils]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const paginatedRecords = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, page]);

  // Exact mutually exclusive reconciliation pool counts computed directly from data.records
  // so every chart bar, total, and table filter count matches 100%
  const poolStats = useMemo(() => {
    const recs = data?.records || [];
    let bothActive = 0;
    let onlyReal = 0;
    let onlyZupExited = 0;
    let onlyZupNoEba = 0;
    let onlyZupTransfers = 0;
    let subconOnly = 0;

    for (const r of recs) {
      // Subcontractors (SUBCON / SUNCON / Taşeron) are tracked separately and excluded from comparison ratios
      if (r.category === 'REAL_ACTIVE_NO_ZUP_SUBCON') {
        subconOnly++;
        continue;
      }
      const inReal = isRecordRealActive(r);
      const inZup = isRecordZupActive(r);
      if (inReal && inZup) {
        bothActive++;
      } else if (inReal && !inZup) {
        onlyReal++;
      } else if (!inReal && inZup) {
        if (isRecordSiteTransfer(r)) {
          onlyZupTransfers++;
        }
        if (r.category === 'ZUP_ONLY_NO_EBA') {
          onlyZupNoEba++;
        } else {
          onlyZupExited++;
        }
      }
    }

    const onlyZup = onlyZupExited + onlyZupNoEba;
    const onlyZupRealProblem = Math.max(0, onlyZup - onlyZupTransfers);
    const realActiveTotal = bothActive + onlyReal;
    const zupActiveTotal = bothActive + onlyZup;
    const uniqueGrandTotal = bothActive + onlyReal + onlyZup;
    const bothPctOfTotal = uniqueGrandTotal > 0 ? Math.round((bothActive / uniqueGrandTotal) * 1000) / 10 : 0;
    const onlyRealPctOfTotal = uniqueGrandTotal > 0 ? Math.round((onlyReal / uniqueGrandTotal) * 1000) / 10 : 0;
    const onlyZupPctOfTotal = uniqueGrandTotal > 0 ? Math.round((onlyZup / uniqueGrandTotal) * 1000) / 10 : 0;
    const officialCoveragePct = realActiveTotal > 0 ? Math.round((bothActive / realActiveTotal) * 1000) / 10 : 0;

    return {
      bothActive,
      onlyReal,
      onlyZup,
      onlyZupExited,
      onlyZupNoEba,
      onlyZupTransfers,
      onlyZupRealProblem,
      subconOnly,
      realActiveTotal,
      zupActiveTotal,
      uniqueGrandTotal,
      bothPctOfTotal,
      onlyRealPctOfTotal,
      onlyZupPctOfTotal,
      officialCoveragePct,
    };
  }, [data?.records]);

  // Powerise-style Semantic Resmi (1C ZUP) vs Real (eBA) Role / Position Comparison
  const roleComparison = useMemo(() => {
    const recs = (data?.records || []).filter((r) => isRecordRealActive(r) && isRecordZupActive(r));
    const q = roleSearch.trim().toLowerCase();

    const uniqueRealRoles = new Set<string>();
    const uniqueOfficialRoles = new Set<string>();
    let matchCount = 0;
    let relatedCount = 0;
    let mismatchCount = 0;
    let missingOfficialCount = 0;

    const pairMap = new Map<
      string,
      {
        key: string;
        realRole: string;
        officialRole: string;
        count: number;
        status: RoleMatchStatus;
        reasonTr: string;
        reasonRu: string;
        regions: Set<string>;
      }
    >();

    const personRows: Array<{
      record: AuditRecord;
      realRole: string;
      officialRole: string;
      ebaOfficialRole: string;
      status: RoleMatchStatus;
      reasonTr: string;
      reasonRu: string;
    }> = [];

    for (const r of recs) {
      if (selectedRegion !== 'ALL' && r.region !== selectedRegion) continue;
      if (selectedProject !== 'ALL' && r.proje_adi !== selectedProject) continue;

      const realRole = String(r.gorev || '—').trim() || '—';
      const officialRole = String(r.zup_position || '—').trim() || '—';
      const ebaOfficialRole = String(r.eba_official_role || '').trim();
      const normReal = normalizeRoleText(realRole);
      const normOff = normalizeRoleText(officialRole);

      if (normReal && normReal !== '—') uniqueRealRoles.add(normReal);
      if (normOff && normOff !== '—') uniqueOfficialRoles.add(normOff);

      const cmp = compareRealAndOfficialRoles(realRole, officialRole);

      if (cmp.status === 'MATCH') matchCount++;
      else if (cmp.status === 'RELATED') relatedCount++;
      else if (cmp.status === 'MISSING') missingOfficialCount++;
      else mismatchCount++;

      if (roleStatusFilter === 'MISMATCH' && cmp.status !== 'MISMATCH' && cmp.status !== 'MISSING') continue;
      if (roleStatusFilter === 'RELATED' && cmp.status !== 'RELATED') continue;
      if (roleStatusFilter === 'MATCH' && cmp.status !== 'MATCH') continue;

      if (q) {
        const hay = `${realRole} ${officialRole} ${ebaOfficialRole} ${cmp.reasonTr} ${cmp.reasonRu} ${r.name} ${r.kiril_name} ${r.sicil_no} ${r.zup_tabel_no} ${r.region} ${r.proje_adi}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      personRows.push({
        record: r,
        realRole,
        officialRole,
        ebaOfficialRole,
        status: cmp.status,
        reasonTr: cmp.reasonTr,
        reasonRu: cmp.reasonRu,
      });

      const pKey = `${normReal}|||${normOff}`;
      const existing = pairMap.get(pKey);
      if (existing) {
        existing.count++;
        if (r.region) existing.regions.add(r.region);
      } else {
        pairMap.set(pKey, {
          key: pKey,
          realRole,
          officialRole,
          count: 1,
          status: cmp.status,
          reasonTr: cmp.reasonTr,
          reasonRu: cmp.reasonRu,
          regions: new Set(r.region ? [r.region] : []),
        });
      }
    }

    const pairs = Array.from(pairMap.values())
      .map((p) => ({
        ...p,
        regionList: Array.from(p.regions).slice(0, 3).join(', '),
      }))
      .sort((a, b) => b.count - a.count);

    return {
      totalBoth: matchCount + relatedCount + mismatchCount + missingOfficialCount,
      matchCount,
      relatedCount,
      mismatchCount,
      missingOfficialCount,
      uniqueRealRoleCount: uniqueRealRoles.size,
      uniqueOfficialRoleCount: uniqueOfficialRoles.size,
      pairs,
      personRows,
    };
  }, [data?.records, selectedRegion, selectedProject, roleSearch, roleStatusFilter]);

  useEffect(() => {
    setRolePage(1);
  }, [roleSearch, roleStatusFilter, roleViewMode, selectedRegion, selectedProject]);

  const rolePageSize = 15;
  const roleTotalPages = Math.max(
    1,
    Math.ceil(
      (roleViewMode === 'summary' ? roleComparison.pairs.length : roleComparison.personRows.length) /
        rolePageSize
    )
  );
  const paginatedRolePairs = useMemo(() => {
    const start = (rolePage - 1) * rolePageSize;
    return roleComparison.pairs.slice(start, start + rolePageSize);
  }, [roleComparison.pairs, rolePage]);
  const paginatedRolePeople = useMemo(() => {
    const start = (rolePage - 1) * rolePageSize;
    return roleComparison.personRows.slice(start, start + rolePageSize);
  }, [roleComparison.personRows, rolePage]);

  // Helper: Build rows for Active Real (eBA) List with last column noting 1C ZUP (Resmi) status
  const buildActiveRealRows = (records: AuditRecord[]) =>
    records
      .filter((r) => isRecordRealActive(r))
      .map((r) => {
        const inZup = isRecordZupActive(r);
        let otherSideStatus = '';
        if (inZup) {
          otherSideStatus =
            r.category === 'FULL_MATCH'
              ? 'Resmide (1C ZUP) Aktif — Tam Eşleşme'
              : `Resmide (1C ZUP) Aktif${r.zup_work_state && r.zup_work_state !== 'Работа' ? ` (${r.zup_work_state})` : ''}`;
        } else {
          otherSideStatus = "1C ZUP'ta Yok (Resmi Kayıt Eksik)";
        }

        return {
          'eBA Sicil No': r.sicil_no,
          '1C ZUP Tabel No': r.zup_tabel_no || '—',
          'Ad Soyad': r.name,
          'Kiril İsim': r.kiril_name || '—',
          Uyruk: r.uyruk,
          Bölge: r.region,
          Proje: r.proje_adi,
          Firma: r.firma,
          'Real Görevi (eBA)': r.gorev || '—',
          'Resmi Görevi (1C ZUP)': r.zup_position || '—',
          'eBA İzin Statüsü': r.eba_permit,
          'eBA İşe Giriş': r.eba_hire_date,
          Pasaport: r.eba_passport,
          İNN: r.eba_inn,
          'eBA Durum': r.eba_status,
          '1C ZUP (Resmi) Durumu': otherSideStatus,
        };
      });

  // Helper: Build rows for Active Official (1C ZUP) List with last column noting eBA (Real) status
  const buildActiveOfficialRows = (records: AuditRecord[]) =>
    records
      .filter((r) => isRecordZupActive(r))
      .map((r) => {
        const inReal = isRecordRealActive(r);
        let otherSideStatus = '';
        if (inReal) {
          otherSideStatus = 'Realde (eBA) Aktif';
        } else if (r.category === 'ZUP_ONLY_NO_EBA') {
          otherSideStatus = "eBA'da Kaydı Yok";
        } else {
          otherSideStatus = `eBA'da Çıkışlı${r.eba_exit_date && r.eba_exit_date !== '—' ? ` (${r.eba_exit_date})` : ''}`;
        }

        return {
          '1C ZUP Tabel No': r.zup_tabel_no || '—',
          'eBA Sicil No': r.sicil_no || '—',
          'Ad Soyad': r.name,
          'Kiril İsim (1C ZUP)': r.kiril_name || '—',
          Uyruk: r.uyruk,
          '1C Resmi Şube (Подразделение)': r.zup_department_tr || r.zup_department || '—',
          'Bölge (eBA)': r.region,
          'Proje (eBA)': r.proje_adi,
          'Resmi Görevi (1C ZUP)': r.zup_position || '—',
          'Real Görevi (eBA)': r.gorev || '—',
          '1C ZUP Statü': r.zup_tax_status || r.zup_permit,
          '1C ZUP İşe Giriş': r.zup_hire_date,
          'Pasaport (ZUP)': r.zup_passport,
          'İNN (ZUP)': r.zup_inn,
          '1C ZUP Durum': r.zup_status,
          'eBA (Real) Durumu': otherSideStatus,
        };
      });

  const handleExportActiveRealExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    const rows = buildActiveRealRows(data.records);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Genel_Aktif_Real_eBA');
    XLSX.writeFile(wb, `Pondera_Genel_Aktif_Real_eBA_Liste_${data.metadata.ebaDate}.xlsx`);
    setShowExportMenu(false);
  };

  const handleExportActiveOfficialExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    const rows = buildActiveOfficialRows(data.records);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Genel_Aktif_Resmi_1CZUP');
    XLSX.writeFile(wb, `Pondera_Genel_Aktif_Resmi_1CZUP_Liste_${data.metadata.zupDate}.xlsx`);
    setShowExportMenu(false);
  };

  const handleExportRoleComparisonExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();
    const statusLabel = (st: RoleMatchStatus) =>
      st === 'MATCH'
        ? 'Uyumlu (Doğru)'
        : st === 'RELATED'
          ? 'Yakın Meslek'
          : st === 'MISSING'
            ? '1C ZUP Görev Boş'
            : 'Uyumsuz / Ceza Riski';

    const summarySheet = roleComparison.pairs.map((p) => ({
      'Real Görev (eBA)': p.realRole,
      'Resmi Görev (1C ZUP Должность)': p.officialRole,
      'Personel Sayısı': p.count,
      'Eşleşme Durumu': statusLabel(p.status),
      'Mantıksal Analiz': p.reasonTr,
      Bölgeler: p.regionList || '—',
    }));
    const peopleSheet = roleComparison.personRows.map(({ record: r, realRole, officialRole, ebaOfficialRole, status, reasonTr }) => ({
      'eBA Sicil No': r.sicil_no,
      '1C ZUP Tabel No': r.zup_tabel_no,
      'Ad Soyad': r.name,
      'Kiril İsim': r.kiril_name,
      Bölge: r.region,
      Proje: r.proje_adi,
      'Real Görev (eBA)': realRole,
      'Resmi Görev (1C ZUP Должность)': officialRole,
      'eBA Resmi / Kart Görevi': ebaOfficialRole || '—',
      'Eşleşme Durumu': statusLabel(status),
      'Mantıksal Analiz': reasonTr,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheet), 'Gorev_Ozet_Karsilastirma');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(peopleSheet), 'Kisi_Bazli_Gorev_Listesi');
    XLSX.writeFile(wb, `Pondera_Resmi_vs_Real_Gorev_Karsilastirma_${data.metadata.zupDate}.xlsx`);
  };

  const handleExportFilteredTable = () => {
    if (!data || filteredRecords.length === 0) return;
    const isRuLang = lang === 'ru';
    const rows = filteredRecords.map((r, idx) =>
      isRuLang
        ? {
            '№': idx + 1,
            'Таб. № (eBA)': r.sicil_no || '',
            'Таб. № (1С ЗУП)': r.zup_tabel_no || '',
            'ФИО (eBA)': r.name || '',
            'ФИО (1С ЗУП)': r.kiril_name || '',
            Гражданство: r.uyruk || '',
            Регион: r.region || '',
            Объект: r.proje_adi || '',
            'Подразделение (1С)': r.zup_department || r.zup_department_tr || '',
            Компания: r.firma || '',
            'Должность (eBA)': r.gorev || '',
            'Должность (1С ЗУП)': r.zup_position || '',
            'Статус eBA': r.eba_status || '',
            'Статус 1С ЗУП': r.zup_status || '',
            'Разрешение (eBA)': r.eba_permit || '',
            'Разрешение (1С ЗУП)': r.zup_permit || r.zup_tax_status || '',
            'Паспорт (eBA)': r.eba_passport || '',
            'Паспорт (1С ЗУП)': r.zup_passport || '',
            'ИНН (eBA)': r.eba_inn || '',
            'ИНН (1С ЗУП)': r.zup_inn || '',
            'Дата приёма (eBA)': r.eba_hire_date || '',
            'Дата приёма (1С ЗУП)': r.zup_hire_date || '',
            'Комментарий / Расхождение': (r.diffDetailsRu || r.diffDetailsTr || []).join(' | '),
          }
        : {
            '№': idx + 1,
            'eBA Sicil No': r.sicil_no || '',
            '1C ZUP Tabel No': r.zup_tabel_no || '',
            'Ad Soyad (eBA)': r.name || '',
            'Kiril İsim (1C ZUP)': r.kiril_name || '',
            Uyruk: r.uyruk || '',
            Bölge: r.region || '',
            Proje: r.proje_adi || '',
            '1C Resmi Şube': r.zup_department_tr || r.zup_department || '',
            Firma: r.firma || '',
            'Real Görev (eBA)': r.gorev || '',
            'Resmi Görev (1C ZUP)': r.zup_position || '',
            'eBA Durum': r.eba_status || '',
            '1C ZUP Durum': r.zup_status || '',
            'eBA İzin Türü': r.eba_permit || '',
            '1C ZUP İzin / Statü': r.zup_permit || r.zup_tax_status || '',
            'Pasaport (eBA)': r.eba_passport || '',
            'Pasaport (1C ZUP)': r.zup_passport || '',
            'İNN (eBA)': r.eba_inn || '',
            'İNN (1C ZUP)': r.zup_inn || '',
            'eBA İşe Giriş': r.eba_hire_date || '',
            '1C ZUP İşe Giriş': r.zup_hire_date || '',
            'Not / Fark Detayı': (r.diffDetailsTr || r.diffDetailsRu || []).join(' | '),
          }
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Sverka_Filtered');
    const filterTag = selectedFilter || 'ALL';
    XLSX.writeFile(
      wb,
      `Pondera_Sverka_${filterTag}_${filteredRecords.length}_${data.metadata.zupDate}.xlsx`
    );
  };

  const handleExportExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();

    // Sheet 1: Executive Summary
    const s = data.summary;
    const summaryRows = [
      {
        Metrik: 'eBA Real Veri Tarihi & Saati',
        Deger: data.metadata.ebaDateTime || data.metadata.ebaDate,
        Aciklama: 'Canlı eBA sistemindeki son personel listesi güncellenme zamanı (MSK)',
      },
      {
        Metrik: '1C ZUP Resmi Liste Tarihi & Saati',
        Deger: data.metadata.zupDateTime || data.metadata.zupDate,
        Aciklama: data.metadata.isZupOutdated
          ? 'UYARI: 1C ZUP listesi eBA tarihinden eskidir, güncellenmesi gerekir'
          : 'Güncel',
      },
      {
        Metrik: 'Real (eBA) Aktif Toplam Kadro',
        Deger: s.realActiveTotal,
        Aciklama: `Pondera Ana Kadro: ${s.realActiveMainFirm} | Taşeron: ${s.realActiveSubcon}`,
      },
      {
        Metrik: '1C ZUP Resmi Aktif Kadro',
        Deger: s.zupOfficialTotal,
        Aciklama: data.metadata.zupSourceFile,
      },
      {
        Metrik: 'Hem Realde Aktif Hem Resmide (1C ZUP) Çalışan',
        Deger: s.matchedActiveBoth,
        Aciklama: `Ana Kadroda Resmi Oran: %${s.matchedActiveRateMainFirm} | Tüm Sahada: %${s.matchedActiveRateAll}`,
      },
      {
        Metrik: '1C ZUPta Aktif Görünüp Realde (eBA) ÇIKIŞ Yapılmış',
        Deger: s.zupActiveButRealExited,
        Aciklama: 'Kritik: Sahadan ayrılmış ancak 1C ZUP resmi çıkışı düşülmemiş personel',
      },
      {
        Metrik: 'Realde (Pondera Ana Kadro) Aktif Olup 1C ZUPta Olmayan',
        Deger: s.realActiveNotInZupMainFirm,
        Aciklama: `${data.metadata.zupDate.slice(0, 5)} sonrası yeni işe giren: ${s.realActiveNotInZupRecentHire}`,
      },
      {
        Metrik: 'Realde (Taşeron) Aktif Olup 1C ZUPta Olmayan',
        Deger: s.realActiveNotInZupSubcon,
        Aciklama: 'Taşeron firma bordrosundaki personeller',
      },
      {
        Metrik: 'Sadece 1C ZUPta Kaydı Olup eBAda Hiç Olmayan',
        Deger: s.zupOnlyNotInRealDB,
        Aciklama: 'eBA veritabanında sicil/isim kaydı bulunmayanlar',
      },
      {
        Metrik: 'Pasaport Numarası Uyuşmazlığı',
        Deger: s.discrepancyCounts.passportMismatch,
        Aciklama: '1C ZUP ve eBA pasaport numaraları farklı olanlar',
      },
      {
        Metrik: 'Çalışma / Vergi Statüsü Farkı (VKS / Patent / RNR)',
        Deger: s.discrepancyCounts.permitStatusMismatch,
        Aciklama: '1C ZUP statüsü ile eBA izin türü farklı olanlar',
      },
      {
        Metrik: 'İNN Numarası Farklı Olanlar',
        Deger: s.discrepancyCounts.innMismatch,
        Aciklama: '1C ZUP ve eBA İNN numarası uyuşmayanlar',
      },
      {
        Metrik: '1C ZUPta İNN Var / eBAda İNN Eksik',
        Deger: s.discrepancyCounts.missingInnInEba,
        Aciklama: '1C ZUPtan eBAya aktarılması gereken İNN numaraları',
      },
      {
        Metrik: 'Sicil No Format Farkı (Nokta / Harf Eki)',
        Deger: s.discrepancyCounts.sicilFormatDiff,
        Aciklama: 'Örn: 922844. veya 911615а gibi sicil yazım farkları',
      },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), '1_Genel_Mutabakat');

    // Sheet 2: ZUP Active but Real Exited
    const exitedInReal = data.records
      .filter((r) => r.category === 'ZUP_ACTIVE_REAL_EXIT')
      .map((r) => ({
        'eBA Sicil No': r.sicil_no,
        '1C ZUP Tabel No': r.zup_tabel_no,
        'Ad Soyad': r.name,
        'Kiril İsim (1C ZUP)': r.kiril_name,
        Uyruk: r.uyruk,
        Bölge: r.region,
        Proje: r.proje_adi,
        '1C Resmi Şube (Подразделение)': r.zup_department_tr || r.zup_department || '—',
        '1C Durum (Состояние)': r.zup_work_state || 'Работа',
        Firma: r.firma,
        'eBA Durum': r.eba_status,
        'eBA Çıkış Tarihi': r.eba_exit_date,
        '1C ZUP Statü': r.zup_tax_status,
        'Pasaport (eBA)': r.eba_passport,
        'Pasaport (ZUP)': r.zup_passport,
        'Tespit Edilen Fark': r.diffDetailsTr.join(' | '),
      }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exitedInReal), '2_ZUP_Aktif_Real_Cikis');

    // Sheet 3: Real Main Firm Active but Missing in ZUP
    const missingMain = data.records
      .filter((r) => r.category === 'REAL_ACTIVE_NO_ZUP_MAIN')
      .map((r) => ({
        'eBA Sicil No': r.sicil_no,
        'Ad Soyad': r.name,
        'Kiril İsim': r.kiril_name,
        Uyruk: r.uyruk,
        Bölge: r.region,
        Proje: r.proje_adi,
        Firma: r.firma,
        Görevi: r.gorev,
        'eBA İzin Türü': r.eba_permit,
        'eBA İşe Giriş': r.eba_hire_date,
        Pasaport: r.eba_passport,
        İNN: r.eba_inn,
        Açıklama: r.diffDetailsTr.join(' | '),
      }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(missingMain), '3_AnaKadro_ZUP_Eksik');

    // Sheet 4: Data Discrepancies (Passport, Permit, INN, DOB)
    const dataDiffs = data.records
      .filter(
        (r) =>
          r.diffFlags.includes('PASSPORT_DIFF') ||
          r.diffFlags.includes('PERMIT_DIFF') ||
          r.diffFlags.includes('INN_DIFF') ||
          r.diffFlags.includes('DOB_DIFF') ||
          r.category === 'ZUP_ONLY_NO_EBA'
      )
      .map((r) => ({
        'eBA Sicil': r.sicil_no,
        'ZUP Tabel No': r.zup_tabel_no,
        'Ad Soyad': r.name,
        'Kiril İsim': r.kiril_name,
        Bölge: r.region,
        'eBA Statü': r.eba_permit,
        'ZUP Statü': r.zup_permit,
        'eBA Pasaport': r.eba_passport,
        'ZUP Pasaport': r.zup_passport,
        'eBA İNN': r.eba_inn,
        'ZUP İNN': r.zup_inn,
        'Uyuşmazlık Detayı': r.diffDetailsTr.join(' | '),
      }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dataDiffs), '4_Veri_Uyusmazliklari');

    // Sheet 5: Region Summary
    const regRows = data.byRegion.map((r) => ({
      Bölge: r.region,
      'Real (eBA) Aktif': r.realActive,
      'Resmide (1C ZUP) Çalışan': r.inZupOfficial,
      'Resmi Çalışma Oranı (%)': `%${r.officialRatePct}`,
      'Pondera Ana Kadro ZUP Eksik': r.missingMainFirm,
      'Taşeron (ZUP Dışı)': r.missingSubcon,
      'ZUP Aktif / Real Çıkış': r.zupActiveRealExit,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(regRows), '5_Bolge_Bazli_Mutabakat');

    // Sheet 6: All Matched Active Personnel (FULL_MATCH + DATA_DIFF + SITE_TRANSFER_PERMIT_CHECK)
    const matchedRows = data.records
      .filter(
        (r) =>
          r.category === 'FULL_MATCH' ||
          r.category === 'DATA_DIFF' ||
          r.category === 'SITE_TRANSFER_PERMIT_CHECK'
      )
      .map((r) => ({
        'eBA Sicil No': r.sicil_no,
        '1C ZUP Tabel No': r.zup_tabel_no,
        'Ad Soyad': r.name,
        'Kiril İsim (1C ZUP)': r.kiril_name,
        Uyruk: r.uyruk,
        Bölge: r.region,
        Proje: r.proje_adi,
        '1C Resmi Şube (Подразделение)': r.zup_department_tr || r.zup_department || '—',
        Firma: r.firma,
        Görevi: r.gorev,
        'eBA Durum': r.eba_status,
        '1C ZUP Durum': r.zup_status,
        'eBA İzin Türü': r.eba_permit,
        '1C ZUP Statü': r.zup_tax_status,
        'Eşleşme Durumu':
          r.category === 'FULL_MATCH'
            ? 'Tam Eşleşme (%100)'
            : r.category === 'SITE_TRANSFER_PERMIT_CHECK'
              ? 'Şantiye Transferi (ZUP Aktif)'
              : 'Eşleşti (Veri Farkı Var)',
        'Eşleşme Yöntemi': r.matchMethod,
        'eBA İşe Giriş': r.eba_hire_date,
        '1C ZUP İşe Giriş': r.zup_hire_date,
        'Pasaport (eBA)': r.eba_passport,
        'Pasaport (ZUP)': r.zup_passport,
        'İNN (eBA)': r.eba_inn,
        'İNN (ZUP)': r.zup_inn,
        'Not / Detay': r.diffDetailsTr.join(' | '),
      }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(matchedRows), '6_Eslesmis_Aktif_Kadro');

    // Sheet 7: Genel Aktif Real Liste (eBA) with 1C ZUP status in last column
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(buildActiveRealRows(data.records)),
      '7_Genel_Aktif_Real_eBA'
    );

    // Sheet 8: Genel Aktif Resmi Liste (1C ZUP) with eBA Real status in last column
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(buildActiveOfficialRows(data.records)),
      '8_Genel_Aktif_Resmi_1CZUP'
    );

    XLSX.writeFile(
      wb,
      `Pondera_1C_ZUP_vs_eBA_Real_Karsilastirma_${data.metadata.zupDate}_vs_${data.metadata.ebaDate}.xlsx`
    );
    setShowExportMenu(false);
  };

  if (loading && !data) {
    return (
      <div className="p-6 lg:p-8 max-w-7xl mx-auto space-y-4">
        <div className="p-8 rounded-3xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 flex items-center justify-center gap-3 text-slate-600 dark:text-slate-300 text-sm">
          <RefreshCw className="w-5 h-5 animate-spin text-indigo-500" />
          <span>
            {lang === 'ru'
              ? 'Выполняется перекрестная сверка базы 1С ЗУП (Официальная) и eBA (Реальная)...'
              : '1C ZUP (Resmi) ve eBA (Real) personel veritabanları çapraz karşılaştırılıyor...'}
          </span>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { metadata, summary, byRegion, byPermitStatus } = data;
  const dc = summary.discrepancyCounts;

  const filterCards: {
    id: FilterCategory;
    titleTr: string;
    titleRu: string;
    subTr: string;
    subRu: string;
    count: number;
    tone: 'rose' | 'amber' | 'indigo' | 'cyan' | 'emerald' | 'slate';
  }[] = [
      {
        id: 'ZUP_ACTIVE_REAL_EXIT',
        titleTr: "1C ZUP'ta Aktif / Real'de Çıkış",
        titleRu: 'В 1С ЗУП Активен / В eBA Уволен',
        subTr: 'Resmi 1C ZUP çıkışı düşülmeli',
        subRu: 'Уволен на объекте (оформить в ЗУП)',
        count: poolStats.onlyZupExited,
        tone: 'rose',
      },
      {
        id: 'REAL_ACTIVE_NO_ZUP_MAIN',
        titleTr: "Real'de Aktif / 1C ZUP'ta Yok",
        titleRu: 'В eBA Активен / Нет в 1С ЗУП',
        subTr: `${summary.realActiveNotInZupRecentHire} kişi ${metadata.zupDate.slice(0, 5)} sonrası yeni giriş`,
        subRu: `${summary.realActiveNotInZupRecentHire} чел. приняты после ${metadata.zupDate.slice(0, 5)}`,
        count: summary.realActiveNotInZupMainFirm,
        tone: 'amber',
      },
      {
        id: 'REAL_ACTIVE_NO_ZUP_SUBCON',
        titleTr: 'Taşeron Personel (1C ZUP Dışı)',
        titleRu: 'Субподрядчики (вне 1С ЗУП)',
        subTr: 'Oran ve analitiklerden hariç tutulur',
        subRu: 'Исключены из расчёта % и аналитики',
        count: poolStats.subconOnly,
        tone: 'slate',
      },
      {
        id: 'ZUP_ONLY_NO_EBA',
        titleTr: "Sadece 1C ZUP'ta Var (eBA Yok)",
        titleRu: 'Только в 1С ЗУП (Нет в eBA)',
        subTr: "eBA sisteminde hiç kaydı bulunmayanlar",
        subRu: 'Отсутствуют в базе данных eBA',
        count: dc.zupOnlyNoEba,
        tone: 'rose',
      },
      {
        id: 'PASSPORT_DIFF',
        titleTr: 'Pasaport Numarası Farklı',
        titleRu: 'Расхождение № паспорта',
        subTr:
          metadata.hasZupPassportColumn === false
            ? 'Mevcut ZUP raporunda Pasaport sütunu yok'
            : 'ZUP ve eBA pasaport no uyuşmayanlar',
        subRu:
          metadata.hasZupPassportColumn === false
            ? 'В текущей выгрузке ЗУП нет столбца Паспорт'
            : 'Номера паспортов в ЗУП и eBA не совпадают',
        count: dc.passportMismatch,
        tone: 'amber',
      },
      {
        id: 'PERMIT_DIFF',
        titleTr: 'Çalışma / Vergi Statüsü Farklı',
        titleRu: 'Разный статус (ВКС/Патент/РНР)',
        subTr: 'VKS, Patent, RNR veya Rezident farkı',
        subRu: 'Несовпадение статуса налогоплательщика',
        count: dc.permitStatusMismatch,
        tone: 'amber',
      },
      {
        id: 'INN_DIFF',
        titleTr: 'İNN Numarası Uyuşmazlığı',
        titleRu: 'Несовпадение ИНН',
        subTr:
          metadata.hasZupInnColumn === false
            ? 'Mevcut ZUP raporunda İNN sütunu yok'
            : `+${dc.missingInnInEba} kişide eBA İNN alanı boş`,
        subRu:
          metadata.hasZupInnColumn === false
            ? 'В текущей выгрузке ЗУП нет столбца ИНН'
            : `+у ${dc.missingInnInEba} чел. пустой ИНН в eBA`,
        count: dc.innMismatch,
        tone: 'amber',
      },
      {
        id: 'SICIL_FORMAT',
        titleTr: 'Sicil No Yazım / Format Farkı',
        titleRu: 'Формат табельного номера',
        subTr: 'Nokta veya harf eki farkı (922844. / 911615а)',
        subRu: 'Точка или буква в таб. номере ЗУП',
        count: dc.sicilFormatDiff,
        tone: 'indigo',
      },
      {
        id: 'DOB_KIRIL_DIFF',
        titleTr: 'Doğum Tarihi / Kiril İsim Farkı',
        titleRu: 'Дата рождения / ФИО (кир.)',
        subTr: `${dc.birthDateMismatch} doğum tarihi • ${dc.kirilNameDiff} Kiril yazım`,
        subRu: `${dc.birthDateMismatch} дат рожд. • ${dc.kirilNameDiff} ФИО`,
        count: dc.birthDateMismatch + dc.kirilNameDiff,
        tone: 'cyan',
      },
      {
        id: 'FULL_MATCH',
        titleTr: '%100 Tam Uyumlu Personel',
        titleRu: '100% Полное совпадение',
        subTr: 'Sicil, durum ve kimlik verileri tam eşleşen',
        subRu: 'Все реквизиты полностью совпадают',
        count: summary.matchedActiveBoth - summary.totalMatchedWithDataDiff,
        tone: 'emerald',
      },
    ];

  return (
    <div className="p-3 sm:p-4 lg:p-5 space-y-4 font-normal max-w-[1440px] mx-auto">
      {/* COMPACT TOP HEADER (MAX 2-3 LINES), COLLAPSIBLE EXPLANATION & ANIMATED WARNING POPUP TRIGGER */}
      <div className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-100/85 via-emerald-50/45 to-white dark:from-[#0F172A] dark:via-[#131C31] dark:to-indigo-950/70 border border-emerald-200/80 dark:border-indigo-900/60 text-slate-900 dark:text-white shadow-2xs space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Left: Compact Icon + Single-Line Title + Collapsible Info Toggle */}
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600/10 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center shrink-0">
              <Scale className="w-4 h-4" />
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h1 className="text-base sm:text-lg font-normal tracking-tight text-slate-900 dark:text-white truncate">
                {lang === 'ru'
                  ? 'Сверка 1С ЗУП (Офиц.) и eBA (Реал)'
                  : '1C ZUP (Resmi) & eBA (Real) Karşılaştırma'}
              </h1>
              <span className="px-2 py-0.5 text-[10.5px] rounded-full bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-400/30 whitespace-nowrap">
                {lang === 'ru' ? 'Перекрестный аудит' : 'Çapraz Denetim'}
              </span>
              <button
                type="button"
                onClick={() => setShowExplanation((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-indigo-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-[11px] transition-all cursor-pointer whitespace-nowrap"
              >
                <Info className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>{lang === 'ru' ? 'Описание и метод' : 'Açıklama & Nasıl Çalışır?'}</span>
                {showExplanation ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                )}
              </button>
            </div>
          </div>

          {/* Right: Animated Outdated Warning Button + Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Animated Warning Trigger (Opens Popup Modal on Click) */}
            {metadata.isZupOutdated && (
              <button
                type="button"
                onClick={() => setShowOutdatedModal(true)}
                className="relative flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-100/90 hover:bg-amber-200/80 dark:bg-amber-950/90 dark:hover:bg-amber-900/80 border border-amber-400 dark:border-amber-600 text-amber-900 dark:text-amber-200 text-xs transition-all cursor-pointer shadow-2xs ring-2 ring-amber-400/40 animate-pulse"
                title={
                  lang === 'ru'
                    ? 'Нажмите для просмотра деталей предупреждения об актуальности списка 1С ЗУП'
                    : 'Uyarı detayını görmek için tıklayın'
                }
              >
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-500 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-600 dark:bg-amber-400" />
                </span>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 animate-bounce" />
                <span className="whitespace-nowrap">
                  {lang === 'ru'
                    ? `Обновить ЗУП (${metadata.zupDate})`
                    : `Liste Güncelleme Uyarısı (${metadata.zupDate})`}
                </span>
              </button>
            )}

            {/* Hidden file input for 1C ZUP Excel Upload */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleUploadZupExcel}
              className="hidden"
            />

            <button
              type="button"
              disabled={uploading}
              onClick={() => {
                if (user?.role === 'viewer') {
                  showPermissionDenied({
                    actionLabelTr: '1C ZUP Excel Listesi Yükleme',
                    actionLabelRu: 'Загрузка списка 1С ЗУП',
                  });
                  return;
                }
                fileInputRef.current?.click();
              }}
              className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-300 dark:border-indigo-400/40 bg-indigo-100/85 hover:bg-indigo-200/80 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 disabled:opacity-60 text-indigo-950 dark:text-indigo-100 font-semibold text-xs transition-all cursor-pointer shadow-2xs whitespace-nowrap"
            >
              {uploading ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-indigo-700 dark:text-indigo-300" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300" />
              )}
              <span>
                {uploading
                  ? lang === 'ru'
                    ? 'Загрузка...'
                    : 'Yükleniyor...'
                  : lang === 'ru'
                    ? 'Загрузить 1С ЗУП (.xlsx)'
                    : '1C ZUP Listesi Yükle (.xlsx)'}
              </span>
            </button>

            <button
              type="button"
              disabled={sendingTelegram}
              onClick={handleSendTelegramSummary}
              className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-300 dark:border-sky-500/40 bg-sky-100/85 hover:bg-sky-200/80 dark:bg-sky-500/20 dark:hover:bg-sky-500/30 disabled:opacity-60 text-sky-950 dark:text-sky-100 font-semibold text-xs transition-all cursor-pointer shadow-2xs whitespace-nowrap"
              title={
                lang === 'ru'
                  ? 'Отправить сводку расхождений в группу Telegram'
                  : 'Fark özetini Telegram grubuna gönder'
              }
            >
              {sendingTelegram ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-700 dark:text-sky-300" />
              ) : (
                <Send className="w-3.5 h-3.5 text-sky-700 dark:text-sky-300" />
              )}
              <span>{lang === 'ru' ? 'В Telegram' : 'Telegram’a Gönder'}</span>
            </button>

            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setShowExportMenu((prev) => !prev)}
                className="flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/85 hover:bg-emerald-200/80 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-950 dark:text-emerald-100 font-semibold text-xs transition-all cursor-pointer shadow-2xs whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
                <span>{lang === 'ru' ? 'Скачать Excel (.xlsx)' : 'Excel İndir (.xlsx)'}</span>
                <ChevronDown className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-300" />
              </button>

              {showExportMenu && (
                <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden z-50">
                  <div className="px-3.5 py-2.5 bg-emerald-50/80 dark:bg-emerald-950/50 border-b border-emerald-100 dark:border-slate-700 text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
                    {lang === 'ru' ? 'Выберите список для выгрузки Excel' : 'İndirilecek Excel Listesini Seçin'}
                  </div>
                  <div className="p-2 space-y-1">
                    <button
                      type="button"
                      onClick={handleExportActiveRealExcel}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors cursor-pointer flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>{lang === 'ru' ? 'Общий активный список eBA (Real)' : 'Genel Aktif Real Liste (eBA)'}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {lang === 'ru'
                            ? 'В последнем столбце указан статус в 1С ЗУП'
                            : 'Son kolonda 1C ZUP (Resmi) durumu not edilir'}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 text-[10.5px] font-bold shrink-0">
                        {poolStats.realActiveTotal.toLocaleString('tr-TR')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportActiveOfficialExcel}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          <span>{lang === 'ru' ? 'Общий активный список 1С ЗУП (Офиц.)' : 'Genel Aktif Resmi Liste (1C ZUP)'}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {lang === 'ru'
                            ? 'В последнем столбце указан статус в eBA (Real)'
                            : 'Son kolonda eBA (Real) durumu not edilir'}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 text-[10.5px] font-bold shrink-0">
                        {poolStats.zupActiveTotal.toLocaleString('tr-TR')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowExportMenu(false);
                        handleExportRoleComparisonExcel();
                      }}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors cursor-pointer flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          <FileSpreadsheet className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>{lang === 'ru' ? 'Сравнение должностей (Офиц. ↔ Реал)' : 'Resmi ↔ Real Görev Karşılaştırması'}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {lang === 'ru'
                            ? 'Сводка должностей и список по сотрудникам'
                            : 'Görev özet eşleşmesi ve kişi bazlı liste'}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10.5px] font-bold shrink-0">
                        {roleComparison.totalBoth.toLocaleString('tr-TR')}
                      </span>
                    </button>

                    <div className="border-t border-slate-100 dark:border-slate-800 my-1" />

                    <button
                      type="button"
                      onClick={handleExportExcel}
                      className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                          <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span>{lang === 'ru' ? 'Полный отчёт сверки (8 листов)' : 'Tüm Mutabakat Raporu (8 Sayfa)'}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {lang === 'ru'
                            ? 'Включает оба активных списка и все расхождения'
                            : 'Genel Aktif Real + Resmi listeler ve tüm farklar dahil'}
                        </div>
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Collapsible Explanation Panel (Closed by Default) */}
        {showExplanation && (
          <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-slate-900/80 border border-indigo-200/70 dark:border-indigo-900/60 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-indigo-700 dark:text-indigo-300">
                {lang === 'ru'
                  ? 'Как работает сверка 1С ЗУП (Официальная база) и eBA (Реальная база)?'
                  : '1C ZUP (Resmi Bordro) ve eBA (Real Saha) Çapraz Karşılaştırma Sistemi Nasıl Çalışır?'}
              </span>
              <button
                type="button"
                onClick={() => setShowExplanation(false)}
                className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                {lang === 'ru' ? 'Скрыть ✕' : 'Kapat ✕'}
              </button>
            </div>
            <p className="leading-relaxed text-[11.5px]">
              {lang === 'ru'
                ? '1) На первом шаге определяется, сколько из текущих активных сотрудников eBA официально трудоустроены в 1С ЗУП. 2) Выявляются критические расхождения: сотрудники, уволенные на площадке (в eBA статус "Çıkış"), но продолжающие числиться активными в 1С ЗУП, а также сотрудники основного штата Pondera без записи в 1С ЗУП. 3) На последнем шаге проверяются несовпадения в паспортах, ИНН, налоговых статусах (ВКС/Патент/РНР), датах рождения и формате табельных номеров. В дальнейшем загрузка из 1С ЗУП будет автоматизирована через API.'
                : '1) İlk adımda sahada (eBA Real) aktif çalışan personelin kaçının 1C ZUP resmi bordrosunda kayıtlı olduğu analiz edilir. 2) Sahadan çıkış yaptığı halde 1C ZUP resmi sistemde hala aktif görünenler ile Pondera ana kadroda olup 1C ZUP kaydı bulunmayanlar tespit edilir. 3) Son adımda eşleşen personellerin pasaport no, İNN, çalışma/vergi statüsü (VKS/Patent/RNR), doğum tarihi ve sicil formatı farkları listelenir. Günlük eksik evrak raporunu takiben fark özeti Telegram grubuna otomatik iletilir.'}
            </p>
          </div>
        )}

        {/* Status / Notification Feedback Banner */}
        {bannerMessage && (
          <div
            className={`px-3.5 py-2 rounded-xl text-xs flex items-center justify-between border ${bannerMessage.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
              : bannerMessage.type === 'error'
                ? 'bg-rose-50 dark:bg-rose-950/70 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
                : 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800'
              }`}
          >
            <span>{bannerMessage.text}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              className="text-[11px] underline ml-4 cursor-pointer"
            >
              {lang === 'ru' ? 'Закрыть' : 'Kapat'}
            </button>
          </div>
        )}
      </div>

      {/* POPUP MODAL FOR OUTDATED 1C ZUP LIST WARNING */}
      {showOutdatedModal && (
        <div
          onClick={() => setShowOutdatedModal(false)}
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#131C31] border border-amber-300 dark:border-amber-700/80 shadow-2xl p-5 space-y-4 text-slate-900 dark:text-white"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-100 dark:bg-amber-500/20 border border-amber-300 dark:border-amber-500/40 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base text-slate-900 dark:text-white">
                    {lang === 'ru'
                      ? 'Требуется обновление списка 1С ЗУП'
                      : '1C ZUP Resmi Liste Güncelleme Uyarısı'}
                  </h3>
                  <span className="text-[11px] text-amber-700 dark:text-amber-300">
                    {lang === 'ru' ? 'Разница в датах выгрузки баз данных' : 'Veri Tarihleri Arasında Fark Tespit Edildi'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOutdatedModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-300">
                  {lang === 'ru' ? 'Текущий список 1С ЗУП (Офиц.):' : 'Mevcut 1C ZUP Resmi Liste Tarihi:'}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-400/40">
                  {metadata.zupDate}
                  {metadata.zupTime ? ` • ${metadata.zupTime}` : ''} ({summary.zupOfficialTotal.toLocaleString('tr-TR')}{' '}
                  {lang === 'ru' ? 'чел.' : 'Kişi'})
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-300">
                  {lang === 'ru' ? 'Реальная база eBA (Актив):' : 'Canlı eBA (Real) Liste Tarihi:'}
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-400/40">
                  {metadata.ebaDate}
                  {metadata.ebaTime ? ` • ${metadata.ebaTime}` : ''} ({summary.realActiveTotal.toLocaleString('tr-TR')}{' '}
                  {lang === 'ru' ? 'чел.' : 'Kişi'})
                </span>
              </div>
              <div className="pt-1 border-t border-amber-200/70 dark:border-amber-800/60 text-[11px] text-slate-600 dark:text-slate-300">
                {lang === 'ru' ? 'Файл источника:' : 'Yüklü ZUP Dosyası:'}{' '}
                <span className="text-slate-900 dark:text-white">{metadata.zupSourceFile}</span>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {lang === 'ru'
                ? `В системе загружен список eBA от ${metadata.ebaDate}, тогда как официальная выгрузка из 1С ЗУП датирована ${metadata.zupDate}. Для 100% точной сверки недавно принятых и уволенных сотрудников рекомендуется загрузить свежий Excel-файл из 1С ЗУП.`
                : `Sistemde şu an ${metadata.ebaDate} tarihli Real eBA personel listesi yüklüdür; ancak 1C ZUP resmi personel listesi ${metadata.zupDate} tarihlidir. Son günlerdeki işe giriş ve çıkışların tam mutabakatı için güncel 1C ZUP Excel listesinin yüklenmesi gerekmektedir.`}
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowOutdatedModal(false);
                  if (user?.role === 'viewer') {
                    showPermissionDenied({
                      actionLabelTr: '1C ZUP Excel Listesi Yükleme',
                      actionLabelRu: 'Загрузка списка 1С ЗУП',
                    });
                    return;
                  }
                  fileInputRef.current?.click();
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-300 dark:border-indigo-400/40 bg-indigo-100/85 hover:bg-indigo-200/80 dark:bg-indigo-500/20 dark:hover:bg-indigo-500/30 text-indigo-950 dark:text-indigo-100 font-semibold text-xs cursor-pointer transition-all shadow-2xs"
              >
                <Upload className="w-3.5 h-3.5 text-indigo-700 dark:text-indigo-300" />
                <span>
                  {lang === 'ru' ? 'Загрузить новый список 1С ЗУП' : 'Yeni 1C ZUP Listesi Yükle (.xlsx)'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowOutdatedModal(false)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs cursor-pointer transition-all"
              >
                {lang === 'ru' ? 'Понятно' : 'Anladım / Kapat'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          ADIM 1: MEVCUT ÇALIŞANLARIN KAÇI RESMİDE (1C ZUP) ÇALIŞIYOR?
      ===================================================================== */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px]">
              {lang === 'ru' ? 'ШАГ 1' : '1. ANALİZ ADIMI'}
            </span>
            <h2 className="text-sm sm:text-base text-slate-900 dark:text-white">
              {lang === 'ru'
                ? 'Общая сверка штата: сколько из текущих сотрудников работают официально в 1С ЗУП?'
                : 'Genel Kadro Mutabakatı: Mevcut Çalışanların Kaçı Resmide (1C ZUP) Çalışıyor?'}
            </h2>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {lang === 'ru'
              ? `Источник ЗУП: ${metadata.zupSourceFile} (${metadata.zupDate}${metadata.zupTime ? ` • ${metadata.zupTime}` : ''}) ↔ База eBA (${metadata.ebaDate}${metadata.ebaTime ? ` • ${metadata.ebaTime}` : ''})`
              : `1C ZUP Kaynak: ${metadata.zupSourceFile} (${metadata.zupDate}${metadata.zupTime ? ` • ${metadata.zupTime}` : ''}) ↔ Real eBA (${metadata.ebaDate}${metadata.ebaTime ? ` • ${metadata.ebaTime}` : ''})`}
          </span>
        </div>

        {/* 5 Executive Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Card 1: Real Active */}
          <div
            onClick={() => {
              setSelectedPermitKey('ALL');
              setSelectedFilter('ALL_REAL_ACTIVE');
              scrollToTable();
            }}
            className="p-4 rounded-2xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-500 transition-all cursor-pointer shadow-2xs space-y-1.5"
          >
            <div className="flex items-start justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="pt-0.5">{lang === 'ru' ? 'РЕАЛЬНЫЙ АКТИВ (eBA)' : 'REAL (eBA) AKTİF KADRO'}</span>
              <div className="flex flex-col items-end px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[10px] leading-tight shrink-0">
                <span className="font-semibold">{metadata.ebaDate}</span>
                {metadata.ebaTime && (
                  <span className="inline-flex items-center gap-0.5 text-[9.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                    <Clock className="w-2.5 h-2.5" />
                    {metadata.ebaTime}
                  </span>
                )}
              </div>
            </div>
            <div className="text-2xl text-slate-900 dark:text-white">
              {poolStats.realActiveTotal.toLocaleString('tr-TR')}
              <span className="text-xs text-slate-400 ml-1">{lang === 'ru' ? 'чел.' : 'Kişi'}</span>
            </div>
            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <span className="text-emerald-600 dark:text-emerald-400">
                {lang === 'ru' ? 'В ЗУП:' : 'Resmide (ZUP):'} {poolStats.bothActive.toLocaleString('tr-TR')}
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                {lang === 'ru' ? 'Нет в ЗУП:' : "ZUP'ta Yok:"} {poolStats.onlyReal.toLocaleString('tr-TR')}
              </span>
            </div>
          </div>

          {/* Card 2: 1C ZUP Official Total */}
          <div
            onClick={() => {
              setSelectedPermitKey('ALL');
              setSelectedFilter('ALL_ZUP_ACTIVE');
              scrollToTable();
            }}
            className="p-4 rounded-2xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-500 transition-all cursor-pointer shadow-2xs space-y-1.5"
          >
            <div className="flex items-start justify-between gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="pt-0.5">{lang === 'ru' ? 'ОФИЦИАЛЬНЫЙ ШТАТ (1С ЗУП)' : '1C ZUP RESMİ KADRO'}</span>
              <div className="flex flex-col items-end px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30 text-[10px] leading-tight shrink-0">
                <span className="font-semibold">{metadata.zupDate}</span>
                {metadata.zupTime && (
                  <span className="inline-flex items-center gap-0.5 text-[9.5px] text-amber-700/90 dark:text-amber-300/90 mt-0.5">
                    <Clock className="w-2.5 h-2.5" />
                    {metadata.zupTime}
                  </span>
                )}
              </div>
            </div>
            <div className="text-2xl text-indigo-600 dark:text-indigo-400">
              {poolStats.zupActiveTotal.toLocaleString('tr-TR')}
              <span className="text-xs text-slate-400 ml-1">{lang === 'ru' ? 'чел.' : 'Kişi'}</span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/80">
              <span>
                {lang === 'ru' ? 'Актив в обоих:' : 'Aktif Eşleşen:'}{' '}
                <strong className="text-slate-800 dark:text-slate-200 font-normal">
                  {poolStats.bothActive.toLocaleString('tr-TR')}
                </strong>
              </span>
              <span>
                {lang === 'ru' ? 'Только ЗУП:' : 'Tek Taraflı:'}{' '}
                <strong className="text-rose-600 dark:text-rose-400 font-normal">
                  {poolStats.onlyZup.toLocaleString('tr-TR')}
                </strong>
              </span>
            </div>
          </div>

          {/* Card 3: Active in BOTH */}
          <div
            onClick={() => {
              setSelectedPermitKey('ALL');
              setSelectedFilter('BOTH_ACTIVE');
              scrollToTable();
            }}
            className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 hover:border-emerald-400 transition-all cursor-pointer shadow-2xs space-y-1.5"
          >
            <div className="flex items-center justify-between text-[11px] text-emerald-800 dark:text-emerald-300">
              <span>{lang === 'ru' ? 'АКТИВ В ОБОИХ (РЕАЛ + ОФИЦ.)' : 'HER İKİSİNDE AKTİF (REAL + RESMİ)'}</span>
              <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl text-emerald-700 dark:text-emerald-300">
                {poolStats.bothActive.toLocaleString('tr-TR')}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[11px]">
                %{poolStats.officialCoveragePct}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-emerald-200/70 dark:bg-emerald-950 overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full"
                style={{ width: `${Math.min(100, poolStats.officialCoveragePct)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10.5px] text-emerald-800/90 dark:text-emerald-300/90">
              <span>
                {lang === 'ru'
                  ? `От Real: %${poolStats.officialCoveragePct}`
                  : `Real İçinde: %${poolStats.officialCoveragePct}`}
              </span>
              <span>
                {lang === 'ru'
                  ? `От общего: %${poolStats.bothPctOfTotal}`
                  : `Genel Havuz: %${poolStats.bothPctOfTotal}`}
              </span>
            </div>
          </div>

          {/* Card 4: Active in 1C ZUP ONLY (eBA Exited or Not in eBA) — No Transfer Summary */}
          <div
            onClick={() => {
              setSelectedPermitKey('ALL');
              setSelectedFilter('ONLY_ZUP_ACTIVE');
              scrollToTable();
            }}
            className="p-4 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 hover:border-rose-400 transition-all cursor-pointer shadow-2xs space-y-1.5"
          >
            <div className="flex items-center justify-between text-[11px] text-rose-800 dark:text-rose-300">
              <span>{lang === 'ru' ? 'ТОЛЬКО В 1С ЗУП (НЕТ В eBA)' : "SADECE RESMİ'DE (1C ZUP) AKTİF"}</span>
              <UserX className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
            </div>
            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl text-rose-600 dark:text-rose-400">
                  {poolStats.onlyZup.toLocaleString('tr-TR')}
                </span>
                <span className="text-[11px] text-rose-700 dark:text-rose-300">
                  ({lang === 'ru' ? 'чел.' : 'Kişi'})
                </span>
              </div>
              {poolStats.onlyZupTransfers > 0 && (
                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPermitKey('ALL');
                      setSelectedFilter('SITE_TRANSFER_PERMIT_CHECK');
                      scrollToTable();
                    }}
                    title={
                      lang === 'ru'
                        ? 'Временный перевод между объектами (на следующий день выйдут на новый объект)'
                        : 'Şantiyeler arası geçici transfer (ertesi gün yeni şantiyeye girişi yapılacak)'
                    }
                    className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200 border border-sky-200 dark:border-sky-700 hover:bg-sky-200 transition-colors cursor-pointer"
                  >
                    {lang === 'ru' ? 'Трансфер:' : 'Transfer:'} {poolStats.onlyZupTransfers}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPermitKey('ALL');
                      setSelectedFilter('ONLY_ZUP_ACTIVE_NO_TRANSFER');
                      scrollToTable();
                    }}
                    title={
                      lang === 'ru'
                        ? 'Реальное расхождение без учёта переводов между объектами'
                        : 'Şantiye transferleri hariç gerçek sorunlu kayıt sayısı'
                    }
                    className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-700 hover:bg-rose-200 transition-colors cursor-pointer"
                  >
                    {lang === 'ru' ? 'Реал.:' : 'Gerçek:'} {poolStats.onlyZupRealProblem}
                  </button>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between text-[10.5px] pt-1 border-t border-rose-200/60 dark:border-rose-800/60">
              <span className="text-rose-700 dark:text-rose-300">
                {lang === 'ru' ? 'Уволен в eBA:' : "eBA'da Çıkışlı:"} <strong>{poolStats.onlyZupExited}</strong>
              </span>
              <span className="text-purple-700 dark:text-purple-300">
                {lang === 'ru' ? 'Нет в eBA:' : 'eBA Kaydı Yok:'} <strong>{poolStats.onlyZupNoEba}</strong>
              </span>
            </div>
          </div>

          {/* Card 5: Active in Real eBA ONLY (Not in 1C ZUP) */}
          <div
            onClick={() => {
              setSelectedPermitKey('ALL');
              setSelectedFilter('ONLY_REAL_ACTIVE');
              scrollToTable();
            }}
            className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 hover:border-amber-400 transition-all cursor-pointer shadow-2xs space-y-1.5"
          >
            <div className="flex items-center justify-between text-[11px] text-amber-800 dark:text-amber-300">
              <span>{lang === 'ru' ? 'ТОЛЬКО В eBA (НЕТ В 1С ЗУП)' : "SADECE REAL'DE (eBA) AKTİF"}</span>
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl text-amber-700 dark:text-amber-300">
                {poolStats.onlyReal.toLocaleString('tr-TR')}
              </span>
              <span className="text-[11px] text-amber-700 dark:text-amber-300">
                ({lang === 'ru' ? 'чел.' : 'Kişi'})
              </span>
            </div>
            <div className="flex items-center justify-between text-[10.5px] text-amber-800/90 dark:text-amber-300/90 pt-1 border-t border-amber-200/60 dark:border-amber-800/60">
              <span>
                {lang === 'ru' ? 'Новые:' : 'Yeni Giriş:'}{' '}
                <strong>{summary.realActiveNotInZupRecentHire}</strong>
              </span>
              <span>
                {lang === 'ru' ? 'Ранее:' : 'Önceki Giriş:'}{' '}
                <strong>{Math.max(0, poolStats.onlyReal - summary.realActiveNotInZupRecentHire)}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* =====================================================================
            ADIM 1.2: MEVCUT KADROLAR VE ÇIKIŞLILAR YAN YANA GÖRSEL KARŞILAŞTIRMA GRAFİĞİ
            (Üzerine tıklayınca alttaki tabloda filtreler ve listeler)
        ===================================================================== */}
        <div className="p-5 rounded-3xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 text-[10.5px] inline-flex items-center gap-1">
                <BarChart3 className="w-3 h-3" />
                {lang === 'ru' ? 'ГРАФИК СВЕРКИ' : 'GÖRSEL MUTABAKAT GRAFİĞİ'}
              </span>
              <h3 className="text-xs sm:text-sm text-slate-900 dark:text-white">
                {lang === 'ru'
                  ? 'Сравнение общего штата (1С ЗУП vs eBA Real) — нажмите на любую группу для вывода списка'
                  : 'Resmi (1C ZUP) ve Real (eBA) Genel Kadro Dağılımı & Karşılaştırma Grafiği'}
              </h3>
            </div>
            <span className="text-[11px] text-indigo-600 dark:text-indigo-400">
              {lang === 'ru'
                ? '💡 Нажмите на любой столбец или статус для вывода списка в таблице ниже'
                : '💡 Grafik üzerindeki barlara veya sayılara tıkladığınızda alttaki tabloda ilgili kişiler listelenir'}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left 6 Cols: Crystal-Clear Interactive Reconciliation Breakdown Chart */}
            <div className="lg:col-span-6 p-4 rounded-2xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <ArrowLeftRight className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>
                    {lang === 'ru'
                      ? '1. Общий пул персонала: В обоих vs Только в одной системе'
                      : '1. Genel Personel Dağılımı: İkisinde Ortak vs Tek Tarafta Kalanlar'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPermitKey('ALL');
                    setSelectedFilter('ALL');
                    scrollToTable();
                  }}
                  className="px-2.5 py-1 rounded-full bg-indigo-100 hover:bg-indigo-200/80 dark:bg-indigo-950/90 dark:hover:bg-indigo-900 border border-indigo-300 dark:border-indigo-700 text-indigo-900 dark:text-indigo-200 text-[11px] font-bold transition-colors cursor-pointer"
                  title={lang === 'ru' ? 'Показать всех уникальных сотрудников' : 'Tüm tekil personelleri tabloda listele'}
                >
                  {lang === 'ru' ? 'Всего уникальных:' : 'Genel Tekil Toplam:'}{' '}
                  {poolStats.uniqueGrandTotal.toLocaleString('tr-TR')} {lang === 'ru' ? 'чел.' : 'Kişi'}
                </button>
              </div>

              {/* Clean Proportional 100% Stacked Bar */}
              <div className="p-3.5 rounded-2xl bg-white dark:bg-[#131C31] border border-slate-200/90 dark:border-slate-800 space-y-3.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
                    <span>
                      {lang === 'ru'
                        ? 'Общая формула (без дубликатов):'
                        : 'Net Toplam Hesabı (Tekil Kişi):'}
                    </span>
                    <span className="font-mono text-slate-700 dark:text-slate-200">
                      <strong className="text-emerald-600 dark:text-emerald-400">{poolStats.bothActive.toLocaleString('tr-TR')}</strong>
                      {' + '}
                      <strong className="text-amber-600 dark:text-amber-400">{poolStats.onlyReal.toLocaleString('tr-TR')}</strong>
                      {' + '}
                      <strong className="text-rose-600 dark:text-rose-400">{poolStats.onlyZup.toLocaleString('tr-TR')}</strong>
                      {' = '}
                      <strong className="text-indigo-700 dark:text-indigo-300">{poolStats.uniqueGrandTotal.toLocaleString('tr-TR')}</strong>
                    </span>
                  </div>

                  {/* 100% Proportional Clickable Stacked Bar */}
                  <div className="w-full h-9 rounded-xl overflow-hidden flex bg-slate-100 dark:bg-slate-800 p-0.5 gap-0.5 shadow-inner">
                    <button
                      type="button"
                      style={{ width: `${Math.max(poolStats.bothPctOfTotal, 10)}%` }}
                      onClick={() => {
                        setSelectedPermitKey('ALL');
                        setSelectedFilter('BOTH_ACTIVE');
                        scrollToTable();
                      }}
                      className="h-full rounded-l-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center px-2 transition-all cursor-pointer truncate"
                      title={lang === 'ru' ? 'Активны в eBA и 1С ЗУП' : 'Hem Real (eBA) hem Resmi (1C ZUP) aktif — listeyi aç'}
                    >
                      {poolStats.bothActive.toLocaleString('tr-TR')} (%{poolStats.bothPctOfTotal})
                    </button>
                    {poolStats.onlyReal > 0 && (
                      <button
                        type="button"
                        style={{ width: `${Math.max(poolStats.onlyRealPctOfTotal, 8)}%` }}
                        onClick={() => {
                          setSelectedPermitKey('ALL');
                          setSelectedFilter('ONLY_REAL_ACTIVE');
                          scrollToTable();
                        }}
                        className="h-full bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold flex items-center justify-center px-1.5 transition-all cursor-pointer truncate"
                        title={lang === 'ru' ? 'Только в eBA (нет в 1С ЗУП)' : "Sadece Real'de (eBA) aktif, 1C ZUP'ta yok — listeyi aç"}
                      >
                        {poolStats.onlyReal.toLocaleString('tr-TR')} (%{poolStats.onlyRealPctOfTotal})
                      </button>
                    )}
                    {poolStats.onlyZup > 0 && (
                      <button
                        type="button"
                        style={{ width: `${Math.max(poolStats.onlyZupPctOfTotal, 6)}%` }}
                        onClick={() => {
                          setSelectedPermitKey('ALL');
                          setSelectedFilter('ONLY_ZUP_ACTIVE');
                          scrollToTable();
                        }}
                        className="h-full rounded-r-lg bg-rose-500 hover:bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center px-1.5 transition-all cursor-pointer truncate"
                        title={lang === 'ru' ? 'Только в 1С ЗУП (уволен или нет в eBA)' : "Sadece Resmi'de (1C ZUP) aktif — listeyi aç"}
                      >
                        {poolStats.onlyZup.toLocaleString('tr-TR')}
                      </button>
                    )}
                  </div>
                </div>

                {/* 3 Crystal-Clear Clickable Category Bars */}
                <div className="space-y-2">
                  {/* Row 1: Both Active */}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPermitKey('ALL');
                      setSelectedFilter('BOTH_ACTIVE');
                      scrollToTable();
                    }}
                    className={`w-full p-2.5 rounded-xl border text-left transition-all cursor-pointer space-y-1.5 ${
                      selectedFilter === 'BOTH_ACTIVE'
                        ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 ring-1 ring-emerald-400/50'
                        : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800 hover:border-emerald-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                        {lang === 'ru'
                          ? '1. В обоих системах (eBA Real + 1С ЗУП Актив)'
                          : '1. Her İkisinde de Var (Real & Resmi Aktif)'}
                      </span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                        {poolStats.bothActive.toLocaleString('tr-TR')} {lang === 'ru' ? 'чел.' : 'Kişi'}{' '}
                        <span className="text-[10.5px] font-normal opacity-80">(%{poolStats.bothPctOfTotal})</span>
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-emerald-100 dark:bg-emerald-950 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full transition-all"
                        style={{ width: `${poolStats.bothPctOfTotal}%` }}
                      />
                    </div>
                  </button>

                  {/* Row 2: Only Real (eBA) */}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPermitKey('ALL');
                      setSelectedFilter('ONLY_REAL_ACTIVE');
                      scrollToTable();
                    }}
                    className={`w-full p-2.5 rounded-xl border text-left transition-all cursor-pointer space-y-1.5 ${
                      selectedFilter === 'ONLY_REAL_ACTIVE'
                        ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-500 ring-1 ring-amber-400/50'
                        : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800 hover:border-amber-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                        {lang === 'ru'
                          ? '2. Только в eBA Real (Нет в 1С ЗУП)'
                          : "2. Tek Taraflı — Sadece Real'de (eBA) Var, 1C ZUP'ta Yok"}
                      </span>
                      <span className="font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
                        {poolStats.onlyReal.toLocaleString('tr-TR')} {lang === 'ru' ? 'чел.' : 'Kişi'}{' '}
                        <span className="text-[10.5px] font-normal opacity-80">(%{poolStats.onlyRealPctOfTotal})</span>
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-amber-100 dark:bg-amber-950 overflow-hidden">
                      <div
                        className="h-full bg-amber-500 rounded-full transition-all"
                        style={{ width: `${poolStats.onlyRealPctOfTotal}%` }}
                      />
                    </div>
                  </button>

                  {/* Row 3: Only Resmi (1C ZUP) */}
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPermitKey('ALL');
                      setSelectedFilter('ONLY_ZUP_ACTIVE');
                      scrollToTable();
                    }}
                    className={`w-full p-2.5 rounded-xl border text-left transition-all cursor-pointer space-y-1.5 ${
                      selectedFilter === 'ONLY_ZUP_ACTIVE'
                        ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-500 ring-1 ring-rose-400/50'
                        : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800 hover:border-rose-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-rose-800 dark:text-rose-300 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                        {lang === 'ru'
                          ? `3. Только в 1С ЗУП (Трансфер: ${poolStats.onlyZupTransfers} • Реал. расх.: ${poolStats.onlyZupRealProblem} • Нет в eBA: ${poolStats.onlyZupNoEba})`
                          : `3. Tek Taraflı — Sadece Resmi'de (1C ZUP) Var (Transfer: ${poolStats.onlyZupTransfers} • Gerçek Sorun: ${poolStats.onlyZupRealProblem} • eBA Yok: ${poolStats.onlyZupNoEba})`}
                      </span>
                      <span className="font-bold text-rose-700 dark:text-rose-300 whitespace-nowrap">
                        {poolStats.onlyZup.toLocaleString('tr-TR')} {lang === 'ru' ? 'чел.' : 'Kişi'}{' '}
                        <span className="text-[10.5px] font-normal opacity-80">(%{poolStats.onlyZupPctOfTotal})</span>
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-rose-100 dark:bg-rose-950 overflow-hidden">
                      <div
                        className="h-full bg-rose-500 rounded-full transition-all"
                        style={{ width: `${Math.max(poolStats.onlyZupPctOfTotal, poolStats.onlyZup > 0 ? 2 : 0)}%` }}
                      />
                    </div>
                  </button>
                </div>

                {/* System Totals Quick Reconciliation + Direct Excel Download */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPermitKey('ALL');
                        setSelectedFilter('ALL_REAL_ACTIVE');
                        scrollToTable();
                      }}
                      className="text-left min-w-0 cursor-pointer hover:underline"
                    >
                      <div className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
                        {lang === 'ru' ? 'ИТОГО АКТИВ eBA (Real)' : 'GENEL AKTİF REAL (eBA)'}
                      </div>
                      <div className="text-sm font-bold text-emerald-950 dark:text-white">
                        {poolStats.realActiveTotal.toLocaleString('tr-TR')}{' '}
                        <span className="text-[10px] font-normal text-emerald-700 dark:text-emerald-400">
                          ({poolStats.bothActive.toLocaleString('tr-TR')} + {poolStats.onlyReal.toLocaleString('tr-TR')})
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportActiveRealExcel}
                      title={lang === 'ru' ? 'Скачать активный список eBA (.xlsx)' : 'Genel Aktif Real (eBA) Listesini Excel İndir'}
                      className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-800/60">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPermitKey('ALL');
                        setSelectedFilter('ALL_ZUP_ACTIVE');
                        scrollToTable();
                      }}
                      className="text-left min-w-0 cursor-pointer hover:underline"
                    >
                      <div className="text-[10px] font-semibold text-indigo-800 dark:text-indigo-300">
                        {lang === 'ru' ? 'ИТОГО АКТИВ 1С ЗУП (Офиц.)' : 'GENEL AKTİF RESMİ (1C ZUP)'}
                      </div>
                      <div className="text-sm font-bold text-indigo-950 dark:text-white">
                        {poolStats.zupActiveTotal.toLocaleString('tr-TR')}{' '}
                        <span className="text-[10px] font-normal text-indigo-700 dark:text-indigo-400">
                          ({poolStats.bothActive.toLocaleString('tr-TR')} + {poolStats.onlyZup.toLocaleString('tr-TR')})
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportActiveOfficialExcel}
                      title={lang === 'ru' ? 'Скачать активный список 1С ЗУП (.xlsx)' : 'Genel Aktif Resmi (1C ZUP) Listesini Excel İndir'}
                      className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 cursor-pointer shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Right 6 Cols: Interactive Recharts Side-by-Side BarChart by Work Permit Status & Active/Exit Breakdown */}
            <div className="lg:col-span-6 p-4 rounded-2xl bg-slate-50/70 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-800 dark:text-slate-200">
                  {lang === 'ru'
                    ? '2. Разбивка по статусам разрешения на работу (ВКС, Патент, РНР, Резидент, ЕАЭС)'
                    : '2. Çalışma Durumu / İzin Statüsüne Göre Resmi vs Real Yan Yana Kırılım Grafiği'}
                </div>
                {selectedPermitKey !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSelectedPermitKey('ALL')}
                    className="px-2.5 py-0.5 rounded-lg border border-indigo-300 dark:border-indigo-400/40 bg-indigo-100/85 text-indigo-950 dark:bg-indigo-500/25 dark:text-indigo-100 font-semibold text-[10.5px] cursor-pointer"
                  >
                    Statü Filtresi: {selectedPermitKey} ✕
                  </button>
                )}
              </div>

              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={byPermitStatus.map((ps) => ({
                      key: ps.key,
                      name:
                        ps.key === 'VKS'
                          ? 'VKS (BKC)'
                          : ps.key === 'PATENT'
                            ? 'Patent'
                            : ps.key === 'QUOTA_RNR' || ps.key === 'RNR_QUOTA'
                              ? 'Kota / RNR'
                              : ps.key === 'RESIDENT'
                                ? 'Rezident / RF'
                                : 'EAES',
                      zupCount: ps.zupCount,
                      realActiveCount: ps.realActiveCount,
                      zupTransferCount: ps.zupTransferCount || 0,
                      zupRealExitedCount: ps.zupRealExitedCount || 0,
                    }))}
                    margin={{ top: 18, right: 12, left: -10, bottom: 4 }}
                    onClick={(state) => {
                      const payload = state?.activePayload?.[0]?.payload;
                      if (payload?.key) {
                        setSelectedPermitKey((prev) => (prev === payload.key ? 'ALL' : payload.key));
                        setSelectedFilter('ALL');
                        scrollToTable();
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '12px',
                        color: '#f8fafc',
                        fontSize: '11px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="zupCount"
                      name={lang === 'ru' ? '1С ЗУП (Офиц.)' : '1C ZUP (Resmi)'}
                      fill="#6366f1"
                      radius={[6, 6, 0, 0]}
                      className="cursor-pointer"
                    >
                      <LabelList dataKey="zupCount" position="top" style={{ fontSize: '10px', fill: '#6366f1' }} />
                    </Bar>
                    <Bar
                      dataKey="realActiveCount"
                      name={lang === 'ru' ? 'eBA Real (Актив)' : 'eBA Real (Mevcut)'}
                      fill="#10b981"
                      radius={[6, 6, 0, 0]}
                      className="cursor-pointer"
                    >
                      <LabelList
                        dataKey="realActiveCount"
                        position="top"
                        style={{ fontSize: '10px', fill: '#10b981' }}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {/* Quick clickable permit status chips with Transfer & Exit counts */}
              <div className="grid grid-cols-5 gap-1.5 pt-1">
                {byPermitStatus.map((ps) => {
                  const isPermitSelected = selectedPermitKey === ps.key;
                  const shortLabel =
                    ps.key === 'VKS'
                      ? 'VKS'
                      : ps.key === 'PATENT'
                        ? 'Patent'
                        : ps.key === 'QUOTA_RNR' || ps.key === 'RNR_QUOTA'
                          ? 'Kota/RNR'
                          : ps.key === 'RESIDENT'
                            ? 'Rezident'
                            : 'EAES';
                  return (
                    <button
                      key={ps.key}
                      type="button"
                      onClick={() => {
                        setSelectedPermitKey(isPermitSelected ? 'ALL' : ps.key);
                        setSelectedFilter('ALL');
                        scrollToTable();
                      }}
                      className={`p-1.5 rounded-xl border text-center transition-all cursor-pointer ${isPermitSelected
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white dark:bg-[#131C31] border-slate-200 dark:border-slate-800 hover:border-indigo-400'
                        }`}
                    >
                      <div className="text-[10.5px] truncate">{shortLabel}</div>
                      <div className="text-[10px] opacity-85">
                        ZUP:{ps.zupCount} / Real:{ps.realActiveCount}
                      </div>
                      <div className="text-[9.5px] opacity-75">
                        {lang === 'ru' ? 'Увол:' : 'Çıkış:'} {ps.zupRealExitedCount || 0}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* =====================================================================
          ADIM 2: BÖLGE BAZLI RESMİ ÇALIŞMA ORANI (ŞANTİYE AÇ/KAPA) & İZİN STATÜSÜ
      ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left 7 Cols: Regional Official Coverage Breakdown with Expandable Multi-Site (Kazan) */}
        <div className="lg:col-span-7 p-5 rounded-3xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 shadow-2xs space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 text-[10.5px]">
                {lang === 'ru' ? 'ШАГ 2.1' : '2.1 BÖLGE & ŞANTİYE ANALİZİ'}
              </span>
              <h3 className="text-xs sm:text-sm text-slate-900 dark:text-white">
                {lang === 'ru'
                  ? 'Доля официально оформленных (1С ЗУП) по регионам и объектам'
                  : 'Bölge ve Şantiye Kırılımında Mevcut Personelin Resmi (1C ZUP) Çalışma Oranı'}
              </h3>
            </div>
            {(selectedRegion !== 'ALL' || selectedProject !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSelectedRegion('ALL');
                  setSelectedProject('ALL');
                }}
                className="text-[11px] px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 cursor-pointer"
              >
                {lang === 'ru'
                  ? `Фильтр: ${selectedProject !== 'ALL' ? selectedProject : selectedRegion} (Сбросить)`
                  : `Filtre: ${selectedProject !== 'ALL' ? selectedProject : selectedRegion} (Tümünü Gör)`}
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-3 font-normal">{lang === 'ru' ? 'Регион / Объект' : 'Bölge / Şantiye'}</th>
                  <th className="py-2 px-2 text-right font-normal">{lang === 'ru' ? 'Реал Актив' : 'Real Aktif'}</th>
                  <th className="py-2 px-2 text-right font-normal">{lang === 'ru' ? 'В 1С ЗУП' : 'Resmide (ZUP)'}</th>
                  <th className="py-2 px-3 font-normal w-36">{lang === 'ru' ? '% Офиц.' : 'Resmi Oran'}</th>
                  <th className="py-2 px-2 text-right font-normal">
                    {lang === 'ru' ? 'Pondera Нет в ЗУП' : 'Ana Kadro Eksik'}
                  </th>
                  <th className="py-2 pl-2 text-right font-normal">
                    {lang === 'ru' ? 'Уволен (в ЗУП)' : 'ZUP Aktif / Çıkış'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {byRegion.map((reg) => {
                  const isSelected = selectedRegion === reg.region && selectedProject === 'ALL';
                  const hasMultipleProjects = Array.isArray(reg.projects) && reg.projects.length > 1;
                  const isExpanded = !!expandedRegions[reg.region];

                  return (
                    <React.Fragment key={reg.region}>
                      <tr
                        onClick={() => {
                          setSelectedProject('ALL');
                          setSelectedRegion(isSelected ? 'ALL' : reg.region);
                        }}
                        className={`cursor-pointer transition-colors ${isSelected
                          ? 'bg-indigo-50/80 dark:bg-indigo-950/50'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                      >
                        <td className="py-2.5 pr-3 text-slate-900 dark:text-white">
                          <div className="flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                            <span className="truncate">{reg.region}</span>
                            {hasMultipleProjects && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedRegions((prev) => ({
                                    ...prev,
                                    [reg.region]: !prev[reg.region],
                                  }));
                                }}
                                className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25 text-[10px] transition-colors cursor-pointer"
                                title="Şantiye kırılımını Aç / Kapat"
                              >
                                <Layers className="w-2.5 h-2.5" />
                                <span>
                                  {isExpanded
                                    ? lang === 'ru'
                                      ? 'Скрыть'
                                      : 'Şantiyeleri Kapat'
                                    : lang === 'ru'
                                      ? `${reg.projects?.length} объекта`
                                      : `${reg.projects?.length} Şantiye Aç`}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="w-2.5 h-2.5" />
                                ) : (
                                  <ChevronDown className="w-2.5 h-2.5" />
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right text-slate-700 dark:text-slate-200">
                          {reg.realActive.toLocaleString('tr-TR')}
                        </td>
                        <td className="py-2.5 px-2 text-right text-emerald-600 dark:text-emerald-400">
                          {reg.inZupOfficial.toLocaleString('tr-TR')}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${reg.officialRatePct >= 90
                                  ? 'bg-emerald-500'
                                  : reg.officialRatePct >= 75
                                    ? 'bg-indigo-500'
                                    : 'bg-amber-500'
                                  }`}
                                style={{ width: `${Math.min(100, reg.officialRatePct)}%` }}
                              />
                            </div>
                            <span className="text-[11px] text-slate-700 dark:text-slate-300 w-9 text-right">
                              %{reg.officialRatePct}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          {reg.missingMainFirm > 0 ? (
                            <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-300 text-[11px]">
                              {reg.missingMainFirm}
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                        <td className="py-2.5 pl-2 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {reg.zupActiveRealExit > 0 ? (
                              <span
                                className="px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10.5px]"
                                title="Gerçek Çıkış (ZUP Aktif)"
                              >
                                Çık:{reg.zupActiveRealExit}
                              </span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Sub-rows for Multi-Project Regions (e.g. Kazan's 4 Sites) */}
                      {hasMultipleProjects &&
                        isExpanded &&
                        reg.projects?.map((proj) => {
                          const isProjSelected = selectedProject === proj.project;
                          return (
                            <tr
                              key={`${reg.region}-${proj.project}`}
                              onClick={() => {
                                setSelectedRegion(reg.region);
                                setSelectedProject(isProjSelected ? 'ALL' : proj.project);
                                scrollToTable();
                              }}
                              className={`cursor-pointer transition-colors text-[11px] ${isProjSelected
                                ? 'bg-indigo-100/70 dark:bg-indigo-900/40'
                                : 'bg-slate-50/70 dark:bg-slate-900/40 hover:bg-indigo-50/40 dark:hover:bg-slate-800/60'
                                }`}
                            >
                              <td className="py-2 pl-6 pr-3 text-slate-700 dark:text-slate-300">
                                <div className="flex items-center gap-1.5">
                                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                                  <span className="truncate">{proj.project}</span>
                                </div>
                              </td>
                              <td className="py-2 px-2 text-right text-slate-600 dark:text-slate-300">
                                {proj.realActive.toLocaleString('tr-TR')}
                              </td>
                              <td className="py-2 px-2 text-right text-emerald-600 dark:text-emerald-400">
                                {proj.inZupOfficial.toLocaleString('tr-TR')}
                              </td>
                              <td className="py-2 px-3">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-indigo-500"
                                      style={{ width: `${Math.min(100, proj.officialRatePct)}%` }}
                                    />
                                  </div>
                                  <span className="text-[10.5px] text-slate-600 dark:text-slate-400 w-9 text-right">
                                    %{proj.officialRatePct}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2 px-2 text-right">
                                {proj.missingMainFirm > 0 ? (
                                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-300 text-[10px]">
                                    {proj.missingMainFirm}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                              <td className="py-2 pl-2 text-right">
                                <div className="inline-flex items-center justify-end gap-1">
                                  {proj.zupActiveRealExit > 0 ? (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px]">
                                      Çık:{proj.zupActiveRealExit}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">0</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right 5 Cols: Work Permit / Tax Status Comparison (VKS, Patent, RNR, Resident, EAES) */}
        <div className="lg:col-span-5 p-5 rounded-3xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 shadow-2xs space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-[10.5px]">
                {lang === 'ru' ? 'ШАГ 2.2' : '2.2 STATÜ ANALİZİ'}
              </span>
              <h3 className="text-xs sm:text-sm text-slate-900 dark:text-white">
                {lang === 'ru'
                  ? 'Сравнение по статусам (ВКС, Патент, РНР, Резидент, ЕАЭС)'
                  : 'Yasal Statü Karşılaştırması (1C ZUP Vergi Statüsü vs eBA Real)'}
              </h3>
            </div>
          </div>

          <div className="space-y-2.5">
            {byPermitStatus.map((ps) => {
              const maxVal = Math.max(ps.zupCount, ps.realActiveCount, 1);
              const zupPct = Math.round((ps.zupCount / maxVal) * 100);
              const realPct = Math.round((ps.realActiveCount / maxVal) * 100);
              const isSelectedPermit = selectedPermitKey === ps.key;

              return (
                <div
                  key={ps.key}
                  onClick={() => {
                    setSelectedPermitKey(isSelectedPermit ? 'ALL' : ps.key);
                    setSelectedFilter('ALL');
                    scrollToTable();
                  }}
                  className={`p-2.5 rounded-2xl border space-y-1.5 cursor-pointer transition-all ${isSelectedPermit
                    ? 'bg-indigo-50/90 dark:bg-indigo-950/60 border-indigo-400 dark:border-indigo-500 ring-1 ring-indigo-400/50'
                    : 'bg-slate-50/80 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700'
                    }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-900 dark:text-white">
                      {lang === 'ru' ? ps.labelRu : ps.labelTr}
                    </span>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="text-indigo-600 dark:text-indigo-300">
                        1C ZUP: <strong>{ps.zupCount.toLocaleString('tr-TR')}</strong>
                      </span>
                      <span className="text-slate-400">|</span>
                      <span className="text-emerald-600 dark:text-emerald-400">
                        eBA Real: <strong>{ps.realActiveCount.toLocaleString('tr-TR')}</strong>
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] ${ps.diff === 0
                          ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                          : ps.diff > 0
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                            : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                      >
                        {ps.diff > 0 ? `+${ps.diff}` : ps.diff}
                      </span>
                    </div>
                  </div>

                  {/* Dual Comparison Bar */}
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[9.5px] text-indigo-600 dark:text-indigo-400 w-12">1C ZUP</span>
                      <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full bg-indigo-500 rounded-full"
                          style={{ width: `${zupPct}%` }}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[9.5px] text-emerald-600 dark:text-emerald-400 w-12">eBA Real</span>
                      <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full"
                          style={{ width: `${realPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* =====================================================================
          ADIM 2.3: RESMİ (1C ZUP) VS REAL (eBA) GÖREV / POZİSYON KARŞILAŞTIRMASI
      ===================================================================== */}
      <div className="p-5 rounded-3xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10.5px] font-semibold">
              {lang === 'ru' ? 'ШАГ 2.3 • ДОЛЖНОСТИ' : '2.3 GÖREV KARŞILAŞTIRMASI'}
            </span>
            <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white">
              {lang === 'ru'
                ? 'Сравнение официальной (1С ЗУП) и фактической (eBA Real) должности'
                : 'Resmi (1C ZUP) ↔ Real (eBA) Görev / Pozisyon Karşılaştırması'}
            </h3>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px]">
              {roleComparison.totalBoth.toLocaleString('tr-TR')} {lang === 'ru' ? 'активных в обоих' : 'Eşleşen Aktif'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Switcher: Summary Pairs vs Person-by-Person */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-800/90 rounded-xl p-0.5 border border-slate-200 dark:border-slate-700 text-[11px]">
              <button
                type="button"
                onClick={() => setRoleViewMode('summary')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  roleViewMode === 'summary'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {lang === 'ru' ? 'Сводка должностей' : 'Görev Özeti'} ({roleComparison.pairs.length})
              </button>
              <button
                type="button"
                onClick={() => setRoleViewMode('people')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  roleViewMode === 'people'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {lang === 'ru' ? 'По сотрудникам' : 'Kişi Bazlı Liste'} ({roleComparison.personRows.length.toLocaleString('tr-TR')})
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportRoleComparisonExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-900 dark:text-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{lang === 'ru' ? 'Скачать (.xlsx)' : 'Görev Listesi (.xlsx)'}</span>
            </button>
          </div>
        </div>

        {/* Role Comparison Mini KPIs (Clickable Filters) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <button
            type="button"
            onClick={() => setRoleStatusFilter('ALL')}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              roleStatusFilter === 'ALL'
                ? 'bg-slate-800 text-white border-slate-800 dark:bg-slate-700 dark:border-slate-600'
                : 'bg-slate-50/80 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800 hover:border-slate-400'
            }`}
          >
            <div className={`text-[10.5px] ${roleStatusFilter === 'ALL' ? 'text-slate-200' : 'text-slate-500 dark:text-slate-400'}`}>
              {lang === 'ru' ? 'Всего проверено (в обоих)' : 'Karşılaştırılan Aktif Kadro'}
            </div>
            <div className="text-lg font-bold mt-0.5 flex items-baseline justify-between">
              <span>{roleComparison.totalBoth.toLocaleString('tr-TR')}</span>
              <span className="text-[10px] font-normal opacity-75">
                {roleComparison.uniqueRealRoleCount} / {roleComparison.uniqueOfficialRoleCount} ünvan
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setRoleStatusFilter(roleStatusFilter === 'MATCH' ? 'ALL' : 'MATCH')}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              roleStatusFilter === 'MATCH'
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-400'
            }`}
          >
            <div className={`text-[10.5px] ${roleStatusFilter === 'MATCH' ? 'text-emerald-100' : 'text-emerald-800 dark:text-emerald-300'}`}>
              {lang === 'ru' ? 'Соответствует (Верно)' : 'Uyumlu Görev (Doğru)'}
            </div>
            <div className={`text-lg font-bold mt-0.5 flex items-baseline justify-between ${roleStatusFilter === 'MATCH' ? 'text-white' : 'text-emerald-700 dark:text-emerald-300'}`}>
              <span>{roleComparison.matchCount.toLocaleString('tr-TR')}</span>
              <span className="text-[10.5px] font-normal opacity-85">
                %{roleComparison.totalBoth > 0 ? Math.round((roleComparison.matchCount / roleComparison.totalBoth) * 100) : 0}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setRoleStatusFilter(roleStatusFilter === 'RELATED' ? 'ALL' : 'RELATED')}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              roleStatusFilter === 'RELATED'
                ? 'bg-sky-600 text-white border-sky-600'
                : 'bg-sky-50/70 dark:bg-sky-950/30 border-sky-200/80 dark:border-sky-800/60 hover:border-sky-400'
            }`}
          >
            <div className={`text-[10.5px] ${roleStatusFilter === 'RELATED' ? 'text-sky-100' : 'text-sky-800 dark:text-sky-300'}`}>
              {lang === 'ru' ? 'Смежная профессия' : 'Yakın Meslek (İlişkili)'}
            </div>
            <div className={`text-lg font-bold mt-0.5 flex items-baseline justify-between ${roleStatusFilter === 'RELATED' ? 'text-white' : 'text-sky-700 dark:text-sky-300'}`}>
              <span>{roleComparison.relatedCount.toLocaleString('tr-TR')}</span>
              <span className="text-[10.5px] font-normal opacity-85">
                %{roleComparison.totalBoth > 0 ? Math.round((roleComparison.relatedCount / roleComparison.totalBoth) * 100) : 0}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setRoleStatusFilter(roleStatusFilter === 'MISMATCH' ? 'ALL' : 'MISMATCH')}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              roleStatusFilter === 'MISMATCH'
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200/80 dark:border-rose-800/60 hover:border-rose-400'
            }`}
          >
            <div className={`text-[10.5px] ${roleStatusFilter === 'MISMATCH' ? 'text-rose-100' : 'text-rose-800 dark:text-rose-300'}`}>
              {lang === 'ru' ? 'Несовпадение (Риск штрафа!)' : 'Uyumsuz Görev (Ceza Riski!)'}
            </div>
            <div className={`text-lg font-bold mt-0.5 flex items-baseline justify-between ${roleStatusFilter === 'MISMATCH' ? 'text-white' : 'text-rose-700 dark:text-rose-300'}`}>
              <span>{(roleComparison.mismatchCount + roleComparison.missingOfficialCount).toLocaleString('tr-TR')}</span>
              <span className="text-[10.5px] font-normal opacity-85">
                %{roleComparison.totalBoth > 0 ? Math.round(((roleComparison.mismatchCount + roleComparison.missingOfficialCount) / roleComparison.totalBoth) * 100) : 0}
              </span>
            </div>
          </button>
        </div>

        {/* Search & Quick Risk Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={roleSearch}
              onChange={(e) => setRoleSearch(e.target.value)}
              placeholder={
                lang === 'ru'
                  ? 'Поиск по должности (eBA / 1С), ФИО, таб. №...'
                  : 'Real görev, Resmi görev (Должность), ad soyad veya sicil ara...'
              }
              className="w-full pl-8 pr-8 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-hidden focus:border-emerald-500 text-slate-800 dark:text-slate-200"
            />
            {roleSearch && (
              <button
                type="button"
                onClick={() => setRoleSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {(['ALL', 'MISMATCH', 'RELATED', 'MATCH'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setRoleStatusFilter(st)}
                className={`px-2.5 py-1 rounded-lg border font-semibold transition-all cursor-pointer ${
                  roleStatusFilter === st
                    ? st === 'MISMATCH'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : st === 'MATCH'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : st === 'RELATED'
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-slate-800 text-white border-slate-800'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                }`}
              >
                {st === 'ALL'
                  ? lang === 'ru' ? 'Все' : 'Tümü'
                  : st === 'MISMATCH'
                    ? lang === 'ru' ? 'Только риск' : 'Sadece Uyumsuz (Risk)'
                    : st === 'RELATED'
                      ? lang === 'ru' ? 'Смежные' : 'Yakın Meslek'
                      : lang === 'ru' ? 'Верные' : 'Uyumlu'}
              </button>
            ))}
          </div>
        </div>

        {/* Role Comparison Table */}
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
          {roleViewMode === 'summary' ? (
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
              <thead className="bg-slate-50 dark:bg-slate-800/90 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'Фактическая должность (eBA Real)' : 'Real Görev (eBA Saha)'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'Официальная должность (1С ЗУП)' : 'Resmi Görev (1C ZUP Должность)'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'ru' ? 'Кол-во чел.' : 'Kişi Sayısı'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'Логический анализ' : 'Mantıksal Analiz'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'ru' ? 'Статус' : 'Durum'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {paginatedRolePairs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400 text-xs">
                      {lang === 'ru' ? 'Нет записей по фильтру.' : 'Seçilen kritere uygun görev kaydı bulunamadı.'}
                    </td>
                  </tr>
                ) : (
                  paginatedRolePairs.map((pair) => (
                    <tr
                      key={pair.key}
                      onClick={() => {
                        setRoleSearch(pair.realRole !== '—' ? pair.realRole : pair.officialRole);
                        setRoleViewMode('people');
                      }}
                      className="hover:bg-emerald-50/40 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      title={lang === 'ru' ? 'Нажмите для просмотра списка сотрудников' : 'Bu görevdeki kişileri görmek için tıklayın'}
                    >
                      <td className="py-2.5 px-3 font-medium text-emerald-900 dark:text-emerald-200">{pair.realRole}</td>
                      <td className="py-2.5 px-3 font-medium text-indigo-900 dark:text-indigo-200">{pair.officialRole}</td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-white">
                        {pair.count.toLocaleString('tr-TR')}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-slate-300">
                        <div>{lang === 'ru' ? pair.reasonRu : pair.reasonTr}</div>
                        {pair.regionList && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[220px]">{pair.regionList}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {pair.status === 'MATCH' ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-semibold">
                            {lang === 'ru' ? 'Соответствует' : 'Uyumlu (Doğru)'}
                          </span>
                        ) : pair.status === 'RELATED' ? (
                          <span className="px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 text-[10.5px] font-semibold">
                            {lang === 'ru' ? 'Смежная' : 'Yakın Meslek'}
                          </span>
                        ) : pair.status === 'MISSING' ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10.5px] font-semibold">
                            {lang === 'ru' ? 'Пусто в 1С' : 'ZUP Boş'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[10.5px] font-semibold">
                            {lang === 'ru' ? 'Несовпадение (Риск)' : 'Uyumsuz (Risk)'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
              <thead className="bg-slate-50 dark:bg-slate-800/90 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'Таб. №' : 'Sicil (eBA / ZUP)'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'ФИО' : 'Ad Soyad'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'Регион / Объект' : 'Bölge / Şantiye'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'Фактическая (eBA Real)' : 'Real Görev (eBA)'}</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'ru' ? 'Официальная (1С ЗУП)' : 'Resmi Görev (1C ZUP)'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'ru' ? 'Статус' : 'Durum'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {paginatedRolePeople.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-400 text-xs">
                      {lang === 'ru' ? 'Нет записей по фильтру.' : 'Seçilen kritere uygun personel kaydı bulunamadı.'}
                    </td>
                  </tr>
                ) : (
                  paginatedRolePeople.map(({ record: r, realRole, officialRole, ebaOfficialRole, status, reasonTr, reasonRu }) => (
                    <tr key={`role-${r.id}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-2 px-3 font-mono text-[11px] whitespace-nowrap">
                        <div>{r.sicil_no}</div>
                        {r.zup_tabel_no && r.zup_tabel_no !== r.sicil_no && (
                          <div className="text-[10px] text-slate-400">ZUP: {r.zup_tabel_no}</div>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900 dark:text-white">{r.name}</div>
                        {r.kiril_name && <div className="text-[10.5px] text-slate-500">{r.kiril_name}</div>}
                      </td>
                      <td className="py-2 px-3">
                        <div>{r.region}</div>
                        <div className="text-[10.5px] text-slate-400 truncate max-w-[160px]">{r.proje_adi}</div>
                      </td>
                      <td className="py-2 px-3 font-medium text-emerald-800 dark:text-emerald-300">{realRole}</td>
                      <td className="py-2 px-3">
                        <div className="font-medium text-indigo-800 dark:text-indigo-300">{officialRole}</div>
                        {ebaOfficialRole && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[230px]" title={ebaOfficialRole}>
                            eBA Kart: {ebaOfficialRole}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <div className="flex flex-col items-end gap-0.5">
                          {status === 'MATCH' ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-semibold whitespace-nowrap">
                              {lang === 'ru' ? 'Соответствует' : 'Uyumlu (Doğru)'}
                            </span>
                          ) : status === 'RELATED' ? (
                            <span className="px-2 py-0.5 rounded-full bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 text-[10.5px] font-semibold whitespace-nowrap">
                              {lang === 'ru' ? 'Смежная' : 'Yakın Meslek'}
                            </span>
                          ) : status === 'MISSING' ? (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10.5px] font-semibold whitespace-nowrap">
                              {lang === 'ru' ? 'Пусто в 1С' : 'ZUP Boş'}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[10.5px] font-semibold whitespace-nowrap">
                              {lang === 'ru' ? 'Несовпадение (Риск)' : 'Uyumsuz (Risk)'}
                            </span>
                          )}
                          <span className="text-[10px] text-slate-400 max-w-[190px] truncate" title={lang === 'ru' ? reasonRu : reasonTr}>
                            {lang === 'ru' ? reasonRu : reasonTr}
                          </span>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Role Comparison Pagination */}
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>
            {roleViewMode === 'summary'
              ? lang === 'ru'
                ? `Показано ${paginatedRolePairs.length} из ${roleComparison.pairs.length} пар должностей`
                : `Toplam ${roleComparison.pairs.length.toLocaleString('tr-TR')} görev eşleşmesinden ${paginatedRolePairs.length} satır`
              : lang === 'ru'
                ? `Показано ${paginatedRolePeople.length} из ${roleComparison.personRows.length} сотрудников`
                : `Toplam ${roleComparison.personRows.length.toLocaleString('tr-TR')} personelden ${paginatedRolePeople.length} satır`}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={rolePage <= 1}
              onClick={() => setRolePage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
              {rolePage} / {roleTotalPages}
            </span>
            <button
              type="button"
              disabled={rolePage >= roleTotalPages}
              onClick={() => setRolePage((p) => Math.min(roleTotalPages, p + 1))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          ADIM 3: VERİLERDEKİ FARKLAR (ALAN BAZLI ÇAPRAZ DENETİM KARTLARI)
      ===================================================================== */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[11px]">
              {lang === 'ru' ? 'ШАГ 3' : '3. ANALİZ ADIMI'}
            </span>
            <h2 className="text-sm sm:text-base text-slate-900 dark:text-white">
              {lang === 'ru'
                ? 'Детальная диагностика расхождений в данных (Нажмите на карточку для фильтрации списка)'
                : 'Verilerdeki Farklar & Uyuşmazlık Dağılımı (Listeyi filtrelemek için karta tıklayın)'}
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedFilter('ALL_DIFFS')}
              className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer transition-all ${selectedFilter === 'ALL_DIFFS'
                ? 'bg-indigo-600 text-white'
                : 'bg-white dark:bg-[#131C31] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
                }`}
            >
              {lang === 'ru' ? 'Все расхождения' : 'Tüm Farkları Göster'}
            </button>
            <button
              type="button"
              onClick={() => setSelectedFilter('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs cursor-pointer transition-all ${selectedFilter === 'ALL'
                ? 'bg-indigo-600 text-white'
                : 'bg-white dark:bg-[#131C31] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800'
                }`}
            >
              {lang === 'ru' ? 'Весь список' : 'Tüm Kayıtlar'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {filterCards.map((fc) => {
            const active = selectedFilter === fc.id;
            const toneStyles: Record<string, string> = {
              rose: active
                ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                : 'bg-white dark:bg-[#131C31] border-rose-200 dark:border-rose-900/60 hover:border-rose-400',
              amber: active
                ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                : 'bg-white dark:bg-[#131C31] border-amber-200 dark:border-amber-900/60 hover:border-amber-400',
              indigo: active
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                : 'bg-white dark:bg-[#131C31] border-indigo-200 dark:border-indigo-900/60 hover:border-indigo-400',
              cyan: active
                ? 'bg-cyan-600 text-white border-cyan-600 shadow-sm'
                : 'bg-white dark:bg-[#131C31] border-cyan-200 dark:border-cyan-900/60 hover:border-cyan-400',
              emerald: active
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                : 'bg-white dark:bg-[#131C31] border-emerald-200 dark:border-emerald-900/60 hover:border-emerald-400',
              slate: active
                ? 'bg-slate-700 text-white border-slate-700 shadow-sm'
                : 'bg-white dark:bg-[#131C31] border-slate-200 dark:border-slate-800 hover:border-slate-400',
            };

            const badgeTone: Record<string, string> = {
              rose: 'text-rose-600 dark:text-rose-400',
              amber: 'text-amber-600 dark:text-amber-400',
              indigo: 'text-indigo-600 dark:text-indigo-400',
              cyan: 'text-cyan-600 dark:text-cyan-400',
              emerald: 'text-emerald-600 dark:text-emerald-400',
              slate: 'text-slate-700 dark:text-slate-300',
            };

            return (
              <button
                key={fc.id}
                type="button"
                onClick={() => setSelectedFilter(fc.id)}
                className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${toneStyles[fc.tone]}`}
              >
                <div className="flex items-start justify-between gap-1">
                  <span
                    className={`text-[11.5px] leading-snug ${active ? 'text-white' : 'text-slate-800 dark:text-slate-100'
                      }`}
                  >
                    {lang === 'ru' ? fc.titleRu : fc.titleTr}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 pt-1">
                  <span
                    className={`text-xl ${active ? 'text-white' : badgeTone[fc.tone]
                      }`}
                  >
                    {fc.count.toLocaleString('tr-TR')}
                  </span>
                  <span
                    className={`text-[10px] truncate ${active ? 'text-white/90' : 'text-slate-500 dark:text-slate-400'
                      }`}
                  >
                    {lang === 'ru' ? fc.subRu : fc.subTr}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* =====================================================================
          ADIM 4: DETAYLI ÇAPRAZ DENETİM VE FARK TABLOSU
      ===================================================================== */}
      <div
        ref={tableSectionRef}
        className="p-5 rounded-3xl bg-white dark:bg-[#131C31] border border-slate-200 dark:border-slate-800 shadow-xs space-y-4"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm text-slate-900 dark:text-white">
              {lang === 'ru'
                ? 'Реестр расхождений и сверки персонала (1С ЗУП ↔ eBA Real)'
                : '1C ZUP (Resmi) ↔ eBA (Real) Personel Fark ve Denetim Listesi'}
            </h3>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              {filteredRecords.length.toLocaleString('tr-TR')} {lang === 'ru' ? 'записей' : 'Kayıt'}
            </span>
            {(selectedFilter === 'BOTH_ACTIVE' ||
              selectedFilter === 'ALL_REAL_ACTIVE' ||
              selectedFilter === 'ALL_ZUP_ACTIVE' ||
              selectedFilter === 'ONLY_REAL_ACTIVE' ||
              selectedFilter === 'ONLY_ZUP_ACTIVE' ||
              selectedFilter === 'ONLY_ZUP_ACTIVE_NO_TRANSFER' ||
              selectedFilter === 'SITE_TRANSFER_PERMIT_CHECK') && (
              <button
                type="button"
                onClick={() => setSelectedFilter('ALL')}
                className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/85 text-emerald-950 dark:bg-emerald-500/25 dark:text-emerald-100 cursor-pointer"
              >
                {selectedFilter === 'BOTH_ACTIVE'
                  ? lang === 'ru'
                    ? 'В обоих (Актив)'
                    : 'Her İkisinde Aktif'
                  : selectedFilter === 'ALL_REAL_ACTIVE'
                    ? lang === 'ru'
                      ? 'Общий актив eBA (Real)'
                      : 'Genel Aktif Real (eBA)'
                    : selectedFilter === 'ALL_ZUP_ACTIVE'
                      ? lang === 'ru'
                        ? 'Общий актив 1С ЗУП'
                        : 'Genel Aktif Resmi (1C ZUP)'
                      : selectedFilter === 'ONLY_REAL_ACTIVE'
                        ? lang === 'ru'
                          ? 'Только eBA Real'
                          : "Sadece Real'de (eBA) Aktif"
                        : selectedFilter === 'ONLY_ZUP_ACTIVE_NO_TRANSFER'
                          ? lang === 'ru'
                            ? 'Только 1С ЗУП (без трансфера)'
                            : 'Sadece 1C ZUP (Transfer Hariç)'
                          : selectedFilter === 'SITE_TRANSFER_PERMIT_CHECK'
                            ? lang === 'ru'
                              ? 'Шантие трансфер (перевод)'
                              : 'Şantiye Transferi'
                            : lang === 'ru'
                              ? 'Только 1С ЗУП'
                              : "Sadece Resmi'de (1C ZUP) Aktif"}{' '}
                ✕
              </button>
            )}
            {selectedProject !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedProject('ALL')}
                className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border border-indigo-300 dark:border-indigo-400/40 bg-indigo-100/85 text-indigo-950 dark:bg-indigo-500/25 dark:text-indigo-100 cursor-pointer"
              >
                Şantiye: {selectedProject} ✕
              </button>
            )}
            {selectedPermitKey !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedPermitKey('ALL')}
                className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full border border-teal-300 dark:border-teal-500/40 bg-teal-100/85 text-teal-950 dark:bg-teal-500/25 dark:text-teal-100 cursor-pointer"
              >
                Statü: {selectedPermitKey} ✕
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Region Filter Select */}
            <select
              value={selectedRegion}
              onChange={(e) => setSelectedRegion(e.target.value)}
              className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 focus:outline-hidden"
            >
              <option value="ALL">{lang === 'ru' ? 'Все регионы' : 'Tüm Bölgeler / Şantiyeler'}</option>
              {byRegion.map((r) => (
                <option key={r.region} value={r.region}>
                  {r.region} ({r.realActive})
                </option>
              ))}
            </select>

            {/* Search Input */}
            <div className="relative min-w-[240px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  lang === 'ru'
                    ? 'Поиск: ФИО, Таб. №, Паспорт, ИНН...'
                    : 'Ad Soyad, Kiril, Sicil, Pasaport, İNN ara...'
                }
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-hidden focus:border-indigo-500 text-slate-800 dark:text-slate-200"
              />
            </div>

            <SicilPasteButton
              activeSicils={pastedSicils}
              onApply={(list) => {
                setPastedSicils(list);
                setPage(1);
              }}
              onClear={() => {
                setPastedSicils([]);
                setPage(1);
              }}
              lang={lang}
              compact
            />

            <button
              type="button"
              onClick={handleExportFilteredTable}
              disabled={filteredRecords.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors cursor-pointer whitespace-nowrap"
              title={
                lang === 'ru'
                  ? 'Скачать текущую отфильтрованную таблицу в Excel (.xlsx)'
                  : 'Mevcut filtrelenmiş tabloyu Excel (.xlsx) olarak indir'
              }
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {lang === 'ru' ? 'Скачать таблицу' : 'Tabloyu İndir'} ({filteredRecords.length.toLocaleString('tr-TR')})
              </span>
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left text-xs text-slate-700 dark:text-slate-300">
            <thead className="bg-slate-50 dark:bg-slate-800/90 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3 font-normal">{lang === 'ru' ? 'Таб. № (eBA / ЗУП)' : 'Sicil (eBA / ZUP)'}</th>
                <th className="py-2.5 px-3 font-normal">{lang === 'ru' ? 'ФИО и Гражданство' : 'Ad Soyad & Kiril İsim'}</th>
                <th className="py-2.5 px-3 font-normal">{lang === 'ru' ? 'Объект и Компания' : 'Bölge / Firma / Görev'}</th>
                <th className="py-2.5 px-3 font-normal">{lang === 'ru' ? 'Статус (eBA vs ЗУП)' : 'Durum (eBA vs 1C ZUP)'}</th>
                <th className="py-2.5 px-3 font-normal">{lang === 'ru' ? 'Разрешение (eBA vs ЗУП)' : 'İzin Statüsü (eBA vs ZUP)'}</th>
                <th className="py-2.5 px-3 font-normal">{lang === 'ru' ? 'Паспорт и ИНН' : 'Pasaport & İNN'}</th>
                <th className="py-2.5 px-3 font-normal">{lang === 'ru' ? 'Выявленные расхождения' : 'Tespit Edilen Fark Detayı'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {paginatedRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400 text-xs">
                    {lang === 'ru'
                      ? 'По выбранным критериям записей не найдено.'
                      : 'Seçilen filtre kriterlerine uygun personel kaydı bulunamadı.'}
                  </td>
                </tr>
              ) : (
                paginatedRecords.map((row) => {
                  const hasSicilDiff = row.diffFlags.includes('SICIL_FORMAT');
                  const hasPassDiff = row.diffFlags.includes('PASSPORT_DIFF');
                  const hasPermitDiff = row.diffFlags.includes('PERMIT_DIFF');
                  const hasInnDiff =
                    row.diffFlags.includes('INN_DIFF') || row.diffFlags.includes('INN_MISSING_EBA');

                  return (
                    <tr
                      key={row.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors align-top"
                    >
                      {/* Sicil No */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="text-slate-900 dark:text-white">
                          eBA: <span className="font-mono">{row.sicil_no}</span>
                        </div>
                        <div
                          className={`text-[11px] font-mono ${hasSicilDiff
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                            }`}
                        >
                          ZUP: {row.zup_tabel_no}
                        </div>
                      </td>

                      {/* Name & Kiril Name */}
                      <td className="py-2.5 px-3">
                        <div className="text-slate-900 dark:text-white">{row.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.kiril_name}
                        </div>
                        <div className="text-[10.5px] text-indigo-600 dark:text-indigo-400 mt-0.5">
                          {row.uyruk}
                        </div>
                      </td>

                      {/* Region / Project / Firma */}
                      <td className="py-2.5 px-3">
                        <div className="text-slate-800 dark:text-slate-200">{row.region}</div>
                        {(row.zup_department_tr || row.zup_department_ru) && (
                          <div className="text-[10.5px] text-indigo-600 dark:text-indigo-400 truncate max-w-[195px]">
                            1C: {lang === 'ru' ? row.zup_department_ru : row.zup_department_tr}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                          {row.firma}
                        </div>
                        <div className="text-[10.5px] text-emerald-700 dark:text-emerald-400 truncate max-w-[195px]">
                          Real: {row.gorev || '—'}
                        </div>
                        {row.zup_position && row.zup_position !== '—' && (
                          <div className="text-[10.5px] text-indigo-600 dark:text-indigo-400 truncate max-w-[195px]">
                            Resmi: {row.zup_position}
                          </div>
                        )}
                      </td>

                      {/* Employment Status (eBA vs 1C ZUP) */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] border w-fit ${row.eba_status === 'Mevcut' || row.eba_status === 'Mevcut (Aktif)'
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                              : 'bg-rose-50 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                              }`}
                          >
                            eBA: {row.eba_status}
                            {row.eba_exit_date && row.eba_exit_date !== '—' ? ` (${row.eba_exit_date})` : ''}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] border w-fit ${row.zup_status.includes('Aktif')
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              }`}
                          >
                            ZUP: {row.zup_status}
                          </span>
                        </div>
                      </td>

                      {/* Permit Status (eBA vs 1C ZUP) */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="text-[11px] text-slate-800 dark:text-slate-200">
                          eBA: <span className="font-mono">{row.eba_permit}</span>
                        </div>
                        <div
                          className={`text-[11px] ${hasPermitDiff
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                            }`}
                        >
                          ZUP: <span className="font-mono">{row.zup_permit}</span>
                        </div>
                      </td>

                      {/* Passport & INN */}
                      <td className="py-2.5 px-3 whitespace-nowrap text-[11px]">
                        <div
                          className={
                            hasPassDiff
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          Pasp: {row.eba_passport} / {row.zup_passport}
                        </div>
                        <div
                          className={
                            hasInnDiff
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          İNN: {row.eba_inn} / {row.zup_inn}
                        </div>
                      </td>

                      {/* Discrepancy Details */}
                      <td className="py-2.5 px-3 max-w-xs">
                        <div className="space-y-1">
                          {(lang === 'ru' ? row.diffDetailsRu : row.diffDetailsTr).map((msg, i) => (
                            <div
                              key={i}
                              className={`text-[11px] leading-snug px-2 py-0.5 rounded border ${row.risk === 'Kritik'
                                ? 'bg-rose-50/80 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200/70 dark:border-rose-800/60'
                                : row.risk === 'Orta'
                                  ? 'bg-amber-50/80 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-800/60'
                                  : 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200/70 dark:border-slate-700/60'
                                }`}
                            >
                              {msg}
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500 dark:text-slate-400">
          <div>
            {lang === 'ru'
              ? `Показано ${(page - 1) * pageSize + (paginatedRecords.length ? 1 : 0)}–${(page - 1) * pageSize + paginatedRecords.length
              } из ${filteredRecords.length}`
              : `Toplam ${filteredRecords.length.toLocaleString('tr-TR')} kayıttan ${(page - 1) * pageSize + (paginatedRecords.length ? 1 : 0)
              }–${(page - 1) * pageSize + paginatedRecords.length} arası gösteriliyor`}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
