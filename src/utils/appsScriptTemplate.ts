export const GOOGLE_SHEET_BRIDGE_SCRIPT = `// Sajai Tomay 24/7 Two-Way Google Sheet Bridge (Apps Script)
// Paste this entire script into Extensions -> Apps Script in your SajaiTomayDB Google Sheet,
// then click Deploy -> New deployment -> Web app -> Execute as: Me -> Who has access: Anyone.

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(payload.action || 'get_state');
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var prodSheet = findSheet_(ss, ['products', 'product']) || ss.getSheets()[0];
    var ordSheet = findSheet_(ss, ['orders', 'order']);

    if (action === 'get_state') {
      return jsonOut_({
        ok: true,
        maxOrderId: getMaxOrderId_(ordSheet),
        products: readCompactProducts_(prodSheet)
      });
    }

    if (action === 'place_order') {
      return handlePlaceOrder_(ss, prodSheet, ordSheet, payload);
    }

    if (action === 'update_order_status') {
      return handleUpdateOrderStatus_(prodSheet, ordSheet, payload);
    }

    if (action === 'update_products') {
      return handleUpdateProducts_(prodSheet, payload);
    }

    return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return jsonOut_({ ok: true, service: 'Sajai Tomay Google Sheet Bridge Active' });
}

function handlePlaceOrder_(ss, prodSheet, ordSheet, payload) {
  var reqId = String(payload.clientRequestId || '').trim();
  var props = PropertiesService.getScriptProperties();
  if (reqId) {
    var existingOrderId = props.getProperty('REQ_' + reqId);
    if (existingOrderId) {
      return jsonOut_({ ok: true, orderId: Number(existingOrderId), duplicatePrevented: true });
    }
  }

  if (!ordSheet) {
    ordSheet = ss.insertSheet('orders');
    ordSheet.appendRow([
      'id', 'customer', 'phone', 'pincode', 'state', 'city', 'address',
      'product', 'size', 'color', 'quantity', 'total', 'status',
      'payment', 'payment_ref', 'delivery_ref', 'order_date', 'source'
    ]);
  }

  var maxId = getMaxOrderId_(ordSheet);
  var requestedId = Number(payload.requestedOrderId || 0);
  var orderId = payload.lockOrderId && requestedId > maxId
    ? requestedId
    : Math.max(maxId + 1, requestedId);

  var items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    return jsonOut_({ ok: false, error: 'No items in order payload' });
  }

  // Build orders header map & ensure source column exists
  var ordData = ordSheet.getDataRange().getValues();
  if (ordData.length === 0) {
    ordSheet.appendRow([
      'id', 'customer', 'phone', 'pincode', 'state', 'city', 'address',
      'product', 'size', 'color', 'quantity', 'total', 'status',
      'payment', 'payment_ref', 'delivery_ref', 'order_date', 'source'
    ]);
    ordData = ordSheet.getDataRange().getValues();
  }
  var ordHeaders = normalizeHeaders_(ordData[0]);
  if (ordHeaders.indexOf('source') < 0) {
    ordSheet.getRange(1, ordHeaders.length + 1).setValue('source');
    ordHeaders.push('source');
  }

  var orderStatus = String(payload.status || 'Pending');
  var orderPayment = String(payload.payment || 'No');
  var orderPaymentRef = String(payload.paymentRef || '');
  var orderDeliveryRef = String(payload.deliveryRef || '');
  var orderSource = String(payload.source || 'Web App');

  var rowsToAppend = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var row = new Array(ordHeaders.length).fill('');
    setCol_(row, ordHeaders, 'id', orderId);
    setCol_(row, ordHeaders, 'customer', String(payload.customer || ''));
    setCol_(row, ordHeaders, 'phone', String(payload.phone || ''));
    setCol_(row, ordHeaders, 'pincode', String(payload.pincode || ''));
    setCol_(row, ordHeaders, 'state', String(payload.state || ''));
    setCol_(row, ordHeaders, 'city', String(payload.city || ''));
    setCol_(row, ordHeaders, 'address', String(payload.address || ''));
    setCol_(row, ordHeaders, 'product', String(it.product || ''));
    setCol_(row, ordHeaders, 'size', normalizeSize_(it.size));
    setCol_(row, ordHeaders, 'color', String(it.color || 'Default'));
    setCol_(row, ordHeaders, 'quantity', Math.max(1, Number(it.qty) || 1));
    setCol_(row, ordHeaders, 'total', Math.max(0, Number(it.total) || 0));
    setCol_(row, ordHeaders, 'status', orderStatus);
    setCol_(row, ordHeaders, 'payment', orderPayment);
    setCol_(row, ordHeaders, 'payment_ref', orderPaymentRef);
    setCol_(row, ordHeaders, 'delivery_ref', orderDeliveryRef);
    setCol_(row, ordHeaders, 'order_date', String(payload.orderDate || ''));
    setCol_(row, ordHeaders, 'source', orderSource);
    rowsToAppend.push(row);

    adjustProductStock_(prodSheet, it.productCode, it.product, it.size, it.color, -Math.max(1, Number(it.qty) || 1));
  }

  if (rowsToAppend.length > 0) {
    ordSheet.getRange(ordSheet.getLastRow() + 1, 1, rowsToAppend.length, ordHeaders.length).setValues(rowsToAppend);
  }

  if (reqId) {
    props.setProperty('REQ_' + reqId, String(orderId));
  }

  return jsonOut_({ ok: true, orderId: orderId, appendedRows: rowsToAppend.length });
}

function handleUpdateOrderStatus_(prodSheet, ordSheet, payload) {
  if (!ordSheet) return jsonOut_({ ok: false, error: 'orders sheet not found' });
  var range = ordSheet.getDataRange();
  var values = range.getValues();
  if (values.length < 2) return jsonOut_({ ok: false, error: 'orders sheet empty' });

  var headers = normalizeHeaders_(values[0]);
  var idCol = headers.indexOf('id');
  var prodCol = headers.indexOf('product');
  var sizeCol = headers.indexOf('size');
  var statusCol = headers.indexOf('status');
  var payCol = headers.indexOf('payment');
  var payRefCol = headers.indexOf('payment_ref');
  var delRefCol = headers.indexOf('delivery_ref');

  var targetId = Number(payload.orderId || 0);
  var targetProd = String(payload.product || '').trim().toLowerCase();
  var targetSize = normalizeSize_(payload.size).toLowerCase();
  var updated = 0;

  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (Number(row[idCol]) !== targetId) continue;
    var rowProd = String(row[prodCol] || '').trim().toLowerCase();
    var rowSize = normalizeSize_(row[sizeCol]).toLowerCase();
    if (targetProd && rowProd !== targetProd) continue;
    if (targetSize && targetSize !== 'na' && rowSize !== targetSize) continue;

    var prevStatus = String(row[statusCol] || 'Pending');
    if (statusCol >= 0 && payload.status) ordSheet.getRange(r + 1, statusCol + 1).setValue(String(payload.status));
    if (payCol >= 0 && payload.payment) ordSheet.getRange(r + 1, payCol + 1).setValue(String(payload.payment));
    if (payRefCol >= 0 && payload.paymentRef !== undefined) ordSheet.getRange(r + 1, payRefCol + 1).setValue(String(payload.paymentRef));
    if (delRefCol >= 0 && payload.deliveryRef !== undefined) ordSheet.getRange(r + 1, delRefCol + 1).setValue(String(payload.deliveryRef));

    if (String(payload.status) === 'Cancelled' && prevStatus !== 'Cancelled') {
      adjustProductStock_(prodSheet, payload.productCode, payload.product, payload.size, payload.color, Math.max(1, Number(payload.quantity) || 1));
    }
    updated++;
  }

  return jsonOut_({ ok: true, updated: updated });
}

function handleUpdateProducts_(prodSheet, payload) {
  if (!prodSheet) return jsonOut_({ ok: false, error: 'products sheet not found' });
  var list = Array.isArray(payload.products) ? payload.products : [];
  if (list.length === 0) return jsonOut_({ ok: true, updated: 0 });

  var byCode = {};
  for (var i = 0; i < list.length; i++) {
    var p = list[i];
    var c = String(p.productCode || '').trim().toUpperCase();
    if (c) byCode[c] = p;
  }

  var range = prodSheet.getDataRange();
  var values = range.getValues();
  if (values.length < 2) return jsonOut_({ ok: true, updated: 0 });
  var headers = normalizeHeaders_(values[0]);
  var codeCol = findHeaderIdx_(headers, ['productcode', 'product_code', 'code']);
  var mrpCol = findHeaderIdx_(headers, ['mrp']);
  var sellCol = findHeaderIdx_(headers, ['sellingprice', 'selling_price', 'price']);
  var stockCol = findHeaderIdx_(headers, ['stock']);

  var updated = 0;
  for (var r = 1; r < values.length; r++) {
    var code = codeCol >= 0 ? String(values[r][codeCol] || '').trim().toUpperCase() : '';
    var nextP = byCode[code];
    if (!nextP) continue;
    if (mrpCol >= 0 && nextP.mrp !== undefined) values[r][mrpCol] = Number(nextP.mrp);
    if (sellCol >= 0 && nextP.sellingPrice !== undefined) values[r][sellCol] = Number(nextP.sellingPrice);
    if (stockCol >= 0 && nextP.stock !== undefined) values[r][stockCol] = Math.max(0, Number(nextP.stock));
    updated++;
  }
  range.setValues(values);
  return jsonOut_({ ok: true, updated: updated });
}

function adjustProductStock_(prodSheet, productCode, name, size, color, delta) {
  if (!prodSheet || !delta) return;
  var values = prodSheet.getDataRange().getValues();
  if (values.length < 2) return;
  var headers = normalizeHeaders_(values[0]);
  var codeCol = findHeaderIdx_(headers, ['productcode', 'product_code', 'code']);
  var nameCol = findHeaderIdx_(headers, ['name', 'product']);
  var sizeCol = findHeaderIdx_(headers, ['size']);
  var colorCol = findHeaderIdx_(headers, ['color']);
  var stockCol = findHeaderIdx_(headers, ['stock']);
  if (stockCol < 0) return;

  var wantCode = String(productCode || '').trim().toUpperCase();
  var wantName = String(name || '').trim().toLowerCase();
  var wantSize = normalizeSize_(size).toLowerCase();
  var wantColor = String(color || 'Default').trim().toLowerCase();

  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var rowCode = codeCol >= 0 ? String(row[codeCol] || '').trim().toUpperCase() : '';
    var match = false;
    if (wantCode && rowCode === wantCode) {
      match = true;
    } else if (!wantCode && nameCol >= 0) {
      var rName = String(row[nameCol] || '').trim().toLowerCase();
      var rSize = sizeCol >= 0 ? normalizeSize_(row[sizeCol]).toLowerCase() : 'na';
      var rColor = colorCol >= 0 ? String(row[colorCol] || 'Default').trim().toLowerCase() : 'default';
      if (rName === wantName && rSize === wantSize && rColor === wantColor) match = true;
    }
    if (match) {
      var curStock = Math.max(0, Number(row[stockCol]) || 0);
      prodSheet.getRange(r + 1, stockCol + 1).setValue(Math.max(0, curStock + delta));
      return;
    }
  }
}

function getMaxOrderId_(ordSheet) {
  if (!ordSheet) return 0;
  var values = ordSheet.getDataRange().getValues();
  if (values.length < 2) return 0;
  var headers = normalizeHeaders_(values[0]);
  var idCol = headers.indexOf('id');
  if (idCol < 0) idCol = 0;
  var maxId = 0;
  for (var r = 1; r < values.length; r++) {
    var n = Number(values[r][idCol] || 0);
    if (n > maxId) maxId = n;
  }
  return maxId;
}

function readCompactProducts_(prodSheet) {
  if (!prodSheet) return [];
  var values = prodSheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = normalizeHeaders_(values[0]);
  var codeCol = findHeaderIdx_(headers, ['productcode', 'product_code', 'code']);
  var stockCol = findHeaderIdx_(headers, ['stock']);
  var sellCol = findHeaderIdx_(headers, ['sellingprice', 'selling_price', 'price']);
  var mrpCol = findHeaderIdx_(headers, ['mrp']);
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var code = codeCol >= 0 ? String(values[r][codeCol] || '').trim().toUpperCase() : '';
    if (!code) continue;
    out.push({
      productCode: code,
      stock: stockCol >= 0 ? Math.max(0, Number(values[r][stockCol]) || 0) : 0,
      sellingPrice: sellCol >= 0 ? Number(values[r][sellCol] || 0) : 0,
      mrp: mrpCol >= 0 ? Number(values[r][mrpCol] || 0) : 0
    });
  }
  return out;
}

function findSheet_(ss, candidates) {
  var sheets = ss.getSheets();
  for (var i = 0; i < candidates.length; i++) {
    var target = candidates[i].toLowerCase();
    for (var j = 0; j < sheets.length; j++) {
      if (sheets[j].getName().trim().toLowerCase() === target) return sheets[j];
    }
  }
  return null;
}

function normalizeHeaders_(row) {
  return row.map(function (h) {
    return String(h || '').trim().toLowerCase().replace(/\\s+/g, '_');
  });
}

function findHeaderIdx_(headers, names) {
  for (var i = 0; i < headers.length; i++) {
    var compact = headers[i].replace(/[^a-z0-9]/g, '');
    for (var j = 0; j < names.length; j++) {
      if (headers[i] === names[j] || compact === names[j].replace(/[^a-z0-9]/g, '')) return i;
    }
  }
  return -1;
}

function setCol_(row, headers, name, value) {
  var idx = headers.indexOf(name);
  if (idx >= 0) row[idx] = value;
}

function normalizeSize_(val) {
  var s = String(val || 'NA').trim();
  return s === '' || s === 'Default' ? 'NA' : s;
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
`;
