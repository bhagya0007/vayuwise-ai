# VayuWise AI — Google Cloud Run Deployment Checklist

**Current Deployment Status:** **BLOCKED BY CLOSED BILLING ACCOUNT (Codebase & Container Config Technically Ready)**

---

## 1. Technical Readiness Summary (Verified Locally)

| Component | Status | Verified Detail |
| --- | --- | --- |
| **Next.js Standalone Output** | **PASS** | `next.config.ts` sets `output: "standalone"`, producing `.next/standalone/server.js` (`7,770` bytes) during `npm run build`. |
| **Multi-Stage `Dockerfile`** | **PASS** | `node:24-slim` 3-stage build (`deps` -> `builder` -> `runner`), compiles Tailwind/shadcn CSS in builder, drops `devDependencies`, runs as non-root `nextjs` (`UID 1001`). |
| **Runtime Port & Host Binding** | **PASS** | `ENV HOSTNAME=0.0.0.0 PORT=8080`, `EXPOSE 8080`, `CMD ["node", "server.js"]`. |
| **Secret Isolation (`.dockerignore`)** | **PASS** | `.dockerignore` excludes `.env`, `.env.*`, `.git`, `.next`, `node_modules`, `coverage`, `test-results`, `docs`, `*.pem`, `*.key`. `GEMINI_API_KEY` is never a Docker `ARG`. |
| **Cloud Run Proxy & IP Validation** | **PASS** | `src/lib/ai/route-helper.ts` (`getClientIp()`) detects `K_SERVICE` and strictly parses the rightmost `TRUSTED_PROXY_HOPS` (`1` default) entries in `x-forwarded-for` via `node:net` `isIP()`, ignoring spoofed prefixes. |
| **Canonical Base URL** | **PASS** | `src/config/env.ts` (`resolveAppBaseUrl()`) supports server-side `APP_URL` cleanly without requiring Vercel variables. |
| **Health Endpoint** | **PASS** | `GET /api/health` is dynamic (`await connection()`) with `Cache-Control: no-store`, reporting `status`, `geminiConfigured`, `aiEnabled`, `geminiModel`, and `timestamp`. |
| **Graceful In-Flight Cancellation** | **PASS** | `abortSignal` propagates through `@google/genai`, Open-Meteo `fetch`, and route handlers (`handleAiPostRequest`). |

---

## 2. Active Blockers Before Deployment

1. **CRITICAL — Google Cloud Billing Account Closed:**
   - Cloud Run, Cloud Build (`cloudbuild.googleapis.com`), Artifact Registry (`artifactregistry.googleapis.com`), and Secret Manager (`secretmanager.googleapis.com`) require an active billing account linked to the target Google Cloud project.
   - **Action Required by Owner:** Restore billing on your existing Google Cloud account in the Google Cloud Console (do **not** create duplicate billing accounts or violate platform terms).
2. **HIGH — Local Working Tree Uncommitted (`Phases 1–4.4`):**
   - Local `Dockerfile`, `.dockerignore`, `output: "standalone"`, Phase 1 `shadcn` `devDependency` fix, Phase 3 3-tool agent, and Phases 4.1–4.4 are currently uncommitted locally and must be committed/pushed (or packaged excluding `.env.local`) before building/deploying.
3. **MEDIUM — Local Container Runtime Verification Unavailable Here:**
   - `docker` CLI is not installed on the current local machine, so local `docker build` and `docker run` container smoke tests could not run locally and should be verified in Cloud Build or a Docker-enabled host.

---

## 3. Exact Step-by-Step Deployment Checklist (Run Only After Owner Restores Billing)

1. **Verify Clean Workspace & Push to GitHub (Owner Action):**
   ```powershell
   git status
   npm ci
   npm run typecheck
   npm run lint
   npm run test
   npm audit --omit=dev
   npm run build
   ```
   Confirm zero `.env*` secrets appear in `git status`, then commit and push to `main`.

2. **Configure GCP Project & APIs (`asia-south1` / Delhi NCR Proximity):**
   ```bash
   gcloud config set project YOUR_GCP_PROJECT_ID
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
   ```

3. **Store Runtime Secret in Google Secret Manager (Never Commit Key):**
   ```bash
   printf '%s' "$GEMINI_API_KEY" | gcloud secrets create gemini-api-key \
     --data-file=- \
     --replication-policy="automatic"

   PROJECT_NUMBER=$(gcloud projects describe YOUR_GCP_PROJECT_ID --format="value(projectNumber)")
   gcloud secrets add-iam-policy-binding gemini-api-key \
     --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   ```

4. **Build & Deploy Cloud Run Service from Source (`.dockerignore` active):**
   ```bash
   gcloud run deploy vayuwise-ai \
     --source . \
     --region asia-south1 \
     --platform managed \
     --allow-unauthenticated \
     --port 8080 \
     --memory 512Mi \
     --cpu 1 \
     --min-instances 0 \
     --max-instances 3 \
     --timeout 30 \
     --set-secrets="GEMINI_API_KEY=gemini-api-key:latest" \
     --set-env-vars="GEMINI_MODEL=gemini-3.1-flash-lite,GEMINI_AI_ENABLED=true,AI_RATE_LIMIT_PER_MIN=15,NEXT_PUBLIC_APP_NAME=VayuWise AI,TRUSTED_PROXY_HOPS=1"
   ```

5. **Set Canonical Runtime URL & Smoke Test:**
   ```bash
   SERVICE_URL=$(gcloud run services describe vayuwise-ai --region asia-south1 --format="value(status.url)")
   gcloud run services update vayuwise-ai \
     --region asia-south1 \
     --update-env-vars="APP_URL=${SERVICE_URL}"

   curl -fsS "${SERVICE_URL}/api/health"
   curl -fsS "${SERVICE_URL}/api/air-quality?lat=28.6139&lon=77.209&name=New%20Delhi"
   ```

6. **Post-Deploy Scaling Hardening Note:**
   - Because Cloud Run scales across multiple isolates, in-memory `MAX_RATE_LIMIT_BUCKETS = 2000` quotas in `src/lib/cache/memory-cache.ts` are per-container instance. For public production traffic spikes, place Cloud Armor / Cloud Load Balancing in front of Cloud Run and adjust `TRUSTED_PROXY_HOPS` accordingly.
