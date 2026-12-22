(() => {
  "use strict";
  // Sala de agentes (lote 2): leitura derivada, sem SQL novo e sem gravar
  // nada. Admin-only na navegação e aqui; a trava real continua sendo o RLS.
  const el = id => document.getElementById(id);
  const root = el("ops-agents");
  const model = window.PROXITI_AGENTS_MODEL;
  if (!root || !model) return;
  let epoch = 0;
  let loading = false;

  const session = () => window.PROXITI_ACTIVE_SESSION;
  const isAdmin = () => session()?.profile?.role === "administrator" &&
    session()?.profile?.status === "active" && !!session()?.client && !!session()?.user;
  const make = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    if (text !== "") node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  };
  const read = promise => Promise.resolve(promise)
    .then(result => result.error ? null : result.data)
    .catch(() => null);

  function render(result, statusText) {
    el("agents-status").textContent = statusText;
    const summary = el("agents-summary");
    summary.replaceChildren();
    for (const line of result.summaryLines) {
      const item = make("li");
      const button = make("button", line.text, "agents-summary-line");
      button.type = "button";
      button.title = "Abrir a tela de origem";
      button.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(line.view));
      item.append(button);
      summary.append(item);
    }
    const host = el("agents-departments");
    host.replaceChildren();
    for (const department of result.departments) {
      const card = make("section", "", "agents-department");
      card.setAttribute("aria-label", department.title);
      const head = make("div", "", "agents-department-head");
      const titles = make("div");
      titles.append(make("h3", department.title), make("p", department.subtitle, "ops-muted"));
      const chip = make("span", department.stateLabel,
        "agents-chip agents-state-" + department.state);
      head.append(titles, chip);
      card.append(head, make("p", department.countsText, "agents-counts"));
      const list = make("div", "", "agents-list");
      for (const item of department.agents) {
        const row = make("article", "", "agents-agent");
        const top = make("div", "", "agents-agent-top");
        top.append(make("strong", item.name),
          make("span", item.stateLabel, "agents-chip agents-state-" + item.state));
        row.append(top, make("p", item.does, "agents-does"),
          make("p", item.pending, "agents-pending"),
          make("p", item.lastActivity, "agents-last"),
          make("p", item.lock, "agents-lock"));
        if (item.note) row.append(make("p", item.note, "agents-note"));
        list.append(row);
      }
      card.append(list);
      host.append(card);
    }
  }

  function renderIdle(statusText) {
    render(model.derive({ now: Date.now() }), statusText);
  }

  async function load() {
    if (!isAdmin()) {
      renderIdle("Área restrita à administração. Nenhum dado de agente é exibido para esta conta.");
      return;
    }
    if (loading) return;
    loading = true;
    const current = ++epoch;
    const client = session().client, uid = session().user.id;
    const valid = () => current === epoch && isAdmin() &&
      session().client === client && session().user.id === uid;
    el("agents-refresh").disabled = true;
    el("agents-status").textContent = "Lendo chamados, propostas e registros acessíveis…";
    try {
      const [tickets, quotes, summary, appointments, reports, tasks, declaredRows, evidenceRows] =
        await Promise.all([
          read(client.from("support_tickets")
            .select("id,reference,subject,status,created_at,updated_at,muse_escalate,muse_triaged_at,muse_draft")
            .order("created_at", { ascending: false }).limit(100)),
          read(client.from("commercial_quotes")
            .select("id,reference,ticket_id,status,valid_until,created_at")
            .order("created_at", { ascending: false }).limit(100)),
          read(client.rpc("proxiti_commercial_summary")),
          read(client.from("ticket_appointments")
            .select("id,status,starts_at").order("starts_at", { ascending: true }).limit(100)),
          read(client.from("ticket_reports")
            .select("id,finalized,created_at").order("created_at", { ascending: false }).limit(100)),
          read(client.from("ticket_tasks")
            .select("id,state,updated_at").order("updated_at", { ascending: false }).limit(500)),
          read(client.from("support_messages")
            .select("id,created_at").ilike("body", "%[pagamento-declarado:%")
            .order("created_at", { ascending: false }).limit(100)),
          read(client.from("support_messages")
            .select("id,created_at").ilike("body", "%[evidencia:%")
            .order("created_at", { ascending: false }).limit(100))
        ]);
      if (!valid()) return;
      const marker = rows => Array.isArray(rows)
        ? { count: rows.length, latestAt: rows[0]?.created_at || null } : null;
      const failed = [
        ["chamados", tickets], ["propostas", quotes], ["resumo comercial", summary],
        ["agenda", appointments], ["relatórios", reports], ["etapas", tasks],
        ["pagamentos declarados", declaredRows], ["evidências", evidenceRows]
      ].filter(([, value]) => value === null).map(([name]) => name);
      const now = Date.now();
      render(model.derive({
        now, tickets, quotes, summary, appointments, reports, tasks,
        declaredPayments: marker(declaredRows), evidence: marker(evidenceRows)
      }), "Leitura derivada às " +
        new Date(now).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) +
        " · até 100 chamados e 100 propostas acessíveis." +
        (failed.length
          ? " Fontes indisponíveis nesta leitura (marcadas como não verificadas): " +
            failed.join(", ") + "."
          : ""));
    } finally {
      if (current === epoch) {
        loading = false;
        el("agents-refresh").disabled = !isAdmin();
      }
    }
  }

  el("agents-refresh").addEventListener("click", () => void load());
  document.addEventListener("proxiti-view-changed", event => {
    if (event.detail?.view === "agents") void load();
  });
  document.addEventListener("proxiti-session-ready", () => {
    epoch++;
    el("agents-refresh").disabled = !isAdmin();
    if (!root.hidden) void load();
    else renderIdle(isAdmin()
      ? "Leitura ainda não realizada. Abra a área Agentes para derivar os estados dos dados acessíveis."
      : "Área restrita à administração.");
  });
  document.addEventListener("proxiti-session-ended", () => {
    epoch++; loading = false;
    el("agents-refresh").disabled = true;
    renderIdle("Sessão encerrada. Nenhum dado de agente permanece nesta tela.");
  });
  el("agents-refresh").disabled = true;
  renderIdle("Leitura ainda não realizada. Os estados abaixo só são derivados após o login de administrador.");
})();
