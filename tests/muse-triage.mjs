import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext,Script} from "node:vm";
const code=readFileSync(new URL("../assets/muse-triage.js",import.meta.url),"utf8");
const window={};
runInNewContext(code,{window});
const triage=window.PROXITI_MUSE_TRIAGE;
assert(triage&&triage.version==="1.1-stored","Triagem Muse indisponível");
const checks=[
  ["Ransomware criptografou os arquivos da empresa e a operação parou","critica","seguranca",true],
  ["Backup falhou e os arquivos sumiram do servidor","alta","backup",false],
  ["Sem internet em todos os computadores da loja","alta","rede",false],
  ["Notebook muito lento e travando ao abrir programas","media","software",false],
  ["Impressora não imprime e há papel preso","media","hardware",false],
  ["Esqueci a senha e o login está bloqueado","baixa","acesso",false],
  ["Quero um orçamento de suporte mensal para minha empresa","baixa","comercial",false],
  ["Dúvida sobre o atendimento da Proxiti","baixa","geral",false]
];
for(const [input,urgency,type,escalate]of checks){
  const result=triage.triage(input);
  assert(!result.empty,"Triagem vazia: "+input);
  assert.equal(result.urgency,urgency,input+": urgência "+result.urgency);
  assert.equal(result.type,type,input+": tipo "+result.type);
  assert.equal(result.escalate,escalate,input+": escalonamento inesperado");
  assert(result.questions.length>=1,"Sem perguntas: "+input);
  assert(result.draft.includes("Não envie senhas"),"Rascunho sem orientação de segurança: "+input);
  assert(!result.draft.includes("criptografou os arquivos da empresa"),"Rascunho repete texto do cliente");
  assert(!result.summary.includes("criptografou os arquivos da empresa"),"Resumo repete texto do cliente");
}
for(const raw of ["","  ","  /  "]){
  const result=triage.triage(raw);
  assert(result.empty&&result.questions.length===0,"Entrada vazia gera triagem indevida");
  assert.equal(triage.replyDraft(result),"","Rascunho vazio indevido");
}
const critical=triage.triage("Vazamento de dados, clientes afetados, preciso conter agora");
assert(critical.escalate&&critical.escalateReason.length>0,"Incidente crítico sem motivo de escalonamento");
assert(triage.replyDraft(critical).includes("atenção prioritária"),"Rascunho crítico sem alerta");
console.log("PROXITI Muse: triagem local validada.");
