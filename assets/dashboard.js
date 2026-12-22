(() => {
"use strict";
const el=id=>document.getElementById(id);
const STORAGE_PREFIX="proxiti-dashboard-v1-";
const CHECKS=["queue","funnel","post","ai","goals"];
const money=value=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL",maximumFractionDigits:0}).format(value);
const userId=()=>window.PROXITI_ACTIVE_SESSION?.user?.id||"guest";
const storageKey=()=>STORAGE_PREFIX+userId();
const emptyState=()=>({clients:[],funnel:{leads:0,diagnostics:0,proposals:0,closed:0},
  instagram:{posts:9,following:5,followers:0},
  checklist:{queue:false,funnel:false,post:false,ai:false,goals:false}});
let state=emptyState();
let ticketsLoaded=false;
let realEpoch=0;
function load(){
  try{
    const raw=localStorage.getItem(storageKey());
    if(!raw)return;
    const parsed=JSON.parse(raw);
    if(!parsed||typeof parsed!=="object")return;
    state=Object.assign(emptyState(),parsed);
    state.funnel=Object.assign(emptyState().funnel,parsed.funnel||{});
    state.instagram=Object.assign(emptyState().instagram,parsed.instagram||{});
    state.checklist=Object.assign(emptyState().checklist,parsed.checklist||{});
    if(!Array.isArray(state.clients))state.clients=[];
  }catch{}
}
function save(){
  state.updatedAt=new Date().toISOString();
  try{localStorage.setItem(storageKey(),JSON.stringify(state));}catch{}
  renderManualDate();
}
function renderManualDate(){
  const node=el("dash-manual-updated");if(!node)return;
  node.textContent=state.updatedAt?
    "Última edição manual: "+new Date(state.updatedAt).toLocaleString("pt-BR",
      {dateStyle:"short",timeStyle:"short"})+" (neste navegador).":
    "Última edição manual: sem registro de data (anterior a esta correção).";
}
// P0: quadro derivado da mesma base real (Comercial/Clientes). Admin-only
// como as telas de origem; falha vira "não verificado", nunca R$ 0.
async function loadReal(){
  const session=window.PROXITI_ACTIVE_SESSION;
  const status=el("dash-real-status");if(!status)return;
  const set=(id,value)=>{el(id).textContent=value;};
  if(!session?.client||session.profile?.role!=="administrator"||session.profile?.status!=="active"){
    for(const id of ["dash-real-quotes","dash-real-accepted","dash-real-received",
      "dash-real-balance","dash-real-clients"])set(id,"—");
    status.textContent="Não verificado nesta conta: comercial e cadastro de clientes são administrativos.";
    return;
  }
  const epoch=++realEpoch,client=session.client;
  status.textContent="Consultando comercial e clientes…";
  const probe=promise=>Promise.resolve(promise)
    .then(r=>r.error?{data:null,count:null,error:r.error}
      :{data:r.data,count:r.count??null,error:null})
    .catch(error=>({data:null,count:null,error}));
  const [summary,clients,accounts]=await Promise.all([
    probe(client.rpc("proxiti_commercial_summary")),
    probe(client.from("client_profiles").select("id,display_name,email").limit(1000)),
    probe(client.rpc("proxiti_customer_admin_directory"))
  ]);
  if(epoch!==realEpoch)return;
  const failed=[];
  const cents=value=>value===null||value===undefined||value===""||
    !Number.isFinite(Number(value))?null:Number(value);
  if(summary.data&&cents(summary.data.accepted_cents)!==null&&
     cents(summary.data.received_cents)!==null&&cents(summary.data.quotes)!==null){
    const accepted=cents(summary.data.accepted_cents);
    const received=cents(summary.data.received_cents);
    const moneyOrManual=v=>v===0?"sem lançamento manual":money(v/100);
    set("dash-real-quotes",cents(summary.data.quotes)===0?
      "sem proposta registrada":String(cents(summary.data.quotes)));
    set("dash-real-accepted",moneyOrManual(accepted));
    set("dash-real-received",moneyOrManual(received));
    set("dash-real-balance",moneyOrManual(Math.max(accepted-received,0)));
  }else{
    for(const id of ["dash-real-quotes","dash-real-accepted","dash-real-received","dash-real-balance"])set(id,"—");
    failed.push("resumo comercial não verificado — "+
      (summary.data?"campos ausentes na resposta, nenhum R$ 0 afirmado":
        Number(summary.error?.status)===401||summary.error?.code==="42501"?
        "leitura recusada (401/403)":"falha de leitura"));
  }
  // Mesmo escopo e mesmo filtro de teste de Clientes: cadastro
  // consolidado (client_profiles) x contas de cliente com acesso
  // (diretório da Minha PROXITI). Usuários é outra lista: contas da
  // Central (equipe), rotulada como tal lá.
  const isTestAccount=a=>/\btestes?\b/i.test(String(a?.display_name||""))||
    /\btestes?\b/i.test(String(a?.email||""));
  const registry=clients.error||!Array.isArray(clients.data)?null:
    clients.data.filter(a=>!isTestAccount(a)).length;
  const access=accounts.error||!Array.isArray(accounts.data)?null:
    accounts.data.filter(a=>!isTestAccount(a)).length;
  if(registry===null&&access===null){
    set("dash-real-clients","não verificado");
    failed.push("clientes não verificados — falha de leitura");
  }else{
    set("dash-real-clients","cadastro consolidado: "+
      (registry===null?"não verificado":registry)+
      " · contas de cliente com acesso: "+(access===null?"não verificado":access)+
      " (testes fora; mesmo escopo de Clientes)");
    if(registry===null)failed.push("cadastro consolidado não verificado — falha de leitura");
    if(access===null)failed.push("contas de cliente com acesso não verificadas — falha de leitura");
  }
  status.textContent=failed.length?
    "Fontes não verificadas (nunca exibidas como zero): "+failed.join("; ")+".":
    "Derivado da base real às "+new Date().toLocaleTimeString("pt-BR",
      {hour:"2-digit",minute:"2-digit"})+".";
}
function num(value,fallback){
  const parsed=Number(value);
  return Number.isFinite(parsed)&&parsed>=0?parsed:fallback;
}
function activeClients(){
  return state.clients.filter(client=>client.status==="ativo");
}
function mrr(){
  return activeClients().reduce((sum,client)=>sum+num(client.monthly,0),0);
}
function rate(numerator,denominator){
  if(!denominator)return "—";
  return Math.round(numerator/denominator*100)+"%";
}
function renderKpis(){
  el("dash-kpi-mrr").textContent=mrr()===0?"sem lançamento manual":money(mrr());
  el("dash-kpi-clients").textContent=activeClients().length===0?
    "sem lançamento manual":String(activeClients().length);
  el("dash-kpi-leads").textContent=num(state.funnel.leads,0)===0?
    "sem lançamento manual":String(num(state.funnel.leads,0));
  // Tempo de 1ª resposta aparece uma vez só (Quadro B), sem medição inventada.
  el("dash-ops-response").textContent="—";
}
function renderTickets(detail){
  // Contadores por status moram em Chamados/Relatórios (mesma base); aqui só
  // as pendências não lidas, para o Dashboard não duplicar nem divergir.
  if(!detail){el("dash-tickets-unread").textContent="—";
    el("dashboard-status").textContent=
    "Chamados não verificados nesta leitura; nenhum zero é afirmado.";return;}
  ticketsLoaded=true;
  el("dash-tickets-unread").textContent=detail.unread===null||detail.unread===undefined?"—":String(detail.unread);
  const scope=el("dash-tickets-unread-scope");
  if(scope)scope.textContent=detail.unread===null||detail.unread===undefined?
    "Escopo não verificado nesta leitura (testes fora)":
    "Escopo: "+detail.unreadActive+" em ativos + "+detail.unreadResolved+
    " em resolvidos aguardando leitura; encerrados e testes fora";
  el("dashboard-status").textContent="Não lidas conferidas às "+
    new Date(detail.at||Date.now()).toLocaleTimeString("pt-BR")+
    " · contadores por status em Chamados e Relatórios. Decisões aguardando aprovação são outra fila (Agentes), com contagem própria lá — não somam com não lidas.";
}
function renderClients(){
  const body=el("dash-clients-body");
  body.replaceChildren();
  for(const client of state.clients){
    const row=document.createElement("tr");
    const name=document.createElement("td");name.textContent=client.name;
    const plan=document.createElement("td");plan.textContent=client.plan;
    const monthly=document.createElement("td");monthly.textContent=money(num(client.monthly,0));
    const due=document.createElement("td");due.textContent="dia "+num(client.due,0);
    const status=document.createElement("td");status.textContent=client.status;
    const action=document.createElement("td");
    const remove=document.createElement("button");
    remove.type="button";remove.className="secondary";remove.textContent="Remover";
    remove.addEventListener("click",()=>{
      state.clients=state.clients.filter(item=>item!==client);
      save();renderClients();renderKpis();renderGoals();
    });
    action.append(remove);
    row.append(name,plan,monthly,due,status,action);
    body.append(row);
  }
  el("dash-clients-empty").hidden=state.clients.length>0;
  el("dash-clients-count").textContent=String(state.clients.length);
}
function renderFunnel(){
  const funnel=state.funnel;
  el("dash-funnel-leads").value=String(num(funnel.leads,0));
  el("dash-funnel-diagnostics").value=String(num(funnel.diagnostics,0));
  el("dash-funnel-proposals").value=String(num(funnel.proposals,0));
  el("dash-funnel-closed").value=String(num(funnel.closed,0));
  el("dash-funnel-rate-diag").textContent=rate(num(funnel.proposals,0),num(funnel.diagnostics,0));
  el("dash-funnel-rate-close").textContent=rate(num(funnel.closed,0),num(funnel.proposals,0));
}
function renderInstagram(){
  const instagram=state.instagram;
  el("dash-ig-posts").value=String(num(instagram.posts,0));
  el("dash-ig-following").value=String(num(instagram.following,0));
  el("dash-ig-followers").value=String(num(instagram.followers,0));
}
function setGoal(barId,labelId,value,target,label){
  el(barId).style.width=Math.min(100,Math.max(0,target?value/target*100:0))+"%";
  el(labelId).textContent=label;
}
function renderGoals(){
  const current=mrr();
  setGoal("dash-goal-mrr-bar","dash-goal-mrr-label",current,1500,
    current===0?"sem lançamento manual (meta R$ 1.500–2.500)":
    money(current)+" de R$ 1.500–2.500");
  const ia=activeClients().filter(client=>/ia|automa/i.test(client.plan)).length;
  const managed=activeClients().filter(client=>/ti gerenciada|gerenciada/i.test(client.plan)).length;
  setGoal("dash-goal-ia-bar","dash-goal-ia-label",ia,2,ia+" de 2 clientes de IA");
  setGoal("dash-goal-managed-bar","dash-goal-managed-label",managed,1,managed+" de 1 cliente de TI gerenciada");
  const diagnostics=num(state.funnel.diagnostics,0);
  setGoal("dash-goal-diag-bar","dash-goal-diag-label",diagnostics,4,diagnostics+" de 4 diagnósticos/mês");
  const churned=state.clients.filter(client=>client.status==="cancelado").length;
  setGoal("dash-goal-churn-bar","dash-goal-churn-label",churned,1,
    churned===0?"0 cancelamentos registrados (meta: 0)":churned+" cancelamento(s) registrado(s)");
}
function renderChecklist(){
  for(const key of CHECKS)el("dash-check-"+key).checked=!!state.checklist[key];
}
function renderAll(){
  renderKpis();renderClients();renderFunnel();renderInstagram();renderGoals();renderChecklist();renderManualDate();
  if(!ticketsLoaded)el("dashboard-status").textContent="Consultando chamados…";
}
function bind(){
  el("dash-client-add").addEventListener("click",()=>{
    const name=el("dash-client-name").value.trim();
    const plan=el("dash-client-plan").value.trim();
    const monthly=num(el("dash-client-monthly").value,0);
    const due=num(el("dash-client-due").value,1);
    if(!name||!plan){
      el("dash-clients-feedback").textContent="Informe o nome e o plano do cliente.";
      return;
    }
    state.clients.push({name,plan,monthly,due,status:el("dash-client-status").value});
    el("dash-client-name").value="";el("dash-client-plan").value="";
    el("dash-client-monthly").value="";el("dash-client-due").value="";
    el("dash-clients-feedback").textContent="Cliente adicionado.";
    save();renderClients();renderKpis();renderGoals();
  });
  el("dash-funnel-save").addEventListener("click",()=>{
    state.funnel={
      leads:num(el("dash-funnel-leads").value,0),
      diagnostics:num(el("dash-funnel-diagnostics").value,0),
      proposals:num(el("dash-funnel-proposals").value,0),
      closed:num(el("dash-funnel-closed").value,0)};
    save();renderFunnel();renderKpis();renderGoals();
    el("dash-funnel-status").textContent="Funil salvo.";
  });
  el("dash-ig-save").addEventListener("click",()=>{
    state.instagram={
      posts:num(el("dash-ig-posts").value,0),
      following:num(el("dash-ig-following").value,0),
      followers:num(el("dash-ig-followers").value,0)};
    save();renderInstagram();
    el("dash-ig-status").textContent="Números do Instagram atualizados.";
  });
  for(const key of CHECKS){
    el("dash-check-"+key).addEventListener("change",event=>{
      state.checklist[key]=event.target.checked;
      save();
    });
  }
  document.addEventListener("proxiti-overview-updated",event=>renderTickets(event.detail));
  document.addEventListener("proxiti-view-changed",event=>{
    if(event.detail?.view==="dashboard"){renderAll();void loadReal();}
  });
  document.addEventListener("proxiti-session-ready",()=>{
    load();renderAll();void loadReal();
    const snapshot=window.PROXITI_OVERVIEW_SNAPSHOT;
    if(snapshot?.detail)renderTickets(snapshot.detail);
  });
  document.addEventListener("proxiti-session-ended",()=>{
    state=emptyState();ticketsLoaded=false;realEpoch++;renderAll();void loadReal();
  });
}
load();
bind();
renderAll();
})();
