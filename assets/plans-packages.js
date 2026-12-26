/* PROXITI | Planos e pacotes: catálogo editável, clientes e liberação.
   Solicitação não ativa. Manual exige admin+MFA no servidor; automático
   só libera por webhook confirmado. */
(() => {
"use strict";
const el = id => document.getElementById(id);
const root = el("ops-plans");
if (!root) return;
const state = { data: null, loading: false, epoch: 0 };
const active = () => window.PROXITI_ACTIVE_SESSION;
const admin = () => active()?.profile?.role === "administrator" && active()?.profile?.status === "active";
const make = (tag, text = "", cls = "") => {
  const n = document.createElement(tag);
  if (text !== "") n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const money = cents => Number.isFinite(Number(cents))
  ? (Number(cents) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—";
const lines = value => String(value || "").split("\n").map(x => x.trim()).filter(Boolean);
const statusLabel = { solicitada: "Solicitado · aguardando confirmação", ativa: "Liberado",
  pausada: "Pausado", cancelada: "Cancelado", encerrada: "Encerrado" };
function feedback(text, error = false) {
  const node = el("plans-feedback");
  node.textContent = text;
  node.className = "message" + (error ? " error" : " success");
  node.hidden = !text;
}
async function rpc(name, args) {
  const session = active();
  if (!session?.client || !admin()) throw new Error("Acesso administrativo com MFA necessário.");
  const { data, error } = await session.client.rpc(name, args);
  if (error) throw error;
  return data;
}
function customerName(id) {
  const c = state.data?.customers?.find(x => x.user_id === id);
  return c ? `${c.display_name} · ${c.email || "sem e-mail"}` : id;
}
function packageName(id) {
  return state.data?.packages?.find(x => x.id === id)?.name || id;
}
function fillPackageForm(pkg) {
  el("plans-package-id").value = pkg?.id || "";
  el("plans-package-name").value = pkg?.name || "";
  el("plans-package-kicker").value = pkg?.kicker || "";
  el("plans-package-price-label").value = pkg?.price_label || "";
  el("plans-package-price-cents").value = pkg?.price_cents ?? "";
  el("plans-package-sort").value = pkg?.sort_order ?? 100;
  el("plans-package-active").checked = pkg?.active !== false;
  el("plans-package-summary").value = pkg?.summary || "";
  el("plans-package-included").value = (pkg?.included || []).join("\n");
  el("plans-package-excluded").value = (pkg?.excluded || []).join("\n");
  el("plans-package-next").value = pkg?.next_step || "";
  el("plans-package-deadline").value = pkg?.deadline || "";
  el("plans-package-how").value = pkg?.how_to_use || "";
  el("plans-package-form-title").textContent = pkg ? `Editar ${pkg.name}` : "Novo pacote";
}
function render() {
  const data = state.data;
  if (!data) return;
  const packages = [...(data.packages || [])].sort((a, b) =>
    (a.sort_order || 100) - (b.sort_order || 100) || (a.price_cents || 0) - (b.price_cents || 0));
  const host = el("plans-package-list");
  host.replaceChildren();
  for (const pkg of packages) {
    const card = make("article", "", "plans-card");
    card.append(make("small", pkg.kicker || "PACOTE"), make("h3", pkg.name),
      make("strong", pkg.price_label), make("p", pkg.summary || ""));
    const list = make("ul");
    for (const item of pkg.included || []) list.append(make("li", item));
    card.append(list, make("p", pkg.active ? "Visível para solicitar" : "Oculto/inativo", "plans-muted"));
    const edit = make("button", "Editar pacote", "secondary");
    edit.type = "button";
    edit.addEventListener("click", () => { fillPackageForm(pkg); el("plans-package-name").focus(); });
    card.append(edit);
    host.append(card);
  }
  if (!packages.length) host.append(make("p", "Nenhum pacote cadastrado.", "plans-muted"));

  const customerSelect = el("plans-grant-customer");
  const selectedCustomer = customerSelect.value;
  customerSelect.replaceChildren(new Option("Escolha o cliente", ""));
  for (const c of data.customers || [])
    customerSelect.append(new Option(`${c.display_name} · ${c.email || "sem e-mail"}`, c.user_id));
  customerSelect.value = selectedCustomer;

  const planSelect = el("plans-grant-plan");
  const selectedPlan = planSelect.value;
  planSelect.replaceChildren(new Option("Escolha o plano", ""));
  for (const pkg of packages.filter(x => x.active))
    planSelect.append(new Option(`${pkg.name} · ${pkg.price_label}`, pkg.id));
  planSelect.value = selectedPlan;

  const grants = el("plans-grant-list");
  grants.replaceChildren();
  for (const grant of data.grants || []) {
    const row = make("article", "", "plans-row");
    row.append(make("strong", `${customerName(grant.user_id)} — ${packageName(grant.plan_id)}`),
      make("span", statusLabel[grant.status] || grant.status, "plans-pill"),
      make("small", `${grant.source === "manual" ? "Manual" : grant.source === "pagamento_automatico" ? "Pagamento automático" : "Solicitação do cliente"} · ${grant.payment_status || "pendente"} · ${money(grant.amount_cents)}${grant.payment_reference ? " · ref. " + grant.payment_reference : ""}`));
    const actions = make("div", "", "plans-actions");
    const addAction = (label, status) => {
      const b = make("button", label, "secondary");
      b.type = "button";
      b.addEventListener("click", async () => {
        if (!window.confirm(`${label} este plano para este cliente?`)) return;
        try {
          state.data = await rpc("proxiti_admin_set_grant_status", { p_grant: grant.id, p_status: status });
          render(); feedback("Situação do plano atualizada.");
        } catch (e) { feedback(e.message || "Não foi possível atualizar.", true); }
      });
      actions.append(b);
    };
    if (grant.status === "solicitada") {
      const release = make("button", "Conferir e liberar", "primary");
      release.type = "button";
      release.addEventListener("click", () => {
        el("plans-grant-customer").value = grant.user_id;
        el("plans-grant-plan").value = grant.plan_id;
        el("plans-grant-amount").value = grant.amount_cents ?? "";
        el("plans-grant-reference").focus();
        feedback("Confira o Pix/comprovante, informe a referência e clique em Liberar plano.");
      });
      actions.append(release);
    }
    if (grant.status === "ativa") { addAction("Pausar", "pausada"); addAction("Encerrar agora", "encerrada"); }
    if (grant.status === "pausada") { addAction("Retomar", "ativa"); addAction("Encerrar agora", "encerrada"); }
    if (actions.children.length) row.append(actions);
    grants.append(row);
  }
  if (!(data.grants || []).length)
    grants.append(make("p", "Nenhum cliente solicitou ou contratou plano ainda. Nada nasce ativo.", "plans-muted"));

  const billing = data.billing || {};
  el("plans-billing-provider").value = billing.provider || "";
  el("plans-billing-checkout").value = billing.checkout_url || "";
  el("plans-billing-enabled").checked = !!billing.automatic_enabled;
  el("plans-billing-state").textContent = billing.automatic_enabled
    ? `Automático ligado (${billing.provider || "provedor não nomeado"}). Webhook confirmado libera na hora.`
    : "Automático desligado: nenhum provedor/checkout confirmado. Liberação manual continua funcionando.";
  const events = el("plans-payment-events");
  events.replaceChildren();
  for (const event of data.payment_events || [])
    events.append(make("p", `${event.provider} · ${event.external_id} · ${packageName(event.plan_id)} · ${event.status} · ${money(event.amount_cents)}`, "plans-muted"));
  if (!(data.payment_events || []).length)
    events.append(make("p", "Nenhum evento automático recebido.", "plans-muted"));
}
async function refresh() {
  if (!admin() || state.loading) return;
  state.loading = true;
  const epoch = ++state.epoch;
  feedback("Consultando pacotes, clientes e concessões…");
  try {
    const data = await rpc("proxiti_admin_package_state");
    if (epoch !== state.epoch) return;
    state.data = data;
    render();
    feedback("Pacotes e clientes atualizados.");
  } catch (e) {
    feedback("Planos não verificados. Aplique a migração V22 no Supabase e tente de novo. " + (e.message || ""), true);
  } finally { state.loading = false; }
}
el("plans-refresh").addEventListener("click", () => void refresh());
el("plans-package-new").addEventListener("click", () => fillPackageForm(null));
el("plans-package-form").addEventListener("submit", async event => {
  event.preventDefault();
  const payload = {
    id: el("plans-package-id").value.trim(), name: el("plans-package-name").value.trim(),
    kicker: el("plans-package-kicker").value.trim(), price_label: el("plans-package-price-label").value.trim(),
    price_cents: Number(el("plans-package-price-cents").value), sort_order: Number(el("plans-package-sort").value || 100),
    active: el("plans-package-active").checked, summary: el("plans-package-summary").value.trim(),
    included: lines(el("plans-package-included").value), excluded: lines(el("plans-package-excluded").value),
    next_step: el("plans-package-next").value.trim(), deadline: el("plans-package-deadline").value.trim(),
    how_to_use: el("plans-package-how").value.trim(),
  };
  try {
    state.data = await rpc("proxiti_admin_save_package", { p_package: payload });
    render(); fillPackageForm(state.data.packages.find(x => x.id === payload.id));
    feedback("Pacote salvo. Novas liberações usam esta versão; concessões antigas mantêm a foto contratada.");
  } catch (e) { feedback(e.message || "Não foi possível salvar o pacote.", true); }
});
el("plans-grant-form").addEventListener("submit", async event => {
  event.preventDefault();
  const customer = el("plans-grant-customer").value;
  const plan = el("plans-grant-plan").value;
  if (!customer || !plan) { feedback("Escolha cliente e plano.", true); return; }
  if (!window.confirm("Liberar este plano agora para o cliente escolhido?")) return;
  try {
    state.data = await rpc("proxiti_admin_grant_plan", {
      p_user: customer, p_plan: plan,
      p_payment_method: el("plans-grant-method").value,
      p_payment_reference: el("plans-grant-reference").value.trim() || null,
      p_amount_cents: el("plans-grant-amount").value === "" ? null : Number(el("plans-grant-amount").value),
      p_ends_at: el("plans-grant-ends").value ? new Date(el("plans-grant-ends").value).toISOString() : null,
      p_payment_status: el("plans-grant-payment-status").value,
    });
    render(); feedback("Plano liberado. O conteúdo já aparece na Minha PROXITI do cliente.");
  } catch (e) { feedback(e.message || "Não foi possível liberar.", true); }
});
el("plans-billing-form").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    state.data = await rpc("proxiti_admin_save_billing", {
      p_provider: el("plans-billing-provider").value.trim() || null,
      p_automatic_enabled: el("plans-billing-enabled").checked,
      p_checkout_url: el("plans-billing-checkout").value.trim() || null,
    });
    render(); feedback("Configuração de pagamento salva.");
  } catch (e) { feedback(e.message || "Não foi possível salvar pagamento.", true); }
});
document.addEventListener("proxiti-view-changed", event => {
  if (event.detail?.view === "plans") void refresh();
});
document.addEventListener("proxiti-session-ended", () => {
  state.data = null; state.epoch++;
  el("plans-package-list").replaceChildren();
  el("plans-grant-list").replaceChildren();
});
})();
