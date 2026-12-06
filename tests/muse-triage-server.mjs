import assert from "node:assert/strict";
import { triageText } from "../supabase/functions/proxiti-support/muse-triage.ts";

const checks = [
  ["Ransomware criptografou os arquivos da empresa e a operação parou", "critica", "seguranca", true],
  ["Backup falhou e os arquivos sumiram do servidor", "alta", "backup", false],
  ["Sem internet em todos os computadores da loja", "alta", "rede", false],
  ["Notebook muito lento e travando ao abrir programas", "media", "software", false],
  ["Impressora não imprime e há papel preso", "media", "hardware", false],
  ["Esqueci a senha e o login está bloqueado", "baixa", "acesso", false],
  ["Quero um orçamento de suporte mensal para minha empresa", "baixa", "comercial", false],
  ["Dúvida sobre o atendimento da Proxiti", "baixa", "geral", false],
];
for (const [input, urgency, type, escalate] of checks) {
  const result = triageText(input, "");
  assert.equal(result.urgency, urgency, input + ": urgência " + result.urgency);
  assert.equal(result.type, type, input + ": tipo " + result.type);
  assert.equal(result.escalate, escalate, input + ": escalonamento inesperado");
  assert(result.summary.length > 0 && result.summary.length <= 1000, "Resumo fora do limite: " + input);
  assert(result.summary.includes("Triagem Muse"), "Resumo sem identificação: " + input);
  assert(!result.summary.includes("criptografou os arquivos da empresa"), "Resumo repete texto do cliente");
}
// Assunto + descrição combinados: o assunto pesa na triagem.
const combined = triageText("wifi caindo em casa", "O sinal some justo no cômodo onde trabalho, já reiniciei o roteador.");
assert.equal(combined.type, "rede", "Assunto+descrição: tipo " + combined.type);
assert.equal(combined.urgency, "media", "Assunto+descrição: urgência " + combined.urgency);
const critical = triageText("Vazamento de dados", "clientes afetados, preciso conter agora");
assert(critical.escalate && critical.escalateReason.length > 0, "Incidente crítico sem motivo de escalonamento");
// Entrada vazia não quebra e não escala.
const empty = triageText("", "");
assert.equal(empty.urgency, "baixa", "Entrada vazia: urgência " + empty.urgency);
assert.equal(empty.type, "geral", "Entrada vazia: tipo " + empty.type);
assert.equal(empty.escalate, false, "Entrada vazia escalou");
console.log("PROXITI Muse: triagem do servidor validada.");
