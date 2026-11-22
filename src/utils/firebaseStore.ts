import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  Banner,
  CampaignSettings,
  CartItem,
  Category,
  CategoryDiscountRule,
  LastPosInvoice,
  Order,
  OrderStatus,
  PosCartItem,
  PosSale,
  Product,
  Review,
} from '../types';
import { auth, db, testFirestoreConnection } from './firebaseClient';
import {
  DEFAULT_CAMPAIGN_SETTINGS,
  getEffectivePricing,
} from './festiveEngine';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function toValidDocId(raw: string, fallbackPrefix = 'DOC'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now()}`;
}

function clampStr(val: unknown, max: number): string {
  return String(val ?? '').slice(0, max);
}

function formatDate(d = new Date()): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateTime(d = new Date()): string {
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${formatDate(d)} ${hh}:${mi}:${ss}`;
}

function normalizeSize(size: string | undefined): string {
  const s = String(size || 'NA').trim();
  return s === '' || s === 'Default' || s === '—' ? 'NA' : s;
}

const CATEGORY_FALLBACK_IMAGES: Record<string, string> = {
  saree: '/images/S002.jpg',
  sarees: '/images/S002.jpg',
  'dress women': '/images/S001.jpg',
  jewellery: '/images/J002.jpg',
};

export function buildCategoriesFromProducts(items: Product[]): Category[] {
  const map = new Map<string, string>();
  for (const p of items) {
    const cat = String(p.category || '').trim();
    if (!cat || cat === 'Others') continue;
    const firstImg =
      p.image.split('|||')[0]?.split(',')[0]?.trim() ||
      CATEGORY_FALLBACK_IMAGES[cat.toLowerCase()] ||
      '/images/logo.png';
    if (!map.has(cat)) {
      map.set(cat, firstImg);
    } else if (map.get(cat)?.startsWith('/images/') && p.image.trim()) {
      const realFirst = p.image.split('|||')[0]?.split(',')[0]?.trim();
      if (realFirst) map.set(cat, realFirst);
    }
  }
  return Array.from(map.entries()).map(([category, image]) => ({
    category,
    image,
  }));
}

export function toProductDocPayload(
  p: Product,
  overrides?: { isNewArrival?: boolean; addedAt?: string }
) {
  const code = toValidDocId(
    (p.productCode || `ST${String(p.id || 1).padStart(4, '0')}`).toUpperCase(),
    'ST'
  );
  const sellingPrice = Math.max(0, Math.round(Number(p.sellingPrice) || 0));
  const mrp = Math.max(sellingPrice, Math.round(Number(p.mrp) || sellingPrice));
  return {
    id: Math.max(1, Math.round(Number(p.id) || 1)),
    productCode: clampStr(code, 64),
    name: clampStr(String(p.name || 'Boutique Item').trim() || 'Boutique Item', 300),
    mrp,
    sellingPrice,
    size: clampStr(normalizeSize(p.size), 64),
    stock: Math.min(100000, Math.max(0, Math.round(Number(p.stock) || 0))),
    image: clampStr(String(p.image || '').trim(), 500000),
    category: clampStr(String(p.category || 'Others').trim() || 'Others', 100),
    color: clampStr(String(p.color || 'Default').trim() || 'Default', 100),
    video: clampStr(String(p.video || '').trim(), 1000),
    isNewArrival:
      overrides?.isNewArrival !== undefined
        ? Boolean(overrides.isNewArrival)
        : Boolean(p.isNewArrival),
    addedAt: clampStr(
      overrides?.addedAt ?? p.addedAt ?? new Date().toISOString(),
      64
    ),
    updatedAt: serverTimestamp(),
  };
}

export function subscribePublicStorefront(callbacks: {
  onProducts: (products: Product[], fromFirestore: boolean) => void;
  onBanners: (banners: Banner[]) => void;
  onCampaign?: (campaign: CampaignSettings) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  testFirestoreConnection();

  const unsubProducts = onSnapshot(
    collection(db, 'products'),
    (snap) => {
      const list: Product[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: Number(data.id || 0),
            productCode: String(data.productCode || d.id),
            name: String(data.name || ''),
            mrp: Number(data.mrp || 0),
            sellingPrice: Number(data.sellingPrice || 0),
            size: String(data.size || 'NA'),
            stock: Number(data.stock || 0),
            image: String(data.image || ''),
            category: String(data.category || 'Others'),
            color: String(data.color || 'Default'),
            video: String(data.video || ''),
            isNewArrival: Boolean(data.isNewArrival),
            addedAt: String(data.addedAt || ''),
          };
        })
        .sort((a, b) => a.id - b.id);
      callbacks.onProducts(list, list.length > 0);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'products');
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  const unsubBanners = onSnapshot(
    collection(db, 'banners'),
    (snap) => {
      const list: Banner[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: Number(data.id || 0),
            image: String(data.image || ''),
            title: data.title ? String(data.title) : undefined,
          };
        })
        .sort((a, b) => a.id - b.id);
      if (list.length > 0) callbacks.onBanners(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'banners');
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  const unsubCampaign = onSnapshot(
    doc(db, 'store_meta', 'campaign'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      callbacks.onCampaign?.({
        mode:
          d.mode === 'manual' || d.mode === 'off' ? d.mode : 'auto',
        selectedFestiveId: String(
          d.selectedFestiveId || DEFAULT_CAMPAIGN_SETTINGS.selectedFestiveId
        ),
        autoUpgradeBanner:
          d.autoUpgradeBanner !== undefined ? Boolean(d.autoUpgradeBanner) : true,
        extraDiscountPercent: Math.min(
          50,
          Math.max(0, Number(d.extraDiscountPercent) || 0)
        ),
        extraDiscountCategory: String(d.extraDiscountCategory || 'All'),
        customHeadline: String(d.customHeadline || ''),
        customSubtitle: String(d.customSubtitle || ''),
      });
    },
    () => {
      // Optional campaign doc may not exist yet until Admin configures it
    }
  );

  return () => {
    unsubProducts();
    unsubBanners();
    unsubCampaign();
  };
}

