# StudyHub — Production Deployment (Step 3)

Premium study-materials store for MSBTE Diploma & DBATU BTech students:
8 products, 3 bundles, STUDY20 coupon, student accounts, owner admin +
owner-assigned co-admins,
view-only paid files with buyer-email watermark, manual UPI QR payments with
admin approval (Razorpay code dormant for later), and a
free library (PYQ Papers · Study Notes · Micro Projects, with live counts
from Supabase) synced from Google Drive, login-first access (Login / Sign Up
with full name + optional referral code / Forgot Password first; material
opens only after login), Daily Quiz/MCQ practice with streak + leaderboard,
a Student Doubts section, and an **Install App** PWA button. Support: studyhubowner@gmail.com · Telegram @StudyHubOwner.

**Stack (one coherent approach):** React + Vite + Tailwind frontend on
**Netlify** (`netlify.toml` in this package); **Supabase** for Postgres, Auth,
Storage and Edge Functions (Razorpay order/verify/webhook, view-only file
access, Drive sync).
No secret keys are in this package — you paste them into Supabase/Netlify
settings yourself. **Never send secret keys in chat or commit them to GitHub.**

---

## 0. Accounts you need (free tiers are enough to start)
- [ ] Razorpay account with KYC approved (for live payments)
- [ ] Supabase account — https://supabase.com
- [ ] Netlify account — https://app.netlify.com (sign in with GitHub)
- [ ] GitHub account (you have github.com/ujwalmore)
- [ ] Google Cloud account (free Drive API key for sync)
- [ ] A domain, e.g. `studyhub.in` (~₹800–₹1,200/yr) — optional at first;
      the free `*.netlify.app` URL works for testing

## 1. Supabase — database, auth, storage
1. Supabase → **New project** (region: Mumbai `ap-south-1` if offered). Save the database password.
2. **SQL Editor** → paste and run `supabase/migrations/0001_schema.sql`
   (tables, RLS, admin guard, storage buckets `covers` + private `product-files`).
3. **SQL Editor** → paste and run `supabase/migrations/0002_seed.sql`
   (8 products, 3 bundles, STUDY20).
3b. **SQL Editor** → paste and run `supabase/migrations/0003_manual_payments.sql`, then `supabase/migrations/0004_name_phone_required.sql` (compulsory payer name/phone; also run 0004 alone on a database where 0003 already ran)
   (manual UPI payments: `manual_payments` table, private `payment-proofs`
   bucket, submit/review RPCs). Required for the current checkout.
3c. **SQL Editor** → paste and run `supabase/migrations/0005_profile.sql`
   (student profile: `full_name` + `phone` on profiles, backfilled from
   past payments; students can update only their own name/phone — email,
   role and suspension can never be changed from the website). Required
   for the My Profile edit form; the page still loads without it.
3d. **SQL Editor** → paste and run `supabase/migrations/0006_profile_course.sql`
   (profile `course` + `university` + `avatar_url`; students can update only
   their own editable profile fields). Until it runs, course/university/avatar
   save on the student's device only.
3e. **SQL Editor** → paste and run `supabase/migrations/0007_admin.sql`
   (best admin dashboard: exact admin stats RPC, admin-only student
   suspend/unsuspend RPC, message read/replied tracking, dashboard-managed
   coupons honoured by the manual-payment RPC, suspended students blocked
   from new payment submissions, and grants that match the existing RLS).
   The dashboard still loads before 0007, but those features need it.
3f. **SQL Editor** → paste and run
   `supabase/migrations/0008_notifications_presence.sql`
   (admin notifications to all students or one student, student bell with
   unread/read tracking, Realtime notification inserts, and live-visitor
   presence heartbeat fallback). Until it runs, the bell shows no
   announcements and live visitors use Realtime presence only.
3g. **SQL Editor** → paste and run
   `supabase/migrations/0009_notifications_history_fix.sql`
   (repairs alternate/missing notification columns from partial migrations,
   adds an explicit admin-read-all policy, and the `admin_notifications()` /
   `my_notifications()` RPC fallbacks so admin Notification History always
   shows sent notifications).
