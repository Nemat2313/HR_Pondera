'use client';

import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  CalendarClock,
  Download,
  FileArchive,
  Loader2,
  Paperclip,
  Play,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PonderaInlineFnsInnModal,
  PonderaReceiptLightboxModal,
} from './PatentReceiptToolsModals';

export interface PonderaReceiptBatchRow {
  id: string;
  file_name: string;
  file_sha256: string;
  file_size_bytes: number;
  tax_year: number;
  total_receipts: number;
  sent_to_1c_count: number;
  deferred_next_year_count: number;
  error_count: number;
  total_amount: number;
  uploaded_by: string;
  created_at: string;
}

export interface PonderaReceiptRegistryRow {
  id: string;
  batch_id: string;
  batch_file_name: string;
  page_number: number;
  receipt_fingerprint: string;
  source_year: number;
  target_year: number;
  full_name: string;
  norm_name: string;
  tabel_no: string;
  employee_matched: number;
  matched_in_1c: number;
  matched_name_1c: string;
  receipt_inn: string;
  employee_inn_1c: string;
  inn_status: string;
  op_date: string;
  original_amount: number;
  amount_current_year: number;
  amount_next_year: number;
  period_status: 'current_year' | 'split_transition' | 'next_year_only';
  comment_current_year: string;
  comment_next_year: string;
  kbk: string;
  recipient_inn: string;
  oktmo: string;
  requisites_ok: number;
  requisites_issues: string;
  status: string;
  onec_doc_number: string;
  onec_ref_key: string;
  onec_posted: number;
  onec_attached: number;
  onec_push_message: string;
  onec_pushed_at: string;
  next_year_doc_number: string;
  next_year_ref_key: string;
  next_year_posted: number;
  next_year_pushed_at: string;
  receipt_file_id: string;
  created_at: string;
  sicil_no?: string;
  verified_fns_inn?: string;
  fns_inn_status?: string;
  fns_inn_verified_at?: string;
  fns_inn_screenshot?: string;
  dogum_tarihi?: string;
  pasaport_seri?: string;
  pasaport_no?: string;
  pasaport_verilis?: string;
  uyruk?: string;
}

interface Props {
  isRu: boolean;
  batches: PonderaReceiptBatchRow[];
  rows: PonderaReceiptRegistryRow[];
  getAuthHeaders: () => Record<string, string>;
  onRefresh: () => void;
  onTriggerUpload: () => void;
}

const fmtRub = (v: number) => `${Math.round(Number(v || 0)).toLocaleString('ru-RU')} ₽`;

