import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  CameraOff,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  RefreshCw,
  Share2,
  Smartphone,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  Banner,
  CampaignMode,
  CampaignSettings,
  CategoryDiscountRule,
  LastPosInvoice,
  Order,
  OrderStatus,
  PosCartItem,
  PosSale,
  Product,
  Review,
} from '../types';
import { extractProductImages, getImageUrl } from '../utils/media';
import { downloadPosInvoice } from '../utils/invoicePdf';
import {
  decodeQrFromImageFile,
  decodeQrFromVideoElement,
} from '../utils/qrDecoder';
import {
  getAccessToken,
  getCurrentGoogleUser,
  googleSignIn,
  initAuth,
  isAdminUser,
} from '../utils/googleAuth';
import {
  addProductInFirestore,
  applyCategoryDiscountsInFirestore,
  createPosInvoiceInFirestore,
  deleteProductInFirestore,
  ensureFirestoreSeededFromServer,
  saveCampaignSettingsInFirestore,
  subscribeAdminCollections,
  syncCountersMinOrderIdInFirestore,
  syncStoreSnapshotToFirestore,
  toggleProductNewArrivalInFirestore,
  updateOrderInFirestore,
  updateProductStockInFirestore,
} from '../utils/firebaseStore';
import {
  FESTIVE_CALENDAR,
  detectFestiveSeasonForDate,
  getDailyBoutiqueTagline,
  getEffectivePricing,
  resolveActiveFestiveTheme,
} from '../utils/festiveEngine';
import { GoogleSheetsSync } from './GoogleSheetsSync';

export type AdminTab =
  | 'dashboard'
  | 'products'
  | 'pos'
  | 'orders'
  | 'festive'
  | 'import'
  | 'playstore';

interface AdminPanelProps {
  activeTab: AdminTab;
  onChangeTab: (tab: AdminTab) => void;
  products: Product[];
  banners: Banner[];
  campaign: CampaignSettings;
  onUpdateCampaign: (next: CampaignSettings) => void;
  firestoreReady: boolean;
  onRefreshStore: () => Promise<void>;
}

const ACCEPTED_STATUSES: OrderStatus[] = [
  'Accepted',
  'Packed',
  'Shipped',
  'Delivered',
];

