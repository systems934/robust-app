# ROBUST Work App: Setup Guide

An installable phone app on top of the sheets ROBUST already uses. **No new sheets.**

| App screen | Reads | When someone taps "Done", it writes to |
|---|---|---|
| **Check IN / OUT** | Robust_Attendance_Sheet → `Attendance` | a new IN/OUT row (same columns, selfie in the same photo folder, **server time**) |
| **Checklist** | Checklist Running → `Master` (Today + pending, by email) | `Consolidated` (Task ID + time), the same place your script writes. `Actual` fills itself. |
| **Tasks** (EA only) | Delegation Sheet → `Master` | Status → `Completed`; *Change date* fills Revision 1/2 + Latest Revision |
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

## Part 4: Data Studio reports in the app

In `Config.gs`, list your reports in `REPORTS` (each one becomes a button on the Dashboard tab) and extra buttons in `LINKS`:

```js
REPORTS: [
  { name: 'Checklist', url: 'https://datastudio.google.com/reporting/XXXX/page/YYYY' },
  { name: 'FMS',       url: 'https://datastudio.google.com/reporting/XXXX/page/YYYY' }
],
LINKS: [ { name: 'Daily attendance', url: 'https://script.google.com/macros/s/XXXX/exec', admin: true } ],
```

- `admin: true` means only admins see that report or link.
- **Admins always see the whole report.**
- **Optional: open each person's report already filtered to them.**
  1. In Data Studio go to **Resource → Manage report URL parameters** and tick the filter box.
  2. In View mode, pick one person in the filter and copy the browser link.
  3. Replace that person's email with `{email}` (or their name with `{name}`). The app fills in the logged-in person.
- In Data Studio, turn on **File → Embed report → Enable embedding**, and share the report ("Anyone with the link can view" or with your staff), so it shows inside the app. "Open full report" always works as a fallback.

Also set `ORDER_FORM_URL` to your new-order Google Form; the **+** button on the FMS screen opens it.
After any Config change: **Deploy → Manage deployments → ✏ → New version → Deploy**.

## Offline

- **Checklist, Tasks and FMS** work without internet. Actions are saved on the phone and synced automatically, with the time they were really done (up to 72 h back).
- **Check IN / OUT needs internet.** As in the attendance brief, the time comes from Google's server.
- The app opens offline with the last saved data and shows a grey **Offline** bar.

## Good to know

- **Attendance and the checklist are separate.** Check IN / OUT on Home writes only to the attendance sheet.
  The checklist's `Attendance - LOG IN` / `LOG OUT` tasks are ticked by hand in the Checklist tab, like any other task.
  To join them again (a punch also ticks the task), set `ATTENDANCE_TICKS_CHECKLIST: true`.
- `ATTENDANCE_PAGES` in Config.gs puts your own attendance web page on Home, with a different link for admin and staff.
- Staff never see "Late". It shows only in the admin **Team today** view, as in the brief. Late time comes from `LateAfter` in the attendance **Settings** tab.
- The existing **8 PM auto check-out** trigger keeps working; the app reads its AUTO-OUT rows.
- The old attendance link (name + PIN) keeps working alongside the app.
- **Lost phone:** run `logoutEveryone` in the Apps Script editor. Everyone logs in again with email + code.
- **Admins** are listed in `ADMIN_EMAILS` in `Config.gs`.
- **Any email can log in.**
  - Emails found in the sheets see their own tasks.
  - A new email gives its name once and is saved in the **App Users** tab of Checklist Running.
  - Write `Blocked` in its Status column to stop someone.
  - To allow only some email types, set `NEW_USER_DOMAINS`. To allow only emails already in the sheets, set `NEW_USERS: false`.
- **Install poster:** [docs/install-poster.png](docs/install-poster.png) has a QR code plus Android and iPhone steps, to print or share on WhatsApp.
- **Updating `Code.gs`:** **Deploy → Manage deployments → ✏ → New version**. The URL stays the same. While the running code is older than the app needs, admin sees a notice on the overview with both versions; it goes away after the deploy.

## Extra: keep the app fast (2 minutes, once)

