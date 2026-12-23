import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Script, runInNewContext } from "node:vm";

const get = path => readFileSync(new URL("../"+path,import.meta.url),"utf8");
const html=get("index.html");
const scriptPaths=[
  "assets/app.js","assets/alerts.js","assets/operations.js","assets/academy.js","assets/academy-curriculum.js","assets/academy-learning.js","assets/layout.js",
  "assets/profile.js","assets/appearance.js","assets/overview-model.js","assets/overview.js","assets/ticket-workflow.js",
  "assets/ticket-extras.js","assets/ticket-workspace.js","assets/ticket-solutions.js","assets/ticket-diagnostics-core.js","assets/ticket-desk.js","assets/agenda.js","assets/technical-tools-core.js","assets/technical-tools.js","assets/dashboard.js"
];
for (const path of scriptPaths) new Script(get(path),{filename:path});
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
assert.equal(new Set(ids).size,ids.length,"IDs HTML duplicados");
for (const path of scriptPaths){
  const src=get(path);
  const refs=[...src.matchAll(/\bel\(["']([^"']+)["']\s*\)/g)].map(x=>x[1]);
  for(const id of refs)assert(ids.includes(id),path+": elemento #"+id+" não existe");
}
for(const id of ["ticket-workspace","ticket-list","ticket-detail","ticket-audit-list","browser-notifications","mfa-form","profile-mfa-start","overview-home","overview-focus-toggle","overview-kpi-unread","overview-recent-list"])
  assert(html.includes('id="'+id+'"')||id==="ticket-workspace"&&html.includes('class="ticket-workspace"'),id+" ausente");
