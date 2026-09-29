#!/usr/bin/env bash
set -euo pipefail

SERVICE_NAME="contract-mysql.service"
LOG_FILE="/var/log/contract-mysql-restart.log"

{
  echo "[$(date '+%F %T')] restarting $SERVICE_NAME"
  systemctl restart "$SERVICE_NAME"
  sleep 3
  systemctl --no-pager --full status "$SERVICE_NAME" | sed -n '1,20p'
  echo
} >> "$LOG_FILE" 2>&1
