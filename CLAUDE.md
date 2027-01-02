# ROBUST Work App: project guide

Company app (PWA) on top of existing Google Sheets: attendance, checklist, tasks (delegation), order FMS, stock, office expense, admin dashboard. Users are on phones; admin also uses a laptop (layout from 1000 px).

**This repository is PUBLIC.** Never commit sheet IDs, emails, staff names, office coordinates, the filled `Config.gs`, real figures, or tests that hold them. `Config.example.gs` shows the settings without values.

## Parts
| Part | Where | How it goes live |
|---|---|---|
| App | `docs/` (`index.html`, `hi.js` = Hindi words, `sw.js`) | Push to `main`; GitHub Pages serves it |
| Backend | `apps-script/Code.gs` (Google Apps Script web app) | The owner pastes it: Save, Deploy, Manage deployments, edit, **New version**, Deploy |
| Settings | `Config.gs`, only in the Apps Script project | Changed by the owner |

Push straight to `main`, no pull request. `SETUP.md` has the setup and the features.

## Every release
1. App change: raise `APP_V` in `docs/index.html` and `CACHE` in `docs/sw.js` to the same number.
2. Backend change: raise `APP_VERSION` near the top of `Code.gs` (date + letter, always going up) and set `BACKEND_V` in `docs/index.html` to the same value (then step 1 too). Until the owner deploys, admin sees a notice on the overview with both versions; employees see nothing. Give the owner the file with the deploy steps. Opening the web app link shows the version that is running.
3. The app must also work with the previous backend, because it goes live first.
4. New text in the app needs Hindi in `docs/hi.js` (words map, or a pattern in the list `P`; every pattern line ends with a comma).
5. Check the diff for private data before the commit.

## How the backend works
- `doPost` → `api` → `ACTIONS`. `home_` makes everything one person sees; `dashAll_` makes the admin dashboard.
- Speed: `snap_` keeps saved copies of sheet data (ages in `SNAP_AGE`); after a write use `snapSaved_`. When the shape of the FMS copy changes, raise the number at the end of `sig` in `fmsSnap_`.
- Work done directly in the sheets or in Data Studio is noticed by comparing row counts and by the 5-minute `warmUp` timer.
- Offline work is queued on the phone (`QUEUEABLE`, `syncQueue`); `rid` makes sure a repeated send saves only once.
- With `API_URL` empty the app runs on sample data (the `Demo` part of `index.html`), which is used for screen tests.

## Rules decided by the owner
- Google Sheets is the store; work done in the app must show in the sheets and Data Studio.
- Login: email code once per phone, then a 4-digit PIN.
- Attendance: needs internet and location, no camera. Check IN is refused away from the office. A day counts only if somebody checked IN at the office. **Sunday is the weekly off.** Separate from the checklist's LOG IN / OUT. An admin whose email is in the Employees tab also gets Check IN / OUT on the overview.
- Customer issue: **only admin** marks an order (last step only, reason needed) or removes the mark; the dispatch person gets a message. Saved in the O2D tab "Customer Issue" (Status "Removed" = counted again). Such an order is not late, not in OTD % and not in scores. The app's OTD % uses the same rule as the tab "OTD Report".
- Stock in / out waits for admin approval; only that writes to the RM / PM / FG master sheets. Stock out above the available stock is never saved.
- Rupee totals of stock only in Stock Analysis, for this month only.
- Stock history of one product (only admin): `stkHist` / `stkRows` show previous, in or out, and new stock with name and date. Counted back from Current Stock (Opening + In - Out), so only rows that stand in the master's Stock tab change it; waiting entries show without a previous and new.
- Stock page (admin): `stockBy` shows stock out day / week / month wise, as number of products and total quantity, without rupees.
- Only admin sees scores. Employees see only tasks given by admin; tasks from the assistant or the sheet are not shown or notified to them. Admin may delete only tasks given by admin.
- FMS: an order shows only at the step where it is waiting. The next doer is told only after the step before is done. Payment "No" stops the order; stock "No" asks product and lead time. Tapping an order shows every step with planned and actual time.
- Purchase Inward (S4): the Incharge picks materials and quantities in the same sheet (`purInward`, action `purItems` gives names only); `purDone_` writes them as Stock In waiting for admin approval, entry id `S<order>-<n>` so a resend never adds twice. Goods that are not RM, PM or FG: the choice "Not in master sheet" with name and quantity, saved in the Remark column of `Data`; no stock entry.
- New-order forms (the "+" button): `ORDER_FORM_URL` / `PURCHASE_FORM_URL`, shown only to the emails in `ORDER_FORM_BY` / `PURCHASE_FORM_BY` and admin. The bill step is filled in the app (the order number goes in by itself); the second button opens the Google Form pasted in Steps Directory column H for the bill photo (PO_NUMBER becomes the order number PUR-…, VENDOR_NAME the vendor). The PO number and the photo are optional. A bill without the right order number is joined by the vendor name, spelling mistakes allowed (`purJoin_`, `venNear_`); when two orders fit, admin chooses (`purLink_`, `billSheet`). Finished orders by week, month… are in the List view only (`doneCard`), made in the app from `otd`, `more` and `forms`; the search box there also finds them, all time (`doneFind`); a tap reads the order's row for its full history (`orderPast_`, `pastSheet`).
- Purchase FMS (second tab, sheet key `purchase`, functions `pur...`): S1 and S2 go to the Owner chosen in the form, S4 to the Incharge (names and emails in the sheet's tab "People", matched by first name). S3 is the GRN form in the app: damage, bill, counting, each Yes / No. Any No keeps the order moving but makes the whole order red in the app and in the sheet. Admin sees the answers in the card "GRN form results" (`purGrnList_`, also finished orders) in the List view only, and in the order's steps.
- Admin sees every purchase form (order, GRN, inward, bill) in the card "All forms with PDF" of the List view and from the order's steps (`purForms_`); `purPdf_` makes the PDF. Bills whose number is no order number and no PO number are listed there.
- Speed: the checklist `Master` tab takes 20 to 40 seconds to read. Only the 5-minute timer reads it (`chkMaster_`); every request uses that copy plus the ticks in `Consolidated` (`chkTicks_`). Never read that tab in a request of a phone.
- The Kanban page (FMS, Board view) is approved as it is: never add, move or change anything on it unless the owner asks for that change. New FMS information goes in the List view or in the order's steps. S5 writes to the tab "Bill Form".
- Weekly and monthly work shows with its day, and is reminded on its day.
- Reminders about 7:00 on working days, attendance at 19:00 (staff: check OUT / no entry; admin: summary); each phone can turn notifications off.
- Expense: chosen people enter and each sees **only their own** entries, balance and analysis (`expOwn_`, by the first name in "Added By"; the backend never sends the other person's rows). Admin sees everybody and only looks; there each entry shows who added it. On top admin sees one side for each person with a line in the centre (`expSplit`), and below it both together. An entry without a name shows only to admin.
- No test rows in the real sheets.
- Replies to the owner: simple English, short, step by step.
- Item pictures: `docs/pic/<hash>.jpg` (about 3 KB, lists and the Photo column of the master sheets) and `.webp` (big, loads only on a tap, `picShow`). The hash is type + item name, finished goods by SKU (`picOf`, list in `PICS`); no item names in the repo. `sw.js` keeps them in their own cache: raise `robust-pics-N` when a picture changes. In each master the Photo column is one formula that reads the tab `Pictures`; never touch the other formulas there.
