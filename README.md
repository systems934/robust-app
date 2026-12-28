# ROBUST Work App

Installable phone app for **Attendance, Checklist, Tasks (Delegation), FMS and the MIS Dashboard**, with all data in Google Sheets.

![Screens](screenshots/overview.png)

Connects to the existing ROBUST sheets: Attendance, Checklist Running, Delegation Sheet and Final_O2D, plus your Data Studio reports. Login is by email (one-time code), then a 4-digit app PIN.

- **App (GitHub Pages):** https://systems934.github.io/robust-app/
- **Setup guide:** [SETUP.md](SETUP.md)

| Folder | What it is |
|---|---|
| `docs/` | The phone app (PWA), served by GitHub Pages |
| `apps-script/` | Google Apps Script backend (`Code.gs`, `Config.example.gs`, `appsscript.json`) |
| `CLAUDE.md` | Project guide: how it works, release steps and rules already decided |

**Works offline:** actions are saved on the phone and sync automatically. See [SETUP.md](SETUP.md#offline).

**Install on a phone:** open the app link, then tap **Install ROBUST app** (Android) or Share → **Add to Home Screen** (iPhone). Poster with QR code: [docs/install-poster.png](docs/install-poster.png).

If `API_URL` in `docs/index.html` is left empty, the app runs in demo mode with sample data (any email, code `123456`).