export async function saveCampaignSettingsInFirestore(
  settings: CampaignSettings
): Promise<void> {
  try {
    await setDoc(doc(db, 'store_meta', 'campaign'), {
      mode: settings.mode,
      selectedFestiveId: clampStr(settings.selectedFestiveId || 'wedding_festive', 64),
      autoUpgradeBanner: Boolean(settings.autoUpgradeBanner),
      extraDiscountPercent: Math.min(
        50,
        Math.max(0, Math.round(Number(settings.extraDiscountPercent) || 0))
      ),
      extraDiscountCategory: clampStr(
        settings.extraDiscountCategory || 'All',
        100
      ),
      customHeadline: clampStr(settings.customHeadline || '', 140),
      customSubtitle: clampStr(settings.customSubtitle || '', 240),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'store_meta/campaign');
  }
}

export function subscribeAdminCollections(callbacks: {
  onOrders: (orders: Order[]) => void;
  onReviews: (reviews: Review[]) => void;
  onPosSales: (sales: PosSale[]) => void;
  onError?: (err: Error) => void;
}): Unsubscribe {
  const unsubOrders = onSnapshot(
    collection(db, 'orders'),
    (snap) => {
      const list: Order[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            docId: d.id,
            rowId: Number(data.rowId || 0),
            id: Number(data.id || 0),
            customer: String(data.customer || ''),
            phone: String(data.phone || ''),
            pincode: String(data.pincode || ''),
            state: String(data.state || ''),
            city: String(data.city || ''),
            address: String(data.address || ''),
            product: String(data.product || ''),
            size: String(data.size || 'NA'),
            color: String(data.color || 'Default'),
            quantity: Number(data.quantity || 1),
            total: Number(data.total || 0),
            status: (data.status || 'Pending') as OrderStatus,
            payment: (data.payment === 'Yes' ? 'Yes' : 'No') as 'Yes' | 'No',
            paymentRef: String(data.paymentRef || ''),
            deliveryRef: String(data.deliveryRef || ''),
            orderDate: String(data.orderDate || ''),
            source: data.source
              ? String(data.source)
              : String(data.deliveryRef || '').includes('Walk-in POS')
              ? 'POS Walk-in'
              : 'Streamlit',
          };
        })
        .sort((a, b) => b.rowId - a.rowId);
      callbacks.onOrders(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'orders');
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  const unsubReviews = onSnapshot(
    collection(db, 'reviews'),
    (snap) => {
      const list: Review[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          orderId: Number(data.orderId || 0),
          customer: String(data.customer || ''),
          product: String(data.product || ''),
          rating: Number(data.rating || 5),
          review: String(data.review || ''),
          date: String(data.date || ''),
        };
      });
      callbacks.onReviews(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'reviews');
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  const unsubPos = onSnapshot(
    collection(db, 'pos_sales'),
    (snap) => {
      const list: PosSale[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          billId: String(data.billId || ''),
          date: String(data.date || ''),
          customer: String(data.customer || ''),
          phone: String(data.phone || ''),
          productCode: String(data.productCode || ''),
          product: String(data.product || ''),
          size: String(data.size || 'NA'),
          color: String(data.color || 'Default'),
          qty: Number(data.qty || 1),
          unitPrice: Number(data.unitPrice || 0),
          total: Number(data.total || 0),
          payment: String(data.payment || 'Cash'),
        };
      });
      callbacks.onPosSales(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'pos_sales');
      } catch (e) {
        callbacks.onError?.(e as Error);
      }
    }
  );

  return () => {
    unsubOrders();
    unsubReviews();
    unsubPos();
  };
}

async function commitInChunks(
  operations: Array<(batch: ReturnType<typeof writeBatch>) => void>
) {
  const CHUNK_SIZE = 380;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = operations.slice(i, i + CHUNK_SIZE);
    for (const op of slice) op(batch);
    await batch.commit();
  }
}

/**
 * Seeds Firestore once from initial server JSON when Admin first connects.
 * Marks newest 12 items as New Arrivals if none are tagged yet.
 */
