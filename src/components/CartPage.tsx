import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import type { CampaignSettings, CartItem, LastOrderInfo } from '../types';
import { extractProductImages, getImageUrl } from '../utils/media';
import { downloadCustomerInvoice } from '../utils/invoicePdf';
import { placeCustomerOrderInFirestore } from '../utils/firebaseStore';
import { getEffectivePricing } from '../utils/festiveEngine';

interface CartPageProps {
  cart: CartItem[];
  lastOrder: LastOrderInfo | null;
  campaign?: CampaignSettings | null;
  firestoreReady?: boolean;
  onUpdateQty: (idx: number, newQty: number) => void;
  onRemoveItem: (idx: number) => void;
  onContinueShopping: () => void;
  onOrderSuccess: (orderInfo: LastOrderInfo) => void;
  onNextOrder: () => void;
}

export const CartPage: React.FC<CartPageProps> = ({
  cart,
  lastOrder,
  campaign,
  firestoreReady = false,
  onUpdateQty,
  onRemoveItem,
  onContinueShopping,
  onOrderSuccess,
  onNextOrder,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [pincode, setPincode] = useState('');
  const [district, setDistrict] = useState('');
  const [stateName, setStateName] = useState('');
  const [city, setCity] = useState('');
  const [addr, setAddr] = useState('');
  const [pinStatus, setPinStatus] = useState<'idle' | 'loading' | 'found' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const requestIdRef = useRef<string>('');
  const cartFingerprint = cart
    .map((c) => `${c.product.productCode}:${c.qty}:${c.size}:${c.selectedColor}`)
    .join('|');

  useEffect(() => {
    requestIdRef.current = `REQ_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }, [cartFingerprint]);

  useEffect(() => {
    if (pincode.length === 6 && /^\d{6}$/.test(pincode)) {
      setPinStatus('loading');
      fetch(`/api/pincode/${pincode}`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((data: { district?: string; state?: string }) => {
          if (data.state) {
            setDistrict(data.district || '');
            setStateName(data.state || '');
            setCity(data.district || '');
            setPinStatus('found');
          } else {
            setPinStatus('error');
          }
        })
        .catch(() => setPinStatus('error'));
    } else {
      setDistrict('');
      setStateName('');
      setCity('');
      setPinStatus('idle');
    }
  }, [pincode]);

  if (cart.length === 0 && !lastOrder) {
    return (
      <div className="fk-card p-10 text-center space-y-4">
        <div className="text-lg font-semibold text-[#212121]">
          Your cart is empty!
        </div>
        <p className="text-sm text-[#878787]">
          Add items to it now to continue shopping with Sajai Tomay.
        </p>
        <button
          onClick={onContinueShopping}
          className="px-6 py-2.5 rounded-sm bg-[#2874F0] text-white font-semibold text-sm hover:bg-[#1e60d5] cursor-pointer"
        >
          Shop now
        </button>
      </div>
    );
  }

  const total = cart.reduce(
    (sum, item) =>
      sum + getEffectivePricing(item.product, campaign).finalPrice * item.qty,
    0
  );
  const totalMrp = cart.reduce(
    (sum, item) =>
      sum + getEffectivePricing(item.product, campaign).mrp * item.qty,
    0
  );
  const totalSavings = Math.max(0, totalMrp - total);
  const totalCount = cart.reduce((sum, item) => sum + item.qty, 0);

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (lastOrder) {
      setErrorMsg('Order already placed');
      return;
    }
    if (cart.length === 0) {
      setErrorMsg('Please add at least 1 product before placing order');
      return;
    }
    if (!name.trim() || !phone.trim() || !addr.trim()) {
      setErrorMsg('Fill all details');
      return;
    }
    if (!/^\d{10}$/.test(phone.trim())) {
      setErrorMsg('Invalid phone (enter 10 digits)');
      return;
    }

    setSubmitting(true);
    try {
      const clientRequestId =
        requestIdRef.current ||
        `REQ_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      requestIdRef.current = clientRequestId;

      let minOrderId = 0;
      try {
        const preRes = await fetch('/api/orders/precheck');
        if (preRes.ok) {
          const preData = (await preRes.json()) as { minOrderId?: number };
          minOrderId = Number(preData.minOrderId || 0);
        }
      } catch {
        // Non-fatal fallback
      }

      let placedOrderId: number | null = null;

      if (firestoreReady) {
        try {
          const fsRes = await placeCustomerOrderInFirestore({
            customer: name.trim(),
            phone: phone.trim(),
            pincode: pincode.trim(),
            state: stateName.trim(),
            city: city.trim(),
            address: addr.trim(),
            items: cart,
            campaign,
            minOrderId,
          });
          placedOrderId = fsRes.orderId;
        } catch (fsErr) {
          if (fsErr instanceof Error && fsErr.message === 'STORE_NOT_INITIALIZED') {
            placedOrderId = null;
          } else {
            throw fsErr;
          }
        }
      }

      const resp = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: name.trim(),
          phone: phone.trim(),
          pincode: pincode.trim(),
          state: stateName.trim(),
          city: city.trim(),
          address: addr.trim(),
          source: 'Web App',
          clientRequestId,
          forcedOrderId: placedOrderId !== null ? placedOrderId : undefined,
          skipStockCheck: placedOrderId !== null,
          items: cart.map((c) => ({
            productCode: c.product.productCode,
            name: c.product.name,
            size: c.size,
            selectedColor: c.selectedColor,
            qty: c.qty,
            cost: getEffectivePricing(c.product, campaign).finalPrice,
          })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (placedOrderId === null) {
          setErrorMsg(data.error || 'Failed to place order');
          setSubmitting(false);
          return;
        }
      } else if (placedOrderId === null) {
        placedOrderId = data.orderId;
      }

      requestIdRef.current = '';

      const orderText = cart
        .map(
          (c) =>
            `${c.product.name} (${c.size}) x ${c.qty} = ₹${
              getEffectivePricing(c.product, campaign).finalPrice * c.qty
            }`
        )
        .join('\n');

      const message = `🌸 Sajai Tomay Order 🌸

🆔 Order ID: ${placedOrderId}

👤 Name: ${name.trim()}
📞 Phone: ${phone.trim()}
📍 Address: ${city.trim()}, ${stateName.trim()} - ${pincode.trim()}

🏠 ${addr.trim()}

🛒 Items:
${orderText}

💰 Total: ₹${total}

-------------------------------------
✨ WELCOME TO “SAJAI TOMAY” ❤️
This page will serve you your dream jewellery and stylish dresses.. at its best quality and best price with love 💖
Our team will contact you for further delivery related updates once you make the payment as per WhatsApp confirmation

▪️ ⏳ Expect reply from us within 2–3 business days after dropping the message.
▪️ 📞 If no reply within 2–3 days, call: 9007893365
▪️ ❌ No COD available.
▪️ 💳 Payments only via Google Pay, PhonePe, Paytm & Bank Transfer.
▪️ 🎥 After receiving parcel, Opening Video is MUST.
▪️ 🚚 Shipping: West Bengal → ₹50 | Outside WB → ₹80 | Tripura & Assam → ₹80
🎁 Purchase above ₹2000/- & get free gifts from us.`;

      onOrderSuccess({
        orderId: Number(placedOrderId),
        customerName: name.trim(),
        customerPhone: phone.trim(),
        customerAddress: addr.trim(),
        customerState: stateName.trim(),
        customerCity: city.trim(),
        customerPincode: pincode.trim(),
        orderTotal: total,
        orderMessage: message,
        items: [...cart],
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Unable to place order right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (lastOrder) {
    const waUrl = `https://wa.me/919007893365?text=${encodeURIComponent(
      lastOrder.orderMessage
    )}`;

    return (
      <div className="max-w-3xl mx-auto fk-card p-6 md:p-8 space-y-6">
        <div className="flex items-start gap-3 pb-4 border-b border-[#f0f2f5]">
          <CheckCircle2 className="w-8 h-8 text-[#388E3C] shrink-0" />
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-[#212121]">
              Order Placed Successfully
            </h1>
            <p className="text-sm text-[#878787] mt-0.5 tabular-nums">
              Order ID #{lastOrder.orderId} · Total Amount ₹{lastOrder.orderTotal} · Status: Pending
            </p>
          </div>
        </div>

        <p className="text-sm text-[#212121] leading-relaxed">
          Thank you for shopping with Sajai Tomay. Please send your order to admin on WhatsApp. Our team will contact you soon regarding payment and delivery updates.
        </p>

        <div className="flex flex-wrap gap-3">
          <a
            href={waUrl}
            target="_blank"
            rel="noreferrer"
            className="px-5 py-2.5 rounded-sm bg-[#25D366] text-white font-bold text-sm hover:opacity-90"
          >
            📲 Send Order to Admin
          </a>

          <button
            onClick={() => downloadCustomerInvoice(lastOrder)}
            className="px-5 py-2.5 rounded-sm bg-[#2874F0] text-white font-bold text-sm hover:bg-[#1e60d5] cursor-pointer"
          >
            📄 Download Invoice
          </button>

          <button
            onClick={onNextOrder}
            className="px-5 py-2.5 rounded-sm border border-[#e0e4ea] bg-white text-[#212121] font-bold text-sm hover:border-[#2874F0] cursor-pointer"
          >
            Next Order
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left 8 Columns: Cart Items + Delivery Address */}
      <div className="lg:col-span-8 space-y-4">
        <div className="fk-card p-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#212121] tabular-nums">
            My Cart ({totalCount})
          </h2>
          <button
            type="button"
            onClick={onContinueShopping}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-sm border border-[#2874F0] text-xs font-bold text-[#2874F0] hover:bg-[#f0f5ff] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add More Products
          </button>
        </div>

        <div className="fk-card divide-y divide-[#f0f2f5]">
          {cart.map((item, idx) => {
            const images = extractProductImages(item.product.image);
            const firstImg = images[0] ? getImageUrl(images[0]) : '/images/logo.png';
            const price = getEffectivePricing(item.product, campaign).finalPrice;
            const itemTotal = price * item.qty;

            return (
              <div
                key={`${item.product.id}_${item.size}_${item.selectedColor}_${idx}`}
                className="p-4 flex flex-col sm:flex-row gap-4 justify-between"
              >
                <div className="flex gap-4">
                  <img
                    src={firstImg}
                    alt={item.product.name}
                    referrerPolicy="no-referrer"
                    className="w-24 h-24 object-cover rounded-sm border border-[#e0e4ea] shrink-0"
                  />
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-[#212121]">
                      {item.product.name}
                    </h3>
                    <div className="text-xs text-[#878787]">
                      Size: {item.size} · Color: {item.selectedColor}
                    </div>
                    <div className="text-base font-bold text-[#212121] pt-1 tabular-nums">
                      ₹{itemTotal}{' '}
                      <span className="text-xs font-normal text-[#878787]">
                        (₹{price} each)
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-start sm:self-center">
                  <button
                    onClick={() => {
                      if (item.qty > 1) {
                        onUpdateQty(idx, item.qty - 1);
                      } else {
                        onRemoveItem(idx);
                      }
                    }}
                    className="w-8 h-8 rounded-full border border-[#e0e4ea] bg-white hover:bg-[#f1f3f6] font-bold text-sm cursor-pointer"
                    aria-label="Decrease quantity"
                  >
                    −
                  </button>
                  <span className="w-10 text-center text-sm font-semibold tabular-nums">
                    {item.qty}
                  </span>
                  <button
                    onClick={() => {
                      if (item.qty < item.product.stock) {
                        onUpdateQty(idx, item.qty + 1);
                      }
                    }}
                    className="w-8 h-8 rounded-full border border-[#e0e4ea] bg-white hover:bg-[#f1f3f6] font-bold text-sm cursor-pointer"
                    aria-label="Increase quantity"
                  >
                    +
                  </button>
                  <button
                    onClick={() => onRemoveItem(idx)}
                    className="ml-2 text-xs font-semibold text-[#878787] hover:text-red-600 flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    REMOVE
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Delivery Address Form */}
        <form onSubmit={handlePlaceOrder} className="fk-card p-5 space-y-4">
          <h3 className="text-base font-bold text-[#212121] pb-2 border-b border-[#f0f2f5]">
            Delivery Address
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#878787] mb-1">
                Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#878787] mb-1">
                Phone (10-digit mobile number)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#878787] mb-1">
                PIN Code (6 digits)
              </label>
              <input
                type="text"
                maxLength={6}
                value={pincode}
                onChange={(e) => setPincode(e.target.value)}
                className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
              />
              {pinStatus === 'loading' && (
                <p className="text-xs text-[#878787] mt-1">Detecting location...</p>
              )}
              {pinStatus === 'found' && (
                <p className="text-xs text-[#388E3C] font-semibold mt-1">
                  {district}, {stateName}
                </p>
              )}
              {pinStatus === 'error' && (
                <p className="text-xs text-red-600 mt-1">Invalid PIN Code</p>
              )}
            </div>

            {pinStatus === 'found' && (
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  City / Area
                </label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#878787] mb-1">
              Address (Area and Street)
            </label>
            <textarea
              rows={3}
              value={addr}
              onChange={(e) => setAddr(e.target.value)}
              className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
            />
          </div>

          {errorMsg && (
            <div className="rounded-sm bg-[#ffebee] border border-[#ffcdd2] px-4 py-2.5 text-sm text-[#c62828] font-medium">
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto px-8 h-12 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white font-bold text-sm shadow-sm transition cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'PLACING ORDER...' : 'PLACE ORDER'}
            </button>
          </div>
        </form>
      </div>

      {/* Right 4 Columns: Flipkart Price Details Summary */}
      <aside className="lg:col-span-4 lg:sticky lg:top-20 fk-card p-5 space-y-4">
        <h3 className="text-sm font-bold uppercase tracking-wider text-[#878787] pb-3 border-b border-[#f0f2f5]">
          Price Details
        </h3>

        <div className="space-y-3 text-sm tabular-nums">
          <div className="flex justify-between">
            <span>Price ({totalCount} {totalCount === 1 ? 'item' : 'items'})</span>
            <span>₹{totalMrp}</span>
          </div>
          {totalSavings > 0 && (
            <div className="flex justify-between text-[#388E3C]">
              <span>Discount</span>
              <span>− ₹{totalSavings}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span>Delivery Charges</span>
            <span className="text-xs text-[#878787]">WB ₹50 / India ₹60–80</span>
          </div>
        </div>

        <div className="border-t border-dashed border-[#e0e4ea] pt-3 flex justify-between text-base font-bold text-[#212121] tabular-nums">
          <span>Total Amount</span>
          <span>₹{total}</span>
        </div>

        {totalSavings > 0 && (
          <div className="text-xs font-semibold text-[#388E3C] pt-1">
            You will save ₹{totalSavings} on this order
          </div>
        )}
      </aside>
    </div>
  );
};
