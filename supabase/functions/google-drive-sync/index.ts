import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const token = authHeader.replace('Bearer ', '');
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const {
      print_id,
      revision_code,
      google_drive_file_id,
      google_drive_web_view_link,
      change_notes,
    } = body as {
      print_id: string;
      revision_code: string;
      google_drive_file_id?: string;
      google_drive_web_view_link?: string;
      change_notes?: string;
    };

    if (!print_id || !revision_code) {
      return new Response(JSON.stringify({ error: 'print_id and revision_code are required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Mark prior revisions as non-current
    await supabase
      .from('print_revisions')
      .update({ is_current: false })
      .eq('print_id', print_id);

    const { data: revision, error: revErr } = await supabase
      .from('print_revisions')
      .insert({
        print_id,
        revision_code: revision_code.trim().toUpperCase(),
        google_drive_file_id: google_drive_file_id || null,
        google_drive_web_view_link: google_drive_web_view_link || null,
        change_notes: change_notes || null,
        is_current: true,
        uploaded_by: userData.user.id,
      })
      .select('*')
      .single();

    if (revErr) throw revErr;

    await supabase
      .from('prints')
      .update({ current_revision_id: revision.id })
      .eq('id', print_id);

    return new Response(JSON.stringify({ revision }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