export async function ensureFirestoreSeededFromServer(): Promise<{
  seeded: boolean;
  productsCount: number;
}> {
  try {
    const existingSnap = await getDocs(collection(db, 'products'));
    const countersSnap = await getDoc(doc(db, 'store_meta', 'counters'));

    if (!existingSnap.empty && countersSnap.exists()) {
      return { seeded: false, productsCount: existingSnap.size };
    }

    const [storeRes, ordersRes, reviewsRes, posRes] = await Promise.all([
      fetch('/api/storefront'),
      fetch('/api/orders'),
      fetch('/api/reviews'),
      fetch('/api/pos/sales'),
    ]);

    const storeData = storeRes.ok
      ? ((await storeRes.json()) as { products?: Product[]; banners?: Banner[] })
      : { products: [], banners: [] };
    const serverProducts = Array.isArray(storeData.products) ? storeData.products : [];
    const serverBanners = Array.isArray(storeData.banners) ? storeData.banners : [];
    const serverOrders: Order[] = ordersRes.ok ? await ordersRes.json() : [];
    const serverReviews: Review[] = reviewsRes.ok ? await reviewsRes.json() : [];
    const serverPos: PosSale[] = posRes.ok ? await posRes.json() : [];

    const maxProdId = serverProducts.reduce((m, p) => Math.max(m, p.id), 0);
    const maxOrderId = serverOrders.reduce((m, o) => Math.max(m, o.id), 0);
    const maxOrderRowId = serverOrders.reduce((m, o) => Math.max(m, o.rowId), 0);
    const maxPosBillNo = serverPos.reduce((m, s) => {
      const n = parseInt(String(s.billId || '').replace(/\D/g, ''), 10);
      return Number.isFinite(n) ? Math.max(m, n) : m;
    }, 0);

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    if (existingSnap.empty) {
      const hasExplicitNew = serverProducts.some((p) => p.isNewArrival);
      for (const p of serverProducts) {
        const docId = toValidDocId(p.productCode.toUpperCase(), 'ST');
        const markNew = hasExplicitNew
          ? Boolean(p.isNewArrival)
          : p.id > Math.max(0, maxProdId - 12);
        ops.push((b) =>
          b.set(
            doc(db, 'products', docId),
            toProductDocPayload(p, {
              isNewArrival: markNew,
              addedAt: p.addedAt || new Date().toISOString(),
            })
          )
        );
      }

      for (const banner of serverBanners) {
        const bId = toValidDocId(`BNR_${banner.id}`, 'BNR');
        ops.push((b) =>
          b.set(doc(db, 'banners', bId), {
            id: Math.max(1, Number(banner.id) || 1),
            image: clampStr(banner.image, 5000),
            title: clampStr(banner.title || '', 200),
          })
        );
      }

      const seenOrderIdx = new Map<number, number>();
      for (const o of serverOrders) {
        const idx = seenOrderIdx.get(o.id) || 0;
        seenOrderIdx.set(o.id, idx + 1);
        const orderDocId = toValidDocId(`ORD_${o.id}_${o.rowId}`, 'ORD');
        ops.push((b) =>
          b.set(doc(db, 'orders', orderDocId), {
            rowId: Math.max(1, Number(o.rowId) || idx + 1),
            id: Math.max(1, Number(o.id) || 1),
            customer: clampStr(o.customer || 'Customer', 120),
            phone: clampStr(o.phone || '0000000000', 20),
            pincode: clampStr(o.pincode || '', 12),
            state: clampStr(o.state || '', 80),
            city: clampStr(o.city || '', 80),
            address: clampStr(o.address || '-', 500),
            product: clampStr(o.product || 'Item', 300),
            size: clampStr(normalizeSize(o.size), 64),
            color: clampStr(o.color || 'Default', 100),
            quantity: Math.min(100, Math.max(1, Number(o.quantity) || 1)),
            total: Math.max(0, Number(o.total) || 0),
            status: o.status || 'Pending',
            payment: o.payment === 'Yes' ? 'Yes' : 'No',
            paymentRef: clampStr(o.paymentRef || '', 120),
            deliveryRef: clampStr(o.deliveryRef || '', 200),
            orderDate: clampStr(o.orderDate || formatDate(), 40),
            source: clampStr(
              o.source ||
                (String(o.deliveryRef || '').includes('Walk-in POS')
                  ? 'POS Walk-in'
                  : 'Streamlit'),
              40
            ),
            createdAt: serverTimestamp(),
          })
        );
        if (/^\d{10}$/.test(String(o.phone || '').trim())) {
          const trackId = toValidDocId(`${o.phone.trim()}_${o.id}_${idx}`, 'TRK');
          ops.push((b) =>
            b.set(doc(db, 'order_tracking', trackId), {
              orderId: Math.max(1, Number(o.id) || 1),
              customer: clampStr(o.customer || 'Customer', 120),
              product: clampStr(o.product || 'Item', 300),
              size: clampStr(normalizeSize(o.size), 64),
              color: clampStr(o.color || 'Default', 100),
              quantity: Math.min(100, Math.max(1, Number(o.quantity) || 1)),
              total: Math.max(0, Number(o.total) || 0),
              status: o.status || 'Pending',
              payment: o.payment === 'Yes' ? 'Yes' : 'No',
              deliveryRef: clampStr(o.deliveryRef || '', 200),
              orderDate: clampStr(o.orderDate || formatDate(), 40),
              updatedAt: serverTimestamp(),
            })
          );
        }
      }

      for (let i = 0; i < serverReviews.length; i++) {
        const r = serverReviews[i];
        const revId = toValidDocId(`REV_${r.orderId}_${i}`, 'REV');
        ops.push((b) =>
          b.set(doc(db, 'reviews', revId), {
            orderId: Math.max(1, Number(r.orderId) || 1),
            customer: clampStr(r.customer || '', 120),
            product: clampStr(r.product || 'Item', 300),
            rating: Math.min(5, Math.max(1, Number(r.rating) || 5)),
            review: clampStr(r.review || '', 1500),
            date: clampStr(r.date || formatDate(), 40),
            createdAt: serverTimestamp(),
          })
        );
      }

      for (let i = 0; i < serverPos.length; i++) {
        const s = serverPos[i];
        const saleId = toValidDocId(`POS_${s.billId}_${s.productCode}_${i}`, 'POS');
        ops.push((b) =>
          b.set(doc(db, 'pos_sales', saleId), {
            billId: clampStr(s.billId || `POS${i + 1}`, 64),
            date: clampStr(s.date || formatDateTime(), 40),
            customer: clampStr(s.customer || 'Walk-in Customer', 120),
            phone: clampStr(s.phone || '', 20),
            productCode: clampStr(s.productCode || 'ITEM', 64),
            product: clampStr(s.product || 'Item', 300),
            size: clampStr(normalizeSize(s.size), 64),
            color: clampStr(s.color || 'Default', 100),
            qty: Math.min(1000, Math.max(1, Number(s.qty) || 1)),
            unitPrice: Math.max(0, Number(s.unitPrice) || 0),
            total: Math.max(0, Number(s.total) || 0),
            payment: clampStr(s.payment || 'Cash', 64),
            createdAt: serverTimestamp(),
          })
        );
      }
    }

    if (!countersSnap.exists()) {
      ops.push((b) =>
        b.set(doc(db, 'store_meta', 'counters'), {
          lastOrderId: maxOrderId,
          lastOrderRowId: maxOrderRowId,
          lastPosBillNo: maxPosBillNo,
          lastProductId: maxProdId,
          updatedAt: serverTimestamp(),
        })
      );
    }

    if (ops.length > 0) {
      await commitInChunks(ops);
    }
    return { seeded: true, productsCount: serverProducts.length };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'products/store_meta');
  }
}

