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

/* ------------------------------------------------------------------ */
/* Atendimento conversacional por estado (23/12/2026)                  */
/* ------------------------------------------------------------------ */
/* Máquina de estados determinística sobre a conversa JÁ GRAVADA
   (support_messages: sender_kind customer|staff|muse, body, created_at).
   Não há tabela de estado nova: o estado é derivado do histórico —
   temas da abertura, fatos respondidos pelo cliente (escopo, sim/não,
   cópia existente), passos já tentados e o resultado de cada passo.
   Estados: abertura -> diagnostico -> plano -> acompanhamento ->
   fechamento (só encerra com confirmação do cliente) ou escalacao
   (complexidade alta, travamento repetido ou pedido de humano).
   Regras duras: identidade Assistente PROXITI (nunca o nome interno),
   sem presencial/remoto, nunca pedir senha/código, nunca repetir
   passo já tentado, humano (staff) na conversa = assistente silencia. */

export type ConversationStage =
  | "abertura" | "diagnostico" | "plano" | "acompanhamento"
  | "fechamento" | "escalacao" | "humano";

export interface ConversationMessage {
  sender_kind?: string;
  senderKind?: string;
  body?: string;
  created_at?: string;
}

export interface ConversationReply extends Omit<MuseAutoReply, "action"> {
  action: "auto" | "human" | "none";
  stage: ConversationStage;
  theme: MuseType | null;
  pendingThemes: MuseType[];
  triedSteps: string[];
  /** true só quando o cliente confirmou o encerramento. */
  resolved: boolean;
}

const SIGN = "\n— Assistente PROXITI (resposta automática)";
const MID_BLOCKERS: string[] = [
  "orcamento", "quanto custa", "preco", "presencial", "vem aqui",
  "vir aqui", "na minha casa", "sessao remota", "acesso remoto",
  "entra no meu computador", "entrar no meu computador", "anydesk",
  "teamviewer", "perdi", "sumiu", "sumiram", "backup falhou",
  "ransomware", "phishing", "golpe", "fraude", "hackeado", "virus",
  "conta invadida", "vazamento", "insatisfeito", "insatisfeita",
  "cancelar", "reembolso", "procon", "urgente", "emergencia",
  "cpf", "cartao", "minha senha e", "codigo de verificacao e",
];
const HUMAN_REQUEST = ["falar com humano", "falar com o humberto",
  "falar com atendente", "quero um humano", "pessoa de verdade",
  "atendente humano"];
const STUCK = ["nao entendi", "nao consigo fazer", "nao sei onde",
  "nao sei fazer", "travei", "muito dificil", "nao achei essa opcao",
  "nao encontro"];
const ACK_WAIT = ["vou tentar", "vou fazer", "um momento", "ja volto",
  "vou testar", "deixa eu tentar"];

type Outcome = "positivo" | "negativo" | "parcial" | null;
function outcomeOf(text: string): Outcome {
  if (has(text, ["melhorou mas", "funciona as vezes", "as vezes funciona",
    "voltou mas", "caiu de novo depois", "resolveu em parte"])) return "parcial";
  if (has(text, ["nao resolveu", "nao funcionou", "nao deu certo",
    "nao voltou", "nao melhorou", "continua igual", "continua caindo",
    "continua lento", "continua travando", "segue caindo", "segue lento",
    "ainda cai", "tambem cai", "perto nao funciona", "ainda esta lento", "ainda lento", "ainda travando", "ainda trava", "mesmo problema",
    "problema voltou", "caiu de novo", "piorou", "sem sucesso",
    "nao conectou", "erro de novo", "continua o erro"])) return "negativo";
  if (has(text, ["resolveu", "funcionou", "deu certo", "voltou ao normal",
    "voltou a funcionar", "internet voltou", "agora funciona",
    "esta funcionando", "parou de cair", "ficou rapido", "melhorou",
    "consegui", "conectou", "abriu normal", "copia feita",
    "copiei tudo", "backup feito", "testei e abriu"])) return "positivo";
  return null;
}

/** Passos por tema: frase única na mensagem do assistente (para saber o
    que já foi sugerido) e frases do cliente que indicam passo já tentado. */
interface StepDef { id: string; label: string; suggested: string; tried: string[] }
const STEPS: Record<string, StepDef[]> = {
  rede: [
    { id: "reiniciar-roteador", label: "reiniciar modem/roteador",
      suggested: "desligue o modem e o roteador da tomada por 30 segundos",
      tried: ["reiniciei o roteador", "reiniciei o modem", "desliguei o roteador",
        "tirei o roteador da tomada", "ja reiniciei tudo"] },
    { id: "esquecer-rede", label: "esquecer e reconectar a rede no aparelho",
      suggested: "escolha esquecer esta rede",
      tried: ["esqueci a rede", "reconectar a rede", "reconectei"] },
    { id: "testar-perto", label: "testar perto do roteador",
      suggested: "teste bem perto do roteador",
      tried: ["testei perto", "perto do roteador funciona", "perto funciona",
        "perto tambem cai", "perto continua caindo"] },
    { id: "cobertura", label: "reposicionar o roteador (cobertura)",
      suggested: "deixe o roteador no alto",
      tried: ["mudei o roteador de lugar", "coloquei o roteador no alto"] },
  ],
  backup: [
    { id: "fazer-copia", label: "fazer a cópia para HD externo/nuvem",
      suggested: "copie para um hd externo ou nuvem",
      tried: ["copiei tudo", "copia feita", "backup feito", "ja copiei"] },
    { id: "copia-em-partes", label: "copiar em partes, o mais importante primeiro",
      suggested: "copie em partes",
      tried: ["copiei em partes"] },
    { id: "testar-restauracao", label: "testar a restauração de um arquivo",
      suggested: "abra um arquivo da copia",
      tried: ["testei e abriu", "abri um arquivo da copia", "restauracao funcionou"] },
  ],
  software: [
    { id: "fechar-reiniciar", label: "fechar programas e reiniciar",
      suggested: "feche os programas que nao esta usando e reinicie",
      tried: ["ja reiniciei o computador", "reiniciei o pc", "fechei os programas",
        "ja reiniciei"] },
    { id: "disco-atualizacao", label: "conferir espaço em disco e atualização pendente",
      suggested: "confira o espaco livre em disco",
      tried: ["disco tem espaco", "tem espaco livre", "atualizacao pendente",
        "ja atualizei", "disco cheio"] },
  ],
  acesso: [
    { id: "redefinir-oficial", label: "redefinir pelo link oficial do serviço",
      suggested: "link oficial esqueci a senha",
      tried: ["usei o link", "redefini a senha", "ja tentei redefinir"] },
  ],
  hardware: [
    { id: "cabo-tomada", label: "conferir cabo/tomada e religar",
      suggested: "confira cabo e tomada",
      tried: ["conferi o cabo", "troquei de tomada", "ja religuei"] },
  ],
};

