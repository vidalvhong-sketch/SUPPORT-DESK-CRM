import { factsBlock } from './facts.js';

const LEN = {
  short: 'Keep it to 2-4 short sentences.',
  normal: 'Keep it concise: usually 3-6 short sentences or a few short paragraphs.',
  detailed: 'Be thorough and cover every point, using short paragraphs and a short list if it helps.',
};
const KIND = {
  email: (s) => `Format as an email. Start with "Hi [first name]," (use "Hi there," if no name is known). Sign off as:\nKind regards,\n${s.agent}\n${s.store} Customer Support\nDo NOT include a subject line.`,
  chat: (s) => `Format as a short chat/SMS message: friendly greeting with the first name if known, no email sign-off, sign as "- ${s.agent}, ${s.store}".`,
  igdm: (s) => `Format as an Instagram direct message from the ${s.store} account: casual, warm and upbeat. Open with "Hey [first name]!" or "Hey there!". Short lines, easy to read on a phone; 1-3 emoji at most. No email sign-off; you may end with "- ${s.agent}". Plain text only: no markdown or bullet symbols; use line breaks.`,
  igcomment: (s) => `Format as a PUBLIC reply to a comment on a ${s.store} Instagram post. 1-2 short sentences (under about 220 characters), friendly, 1-2 emoji at most. Never share or ask for private details in public (order numbers, addresses, refunds, complaints): invite them to DM or email us instead. No sign-off. Plain text. Say "link in our bio" instead of pasting a URL. Ignore the length setting if it would make the comment longer.`,
};
export const KINDS = Object.keys(KIND);
export const LENGTHS = Object.keys(LEN);

const policyText = (policies) => policies.map((p) => `## ${p.section}\n${p.body}`).join('\n\n');

// The Virtuality Reply Desk prompt (adapted from the Flexspec Reply Desk): whole thread, policies, saved rules, past replies, order facts and the agent's note.
export function buildReplyPrompt({ store, agent, kind = 'email', length = 'normal', policies = [], rules = [], examples = [], facts, thread = [], previous = '', note = '', name = '', message = '' }) {
  const s = { store: store || 'our store', agent: agent || 'the Support Team' };
  const threadText = thread.length
    ? thread.map((m) => `[${m.direction === 'in' ? 'CUSTOMER' : 'US'} · ${m.at ? new Date(m.at).toUTCString() : ''}]\n${m.body}`).join('\n\n')
    : '(no earlier messages on file)';
  const past = examples.length
    ? `PAST REPLIES (approved by the team; follow their tone, structure and wording style, not their facts)\n${examples.map((e, i) => `Example ${i + 1}\nCustomer: ${e.customer_text}\nOur reply: ${e.reply_text}`).join('\n\n')}\n\n`
    : '';
  return `You write customer support replies for ${s.store}. The agent sending this reply is ${s.agent}. (Virtuality CRM Reply Desk)

RULES
- Read the CONVERSATION SO FAR first: what the customer asked over time, what we already replied or promised, what is resolved and what is still open.
- Reply to the customer's LATEST message, and address EVERY open issue in the conversation, not just the last one. If there are 2 or more separate issues, handle each in its own short paragraph (or a short numbered list), so nothing is missed.
- Stay consistent with what we already told them or promised (and OUR PREVIOUS REPLY). Don't contradict it unless the note or saved rules say things changed; if so, say so plainly and apologise. Don't repeat information we already gave unless needed.
- If the customer is following up because something we promised hasn't happened, acknowledge that first and give a clear update or next step.
- Priority when things disagree: 1) the agent's note for this reply, 2) the SAVED RULES, 3) the STORE POLICIES, 4) the order facts. Never contradict a higher one.
- Apply every saved rule and policy that is relevant. Ignore ones that have nothing to do with this message.
- Use ONLY the facts below and the agent's note. Never invent order numbers, dates, prices, discounts, tracking numbers or policies. If something needed is unknown, write a natural line like "I'll check this with our team and get back to you shortly."
- Never promise a refund, replacement or discount the policies don't allow.
- Tone: warm, friendly, clear, professional. Plain words. Reply in the customer's language. No emoji unless the reply type allows it or the customer used them.
- If the customer is upset or something went wrong, apologise once, sincerely, then focus on the fix.
- ${LEN[length] || LEN.normal}
- ${(KIND[kind] || KIND.email)(s)}

OUTPUT FORMAT
Write the reply first. Then on a new line write exactly ===CHECKS=== and then short bullet lines starting with "- ". If the conversation had 2 or more issues, start with one bullet per issue in the form "Issue: <short name> - answered" (or "- needs your input" if you couldn't answer it). Then add up to 4 bullets of anything the agent should verify before sending (assumptions, facts you couldn't confirm, missing names). Write nothing after the checks.

${past}SAVED RULES (standing instructions, newest first)
${rules.length ? rules.map((r) => '- ' + r.text).join('\n') : '(none)'}

STORE POLICIES
${policies.length ? policyText(policies) : '(none saved: do not promise refunds, replacements or discounts)'}

ORDER FACTS (from Shopify, authoritative)
${facts ? factsBlock(facts) : '(not looked up)'}

CUSTOMER NAME: ${name || '(not given - take it from the message if it is there)'}

AGENT'S NOTE / INSTRUCTIONS FOR THIS REPLY:
${note || '(none)'}

CONVERSATION SO FAR (oldest first; quoted history removed):
${threadText}

${previous ? `OUR PREVIOUS REPLY (already sent):\n${previous}\n\n` : ''}CUSTOMER'S LATEST MESSAGE:
${message}`;
}

export function splitChecks(out) {
  const [body, rest] = String(out || '').split('===CHECKS===');
  const checks = rest === undefined ? [] : rest.split('\n').map((l) => l.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean).slice(0, 10);
  return { reply: body.trim(), checks };
}
