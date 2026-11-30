import * as XLSX from 'xlsx';
import { getDb } from '@/lib/db';

export interface InvitationApplicationRecord {
  id: number;
  row_no: number;
  batch_row_no: number;
  sicil_no: string;
  fio_kiril: string;
  fio_latin: string;
  opis_no: string;
  app_date: string;
  app_date_iso: string;
  entry_from: string;
  entry_from_iso: string;
  visa_end: string;
  visa_type: string;
  visa_multiplicity: string;
  route_cities: string;
  doc_type: string;
  passport_no: string;
  passport_last3: string;
  passport_issue_date: string;
  passport_expiry_date: string;
  birth_date: string;
  gender: string;
  citizenship: string;
  birth_country: string;
  birth_place: string;
  abroad_country: string;
  abroad_address: string;
  consulate_country: string;
  consulate_city: string;
  stay_country: string;
  destination_city: string;
  ig_category: string;
  comments: string;
  source_type: 'excel' | 'manual';
  matched_invitation_no: string;
  matched_pdf_filename: string;
  matched_received_date: string;
  waiting_days: number | null;
  status_key: 'ARRIVED' | 'WAITING' | 'OVERDUE' | 'NO_DATE';
  created_by: string;
  updated_at: string;
}

export interface NormalizedDatePair {
  display: string; // DD.MM.YYYY
  iso: string; // YYYY-MM-DD
}

export function normalizeMessyDate(rawVal: unknown): NormalizedDatePair {
  if (rawVal === null || rawVal === undefined) return { display: '', iso: '' };

  if (rawVal instanceof Date && !Number.isNaN(rawVal.getTime())) {
    const dd = String(rawVal.getUTCDate()).padStart(2, '0');
    const mm = String(rawVal.getUTCMonth() + 1).padStart(2, '0');
    const yy = rawVal.getUTCFullYear();
    return { display: `${dd}.${mm}.${yy}`, iso: `${yy}-${mm}-${dd}` };
  }

  let s = String(rawVal).trim();
  if (!s || s === '-' || s === '—' || s.toLowerCase() === 'нет' || s.toLowerCase() === 'yok') {
    return { display: '', iso: '' };
  }

  // Excel serial number (e.g. 46043 or 46043.0)
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 15000 && serial <= 65000) {
      const d = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!Number.isNaN(d.getTime())) {
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const yy = d.getUTCFullYear();
        return { display: `${dd}.${mm}.${yy}`, iso: `${yy}-${mm}-${dd}` };
      }
    }
  }

  // Clean typos like "24..11.2025", "24,11,2025", extra spaces
  s = s.replace(/[,/\\-]+/g, '.').replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').trim();

  // YYYY.MM.DD
  const ymd = s.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})/);
  if (ymd) {
    const yy = Number(ymd[1]);
    const mm = Number(ymd[2]);
    const dd = Number(ymd[3]);
    if (yy >= 1930 && yy <= 2050 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      const dStr = String(dd).padStart(2, '0');
      const mStr = String(mm).padStart(2, '0');
      return { display: `${dStr}.${mStr}.${yy}`, iso: `${yy}-${mStr}-${dStr}` };
    }
  }

  // DD.MM.YYYY or D.M.YY
  const dmy = s.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (dmy) {
    let dd = Number(dmy[1]);
    let mm = Number(dmy[2]);
    let yy = Number(dmy[3]);
    if (yy < 100) yy = yy >= 40 ? 1900 + yy : 2000 + yy;
    // Handle swapped MM.DD.YYYY if month > 12 and day <= 12
    if (mm > 12 && dd <= 12) {
      const tmp = dd;
      dd = mm;
      mm = tmp;
    }
    if (yy >= 1930 && yy <= 2050 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      const dStr = String(dd).padStart(2, '0');
      const mStr = String(mm).padStart(2, '0');
      return { display: `${dStr}.${mStr}.${yy}`, iso: `${yy}-${mStr}-${dStr}` };
    }
  }

  return { display: '', iso: '' };
}

function cleanStr(val: unknown): string {
  return String(val ?? '').replace(/\s+/g, ' ').trim();
}

const CYR_HOMOGLYPH_TO_LAT: Record<string, string> = {
  А: 'A',
  В: 'B',
  С: 'C',
  Е: 'E',
  Н: 'H',
  К: 'K',
  М: 'M',
  О: 'O',
  Р: 'P',
  Т: 'T',
  Х: 'X',
  У: 'Y',
};

function normalizePassportAlnum(val: unknown): string {
  return cleanStr(val)
    .toUpperCase()
    .split('')
    .map((ch) => CYR_HOMOGLYPH_TO_LAT[ch] || ch)
    .join('')
    .replace(/[^0-9A-Z]/g, '');
}

