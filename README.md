# ROBUST Work App

Installable phone app for **Attendance, Checklist, Tasks (Delegation), FMS and the MIS Dashboard**, with all data in Google Sheets.

![Screens](screenshots/overview.png)

- **App (GitHub Pages):** https://systems934.github.io/robust-app/
- **Setup guide:** [SETUP.md](SETUP.md)

| Folder | What it is |
|---|---|
| `docs/` | The phone app (PWA), served by GitHub Pages |
| `apps-script/` | Google Apps Script backend (`Code.gs`, `appsscript.json`) |

**Works offline:** actions are saved on the phone and sync automatically. See [SETUP.md](SETUP.md#works-offline).

Without `API_URL` set in `docs/index.html`, the app runs in demo mode. Log in as `ADMIN / 1234` or `E001 / 1111`.