3h. **SQL Editor** → paste and run
   `supabase/migrations/0010_quiz_doubts_auth.sql`
   (login-first profile/referral fields — sign-up full name + optional
   referral code saved to the profile, a referral code generated per
   student; Daily Quiz/MCQ tables with seed questions, attempts, streak
   data and leaderboard RPC; Student Doubts + answers + reports with RLS;
   and catalogue reads tightened to logged-in students). **Run 0010 before
   deploying the login-first frontend** so quiz/doubts/referral data saves
   in Supabase for all students; before it runs, the UI falls back to
   sample questions and on-device doubt saving for trying the screens.
3i. **SQL Editor** → paste and run
   `supabase/migrations/0011_quiz_departments.sql`
   (department-wise quiz: adds `department`/`is_sample` to quiz questions and
   `department`/`semester` to attempts, a `quiz_subjects` catalogue table
   with all engineering departments — CSE, IT, AIML, AI-DS, EXTC, ECE,
   Electrical, Mechanical, Civil, Chemical — × Semester 1–8 subjects
   (320 entries, 143 unique subjects), and 286 clearly-flagged sample MCQs,
   2 per subject; idempotent by question text). The frontend ships the same
   catalogue/sample bank (`src/lib/quizCatalog.js`) and merges it with DB
   rows, so department/semester/subject quiz filters work even before 0011
   runs; run it so admin-added questions and attempts save department data.
3j. **SQL Editor** → paste and run
   `supabase/migrations/0012_quiz_random_20.sql`
   (records `question_ids` + `is_random` on quiz attempts so a requiz can
   avoid the previous set even after local storage is cleared). No huge
   seed is needed: the frontend expands every subject to a 40-question
   local sample bank (`src/lib/quizBank.js`), merges real admin-added DB
   questions, and draws **20 random MCQs with shuffled options** for every
   subject attempt, requiz and Daily Mixed Quiz.
3k. **SQL Editor** → paste and run
   `supabase/migrations/0013_rewards_referrals_streaks.sql`
   (Referral Rewards + Daily Streak Rewards: `daily_activity` table with
   RLS, `record_daily_activity()` so students cannot forge streak days,
   and `my_rewards_summary()` returning referral count/points, recent
   referred sign-ups as display name + join date only, activity dates and
   quiz totals). Smart Search Suggestions, the Important Questions
   Predictor and Share/Invite work in the frontend without this migration;
   streak/referral UI falls back to on-device data until 0013 runs.
   Coupon rewards at 3/5/10 referred friends are requested by the student
   and verified/sent by admin — no discount coupon is auto-created.
3l. **SQL Editor** → paste and run
   `supabase/migrations/0014_co_admin.sql`
   (owner-assigned co-admins: adds the `co_admin` role, `is_owner()` /
   `is_co_admin()` / updated `is_admin()`, and owner-only
   `assign_co_admin(email)` / `remove_co_admin(email)` / `list_co_admins()`
   RPCs. Run this before deploying the Team-tab frontend; until it runs,
   assign/remove is blocked and the owner sees a migration reminder.)
3m. **SQL Editor** → paste and run
   `supabase/migrations/0015_admin_table_grants.sql`
   (repairs “permission denied for table products” when admin saves a
   product: re-asserts table GRANTs + admin RLS policies for
   products/bundles/bundle_products/coupons/resources and related admin
   tables. Authenticated CRUD is still RLS-limited to admin writes; anon
   gets no catalogue/admin writes. Safe to re-run.)
3n. **SQL Editor** → paste and run
   `supabase/migrations/0016_signup_phone.sql`
   (required sign-up phone number: saves the normalized +91 mobile number
   from sign-up metadata into `profiles.phone` with the full name, and
   backfills existing profiles from sign-up metadata where available.
   Safe to re-run. Run before deploying the required-phone sign-up form.)
3o. **SQL Editor** → paste and run
   `supabase/migrations/0017_admin_audit_fixes.sql`
   (admin/database audit repair: atomic bundle + notification RPCs,
   required-phone profile completion RPC, payment cart de-duplication and
   deliverable-file checks, doubt/message/quiz guard triggers, storage
   bucket limits/MIME types, and re-asserted RLS/grants for all admin
   tables. No rows are deleted. Run this **before** deploying the matching
   frontend, because bundle saving now calls `admin_save_bundle`.)
   Also redeploy the `drive-sync` and `get-view-url` Edge Functions from
   this repo so co-admin checks and Drive-sync de-duplication in
   `supabase/functions/` are the versions running in Supabase.
