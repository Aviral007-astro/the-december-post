// Paste this into your Google Sheet: Extensions -> Apps Script -> Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone)

function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var headers = [
    'Order ID', 'Status', 'Created At', 'Customer Name', 'Phone', 'Email',
    'Requested Date', 'Confirmed Date', 'Delivery Address', 'Instructions',
    'Subtotal (INR)', 'Shipping (INR)', 'Total (INR)', 'Items', 'Letters',
    'Razorpay Order ID', 'Razorpay Payment ID', 'Last Event'
  ];

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }

  var data = JSON.parse(e.postData.contents);
  var row = [
    data.orderId,
    data.status,
    data.createdAt,
    data.customerName,
    data.customerPhone,
    data.customerEmail,
    data.requestedDate,
    data.confirmedDate,
    data.deliveryAddress,
    data.instructions,
    data.subtotal,
    data.shipping,
    data.total,
    data.itemsSummary,
    data.letters,
    data.razorpayOrderId,
    data.razorpayPaymentId,
    data.event
  ];

  // Update existing row if Order ID already exists, otherwise append new row
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (ids[i][0] === data.orderId) {
        sheet.getRange(i + 2, 1, 1, row.length).setValues([row]);
        return ContentService.createTextOutput(JSON.stringify({ ok: true, updated: true })).setMimeType(ContentService.MimeType.JSON);
      }
    }
  }

  sheet.appendRow(row);
  return ContentService.createTextOutput(JSON.stringify({ ok: true, appended: true })).setMimeType(ContentService.MimeType.JSON);
}
