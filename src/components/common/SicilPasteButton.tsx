'use client';

import React, { useMemo, useRef, useState } from 'react';
import { ClipboardList, X, Upload, CheckCircle2 } from 'lucide-react';
import * as XLSX from 'xlsx';

export function parsePastedSicils(raw: string): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\s,;|\t\n\r]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

export function normalizeSicilToken(s: unknown): string {
  return String(s ?? '')
    .trim()
    .toUpperCase()
    .replace(/^0+(?=\d)/, '');
}

export function buildSicilLookupSet(sicils: string[]): Set<string> {
  const out = new Set<string>();
  for (const s of sicils) {
    const raw = String(s || '').trim().toUpperCase();
    if (!raw) continue;
    out.add(raw);
    const norm = normalizeSicilToken(raw);
    if (norm) out.add(norm);
  }
  return out;
}

export function matchesSicilLookup(lookup: Set<string>, ...candidates: Array<unknown>): boolean {
  if (lookup.size === 0) return true;
  for (const c of candidates) {
    const raw = String(c ?? '').trim().toUpperCase();
    if (!raw) continue;
    if (lookup.has(raw)) return true;
    const norm = normalizeSicilToken(raw);
    if (norm && lookup.has(norm)) return true;
  }
  return false;
}

interface SicilPasteButtonProps {
  activeSicils: string[];
  onApply: (sicils: string[]) => void;
  onClear: () => void;
  lang?: 'tr' | 'ru' | string;
  compact?: boolean;
  labelTr?: string;
  labelRu?: string;
}

export default function SicilPasteButton({
  activeSicils,
  onApply,
  onClear,
  lang = 'tr',
  compact = false,
  labelTr = 'Sicil Yapıştır',
  labelRu = 'Вставить сиджилы',
}: SicilPasteButtonProps) {
  const isRu = lang === 'ru';
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const parsedPreview = useMemo(() => parsePastedSicils(text), [text]);

  const handleOpen = () => {
    setText(activeSicils.join('\n'));
    setOpen(true);
  };

  const handleApply = () => {
    const list = parsePastedSicils(text);
    if (list.length === 0) {
      onClear();
    } else {
      onApply(list);
    }
    setOpen(false);
  };

  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
      const tokens: string[] = [];
      for (let i = 0; i < rows.length; i++) {
        const first = String(rows[i]?.[0] ?? '').trim();
        if (!first) continue;
        if (i === 0 && /^(sicil|таб|код|code|id|№|no)$/i.test(first)) continue;
        tokens.push(first);
      }
      if (tokens.length > 0) {
        const merged = Array.from(new Set([...parsePastedSicils(text), ...tokens]));
        setText(merged.join('\n'));
      }
    } catch {
      // Ignore malformed spreadsheet
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        className={`inline-flex items-center gap-1.5 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
          compact ? 'h-8 px-2.5' : 'px-3 py-1.5'
        } ${
          activeSicils.length > 0
            ? 'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 border-indigo-300 dark:border-indigo-700'
            : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-600'
        }`}
        title={isRu ? 'Вставьте список сиджилов (табельных номеров) из Excel' : "Excel'den kopyaladığınız sicil numaralarını yapıştırarak filtreleyin / seçin"}
      >
        <ClipboardList className="w-3.5 h-3.5 shrink-0" />
        <span>{isRu ? labelRu : labelTr}</span>
        {activeSicils.length > 0 && (
          <span className="px-1.5 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-bold leading-none">
            {activeSicils.length}
          </span>
        )}
      </button>

      {activeSicils.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setText('');
            onClear();
          }}
          className={`inline-flex items-center gap-1 rounded-xl border text-xs bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-700 cursor-pointer transition-colors ${
            compact ? 'h-8 px-2' : 'px-2.5 py-1.5'
          }`}
          title={isRu ? 'Сбросить фильтр по сиджилам' : 'Sicil filtresini temizle'}
        >
          <X className="w-3 h-3" />
          <span>{isRu ? 'Сбросить сиджилы' : 'Sicil Temizle'}</span>
        </button>
      )}

      {open && (
        <div
          className="fixed inset-0 z-[9998] flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs"
          onClick={() => setOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#13213a] rounded-2xl border border-slate-200 dark:border-slate-600 max-w-md w-full p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ClipboardList className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>{isRu ? 'Выбор / фильтр по списку сиджилов' : 'Sicil Listesi ile Personel Getir / Seç'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">
              {isRu
                ? 'Вставьте табельные номера (сиджилы), скопированные из Excel — построчно, через пробел или запятую:'
                : "Excel'den kopyaladığınız sicil numaralarını alt alta, boşluk veya virgülle ayırarak yapıştırın:"}
            </p>

            <textarea
              rows={7}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'946587\n946699\n946658'}
              className="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              autoFocus
            />

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <div className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>
                  {isRu
                    ? `Распознано сиджилов: ${parsedPreview.length}`
                    : `Algılanan tekil sicil: ${parsedPreview.length}`}
                </span>
              </div>

              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>{isRu ? 'Из Excel' : "Excel'den Al"}</span>
              </button>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleExcelFile} className="hidden" />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setText('');
                  onClear();
                  setOpen(false);
                }}
                className="px-3 py-1.5 rounded-xl text-xs border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {isRu ? 'Очистить' : 'Temizle'}
              </button>
              <button
                type="button"
                onClick={handleApply}
                className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shadow-xs"
              >
                {isRu ? `Применить (${parsedPreview.length})` : `Uygula (${parsedPreview.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