interface Ctx {
  subject: string;
  customer: string[];      // normalizadas, em ordem
  assistant: string[];     // normalizadas, em ordem
  latest: string;
  allCustomer: string;
  themes: MuseType[];
  resolvedThemes: MuseType[];
  complexity: MuseComplexity;
}
function mk(ctx: Ctx, stage: ConversationStage, theme: MuseType | null,
  text: string, action: "auto" | "human" | "none" = "auto",
  resolved = false, triedSteps: string[] = []): ConversationReply {
  const labels = ctx.themes.map((id) => THEME_LABEL[id] || id);
  return {
    simple: action === "auto", reason: "conversa:" + stage + (theme ? ":" + theme : ""),
    text: action === "none" ? null : text,
    complexity: action === "human" ? "alta" : ctx.complexity,
    action, themes: labels, firstText: text, stage, theme,
    pendingThemes: ctx.themes.filter((id) => !ctx.resolvedThemes.includes(id) && id !== theme),
    triedSteps, resolved,
  };
}
function escalate(ctx: Ctx, theme: MuseType | null, why: string,
  tried: string[] = []): ConversationReply {
  const already = ctx.assistant.some((m) => m.includes("registrei a escalacao"));
  if (already) {
    return mk(ctx, "escalacao", theme,
      "Recebido — registrei seu complemento neste chamado, que já está escalado " +
      "para o Humberto assumir de forma assíncrona por aqui. Não prometemos visita " +
      "presencial nem sessão remota, e ninguém entra no seu computador. Nunca envie " +
      "senha ou código." + SIGN, "human", false, tried);
  }
  const done = tried.length ? " Já tentamos: " + tried.join("; ") + "." : "";
  return mk(ctx, "escalacao", theme,
    "Entendi. " + why + " Registrei a escalação para o Humberto assumir de forma " +
    "assíncrona por aqui e explicar o caminho." + done +
    " Não prometemos visita presencial nem sessão remota, e ninguém entra no seu " +
    "computador. Nunca envie senha ou código. Se tiver print ou detalhe novo, " +
    "pode mandar nesta conversa." + SIGN, "human", false, tried);
}
/** Passos do tema já tentados: cliente relatou, ou assistente sugeriu e o
    cliente respondeu com resultado depois. */
function triedSteps(ctx: Ctx, theme: MuseType): { done: string[]; labels: string[] } {
  const defs = STEPS[theme] || [];
  const done: string[] = [], labels: string[] = [];
  for (const def of defs) {
    const selfReported = def.tried.some((p) => ctx.allCustomer.includes(p));
    const suggested = ctx.assistant.some((m) => m.includes(def.suggested));
    const answered = suggested && ctx.customer.some((m) => outcomeOf(m) !== null);
    if (selfReported || answered) { done.push(def.id); labels.push(def.label); }
  }
  return { done, labels };
}
function askedCount(ctx: Ctx, phrase: string): number {
  return ctx.assistant.filter((m) => m.includes(phrase)).length;
}
function opening(ctx: Ctx, theme: MuseType, body: string): ConversationReply {
  const labels = ctx.themes.map((id) => THEME_LABEL[id] || id);
  const multi = ctx.themes.length > 1 && ctx.assistant.length === 0;
  const prefix = ctx.assistant.length === 0
    ? confirmation(labels) + (multi
        ? "Vou tratar um tema por vez, começando por " + (THEME_LABEL[theme] || theme) + ". "
        : "Vou te guiar por aqui, um passo de cada vez. ")
    : "";
  const stage: ConversationStage = ctx.assistant.length === 0 ? "abertura" : "diagnostico";
  return mk(ctx, stage, theme, prefix + body + (prefix ? "" : SIGN));
}

function askClosing(ctx: Ctx, theme: MuseType, ack: string): ConversationReply {
  const next = ctx.themes.find((id) => id !== theme && !ctx.resolvedThemes.includes(id));
  const q = next
    ? "Posso considerar " + (THEME_LABEL[theme] || theme) + " resolvido e seguir para " +
      (THEME_LABEL[next] || next) + "? Responde “sim” ou me conta o que ainda falta."
    : "Antes de encerrar, duas confirmações suas: ficou tudo OK de verdade? E você está " +
      "saindo mais aliviado do que entrou? Se sim para as duas, responde “sim, pode encerrar”. " +
      "Se ainda falta algo ou você segue preocupado, me conta que a gente continua — " +
      "não encerro chamado com cliente preocupado.";
  return mk(ctx, "fechamento", theme, ack + q + SIGN);
}
function planStep(ctx: Ctx, theme: MuseType, ack: string, stepText: string,
  tried: string[]): ConversationReply {
  return mk(ctx, "plano", theme,
    ack + stepText + (stepText.includes("Me conta") ? "" :
      " Faz aí e me conta o resultado: funcionou ou continua igual?") + SIGN,
    "auto", false, tried);
}
const ACK_NEG = "Entendi, ainda não resolveu — não vou repetir esse passo. ";
const ACK_PART = "Melhorou, mas ainda não está resolvido. Vamos ao próximo passo. ";

