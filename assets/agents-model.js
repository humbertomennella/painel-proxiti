(() => {
  "use strict";
  // Modelo puro da sala de agentes (lote 2): deriva estados honestos apenas
  // dos dados que a dashboard já acessa. Fonte ausente (null) nunca vira
  // zero: vira "não verificado". Nenhum nome de cliente entra aqui.
  const LABELS = {
    working: "Trabalhando",
    ready: "Pronto, sem demanda",
    blocked: "Bloqueado",
    offline: "Offline · piloto",
    unverified: "Não verificado"
  };
  const OPEN = ["new", "triage", "in_progress", "waiting_customer"];
  const time = value => {
    const parsed = Date.parse(value || "");
    return Number.isFinite(parsed) ? parsed : null;
  };
  const money = cents => new Intl.NumberFormat("pt-BR",
    { style: "currency", currency: "BRL" }).format((Number(cents) || 0) / 100);
  // R$ 0,00 só com lançamento real por trás; sem lançamento, declara a
  // ausência em vez de exibir zero como se fosse saldo.
  const moneyOrNoLaunch = (cents, hasLaunch) =>
    !hasLaunch && (Number(cents) || 0) === 0 ? "sem lançamento" : money(cents);
  const stamp = ms => ms === null ? "sem registro ainda" :
    new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const plural = (count, one, many) => count + " " + (count === 1 ? one : many);
  // P0: chamado de teste nunca entra em contagem/fila real; só a faxina o
  // lista. Ocultar é filtro de exibição, nunca exclusão de dado.
  const isTestTicket = t => /\btestes?\b/i.test(String(t?.subject || "")) ||
    /\btestes?\b/i.test(String(t?.customer_name || "")) ||
    /teste\s*[—-]\s*ignorar/i.test(String(t?.subject || "") + " " + String(t?.customer_name || ""));
  // Lote 4: prazo da triagem gratuita = 2 dias úteis (seg–sex; feriado não
  // é conhecido aqui e isso é declarado na saída, nunca fingido).
  const endOfDay = ms => { const d = new Date(ms); d.setHours(23, 59, 59, 999); return d.getTime(); };
  function businessDeadline(ms, businessDays) {
    if (ms === null) return null;
    const d = new Date(ms); d.setHours(12, 0, 0, 0);
    let left = businessDays;
    while (left > 0) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0 && d.getDay() !== 6) left--;
    }
    return endOfDay(d.getTime());
  }
  const dateOnly = ms => ms === null ? "" :
    new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const daysSince = (now, ms) => ms === null ? null :
    Math.max(0, Math.floor((now - ms) / 86400000));
  // Preços vigentes da oferta (centavos) + estação extra do mensal.
  const CURRENT_PRICES = [14900, 24900, 9900, 3000];

  function derive(input = {}) {
    const now = Number(input.now) || Date.now();
    const tickets = Array.isArray(input.tickets) ? input.tickets : null;
    const quotes = Array.isArray(input.quotes) ? input.quotes : null;
    const summary = input.summary && typeof input.summary === "object" ? input.summary : null;
    const appointments = Array.isArray(input.appointments) ? input.appointments : null;
    const reports = Array.isArray(input.reports) ? input.reports : null;
    const tasks = Array.isArray(input.tasks) ? input.tasks : null;
    const declared = input.declaredPayments && typeof input.declaredPayments === "object"
      ? input.declaredPayments : null;
    const evidence = input.evidence && typeof input.evidence === "object" ? input.evidence : null;
    const quoteItems = Array.isArray(input.quoteItems) ? input.quoteItems : null;
    const payments = Array.isArray(input.payments) ? input.payments : null;
    const siteContent = Array.isArray(input.siteContent) ? input.siteContent : null;
    // Lote 5: autoReplies null = coluna/migração não verificada nesta
    // leitura; count>0 é a única prova de auto-resposta já enviada.
    const autoReplies = input.autoReplies && typeof input.autoReplies === "object"
      ? input.autoReplies : null;
    const lastAutoReply = autoReplies ? time(autoReplies.latestAt) : null;

    const open = tickets ? tickets.filter(t => OPEN.includes(t.status) && !isTestTicket(t)) : [];
    const triageQueue = open.filter(t =>
      ["new", "triage"].includes(t.status) && (!t.muse_triaged_at || t.muse_escalate));
    const escalated = open.filter(t => t.muse_escalate);
    const drafts = open.filter(t => String(t.muse_draft || "").trim());
    const waiting = open.filter(t => t.status === "waiting_customer");
    const touched = t => time(t.updated_at) ?? time(t.created_at);
    const stuck = open.filter(t => t.status !== "waiting_customer" &&
      touched(t) !== null && now - touched(t) > 48 * 3600 * 1000);
    const lastTriaged = tickets
      ? tickets.reduce((max, t) => Math.max(max, time(t.muse_triaged_at) ?? -Infinity), -Infinity)
      : -Infinity;
    const oldestWaitingDays = waiting.reduce((max, t) => {
      const at = touched(t);
      return at === null ? max : Math.max(max, Math.floor((now - at) / 86400000));
    }, 0);
    const testTickets = tickets ? tickets.filter(isTestTicket).length : 0;

    const today = new Date(now).toISOString().slice(0, 10);
    const in3Days = new Date(now + 3 * 86400000).toISOString().slice(0, 10);
    const draftQuotes = quotes ? quotes.filter(q => q.status === "draft") : [];
    const issuedQuotes = quotes ? quotes.filter(q => q.status === "issued") : [];
    const expiredQuotes = issuedQuotes.filter(q => q.valid_until && q.valid_until < today);
    const expiringQuotes = issuedQuotes.filter(q =>
      q.valid_until && q.valid_until >= today && q.valid_until <= in3Days);
    const acceptedCents = summary ? Number(summary.accepted_cents) || 0 : null;
    const receivedCents = summary ? Number(summary.received_cents) || 0 : null;
    const openBalanceCents = summary ? Math.max(acceptedCents - receivedCents, 0) : null;

    const upcoming = appointments ? appointments.filter(a =>
      ["planned", "confirmed"].includes(a.status) && (time(a.starts_at) ?? 0) >= now) : [];
    const overdueAppointments = appointments ? appointments.filter(a =>
      a.status === "planned" && (time(a.starts_at) ?? Infinity) < now) : [];
    const finalizedReports = reports ? reports.filter(r => r.finalized).length : 0;
    const lastReport = reports
      ? reports.reduce((max, r) => Math.max(max, time(r.created_at) ?? -Infinity), -Infinity)
      : -Infinity;
    const pendingTasks = tasks ? tasks.filter(t => t.state === "pending").length : null;
    const declaredCount = declared ? Number(declared.count) || 0 : null;
    const evidenceCount = evidence ? Number(evidence.count) || 0 : null;
    // Lote 4: sinais das rotinas para o estado honesto de cada agente.
    const triageDeadlineRisk = open.filter(t => ["new", "triage"].includes(t.status) &&
      businessDeadline(time(t.created_at), 2) !== null &&
      businessDeadline(time(t.created_at), 2) <= now + 86400000);
    const finalizedTicketIds = new Set((reports || [])
      .filter(r => r.finalized && r.ticket_id).map(r => r.ticket_id));
    const miniMapPending = open.filter(t => ["new", "triage"].includes(t.status) &&
      !finalizedTicketIds.has(t.id));
    const siteFlags = siteContent ? siteContent.filter(row => row.is_published !== false)
      .flatMap(row => honestyFlags(row.value)) : null;
    const honestyScan = [
      ...drafts.map(t => t.muse_draft),
      ...(quotes || []).filter(q => q.status === "draft").map(q => q.client_notes),
      ...(siteContent || []).filter(row => row.is_published !== false).map(row => row.value)
    ].filter(text => String(text || "").trim());
    const honestyFlagCount = honestyScan
      .reduce((sum, text) => sum + honestyFlags(text).length, 0);
    const monthStart = new Date(now); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const receivedThisMonth = payments ? payments
      .filter(p => (time(p.occurred_at) ?? 0) >= monthStart.getTime())
      .reduce((sum, p) => sum + (p.kind === "refunded" ? -1 : 1) * (Number(p.amount_cents) || 0), 0)
      : null;
    const oldDraftQuotes = draftQuotes.filter(q =>
      (daysSince(now, time(q.created_at)) ?? 0) > 7);
    const cleanupCount = expiredQuotes.length + testTickets + oldDraftQuotes.length +
      overdueAppointments.length;
    const quoteBalance = quote => {
      if (!quoteItems || !payments) return null;
      const total = quoteItems.filter(i => i.quote_id === quote.id)
        .reduce((sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unit_price_cents) || 0), 0);
      const received = payments.filter(p => p.quote_id === quote.id)
        .reduce((sum, p) => sum + (p.kind === "refunded" ? -1 : 1) * (Number(p.amount_cents) || 0), 0);
      return { total, received, balance: total - received };
    };
    const acceptedWithBalance = quotes
      ? quotes.filter(q => q.status === "accepted")
          .map(q => ({ quote: q, ...quoteBalance(q) }))
          .filter(row => row.balance !== null && row.balance > 0)
      : [];

    // Lote 6: heartbeat honesto por agente — última atividade real (ou
    // "sem registro"), próxima execução realista e erro da leitura.
    // Rotina derivada não roda em segundo plano: roda ao abrir/atualizar
    // a sala. Bloqueado/offline/não verificado = "não ativado", nunca
    // uma próxima execução inventada.
    const failures = new Set(Array.isArray(input.failures) ? input.failures : []);
    const DEPENDS = {
      triador: ["tickets"], respondedor: ["autoReply"], rascunhista: ["tickets"],
      "analista-evidencias": ["evidence"], montador: ["reports", "tickets"],
      "conferente-sprint": ["tickets"], "preparador-abordagem": [],
      "vigia-followup": ["quotes"], "preparador-proposta": ["quotes"],
      "guardiao-site": ["siteContent"], "produtor-instagram": [], "olheiro-mercado": [],
      "controlador-recebiveis": ["summary", "declared"],
      "preparador-cobranca": ["summary"], "relator-financeiro": ["summary", "payments"],
      notificador: [], "vigia-parado": ["tickets"],
      lembretes: ["quotes", "appointments"], faxina: ["tickets", "quotes"],
      "guardiao-honestidade": ["tickets", "quotes", "siteContent"],
      resumidor: ["tickets"], "piloto-whatsapp": []
    };
    const SOURCE_LABEL = { tickets: "chamados", quotes: "propostas", summary: "resumo comercial",
      appointments: "agenda", reports: "relatórios", tasks: "etapas",
      declared: "pagamentos declarados", evidence: "evidências",
      quoteItems: "itens de proposta", payments: "pagamentos registrados",
      siteContent: "blocos do site", decisions: "fila registrada",
      settings: "controle", activity: "histórico", autoReply: "prova de auto-resposta" };
    const agent = (key, name, does, state, pending, lastMs, lock, note) => {
      const failedDeps = (DEPENDS[key] || []).filter(dep => failures.has(dep));
      const activated = state === "working" || state === "ready";
      const last = lastMs === -Infinity || lastMs === undefined ? null : lastMs;
      const staleDays = last === null ? null : Math.floor((now - last) / 86400000);
      const heartbeat = {
        lastMs: last,
        activated,
        // Próxima verificação nunca aparece vencida sem rótulo: rotina
        // derivada verifica na leitura atual e na próxima abertura/
        // atualização; bloqueado/offline é atraso aguardando desbloqueio,
        // sem data futura inventada.
        next: state === "blocked" || state === "offline"
          ? "atrasada — aguardando desbloqueio (checklist do departamento, com dono/pacote; sem data inventada)"
          : state === "unverified"
            ? "atrasada nesta leitura — fonte não verificada (verifica de novo ao atualizar a sala)"
            : (DEPENDS[key] || []).length
              ? "verificado nesta leitura (" + stamp(now) + "); próxima verificação ao abrir ou atualizar a sala (sem execução em segundo plano)" +
                (staleDays !== null && staleDays >= 1
                  ? " · última atividade há " + staleDays + " dia(s), sem execução registrada desde então"
                  : "")
              : "não ativado nesta dashboard — sem rotina ligada aqui (sem próxima verificação prometida)",
        error: failedDeps.length
          ? "erro nesta leitura: " + failedDeps.map(dep => SOURCE_LABEL[dep] || dep).join(", ") +
            " não verificado(s); número ausente nunca vira zero"
          : state === "blocked" || state === "offline"
            ? "sem execução: bloqueado/offline, nada rodou"
            : "sem erro nesta leitura"
      };
      return {
        key, name, does, state, stateLabel: LABELS[state], pending,
        lastActivity: "Última atividade: " + stamp(heartbeat.lastMs),
        heartbeat, lock, note: note || ""
      };
    };
    const noTickets = "Fonte de chamados indisponível nesta leitura.";
    const noQuotes = "Fonte de propostas indisponível nesta leitura.";

    const departments = [
      {
        key: "atendimento", title: "Atendimento e Triagem",
        subtitle: "Triagem assíncrona, simples autorizado e rascunhos para sua revisão.",
        agents: [
          agent("triador", "Triador",
            "Classifica urgência e tipo por regras e escala o que é sensível.",
            !tickets ? "unverified" : triageQueue.length ? "working" : "ready",
            !tickets ? noTickets : triageQueue.length
              ? plural(triageQueue.length, "chamado aguardando triagem ou escalonado",
                  "chamados aguardando triagem ou escalonados") +
                (escalated.length ? " · " + plural(escalated.length, "escalonado", "escalonados") : "")
              : "Sem demanda: nenhum chamado novo aguardando triagem.",
            lastTriaged,
            "Trava: urgência alta/crítica, preço, perda de dados, segurança e dúvida escalam para você; nunca promete sessão ou acesso à máquina.",
            drafts.length ? "Rascunho já depositado pela fila Muse é a prova de que ela gravou; o segredo atual não é verificável nesta tela." : "Regras locais e do servidor. Reclassificação pelo Muse depende do destrave da fila (lote 5: segredo alinhado)."),
          agent("respondedor", "Respondedor de simples",
            "Responde sozinho só o simples autorizado, uma única vez, com pausa real.",
            autoReplies && autoReplies.count > 0 ? "ready" : "blocked",
            autoReplies && autoReplies.count > 0
              ? plural(autoReplies.count, "auto-resposta registrada", "auto-respostas registradas") +
                " em chamado; liga/desliga e pausa geral valem na Edge Function."
              : "Nenhuma auto-resposta registrada: não afirmar ligado até a primeira prova em chamado.",
            lastAutoReply,
            "Trava: nunca responde preço, urgência, segurança, perda de dados ou insatisfação; desligado ou pausado, não envia.",
            autoReplies && autoReplies.count > 0
              ? "Prova real: muse_auto_replied_at gravado em chamado."
              : "Aguardando desbloqueio: destrave do lote 5 (migração + Edge Function republicada + respondedor ligado) ainda sem prova em chamado. Dono: Humberto (segredo nos dois campos seguros) + GPT (pacote agentes-lote5-fila-MUSE.md, roteiro item 2, após o item 1)."),
          agent("rascunhista", "Rascunhista",
            "Prepara rascunho de resposta por regras para você revisar e enviar.",
            !tickets ? "unverified" : drafts.length ? "working" : "ready",
            !tickets ? noTickets : drafts.length
              ? plural(drafts.length, "rascunho aguardando sua revisão",
                  "rascunhos aguardando sua revisão")
              : "Sem demanda: nenhum rascunho aguardando revisão.",
            null,
            "Trava: nunca envia; o envio é sempre seu.",
            drafts.length ? "Rascunho do Muse já chegou pela fila; aprovar registra, enviar é você." : "Rascunho escrito pelo Muse depende do destrave da fila (lote 5: segredo alinhado).")
        ]
      },
      {
        key: "entrega", title: "Entrega e Relatórios",
        subtitle: "Evidências guiadas, mini-mapa/relatório e conferência do sprint de 7 dias.",
        agents: [
          agent("analista-evidencias", "Analista de evidências",
            "Lê as evidências guiadas que o cliente envia pelo portal.",
            "blocked",
            evidenceCount === null
              ? "Marcadores de evidência não verificados nesta leitura."
              : evidenceCount
                ? plural(evidenceCount, "marcador de evidência nas mensagens",
                    "marcadores de evidência nas mensagens") + " para conferência manual."
                : "Nenhum marcador de evidência nas mensagens acessíveis.",
            evidence ? time(evidence.latestAt) : null,
            "Trava: nunca pede senha, código ou documento sensível.",
            "Aguardando desbloqueio: o bucket privado ticket-evidence não existe (sonda 22/12: NoSuchBucket); a evidência do cliente ainda não mora no chamado e vai pelo WhatsApp. Dono: GPT (pacote etapa6-anexos.md/.sql, roteiro item 3); Humberto não precisa fazer nada se proxiti_is_admin() conferir."),
          agent("montador", "Montador de mini-mapa/relatório",
            "Monta a estrutura do mini-mapa/relatório a partir do chamado para sua assinatura.",
            !reports || !tickets ? "unverified" : miniMapPending.length ? "working" : "ready",
            !reports || !tickets ? "Fonte de relatórios ou chamados indisponível nesta leitura."
              : miniMapPending.length
                ? plural(miniMapPending.length, "triagem sem relatório finalizado",
                    "triagens sem relatório finalizado") +
                  ": estrutura do mini-mapa pronta nas rotinas, faltando sua análise."
                : reports.length
                  ? "Sem triagem pendente. " +
                    plural(reports.length, "relatório registrado", "relatórios registrados") +
                    " (" + plural(finalizedReports, "finalizado", "finalizados") + ")."
                  : "Sem demanda: nenhuma triagem aguardando mini-mapa.",
            lastReport,
            "Trava: não assina nem envia; relatório sai com sua aprovação e assinatura.",
            "Capacidade visível: até 3 triagens gratuitas por semana e teto de 6 mensais."),
          agent("conferente-sprint", "Conferente do sprint",
            "Acompanha o sprint guiado de 7 dias e a evidência do “depois”.",
            !tickets ? "unverified" : waiting.length ? "working" : "ready",
            !tickets ? noTickets : waiting.length
              ? plural(waiting.length, "chamado aguardando retorno do cliente",
                  "chamados aguardando retorno do cliente") +
                (oldestWaitingDays > 0 ? " · mais antigo há " + oldestWaitingDays + " dia(s)" : "") +
                (pendingTasks ? " · " + plural(pendingTasks, "etapa pendente", "etapas pendentes") : "")
              : "Sem demanda: ninguém aguardando retorno agora.",
            null,
            "Trava: cobrança de evidência só por mensagem aprovada por você.",
            "Aviso automático fora da dashboard depende de provedor de e-mail, ainda sem configuração.")
        ]
      },
      {
        key: "comercial", title: "Comercial e Prospecção",
        subtitle: "Abordagem item a item, follow-up e proposta sem fechar preço.",
        agents: [
          agent("preparador-abordagem", "Preparador de abordagem",
            "Prepara abordagem com fato e fonte para você aprovar, editar ou descartar.",
            "ready",
            "Sem fila nesta dashboard ainda: a leva de janeiro está preparada fora daqui e nada foi enviado.",
            null,
            "Trava: envio manual, item a item; nunca disparo em massa.",
            "Histórico de prospecção dentro da dashboard entra no lote 8."),
          agent("vigia-followup", "Vigia de follow-up",
            "Vigia proposta emitida sem resposta e validade vencendo.",
            !quotes ? "unverified" : issuedQuotes.length ? "working" : "ready",
            !quotes ? noQuotes : issuedQuotes.length
              ? plural(issuedQuotes.length, "proposta aguardando resposta",
                  "propostas aguardando resposta") +
                (expiredQuotes.length ? " · " + plural(expiredQuotes.length, "vencida", "vencidas") : "") +
                (expiringQuotes.length ? " · " + plural(expiringQuotes.length, "vencendo em até 3 dias", "vencendo em até 3 dias") : "")
              : "Sem demanda: nenhuma proposta aguardando resposta.",
            null,
            "Trava: só sinaliza aqui dentro; não cobra o cliente sozinho.",
            "Lembrete fora da dashboard depende de provedor de e-mail."),
          agent("preparador-proposta", "Preparador de proposta",
            "Monta proposta-rascunho dos produtos vigentes: R$ 149, R$ 249/mês e R$ 99.",
            !quotes ? "unverified" : draftQuotes.length ? "working" : "ready",
            !quotes ? noQuotes : draftQuotes.length
              ? plural(draftQuotes.length, "proposta em rascunho aguardando sua revisão",
                  "propostas em rascunho aguardando sua revisão")
              : "Sem demanda: nenhum rascunho de proposta aguardando revisão.",
            null,
            "Trava: não fecha preço nem prazo sem sua aprovação.",
            "")
        ]
      },
      {
        key: "marketing", title: "Marketing — site + Instagram @proxi_ti",
        subtitle: "Cuida exatamente de duas frentes: o site e o Instagram @proxi_ti. Nada da PROXITI no perfil pessoal, nada pessoal no @proxi_ti.",
        agents: [
          agent("guardiao-site", "Guardião do Site",
            "Confere os blocos editáveis do site contra a oferta vigente, por regras.",
            !siteContent ? "unverified" : siteFlags.length ? "working" : "ready",
            !siteContent
              ? "Blocos do site (site_content) não verificados nesta leitura."
              : siteFlags.length
                ? plural(siteFlags.length, "sinal de promessa fora da oferta nos blocos publicados",
                    "sinais de promessa fora da oferta nos blocos publicados") +
                  ": checklist nas rotinas."
                : "Checklist rodou: nenhum sinal de promessa fora da oferta nos blocos publicados lidos. " +
                  "Texto estático do site não é lido daqui; sem medição de visitas (RPC de analytics inexistente).",
            null,
            "Trava: correção só via PR aprovado; nunca promete sessão, R$ 500/mês ou diagnóstico de 20 min.",
            "Aguardando desbloqueio (medição): RPC proxiti_pageview inexistente (sonda 22/12: 404 PGRST202). Dono: GPT (pacote etapa8-simulador-dados.md/.sql parte 1, roteiro item 4)."),
          agent("produtor-instagram", "Produtor de Instagram",
            "Prepara carrosséis e legendas do @proxi_ti para publicação manual.",
            "unverified",
            "Estado atual do @proxi_ti não verificado sem login; nenhum número de posts ou seguidores é exibido como dado vivo.",
            null,
            "Trava: nada publica sozinho e nada da PROXITI entra no perfil pessoal.",
            "Abrir o perfil e converter para profissional são passos seus no aplicativo."),
          agent("olheiro-mercado", "Olheiro de Mercado",
            "Resume o mercado com fontes, em frequência baixa, para sua leitura.",
            "ready",
            "Sem demanda: nenhum resumo aguardando leitura nesta dashboard.",
            null,
            "Trava: só afirma com fonte citada.",
            "")
        ]
      },
      {
        key: "financeiro", title: "Financeiro",
        subtitle: "Organiza e alerta sobre os registros. Nunca move dinheiro, nunca confirma pagamento e nunca emite cobrança sozinho.",
        agents: [
          agent("controlador-recebiveis", "Controlador de Recebíveis",
            "Compara aceito, recebido e saldo das propostas registradas.",
            declaredCount === null && !summary ? "unverified"
              : (declaredCount > 0 || openBalanceCents > 0) ? "working" : "ready",
            [
              declaredCount === null ? "Pagamentos declarados não verificados nesta leitura."
                : declaredCount
                  ? plural(declaredCount, "pagamento declarado aguardando sua conferência",
                      "pagamentos declarados aguardando sua conferência") + "."
                  : "Nenhum pagamento declarado aguardando conferência.",
              summary
                ? "Aceito " + moneyOrNoLaunch(acceptedCents, acceptedCents > 0) +
                  " · recebido registrado " +
                  moneyOrNoLaunch(receivedCents, payments ? payments.length > 0 : receivedCents > 0) +
                  " · saldo sem recebimento registrado " +
                  moneyOrNoLaunch(openBalanceCents, acceptedCents > 0) +
                  (acceptedWithBalance.length
                    ? " em " + plural(acceptedWithBalance.length, "proposta aceita",
                        "propostas aceitas") + " (detalhe por proposta nas rotinas)" : "") + "."
                : "Resumo comercial indisponível nesta leitura."
            ].join(" "),
            declared ? time(declared.latestAt) : null,
            "Trava: declaração do cliente não é confirmação; quem confere no banco é você.",
            "Ainda não há vencimento nem recorrência: isto é saldo registrado, não agenda de cobrança (lote 9)."),
          agent("preparador-cobranca", "Preparador de Cobrança",
            "Prepara rascunho de cobrança gentil com valor e parcela da proposta.",
            !summary ? "unverified" : openBalanceCents > 0 ? "working" : "ready",
            !summary ? "Resumo comercial indisponível nesta leitura."
              : openBalanceCents > 0
                ? "Saldo de " + money(openBalanceCents) +
                  " sem recebimento registrado pode virar rascunho sob sua aprovação."
                : "Sem demanda: nenhum saldo aceito sem recebimento registrado.",
            null,
            "Trava: não envia cobrança e não confirma pagamento sozinho.",
            "Chave Pix no portal ou só no WhatsApp continua decisão sua; nada foi publicado."),
          agent("relator-financeiro", "Relator Financeiro",
            "Relata recebido, aceito em aberto e repasses dos registros existentes.",
            !summary ? "unverified" : "ready",
            !summary ? "Resumo comercial indisponível nesta leitura."
              : "Relato do mês montado nas rotinas. Recebido líquido registrado: " +
                moneyOrNoLaunch(receivedCents, payments ? payments.length > 0 : receivedCents > 0) +
                " · aceito: " + moneyOrNoLaunch(acceptedCents, acceptedCents > 0) +
                (receivedThisMonth === null ? "."
                  : " · recebido líquido neste mês: " +
                    moneyOrNoLaunch(receivedThisMonth, receivedThisMonth !== 0) + "."),
            null,
            "Trava: registro manual; não é saldo bancário nem nota fiscal.",
            "CNPJ/nota antes da primeira venda continua pendência sua.")
        ]
      },
      {
        key: "operacoes", title: "Operações e Vigilância",
        subtitle: "Avisos, itens parados, prazos e faxina que só lista, nunca apaga.",
        agents: [
          agent("notificador", "Notificador",
            "Avisaria você e o cliente fora da dashboard quando algo acontece.",
            "blocked",
            "Hoje só há alerta dentro da dashboard aberta; e-mail não é afirmado.",
            null,
            "Trava: nenhum aviso sai sem canal real configurado e testado.",
            "Aguardando desbloqueio: sem provedor de e-mail configurado, a Edge Function proxiti-notify não existe (sonda 22/12: 404) e nenhum aviso sai — nem resposta/proposta/status ao cliente, nem novo chamado ao Humberto. Dono: Humberto cria a conta gratuita e entrega a chave pelo canal seguro + DNS (roteiro item 5); GPT configura função/triggers/SMTP (pacote etapa4-notificacoes.md/.sql, roteiro item 6)."),
          agent("vigia-parado", "Vigia de parado",
            "Sinaliza prazo de triagem (2 dias úteis), chamado parado e espera longa.",
            !tickets ? "unverified" : (stuck.length || triageDeadlineRisk.length) ? "working" : "ready",
            !tickets ? noTickets : (stuck.length || triageDeadlineRisk.length)
              ? [
                  triageDeadlineRisk.length
                    ? plural(triageDeadlineRisk.length,
                        "triagem com prazo vencido ou vencendo em até 1 dia",
                        "triagens com prazo vencido ou vencendo em até 1 dia") : "",
                  stuck.length
                    ? plural(stuck.length, "chamado parado há mais de 48 horas",
                        "chamados parados há mais de 48 horas") : ""
                ].filter(Boolean).join(" · ") + ": lista acionável nas rotinas."
              : "Sem demanda: nenhuma triagem perto do prazo e nenhum chamado parado há mais de 48 horas.",
            null,
            "Trava: só sinaliza; não muda status nem responde pelo cliente.",
            ""),
          agent("lembretes", "Lembretes/vencimentos",
            "Vigia validade de proposta e compromissos da agenda.",
            !quotes && !appointments ? "unverified"
              : (expiringQuotes.length || expiredQuotes.length || overdueAppointments.length)
                ? "working" : "ready",
            [
              quotes
                ? plural(expiringQuotes.length + expiredQuotes.length,
                    "proposta vencendo ou vencida", "propostas vencendo ou vencidas") + "."
                : "Propostas não verificadas nesta leitura.",
              appointments
                ? plural(upcoming.length, "compromisso futuro na agenda",
                    "compromissos futuros na agenda") +
                  (overdueAppointments.length
                    ? " · " + plural(overdueAppointments.length,
                        "planejado já vencido", "planejados já vencidos") : "") + "."
                : "Agenda não verificada nesta leitura."
            ].join(" "),
            null,
            "Trava: nunca promete monitoramento contínuo do cliente.",
            "Vencimento do cliente (antivírus, domínio, backup conferido) ainda não é cadastrável (lote 9)."),
          agent("faxina", "Faxina/saúde/LGPD",
            "Lista inconsistências contáveis para sua decisão, sem apagar nada.",
            !tickets && !quotes ? "unverified" : cleanupCount ? "working" : "ready",
            [
              quotes
                ? plural(expiredQuotes.length, "proposta vencida sem resposta",
                    "propostas vencidas sem resposta") + " · " +
                  plural(oldDraftQuotes.length, "rascunho de proposta parado há mais de 7 dias",
                    "rascunhos de proposta parados há mais de 7 dias") + "."
                : "Propostas não verificadas nesta leitura.",
              tickets
                ? plural(testTickets, "chamado marcado como teste",
                    "chamados marcados como teste") + "."
                : "Chamados não verificados nesta leitura.",
              appointments
                ? plural(overdueAppointments.length, "compromisso planejado já vencido",
                    "compromissos planejados já vencidos") + "."
                : "Agenda não verificada nesta leitura."
            ].join(" "),
            null,
            "Trava: só marca e lista; exclusão continua sendo sua, item a item.",
            "Aguardando desbloqueio: aceite de privacidade gravado (privacy_accepted_at) e confirmação de e-mail dependem do GPT (pacote etapa3-privacidade-email.md/.sql, roteiro item 7; versão do cliente já é 2026-12-22) e a exclusão real de conta do procedimento da etapa 8 parte 2 (roteiro item 9, confirmação sua por pedido).")
        ]
      },
      {
        key: "qualidade", title: "Qualidade e Honestidade",
        subtitle: "Conferência do que sai e resumo do dia só com número derivado.",
        agents: [
          agent("guardiao-honestidade", "Guardião de honestidade",
            "Relê rascunho, proposta e bloco do site antes da sua aprovação, por regras.",
            !tickets && !quotes && !siteContent ? "unverified"
              : honestyFlagCount ? "working" : "ready",
            !tickets && !quotes && !siteContent ? "Fontes indisponíveis nesta leitura."
              : honestyFlagCount
                ? plural(honestyFlagCount, "sinal de promessa fora da oferta",
                    "sinais de promessa fora da oferta") + " em " +
                  plural(honestyScan.length, "texto conferido", "textos conferidos") +
                  ": detalhe nas rotinas, antes de qualquer envio."
                : "Conferência rodou em " +
                  plural(honestyScan.length, "texto", "textos") +
                  " (rascunhos, propostas em rascunho e blocos do site): nenhum sinal fora da oferta.",
            null,
            "Trava: barra promessa de sessão, acesso remoto, R$ 500, 20 min, equipe, monitoramento 24h e piloto como pronto.",
            ""),
          agent("resumidor", "Resumidor do dia",
            "Resume o dia no topo desta sala, só com dado derivado.",
            !tickets ? "unverified" : "working",
            !tickets ? noTickets
              : "Resumo derivado dos até 100 chamados acessíveis e dos registros comerciais carregados.",
            tickets ? now : null,
            "Trava: sem dado, diz “sem demanda”; nunca inventa atividade.",
            "Entrega do resumo fora da dashboard depende do Notificador.")
        ]
      },
      {
        key: "whatsapp", title: "Piloto WhatsApp",
        subtitle: "Piloto em construção, fora de venda até a primeira entrega real.",
        agents: [
          agent("piloto-whatsapp", "Piloto WhatsApp",
            "Atenderia pelo WhatsApp quando houver número, servidor e cliente piloto.",
            "offline",
            "Offline/piloto: nenhuma conversa real, sem preço, sem prazo e sem venda.",
            null,
            "Trava: não é vendido nem prometido como pronto.",
            "Destrave: número separado na Meta Cloud API, token/webhook, servidor no ar, cliente piloto e custo por conversa aprovado antes.")
        ]
      }
    ];

    // P0: checklist visível do que destrava Marketing e Financeiro, com dono.
    const UNLOCK = {
      atendimento: [
        { item: "Fila Muse lendo e depositando rascunho (sonda 22/12: 401, segredo divergente)", owner: "Humberto cola o segredo novo nos dois campos seguros; GPT aplica agentes-lote5-fila-MUSE.md (roteiro item 2)" },
        { item: "Fila de decisões/histórico/controle registrados no banco", owner: "GPT aplica agentes-lote3.md/.sql (roteiro item 1, antes do item 2)" }
      ],
      entrega: [
        { item: "Bucket privado ticket-evidence + RLS (evidência do cliente no chamado; sonda 22/12: NoSuchBucket)", owner: "GPT aplica etapa6-anexos.md/.sql (roteiro item 3)" }
      ],
      comercial: [
        { item: "Lembrete/follow-up fora da dashboard por e-mail", owner: "Humberto cria a conta do provedor + DNS (roteiro item 5); GPT configura etapa4-notificacoes (roteiro item 6)" }
      ],
      marketing: [
        { item: "Site: analytics agregado (RPC proxiti_pageview; sonda 22/12: 404 PGRST202) para o Guardião medir visita sem dado pessoal", owner: "GPT aplica etapa8-simulador-dados parte 1 (roteiro item 4)", next: "GPT aplica o SQL; Muse confere a sonda e troca a frase da política seção 9" },
        { item: "Instagram @proxi_ti: abrir o perfil e converter para profissional (estado atual não verificado sem login; DM não conectada)", owner: "Humberto, no aplicativo", next: "Humberto abre/converte no app e avisa; Muse registra o estado verificado, sem inventar posts/seguidores" },
        { item: "Instagram @proxi_ti: fila de conteúdo rascunho→aprovado→publicado manual registrada na sala", owner: "GPT aplica agentes-lote3 (roteiro item 1); Muse alimenta a fila", next: "Após o item 1, conteúdo entra como decisão aprovável; publicação continua manual no app" }
      ],
      financeiro: [
        { item: "Recebível com vencimento/recorrência (mensalidade R$ 249 e 2ª metade do Raio-X): hoje é só saldo registrado, sem data", owner: "Muse constrói o pacote; GPT aplica o SQL aditivo (lote 9)", next: "Muse prepara o pacote quando Humberto mandar; até lá, alerta é por saldo, nunca por vencimento inventado" },
        { item: "Chave Pix no portal ou só no WhatsApp + nome do recebedor (hoje: só WhatsApp após o aceite, sem cobrança automática)", owner: "Humberto decide (etapa7-pagamento, roteiro item 10)", next: "Humberto decide; Muse preenche PIX_CONFIG em um lugar só e testa com proposta TESTE" },
        { item: "CNPJ/nota resolvidos antes da primeira venda", owner: "Humberto (roteiro item 10)", next: "Humberto resolve e avisa; relato financeiro continua sem fingir nota até lá" },
        { item: "Provedor de e-mail para lembrete de cobrança fora da dashboard", owner: "Humberto aprova o provedor; GPT configura etapa4-notificacoes (roteiro itens 5–6)", next: "Humberto cria a conta gratuita + DNS; GPT liga desligado→dry-run→ligado" }
      ],
      operacoes: [
        { item: "Notificador por e-mail: novo chamado para você; resposta/proposta/status para o cliente (sonda 22/12: proxiti-notify 404)", owner: "Humberto conta do provedor + chave pelo canal seguro + DNS (roteiro item 5); GPT etapa4-notificacoes.md/.sql (roteiro item 6)" },
        { item: "Aceite de privacidade gravado (privacy_accepted_at) + confirmação de e-mail da conta", owner: "GPT etapa3-privacidade-email.md/.sql (roteiro item 7; confirmação só após o SMTP do item 6)" },
        { item: "Entrar sem senha (magic link) entregando de verdade", owner: "GPT etapa5-magic-link.md (roteiro item 8, após provedor/SMTP)" },
        { item: "Exclusão real de conta executável (hoje: pedido vira chamado, prazo 15 dias)", owner: "GPT etapa8-simulador-dados parte 2 (roteiro item 9); Humberto confirma cada exclusão real" }
      ],
      qualidade: [
        { item: "Resumo/alertas fora da dashboard", owner: "Depende do Notificador: Humberto provedor/DNS (roteiro item 5), GPT etapa 4 (roteiro item 6)" }
      ],
      whatsapp: [
        { item: "Piloto WhatsApp com número/servidor/cliente piloto", owner: "Humberto decide e aprova custo antes; nada é vendido como pronto" }
      ]
    };
    for (const department of departments) department.unlock = UNLOCK[department.key] || null;
    for (const department of departments) {
      const counts = {};
      for (const item of department.agents) counts[item.state] = (counts[item.state] || 0) + 1;
      department.state = ["working", "blocked", "unverified", "offline", "ready"]
        .find(state => counts[state]) || "ready";
      department.stateLabel = LABELS[department.state];
      department.countsText = Object.entries(counts)
        .map(([state, count]) => count + " " + LABELS[state].toLocaleLowerCase("pt-BR"))
        .join(" · ");
    }

    // Repaginação por setores: cada departamento vira setor com página
    // própria, agente líder visível e especialistas atrás dele. Os módulos
    // existentes continuam sendo a fonte/operação; o setor só mapeia o dono.
    const SECTORS = {
      atendimento: { leader: "triador", function: "Receber, classificar e preparar a resposta dos chamados e triagens assíncronas.",
        modules: [["tickets", "Chamados"], ["clients", "Clientes"], ["agenda", "Agenda"]] },
      entrega: { leader: "montador", function: "Transformar evidência guiada em mini-mapa, relatório assinável e conferência do sprint.",
        modules: [["tickets", "Chamados e relatórios"], ["equipment", "Equipamentos"], ["library", "Biblioteca Técnica"]] },
      comercial: { leader: "vigia-followup", function: "Preparar abordagem e proposta e vigiar retorno, sem fechar preço nem enviar sozinho.",
        modules: [["commercial", "Comercial"], ["clients", "Clientes"]] },
      marketing: { leader: "guardiao-site", function: "Cuidar exatamente do site e do Instagram @proxi_ti, sem misturar o perfil pessoal.",
        modules: [["dashboard", "Dashboard"], ["commercial", "Comercial"]] },
      financeiro: { leader: "controlador-recebiveis", function: "Organizar recebíveis e alertar sobre saldos registrados, sem mover dinheiro.",
        modules: [["commercial", "Comercial"], ["reports", "Relatórios"], ["dashboard", "Dashboard"]] },
      operacoes: { leader: "vigia-parado", function: "Vigiar prazos, itens parados, agenda e saúde operacional sem apagar nem responder sozinho.",
        modules: [["agenda", "Agenda"], ["tickets", "Chamados"], ["equipment", "Equipamentos"], ["tools", "Ferramentas"]] },
      qualidade: { leader: "guardiao-honestidade", function: "Conferir promessas contra a oferta real e resumir o dia só com dado derivado.",
        modules: [["reports", "Relatórios"], ["library", "Biblioteca Técnica"], ["training", "UNIPROXITI"]] },
      whatsapp: { leader: "piloto-whatsapp", function: "Piloto em construção; nenhuma conversa, preço, prazo ou venda enquanto estiver offline.",
        modules: [["tickets", "Chamados"], ["settings", "Configurações"]] }
    };
    for (const department of departments) {
      const sector = SECTORS[department.key] || {};
      department.leaderKey = sector.leader || department.agents[0]?.key || null;
      department.leader = department.agents.find(item => item.key === department.leaderKey) || department.agents[0] || null;
      department.specialists = department.agents.filter(item => item.key !== department.leaderKey);
      department.function = sector.function || department.subtitle;
      department.modules = (sector.modules || []).map(([view, label]) => ({ view, label }));
      const pendingAgent = department.agents.find(item => item.state === "working") || department.leader;
      department.nextStep = department.unlock?.[0]?.next ||
        (pendingAgent ? pendingAgent.pending : "Sem demanda derivada nesta leitura.");
    }

    const summaryLines = [];
    if (!tickets) {
      summaryLines.push({ text: "Chamados não verificados nesta leitura; nenhum número é afirmado.", view: "tickets" });
    } else if (!open.length && !drafts.length && !(declaredCount > 0) && !issuedQuotes.length) {
      summaryLines.push({
        text: "Sem demanda nos dados acessíveis: nenhum chamado aberto, rascunho, proposta aguardando resposta ou pagamento declarado aguardando.",
        view: "tickets"
      });
    } else {
      summaryLines.push({
        text: plural(open.filter(t => ["new", "triage"].includes(t.status)).length,
          "chamado novo ou em triagem", "chamados novos ou em triagem") +
          (escalated.length ? " · " + plural(escalated.length, "escalonado para você", "escalonados para você") : "") + ".",
        view: "tickets"
      });
      summaryLines.push({
        text: drafts.length
          ? plural(drafts.length, "rascunho aguardando sua revisão", "rascunhos aguardando sua revisão") + "."
          : "Nenhum rascunho aguardando sua revisão.",
        view: "tickets"
      });
      summaryLines.push({
        text: plural(stuck.length, "item parado há mais de 48 horas", "itens parados há mais de 48 horas") +
          " · " + plural(waiting.length, "aguardando cliente", "aguardando cliente") + ".",
        view: "tickets"
      });
      summaryLines.push({
        text: quotes
          ? plural(issuedQuotes.length, "proposta aguardando resposta", "propostas aguardando resposta") +
            (expiredQuotes.length ? " (" + plural(expiredQuotes.length, "vencida", "vencidas") + ")" : "") +
            (summary ? " · saldo aceito sem recebimento registrado: " +
              moneyOrNoLaunch(openBalanceCents, acceptedCents > 0) + "." : ".")
          : "Propostas não verificadas nesta leitura.",
        view: "commercial"
      });
      summaryLines.push({
        text: declaredCount === null
          ? "Pagamentos declarados não verificados nesta leitura."
          : declaredCount
            ? plural(declaredCount, "pagamento declarado aguardando sua conferência",
                "pagamentos declarados aguardando sua conferência") + "."
            : "Nenhum pagamento declarado aguardando conferência.",
        view: "commercial"
      });
    }

    // Contagens derivadas das próprias linhas exibidas: o número do
    // cabeçalho é, por construção, o número de linhas abaixo dele.
    const allAgents = departments.flatMap(department => department.agents);
    const counts = {
      departments: departments.length,
      agents: allAgents.length,
      blockedAgents: allAgents.filter(item => item.state === "blocked").length,
      offlineAgents: allAgents.filter(item => item.state === "offline").length,
      unverifiedAgents: allAgents.filter(item => item.state === "unverified").length,
      // Bloqueio = item aguardando desbloqueio (dependência externa com
      // dono/pacote). Agente bloqueado = quem não roda por causa dele.
      // São contagens diferentes de propósito: um bloqueio pode travar
      // vários agentes, e um agente pode esperar vários bloqueios.
      unlockItems: departments.reduce((sum, department) =>
        sum + (department.unlock ? department.unlock.length : 0), 0),
      departmentsWithUnlock: departments.filter(department =>
        department.unlock && department.unlock.length).length
    };
    return { departments, summaryLines: summaryLines.slice(0, 5), readAt: now, counts };
  }

  // ---- Lote 4: rotinas reais derivadas, sem SQL novo ----
  // Cada rotina roda a cada leitura sobre dado real e produz saída útil:
  // lista acionável, checklist preenchido ou rascunho estruturado para
  // copiar e aprovar item a item. Nada envia, nada fecha preço, nada
  // apaga, nada persiste: na próxima leitura ela deriva de novo.
  // Fonte ausente (null) vira "não verificado", nunca zero inventado.
  function deriveRoutines(input = {}) {
    const now = Number(input.now) || Date.now();
    const tickets = Array.isArray(input.tickets) ? input.tickets : null;
    const quotes = Array.isArray(input.quotes) ? input.quotes : null;
    const summary = input.summary && typeof input.summary === "object" ? input.summary : null;
    const appointments = Array.isArray(input.appointments) ? input.appointments : null;
    const reports = Array.isArray(input.reports) ? input.reports : null;
    const tasks = Array.isArray(input.tasks) ? input.tasks : null;
    const quoteItems = Array.isArray(input.quoteItems) ? input.quoteItems : null;
    const payments = Array.isArray(input.payments) ? input.payments : null;
    const siteContent = Array.isArray(input.siteContent) ? input.siteContent : null;
    // Lote 5: autoReplies null = coluna/migração não verificada nesta
    // leitura; count>0 é a única prova de auto-resposta já enviada.
    const autoReplies = input.autoReplies && typeof input.autoReplies === "object"
      ? input.autoReplies : null;
    const lastAutoReply = autoReplies ? time(autoReplies.latestAt) : null;
    const declaredRows = Array.isArray(input.declaredRows) ? input.declaredRows : null;
    const evidenceRows = Array.isArray(input.evidenceRows) ? input.evidenceRows : null;

    const open = tickets ? tickets.filter(t => OPEN.includes(t.status) && !isTestTicket(t)) : [];
    const touched = t => time(t.updated_at) ?? time(t.created_at);
    const ref = t => "chamado #" + (t.reference ?? "?");
    const qref = q => "proposta #" + (q.reference ?? "?");
    const today = new Date(now).toISOString().slice(0, 10);
    const in3Days = new Date(now + 3 * 86400000).toISOString().slice(0, 10);
    const routine = (key, agentKey, title, state, headline, lines, extra = {}) => ({
      key, agentKey, title, state, stateLabel: LABELS[state], headline,
      // P0: heartbeat honesto = a própria leitura. Rotina derivada não
      // executa sozinha em segundo plano; roda ao abrir/atualizar a sala.
      readAt: now, runsOnOpen: true,
      lines: lines || [], checklist: extra.checklist || null,
      draft: extra.draft || null, draftLabel: extra.draftLabel || null,
      note: extra.note || ""
    });
    const line = (text, view, severity) => ({ text, view: view || null, severity: severity || "info" });
    const routines = [];

    // 1) Vigia de parado / prazo de triagem (2 dias úteis).
    if (!tickets) {
      routines.push(routine("vigia-prazo", "vigia-parado", "Prazo de triagem e itens parados",
        "unverified", "Chamados não verificados nesta leitura.", []));
    } else {
      const lines = [];
      for (const t of open.filter(t => ["new", "triage"].includes(t.status))) {
        const deadline = businessDeadline(time(t.created_at), 2);
        if (deadline === null) continue;
        if (deadline < now)
          lines.push(line("PRAZO VENCIDO: mini-mapa do " + ref(t) +
            " era devido em " + dateOnly(deadline) + " (2 dias úteis da abertura).",
            "tickets", "alert"));
        else if (deadline <= now + 86400000)
          lines.push(line("Vence " + (dateOnly(deadline) === dateOnly(now) ? "hoje" : "amanhã") +
            ": mini-mapa do " + ref(t) + " devido em " + dateOnly(deadline) + ".",
            "tickets", "warn"));
      }
      for (const t of open.filter(t => t.status !== "waiting_customer" &&
          touched(t) !== null && now - touched(t) > 48 * 3600 * 1000))
        lines.push(line("Parado há " + daysSince(now, touched(t)) + " dia(s): " + ref(t) +
          " sem movimento registrado.", "tickets", "warn"));
      for (const t of open.filter(t => t.status === "waiting_customer" &&
          (daysSince(now, touched(t)) ?? 0) >= 3))
        lines.push(line("Aguardando cliente há " + daysSince(now, touched(t)) +
          " dia(s): " + ref(t) + " — cobrar evidência só com mensagem aprovada por você.",
          "tickets", "info"));
      routines.push(routine("vigia-prazo", "vigia-parado", "Prazo de triagem e itens parados",
        lines.length ? "working" : "ready",
        lines.length ? plural(lines.length, "item acionável agora", "itens acionáveis agora") + "."
          : "Nenhuma triagem perto do prazo, nada parado há mais de 48h e nenhuma espera longa.",
        lines.slice(0, 12),
        { note: "Prazo conta seg–sex a partir da abertura; feriado não é conhecido aqui." }));
    }

    // 2) Vigia de follow-up de proposta + rascunho gentil preenchido.
    if (!quotes) {
      routines.push(routine("vigia-followup-rotina", "vigia-followup", "Follow-up de propostas",
        "unverified", "Propostas não verificadas nesta leitura.", []));
    } else {
      const issued = quotes.filter(q => q.status === "issued");
      const lines = issued.map(q => {
        const age = daysSince(now, time(q.issued_at) ?? time(q.created_at));
        const expired = q.valid_until && q.valid_until < today;
        const expiring = q.valid_until && q.valid_until >= today && q.valid_until <= in3Days;
        return line((expired ? "VENCIDA sem resposta: " : expiring ? "Vencendo em até 3 dias: " : "Aguardando resposta: ") +
          qref(q) + (age === null ? "" : ", emitida há " + age + " dia(s)") +
          (q.valid_until ? ", validade " + q.valid_until.split("-").reverse().join("/") : "") + ".",
          "commercial", expired ? "alert" : expiring ? "warn" : "info");
      }).sort((a, b) => ({ alert: 0, warn: 1, info: 2 }[a.severity] -
        { alert: 0, warn: 1, info: 2 }[b.severity]));
      const first = issued.find(q => q.valid_until && q.valid_until < today) || issued[0];
      routines.push(routine("vigia-followup-rotina", "vigia-followup", "Follow-up de propostas",
        issued.length ? "working" : "ready",
        issued.length ? plural(issued.length, "proposta aguardando resposta",
            "propostas aguardando resposta") + "."
          : "Nenhuma proposta aguardando resposta.",
        lines.slice(0, 12),
        first ? {
          draftLabel: "Rascunho de follow-up (" + qref(first) + ") — revisar e enviar por você",
          draft: "Olá! Passando para saber se conseguiu ver a proposta #" + (first.reference ?? "?") +
            (first.valid_until ? ", válida até " + first.valid_until.split("-").reverse().join("/") : "") +
            ". Se fizer sentido, eu explico qualquer item por aqui, sem pressa. " +
            "E se não for o momento, sem problema: é só me dizer que eu encerro por aqui. — Humberto, PROXITI"
        } : {}));
    }

    // 3) Controlador de recebíveis: aceito × recebido por proposta.
    const balanceOf = q => {
      if (!quoteItems || !payments) return null;
      const total = quoteItems.filter(i => i.quote_id === q.id)
        .reduce((sum, i) => sum + (Number(i.quantity) || 0) * (Number(i.unit_price_cents) || 0), 0);
      const received = payments.filter(p => p.quote_id === q.id)
        .reduce((sum, p) => sum + (p.kind === "refunded" ? -1 : 1) * (Number(p.amount_cents) || 0), 0);
      return { total, received, balance: total - received };
    };
    if (!quotes || !quoteItems || !payments) {
      routines.push(routine("controlador-rotina", "controlador-recebiveis",
        "Recebíveis por proposta", "unverified",
        "Itens ou pagamentos comerciais não verificados nesta leitura; nenhum saldo é afirmado.", []));
    } else {
      const accepted = quotes.filter(q => q.status === "accepted")
        .map(q => ({ q, ...balanceOf(q) }));
      const withBalance = accepted.filter(row => row.balance > 0);
      const declaredTickets = declaredRows
        ? new Set(declaredRows.map(row => row.ticket_id).filter(Boolean)).size : null;
      const lines = withBalance.map(row => line(
        qref(row.q) + ": aceito " + money(row.total) + " · recebido registrado " +
        moneyOrNoLaunch(row.received,
          payments.some(p => p.quote_id === row.q.id)) +
        " · saldo sem recebimento registrado " + money(row.balance) + ".",
        "commercial", "warn"));
      if (declaredTickets)
        lines.push(line(plural(declaredTickets, "pagamento declarado aguardando sua conferência no banco",
          "pagamentos declarados aguardando sua conferência no banco") +
          " — declaração não é confirmação.", "tickets", "alert"));
      routines.push(routine("controlador-rotina", "controlador-recebiveis",
        "Recebíveis por proposta",
        (withBalance.length || declaredTickets) ? "working" : "ready",
        accepted.length
          ? plural(accepted.length, "proposta aceita conferida", "propostas aceitas conferidas") +
            " (aceito × recebido registrado, item a item)."
          : "Nenhuma proposta aceita registrada ainda; nada a conferir.",
        lines.slice(0, 12),
        { note: "Sem vencimento/recorrência no comercial: isto é saldo registrado, não agenda de cobrança." }));
      // 4) Preparador de cobrança: rascunho gentil do maior saldo.
      const biggest = [...withBalance].sort((a, b) => b.balance - a.balance)[0];
      routines.push(routine("cobranca-rotina", "preparador-cobranca", "Cobrança preparada",
        biggest ? "working" : "ready",
        biggest ? "Rascunho pronto para o maior saldo (" + qref(biggest.q) + "); envio é seu."
          : "Sem saldo aceito sem recebimento registrado; nenhum rascunho necessário.",
        [],
        biggest ? {
          draftLabel: "Rascunho de cobrança gentil — revisar, conferir no banco e enviar por você",
          draft: "Olá! Sobre a proposta #" + (biggest.q.reference ?? "?") +
            ": consta aqui um saldo de " + money(biggest.balance) +
            " ainda sem recebimento registrado. Se já pagou, me avisa que eu confiro e atualizo. " +
            "Se ainda não, combinamos a melhor forma por aqui, sem pressa. — Humberto, PROXITI",
          note: "Nenhuma chave Pix é publicada por esta rotina; forma de pagamento continua decisão sua."
        } : {}));
    }

    // 5) Relator financeiro com ressalva (mês corrente + total registrado).
    if (!summary || !payments) {
      routines.push(routine("relator-rotina", "relator-financeiro", "Relato financeiro do mês",
        "unverified", "Resumo ou pagamentos não verificados nesta leitura.", []));
    } else {
      const monthStart = new Date(now); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
      const inMonth = payments.filter(p => (time(p.occurred_at) ?? 0) >= monthStart.getTime());
      const monthReceived = inMonth.filter(p => p.kind === "received")
        .reduce((sum, p) => sum + (Number(p.amount_cents) || 0), 0);
      const monthRefunded = inMonth.filter(p => p.kind === "refunded")
        .reduce((sum, p) => sum + (Number(p.amount_cents) || 0), 0);
      const byStatus = status => quotes ? quotes.filter(q => q.status === status).length : null;
      const monthLabel = new Date(now).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
      const text = [
        "PROXITI — relato financeiro de " + monthLabel + " (registro manual da dashboard)",
        "Recebido no mês: " + moneyOrNoLaunch(monthReceived, inMonth.length > 0) +
          (monthRefunded ? " · devolvido no mês: " + money(monthRefunded) +
            " · líquido do mês: " + money(monthReceived - monthRefunded) : ""),
        "Total registrado: aceito " +
          moneyOrNoLaunch(summary.accepted_cents, Number(summary.accepted_cents) > 0) +
          " · recebido líquido " +
          moneyOrNoLaunch(summary.received_cents, payments.length > 0) +
          " · saldo aceito sem recebimento " +
          moneyOrNoLaunch(Math.max((Number(summary.accepted_cents) || 0) -
            (Number(summary.received_cents) || 0), 0),
            Number(summary.accepted_cents) > 0),
        "Repasses a parceiro: planejado " +
          moneyOrNoLaunch(summary.payout_planned_cents, Number(summary.payout_planned_cents) > 0) +
          " · registrado como pago " +
          moneyOrNoLaunch(summary.payout_recorded_cents, Number(summary.payout_recorded_cents) > 0),
        quotes ? "Propostas: " + byStatus("draft") + " em rascunho · " + byStatus("issued") +
          " aguardando resposta · " + byStatus("accepted") + " aceitas · " +
          byStatus("declined") + " recusadas." : "Propostas não verificadas nesta leitura.",
        "Ressalva: registro manual, não é saldo bancário, não é nota fiscal e não confirma pagamento declarado."
      ].join("\n");
      routines.push(routine("relator-rotina", "relator-financeiro", "Relato financeiro do mês",
        "ready", "Relato de " + monthLabel + " montado dos registros existentes, com ressalva.",
        [], { draft: text, draftLabel: "Relato estruturado — copiar para onde você guarda" }));
    }

    // 6) Preparador de proposta-rascunho: checklist por rascunho + esqueleto.
    if (!quotes) {
      routines.push(routine("proposta-rotina", "preparador-proposta", "Proposta-rascunho conferida",
        "unverified", "Propostas não verificadas nesta leitura.", []));
    } else {
      const draftsQ = quotes.filter(q => q.status === "draft");
      const checklist = [];
      for (const q of draftsQ.slice(0, 6)) {
        const items = quoteItems ? quoteItems.filter(i => i.quote_id === q.id) : null;
        checklist.push({ label: qref(q) + " tem item", ok: items ? items.length > 0 : null,
          detail: items ? plural(items.length, "item", "itens") : "itens não verificados" });
        checklist.push({ label: qref(q) + " só usa preço vigente (149/249/99/+30)",
          ok: items ? items.every(i => CURRENT_PRICES.includes(Number(i.unit_price_cents))) : null,
          detail: items && items.some(i => !CURRENT_PRICES.includes(Number(i.unit_price_cents)))
            ? "há item fora da tabela: preço só sai com sua aprovação expressa" : "" });
        checklist.push({ label: qref(q) + " com validade futura",
          ok: q.valid_until ? q.valid_until >= today : null,
          detail: q.valid_until ? "validade " + q.valid_until.split("-").reverse().join("/") : "" });
        checklist.push({ label: qref(q) + " sem promessa fora da oferta nas observações",
          ok: honestyFlags(q.client_notes).length === 0,
          detail: honestyFlags(q.client_notes).join("; ") });
      }
      routines.push(routine("proposta-rotina", "preparador-proposta", "Proposta-rascunho conferida",
        draftsQ.length ? "working" : "ready",
        draftsQ.length
          ? plural(draftsQ.length, "proposta em rascunho conferida item a item",
              "propostas em rascunho conferidas item a item") + "."
          : "Nenhum rascunho de proposta; esqueleto vigente abaixo para quando houver demanda.",
        [], {
          checklist: checklist.length ? checklist : null,
          draftLabel: "Esqueleto de proposta vigente — preencher e aprovar preço/prazo por você",
          draft: [
            "Proposta PROXITI — [empresa/pessoa], a partir do chamado #[referência]",
            "Produto: [Raio-X Digital Guiado R$ 149, até 3 estações | Acompanhamento Mensal R$ 249/mês, até 5 estações (+R$ 30/estação) | Casa Organizada R$ 99]",
            "Como funciona: você executa com guia passo a passo e envia evidências pelo portal; a PROXITI analisa, confere e entrega relatório assinado. Ninguém entra no seu computador.",
            "Entregável: [checklist guiado + análise de evidências + relatório com plano de 30 dias + sprint guiado de 7 dias]",
            "Fora do escopo: conserto, formatação, peça, rede física e urgência — indico técnico local se for o caso.",
            "Pagamento: [50% para começar e 50% na entrega do relatório | mensalidade a combinar] — valor e prazo só valem após sua aprovação nesta proposta.",
            "Validade: [data]. Responsável: Humberto Mennella Fernandes Coelho."
          ].join("\n")
        }));
    }

    // 7) Montador de mini-mapa/relatório: estrutura preenchida do chamado.
    if (!tickets || !reports) {
      routines.push(routine("minimapa-rotina", "montador", "Mini-mapa/relatório estruturado",
        "unverified", "Chamados ou relatórios não verificados nesta leitura.", []));
    } else {
      const finalizedIds = new Set(reports.filter(r => r.finalized && r.ticket_id)
        .map(r => r.ticket_id));
      const pending = open.filter(t => ["new", "triage"].includes(t.status) &&
        !finalizedIds.has(t.id));
      const first = pending[0];
      const firstTasks = first && tasks ? tasks.filter(t => t.ticket_id === first.id) : null;
      const firstReports = first ? reports.filter(r => r.ticket_id === first.id) : [];
      const firstEvidence = first && evidenceRows
        ? evidenceRows.filter(row => row.ticket_id === first.id).length : null;
      routines.push(routine("minimapa-rotina", "montador", "Mini-mapa/relatório estruturado",
        pending.length ? "working" : "ready",
        pending.length
          ? plural(pending.length, "triagem sem relatório finalizado",
              "triagens sem relatório finalizado") +
            "; estrutura do " + ref(first) + " montada abaixo."
          : "Nenhuma triagem aguardando mini-mapa.",
        pending.slice(0, 8).map(t => {
          const deadline = businessDeadline(time(t.created_at), 2);
          return line(ref(t) + ": mini-mapa devido em " + dateOnly(deadline) +
            (deadline !== null && deadline < now ? " (VENCIDO)" : "") + ".",
            "tickets", deadline !== null && deadline < now ? "alert" : "info");
        }),
        first ? {
          checklist: [
            { label: "Evidência do cliente no chamado", ok: firstEvidence === null ? null : firstEvidence > 0,
              detail: firstEvidence === null ? "marcadores não verificados"
                : plural(firstEvidence, "marcador de evidência", "marcadores de evidência") +
                  " (arquivo em si depende do bucket ticket-evidence)" },
            { label: "Checklist guiado criado", ok: firstTasks ? firstTasks.length > 0 : null,
              detail: firstTasks ? firstTasks.filter(t => t.state === "done").length + "/" +
                firstTasks.length + " etapas concluídas" : "etapas não verificadas" },
            { label: "Relatório já registrado", ok: firstReports.length > 0,
              detail: firstReports.length
                ? plural(firstReports.length, "versão", "versões") + ", nenhuma finalizada"
                : "nenhuma versão ainda: salvar a estrutura na tela do chamado" }
          ],
          draftLabel: "Estrutura do mini-mapa (" + ref(first) + ") — preencher a análise e assinar por você",
          draft: [
            "Mini-mapa PROXITI — " + ref(first) +
              (first.muse_type ? " · tipo pela triagem: " + first.muse_type : "") +
              (first.muse_urgency ? " · urgência: " + first.muse_urgency : ""),
            "1) Três riscos principais, em ordem: [preencher a partir das evidências, sem inventar]",
            "2) O que corrigir primeiro: [um passo executável pelo cliente, com o guia]",
            "3) A PROXITI resolve? [sim, com Raio-X/Acompanhamento/Casa Organizada | não: indicar o caminho]",
            "Limite declarado: ninguém entra no seu computador; você executa com guia e a PROXITI confere a evidência.",
            "Responsável: Humberto Mennella Fernandes Coelho. [data e assinatura após sua revisão]"
          ].join("\n")
        } : {}));
    }

    // 8) Conferente do sprint de 7 dias.
    if (!tickets) {
      routines.push(routine("sprint-rotina", "conferente-sprint", "Sprint guiado de 7 dias",
        "unverified", "Chamados não verificados nesta leitura.", []));
    } else {
      const waiting = open.filter(t => t.status === "waiting_customer");
      const lines = waiting.map(t => {
        const own = tasks ? tasks.filter(task => task.ticket_id === t.id) : null;
        const done = own ? own.filter(task => task.state === "done").length : null;
        const finalized = reports ? reports.filter(r => r.ticket_id === t.id && r.finalized)
          .sort((a, b) => (time(b.created_at) ?? 0) - (time(a.created_at) ?? 0))[0] : null;
        const sprintDay = finalized ? (daysSince(now, time(finalized.created_at)) ?? 0) + 1 : null;
        return line(ref(t) + ": aguardando evidência do “depois” há " +
          (daysSince(now, touched(t)) ?? 0) + " dia(s)" +
          (own && own.length ? " · etapas " + done + "/" + own.length + " concluídas" : "") +
          (sprintDay ? " · dia " + sprintDay + " de 7 do sprint" +
            (sprintDay > 7 ? " (janela encerrada: fechar ou combinar novo prazo)" : "") : "") + ".",
          "tickets", sprintDay > 7 ? "warn" : "info");
      });
      routines.push(routine("sprint-rotina", "conferente-sprint", "Sprint guiado de 7 dias",
        waiting.length ? "working" : "ready",
        waiting.length ? plural(waiting.length, "chamado aguardando evidência do cliente",
            "chamados aguardando evidência do cliente") + "."
          : "Ninguém aguardando retorno; nenhum sprint para conferir agora.",
        lines.slice(0, 12),
        waiting.length ? {
          draftLabel: "Rascunho de cobrança de evidência — revisar e enviar por você",
          draft: "Olá! Para fechar a conferência do sprint, falta a evidência do “depois” dos itens que você executou. " +
            "Pode enviar pelo portal quando der, sem senha nem dado sensível no print. " +
            "Se travou em algum passo, me diz qual que eu ajusto o guia. — Humberto, PROXITI"
        } : {}));
    }

    // 9) Faxina/saúde contável: lista para decisão, nunca apaga.
    if (!tickets && !quotes) {
      routines.push(routine("faxina-rotina", "faxina", "Faxina e saúde dos registros",
        "unverified", "Chamados e propostas não verificados nesta leitura.", []));
    } else {
      const checklist = [];
      if (tickets) checklist.push({ label: "Chamados marcados como teste",
        ok: !tickets.some(isTestTicket),
        detail: plural(tickets.filter(isTestTicket).length,
          "chamado de teste", "chamados de teste") + " — exclusão é sua, item a item" });
      if (quotes) {
        checklist.push({ label: "Propostas emitidas vencidas sem resposta",
          ok: !quotes.some(q => q.status === "issued" && q.valid_until && q.valid_until < today),
          detail: plural(quotes.filter(q => q.status === "issued" &&
            q.valid_until && q.valid_until < today).length, "proposta", "propostas") });
        checklist.push({ label: "Rascunhos de proposta parados há mais de 7 dias",
          ok: !quotes.some(q => q.status === "draft" &&
            (daysSince(now, time(q.created_at)) ?? 0) > 7),
          detail: plural(quotes.filter(q => q.status === "draft" &&
            (daysSince(now, time(q.created_at)) ?? 0) > 7).length, "rascunho", "rascunhos") });
      }
      if (appointments) checklist.push({ label: "Compromissos planejados já vencidos",
        ok: !appointments.some(a => a.status === "planned" && (time(a.starts_at) ?? Infinity) < now),
        detail: plural(appointments.filter(a => a.status === "planned" &&
          (time(a.starts_at) ?? Infinity) < now).length, "compromisso", "compromissos") });
      if (tickets) checklist.push({ label: "Chamados abertos sem triagem registrada há mais de 48h",
        ok: !open.some(t => !t.muse_triaged_at && touched(t) !== null &&
          now - touched(t) > 48 * 3600 * 1000),
        detail: plural(open.filter(t => !t.muse_triaged_at && touched(t) !== null &&
          now - touched(t) > 48 * 3600 * 1000).length, "chamado", "chamados") });
      const issues = checklist.filter(item => item.ok === false).length;
      routines.push(routine("faxina-rotina", "faxina", "Faxina e saúde dos registros",
        issues ? "working" : "ready",
        issues ? plural(issues, "grupo de inconsistência para sua decisão",
            "grupos de inconsistência para sua decisão") + "; nada é apagado por esta rotina."
          : "Nenhuma inconsistência contável nos registros acessíveis.",
        [], { checklist,
          note: "Aguardando desbloqueio: aceite de privacidade gravado (etapa 3, roteiro item 7, dono GPT) e exclusão real de conta (etapa 8 parte 2, roteiro item 9, dono GPT + sua confirmação por pedido)." }));
    }

    // 10) Guardião de honestidade por regras sobre tudo que pode sair.
    const scan = [];
    if (tickets) for (const t of open.filter(t => String(t.muse_draft || "").trim()))
      scan.push({ label: "Rascunho do " + ref(t), flags: honestyFlags(t.muse_draft), view: "tickets" });
    if (quotes) for (const q of quotes.filter(q => q.status === "draft"))
      scan.push({ label: "Observações da " + qref(q), flags: honestyFlags(q.client_notes), view: "commercial" });
    if (siteContent) for (const row of siteContent.filter(r => r.is_published !== false))
      scan.push({ label: "Bloco do site “" + (row.label || row.content_key || "?") + "”",
        flags: honestyFlags(row.value), view: "settings" });
    if (!tickets && !quotes && !siteContent) {
      routines.push(routine("honestidade-rotina", "guardiao-honestidade",
        "Honestidade do que pode sair", "unverified",
        "Nenhuma fonte de texto verificada nesta leitura.", []));
    } else {
      const flagged = scan.filter(item => item.flags.length);
      routines.push(routine("honestidade-rotina", "guardiao-honestidade",
        "Honestidade do que pode sair",
        flagged.length ? "working" : "ready",
        "Conferência por regras rodou em " + plural(scan.length, "texto", "textos") +
          " (rascunhos, propostas em rascunho e blocos publicados do site): " +
          (flagged.length ? plural(flagged.length, "texto sinalizado", "textos sinalizados") +
            " antes de qualquer envio."
            : "nenhum sinal de promessa fora da oferta."),
        flagged.flatMap(item => item.flags.map(flag =>
          line(item.label + ": " + flag + ".", item.view, "alert"))).slice(0, 12),
        { note: "Regra local, sem leitura de contexto: sinal não é condenação, é revisão sua antes de sair." }));
    }

    // 11) Guardião do site: checklist dos blocos editáveis publicados.
    if (!siteContent) {
      routines.push(routine("site-rotina", "guardiao-site", "Site consistente com a oferta",
        "unverified", "Blocos do site (site_content) não verificados nesta leitura.", []));
    } else {
      const published = siteContent.filter(row => row.is_published !== false);
      const joined = published.map(row => String(row.value || "")).join("\n");
      const checklist = [
        { label: "Blocos publicados lidos", ok: published.length > 0,
          detail: plural(published.length, "bloco", "blocos") +
            " editáveis; texto estático do site não é lido daqui" },
        { label: "Nenhum bloco promete sessão, R$ 500 ou diagnóstico de 20 min",
          ok: published.every(row => honestyFlags(row.value).length === 0),
          detail: published.flatMap(row => honestyFlags(row.value)).join("; ") },
        { label: "Preços vigentes citados nos blocos (149/249/99)",
          ok: /149/.test(joined) && /249/.test(joined) && /99/.test(joined),
          detail: "se faltar, pode estar só no texto estático: conferir no site antes de concluir" },
        { label: "Piloto WhatsApp rotulado como piloto, sem venda",
          ok: !/whatsapp/i.test(joined) || /piloto/i.test(joined),
          detail: /whatsapp/i.test(joined) ? "" : "WhatsApp não citado nos blocos lidos" }
      ];
      const issues = checklist.filter(item => item.ok === false).length;
      routines.push(routine("site-rotina", "guardiao-site", "Site consistente com a oferta",
        issues ? "working" : "ready",
        issues ? plural(issues, "item do checklist para corrigir via PR aprovado",
            "itens do checklist para corrigir via PR aprovado") + "."
          : "Checklist dos blocos publicados sem sinal fora da oferta.",
        [], { checklist,
          note: "Aguardando desbloqueio: sem medição de visitas — a RPC proxiti_pageview não existe (sonda 22/12: 404); nada é afirmado sobre tráfego. Dono: GPT (etapa8 parte 1, roteiro item 4)." }));
    }

    // 12) Resumidor do dia como lista de ações priorizada.
    const actions = [];
    if (tickets) {
      const escalated = open.filter(t => t.muse_escalate);
      if (escalated.length) actions.push(line("Revisar " +
        plural(escalated.length, "chamado escalonado", "chamados escalonados") +
        " (" + escalated.slice(0, 4).map(ref).join(", ") + ").", "tickets", "alert"));
      const overdue = open.filter(t => ["new", "triage"].includes(t.status) &&
        (businessDeadline(time(t.created_at), 2) ?? Infinity) < now);
      if (overdue.length) actions.push(line("Mini-mapa vencido: " +
        overdue.slice(0, 4).map(ref).join(", ") + ".", "tickets", "alert"));
    }
    if (declaredRows && declaredRows.length)
      actions.push(line("Conferir no banco " +
        plural(new Set(declaredRows.map(r => r.ticket_id).filter(Boolean)).size,
          "pagamento declarado", "pagamentos declarados") + ".", "tickets", "warn"));
    if (quotes) {
      const expired = quotes.filter(q => q.status === "issued" &&
        q.valid_until && q.valid_until < today);
      if (expired.length) actions.push(line("Follow-up ou encerramento de " +
        plural(expired.length, "proposta vencida", "propostas vencidas") +
        " (" + expired.slice(0, 4).map(qref).join(", ") + ").", "commercial", "warn"));
      const draftsQ = quotes.filter(q => q.status === "draft");
      if (draftsQ.length) actions.push(line("Revisar " +
        plural(draftsQ.length, "proposta em rascunho", "propostas em rascunho") +
        " antes de emitir.", "commercial", "info"));
    }
    routines.push(routine("resumidor-rotina", "resumidor", "Ações do dia, em ordem",
      !tickets && !quotes ? "unverified" : actions.length ? "working" : "ready",
      !tickets && !quotes ? "Fontes não verificadas nesta leitura."
        : actions.length ? plural(actions.length, "ação derivada dos registros",
            "ações derivadas dos registros") + ", da mais urgente para a menos."
          : "Sem ação pendente derivável dos registros acessíveis agora.",
      actions.slice(0, 6),
      { note: "Aguardando desbloqueio: entrega fora da dashboard sem provedor de e-mail (roteiro itens 5–6; dono Humberto conta/DNS, GPT etapa 4)." }));

    return routines;
  }

  // ---- Lote 3: fila de decisões, histórico e controle real ----
  // Tudo abaixo é puro e testável. Item derivado aponta para a tela de
  // origem e nunca finge aprovação registrada; item de tabela só existe
  // quando agent_decisions existe. Texto de rascunho derivado não sai
  // daqui: só os sinais do guardião de honestidade.
  const KIND_LABELS = {
    reply_draft: "Rascunho de resposta",
    report_draft: "Mini-mapa/relatório",
    proposal_draft: "Proposta em rascunho",
    outreach_draft: "Abordagem preparada",
    content_draft: "Conteúdo para revisar",
    charge_draft: "Cobrança preparada",
    payment_declared: "Pagamento declarado para conferir",
    triage_deadline: "Prazo de mini-mapa",
    followup_due: "Follow-up de proposta",
    other: "Decisão"
  };
  const HONESTY_RULES = [
    [/sess[ãa]o remota|acesso remoto|entramos no seu computador|acessamos seu computador|controle remoto/i,
      "promete sessão/acesso à máquina, que não existe no modelo atual"],
    [/R\$\s?500\b/, "cita R$ 500, preço aposentado (vigente: R$ 149 / R$ 249/mês / R$ 99)"],
    [/20\s?min(utos)?\b[^.]{0,40}diagn[óo]stico|diagn[óo]stico[^.]{0,40}20\s?min/i,
      "promete diagnóstico de 20 min; o vigente é triagem assíncrona"],
    [/\bnossa equipe\b|\bequipe de suporte\b/i, "fala em equipe; a PROXITI é solo, com aprovação do Humberto"],
    [/monitoramento (24\s?h|cont[íi]nuo|em tempo real)/i,
      "promete monitoramento contínuo, que não é entregue hoje"],
    [/whatsapp[^.]{0,60}(pronto|dispon[íi]vel|contrate|assine)/i,
      "trata o piloto WhatsApp como pronto; é piloto em construção, sem venda"],
    [/contabil|cont[áa]bil|certificado fiscal|fechamento fiscal/i,
      "usa o nicho fiscal/escritório, que saiu do plano"],
    [/envie (sua )?senha|passe (sua )?senha|c[óo]digo de verifica[çc][ãa]o/i,
      "pede senha/código, que nunca se pede ao cliente"]
  ];
  function honestyFlags(text) {
    const value = String(text || "");
    if (!value.trim()) return [];
    return HONESTY_RULES.filter(([pattern]) => pattern.test(value)).map(([, label]) => label);
  }

  // Itens reais deriváveis hoje, sem tabela nova. Ordena por risco e idade.
  function deriveDecisions(input = {}) {
    const now = Number(input.now) || Date.now();
    const tickets = Array.isArray(input.tickets) ? input.tickets : null;
    const quotes = Array.isArray(input.quotes) ? input.quotes : null;
    const declaredRows = Array.isArray(input.declaredRows) ? input.declaredRows : null;
    const items = [];
    const ageDays = ms => ms === null ? null : Math.max(0, Math.floor((now - ms) / 86400000));
    if (tickets) {
      for (const ticket of tickets) {
        if (!OPEN.includes(ticket.status) || isTestTicket(ticket)) continue;
        const draft = String(ticket.muse_draft || "").trim();
        if (!draft) continue;
        const urgent = !!ticket.muse_escalate ||
          ["critica", "alta"].includes(String(ticket.muse_urgency || ""));
        items.push({
          id: "derived:reply_draft:" + ticket.id, origin: "derived",
          kind: "reply_draft", kindLabel: KIND_LABELS.reply_draft,
          agentKey: "rascunhista",
          title: "Rascunho aguardando revisão — chamado #" + (ticket.reference ?? "?"),
          detail: (urgent ? "Escalonado/urgente: revise primeiro. " : "") +
            "O texto mora no chamado; aprovar e enviar acontece lá, por você.",
          flags: honestyFlags(draft),
          view: "tickets", rank: urgent ? 0 : 2,
          at: time(ticket.updated_at) ?? time(ticket.created_at)
        });
      }
    }
    if (declaredRows) {
      const latestByTicket = new Map();
      for (const row of declaredRows) {
        if (!row.ticket_id) continue;
        const at = time(row.created_at);
        const current = latestByTicket.get(row.ticket_id);
        if (!current || (at ?? 0) > (current.at ?? 0)) latestByTicket.set(row.ticket_id, { at });
      }
      const referenceById = new Map((tickets || []).map(t => [t.id, t.reference]));
      for (const [ticketId, info] of latestByTicket) {
        items.push({
          id: "derived:payment_declared:" + ticketId, origin: "derived",
          kind: "payment_declared", kindLabel: KIND_LABELS.payment_declared,
          agentKey: "controlador-recebiveis",
          title: "Pagamento declarado para conferir" +
            (referenceById.has(ticketId) ? " — chamado #" + referenceById.get(ticketId) : ""),
          detail: "Declaração do cliente não é confirmação: confira no banco e registre no Comercial.",
          flags: [], view: "tickets", rank: 1, at: info.at
        });
      }
    }
    // Lote 4: urgências das rotinas também entram na fila derivada.
    if (tickets) {
      for (const ticket of tickets) {
        if (!["new", "triage"].includes(ticket.status) || isTestTicket(ticket)) continue;
        const deadline = businessDeadline(time(ticket.created_at), 2);
        if (deadline === null || deadline > now + 86400000) continue;
        items.push({
          id: "derived:triage_deadline:" + ticket.id, origin: "derived",
          kind: "triage_deadline", kindLabel: KIND_LABELS.triage_deadline,
          agentKey: "vigia-parado",
          title: (deadline < now ? "Mini-mapa vencido" : "Mini-mapa vencendo") +
            " — chamado #" + (ticket.reference ?? "?"),
          detail: "Prazo de 2 dias úteis da triagem gratuita: devido em " +
            dateOnly(deadline) + ". Estrutura do mini-mapa está nas rotinas; a análise e o envio são seus.",
          flags: [], view: "tickets", rank: deadline < now ? 0 : 2,
          at: time(ticket.created_at)
        });
      }
    }
    if (quotes) {
      const todayKey = new Date(now).toISOString().slice(0, 10);
      for (const quote of quotes) {
        if (quote.status !== "issued" || !quote.valid_until || quote.valid_until >= todayKey)
          continue;
        items.push({
          id: "derived:followup_due:" + quote.id, origin: "derived",
          kind: "followup_due", kindLabel: KIND_LABELS.followup_due,
          agentKey: "vigia-followup",
          title: "Proposta vencida sem resposta — proposta #" + (quote.reference ?? "?"),
          detail: "Validade encerrada em " +
            quote.valid_until.split("-").reverse().join("/") +
            ". Rascunho de follow-up está nas rotinas; enviar ou encerrar é decisão sua.",
          flags: [], view: "commercial", rank: 2, at: time(quote.created_at)
        });
      }
      for (const quote of quotes) {
        if (quote.status !== "draft") continue;
        items.push({
          id: "derived:proposal_draft:" + quote.id, origin: "derived",
          kind: "proposal_draft", kindLabel: KIND_LABELS.proposal_draft,
          agentKey: "preparador-proposta",
          title: "Proposta em rascunho — proposta #" + (quote.reference ?? "?"),
          detail: "Preço e prazo só saem com sua aprovação, na tela Comercial.",
          flags: [], view: "commercial", rank: 3, at: time(quote.created_at)
        });
      }
    }
    for (const item of items) item.ageDays = ageDays(item.at);
    items.sort((a, b) => a.rank - b.rank || (a.at ?? Infinity) - (b.at ?? Infinity));
    return items;
  }

  // Erro do PostgREST, sem converter falha em zero:
  // - tabela/RPC ausente (404/PGRST205) = pacote SQL ainda não aplicado;
  // - 401/403/42501 "permission denied" = tabela existe sem grant/RLS
  //   utilizável (pacote aplicado parcialmente) ou sessão sem permissão.
  //   Tabela ausente NÃO retorna 401 no PostgREST; por isso os dois casos
  //   têm estado e instrução diferentes na tela.
  function classifyBackendError(error) {
    if (!error) return "ok";
    const code = String(error.code || "");
    const status = Number(error.status) || 0;
    const message = String(error.message || "");
    if (["PGRST205", "PGRST202", "42P01", "42883"].includes(code) || status === 404 ||
        /could not find the (table|function)|does not exist|schema cache/i.test(message))
      return "missing";
    if (status === 401 || status === 403 || code === "42501" ||
        /permission denied|jwt|unauthorized|forbidden/i.test(message))
      return "unauthorized";
    return "error";
  }
  // Texto honesto por estado do backend de agentes (fila/histórico/controle).
  function backendStateText(state) {
    return {
      missing: "não verificado — pacote SQL de agentes ainda não aplicado " +
        "(tabela agent_* ausente). Instrução: aplicar supabase/agents_control_v1.sql " +
        "via GPT; até lá, só itens derivados são exibidos e nenhum zero é afirmado.",
      unauthorized: "não verificado — leitura recusada (401/403: tabela sem " +
        "grant/RLS utilizável ou sessão sem permissão; pacote SQL provavelmente " +
        "aplicado parcialmente). Instrução: reaplicar o passo de RLS/grants do " +
        "pacote via GPT e conferir proxiti_is_admin(); nenhum zero é afirmado.",
      error: "não verificado — falha ao ler o backend de agentes nesta leitura; " +
        "atualize a leitura. Nenhum zero é afirmado.",
      idle: "não verificado — leitura ainda não realizada nesta abertura da sala."
    }[state] || "";
  }

  function normalizeSettings(rows) {
    if (!Array.isArray(rows)) return null;
    const byKey = {};
    for (const row of rows) {
      if (!row || typeof row.agent_key !== "string") continue;
      byKey[row.agent_key] = {
        enabled: row.enabled !== false,
        reason: String(row.paused_reason || ""),
        updatedAt: row.updated_at || null
      };
    }
    return { byKey, globalPaused: byKey.__all__ ? !byKey.__all__.enabled : false };
  }

  const KIND_RANK = { triage_deadline: 0, payment_declared: 1, reply_draft: 2,
    followup_due: 2, report_draft: 2, proposal_draft: 3, charge_draft: 3,
    outreach_draft: 3, content_draft: 3, other: 3 };
  function normalizeDecisions(rows, now = Date.now()) {
    if (!Array.isArray(rows)) return null;
    return rows.filter(row => row && row.status === "pending").map(row => {
      const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
      const text = typeof payload.text === "string" ? payload.text : "";
      return {
        id: row.id, origin: "table", kind: row.kind,
        kindLabel: KIND_LABELS[row.kind] || KIND_LABELS.other,
        agentKey: row.agent_key, title: String(row.title || KIND_LABELS.other),
        detail: typeof payload.detail === "string" ? payload.detail : "",
        text, flags: honestyFlags(text),
        sourceType: row.source_type || "none", sourceId: row.source_id || null,
        view: row.source_type === "quote" ? "commercial"
          : row.source_type === "ticket" ? "tickets" : null,
        rank: KIND_RANK[row.kind] ?? 3,
        at: time(row.created_at),
        ageDays: time(row.created_at) === null ? null
          : Math.max(0, Math.floor((now - time(row.created_at)) / 86400000))
      };
    }).sort((a, b) => a.rank - b.rank || (a.at ?? Infinity) - (b.at ?? Infinity));
  }
  // Lote 6: fila única de verdade — registrada e derivada na mesma ordem
  // (risco, depois idade), sem esconder a origem de cada item.
  function mergeDecisions(tableItems, derivedItems) {
    return [...(tableItems || []), ...(derivedItems || [])]
      .sort((a, b) => (a.rank ?? 3) - (b.rank ?? 3) ||
        (a.at ?? Infinity) - (b.at ?? Infinity));
  }

  const ACTION_LABELS = {
    decision_queued: "Item entrou na fila de decisões",
    decision_approve: "Decisão aprovada pelo Humberto (nada enviado)",
    decision_edit: "Decisão editada e aprovada pelo Humberto (nada enviado)",
    decision_discard: "Item descartado pelo Humberto",
    decision_blocked: "Item bloqueado por pausa/desligamento",
    global_pause: "Pausa geral ligada pelo Humberto",
    global_resume: "Pausa geral retirada pelo Humberto",
    agent_enabled: "Agente permitido trabalhar",
    agent_disabled: "Agente desligado pelo Humberto",
    triage_recorded: "Triagem registrada em chamado",
    draft_recorded: "Rascunho registrado em chamado",
    auto_reply_sent: "Auto-resposta de simples enviada"
  };
  // Histórico útil: resumo genérico ("Ação registrada") é substituído pela
  // descrição derivável da ação; resumo específico é mantido como gravado.
  function describeActivity(action, summary) {
    const text = String(summary || "").trim();
    const label = ACTION_LABELS[action] || "";
    if (text && !/^a[çc][ãa]o registrada\.?$/i.test(text)) return text;
    return label || text || "Registro sem descrição derivável";
  }
  // Objeto/cliente/resultado/evidência quando derivável da origem carregada;
  // sem origem resolvível, declara a ausência — nunca inventa cliente.
  function activityObject(row, context = {}) {
    const tickets = Array.isArray(context.tickets) ? context.tickets : [];
    const quotes = Array.isArray(context.quotes) ? context.quotes : [];
    if (row.source_type === "ticket" && row.source_id) {
      const ticket = tickets.find(t => t.id === row.source_id);
      return ticket
        ? "Chamado #" + (ticket.reference ?? "?") +
          (ticket.customer_name ? " · cliente " + ticket.customer_name : "") +
          (ticket.subject ? " · " + ticket.subject : "")
        : "Chamado de origem fora dos registros carregados";
    }
    if (row.source_type === "quote" && row.source_id) {
      const quote = quotes.find(q => q.id === row.source_id);
      if (!quote) return "Proposta de origem fora dos registros carregados";
      const ticket = tickets.find(t => t.id === quote.ticket_id);
      return "Proposta #" + (quote.reference ?? "?") +
        (ticket ? " · chamado #" + (ticket.reference ?? "?") +
          (ticket.customer_name ? " · cliente " + ticket.customer_name : "") : "");
    }
    if (row.source_type === "customer" && row.source_id)
      return "Cadastro de cliente (detalhe na área Clientes)";
    if (row.decision_id) return "Item da fila de decisões";
    return "Sem objeto vinculado registrado";
  }
  const ACTION_OUTCOME = {
    decision_queued: "aguardando sua decisão", decision_approve: "aprovado por você",
    decision_edit: "editado e aprovado por você", decision_discard: "descartado por você",
    decision_blocked: "bloqueado, nada executado", global_pause: "agentes pausados",
    global_resume: "agentes retomados", agent_enabled: "agente permitido",
    agent_disabled: "agente desligado", triage_recorded: "triagem gravada",
    draft_recorded: "rascunho gravado", auto_reply_sent: "auto-resposta enviada"
  };
  function normalizeActivity(rows, context = {}) {
    if (!Array.isArray(rows)) return null;
    return rows.filter(row => row && (row.summary || row.action)).map(row => ({
      id: row.id, agentKey: row.agent_key, action: String(row.action || ""),
      actionLabel: ACTION_LABELS[row.action] || "",
      summary: describeActivity(row.action, row.summary),
      object: activityObject(row, context),
      outcome: ACTION_OUTCOME[row.action] || "resultado não derivável do registro",
      evidence: row.decision_id
        ? "evidência: item da fila de decisões vinculado"
        : row.source_type && row.source_id
          ? "evidência: registro de origem (" + row.source_type + ") na tela dele"
          : "sem evidência vinculada registrada",
      sourceType: row.source_type || "none", sourceId: row.source_id || null,
      at: time(row.created_at)
    })).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  }

  // Lote 6: alertas consolidados derivados de dados reais — triagem/
  // chamado parado e vencendo, proposta vencendo/vencida, compromisso
  // vencido e rotina/fonte falhada. Fonte ausente vira alerta de "não
  // verificado", nunca silêncio nem zero.
  function deriveAlerts(input = {}) {
    const now = Number(input.now) || Date.now();
    const tickets = Array.isArray(input.tickets) ? input.tickets : null;
    const quotes = Array.isArray(input.quotes) ? input.quotes : null;
    const appointments = Array.isArray(input.appointments) ? input.appointments : null;
    const failures = Array.isArray(input.failures) ? input.failures : [];
    const alerts = [];
    const push = (severity, text, view) => alerts.push({ severity, text, view: view || null });
    if (tickets) {
      const open = tickets.filter(t => OPEN.includes(t.status) && !isTestTicket(t));
      const touched = t => time(t.updated_at) ?? time(t.created_at);
      for (const t of open.filter(t => ["new", "triage"].includes(t.status))) {
        const deadline = businessDeadline(time(t.created_at), 2);
        if (deadline !== null && deadline < now)
          push("alert", "Triagem vencida: mini-mapa do chamado #" + (t.reference ?? "?") +
            " era devido em " + dateOnly(deadline) + " (2 dias úteis).", "tickets");
        else if (deadline !== null && deadline <= now + 86400000)
          push("warn", "Triagem vencendo: mini-mapa do chamado #" + (t.reference ?? "?") +
            " devido em " + dateOnly(deadline) + ".", "tickets");
      }
      for (const t of open.filter(t => t.status !== "waiting_customer" &&
          touched(t) !== null && now - touched(t) > 48 * 3600 * 1000))
        push("warn", "Chamado parado há " + daysSince(now, touched(t)) + " dia(s): #" +
          (t.reference ?? "?") + " sem movimento registrado.", "tickets");
      for (const t of open.filter(t => t.status === "waiting_customer" &&
          (daysSince(now, touched(t)) ?? 0) >= 7))
        push("info", "Aguardando cliente há " + daysSince(now, touched(t)) + " dia(s): #" +
          (t.reference ?? "?") + " — cobrar só com mensagem aprovada por você.", "tickets");
    }
    if (quotes) {
      const today = new Date(now).toISOString().slice(0, 10);
      const in3Days = new Date(now + 3 * 86400000).toISOString().slice(0, 10);
      for (const q of quotes.filter(q => q.status === "issued" && q.valid_until)) {
        if (q.valid_until < today)
          push("alert", "Proposta vencida sem resposta: #" + (q.reference ?? "?") +
            " (validade " + q.valid_until.split("-").reverse().join("/") + ").", "commercial");
        else if (q.valid_until <= in3Days)
          push("warn", "Proposta vencendo em até 3 dias: #" + (q.reference ?? "?") +
            " (validade " + q.valid_until.split("-").reverse().join("/") + ").", "commercial");
      }
    }
    if (appointments)
      for (const a of appointments.filter(a => a.status === "planned" &&
          (time(a.starts_at) ?? Infinity) < now))
        push("warn", "Compromisso planejado já vencido na agenda (" +
          stamp(time(a.starts_at)) + "), sem confirmação registrada.", "agenda");
    for (const failure of failures)
      push("alert", "Rotina/fonte falhada nesta leitura: " + failure +
        ". O que depende dela está “não verificado”, nunca zero.", null);
    const order = { alert: 0, warn: 1, info: 2 };
    return alerts.sort((a, b) => order[a.severity] - order[b.severity]).slice(0, 15);
  }

  function catalog() {
    return derive({ now: 0 }).departments.flatMap(department =>
      department.agents.map(item => ({
        key: item.key, name: item.name, department: department.key,
        departmentTitle: department.title
      })));
  }

  const api = Object.freeze({
    derive, deriveRoutines, businessDeadline, LABELS, KIND_LABELS, honestyFlags,
    deriveDecisions, classifyBackendError, backendStateText, isTestTicket,
    describeActivity, activityObject, normalizeSettings, normalizeDecisions,
    normalizeActivity, catalog, mergeDecisions, deriveAlerts
  });
  if (typeof window !== "undefined") window.PROXITI_AGENTS_MODEL = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
