#!/usr/bin/env bash
set -Eeuo pipefail

# ==============================================================================
# HR_Pondera -> Google Drive (rclone crypt) Daily Automated Encrypted Backup
# Backs up:
#   1. All SQLite databases via atomic hot Python sqlite3.backup() + quick_check + gzip + sha256 (90d retention)
#   2. App configs (.env*, ecosystem.config.*, nginx) (90d retention)
#   3. Uploaded files & non-DB data full archive (.tar.gz + sha256) (30d retention)
#      Single-stream tar upload avoids Google Drive per-file API rate limits.
# ==============================================================================

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

LOCK_FILE="/var/lock/pondera_gdrive_backup.lock"
REMOTE="gdrive_crypt:HR_Pondera"
TS="$(date -u +%Y%m%d_%H%M%S)"
TMP_DIR="$(mktemp -d /tmp/pondera_gdrive_backup.XXXXXX)"
DB_RETENTION="90d"
FILES_RETENTION="30d"

log() {
  printf '[%s] [pondera-backup] %s\n' "$(date '+%Y-%m-%d %H:%M:%S %Z')" "$*"
}

cleanup() {
  rm -rf "$TMP_DIR" 2>/dev/null || true
}
trap cleanup EXIT

exec 200>"$LOCK_FILE"
if ! flock -n 200; then
  log "Another backup instance is already running. Exiting."
  exit 0
fi

command -v rclone >/dev/null 2>&1 || { log "ERROR: rclone not installed"; exit 1; }
command -v python3 >/dev/null 2>&1 || { log "ERROR: python3 not installed"; exit 1; }

APP_DIR=""
for candidate in /var/www/hr_pondera /root/HR_Pondera /home/root/HR_Pondera; do
  if [ -d "$candidate" ]; then
    APP_DIR="$candidate"
    break
  fi
done

if [ -z "$APP_DIR" ]; then
  log "ERROR: HR_Pondera application directory not found."
  exit 1
fi

log "=== Starting HR_Pondera encrypted Google Drive backup ($TS) from ${APP_DIR} ==="

# ------------------------------------------------------------------------------
# 1. Atomic Online SQLite Backups (WAL-safe, zero downtime, integrity verified)
# ------------------------------------------------------------------------------
DB_COUNT=0
while IFS= read -r -d '' DB_FILE; do
  REL_NAME="${DB_FILE#${APP_DIR}/}"
  SAFE_NAME="$(printf '%s' "$REL_NAME" | tr '/ ' '__' | sed 's/[^A-Za-z0-9._-]/_/g')"
  SNAP_FILE="${TMP_DIR}/${SAFE_NAME%.db}_${TS}.db"
  GZ_FILE="${SNAP_FILE}.gz"
  SHA_FILE="${GZ_FILE}.sha256"

  log "Taking atomic hot SQLite snapshot of ${REL_NAME}..."
  python3 - "$DB_FILE" "$SNAP_FILE" <<'PYEOF'
import sqlite3, sys
src_path, dst_path = sys.argv[1], sys.argv[2]
src = sqlite3.connect(src_path, timeout=60.0)
dst = sqlite3.connect(dst_path)
with dst:
    src.backup(dst, pages=200, sleep=0.05)
check = dst.execute("PRAGMA quick_check").fetchone()
dst.close()
src.close()
if not check or check[0] != "ok":
    raise SystemExit(f"SQLite integrity check failed for {src_path}: {check}")
PYEOF

  gzip -6 "$SNAP_FILE"
  chmod 600 "$GZ_FILE"
  (cd "$TMP_DIR" && sha256sum "$(basename "$GZ_FILE")" > "$(basename "$SHA_FILE")")
  chmod 600 "$SHA_FILE"

  GZ_SIZE="$(du -h "$GZ_FILE" | awk '{print $1}')"
  log "Uploading ${REL_NAME} snapshot (${GZ_SIZE}) -> ${REMOTE}/db_daily/..."
  rclone copy "$GZ_FILE" "${REMOTE}/db_daily/" --retries=3 --low-level-retries=10 --drive-chunk-size=64M
  rclone copy "$SHA_FILE" "${REMOTE}/db_daily/" --retries=3 --low-level-retries=10
  rm -f "$GZ_FILE" "$SHA_FILE"
  DB_COUNT=$((DB_COUNT + 1))
