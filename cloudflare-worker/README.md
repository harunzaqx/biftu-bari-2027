# Biftu Bari Secondary School — Cloudflare Worker (D1 + R2)

Self-contained Cloudflare Worker implementing the school's offline-first sync contract (`X-School-Sync-Key`, `/sync`, `/credentials`, and `/media/{assetKey}`).

## Setup & Deployment

1. Install dependencies and authenticate Wrangler inside `cloudflare-worker/`:
   - `npm install`
   - `npx wrangler login`
2. Create the D1 database and R2 bucket:
   - `npx wrangler d1 create biftu-bari-db`
   - Copy the printed `database_id` into `wrangler.toml`.
   - `npx wrangler r2 bucket create biftu-bari-media`
3. Apply the database schema:
   - `npx wrangler d1 execute biftu-bari-db --remote --file=./schema.sql`
4. Set the shared sync secret (`X-School-Sync-Key`):
   - `npx wrangler secret put SCHOOL_SYNC_KEY`
5. Deploy the Worker:
   - `npx wrangler deploy`
6. Connect the PWA in **Settings → Cloud Sync**:
   - Provider: **Cloudflare Worker (D1)**
   - Endpoint URL: your deployed Worker URL
   - Key: the exact `SCHOOL_SYNC_KEY` secret configured above
