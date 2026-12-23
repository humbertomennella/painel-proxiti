import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fn = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const edge = fn("../supabase/functions/proxiti-support/index.ts");
const migration = fn("../supabase/muse_triage_v1.sql");
const autoMigration = fn("../supabase/muse_auto_reply_v1.sql");
const triageServer = fn("../supabase/functions/proxiti-support/muse-triage.ts");
const panel = fn("../assets/muse-triage.js");
const operations = fn("../assets/operations.js");

// A ação muse-queue existe e é autenticada por segredo de ambiente.
assert(edge.includes('action === "muse-queue"'), "Ação muse-queue ausente na Edge Function");
assert(edge.includes('Deno.env.get("MUSE_QUEUE_SECRET")'), "Segredo da fila não vem de variável de ambiente");
assert(edge.includes('x-muse-secret'), "Header do segredo ausente");
assert(!/MUSE_QUEUE_SECRET\s*=\s*["'][^"']+["']/.test(edge), "Segredo literal no código");
assert(!/sb_secret|service_role.*["'][A-Za-z0-9]/i.test(edge.replace(/SUPABASE_SERVICE_ROLE_KEY/g, "")), "Credencial de servidor vazada no código");
// Ops da fila: leitura e gravação de triagem, sem envio ao cliente.
assert(edge.includes('op === "queue"'), "Op queue ausente");
assert(edge.includes('op === "triage"'), "Op triage ausente");
assert(edge.includes('.in("status", ["new", "triage"])'), "Fila não filtra new/triage");
assert(!edge.includes("proxiti_staff_reply"), "Edge Function não deve usar proxiti_staff_reply (exige técnico autenticado)");
// Auto-resposta de simples (autorizado 2026-12-06 20:32 -03): só no
// `create`, nunca na ação muse-queue. A fila continua draft-only.
const queueBlock = edge.slice(edge.indexOf('action === "muse-queue"'), edge.indexOf('action === "customer_register"'));
assert(!queueBlock.includes('sender_kind: "muse"'), "muse-queue não pode enviar resposta automática");
assert(edge.includes("autoReplyFor(triageText(subject, content), subject, content)"), "Assistente não avalia complexidade da mensagem");
assert(edge.includes('"mensagem-chat"')&&edge.includes('"mensagem-portal"'), "Mensagem em chamado existente sem assistente");
assert(edge.includes('sender_kind: "muse"'), "Create não grava resposta automática como muse");
assert(edge.includes('muse_auto_replied_at'), "Create não registra a auto-resposta no chamado");
assert(edge.includes('status: "waiting_customer"'), "Chamado com auto-resposta não muda para waiting_customer");
// Migração da auto-resposta: remetente muse + auditoria muse_replied.
assert(autoMigration.includes("sender_kind in ('customer', 'staff', 'muse')"), "Migração sem sender_kind muse");
assert(autoMigration.includes("muse_auto_replied_at"), "Migração sem registro de auto-resposta");
assert(autoMigration.includes("'muse_replied'"), "Migração sem auditoria muse_replied");
// Regressão 2026-12-06 (erro 23514): a constraint de auditoria precisa
// aceitar TODAS as ações já existentes no banco (lista completa de
// agenda_integrity_v10.sql) + muse_replied; omitir uma delas faz o
// ADD CONSTRAINT falhar contra os registros existentes.
for (const a of ["created","claimed","assigned","unassigned","status_changed","staff_replied","customer_replied","note_added","checklist_created","checklist_updated","attachment_added","appointment_created","appointment_updated","appointment_rescheduled","device_updated","report_saved","muse_replied"]) {
  assert(autoMigration.includes("'" + a + "'"), "Migração sem ação de auditoria: " + a);
}
assert(autoMigration.includes("proxiti_audit_message"), "Migração sem atualizar o trigger de auditoria");
// O painel exibe a resposta automática como Muse, não como cliente.
assert(operations.includes("Assistente PROXITI — resposta automática"), "Painel sem rótulo de resposta automática");
assert(panel.includes("1.2-auto"), "Painel sem versão 1.2-auto");
// Validação da triagem gravada.
for (const v of ['"critica", "alta", "media", "baixa"', '"backup", "seguranca", "rede", "hardware", "software", "acesso", "comercial", "geral"']) {
  assert(edge.includes(v), "Allowlist ausente: " + v);
}
// O create preenche muse_* com fallback se a migração ainda não foi aplicada.
assert(edge.includes("triageText(subject, description)"), "Create não tria na criação");
assert(edge.includes("muse_urgency"), "Create não grava muse_urgency");
assert(edge.includes("PGRST204") || edge.includes('includes("muse_")'), "Create sem fallback para migração pendente");
// Escalação crítica nova avisa o admin pelo canal existente.
assert(edge.includes('"muse_critical"'), "Evento de crítico ausente");
assert(edge.includes("notifyAdministrators(current.reference, \"muse_critical\""), "Aviso de crítico não dispara");
// Migração tem a coluna do rascunho.
assert(migration.includes("muse_draft"), "Migração sem coluna muse_draft");
assert(migration.includes("length(muse_draft) <= 2000"), "Limite do rascunho ausente na migração");
// O motor do servidor e o do painel usam as mesmas regras.
assert(triageServer.includes("Triagem do Assistente PROXITI · rascunho, não confirmado."), "Motor do servidor sem resumo padrão");
assert(panel.includes("Triagem gravada na criação do chamado"), "Painel não exibe triagem gravada");
assert(panel.includes("storedResult"), "Painel sem leitura dos campos muse_*");
// A fila do painel carrega os campos muse_* e o tipo de cliente.
assert(operations.includes("muse_urgency,muse_type,muse_escalate,muse_triaged_at,muse_summary,muse_draft"), "Fila não carrega campos muse_*");
assert(operations.includes("customer_type"), "Fila não carrega customer_type");
assert(operations.includes('Usuário doméstico'), "Rótulo de usuário doméstico ausente na fila");
console.log("PROXITI Muse: fila muse-queue e triagem na criação validadas.");

// Lote 5: pausa real fail-closed + registro + guardas da fila.
for (const frag of ['proxiti_agent_may_act', 'agentMayAct("respondedor")', 'agentMayAct("triador")',
  'agentMayAct("rascunhista")', "proxiti_agent_log_activity", "proxiti_agent_enqueue_decision",
  "auto_reply_blocked", "auto_reply_sent", "queue_triage_blocked", "draft_saved"]) {
  assert(edge.includes(frag), "Lote 5 ausente na Edge Function: " + frag);
}
assert(edge.includes('!["new", "triage"].includes(current.status)'), "Fila grava fora de new/triage");
assert(!queueBlock.includes("customer_email"), "Fila expõe e-mail do cliente sem necessidade");
console.log("PROXITI Muse: lote 5 (pausa real e registro) validado.");
