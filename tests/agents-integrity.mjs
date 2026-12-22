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
assert(html.includes('src="./assets/agents-model.js?v=20261222-2"'), "Modelo de agentes não carregado");
assert(html.includes('src="./assets/agents.js?v=20261222-2"'), "Sala de agentes não carregada");
assert(html.includes('href="./assets/agents.css?v=20261222-2"'), "Estilos de agentes não carregados");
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
assert(view.includes("nenhum interruptor finge pausar agente"), "Sala deve declarar que não finge pausa");
assert(view.includes('id="agents-decisions"') && view.includes('id="agents-control"') &&
  view.includes('id="agents-history"'), "Fila, controle e histórico ausentes na sala");
assert(view.includes("Nada externo é enviado sem a sua aprovação em cada item"),
  "Sala deve declarar aprovação item a item");
assert(js.includes("input.disabled = !settings || !known"),
  "Interruptor sem tabela deve nascer desabilitado, nunca fingir pausa");
assert(js.includes("Aguardando pacote SQL"), "Motivo do controle desabilitado ausente");
assert(js.includes("histórico começa quando o pacote SQL for aplicado"),
  "Histórico sem tabela deve declarar que ainda não começou");
assert(js.includes('rpc("proxiti_agent_decide"') && js.includes('rpc("proxiti_agent_set_enabled"'),
  "Decidir e controlar devem gravar via RPC");
assert(!/from\("agent_(settings|decisions|activity)"\)\s*\.(insert|update|delete|upsert)/.test(js),
  "Cliente não pode escrever direto nas tabelas de agente");
assert(js.includes("nada é enviado") || js.includes("Nada foi enviado"),
  "Aprovar deve declarar que nada é enviado automaticamente");
assert(!js.includes("localStorage") && !modelJs.includes("localStorage"),
  "Sala de agentes não pode ler localStorage (Quadro A)");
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
assert.match(byKey.respondedor.note, /401/);
assert.equal(byKey["analista-evidencias"].state, "blocked");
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
const { deriveDecisions, honestyFlags, classifyBackendError,
  normalizeSettings, normalizeDecisions, normalizeActivity, catalog } =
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
assert.equal(classifyBackendError({ code: "42501", message: "permission denied" }), "error");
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

console.log("Agentes lote 3: fila derivada e registrada, guardião, controle real desabilitado sem SQL, histórico honesto e migração admin-only verificados.");
console.log("Agentes lote 2: navegação admin-only, 8 departamentos, estados derivados, bloqueios exatos e resumo honesto verificados.");
