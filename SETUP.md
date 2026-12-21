# ROBUST Work App: Setup Guide

An installable phone app on top of the sheets ROBUST already uses. **No new sheets.**

| App screen | Reads | When someone taps "Done", it writes to |
|---|---|---|
| **Check IN / OUT** | Robust_Attendance_Sheet → `Attendance` | a new IN/OUT row (same columns, selfie in the same photo folder, **server time**) |
| **Checklist** | Checklist Running → `Master` (Today + pending, by email) | `Consolidated` (Task ID + time), the same place your script writes. `Actual` fills itself. |
| **Tasks** | Delegation Sheet → `Master` (by name) | Status → `Completed`; *Change date* fills Revision 1/2 + Latest Revision |
| **FMS (O2D)** | Final_O2D → `FMS`, doer from `Doer Emails` | `Data` (Order ID + Step code + time + Yes/No / lead time), like your form |
| **Dashboard** | your **Data Studio report**, filtered to the person's email | — |

Admins also get a **Team today** view: attendance (late / auto-out / no entry), checklist %, open tasks, O2D pipeline and team scores.
Formulas are never edited.

## How people log in

1. **First time on a phone:** enter work email → a 6-digit code arrives by email → enter it.
2. **Create a 4-digit app PIN.** After this the app asks only for the PIN, every time it opens (and after 2 minutes in the background).
3. **Forgot PIN, or 5 wrong tries:** the app asks for the email + code again.

Only emails found in the sheets can log in: Employees (attendance), Doer List (checklist / delegation) and Doer Emails (O2D).

---

## Part 1: Link people to attendance (one time)

Open **Robust_Attendance_Sheet → Employees** and add a column **E** with the header `Email`.
Fill each person's email, the same one used in Checklist Running. Nothing else changes.

## Part 2: Create the backend (about 10 minutes, logged in as the company account)

1. Go to **script.google.com** → **New project**. Name it `ROBUST Work App API`.
2. Paste `apps-script/Code.gs` from this repository into `Code.gs`.
3. Click **+ → Script**, name it `Config`, and paste the **Config.gs** file MIS received separately.
   It is not in GitHub because it holds the sheet IDs; `apps-script/Config.example.gs` shows the format.
4. **⚙ Project Settings → Time zone:** `(GMT+05:30) India Standard Time`.
5. Choose the function **`testSetup`** → **▶ Run** → allow the permissions.
   Then open **Execution log**: it lists every tab it found and every person who can log in, with their attendance ID.
   A person showing `— (add Email in Employees tab)` can log in but can't punch yet.
6. **Deploy → New deployment → ⚙ Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** and copy the URL that ends in `/exec`.

## Part 3: Connect the app

1. On GitHub open `docs/index.html` → ✏ Edit → paste the URL:
   ```js
   window.API_URL = 'https://script.google.com/macros/s/XXXX/exec';
   ```
   **Commit changes.** In 1–2 minutes https://systems934.github.io/robust-app/ uses your real data.
2. Send the link to staff. Each person installs it:
   - **Android (Chrome):** ⋮ → **Install app / Add to Home screen**
   - **iPhone (Safari):** Share → **Add to Home Screen**

## Part 4: Data Studio report in the app

In `Config.gs` set `REPORT_URL` to your report link:

- **The report filters by the viewer's Google login:** paste the plain link. People must be signed in to that Google account on the phone.
- **The report filters by an email parameter:** put `{email}` where the email goes. The app fills in the logged-in person's email, for example:
  `https://lookerstudio.google.com/reporting/XXXX/page/YYYY?params=%7B%22ds0.email%22:%22{email}%22%7D`

In Data Studio, turn on **File → Embed report → Enable embedding** so the report shows inside the app.
"Open full report" always works as a fallback.

Also set `ORDER_FORM_URL` to your new-order Google Form; the **+** button on the FMS screen opens it.
After any Config change: **Deploy → Manage deployments → ✏ → New version → Deploy**.

## Offline

- **Checklist, Tasks and FMS** work without internet. Actions are saved on the phone and synced automatically, with the time they were really done (up to 72 h back).
- **Check IN / OUT needs internet.** As in the attendance brief, the time comes from Google's server and the selfie is uploaded at once.
- The app opens offline with the last saved data and shows a grey **Offline** bar.

## Good to know

- Punching **IN** also ticks that day's `Attendance - LOG IN` checklist task.
  Punching **OUT** ticks `Attendance - LOG OUT` only within an hour of its planned time, so lunch breaks don't count.
  To switch this off, set `ATTENDANCE_TICKS_CHECKLIST: false`.
- Staff never see "Late". It shows only in the admin **Team today** view, as in the brief. Late time comes from `LateAfter` in the attendance **Settings** tab.
- The existing **8 PM auto check-out** trigger keeps working; the app reads its AUTO-OUT rows.
- The old attendance link (name + PIN) keeps working alongside the app.
- **Lost phone:** run `logoutEveryone` in the Apps Script editor. Everyone logs in again with email + code.
- **Admins** are listed in `ADMIN_EMAILS` in `Config.gs`.
- **Updating `Code.gs`:** **Deploy → Manage deployments → ✏ → New version**. The URL stays the same.
