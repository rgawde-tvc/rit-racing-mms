import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';

export function SettingsPage() {
  const { profile, refreshProfile } = useAuth();
  const [slackId, setSlackId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSlackId(profile?.slack_user_id || '');
  }, [profile?.id, profile?.slack_user_id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setSaved(false);
    setError(null);

    const { error: err } = await supabase
      .from('users')
      .update({ slack_user_id: slackId.trim() || null })
      .eq('id', profile.id);

    setSaving(false);

    if (err) {
      setError(err.message);
      return;
    }

    await refreshProfile();
    setSaved(true);
  };

  return (
    <div className="space-y-5 max-w-lg">
      <div>
        <h1 className="text-lg font-semibold text-white">User Settings</h1>
        <p className="text-xs font-mono text-rit-muted">
          Profile and Slack notification preferences (matched by account email by default)
        </p>
      </div>
      <form onSubmit={handleSave} className="panel p-5 space-y-4">
        <div className="text-xs font-mono text-rit-muted">
          Signed in as <span className="text-white">{profile?.email}</span> ({profile?.role})
        </div>
        {error && (
          <div className="p-2.5 text-xs bg-red-950/60 border border-red-800 text-red-200 rounded-sm">
            {error}
          </div>
        )}
        <div>
          <label className="block text-[11px] font-mono uppercase text-rit-muted mb-1">
            Optional Slack Member ID Override
          </label>
          <input
            className="input-field text-xs font-mono"
            placeholder="U01234567 (leave blank to match by email)"
            value={slackId}
            onChange={(e) => {
              setSlackId(e.target.value);
              setSaved(false);
            }}
          />
        </div>
        {saved && <div className="text-xs text-emerald-400 font-mono">Saved.</div>}
        <button type="submit" disabled={saving} className="btn-primary text-xs">
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>
    </div>
  );
}