import { NextResponse } from 'next/server';
import { getSessionUserFromRequest } from '@/lib/auth';
import { getEbaSyncConfig } from '@/lib/ebaSyncManager';
import {
  getEbaScansSyncConfig,
  getEbaScansSyncStatus,
  resetEbaScansSyncLock,
  saveEbaScansSyncConfig,
  startEbaScansAutoSyncBackground,
} from '@/lib/ebaScansSyncManager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const cfg = getEbaScansSyncConfig();
    const ebaCfg = getEbaSyncConfig();
    const status = getEbaScansSyncStatus();
    return NextResponse.json({
      success: true,
      config: {
        ...cfg,
        hasEbaCredentials: Boolean(ebaCfg.username && ebaCfg.password),
        ebaUsername: ebaCfg.username || '',
      },
      status,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'eBA Evrak Skan senkronizasyon durumu okunamadı.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const sessionUser = getSessionUserFromRequest(request);
    if (sessionUser && sessionUser.role === 'viewer') {
      return NextResponse.json(
        { success: false, message: 'Gözlemci (Viewer) rolünün bu işlem için yetkisi yoktur.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const action = String(body?.action || '').trim();

    if (action === 'save_config') {
      const saved = saveEbaScansSyncConfig(body?.config || {});
      const ebaCfg = getEbaSyncConfig();
      return NextResponse.json({
        success: true,
        message: 'eBA Evrak Skan otomatik zamanlama ayarları kaydedildi.',
        config: {
          ...saved,
          hasEbaCredentials: Boolean(ebaCfg.username && ebaCfg.password),
          ebaUsername: ebaCfg.username || '',
        },
      });
    }

    if (action === 'reset_lock') {
      const status = resetEbaScansSyncLock();
      return NextResponse.json({
        success: true,
        message: 'eBA Evrak Skan kilit durumu sıfırlandı.',
        status,
      });
    }

    if (action === 'run_sync') {
      if (body?.config) {
        saveEbaScansSyncConfig(body.config);
      }
      const maxSicils =
        typeof body?.maxSicils === 'number' && body.maxSicils > 0
          ? Math.floor(body.maxSicils)
          : undefined;
      const batchSize =
        typeof body?.batchSize === 'number' && body.batchSize > 0
          ? Math.min(500, Math.floor(body.batchSize))
          : undefined;
      const force = Boolean(body?.force);
      const triggeredBy = sessionUser?.name || sessionUser?.email || 'Manuel';
      const res = startEbaScansAutoSyncBackground(triggeredBy, { maxSicils, batchSize, force });
      return NextResponse.json({
        success: res.started,
        started: res.started,
        message: res.message,
        status: getEbaScansSyncStatus(),
      });
    }

    return NextResponse.json({ success: false, message: 'Geçersiz işlem.' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'eBA Evrak Skan senkronizasyon isteği başarısız.' },
      { status: 500 }
    );
  }
}
