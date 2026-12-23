import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Script, createContext } from "node:vm";

const get = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const html = get("index.html");
const modelJs = get("assets/agents-model.js");
const js = get("assets/agents.js");
const css = get("assets/agents.css");
const operations = get("assets/operations.js");
const sql = get("supabase/agents_control_v1.sql");

// Sintaxe, carregamento e CSS equilibrado com layout móvel.
new Script(modelJs, { filename: "assets/agents-model.js" });
new Script(js, { filename: "assets/agents.js" });
assert(html.includes('src="./assets/agents-model.js?v=20261223-1"'), "Modelo de agentes não carregado");
assert(html.includes('src="./assets/agents.js?v=20261223-2"'), "Sala de agentes não carregada");
assert(html.includes('href="./assets/agents.css?v=20261223-2"'), "Estilos de agentes não carregados");
for (const path of ["assets/agents-model.js", "assets/agents.js", "assets/agents.css"])
  assert(existsSync(new URL("../" + path, import.meta.url)), path + " ausente");
assert.equal((css.match(/{/g) || []).length, (css.match(/}/g) || []).length, "CSS de agentes desbalanceado");
assert(css.includes("@media(max-width:680px)"), "Sala de agentes sem layout móvel");

// Navegação admin-only, sem permissão nova: sidebar, aba, vista e allowed.
assert(html.includes('data-side-view="agents"'), "Agentes sem acesso na sidebar");
assert(html.includes('data-ops-view="agents" data-admin-only'), "Aba Agentes sem trava admin-only");
assert(html.includes('id="ops-agents" class="ops-view px-panel" hidden data-admin-only'),
  "Vista de agentes deve nascer oculta e admin-only");
assert(html.indexOf('data-side-view="agents"') > html.indexOf('data-side-view="dashboard"'),
  "Agentes deve vir após Dashboard na sidebar");
assert(operations.includes("agents:isAdmin()"), "Agentes sem allowed admin-only em operations.js");
assert(operations.includes('agents:["Agentes"'), "Título de Agentes ausente em showView()");
assert(operations.includes('"settings","tools","agents"'), "Agentes fora da lista de vistas");
assert(js.includes('profile?.role === "administrator"'), "Sala não confere administrador antes de ler");

// IDs referenciados existem e não há duplicados.
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(x => x[1]);
assert.equal(new Set(ids).size, ids.length, "IDs HTML duplicados");
for (const id of [...js.matchAll(/\bel\(["']([^"']+)["']\s*\)/g)].map(x => x[1]))
  assert(ids.includes(id), "assets/agents.js: elemento #" + id + " não existe");

// Sem interruptor falso, sem Quadro A como verdade, sem segredo nem rede solta.
const view = html.slice(html.indexOf('id="ops-agents"'), html.indexOf('id="ops-users"'));
assert(view.includes("tomada manual local") && view.includes("sem fingir gravação no servidor"), "Sala deve declarar pausa local sem fingir servidor");
assert(view.includes('id="agents-decisions"') && view.includes('id="agents-control"') &&
  view.includes('id="agents-history"'), "Fila, controle e histórico ausentes na sala");
assert(view.includes("Nada externo é enviado sem a sua aprovação em cada item"),
  "Sala deve declarar aprovação item a item");
assert(js.includes("manualPauseFor") && js.includes("Não foi gravado no servidor"),
  "Interruptor sem tabela só pode pausar localmente e declarando o limite");
assert(js.includes("backendStateText"), "Motivo do controle/fila/histórico deve vir do estado honesto");
assert(modelJs.includes("pacote SQL de agentes ainda não aplicado"),
  "Histórico/fila sem tabela deve declarar pacote não aplicado");
assert(modelJs.includes("401/403"), "401 deve ter estado e instrução próprios");
assert(js.includes('rpc("proxiti_agent_decide"') && js.includes('rpc("proxiti_agent_set_enabled"'),
  "Decidir e controlar devem gravar via RPC");
assert(!/from\("agent_(settings|decisions|activity)"\)\s*\.(insert|update|delete|upsert)/.test(js),
  "Cliente não pode escrever direto nas tabelas de agente");
assert(js.includes("nada é enviado") || js.includes("Nada foi enviado"),
  "Aprovar deve declarar que nada é enviado automaticamente");
assert(js.includes("proxiti-sector-manual-") && !modelJs.includes("localStorage") &&
  (js.match(/localStorage/g) || []).length === 2,
  "localStorage só pode guardar a tomada manual local declarada, nunca métrica/atividade");
