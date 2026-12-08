import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import {
  checkAndSendVks15MinReport,
  sendDailyCompliance915Report,
  sendZupVsRealTelegramReport,
  sendTelegramMessage,
  getMoscowTimeParts,
  claimPendingOutboxMessages,
  markOutboxDelivered,
} from '@/lib/telegramNotifier';
import {
  runScheduledEmailReports,
  sendReportEmailById,
} from '@/lib/emailNotifier';
import {
  ensureVksQuarterlyArchiveAndState,
  isVks15MinNotificationEnabled,
} from '@/lib/vksQuarterManager';
import { checkAndSendQuotaAlerts } from '@/lib/quotaManager';
import {
  sendDailyInvitationsSummaryNotification,
  syncZohoInvitationsIfStale,
} from '@/lib/invitationManager';
import { checkAndRunScheduledEbaSync } from '@/lib/ebaSyncManager';
import { checkAndRunScheduledEbaScansSync } from '@/lib/ebaScansSyncManager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getSystemVal(db: any, key: string): string | null {
  db.exec(`CREATE TABLE IF NOT EXISTS system_info (key TEXT PRIMARY KEY, value TEXT);`);
  const r = db.prepare('SELECT value FROM system_info WHERE key = ?').get(key) as { value?: string } | undefined;
  return r?.value ?? null;
}

