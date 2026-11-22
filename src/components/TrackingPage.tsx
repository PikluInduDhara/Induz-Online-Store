import React, { useState } from 'react';
import { PackageCheck } from 'lucide-react';
import type { Order } from '../types';
import {
  submitReviewInFirestore,
  trackOrderInFirestore,
} from '../utils/firebaseStore';

interface TrackingPageProps {
  firestoreReady?: boolean;
  onBack: () => void;
}

const PROGRESS_STEPS = ['Pending', 'Accepted', 'Packed', 'Shipped', 'Delivered'] as const;

export const TrackingPage: React.FC<TrackingPageProps> = ({
  firestoreReady = false,
  onBack,
}) => {
  const [phoneSearch, setPhoneSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [searched, setSearched] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [reviews, setReviews] = useState<Record<string, string>>({});
  const [reviewMsg, setReviewMsg] = useState<Record<string, { ok: boolean; text: string }>>({});

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phoneSearch.trim() || !orderSearch.trim()) {
      setOrders([]);
      setSearched(true);
      return;
    }
    setLoading(true);
    try {
      let found: Order[] = [];
      if (firestoreReady) {
        found = await trackOrderInFirestore(phoneSearch.trim(), orderSearch.trim());
      }
      if (found.length === 0) {
        const resp = await fetch(
          `/api/orders?phone=${encodeURIComponent(phoneSearch.trim())}&orderId=${encodeURIComponent(
            orderSearch.trim()
          )}`
        );
        const data = await resp.json();
        found = Array.isArray(data) ? data : [];
      }
      setOrders(found);
      setSearched(true);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitReview = async (order: Order) => {
    const key = `${order.id}_${order.product}`;
    const rating = ratings[key] ?? 5;
    const review = reviews[key] ?? '';

    if (firestoreReady) {
      try {
        await submitReviewInFirestore({
          orderId: order.id,
          customer: order.customer,
          product: order.product,
          rating,
          review,
        });
        setReviewMsg((prev) => ({
          ...prev,
          [key]: { ok: true, text: 'Review Submitted' },
        }));
      } catch (err) {
        setReviewMsg((prev) => ({
          ...prev,
          [key]: {
            ok: false,
            text: err instanceof Error ? err.message : 'Could not submit review',
          },
        }));
      }
      return;
    }

    const resp = await fetch('/api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: order.id,
        customer: order.customer,
        product: order.product,
        rating,
        review,
      }),
    });

    const data = await resp.json();
    if (!resp.ok) {
      setReviewMsg((prev) => ({
        ...prev,
        [key]: { ok: false, text: data.error || 'Could not submit review' },
      }));
    } else {
      setReviewMsg((prev) => ({
        ...prev,
        [key]: { ok: true, text: 'Review Submitted' },
      }));
    }
  };

  const statusColor = (status: Order['status']) => {
    if (status === 'Delivered') return 'text-[#388E3C]';
    if (status === 'Cancelled') return 'text-red-600';
    if (status === 'Shipped') return 'text-[#2874F0]';
    return 'text-[#FF9F00]';
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="fk-card p-4 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <PackageCheck className="w-5 h-5 text-[#2874F0]" />
          <h1 className="text-lg md:text-xl font-bold text-[#212121]">
            Track Your Order
          </h1>
        </div>
        <button
          onClick={onBack}
          className="text-xs font-semibold text-[#2874F0] hover:underline cursor-pointer"
        >
          Back to Shop
        </button>
      </div>

      <form onSubmit={handleTrack} className="fk-card p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
        <div>
          <label className="block text-xs font-semibold text-[#878787] mb-1">
            Phone Number
          </label>
          <input
            type="text"
            value={phoneSearch}
            onChange={(e) => setPhoneSearch(e.target.value)}
            placeholder="10-digit phone number"
            className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#878787] mb-1">
            Order ID
          </label>
          <input
            type="text"
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            placeholder="e.g., 1"
            className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="h-10 px-6 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white font-bold text-sm cursor-pointer"
        >
          {loading ? 'Searching...' : 'Track Order'}
        </button>
      </form>

      {searched && (
        <div className="space-y-4">
          {orders.length === 0 ? (
            <div className="fk-card p-6 text-center text-sm text-[#878787]">
              No orders found for the entered Phone Number and Order ID.
            </div>
          ) : (
            orders.map((o) => {
              const key = `${o.id}_${o.product}`;
              const msg = reviewMsg[key];
              const stepIdx = PROGRESS_STEPS.indexOf(
                o.status as (typeof PROGRESS_STEPS)[number]
              );

              return (
                <div key={o.rowId} className="fk-card p-5 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#f0f2f5]">
                    <div>
                      <div className="text-xs text-[#878787] tabular-nums">
                        Order #{o.id} · Placed on {o.orderDate}
                      </div>
                      <h3 className="text-base font-bold text-[#212121] mt-0.5">
                        {o.product}
                      </h3>
                      <div className="text-xs text-[#878787]">
                        Size: {o.size} · Color: {o.color || 'Default'} · Qty: {o.quantity} · Payment: {o.payment}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-lg font-bold text-[#212121]">₹{o.total}</div>
                      <div className={`text-xs font-bold ${statusColor(o.status)}`}>
                        {o.status}
                      </div>
                    </div>
                  </div>

                  {/* Flipkart-style Order Progress Stepper */}
                  {o.status !== 'Cancelled' ? (
                    <div className="grid grid-cols-5 gap-2 text-center pt-1">
                      {PROGRESS_STEPS.map((step, i) => {
                        const completed = stepIdx >= i;
                        return (
                          <div key={step} className="space-y-1.5">
                            <div
                              className={`h-1.5 rounded-full ${
                                completed ? 'bg-[#388E3C]' : 'bg-[#e0e4ea]'
                              }`}
                            />
                            <div
                              className={`text-[11px] font-semibold ${
                                completed ? 'text-[#388E3C]' : 'text-[#878787]'
                              }`}
                            >
                              {step}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-xs font-semibold text-red-600">
                      Order Cancelled
                    </div>
                  )}

                  <div className="text-xs text-[#212121]">
                    <span className="font-semibold text-[#878787]">Courier Tracking:</span>{' '}
                    {o.deliveryRef || 'Pending'}
                  </div>

                  {o.status === 'Delivered' && (
                    <div className="pt-4 border-t border-[#f0f2f5] space-y-3">
                      <h4 className="text-sm font-bold text-[#212121]">
                        Rate This Product
                      </h4>
                      <div>
                        <label className="block text-xs font-medium text-[#878787] mb-1 tabular-nums">
                          Rating: {ratings[key] ?? 5} / 5
                        </label>
                        <input
                          type="range"
                          min={1}
                          max={5}
                          value={ratings[key] ?? 5}
                          onChange={(e) =>
                            setRatings((prev) => ({
                              ...prev,
                              [key]: Number(e.target.value),
                            }))
                          }
                          className="w-full max-w-xs accent-[#2874F0]"
                        />
                      </div>
                      <textarea
                        rows={3}
                        placeholder="Write your review..."
                        value={reviews[key] ?? ''}
                        onChange={(e) =>
                          setReviews((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                      />
                      <button
                        onClick={() => handleSubmitReview(o)}
                        className="px-4 py-2 rounded-sm bg-[#2874F0] text-white font-semibold text-xs cursor-pointer"
                      >
                        Submit Review
                      </button>
                      {msg && (
                        <div
                          className={`text-xs font-semibold ${
                            msg.ok ? 'text-[#388E3C]' : 'text-[#FF9F00]'
                          }`}
                        >
                          {msg.text}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
