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
    o2d:        'PASTE_Final_O2D_ID'
  },

  // These emails see the Dashboard and all FMS orders
  ADMIN_EMAILS: ['admin@example.com'],

  // Data Studio / Looker Studio report shown in every person's Dashboard tab.
  // Put {email} where the report expects the person's email, e.g.
  //   https://lookerstudio.google.com/embed/reporting/XXXX/page/YYYY?params=%7B%22ds0.email%22:%22{email}%22%7D
  // If the report filters by the viewer's own Google login, paste the plain link.
  REPORT_URL: '',
  // New-order Google Form link (the "+" button on the FMS screen)
  ORDER_FORM_URL: '',

  // Anyone can log in with their own email (the emailed code proves it is theirs).
  // Emails found in the sheets see their tasks straight away; a new email gives its name once
  // and is saved in the "App Users" tab of Checklist Running. Write "Blocked" in its Status to stop someone.
  NEW_USERS: true,            // false = only emails already in the sheets can log in
  NEW_USER_DOMAINS: [],       // [] = any email. e.g. ['robustpetcare.com', 'gmail.com'] to allow only these

  LOGIN_OTP: true,            // email a 6-digit code on first login on a phone
  SESSION_DAYS: 180,          // stay logged in on a phone this long (the app PIN is asked every time it opens)

  // Punching IN/OUT also ticks these checklist tasks for the day
  ATTENDANCE_TICKS_CHECKLIST: true,
  ATTENDANCE_TASK_IN: 'Attendance - LOG IN',
  ATTENDANCE_TASK_OUT: 'Attendance - LOG OUT',

  CHECKLIST_PENDING_DAYS: 30, // show unfinished checklist tasks from the last N days

  // Extra answers some FMS steps need (written to these columns of the O2D "Data" tab)
  FMS_STEP_FIELDS: {
    S2: [{ col: 'D', label: 'Payment received / credit OK?', options: ['Yes'], required: true }],
    S3: [{ col: 'E', label: 'Stock available?', options: ['Yes', 'No'], required: true },
         { col: 'F', label: 'Lead time to prepare stock (days)', type: 'number' }]
  }
};
