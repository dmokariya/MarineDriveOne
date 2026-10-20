#!/bin/zsh
# scripts/runEvidenceReview.sh
# One-shot scheduled readout for the SHADOW exit-policy A/B.
# Runs only once (marker), writes both read-only reports to a log, and never
# changes trading state. Scheduled by com.marinedrive.evidence-review.plist for
# 2026-11-06 03:00 IST (= 2026-11-05 16:30 ET, after the US close).
set -u

REPO="/Users/dinesh/Documents/GitHub/MarineDriveOne"
LOG="$HOME/Library/Logs/MarineDrive/evidence-review-2026-11-05.log"
MARKER="$HOME/.marinedrive_evidence_review_2026-11-05.done"
export PATH="/opt/homebrew/opt/node@22/bin:/usr/local/bin:/usr/bin:/bin"

mkdir -p "$(dirname "$LOG")"
if [ -f "$MARKER" ]; then
  exit 0
fi

cd "$REPO" || exit 1
{
  echo "=== MarineDrive evidence review ==="
  echo "Started: $(date '+%Y-%m-%d %H:%M:%S %Z')"
  echo
  echo "--- exit A/B readout ---"
} > "$LOG" 2>&1

status=0
./node_modules/.bin/tsx scripts/exitAbReport.ts >> "$LOG" 2>&1 || status=1
{
  echo
  echo "--- trusted-Shadow diagnosis ---"
} >> "$LOG" 2>&1
./node_modules/.bin/tsx scripts/exitEdgeDiagnosis.ts >> "$LOG" 2>&1 || status=1
{
  echo
  echo "Finished: $(date '+%Y-%m-%d %H:%M:%S %Z') (status=$status)"
} >> "$LOG" 2>&1

if [ "$status" -eq 0 ]; then
  touch "$MARKER"
fi
exit "$status"
