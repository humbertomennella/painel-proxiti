import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { conversationReplyFor } from "../supabase/functions/proxiti-support/muse-triage.ts";

/** Simula a conversa gravada: cada resposta do assistente entra no
    histórico como sender_kind muse, igual ao support_messages real. */
function converse(subject, customerMsgs) {
  const history = [], replies = [];
  for (const body of customerMsgs) {
    history.push({ sender_kind: "customer", body });
    const reply = conversationReplyFor(subject, history);
    replies.push(reply);
    if (reply.action !== "none")
      history.push({ sender_kind: "muse", body: reply.firstText });
  }
  return replies;
}
const stages = (rs) => rs.map((r) => r.stage);
function assertIdentity(rs, label) {
  for (const r of rs) {
    assert(r.firstText.includes("Assistente PROXITI"), label + ": sem identidade");
    assert(!r.firstText.includes("Muse"), label + ": identidade interna vazou");
    assert(!/me (manda|envia|passa) (sua|a) senha/i.test(r.firstText),
      label + ": pediu senha");
  }
}

// Wi-Fi em todos: abertura -> diagnóstico -> plano -> fechamento com
// confirmação explícita E sentimento melhor; sem isso, não encerra.
let rs = converse("Wi-Fi caindo", [
  "Meu wifi está caindo em casa",
  "Cai em todos os aparelhos",
  "Fiz e resolveu, voltou ao normal",
  "Sim, pode encerrar",
  "Sim, aliviado, pode encerrar",
]);
assert.deepEqual(stages(rs), ["abertura", "plano", "fechamento", "fechamento", "fechamento"]);
assert(rs[0].firstText.includes("todos os aparelhos ou só em um"), "wifi: sem diagnóstico de escopo");
assert(rs[1].firstText.includes("30 segundos"), "wifi: plano sem passo do roteador");
assert(rs[2].firstText.includes("mais aliviado do que entrou"), "fechamento sem checar sentimento");
assert.equal(rs[3].resolved, false, "encerrou sem confirmação de sentimento");
assert.equal(rs[4].resolved, true, "não encerrou com confirmação explícita + sentimento");
assertIdentity(rs, "wifi-todos");

// Sentimento ruim bloqueia o encerramento mesmo com problema resolvido.
rs = converse("Wi-Fi caindo", [
  "wifi caindo", "cai em todos os aparelhos", "resolveu, voltou ao normal",
  "Resolveu mas ainda estou preocupado",
]);
assert.equal(rs[3].resolved, false, "encerrou com cliente preocupado");
assert.equal(rs[3].stage, "acompanhamento", "preocupado não voltou ao acompanhamento");
assert(rs[3].firstText.includes("não encerro"), "sem declarar que não encerra preocupado");

// Wi-Fi só em um aparelho: ramo diferente, passo negativo avança sem
// repetir, perto também cai = escalação.
rs = converse("Wi-Fi", [
  "wifi caindo", "só no meu celular", "não resolveu, continua caindo",
  "perto também cai",
]);
assert(rs[1].firstText.includes("esquecer esta rede"), "um aparelho: plano errado");
assert(!rs[2].firstText.includes("esquecer esta rede"), "repetiu passo já tentado");
assert.equal(rs[3].stage, "escalacao", "perto também cai não escalou");
assert.equal(rs[3].action, "human");
assertIdentity(rs, "wifi-um");

// Passo já tentado na abertura não é repetido: pergunta o resultado.
rs = converse("Wi-Fi", [
  "Meu wifi cai em todos os aparelhos, já reiniciei o roteador ontem",
]);
assert(!rs[0].firstText.includes("desligue o modem"), "repetiu reiniciar roteador já tentado");
assert(rs[0].firstText.includes("não repito esse passo"), "não reconheceu passo tentado");

// Backup sem cópia: diagnóstico -> cópia -> teste de restauração ->
// fechamento confirmado; depois, interesse vira registro de cliente.
rs = converse("Backup", [
  "Quero fazer backup das fotos",
  "Não tenho cópia nenhuma",
  "Copiei tudo para o HD externo",
  "Testei e abriu um arquivo da cópia",
  "Sim, tudo ok, estou aliviado, pode encerrar",
  "Quero a triagem gratuita",
]);
assert.deepEqual(stages(rs),
  ["abertura", "plano", "plano", "fechamento", "fechamento", "acompanhamento"]);
assert(rs[1].firstText.includes("HD externo ou nuvem"), "backup: plano sem cópia");
assert(rs[2].firstText.includes("abra um arquivo da cópia"), "backup: sem teste de restauração");
assert.equal(rs[4].resolved, true, "backup não encerrou confirmado");
assert(rs[5].firstText.includes("formaliza a proposta/agendamento"),
  "interesse pós-fechamento não virou registro");
assertIdentity(rs, "backup");

// Windows lento: plano em passos, negativo avança, esgotou = escala
// com resumo do que já foi tentado.
rs = converse("Windows lento", [
  "Meu Windows está muito lento e travando",
  "Não resolveu, continua lento",
  "Continua lento mesmo com espaço livre",
]);
assert(rs[0].firstText.includes("Recebemos seu chamado"), "windows: abertura sem confirmação");
assert(rs[0].firstText.includes("feche os programas"), "windows: passo 1 ausente");
assert(rs[1].firstText.includes("espaço livre em disco"), "windows: passo 2 ausente");
assert(!rs[1].firstText.includes("feche os programas"), "windows: repetiu passo 1");
assert.equal(rs[2].stage, "escalacao");
assert(rs[2].firstText.includes("Já tentamos"), "escalação sem resumo dos passos");
assertIdentity(rs, "windows");

