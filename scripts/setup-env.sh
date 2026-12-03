#!/bin/sh
# Creates .env from .env.example with freshly generated random secrets.
#   sh scripts/setup-env.sh          # only if .env doesn't exist
#   sh scripts/setup-env.sh --force  # overwrite (new secrets)
# Secrets are hex, so they are safe inside connection URLs. Nothing is printed.
set -eu
cd "$(dirname "$0")/.."

if [ -f .env ] && [ "${1:-}" != "--force" ]; then
  echo ".env already exists; leaving it unchanged (use --force to regenerate secrets)."
  exit 0
fi

secret() { od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n'; }

sed \
  -e "s/^POSTGRES_PASSWORD=REPLACE_ME$/POSTGRES_PASSWORD=$(secret 24)/" \
  -e "s/^APP_DB_PASSWORD=REPLACE_ME$/APP_DB_PASSWORD=$(secret 24)/" \
  -e "s/^REDIS_PASSWORD=REPLACE_ME$/REDIS_PASSWORD=$(secret 24)/" \
  -e "s/^JWT_ACCESS_SECRET=REPLACE_ME$/JWT_ACCESS_SECRET=$(secret 48)/" \
  .env.example > .env
chmod 600 .env
echo "Created .env with new random secrets. If the database already exists with other passwords,"
echo "reset it with: docker compose down -v   (deletes local data), then docker compose up -d."