assert(get("assets/operations.js").includes("proxiti_mark_ticket_read"));
assert(get("assets/app.js").includes("getAuthenticatorAssuranceLevel"));
assert(get("assets/profile.js").includes("challengeAndVerify"));
assert(get("supabase/ticket_receipts_and_audit_v6.sql").includes("ticket_audit"));
assert(get("supabase/admin_totp_authorization_v6.sql").includes("proxiti_mfa_ready"));
assert(get("supabase/functions/proxiti-support/index.ts").includes('assurance !== "aal2"'));
for (const match of html.matchAll(/<script[^>]+src="\.\/([^"]+)"[^>]*>/g))
  assert(existsSync(new URL("../"+match[1].split(/[?#]/,1)[0],import.meta.url)),"Script local ausente: "+match[1]);
for (const link of html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\.\/([^"]+)"[^>]*>/g))
  assert(existsSync(new URL("../"+link[1],import.meta.url)),"Estilo local ausente: "+link[1]);
for (const path of ["assets/proxiti-ui.css","assets/interface.css","assets/overview-comfort.css","assets/ticket-workflow.css","assets/operations-v8.css","assets/support-desk.svg","assets/overview-art.svg"])
  assert(existsSync(new URL("../"+path,import.meta.url)),path+" ausente");
assert(html.includes('id="theme-toggle-public"')&&html.includes('id="theme-toggle-panel"'),"Tema público/privado ausente");
assert(!html.includes('id="palette-select"'),"Paletas antigas ainda presentes na interface");
assert(html.includes('data-theme="light"'),"Tema claro inicial ausente");
assert(get("assets/appearance.js").includes('proxiti-theme-v3'),"Preferência de tema incompatível com o site");
assert(get("assets/layout.js").includes('sidebar.addEventListener("pointerenter"'),"Hover lateral ausente");
assert(get("assets/layout.js").includes('sidebar.addEventListener("pointerleave"'),"Recolhimento lateral ausente");
assert(get("assets/alerts.js").includes("get enabled(){return enabled();},setEnabled")&&
 !html.includes('id="toggle-alerts"'),"Som habilitado sem botão na topbar");
const interfaceCss=get("assets/interface.css");
assert(interfaceCss.includes('html[data-theme="light"]')&&interfaceCss.includes('html[data-theme="dark"]'),"Temas incompletos");
assert.equal((interfaceCss.match(/{/g)||[]).length,(interfaceCss.match(/}/g)||[]).length,"Chaves CSS desbalanceadas");
assert(get("assets/operations.js").includes("function publishOverview()"),"Resumo de chamados não é publicado");
assert(get("assets/overview.js").includes("proxiti-overview-updated"),"Painel inicial sem eventos operacionais");
for(const id of ["overview-reading-toggle","overview-reading-label","overview-guide-toggle","overview-guide","overview-guide-tickets"]){
 assert(html.includes('id="'+id+'"'),"Controle de conforto ausente: "+id);
}
assert(html.includes('aria-controls="overview-guide"'),"Guia sem vínculo acessível");
assert(html.includes('aria-pressed="false" title="Ampliar o texto da visão geral"'),"Leitura sem estado acessível");
const comfortCss=get("assets/overview-comfort.css");
assert(comfortCss.includes("overview-reading-mode"),"Leitura ampliada sem estilo");
assert(comfortCss.includes("overview-guide-grid"),"Guia contextual sem layout");
assert(comfortCss.includes("grid-template-columns:1fr"),"Guia sem adaptação móvel");
assert.equal((comfortCss.match(/{/g)||[]).length,(comfortCss.match(/}/g)||[]).length,"Chaves de conforto CSS desbalanceadas");
const overviewJs=get("assets/overview.js");
assert(overviewJs.includes("localStorage.setItem(readingKey(userId)"),"Preferência visual não é persistida por conta");
assert(overviewJs.includes('el("overview-guide-tickets").hidden=!canTickets'),"Orientação ignora permissões");
assert(overviewJs.includes('if(active)setGuide(false)'),"Modo de foco não recolhe o guia");

// Fluxo técnico V7: contratos estáticos. Testes funcionais de duas contas continuam obrigatórios.
for(const id of ["ticket-workflow","ticket-note-form","ticket-note-body","ticket-notes-list",
 "ticket-tasks-start","ticket-tasks-create","ticket-tasks-list","ticket-file-form",
 "ticket-file-input","ticket-files-list","ticket-report-form"]){
 assert(html.includes('id="'+id+'"'),"Fluxo técnico sem #"+id);
}
assert(html.includes('src="./assets/ticket-workflow.js?v=20260927-3"'),"Script técnico não carregado");
assert(html.includes('href="./assets/ticket-workflow.css?v=20260926-1"'),"Estilos técnicos não carregados");
const techCss=get("assets/ticket-workflow.css");
assert.equal((techCss.match(/{/g)||[]).length,(techCss.match(/}/g)||[]).length,"CSS técnico incompleto");
const techJs=get("assets/ticket-workflow.js");
for(const name of ["proxiti_add_ticket_note","proxiti_prepare_ticket_checklist","proxiti_update_ticket_task",
 "proxiti_attach_ticket_file","proxiti-ticket-selected"]){
 assert(techJs.includes(name),"Operação técnica ausente: "+name);
}
assert(techJs.includes('selected.status!=="closed"'),"Histórico encerrado permite edição técnica");
assert(techJs.includes('file.size>5242880'),"Anexos sem tamanho máximo");
assert(techJs.includes('document.createElement(tag)'),"Relatório sem criação segura de DOM");
const migration=get("supabase/ticket_workflow_v7.sql");
for(const rule of ["create or replace function public.proxiti_ticket_access",
 "create table if not exists public.ticket_internal_notes",
 "create table if not exists public.ticket_tasks",
 "create table if not exists public.ticket_attachments",
 "values('proxiti-ticket-files','proxiti-ticket-files',false",
 "revoke all on public.ticket_internal_notes from public,anon,authenticated",
 "revoke all on public.ticket_tasks from public,anon,authenticated",
 "revoke all on public.ticket_attachments from public,anon,authenticated"]){
 assert(migration.includes(rule),"Permissão ou estrutura ausente: "+rule);
}
assert(get("assets/operations.js").includes("const nextGeneration=state.accessGeneration+1"),
 "Reingresso não deve aceitar consultas da sessão anterior");
assert(get("assets/operations.js").includes("real.filter(hasAttention)")&&
 get("assets/overview-model.js").includes('ticket.status!=="closed"'),
 "Fila e visão geral devem excluir históricos encerrados das pendências");
assert(techCss.includes("@media(max-width:680px)"),"Ferramentas sem layout móvel");
for(const id of ["training-search","training-search-status","tools-search","tools-search-status"])
 assert(html.includes('id="'+id+'"'),"Pesquisa sem controle: "+id);
assert(get("assets/operations.js").includes("function filterOpsList("),"Busca local ausente");
assert(techCss.includes(".ops-list-item[hidden]"),"Busca não recolhe itens no CSS");
assert(get("assets/layout.js").includes('el("overview-home").hidden=!overview'),"Visão geral não é isolada");
console.log("PROXITI: JS, IDs, inbox, MFA, temas, sidebar e Visão geral verificados.");

for(const id of ["ops-agenda","reload-agenda","agenda-filter","agenda-list","agenda-count",
 "training-kind","training-body","training-category","training-category-filter","training-reference",
 "training-cancel","ticket-device-form","ticket-device-summary","ticket-appointment-form",
 "ticket-appointments-list","ticket-report-save","ticket-report-history","ticket-extras-feedback",
 "subnet-form","subnet-result","hash-form","hash-result"]){
 assert(html.includes('id="'+id+'"'),"Central V8 sem #"+id);
}
assert(html.includes('data-side-view="agenda"')&&html.includes('data-summary-view="agenda"'),
 "Agenda sem acesso na navegação");
assert(html.includes('src="./assets/technical-tools-core.js?v=1"'),"Core das ferramentas não carregado");
assert(html.includes('src="./assets/ticket-extras.js?v=20260927-3"'),"Integração de compromissos não carregada");
const cssV8=get("assets/operations-v8.css");
assert.equal((cssV8.match(/{/g)||[]).length,(cssV8.match(/}/g)||[]).length,
 "CSS V8 desbalanceado");
assert(cssV8.includes(".academy-body")&&cssV8.includes(".digital-toolkit"),
 "UniProxiti ou ferramentas sem estilo");
const v8=get("supabase/central_operations_v8.sql"),academy=get("supabase/academy_content_v8.sql");
for(const rule of ["ticket_appointments","ticket_devices","ticket_reports",
 "proxiti_schedule_appointment","proxiti_update_appointment","proxiti_save_ticket_device",
 "proxiti_save_ticket_report","for select to authenticated using(public.proxiti_ticket_access"]){
 assert(v8.includes(rule),"Schema V8 sem proteção "+rule);
}
assert.equal((academy.match(/insert into public.training_materials\(/g)||[]).length,10,
 "UniProxiti deve ter dez procedimentos completos");
assert(academy.includes("on conflict(content_key) where content_key is not null do nothing"),
 "Migração editorial precisa preservar edições existentes");
const ctx={window:{}};
runInNewContext(get("assets/technical-tools-core.js"),ctx);
const calculator=ctx.window.PROXITI_TOOL_CORE.subnet;
assert.equal(calculator("192.168.10.25",24).network,"192.168.10.0");
assert.equal(calculator("192.168.10.25",24).mask,"255.255.255.0");
assert.equal(calculator("192.168.10.25",24).hosts,254);
assert.equal(calculator("10.0.0.3",31).first,"10.0.0.2");
assert.equal(calculator("10.0.0.3",31).hosts,2);
assert.equal(calculator("10.0.0.3",32).hosts,1);
assert.equal(calculator("0.0.0.0",0).hosts,4294967294);
assert.throws(()=>calculator("300.0.0.1",24));
assert.throws(()=>calculator("10.0.0.1",33));
assert.throws(()=>calculator("001.0.0.1",24));
console.log("PROXITI V8: UniProxiti, agenda, dispositivos, relatórios e calculadora IPv4 testados.");

for(const id of ["overview-sync-state","overview-retry","overview-resume","overview-resume-action",
 "overview-data-note","overview-metric-unread-label","overview-metric-unread-description"]){
 assert(html.includes('id="'+id+'"'),"Visão geral sem #"+id);
}
assert(html.indexOf("assets/overview-model.js")<html.indexOf("assets/operations.js"),
 "Modelo de indicadores deve carregar antes da fila");
assert(get("assets/operations.js").includes("window.PROXITI_OVERVIEW_MODEL.summarize"),
 "Fila e painel não compartilham critério de contagem");
assert(get("assets/operations.js").includes("if(state.ticketsReady)publishOverview()"),
 "Indicadores não devem ser publicados antes da fila estar disponível");
assert(get("assets/overview.js").includes('setSync("loading")'),
 "Visão geral sem tentativa de sincronização");
assert(get("assets/overview.js").includes('status.dataset.phase="restricted"'),
 "Acesso restrito sem estado explícito");
const overviewContext={window:{}};
runInNewContext(get("assets/overview-model.js"),overviewContext);
const model=overviewContext.window.PROXITI_OVERVIEW_MODEL;
const tickets=[
 {id:"new",reference:1,subject:"Novo",status:"new",created_at:"2026-09-25T12:00:00Z"},
 {id:"progress",reference:2,subject:"Execução",status:"in_progress",created_at:"2026-09-25T11:00:00Z"},
 {id:"closed",reference:3,subject:"Histórico",status:"closed",created_at:"2026-09-25T10:00:00Z"},
 {id:"triage",reference:4,subject:"Triagem",status:"triage",created_at:"2026-09-25T09:00:00Z"}
];
const options={seen:id=>id!=="new",unread:id=>["new","progress","closed"].includes(id)?1:0,
 canReadMessages:true,messagesReady:true,activeId:"progress",at:1,sampleLimit:100};
const complete=model.summarize(tickets,options);
assert.equal(complete.unread,2,"Chamado novo com mensagem deve contar uma vez");
assert.equal(complete.active,3,"Chamado encerrado não é ativo");
assert.equal(complete.open,2);
assert.equal(complete.progress,1);
assert.equal(complete.recent.some(t=>t.status==="closed"),false);
assert.equal(complete.resume.id,"progress");
assert.equal(model.summarize(tickets,{...options,messagesReady:false}).unread,null,
 "Sem sincronização das mensagens não pode exibir falso zero");
assert.equal(model.summarize(tickets,{...options,readIssue:true}).unread,null);
assert.equal(model.summarize(tickets,{...options,canReadMessages:false}).unread,1,
 "Sem permissão para chat, só novos chamados devem contar");
assert.equal(model.attention(tickets[2],()=>false,()=>4,true,true),false,
 "Encerrados nunca são pendências acionáveis");
assert(existsSync(new URL("../docs/visao-geral-homologacao.md",import.meta.url)),
 "Documentação de homologação da Visão Geral ausente");
assert(get("README.md").includes("docs/visao-geral-homologacao.md"),
 "Roteiro de homologação não está disponível no README");
assert(get("assets/operations.js").includes('node.textContent=partial?"?"'),
 "Badge não distingue atualização parcial");
console.log("Visão geral: contagens, acesso, estado parcial e retomada testados.");


for(const id of ["ticket-sync-status","ticket-thread-status","ticket-thread-retry","ticket-status-help"]){
 assert(html.includes('id="'+id+'"'),"Chamados sem estado acessível #"+id);
}
const ticketSafety=get("supabase/ticket_safety_v9.sql");
assert(ticketSafety.includes("status=case when status='new' then 'triage' else status end"),
 "Assunção altera indevidamente o estado em andamento");
assert(ticketSafety.includes("if previous_status='closed' then")&&ticketSafety.includes("for update"),
 "Histórico encerrado pode ser reaberto ou alterado durante concorrência");
assert(ticketSafety.includes("revoke all on function public.proxiti_claim_ticket(uuid) from public,anon"),
 "Assumir chamado exposto ao público");
assert(ticketSafety.includes("revoke all on function public.proxiti_change_ticket_status(uuid,text) from public,anon"),
 "Mudança de situação exposta ao público");
assert(get("assets/operations.js").includes('order("created_at",{ascending:false}).order("id",{ascending:false}).limit(151)'),
 "Chat não carrega mensagens recentes com ordenação estável");
assert(html.includes('id="ticket-thread-older"')&&
 get("assets/operations.js").includes('async function loadEarlierMessages()'),
 "Conversa sem acesso ao histórico anterior");
assert(get("assets/operations.js").includes('threadSync("read-error")'),
 "Falha na confirmação de leitura não é comunicada");
assert(techJs.includes("verification=await query(db.from(\"ticket_attachments\")"),
 "Falha de upload pode apagar arquivo já registrado");
assert(techJs.includes("noteDrafts.clear()"),"Notas em rascunho sobrevivem ao logout");
assert(get("assets/ticket-extras.js").includes("const same=(rev,ticketId,client,uid)"),
 "Extras do chamado sem proteção contra leitura tardia");
assert(existsSync(new URL("../tests/tickets-functional.mjs",import.meta.url)),
 "Testes funcionais de chamados não existem");
console.log("Chamados: segurança, histórico, conversa e integridade técnica verificados.");

for(const id of ["agenda-sync-state","agenda-feedback","agenda-load-more","agenda-list","agenda-filter"]){
 assert(html.includes('id="'+id+'"'),"Agenda sem estado ou controle acessível: "+id);
}
assert(html.includes('src="./assets/agenda.js?v=20261222-4"'),"Módulo Agenda não carregado");
const agendaJs=get("assets/agenda.js"),agendaSql=get("supabase/agenda_integrity_v10.sql");
for(const rpc of ["proxiti_confirm_appointment","proxiti_update_appointment",
 "proxiti_reschedule_appointment"]){
 assert(agendaJs.includes(rpc),"Agenda sem operação "+rpc);
 assert(agendaSql.includes("public."+rpc),"RPC da Agenda não existe na migração: "+rpc);
}
assert(agendaSql.includes("confirmation_channel")&&agendaSql.includes("confirmed_at"),
 "Confirmação não armazena evidência de contato");
assert(agendaSql.includes("for update")&&
 agendaSql.includes("old_status in ('done','cancelled')"),
 "A transição da agenda não protege estados terminais ou concorrência");
assert(agendaSql.includes("status='planned',confirmed_at=null"),
 "Reagendamento não invalida confirmação anterior");
assert(agendaJs.includes(".range(offset,offset+PAGE_SIZE)"),
 "Agenda não possui paginação de histórico");
assert(agendaJs.includes("session()?.client===active.client"),
 "Agenda pode exibir resposta atrasada de outra sessão");
assert(agendaSql.includes("create table if not exists public.ticket_appointment_reschedules")&&
 agendaSql.includes("using(public.proxiti_ticket_access(ticket_id,false))")&&
 agendaSql.includes("btrim(p_reason)"),
 "Reagendamento não preserva motivo com acesso restrito");
assert(agendaJs.includes('from("ticket_appointment_reschedules")'),
 "Histórico privado de reagendamento não está acessível ao técnico autorizado");
assert(get("README.md").includes("docs/agenda-homologacao.md")&&
 existsSync(new URL("../docs/agenda-homologacao.md",import.meta.url)),
 "Roteiro operacional de Agenda não está publicado");
const agendaClosure=get("supabase/agenda_closure_guard_v11.sql");
assert(agendaClosure.includes("p_status in ('resolved','closed')")&&
 agendaClosure.includes("status in ('planned','confirmed')")&&
 agendaClosure.includes("for update"),"Chamado pode finalizar com compromissos pendentes");
assert(get("assets/operations.js").includes("Finalize ou cancele os compromissos pendentes na Agenda"),
 "Encerramento não orienta a concluir compromissos ativos");
assert(existsSync(new URL("../tests/agenda-functional.mjs",import.meta.url)),
 "Testes funcionais da Agenda não foram adicionados");
console.log("Agenda: migração, permissões, paginação e testes funcionais verificados.");

for(const id of ["training-sync-state","training-status-filter","training-reviewed",
 "training-editor-feedback","training-load-more","training-list"]){
 assert(html.includes('id="'+id+'"'),"UniProxiti sem estado ou controle #"+id);
}
assert(html.includes('src="./assets/academy.js?v=20261222-1"'),
 "Módulo editorial da UniProxiti não está carregado");
const academyCode=get("assets/academy.js"),academyDb=get("supabase/academy_integrity_v12.sql");
for(const rule of ["training_material_versions","training_search_gin_idx",
 "training_publication_review_check","proxiti_training_record_version",
 "revoke delete on public.training_materials from authenticated"]){
 assert(academyDb.includes(rule),"Migração da UniProxiti sem "+rule);
}
assert(academyDb.includes("m.storage_path=storage.objects.name and m.published"),
 "Arquivos de rascunhos estão acessíveis aos técnicos");
assert(academyCode.includes('.textSearch("search_index",f.q'),
 "Pesquisa não inclui conteúdo técnico no banco");
assert(academyCode.includes(".range(offset,offset+PAGE)"),
 "Biblioteca não pagina além dos materiais mais recentes");
assert(academyCode.includes('.eq("updated_at",original.updated_at)'),
 "Editor permite sobrescrever revisão concorrente");
assert(academyCode.includes('from("training_material_versions")'),
 "Histórico editorial não está acessível ao administrador");
assert(academyCode.includes("proxiti-academy-read-v2-"),
 "Indicação de consulta não distingue as versões do material");
assert(get("assets/operations.js").includes('proxiti-academy-refresh'),
 "Navegação não atualiza o módulo independente");
assert(existsSync(new URL("../tests/academy-functional.mjs",import.meta.url)),
 "UniProxiti sem testes funcionais de sessão simulada");
assert(existsSync(new URL("../docs/academia-homologacao.md",import.meta.url))&&
 get("README.md").includes("docs/academia-homologacao.md"),
 "UniProxiti sem roteiro editorial e de homologação");
console.log("UniProxiti: integridade, versões, acesso privado e pesquisa validados.");

const curriculumContext={window:{}};
runInNewContext(get("assets/academy-curriculum.js"),curriculumContext);
const curriculum=curriculumContext.window.PROXITI_ACADEMY_CURRICULUM;
assert.equal(curriculum.version,"2026-09-v1");
assert.equal(curriculum.tracks.length,8,"UniProxiti deve conter oito áreas reais da PROXITI");
assert.equal(curriculum.courses.length,16,"UniProxiti deve conter dezesseis aulas completas");
assert.equal(new Set(curriculum.courses.map(course=>course.id)).size,16);
for(const course of curriculum.courses){
 assert(course.objectives.length>=3&&course.sections.length>=3&&
  course.checklist.length>=4&&course.practice.context.length>30&&
  course.practice.response.length>30,"Aula incompleta: "+course.id);
 assert(curriculum.tracks.some(track=>track.id===course.track),"Trilha desconhecida: "+course.id);
 assert(course.image&&existsSync(new URL("../"+course.image,import.meta.url)), "Imagem específica ausente: "+course.id);
}
for(const track of curriculum.tracks)
 assert(existsSync(new URL("../"+track.image,import.meta.url)),
  "Ilustração original ausente: "+track.image);
const learningSql=get("supabase/academy_learning_v13.sql");
for(const required of ["academy_courses","academy_questions","academy_course_progress",
 "academy_quiz_attempts","academy_exam_attempts","academy_certificates",
 "proxiti_academy_questions","proxiti_academy_submit_quiz",
 "proxiti_academy_submit_exam","critical_ok","score>=75",
 "final_score>=80","0.60","0.40","verification_code"]){
 assert(learningSql.includes(required),"Avaliações da UniProxiti sem "+required);
}
assert(learningSql.includes("revoke all on public.academy_courses,public.academy_questions"),
 "Gabarito público por privilégio de tabela");
assert(learningSql.includes("revoke all on function public.proxiti_academy_submit_exam(jsonb) from public,anon"),
 "Emissão da prova está acessível a visitantes anônimos");
assert(html.includes('id="academy-track-list"')&&
 html.includes('id="academy-quiz-form"')&&
 html.includes('id="academy-exam-form"')&&
 html.includes('id="academy-certificate-print"'),"Fluxo de certificação incompleto");
assert(get("assets/academy-learning.js").includes('proxiti_academy_submit_exam')&&
 get("assets/academy-learning.js").includes('from("academy_certificates")'),
 "A nota ou o certificado não são obtidos do servidor");
assert(existsSync(new URL("../tests/academy-learning-functional.mjs",import.meta.url)),
 "UniProxiti sem testes do curso, avaliação e certificado");
console.log("UniProxiti V13: 16 aulas, 8 imagens, progresso privado e certificado verificados.");

/* EXPANSÃO DA CENTRAL: contratos de navegação, acervo e banners contextuais. */
for(const view of ["library","equipment","clients","reports","users","settings"]){
 assert(html.includes('data-side-view="'+view+'"'),"Seção ausente na sidebar: "+view);
 assert(html.includes('data-ops-view="'+view+'"'),"Roteamento ausente: "+view);
 assert(html.includes('id="ops-'+view+'"'),"Página real ausente: "+view);
}
for(const id of ["tickets","staff","content","agenda","tools","library","equipment","clients","reports","users","settings","profile"]){
 const match=html.match(new RegExp('central-hero-'+id+'[\\s\\S]*?<img src="([^"]+)"'));
 assert(match,"Banner contextual ausente: "+id);
 const src=match[1].startsWith("./")?match[1].slice(2).split("?")[0]:match[1].split("?")[0];
 assert(existsSync(new URL("../"+src,import.meta.url)),"Imagem do banner não encontrada: "+id);
}
const libraryBegin=html.indexOf('id="ops-library"'),libraryEnd=html.indexOf('id="ops-tools"',libraryBegin);
assert(libraryBegin>html.indexOf('id="ops-training"')&&
 html.indexOf('id="training-list"')>libraryBegin&&html.indexOf('id="training-list"')<libraryEnd,
 "A Biblioteca Técnica ainda aparece dentro da UniProxiti");
const equipmentBegin=html.indexOf('id="ops-equipment"'),equipmentEnd=html.indexOf('id="ops-clients"',equipmentBegin);
assert(equipmentBegin>libraryEnd&&html.indexOf('id="tools-list"')>equipmentBegin&&
 html.indexOf('id="tools-list"')<equipmentEnd,"Inventário não foi separado de Ferramentas");
assert(html.indexOf('id="ticket-search"')<html.indexOf('id="ticket-metric-open"'),
 "Pesquisa de Chamados não está no topo");
assert(!html.includes('id="toggle-alerts"')&&
 get("assets/alerts.js").includes("get enabled(){return enabled();},setEnabled"),
 "Som de chamado deve ficar ligado sem botão");
assert(html.includes('class="overview-view-controls" hidden aria-hidden="true"'),
 "Controles Focar/Leitura/Ajuda continuam na Visão Geral");
assert(get("assets/central-expansion.css").includes('.notification-trigger[hidden]{display:none!important}'),
 "Ocultação do sino sem permissão não é preservada");
console.log("Expansão: seis páginas, banners, Biblioteca separada, busca superior e alertas validados.");

/* Refinamento 2026-09: navegação, fotografia, pesquisa, menu e autonomia do usuário. */
for(const piece of [
 'id="central-global-search"','id="central-global-search-input"',
 'id="central-global-search-results"','id="central-account-menu"',
 'id="account-menu-profile"','id="account-menu-sound"',
 'id="account-menu-logout"','<small>Técnico</small>',
 'id="overview-heading">Início','id="academy-learning-heading">UNI',
 '>Ir para a PROXITI</span>','uniproxiti-stat-icon'
])assert(html.includes(piece),"Refinamento incompleto: "+piece);
assert(!html.includes('data-side-view="content"')&&!html.includes('data-ops-view="content"'),
 "Conteúdo do Site permanece na navegação");
assert(html.includes('src="./assets/operations.js?v=20261222-6"'),
 "Navegação sem versão atualizada");
assert(get("assets/operations.js").includes("content:false"),
 "Área de conteúdo antiga não foi desativada na interface");
for(const id of ["tickets","staff","agenda","tools","library","equipment","clients","reports","users","settings","profile"]){
 const match=html.match(new RegExp('central-hero-'+id+'[\\s\\S]*?<img src="([^"]+)"'));
 assert(match&&match[1].endsWith(".webp"),"Banner sem fotografia: "+id);
}
for(const path of ["assets/central-refinement.css","assets/central-refinement.js"]){
 assert(existsSync(new URL("../"+path,import.meta.url)),"Asset novo ausente: "+path);
}
const refinementJs=get("assets/central-refinement.js");
new Script(refinementJs,{filename:"assets/central-refinement.js"});
assert(refinementJs.includes('window.PROXITI_OPEN_VIEW?.(item.view)')&&
 refinementJs.includes('event.key==="ArrowDown"')&&
 refinementJs.includes('id("logout")?.click()'),"Busca ou menu sem ações funcionais");
assert(get("assets/alerts.js").includes("if(!enabled())return;")&&
 get("assets/alerts.js").includes("proxiti-alert-sound-v2-"),
 "Preferência sonora não é respeitada por conta");
const refinementCss=get("assets/central-refinement.css");
assert.equal((refinementCss.match(/{/g)||[]).length,(refinementCss.match(/}/g)||[]).length,
 "CSS de refinamento com chaves desbalanceadas");
assert(refinementCss.includes('min-height:244px')&&
 refinementCss.includes('margin:0 -24px 20px'),
 "Banners não compartilham escala e encaixe");
console.log("Refinamento: navegação, busca, menu, fotografias e som validado estaticamente.");

/* V10 · Contratos do novo workspace de Chamados */
for(const id of [
 "ticket-chat-column","ticket-desk-shortcuts","ticket-list-pane","ticket-queue-toggle","ticket-go-chat",
 "ticket-diagnostic","ticket-diagnostic-symptoms","ticket-diagnostic-platform",
 "ticket-diagnostic-impact","ticket-diagnostic-run","ticket-diagnostic-results",
 "ticket-diagnostic-message","ticket-diagnostic-to-note","ticket-diagnostic-to-reply",
 "ticket-diagnostic-to-steps","ticket-preflight","ticket-preflight-progress"
])assert(ids.includes(id),"Chamados: ID novo ausente: "+id);
assert(html.includes('src="./assets/ticket-desk.js?v=20260927-3"')&&
 html.includes('src="./assets/ticket-diagnostics-core.js?v=20260927-3"')&&
 html.includes('src="./assets/muse-triage.js?v=20261206-3"')&&
 html.includes('href="./assets/ticket-desk.css?v=20261222-1"'),
 "Assets da mesa técnica não estão carregados");
const desk=get("assets/ticket-desk.js"),diagnostics=get("assets/ticket-diagnostics-core.js"),
 solutions=get("assets/ticket-solutions.js");
assert(html.includes('src="./assets/ticket-solutions.js?v=20260927-3"')&&
 html.indexOf("ticket-solutions.js")<html.indexOf("ticket-diagnostics-core.js"),
 "Planos devem carregar antes do motor de diagnóstico");
assert(solutions.includes("bitlocker:plan")&&solutions.includes("firmware:plan")&&
 !/(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/.test(solutions),
 "Planos não possuem cobertura de recuperação ou fazem chamadas externas");
assert(desk.includes('proxiti-ticket-selected')&&desk.includes('proxiti-session-ended')&&
 desk.includes('canNote()')&&desk.includes('canReply()'),
 "Diagnóstico não acompanha seleção, logout ou permissões");
assert(!/(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/.test(diagnostics),
 "Base de diagnóstico não pode enviar sintomas externamente");
assert(!desk.includes('ticket-note-form").submit(')&&
 !desk.includes('staff-reply-form").submit('),
 "Diagnóstico não pode enviar mensagens ou notas automaticamente");
const deskCss=get("assets/ticket-desk.css");
assert.equal((deskCss.match(/{/g)||[]).length,(deskCss.match(/}/g)||[]).length,
 "CSS da mesa técnica está desbalanceado");
assert(deskCss.includes("ticket-service-layout")&&deskCss.includes("max-width:420px")&&deskCss.includes("ticket-solution-current"),
 "Layout do chat não possui adaptação para mobile");
const opsGuide=get("docs/implantacao-operacional.md");
const notifier=get("supabase/functions/proxiti-support/index.ts");
assert(opsGuide.includes("domínio de envio do Resend está verificado e habilitado")&&
 opsGuide.includes("13 mensagens operacionais com status")&&
 opsGuide.includes("A Central completamente fechada não recebe notificações locais.")&&
 opsGuide.includes("não equivale automaticamente a e-mail entregue")&&
 notifier.includes("async function notifyAdministrators(")&&
 notifier.includes('if (!apiKey) return;')&&
 notifier.includes('"customer_reply"')&&
 notifier.includes('"quote_decision"'),
 "Documento de avisos deve refletir a Edge Function e distinguir e-mail entregue de notificação local");
/* Fase 2 · Triagem Muse no servidor + fila muse-queue */
const edge=get("supabase/functions/proxiti-support/index.ts");
const museMigration=get("supabase/muse_triage_v1.sql");
const museServer=get("supabase/functions/proxiti-support/muse-triage.ts");
const musePanel=get("assets/muse-triage.js");
const ops=get("assets/operations.js");
assert(edge.includes('action === "muse-queue"')&&
 edge.includes('Deno.env.get("MUSE_QUEUE_SECRET")')&&
 edge.includes('x-muse-secret')&&
 edge.includes("triageText(subject, description)")&&
 edge.includes('"muse_critical"')&&
 !/MUSE_QUEUE_SECRET\s*=\s*["'][^"']+["']/.test(edge),
 "Fila muse-queue ausente, sem segredo de ambiente ou com segredo literal");
assert(museMigration.includes("muse_draft")&&museMigration.includes("muse_urgency")&&
 museMigration.includes("muse_escalate"),
 "Migração da triagem Muse incompleta");
assert(museServer.includes("Triagem do Assistente PROXITI · rascunho, não confirmado.")&&
 musePanel.includes("Triagem gravada na criação do chamado")&&
 musePanel.includes("1.2-auto"),
 "Triagem do servidor e do painel divergentes");
assert(ops.includes("muse_urgency,muse_type,muse_escalate,muse_triaged_at,muse_summary,muse_draft")&&
 ops.includes("customer_type")&&ops.includes("Usuário doméstico"),
 "Fila do painel não expõe triagem Muse nem tipo de cliente");
assert(!/proxiti_staff_reply/.test(edge.split("muse-queue")[1]||""),
 "muse-queue não pode enviar resposta de equipe");
/* Auto-resposta de simples (autorizado 2026-12-06 20:32 -03): só no
   `create`, só para casos rotineiros, nunca pela fila muse-queue. */
const museAutoMigration=get("supabase/muse_auto_reply_v1.sql");
assert(museServer.includes("autoReplyFor")&&museServer.includes("1.2-auto")&&
 edge.includes('sender_kind: "muse"')&&edge.includes("muse_auto_replied_at")&&
 museAutoMigration.includes("sender_kind in ('customer', 'staff', 'muse')")&&
 museAutoMigration.includes("'muse_replied'")&&
 ["note_added","checklist_created","checklist_updated","attachment_added","appointment_created","appointment_updated","appointment_rescheduled","device_updated","report_saved"].every((a)=>museAutoMigration.includes("'"+a+"'")),
 "Auto-resposta de simples incompleta (servidor, Edge Function ou migração)");
assert(ops.includes("Assistente PROXITI — resposta automática"),
 "Painel não rotula a resposta automática da Muse");
console.log("PASS: mesa técnica, direitos, segurança e IDs preservados.");

// P0 22/12: testes ocultos com filtro, prioridade/idade, zero falso fora.
const opsJs=get("assets/operations.js");
assert(html.includes('id="ticket-show-tests"'),"Filtro visível de testes ausente");
assert(opsJs.includes("showTestTickets:false"),"Testes devem nascer ocultos");
assert(opsJs.includes("Mini-mapa vencido (prazo de 2 dias úteis)"),"Prioridade por prazo ausente");
assert(opsJs.includes("Parado há mais de 48h"),"Prioridade por parado >48h ausente");
assert(opsJs.includes("ticketAgeLabel"),"Idade do chamado ausente");
assert(html.includes('id="ticket-metric-open">—<'),"Métrica inicial não pode ser zero falso");
assert(html.includes('id="clients-v16-count">carregando…<'),"Clientes não pode nascer 0");
assert(get("assets/clients-v16.js").includes("não verificado"),"Clientes sem estado não-verificado");
assert(get("assets/agenda.js").includes("ticket_appointments")&&
 get("assets/agenda.js").includes('event.detail?.view==="agenda"'),
 "Agenda deve rotular fonte e reler ao abrir");
assert(get("assets/commercial-v15.js").includes("Próxima ação:")&&
 get("assets/commercial-v15.js").includes("Sem próxima ação definida"),
 "Comercial sem próxima ação derivada/declarada");
console.log("P0 central: testes ocultos/filtro, prioridade, idade, clientes/agenda/comercial sem zero falso verificados.");

/* Lote 5 técnico operação (22/12): fila, badges, assumir, agenda, clientes, comercial. */
{
  const ops = get("assets/operations.js"), agenda = get("assets/agenda.js"),
    clients = get("assets/clients-v16.js"), commercial = get("assets/commercial-v15.js"),
    layout = get("assets/layout.js");
  assert(ops.includes("sortTicketQueue(rows)"), "Fila deve ordenar por risco/idade");
  assert(ops.includes("SLA do mini-mapa até") && ops.includes("SLA do mini-mapa vencido em"),
    "Fila deve mostrar a data do SLA");
  assert(ops.includes("if(isTestTicket(t)&&!state.showTestTickets)return false;"),
    "Busca não pode revelar teste oculto");
  assert(ops.includes('t.status==="closed"||isTestTicket(t)'),
    "Badge/notificações não podem contar teste oculto");
  assert(layout.includes('badge.hidden?"":badge.textContent.trim()'),
    "Badge lateral deve espelhar o oculto, nunca mostrar 0");
  assert(ops.includes("assumido e registrado no servidor") &&
    ops.includes("a fila não recarregou nesta leitura"),
    "Assumir deve declarar estado/dono e tratar recarga falha");
  assert(agenda.includes("sem sincronização externa") && agenda.includes("horários no fuso deste dispositivo"),
    "Agenda deve declarar fuso e ausência de sincronização externa");
  assert(clients.includes("state.loaded") && clients.includes("Aguardando cliente") &&
    !clients.includes("Number(v||0)/100"),
    "Clientes: sem zero falso na carga, sem R$ 0 por ausência, status pt-BR");
  assert(commercial.includes("renderContactQueue") && commercial.includes("moneyOrDash") &&
    html.includes('id="commercial-contact-queue"'),
    "Comercial: próxima ação por contato e proposta sem R$ 0 falso");
  console.log("Lote 5 técnico operação: fila/SLA/busca, badges, assumir, agenda, clientes e comercial verificados.");
}
/* Lote A: testes fora da verdade, primeira tela honesta, contagem coerente. */
{
  const overviewModel=get("assets/overview-model.js"),overview=get("assets/overview.js"),
    operations=get("assets/operations.js"),commercial=get("assets/commercial-v15.js"),
    agenda=get("assets/agenda.js"),clients=get("assets/clients-v16.js");
  for(const [name,src] of [["overview-model",overviewModel],["operations",operations],
      ["commercial",commercial],["agenda",agenda],["clients",clients]])
    assert(src.includes("\\btestes?\\b")&&src.includes("customer_name"),
      name+": teste marcado em assunto ou nome deve ficar fora da verdade");
  assert(!overview.includes("Sua operação está organizada"),
    "Primeira tela nunca pode dizer organizada (SLA vencido inclusive)");
  assert(overviewModel.includes("nextStep")&&overviewModel.includes("overdue")&&
    overview.includes("Há SLA vencido"),"Próximo passo único/SLA vencido ausente no Início");
  assert(overview.includes("Dono do próximo passo")&&overview.includes("Prazo:"),
    "Próximo passo sem dono/prazo nomeados");
  assert(overviewModel.includes("unreadActive")&&overviewModel.includes("unreadResolved"),
    "Escopo de não lidos (ativos × resolvidos) ausente");
  assert(operations.includes("realRows")&&operations.includes("fora da contagem real"),
    "Contagem da fila deve ser coerente com testes visíveis (nunca 14 de 11)");
  assert(operations.includes("Testes visíveis — ocultar")&&
    operations.includes("Testes VISÍVEIS nesta lista"),
    "Rótulo deve dizer testes visíveis quando estão visíveis");
  assert(commercial.includes("testQuoteCount")&&commercial.includes("fora das ações/contatos"),
    "Proposta de chamado de teste fora das ações comerciais");
  assert(agenda.includes("compromisso(s) de teste fora da agenda acionável"),
    "Agendamento de teste fora da agenda acionável");
  // Modelo puro executado: teste fora, SLA vencido vira próximo passo.
  const sandbox={window:{}};new Script(overviewModel).runInNewContext(sandbox);
  const model=sandbox.window.PROXITI_OVERVIEW_MODEL;
  const now=Date.parse("2026-12-22T13:00:00Z");
  const summary=model.summarize([
    {id:"t1",reference:12,subject:"Teste Muse",customer_name:"TESTE — IGNORAR",status:"new",created_at:"2026-12-01T12:00:00Z"},
    {id:"t2",reference:4,subject:"teste",customer_name:"Alguém",status:"triage",created_at:"2026-12-01T12:00:00Z"},
    {id:"r1",reference:20,subject:"Computador não liga",customer_name:"Cliente Real",status:"new",created_at:"2026-12-15T12:00:00Z",assigned_to:null},
    {id:"r2",reference:21,subject:"Rede lenta",customer_name:"Outra Cliente",status:"resolved",created_at:"2026-12-20T12:00:00Z"}
  ],{seen:()=>true,unread:id=>id==="r2"?2:0,canReadMessages:true,messagesReady:true,at:now});
  assert.equal(summary.testCount,2,"Testes devem ser contados à parte");
  assert.equal(summary.active,1,"Teste não pode entrar nos ativos");
  assert.equal(summary.overdue,1,"SLA vencido real deve ser contado");
  assert.equal(summary.nextStep.reference,20,"Próximo passo deve ser o real mais crítico");
  assert.match(summary.nextStep.owner,/sem responsável registrado/,"Dono ausente deve ser declarado");
  assert.match(summary.nextStep.riskLabel,/SLA do mini-mapa vencido/,"Prazo/SLA do próximo passo ausente");
  assert.equal(summary.unreadActive,0);assert.equal(summary.unreadResolved,1);
  assert(!summary.recent.some(t=>t.reference===12||t.reference===4),
    "Teste vazou para Para acompanhar agora");
  console.log("Lote A: testes fora, próximo passo com dono/prazo, contagem coerente verificados.");
}

// Lote D (auditoria 22/12 itens 5-6): ocultar testes fecha detalhe,
// escopo visível, encerrado sem "aberto há", agenda histórica.
const loteDOps=get("assets/operations.js"),loteDAgenda=get("assets/agenda.js");
assert(loteDOps.includes("closeTicketDetail")&&loteDOps.includes("isTestTicket(state.active)"),
 "Ocultar testes deve fechar/limpar detalhe de teste aberto");
assert(loteDOps.includes("ações desabilitadas")&&loteDOps.includes("const manage=!closed&&!isTest"),
 "Detalhe de teste deve desabilitar ações");
assert(html.includes('id="ticket-unread-scope"')&&loteDOps.includes('el("ticket-unread-scope")'),
 "Escopo de não lidos deve ser visível, não só tooltip");
assert(loteDOps.includes('"encerrado"')&&loteDOps.includes("aberto em "),
 "Encerrado não pode exibir aberto há X dias");
assert(loteDOps.includes("chamados reais acessíveis"),
 "Título de acessíveis deve separar reais de testes");
assert(loteDAgenda.includes("vencido, sem desfecho registrado"),
 "Compromisso passado confirmado/planejado sem selo de vencido");
assert(loteDAgenda.includes("Cliente: "),"Agenda sem nome do cliente");
assert(loteDAgenda.includes("confirmação e reagendamento de horário passado estão desabilitados"),
 "Ações de compromisso passado sem tratamento seguro");
assert(html.includes('value="history"')&&loteDAgenda.includes('currentFilter==="history"'),
 "Agenda sem filtro separando histórico de futuros");

// Lote E (auditoria 22/12 itens 7-9).
const loteEAcademy=get("assets/academy.js"),loteECss=get("assets/central-refinement.css"),
 loteELayout=get("assets/layout.js"),loteECommercial=get("assets/commercial-v15.js");
assert(!loteEAcademy.includes('"is")+" carregado"')&&loteEAcademy.includes("materiais carregados"),
 "materialis: plural errado na Biblioteca");
assert(loteEAcademy.includes("numOf")&&loteEAcademy.includes("Ordem numerica"),
 "Biblioteca sem ordem numerica por categoria");
assert(!html.includes("UniProxiti"),"Grafia UNIPROXITI inconsistente no HTML");
assert(!html.includes(">Following<")&&!html.includes("Checklist de terça"),
 "Ingles vazando para pt-BR no Dashboard");
assert(html.includes("Calculadora IPv4/CIDR, SHA-256"),
 "Card Ferramentas nao descreve Ferramentas");
assert(loteECommercial.includes("quoteIds")&&loteECommercial.includes("customer_email"),
 "Contato comercial duplicado infla contagem/propostas");
assert(loteECommercial.includes('expired&&["accepted","declined"]'),
 "Proposta vencida com aceite/recusa habilitados");
assert(loteELayout.includes("document.body.dataset.view")&&
 loteECss.includes(':not([data-view="overview"])'),
 "Saudacao/busca global repetindo em toda area");
assert(loteECss.includes("word-break:normal")&&loteECss.includes("overflow-x:auto"),
 "Largura estreita com quebra de palavra/aba cortada");
assert((html.match(/details class="form-collapse"/g)||[]).length>=10,
 "Formularios de leitura nao recolhidos por padrao");
assert(html.includes('class="danger-zone"')&&html.includes("Zona de risco"),
 "Zona de risco nao separada de Salvar/Excluir");
assert(html.includes("dashboard-aux-collapse"),
 "Dashboard leitura com campos editaveis na frente");

// Repaginação por setores no Início e navegação direta ao setor.
for (const token of ["overview-sectors", "data-sector-open=\"marketing\"",
  "data-sector-open=\"financeiro\"", "interruptor de tomada manual"])
  assert(html.includes(token), "Início por setores sem " + token);
const layoutJs = readFileSync(new URL("../assets/layout.js", import.meta.url), "utf8");
assert(layoutJs.includes("PROXITI_OPEN_SECTOR"), "Navegação direta ao setor ausente");
console.log("Lote H setores: mapa no Início e navegação ao setor verificados.");
