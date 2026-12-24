import { useState } from 'react';
import {
  BarChart3,
  Building2,
  Database,
  KeyRound,
  ShieldCheck,
  Store,
  Upload,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';

interface SignedOutLandingProps {
  onSignIn: () => void;
  onStaffSignIn: (username: string, pin: string) => Promise<void>;
  isSigningIn: boolean;
  notice: string | null;
}

export function SignedOutLanding({
  onSignIn,
  onStaffSignIn,
  isSigningIn,
  notice,
}: SignedOutLandingProps) {
  const [loginMode, setLoginMode] = useState<'staff' | 'owner'>('staff');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffBusy, setStaffBusy] = useState(false);

  const handleStaffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError(null);
    setStaffBusy(true);
    try {
      await onStaffSignIn(username, pin);
    } catch (err) {
      setStaffError(
        err instanceof Error ? err.message : 'Invalid username or PIN.'
      );
    } finally {
      setStaffBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="w-7 h-7 rounded-md bg-teal-700 text-white flex items-center justify-center font-display font-bold text-sm">
              L
            </span>
            <span className="font-display font-bold text-lg tracking-tight text-slate-900">
              LedgerGrid
            </span>
          </div>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <span className="whitespace-nowrap shrink-0">2027 Ledger</span>
            <span className="whitespace-nowrap shrink-0">Daily Store Sheets</span>
            <span className="whitespace-nowrap shrink-0">Rand ↔ RMB</span>
            <span className="whitespace-nowrap shrink-0">Staff PIN Access</span>
          </nav>
          <button
            type="button"
            onClick={() => setLoginMode('owner')}
            disabled={isSigningIn}
            className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            Owner Sign In
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center">
        <div className="max-w-6xl mx-auto px-6 py-12 lg:py-16 grid lg:grid-cols-12 gap-10 lg:gap-12 items-start w-full">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-sm font-medium text-teal-800 mb-3">
              Standalone 2027 multi-store management
            </p>
            <h1 className="font-display font-bold text-4xl sm:text-5xl tracking-tight text-slate-900 leading-[1.08] max-w-xl text-balance">
              One simple ledger for all your wholesale &amp; retail stores
            </h1>
            <p className="mt-5 text-base text-slate-600 leading-relaxed max-w-lg">
              Track daily store sales and expenses, Rand ↔ RMB supplier payments,
              and employee advances in real time. Give staff simple Username &amp;
              PIN logins limited strictly to their assigned stores with View Only
              or Edit access.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <PWAInstallButton />
              <span className="text-xs text-slate-500">
                Works on Android, iPhone &amp; Desktop
              </span>
            </div>

            <div className="mt-8 grid sm:grid-cols-2 gap-4 text-xs text-slate-600">
              <div className="flex items-start gap-2.5 bg-white border border-slate-200 rounded-md p-3.5">
                <Database className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">Daily Store Sheets</p>
                  <p className="mt-0.5">Cash, Card, EFT, expenses &amp; running COH.</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 bg-white border border-slate-200 rounded-md p-3.5">
                <Building2 className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">Store-by-Store Access</p>
                  <p className="mt-0.5">Each staff member only sees assigned stores.</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 bg-white border border-slate-200 rounded-md p-3.5">
                <Upload className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">Sheets &amp; CSV Import</p>
                  <p className="mt-0.5">Migrate past spreadsheets cleanly in one step.</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 bg-white border border-slate-200 rounded-md p-3.5">
                <BarChart3 className="w-4 h-4 text-slate-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">Live Reports &amp; P&amp;L</p>
                  <p className="mt-0.5">Monthly statements and Rand ↔ RMB balances.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 lg:max-w-md lg:ml-auto w-full bg-white border border-slate-200 rounded-lg p-6 sm:p-7 shadow-sm">
            {/* Tab Switcher */}
            <div className="grid grid-cols-2 p-1 bg-slate-100 rounded-md mb-6">
              <button
                type="button"
                onClick={() => {
                  setLoginMode('staff');
                  setStaffError(null);
                }}
                className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  loginMode === 'staff'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Staff Login (PIN)
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginMode('owner');
                  setStaffError(null);
                }}
                className={`py-2 text-xs font-semibold rounded transition-colors cursor-pointer ${
                  loginMode === 'owner'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Owner Login (Google)
              </button>
            </div>

            {loginMode === 'staff' ? (
              <form onSubmit={handleStaffSubmit} className="space-y-4">
                <div className="flex items-center gap-2 text-slate-900">
                  <KeyRound className="w-4 h-4 text-teal-700" />
                  <h2 className="font-display font-semibold text-base">
                    Sign in with Username &amp; PIN
                  </h2>
                </div>
                <p className="text-xs text-slate-500">
                  Enter the username and PIN given to you by the store owner.
                </p>

                <div>
                  <label
                    htmlFor="staff-username"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Username
                  </label>
                  <input
                    id="staff-username"
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. umerali"
                    className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                  />
                </div>

                <div>
                  <label
                    htmlFor="staff-pin"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    PIN (6+ digits)
                  </label>
                  <input
                    id="staff-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="current-password"
                    required
                    minLength={6}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="Enter your PIN"
                    className="w-full px-3 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                  />
                </div>

                {(staffError || notice) && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                  >
                    {staffError || notice}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={staffBusy || isSigningIn}
                  className="w-full py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors cursor-pointer disabled:opacity-60"
                >
                  {staffBusy ? 'Signing in…' : 'Sign In'}
                </button>
              </form>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-slate-900">
                  <ShieldCheck className="w-4 h-4 text-teal-700" />
                  <h2 className="font-display font-semibold text-base">
                    Business Owner Sign In
                  </h2>
                </div>
                <p className="text-xs text-slate-500">
                  Sign in with your Google account to manage all stores, create staff
                  logins, view financial reports, or import Google Sheets.
                </p>

                <div className="pt-2">
                  <button
                    type="button"
                    className="gsi-material-button w-full justify-center"
                    onClick={onSignIn}
                    disabled={isSigningIn}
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
                        </svg>
                      </div>
                      <span className="gsi-material-button-contents">
                        {isSigningIn ? 'Signing in with Google…' : 'Sign in with Google'}
                      </span>
                    </div>
                  </button>
                </div>

                {notice && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                  >
                    {notice}
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 pt-4 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
              <Store className="w-4 h-4 text-slate-400" />
              <span>Multi-store operations · Ready for 2027</span>
              <ShieldCheck className="w-4 h-4 text-teal-700 ml-auto" />
            </div>
          </div>
        </div>
      </main>
      <OfflineIndicator />
    </div>
  );
}
