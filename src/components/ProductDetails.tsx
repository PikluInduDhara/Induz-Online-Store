import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, ShoppingCart, Zap, ShieldCheck, Truck } from 'lucide-react';
import type { CampaignSettings, GroupedProduct, Product } from '../types';
import { extractProductImages, getImageUrl, getVideoUrl } from '../utils/media';
import { getEffectivePricing } from '../utils/festiveEngine';

interface ProductDetailsProps {
  group: GroupedProduct;
  campaign?: CampaignSettings | null;
  cartCount?: number;
  onBack: () => void;
  onGoToCart?: () => void;
  onAddToBag: (
    product: Product,
    qty: number,
    size: string,
    color: string,
    goToCart?: boolean
  ) => void;
}

export const ProductDetails: React.FC<ProductDetailsProps> = ({
  group,
  campaign,
  cartCount = 0,
  onBack,
  onGoToCart,
  onAddToBag,
}) => {
  const items = group.items;

  const colorList = useMemo(() => {
    const colors = Array.from(
      new Set(
        items
          .map((x) => String(x.color || 'Default').trim())
          .filter((c) => c !== '' && c !== 'NA')
      )
    );
    return colors.length ? colors : ['Default'];
  }, [items]);

  const [selectedColor, setSelectedColor] = useState<string>(colorList[0]);

  const sizeList = useMemo(() => {
    const sizes = Array.from(
      new Set(
        items
          .filter((x) => String(x.color || 'Default') === selectedColor)
          .map((x) => String(x.size || 'NA').trim())
          .filter((s) => s !== '' && s !== 'NA')
      )
    );
    return sizes.length ? sizes : ['Default'];
  }, [items, selectedColor]);

  const [selectedSize, setSelectedSize] = useState<string>(sizeList[0]);
  const [qty, setQty] = useState<number>(1);
  const [imgIdx, setImgIdx] = useState<number>(0);
  const [justAdded, setJustAdded] = useState<boolean>(false);

  useEffect(() => {
    if (!sizeList.includes(selectedSize)) {
      setSelectedSize(sizeList[0]);
    }
  }, [sizeList, selectedSize]);

  const selectedProduct: Product = useMemo(() => {
    if (selectedSize === 'Default') {
      const byColor = items.find(
        (x) => String(x.color || 'Default') === selectedColor
      );
      return byColor || items[0];
    }
    const exact = items.find(
      (x) =>
        String(x.size) === String(selectedSize) &&
        String(x.color || 'Default') === selectedColor
    );
    return exact || items[0];
  }, [items, selectedColor, selectedSize]);

  const images = extractProductImages(selectedProduct.image).map(getImageUrl);
  const videoLink = getVideoUrl(selectedProduct.video);
  const pricing = getEffectivePricing(selectedProduct, campaign);
  const price = pricing.finalPrice;
  const mrp = pricing.mrp;
  const discount = pricing.totalDiscountPercent;
  const stock = Number(selectedProduct.stock || 0);

  const handleImgError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.dataset.fallbackApplied) return;
    img.dataset.fallbackApplied = '1';
    img.src = '/images/logo.png';
  };

  return (
    <div className="fk-card p-4 md:p-6">
      {/* Breadcrumb & Back */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-[#f0f2f5]">
        <div className="text-xs text-[#878787] flex items-center gap-1.5">
          <button
            onClick={onBack}
            className="hover:text-[#2874F0] font-medium cursor-pointer"
          >
            Home
          </button>
          <span>/</span>
          <span>{group.category || 'Category'}</span>
          <span>/</span>
          <span className="text-[#212121] font-medium">{selectedProduct.name}</span>
        </div>

        <button
          onClick={onBack}
          className="px-4 py-1.5 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] hover:text-[#2874F0] text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          Back to Shop
        </button>
      </div>

      {/* Flipkart 2-Column PDP Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Sticky Gallery + Action Buttons */}
        <div className="lg:col-span-5 lg:sticky lg:top-20 space-y-4">
          <div className="flex flex-col-reverse sm:flex-row gap-3">
            {images.length > 1 && (
              <div className="flex sm:flex-col gap-2 overflow-x-auto sm:overflow-y-auto sm:max-h-[420px]">
                {images.map((url, idx) => (
                  <button
                    key={url + idx}
                    onClick={() => setImgIdx(idx)}
                    className={`w-16 h-16 shrink-0 rounded-sm border p-0.5 bg-white overflow-hidden cursor-pointer ${
                      idx === imgIdx % images.length
                        ? 'border-[#2874F0] ring-1 ring-[#2874F0]'
                        : 'border-[#e0e4ea]'
                    }`}
                  >
                    <img
                      src={url}
                      alt={`Thumbnail ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      onError={handleImgError}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}

            <div className="relative flex-1 rounded-sm border border-[#e0e4ea] bg-white h-[360px] md:h-[420px] flex items-center justify-center overflow-hidden">
              {images.length > 0 ? (
                <>
                  <img
                    src={images[imgIdx % images.length]}
                    alt={selectedProduct.name}
                    referrerPolicy="no-referrer"
                    onError={handleImgError}
                    className="max-h-full max-w-full object-contain p-2"
                  />
                  {images.length > 1 && (
                    <>
                      <button
                        onClick={() =>
                          setImgIdx((i) => (i - 1 + images.length) % images.length)
                        }
                        className="absolute left-2 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white rounded-full p-2 shadow cursor-pointer"
                        aria-label="Previous image"
                      >
                        <ChevronLeft className="w-5 h-5 text-[#212121]" />
                      </button>
                      <button
                        onClick={() => setImgIdx((i) => (i + 1) % images.length)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 bg-white/90 hover:bg-white rounded-full p-2 shadow cursor-pointer"
                        aria-label="Next image"
                      >
                        <ChevronRight className="w-5 h-5 text-[#212121]" />
                      </button>
                    </>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 p-6 text-center">
                  <img
                    src="/images/logo.png"
                    alt={selectedProduct.name}
                    className="w-28 h-28 object-contain opacity-80"
                  />
                  <div className="text-xs text-[#878787]">Product photo coming soon</div>
                </div>
              )}
            </div>
          </div>

          {/* Flipkart Dual Action Buttons */}
          {stock > 0 ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onAddToBag(selectedProduct, qty, selectedSize, selectedColor, false);
                    setJustAdded(true);
                  }}
                  className="h-12 rounded-sm bg-[#FF9F00] hover:bg-[#f39700] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition cursor-pointer whitespace-nowrap"
                >
                  <ShoppingCart className="w-4 h-4" />
                  ADD TO BAG
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAddToBag(selectedProduct, qty, selectedSize, selectedColor, true)
                  }
                  className="h-12 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition cursor-pointer whitespace-nowrap"
                >
                  <Zap className="w-4 h-4" />
                  BUY NOW
                </button>
              </div>

              {justAdded && (
                <div className="rounded-sm bg-[#e8f5e9] border border-[#c8e6c9] p-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#2e7d32] flex items-center gap-1.5 tabular-nums">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Added to Cart ({cartCount} {cartCount === 1 ? 'item' : 'items'} in bag)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onBack}
                      className="px-3 py-1.5 rounded-sm border border-[#c8e6c9] bg-white hover:border-[#2874F0] text-[#212121] text-xs font-semibold cursor-pointer"
                    >
                      + Add More Products
                    </button>
                    {onGoToCart && (
                      <button
                        type="button"
                        onClick={onGoToCart}
                        className="px-3.5 py-1.5 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white text-xs font-bold cursor-pointer"
                      >
                        Go to Cart →
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="h-12 rounded-sm bg-[#ffebee] border border-[#ffcdd2] text-[#c62828] font-bold text-sm flex items-center justify-center">
              OUT OF STOCK
            </div>
          )}

          {videoLink && (
            <div className="pt-2 space-y-2">
              <h3 className="text-sm font-bold text-[#212121]">Product Video</h3>
              <iframe
                src={videoLink}
                title="Product Video"
                className="w-full h-[320px] rounded-sm border border-[#e0e4ea]"
                allowFullScreen
              />
            </div>
          )}
        </div>

        {/* Right Contiguous Purchase Details */}
        <div className="lg:col-span-7 space-y-5">
          <div>
            <div className="text-xs font-medium text-[#878787] mb-1">
              {group.category || 'Boutique'} · Code{' '}
              <span className="font-mono-tabular text-[#212121]">
                {selectedProduct.productCode}
              </span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold text-[#212121]">
              {selectedProduct.name}
            </h1>
          </div>

          <div className="space-y-1">
            <div className="text-xs font-bold text-[#388E3C]">
              {pricing.extraAppliedPercent > 0
                ? `Festive Offer (Extra ${pricing.extraAppliedPercent}% Off applied)`
                : 'Special price'}
            </div>
            <div className="flex items-baseline gap-3 flex-wrap tabular-nums">
              <span className="text-3xl md:text-4xl font-bold text-[#212121]">
                ₹{price}
              </span>
              {mrp > price && (
                <span className="text-lg text-[#878787] line-through">₹{mrp}</span>
              )}
              {discount > 0 && (
                <span className="text-base font-bold text-[#388E3C]">
                  {discount}% off
                </span>
              )}
            </div>
            <div className="text-xs text-[#388E3C] font-medium">
              inclusive of all taxes
            </div>
          </div>

          {/* Availability */}
          <div className="text-sm font-semibold">
            {stock > 0 ? (
              <span className="text-[#388E3C] tabular-nums">
                In Stock ({stock} available)
              </span>
            ) : (
              <span className="text-red-600">Out Of Stock</span>
            )}
          </div>

          {/* Color & Size Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#f0f2f5]">
            <div>
              <label className="block text-xs font-semibold text-[#878787] mb-1.5">
                Color
              </label>
              <select
                value={selectedColor}
                onChange={(e) => {
                  setSelectedColor(e.target.value);
                  setImgIdx(0);
                }}
                className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#2874F0]"
              >
                {colorList.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#878787] mb-1.5">
                Size
              </label>
              <select
                value={selectedSize}
                onChange={(e) => setSelectedSize(e.target.value)}
                className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#2874F0]"
              >
                {sizeList.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            {stock > 0 && (
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1.5">
                  Quantity
                </label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, stock)}
                  value={qty}
                  onChange={(e) =>
                    setQty(
                      Math.min(
                        Math.max(1, stock),
                        Math.max(1, Number(e.target.value) || 1)
                      )
                    )
                  }
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
                />
              </div>
            )}
          </div>

          {/* Delivery & Policy Highlights */}
          <div className="border-t border-[#f0f2f5] pt-4 space-y-2.5 text-xs text-[#212121]">
            <div className="flex items-start gap-2.5">
              <Truck className="w-4 h-4 text-[#2874F0] shrink-0 mt-0.5" />
              <span>
                Dispatch in 5–7 days · Delivery in 10–12 working days across India (WB ₹50 · Outside ₹80 · Tripura &amp; Assam ₹80)
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#2874F0] shrink-0 mt-0.5" />
              <span>
                Prepaid only (No COD) · Opening video mandatory for replacement/repolish of damaged or discolored items
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