function extractPosCode(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const code = parsed.searchParams.get('code');
    if (code) return code.trim().toUpperCase();
  } catch {
    // Not a full URL
  }
  const match = trimmed.match(/[?&]code=([^&#\s]+)/i);
  if (match && match[1]) {
    return decodeURIComponent(match[1]).trim().toUpperCase();
  }
  return trimmed.toUpperCase();
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  activeTab,
  onChangeTab,
  products,
  banners: _banners,
  campaign,
  onUpdateCampaign,
  firestoreReady,
  onRefreshStore,
}) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [posSales, setPosSales] = useState<PosSale[]>([]);
  const [googleUser, setGoogleUser] = useState<User | null>(() =>
    getCurrentGoogleUser()
  );
  const [hasSheetToken, setHasSheetToken] = useState(false);
  const [googleSigningIn, setGoogleSigningIn] = useState(false);
  const [cloudStatusMsg, setCloudStatusMsg] = useState('');
  const seedAttemptedRef = useRef(false);
  const isFirestoreAdmin = isAdminUser(googleUser);

  // Festive & Offer Campaign draft state
  const [campaignDraft, setCampaignDraft] = useState<CampaignSettings>(campaign);
  const [campaignSaving, setCampaignSaving] = useState(false);
  const [campaignSaveMsg, setCampaignSaveMsg] = useState('');

  // Category-wise Base Discount Rates (Jewellery 40%, Saree 30%, Dress Women 25%)
  const [jewelleryDiscPct, setJewelleryDiscPct] = useState(40);
  const [sareeDiscPct, setSareeDiscPct] = useState(30);
  const [dressDiscPct, setDressDiscPct] = useState(25);
  const [catRateBusy, setCatRateBusy] = useState(false);
  const [catRateMsg, setCatRateMsg] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [confirmSheetPriceModal, setConfirmSheetPriceModal] = useState(false);
  const [copiedStoreUrl, setCopiedStoreUrl] = useState(false);

  const customerStoreUrl =
    typeof window !== 'undefined'
      ? window.location.origin.includes('ais-dev-')
        ? window.location.origin.replace('ais-dev-', 'ais-pre-')
        : window.location.origin
      : '';

  useEffect(() => {
    setCampaignDraft(campaign);
  }, [campaign]);

  // Add Product form state
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newMrp, setNewMrp] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newStock, setNewStock] = useState(0);
  const [newCategory, setNewCategory] = useState('');
  const [newSize, setNewSize] = useState('NA');
  const [newColor, setNewColor] = useState('');
  const [newVideo, setNewVideo] = useState('');
  const [uploadedImages, setUploadedImages] = useState<string[]>([]);
  const [productMsg, setProductMsg] = useState('');

  // Editable stock values per product ID
  const [stockDrafts, setStockDrafts] = useState<Record<number, number>>({});
  const [inventoryQuery, setInventoryQuery] = useState('');
  const [inventoryPage, setInventoryPage] = useState(1);

  // POS Billing state
  const [posCart, setPosCart] = useState<PosCartItem[]>([]);
  const [posScanInput, setPosScanInput] = useState('');
  const [posScanMsg, setPosScanMsg] = useState('');
  const [posCustomer, setPosCustomer] = useState('');
  const [posPhone, setPosPhone] = useState('');
  const [posPayment, setPosPayment] = useState('Cash');
  const [lastPosInvoice, setLastPosInvoice] = useState<LastPosInvoice | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Orders editing & filtering state
  const [ordersQuery, setOrdersQuery] = useState('');
  const [ordersStatusFilter, setOrdersStatusFilter] = useState<string>('All');
  const [ordersSourceFilter, setOrdersSourceFilter] = useState<string>('All');
  const [ordersPage, setOrdersPage] = useState(1);
  const [orderEdits, setOrderEdits] = useState<
    Record<
      number,
      {
        payment: 'Yes' | 'No';
        paymentRef: string;
        deliveryRef: string;
        status: OrderStatus;
      }
    >
  >({});
  const [savedOrderWa, setSavedOrderWa] = useState<
    Record<number, { link: string; msg: string }>
  >({});

  // CSV Import & Sheets status state
  const [importMode, setImportMode] = useState<'replace' | 'merge'>('replace');
  const [importBusy, setImportBusy] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [sheetsMeta, setSheetsMeta] = useState<{
    spreadsheetTitle: string;
    spreadsheetId: string;
    lastSyncedAt?: string;
    webhookUrl?: string;
    autoSyncEnabled?: boolean;
    tabs?: {
      products: string;
      orders: string;
      reviews: string;
      posSales: string;
      banners: string;
    };
    dirtyCounts: {
      products: number;
      orders: number;
      reviews: number;
      posSales: number;
    };
  } | null>(null);
  const [sheetSyncBusy, setSheetSyncBusy] = useState(false);
  const [confirmHeaderSyncOpen, setConfirmHeaderSyncOpen] = useState(false);
  const [sheetSyncBannerMsg, setSheetSyncBannerMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const syncLockRef = useRef(false);
  const lastMergedSigRef = useRef('');

  // Android / Google Play Store TWA configuration state
  const [androidPkg, setAndroidPkg] = useState('com.sajaitomay.store');
  const [androidShaText, setAndroidShaText] = useState('');
  const [androidSaving, setAndroidSaving] = useState(false);
  const [androidSaveMsg, setAndroidSaveMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  useEffect(() => {
    fetch('/api/android/assetlinks-config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data === 'object') {
          if (data.packageName) setAndroidPkg(String(data.packageName));
          if (Array.isArray(data.sha256Fingerprints)) {
            setAndroidShaText(data.sha256Fingerprints.join('\n'));
          }
        }
      })
      .catch(() => {
        // Ignore initial load error
      });
  }, []);

  const syncOrderEditsFromList = (ordersData: Order[]) => {
    setOrderEdits((prev) => {
      const draftMap: Record<
        number,
        {
          payment: 'Yes' | 'No';
          paymentRef: string;
          deliveryRef: string;
          status: OrderStatus;
        }
      > = {};
      for (const o of ordersData) {
        draftMap[o.rowId] = prev[o.rowId] || {
          payment: o.payment,
          paymentRef: o.paymentRef,
          deliveryRef: o.deliveryRef,
          status: o.status,
        };
      }
      return draftMap;
    });
  };

  const loadAdminData = async () => {
    const [ordersRes, reviewsRes, posRes, sheetsRes] = await Promise.all([
      fetch('/api/orders'),
      fetch('/api/reviews'),
      fetch('/api/pos/sales'),
      fetch('/api/sheets/config'),
    ]);
    if (sheetsRes.ok) {
      const sData = await sheetsRes.json();
      setSheetsMeta(sData);
    }
    if (isFirestoreAdmin) return;

    const ordersData: Order[] = ordersRes.ok ? await ordersRes.json() : [];
    const reviewsData: Review[] = reviewsRes.ok ? await reviewsRes.json() : [];
    const posData: PosSale[] = posRes.ok ? await posRes.json() : [];
    const safeOrders = Array.isArray(ordersData) ? ordersData : [];
    setOrders(safeOrders);
    setReviews(Array.isArray(reviewsData) ? reviewsData : []);
    setPosSales(Array.isArray(posData) ? posData : []);
    syncOrderEditsFromList(safeOrders);
  };

  useEffect(() => {
    const unsub = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setHasSheetToken(Boolean(token));
      },
      () => {
        setGoogleUser(null);
        setHasSheetToken(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    loadAdminData();
  }, [activeTab, isFirestoreAdmin]);

  const latestSyncCtxRef = useRef({
    orders,
    products,
    sheetsMeta,
    isFirestoreAdmin,
    onRefreshStore,
  });
  latestSyncCtxRef.current = {
    orders,
    products,
    sheetsMeta,
    isFirestoreAdmin,
    onRefreshStore,
  };

  const executeGlobalSheetMerge = useCallback(async (silent: boolean) => {
    if (syncLockRef.current) return;
    const ctx = latestSyncCtxRef.current;
    const spreadsheetId = ctx.sheetsMeta?.spreadsheetId?.trim();
    if (!spreadsheetId) {
      if (!silent) {
        onChangeTab('import');
      }
      return;
    }

    const token = await getAccessToken();
    if (!token) {
      setHasSheetToken(false);
      if (!silent) {
        setSheetSyncBannerMsg({
          ok: false,
          text: 'Please click "Authorize & Sync to Excel" to connect Google Sheets for this session.',
        });
      }
      return;
    }
    setHasSheetToken(true);
    syncLockRef.current = true;
    if (!silent) {
      setSheetSyncBusy(true);
      setSheetSyncBannerMsg(null);
    }

    try {
      const resp = await fetch('/api/sheets/sync-bidirectional', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          spreadsheetId,
          tabs: ctx.sheetsMeta?.tabs,
          orders: ctx.orders,
          products: ctx.products,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 401) setHasSheetToken(false);
        if (!silent) {
          setSheetSyncBannerMsg({
            ok: false,
            text: data.error || 'Could not merge with Google Sheet.',
          });
        }
        return;
      }

      if (data.lastSyncedAt) {
        setSheetsMeta((prev) =>
          prev
            ? {
                ...prev,
                lastSyncedAt: data.lastSyncedAt,
                dirtyCounts: { ...prev.dirtyCounts, orders: 0, products: 0 },
              }
            : prev
        );
      }

      const snapProds: Product[] = Array.isArray(data.snapshot?.products)
        ? data.snapshot.products
        : [];
      const curProdMap = new Map<string, number>(
        ctx.products.map((p) => [p.productCode.trim().toUpperCase(), p.stock])
      );
      const hasStockOrCatalogDiff =
        snapProds.length !== ctx.products.length ||
        snapProds.some(
          (sp) => curProdMap.get(sp.productCode.trim().toUpperCase()) !== sp.stock
        );

      if (data.snapshot && ctx.isFirestoreAdmin) {
        if (
          Number(data.importedFromSheetOrders || 0) > 0 ||
          Number(data.pushedToSheetOrders || 0) > 0 ||
          hasStockOrCatalogDiff
        ) {
          await syncStoreSnapshotToFirestore({
            products: snapProds,
            orders: data.snapshot.orders,
            reviews: data.snapshot.reviews,
            posSales: data.snapshot.posSales,
            banners: data.snapshot.banners,
            existingProducts: ctx.products,
          });
        }
        if (Number(data.maxOrderId) > 0) {
          await syncCountersMinOrderIdInFirestore(Number(data.maxOrderId));
        }
      }

      if (Number(data.importedFromSheetOrders || 0) > 0 || hasStockOrCatalogDiff) {
        await ctx.onRefreshStore();
      }

      lastMergedSigRef.current = `${ctx.orders.length}:${ctx.orders
        .slice(0, 15)
        .map((o) => `${o.id}-${o.rowId}-${o.status}-${o.payment}`)
        .join(',')}|${ctx.products
        .map((p) => `${p.productCode}:${p.stock}`)
        .join(',')}`;

      if (!silent) {
        setSheetSyncBannerMsg({
          ok: true,
          text: `Synced with ${ctx.sheetsMeta?.spreadsheetTitle || 'SajaiTomayDB'} (${data.mergedOrdersCount} orders aligned · ${data.syncedStockCount || 0} stock/price updates · Next Order ID #${Number(data.maxOrderId || 0) + 1}).`,
        });
      }
    } catch (err) {
      if (!silent) {
        setSheetSyncBannerMsg({
          ok: false,
          text: err instanceof Error ? err.message : 'Google Sheet sync failed.',
        });
      }
    } finally {
      syncLockRef.current = false;
      if (!silent) setSheetSyncBusy(false);
    }
  }, [onChangeTab]);

  // Global auto-merge across ALL Admin tabs whenever opted-in & OAuth token active
  useEffect(() => {
    if (!sheetsMeta?.autoSyncEnabled || !hasSheetToken || !sheetsMeta?.spreadsheetId) {
      return;
    }
    const timer = setInterval(() => {
      executeGlobalSheetMerge(true);
    }, 25000);
    return () => clearInterval(timer);
  }, [
    sheetsMeta?.autoSyncEnabled,
    sheetsMeta?.spreadsheetId,
    hasSheetToken,
    executeGlobalSheetMerge,
  ]);

  // Immediate debounced sync when new orders or stock changes occur while Auto-Merge is active
  useEffect(() => {
    if (!sheetsMeta?.autoSyncEnabled || !hasSheetToken || !sheetsMeta?.spreadsheetId) {
      return;
    }
    const sig = `${orders.length}:${orders
      .slice(0, 15)
      .map((o) => `${o.id}-${o.rowId}-${o.status}-${o.payment}`)
      .join(',')}|${products.map((p) => `${p.productCode}:${p.stock}`).join(',')}`;
    if (!lastMergedSigRef.current) {
      lastMergedSigRef.current = sig;
      return;
    }
    if (sig === lastMergedSigRef.current) return;
    const t = setTimeout(() => {
      executeGlobalSheetMerge(true);
    }, 1500);
    return () => clearTimeout(t);
  }, [
    orders,
    products,
    sheetsMeta?.autoSyncEnabled,
    sheetsMeta?.spreadsheetId,
    hasSheetToken,
    executeGlobalSheetMerge,
  ]);

  useEffect(() => {
    if (!isFirestoreAdmin) return;

    if (!seedAttemptedRef.current) {
      seedAttemptedRef.current = true;
      ensureFirestoreSeededFromServer()
        .then((res) => {
          if (res.seeded) {
            setCloudStatusMsg(
              `Real-time Cloud Database initialized with ${res.productsCount} products.`
            );
          }
        })
        .catch((err) => {
          setCloudStatusMsg(
            err instanceof Error ? err.message : 'Unable to seed Cloud Database.'
          );
        });
    }

    const unsub = subscribeAdminCollections({
      onOrders: (fsOrders) => {
        setOrders(fsOrders);
        syncOrderEditsFromList(fsOrders);
      },
      onReviews: (fsReviews) => {
        setReviews(fsReviews);
      },
      onPosSales: (fsPos) => {
        setPosSales(fsPos);
      },
    });
    return () => unsub();
  }, [isFirestoreAdmin]);

  const handleOwnerGoogleSignIn = async (openSyncPromptAfter = false) => {
    setGoogleSigningIn(true);
    setCloudStatusMsg('');
    setSheetSyncBannerMsg(null);
    try {
      const res = await googleSignIn();
      if (res) {
        setGoogleUser(res.user);
        setHasSheetToken(Boolean(res.accessToken));
        if (!isAdminUser(res.user)) {
          setCloudStatusMsg(
            `Signed in as ${res.user.email}. Owner admin sync requires the store owner Google account.`
          );
        } else if (openSyncPromptAfter && sheetsMeta?.spreadsheetId) {
          setConfirmHeaderSyncOpen(true);
        }
      }
    } catch (err) {
      setCloudStatusMsg(
        err instanceof Error ? err.message : 'Google Sign-In was cancelled.'
      );
    } finally {
      setGoogleSigningIn(false);
    }
  };

  useEffect(() => {
    const map: Record<number, number> = {};
    for (const p of products) {
      map[p.id] = p.stock;
    }
    setStockDrafts(map);
  }, [products]);

  // Stop live camera when leaving POS tab
  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (activeTab !== 'pos') {
      stopCamera();
    }
    return () => stopCamera();
  }, [activeTab]);

  // -------- DASHBOARD METRICS --------
  const totalOrders = orders.length;
  const pendingOrders = orders.filter((o) => o.status === 'Pending').length;
  const acceptedOrders = orders.filter((o) =>
    ACCEPTED_STATUSES.includes(o.status)
  ).length;
  const cancelledOrders = orders.filter((o) => o.status === 'Cancelled').length;
  const totalSales = orders
    .filter((o) => ACCEPTED_STATUSES.includes(o.status) && o.payment === 'Yes')
    .reduce((sum, o) => sum + Number(o.total || 0), 0);

  const categorySummary: Record<
    string,
    {
      totalOrders: number;
      pending: number;
      accepted: number;
      cancelled: number;
      sales: number;
    }
  > = {};

  for (const o of orders) {
    const matchedProd = products.find((p) => p.name === o.product);
    const cat = matchedProd?.category || 'Others';
    if (!categorySummary[cat]) {
      categorySummary[cat] = {
        totalOrders: 0,
        pending: 0,
        accepted: 0,
        cancelled: 0,
        sales: 0,
      };
    }
    categorySummary[cat].totalOrders += 1;
    if (o.status === 'Pending') categorySummary[cat].pending += 1;
    if (ACCEPTED_STATUSES.includes(o.status)) categorySummary[cat].accepted += 1;
    if (o.status === 'Cancelled') categorySummary[cat].cancelled += 1;
    if (ACCEPTED_STATUSES.includes(o.status) && o.payment === 'Yes') {
      categorySummary[cat].sales += Number(o.total || 0);
    }
  }

  const maxCategorySales = Math.max(
    1,
    ...Object.values(categorySummary).map((v) => v.sales)
  );

  // -------- PRODUCTS HANDLERS --------
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const encoded: string[] = [];
    for (const file of files) {
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.readAsDataURL(file);
      });
      if (dataUrl) encoded.push(dataUrl);
    }
    setUploadedImages(encoded);
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProductMsg('');
    if (!newName.trim() || !newPrice.trim()) {
      setProductMsg('Product Name and Selling Price are required.');
      return;
    }

    const imageField = uploadedImages.length
      ? uploadedImages.join('|||')
      : '/images/logo.png';

    const payload = {
      name: newName.trim(),
      productCode: newCode.trim(),
      mrp: Number(newMrp.trim() || newPrice.trim()) || 0,
      sellingPrice: Number(newPrice.trim()) || 0,
      size: newSize,
      stock: newStock,
      image: imageField,
      category: newCategory.trim() || 'Others',
      color: newColor.trim() || 'Default',
      video: newVideo.trim(),
    };

    try {
      if (isFirestoreAdmin) {
        await addProductInFirestore(payload);
      } else {
        const resp = await fetch('/api/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!resp.ok) throw new Error('Failed adding product.');
        await onRefreshStore();
        await loadAdminData();
      }
      setNewName('');
      setNewCode('');
      setNewMrp('');
      setNewPrice('');
      setNewStock(0);
      setNewCategory('');
      setNewSize('NA');
      setNewColor('');
      setNewVideo('');
      setUploadedImages([]);
      setProductMsg('Product Added & marked as New Arrival');
    } catch (err) {
      setProductMsg(err instanceof Error ? err.message : 'Failed to add product.');
    }
  };

  const handleUpdateStock = async (p: Product) => {
    const nextStock = stockDrafts[p.id] ?? p.stock;
    if (isFirestoreAdmin) {
      await updateProductStockInFirestore(p.productCode, nextStock);
      fetch(`/api/products/${p.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock: nextStock }),
      }).catch(() => {});
      return;
    }
    await fetch(`/api/products/${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stock: nextStock }),
    });
    await onRefreshStore();
    await loadAdminData();
  };

  const handleToggleNewArrival = async (p: Product) => {
    if (!isFirestoreAdmin) return;
    await toggleProductNewArrivalInFirestore(p.productCode, !p.isNewArrival);
  };

  const handleDeleteProduct = async (p: Product) => {
    if (isFirestoreAdmin) {
      await deleteProductInFirestore(p.productCode);
      return;
    }
    await fetch(`/api/products/${p.id}`, { method: 'DELETE' });
    await onRefreshStore();
    await loadAdminData();
  };

  // -------- POS HANDLERS --------
  const addPosProduct = (rawCode: string) => {
    setPosScanMsg('');
    const code = extractPosCode(rawCode);
    if (!code) {
      setPosScanMsg('Please scan a Product QR or enter a Product Code.');
      return false;
    }

    const matched = products.find(
      (p) => p.productCode.trim().toUpperCase() === code
    );
    if (!matched) {
      setPosScanMsg(`Product Code ${code} was not found in the products list.`);
      return false;
    }
    if (matched.stock <= 0) {
      setPosScanMsg('This product is out of stock.');
      return false;
    }

    setPosCart((prev) => {
      const idx = prev.findIndex((i) => i.code === code);
      if (idx !== -1) {
        const existing = prev[idx];
        if (existing.qty >= matched.stock) {
          setPosScanMsg('Maximum available stock already added.');
          return prev;
        }
        const nextQty = existing.qty + 1;
        const copy = [...prev];
        copy[idx] = {
          ...existing,
          qty: nextQty,
          total: nextQty * existing.unitPrice,
        };
        return copy;
      }

      const unitPrice = Math.round(Number(matched.sellingPrice) || 0);
      return [
        ...prev,
        {
          code,
          product: matched,
          qty: 1,
          unitPrice,
          stock: matched.stock,
          total: unitPrice,
        },
      ];
    });
    setPosScanInput('');
    setPosScanMsg(`Added ${matched.name} (${code}) to bill.`);
    return true;
  };

  const handlePosImageQrScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPosScanMsg('Scanning QR from photo...');
    try {
      const decoded = await decodeQrFromImageFile(file);
      if (decoded) {
        addPosProduct(decoded);
      } else {
        setPosScanMsg(
          'QR not detected. Move slightly closer, keep the full QR visible with white margin, or enter Product Code manually.'
        );
      }
    } catch {
      setPosScanMsg('Unable to decode QR image. Use manual Product Code entry.');
    } finally {
      e.target.value = '';
    }
  };

  const startLiveCamera = async () => {
    setPosScanMsg('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setPosScanMsg('Live camera is unavailable here. Use photo capture or manual code entry.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setPosScanMsg('Camera permission denied or unavailable. Use photo capture or manual code entry.');
    }
  };

  // Continuous frame scan while live camera is open
  useEffect(() => {
    if (!cameraActive) return;
    const timer = setInterval(() => {
      if (!videoRef.current) return;
      const decoded = decodeQrFromVideoElement(videoRef.current);
      if (decoded) {
        const added = addPosProduct(decoded);
        if (added) {
          stopCamera();
        }
      }
    }, 220);
    return () => clearInterval(timer);
  }, [cameraActive, products]);

  const posGrandTotal = posCart.reduce((s, item) => s + item.total, 0);

  const handleCreatePosInvoice = async () => {
    setPosScanMsg('');
    if (posCart.length === 0) {
      setPosScanMsg('Bill is empty.');
      return;
    }

    try {
      if (isFirestoreAdmin) {
        const snapshotItems = posCart.map((i) => ({
          code: i.code,
          qty: i.qty,
          unitPrice: i.unitPrice,
        }));
        const invoice = await createPosInvoiceInFirestore({
          items: posCart,
          customer: posCustomer,
          phone: posPhone,
          payment: posPayment,
        });
        setLastPosInvoice(invoice);
        setPosCart([]);
        setPosCustomer('');
        setPosPhone('');
        // Also forward walk-in invoice to server & 24/7 Google Sheet Bridge
        fetch('/api/pos/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer: invoice.customer,
            phone: invoice.phone,
            payment: invoice.payment,
            forcedBillId: invoice.billId,
            forcedOrderId: invoice.orderId,
            skipStockCheck: true,
            items: snapshotItems,
          }),
        }).catch(() => {});
        return;
      }

      const resp = await fetch('/api/pos/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: posCustomer,
          phone: posPhone,
          payment: posPayment,
          items: posCart.map((i) => ({
            code: i.code,
            qty: i.qty,
            unitPrice: i.unitPrice,
          })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setPosScanMsg(data.error || 'Failed to create POS invoice.');
        return;
      }

      setLastPosInvoice(data);
      setPosCart([]);
      setPosCustomer('');
      setPosPhone('');
      await onRefreshStore();
      await loadAdminData();
    } catch (err) {
      setPosScanMsg(
        err instanceof Error ? err.message : 'Failed to create POS invoice.'
      );
    }
  };

  // -------- ORDER SAVE HANDLER --------
  const handleSaveOrder = async (o: Order) => {
    if (o.status === 'Cancelled') {
      return;
    }
    const edit = orderEdits[o.rowId];
    if (!edit) return;

    let savedOk = false;
    let bridgeSynced = false;

    if (isFirestoreAdmin) {
      await updateOrderInFirestore(o, edit, products);
      savedOk = true;
      try {
        const syncRes = await fetch('/api/orders/sync-status', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: o.id,
            rowId: o.rowId,
            product: o.product,
            size: o.size,
            color: o.color,
            quantity: o.quantity,
            customer: o.customer,
            phone: o.phone,
            orderDate: o.orderDate,
            total: o.total,
            payment: edit.payment,
            paymentRef: edit.paymentRef,
            deliveryRef: edit.deliveryRef,
            status: edit.status,
          }),
        });
        if (syncRes.ok) {
          const sData = (await syncRes.json()) as { bridgeSynced?: boolean };
          bridgeSynced = Boolean(sData.bridgeSynced);
        }
      } catch {
        // Non-fatal server sync fallback
      }
    } else {
      const resp = await fetch(`/api/orders/${o.rowId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(edit),
      });
      if (resp.ok) {
        savedOk = true;
        await onRefreshStore();
        await loadAdminData();
      }
    }

    if (savedOk) {
      const msg = `🌸 SAJAI TOMAY UPDATE 🌸

🆔 Order ID: ${o.id}

📦 Status: ${edit.status}

🚚 Tracking:
${edit.deliveryRef || 'Will be updated soon'}

❤️ Thank you for shopping with us`;
      const waLink = `https://wa.me/91${o.phone}?text=${encodeURIComponent(msg)}`;
      setSavedOrderWa((prev) => ({
        ...prev,
        [o.rowId]: {
          link: waLink,
          msg: bridgeSynced ? 'Saved & Sheet Synced' : 'Update Saved',
        },
      }));
    }
  };

  const totalDirty = sheetsMeta
    ? sheetsMeta.dirtyCounts.products +
      sheetsMeta.dirtyCounts.orders +
      sheetsMeta.dirtyCounts.reviews +
      sheetsMeta.dirtyCounts.posSales
    : 0;

  return (
    <div className="space-y-4">
      {/* Flipkart Seller Hub Horizontal Tab Bar */}
      <div className="fk-card px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="text-sm font-bold text-[#212121]">
            Seller Hub · Admin Panel
          </span>
          {isFirestoreAdmin && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#388E3C]">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Cloud DB Live
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 bg-[#f1f3f6] p-1 rounded-sm">
          {(
            [
              ['dashboard', '📊 Dashboard'],
              ['products', '📦 Products'],
              ['pos', '🧾 POS Billing'],
              ['orders', '🚚 Orders'],
              ['festive', '🎉 Festive & Offers'],
              [
                'import',
                !firestoreReady && totalDirty > 0
                  ? `🔗 Google Sheets (${totalDirty})`
                  : '🔗 Google Sheets',
              ],
              ['playstore', '📱 Play Store'],
            ] as Array<[AdminTab, string]>
          ).map(([tab, label]) => (
            <button
              key={tab}
              onClick={() => onChangeTab(tab)}
              className={`px-3.5 py-1.5 rounded-sm text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
                activeTab === tab
                  ? 'bg-[#2874F0] text-white shadow-sm'
                  : 'text-[#212121] hover:bg-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Persistent Google Sheet Sync Bar across Dashboard, Products, POS, Orders, & Festive */}
      {isFirestoreAdmin && activeTab !== 'import' && (
        <div
          className={`fk-card px-4 py-2.5 border flex flex-wrap items-center justify-between gap-3 ${
            sheetsMeta?.webhookUrl || (hasSheetToken && sheetsMeta?.spreadsheetId)
              ? 'border-[#c8e6c9] bg-[#f7fbf7]'
              : 'border-[#ffe0b2] bg-[#fffaf2]'
          }`}
        >
          <div className="text-xs text-[#212121] space-y-0.5">
            {!sheetsMeta?.spreadsheetId ? (
              <div>
                <strong>Google Sheet Not Linked:</strong> Connect your{' '}
                <strong>SajaiTomayDB</strong> sheet to sync orders &amp; live stock with Excel and Streamlit.
              </div>
            ) : !sheetsMeta.webhookUrl && !hasSheetToken ? (
              <div>
                <strong className="text-[#b45309]">
                  Excel Sync Paused after reload:
                </strong>{' '}
                New orders (e.g. from customers) are live in Cloud DB but need authorization or the 24/7 Bridge to write into{' '}
                <strong>{sheetsMeta.spreadsheetTitle || 'SajaiTomayDB'}</strong>.
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                <span className="font-bold text-[#2e7d32]">
                  {sheetsMeta.webhookUrl
                    ? '24/7 Google Sheet Bridge Active'
                    : sheetsMeta.autoSyncEnabled
                    ? 'Live Two-Way Auto-Merge Active'
                    : 'Google Sheets Session Authorized'}
                </span>
                <span className="text-[#878787]">
                  Sheet: <strong className="text-[#212121]">{sheetsMeta.spreadsheetTitle || 'SajaiTomayDB'}</strong>
                </span>
                {sheetsMeta.lastSyncedAt && (
                  <span className="text-[#878787]">
                    Last synced: <strong className="text-[#212121]">{sheetsMeta.lastSyncedAt}</strong>
                  </span>
                )}
              </div>
            )}
            {sheetSyncBannerMsg && (
              <div
                className={`text-[11px] font-semibold ${
                  sheetSyncBannerMsg.ok ? 'text-[#2e7d32]' : 'text-[#c62828]'
                }`}
              >
                {sheetSyncBannerMsg.text}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!sheetsMeta?.spreadsheetId ? (
              <button
                type="button"
                onClick={() => onChangeTab('import')}
                className="px-3.5 py-1.5 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold cursor-pointer"
              >
                Connect SajaiTomayDB
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={sheetSyncBusy || googleSigningIn}
                  onClick={() => {
                    if (hasSheetToken) {
                      setConfirmHeaderSyncOpen(true);
                    } else {
                      handleOwnerGoogleSignIn(true);
                    }
                  }}
                  className="px-3.5 py-1.5 rounded-sm bg-[#388E3C] hover:bg-[#2e7d32] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${sheetSyncBusy ? 'animate-spin' : ''}`} />
                  {sheetSyncBusy
                    ? 'Syncing Excel...'
                    : hasSheetToken
                    ? 'Sync Orders & Stock → Excel'
                    : 'Authorize & Sync to Excel'}
                </button>
                {!sheetsMeta.webhookUrl && (
                  <button
                    type="button"
                    onClick={() => onChangeTab('import')}
                    className="px-3 py-1.5 rounded-sm border border-[#2874F0] bg-white hover:bg-[#f0f5ff] text-[#2874F0] text-xs font-bold cursor-pointer"
                  >
                    Setup 24/7 Bridge
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {!isFirestoreAdmin && (
        <div className="fk-card px-4 py-3 border border-[#bfdbfe] bg-[#f8fbff] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#212121] space-y-0.5">
            <div className="font-bold">
              Activate Real-Time Cloud Database across all devices
            </div>
            <div className="text-[#878787]">
              Sign in with your Owner Google Account so orders, POS billing, and Google Sheets imports sync live in real time without manual pushing.
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleOwnerGoogleSignIn(false)}
            disabled={googleSigningIn}
            className="gsi-material-button shrink-0"
          >
            <div className="gsi-material-button-state" />
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  style={{ display: 'block' }}
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
              </div>
              <span className="gsi-material-button-contents">
                {googleSigningIn ? 'Signing in...' : 'Sign in with Google'}
              </span>
            </div>
          </button>
        </div>
      )}

      {cloudStatusMsg && (
        <div className="fk-card px-4 py-2.5 border border-[#c8e6c9] bg-[#f1f8e9] text-xs font-semibold text-[#2e7d32]">
          {cloudStatusMsg}
        </div>
      )}

      {/* ================= DASHBOARD ================= */}
      {activeTab === 'dashboard' && (
        <div className="space-y-4">
          {customerStoreUrl && (
            <div className="fk-card p-4 border border-[#bfdbfe] bg-[#f8fbff] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="text-xs font-bold text-[#212121]">
                  Customer Storefront Link (Live Cloud Store)
                </div>
                <p className="text-[11px] text-[#5c667a]">
                  Share this public link with your customers on WhatsApp, Instagram, or Facebook. Customers see the storefront only (Admin tools stay hidden behind your Owner Google Account).
                </p>
                <div className="text-xs font-mono text-[#2874F0] truncate bg-white border border-[#dbeafe] rounded-sm px-2.5 py-1.5 select-all">
                  {customerStoreUrl}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(customerStoreUrl);
                      setCopiedStoreUrl(true);
                      setTimeout(() => setCopiedStoreUrl(false), 2500);
                    } catch {
                      setCopiedStoreUrl(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedStoreUrl ? 'Link Copied!' : 'Copy Customer Link'}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `Shop the latest Sajai Tomay Sarees, Jewellery & Ethnic Dresses online with live stock:\n${customerStoreUrl}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-bold"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share on WhatsApp
                </a>
              </div>
            </div>
          )}

          {orders.length === 0 && (
            <div className="fk-card p-4 border border-[#bfdbfe] bg-[#f8fbff] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#212121]">
                <strong>Connect your SajaiTomayDB Google Sheet</strong> to import your existing orders, reviews, and live stock into the real-time Cloud Database.
              </div>
              <button
                onClick={() => onChangeTab('import')}
                className="px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Connect Google Sheet
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 tabular-nums">
            <div className="fk-card p-4">
              <div className="text-xs text-[#878787] font-semibold">Orders</div>
              <div className="text-2xl font-bold mt-1 text-[#212121]">{totalOrders}</div>
            </div>
            <div className="fk-card p-4">
              <div className="text-xs text-[#878787] font-semibold">Pending</div>
              <div className="text-2xl font-bold mt-1 text-[#FF9F00]">{pendingOrders}</div>
            </div>
            <div className="fk-card p-4">
              <div className="text-xs text-[#878787] font-semibold">Accepted</div>
              <div className="text-2xl font-bold mt-1 text-[#2874F0]">{acceptedOrders}</div>
            </div>
            <div className="fk-card p-4">
              <div className="text-xs text-[#878787] font-semibold">Cancelled</div>
              <div className="text-2xl font-bold mt-1 text-red-600">{cancelledOrders}</div>
            </div>
            <div className="fk-card p-4">
              <div className="text-xs text-[#878787] font-semibold">Total Sales</div>
              <div className="text-2xl font-bold mt-1 text-[#388E3C]">₹{totalSales}</div>
            </div>
          </div>

          <div className="fk-card p-5 space-y-4">
            <h3 className="text-base font-bold text-[#212121]">Category Wise Orders</h3>
            {Object.keys(categorySummary).length === 0 ? (
              <div className="text-sm text-[#878787]">No orders available yet.</div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="overflow-x-auto border border-[#e0e4ea] rounded-sm">
                  <table className="w-full text-sm text-left tabular-nums">
                    <thead className="bg-[#f8f9fa] text-[#878787] text-xs uppercase border-b border-[#e0e4ea]">
                      <tr>
                        <th className="p-3">Category</th>
                        <th className="p-3">Total</th>
                        <th className="p-3">Pending</th>
                        <th className="p-3">Accepted</th>
                        <th className="p-3">Cancelled</th>
                        <th className="p-3">Sales</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f0f2f5]">
                      {Object.entries(categorySummary).map(([cat, row]) => (
                        <tr key={cat}>
                          <td className="p-3 font-semibold">{cat}</td>
                          <td className="p-3">{row.totalOrders}</td>
                          <td className="p-3">{row.pending}</td>
                          <td className="p-3">{row.accepted}</td>
                          <td className="p-3">{row.cancelled}</td>
                          <td className="p-3 font-bold">₹{row.sales}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="space-y-3">
                  <div className="text-xs font-bold uppercase text-[#878787]">
                    Sales by Category
                  </div>
                  {Object.entries(categorySummary).map(([cat, row]) => (
                    <div key={cat} className="space-y-1 tabular-nums">
                      <div className="flex justify-between text-xs font-semibold">
                        <span>{cat}</span>
                        <span>₹{row.sales}</span>
                      </div>
                      <div className="w-full h-2.5 rounded-sm bg-[#f1f3f6] overflow-hidden">
                        <div
                          className="h-full bg-[#2874F0]"
                          style={{ width: `${(row.sales / maxCategorySales) * 100}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="fk-card p-5 space-y-3">
            <h3 className="text-base font-bold text-[#212121]">Customer Reviews</h3>
            {reviews.length === 0 ? (
              <div className="text-sm text-[#878787]">No reviews yet.</div>
            ) : (
              <div className="overflow-x-auto border border-[#e0e4ea] rounded-sm">
                <table className="w-full text-sm text-left tabular-nums">
                  <thead className="bg-[#f8f9fa] text-[#878787] text-xs uppercase border-b border-[#e0e4ea]">
                    <tr>
                      <th className="p-3">Order ID</th>
                      <th className="p-3">Customer</th>
                      <th className="p-3">Product</th>
                      <th className="p-3">Rating</th>
                      <th className="p-3">Review</th>
                      <th className="p-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0f2f5]">
                    {reviews.map((r, i) => (
                      <tr key={i}>
                        <td className="p-3">{r.orderId}</td>
                        <td className="p-3">{r.customer}</td>
                        <td className="p-3">{r.product}</td>
                        <td className="p-3 font-semibold text-[#388E3C]">{r.rating} ★</td>
                        <td className="p-3">{r.review}</td>
                        <td className="p-3">{r.date}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================= PRODUCTS ================= */}
      {activeTab === 'products' && (
        <div className="space-y-4">
          <form onSubmit={handleAddProduct} className="fk-card p-5 space-y-4">
            <h3 className="text-base font-bold text-[#212121] pb-2 border-b border-[#f0f2f5]">
              Add New Product
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Product Code (optional)
                </label>
                <input
                  type="text"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="e.g., ST0005"
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Category (optional)
                </label>
                <input
                  type="text"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="Sarees, Jewellery, Fashion Shirts, Gifts"
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">MRP</label>
                <input
                  type="number"
                  value={newMrp}
                  onChange={(e) => setNewMrp(e.target.value)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Selling Price
                </label>
                <input
                  type="number"
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">Stock</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={newStock}
                  onChange={(e) => setNewStock(Number(e.target.value) || 0)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">Size</label>
                <select
                  value={newSize}
                  onChange={(e) => setNewSize(e.target.value)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#2874F0]"
                >
                  {['NA', 'S', 'M', 'L', 'XL', 'XXL'].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">Color</label>
                <input
                  type="text"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Product Video URL
                </label>
                <input
                  type="text"
                  value={newVideo}
                  onChange={(e) => setNewVideo(e.target.value)}
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Upload Product Images
                </label>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/jpg"
                  multiple
                  onChange={handleFileUpload}
                  className="text-sm"
                />
              </div>
            </div>

            {productMsg && (
              <div className="text-xs font-semibold text-[#388E3C]">{productMsg}</div>
            )}

            <button
              type="submit"
              className="px-6 py-2.5 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white font-bold text-xs cursor-pointer"
            >
              Add Product
            </button>
          </form>

          <div className="fk-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[#f0f2f5]">
              <h3 className="text-base font-bold text-[#212121] tabular-nums">
                Inventory ({products.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={inventoryQuery}
                  onChange={(e) => {
                    setInventoryQuery(e.target.value);
                    setInventoryPage(1);
                  }}
                  placeholder="Search name, code (ST0001), category..."
                  className="w-60 rounded-sm border border-[#e0e4ea] px-3 py-1.5 text-xs focus:outline-none focus:border-[#2874F0]"
                />
                <button
                  onClick={onRefreshStore}
                  className="px-3.5 py-1.5 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] text-xs font-semibold cursor-pointer"
                >
                  Refresh
                </button>
              </div>
            </div>

            {(() => {
              const q = inventoryQuery.trim().toLowerCase();
              const filtered = q
                ? products.filter(
                    (p) =>
                      p.name.toLowerCase().includes(q) ||
                      p.productCode.toLowerCase().includes(q) ||
                      p.category.toLowerCase().includes(q)
                  )
                : products;
              const pageSize = 25;
              const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
              const safePage = Math.min(inventoryPage, totalPages);
              const paged = filtered.slice(
                (safePage - 1) * pageSize,
                safePage * pageSize
              );

              return (
                <>
                  <div className="divide-y divide-[#f0f2f5]">
                    {paged.map((p) => {
                      const imgs = extractProductImages(p.image);
                      return (
                        <div
                          key={p.id}
                          className="py-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-center"
                        >
                          <div className="md:col-span-2 flex gap-2">
                            {imgs.length > 0 ? (
                              imgs.slice(0, 2).map((img, idx) => (
                                <img
                                  key={idx}
                                  src={getImageUrl(img)}
                                  alt={p.name}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    if (e.currentTarget.dataset.fb) return;
                                    e.currentTarget.dataset.fb = '1';
                                    e.currentTarget.src = '/images/logo.png';
                                  }}
                                  className="w-16 h-16 object-cover rounded-sm border border-[#e0e4ea]"
                                />
                              ))
                            ) : (
                              <img
                                src="/images/logo.png"
                                alt={p.name}
                                className="w-16 h-16 object-contain rounded-sm border border-[#e0e4ea] bg-[#fafafa] p-1"
                              />
                            )}
                          </div>

                          <div className="md:col-span-5 text-sm space-y-0.5">
                            <div className="font-bold text-[#212121] flex flex-wrap items-center gap-2">
                              <span>
                                {p.name} · <span className="tabular-nums">₹{p.sellingPrice}</span>
                              </span>
                              {p.isNewArrival && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#388E3C]">
                                  <Sparkles className="w-3 h-3" />
                                  New Arrival
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#878787]">
                              Code: <span className="font-mono-tabular text-[#212121]">{p.productCode}</span> · {p.category} · Size: {p.size} · Color: {p.color || 'Default'}
                            </div>
                          </div>

                          <div className="md:col-span-2">
                            <label className="block text-[11px] font-semibold text-[#878787] mb-1">
                              Stock
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={stockDrafts[p.id] ?? p.stock}
                              onChange={(e) =>
                                setStockDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="w-24 rounded-sm border border-[#e0e4ea] px-2.5 py-1.5 text-sm tabular-nums"
                            />
                          </div>

                          <div className="md:col-span-3 flex flex-wrap gap-2">
                            <button
                              onClick={() => handleUpdateStock(p)}
                              className="px-3.5 py-2 rounded-sm bg-[#2874F0] text-white font-semibold text-xs cursor-pointer"
                            >
                              Update
                            </button>
                            {isFirestoreAdmin && (
                              <button
                                onClick={() => handleToggleNewArrival(p)}
                                className={`px-3 py-2 rounded-sm border text-xs font-semibold cursor-pointer ${
                                  p.isNewArrival
                                    ? 'border-[#388E3C] bg-[#e8f5e9] text-[#2e7d32]'
                                    : 'border-[#e0e4ea] bg-white text-[#212121] hover:border-[#2874F0]'
                                }`}
                              >
                                {p.isNewArrival ? 'New Arrival ✓' : 'Mark New'}
                              </button>
                            )}
                            <button
                              onClick={() => handleDeleteProduct(p)}
                              className="px-3.5 py-2 rounded-sm border border-[#ffcdd2] bg-[#ffebee] text-[#c62828] font-semibold text-xs cursor-pointer"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {totalPages > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#f0f2f5] text-xs tabular-nums">
                      <span className="text-[#878787]">
                        Page {safePage} of {totalPages} ({filtered.length} matching products)
                      </span>
                      <div className="flex gap-2">
                        <button
                          disabled={safePage <= 1}
                          onClick={() => setInventoryPage((p) => Math.max(1, p - 1))}
                          className="px-3 py-1.5 rounded-sm border border-[#e0e4ea] bg-white disabled:opacity-40 cursor-pointer"
                        >
                          Previous
                        </button>
                        <button
                          disabled={safePage >= totalPages}
                          onClick={() =>
                            setInventoryPage((p) => Math.min(totalPages, p + 1))
                          }
                          className="px-3 py-1.5 rounded-sm border border-[#e0e4ea] bg-white disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ================= POS BILLING ================= */}
      {activeTab === 'pos' && (
        <div className="space-y-4">
          <div className="fk-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#f0f2f5]">
              <div>
                <h3 className="text-base font-bold text-[#212121] flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-[#2874F0]" />
                  Fast POS Billing
                </h3>
                <p className="text-xs text-[#878787]">
                  Scan product QR via live camera / photo upload, or enter Product Code (e.g.{' '}
                  {products
                    .slice(0, 4)
                    .map((p) => p.productCode)
                    .join(', ')}
                  {products.length > 4 ? ` · ${products.length} items loaded` : ''}).
                </p>
              </div>

              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startLiveCamera}
                  className="px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  Open Live QR Scanner
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="px-4 py-2 rounded-sm bg-red-600 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <CameraOff className="w-4 h-4" />
                  Stop Camera
                </button>
              )}
            </div>

            {cameraActive && (
              <div className="rounded-sm border border-[#2874F0] bg-black overflow-hidden max-w-md mx-auto">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full h-64 object-cover"
                />
                <div className="bg-[#2874F0] text-white text-xs text-center py-1.5 font-medium">
                  Point camera at product QR code — auto-detecting...
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Capture / Upload QR Photo (Multi-Pass Scanner)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePosImageQrScan}
                  className="w-full text-sm rounded-sm border border-[#e0e4ea] p-1.5 bg-white"
                />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addPosProduct(posScanInput);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={posScanInput}
                  onChange={(e) => setPosScanInput(e.target.value)}
                  placeholder="Enter Product Code or QR URL (e.g. S001)"
                  className="flex-1 rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:border-[#2874F0]"
                />
                <button
                  type="submit"
                  className="px-5 py-2 rounded-sm bg-[#FF9F00] hover:bg-[#f39700] text-white font-bold text-xs cursor-pointer whitespace-nowrap"
                >
                  Add Product
                </button>
              </form>
            </div>

            {posScanMsg && (
              <div className="text-xs font-semibold text-[#2874F0]">{posScanMsg}</div>
            )}
          </div>

          {posCart.length > 0 && (
            <div className="fk-card p-5 space-y-4">
              <h4 className="text-base font-bold text-[#212121] pb-2 border-b border-[#f0f2f5]">
                Current Bill
              </h4>

              <div className="divide-y divide-[#f0f2f5]">
                {posCart.map((item, idx) => (
                  <div
                    key={item.code}
                    className="py-3 grid grid-cols-1 md:grid-cols-6 gap-3 items-center text-sm"
                  >
                    <div className="md:col-span-2">
                      <div className="font-bold text-[#212121]">{item.product.name}</div>
                      <div className="text-xs text-[#878787]">
                        Code: <span className="font-mono-tabular">{item.code}</span> · Size: {item.product.size} · Color: {item.product.color}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] text-[#878787]">Qty</label>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, item.stock)}
                        value={item.qty}
                        onChange={(e) => {
                          const q = Math.min(
                            Math.max(1, item.stock),
                            Math.max(1, Number(e.target.value) || 1)
                          );
                          setPosCart((prev) =>
                            prev.map((c, i) =>
                              i === idx ? { ...c, qty: q, total: q * c.unitPrice } : c
                            )
                          );
                        }}
                        className="w-20 rounded-sm border border-[#e0e4ea] px-2 py-1 tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] text-[#878787]">
                        Customer Price (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={10}
                        value={item.unitPrice}
                        onChange={(e) => {
                          const price = Math.max(0, Number(e.target.value) || 0);
                          setPosCart((prev) =>
                            prev.map((c, i) =>
                              i === idx
                                ? { ...c, unitPrice: price, total: c.qty * price }
                                : c
                            )
                          );
                        }}
                        className="w-24 rounded-sm border border-[#e0e4ea] px-2 py-1 tabular-nums"
                      />
                    </div>

                    <div className="font-bold text-[#212121] tabular-nums">
                      ₹{item.total}
                    </div>

                    <button
                      onClick={() =>
                        setPosCart((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-xs font-semibold text-red-600 hover:underline cursor-pointer w-fit"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
                <input
                  type="text"
                  value={posCustomer}
                  onChange={(e) => setPosCustomer(e.target.value)}
                  placeholder="Customer Name (optional)"
                  className="rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={posPhone}
                  onChange={(e) => setPosPhone(e.target.value)}
                  placeholder="Phone (optional)"
                  className="rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums"
                />
                <select
                  value={posPayment}
                  onChange={(e) => setPosPayment(e.target.value)}
                  className="rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm bg-white"
                >
                  {['Cash', 'UPI', 'Card', 'Other'].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#f0f2f5]">
                <div className="text-2xl font-bold text-[#212121] tabular-nums">
                  TOTAL: ₹{posGrandTotal}
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => setPosCart([])}
                    className="px-4 py-2.5 rounded-sm border border-[#e0e4ea] bg-white font-bold text-xs cursor-pointer"
                  >
                    Clear Bill
                  </button>
                  <button
                    onClick={handleCreatePosInvoice}
                    className="px-6 py-2.5 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white font-bold text-xs cursor-pointer"
                  >
                    CREATE INVOICE
                  </button>
                </div>
              </div>
            </div>
          )}

          {lastPosInvoice && (
            <div className="fk-card p-5 border-[#388E3C] space-y-3">
              <div className="text-sm font-bold text-[#388E3C] tabular-nums">
                Last Bill: {lastPosInvoice.billId} · Order ID: {lastPosInvoice.orderId} · Total: ₹
                {lastPosInvoice.total}
              </div>
              <button
                onClick={() => downloadPosInvoice(lastPosInvoice)}
                className="px-5 py-2.5 rounded-sm bg-[#2874F0] text-white font-bold text-xs cursor-pointer"
              >
                📄 Download POS Invoice
              </button>
            </div>
          )}
        </div>
      )}

      {/* ================= ORDERS ================= */}
      {activeTab === 'orders' && (
        <div className="fk-card p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[#f0f2f5]">
            <h3 className="text-base font-bold text-[#212121] tabular-nums">
              Delivery Dashboard ({orders.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={ordersQuery}
                onChange={(e) => {
                  setOrdersQuery(e.target.value);
                  setOrdersPage(1);
                }}
                placeholder="Search ID, customer, phone, product..."
                className="w-56 rounded-sm border border-[#e0e4ea] px-3 py-1.5 text-xs focus:outline-none focus:border-[#2874F0]"
              />
              <select
                value={ordersStatusFilter}
                onChange={(e) => {
                  setOrdersStatusFilter(e.target.value);
                  setOrdersPage(1);
                }}
                className="rounded-sm border border-[#e0e4ea] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="All">All Statuses</option>
                {['Pending', 'Accepted', 'Packed', 'Shipped', 'Delivered', 'Cancelled'].map(
                  (s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  )
                )}
              </select>
              <select
                value={ordersSourceFilter}
                onChange={(e) => {
                  setOrdersSourceFilter(e.target.value);
                  setOrdersPage(1);
                }}
                className="rounded-sm border border-[#e0e4ea] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="All">All Sources</option>
                <option value="Web App">Web App</option>
                <option value="Streamlit">Streamlit</option>
                <option value="POS Walk-in">POS Walk-in</option>
              </select>
              <button
                onClick={loadAdminData}
                className="px-3.5 py-1.5 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] text-xs font-semibold cursor-pointer"
              >
                Refresh Orders
              </button>
            </div>
          </div>

          {orders.length === 0 ? (
            <div className="text-sm text-[#878787]">
              No orders placed or imported yet. To load existing orders from your Google Sheet, go to{' '}
              <button
                onClick={() => onChangeTab('import')}
                className="text-[#2874F0] font-semibold underline cursor-pointer"
              >
                Import / Export
              </button>
              .
            </div>
          ) : (
            (() => {
              const q = ordersQuery.trim().toLowerCase();
              const filteredOrders = orders.filter((o) => {
                if (ordersStatusFilter !== 'All' && o.status !== ordersStatusFilter) {
                  return false;
                }
                const resolvedSource =
                  o.source ||
                  (String(o.deliveryRef || '').includes('Walk-in POS')
                    ? 'POS Walk-in'
                    : 'Streamlit');
                if (
                  ordersSourceFilter !== 'All' &&
                  resolvedSource.toLowerCase() !== ordersSourceFilter.toLowerCase()
                ) {
                  return false;
                }
                if (!q) return true;
                return (
                  String(o.id).includes(q) ||
                  o.customer.toLowerCase().includes(q) ||
                  o.phone.toLowerCase().includes(q) ||
                  o.product.toLowerCase().includes(q) ||
                  resolvedSource.toLowerCase().includes(q)
                );
              });
              const pageSize = 25;
              const totalPages = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
              const safePage = Math.min(ordersPage, totalPages);
              const pagedOrders = filteredOrders.slice(
                (safePage - 1) * pageSize,
                safePage * pageSize
              );

              return (
                <>
                  <div className="overflow-x-auto border border-[#e0e4ea] rounded-sm">
                    <table className="w-full text-xs text-left tabular-nums">
                      <thead className="bg-[#f8f9fa] text-[#878787] uppercase border-b border-[#e0e4ea] sticky top-0">
                        <tr>
                          <th className="p-2.5">ID</th>
                          <th className="p-2.5">Source</th>
                          <th className="p-2.5">Date</th>
                          <th className="p-2.5">Customer</th>
                          <th className="p-2.5">Phone</th>
                          <th className="p-2.5">Address</th>
                          <th className="p-2.5">Product</th>
                          <th className="p-2.5">Size / Color</th>
                          <th className="p-2.5">Qty</th>
                          <th className="p-2.5">Value</th>
                          <th className="p-2.5">Payment</th>
                          <th className="p-2.5">Pay Ref</th>
                          <th className="p-2.5">Del Ref</th>
                          <th className="p-2.5">Status</th>
                          <th className="p-2.5">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#f0f2f5]">
                        {pagedOrders.map((o) => {
                          const edit = orderEdits[o.rowId] || {
                            payment: o.payment,
                            paymentRef: o.paymentRef,
                            deliveryRef: o.deliveryRef,
                            status: o.status,
                          };
                          const savedInfo = savedOrderWa[o.rowId];
                          const resolvedSource =
                            o.source ||
                            (String(o.deliveryRef || '').includes('Walk-in POS')
                              ? 'POS Walk-in'
                              : 'Streamlit');

                          return (
                            <tr key={o.rowId} className="align-top">
                              <td className="p-2.5 font-bold">{o.id}</td>
                              <td className="p-2.5 whitespace-nowrap">
                                <span
                                  className={`font-semibold ${
                                    resolvedSource === 'Web App'
                                      ? 'text-[#2874F0]'
                                      : resolvedSource === 'POS Walk-in'
                                      ? 'text-[#7b1fa2]'
                                      : 'text-[#555555]'
                                  }`}
                                >
                                  {resolvedSource}
                                </span>
                              </td>
                              <td className="p-2.5 whitespace-nowrap">{o.orderDate}</td>
                              <td className="p-2.5">{o.customer}</td>
                              <td className="p-2.5">{o.phone}</td>
                              <td className="p-2.5 max-w-[180px]">
                                {o.city}, {o.state} - {o.pincode}
                                <div className="text-[#878787]">{o.address}</div>
                              </td>
                              <td className="p-2.5 font-medium">{o.product}</td>
                              <td className="p-2.5">
                                {o.size} / {o.color || 'Default'}
                              </td>
                              <td className="p-2.5">{o.quantity}</td>
                              <td className="p-2.5 font-bold">₹{o.total}</td>
                              <td className="p-2.5">
                                <select
                                  disabled={o.status === 'Cancelled'}
                                  value={edit.payment}
                                  onChange={(e) =>
                                    setOrderEdits((prev) => ({
                                      ...prev,
                                      [o.rowId]: {
                                        ...edit,
                                        payment: e.target.value as 'Yes' | 'No',
                                      },
                                    }))
                                  }
                                  className="rounded-sm border border-[#e0e4ea] px-2 py-1 bg-white"
                                >
                                  <option value="Yes">Yes</option>
                                  <option value="No">No</option>
                                </select>
                              </td>
                              <td className="p-2.5">
                                <input
                                  type="text"
                                  disabled={o.status === 'Cancelled'}
                                  value={edit.paymentRef}
                                  onChange={(e) =>
                                    setOrderEdits((prev) => ({
                                      ...prev,
                                      [o.rowId]: { ...edit, paymentRef: e.target.value },
                                    }))
                                  }
                                  className="w-24 rounded-sm border border-[#e0e4ea] px-2 py-1"
                                />
                              </td>
                              <td className="p-2.5">
                                <input
                                  type="text"
                                  disabled={o.status === 'Cancelled'}
                                  value={edit.deliveryRef}
                                  onChange={(e) =>
                                    setOrderEdits((prev) => ({
                                      ...prev,
                                      [o.rowId]: { ...edit, deliveryRef: e.target.value },
                                    }))
                                  }
                                  className="w-28 rounded-sm border border-[#e0e4ea] px-2 py-1"
                                />
                              </td>
                              <td className="p-2.5">
                                <select
                                  disabled={o.status === 'Cancelled'}
                                  value={edit.status}
                                  onChange={(e) =>
                                    setOrderEdits((prev) => ({
                                      ...prev,
                                      [o.rowId]: {
                                        ...edit,
                                        status: e.target.value as OrderStatus,
                                      },
                                    }))
                                  }
                                  className="rounded-sm border border-[#e0e4ea] px-2 py-1 bg-white"
                                >
                                  {o.status === 'Cancelled' ? (
                                    <option value="Cancelled">Cancelled</option>
                                  ) : (
                                    [
                                      'Pending',
                                      'Accepted',
                                      'Packed',
                                      'Shipped',
                                      'Delivered',
                                      'Cancelled',
                                    ].map((s) => (
                                      <option key={s} value={s}>
                                        {s}
                                      </option>
                                    ))
                                  )}
                                </select>
                              </td>
                              <td className="p-2.5 space-y-1.5">
                                {o.status === 'Cancelled' ? (
                                  <span className="text-red-600 font-semibold">Locked</span>
                                ) : (
                                  <button
                                    onClick={() => handleSaveOrder(o)}
                                    className="px-3 py-1 rounded-sm bg-[#2874F0] text-white font-bold cursor-pointer"
                                  >
                                    Save
                                  </button>
                                )}
                                {savedInfo && (
                                  <div className="space-y-1">
                                    <div className="text-[#388E3C] font-semibold">
                                      {savedInfo.msg}
                                    </div>
                                    <a
                                      href={savedInfo.link}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-block text-[#25D366] font-bold underline"
                                    >
                                      Send WhatsApp Update
                                    </a>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {totalPages > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs tabular-nums">
                      <span className="text-[#878787]">
                        Page {safePage} of {totalPages} ({filteredOrders.length} orders)
                      </span>
                      <div className="flex gap-2">
                        <button
                          disabled={safePage <= 1}
                          onClick={() => setOrdersPage((p) => Math.max(1, p - 1))}
                          className="px-3 py-1.5 rounded-sm border border-[#e0e4ea] bg-white disabled:opacity-40 cursor-pointer"
                        >
                          Previous
                        </button>
                        <button
                          disabled={safePage >= totalPages}
                          onClick={() =>
                            setOrdersPage((p) => Math.min(totalPages, p + 1))
                          }
                          className="px-3 py-1.5 rounded-sm border border-[#e0e4ea] bg-white disabled:opacity-40 cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              );
            })()
          )}

          <div className="text-lg font-bold text-[#212121] tabular-nums pt-2">
            Total Sales: ₹{totalSales}
          </div>
        </div>
      )}

      {/* ================= FESTIVE & OFFERS ================= */}
      {activeTab === 'festive' && (() => {
        const autoDetected = detectFestiveSeasonForDate();
        const previewTheme = resolveActiveFestiveTheme(campaignDraft);
        const dailyTaglineInfo = getDailyBoutiqueTagline(new Date());
        const categoryOptions = [
          'All',
          'New Arrivals',
          ...Array.from(
            new Set(
              products
                .map((p) => String(p.category || '').trim())
                .filter((c) => c && c !== 'Others')
            )
          ),
        ];

        const baseDiscounts = products
          .map((p) => getEffectivePricing(p, null).totalDiscountPercent)
          .filter((d) => d > 0);
        const minBaseOff = baseDiscounts.length > 0 ? Math.min(...baseDiscounts) : 0;
        const maxBaseOff = baseDiscounts.length > 0 ? Math.max(...baseDiscounts) : 0;

        const liveDiscounts = products
          .map((p) => getEffectivePricing(p, campaignDraft).totalDiscountPercent)
          .filter((d) => d > 0);
        const minLiveOff = liveDiscounts.length > 0 ? Math.min(...liveDiscounts) : 0;
        const maxLiveOff = liveDiscounts.length > 0 ? Math.max(...liveDiscounts) : 0;

        const handleSaveCampaign = async (e: React.FormEvent) => {
          e.preventDefault();
          setCampaignSaving(true);
          setCampaignSaveMsg('');
          const normalized: CampaignSettings = {
            ...campaignDraft,
            extraDiscountPercent: Math.min(
              50,
              Math.max(0, Math.round(Number(campaignDraft.extraDiscountPercent) || 0))
            ),
            customHeadline: campaignDraft.customHeadline.trim(),
            customSubtitle: campaignDraft.customSubtitle.trim(),
          };

          try {
            onUpdateCampaign(normalized);
            const serverResp = await fetch('/api/campaign', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(normalized),
            });
            if (!serverResp.ok) {
              throw new Error('Could not update server campaign cache.');
            }
            if (isFirestoreAdmin) {
              await saveCampaignSettingsInFirestore(normalized);
            }
            setCampaignSaveMsg(
              isFirestoreAdmin
                ? 'Festive banner and live offer pricing updated across all devices.'
                : 'Festive banner and offer pricing saved. Sign in with Owner Google Account above to sync live to all cloud customers.'
            );
          } catch (err) {
            setCampaignSaveMsg(
              err instanceof Error
                ? err.message
                : 'Failed saving festive campaign settings.'
            );
          } finally {
            setCampaignSaving(false);
          }
        };

        const buildCategoryRules = (): CategoryDiscountRule[] => [
          { category: 'Jewellery', discountPercent: jewelleryDiscPct },
          { category: 'Saree', discountPercent: sareeDiscPct },
          { category: 'Dress Women', discountPercent: dressDiscPct },
        ];

        const handleApplyCategoryDiscounts = async () => {
          setCatRateBusy(true);
          setCatRateMsg(null);
          const rules = buildCategoryRules();
          try {
            const resp = await fetch('/api/products/apply-category-discounts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ rules }),
            });
            const data = await resp.json();
            if (!resp.ok) {
              throw new Error(data.error || 'Failed updating category prices.');
            }
            let fsCount = 0;
            if (isFirestoreAdmin) {
              fsCount = await applyCategoryDiscountsInFirestore(products, rules);
            }
            await onRefreshStore();
            const bridgeNote = data.bridgeSynced
              ? ' Google Sheet live prices also updated via 24/7 Bridge.'
              : '';
            const cloudNote = isFirestoreAdmin
              ? ` Cloud Database updated (${fsCount || data.updatedCount} SKUs).`
              : '';
            setCatRateMsg({
              ok: true,
              text: `Applied Jewellery ${jewelleryDiscPct}% Off, Saree ${sareeDiscPct}% Off, Dress Women ${dressDiscPct}% Off across ${data.updatedCount} SKUs.${cloudNote}${bridgeNote}`,
            });
          } catch (err) {
            setCatRateMsg({
              ok: false,
              text: err instanceof Error ? err.message : 'Failed updating category discounts.',
            });
          } finally {
            setCatRateBusy(false);
          }
        };

        const handleConfirmedSheetPriceSync = async () => {
          setConfirmSheetPriceModal(false);
          setCatRateBusy(true);
          setCatRateMsg(null);
          try {
            const token = await getAccessToken();
            if (!token) {
              setCatRateMsg({
                ok: false,
                text: 'Please sign in with Google in the Google Sheets tab first to update your spreadsheet directly.',
              });
              setCatRateBusy(false);
              return;
            }
            const latestProds: Product[] = await fetch('/api/products').then((r) =>
              r.ok ? r.json() : products
            );
            const resp = await fetch('/api/sheets/sync-bidirectional', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                products: latestProds,
                orders,
                preferAppProductPrices: true,
              }),
            });
            const data = await resp.json();
            if (!resp.ok) {
              throw new Error(data.error || 'Could not write updated prices to Google Sheet.');
            }
            setCatRateMsg({
              ok: true,
              text: `Updated SajaiTomayDB Google Sheet product prices (Jewellery ${jewelleryDiscPct}%, Saree ${sareeDiscPct}%, Dress Women ${dressDiscPct}%) while preserving QR columns.`,
            });
          } catch (err) {
            setCatRateMsg({
              ok: false,
              text: err instanceof Error ? err.message : 'Google Sheet update failed.',
            });
          } finally {
            setCatRateBusy(false);
          }
        };

        return (
          <div className="space-y-4">
            {/* Category-Wise Rate & Google Sheet Price Updater */}
            <div className="fk-card p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#f0f2f5]">
                <div>
                  <h3 className="text-base font-bold text-[#212121]">
                    Category Discount Rates &amp; Google Sheet Pricing
                  </h3>
                  <p className="text-xs text-[#878787] mt-0.5">
                    Set each category&rsquo;s Selling Price discount off MRP. Storefront banners, offer cards, catalog, and Google Sheet update to match.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
                <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3 space-y-1.5">
                  <label className="block text-xs font-bold text-[#212121]">
                    Jewellery Discount (% Off MRP)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    value={jewelleryDiscPct}
                    onChange={(e) =>
                      setJewelleryDiscPct(Math.min(80, Math.max(0, Number(e.target.value) || 0)))
                    }
                    className="w-full rounded-sm border border-[#e0e4ea] bg-white px-3 py-1.5 text-sm font-bold focus:outline-none focus:border-[#2874F0]"
                  />
                </div>
                <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3 space-y-1.5">
                  <label className="block text-xs font-bold text-[#212121]">
                    Saree Discount (% Off MRP)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    value={sareeDiscPct}
                    onChange={(e) =>
                      setSareeDiscPct(Math.min(80, Math.max(0, Number(e.target.value) || 0)))
                    }
                    className="w-full rounded-sm border border-[#e0e4ea] bg-white px-3 py-1.5 text-sm font-bold focus:outline-none focus:border-[#2874F0]"
                  />
                </div>
                <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3 space-y-1.5">
                  <label className="block text-xs font-bold text-[#212121]">
                    Dress Women Discount (% Off MRP)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={80}
                    value={dressDiscPct}
                    onChange={(e) =>
                      setDressDiscPct(Math.min(80, Math.max(0, Number(e.target.value) || 0)))
                    }
                    className="w-full rounded-sm border border-[#e0e4ea] bg-white px-3 py-1.5 text-sm font-bold focus:outline-none focus:border-[#2874F0]"
                  />
                </div>
              </div>

              {catRateMsg && (
                <div
                  className={`p-3 rounded-sm text-xs font-semibold border ${
                    catRateMsg.ok
                      ? 'bg-[#e8f5e9] border-[#c8e6c9] text-[#2e7d32]'
                      : 'bg-[#ffebee] border-[#ffcdd2] text-[#c62828]'
                  }`}
                >
                  {catRateMsg.text}
                </div>
              )}

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={catRateBusy}
                  onClick={handleApplyCategoryDiscounts}
                  className="px-5 py-2.5 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                >
                  {catRateBusy ? 'Updating Catalog...' : 'Apply Category Rates to App & Cloud'}
                </button>
                <button
                  type="button"
                  disabled={catRateBusy}
                  onClick={() => setConfirmSheetPriceModal(true)}
                  className="px-5 py-2.5 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                >
                  Also Update Google Sheet Prices
                </button>
              </div>
            </div>

            {confirmSheetPriceModal && (
              <div
                className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
                role="dialog"
                aria-modal="true"
                aria-labelledby="confirm-cat-price-sheet"
              >
                <div className="bg-white rounded-sm border border-[#e0e4ea] shadow-xl max-w-md w-full p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-6 h-6 text-[#FB641B] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h4
                        id="confirm-cat-price-sheet"
                        className="text-base font-bold text-[#212121]"
                      >
                        Update Selling Prices in SajaiTomayDB Google Sheet?
                      </h4>
                      <p className="text-xs text-[#878787] leading-relaxed">
                        This updates Selling Price &amp; MRP on your linked Google Sheet products tab (Jewellery {jewelleryDiscPct}% Off, Saree {sareeDiscPct}% Off, Dress Women {dressDiscPct}% Off) while keeping QR columns intact.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmSheetPriceModal(false)}
                      className="px-4 py-2 rounded-sm border border-[#e0e4ea] bg-white text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmedSheetPriceSync}
                      className="px-5 py-2 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white text-xs font-bold cursor-pointer"
                    >
                      Confirm &amp; Update Sheet
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Real Catalog Discount Audit */}
            <div className="fk-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#f0f2f5]">
                <div>
                  <h3 className="text-base font-bold text-[#212121]">
                    How Storefront Discounts Are Decided
                  </h3>
                  <p className="text-xs text-[#878787] mt-0.5">
                    Homepage offer cards and the Offers tab are calculated automatically from your live Google Sheet / Catalog MRP vs Selling Price plus any Festive Extra Discount set below.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 tabular-nums">
                <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3">
                  <div className="text-[11px] font-semibold text-[#878787]">
                    Catalog Base Discount
                  </div>
                  <div className="text-lg font-bold text-[#212121] mt-0.5">
                    {baseDiscounts.length > 0
                      ? minBaseOff === maxBaseOff
                        ? `${maxBaseOff}% Off`
                        : `${minBaseOff}%–${maxBaseOff}% Off`
                      : 'No MRP gap'}
                  </div>
                  <div className="text-[11px] text-[#878787]">
                    {baseDiscounts.length} of {products.length} SKUs
                  </div>
                </div>

                <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3">
                  <div className="text-[11px] font-semibold text-[#878787]">
                    Effective Live Discount
                  </div>
                  <div className="text-lg font-bold text-[#388E3C] mt-0.5">
                    {liveDiscounts.length > 0
                      ? minLiveOff === maxLiveOff
                        ? `${maxLiveOff}% Off`
                        : `${minLiveOff}%–${maxLiveOff}% Off`
                      : 'Standard MRP'}
                  </div>
                  <div className="text-[11px] text-[#878787]">
                    {liveDiscounts.length} live deal items
                  </div>
                </div>

                <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3">
                  <div className="text-[11px] font-semibold text-[#878787]">
                    Auto-Detected Season
                  </div>
                  <div className="text-sm font-bold text-[#2874F0] mt-1 leading-snug">
                    {autoDetected.name}
                  </div>
                  <div className="text-[11px] text-[#878787]">
                    Window: {autoDetected.dateWindowLabel}
                  </div>
                </div>

                <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3">
                  <div className="text-[11px] font-semibold text-[#878787]">
                    Extra Festive Offer
                  </div>
                  <div className="text-lg font-bold text-[#FB641B] mt-0.5">
                    {campaignDraft.mode === 'off' || campaignDraft.extraDiscountPercent <= 0
                      ? '0% (MRP Only)'
                      : `+${campaignDraft.extraDiscountPercent}% Off`}
                  </div>
                  <div className="text-[11px] text-[#878787]">
                    Target: {campaignDraft.extraDiscountCategory || 'All'}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Controls Form */}
              <form
                onSubmit={handleSaveCampaign}
                className="lg:col-span-7 fk-card p-5 space-y-4"
              >
                <h3 className="text-base font-bold text-[#212121] pb-2 border-b border-[#f0f2f5]">
                  Festive Banner &amp; Offer Controls
                </h3>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[#878787]">
                    Festive Detection Mode
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    {(
                      [
                        ['auto', 'Auto (Calendar)'],
                        ['manual', 'Manual Festival'],
                        ['off', 'Off (Standard)'],
                      ] as Array<[CampaignMode, string]>
                    ).map(([m, label]) => (
                      <label
                        key={m}
                        className={`flex items-center gap-2 rounded-sm border px-3 py-2.5 cursor-pointer font-semibold ${
                          campaignDraft.mode === m
                            ? 'border-[#2874F0] bg-[#f8fbff] text-[#2874F0]'
                            : 'border-[#e0e4ea] bg-white text-[#212121]'
                        }`}
                      >
                        <input
                          type="radio"
                          name="festiveMode"
                          checked={campaignDraft.mode === m}
                          onChange={() =>
                            setCampaignDraft((prev) => ({ ...prev, mode: m }))
                          }
                          className="accent-[#2874F0]"
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>

                {campaignDraft.mode === 'manual' && (
                  <div>
                    <label className="block text-xs font-semibold text-[#878787] mb-1">
                      Select Festive Theme
                    </label>
                    <select
                      value={campaignDraft.selectedFestiveId}
                      onChange={(e) =>
                        setCampaignDraft((prev) => ({
                          ...prev,
                          selectedFestiveId: e.target.value,
                        }))
                      }
                      className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#2874F0]"
                    >
                      {FESTIVE_CALENDAR.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.dateWindowLabel})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <label className="flex items-center gap-2.5 text-xs font-semibold text-[#212121] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={campaignDraft.autoUpgradeBanner}
                    onChange={(e) =>
                      setCampaignDraft((prev) => ({
                        ...prev,
                        autoUpgradeBanner: e.target.checked,
                      }))
                    }
                    className="accent-[#2874F0] w-4 h-4"
                  />
                  Automatically upgrade homepage Hero Banner for active festival
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div>
                    <label className="block text-xs font-semibold text-[#878787] mb-1">
                      Extra Festive Discount (%)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={campaignDraft.extraDiscountPercent}
                        onChange={(e) =>
                          setCampaignDraft((prev) => ({
                            ...prev,
                            extraDiscountPercent: Math.min(
                              50,
                              Math.max(0, Number(e.target.value) || 0)
                            ),
                          }))
                        }
                        className="w-24 rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm tabular-nums focus:outline-none focus:border-[#2874F0]"
                      />
                      <div className="flex flex-wrap gap-1">
                        {[0, 5, 10, 15, 20].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            onClick={() =>
                              setCampaignDraft((prev) => ({
                                ...prev,
                                extraDiscountPercent: pct,
                              }))
                            }
                            className={`px-2 py-1 rounded-sm text-[11px] font-bold border cursor-pointer tabular-nums ${
                              campaignDraft.extraDiscountPercent === pct
                                ? 'border-[#2874F0] bg-[#2874F0] text-white'
                                : 'border-[#e0e4ea] bg-white text-[#212121] hover:border-[#2874F0]'
                            }`}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#878787] mb-1">
                      Apply Extra Discount To
                    </label>
                    <select
                      value={campaignDraft.extraDiscountCategory}
                      onChange={(e) =>
                        setCampaignDraft((prev) => ({
                          ...prev,
                          extraDiscountCategory: e.target.value,
                        }))
                      }
                      className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm bg-white focus:outline-none focus:border-[#2874F0]"
                    >
                      {categoryOptions.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#878787] mb-1">
                      Custom Banner Headline (optional — leave blank for automatic seasonal headline)
                    </label>
                    <input
                      type="text"
                      maxLength={140}
                      value={campaignDraft.customHeadline}
                      onChange={(e) =>
                        setCampaignDraft((prev) => ({
                          ...prev,
                          customHeadline: e.target.value,
                        }))
                      }
                      placeholder={previewTheme?.headline || 'Storefront Headline'}
                      className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#878787] mb-1">
                      Custom Banner Subtitle (optional)
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      value={campaignDraft.customSubtitle}
                      onChange={(e) =>
                        setCampaignDraft((prev) => ({
                          ...prev,
                          customSubtitle: e.target.value,
                        }))
                      }
                      placeholder={
                        previewTheme?.subtitle ||
                        'Live catalog prices & festive boutique drops'
                      }
                      className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                    />
                  </div>
                </div>

                {campaignSaveMsg && (
                  <div className="text-xs font-semibold text-[#2e7d32] bg-[#e8f5e9] border border-[#c8e6c9] rounded-sm px-3 py-2">
                    {campaignSaveMsg}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={campaignSaving}
                    className="px-5 py-2.5 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white font-bold text-xs cursor-pointer disabled:opacity-60"
                  >
                    {campaignSaving
                      ? 'Saving...'
                      : 'Save Festive & Offer Settings'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCampaignDraft({
                        mode: 'auto',
                        selectedFestiveId: autoDetected.id,
                        autoUpgradeBanner: true,
                        extraDiscountPercent: 0,
                        extraDiscountCategory: 'All',
                        customHeadline: '',
                        customSubtitle: '',
                      })
                    }
                    className="px-4 py-2.5 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] text-[#212121] font-semibold text-xs cursor-pointer"
                  >
                    Reset to Auto Defaults
                  </button>
                </div>
              </form>

              {/* Live Storefront Hero Banner Preview */}
              <div className="lg:col-span-5 fk-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-[#212121]">
                    Storefront Hero Preview
                  </h4>
                  <span className="text-[11px] font-semibold text-[#878787]">
                    {previewTheme
                      ? previewTheme.dateWindowLabel
                      : 'Standard Banners Only'}
                  </span>
                </div>

                {previewTheme && campaignDraft.autoUpgradeBanner ? (
                  <div className="space-y-3">
                    <div className="relative rounded-sm overflow-hidden border border-[#e0e4ea] aspect-[16/9] bg-[#12161f]">
                      <img
                        src={previewTheme.bannerImage}
                        alt={previewTheme.name}
                        className="w-full h-full object-cover object-right md:object-center"
                      />
                      <div
                        className="absolute inset-0 flex flex-col justify-center p-4 text-white"
                        style={{
                          background:
                            'linear-gradient(90deg, rgba(13,17,24,0.92) 0%, rgba(13,17,24,0.58) 55%, rgba(13,17,24,0.08) 100%)',
                        }}
                      >
                        <div className="flex items-center gap-2 mb-1.5">
                          <div className="w-7 h-7 rounded-full bg-white p-0.5 shrink-0 overflow-hidden border border-amber-200/80">
                            <img
                              src="/images/logo.png"
                              alt="Sajai Tomay"
                              className="w-full h-full object-contain rounded-full"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-[9px] font-extrabold uppercase tracking-widest text-amber-200">
                              Sajai Tomay · {dailyTaglineInfo.dateLabel} Daily Edit
                            </div>
                            <div className="text-[10px] text-white/95 truncate max-w-[230px]">
                              {dailyTaglineInfo.tagline}
                            </div>
                          </div>
                        </div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-100">
                          {previewTheme.name}
                        </div>
                        <div className="text-sm font-bold leading-snug mt-0.5 line-clamp-2 max-w-[65%]">
                          {campaignDraft.customHeadline.trim() || previewTheme.headline}
                        </div>
                        <div className="text-[11px] text-white/90 mt-1 line-clamp-2 max-w-[65%]">
                          {campaignDraft.customSubtitle.trim() || previewTheme.subtitle}
                        </div>
                        {maxLiveOff > 0 && (
                          <div className="mt-1.5 inline-flex items-center gap-2 text-[11px] font-bold text-[#FFE500] tabular-nums">
                            <span>
                              {minLiveOff === maxLiveOff
                                ? `Flat ${maxLiveOff}% Off`
                                : `${minLiveOff}%–${maxLiveOff}% Off Live`}
                            </span>
                            {campaignDraft.extraDiscountPercent > 0 && (
                              <span className="text-white/90 font-semibold">
                                (+{campaignDraft.extraDiscountPercent}% Festive Extra on {campaignDraft.extraDiscountCategory})
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3 space-y-1.5 text-xs">
                      <div className="font-bold text-[#212121]">
                        Auto-Rotating Daily Tagline (Changes at Midnight)
                      </div>
                      <div>
                        <span className="font-semibold text-[#2874F0]">Today:</span>{' '}
                        <span className="text-[#212121]">{dailyTaglineInfo.tagline}</span>
                      </div>
                      <div className="text-[#878787]">
                        <span className="font-semibold">Tomorrow:</span>{' '}
                        {dailyTaglineInfo.nextTagline}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-sm border border-dashed border-[#e0e4ea] bg-[#f8f9fa] p-6 text-center text-xs text-[#878787]">
                    Festive Hero Banner upgrade is currently paused. Your standard uploaded storefront banners will display first.
                  </div>
                )}

                <div className="text-[11px] text-[#878787] leading-relaxed">
                  Seasonal calendar transitions automatically across Saraswati Puja, Holi, Poila Boishakh, Summer Bridal, Rakhi, Durga Puja, Diwali, Wedding Silk Edit, and Winter New Year.
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================= GOOGLE SHEETS & CSV IMPORT / EXPORT ================= */}
      {activeTab === 'import' && (
        <div className="space-y-4">
          <GoogleSheetsSync
            counts={{
              products: products.length,
              orders: orders.length,
              reviews: reviews.length,
            }}
            existingProducts={products}
            snapshot={{
              products,
              orders,
              reviews,
              posSales,
            }}
            onSynced={async () => {
              await onRefreshStore();
              await loadAdminData();
            }}
            onConfigUpdated={() => {
              loadAdminData();
            }}
          />

          <div className="fk-card p-5 space-y-3">
            <h3 className="text-base font-bold text-[#212121]">
              Offline CSV Import &amp; Backup Export
            </h3>
            <p className="text-xs text-[#878787] leading-relaxed">
              Prefer manual CSV upload or downloading backups? Upload exported CSVs from{' '}
              <strong>File → Download → Comma-separated values (.csv)</strong> (brand-new product codes are automatically added to New Arrivals) or download local backups below.
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-4 text-xs">
              <span className="font-semibold text-[#212121]">Import Mode:</span>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'replace'}
                  onChange={() => setImportMode('replace')}
                  className="accent-[#2874F0]"
                />
                Replace existing tab data
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="radio"
                  name="importMode"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                  className="accent-[#2874F0]"
                />
                Merge / add new rows only
              </label>
            </div>

            {importResult && (
              <div
                className={`p-3 rounded-sm text-xs font-semibold border ${
                  importResult.ok
                    ? 'bg-[#e8f5e9] border-[#c8e6c9] text-[#2e7d32]'
                    : 'bg-[#ffebee] border-[#ffcdd2] text-[#c62828]'
                }`}
              >
                {importResult.message}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(
              [
                {
                  target: 'products',
                  title: 'Products Sheet (products)',
                  count: `${products.length} products`,
                  hint: 'Columns: id, name, MRP, Selling Price, size, stock, image, category, color, video, Product Code',
                },
                {
                  target: 'orders',
                  title: 'Orders Sheet (orders)',
                  count: `${orders.length} order rows`,
                  hint: 'Columns: id, customer, phone, pincode, state, city, address, product, size, color, quantity, total, status, payment, payment_ref, delivery_ref, order_date, source',
                },
                {
                  target: 'reviews',
                  title: 'Reviews Sheet (Reviews)',
                  count: `${reviews.length} reviews`,
                  hint: 'Columns: order_id, customer, product, rating, review, date',
                },
                {
                  target: 'pos_sales',
                  title: 'POS Sales Sheet (pos_sales)',
                  count: `${posSales.length} POS rows`,
                  hint: 'Columns: bill_id, date, customer, phone, product_code, product, size, color, qty, unit_price, total, payment',
                },
              ] as const
            ).map((sheet) => (
              <div key={sheet.target} className="fk-card p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-[#212121]">{sheet.title}</h4>
                  <span className="text-xs font-semibold text-[#2874F0] tabular-nums">
                    {sheet.count}
                  </span>
                </div>
                <p className="text-[11px] text-[#878787] leading-relaxed">{sheet.hint}</p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <label className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {importBusy === sheet.target ? 'Importing...' : 'Upload CSV'}
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      disabled={importBusy !== null}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setImportBusy(sheet.target);
                        setImportResult(null);
                        try {
                          const csvText = await file.text();
                          const resp = await fetch('/api/import/csv', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              target: sheet.target,
                              csvText,
                              mode: importMode,
                            }),
                          });
                          const data = await resp.json();
                          if (!resp.ok) {
                            setImportResult({
                              ok: false,
                              message: data.error || 'CSV import failed.',
                            });
                          } else {
                            let newArrivalsAdded = Array.isArray(data.newArrivalCodes)
                              ? data.newArrivalCodes.length
                              : 0;
                            if (isFirestoreAdmin) {
                              if (sheet.target === 'products' && Array.isArray(data.products)) {
                                const res = await syncStoreSnapshotToFirestore({
                                  products: data.products,
                                  existingProducts: products,
                                });
                                newArrivalsAdded = res.newArrivalCount;
                              } else if (sheet.target === 'orders') {
                                const rows = await fetch('/api/orders').then((r) => r.json());
                                await syncStoreSnapshotToFirestore({
                                  orders: rows,
                                  existingProducts: products,
                                });
                              } else if (sheet.target === 'reviews') {
                                const rows = await fetch('/api/reviews').then((r) => r.json());
                                await syncStoreSnapshotToFirestore({
                                  reviews: rows,
                                  existingProducts: products,
                                });
                              } else if (sheet.target === 'pos_sales') {
                                const rows = await fetch('/api/pos/sales').then((r) => r.json());
                                await syncStoreSnapshotToFirestore({
                                  posSales: rows,
                                  existingProducts: products,
                                });
                              }
                            }

                            const arrivalMsg =
                              sheet.target === 'products' && newArrivalsAdded > 0
                                ? ` ${newArrivalsAdded} new item(s) marked as New Arrivals.`
                                : '';
                            setImportResult({
                              ok: true,
                              message: `Imported ${data.importedCount} ${sheet.target} rows (${data.totalCount} total now in store).${arrivalMsg}`,
                            });
                            await onRefreshStore();
                            await loadAdminData();
                          }
                        } catch {
                          setImportResult({
                            ok: false,
                            message: 'Failed to read or upload CSV file.',
                          });
                        } finally {
                          setImportBusy(null);
                        }
                      }}
                      className="hidden"
                    />
                  </label>

                  <a
                    href={`/api/export/${sheet.target}`}
                    download={`sajai_tomay_${sheet.target}.csv`}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] text-[#212121] text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download CSV Backup
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= GOOGLE PLAY STORE & ANDROID APP ================= */}
      {activeTab === 'playstore' && (
        <div className="space-y-4">
          <div className="fk-card p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#f0f2f5] pb-3">
              <div>
                <h3 className="text-base font-bold text-[#212121] flex items-center gap-2">
                  <Smartphone className="w-5 h-5 text-[#2874F0]" />
                  Google Play Store Android App Setup (TWA)
                </h3>
                <p className="text-xs text-[#878787] mt-1 leading-relaxed">
                  Sajai Tomay is built as a Google Play–ready Progressive Web App (PWA) with standalone mobile UI, offline service worker, and Android launcher icons. Package your live storefront URL as a Google Play <strong>.aab (Android App Bundle)</strong> in minutes using Trusted Web Activity (TWA).
                </p>
              </div>
              <a
                href="https://www.pwabuilder.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open PWABuilder
              </a>
            </div>

            {/* Readiness Checklist */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-sm border border-[#c8e6c9] bg-[#e8f5e9] p-3">
                <div className="font-bold text-[#2e7d32]">Web App Manifest</div>
                <div className="text-[11px] text-[#2e7d32]/90 mt-0.5">
                  Configured at /manifest.json (standalone display)
                </div>
              </div>
              <div className="rounded-sm border border-[#c8e6c9] bg-[#e8f5e9] p-3">
                <div className="font-bold text-[#2e7d32]">Android App Icons</div>
                <div className="text-[11px] text-[#2e7d32]/90 mt-0.5">
                  192×192, 512×512 &amp; Maskable PNGs ready
                </div>
              </div>
              <div className="rounded-sm border border-[#c8e6c9] bg-[#e8f5e9] p-3">
                <div className="font-bold text-[#2e7d32]">Offline Service Worker</div>
                <div className="text-[11px] text-[#2e7d32]/90 mt-0.5">
                  Active caching + install prompt ready
                </div>
              </div>
              <div
                className={`rounded-sm border p-3 ${
                  androidShaText.trim()
                    ? 'border-[#c8e6c9] bg-[#e8f5e9]'
                    : 'border-[#ffe082] bg-[#fff8e1]'
                }`}
              >
                <div
                  className={`font-bold ${
                    androidShaText.trim() ? 'text-[#2e7d32]' : 'text-[#b26a00]'
                  }`}
                >
                  Digital Asset Links
                </div>
                <div
                  className={`text-[11px] mt-0.5 ${
                    androidShaText.trim() ? 'text-[#2e7d32]/90' : 'text-[#b26a00]/90'
                  }`}
                >
                  {androidShaText.trim()
                    ? 'SHA-256 fingerprint verified'
                    : 'Add SHA-256 after Play upload'}
                </div>
              </div>
            </div>

            {/* Step-by-Step Guide */}
            <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-4 space-y-3">
              <div className="text-xs font-bold text-[#212121] uppercase tracking-wide">
                Steps to Publish on Google Play Store
              </div>
              <ol className="text-xs text-[#212121] space-y-2.5 list-decimal pl-4 leading-relaxed">
                <li>
                  <strong>Make sure your AI Studio app is Published/Shared</strong>, then copy your public storefront URL:{' '}
                  <code className="bg-white border border-[#e0e4ea] px-1.5 py-0.5 rounded-xs text-[#2874F0] font-mono select-all">
                    {customerStoreUrl}
                  </code>
                </li>
                <li>
                  Open{' '}
                  <a
                    href="https://www.pwabuilder.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#2874F0] font-semibold underline"
                  >
                    pwabuilder.com
                  </a>
                  , paste the storefront URL, click <strong>Package for Stores → Android</strong>, set Package ID to{' '}
                  <code className="bg-white border border-[#e0e4ea] px-1.5 py-0.5 rounded-xs font-mono">
                    {androidPkg || 'com.sajaitomay.store'}
                  </code>
                  , and download your signed <strong>Android App Bundle (.aab)</strong>.
                </li>
                <li>
                  Sign in to{' '}
                  <a
                    href="https://play.google.com/console"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#2874F0] font-semibold underline"
                  >
                    Google Play Console
                  </a>{' '}
                  (one-time $25 Google developer registration), upload the <strong>.aab</strong> file, app icon (<code className="font-mono">/pwa-512x512.png</code>), and store screenshots, then submit for review.
                </li>
                <li>
                  In Play Console → <strong>Setup → App integrity → App signing</strong>, copy your <strong>SHA-256 certificate fingerprint</strong> and save it below so Android opens Sajai Tomay full-screen without any Chrome address bar.
                </li>
              </ol>
            </div>
          </div>

          {/* Digital Asset Links Configuration Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setAndroidSaving(true);
              setAndroidSaveMsg(null);
              try {
                const resp = await fetch('/api/android/assetlinks-config', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    packageName: androidPkg.trim(),
                    sha256Text: androidShaText,
                  }),
                });
                const data = await resp.json();
                if (!resp.ok) {
                  throw new Error(data.error || 'Could not save Digital Asset Links.');
                }
                setAndroidSaveMsg({
                  ok: true,
                  text: `Saved Digital Asset Links for ${data.config.packageName}. Live verification active at /.well-known/assetlinks.json`,
                });
              } catch (err) {
                setAndroidSaveMsg({
                  ok: false,
                  text:
                    err instanceof Error
                      ? err.message
                      : 'Failed saving Digital Asset Links.',
                });
              } finally {
                setAndroidSaving(false);
              }
            }}
            className="fk-card p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f2f5] pb-2">
              <div>
                <h4 className="text-sm font-bold text-[#212121]">
                  Digital Asset Links Verification (Removes Browser URL Bar in Android App)
                </h4>
                <p className="text-[11px] text-[#878787]">
                  Served automatically at{' '}
                  <a
                    href="/.well-known/assetlinks.json"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#2874F0] underline font-mono"
                  >
                    /.well-known/assetlinks.json
                  </a>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Android Package ID
                </label>
                <input
                  type="text"
                  required
                  value={androidPkg}
                  onChange={(e) => setAndroidPkg(e.target.value)}
                  placeholder="com.sajaitomay.store"
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm font-mono focus:outline-none focus:border-[#2874F0]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#878787] mb-1">
                  Google Play SHA-256 Certificate Fingerprint(s)
                </label>
                <textarea
                  rows={2}
                  value={androidShaText}
                  onChange={(e) => setAndroidShaText(e.target.value)}
                  placeholder="AA:BB:CC:DD:... (32 hex pairs from Play Console → App Signing)"
                  className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-xs font-mono focus:outline-none focus:border-[#2874F0]"
                />
              </div>
            </div>

            {androidSaveMsg && (
              <div
                className={`p-3 rounded-sm text-xs font-semibold border ${
                  androidSaveMsg.ok
                    ? 'bg-[#e8f5e9] border-[#c8e6c9] text-[#2e7d32]'
                    : 'bg-[#ffebee] border-[#ffcdd2] text-[#c62828]'
                }`}
              >
                {androidSaveMsg.text}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={androidSaving}
                className="px-5 py-2.5 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white font-bold text-xs cursor-pointer disabled:opacity-60"
              >
                {androidSaving ? 'Saving...' : 'Save Asset Links Verification'}
              </button>
              <a
                href="/.well-known/assetlinks.json"
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2.5 rounded-sm border border-[#e0e4ea] bg-white hover:border-[#2874F0] text-[#212121] font-semibold text-xs"
              >
                Inspect assetlinks.json
              </a>
            </div>
          </form>
        </div>
      )}

      {/* Explicit Confirmation Dialog for Top Sync Bar */}
      {confirmHeaderSyncOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-header-sheet-sync"
        >
          <div className="bg-white rounded-sm border border-[#e0e4ea] shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <ArrowLeftRight className="w-6 h-6 text-[#388E3C] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4
                  id="confirm-header-sheet-sync"
                  className="text-base font-bold text-[#212121]"
                >
                  Sync Orders &amp; Stock to &ldquo;{sheetsMeta?.spreadsheetTitle || 'SajaiTomayDB'}&rdquo;?
                </h4>
                <p className="text-xs text-[#878787] leading-relaxed tabular-nums">
                  This will write all missing App/Web orders (including {orders.length} current Cloud orders &amp; their sources) and reconciled live stock quantities ({products.length} SKUs) into your Google Sheet without creating duplicate rows or overwriting extra QR columns.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmHeaderSyncOpen(false)}
                className="px-4 py-2 rounded-sm border border-[#e0e4ea] bg-white text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmHeaderSyncOpen(false);
                  executeGlobalSheetMerge(false);
                }}
                className="px-5 py-2 rounded-sm bg-[#388E3C] hover:bg-[#2e7d32] text-white text-xs font-bold cursor-pointer"
              >
                Confirm &amp; Sync to Excel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
