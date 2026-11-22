import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type {
  Banner,
  CampaignSettings,
  Category,
  Order,
  OrderStatus,
  PosSale,
  Product,
  Review,
} from './src/types';
import {
  cleanCategory,
  parseBannersMatrix,
  parseOrdersCsv,
  parseOrdersMatrix,
  parsePosSalesCsv,
  parsePosSalesMatrix,
  parseProductsCsv,
  parseProductsMatrix,
  parseReviewsCsv,
  parseReviewsMatrix,
} from './src/utils/csvParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Indu@1234#';

const DATA_DIR = path.join(__dirname, 'data');
const SEED_PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const SHEETS_CONFIG_FILE = path.join(DATA_DIR, 'sheetsConfig.json');
const ANDROID_LINKS_FILE = path.join(DATA_DIR, 'assetlinks.json');

const CATEGORY_FALLBACK_IMAGES: Record<string, string> = {
  saree: '/images/S002.jpg',
  sarees: '/images/S002.jpg',
  'dress women': '/images/S001.jpg',
  jewellery: '/images/J002.jpg',
};

const DEFAULT_BANNERS: Banner[] = [
  { id: 1, image: '/images/banner1.png', title: 'Sajai Tomay Collection' },
  { id: 2, image: '/images/banner2.png', title: 'Festive Sarees & Jewellery' },
  { id: 3, image: '/images/banner3.png', title: 'Handcrafted Elegance' },
];

const DEFAULT_FALLBACK_PRODUCTS: Product[] = [
  {
    id: 1,
    productCode: 'S001',
    name: 'Cotton Saree',
    mrp: 599,
    sellingPrice: 450,
    size: 'NA',
    stock: 10,
    image: '/images/S001.jpg',
    category: 'Saree',
    color: 'Red & White',
    video: '',
  },
  {
    id: 2,
    productCode: 'S002',
    name: 'Silk Saree',
    mrp: 899,
    sellingPrice: 650,
    size: 'NA',
    stock: 8,
    image: '/images/S002.jpg',
    category: 'Saree',
    color: 'Royal Gold',
    video: '',
  },
  {
    id: 3,
    productCode: 'J001',
    name: 'Earrings',
    mrp: 120,
    sellingPrice: 80,
    size: 'NA',
    stock: 20,
    image: '/images/J001.jpg',
    category: 'Jewellery',
    color: 'Antique Gold',
    video: '',
  },
  {
    id: 4,
    productCode: 'J002',
    name: 'Necklace Set',
    mrp: 299,
    sellingPrice: 200,
    size: 'NA',
    stock: 15,
    image: '/images/J002.jpg',
    category: 'Jewellery',
    color: 'Pearl Gold',
    video: '',
  },
];

let products: Product[] = [];
let banners: Banner[] = [...DEFAULT_BANNERS];
let categories: Category[] = [];
let orders: Order[] = [];
let posSales: PosSale[] = [];
let reviews: Review[] = [];
let campaign: CampaignSettings = {
  mode: 'auto',
  selectedFestiveId: 'wedding_festive',
  autoUpgradeBanner: true,
  extraDiscountPercent: 0,
  extraDiscountCategory: 'All',
  customHeadline: '',
  customSubtitle: '',
};

interface SheetsConfig {
  spreadsheetId: string;
  spreadsheetTitle: string;
  lastSyncedAt: string;
  webhookUrl: string;
  autoSyncEnabled: boolean;
  tabs: {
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
}

let sheetsConfig: SheetsConfig = {
  spreadsheetId: '',
  spreadsheetTitle: '',
  lastSyncedAt: '',
  webhookUrl: '',
  autoSyncEnabled: false,
  tabs: {
    products: 'products',
    orders: 'orders',
    reviews: 'Reviews',
    posSales: 'pos_sales',
    banners: 'banners',
  },
  dirtyCounts: {
    products: 0,
    orders: 0,
    reviews: 0,
    posSales: 0,
  },
};

let nextProductId = 1;
let nextOrderRowId = 1;
const processedOrderRequests = new Map<string, { orderId: number; orders: Order[] }>();

interface AndroidAppConfig {
  packageName: string;
  sha256Fingerprints: string[];
}

let androidAppConfig: AndroidAppConfig = {
  packageName: 'com.sajaitomay.store',
  sha256Fingerprints: [],
};

function persistAndroidAppConfig() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      ANDROID_LINKS_FILE,
      JSON.stringify(androidAppConfig, null, 2),
      'utf8'
    );
  } catch (err) {
    console.error('Failed to persist assetlinks.json config:', err);
  }
}

function loadAndroidAppConfig() {
  try {
    if (fs.existsSync(ANDROID_LINKS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ANDROID_LINKS_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        androidAppConfig = {
          packageName:
            String(parsed.packageName || 'com.sajaitomay.store').trim() ||
            'com.sajaitomay.store',
          sha256Fingerprints: Array.isArray(parsed.sha256Fingerprints)
            ? parsed.sha256Fingerprints
                .map((s: unknown) => String(s || '').trim().toUpperCase())
                .filter(Boolean)
            : [],
        };
      }
    }
  } catch (err) {
    console.error('Failed loading assetlinks.json config:', err);
  }
}

function persistSheetsConfig() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SHEETS_CONFIG_FILE, JSON.stringify(sheetsConfig, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist sheetsConfig:', err);
  }
}

function loadSheetsConfig() {
  try {
    if (fs.existsSync(SHEETS_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SHEETS_CONFIG_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        sheetsConfig = {
          ...sheetsConfig,
          ...parsed,
          webhookUrl: String(parsed.webhookUrl || ''),
          autoSyncEnabled: Boolean(parsed.autoSyncEnabled),
          tabs: { ...sheetsConfig.tabs, ...(parsed.tabs || {}) },
          dirtyCounts: { ...sheetsConfig.dirtyCounts, ...(parsed.dirtyCounts || {}) },
        };
      }
    }
  } catch (err) {
    console.error('Failed loading sheetsConfig.json:', err);
  }
}

function markDirty(key: keyof SheetsConfig['dirtyCounts'], count = 1) {
  sheetsConfig.dirtyCounts[key] = (sheetsConfig.dirtyCounts[key] || 0) + count;
  persistSheetsConfig();
}

async function callSheetBridge(
  action: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 8000
): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
  const url = String(sheetsConfig.webhookUrl || '').trim();
  if (!url || !url.startsWith('https://')) {
    return { ok: false, error: 'Bridge URL not configured' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const text = await resp.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Bridge returned non-JSON response' };
    }
    if (!resp.ok || parsed.ok === false) {
      return {
        ok: false,
        error: String(parsed.error || `Bridge HTTP ${resp.status}`),
      };
    }
    return { ok: true, data: parsed };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Bridge request failed',
    };
  }
}

function findMatchingProduct(item: {
  productCode?: string;
  name?: string;
  size?: string;
  selectedColor?: string;
}): Product | undefined {
  const code = String(item.productCode || '').trim().toUpperCase();
  if (code) {
    const byCode = products.find(
      (p) => p.productCode.trim().toUpperCase() === code
    );
    if (byCode) return byCode;
  }
  const orderSize = normalizeSize(item.size);
  const orderColor = String(item.selectedColor || 'Default').trim().toLowerCase();
  const orderName = String(item.name || '').trim().toLowerCase();
  return (
    products.find(
      (p) =>
        p.name.trim().toLowerCase() === orderName &&
        normalizeSize(p.size) === orderSize &&
        String(p.color || 'Default').trim().toLowerCase() === orderColor
    ) ||
    products.find(
      (p) =>
        p.name.trim().toLowerCase() === orderName &&
        normalizeSize(p.size) === orderSize
    ) ||
    products.find((p) => p.name.trim().toLowerCase() === orderName)
  );
}

function orderSignature(o: Pick<Order, 'id' | 'product' | 'size' | 'phone'>): string {
  return `${o.id}|${String(o.product || '').trim().toLowerCase()}|${normalizeSize(o.size).toLowerCase()}|${String(o.phone || '').trim()}`;
}

const STATUS_RANK: Record<OrderStatus, number> = {
  Pending: 1,
  Accepted: 2,
  Packed: 3,
  Shipped: 4,
  Delivered: 5,
  Cancelled: 6,
};

function buildCategoriesFromProducts(items: Product[]): Category[] {
  const map = new Map<string, string>();
  for (const p of items) {
    const cat = cleanCategory(p.category);
    if (!cat || cat === 'Others') continue;
    if (!map.has(cat)) {
      const firstImg =
        p.image.split('|||')[0]?.split(',')[0]?.trim() ||
        CATEGORY_FALLBACK_IMAGES[cat.toLowerCase()] ||
        '/images/logo.png';
      map.set(cat, firstImg);
    } else if (
      map.get(cat)?.startsWith('/images/') &&
      p.image.trim()
    ) {
      const firstImg = p.image.split('|||')[0]?.split(',')[0]?.trim();
      if (firstImg) map.set(cat, firstImg);
    }
  }
  return Array.from(map.entries()).map(([category, image]) => ({
    category,
    image,
  }));
}

