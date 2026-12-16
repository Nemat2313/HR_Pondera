'use client';

import React, { useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Play,
  ExternalLink,
  Copy,
  Check,
  FileSpreadsheet,
  Smartphone,
  Users,
  BadgeCheck,
  Zap,
  Lock,
  Building2,
} from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';

const MVD_VIDEO_URL = 'https://powerise.ru/videos/mvd-rkl-patent-api-demo.mp4';

export default function PoweriseMvdApiShowcase() {
  const { lang } = useLanguage();
  const isRu = lang === 'ru';
  const [copied, setCopied] = useState(false);

  const handleCopyLink = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(MVD_VIDEO_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const features = [
    {
      icon: ShieldAlert,
      color: 'text-blue-600 bg-blue-50 dark:bg-blue-950/50 border-blue-200/70',
      title: isRu
        ? 'Реестр контролируемых лиц (РКЛ МВД)'
        : 'MVD Kontrollü Kişiler Reestri (РКЛ)',
      desc: isRu
        ? 'Мгновенная и массовая проверка иностранных граждан в официальном реестре МВД РФ. Двойная проверка (Кириллица + Латиница), бейдж статуса в карточке сотрудника и полная история проверок.'
        : 'Yabancı personellerin Rusya İçişleri Bakanlığı (MVD) РКЛ listesinde anlık ve toplu sorgulanması. Kiril + Latin çift dil doğrulama, personel kartı rozeti ve tam denetim günlüğü.',
    },
    {
      icon: BadgeCheck,
      color: 'text-rose-600 bg-rose-50 dark:bg-rose-950/50 border-rose-200/70',
      title: isRu
        ? 'Проверка действительности патентов (patentv2)'
        : 'Resmi Patent Geçerlilik Kontrolü (patentv2)',
      desc: isRu
        ? 'Автоматическая проверка серии/номера патента, бланка и паспорта напрямую в базе МВД РФ. Система автоматически разделяет серию и номер паспорта при повторном поиске и сохраняет ответ МВД.'
        : 'Patent seri/no, blank seri/no ve pasaport bilgileriyle MVD tabanından anlık «Действителен / Недействителен» kontrolü. Otomatik pasaport ayrıştırma ve Excel raporlama.',
    },
    {
      icon: Smartphone,
      color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/70',
      title: isRu
        ? '3 сценария работы: NFC, Excel и Список сотрудников'
        : '3 Farklı Senaryo: NFC, Excel ve Çalışan Listesi',
      desc: isRu
        ? 'Проверка прямо после NFC-сканирования паспорта, загрузка списков новых кандидатов через Excel-шаблон с очередью запросов, либо массовая проверка действующего штата в 1 клик.'
        : 'NFC pasaport taraması sonrası tekil kontrol, yeni gelecek adaylar için Excel toplu kontrol kuyruğu veya mevcut çalışan listesinden çoklu seçimle tek tıkla sorgulama.',
    },
    {
      icon: Zap,
      color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/50 border-amber-200/70',
      title: isRu
        ? 'Без капчи и ботов · Официальный API-Cloud (~0.30 ₽)'
        : 'CAPTCHA’sız Resmi REST API (~0.30 ₽ / sorgu)',
      desc: isRu
        ? 'Работает через коммерческий REST API (api-cloud.ru) с единым балансом для РКЛ и патентов. Для ООО и ИП — безналичный расчёт по договору и закрывающие документы по ЭДО.'
        : 'Bot veya CAPTCHA olmadan resmi ticari API (api-cloud.ru) üzerinden çalışır. RKL ve Patent için tek ortak bakiye; şirketler için banka havalesi ve ЭДО fatura desteği.',
    },
  ];

  return (
    <div className="space-y-5 pb-8">
      {/* Executive Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-blue-200/80 dark:border-blue-900/60 bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 text-white p-6 shadow-lg">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/20 border border-blue-400/30 text-blue-200 text-xs font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {isRu ? 'POWERISE · НОВЫЙ КОММЕРЧЕСКИЙ МОДУЛЬ' : 'POWERISE · SATILIK MODÜL VİTRİNİ'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
              {isRu
                ? 'Проверка МВД РФ (API): Реестр контролируемых лиц (РКЛ) и Патенты'
                : 'MVD Resmi API Kontrol Modülü: РКЛ Reestri & Patent Geçerlilik Doğrulama'}
            </h1>
            <p className="text-sm text-blue-100/85 leading-relaxed">
              {isRu
                ? 'Защита компании от миграционных штрафов до 800 000 ₽ за сотрудника: автоматическая проверка РКЛ и действительности патентов по официальной базе МВД без ручного ввода и капчи.'
                : 'Çalışan başına 800.000 ₽’ye varan göç idari cezalarına karşı tam koruma: MVD РКЛ listesi ve patent geçerliliğini tek tıkla, CAPTCHA’sız ve resmi API üzerinden doğrulayın.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={MVD_VIDEO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors shadow"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{isRu ? 'Открыть видео в новом окне' : 'Videoyu Yeni Sekmede Aç'}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-medium transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
              <span>
                {copied
                  ? isRu
                    ? 'Ссылка скопирована'
                    : 'Link Kopyalandı'
                  : isRu
                  ? 'Копировать ссылку'
                  : 'Video Linkini Kopyala'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Embedded Video Showcase */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/60">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {isRu
                ? 'Видеодемонстрация работы модуля (1 мин 25 сек · Русская озвучка)'
                : 'Modül Canlı Demo Videosu (1 dk 25 sn · Rusça Seslendirmeli)'}
            </h2>
          </div>
          <a
            href="https://www.powerise.ru"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-medium text-blue-600 hover:underline inline-flex items-center gap-1"
          >
            <span>www.powerise.ru</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
        <div className="p-4 sm:p-5 bg-slate-950 flex justify-center">
          <video
            src={MVD_VIDEO_URL}
            controls
            playsInline
            preload="metadata"
            className="w-full max-w-4xl rounded-xl border border-slate-800 shadow-2xl bg-black"
          />
        </div>
      </div>

      {/* 4 Core Features Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {features.map((f, idx) => {
          const Icon = f.icon;
          return (
            <div
              key={idx}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-sm hover:shadow-md transition-shadow"
            >
              <div className="flex items-start gap-3.5">
                <div className={`p-2.5 rounded-xl border shrink-0 ${f.color}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">{f.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{f.desc}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Workflow & Integration Highlights */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>{isRu ? 'Массовая проверка по Excel' : 'Excel ile Toplu Aday Kontrolü'}</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {isRu
              ? 'Загружайте списки кандидатов до прилёта на объект — система проверит каждого в очереди с прогресс-баром и выгрузит итоговый отчёт.'
              : 'Yeni gelecek personelleri sahaya gelmeden Excel ile yükleyin; sistem kuyruk halinde sorgulasın ve hazır Excel raporu versin.'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <Users className="w-4 h-4 text-blue-600" />
            <span>{isRu ? 'Контроль действующего штата' : 'Mevcut Kadro & Kart Rozeti'}</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {isRu
              ? 'Статус РКЛ и дата последней проверки автоматически отображаются в карточке каждого сотрудника и в общем списке персонала.'
              : 'Son RKL kontrol sonucu ve tarihi her personelin kartında ve çalışan listesinde renkli rozet olarak görünür.'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <Building2 className="w-4 h-4 text-rose-600" />
            <span>{isRu ? 'Готово к интеграции в HR Pondera' : 'HR Pondera Entegrasyonuna Hazır'}</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            {isRu
              ? 'Модуль полностью готов к подключению к базе HR Pondera после согласования с ИТ-отделом и руководством. Поддерживается тестовый Mock-режим.'
              : 'Modül, IT ve yönetim onayı sonrasında HR Pondera veritabanına doğrudan entegre edilmeye hazırdır. Ücretsiz Mock/Test modu dahildir.'}
          </p>
        </div>
      </div>

      {/* Footer Note */}
      <div className="rounded-xl border border-blue-200/70 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-300">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-blue-600 shrink-0" />
          <span>
            {isRu
              ? 'Прямая ссылка на видео для руководства и презентаций:'
              : 'Yönetim ve sunumlar için doğrudan paylaşılabilir video linki:'}
          </span>
        </div>
        <a
          href={MVD_VIDEO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-blue-700 dark:text-blue-300 hover:underline break-all"
        >
          {MVD_VIDEO_URL}
        </a>
      </div>
    </div>
  );
}