/**
 * Syncs newly pulled/imported Google Sheet rows straight into Firestore.
 * Automatically tags any brand-new SKU (not already in Firestore) with `isNewArrival: true`.
 */
export async function syncStoreSnapshotToFirestore(params: {
  products?: Product[];
  orders?: Order[];
  reviews?: Review[];
  posSales?: PosSale[];
  banners?: Banner[];
  existingProducts: Product[];
}): Promise<{ newArrivalCount: number }> {
  try {
    const existingByCode = new Map<string, Product>();
    for (const ep of params.existingProducts) {
      existingByCode.set(ep.productCode.trim().toUpperCase(), ep);
    }

    const nowIso = new Date().toISOString();
    let newArrivalCount = 0;
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    if (params.products && params.products.length > 0) {
      const incomingCodes = new Set<string>();
      for (const p of params.products) {
        const codeUpper = toValidDocId(p.productCode.toUpperCase(), 'ST');
        incomingCodes.add(codeUpper);
        const prev = existingByCode.get(codeUpper);
        const isBrandNew = !prev;
        if (isBrandNew) newArrivalCount++;
        const isNewArrival = isBrandNew
          ? true
          : prev?.isNewArrival ?? Boolean(p.isNewArrival);
        const addedAt = isBrandNew ? nowIso : prev?.addedAt || p.addedAt || nowIso;

        ops.push((b) =>
          b.set(
            doc(db, 'products', codeUpper),
            toProductDocPayload(p, { isNewArrival, addedAt })
          )
        );
      }

      // Remove SKUs that are no longer in the replaced catalog
      for (const prevCode of existingByCode.keys()) {
        if (!incomingCodes.has(prevCode)) {
          ops.push((b) => b.delete(doc(db, 'products', toValidDocId(prevCode, 'ST'))));
        }
      }
    }

    if (params.banners && params.banners.length > 0) {
      for (const banner of params.banners) {
        const bId = toValidDocId(`BNR_${banner.id}`, 'BNR');
        ops.push((b) =>
          b.set(doc(db, 'banners', bId), {
            id: Math.max(1, Number(banner.id) || 1),
            image: clampStr(banner.image, 5000),
            title: clampStr(banner.title || '', 200),
          })
        );
      }
    }

    if (params.orders && params.orders.length > 0) {
      const seenOrderIdx = new Map<number, number>();
      for (const o of params.orders) {
        const idx = seenOrderIdx.get(o.id) || 0;
        seenOrderIdx.set(o.id, idx + 1);
        const orderDocId = toValidDocId(`ORD_${o.id}_${o.rowId}`, 'ORD');
        ops.push((b) =>
          b.set(doc(db, 'orders', orderDocId), {
            rowId: Math.max(1, Number(o.rowId) || idx + 1),
            id: Math.max(1, Number(o.id) || 1),
            customer: clampStr(o.customer || 'Customer', 120),
            phone: clampStr(o.phone || '0000000000', 20),
            pincode: clampStr(o.pincode || '', 12),
            state: clampStr(o.state || '', 80),
            city: clampStr(o.city || '', 80),
            address: clampStr(o.address || '-', 500),
            product: clampStr(o.product || 'Item', 300),
            size: clampStr(normalizeSize(o.size), 64),
            color: clampStr(o.color || 'Default', 100),
            quantity: Math.min(100, Math.max(1, Number(o.quantity) || 1)),
            total: Math.max(0, Number(o.total) || 0),
            status: o.status || 'Pending',
            payment: o.payment === 'Yes' ? 'Yes' : 'No',
            paymentRef: clampStr(o.paymentRef || '', 120),
            deliveryRef: clampStr(o.deliveryRef || '', 200),
            orderDate: clampStr(o.orderDate || formatDate(), 40),
            source: clampStr(
              o.source ||
                (String(o.deliveryRef || '').includes('Walk-in POS')
                  ? 'POS Walk-in'
                  : 'Streamlit'),
              40
            ),
            createdAt: serverTimestamp(),
          })
        );
        if (/^\d{10}$/.test(String(o.phone || '').trim())) {
          const trackId = toValidDocId(`${o.phone.trim()}_${o.id}_${idx}`, 'TRK');
          ops.push((b) =>
            b.set(doc(db, 'order_tracking', trackId), {
              orderId: Math.max(1, Number(o.id) || 1),
              customer: clampStr(o.customer || 'Customer', 120),
              product: clampStr(o.product || 'Item', 300),
              size: clampStr(normalizeSize(o.size), 64),
              color: clampStr(o.color || 'Default', 100),
              quantity: Math.min(100, Math.max(1, Number(o.quantity) || 1)),
              total: Math.max(0, Number(o.total) || 0),
              status: o.status || 'Pending',
              payment: o.payment === 'Yes' ? 'Yes' : 'No',
              deliveryRef: clampStr(o.deliveryRef || '', 200),
              orderDate: clampStr(o.orderDate || formatDate(), 40),
              updatedAt: serverTimestamp(),
            })
          );
        }
      }
    }

    if (params.reviews && params.reviews.length > 0) {
      for (let i = 0; i < params.reviews.length; i++) {
        const r = params.reviews[i];
        const revId = toValidDocId(`REV_${r.orderId}_${i}`, 'REV');
        ops.push((b) =>
          b.set(doc(db, 'reviews', revId), {
            orderId: Math.max(1, Number(r.orderId) || 1),
            customer: clampStr(r.customer || '', 120),
            product: clampStr(r.product || 'Item', 300),
            rating: Math.min(5, Math.max(1, Number(r.rating) || 5)),
            review: clampStr(r.review || '', 1500),
            date: clampStr(r.date || formatDate(), 40),
            createdAt: serverTimestamp(),
          })
        );
      }
    }

    if (params.posSales && params.posSales.length > 0) {
      for (let i = 0; i < params.posSales.length; i++) {
        const s = params.posSales[i];
        const saleId = toValidDocId(`POS_${s.billId}_${s.productCode}_${i}`, 'POS');
        ops.push((b) =>
          b.set(doc(db, 'pos_sales', saleId), {
            billId: clampStr(s.billId || `POS${i + 1}`, 64),
            date: clampStr(s.date || formatDateTime(), 40),
            customer: clampStr(s.customer || 'Walk-in Customer', 120),
            phone: clampStr(s.phone || '', 20),
            productCode: clampStr(s.productCode || 'ITEM', 64),
            product: clampStr(s.product || 'Item', 300),
            size: clampStr(normalizeSize(s.size), 64),
            color: clampStr(s.color || 'Default', 100),
            qty: Math.min(1000, Math.max(1, Number(s.qty) || 1)),
            unitPrice: Math.max(0, Number(s.unitPrice) || 0),
            total: Math.max(0, Number(s.total) || 0),
            payment: clampStr(s.payment || 'Cash', 64),
            createdAt: serverTimestamp(),
          })
        );
      }
    }

    const countersSnap = await getDoc(doc(db, 'store_meta', 'counters'));
    const cur = countersSnap.exists() ? countersSnap.data() : {};
    const maxProdId = Math.max(
      Number(cur.lastProductId || 0),
      ...(params.products || []).map((p) => p.id)
    );
    const maxOrderId = Math.max(
      Number(cur.lastOrderId || 0),
      ...(params.orders || []).map((o) => o.id)
    );
    const maxOrderRowId = Math.max(
      Number(cur.lastOrderRowId || 0),
      ...(params.orders || []).map((o) => o.rowId)
    );
    const maxPosBillNo = Math.max(
      Number(cur.lastPosBillNo || 0),
      ...(params.posSales || []).map((s) => {
        const n = parseInt(String(s.billId || '').replace(/\D/g, ''), 10);
        return Number.isFinite(n) ? n : 0;
      })
    );

    ops.push((b) =>
      b.set(doc(db, 'store_meta', 'counters'), {
        lastOrderId: maxOrderId,
        lastOrderRowId: maxOrderRowId,
        lastPosBillNo: maxPosBillNo,
        lastProductId: maxProdId,
        updatedAt: serverTimestamp(),
      })
    );

    await commitInChunks(ops);
    return { newArrivalCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'syncStoreSnapshotToFirestore');
  }
}

