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
const ORGANIZACAO_TIERS = { ate5: 89900, ate12: 149900 };
function friendlyError(error, fallback = "Não foi possível concluir.") {
  const message = String(error?.message || error || "");
  if (/auth session missing|session missing|session.*expired|jwt.*expired|not authenticated|refresh token/i.test(message))
    return "Sessão expirada. Entre novamente no painel e tente de novo.";
  return message || fallback;
}
const lines = value => String(value || "").split("\n").map(x => x.trim()).filter(Boolean);
const statusLabel = { solicitada: "Solicitado · aguardando confirmação", ativa: "Liberado",
  pausada: "Pausado", cancelada: "Cancelado", encerrada: "Encerrado" };
function feedback(text, error = false, loading = false) {
  const node = el("plans-feedback");
  node.textContent = text;
  node.className = "message" + (loading ? " plans-loading" : error ? " error" : " success");
  node.setAttribute("aria-busy", loading ? "true" : "false");
  node.hidden = !text;
}
const pad2 = n => String(n).padStart(2, "0");
function formatPtBrDateTime(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" :
    `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function parsePtBrDateTime(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const m = text.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ ]+(\d{2}):(\d{2}))?$/);
  if (!m) return undefined;
  const [, dd, mm, yyyy, hh = "23", min = "59"] = m;
  const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(min));
  return d.getDate() === Number(dd) && d.getMonth() === Number(mm) - 1 &&
    d.getFullYear() === Number(yyyy) && d.getHours() === Number(hh) &&
    d.getMinutes() === Number(min) ? d : undefined;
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
  el("plans-package-price-cents").value = pkg?.id === "organizacao" ? ORGANIZACAO_TIERS.ate5 : (pkg?.price_cents ?? "");
  el("plans-package-price-cents-12").value = pkg?.id === "organizacao" ? ORGANIZACAO_TIERS.ate12 : "";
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
function selectedPackage() {
  return state.data?.packages?.find(x => x.id === el("plans-grant-plan").value) || null;
}
function syncGrantAmount() {
  const plan = el("plans-grant-plan").value;
  const tier = el("plans-grant-tier");
  const amount = el("plans-grant-amount");
  const hint = el("plans-grant-tier-hint");
  tier.disabled = false;
  if (plan === "organizacao") {
    tier.required = true; tier.setAttribute("aria-disabled", "false");
    if (hint) hint.textContent = "Obrigatória para a Organização; define o valor travado.";
    amount.value = [String(ORGANIZACAO_TIERS.ate5), String(ORGANIZACAO_TIERS.ate12)].includes(tier.value) ? tier.value : "";
  } else {
    tier.required = false; tier.value = ""; tier.setAttribute("aria-disabled", "true");
    if (hint) hint.textContent = "Só se aplica ao plano Organização.";
    amount.value = selectedPackage()?.price_cents ?? "";
  }
}
function resetGrantConfirmation() {
  el("plans-grant-tier").value = "";
  el("plans-grant-payment-status").value = "";
  el("plans-grant-method").value = "";
  el("plans-grant-reference").value = "";
  el("plans-grant-checked").checked = false;
  el("plans-grant-ends").value = "";
  syncGrantAmount();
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
  syncGrantAmount();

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
        } catch (e) { feedback(friendlyError(e, "Não foi possível atualizar."), true); }
      });
      actions.append(b);
    };
    if (grant.status === "solicitada") {
      const release = make("button", "Conferir e liberar", "primary");
      release.type = "button";
      release.addEventListener("click", () => {
        el("plans-grant-customer").value = grant.user_id;
        el("plans-grant-plan").value = grant.plan_id;
        resetGrantConfirmation();
        const requestedTier = [ORGANIZACAO_TIERS.ate5, ORGANIZACAO_TIERS.ate12].includes(Number(grant.amount_cents))
          ? String(Number(grant.amount_cents)) : "";
        if (grant.plan_id === "organizacao" && requestedTier) {
          el("plans-grant-tier").value = requestedTier;
          syncGrantAmount();
        }
        if (grant.ends_at) el("plans-grant-ends").value = formatPtBrDateTime(grant.ends_at);
        (grant.plan_id === "organizacao" && !requestedTier
          ? el("plans-grant-tier") : el("plans-grant-payment-status")).focus();
        feedback(grant.plan_id === "organizacao"
          ? requestedTier
            ? `Faixa e valor preenchidos da solicitação (${money(Number(requestedTier))}). Confira o comprovante e confirme conscientemente antes de liberar.`
            : "A solicitação não trouxe faixa válida. Escolha a faixa (até 5: 89900; até 12: 149900), confira o comprovante e confirme conscientemente antes de liberar."
          : "Confira o comprovante, escolha pagamento/método e confirme conscientemente antes de liberar.");
      });
      actions.append(release);
    }
    if (grant.status === "ativa") { addAction("Pausar", "pausada"); addAction("Encerrar agora", "encerrada"); }
    if (grant.status === "pausada") { addAction("Retomar", "ativa"); addAction("Encerrar agora", "encerrada"); }

    if (grant.plan_id === "diagnostico" && grant.status === "ativa") {
      const form = make("form", "", "plans-diagnostico-form");
      const label = make("label", "Diagnóstico do cliente");
      const select = make("select");
      for (const [value, text] of [["aguardando_material","Aguardando material"],["em_analise","Em análise"],["relatorio_pronto","Relatório pronto"]])
        select.append(new Option(text, value));
      select.value = grant.delivery_status || "aguardando_material";
      label.append(select);
      const reportLabel = make("label", "Relatório final com prioridades");
      const report = make("textarea");
      report.rows = 6;
      report.placeholder = "Escreva o relatório que o cliente verá na Minha PROXITI quando o status for Relatório pronto.";
      report.value = grant.delivery_report || "";
      reportLabel.append(report);
      const save = make("button", "Salvar status/relatório", "primary");
      save.type = "submit";
      form.append(label, reportLabel, save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (select.value === "relatorio_pronto" && !report.value.trim()) {
          feedback("Para marcar Relatório pronto, escreva o relatório final com prioridades.", true);
          report.focus(); return;
        }
        try {
          state.data = await rpc("proxiti_admin_update_diagnostico", {
            p_grant: grant.id, p_delivery_status: select.value, p_delivery_report: report.value.trim() || null
          });
          render(); feedback("Diagnóstico do cliente atualizado.");
        } catch (e) { feedback(friendlyError(e, "Não foi possível atualizar o Diagnóstico. Aplique a migração V24 no Supabase."), true); }
      });
      row.append(form);
    }

    if (grant.plan_id === "essencial" && ["ativa","pausada"].includes(grant.status)) {
      const reviews=(data.essencial_reviews||[]).filter(r=>r.grant_id===grant.id);
      const latest=reviews[0]||null;
      const form = make("form", "", "plans-diagnostico-form plans-essencial-form");
      const label = make("label", "Revisão mensal do Essencial");
      const select = make("select");
      for (const [value, text] of [["agendada","Revisão agendada"],["em_revisao","Em revisão"],["relatorio_pronto","Relatório pronto"]])
        select.append(new Option(text, value));
      select.value = latest?.status || "agendada";
      label.append(select);
      const reportLabel = make("label", "Relatório da revisão mensal");
      const report = make("textarea");
      report.rows = 6;
      report.placeholder = "Escreva o relatório que o cliente verá na Minha PROXITI quando o status for Relatório pronto.";
      report.value = latest?.report || "";
      reportLabel.append(report);
      const history = make("small", reviews.length
        ? "Histórico: "+reviews.map(r=>r.status+" · "+new Date(r.reviewed_at||r.updated_at||r.created_at).toLocaleDateString("pt-BR")).join(" | ")
        : "Nenhuma revisão registrada ainda.", "plans-muted");
      const save = make("button", latest ? "Salvar revisão" : "Registrar revisão", "primary");
      save.type = "submit";
      const add = make("button", "Nova revisão mensal", "secondary");
      add.type = "button";
      let reviewId = latest?.id || null;
      add.addEventListener("click", () => {
        reviewId = null; select.value = "agendada"; report.value = "";
        save.textContent = "Registrar revisão"; select.focus();
      });
      form.append(label, reportLabel, history, save, add);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (select.value === "relatorio_pronto" && !report.value.trim()) {
          feedback("Para marcar Relatório pronto, escreva o relatório da revisão mensal.", true);
          report.focus(); return;
        }
        try {
          state.data = await rpc("proxiti_admin_update_essencial_review", {
            p_grant: grant.id, p_status: select.value,
            p_report: report.value.trim() || null, p_review: reviewId
          });
          render(); feedback("Revisão mensal do Essencial atualizada.");
        } catch (e) { feedback(friendlyError(e, "Não foi possível atualizar a revisão. Aplique a migração V25 no Supabase."), true); }
      });
      row.append(form);
    }
    if (grant.plan_id === "organizacao" && ["ativa","pausada"].includes(grant.status)) {
      const items = [["contas","Contas"],["acessos","Acessos"],["arquivos","Arquivos"],
        ["backup","Backup"],["responsaveis","Responsáveis"],["vencimentos","Vencimentos"]];
      const saved = {};
      for (const item of data.organizacao_items || [])
        if (item.grant_id === grant.id) saved[item.item_key] = item.status;
      const form = make("form", "", "plans-diagnostico-form plans-organizacao-form");
      form.append(make("strong", "Checklist da Organização (14 dias)"));
      const selects = {};
      for (const [key, name] of items) {
        const label = make("label", name);
        const select = make("select");
        for (const [value, text] of [["pendente","Pendente"],["em_andamento","Em andamento"],["conferido","Conferido"]])
          select.append(new Option(text, value));
        select.value = saved[key] || "pendente";
        selects[key] = select;
        label.append(select);
        form.append(label);
      }
      const finalLabel = make("label", "Conferência final");
      const finalCheck = make("textarea");
      finalCheck.rows = 5;
      finalCheck.placeholder = "Resultado da conferência item por item que o cliente verá na Minha PROXITI.";
      finalCheck.value = grant.organizacao_final_check || "";
      finalLabel.append(finalCheck);
      const careLabel = make("label", "Próximos cuidados");
      const nextCare = make("textarea");
      nextCare.rows = 4;
      nextCare.placeholder = "Cuidados depois da organização, para o cliente acompanhar na Minha PROXITI.";
      nextCare.value = grant.organizacao_next_care || "";
      careLabel.append(nextCare);
      const save = make("button", "Salvar checklist/status", "primary");
      save.type = "submit";
      form.append(finalLabel, careLabel, save);
      form.addEventListener("submit", async event => {
        event.preventDefault();
        const payload = {};
        for (const [key] of items) payload[key] = selects[key].value;
        try {
          state.data = await rpc("proxiti_admin_update_organizacao", {
            p_grant: grant.id, p_items: payload,
            p_final_check: finalCheck.value.trim() || null,
            p_next_care: nextCare.value.trim() || null
          });
          render(); feedback("Checklist da Organização atualizado.");
        } catch (e) { feedback(friendlyError(e, "Não foi possível atualizar a Organização. Aplique a migração V26 no Supabase."), true); }
      });
      row.append(form);
    }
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
  root.setAttribute("aria-busy", "true");
  feedback("Consultando pacotes, clientes e concessões…", false, true);
  try {
    const data = await rpc("proxiti_admin_package_state");
    if (epoch !== state.epoch) return;
    state.data = data;
    render();
    feedback("Pacotes e clientes atualizados.");
  } catch (e) {
    const message = friendlyError(e);
    feedback(message.startsWith("Sessão expirada") ? message : "Planos não verificados. Aplique a migração V22 no Supabase e tente de novo. " + message, true);
  } finally { state.loading = false; root.setAttribute("aria-busy", "false"); }
}
el("plans-grant-plan").addEventListener("change", () => { resetGrantConfirmation(); });
el("plans-grant-tier").addEventListener("change", () => {
  if (el("plans-grant-plan").value !== "organizacao" && el("plans-grant-tier").value) {
    el("plans-grant-tier").value = "";
    feedback("A faixa só se aplica ao plano Organização.", true);
  }
  syncGrantAmount();
});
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
  if (payload.id === "organizacao") {
    const tier12 = Number(el("plans-package-price-cents-12").value);
    if (payload.price_cents !== ORGANIZACAO_TIERS.ate5 || tier12 !== ORGANIZACAO_TIERS.ate12) {
      feedback("Organização exige duas faixas em centavos: 89900 até 5 pessoas e 149900 até 12 pessoas.", true); return;
    }
    payload.price_label = "R$ 899 até 5 pessoas · R$ 1.499 até 12";
  }
  try {
    state.data = await rpc("proxiti_admin_save_package", { p_package: payload });
    render(); fillPackageForm(state.data.packages.find(x => x.id === payload.id));
    feedback("Pacote salvo. Novas liberações usam esta versão; concessões antigas mantêm a foto contratada.");
  } catch (e) { feedback(friendlyError(e, "Não foi possível salvar o pacote."), true); }
});
el("plans-grant-form").addEventListener("submit", async event => {
  event.preventDefault();
  const customer = el("plans-grant-customer").value;
  const plan = el("plans-grant-plan").value;
  if (!customer || !plan) { feedback("Escolha cliente e plano.", true); return; }
  syncGrantAmount();
  const paymentStatus = el("plans-grant-payment-status").value;
  const method = el("plans-grant-method").value;
  const reference = el("plans-grant-reference").value.trim();
  const amount = Number(el("plans-grant-amount").value);
  if (plan === "organizacao" && ![ORGANIZACAO_TIERS.ate5, ORGANIZACAO_TIERS.ate12].includes(amount)) {
    feedback("Escolha a faixa da Organização: 89900 até 5 pessoas ou 149900 até 12 pessoas.", true); return;
  }
  if (!paymentStatus) { feedback("Escolha conscientemente se o pagamento foi confirmado ou sem cobrança.", true); return; }
  if (paymentStatus === "confirmado" && !method) { feedback("Escolha o método do pagamento confirmado.", true); return; }
  if (paymentStatus === "confirmado" && !reference) { feedback("Informe a referência do comprovante conferido.", true); return; }
  if (!el("plans-grant-checked").checked) { feedback("Confirme que conferiu o comprovante ou registrou conscientemente sem cobrança.", true); return; }
  const endsAt = parsePtBrDateTime(el("plans-grant-ends").value);
  if (endsAt === undefined) { feedback("Data de término inválida. Use dd/mm/aaaa hh:mm, por exemplo 31/01/2027 23:59.", true); el("plans-grant-ends").focus(); return; }
  if (!window.confirm("Liberar este plano agora para o cliente escolhido?")) return;
  try {
    state.data = await rpc("proxiti_admin_grant_plan", {
      p_user: customer, p_plan: plan,
      p_payment_method: paymentStatus === "confirmado" ? method : null,
      p_payment_reference: reference || null,
      p_amount_cents: amount,
      p_ends_at: endsAt ? endsAt.toISOString() : null,
      p_payment_status: paymentStatus,
    });
    render(); resetGrantConfirmation(); feedback("Plano liberado. O conteúdo já aparece na Minha PROXITI do cliente.");
  } catch (e) { feedback(friendlyError(e, "Não foi possível liberar."), true); }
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
  } catch (e) { feedback(friendlyError(e, "Não foi possível salvar pagamento."), true); }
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
