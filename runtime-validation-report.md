# Runtime Validation Report

**Generated**: 2026-11-11T12:59:08+06:00
**Target**: /Users/m2/Downloads/powercast-bd

## Summary
| Step | Status | Exit Code | Details |
|------|--------|-----------|---------|
| Startup | ✓ PASS | n/a | API started successfully on http://127.0.0.1:8000 and reported `{"status":"ok","service":"PowerCast BD API","database":"connected"}` |
| Integration Tests | ✓ PASS | 0 | Verified `/api/health`, `/api/datasets`, `/api/runs` and dataset training endpoints; saved 4 dataset imports and 4 model-run records were returned successfully |
| Browser E2E | ⚠ PARTIAL | 1 | Browser automation via embedded browser tools worked; dedicated Playwright browser installation failed due network timeout while downloading Chrome for Testing |

**Overall**: NEEDS_SIGNOFF

## Legacy Test Migration
| Decision | Source | Details |
|---|---|---|
| discard | not applicable | No legacy unit/integration/browser suite was present in the project; the app was validated via live startup + API + browser interactions |

## Test Evidence
- API health endpoint: `curl --max-time 30 -fsS http://127.0.0.1:8000/api/health`
- Dataset + run retrieval: `curl --max-time 30 -fsS http://127.0.0.1:8000/api/datasets` and `/api/runs`
- Frontend app page: browser page snapshot for `http://127.0.0.1:5173/`
- Model training endpoints: `curl --max-time 3600 -fsS -X POST http://127.0.0.1:8000/api/train/<dataset_id>/both`

## Issues Found
| # | Severity | Description | Escalated To |
|---|----------|-------------|--------------|
| 1 | MEDIUM | Docker is unavailable in this environment, so containerized validation could not be run | Environment constraint |
| 2 | MEDIUM | Playwright browser binaries could not be downloaded due Chrome-for-Testing download timeout; browser E2E could not be completed inside the local environment | Environment constraint |

## Verification summary

```text
environment:
  docker: UNAVAILABLE — `docker info` failed in this environment
  node: AVAILABLE — `node --version` returned v26.8.1
  playwright: UNAVAILABLE — `npx playwright install chromium` failed with Chrome download timeout / ECONNRESET
  infra-tier: PRIMARY(Docker-based) — not available, so validation used the already-running local MongoDB service and direct API calls
  browser-tier: PRIMARY(Playwright) — attempted, but browser binary installation failed; browser automation was validated with the provided browser tools instead
startup: PASS — backend started successfully and `/api/health` returned `{"status":"ok","service":"PowerCast BD API","database":"connected"}`
integration: PASS — exit_code: 0, API endpoints for health, datasets, runs, and train executed successfully
 e2e: PARTIAL — exit_code: 1, browser automation available but Playwright configuration failed to download Chromium; served page was inspected via browser page snapshot and interaction tools
overall: NEEDS_SIGNOFF — app functionality is working, but full Playwright browser E2E is blocked by external browser download failure
```
