import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { getDb } from '@/lib/db';
import { getSessionUserFromRequest } from '@/lib/auth';
import {
  analyzePatentPeriodSplit,
  buildFnsKnd1110055Xml,
  classifyPatentRootCause,
  create1cPatentReceipt,
  delete1cPatentReceipt,
  discoverODataNdflEntities,
  ensurePatentNdflTables,
  getPatentODataConfig,
  importPatentNdflWorkbook,
  PATENT_RATES_2026,
  post1cPatentReceipt,
  savePatentODataConfig,
  syncPatentNdflFromOData,
  upsertPatentNdflRecord,
  validatePatentReceiptRequisites,
} from '@/lib/patentNdflManager';
import { ensureInnSnilsTable } from '@/lib/innSnilsManager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface EmployeeInnFnsLookup {
  sicil_no: string;
  ad_soyad: string;
  tam_adi_kiril: string;
  uyruk: string;
  dogum_tarihi: string;
  pasaport_seri: string;
  pasaport_no: string;
  pasaport_verilis: string;
  verified_fns_inn: string;
  fns_inn_status: string;
  fns_inn_verified_at: string;
  fns_inn_screenshot: string;
}

function buildEmployeeInnLookup(db: ReturnType<typeof getDb>) {
  const bySicil = new Map<string, EmployeeInnFnsLookup>();
  const byNormName = new Map<string, EmployeeInnFnsLookup>();
  const byInn = new Map<string, EmployeeInnFnsLookup>();
  const normK = (v: any) => String(v || '').trim().toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ');
  try {
    ensureInnSnilsTable(db);
    const zupBySicil = new Map<string, { doc_series: string; doc_no: string; doc_issue_date: string }>();
    try {
      const zRows = db
        .prepare('SELECT sicil_no, doc_series, doc_no, doc_issue_date FROM zup_official_personnel')
        .all() as any[];
      for (const z of zRows) {
        const s = String(z.sicil_no || '').trim();
        if (!s) continue;
        const info = {
          doc_series: String(z.doc_series || '').trim(),
          doc_no: String(z.doc_no || '').trim(),
          doc_issue_date: String(z.doc_issue_date || '').trim(),
        };
        zupBySicil.set(s, info);
        zupBySicil.set(s.replace(/^0+/, ''), info);
      }
    } catch {}

    const rows = db
      .prepare(
        `SELECT p.sicil_no, p.ad_soyad, p.tam_adi_kiril, p.uyruk, p.dogum_tarihi, p.pasaport_no, p.inn_no, p.all_data_json,
                v.inn_status, v.verified_inn, v.inn_verified_at, v.inn_screenshot
         FROM personnel p
         LEFT JOIN inn_snils_verifications v ON v.sicil_no = p.sicil_no`
      )
      .all() as any[];

    for (const r of rows) {
      let rawPassSeries = '';
      let rawPassNo = '';
      let rawPassIssue = '';
      if (r.all_data_json) {
        try {
          const parsed = JSON.parse(r.all_data_json);
          rawPassSeries = String(parsed['Pasaport Seri No'] || parsed['Pasaport Serisi'] || '').trim();
          rawPassNo = String(parsed['Pasaport No'] || '').trim();
          rawPassIssue = String(
            parsed['Pasaport Düzenleme Tarihi'] ||
              parsed['Pasaport Veriliş Tarihi'] ||
              parsed['Pasaport Alış Tarihi'] ||
              ''
          ).trim();
        } catch {}
      }
      const sKey = String(r.sicil_no || '').trim();
      const zInfo = zupBySicil.get(sKey) || zupBySicil.get(sKey.replace(/^0+/, ''));
      const item: EmployeeInnFnsLookup = {
        sicil_no: sKey,
        ad_soyad: String(r.ad_soyad || '').trim(),
        tam_adi_kiril: String(r.tam_adi_kiril || '').trim(),
        uyruk: String(r.uyruk || '').trim(),
        dogum_tarihi: String(r.dogum_tarihi || '').trim(),
        pasaport_seri: rawPassSeries || zInfo?.doc_series || '',
        pasaport_no: String(r.pasaport_no || rawPassNo || zInfo?.doc_no || '').trim(),
        pasaport_verilis: rawPassIssue || zInfo?.doc_issue_date || '',
        verified_fns_inn: String(r.verified_inn || '').replace(/\D/g, ''),
        fns_inn_status: String(r.inn_status || ''),
        fns_inn_verified_at: String(r.inn_verified_at || ''),
        fns_inn_screenshot: String(r.inn_screenshot || ''),
      };
      if (sKey) {
        bySicil.set(sKey, item);
        bySicil.set(sKey.replace(/^0+/, ''), item);
      }
      const k1 = normK(item.tam_adi_kiril);
      const k2 = normK(item.ad_soyad);
      if (k1 && !byNormName.has(k1)) byNormName.set(k1, item);
      if (k2 && !byNormName.has(k2)) byNormName.set(k2, item);
      const cleanV = item.verified_fns_inn;
      if (cleanV.length === 12 && !byInn.has(cleanV)) byInn.set(cleanV, item);
      const cleanEba = String(r.inn_no || '').replace(/\D/g, '');
      if (cleanEba.length === 12 && !byInn.has(cleanEba)) byInn.set(cleanEba, item);
    }

    // Also index standalone verified records even if not currently in personnel
    const vOnly = db
      .prepare("SELECT sicil_no, ad_soyad, tam_adi_kiril, inn_status, verified_inn, inn_verified_at, inn_screenshot FROM inn_snils_verifications WHERE verified_inn != ''")
      .all() as any[];
    for (const v of vOnly) {
      const sKey = String(v.sicil_no || '').trim();
      if (sKey && bySicil.has(sKey)) continue;
      const item: EmployeeInnFnsLookup = {
        sicil_no: sKey,
        ad_soyad: String(v.ad_soyad || '').trim(),
        tam_adi_kiril: String(v.tam_adi_kiril || '').trim(),
        uyruk: '',
        dogum_tarihi: '',
        pasaport_seri: '',
        pasaport_no: '',
        pasaport_verilis: '',
        verified_fns_inn: String(v.verified_inn || '').replace(/\D/g, ''),
        fns_inn_status: String(v.inn_status || ''),
        fns_inn_verified_at: String(v.inn_verified_at || ''),
        fns_inn_screenshot: String(v.inn_screenshot || ''),
      };
      if (sKey) bySicil.set(sKey, item);
      const k1 = normK(item.tam_adi_kiril);
      if (k1 && !byNormName.has(k1)) byNormName.set(k1, item);
      if (item.verified_fns_inn.length === 12 && !byInn.has(item.verified_fns_inn)) {
        byInn.set(item.verified_fns_inn, item);
      }
    }
  } catch {}

  const find = (opts: { tabelNo?: string; fullName?: string; receiptInn?: string; employeeInn1c?: string }): EmployeeInnFnsLookup | undefined => {
    const s = String(opts.tabelNo || '').trim();
    if (s) {
      const hit = bySicil.get(s) || bySicil.get(s.replace(/^0+/, ''));
      if (hit) return hit;
    }
    const i1 = String(opts.employeeInn1c || '').replace(/\D/g, '');
    if (i1.length === 12 && byInn.has(i1)) return byInn.get(i1);
    const ir = String(opts.receiptInn || '').replace(/\D/g, '');
    if (ir.length === 12 && byInn.has(ir)) return byInn.get(ir);
    const nn = normK(opts.fullName);
    if (!nn) return undefined;
    if (byNormName.has(nn)) return byNormName.get(nn);
    const words = nn.split(' ').filter((w) => w.length >= 2);
    if (words.length >= 2) {
      const pref = `${words[0]} ${words[1]}`;
      for (const [k, v] of Array.from(byNormName.entries())) {
        if (k.startsWith(pref)) return v;
      }
    }
    return undefined;
  };
  return { find };
}

