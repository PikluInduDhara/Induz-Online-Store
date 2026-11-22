import bannerModelFestiveImg from '../assets/images/banner_model_festive_1795346051005.jpg';
import bannerModelJewelleryImg from '../assets/images/banner_model_jewellery_1795346052290.jpg';
import bannerModelSareeImg from '../assets/images/banner_model_saree_1795346051206.jpg';
import bannerModelDressImg from '../assets/images/banner_model_dress_1795346051601.jpg';
import bannerModelBridalImg from '../assets/images/banner_model_bridal_1795346051787.jpg';
import type { CampaignSettings, Product } from '../types';

export const CATEGORY_SHOWCASE_BANNERS = {
  jewellery: bannerModelJewelleryImg,
  saree: bannerModelSareeImg,
  dress: bannerModelDressImg,
} as const;

export const LEGACY_BANNER_UPGRADES: Record<
  string,
  {
    image: string;
    kicker: string;
    headline: string;
    subtitle: string;
    ctaLabel: string;
    targetCategory: string;
  }
> = {
  '/images/banner1.png': {
    image: bannerModelBridalImg,
    kicker: 'Signature Heritage Showcase',
    headline: 'Regal Silks & Temple Jewellery',
    subtitle: 'Handpicked bridal & celebration weaves direct from our Howrah boutique',
    ctaLabel: 'Explore New Arrivals',
    targetCategory: 'New Arrivals',
  },
  '/images/banner2.png': {
    image: bannerModelFestiveImg,
    kicker: 'Sajai Tomay Festive Deals',
    headline: 'Handwoven Silk Sarees & Gold-Toned Sets',
    subtitle: 'Curated celebration ensembles with transparent boutique savings',
    ctaLabel: 'Shop Offers',
    targetCategory: 'Deals',
  },
  '/images/banner3.png': {
    image: bannerModelDressImg,
    kicker: 'Contemporary Ethnic Edit',
    headline: "Women's Stylish Ethnic Dresses",
    subtitle: 'Graceful embroidered kurtis, festive gowns & effortless silhouettes',
    ctaLabel: 'Shop Dresses',
    targetCategory: 'Dress Women',
  },
};

export interface DailyTaglineInfo {
  tagline: string;
  nextTagline: string;
  dateLabel: string;
  index: number;
}

export const DAILY_BOUTIQUE_TAGLINES: string[] = [
  'Grace Woven in Every Thread — Styled Fresh for Today',
  'Celebrate Tradition, Celebrate You — Curated Daily',
  'Timeless Bengal Weaves & Handcrafted Sparkle',
  'Where Heritage Silks Meet Modern Everyday Elegance',
  'Draped in Craftsmanship, Priced with Boutique Honesty',
  'Festive Glow & Handpicked Classics Direct from Howrah',
  'Elevate Today’s Look with Artisanal Sarees & Kundan',
  'Made to Shine Through Every Moment & Celebration',
  'Handloom Stories, Luminous Jewellery, Effortless Style',
  'Discover Fresh Boutique Drops Crafted for Grace',
  'From Morning Gatherings to Evening Festivities in Style',
  'Rich Borders, Delicate Pearls & Honest Storefront Rates',
  'Sajai Tomay Signature Weaves — Pure Joy in Every Drape',
  'Classic Silhouettes & Festive Motifs Curated with Love',
  'Real Studio Quality, Boutique Care & Transparent Offers',
  'Adorn Yourself in Handpicked Silks & Heritage Accents',
  'Wear Your Story with Bengal Craft & Timeless Charm',
  'Refined Ethnicwear & Jewellery Worth Treasuring',
  'Festive Colours, Soft Silks & Handcrafted Detailing',
  'Fresh Arrivals & Celebration Favourites Every Single Day',
  'Your Destination for Authentic Sarees, Dresses & Jewellery',
];

/**
 * Automatically rotates daily at midnight using local calendar date so
 * customers see a fresh boutique tagline every day without manual updates.
 */
export function getDailyBoutiqueTagline(date = new Date()): DailyTaglineInfo {
  const localMidnightUtc = Date.UTC(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  );
  const daysSinceEpoch = Math.floor(localMidnightUtc / 86_400_000);
  const total = DAILY_BOUTIQUE_TAGLINES.length;
  const idx = ((daysSinceEpoch % total) + total) % total;
  const nextIdx = (idx + 1) % total;
  const dateLabel = date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });

  return {
    tagline: DAILY_BOUTIQUE_TAGLINES[idx],
    nextTagline: DAILY_BOUTIQUE_TAGLINES[nextIdx],
    dateLabel,
    index: idx + 1,
  };
}

