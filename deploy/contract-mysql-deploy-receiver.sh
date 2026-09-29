#!/usr/bin/env bash
# GitHub Actions sends: one 40-character commit SHA line, followed by a gzip tar archive.
# This script runs only through a forced SSH command on the deployment key.
set -Eeuo pipefail
umask 077

readonly APP_BASE="/root/work/contract-mysql"
readonly RELEASES="$APP_BASE/.releases"
readonly CURRENT="$APP_BASE/current"
readonly SERVICE="contract-mysql.service"
readonly LOG_FILE="/var/log/contract-mysql-deploy.log"

exec > >(tee -a "$LOG_FILE") 2>&1

release_sha=""
IFS= read -r release_sha || { echo "Missing release SHA" >&2; exit 2; }
[[ "$release_sha" =~ ^[0-9a-f]{40}$ ]] || { echo "Invalid release SHA" >&2; exit 2; }

stage="$APP_BASE/.deploy-staging-${release_sha}-$$"
archive="$APP_BASE/.deploy-archive-${release_sha}-$$.tar.gz"
list_file="$APP_BASE/.deploy-list-${release_sha}-$$.txt"
previous_target=""
switched=0

rollback() {
  local status=$?
  if (( status != 0 && switched == 1 )) && [[ -n "$previous_target" ]]; then
    echo "Deployment failed; rolling back to $previous_target" >&2
    local rollback_link="$APP_BASE/.current-rollback-$$"
    ln -s "$previous_target" "$rollback_link"
    mv -Tf "$rollback_link" "$CURRENT"
    systemctl restart "$SERVICE" || true
    sleep 2
  fi
  [[ -z "$stage" ]] || rm -rf -- "$stage"
  [[ -z "$archive" ]] || rm -f -- "$archive"
  [[ -z "$list_file" ]] || rm -f -- "$list_file"
  exit "$status"
}
trap rollback EXIT

health_check() {
  local attempt account_code health_body
  for attempt in $(seq 1 30); do
    account_code="$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:5174/account || true)"
    health_body="$(curl -fsS --max-time 3 http://127.0.0.1:3002/api/health || true)"
    if systemctl is-active --quiet "$SERVICE" \
      && [[ "$account_code" == "200" ]] \
      && [[ "$health_body" == *'"ok":true'* ]]; then
      return 0
    fi
    sleep 2
  done
  return 1
}

mkdir -p "$APP_BASE" "$RELEASES" "$APP_BASE/data" "$APP_BASE/mysql/backups"
cat > "$archive"

# Reject paths that could escape the release or overwrite runtime state.
tar -tzf "$archive" > "$list_file"
while IFS= read -r entry; do
  entry="${entry#./}"
  case "$entry" in
    /*|..|../*|*/../*|*/..|.env|.env/*|data|data/*|node_modules|node_modules/*|mysql/backups|mysql/backups/*|.git|.git/*)
      echo "Unsafe path in release archive: $entry" >&2
      exit 3
      ;;
  esac
done < "$list_file"

# First deployment: snapshot the live source, attach persistent runtime state,
# and only then point systemd at the release-based layout.
if [[ ! -L "$CURRENT" ]]; then
  if [[ -e "$CURRENT" ]]; then
    echo "Refusing to replace non-symlink current path: $CURRENT" >&2
    exit 4
  fi
  legacy_id="legacy-$(date -u +%Y%m%dT%H%M%SZ)"
  legacy="$RELEASES/$legacy_id"
  mkdir -p "$legacy"
  tar -C "$APP_BASE" \
    --exclude='./.env*' \
    --exclude='./data' \
    --exclude='./node_modules' \
    --exclude='./mysql/backups' \
    --exclude='./mysql/local-data' \
    --exclude='./*.log' \
    --exclude='./.git' \
    --exclude='./.releases' \
    --exclude='./current' \
    --exclude='./.deploy-*' \
    -cf - . | tar -C "$legacy" -xf -
  if [[ -d "$APP_BASE/node_modules" ]]; then
    cp -a "$APP_BASE/node_modules" "$legacy/node_modules"
  fi
  ln -s "$APP_BASE/.env" "$legacy/.env"
  rm -rf -- "$legacy/data"
  ln -s "$APP_BASE/data" "$legacy/data"
  mkdir -p "$legacy/mysql"
  rm -rf -- "$legacy/mysql/backups"
  ln -s "$APP_BASE/mysql/backups" "$legacy/mysql/backups"
  ln -s ".releases/$legacy_id" "$CURRENT"

  install -d -m 0755 /etc/systemd/system/contract-mysql.service.d
  cat > /etc/systemd/system/contract-mysql.service.d/20-auto-deploy.conf <<'UNIT'
[Service]
WorkingDirectory=/root/work/contract-mysql/current
UNIT
  chmod 0644 /etc/systemd/system/contract-mysql.service.d/20-auto-deploy.conf
  systemctl daemon-reload
fi

if [[ ! -f "$APP_BASE/.env" || ! -d "$APP_BASE/data" || ! -d "$APP_BASE/mysql/backups" ]]; then
  echo "Required persistent runtime state is missing" >&2
  exit 5
fi

mkdir -p "$stage"
tar -xzf "$archive" -C "$stage" --no-same-owner --no-same-permissions
[[ -f "$stage/package.json" && -f "$stage/package-lock.json" ]] || {
  echo "Release is missing package metadata" >&2
  exit 6
}

npm ci --omit=dev --no-audit --no-fund --prefix "$stage"
npm run check --prefix "$stage"

# Secrets, business data, and backups stay in the existing persistent directories.
ln -s "$APP_BASE/.env" "$stage/.env"
rm -rf -- "$stage/data"
ln -s "$APP_BASE/data" "$stage/data"
mkdir -p "$stage/mysql"
rm -rf -- "$stage/mysql/backups"
ln -s "$APP_BASE/mysql/backups" "$stage/mysql/backups"

release="$RELEASES/$release_sha"
previous_target="$(readlink "$CURRENT")"
case "$previous_target" in
  .releases/*) ;;
  *) echo "Unexpected current release target: $previous_target" >&2; exit 7 ;;
esac
if [[ "$previous_target" == ".releases/$release_sha" ]]; then
  echo "Release $release_sha is already active; checking health"
  health_check
  stage=""
  exit 0
fi
if [[ -e "$release" ]]; then
  rm -rf -- "$release"
fi
mv "$stage" "$release"
stage=""

new_link="$APP_BASE/.current-new-$$"
ln -s ".releases/$release_sha" "$new_link"
mv -Tf "$new_link" "$CURRENT"
switched=1

systemctl restart "$SERVICE"
if ! health_check; then
  echo "Health check failed for release $release_sha" >&2
  systemctl --no-pager --full status "$SERVICE" || true
  journalctl -u "$SERVICE" -n 80 --no-pager || true
  exit 8
fi
switched=0

echo "Deployment succeeded: $release_sha"
# Retain the most recent five SHA releases and all legacy rollback releases.
mapfile -t sha_releases < <(find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -E '^[0-9a-f]{40}$' | sort -r || true)
for old_sha in "${sha_releases[@]:5}"; do
  rm -rf -- "$RELEASES/$old_sha"
done
