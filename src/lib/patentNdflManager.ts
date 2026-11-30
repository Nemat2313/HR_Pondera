import * as XLSX from 'xlsx';
import type { getDb } from '@/lib/db';

type DbLike = ReturnType<typeof getDb>;

export interface PatentNdflRecord {
  id?: number;
  tax_year: number;
  org_name: string;
  tabel_no: string;
  full_name: string;
  citizenship: string;
  is_active: number; // 1 = active, 0 = dismissed
  site_name: string;
  region: string;
  hire_date: string;
  exit_date: string;
  has_notification: number;
  notification_no: string;
  notification_date: string;
  ifns_code: string;
  application_date: string;
  application_status: string;
  ndfl_before_offset: number;
  patent_advances: number;
  patent_offset_used: number;
  patent_advance_balance: number;
  additional_offset_potential: number;
  ndfl_withheld: number;
  discrepancy_amount: number;
  priority_label: string;
  recommended_action: string;
  responsible_person: string;
  manual_status: string;
  notes: string;
  excluded_region_change?: number; // 1 = changed region / used offset elsewhere this year (excluded from plan)
  root_cause?: string;
  source_file: string;
  updated_at?: string;
}

export type PatentRootCause =
  | 'NO_NOTIFICATION'
  | 'LATE_NOTIFICATION'
  | 'LATE_RECEIPT_ENTRY'
  | 'DISMISSED_UNRECOVERED'
  | 'REGION_CHANGED'
  | 'LOW_NDFL'
  | 'FULL_OFFSET';

export function classifyPatentRootCause(r: {
  has_notification: number;
  is_active?: number;
  excluded_region_change?: number;
  has_late_1c_entry?: boolean;
  application_status?: string;
  recommended_action?: string;
  notes?: string;
  patent_advances: number;
  ndfl_before_offset: number;
  patent_offset_used: number;
  patent_advance_balance: number;
  additional_offset_potential: number;
  ndfl_withheld: number;
}): PatentRootCause {
  const combinedText = `${r.application_status || ''} ${r.recommended_action || ''} ${r.notes || ''}`.toLowerCase();
  if (
    r.excluded_region_change === 1 ||
    /другой регион|другого агента|другом регионе|смена региона|повторное уведомление|bölge değiş/i.test(combinedText)
  ) {
    return 'REGION_CHANGED';
  }
  if (!r.has_notification) {
    return 'NO_NOTIFICATION';
  }
  if (Number(r.additional_offset_potential || 0) > 0) {
    if (r.is_active === 0) {
      return 'DISMISSED_UNRECOVERED';
    }
    if (r.has_late_1c_entry) {
      return 'LATE_RECEIPT_ENTRY';
    }
    return 'LATE_NOTIFICATION';
  }
  if (
    Number(r.patent_advance_balance || 0) > 0 &&
    Number(r.ndfl_before_offset || 0) > 0 &&
    Number(r.patent_advances || 0) > Number(r.ndfl_before_offset || 0)
  ) {
    return 'LOW_NDFL';
  }
  return 'FULL_OFFSET';
}

export interface PatentNdflDiscrepancy {
  id?: number;
  tax_year: number;
  tabel_no: string;
  full_name: string;
  period_date: string;
  source_doc: string;
  amount_outside_payroll: number;
  offset_amount: number;
  unexplained_amount: number;
  action_note: string;
}

export interface PatentODataConfig {
  odataUrl: string;
  username: string;
  password: string;
  orgFilter: string;
  taxYear: number;
  lastSyncAt: string;
  lastSyncMessage: string;
}

export const PATENT_RATES_2026: Array<{ region: string; siteHint: string; monthlyRub: number }> = [
  { region: 'Москва', siteHint: 'Merkez Ofis', monthlyRub: 8900 },
  { region: 'Московская область', siteHint: 'Moskova Bölgesi', monthlyRub: 8900 },
  { region: 'Санкт-Петербург / Ленинградская обл.', siteHint: 'Ust-Luga / IZP / МЭС', monthlyRub: 8000 },
  { region: 'Республика Татарстан', siteHint: 'Kazan / Nizhnekamsk', monthlyRub: 7500 },
  { region: 'Амурская область', siteHint: 'Svobodny-AGHK / Amur', monthlyRub: 9600 },
  { region: 'Тюменская область', siteHint: 'Tobolsk / DGP', monthlyRub: 9400 },
  { region: 'Иркутская область', siteHint: 'Irkutsk / Ust-Kut', monthlyRub: 10900 },
  { region: 'Мурманская область', siteHint: 'Murmansk', monthlyRub: 9100 },
  { region: 'Нижегородская область', siteHint: 'Nizhny Novgorod / Kstovo', monthlyRub: 8200 },
];

const IFNS_PREFIX_MONTHLY_RATE_2026: Record<string, number> = {
  '47': 8000, // Ленинградская область (2026)
  '78': 8000, // Санкт-Петербург (2026)
  '77': 8900, // Москва
  '50': 8900, // Московская область
  '16': 7500, // Республика Татарстан
  '28': 9600, // Амурская область
  '72': 9400, // Тюменская область
  '38': 10900, // Иркутская область
  '51': 9100, // Мурманская область
  '52': 8200, // Нижегородская область
};

export function getMonthlyPatentRate(ifnsCode: string, taxYear: number): number {
  const prefix = String(ifnsCode || '').trim().slice(0, 2);
  if (taxYear <= 2025 && (prefix === '47' || prefix === '78')) return 6000;
  return IFNS_PREFIX_MONTHLY_RATE_2026[prefix] || 8000;
}

const IFNS_TO_OKTMO_PREFIX: Record<string, string[]> = {
  '47': ['41'], // Ленинградская область
  '78': ['40'], // Санкт-Петербург
  '77': ['45'], // Москва
  '50': ['46'], // Московская область
  '16': ['92'], // Республика Татарстан
  '28': ['10'], // Амурская область
  '72': ['71'], // Тюменская область
  '38': ['25'], // Иркутская область
  '51': ['47'], // Мурманская область
  '52': ['22'], // Нижегородская область
};

const VALID_PATENT_KBKS = new Set([
  '18210102040011000110', // НДФЛ в виде фиксированных авансовых платежей (патент)
  '18201061201010000510', // ЕНС — Единый налоговый платёж ФНС
]);

export function validatePatentReceiptRequisites(params: {
  kbk?: string;
  recipientInn?: string;
  recipientName?: string;
  oktmo?: string;
  employeeIfns?: string;
}): {
  kbkOk: boolean;
  recipientOk: boolean;
  oktmoOk: boolean;
  requisitesOk: boolean;
  issues: string[];
} {
  const kbk = String(params.kbk || '').replace(/\D/g, '');
  const recInn = String(params.recipientInn || '').replace(/\D/g, '');
  const recName = String(params.recipientName || '').trim();
  const oktmo = String(params.oktmo || '').replace(/\D/g, '');
  const ifnsPrefix = String(params.employeeIfns || '').trim().slice(0, 2);
  const issues: string[] = [];

  const kbkOk = !kbk || kbk.length < 15 || VALID_PATENT_KBKS.has(kbk);
  if (!kbkOk) {
    issues.push(`Неверный КБК (${kbk}) — ожидается 18210102040011000110 или ЕНС 18201061201010000510`);
  }

  const isTaxRecipientName = /казначейств|фнс|ифнс|уфк|налог|енс|мифнс/i.test(recName);
  const recipientOk = !recInn || recInn.length < 10 || recInn === '7727406020' || isTaxRecipientName;
  if (!recipientOk) {
    issues.push(`Неверный получатель (ИНН ${recInn}${recName ? `: ${recName}` : ''}) — ожидается Казначейство ФНС (7727406020)`);
  }

  const isEns = kbk === '18201061201010000510';
  let oktmoOk = true;
  if (oktmo.length >= 2 && !/^0+$/.test(oktmo) && !isEns && ifnsPrefix && IFNS_TO_OKTMO_PREFIX[ifnsPrefix]) {
    const allowed = IFNS_TO_OKTMO_PREFIX[ifnsPrefix];
    if (!allowed.includes(oktmo.slice(0, 2))) {
      oktmoOk = false;
      issues.push(`ОКТМО (${oktmo}) не соответствует региону ИФНС ${ifnsPrefix}* (ожидается ${allowed.join('/')}*)`);
    }
  }

  return {
    kbkOk,
    recipientOk,
    oktmoOk,
    requisitesOk: kbkOk && recipientOk && oktmoOk,
    issues,
  };
}

const RU_MONTH_NAMES_HELPER = [
  '',
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];

export function analyzePatentPeriodSplit(params: {
  taxYear: number;
  amount: number;
  opDate: string;
  ifnsCode?: string;
  existingReceipts: Array<{ opDate?: string; amount?: number; months?: number[] }>;
  existingPaidMonths?: number[];
}): {
  period_status: 'current_year' | 'split_transition' | 'next_year_only';
  monthly_rate: number;
  last_covered_month: number;
  original_amount: number;
  amount_current_year: number;
  amount_next_year: number;
  months_current_year: number[];
  months_next_year: number[];
  suggested_comment: string;
  next_year_comment: string;
} {
  const taxYear = Number(params.taxYear) || 2026;
  const nextYear = taxYear + 1;
  const originalAmount = Math.max(0, Math.round(Number(params.amount || 0)));
  const rate = getMonthlyPatentRate(params.ifnsCode || '', taxYear);
  const coveredSet = new Set<number>();
  for (const rc of params.existingReceipts || []) {
    if (Array.isArray(rc.months)) {
      for (const m of rc.months) {
        if (m >= 1 && m <= 12) coveredSet.add(m);
      }
    }
  }
  for (const m of params.existingPaidMonths || []) {
    if (m >= 1 && m <= 12) coveredSet.add(m);
  }
  const lastCovered = coveredSet.size > 0 ? Math.max(...Array.from(coveredSet)) : 0;
  const estMonths = originalAmount > 0 ? Math.max(1, Math.min(12, Math.round(originalAmount / rate))) : 1;
  const opYear = parseInt(String(params.opDate || '').slice(0, 4), 10) || taxYear;
  const opMonth = parseInt(String(params.opDate || '').slice(5, 7), 10) || 1;

  let startSlot: number;
  if (opYear > taxYear) {
    startSlot = 13 + (opMonth - 1);
  } else if (lastCovered >= 12) {
    startSlot = 13;
  } else if (lastCovered > 0) {
    startSlot = lastCovered + 1;
  } else {
    startSlot = opMonth;
  }

  const monthsCurrent: number[] = [];
  const monthsNext: number[] = [];
  for (let i = 0; i < estMonths; i++) {
    const slot = startSlot + i;
    if (slot <= 12) monthsCurrent.push(slot);
    else monthsNext.push(((slot - 13) % 12) + 1);
  }

  const curNames = monthsCurrent.map((m) => RU_MONTH_NAMES_HELPER[m]).filter(Boolean);
  const nextNames = monthsNext.map((m) => RU_MONTH_NAMES_HELPER[m]).filter(Boolean);

  if (monthsCurrent.length === 0 && monthsNext.length > 0) {
    const nextComment = `${nextNames.join('-')} ${nextYear}`;
    return {
      period_status: 'next_year_only',
      monthly_rate: rate,
      last_covered_month: lastCovered,
      original_amount: originalAmount,
      amount_current_year: 0,
      amount_next_year: originalAmount,
      months_current_year: [],
      months_next_year: monthsNext,
      suggested_comment: `${nextNames.join('-')} ${nextYear} (не вносить в ${taxYear}!)`,
      next_year_comment: nextComment,
    };
  }

  if (monthsCurrent.length > 0 && monthsNext.length > 0) {
    const curAmt = Math.min(originalAmount, monthsCurrent.length * rate);
    const nxtAmt = Math.max(0, originalAmount - curAmt);
    const curLabel = curNames.join('-');
    const nxtLabel = nextNames.join('-');
    return {
      period_status: 'split_transition',
      monthly_rate: rate,
      last_covered_month: lastCovered,
      original_amount: originalAmount,
      amount_current_year: curAmt,
      amount_next_year: nxtAmt,
      months_current_year: monthsCurrent,
      months_next_year: monthsNext,
      suggested_comment: `${curLabel} (часть чека ${originalAmount.toLocaleString('ru-RU')} ₽; ${nxtAmt.toLocaleString('ru-RU')} ₽ → ${nxtLabel} ${nextYear})`,
      next_year_comment: `${nxtLabel} ${nextYear} (остаток от чека ${originalAmount.toLocaleString('ru-RU')} ₽ от ${params.opDate})`,
    };
  }

  return {
    period_status: 'current_year',
    monthly_rate: rate,
    last_covered_month: lastCovered,
    original_amount: originalAmount,
    amount_current_year: originalAmount,
    amount_next_year: 0,
    months_current_year: monthsCurrent,
    months_next_year: [],
    suggested_comment: curNames.join('-'),
    next_year_comment: '',
  };
}