done < <(find "$APP_DIR" -maxdepth 3 \
  \( -path "*/node_modules" -o -path "*/.next" -o -path "*/.git" -o -path "*/venv" -o -path "*/backups" -o -path "*/tmp" \) -prune -o \
  -type f \( -name "*.db" -o -name "*.sqlite" -o -name "*.sqlite3" \) -print0)

if [ "$DB_COUNT" -eq 0 ]; then
  log "WARNING: No SQLite .db files found under ${APP_DIR}."
else
  log "Successfully backed up ${DB_COUNT} SQLite database(s)."
fi

# ------------------------------------------------------------------------------
# 2. Configuration & Environment Backup (encrypted on Drive)
# ------------------------------------------------------------------------------
CFG_ARCHIVE="${TMP_DIR}/pondera_config_${TS}.tar.gz"
CFG_ITEMS=()

for p in \
  "${APP_DIR}/.env" \
  "${APP_DIR}/.env.local" \
  "${APP_DIR}/.env.production" \
  "${APP_DIR}/ecosystem.config.js" \
  "${APP_DIR}/ecosystem.config.cjs" \
  /etc/nginx/sites-enabled; do
  [ -e "$p" ] && CFG_ITEMS+=("$p")
done

if [ "${#CFG_ITEMS[@]}" -gt 0 ]; then
  log "Archiving ${#CFG_ITEMS[@]} config path(s)..."
  tar -czf "$CFG_ARCHIVE" --ignore-failed-read "${CFG_ITEMS[@]}" 2>/dev/null || true
  if [ -s "$CFG_ARCHIVE" ]; then
    chmod 600 "$CFG_ARCHIVE"
    rclone copy "$CFG_ARCHIVE" "${REMOTE}/config_daily/" --retries=3 --low-level-retries=10
    log "Config archive uploaded ($(du -h "$CFG_ARCHIVE" | awk '{print $1}'))."
    rm -f "$CFG_ARCHIVE"
  fi
fi

# ------------------------------------------------------------------------------
# 3. Uploads & Non-DB Data Files (single-stream encrypted tar.gz — fast & atomic)
# ------------------------------------------------------------------------------
DATA_DIRS=()
for sub in uploads public/uploads storage data; do
  [ -d "${APP_DIR}/${sub}" ] && DATA_DIRS+=("$sub")
done

if [ "${#DATA_DIRS[@]}" -gt 0 ]; then
  FILES_ARCHIVE="${TMP_DIR}/pondera_files_${TS}.tar.gz"
  FILES_SHA="${FILES_ARCHIVE}.sha256"
  log "Archiving ${DATA_DIRS[*]} from ${APP_DIR}..."
  tar -C "$APP_DIR" -cf - \
    --exclude='*.db' \
    --exclude='*.db-wal' \
    --exclude='*.db-shm' \
    --exclude='*.sqlite*' \
    --exclude='*.tmp' \
    --exclude='.DS_Store' \
    "${DATA_DIRS[@]}" 2>/dev/null | gzip -1 > "$FILES_ARCHIVE"
  chmod 600 "$FILES_ARCHIVE"
  (cd "$TMP_DIR" && sha256sum "$(basename "$FILES_ARCHIVE")" > "$(basename "$FILES_SHA")")
  chmod 600 "$FILES_SHA"
  ARCH_SIZE="$(du -h "$FILES_ARCHIVE" | awk '{print $1}')"
  log "Uploading files archive (${ARCH_SIZE}) -> ${REMOTE}/files_daily/..."
  rclone copy "$FILES_ARCHIVE" "${REMOTE}/files_daily/" --retries=3 --low-level-retries=10 --drive-chunk-size=64M
  rclone copy "$FILES_SHA" "${REMOTE}/files_daily/" --retries=3 --low-level-retries=10
  rm -f "$FILES_ARCHIVE" "$FILES_SHA"
  log "Files archive uploaded successfully (${ARCH_SIZE})."
fi

# ------------------------------------------------------------------------------
# 4. Retention Pruning (90d for DB & configs, 30d for files archives)
# ------------------------------------------------------------------------------
log "Pruning old snapshots (DB/config > ${DB_RETENTION}, files > ${FILES_RETENTION})..."
rclone delete "${REMOTE}/db_daily" --min-age "$DB_RETENTION" || true
rclone delete "${REMOTE}/config_daily" --min-age "$DB_RETENTION" || true
rclone delete "${REMOTE}/files_daily" --min-age "$FILES_RETENTION" || true

log "=== HR_Pondera encrypted Google Drive backup finished successfully ==="
