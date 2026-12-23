/* PROXITI · Triagem Muse (rascunho) — versão 1.2-auto.
   Processamento determinístico e local, sem envio externo e sem IA generativa.
   Regras de urgência/tipo a partir do texto do chamado; o resultado é apenas
   uma sugestão para o técnico revisar. O rascunho só entra no campo de
   resposta quando o técnico clica em "Preparar resposta para revisão", e o
   envio continua manual — EXCETO os chamados simples (autorizado por
   Humberto em 2026-12-06 20:32 -03), que recebem a primeira resposta
   automática da Muse na criação, marcada na conversa como
   "Assistente PROXITI — resposta automática". Os demais ficam em rascunho.
   O atendimento ao vivo pelo Muse (agente) acontece fora do navegador, como
   tarefa de triagem sobre a fila — ver docs/muse-integracao.md. */
(() => {
"use strict";
const normalize=text=>String(text||"").toLowerCase().normalize("NFD")
  .replace(/[̀-ͯ]/g,"").replace(/-/g,"").replace(/[^a-z0-9@. ]/g," ");
const has=(text,terms)=>terms.some(term=>text.includes(term));
const TYPES=Object.freeze([
  {id:"backup",label:"Backup e recuperação",terms:["backup","copia de seguranca","restaurar","recuperar arquivo","arquivo sumiu","arquivos sumiram","dados perdido","perdi arquivo","recuperacao de dado"]},
  {id:"seguranca",label:"Segurança e incidente",terms:["ransomware","phishing","golpe","fraude","invasao","hackeado","malware","virus","conta invadida","vazamento","vazou","acesso indevido","link suspeito","anexo suspeito","criptografou"]},
  {id:"rede",label:"Rede e internet",terms:["sem internet","internet caiu","wifi","wi-fi","roteador","rede caiu","nao conecta","sem rede","dns","ip 169","ethernet","sinal fraco","internet lenta"]},
  {id:"hardware",label:"Hardware e equipamento",terms:["nao liga","tela azul","ssd","hd ","disco","fonte","carregador","bateria","superaquec","cooler","impressora","monitor","teclado","placa"]},
  {id:"software",label:"Sistema e aplicativos",terms:["lento","lentidao","travando","windows","linux","atualizacao","programa nao abre","erro ao abrir","tela congel","reinicia sozinho","nao inicia"]},
  {id:"acesso",label:"Acesso e conta",terms:["senha","login","mfa","codigo","bloqueado","nao consigo entrar","acesso negado","usuario","autenticacao","bitlocker","chave de recuperacao"]},
  {id:"comercial",label:"Comercial e proposta",terms:["orcamento","proposta","preco","valor","plano","contrato","avaliacao gratuita","checkup","quanto custa","contratar"]}
]);
const QUESTIONS=Object.freeze({
  backup:["Existe cópia de segurança verificada dos dados afetados?","Quando foi a última cópia e o que exatamente foi perdido?"],
  seguranca:["O incidente ainda está em curso? Algum dispositivo ou conta segue comprometido?","Houve clique em link, anexo aberto ou credencial digitada? Preserve registros e não apague evidências."],
  rede:["O problema afeta um ou vários dispositivos? É Wi-Fi, cabo ou ambos?","Houve mudança recente no roteador, provedor ou cabeamento?"],
  hardware:["O equipamento liga e mostra alguma tela ou mensagem de erro?","Existe backup dos dados desse equipamento?"],
  software:["A lentidão ou erro ocorre ao iniciar ou em qual tarefa? Começou após atualização ou instalação?","Há alerta de armazenamento cheio, aquecimento ou perda de arquivos?"],
  acesso:["A conta é pessoal ou gerenciada pela empresa? Há outro administrador que possa redefinir o acesso?","Existe código de recuperação ou segundo fator alternativo?"],
  comercial:["Quantas estações e usuários precisam de atendimento? Qual é a principal necessidade hoje?","Existe urgência ou prazo para a avaliação inicial?"],
  geral:["Pode descrever o que acontece e quando começou?","O problema afeta um dispositivo ou toda a operação?"]
});
function triage(input){
  const text=normalize(input);
  if(!text.trim())return {empty:true,urgency:"",type:"",typeLabel:"",signals:[],escalate:false,escalateReason:"",questions:[],summary:"",draft:""};
  const matched=TYPES.filter(rule=>has(text,rule.terms));
  const type=matched.length?matched[0]:{id:"geral",label:"Geral"};
  const signals=matched.map(rule=>rule.label);
  let urgency="baixa",escalate=false,escalateReason="";
  if(has(text,["ransomware","vazamento","vazou dado","dados em risco","operacao parada","todos sem acesso","sistema fora do ar","criptografou"])){
    urgency="critica";escalate=true;escalateReason="Incidente crítico ou operação parada: encaminhar ao responsável imediatamente e conter a exposição.";
  }else if(has(text,["sem internet","nao inicia","backup falhou","arquivos sumiram","dados perdido","nao liga","tela azul","conta invadida","fraude"])){
    urgency="alta";escalate=has(text,["conta invadida","fraude","ransomware"]);
    if(escalate)escalateReason="Possível comprometimento: priorizar contenção e troca de credenciais em dispositivo confiável.";
  }else if(has(text,["lento","travando","wifi","impressora","varios dispositivo","varios aparelhos"])){
    urgency="media";
  }
  if(type.id==="comercial"){urgency="baixa";escalate=false;escalateReason="";}
  const questions=[...(QUESTIONS[type.id]||QUESTIONS.geral)];
  const summary=["Triagem do Assistente PROXITI · rascunho local, não confirmado.",
    "Urgência sugerida: "+urgency+".",
    "Tipo sugerido: "+type.label+".",
    signals.length>1?"Outros sinais: "+signals.slice(1).join("; ")+".":"",
    escalate?"Escalar: "+escalateReason:"",
    "Perguntas: "+questions.join(" ")].filter(Boolean).join("\n");
  const result={empty:false,urgency,type:type.id,typeLabel:type.label,signals,escalate,escalateReason,questions,summary};
  result.draft=replyDraft(result);
  return result;
}
function replyDraft(result){
  if(!result||result.empty)return "";
  const lines=["Olá! Recebi seu chamado e fiz uma primeira triagem para agilizar o atendimento."];
  if(result.escalate)lines.push("Identifiquei um ponto que precisa de atenção prioritária: "+result.escalateReason);
  lines.push("Para entender melhor, preciso confirmar:");
  result.questions.slice(0,3).forEach((question,index)=>lines.push((index+1)+". "+question));
  lines.push("Com essas informações, verificarei as alternativas mais seguras antes de propor qualquer intervenção. Não envie senhas ou códigos de autenticação.");
  return lines.join("\n");
}
if(typeof window!=="undefined")window.PROXITI_MUSE_TRIAGE=Object.freeze({triage,replyDraft,version:"1.2-auto"});
/* Ligação com o painel: cria a seção ao abrir um chamado e preenche o
   rascunho somente quando o técnico pede. Não altera nenhum fluxo existente. */
if(typeof document!=="undefined"&&document.getElementById){
  const $=id=>document.getElementById(id);
  const redact=text=>String(text||"").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g,"[e-mail omitido]")
    .replace(/\b(?:\+?\d[\d ()-]{9,}\d)\b/g,"[telefone omitido]").slice(0,2200);
  let selected=null,answer=null,section=null;
  function build(){
    if(section||!$("ticket-diagnostic"))return;
    section=document.createElement("section");
    section.id="muse-triage";section.className="ticket-diagnostic";
    section.setAttribute("aria-labelledby","muse-triage-title");
    section.innerHTML='<div class="ticket-diagnostic-heading"><div><span class="ticket-diagnostic-eyebrow">APOIO AO TÉCNICO · PROCESSAMENTO LOCAL</span><h4 id="muse-triage-title">Triagem do Assistente PROXITI</h4><p>Primeira triagem do chamado e rascunho de resposta para revisão. Chamados simples podem receber a primeira resposta automática na criação; os demais ficam em rascunho.</p></div><span class="ticket-diagnostic-badge">Rascunho · revisar antes de enviar</span></div>'
      +'<div class="ticket-diagnostic-form"><button type="button" id="muse-triage-run" class="primary">Analisar chamado</button></div>'
      +'<p id="muse-triage-status" class="ticket-diagnostic-status" role="status" aria-live="polite">Abra um chamado e analise a triagem antes de responder.</p>'
      +'<div id="muse-triage-results" class="ticket-diagnostic-results" aria-label="Resultado da triagem do Assistente PROXITI"></div>'
      +'<div class="ticket-diagnostic-footer"><button type="button" id="muse-triage-to-reply" class="secondary" disabled>Preparar resposta para revisão</button><button type="button" id="muse-triage-clear" class="secondary" disabled>Limpar</button></div>'
      +'<p class="ticket-diagnostic-disclaimer">Sugestão automática local, sem confirmação. Confirme escopo, backup e autorização antes de qualquer intervenção. Neste painel nada é enviado sozinho; a única resposta automática acontece na criação do chamado, só para os casos simples.</p>';
    $("ticket-diagnostic").append(section);
    $("muse-triage-run").addEventListener("click",run);
    $("muse-triage-to-reply").addEventListener("click",toReply);
    $("muse-triage-clear").addEventListener("click",()=>{answer=null;render(null);});
  }
  function canReply(){return !!selected&&!$("ticket-conversation").hidden&&!$("staff-reply-form").hidden&&!$("staff-reply").disabled;}
  function render(result){
    const status=$("muse-triage-status"),results=$("muse-triage-results");
    if(!status||!results)return;
    if(!result){status.textContent="Abra um chamado e analise a triagem antes de responder.";results.replaceChildren();$("muse-triage-to-reply").disabled=true;$("muse-triage-clear").disabled=true;return;}
    if(result.empty){status.textContent="Descrição do chamado vazia: não há o que triar.";results.replaceChildren();$("muse-triage-to-reply").disabled=true;$("muse-triage-clear").disabled=false;return;}
    status.textContent=(result.stored?"Triagem gravada na criação do chamado":"Triagem local concluída")+" · urgência "+result.urgency+" · "+result.typeLabel+". Revise antes de agir.";
    const box=document.createElement("div");
    const head=document.createElement("p");head.textContent="Urgência sugerida: "+result.urgency+" · Tipo: "+result.typeLabel+(result.escalate?" · ESCALAR":"");
    const sum=document.createElement("p");sum.textContent=redact(result.summary);
    const draft=document.createElement("p");draft.textContent="Rascunho de resposta (revise antes de enviar): "+result.draft;
    box.append(head,sum,draft);results.replaceChildren(box);
    $("muse-triage-to-reply").disabled=!canReply();$("muse-triage-clear").disabled=false;
  }
  function storedResult(){
    if(!selected||!selected.muse_urgency)return null;
    const text=[selected.subject||"",selected.description||""].join("\n");
    const local=window.PROXITI_MUSE_TRIAGE.triage(text);
    const typeId=selected.muse_type||local.type;
    const label=typeId===local.type?local.typeLabel:typeId;
    return {empty:false,stored:true,urgency:selected.muse_urgency,type:typeId,
      typeLabel:label,signals:local.signals,escalate:!!selected.muse_escalate,
      escalateReason:local.escalateReason,questions:local.questions,
      summary:selected.muse_summary||local.summary,
      draft:selected.muse_draft||local.draft};
  }
  function run(){
    build();
    if(!selected){render(null);return;}
    answer=storedResult();
    if(answer){render(answer);return;}
    const text=[selected.subject||"",selected.description||""].join("\n");
    answer=window.PROXITI_MUSE_TRIAGE.triage(text);
    render(answer);
  }
  function toReply(){
    if(!answer||answer.empty||!canReply())return;
    const editor=$("staff-reply");
    editor.value=[editor.value.trim(),answer.draft].filter(Boolean).join("\n\n").slice(0,2000);
    $("muse-triage-status").textContent="Rascunho inserido no campo de resposta. Revise antes de enviar.";
    editor.focus();
  }
  document.addEventListener("proxiti-ticket-selected",event=>{
    selected=event.detail?.ticket||null;answer=null;build();
    const stored=storedResult();
    if(stored){answer=stored;render(answer);return;}
    render(null);
  });
  document.addEventListener("proxiti-session-ended",()=>{selected=null;answer=null;if(section){section.remove();section=null;}});
  if(window.PROXITI_ACTIVE_TICKET){selected=window.PROXITI_ACTIVE_TICKET;build();}
}
})();