function flowRede(ctx: Ctx): ConversationReply {
  const { done, labels } = triedSteps(ctx, "rede");
  const out = outcomeOf(ctx.latest);
  const nearWorks = has(ctx.allCustomer, ["perto funciona", "perto do roteador funciona",
    "so longe", "longe nao funciona", "no quarto nao pega"]);
  const nearFails = has(ctx.allCustomer, ["perto tambem cai", "perto continua caindo",
    "do lado do roteador cai", "perto nao funciona"]);
  if ((out === "positivo" && done.length > 0) || (nearWorks && done.includes("cobertura") && out === "positivo"))
    return askClosing(ctx, "rede", "Boa, funcionou! ");
  const multi = has(ctx.allCustomer, ["todos os aparelhos", "em todos", "varios aparelhos",
    "celular e computador", "em tudo", "todos os dispositivos", "casa toda",
    "todos os comodos"]) || ctx.latest.trim() === "todos";
  const single = has(ctx.allCustomer, ["so no", "so em um", "apenas no", "somente no",
    "um aparelho so", "so o celular", "so o notebook", "so no meu", "so um aparelho"]);
  if (!multi && !single) {
    if (askedCount(ctx, "cai em todos os aparelhos ou so em um") >= 2)
      return escalate(ctx, "rede", "Não consegui confirmar o alcance do problema para te passar o passo certo.", labels);
    const clarify = askedCount(ctx, "cai em todos os aparelhos ou so em um") === 1;
    return opening(ctx, "rede", clarify
      ? "Só para eu não te passar passo repetido: responde A) cai em todos os aparelhos ou B) só em um aparelho (qual?)."
      : "Primeiro o diagnóstico: o Wi-Fi cai em todos os aparelhos ou só em um? E cai na casa toda ou só em um cômodo?");
  }
  if (multi) {
    if (!done.includes("reiniciar-roteador"))
      return planStep(ctx, "rede", "Como cai em todos, o plano começa pela rede da casa. ",
        "Passo 1: desligue o modem e o roteador da tomada por 30 segundos e ligue de novo; espera as luzes estabilizarem (uns 2 minutos).", labels);
    if (out === null && !ctx.assistant.some((m) => m.includes("depois de reiniciar")))
      return mk(ctx, "acompanhamento", "rede",
        "Você já reiniciou o roteador, então não repito esse passo. Depois de reiniciar, a internet voltou ou continua caindo em todos?" + SIGN,
        "auto", false, labels);
    if (!done.includes("testar-perto") && !nearWorks && !nearFails)
      return planStep(ctx, "rede", out === "parcial" ? ACK_PART : ACK_NEG,
        "Passo 2: teste bem perto do roteador por alguns minutos e observa as luzes do modem. Me conta: perto funciona e longe não, ou cai mesmo do lado do roteador?", labels);
    if (nearFails)
      return escalate(ctx, "rede", "Cai mesmo perto do roteador, então pode ser provedor ou equipamento — isso sai da rotina reversível.", labels);
    if (nearWorks && !done.includes("cobertura"))
      return planStep(ctx, "rede", "Perto funciona e longe não: é cobertura, não a internet. ",
        "Passo 3: deixe o roteador no alto, o mais central possível, longe de paredes grossas, espelhos e da TV; depois testa de novo no cômodo onde caía.", labels);
    return escalate(ctx, "rede", "Já passamos pelos passos reversíveis de rede e o problema continua.", labels);
  }
  // Um aparelho só: o problema tende a ser dele, não da rede.
  if (!done.includes("esquecer-rede"))
    return planStep(ctx, "rede", "Como é só em um aparelho, o plano é nele — sem mexer na rede da casa. ",
      "Passo 1: nesse aparelho, abra as configurações de Wi-Fi, escolha esquecer esta rede e conecte de novo (a senha você digita só no aparelho, nunca manda aqui). Depois reinicia o aparelho.", labels);
  if (nearFails)
    return escalate(ctx, "rede", "Cai mesmo perto do roteador depois de reconectar — pode ser o aparelho ou a rede, e isso pede análise humana antes de mexer mais.", labels);
  if (out === null && !ctx.assistant.some((m) => m.includes("depois de reconectar")))
    return mk(ctx, "acompanhamento", "rede",
      "Depois de reconectar, esse aparelho segurou a conexão ou continua caindo?" + SIGN,
      "auto", false, labels);
  if (!done.includes("testar-perto") && !nearWorks && !nearFails)
    return planStep(ctx, "rede", out === "parcial" ? ACK_PART : ACK_NEG,
      "Passo 2: teste bem perto do roteador com esse aparelho e, se puder, compara com outro aparelho no mesmo cômodo. Me conta o que acontece nos dois.", labels);
  return escalate(ctx, "rede", "O aparelho continua caindo mesmo após reconectar e testar perto do roteador.", labels);
}