export async function GET(request: Request) {
  try {
    const sessionUser = getSessionUserFromRequest(request);
    if (!sessionUser || sessionUser.role !== 'admin') {
      return NextResponse.json(
        { success: false, message: 'Bu sayfaya yalnızca admin kullanıcılar erişebilir.' },
        { status: 403 }
      );
    }
    const db = getDb();
    ensurePatentNdflTables(db);
    const { searchParams } = new URL(request.url);
    if (searchParams.get('action') === 'discover_odata') {
      const disc = await discoverODataNdflEntities(db, {
        entity: searchParams.get('entity') || undefined,
        filter: searchParams.get('filter') || undefined,
        pattern: searchParams.get('pattern') || undefined,
      });
      return NextResponse.json(disc);
    }
    if (searchParams.get('action') === 'receipt_file') {
      const fileId = String(searchParams.get('id') || '').trim();
      if (!fileId) return NextResponse.json({ success: false, message: 'Missing id' }, { status: 400 });
      const row = db.prepare('SELECT file_name, mime_type, file_path FROM patent_receipt_files WHERE id = ?').get(fileId) as any;
      if (!row || !row.file_path || !fs.existsSync(row.file_path)) {
        return NextResponse.json({ success: false, message: 'Fiş dosyası bulunamadı.' }, { status: 404 });
      }
      const dataBuf = fs.readFileSync(row.file_path);
      return new NextResponse(new Uint8Array(dataBuf), {
        status: 200,
        headers: {
          'Content-Type': String(row.mime_type || 'application/pdf'),
          'Content-Disposition': `inline; filename="${encodeURIComponent(String(row.file_name || 'receipt.pdf'))}"`,
          'Cache-Control': 'private, max-age=3600',
        },
      });
    }
    const taxYear = Number(searchParams.get('year')) || 2026;

    const rawRecords = db
      .prepare('SELECT * FROM patent_ndfl_records WHERE tax_year = ? ORDER BY additional_offset_potential DESC, ndfl_withheld DESC')
      .all(taxYear) as any[];

    const rawMonthly = db
      .prepare('SELECT * FROM patent_ndfl_monthly WHERE tax_year = ? ORDER BY month_num ASC')
      .all(taxYear) as any[];

    const MONTH_SHORT_TR = ['', 'Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
    const MONTH_SHORT_RU = ['', 'Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
    const fmtRubInline = (n: number) => `${Math.round(n).toLocaleString('ru-RU')} ₽`;
    const nowDate = new Date();
    const currentYear = nowDate.getFullYear();
    const currentMonth = nowDate.getMonth() + 1;
    const remainingMonthsInYear = taxYear === currentYear ? Math.max(0, 12 - currentMonth) : taxYear < currentYear ? 0 : 12;
    const parseNotifMonth = (rawDate: string): number => {
      const s = String(rawDate || '').trim();
      const iso = /^\d{4}-(\d{2})/.exec(s);
      if (iso) {
        const m = parseInt(iso[1], 10);
        if (m >= 1 && m <= 12) return m;
      }
      const dot = /^\d{2}\.(\d{2})\.\d{4}/.exec(s);
      if (dot) {
        const m = parseInt(dot[1], 10);
        if (m >= 1 && m <= 12) return m;
      }
      return 0;
    };

    const rawMonthlyByNorm = new Map<string, Map<number, { patent_paid: number; ndfl_calc: number; offset_used: number; ndfl_withheld: number }>>();
    for (const m of rawMonthly) {
      const nn = String(m.norm_name || '');
      const mNum = Number(m.month_num || 0);
      if (!nn || mNum < 1 || mNum > 12) continue;
      let mp = rawMonthlyByNorm.get(nn);
      if (!mp) {
        mp = new Map();
        rawMonthlyByNorm.set(nn, mp);
      }
      mp.set(mNum, {
        patent_paid: Math.round(Number(m.patent_paid || 0)),
        ndfl_calc: Math.round(Number(m.ndfl_calc || 0)),
        offset_used: Math.round(Number(m.offset_used || 0)),
        ndfl_withheld: Math.round(Number(m.ndfl_withheld || 0)),
      });
    }

    const companyMonths = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      label: MONTH_SHORT_TR[i + 1],
      patent_paid: 0,
      ndfl_calc: 0,
      offset_used: 0,
      ndfl_withheld: 0,
      missing_employees: 0,
    }));

    // Enrich with Patent dates, payment day, and hire/exit dates from Pondera personnel DB if matched
    const patentInfoByNorm = new Map<
      string,
      { patent_no: string; patent_start: string; patent_end: string; payment_day: number; hire_date: string; exit_date: string; site_name: string }
    >();
    try {
      const pRows = db
        .prepare('SELECT sicil_no, ad_soyad, tam_adi_kiril, proje_adi, ise_giris_tarihi, isten_cikis_tarihi, patent_bitis_tarihi, all_data_json FROM personnel')
        .all() as any[];
      const extractDay = (dt: string): number => {
        const s = String(dt || '').trim();
        const iso = /^\d{4}-\d{2}-(\d{2})/.exec(s);
        if (iso) return parseInt(iso[1], 10);
        const dot = /^(\d{2})\.\d{2}\.\d{4}/.exec(s);
        if (dot) return parseInt(dot[1], 10);
        return 0;
      };
      for (const p of pRows) {
        let patentNo = '';
        let patentStart = '';
        let patentEnd = String(p.patent_bitis_tarihi || '').trim();
        const pHire = String(p.ise_giris_tarihi || '').trim();
        const pExit = String(p.isten_cikis_tarihi || '').trim();
        const pSite = String(p.proje_adi || '').trim();
        if (p.all_data_json) {
          try {
            const j = JSON.parse(p.all_data_json);
            patentNo = String(j['Patent No'] || j['Patent Form No'] || '').trim();
            patentStart = String(j['Patent Başlangıç Tarihi'] || j['Patent Veriliş Tarihi'] || j['Patent Düzenleme Tarihi'] || '').trim();
            if (!patentEnd) patentEnd = String(j['Patent Bitiş Tarihi'] || '').trim();
          } catch {}
        }
        if (!patentNo && !patentStart && !patentEnd && !pHire && !pExit && !pSite) continue;
        const payDay = extractDay(patentStart) || extractDay(patentEnd);
        const info = {
          patent_no: patentNo,
          patent_start: patentStart,
          patent_end: patentEnd,
          payment_day: payDay,
          hire_date: pHire,
          exit_date: pExit,
          site_name: pSite,
        };
        const normKey = (v: any) => String(v || '').trim().toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ');
        if (p.tam_adi_kiril) patentInfoByNorm.set(normKey(p.tam_adi_kiril), info);
        if (p.ad_soyad) patentInfoByNorm.set(normKey(p.ad_soyad), info);
      }
    } catch {}

    const records = rawRecords.map((r) => {
      const nn = String(r.norm_name || '');
      const mp = rawMonthlyByNorm.get(nn);
      const hasNotif = Boolean(r.has_notification);
      const notifMonth = hasNotif ? parseNotifMonth(r.notification_date) : 0;
      const totalAdvances = Math.round(Number(r.patent_advances || 0));

      let receipts: Array<{ number: string; date: string; opDate: string; amount: number; comment: string; months: number[] }> = [];
      try {
        if (r.receipts_json) receipts = JSON.parse(String(r.receipts_json));
      } catch {}

      // Group 1C receipts by their 1C entry month (Document Date column in 1C)
      const receiptsByEntryMonth = new Map<
        number,
        { total: number; items: Array<{ number: string; date: string; opDate: string; amount: number; comment: string }> }
      >();
      let firstLateEntryMonth = 0;
      for (const rc of receipts) {
        const em = parseNotifMonth(rc.date || rc.opDate);
        if (em >= 1 && em <= 12) {
          const cur = receiptsByEntryMonth.get(em) || { total: 0, items: [] };
          cur.total += Math.round(Number(rc.amount || 0));
          cur.items.push({
            number: rc.number,
            date: rc.date,
            opDate: rc.opDate,
            amount: Math.round(Number(rc.amount || 0)),
            comment: rc.comment,
          });
          receiptsByEntryMonth.set(em, cur);
        }
      }

      const months: Array<{
        month: number;
        label: string;
        label_ru: string;
        receipt_1c_entered: number;
        receipt_1c_items: Array<{ number: string; date: string; opDate: string; amount: number; comment: string }>;
        patent_paid: number;
        ndfl_calc: number;
        offset_used: number;
        ndfl_withheld: number;
        unoffset_gap: number;
        is_notif_month: boolean;
        is_after_notif: boolean;
        status_code: string;
        analysis_note: string;
        analysis_note_ru: string;
      }> = [];

      let hasLate1cEntry = false;

      if ((mp && mp.size > 0) || receiptsByEntryMonth.size > 0) {
        let cumOffsetUsed = 0;
        let cumEntered1c = 0;
        for (let mNum = 1; mNum <= 12; mNum++) {
          const row = mp?.get(mNum);
          const entryRec = receiptsByEntryMonth.get(mNum);
          const isNotifMonth = hasNotif && notifMonth > 0 && mNum === notifMonth;
          if (!row && !entryRec && !isNotifMonth) continue;

          const receipt1cEntered = entryRec?.total || 0;
          const receipt1cItems = entryRec?.items || [];
          cumEntered1c += receipt1cEntered;

          const patentPaid = row?.patent_paid || 0;
          const ndflCalc = row?.ndfl_calc || 0;
          const offsetUsed = row?.offset_used || 0;
          const ndflWithheld = row?.ndfl_withheld || 0;
          const isAfterNotif = hasNotif && (notifMonth === 0 || mNum >= notifMonth);
          const isBeforeNotif = hasNotif && notifMonth > 0 && mNum < notifMonth;

          const remainingAdvanceBefore = Math.max(0, totalAdvances - cumOffsetUsed);
          const enteredAvailBefore = Math.max(0, cumEntered1c - cumOffsetUsed);
          const maxOffsetable = Math.min(ndflCalc, remainingAdvanceBefore);
          const unoffsetGap = ndflCalc > 0 && offsetUsed < maxOffsetable ? Math.round(maxOffsetable - offsetUsed) : 0;

          if (firstLateEntryMonth === 0) {
            for (const em of Array.from(receiptsByEntryMonth.keys()).sort((a, b) => a - b)) {
              if (em > mNum) {
                firstLateEntryMonth = em;
                break;
              }
            }
          }
          const nextEntryMonth = Array.from(receiptsByEntryMonth.keys())
            .sort((a, b) => a - b)
            .find((em) => em > mNum);
          const isLate1cEntry = receipts.length > 0 && unoffsetGap > 0 && enteredAvailBefore < ndflCalc && Boolean(nextEntryMonth);
          if (isAfterNotif && isLate1cEntry) hasLate1cEntry = true;

          let statusCode = 'no_ndfl';
          let analysisNote = 'НДФЛ yok';
          let analysisNoteRu = 'Нет НДФЛ';

          if (!hasNotif) {
            if (ndflCalc > 0 && offsetUsed === 0) {
              statusCode = 'no_notif';
              analysisNote = `ФНС izni yok — ${fmtRubInline(ndflCalc)} НДФЛ kesildi, mahsup yapılamadı`;
              analysisNoteRu = `Нет уведомления ФНС — удержано ${fmtRubInline(ndflCalc)} НДФЛ, зачёт невозможен`;
            } else if (patentPaid > 0 && ndflCalc === 0) {
              statusCode = 'patent_only';
              analysisNote = `Patent ödendi (${fmtRubInline(patentPaid)}), НДФЛ yok · ФНС izni eksik`;
              analysisNoteRu = `Патент оплачен (${fmtRubInline(patentPaid)}), НДФЛ нет · нет уведомления ФНС`;
            } else {
              statusCode = 'no_ndfl';
              analysisNote = 'НДФЛ yok · ФНС izni eksik';
              analysisNoteRu = 'Нет НДФЛ · нет уведомления ФНС';
            }
          } else if (isBeforeNotif) {
            if (ndflCalc > 0 && offsetUsed === 0) {
              statusCode = 'pre_notif_missed';
              analysisNote = `İzin öncesi — ${fmtRubInline(ndflCalc)} НДФЛ kesildi (izin ${MONTH_SHORT_TR[notifMonth]}'da alındı → geriye dönük mahsup/iade)`;
              analysisNoteRu = `До уведомления — удержано ${fmtRubInline(ndflCalc)} НДФЛ (увед. получено в ${MONTH_SHORT_RU[notifMonth]} → перерасчёт/возврат)`;
            } else if (offsetUsed > 0 && offsetUsed >= ndflCalc) {
              statusCode = 'full_offset';
              analysisNote = `✓ Geriye dönük tam mahsup edildi (${fmtRubInline(offsetUsed)})`;
              analysisNoteRu = `✓ Полный ретро-зачёт (${fmtRubInline(offsetUsed)})`;
            } else if (offsetUsed > 0) {
              statusCode = 'partial_missed';
              analysisNote = `İzin öncesi kısmi mahsup (${fmtRubInline(offsetUsed)} / ${fmtRubInline(ndflCalc)}) — ${fmtRubInline(ndflCalc - offsetUsed)} kesildi`;
              analysisNoteRu = `Частичный зачёт до увед. (${fmtRubInline(offsetUsed)} / ${fmtRubInline(ndflCalc)}) — удержано ${fmtRubInline(ndflCalc - offsetUsed)}`;
            } else if (patentPaid > 0) {
              statusCode = 'patent_only';
              analysisNote = `İzin öncesi — Patent ödendi (${fmtRubInline(patentPaid)}), bu ay НДФЛ yok`;
              analysisNoteRu = `До уведомления — патент оплачен (${fmtRubInline(patentPaid)}), НДФЛ нет`;
            } else {
              statusCode = 'no_ndfl';
              analysisNote = 'İzin öncesi — НДФЛ yok';
              analysisNoteRu = 'До уведомления — нет НДФЛ';
            }
          } else {
            if (offsetUsed > 0 && ndflCalc === 0) {
              statusCode = 'retro_offset';
              analysisNote = `✓ Geçmiş ay mahsubu uygulandı (+${fmtRubInline(offsetUsed)})`;
              analysisNoteRu = `✓ Применён зачёт за прошлые месяцы (+${fmtRubInline(offsetUsed)})`;
            } else if (offsetUsed > 0 && offsetUsed > ndflCalc) {
              statusCode = 'retro_offset';
              analysisNote = `✓ НДФЛ kadar (${fmtRubInline(ndflCalc)}) + geçmiş ay mahsubu (+${fmtRubInline(offsetUsed - ndflCalc)})`;
              analysisNoteRu = `✓ Зачтён НДФЛ (${fmtRubInline(ndflCalc)}) + прошлые месяцы (+${fmtRubInline(offsetUsed - ndflCalc)})`;
            } else if (offsetUsed > 0 && offsetUsed >= ndflCalc) {
              statusCode = 'full_offset';
              analysisNote = `✓ НДФЛ kadar tam mahsup edildi (${fmtRubInline(offsetUsed)})`;
              analysisNoteRu = `✓ Полный зачёт в пределах НДФЛ (${fmtRubInline(offsetUsed)})`;
            } else if (offsetUsed > 0 && offsetUsed < ndflCalc) {
              if (unoffsetGap === 0) {
                statusCode = 'patent_cap';
                analysisNote = `Patent avansı kadar mahsup edildi (${fmtRubInline(offsetUsed)}), kalan ${fmtRubInline(ndflCalc - offsetUsed)} НДФЛ kesildi`;
                analysisNoteRu = `Зачтён остаток аванса (${fmtRubInline(offsetUsed)}), удержано ${fmtRubInline(ndflCalc - offsetUsed)} НДФЛ`;
              } else if (isLate1cEntry && nextEntryMonth) {
                statusCode = 'partial_missed';
                analysisNote = `⚠ Kısmi mahsup (${fmtRubInline(offsetUsed)} / ${fmtRubInline(ndflCalc)}) — fişler 1C'ye ${MONTH_SHORT_TR[nextEntryMonth]}'da geç girildi (${fmtRubInline(unoffsetGap)} eksik)`;
                analysisNoteRu = `⚠ Частичный зачёт (${fmtRubInline(offsetUsed)} / ${fmtRubInline(ndflCalc)}) — чеки внесены в 1С поздно (${MONTH_SHORT_RU[nextEntryMonth]}), недозачёт ${fmtRubInline(unoffsetGap)}`;
              } else {
                statusCode = 'partial_missed';
                analysisNote = `⚠ Kısmi mahsup (${fmtRubInline(offsetUsed)} / ${fmtRubInline(ndflCalc)}) — ${fmtRubInline(unoffsetGap)} eksik mahsup`;
                analysisNoteRu = `⚠ Частичный зачёт (${fmtRubInline(offsetUsed)} / ${fmtRubInline(ndflCalc)}) — недозачёт ${fmtRubInline(unoffsetGap)}`;
              }
            } else if (offsetUsed === 0 && ndflCalc > 0) {
              if (unoffsetGap > 0) {
                statusCode = 'post_notif_missed';
                analysisNote =
                  isLate1cEntry && nextEntryMonth
                    ? `⚠ Mahsup YAPILMADI (Fiş 1C'ye ${MONTH_SHORT_TR[nextEntryMonth]}'da geç girildi) — ${fmtRubInline(ndflCalc)} НДФЛ kesildi`
                    : `⚠ Mahsup YAPILMADI! İzin & 1C avansı varken ${fmtRubInline(ndflCalc)} НДФЛ kesildi`;
                analysisNoteRu =
                  isLate1cEntry && nextEntryMonth
                    ? `⚠ Зачёт НЕ выполнен (чек внесён в 1С поздно, в ${MONTH_SHORT_RU[nextEntryMonth]}) — удержано ${fmtRubInline(ndflCalc)} НДФЛ`
                    : `⚠ Зачёт НЕ выполнен при наличии уведомления и аванса — удержано ${fmtRubInline(ndflCalc)} НДФЛ`;
              } else {
                statusCode = 'advance_exhausted';
                analysisNote = `Patent avansı tükendi — ${fmtRubInline(ndflCalc)} НДФЛ kesildi`;
                analysisNoteRu = `Аванс по патенту исчерпан — удержано ${fmtRubInline(ndflCalc)} НДФЛ`;
              }
            } else if (patentPaid > 0) {
              statusCode = 'patent_only';
              analysisNote = isNotifMonth
                ? `Уведомление alındı · Patent ödendi (${fmtRubInline(patentPaid)}), bu ay НДФЛ yok`
                : `Patent ödendi (${fmtRubInline(patentPaid)}), bu ay НДФЛ yok`;
              analysisNoteRu = isNotifMonth
                ? `Уведомление получено · патент оплачен (${fmtRubInline(patentPaid)}), НДФЛ нет`
                : `Патент оплачен (${fmtRubInline(patentPaid)}), НДФЛ нет`;
            } else {
              statusCode = 'no_ndfl';
              analysisNote = isNotifMonth ? 'Уведомление bu ay alındı — bu ay НДФЛ yok' : 'НДФЛ yok';
              analysisNoteRu = isNotifMonth ? 'Уведомление получено в этом месяце — НДФЛ нет' : 'Нет НДФЛ';
            }
          }

          cumOffsetUsed += offsetUsed;

          months.push({
            month: mNum,
            label: MONTH_SHORT_TR[mNum],
            label_ru: MONTH_SHORT_RU[mNum],
            receipt_1c_entered: receipt1cEntered,
            receipt_1c_items: receipt1cItems,
            patent_paid: patentPaid,
            ndfl_calc: ndflCalc,
            offset_used: offsetUsed,
            ndfl_withheld: ndflWithheld,
            unoffset_gap: unoffsetGap,
            is_notif_month: isNotifMonth,
            is_after_notif: isAfterNotif,
            status_code: statusCode,
            analysis_note: analysisNote,
            analysis_note_ru: analysisNoteRu,
          });

          const cm = companyMonths[mNum - 1];
          cm.patent_paid += patentPaid;
          cm.ndfl_calc += ndflCalc;
          cm.offset_used += offsetUsed;
          cm.ndfl_withheld += ndflWithheld;
          if (unoffsetGap > 0) cm.missing_employees++;
        }
      }

      const missingMonths = months
        .filter((m) => m.unoffset_gap > 0)
        .map((m) => ({
          month: m.month,
          label: m.label,
          label_ru: m.label_ru,
          gap: m.unoffset_gap,
          phase: m.is_after_notif ? 'post_notif' : hasNotif ? 'pre_notif' : 'no_notif',
        }));

      const missingReceiptMonths = months
        .filter((m) => m.ndfl_calc > 0 && m.patent_paid === 0)
        .map((m) => ({ month: m.month, label: m.label, label_ru: m.label_ru }));

      const pInfo = patentInfoByNorm.get(nn) || null;
      const hireDate = String(r.hire_date || pInfo?.hire_date || '').trim();
      const exitDate = String(r.exit_date || pInfo?.exit_date || '').trim();
      const effectiveActive = exitDate ? 0 : Number(r.is_active ?? 1);

      // Year-End Vozvrat Forecast based on employee's monthly average NDFL
      const ndflActiveMonths = months.filter((m) => m.ndfl_calc > 0).length;
      const avgMonthlyNdfl = ndflActiveMonths > 0 ? Math.round(Number(r.ndfl_before_offset || 0) / ndflActiveMonths) : 0;
      const expectedRemainingNdfl = effectiveActive ? avgMonthlyNdfl * remainingMonthsInYear : 0;
      const potNum = Number(r.additional_offset_potential || 0);
      const payrollAbsorbable = effectiveActive && potNum > 0 ? Math.min(potNum, expectedRemainingNdfl) : 0;
      const guaranteedVozvrat = effectiveActive && potNum > 0 ? Math.max(0, potNum - expectedRemainingNdfl) : 0;

      const rootCause = classifyPatentRootCause({
        ...r,
        site_name: String(r.site_name || pInfo?.site_name || '').trim(),
        is_active: effectiveActive,
        has_late_1c_entry: hasLate1cEntry,
      });

      return {
        ...r,
        site_name: String(r.site_name || pInfo?.site_name || '').trim(),
        is_active: effectiveActive,
        hire_date: hireDate,
        exit_date: exitDate,
        notif_month: notifMonth,
        root_cause: rootCause,
        has_late_1c_entry: hasLate1cEntry,
        avg_monthly_ndfl: avgMonthlyNdfl,
        expected_remaining_ndfl: expectedRemainingNdfl,
        payroll_absorbable: Math.round(payrollAbsorbable),
        guaranteed_vozvrat: Math.round(guaranteedVozvrat),
        months,
        missing_months: missingMonths,
        missing_receipt_months: missingReceiptMonths,
        receipts,
        patent_info: pInfo,
      };
    });

    const discrepancies = db
      .prepare('SELECT * FROM patent_ndfl_discrepancies WHERE tax_year = ? ORDER BY unexplained_amount DESC')
      .all(taxYear) as any[];

    let totalAdvances = 0;
    let totalOffsetUsed = 0;
    let totalBalance = 0;
    let totalPotential = 0;
    let activePotential = 0;
    let activePotentialCount = 0;
    let noNotifTotal = 0;
    let noNotifActive = 0;
    let noNotifDismissed = 0;
    let noNotifNoApp = 0;
    let withNotifTotal = 0;
    let totalDiscrepancy = 0;

    // 7-category Two-Group Root-Cause breakdown
    const causeCounts = {
      NO_NOTIFICATION: 0,
      LATE_NOTIFICATION: 0,
      LATE_RECEIPT_ENTRY: 0,
      DISMISSED_UNRECOVERED: 0,
      REGION_CHANGED: 0,
      LOW_NDFL: 0,
      FULL_OFFSET: 0,
    };
    const causeRub = {
      NO_NOTIFICATION: 0,
      LATE_NOTIFICATION: 0,
      LATE_RECEIPT_ENTRY: 0,
      DISMISSED_UNRECOVERED: 0,
      REGION_CHANGED: 0,
      LOW_NDFL: 0,
      FULL_OFFSET: 0,
    };
    let vozvratActiveRub = 0;
    let vozvratActiveCount = 0;
    let vozvratDismissedRub = 0;
    let vozvratDismissedCount = 0;
    let payrollAbsorbableRub = 0;
    let guaranteedVozvratRub = 0;
    let guaranteedVozvratCount = 0;

    for (const r of records) {
      const adv = Number(r.patent_advances || 0);
      const used = Number(r.patent_offset_used || 0);
      const bal = Number(r.patent_advance_balance || 0);
      const pot = Number(r.additional_offset_potential || 0);
      const cause = r.root_cause as keyof typeof causeCounts;

      causeCounts[cause] = (causeCounts[cause] || 0) + 1;

      if (cause === 'REGION_CHANGED') {
        causeRub.REGION_CHANGED += bal;
        continue;
      }

      totalAdvances += adv;
      totalOffsetUsed += used;
      totalBalance += bal;
      totalPotential += pot;

      if (cause === 'NO_NOTIFICATION') {
        causeRub.NO_NOTIFICATION += Math.max(Number(r.ndfl_withheld || 0), pot);
      } else if (cause === 'LATE_NOTIFICATION') {
        causeRub.LATE_NOTIFICATION += pot;
      } else if (cause === 'LATE_RECEIPT_ENTRY') {
        causeRub.LATE_RECEIPT_ENTRY += pot;
      } else if (cause === 'DISMISSED_UNRECOVERED') {
        causeRub.DISMISSED_UNRECOVERED += pot;
        vozvratDismissedRub += pot;
        vozvratDismissedCount++;
      } else if (cause === 'LOW_NDFL') {
        causeRub.LOW_NDFL += bal;
      } else if (cause === 'FULL_OFFSET') {
        causeRub.FULL_OFFSET += used;
      }

      if (r.is_active && pot > 0) {
        activePotential += pot;
        activePotentialCount++;
        vozvratActiveRub += pot;
        vozvratActiveCount++;
        payrollAbsorbableRub += Number(r.payroll_absorbable || 0);
        const gv = Number(r.guaranteed_vozvrat || 0);
        if (gv > 0) {
          guaranteedVozvratRub += gv;
          guaranteedVozvratCount++;
        }
      }
      if (r.has_notification) {
        withNotifTotal++;
      } else {
        noNotifTotal++;
        if (r.is_active) noNotifActive++;
        else noNotifDismissed++;
        if (!r.application_date || /не найдено|yok/i.test(String(r.application_status || ''))) {
          noNotifNoApp++;
        }
      }
    }
    for (const d of discrepancies) {
      totalDiscrepancy += Number(d.unexplained_amount || 0);
    }

    const odata = getPatentODataConfig(db);

    const groupACount = causeCounts.REGION_CHANGED + causeCounts.LOW_NDFL;
    const groupARub = Math.round(causeRub.REGION_CHANGED + causeRub.LOW_NDFL);
    const groupBCount =
      causeCounts.NO_NOTIFICATION +
      causeCounts.LATE_NOTIFICATION +
      causeCounts.LATE_RECEIPT_ENTRY +
      causeCounts.DISMISSED_UNRECOVERED;
    const groupBRub = Math.round(
      causeRub.NO_NOTIFICATION +
        causeRub.LATE_NOTIFICATION +
        causeRub.LATE_RECEIPT_ENTRY +
        causeRub.DISMISSED_UNRECOVERED
    );

    const nextYearQueue = db
      .prepare('SELECT * FROM patent_next_year_queue WHERE target_year = ? ORDER BY created_at DESC')
      .all(taxYear + 1) as any[];

    const receiptBatches = db
      .prepare('SELECT * FROM patent_receipt_batches ORDER BY created_at DESC LIMIT 200')
      .all() as any[];

    const innLookup = buildEmployeeInnLookup(db);
    const rawReceiptRegistry = db
      .prepare('SELECT * FROM patent_receipt_registry ORDER BY created_at DESC LIMIT 3000')
      .all() as any[];

    const receiptRegistry = rawReceiptRegistry.map((row) => {
      const emp = innLookup.find({
        tabelNo: row.tabel_no,
        fullName: row.matched_name_1c || row.full_name,
        receiptInn: row.receipt_inn,
        employeeInn1c: row.employee_inn_1c,
      });
      return {
        ...row,
        sicil_no: emp?.sicil_no || row.tabel_no || '',
        verified_fns_inn: emp?.verified_fns_inn || '',
        fns_inn_status: emp?.fns_inn_status || '',
        fns_inn_verified_at: emp?.fns_inn_verified_at || '',
        fns_inn_screenshot: emp?.fns_inn_screenshot || '',
        dogum_tarihi: emp?.dogum_tarihi || '',
        pasaport_seri: emp?.pasaport_seri || '',
        pasaport_no: emp?.pasaport_no || '',
        pasaport_verilis: emp?.pasaport_verilis || '',
        uyruk: emp?.uyruk || '',
      };
    });

    return NextResponse.json({
      success: true,
      taxYear,
      records,
      monthlyTotals: companyMonths,
      discrepancies,
      nextYearQueue,
      receiptBatches,
      receiptRegistry,
      patentRates2026: PATENT_RATES_2026,
      odataConfig: {
        ...odata,
        hasPassword: Boolean(odata.password),
        password: odata.password ? '••••••••' : '',
      },
      summary: {
        totalEmployees: records.length,
        withNotifTotal,
        noNotifTotal,
        noNotifActive,
        noNotifDismissed,
        noNotifNoApp,
        totalAdvances: Math.round(totalAdvances),
        totalOffsetUsed: Math.round(totalOffsetUsed),
        totalBalance: Math.round(totalBalance),
        totalPotential: Math.round(totalPotential),
        activePotential: Math.round(activePotential),
        activePotentialCount,
        offsetPct: totalAdvances > 0 ? Math.round((totalOffsetUsed / totalAdvances) * 1000) / 10 : 0,
        discrepancyCount: discrepancies.length,
        totalDiscrepancy: Math.round(totalDiscrepancy),
        causeCounts,
        causeRub: {
          NO_NOTIFICATION: Math.round(causeRub.NO_NOTIFICATION),
          LATE_NOTIFICATION: Math.round(causeRub.LATE_NOTIFICATION),
          LATE_RECEIPT_ENTRY: Math.round(causeRub.LATE_RECEIPT_ENTRY),
          DISMISSED_UNRECOVERED: Math.round(causeRub.DISMISSED_UNRECOVERED),
          REGION_CHANGED: Math.round(causeRub.REGION_CHANGED),
          LOW_NDFL: Math.round(causeRub.LOW_NDFL),
          FULL_OFFSET: Math.round(causeRub.FULL_OFFSET),
        },
        groupA: { count: groupACount, rub: groupARub },
        groupB: { count: groupBCount, rub: groupBRub },
        vozvratForecast: {
          remainingMonths: remainingMonthsInYear,
          activeEligibleCount: vozvratActiveCount,
          activeEligibleRub: Math.round(vozvratActiveRub),
          payrollAbsorbableRub: Math.round(payrollAbsorbableRub),
          guaranteedVozvratCount,
          guaranteedVozvratRub: Math.round(guaranteedVozvratRub),
          dismissedLostCount: vozvratDismissedCount,
          dismissedLostRub: Math.round(vozvratDismissedRub),
        },
        vozvratActiveRub: Math.round(vozvratActiveRub),
        vozvratActiveCount,
        vozvratDismissedRub: Math.round(vozvratDismissedRub),
        vozvratDismissedCount,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Patent & NDFL verileri okunamadı.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const sessionUser = getSessionUserFromRequest(request);
    if (!sessionUser || sessionUser.role !== 'admin') {
      return NextResponse.json(
        { success: false, message: 'Bu işlem için yalnızca admin kullanıcıların yetkisi vardır.' },
        { status: 403 }
      );
    }

    const db = getDb();
    ensurePatentNdflTables(db);
    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const fd = await request.formData();
      const uploadMode = String(fd.get('mode') || 'excel').trim();
      const file = fd.get('file') as File | null;
      const taxYear = Number(fd.get('taxYear')) || 2026;
      const orgName = String(fd.get('orgName') || '').trim();
      if (!file) {
        return NextResponse.json({ success: false, message: 'Lütfen bir dosya seçin.' }, { status: 400 });
      }
      const buf = Buffer.from(await file.arrayBuffer());

      // Mode: Bulk AI OCR Scan of Patent Payment Receipts (.pdf / .zip / .jpg / .png) -> Ready to push to 1C + Cost Registry
      if (uploadMode === 'scan_receipts') {
        const fileSha256 = crypto.createHash('sha256').update(buf).digest('hex');
        const existingBatch = db
          .prepare('SELECT * FROM patent_receipt_batches WHERE file_sha256 = ? ORDER BY created_at DESC LIMIT 1')
          .get(fileSha256) as any;

        let batchDuplicateWarning = '';
        let reuseBatchId = '';
        if (existingBatch) {
          const existingItems = db
            .prepare('SELECT id, status, onec_doc_number FROM patent_receipt_registry WHERE batch_id = ?')
            .all(existingBatch.id) as Array<{ id: string; status: string; onec_doc_number: string }>;
          const totalInBatch = existingItems.length || Number(existingBatch.total_receipts || 0);
          const sentInBatch = existingItems.filter(
            (x) =>
              Boolean(x.onec_doc_number) ||
              x.status === 'posted_1c' ||
              x.status === 'draft_1c' ||
              x.status === 'partial_waiting_next_year' ||
              x.status === 'next_year_sent_1c'
          ).length;
          const deferredInBatch = existingItems.filter((x) => x.status === 'waiting_next_year').length;
          const allDone = totalInBatch > 0 && sentInBatch + deferredInBatch >= totalInBatch && sentInBatch > 0;
          if (allDone) {
            return NextResponse.json({
              success: false,
              duplicateBlocked: true,
              message: `⛔ Bu dosya paketi ("${existingBatch.file_name}") daha önce ${existingBatch.created_at} tarihinde yüklendi ve içindeki fişler 1C'ye aktarıldı (${sentInBatch}/${totalInBatch}). Mükerrer kayıt oluşmaması için tekrar alınmadı — detayları «6. Fiş Reestri & 2027» sekmesinden görebilirsiniz.`,
            });
          }
          reuseBatchId = String(existingBatch.id);
          batchDuplicateWarning = `⚠ Bu paket ("${existingBatch.file_name}") daha önce yüklendi (${sentInBatch}/${totalInBatch} 1C'de). Önceden aktarılan fişler otomatik atlanacaktır.`;
        }

        const ext = path.extname(file.name || '').toLowerCase() || '.pdf';
        const batchId = reuseBatchId || `b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const pagesOutDir = path.join(process.cwd(), 'uploads', 'patent_receipts', batchId);
        fs.mkdirSync(pagesOutDir, { recursive: true });

        const chunks: Array<{ name: string; mime: string; b64: string; pageStart: number; pageEnd: number }> = [];
        const savedPages: Array<{ page: number; fileName: string; mime: string; size: number; path: string }> = [];
        let pageOffset = 0;

        const processPdfBuffer = async (rawBuf: Buffer, srcName: string) => {
          try {
            const srcDoc = await PDFDocument.load(rawBuf, { ignoreEncryption: true });
            const total = srcDoc.getPageCount();
            for (let p = 0; p < total; p++) {
              const gPage = pageOffset + p + 1;
              const singleDoc = await PDFDocument.create();
              const [copied] = await singleDoc.copyPages(srcDoc, [p]);
              singleDoc.addPage(copied);
              const singleBytes = Buffer.from(await singleDoc.save());
              const outName = `receipt_p${String(gPage).padStart(3, '0')}.pdf`;
              const outPath = path.join(pagesOutDir, outName);
              fs.writeFileSync(outPath, singleBytes);
              savedPages.push({ page: gPage, fileName: outName, mime: 'application/pdf', size: singleBytes.length, path: outPath });
            }
            const chunkSize = 8;
            if (total <= chunkSize) {
              chunks.push({
                name: srcName,
                mime: 'application/pdf',
                b64: rawBuf.toString('base64'),
                pageStart: pageOffset + 1,
                pageEnd: pageOffset + total,
              });
            } else {
              for (let start = 0; start < total; start += chunkSize) {
                const end = Math.min(total, start + chunkSize);
                const chunkDoc = await PDFDocument.create();
                const indices = Array.from({ length: end - start }, (_, k) => start + k);
                const copiedPages = await chunkDoc.copyPages(srcDoc, indices);
                for (const cp of copiedPages) chunkDoc.addPage(cp);
                const chunkBytes = Buffer.from(await chunkDoc.save());
                chunks.push({
                  name: `${srcName} (s.${start + 1}-${end})`,
                  mime: 'application/pdf',
                  b64: chunkBytes.toString('base64'),
                  pageStart: pageOffset + start + 1,
                  pageEnd: pageOffset + end,
                });
              }
            }
            pageOffset += total;
          } catch {
            const gPage = pageOffset + 1;
            const outName = `receipt_p${String(gPage).padStart(3, '0')}.pdf`;
            const outPath = path.join(pagesOutDir, outName);
            fs.writeFileSync(outPath, rawBuf);
            savedPages.push({ page: gPage, fileName: outName, mime: 'application/pdf', size: rawBuf.length, path: outPath });
            chunks.push({ name: srcName, mime: 'application/pdf', b64: rawBuf.toString('base64'), pageStart: gPage, pageEnd: gPage });
            pageOffset += 1;
          }
        };

        const processImageBuffer = (rawBuf: Buffer, srcName: string, fext: string) => {
          const mime = fext === '.png' ? 'image/png' : fext === '.webp' ? 'image/webp' : 'image/jpeg';
          const cleanExt = fext === '.png' ? '.png' : fext === '.webp' ? '.webp' : '.jpg';
          const gPage = pageOffset + 1;
          const outName = `receipt_p${String(gPage).padStart(3, '0')}${cleanExt}`;
          const outPath = path.join(pagesOutDir, outName);
          fs.writeFileSync(outPath, rawBuf);
          savedPages.push({ page: gPage, fileName: outName, mime, size: rawBuf.length, path: outPath });
          chunks.push({ name: srcName, mime, b64: rawBuf.toString('base64'), pageStart: gPage, pageEnd: gPage });
          pageOffset += 1;
        };

        if (ext === '.zip') {
          const zip = await JSZip.loadAsync(buf);
          const entries = Object.values(zip.files).filter(
            (e) => !e.dir && !e.name.includes('__MACOSX') && !path.basename(e.name).startsWith('.')
          );
          for (const entry of entries) {
            const bn = path.basename(entry.name);
            const fext = path.extname(bn).toLowerCase();
            if (fext === '.pdf') {
              await processPdfBuffer(Buffer.from(await entry.async('uint8array')), bn);
            } else if (['.jpg', '.jpeg', '.png', '.webp'].includes(fext)) {
              processImageBuffer(Buffer.from(await entry.async('uint8array')), bn, fext);
            }
          }
        } else if (ext === '.pdf') {
          await processPdfBuffer(buf, file.name);
        } else if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
          processImageBuffer(buf, file.name, ext);
        }

        if (chunks.length === 0) {
          return NextResponse.json(
            { success: false, message: 'PDF/ZIP içinden okunabilir fiş bulunamadı.' },
            { status: 400 }
          );
        }

        // Register each individual split 1-page receipt file in SQLite so it can be viewed & attached to 1C
        const pageFileByNum = new Map<number, { id: string; url: string; fileName: string }>();
        const insFileStmt = db.prepare(`
          INSERT OR REPLACE INTO patent_receipt_files (id, tax_year, file_name, mime_type, file_path, file_size)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const sp of savedPages) {
          const pNum = Number(sp.page || 0);
          if (!pNum || !sp.path) continue;
          const fid = `rf_${batchId}_p${pNum}`;
          insFileStmt.run(fid, taxYear, sp.fileName, sp.mime, sp.path, sp.size);
          pageFileByNum.set(pNum, {
            id: fid,
            url: `/api/patent-ndfl?action=receipt_file&id=${encodeURIComponent(fid)}`,
            fileName: sp.fileName,
          });
        }

        // Read Gemini API key from ai_provider_settings or env
        let geminiKey = process.env.GEMINI_API_KEY || '';
        let geminiBase = 'https://generativelanguage.googleapis.com/v1beta';
        let geminiModel = 'gemini-2.5-flash';
        try {
          const aiRow = db
            .prepare('SELECT gemini_api_key, gemini_base_url, gemini_model FROM ai_provider_settings WHERE id = 1')
            .get() as any;
          if (aiRow?.gemini_api_key) geminiKey = String(aiRow.gemini_api_key).trim();
          if (aiRow?.gemini_base_url) {
            geminiBase = String(aiRow.gemini_base_url).trim().replace(/\/+$/, '').replace(/\/openai$/i, '');
          }
          if (aiRow?.gemini_model) geminiModel = String(aiRow.gemini_model).trim();
        } catch {}

        if (!geminiKey) {
          return NextResponse.json(
            { success: false, message: 'Gemini API anahtarı bulunamadı (Ayarlar → AI Ayarları bölümünden tanımlayın).' },
            { status: 400 }
          );
        }

        const promptText =
          'You are an expert Russian accounting OCR extractor. Extract EVERY patent NDFL payment receipt (чек по операции / оплата НДФЛ в виде авансового платежа по патенту) from ALL pages of this document.\n' +
          'Return ONLY a valid JSON array (no markdown fences) where each element has:\n' +
          '{"page": number, "full_name": "ФИО Плательщика / владельца патента in Cyrillic", "inn": "12-digit payer/patent-owner INN (ИНН плательщика) or empty", "op_date": "YYYY-MM-DD", "amount": number, "kbk": "20-digit KBK (КБК) or empty", "recipient_inn": "10-digit tax recipient INN (ИНН получателя, e.g. 7727406020) or empty", "recipient_kpp": "9-digit recipient KPP or empty", "recipient_name": "Получатель (e.g. Казначейство России (ФНС России)) or empty", "oktmo": "8-digit OKTMO (ОКТМО) or empty", "suip": "receipt/UIN/SUIP number or empty"}\n' +
          'Important: extract every single page that contains a receipt. Convert Russian dates like "23 ноября 2026" to "2026-11-23".';

        const modelCandidates = Array.from(new Set([geminiModel, 'gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.0-flash'].filter(Boolean)));
        let activeModel = modelCandidates[0];
        let firstGeminiErr = '';
        const extractedAll: any[] = [];
        for (let i = 0; i < chunks.length; i += 2) {
          const batch = chunks.slice(i, i + 2);
          const batchRes = await Promise.all(
            batch.map(async (ch) => {
              const tryModels = [activeModel, ...modelCandidates.filter((m) => m !== activeModel)];
              for (const mdl of tryModels) {
                try {
                  const url = `${geminiBase}/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
                  const gRes = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      contents: [
                        {
                          parts: [
                            { text: promptText },
                            { inline_data: { mime_type: ch.mime, data: ch.b64 } },
                          ],
                        },
                      ],
                      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
                    }),
                  });
                  if (!gRes.ok) {
                    const errTxt = await gRes.text().catch(() => '');
                    if (!firstGeminiErr) firstGeminiErr = `Gemini (${mdl}) HTTP ${gRes.status}: ${errTxt.slice(0, 180)}`;
                    if (gRes.status === 404 || gRes.status === 400) continue;
                    return [];
                  }
                  activeModel = mdl;
                  const gJson: any = await gRes.json().catch(() => null);
                  const rawText = gJson?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
                  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
                  const parsedArr = JSON.parse(cleaned);
                  if (!Array.isArray(parsedArr)) return [];
                  return parsedArr.map((item: any, idx: number) => ({
                    ...item,
                    source_chunk: ch.name,
                    page: (ch.pageStart || 1) + (Number(item.page) > 0 ? Number(item.page) - 1 : idx),
                  }));
                } catch (e: any) {
                  if (!firstGeminiErr) firstGeminiErr = `Gemini OCR hatası: ${e?.message || String(e)}`;
                }
              }
              return [];
            })
          );
          for (const arr of batchRes) extractedAll.push(...arr);
        }

        if (extractedAll.length === 0 && firstGeminiErr) {
          return NextResponse.json(
            { success: false, message: firstGeminiErr },
            { status: 502 }
          );
        }

        // Match against existing patent_ndfl_records + monthly paid months + official INN (1C + personnel DB)
        const existingRecs = db
          .prepare('SELECT full_name, norm_name, tabel_no, ifns_code, is_active, inn, receipts_json FROM patent_ndfl_records WHERE tax_year = ?')
          .all(taxYear) as any[];
        const paidMonthsRows = db
          .prepare('SELECT norm_name, month_num FROM patent_ndfl_monthly WHERE tax_year = ? AND patent_paid > 0')
          .all(taxYear) as any[];
        const paidMonthsByNorm = new Map<string, number[]>();
        for (const pm of paidMonthsRows) {
          const nn = String(pm.norm_name || '');
          const m = Number(pm.month_num || 0);
          if (!nn || m < 1 || m > 12) continue;
          const arr = paidMonthsByNorm.get(nn) || [];
          arr.push(m);
          paidMonthsByNorm.set(nn, arr);
        }

        const normKeyFn = (s: any) => String(s || '').trim().toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ');
        const personnelInnByNorm = new Map<string, string>();
        try {
          const pInns = db
            .prepare(
              `SELECT p.ad_soyad, p.tam_adi_kiril, p.inn_no, v.verified_inn
               FROM personnel p
               LEFT JOIN inn_snils_verifications v ON TRIM(v.sicil_no) = TRIM(p.sicil_no)`
            )
            .all() as any[];
          for (const pi of pInns) {
            const cleanInn = String(pi.verified_inn || pi.inn_no || '').replace(/\D/g, '');
            if (cleanInn.length < 10) continue;
            if (pi.tam_adi_kiril) personnelInnByNorm.set(normKeyFn(pi.tam_adi_kiril), cleanInn);
            if (pi.ad_soyad) personnelInnByNorm.set(normKeyFn(pi.ad_soyad), cleanInn);
          }
        } catch {}

        const recByNorm = new Map<string, any>();
        const recByInn = new Map<string, any>();
        for (const er of existingRecs) {
          const nn = String(er.norm_name || '');
          const empInn = String(er.inn || '').replace(/\D/g, '') || personnelInnByNorm.get(nn) || '';
          const enrichedEr = { ...er, resolved_inn: empInn };
          recByNorm.set(nn, enrichedEr);
          if (empInn.length === 12) recByInn.set(empInn, enrichedEr);
        }

        const enriched = extractedAll
          .filter((x) => x && (x.full_name || Number(x.amount) > 0))
          .map((x, idx) => {
            const rawName = String(x.full_name || '').trim();
            const receiptInn = String(x.inn || '').replace(/\D/g, '');
            const nn = normKeyFn(rawName);
            let matched = recByNorm.get(nn);
            if (!matched && receiptInn.length === 12) {
              matched = recByInn.get(receiptInn);
            }
            if (!matched && nn) {
              const firstTwo = nn.split(' ').slice(0, 2).join(' ');
              if (firstTwo.length >= 6) {
                for (const [k, v] of Array.from(recByNorm.entries())) {
                  if (k.startsWith(firstTwo)) {
                    matched = v;
                    break;
                  }
                }
              }
            }
            const rawAmount = Math.round(Number(x.amount || 0));
            const opDate = String(x.op_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
            const kbk = String(x.kbk || '').replace(/\D/g, '');
            const recipientInn = String(x.recipient_inn || '').replace(/\D/g, '');
            const recipientKpp = String(x.recipient_kpp || '').replace(/\D/g, '');
            const recipientName = String(x.recipient_name || '').trim();
            const oktmo = String(x.oktmo || '').replace(/\D/g, '');

            // 1. Strict INN verification (Receipt INN vs 1C / HR Employee INN)
            const employeeInn1c = String(matched?.resolved_inn || '').replace(/\D/g, '');
            let innStatus: 'match' | 'mismatch' | 'missing_receipt_inn' | 'missing_1c_inn' = 'missing_1c_inn';
            if (receiptInn.length === 12 && employeeInn1c.length === 12) {
              innStatus = receiptInn === employeeInn1c ? 'match' : 'mismatch';
            } else if (receiptInn.length < 12) {
              innStatus = 'missing_receipt_inn';
            } else {
              innStatus = 'missing_1c_inn';
            }

            // 2. Payment requisites validation (КБК, ИНН получателя ФНС, ОКТМО region)
            const reqCheck = validatePatentReceiptRequisites({
              kbk,
              recipientInn,
              recipientName,
              oktmo,
              employeeIfns: matched?.ifns_code || '',
            });

            // 3. Duplicate & 2026 -> 2027 transition period analysis
            let existingReceipts: any[] = [];
            try {
              if (matched?.receipts_json) existingReceipts = JSON.parse(String(matched.receipts_json));
            } catch {}
            const isDuplicate = existingReceipts.some(
              (rc) => String(rc.opDate || '').slice(0, 10) === opDate && Math.abs(Number(rc.amount || 0) - rawAmount) <= 10
            );
            const periodInfo = analyzePatentPeriodSplit({
              taxYear,
              amount: rawAmount,
              opDate,
              ifnsCode: matched?.ifns_code || '',
              existingReceipts,
              existingPaidMonths: matched ? paidMonthsByNorm.get(String(matched.norm_name || '')) || [] : [],
            });

            const effectiveAmount =
              periodInfo.period_status === 'split_transition'
                ? periodInfo.amount_current_year
                : periodInfo.period_status === 'next_year_only'
                ? 0
                : rawAmount;

            const canAutoSelect =
              !isDuplicate &&
              innStatus !== 'mismatch' &&
              reqCheck.requisitesOk &&
              periodInfo.period_status !== 'next_year_only' &&
              effectiveAmount > 0 &&
              Boolean(matched || rawName);

            const pageNum = Number(x.page || idx + 1);
            const pFile = pageFileByNum.get(pageNum);
            const displayName = matched?.full_name || rawName;
            const normDisp = displayName.trim().toUpperCase().replace(/Ё/g, 'Е').replace(/[\/\\]+/g, ' ').replace(/\s+/g, ' ');
            const keyPerson = receiptInn.length >= 10 ? `INN:${receiptInn}` : `NM:${normDisp}`;
            const fingerprint = `${keyPerson}|${opDate || 'NODATE'}|${Math.round(rawAmount)}`;
            const existingReg = db
              .prepare('SELECT id, status, onec_doc_number, onec_posted FROM patent_receipt_registry WHERE receipt_fingerprint = ? LIMIT 1')
              .get(fingerprint) as any;
            const alreadyInRegistry1c = Boolean(
              existingReg &&
                (existingReg.onec_doc_number ||
                  existingReg.status === 'posted_1c' ||
                  existingReg.status === 'draft_1c' ||
                  existingReg.status === 'partial_waiting_next_year' ||
                  existingReg.status === 'next_year_sent_1c')
            );
            const finalDup = isDuplicate || alreadyInRegistry1c;
            const finalSelect = canAutoSelect && !alreadyInRegistry1c;
            return {
              id: `rc_${Date.now()}_${idx}`,
              page: pageNum,
              source_chunk: x.source_chunk || file.name,
              full_name: displayName,
              raw_name: rawName,
              matched_in_1c: Boolean(matched),
              tabel_no: matched?.tabel_no || '',
              ifns_code: matched?.ifns_code || '',
              inn: receiptInn,
              employee_inn_1c: employeeInn1c,
              inn_status: innStatus,
              op_date: opDate,
              amount: effectiveAmount,
              original_amount: rawAmount,
              amount_current_year: periodInfo.amount_current_year,
              amount_next_year: periodInfo.amount_next_year,
              period_status: periodInfo.period_status,
              last_covered_month: periodInfo.last_covered_month,
              monthly_rate: periodInfo.monthly_rate,
              next_year_comment: periodInfo.next_year_comment,
              kbk,
              kbk_ok: reqCheck.kbkOk,
              recipient_inn: recipientInn,
              recipient_kpp: recipientKpp,
              recipient_name: recipientName,
              recipient_ok: reqCheck.recipientOk,
              oktmo,
              oktmo_ok: reqCheck.oktmoOk,
              requisites_ok: reqCheck.requisitesOk,
              requisites_issues: reqCheck.issues,
              suip: String(x.suip || '').trim(),
              is_duplicate: finalDup,
              receipt_fingerprint: fingerprint,
              push_status: alreadyInRegistry1c ? (existingReg.onec_posted ? 'posted' : 'draft') : 'idle',
              doc_number: alreadyInRegistry1c ? String(existingReg.onec_doc_number || '') : undefined,
              suggested_comment: periodInfo.suggested_comment,
              selected: finalSelect,
              receipt_file_id: pFile?.id || '',
              receipt_file_url: pFile?.url || '',
            };
          });

        // Do NOT auto-insert into patent_receipt_batches / patent_receipt_registry on scan
        // so closing the OCR modal without saving doesn't leave a ghost batch.
        // The UI explicitly calls action='save_scanned_batch' when user clicks "Reestre Kaydet (Save)" or pushes to 1C!
        const innLookupScan = buildEmployeeInnLookup(db);
        const enrichedWithFns = enriched.map((item: any) => {
          const emp = innLookupScan.find({
            tabelNo: item.tabel_no,
            fullName: item.full_name,
            receiptInn: item.inn,
            employeeInn1c: item.employee_inn_1c,
          });
          return {
            ...item,
            sicil_no: emp?.sicil_no || item.tabel_no || '',
            verified_fns_inn: emp?.verified_fns_inn || '',
            fns_inn_status: emp?.fns_inn_status || '',
            fns_inn_verified_at: emp?.fns_inn_verified_at || '',
            fns_inn_screenshot: emp?.fns_inn_screenshot || '',
            dogum_tarihi: emp?.dogum_tarihi || '',
            pasaport_seri: emp?.pasaport_seri || '',
            pasaport_no: emp?.pasaport_no || '',
            pasaport_verilis: emp?.pasaport_verilis || '',
            uyruk: emp?.uyruk || '',
          };
        });

        return NextResponse.json({
          success: true,
          batchId,
          batchMeta: {
            batchId,
            fileName: file.name || 'receipts.zip',
            fileSha256,
            fileSizeBytes: buf.length,
            taxYear,
          },
          duplicateWarning: batchDuplicateWarning,
          count: enrichedWithFns.length,
          chunksProcessed: chunks.length,
          receipts: enrichedWithFns,
          message: `${file.name}: ${enrichedWithFns.length} patent ödeme fişi AI OCR ile okundu (${chunks.length} parça).`,
        });
      }

      // Mode: Parse official FNS Notification PDF (КНД 1125023)
      if (uploadMode === 'notification_pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        const tmpPath = path.join(os.tmpdir(), `fns_notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.pdf`);
        fs.writeFileSync(tmpPath, buf);
        const scriptPath = path.join(process.cwd(), 'scripts', 'parse_fns_notification_pdf.py');
        const bins = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
        let parsed: any = null;
        for (const bin of bins) {
          try {
            const res = spawnSync(bin, [scriptPath, tmpPath], { encoding: 'utf-8', timeout: 25000 });
            if (res.stdout && res.stdout.trim()) {
              parsed = JSON.parse(res.stdout.trim());
              break;
            }
          } catch {}
        }
        try {
          fs.unlinkSync(tmpPath);
        } catch {}

        if (!parsed || !parsed.success || !parsed.full_name) {
          return NextResponse.json(
            { success: false, message: parsed?.message || `${file.name}: Уведомление ИФНС metni okunamadı.` },
            { status: 400 }
          );
        }

        upsertPatentNdflRecord(db, {
          tax_year: taxYear,
          org_name: orgName || 'Уведомление ИФНС',
          tabel_no: '',
          full_name: parsed.full_name,
          citizenship: '',
          is_active: 1,
          site_name: '',
          region: '',
          hire_date: '',
          exit_date: '',
          has_notification: 1,
          notification_no: parsed.notification_no || '',
          notification_date: parsed.notification_date || '',
          ifns_code: parsed.ifns_name ? String(parsed.ifns_name).slice(0, 60) : '',
          application_date: '',
          application_status: 'Уведомление получено (PDF)',
          ndfl_before_offset: 0,
          patent_advances: 0,
          patent_offset_used: 0,
          patent_advance_balance: 0,
          additional_offset_potential: 0,
          ndfl_withheld: 0,
          discrepancy_amount: 0,
          priority_label: '',
          recommended_action: '',
          responsible_person: '',
          manual_status: '',
          notes: parsed.inn ? `ИНН: ${parsed.inn}` : '',
          source_file: file.name,
        });

        return NextResponse.json({
          success: true,
          parsed,
          message: `Уведомление № ${parsed.notification_no || '?'} (${parsed.notification_date || ''}) → ${parsed.full_name} işlendi!`,
        });
      }

      const res = importPatentNdflWorkbook(db, buf, file.name, taxYear, orgName);
      return NextResponse.json({
        success: true,
        ...res,
        message: `${file.name} içe aktarıldı (${res.importedRecords} çalışan${res.importedDiscrepancies ? `, ${res.importedDiscrepancies} uyuşmazlık` : ''}).`,
      });
    }

    const body = await request.json();
    const action = String(body?.action || '').trim();

    if (action === 'save_odata_config') {
      const saved = savePatentODataConfig(db, body?.config || {});
      return NextResponse.json({
        success: true,
        message: '1C ZUP OData ayarları kaydedildi.',
        odataConfig: {
          ...saved,
          hasPassword: Boolean(saved.password),
          password: saved.password ? '••••••••' : '',
        },
      });
    }

    if (action === 'sync_odata') {
      if (body?.config) savePatentODataConfig(db, body.config);
      const syncRes = await syncPatentNdflFromOData(db);
      return NextResponse.json(syncRes);
    }

    if (action === 'create_1c_receipt') {
      const receiptFileId = String(body?.receiptFileId || '').trim();
      let attachment: { fileName: string; mimeType: string; base64Data: string; sizeBytes: number } | undefined;
      if (receiptFileId) {
        const fRow = db.prepare('SELECT file_name, mime_type, file_path, file_size FROM patent_receipt_files WHERE id = ?').get(receiptFileId) as any;
        if (fRow?.file_path && fs.existsSync(fRow.file_path)) {
          const fBuf = fs.readFileSync(fRow.file_path);
          attachment = {
            fileName: String(fRow.file_name || 'receipt.pdf'),
            mimeType: String(fRow.mime_type || 'application/pdf'),
            base64Data: fBuf.toString('base64'),
            sizeBytes: fBuf.length,
          };
        }
      }
      const res = await create1cPatentReceipt(db, {
        fullName: String(body?.fullName || ''),
        taxYear: Number(body?.taxYear) || 2026,
        amount: Number(body?.amount) || 0,
        opDate: String(body?.opDate || ''),
        docDate: body?.docDate ? String(body.docDate) : undefined,
        comment: String(body?.comment || ''),
        postDoc: body?.postDoc === true,
        expectedInn: body?.expectedInn ? String(body.expectedInn) : undefined,
        forceIgnoreInnMismatch: Boolean(body?.forceIgnoreInnMismatch),
        lang: body?.lang === 'ru' ? 'ru' : 'tr',
        attachment,
      });
      const registryId = String(body?.registryId || '').trim();
      const fingerprint = String(body?.receiptFingerprint || '').trim();
      const isNextYearPush = Boolean(body?.isNextYearPush);

      if (res.success && Number(body?.deferredNextYearAmount || 0) > 0 && !isNextYearPush) {
        const nn = String(body?.fullName || '').trim().toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ');
        const qId = `q_${(Number(body?.taxYear) || 2026) + 1}_${nn.slice(0, 24)}_${String(body?.opDate || '').replace(/\D/g, '')}_${Math.round(Number(body?.deferredNextYearAmount || 0))}`;
        try {
          db.prepare(`
            INSERT OR REPLACE INTO patent_next_year_queue (
              id, target_year, source_year, norm_name, full_name, inn, op_date,
              original_amount, current_year_amount, deferred_amount, period_status,
              comment_next_year, kbk, recipient_inn, oktmo, receipt_file_id, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_next_year_ifns')
          `).run(
            qId,
            (Number(body?.taxYear) || 2026) + 1,
            Number(body?.taxYear) || 2026,
            nn,
            String(body?.fullName || ''),
            String(body?.expectedInn || res.inn1c || ''),
            String(body?.opDate || ''),
            Number(body?.originalAmount || body?.amount || 0),
            Number(body?.amount || 0),
            Number(body?.deferredNextYearAmount || 0),
            'split_transition',
            String(body?.nextYearComment || ''),
            String(body?.kbk || ''),
            String(body?.recipientInn || ''),
            String(body?.oktmo || ''),
            receiptFileId
          );
        } catch {}
      }

      // Sync result into patent_receipt_registry
      if (registryId || fingerprint) {
        try {
          const whereCol = registryId ? 'id' : 'receipt_fingerprint';
          const whereVal = registryId || fingerprint;
          if (res.success) {
            if (isNextYearPush) {
              db.prepare(`
                UPDATE patent_receipt_registry
                SET status = 'next_year_sent_1c', next_year_doc_number = ?, next_year_ref_key = ?,
                    next_year_posted = ?, next_year_pushed_at = CURRENT_TIMESTAMP,
                    onec_push_message = ?, updated_at = CURRENT_TIMESTAMP
                WHERE ${whereCol} = ?
              `).run(
                String(res.number || ''),
                String(res.refKey || ''),
                res.posted ? 1 : 0,
                String(res.attachMessage || res.message || ''),
                whereVal
              );
            } else {
              const existingRow = db
                .prepare(`SELECT period_status, batch_id FROM patent_receipt_registry WHERE ${whereCol} = ?`)
                .get(whereVal) as any;
              const nextStatus =
                existingRow?.period_status === 'split_transition'
                  ? 'partial_waiting_next_year'
                  : res.posted
                  ? 'posted_1c'
                  : 'draft_1c';
              db.prepare(`
                UPDATE patent_receipt_registry
                SET full_name = ?, matched_in_1c = 1, employee_inn_1c = CASE WHEN ? != '' THEN ? ELSE employee_inn_1c END,
                    amount_current_year = ?, comment_current_year = ?,
                    status = ?, onec_doc_number = ?, onec_ref_key = ?, onec_posted = ?,
                    onec_attached = ?, onec_push_message = ?, onec_pushed_at = CURRENT_TIMESTAMP,
                    updated_at = CURRENT_TIMESTAMP
                WHERE ${whereCol} = ?
              `).run(
                String(body?.fullName || ''),
                String(res.inn1c || ''),
                String(res.inn1c || ''),
                Number(body?.amount) || 0,
                String(body?.comment || ''),
                nextStatus,
                String(res.number || ''),
                String(res.refKey || ''),
                res.posted ? 1 : 0,
                res.attachedIn1C ? 1 : 0,
                String(res.attachMessage || res.message || ''),
                whereVal
              );
              if (existingRow?.batch_id) {
                const counts = db
                  .prepare("SELECT SUM(CASE WHEN onec_doc_number != '' THEN 1 ELSE 0 END) as sent, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as errs FROM patent_receipt_registry WHERE batch_id = ?")
                  .get(existingRow.batch_id) as any;
                db.prepare('UPDATE patent_receipt_batches SET sent_to_1c_count = ?, error_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
                  Number(counts?.sent || 0),
                  Number(counts?.errs || 0),
                  existingRow.batch_id
                );
              }
            }
          } else {
            db.prepare(`
              UPDATE patent_receipt_registry
              SET full_name = ?, status = CASE WHEN ? = 1 THEN status ELSE 'error' END,
                  onec_push_message = ?, updated_at = CURRENT_TIMESTAMP
              WHERE ${whereCol} = ?
            `).run(String(body?.fullName || ''), isNextYearPush ? 1 : 0, String(res.message || 'Hata'), whereVal);
          }
        } catch {}
      }

      if (receiptFileId && res.success) {
        const nn = String(body?.fullName || '').trim().toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ');
        try {
          db.prepare(`
            UPDATE patent_receipt_files
            SET norm_name = ?, full_name = ?, op_date = ?, amount = ?, comment = ?, doc_number = ?, onec_ref_key = ?, attached_in_1c = ?, attach_1c_note = ?
            WHERE id = ?
          `).run(
            nn,
            String(body?.fullName || ''),
            String(body?.opDate || ''),
            Number(body?.amount) || 0,
            String(body?.comment || ''),
            String(res.number || ''),
            String(res.refKey || ''),
            res.attachedIn1C ? 1 : 0,
            String(res.attachMessage || ''),
            receiptFileId
          );
        } catch {}
      }
      return NextResponse.json(res, { status: 200 });
    }

    if (action === 'post_1c_receipt') {
      const refKey = String(body?.refKey || '').trim();
      const registryId = String(body?.registryId || '').trim();
      const res = await post1cPatentReceipt(db, refKey, body?.lang === 'ru' ? 'ru' : 'tr');
      if (res.success && registryId) {
        try {
          db.prepare(`
            UPDATE patent_receipt_registry
            SET onec_posted = 1,
                status = CASE WHEN period_status = 'split_transition' AND next_year_doc_number = '' THEN 'partial_waiting_next_year' ELSE 'posted_1c' END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(registryId);
        } catch {}
      }
      return NextResponse.json(res, { status: 200 });
    }

    if (action === 'update_registry_inn') {
      const id = String(body?.id || '').trim();
      const receiptInn = String(body?.receiptInn || '').replace(/\D/g, '').slice(0, 12);
      if (!id) return NextResponse.json({ success: false, message: 'Missing id' }, { status: 400 });
      const row = db.prepare('SELECT employee_inn_1c, period_status, requisites_ok, onec_doc_number FROM patent_receipt_registry WHERE id = ?').get(id) as any;
      if (!row) return NextResponse.json({ success: false, message: 'Not found' }, { status: 404 });
      const inn1c = String(row.employee_inn_1c || '').replace(/\D/g, '');
      const nextInnStatus =
        receiptInn.length === 12 && inn1c.length === 12
          ? receiptInn === inn1c
            ? 'match'
            : 'mismatch'
          : receiptInn.length < 12
          ? 'missing_receipt_inn'
          : 'missing_1c_inn';
      const nextStatus = row.onec_doc_number
        ? undefined
        : nextInnStatus === 'mismatch' || !row.requisites_ok
        ? 'error'
        : row.period_status === 'next_year_only'
        ? 'waiting_next_year'
        : 'ready';
      if (nextStatus) {
        db.prepare(
          'UPDATE patent_receipt_registry SET receipt_inn = ?, inn_status = ?, status = ?, onec_push_message = CASE WHEN ? = \'ready\' THEN \'\' ELSE onec_push_message END, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
        ).run(receiptInn, nextInnStatus, nextStatus, nextStatus, id);
      } else {
        db.prepare(
          'UPDATE patent_receipt_registry SET receipt_inn = ?, inn_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
        ).run(receiptInn, nextInnStatus, id);
      }
      return NextResponse.json({ success: true, receipt_inn: receiptInn, inn_status: nextInnStatus, status: nextStatus });
    }

    if (action === 'save_scanned_batch') {
      const bm = body?.batchMeta || {};
      const items = Array.isArray(body?.receipts) ? body.receipts : [];
      if (items.length === 0) {
        return NextResponse.json({ success: false, message: 'Kaydedilecek fiş yok.' }, { status: 400 });
      }
      const batchId = String(bm.batchId || `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const fileName = String(bm.fileName || `receipts_${new Date().toISOString().slice(0, 10)}.zip`);
      const fileSha256 = String(bm.fileSha256 || `manual_${Date.now()}`);
      const fileSizeBytes = Number(bm.fileSizeBytes || 0);
      const taxYear = Number(bm.taxYear || body?.taxYear || 2026);
      const uploaderName = String(sessionUser?.name || sessionUser?.email || '');

      const totalBatchAmt = items.reduce((s: number, r: any) => s + Number(r.original_amount ?? r.amount ?? 0), 0);
      const defBatchCnt = items.filter((r: any) => r.period_status !== 'current_year').length;
      const errBatchCnt = items.filter((r: any) => r.inn_status === 'mismatch' || r.requisites_ok === false || r.push_status === 'error').length;
      const sentBatchCnt = items.filter((r: any) => r.push_status === 'posted' || r.push_status === 'draft').length;

      db.prepare(`
        INSERT INTO patent_receipt_batches (
          id, file_name, file_sha256, file_size_bytes, tax_year,
          total_receipts, sent_to_1c_count, deferred_next_year_count, error_count, total_amount, uploaded_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          total_receipts = excluded.total_receipts,
          sent_to_1c_count = excluded.sent_to_1c_count,
          deferred_next_year_count = excluded.deferred_next_year_count,
          error_count = excluded.error_count,
          total_amount = excluded.total_amount,
          updated_at = CURRENT_TIMESTAMP
      `).run(
        batchId,
        fileName,
        fileSha256,
        fileSizeBytes,
        taxYear,
        items.length,
        sentBatchCnt,
        defBatchCnt,
        errBatchCnt,
        totalBatchAmt,
        uploaderName
      );

      const insReg = db.prepare(`
        INSERT INTO patent_receipt_registry (
          id, batch_id, batch_file_name, page_number, receipt_fingerprint,
          source_year, target_year, full_name, norm_name, tabel_no,
          employee_matched, matched_in_1c, matched_name_1c, receipt_inn, employee_inn_1c,
          inn_status, op_date, original_amount, amount_current_year, amount_next_year,
          period_status, comment_current_year, comment_next_year, kbk, recipient_inn,
          oktmo, requisites_ok, requisites_issues, status, onec_doc_number, onec_posted,
          onec_push_message, receipt_file_id, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP
        )
        ON CONFLICT(receipt_fingerprint) DO UPDATE SET
          batch_id = CASE WHEN patent_receipt_registry.onec_doc_number = '' THEN excluded.batch_id ELSE patent_receipt_registry.batch_id END,
          full_name = CASE WHEN patent_receipt_registry.onec_doc_number = '' THEN excluded.full_name ELSE patent_receipt_registry.full_name END,
          receipt_inn = CASE WHEN patent_receipt_registry.onec_doc_number = '' THEN excluded.receipt_inn ELSE patent_receipt_registry.receipt_inn END,
          inn_status = CASE WHEN patent_receipt_registry.onec_doc_number = '' THEN excluded.inn_status ELSE patent_receipt_registry.inn_status END,
          amount_current_year = CASE WHEN patent_receipt_registry.onec_doc_number = '' THEN excluded.amount_current_year ELSE patent_receipt_registry.amount_current_year END,
          comment_current_year = CASE WHEN patent_receipt_registry.onec_doc_number = '' THEN excluded.comment_current_year ELSE patent_receipt_registry.comment_current_year END,
          status = CASE WHEN patent_receipt_registry.onec_doc_number = '' THEN excluded.status ELSE patent_receipt_registry.status END,
          receipt_file_id = CASE WHEN patent_receipt_registry.receipt_file_id = '' THEN excluded.receipt_file_id ELSE patent_receipt_registry.receipt_file_id END,
          updated_at = CURRENT_TIMESTAMP
      `);

      for (const r of items) {
        const normDisp = String(r.full_name || '').trim().toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ');
        const fp =
          String(r.receipt_fingerprint || '').trim() ||
          `${String(r.inn || '').replace(/\D/g, '') || normDisp.slice(0, 24)}|${String(r.op_date || '').slice(0, 10)}|${Math.round(Number(r.original_amount ?? r.amount ?? 0))}`;
        const st =
          r.push_status === 'posted'
            ? 'posted_1c'
            : r.push_status === 'draft'
            ? 'draft_1c'
            : r.period_status === 'next_year_only'
            ? 'waiting_next_year'
            : r.inn_status === 'mismatch' || r.requisites_ok === false || r.push_status === 'error'
            ? 'error'
            : 'ready';
        insReg.run(
          `reg_${Date.now()}_${r.page || 0}_${Math.random().toString(36).slice(2, 6)}`,
          batchId,
          fileName,
          Number(r.page || 1),
          fp,
          taxYear,
          r.period_status === 'next_year_only' ? taxYear + 1 : taxYear,
          String(r.full_name || ''),
          normDisp,
          String(r.tabel_no || r.sicil_no || ''),
          r.tabel_no || r.sicil_no || r.matched_in_1c ? 1 : 0,
          r.matched_in_1c ? 1 : 0,
          r.matched_in_1c ? String(r.full_name || '') : '',
          String(r.inn || ''),
          String(r.employee_inn_1c || ''),
          String(r.inn_status || 'missing'),
          String(r.op_date || ''),
          Number(r.original_amount ?? r.amount ?? 0),
          Number(r.amount ?? r.amount_current_year ?? 0),
          Number(r.amount_next_year || 0),
          String(r.period_status || 'current_year'),
          String(r.suggested_comment || ''),
          String(r.next_year_comment || ''),
          String(r.kbk || ''),
          String(r.recipient_inn || ''),
          String(r.oktmo || ''),
          r.requisites_ok === false ? 0 : 1,
          JSON.stringify(r.requisites_issues || []),
          st,
          String(r.doc_number || ''),
          r.push_status === 'posted' ? 1 : 0,
          String(r.push_message || (r.requisites_issues || []).join('; ') || ''),
          String(r.receipt_file_id || '')
        );
      }

      return NextResponse.json({ success: true, batchId, savedCount: items.length });
    }

    if (action === 'delete_registry_batch') {
      const batchId = String(body?.batchId || '').trim();
      if (!batchId) return NextResponse.json({ success: false, message: 'Missing batchId' }, { status: 400 });
      const sentCnt = db
        .prepare("SELECT COUNT(*) as c FROM patent_receipt_registry WHERE batch_id = ? AND onec_doc_number != ''")
        .get(batchId) as any;
      if (Number(sentCnt?.c || 0) > 0) {
        return NextResponse.json(
          { success: false, message: "1C'ye gönderilmiş fişi olan paket silinemez." },
          { status: 200 }
        );
      }
      db.prepare('DELETE FROM patent_receipt_registry WHERE batch_id = ?').run(batchId);
      db.prepare('DELETE FROM patent_receipt_batches WHERE id = ?').run(batchId);
      return NextResponse.json({ success: true });
    }

    if (action === 'delete_registry_item') {
      const id = String(body?.id || '').trim();
      if (id) db.prepare('DELETE FROM patent_receipt_registry WHERE id = ?').run(id);
      return NextResponse.json({ success: true });
    }

    if (action === 'save_next_year_queue') {
      const items = Array.isArray(body?.items) ? body.items : [];
      const sourceYear = Number(body?.taxYear) || 2026;
      const targetYear = sourceYear + 1;
      const ins = db.prepare(`
        INSERT OR REPLACE INTO patent_next_year_queue (
          id, target_year, source_year, norm_name, full_name, inn, op_date,
          original_amount, current_year_amount, deferred_amount, period_status,
          comment_next_year, kbk, recipient_inn, oktmo, receipt_file_id, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_next_year_ifns')
      `);
      let saved = 0;
      for (const it of items) {
        const defAmt = Math.round(Number(it?.amount_next_year || it?.deferred_amount || 0));
        if (defAmt <= 0) continue;
        const fn = String(it?.full_name || '').trim();
        const nn = fn.toUpperCase().replace(/Ё/g, 'Е').replace(/\s+/g, ' ');
        const qId = `q_${targetYear}_${nn.slice(0, 24)}_${String(it?.op_date || '').replace(/\D/g, '')}_${defAmt}`;
        ins.run(
          qId,
          targetYear,
          sourceYear,
          nn,
          fn,
          String(it?.inn || it?.employee_inn_1c || ''),
          String(it?.op_date || ''),
          Math.round(Number(it?.original_amount || defAmt)),
          Math.round(Number(it?.amount_current_year || 0)),
          defAmt,
          String(it?.period_status || 'next_year_only'),
          String(it?.next_year_comment || ''),
          String(it?.kbk || ''),
          String(it?.recipient_inn || ''),
          String(it?.oktmo || ''),
          String(it?.receipt_file_id || '')
        );
        saved++;
      }
      return NextResponse.json({
        success: true,
        saved,
        message: `${saved} fiş ${targetYear} yılı bekleme havuzuna kaydedildi.`,
      });
    }

    if (action === 'delete_next_year_queue') {
      const id = String(body?.id || '').trim();
      if (id) db.prepare('DELETE FROM patent_next_year_queue WHERE id = ?').run(id);
      return NextResponse.json({ success: true });
    }

    if (action === 'delete_1c_receipt') {
      const res = await delete1cPatentReceipt(db, String(body?.refKey || ''));
      return NextResponse.json(res, { status: res.success ? 200 : 400 });
    }

    if (action === 'update_record') {
      const id = Number(body?.id);
      if (!id) return NextResponse.json({ success: false, message: 'Geçersiz kayıt ID.' }, { status: 400 });
      db.prepare(`
        UPDATE patent_ndfl_records
        SET responsible_person = ?, manual_status = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        String(body?.responsible_person || '').trim(),
        String(body?.manual_status || '').trim(),
        String(body?.notes || '').trim(),
        id
      );
      return NextResponse.json({ success: true, message: 'Kayıt güncellendi.' });
    }

    if (action === 'toggle_region_excluded') {
      const id = Number(body?.id);
      const excluded = body?.excluded ? 1 : 0;
      if (!id) return NextResponse.json({ success: false, message: 'Geçersiz kayıt ID.' }, { status: 400 });
      db.prepare(`
        UPDATE patent_ndfl_records
        SET excluded_region_change = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(excluded, id);
      return NextResponse.json({
        success: true,
        message: excluded
          ? 'Kayıt "Bölge Değişikliği (Mahsup Planı Dışı)" olarak işaretlendi.'
          : 'Kayıt tekrar mahsup planına dahil edildi.',
      });
    }

    if (action === 'generate_fns_xml') {
      const xmlRes = buildFnsKnd1110055Xml(db, {
        taxYear: Number(body?.taxYear) || 2026,
        kodNO: String(body?.kodNO || '4707'),
        appNo: String(body?.appNo || '1'),
        orgName: String(body?.orgName || 'Общество с ограниченной ответственностью "МОНТАЖЭНЕРГОСТРОЙ"'),
        innUl: String(body?.innUl || '7702424557'),
        kpp: String(body?.kpp || '470745001'),
        signerInn: String(body?.signerInn || '526005515667'),
        signerFam: String(body?.signerFam || 'Акчам'),
        signerNam: String(body?.signerNam || 'Месут'),
        recordIds: Array.isArray(body?.recordIds) ? body.recordIds : undefined,
      });
      return new NextResponse(new Uint8Array(xmlRes.buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/xml; charset=windows-1251',
          'Content-Disposition': `attachment; filename="${xmlRes.fileName}"`,
          'X-Included-Count': String(xmlRes.includedCount),
          'X-Missing-Inn-Count': String(xmlRes.skippedMissingInn),
        },
      });
    }

    if (action === 'clear_year') {
      const taxYear = Number(body?.taxYear) || 2026;
      db.prepare('DELETE FROM patent_ndfl_records WHERE tax_year = ?').run(taxYear);
      db.prepare('DELETE FROM patent_ndfl_discrepancies WHERE tax_year = ?').run(taxYear);
      return NextResponse.json({ success: true, message: `${taxYear} yılı Patent/NDFL kayıtları temizlendi.` });
    }

    return NextResponse.json({ success: false, message: 'Geçersiz işlem.' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Patent & NDFL işlemi başarısız.' },
      { status: 500 }
    );
  }
}
