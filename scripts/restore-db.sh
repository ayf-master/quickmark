#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${ENV_FILE:-/home/ubuntu/quickmark/.env}"
DB_CONTAINER="${DB_CONTAINER:-quickmark-db}"

get_env() {
  grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- \
    | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"
}

if [ "${CONFIRM_RESTORE:-no}" != "yes" ] || [ -z "${RESTORE_FILE:-}" ]; then
  echo "用法: CONFIRM_RESTORE=yes RESTORE_FILE=/path/to/quickmark_YYYYMMDD_HHMMSS.sql.gz $0" >&2
  echo "该操作会覆盖当前数据库, 请先确认备份文件与恢复时间点。" >&2
  exit 1
fi

if [ ! -f "$RESTORE_FILE" ]; then
  echo "[restore] 备份文件不存在: $RESTORE_FILE" >&2
  exit 1
fi
if ! gzip -t "$RESTORE_FILE"; then
  echo "[restore] 备份文件校验失败, 终止" >&2
  exit 1
fi
if [ ! -f "$ENV_FILE" ]; then
  echo "[restore] 找不到环境文件: $ENV_FILE" >&2
  exit 1
fi

DB_USER="$(get_env DB_USER)"
DB_PASSWORD="$(get_env DB_PASSWORD)"
DB_NAME="$(get_env DB_NAME)"

echo "[restore] 警告: 即将用 $RESTORE_FILE 覆盖数据库 $DB_NAME"
echo "[restore] 10 秒内按 Ctrl+C 可取消..."
sleep 10

echo "[restore] 开始恢复"
gunzip -c "$RESTORE_FILE" | docker exec -i -e MYSQL_PWD="$DB_PASSWORD" "$DB_CONTAINER" \
  sh -c 'mysql -u"$1" "$2"' sh "$DB_USER" "$DB_NAME"

echo "[restore] 恢复完成, 建议立即 pm2 restart quickmark 并跑 /api/health 验证"
