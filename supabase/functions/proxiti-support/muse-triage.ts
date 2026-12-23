/* PROXITI · Triagem Muse no servidor (fase 2 + auto-resposta de simples).
   Versão 1.2-auto (lote 5: blockers de urgência/preço/insatisfação reforçados; textos solo e assíncronos).
   Port determinístico das regras de assets/muse-triage.js: mesmos termos,
   mesma ordem de tipos, mesma lógica de urgência/escalonamento. Sem envio
   externo e sem IA generativa. Usado pela Edge Function no `create` para
   preencher os campos muse_* do chamado; o painel exibe os valores
   gravados e mantém o cálculo local como fallback. O rascunho de resposta
   é escrito pelo agente Muse via action:"muse-queue" e só entra no campo
   de resposta quando o técnico pede — EXCETO os chamados simples
   (isSimpleTicket/autoReplyText, autorizado por Humberto em 2026-12-06
   20:32 -03), que recebem a primeira resposta automática na criação. */
export type MuseUrgency = "critica" | "alta" | "media" | "baixa";
export type MuseType =
  | "backup" | "seguranca" | "rede" | "hardware"
  | "software" | "acesso" | "comercial" | "geral";

export interface MuseTriageResult {
  urgency: MuseUrgency;
  type: MuseType;
  typeLabel: string;
  signals: string[];
  escalate: boolean;
  escalateReason: string;
  summary: string;
}

const TYPES: ReadonlyArray<{ id: MuseType; label: string; terms: string[] }> = [
  { id: "backup", label: "Backup e recuperação", terms: ["backup", "copia de seguranca", "restaurar", "recuperar arquivo", "arquivo sumiu", "arquivos sumiram", "dados perdido", "perdi arquivo", "recuperacao de dado"] },
  { id: "seguranca", label: "Segurança e incidente", terms: ["ransomware", "phishing", "golpe", "fraude", "invasao", "hackeado", "malware", "virus", "conta invadida", "vazamento", "vazou", "acesso indevido", "link suspeito", "anexo suspeito", "criptografou"] },
  { id: "rede", label: "Rede e internet", terms: ["sem internet", "internet caiu", "wifi", "wi-fi", "roteador", "rede caiu", "nao conecta", "sem rede", "dns", "ip 169", "ethernet", "sinal fraco", "internet lenta"] },
  { id: "hardware", label: "Hardware e equipamento", terms: ["nao liga", "tela azul", "ssd", "hd ", "disco", "fonte", "carregador", "bateria", "superaquec", "cooler", "impressora", "monitor", "teclado", "placa"] },
  { id: "software", label: "Sistema e aplicativos", terms: ["lento", "lentidao", "travando", "windows", "linux", "atualizacao", "programa nao abre", "erro ao abrir", "tela congel", "reinicia sozinho", "nao inicia"] },
  { id: "acesso", label: "Acesso e conta", terms: ["senha", "login", "mfa", "codigo", "bloqueado", "nao consigo entrar", "acesso negado", "usuario", "autenticacao", "bitlocker", "chave de recuperacao"] },
  { id: "comercial", label: "Comercial e proposta", terms: ["orcamento", "proposta", "preco", "valor", "plano", "contrato", "avaliacao gratuita", "checkup", "quanto custa", "contratar"] },
];

const QUESTIONS: Record<MuseType, string[]> = {
  backup: ["Existe cópia de segurança verificada dos dados afetados?", "Quando foi a última cópia e o que exatamente foi perdido?"],
  seguranca: ["O incidente ainda está em curso? Algum dispositivo ou conta segue comprometido?", "Houve clique em link, anexo aberto ou credencial digitada? Preserve registros e não apague evidências."],
  rede: ["O problema afeta um ou vários dispositivos? É Wi-Fi, cabo ou ambos?", "Houve mudança recente no roteador, provedor ou cabeamento?"],
  hardware: ["O equipamento liga e mostra alguma tela ou mensagem de erro?", "Existe backup dos dados desse equipamento?"],
  software: ["A lentidão ou erro ocorre ao iniciar ou em qual tarefa? Começou após atualização ou instalação?", "Há alerta de armazenamento cheio, aquecimento ou perda de arquivos?"],
  acesso: ["A conta é pessoal ou gerenciada pela empresa? Há outro administrador que possa redefinir o acesso?", "Existe código de recuperação ou segundo fator alternativo?"],
  comercial: ["Quantas estações e usuários precisam de atendimento? Qual é a principal necessidade hoje?", "Existe urgência ou prazo para a avaliação inicial?"],
  geral: ["Pode descrever o que acontece e quando começou?", "O problema afeta um dispositivo ou toda a operação?"],
};