3p. **DBATU Quiz architecture:** run
   `supabase/migrations/0018_dbatu_quiz.sql`, then
   `supabase/seeds/0018_dbatu_catalog_seed.sql`, then
   `supabase/seeds/0019_dbatu_question_seed.sql`, **before** deploying the
   matching frontend. Migration 0018 removes direct student reads of
   `quiz_questions` and direct attempt inserts; students start/submit only
   through `start_dbatu_quiz` / `submit_dbatu_quiz`, so correct answers and
   explanations are not exposed before submission. Only 8 scopes are seeded
   and shown: First Year, Computer/CSE, IT, EXTC, Electrical, Mechanical,
   Civil and AI & ML / AI & DS; the seeds archive any previously seeded
   programme outside those scopes and the student/admin UI filters to the
   same allowlist. Regenerate both seeds with `npm run quiz:seed:generate`
   (8 programmes, 583 mappings, 392 deduplicated banks, 272 quiz-eligible
   banks; question seed publishes 259 unique banks / 341 official mappings
   from 213 deduplicated 50-question files = 12,950 question rows). The
   remaining 35 official mappings (7 First-Year choice/audit subjects
   repeated across programmes), 49 awaited bucket slots and 158 excluded
   lab/project rows are listed in
   `quiz-data/dbatu-question-import-manifest.json` and stay unpublished;
   official gaps remain “Official syllabus awaited”. A subject bank
   publishes only with exactly 50 unique validated MCQs; each attempt draws
   20 random questions and requiz avoids the previous set when possible.
   Admin/co-admin manage the 8 programmes, mappings, questions, JSON/CSV
   import and attempts in Admin → Quiz. Redeploy `drive-sync` too:
   scheduled calls must send `x-sync-secret` matching the `SYNC_SECRET`
   Edge Function secret; there is no service-role fallback, and missing
   secrets fail explicitly.
3q. **Profile photo upload:** run
   `supabase/migrations/0021_profile_photo.sql` before deploying the matching
   frontend. It creates the public-read `avatars` Storage bucket (2 MB,
   JPG/PNG/WebP) with own-folder insert/update/delete policies, keeps
   `profiles.avatar_url` as the saved photo URL, adds the signed-in-only
   `get_public_avatars(uuid[])` lookup used for Doubts author photos, and
   adds `avatar_url` to `list_co_admins()`. The browser validates JPG/PNG/
   WebP up to 5 MB, center-crops square and uploads a resized 512×512 WebP
   to `avatars/<user-id>/...`; removing the photo clears `avatar_url` and
   deletes the user's own stored object.
3s. **Admin security policy + audit log:** run
   `supabase/migrations/0022_privacy_hardening.sql` first, then
   `supabase/migrations/0023_admin_audit_log.sql`, before deploying the
   matching frontend to Vercel only. Admin → Security shows the Admin Panel
   Security Policy to owner/co-admins. Free material is for signed-in,
   non-suspended students; paid material unlocks only after admin payment
   approval and purchase activation. Students cannot open Admin. Co-admins
   cannot change the owner/team, security settings or audit log. Migration
   0023 adds an owner-only audit log for manual payment approval/rejection,
   co-admin assignment/reactivation/removal, and product
   publishing/unpublishing/deletion, without copying UTRs, payer phone
   numbers, payment screenshots or paid-file paths into the log.
3r. **Google + Apple login (optional, configure before announcing it):**
   The login screen shows Google / Apple / student-sign-up tiles. Google and
   Apple use Supabase OAuth (`signInWithOAuth`) and redirect back to the site
   origin; the cap tile opens normal student Sign Up. After OAuth, a student
   whose profile has no phone number must complete the required phone screen
   before material opens. If a provider is not enabled in Supabase, the site
   shows a friendly “not enabled yet” message and email login still works.
   - **Supabase URL configuration:** Authentication → URL Configuration →
     Site URL = `https://college-studyhub.vercel.app`; add Redirect URLs
     `https://college-studyhub.vercel.app/**` and, while it is still used,
     `https://college-studyhub.netlify.app/**` (plus localhost for local dev).
   - **Google:** Google Cloud Console → APIs & Services → Credentials →
     Create OAuth client ID → Web application. Authorized JavaScript origins:
     the StudyHub site origin(s) above. Authorized redirect URI:
     `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`. Then Supabase →
     Authentication → Providers → Google → enable and paste the Client ID and
     Client Secret there only (never in GitHub/chat).
   - **Apple:** Requires a paid **Apple Developer Program** membership
     (Apple charges about US$99/year; a free Apple ID is not enough for Sign
     in with Apple on a website). In Apple Developer → Certificates,
     Identifiers & Profiles: create an App ID with Sign in with Apple, create
     a Services ID for the website, configure its domain
     (`college-studyhub.vercel.app`) and Return URL
     `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`, complete domain
     verification if Apple asks, and create a Sign in with Apple key (.p8).
     Then Supabase → Authentication → Providers → Apple → enable and enter the
     Services ID, Team ID, Key ID and .p8 private key there only. Apple may
     return a private-relay email; the required-phone completion screen still
     applies before material access.