function recalculateCounters() {
  nextProductId = products.reduce((max, p) => Math.max(max, p.id), 0) + 1;
  nextOrderRowId = orders.reduce((max, o) => Math.max(max, o.rowId), 0) + 1;
}

function persistStore() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      STORE_FILE,
      JSON.stringify({ products, orders, posSales, reviews, banners, campaign }, null, 2),
      'utf8'
    );
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

function loadInitialStore() {
  loadSheetsConfig();
  try {
    if (fs.existsSync(STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as {
        products?: Product[];
        orders?: Order[];
        posSales?: PosSale[];
        reviews?: Review[];
        banners?: Banner[];
        campaign?: Partial<CampaignSettings>;
      };
      if (parsed.campaign && typeof parsed.campaign === 'object') {
        campaign = { ...campaign, ...parsed.campaign };
      }
      if (Array.isArray(parsed.products) && parsed.products.length > 0) {
        products = parsed.products;
        orders = Array.isArray(parsed.orders) ? parsed.orders : [];
        posSales = Array.isArray(parsed.posSales) ? parsed.posSales : [];
        reviews = Array.isArray(parsed.reviews) ? parsed.reviews : [];
        if (Array.isArray(parsed.banners) && parsed.banners.length > 0) {
          banners = parsed.banners;
        }
        categories = buildCategoriesFromProducts(products);
        recalculateCounters();
        return;
      }
    }
  } catch (err) {
    console.error('Failed reading store.json, falling back to seed:', err);
  }

  try {
    if (fs.existsSync(SEED_PRODUCTS_FILE)) {
      const seeded = JSON.parse(fs.readFileSync(SEED_PRODUCTS_FILE, 'utf8'));
      if (Array.isArray(seeded) && seeded.length > 0) {
        products = seeded;
      }
    }
  } catch (err) {
    console.error('Failed reading data/products.json:', err);
  }

  if (products.length === 0) {
    products = [...DEFAULT_FALLBACK_PRODUCTS];
  }

  const hasExplicitNew = products.some((p) => p.isNewArrival);
  if (!hasExplicitNew && products.length > 0) {
    const maxId = products.reduce((m, p) => Math.max(m, p.id), 0);
    const cutoff = Math.max(0, maxId - 12);
    products = products.map((p) => ({
      ...p,
      isNewArrival: p.id > cutoff,
      addedAt: p.addedAt || new Date().toISOString(),
    }));
  }

  categories = buildCategoriesFromProducts(products);
  recalculateCounters();
}

loadInitialStore();

function extractSpreadsheetId(input: string): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) return match[1];
  return raw;
}

function findMatchingSheetTab(sheetNames: string[], preferred: string[]): string {
  for (const pref of preferred) {
    const exact = sheetNames.find((s) => s.toLowerCase() === pref.toLowerCase());
    if (exact) return exact;
  }
  return '';
}

