import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

async function verifySlackSignature(
  signingSecret: string,
  timestamp: string | null,
  signature: string | null,
  rawBody: string
): Promise<boolean> {
  if (!timestamp || !signature) return false;
  const fiveMinAgo = Math.floor(Date.now() / 1000) - 300;
  if (Number(timestamp) < fiveMinAgo) return false;

  const baseString = `v0:${timestamp}:${rawBody}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(signingSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(baseString));
  const hex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `v0=${hex}` === signature;
}

Deno.serve(async (req) => {
  try {
    const rawBody = await req.text();
    const signingSecret = Deno.env.get('SLACK_SIGNING_SECRET');
    if (signingSecret) {
      const valid = await verifySlackSignature(
        signingSecret,
        req.headers.get('x-slack-request-timestamp'),
        req.headers.get('x-slack-signature'),
        rawBody
      );
      if (!valid) {
        return new Response('Invalid signature', { status: 401 });
      }
    }

    const params = new URLSearchParams(rawBody);
    const payloadStr = params.get('payload');
    if (!payloadStr) {
      return new Response('Missing payload', { status: 400 });
    }

    const payload = JSON.parse(payloadStr);
    const action = payload.actions?.[0];
    if (!action) {
      return new Response('ok');
    }

    const decisionId = action.value as string;
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const { data: decision } = await supabase
      .from('remake_decisions')
      .select('*')
      .eq('id', decisionId)
      .single();

    if (!decision || decision.status !== 'pending') {
      return new Response(
        JSON.stringify({ replace_original: false, text: 'This remake offer is no longer pending.' }),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (action.action_id === 'accept_remake') {
      await supabase
        .from('remake_decisions')
        .update({ status: 'accepted' })
        .eq('id', decisionId);

      if (decision.new_assignment_id) {
        await supabase
          .from('assignments')
          .update({ status: 'in_progress', started_at: new Date().toISOString() })
          .eq('id', decision.new_assignment_id);
      }

      return new Response(
        JSON.stringify({ text: 'Remake offer accepted. Your remake assignment is now active.' }),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (action.action_id === 'decline_remake') {
      await supabase
        .from('remake_decisions')
        .update({ status: 'declined' })
        .eq('id', decisionId);

      if (decision.new_assignment_id) {
        await supabase
          .from('assignments')
          .update({
            status: 'withdrawn',
            withdrawn_at: new Date().toISOString(),
            withdrawn_reason: 'Remake offer declined via Slack',
          })
          .eq('id', decision.new_assignment_id);
      }

      return new Response(
        JSON.stringify({ text: 'Remake offer declined. Quantity has been returned to the print pool.' }),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response('ok');
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
