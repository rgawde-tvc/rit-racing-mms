import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';

export function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const { error: err } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (err) {
      setError(err.message);
      return;
    }
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-rit-bg flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="panel w-full max-w-sm p-6 space-y-4">
        <div className="flex items-center gap-2">
          <span className="w-3 h-3 rounded-sm bg-rit-orange" />
          <h1 className="font-mono font-bold text-base text-white">RIT RACING MMS</h1>
        </div>
        <p className="text-xs text-rit-muted">Sign in with your team credentials.</p>
        {error && <div className="p-2.5 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">{error}</div>}
        <div>
          <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">Email</label>
          <input type="email" required className="input-field text-xs" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">Password</label>
          <input type="password" required className="input-field text-xs" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button type="submit" disabled={loading} className="btn-primary w-full justify-center text-xs py-2">
          {loading ? 'Signing in...' : 'Sign In'}
        </button>
      </form>
    </div>
  );
}
