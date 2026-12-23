import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import { triageText, conversationReplyFor } from "./muse-triage.ts";
import { AI_MONTHLY_CAP_BRL_CENTS, AI_DEFAULT_MODEL, AI_MAX_OUTPUT_TOKENS,
  aiReserveCents, buildAiMessages, validateAiReply } from "./llm-assistant.ts";

const PROJECT_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const PUBLIC_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const ADMIN_PANEL = Deno.env.get("PROXITI_PANEL_URL") || "https://humbertomennella.github.io/painel-proxiti/";
const ORIGINS = new Set([
  "https://proxiti.com.br",
  "https://www.proxiti.com.br",
  "https://humbertomennella.github.io",
  "https://central.proxiti.com.br"
]);
const admin = createClient(PROJECT_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const json = (data: unknown, code = 200, origin = "") =>
  new Response(JSON.stringify(data), { status: code, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...(origin && ORIGINS.has(origin) ? { "access-control-allow-origin": origin, "vary": "Origin" } : {})
  } });
const clean = (v: unknown, max: number): string => typeof v === "string" ? v.trim().slice(0, max + 1) : "";
const validEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 254;
const validUuid = (s: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
const bytesToHex = (data: Uint8Array): string => Array.from(data).map(n => n.toString(16).padStart(2, "0")).join("");
async function digest(text: string): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}
async function signedIdentity(value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))));
}
function token(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(b).map(n => n.toString(16).padStart(2, "0")).join("");
}
async function limit(identity: string, hourly: boolean, max: number): Promise<boolean> {
  const now = new Date(), bucket = new Date(now);
  if (hourly) { bucket.setUTCMinutes(0, 0, 0); }
  else { bucket.setUTCHours(0, 0, 0, 0); }
  const hash = await signedIdentity(identity);
  const { data, error } = await admin.rpc("proxiti_consume_limit", { p_identity: hash, p_bucket: bucket.toISOString(), p_limit: max });
  if (error) throw error;
  return data === true;
}
async function checkTicket(id: string, secret: string) {
  if (!validUuid(id) || !/^[a-f0-9]{64}$/i.test(secret)) return null;
  const hash = await digest(secret);
  const { data, error } = await admin.from("support_tickets")
    .select("id,reference,subject,status,assigned_to,source,created_at")
    .eq("id", id).eq("access_hash", hash).maybeSingle();
  return error ? null : data;
}
async function onlineStaff() {
  const cutoff = new Date(Date.now() - 60000).toISOString();
  const { data, error } = await admin.from("staff_presence")
    .select("staff_id,last_seen,profiles!inner(role,status,permissions)")
    .gte("last_seen",cutoff).order("last_seen",{ascending:false}).limit(30);
  if (error) throw error;
  return (data ?? []).filter((x: any) => x.profiles?.status === "active" &&
    (x.profiles?.role === "administrator" || (x.profiles?.permissions?.chat === true && x.profiles?.permissions?.tickets_view === true)));
}


/** Aviso administrativo sem dados pessoais: ativado somente após cadastrar RESEND_API_KEY no Supabase. */
async function notifyAdministrators(reference: number, event: "created" | "customer_reply" | "quote_decision" | "muse_critical", eventId: string): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY") || "";
  if (!apiKey) return;
  try {
    const { data: profiles, error: listError } = await admin.from("profiles")
      .select("id").eq("role", "administrator").eq("status", "active").limit(5);
    if (listError) throw listError;
    const recipients: string[] = [];
    for (const profile of profiles || []) {
      const { data, error } = await admin.auth.admin.getUserById(profile.id);
      const address = data?.user?.email?.trim().toLowerCase();
      if (!error && address && validEmail(address)) recipients.push(address);
    }
    const to = [...new Set(recipients)];
    if (!to.length) { console.warn("PROXITI: nenhum administrador com e-mail para o aviso."); return; }
    const number = String(reference);
    const title = event === "created" ? "Novo chamado" :
      event === "quote_decision" ? "Cliente respondeu ao orçamento" :
      event === "muse_critical" ? "Chamado crítico — triagem Muse" : "Nova mensagem de cliente";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "proxiti/" + event + "/" + eventId
      },
      body: JSON.stringify({
        from: "Central PROXITI <alertas@envios.proxiti.com.br>",
        to,
        subject: "[PROXITI] " + title + " #" + number,
        text: title + " no chamado #" + number + ".\n\nAcesse a Central Tecnica para visualizar e atender: " +
          ADMIN_PANEL + "\n\nEsta mensagem e automatica. Nao responda a este e-mail."
      }),
      signal: AbortSignal.timeout(4500)
    });
    if (!response.ok) console.warn("PROXITI: Resend retornou HTTP " + response.status + " ao enviar aviso.");
  } catch (error) {
    console.warn("PROXITI: aviso por e-mail indisponível (chamado preservado).",
      error instanceof Error ? error.name : "unknown");
  }
}


