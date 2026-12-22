(() => {
  "use strict";
  // Modelo puro da Visão Geral: os mesmos critérios alimentam cards, fila e avisos.
  const openStatuses=new Set(["new","triage","in_progress","waiting_customer"]);
  const newlyArrived=new Set(["new","triage"]);
  const attention=(ticket,seen,unread,canReadMessages,messagesReady)=>
    ticket.status!=="closed"&&(
      (newlyArrived.has(ticket.status)&&!seen(ticket.id))||
      (canReadMessages&&messagesReady&&unread(ticket.id)>0)
    );
  // Teste marcado em qualquer campo visível (assunto ou nome) nunca entra
  // na verdade operacional: filtro de exibição, nunca exclusão de dado.
  const isTest=t=>/\btestes?\b/i.test(String(t?.subject||""))||
    /\btestes?\b/i.test(String(t?.customer_name||""))||
    /teste\s*[—-]\s*ignorar/i.test(String(t?.subject||"")+" "+String(t?.customer_name||""));
  const businessDeadline=ms=>{if(!Number.isFinite(ms))return null;
    const d=new Date(ms);d.setHours(12,0,0,0);let left=2;
    while(left>0){d.setDate(d.getDate()+1);if(d.getDay()!==0&&d.getDay()!==6)left--;}
    d.setHours(23,59,59,999);return d.getTime();};
  const fmt=ms=>new Date(ms).toLocaleString("pt-BR",
    {day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
  // Risco/SLA do chamado real, mesma régua da fila de Chamados.
  function riskOf(t,now){
    const created=Date.parse(t.created_at),touched=Date.parse(t.updated_at)||created;
    if(newlyArrived.has(t.status)){
      const deadline=businessDeadline(created);
      if(deadline!==null&&deadline<now)return{rank:0,deadline,
        label:"SLA do mini-mapa vencido em "+fmt(deadline)};
      if(deadline!==null&&deadline<=now+86400000)return{rank:1,deadline,
        label:"SLA do mini-mapa vence em "+fmt(deadline)};
      if(deadline!==null)return{rank:4,deadline,
        label:"SLA do mini-mapa até "+fmt(deadline)};
      return{rank:4,deadline:null,label:"SLA do mini-mapa não verificado (data de abertura ausente)"};
    }
    if(openStatuses.has(t.status)&&t.status!=="waiting_customer"&&
       Number.isFinite(touched)&&now-touched>48*3600000)
      return{rank:2,deadline:touched+48*3600000,
        label:"Parado há mais de 48h (sem movimento desde "+fmt(touched)+")"};
    if(t.muse_escalate&&openStatuses.has(t.status))
      return{rank:3,deadline:null,label:"Escalonado para revisão"};
    if(t.status==="waiting_customer")
      return{rank:5,deadline:null,label:"Aguardando cliente"};
    return{rank:openStatuses.has(t.status)?4:6,deadline:null,label:""};
  }
  function summarize(tickets,options={}){
    const all=Array.isArray(tickets)?tickets:[];
    const list=all.filter(t=>!isTest(t));
    const testCount=all.length-list.length;
    const seen=options.seen||(()=>false),unread=options.unread||(()=>0);
    const canReadMessages=!!options.canReadMessages,messagesReady=!!options.messagesReady;
    const complete=!options.readIssue&&(!canReadMessages||messagesReady);
    const now=Number(options.at)||Date.now();
    const needs=t=>attention(t,seen,unread,canReadMessages,messagesReady);
    const priority=t=>needs(t)?0:newlyArrived.has(t.status)?1:t.status==="in_progress"?2:3;
    const recent=list.filter(t=>openStatuses.has(t.status)||(t.status==="resolved"&&needs(t)))
      .sort((a,b)=>riskOf(a,now).rank-riskOf(b,now).rank||priority(a)-priority(b)||
        (Date.parse(a.created_at)||0)-(Date.parse(b.created_at)||0))
      .slice(0,4).map(t=>{const risk=riskOf(t,now);return{
        id:t.id,reference:t.reference,subject:t.subject,status:t.status,created_at:t.created_at,
        unread:needs(t),riskRank:risk.rank,riskLabel:risk.label,slaDeadline:risk.deadline};});
    const resumed=list.find(t=>t.id===options.activeId&&openStatuses.has(t.status));
    const resume=resumed?{
      id:resumed.id,reference:resumed.reference,subject:resumed.subject,status:resumed.status
    }:null;
    // Próximo passo único: chamado real aberto mais crítico por SLA/risco,
    // com dono e prazo derivados dos dados (nunca inventados).
    const ownerName=typeof options.ownerName==="function"?options.ownerName:()=>null;
    const candidates=list.filter(t=>openStatuses.has(t.status))
      .map(t=>({t,risk:riskOf(t,now)}))
      .sort((a,b)=>a.risk.rank-b.risk.rank||
        Number(needs(b.t))-Number(needs(a.t))||
        (Date.parse(a.t.created_at)||0)-(Date.parse(b.t.created_at)||0));
    const top=candidates[0]||null;
    const nextStep=top?{
      id:top.t.id,reference:top.t.reference,subject:top.t.subject,status:top.t.status,
      riskRank:top.risk.rank,riskLabel:top.risk.label,deadline:top.risk.deadline,
      owner:top.t.assigned_to?(ownerName(top.t.assigned_to)||"responsável registrado na fila"):
        "sem responsável registrado — assumir/triar é o próximo passo",
      action:top.risk.rank===0?"Entregar o mini-mapa ou registrar o atraso ao cliente":
        top.risk.rank===1?"Concluir a triagem e entregar o mini-mapa dentro do prazo":
        top.risk.rank===2?"Retomar o atendimento parado e registrar o próximo retorno":
        top.risk.rank===3?"Revisar o escalonamento e decidir o encaminhamento":
        top.t.status==="waiting_customer"?"Cobrar retorno do cliente ou registrar nova tentativa":
        "Avançar a triagem/atendimento e registrar o próximo retorno"
    }:null;
    const overdue=candidates.filter(c=>c.risk.rank===0).length;
    const unreadList=complete?list.filter(needs):null;
    return {
      unread:unreadList?unreadList.length:null,
      // Escopo rotulado: ativos + resolvidos aguardando leitura; encerrados fora.
      unreadActive:unreadList?unreadList.filter(t=>openStatuses.has(t.status)).length:null,
      unreadResolved:unreadList?unreadList.filter(t=>t.status==="resolved").length:null,
      open:list.filter(t=>newlyArrived.has(t.status)).length,
      progress:list.filter(t=>t.status==="in_progress").length,
      waiting:list.filter(t=>t.status==="waiting_customer").length,
      active:list.filter(t=>openStatuses.has(t.status)).length,
      overdue,nextStep,testCount,
      messagesAllowed:canReadMessages,messagesAvailable:complete,
      recent,resume,
      at:now,sampleSize:list.length,sampleLimit:Number(options.sampleLimit)||100
    };
  }
  window.PROXITI_OVERVIEW_MODEL=Object.freeze({attention,summarize,isTest,riskOf});
})();
