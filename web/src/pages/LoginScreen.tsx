import { useState } from 'react';
import { checkAuth, setStoredPassword } from '../lib/api.js';

export function LoginScreen({ onAuthed }: { onAuthed: () => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await checkAuth(pw);
      if (res.ok) {
        setStoredPassword(pw);
        onAuthed();
      } else {
        setErr('Wrong password.');
      }
    } catch {
      setErr('Could not reach the server. Is netlify dev running?');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center bg-bg px-6">
      <form onSubmit={submit} className="w-full max-w-sm rounded-lg border border-border bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight">TRA Comment Scout</h1>
        <p className="mt-1 text-sm text-ink2">Enter the team password to continue.</p>
        <label className="mt-6 flex flex-col gap-1 text-sm">
          <span className="font-semibold">Password</span>
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            className="rounded border border-border bg-bg px-3 py-2"
          />
        </label>
        {err && <p className="mt-3 text-sm text-red-700">{err}</p>}
        <button
          type="submit"
          disabled={busy || !pw}
          className="mt-5 w-full rounded bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accentHover disabled:opacity-60"
        >
          {busy ? 'Checking…' : 'Continue'}
        </button>
      </form>
    </div>
  );
}
