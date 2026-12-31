# Architecture decision evaluation and free-tier feasibility (`P2-R005`)

## 1. Verified official Firebase & scheduler limits (December 2026)

| Service / Feature | Verified Official Limit / Policy | Source & Implication |
|---|---|---|
| **Cloud Firestore (Spark — No-Cost Plan)** | **1 GiB** total stored data; **50,000** document reads/day; **20,000** document writes/day; **20,000** document deletes/day; **10 GiB/month** network egress (resets midnight Pacific; 1 free DB/project). | Official Firebase Pricing / Cloud Firestore Quotas. Core tracking fits comfortably for small user counts; **application-managed cleanup** must stay within `20,000 deletes/day`. |
| **Native Firestore TTL Policies** | **Requires Blaze (pay-as-you-go) billing plan.** Zero free usage for TTL deletes, PITR, backups, restores, or clones. | Official Cloud Firestore TTL & Pricing docs. **Cannot be used on Spark free tier.** Replaced by bounded application-managed cleanup during `process-due` / user sessions. |
| **Cloud Storage for Firebase** | **Not available on Spark plan.** Creating a bucket requires linking a Google Cloud Billing account (**Blaze plan**), even though Blaze includes a monthly no-cost quota. | Official Firebase Storage Pricing docs. **Not enabled silently (`Q-006`).** Default document backup uses `$0` local/user-owned storage unless Owner approves Blaze. |
| **External Scheduler / Express Host** | Free-tier PaaS (e.g., Render free web service / Vercel hobby) sleeps on inactivity or has short serverless execution windows. | Phase 0 `GAP-026`. Cannot guarantee real-time background cron without external trigger; in-app inbox (`FE-027`) is primary, push is best-effort (`Q-011`). |
| **External AI / Search / Email Providers** | Free-tier RPM/TPM/daily limits vary by vendor (Groq, NVIDIA, OpenRouter, Cohere, Resend) and change without notice. | **Unverified — do not assume free-tier permanence.** Enforced via `aiUsage` budget caps (`FR-046`) and AI-independent core fallback (`NFR-007`). |

---

## 2. Quantitative free-tier feasibility estimates (`1`, `10`, and `100` active users)

### Explicit Modeling Assumptions (Not Verified Telemetry)
- **Active User Daily Profile:** `2` check-ins/edits (`2` writes + `4` `healthRecords` writes), `1` goal recompute (`2` reads, `1` write), `1` dashboard/history load (`25` reads), `1` notification job (`2` writes, `1` delete cleanup after 30d), `2` AI/assistant turns (`4` `aiUsage` reads/writes), `1` weekly report (`~10` docs/year).
- **Average Document Size:** `~1.5 KB` structured doc; `~250 KB` encrypted structured JSON backup/user (local/user-owned by default).

| Metric | Verified Spark Limit | 1 Active User (Est.) | 10 Active Users (Est.) | 100 Active Users (Est.) | Quota Status & Risk |
|---|---|---:|---:|---:|---|
| **Firestore Storage** | `1 GiB` (`1,048,576 KB`) | `~1.2 MB` / yr | `~12 MB` / yr | `~120 MB` / yr | **Safe** (<12% of 1 GiB/yr even at 100 users) |
| **Daily Reads** | `50,000 / day` | `~35 / day` | `~350 / day` | `~3,500 / day` | **Safe** (~7% at 100 users; pagination prevents spikes) |
| **Daily Writes** | `20,000 / day` | `~15 / day` | `~150 / day` | `~1,500 / day` | **Safe** (~7.5% at 100 users) |
| **Daily Deletes (App-Managed Cleanup)** | `20,000 / day` | `~2 / day` | `~20 / day` | `~200 / day` | **Safe** (~1% at 100 users; capped at `200 deletes/run`) |
| **Cloud Backup Storage** | `$0` (Local/User Drive) / Blaze if Cloud | `0 MB` app cloud | `0 MB` app cloud | `0 MB` app cloud | **Safe** if user-owned; requires Blaze if Firebase Storage |
| **Notification Workload** | `20K writes / 50K reads` | `~3 ops / day` | `~30 ops / day` | `~300 ops / day` | **Safe**; cron sleep limits push timeliness, not quota |
| **External AI / Email API** | Vendor-dependent | `~2–5 calls / day` | `~20–50 calls / day` | `~200–500 calls / day` | **Medium Risk** at 100 users if vendor RPM/RPD tightens |

### Safe fallback when free-tier quotas are reached
1. **Firestore Quota (`429 / resource-exhausted`):** Client caches (`hg-sync-queue` + `persistentLocalCache`) hold pending writes safely on Trusted Devices; UI displays honest `"Sync paused — service quota reached; local data safe"` banner with manual JSON export (`FR-051`).
2. **AI / Email Quota:** AI endpoints return `429`; core manual tracking, routines, history, and emergency gate continue 100% locally (`NFR-007`).

---

## 3. Phase 2 design parameter summary

All 14 technical design parameters (custom tracker IDs, historical versioning, calendar/conflict locking, bounded `scheduleVersions/{v}` + `periodLogs/{YYYY-MM}`, Trusted/Shared Device modes, `hg-sync-queue` + `operationReceipts` + `dataGeneration`, app-managed TTLs, AES-256-GCM backups, `$0` user-owned backup default, 6 revocable consents, best-effort notifications, assistant session indexing, authenticated support, and provisional Windows/Android performance budgets) are evaluated with options, trade-offs, and consequences in [10 — Open Architecture Decisions](10-Open-Architecture-Decisions.md) and [14 — Technical Decision Register](14-Technical-Decision-Register.md).
