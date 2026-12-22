(() => {
  "use strict";
  // Sala de agentes (lote 3): departamentos derivados (lote 2) + fila única
  // de decisões, histórico e controle real atrás das tabelas agent_*.
  // Sem as tabelas, a fila mostra itens derivados reais com ação para a
  // tela de origem, o histórico declara que ainda não começou e os
  // interruptores ficam desabilitados com o motivo — nada finge funcionar.
  // Com as tabelas, decidir e ligar/desligar gravam via RPC admin-only e
  // nada externo é enviado: aprovar registra a aprovação; o envio continua
  // manual, item a item, na tela de origem.
  const el = id => document.getElementById(id);
  const root = el("ops-agents");
  const model = window.PROXITI_AGENTS_MODEL;
  if (!root || !model) return;
  let epoch = 0;
  let loading = false;
  let acting = false;

  const session = () => window.PROXITI_ACTIVE_SESSION;
  const isAdmin = () => session()?.profile?.role === "administrator" &&
    session()?.profile?.status === "active" && !!session()?.client && !!session()?.user;
  const make = (tag, text = "", cls = "") => {
    const node = document.createElement(tag);
    if (text !== "") node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  };
  const probe = promise => Promise.resolve(promise)
    .then(result => result.error
      ? { data: null, state: model.classifyBackendError(result.error) }
      : { data: result.data, state: "ok" })
    .catch(() => ({ data: null, state: "error" }));
  const stamp = ms => ms === null || ms === undefined ? "" :
    new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const agentName = key =>
    model.catalog().find(item => item.key === key)?.name || key;

  function feedback(text) {
    el("agents-action-feedback").textContent = text;
  }

  // ---- Fila única de decisões ----
  function renderDecisions(derived, tableItems, tableState) {
    const host = el("agents-decisions");
    host.replaceChildren();
    const note = el("agents-decisions-note");
    const items = [...(tableItems || []), ...derived];
    if (tableState === "missing") {
      note.textContent = "Itens derivados dos dados que já existem (rascunho no chamado, " +
        "proposta em rascunho, pagamento declarado). A ação leva à tela de origem: " +
        "nenhuma aprovação é registrada aqui enquanto o pacote SQL não for aplicado.";
    } else if (tableState === "error") {
      note.textContent = "Não foi possível ler a fila registrada agora; abaixo, só os itens derivados.";
    } else {
      note.textContent = "Aprovar registra sua aprovação e o histórico; nada é enviado " +
        "automaticamente. O envio continua seu, item a item, na tela de origem.";
    }
    if (!items.length) {
      host.append(make("p",
        "Fila vazia: nenhum rascunho, proposta em rascunho ou pagamento declarado aguardando você.",
        "agents-empty"));
      return;
    }
    for (const item of items) {
      const card = make("article", "", "agents-decision");
      const top = make("div", "", "agents-decision-top");
      top.append(make("strong", item.title),
        make("span", item.kindLabel, "agents-chip agents-kind"));
      card.append(top);
      const meta = [agentName(item.agentKey),
        item.origin === "derived" ? "derivado · decisão ainda não registrada" : "registrado na fila",
        item.at ? stamp(item.at) : "",
        item.ageDays > 0 ? "há " + item.ageDays + " dia(s)" : ""]
        .filter(Boolean).join(" · ");
      card.append(make("p", meta, "agents-last"));
      if (item.detail) card.append(make("p", item.detail, "agents-does"));
      if (item.text) card.append(make("blockquote", item.text, "agents-decision-text"));
      for (const flag of item.flags || [])
        card.append(make("p", "Guardião de honestidade: " + flag + ".", "agents-flag"));
      const actions = make("div", "", "agents-actions");
      if (item.origin === "table") {
        const approve = make("button", "Aprovar", "primary");
        approve.type = "button";
        approve.addEventListener("click", () => void decide(item, "approve", null));
        const edit = make("button", "Editar e aprovar", "secondary");
        edit.type = "button";
        const discard = make("button", "Descartar", "secondary");
        discard.type = "button";
        const editor = make("div", "", "agents-editor");
        editor.hidden = true;
        const area = make("textarea", "", "agents-editor-text");
        area.value = item.text || "";
        area.rows = 5;
        area.setAttribute("aria-label", "Texto editado da decisão");
        const saveEdit = make("button", "Salvar edição e aprovar", "primary");
        saveEdit.type = "button";
        saveEdit.addEventListener("click", () => {
          if (!area.value.trim()) { feedback("A edição não pode ficar vazia."); return; }
          void decide(item, "edit", area.value.trim());
        });
        editor.append(area, saveEdit);
        edit.addEventListener("click", () => { editor.hidden = !editor.hidden; });
        discard.addEventListener("click", () => {
          if (discard.dataset.confirm !== "1") {
            discard.dataset.confirm = "1";
            discard.textContent = "Confirmar descarte";
            return;
          }
          void decide(item, "discard", null);
        });
        actions.append(approve, edit, discard);
        card.append(actions, editor);
      } else if (item.view) {
        const open = make("button", "Abrir na tela de origem", "primary");
        open.type = "button";
        open.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(item.view));
        actions.append(open);
        card.append(actions);
      }
      if (item.origin === "table" && item.view) {
        const open = make("button", "Ver origem", "secondary");
        open.type = "button";
        open.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(item.view));
        actions.append(open);
      }
      host.append(card);
    }
  }

  async function decide(item, action, editedText) {
    if (!isAdmin() || acting) return;
    acting = true;
    feedback("Registrando decisão…");
    try {
      const { error } = await session().client.rpc("proxiti_agent_decide", {
        p_decision_id: item.id, p_action: action, p_edited_text: editedText
      });
      if (error) throw error;
      feedback(action === "discard"
        ? "Item descartado e registrado no histórico. Nada foi enviado."
        : "Aprovação registrada no histórico. Nada foi enviado: conclua o envio na tela de origem.");
      await load();
    } catch {
      feedback("Não foi possível registrar a decisão agora. Nada foi alterado; tente atualizar a leitura.");
    } finally {
      acting = false;
    }
  }

  // ---- Lote 4: rotinas reais derivadas a cada leitura ----
  // Saída útil sem persistir e sem enviar: lista acionável, checklist
  // preenchido e rascunho estruturado para copiar. Aprovar/enviar
  // continua item a item, na tela de origem.
  function renderRoutines(routines) {
    const host = el("agents-routines");
    host.replaceChildren();
    for (const item of routines || []) {
      const card = make("details", "", "agents-routine");
      if (item.state === "working") card.open = true;
      const head = make("summary", "", "agents-routine-head");
      head.append(make("strong", item.title),
        make("span", item.stateLabel, "agents-chip agents-state-" + item.state));
      card.append(head, make("p", item.headline, "agents-pending"),
        make("p", agentName(item.agentKey) + " · rotina derivada dos registros, refeita a cada leitura",
          "agents-last"));
      if (item.lines.length) {
        const list = make("ul", "", "agents-routine-lines");
        for (const entry of item.lines) {
          const row = make("li", "", "agents-routine-line agents-sev-" + entry.severity);
          if (entry.view) {
            const button = make("button", entry.text, "agents-routine-link");
            button.type = "button";
            button.title = "Abrir a tela de origem";
            button.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(entry.view));
            row.append(button);
          } else row.append(make("span", entry.text));
          list.append(row);
        }
        card.append(list);
      }
      if (item.checklist) {
        const list = make("ul", "", "agents-checklist");
        for (const check of item.checklist) {
          const mark = check.ok === null ? "Não verificado" : check.ok ? "OK" : "Atenção";
          const row = make("li", "", "agents-check agents-check-" +
            (check.ok === null ? "unknown" : check.ok ? "ok" : "bad"));
          row.append(make("span", mark, "agents-check-mark"),
            make("span", check.label + (check.detail ? " — " + check.detail : "")));
          list.append(row);
        }
        card.append(list);
      }
      if (item.draft) {
        card.append(make("p", item.draftLabel || "Rascunho estruturado", "agents-draft-label"),
          make("pre", item.draft, "agents-draft"));
        const copy = make("button", "Copiar rascunho", "secondary");
        copy.type = "button";
        copy.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(item.draft);
            feedback("Rascunho copiado. Nada foi enviado: revise e envie por você, item a item.");
          } catch {
            feedback("Não foi possível copiar automaticamente; selecione o texto do rascunho manualmente.");
          }
        });
        const actions = make("div", "", "agents-actions");
        actions.append(copy);
        card.append(actions);
      }
      if (item.note) card.append(make("p", item.note, "agents-note"));
      host.append(card);
    }
  }

  // ---- Controle real: pausa geral + liga/desliga por agente ----
  function renderControl(settings, settingsState) {
    const host = el("agents-control");
    host.replaceChildren();
    const available = settingsState === "ok" && settings;
    const paused = available && settings.globalPaused;
    const top = make("div", "", "agents-control-top");
    const label = make("div");
    label.append(make("strong", paused ? "Todos os agentes pausados" : "Pausa geral"),
      make("p", available
        ? (paused
          ? "Nenhuma rotina que consulta o controle pode agir até você retomar."
          : "Pausar bloqueia toda rotina que consulta o controle, sem apagar fila nem histórico.")
        : "Aguardando pacote SQL: sem a tabela agent_settings, nenhum interruptor é exibido como funcional.",
        "agents-does"));
    const button = make("button",
      paused ? "Retomar agentes" : "Pausar todos os agentes",
      paused ? "primary" : "secondary");
    button.type = "button";
    button.disabled = !available;
    if (!available) button.title = "Aguardando pacote SQL";
    button.addEventListener("click", () => void setEnabled("__all__", paused));
    top.append(label, button);
    host.append(top);
    return available ? settings : null;
  }

  async function setEnabled(agentKey, enabled) {
    if (!isAdmin() || acting) return;
    acting = true;
    feedback(agentKey === "__all__"
      ? (enabled ? "Retomando agentes…" : "Pausando todos os agentes…")
      : "Atualizando controle do agente…");
    try {
      const { error } = await session().client.rpc("proxiti_agent_set_enabled", {
        p_agent_key: agentKey, p_enabled: enabled,
        p_reason: enabled ? null : "Desligado pelo Humberto na sala de controle"
      });
      if (error) throw error;
      feedback("Controle atualizado e registrado no histórico.");
      await load();
    } catch {
      feedback("Não foi possível atualizar o controle agora. O estado exibido continua sendo o último lido.");
      await load();
    } finally {
      acting = false;
    }
  }

  function agentToggle(item, settings) {
    const wrap = make("label", "", "agents-toggle");
    const input = make("input");
    input.type = "checkbox";
    const known = settings && settings.byKey[item.key];
    input.checked = known ? known.enabled : false;
    input.disabled = !settings || !known;
    input.setAttribute("aria-label", "Permitir rotinas do agente " + item.name);
    input.addEventListener("change", () => void setEnabled(item.key, input.checked));
    const text = make("span", !settings
      ? "Liga/desliga aguardando pacote SQL"
      : !known ? "Sem linha de controle para este agente"
      : known.enabled ? "Permitido trabalhar" : "Desligado por você");
    wrap.append(input, text);
    return wrap;
  }

  // ---- Histórico de atividade ----
  function renderHistory(activity, activityState) {
    const host = el("agents-history");
    host.replaceChildren();
    if (activityState === "missing") {
      host.append(make("p",
        "O histórico começa quando o pacote SQL for aplicado. " +
        "Nenhuma atividade é inventada antes disso.", "agents-empty"));
      return;
    }
    if (activityState === "error" || !activity) {
      host.append(make("p", "Não foi possível ler o histórico agora.", "agents-empty"));
      return;
    }
    if (!activity.length) {
      host.append(make("p",
        "Histórico ligado e ainda vazio: nenhuma ação de agente registrada até aqui.",
        "agents-empty"));
      return;
    }
    const list = make("ul", "", "agents-history-list");
    for (const entry of activity) {
      const row = make("li", "", "agents-history-row");
      row.append(make("span", stamp(entry.at), "agents-last"),
        make("span", agentName(entry.agentKey), "agents-history-agent"),
        make("span", entry.summary, "agents-history-summary"));
      list.append(row);
    }
    host.append(list);
  }

  // ---- Departamentos (lote 2) com interruptor real quando houver tabela ----
  function render(result, statusText, extra) {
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
    renderDecisions(extra.derived, extra.tableItems, extra.decisionsState);
    renderRoutines(extra.routines);
    const settings = renderControl(extra.settings, extra.settingsState);
    renderHistory(extra.activity, extra.activityState);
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
        row.append(agentToggle(item, settings));
        list.append(row);
      }
      card.append(list);
      host.append(card);
    }
  }

  const idleExtra = state => ({
    derived: [], routines: model.deriveRoutines({ now: Date.now() }),
    tableItems: null, decisionsState: state,
    settings: null, settingsState: state, activity: null, activityState: state
  });

  function renderIdle(statusText) {
    render(model.derive({ now: Date.now() }), statusText, idleExtra("missing"));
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
    el("agents-status").textContent = "Lendo chamados, propostas, fila e controle…";
    try {
      const [tickets, quotes, summary, appointments, reports, tasks, declaredRows, evidenceRows,
        quoteItems, payments, siteContent,
        settingsProbe, decisionsProbe, activityProbe, autoReplyProbe] =
        await Promise.all([
          probe(client.from("support_tickets")
            .select("id,reference,subject,status,created_at,updated_at,muse_escalate,muse_urgency,muse_type,muse_triaged_at,muse_draft")
            .order("created_at", { ascending: false }).limit(100)),
          probe(client.from("commercial_quotes")
            .select("id,reference,ticket_id,status,valid_until,client_notes,issued_at,accepted_at,created_at,updated_at")
            .order("created_at", { ascending: false }).limit(100)),
          probe(client.rpc("proxiti_commercial_summary")),
          probe(client.from("ticket_appointments")
            .select("id,status,starts_at").order("starts_at", { ascending: true }).limit(100)),
          probe(client.from("ticket_reports")
            .select("id,ticket_id,version,finalized,created_at").order("created_at", { ascending: false }).limit(100)),
          probe(client.from("ticket_tasks")
            .select("id,ticket_id,state,updated_at").order("updated_at", { ascending: false }).limit(500)),
          probe(client.from("support_messages")
            .select("id,ticket_id,created_at").ilike("body", "%[pagamento-declarado:%")
            .order("created_at", { ascending: false }).limit(100)),
          probe(client.from("support_messages")
            .select("id,ticket_id,created_at").ilike("body", "%[evidencia:%")
            .order("created_at", { ascending: false }).limit(100)),
          probe(client.from("commercial_quote_items")
            .select("quote_id,quantity,unit_price_cents").limit(500)),
          probe(client.from("commercial_payments")
            .select("quote_id,kind,amount_cents,occurred_at")
            .order("occurred_at", { ascending: false }).limit(500)),
          probe(client.from("site_content")
            .select("content_key,label,value,is_published").order("content_key").limit(50)),
          probe(client.from("agent_settings")
            .select("agent_key,enabled,paused_reason,updated_at").limit(100)),
          probe(client.from("agent_decisions")
            .select("id,agent_key,kind,title,payload,source_type,source_id,status,created_at")
            .eq("status", "pending").order("created_at", { ascending: true }).limit(100)),
          probe(client.from("agent_activity")
            .select("id,agent_key,action,summary,created_at")
            .order("id", { ascending: false }).limit(50)),
          // Lote 5: prova de auto-resposta real. Sonda separada porque a
          // coluna só existe após muse_auto_reply_v1; ausente vira null e
          // o Respondedor segue "bloqueado", sem derrubar os chamados.
          probe(client.from("support_tickets")
            .select("id,muse_auto_replied_at").not("muse_auto_replied_at", "is", null)
            .order("muse_auto_replied_at", { ascending: false }).limit(100))
        ]);
      if (!valid()) return;
      const marker = rows => Array.isArray(rows)
        ? { count: rows.length, latestAt: rows[0]?.created_at || null } : null;
      const failed = [
        ["chamados", tickets], ["propostas", quotes], ["resumo comercial", summary],
        ["agenda", appointments], ["relatórios", reports], ["etapas", tasks],
        ["pagamentos declarados", declaredRows], ["evidências", evidenceRows],
        ["itens de proposta", quoteItems], ["pagamentos registrados", payments],
        ["blocos do site", siteContent]
      ].filter(([, value]) => value.data === null).map(([name]) => name);
      const routineInput = {
        now: Date.now(), tickets: tickets.data, quotes: quotes.data,
        summary: summary.data, appointments: appointments.data,
        reports: reports.data, tasks: tasks.data,
        quoteItems: quoteItems.data, payments: payments.data,
        siteContent: siteContent.data,
        declaredRows: declaredRows.data, evidenceRows: evidenceRows.data
      };
      const now = Date.now();
      const backendMissing = [settingsProbe, decisionsProbe, activityProbe]
        .some(item => item.state === "missing");
      render(model.derive({
        ...routineInput, now,
        declaredPayments: marker(declaredRows.data), evidence: marker(evidenceRows.data),
        autoReplies: Array.isArray(autoReplyProbe.data)
          ? { count: autoReplyProbe.data.length, latestAt: autoReplyProbe.data[0]?.muse_auto_replied_at || null }
          : null
      }), "Leitura às " +
        new Date(now).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) +
        " · até 100 chamados e 100 propostas acessíveis." +
        (backendMissing
          ? " Backend de agentes ainda não aplicado: fila derivada, histórico por começar e controles desabilitados."
          : "") +
        (failed.length
          ? " Fontes indisponíveis nesta leitura (marcadas como não verificadas): " +
            failed.join(", ") + "."
          : ""), {
        derived: model.deriveDecisions({
          now, tickets: tickets.data, quotes: quotes.data, declaredRows: declaredRows.data
        }),
        routines: model.deriveRoutines({ ...routineInput, now }),
        tableItems: model.normalizeDecisions(decisionsProbe.data),
        decisionsState: decisionsProbe.state,
        settings: model.normalizeSettings(settingsProbe.data),
        settingsState: settingsProbe.state,
        activity: model.normalizeActivity(activityProbe.data),
        activityState: activityProbe.state
      });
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
    feedback("");
    renderIdle("Sessão encerrada. Nenhum dado de agente permanece nesta tela.");
  });
  el("agents-refresh").disabled = true;
  renderIdle("Leitura ainda não realizada. Os estados abaixo só são derivados após o login de administrador.");
})();
