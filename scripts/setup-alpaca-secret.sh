#!/usr/bin/env bash
# One-shot, least-privilege setup for durable Alpaca credential storage on
# Cloud Run (GCP Secret Manager). Run ONCE from a machine with gcloud auth.
#
# Usage:
#   PROJECT=my-proj SERVICE=marinedrive REGION=us-central1 ./scripts/setup-alpaca-secret.sh
#
# It creates the secret container (if missing), grants the Cloud Run runtime
# service account ONLY secretAccessor + secretVersionAdder on that secret, and
# points the service at it. It NEVER grants roles/secretmanager.admin.
set -euo pipefail

PROJECT="${PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
SERVICE="${SERVICE:-}"
REGION="${REGION:-}"
SECRET="${SECRET:-marinedrive-alpaca-credentials}"

if [[ -z "${PROJECT}" || "${PROJECT}" == "(unset)" ]]; then
  echo "ERROR: set PROJECT (or run: gcloud config set project <id>)" >&2
  exit 1
fi
if [[ -z "${SERVICE}" ]]; then
  echo "ERROR: set SERVICE=<cloud-run-service-name>" >&2
  exit 1
fi
if [[ -z "${REGION}" ]]; then
  REGION="$(gcloud run services list --project "${PROJECT}" \
    --format='value(metadata.labels["cloud.googleapis.com/location"])' 2>/dev/null | head -n1 || true)"
fi
if [[ -z "${REGION}" ]]; then
  echo "ERROR: set REGION=<cloud-run-region>" >&2
  exit 1
fi

echo "Project=${PROJECT}  Service=${SERVICE}  Region=${REGION}  Secret=${SECRET}"

# 1. Create the secret container if it does not exist.
if gcloud secrets describe "${SECRET}" --project "${PROJECT}" >/dev/null 2>&1; then
  echo "Secret '${SECRET}' already exists."
else
  gcloud secrets create "${SECRET}" --project "${PROJECT}" --replication-policy=automatic
  echo "Created secret '${SECRET}'."
fi

# 2. Resolve the runtime service account (default compute SA when unset).
SA="$(gcloud run services describe "${SERVICE}" --region "${REGION}" --project "${PROJECT}" \
  --format='value(spec.template.spec.serviceAccountName)' 2>/dev/null || true)"
if [[ -z "${SA}" ]]; then
  PROJECT_NUMBER="$(gcloud projects describe "${PROJECT}" --format='value(projectNumber)')"
  SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
fi
echo "Runtime service account: ${SA}"

# 3. Least privilege, ON THIS SECRET ONLY (no secretmanager.admin).
for ROLE in roles/secretmanager.secretAccessor roles/secretmanager.secretVersionAdder; do
  gcloud secrets add-iam-policy-binding "${SECRET}" --project "${PROJECT}" \
    --member="serviceAccount:${SA}" --role="${ROLE}" >/dev/null
  echo "Granted ${ROLE} on '${SECRET}'."
done

# 4. Point the Cloud Run service at the secret store.
gcloud run services update "${SERVICE}" --region "${REGION}" --project "${PROJECT}" \
  --update-env-vars "ALPACA_CREDENTIALS_SECRET=${SECRET},ALPACA_CREDENTIALS_PROJECT=${PROJECT}"

echo
echo "Done. Next: deploy the current revision, then save Alpaca credentials once in the app."
echo "They will persist across restarts and instance replacement."
