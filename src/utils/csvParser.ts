import type { Banner, Order, OrderStatus, PosSale, Product, Review } from '../types';

/**
 * RFC 4180 compliant CSV parser supporting:
 * - UTF-8 BOM stripping
 * - Quoted fields with commas, escaped quotes (""), and embedded \r / \n newlines
 * - CRLF, LF, or CR line endings
 */
export function parseCsvMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim() !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      if (currentRow.some((cell) => cell.trim() !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  currentRow.push(currentField);
  if (currentRow.some((cell) => cell.trim() !== '')) {
    rows.push(currentRow);
  }

  return rows;
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function recordsFromMatrix(matrix: unknown[][]): Array<Record<string, string>> {
  if (!Array.isArray(matrix) || matrix.length < 2) return [];

  const headers = matrix[0].map((h) => normalizeHeader(String(h ?? '')));
  const records: Array<Record<string, string>> = [];

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!Array.isArray(row) || row.every((c) => String(c ?? '').trim() === '')) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      obj[key] = String(row[c] ?? '').trim();
    }
    records.push(obj);
  }

  return records;
}

export function parseCsvRecords(rawText: string): Array<Record<string, string>> {
  return recordsFromMatrix(parseCsvMatrix(rawText));
}

function cleanNumber(val: string | undefined, fallback = 0): number {
  if (!val) return fallback;
  const cleaned = val.replace(/[₹,\s]/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
}

export function cleanCategory(val: string | undefined): string {
  const raw = String(val || '').replace(/\s+/g, ' ').trim();
  if (!raw) return 'Others';
  if (raw.toLowerCase() === 'jwellery') return 'Jewellery';
  return raw;
}

export function cleanSize(val: string | undefined): string {
  const raw = String(val || '').replace(/[\r\n]+/g, ' ').trim();
  if (!raw || raw === '—' || raw === '-' || raw === 'Default') return 'NA';
  return raw;
}

export function cleanColor(val: string | undefined): string {
  const raw = String(val || '').replace(/[\r\n]+/g, ' ').trim();
  if (!raw || raw === '—' || raw === '-') return 'Default';
  return raw;
}

export function parseProductsRecords(records: Array<Record<string, string>>): Product[] {
  const out: Product[] = [];

  for (let idx = 0; idx < records.length; idx++) {
    const r = records[idx];
    const name = (r.name || r.productname || r.product || '').trim();
    if (!name) continue;

    const idNum = Math.max(1, Math.round(cleanNumber(r.id, idx + 1)));
    const sellingPrice = Math.max(
      0,
      Math.round(cleanNumber(r.sellingprice ?? r.price ?? r.cost, 0))
    );
    const mrpRaw = Math.round(cleanNumber(r.mrp, sellingPrice));
    const mrp = Math.max(sellingPrice, mrpRaw);
    const stock = Math.max(0, Math.round(cleanNumber(r.stock ?? r.qty, 0)));
    const rawCode = (r.productcode || r.code || '').trim().toUpperCase();
    const productCode = rawCode || `ST${String(idNum).padStart(4, '0')}`;

    out.push({
      id: idNum,
      productCode,
      name,
      mrp,
      sellingPrice,
      size: cleanSize(r.size),
      stock,
      image: (r.image || r.images || '').trim(),
      category: cleanCategory(r.category),
      color: cleanColor(r.color),
      video: (r.video || '').trim(),
    });
  }

  return out;
}

export function parseProductsMatrix(matrix: unknown[][]): Product[] {
  return parseProductsRecords(recordsFromMatrix(matrix));
}

export function parseProductsCsv(rawText: string): Product[] {
  return parseProductsRecords(parseCsvRecords(rawText));
}

const VALID_STATUSES: OrderStatus[] = [
  'Pending',
  'Accepted',
  'Packed',
  'Shipped',
  'Delivered',
  'Cancelled',
];

function normalizeOrderStatus(val: string | undefined): OrderStatus {
  const raw = String(val || '').trim().toLowerCase();
  const matched = VALID_STATUSES.find((s) => s.toLowerCase() === raw);
  return matched || 'Pending';
}

export function parseOrdersRecords(
  records: Array<Record<string, string>>,
  startRowId = 1
): Order[] {
  const out: Order[] = [];

  for (let idx = 0; idx < records.length; idx++) {
    const r = records[idx];
    const product = (r.product || r.productname || '').trim();
    const customer = (r.customer || r.customername || r.name || '').trim();
    if (!product && !customer) continue;

    const idNum = Math.max(1, Math.round(cleanNumber(r.id || r.orderid, idx + 1)));
    const payRaw = (r.payment || 'No').trim().toLowerCase();
    const payment: 'Yes' | 'No' =
      payRaw === 'yes' || payRaw === 'paid' || payRaw === 'true' ? 'Yes' : 'No';

    const delRef = (r.deliveryref || r.tracking || r.delref || '').trim();
    const rawSource = (r.source || r.ordersource || r.platform || r.channel || '').trim();
    const inferredSource =
      rawSource || (delRef.toLowerCase().includes('walk-in pos') ? 'POS Walk-in' : 'Streamlit');

    out.push({
      rowId: startRowId + out.length,
      id: idNum,
      customer: customer || 'Customer',
      phone: (r.phone || r.mobile || '').trim(),
      pincode: (r.pincode || r.pin || '').trim(),
      state: (r.state || '').trim(),
      city: (r.city || '').trim(),
      address: (r.address || '').trim(),
      product: product || 'Item',
      size: cleanSize(r.size),
      color: cleanColor(r.color),
      quantity: Math.max(1, Math.round(cleanNumber(r.quantity ?? r.qty, 1))),
      total: Math.max(0, Math.round(cleanNumber(r.total ?? r.amount ?? r.value, 0))),
      status: normalizeOrderStatus(r.status),
      payment,
      paymentRef: (r.paymentref || r.payref || '').trim(),
      deliveryRef: delRef,
      orderDate: (r.orderdate || r.date || '').trim(),
      source: inferredSource,
    });
  }

  return out;
}

export function parseOrdersMatrix(matrix: unknown[][], startRowId = 1): Order[] {
  return parseOrdersRecords(recordsFromMatrix(matrix), startRowId);
}

export function parseOrdersCsv(rawText: string, startRowId = 1): Order[] {
  return parseOrdersRecords(parseCsvRecords(rawText), startRowId);
}

export function parseReviewsRecords(records: Array<Record<string, string>>): Review[] {
  const out: Review[] = [];

  for (const r of records) {
    const product = (r.product || r.productname || '').trim();
    const orderId = Math.round(cleanNumber(r.orderid || r.id, 0));
    if (!product && !orderId) continue;

    out.push({
      orderId,
      customer: (r.customer || r.name || '').trim(),
      product,
      rating: Math.min(5, Math.max(1, Math.round(cleanNumber(r.rating, 5)))),
      review: (r.review || r.comment || '').trim(),
      date: (r.date || '').trim(),
    });
  }

  return out;
}

export function parseReviewsMatrix(matrix: unknown[][]): Review[] {
  return parseReviewsRecords(recordsFromMatrix(matrix));
}

export function parseReviewsCsv(rawText: string): Review[] {
  return parseReviewsRecords(parseCsvRecords(rawText));
}

export function parsePosSalesRecords(records: Array<Record<string, string>>): PosSale[] {
  const out: PosSale[] = [];

  for (const r of records) {
    const billId = (r.billid || r.id || '').trim();
    const product = (r.product || r.productname || '').trim();
    if (!billId && !product) continue;

    out.push({
      billId: billId || `POS${String(out.length + 1).padStart(5, '0')}`,
      date: (r.date || '').trim(),
      customer: (r.customer || 'Walk-in Customer').trim(),
      phone: (r.phone || '').trim(),
      productCode: (r.productcode || r.code || '').trim().toUpperCase(),
      product,
      size: cleanSize(r.size),
      color: cleanColor(r.color),
      qty: Math.max(1, Math.round(cleanNumber(r.qty ?? r.quantity, 1))),
      unitPrice: Math.max(0, Math.round(cleanNumber(r.unitprice ?? r.price, 0))),
      total: Math.max(0, Math.round(cleanNumber(r.total, 0))),
      payment: (r.payment || 'Cash').trim(),
    });
  }

  return out;
}

export function parsePosSalesMatrix(matrix: unknown[][]): PosSale[] {
  return parsePosSalesRecords(recordsFromMatrix(matrix));
}

export function parsePosSalesCsv(rawText: string): PosSale[] {
  return parsePosSalesRecords(parseCsvRecords(rawText));
}

export function parseBannersMatrix(matrix: unknown[][]): Banner[] {
  const records = recordsFromMatrix(matrix);
  const out: Banner[] = [];
  for (let idx = 0; idx < records.length; idx++) {
    const r = records[idx];
    const image = (r.image || r.url || '').trim();
    if (!image) continue;
    out.push({
      id: Math.max(1, Math.round(cleanNumber(r.id, idx + 1))),
      image,
      title: (r.title || '').trim(),
    });
  }
  return out;
}
