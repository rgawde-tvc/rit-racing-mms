# RIT Racing — Manufacturing Management System (MMS)

Full-stack manufacturing workflow app for RIT Racing built with React, TypeScript, Tailwind CSS, and Supabase (Postgres RPCs, RLS, and Edge Functions).

## Included Modules
- **Database (`supabase/migrations/`)**: Schema, views, transactional RPCs, and Row-Level Security policies.
- **Edge Functions (`supabase/functions/`)**:
  - `slack-dispatch`: Drains `slack_outbox` and sends Block Kit notifications to machinists and channels.
  - `slack-interactions`: Handles interactive Slack button callbacks (accept/decline remake offers) with HMAC signature verification.
  - `google-drive-sync`: Uploads/links PDF drawings to Google Drive and records new `print_revisions`.
  - `scheduled-jobs`: Marks overdue assignments (>3 days past due) and expires unanswered remake offers.
- **Frontend (`src/`)**: Dashboard, Prints catalog & detail/revisions, Assignments, Inspection & Remakes, Analytics, and Settings.

## Quick Start
```bash
npm install
cp .env.example .env
npm run dev
```

## Deploy Supabase Backend
```bash
supabase db push
supabase functions deploy slack-dispatch
supabase functions deploy slack-interactions --no-verify-jwt
supabase functions deploy google-drive-sync
supabase functions deploy scheduled-jobs --no-verify-jwt
```