export default function PatentReceiptRegistryTab({
  isRu,
  batches,
  rows,
  getAuthHeaders,
  onRefresh,
  onTriggerUpload,
}: Props) {
  const L = (tr: string, ru: string) => (isRu ? ru : tr);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [batchFilter, setBatchFilter] = useState<string>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [showBatches, setShowBatches] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pushMode, setPushMode] = useState<'draft' | 'posted'>('draft');
  const [pushBusy, setPushBusy] = useState(false);
  const [pushingId, setPushingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [edits, setEdits] = useState<Record<string, { full_name?: string }>>({});
  const [lightboxRowId, setLightboxRowId] = useState<string | null>(null);
  const [innVerifyRowId, setInnVerifyRowId] = useState<string | null>(null);

  const kpis = useMemo(() => {
    const totalCount = rows.length;
    const totalCost = rows.reduce((s, r) => s + Number(r.original_amount || 0), 0);
    const postedCount = rows.filter((r) => Boolean(r.onec_posted) || r.status === 'posted_1c').length;
    const draftCount = rows.filter((r) => Boolean(r.onec_doc_number) && !r.onec_posted).length;
    const sentRows = rows.filter((r) => Boolean(r.onec_doc_number));
    const sentAmount = sentRows.reduce((s, r) => s + Number(r.amount_current_year || 0), 0);
    const nextYearPending = rows.filter(
      (r) => Number(r.amount_next_year || 0) > 0 && !r.next_year_doc_number
    );
    const nextYearAmount = nextYearPending.reduce((s, r) => s + Number(r.amount_next_year || 0), 0);
    const nextYearSentCount = rows.filter((r) => Boolean(r.next_year_doc_number)).length;
    const matchedEmp = rows.filter((r) => Boolean(r.employee_matched) || Boolean(r.matched_in_1c)).length;
    const errorCount = rows.filter(
      (r) => r.status === 'error' || r.inn_status === 'mismatch' || !r.requisites_ok
    ).length;

    return {
      totalCount,
      totalCost,
      postedCount,
      draftCount,
      sentAmount,
      nextYearPendingCount: nextYearPending.length,
      nextYearAmount,
      nextYearSentCount,
      matchedEmp,
      errorCount,
      batchCount: batches.length,
    };
  }, [rows, batches]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (batchFilter !== 'ALL' && r.batch_id !== batchFilter) return false;
      if (yearFilter !== 'ALL') {
        const y = Number(yearFilter);
        if (y === 2027) {
          if (!(Number(r.amount_next_year || 0) > 0 || r.target_year === 2027)) return false;
        } else if (r.source_year !== y) return false;
      }
      if (statusFilter === 'SENT_1C' && !r.onec_doc_number) return false;
      if (statusFilter === 'DRAFT_1C' && !(r.onec_doc_number && !r.onec_posted)) return false;
      if (statusFilter === 'POSTED_1C' && !r.onec_posted) return false;
      if (
        statusFilter === 'NEXT_YEAR' &&
        !(Number(r.amount_next_year || 0) > 0 && !r.next_year_doc_number)
      ) {
        return false;
      }
      if (statusFilter === 'READY' && r.status !== 'ready') return false;
      if (
        statusFilter === 'ERROR' &&
        !(r.status === 'error' || r.inn_status === 'mismatch' || !r.requisites_ok)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        r.receipt_inn.toLowerCase().includes(q) ||
        r.tabel_no.toLowerCase().includes(q) ||
        r.onec_doc_number.toLowerCase().includes(q) ||
        r.next_year_doc_number.toLowerCase().includes(q) ||
        r.batch_file_name.toLowerCase().includes(q) ||
        r.op_date.toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter, batchFilter, yearFilter]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const pushSingle = async (
    row: PonderaReceiptRegistryRow,
    mode: 'current_year' | 'next_year'
  ): Promise<boolean> => {
    const isNext = mode === 'next_year';
    const fullName = String(edits[row.id]?.full_name ?? row.full_name).trim();
    const sendYear = isNext ? row.source_year + 1 : row.source_year;
    const sendAmount = isNext
      ? Number(row.amount_next_year || 0)
      : Number(row.amount_current_year || row.original_amount || 0);
    const sendComment = isNext
      ? row.comment_next_year || `январь ${sendYear}`
      : row.comment_current_year || '';
    if (!fullName || sendAmount <= 0) return false;

    setPushingId(row.id);
    try {
      const res = await fetch('/api/patent-ndfl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          action: 'create_1c_receipt',
          registryId: row.id,
          receiptFingerprint: row.receipt_fingerprint,
          isNextYearPush: isNext,
          fullName,
          taxYear: sendYear,
          amount: sendAmount,
          opDate: row.op_date,
          comment: sendComment,
          postDoc: pushMode === 'posted',
          receiptFileId: row.receipt_file_id || undefined,
          expectedInn: row.receipt_inn || undefined,
          originalAmount: row.original_amount,
          deferredNextYearAmount: isNext ? 0 : row.amount_next_year,
          nextYearComment: row.comment_next_year,
          kbk: row.kbk,
          recipientInn: row.recipient_inn,
          oktmo: row.oktmo,
          lang: isRu ? 'ru' : 'tr',
        }),
      });
      const data = await res.json();
      if (data?.success) {
        setNotice({ type: 'success', text: data.message || L('1C aktarımı başarılı.', 'Успешно отправлено в 1С.') });
        onRefresh();
        return true;
      } else {
        setNotice({ type: 'error', text: data?.message || L('1C aktarım hatası.', 'Ошибка отправки в 1С.') });
        onRefresh();
        return false;
      }
    } catch {
      setNotice({ type: 'error', text: L('Sunucu bağlantı hatası.', 'Ошибка соединения с сервером.') });
      return false;
    } finally {
      setPushingId(null);
    }
  };

  const handleSaveRegistryInn = async (rowId: string, newInn: string) => {
    await fetch('/api/patent-ndfl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ action: 'update_registry_inn', id: rowId, receiptInn: newInn }),
    });
    setNotice({ type: 'success', text: L('Fiş ИНН güncellendi.', 'ИНН чека обновлён.') });
    onRefresh();
  };

  const handleBulkPush = async (mode: 'current_year' | 'next_year') => {
    const targets = rows.filter((r) => {
      if (!selectedIds.has(r.id)) return false;
      return mode === 'next_year'
        ? Number(r.amount_next_year || 0) > 0 && !r.next_year_doc_number
        : Number(r.amount_current_year || 0) > 0 && !r.onec_doc_number;
    });
    if (targets.length === 0) return;
    setPushBusy(true);
    let ok = 0;
    let fail = 0;
    for (const r of targets) {
      const res = await pushSingle(r, mode);
      if (res) ok++;
      else fail++;
    }
    setPushBusy(false);
    setNotice({
      type: fail === 0 ? 'success' : 'error',
      text: L(
        `1C aktarımı tamamlandı (${mode === 'next_year' ? '2027' : '2026'} · ${pushMode === 'draft' ? 'Taslak' : 'Onaylı'}): ${ok} başarılı, ${fail} hata.`,
        `Отправка в 1С завершена (${mode === 'next_year' ? '2027' : '2026'}): успешно ${ok}, ошибок ${fail}.`
      ),
    });
  };

  const handlePostDraft = async (row: PonderaReceiptRegistryRow) => {
    if (!row.onec_ref_key) return;
    setPushingId(row.id);
    try {
      const res = await fetch('/api/patent-ndfl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ action: 'post_1c_receipt', refKey: row.onec_ref_key, registryId: row.id, lang: isRu ? 'ru' : 'tr' }),
      });
      const data = await res.json();
      setNotice({ type: data?.success ? 'success' : 'error', text: data?.message || '' });
      onRefresh();
    } finally {
      setPushingId(null);
    }
  };

  const handleDelete = async (row: PonderaReceiptRegistryRow) => {
    await fetch('/api/patent-ndfl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ action: 'delete_registry_item', id: row.id }),
    });
    onRefresh();
  };

  const handleDeleteBatch = async (batch: PonderaReceiptBatchRow) => {
    if (batch.sent_to_1c_count > 0) return;
    const res = await fetch('/api/patent-ndfl', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ action: 'delete_registry_batch', batchId: batch.id }),
    });
    const data = await res.json().catch(() => ({}));
    if (data?.success) {
      if (batchFilter === batch.id) setBatchFilter('ALL');
      setNotice({ type: 'success', text: L(`Paket silindi: ${batch.file_name}`, `Пакет удалён: ${batch.file_name}`) });
      onRefresh();
    } else if (data?.message) {
      setNotice({ type: 'error', text: data.message });
    }
  };

  const handleExportExcel = () => {
    if (filteredRows.length === 0) return;
    const s1 = filteredRows.map((r, i) => ({
      '№': i + 1,
      'Ödeme Tarihi': r.op_date,
      'Ad Soyad (ФИО)': r.full_name,
      'Sicil No': r.tabel_no || '',
      'Fiş ИНН': r.receipt_inn || '',
      '1C ИНН': r.employee_inn_1c || '',
      'Toplam Fiş Maliyeti (₽)': Number(r.original_amount || 0),
      '2026 Tutarı (₽)': Number(r.amount_current_year || 0),
      '2027 Devir Tutarı (₽)': Number(r.amount_next_year || 0),
      'Durum': r.status,
      '1C Belge № (2026)': r.onec_doc_number || '',
      '1C Belge № (2027)': r.next_year_doc_number || '',
      '2026 Yorum': r.comment_current_year || '',
      '2027 Yorum': r.comment_next_year || '',
      'ZIP / PDF Paketi': r.batch_file_name || '',
      'Hata / Açıklama': r.onec_push_message || '',
    }));
    const s2 = batches.map((b, i) => ({
      '№': i + 1,
      'Yükleme Tarihi': b.created_at,
      'Dosya Adı': b.file_name,
      'SHA-256': b.file_sha256.slice(0, 16),
      'Fiş Sayısı': b.total_receipts,
      "1C'ye Gönderilen": b.sent_to_1c_count,
      '2027 Devir': b.deferred_next_year_count,
      'Hata': b.error_count,
      'Toplam Maliyet (₽)': Number(b.total_amount || 0),
      'Yükleyen': b.uploaded_by || '',
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s1), 'Patent_Fis_Reestri');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(s2), 'ZIP_Paketleri');
    XLSX.writeFile(wb, `Pondera_Patent_Fis_Maliyet_Reestri_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const sel2026 = rows.filter(
    (r) => selectedIds.has(r.id) && Number(r.amount_current_year || 0) > 0 && !r.onec_doc_number
  ).length;
  const sel2027 = rows.filter(
    (r) => selectedIds.has(r.id) && Number(r.amount_next_year || 0) > 0 && !r.next_year_doc_number
  ).length;

  return (
    <div className="space-y-4">
      {/* Header (Light & Dark adaptive) */}
      <div className="rounded-2xl bg-gradient-to-r from-indigo-50 via-white to-emerald-50/80 dark:from-indigo-950 dark:via-slate-900 dark:to-emerald-950 border border-indigo-200/80 dark:border-indigo-500/30 p-4 text-slate-900 dark:text-white flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Receipt className="w-5 h-5 text-emerald-700 dark:text-emerald-300" />
            <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
              {L(
                'Patent Ödeme Fişleri Reestri & Maliyet Takibi (1C OData Entegre)',
                'Реестр чеков оплаты патентов и затрат компании (интеграция с 1С)'
              )}
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-400/30">
              <ShieldCheck className="w-3 h-3 inline mr-1" />
              {L('SHA-256 Mükerrer ZIP Koruması', 'Защита от дублей ZIP (SHA-256)')}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            {L(
              'Tüm yüklenen ZIP/PDF fişlerin şirket maliyeti, 1C Taslak/Onaylı durumu, personel eşleşmesi ve 2027 mahsup havuzu.',
              'Единый реестр всех загруженных чеков: затраты, статус в 1С (Черновик/Проведён), сверка и очередь 2027 года.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTriggerUpload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{L('Yeni ZIP / PDF Fiş Yükle', 'Загрузить ZIP / PDF')}</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-white/10 hover:bg-slate-100 dark:hover:bg-white/20 border border-slate-300 dark:border-white/15 text-slate-800 dark:text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{L('Maliyet Reestri Excel', 'Реестр Excel')}</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-white/10 hover:bg-slate-100 dark:hover:bg-white/20 border border-slate-300 dark:border-white/15 text-slate-800 dark:text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{L('Yenile', 'Обновить')}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between ${
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-[11px] underline ml-3 cursor-pointer">
            Kapat
          </button>
        </div>
      )}

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className="text-left p-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 hover:border-indigo-400 cursor-pointer"
        >
          <p className="text-[10px] font-bold uppercase text-slate-500">{L('Toplam Maliyet', 'Общие затраты')}</p>
          <p className="text-lg font-black font-mono mt-0.5">{fmtRub(kpis.totalCost)}</p>
          <p className="text-[10px] text-slate-400">{kpis.totalCount} fiş</p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'SENT_1C' ? 'ALL' : 'SENT_1C')}
          className="text-left p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-300/70 dark:border-emerald-800 cursor-pointer"
        >
          <p className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
            {L("1C'ye Aktarılan", 'Передано в 1С')}
          </p>
          <p className="text-lg font-black font-mono text-emerald-700 dark:text-emerald-300 mt-0.5">
            {fmtRub(kpis.sentAmount)}
          </p>
          <p className="text-[10px] text-slate-500">
            Onaylı: {kpis.postedCount} · Taslak: {kpis.draftCount}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'NEXT_YEAR' ? 'ALL' : 'NEXT_YEAR')}
          className="text-left p-3 rounded-2xl bg-violet-50/60 dark:bg-violet-950/30 border border-violet-300/70 dark:border-violet-800 cursor-pointer"
        >
          <p className="text-[10px] font-bold uppercase text-violet-700 dark:text-violet-300">
            {L('2027 Mahsubu Bekleyen', 'Ожидает 2027 г.')}
          </p>
          <p className="text-lg font-black font-mono text-violet-700 dark:text-violet-300 mt-0.5">
            {fmtRub(kpis.nextYearAmount)}
          </p>
          <p className="text-[10px] text-slate-500">{kpis.nextYearPendingCount} fiş bekliyor</p>
        </button>

        <div className="p-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800">
          <p className="text-[10px] font-bold uppercase text-slate-500">{L('Personel / 1C Eşleşen', 'Сопоставлено')}</p>
          <p className="text-lg font-black text-sky-600 dark:text-sky-400 mt-0.5">
            {kpis.matchedEmp} / {kpis.totalCount}
          </p>
          <p className="text-[10px] text-slate-400">
            {kpis.totalCount > 0 ? `%${Math.round((kpis.matchedEmp / kpis.totalCount) * 100)}` : '0%'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'ERROR' ? 'ALL' : 'ERROR')}
          className="text-left p-3 rounded-2xl bg-rose-50/60 dark:bg-rose-950/30 border border-rose-300/70 dark:border-rose-800 cursor-pointer"
        >
          <p className="text-[10px] font-bold uppercase text-rose-700 dark:text-rose-300">
            {L('Hata / İnceleme', 'Ошибки / ИНН')}
          </p>
          <p className="text-lg font-black text-rose-600 dark:text-rose-400 mt-0.5">{kpis.errorCount}</p>
          <p className="text-[10px] text-slate-500">ИНН / 1C eşleşme</p>
        </button>

        <button
          type="button"
          onClick={() => setShowBatches((v) => !v)}
          className="text-left p-3 rounded-2xl bg-white dark:bg-[#0F172A] border border-amber-300/70 dark:border-amber-800 cursor-pointer"
        >
          <p className="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
            {L('ZIP / PDF Paketleri', 'Пакеты ZIP/PDF')}
          </p>
          <p className="text-lg font-black mt-0.5">{kpis.batchCount}</p>
          <p className="text-[10px] text-slate-400">{showBatches ? 'Gizle' : 'Geçmişi aç'}</p>
        </button>
      </div>

      {showBatches && (
        <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-amber-300/60 dark:border-amber-800 overflow-hidden">
          <div className="px-4 py-2 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-xs font-bold flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <FileArchive className="w-4 h-4 text-amber-600" />
              {L('Yüklenen ZIP / PDF Paket Geçmişi', 'История загруженных ZIP / PDF пакетов')}
            </span>
            <span>{batches.length} paket</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b text-[11px] text-slate-500">
                <tr>
                  <th className="py-2 px-3">Tarih</th>
                  <th className="py-2 px-3">Dosya</th>
                  <th className="py-2 px-3">SHA-256</th>
                  <th className="py-2 px-3 text-right">Fiş</th>
                  <th className="py-2 px-3 text-right">1C</th>
                  <th className="py-2 px-3 text-right">2027</th>
                  <th className="py-2 px-3 text-right">Hata</th>
                  <th className="py-2 px-3 text-right">Tutar</th>
                  <th className="py-2 px-3 text-right">Filtre</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="py-1.5 px-3 font-mono text-[11px]">{b.created_at}</td>
                    <td className="py-1.5 px-3 font-semibold">{b.file_name}</td>
                    <td className="py-1.5 px-3 font-mono text-[10px] text-slate-400">{b.file_sha256.slice(0, 12)}…</td>
                    <td className="py-1.5 px-3 text-right font-bold">{b.total_receipts}</td>
                    <td className="py-1.5 px-3 text-right text-emerald-600 font-bold">{b.sent_to_1c_count}</td>
                    <td className="py-1.5 px-3 text-right text-violet-600 font-bold">{b.deferred_next_year_count}</td>
                    <td className="py-1.5 px-3 text-right text-rose-600 font-bold">{b.error_count}</td>
                    <td className="py-1.5 px-3 text-right font-mono font-bold">{fmtRub(b.total_amount)}</td>
                    <td className="py-1.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setBatchFilter(batchFilter === b.id ? 'ALL' : b.id)}
                          className="px-2 py-0.5 rounded-lg border text-[10px] font-bold cursor-pointer"
                        >
                          {batchFilter === b.id ? L('Seçili', 'Выбран') : L('Göster', 'Показать')}
                        </button>
                        {b.sent_to_1c_count === 0 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteBatch(b)}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                            title={L("1C'ye gönderilmemiş paketi sil", 'Удалить неотправленный пакет')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Filter & Actions */}
      <div className="rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="p-3 bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ФИО, ИНН, belge №, ZIP..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs w-52"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              <option value="ALL">{L('Tüm Durumlar', 'Все статусы')} ({rows.length})</option>
              <option value="READY">{L('Hazır', 'Готово')}</option>
              <option value="DRAFT_1C">{L('1C Taslak', 'Черновик в 1С')} ({kpis.draftCount})</option>
              <option value="POSTED_1C">{L('1C Onaylı', 'Проведён в 1С')} ({kpis.postedCount})</option>
              <option value="NEXT_YEAR">{L('2027 Mahsubu Bekleyen', 'Ожидает 2027 г.')} ({kpis.nextYearPendingCount})</option>
              <option value="ERROR">{L('Hata / ИНН', 'Ошибки / ИНН')} ({kpis.errorCount})</option>
            </select>
            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-semibold"
            >
              <option value="ALL">{L('Tüm Yıllar', 'Все годы')}</option>
              <option value="2026">2026</option>
              <option value="2027">2027</option>
            </select>
            {batchFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setBatchFilter('ALL')}
                className="px-2 py-1 rounded-lg bg-indigo-100 text-indigo-700 text-[11px] font-bold cursor-pointer"
              >
                Paketi temizle ×
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setPushMode('draft')}
                className={`px-2 py-1 rounded-lg font-semibold cursor-pointer ${
                  pushMode === 'draft' ? 'bg-sky-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                📝 Taslak
              </button>
              <button
                type="button"
                onClick={() => setPushMode('posted')}
                className={`px-2 py-1 rounded-lg font-semibold cursor-pointer ${
                  pushMode === 'posted' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                ✓ Onaylı
              </button>
            </div>
            {sel2026 > 0 && (
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => handleBulkPush('current_year')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {pushBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                <span>2026 → 1C ({sel2026})</span>
              </button>
            )}
            {sel2027 > 0 && (
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => handleBulkPush('next_year')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {pushBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarClock className="w-3.5 h-3.5" />}
                <span>2027 → 1C ({sel2027})</span>
              </button>
            )}
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            {L(
              'Henüz fiş kaydı yok. Yukarıdan «Yeni ZIP / PDF Fiş Yükle» ile fiş paketi yüklediğinizde tüm fişler otomatik olarak burada listelenir.',
              'Чеков пока нет. Загрузите ZIP / PDF — все чеки автоматически попадут в реестр.'
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-slate-50 dark:bg-slate-900 border-b text-slate-600 dark:text-slate-300 text-xs font-bold">
                <tr>
                  <th className="py-2.5 px-2.5">
                    <input
                      type="checkbox"
                      className="w-4 h-4 cursor-pointer"
                      checked={filteredRows.length > 0 && filteredRows.every((r) => selectedIds.has(r.id))}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? new Set(filteredRows.map((r) => r.id)) : new Set())
                      }
                    />
                  </th>
                  <th className="py-2.5 px-2.5">{L('Fiş & Tarih', 'Чек и дата')}</th>
                  <th className="py-2.5 px-2.5">{L('Ad Soyad (ФИО) & ИНН / ФНС', 'ФИО и ИНН / ФНС')}</th>
                  <th className="py-2.5 px-2.5 text-right">{L('Maliyet', 'Сумма')}</th>
                  <th className="py-2.5 px-2.5 text-right">2026 / 2027</th>
                  <th className="py-2.5 px-2.5">{L('Durum & 1C', 'Статус 1С')}</th>
                  <th className="py-2.5 px-2.5 text-right">{L('İşlem', 'Действие')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRows.map((row) => {
                  const isBusy = pushingId === row.id;
                  const cleanFns = String(row.verified_fns_inn || '').replace(/\D/g, '');
                  const cleanRec = String(row.receipt_inn || '').replace(/\D/g, '');
                  const clean1c = String(row.employee_inn_1c || '').replace(/\D/g, '');
                  return (
                    <tr
                      key={row.id}
                      className={
                        row.status === 'error' || row.inn_status === 'mismatch'
                          ? 'bg-rose-50/50 dark:bg-rose-950/20 hover:bg-rose-50/80'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-900/40'
                      }
                    >
                      <td className="py-2.5 px-2.5 align-top">
                        <input
                          type="checkbox"
                          className="w-4 h-4 mt-0.5 cursor-pointer"
                          checked={selectedIds.has(row.id)}
                          onChange={() => toggleSelect(row.id)}
                        />
                      </td>
                      <td className="py-2.5 px-2.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setLightboxRowId(row.id)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                              row.receipt_file_id
                                ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-200 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100'
                                : 'border-slate-200 dark:border-slate-700 text-slate-400'
                            }`}
                            title={L("Sunucudaki fişi aç ve ИНН'yi kontrol et", 'Открыть чек с сервера и сверить ИНН')}
                          >
                            <Paperclip className="w-3.5 h-3.5" />#{row.page_number}
                          </button>
                          <span className="font-mono text-xs font-semibold">{row.op_date}</span>
                        </div>
                        <p className="text-[11px] text-slate-400 truncate max-w-[150px] mt-1">{row.batch_file_name}</p>
                      </td>
                      <td className="py-2.5 px-2.5 align-top min-w-[250px]">
                        {row.status === 'error' && !row.onec_doc_number ? (
                          <input
                            value={edits[row.id]?.full_name ?? row.full_name}
                            onChange={(e) =>
                              setEdits((prev) => ({ ...prev, [row.id]: { full_name: e.target.value } }))
                            }
                            className="w-full px-2 py-1 rounded-lg border border-rose-300 bg-white dark:bg-slate-950 text-xs font-semibold"
                          />
                        ) : (
                          <div className="font-bold text-[13px]">{row.full_name}</div>
                        )}
                        <div className="text-xs font-mono text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1">
                          {row.tabel_no && <span className="text-emerald-600 font-bold">#{row.tabel_no}</span>}
                          {row.receipt_inn && (
                            <span>
                              {L('Fiş ИНН', 'Чек ИНН')}: {row.receipt_inn}
                            </span>
                          )}
                          {clean1c && row.inn_status === 'mismatch' && (
                            <span className="inline-flex items-center gap-1">
                              <span className="text-rose-600 font-bold">≠ 1С: {clean1c}</span>
                              <button
                                type="button"
                                onClick={() => handleSaveRegistryInn(row.id, clean1c)}
                                className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-sans text-[11px] font-bold cursor-pointer"
                              >
                                ↳ {L("1C'den Eşle", 'Из 1С')}
                              </button>
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {cleanFns && (
                            <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-md px-2 py-0.5 font-bold">
                              ✓ ФНС: {cleanFns}
                              {clean1c && cleanFns === clean1c && cleanRec !== cleanFns && (
                                <span className="font-sans text-[11px] text-amber-700 dark:text-amber-300">
                                  ({L('ФНС = 1C', 'ФНС = 1С')})
                                </span>
                              )}
                              {cleanRec && cleanFns === cleanRec && clean1c && clean1c !== cleanFns && (
                                <span className="font-sans text-[11px] text-rose-700 dark:text-rose-300">
                                  ({L('ФНС = Fiş', 'ФНС = Чек')})
                                </span>
                              )}
                            </span>
                          )}
                          {(row.inn_status === 'mismatch' || !cleanFns) && (
                            <button
                              type="button"
                              onClick={() => setInnVerifyRowId(row.id)}
                              className={`px-2 py-0.5 rounded-md text-[11px] font-bold cursor-pointer border ${
                                row.inn_status === 'mismatch'
                                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white border-indigo-600'
                                  : 'bg-white dark:bg-slate-900 border-indigo-300 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50'
                              }`}
                            >
                              🔍 {L('ФНС ИНН', 'ФНС ИНН')}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 align-top text-right font-mono font-bold whitespace-nowrap">
                        {fmtRub(row.original_amount)}
                      </td>
                      <td className="py-2 px-2.5 align-middle text-right font-mono text-xs whitespace-nowrap">
                        {Number(row.amount_current_year || 0) > 0 && (
                          <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            {row.source_year}: {fmtRub(row.amount_current_year)}
                          </div>
                        )}
                        {Number(row.amount_next_year || 0) > 0 && (
                          <div className="flex items-center justify-end gap-1 mt-0.5">
                            <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold font-sans">
                              {row.source_year + 1}
                            </span>
                            <span className="text-orange-600 dark:text-orange-400 font-bold">
                              → {fmtRub(row.amount_next_year)}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 align-top max-w-[290px]">
                        <div className="space-y-1">
                          {row.onec_doc_number && (
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-xs font-bold ${
                                row.onec_posted
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-sky-100 text-sky-700'
                              }`}
                            >
                              {row.onec_posted
                                ? `✓ ${L('Onaylı', 'Проведён')} (${row.onec_doc_number})`
                                : `📝 ${L('Taslak', 'Черновик')} (${row.onec_doc_number})`}
                            </span>
                          )}
                          {row.next_year_doc_number ? (
                            <span className="inline-block ml-1 px-2 py-0.5 rounded-md text-xs font-bold bg-violet-100 text-violet-700">
                              ✓ 2027 1С ({row.next_year_doc_number})
                            </span>
                          ) : Number(row.amount_next_year || 0) > 0 ? (
                            <span className="inline-block ml-1 px-2 py-0.5 rounded-md text-xs font-bold bg-violet-100 text-violet-700">
                              ⏳ {L('2027 Bekliyor', 'Ожидает 2027 г.')}
                            </span>
                          ) : null}
                          {(row.status === 'error' || (!row.onec_doc_number && row.onec_push_message)) && (
                            <div className="text-xs leading-snug text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg px-2 py-1.5 whitespace-normal break-words">
                              {row.onec_push_message || L('Hata — kontrol edin', 'Ошибка — проверьте данные')}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {Number(row.amount_current_year || 0) > 0 && !row.onec_doc_number && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => pushSingle(row, 'current_year')}
                              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isBusy ? '…' : pushMode === 'draft' ? L('Taslak 1C', 'Черновик') : L('Onaylı 1C', 'Провести')}
                            </button>
                          )}
                          {row.onec_doc_number && !row.onec_posted && row.onec_ref_key && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handlePostDraft(row)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isBusy ? '…' : L('Onayla', 'Провести')}
                            </button>
                          )}
                          {Number(row.amount_next_year || 0) > 0 && !row.next_year_doc_number && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => pushSingle(row, 'next_year')}
                              className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {isBusy ? '…' : '2027 → 1С'}
                            </button>
                          )}
                          {!row.onec_doc_number && !row.next_year_doc_number && (
                            <button
                              type="button"
                              onClick={() => handleDelete(row)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 cursor-pointer"
                              title={L('Sil', 'Удалить')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Top-layer Receipt Lightbox Modal */}
      {(() => {
        const lbRow = lightboxRowId ? rows.find((r) => r.id === lightboxRowId) : null;
        return (
          <PonderaReceiptLightboxModal
            open={Boolean(lbRow)}
            isRu={isRu}
            target={
              lbRow
                ? {
                    title: lbRow.full_name || L('Patent Ödeme Fişi', 'Чек оплаты патента'),
                    pageNumber: lbRow.page_number,
                    opDate: lbRow.op_date,
                    amount: lbRow.original_amount,
                    receiptFileUrl: lbRow.receipt_file_id
                      ? `/api/patent-ndfl?action=receipt_file&id=${encodeURIComponent(lbRow.receipt_file_id)}`
                      : undefined,
                    receiptInn: lbRow.receipt_inn,
                    employeeInn1c: lbRow.employee_inn_1c,
                    verifiedFnsInn: lbRow.verified_fns_inn,
                    fnsInnVerifiedAt: lbRow.fns_inn_verified_at,
                    fnsInnScreenshot: lbRow.fns_inn_screenshot,
                    innStatus: lbRow.inn_status,
                  }
                : null
            }
            onClose={() => setLightboxRowId(null)}
            onSaveReceiptInn={(newInn) => {
              if (lbRow) return handleSaveRegistryInn(lbRow.id, newInn);
            }}
            onOpenInnVerify={() => {
              if (lbRow) setInnVerifyRowId(lbRow.id);
            }}
          />
        );
      })()}

      {/* Top-layer Inline FNS INN Verification Sub-Modal */}
      {(() => {
        const vRow = innVerifyRowId ? rows.find((r) => r.id === innVerifyRowId) : null;
        return (
          <PonderaInlineFnsInnModal
            open={Boolean(vRow)}
            isRu={isRu}
            getAuthHeaders={getAuthHeaders}
            target={
              vRow
                ? {
                    fullName: vRow.full_name,
                    sicilNo: vRow.sicil_no || vRow.tabel_no,
                    receiptInn: vRow.receipt_inn,
                    employeeInn1c: vRow.employee_inn_1c,
                    verifiedFnsInn: vRow.verified_fns_inn,
                    dogumTarihi: vRow.dogum_tarihi,
                    pasaportSeri: vRow.pasaport_seri,
                    pasaportNo: vRow.pasaport_no,
                    pasaportVerilis: vRow.pasaport_verilis,
                    uyruk: vRow.uyruk,
                  }
                : null
            }
            onClose={() => setInnVerifyRowId(null)}
            onVerified={async ({ inn, applyToReceipt }) => {
              if (vRow && applyToReceipt) {
                await handleSaveRegistryInn(vRow.id, inn);
              } else {
                onRefresh();
              }
            }}
          />
        );
      })()}
    </div>
  );
}
