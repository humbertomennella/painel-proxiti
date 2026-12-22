import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Script } from "node:vm";

const get = path => readFileSync(new URL("../"+path,import.meta.url),"utf8");
const html=get("index.html");
const js=get("assets/dashboard.js");
const css=get("assets/dashboard.css");

// Sintaxe válida e carregamento no HTML.
new Script(js,{filename:"assets/dashboard.js"});
assert(html.includes('src="./assets/dashboard.js?v=20261222-4"'),"Script do Dashboard não carregado");
assert(html.includes('href="./assets/dashboard.css?v=20261222-1"'),"Estilos do Dashboard não carregados");
assert(existsSync(new URL("../assets/dashboard.js",import.meta.url)),"assets/dashboard.js ausente");
assert(existsSync(new URL("../assets/dashboard.css",import.meta.url)),"assets/dashboard.css ausente");
assert.equal((css.match(/{/g)||[]).length,(css.match(/}/g)||[]).length,"CSS do Dashboard desbalanceado");
assert(css.includes("@media(max-width:680px)"),"Dashboard sem layout móvel");

// Navegação: aba após Relatórios e botão na sidebar, com a mesma visibilidade.
assert(html.indexOf('data-ops-view="dashboard"')>html.indexOf('data-ops-view="reports"'),
 "Aba Dashboard deve vir após Relatórios");
assert(html.includes('data-side-view="dashboard"'),"Dashboard sem acesso na sidebar");
assert(get("assets/operations.js").includes('dashboard:["Dashboard","Base real derivada e operação, sem repetir os contadores de Chamados e Relatórios."]'),
 "Título/descrição do Dashboard ausente em showView()");
assert(get("assets/operations.js").includes('"reports","dashboard","users"'),
 "Dashboard fora da lista de vistas de showView()");
assert(get("assets/operations.js").includes('dashboard:can("tickets_view")'),
 "Dashboard sem a mesma visibilidade de Relatórios");
assert(html.includes('id="ops-dashboard"'),"Vista #ops-dashboard ausente");

// Todos os IDs referenciados pelo script existem e não há duplicados no HTML.
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
assert.equal(new Set(ids).size,ids.length,"IDs HTML duplicados");
for(const id of [...js.matchAll(/\bel\(["']([^"']+)["']\s*\)/g)].map(x=>x[1]))
  assert(ids.includes(id),"assets/dashboard.js: elemento #"+id+" não existe");

// Números iniciais: zero/— , nenhum cliente inventado.
for(const id of ["dash-kpi-mrr","dash-kpi-clients","dash-kpi-leads"])
  assert(html.includes('id="'+id+'">sem lançamento manual<'),
    "KPI manual inicial deve dizer sem lançamento manual, não zero grande: "+id);
assert(html.includes('id="dash-clients-count">0<'),"Contagem manual de clientes inicial sem zero");
assert(!html.includes('id="dash-kpi-response"'),"Tempo de 1ª resposta duplicado no Quadro A");
assert(html.includes('id="dash-ops-response">—<'),"Tempo de 1ª resposta inicial sem —");
for(const id of ["dash-tickets-new","dash-tickets-progress","dash-tickets-waiting","dash-tickets-active"])
  assert(!html.includes('id="'+id+'"'),"Contador duplicado no Dashboard: "+id);
for(const id of ["dash-tickets-unread"])
  assert(html.includes('id="'+id+'">—<'),"Chamado inicial sem —: "+id);
assert(html.includes('id="dashboard-status"')&&html.includes("Consultando chamados…"),
 "Estado inicial de consulta ausente");
assert(html.includes("Nenhum cliente cadastrado ainda."),"Tabela de clientes deve começar vazia");
assert(html.includes('id="dash-funnel-leads"')&&html.includes('value="0"'),
 "Funil deve começar em zero");
assert(html.includes('id="dash-funnel-rate-diag">—<')&&html.includes('id="dash-funnel-rate-close">—<'),
 "Taxas do funil sem denominador devem mostrar —");
assert(html.includes("9 posts")||html.includes('value="9"'),"Instagram sem os 9 posts verificados");
assert(html.includes("verificado em 6 Dec 2026; estado atual do @proxi_ti não verificado"),
 "Nota de verificação do Instagram ausente/desatualizada sem rótulo");
assert(html.includes("R$ 1.500–2.500")&&html.includes("0 de 2 clientes de IA")&&
 html.includes("0 de 1 cliente de TI gerenciada")&&html.includes("0 de 4 diagnósticos/mês")&&
 html.includes("0 cancelamentos registrados (meta: 0)"),"Metas de 90 dias incompletas ou sem zero inicial");