function normalizeNameTokens(val: unknown): string[] {
  return cleanStr(val)
    .toUpperCase()
    .replace(/Ё/g, 'Е')
    .replace(/[^0-9A-ZА-Я\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function normalizeNameKey(val: unknown): string {
  const tokens = normalizeNameTokens(val);
  if (tokens.length < 2) return '';
  return Array.from(new Set(tokens)).sort().join(' ');
}

function namesStronglyMatch(nameA: unknown, nameB: unknown): boolean {
  const tokA = normalizeNameTokens(nameA);
  const tokB = normalizeNameTokens(nameB);
  if (tokA.length < 2 || tokB.length < 2) return false;
  const setA = new Set(tokA);
  const setB = new Set(tokB);
  const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  if (smaller.size < 2) return false;
  let hits = 0;
  for (const t of Array.from(smaller)) {
    if (larger.has(t)) hits++;
  }
  return hits === smaller.size;
}

function dateDiffDays(dateA: unknown, dateB: unknown): number | null {
  const isoA = normalizeMessyDate(dateA).iso;
  const isoB = normalizeMessyDate(dateB).iso;
  if (!isoA || !isoB) return null;
  const msA = Date.parse(`${isoA}T00:00:00Z`);
  const msB = Date.parse(`${isoB}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return null;
  return Math.abs(Math.round((msA - msB) / 86400000));
}

function cleanPassport(val: unknown): { full: string; last3: string } {
  const full = cleanStr(val).replace(/\s+/g, '').toUpperCase();
  const alnum = normalizePassportAlnum(full);
  const last3 = alnum.length >= 3 ? alnum.slice(-3) : alnum;
  return { full, last3 };
}

function normalizeCategoryLabel(raw: string): string {
  const low = raw.toLowerCase();
  if (low.includes('вкс') || low.includes('высококвал') || low.includes('vks')) {
    return 'VKS';
  }
  if (!low || low === 'нет' || low === 'yok' || low === '-') {
    return 'Kota / RNR';
  }
  return raw;
}

export function ensureInvitationApplicationsTable(dbInstance?: any): void {
  const gState = globalThis as Record<string, any>;
  if (gState.__ponderaInvAppsEnsured) return;

  const db = dbInstance || getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS invitation_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedup_key TEXT UNIQUE NOT NULL,
      row_no INTEGER DEFAULT 0,
      batch_row_no INTEGER DEFAULT 0,
      sicil_no TEXT DEFAULT '',
      fio_kiril TEXT DEFAULT '',
      fio_latin TEXT DEFAULT '',
      opis_no TEXT DEFAULT '',
      app_date TEXT DEFAULT '',
      app_date_iso TEXT DEFAULT '',
      entry_from TEXT DEFAULT '',
      entry_from_iso TEXT DEFAULT '',
      visa_end TEXT DEFAULT '',
      visa_type TEXT DEFAULT '',
      visa_multiplicity TEXT DEFAULT '',
      route_cities TEXT DEFAULT '',
      doc_type TEXT DEFAULT '',
      passport_no TEXT DEFAULT '',
      passport_last3 TEXT DEFAULT '',
      passport_issue_date TEXT DEFAULT '',
      passport_expiry_date TEXT DEFAULT '',
      birth_date TEXT DEFAULT '',
      gender TEXT DEFAULT '',
      citizenship TEXT DEFAULT '',
      birth_country TEXT DEFAULT '',
      birth_place TEXT DEFAULT '',
      abroad_country TEXT DEFAULT '',
      abroad_address TEXT DEFAULT '',
      consulate_country TEXT DEFAULT '',
      consulate_city TEXT DEFAULT '',
      stay_country TEXT DEFAULT '',
      destination_city TEXT DEFAULT '',
      ig_category TEXT DEFAULT '',
      comments TEXT DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'excel',
      matched_invitation_no TEXT DEFAULT '',
      matched_pdf_filename TEXT DEFAULT '',
      matched_received_date TEXT DEFAULT '',
      created_by TEXT DEFAULT '',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_inv_apps_p3 ON invitation_applications(passport_last3);
    CREATE INDEX IF NOT EXISTS idx_inv_apps_sicil ON invitation_applications(sicil_no);
    CREATE INDEX IF NOT EXISTS idx_inv_apps_invno ON invitation_applications(matched_invitation_no);
    CREATE INDEX IF NOT EXISTS idx_inv_apps_dob ON invitation_applications(birth_date);
  `);

  gState.__ponderaInvAppsEnsured = true;
}

export function parseInvitationApplicationsExcel(buffer: Buffer, fileName: string, actorName: string): {
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  sheetName: string;
} {
  const db = getDb();
  ensureInvitationApplicationsTable(db);

  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const sheetName =
    wb.SheetNames.find((s) => s.toUpperCase().includes('ПРИГЛАШЕНИЯ') && !s.toUpperCase().includes('СЧС')) ||
    wb.SheetNames.find((s) => s.toUpperCase().includes('INVIT') || s.toUpperCase().includes('DAVET')) ||
    wb.SheetNames[0];

  if (!sheetName) {
    throw new Error('Excel dosyasında geçerli bir ПРИГЛАШЕНИЯ sayfası bulunamadı.');
  }

  const ws = wb.Sheets[sheetName];
  // Reads ALL columns including hidden columns automatically
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true }) as unknown[][];
  if (rows.length < 2) {
    throw new Error('Excel sayfasında veri satırı bulunamadı.');
  }

  // Locate header row dynamically (usually row 0)
  let headerRowIdx = 0;
  for (let r = 0; r < Math.min(6, rows.length); r++) {
    const joined = rows[r].map((c) => cleanStr(c).toLowerCase()).join('|');
    if (joined.includes('паспорт') || joined.includes('табельн') || joined.includes('фамилия')) {
      headerRowIdx = r;
      break;
    }
  }

  const header = rows[headerRowIdx].map((h) => cleanStr(h).toLowerCase());
  const findCol = (patterns: string[], fallbackIdx: number): number => {
    for (let i = 0; i < header.length; i++) {
      if (patterns.some((p) => header[i].includes(p))) return i;
    }
    return fallbackIdx;
  };

  const cRowNo = 0;
  const cBatchNo = 1;
  const cSicil = findCol(['табельн', 'sicil'], 2);
  const cFioKiril = findCol(['фамилия имя отчество', 'фио'], 3);
  const cOpis = findCol(['описи', 'opis'], 4);
  const cAppDate = findCol(['дата принятых', 'дата подачи', 'başvuru'], 5);
  const cEntryFrom = findCol(['въезд с', 'giriş'], 6);
  const cVisaEnd = findCol(['срок окончания визы', 'vize bitiş'], 7);
  const cVisaType = findCol(['вид визы'], 8);
  const cVisaMult = findCol(['кратность'], 9);
  const cRoute = findCol(['маршрут'], 10);
  const cDocType = findCol(['тип документа'], 11);
  const cPassport = findCol(['паспорт'], 12);
  const cPassIssue = findCol(['дата выдачи паспорта'], 13);
  const cPassExp = findCol(['дата окончания действия паспорта'], 14);
  const cLatLast = findCol(['фамилия лат'], 18);
  const cLatFirst = findCol(['имя лат'], 19);
  const cLatMid = findCol(['отчество лат'], 20);
  const cDob = findCol(['дата рождения'], 21);
  const cGender = findCol(['пол'], 22);
  const cCit = findCol(['гражданство'], 23);
  const cBirthCountry = findCol(['страна рождения'], 24);
  const cBirthPlace = findCol(['место рождения'], 25);
  const cAbroadCountry = 26;
  const cAbroadAddr = findCol(['адрес проживания'], 27);
  const cConsulCountry = 28;
  const cConsulCity = findCol(['адрес получения визы'], 29);
  const cStayCountry = 30;
  const cDestCity = findCol(['адрес предпологаемого', 'адрес предполагаемого', 'пребывания'], 31);
  const cCategory = findCol(['категория иг', 'категория'], 32);
  const cComments = findCol(['комментар'], 33);

  const upsertStmt = db.prepare(`
    INSERT INTO invitation_applications (
      dedup_key, row_no, batch_row_no, sicil_no, fio_kiril, fio_latin, opis_no,
      app_date, app_date_iso, entry_from, entry_from_iso, visa_end, visa_type, visa_multiplicity,
      route_cities, doc_type, passport_no, passport_last3, passport_issue_date, passport_expiry_date,
      birth_date, gender, citizenship, birth_country, birth_place, abroad_country, abroad_address,
      consulate_country, consulate_city, stay_country, destination_city, ig_category, comments,
      source_type, created_by, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      'excel', ?, ?
    )
    ON CONFLICT(dedup_key) DO UPDATE SET
      row_no = excluded.row_no,
      batch_row_no = excluded.batch_row_no,
      sicil_no = CASE WHEN excluded.sicil_no != '' THEN excluded.sicil_no ELSE invitation_applications.sicil_no END,
      fio_kiril = excluded.fio_kiril,
      fio_latin = CASE WHEN excluded.fio_latin != '' THEN excluded.fio_latin ELSE invitation_applications.fio_latin END,
      opis_no = CASE WHEN excluded.opis_no != '' THEN excluded.opis_no ELSE invitation_applications.opis_no END,
      app_date = CASE WHEN excluded.app_date != '' THEN excluded.app_date ELSE invitation_applications.app_date END,
      app_date_iso = CASE WHEN excluded.app_date_iso != '' THEN excluded.app_date_iso ELSE invitation_applications.app_date_iso END,
      entry_from = excluded.entry_from,
      entry_from_iso = excluded.entry_from_iso,
      visa_end = excluded.visa_end,
      visa_type = excluded.visa_type,
      visa_multiplicity = excluded.visa_multiplicity,
      route_cities = excluded.route_cities,
      passport_no = excluded.passport_no,
      passport_last3 = excluded.passport_last3,
      passport_issue_date = excluded.passport_issue_date,
      passport_expiry_date = excluded.passport_expiry_date,
      birth_date = excluded.birth_date,
      citizenship = excluded.citizenship,
      birth_place = excluded.birth_place,
      consulate_city = excluded.consulate_city,
      destination_city = excluded.destination_city,
      ig_category = excluded.ig_category,
      comments = CASE WHEN excluded.comments != '' THEN excluded.comments ELSE invitation_applications.comments END,
      updated_at = excluded.updated_at
  `);

  const existingKeys = new Set<string>(
    (db.prepare('SELECT dedup_key FROM invitation_applications').all() as { dedup_key: string }[]).map(
      (x) => x.dedup_key
    )
  );

  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!row || row.length === 0) {
        skippedCount++;
        continue;
      }

      const fioKiril = cleanStr(row[cFioKiril]);
      const { full: passportNo, last3: passportLast3 } = cleanPassport(row[cPassport]);
      if (!fioKiril && !passportNo) {
        skippedCount++;
        continue;
      }

      const sicilNo = cleanStr(row[cSicil]).replace(/\.0$/, '');
      const opisNo = cleanStr(row[cOpis]).replace(/\.0$/, '');
      const appDate = normalizeMessyDate(row[cAppDate]);
      const entryFrom = normalizeMessyDate(row[cEntryFrom]);
      const visaEnd = normalizeMessyDate(row[cVisaEnd]);
      const passIssue = normalizeMessyDate(row[cPassIssue]);
      const passExp = normalizeMessyDate(row[cPassExp]);
      const dob = normalizeMessyDate(row[cDob]);

      const fioLatin = [cleanStr(row[cLatLast]), cleanStr(row[cLatFirst]), cleanStr(row[cLatMid])]
        .filter(Boolean)
        .join(' ');

      const rowNo = Number(row[cRowNo]) || r;
      const batchRowNo = Number(row[cBatchNo]) || 0;

      // Stable dedup key so re-uploading the shared-folder Excel updates existing rows cleanly
      const dedupKey = passportNo
        ? `P:${passportNo}|E:${entryFrom.iso || appDate.iso || rowNo}|O:${opisNo}`
        : `N:${fioKiril.toUpperCase()}|D:${dob.iso}|R:${rowNo}`;

      const isUpdate = existingKeys.has(dedupKey);
      upsertStmt.run(
        dedupKey,
        rowNo,
        batchRowNo,
        sicilNo,
        fioKiril,
        fioLatin,
        opisNo,
        appDate.display,
        appDate.iso,
        entryFrom.display,
        entryFrom.iso,
        visaEnd.display,
        cleanStr(row[cVisaType]),
        cleanStr(row[cVisaMult]),
        cleanStr(row[cRoute]),
        cleanStr(row[cDocType]),
        passportNo,
        passportLast3,
        passIssue.display,
        passExp.display,
        dob.display,
        cleanStr(row[cGender]),
        cleanStr(row[cCit]),
        cleanStr(row[cBirthCountry]),
        cleanStr(row[cBirthPlace]),
        cleanStr(row[cAbroadCountry]),
        cleanStr(row[cAbroadAddr]),
        cleanStr(row[cConsulCountry]),
        cleanStr(row[cConsulCity]),
        cleanStr(row[cStayCountry]),
        cleanStr(row[cDestCity]),
        normalizeCategoryLabel(cleanStr(row[cCategory])),
        cleanStr(row[cComments]),
        actorName,
        nowIso
      );

      if (isUpdate) updatedCount++;
      else {
        importedCount++;
        existingKeys.add(dedupKey);
      }
    }

    db.exec(`CREATE TABLE IF NOT EXISTS system_info (key TEXT PRIMARY KEY, value TEXT);`);
    db.prepare('INSERT OR REPLACE INTO system_info (key, value) VALUES (?, ?)').run(
      'invitations_apps_last_file',
      fileName
    );
    db.prepare('INSERT OR REPLACE INTO system_info (key, value) VALUES (?, ?)').run(
      'invitations_apps_last_updated',
      new Date().toLocaleString('tr-TR')
    );

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  syncApplicationsWithPersonnelAndMvd(db);

  return { importedCount, updatedCount, skippedCount, sheetName };
}