// Alta complexidade trabalha junto: contenção imediata e continuidade,
// não escalação genérica de cara.
rs = converse("Segurança", [
  "Fui hackeado e criptografou meus arquivos",
  "Digitei minha senha num link que mandaram",
]);
assert.equal(rs[0].stage, "plano", "segurança não entrou em contenção");
assert(rs[0].firstText.includes("contenção agora"), "sem contenção imediata");
assert(rs[0].firstText.includes("desconecte"), "contenção sem desconectar");
assert(rs[1].firstText.includes("aparelho confiável"), "não continuou o trabalho conjunto");
assert(rs[1].firstText.includes("duas etapas"), "sem 2FA após credencial digitada");
assertIdentity(rs, "seguranca");

// Comercial: orienta dentro da oferta aprovada e só formaliza com o
// humano depois da escolha do cliente (proposta/agendamento).
rs = converse("Preço", [
  "Quanto custa o suporte para minha empresa?",
  "É para empresa, 5 computadores, principal problema é backup",
  "Pode registrar",
]);
assert(rs[0].firstText.includes("triagem gratuita"), "comercial sem oferta aprovada");
assert(rs[0].firstText.includes("R$ 249"), "comercial sem preço aprovado");
assert.equal(rs[0].action, "auto", "comercial escalou de cara");
assert(rs[1].firstText.includes("recomendação"), "comercial sem recomendação guiada");
assert.equal(rs[2].action, "human", "formalização não foi para o humano");
assert(rs[2].firstText.includes("não prometo vaga"), "prometeu vaga/horário");
assertIdentity(rs, "comercial");

// Presencial pedido: explica o modelo guiado e tenta junto; físico de
// verdade escala para o humano decidir, sem prometer visita.
rs = converse("Atendimento", ["Vocês podem vir aqui em casa arrumar meu wifi?"]);
assert(rs[0].firstText.includes("ninguém entra no seu computador"), "presencial sem explicar modelo");
assert(rs[0].firstText.includes("vamos tentar") || rs[0].firstText.includes("Vamos tentar"),
  "presencial não tentou guiar");
assert.equal(rs[0].action, "auto", "presencial escalou de cara");
rs = converse("Notebook", ["Preciso de atendimento presencial, meu notebook não liga e tem cheiro de queimado"]);
assert.equal(rs[0].stage, "escalacao", "físico de verdade não escalou");
assert(rs[0].firstText.includes("não prometemos visita"), "prometeu visita");

// Travamento: simplifica uma vez, na segunda escala. Pedido de humano
// manda na hora. Staff na conversa = assistente silencia.
rs = converse("Wi-Fi", ["wifi caindo", "não entendi nada", "não entendi de novo, travei"]);
assert.equal(rs[1].stage, "acompanhamento", "travamento não simplificou");
assert.equal(rs[2].stage, "escalacao", "segundo travamento não escalou");
rs = converse("Wi-Fi", ["wifi caindo", "quero falar com humano"]);
assert.equal(rs[1].stage, "escalacao", "pedido de humano ignorado");
const staffReply = conversationReplyFor("Wi-Fi", [
  { sender_kind: "customer", body: "wifi caindo" },
  { sender_kind: "staff", body: "Oi, sou da equipe, vou te ajudar." },
  { sender_kind: "customer", body: "cai em todos os aparelhos" },
]);
assert.equal(staffReply.action, "none", "assistente falou por cima do humano");

// Três temas em sequência (wifi+backup+windows): um por vez, conclusão
// de tema avança para o próximo sem encerrar o chamado.
rs = converse("Atendimento pelo chat", [
  "estou com problemas no meu wifi, backup e no meu windows 10",
  "cai em todos os aparelhos",
  "resolveu, voltou ao normal",
  "sim",
  "não tenho cópia, quero backup dos arquivos",
  "copiei tudo",
  "testei e abriu",
  "sim",
]);
assert.equal(rs[0].complexity, "media", "três temas não foi média");
assert(rs[3].firstText.includes("Concluímos o tema internet/Wi-Fi"), "não avançou de tema");
assert.equal(rs[3].theme, "backup", "segundo tema não é backup");
assert(rs[7].firstText.includes("Concluímos o tema backup"), "não avançou para windows");
assert(rs.every((r) => !r.resolved), "encerrou no meio dos temas");
assertIdentity(rs, "tres-temas");

// Index: histórico gravado alimenta a máquina, fechamento confirmado
// vira status resolved, interruptor e anti-loop preservados.
const fn = readFileSync(new URL(
  "../supabase/functions/proxiti-support/index.ts", import.meta.url), "utf8");
assert(fn.includes("conversationReplyFor(subject, history)"), "index sem histórico na máquina");
assert(fn.includes('.from("support_messages")') && fn.includes("limit(150)"),
  "index não busca a conversa gravada");
assert(fn.includes('replyResolved ? "resolved"'), "fechamento confirmado não resolve o chamado");
assert(fn.includes('agentMayAct("respondedor")'), "interruptor do respondedor removido");
assert(fn.includes("auto_reply_duplicate_blocked") && fn.includes("auto_reply_rate_blocked"),
  "anti-loop removido");
assert(fn.includes("human_active_skip"), "silêncio com humano na conversa ausente");

console.log("PROXITI: atendimento conversacional por estado validado.");
