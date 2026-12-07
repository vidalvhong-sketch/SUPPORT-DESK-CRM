import Anthropic from '@anthropic-ai/sdk';
import { factsBlock } from './facts.js';

export function realAi({ apiKey, model }) {
  const client = new Anthropic({ apiKey });
  return {
    async complete({ system, prompt, json, maxTokens }) {
      const msg = await client.messages.create({ model, max_tokens: maxTokens || (json ? 600 : 1000), system, messages: [{ role: 'user', content: prompt }] });
      return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    },
  };
}

const policyText = (policies) => policies.map((p) => `## ${p.section}\n${p.body}`).join('\n\n');
const CONF = ['high', 'medium', 'low'];

export async function getGuidance(ai, { storeName, policies, facts, customerMessage }) {
  if (!policies || !policies.length) {
    return { policySection: null, applies: 'No policies saved for this store yet.', recommendedAction: "Ask an admin to add this store's policies.", confidence: 'low' };
  }
  const system = 'You help customer support agents apply store policies. Use ONLY the order facts given; never invent dates, amounts or order numbers. Reply with only a JSON object.';
  const prompt = `Store: ${storeName}\n\nStore policies:\n${policyText(policies)}\n\nOrder facts (from Shopify, authoritative):\n${factsBlock(facts)}\n\nCustomer's latest message:\n"""\n${String(customerMessage).slice(0, 8000)}\n"""\n\nReturn JSON: {"policySection": name of the policy section that applies or null, "applies": one sentence on how the policy applies to these facts, "recommendedAction": one sentence the agent should do, "confidence": "high"|"medium"|"low"}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await ai.complete({ system, prompt, json: true });
    try {
      const j = JSON.parse(String(out).replace(/^```(?:json)?\s*|\s*```$/g, ''));
      if (typeof j.applies === 'string' && typeof j.recommendedAction === 'string') {
        const confidence = facts?.lookupFailed?.length ? 'low' : (CONF.includes(j.confidence) ? j.confidence : 'low');
        return { policySection: typeof j.policySection === 'string' ? j.policySection : null, applies: j.applies, recommendedAction: j.recommendedAction, confidence };
      }
    } catch { /* retry */ }
  }
  return { policySection: null, applies: 'Could not evaluate this message.', recommendedAction: 'Check the policy manually.', confidence: 'low' };
}

export async function getDraft(ai, { storeName, policies, facts, guidance, customerMessage, customerFirstName, agentName }) {
  const system = 'You write short, warm, professional customer support email replies. Plain text only. Never invent dates, amounts, order numbers or promises not allowed by the policies. If information is missing, ask the customer for it.';
  const prompt = `Store: ${storeName}\nCustomer first name: ${customerFirstName || 'there'}\nSign off as: ${agentName || 'Support Team'}\n\nStore policies:\n${policyText(policies || []) || 'None provided. Do not promise refunds, replacements or discounts.'}\n\nOrder facts (from Shopify, authoritative):\n${factsBlock(facts)}\n\nPolicy guidance: ${guidance.applies} Recommended action: ${guidance.recommendedAction}\n\nCustomer's latest message:\n"""\n${String(customerMessage).slice(0, 8000)}\n"""\n\nWrite the reply body only, no subject line.`;
  return String(await ai.complete({ system, prompt, json: false })).trim();
}

const ISSUE_TYPES = ['policy', 'facts', 'promise', 'missing', 'tone', 'other'];

// After-reply QA: checks an agent's reply before it is sent.
export async function reviewReply(ai, { storeName, policies, facts, customerMessage, reply }) {
  const system = 'You are a strict quality reviewer for customer support replies. Check the agent reply against the store policies and the order facts. Flag only real problems: policy breaches, wrong or invented facts (order numbers, dates, amounts, tracking), promises the policies do not allow, unanswered customer questions, and rude or unprofessional tone. Reply with only a JSON object.';
  const prompt = `Store: ${storeName}\n\nStore policies:\n${policyText(policies || []) || 'None provided. Flag any refund, replacement or discount promise.'}\n\nOrder facts (from Shopify, authoritative):\n${factsBlock(facts)}\n\nCustomer's latest message:\n"""\n${String(customerMessage).slice(0, 8000)}\n"""\n\nAgent's reply (not sent yet):\n"""\n${String(reply).slice(0, 8000)}\n"""\n\nReturn JSON: {"verdict": "pass"|"review", "summary": one short sentence, "issues": [{"type": "policy"|"facts"|"promise"|"missing"|"tone", "text": one sentence the agent can act on, "policySection": section name or null}]}. Use "pass" with an empty list when the reply is fine.`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await ai.complete({ system, prompt, json: true });
    try {
      const j = JSON.parse(String(out).replace(/^```(?:json)?\s*|\s*```$/g, ''));
      if (!['pass', 'review'].includes(j.verdict) || !Array.isArray(j.issues)) continue;
      const issues = j.issues.filter((i) => i && typeof i.text === 'string' && i.text.trim()).slice(0, 8).map((i) => ({
        type: ISSUE_TYPES.includes(i.type) ? i.type : 'other', text: i.text.trim().slice(0, 400),
        ...(typeof i.policySection === 'string' && i.policySection ? { policySection: i.policySection } : {}),
      }));
      return { verdict: issues.length ? 'review' : 'pass', issues, summary: typeof j.summary === 'string' ? j.summary.slice(0, 300) : '' };
    } catch { /* retry */ }
  }
  return { verdict: 'unavailable', issues: [], summary: 'The AI check could not read this reply.' };
}
