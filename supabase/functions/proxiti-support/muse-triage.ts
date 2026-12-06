/* PROXITI · Triagem Muse no servidor (fase 2) — versão 1.0-server.
   Port determinístico das regras de assets/muse-triage.js: mesmos termos,
   mesma ordem de tipos, mesma lógica de urgência/escalonamento. Sem envio
   externo e sem IA generativa. Usado pela Edge Function no `create` para
   preencher os campos muse_* do chamado; o painel exibe os valores
   gravados e mantém o cálculo local como fallback. Nada aqui envia
   mensagem ao cliente: o rascunho de resposta é escrito pelo agente Muse
   via action:"muse-queue" e só entra no campo de resposta quando o
   técnico pede. */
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
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9@. ]/g, " ");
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
    "Triagem Muse · rascunho, não confirmado.",
    "Urgência sugerida: " + urgency + ".",
    "Tipo sugerido: " + type.label + ".",
    signals.length > 1 ? "Outros sinais: " + signals.slice(1).join("; ") + "." : "",
    escalate ? "Escalar: " + escalateReason : "",
    "Perguntas: " + questions.join(" "),
  ].filter(Boolean).join("\n").slice(0, 1000);
  return { urgency, type: type.id, typeLabel: type.label, signals, escalate, escalateReason, summary };
}
