// Made-up stock: the book "stk" (rooms, entries) and one master book for each of RM, PM and FG.
const { D } = require('./backend');
const X = 'X'.repeat(30),
  RM = 'RM' + X,
  PM = 'PM' + X,
  FG = 'FG' + X;

const MOVES = ['Date', 'Time', 'Item Name', 'SKU Code', 'Unit', 'Type (In / Out)', 'Quantity', 'Remarks (issued to / purpose)'];
const link = id => 'https://docs.google.com/spreadsheets/d/' + id + '/edit';
/** 05:41 pm */
const clock = ms => {
  const d = new Date(ms),
    h = d.getHours();
  return String(h % 12 || 12).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ' ' + (h < 12 ? 'am' : 'pm');
};

/** o.full: PM and FG also have their tab of movements, and FG is switched on. o.rates: the sheets have prices */
function addStock(T, o = {}) {
  const r = o.rates;
  const H = [
    'Sr. No.',
    'Item Name',
    'SKU Code',
    'Total In',
    'Total Out',
    'Current Stock',
    'Unit',
    r ? 'Current Rate (INR) Without GST' : 'Current Rate',
    'GST %',
    'Total Cost',
    'Freight',
    'Rooms'
  ];
  T.stk = {
    'Room Admins': [
      ['Room', 'Name', 'Email', 'Active'],
      ['Packing stock', 'Pera', 'a@x.com', 'Yes'],
      ['RM-1', 'Perb', 'B@x.com ', 'Yes'],
      ['RM-2', 'Perc', 'c@x.com', 'No'],
      ['Production', 'Perd', '', 'Yes']
    ],
    'Stock Out': [Array(16).fill('h')],
    'Material Sheets': [
      ['Type', 'Sheet Link', 'Tab', 'Room if the Rooms cell is empty', 'Active'],
      ['RM', link(RM), 'Raw Material', '', 'Yes'],
      ['PM', link(PM), 'Packing Material', '', 'Yes'],
      ['FG', link(FG), 'Finished Goods', 'Finished Goods', o.full ? 'Yes' : 'No']
    ]
  };
  T[RM] = {
    'Raw Material': [
      H,
      [1, 'Flour', 'RF', 50, 5, 45, 'Kg', r ? '₹1,062.50' : '', '', '', '', 'RM 1'],
      [2, 'Oil', 'RF', 9, 1, 8, 'Ltr', '', '', '', '', 'RM-2'],
      [3, 'Barley', '', '', '', '', 'Kg', '', '', '', '', '']
    ],
    Stock: [
      MOVES,
      [D(-3), '05:41 pm', 'Flour', 'RF', 'Kg', 'Out', 3, ''],
      [D(-2), '', 'Oil ', '', 'Ltr', 'In', 5, 'Inward'],
      [],
      [D(-90), '', 'Oil', '', 'Ltr', 'In', 5, 'old']
    ]
  };
  T[PM] = { 'Packing Material': [H, [1, 'Tape', '', 1, 1, 40, 'Pcs', r ? 4.5 : '', '', '', '', 'Packing stock']] };
  if (!o.full) return;
  T.stk['Room Admins'].push(['Finished Goods', 'Perb', 'b@x.com', 'Yes']);
  T[PM].Stock = [MOVES, ['', '', '', 'f', 'f', '', '', '']];
  T[FG] = {
    'Finished Goods': [
      [
        'Sr. No.',
        'Item Name',
        'SKU Code',
        'Category',
        'Pack Size',
        'Unit',
        'Opening Stock',
        'Total In',
        'Total Out',
        'Current Stock',
        ...(r ? ['Cost Price (₹)', 'Stock Value @ Cost (₹)', 'Selling Price (₹)', 'Stock Value @ SP (₹)'] : [])
      ],
      [1, 'Sample Powder ', 'FG1', 'Food', '100 gm', 'Pack', 50, 0, 0, 50, ...(r ? ['', '', 600, 30000] : [])]
    ],
    Stock: [
      ['Date', 'Time', 'Item Name', 'SKU Code', 'Unit', 'Type (In / Out)', 'Reason', 'Quantity', 'Batch No.', 'Mfg Date', 'Expiry Date', 'Party / Remarks', 'Entered By'],
      ['', '', '', 'f', 'f']
    ]
  };
}
/** The saved copies of the stock are forgotten, so the next request reads the sheets */
const forgetStock = w => w.cs.removeAll(w.keys().filter(k => /^s/.test(k)));

module.exports = { addStock, forgetStock, clock, RM, PM, FG };
