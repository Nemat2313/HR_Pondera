'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  Loader2,
  RotateCw,
  Save,
  Search,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

export interface PonderaReceiptLightboxTarget {
  title: string;
  pageNumber?: number;
  opDate?: string;
  amount?: number;
  receiptFileUrl?: string;
  receiptInn: string;
  employeeInn1c?: string;
  verifiedFnsInn?: string;
  fnsInnVerifiedAt?: string;
  fnsInnScreenshot?: string;
  innStatus?: string;
}

export function PonderaReceiptLightboxModal({
  open,
  target,
  isRu,
  onClose,
  onSaveReceiptInn,
  onOpenInnVerify,
}: {
  open: boolean;
  target: PonderaReceiptLightboxTarget | null;
  isRu: boolean;
  onClose: () => void;
  onSaveReceiptInn?: (newInn: string) => void | Promise<void>;
  onOpenInnVerify?: () => void;
}) {
  const L = (tr: string, ru: string) => (isRu ? ru : tr);
  const [fitMode, setFitMode] = useState<'width' | 'page'>('width');
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [editInn, setEditInn] = useState('');
  const [savingInn, setSavingInn] = useState(false);

  useEffect(() => {
    if (!open || !target) return;
    setFitMode('width');
    setZoom(1);
    setRotation(0);
    setEditInn(String(target.receiptInn || '').replace(/\D/g, ''));
  }, [open, target?.receiptFileUrl, target?.receiptInn]);

  if (!open || !target) return null;

  const cleanEdit = editInn.replace(/\D/g, '');
  const clean1c = String(target.employeeInn1c || '').replace(/\D/g, '');
  const cleanFns = String(target.verifiedFnsInn || '').replace(/\D/g, '');
  const fileUrl = target.receiptFileUrl || '';
  const isImage = /\.(jpg|jpeg|png|webp)(\?|$)/i.test(fileUrl);

  const handleSave = async (overrideInn?: string) => {
    if (!onSaveReceiptInn) return;
    const val = (overrideInn !== undefined ? overrideInn : cleanEdit).replace(/\D/g, '').slice(0, 12);
    setEditInn(val);
    setSavingInn(true);
    try {
      await onSaveReceiptInn(val);
    } finally {
      setSavingInn(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[75] bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="w-[97vw] max-w-[1540px] h-[92vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-300 dark:border-slate-700 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950/70">
          <div className="flex items-center gap-2 min-w-0">
            <FileSearch className="w-5 h-5 text-indigo-600 shrink-0" />
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {target.title} {target.pageNumber ? `· #${target.pageNumber}` : ''}
              </h4>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
                {target.opDate && (
                  <span>
                    {L('Tarih', 'Дата')}: {target.opDate}
                  </span>
                )}
                {typeof target.amount === 'number' && target.amount > 0 && (
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                    {Math.round(target.amount).toLocaleString('ru-RU')} ₽
                  </span>
                )}
                {fileUrl && (
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    ✓ {L('Sunucuda kayıtlı', 'Сохранено на сервере')}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {fileUrl && (
              <a
                href={fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{L('Yeni Sekmede Aç', 'Открыть в новой вкладке')}</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
          <div className="flex-1 relative bg-slate-100 dark:bg-slate-950 overflow-hidden flex flex-col">
            <div className="flex-1 overflow-auto p-3 sm:p-4">
              {!fileUrl ? (
                <div className="h-full flex items-center justify-center text-sm text-slate-500">
                  {L('Fiş dosyası bulunamadı.', 'Файл чека не найден.')}
                </div>
              ) : isImage ? (
                <div className={fitMode === 'page' ? 'h-full flex items-center justify-center' : 'flex justify-center pb-16'}>
                  <img
                    src={fileUrl}
                    alt={target.title}
                    style={
                      fitMode === 'width'
                        ? {
                            width: `${Math.round(zoom * 100)}%`,
                            maxWidth: 'none',
                            height: 'auto',
                            transform: rotation ? `rotate(${rotation}deg)` : undefined,
                            transition: 'width 120ms ease',
                          }
                        : {
                            maxWidth: '100%',
                            maxHeight: '100%',
                            transform: `scale(${zoom}) rotate(${rotation}deg)`,
                            transformOrigin: 'center center',
                            transition: 'transform 120ms ease',
                          }
                    }
                    className="rounded-lg shadow-lg bg-white"
                  />
                </div>
              ) : (
                <iframe
                  src={`${fileUrl}#view=FitH`}
                  className="w-full h-full min-h-[75vh] rounded-lg border border-slate-300 bg-white"
                  title="Receipt PDF"
                />
              )}
            </div>

            {isImage && fileUrl && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 px-2.5 py-1.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-white shadow-xl border border-slate-300 dark:border-slate-700 backdrop-blur-xs">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/15 cursor-pointer"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono w-12 text-center font-bold">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.2).toFixed(2))))}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/15 cursor-pointer"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <span className="w-px h-4 bg-slate-300 dark:bg-slate-600 mx-1" />
                <button
                  type="button"
                  onClick={() => {
                    setFitMode('width');
                    setZoom(1);
                  }}
                  className={`px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                    fitMode === 'width' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                >
                  {L('Genişliğe Sığdır', 'По ширине')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFitMode('page');
                    setZoom(1);
                  }}
                  className={`px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                    fitMode === 'page' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                >
                  {L('Tüm Sayfa', 'Вся стр.')}
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/15 cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="w-full lg:w-[370px] border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-700 p-4 overflow-y-auto space-y-3.5 bg-white dark:bg-slate-900">
            <div>
              <h5 className="text-sm font-bold text-slate-900 dark:text-white">
                {L('ИНН Karşılaştırma ve Düzeltme', 'Сверка и исправление ИНН')}
              </h5>
              <p className="text-xs text-slate-500 mt-0.5">
                {L(
                  "Soldaki orijinal fişteki ИНН'yi okuyup OCR (0/8 vb.) veya 1C hatasını anında düzeltin.",
                  'Сверьте ИНН с оригиналом чека слева и сразу исправьте опечатку OCR (0/8 и др.).'
                )}
              </p>
            </div>

            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                {L('Fiş ИНН (düzenlenebilir)', 'ИНН в чеке (можно исправить)')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  value={editInn}
                  onChange={(e) => setEditInn(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="000000000000"
                  className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-sm font-semibold"
                />
                {onSaveReceiptInn && (
                  <button
                    type="button"
                    disabled={savingInn || cleanEdit === String(target.receiptInn || '').replace(/\D/g, '')}
                    onClick={() => handleSave()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-40"
                  >
                    {savingInn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>{L('Kaydet', 'Сохранить')}</span>
                  </button>
                )}
              </div>
              {clean1c && cleanEdit && (
                <div className={`text-xs font-semibold ${cleanEdit === clean1c ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {cleanEdit === clean1c
                    ? L('✓ 1C ИНН ile eşleşiyor!', '✓ Совпадает с ИНН в 1С!')
                    : L("⛔ 1C ИНН ile farklı — 1C ile eşleyin veya ФНС'den doğrulayın.", '⛔ Отличается от 1С — примените из 1С или проверьте в ФНС.')}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="text-xs font-semibold text-slate-500">{L('1C:ЗУП Kayıtlı ИНН', 'ИНН в 1С:ЗУП')}</div>
              <div className="font-mono text-base font-bold text-slate-900 dark:text-white">
                {clean1c || <span className="text-slate-400 text-sm font-normal">{L("1C'de ИНН yok", 'Нет ИНН в 1С')}</span>}
              </div>
              {clean1c.length === 12 && cleanEdit !== clean1c && onSaveReceiptInn && (
                <button
                  type="button"
                  disabled={savingInn}
                  onClick={() => handleSave(clean1c)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{L("1C ИНН'yi Fişe Uygula & Eşle", 'Применить ИНН из 1С к чеку')}</span>
                </button>
              )}
            </div>

            <div
              className={`p-3 rounded-xl border space-y-2 ${
                cleanFns
                  ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/40'
                  : 'border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30'
              }`}
            >
              <div className="text-xs font-bold flex items-center gap-1.5">
                <ShieldCheck className={`w-4 h-4 ${cleanFns ? 'text-emerald-600' : 'text-amber-600'}`} />
                <span>{L('ФНС Doğrulanmış ИНН', 'Подтверждённый ИНН (ФНС)')}</span>
              </div>
              {cleanFns ? (
                <>
                  <div className="font-mono text-base font-bold text-emerald-700 dark:text-emerald-300">{cleanFns}</div>
                  {target.fnsInnVerifiedAt && (
                    <div className="text-xs text-slate-500">
                      {L('Doğrulama', 'Проверено')}: {target.fnsInnVerifiedAt}
                    </div>
                  )}
                  {target.fnsInnScreenshot && (
                    <a
                      href={`/api/inn-snils/screenshot?file=${encodeURIComponent(target.fnsInnScreenshot)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{L('ФНС Ekran Görüntüsünü Aç', 'Открыть скриншот ФНС')}</span>
                    </a>
                  )}
                  {clean1c && cleanFns === clean1c && cleanEdit !== cleanFns && (
                    <div className="text-xs font-semibold text-amber-800 dark:text-amber-200 bg-amber-100/80 dark:bg-amber-900/50 rounded-lg p-2">
                      {L(
                        '✓ ФНС = 1C doğru! Sorun fişteki/OCR ИНН\'de. Soldaki fişi kontrol edip yukarıdan düzeltin.',
                        '✓ ФНС совпадает с 1С! Ошибка в распознавании или в чеке. Сверьте со сканом слева.'
                      )}
                    </div>
                  )}
                  {cleanEdit && cleanFns === cleanEdit && clean1c && clean1c !== cleanFns && (
                    <div className="text-xs font-semibold text-rose-800 dark:text-rose-200 bg-rose-100/80 dark:bg-rose-900/50 rounded-lg p-2">
                      {L(
                        '✓ ФНС = Fiş doğru! 1C:ЗУП personel kartındaki ИНН hatalı — muhasebe 1C\'de düzeltmelidir.',
                        '✓ ФНС совпадает с чеком! В карточке 1С:ЗУП неверный ИНН — нужно исправить в 1С.'
                      )}
                    </div>
                  )}
                  {onSaveReceiptInn && cleanEdit !== cleanFns && (
                    <button
                      type="button"
                      onClick={() => setEditInn(cleanFns)}
                      className="w-full py-1.5 px-3 rounded-lg text-xs font-semibold border border-emerald-400 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
                    >
                      {L("ФНС ИНН'yi Fiş Alanına Kopyala", 'Подставить ИНН из ФНС в поле чека')}
                    </button>
                  )}
                </>
              ) : (
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  {L(
                    'Bu personelin ИНН\'si henüz ИНН Doğrulama modülünde doğrulanmamış.',
                    'ИНН этого сотрудника ещё не подтверждён в модуле проверки ФНС.'
                  )}
                </div>
              )}

              {onOpenInnVerify && (
                <button
                  type="button"
                  onClick={onOpenInnVerify}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>
                    {cleanFns
                      ? L("ФНС'den Tekrar Doğrula (Sayfa Kapanmaz)", 'Проверить повторно в ФНС (без закрытия)')
                      : L('ФНС ИНН Doğrula (Sayfa Kapanmaz)', 'Проверить ИНН в ФНС (без закрытия)')}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface PonderaInlineInnVerifyTarget {
  fullName: string;
  sicilNo?: string;
  receiptInn?: string;
  employeeInn1c?: string;
  verifiedFnsInn?: string;
  dogumTarihi?: string;
  pasaportSeri?: string;
  pasaportNo?: string;
  pasaportVerilis?: string;
  uyruk?: string;
}

export function PonderaInlineFnsInnModal({
  open,
  target,
  isRu,
  getAuthHeaders,
  onClose,
  onVerified,
}: {
  open: boolean;
  target: PonderaInlineInnVerifyTarget | null;
  isRu: boolean;
  getAuthHeaders: () => Record<string, string>;
  onClose: () => void;
  onVerified: (result: { inn: string; applyToReceipt: boolean }) => void;
}) {
  const L = (tr: string, ru: string) => (isRu ? ru : tr);

  const [fam, setFam] = useState('');
  const [nam, setNam] = useState('');
  const [otch, setOtch] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [passSeries, setPassSeries] = useState('');
  const [passNo, setPassNo] = useState('');
  const [passIssue, setPassIssue] = useState('');
  const [uyruk, setUyruk] = useState('');

  const [busy, setBusy] = useState(false);
  const [foundInn, setFoundInn] = useState('');
  const [manualInn, setManualInn] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  useEffect(() => {
    if (!open || !target) return;
    const parts = String(target.fullName || '')
      .replace(/[\/\\]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    setFam(parts[0] || '');
    setNam(parts[1] || '');
    setOtch(parts.slice(2).join(' '));
    setBirthDate(target.dogumTarihi || '');
    setPassSeries(target.pasaportSeri || '');
    setPassNo(target.pasaportNo || '');
    setPassIssue(target.pasaportVerilis || '');
    setUyruk(target.uyruk || '');
    setFoundInn(target.verifiedFnsInn || '');
    setManualInn('');
    setStatusMsg(null);
  }, [open, target]);

  if (!open || !target) return null;

  const handleRunVerify = async () => {
    if (!fam.trim() || !nam.trim() || !birthDate.trim() || !passNo.trim()) {
      setStatusMsg({
        type: 'error',
        text: L(
          'Soyad, Ad, Doğum Tarihi ve Pasaport No zorunludur.',
          'Заполните Фамилию, Имя, Дату рождения и Номер паспорта.'
        ),
      });
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const sicil = target.sicilNo || `tmp_${fam.trim().slice(0, 12)}_${passNo.replace(/\D/g, '').slice(-6)}`;
      const res = await fetch('/api/inn-snils', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({
          action: 'verify_inn_direct',
          workers: [
            {
              sicil_no: sicil,
              ad_soyad: target.fullName,
              tam_adi_kiril: `${fam.trim()} ${nam.trim()} ${otch.trim()}`.trim(),
              fam: fam.trim(),
              nam: nam.trim(),
              otch: otch.trim(),
              dogum_tarihi: birthDate.trim(),
              pasaport_seri: passSeries.trim(),
              pasaport_no: passNo.trim(),
              pasaport_verilis: passIssue.trim(),
              uyruk: uyruk.trim(),
            },
          ],
        }),
      });
      const data = await res.json().catch(() => ({}));
      const first = Array.isArray(data?.results) ? data.results[0] : null;
      if (first?.status === 'VERIFIED' && first?.inn) {
        const clean = String(first.inn).replace(/\D/g, '');
        setFoundInn(clean);
        setStatusMsg({
          type: 'success',
          text: L(`✓ ФНС resmi ИНН doğrulandı: ${clean}`, `✓ Официальный ИНН подтверждён в ФНС: ${clean}`),
        });
      } else {
        setStatusMsg({
          type: 'error',
          text:
            first?.message ||
            data?.message ||
            L('ФНС veritabanında ИНН bulunamadı veya CAPTCHA istendi.', 'ИНН не найден в ФНС или требуется капча.'),
        });
      }
    } catch (e: any) {
      setStatusMsg({ type: 'error', text: e?.message || L('Bağlantı hatası', 'Ошибка соединения') });
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (applyToReceipt: boolean) => {
    const cleanInn = (foundInn || manualInn).replace(/\D/g, '');
    if (cleanInn.length !== 12) return;
    if (target.sicilNo && !foundInn) {
      try {
        await fetch('/api/inn-snils', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify({
            action: 'save_result',
            sicil_no: target.sicilNo,
            inn_status: 'VERIFIED',
            verified_inn: cleanInn,
            ad_soyad: target.fullName,
            tam_adi_kiril: `${fam.trim()} ${nam.trim()} ${otch.trim()}`.trim(),
          }),
        });
      } catch {}
    }
    onVerified({ inn: cleanInn, applyToReceipt });
    onClose();
  };

  const clean1c = String(target.employeeInn1c || '').replace(/\D/g, '');
  const cleanRec = String(target.receiptInn || '').replace(/\D/g, '');
  const activeInn = (foundInn || manualInn).replace(/\D/g, '');

  return (
    <div className="fixed inset-0 z-[85] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 bg-indigo-50/70 dark:bg-indigo-950/40">
          <div>
            <h4 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-indigo-600" />
              <span>{L('ФНС ИНН Doğrulama (Mevcut Ekran Kapanmaz)', 'Проверка ИНН в ФНС (без закрытия окна)')}</span>
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              {target.fullName}
              {target.sicilNo ? ` · #${target.sicilNo}` : ''}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div className="text-slate-500">{L('Fiş ИНН', 'ИНН в чеке')}</div>
              <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">{cleanRec || '—'}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <div className="text-slate-500">{L('1C:ЗУП ИНН', 'ИНН в 1С:ЗУП')}</div>
              <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">{clean1c || '—'}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('Soyad (Фамилия)', 'Фамилия')} *
              </label>
              <input value={fam} onChange={(e) => setFam(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('Ad (Имя)', 'Имя')} *
              </label>
              <input value={nam} onChange={(e) => setNam(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('Baba Adı (Отчество)', 'Отчество')}
              </label>
              <input value={otch} onChange={(e) => setOtch(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('Doğum Tarihi', 'Дата рождения')} *
              </label>
              <input value={birthDate} onChange={(e) => setBirthDate(e.target.value)} placeholder="DD.MM.YYYY" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('Pasaport Seri', 'Серия')}
              </label>
              <input value={passSeries} onChange={(e) => setPassSeries(e.target.value)} placeholder="FA" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('Pasaport No', 'Номер паспорта')} *
              </label>
              <input value={passNo} onChange={(e) => setPassNo(e.target.value)} placeholder="1234567" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('Veriliş Tarihi', 'Дата выдачи')}
              </label>
              <input value={passIssue} onChange={(e) => setPassIssue(e.target.value)} placeholder="DD.MM.YYYY" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm font-mono" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleRunVerify}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              <span>{L("service.nalog.ru'dan Sorgula", 'Запросить ИНН в ФНС (nalog.ru)')}</span>
            </button>
            <a
              href="https://service.nalog.ru/inn.do"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{L('nalog.ru Yeni Sekmede Aç', 'Открыть nalog.ru в новой вкладке')}</span>
            </a>
          </div>

          {statusMsg && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                statusMsg.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200'
              }`}
            >
              {statusMsg.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 space-y-2">
            {foundInn ? (
              <div>
                <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                  {L('ФНС Resmi Sonuç', 'Официальный результат ФНС')}
                </div>
                <div className="font-mono text-lg font-bold text-emerald-700 dark:text-emerald-300">{foundInn}</div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {L('Veya nalog.ru\'dan kontrol edip 12 haneli ИНН\'yi manuel girin:', 'Или введите 12-значный ИНН вручную после проверки на nalog.ru:')}
                </label>
                <input
                  value={manualInn}
                  onChange={(e) => setManualInn(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="000000000000"
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 font-mono text-sm"
                />
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-end gap-2 bg-slate-50 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-600 cursor-pointer"
          >
            {L('Kapat', 'Закрыть')}
          </button>
          <button
            type="button"
            disabled={activeInn.length !== 12}
            onClick={() => handleSave(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-40"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{L("ИНН'yi Onayla", 'Подтвердить ИНН')}</span>
          </button>
          <button
            type="button"
            disabled={activeInn.length !== 12}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{L("Onayla + Fiş ИНН'sine Uygula", 'Применить к ИНН чека')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