/** Lote 5 · Controle real dos agentes (agent_settings, lote 3).
 * Fail-closed: erro, tabela ausente ou agente desligado/pausa geral =
 * NÃO age. Sem o SQL do lote 3 aplicado, a auto-resposta e a gravação
 * da fila ficam desligadas por construção — nunca ligadas por omissão. */
async function agentMayAct(agentKey: string): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("proxiti_agent_may_act", { p_agent_key: agentKey });
    return !error && data === true;
  } catch { return false; }
}
/** Registro em agent_activity (append-only). Best-effort: se o lote 3
 * ainda não foi aplicado, o chamado nunca quebra por causa do registro;
 * resumo curto, sem texto do cliente nem dado sensível. */
async function logAgentActivity(agentKey: string, action: string, summary: string, ticketId: string | null): Promise<void> {
  try {
    await admin.rpc("proxiti_agent_log_activity", {
      p_agent_key: agentKey, p_action: action, p_summary: summary.slice(0, 500),
      p_source_type: ticketId ? "ticket" : "none", p_source_id: ticketId,
    });
  } catch { /* registro é best-effort; a ação principal já foi decidida */ }
}


/** Assistente PROXITI em TODA mensagem nova do cliente (criação e
 * conversa existente, chat público e portal), como máquina de estados
 * sobre a conversa já gravada (support_messages): abertura/diagnóstico
 * guiado por tema, plano um passo por vez sem repetir passo tentado,
 * acompanhamento pelo resultado, fechamento só com confirmação do
 * cliente (status resolved) e escalação em complexidade alta ou
 * travamento. Simples/média responde; alta confirma e escala para
 * Humberto, sem prometer presencial/remoto e sem pedir senha. Só
 * dispara a partir de mensagem sender_kind customer já gravada — nunca
 * da própria resposta (sem loop). Se staff já respondeu, o assistente
 * silencia e o humano é dono da conversa. Dedupe: mesmo texto
 * automático em 15 min não repete; teto de 16 respostas/hora por
 * chamado (conversa guiada multi-turno, estados sempre avançam ou
 * escalam). Interruptor respondedor/pausa geral mandam: desligado =
 * nada enviado. */
