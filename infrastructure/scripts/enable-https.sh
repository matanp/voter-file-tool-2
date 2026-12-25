#!/bin/bash
# Switch nginx to HTTPS, using a certificate that is already in /etc/letsencrypt (copied there, or issued by certbot).
# Usage: bash infrastructure/scripts/enable-https.sh <domain>
set -euo pipefail

DOMAIN="${1:?Usage: enable-https.sh <domain>}"
TEMPLATE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../configs/nginx-report-server.conf"
SITE=/etc/nginx/sites-available/report-server
CERT="/etc/letsencrypt/live/$DOMAIN/fullchain.pem"

if ! sudo openssl x509 -in "$CERT" -noout -checkend 0 > /dev/null; then
  echo "❌ No unexpired certificate at $CERT" >&2
  exit 1
fi

sudo cp "$SITE" "$SITE.previous"
sed "s/\${domain_name}/$DOMAIN/g" "$TEMPLATE" | sudo tee "$SITE" > /dev/null
sudo ln -sf "$SITE" /etc/nginx/sites-enabled/report-server
if ! sudo nginx -t; then
  sudo mv "$SITE.previous" "$SITE"
  echo "❌ nginx rejected the HTTPS config; the previous one is back" >&2
  exit 1
fi
sudo systemctl reload nginx

# Whether certbot itself reloads nginx after a renewal depends on how the certificate was first issued.
sudo mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' | sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh > /dev/null
sudo chmod 755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh

echo "✅ nginx serves https://$DOMAIN with this certificate:"
sudo openssl x509 -in "$CERT" -noout -enddate