/**
 * Atomic real-time customer checkout in Firestore.
 * Verifies live stock and increments counters + deducts stock in one transaction.
 */
export async function placeCustomerOrderInFirestore(params: {
  customer: string;
  phone: string;
  pincode: string;
  state: string;
  city: string;
  address: string;
  items: CartItem[];
  campaign?: CampaignSettings | null;
  minOrderId?: number;
}): Promise<{ orderId: number }> {
  const countersRef = doc(db, 'store_meta', 'counters');
  const orderDate = formatDate();

  // Aggregate requested quantities per productCode doc
  const qtyByDocId = new Map<string, { qty: number; name: string }>();
  for (const item of params.items) {
    const docId = toValidDocId(item.product.productCode.toUpperCase(), 'ST');
    const prev = qtyByDocId.get(docId);
    qtyByDocId.set(docId, {
      qty: (prev?.qty || 0) + Math.max(1, Math.round(Number(item.qty) || 1)),
      name: item.product.name,
    });
  }

  try {
    return await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(countersRef);
      if (!counterSnap.exists()) {
        throw new Error('STORE_NOT_INITIALIZED');
      }
      const cData = counterSnap.data();
      const baseNextOrderId = Number(cData.lastOrderId || 0) + 1;
      const requestedMin = Number(params.minOrderId || 0);
      const nextOrderId =
        requestedMin >= baseNextOrderId && requestedMin <= baseNextOrderId + 9999
          ? requestedMin
          : baseNextOrderId;
      const startRowId = Number(cData.lastOrderRowId || 0) + 1;

      const productSnaps = new Map<string, number>();
      for (const [docId, reqInfo] of qtyByDocId.entries()) {
        const pSnap = await tx.get(doc(db, 'products', docId));
        if (!pSnap.exists()) {
          throw new Error(`Product ${reqInfo.name} is no longer available.`);
        }
        const liveStock = Number(pSnap.data().stock || 0);
        if (liveStock < reqInfo.qty) {
          throw new Error(
            `Insufficient stock for ${reqInfo.name} (Only ${liveStock} left right now)`
          );
        }
        productSnaps.set(docId, liveStock);
      }

      // All reads done — perform atomic writes
      tx.update(countersRef, {
        lastOrderId: nextOrderId,
        lastOrderRowId: startRowId + params.items.length - 1,
        updatedAt: serverTimestamp(),
      });

      for (const [docId, reqInfo] of qtyByDocId.entries()) {
        const liveStock = productSnaps.get(docId) || 0;
        tx.update(doc(db, 'products', docId), {
          stock: Math.max(0, liveStock - reqInfo.qty),
          updatedAt: serverTimestamp(),
        });
      }

      params.items.forEach((item, idx) => {
        const qty = Math.max(1, Math.round(Number(item.qty) || 1));
        const unitPrice = getEffectivePricing(item.product, params.campaign).finalPrice;
        const total = unitPrice * qty;
        const rowId = startRowId + idx;
        const size = normalizeSize(item.size);
        const color = String(item.selectedColor || 'Default');

        const orderDocId = toValidDocId(`ORD_${nextOrderId}_${rowId}`, 'ORD');
        tx.set(doc(db, 'orders', orderDocId), {
          rowId,
          id: nextOrderId,
          customer: clampStr(params.customer.trim(), 120),
          phone: clampStr(params.phone.trim(), 20),
          pincode: clampStr(params.pincode.trim(), 12),
          state: clampStr(params.state.trim(), 80),
          city: clampStr(params.city.trim(), 80),
          address: clampStr(params.address.trim(), 500),
          product: clampStr(item.product.name, 300),
          size: clampStr(size, 64),
          color: clampStr(color, 100),
          quantity: qty,
          total,
          status: 'Pending',
          payment: 'No',
          paymentRef: '',
          deliveryRef: '',
          orderDate,
          source: 'Web App',
          createdAt: serverTimestamp(),
        });

        const trackId = toValidDocId(
          `${params.phone.trim()}_${nextOrderId}_${idx}`,
          'TRK'
        );
        tx.set(doc(db, 'order_tracking', trackId), {
          orderId: nextOrderId,
          customer: clampStr(params.customer.trim(), 120),
          product: clampStr(item.product.name, 300),
          size: clampStr(size, 64),
          color: clampStr(color, 100),
          quantity: qty,
          total,
          status: 'Pending',
          payment: 'No',
          deliveryRef: '',
          orderDate,
          updatedAt: serverTimestamp(),
        });
      });

      return { orderId: nextOrderId };
    });
  } catch (err) {
    if (err instanceof Error && (err.message === 'STORE_NOT_INITIALIZED' || err.message.startsWith('Insufficient stock') || err.message.includes('no longer available'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'orders');
  }
}

export async function trackOrderInFirestore(
  phone: string,
  orderId: string
): Promise<Order[]> {
  const results: Order[] = [];
  const cleanPhone = phone.trim();
  const cleanOrderId = orderId.trim();
  if (!cleanPhone || !cleanOrderId) return [];

  try {
    for (let idx = 0; idx < 25; idx++) {
      const trackId = toValidDocId(`${cleanPhone}_${cleanOrderId}_${idx}`, 'TRK');
      const snap = await getDoc(doc(db, 'order_tracking', trackId));
      if (!snap.exists()) break;
      const d = snap.data();
      results.push({
        rowId: idx + 1,
        id: Number(d.orderId || cleanOrderId),
        customer: String(d.customer || ''),
        phone: cleanPhone,
        pincode: '',
        state: '',
        city: '',
        address: '',
        product: String(d.product || ''),
        size: String(d.size || 'NA'),
        color: String(d.color || 'Default'),
        quantity: Number(d.quantity || 1),
        total: Number(d.total || 0),
        status: (d.status || 'Pending') as OrderStatus,
        payment: d.payment === 'Yes' ? 'Yes' : 'No',
        paymentRef: '',
        deliveryRef: String(d.deliveryRef || ''),
        orderDate: String(d.orderDate || ''),
      });
    }
    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'order_tracking');
  }
}