4. **Authentication → Providers → Email**: enable. Keep “Confirm email” ON.
5. **Project Settings → API**: copy **Project URL** and **anon public key**
   (frontend) and **service_role key** (server secret — never expose).
6. Create your admin account: sign up on the deployed site (step 4) with
   **studyhubowner@gmail.com** — the database trigger makes only this email
   the owner admin; students can never self-assign admin or co-admin.

## 2. Supabase — Edge Functions + secrets
Install the CLI (`npm i -g supabase`), then from this folder:
```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase functions deploy create-razorpay-order
supabase functions deploy verify-razorpay-payment
supabase functions deploy razorpay-webhook --no-verify-jwt
supabase functions deploy get-view-url
supabase functions deploy drive-sync
supabase secrets set RAZORPAY_KEY_ID=rzp_test_xxx RAZORPAY_KEY_SECRET=xxx \
  RAZORPAY_WEBHOOK_SECRET=xxx GOOGLE_DRIVE_API_KEY=xxx SYNC_SECRET=pick-a-long-random-string
```
(`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` are provided
to functions automatically.)

**Daily Drive sync (optional):** Supabase → Database → Extensions → enable
`pg_cron` + `pg_net`, then schedule a daily POST to
`https://YOUR-PROJECT.supabase.co/functions/v1/drive-sync` with header
`x-sync-secret: <your SYNC_SECRET>`. Or just run `npm run drive:sync`
manually / trigger it from the admin panel.

## 3A. Manual UPI payments (current checkout)
Razorpay is paused. Checkout is manual:
1. Logged-in student sees the PhonePe QR (payee **UJWAL NAMDEO MORE**,
   `public/payment-qr.jpg`, embedded via `src/lib/paymentQr.js`) and pays the
   exact cart total from any UPI app.
2. Student submits the **UTR / transaction ID** (required, unique),
   **payer name and 10-digit Indian mobile/WhatsApp number (both
   compulsory**, validated in the form and again server-side in the RPC;
   `+91`/spaces accepted, stored as `+91XXXXXXXXXX`) plus an optional
   payment screenshot (private `payment-proofs` bucket). The `submit_manual_payment` RPC recomputes the amount
   from database prices (STUDY20 = 20% off bundles) and creates the order as
   `pending_approval`.
3. Student sees “Payment submitted — waiting admin approval” and the order
   status under **My Profile → My Orders & Payments**. My Profile also shows the student's details, stats and purchased notes/projects.
4. Admin (owner, or a co-admin assigned by the owner) opens **Admin → Payments**,
   verifies UTR + amount in the PhonePe/UPI app, views the screenshot
   (signed URL), then **Approve & Unlock** or **Reject**.
   `review_manual_payment` is atomic and double-approve-proof; approval
   inserts `purchases` rows (bundles expand to products), rejection unlocks
   nothing. Payments can be searched/filtered by status and exported to CSV.

### Admin dashboard
The owner (`studyhubowner@gmail.com`) and co-admins assigned by the owner
see the Admin UI, and every write is still enforced server-side by RLS /
admin RPCs — students cannot access admin data or suspend anyone. A co-admin
gets the full dashboard/actions below, but only the owner sees **Team** and
can assign/remove co-admins; co-admins cannot change roles, suspend the
owner/co-admins, or change the owner. Tabs:
- **Overview:** approved revenue, pending payments, orders, students,
  products, free-resource counts by section, bundles/coupons/messages,
  recent payments/orders, and warnings for published products with no
  private file and bundles containing no products.
- **Payments:** search, status filter, screenshot, WhatsApp payer link,
  approve/reject, CSV export.
