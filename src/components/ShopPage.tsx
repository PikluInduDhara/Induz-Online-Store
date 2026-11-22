import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutGrid,
  MapPin,
  Phone,
  Sparkles,
  Tag,
} from 'lucide-react';
import type {
  Banner,
  CampaignSettings,
  Category,
  GroupedProduct,
  Product,
} from '../types';
import { extractProductImages, getImageUrl } from '../utils/media';
import {
  CATEGORY_SHOWCASE_BANNERS,
  LEGACY_BANNER_UPGRADES,
  getDailyBoutiqueTagline,
  getEffectivePricing,
  resolveActiveFestiveTheme,
} from '../utils/festiveEngine';

interface ShopPageProps {
  products: Product[];
  banners: Banner[];
  categories: Category[];
  campaign?: CampaignSettings | null;
  searchText: string;
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  onClearSearch?: () => void;
  onSelectProduct: (group: GroupedProduct) => void;
}

type SortOption = 'newest' | 'price_asc' | 'price_desc' | 'discount_desc';

export const ShopPage: React.FC<ShopPageProps> = ({
  products,
  banners,
  categories,
  campaign,
  searchText,
  selectedCategory,
  onSelectCategory,
  onClearSearch,
  onSelectProduct,
}) => {
  const [slideIdx, setSlideIdx] = useState(0);
  const [visibleCount, setVisibleCount] = useState(48);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [todayDateKey, setTodayDateKey] = useState(() =>
    new Date().toDateString()
  );

  useEffect(() => {
    const interval = setInterval(() => {
      const nextKey = new Date().toDateString();
      setTodayDateKey((prev) => (prev === nextKey ? prev : nextKey));
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  const dailyTagline = useMemo(
    () => getDailyBoutiqueTagline(new Date()),
    [todayDateKey]
  );

  const activeFestive = useMemo(
    () => resolveActiveFestiveTheme(campaign),
    [campaign, todayDateKey]
  );

  // Group SKU variants by (name, category) using real effective pricing
  const allGroupedProducts = useMemo(() => {
    const groupedMap = new Map<string, GroupedProduct>();
    for (const p of products) {
      const key = `${p.name}|||${p.category || ''}`;
      const pricing = getEffectivePricing(p, campaign);
      const cost = pricing.finalPrice;
      const mrp = pricing.mrp;
      const discount = pricing.totalDiscountPercent;

      const existing = groupedMap.get(key);
      if (!existing) {
        groupedMap.set(key, {
          name: p.name,
          category: p.category || '',
          cost,
          mrp,
          discount,
          image: p.image || '',
          isNewArrival: Boolean(p.isNewArrival),
          addedAt: p.addedAt || '',
          items: [p],
        });
      } else {
        existing.items.push(p);
        if (p.isNewArrival) existing.isNewArrival = true;
        if (p.addedAt && (!existing.addedAt || p.addedAt > existing.addedAt)) {
          existing.addedAt = p.addedAt;
        }
        if (!existing.image && p.image) {
          existing.image = p.image;
        }
        if (cost < existing.cost) {
          existing.cost = cost;
          existing.mrp = mrp;
          existing.discount = discount;
        }
      }
    }
    return Array.from(groupedMap.values());
  }, [products, campaign]);

  const newArrivalGroups = useMemo(() => {
    const explicitlyNew = allGroupedProducts.filter((gp) => gp.isNewArrival);
    const list =
      explicitlyNew.length > 0
        ? explicitlyNew
        : [...allGroupedProducts].sort((a, b) => {
            const maxA = Math.max(...a.items.map((i) => i.id));
            const maxB = Math.max(...b.items.map((i) => i.id));
            return maxB - maxA;
          });
    return [...list].sort((a, b) => {
      const timeCmp = (b.addedAt || '').localeCompare(a.addedAt || '');
      if (timeCmp !== 0) return timeCmp;
      const maxA = Math.max(...a.items.map((i) => i.id));
      const maxB = Math.max(...b.items.map((i) => i.id));
      return maxB - maxA;
    });
  }, [allGroupedProducts]);

  // Real discount statistics computed directly from live catalog prices
  const discountStats = useMemo(() => {
    const discounted = allGroupedProducts.filter((g) => g.discount > 0);
    if (discounted.length === 0) {
      return { count: 0, min: 0, max: 0, label: '' };
    }
    const min = Math.min(...discounted.map((g) => g.discount));
    const max = Math.max(...discounted.map((g) => g.discount));
    const label =
      min === max
        ? `Flat ${max}% Off`
        : max - min <= 10
          ? `${min}%–${max}% Off`
          : `Up to ${max}% Off`;
    return { count: discounted.length, min, max, label };
  }, [allGroupedProducts]);

  const categoryOffers = useMemo(() => {
    const sareeList = allGroupedProducts.filter((g) =>
      g.category.toLowerCase().includes('saree')
    );
    const jewelleryList = allGroupedProducts.filter((g) =>
      g.category.toLowerCase().includes('jewel')
    );
    const dressList = allGroupedProducts.filter((g) =>
      g.category.toLowerCase().includes('dress')
    );

    const calcDiscBadge = (list: GroupedProduct[]) => {
      const discs = list.map((g) => g.discount).filter((d) => d > 0);
      if (discs.length === 0) return '';
      const minD = Math.min(...discs);
      const maxD = Math.max(...discs);
      if (maxD - minD <= 2) return `Flat ${maxD}% Off`;
      if (maxD - minD <= 10) return `${minD}%–${maxD}% Off`;
      return `Up to ${maxD}% Off`;
    };

    const minPrice = (list: GroupedProduct[]) => {
      const nums = list.map((g) => g.cost).filter((c) => c > 0);
      return nums.length ? Math.min(...nums) : 0;
    };

    return {
      sareeList,
      jewelleryList,
      dressList,
      sareeBadge: calcDiscBadge(sareeList),
      jewelleryBadge: calcDiscBadge(jewelleryList),
      dressBadge: calcDiscBadge(dressList),
      sareeMin: minPrice(sareeList),
      jewelleryMin: minPrice(jewelleryList),
      dressMin: minPrice(dressList),
    };
  }, [allGroupedProducts]);

  // Combine upgraded Festive Hero Banner + Category Offer Banners + store banners
  const heroSlides = useMemo(() => {
    const slides: Array<{
      id: string;
      image: string;
      isFestiveOverlay: boolean;
      kicker?: string;
      headline?: string;
      subtitle?: string;
      ctaLabel?: string;
      targetCategory: string;
    }> = [];

    if (activeFestive && (campaign?.autoUpgradeBanner ?? true)) {
      const extraPct =
        campaign && campaign.mode !== 'off' && campaign.extraDiscountPercent > 0
          ? campaign.extraDiscountPercent
          : 0;
      const offerSummary =
        extraPct > 0
          ? `Festive Extra ${extraPct}% Off on ${campaign?.extraDiscountCategory || 'All'}${discountStats.max > 0 ? ` · Save up to ${discountStats.max}% Off MRP` : ''}`
          : discountStats.label
            ? `${discountStats.label} across ${discountStats.count} styles`
            : activeFestive.subtitle;

      slides.push({
        id: `festive_${activeFestive.id}`,
        image: activeFestive.bannerImage,
        isFestiveOverlay: true,
        kicker: `${activeFestive.name} · ${activeFestive.dateWindowLabel}`,
        headline: campaign?.customHeadline?.trim() || activeFestive.headline,
        subtitle:
          campaign?.customSubtitle?.trim() ||
          `${activeFestive.subtitle} (${offerSummary})`,
        ctaLabel: `Shop ${activeFestive.targetCategory}`,
        targetCategory: activeFestive.targetCategory,
      });
    }

    if (categoryOffers.jewelleryList.length > 0) {
      const badge = categoryOffers.jewelleryBadge || 'Special Boutique Prices';
      slides.push({
        id: 'cat_banner_jewellery',
        image: CATEGORY_SHOWCASE_BANNERS.jewellery,
        isFestiveOverlay: true,
        kicker: 'Artisanal Jewellery Showcase',
        headline: `Designer Jewellery · ${badge}`,
        subtitle: `${categoryOffers.jewelleryList.length} necklaces, earrings & festive sets${categoryOffers.jewelleryMin > 0 ? ` starting ₹${categoryOffers.jewelleryMin}` : ''}`,
        ctaLabel: 'Shop Jewellery',
        targetCategory: categoryOffers.jewelleryList[0]?.category || 'Jewellery',
      });
    }

    if (categoryOffers.sareeList.length > 0) {
      const badge = categoryOffers.sareeBadge || 'Special Boutique Prices';
      slides.push({
        id: 'cat_banner_saree',
        image: CATEGORY_SHOWCASE_BANNERS.saree,
        isFestiveOverlay: true,
        kicker: 'Signature Handloom & Silk Edit',
        headline: `Festive & Heritage Sarees · ${badge}`,
        subtitle: `${categoryOffers.sareeList.length} Bengal weaves & festive drapes${categoryOffers.sareeMin > 0 ? ` starting ₹${categoryOffers.sareeMin}` : ''}`,
        ctaLabel: 'Shop Sarees',
        targetCategory: categoryOffers.sareeList[0]?.category || 'Saree',
      });
    }

    if (categoryOffers.dressList.length > 0) {
      const badge = categoryOffers.dressBadge || 'Special Boutique Prices';
      slides.push({
        id: 'cat_banner_dress',
        image: CATEGORY_SHOWCASE_BANNERS.dress,
        isFestiveOverlay: true,
        kicker: "Women's Stylish Collection",
        headline: `Women's Dresses · ${badge}`,
        subtitle: `${categoryOffers.dressList.length} ethnic & contemporary dresses${categoryOffers.dressMin > 0 ? ` starting ₹${categoryOffers.dressMin}` : ''}`,
        ctaLabel: 'Shop Dresses',
        targetCategory: categoryOffers.dressList[0]?.category || 'Dress Women',
      });
    }

    banners.forEach((b, idx) => {
      const url = getImageUrl(b.image);
      if (!url) return;
      const upgraded = LEGACY_BANNER_UPGRADES[url];
      if (upgraded) {
        slides.push({
          id: `store_${b.id}_${idx}`,
          image: upgraded.image,
          isFestiveOverlay: true,
          kicker: upgraded.kicker,
          headline: b.title && !['Sajai Tomay Collection', 'Festive Sarees & Jewellery', 'Handcrafted Elegance'].includes(b.title)
            ? b.title
            : upgraded.headline,
          subtitle: upgraded.subtitle,
          ctaLabel: upgraded.ctaLabel,
          targetCategory: upgraded.targetCategory,
        });
        return;
      }
      slides.push({
        id: `store_${b.id}_${idx}`,
        image: url,
        isFestiveOverlay: false,
        headline: b.title || 'Sajai Tomay Collection',
        targetCategory: idx === 0 ? 'New Arrivals' : 'Deals',
      });
    });

    return slides;
  }, [activeFestive, campaign, banners, discountStats, categoryOffers]);

  useEffect(() => {
    setSlideIdx(0);
  }, [heroSlides.length]);

  useEffect(() => {
    if (heroSlides.length <= 1) return;
    const timer = setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % heroSlides.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [heroSlides.length]);

  useEffect(() => {
    setVisibleCount(48);
    if (selectedCategory === 'Deals') {
      setSortBy('discount_desc');
    }
  }, [searchText, selectedCategory]);

  // Dynamic Offer / Collection cards computed strictly from real catalog products
  const offerCards = useMemo(() => {
    const pickThumb = (list: GroupedProduct[], fallback: string) => {
      for (const gp of list) {
        const imgs = extractProductImages(gp.image);
        if (imgs[0]) return getImageUrl(imgs[0]);
      }
      return fallback;
    };

    const { sareeList, jewelleryList, dressList } = categoryOffers;
    const under499List = allGroupedProducts.filter(
      (g) => g.cost > 0 && g.cost <= 499
    );
    const discountedList = allGroupedProducts.filter((g) => g.discount > 0);

    const candidates = [
      {
        id: 'New Arrivals',
        count: newArrivalGroups.length,
        title: 'Fresh Boutique Drops',
        ribbon: `${newArrivalGroups.length} New Arrivals`,
        ribbonBg: 'bg-[#2874F0] text-white',
        image: pickThumb(newArrivalGroups, '/images/S002.jpg'),
        subtitle: 'Latest items added to store',
      },
      {
        id: jewelleryList[0]?.category || 'Jewellery',
        count: jewelleryList.length,
        title: 'Designer Jewellery',
        ribbon:
          categoryOffers.jewelleryBadge ||
          (categoryOffers.jewelleryMin > 0
            ? `From ₹${categoryOffers.jewelleryMin}`
            : 'Explore Jewellery'),
        ribbonBg: 'bg-[#00C853] text-[#0B2213]',
        image: pickThumb(jewelleryList, '/images/J002.jpg'),
        subtitle: `${jewelleryList.length} sets & earrings`,
      },
      {
        id: sareeList[0]?.category || 'Saree',
        count: sareeList.length,
        title:
          activeFestive?.targetCategory === 'Saree'
            ? `${activeFestive.name.split('&')[0].trim()} Sarees`
            : 'Festive & Silk Sarees',
        ribbon:
          categoryOffers.sareeBadge ||
          (categoryOffers.sareeMin > 0
            ? `From ₹${categoryOffers.sareeMin}`
            : 'Explore Sarees'),
        ribbonBg: 'bg-[#00C853] text-[#0B2213]',
        image: pickThumb(sareeList, '/images/S002.jpg'),
        subtitle: `${sareeList.length} styles available`,
      },
      {
        id: dressList[0]?.category || 'Dress Women',
        count: dressList.length,
        title: "Women's Stylish Dresses",
        ribbon:
          categoryOffers.dressBadge ||
          (categoryOffers.dressMin > 0
            ? `From ₹${categoryOffers.dressMin}`
            : 'Shop now'),
        ribbonBg: 'bg-[#1b1f23] text-white',
        image: pickThumb(dressList, '/images/S001.jpg'),
        subtitle: `${dressList.length} ethnic & western`,
      },
      {
        id: 'Under499',
        count: under499List.length,
        title: 'Budget Picks & Gifts',
        ribbon: 'Under ₹499',
        ribbonBg: 'bg-[#00C853] text-[#0B2213]',
        image: pickThumb(under499List, '/images/J001.jpg'),
        subtitle: `${under499List.length} value buys`,
      },
      {
        id: 'Deals',
        count: discountedList.length,
        title:
          campaign && campaign.mode !== 'off' && campaign.extraDiscountPercent > 0
            ? 'Festive Extra Offers'
            : 'Best Discount Deals',
        ribbon: discountStats.label || 'Special Prices',
        ribbonBg: 'bg-[#FB641B] text-white',
        image: pickThumb(discountedList, '/images/S002.jpg'),
        subtitle: `${discountedList.length} items on real MRP offer`,
      },
    ];

    return candidates.filter((c) => c.count > 0);
  }, [
    allGroupedProducts,
    categoryOffers,
    newArrivalGroups,
    discountStats,
    activeFestive,
    campaign,
  ]);

  const isHomeView = selectedCategory === 'For You' && !searchText.trim();

  const filteredProducts = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = allGroupedProducts.filter((gp) => {
      if (selectedCategory === 'New Arrivals' && !gp.isNewArrival) {
        return false;
      } else if (
        selectedCategory === 'Under499' &&
        !(gp.cost > 0 && gp.cost <= 499)
      ) {
        return false;
      } else if (selectedCategory === 'Deals' && gp.discount <= 0) {
        return false;
      } else if (
        selectedCategory !== 'For You' &&
        selectedCategory !== 'All' &&
        selectedCategory !== 'New Arrivals' &&
        selectedCategory !== 'Under499' &&
        selectedCategory !== 'Deals' &&
        gp.category !== selectedCategory
      ) {
        return false;
      }

      if (
        q &&
        !gp.name.toLowerCase().includes(q) &&
        !gp.category.toLowerCase().includes(q) &&
        !gp.items.some((it) => it.productCode.toLowerCase().includes(q))
      ) {
        return false;
      }
      if (inStockOnly && gp.items.every((it) => Number(it.stock || 0) <= 0)) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'price_asc') return a.cost - b.cost;
      if (sortBy === 'price_desc') return b.cost - a.cost;
      if (sortBy === 'discount_desc') return b.discount - a.discount;
      const newCmp =
        Number(Boolean(b.isNewArrival)) - Number(Boolean(a.isNewArrival));
      if (newCmp !== 0) return newCmp;
      const addedCmp = (b.addedAt || '').localeCompare(a.addedAt || '');
      if (addedCmp !== 0) return addedCmp;
      const maxA = Math.max(...a.items.map((i) => i.id));
      const maxB = Math.max(...b.items.map((i) => i.id));
      return maxB - maxA;
    });
  }, [allGroupedProducts, selectedCategory, searchText, inStockOnly, sortBy]);

  const visibleProducts = filteredProducts.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredProducts.length - visibleProducts.length);

  const handleImgError = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.dataset.fallbackApplied) return;
    img.dataset.fallbackApplied = '1';
    img.src = '/images/logo.png';
  };

  const getCatalogHeading = () => {
    if (searchText.trim()) return `Search results for "${searchText.trim()}"`;
    if (selectedCategory === 'New Arrivals') return 'New Arrivals';
    if (selectedCategory === 'Under499') return 'Budget Picks Under ₹499';
    if (selectedCategory === 'Deals') {
      return discountStats.label
        ? `Real Catalog Offers (${discountStats.label})`
        : 'Special Offers';
    }
    if (selectedCategory === 'All') return 'All Products';
    return selectedCategory;
  };

  return (
    <div className="space-y-4">
      {/* Flipkart Top Category Icon Bar (Matching Reference Screenshots) */}
      <section className="fk-card px-4 py-2.5">
        <div className="flex items-center justify-start md:justify-center gap-6 md:gap-10 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              onClearSearch?.();
              onSelectCategory('For You');
            }}
            className={`group flex flex-col items-center gap-1.5 shrink-0 pb-1.5 border-b-2 transition-colors cursor-pointer ${
              isHomeView
                ? 'border-[#2874F0] text-[#2874F0]'
                : 'border-transparent text-[#212121] hover:text-[#2874F0]'
            }`}
          >
            <div className="w-12 h-12 md:w-14 md:h-14 rounded-xl bg-[#f0f5ff] flex items-center justify-center">
              <LayoutGrid className="w-6 h-6 text-[#2874F0]" />
            </div>
            <span className="text-xs font-bold whitespace-nowrap">For You</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectCategory('New Arrivals')}
            className={`group flex flex-col items-center gap-1.5 shrink-0 pb-1.5 border-b-2 transition-colors cursor-pointer ${
              selectedCategory === 'New Arrivals' && !searchText.trim()
                ? 'border-[#2874F0] text-[#2874F0]'
                : 'border-transparent text-[#212121] hover:text-[#2874F0]'
            }`}
          >
            <div className="w-12 h-12 md:w-14 md:h-14 rounded-xl bg-[#fff4ec] flex items-center justify-center">
              <Sparkles className="w-6 h-6 text-[#FB641B]" />
            </div>
            <span className="text-xs font-semibold whitespace-nowrap">
              New Arrivals
            </span>
          </button>

          {categories.map((cat) => {
            const isSelected = selectedCategory === cat.category && !searchText.trim();
            const imgUrl = getImageUrl(cat.image) || '/images/logo.png';
            return (
              <button
                type="button"
                key={cat.category}
                onClick={() => onSelectCategory(cat.category)}
                className={`group flex flex-col items-center gap-1.5 shrink-0 pb-1.5 border-b-2 transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[#2874F0] text-[#2874F0]'
                    : 'border-transparent text-[#212121] hover:text-[#2874F0]'
                }`}
              >
                <div className="w-12 h-12 md:w-14 md:h-14 rounded-xl overflow-hidden border border-[#e0e4ea] bg-[#f8f9fa] flex items-center justify-center transition-transform group-hover:scale-105">
                  <img
                    src={imgUrl}
                    alt={cat.category}
                    referrerPolicy="no-referrer"
                    onError={handleImgError}
                    className="w-full h-full object-cover"
                  />
                </div>
                <span className="text-xs font-semibold whitespace-nowrap">
                  {cat.category}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onSelectCategory('Deals')}
            className={`group flex flex-col items-center gap-1.5 shrink-0 pb-1.5 border-b-2 transition-colors cursor-pointer ${
              selectedCategory === 'Deals' && !searchText.trim()
                ? 'border-[#2874F0] text-[#2874F0]'
                : 'border-transparent text-[#212121] hover:text-[#2874F0]'
            }`}
          >
            <div className="w-12 h-12 md:w-14 md:h-14 rounded-xl bg-[#e8f5e9] flex items-center justify-center">
              <Tag className="w-6 h-6 text-[#388E3C]" />
            </div>
            <span className="text-xs font-semibold whitespace-nowrap">
              {discountStats.label ? `Offers` : 'Offers'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectCategory('All')}
            className={`group flex flex-col items-center gap-1.5 shrink-0 pb-1.5 border-b-2 transition-colors cursor-pointer ${
              selectedCategory === 'All' && !searchText.trim()
                ? 'border-[#2874F0] text-[#2874F0]'
                : 'border-transparent text-[#212121] hover:text-[#2874F0]'
            }`}
          >
            <div className="w-12 h-12 md:w-14 md:h-14 rounded-xl overflow-hidden border border-[#e0e4ea] bg-white flex items-center justify-center p-1.5">
              <img
                src="/images/logo.png"
                alt="All Products"
                className="w-full h-full object-contain"
              />
            </div>
            <span className="text-xs font-semibold whitespace-nowrap">
              All Products
            </span>
          </button>
        </div>
      </section>

      {isHomeView ? (
        /* ==================== FLIPKART 1ST PAGE (HOME / OFFERS) ==================== */
        <>
          {/* Section 1: Upgraded Model + Logo + Daily Tagline Banner Carousel */}
          {heroSlides.length > 0 && (
            <section className="fk-card relative w-full h-[230px] sm:h-[300px] md:h-[370px] overflow-hidden bg-[#12161f]">
              {heroSlides.map((slide, idx) => (
                <div
                  key={slide.id}
                  onClick={() => onSelectCategory(slide.targetCategory)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectCategory(slide.targetCategory);
                    }
                  }}
                  aria-label={slide.headline || `Explore banner ${idx + 1}`}
                  className={`absolute inset-0 w-full h-full cursor-pointer transition-opacity duration-500 ${
                    idx === slideIdx
                      ? 'opacity-100'
                      : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <img
                    src={slide.image}
                    alt={slide.headline || `Sajai Tomay Showcase ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    onError={handleImgError}
                    className={`w-full h-full ${
                      slide.isFestiveOverlay
                        ? 'object-cover object-right md:object-center'
                        : 'object-cover object-center'
                    }`}
                  />
                  {slide.isFestiveOverlay ? (
                    <div className="absolute inset-0 bg-gradient-to-r from-[#0d1118]/92 via-[#0d1118]/65 sm:via-[#0d1118]/48 to-transparent flex items-center">
                      <div className="max-w-xl px-5 sm:px-10 md:px-14 space-y-2 sm:space-y-2.5 text-white">
                        {/* Sajai Tomay Brand Logo + Auto-Rotating Daily Tagline Lockup */}
                        <div className="flex items-center gap-2.5 pb-0.5">
                          <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-white p-0.5 shadow-md border border-amber-200/80 shrink-0 overflow-hidden">
                            <img
                              src="/images/logo.png"
                              alt="Sajai Tomay"
                              className="w-full h-full object-contain rounded-full"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[10px] sm:text-xs font-extrabold uppercase tracking-widest text-amber-200">
                              Sajai Tomay · {dailyTagline.dateLabel} Daily Edit
                            </div>
                            <div className="text-[11px] sm:text-xs font-medium text-white/95 truncate max-w-[235px] sm:max-w-md">
                              {dailyTagline.tagline}
                            </div>
                          </div>
                        </div>

                        {slide.kicker && (
                          <div className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-amber-100/90">
                            {slide.kicker}
                          </div>
                        )}
                        <h1 className="text-lg sm:text-3xl md:text-4xl font-bold leading-tight text-balance tabular-nums">
                          {slide.headline}
                        </h1>
                        {slide.subtitle && (
                          <p className="text-xs sm:text-sm text-white/90 line-clamp-2 max-w-md">
                            {slide.subtitle}
                          </p>
                        )}
                        <div className="pt-1">
                          <span className="inline-block px-4 sm:px-5 py-1.5 sm:py-2 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white text-xs sm:text-sm font-bold shadow-sm">
                            {slide.ctaLabel || 'Explore Collection'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="absolute inset-x-0 top-0 p-3 sm:p-5 bg-gradient-to-b from-black/75 via-black/35 to-transparent flex items-center gap-2.5 text-white">
                      <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white p-0.5 shadow border border-amber-200/80 shrink-0 overflow-hidden">
                        <img
                          src="/images/logo.png"
                          alt="Sajai Tomay"
                          className="w-full h-full object-contain rounded-full"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[10px] sm:text-xs font-extrabold uppercase tracking-widest text-amber-200">
                          Sajai Tomay · {dailyTagline.dateLabel} Daily Edit
                        </div>
                        <div className="text-xs font-medium text-white/95 truncate max-w-md">
                          {dailyTagline.tagline}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {heroSlides.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setSlideIdx(
                        (i) => (i - 1 + heroSlides.length) % heroSlides.length
                      )
                    }
                    aria-label="Previous banner"
                    className="hidden sm:flex absolute left-0 top-1/2 -translate-y-1/2 w-10 h-20 bg-white/95 hover:bg-white shadow-md items-center justify-center rounded-r cursor-pointer z-10"
                  >
                    <ChevronLeft className="w-6 h-6 text-[#212121]" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSlideIdx((i) => (i + 1) % heroSlides.length)
                    }
                    aria-label="Next banner"
                    className="hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 w-10 h-20 bg-white/95 hover:bg-white shadow-md items-center justify-center rounded-l cursor-pointer z-10"
                  >
                    <ChevronRight className="w-6 h-6 text-[#212121]" />
                  </button>
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5 bg-black/35 px-2.5 py-1 rounded-full z-10">
                    {heroSlides.map((_, idx) => (
                      <button
                        type="button"
                        key={idx}
                        onClick={() => setSlideIdx(idx)}
                        aria-label={`Banner slide ${idx + 1}`}
                        className={`h-2 rounded-full transition-all cursor-pointer ${
                          idx === slideIdx ? 'w-5 bg-white' : 'w-2 bg-white/60'
                        }`}
                      />
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {/* Section 2: Flipkart-Style Offer & Collection Cards Grid */}
          <section className="fk-card p-4 md:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg md:text-xl font-bold text-[#212121]">
                  {activeFestive
                    ? `${activeFestive.name} · Top Offers`
                    : 'Top Offers & Collections'}
                </h2>
                <p className="text-xs text-[#878787]">
                  {campaign && campaign.mode !== 'off' && campaign.extraDiscountPercent > 0
                    ? `Live catalog MRP discounts + extra ${campaign.extraDiscountPercent}% festive offer on ${campaign.extraDiscountCategory}`
                    : 'All percentages & starting prices reflect real live catalog MRP savings'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectCategory('All')}
                className="px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                BROWSE ALL
              </button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5 md:gap-4">
              {offerCards.map((card) => (
                <button
                  type="button"
                  key={card.id}
                  onClick={() => onSelectCategory(card.id)}
                  className="group text-left bg-white border border-[#e0e4ea] rounded-lg overflow-hidden hover:shadow-md transition-all cursor-pointer flex flex-col"
                >
                  <div className="w-full aspect-square bg-[#fafafa] overflow-hidden">
                    <img
                      src={card.image}
                      alt={card.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={handleImgError}
                      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  </div>
                  <div
                    className={`w-full py-2 px-2.5 text-center font-extrabold text-xs sm:text-sm tracking-tight tabular-nums ${card.ribbonBg}`}
                  >
                    {card.ribbon}
                  </div>
                  <div className="p-2.5 space-y-0.5 bg-white flex-1">
                    <div className="text-xs sm:text-sm font-bold text-[#212121] line-clamp-1">
                      {card.title}
                    </div>
                    <div className="text-[11px] text-[#878787] line-clamp-1 tabular-nums">
                      {card.subtitle}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Section 3: New Arrivals Preview Strip (Latest Uploaded / Added Items Only) */}
          <section className="fk-card p-4 md:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f0f2f5] pb-3">
              <div>
                <h2 className="text-lg md:text-xl font-bold text-[#212121]">
                  New Arrivals
                </h2>
                <p className="text-xs text-[#878787] tabular-nums">
                  Newly uploaded boutique items ({newArrivalGroups.length} available)
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectCategory('New Arrivals')}
                className="px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                VIEW ALL NEW ARRIVALS
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {newArrivalGroups.slice(0, 8).map((gp) => {
                const images = extractProductImages(gp.image);
                const firstImg = images[0]
                  ? getImageUrl(images[0])
                  : '/images/logo.png';
                const totalStock = gp.items.reduce(
                  (acc, it) => acc + Number(it.stock || 0),
                  0
                );

                return (
                  <div
                    key={`${gp.name}_${gp.category}`}
                    onClick={() => onSelectProduct(gp)}
                    className="fk-product-card p-3.5 flex flex-col justify-between cursor-pointer"
                  >
                    <div>
                      <div className="w-full aspect-square bg-[#fafafa] rounded-sm overflow-hidden flex items-center justify-center mb-3">
                        <img
                          src={firstImg}
                          alt={gp.name}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={handleImgError}
                          className="w-full h-full object-cover transition-transform duration-200 hover:scale-105"
                        />
                      </div>

                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#878787] mb-1">
                        New Arrival · {gp.category || 'Boutique'}
                        {totalStock > 0 ? ' · In Stock' : ' · Out of Stock'}
                      </div>

                      <h3 className="text-[15px] font-semibold text-[#212121] leading-snug line-clamp-2 min-h-[2.5rem]">
                        {gp.name}
                      </h3>

                      <div className="mt-2 flex items-baseline flex-wrap gap-2 tabular-nums">
                        <span className="text-lg font-bold text-[#212121]">
                          ₹{gp.cost}
                        </span>
                        {gp.mrp > gp.cost && (
                          <span className="text-sm text-[#878787] line-through">
                            ₹{gp.mrp}
                          </span>
                        )}
                        {gp.discount > 0 && (
                          <span className="text-xs font-bold text-[#388E3C]">
                            {gp.discount}% off
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectProduct(gp);
                      }}
                      className="mt-3 w-full py-2 px-4 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] hover:text-[#2874F0] text-[#212121] font-semibold text-xs transition cursor-pointer whitespace-nowrap"
                    >
                      View Product
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      ) : (
        /* ==================== FILTERED COLLECTION / PRODUCT LISTING PAGE ==================== */
        <section className="fk-card p-4 md:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f0f2f5] pb-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-[#878787]">
                <button
                  type="button"
                  onClick={() => {
                    onClearSearch?.();
                    onSelectCategory('For You');
                  }}
                  className="inline-flex items-center gap-1 text-[#2874F0] font-semibold hover:underline cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Home
                </button>
                <span>/</span>
                <span className="text-[#212121] font-medium">
                  {getCatalogHeading()}
                </span>
              </div>
              <h2 className="text-lg md:text-xl font-bold text-[#212121]">
                {getCatalogHeading()}
              </h2>
              <p className="text-xs text-[#878787] tabular-nums">
                Showing {visibleProducts.length} of {filteredProducts.length}{' '}
                {filteredProducts.length === 1 ? 'item' : 'items'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs font-medium text-[#212121] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={inStockOnly}
                  onChange={(e) => setInStockOnly(e.target.checked)}
                  className="accent-[#2874F0] w-3.5 h-3.5 cursor-pointer"
                />
                In Stock Only
              </label>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort products"
                className="rounded-sm border border-[#e0e4ea] px-2.5 py-1.5 text-xs font-semibold bg-white text-[#212121] focus:outline-none focus:border-[#2874F0]"
              >
                <option value="newest">Newest First</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                <option value="discount_desc">Best Discount</option>
              </select>

              {selectedCategory !== 'All' && (
                <button
                  type="button"
                  onClick={() => {
                    onClearSearch?.();
                    onSelectCategory('All');
                  }}
                  className="px-4 py-1.5 rounded-sm bg-[#2874F0] text-white text-xs font-semibold hover:bg-[#1e60d5] transition cursor-pointer whitespace-nowrap"
                >
                  VIEW ALL
                </button>
              )}
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-base font-semibold text-[#212121]">
                No products found matching your selection.
              </p>
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setInStockOnly(false);
                    onClearSearch?.();
                    onSelectCategory('For You');
                  }}
                  className="px-4 py-2 rounded-sm bg-[#2874F0] text-white text-xs font-semibold cursor-pointer"
                >
                  Back to Home
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInStockOnly(false);
                    onClearSearch?.();
                    onSelectCategory('All');
                  }}
                  className="px-4 py-2 rounded-sm border border-[#e0e4ea] bg-white text-[#212121] text-xs font-semibold cursor-pointer"
                >
                  Show All Products
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5">
                {visibleProducts.map((gp) => {
                  const images = extractProductImages(gp.image);
                  const firstImg = images[0]
                    ? getImageUrl(images[0])
                    : '/images/logo.png';
                  const totalStock = gp.items.reduce(
                    (acc, it) => acc + Number(it.stock || 0),
                    0
                  );

                  return (
                    <div
                      key={`${gp.name}_${gp.category}`}
                      onClick={() => onSelectProduct(gp)}
                      className="fk-product-card p-3.5 flex flex-col justify-between cursor-pointer"
                    >
                      <div>
                        <div className="w-full aspect-square bg-[#fafafa] rounded-sm overflow-hidden flex items-center justify-center mb-3">
                          <img
                            src={firstImg}
                            alt={gp.name}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={handleImgError}
                            className="w-full h-full object-cover transition-transform duration-200 hover:scale-105"
                          />
                        </div>

                        <div className="text-[11px] font-medium uppercase tracking-wide text-[#878787] mb-1">
                          {gp.isNewArrival ? 'New Arrival · ' : ''}
                          {gp.category || 'Boutique'}
                          {totalStock > 0 ? ' · In Stock' : ' · Out of Stock'}
                        </div>

                        <h3 className="text-[15px] font-semibold text-[#212121] leading-snug line-clamp-2 min-h-[2.5rem]">
                          {gp.name}
                        </h3>

                        <div className="mt-2 flex items-baseline flex-wrap gap-2 tabular-nums">
                          <span className="text-lg font-bold text-[#212121]">
                            ₹{gp.cost}
                          </span>
                          {gp.mrp > gp.cost && (
                            <span className="text-sm text-[#878787] line-through">
                              ₹{gp.mrp}
                            </span>
                          )}
                          {gp.discount > 0 && (
                            <span className="text-xs font-bold text-[#388E3C]">
                              {gp.discount}% off
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectProduct(gp);
                        }}
                        className="mt-3 w-full py-2 px-4 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] hover:text-[#2874F0] text-[#212121] font-semibold text-xs transition cursor-pointer whitespace-nowrap"
                      >
                        View Product
                      </button>
                    </div>
                  );
                })}
              </div>

              {remainingCount > 0 && (
                <div className="pt-4 flex flex-wrap items-center justify-center gap-3 border-t border-[#f0f2f5]">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((c) => c + 48)}
                    className="px-6 py-2.5 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold shadow-sm transition cursor-pointer tabular-nums"
                  >
                    LOAD MORE PRODUCTS ({remainingCount} remaining)
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleCount(filteredProducts.length)}
                    className="px-5 py-2.5 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] text-[#212121] text-xs font-semibold transition cursor-pointer"
                  >
                    Show All ({filteredProducts.length})
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Outlet & How-to-Order Information Section (Flipkart-style structured footer strip) */}
      <section className="fk-card p-5 grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#878787]">
            How to Order
          </h3>
          <ol className="space-y-1 text-[#212121] text-xs leading-relaxed list-decimal list-inside">
            <li>Select Category &amp; search products</li>
            <li>Click View Product for details</li>
            <li>Select Color and Size variant</li>
            <li>Click Add to Bag or Buy Now</li>
            <li>Fill Delivery Address &amp; Place Order</li>
            <li>Send WhatsApp Order to Admin</li>
            <li>Track Order anytime via phone &amp; Order ID</li>
          </ol>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#878787]">
            Sajai Tomay Outlet
          </h3>
          <p className="text-xs text-[#212121] leading-relaxed flex items-start gap-2">
            <MapPin className="w-4 h-4 text-[#2874F0] shrink-0 mt-0.5" />
            <span>
              Kona Tentultala Before Peyara Bagan Near Sagar Toto Garrage, Howrah - 711114
            </span>
          </p>
          <p className="text-xs text-[#212121] flex items-center gap-2">
            <Clock className="w-4 h-4 text-[#2874F0] shrink-0" />
            <span>11 PM – 9.30 PM</span>
          </p>
          <p className="text-xs text-[#212121] flex items-center gap-2 tabular-nums">
            <Phone className="w-4 h-4 text-[#2874F0] shrink-0" />
            <span>9007893365</span>
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#878787]">
            Visit &amp; Follow Us
          </h3>
          <div className="flex flex-wrap gap-2">
            <a
              href="https://maps.app.goo.gl/v7CaAHtskZJSi6F57"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 rounded-sm bg-[#2874F0] text-white text-xs font-semibold hover:bg-[#1e60d5] transition whitespace-nowrap"
            >
              Visit Outlet
            </a>
            <a
              href="https://www.facebook.com/share/1BdcYLD7WN/"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 rounded-sm bg-[#1877F2] text-white text-xs font-semibold hover:opacity-90 transition whitespace-nowrap"
            >
              Facebook
            </a>
            <a
              href="https://www.instagram.com/sajai_tomay?igsh=dTh5YW5ybmhpYzNl"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 rounded-sm bg-[#E1306C] text-white text-xs font-semibold hover:opacity-90 transition whitespace-nowrap"
            >
              Instagram
            </a>
            <a
              href="https://youtube.com/@sajaitomay?si=sfkLAD0TR32ebOZN"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 rounded-sm bg-[#FF0000] text-white text-xs font-semibold hover:opacity-90 transition whitespace-nowrap"
            >
              YouTube
            </a>
          </div>
          <p className="text-[11px] text-[#878787]">
            Prepaid orders only (Google Pay, PhonePe, Paytm &amp; Bank Transfer) · Worldwide shipping available.
          </p>
        </div>
      </section>
    </div>
  );
};
