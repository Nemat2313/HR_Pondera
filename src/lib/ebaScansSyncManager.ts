import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import * as XLSX from 'xlsx';
import { getDb } from '@/lib/db';
import { getEbaSyncConfig, getEbaSyncStatus } from '@/lib/ebaSyncManager';
import {
  ParsedScanRow,
  parseDocumentScansWorksheet,
  saveDocumentScansToDb,
} from '@/lib/documentScansServer';
import { getMoscowTimeParts } from '@/lib/telegramNotifier';

export interface EbaScansSyncConfig {
  autoSyncEnabled: boolean;
  autoSyncTimeMsk: string; // Default: "03:30"
  batchSize: number; // Max 500 per eBA limit
  includePending: boolean;
}

export interface EbaScansSyncStatus {
  isRunning: boolean;
  startedAt: string;
  percent: number;
  stageMessage: string;
  currentBatch: number;
  totalBatches: number;
  processedSicils: number;
  totalSicils: number;
  lastSyncAt: string;
  lastSyncStatus: 'IDLE' | 'RUNNING' | 'SUCCESS' | 'ERROR';
  lastSyncMessage: string;
  lastSyncRowsParsed: number;
  lastSyncTotalInDb: number;
  lastSyncBatchesCompleted: number;
  lastSyncDurationSec: number;
  lastTriggeredBy: string;
  lastAutoDateIso: string;
}

const DEFAULT_CONFIG: EbaScansSyncConfig = {
  autoSyncEnabled: true,
  autoSyncTimeMsk: '03:30',
  batchSize: 500,
  includePending: true,
};

const DEFAULT_STATUS: EbaScansSyncStatus = {
  isRunning: false,
  startedAt: '',
  percent: 0,
  stageMessage: '',
  currentBatch: 0,
  totalBatches: 0,
  processedSicils: 0,
  totalSicils: 0,
  lastSyncAt: '',
  lastSyncStatus: 'IDLE',
  lastSyncMessage: '',
  lastSyncRowsParsed: 0,
  lastSyncTotalInDb: 0,
  lastSyncBatchesCompleted: 0,
  lastSyncDurationSec: 0,
  lastTriggeredBy: '',
  lastAutoDateIso: '',
};

const PROGRESS_FILE = path.join(process.cwd(), 'uploads', 'eba_scans_sync_progress.json');
const STALE_TIMEOUT_MS = 90 * 60 * 1000; // 90 minutes for 12-16 batches of 500

function getSysVal(key: string): string | null {
  try {
    const db = getDb();
    db.exec(`CREATE TABLE IF NOT EXISTS system_info (key TEXT PRIMARY KEY, value TEXT);`);
    const row = db.prepare('SELECT value FROM system_info WHERE key = ?').get(key) as
      | { value?: string }
      | undefined;
    return row?.value ?? null;
  } catch {
    return null;
  }
}

function setSysVal(key: string, val: string): void {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS system_info (key TEXT PRIMARY KEY, value TEXT);`);
  db.prepare(
    `INSERT INTO system_info (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, val);
}