function normalize(text: string): string {
  return String(text || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Hífen some antes da limpeza: "Wi-Fi" vira "wifi" (e não "wi fi"),
    // senão o termo "wifi" nunca casa com o assunto mais comum do suporte.
    .replace(/-/g, "").replace(/[^a-z0-9@. ]/g, " ");
}

function has(text: string, terms: string[]): boolean {
  return terms.some((term) => text.includes(term));
}

export function triageText(subject: string, description: string): MuseTriageResult {
  const text = normalize([subject || "", description || ""].join("\n"));
  const matched = TYPES.filter((rule) => has(text, rule.terms));
  const type = matched.length ? matched[0] : { id: "geral" as MuseType, label: "Geral" };
  const signals = matched.map((rule) => rule.label);
  let urgency: MuseUrgency = "baixa";
  let escalate = false;
  let escalateReason = "";
  if (has(text, ["ransomware", "vazamento", "vazou dado", "dados em risco", "operacao parada", "todos sem acesso", "sistema fora do ar", "criptografou"])) {
    urgency = "critica";
    escalate = true;
    escalateReason = "Incidente crítico ou operação parada: encaminhar ao responsável imediatamente e conter a exposição.";
  } else if (has(text, ["sem internet", "nao inicia", "backup falhou", "arquivos sumiram", "dados perdido", "nao liga", "tela azul", "conta invadida", "fraude"])) {
    urgency = "alta";
    escalate = has(text, ["conta invadida", "fraude", "ransomware"]);
    if (escalate) escalateReason = "Possível comprometimento: priorizar contenção e troca de credenciais em dispositivo confiável.";
  } else if (has(text, ["lento", "travando", "wifi", "impressora", "varios dispositivo", "varios aparelhos"])) {
    urgency = "media";
  }
  if (type.id === "comercial") {
    urgency = "baixa";
    escalate = false;
    escalateReason = "";
  }
  const questions = QUESTIONS[type.id] || QUESTIONS.geral;
  const summary = [
    "Triagem do Assistente PROXITI · rascunho, não confirmado.",
    "Urgência sugerida: " + urgency + ".",
    "Tipo sugerido: " + type.label + ".",
    signals.length > 1 ? "Outros sinais: " + signals.slice(1).join("; ") + "." : "",
    escalate ? "Escalar: " + escalateReason : "",
    "Perguntas: " + questions.join(" "),
  ].filter(Boolean).join("\n").slice(0, 1000);
  return { urgency, type: type.id, typeLabel: type.label, signals, escalate, escalateReason, summary };
}

/* ------------------------------------------------------------------ */
/* Auto-resposta de chamados SIMPLES (autorizado 2026-12-06 20:32 -03) */
/* ------------------------------------------------------------------ */
/* "Simples" é conservador e determinístico. Só responde sozinha quando
   TODAS as condições abaixo valem; qualquer dúvida vira rascunho humano:
   - urgência BAIXA; ou MÉDIA apenas para rotina clara de rede/software
     (Wi-Fi caindo/sinal fraco, computador lento/travando);
   - tipo rede, software ou acesso; backup só para orientação básica
     ("como fazer backup"), nunca para perda/falha de backup;
   - nunca alta/crítica, nunca com escalonamento;
   - nenhum bloqueador no texto: preço/proposta, perda de dados, incidente
     de segurança, insatisfação/cancelamento, acesso remoto, mudança de
     infraestrutura, dados sensíveis (CPF, cartão, Pix);
   - texto com conteúdo suficiente. Complexidade é risco, não contagem:
     vários temas comuns e reversíveis (ex. wifi+backup+Windows) são média
     e respondem em sequência; alta é perda de dados, segurança, preço,
     urgência, insatisfação, presencial/remoto, dado sensível ou sintoma
     vago sem rotina clara.
   A resposta se identifica como Assistente PROXITI, automática, é em pt-BR,
   sem jargão, só com passos reversíveis, e diz que o responsável humano
   revisa e pode assumir a qualquer momento. */

export type MuseComplexity = "simples" | "media" | "alta";
export interface MuseAutoReply {
  simple: boolean;
  reason: string;
  text: string | null;
  complexity: MuseComplexity;
  action: "auto" | "human";
  themes: string[];
  /** Primeira mensagem sempre presente: confirmação + solução (simples/média)
      ou confirmação + escalação honesta (alta). */
  firstText: string;
}

const AUTO_BLOCKERS: string[] = [
  // Preço / comercial (o assunto "Checkup em casa" do formulário não entra:
  // é o nome da avaliação gratuita, não um pedido de preço).
  "orcamento", "proposta", "preco", "valor", "plano", "contrato",
  "quanto custa", "contratar", "custa", "cobram", "cobranca", "desconto",
  // Perda de dados / recuperação.
  "perdi", "perdido", "perdidos", "sumiu", "sumiram", "backup falhou",
  "recuperar arquivo", "recuperacao", "restaurar",
  // Incidente de segurança.
  "ransomware", "phishing", "golpe", "fraude", "invasao", "hackeado",
  "malware", "virus", "conta invadida", "vazamento", "criptografou",
  // Insatisfação / cancelamento.
  "insatisfeito", "insatisfeita", "pessimo", "pessima", "reclamar",
  "reclamacao", "cancelar", "reembolso", "indenizacao", "absurdo",
  "vergonha", "nunca mais", "procon", "decepcionado", "decepcionada",
  // Urgência declarada: formato assíncrono não resolve urgência; humano decide.
  "urgente", "urgencia", "parou tudo", "agora mesmo", "imediatamente",
  "o quanto antes", "emergencia",
  // Acesso remoto / mudança de infraestrutura.
  "acesso remoto", "teamviewer", "anydesk", "servidor", "migrar",
  "instalar", "instalacao", "rede da empresa", "trocar roteador",
  // Dados sensíveis.
  "cpf", "cnpj", "cartao", "pix", "minha senha e",
  "codigo de verificacao e", "numero do cartao",
  // Presencial/remoto: Humberto não atende presencial nem sessão remota;
  // humano assume assíncrono e explica o caminho, nunca promete visita.
  "presencial", "vem aqui", "vir aqui", "na minha casa", "na empresa",
  "sessao remota", "entra no meu computador", "entrar no meu computador",
  "controlar meu computador",
];

const AUTO_ROUTINE: Record<string, string[]> = {
  rede: ["wifi", "wi-fi", "sinal fraco", "roteador", "internet lenta"],
  software: ["lento", "travando", "lentidao"],
};

const AUTO_BACKUP_GUIDE: string[] = [
  "como fazer backup", "como faco backup", "backup das fotos",
  "backup do celular", "backup dos arquivos",
];

const AUTO_FOOTER =
  "\n\nSou o Assistente PROXITI, da equipe do Humberto — esta é uma resposta automática " +
  "para um caso simples. O responsável humano pela PROXITI revisa todos os " +
  "chamados; se preferir falar com ele, é só responder aqui — o retorno " +
  "humano é assíncrono, até o próximo dia útil. Ninguém entra no seu " +
  "computador e nunca pedimos senha ou código.";

const AUTO_TEXTS: Record<string, string> = {
  rede:
    "Olá! Recebemos seu chamado sobre o Wi-Fi. " +
    "tente estes 3 passos — são reversíveis e resolvem a maioria dos casos: " +
    "1) Desligue o roteador e o modem da tomada por 30 segundos e ligue de novo. " +
    "2) Deixe o roteador no alto, no centro da casa, longe de paredes grossas, " +
    "espelhos e da TV. 3) Teste a internet perto do roteador: se perto funciona " +
    "e longe não, o problema é cobertura, não a internet. Se continuar caindo " +
    "em todos os cômodos, responda aqui que o responsável humano assume seu chamado." +
    AUTO_FOOTER,
  software:
    "Olá! Recebemos seu chamado sobre o computador lento. Tente estes passos — " +
    "são reversíveis: 1) Feche os programas que não está usando. 2) Reinicie o " +
    "computador. 3) Confira o espaço livre em disco — disco cheio deixa tudo " +
    "lento. 4) Veja se há atualização pendente do sistema. Se continuar lento " +
    "depois disso, responda aqui que o responsável humano assume seu chamado." +
    AUTO_FOOTER,
  acesso:
    "Olá! Recebemos seu chamado sobre senha ou segundo fator. Tente assim: " +
    "1) Use o link oficial “Esqueci a senha” do próprio serviço para redefinir. " +
    "2) Nunca compartilhe sua senha ou código de verificação com ninguém — nem " +
    "com a gente. 3) Confira se o Caps Lock está ativado. Se não tiver código " +
    "de recuperação ou a conta seguir bloqueada, responde aqui que um técnico " +
    "humano assume seu chamado." + AUTO_FOOTER,
  backup:
    "Olá! Recebemos seu chamado sobre backup. Para um backup básico: 1) Copie " +
    "os arquivos importantes para um HD externo ou nuvem — e só apague o original " +
    "depois de confirmar que a cópia abriu. 2) Teste a restauração de um arquivo " +
    "para confirmar que o backup funciona. Se for recuperar arquivos já perdidos " +
    "ou o backup falhou, responda aqui que o responsável humano assume seu chamado." +
    AUTO_FOOTER,
};

const THEME_LABEL: Record<string,string> = {
  backup:"backup", seguranca:"segurança", rede:"internet/Wi-Fi",
  hardware:"equipamento", software:"computador/programas",
  acesso:"acesso/conta", comercial:"valores/proposta", geral:"seu pedido",
};
function themeIds(triage:MuseTriageResult, text:string): MuseType[] {
  const ids = TYPES.filter(r=>has(text,r.terms)).map(r=>r.id);
  return ids.length?ids:[triage.type];
}
function confirmation(themes:string[]): string {
  const list = themes.length>1 ? themes.slice(0,-1).join(", ")+" e "+themes[themes.length-1] : themes[0];
  return "Olá! Recebemos seu chamado sobre "+list+". Sou o Assistente PROXITI, da equipe do Humberto — esta é uma mensagem automática, não sou humano. ";
}
const HUMAN_TEXT = (themes:string[]) => confirmation(themes) +
  "Seu caso precisa de análise humana, então já registrei a escalação para o Humberto assumir de forma assíncrona por aqui e explicar o caminho. " +
  "Não prometemos visita presencial nem sessão remota, e ninguém entra no seu computador. Nunca envie senha ou código. Se tiver print ou detalhe novo, pode mandar nesta conversa.";

export function autoReplyFor(triage: MuseTriageResult, subject: string, description: string): MuseAutoReply {
  const text = normalize([subject || "", description || ""].join("\n"));
  const ids = themeIds(triage,text);
  const themes = ids.map(id=>THEME_LABEL[id]||id);
  const human = (reason:string): MuseAutoReply => ({ simple:false, reason, text:null,
    complexity:"alta", action:"human", themes, firstText:HUMAN_TEXT(themes) });
  if (triage.escalate) return human("escalonamento sinalizado");
  if (triage.urgency === "critica" || triage.urgency === "alta") return human("complexidade alta: urgência "+triage.urgency);
  if (text.trim().length < 25) return human("texto vago demais para responder sozinho");
  if (has(text, AUTO_BLOCKERS)) return human("complexidade alta: tema fora da automação");
  // Complexidade é risco, não quantidade: três temas comuns e reversíveis
  // (wifi+backup+Windows, chamado #28) são média, não alta. Alta já saiu
  // acima por urgência, bloqueador de risco ou texto vago.
  // Temas simples/médios com rotina clara: sequência por tema.
  const routineIds: MuseType[] = ["rede","software","acesso","backup","hardware"];
  if (!ids.every(id=>routineIds.includes(id))) return human("complexidade alta: tipo fora da rotina");
  if (ids.includes("backup") && !has(text, AUTO_BACKUP_GUIDE) && !has(text,["backup","copia de seguranca"]))
    return human("backup fora da orientação básica");
  if (ids.includes("hardware") && !has(text,["impressora","monitor","teclado","carregador","bateria"]))
    return human("hardware sem rotina reversível clara");
  const complexity: MuseComplexity = (ids.length>=2 || triage.urgency==="media") ? "media" : "simples";
  const steps: Record<string,string> = {
    rede:"Wi-Fi: 1) desligue roteador e modem da tomada por 30 segundos e ligue de novo; 2) teste perto do roteador — se perto funciona e longe não, é cobertura; 3) deixe o roteador no alto e longe de paredes grossas e TV.",
    software:"Computador/programas: 1) feche o que não está usando; 2) reinicie; 3) confira espaço livre em disco e atualização pendente do sistema.",
    acesso:"Acesso: 1) use o link oficial “Esqueci a senha” do próprio serviço; 2) confira Caps Lock; 3) nunca compartilhe senha ou código, nem com a gente.",
    backup:"Backup: 1) confirme se existe cópia recente em HD externo ou nuvem; 2) abra um arquivo da cópia para testar; 3) não apague o original antes de confirmar a cópia. Se arquivo sumiu ou a cópia falhou, responda aqui que o Humberto assume.",
    hardware:"Equipamento: 1) confira cabo e tomada; 2) desligue e ligue de novo; 3) anote qualquer mensagem de erro exibida e mande aqui.",
  };
  const ask: Record<string,string> = {
    rede:"Para aprofundar: o Wi-Fi cai em todos os aparelhos ou só em um?",
    software:"O Windows está lento, travando ou mostrando algum erro? Qual a mensagem?",
    backup:"O backup é de fotos, arquivos ou do computador inteiro? Existe cópia recente?",
    acesso:"A conta bloqueada é pessoal ou da empresa?",
    hardware:"O equipamento liga normalmente? Alguma mensagem de erro na tela?",
  };
  const body = ids.map(id=>steps[id]).filter(Boolean).join(" ") +
    (ids.length>=2 ? " " + ids.map(id=>ask[id]).filter(Boolean).join(" ") : "");
  const firstText = confirmation(themes) +
    (complexity==="media" ? "Vou tratar em sequência curta, só com passos reversíveis. " : "") +
    body +
    " Se não resolver, responda aqui contando o resultado que o Humberto revisa e assume de forma assíncrona. Ninguém entra no seu computador e nunca pedimos senha ou código.";
  return { simple:true, reason:"complexidade "+complexity+": "+ids.join("+"), text:firstText,
    complexity, action:"auto", themes, firstText };
}
