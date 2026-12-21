# ROBUST Work App: Setup Guide

An installable phone app for **Attendance, Checklist, Tasks (Delegation), FMS and the MIS Dashboard**.
All data is saved in **your Google Sheet**. Running it is free.

```
 Staff phone (ROBUST app icon)  ──►  Apps Script API  ──►  Google Sheet (your data)
```

## Files

| File | What it is |
|---|---|
| `apps-script/Code.gs` | Backend: paste into Google Apps Script |
| `apps-script/appsscript.json` | Apps Script settings (India time zone, web-app access) |
| `docs/index.html` | The app the staff use (served by GitHub Pages) |
| `docs/manifest.json`, `docs/sw.js`, `docs/icon-*.png` | Make it installable with the ROBUST icon |

---

## Part 1: Google Sheet + backend (about 10 minutes)

1. Open **sheets.new** and name the sheet `ROBUST Work App`.
2. Menu **Extensions → Apps Script**.
3. Delete everything in `Code.gs` and paste the full `Code.gs` from this folder. Save (**Ctrl + S**).
4. Click **⚙ Project Settings** (left side):
   - Set **Time zone** to `(GMT+05:30) India Standard Time`.
   - Tick **Show "appsscript.json" manifest file**, then open it and paste the content of `appsscript.json`.
5. *(Optional backup option)* Click **+ → HTML**, name it `Index`, and paste `docs/index.html`.
6. At the top, choose the function **`setup`** and click **▶ Run**. Allow the permissions:
   **Advanced → Go to project → Allow**.
   Your sheet now has these tabs: `Users, Attendance, Checklist_Master, Checklist_Log, Delegation, FMS_Steps, FMS_Orders, FMS_Log, Holidays, Settings`, filled with sample data.
7. **Deploy → New deployment → ⚙ → Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   - Click **Deploy** and **copy the Web app URL** (it ends with `/exec`).

## Part 2: Put in your real data

| Tab | Fill in |
|---|---|
| **Users** | One row per employee: `User ID` (E001…), Name, Department, Role (`Admin` / `Staff`), **PIN**, Active `Yes`, Shift Start `09:30` |
| **Checklist_Master** | Recurring work: Task, User ID, Frequency `Daily` / `Weekly` / `Monthly`, Day (`Mon` for weekly, `5` for the 5th of the month) |
| **FMS_Steps** | Your order flow: Step No, Step Name, Doer User ID, **TAT Hours** (time allowed for the step) |
| **Holidays** | Date + festival name (no checklist or absent marking on these days) |
| **Settings** | Weekly Off, Late Grace Minutes, and optional office location + radius (allows punch-in only near the office) |

Delete the sample rows first. The Attendance, Checklist_Log, Delegation, FMS_Orders and FMS_Log tabs fill up **automatically** from the app.

## Part 3: Make it a real installable app

This repository is set up for **GitHub Pages**, which serves the `docs/` folder at
**https://systems934.github.io/robust-app/**

1. On GitHub, open `docs/index.html` → ✏ Edit, and paste your Web app URL at the top. Then **Commit changes**:
   ```js
   window.API_URL = 'https://script.google.com/macros/s/XXXX/exec';
   ```
   Until you do this, the link runs in **demo mode** with sample data.
2. GitHub Pages must be on: **Settings → Pages → Source: Deploy from a branch → Branch: `main`, folder: `/docs` → Save**.
   Free GitHub Pages needs the repository to be **Public**; a private repository needs a paid GitHub plan.
   Public is safe here: the repository holds only the app's code. Your data stays in your Google Sheet, behind each person's PIN.
3. Send that link to staff on WhatsApp:
   - **Android (Chrome):** open the link → **⋮ → Install app / Add to Home screen**
   - **iPhone (Safari):** open the link → **Share → Add to Home Screen**

   The **ROBUST** icon appears on their phone. It opens full screen like a normal app.

> Want it on the **Play Store** later? Put the same link into **pwabuilder.com** (free) to generate an Android package.

**Quick option without GitHub:** the Web app URL from Part 1 also opens the app directly (if you did step 5).
It works in a browser, but it can't be installed with the icon.

## Updating later

- Change in `Code.gs`: **Deploy → Manage deployments → ✏ Edit → Version: New version → Deploy**. The URL stays the same.
- Change in the app look (`docs/index.html`): commit the new file to GitHub. Phones pick it up the next time the app is opened.

## Works offline

- After the **first login with internet**, the app opens even with no network. It shows the last saved data with a grey **Offline** bar.
- **Punch In/Out, checklist ticks, task done, FMS step done, assigning tasks and new orders** all work offline. They are saved on the phone, shown with an orange *"Waiting to sync"* label, and uploaded automatically when the internet comes back. Tapping the bar or ↻ also syncs.
- Each action keeps the **time it was actually done** on the phone, not the sync time. Rows that came from offline are tagged `[offline]` in the Location / Remark column, so the admin can see them.
- Offline actions older than **72 hours** get the sync time instead, so old times can't be back-dated.
- The **Dashboard** and the **All orders** view show the last saved copy when offline. Fresh numbers need internet.
- GPS location still works offline. Geofencing (office radius) is checked when the action syncs.

## How the MIS score works

For the selected period (Today / This week / Last week / This month), per employee:
- **Checklist:** done ÷ planned
- **Tasks:** done ÷ due in the period (on time = done on or before the due date)
- **FMS:** steps done on time ÷ steps planned in the period
- **Score %** = all work done ÷ all work planned. **On time %** = work done on time ÷ planned.
- Colour: green ≥ 90%, amber 70 to 89%, red < 70%.

## Notes

- Login is **User ID + PIN**, stored in the Users tab. It is simple, office-level security, so don't store very sensitive data here.
- Location is saved with every punch. Geofencing is **off** until you fill Office Latitude, Longitude and Radius in Settings.
  (Get the coordinates by long-pressing your office on Google Maps.)
- Many people can use it at the same time. Writes are locked so rows never overlap.
