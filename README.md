# ROBUST Work App

Installable phone app for **Attendance, Checklist, Tasks (Delegation), FMS and the MIS Dashboard**, with all data in Google Sheets.

![Screens](screenshots/overview.png)
![Screens](screenshots/screens-2.png)

Connects to the existing ROBUST sheets: Attendance, Checklist Running, Delegation Sheet and Final_O2D, plus a Data Studio report per person. Login is by email (one-time code), then a 4-digit app PIN.

- **App (GitHub Pages):** https://systems934.github.io/robust-app/
- **Setup guide:** [SETUP.md](SETUP.md)

| Folder | What it is |
|---|---|
| `docs/` | The phone app (PWA), served by GitHub Pages |
| `apps-script/` | Google Apps Script backend (`Code.gs`, `Config.example.gs`, `appsscript.json`) |

**Works offline:** actions are saved on the phone and sync automatically. See [SETUP.md](SETUP.md#offline).

Without `API_URL` set in `docs/index.html`, the app runs in demo mode. Log in as `admin@robust.demo` or `yash@robust.demo`, code `123456`, then pick any PIN.
