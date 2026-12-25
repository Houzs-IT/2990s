// ----------------------------------------------------------------------------
// What a request to IT says, and in which words. Pure, for the POS's IT Support page and the
// AI Connector (owner 2026-12-25). The requests themselves are Houzs's (/api/it-support).
// ----------------------------------------------------------------------------

export type ItStatus =
  | 'open' | 'in_progress' | 'on_hold' | 'testing' | 'waiting_reporter' | 'resolved' | 'closed' | 'rejected';

export interface ItRequestRow {
  code: string; type: string; priority: string; status: ItStatus; title: string;
  created_at: string; updated_at: string; assignee_name: string | null; unread: boolean;
}
export interface ItFileRef { id: number; event_id: number; filename: string; mime: string; size: number }
export interface ItStep {
  id: number; kind: 'created' | 'comment' | 'status' | 'assign' | 'priority' | 'type';
  author_kind: 'reporter' | 'developer' | 'system'; author_name: string;
  body: string | null; from_value: string | null; to_value: string | null; created_at: string;
  attachments: ItFileRef[];
}
export interface ItDetail {
  ticket: {
    code: string; type: string; priority: string; status: ItStatus; title: string; description: string;
    assignee_name: string | null; created_at: string; updated_at: string;
  };
  events: ItStep[];
}

/** How the person who SENT the request reads each state. */
const STATUS_TEXT: Record<ItStatus, string> = {
  open: 'Sent', in_progress: 'In progress', on_hold: 'On hold', testing: 'Being tested',
  waiting_reporter: 'Waiting for you', resolved: 'Done, please confirm', closed: 'Closed', rejected: 'Not going ahead',
};
/** The hub may grow a state this build has never heard of; show it as spelled. */
export const itStatusText = (s: string | null): string =>
  (s && s in STATUS_TEXT ? STATUS_TEXT[s as ItStatus] : s || 'a new state');

export const IT_KINDS = [['bug', 'Something is not working'], ['development', 'Ask for a change']] as const;
export const IT_URGENCY = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] as const;
export const IT_MAX_FILES = 5;
export const IT_MAX_BYTES = 10 * 1024 * 1024;
const LABELS: Record<string, string> = Object.fromEntries([
  ...IT_KINDS, ...IT_URGENCY, ['urgent', 'Urgent'],
]);
/** Kind or urgency as a label (IT may raise a request to urgent; the form does not offer it). */
export const itLabel = (v: string): string => LABELS[v] ?? v;

export function itStepLine(s: ItStep): string {
  if (s.kind === 'created') return 'sent this request';
  if (s.kind === 'status') return `changed it to ${itStatusText(s.to_value)}`;
  if (s.kind === 'assign') return s.to_value ? `gave it to ${s.to_value}` : 'took it off the person handling it';
  return 'replied';
}