- **Products:** add/edit/delete, price, publish/unpublish, featured, cover
  image upload/path, private PDF/ZIP upload or `file_path`, search.
  Confirm the price before publishing any note/project.
- **Bundles:** add/edit/delete, price, publish state and included products.
- **Coupons:** add/edit/enable/disable/delete; active coupons apply at
  checkout and are re-validated in `submit_manual_payment` after 0007.
- **Students:** search name/email/phone/course/university, order count and
  paid spend, email/WhatsApp links, suspend/unsuspend via admin RPC.
- **Resources:** PYQ/Notes/Micro counts, **Run Drive Sync** button (invokes
  the `drive-sync` Edge Function as admin) and last sync runs/errors.
- **Team (owner only):** assign a co-admin by an existing student account
  email, list current co-admins, and remove co-admin access (the account
  becomes a normal student again). The student must sign up first.
- **Notifications:** send an announcement to **all students** or to one
  searched/selected student, with optional link; history and delete.
  Students see unread badge + bell panel, mark read / mark all read
  (requires migrations 0008 + 0009).
- **Quiz:** DBATU-affiliated B.Tech Department → Year 1–4 → Semester 1–8 →
  Subject → Quiz, using only the verified official catalogue seed. Admin and
  co-admin manage departments/programmes, subject mappings/banks, questions,
  exactly-50 JSON/CSV imports, publish gates and attempts/sessions with
  search and programme/year/semester/status/difficulty filters. Published
  subjects have exactly 50 unique MCQs (4 options, correct answer, short
  explanation, syllabus unit, easy/medium/hard); students get 20 random
  questions per attempt, explanations after server grading, requiz changes,
  optional timer, streak and leaderboard. Unverified semesters show
  “Official syllabus awaited” and are never filled from another syllabus.
- **Doubts:** moderate Student Doubts — answer as admin, pin/resolve/hide/
  delete, reported doubts first. Students ask (title/body/subject/board/
  semester), search/filter, answer, mark own doubt resolved, delete own,
  and report others (requires 0010 for cross-student sync).
- **Messages:** search, unread/replied tracking, reply by email, Telegram,
  mark read/replied and delete.
5. To change the QR later: replace `public/payment-qr.jpg` and regenerate
   `src/lib/paymentQr.js` with the new image as a base64 data URI, then push.


### Install App (PWA)
- **Install App** buttons are on the login screen, header, Home, My Profile
  and Settings. Android/desktop Chrome/Edge use the native
  `beforeinstallprompt` flow; iPhone/iPad Safari shows step-by-step
  **Share → Add to Home Screen → Add** instructions. Once installed, the
  header button hides and Home/Profile/Settings show a disabled
  **App Installed** state.
- `public/manifest.webmanifest` defines StudyHub as a standalone app with
  192×192, 512×512 and maskable icons plus the existing logo/icon.
- `public/sw.js` caches only the public app shell, hashed build assets,
  manifest and brand icons for offline opening. It never caches Supabase/API
  responses, auth/session data, payment data, private paid files, payment
  proofs or downloads. Private material still requires login and live data.


## 3. Razorpay — keys + webhook (dormant, re-enable later)
1. Razorpay Dashboard → switch to **Test Mode** → Settings → API Keys →
   **Generate Test Key**. Copy Key ID (`rzp_test_…`) and Key Secret into the
   Supabase secrets above. Test UPI: `success@razorpay`.
2. Settings → **Webhooks → Add**: URL
   `https://YOUR-PROJECT.supabase.co/functions/v1/razorpay-webhook`,
   secret = same value as `RAZORPAY_WEBHOOK_SECRET`,
   events: `payment.captured`, `payment.failed`.
3. After KYC approval, generate **Live** keys and replace the test keys in
   Supabase secrets + `VITE_RAZORPAY_KEY_ID` in Netlify. That is the only
   change needed to take real money (~2% + GST per successful payment).

## 4. GitHub + Netlify — deploy the frontend
```bash
git init && git add . && git commit -m "StudyHub production"
git remote add origin https://github.com/ujwalmore/studyhub.git
git push -u origin main
```
1. Netlify → **Add new site → Import an existing project → GitHub** →
   authorize and pick the `ujwalmore/studyhub` repo.
2. Build settings are read automatically from `netlify.toml` in this package
   (build command `npm run build`, publish directory `dist`, SPA redirect
   `/* -> /index.html`). If Netlify asks, enter those same values.
