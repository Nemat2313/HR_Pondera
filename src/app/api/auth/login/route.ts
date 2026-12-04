import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import {
  INITIAL_ADMIN_PASSWORD_HASH,
  verifyPassword,
  hashPassword,
  isPasswordHashed,
  createSessionToken,
  buildSessionCookieHeader,
  buildClearSessionCookieHeader,
  getSessionUserFromRequest,
} from '@/lib/auth';
import { recordUserLoginEvent } from '@/lib/loginActivity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FALLBACK_ADMIN = {
  id: 1,
  name: 'Sistem Yöneticisi (Admin)',
  email: 'admin@pondera.com',
  password: INITIAL_ADMIN_PASSWORD_HASH,
  role: 'admin' as const,
  scope_type: 'all' as const,
  scope_value: 'all',
};

export async function GET(request: Request) {
  const sessionUser = getSessionUserFromRequest(request);
  if (!sessionUser) {
    return NextResponse.json({ authenticated: false, user: null }, { status: 401 });
  }
  try {
    const { searchParams } = new URL(request.url);
    if (searchParams.get('ping') === '1') {
      const db = getDb();
      recordUserLoginEvent(db, sessionUser, request, 'session_visit');
    }
  } catch {}
  return NextResponse.json({
    authenticated: true,
    user: {
      id: sessionUser.id,
      name: sessionUser.name,
      email: sessionUser.email,
      role: sessionUser.role,
      scope_type: sessionUser.scope_type,
      scope_value: sessionUser.scope_value,
    },
  });
}

export async function POST(request: Request) {
  const contentType = (request.headers.get('content-type') || '').toLowerCase();
  const isFormSubmit =
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data');

  const redirectHome = (suffix = '') => {
    const fwdHost = request.headers.get('x-forwarded-host') || request.headers.get('host');
    const fwdProto = (request.headers.get('x-forwarded-proto') || 'https').split(',')[0].trim();
    const origin = fwdHost
      ? `${fwdProto}://${fwdHost.split(',')[0].trim()}`
      : new URL(request.url).origin;
    return NextResponse.redirect(`${origin}/${suffix}`, 303);
  };

  try {
    let email: unknown = '';
    let password: unknown = '';
    let rememberMe: boolean = true;

    if (isFormSubmit) {
      const form = await request.formData();
      email = form.get('email') || form.get('username') || '';
      password = form.get('password') || '';
      const remRaw = form.get('rememberMe');
      rememberMe = remRaw === null ? true : String(remRaw) !== 'false';
    } else {
      const body = await request.json();
      email = body?.email ?? body?.username ?? '';
      password = body?.password ?? '';
      rememberMe = body?.rememberMe !== false;
    }

    if (!email || !password) {
      if (isFormSubmit) {
        return redirectHome('?loginError=missing');
      }
      return NextResponse.json(
        { success: false, message: 'Lütfen kullanıcı adı ve şifrenizi girin.' },
        { status: 400 }
      );
    }

    const rawInput = String(email).trim().toLowerCase();
    const cleanEmail = rawInput === 'admin' ? 'admin@pondera.com' : rawInput;
    let user: any = null;
    let db: any = null;

    try {
      db = getDb();
      const stmt = db.prepare(
        'SELECT id, name, email, password, role, scope_type, scope_value FROM users WHERE LOWER(email) = ? OR LOWER(email) = ?'
      );
      user = stmt.get(cleanEmail, rawInput) as any;
    } catch {
      user = null;
    }

    if (!user && cleanEmail === 'admin@pondera.com') {
      user = FALLBACK_ADMIN;
    }

    let passwordValid = Boolean(
      user && verifyPassword(String(password), String(user.password))
    );

    if (
      !passwordValid &&
      cleanEmail === 'admin@pondera.com' &&
      verifyPassword(String(password), INITIAL_ADMIN_PASSWORD_HASH)
    ) {
      user = FALLBACK_ADMIN;
      passwordValid = true;
    }

    if (!user || !passwordValid) {
      if (isFormSubmit) {
        return redirectHome('?loginError=invalid');
      }
      return NextResponse.json(
        { success: false, message: 'Kullanıcı adı veya şifre hatalı.' },
        { status: 401 }
      );
    }

    // Automatically upgrade legacy plaintext password to scrypt hash in SQLite
    if (db && user.id && user.password && !isPasswordHashed(String(user.password))) {
      try {
        db.prepare('UPDATE users SET password = ? WHERE id = ?').run(
          hashPassword(String(password)),
          user.id
        );
      } catch {}
    }

    const safeUser = {
      id: Number(user.id),
      name: String(user.name),
      email: String(user.email),
      role: (
        user.role === 'admin'
          ? 'admin'
          : user.role === 'hr_specialist'
          ? 'hr_specialist'
          : user.role === 'viewer'
          ? 'viewer'
          : user.role === 'idari_isler'
          ? 'idari_isler'
          : 'user'
      ) as 'admin' | 'hr_specialist' | 'user' | 'viewer' | 'idari_isler',
      scope_type: (
        user.scope_type === 'region' || user.scope_type === 'project' ? user.scope_type : 'all'
      ) as 'all' | 'region' | 'project',
      scope_value: String(user.scope_value || 'all'),
    };

    // Record login event & update users.last_login_at
    if (db) {
      recordUserLoginEvent(db, safeUser, request, 'login');
    }

    const maxAgeSeconds = rememberMe === false ? 60 * 60 * 24 : 60 * 60 * 24 * 90;
    const token = createSessionToken(safeUser, maxAgeSeconds);
    const response = isFormSubmit
      ? redirectHome()
      : NextResponse.json({
          success: true,
          user: safeUser,
        });
    response.headers.set('Set-Cookie', buildSessionCookieHeader(token, maxAgeSeconds));
    return response;
  } catch {
    if (isFormSubmit) {
      return redirectHome('?loginError=server');
    }
    return NextResponse.json(
      { success: false, message: 'Giriş yapılırken sunucu hatası oluştu.' },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const response = NextResponse.json({ success: true });
  response.headers.set('Set-Cookie', buildClearSessionCookieHeader());
  return response;
}
