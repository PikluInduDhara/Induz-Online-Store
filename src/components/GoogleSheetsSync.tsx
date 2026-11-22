import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Copy,
  FileSpreadsheet,
  Link2,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import {
  getAccessToken,
  getCurrentGoogleUser,
  googleSignIn,
  googleSignOut,
  initAuth,
  isAdminUser,
} from '../utils/googleAuth';
import {
  syncCountersMinOrderIdInFirestore,
  syncStoreSnapshotToFirestore,
} from '../utils/firebaseStore';
import { GOOGLE_SHEET_BRIDGE_SCRIPT } from '../utils/appsScriptTemplate';
import type { Order, PosSale, Product, Review } from '../types';

interface SheetsConfigResponse {
  spreadsheetId: string;
  spreadsheetTitle: string;
  lastSyncedAt: string;
  webhookUrl?: string;
  autoSyncEnabled?: boolean;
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

interface GoogleSheetsSyncProps {
  counts: {
    products: number;
    orders: number;
    reviews: number;
  };
  existingProducts: Product[];
  snapshot: {
    products: Product[];
    orders: Order[];
    reviews: Review[];
    posSales: PosSale[];
  };
  onSynced: () => Promise<void>;
  onConfigUpdated?: () => void;
}

type PushTarget = 'products' | 'orders' | 'reviews' | 'pos_sales';

export const GoogleSheetsSync: React.FC<GoogleSheetsSyncProps> = ({
  counts,
  existingProducts,
  snapshot,
  onSynced,
  onConfigUpdated,
}) => {
  const [needsAuth, setNeedsAuth] = useState(true);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [sheetInput, setSheetInput] = useState('');
  const [sheetTitle, setSheetTitle] = useState('');
  const [availableTabs, setAvailableTabs] = useState<string[]>([]);
  const [tabs, setTabs] = useState({
    products: 'products',
    orders: 'orders',
    reviews: 'Reviews',
    posSales: 'pos_sales',
    banners: 'banners',
  });
  const [lastSyncedAt, setLastSyncedAt] = useState('');
  const [dirtyCounts, setDirtyCounts] = useState({
    products: 0,
    orders: 0,
    reviews: 0,
    posSales: 0,
  });

  const [webhookUrl, setWebhookUrl] = useState('');
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);
  const [showBridgeSetup, setShowBridgeSetup] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(
    null
  );

  // Explicit confirmation modals for mutating Google Sheet operations
  const [confirmPushOpen, setConfirmPushOpen] = useState(false);
  const [confirmBidirectionalOpen, setConfirmBidirectionalOpen] = useState(false);
  const [confirmAutoSyncOpen, setConfirmAutoSyncOpen] = useState(false);
  const [pushTargets, setPushTargets] = useState<Record<PushTarget, boolean>>({
    products: true,
    orders: true,
    reviews: true,
    pos_sales: true,
  });

  const latestPropsRef = useRef({ snapshot, existingProducts, googleUser, onSynced });
  latestPropsRef.current = { snapshot, existingProducts, googleUser, onSynced };

  const loadConfig = async () => {
    try {
      const resp = await fetch('/api/sheets/config');
      if (!resp.ok) return;
      const cfg: SheetsConfigResponse = await resp.json();
      if (cfg.spreadsheetId) setSheetInput(cfg.spreadsheetId);
      if (cfg.spreadsheetTitle) setSheetTitle(cfg.spreadsheetTitle);
      if (cfg.lastSyncedAt) setLastSyncedAt(cfg.lastSyncedAt);
      if (cfg.webhookUrl !== undefined) {
        setWebhookUrl(cfg.webhookUrl);
        if (!cfg.webhookUrl) setShowBridgeSetup(true);
      } else {
        setShowBridgeSetup(true);
      }
      if (cfg.autoSyncEnabled !== undefined) setAutoSyncEnabled(Boolean(cfg.autoSyncEnabled));
      if (cfg.tabs) setTabs(cfg.tabs);
      if (cfg.dirtyCounts) setDirtyCounts(cfg.dirtyCounts);
    } catch {
      // Ignore config fetch error
    }
  };

