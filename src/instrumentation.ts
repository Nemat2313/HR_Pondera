export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { ensureZohoInvitationAutoSyncDaemon } = await import('@/lib/invitationManager');
      ensureZohoInvitationAutoSyncDaemon();
    } catch {}
  }
}
