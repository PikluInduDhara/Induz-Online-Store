import { jsPDF } from 'jspdf';
import type { LastOrderInfo, LastPosInvoice } from '../types';

export function downloadCustomerInvoice(order: LastOrderInfo) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const marginX = 45;
  let y = 50;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(40, 116, 240);
  doc.text('SAJAI TOMAY INVOICE', marginX, y);
  y += 28;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(34, 34, 34);
  doc.text(`Order ID: ${order.orderId}`, marginX, y);
  y += 16;
  doc.text(`Name: ${order.customerName}`, marginX, y);
  y += 16;
  doc.text(`Phone: ${order.customerPhone}`, marginX, y);
  y += 16;

  const fullAddr = `Address: ${order.customerCity}, ${order.customerState} - ${order.customerPincode} | ${order.customerAddress}`;
  const addrLines = doc.splitTextToSize(fullAddr, 505);
  doc.text(addrLines, marginX, y);
  y += addrLines.length * 14 + 14;

  doc.setFillColor(232, 240, 254);
  doc.rect(marginX, y, 505, 22, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(34, 34, 34);
  doc.text('Product', marginX + 8, y + 15);
  doc.text('Qty', marginX + 300, y + 15);
  doc.text('Price', marginX + 360, y + 15);
  doc.text('Total', marginX + 435, y + 15);
  y += 22;

  doc.setFont('helvetica', 'normal');
  for (const item of order.items) {
    const label = `${item.product.name} (${item.size}, ${item.selectedColor})`;
    const labelLines = doc.splitTextToSize(label, 280);
    const rowHeight = Math.max(22, labelLines.length * 14 + 8);
    doc.rect(marginX, y, 505, rowHeight);
    doc.text(labelLines, marginX + 8, y + 15);
    doc.text(String(item.qty), marginX + 300, y + 15);
    doc.text(`Rs. ${item.product.sellingPrice}`, marginX + 360, y + 15);
    doc.text(`Rs. ${item.product.sellingPrice * item.qty}`, marginX + 435, y + 15);
    y += rowHeight;
  }

  y += 20;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`Total Amount: Rs. ${order.orderTotal}`, marginX, y);
  y += 24;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const policyText = [
    'WELCOME TO "SAJAI TOMAY"',
    'This page will serve you your dream jewellery and stylish dresses at best quality and best price with love.',
    'Our team will contact you for further delivery related updates once you make the payment as per WhatsApp confirmation.',
    '- Expect reply within 2-3 business days after dropping the message.',
    '- If no reply within 2-3 days, call: 9007893365 (3pm - 9pm).',
    '- RULES & REGULATIONS: This is a complete online boutique. No COD available.',
    '- Payments only via Google Pay, PhonePe, Paytm & Bank Transfer.',
    '- If payment is not made within 2 days, order will be cancelled automatically.',
    '- After receiving parcel, Opening Video is MUST. Without opening video, no complaints will be accepted.',
    '- We ship worldwide. Shipping all over India: Rs. 60/- (Except Tripura & Assam: Rs. 80/-). West Bengal: Rs. 50.',
    '- Shipping may change for Kurti/Dresses. International shipping varies by location.',
    '- Purchase above Rs. 2000/- & get free gifts from us.',
    '- No refund facility available. Replacement / Repolish only if product is broken or discolored.',
    'Return & Delivery Policy: Dispatch 5-7 days | Delivery 10-12 working days.',
    'Contact: Howrah Kona, Tentultala 711114 | +91 9007893365 (3pm-9pm)',
  ];
  for (const line of policyText) {
    const wrapped = doc.splitTextToSize(line, 505);
    if (y + wrapped.length * 13 > 780) {
      doc.addPage();
      y = 50;
    }
    doc.text(wrapped, marginX, y);
    y += wrapped.length * 13 + 4;
  }

  doc.save(`invoice_${order.orderId}.pdf`);
}

export function downloadPosInvoice(invoice: LastPosInvoice) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const marginX = 45;
  let y = 50;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(40, 116, 240);
  doc.text('SAJAI TOMAY', marginX, y);
  y += 22;

  doc.setFontSize(14);
  doc.setTextColor(34, 34, 34);
  doc.text('WALK-IN SALES INVOICE', marginX, y);
  y += 24;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(`Bill No: ${invoice.billId}`, marginX, y);
  y += 16;
  doc.text(`Date: ${invoice.date}`, marginX, y);
  y += 16;
  doc.text(`Customer: ${invoice.customer || 'Walk-in Customer'}`, marginX, y);
  y += 16;
  if (invoice.phone) {
    doc.text(`Phone: ${invoice.phone}`, marginX, y);
    y += 16;
  }
  y += 10;

  doc.setFillColor(232, 240, 254);
  doc.rect(marginX, y, 505, 22, 'F');
  doc.setFont('helvetica', 'bold');
  doc.text('Product', marginX + 8, y + 15);
  doc.text('Code', marginX + 215, y + 15);
  doc.text('Qty', marginX + 295, y + 15);
  doc.text('Price', marginX + 355, y + 15);
  doc.text('Total', marginX + 435, y + 15);
  y += 22;

  doc.setFont('helvetica', 'normal');
  for (const item of invoice.items) {
    const labelLines = doc.splitTextToSize(item.name, 195);
    const rowHeight = Math.max(22, labelLines.length * 14 + 8);
    doc.rect(marginX, y, 505, rowHeight);
    doc.text(labelLines, marginX + 8, y + 15);
    doc.text(item.code, marginX + 215, y + 15);
    doc.text(String(item.qty), marginX + 295, y + 15);
    doc.text(`Rs. ${item.unitPrice}`, marginX + 355, y + 15);
    doc.text(`Rs. ${item.total}`, marginX + 435, y + 15);
    y += rowHeight;
  }

  y += 24;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`Grand Total: Rs. ${invoice.total}`, marginX, y);
  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(`Payment: ${invoice.payment}`, marginX, y);
  y += 24;
  doc.text('Thank you for shopping with SAJAI TOMAY!', marginX, y);

  doc.save(`${invoice.billId}.pdf`);
}