export function ensurePatentNdflTables(db: DbLike): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS patent_ndfl_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tax_year INTEGER NOT NULL DEFAULT 2026,
      org_name TEXT DEFAULT '',
      tabel_no TEXT DEFAULT '',
      full_name TEXT NOT NULL,
      norm_name TEXT NOT NULL,
      citizenship TEXT DEFAULT '',
      is_active INTEGER DEFAULT 1,
      site_name TEXT DEFAULT '',
      region TEXT DEFAULT '',
      hire_date TEXT DEFAULT '',
      exit_date TEXT DEFAULT '',
      has_notification INTEGER DEFAULT 0,
      notification_no TEXT DEFAULT '',
      notification_date TEXT DEFAULT '',
      ifns_code TEXT DEFAULT '',
      application_date TEXT DEFAULT '',
      application_status TEXT DEFAULT '',
      ndfl_before_offset REAL DEFAULT 0,
      patent_advances REAL DEFAULT 0,
      patent_offset_used REAL DEFAULT 0,
      patent_advance_balance REAL DEFAULT 0,
      additional_offset_potential REAL DEFAULT 0,
      ndfl_withheld REAL DEFAULT 0,
      discrepancy_amount REAL DEFAULT 0,
      priority_label TEXT DEFAULT '',
      recommended_action TEXT DEFAULT '',
      responsible_person TEXT DEFAULT '',
      manual_status TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      excluded_region_change INTEGER DEFAULT 0,
      source_file TEXT DEFAULT '',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(tax_year, norm_name)
    );
    CREATE INDEX IF NOT EXISTS idx_patent_ndfl_year ON patent_ndfl_records(tax_year);
    CREATE INDEX IF NOT EXISTS idx_patent_ndfl_notif ON patent_ndfl_records(has_notification);

    CREATE TABLE IF NOT EXISTS patent_ndfl_monthly (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tax_year INTEGER NOT NULL DEFAULT 2026,
      norm_name TEXT NOT NULL,
      month_num INTEGER NOT NULL,
      patent_paid REAL DEFAULT 0,
      ndfl_calc REAL DEFAULT 0,
      offset_used REAL DEFAULT 0,
      ndfl_withheld REAL DEFAULT 0,
      UNIQUE(tax_year, norm_name, month_num)
    );

    CREATE TABLE IF NOT EXISTS patent_ndfl_discrepancies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tax_year INTEGER NOT NULL DEFAULT 2026,
      tabel_no TEXT DEFAULT '',
      full_name TEXT DEFAULT '',
      period_date TEXT DEFAULT '',
      source_doc TEXT DEFAULT '',
      amount_outside_payroll REAL DEFAULT 0,
      offset_amount REAL DEFAULT 0,
      unexplained_amount REAL DEFAULT 0,
      action_note TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS patent_receipt_files (
      id TEXT PRIMARY KEY,
      tax_year INTEGER NOT NULL DEFAULT 2026,
      norm_name TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/pdf',
      file_path TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      op_date TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      comment TEXT NOT NULL DEFAULT '',
      doc_number TEXT NOT NULL DEFAULT '',
      onec_ref_key TEXT NOT NULL DEFAULT '',
      attached_in_1c INTEGER NOT NULL DEFAULT 0,
      attach_1c_note TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_patent_receipt_files_norm ON patent_receipt_files(tax_year, norm_name);

    CREATE TABLE IF NOT EXISTS patent_next_year_queue (
      id TEXT PRIMARY KEY,
      target_year INTEGER NOT NULL DEFAULT 2027,
      source_year INTEGER NOT NULL DEFAULT 2026,
      norm_name TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL DEFAULT '',
      inn TEXT NOT NULL DEFAULT '',
      op_date TEXT NOT NULL DEFAULT '',
      original_amount REAL NOT NULL DEFAULT 0,
      current_year_amount REAL NOT NULL DEFAULT 0,
      deferred_amount REAL NOT NULL DEFAULT 0,
      period_status TEXT NOT NULL DEFAULT 'next_year_only',
      comment_next_year TEXT NOT NULL DEFAULT '',
      kbk TEXT NOT NULL DEFAULT '',
      recipient_inn TEXT NOT NULL DEFAULT '',
      oktmo TEXT NOT NULL DEFAULT '',
      receipt_file_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_2027_ifns',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_patent_next_year_queue_yr ON patent_next_year_queue(target_year, norm_name);

    CREATE TABLE IF NOT EXISTS patent_receipt_batches (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL DEFAULT '',
      file_sha256 TEXT NOT NULL DEFAULT '',
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      tax_year INTEGER NOT NULL DEFAULT 2026,
      total_receipts INTEGER NOT NULL DEFAULT 0,
      sent_to_1c_count INTEGER NOT NULL DEFAULT 0,
      deferred_next_year_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      uploaded_by TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_patent_receipt_batches_sha ON patent_receipt_batches(file_sha256);

    CREATE TABLE IF NOT EXISTS patent_receipt_registry (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL DEFAULT '',
      batch_file_name TEXT NOT NULL DEFAULT '',
      page_number INTEGER NOT NULL DEFAULT 1,
      receipt_fingerprint TEXT UNIQUE NOT NULL,
      source_year INTEGER NOT NULL DEFAULT 2026,
      target_year INTEGER NOT NULL DEFAULT 2026,
      full_name TEXT NOT NULL DEFAULT '',
      norm_name TEXT NOT NULL DEFAULT '',
      tabel_no TEXT NOT NULL DEFAULT '',
      employee_matched INTEGER NOT NULL DEFAULT 0,
      matched_in_1c INTEGER NOT NULL DEFAULT 0,
      matched_name_1c TEXT NOT NULL DEFAULT '',
      receipt_inn TEXT NOT NULL DEFAULT '',
      employee_inn_1c TEXT NOT NULL DEFAULT '',
      inn_status TEXT NOT NULL DEFAULT 'missing',
      op_date TEXT NOT NULL DEFAULT '',
      original_amount REAL NOT NULL DEFAULT 0,
      amount_current_year REAL NOT NULL DEFAULT 0,
      amount_next_year REAL NOT NULL DEFAULT 0,
      period_status TEXT NOT NULL DEFAULT 'current_year',
      comment_current_year TEXT NOT NULL DEFAULT '',
      comment_next_year TEXT NOT NULL DEFAULT '',
      kbk TEXT NOT NULL DEFAULT '',
      recipient_inn TEXT NOT NULL DEFAULT '',
      oktmo TEXT NOT NULL DEFAULT '',
      requisites_ok INTEGER NOT NULL DEFAULT 1,
      requisites_issues TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'ready',
      onec_doc_number TEXT NOT NULL DEFAULT '',
      onec_ref_key TEXT NOT NULL DEFAULT '',
      onec_posted INTEGER NOT NULL DEFAULT 0,
      onec_attached INTEGER NOT NULL DEFAULT 0,
      onec_push_message TEXT NOT NULL DEFAULT '',
      onec_pushed_at TEXT DEFAULT '',
      next_year_doc_number TEXT NOT NULL DEFAULT '',
      next_year_ref_key TEXT NOT NULL DEFAULT '',
      next_year_posted INTEGER NOT NULL DEFAULT 0,
      next_year_pushed_at TEXT DEFAULT '',
      receipt_file_id TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_patent_receipt_reg_status ON patent_receipt_registry(status);
    CREATE INDEX IF NOT EXISTS idx_patent_receipt_reg_batch ON patent_receipt_registry(batch_id);
  `);
  try {
    db.exec('ALTER TABLE patent_ndfl_records ADD COLUMN excluded_region_change INTEGER DEFAULT 0');
  } catch { }
  try {
    db.exec("ALTER TABLE patent_ndfl_records ADD COLUMN receipts_json TEXT DEFAULT '[]'");
  } catch { }
  try {
    db.exec("ALTER TABLE patent_ndfl_records ADD COLUMN inn TEXT DEFAULT ''");
  } catch { }
  // Clean up any duplicate Latin-suffixed OData rows created before stripTrailingLatin()
  try {
    db.exec("DELETE FROM patent_ndfl_records WHERE source_file = '1C:Fresh OData' AND patent_advances = 0 AND ndfl_before_offset = 0");
  } catch { }
}

function normName(s: any): string {
  return String(s || '')
    .trim()
    .toUpperCase()
    .replace(/Ё/g, 'Е')
    .replace(/\s+/g, ' ');
}

function toNum(v: any): number {
  if (typeof v === 'number' && !Number.isNaN(v)) return v;
  const s = String(v ?? '')
    .replace(/\s+/g, '')
    .replace(/₽|руб\.?/gi, '')
    .replace(',', '.')
    .trim();
  const n = parseFloat(s);
  return Number.isNaN(n) ? 0 : n;
}

function toBoolActive(v: any, exitDate = ''): number {
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v ?? '').trim().toLowerCase();
  if (['true', 'да', 'yes', '1', 'работает', 'mevcut', 'aktif'].includes(s)) return 1;
  if (['false', 'нет', 'no', '0', 'уволен', 'çıkış', 'cikis'].includes(s)) return 0;
  if (exitDate && exitDate.trim().length >= 8) return 0;
  return 1;
}

function findCol(headers: string[], patterns: RegExp[]): number {
  for (const pat of patterns) {
    const idx = headers.findIndex((h) => pat.test(h));
    if (idx >= 0) return idx;
  }
  return -1;
}

export function upsertPatentNdflRecord(db: DbLike, rec: PatentNdflRecord): void {
  ensurePatentNdflTables(db);
  const nn = normName(rec.full_name);
  if (!nn) return;

  const advances = Math.max(0, Number(rec.patent_advances || 0));
  const used = Math.max(0, Number(rec.patent_offset_used || 0));
  const ndfl = Math.max(0, Number(rec.ndfl_before_offset || 0));
  const balance = rec.patent_advance_balance > 0 ? rec.patent_advance_balance : Math.max(0, advances - used);
  const maxOffset = Math.min(advances, ndfl > 0 ? ndfl : advances);
  const potential =
    rec.additional_offset_potential > 0
      ? rec.additional_offset_potential
      : Math.max(0, Math.min(balance, Math.max(0, ndfl - used, maxOffset - used)));
  const hasNotif = rec.has_notification || (rec.notification_no && rec.notification_no.trim().length > 0) ? 1 : 0;

  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

  db.prepare(`
    INSERT INTO patent_ndfl_records (
      tax_year, org_name, tabel_no, full_name, norm_name, citizenship, is_active,
      site_name, region, hire_date, exit_date,
      has_notification, notification_no, notification_date, ifns_code,
      application_date, application_status,
      ndfl_before_offset, patent_advances, patent_offset_used, patent_advance_balance,
      additional_offset_potential, ndfl_withheld, discrepancy_amount,
      priority_label, recommended_action, responsible_person, manual_status, notes, source_file, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tax_year, norm_name) DO UPDATE SET
      org_name = COALESCE(NULLIF(excluded.org_name, ''), patent_ndfl_records.org_name),
      tabel_no = COALESCE(NULLIF(excluded.tabel_no, ''), patent_ndfl_records.tabel_no),
      citizenship = COALESCE(NULLIF(excluded.citizenship, ''), patent_ndfl_records.citizenship),
      is_active = excluded.is_active,
      site_name = COALESCE(NULLIF(excluded.site_name, ''), patent_ndfl_records.site_name),
      region = COALESCE(NULLIF(excluded.region, ''), patent_ndfl_records.region),
      hire_date = COALESCE(NULLIF(excluded.hire_date, ''), patent_ndfl_records.hire_date),
      exit_date = COALESCE(NULLIF(excluded.exit_date, ''), patent_ndfl_records.exit_date),
      has_notification = MAX(patent_ndfl_records.has_notification, excluded.has_notification),
      notification_no = COALESCE(NULLIF(excluded.notification_no, ''), patent_ndfl_records.notification_no),
      notification_date = COALESCE(NULLIF(excluded.notification_date, ''), patent_ndfl_records.notification_date),
      ifns_code = COALESCE(NULLIF(excluded.ifns_code, ''), patent_ndfl_records.ifns_code),
      application_date = COALESCE(NULLIF(excluded.application_date, ''), patent_ndfl_records.application_date),
      application_status = COALESCE(NULLIF(excluded.application_status, ''), patent_ndfl_records.application_status),
      ndfl_before_offset = CASE WHEN excluded.ndfl_before_offset > 0 THEN excluded.ndfl_before_offset ELSE patent_ndfl_records.ndfl_before_offset END,
      patent_advances = CASE WHEN excluded.patent_advances > 0 THEN excluded.patent_advances ELSE patent_ndfl_records.patent_advances END,
      patent_offset_used = CASE WHEN excluded.patent_offset_used > 0 THEN excluded.patent_offset_used ELSE patent_ndfl_records.patent_offset_used END,
      patent_advance_balance = CASE WHEN excluded.patent_advance_balance > 0 THEN excluded.patent_advance_balance ELSE patent_ndfl_records.patent_advance_balance END,
      additional_offset_potential = CASE WHEN excluded.additional_offset_potential > 0 THEN excluded.additional_offset_potential ELSE patent_ndfl_records.additional_offset_potential END,
      ndfl_withheld = CASE WHEN excluded.ndfl_withheld > 0 THEN excluded.ndfl_withheld ELSE patent_ndfl_records.ndfl_withheld END,
      discrepancy_amount = CASE WHEN excluded.discrepancy_amount > 0 THEN excluded.discrepancy_amount ELSE patent_ndfl_records.discrepancy_amount END,
      priority_label = COALESCE(NULLIF(excluded.priority_label, ''), patent_ndfl_records.priority_label),
      recommended_action = COALESCE(NULLIF(excluded.recommended_action, ''), patent_ndfl_records.recommended_action),
      source_file = COALESCE(NULLIF(excluded.source_file, ''), patent_ndfl_records.source_file),
      updated_at = excluded.updated_at
  `).run(
    rec.tax_year || 2026,
    rec.org_name || '',
    rec.tabel_no || '',
    rec.full_name.trim(),
    nn,
    rec.citizenship || '',
    rec.is_active ? 1 : 0,
    rec.site_name || '',
    rec.region || '',
    rec.hire_date || '',
    rec.exit_date || '',
    hasNotif,
    rec.notification_no || '',
    rec.notification_date || '',
    rec.ifns_code || '',
    rec.application_date || '',
    rec.application_status || '',
    ndfl,
    advances,
    used,
    balance,
    potential,
    Math.max(0, Number(rec.ndfl_withheld || 0)),
    Math.max(0, Number(rec.discrepancy_amount || 0)),
    rec.priority_label || '',
    rec.recommended_action || '',
    rec.responsible_person || '',
    rec.manual_status || '',
    rec.notes || '',
    rec.source_file || '',
    nowStr
  );
}

export function importPatentNdflWorkbook(
  db: DbLike,
  buffer: Buffer,
  fileName: string,
  taxYear = 2026,
  defaultOrg = ''
): { importedRecords: number; importedDiscrepancies: number; detectedSheet: string } {
  ensurePatentNdflTables(db);
  const wb = XLSX.read(buffer, { type: 'buffer' });

  // Build quick lookup from Pondera personnel table to enrich site_name / region / citizenship
  const siteByNorm = new Map<string, { site: string; region: string; uyruk: string }>();
  try {
    const pRows = db
      .prepare('SELECT sicil_no, ad_soyad, tam_adi_kiril, proje_adi, region, uyruk FROM personnel')
      .all() as any[];
    for (const p of pRows) {
      const info = {
        site: String(p.proje_adi || '').trim(),
        region: String(p.region || '').trim(),
        uyruk: String(p.uyruk || '').trim(),
      };
      if (p.tam_adi_kiril) siteByNorm.set(normName(p.tam_adi_kiril), info);
      if (p.ad_soyad) siteByNorm.set(normName(p.ad_soyad), info);
      if (p.sicil_no) siteByNorm.set(String(p.sicil_no).trim(), info);
    }
  } catch { }

  let importedRecords = 0;
  let importedDiscrepancies = 0;
  let detectedSheet = '';

  // Prioritize master sheets if multi-sheet MES workbook, otherwise scan first matching sheet
  const preferredOrder = ['Все 710', 'Все 193', 'Срочно — работают 72', 'Движения расхождений'];
  const sheetNames = [
    ...preferredOrder.filter((s) => wb.SheetNames.includes(s)),
    ...wb.SheetNames.filter((s) => !preferredOrder.includes(s)),
  ];

  let mainImported = false;

  for (const sn of sheetNames) {
    const ws = wb.Sheets[sn];
    if (!ws) continue;
    const matrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
    if (matrix.length < 2) continue;

    // Find header row in first 5 rows
    let headerIdx = -1;
    let headers: string[] = [];
    for (let r = 0; r < Math.min(5, matrix.length); r++) {
      const rowStrs = (matrix[r] || []).map((c) => String(c || '').trim());
      if (rowStrs.some((h) => /фио|сотрудник|ad soyad|табельн/i.test(h))) {
        headerIdx = r;
        headers = rowStrs;
        break;
      }
    }
    if (headerIdx < 0) continue;

    // Check if this is the Discrepancies sheet ('Движения расхождений')
    if (/движения расхождений|расхожден/i.test(sn) && headers.some((h) => /погашение вне ведомост|источник/i.test(h))) {
      const iFio = findCol(headers, [/фио/i, /сотрудник/i]);
      const iTab = findCol(headers, [/табельн/i, /sicil/i]);
      const iDate = findCol(headers, [/дата/i]);
      const iSrc = findCol(headers, [/источник/i]);
      const iOut = findCol(headers, [/погашение вне/i]);
      const iOff = findCol(headers, [/зачёт аванс|зачет аванс/i]);
      const iUnexp = findCol(headers, [/не объяснено/i]);
      const iAct = findCol(headers, [/действие/i]);

      db.prepare('DELETE FROM patent_ndfl_discrepancies WHERE tax_year = ?').run(taxYear);
      const ins = db.prepare(`
        INSERT INTO patent_ndfl_discrepancies (
          tax_year, tabel_no, full_name, period_date, source_doc,
          amount_outside_payroll, offset_amount, unexplained_amount, action_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (let r = headerIdx + 1; r < matrix.length; r++) {
        const row = matrix[r] || [];
        const fio = String(row[iFio] || '').trim();
        if (!fio) continue;
        ins.run(
          taxYear,
          iTab >= 0 ? String(row[iTab] || '').trim() : '',
          fio,
          iDate >= 0 ? String(row[iDate] || '').trim() : '',
          iSrc >= 0 ? String(row[iSrc] || '').trim() : '',
          iOut >= 0 ? toNum(row[iOut]) : 0,
          iOff >= 0 ? toNum(row[iOff]) : 0,
          iUnexp >= 0 ? toNum(row[iUnexp]) : 0,
          iAct >= 0 ? String(row[iAct] || '').trim() : ''
        );
        importedDiscrepancies++;
      }
      continue;
    }

    // Only import the primary employee sheet per workbook (avoid double-importing sub-tabs like 'Остатки — 528' after 'Все 710')
    if (mainImported) continue;

    const iFio = findCol(headers, [/^фио/i, /сотрудник/i, /ad soyad/i, /kiril/i]);
    if (iFio < 0) continue;

    const iTab = findCol(headers, [/табельн/i, /sicil/i, /^код$/i]);
    const iCit = findCol(headers, [/гражданств/i, /uyruk/i]);
    const iAct = findCol(headers, [/работает/i, /genel durum/i, /статус/i]);
    const iSite = findCol(headers, [/шанти|proje|объект|подразделен|santiye/i]);
    const iReg = findCol(headers, [/регион|region|bölge/i]);
    const iHire = findCol(headers, [/приём|прием|işe giriş/i]);
    const iExit = findCol(headers, [/увольнен|çıkış/i]);
    const iNotifNo = findCol(headers, [/уведомление.*номер|номер уведомл/i]);
    const iNotifDt = findCol(headers, [/уведомление.*дата|дата уведомл/i]);
    const iIfns = findCol(headers, [/код ифнс|ифнс/i]);
    const iAppDt = findCol(headers, [/последнее заявление|дата заявлен/i]);
    const iAppSt = findCol(headers, [/статус заявления/i]);
    const iNdflBefore = findCol(headers, [/ндфл до зач|исчислен.*ндфл|2ндфл|^ндфл$/i]);
    const iAdv = findCol(headers, [/авансы зарегистр|авансы патент|оплата патент|patent.*öde/i]);
    const iUsed = findCol(headers, [/авансы зачтен|зачтено|mahsup edil/i]);
    const iBal = findCol(headers, [/остаток аванс|kalan avans/i]);
    const iPot = findCol(headers, [/возможный доп|потенциал|kalan zachot|fark/i]);
    const iWithheld = findCol(headers, [/ндфл удержан|удержано ндфл/i]);
    const iPrio = findCol(headers, [/приоритет/i]);
    const iRecAct = findCol(headers, [/действие бухгалт/i]);

    db.exec('BEGIN');
    try {
      for (let r = headerIdx + 1; r < matrix.length; r++) {
        const row = matrix[r] || [];
        const fullName = String(row[iFio] || '').trim();
        if (!fullName || /^итого|^всего|^toplam/i.test(fullName)) continue;

        const tabelNo = iTab >= 0 ? String(row[iTab] || '').trim() : '';
        const notifNo = iNotifNo >= 0 ? String(row[iNotifNo] || '').trim() : '';
        const exitDt = iExit >= 0 ? String(row[iExit] || '').trim() : '';
        const enriched = siteByNorm.get(normName(fullName)) || (tabelNo ? siteByNorm.get(tabelNo.split(';')[0].trim()) : undefined);

        const rec: PatentNdflRecord = {
          tax_year: taxYear,
          org_name: defaultOrg || (/мэс/i.test(fileName) ? 'ООО «Монтажэнергострой»' : 'Pondera'),
          tabel_no: tabelNo,
          full_name: fullName,
          citizenship: (iCit >= 0 ? String(row[iCit] || '').trim() : '') || enriched?.uyruk || '',
          is_active: iAct >= 0 ? toBoolActive(row[iAct], exitDt) : exitDt ? 0 : 1,
          site_name: (iSite >= 0 ? String(row[iSite] || '').trim() : '') || enriched?.site || '',
          region: (iReg >= 0 ? String(row[iReg] || '').trim() : '') || enriched?.region || '',
          hire_date: iHire >= 0 ? String(row[iHire] || '').trim() : '',
          exit_date: exitDt,
          has_notification: notifNo ? 1 : 0,
          notification_no: notifNo,
          notification_date: iNotifDt >= 0 ? String(row[iNotifDt] || '').trim() : '',
          ifns_code: iIfns >= 0 ? String(row[iIfns] || '').trim() : '',
          application_date: iAppDt >= 0 ? String(row[iAppDt] || '').trim() : '',
          application_status: iAppSt >= 0 ? String(row[iAppSt] || '').trim() : '',
          ndfl_before_offset: iNdflBefore >= 0 ? toNum(row[iNdflBefore]) : 0,
          patent_advances: iAdv >= 0 ? toNum(row[iAdv]) : 0,
          patent_offset_used: iUsed >= 0 ? toNum(row[iUsed]) : 0,
          patent_advance_balance: iBal >= 0 ? toNum(row[iBal]) : 0,
          additional_offset_potential: iPot >= 0 ? toNum(row[iPot]) : 0,
          ndfl_withheld: iWithheld >= 0 ? toNum(row[iWithheld]) : 0,
          discrepancy_amount: 0,
          priority_label: iPrio >= 0 ? String(row[iPrio] || '').trim() : '',
          recommended_action: iRecAct >= 0 ? String(row[iRecAct] || '').trim() : '',
          responsible_person: '',
          manual_status: '',
          notes: '',
          source_file: fileName,
        };
        upsertPatentNdflRecord(db, rec);
        importedRecords++;
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch { }
      throw err;
    }
    mainImported = true;
    detectedSheet = sn;
  }

  return { importedRecords, importedDiscrepancies, detectedSheet };
}

export function getPatentODataConfig(db: DbLike): PatentODataConfig {
  db.exec(`CREATE TABLE IF NOT EXISTS system_info (key TEXT PRIMARY KEY, value TEXT);`);
  const row = db.prepare("SELECT value FROM system_info WHERE key = 'patent_ndfl_odata_json'").get() as { value?: string } | undefined;
  const def: PatentODataConfig = {
    odataUrl: '',
    username: '',
    password: '',
    orgFilter: '',
    taxYear: 2026,
    lastSyncAt: '',
    lastSyncMessage: '',
  };
  if (!row?.value) return def;
  try {
    return { ...def, ...JSON.parse(row.value) };
  } catch {
    return def;
  }
}

export function savePatentODataConfig(db: DbLike, incoming: Partial<PatentODataConfig>): PatentODataConfig {
  const cur = getPatentODataConfig(db);
  const nextPass =
    incoming.password !== undefined && incoming.password !== '' && incoming.password !== '••••••••'
      ? String(incoming.password)
      : cur.password;
  const merged: PatentODataConfig = {
    odataUrl: String(incoming.odataUrl ?? cur.odataUrl).trim().replace(/\/+$/, ''),
    username: String(incoming.username ?? cur.username).trim(),
    password: nextPass,
    orgFilter: String(incoming.orgFilter ?? cur.orgFilter).trim(),
    taxYear: Number(incoming.taxYear ?? cur.taxYear) || 2026,
    lastSyncAt: String(incoming.lastSyncAt ?? cur.lastSyncAt),
    lastSyncMessage: String(incoming.lastSyncMessage ?? cur.lastSyncMessage),
  };
  db.exec(`CREATE TABLE IF NOT EXISTS system_info (key TEXT PRIMARY KEY, value TEXT);`);
  db.prepare(
    `INSERT INTO system_info (key, value) VALUES ('patent_ndfl_odata_json', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(JSON.stringify(merged));
  return merged;
}

export function encodeWindows1251(str: string): Buffer {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code >= 0x0410 && code <= 0x044f) {
      bytes.push(code - 0x0410 + 0xc0);
    } else if (code === 0x0401) {
      bytes.push(0xa8); // Ё
    } else if (code === 0x0451) {
      bytes.push(0xb8); // ё
    } else if (code === 0x2116) {
      bytes.push(0xb9); // №
    } else if (code === 0x00ab) {
      bytes.push(0xab); // «
    } else if (code === 0x00bb) {
      bytes.push(0xbb); // »
    } else if (code === 0x2013 || code === 0x2014) {
      bytes.push(0x2d); // -
    } else {
      bytes.push(0x3f); // ?
    }
  }
  return Buffer.from(bytes);
}

function xmlEsc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function toRuDateDot(raw: string): string {
  const s = String(raw || '').trim();
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(s)) return s;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  return s;
}

export function buildFnsKnd1110055Xml(
  db: DbLike,
  params: {
    taxYear: number;
    kodNO: string;
    appNo: string;
    orgName: string;
    innUl: string;
    kpp: string;
    signerInn: string;
    signerFam: string;
    signerNam: string;
    recordIds?: number[];
  }
): { fileName: string; buffer: Buffer; includedCount: number; skippedMissingInn: number } {
  ensurePatentNdflTables(db);
  const allRows = db
    .prepare('SELECT * FROM patent_ndfl_records WHERE tax_year = ? AND has_notification = 0 AND COALESCE(excluded_region_change, 0) = 0')
    .all(params.taxYear) as any[];

  const targetRows =
    Array.isArray(params.recordIds) && params.recordIds.length > 0
      ? allRows.filter((r) => params.recordIds!.includes(Number(r.id)))
      : allRows;

  // Build personnel lookup for INN, Birth Date, Passport No, Issue Date, Issued By
  const personMap = new Map<
    string,
    { inn: string; bdate: string; passNo: string; passDate: string; passBy: string }
  >();
  try {
    const pRows = db
      .prepare(
        `SELECT p.sicil_no, p.ad_soyad, p.tam_adi_kiril, p.dogum_tarihi, p.pasaport_no, p.inn_no, p.all_data_json,
                v.verified_inn
         FROM personnel p
         LEFT JOIN inn_snils_verifications v ON TRIM(v.sicil_no) = TRIM(p.sicil_no)`
      )
      .all() as any[];
    for (const p of pRows) {
      let passDate = '';
      let passBy = '';
      if (p.all_data_json) {
        try {
          const parsed = JSON.parse(p.all_data_json);
          passDate = String(
            parsed['Pasaport Düzenleme Tarihi'] || parsed['Pasaport Veriliş Tarihi'] || ''
          ).trim();
          passBy = String(parsed['Pasaport Veren Makam'] || '').trim();
        } catch { }
      }
      const info = {
        inn: String(p.verified_inn || p.inn_no || '').replace(/\D/g, ''),
        bdate: toRuDateDot(String(p.dogum_tarihi || '')),
        passNo: String(p.pasaport_no || '').trim(),
        passDate: toRuDateDot(passDate),
        passBy,
      };
      if (p.tam_adi_kiril) personMap.set(normName(p.tam_adi_kiril), info);
      if (p.ad_soyad) personMap.set(normName(p.ad_soyad), info);
      if (p.sicil_no) personMap.set(String(p.sicil_no).trim(), info);
    }
  } catch { }

  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = String(now.getFullYear());
  const dateDot = `${dd}.${mm}.${yyyy}`;
  const dateCompact = `${yyyy}${mm}${dd}`;
  const uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

  const kodNO = (params.kodNO || '4707').trim();
  const innUl = (params.innUl || '7702424557').trim();
  const kpp = (params.kpp || '470745001').trim();
  const idFile = `SR_ZPRUMNAL_${kodNO}_${kodNO}_${innUl}${kpp}_${dateCompact}_${uuid}`;

  const personXmlNodes: string[] = [];
  let skippedMissingInn = 0;

  for (const r of targetRows) {
    const info =
      personMap.get(normName(r.full_name)) ||
      (r.tabel_no ? personMap.get(String(r.tabel_no).split(';')[0].trim()) : undefined);
    const inn = info?.inn || '';
    const parts = String(r.full_name || '')
      .trim()
      .split(/\s+/);
    const fam = parts[0] || '';
    const nam = parts[1] || '';
    const otch = parts.slice(2).join(' ');
    if (!fam || !nam) continue;
    if (!inn) skippedMissingInn++;

    const innAttr = inn ? ` ИННФЛ="${xmlEsc(inn)}"` : '';
    const bdateAttr = info?.bdate ? ` ДатаРожд="${xmlEsc(info.bdate)}"` : '';
    const otchAttr = otch ? ` Отчество="${xmlEsc(otch)}"` : '';
    const docAttrs = [
      'КодВидДок="10"',
      info?.passNo ? `СерНомДок=" ${xmlEsc(info.passNo)}"` : 'СерНомДок=""',
      info?.passDate ? `ДатаДок="${xmlEsc(info.passDate)}"` : '',
      info?.passBy ? `ВыдДок="${xmlEsc(info.passBy)}"` : '',
    ]
      .filter(Boolean)
      .join(' ');

    personXmlNodes.push(
      `\t\t\t\t<СвНПФЛ${innAttr}${bdateAttr}>\r\n` +
      `\t\t\t\t\t<ФИО Фамилия="${xmlEsc(fam)}" Имя="${xmlEsc(nam)}"${otchAttr}/>\r\n` +
      `\t\t\t\t\t<УдЛичнФЛ ${docAttrs}/>\r\n` +
      `\t\t\t\t</СвНПФЛ>`
    );
  }

  const xml =
    `<?xml version="1.0" encoding="windows-1251"?>\r\n` +
    `<Файл xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ВерсФорм="5.01" ВерсПрог="Pondera HR" ИдФайл="${xmlEsc(idFile)}">\r\n` +
    `\t<Документ КНД="1110055" ДатаДок="${dateDot}" НомЗаяв="${xmlEsc(params.appNo || '1')}" КодНО="${xmlEsc(kodNO)}">\r\n` +
    `\t\t<СвНП>\r\n` +
    `\t\t\t<НПЮЛ НаимОрг="${xmlEsc(params.orgName)}" ИННЮЛ="${xmlEsc(innUl)}" КПП="${xmlEsc(kpp)}"/>\r\n` +
    `\t\t</СвНП>\r\n` +
    `\t\t<Подписант ПрПодп="1" ИННФЛ="${xmlEsc(params.signerInn)}">\r\n` +
    `\t\t\t<ФИО Фамилия="${xmlEsc(params.signerFam)}" Имя="${xmlEsc(params.signerNam)}"/>\r\n` +
    `\t\t</Подписант>\r\n` +
    `\t\t<ЗаявПрвУмНал ГодУмНал="${params.taxYear}">\r\n` +
    `\t\t\t<СвНППртд>\r\n` +
    personXmlNodes.join('\r\n') +
    `\r\n\t\t\t</СвНППртд>\r\n` +
    `\t\t</ЗаявПрвУмНал>\r\n` +
    `\t</Документ>\r\n` +
    `</Файл>\r\n`;

  return {
    fileName: `${idFile}.XML`,
    buffer: encodeWindows1251(xml),
    includedCount: personXmlNodes.length,
    skippedMissingInn,
  };
}

async function fetchODataPaged(
  base: string,
  entityPath: string,
  headers: Record<string, string>,
  maxPages = 25
): Promise<any[]> {
  const all: any[] = [];
  const sep = entityPath.includes('?') ? '&' : '?';
  const encodedPath = encodeURI(entityPath);
  for (let page = 0; page < maxPages; page++) {
    const url = `${base}/${encodedPath}${sep}$top=1000&$skip=${page * 1000}&$format=json`;
    const res = await fetch(url, { headers }).catch(() => null);
    if (!res || !res.ok) break;
    const json: any = await res.json().catch(() => null);
    const rows = Array.isArray(json?.value) ? json.value : [];
    all.push(...rows);
    if (rows.length < 1000) break;
  }
  return all;
}

function parseCoveredMonthsFromComment(
  comment: string,
  opDateStr: string,
  amount: number,
  taxYear: number,
  monthlyRate = 8000,
  nextAvailableMonth = 1
): number[] {
  const c = String(comment || '').toLowerCase().replace(/ё/g, 'е').trim();
  // Cyrillic-safe month patterns (NOTE: JS \b does NOT work on Cyrillic!)
  const ruMonths: Array<{ re: RegExp; num: number }> = [
    { re: /январ|янв(?![а-я])/, num: 1 },
    { re: /феврал|фев(?![а-я])/, num: 2 },
    { re: /март|мар(?![а-я])/, num: 3 },
    { re: /апрел|апр(?![а-я])/, num: 4 },
    { re: /май|мая|мае/, num: 5 },
    { re: /июн/, num: 6 },
    { re: /июл/, num: 7 },
    { re: /август|авг(?![а-я])/, num: 8 },
    { re: /сентябр|сент|сен(?![а-я])/, num: 9 },
    { re: /октябр|окт(?![а-я])/, num: 10 },
    { re: /ноябр|нояб|ноя(?![а-я])/, num: 11 },
    { re: /декабр|дек(?![а-я])/, num: 12 },
  ];

  // 1. Explicit Russian month names in comment (e.g. "январь-февраль-март", "апр-май-июнь", "авг-сент-окт")
  const found: Array<{ idx: number; num: number }> = [];
  for (const rm of ruMonths) {
    const m = rm.re.exec(c);
    if (m) found.push({ idx: m.index, num: rm.num });
  }
  found.sort((a, b) => a.idx - b.idx);
  if (found.length >= 2) {
    // Handle dash range like "май-июль" (2 endpoints separated by -)
    if (found.length === 2 && found[1].num > found[0].num && /[-–—]/.test(c.slice(found[0].idx, found[1].idx + 4))) {
      const range: number[] = [];
      for (let m = found[0].num; m <= found[1].num; m++) range.push(m);
      return range;
    }
    return Array.from(new Set(found.map((f) => f.num))).sort((a, b) => a - b);
  }
  if (found.length === 1) {
    return [found[0].num];
  }

  // 2. Power BI 1aylik Regional Rate math: AySayisi = round(amount / monthlyRate)
  const dm = /^(\d{4})-(\d{2})/.exec(String(opDateStr || ''));
  let startMonth = Math.max(1, Math.min(12, nextAvailableMonth));
  if (dm) {
    const y = parseInt(dm[1], 10);
    const mo = parseInt(dm[2], 10);
    if (y < taxYear) startMonth = 1; // Paid in Dec of previous year for Jan+ of taxYear
    else if (y > taxYear) startMonth = 12;
    else startMonth = Math.max(mo >= 1 && mo <= 12 ? mo : 1, nextAvailableMonth <= 12 ? nextAvailableMonth : 1);
  }

  const nMesMatch = /за\s*(\d{1,2})\s*мес/.exec(c);
  if (nMesMatch) {
    const cnt = Math.min(12, Math.max(1, parseInt(nMesMatch[1], 10)));
    const out: number[] = [];
    for (let i = 0; i < cnt && startMonth + i <= 12; i++) out.push(startMonth + i);
    return out;
  }

  const rate = monthlyRate > 0 ? monthlyRate : 8000;
  const estMonths = Math.max(1, Math.min(12, Math.round(amount / rate)));
  if (estMonths >= 2 && Math.abs(amount - estMonths * rate) <= rate * 0.35) {
    const out: number[] = [];
    for (let i = 0; i < estMonths && startMonth + i <= 12; i++) out.push(startMonth + i);
    return out;
  }

  return [startMonth];
}

function stripTrailingLatin(name: string): string {
  // 1C:ZUP Catalog_Сотрудники.Description often appends Latin transliteration: "Абаев Азат Azat Abaev"
  const s = String(name || '').trim();
  if (/[А-ЯЁа-яё]/.test(s)) {
    return s.replace(/\s+[A-Za-z][A-Za-z0-9\s.'-]*$/, '').trim();
  }
  return s;
}

export async function discoverODataNdflEntities(
  db: DbLike,
  opts?: { entity?: string; filter?: string; pattern?: string }
): Promise<{
  success: boolean;
  entities: string[];
  samples: Record<string, any>;
  status?: number;
  message?: string;
}> {
  const cfg = getPatentODataConfig(db);
  if (!cfg.odataUrl || !cfg.username || !cfg.password) {
    return { success: false, entities: [], samples: {}, message: 'OData ayarları eksik.' };
  }
  const auth = 'Basic ' + Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');
  const headers = { Authorization: auth, Accept: 'application/json' };
  const base = cfg.odataUrl.replace(/\/+$/, '');

  if (opts?.entity) {
    const flt = opts.filter ? `&$filter=${encodeURIComponent(opts.filter)}` : '';
    const url = `${base}/${encodeURIComponent(opts.entity)}?$top=5${flt}&$format=json`;
    const r = await fetch(url, { headers });
    const txt = await r.text().catch(() => '');
    let parsed: any = null;
    try {
      parsed = JSON.parse(txt);
    } catch { }
    return {
      success: r.ok,
      status: r.status,
      entities: [opts.entity],
      samples: { [opts.entity]: parsed?.value ?? txt.slice(0, 800) },
      message: r.ok ? undefined : `HTTP ${r.status}`,
    };
  }

  const svcRes = await fetch(`${base}/?$format=json`, { headers });
  if (!svcRes.ok) {
    return { success: false, entities: [], samples: {}, message: `HTTP ${svcRes.status}` };
  }
  const svcJson: any = await svcRes.json().catch(() => ({}));
  const allNames: string[] = (svcJson?.value || []).map((v: any) => String(v?.name || v?.url || ''));
  const rx = opts?.pattern ? new RegExp(opts.pattern, 'i') : /НДФЛ|Аванс|Патент|Уведомлени/i;
  const matching = allNames.filter((n) => rx.test(n));
  const samples: Record<string, string[]> = {};
  for (const ent of matching.slice(0, 18)) {
    try {
      const r = await fetch(`${base}/${encodeURIComponent(ent)}?$top=1&$format=json`, { headers });
      if (r.ok) {
        const j: any = await r.json().catch(() => ({}));
        const row = Array.isArray(j?.value) && j.value.length > 0 ? j.value[0] : null;
        samples[ent] = row ? Object.keys(row) : ['(empty)'];
      }
    } catch { }
  }
  return { success: true, entities: matching, samples };
}

export async function syncPatentNdflFromOData(db: DbLike): Promise<{ success: boolean; synced: number; message: string }> {
  const cfg = getPatentODataConfig(db);
  if (!cfg.odataUrl || !cfg.username || !cfg.password) {
    return { success: false, synced: 0, message: '1C ZUP OData URL, kullanıcı adı ve şifre bilgileri eksik.' };
  }
  const auth = 'Basic ' + Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');
  const headers = { Authorization: auth, Accept: 'application/json' };
  const base = cfg.odataUrl.replace(/\/+$/, '');
  const year = cfg.taxYear || 2026;
  const yearStart = `${year}-01-01T00:00:00`;
  const yearEnd = `${year + 1}-01-01T00:00:00`;

  try {
    // 1. Fetch OData service document to verify auth & discover exact 1C:ZUP 3.1 entity names
    const svcRes = await fetch(`${base}/?$format=json`, { headers });
    if (!svcRes.ok) {
      const msg = `1C OData bağlantısı reddedildi (HTTP ${svcRes.status}). URL ve yetkileri kontrol edin.`;
      savePatentODataConfig(db, { lastSyncMessage: msg });
      return { success: false, synced: 0, message: msg };
    }
    const svcJson: any = await svcRes.json().catch(() => ({}));
    const entityNames: string[] = (svcJson?.value || []).map((v: any) => String(v?.name || v?.url || ''));
    const hasEntity = (name: string) => entityNames.includes(name);
    const findEntity = (re: RegExp) => entityNames.find((n) => re.test(n)) || '';

    // 2. Fetch Employees (Catalog_Сотрудники) + Official 12-digit INN (Catalog_ФизическиеЛица)
    const [empRows, fizInnRows] = await Promise.all([
      fetchODataPaged(base, 'Catalog_Сотрудники?$select=Ref_Key,Code,Description,ФизическоеЛицо_Key,ВАрхиве', headers, 35),
      hasEntity('Catalog_ФизическиеЛица')
        ? fetchODataPaged(base, 'Catalog_ФизическиеЛица?$select=Ref_Key,ИНН', headers, 35)
        : Promise.resolve([]),
    ]);
    const innByFiz = new Map<string, string>();
    for (const f of fizInnRows) {
      const fk = String(f.Ref_Key || '').trim();
      const innVal = String(f.ИНН || '').replace(/\D/g, '');
      if (fk && innVal) innByFiz.set(fk, innVal);
    }
    const empByFiz = new Map<string, { code: string; name: string; active: boolean; hireDate: string; exitDate: string; siteName: string }>();
    const fizByEmpRef = new Map<string, string>();
    for (const e of empRows) {
      const fk = String(e.ФизическоеЛицо_Key || '').trim();
      const ref = String(e.Ref_Key || '').trim();
      const code = String(e.Code || '').trim();
      const desc = stripTrailingLatin(String(e.Description || '').trim());
      const active = !Boolean(e.ВАрхиве);
      if (ref && fk) fizByEmpRef.set(ref, fk);
      if (!fk || !desc) continue;
      const prev = empByFiz.get(fk);
      if (!prev || (active && !prev.active)) {
        empByFiz.set(fk, {
          code: prev?.code && prev.code !== code ? `${prev.code}; ${code}` : code,
          name: desc,
          active: active || Boolean(prev?.active),
          hireDate: prev?.hireDate || '',
          exitDate: prev?.exitDate || '',
          siteName: prev?.siteName || '',
        });
      }
    }

    // 2a. Fetch Projects / Work Sites (Catalog_ТерриторииВыполненияРабот + Catalog_ПодразделенияОрганизаций)
    const deptNameByKey = new Map<string, string>();
    for (const catEnt of ['Catalog_ТерриторииВыполненияРабот', 'Catalog_ПодразделенияОрганизаций']) {
      if (!hasEntity(catEnt)) continue;
      const deptRows = await fetchODataPaged(base, `${catEnt}?$select=Ref_Key,Description`, headers, 5);
      for (const d of deptRows) {
        const dk = String(d.Ref_Key || '').trim();
        const dn = String(d.Description || '').trim().replace(/\s+/g, ' ');
        if (dk && dn) deptNameByKey.set(dk, dn);
      }
    }

    // 2b. Fetch Hire, Exit & Project/Site from InformationRegister_ТекущиеКадровыеДанныеСотрудников
    const hrEntity = hasEntity('InformationRegister_ТекущиеКадровыеДанныеСотрудников')
      ? 'InformationRegister_ТекущиеКадровыеДанныеСотрудников'
      : '';
    if (hrEntity) {
      const hrRows = await fetchODataPaged(
        base,
        `${hrEntity}?$select=ФизическоеЛицо_Key,ДатаПриема,ДатаУвольнения,ТекущееПодразделение_Key`,
        headers,
        35
      );
      const hrByFiz = new Map<string, { hireDate: string; exitDate: string; hasActiveEmployment: boolean; siteName: string }>();
      for (const h of hrRows) {
        const fk = String(h.ФизическоеЛицо_Key || '').trim();
        if (!fk) continue;
        const hdRaw = String(h.ДатаПриема || '');
        const edRaw = String(h.ДатаУвольнения || '');
        const hd = hdRaw && !hdRaw.startsWith('0001') ? hdRaw.slice(0, 10) : '';
        const ed = edRaw && !edRaw.startsWith('0001') ? edRaw.slice(0, 10) : '';
        const deptKey = String(h.ТекущееПодразделение_Key || '').trim();
        const deptName = deptKey && !deptKey.startsWith('00000000') ? deptNameByKey.get(deptKey) || '' : '';
        const isRowActive = Boolean(hd) && !ed;
        const prev = hrByFiz.get(fk);
        if (!prev) {
          hrByFiz.set(fk, { hireDate: hd, exitDate: ed, hasActiveEmployment: isRowActive, siteName: deptName });
        } else {
          const nextActive = prev.hasActiveEmployment || isRowActive;
          const nextHire = isRowActive ? hd : hd > prev.hireDate ? hd : prev.hireDate;
          const nextExit = nextActive ? '' : ed > prev.exitDate ? ed : prev.exitDate;
          const nextSite = isRowActive && deptName ? deptName : prev.siteName || deptName;
          hrByFiz.set(fk, { hireDate: nextHire, exitDate: nextExit, hasActiveEmployment: nextActive, siteName: nextSite });
        }
      }
      for (const [fk, hr] of Array.from(hrByFiz.entries())) {
        const emp = empByFiz.get(fk);
        if (emp) {
          if (hr.hireDate) emp.hireDate = hr.hireDate;
          emp.exitDate = hr.hasActiveEmployment ? '' : hr.exitDate;
          emp.active = hr.hasActiveEmployment;
          if (hr.siteName) emp.siteName = hr.siteName;
        }
      }
    }

    type Agg = {
      adv: number;
      used: number;
      ndflCalc: number;
      ndflWithheld: number;
      notifNo: string;
      notifDate: string;
      ifns: string;
      appDate: string;
      appStatus: string;
    };
    const byFiz = new Map<string, Agg>();
    const ensureAgg = (fk: string): Agg => {
      let cur = byFiz.get(fk);
      if (!cur) {
        cur = {
          adv: 0,
          used: 0,
          ndflCalc: 0,
          ndflWithheld: 0,
          notifNo: '',
          notifDate: '',
          ifns: '',
          appDate: '',
          appStatus: '',
        };
        byFiz.set(fk, cur);
      }
      return cur;
    };

    // 3. FNS Notifications (InformationRegister_РеквизитыУведомленияИФНСНаЗачетАвансовыхПлатежей)
    const notifEntity =
      (hasEntity('InformationRegister_РеквизитыУведомленияИФНСНаЗачетАвансовыхПлатежей')
        ? 'InformationRegister_РеквизитыУведомленияИФНСНаЗачетАвансовыхПлатежей'
        : findEntity(/InformationRegister_.*Уведомлени.*Аванс/i)) || '';
    let notifCount = 0;
    if (notifEntity) {
      const nRows = await fetchODataPaged(base, `${notifEntity}?$filter=Год eq ${year}`, headers, 5);
      for (const row of nRows) {
        const fk = String(row.ФизическоеЛицо_Key || '').trim();
        if (!fk) continue;
        const cur = ensureAgg(fk);
        cur.notifNo = String(row.НомерУведомления || row.Номер || cur.notifNo || '').trim();
        const dtRaw = String(row.ДатаУведомления || row.Дата || '');
        if (dtRaw && !dtRaw.startsWith('0001')) cur.notifDate = dtRaw.slice(0, 10);
        cur.ifns = String(row.КодНалоговогоОргана || row.КодИФНС || cur.ifns || '').trim();
        notifCount++;
      }
    }

    // 4. FNS Applications (Document_ЗаявлениеОПодтвержденииПраваНаЗачетАвансовПоНДФЛ + _Сотрудники)
    const appDocEntity = hasEntity('Document_ЗаявлениеОПодтвержденииПраваНаЗачетАвансовПоНДФЛ')
      ? 'Document_ЗаявлениеОПодтвержденииПраваНаЗачетАвансовПоНДФЛ'
      : '';
    const appEmpEntity = hasEntity('Document_ЗаявлениеОПодтвержденииПраваНаЗачетАвансовПоНДФЛ_Сотрудники')
      ? 'Document_ЗаявлениеОПодтвержденииПраваНаЗачетАвансовПоНДФЛ_Сотрудники'
      : '';
    let appCount = 0;
    if (appDocEntity && appEmpEntity) {
      const docs = await fetchODataPaged(
        base,
        `${appDocEntity}?$filter=Date ge datetime'${yearStart}' and Date lt datetime'${yearEnd}'`,
        headers,
        2
      );
      const docDateByRef = new Map<string, string>();
      for (const d of docs) {
        if (d.Ref_Key && !d.DeletionMark) {
          docDateByRef.set(String(d.Ref_Key), String(d.Date || '').slice(0, 10));
        }
      }
      if (docDateByRef.size > 0) {
        const appRows = await fetchODataPaged(base, appEmpEntity, headers, 5);
        for (const r of appRows) {
          const docDt = docDateByRef.get(String(r.Ref_Key || ''));
          if (!docDt) continue;
          const rawEmpKey = String(r.Сотрудник_Key || '').trim();
          const fk =
            String(r.ФизическоеЛицо_Key || '').trim() ||
            (empByFiz.has(rawEmpKey) ? rawEmpKey : fizByEmpRef.get(rawEmpKey) || rawEmpKey);
          if (!fk) continue;
          const cur = ensureAgg(fk);
          if (!cur.appDate || docDt > cur.appDate) cur.appDate = docDt;
          cur.appStatus = 'Включён в заявление 1С';
          appCount++;
        }
      }
    }

    // 5a. Real Monthly Patent Payment Documents (Document_АвансовыйПлатежИностранцаПоНДФЛ)
    // In 1C:ZUP, AccumulationRegister posts patent receipts on 01.01.YYYY (tax year start),
    // while Document_АвансовыйПлатежИностранцаПоНДФЛ stores the ACTUAL receipt payment date (ДатаПлатежа / Date) per month!
    type MonthBucket = { patent_paid: number; ndfl_calc: number; offset_used: number; ndfl_withheld: number };
    const monthlyByFiz = new Map<string, Map<number, MonthBucket>>();
    const ensureMonth = (fk: string, m: number): MonthBucket => {
      let mm = monthlyByFiz.get(fk);
      if (!mm) {
        mm = new Map<number, MonthBucket>();
        monthlyByFiz.set(fk, mm);
      }
      let b = mm.get(m);
      if (!b) {
        b = { patent_paid: 0, ndfl_calc: 0, offset_used: 0, ndfl_withheld: 0 };
        mm.set(m, b);
      }
      return b;
    };
    const validDateStr = (dt: any): string => {
      const s = String(dt || '').trim();
      return s && !s.startsWith('0001') ? s : '';
    };
    const parseMonthForYear = (dtStr: any): number => {
      const s = validDateStr(dtStr);
      const m = /^(\d{4})-(\d{2})/.exec(s);
      if (!m) return 0;
      const y = parseInt(m[1], 10);
      const num = parseInt(m[2], 10);
      if (y < year) return 1; // Paid in Dec of prev year for Jan of taxYear
      if (y > year) return 12;
      return num >= 1 && num <= 12 ? num : 0;
    };

    const advDocEntity =
      (hasEntity('Document_АвансовыйПлатежИностранцаПоНДФЛ')
        ? 'Document_АвансовыйПлатежИностранцаПоНДФЛ'
        : findEntity(/^Document_АвансовыйПлатеж.*НДФЛ$/i)) || '';
    const docAdvByFiz = new Map<string, number>();
    const receiptsByFiz = new Map<
      string,
      Array<{ number: string; date: string; opDate: string; amount: number; comment: string; months: number[] }>
    >();
    let advDocCount = 0;
    if (advDocEntity) {
      const selectFields = 'Ref_Key,Number,Date,Posted,DeletionMark,ДатаОперации,НалоговыйПериод,Сотрудник_Key,Сумма,Комментарий';
      let dRows = await fetchODataPaged(
        base,
        `${advDocEntity}?$filter=Posted eq true and НалоговыйПериод eq ${year}&$select=${selectFields}`,
        headers,
        30
      );
      if (dRows.length === 0) {
        dRows = await fetchODataPaged(
          base,
          `${advDocEntity}?$filter=НалоговыйПериод eq ${year}&$select=${selectFields}`,
          headers,
          30
        );
      }
      // Sort receipts chronologically by ДатаОперации so sequential multi-month allocation works accurately
      dRows.sort((a, b) =>
        (validDateStr(a.ДатаОперации) || validDateStr(a.Date)).localeCompare(
          validDateStr(b.ДатаОперации) || validDateStr(b.Date)
        )
      );
      const nextMonthByFiz = new Map<string, number>();
      for (const row of dRows) {
        if (row.DeletionMark || row.Posted === false) continue;
        const rowTaxYear = Number(row.НалоговыйПериод || 0);
        if (rowTaxYear && rowTaxYear !== year) continue;
        const rawEmpKey = String(row.Сотрудник_Key || '').trim();
        // In 1C:ZUP 3.1, Document_АвансовыйПлатежИностранцаПоНДФЛ.Сотрудник_Key references Catalog_ФизическиеЛица!
        const fk =
          String(row.ФизическоеЛицо_Key || '').trim() ||
          (empByFiz.has(rawEmpKey) ? rawEmpKey : fizByEmpRef.get(rawEmpKey) || rawEmpKey);
        if (!fk) continue;
        const amt = toNum(row.Сумма || row.СуммаПлатежа || row.СуммаАвансовогоПлатежа);
        if (amt <= 0) continue;
        const opDt = validDateStr(row.ДатаОперации) || validDateStr(row.Date);
        const comment = String(row.Комментарий || '').trim();
        const cur = ensureAgg(fk);
        const monthlyRate = getMonthlyPatentRate(cur.ifns, year);
        const nextAvail = nextMonthByFiz.get(fk) || 1;
        const coveredMonths = parseCoveredMonthsFromComment(comment, opDt, amt, year, monthlyRate, nextAvail);
        const maxCovered = coveredMonths[coveredMonths.length - 1] || nextAvail;
        nextMonthByFiz.set(fk, Math.min(12, maxCovered + 1));
        const perMonth = Math.floor(amt / coveredMonths.length);
        const remainder = Math.round(amt - perMonth * coveredMonths.length);
        coveredMonths.forEach((mNum, idx) => {
          ensureMonth(fk, mNum).patent_paid += perMonth + (idx === coveredMonths.length - 1 ? remainder : 0);
        });
        docAdvByFiz.set(fk, (docAdvByFiz.get(fk) || 0) + amt);
        const rArr = receiptsByFiz.get(fk) || [];
        rArr.push({
          number: String(row.Number || '').trim(),
          date: validDateStr(row.Date).slice(0, 10),
          opDate: opDt.slice(0, 10),
          amount: Math.round(amt),
          comment,
          months: coveredMonths,
        });
        receiptsByFiz.set(fk, rArr);
        advDocCount++;
      }
    }

    // 5b. Patent Advances & Offsets (AccumulationRegister_АвансовыеПлатежиИностранцевПоНДФЛ_RecordType)
    const advRegEntity =
      (hasEntity('AccumulationRegister_АвансовыеПлатежиИностранцевПоНДФЛ_RecordType')
        ? 'AccumulationRegister_АвансовыеПлатежиИностранцевПоНДФЛ_RecordType'
        : findEntity(/AccumulationRegister_АвансовыеПлатежиИностранцевПоНДФЛ_RecordType/i)) || '';
    const regAdvMonthByFiz = new Map<string, number>();
    let advRegCount = 0;
    if (advRegEntity) {
      const aRows = await fetchODataPaged(
        base,
        `${advRegEntity}?$filter=Active eq true and Period ge datetime'${yearStart}' and Period lt datetime'${yearEnd}'`,
        headers,
        35
      );
      for (const row of aRows) {
        const fk = String(row.ФизическоеЛицо_Key || '').trim();
        if (!fk) continue;
        const cur = ensureAgg(fk);
        const amt = toNum(row.Сумма || row.СуммаПлатежа || row.СуммаАвансовогоПлатежа);
        const recType = String(row.RecordType || '').toLowerCase();
        // IMPORTANT: Ignore 0001-01-01 in МесяцНалоговогоПериода — fall back to actual Period!
        const mNum = parseMonthForYear(validDateStr(row.МесяцНалоговогоПериода) || validDateStr(row.Period)) || 1;
        if (recType === 'expense') {
          cur.used += amt;
          ensureMonth(fk, mNum).offset_used += amt;
        } else {
          cur.adv += amt;
          if (!regAdvMonthByFiz.has(fk)) regAdvMonthByFiz.set(fk, mNum);
        }
        advRegCount++;
      }
    }

    // Reconcile monthly patent_paid with official register totals:
    // If an employee had no Document rows (or register has additional carry-over), add the difference to the register month
    for (const [fk, vals] of Array.from(byFiz.entries())) {
      const docSum = docAdvByFiz.get(fk) || 0;
      if (vals.adv === 0 && docSum > 0) {
        vals.adv = docSum;
      } else if (vals.adv > docSum + 1) {
        const fallbackMonth = regAdvMonthByFiz.get(fk) || 1;
        ensureMonth(fk, fallbackMonth).patent_paid += vals.adv - docSum;
      }
    }

    // 6. Calculated & Withheld NDFL (AccumulationRegister_РасчетыНалогоплательщиковСБюджетомПоНДФЛ_RecordType)
    // Fetch month-by-month (Jan..Dec) in 3-month parallel batches so 1C OData never truncates at 50k rows (Sep/Oct/Nov!)
    // and stays fast (small $skip per month).
    // CRITICAL: RecordType='Expense' includes BOTH 'Удержано' (actually withheld from salary) AND 'ЗачетАвансовыхПлатежей' (patent offset)!
    // We MUST exclude 'ЗачетАвансовыхПлатежей' from ndfl_withheld so Hesaplanan = Mahsup + Kesilen reconciles accurately!
    const ndflRegEntity =
      (hasEntity('AccumulationRegister_РасчетыНалогоплательщиковСБюджетомПоНДФЛ_RecordType')
        ? 'AccumulationRegister_РасчетыНалогоплательщиковСБюджетомПоНДФЛ_RecordType'
        : findEntity(/AccumulationRegister_РасчетыНалогоплательщиковСБюджетомПоНДФЛ_RecordType/i)) || '';
    let ndflRegCount = 0;
    if (ndflRegEntity) {
      const monthRanges: Array<{ start: string; end: string }> = [];
      for (let m = 1; m <= 12; m++) {
        const mStart = `${year}-${String(m).padStart(2, '0')}-01T00:00:00`;
        const mEnd = m === 12 ? `${year + 1}-01-01T00:00:00` : `${year}-${String(m + 1).padStart(2, '0')}-01T00:00:00`;
        monthRanges.push({ start: mStart, end: mEnd });
      }
      for (let i = 0; i < monthRanges.length; i += 3) {
        const batch = monthRanges.slice(i, i + 3);
        const results = await Promise.all(
          batch.map((rng) =>
            fetchODataPaged(
              base,
              `${ndflRegEntity}?$filter=Active eq true and Period ge datetime'${rng.start}' and Period lt datetime'${rng.end}'&$select=ФизическоеЛицо_Key,RecordType,Сумма,Period,МесяцНалоговогоПериода,ВариантУдержания,Подразделение`,
              headers,
              40
            )
          )
        );
        for (const regRows of results) {
          ndflRegCount += regRows.length;
          for (const row of regRows) {
            const fk = String(row.ФизическоеЛицо_Key || '').trim();
            if (!fk || !byFiz.has(fk)) continue;
            const empObj = empByFiz.get(fk);
            if (empObj && !empObj.siteName && row.Подразделение) {
              const dn = deptNameByKey.get(String(row.Подразделение).trim());
              if (dn) empObj.siteName = dn;
            }
            const cur = byFiz.get(fk)!;
            const recType = String(row.RecordType || '').toLowerCase();
            const variant = String(row.ВариантУдержания || '').trim();
            const amt = toNum(row.Сумма);
            const mNum = parseMonthForYear(validDateStr(row.МесяцНалоговогоПериода) || validDateStr(row.Period));
            if (recType === 'receipt') {
              cur.ndflCalc += amt;
              if (mNum) ensureMonth(fk, mNum).ndfl_calc += amt;
            } else if (recType === 'expense') {
              if (/зачетавансовых/i.test(variant)) continue;
              cur.ndflWithheld += amt;
              if (mNum) ensureMonth(fk, mNum).ndfl_withheld += amt;
            }
          }
        }
      }
    }

    let synced = 0;
    db.exec('BEGIN');
    try {
      // Replace year cleanly on full OData sync so there are never stale Excel/OData duplicates
      db.prepare('DELETE FROM patent_ndfl_records WHERE tax_year = ?').run(year);
      db.prepare('DELETE FROM patent_ndfl_monthly WHERE tax_year = ?').run(year);

      const insMonth = db.prepare(`
        INSERT INTO patent_ndfl_monthly (tax_year, norm_name, month_num, patent_paid, ndfl_calc, offset_used, ndfl_withheld)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tax_year, norm_name, month_num) DO UPDATE SET
          patent_paid = patent_ndfl_monthly.patent_paid + excluded.patent_paid,
          ndfl_calc = patent_ndfl_monthly.ndfl_calc + excluded.ndfl_calc,
          offset_used = patent_ndfl_monthly.offset_used + excluded.offset_used,
          ndfl_withheld = patent_ndfl_monthly.ndfl_withheld + excluded.ndfl_withheld
      `);

      for (const [fk, vals] of Array.from(byFiz.entries())) {
        const emp = empByFiz.get(fk);
        if (!emp?.name) continue;
        const balance = Math.max(0, vals.adv - vals.used);
        const potential = Math.max(0, Math.min(balance, Math.max(0, vals.ndflCalc - vals.used)));
        upsertPatentNdflRecord(db, {
          tax_year: year,
          org_name: cfg.orgFilter || '1C OData',
          tabel_no: emp.code,
          full_name: emp.name,
          citizenship: '',
          is_active: emp.active ? 1 : 0,
          site_name: emp.siteName || '',
          region: '',
          hire_date: emp.hireDate || '',
          exit_date: emp.exitDate || '',
          has_notification: vals.notifNo ? 1 : 0,
          notification_no: vals.notifNo,
          notification_date: vals.notifDate,
          ifns_code: vals.ifns,
          application_date: vals.appDate,
          application_status: vals.appStatus,
          ndfl_before_offset: vals.ndflCalc,
          patent_advances: vals.adv,
          patent_offset_used: vals.used,
          patent_advance_balance: balance,
          additional_offset_potential: potential,
          ndfl_withheld: vals.ndflWithheld,
          discrepancy_amount: 0,
          priority_label: '',
          recommended_action: '',
          responsible_person: '',
          manual_status: '',
          notes: '',
          source_file: '1C:Fresh OData',
        });

        const nn = normName(emp.name);
        const fizInn = innByFiz.get(fk) || '';
        if (fizInn) {
          db.prepare('UPDATE patent_ndfl_records SET inn = ? WHERE tax_year = ? AND norm_name = ?').run(fizInn, year, nn);
        }
        const recs = receiptsByFiz.get(fk) || [];
        if (recs.length > 0) {
          recs.sort((a, b) => (a.opDate || a.date).localeCompare(b.opDate || b.date));
          db.prepare('UPDATE patent_ndfl_records SET receipts_json = ? WHERE tax_year = ? AND norm_name = ?').run(
            JSON.stringify(recs),
            year,
            nn
          );
        }
        const mMap = monthlyByFiz.get(fk);
        if (mMap) {
          for (const [mNum, mb] of Array.from(mMap.entries())) {
            insMonth.run(
              year,
              nn,
              mNum,
              Math.round(mb.patent_paid),
              Math.round(mb.ndfl_calc),
              Math.round(mb.offset_used),
              Math.round(mb.ndfl_withheld)
            );
          }
        }
        synced++;
      }
      db.exec('COMMIT');
    } catch (e) {
      try {
        db.exec('ROLLBACK');
      } catch { }
      throw e;
    }

    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const msg = `1C OData senkronizasyonu tamamlandı: ${synced} patentli çalışan güncellendi (Bildirim: ${notifCount}, Patent Makbuzu: ${advDocCount}, Avans Hareketi: ${advRegCount}, НДФЛ Hareketi: ${ndflRegCount}).`;
    savePatentODataConfig(db, { lastSyncAt: nowStr, lastSyncMessage: msg });
    return { success: true, synced, message: msg };
  } catch (err: any) {
    const msg = `1C OData bağlantı hatası: ${err?.message || String(err)}`;
    savePatentODataConfig(db, { lastSyncMessage: msg });
    return { success: false, synced: 0, message: msg };
  }
}

export async function create1cPatentReceipt(
  db: DbLike,
  params: {
    fullName: string;
    taxYear: number;
    amount: number;
    opDate: string; // YYYY-MM-DD
    docDate?: string; // YYYY-MM-DD
    comment: string;
    postDoc?: boolean;
    expectedInn?: string;
    forceIgnoreInnMismatch?: boolean;
    lang?: 'ru' | 'tr';
    attachment?: {
      fileName: string;
      mimeType: string;
      base64Data: string;
      sizeBytes: number;
    };
  }
): Promise<{
  success: boolean;
  refKey?: string;
  number?: string;
  posted?: boolean;
  attachedIn1C?: boolean;
  attachMessage?: string;
  inn1c?: string;
  message: string;
}> {
  const isRu = params.lang === 'ru';
  const M = (tr: string, ru: string) => (isRu ? ru : tr);
  const cfg = getPatentODataConfig(db);
  if (!cfg.odataUrl || !cfg.username || !cfg.password) {
    return { success: false, message: M('1C OData ayarları eksik.', 'Не заполнены настройки 1С OData.') };
  }
  const auth = 'Basic ' + Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');
  const headers = { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' };
  const base = cfg.odataUrl.replace(/\/+$/, '');

  try {
    // 1. Resolve ФизическоеЛицо_Key + official ИНН from Catalog_ФизическиеЛица (case-insensitive / Title Case / INN / fuzzy)
    const cleanExpectedInn = String(params.expectedInn || '').replace(/\D/g, '');
    const toTitleCase = (s: string) =>
      s
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
    const nameTokens = (s: string) =>
      normName(stripTrailingLatin(s))
        .replace(/[^А-ЯA-Z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2 && t !== 'УГЛИ' && t !== 'ОГЛЫ' && t !== 'КИЗИ' && t !== 'КЫЗЫ');
    const scoreNameMatch = (candDesc: string, targetName: string): number => {
      const cn = normName(stripTrailingLatin(candDesc));
      const tn = normName(stripTrailingLatin(targetName));
      if (!cn || !tn) return 0;
      if (cn === tn) return 100;
      const ct = nameTokens(candDesc);
      const tt = nameTokens(targetName);
      if (ct.length === 0 || tt.length === 0) return 0;
      let hits = 0;
      for (const t of tt) {
        if (
          ct.some(
            (c) =>
              c === t ||
              (t.length >= 4 && c.length >= 4 && (c.startsWith(t.slice(0, 4)) || t.startsWith(c.slice(0, 4))))
          )
        ) {
          hits++;
        }
      }
      const surnameExact =
        ct[0] === tt[0] || (ct[0].length >= 4 && tt[0].length >= 4 && ct[0].slice(0, 5) === tt[0].slice(0, 5));
      return Math.round((hits / Math.max(tt.length, 1)) * 80) + (surnameExact ? 15 : 0);
    };

    const cleanRaw = stripTrailingLatin(params.fullName).replace(/[\/\\]+/g, ' ').replace(/\s+/g, ' ').trim();
    const cleanNameEsc = cleanRaw.replace(/'/g, "''");
    const titleName = toTitleCase(cleanRaw);
    const titleNameEsc = titleName.replace(/'/g, "''");

    const queryFiz = async (filterExpr: string, top = 10): Promise<any[]> => {
      try {
        const r = await fetch(
          `${base}/${encodeURI(`Catalog_ФизическиеЛица?$filter=${filterExpr}&$select=Ref_Key,Description,ИНН&$top=${top}`)}&$format=json`,
          { headers }
        );
        if (!r.ok) return [];
        const j: any = await r.json().catch(() => ({}));
        return Array.isArray(j?.value) ? j.value : [];
      } catch {
        return [];
      }
    };

    let fizObj: any = null;
    if (cleanExpectedInn.length === 12) {
      const byInn = await queryFiz(`ИНН eq '${cleanExpectedInn}'`, 5);
      if (byInn.length === 1) fizObj = byInn[0];
      else if (byInn.length > 1) {
        fizObj = byInn.sort((a, b) => scoreNameMatch(b.Description, cleanRaw) - scoreNameMatch(a.Description, cleanRaw))[0];
      }
    }
    if (!fizObj?.Ref_Key && titleNameEsc) {
      fizObj = (await queryFiz(`Description eq '${titleNameEsc}'`, 5))[0] || null;
    }
    if (!fizObj?.Ref_Key && cleanNameEsc && cleanNameEsc !== titleNameEsc) {
      fizObj = (await queryFiz(`Description eq '${cleanNameEsc}'`, 5))[0] || null;
    }
    const titleWords = titleName.split(/\s+/).filter(Boolean);
    const rawWords = cleanRaw.split(/\s+/).filter(Boolean);
    if (!fizObj?.Ref_Key && titleWords.length >= 2) {
      const first2Title = titleWords.slice(0, 2).join(' ').replace(/'/g, "''");
      const cands = await queryFiz(`substringof('${first2Title}', Description)`, 15);
      if (cands.length > 0) {
        const ranked = cands.map((c) => ({ c, s: scoreNameMatch(c.Description, cleanRaw) })).sort((a, b) => b.s - a.s);
        if (ranked[0].s >= 55) fizObj = ranked[0].c;
      }
    }
    if (!fizObj?.Ref_Key && titleWords.length >= 1 && titleWords[0].length >= 3) {
      const surnameTitle = titleWords[0].replace(/'/g, "''");
      const cands = await queryFiz(`substringof('${surnameTitle}', Description)`, 30);
      if (cands.length > 0) {
        const ranked = cands.map((c) => ({ c, s: scoreNameMatch(c.Description, cleanRaw) })).sort((a, b) => b.s - a.s);
        if (ranked[0].s >= 65) fizObj = ranked[0].c;
      }
    }
    if (!fizObj?.Ref_Key && rawWords.length >= 2) {
      const first2Raw = rawWords.slice(0, 2).join(' ').replace(/'/g, "''");
      const cands = await queryFiz(`substringof('${first2Raw}', Description)`, 15);
      if (cands.length > 0) {
        const ranked = cands.map((c) => ({ c, s: scoreNameMatch(c.Description, cleanRaw) })).sort((a, b) => b.s - a.s);
        if (ranked[0].s >= 55) fizObj = ranked[0].c;
      }
    }

    const fizKey = String(fizObj?.Ref_Key || '');
    const inn1c = String(fizObj?.ИНН || '').replace(/\D/g, '');
    if (!fizKey) {
      return {
        success: false,
        message: M(
          `1C'de "${params.fullName}"${cleanExpectedInn ? ` (ИНН: ${cleanExpectedInn})` : ''} bulunamadı — 1C «Физические лица» kartındaki ad-soyad yazılışını veya ИНН bilgisini kontrol edin.`,
          `В 1С не найден сотрудник «${params.fullName}»${cleanExpectedInn ? ` (ИНН: ${cleanExpectedInn})` : ''} — проверьте ФИО или ИНН в справочнике «Физические лица» 1С.`
        ),
      };
    }
    if (
      cleanExpectedInn.length === 12 &&
      inn1c.length === 12 &&
      cleanExpectedInn !== inn1c &&
      !params.forceIgnoreInnMismatch
    ) {
      return {
        success: false,
        inn1c,
        message: M(
          `⛔ ИНН uyuşmazlığı! Fiş ИНН (${cleanExpectedInn}) ≠ 1C ИНН (${inn1c} · ${fizObj?.Description || ''}) — fişi açıp ИНН'yi kontrol edin.`,
          `⛔ Несовпадение ИНН! ИНН в чеке (${cleanExpectedInn}) ≠ ИНН в 1С (${inn1c} · ${fizObj?.Description || ''}) — откройте чек и проверьте ИНН через ФНС.`
        ),
      };
    }

    // 2. Resolve Организация_Key from existing receipt or Catalog_Организации
    let orgKey = '';
    const existingRes = await fetch(
      `${base}/${encodeURI(`Document_АвансовыйПлатежИностранцаПоНДФЛ?$filter=Сотрудник_Key eq guid'${fizKey}'&$select=Организация_Key&$top=1`)}&$format=json`,
      { headers }
    ).catch(() => null);
    if (existingRes && existingRes.ok) {
      const ej: any = await existingRes.json().catch(() => ({}));
      orgKey = ej?.value?.[0]?.Организация_Key || '';
    }
    if (!orgKey) {
      const orgRes = await fetch(`${base}/${encodeURI('Catalog_Организации?$select=Ref_Key,Description&$top=5')}&$format=json`, { headers });
      const oj: any = await orgRes.json().catch(() => ({}));
      orgKey = oj?.value?.[0]?.Ref_Key || '';
    }
    if (!orgKey) {
      return { success: false, message: '1C organizasyon anahtarı (Организация_Key) bulunamadı.' };
    }

    // 3. POST new Document_АвансовыйПлатежИностранцаПоНДФЛ
    const nowIso = new Date().toISOString().slice(0, 19);
    const docDateIso = params.docDate ? `${params.docDate.slice(0, 10)}T12:00:00` : nowIso;
    const opDateIso = `${(params.opDate || nowIso.slice(0, 10)).slice(0, 10)}T00:00:00`;

    const yr = Number(params.taxYear) || 2026;
    const payload = {
      Date: docDateIso,
      ДатаОперации: opDateIso,
      ДатаЗапрета: `${yr}-12-31T00:00:00`,
      НалоговыйПериод: yr,
      Организация_Key: orgKey,
      Сотрудник_Key: fizKey,
      Сумма: Number(params.amount),
      Комментарий: String(params.comment || '').trim(),
    };

    const createRes = await fetch(`${base}/${encodeURI('Document_АвансовыйПлатежИностранцаПоНДФЛ')}?$format=json`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const createTxt = await createRes.text().catch(() => '');
    if (!createRes.ok) {
      return {
        success: false,
        message: M(
          `1C belge oluşturma hatası (HTTP ${createRes.status}): ${createTxt.slice(0, 260)}`,
          `Ошибка создания документа в 1С (HTTP ${createRes.status}): ${createTxt.slice(0, 260)}`
        ),
      };
    }
    const created: any = JSON.parse(createTxt);
    const refKey = String(created?.Ref_Key || '');
    const docNum = String(created?.Number || '');

    // 3b. Attach split receipt file to 1C ONLY when БСП 3.1 InformationRegister_ДвоичныеДанныеФайлов is available in OData
    let attachedIn1C = false;
    let attachMessage = '';
    if (refKey && params.attachment?.base64Data) {
      try {
        let binRegAvailable = false;
        let binRegField = 'ДвоичныеДанныеФайла';
        let binRegPrefType = 'application/octet-stream';
        try {
          const probeRes = await fetch(
            `${base}/${encodeURI('InformationRegister_ДвоичныеДанныеФайлов?$top=1')}&$format=json`,
            { headers }
          );
          if (probeRes.ok) {
            binRegAvailable = true;
            const pj: any = await probeRes.json().catch(() => ({}));
            const sample = pj?.value?.[0];
            if (sample && typeof sample === 'object') {
              if ('ДвоичныеДанныеФайла_Type' in sample) {
                binRegField = 'ДвоичныеДанныеФайла';
                if (sample.ДвоичныеДанныеФайла_Type) binRegPrefType = String(sample.ДвоичныеДанныеФайла_Type);
              } else if ('ДвоичныеДанные_Type' in sample) {
                binRegField = 'ДвоичныеДанные';
                if (sample.ДвоичныеДанные_Type) binRegPrefType = String(sample.ДвоичныеДанные_Type);
              }
            }
          }
        } catch {}

        if (!binRegAvailable) {
          attachedIn1C = false;
          attachMessage = M(
            "1C:Fresh OData ikili dosya kaydına izin vermediği için 1C'de bozuk ek oluşturulmadı — orijinal fiş Pondera arşivinde saklandı.",
            '1С:Фреш OData не публикует регистр двоичных данных файлов (пустое вложение не создано) — оригинал чека сохранён в архиве Pondera.'
          );
        } else {
          const extRaw = (params.attachment.fileName.split('.').pop() || '').toLowerCase();
          const extClean =
            extRaw === 'png' || extRaw === 'jpg' || extRaw === 'jpeg' || extRaw === 'pdf'
              ? extRaw === 'jpeg'
                ? 'jpg'
                : extRaw
              : params.attachment.mimeType.includes('png')
              ? 'png'
              : params.attachment.mimeType.includes('jpeg')
              ? 'jpg'
              : 'pdf';
          const safeNamePart = String(fizObj?.Description || params.fullName || 'Чек')
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .join('_')
            .slice(0, 45);
          const desc = `Чек_Патент_${(params.opDate || nowIso.slice(0, 10)).slice(0, 10)}_${safeNamePart}`.slice(0, 100);
          const sizeBytes = Number(params.attachment.sizeBytes) || Math.floor((params.attachment.base64Data.length * 3) / 4);
          const xdtoXml = `<base64Binary xmlns="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${params.attachment.base64Data}</base64Binary>`;
          const xdtoB64 = Buffer.from(xdtoXml, 'utf8').toString('base64');

          const baseAttPayload: Record<string, any> = {
            Description: desc,
            ВладелецФайла_Key: refKey,
            ДатаСоздания: nowIso,
            ДатаМодификацииУниверсальная: nowIso,
            Зашифрован: false,
            ИндексКартинки: extClean === 'pdf' ? 3 : 42,
            ПодписанЭП: false,
            Размер: sizeBytes,
            Расширение: extClean,
            СтатусИзвлеченияТекста: 'НеИзвлечен',
            ТипХраненияФайла: 'ВИнформационнойБазе',
            ХранитьВерсии: false,
          };

          let attRes = await fetch(
            `${base}/${encodeURI('Catalog_АвансовыйПлатежИностранцаПоНДФЛПрисоединенныеФайлы')}?$format=json`,
            {
              method: 'POST',
              headers,
              body: JSON.stringify({
                ...baseAttPayload,
                ФайлХранилище_Type: 'application/octet-stream',
                ФайлХранилище_Base64Data: params.attachment.base64Data,
              }),
            }
          );
          if (!attRes.ok) {
            attRes = await fetch(
              `${base}/${encodeURI('Catalog_АвансовыйПлатежИностранцаПоНДФЛПрисоединенныеФайлы')}?$format=json`,
              {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  ...baseAttPayload,
                  ФайлХранилище_Type: 'application/xml+xdto',
                  ФайлХранилище_Base64Data: xdtoB64,
                }),
              }
            );
          }

          if (attRes.ok) {
            const attCreated: any = await attRes.json().catch(() => ({}));
            const attRefKey = String(attCreated?.Ref_Key || '');
            let binRegWritten = false;
            let binRegErr = '';
            if (attRefKey) {
              const tryBinPost = async (useType: string, useData: string) =>
                fetch(`${base}/${encodeURI('InformationRegister_ДвоичныеДанныеФайлов')}?$format=json`, {
                  method: 'POST',
                  headers,
                  body: JSON.stringify({
                    Файл: attRefKey,
                    Файл_Type: 'StandardODATA.Catalog_АвансовыйПлатежИностранцаПоНДФЛПрисоединенныеФайлы',
                    [`${binRegField}_Type`]: useType,
                    [`${binRegField}_Base64Data`]: useData,
                  }),
                });
              const firstIsXdto = binRegPrefType.includes('xdto');
              let br = await tryBinPost(
                firstIsXdto ? 'application/xml+xdto' : 'application/octet-stream',
                firstIsXdto ? xdtoB64 : params.attachment.base64Data
              );
              if (!br.ok) {
                br = await tryBinPost(
                  firstIsXdto ? 'application/octet-stream' : 'application/xml+xdto',
                  firstIsXdto ? params.attachment.base64Data : xdtoB64
                );
              }
              if (br.ok) {
                binRegWritten = true;
              } else {
                binRegErr = (await br.text().catch(() => '')).slice(0, 140);
                await fetch(
                  `${base}/${encodeURI(`Catalog_АвансовыйПлатежИностранцаПоНДФЛПрисоединенныеФайлы(guid'${attRefKey}')`)}?$format=json`,
                  { method: 'PATCH', headers, body: JSON.stringify({ DeletionMark: true }) }
                ).catch(() => null);
              }
            }
            attachedIn1C = binRegWritten;
            attachMessage = binRegWritten
              ? M(`Fiş 1C belge ekine yüklendi (${desc}.${extClean})`, `Чек прикреплён в 1С (${desc}.${extClean})`)
              : M(
                  `1C ikili dosya kaydı yazılamadığı için bozuk ek silindi (${binRegErr}) — orijinal fiş Pondera arşivinde saklandı.`,
                  `Регистр двоичных данных 1С не принял файл (${binRegErr}) — оригинал чека сохранён в архиве Pondera.`
                );
          }
        }
      } catch (attErr: any) {
        attachMessage = M(
          `1C ek yükleme uyarısı: ${attErr?.message || String(attErr)}`,
          `Предупреждение вложения 1С: ${attErr?.message || String(attErr)}`
        );
      }
    }

    // 4. Post (Провести) the document ONLY if explicitly requested (postDoc === true)
    let posted = false;
    if (refKey && params.postDoc === true) {
      const postRes = await fetch(
        `${base}/${encodeURI(`Document_АвансовыйПлатежИностранцаПоНДФЛ(guid'${refKey}')/Post()`)}`,
        { method: 'POST', headers }
      );
      posted = postRes.ok;
      if (!postRes.ok) {
        const pt = await postRes.text().catch(() => '');
        const isLock = /ДатыЗапретаИзменения/i.test(pt);
        return {
          success: true,
          refKey,
          number: docNum,
          posted: false,
          attachedIn1C,
          attachMessage,
          message: isLock
            ? M(
                `Taslak olarak 1C'ye kaydedildi (№ ${docNum}) · ${Number(params.amount).toLocaleString('ru-RU')} ₽ — Dönem kilidi nedeniyle muhasebe 1C'de «Провести» yapabilir.`,
                `Сохранён как Черновик в 1С (№ ${docNum}) · ${Number(params.amount).toLocaleString('ru-RU')} ₽ — дата запрета редактирования.`
              )
            : M(
                `Taslak olarak 1C'ye kaydedildi (№ ${docNum}) — Post HTTP ${postRes.status}`,
                `Сохранён как Черновик в 1С (№ ${docNum}) — Post HTTP ${postRes.status}`
              ),
        };
      }
    }

    return {
      success: true,
      refKey,
      number: docNum,
      posted,
      attachedIn1C,
      attachMessage,
      message: posted
        ? M(
            `1C'ye patent fişi girildi ve onaylandı (Проведён): № ${docNum} · ${Number(params.amount).toLocaleString('ru-RU')} ₽`,
            `Чек загружен и проведён в 1С: № ${docNum} · ${Number(params.amount).toLocaleString('ru-RU')} ₽`
          )
        : M(
            `1C'ye TASLAK (Черновик) kaydedildi (№ ${docNum}) · ${Number(params.amount).toLocaleString('ru-RU')} ₽ — Muhasebe 1C'de «Провести» yapabilir.`,
            `Сохранён ЧЕРНОВИК в 1С (№ ${docNum}) · ${Number(params.amount).toLocaleString('ru-RU')} ₽ — бухгалтер может провести в 1С.`
          ),
    };
  } catch (err: any) {
    return { success: false, message: M(`1C yazma hatası: ${err?.message || String(err)}`, `Ошибка записи в 1С: ${err?.message || String(err)}`) };
  }
}

