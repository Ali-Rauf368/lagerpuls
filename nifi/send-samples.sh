#!/usr/bin/env bash
# Posts the sample payloads exactly as the NiFi flow's InvokeHTTP processor does.
# Useful to demo the integration without running NiFi:  ./nifi/send-samples.sh [http://localhost:4100] [api-key]
set -euo pipefail
URL="${1:-http://localhost:4100}"
KEY="${2:-${NIFI_API_KEY:-dev-nifi-key}}"
DIR="$(cd "$(dirname "$0")/samples" && pwd)"
for pair in asn:asn-rhein.json stock-count:stock-count.json telemetry:telemetry.json; do
  endpoint="${pair%%:*}"; file="${pair#*:}"
  printf '%-12s ' "$endpoint"
  curl -fsS -X POST "$URL/api/ingest/$endpoint" -H 'Content-Type: application/json' -H "X-Api-Key: $KEY" --data @"$DIR/$file"
  echo
done
