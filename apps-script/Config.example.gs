/**
 * ROBUST Work App — settings.
 * Copy this file into the Apps Script project as "Config.gs" and fill in the values.
 * (The filled-in Config.gs is NOT stored in GitHub.)
 */
const CONFIG = {
  APP_NAME: 'ROBUST',

  // Google Sheet IDs: the long part of each sheet's link, between /d/ and /edit
  SHEETS: {
    attendance: 'PASTE_Robust_Attendance_Sheet_ID',
    checklist:  'PASTE_Checklist_Running_ID',
    delegation: 'PASTE_Delegation_Sheet_ID',
    o2d:        'PASTE_Final_O2D_ID',
    purchase:   '',                       // sheet "Purchase FMS" ('' = no Purchase FMS in the app)
    stock:      '',                       // sheet "ROBUST App - Stock Out" ('' = no Stock Out in the app)
    expense:    ''                       // sheet "Office Expense" ('' = no expense page in the app)
  },

  // These emails see the Dashboard and all FMS orders
  ADMIN_EMAILS: ['admin@example.com'],

  // Office expense: these emails see it and add entries. Admin sees everything but cannot add. EXPENSE_VIEW_EMAILS: others who can only look.
  EXPENSE_EMAILS: [],
  EXPENSE_VIEW_EMAILS: [],

  // Data Studio / Looker Studio reports in the Dashboard tab (buttons to switch between them).
  // To open each person's report already filtered: in Data Studio, Resource > Manage report URL parameters >
  // tick the filter control; in View mode pick one person in the filter, copy the browser link, and put
  // {email} (or {name}) where that person's email (or name) is in the link. Admins always get the whole
  // report (the filter is taken off their link; or give adminUrl). Or paste the plain link
  // if the report filters by the viewer's own Google login. admin: true = only admins see it.
  // only: ['email'] = just these people (and admins) see that report.
  // Each report needs File > Embed report > "Enable embedding" in Data Studio to show inside the app.
  REPORTS: [
    // { name: 'Checklist', url: 'https://lookerstudio.google.com/reporting/XXXX/page/YYYY' },
    // { name: 'FMS',       url: 'https://lookerstudio.google.com/reporting/XXXX/page/YYYY' }
  ],
  // The EA: gives, revises, moves to another doer, remarks and deletes delegation tasks of everyone
  EA_EMAILS: [],              // e.g. ['ea@yourcompany.com']
  // Extra buttons under the report, e.g. another web app. admin: true = only admins see it.
  LINKS: [
    // { name: 'Daily attendance', url: 'https://script.google.com/macros/s/XXXX/exec', admin: true }
  ],
  // New-order Google Form link (the "+" button on the FMS screen)
  ORDER_FORM_URL: '',
  ORDER_FORM_BY: [],          // only these emails (and admin) can open it; empty = everyone
  // Purchase order Google Form link (the "+" button on the Purchase FMS tab)
  PURCHASE_FORM_URL: '',
  PURCHASE_FORM_BY: [],

  // Anyone can log in with their own email (the emailed code proves it is theirs).
  // Emails found in the sheets see their tasks straight away; a new email gives its name once
  // and is saved in the "App Users" tab of Checklist Running. Write "Blocked" in its Status to stop someone.
  NEW_USERS: true,            // false = only emails already in the sheets can log in
  NEW_USER_DOMAINS: [],       // [] = any email. e.g. ['yourcompany.com', 'gmail.com'] to allow only these

  LOGIN_OTP: true,            // email a 6-digit code on first login on a phone
  SESSION_DAYS: 180,          // stay logged in on a phone this long (the app PIN is asked every time it opens)

  // Your own attendance web page: "Open attendance page" button on Home. '' = no button
  ATTENDANCE_PAGES: {
    admin: '',
    staff: ''
  },
  ATTENDANCE_SELFIE: false,   // true = Check IN / OUT also takes a selfie (camera). false = location only
  // Attendance (Check IN / OUT on Home) and the checklist's "Attendance - LOG IN / LOG OUT" tasks are separate:
  // each is done by hand in its own place. true = Check IN / OUT also ticks those checklist tasks.
  ATTENDANCE_TICKS_CHECKLIST: false,
  ATTENDANCE_TASK_IN: 'Attendance - LOG IN',
  ATTENDANCE_TASK_OUT: 'Attendance - LOG OUT',

  CHECKLIST_PENDING_DAYS: 365, // show unfinished checklist tasks from the last N days (365 = the same pending list as the report)

  // Extra answers some FMS steps need (written to these columns of the O2D "Data" tab)
  FMS_STEP_FIELDS: {
    S2: [{ col: 'D', label: 'Payment received / credit OK?', options: ['Yes', 'No'], required: true }],
    S3: [{ col: 'E', label: 'Stock available?', options: ['Yes', 'No'], required: true },
         { col: 'F', label: 'Lead time to prepare stock (days)', type: 'number' }]
  }
};