function getBearerToken(req: express.Request): string {
  const auth = String(req.headers.authorization || '').trim();
  if (!auth.toLowerCase().startsWith('bearer ')) return '';
  return auth.slice(7).trim();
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

function csvEscape(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const PINCODE_PREFIX_FALLBACK: Record<string, { district: string; state: string }> = {
  '711114': { district: 'Howrah', state: 'West Bengal' },
  '711': { district: 'Howrah', state: 'West Bengal' },
  '700': { district: 'Kolkata', state: 'West Bengal' },
  '712': { district: 'Hooghly', state: 'West Bengal' },
  '713': { district: 'Purba Bardhaman', state: 'West Bengal' },
  '721': { district: 'Paschim Medinipur', state: 'West Bengal' },
  '734': { district: 'Darjeeling', state: 'West Bengal' },
  '743': { district: 'North 24 Parganas', state: 'West Bengal' },
  '781': { district: 'Kamrup', state: 'Assam' },
  '799': { district: 'West Tripura', state: 'Tripura' },
  '110': { district: 'New Delhi', state: 'Delhi' },
  '400': { district: 'Mumbai', state: 'Maharashtra' },
  '560': { district: 'Bengaluru', state: 'Karnataka' },
  '600': { district: 'Chennai', state: 'Tamil Nadu' },
  '500': { district: 'Hyderabad', state: 'Telangana' },
  '751': { district: 'Khordha', state: 'Odisha' },
  '800': { district: 'Patna', state: 'Bihar' },
};

async function startServer() {
  loadAndroidAppConfig();
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/storefront', (_req, res) => {
    res.json({ products, banners, categories, campaign });
  });

  app.get('/api/campaign', (_req, res) => {
    res.json(campaign);
  });

  app.post('/api/campaign', (req, res) => {
    const body = req.body || {};
    campaign = {
      mode: body.mode === 'manual' || body.mode === 'off' ? body.mode : 'auto',
      selectedFestiveId: String(body.selectedFestiveId || 'wedding_festive').slice(0, 64),
      autoUpgradeBanner: body.autoUpgradeBanner !== undefined ? Boolean(body.autoUpgradeBanner) : true,
      extraDiscountPercent: Math.min(50, Math.max(0, Math.round(Number(body.extraDiscountPercent) || 0))),
      extraDiscountCategory: String(body.extraDiscountCategory || 'All').slice(0, 100),
      customHeadline: String(body.customHeadline || '').slice(0, 140),
      customSubtitle: String(body.customSubtitle || '').slice(0, 240),
    };
    persistStore();
    res.json(campaign);
  });

  app.get('/api/products', (_req, res) => {
    res.json(products);
  });

  app.post('/api/products', (req, res) => {
    const {
      name,
      mrp,
      sellingPrice,
      stock,
      category,
      size,
      color,
      video,
      image,
      productCode,
    } = req.body || {};

    if (!name || sellingPrice === undefined || sellingPrice === '') {
      return res.status(400).json({ error: 'Product Name and Selling Price are required.' });
    }

    const id = nextProductId++;
    const code =
      String(productCode || '').trim().toUpperCase() ||
      `ST${String(id).padStart(4, '0')}`;
    const priceNum = Math.max(0, Math.round(Number(sellingPrice) || 0));
    const mrpNum = Math.max(priceNum, Math.round(Number(mrp) || priceNum));

    const newProduct: Product = {
      id,
      productCode: code,
      name: String(name).trim(),
      mrp: mrpNum,
      sellingPrice: priceNum,
      size: normalizeSize(size),
      stock: Math.max(0, Math.round(Number(stock) || 0)),
      image: String(image || '').trim(),
      category: cleanCategory(category),
      color: String(color || 'Default').trim() || 'Default',
      video: String(video || '').trim(),
      isNewArrival: true,
      addedAt: new Date().toISOString(),
    };

    products.push(newProduct);
    categories = buildCategoriesFromProducts(products);
    persistStore();
    markDirty('products');

    res.status(201).json(newProduct);
  });

  app.patch('/api/products/:id', async (req, res) => {
    const id = Number(req.params.id);
    const product = products.find((p) => p.id === id);
    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    if (req.body.stock !== undefined) {
      product.stock = Math.max(0, Math.round(Number(req.body.stock) || 0));
    }
    persistStore();
    let bridgeSynced = false;
    if (sheetsConfig.webhookUrl) {
      const br = await callSheetBridge('update_products', {
        products: [
          {
            productCode: product.productCode,
            mrp: product.mrp,
            sellingPrice: product.sellingPrice,
            stock: product.stock,
          },
        ],
      });
      bridgeSynced = br.ok;
    }
    if (!bridgeSynced) markDirty('products');
    res.json({ ...product, bridgeSynced });
  });

  app.delete('/api/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const idx = products.findIndex((p) => p.id === id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    products.splice(idx, 1);
    categories = buildCategoriesFromProducts(products);
    persistStore();
    markDirty('products');
    res.json({ ok: true });
  });

  app.post('/api/products/apply-category-discounts', async (req, res) => {
    const rawRules = Array.isArray(req.body?.rules) ? req.body.rules : [];
    const rules = rawRules
      .map((r: { category?: string; discountPercent?: number }) => ({
        match: String(r.category || '').trim().toLowerCase(),
        pct: Math.min(80, Math.max(0, Number(r.discountPercent) || 0)),
      }))
      .filter((r: { match: string }) => r.match);

    if (rules.length === 0) {
      return res.status(400).json({ error: 'Provide at least one category discount rule.' });
    }

    let updatedCount = 0;
    const changedProducts: Product[] = [];
    for (const p of products) {
      const catLower = String(p.category || '').trim().toLowerCase();
      const matched = rules.find(
        (r: { match: string; pct: number }) =>
          catLower === r.match ||
          (r.match === 'jewellery' && catLower.includes('jewel')) ||
          (r.match === 'saree' && catLower.includes('saree')) ||
          (r.match.includes('dress') && catLower.includes('dress'))
      );
      if (!matched) continue;
      const mrp = Math.max(1, Math.round(Number(p.mrp) || Number(p.sellingPrice) || 1));
      const nextSellingPrice = Math.max(1, Math.round(mrp * (1 - matched.pct / 100)));
      p.mrp = mrp;
      p.sellingPrice = nextSellingPrice;
      updatedCount++;
      changedProducts.push(p);
    }

    persistStore();
    try {
      fs.writeFileSync(SEED_PRODUCTS_FILE, JSON.stringify(products, null, 2), 'utf8');
    } catch {
      // Non-fatal if seed file read-only
    }

    let bridgeSynced = false;
    if (sheetsConfig.webhookUrl && changedProducts.length > 0) {
      const bridgeRes = await callSheetBridge('update_products', {
        products: changedProducts.map((p) => ({
          productCode: p.productCode,
          mrp: p.mrp,
          sellingPrice: p.sellingPrice,
          stock: p.stock,
        })),
      }, 12000);
      bridgeSynced = bridgeRes.ok;
    }
    if (!bridgeSynced && updatedCount > 0) {
      markDirty('products', updatedCount);
    }

    res.json({ updatedCount, bridgeSynced, products });
  });

  app.post('/api/admin/login', (req, res) => {
    const { password } = req.body || {};
    if (password === ADMIN_PASSWORD) {
      return res.json({ authenticated: true });
    }
    return res.status(401).json({ authenticated: false, error: 'Invalid admin password' });
  });

  app.get('/api/orders/precheck', async (_req, res) => {
    let sheetMaxOrderId = 0;
    let bridgeSynced = false;
    if (sheetsConfig.webhookUrl) {
      const stateRes = await callSheetBridge('get_state', {}, 4500);
      if (stateRes.ok && stateRes.data) {
        bridgeSynced = true;
        sheetMaxOrderId = Number(stateRes.data.maxOrderId || 0);
        const sheetProds = Array.isArray(stateRes.data.products)
          ? (stateRes.data.products as Array<{ productCode?: string; stock?: number }>)
          : [];
        for (const sp of sheetProds) {
          const code = String(sp.productCode || '').trim().toUpperCase();
          if (!code) continue;
          const localP = products.find((p) => p.productCode.trim().toUpperCase() === code);
          if (localP && sp.stock !== undefined && Number.isFinite(Number(sp.stock))) {
            localP.stock = Math.max(0, Math.round(Number(sp.stock)));
          }
        }
        persistStore();
      }
    }
    const localMaxId = orders.reduce((m, o) => Math.max(m, o.id), 0);
    const maxKnown = Math.max(localMaxId, sheetMaxOrderId);
    res.json({
      minOrderId: maxKnown + 1,
      bridgeActive: Boolean(sheetsConfig.webhookUrl),
      bridgeSynced,
    });
  });

  app.get('/api/orders', (req, res) => {
    const phone = String(req.query.phone || '').trim();
    const orderId = String(req.query.orderId || '').trim();
    if (phone && orderId) {
      const filtered = orders.filter(
        (o) => String(o.phone) === phone && String(o.id) === orderId
      );
      return res.json(filtered);
    }
    res.json(orders);
  });

  app.post('/api/orders', async (req, res) => {
    const {
      customer,
      phone,
      pincode,
      state,
      city,
      address,
      items,
      forcedOrderId,
      clientRequestId,
      skipStockCheck,
      source,
    } = req.body || {};

    if (clientRequestId && processedOrderRequests.has(String(clientRequestId))) {
      return res.status(200).json(processedOrderRequests.get(String(clientRequestId)));
    }

    if (!customer || !phone || !address) {
      return res.status(400).json({ error: 'Fill all details' });
    }
    if (!/^\d{10}$/.test(String(phone))) {
      return res.status(400).json({ error: 'Invalid phone' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Please add at least 1 product before placing order' });
    }

    if (!skipStockCheck) {
      for (const item of items) {
        const matched = findMatchingProduct(item);
        if (matched && matched.stock < Number(item.qty)) {
          return res.status(400).json({
            error: `Insufficient stock for ${item.name} (Available: ${matched.stock})`,
          });
        }
      }
    }

    const orderSource = String(source || 'Web App').trim().slice(0, 40) || 'Web App';
    const maxOrderId = orders.reduce((max, o) => Math.max(max, o.id), 0);
    let orderId = Math.max(maxOrderId + 1, Number(forcedOrderId || 0));
    const orderDate = formatDate();

    // Forward atomically to 24/7 Google Sheet Bridge if configured
    let bridgeSynced = false;
    if (sheetsConfig.webhookUrl) {
      const bridgeRes = await callSheetBridge('place_order', {
        requestedOrderId: Number(forcedOrderId || 0) || orderId,
        lockOrderId: Boolean(forcedOrderId),
        clientRequestId: String(clientRequestId || ''),
        customer: String(customer).trim(),
        phone: String(phone).trim(),
        pincode: String(pincode || '').trim(),
        state: String(state || '').trim(),
        city: String(city || '').trim(),
        address: String(address).trim(),
        orderDate,
        source: orderSource,
        items: items.map((item: {
          productCode?: string;
          name?: string;
          size?: string;
          selectedColor?: string;
          qty?: number;
          cost?: number;
        }) => {
          const matched = findMatchingProduct(item);
          const qty = Math.max(1, Math.round(Number(item.qty) || 1));
          const unitPrice = Math.round(Number(item.cost) || 0);
          return {
            productCode: matched?.productCode || String(item.productCode || '').trim().toUpperCase(),
            product: String(item.name || matched?.name || ''),
            size: normalizeSize(item.size),
            color: String(item.selectedColor || 'Default'),
            qty,
            total: unitPrice * qty,
          };
        }),
      });
      if (bridgeRes.ok && bridgeRes.data) {
        bridgeSynced = true;
        if (!forcedOrderId && Number(bridgeRes.data.orderId) > 0) {
          orderId = Number(bridgeRes.data.orderId);
        }
      }
    }

    const createdRows: Order[] = [];

    for (const item of items) {
      const qty = Math.max(1, Math.round(Number(item.qty) || 1));
      const unitPrice = Math.round(Number(item.cost) || 0);
      const itemTotal = unitPrice * qty;
      const saveSize = normalizeSize(item.size);
      const saveColor = String(item.selectedColor || 'Default');

      const row: Order = {
        rowId: nextOrderRowId++,
        id: orderId,
        customer: String(customer).trim(),
        phone: String(phone).trim(),
        pincode: String(pincode || '').trim(),
        state: String(state || '').trim(),
        city: String(city || '').trim(),
        address: String(address).trim(),
        product: String(item.name),
        size: saveSize,
        color: saveColor,
        quantity: qty,
        total: itemTotal,
        status: 'Pending',
        payment: 'No',
        paymentRef: '',
        deliveryRef: '',
        orderDate,
        source: orderSource,
      };
      orders.push(row);
      createdRows.push(row);

      const matched = findMatchingProduct(item);
      if (matched) {
        matched.stock = Math.max(0, matched.stock - qty);
      }
    }

    persistStore();
    if (!bridgeSynced) {
      markDirty('orders', createdRows.length);
      markDirty('products', createdRows.length);
    }

    const responsePayload = { orderId, orders: createdRows, bridgeSynced };
    if (clientRequestId) {
      processedOrderRequests.set(String(clientRequestId), responsePayload);
      if (processedOrderRequests.size > 500) {
        const firstKey = processedOrderRequests.keys().next().value;
        if (firstKey) processedOrderRequests.delete(firstKey);
      }
    }

    res.status(201).json(responsePayload);
  });

  app.patch('/api/orders/sync-status', async (req, res) => {
    const {
      orderId,
      rowId,
      product,
      size,
      color,
      quantity,
      customer,
      phone,
      orderDate,
      total,
      payment,
      paymentRef,
      deliveryRef,
      status,
      source,
    } = req.body || {};

    let order =
      orders.find((o) => Number(o.rowId) === Number(rowId)) ||
      orders.find(
        (o) =>
          Number(o.id) === Number(orderId) &&
          o.product === String(product || '') &&
          normalizeSize(o.size) === normalizeSize(size)
      );

    if (!order && Number(orderId) > 0 && product) {
      order = {
        rowId: nextOrderRowId++,
        id: Number(orderId),
        customer: String(customer || 'Customer'),
        phone: String(phone || ''),
        pincode: '',
        state: '',
        city: '',
        address: '-',
        product: String(product),
        size: normalizeSize(size),
        color: String(color || 'Default'),
        quantity: Math.max(1, Number(quantity) || 1),
        total: Math.max(0, Number(total) || 0),
        status: 'Pending',
        payment: 'No',
        paymentRef: '',
        deliveryRef: '',
        orderDate: String(orderDate || formatDate()),
        source: String(source || 'Web App').slice(0, 40),
      };
      orders.push(order);
    }

    if (!order) {
      return res.status(404).json({ error: 'Order row not found' });
    }
    if (order.status === 'Cancelled') {
      return res.status(400).json({ error: 'Cancelled orders cannot be modified' });
    }

    const prevStatus = order.status;
    if (status === 'Cancelled') {
      const matched = findMatchingProduct({
        name: order.product,
        size: order.size,
        selectedColor: order.color,
      });
      if (matched) {
        matched.stock += order.quantity;
      }
    }

    if (payment === 'Yes' || payment === 'No') order.payment = payment;
    if (paymentRef !== undefined) order.paymentRef = String(paymentRef);
    if (deliveryRef !== undefined) order.deliveryRef = String(deliveryRef);
    if (status) order.status = status;

    persistStore();

    let bridgeSynced = false;
    if (sheetsConfig.webhookUrl) {
      const matched = findMatchingProduct({
        name: order.product,
        size: order.size,
        selectedColor: order.color,
      });
      const bridgeRes = await callSheetBridge('update_order_status', {
        orderId: order.id,
        product: order.product,
        productCode: matched?.productCode || '',
        size: normalizeSize(order.size),
        color: order.color || 'Default',
        quantity: order.quantity,
        prevStatus,
        status: order.status,
        payment: order.payment,
        paymentRef: order.paymentRef,
        deliveryRef: order.deliveryRef,
      });
      bridgeSynced = bridgeRes.ok;
    }

    if (!bridgeSynced) {
      markDirty('orders');
      if (status === 'Cancelled') {
        markDirty('products');
      }
    }

    res.json({ order, bridgeSynced });
  });

  app.patch('/api/orders/:rowId', async (req, res) => {
    const rowId = Number(req.params.rowId);
    const order = orders.find((o) => o.rowId === rowId);
    if (!order) {
      return res.status(404).json({ error: 'Order row not found' });
    }

    if (order.status === 'Cancelled') {
      return res.status(400).json({ error: 'Cancelled orders cannot be modified' });
    }

    const { payment, paymentRef, deliveryRef, status } = req.body || {};
    const prevStatus = order.status;

    if (status === 'Cancelled') {
      const matched = findMatchingProduct({
        name: order.product,
        size: order.size,
        selectedColor: order.color,
      });
      if (matched) {
        matched.stock += order.quantity;
      }
    }

    if (payment === 'Yes' || payment === 'No') order.payment = payment;
    if (paymentRef !== undefined) order.paymentRef = String(paymentRef);
    if (deliveryRef !== undefined) order.deliveryRef = String(deliveryRef);
    if (status) order.status = status;

    persistStore();

    let bridgeSynced = false;
    if (sheetsConfig.webhookUrl) {
      const matched = findMatchingProduct({
        name: order.product,
        size: order.size,
        selectedColor: order.color,
      });
      const bridgeRes = await callSheetBridge('update_order_status', {
        orderId: order.id,
        product: order.product,
        productCode: matched?.productCode || '',
        size: normalizeSize(order.size),
        color: order.color || 'Default',
        quantity: order.quantity,
        prevStatus,
        status: order.status,
        payment: order.payment,
        paymentRef: order.paymentRef,
        deliveryRef: order.deliveryRef,
      });
      bridgeSynced = bridgeRes.ok;
    }

    if (!bridgeSynced) {
      markDirty('orders');
      if (status === 'Cancelled') markDirty('products');
    }

    res.json(order);
  });

  app.get('/api/pos/sales', (_req, res) => {
    res.json(posSales);
  });

  app.post('/api/pos/checkout', async (req, res) => {
    const {
      items,
      customer,
      phone,
      payment,
      forcedBillId,
      forcedOrderId,
      skipStockCheck,
    } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Bill is empty.' });
    }

    if (!skipStockCheck) {
      for (const item of items) {
        const code = String(item.code || '').trim().toUpperCase();
        const latest = products.find((p) => p.productCode.toUpperCase() === code);
        if (!latest || latest.stock < Number(item.qty)) {
          return res.status(400).json({
            error: `Stock changed for ${code}. Please scan again.`,
          });
        }
      }
    }

    const maxBillNo = posSales.reduce((max, s) => {
      const num = parseInt(s.billId.replace(/\D/g, ''), 10);
      return Number.isFinite(num) ? Math.max(max, num) : max;
    }, 0);
    const posBillId = forcedBillId
      ? String(forcedBillId).trim()
      : `POS${String(maxBillNo + 1).padStart(5, '0')}`;
    const posDate = formatDateTime();
    const walkinDate = formatDate();

    const maxOrderId = orders.reduce((max, o) => Math.max(max, o.id), 0);
    const walkinOrderId = Math.max(maxOrderId + 1, Number(forcedOrderId || 0));

    const walkinCustomer = String(customer || '').trim() || 'Walk-in Customer';
    const walkinPhone = String(phone || '').trim();
    const paymentMethod = String(payment || 'Cash');

    let grandTotal = 0;
    const invoiceItems: Array<{
      name: string;
      code: string;
      size: string;
      color: string;
      qty: number;
      unitPrice: number;
      total: number;
    }> = [];

    for (const item of items) {
      const code = String(item.code || '').trim().toUpperCase();
      const prod = products.find((p) => p.productCode.toUpperCase() === code);
      if (!prod) continue;

      const qty = Math.max(1, Math.round(Number(item.qty) || 1));
      const unitPrice = Math.max(0, Math.round(Number(item.unitPrice) || 0));
      const lineTotal = qty * unitPrice;
      grandTotal += lineTotal;

      posSales.push({
        billId: posBillId,
        date: posDate,
        customer: walkinCustomer,
        phone: walkinPhone,
        productCode: code,
        product: prod.name,
        size: prod.size || 'NA',
        color: prod.color || 'Default',
        qty,
        unitPrice,
        total: lineTotal,
        payment: paymentMethod,
      });

      orders.push({
        rowId: nextOrderRowId++,
        id: walkinOrderId,
        customer: walkinCustomer,
        phone: walkinPhone || '-',
        pincode: '-',
        state: '-',
        city: 'Walk-in Outlet',
        address: 'Sajai Tomay Outlet - Walk-in Sale',
        product: prod.name,
        size: normalizeSize(prod.size),
        color: prod.color || 'Default',
        quantity: qty,
        total: lineTotal,
        status: 'Delivered',
        payment: 'Yes',
        paymentRef: paymentMethod,
        deliveryRef: `Walk-in POS | ${posBillId}`,
        orderDate: walkinDate,
        source: 'POS Walk-in',
      });

      prod.stock = Math.max(0, prod.stock - qty);

      invoiceItems.push({
        name: prod.name,
        code,
        size: normalizeSize(prod.size),
        color: prod.color || 'Default',
        qty,
        unitPrice,
        total: lineTotal,
      });
    }

    let bridgeSynced = false;
    if (sheetsConfig.webhookUrl && invoiceItems.length > 0) {
      const bridgeRes = await callSheetBridge('place_order', {
        requestedOrderId: walkinOrderId,
        lockOrderId: true,
        clientRequestId: `POS_${posBillId}`,
        customer: walkinCustomer,
        phone: walkinPhone || '-',
        pincode: '-',
        state: '-',
        city: 'Walk-in Outlet',
        address: 'Sajai Tomay Outlet - Walk-in Sale',
        status: 'Delivered',
        payment: 'Yes',
        paymentRef: paymentMethod,
        deliveryRef: `Walk-in POS | ${posBillId}`,
        orderDate: walkinDate,
        source: 'POS Walk-in',
        items: invoiceItems.map((it) => ({
          productCode: it.code,
          product: it.name,
          size: it.size,
          color: it.color,
          qty: it.qty,
          total: it.total,
        })),
      });
      bridgeSynced = bridgeRes.ok;
    }

    persistStore();
    if (!bridgeSynced) {
      markDirty('posSales', invoiceItems.length);
      markDirty('orders', invoiceItems.length);
      markDirty('products', invoiceItems.length);
    }
    res.status(201).json({
      billId: posBillId,
      orderId: walkinOrderId,
      date: posDate,
      customer: walkinCustomer,
      phone: walkinPhone,
      payment: paymentMethod,
      total: grandTotal,
      bridgeSynced,
      items: invoiceItems.map(({ name, code, qty, unitPrice, total }) => ({
        name,
        code,
        qty,
        unitPrice,
        total,
      })),
    });
  });

  app.get('/api/reviews', (_req, res) => {
    res.json(reviews);
  });

  app.post('/api/reviews', (req, res) => {
    const { orderId, customer, product, rating, review } = req.body || {};
    if (!orderId || !product) {
      return res.status(400).json({ error: 'Order ID and Product are required.' });
    }

    const duplicate = reviews.some(
      (r) => String(r.orderId) === String(orderId) && String(r.product) === String(product)
    );
    if (duplicate) {
      return res.status(409).json({ error: 'Review already submitted' });
    }

    const record: Review = {
      orderId: Number(orderId),
      customer: String(customer || ''),
      product: String(product),
      rating: Math.min(5, Math.max(1, Number(rating) || 5)),
      review: String(review || ''),
      date: formatDate(),
    };
    reviews.push(record);
    persistStore();
    markDirty('reviews');
    res.status(201).json(record);
  });

  app.post('/api/import/csv', (req, res) => {
    const { target, csvText, mode } = req.body || {};
    const importMode = mode === 'merge' ? 'merge' : 'replace';
    if (typeof csvText !== 'string' || !csvText.trim()) {
      return res.status(400).json({ error: 'CSV content is empty.' });
    }

    if (target === 'products') {
      const parsed = parseProductsCsv(csvText);
      if (parsed.length === 0) {
        return res.status(400).json({
          error: 'No valid product rows found. Check CSV headers (id, name, MRP, Selling Price, size, stock, image, category, color, video, Product Code).',
        });
      }
      const prevMap = new Map(
        products.map((p) => [p.productCode.trim().toUpperCase(), p])
      );
      const nowIso = new Date().toISOString();
      const newArrivalCodes: string[] = [];
      const tagged = parsed.map((item) => {
        const key = item.productCode.trim().toUpperCase();
        const prev = prevMap.get(key);
        const isBrandNew = !prev;
        if (isBrandNew) newArrivalCodes.push(key);
        return {
          ...item,
          isNewArrival: isBrandNew ? true : Boolean(prev?.isNewArrival),
          addedAt: isBrandNew ? nowIso : prev?.addedAt || nowIso,
        };
      });

      if (importMode === 'replace') {
        products = tagged;
      } else {
        for (const item of tagged) {
          const existingIdx = products.findIndex(
            (p) => p.productCode.toUpperCase() === item.productCode.toUpperCase()
          );
          if (existingIdx !== -1) {
            products[existingIdx] = { ...item, id: products[existingIdx].id };
          } else {
            products.push({ ...item, id: nextProductId++ });
          }
        }
      }
      categories = buildCategoriesFromProducts(products);
      recalculateCounters();
      persistStore();
      return res.json({
        target,
        mode: importMode,
        importedCount: parsed.length,
        totalCount: products.length,
        categoriesCount: categories.length,
        newArrivalCodes,
        products,
      });
    }

    if (target === 'orders') {
      const parsed = parseOrdersCsv(csvText, importMode === 'replace' ? 1 : nextOrderRowId);
      if (parsed.length === 0) {
        return res.status(400).json({
          error: 'No valid order rows found. Check CSV headers (id, customer, phone, pincode, state, city, address, product, size, color, quantity, total, status, payment, payment_ref, delivery_ref, order_date).',
        });
      }
      let addedCount = 0;
      if (importMode === 'replace') {
        orders = parsed;
        addedCount = parsed.length;
      } else {
        for (const row of parsed) {
          const exists = orders.some(
            (o) =>
              o.id === row.id &&
              o.product === row.product &&
              o.size === row.size &&
              o.color === row.color &&
              o.orderDate === row.orderDate
          );
          if (!exists) {
            orders.push({ ...row, rowId: nextOrderRowId++ });
            addedCount++;
          }
        }
      }
      recalculateCounters();
      persistStore();
      return res.json({
        target,
        mode: importMode,
        importedCount: addedCount,
        totalCount: orders.length,
      });
    }

    if (target === 'reviews') {
      const parsed = parseReviewsCsv(csvText);
      if (parsed.length === 0) {
        return res.status(400).json({
          error: 'No valid review rows found. Check CSV headers (order_id, customer, product, rating, review, date).',
        });
      }
      let addedCount = 0;
      if (importMode === 'replace') {
        reviews = parsed;
        addedCount = parsed.length;
      } else {
        for (const rev of parsed) {
          const exists = reviews.some(
            (r) => r.orderId === rev.orderId && r.product === rev.product
          );
          if (!exists) {
            reviews.push(rev);
            addedCount++;
          }
        }
      }
      persistStore();
      return res.json({
        target,
        mode: importMode,
        importedCount: addedCount,
        totalCount: reviews.length,
      });
    }

    if (target === 'pos_sales') {
      const parsed = parsePosSalesCsv(csvText);
      if (parsed.length === 0) {
        return res.status(400).json({
          error: 'No valid POS sales rows found. Check CSV headers (bill_id, date, customer, phone, product_code, product, size, color, qty, unit_price, total, payment).',
        });
      }
      let addedCount = 0;
      if (importMode === 'replace') {
        posSales = parsed;
        addedCount = parsed.length;
      } else {
        for (const s of parsed) {
          const exists = posSales.some(
            (x) => x.billId === s.billId && x.productCode === s.productCode
          );
          if (!exists) {
            posSales.push(s);
            addedCount++;
          }
        }
      }
      persistStore();
      return res.json({
        target,
        mode: importMode,
        importedCount: addedCount,
        totalCount: posSales.length,
      });
    }

    return res.status(400).json({ error: 'Unknown import target.' });
  });

  app.get('/api/export/:target', (req, res) => {
    const target = req.params.target;
    let csv = '';

    if (target === 'products') {
      const header = [
        'id',
        'name',
        'MRP',
        'Selling Price',
        'size',
        'stock',
        'image',
        'category',
        'color',
        'video',
        'Product Code',
      ];
      const rows = products.map((p) =>
        [
          p.id,
          p.name,
          p.mrp,
          p.sellingPrice,
          p.size,
          p.stock,
          p.image,
          p.category,
          p.color,
          p.video,
          p.productCode,
        ]
          .map(csvEscape)
          .join(',')
      );
      csv = [header.join(','), ...rows].join('\n');
    } else if (target === 'orders') {
      const header = [
        'id',
        'customer',
        'phone',
        'pincode',
        'state',
        'city',
        'address',
        'product',
        'size',
        'color',
        'quantity',
        'total',
        'status',
        'payment',
        'payment_ref',
        'delivery_ref',
        'order_date',
        'source',
      ];
      const rows = orders.map((o) =>
        [
          o.id,
          o.customer,
          o.phone,
          o.pincode,
          o.state,
          o.city,
          o.address,
          o.product,
          o.size,
          o.color,
          o.quantity,
          o.total,
          o.status,
          o.payment,
          o.paymentRef,
          o.deliveryRef,
          o.orderDate,
          o.source || (String(o.deliveryRef || '').includes('Walk-in POS') ? 'POS Walk-in' : 'Streamlit'),
        ]
          .map(csvEscape)
          .join(',')
      );
      csv = [header.join(','), ...rows].join('\n');
    } else if (target === 'reviews') {
      const header = ['order_id', 'customer', 'product', 'rating', 'review', 'date'];
      const rows = reviews.map((r) =>
        [r.orderId, r.customer, r.product, r.rating, r.review, r.date]
          .map(csvEscape)
          .join(',')
      );
      csv = [header.join(','), ...rows].join('\n');
    } else if (target === 'pos_sales') {
      const header = [
        'bill_id',
        'date',
        'customer',
        'phone',
        'product_code',
        'product',
        'size',
        'color',
        'qty',
        'unit_price',
        'total',
        'payment',
      ];
      const rows = posSales.map((s) =>
        [
          s.billId,
          s.date,
          s.customer,
          s.phone,
          s.productCode,
          s.product,
          s.size,
          s.color,
          s.qty,
          s.unitPrice,
          s.total,
          s.payment,
        ]
          .map(csvEscape)
          .join(',')
      );
      csv = [header.join(','), ...rows].join('\n');
    } else {
      return res.status(400).json({ error: 'Unknown export target.' });
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="sajai_tomay_${target}.csv"`
    );
    return res.send(csv);
  });

  // -------- GOOGLE SHEETS API PROXY ROUTES --------
  app.get('/api/sheets/config', (_req, res) => {
    res.json(sheetsConfig);
  });

  app.post('/api/sheets/inspect', async (req, res) => {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Please sign in with Google first.' });
    }
    const spreadsheetId = extractSpreadsheetId(req.body?.spreadsheetUrl || req.body?.spreadsheetId || '');
    if (!spreadsheetId) {
      return res.status(400).json({ error: 'Please paste a valid Google Sheet URL or Spreadsheet ID.' });
    }

    try {
      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=properties.title,sheets.properties.title`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const meta = (await metaRes.json()) as {
        properties?: { title?: string };
        sheets?: Array<{ properties?: { title?: string } }>;
        error?: { message?: string };
      };
      if (!metaRes.ok) {
        return res.status(metaRes.status).json({
          error: meta.error?.message || 'Unable to read Google Spreadsheet metadata.',
        });
      }

      const sheetNames = (meta.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);
      const detectedTabs = {
        products: findMatchingSheetTab(sheetNames, ['products', 'product']),
        orders: findMatchingSheetTab(sheetNames, ['orders', 'order']),
        reviews: findMatchingSheetTab(sheetNames, ['Reviews', 'reviews', 'review']),
        posSales: findMatchingSheetTab(sheetNames, ['pos_sales', 'pos', 'possales']),
        banners: findMatchingSheetTab(sheetNames, ['banners', 'banner']),
      };

      sheetsConfig.spreadsheetId = spreadsheetId;
      sheetsConfig.spreadsheetTitle = meta.properties?.title || 'Google Sheet';
      sheetsConfig.tabs = detectedTabs;
      persistSheetsConfig();

      return res.json({
        spreadsheetId,
        title: sheetsConfig.spreadsheetTitle,
        sheetNames,
        detectedTabs,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect Google Sheet.',
      });
    }
  });

  app.post('/api/sheets/pull', async (req, res) => {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Please sign in with Google first.' });
    }
    const spreadsheetId = extractSpreadsheetId(
      req.body?.spreadsheetId || sheetsConfig.spreadsheetId
    );
    if (!spreadsheetId) {
      return res.status(400).json({ error: 'Missing Google Sheet ID.' });
    }

    try {
      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=properties.title,sheets.properties.title`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const meta = (await metaRes.json()) as {
        properties?: { title?: string };
        sheets?: Array<{ properties?: { title?: string } }>;
        error?: { message?: string };
      };
      if (!metaRes.ok) {
        return res.status(metaRes.status).json({
          error: meta.error?.message || 'Unable to access spreadsheet.',
        });
      }

      const sheetNames = (meta.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);
      const reqTabs = req.body?.tabs || {};
      const tabs = {
        products: reqTabs.products || findMatchingSheetTab(sheetNames, ['products', 'product']),
        orders: reqTabs.orders || findMatchingSheetTab(sheetNames, ['orders', 'order']),
        reviews: reqTabs.reviews || findMatchingSheetTab(sheetNames, ['Reviews', 'reviews', 'review']),
        posSales: reqTabs.posSales || findMatchingSheetTab(sheetNames, ['pos_sales', 'pos', 'possales']),
        banners: reqTabs.banners || findMatchingSheetTab(sheetNames, ['banners', 'banner']),
      };

      const rangesToFetch: Array<{ key: keyof typeof tabs; tab: string }> = [];
      (['products', 'orders', 'reviews', 'posSales', 'banners'] as const).forEach((k) => {
        const t = tabs[k];
        if (t && sheetNames.includes(t)) {
          rangesToFetch.push({ key: k, tab: t });
        }
      });

      if (rangesToFetch.length === 0) {
        return res.status(400).json({
          error: `None of the expected tabs (products, orders, Reviews, pos_sales) were found in "${meta.properties?.title}". Found tabs: ${sheetNames.join(', ')}`,
        });
      }

      const qs = rangesToFetch
        .map((r) => `ranges=${encodeURIComponent(`'${r.tab}'!A:Z`)}`)
        .join('&');

      const batchRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values:batchGet?${qs}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const batchData = (await batchRes.json()) as {
        valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
        error?: { message?: string };
      };
      if (!batchRes.ok) {
        return res.status(batchRes.status).json({
          error: batchData.error?.message || 'Failed reading sheet values.',
        });
      }

      const counts = {
        products: products.length,
        orders: orders.length,
        reviews: reviews.length,
        posSales: posSales.length,
        banners: banners.length,
      };

      const prevProductsMap = new Map(
        products.map((p) => [p.productCode.trim().toUpperCase(), p])
      );
      const nowIso = new Date().toISOString();
      const newArrivalCodes: string[] = [];

      const valueRanges = batchData.valueRanges || [];
      rangesToFetch.forEach((entry, idx) => {
        const matrix = valueRanges[idx]?.values || [];
        if (matrix.length === 0) return;

        if (entry.key === 'products') {
          const parsed = parseProductsMatrix(matrix);
          if (parsed.length > 0) {
            products = parsed.map((item) => {
              const codeKey = item.productCode.trim().toUpperCase();
              const prev = prevProductsMap.get(codeKey);
              const isBrandNew = !prev;
              if (isBrandNew) newArrivalCodes.push(codeKey);
              return {
                ...item,
                isNewArrival: isBrandNew ? true : Boolean(prev?.isNewArrival),
                addedAt: isBrandNew ? nowIso : prev?.addedAt || nowIso,
              };
            });
            categories = buildCategoriesFromProducts(products);
            counts.products = products.length;
          }
        } else if (entry.key === 'orders') {
          orders = parseOrdersMatrix(matrix, 1);
          counts.orders = orders.length;
        } else if (entry.key === 'reviews') {
          reviews = parseReviewsMatrix(matrix);
          counts.reviews = reviews.length;
        } else if (entry.key === 'posSales') {
          posSales = parsePosSalesMatrix(matrix);
          counts.posSales = posSales.length;
        } else if (entry.key === 'banners') {
          const parsedBanners = parseBannersMatrix(matrix);
          if (parsedBanners.length > 0) {
            banners = parsedBanners;
            counts.banners = banners.length;
          }
        }
      });

      recalculateCounters();
      persistStore();

      sheetsConfig = {
        ...sheetsConfig,
        spreadsheetId,
        spreadsheetTitle: meta.properties?.title || 'Google Sheet',
        lastSyncedAt: formatDateTime(),
        tabs,
        dirtyCounts: { products: 0, orders: 0, reviews: 0, posSales: 0 },
      };
      persistSheetsConfig();

      return res.json({
        spreadsheetId,
        title: sheetsConfig.spreadsheetTitle,
        tabs,
        counts,
        newArrivalCodes,
        lastSyncedAt: sheetsConfig.lastSyncedAt,
        snapshot: {
          products,
          orders,
          reviews,
          posSales,
          banners,
        },
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed pulling data from Google Sheets.',
      });
    }
  });

  app.post('/api/sheets/push', async (req, res) => {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Please sign in with Google first.' });
    }
    const spreadsheetId = extractSpreadsheetId(
      req.body?.spreadsheetId || sheetsConfig.spreadsheetId
    );
    if (!spreadsheetId) {
      return res.status(400).json({ error: 'Missing Google Sheet ID.' });
    }

    const targets: Array<'products' | 'orders' | 'reviews' | 'pos_sales'> =
      Array.isArray(req.body?.targets) && req.body.targets.length > 0
        ? req.body.targets
        : ['products', 'orders', 'reviews', 'pos_sales'];

    try {
      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=properties.title,sheets.properties.title`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const meta = (await metaRes.json()) as {
        properties?: { title?: string };
        sheets?: Array<{ properties?: { title?: string } }>;
        error?: { message?: string };
      };
      if (!metaRes.ok) {
        return res.status(metaRes.status).json({
          error: meta.error?.message || 'Unable to access spreadsheet.',
        });
      }

      const sheetNames = (meta.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);
      const reqTabs = req.body?.tabs || sheetsConfig.tabs;
      const resolvedTabs = {
        products: reqTabs.products || findMatchingSheetTab(sheetNames, ['products', 'product']),
        orders: reqTabs.orders || findMatchingSheetTab(sheetNames, ['orders', 'order']),
        reviews: reqTabs.reviews || findMatchingSheetTab(sheetNames, ['Reviews', 'reviews', 'review']),
        posSales: reqTabs.posSales || findMatchingSheetTab(sheetNames, ['pos_sales', 'pos', 'possales']),
      };

      const pushedCounts: Record<string, number> = {};

      const writeTabValues = async (tabName: string, values: unknown[][]) => {
        if (!tabName || !sheetNames.includes(tabName)) return false;

        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(`'${tabName}'!A:Z`)}:clear`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
          }
        );

        const putRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(`'${tabName}'!A1`)}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ values }),
          }
        );
        if (!putRes.ok) {
          const errData = (await putRes.json()) as { error?: { message?: string } };
          throw new Error(
            errData.error?.message || `Failed writing tab "${tabName}".`
          );
        }
        return true;
      };

      const snap = req.body?.snapshot || {};
      const pushProducts: Product[] = Array.isArray(snap.products) ? snap.products : products;
      const pushOrders: Order[] = Array.isArray(snap.orders) ? snap.orders : orders;
      const pushReviews: Review[] = Array.isArray(snap.reviews) ? snap.reviews : reviews;
      const pushPosSales: PosSale[] = Array.isArray(snap.posSales) ? snap.posSales : posSales;

      if (targets.includes('products') && resolvedTabs.products) {
        // Read existing products rows first so we preserve any extra columns (e.g. QR Link, QR Image)
        const existingRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(`'${resolvedTabs.products}'!A:Z`)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        const existingData = (await existingRes.json()) as { values?: unknown[][] };
        const existingRows = existingData.values || [];
        const existingHeader = (existingRows[0] || []).map((h) => String(h || ''));
        const extraHeaders = existingHeader.slice(11);
        const extraByCode = new Map<string, unknown[]>();
        const codeColIdx = existingHeader.findIndex((h) =>
          h.toLowerCase().replace(/[^a-z0-9]/g, '') === 'productcode'
        );
        for (let i = 1; i < existingRows.length; i++) {
          const row = existingRows[i] || [];
          const code = String(row[codeColIdx >= 0 ? codeColIdx : 10] || '')
            .trim()
            .toUpperCase();
          if (code) extraByCode.set(code, row.slice(11));
        }

        const headerRow = [
          'id',
          'name',
          'MRP',
          'Selling Price',
          'size',
          'stock',
          'image',
          'category',
          'color',
          'video',
          'Product Code',
          ...extraHeaders,
        ];
        const rows = pushProducts.map((p) => {
          const base = [
            p.id,
            p.name,
            p.mrp,
            p.sellingPrice,
            p.size,
            p.stock,
            p.image,
            p.category,
            p.color,
            p.video,
            p.productCode,
          ];
          const extra = extraByCode.get(p.productCode.toUpperCase()) || [];
          return [...base, ...extra];
        });
        await writeTabValues(resolvedTabs.products, [headerRow, ...rows]);
        pushedCounts.products = pushProducts.length;
        sheetsConfig.dirtyCounts.products = 0;
      }

      if (targets.includes('orders') && resolvedTabs.orders) {
        const headerRow = [
          'id',
          'customer',
          'phone',
          'pincode',
          'state',
          'city',
          'address',
          'product',
          'size',
          'color',
          'quantity',
          'total',
          'status',
          'payment',
          'payment_ref',
          'delivery_ref',
          'order_date',
          'source',
        ];
        const rows = pushOrders.map((o) => [
          o.id,
          o.customer,
          o.phone,
          o.pincode,
          o.state,
          o.city,
          o.address,
          o.product,
          o.size,
          o.color,
          o.quantity,
          o.total,
          o.status,
          o.payment,
          o.paymentRef,
          o.deliveryRef,
          o.orderDate,
          o.source || (String(o.deliveryRef || '').includes('Walk-in POS') ? 'POS Walk-in' : 'Streamlit'),
        ]);
        await writeTabValues(resolvedTabs.orders, [headerRow, ...rows]);
        pushedCounts.orders = pushOrders.length;
        sheetsConfig.dirtyCounts.orders = 0;
      }

      if (targets.includes('reviews') && resolvedTabs.reviews) {
        const headerRow = ['order_id', 'customer', 'product', 'rating', 'review', 'date'];
        const rows = pushReviews.map((r) => [
          r.orderId,
          r.customer,
          r.product,
          r.rating,
          r.review,
          r.date,
        ]);
        await writeTabValues(resolvedTabs.reviews, [headerRow, ...rows]);
        pushedCounts.reviews = pushReviews.length;
        sheetsConfig.dirtyCounts.reviews = 0;
      }

      if (targets.includes('pos_sales') && resolvedTabs.posSales) {
        const headerRow = [
          'bill_id',
          'date',
          'customer',
          'phone',
          'product_code',
          'product',
          'size',
          'color',
          'qty',
          'unit_price',
          'total',
          'payment',
        ];
        const rows = pushPosSales.map((s) => [
          s.billId,
          s.date,
          s.customer,
          s.phone,
          s.productCode,
          s.product,
          s.size,
          s.color,
          s.qty,
          s.unitPrice,
          s.total,
          s.payment,
        ]);
        await writeTabValues(resolvedTabs.posSales, [headerRow, ...rows]);
        pushedCounts.pos_sales = pushPosSales.length;
        sheetsConfig.dirtyCounts.posSales = 0;
      }

      sheetsConfig.lastSyncedAt = formatDateTime();
      persistSheetsConfig();

      return res.json({
        pushedCounts,
        lastSyncedAt: sheetsConfig.lastSyncedAt,
        dirtyCounts: sheetsConfig.dirtyCounts,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed writing to Google Sheets.',
      });
    }
  });

  app.post('/api/sheets/webhook', async (req, res) => {
    const webhookUrl = String(req.body?.webhookUrl ?? sheetsConfig.webhookUrl ?? '').trim();
    const autoSyncEnabled =
      req.body?.autoSyncEnabled !== undefined
        ? Boolean(req.body.autoSyncEnabled)
        : sheetsConfig.autoSyncEnabled;

    if (webhookUrl && !webhookUrl.startsWith('https://script.google.com/')) {
      return res.status(400).json({
        error: 'Bridge URL should start with https://script.google.com/',
      });
    }

    sheetsConfig.webhookUrl = webhookUrl;
    sheetsConfig.autoSyncEnabled = autoSyncEnabled;
    persistSheetsConfig();

    if (webhookUrl) {
      const testRes = await callSheetBridge('get_state', {}, 8000);
      if (!testRes.ok) {
        return res.status(400).json({
          error: `Saved URL, but bridge test failed: ${testRes.error}`,
          config: sheetsConfig,
        });
      }
      return res.json({
        ok: true,
        tested: true,
        maxOrderId: Number(testRes.data?.maxOrderId || 0),
        sheetProductsCount: Array.isArray(testRes.data?.products)
          ? testRes.data?.products.length
          : 0,
        config: sheetsConfig,
      });
    }

    return res.json({ ok: true, tested: false, config: sheetsConfig });
  });

  // Two-Way Merge Sync (Deduplicated Order Merge + Stock Reconciliation)
  app.post('/api/sheets/sync-bidirectional', async (req, res) => {
    const token = getBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Please sign in with Google first.' });
    }
    const spreadsheetId = extractSpreadsheetId(
      req.body?.spreadsheetId || sheetsConfig.spreadsheetId
    );
    if (!spreadsheetId) {
      return res.status(400).json({ error: 'Missing Google Sheet ID.' });
    }

    const appSnapshotOrders: Order[] = Array.isArray(req.body?.orders)
      ? req.body.orders
      : orders;
    const appSnapshotProducts: Product[] = Array.isArray(req.body?.products)
      ? req.body.products
      : products;
    const preferAppProductPrices = Boolean(req.body?.preferAppProductPrices);

    try {
      const metaRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}?fields=properties.title,sheets.properties.title`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const meta = (await metaRes.json()) as {
        properties?: { title?: string };
        sheets?: Array<{ properties?: { title?: string } }>;
        error?: { message?: string };
      };
      if (!metaRes.ok) {
        return res.status(metaRes.status).json({
          error: meta.error?.message || 'Unable to access Google Sheet.',
        });
      }

      const sheetNames = (meta.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);
      const reqTabs = req.body?.tabs || sheetsConfig.tabs;
      const resolvedTabs = {
        products: reqTabs.products || findMatchingSheetTab(sheetNames, ['products', 'product']),
        orders: reqTabs.orders || findMatchingSheetTab(sheetNames, ['orders', 'order']),
        reviews: reqTabs.reviews || findMatchingSheetTab(sheetNames, ['Reviews', 'reviews', 'review']),
        posSales: reqTabs.posSales || findMatchingSheetTab(sheetNames, ['pos_sales', 'pos', 'possales']),
        banners: reqTabs.banners || findMatchingSheetTab(sheetNames, ['banners', 'banner']),
      };

      const ranges: string[] = [];
      if (resolvedTabs.products) ranges.push(`'${resolvedTabs.products}'!A:Z`);
      if (resolvedTabs.orders) ranges.push(`'${resolvedTabs.orders}'!A:Z`);
      const qs = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
      const batchRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values:batchGet?${qs}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const batchData = (await batchRes.json()) as {
        valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
      };

      const valueRanges = batchData.valueRanges || [];
      let vrIdx = 0;
      const sheetProductsMatrix = resolvedTabs.products ? valueRanges[vrIdx++]?.values || [] : [];
      const sheetOrdersMatrix = resolvedTabs.orders ? valueRanges[vrIdx++]?.values || [] : [];

      const sheetOrders = sheetOrdersMatrix.length > 0 ? parseOrdersMatrix(sheetOrdersMatrix, 1) : [];
      const sheetProducts = sheetProductsMatrix.length > 0 ? parseProductsMatrix(sheetProductsMatrix) : [];

      // Merge Orders deduplicated by (id | product | size | phone)
      const mergedMap = new Map<string, Order>();
      for (const so of sheetOrders) {
        mergedMap.set(orderSignature(so), so);
      }

      let pushedToSheetOrders = 0;
      let importedFromSheetOrders = sheetOrders.length;

      for (const ao of appSnapshotOrders) {
        const sig = orderSignature(ao);
        const existing = mergedMap.get(sig);
        if (!existing) {
          mergedMap.set(sig, {
            ...ao,
            source: ao.source || (String(ao.deliveryRef || '').includes('Walk-in POS') ? 'POS Walk-in' : 'Web App'),
          });
          pushedToSheetOrders++;
        } else {
          importedFromSheetOrders = Math.max(0, importedFromSheetOrders - 1);
          const appRank = STATUS_RANK[ao.status] || 1;
          const sheetRank = STATUS_RANK[existing.status] || 1;
          const useApp =
            appRank > sheetRank ||
            (appRank === sheetRank &&
              ((ao.payment === 'Yes' && existing.payment !== 'Yes') ||
                Boolean(ao.deliveryRef && !existing.deliveryRef) ||
                Boolean(ao.paymentRef && !existing.paymentRef)));
          mergedMap.set(sig, {
            ...existing,
            status: useApp ? ao.status : existing.status,
            payment: useApp ? ao.payment : existing.payment,
            paymentRef: useApp ? ao.paymentRef || existing.paymentRef : existing.paymentRef,
            deliveryRef: useApp ? ao.deliveryRef || existing.deliveryRef : existing.deliveryRef,
            source: ao.source || existing.source || 'Streamlit',
          });
          if (useApp) pushedToSheetOrders++;
        }
      }

      const mergedOrders = Array.from(mergedMap.values())
        .sort((a, b) => (a.id !== b.id ? a.id - b.id : a.rowId - b.rowId))
        .map((o, i) => ({ ...o, rowId: i + 1 }));

      orders = mergedOrders;

      // Reconcile Products preserving Sheet extra columns & latest/lowest stocks
      const appProdByCode = new Map(
        appSnapshotProducts.map((p) => [p.productCode.trim().toUpperCase(), p])
      );
      const sheetProdByCode = new Map(
        sheetProducts.map((p) => [p.productCode.trim().toUpperCase(), p])
      );

      const mergedProducts: Product[] = [];
      const allCodes = new Set([
        ...sheetProdByCode.keys(),
        ...appProdByCode.keys(),
      ]);

      for (const code of allCodes) {
        const sp = sheetProdByCode.get(code);
        const ap = appProdByCode.get(code);
        if (sp && ap) {
          mergedProducts.push({
            ...sp,
            mrp: preferAppProductPrices ? ap.mrp : sp.mrp,
            sellingPrice: preferAppProductPrices ? ap.sellingPrice : sp.sellingPrice,
            stock: preferAppProductPrices ? ap.stock : Math.min(sp.stock, ap.stock),
            isNewArrival: ap.isNewArrival,
            addedAt: ap.addedAt,
          });
        } else if (ap) {
          mergedProducts.push(ap);
        } else if (sp) {
          mergedProducts.push({
            ...sp,
            isNewArrival: true,
            addedAt: new Date().toISOString(),
          });
        }
      }
      mergedProducts.sort((a, b) => a.id - b.id);
      if (mergedProducts.length > 0) {
        products = mergedProducts;
        categories = buildCategoriesFromProducts(products);
      }

      // Write reconciled Orders back to Google Sheet
      if (resolvedTabs.orders) {
        const orderHeader = [
          'id', 'customer', 'phone', 'pincode', 'state', 'city', 'address',
          'product', 'size', 'color', 'quantity', 'total', 'status',
          'payment', 'payment_ref', 'delivery_ref', 'order_date', 'source',
        ];
        const orderRows = mergedOrders.map((o) => [
          o.id, o.customer, o.phone, o.pincode, o.state, o.city, o.address,
          o.product, o.size, o.color, o.quantity, o.total, o.status,
          o.payment, o.paymentRef, o.deliveryRef, o.orderDate,
          o.source || (String(o.deliveryRef || '').includes('Walk-in POS') ? 'POS Walk-in' : 'Streamlit'),
        ]);
        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(`'${resolvedTabs.orders}'!A:Z`)}:clear`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          }
        );
        const ordPutRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(`'${resolvedTabs.orders}'!A1`)}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ values: [orderHeader, ...orderRows] }),
          }
        );
        if (!ordPutRes.ok) {
          const errData = (await ordPutRes.json()) as { error?: { message?: string } };
          throw new Error(errData.error?.message || `Failed writing orders to "${resolvedTabs.orders}".`);
        }
      }

      // Write reconciled Products back to Google Sheet preserving extra QR columns
      let syncedStockCount = 0;
      if (resolvedTabs.products && products.length > 0) {
        const existingHeader = (sheetProductsMatrix[0] || []).map((h) => String(h || ''));
        const extraHeaders = existingHeader.slice(11);
        const codeColIdx = existingHeader.findIndex(
          (h) => h.toLowerCase().replace(/[^a-z0-9]/g, '') === 'productcode'
        );
        const extraByCode = new Map<string, unknown[]>();
        for (let i = 1; i < sheetProductsMatrix.length; i++) {
          const row = sheetProductsMatrix[i] || [];
          const c = String(row[codeColIdx >= 0 ? codeColIdx : 10] || '').trim().toUpperCase();
          if (c) extraByCode.set(c, row.slice(11));
        }

        for (const p of products) {
          const prevSheet = sheetProdByCode.get(p.productCode.trim().toUpperCase());
          if (!prevSheet || prevSheet.stock !== p.stock || prevSheet.sellingPrice !== p.sellingPrice) {
            syncedStockCount++;
          }
        }

        const prodHeader = [
          'id', 'name', 'MRP', 'Selling Price', 'size', 'stock',
          'image', 'category', 'color', 'video', 'Product Code', ...extraHeaders,
        ];
        const prodRows = products.map((p) => [
          p.id, p.name, p.mrp, p.sellingPrice, p.size, p.stock,
          p.image, p.category, p.color, p.video, p.productCode,
          ...(extraByCode.get(p.productCode.toUpperCase()) || []),
        ]);
        await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(`'${resolvedTabs.products}'!A:Z`)}:clear`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          }
        );
        const prodPutRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
            spreadsheetId
          )}/values/${encodeURIComponent(`'${resolvedTabs.products}'!A1`)}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ values: [prodHeader, ...prodRows] }),
          }
        );
        if (!prodPutRes.ok) {
          const errData = (await prodPutRes.json()) as { error?: { message?: string } };
          throw new Error(errData.error?.message || `Failed writing products to "${resolvedTabs.products}".`);
        }
      }

      recalculateCounters();
      persistStore();
      sheetsConfig = {
        ...sheetsConfig,
        spreadsheetId,
        spreadsheetTitle: meta.properties?.title || sheetsConfig.spreadsheetTitle || 'Google Sheet',
        tabs: resolvedTabs,
        lastSyncedAt: formatDateTime(),
        dirtyCounts: { ...sheetsConfig.dirtyCounts, orders: 0, products: 0 },
      };
      persistSheetsConfig();

      const maxOrderId = mergedOrders.reduce((m, o) => Math.max(m, o.id), 0);

      return res.json({
        ok: true,
        maxOrderId,
        mergedOrdersCount: mergedOrders.length,
        importedFromSheetOrders,
        pushedToSheetOrders,
        syncedStockCount,
        lastSyncedAt: sheetsConfig.lastSyncedAt,
        snapshot: { products, orders, reviews, posSales, banners },
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Bidirectional sync failed.',
      });
    }
  });

  app.get('/api/pincode/:pin', async (req, res) => {
    const pin = String(req.params.pin || '').trim();
    if (!/^\d{6}$/.test(pin)) {
      return res.status(400).json({ error: 'Invalid PIN Code' });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const resp = await fetch(`https://api.postalpincode.in/pincode/${pin}`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (resp.ok) {
        const data = (await resp.json()) as Array<{
          Status?: string;
          PostOffice?: Array<{ District?: string; State?: string }>;
        }>;
        const first = data?.[0];
        if (first?.Status === 'Success' && first.PostOffice?.length) {
          const po = first.PostOffice[0];
          return res.json({
            district: po.District || '',
            state: po.State || '',
          });
        }
      }
    } catch {
      // Fall through to local prefix fallback
    }

    const exact = PINCODE_PREFIX_FALLBACK[pin];
    if (exact) return res.json(exact);
    const prefix3 = PINCODE_PREFIX_FALLBACK[pin.slice(0, 3)];
    if (prefix3) return res.json(prefix3);

    return res.json({ district: 'Local Area', state: 'India' });
  });

  // Google Play Trusted Web Activity (TWA) Digital Asset Links verification
  app.get('/.well-known/assetlinks.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (androidAppConfig.sha256Fingerprints.length === 0) {
      return res.json([]);
    }
    return res.json([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: androidAppConfig.packageName,
          sha256_cert_fingerprints: androidAppConfig.sha256Fingerprints,
        },
      },
    ]);
  });

  app.get('/api/android/assetlinks-config', (_req, res) => {
    res.json(androidAppConfig);
  });

  app.post('/api/android/assetlinks-config', (req, res) => {
    const pkg = String(req.body?.packageName || '').trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(pkg)) {
      return res.status(400).json({
        error: 'Enter a valid Android Package ID (e.g., com.sajaitomay.store).',
      });
    }
    const rawList: string[] = Array.isArray(req.body?.sha256Fingerprints)
      ? req.body.sha256Fingerprints.map((x: unknown) => String(x || ''))
      : String(req.body?.sha256Text || '')
          .split(/[\n,]+/)
          .map((s) => s.trim());

    const normalized: string[] = [];
    for (const fp of rawList) {
      const cleaned = fp.trim().toUpperCase();
      if (!cleaned) continue;
      if (!/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(cleaned)) {
        return res.status(400).json({
          error:
            'Each SHA-256 fingerprint must be 32 colon-separated hex pairs (e.g., AA:BB:CC:...).',
        });
      }
      if (!normalized.includes(cleaned)) normalized.push(cleaned);
    }

    androidAppConfig = {
      packageName: pkg,
      sha256Fingerprints: normalized,
    };
    persistAndroidAppConfig();
    return res.json({ ok: true, config: androidAppConfig });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        return next();
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sajai Tomay server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