export function syncApplicationsWithPersonnelAndMvd(
  dbInstance?: any,
  options?: { skipPersonnelBackfill?: boolean }
): {
  enrichedSicilCount: number;
  linkedMvdCount: number;
} {
  const db = dbInstance || getDb();
  ensureInvitationApplicationsTable(db);

  let enrichedSicilCount = 0;
  let linkedMvdCount = 0;

  // 1. Backfill missing sicil_no / passport / DOB from personnel & 1C ZUP (lightweight: never parses all_data_json for all rows)
  if (!options?.skipPersonnelBackfill) {
    try {
      const missingSicilApps = db
        .prepare(
          "SELECT id, sicil_no, passport_no, fio_kiril, fio_latin, birth_date, passport_issue_date FROM invitation_applications WHERE sicil_no IS NULL OR TRIM(sicil_no) = '' OR passport_no IS NULL OR TRIM(passport_no) = ''"
        )
        .all() as Array<{
        id: number;
        sicil_no: string;
        passport_no: string;
        fio_kiril: string;
        fio_latin: string;
        birth_date: string;
        passport_issue_date: string;
      }>;

      if (missingSicilApps.length > 0) {
        const pRows = db
          .prepare('SELECT sicil_no, ad_soyad, tam_adi_kiril, pasaport_no, dogum_tarihi FROM personnel')
          .all() as Array<{
          sicil_no: string;
          ad_soyad: string;
          tam_adi_kiril: string;
          pasaport_no: string;
          dogum_tarihi: string;
        }>;

        type EmpBackfill = {
          sicil_no: string;
          fio_latin: string;
          passport_no: string;
          passport_last3: string;
          birth_date: string;
          passport_issue_date: string;
          fromPersonnel?: boolean;
        };

        const empBySicil = new Map<string, EmpBackfill>();
        const empByPassport = new Map<string, EmpBackfill>();
        const empByName = new Map<string, EmpBackfill | 'AMBIGUOUS'>();

        const registerName = (key: string, emp: EmpBackfill) => {
          if (!key) return;
          const existing = empByName.get(key);
          if (!existing) {
            empByName.set(key, emp);
          } else if (existing !== 'AMBIGUOUS' && existing.sicil_no !== emp.sicil_no) {
            empByName.set(key, 'AMBIGUOUS');
          }
        };

        for (const p of pRows) {
          const sicil = cleanStr(p.sicil_no);
          if (!sicil) continue;

          const rawPass = cleanStr(p.pasaport_no);
          const normP = normalizePassportAlnum(rawPass);
          const last3 = normP.length >= 3 ? normP.slice(-3) : normP;
          const emp: EmpBackfill = {
            sicil_no: sicil,
            fio_latin: cleanStr(p.ad_soyad),
            passport_no: rawPass.replace(/\s+/g, '').toUpperCase(),
            passport_last3: last3,
            birth_date: normalizeMessyDate(p.dogum_tarihi).display,
            passport_issue_date: '',
            fromPersonnel: true,
          };

          empBySicil.set(sicil, emp);

          if (normP) {
            empByPassport.set(normP, emp);
            const digits = normP.replace(/[^0-9]/g, '');
            if (digits.length >= 6 && !empByPassport.has(digits)) {
              empByPassport.set(digits, emp);
            }
          }

          registerName(normalizeNameKey(p.tam_adi_kiril), emp);
          registerName(normalizeNameKey(p.ad_soyad), emp);
        }

        // Also check 1C ZUP official list as secondary passport->sicil source
        try {
          const zRows = db
            .prepare(
              "SELECT norm_sicil, tabel_no, fio_kiril, doc_series, doc_no, birth_date, doc_issue_date FROM zup_official_personnel WHERE doc_no IS NOT NULL AND TRIM(doc_no) != ''"
            )
            .all() as Array<{
            norm_sicil: string;
            tabel_no: string;
            fio_kiril: string;
            doc_series: string;
            doc_no: string;
            birth_date: string;
            doc_issue_date: string;
          }>;
          for (const z of zRows) {
            const sicil = cleanStr(z.norm_sicil || z.tabel_no);
            if (!sicil) continue;
            const fullP = `${cleanStr(z.doc_series)}${cleanStr(z.doc_no)}`.replace(/\s+/g, '').toUpperCase();
            const normP = normalizePassportAlnum(fullP);
            if (!normP) continue;
            const emp: EmpBackfill = {
              sicil_no: sicil,
              fio_latin: '',
              passport_no: fullP,
              passport_last3: normP.length >= 3 ? normP.slice(-3) : normP,
              birth_date: normalizeMessyDate(z.birth_date).display,
              passport_issue_date: normalizeMessyDate(z.doc_issue_date).display,
            };
            if (!empBySicil.has(sicil)) empBySicil.set(sicil, emp);
            if (!empByPassport.has(normP)) empByPassport.set(normP, emp);
            const digits = normP.replace(/[^0-9]/g, '');
            if (digits.length >= 6 && !empByPassport.has(digits)) empByPassport.set(digits, emp);
          }
        } catch {}

        // Targeted lookup for passport series & issue date ONLY for the few matched personnel rows
        const getPersonnelJsonStmt = db.prepare(
          'SELECT all_data_json FROM personnel WHERE sicil_no = ? LIMIT 1'
        );
        const updFull = db.prepare(
          `UPDATE invitation_applications
           SET sicil_no = CASE WHEN TRIM(COALESCE(sicil_no, '')) = '' THEN ? ELSE sicil_no END,
               fio_latin = CASE WHEN TRIM(COALESCE(fio_latin, '')) = '' THEN ? ELSE fio_latin END,
               passport_no = CASE WHEN TRIM(COALESCE(passport_no, '')) = '' THEN ? ELSE passport_no END,
               passport_last3 = CASE WHEN TRIM(COALESCE(passport_last3, '')) = '' THEN ? ELSE passport_last3 END,
               birth_date = CASE WHEN TRIM(COALESCE(birth_date, '')) = '' THEN ? ELSE birth_date END,
               passport_issue_date = CASE WHEN TRIM(COALESCE(passport_issue_date, '')) = '' THEN ? ELSE passport_issue_date END
           WHERE id = ?`
        );

        for (const app of missingSicilApps) {
          const appSicil = cleanStr(app.sicil_no);
          const cp = normalizePassportAlnum(app.passport_no);
          const digits = cp.replace(/[^0-9]/g, '');
          let found: EmpBackfill | undefined =
            (appSicil ? empBySicil.get(appSicil) : undefined) ||
            (cp ? empByPassport.get(cp) : undefined) ||
            (digits.length >= 6 ? empByPassport.get(digits) : undefined);

          if (!found && !cp) {
            const byKiril = empByName.get(normalizeNameKey(app.fio_kiril));
            const byLatin = empByName.get(normalizeNameKey(app.fio_latin));
            if (byKiril && byKiril !== 'AMBIGUOUS') found = byKiril;
            else if (byLatin && byLatin !== 'AMBIGUOUS') found = byLatin;
          }

          if (found) {
            let finalPass = found.passport_no;
            let finalLast3 = found.passport_last3;
            let finalIssue = found.passport_issue_date;

            if (found.fromPersonnel && (!cleanStr(app.passport_no) || !cleanStr(app.passport_issue_date))) {
              try {
                const jRow = getPersonnelJsonStmt.get(found.sicil_no) as { all_data_json?: string } | undefined;
                if (jRow?.all_data_json) {
                  const j = JSON.parse(jRow.all_data_json);
                  const pSerie = cleanStr(j['Pasaport Seri No']);
                  if (pSerie && finalPass && !finalPass.toUpperCase().startsWith(pSerie.toUpperCase())) {
                    finalPass = `${pSerie}${finalPass}`;
                    const np = normalizePassportAlnum(finalPass);
                    finalLast3 = np.length >= 3 ? np.slice(-3) : np;
                  }
                  const iss = normalizeMessyDate(j['Pasaport Düzenleme Tarihi']).display;
                  if (iss) finalIssue = iss;
                }
              } catch {}
            }

            const needsSicil = !appSicil && Boolean(found.sicil_no);
            const needsPass = !cleanStr(app.passport_no) && Boolean(finalPass);
            const needsDob = !cleanStr(app.birth_date) && Boolean(found.birth_date);
            const needsIssue = !cleanStr(app.passport_issue_date) && Boolean(finalIssue);
            if (needsSicil || needsPass || needsDob || needsIssue) {
              updFull.run(
                found.sicil_no,
                found.fio_latin,
                finalPass,
                finalLast3,
                found.birth_date,
                finalIssue,
                app.id
              );
              enrichedSicilCount++;
            }
          }
        }
      }
    } catch {
      // ignore if personnel missing
    }
  }

  // 2. Link incoming MVD invitations (mvd_invitations) to invitation_applications
  try {
    const mvdExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='mvd_invitations'")
      .get();
    if (mvdExists) {
      type MvdLite = {
        id: number;
        invitation_no: string;
        petition_date: string;
        passport_last3: string;
        birth_date: string;
        passport_issue_date: string;
        entry_from: string;
        stay_until: string;
        purpose_of_entry: string;
        matched_sicil_no: string;
        matched_name: string;
        matched_kiril_name: string;
        matched_passport_full: string;
        match_confidence: string;
        pdf_filename: string;
        email_received_display: string;
        email_received_iso: string;
      };

      type AppLite = {
        id: number;
        sicil_no: string;
        fio_kiril: string;
        fio_latin: string;
        passport_no: string;
        passport_last3: string;
        birth_date: string;
        passport_issue_date: string;
        app_date: string;
        entry_from: string;
        visa_end: string;
        destination_city: string;
        matched_invitation_no: string;
        matched_pdf_filename: string;
        matched_received_date: string;
        // Precomputed normalized fields
        normSicil: string;
        normFullPass: string;
        normLast3: string;
        normDob: string;
        normIssue: string;
        normKirilKey: string;
        normLatinKey: string;
      };

      const mvdRows = db
        .prepare(
          `SELECT id, invitation_no, petition_date, passport_last3, birth_date, passport_issue_date,
                  entry_from, stay_until, purpose_of_entry, matched_sicil_no, matched_name,
                  matched_kiril_name, matched_passport_full, match_confidence,
                  pdf_filename, email_received_display, email_received_iso
           FROM mvd_invitations
           ORDER BY id DESC`
        )
        .all() as MvdLite[];

      const rawApps = db
        .prepare(
          `SELECT id, sicil_no, fio_kiril, fio_latin, passport_no, passport_last3,
                  birth_date, passport_issue_date, app_date, entry_from, visa_end,
                  destination_city, matched_invitation_no, matched_pdf_filename, matched_received_date
           FROM invitation_applications
           ORDER BY id DESC`
        )
        .all() as Array<Omit<AppLite, 'normSicil' | 'normFullPass' | 'normLast3' | 'normDob' | 'normIssue' | 'normKirilKey' | 'normLatinKey'>>;

      const appRows: AppLite[] = rawApps.map((a) => {
        const normFullPass = normalizePassportAlnum(a.passport_no);
        const normP3Col = normalizePassportAlnum(a.passport_last3);
        const normLast3 =
          normFullPass.length >= 3
            ? normFullPass.slice(-3)
            : normP3Col.length >= 3
              ? normP3Col.slice(-3)
              : normP3Col;
        return {
          ...a,
          normSicil: cleanStr(a.sicil_no),
          normFullPass,
          normLast3,
          normDob: normalizeMessyDate(a.birth_date).display,
          normIssue: normalizeMessyDate(a.passport_issue_date).display,
          normKirilKey: normalizeNameKey(a.fio_kiril),
          normLatinKey: normalizeNameKey(a.fio_latin),
        };
      });

      // Build fast lookup indexes over applications
      const bySicil = new Map<string, AppLite[]>();
      const byLast3 = new Map<string, AppLite[]>();
      const byFullPass = new Map<string, AppLite[]>();
      const byDob = new Map<string, AppLite[]>();
      const byNameKey = new Map<string, AppLite[]>();

      const pushIdx = (map: Map<string, AppLite[]>, key: string, item: AppLite) => {
        if (!key) return;
        const arr = map.get(key);
        if (arr) arr.push(item);
        else map.set(key, [item]);
      };

      for (const app of appRows) {
        pushIdx(bySicil, app.normSicil, app);
        pushIdx(byLast3, app.normLast3, app);
        pushIdx(byFullPass, app.normFullPass, app);
        pushIdx(byDob, app.normDob, app);
        pushIdx(byNameKey, app.normKirilKey, app);
        pushIdx(byNameKey, app.normLatinKey, app);
      }

      type CandidatePair = {
        mvd: MvdLite;
        app: AppLite;
        identityScore: number;
        periodBonus: number;
        totalScore: number;
        entryDiff: number | null;
      };

      const candidatePairs: CandidatePair[] = [];

      for (const mvd of mvdRows) {
        const mTail = normalizePassportAlnum(mvd.passport_last3);
        const mTail3 = mTail.length >= 3 ? mTail.slice(-3) : mTail;
        const mFullPass = normalizePassportAlnum(mvd.matched_passport_full);
        const mDob = normalizeMessyDate(mvd.birth_date).display;
        const mIssue = normalizeMessyDate(mvd.passport_issue_date).display;
        const mSicil = cleanStr(mvd.matched_sicil_no);
        const mKirilKey = normalizeNameKey(mvd.matched_kiril_name);
        const mLatinKey = normalizeNameKey(mvd.matched_name);
        const isFamilyInv = String(mvd.purpose_of_entry || '')
          .toUpperCase()
          .includes('ЧЛЕН СЕМЬИ');

        const candMap = new Map<number, AppLite>();
        const addAll = (list?: AppLite[]) => {
          if (!list) return;
          for (const a of list) candMap.set(a.id, a);
        };
        if (mSicil) addAll(bySicil.get(mSicil));
        if (mTail3) addAll(byLast3.get(mTail3));
        if (mFullPass) addAll(byFullPass.get(mFullPass));
        if (mDob) addAll(byDob.get(mDob));
        if (mKirilKey) addAll(byNameKey.get(mKirilKey));
        if (mLatinKey) addAll(byNameKey.get(mLatinKey));

        for (const app of Array.from(candMap.values())) {
          const fullPassMatch = Boolean(
            mFullPass && mFullPass.length >= 6 && app.normFullPass && mFullPass === app.normFullPass
          );
          const tailMatch = Boolean(
            mTail &&
              ((app.normFullPass && mTail.length >= 3 && app.normFullPass.endsWith(mTail)) ||
                (mTail3 && app.normLast3 && mTail3 === app.normLast3))
          );
          const dobMatch = Boolean(mDob && app.normDob && mDob === app.normDob);
          const dobContradicts = Boolean(mDob && app.normDob && mDob !== app.normDob);
          const issueMatch = Boolean(mIssue && app.normIssue && mIssue === app.normIssue);
          const sicilMatch = Boolean(mSicil && app.normSicil && mSicil === app.normSicil);
          const nameMatch =
            namesStronglyMatch(mvd.matched_kiril_name, app.fio_kiril) ||
            namesStronglyMatch(mvd.matched_name, app.fio_latin);

          // Prevent a family-member invitation linked to an employee's sicil from marking the employee's own work application as arrived
          if (isFamilyInv && dobContradicts && !fullPassMatch && !tailMatch) {
            continue;
          }

          let identityScore = 0;
          if (fullPassMatch) {
            identityScore += 90;
          } else if (tailMatch) {
            identityScore += 45;
          }
          if (dobMatch) identityScore += 45;
          if (issueMatch) identityScore += 40;

          if (sicilMatch) {
            if (mvd.match_confidence === 'MANUAL' && !isFamilyInv) {
              identityScore += 95;
            } else if (!dobContradicts) {
              identityScore += 85;
            } else {
              identityScore += 50;
            }
          }

          if (nameMatch) {
            if (!app.normFullPass && !app.normDob && !isFamilyInv) {
              identityScore += 85;
            } else {
              identityScore += 30;
            }
          }

          if (identityScore < 80) continue;

          // Date-period tie-breaker so workers with multiple applications pair with the matching visa period
          let periodBonus = 0;
          const entryDiff = dateDiffDays(mvd.entry_from, app.entry_from);
          if (entryDiff !== null) {
            if (entryDiff === 0) periodBonus += 45;
            else if (entryDiff <= 15) periodBonus += 32;
            else if (entryDiff <= 45) periodBonus += 18;
            else if (entryDiff <= 90) periodBonus += 6;
          }
          const endDiff = dateDiffDays(mvd.stay_until, app.visa_end);
          if (endDiff !== null) {
            if (endDiff === 0) periodBonus += 35;
            else if (endDiff <= 15) periodBonus += 22;
            else if (endDiff <= 45) periodBonus += 10;
          }
          const petDiff = dateDiffDays(mvd.petition_date, app.app_date);
          if (petDiff !== null) {
            if (petDiff === 0) periodBonus += 20;
            else if (petDiff <= 10) periodBonus += 12;
          }

          candidatePairs.push({
            mvd,
            app,
            identityScore,
            periodBonus,
            totalScore: identityScore + periodBonus,
            entryDiff,
          });
        }
      }

      // Greedy 1-to-1 assignment: once identityScore >= 80 confirms same person,
      // prioritize exact visa period match (entry_from / stay_until / petition_date) FIRST
      // so a newer invitation never gets stolen by an older application of the same worker!
      candidatePairs.sort((a, b) => {
        if (b.periodBonus !== a.periodBonus) return b.periodBonus - a.periodBonus;
        if (b.identityScore !== a.identityScore) return b.identityScore - a.identityScore;
        if (b.mvd.id !== a.mvd.id) return b.mvd.id - a.mvd.id;
        return b.app.id - a.app.id;
      });

      const assignedByAppId = new Map<number, MvdLite>();
      const usedMvdIds = new Set<number>();

      for (const pair of candidatePairs) {
        if (usedMvdIds.has(pair.mvd.id)) continue;
        if (assignedByAppId.has(pair.app.id)) continue;
        usedMvdIds.add(pair.mvd.id);
        assignedByAppId.set(pair.app.id, pair.mvd);
      }

      // Second pass: if duplicate application rows exist for the SAME worker & SAME trip period (within 7 days),
      // mark the duplicate row as arrived with the same invitation too so it doesn't stay stuck on "Bekleniyor"
      for (const pair of candidatePairs) {
        if (assignedByAppId.has(pair.app.id)) continue;
        if (pair.identityScore >= 85 && pair.entryDiff !== null && pair.entryDiff <= 7) {
          assignedByAppId.set(pair.app.id, pair.mvd);
        }
      }

      const updates: Array<{ id: number; invNo: string; pdf: string; rec: string }> = [];

      for (const app of appRows) {
        const matchedMvd = assignedByAppId.get(app.id);
        if (matchedMvd) {
          const nextInvNo = cleanStr(matchedMvd.invitation_no);
          const nextPdf = matchedMvd.pdf_filename || '';
          const nextRec =
            matchedMvd.email_received_display || matchedMvd.email_received_iso || '';
          if (
            app.matched_invitation_no !== nextInvNo ||
            app.matched_pdf_filename !== nextPdf ||
            app.matched_received_date !== nextRec
          ) {
            updates.push({ id: app.id, invNo: nextInvNo, pdf: nextPdf, rec: nextRec });
          }
          linkedMvdCount++;
        } else if (mvdRows.length > 0 && app.matched_invitation_no) {
          // Clear stale or reassigned link (e.g. invitation moved from older application row to true matching period)
          updates.push({ id: app.id, invNo: '', pdf: '', rec: '' });
        }
      }

      if (updates.length > 0) {
        const updAppLink = db.prepare(
          'UPDATE invitation_applications SET matched_invitation_no = ?, matched_pdf_filename = ?, matched_received_date = ? WHERE id = ?'
        );
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const u of updates) {
            updAppLink.run(u.invNo, u.pdf, u.rec, u.id);
          }
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {}
          throw err;
        }
      }
    }
  } catch {
    // ignore
  }

  return { enrichedSicilCount, linkedMvdCount };
}

