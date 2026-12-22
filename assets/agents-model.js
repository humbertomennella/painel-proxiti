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
  const stamp = ms => ms === null ? "sem registro ainda" :
    new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const plural = (count, one, many) => count + " " + (count === 1 ? one : many);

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

    const open = tickets ? tickets.filter(t => OPEN.includes(t.status)) : [];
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
    const testTickets = tickets
      ? tickets.filter(t => /\bteste\b/i.test(String(t.subject || ""))).length : 0;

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

    const agent = (key, name, does, state, pending, lastMs, lock, note) => ({
      key, name, does, state, stateLabel: LABELS[state], pending,
      lastActivity: "Última atividade: " + stamp(lastMs === -Infinity ? null : lastMs),
      lock, note: note || ""
    });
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
            "Regras locais e do servidor. Reclassificação pelo Muse está bloqueada: a fila Muse retorna 401 (segredo divergente)."),
          agent("respondedor", "Respondedor de simples",
            "Responderia sozinho só o simples autorizado, uma única vez.",
            "blocked",
            "Não afirmar ligado: depende da migração muse_auto_reply_v1 aplicada e da Edge Function republicada.",
            null,
            "Trava: nunca responde preço, segurança, perda de dados ou insatisfação.",
            "Bloqueio exato: migração não verificada no banco e fila Muse em 401."),
          agent("rascunhista", "Rascunhista",
            "Prepara rascunho de resposta por regras para você revisar e enviar.",
            !tickets ? "unverified" : drafts.length ? "working" : "ready",
            !tickets ? noTickets : drafts.length
              ? plural(drafts.length, "rascunho aguardando sua revisão",
                  "rascunhos aguardando sua revisão")
              : "Sem demanda: nenhum rascunho aguardando revisão.",
            null,
            "Trava: nunca envia; o envio é sempre seu.",
            "Rascunho escrito pelo Muse está bloqueado: a fila Muse retorna 401.")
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
            "Bloqueio exato: o bucket privado ticket-evidence não existe; a evidência do cliente ainda não mora no chamado."),
          agent("montador", "Montador de mini-mapa/relatório",
            "Monta o mini-mapa da triagem e o relatório do Raio-X para sua assinatura.",
            !reports ? "unverified" : "ready",
            !reports ? "Fonte de relatórios indisponível nesta leitura."
              : reports.length
                ? plural(reports.length, "relatório registrado", "relatórios registrados") +
                  " (" + plural(finalizedReports, "finalizado", "finalizados") + ")."
                : "Sem demanda registrada: nenhum relatório montado ainda.",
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
        subtitle: "Site honesto, conteúdo do @proxi_ti e leitura de mercado com fonte.",
        agents: [
          agent("guardiao-site", "Guardião do Site",
            "Confere se o site promete só o que pode ser entregue hoje.",
            "ready",
            "Sem medição de visitas: a RPC de analytics não existe, então nada é afirmado sobre tráfego.",
            null,
            "Trava: correção só via PR aprovado; nunca promete sessão, R$ 500/mês ou diagnóstico de 20 min.",
            "Bloqueio da medição: RPC proxiti_pageview inexistente."),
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
        subtitle: "Recebíveis registrados, cobrança preparada e relato sem fingir banco.",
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
                ? "Aceito " + money(acceptedCents) + " · recebido registrado " +
                  money(receivedCents) + " · saldo sem recebimento registrado " +
                  money(openBalanceCents) + "."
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
              : "Recebido líquido registrado: " + money(receivedCents) +
                " · aceito: " + money(acceptedCents) + ".",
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
            "Bloqueio exato: sem provedor de e-mail configurado (Resend/Brevo), secrets e triggers pendentes."),
          agent("vigia-parado", "Vigia de parado",
            "Sinaliza chamado aberto sem movimento há mais de 48 horas.",
            !tickets ? "unverified" : stuck.length ? "working" : "ready",
            !tickets ? noTickets : stuck.length
              ? plural(stuck.length, "chamado parado há mais de 48 horas",
                  "chamados parados há mais de 48 horas")
              : "Sem demanda: nenhum chamado parado há mais de 48 horas.",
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
            !tickets && !quotes ? "unverified"
              : (expiredQuotes.length || testTickets) ? "working" : "ready",
            [
              quotes
                ? plural(expiredQuotes.length, "proposta vencida sem resposta",
                    "propostas vencidas sem resposta") + "."
                : "Propostas não verificadas nesta leitura.",
              tickets
                ? plural(testTickets, "chamado marcado como teste",
                    "chamados marcados como teste") + "."
                : "Chamados não verificados nesta leitura."
            ].join(" "),
            null,
            "Trava: só marca e lista; exclusão continua sendo sua, item a item.",
            "Aceite de privacidade gravado e exclusão real de conta dependem das etapas 3 e 8.")
        ]
      },
      {
        key: "qualidade", title: "Qualidade e Honestidade",
        subtitle: "Conferência do que sai e resumo do dia só com número derivado.",
        agents: [
          agent("guardiao-honestidade", "Guardião de honestidade",
            "Relê rascunho, proposta e post antes da sua aprovação.",
            !tickets && !quotes ? "unverified"
              : (drafts.length || draftQuotes.length) ? "working" : "ready",
            !tickets && !quotes ? "Fontes indisponíveis nesta leitura."
              : (drafts.length || draftQuotes.length)
                ? plural(drafts.length + draftQuotes.length,
                    "item aguardando conferência antes de sair",
                    "itens aguardando conferência antes de sair")
                : "Sem demanda: nenhum rascunho ou proposta aguardando conferência.",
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
            (summary ? " · saldo aceito sem recebimento registrado: " + money(openBalanceCents) + "." : ".")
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

    return { departments, summaryLines: summaryLines.slice(0, 5), readAt: now };
  }

  const api = Object.freeze({ derive, LABELS });
  if (typeof window !== "undefined") window.PROXITI_AGENTS_MODEL = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