export function getEbaScansSyncConfig(): EbaScansSyncConfig {
  const raw = getSysVal('eba_scans_sync_config_json');
  if (!raw) return { ...DEFAULT_CONFIG };
  try {
    const parsed = JSON.parse(raw);
    const batchRaw = Number(parsed.batchSize);
    const batchSize =
      Number.isFinite(batchRaw) && batchRaw >= 1 ? Math.min(500, Math.floor(batchRaw)) : 500;
    return {
      autoSyncEnabled:
        parsed.autoSyncEnabled !== undefined ? Boolean(parsed.autoSyncEnabled) : true,
      autoSyncTimeMsk: String(parsed.autoSyncTimeMsk || '03:30').trim() || '03:30',
      batchSize,
      includePending:
        parsed.includePending !== undefined ? Boolean(parsed.includePending) : true,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveEbaScansSyncConfig(
  incoming: Partial<EbaScansSyncConfig>
): EbaScansSyncConfig {
  const cur = getEbaScansSyncConfig();
  const batchRaw =
    incoming.batchSize !== undefined ? Number(incoming.batchSize) : cur.batchSize;
  const batchSize =
    Number.isFinite(batchRaw) && batchRaw >= 1 ? Math.min(500, Math.floor(batchRaw)) : 500;
  const merged: EbaScansSyncConfig = {
    autoSyncEnabled:
      incoming.autoSyncEnabled !== undefined
        ? Boolean(incoming.autoSyncEnabled)
        : cur.autoSyncEnabled,
    autoSyncTimeMsk:
      String(incoming.autoSyncTimeMsk ?? cur.autoSyncTimeMsk).trim() || '03:30',
    batchSize,
    includePending:
      incoming.includePending !== undefined
        ? Boolean(incoming.includePending)
        : cur.includePending,
  };
  setSysVal('eba_scans_sync_config_json', JSON.stringify(merged));
  return merged;
}

export function getEbaScansSyncStatus(): EbaScansSyncStatus {
  let st: EbaScansSyncStatus = { ...DEFAULT_STATUS };
  const raw = getSysVal('eba_scans_sync_status_json');
  if (raw) {
    try {
      st = { ...DEFAULT_STATUS, ...JSON.parse(raw) };
    } catch {}
  }

  if (st.isRunning && st.startedAt) {
    const startedMs = Date.parse(st.startedAt);
    if (!Number.isNaN(startedMs) && Date.now() - startedMs > STALE_TIMEOUT_MS) {
      st.isRunning = false;
      st.lastSyncStatus = 'ERROR';
      st.lastSyncMessage = 'Önceki eBA Evrak Skan senkronizasyonu zaman aşımına uğradı.';
      saveEbaScansSyncStatus(st);
    }
  }

  if (st.isRunning && fs.existsSync(PROGRESS_FILE)) {
    try {
      const p = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf-8'));
      if (typeof p.percent === 'number') st.percent = p.percent;
      if (p.message) st.stageMessage = String(p.message);
      if (typeof p.currentBatch === 'number') st.currentBatch = p.currentBatch;
      if (typeof p.totalBatches === 'number') st.totalBatches = p.totalBatches;
      if (typeof p.processedSicils === 'number') st.processedSicils = p.processedSicils;
      if (typeof p.totalSicils === 'number') st.totalSicils = p.totalSicils;
    } catch {}
  }
  return st;
}

function saveEbaScansSyncStatus(next: Partial<EbaScansSyncStatus>): EbaScansSyncStatus {
  const cur = getEbaScansSyncStatus();
  const merged: EbaScansSyncStatus = { ...cur, ...next };
  setSysVal('eba_scans_sync_status_json', JSON.stringify(merged));
  return merged;
}

function resolvePythonBin(): string {
  if (process.platform === 'win32') return 'python';
  const candidates = [
    path.join(process.cwd(), 'venv', 'bin', 'python3'),
    path.join(process.cwd(), 'venv', 'bin', 'python'),
    path.join(process.cwd(), '.venv', 'bin', 'python3'),
    '/usr/bin/python3',
    'python3',
  ];
  for (const c of candidates) {
    if (!c.startsWith('/') || fs.existsSync(c)) return c;
  }
  return 'python3';
}

function collectTargetSicils(includePending: boolean, maxSicils?: number): string[] {
  const db = getDb();
  const whereClause = includePending
    ? `WHERE LOWER(COALESCE(genel_durum, '')) LIKE '%mevcut%'
          OR LOWER(COALESCE(genel_durum, '')) LIKE '%bekleniyor%'
          OR LOWER(COALESCE(genel_durum, '')) LIKE '%sevke%'`
    : `WHERE LOWER(COALESCE(genel_durum, '')) LIKE '%mevcut%'`;

  const rows = db
    .prepare(
      `SELECT TRIM(sicil_no) AS sicil_no
       FROM personnel
       ${whereClause}
       ORDER BY CASE WHEN LOWER(COALESCE(genel_durum, '')) LIKE '%mevcut%' THEN 0 ELSE 1 END, id ASC`
    )
    .all() as Array<{ sicil_no?: string }>;

  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) {
    const s = String(r.sicil_no || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (maxSicils && maxSicils > 0 && out.length >= maxSicils) break;
  }
  return out;
}

export function resetEbaScansSyncLock(): EbaScansSyncStatus {
  return saveEbaScansSyncStatus({
    isRunning: false,
    percent: 0,
    stageMessage: 'Durduruldu / Sıfırlandı.',
    lastSyncStatus: 'IDLE',
  });
}

export function startEbaScansAutoSyncBackground(
  triggeredBy = 'Manuel',
  opts?: { maxSicils?: number; batchSize?: number; force?: boolean }
): { started: boolean; message: string } {
  const ebaCfg = getEbaSyncConfig();
  if (!ebaCfg.username || !ebaCfg.password) {
    return {
      started: false,
      message:
        'eBA kullanıcı adı veya şifre kayıtlı değil. Lütfen önce üstteki Excel Yükle → eBA Otomatik sekmesinden eBA bilgilerini kaydedin.',
    };
  }

  const st = getEbaScansSyncStatus();
  if (st.isRunning && !opts?.force) {
    return {
      started: false,
      message: 'eBA Evrak Skan senkronizasyonu zaten çalışıyor. Lütfen tamamlanmasını bekleyin.',
    };
  }

  const scanCfg = getEbaScansSyncConfig();
  const effectiveBatchSize = Math.max(
    1,
    Math.min(500, opts?.batchSize || scanCfg.batchSize || 500)
  );
  const sicils = collectTargetSicils(scanCfg.includePending, opts?.maxSicils);

  if (sicils.length === 0) {
    return {
      started: false,
      message: 'Veritabanında taranacak mevcut personel sicili bulunamadı.',
    };
  }

  const totalBatches = Math.ceil(sicils.length / effectiveBatchSize);
  const runStamp = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = path.join(process.cwd(), 'uploads', 'eba_scans_batches', `run_${runStamp}`);
  fs.mkdirSync(runDir, { recursive: true });

  try {
    fs.writeFileSync(
      PROGRESS_FILE,
      JSON.stringify({
        percent: 2,
        message: `eBA Evrak Skan otomasyonu başlatılıyor (${sicils.length.toLocaleString('tr-TR')} sicil, ${totalBatches} paket)...`,
        currentBatch: 0,
        totalBatches,
        processedSicils: 0,
        totalSicils: sicils.length,
      }),
      'utf-8'
    );
  } catch {}

  const msk = getMoscowTimeParts();
  saveEbaScansSyncStatus({
    isRunning: true,
    startedAt: new Date().toISOString(),
    percent: 2,
    stageMessage: `eBA Evrak Skan otomasyonu başlatılıyor (${sicils.length.toLocaleString('tr-TR')} sicil, ${totalBatches} paket)...`,
    currentBatch: 0,
    totalBatches,
    processedSicils: 0,
    totalSicils: sicils.length,
    lastSyncStatus: 'RUNNING',
    lastTriggeredBy: triggeredBy,
    lastAutoDateIso: triggeredBy === 'Otomatik Cron' ? msk.dateIso : st.lastAutoDateIso,
  });

  const pyBin = resolvePythonBin();
  const scriptPath = path.join(process.cwd(), 'scripts', 'eba_scans_auto_sync.py');
  const child = spawn(pyBin, [scriptPath], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stdoutBuf = '';
  let stderrBuf = '';
  child.stdout.on('data', (d) => {
    stdoutBuf += d.toString('utf-8');
  });
  child.stderr.on('data', (d) => {
    stderrBuf += d.toString('utf-8');
  });

  child.stdin.write(
    JSON.stringify({
      login_url: ebaCfg.loginUrl,
      username: ebaCfg.username,
      password: ebaCfg.password,
      sicils,
      batch_size: effectiveBatchSize,
      output_dir: runDir,
      progress_file: PROGRESS_FILE,
    })
  );
  child.stdin.end();

  child.on('close', () => {
    try {
      const lines = stdoutBuf.trim().split(/\r?\n/).filter(Boolean);
      const lastLine = lines[lines.length - 1] || '';
      const parsed = lastLine ? JSON.parse(lastLine) : null;

      if (!parsed || !parsed.success || !Array.isArray(parsed.downloadedFiles) || parsed.downloadedFiles.length === 0) {
        const errMsg =
          parsed?.message ||
          stderrBuf.trim().slice(0, 320) ||
          'eBA Evrak Skan dosyaları indirilemedi.';
        saveEbaScansSyncStatus({
          isRunning: false,
          percent: 0,
          stageMessage: errMsg,
          lastSyncStatus: 'ERROR',
          lastSyncMessage: errMsg,
        });
        return;
      }

      const downloadedFiles: string[] = parsed.downloadedFiles;
      const db = getDb();
      const mskNow = getMoscowTimeParts();
      const reportDate = mskNow.dateDisplay;

      let totalParsedRows = 0;
      let totalInserted = 0;
      let totalUpdated = 0;
      let finalDbTotal = 0;
      const allColIndices = new Set<number>();
      const mergedBySicil = new Map<string, ParsedScanRow>();

      for (const filePath of downloadedFiles) {
        if (!fs.existsSync(filePath)) continue;
        const buffer = fs.readFileSync(filePath);
        const wb = XLSX.read(buffer, { type: 'buffer' });
        for (const sheetName of wb.SheetNames) {
          const ws = wb.Sheets[sheetName];
          if (!ws) continue;
          const rawRows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as any[][];
          const res = parseDocumentScansWorksheet(rawRows);
          if (res.records.length === 0) continue;
          for (const idx of res.presentColIndices) allColIndices.add(idx);
          for (const rec of res.records) {
            mergedBySicil.set(rec.sicil_no, rec);
          }
        }
      }

      const mergedRecords = Array.from(mergedBySicil.values());
      const presentCols = Array.from(allColIndices).sort((a, b) => a - b);

      if (mergedRecords.length === 0) {
        saveEbaScansSyncStatus({
          isRunning: false,
          percent: 0,
          stageMessage: 'İndirilen eBA Evrak Skan dosyalarında geçerli kayıt bulunamadı.',
          lastSyncStatus: 'ERROR',
          lastSyncMessage: 'İndirilen eBA Evrak Skan dosyalarında geçerli kayıt bulunamadı.',
        });
        return;
      }

      const label = `Document_Control (eBA Oto • ${downloadedFiles.length}/${parsed.totalBatches || downloadedFiles.length} paket)`;
      const saveRes = saveDocumentScansToDb(
        db,
        mergedRecords,
        presentCols,
        'upsert',
        label,
        reportDate
      );

      totalParsedRows = mergedRecords.length;
      totalInserted = saveRes.insertedCount;
      totalUpdated = saveRes.updatedCount;
      finalDbTotal = saveRes.totalInDb;

      // Clean up temporary batch directory after successful DB import
      try {
        fs.rmSync(runDir, { recursive: true, force: true });
      } catch {}

      const failedCount = Array.isArray(parsed.failedBatches) ? parsed.failedBatches.length : 0;
      const failNote = failedCount > 0 ? ` (${failedCount} paket atlandı)` : '';
      const doneMsg = `eBA Evrak Skan güncellendi (${parsed.durationSec || 0} sn • ${downloadedFiles.length}/${parsed.totalBatches || downloadedFiles.length} paket${failNote}). ${totalParsedRows.toLocaleString('tr-TR')} sicil işlendi (${totalInserted} yeni, ${totalUpdated} güncellendi — toplam DB: ${finalDbTotal.toLocaleString('tr-TR')}).`;

      saveEbaScansSyncStatus({
        isRunning: false,
        percent: 100,
        stageMessage: doneMsg,
        currentBatch: parsed.totalBatches || downloadedFiles.length,
        totalBatches: parsed.totalBatches || downloadedFiles.length,
        processedSicils: sicils.length,
        totalSicils: sicils.length,
        lastSyncAt: `${mskNow.dateDisplay} ${mskNow.timeDisplay}`,
        lastSyncStatus: 'SUCCESS',
        lastSyncMessage: doneMsg,
        lastSyncRowsParsed: totalParsedRows,
        lastSyncTotalInDb: finalDbTotal,
        lastSyncBatchesCompleted: downloadedFiles.length,
        lastSyncDurationSec: Number(parsed.durationSec || 0),
      });
    } catch (err: any) {
      const msg = String(err?.message || 'eBA Evrak Skan aktarım hatası.').slice(0, 320);
      saveEbaScansSyncStatus({
        isRunning: false,
        percent: 0,
        stageMessage: msg,
        lastSyncStatus: 'ERROR',
        lastSyncMessage: msg,
      });
    }
  });

  return {
    started: true,
    message: `eBA Evrak Skan otomatik çekim başlatıldı (${sicils.length.toLocaleString('tr-TR')} sicil • ${totalBatches} paket × ${effectiveBatchSize}).`,
  };
}

export function checkAndRunScheduledEbaScansSync(): { triggered: boolean; reason: string } {
  const ebaCfg = getEbaSyncConfig();
  const scanCfg = getEbaScansSyncConfig();
  if (!scanCfg.autoSyncEnabled || !ebaCfg.username || !ebaCfg.password) {
    return { triggered: false, reason: 'disabled_or_unconfigured' };
  }

  // Avoid running simultaneously with main eBA personnel sync
  const mainEbaSt = getEbaSyncStatus();
  if (mainEbaSt.isRunning) {
    return { triggered: false, reason: 'main_eba_sync_running' };
  }

  const st = getEbaScansSyncStatus();
  if (st.isRunning) {
    return { triggered: false, reason: 'already_running' };
  }

  const msk = getMoscowTimeParts();
  if (st.lastAutoDateIso === msk.dateIso) {
    return { triggered: false, reason: 'already_ran_today' };
  }

  const [targetH, targetM] = (scanCfg.autoSyncTimeMsk || '03:30')
    .split(':')
    .map((n) => parseInt(n, 10) || 0);
  const nowMinutes = msk.hour * 60 + msk.minute;
  const targetMinutes = targetH * 60 + targetM;

  if (nowMinutes >= targetMinutes && nowMinutes <= targetMinutes + 90) {
    const res = startEbaScansAutoSyncBackground('Otomatik Cron');
    return { triggered: res.started, reason: res.message };
  }

  return { triggered: false, reason: 'outside_schedule_window' };
}
