import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { corsHeaders } from '../_shared/cors.ts';

interface OutboxItem {
  id: string;
  event_type: string;
  recipient_slack_id: string | null;
  channel: string | null;
  payload: Record<string, unknown>;
  attempts: number;
}

function buildSlackMessage(item: OutboxItem) {
  const p = item.payload || {};
  switch (item.event_type) {
    case 'assignment_created':
      return {
        text: `New assignment: ${p.part_number} (${p.part_name}) — Qty ${p.quantity} [${String(p.priority || 'normal').toUpperCase()}]`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*New Manufacturing Assignment*
*Part:* \`${p.part_number}\` — ${p.part_name}
*Quantity:* ${p.quantity} | *Priority:* \`${String(p.priority || 'normal').toUpperCase()}\``,
            },
          },
        ],
      };

    case 'parts_submitted':
      return {
        text: `Parts submitted for inspection: Qty ${p.quantity} (Assignment ${p.assignment_id})`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*Parts Submitted for Inspection*
*Quantity:* ${p.quantity}
*Assignment ID:* \`${p.assignment_id}\``,
            },
          },
        ],
      };

    case 'inspection_recorded':
      return {
        text: `Inspection recorded: ${p.passed} passed, ${p.failed} failed`,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `*Inspection Complete*
*Passed:* ${p.passed} | *Failed:* ${p.failed}
*Assignment ID:* \`${p.assignment_id}\``,
            },
          },
        ],
      };

    case 'remake_decision_created':
      if (p.mode === 'offered') {
        return {
          text: `Remake offer for ${p.part_number} (Qty ${p.quantity})`,
          blocks: [
            {
              type: 'section',
              text: {
                type: 'mrkdwn',
                text: `*Remake Offer*
*Part:* \`${p.part_number}\` — ${p.part_name}
*Quantity:* ${p.quantity}
Please accept or decline this remake offer.`,
              },
            },
            {
              type: 'actions',
              elements: [
                {
                  type: 'button',
                  style: 'primary',
                  text: { type: 'plain_text', text: 'Accept Remake' },
                  action_id: 'accept_remake',
                  value: String(p.decision_id),
                },
                {
                  type: 'button',
                  style: 'danger',
                  text: { type: 'plain_text', text: 'Decline Remake' },
                  action_id: 'decline_remake',
                  value: String(p.decision_id),
                },
              ],
            },
          ],
        };
      }
      return {
        text: `Remake decision (${p.mode}) for ${p.part_number} — Qty ${p.quantity}`,
      };

    default:
      return {
        text: `RIT Racing MMS Event: ${item.event_type}`,
      };
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const slackBotToken = Deno.env.get('SLACK_BOT_TOKEN');
    const inspectionChannel = Deno.env.get('SLACK_INSPECTION_CHANNEL_ID');
    const alertsChannel = Deno.env.get('SLACK_FAB_ALERTS_CHANNEL_ID');

    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: items, error } = await supabase
      .from('slack_outbox')
      .select('*')
      .eq('status', 'pending')
      .lt('attempts', 5)
      .order('created_at', { ascending: true })
      .limit(25);

    if (error) throw error;

    let sent = 0;
    let failed = 0;

    for (const item of (items || []) as OutboxItem[]) {
      const targetChannel =
        item.recipient_slack_id ||
        (item.channel === 'inspection' ? inspectionChannel : alertsChannel);

      if (!slackBotToken || !targetChannel) {
        await supabase
          .from('slack_outbox')
          .update({
            status: 'sent',
            sent_at: new Date().toISOString(),
            last_error: 'Skipped: SLACK_BOT_TOKEN or target channel not configured',
          })
          .eq('id', item.id);
        continue;
      }

      const msg = buildSlackMessage(item);
      const res = await fetch('https://slack.com/api/chat.postMessage', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${slackBotToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          channel: targetChannel,
          ...msg,
        }),
      });

      const body = await res.json();
      if (body.ok) {
        sent++;
        await supabase
          .from('slack_outbox')
          .update({
            status: 'sent',
            sent_at: new Date().toISOString(),
            attempts: item.attempts + 1,
            last_error: null,
          })
          .eq('id', item.id);
      } else {
        failed++;
        await supabase
          .from('slack_outbox')
          .update({
            status: item.attempts + 1 >= 5 ? 'failed' : 'pending',
            attempts: item.attempts + 1,
            last_error: String(body.error || 'Unknown Slack API error'),
          })
          .eq('id', item.id);
      }
    }

    return new Response(JSON.stringify({ processed: (items || []).length, sent, failed }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
