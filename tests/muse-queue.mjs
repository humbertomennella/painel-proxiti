import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fn = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const edge = fn("../supabase/functions/proxiti-support/index.ts");
const migration = fn("../supabase/muse_triage_v1.sql");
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
assert(!edge.includes("proxiti_staff_reply"), "muse-queue não deve enviar resposta de equipe");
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
assert(triageServer.includes("Triagem Muse · rascunho, não confirmado."), "Motor do servidor sem resumo padrão");
assert(panel.includes("Triagem gravada na criação do chamado"), "Painel não exibe triagem gravada");
assert(panel.includes("storedResult"), "Painel sem leitura dos campos muse_*");
// A fila do painel carrega os campos muse_* e o tipo de cliente.
assert(operations.includes("muse_urgency,muse_type,muse_escalate,muse_triaged_at,muse_summary,muse_draft"), "Fila não carrega campos muse_*");
assert(operations.includes("customer_type"), "Fila não carrega customer_type");
assert(operations.includes('Usuário doméstico'), "Rótulo de usuário doméstico ausente na fila");
console.log("PROXITI Muse: fila muse-queue e triagem na criação validadas.");