export interface FestiveTheme {
  id: string;
  name: string;
  headline: string;
  subtitle: string;
  dateWindowLabel: string;
  bannerImage: string;
  accentHex: string;
  targetCategory: string;
}

export const FESTIVE_CALENDAR: FestiveTheme[] = [
  {
    id: 'saraswati_puja',
    name: 'Saraswati Puja & Basant Edit',
    headline: 'Basant & Saraswati Puja Collection',
    subtitle: 'Handpicked yellow, red & classic handloom sarees with artisanal jewellery',
    dateWindowLabel: 'Jan 20 – Feb 10',
    bannerImage: bannerModelSareeImg,
    accentHex: '#b45309',
    targetCategory: 'Saree',
  },
  {
    id: 'holi',
    name: 'Dol & Holi Colour Festival',
    headline: 'Dol Purnima & Holi Festive Edit',
    subtitle: 'Vibrant ethnic dresses, lightweight sarees & statement earrings',
    dateWindowLabel: 'Feb 25 – Mar 20',
    bannerImage: bannerModelDressImg,
    accentHex: '#be185d',
    targetCategory: 'Dress Women',
  },
  {
    id: 'poila_boishakh',
    name: 'Poila Boishakh Noboborsho',
    headline: 'Subho Noboborsho Special Showcase',
    subtitle: 'Traditional Bengal cotton & silk sarees crafted for the New Year',
    dateWindowLabel: 'Apr 5 – Apr 22',
    bannerImage: bannerModelSareeImg,
    accentHex: '#b91c1c',
    targetCategory: 'Saree',
  },
  {
    id: 'summer_wedding',
    name: 'Summer Bridal & Ethnic Edit',
    headline: 'Summer Wedding & Gift Collection',
    subtitle: 'Breathable weaves, pearl chokers & festive occasionwear',
    dateWindowLabel: 'Apr 23 – Jun 15',
    bannerImage: bannerModelBridalImg,
    accentHex: '#9f1239',
    targetCategory: 'Jewellery',
  },
  {
    id: 'rakhi',
    name: 'Rakhi & Monsoon Celebrations',
    headline: 'Rakhi Gifting & Boutique Edit',
    subtitle: 'Thoughtful jewellery sets & stylish women’s dresses ready to gift',
    dateWindowLabel: 'Aug 1 – Aug 31',
    bannerImage: bannerModelDressImg,
    accentHex: '#6d28d9',
    targetCategory: 'Dress Women',
  },
  {
    id: 'puja',
    name: 'Durga Puja Sharadotsav',
    headline: 'Sharadotsav Festive Showcase',
    subtitle: 'Festive silk sarees, kundan earrings & Pujo celebration exclusives',
    dateWindowLabel: 'Sep 15 – Oct 24',
    bannerImage: bannerModelSareeImg,
    accentHex: '#b91c1c',
    targetCategory: 'Saree',
  },
  {
    id: 'diwali',
    name: 'Kali Puja & Diwali Sparkle',
    headline: 'Diwali & Kali Puja Lights Edit',
    subtitle: 'Brocade weaves & pearl-gold jewellery curated for evening celebrations',
    dateWindowLabel: 'Oct 25 – Nov 15',
    bannerImage: bannerModelJewelleryImg,
    accentHex: '#047857',
    targetCategory: 'Jewellery',
  },
  {
    id: 'wedding_festive',
    name: 'Wedding & Festive Silk Edit',
    headline: 'Wedding & Festive Silk Showcase',
    subtitle: 'Bridal sarees, embroidered dresses & heritage jewellery collections',
    dateWindowLabel: 'Nov 16 – Dec 20',
    bannerImage: bannerModelFestiveImg,
    accentHex: '#9f1239',
    targetCategory: 'Saree',
  },
  {
    id: 'winter_newyear',
    name: 'Winter & New Year Celebration',
    headline: 'Winter Festive & Year-End Edit',
    subtitle: 'Rich festive drapes & party-ready jewellery sets at boutique prices',
    dateWindowLabel: 'Dec 21 – Jan 19',
    bannerImage: bannerModelBridalImg,
    accentHex: '#1d4ed8',
    targetCategory: 'Dress Women',
  },
  {
    id: 'all_season',
    name: 'Sajai Tomay Signature Edit',
    headline: 'Handcrafted Sarees, Dresses & Jewellery',
    subtitle: 'Explore fresh boutique drops directly from our Howrah outlet',
    dateWindowLabel: 'All Season',
    bannerImage: bannerModelFestiveImg,
    accentHex: '#2874F0',
    targetCategory: 'New Arrivals',
  },
];