  useEffect(() => {
    loadConfig();
    const unsub = initAuth(
      (user, token) => {
        setGoogleUser(user);
        setNeedsAuth(!token);
      },
      () => {
        setGoogleUser(getCurrentGoogleUser());
        setNeedsAuth(true);
      }
    );
    return () => unsub();
  }, []);

  const handleGoogleLogin = async () => {
    setIsLoggingIn(true);
    setStatusMsg(null);
    try {
      const res = await googleSignIn();
      if (res) {
        setGoogleUser(res.user);
        setNeedsAuth(false);
        setStatusMsg({
          ok: true,
          text: `Connected Google account (${res.user.email || 'Authenticated'}).`,
        });
      }
    } catch (err) {
      setStatusMsg({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'Google Sign-In failed or was cancelled.',
      });
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    await googleSignOut();
    setGoogleUser(null);
    setNeedsAuth(true);
    setStatusMsg({ ok: true, text: 'Signed out of Google Sheets.' });
  };

  const requireToken = async (): Promise<string | null> => {
    const token = await getAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setStatusMsg({
        ok: false,
        text: 'Please click "Sign in with Google" to authorize Google Sheets access.',
      });
      return null;
    }
    return token;
  };

  const handleInspectSheet = async () => {
    const token = await requireToken();
    if (!token) return;
    if (!sheetInput.trim()) {
      setStatusMsg({
        ok: false,
        text: 'Paste your SajaiTomayDB Google Sheet link or Spreadsheet ID first.',
      });
      return;
    }

    setBusyAction('inspect');
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/sheets/inspect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ spreadsheetUrl: sheetInput.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 401) setNeedsAuth(true);
        setStatusMsg({ ok: false, text: data.error || 'Could not inspect sheet.' });
        return;
      }
      setSheetInput(data.spreadsheetId);
      setSheetTitle(data.title);
      setAvailableTabs(data.sheetNames || []);
      if (data.detectedTabs) setTabs(data.detectedTabs);
      onConfigUpdated?.();
      setStatusMsg({
        ok: true,
        text: `Connected to "${data.title}" (${(data.sheetNames || []).length} tabs found).`,
      });
    } catch {
      setStatusMsg({ ok: false, text: 'Network error inspecting Google Sheet.' });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePullFromSheet = async () => {
    const token = await requireToken();
    if (!token) return;
    if (!sheetInput.trim()) {
      setStatusMsg({
        ok: false,
        text: 'Enter your Google Sheet URL or ID first.',
      });
      return;
    }

    setBusyAction('pull');
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/sheets/pull', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          spreadsheetId: sheetInput.trim(),
          tabs,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 401) setNeedsAuth(true);
        setStatusMsg({ ok: false, text: data.error || 'Pull failed.' });
        return;
      }
      setSheetTitle(data.title || sheetTitle);
      setLastSyncedAt(data.lastSyncedAt || '');
      setDirtyCounts({ products: 0, orders: 0, reviews: 0, posSales: 0 });
      if (data.tabs) setTabs(data.tabs);

      let newArrivalsAdded = Array.isArray(data.newArrivalCodes)
        ? data.newArrivalCodes.length
        : 0;
      let syncedToCloud = false;

      if (data.snapshot && isAdminUser(googleUser)) {
        const res = await syncStoreSnapshotToFirestore({
          products: data.snapshot.products,
          orders: data.snapshot.orders,
          reviews: data.snapshot.reviews,
          posSales: data.snapshot.posSales,
          banners: data.snapshot.banners,
          existingProducts,
        });
        newArrivalsAdded = res.newArrivalCount;
        syncedToCloud = true;
      }

      await onSynced();
      onConfigUpdated?.();
      const arrivalNote =
        newArrivalsAdded > 0
          ? ` ${newArrivalsAdded} new item(s) automatically marked as New Arrivals.`
          : '';
      const cloudNote = syncedToCloud
        ? ' Live Cloud Database updated across all devices.'
        : '';
      setStatusMsg({
        ok: true,
        text: `Pulled from "${data.title}": ${data.counts.products} products, ${data.counts.orders} orders, ${data.counts.reviews} reviews, ${data.counts.posSales} POS sales.${arrivalNote}${cloudNote}`,
      });
    } catch (err) {
      setStatusMsg({
        ok: false,
        text:
          err instanceof Error
            ? `Failed pulling/syncing data: ${err.message}`
            : 'Failed pulling data from Google Sheets.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const selectedTargets = (Object.keys(pushTargets) as PushTarget[]).filter(
    (k) => pushTargets[k]
  );

  const handleConfirmedPush = async () => {
    setConfirmPushOpen(false);
    const token = await requireToken();
    if (!token) return;
    if (selectedTargets.length === 0) {
      setStatusMsg({ ok: false, text: 'Select at least one tab to update.' });
      return;
    }

    setBusyAction('push');
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/sheets/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          spreadsheetId: sheetInput.trim(),
          targets: selectedTargets,
          tabs,
          snapshot,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 401) setNeedsAuth(true);
        setStatusMsg({ ok: false, text: data.error || 'Push failed.' });
        return;
      }
      setLastSyncedAt(data.lastSyncedAt || '');
      if (data.dirtyCounts) setDirtyCounts(data.dirtyCounts);
      onConfigUpdated?.();
      const summary = Object.entries(data.pushedCounts || {})
        .map(([k, v]) => `${k}: ${v} rows`)
        .join(', ');
      setStatusMsg({
        ok: true,
        text: `Google Sheet backup updated successfully (${summary}).`,
      });
    } catch {
      setStatusMsg({ ok: false, text: 'Failed updating Google Sheet.' });
    } finally {
      setBusyAction(null);
    }
  };

  const runBidirectionalSync = useCallback(
    async (silent = false) => {
      const token = await getAccessToken();
      if (!token) {
        if (!silent) {
          setNeedsAuth(true);
          setStatusMsg({
            ok: false,
            text: 'Please click "Sign in with Google" to authorize Google Sheets access.',
          });
        }
        return;
      }
      if (!sheetInput.trim()) {
        if (!silent) {
          setStatusMsg({
            ok: false,
            text: 'Enter your Google Sheet URL or ID first.',
          });
        }
        return;
      }

      if (!silent) {
        setBusyAction('bidirectional');
        setStatusMsg(null);
      }

      try {
        const cur = latestPropsRef.current;
        const resp = await fetch('/api/sheets/sync-bidirectional', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            spreadsheetId: sheetInput.trim(),
            tabs,
            orders: cur.snapshot.orders,
            products: cur.snapshot.products,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          if (resp.status === 401) setNeedsAuth(true);
          if (!silent) {
            setStatusMsg({ ok: false, text: data.error || 'Two-way merge sync failed.' });
          }
          return;
        }

        if (data.lastSyncedAt) setLastSyncedAt(data.lastSyncedAt);
        setDirtyCounts((prev) => ({ ...prev, orders: 0, products: 0 }));

        if (data.snapshot && isAdminUser(cur.googleUser)) {
          await syncStoreSnapshotToFirestore({
            products: data.snapshot.products,
            orders: data.snapshot.orders,
            reviews: data.snapshot.reviews,
            posSales: data.snapshot.posSales,
            banners: data.snapshot.banners,
            existingProducts: cur.existingProducts,
          });
          if (Number(data.maxOrderId) > 0) {
            await syncCountersMinOrderIdInFirestore(Number(data.maxOrderId));
          }
        }

        await cur.onSynced();
        onConfigUpdated?.();

        if (!silent) {
          setStatusMsg({
            ok: true,
            text: `Two-way merge complete (${data.mergedOrdersCount} total orders · ${data.importedFromSheetOrders} merged from Sheet · ${data.pushedToSheetOrders} updated to Sheet · ${data.syncedStockCount || 0} stock/price updates · Next unified Order ID #${Number(data.maxOrderId || 0) + 1}).`,
          });
        }
      } catch (err) {
        if (!silent) {
          setStatusMsg({
            ok: false,
            text:
              err instanceof Error
                ? `Two-way sync error: ${err.message}`
                : 'Two-way merge sync failed.',
          });
        }
      } finally {
        if (!silent) setBusyAction(null);
      }
    },
    [sheetInput, tabs, onConfigUpdated]
  );

  const handleSaveBridgeUrl = async (nextAuto?: boolean) => {
    setBusyAction('webhook');
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/sheets/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhookUrl: webhookUrl.trim(),
          autoSyncEnabled: nextAuto !== undefined ? nextAuto : autoSyncEnabled,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setStatusMsg({ ok: false, text: data.error || 'Could not save Bridge URL.' });
        return;
      }
      if (data.config?.autoSyncEnabled !== undefined) {
        setAutoSyncEnabled(Boolean(data.config.autoSyncEnabled));
      }
      onConfigUpdated?.();
      if (data.tested) {
        setStatusMsg({
          ok: true,
          text: `24/7 Google Sheet Bridge verified & active! Latest Sheet Order ID: #${data.maxOrderId || 0} (${data.sheetProductsCount || 0} products reachable in real time).`,
        });
      } else {
        setStatusMsg({
          ok: true,
          text: 'Bridge settings saved.',
        });
      }
    } catch {
      setStatusMsg({ ok: false, text: 'Network error testing Apps Script Bridge.' });
    } finally {
      setBusyAction(null);
    }
  };

  const totalPendingChanges =
    dirtyCounts.products +
    dirtyCounts.orders +
    dirtyCounts.reviews +
    dirtyCounts.posSales;

  return (
    <div className="fk-card p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 pb-3 border-b border-[#f0f2f5]">
        <div className="space-y-1">
          <h3 className="text-base font-bold text-[#212121] flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-[#388E3C]" />
            Google Sheet Import &amp; Backup (SajaiTomayDB)
          </h3>
          <p className="text-xs text-[#878787]">
            Your store inventory, customer bookings, and POS stock run live in real time on Cloud Firestore. Pull from SajaiTomayDB anytime to import new products (automatically highlighted as New Arrivals), or push a manual backup to your sheet.
          </p>
        </div>

        {/* Google Auth Control */}
        <div>
          {needsAuth ? (
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={isLoggingIn}
              className="gsi-material-button"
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
                  {isLoggingIn ? 'Signing in...' : 'Sign in with Google'}
                </span>
              </div>
            </button>
          ) : (
            <div className="flex items-center gap-3 bg-[#f8f9fa] border border-[#e0e4ea] rounded-sm px-3 py-1.5">
              <div className="text-xs">
                <div className="font-semibold text-[#388E3C] flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Google Connected
                </div>
                <div className="text-[11px] text-[#878787]">
                  {googleUser?.email || 'Authenticated'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleGoogleLogout}
                className="px-2.5 py-1 rounded-sm border border-[#e0e4ea] bg-white hover:border-red-400 text-[11px] font-semibold text-[#212121] flex items-center gap-1 cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Spreadsheet URL / ID Input */}
      <div className="space-y-2">
        <label className="block text-xs font-semibold text-[#212121]">
          SajaiTomayDB Google Sheet URL or Spreadsheet ID
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={sheetInput}
            onChange={(e) => setSheetInput(e.target.value)}
            placeholder="Paste https://docs.google.com/spreadsheets/d/.../edit or Spreadsheet ID"
            className="flex-1 min-w-[260px] rounded-sm border border-[#e0e4ea] px-3 py-2 text-sm focus:outline-none focus:border-[#2874F0]"
          />
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={handleInspectSheet}
            className="px-4 py-2 rounded-sm border border-[#2874F0] text-[#2874F0] hover:bg-[#f0f5ff] font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {busyAction === 'inspect' ? 'Checking...' : 'Check & Detect Tabs'}
          </button>
        </div>
        {(sheetTitle || lastSyncedAt) && (
          <div className="text-xs text-[#878787] flex flex-wrap gap-4 pt-1">
            {sheetTitle && (
              <span>
                Linked Sheet: <strong className="text-[#212121]">{sheetTitle}</strong>
              </span>
            )}
            {lastSyncedAt && (
              <span>
                Last Synced: <strong className="text-[#212121]">{lastSyncedAt}</strong>
              </span>
            )}
            {totalPendingChanges > 0 && (
              <span className="text-[#FF9F00] font-semibold">
                {totalPendingChanges} local storefront change(s) ready to push
              </span>
            )}
          </div>
        )}
      </div>

      {/* Detected Tab Mapping */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-[#f8f9fa] border border-[#e0e4ea] rounded-sm p-3">
        {(
          [
            ['products', 'Products Tab'],
            ['orders', 'Orders Tab'],
            ['reviews', 'Reviews Tab'],
            ['posSales', 'POS Sales Tab'],
            ['banners', 'Banners Tab'],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <label className="block text-[11px] font-semibold text-[#878787] mb-1">
              {label}
            </label>
            {availableTabs.length > 0 ? (
              <select
                value={tabs[key]}
                onChange={(e) =>
                  setTabs((prev) => ({ ...prev, [key]: e.target.value }))
                }
                className="w-full rounded-sm border border-[#e0e4ea] px-2 py-1.5 text-xs bg-white"
              >
                <option value="">(Skip)</option>
                {availableTabs.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={tabs[key]}
                onChange={(e) =>
                  setTabs((prev) => ({ ...prev, [key]: e.target.value }))
                }
                className="w-full rounded-sm border border-[#e0e4ea] px-2 py-1.5 text-xs bg-white"
              />
            )}
          </div>
        ))}
      </div>

      {/* Pull, Two-Way Merge & Push Controls */}
      <div className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handlePullFromSheet}
              className="px-4 py-2.5 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white font-bold text-xs flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
            >
              <CloudDownload className="w-4 h-4" />
              {busyAction === 'pull'
                ? 'Pulling Data...'
                : 'Pull from Google Sheet'}
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                if (!sheetInput.trim()) {
                  setStatusMsg({
                    ok: false,
                    text: 'Enter your Google Sheet URL or ID first.',
                  });
                  return;
                }
                setConfirmBidirectionalOpen(true);
              }}
              className="px-4 py-2.5 rounded-sm bg-[#388E3C] hover:bg-[#2e7d32] text-white font-bold text-xs flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
            >
              <ArrowLeftRight className="w-4 h-4" />
              {busyAction === 'bidirectional'
                ? 'Merging Sheet & App...'
                : 'Two-Way Sync Now (Streamlit + Web)'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(
                [
                  ['products', 'Products'],
                  ['orders', 'Orders'],
                  ['reviews', 'Reviews'],
                  ['pos_sales', 'POS Sales'],
                ] as Array<[PushTarget, string]>
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-1 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={pushTargets[key]}
                    onChange={(e) =>
                      setPushTargets((prev) => ({
                        ...prev,
                        [key]: e.target.checked,
                      }))
                    }
                    className="accent-[#FB641B]"
                  />
                  {label}
                </label>
              ))}
            </div>

            <button
              type="button"
              disabled={busyAction !== null || selectedTargets.length === 0}
              onClick={() => {
                if (!sheetInput.trim()) {
                  setStatusMsg({
                    ok: false,
                    text: 'Enter your Google Sheet URL or ID first.',
                  });
                  return;
                }
                setConfirmPushOpen(true);
              }}
              className="px-4 py-2.5 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white font-bold text-xs flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
            >
              <CloudUpload className="w-4 h-4" />
              {busyAction === 'push'
                ? 'Updating Google Sheet...'
                : 'Push Full Overwrite'}
            </button>
          </div>
        </div>

        {/* Opt-In Auto-Sync & 24/7 Bridge Toggle Bar */}
        <div className="rounded-sm border border-[#e0e4ea] bg-[#f8f9fa] p-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-[#212121] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSyncEnabled}
              onChange={(e) => {
                if (e.target.checked) {
                  setConfirmAutoSyncOpen(true);
                } else {
                  setAutoSyncEnabled(false);
                  handleSaveBridgeUrl(false);
                }
              }}
              className="accent-[#388E3C] w-4 h-4"
            />
            <span>
              Auto-Merge Every 25s &amp; On New Orders Across All Admin Tabs (keeps Streamlit &amp; Web app aligned)
            </span>
          </label>

          <button
            type="button"
            onClick={() => setShowBridgeSetup((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2874F0] hover:underline cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
            {webhookUrl
              ? '24/7 Google Sheet Bridge Configured (Edit)'
              : 'Setup 24/7 Unattended Apps Script Bridge'}
          </button>
        </div>

        {/* 24/7 Google Apps Script Live Bridge Panel */}
        {(showBridgeSetup || Boolean(webhookUrl)) && (
          <div className="rounded-sm border border-[#bfdbfe] bg-[#f8fbff] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#212121]">
                  24/7 Automatic Google Sheet Order &amp; Stock Bridge (Apps Script Web App)
                </h4>
                <p className="text-[11px] text-[#878787] mt-0.5">
                  Allows customer orders placed from any browser (even when Admin is logged out) to append straight into your SajaiTomayDB orders tab, deduct product stock in Google Sheets immediately, and lock sequential Order IDs with your Streamlit app.
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(GOOGLE_SHEET_BRIDGE_SCRIPT);
                    setCopiedScript(true);
                    setTimeout(() => setCopiedScript(false), 2500);
                  } catch {
                    setStatusMsg({
                      ok: false,
                      text: 'Clipboard unavailable — select and copy the script manually below.',
                    });
                  }
                }}
                className="px-3 py-1.5 rounded-sm bg-white border border-[#2874F0] text-[#2874F0] hover:bg-[#eef4ff] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedScript ? 'Copied Bridge Script ✓' : 'Copy Code.gs Script'}
              </button>
            </div>

            {showBridgeSetup && (
              <ol className="text-[11px] text-[#212121] list-decimal list-inside space-y-1 bg-white border border-[#e0e4ea] rounded-sm p-3">
                <li>
                  Open your <strong>SajaiTomayDB</strong> Google Sheet → click <strong>Extensions → Apps Script</strong>.
                </li>
                <li>
                  Replace the editor code with the copied <strong>Code.gs</strong> script above and click Save.
                </li>
                <li>
                  Click <strong>Deploy → New deployment → Web app</strong> (Execute as: <strong>Me</strong>, Who has access: <strong>Anyone</strong>) → copy the Web App URL and paste it below.
                </li>
              </ol>
            )}

            <div className="flex flex-wrap gap-2">
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="Paste https://script.google.com/macros/s/.../exec"
                className="flex-1 min-w-[260px] rounded-sm border border-[#e0e4ea] px-3 py-2 text-xs bg-white focus:outline-none focus:border-[#2874F0]"
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => handleSaveBridgeUrl()}
                className="px-4 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {busyAction === 'webhook' ? 'Testing Bridge...' : 'Save & Test Bridge'}
              </button>
            </div>
          </div>
        )}
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-sm text-xs font-semibold border ${
            statusMsg.ok
              ? 'bg-[#e8f5e9] border-[#c8e6c9] text-[#2e7d32]'
              : 'bg-[#ffebee] border-[#ffcdd2] text-[#c62828]'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Mandatory Explicit Confirmation Dialog Before Writing Full Overwrite to Google Sheet */}
      {confirmPushOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-sheet-push-title"
        >
          <div className="bg-white rounded-sm border border-[#e0e4ea] shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-[#FB641B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4
                  id="confirm-sheet-push-title"
                  className="text-base font-bold text-[#212121]"
                >
                  Update &ldquo;{sheetTitle || 'Google Sheet'}&rdquo;?
                </h4>
                <p className="text-xs text-[#878787] leading-relaxed">
                  This will overwrite the selected tabs in your live Google Sheet with the current data in this storefront:
                </p>
              </div>
            </div>

            <ul className="bg-[#f8f9fa] border border-[#e0e4ea] rounded-sm p-3 text-xs space-y-1.5 tabular-nums">
              {pushTargets.products && (
                <li>
                  • <strong>{tabs.products || 'products'}</strong>: {counts.products}{' '}
                  product rows (preserving QR Link/Image columns)
                </li>
              )}
              {pushTargets.orders && (
                <li>
                  • <strong>{tabs.orders || 'orders'}</strong>: {counts.orders} order rows
                </li>
              )}
              {pushTargets.reviews && (
                <li>
                  • <strong>{tabs.reviews || 'Reviews'}</strong>: {counts.reviews} review
                  rows
                </li>
              )}
              {pushTargets.pos_sales && (
                <li>
                  • <strong>{tabs.posSales || 'pos_sales'}</strong>: Walk-in POS sales
                  rows
                </li>
              )}
            </ul>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmPushOpen(false)}
                className="px-4 py-2 rounded-sm border border-[#e0e4ea] bg-white hover:bg-[#f8f9fa] text-xs font-semibold text-[#212121] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmedPush}
                className="px-5 py-2 rounded-sm bg-[#FB641B] hover:bg-[#e85812] text-white text-xs font-bold cursor-pointer"
              >
                Confirm &amp; Update Google Sheet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mandatory Explicit Confirmation Dialog for Two-Way Merge Sync */}
      {confirmBidirectionalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-bimodal-title"
        >
          <div className="bg-white rounded-sm border border-[#e0e4ea] shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <ArrowLeftRight className="w-6 h-6 text-[#388E3C] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4
                  id="confirm-bimodal-title"
                  className="text-base font-bold text-[#212121]"
                >
                  Run Two-Way Merge with &ldquo;{sheetTitle || 'Google Sheet'}&rdquo;?
                </h4>
                <p className="text-xs text-[#878787] leading-relaxed">
                  Safely merges orders placed on Streamlit and this new app without duplicates, keeps highest delivery status, reconciles product stock conservatively, preserves extra QR columns, and aligns the sequential Order ID counter.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmBidirectionalOpen(false)}
                className="px-4 py-2 rounded-sm border border-[#e0e4ea] bg-white hover:bg-[#f8f9fa] text-xs font-semibold text-[#212121] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmBidirectionalOpen(false);
                  runBidirectionalSync(false);
                }}
                className="px-5 py-2 rounded-sm bg-[#388E3C] hover:bg-[#2e7d32] text-white text-xs font-bold cursor-pointer"
              >
                Confirm Two-Way Merge
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Dialog Before Enabling 30s Auto-Sync */}
      {confirmAutoSyncOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-autosync-title"
        >
          <div className="bg-white rounded-sm border border-[#e0e4ea] shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <RefreshCw className="w-6 h-6 text-[#2874F0] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h4
                  id="confirm-autosync-title"
                  className="text-base font-bold text-[#212121]"
                >
                  Enable 30s Two-Way Google Sheet Auto-Sync?
                </h4>
                <p className="text-xs text-[#878787] leading-relaxed">
                  While you remain signed into Admin with Google, the dashboard will automatically merge new Streamlit/Web orders and stock updates with &ldquo;{sheetTitle || 'SajaiTomayDB'}&rdquo; every 30 seconds.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAutoSyncOpen(false)}
                className="px-4 py-2 rounded-sm border border-[#e0e4ea] bg-white hover:bg-[#f8f9fa] text-xs font-semibold text-[#212121] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmAutoSyncOpen(false);
                  setAutoSyncEnabled(true);
                  handleSaveBridgeUrl(true);
                }}
                className="px-5 py-2 rounded-sm bg-[#2874F0] hover:bg-[#1e60d5] text-white text-xs font-bold cursor-pointer"
              >
                Enable Auto-Sync
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
