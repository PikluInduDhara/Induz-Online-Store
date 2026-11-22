/**
 * Security Rules Verification Spec ("Dirty Dozen" Payloads)
 * Verifies rule invariants against firebase-blueprint.json constraints.
 */
import blueprint from './firebase-blueprint.json';

export const dirtyDozenCases = [
  { name: 'Unauthenticated Product Create', path: '/products/ST9999', expected: 'PERMISSION_DENIED' },
  { name: 'Product Shadow Field Injection', path: '/products/ST0001', expected: 'PERMISSION_DENIED' },
  { name: 'Stock Inflation Attack', path: '/products/ST0001', expected: 'PERMISSION_DENIED' },
  { name: 'Negative Stock Underflow', path: '/products/ST0001', expected: 'PERMISSION_DENIED' },
  { name: 'PII Scraping (orders list)', path: '/orders', expected: 'PERMISSION_DENIED' },
  { name: 'PII Single-Doc Read (orders get)', path: '/orders/ORD_1_0', expected: 'PERMISSION_DENIED' },
  { name: 'State Shortcutting on Order Create', path: '/orders/ORD_999_0', expected: 'PERMISSION_DENIED' },
  { name: 'Ghost Field on Order Create', path: '/orders/ORD_999_0', expected: 'PERMISSION_DENIED' },
  { name: 'Spoofed Unverified Admin Email', path: '/products/ST0001', expected: 'PERMISSION_DENIED' },
  { name: 'Order Tracking Enumeration', path: '/order_tracking', expected: 'PERMISSION_DENIED' },
  { name: 'Fake Counter Tampering', path: '/store_meta/counters', expected: 'PERMISSION_DENIED' },
  { name: 'Resource Poisoning via Oversized ID', path: '/products/' + 'X'.repeat(300), expected: 'PERMISSION_DENIED' },
] as const;

if (!blueprint.entities.Product || !blueprint.entities.Order || !blueprint.entities.OrderTracking) {
  throw new Error('Missing required blueprint entities');
}
