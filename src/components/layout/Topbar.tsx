'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  Bell,
  UploadCloud,
  Menu,
  ShieldCheck,
  MapPin,
  Briefcase,
  LogIn,
  LogOut,
  AlertTriangle,
  CheckCircle2,
  X,
  UserCheck,
  ChevronDown,
  Sun,
  Moon,
  Loader2,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { useLanguage } from '@/context/LanguageContext';

interface TopbarProps {
  collapsed: boolean;
  onOpenMobileSidebar: () => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  onSearchSubmit: (q: string) => void;
  includeExits: boolean;
  setIncludeExits: (val: boolean) => void;
  dataFreshness: string;
  dataFreshnessTime?: string;
  zupFreshness?: string;
  zupFreshnessTime?: string;
  onOpenUpload: () => void;
  onOpenLogin: () => void;
  activeFilterCount: number;
  onResetFilters: () => void;
  onOpenCommandPalette?: () => void;
}

export default function Topbar({
  collapsed,
  onOpenMobileSidebar,
  searchQuery,
  setSearchQuery,
  onSearchSubmit,
  includeExits,
  setIncludeExits,
  dataFreshness,
  dataFreshnessTime,
  zupFreshness,
  zupFreshnessTime,
  onOpenUpload,
  onOpenLogin,
  activeFilterCount,
  onResetFilters,
  onOpenCommandPalette,
}: TopbarProps) {
  const { user, logout, getAuthHeaders, canReturnToAdmin, returnToAdmin } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t } = useLanguage();
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showEbaMenu, setShowEbaMenu] = useState(false);
  const [showZupMenu, setShowZupMenu] = useState(false);
  const [zupUploading, setZupUploading] = useState(false);
  const [zupUploadMsg, setZupUploadMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [alertsCount, setAlertsCount] = useState(0);

  const notificationRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const ebaMenuRef = useRef<HTMLDivElement>(null);
  const zupMenuRef = useRef<HTMLDivElement>(null);
  const zupFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (user?.role === 'idari_isler') return;
    fetch('/api/notifications', { headers: getAuthHeaders() })
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setAlerts(data.alerts || []);
          setAlertsCount(data.count || 0);
        }
      })
      .catch(() => { });

    const checkTelegramCron = async () => {
      try {
        await fetch('/api/telegram/cron', { cache: 'no-store' });
      } catch { }
    };

    checkTelegramCron();
    const timer = setInterval(checkTelegramCron, 30000);
    return () => clearInterval(timer);
  }, [user?.role]);

  // Close menus on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) {
        setShowNotifications(false);
      }
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setShowProfileMenu(false);
      }
      if (ebaMenuRef.current && !ebaMenuRef.current.contains(event.target as Node)) {
        setShowEbaMenu(false);
      }
      if (zupMenuRef.current && !zupMenuRef.current.contains(event.target as Node)) {
        setShowZupMenu(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleZupExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    if (/(^|[\s._-])(eba|real|tam[\s._-]*liste)([\s._-]|$)/i.test(lowerName) && !/zup|зуп|1c|1с|personel_list/i.test(lowerName)) {
      setZupUploadMsg({
        type: 'error',
        text:
          lang === 'ru'
            ? 'Этот файл похож на выгрузку eBA (Real)! Загружайте eBA через зелёную кнопку «eBA» слева.'
            : 'Bu dosya eBA (Real) listesine benziyor! eBA listesini lütfen soldaki yeşil "eBA" kutusundan yükleyin.',
      });
      return;
    }

    setZupUploading(true);
    setZupUploadMsg(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/zup', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: formData,
      });
      const json = await res.json();
      if (json?.success) {
        const countNum = Number(json.uploadedCount ?? json.summary?.zupOfficialTotal ?? 0);
        const repDate = json.reportDate || json.metadata?.zupDate || '';
        setZupUploadMsg({
          type: 'success',
          text:
            lang === 'ru'
              ? `1С ЗУП успешно загружен (${countNum.toLocaleString('ru-RU')} сотр., ${repDate}). Страница обновляется...`
              : `1C ZUP listesi yüklendi (${countNum.toLocaleString('tr-TR')} personel, ${repDate}). Sayfa yenileniyor...`,
        });
        setTimeout(() => window.location.reload(), 1100);
      } else {
        setZupUploadMsg({
          type: 'error',
          text: json?.message || (lang === 'ru' ? 'Ошибка загрузки файла 1С ЗУП.' : '1C ZUP dosyası yüklenemedi.'),
        });
      }
    } catch {
      setZupUploadMsg({
        type: 'error',
        text: lang === 'ru' ? 'Ошибка соединения при загрузке 1С ЗУП.' : '1C ZUP yüklenirken bağlantı hatası oluştu.',
      });
    } finally {
      setZupUploading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      onSearchSubmit(searchQuery);
    }
  };

  return (
    <header
      className={`fixed top-0 right-0 z-30 h-14 bg-white/95 dark:bg-[#0F172A]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 transition-all duration-300 flex items-center justify-between px-3 sm:px-5 left-0 ${collapsed ? 'lg:left-20' : 'lg:left-60'
        }`}
    >
      {/* Left: Hamburger (Mobile) + Global Search */}
      <div className="flex items-center gap-2 sm:gap-4 flex-1 max-w-xl">
        {/* Mobile Hamburger Button */}
        <button
          onClick={onOpenMobileSidebar}
          aria-label="Menüyü Aç"
          className="p-2 rounded-xl text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 lg:hidden shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Global Search Input (hidden for idari_isler role) */}
        {user?.role === 'idari_isler' ? (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-sky-50/90 dark:bg-sky-950/60 border border-sky-200/80 dark:border-sky-800/70 text-xs font-semibold text-sky-900 dark:text-sky-200">
            <span>✈️</span>
            <span className="truncate">
              {lang === 'ru'
                ? 'АХО • Центр авиабилетов и встреч в аэропорту (Табло ТВ)'
                : 'İdari İşler • Uçuş Biletleri & Havalimanı Karşılama Merkezi'}
            </span>
          </div>
        ) : (
          <>
            <div className="relative w-full max-w-sm sm:max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 dark:text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={t('search_placeholder')}
                className="w-full pl-9 pr-16 sm:pr-20 py-1.5 sm:py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
              />
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery('');
                    onSearchSubmit('');
                  }}
                  className="absolute right-9 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                onClick={() => onSearchSubmit(searchQuery)}
                title={t('btn_find')}
                aria-label={t('btn_find')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/90 hover:bg-emerald-200/85 dark:bg-emerald-500/20 dark:hover:bg-emerald-500/30 text-emerald-900 dark:text-emerald-200 rounded-lg transition-colors shadow-2xs cursor-pointer flex items-center justify-center"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            </div>

            {onOpenCommandPalette && (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                title={lang === 'ru' ? 'Быстрый переход (Ctrl+K)' : 'Hızlı Komut Paleti (Ctrl+K)'}
                className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100/90 hover:bg-emerald-50 dark:bg-slate-800/90 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 transition-colors cursor-pointer shrink-0"
              >
                <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-300">
                  Ctrl+K
                </span>
              </button>
            )}

            {activeFilterCount > 0 && (
              <button
                onClick={onResetFilters}
                className="hidden md:flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors shrink-0"
              >
                <X className="w-3 h-3" />
                <span>{t('btn_filter')} ({activeFilterCount})</span>
              </button>
            )}
          </>
        )}
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-1.5 sm:gap-2.5">
        {/* Language Switcher (TR / RU) */}
        <div className="flex items-center bg-slate-100 dark:bg-slate-800/90 rounded-xl p-0.5 border border-slate-200/80 dark:border-slate-700 text-xs font-medium shrink-0 shadow-2xs">
          <button
            type="button"
            onClick={() => setLang('tr')}
            className={`px-2 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${lang === 'tr'
              ? 'bg-emerald-100 dark:bg-emerald-500/25 text-emerald-950 dark:text-emerald-100 border border-emerald-300/90 dark:border-emerald-500/40 shadow-2xs'
              : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            title="Türkçe"
          >
            TR
          </button>
          <button
            type="button"
            onClick={() => setLang('ru')}
            className={`px-2 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${lang === 'ru'
              ? 'bg-emerald-100 dark:bg-emerald-500/25 text-emerald-950 dark:text-emerald-100 border border-emerald-300/90 dark:border-emerald-500/40 shadow-2xs'
              : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            title="Русский"
          >
            RU
          </button>
        </div>

        {/* Dark / Light Mode Switcher Toggle Button */}
        <button
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Açık Moda Geç' : 'Koyu Moda Geç'}
          title={theme === 'dark' ? 'Açık Mod (Light)' : 'Koyu Mod (Dark)'}
          className="flex items-center gap-1.5 p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/80 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/80 transition-all text-xs font-medium shrink-0 cursor-pointer shadow-2xs"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-4 h-4 text-amber-400 animate-in spin-in-90 duration-300" />
              <span className="hidden xl:inline text-amber-300 font-medium">{t('mode_light')}</span>
            </>
          ) : (
            <>
              <Moon className="w-4 h-4 text-emerald-600 animate-in spin-in-90 duration-300" />
              <span className="hidden xl:inline text-slate-800 font-medium">{t('mode_dark')}</span>
            </>
          )}
        </button>

        {/* Turn Over / Include Exits Toggle */}
        {user?.role !== 'idari_isler' && (
          <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 rounded-xl text-xs font-normal">
            <span className={`font-medium ${!includeExits ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-400'}`}>
              {t('status_active')}
            </span>
            <button
              type="button"
              onClick={() => setIncludeExits(!includeExits)}
              className={`w-8 h-4 flex items-center rounded-full p-0.5 transition-colors ${includeExits ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-600'
                }`}
            >
              <div
                className={`bg-white w-3 h-3 rounded-full shadow-md transform transition-transform ${includeExits ? 'translate-x-4' : 'translate-x-0'
                  }`}
              />
            </button>
            <span className={`font-medium ${includeExits ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-400'}`}>
              {t('status_exited')}
            </span>
          </div>
        )}

        {/* Data Freshness Badges (eBA Clickable Popover + 1C ZUP Date & Time) */}
        {user?.role !== 'idari_isler' && (
          <div className="hidden sm:flex items-center gap-1.5 shrink-0">
            <div className="relative" ref={ebaMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setShowZupMenu(false);
                  setShowEbaMenu((prev) => !prev);
                }}
                className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100/90 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 border border-emerald-200/80 dark:border-emerald-800/60 hover:border-emerald-400 text-emerald-900 dark:text-emerald-300 rounded-xl leading-tight transition-colors cursor-pointer"
                title={`eBA Real Liste Güncelleme: ${dataFreshness || '—'}${dataFreshnessTime ? ` ${dataFreshnessTime} (MSK)` : ''} — Tıklayarak eBA Excel yükleyin`}
              >
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
                <div className="flex flex-col items-start">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-950 dark:text-emerald-200">
                    <span>eBA:</span>
                    <span>{dataFreshness || '03.10.2026'}</span>
                  </div>
                  {dataFreshnessTime && (
                    <span className="text-[9.5px] font-medium text-emerald-700/90 dark:text-emerald-400/90">
                      🕒 {dataFreshnessTime}
                    </span>
                  )}
                </div>
                <ChevronDown className="w-3 h-3 text-emerald-700 dark:text-emerald-400 shrink-0 ml-0.5" />
              </button>

              {showEbaMenu && (
                <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-[#1E293B] rounded-2xl shadow-2xl border border-emerald-200/80 dark:border-slate-700 overflow-hidden z-50">
                  <div className="px-4 py-3 bg-emerald-50/80 dark:bg-emerald-950/50 border-b border-emerald-100 dark:border-slate-700 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                      <div>
                        <div className="text-xs font-bold text-emerald-950 dark:text-emerald-100">
                          {lang === 'ru' ? 'eBA Real — База персонала' : 'eBA Real — Personel Veritabanı'}
                        </div>
                        <div className="text-[10.5px] text-emerald-700 dark:text-emerald-400">
                          {lang === 'ru' ? 'Обновлено:' : 'Son Güncelleme:'} {dataFreshness || '—'}
                          {dataFreshnessTime ? ` • ${dataFreshnessTime} (MSK)` : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowEbaMenu(false)}
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="p-3.5 space-y-3">
                    <button
                      type="button"
                      onClick={() => {
                        setShowEbaMenu(false);
                        onOpenUpload();
                      }}
                      className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
                    >
                      <UploadCloud className="w-4 h-4" />
                      <span>
                        {lang === 'ru'
                          ? 'Загрузить данные eBA из Excel'
                          : 'eBA Verileri Excel ile Yükle'}
                      </span>
                    </button>

                    <div className="p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2 leading-snug">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        {lang === 'ru'
                          ? 'Только для выгрузки eBA (Real). Официальный список 1С ЗУП загружается через фиолетовую кнопку «1C ZUP» справа.'
                          : 'Sadece eBA (Real) personel listesi içindir. 1C ZUP resmi listesini buraya yüklemeyin (sağdaki mor 1C ZUP kutusundan yüklenir).'}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {zupFreshness && (
              <div className="relative hidden lg:block" ref={zupMenuRef}>
                <input
                  ref={zupFileInputRef}
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={handleZupExcelUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowEbaMenu(false);
                    setZupUploadMsg(null);
                    setShowZupMenu((prev) => !prev);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50/90 hover:bg-indigo-100/90 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 border border-indigo-200/80 dark:border-indigo-800/60 hover:border-indigo-400 text-indigo-900 dark:text-indigo-300 rounded-xl leading-tight transition-colors cursor-pointer"
                  title={`1C ZUP Resmi Liste Güncelleme: ${zupFreshness}${zupFreshnessTime ? ` ${zupFreshnessTime} (MSK)` : ''} — Tıklayarak 1C ZUP Excel yükleyin`}
                >
                  <span className="inline-flex rounded-full h-2 w-2 bg-indigo-500 shrink-0"></span>
                  <div className="flex flex-col items-start">
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-indigo-950 dark:text-indigo-200">
                      <span>1C ZUP:</span>
                      <span>{zupFreshness}</span>
                    </div>
                    {zupFreshnessTime && (
                      <span className="text-[9.5px] font-medium text-indigo-700/90 dark:text-indigo-400/90">
                        🕒 {zupFreshnessTime}
                      </span>
                    )}
                  </div>
                  <ChevronDown className="w-3 h-3 text-indigo-700 dark:text-indigo-400 shrink-0 ml-0.5" />
                </button>

                {showZupMenu && (
                  <div className="absolute right-0 mt-2 w-80 bg-white dark:bg-[#1E293B] rounded-2xl shadow-2xl border border-indigo-200/80 dark:border-slate-700 overflow-hidden z-50">
                    <div className="px-4 py-3 bg-indigo-50/80 dark:bg-indigo-950/50 border-b border-indigo-100 dark:border-slate-700 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" />
                        <div>
                          <div className="text-xs font-bold text-indigo-950 dark:text-indigo-100">
                            {lang === 'ru' ? '1С ЗУП — Официальная база' : '1C ZUP — Resmi Personel Listesi'}
                          </div>
                          <div className="text-[10.5px] text-indigo-700 dark:text-indigo-400">
                            {lang === 'ru' ? 'Обновлено:' : 'Son Güncelleme:'} {zupFreshness || '—'}
                            {zupFreshnessTime ? ` • ${zupFreshnessTime} (MSK)` : ''}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowZupMenu(false)}
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="p-3.5 space-y-3">
                      <button
                        type="button"
                        disabled={zupUploading || user?.role === 'viewer'}
                        onClick={() => zupFileInputRef.current?.click()}
                        className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
                      >
                        {zupUploading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <UploadCloud className="w-4 h-4" />
                        )}
                        <span>
                          {zupUploading
                            ? lang === 'ru'
                              ? 'Загрузка 1С ЗУП...'
                              : '1C ZUP Yükleniyor...'
                            : lang === 'ru'
                            ? 'Загрузить данные 1С ЗУП из Excel'
                            : '1C ZUP Verileri Excel ile Yükle'}
                        </span>
                      </button>

                      {zupUploadMsg && (
                        <div
                          className={`p-2.5 rounded-xl text-[11px] font-medium border ${
                            zupUploadMsg.type === 'success'
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                          }`}
                        >
                          {zupUploadMsg.text}
                        </div>
                      )}

                      <div className="p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2 leading-snug">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        <span>
                          {lang === 'ru'
                            ? 'Только для официального списка 1С ЗУП (Personel_List.xlsx). Файл eBA (Real) загружается через зелёную кнопку «eBA» слева.'
                            : 'Sadece 1C ZUP (Resmi) personel listesi içindir (Personel_List.xlsx). eBA (Real) listesini buraya yüklemeyin (soldaki yeşil eBA kutusundan yüklenir).'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Notifications Popover */}
        {user?.role !== 'idari_isler' && (
          <div className="relative" ref={notificationRef}>
            <button
              onClick={() => setShowNotifications(!showNotifications)}
              aria-label="Bildirimler"
              className="relative p-1.5 sm:p-2 rounded-xl border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <Bell className="w-4 h-4" />
              {alertsCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-rose-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center animate-pulse">
                  {alertsCount}
                </span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute right-0 mt-2 w-72 sm:w-96 bg-white dark:bg-[#1E293B] rounded-2xl shadow-2xl border border-slate-100 dark:border-slate-700 overflow-hidden z-50">
                <div className="p-3 border-b border-slate-100 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                    <span className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-200">{t('notifications_critical')}</span>
                  </div>
                  <span className="text-[10px] sm:text-xs px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 font-semibold border border-rose-200/50 dark:border-rose-800/50">
                    {alertsCount} {lang === 'ru' ? 'сигнал.' : 'Uyarı'}
                  </span>
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                  {alerts.length > 0 ? (
                    alerts.map((alert, idx) => (
                      <div key={idx} className="p-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/60 transition-colors">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{alert.name}</span>
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full ${alert.badge === 'Acil'
                              ? 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                              : 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300'
                              }`}
                          >
                            {alert.title}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">{alert.detail}</p>
                      </div>
                    ))
                  ) : (
                    <div className="p-6 text-center text-xs text-slate-600 dark:text-slate-400">
                      <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                      {lang === 'ru' ? 'Все визы и документы действительны.' : 'Tüm personellerin vize ve propusk belgeleri geçerli.'}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Admin Impersonation Return Button (only visible when Admin clicked "Geçiş Yap") */}
        {canReturnToAdmin && (
          <button
            type="button"
            onClick={returnToAdmin}
            title={lang === 'ru' ? 'Вернуться в режим Администратора' : 'Admin Oturumuna Geri Dön'}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-500/20 dark:hover:bg-amber-500/30 border border-amber-300 dark:border-amber-500/40 text-amber-950 dark:text-amber-200 text-xs font-bold shadow-2xs transition-colors shrink-0 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" />
            <span className="hidden sm:inline">
              {lang === 'ru' ? 'Вернуться к Админу' : "Admin'e Dön"}
            </span>
          </button>
        )}

        {/* User Profile Menu */}
        <div className="relative" ref={profileRef}>
          <button
            onClick={() => setShowProfileMenu(!showProfileMenu)}
            className="flex items-center gap-2 p-1 sm:p-1.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors border border-transparent hover:border-slate-200 dark:hover:border-slate-700"
          >
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-600 text-white font-bold text-xs flex items-center justify-center shadow-2xs">
              {user ? user.name.slice(0, 1) : 'H'}
            </div>
            <div className="hidden lg:block text-left">
              <p className="text-xs font-medium text-slate-900 dark:text-slate-100 leading-tight truncate max-w-[120px]">
                {user ? user.name : (lang === 'ru' ? 'Не авторизован' : 'Giriş Yapılmadı')}
              </p>
              <p className="text-[10px] text-slate-600 dark:text-slate-400 font-medium">
                {user?.role === 'admin'
                  ? lang === 'ru'
                    ? '🛡️ Администратор'
                    : '🛡️ Yönetici'
                  : user?.role === 'hr_specialist'
                    ? lang === 'ru'
                      ? '🧑‍💼 Кадровик (HR)'
                      : '🧑‍💼 Personelci (İK)'
                    : user?.role === 'idari_isler'
                    ? lang === 'ru'
                      ? '✈️ АХО и Билеты'
                      : '✈️ İdari İşler'
                    : user?.role === 'viewer'
                      ? lang === 'ru'
                        ? '👁️ Наблюдатель'
                        : '👁️ Gözlemci (Viewer)'
                      : lang === 'ru'
                        ? '📍 Начальник объекта'
                        : '📍 Şantiye Sorumlusu'}
              </p>
            </div>
            <ChevronDown className="w-3 h-3 text-slate-400 hidden lg:block" />
          </button>

          {showProfileMenu && (
            <div className="absolute right-0 mt-2 w-64 bg-white dark:bg-[#1E293B] rounded-2xl shadow-xl border border-slate-100 dark:border-slate-700 p-2 z-50 space-y-1">
              {user ? (
                <>
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700">
                    <p className="font-bold text-xs text-slate-900 dark:text-white truncate">{user.name}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">{user.email}</p>
                    <div className="mt-1.5 pt-1.5 border-t border-slate-200/60 dark:border-slate-700 flex items-center justify-between text-[10px]">
                      <span className="font-semibold text-slate-600 dark:text-slate-400">{lang === 'ru' ? 'Доступ:' : 'Erişim:'}</span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {user.scope_type === 'all' ? (lang === 'ru' ? 'Все участки' : 'Tümü (Sınırsız)') : `${user.scope_type}: ${user.scope_value}`}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      onOpenLogin();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-xl transition-colors text-left cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>{lang === 'ru' ? 'Сменить профиль / участок' : 'Hesap / Şantiye Değiştir'}</span>
                  </button>

                  <button
                    onClick={() => {
                      setShowProfileMenu(false);
                      logout();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-xl transition-colors text-left cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t('btn_logout')}</span>
                  </button>
                </>
              ) : (
                <button
                  onClick={() => {
                    setShowProfileMenu(false);
                    onOpenLogin();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-xl transition-colors text-left cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{lang === 'ru' ? 'Войти' : 'Giriş Yap'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