export const DEFAULT_CAMPAIGN_SETTINGS: CampaignSettings = {
  mode: 'auto',
  selectedFestiveId: 'wedding_festive',
  autoUpgradeBanner: true,
  extraDiscountPercent: 0,
  extraDiscountCategory: 'All',
  customHeadline: '',
  customSubtitle: '',
};

/**
 * Automatically detects the current festive season based on calendar month/day.
 */
export function detectFestiveSeasonForDate(date = new Date()): FestiveTheme {
  const m = date.getMonth() + 1; // 1..12
  const d = date.getDate(); // 1..31
  const mmdd = m * 100 + d;

  if (mmdd >= 120 && mmdd <= 210) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'saraswati_puja')!;
  }
  if (mmdd >= 225 && mmdd <= 320) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'holi')!;
  }
  if (mmdd >= 405 && mmdd <= 422) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'poila_boishakh')!;
  }
  if (mmdd >= 423 && mmdd <= 615) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'summer_wedding')!;
  }
  if (mmdd >= 801 && mmdd <= 831) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'rakhi')!;
  }
  if (mmdd >= 915 && mmdd <= 1024) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'puja')!;
  }
  if (mmdd >= 1025 && mmdd <= 1115) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'diwali')!;
  }
  if (mmdd >= 1116 && mmdd <= 1220) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'wedding_festive')!;
  }
  if (mmdd >= 1221 || mmdd <= 119) {
    return FESTIVE_CALENDAR.find((t) => t.id === 'winter_newyear')!;
  }
  return FESTIVE_CALENDAR.find((t) => t.id === 'all_season')!;
}

export function resolveActiveFestiveTheme(
  campaign?: CampaignSettings | null,
  date = new Date()
): FestiveTheme | null {
  const cfg = campaign || DEFAULT_CAMPAIGN_SETTINGS;
  if (cfg.mode === 'off') return null;

  if (cfg.mode === 'manual' && cfg.selectedFestiveId) {
    return (
      FESTIVE_CALENDAR.find((t) => t.id === cfg.selectedFestiveId) ||
      detectFestiveSeasonForDate(date)
    );
  }
  return detectFestiveSeasonForDate(date);
}

/**
 * Computes real pricing & discount strictly from catalog MRP / Selling Price
 * plus any active Admin-configured Festive Extra Discount.
 */
export function getEffectivePricing(
  product: Product,
  campaign?: CampaignSettings | null
): {
  basePrice: number;
  mrp: number;
  finalPrice: number;
  extraAppliedPercent: number;
  totalDiscountPercent: number;
} {
  const basePrice = Math.max(0, Math.round(Number(product.sellingPrice) || 0));
  const mrp = Math.max(basePrice, Math.round(Number(product.mrp) || basePrice));

  let extraAppliedPercent = 0;
  if (
    campaign &&
    campaign.mode !== 'off' &&
    campaign.extraDiscountPercent > 0
  ) {
    const target = String(campaign.extraDiscountCategory || 'All').trim();
    const matchesTarget =
      target === 'All' ||
      (target === 'New Arrivals' && Boolean(product.isNewArrival)) ||
      String(product.category || '').trim().toLowerCase() === target.toLowerCase();

    if (matchesTarget) {
      extraAppliedPercent = Math.min(
        50,
        Math.max(0, Math.round(Number(campaign.extraDiscountPercent) || 0))
      );
    }
  }

  const finalPrice =
    extraAppliedPercent > 0
      ? Math.max(1, Math.round(basePrice * (1 - extraAppliedPercent / 100)))
      : basePrice;

  const totalDiscountPercent =
    mrp > finalPrice ? Math.round(((mrp - finalPrice) / mrp) * 100) : 0;

  return {
    basePrice,
    mrp,
    finalPrice,
    extraAppliedPercent,
    totalDiscountPercent,
  };
}
