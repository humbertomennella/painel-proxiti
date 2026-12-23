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
  let selectedSector = (() => { try { return sessionStorage.getItem("proxiti-selected-sector") || "atendimento"; } catch { return "atendimento"; } })();
  let lastRender = null;
  // Tomada manual local: vale nesta dashboard/navegador enquanto o
  // controle registrado no servidor estiver aguardando desbloqueio.
  // Nunca é apresentada como gravação no servidor.
  const localControlKey = () => "proxiti-sector-manual-" + (session()?.user?.id || "guest");
  const readLocalControl = () => {
    try { return JSON.parse(localStorage.getItem(localControlKey()) || "{}"); }
    catch { return {}; }
  };
  const writeLocalControl = value => {
    try { localStorage.setItem(localControlKey(), JSON.stringify(value)); } catch {}
  };
  const manualRecord = () => ({
    by: session()?.profile?.full_name || session()?.profile?.name ||
      session()?.user?.email || "operador da Central",
    at: new Date().toISOString()
  });
  const sectorOfAgent = key => model.catalog().find(item => item.key === key)?.department;
  function manualPauseFor(agentKey, settings) {
    const local = readLocalControl();
    const sector = sectorOfAgent(agentKey);
    if (local.sectors?.[sector]?.paused) return { scope: "setor", ...local.sectors[sector] };
    if (local.agents?.[agentKey]?.paused) return { scope: "agente", ...local.agents[agentKey] };
    const known = settings?.byKey?.[agentKey];
    if (settings?.globalPaused) return { scope: "pausa geral", by: "controle registrado", at: null };
    if (known && !known.enabled) return { scope: "agente", by: "controle registrado",
      at: known.updatedAt, reason: known.reason };
    return null;
  }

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
      ? { data: null, state: model.classifyBackendError(result.error),
          status: Number(result.error.status) || null,
          code: String(result.error.code || "") }
      : { data: result.data, state: "ok", status: null, code: "" })
    .catch(() => ({ data: null, state: "error", status: null, code: "" }));
  const stamp = ms => ms === null || ms === undefined ? "" :
    new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const agentName = key =>
    model.catalog().find(item => item.key === key)?.name || key;

  function feedback(text) {
    el("agents-action-feedback").textContent = text;
  }

  // ---- Precisa de você: decisões em linguagem humana ----
  const isTestItem = item => /teste/i.test(item.title || "");
  function decisionCard(item) {
    const card = make("article", "", "agents-decision" + (isTestItem(item) ? " agents-decision-test" : ""));
    card.append(make("strong", item.title.replace(/^TESTE — IGNORAR:\s*/i, ""), "agents-decision-title"));
    if (item.detail) card.append(make("p", item.detail, "agents-does"));
    if (item.text) card.append(make("blockquote", item.text, "agents-decision-text"));
    for (const flag of item.flags || [])
      card.append(make("p", "Atenção antes de aprovar: " + flag + ".", "agents-flag"));
    card.append(make("p", item.origin === "table"
      ? "Aprovar só registra sua decisão aqui; nada é enviado. Descartar tira o item da fila."
      : "Abrir leva à tela onde você resolve. Ocultar só esconde o cartão agora; ele volta enquanto existir lá.",
      "agents-consequence"));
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
      const open = make("button",
        item.view === "commercial" ? "Abrir proposta" : "Abrir chamado", "primary");
      open.type = "button";
      open.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(item.view));
      const hide = make("button", "Ocultar nesta leitura", "secondary");
      hide.type = "button";
      hide.title = "Só esconde o cartão agora; não registra decisão nem descarta o item";
      hide.addEventListener("click", () => {
        card.remove();
        feedback("Item ocultado só nesta leitura. Nada foi aprovado, descartado ou registrado: " +
          "ele volta na próxima leitura enquanto existir na origem.");
      });
      actions.append(open, hide);
      card.append(actions);
    }
    if (item.origin === "table" && item.view) {
      const open = make("button", "Ver origem", "secondary");
      open.type = "button";
      open.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(item.view));
      actions.append(open);
    }
    const tech = make("details", "", "agents-tech");
    tech.append(make("summary", "Detalhe técnico"),
      make("p", [item.kindLabel, agentName(item.agentKey),
        item.origin === "derived" ? "derivado dos registros; decisão ainda não registrada" : "registrado na fila",
        item.at ? stamp(item.at) : "",
        item.ageDays > 0 ? "há " + item.ageDays + " dia(s)" : ""]
        .filter(Boolean).join(" · "), "agents-last"));
    card.append(tech);
    return card;
  }

  function renderDecisions(derived, tableItems, tableState, counts) {
    const host = el("agents-decisions");
    const testHost = el("agents-test-decisions");
    host.replaceChildren();
    testHost.replaceChildren();
    const note = el("agents-decisions-note");
    const items = model.mergeDecisions(tableItems, derived);
    const real = items.filter(item => !isTestItem(item));
    const tests = items.filter(isTestItem);
    const registered = tableState === "ok" ? (tableItems || []).length : null;
    if (tableState === "ok") {
      note.textContent = "Fila registrada lida: " + registered +
        " item(ns) aguardando decisão · " + derived.length + " derivado(s). " +
        "Aprovar registra sua aprovação e o histórico; nada é enviado " +
        "automaticamente. O envio continua seu, item a item, na tela de origem.";
    } else {
      note.textContent = "Fila registrada " + model.backendStateText(tableState) +
        " Acima, só os " + derived.length + " item(ns) derivado(s) dos dados " +
        "que já existem; a ação leva à tela de origem e nenhuma aprovação é " +
        "registrada aqui enquanto a fila registrada não for lida.";
    }
    note.textContent += " Esta fila é de decisões aguardando aprovação; \u201cnão lidas\u201d do Início/Dashboard é outra contagem (chamados novos/respostas), não soma com esta.";
    if (counts) {
      note.textContent += " Fila única: " + items.length +
        " decisão(ões) aguardando você aqui · " + counts.unlockItems +
        " bloqueio(s) aguardando desbloqueio em " + counts.departmentsWithUnlock +
        " setor(es) · " + counts.blockedAgents + " agente(s) bloqueado(s) de " +
        counts.agents + ". Bloqueio é a dependência externa; agente bloqueado é quem " +
        "não roda por causa dela — um bloqueio pode travar vários agentes, por isso os números diferem.";
    }
    el("agents-decisions-summary").textContent = "Como esta fila funciona";
    const testBox = el("agents-test-box");
    testBox.hidden = !tests.length;
    el("agents-test-summary").textContent = tests.length === 1
      ? "1 item de teste, separado das decisões reais"
      : tests.length + " itens de teste, separados das decisões reais";
    if (!real.length) {
      host.append(make("p", tableState === "ok"
        ? "Nada esperando você agora."
        : "Nenhum item dos registros agora — mas a fila não foi lida. Não conclua que há zero decisões.",
        "agents-empty"));
    }
    for (const item of real) host.append(decisionCard(item));
    for (const item of tests) testHost.append(decisionCard(item));
    return { real, tests, items };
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
  function renderRoutines(routines, settings) {
    const host = el("agents-routines");
    host.replaceChildren();
    for (const item of routines || []) {
      const manual = manualPauseFor(item.agentKey, settings);
      if (manual) item = { ...item, state: "offline", stateLabel: "Pausado manualmente",
        headline: "Tomada manual ativa (" + manual.scope + "): nenhuma rotina deste agente age nesta dashboard. " +
          "A operação manual continua nas telas do setor.",
        lines: [], checklist: null, draft: null,
        note: "Pausado por " + manual.by + (manual.at ? " em " + stamp(Date.parse(manual.at)) : "") +
          ". Retome pelo interruptor do setor ou do agente." };
      const card = make("details", "", "agents-routine");
      if (item.state === "working") card.open = true;
      const head = make("summary", "", "agents-routine-head");
      head.append(make("strong", item.title),
        make("span", item.stateLabel, "agents-chip agents-state-" + item.state));
      card.append(head, make("p", item.headline, "agents-pending"),
        make("p", agentName(item.agentKey) +
          " · última leitura: " + stamp(item.readAt) +
          " · roda ao abrir/atualizar a sala; não executa sozinha em segundo plano",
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
        : "Controle registrado no servidor " + model.backendStateText(settingsState) +
          " Os interruptores de setor/agente abaixo valem como tomada manual local nesta dashboard e neste navegador; não são gravação no servidor.",
        "agents-does"));
    const button = make("button",
      paused ? "Retomar agentes" : "Pausar todos os agentes",
      paused ? "primary" : "secondary");
    button.type = "button";
    button.disabled = !available;
    if (!available) button.title = "Controle não verificado nesta leitura";
    button.addEventListener("click", () => void setEnabled("__all__", paused));
    top.append(label, button);
    host.append(top);
    return available ? settings : null;
  }

  async function setEnabled(agentKey, enabled, quiet = false) {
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
      if (!quiet) {
        feedback("Controle atualizado e registrado no histórico.");
        await load();
      }
    } catch {
      feedback("Não foi possível atualizar o controle agora. O estado exibido continua sendo o último lido.");
      await load();
    } finally {
      acting = false;
    }
  }

  function rerender() {
    if (lastRender) render(lastRender.result, lastRender.statusText, lastRender.extra);
  }

  async function setSectorEnabled(department, enabled, settings) {
    if (!settings) {
      const local = readLocalControl();
      local.sectors = local.sectors || {};
      if (enabled) delete local.sectors[department.key];
      else local.sectors[department.key] = { paused: true, ...manualRecord() };
      writeLocalControl(local);
      feedback(enabled
        ? "Setor " + department.title + " retomado nesta dashboard. Controle registrado no servidor continua aguardando desbloqueio."
        : "Setor " + department.title + " pausado manualmente nesta dashboard/navegador. Nenhum agente do setor age aqui; operação manual continua. Não foi gravado no servidor.");
      rerender();
      return;
    }
    for (const item of department.agents) await setEnabled(item.key, enabled, true);
    feedback("Controle do setor " + department.title + " atualizado no servidor e registrado no histórico.");
    await load();
  }

  function sectorToggle(department, settings) {
    const local = readLocalControl();
    const localPaused = !!local.sectors?.[department.key]?.paused;
    const serverPaused = settings && department.agents.every(item =>
      settings.byKey[item.key] && !settings.byKey[item.key].enabled);
    const paused = localPaused || serverPaused || settings?.globalPaused;
    const wrap = make("label", "", "agents-toggle agents-sector-toggle");
    const input = make("input");
    input.type = "checkbox";
    input.checked = !paused;
    input.disabled = !!settings?.globalPaused;
    input.setAttribute("aria-label", "Permitir agentes do setor " + department.title);
    input.addEventListener("change", () => void setSectorEnabled(department, input.checked, settings));
    const record = local.sectors?.[department.key];
    const label = make("span", paused ? "Pausado" : "Ligado");
    label.title = settings?.globalPaused
      ? "Setor pausado pela pausa geral registrada"
      : paused
        ? "Setor pausado manualmente" + (record ? " por " + record.by + " em " + stamp(Date.parse(record.at)) : " no controle registrado") +
          " · tomada manual: nenhum agente do setor age; operação manual continua"
        : "Agentes do setor permitidos" + (settings ? " pelo controle registrado" :
          " · interruptor local nesta dashboard/navegador, sem gravação no servidor enquanto o controle registrado aguarda desbloqueio");
    wrap.append(input, label);
    return wrap;
  }

  function agentToggle(item, settings) {
    // Interruptor nunca ativa agente bloqueado/offline; só permite ou
    // bloqueia rotina que consulta o controle. Sem servidor, a pausa é
    // local e declarada como local.
    const wrap = make("label", "", "agents-toggle");
    const input = make("input");
    input.type = "checkbox";
    const known = settings && settings.byKey[item.key];
    const manual = manualPauseFor(item.key, settings);
    const blocked = item.state === "blocked" || item.state === "offline";
    input.checked = !manual && !blocked && (known ? known.enabled : true);
    input.disabled = blocked || !!settings?.globalPaused ||
      manual?.scope === "setor";
    input.setAttribute("aria-label", "Permitir rotinas do agente " + item.name);
    input.addEventListener("change", async () => {
      if (settings && known) { await setEnabled(item.key, input.checked); return; }
      const local = readLocalControl();
      local.agents = local.agents || {};
      if (input.checked) delete local.agents[item.key];
      else local.agents[item.key] = { paused: true, ...manualRecord() };
      writeLocalControl(local);
      feedback(input.checked
        ? "Agente " + item.name + " retomado nesta dashboard."
        : "Agente " + item.name + " pausado manualmente nesta dashboard/navegador. Não foi gravado no servidor.");
      rerender();
    });
    const text = make("span", blocked ? "Travado" : manual ? "Pausado" : "Ligado");
    text.title = blocked
      ? "Agente bloqueado/offline: o interruptor não liga este agente"
      : manual
        ? "Pausado manualmente (" + manual.scope + ") por " + manual.by +
          (manual.at ? " em " + stamp(Date.parse(manual.at)) : "") +
          (manual.scope === "setor" ? " · retome pelo interruptor do setor" : "")
        : known ? "Permitido trabalhar pelo controle registrado" +
            (known.updatedAt ? " · desde " + stamp(Date.parse(known.updatedAt)) : "")
        : "Permitido trabalhar · pausa local disponível nesta dashboard/navegador, sem gravação no servidor enquanto o controle registrado aguarda desbloqueio";
    wrap.append(input, text);
    return wrap;
  }

  // ---- Histórico de atividade ----
  function renderHistory(activity, activityState) {
    const host = el("agents-history");
    host.replaceChildren();
    if (activityState !== "ok" || !activity) {
      host.append(make("p",
        "Histórico " + model.backendStateText(activityState) +
        " Nenhuma atividade é inventada nem afirmada como zero antes da leitura.",
        "agents-empty"));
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
        make("span", (entry.actionLabel && entry.actionLabel !== entry.summary
          ? entry.actionLabel + " — " : "") + entry.summary +
          (entry.object ? " · " + entry.object : "") +
          (entry.outcome ? " · resultado: " + entry.outcome : "") +
          (entry.evidence ? " · " + entry.evidence : ""), "agents-history-summary"));
      list.append(row);
    }
    host.append(list);
  }

  // Alertas recolhidos, sem repetir o que já está em Precisa de você.
  function renderAlerts(alerts, decisions) {
    const host = el("agents-alerts");
    host.replaceChildren();
    const summary = el("agents-alerts-summary");
    if (!alerts) {
      summary.textContent = "Alertas";
      host.append(make("p", "Alertas ainda não conferidos nesta leitura.", "agents-empty"));
      return;
    }
    const inQueue = new Set((decisions || [])
      .flatMap(item => String(item.title).match(/#\d+/g) || []));
    const shown = alerts.filter(alert => {
      const refs = String(alert.text).match(/#\d+/g) || [];
      return !refs.length || !refs.every(ref => inQueue.has(ref));
    });
    summary.textContent = shown.length
      ? "Alertas (" + shown.length + " fora da fila acima)"
      : "Alertas — nada além do que já está acima";
    if (!shown.length) {
      host.append(make("p", "Nenhum alerta novo: o que está parado ou vencido já aparece em Precisa de você.", "agents-empty"));
      return;
    }
    const list = make("ul", "", "agents-alerts-list");
    for (const alert of shown) {
      const row = make("li", "", "agents-alert-line agents-sev-" + alert.severity);
      if (alert.view) {
        const button = make("button", alert.text, "agents-alert-link");
        button.type = "button";
        button.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(alert.view));
        row.append(button);
      } else row.append(make("span", alert.text));
      list.append(row);
    }
    host.append(list);
  }

  // Travado: uma linha na primeira tela, detalhe recolhido por setor.
  function renderBlocked(departments, counts) {
    const host = el("agents-blocked");
    host.replaceChildren();
    const line = el("agents-blocked-line");
    if (!counts || !counts.unlockItems) {
      line.textContent = "Nada travado esperando desbloqueio.";
      return;
    }
    line.textContent = counts.unlockItems + " coisas travadas em " +
      counts.departmentsWithUnlock + " setores. Nenhuma se resolve com clique aqui; abra abaixo para ver quem destrava cada uma.";
    for (const department of departments) {
      if (!department.unlock?.length) continue;
      const group = make("div", "", "agents-blocked-group");
      group.append(make("strong", department.title.replace(" — site + Instagram @proxi_ti", "")));
      const list = make("ul", "", "agents-blocked-list");
      for (const entry of department.unlock) {
        const row = make("li");
        row.append(make("span", entry.item.split(" (")[0] + ". "),
          make("span", "Quem destrava: " + entry.owner + ".", "agents-last"));
        list.append(row);
      }
      group.append(list);
      host.append(group);
    }
  }

  // ---- Departamentos (lote 2) com interruptor real quando houver tabela ----
  const STATE_WORD = { working: "Trabalhando", ready: "Pronto",
    blocked: "Travado", offline: "Desligado", unverified: "Incerto" };

  function render(result, statusText, extra) {
    try { selectedSector = sessionStorage.getItem("proxiti-selected-sector") || selectedSector; } catch {}
    lastRender = { result, statusText, extra };
    el("agents-status").textContent = statusText;
    const summary = el("agents-summary");
    summary.replaceChildren();
    for (const line of result.summaryLines) {
      const item = make("li", "", "agents-summary-item");
      const button = make("button", line.text, "agents-summary-line");
      button.type = "button";
      button.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(line.view));
      item.append(button);
      summary.append(item);
    }
    const queue = renderDecisions(extra.derived, extra.tableItems,
      extra.decisionsState, result.counts);
    renderAlerts(extra.alerts, queue.items);
    renderBlocked(result.departments, result.counts);
    const settings = renderControl(extra.settings, extra.settingsState);
    renderRoutines(extra.routines, settings);
    renderHistory(extra.activity, extra.activityState);

    // Topo: uma frase e um próximo passo.
    const nowLine = el("agents-now"), nextLine = el("agents-next-step");
    if (extra.decisionsState !== "ok" && !queue.real.length) {
      nowLine.textContent = "Não consegui ler a fila agora, então não dá para dizer que está tudo resolvido.";
      nextLine.textContent = "Próximo passo: atualizar a leitura.";
    } else if (queue.real.length) {
      nowLine.textContent = queue.real.length === 1
        ? "1 coisa precisa de você agora."
        : queue.real.length + " coisas precisam de você agora.";
      nextLine.textContent = "Comece por: " + queue.real[0].title + ".";
    } else {
      nowLine.textContent = "Nada precisa de você agora.";
      nextLine.textContent = result.counts?.unlockItems
        ? "O resto está travado esperando desbloqueio, abaixo."
        : "Os setores estão trabalhando ou prontos, abaixo.";
    }
    el("agents-counts-line").textContent =
      "Toque num setor para abrir. Desligar um setor pausa os agentes dele; o trabalho manual continua.";

    const allDecisions = queue.items;
    const sectorNav = el("agents-sector-nav");
    sectorNav.replaceChildren();
    if (!result.departments.some(d => d.key === selectedSector))
      selectedSector = result.departments[0]?.key;
    for (const department of result.departments) {
      const row = make("div", "", "agents-sector-row");
      const button = make("button", "", "agents-sector-tab");
      button.type = "button";
      button.dataset.sector = department.key;
      button.setAttribute("aria-pressed", String(department.key === selectedSector));
      button.classList.toggle("selected", department.key === selectedSector);
      button.append(
        make("strong", department.title.replace(" — site + Instagram @proxi_ti", "")),
        make("span", STATE_WORD[department.state] || department.stateLabel,
          "agents-sector-state agents-state-" + department.state),
        make("span", "Líder: " + (department.leader?.name || "—"), "agents-sector-leader"));
      button.addEventListener("click", () => {
        selectedSector = department.key;
        try { sessionStorage.setItem("proxiti-selected-sector", selectedSector); } catch {}
        for (const tab of sectorNav.querySelectorAll("[data-sector]")) {
          tab.classList.toggle("selected", tab.dataset.sector === selectedSector);
          tab.setAttribute("aria-pressed", String(tab.dataset.sector === selectedSector));
        }
        for (const page of el("agents-departments").querySelectorAll("[data-sector-page]"))
          page.hidden = page.dataset.sectorPage !== selectedSector;
      });
      row.append(button, sectorToggle(department, settings));
      sectorNav.append(row);
    }

    const host = el("agents-departments");
    host.replaceChildren();
    for (const department of result.departments) {
      const card = make("section", "", "agents-department agents-sector-page");
      card.setAttribute("aria-label", "Setor " + department.title);
      card.dataset.department = department.key;
      card.dataset.sectorPage = department.key;
      card.hidden = department.key !== selectedSector;
      const keys = new Set(department.agents.map(item => item.key));
      const sectorDecisions = allDecisions.filter(item => keys.has(item.agentKey) && !isTestItem(item));
      card.append(make("h5", department.title.replace(" — site + Instagram @proxi_ti", ""), "agents-sector-title"),
        make("p", department.function, "agents-sector-function"),
        make("p", sectorDecisions.length
          ? sectorDecisions.length + " decisão(ões) deste setor estão em Precisa de você, no topo."
          : "Nenhuma decisão deste setor esperando você.", "agents-sector-decisions"));
      if (department.modules?.length) {
        const modules = make("div", "", "agents-sector-modules");
        modules.append(make("span", "Abrir: "));
        for (const mod of department.modules) {
          const open = make("button", mod.label, "secondary agents-module-link");
          open.type = "button";
          open.addEventListener("click", () => window.PROXITI_OPEN_VIEW?.(mod.view));
          modules.append(open);
        }
        card.append(modules);
      }
      const list = make("div", "", "agents-list");
      for (const item of department.agents) {
        const row = make("article", "", "agents-agent" +
          (item.key === department.leaderKey ? " agents-agent-leader" : ""));
        const top = make("div", "", "agents-agent-top");
        top.append(make("strong", item.name +
            (item.key === department.leaderKey ? " · líder do setor" : "")),
          make("span", STATE_WORD[item.state] || item.stateLabel,
            "agents-sector-state agents-state-" + item.state));
        row.append(top, make("p", item.pending, "agents-pending"));
        const tech = make("details", "", "agents-tech");
        tech.append(make("summary", "Detalhe"),
          make("p", item.does, "agents-does"),
          make("p", item.lastActivity, "agents-last"),
          make("p", "Heartbeat: próxima verificação " + item.heartbeat.next +
            " · " + item.heartbeat.error + ".", "agents-heartbeat"),
          make("p", item.lock, "agents-lock"));
        if (item.note) tech.append(make("p", item.note, "agents-note"));
        row.append(tech, agentToggle(item, settings));
        list.append(row);
      }
      card.append(list);
      const sectorActivity = Array.isArray(extra.activity)
        ? extra.activity.filter(item => keys.has(item.agentKey)) : null;
      const latest = sectorActivity?.[0];
      const tech = make("details", "", "agents-tech");
      tech.append(make("summary", "Detalhe técnico do setor"),
        make("p", "Decisões deste setor na fila única geral: " + sectorDecisions.length +
          ". Módulos deste setor: " + (department.modules?.map(m => m.label).join(", ") || "nenhum") +
          ". " + department.countsText + ".", "agents-last"),
        make("p", latest
          ? "Última atividade registrada: " + stamp(latest.at) + " · " +
            agentName(latest.agentKey) + " · " + latest.summary
          : "Última atividade: sem registro verificável nesta leitura; nenhuma atividade é inventada.",
          "agents-last"),
        make("p", "Próximo passo do setor: " + department.nextStep, "agents-last"));
      card.append(tech);
      host.append(card);
    }
  }

  const idleExtra = state => ({
    alerts: null,
    derived: [], routines: model.deriveRoutines({ now: Date.now() }),
    tableItems: null, decisionsState: state,
    settings: null, settingsState: state, activity: null, activityState: state
  });

  function renderIdle(statusText) {
    render(model.derive({ now: Date.now() }), statusText, idleExtra("idle"));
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
            .select("id,reference,subject,customer_name,status,created_at,updated_at,muse_escalate,muse_urgency,muse_type,muse_triaged_at,muse_draft")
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
            .select("id,agent_key,action,summary,source_type,source_id,decision_id,created_at")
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
      const reason = value => value.state === "unauthorized"
        ? "não verificado — leitura recusada" + (value.status ? " (" + value.status + ")" : "")
        : value.state === "missing"
          ? "não verificado — fonte/tabela ausente (pacote SQL não aplicado)"
          : "não verificado — falha de leitura";
      const failed = [
        ["chamados", tickets], ["propostas", quotes], ["resumo comercial", summary],
        ["agenda", appointments], ["relatórios", reports], ["etapas", tasks],
        ["pagamentos declarados", declaredRows], ["evidências", evidenceRows],
        ["itens de proposta", quoteItems], ["pagamentos registrados", payments],
        ["blocos do site", siteContent],
        ["fila registrada de decisões", decisionsProbe],
        ["controle dos agentes", settingsProbe],
        ["histórico dos agentes", activityProbe],
        ["prova de auto-resposta", autoReplyProbe]
      ].filter(([, value]) => value.data === null)
        .map(([name, value]) => name + " (" + reason(value) + ")");
      const failureKeys = [
        ["tickets", tickets], ["quotes", quotes], ["summary", summary],
        ["appointments", appointments], ["reports", reports], ["tasks", tasks],
        ["declared", declaredRows], ["evidence", evidenceRows],
        ["quoteItems", quoteItems], ["payments", payments],
        ["siteContent", siteContent], ["decisions", decisionsProbe],
        ["settings", settingsProbe], ["activity", activityProbe],
        ["autoReply", autoReplyProbe]
      ].filter(([, value]) => value.data === null).map(([key]) => key);
      const routineInput = {
        now: Date.now(), tickets: tickets.data, quotes: quotes.data,
        summary: summary.data, appointments: appointments.data,
        reports: reports.data, tasks: tasks.data,
        quoteItems: quoteItems.data, payments: payments.data,
        siteContent: siteContent.data,
        declaredRows: declaredRows.data, evidenceRows: evidenceRows.data
      };
      const now = Date.now();
      const backendState = [decisionsProbe, settingsProbe, activityProbe]
        .find(item => item.state !== "ok")?.state || "ok";
      render(model.derive({
        ...routineInput, now, failures: failureKeys,
        declaredPayments: marker(declaredRows.data), evidence: marker(evidenceRows.data),
        autoReplies: Array.isArray(autoReplyProbe.data)
          ? { count: autoReplyProbe.data.length, latestAt: autoReplyProbe.data[0]?.muse_auto_replied_at || null }
          : null
      }), "Leitura às " +
        new Date(now).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) +
        " · até 100 chamados e 100 propostas acessíveis." +
        (backendState !== "ok"
          ? " Backend de agentes " + model.backendStateText(backendState)
          : "") +
        (failed.length
          ? " Fontes não verificadas nesta leitura (nunca exibidas como zero): " +
            failed.join("; ") + "."
          : ""), {
        alerts: model.deriveAlerts({
          now, tickets: tickets.data, quotes: quotes.data,
          appointments: appointments.data, failures: failed
        }),
        derived: model.deriveDecisions({
          now, tickets: tickets.data, quotes: quotes.data, declaredRows: declaredRows.data
        }),
        routines: model.deriveRoutines({ ...routineInput, now }),
        tableItems: model.normalizeDecisions(decisionsProbe.data, now),
        decisionsState: decisionsProbe.state,
        settings: model.normalizeSettings(settingsProbe.data),
        settingsState: settingsProbe.state,
        activity: model.normalizeActivity(activityProbe.data,
          { tickets: tickets.data, quotes: quotes.data }),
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
