# View-only viewer design

Paid files must open **inside StudyHub only** — no download to phone storage.

## Current production design (in this package)
1. Product files live in the **private** Supabase Storage bucket `product-files`.
   There is deliberately **no student SELECT policy** on that bucket, so no
   student can list or fetch a file directly.
2. When a buyer taps View, the app calls the `get-view-url` Edge Function.
   It verifies (server-side, service role): logged-in user → purchase row for
   that product (or free product, or the owner admin) → then mints a
   **60-second signed URL**.
3. The app renders that URL in an in-website viewer iframe, overlays a
   diagonal **buyer-email watermark**, and blocks right-click, long-press
   save, drag, and printing (`@media print` hides the viewer).
4. Signed URLs expire in 60 seconds and are re-minted per open, so a shared
   link dies almost immediately.

## Honest limit
No website can fully stop screenshots or photos of the screen. The watermark
ties any shared screenshot to the buyer's account — that is the deterrent.

## Stronger upgrade (matches the Muse Space viewer exactly)
Render PDF pages to images **on the server** (e.g. a small serverless function
or Supabase Edge Function using a PDF renderer, or pre-render pages to the
private bucket at upload time) and serve only page images through the same
purchase check, watermark burned into each page image. Then the original
PDF/ZIP bytes never reach the browser at all. ZIP projects: list contents
server-side and render text/code/image/PDF entries the same way.