export async function delete1cPatentReceipt(
  db: DbLike,
  refKey: string
): Promise<{ success: boolean; message: string }> {
  const cfg = getPatentODataConfig(db);
  if (!cfg.odataUrl || !cfg.username || !cfg.password) {
    return { success: false, message: '1C OData ayarları eksik.' };
  }
  const auth = 'Basic ' + Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');
  const headers = { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' };
  const base = cfg.odataUrl.replace(/\/+$/, '');
  const cleanKey = String(refKey || '').replace(/[^a-fA-F0-9-]/g, '');
  if (!cleanKey) return { success: false, message: 'Geçersiz Ref_Key.' };

  try {
    // 1. Unpost (Отменить проведение)
    await fetch(`${base}/${encodeURI(`Document_АвансовыйПлатежИностранцаПоНДФЛ(guid'${cleanKey}')/Unpost()`)}`, {
      method: 'POST',
      headers,
    }).catch(() => null);

    // 2. Mark DeletionMark = true (standard 1C safe delete)
    const patchRes = await fetch(
      `${base}/${encodeURI(`Document_АвансовыйПлатежИностранцаПоНДФЛ(guid'${cleanKey}')`)}?$format=json`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ DeletionMark: true }),
      }
    );
    if (!patchRes.ok) {
      const t = await patchRes.text().catch(() => '');
      return { success: false, message: `1C silme/işaretleme hatası (HTTP ${patchRes.status}): ${t.slice(0, 200)}` };
    }
    return { success: true, message: `1C belgesi iptal edildi ve silinmek üzere işaretlendi (DeletionMark=true, Ref: ${cleanKey}).` };
  } catch (err: any) {
    return { success: false, message: `1C silme hatası: ${err?.message || String(err)}` };
  }
}

