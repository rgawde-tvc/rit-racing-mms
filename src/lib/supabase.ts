import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://placeholder.supabase.co';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'placeholder-anon-key';

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export async function triggerSlackDispatch(): Promise<void> {
  try {
    await supabase.functions.invoke('slack-dispatch', { body: {} });
  } catch (err) {
    console.warn('Slack dispatch skipped or failed:', err);
  }
}
