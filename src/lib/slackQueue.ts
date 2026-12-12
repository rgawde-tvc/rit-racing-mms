import { supabase } from './supabase';

export interface RoleSlackMessageInput {
  eventType: string;
  machinistEmail?: string | null;
  includeLead?: boolean;
  messageText: string;
}

export async function queueRoleSlackMessage(
  _input: RoleSlackMessageInput
): Promise<void> {
  // Database triggers in Postgres queue Slack outbox rows automatically.
  // Nudge slack-dispatch best-effort so pending messages send promptly.
  try {
    await supabase.functions.invoke('slack-dispatch', { body: {} });
  } catch {
    // Ignore dispatch errors here so primary user actions succeed
  }
}

export async function notifyProgressUpdated(params: {
  partNumber: string;
  progressLabel: string;
  note?: string | null;
  machinistEmail?: string | null;
}): Promise<void> {
  const noteSuffix = params.note?.trim() ? ` — Note: "${params.note.trim()}"` : '';
  await queueRoleSlackMessage({
    eventType: 'progress_updated',
    machinistEmail: params.machinistEmail ?? null,
    includeLead: true,
    messageText: `${params.partNumber}: ${params.progressLabel}${noteSuffix}.`,
  });
}