export async function post1cPatentReceipt(
  db: DbLike,
  refKey: string,
  lang?: 'ru' | 'tr'
): Promise<{ success: boolean; posted: boolean; message: string }> {
  const isRu = lang === 'ru';
  const M = (tr: string, ru: string) => (isRu ? ru : tr);
  const cfg = getPatentODataConfig(db);
  if (!cfg.odataUrl || !cfg.username || !cfg.password) {
    return { success: false, posted: false, message: M('1C OData ayarları eksik.', 'Не заполнены настройки 1С OData.') };
  }
  const auth = 'Basic ' + Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');
  const headers = { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' };
  const base = cfg.odataUrl.replace(/\/+$/, '');
  const cleanKey = String(refKey || '').replace(/[^a-fA-F0-9-]/g, '');
  if (!cleanKey) return { success: false, posted: false, message: M('Geçersiz Ref_Key.', 'Некорректный Ref_Key.') };
  try {
    const postRes = await fetch(
      `${base}/${encodeURI(`Document_АвансовыйПлатежИностранцаПоНДФЛ(guid'${cleanKey}')/Post()`)}`,
      { method: 'POST', headers }
    );
    const pt = await postRes.text().catch(() => '');
    return {
      success: postRes.ok,
      posted: postRes.ok,
      message: postRes.ok
        ? M('1C belgesi onaylandı (Проведён).', 'Документ проведён в 1С.')
        : M(`1C onay hatası (HTTP ${postRes.status}): ${pt.slice(0, 180)}`, `Ошибка проведения в 1С (HTTP ${postRes.status}): ${pt.slice(0, 180)}`),
    };
  } catch (err: any) {
    return { success: false, posted: false, message: M(`1C onay hatası: ${err?.message || String(err)}`, `Ошибка проведения в 1С: ${err?.message || String(err)}`) };
  }
}