assert(!/(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/.test(js), "Sala não pode fazer rede fora do Supabase");
assert(!js.includes("MUSE_QUEUE_SECRET") && !modelJs.includes("MUSE_QUEUE_SECRET"),
  "Sala não pode conter segredo");
assert(!/contabilidade|contábil/i.test(view + js + modelJs), "Contabilidade saiu do plano");
assert(html.includes("não é dado vivo nem fonte da sala de agentes"),
  "Quadro A deve estar marcado como manual, não dado vivo");
assert(html.includes("não são dado vivo; estado atual não verificado"),
  "Números do Instagram devem estar marcados como manuais, não dado vivo");

// Modelo puro: 8 departamentos, 23 agentes designados, estados honestos.
const sandbox = { window: {}, module: { exports: {} }, console };
createContext(sandbox);
new Script(modelJs).runInContext(sandbox);
const { derive } = sandbox.module.exports;
const now = Date.parse("2026-12-22T12:00:00-03:00");
const empty = derive({
  now, tickets: [], quotes: [], summary: { accepted_cents: 0, received_cents: 0 },
  appointments: [], reports: [], tasks: [],
  declaredPayments: { count: 0, latestAt: null }, evidence: { count: 0, latestAt: null }
});
assert.equal(empty.departments.length, 8, "Devem ser 8 departamentos");
assert.equal(empty.departments.map(d => d.agents.length).join(","), "3,3,3,3,3,4,2,1",
  "Agentes designados por departamento divergem da especificação");
assert.equal(empty.departments.map(d => d.title).join("|"), [
  "Atendimento e Triagem", "Entrega e Relatórios", "Comercial e Prospecção",
  "Marketing — site + Instagram @proxi_ti", "Financeiro",
  "Operações e Vigilância", "Qualidade e Honestidade", "Piloto WhatsApp"
].join("|"));
const byKey = Object.fromEntries(empty.departments.flatMap(d => d.agents).map(a => [a.key, a]));
assert.equal(byKey.triador.state, "ready");
assert.match(byKey.triador.pending, /Sem demanda/);
assert.equal(byKey.respondedor.state, "blocked");
assert.match(byKey.respondedor.note, /lote 5/);
// Lote 5: prova real de auto-resposta muda o estado; sem prova, bloqueado.
const proven = derive({ now, tickets: [], quotes: [],
  autoReplies: { count: 1, latestAt: new Date(now).toISOString() } });
const provenByKey = Object.fromEntries(proven.departments.flatMap(d => d.agents).map(a => [a.key, a]));
assert.equal(provenByKey.respondedor.state, "ready");
assert.match(provenByKey.respondedor.pending, /auto-resposta registrada/);
assert.notEqual(byKey["analista-evidencias"].state, "blocked", "bucket aplicado: analista nao pode seguir bloqueado");
assert.match(byKey["analista-evidencias"].note, /ticket-evidence/);
assert.equal(byKey.notificador.state, "blocked");
assert.match(byKey.notificador.note, /provedor de e-mail/);
assert.equal(byKey["produtor-instagram"].state, "unverified");
assert.match(byKey["produtor-instagram"].pending, /não verificado/);
assert(!/\d+ (posts|seguidores)/.test(byKey["produtor-instagram"].pending),
  "Instagram não pode exibir posts/seguidores como dado vivo");
assert.equal(byKey["piloto-whatsapp"].state, "offline");
assert.match(byKey["piloto-whatsapp"].pending, /sem preço, sem prazo e sem venda/);
assert.equal(byKey["preparador-proposta"].does.includes("R$ 149"), true);
assert(empty.summaryLines.length <= 5, "Resumo do dia deve ter no máximo 5 linhas");
assert.match(empty.summaryLines[0].text, /Sem demanda/);
for (const agent of Object.values(byKey)) {
  assert(agent.lock.startsWith("Trava:"), "Agente sem trava declarada: " + agent.key);
  assert(agent.lastActivity.startsWith("Última atividade:"), "Agente sem última atividade: " + agent.key);
}

// Fonte ausente vira "não verificado", nunca zero inventado.
const missing = derive({ now });
const missingByKey = Object.fromEntries(missing.departments.flatMap(d => d.agents).map(a => [a.key, a]));
assert.equal(missingByKey.triador.state, "unverified");
assert.equal(missingByKey["vigia-followup"].state, "unverified");
assert.equal(missingByKey["controlador-recebiveis"].state, "unverified");
assert.match(missing.summaryLines[0].text, /não verificados/);

// Demanda real derivável acende "trabalhando" com pendência contável,
// sem vazar nome/assunto de cliente para a sala.
const busy = derive({
  now,
  tickets: [
    { id: "1", reference: 1, subject: "Cliente Secreto LTDA", status: "new",
      created_at: "2026-12-22T09:00:00-03:00", updated_at: "2026-12-22T09:00:00-03:00",
      muse_escalate: true, muse_triaged_at: "2026-12-22T09:05:00-03:00", muse_draft: "rascunho" },
    { id: "2", reference: 2, subject: "Outro assunto", status: "in_progress",
      created_at: "2026-12-18T09:00:00-03:00", updated_at: "2026-12-18T10:00:00-03:00",
      muse_escalate: false, muse_triaged_at: "2026-12-18T09:05:00-03:00", muse_draft: "" },
    { id: "3", reference: 3, subject: "TESTE interno", status: "waiting_customer",
      created_at: "2026-12-20T09:00:00-03:00", updated_at: "2026-12-20T09:00:00-03:00",
      muse_escalate: false, muse_triaged_at: null, muse_draft: "" }
  ],
  quotes: [
    { id: "q1", reference: 1, status: "issued", valid_until: "2026-12-20", created_at: "2026-12-15T09:00:00-03:00" },
    { id: "q2", reference: 2, status: "draft", valid_until: "2026-12-29", created_at: "2026-12-21T09:00:00-03:00" }
  ],
  summary: { accepted_cents: 14900, received_cents: 7450 },
  appointments: [{ id: "a1", status: "planned", starts_at: "2026-12-21T09:00:00-03:00" }],
  reports: [{ id: "r1", finalized: true, created_at: "2026-12-21T15:00:00-03:00" }],
  tasks: [{ id: "t1", state: "pending", updated_at: "2026-12-21T15:00:00-03:00" }],
  declaredPayments: { count: 1, latestAt: "2026-12-22T08:00:00-03:00" },
  evidence: { count: 2, latestAt: "2026-12-22T08:30:00-03:00" }
});
const busyByKey = Object.fromEntries(busy.departments.flatMap(d => d.agents).map(a => [a.key, a]));
assert.equal(busyByKey.triador.state, "working");
assert.match(busyByKey.triador.lastActivity, /22\/12\/2026/);
assert.equal(busyByKey.rascunhista.state, "working");
assert.equal(busyByKey["vigia-parado"].state, "working");
assert.equal(busyByKey["vigia-followup"].state, "working");
assert.match(busyByKey["vigia-followup"].pending, /vencida/);
assert.equal(busyByKey["controlador-recebiveis"].state, "working");
assert.match(busyByKey["controlador-recebiveis"].pending, /pagamento declarado/);
assert.match(busyByKey["controlador-recebiveis"].pending, /74,50/);
assert.equal(busyByKey.faxina.state, "working");
assert.equal(busy.summaryLines.length, 5);
assert(!JSON.stringify(busy).includes("Cliente Secreto"), "Sala vazou assunto/nome de cliente");
assert(!JSON.stringify(busy).includes("rascunho\""), "Sala vazou texto de rascunho");

// ---- Lote 3: fila derivada, guardião, normalizadores e SQL ----
const { deriveDecisions, honestyFlags, classifyBackendError, backendStateText, isTestTicket, describeActivity,
  normalizeSettings, normalizeDecisions, normalizeActivity, catalog, mergeDecisions, deriveAlerts } =
  sandbox.module.exports;
const queue = deriveDecisions({
  now,
  tickets: [
    { id: "t1", reference: 7, status: "in_progress", muse_escalate: true,
      muse_urgency: "alta", muse_draft: "Podemos fazer uma sessão remota por R$ 500.",
      created_at: "2026-12-20T09:00:00-03:00", updated_at: "2026-12-20T09:00:00-03:00" },
    { id: "t2", reference: 8, status: "resolved", muse_draft: "rascunho de chamado fechado",
      created_at: "2026-12-20T09:00:00-03:00", updated_at: "2026-12-20T09:00:00-03:00" }
  ],
  quotes: [{ id: "q9", reference: 3, status: "draft", created_at: "2026-12-21T09:00:00-03:00" },
           { id: "q10", reference: 4, status: "issued", created_at: "2026-12-21T09:00:00-03:00" }],
  declaredRows: [
    { id: "m1", ticket_id: "t1", created_at: "2026-12-22T08:00:00-03:00" },
    { id: "m2", ticket_id: "t1", created_at: "2026-12-22T07:00:00-03:00" }
  ]
});
assert.equal(queue.map(item => item.kind).join(","), "reply_draft,payment_declared,proposal_draft",
  "Fila derivada: escalonado primeiro, pagamento deduplicado, proposta em rascunho");
assert(queue.every(item => item.origin === "derived" && item.view),
  "Item derivado deve apontar para a tela de origem");
assert(!JSON.stringify(queue).includes("sessão remota por"),
  "Fila derivada não pode vazar texto do rascunho");
assert(queue[0].flags.length >= 2, "Guardião deve sinalizar sessão e R$ 500 no rascunho");
assert.equal(honestyFlags("Triagem assíncrona, Raio-X de R$ 149. Ninguém entra no seu computador.").length, 0,
  "Guardião não pode barrar texto honesto da oferta vigente");
assert(honestyFlags("Nossa equipe faz monitoramento 24h.").length >= 2);
assert.equal(classifyBackendError({ code: "PGRST205", message: "Could not find the table" }), "missing");
assert.equal(classifyBackendError({ code: "42501", message: "permission denied" }), "unauthorized",
  "401/403/42501 é pacote parcial/sem grant, não tabela ausente nem zero");
assert.equal(classifyBackendError({ status: 401, message: "Unauthorized" }), "unauthorized");
assert.equal(classifyBackendError({ status: 404, code: "PGRST205" }), "missing");
assert.equal(normalizeSettings(null), null);
assert.equal(normalizeSettings([{ agent_key: "__all__", enabled: false },
  { agent_key: "triador", enabled: true }]).globalPaused, true);
const tableItems = normalizeDecisions([
  { id: "d1", agent_key: "preparador-abordagem", kind: "outreach_draft", status: "pending",
    title: "Abordagem preparada", payload: { text: "Olá, triagem gratuita assíncrona." },
    source_type: "none", source_id: null, created_at: "2026-12-22T09:00:00-03:00" },
  { id: "d2", agent_key: "rascunhista", kind: "reply_draft", status: "approved",
    title: "Já decidida", payload: {}, source_type: "ticket", source_id: "t1",
    created_at: "2026-12-22T09:00:00-03:00" }
]);
assert.equal(tableItems.length, 1, "Fila registrada só mostra pendente");
assert.equal(tableItems[0].origin, "table");
assert.equal(normalizeActivity(null), null);
assert.equal(normalizeActivity([{ id: 2, agent_key: "triador", action: "x", summary: "b",
  created_at: "2026-12-22T10:00:00-03:00" },
  { id: 1, agent_key: "triador", action: "x", summary: "a",
  created_at: "2026-12-22T09:00:00-03:00" }])[0].summary, "b", "Histórico do mais novo ao mais antigo");

// SQL do lote 3: seed cobre exatamente o catálogo + pausa geral, RLS
// admin-only, escrita só por RPC e histórico append-only.
const seedKeys = [...sql.matchAll(/^\s+\('([a-z0-9_-]+)', '(?:geral|atendimento|entrega|comercial|marketing|financeiro|operacoes|qualidade|whatsapp)'/gm)]
  .map(match => match[1]);
assert.deepEqual([...seedKeys].sort(), ["__all__", ...catalog().map(item => item.key)].sort(),
  "Seed do SQL deve cobrir pausa geral + 23 agentes do catálogo");
for (const table of ["agent_settings", "agent_decisions", "agent_activity"]) {
  assert(sql.includes("create table if not exists public." + table), table + " ausente no SQL");
}
assert(sql.includes("using (public.proxiti_is_admin())"), "RLS deve ser admin-only");
assert(sql.includes("revoke all on public.%I from public, anon, authenticated"),
  "SQL deve revogar acesso direto de anon/authenticated");
assert(sql.includes("grant select on public.%I to authenticated"),
  "Authenticated só pode ler (e a RLS filtra para admin)");
assert(!/grant (insert|update|delete)/i.test(sql), "SQL não pode conceder escrita direta");
assert(sql.includes("agent_activity_append_only"), "Histórico deve ser append-only por trigger");
for (const rpc of ["proxiti_agent_decide", "proxiti_agent_set_enabled",
                   "proxiti_agent_enqueue_decision", "proxiti_agent_log_activity",
                   "proxiti_agent_may_act"])
  assert(sql.includes("function public." + rpc), "RPC ausente no SQL: " + rpc);
assert(sql.includes("to service_role"), "Insert de decisão/atividade deve ser service-role");
assert(sql.includes("TESTE — IGNORAR"), "SQL deve criar item de teste marcado");
assert(!/drop table if exists public\.(support_|commercial_|profiles)/.test(sql),
  "Rollback não pode derrubar tabela existente");


// ---- Lote 4: rotinas reais derivadas (dados simulados, sem produção) ----
const { deriveRoutines, businessDeadline } = sandbox.module.exports;
assert(view.includes('id="agents-routines"'), "Seção de rotinas ausente na sala");
assert(view.includes("nenhum preço é fechado e nada é apagado"),
  "Sala deve declarar que rotina não fecha preço nem apaga");
assert(js.includes("renderRoutines") && js.includes("Copiar rascunho"),
  "Rotinas devem renderizar com rascunho copiável");
assert(js.includes('from("commercial_quote_items")') && js.includes('from("commercial_payments")') &&
  js.includes('from("site_content")'), "Rotinas devem ler itens, pagamentos e blocos do site");
assert(!/from\("(commercial_quote_items|commercial_payments|site_content|ticket_reports|ticket_tasks)"\)\s*\.(insert|update|delete|upsert)/.test(js),
  "Rotina não pode escrever nas tabelas de origem");
// Prazo de triagem: sexta + 2 dias úteis = terça; quarta + 2 = sexta.
assert.equal(new Date(businessDeadline(Date.parse("2026-12-18T09:00:00-03:00"), 2)).getDay(), 2);
assert.equal(new Date(businessDeadline(Date.parse("2026-12-16T09:00:00-03:00"), 2)).getDay(), 5);

const routineInput = {
  now,
  tickets: [
    { id: "rt1", reference: 11, subject: "Cliente Secreto LTDA", status: "triage",
      created_at: "2026-12-16T09:00:00-03:00", updated_at: "2026-12-16T09:00:00-03:00",
      muse_escalate: true, muse_urgency: "alta", muse_type: "backup",
      muse_triaged_at: "2026-12-16T09:05:00-03:00",
      muse_draft: "Fazemos sessão remota por R$ 500." },
    { id: "rt2", reference: 12, subject: "Sprint", status: "waiting_customer",
      created_at: "2026-12-17T09:00:00-03:00", updated_at: "2026-12-19T09:00:00-03:00",
      muse_escalate: false, muse_triaged_at: "2026-12-17T09:05:00-03:00", muse_draft: "" },
    { id: "rt3", reference: 13, subject: "TESTE — IGNORAR", status: "new",
      created_at: "2026-12-22T08:00:00-03:00", updated_at: "2026-12-22T08:00:00-03:00",
      muse_escalate: false, muse_triaged_at: null, muse_draft: "" }
  ],
  quotes: [
    { id: "rq1", reference: 21, ticket_id: "rt1", status: "issued", valid_until: "2026-12-20",
      client_notes: "", issued_at: "2026-12-14T09:00:00-03:00", created_at: "2026-12-14T09:00:00-03:00" },
    { id: "rq2", reference: 22, ticket_id: "rt2", status: "draft", valid_until: "2026-12-29",
      client_notes: "Nossa equipe resolve.", created_at: "2026-12-10T09:00:00-03:00" },
    { id: "rq3", reference: 23, ticket_id: "rt2", status: "accepted", valid_until: "2026-12-29",
      client_notes: "", accepted_at: "2026-12-18T09:00:00-03:00", created_at: "2026-12-17T09:00:00-03:00" }
  ],
  quoteItems: [
    { quote_id: "rq2", quantity: 1, unit_price_cents: 50000 },
    { quote_id: "rq3", quantity: 1, unit_price_cents: 14900 }
  ],
  payments: [{ quote_id: "rq3", kind: "received", amount_cents: 7450,
    occurred_at: "2026-12-18T10:00:00-03:00" }],
  summary: { accepted_cents: 14900, received_cents: 7450,
    payout_planned_cents: 0, payout_recorded_cents: 0 },
  appointments: [{ id: "ra1", status: "planned", starts_at: "2026-12-21T09:00:00-03:00" }],
  reports: [{ id: "rr1", ticket_id: "rt2", version: 1, finalized: true,
    created_at: "2026-12-19T09:00:00-03:00" }],
  tasks: [
    { id: "rk1", ticket_id: "rt2", state: "done", updated_at: "2026-12-19T09:00:00-03:00" },
    { id: "rk2", ticket_id: "rt2", state: "pending", updated_at: "2026-12-19T09:00:00-03:00" },
    { id: "rk3", ticket_id: "rt1", state: "pending", updated_at: "2026-12-16T09:00:00-03:00" }
  ],
  declaredRows: [{ id: "rm1", ticket_id: "rt2", created_at: "2026-12-22T08:00:00-03:00" }],
  evidenceRows: [{ id: "re1", ticket_id: "rt1", created_at: "2026-12-17T09:00:00-03:00" }],
  siteContent: [
    { content_key: "hero", label: "Hero", is_published: true,
      value: "TI gerenciada por R$ 500/mês com sessão remota." },
    { content_key: "precos", label: "Preços", is_published: true,
      value: "Raio-X R$ 149, acompanhamento R$ 249/mês, Casa Organizada R$ 99. WhatsApp em piloto." }
  ]
};
const routines = deriveRoutines(routineInput);
const routineByKey = Object.fromEntries(routines.map(item => [item.key, item]));
assert.equal(routines.length, 12, "Lote 4 deve entregar 12 rotinas");
assert.equal(routineByKey["vigia-prazo"].state, "working");
assert(routineByKey["vigia-prazo"].lines.some(l => /PRAZO VENCIDO.*#11/.test(l.text)),
  "Vigia deve listar mini-mapa vencido por referência");
assert.match(routineByKey["vigia-followup-rotina"].draft, /proposta #21/);
assert.match(routineByKey["controlador-rotina"].lines[0].text, /saldo sem recebimento registrado R\$\s?74,50/);
assert.match(routineByKey["cobranca-rotina"].draft, /saldo de R\$\s?74,50/);
assert(!/chave Pix é publicada|pix@/i.test(routineByKey["cobranca-rotina"].draft),
  "Cobrança não pode publicar chave Pix");
assert.match(routineByKey["relator-rotina"].draft, /não é saldo bancário/);
assert.match(routineByKey["relator-rotina"].draft, /Recebido no mês: R\$\s?74,50/);
assert(routineByKey["proposta-rotina"].checklist.some(c =>
  /preço vigente/.test(c.label) && c.ok === false),
  "Preparador deve sinalizar item fora da tabela vigente");
assert.match(routineByKey["proposta-rotina"].draft, /R\$ 149/);
assert.match(routineByKey["proposta-rotina"].draft, /só valem após sua aprovação/);
assert.match(routineByKey["minimapa-rotina"].draft, /chamado #11/);
assert.match(routineByKey["minimapa-rotina"].draft, /\[preencher a partir das evidências/);
assert(routineByKey["sprint-rotina"].lines.some(l => /dia 4 de 7/.test(l.text)),
  "Conferente deve calcular o dia do sprint do relatório finalizado");
assert.match(routineByKey["sprint-rotina"].draft, /evidência do “depois”/);
assert(routineByKey["faxina-rotina"].checklist.some(c =>
  /marcados como teste/.test(c.label) && c.ok === false));
assert.equal(routineByKey["honestidade-rotina"].state, "working");
assert(routineByKey["honestidade-rotina"].lines.length >= 3,
  "Guardião deve sinalizar rascunho, proposta e bloco do site");
assert.equal(routineByKey["site-rotina"].state, "working");
assert(routineByKey["site-rotina"].checklist.some(c =>
  /Nenhum bloco promete/.test(c.label) && c.ok === false));
assert.match(routineByKey["resumidor-rotina"].lines[0].text, /escalonado/);
assert(!JSON.stringify(routines).includes("Cliente Secreto"),
  "Rotina vazou assunto/nome de cliente");
assert(!JSON.stringify(routines).includes("Fazemos sessão remota por"),
  "Rotina vazou texto integral de rascunho");

// Sem demanda: rotina pronta diz que rodou e não inventa item.
const calm = Object.fromEntries(deriveRoutines({
  now, tickets: [], quotes: [], quoteItems: [], payments: [],
  summary: { accepted_cents: 0, received_cents: 0, payout_planned_cents: 0, payout_recorded_cents: 0 },
  appointments: [], reports: [], tasks: [], declaredRows: [], evidenceRows: [],
  siteContent: [{ content_key: "precos", label: "Preços", is_published: true,
    value: "R$ 149, R$ 249/mês, R$ 99. Piloto WhatsApp em construção." }]
}).map(item => [item.key, item]));
for (const key of ["vigia-prazo", "vigia-followup-rotina", "controlador-rotina",
                   "cobranca-rotina", "proposta-rotina", "minimapa-rotina",
                   "sprint-rotina", "faxina-rotina", "honestidade-rotina",
                   "site-rotina", "resumidor-rotina"])
  assert.equal(calm[key].state, "ready", key + " sem demanda deve ficar pronta");
assert.match(calm["honestidade-rotina"].headline, /rodou em 1 texto/);

// Fonte ausente: não verificado, nunca zero.
const blind = Object.fromEntries(deriveRoutines({ now }).map(item => [item.key, item]));
for (const key of ["vigia-prazo", "vigia-followup-rotina", "controlador-rotina",
                   "relator-rotina", "proposta-rotina", "minimapa-rotina",
                   "sprint-rotina", "faxina-rotina", "honestidade-rotina",
                   "site-rotina", "resumidor-rotina"])
  assert.equal(blind[key].state, "unverified", key + " sem fonte deve ser não verificado");

// Urgência de rotina entra na fila derivada, sem texto de cliente.
const routineQueue = deriveDecisions({ now, tickets: routineInput.tickets,
  quotes: routineInput.quotes, declaredRows: routineInput.declaredRows });
assert(routineQueue.some(item => item.kind === "triage_deadline" && item.rank === 0),
  "Mini-mapa vencido deve entrar no topo da fila derivada");
assert(routineQueue.some(item => item.kind === "followup_due"),
  "Proposta vencida deve entrar na fila derivada");

// Estados dos agentes refletem rotina rodando de verdade.
const routineAgents = Object.fromEntries(
  derive(routineInput).departments.flatMap(d => d.agents).map(a => [a.key, a]));
assert.equal(routineAgents.montador.state, "working");
assert.equal(routineAgents["guardiao-site"].state, "working");
assert.equal(routineAgents["vigia-parado"].state, "working");
assert.equal(routineAgents["guardiao-honestidade"].state, "working");
assert.match(routineAgents["controlador-recebiveis"].pending, /1 proposta aceita/);
// ---- P0 correção 22/12: erro nunca vira zero, testes fora, heartbeat,
// destrave Marketing/Financeiro e histórico descritivo ----
assert.match(backendStateText("unauthorized"), /não verificado.*401\/403/);
assert.match(backendStateText("missing"), /não verificado.*pacote SQL/);
assert.match(backendStateText("idle"), /leitura ainda não realizada/);
assert(js.includes("Não conclua que há zero decisões"), "Fila com falha não pode afirmar zero");
assert(js.includes('idleExtra("idle")'), "Sala antes da leitura não pode afirmar pacote ausente");
assert(isTestTicket({ subject: "TESTE — IGNORAR" }) && !isTestTicket({ subject: "Backup da loja" }));
const p0 = derive({ now, tickets: [
  { id: "x1", reference: 13, subject: "TESTE — IGNORAR", status: "new",
    created_at: "2026-12-22T08:00:00-03:00", updated_at: "2026-12-22T08:00:00-03:00",
    muse_escalate: true, muse_triaged_at: null, muse_draft: "rascunho de teste" }],
  quotes: [], summary: { accepted_cents: 0, received_cents: 0 },
  appointments: [], reports: [], tasks: [],
  declaredPayments: { count: 0, latestAt: null }, evidence: { count: 0, latestAt: null } });
const p0ByKey = Object.fromEntries(p0.departments.flatMap(d => d.agents).map(a => [a.key, a]));
assert.equal(p0ByKey.triador.state, "ready", "Teste não pode acender demanda real");
assert.match(p0ByKey.faxina.pending, /1 chamado marcado como teste/);
const p0Dept = Object.fromEntries(p0.departments.map(d => [d.key, d]));
/* Lote 6: Marketing cuida exatamente de site + @proxi_ti; e-mail e
   bucket são destrave de Operações/Entrega, não dele. */
assert(p0Dept.marketing.unlock.some(u => /proxiti_pageview/.test(u.item) && /GPT/.test(u.owner)));
assert(p0Dept.marketing.unlock.some(u => /@proxi_ti/.test(u.item) && /Humberto/.test(u.owner)));
assert(!p0Dept.marketing.unlock.some(u => /provedor de e-mail|ticket-evidence/i.test(u.item)));
assert(p0Dept.financeiro.unlock.some(u => /vencimento\/recorrência/.test(u.item)));
assert(p0Dept.financeiro.unlock.some(u => /Pix/.test(u.item) && /Humberto/.test(u.owner)));
assert(p0Dept.financeiro.unlock.some(u => /CNPJ/.test(u.item)));
assert(view.includes("Travado esperando desbloqueio"), "Checklist de destrave deve ser visível");
/* Lote 4 configurações (22/12): todo departamento rotula o bloqueio
   aguardando desbloqueio com dono e pacote exato do roteiro. */
for (const dept of p0.departments)
  assert(Array.isArray(dept.unlock) && dept.unlock.every(u => u.item && /Dono|Humberto|GPT|Muse|Depende/.test(u.owner)),
    "Departamento sem destrave rotulado com dono: " + dept.key);
assert(p0Dept.operacoes.unlock.some(u => /proxiti-notify 404/.test(u.item) && /etapa4-notificacoes/.test(u.owner)));
assert(p0Dept.operacoes.unlock.some(u => /privacy_accepted_at/.test(u.item) && /etapa3-privacidade-email/.test(u.owner)));
assert.equal(p0Dept.entrega.unlock.length, 0, 'bucket aplicado nao pode seguir como desbloqueio');
assert(p0Dept.atendimento.unlock.some(u => /401/.test(u.item) && /agentes-lote5-fila-muse/i.test(u.owner)));
assert.match(p0ByKey.notificador.note, /Aguardando desbloqueio.*etapa4-notificacoes/s);
assert.match(p0ByKey["analista-evidencias"].note, /ticket-evidence aplicado/);
for (const routine of deriveRoutines({ now, tickets: [], quotes: [] })) {
  assert.equal(routine.readAt, now, "Rotina sem heartbeat da leitura: " + routine.key);
  assert.equal(routine.runsOnOpen, true, "Rotina deve declarar que roda ao abrir: " + routine.key);
}
assert(js.includes("não executa sozinha em segundo plano"), "Heartbeat honesto ausente na tela");
assert.equal(describeActivity("decision_approve", "Ação registrada"),
  "Decisão aprovada pelo Humberto (nada enviado)");
assert.equal(describeActivity("decision_queued", "Item aguardando decisão: X"),
  "Item aguardando decisão: X", "Resumo específico deve ser mantido");
const refinement = get("assets/central-refinement.css");
assert(refinement.includes("@media(min-width:768px) and (max-width:1199px)"),
  "Breakpoint 768–1199 (cobre 1021px) ausente");
assert(refinement.includes(".panel:not(.sidebar-collapsed){grid-template-columns:240px"),
  "Sidebar expandida deve empurrar o conteúdo, não cobrir");
assert(css.includes("@media(max-width:1024px)"), "Sala sem ajuste em largura média");
console.log("P0: 401/missing/idle sem zero falso, testes fora das contagens, heartbeat, destrave com dono e responsivo 1021/768/390 por CSS verificados.");
console.log("Agentes lote 4: 12 rotinas derivadas com lista acionável, checklist e rascunho estruturado; prazo de triagem, recebível por proposta, honestidade e site conferidos sem criar dado em produção.");

console.log("Agentes lote 3: fila derivada e registrada, guardião, controle real desabilitado sem SQL, histórico honesto e migração admin-only verificados.");
console.log("Agentes lote 2: navegação admin-only, 8 departamentos, estados derivados, bloqueios exatos e resumo honesto verificados.");
/* Lote 5: histórico com objeto/cliente/resultado derivável, ausência declarada. */
const lote5Activity = normalizeActivity([
  { id: 10, agent_key: "triador", action: "triage", summary: "Triagem registrada",
    source_type: "ticket", source_id: "t1", created_at: "2026-12-22T10:00:00Z" },
  { id: 11, agent_key: "triador", action: "triage", summary: "Triagem registrada",
    source_type: "ticket", source_id: "fora", created_at: "2026-12-22T09:00:00Z" },
  { id: 12, agent_key: "triador", action: "x", summary: "Registro",
    created_at: "2026-12-22T08:00:00Z" }],
  { tickets: [{ id: "t1", reference: 42, customer_name: "Cliente Real", subject: "PC lento" }],
    quotes: [] });
assert.match(lote5Activity[0].object, /Chamado #42 · cliente Cliente Real · PC lento/);
assert.equal(lote5Activity[1].object, "Chamado de origem fora dos registros carregados");
assert.equal(lote5Activity[2].object, "Sem objeto vinculado registrado");
assert(js.includes("source_type,source_id,decision_id"), "Histórico deve ler a origem");
console.log("Lote 5 agentes: histórico com objeto/cliente e ausência declarada verificados.");

/* Lote 6: heartbeat, alertas, fila única ordenada, Marketing/Financeiro
   com checklist dono/pacote/próximo passo, histórico resultado/evidência. */
const lote6Now = Date.parse("2026-12-22T13:00:00Z");
const lote6 = derive({ now: lote6Now, tickets: [], quotes: [], summary: {},
  appointments: [], reports: [], tasks: [], declaredPayments: { count: 0 },
  evidence: { count: 0 }, quoteItems: [], payments: [], siteContent: null,
  failures: ["siteContent"] });
const byKey6 = Object.fromEntries(lote6.departments.flatMap(d => d.agents.map(a => [a.key, a])));
assert.match(byKey6["guardiao-site"].heartbeat.error, /erro nesta leitura: blocos do site/);
assert.match(byKey6["guardiao-site"].heartbeat.next, /atrasada nesta leitura — fonte não verificada/);
assert.match(byKey6.notificador.heartbeat.next, /atrasada — aguardando desbloqueio/);
assert.match(byKey6["piloto-whatsapp"].heartbeat.next, /atrasada — aguardando desbloqueio/);
assert.match(byKey6.triador.heartbeat.next, /ao abrir ou atualizar a sala/);
assert.equal(byKey6.triador.heartbeat.error, "sem erro nesta leitura");
const marketing6 = lote6.departments.find(d => d.key === "marketing");
assert.match(marketing6.subtitle, /exatamente de duas frentes: o site e o Instagram @proxi_ti/);
assert(marketing6.unlock.every(u => u.owner && u.next), "Marketing sem dono/próximo passo");
assert(!marketing6.unlock.some(u => /provedor de e-mail|ticket-evidence/i.test(u.item)),
  "Marketing não pode listar destrave que não é dele (e-mail/bucket)");
const financeiro6 = lote6.departments.find(d => d.key === "financeiro");
assert.match(financeiro6.subtitle, /Nunca move dinheiro, nunca confirma pagamento/);
assert(financeiro6.unlock.every(u => u.owner && u.next), "Financeiro sem dono/próximo passo");
const alerts6 = deriveAlerts({ now: lote6Now,
  tickets: [{ id: "a", reference: 7, status: "new", subject: "PC lento",
    created_at: "2026-12-14T12:00:00Z", updated_at: "2026-12-14T12:00:00Z" },
    { id: "t", reference: 8, status: "new", subject: "TESTE — IGNORAR",
      created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-01T12:00:00Z" }],
  quotes: [{ id: "q", reference: 3, status: "issued", valid_until: "2026-12-20" }],
  appointments: [{ status: "planned", starts_at: "2026-12-20T12:00:00Z" }],
  failures: ["fila registrada de decisões (não verificado — fonte/tabela ausente)"] });
assert(alerts6.some(a => /Triagem vencida.*#7/.test(a.text)), "alerta de triagem vencida ausente");
assert(alerts6.some(a => /Chamado parado.*#7/.test(a.text)), "alerta de parado ausente");
assert(!alerts6.some(a => /#8/.test(a.text)), "chamado de teste não entra em alerta");
assert(alerts6.some(a => /Proposta vencida/.test(a.text)), "alerta de proposta ausente");
assert(alerts6.some(a => /Rotina\/fonte falhada/.test(a.text) && /nunca zero/.test(a.text)),
  "rotina falhada deve alertar sem virar zero");
const merged6 = mergeDecisions(
  normalizeDecisions([{ id: "d1", agent_key: "rascunhista", kind: "reply_draft",
    title: "Rascunho", payload: { text: "oi" }, source_type: "ticket", source_id: "a",
    status: "pending", created_at: "2026-12-21T12:00:00Z" }], lote6Now),
  deriveDecisions({ now: lote6Now, tickets: [], quotes: [],
    declaredRows: [{ ticket_id: "a", created_at: "2026-12-22T12:00:00Z" }] }));
assert.equal(merged6[0].kind, "payment_declared", "fila única ordena por risco, não por origem");
assert.equal(merged6[1].ageDays, 1, "idade do item registrado derivada");
const hist6 = normalizeActivity([{ id: 1, agent_key: "rascunhista",
  action: "decision_approve", summary: "Aprovado", source_type: "ticket",
  source_id: "a", decision_id: "d1", created_at: "2026-12-22T12:00:00Z" }],
  { tickets: [{ id: "a", reference: 7, customer_name: "Cliente", subject: "PC lento" }], quotes: [] });
assert.equal(hist6[0].outcome, "aprovado por você");
assert.match(hist6[0].evidence, /fila de decisões/);
assert.match(hist6[0].object, /Chamado #7 · cliente Cliente/);
assert(html.includes('id="agents-alerts"'), "seção de alertas ausente");
assert(js.includes("Ocultar nesta leitura") && js.includes("não registra decisão"),
  "ocultar derivado deve declarar que não registra decisão");
assert(js.includes("o interruptor não liga este agente") && js.includes("input.disabled = blocked"),
  "interruptor não pode fingir ativar bloqueado");
console.log("Lote 6 agentes: heartbeat última/próxima/erro, alertas parado/vencendo/falhado, fila única ordenada, Marketing só site+@proxi_ti e Financeiro sem mover dinheiro com checklist dono/pacote/próximo passo, histórico com resultado/evidência verificados.");
/* Lote B: heartbeat fresco/atraso, contagens das linhas, fila única explicada. */
{
  const sandboxB = { window: {} };
  new Script(modelJs).runInNewContext(sandboxB);
  const m = sandboxB.window.PROXITI_AGENTS_MODEL;
  const nowB = Date.parse("2026-12-22T13:00:00Z");
  const derivedB = m.derive({ now: nowB, tickets: [], quotes: [], summary: null,
    appointments: [], reports: [], tasks: [], failures: ["tickets"] });
  assert.equal(derivedB.counts.departments, derivedB.departments.length,
    "Contagem de departamentos deve ser o número de linhas exibidas");
  assert.equal(derivedB.counts.agents,
    derivedB.departments.flatMap(d => d.agents).length,
    "Contagem de agentes deve derivar das linhas");
  assert.equal(derivedB.counts.unlockItems,
    derivedB.departments.reduce((s, d) => s + (d.unlock ? d.unlock.length : 0), 0),
    "Bloqueios devem derivar das caixas aguardando desbloqueio");
  assert.equal(derivedB.counts.blockedAgents,
    derivedB.departments.flatMap(d => d.agents).filter(a => a.state === "blocked").length);
  for (const department of derivedB.departments)
    for (const item of department.agents) {
      assert(!/próxima execução \d/.test(item.heartbeat.next),
        "Heartbeat não pode prometer data futura inventada: " + item.key);
      if (item.state === "blocked" || item.state === "offline")
        assert.match(item.heartbeat.next, /atrasada — aguardando desbloqueio/,
          "Bloqueado deve rotular atraso aguardando desbloqueio: " + item.key);
      if (item.state === "unverified")
        assert.match(item.heartbeat.next, /fonte não verificada/,
          "Não verificado deve rotular a fonte: " + item.key);
      if (item.state === "working" || item.state === "ready")
        assert.match(item.heartbeat.next, /verificado nesta leitura|sem rotina ligada/,
          "Ativo deve mostrar verificação fresca: " + item.key);
    }
  assert(js.includes("Fila única:") && js.includes("Bloqueio é a dependência externa"),
    "Fila única deve explicar bloqueios × agentes bloqueados");
  assert(js.includes("agents-counts-line") && html.includes('id="agents-counts-line"'),
    "Linha de contagens consistentes ausente");
  const layout = get("assets/layout.js"), refinement = get("assets/central-refinement.css");
  assert(layout.includes("syncSideBadge") && layout.includes("closeMobile"),
    "Badge espelhado e fechamento ao navegar ausentes");
  assert(refinement.includes("width:min(78vw,260px)"),
    "Sidebar estreita deve ter largura contida");
  assert(refinement.includes(".central-page-hero-media{display:none}"),
    "Hero deve encolher no mobile sem repetir altura");
  console.log("Lote B: heartbeat fresco/atraso rotulado, contagens das linhas, fila única explicada, visual estreito verificados.");
}

// Lote C (auditoria 22/12): Financeiro sem R$ 0,00 sem lançamento e
// ponte não lidas x decisões.
assert(modelJs.includes("moneyOrNoLaunch"), "Financeiro sem moneyOrNoLaunch");
assert(!modelJs.includes('"Aceito " + money(acceptedCents)'),
  "Aceito zero sem lançamento não pode virar R$ 0,00");
assert(js.includes("outra contagem (chamados novos/respostas)"),
  "Fila de decisões sem ponte com não lidas do Início/Dashboard");

// Repaginação por setores: líder, especialistas, módulos e próximo passo.
for (const dept of empty.departments) {
  assert(dept.leader && dept.leader.key === dept.leaderKey, "Setor sem líder: " + dept.key);
  assert(Array.isArray(dept.specialists), "Setor sem especialistas: " + dept.key);
  assert(dept.function && dept.modules.length && dept.nextStep, "Setor incompleto: " + dept.key);
}
assert.equal(empty.departments.find(d => d.key === "marketing").leaderKey, "guardiao-site");
assert.equal(empty.departments.find(d => d.key === "financeiro").leaderKey, "controlador-recebiveis");
const agentsJsSector = readFileSync(new URL("../assets/agents.js", import.meta.url), "utf8");
for (const token of ["agents-sector-nav", "data-sector-page", "líder do setor",
  "Decisões deste setor na fila única geral", "Módulos deste setor"])
  assert(agentsJsSector.includes(token), "Página de setor sem " + token);
console.log("Repaginação setores: líder/especialistas/módulos/decisões do setor verificados.");

// Lote G: tomada manual por setor/agente, sem fingir servidor.
for (const token of ["sectorToggle", "manualPauseFor", "Pausado manualmente",
  "tomada manual local", "Não foi gravado no servidor",
  "o interruptor não liga este agente", "operação manual continua"])
  assert(agentsJsSector.includes(token), "Tomada manual sem " + token);
console.log("Lote G setores: interruptor setor/agente e tomada manual honesta verificados.");

// Agentes instalados 22/12/2026: vigia + resumo declarados, bloqueios honestos.
assert(html.includes('Agentes instalados e trabalhando'), 'seção de agentes instalados ausente');
assert(html.includes('Vigia de Operações + Atendimento/Triagem'), 'vigia instalado não declarado');
assert(html.includes('seguem aguardando desbloqueio'), 'bloqueio de servidor deve continuar declarado');
assert(html.includes('lote 3 aplicado em 23/12/2026') || html.includes('aplicados em 23/12/2026 (lote 3)'), 'lote 3 aplicado deve estar declarado');
assert(!modelJs.includes('Fila de decisões/histórico/controle registrados no banco'), 'lote 3 nao pode seguir como desbloqueio');
