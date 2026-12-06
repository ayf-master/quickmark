#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${ENV_FILE:-/home/ubuntu/quickmark/.env}"
DB_CONTAINER="${DB_CONTAINER:-quickmark-db}"
BACKUP_DIR="${BACKUP_DIR:-/home/ubuntu/quickmark/backups/db}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

get_env() {
  grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

if [ ! -f "$ENV_FILE" ]; then
  echo "[backup] 找不到环境文件: $ENV_FILE" >&2
  exit 1
fi

DB_USER="$(get_env DB_USER)"
DB_PASSWORD="$(get_env DB_PASSWORD)"
DB_NAME="$(get_env DB_NAME)"

if [ -z "$DB_USER" ] || [ -z "$DB_PASSWORD" ] || [ -z "$DB_NAME" ]; then
  echo "[backup] DB_USER / DB_PASSWORD / DB_NAME 未完整配置" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
STAMP="$(date +%Y%m%d_%H%M%S)"
TMP_FILE="$BACKUP_DIR/.quickmark_${STAMP}.sql.gz"
FINAL_FILE="$BACKUP_DIR/quickmark_${STAMP}.sql.gz"

echo "[backup] 开始导出 $DB_NAME (容器 $DB_CONTAINER)"
docker exec -e MYSQL_PWD="$DB_PASSWORD" "$DB_CONTAINER" \
  sh -c 'mysqldump -u"$1" --single-transaction --routines --triggers --default-character-set=utf8mb4 "$2"' \
  sh "$DB_USER" "$DB_NAME" | gzip > "$TMP_FILE"

if [ ! -s "$TMP_FILE" ] || ! gzip -t "$TMP_FILE"; then
  echo "[backup] 导出文件为空或损坏, 终止" >&2
  rm -f "$TMP_FILE"
  exit 1
fi

mv "$TMP_FILE" "$FINAL_FILE"
echo "[backup] 完成: $FINAL_FILE ($(du -h "$FINAL_FILE" | cut -f1))"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'quickmark_*.sql.gz' -mtime "+$RETENTION_DAYS" -delete
echo "[backup] 已清理 $RETENTION_DAYS 天前的旧备份"