function setSystemVal(db: any, key: string, value: string) {
  db.exec(`CREATE TABLE IF NOT EXISTS system_info (key TEXT PRIMARY KEY, value TEXT);`);
  db.prepare(`
    INSERT INTO system_info (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const testMode = (searchParams.get('test') || '').toLowerCase();
    const db = getDb();
    ensureVksQuarterlyArchiveAndState(db);

    if (testMode === 'vks') {
      const vksRes = await checkAndSendVks15MinReport(true);
      return NextResponse.json({
        success: true,
        mode: 'test_vks',
        vksRes,
      });
    }
    if (testMode === 'compliance') {
      const compRes = await sendDailyCompliance915Report(true);
      const emailRes = await sendReportEmailById('daily_compliance');
      return NextResponse.json({
        success: true,
        mode: 'test_compliance',
        compRes,
        emailRes,
      });
    }
    if (testMode === 'zup') {
      const zupRes = await sendZupVsRealTelegramReport(true);
      const emailRes = await sendReportEmailById('zup_vs_real');
      return NextResponse.json({
        success: true,
        mode: 'test_zup',
        zupRes,
        emailRes,
      });
    }
    if (testMode === 'quota') {
      const quotaRes = await checkAndSendQuotaAlerts(true);
      return NextResponse.json({
        success: true,
        mode: 'test_quota',
        quotaRes,
      });
    }
    if (testMode === 'invitations') {
      const invRes = await sendDailyInvitationsSummaryNotification({
        onlyUnnotifiedOrYesterday: false,
        dbInstance: db,
      });
      return NextResponse.json({
        success: true,
        mode: 'test_invitations',
        invRes,
      });
    }
    if (testMode === 'both') {
      const vksRes = await checkAndSendVks15MinReport(true);
      const compRes = await sendDailyCompliance915Report(true);
      const emailRes = await runScheduledEmailReports(true);
      return NextResponse.json({
        success: true,
        mode: 'test_both',
        vksRes,
        compRes,
        emailRes,
      });
    }

    const nowMs = Date.now();
    const msk = getMoscowTimeParts();

    // 0. Always auto-sync Zoho Mail (ikbildirim@pondera.ru) for new MVD Invitation PDFs every 5 minutes
    // (decoupled from the narrow 2-minute quarter-hour window so forwarded invitations are never missed)
    try {
      syncZohoInvitationsIfStale(5 * 60 * 1000, 200, db);
    } catch {}

    // 1. Check 15-minute VKS Notification Report strictly at :00 (60), :15, :30, :45 of each hour
    let vksResult: any = { skipped: true };
    const quarterMin = Math.floor(msk.minute / 15) * 15; // 0, 15, 30, 45
    const currentQuarterSlot = `${msk.dateIso}_${String(msk.hour).padStart(2, '0')}:${String(quarterMin).padStart(2, '0')}`;
    const lastQuarterSlot = getSystemVal(db, 'telegram_vks_last_quarter_slot') || '';
    const isAtQuarterMark = msk.minute % 15 === 0 || msk.minute % 15 === 1;

    if (isAtQuarterMark && lastQuarterSlot !== currentQuarterSlot) {
      setSystemVal(db, 'telegram_vks_last_quarter_slot', currentQuarterSlot);
      setSystemVal(db, 'telegram_vks_last_check_ms', String(nowMs));
      if (isVks15MinNotificationEnabled(db)) {
        vksResult = await checkAndSendVks15MinReport(false);
      } else {
        vksResult = { skipped: true, disabled: true };
      }
    }

    // 1b. Every morning at 09:10–09:14 MSK: send daily summary of yesterday's / new MVD invitations via Email & Telegram
    if (msk.hour === 9 && msk.minute >= 10 && msk.minute <= 14) {
      const lastInvCronDate = getSystemVal(db, 'telegram_invitations_last_daily_date') || '';
      if (lastInvCronDate !== msk.dateIso) {
        setSystemVal(db, 'telegram_invitations_last_daily_date', msk.dateIso);
        try {
          await sendDailyInvitationsSummaryNotification({
            onlyUnnotifiedOrYesterday: true,
            dbInstance: db,
          });
        } catch {}
      }
    }

    // 2. Check Daily 09:15 Moscow Time Document Expiry Report (Telegram)
    const complianceResult = await sendDailyCompliance915Report(false);

    // 3. Check Scheduled Corporate Email Reports (09:15 Compliance, 09:20 ZUP vs Real, 09:30 VKS, 10:00 Turnover)
    const emailScheduleResult = await runScheduledEmailReports(false);

    // 3a. Check Daily Scheduled eBA Auto-Sync (e.g. 02:26 MSK)
    let ebaAutoSyncResult: any = { triggered: false };
    try {
      ebaAutoSyncResult = checkAndRunScheduledEbaSync();
    } catch {}

    // 3a-2. Check Daily Scheduled eBA Scanned Documents Control Auto-Sync (default 03:30 MSK, 500-sicil batches)
    let ebaScansAutoSyncResult: any = { triggered: false };
    try {
      ebaScansAutoSyncResult = checkAndRunScheduledEbaScansSync();
    } catch {}

    // 3b. Threshold-based Low Quota & Expiring ИРС (РНП) Alerts (only sends when critical fingerprint changes)
    let quotaAlertResult: any = { skipped: true };
    if (msk.hour === 9 && msk.minute >= 25 && msk.minute <= 29) {
      const lastQuotaCronDate = getSystemVal(db, 'telegram_quota_last_daily_date') || '';
      if (lastQuotaCronDate !== msk.dateIso) {
        setSystemVal(db, 'telegram_quota_last_daily_date', msk.dateIso);
        quotaAlertResult = await checkAndSendQuotaAlerts(false);
      }
    }

    // 4. Server-side outbox flush: try delivering any previously queued messages directly from the server
    const queuedOnServer = claimPendingOutboxMessages(db);
    if (queuedOnServer.length > 0) {
      const flushedIds: number[] = [];
      for (const item of queuedOnServer) {
        const sendRes = await sendTelegramMessage(item.text || item.html_text);
        if (sendRes.ok) {
          flushedIds.push(item.id);
        }
      }
      if (flushedIds.length > 0) {
        markOutboxDelivered(db, flushedIds);
      }
    }

    return NextResponse.json({
      success: true,
      moscowTime: `${msk.dateDisplay} ${msk.timeDisplay}`,
      vksResult,
      complianceResult,
      emailScheduleResult,
      ebaAutoSyncResult,
      ebaScansAutoSyncResult,
      pendingOutbox: [],
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Telegram cron error' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const db = getDb();

    // Optional secure configuration of Telegram Bot Token & Chat ID in SQLite system_info
    const incomingToken = String(body?.botToken || '').trim();
    const incomingChatId = String(body?.chatId || '').trim();
    let configUpdated = false;
    if (incomingToken && /^\d{8,12}:[A-Za-z0-9_-]{30,50}$/.test(incomingToken)) {
      setSystemVal(db, 'telegram_bot_token', incomingToken);
      configUpdated = true;
    }
    if (incomingChatId && /^-?\d{5,20}$/.test(incomingChatId)) {
      setSystemVal(db, 'telegram_chat_id', incomingChatId);
      configUpdated = true;
    }

    const deliveredIds: number[] = Array.isArray(body?.deliveredIds)
      ? body.deliveredIds.map((x: any) => Number(x)).filter((n: number) => !isNaN(n))
      : [];
    if (deliveredIds.length > 0) {
      markOutboxDelivered(db, deliveredIds);
    }
    return NextResponse.json({
      success: true,
      deliveredCount: deliveredIds.length,
      configUpdated,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Telegram outbox update error' },
      { status: 500 }
    );
  }
}