3. **Site configuration → Environment variables** → add these (Production):
   | Variable | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | `https://YOUR-PROJECT.supabase.co` |
   | `VITE_SUPABASE_ANON_KEY` | anon public key from Supabase |
   | `VITE_RAZORPAY_KEY_ID` | `rzp_test_…` first, live Key ID after KYC |
   | `VITE_ADMIN_EMAIL` | `studyhubowner@gmail.com` |
   | `VITE_SITE_URL` | your site URL, e.g. `https://studyhub.netlify.app` |

   Only these `VITE_` values go in Netlify. Secret keys (service_role,
   Razorpay Key Secret, webhook secret) live **only** in Supabase secrets.
4. **Deploy site**. Open the `*.netlify.app` URL and check the store loads
   with live data. Every future `git push` to `main` redeploys automatically.
5. **Custom domain (optional):** Site configuration → **Domain management →
   Add a domain** → enter your domain (e.g. `studyhub.in`) → follow the DNS
   records Netlify shows at your domain registrar. Netlify provisions a free
   HTTPS certificate automatically once DNS verifies; then update
   `VITE_SITE_URL` to the custom domain and redeploy.

## 5. Upload your product files + import the free library
1. Supabase → Storage → `product-files` → upload each product PDF/ZIP
   (private bucket). Then set `products.file_path` to the uploaded path
   (Table Editor → products). Covers go in the public `covers` bucket
   (`cover_path`), or keep the built-in gradient covers.
2. Google Cloud Console → enable **Drive API** → Credentials → API key
   (restrict it to Drive API). Put it in Supabase secrets (step 2).
3. Import the free resources — either trigger `drive-sync` as admin,
   or locally:
   ```bash
   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... GOOGLE_DRIVE_API_KEY=... npm run drive:sync
   ```
   Folders must stay shared as “Anyone with the link can view”.
   De-duplication is by Drive file ID, so re-running never duplicates.
   (51 Google Docs/Slides were skipped previously — export those as PDF in
   Drive to include them.)

## 6. Final checks before sharing (do all of these)
- [ ] Sign up as admin with studyhubowner@gmail.com; run migration 0007 and confirm Admin Overview/Payments/Products/Bundles/Coupons/Students/Resources/Messages load.
- [ ] Sign up as a test student; confirm **no** Admin access anywhere.
- [ ] Test-mode purchase with UPI `success@razorpay`; file unlocks in My Library.
- [ ] Paid file opens **view-only inside the site** with your email watermark;
      logged-out/non-buyer access is denied.
- [ ] STUDY20 takes 20% off a bundle at checkout; invalid coupon is rejected.
- [ ] PYQ / Notes / Micro Projects counts and search (“Summer 2024”) work on your phone.
- [ ] Confirm the **DSA price**: seeded at ₹49 (the Space showed ₹1, likely a
      test price) — change in Table Editor if you want a different price.
      Remember your rule: ask/confirm price before publishing any new
      note/project.
- [ ] Switch Razorpay to live keys, make one real ₹10–₹49 purchase with your
      own UPI, confirm access unlocks and money appears in Razorpay.
- [ ] Test **Install App** on Android Chrome and iPhone Safari (Share → Add
      to Home Screen); confirm the installed app opens standalone and the
      button changes to App Installed.
- [ ] Share the link on Telegram @StudyHubOwner and Instagram.

## Local development
```bash
npm install
cp .env.example .env   # fill VITE_ values
npm run dev
npm run build          # production build check
```
Without `.env` values the app runs in demo mode with the seed catalog, so
you can preview the design before connecting accounts.

## Security notes
- Prices are always read from the database on the server; the browser total
  is never trusted. Payment signature **and** webhook are verified before
  access is granted; granting is idempotent (no double sales).
- Orders/purchases can only be written by Edge Functions (service role);
  RLS lets students read only their own rows.
- Only `studyhubowner@gmail.com` can be the owner admin, and only the owner
  can assign/remove co-admins — enforced by database triggers, owner-only
  RPCs, RLS policies, and the Drive-sync/viewer Edge Functions. Students and
  co-admins have no direct role-update grant, so nobody can self-assign.
- Paid files: private bucket, 60-second signed URLs after a purchase check,
  buyer-email watermark, save/print blocking. See `docs/VIEWER.md`.

Deploy trigger: login quiz doubts install app.