function flowBackup(ctx: Ctx): ConversationReply {
  const { done, labels } = triedSteps(ctx, "backup");
  const out = outcomeOf(ctx.latest);
  const target = has(ctx.allCustomer, ["fotos", "arquivos", "documentos",
    "computador inteiro", "celular", "trabalho"]) ;
  const noCopy = has(ctx.allCustomer, ["nao tenho copia", "sem copia", "nunca fiz backup",
    "nao tenho backup", "nao existe copia", "nenhuma copia", "copia nenhuma"]);
  const hasCopy = !noCopy && has(ctx.allCustomer, ["tenho copia", "existe copia", "ja tenho backup",
    "tenho hd externo", "uso nuvem", "google drive", "onedrive", "tenho uma copia"]);
  if (done.includes("testar-restauracao") && out === "negativo")
    return escalate(ctx, "backup", "A cópia não abriu no teste — não apague o original; dado em risco sai da rotina automática.", labels);
  if (done.includes("testar-restauracao") && out === "positivo")
    return askClosing(ctx, "backup", "Cópia testada e abrindo: backup de verdade, não só promessa. ");
  if (!target && !hasCopy && !noCopy) {
    if (askedCount(ctx, "o que voce quer proteger") >= 2)
      return escalate(ctx, "backup", "Não consegui confirmar o que proteger nem se já existe cópia.", labels);
    return opening(ctx, "backup",
      "Diagnóstico rápido: o que você quer proteger — fotos, arquivos de trabalho ou o computador inteiro? E já existe cópia em HD externo ou nuvem, sim ou não?");
  }
  if (!hasCopy && !noCopy) {
    if (askedCount(ctx, "ja existe copia") >= 2)
      return escalate(ctx, "backup", "Não consegui confirmar se já existe cópia dos dados.", labels);
    return opening(ctx, "backup",
      "Entendi o que proteger. Já existe cópia disso em HD externo ou nuvem, sim ou não? Se sim, de quando é a última cópia?");
  }
  if (hasCopy && !done.includes("testar-restauracao")) {
    if (out === "negativo")
      return escalate(ctx, "backup", "A cópia existe mas o teste não passou — dado em risco sai da rotina automática.", labels);
    return planStep(ctx, "backup", "Já existe cópia; agora a gente prova que ela funciona. ",
      "Passo 1: abra um arquivo da cópia (de preferência um importante) e confirma que abre inteiro. Não apague nada do original ainda.", labels);
  }
  if (!done.includes("fazer-copia")) {
    if (out === "negativo" && ctx.assistant.some((m) => m.includes("copie para um hd externo")))
      return planStep(ctx, "backup", "Sem espaço ou com erro na cópia inteira, a gente adapta. ",
        "Passo 2: copie em partes, o mais importante primeiro (documentos e fotos recentes), e confirma que a primeira parte abriu antes de seguir.", labels);
    return planStep(ctx, "backup", "Sem cópia ainda, o plano é criar a primeira com segurança. ",
      "Passo 1: copie para um HD externo ou nuvem os arquivos importantes e só considere pronto depois de abrir um arquivo da cópia. Não apague o original antes disso.", labels);
  }
  if (done.includes("fazer-copia") && !done.includes("testar-restauracao")) {
    if (out === "negativo")
      return escalate(ctx, "backup", "A cópia foi feita mas não abriu no teste — não apague o original; isso precisa de análise humana.", labels);
    return planStep(ctx, "backup", "Cópia feita. Falta a prova final. ",
      "Passo 2: abra um arquivo da cópia e me confirma que abriu inteiro. É esse teste que separa backup de esperança.", labels);
  }
  return escalate(ctx, "backup", "O backup não fechou nos passos reversíveis.", labels);
}

function flowSoftware(ctx: Ctx): ConversationReply {
  const { done, labels } = triedSteps(ctx, "software");
  const out = outcomeOf(ctx.latest);
  if (out === "positivo" && done.length > 0)
    return askClosing(ctx, "software", "Boa, voltou ao normal! ");
  const symptom = has(ctx.allCustomer, ["lento", "lentidao", "travando", "trava",
    "erro", "congelando", "demora para abrir", "windows"]);
  if (!symptom) {
    if (askedCount(ctx, "esta lento, travando ou mostrando erro") >= 2)
      return escalate(ctx, "software", "Não consegui confirmar o sintoma para te passar o passo certo.", labels);
    return opening(ctx, "software",
      "Diagnóstico: o computador está lento, travando ou mostrando erro? Se for erro, me manda a mensagem exatamente como aparece (sem senha). Começou depois de alguma atualização ou instalação?");
  }
  if (!done.includes("fechar-reiniciar"))
    return planStep(ctx, "software", "Plano em passos reversíveis, um de cada vez. ",
      "Passo 1: feche os programas que não está usando e reinicie o computador. Depois abre só o que você usa primeiro e observa.", labels);
  if (out === null && !ctx.assistant.some((m) => m.includes("depois de reiniciar")))
    return mk(ctx, "acompanhamento", "software",
      "Você já reiniciou, então não repito esse passo. Depois de reiniciar, melhorou ou continua do mesmo jeito?" + SIGN,
      "auto", false, labels);
  if (!done.includes("disco-atualizacao"))
    return planStep(ctx, "software", out === "parcial" ? ACK_PART : ACK_NEG,
      "Passo 2: confira o espaço livre em disco (disco cheio deixa tudo lento) e veja se há atualização pendente do sistema. Não instale nada desconhecido; se aparecer uma mensagem, me manda o texto dela.", labels);
  return escalate(ctx, "software", "Continua após reiniciar e conferir disco/atualização — pode ser disco, memória ou sistema, e isso pede análise humana antes de qualquer medida maior.", labels);
}

