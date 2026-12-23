import assert from "node:assert/strict";
import { triageText, autoReplyFor } from "../supabase/functions/proxiti-support/muse-triage.ts";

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
  assert(result.summary.includes("Triagem do Assistente PROXITI"), "Resumo sem identificação: " + input);
  assert(!result.summary.includes("criptografou os arquivos da empresa"), "Resumo repete texto do cliente");
}
// Assunto + descrição combinados: o assunto pesa na triagem.
const combined = triageText("wifi caindo em casa", "O sinal some justo no cômodo onde trabalho, já reiniciei o roteador.");
assert.equal(combined.type, "rede", "Assunto+descrição: tipo " + combined.type);
assert.equal(combined.urgency, "media", "Assunto+descrição: urgência " + combined.urgency);
// Hífen não pode quebrar o termo: "Wi-Fi" tem que triar como rede.
const hyphen = triageText("Wi-Fi caindo em casa", "Cai o tempo todo.");
assert.equal(hyphen.type, "rede", "Wi-Fi com hífen: tipo " + hyphen.type);
assert.equal(autoReplyFor(hyphen, "Wi-Fi caindo em casa", "Cai o tempo todo.").simple, true, "Wi-Fi com hífen não foi simples");
const critical = triageText("Vazamento de dados", "clientes afetados, preciso conter agora");
assert(critical.escalate && critical.escalateReason.length > 0, "Incidente crítico sem motivo de escalonamento");
// Entrada vazia não quebra e não escala.
const empty = triageText("", "");
assert.equal(empty.urgency, "baixa", "Entrada vazia: urgência " + empty.urgency);
assert.equal(empty.type, "geral", "Entrada vazia: tipo " + empty.type);
assert.equal(empty.escalate, false, "Entrada vazia escalou");
// Auto-resposta de simples (autorizado 2026-12-06 20:32 -03): só os
// casos rotineiros e reversíveis recebem resposta sozinha; o resto vai
// para rascunho humano. [assunto, descrição, simples?]
const autoCases = [
  ["Wi-Fi caindo em casa", "O sinal some justo no cômodo onde trabalho, já reiniciei o roteador.", true],
  ["Notebook muito lento e travando ao abrir programas", "", true],
  ["Esqueci a senha e o login está bloqueado", "Preciso redefinir minha senha.", true],
  ["Como fazer backup das fotos do celular", "Quero uma orientação básica de backup.", true],
  ["Ransomware criptografou os arquivos da empresa e a operação parou", "", false],
  ["Quanto custa o suporte mensal para minha empresa", "", false],
  ["Perdi meus arquivos, o backup falhou", "", false],
  ["Sem internet em todos os computadores da loja", "", false],
  ["Estou insatisfeito, quero cancelar o atendimento", "", false],
  ["ajuda", "", false],
  ["Wi-Fi caindo e perdi meus arquivos", "", false],
  ["Wi-Fi caindo, quanto custa um roteador novo?", "", false],
  ["Wi-Fi caindo, é urgente, preciso agora mesmo", "O sinal some no quarto e preciso trabalhar.", false],
  ["Notebook lento, vocês cobram quanto para arrumar?", "Está travando ao abrir programas.", false],
  ["Wi-Fi caindo de novo, um absurdo, vou ao Procon", "O sinal some justo no cômodo onde trabalho.", false],
];
for (const [subject, description, expected] of autoCases) {
  const triage = triageText(subject, description);
  const auto = autoReplyFor(triage, subject, description);
  assert.equal(auto.simple, expected, subject + ": auto " + auto.simple + " (" + auto.reason + ")");
  if (expected) {
    assert(auto.text && auto.text.length > 0 && auto.text.length <= 2000, subject + ": texto automático inválido");
    assert(auto.text.includes("Assistente PROXITI")&&!auto.text.includes("Muse"), subject + ": resposta sem identificação Assistente PROXITI");
    assert(auto.text.includes("Humberto"), subject + ": resposta sem saída para humano");
    assert(!auto.text.includes("R$"), subject + ": resposta automática promete preço");
    assert(!/prazo de|em até \d+/.test(auto.text), subject + ": resposta automática promete prazo");
  } else {
    assert.equal(auto.text, null, subject + ": caso não-simples gerou texto");
  }
}
console.log("PROXITI Muse: triagem do servidor validada.");
// Regra 23/12/2026: simples+média responde; alta confirma e escala.
const wifiBackup = autoReplyFor(triageText("Atendimento pelo chat","Ola estou com problemas no meu wifi e backup"),"Atendimento pelo chat","Ola estou com problemas no meu wifi e backup");
assert.equal(wifiBackup.action,"auto","wifi+backup não foi automático: "+wifiBackup.reason);
assert.equal(wifiBackup.complexity,"media","wifi+backup não foi média");
assert(wifiBackup.firstText.includes("internet/Wi-Fi")&&wifiBackup.firstText.includes("backup"),"wifi+backup sem temas separados");
assert(wifiBackup.firstText.includes("Assistente PROXITI")&&!wifiBackup.firstText.includes("Muse"),"wifi+backup identidade errada");
for (const [subj,desc] of [
  ["Preciso de atendimento presencial","Vocês podem vir aqui em casa resolver meu wifi?"],
  ["Quero sessão remota","Entra no meu computador para arrumar o wifi caindo"],
  ["Perdi arquivos","Meus arquivos sumiram e o backup falhou, preciso recuperar"],
  ["Quanto custa","Quanto custa arrumar meu wifi que está caindo?"],
]) {
  const a=autoReplyFor(triageText(subj,desc),subj,desc);
  assert.equal(a.action,"human",subj+": devia escalar");
  assert.equal(a.complexity,"alta",subj+": devia ser alta");
  assert(a.firstText.includes("Assistente PROXITI")&&a.firstText.includes("Humberto"),subj+": confirmação/escalação ausente");
  assert(!a.firstText.includes("Muse"),subj+": identidade Muse vazou");
  assert(a.firstText.includes("Não prometemos visita presencial nem sessão remota"),subj+": promessa presencial não negada");
}
// Complexidade é risco, não contagem (chamado #28): wifi+backup+Windows é média.
const tres = autoReplyFor(triageText("Atendimento pelo chat","estou com problemas no meu wifi, backup e no meu windows 10"),"Atendimento pelo chat","estou com problemas no meu wifi, backup e no meu windows 10");
assert.equal(tres.action,"auto","wifi+backup+windows devia responder: "+tres.reason);
assert.equal(tres.complexity,"media","wifi+backup+windows não foi média");
for (const frag of ["internet/Wi-Fi","backup","computador/programas","Assistente PROXITI"]) assert(tres.firstText.includes(frag),"três temas sem "+frag);
assert(!tres.firstText.includes("Muse"),"três temas identidade Muse vazou");
console.log("PROXITI: complexidade simples/média/alta validada.");
// Mensagem nova em chamado existente (23/12/2026): todos os caminhos do
// cliente chamam o assistente, com dedupe e teto anti-loop.
import { readFileSync } from "node:fs";
const fn = readFileSync(new URL("../supabase/functions/proxiti-support/index.ts", import.meta.url), "utf8");
for (const ctx of ["criacao", "criacao-portal", "mensagem-chat", "mensagem-portal"])
  assert(fn.includes('"' + ctx + '"'), "caminho sem resposta do assistente: " + ctx);
assert(fn.includes("auto_reply_duplicate_blocked"), "sem dedupe de resposta idêntica");
assert(fn.includes("auto_reply_rate_blocked"), "sem teto anti-loop por chamado");
assert(fn.includes('agentMayAct("respondedor")'), "interruptor do respondedor não consultado");
console.log("PROXITI: mensagem em chamado existente validada.");