async function assistantReply(ticket: { id: string; reference: number; subject?: string }, content: string, context: string): Promise<void> {
  const subject = ticket.subject || "";
  // Histórico completo gravado (a mensagem do cliente já foi inserida
  // em todos os caminhos); sem ele, cai para a mensagem atual sozinha.
  let history: Array<{ sender_kind: string; body: string; created_at: string }> = [];
  try {
    const { data } = await admin.from("support_messages")
      .select("sender_kind,body,created_at").eq("ticket_id", ticket.id)
      .order("created_at", { ascending: false }).limit(150);
    history = (data || []).reverse();
  } catch { history = []; }
  if (!history.length)
    history = [{ sender_kind: "customer", body: content, created_at: new Date().toISOString() }];
  const auto = conversationReplyFor(subject, history);
  // IA conversacional (teto R$30/mês, aprovado 23/12/2026): só com
  // chave no segredo OPENAI_API_KEY e reserva atômica dentro do teto;
  // sem chave, teto batido, erro ou saída inválida = máquina de
  // estados (auto) responde, nunca silêncio nem gasto sem teto.
  let aiText = "", aiAction: "auto" | "escalate" | "" = "", aiResolved = false;
  const aiKey = Deno.env.get("OPENAI_API_KEY") || "";
  if (aiKey && auto.action !== "none" && await agentMayAct("respondedor")) {
    try {
      const messages = buildAiMessages(subject, history,
        auto.complexity + "/" + auto.stage + ": " + auto.firstText);
      const reserve = aiReserveCents(JSON.stringify(messages).length);
      const month = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo",
        year: "numeric", month: "2-digit" }).format(new Date());
      const { data: reserved, error: reserveError } = await admin.rpc(
        "proxiti_ai_try_reserve",
        { p_month: month, p_cents: reserve, p_cap_cents: AI_MONTHLY_CAP_BRL_CENTS });
      if (!reserveError && reserved === true) {
        const model = Deno.env.get("PROXITI_AI_MODEL") || AI_DEFAULT_MODEL;
        const response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Authorization": "Bearer " + aiKey, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages, max_tokens: AI_MAX_OUTPUT_TOKENS,
            temperature: 0.4, response_format: { type: "json_object" } }),
          signal: AbortSignal.timeout(20000),
        });
        if (response.ok) {
          const payload = await response.json();
          const content = payload?.choices?.[0]?.message?.content || "";
          const lastCustomer = [...history].reverse()
            .find((m) => m.sender_kind === "customer")?.body || "";
          const valid = validateAiReply(JSON.parse(content), lastCustomer);
          if (valid) { aiText = valid.reply; aiAction = valid.action; aiResolved = valid.resolved; }
        }
      } else if (!reserveError) {
        await logAgentActivity("respondedor", "ai_budget_cap_reached",
          "Teto mensal de IA atingido; máquina de estados respondeu no chamado #" +
          ticket.reference + ".", ticket.id);
      }
    } catch { /* fallback máquina de estados abaixo */ }
  }
  const replyText = aiText || auto.firstText;
  const replyAction = aiAction || auto.action;
  const replyResolved = aiText ? aiResolved : auto.resolved;
  if (!await agentMayAct("respondedor")) {
    await logAgentActivity("respondedor", "auto_reply_blocked",
      "Resposta bloqueada no chamado #" + ticket.reference + " (" + context +
      ", complexidade " + auto.complexity + "): respondedor desligado ou pausa geral.", ticket.id);
    return;
  }
  if (auto.action === "none") {
    await logAgentActivity("respondedor", "human_active_skip",
      "Assistente silenciou no chamado #" + ticket.reference + " (" + context +
      "): equipe humana já está na conversa.", ticket.id);
    return;
  }
  try {
    const since = Date.now() - 3600000;
    const rows = history.filter((m) => m.sender_kind === "muse" &&
      new Date(m.created_at).getTime() >= since);
    const dupWindow = Date.now() - 15 * 60000;
    if (rows.some((m) => m.body === replyText && new Date(m.created_at).getTime() >= dupWindow)) {
      await logAgentActivity("respondedor", "auto_reply_duplicate_blocked",
        "Resposta idêntica evitada no chamado #" + ticket.reference + " (" + context + ").", ticket.id);
      return;
    }
    if (rows.length >= 16) {
      await logAgentActivity("respondedor", "auto_reply_rate_blocked",
        "Teto de respostas automáticas/hora atingido no chamado #" + ticket.reference + ".", ticket.id);
      return;
    }
    const { error: autoError } = await admin.from("support_messages").insert({
      ticket_id: ticket.id, sender_kind: "muse", body: replyText,
    });
    if (autoError) {
      console.warn("PROXITI: resposta do assistente não enviada.", autoError.code || "unknown");
      return;
    }
    if (replyAction === "auto") {
      await admin.from("support_tickets").update({
        status: replyResolved ? "resolved" : "waiting_customer",
        muse_auto_replied_at: new Date().toISOString(),
        muse_auto_reply: replyText, updated_at: new Date().toISOString(),
        ...(replyResolved ? { muse_escalate: false } : {}),
      }).eq("id", ticket.id);
      await logAgentActivity("respondedor", "auto_reply_sent",
        "Resposta " + (aiText ? "IA conversacional" : "automática") + " (" + auto.complexity + ", etapa " + auto.stage +
        (auto.theme ? "/" + auto.theme : "") + ", " + context + ") enviada no chamado #" +
        ticket.reference + " (" + auto.reason + ").", ticket.id);
    } else {
      await admin.from("support_tickets").update({
        muse_escalate: true, updated_at: new Date().toISOString(),
      }).eq("id", ticket.id);
      await logAgentActivity("respondedor", "human_escalation_registered",
        "Complexidade alta escalada para Humberto no chamado #" + ticket.reference +
        " (" + context + ", " + auto.reason + "); confirmação enviada, sem solução automática.", ticket.id);
    }
  } catch (error) {
    console.warn("PROXITI: resposta do assistente indisponível (mensagem preservada).",
      error instanceof Error ? error.name : "unknown");
  }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") {
    if (!ORIGINS.has(origin)) return json({ error: "Origem não autorizada." }, 403);
    return new Response(null, { status: 204, headers: {
      "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
      "access-control-max-age": "1800", "vary": "Origin"
    } });
  }
  // Clientes públicos autenticam sua conversa com token aleatório; equipe com JWT validado.
  if (req.method !== "POST" || !ORIGINS.has(origin)) return json({ error: "Requisição não autorizada." }, 403, origin);
  if (!PROJECT_URL || !SERVICE_KEY) return json({ error: "Serviço indisponível." }, 503, origin);
  if (Number(req.headers.get("content-length") || 0) > 12000) return json({ error: "Solicitação muito grande." }, 413, origin);
  let body: Record<string, unknown>;
  try { const raw = await req.text(); if (raw.length > 12000) throw new Error("large"); body = JSON.parse(raw); }
  catch { return json({ error: "Dados inválidos." }, 400, origin); }
  try {
    const action = clean(body.action, 30);
    if (action === "online") {
      const staff = await onlineStaff();
      return json({ online: staff.length }, 200, origin);
    }
    // Fase 2 · Fila do Muse (agente, não navegador): lê chamados novos/em
    // triagem e grava triagem + rascunho para revisão humana. Esta ação
    // NUNCA envia mensagem ao cliente e nunca altera situação, responsável
    // ou proposta. A única resposta automática existe no `create` (abaixo),
    // só para chamados simples (autorizado 2026-12-06 20:32 -03).
    // Autenticação: segredo compartilhado em MUSE_QUEUE_SECRET (variável da
    // Edge Function no Supabase; nunca commitar o valor). Sem o segredo
    // configurado a ação fica indisponível (503). O segredo viaja no header
    // x-muse-secret e é comparado por hash SHA-256, sem gravar o valor.
    if (action === "muse-queue") {
      const configured = Deno.env.get("MUSE_QUEUE_SECRET") || "";
      if (!configured) return json({ error: "Fila do Muse indisponível." }, 503, origin);
      const presented = req.headers.get("x-muse-secret") || "";
      if (!presented || (await digest(presented)) !== (await digest(configured)))
        return json({ error: "Acesso não autorizado." }, 401, origin);
      if (!await limit("muse-queue", true, 120))
        return json({ error: "Muitas consultas à fila. Aguarde um pouco." }, 429, origin);
      const op = clean(body.op, 20);
      if (op === "queue") {
        const { data, error } = await admin.from("support_tickets")
          .select("id,reference,subject,description,customer_name,customer_type,status,source,created_at,muse_urgency,muse_type,muse_escalate,muse_triaged_at,muse_summary,muse_draft")
          .in("status", ["new", "triage"]).order("created_at", { ascending: true }).limit(50);
        if (error) throw error;
        const tickets = (data || []).map((t: any) => ({
          ...t, description: String(t.description || "").slice(0, 2000),
        }));
        return json({ tickets }, 200, origin);
      }
      if (op === "triage") {
        const ticketId = clean(body.ticket_id, 36);
        const urgency = clean(body.muse_urgency, 20);
        const type = clean(body.muse_type, 20);
        const summary = clean(body.muse_summary, 1000);
        const draft = clean(body.muse_draft, 2000);
        const escalate = body.muse_escalate === true;
        const validUrgency = ["critica", "alta", "media", "baixa"].includes(urgency);
        const validType = ["backup", "seguranca", "rede", "hardware", "software", "acesso", "comercial", "geral"].includes(type);
        if (!validUuid(ticketId) || !validUrgency || !validType)
          return json({ error: "Triagem inválida: confira chamado, urgência e tipo." }, 400, origin);
        if (!await agentMayAct("triador")) {
          await logAgentActivity("triador", "queue_triage_blocked",
            "Gravação de triagem bloqueada: triador desligado ou pausa geral.", ticketId);
          return json({ error: "Triador desligado ou pausa geral ativa na sala de agentes." }, 403, origin);
        }
        const { data: current, error: readError } = await admin.from("support_tickets")
          .select("id,reference,status,muse_escalate").eq("id", ticketId).maybeSingle();
        if (readError || !current) return json({ error: "Chamado não encontrado." }, 404, origin);
        if (!["new", "triage"].includes(current.status))
          return json({ error: "Chamado fora da fila de triagem (status " + current.status + ")." }, 409, origin);
        // Rascunho só é gravado com o rascunhista ligado; desligado, a
        // triagem entra sem rascunho e a resposta declara isso.
        const draftAllowed = !draft || await agentMayAct("rascunhista");
        const savedDraft = draftAllowed ? draft : "";
        const { error } = await admin.from("support_tickets").update({
          muse_urgency: urgency, muse_type: type, muse_escalate: escalate,
          muse_triaged_at: new Date().toISOString(), muse_summary: summary || null,
          muse_draft: savedDraft || null, updated_at: new Date().toISOString(),
        }).eq("id", ticketId);
        if (error) throw error;
        await logAgentActivity("triador", "queue_triage_written",
          "Triagem da fila Muse gravada no chamado #" + current.reference +
          " (urgência " + urgency + ", tipo " + type + (escalate ? ", escalado" : "") + ").", ticketId);
        if (savedDraft) {
          // Rascunho vira item da fila de decisões (dedupe no banco);
          // aprovar registra a aprovação, o envio continua do Humberto.
          try {
            await admin.rpc("proxiti_agent_enqueue_decision", {
              p_agent_key: "rascunhista", p_kind: "reply_draft",
              p_title: "Rascunho de resposta do chamado #" + current.reference,
              p_payload: { text: savedDraft }, p_source_type: "ticket", p_source_id: ticketId,
            });
          } catch { /* decisão é best-effort; rascunho já está no chamado */ }
        }
        // Crítico novo (não era escalado antes): aviso por e-mail ao admin
        // pelo canal Resend já existente. Não reenvia se já estava escalado.
        if (escalate && !current.muse_escalate)
          await notifyAdministrators(current.reference, "muse_critical", ticketId);
        return json({ ok: true, draft_saved: !!savedDraft }, 200, origin);
      }
      return json({ error: "Operação da fila desconhecida." }, 400, origin);
    }
    // Cadastro público da Minha PROXITI: não exige recebimento de e-mail.
    // A confirmação técnica do Auth permite login imediato, mas NÃO comprova
    // titularidade do endereço; CRM preexistente permanece protegido pela
    // coluna email_ownership_verified_at, por token de chamado e por revisão humana.
    if (action === "customer_register") {
      if (clean(body.company_website, 200)) return json({error:"Cadastro indisponível. Tente novamente."},400,origin);
      if (body.privacy_accepted !== true)
        return json({error:"Confirme a leitura da Política de Privacidade."},400,origin);
      const name=clean(body.name,120),email=clean(body.email,254).toLowerCase();
      const password=typeof body.password==="string"?body.password:"";
      const passwordOk=password.length>=10&&password.length<=72&&
        /\p{L}/u.test(password)&&/[0-9]/.test(password)&&
        /[^\p{L}\p{N}\s]/u.test(password);
      if(name.length<2||name.length>120||!validEmail(email)||!passwordOk)
        return json({error:"Confira nome, e-mail e senha: pelo menos 10 caracteres, com letra, número e símbolo."},400,origin);
      const network=(req.headers.get("cf-connecting-ip")||
        req.headers.get("x-real-ip")||
        (req.headers.get("x-forwarded-for")||"").split(",")[0]||"unknown").slice(0,100);
      if(!await limit("customer-register-ip:"+network,true,6)||
         !await limit("customer-register-email:"+email,false,3))
        return json({error:"Muitas tentativas de cadastro. Aguarde um pouco ou use o chat sem login."},429,origin);
      // O segredo de serviço NUNCA é enviado ao navegador. GoTrue não manda
      // e-mail de confirmação por createUser, e a senha é encaminhada apenas
      // ao Auth. Não registrar senha, token, conta ou endereço nos logs.
      const {data:created,error:signupError}=await admin.auth.admin.createUser({
        email,password,email_confirm:true,
        user_metadata:{proxiti_account_type:"customer",display_name:name}
      });
      if(signupError||!created?.user?.id)
        return json({error:"Não foi possível concluir o cadastro. Se já tem uma conta, entre ou recupere sua senha."},409,origin);
      const {data:account,error:profileError}=await admin.from("customer_accounts")
        .select("user_id").eq("user_id",created.user.id).maybeSingle();
      if(profileError||!account){
        await admin.auth.admin.deleteUser(created.user.id).catch(()=>{});
        return json({error:"Não foi possível preparar sua área. Tente novamente mais tarde."},503,origin);
      }
      return json({ok:true,login_ready:true},201,origin);
    }
    // Minha PROXITI: sessão Auth confirmada + vínculo próprio, sem token de outro cliente.
    if (action.startsWith("account_")) {
      const bearer=req.headers.get("authorization")||"";
      if(!/^Bearer\s+[-\w.]+$/i.test(bearer))
        return json({error:"Entre na sua conta para continuar."},401,origin);
      const jwt=bearer.replace(/^Bearer\s+/i,"");
      const {data:identity,error:authError}=await admin.auth.getUser(jwt);
      const customer=identity?.user;
      if(authError||!customer||!customer.email_confirmed_at||!customer.email)
        return json({error:"Confirme seu e-mail e entre novamente."},401,origin);
      const {data:account,error:accountError}=await admin.from("customer_accounts")
        .select("user_id,display_name,phone,status").eq("user_id",customer.id)
        .eq("status","active").maybeSingle();
      if(accountError||!account)
        return json({error:"Esta conta não tem acesso à área do cliente."},403,origin);
      if(action==="account_open"){
        const subject=clean(body.subject,160),description=clean(body.description,2000);
        const modality=body.modality==="remote"?"remote":
          body.modality==="on_site"?"on_site":"";
        if(subject.length<4||subject.length>160||description.length<8||
            description.length>2000||!modality||body.privacy_accepted!==true)
          return json({error:"Confira a modalidade, a descrição e a confirmação de privacidade."},400,origin);
        if(!await limit("account-open:"+customer.id,false,8))
          return json({error:"Limite de solicitações atingido. Continue por um chamado existente."},429,origin);
        const secret=token(),hash=await digest(secret);
        const {data:ticket,error}=await admin.rpc("proxiti_customer_open_ticket_server",{
          p_user:customer.id,p_subject:subject,p_description:description,
          p_modality:modality,p_access_hash:hash});
        if(error||!ticket?.id)throw error||new Error("ticket missing");
        await assistantReply({id:ticket.id,reference:ticket.reference,subject},description,"criacao-portal");
        await notifyAdministrators(ticket.reference,"created",ticket.id);
        return json({ok:true,id:ticket.id,reference:ticket.reference,
          status:ticket.status,access_token:secret},201,origin);
      }
      const ticketId=clean(body.ticket_id,36);
      if(!validUuid(ticketId))return json({error:"Chamado inválido."},400,origin);
      const {data:link,error:linkError}=await admin.from("customer_ticket_links")
        .select("ticket_id").eq("ticket_id",ticketId).eq("user_id",customer.id).maybeSingle();
      if(linkError||!link)return json({error:"Este chamado não pertence à sua conta."},404,origin);
      const {data:ticket,error:ticketError}=await admin.from("support_tickets")
        .select("id,reference,subject,status,assigned_to,access_hash").eq("id",ticketId).single();
      if(ticketError||!ticket)return json({error:"Chamado indisponível."},404,origin);
      if(action==="account_conversation"){
        const {data,error}=await admin.from("support_messages")
          .select("id,sender_kind,body,created_at").eq("ticket_id",ticketId)
          .order("created_at",{ascending:true}).limit(150);
        if(error)throw error;
        return json({ticket:{id:ticket.id,reference:ticket.reference,
          subject:ticket.subject,status:ticket.status,online:!!ticket.assigned_to},
          messages:data||[]},200,origin);
      }
      if(action==="account_reply"){
        const content=clean(body.message,2000);
        if(content.length<1||content.length>2000||ticket.status==="closed")
          return json({error:"Não é possível enviar esta mensagem."},400,origin);
        if(!await limit("account-reply:"+customer.id,true,30))
          return json({error:"Muitas mensagens. Aguarde antes de continuar."},429,origin);
        const {data:reply,error}=await admin.from("support_messages")
          .insert({ticket_id:ticketId,sender_kind:"customer",body:content})
          .select("id").single();
        if(error||!reply)throw error||new Error("message missing");
        if(ticket.status==="resolved")await admin.from("support_tickets")
          .update({status:"triage",updated_at:new Date().toISOString()}).eq("id",ticketId);
        await assistantReply({id:ticketId,reference:ticket.reference,subject:ticket.subject},content,"mensagem-portal");
        await notifyAdministrators(ticket.reference,"customer_reply",reply.id);
        return json({ok:true},200,origin);
      }
      if(action==="account_quotes"){
        if(!await limit("account-quotes:"+customer.id,true,30))
          return json({error:"Muitas consultas. Aguarde ou continue a conversa."},429,origin);
        const {data,error}=await admin.rpc("proxiti_customer_quote_list",{
          p_ticket:ticketId,p_access_hash:ticket.access_hash});
        if(error)throw error;
        return json({quotes:Array.isArray(data)?data:[]},200,origin);
      }
      if(action==="account_quote_decision"){
        const quoteId=clean(body.quote_id,36);
        const decision=body.decision==="accepted"?"accepted":
          body.decision==="declined"?"declined":"";
        if(!validUuid(quoteId)||!decision||body.confirmed!==true)
          return json({error:"Confira a proposta e confirme a decisão."},400,origin);
        if(ticket.status==="closed")
          return json({error:"O chamado está encerrado."},409,origin);
        if(!await limit("account-decision:"+customer.id,true,8))
          return json({error:"Muitas tentativas. Aguarde."},429,origin);
        const {data,error}=await admin.rpc("proxiti_customer_quote_decide",{
          p_ticket:ticketId,p_access_hash:ticket.access_hash,
          p_quote:quoteId,p_decision:decision,p_confirm:true});
        if(error)return json({error:"Proposta alterada ou vencida. Atualize antes de responder."},409,origin);
        if(!data?.already_recorded)
          await notifyAdministrators(ticket.reference,"quote_decision",quoteId);
        return json({ok:true,decision:data.status,reference:data.reference,
          already_recorded:!!data.already_recorded},200,origin);
      }
      return json({error:"Operação da conta desconhecida."},400,origin);
    }
    if (action === "invite") {
      const auth = req.headers.get("authorization") || "";
      if (!/^Bearer\s+[-\w.]+$/i.test(auth)) return json({ error: "Acesso não autorizado." }, 401, origin);
      const jwt = auth.replace(/^Bearer\s+/i, "");
      const { data: userData, error: userError } = await admin.auth.getUser(jwt);
      if (userError || !userData.user) return json({ error: "Sessão inválida." }, 401, origin);
      let assurance = "aal1";
      try {
        const raw = jwt.split(".")[1] || "";
        assurance = JSON.parse(atob(raw.replace(/-/g, "+").replace(/_/g, "/"))).aal || "aal1";
      } catch { return json({ error: "Token inválido." }, 401, origin); }
      if (assurance !== "aal2")
        return json({ error: "Ative e confirme a verificação em duas etapas em Meu perfil antes de convidar técnicos." }, 403, origin);
      const { data: profile } = await admin.from("profiles").select("role,status")
        .eq("id",userData.user.id).maybeSingle();
      if (profile?.role !== "administrator" || profile?.status !== "active")
        return json({ error: "Acesso não autorizado." }, 403, origin);
      const email = clean(body.email, 254).toLowerCase();
      if (!validEmail(email)) return json({ error: "E-mail inválido." }, 400, origin);
      if (!await limit("invite:" + userData.user.id, true, 8)) return json({ error: "Limite de convites atingido." }, 429, origin);
      const { error } = await admin.auth.admin.inviteUserByEmail(email,{ redirectTo: ADMIN_PANEL });
      if (error) return json({ error: "Não foi possível enviar o convite. Verifique o e-mail e as limitações do serviço." }, 409, origin);
      return json({ ok: true }, 200, origin);
    }
    if (action === "quotes" || action === "quote_decision") {
      const ticketId=clean(body.ticket_id,36),secret=clean(body.access_token,64);
      const ticket=await checkTicket(ticketId,secret);
      if (!ticket) return json({error:"Acesso ao chamado não confirmado."},404,origin);
      const hash=await digest(secret);
      if (action === "quotes") {
        if (!await limit("quote-view:"+ticketId,true,30))
          return json({error:"Muitas consultas à proposta. Aguarde um pouco."},429,origin);
        const {data,error}=await admin.rpc("proxiti_customer_quote_list",
          {p_ticket:ticketId,p_access_hash:hash});
        if(error)throw error;
        return json({quotes:Array.isArray(data)?data:[]},200,origin);
      }
      const quoteId=clean(body.quote_id,36);
      const decision=body.decision==="accepted"?"accepted":
        body.decision==="declined"?"declined":"";
      if(!validUuid(quoteId)||!decision||body.confirmed!==true)
        return json({error:"Confira a proposta e confirme sua decisão."},400,origin);
      if(ticket.status==="closed")
        return json({error:"O chamado foi encerrado. Solicite orientação à equipe."},409,origin);
      if(!await limit("quote-decision:"+ticketId,true,8))
        return json({error:"Muitas tentativas. Aguarde antes de tentar novamente."},429,origin);
      const {data,error}=await admin.rpc("proxiti_customer_quote_decide",{
        p_ticket:ticketId,p_access_hash:hash,p_quote:quoteId,
        p_decision:decision,p_confirm:true
      });
      if(error){
        console.warn("PROXITI: resposta de proposta não confirmada.",error.code||"unknown");
        return json({error:"A proposta pode ter mudado ou expirado. Atualize e confira a situação antes de responder novamente."},409,origin);
      }
      if(!data?.already_recorded)
        await notifyAdministrators(ticket.reference,"quote_decision",quoteId);
      return json({ok:true,decision:data.status,reference:data.reference,
        already_recorded:!!data.already_recorded},200,origin);
    }
    if (action === "create") {
      // Campo honeypot, apenas para reduzir ruído. Não substitui o limite server-side.
      if (clean(body.company_website, 200)) return json({ ok: true }, 200, origin);
      if (body.privacy_accepted !== true) return json({ error: "Confirme a leitura do aviso de privacidade." }, 400, origin);
      const name = clean(body.name, 120), email = clean(body.email, 254).toLowerCase();
      const subject = clean(body.subject, 160), description = clean(body.description, 3000);
      const source = body.source === "chat" ? "chat" : "form";
      const phone = clean(body.phone, 40), serviceType = clean(body.service_type, 80);
      const impact = clean(body.impact, 120), customerType = clean(body.customer_type, 60);
      if (name.length < 2 || name.length > 120 || !validEmail(email) ||
        subject.length < 4 || subject.length > 160 || description.length < 8 || description.length > 3000)
        return json({ error: "Revise o nome, o e-mail e a descrição do atendimento." }, 400, origin);
      const network = (req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") ||
        (req.headers.get("x-forwarded-for") || "").split(",")[0] || "unknown").slice(0,100);
      // Um e-mail pode precisar abrir vários chamados no mesmo dia; o limite de rede continua ativo.
      // Diferenciamos o bloqueio diário do bloqueio horário e não incrementamos a cota de IP
      // quando o e-mail já está no limite. Os identificadores seguem como HMAC no banco.
      const dailyAllowed = await limit("email:" + email, false, 12);
      if (!dailyAllowed) {
        const now = new Date();
        const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
        const when = new Intl.DateTimeFormat("pt-BR", { timeZone:"America/Sao_Paulo",
          day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit" }).format(reset);
        return json({
          code:"EMAIL_DAILY_LIMIT",
          error:"Limite diário de novos chamados para este e-mail atingido. Você poderá abrir outro chamado a partir de " + when + " (horário de Brasília). Se já tiver uma conversa aberta, continue pelo histórico ou utilize o contato direto da PROXITI.",
          retry_at:reset.toISOString()
        }, 429, origin);
      }
      const networkAllowed = await limit("ip:" + network, true, 12);
      if (!networkAllowed) {
        const now = new Date();
        const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours() + 1));
        const when = new Intl.DateTimeFormat("pt-BR", { timeZone:"America/Sao_Paulo",
          day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit" }).format(reset);
        return json({
          code:"NETWORK_HOURLY_LIMIT",
          error:"Muitas solicitações desta rede no período. Tente novamente a partir de " + when + " (horário de Brasília) ou continue um chamado já aberto.",
          retry_at:reset.toISOString()
        }, 429, origin);
      }
      let assignedTo: string | null = null;
      if (source === "chat") {
        const staff = await onlineStaff();
        assignedTo = (staff.find((s: any) => s.profiles.role === "technician") || staff[0])?.staff_id ?? null;
      }
      const secret = token(), accessHash = await digest(secret);
      // Fase 2: triagem determinística na criação (mesmas regras do painel).
      // Se a migração muse_triage_v1 ainda não foi aplicada, o insert com
      // as colunas muse_* falha (PGRST204/coluna inexistente) e o chamado é
      // criado sem elas — o chat nunca quebra por causa da triagem.
      const triage = triageText(subject, description);
      const ticketRow: Record<string, unknown> = {
        customer_name:name,customer_email:email,customer_phone:phone||null,subject,
        description,service_type:serviceType||null,impact:impact||null,customer_type:customerType||null,
        source,assigned_to:assignedTo,access_hash:accessHash,
        muse_urgency:triage.urgency,muse_type:triage.type,muse_escalate:triage.escalate,
        muse_triaged_at:new Date().toISOString(),muse_summary:triage.summary,
      };
      let ticket: any = null, insertError: any = null;
      ({ data: ticket, error: insertError } = await admin.from("support_tickets").insert(ticketRow)
        .select("id,reference,status,assigned_to").single());
      if (insertError && String(insertError.message || "").includes("muse_")) {
        const { muse_urgency: _u, muse_type: _t, muse_escalate: _e, muse_triaged_at: _a, muse_summary: _s, ...plainRow } = ticketRow;
        ({ data: ticket, error: insertError } = await admin.from("support_tickets").insert(plainRow)
          .select("id,reference,status,assigned_to").single());
      }
      if (insertError || !ticket) throw insertError || new Error("ticket missing");
      const { error: msgError } = await admin.from("support_messages").insert({
        ticket_id:ticket.id,sender_kind:"customer",body:description
      });
      if (msgError) throw msgError;
      await assistantReply({id:ticket.id,reference:ticket.reference,subject},description,"criacao");
      await notifyAdministrators(ticket.reference, "created", ticket.id);
      return json({
        ok:true,id:ticket.id,reference:ticket.reference,access_token:secret,
        status:ticket.status,online:!!assignedTo
      }, 201, origin);
    }
    if (action === "conversation" || action === "reply" || action === "close") {
      const ticketId = clean(body.ticket_id, 36), secret = clean(body.access_token, 64);
      const ticket = await checkTicket(ticketId,secret);
      if (!ticket) return json({ error: "Conversa não encontrada ou acesso expirado." }, 404, origin);
      if (action === "close") {
        if (body.confirmed !== true)
          return json({error:"Confirme o encerramento do chamado."},400,origin);
        if (ticket.status === "closed")
          return json({ok:true,status:"closed",already_closed:true},200,origin);
        if (!await limit("customer-close:"+ticketId,true,8))
          return json({error:"Muitas tentativas de encerramento. Aguarde um pouco."},429,origin);
        const hash=await digest(secret);
        const {data:outcome,error:closeError}=await admin.rpc("proxiti_customer_close_chat_ticket",{
          p_ticket:ticketId,p_access_hash:hash
        });
        if(closeError)throw closeError;
        if(outcome?.result==="not_found")
          return json({error:"Conversa não encontrada ou acesso expirado."},404,origin);
        if(outcome?.result==="blocked"){
          const message=outcome.reason==="appointment"?
            "Há um agendamento pendente. Fale com a equipe para encerrar o chamado.":
            "Há uma proposta em andamento. Fale com a equipe para encerrar o chamado.";
          return json({error:message},409,origin);
        }
        if(outcome?.result!=="closed"&&outcome?.result!=="already_closed")
          throw new Error("unexpected close outcome");
        return json({ok:true,status:"closed",already_closed:outcome.result==="already_closed"},200,origin);
      }
      if (action === "conversation") {
        const { data, error } = await admin.from("support_messages")
          .select("id,sender_kind,body,created_at").eq("ticket_id",ticketId)
          .order("created_at",{ascending:true}).limit(150);
        if (error) throw error;
        return json({ ticket:{reference:ticket.reference,subject:ticket.subject,status:ticket.status,online:!!ticket.assigned_to},messages:data||[] },200,origin);
      }
      const content = clean(body.message, 2000);
      if (!content || content.length>2000 || ticket.status==="closed")
        return json({ error: "Não é possível enviar essa mensagem." },400,origin);
      if (!await limit("msg:"+ticketId, true, 30)) return json({ error: "Limite de mensagens atingido. Aguarde um pouco." },429,origin);
      const { data: reply, error } = await admin.from("support_messages").insert({
        ticket_id:ticketId,sender_kind:"customer",body:content
      }).select("id").single();
      if (error || !reply) throw error || new Error("message missing");
      if (ticket.status === "resolved") await admin.from("support_tickets").update({status:"triage",updated_at:new Date().toISOString()}).eq("id",ticketId);
      await assistantReply({id:ticketId,reference:ticket.reference,subject:ticket.subject},content,"mensagem-chat");
      await notifyAdministrators(ticket.reference, "customer_reply", reply.id);
      return json({ok:true},200,origin);
    }
    return json({ error: "Operação desconhecida." },400,origin);
  } catch (error) {
    console.error("PROXITI support error",error instanceof Error ? error.message : "unknown");
    return json({ error: "Não foi possível concluir a operação agora." },500,origin);
  }
});