function flowAcesso(ctx: Ctx): ConversationReply {
  const { done, labels } = triedSteps(ctx, "acesso");
  const out = outcomeOf(ctx.latest);
  if (out === "positivo" && done.length > 0)
    return askClosing(ctx, "acesso", "Acesso recuperado. ");
  const personal = has(ctx.allCustomer, ["pessoal", "minha conta", "conta pessoal"]);
  const company = has(ctx.allCustomer, ["empresa", "trabalho", "corporativa"]);
  if (!personal && !company && !done.includes("redefinir-oficial")) {
    if (askedCount(ctx, "conta pessoal ou da empresa") >= 2)
      return escalate(ctx, "acesso", "Não consegui confirmar de quem é a conta.", labels);
    return opening(ctx, "acesso",
      "Diagnóstico sem risco: é conta pessoal ou da empresa? Nunca envie sua senha ou código aqui — nem para a gente.");
  }
  if (company)
    return escalate(ctx, "acesso", "Conta da empresa depende do administrador dela para redefinir; registrei para o Humberto te orientar no caminho certo.", labels);
  if (!done.includes("redefinir-oficial"))
    return planStep(ctx, "acesso", "Conta pessoal tem caminho oficial e seguro. ",
      "Passo 1: use o link oficial esqueci a senha do próprio serviço para redefinir, confira o Caps Lock e digite a nova senha só no site/app oficial. Nunca compartilhe senha ou código com ninguém.", labels);
  return escalate(ctx, "acesso", "A redefinição oficial não resolveu ou a conta segue bloqueada.", labels);
}

function flowHardware(ctx: Ctx): ConversationReply {
  const { done, labels } = triedSteps(ctx, "hardware");
  const out = outcomeOf(ctx.latest);
  if (out === "positivo" && done.length > 0)
    return askClosing(ctx, "hardware", "Voltou a funcionar. ");
  const turnsOn = has(ctx.allCustomer, ["liga", "acende", "mostra tela", "imprime"]);
  if (!turnsOn && !done.includes("cabo-tomada")) {
    if (askedCount(ctx, "ele liga") >= 2)
      return escalate(ctx, "hardware", "Não consegui confirmar o estado do equipamento.", labels);
    return opening(ctx, "hardware",
      "Diagnóstico: ele liga e mostra alguma tela ou mensagem de erro? Se mostrar, me manda o texto da mensagem.");
  }
  if (!done.includes("cabo-tomada"))
    return planStep(ctx, "hardware", "Vamos pelo reversível primeiro. ",
      "Passo 1: confira cabo e tomada (testa outra tomada se puder), desligue e ligue de novo, e anota qualquer mensagem de erro exibida.", labels);
  return escalate(ctx, "hardware", "O equipamento não respondeu aos passos reversíveis.", labels);
}


/* Alta complexidade NÃO é escalação de cara (complemento 23/12/2026):
   o assistente trabalha JUNTO com o cliente — contenção, diagnóstico e
   próximo passo na hora — e só chama o humano quando é presencial de
   verdade, formalização de proposta/agendamento, pedido explícito do
   cliente ou travamento repetido. Propostas só dentro da oferta
   aprovada, sem prometer vaga, prazo ou desconto fora dela. */
const OFFER = "nossa oferta aprovada é: triagem gratuita assíncrona (mini-mapa em até " +
  "2 dias úteis, vagas limitadas por semana), Raio-X Digital Guiado por R$ 149, " +
  "Acompanhamento Mensal por R$ 249/mês e Casa Organizada por R$ 99. Ninguém entra " +
  "no seu computador e nunca pedimos senha ou código";