export function findApplicationMatchForMvdPdf(
  fields: {
    passport_last3?: string;
    birth_date?: string;
    passport_issue_date?: string;
  },
  dbInstance?: any
): {
  sicil_no: string;
  fio_latin: string;
  fio_kiril: string;
  passport_no: string;
  birth_date: string;
  passport_issue_date: string;
  citizenship: string;
  destination_city: string;
  opis_no: string;
  score: number;
  reasons: string[];
} | null {
  try {
    const db = dbInstance || getDb();
    ensureInvitationApplicationsTable(db);

    const normTail = normalizePassportAlnum(fields.passport_last3);
    const last3 = normTail.length >= 3 ? normTail.slice(-3) : normTail;
    const dob = normalizeMessyDate(fields.birth_date).display;
    const issue = normalizeMessyDate(fields.passport_issue_date).display;
    if (!last3) return null;

    const candidates = db
      .prepare('SELECT * FROM invitation_applications WHERE UPPER(passport_last3) = ? ORDER BY id DESC')
      .all(last3) as any[];

    let best: any = null;
    let bestScore = 0;
    let bestReasons: string[] = [];

    for (const c of candidates) {
      const cFullPass = normalizePassportAlnum(c.passport_no);
      if (normTail.length > 3 && cFullPass && !cFullPass.endsWith(normTail)) {
        continue;
      }

      let score = normTail.length > 3 ? 45 : 40;
      const reasons = [`Başvuru Listesi Pasaport (*${normTail})`];
      const cDob = normalizeMessyDate(c.birth_date).display;
      const cIssue = normalizeMessyDate(c.passport_issue_date).display;
      if (dob && cDob === dob) {
        score += 45;
        reasons.push(`Doğum Tarihi (${dob})`);
      }
      if (issue && cIssue === issue) {
        score += 45;
        reasons.push(`Pasaport Veriliş (${issue})`);
      }
      if (score >= 80 && score > bestScore) {
        bestScore = score;
        best = c;
        bestReasons = reasons;
      }
    }

    if (!best) return null;
    return {
      sicil_no: cleanStr(best.sicil_no),
      fio_latin: cleanStr(best.fio_latin) || cleanStr(best.fio_kiril),
      fio_kiril: cleanStr(best.fio_kiril),
      passport_no: cleanStr(best.passport_no),
      birth_date: cleanStr(best.birth_date),
      passport_issue_date: cleanStr(best.passport_issue_date),
      citizenship: cleanStr(best.citizenship),
      destination_city: cleanStr(best.destination_city),
      opis_no: cleanStr(best.opis_no),
      score: bestScore,
      reasons: bestReasons,
    };
  } catch {
    return null;
  }
}

