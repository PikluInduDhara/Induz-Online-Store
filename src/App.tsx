import React, { useCallback, useEffect, useState } from 'react';
import { Package, Search, ShoppingCart, User } from 'lucide-react';
import type {
  Banner,
  CampaignSettings,
  CartItem,
  Category,
  GroupedProduct,
  LastOrderInfo,
  Product,
} from './types';
import { ShopPage } from './components/ShopPage';
import { ProductDetails } from './components/ProductDetails';
import { CartPage } from './components/CartPage';
import { TrackingPage } from './components/TrackingPage';
import { AdminPanel, type AdminTab } from './components/AdminPanel';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator, PWAInstallButton } from './components/PWAComponents';
import {
  buildCategoriesFromProducts,
  subscribePublicStorefront,
} from './utils/firebaseStore';
import { DEFAULT_CAMPAIGN_SETTINGS } from './utils/festiveEngine';

type Page = 'shop' | 'product' | 'cart' | 'tracking';

export function App() {
  const [mode, setMode] = useState<'Customer' | 'Admin'>('Customer');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminAuthed, setAdminAuthed] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [adminTab, setAdminTab] = useState<AdminTab>('dashboard');

  const [products, setProducts] = useState<Product[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [campaign, setCampaign] = useState<CampaignSettings>(
    DEFAULT_CAMPAIGN_SETTINGS
  );
  const [firestoreReady, setFirestoreReady] = useState(false);

  const [page, setPage] = useState<Page>('shop');
  const [searchText, setSearchText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('For You');
  const [selectedProduct, setSelectedProduct] = useState<GroupedProduct | null>(
    null
  );
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = sessionStorage.getItem('sajai_tomay_cart_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore storage error
    }
    return [];
  });
  const [lastOrder, setLastOrder] = useState<LastOrderInfo | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem('sajai_tomay_cart_v1', JSON.stringify(cart));
    } catch {
      // Ignore storage error
    }
  }, [cart]);

  const loadFallbackStorefront = useCallback(async () => {
    const resp = await fetch('/api/storefront');
    if (!resp.ok) return;
    const data = await resp.json();
    const list: Product[] = Array.isArray(data.products) ? data.products : [];
    setProducts((prev) => (firestoreReady && prev.length > 0 ? prev : list));
    setBanners((prev) =>
      firestoreReady && prev.length > 0
        ? prev
        : Array.isArray(data.banners)
          ? data.banners
          : []
    );
    setCategories((prev) =>
      firestoreReady && prev.length > 0
        ? prev
        : Array.isArray(data.categories)
          ? data.categories
          : buildCategoriesFromProducts(list)
    );
    if (data.campaign && !firestoreReady) {
      setCampaign(data.campaign);
    }
  }, [firestoreReady]);

  useEffect(() => {
    loadFallbackStorefront();
    const unsub = subscribePublicStorefront({
      onProducts: (fsProducts, hasDocs) => {
        if (hasDocs) {
          setFirestoreReady(true);
          setProducts(fsProducts);
          setCategories(buildCategoriesFromProducts(fsProducts));
        }
      },
      onBanners: (fsBanners) => {
        if (fsBanners.length > 0) {
          setBanners(fsBanners);
        }
      },
      onCampaign: (fsCampaign) => {
        setCampaign(fsCampaign);
      },
    });
    return () => unsub();
  }, []);

  // QR Code URL support (?code=S001 / ?code=ST0001)
  useEffect(() => {
    if (products.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code')?.trim().toUpperCase();
    if (!code) return;

    const matched = products.filter(
      (p) => p.productCode.trim().toUpperCase() === code
    );
    if (matched.length > 0) {
      const first = matched[0];
      const cost = Math.round(Number(first.sellingPrice) || 0);
      const mrp = Math.round(Number(first.mrp) || cost);
      const discount = mrp > 0 ? Math.round(((mrp - cost) / mrp) * 100) : 0;
      setSelectedProduct({
        name: first.name,
        category: first.category,
        cost,
        mrp,
        discount,
        image: first.image,
        items: matched,
      });
      setPage('product');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [products]);

  const cartQty = cart.reduce((sum, item) => sum + item.qty, 0);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError('');
    const resp = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: adminPassword }),
    });
    if (resp.ok) {
      setAdminAuthed(true);
    } else {
      setAdminError('Incorrect password');
    }
  };

  const handleAddToBag = (
    product: Product,
    qty: number,
    size: string,
    selectedColor: string,
    goToCart = false
  ) => {
    const availStock = Math.max(0, Number(product.stock || 0));
    setCart((prev) => {
      const idx = prev.findIndex(
        (c) =>
          c.product.productCode === product.productCode &&
          c.size === size &&
          c.selectedColor === selectedColor
      );
      if (idx !== -1) {
        const copy = [...prev];
        const nextQty =
          availStock > 0
            ? Math.min(availStock, copy[idx].qty + qty)
            : copy[idx].qty + qty;
        copy[idx] = { ...copy[idx], product, qty: nextQty };
        return copy;
      }
      const clampedQty = availStock > 0 ? Math.min(availStock, Math.max(1, qty)) : Math.max(1, qty);
      return [...prev, { product, qty: clampedQty, size, selectedColor }];
    });
    setLastOrder(null);
    if (goToCart) {
      setPage('cart');
    }
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#f1f3f6] flex flex-col">
        {/* Flipkart Royal Blue Sticky Header */}
        <header className="sticky top-0 z-40 bg-[#2874F0] text-white shadow-sm">
          <div className="max-w-[1280px] mx-auto px-4 h-16 flex items-center justify-between gap-4 md:gap-8">
            {/* Zone 1: Brand Mark */}
            <button
              onClick={() => {
                setMode('Customer');
                setSearchText('');
                setSelectedCategory('For You');
                setPage('shop');
              }}
              className="flex items-center gap-2 shrink-0 cursor-pointer text-left"
            >
              <img
                src="/images/logo.png"
                alt="Sajai Tomay"
                className="h-8 w-8 rounded-sm object-cover bg-white p-0.5"
              />
              <span className="text-lg md:text-xl font-extrabold italic tracking-tight whitespace-nowrap">
                Sajai Tomay
              </span>
            </button>

            {/* Zone 2: Integrated White Flipkart Search Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setMode('Customer');
                setPage('shop');
              }}
              className="hidden sm:flex flex-1 max-w-xl bg-white rounded-sm overflow-hidden shadow-xs"
            >
              <input
                type="text"
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  if (mode !== 'Customer' || page !== 'shop') {
                    setMode('Customer');
                    setPage('shop');
                  }
                }}
                placeholder="Search for sarees, dresses, jewellery or product code (ST0001)"
                className="flex-1 px-4 py-2 text-sm text-[#212121] placeholder:text-[#878787] focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Search"
                className="px-4 text-[#2874F0] hover:bg-[#f8f9fa] flex items-center justify-center cursor-pointer"
              >
                <Search className="w-4 h-4" />
              </button>
            </form>

            {/* Zone 3: Single-line Header Actions */}
            <nav className="flex items-center gap-3 md:gap-5 shrink-0">
              <PWAInstallButton />
              <button
                onClick={() => {
                  setMode('Customer');
                  setPage('tracking');
                }}
                className="hidden md:flex items-center gap-1.5 text-sm font-semibold text-white hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Package className="w-4 h-4" />
                Track Order
              </button>

              <button
                onClick={() => {
                  setMode('Customer');
                  setPage('cart');
                }}
                className="flex items-center gap-1.5 text-sm font-semibold text-white hover:underline whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
              >
                <ShoppingCart className="w-4 h-4" />
                Cart ({cartQty})
              </button>

              <button
                onClick={() => {
                  if (mode === 'Admin') {
                    setMode('Customer');
                    setPage('shop');
                  } else {
                    setMode('Admin');
                  }
                }}
                className="px-4 py-1.5 rounded-sm bg-white text-[#2874F0] text-xs font-bold hover:bg-[#f8f9fa] transition whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
              >
                <User className="w-3.5 h-3.5" />
                {mode === 'Admin' ? 'Storefront' : 'Admin'}
              </button>
            </nav>
          </div>

          {/* Mobile Search Row */}
          <div className="sm:hidden px-4 pb-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setMode('Customer');
                setPage('shop');
              }}
              className="flex bg-white rounded-sm overflow-hidden"
            >
              <input
                type="text"
                value={searchText}
                onChange={(e) => {
                  setSearchText(e.target.value);
                  setMode('Customer');
                  setPage('shop');
                }}
                placeholder="Search sarees, dresses, jewellery or code"
                className="flex-1 px-3 py-1.5 text-sm text-[#212121] focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Search"
                className="px-3 text-[#2874F0] flex items-center justify-center"
              >
                <Search className="w-4 h-4" />
              </button>
            </form>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 max-w-[1280px] w-full mx-auto px-3 md:px-4 py-4 pb-20 md:pb-8">
          {mode === 'Admin' ? (
            adminAuthed ? (
              <AdminPanel
                activeTab={adminTab}
                onChangeTab={setAdminTab}
                products={products}
                banners={banners}
                campaign={campaign}
                onUpdateCampaign={setCampaign}
                firestoreReady={firestoreReady}
                onRefreshStore={loadFallbackStorefront}
              />
            ) : (
              <div className="max-w-md mx-auto mt-10 fk-card p-6 space-y-4">
                <div className="border-b border-[#f0f2f5] pb-3">
                  <h2 className="text-lg font-bold text-[#212121]">
                    Sajai Tomay Seller Hub Login
                  </h2>
                  <p className="text-xs text-[#878787] mt-0.5">
                    Enter your Admin password to manage Dashboard, Products, POS Billing, and Orders.
                  </p>
                </div>
                <form onSubmit={handleAdminLogin} className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#878787] mb-1">
                      Admin Password
                    </label>
                    <input
                      type="password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
                    />
                  </div>
                  {adminError && (
                    <div className="text-xs text-red-600 font-semibold">
                      {adminError}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      className="flex-1 py-2.5 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white font-bold text-xs cursor-pointer"
                    >
                      Login to Admin
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('Customer')}
                      className="px-4 py-2.5 rounded-sm border border-[#e0e4ea] bg-white text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              </div>
            )
          ) : (
            <>
              {page === 'shop' && (
                <ShopPage
                  products={products}
                  banners={banners}
                  categories={categories}
                  campaign={campaign}
                  searchText={searchText}
                  selectedCategory={selectedCategory}
                  onSelectCategory={setSelectedCategory}
                  onClearSearch={() => setSearchText('')}
                  onSelectProduct={(gp) => {
                    setSelectedProduct(gp);
                    setPage('product');
                  }}
                />
              )}

              {page === 'product' && selectedProduct && (
                <ProductDetails
                  group={selectedProduct}
                  campaign={campaign}
                  cartCount={cartQty}
                  onBack={() => setPage('shop')}
                  onGoToCart={() => setPage('cart')}
                  onAddToBag={handleAddToBag}
                />
              )}

              {page === 'cart' && (
                <CartPage
                  cart={cart}
                  lastOrder={lastOrder}
                  campaign={campaign}
                  firestoreReady={firestoreReady}
                  onUpdateQty={(idx, newQty) =>
                    setCart((prev) =>
                      prev.map((c, i) => (i === idx ? { ...c, qty: newQty } : c))
                    )
                  }
                  onRemoveItem={(idx) =>
                    setCart((prev) => prev.filter((_, i) => i !== idx))
                  }
                  onContinueShopping={() => setPage('shop')}
                  onOrderSuccess={(info) => {
                    setLastOrder(info);
                    setCart([]);
                    if (!firestoreReady) loadFallbackStorefront();
                  }}
                  onNextOrder={() => {
                    setLastOrder(null);
                    setSearchText('');
                    setSelectedCategory('For You');
                    setPage('shop');
                  }}
                />
              )}

              {page === 'tracking' && (
                <TrackingPage
                  firestoreReady={firestoreReady}
                  onBack={() => setPage('shop')}
                />
              )}
            </>
          )}
        </main>

        {/* Bottom Mobile Nav */}
        {mode === 'Customer' && (
          <nav className="md:hidden fixed bottom-0 left-0 w-full bg-white border-t border-[#e0e4ea] flex justify-around py-2.5 z-40 shadow-[0_-2px_8px_rgba(0,0,0,0.06)]">
            <button
              onClick={() => {
                setSelectedCategory('For You');
                setSearchText('');
                setPage('shop');
              }}
              className={`text-xs font-bold cursor-pointer ${
                page === 'shop' ? 'text-[#2874F0]' : 'text-[#878787]'
              }`}
            >
              Shop
            </button>
            <button
              onClick={() => setPage('cart')}
              className={`text-xs font-bold cursor-pointer tabular-nums ${
                page === 'cart' ? 'text-[#2874F0]' : 'text-[#878787]'
              }`}
            >
              Cart ({cartQty})
            </button>
            <button
              onClick={() => setPage('tracking')}
              className={`text-xs font-bold cursor-pointer ${
                page === 'tracking' ? 'text-[#2874F0]' : 'text-[#878787]'
              }`}
            >
              Track Order
            </button>
          </nav>
        )}
        <OfflineIndicator />
      </div>
    </ErrorBoundary>
  );
}

export default App;
