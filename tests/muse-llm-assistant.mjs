import assert from "node:assert/strict";
import { AI_MONTHLY_CAP_BRL_CENTS, aiReserveCents, aiActualCents,
  buildAiMessages, validateAiReply } from "../supabase/functions/proxiti-support/llm-assistant.ts";

assert.equal(AI_MONTHLY_CAP_BRL_CENTS, 3000, "teto aprovado é R$30");
assert(aiReserveCents(4000) >= 1 && aiReserveCents(4000) < 100, "reserva plausível em centavos");
assert(aiActualCents(1000, 300) >= 0, "custo real calculado");

const msgs = buildAiMessages("Wi-Fi caindo", [
  { sender_kind: "customer", body: "Meu wifi cai toda hora" },
], "simples/abertura");
assert(msgs[0].content.includes("Assistente PROXITI"), "prompt com identidade");
assert(msgs[0].content.includes("R$ 149"), "prompt com catálogo");
assert(!/sou (a|o) claude/i.test(msgs[0].content), "prompt sem identidade interna");

const ok = validateAiReply({ reply: "Sou o Assistente PROXITI, da equipe do Humberto. Vamos testar o roteador juntos, um passo por vez.", action: "auto", resolved: false }, "wifi cai");
assert(ok && ok.action === "auto" && !ok.resolved, "resposta válida aceita");
assert.equal(validateAiReply({ reply: "Sou a Muse e vou te ajudar com isso agora mesmo, pode deixar.", action: "auto" }, "oi"), null, "Muse ao cliente bloqueado");
assert.equal(validateAiReply({ reply: "Sou o Assistente PROXITI. Me manda sua senha para eu verificar.", action: "auto" }, "oi"), null, "pedir senha bloqueado");
assert.equal(validateAiReply({ reply: "Sou o Assistente PROXITI. Faço por R$ 500 com desconto especial hoje.", action: "auto" }, "preço?"), null, "preço fora do catálogo bloqueado");
assert.equal(validateAiReply({ reply: "Sou o Assistente PROXITI. Vou até sua casa resolver isso presencialmente.", action: "auto" }, "oi"), null, "presencial prometido bloqueado");
const noClose = validateAiReply({ reply: "Sou o Assistente PROXITI. Parece resolvido, vou encerrar o chamado.", action: "auto", resolved: true }, "ainda cai");
assert(noClose && !noClose.resolved, "sem confirmação do cliente não encerra");
const close = validateAiReply({ reply: "Sou o Assistente PROXITI. Que bom que resolveu, encerrando com sua confirmação.", action: "auto", resolved: true }, "Resolveu, pode encerrar, aliviado");
assert(close && close.resolved, "com confirmação encerra");
console.log("muse-llm-assistant: ok");