function altaCategory(ctx: Ctx): string | null {
  const t = normalize(ctx.subject) + "\n" + ctx.allCustomer;
  if (has(t, ["minha senha e", "codigo de verificacao e", "numero do cartao"])) return "sensivel";
  if (has(t, ["ransomware", "phishing", "golpe", "fraude", "hackeado", "malware",
    "virus", "conta invadida", "vazamento", "criptografou", "invasao"])) return "seguranca";
  if (has(t, ["perdi", "sumiu", "sumiram", "backup falhou", "recuperar arquivo",
    "arquivos perdidos"])) return "perda";
  if (has(t, ["insatisfeito", "insatisfeita", "cancelar", "reembolso", "procon",
    "pessimo", "reclamacao", "absurdo"])) return "insatisfacao";
  if (has(t, ["orcamento", "quanto custa", "preco", "proposta", "contratar",
    "cobram", "custa", "triagem gratuita", "quero ser cliente",
    "acompanhamento mensal", "casa organizada", "raio x"])) return "comercial";
  if (has(t, ["presencial", "vem aqui", "vir aqui", "na minha casa", "sessao remota",
    "acesso remoto", "entra no meu computador", "anydesk", "teamviewer"])) return "presencial";
  return null;
}
function flowAlta(ctx: Ctx, theme: MuseType | null): ConversationReply {
  const cat = altaCategory(ctx) || "geral";
  const started = ctx.assistant.some((m) => m.includes("trabalhar junto") ||
    m.includes("contencao agora") || m.includes("oferta aprovada") ||
    m.includes("considerando resolvido e encerrando") ||
    m.includes("nao te deixo esperando"));
  const physical = has(ctx.allCustomer, ["nao liga", "tela quebrada", "cheiro de queimado",
    "cabo rompido", "fazendo barulho", "peca quebrada", "molhou", "caiu no chao"]);
  if (cat === "sensivel")
    return mk(ctx, "plano", theme,
      "Para tudo: nunca envie senha, código ou dados de cartão aqui — nem para a gente. " +
      "Não vou repetir o que você mandou. Se foi golpe ou Pix, liga agora para o seu banco " +
      "pelo número oficial do cartão e pede bloqueio. Já registrei o alerta para o Humberto " +
      "acompanhar de forma assíncrona; me conta só isto, sem dados: você chegou a pagar ou " +
      "digitar a senha em algum link?" + SIGN, "human");
  if (cat === "seguranca") {
    if (!started)
      return mk(ctx, "plano", theme,
        "Isso é sério, e eu não te deixo esperando: já acionei o Humberto de forma assíncrona " +
        "e a gente faz a contenção agora, juntos. Passo 1: desconecte o aparelho afetado da " +
        "internet (Wi-Fi desligado ou cabo fora), não pague nada, não apague mensagens nem " +
        "arquivos e anota o horário em que percebeu. Me responde: ainda está acontecendo? " +
        "Quantos aparelhos ou contas foram afetados? Você clicou em link ou digitou senha em " +
        "alguma página? Não envie senha nem código aqui." + SIGN, "human");
    if (has(ctx.allCustomer, ["operacao parada", "todos os computadores", "empresa toda"]))
      return escalate(ctx, theme, "A contenção foi feita, mas o alcance é a operação inteira — isso é caso de humano decidir, inclusive se precisa de presencial de verdade.");
    const typed = has(ctx.latest, ["digitei", "cliquei", "passei a senha", "informei"]);
    return mk(ctx, "acompanhamento", theme,
      (typed
        ? "Como houve clique ou credencial digitada, o próximo passo é em um aparelho confiável " +
          "(outro celular/computador): troque a senha da conta afetada pelo site/app oficial, " +
          "ative a verificação em duas etapas e encerre as sessões abertas. "
        : "Mantém o aparelho desconectado por enquanto e não apague nada — evidência preservada " +
          "ajuda o Humberto a decidir o próximo passo. ") +
      "Me lista quais contas e aparelhos foram afetados (só os nomes, sem senha) e me diz como " +
      "você está se sentindo agora: mais tranquilo com a contenção ou ainda muito preocupado? " +
      "O Humberto já está acionado e assume de forma assíncrona com esse resumo." + SIGN, "human");
  }
  if (cat === "perda") {
    if (!started)
      return mk(ctx, "plano", theme,
        "Vamos trabalhar junto nisso agora, sem piorar o estrago: já acionei o Humberto de forma " +
        "assíncrona. Passo 1: pare de usar o disco/computador onde os arquivos estavam e não " +
        "instale programa de recuperação — gravar por cima reduz a chance de recuperar. " +
        "Me conta: onde os arquivos estavam, quando sumiram e existe cópia em nuvem, HD externo " +
        "ou lixeira que ainda não foi esvaziada?" + SIGN, "human");
    if (has(ctx.allCustomer, ["nuvem", "lixeira", "hd externo", "google drive", "onedrive"]) &&
        !has(ctx.latest, ["nenhuma", "nao tenho", "nao existe"]))
      return mk(ctx, "plano", theme,
        "Existe uma cópia possível — vamos testar sem apagar nada: abre a nuvem/lixeira/HD, " +
        "localiza um dos arquivos importantes e confirma que ele abre inteiro antes de restaurar " +
        "o resto. Me conta o resultado: abriu ou deu erro?" + SIGN, "human");
    return escalate(ctx, theme, "Sem cópia localizada e com risco de sobrescrever os dados, a decisão de recuperação especializada ou presencial de verdade é do Humberto — não vou te mandar instalar nada que piore a chance.");
  }
  if (cat === "comercial") {
    const chose = has(ctx.latest, ["quero a triagem", "quero triagem", "quero proposta",
      "pode agendar", "quero agendar", "quero o raio", "quero acompanhamento",
      "quero a casa organizada", "pode registrar", "quero contratar", "fecha"]);
    if (started && chose)
      return mk(ctx, "acompanhamento", theme,
        "Perfeito, registro seu interesse agora e o Humberto formaliza a proposta/agendamento " +
        "de forma assíncrona por aqui — eu não prometo vaga nem horário sem a confirmação dele. " +
        "Me diz sua melhor janela (dia e período) para a análise assíncrona e confirma: é para " +
        "casa ou para empresa, e quantos aparelhos entram?" + SIGN, "human");
    if (!started)
      return mk(ctx, "diagnostico", theme,
        "Posso te orientar até virar cliente sem chute: " + OFFER + ". Para indicar o caminho " +
        "certo (começar pela triagem gratuita costuma ser o melhor primeiro passo), me conta: " +
        "é para casa ou empresa, quantos aparelhos/pessoas e qual é a principal necessidade hoje?" + SIGN);
    const company = has(ctx.allCustomer, ["empresa", "loja", "escritorio", "funcionarios"]);
    return mk(ctx, "plano", theme,
      "Pelo que você contou, minha recomendação fiel à oferta é começar pela triagem gratuita " +
      "assíncrona" + (company ? " e, se o mini-mapa mostrar necessidade contínua, o Acompanhamento Mensal de R$ 249/mês"
        : " e, para deixar a casa em ordem, a Casa Organizada de R$ 99") +
      ". Quer que eu registre seu interesse para o Humberto formalizar proposta/agendamento? " +
      "Responde “pode registrar” ou me conta o que ainda te deixa em dúvida." + SIGN);
  }
  if (cat === "presencial") {
    if (physical)
      return escalate(ctx, theme, "Pelo sintoma, isso parece presencial de verdade (equipamento físico), então o Humberto decide o caminho — não prometemos visita nem sessão remota.");
    if (!started)
      return mk(ctx, "diagnostico", theme,
        "Entendo o pedido, mas nosso modelo é guiado e assíncrono por aqui: ninguém entra no seu " +
        "computador, não fazemos visita presencial nem sessão remota — e mesmo assim a gente " +
        "resolve muita coisa juntos, um passo de cada vez, comigo te instruindo. Vamos tentar " +
        "agora: o que exatamente está acontecendo, em qual aparelho e desde quando? Se no caminho " +
        "ficar claro que é presencial de verdade, eu chamo o Humberto para decidir." + SIGN);
    return mk(ctx, "diagnostico", theme,
      "Seguimos juntos por aqui então. Me descreve o sintoma com detalhe (o que aparece na tela, " +
      "qual aparelho, desde quando) que eu te passo o primeiro passo reversível — sem você precisar " +
      "esperar visita de ninguém." + SIGN);
  }
  if (cat === "insatisfacao") {
    if (!started)
      return mk(ctx, "acompanhamento", theme,
        "Sinto muito por isso — antes de qualquer encerramento, quero entender e tentar corrigir. " +
        "Me conta o que aconteceu e o que, para você, resolveria de verdade. Se depois disso você " +
        "preferir o Humberto direto, eu registro na hora." + SIGN);
    return escalate(ctx, theme, "Você já explicou e a insatisfação continua, então o Humberto assume de forma assíncrona para decidir a correção.");
  }
  return escalate(ctx, theme, "Esse ponto precisa de análise humana.");
}

