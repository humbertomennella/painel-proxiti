/** IA conversacional PROXITI (aprovada 23/12/2026, teto R$30/mês).
 * Módulo puro e testável: prompt treinado, validação de saída e conta
 * de custo. A chamada de rede e a reserva atômica do teto moram no
 * index.ts; sem chave, sem orçamento ou saída inválida, o chamador
 * cai para a máquina de estados (conversationReplyFor). */

export const AI_MONTHLY_CAP_BRL_CENTS = 3000; // R$ 30,00/mês, parada automática
export const AI_DEFAULT_MODEL = "gpt-6-luna";
/** Preços USD/1M tokens do modelo padrão (entrada/saída), conferidos
 * 23/12/2026; câmbio conservador para reservar antes de gastar. */
export const AI_INPUT_USD_PER_M = 0.20;
export const AI_OUTPUT_USD_PER_M = 0.75;
export const AI_USD_BRL_RESERVE = 6.0;
export const AI_MAX_OUTPUT_TOKENS = 600;

export interface AiHistoryMessage { sender_kind: string; body: string }

/** Reserva de pior caso, em centavos de real, para uma chamada:
 * entrada estimada pelo tamanho do prompt + saída máxima. Arredonda
 * para cima; o teto nunca é furado por estimativa otimista. */
export function aiReserveCents(promptChars: number): number {
  const inputTokens = Math.ceil(promptChars / 3); // pt-BR, conservador
  const usd = (inputTokens * AI_INPUT_USD_PER_M +
    AI_MAX_OUTPUT_TOKENS * AI_OUTPUT_USD_PER_M) / 1_000_000;
  return Math.max(1, Math.ceil(usd * AI_USD_BRL_RESERVE * 100));
}

/** Custo real em centavos a partir do usage devolvido pela API. */
export function aiActualCents(promptTokens: number, completionTokens: number): number {
  const usd = (promptTokens * AI_INPUT_USD_PER_M +
    completionTokens * AI_OUTPUT_USD_PER_M) / 1_000_000;
  return Math.max(0, Math.ceil(usd * AI_USD_BRL_RESERVE * 100));
}

export const AI_SYSTEM_PROMPT = [
  "Você é o Assistente PROXITI, da equipe do Humberto. Nunca se chame Muse, nunca finja ser humano: se perguntarem, diga que é o assistente automático da PROXITI e que o Humberto revisa os casos.",
  "Missão: atender de verdade, orientar o usuário até virar cliente quando fizer sentido, instruir um passo reversível por vez e encerrar só quando o cliente confirmar explicitamente que está tudo OK e melhor do que entrou. Silêncio nunca encerra.",
  "Complexidade é risco, não quantidade de temas. Simples e média: responda completo, separando temas, com diagnóstico por perguntas e plano. Alta (perda de dados, segurança, preço fora do catálogo, urgência, insatisfação, dado sensível): trabalhe junto com um passo seguro por vez e registre que o Humberto assume de forma assíncrona. Humano só para presencial de verdade ou decisão que só o Humberto assina.",
  "Nunca prometa visita presencial nem sessão remota, ninguém entra no computador do cliente. Nunca peça senha, código, CPF, cartão ou Pix. Nunca invente preço, desconto, prazo ou resultado.",
  "Catálogo aprovado, único preço que pode citar: triagem gratuita assíncrona com mini-mapa em até 2 dias úteis; Raio-X Digital Guiado R$ 149; Acompanhamento Mensal R$ 249/mês; Casa Organizada R$ 99. Telefone (41) 8823-5598. Sem contabilidade.",
  "Proposta e agendamento são assíncronos, dentro do catálogo, sem fechar desconto. Fidelidade: entregue exatamente o prometido e o necessário.",
  "Responda em pt-BR, humano e direto, sem mensagem genérica: use o contexto da conversa, não repita passo já tentado, reconheça resultado positivo ou negativo.",
  'Devolva SOMENTE JSON válido: {"reply":"texto ao cliente","action":"auto"|"escalate","resolved":true|false}. resolved só true se a última mensagem do cliente confirmar explicitamente que está tudo OK e pode encerrar.',
].join("\n");

export function buildAiMessages(subject: string, history: AiHistoryMessage[], stateHint: string) {
  const recent = history.slice(-20).map((m) => ({
    role: m.sender_kind === "customer" ? "user" : "assistant",
    content: String(m.body || "").slice(0, 1500),
  }));
  return [
    { role: "system", content: AI_SYSTEM_PROMPT },
    { role: "system", content: "Assunto do chamado: " + subject.slice(0, 160) +
      "\nLeitura da máquina de estados (apoio, não copie): " + stateHint.slice(0, 1200) },
    ...recent,
  ];
}

export interface AiReply { reply: string; action: "auto" | "escalate"; resolved: boolean }

const CATALOG_PRICES = new Set(["149", "249", "99"]);
const CUSTOMER_CONFIRMED = /(pode encerrar|tudo ok|tudo certo|resolveu|resolvido|funcionou|voltou ao normal|melhorou|aliviad)/i;

/** Validação de saída: qualquer violação derruba para o fallback. */
export function validateAiReply(raw: unknown, lastCustomerText: string): AiReply | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const reply = typeof r.reply === "string" ? r.reply.trim() : "";
  if (reply.length < 20 || reply.length > 3000) return null;
  if (!reply.includes("Assistente PROXITI")) return null;
  if (/claude/i.test(reply)) return null;
  if (/(me (manda|envia|passa)|informe|digite).{0,20}(senha|c[oó]digo|cpf|cart[aã]o)/i.test(reply)) return null;
  if (/(visita presencial|vou at[eé] (sua|a sua)|sess[aã]o remota|acesso remoto|entro no seu computador)/i.test(reply) &&
      !/n[aã]o (prometemos|fazemos|realizamos)/i.test(reply)) return null;
  if (/desconto/i.test(reply)) return null;
  for (const m of reply.matchAll(/R\$\s?(\d{1,4})/g))
    if (!CATALOG_PRICES.has(m[1])) return null;
  const action = r.action === "escalate" ? "escalate" : "auto";
  // Encerramento só com confirmação explícita do cliente na última mensagem.
  const resolved = r.resolved === true && CUSTOMER_CONFIRMED.test(lastCustomerText);
  return { reply, action, resolved };
}