export async function submitReviewInFirestore(params: {
  orderId: number;
  customer: string;
  product: string;
  rating: number;
  review: string;
}) {
  const revId = toValidDocId(
    `REV_${params.orderId}_${params.product.slice(0, 40)}`,
    'REV'
  );
  const ref = doc(db, 'reviews', revId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      throw new Error('Review already submitted');
    }
    await setDoc(ref, {
      orderId: Math.max(1, Number(params.orderId) || 1),
      customer: clampStr(params.customer || '', 120),
      product: clampStr(params.product, 300),
      rating: Math.min(5, Math.max(1, Number(params.rating) || 5)),
      review: clampStr(params.review || '', 1500),
      date: formatDate(),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'Review already submitted') {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, `reviews/${revId}`);
  }
}

export async function addProductInFirestore(product: Omit<Product, 'id'>): Promise<Product> {
  const countersRef = doc(db, 'store_meta', 'counters');
  const nowIso = new Date().toISOString();
  try {
    return await runTransaction(db, async (tx) => {
      const cSnap = await tx.get(countersRef);
      const cData = cSnap.exists()
        ? cSnap.data()
        : { lastOrderId: 0, lastOrderRowId: 0, lastPosBillNo: 0, lastProductId: 0 };
      const nextId = Number(cData.lastProductId || 0) + 1;
      const code = toValidDocId(
        (product.productCode || `ST${String(nextId).padStart(4, '0')}`).toUpperCase(),
        'ST'
      );
      const fullProduct: Product = {
        ...product,
        id: nextId,
        productCode: code,
        isNewArrival: true,
        addedAt: nowIso,
      };
      tx.set(doc(db, 'products', code), toProductDocPayload(fullProduct));
      tx.set(countersRef, {
        lastOrderId: Number(cData.lastOrderId || 0),
        lastOrderRowId: Number(cData.lastOrderRowId || 0),
        lastPosBillNo: Number(cData.lastPosBillNo || 0),
        lastProductId: nextId,
        updatedAt: serverTimestamp(),
      });
      return fullProduct;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'products');
  }
}

export async function updateProductStockInFirestore(
  productCode: string,
  newStock: number
) {
  const docId = toValidDocId(productCode.toUpperCase(), 'ST');
  try {
    await updateDoc(doc(db, 'products', docId), {
      stock: Math.min(100000, Math.max(0, Math.round(newStock))),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `products/${docId}`);
  }
}

export async function toggleProductNewArrivalInFirestore(
  productCode: string,
  isNewArrival: boolean
) {
  const docId = toValidDocId(productCode.toUpperCase(), 'ST');
  try {
    await updateDoc(doc(db, 'products', docId), {
      isNewArrival,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `products/${docId}`);
  }
}

export async function deleteProductInFirestore(productCode: string) {
  const docId = toValidDocId(productCode.toUpperCase(), 'ST');
  try {
    await deleteDoc(doc(db, 'products', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `products/${docId}`);
  }
}

export async function createPosInvoiceInFirestore(params: {
  items: PosCartItem[];
  customer: string;
  phone: string;
  payment: string;
}): Promise<LastPosInvoice> {
  const countersRef = doc(db, 'store_meta', 'counters');
  const posDate = formatDateTime();
  const walkinDate = formatDate();
  const walkinCustomer = params.customer.trim() || 'Walk-in Customer';
  const walkinPhone = params.phone.trim();
  const paymentMethod = params.payment || 'Cash';

  try {
    return await runTransaction(db, async (tx) => {
      const cSnap = await tx.get(countersRef);
      const cData = cSnap.exists()
        ? cSnap.data()
        : { lastOrderId: 0, lastOrderRowId: 0, lastPosBillNo: 0, lastProductId: 0 };

      const nextBillNo = Number(cData.lastPosBillNo || 0) + 1;
      const posBillId = `POS${String(nextBillNo).padStart(5, '0')}`;
      const walkinOrderId = Number(cData.lastOrderId || 0) + 1;
      const startRowId = Number(cData.lastOrderRowId || 0) + 1;

      const prodStocks = new Map<string, number>();
      for (const item of params.items) {
        const docId = toValidDocId(item.code.toUpperCase(), 'ST');
        const pSnap = await tx.get(doc(db, 'products', docId));
        const liveStock = pSnap.exists() ? Number(pSnap.data().stock || 0) : 0;
        if (!pSnap.exists() || liveStock < item.qty) {
          throw new Error(`Stock changed for ${item.code}. Please scan again.`);
        }
        prodStocks.set(docId, liveStock);
      }

      tx.set(countersRef, {
        lastOrderId: walkinOrderId,
        lastOrderRowId: startRowId + params.items.length - 1,
        lastPosBillNo: nextBillNo,
        lastProductId: Number(cData.lastProductId || 0),
        updatedAt: serverTimestamp(),
      });

      let grandTotal = 0;
      const invoiceItems: LastPosInvoice['items'] = [];

      params.items.forEach((item, idx) => {
        const docId = toValidDocId(item.code.toUpperCase(), 'ST');
        const liveStock = prodStocks.get(docId) || 0;
        const qty = Math.max(1, Math.round(Number(item.qty) || 1));
        const unitPrice = Math.max(0, Math.round(Number(item.unitPrice) || 0));
        const lineTotal = qty * unitPrice;
        grandTotal += lineTotal;

        tx.update(doc(db, 'products', docId), {
          stock: Math.max(0, liveStock - qty),
          updatedAt: serverTimestamp(),
        });

        const saleId = toValidDocId(`POS_${posBillId}_${docId}_${idx}`, 'POS');
        tx.set(doc(db, 'pos_sales', saleId), {
          billId: posBillId,
          date: posDate,
          customer: clampStr(walkinCustomer, 120),
          phone: clampStr(walkinPhone, 20),
          productCode: clampStr(docId, 64),
          product: clampStr(item.product.name, 300),
          size: clampStr(normalizeSize(item.product.size), 64),
          color: clampStr(item.product.color || 'Default', 100),
          qty,
          unitPrice,
          total: lineTotal,
          payment: clampStr(paymentMethod, 64),
          createdAt: serverTimestamp(),
        });

        const rowId = startRowId + idx;
        const orderDocId = toValidDocId(`ORD_${walkinOrderId}_${rowId}`, 'ORD');
        tx.set(doc(db, 'orders', orderDocId), {
          rowId,
          id: walkinOrderId,
          customer: clampStr(walkinCustomer, 120),
          phone: clampStr(walkinPhone || '-', 20),
          pincode: '-',
          state: '-',
          city: 'Walk-in Outlet',
          address: 'Sajai Tomay Outlet - Walk-in Sale',
          product: clampStr(item.product.name, 300),
          size: clampStr(normalizeSize(item.product.size), 64),
          color: clampStr(item.product.color || 'Default', 100),
          quantity: qty,
          total: lineTotal,
          status: 'Delivered',
          payment: 'Yes',
          paymentRef: clampStr(paymentMethod, 120),
          deliveryRef: clampStr(`Walk-in POS | ${posBillId}`, 200),
          orderDate: walkinDate,
          source: 'POS Walk-in',
          createdAt: serverTimestamp(),
        });

        invoiceItems.push({
          name: item.product.name,
          code: docId,
          qty,
          unitPrice,
          total: lineTotal,
        });
      });

      return {
        billId: posBillId,
        orderId: walkinOrderId,
        date: posDate,
        customer: walkinCustomer,
        phone: walkinPhone,
        payment: paymentMethod,
        total: grandTotal,
        items: invoiceItems,
      };
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('Stock changed')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, 'pos_sales');
  }
}

export async function updateOrderInFirestore(
  order: Order,
  updates: {
    payment: 'Yes' | 'No';
    paymentRef: string;
    deliveryRef: string;
    status: OrderStatus;
  },
  allProducts: Product[]
) {
  const orderDocId = order.docId || toValidDocId(`ORD_${order.id}_${order.rowId}`, 'ORD');
  const orderRef = doc(db, 'orders', orderDocId);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists()) {
        throw new Error('Order document not found in Firestore.');
      }

      // Check matching tracking docs before writes
      let matchedTrackRef: ReturnType<typeof doc> | null = null;
      if (/^\d{10}$/.test(String(order.phone || '').trim())) {
        for (let idx = 0; idx < 25; idx++) {
          const trackId = toValidDocId(`${order.phone.trim()}_${order.id}_${idx}`, 'TRK');
          const tRef = doc(db, 'order_tracking', trackId);
          const tSnap = await tx.get(tRef);
          if (!tSnap.exists()) break;
          if (
            String(tSnap.data().product) === String(order.product) &&
            String(tSnap.data().size) === normalizeSize(order.size)
          ) {
            matchedTrackRef = tRef;
            break;
          }
        }
      }

      const matchedProducts: Array<{ code: string; newStock: number }> = [];
      if (updates.status === 'Cancelled' && order.status !== 'Cancelled') {
        const orderSize = normalizeSize(order.size);
        for (const p of allProducts) {
          if (
            p.name === order.product &&
            normalizeSize(p.size) === orderSize &&
            String(p.color || 'Default') === String(order.color || 'Default')
          ) {
            const docId = toValidDocId(p.productCode.toUpperCase(), 'ST');
            const pSnap = await tx.get(doc(db, 'products', docId));
            if (pSnap.exists()) {
              matchedProducts.push({
                code: docId,
                newStock: Number(pSnap.data().stock || 0) + order.quantity,
              });
            }
          }
        }
      }

      tx.update(orderRef, {
        payment: updates.payment,
        paymentRef: clampStr(updates.paymentRef, 120),
        deliveryRef: clampStr(updates.deliveryRef, 200),
        status: updates.status,
      });

      if (matchedTrackRef) {
        tx.update(matchedTrackRef, {
          payment: updates.payment,
          deliveryRef: clampStr(updates.deliveryRef, 200),
          status: updates.status,
          updatedAt: serverTimestamp(),
        });
      }

      for (const mp of matchedProducts) {
        tx.update(doc(db, 'products', mp.code), {
          stock: Math.min(100000, mp.newStock),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `orders/${orderDocId}`);
  }
}

export async function applyCategoryDiscountsInFirestore(
  allProducts: Product[],
  rules: CategoryDiscountRule[]
): Promise<number> {
  const normalizedRules = rules
    .map((r) => ({
      match: String(r.category || '').trim().toLowerCase(),
      pct: Math.min(80, Math.max(0, Number(r.discountPercent) || 0)),
    }))
    .filter((r) => r.match);

  if (normalizedRules.length === 0 || allProducts.length === 0) return 0;

  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    let updatedCount = 0;

    for (const p of allProducts) {
      const catLower = String(p.category || '').trim().toLowerCase();
      const matchedRule = normalizedRules.find(
        (r) =>
          catLower === r.match ||
          (r.match === 'jewellery' && catLower.includes('jewel')) ||
          (r.match === 'saree' && catLower.includes('saree')) ||
          (r.match.includes('dress') && catLower.includes('dress'))
      );
      if (!matchedRule) continue;

      const mrp = Math.max(1, Math.round(Number(p.mrp) || Number(p.sellingPrice) || 1));
      const nextSellingPrice = Math.max(
        1,
        Math.round(mrp * (1 - matchedRule.pct / 100))
      );
      if (nextSellingPrice === Math.round(Number(p.sellingPrice) || 0) && mrp === Math.round(Number(p.mrp) || 0)) {
        continue;
      }

      const docId = toValidDocId(p.productCode.toUpperCase(), 'ST');
      updatedCount++;
      ops.push((b) =>
        b.update(doc(db, 'products', docId), {
          mrp,
          sellingPrice: nextSellingPrice,
          updatedAt: serverTimestamp(),
        })
      );
    }

    if (ops.length > 0) {
      await commitInChunks(ops);
    }
    return updatedCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'products');
  }
}

export async function syncCountersMinOrderIdInFirestore(minLastOrderId: number) {
  if (!Number.isFinite(minLastOrderId) || minLastOrderId <= 0) return;
  const countersRef = doc(db, 'store_meta', 'counters');
  try {
    const snap = await getDoc(countersRef);
    const cur = snap.exists() ? snap.data() : {};
    const currentMax = Number(cur.lastOrderId || 0);
    if (minLastOrderId > currentMax) {
      await setDoc(countersRef, {
        lastOrderId: Math.round(minLastOrderId),
        lastOrderRowId: Number(cur.lastOrderRowId || 0),
        lastPosBillNo: Number(cur.lastPosBillNo || 0),
        lastProductId: Number(cur.lastProductId || 0),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'store_meta/counters');
  }
}