const FLOWS: Record<string, (ctx: Ctx) => ConversationReply> = {
  rede: flowRede, backup: flowBackup, software: flowSoftware,
  acesso: flowAcesso, hardware: flowHardware,
};

function conversationReplyInner(subject: string,
  messages: ConversationMessage[]): ConversationReply {
  const norm = (m: ConversationMessage) => normalize(m.body || "");
  const kind = (m: ConversationMessage) => m.sender_kind || m.senderKind || "";
  const customer = messages.filter((m) => kind(m) === "customer").map(norm);
  const assistant = messages.filter((m) => kind(m) === "muse").map(norm);
  const staffPresent = messages.some((m) => kind(m) === "staff");
  const first = customer[0] || "";
  const latest = customer[customer.length - 1] || "";
  // Temas da abertura, na ordem em que o cliente citou.
  const openingText = normalize([subject || "", first].join("\n"));
  let themes = TYPES.filter((r) => has(openingText, r.terms))
    .sort((a, b) => Math.min(...a.terms.map((t) => {
        const i = openingText.indexOf(t); return i < 0 ? 1e9 : i; }))
      - Math.min(...b.terms.map((t) => {
        const i = openingText.indexOf(t); return i < 0 ? 1e9 : i; })))
    .map((r) => r.id);
  if (!themes.length || themes[0] === "geral") {
    // Abertura vaga: o tema pode aparecer na resposta ao diagnóstico.
    const later = TYPES.filter((r) => has(normalize(latest), r.terms)).map((r) => r.id);
    if (later.length && assistant.length > 0) themes = later;
  }
  if (!themes.length) themes = ["geral"];
  const resolvedThemes = themes.filter((id) =>
    assistant.some((m) => m.includes("concluimos o tema " + normalize(THEME_LABEL[id] || id))));
  const triage = triageText(subject, first);
  const ctx: Ctx = {
    subject, customer, assistant, latest,
    allCustomer: customer.join("\n"), themes, resolvedThemes,
    complexity: themes.length >= 2 || triage.urgency === "media" ? "media" : "simples",
  };
  const theme = themes.find((id) => !resolvedThemes.includes(id)) || null;
  if (staffPresent)
    return mk(ctx, "humano", theme, "", "none");
  if (!customer.length)
    return escalate(ctx, theme, "Recebemos seu chamado, mas sem descrição para diagnosticar.");
  // Cliente voltou depois do encerramento confirmado: reabre sem repetir
  // passos; interesse comercial cai direto no registro da oferta.
  const lastMsg = assistant[assistant.length - 1] || "";
  if (lastMsg.includes("considerando resolvido e encerrando")) {
    if (altaCategory(ctx) === "comercial" || has(latest, ["triagem gratuita", "quero ser cliente"]))
      return flowAlta(ctx, theme);
    return mk(ctx, "diagnostico", theme,
      "Reabri seu chamado por aqui — sem repetir os passos que já funcionaram. Me conta o que " +
      "voltou ou o que é novo desta vez, e como você está se sentindo com isso, que a gente " +
      "retoma juntos." + SIGN);
  }
  // Fechamento: só encerra (ou avança de tema) com confirmação do cliente.
  const lastAssistant = assistant[assistant.length - 1] || "";
  const awaitingClose = lastAssistant.includes("posso considerar") ||
    lastAssistant.includes("antes de encerrar") ||
    lastAssistant.includes("confirmacao de sentimento");
  const confirms = has(latest, ["pode encerrar", "pode fechar", "confirmo",
    "era isso", "pode considerar resolvido", "tudo ok", "ficou tudo ok"]) ||
    (awaitingClose && /^(sim|isso|pode|resolvido|obrigado|obrigada)\b/.test(latest.trim()));
  const sentimentGood = has(latest, ["aliviado", "aliviada", "tranquilo", "tranquila",
    "bem melhor", "muito melhor", "satisfeito", "satisfeita", "feliz"]);
  const sentimentBad = has(latest, ["preocupado", "preocupada", "insatisfeito",
    "insatisfeita", "ainda mal", "do mesmo jeito", "nao estou bem", "inseguro", "insegura"]);
  const nextTheme = theme
    ? themes.find((id) => id !== theme && !resolvedThemes.includes(id)) : undefined;
  if (awaitingClose && theme && sentimentBad)
    return mk(ctx, "acompanhamento", theme,
      "Então não encerro: chamado só fecha com tudo OK para você e sentimento melhor do que " +
      "quando entrou. Me conta o que ainda te preocupa que a gente continua daqui — e, se for " +
      "o caso, registro o Acompanhamento Mensal para o Humberto formalizar, sem você ficar " +
      "sozinho com isso." + SIGN);
  if (awaitingClose && confirms && theme && !nextTheme && !sentimentGood &&
      !lastAssistant.includes("confirmacao de sentimento"))
    return mk(ctx, "fechamento", theme,
      "Quase lá — só falta sua confirmação de sentimento: você está saindo mais aliviado do " +
      "que entrou? Responde “sim, aliviado, pode encerrar” ou me conta o que ainda preocupa." + SIGN);
  if (awaitingClose && (confirms || sentimentGood) && theme) {
    const next = nextTheme;
    if (!next)
      return mk(ctx, "fechamento", theme,
        "Perfeito: tudo OK confirmado por você e sentimento melhor do que quando entrou — " +
        "considerando resolvido e encerrando por aqui. Se o problema voltar, responde nesta " +
        "conversa que a gente retoma de onde parou, sem repetir os passos que já funcionaram. " +
        "E se quiser seguir como cliente, responde “quero a triagem gratuita” que registro seu " +
        "interesse para o Humberto confirmar disponibilidade e formalizar. Obrigado por chamar a PROXITI!" + SIGN,
        "auto", true);
    ctx.resolvedThemes = [...resolvedThemes, theme];
    const nextCtx: Ctx = { ...ctx };
    const reply = (FLOWS[next] || flowSoftware)(nextCtx);
    const text = "Concluímos o tema " + (THEME_LABEL[theme] || theme) + ". Agora vamos ao próximo. " +
      reply.firstText.replace(SIGN, "") + SIGN;
    return { ...reply, stage: reply.stage === "abertura" ? "diagnostico" : reply.stage,
      firstText: text, text };
  }
  // Fechamento negado não escala direto: volta ao fluxo do tema, que
  // avança para o próximo passo ou escala se os passos acabaram.
  // Alta complexidade / risco: escala em qualquer estado.
  if (assistant.length === 0) {
    const openingReply = autoReplyFor(triage, subject, first);
    const routine = themes.every((id) => ["rede", "software", "acesso", "backup", "hardware"].includes(id));
    if (openingReply.action === "human" && !(routine && openingReply.reason.includes("vago"))) {
      if (theme === "geral" && !altaCategory(ctx)) { /* diagnóstico abaixo */ }
      else if (altaCategory(ctx)) return flowAlta(ctx, theme);
      else return { ...openingReply, stage: "escalacao", theme,
        pendingThemes: themes.filter((id) => id !== theme), triedSteps: [], resolved: false };
    }
  } else if (has(latest, HUMAN_REQUEST)) {
    return escalate(ctx, theme, "Você pediu atendimento humano, e esse pedido manda.");
  } else if (has(latest, MID_BLOCKERS) && altaCategory(ctx)) {
    return flowAlta(ctx, theme);
  } else if (ctx.assistant.some((m) => m.includes("trabalhar junto") ||
      m.includes("contencao agora") || m.includes("oferta aprovada")) &&
      altaCategory(ctx)) {
    return flowAlta(ctx, theme);
  }
  if (has(latest, HUMAN_REQUEST) && assistant.length === 0)
    return escalate(ctx, theme, "Você pediu atendimento humano, e esse pedido manda.");
  // Travamento: simplifica uma vez; na segunda, escala.
  const stuckCount = customer.filter((m) => has(m, STUCK)).length;
  if (has(latest, STUCK)) {
    if (stuckCount >= 2)
      return escalate(ctx, theme, "Você travou de novo no passo, então não vou insistir no automático.");
    return mk(ctx, "acompanhamento", theme,
      "Sem problema, vamos por partes e sem pressa. Me diz exatamente onde você travou " +
      "(qual tela ou opção não apareceu) que eu simplifico o passo — ou, se preferir, " +
      "responde “humano” que o Humberto assume de forma assíncrona." + SIGN);
  }
  // Cliente executando o passo: aguarda resultado, sem repetir instrução.
  if (lastAssistant.includes("me conta o resultado") &&
      (has(latest, ACK_WAIT) || ["ok", "certo", "entendi", "ta bom"].includes(latest.trim())))
    return mk(ctx, "acompanhamento", theme,
      "Combinado, fico aguardando o resultado aqui. Quando terminar, me conta só isto: " +
      "funcionou ou continua igual?" + SIGN);
  if (!theme)
    return escalate(ctx, null, "Os temas deste chamado já foram concluídos e surgiu um ponto novo.");
  if (theme === "geral") {
    if (assistant.length >= 2)
      return escalate(ctx, theme, "Ainda não consegui identificar o problema com segurança.");
    return opening(ctx, theme,
      "Para eu te guiar sem chute: o que exatamente acontece, em qual aparelho e desde quando? " +
      "Exemplo: “Wi-Fi cai no celular”, “Windows lento”, “quero backup das fotos”.");
  }
  const flow = FLOWS[theme];
  if (!flow) return flowAlta(ctx, theme);
  const reply = flow(ctx);
  return { ...reply, text: reply.action === "auto" ? reply.firstText : reply.text };
}

export function conversationReplyFor(subject: string,
  messages: ConversationMessage[]): ConversationReply {
  const reply = conversationReplyInner(subject, messages);
  const hasAssistant = messages.some((m) => (m.sender_kind || m.senderKind) === "muse");
  if (!hasAssistant && reply.action !== "none" &&
      !reply.firstText.includes("Recebemos seu chamado")) {
    const text = confirmation(reply.themes) + reply.firstText;
    return { ...reply, firstText: text, text };
  }
  return reply;
}