assert(html.includes("estado real na área Agentes") && html.includes("nunca zero decisões"),
 "Caixa de status da fila sem zero falso ausente");

// Persistência local por usuário e checklist de terça.
assert(js.includes('proxiti-dashboard-v1-'),"Chave localStorage do Dashboard ausente");
assert(js.includes("PROXITI_ACTIVE_SESSION?.user?.id"),"Persistência deve ser por usuário");
for(const id of ["dash-check-queue","dash-check-funnel","dash-check-post","dash-check-ai","dash-check-goals"])
  assert(html.includes('id="'+id+'"'),"Checklist de terça sem #"+id);

// Segurança: o navegador nunca chama a fila Muse nem guarda segredo.
assert(!/(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/.test(js),
 "Dashboard não pode fazer chamadas de rede do navegador");
assert(!js.includes("muse-queue"),"Dashboard não pode referenciar a fila muse-queue");
assert(!/MUSE_QUEUE_SECRET\s*=/.test(js)&&!js.includes("MUSE_QUEUE_SECRET"),
 "Dashboard não pode conter segredo");
assert(js.includes("proxiti-overview-updated"),"Dashboard sem consumo do evento de chamados");
assert(js.includes("PROXITI_OVERVIEW_SNAPSHOT"),"Dashboard sem leitura do resumo já carregado");
console.log("Dashboard: navegação, KPIs, chamados, clientes, funil, Instagram, metas e checklist verificados.");

assert(html.includes('id="dash-real-quotes"')&&html.includes("QUADRO A · BASE REAL"),
 "Dashboard deve derivar da base real");
assert(html.includes("Registro manual antigo (localStorage) — desatualizado"),
 "Manual deve estar rotulado desatualizado");
assert(html.includes('id="dash-manual-updated"'),"Manual deve exibir data da última edição");
assert(js.includes("proxiti_commercial_summary")&&js.includes("client_profiles"),
 "Quadro derivado deve ler comercial e clientes reais");
assert(js.includes("nunca exibidas como zero"),"Falha no quadro derivado não pode virar zero");
console.log("P0 dashboard: base real derivada, manual datado e falha sem zero verificados.");
/* Lote 5 técnico operação: campo ausente nunca vira R$ 0 no quadro real. */
assert(js.includes("campos ausentes na resposta, nenhum R$ 0 afirmado"),
 "Dashboard deve declarar campo ausente em vez de R$ 0");
assert(!js.includes('Number(summary.data.accepted_cents)||0'),
 "Dashboard não pode converter ausência em zero");
console.log("Lote 5 dashboard: sem duplicação de contadores/resposta e sem R$ 0 falso verificados.");
/* Lote A dashboard: sem zero falso em destaque e escopo de clientes. */
assert(js.includes('"sem lançamento manual"'),"Dashboard deve rotular ausência de lançamento manual");
assert(js.includes('"cadastro consolidado: "')&&js.includes('" · contas de cliente com acesso: "'),
 "Clientes do dashboard devem mostrar escopo cadastro × contas de cliente com acesso");
assert(js.includes('client.rpc("proxiti_customer_admin_directory")'),
 "Contas de cliente devem vir do mesmo diretório de Clientes, não hardcoded");
assert(!js.includes('"cadastro consolidado: 0'),"Escopo de clientes não pode ser hardcoded");
assert(html.includes('id="dash-tickets-unread-scope"'),"Escopo de não lidos ausente no Dashboard");
console.log("Lote A dashboard: sem lançamento manual, escopo clientes/não lidos verificados.");

// Lote C: mesmo escopo de Clientes (diretório de cliente, testes fora)
// e ponte não lidas x decisões.
assert(js.includes('rpc("proxiti_customer_admin_directory")'),
  "Dashboard deve contar contas de cliente pelo mesmo diretório de Clientes");
assert(!js.includes('from("profiles")'),
  "Dashboard não pode contar contas da Central como contas de cliente");
assert(js.includes("contas de cliente com acesso") && js.includes("mesmo escopo de Clientes"),
  "Escopo de clientes do Dashboard sem rótulo coerente");
assert(js.includes("Decisões aguardando aprovação são outra fila (Agentes)"),
  "Dashboard sem ponte não lidas x decisões");
assert(html.includes("Não lidas × decisões"), "Título Pendências contraditório permanece");
