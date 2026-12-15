import { useEffect, useState } from 'react';
import { checkAuth, setStoredPassword } from './lib/api.js';
import { LoginScreen } from './pages/LoginScreen.js';
import { ScanLauncher } from './pages/ScanLauncher.js';
import { ScanResults } from './pages/ScanResults.js';

type View =
  | { name: 'launcher' }
  | { name: 'results'; scanId: string }
  | { name: 'preview' };

type AuthState =
  | { name: 'checking' }
  | { name: 'login' }
  | { name: 'ok' };

export function App() {
  const [view, setView] = useState<View>({ name: 'launcher' });
  const [auth, setAuth] = useState<AuthState>({ name: 'checking' });

  useEffect(() => {
    // Dev escape hatch — `?devNoAuth=1` skips the auth probe entirely so the
    // launcher can be styled/inspected with bare `vite` (no netlify dev). Only
    // honored in development builds; stripped from prod by import.meta.env.
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('devNoAuth')) {
      setAuth({ name: 'ok' });
      return;
    }
    checkAuth().then((r) => {
      if (!r.authRequired || r.ok) setAuth({ name: 'ok' });
      else setAuth({ name: 'login' });
    }).catch(() => setAuth({ name: 'login' }));
  }, []);

  if (auth.name === 'checking') {
    return <div className="grid min-h-screen place-items-center text-sm text-ink2">Loading…</div>;
  }
  if (auth.name === 'login') {
    return <LoginScreen onAuthed={() => setAuth({ name: 'ok' })} />;
  }

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-20 border-b border-border bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
          <button onClick={() => setView({ name: 'launcher' })} className="flex items-center gap-2 text-sm font-semibold">
            <span className="inline-block h-3 w-3 rounded-sm bg-accent" />
            TRA Comment Scout
          </button>
          <div className="flex items-center gap-4">
            <span className="hidden text-xs text-ink2 sm:block">Surface investment-interested viewers from social comments.</span>
            <button
              onClick={() => { setStoredPassword(''); setAuth({ name: 'login' }); }}
              className="text-xs text-ink2 underline-offset-2 hover:underline"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {view.name === 'launcher' && (
          <ScanLauncher
            onOpenScan={(scanId) => setView({ name: 'results', scanId })}
            onOpenPreview={() => setView({ name: 'preview' })}
            onUnauthorized={() => { setStoredPassword(''); setAuth({ name: 'login' }); }}
          />
        )}
        {view.name === 'results' && (
          <ScanResults
            scanId={view.scanId}
            onBack={() => setView({ name: 'launcher' })}
            onUnauthorized={() => { setStoredPassword(''); setAuth({ name: 'login' }); }}
          />
        )}
        {view.name === 'preview' && (
          <ScanResults preview onBack={() => setView({ name: 'launcher' })} />
        )}
      </main>
    </div>
  );
}
