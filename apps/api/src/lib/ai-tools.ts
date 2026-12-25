// ----------------------------------------------------------------------------
// What an AI app can do here: every tool, in the words both the AI and the POS's Tools
// list read. Owner 2026-12-25: everything a button of the POS can do, an app can do.
// Each part of the POS has its own file in ./ai; ./ai/kit.ts says how a tool works.
//
// ── WHAT ONLY A PERSON DOES ─────────────────────────────────────────────────
//   · signing in, and changing a PIN or a password
//   · who may use this connector and which tools are on: an app may not widen its own reach
//   · a customer's signature
// ----------------------------------------------------------------------------

import { COMMISSION_TOOLS } from './ai/commission';
import { LIST_TOOLS } from './ai/lists';
import { ORDER_TOOLS } from './ai/orders';
import { SELLING_TOOLS } from './ai/selling';
import { SHOWROOM_TOOLS } from './ai/showrooms';
import { STORY_TOOLS } from './ai/stories';
import { VOUCHER_TOOLS } from './ai/vouchers';
import type { Tool } from './ai/kit';

export const TOOLS: Tool[] = [
  ...ORDER_TOOLS, ...SELLING_TOOLS, ...VOUCHER_TOOLS, ...STORY_TOOLS, ...SHOWROOM_TOOLS, ...COMMISSION_TOOLS, ...LIST_TOOLS,
];
