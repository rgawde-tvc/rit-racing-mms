import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const cronSecret = Deno.env.get('CRON_SECRET');
    if (cronSecret && req.headers.get('x-cron-secret') !== cronSecret) {
      return new Response(JSON.stringify({ error: 'Unauthorized cron caller' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const now = new Date();
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Flag overdue assignments (>3 days past due_date)
    const { data: overdueMarked, error: overdueErr } = await supabase
      .from('assignments')
      .update({ is_overdue: true })
      .in('status', ['assigned', 'in_progress', 'remake_required'])
      .eq('is_overdue', false)
      .lt('due_date', threeDaysAgo)
      .select('id');

    if (overdueErr) throw overdueErr;

    // 2. Expire unanswered remake offers
    const { data: expiredOffers, error: expErr } = await supabase
      .from('remake_decisions')
      .select('*')
      .eq('mode', 'offered')
      .eq('status', 'pending')
      .lt('offer_expires_at', now.toISOString());

    if (expErr) throw expErr;

    for (const offer of expiredOffers || []) {
      await supabase
        .from('remake_decisions')
        .update({ status: 'expired' })
        .eq('id', offer.id);

      if (offer.new_assignment_id) {
        await supabase
          .from('assignments')
          .update({
            status: 'withdrawn',
            withdrawn_at: now.toISOString(),
            withdrawn_reason: 'Remake offer expired without response',
          })
          .eq('id', offer.new_assignment_id);
      }
    }

    return new Response(
      JSON.stringify({
        overdue_flagged: (overdueMarked || []).length,
        offers_expired: (expiredOffers || []).length,
        ran_at: now.toISOString(),
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
