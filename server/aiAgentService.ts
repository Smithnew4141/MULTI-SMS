import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';

export interface AiAgentFaqRule {
  id: string;
  trigger: string;
  guidance: string;
}

export interface AiAgentConfig {
  enabled: boolean;
  brandName: string;
  agentName: string;
  tone: 'friendly' | 'professional' | 'sales' | 'support' | 'concise';
  language: string;
  customScript: string;
  greetingMessage: string;
  fallbackMessage: string;
  faqRules: AiAgentFaqRule[];
  enabledPlatforms: string[];
  updatedAt: string;
}

const DEFAULT_AI_CONFIG: AiAgentConfig = {
  enabled: false,
  brandName: 'Telepluse CRM',
  agentName: 'Telepluse Assistant',
  tone: 'professional',
  language: 'Auto-match customer language',
  customScript:
    'Welcome customers warmly, answer product/pricing/support questions accurately using our script, qualify leads by politely asking for their preferred contact channel or goal, and offer to escalate to a human agent if they ask for billing changes or urgent support.',
  greetingMessage: 'Hello! Thanks for reaching out. How can I help you today?',
  fallbackMessage:
    'Thanks for your message! A team member will follow up with you shortly.',
  faqRules: [
    {
      id: 'faq_hours',
      trigger: 'pricing / cost / plans',
      guidance: 'Share that custom omnichannel plans are available and invite them to book a quick demo.',
    },
    {
      id: 'faq_support',
      trigger: 'human / agent / urgent',
      guidance: 'Acknowledge immediately and let them know a live support specialist will take over the chat.',
    },
  ],
  enabledPlatforms: [
    'telegram',
    'whatsapp',
    'viber',
    'instagram',
    'messenger',
    'tiktok',
    'snapchat',
    'textnow',
    'google_voice',
    'sms',
  ],
  updatedAt: new Date().toISOString(),
};

const AI_CONFIG_PATH = path.resolve(process.cwd(), '.telepulse-ai-agent.json');

let sharedAiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets.'
    );
  }
  if (!sharedAiClient) {
    sharedAiClient = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAiClient;
}

export function loadAiAgentConfig(): AiAgentConfig {
  try {
    if (!fs.existsSync(AI_CONFIG_PATH)) return { ...DEFAULT_AI_CONFIG };
    const parsed = JSON.parse(fs.readFileSync(AI_CONFIG_PATH, 'utf8'));
    return {
      ...DEFAULT_AI_CONFIG,
      ...parsed,
      faqRules: Array.isArray(parsed?.faqRules) ? parsed.faqRules : DEFAULT_AI_CONFIG.faqRules,
      enabledPlatforms: Array.isArray(parsed?.enabledPlatforms)
        ? parsed.enabledPlatforms
        : DEFAULT_AI_CONFIG.enabledPlatforms,
    };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveAiAgentConfig(updates: Partial<AiAgentConfig>): AiAgentConfig {
  const current = loadAiAgentConfig();
  const next: AiAgentConfig = {
    enabled: typeof updates.enabled === 'boolean' ? updates.enabled : current.enabled,
    brandName: String(updates.brandName ?? current.brandName).trim().slice(0, 80) || 'Telepluse CRM',
    agentName: String(updates.agentName ?? current.agentName).trim().slice(0, 80) || 'Telepluse Assistant',
    tone:
      updates.tone === 'friendly' ||
      updates.tone === 'professional' ||
      updates.tone === 'sales' ||
      updates.tone === 'support' ||
      updates.tone === 'concise'
        ? updates.tone
        : current.tone,
    language: String(updates.language ?? current.language).trim().slice(0, 60) || 'Auto-match customer language',
    customScript: String(updates.customScript ?? current.customScript).slice(0, 4000),
    greetingMessage: String(updates.greetingMessage ?? current.greetingMessage).slice(0, 500),
    fallbackMessage: String(updates.fallbackMessage ?? current.fallbackMessage).slice(0, 500),
    faqRules: Array.isArray(updates.faqRules)
      ? updates.faqRules
          .filter((r) => r && typeof r.trigger === 'string' && typeof r.guidance === 'string')
          .slice(0, 30)
          .map((r, i) => ({
            id: String(r.id || `faq_${Date.now()}_${i}`),
            trigger: r.trigger.trim().slice(0, 120),
            guidance: r.guidance.trim().slice(0, 600),
          }))
      : current.faqRules,
    enabledPlatforms: Array.isArray(updates.enabledPlatforms)
      ? updates.enabledPlatforms.map((p) => String(p)).slice(0, 15)
      : current.enabledPlatforms,
    updatedAt: new Date().toISOString(),
  };

  fs.writeFileSync(AI_CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export async function generateAiAgentReply(params: {
  message: string;
  platform?: string;
  customerName?: string;
  history?: Array<{ role: 'customer' | 'agent'; text: string }>;
  configOverride?: Partial<AiAgentConfig>;
}): Promise<{ reply: string; model: string }> {
  const baseConfig = loadAiAgentConfig();
  const cfg = params.configOverride ? { ...baseConfig, ...params.configOverride } : baseConfig;

  const message = String(params.message || '').trim();
  if (!message) {
    throw new Error('Customer message text is required.');
  }

  const faqBlock = cfg.faqRules.length
    ? cfg.faqRules
        .map((r, idx) => `${idx + 1}. When customer mentions "${r.trigger}": ${r.guidance}`)
        .join('\n')
    : 'No extra FAQ triggers configured.';

  const systemInstruction = [
    `You are "${cfg.agentName}", the customer chat agent for "${cfg.brandName}".`,
    `Active channel: ${(params.platform || 'omnichannel').toUpperCase()}.`,
    params.customerName ? `Customer name: ${params.customerName}.` : '',
    `Tone: ${cfg.tone}. Language rule: ${cfg.language}.`,
    `Keep replies natural, concise (1–4 sentences unless more detail is explicitly asked), and ready to send directly in chat.`,
    `Never claim to execute account actions you cannot verify; offer human handoff when needed.`,
    `\nCUSTOM SCRIPT & PLAYBOOK:\n${cfg.customScript}`,
    `\nFAQ & RESPONSE RULES:\n${faqBlock}`,
  ]
    .filter(Boolean)
    .join('\n');

  const historyLines = Array.isArray(params.history)
    ? params.history
        .slice(-10)
        .map((h) => `${h.role === 'customer' ? 'Customer' : cfg.agentName}: ${String(h.text || '').trim()}`)
        .join('\n')
    : '';

  const fullInput = historyLines
    ? `Recent conversation:\n${historyLines}\n\nLatest customer message:\n${message}`
    : message;

  const model = 'gemini-helium';
  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model,
    input: fullInput,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: 'low' },
    store: false,
  });

  const reply = interaction.output_text?.trim();
  if (!reply) {
    throw new Error('Gemini returned an empty response. Please try again.');
  }

  return { reply, model };
}
