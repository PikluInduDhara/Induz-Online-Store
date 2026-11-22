# Security Specification & Red-Team Payloads — Sajai Tomay Firestore

## 1. Data Invariants
1. **Default-Deny Catch-All**: Any collection not explicitly matched in `firestore.rules` denies all reads and writes.
2. **Admin Identity**: Only the verified store owner account (`request.auth != null && request.auth.token.email == 'dhara.lok93@gmail.com' && request.auth.token.email_verified == true`) can create/delete catalog products, read/list/update customer PII orders, read/write POS sales, or manage banners.
3. **PII Isolation (`orders` vs `order_tracking`)**: Full customer delivery PII (`address`, `pincode`, `phone`) in `/orders/{orderDocId}` is strictly `isAdmin()` only for `get`, `list`, `update`, and `delete`. Customers track order status through `/order_tracking/{trackingId}` (`get` only by exact `${phone}_${orderId}_${idx}` key, `list: false`).
4. **Checkout Integrity**: Customer order creation is forced to initial state (`status == 'Pending'`, `payment == 'No'`, `quantity >= 1 && quantity <= 50`, `createdAt == request.time`), strictly schema-checked (`hasAll` + `hasOnly`), and stock decrements on `/products/{productId}` only allow decreasing `stock` (`incoming().stock >= 0 && incoming().stock < existing().stock`) with `affectedKeys().hasOnly(['stock', 'updatedAt'])`.
5. **Counter Monotonicity**: `/store_meta/counters` only allows non-admins to increment `lastOrderId` by `+1` and `lastOrderRowId` by `>= 1 && <= 50` during checkout while keeping `lastPosBillNo` and `lastProductId` immutable.
6. **Temporal Integrity & Path Guards**: All document IDs are validated with `^[a-zA-Z0-9_-]+$` (`<= 128` chars), and all `createdAt` / `updatedAt` timestamps must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Product Create**: Non-admin attempts `create` on `/products/ST9999` → `PERMISSION_DENIED`.
2. **Product Shadow Field Injection**: Attacker updates `/products/ST0001` with `{ stock: 1, price: 0 }` (`sellingPrice` / shadow field tampering) → `PERMISSION_DENIED` (`affectedKeys().hasOnly(['stock', 'updatedAt'])`).
3. **Stock Inflation Attack**: Non-admin updates `/products/ST0001` with `{ stock: 9999, updatedAt: request.time }` (`stock > existing().stock`) → `PERMISSION_DENIED`.
4. **Negative Stock Underflow**: Non-admin updates `/products/ST0001` with `{ stock: -5, updatedAt: request.time }` → `PERMISSION_DENIED`.
5. **PII Scraping (`orders` list)**: Non-admin queries `list` on `/orders` → `PERMISSION_DENIED`.
6. **PII Single-Doc Read (`orders` get)**: Non-admin requests `get` on `/orders/ORD_1_0` → `PERMISSION_DENIED`.
7. **State Shortcutting on Order Create**: Attacker creates `/orders/ORD_999_0` with `status: 'Delivered'` and `payment: 'Yes'` → `PERMISSION_DENIED`.
8. **Ghost Field on Order Create**: Attacker creates `/orders/ORD_999_0` with extra `{ isAdminApproved: true }` → `PERMISSION_DENIED` (`hasOnly`).
9. **Spoofed Admin Email (Unverified)**: User signs in with `email == 'dhara.lok93@gmail.com'` and `email_verified == false` → `PERMISSION_DENIED`.
10. **Order Tracking Enumeration**: Attacker runs `list` query on `/order_tracking` → `PERMISSION_DENIED`.
11. **Fake Counter Tampering**: Non-admin tries to reset `/store_meta/counters` `lastOrderId` to `1` or change `lastPosBillNo` → `PERMISSION_DENIED`.
12. **Resource Poisoning via Oversized ID / Strings**: Attacker sends 500-char doc ID or 10KB `productCode` → `PERMISSION_DENIED` (`isValidId` and `.size()` checks).