The app keeps a small copy of the sheet data for 6 minutes. A timer can keep that copy ready, so nobody waits for the sheets:

1. In Apps Script, open **Triggers** (the clock icon on the left) → **Add Trigger**.
2. Function **`warmUp`**, deployment **Head**, event source **Time-driven**, type **Minutes timer**, interval **Every 5 minutes** → **Save** (allow the permissions).

It works from 8 am to 10 pm only. Ticks from anywhere (the app or the Data Studio links) show in an open app within about a minute. Other changes typed directly in a sheet (a new task, a new date) take up to 6 minutes, or show at once after **Refresh**.
To see how long each sheet takes, run **`testSpeed`** and look at the log.

### Is it slow?

Open the backend link. It shows if the 5-minute `warmUp` timer is on. Add `?speed=1` at the end of the link to see how many seconds each sheet takes (only times, no data; at most once a minute).

## Stock Out

1. Make a Google Sheet with three tabs (row 1 = these headers):
   - **Room Admins**: Room, Name, Email, Active, Note
   - **Stock Out**: Entry ID, Date & Time, Type, Room, Item Name, SKU Code, Quantity, Unit, Typed As, Reason, Taken By, Email, Updated in Master, Updated On, Cancelled, Cancelled By
   - **Material Sheets**: Type, Sheet Link, Tab, Room if the Rooms cell is empty, Active, Note
   - **Same Person** (only if someone uses two emails): Name, Main Email, Other Email. Both logins then show all of that person's work
2. Put its ID in `Config.gs` under `SHEETS` as `stock`.
3. The master sheets are only read. A person sees the materials whose **Rooms** cell is their room.
   In / Out rows in the "Stock" tab of a master sheet show in the app too. An Out row with the same item and quantity
   closes the app entry by itself; otherwise the admin taps **Updated in master** on that entry.

## Notifications

- **FMS:** when a step is done, the doer of the next step is told ("Preeti has done PI Prepared for ORD-… Now you have to do …"). Doers come from the **Doer Emails** tab. If the answer of a step is "No", the next person is told only after it becomes "Yes".
- **Delegation tasks:** the EA (`EA_EMAILS`) sees, gives, changes and completes all of them; admin can look, give, and delete tasks that admin gave. When **admin** gives a task, the employee gets a notification and sees it with a Done button. Tasks given by the EA are not shown or told to the employee.
- **Every working day at 7:00 am** (`warmUp` timer): today's checklist tasks, waiting FMS steps, open tasks from admin, and what is pending from earlier days. Not on days without any checklist.
- Work done in the app tells the next person at once. Work done in a sheet, form or Data Studio is noticed in about a minute while someone has the app open, else within 5 minutes (8 am to 10 pm, needs the `warmUp` timer).
- **First time:** paste the new `Code.gs`, run **`warmUp`** once in the editor and allow the new permission ("connect to an external service"). Only then make the new deployment. That run remembers today's open work, so nobody gets old messages.
- Each person taps **Turn on** on Home. iPhone: iOS 16.4 or newer, and only after **Add to Home Screen**.
- **Profile → Notifications** is the On / Off switch of that phone. Turning it on tests it and shows where it stops. The backend link shows how many phones are registered and the last answer (201 = sent).

## Admin app

People in `ADMIN_EMAILS` get a view-only company app: Overview, Team, FMS, Stock, Reports. It has no checklist,
Check IN or "Done" buttons. If an admin also has tasks of their own, they are listed under their name in Team.

## Laptop

The same link and login. On a screen 1000 px or wider the app shows a side menu and wide pages; the PIN can be typed on the keyboard. In Chrome or Edge use the install icon in the address bar to get it as a window of its own.

## Hindi

The **हिंदी / English** button is on the login page, the PIN page, Home and under Profile. The app's own words are in `docs/hi.js` (`D` = words, `U` = step and task names translated by hand). All other task names come from Google's translator in the backend (`hindi_`) and are kept on the phone; the English stays below in small letters. To correct a translation, add the exact English text to `U`. Data Studio reports stay in English.
