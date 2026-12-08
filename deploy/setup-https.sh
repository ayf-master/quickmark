#!/usr/bin/env bash
# QuickMark 一键启用 HTTPS: nginx 反代 + Let's Encrypt 证书
#
# 前提:
#   1. 域名 A 记录已指向本机公网 IP, 且 `dig +short 域名` 能查到
#   2. 云厂商防火墙(安全组) 放行 TCP 80 / 443
#   3. 中国大陆服务器: 域名需完成 ICP 备案, 否则 80/443 会被拦截
#
# 用法:
#   sudo bash deploy/setup-https.sh airfa.tech you@example.com [项目目录]
#
# 脚本是幂等的: 重复执行只会更新配置并续签证书, 不会重复安装。

set -euo pipefail

DOMAIN="${1:-}"
EMAIL="${2:-}"
PROJECT_DIR="${3:-/home/ubuntu/quickmark}"

if [ -z "$DOMAIN" ] || [ -z "$EMAIL" ]; then
  echo "用法: sudo bash deploy/setup-https.sh <域名> <邮箱> [项目目录]"
  exit 1
fi

if [ "$(id -u)" -ne 0 ]; then
  echo "需要 root: sudo bash $0 $*"
  exit 1
fi

echo "== 1/6 检查域名解析 =="
RESOLVED="$(getent hosts "$DOMAIN" | awk '{print $1}' | head -1 || true)"
PUBLIC_IP="$(curl -s --max-time 5 https://api.ipify.org || true)"
if [ -z "$RESOLVED" ]; then
  echo "✗ $DOMAIN 无法解析。请先在域名商处添加 A 记录指向 $PUBLIC_IP，再重跑本脚本。"
  exit 1
fi
echo "  解析到: $RESOLVED / 本机公网: ${PUBLIC_IP:-未知}"
if [ -n "$PUBLIC_IP" ] && [ "$RESOLVED" != "$PUBLIC_IP" ]; then
  echo "⚠ 解析地址与公网 IP 不一致，证书申请可能失败（若是 CDN 回源可忽略）"
fi

echo "== 2/6 安装 nginx / certbot =="
export DEBIAN_FRONTEND=noninteractive
if ! command -v nginx >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y nginx
fi
if ! command -v certbot >/dev/null 2>&1; then
  apt-get install -y certbot python3-certbot-nginx
fi

echo "== 3/6 写入站点配置 =="
TEMPLATE="$PROJECT_DIR/deploy/nginx/quickmark.conf"
[ -f "$TEMPLATE" ] || TEMPLATE="$(dirname "$0")/nginx/quickmark.conf"
if [ ! -f "$TEMPLATE" ]; then
  echo "✗ 找不到 quickmark.conf（应在 $PROJECT_DIR/deploy/nginx/）"
  exit 1
fi
sed "s/__DOMAIN__/$DOMAIN/g" "$TEMPLATE" > /etc/nginx/sites-available/quickmark
ln -sf /etc/nginx/sites-available/quickmark /etc/nginx/sites-enabled/quickmark
# 注意: 不要删 sites-enabled/default。它常常还在托管别的站点(比如作品集),
# 删了会直接让那个站下线。我们的 server_name 是精确域名, 优先级高于 default_server,
# 不需要摘掉默认站点。只有当这台机器确实只跑 QuickMark 时, 才手动 rm 掉 default。
if [ -L /etc/nginx/sites-enabled/default ]; then
  echo "  提示: default 站点仍启用(可能托管其它站点), 已保留"
fi

echo "== 4/6 语法检查并热加载 =="
nginx -t
systemctl reload nginx

echo "== 5/6 申请证书（certbot 会自动补 443 与 http→https 跳转）=="
if [ -d "/etc/letsencrypt/live/$DOMAIN" ]; then
  echo "  已存在证书，跳过申请（需要强制续签用 certbot renew --force-renewal）"
else
  certbot --nginx -d "$DOMAIN" -d "www.$DOMAIN" \
    --redirect --agree-tos -m "$EMAIL" --non-interactive \
    || certbot --nginx -d "$DOMAIN" \
       --redirect --agree-tos -m "$EMAIL" --non-interactive
fi

echo "== 6/6 校验 =="
curl -sS -o /dev/null -w "  https://$DOMAIN -> %{http_code}\n" "https://$DOMAIN/" || true
curl -sS -o /dev/null -w "  http  -> %{http_code} (应为 301)\n" "http://$DOMAIN/" || true

cat <<EOF

证书自动续签由 systemd timer 负责，确认一次：
  systemctl list-timers | grep certbot
  certbot renew --dry-run

接下来还要改应用环境变量（否则登录会失效或限流误判）：
  cd $PROJECT_DIR
  # 这两项可能原本不存在, 用 grep 判断后再追加
  grep -q '^NODE_ENV=' .env && sed -i 's/^NODE_ENV=.*/NODE_ENV=production/' .env || echo 'NODE_ENV=production' >> .env
  grep -q '^TRUST_PROXY=' .env && sed -i 's/^TRUST_PROXY=.*/TRUST_PROXY=1/' .env || echo 'TRUST_PROXY=1' >> .env
  pm2 restart quickmark

注意：NODE_ENV=production 会让 Cookie 带 Secure，必须确认 HTTPS 已经能正常访问再改，
否则所有登录态都会失效。
EOF