export function upsertManualInvitationApplication(
  input: {
    id?: number;
    sicil_no?: string;
    fio_kiril: string;
    fio_latin?: string;
    opis_no?: string;
    app_date?: string;
    entry_from?: string;
    visa_end?: string;
    visa_multiplicity?: string;
    passport_no: string;
    passport_issue_date?: string;
    passport_expiry_date?: string;
    birth_date?: string;
    gender?: string;
    citizenship?: string;
    consulate_city?: string;
    destination_city?: string;
    ig_category?: string;
    comments?: string;
  },
  actorName: string
): { id: number } {
  const db = getDb();
  ensureInvitationApplicationsTable(db);

  const { full: passportNo, last3 } = cleanPassport(input.passport_no);
  const fioKiril = cleanStr(input.fio_kiril);
  const fioLatin = cleanStr(input.fio_latin);
  if (!passportNo || (!fioKiril && !fioLatin)) {
    throw new Error('Ad Soyad ve Pasaport No zorunludur.');
  }

  const appDate = normalizeMessyDate(input.app_date);
  const entryFrom = normalizeMessyDate(input.entry_from);
  const visaEnd = normalizeMessyDate(input.visa_end);
  const passIssue = normalizeMessyDate(input.passport_issue_date);
  const passExp = normalizeMessyDate(input.passport_expiry_date);
  const dob = normalizeMessyDate(input.birth_date);
  const nowIso = new Date().toISOString();

  let targetId = Number(input.id) || 0;
  if (targetId > 0) {
    db.prepare(
      `UPDATE invitation_applications SET
         sicil_no = ?, fio_kiril = ?, fio_latin = ?, opis_no = ?,
         app_date = ?, app_date_iso = ?, entry_from = ?, entry_from_iso = ?,
         visa_end = ?, visa_multiplicity = ?, passport_no = ?, passport_last3 = ?,
         passport_issue_date = ?, passport_expiry_date = ?, birth_date = ?,
         gender = ?, citizenship = ?, consulate_city = ?, destination_city = ?,
         ig_category = ?, comments = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      cleanStr(input.sicil_no),
      fioKiril || fioLatin,
      fioLatin,
      cleanStr(input.opis_no),
      appDate.display,
      appDate.iso,
      entryFrom.display,
      entryFrom.iso,
      visaEnd.display,
      cleanStr(input.visa_multiplicity) || 'МНОГОКРАТНАЯ',
      passportNo,
      last3,
      passIssue.display,
      passExp.display,
      dob.display,
      cleanStr(input.gender) || 'мужской',
      cleanStr(input.citizenship),
      cleanStr(input.consulate_city),
      cleanStr(input.destination_city),
      normalizeCategoryLabel(cleanStr(input.ig_category)),
      cleanStr(input.comments),
      nowIso,
      targetId
    );
  } else {
    const dedupKey = `M:${passportNo}|E:${entryFrom.iso || appDate.iso || Date.now()}`;
    const info = db
      .prepare(
        `INSERT INTO invitation_applications (
           dedup_key, sicil_no, fio_kiril, fio_latin, opis_no,
           app_date, app_date_iso, entry_from, entry_from_iso,
           visa_end, visa_type, visa_multiplicity, doc_type,
           passport_no, passport_last3, passport_issue_date, passport_expiry_date,
           birth_date, gender, citizenship, consulate_city, destination_city,
           ig_category, comments, source_type, created_by, updated_at
         ) VALUES (
           ?, ?, ?, ?, ?,
           ?, ?, ?, ?,
           ?, 'ОБЫКНОВЕННАЯ РАБОЧАЯ', ?, 'Иностранный паспорт',
           ?, ?, ?, ?,
           ?, ?, ?, ?, ?,
           ?, ?, 'manual', ?, ?
         )`
      )
      .run(
        dedupKey,
        cleanStr(input.sicil_no),
        fioKiril || fioLatin,
        fioLatin,
        cleanStr(input.opis_no),
        appDate.display,
        appDate.iso,
        entryFrom.display,
        entryFrom.iso,
        visaEnd.display,
        cleanStr(input.visa_multiplicity) || 'МНОГОКРАТНАЯ',
        passportNo,
        last3,
        passIssue.display,
        passExp.display,
        dob.display,
        cleanStr(input.gender) || 'мужской',
        cleanStr(input.citizenship),
        cleanStr(input.consulate_city),
        cleanStr(input.destination_city),
        normalizeCategoryLabel(cleanStr(input.ig_category)),
        cleanStr(input.comments),
        actorName,
        nowIso
      );
    targetId = Number(info.lastInsertRowid);
  }

  syncApplicationsWithPersonnelAndMvd(db);
  return { id: targetId };
}

export function deleteInvitationApplication(id: number): void {
  const db = getDb();
  ensureInvitationApplicationsTable(db);
  db.prepare('DELETE FROM invitation_applications WHERE id = ?').run(id);
}

export function getInvitationApplicationsPayload(options?: { skipSync?: boolean }) {
  const db = getDb();
  ensureInvitationApplicationsTable(db);

  // Keep application statuses automatically synchronized with incoming MVD invitations.
  // Personnel backfill is throttled to once per 5 min on GET; MVD PDF linking runs every time (<20ms).
  if (!options?.skipSync) {
    try {
      const gState = globalThis as Record<string, any>;
      const nowMs = Date.now();
      const shouldBackfill =
        !gState.__ponderaInvAppsLastBackfillMs ||
        nowMs - Number(gState.__ponderaInvAppsLastBackfillMs) > 5 * 60 * 1000;
      syncApplicationsWithPersonnelAndMvd(db, { skipPersonnelBackfill: !shouldBackfill });
      if (shouldBackfill) {
        gState.__ponderaInvAppsLastBackfillMs = nowMs;
      }
    } catch {}
  }

  const rawRows = db
    .prepare("SELECT * FROM invitation_applications ORDER BY COALESCE(NULLIF(app_date_iso, ''), NULLIF(entry_from_iso, ''), updated_at) DESC, id DESC")
    .all() as any[];

  const todayMs = Date.now();
  const citiesSet = new Set<string>();
  const citizenshipSet = new Set<string>();

  let arrivedCount = 0;
  let waitingCount = 0;
  let overdueCount = 0;
  let vksCount = 0;
  let quotaCount = 0;
  let withSicilCount = 0;

  const data: InvitationApplicationRecord[] = rawRows.map((r) => {
    const hasArrived = Boolean(cleanStr(r.matched_invitation_no));
    let waitingDays: number | null = null;
    if (r.app_date_iso) {
      const appMs = Date.parse(`${r.app_date_iso}T00:00:00Z`);
      if (!Number.isNaN(appMs)) {
        waitingDays = Math.max(0, Math.floor((todayMs - appMs) / 86400000));
      }
    }

    let statusKey: InvitationApplicationRecord['status_key'] = 'NO_DATE';
    if (hasArrived) {
      statusKey = 'ARRIVED';
      arrivedCount++;
    } else if (waitingDays !== null) {
      if (waitingDays > 30) {
        statusKey = 'OVERDUE';
        overdueCount++;
      } else {
        statusKey = 'WAITING';
      }
      waitingCount++;
    } else {
      waitingCount++;
      statusKey = 'NO_DATE';
    }

    if (r.ig_category === 'VKS') vksCount++;
    else quotaCount++;
    if (cleanStr(r.sicil_no)) withSicilCount++;
    if (cleanStr(r.destination_city)) citiesSet.add(cleanStr(r.destination_city));
    if (cleanStr(r.citizenship)) citizenshipSet.add(cleanStr(r.citizenship));

    return {
      ...r,
      waiting_days: waitingDays,
      status_key: statusKey,
    };
  });

  const lastFileRow = db
    .prepare("SELECT value FROM system_info WHERE key = 'invitations_apps_last_file'")
    .get() as { value?: string } | undefined;
  const lastUpdRow = db
    .prepare("SELECT value FROM system_info WHERE key = 'invitations_apps_last_updated'")
    .get() as { value?: string } | undefined;

  return {
    summary: {
      total: data.length,
      arrivedCount,
      waitingCount,
      overdueCount,
      vksCount,
      quotaCount,
      withSicilCount,
      lastFileName: lastFileRow?.value || '',
      lastUpdatedAt: lastUpdRow?.value || '',
    },
    filterOptions: {
      cities: Array.from(citiesSet).sort((a, b) => a.localeCompare(b, 'ru')),
      citizenships: Array.from(citizenshipSet).sort((a, b) => a.localeCompare(b, 'ru')),
    },
    data,
  };
}
