# Muse integrado à PROXITI — chat de atendimento, painel e manutenção

Data: 2026-12-05; fase 2 implementada em 2026-12-06; auto-resposta de
simples em 2026-12-06 (autorizado por Humberto 20:32 -03).
Status fase 1: **publicada** (PR #30 mergeada, commit a9f9336).
Status fase 2: **publicada** (PR #31 mergeada, commit db6c338); Edge
Function reimplantada e `MUSE_QUEUE_SECRET` configurado no Supabase
(verificado ao vivo: `muse-queue` sem segredo responde 401).
**Envio automático ao cliente existe só para chamados simples** (§7):
a primeira resposta automática da Muse na criação do chamado, para
casos rotineiros e reversíveis. Todo o resto continua em rascunho
para revisão humana, sem envio automático.

## 1. Como o atendimento funciona hoje (mapeado no código)

### Chat do visitante (site `proxiti`, https://proxiti.com.br)
- Página `/atendimento/` + widget flutuante na home (`assets/js/chat-widget.js`,
  iframe de `/atendimento/?embed=1`).
- Formulário inicial pede nome, e-mail, assunto e descrição (8–2000 caracteres),
  com consentimento de privacidade e honeypot. Nada de senha.
- `assets/js/support-thread.js` chama `POST {SUPABASE_URL}/functions/v1/proxiti-support`
  com `action:"create", source:"chat"`.
- A Edge Function valida, aplica limites (12/dia por e-mail, 12/hora por rede),
  cria o ticket em `support_tickets` (status `new`) + primeira mensagem em
  `support_messages`, devolve `id` + `access_token` (chave guardada só no
  navegador do visitante). Se houver técnico online, o chat já atribui
  (`assigned_to`); senão, fica na fila sem responsável.
- O formulário de pré-diagnóstico da home (`assets/js/site-requests.js`) faz o
  mesmo com `source:"form"` e depois abre o WhatsApp (554188235598) com a
  referência do chamado.
- O visitante acompanha por polling de 4 s (`action:"conversation"`) e responde
  (`action:"reply"`); pode encerrar (`action:"close"`, bloqueado se houver
  agendamento ou proposta pendente).
- **Não existe nenhum componente de IA no chat hoje.** Não há triagem
  automática, resposta automática nem integração com o Muse.

### Painel / Central Técnica (`painel-proxiti`, https://humbertomennella.github.io/painel-proxiti/)
- Login por Supabase Auth; perfis em `profiles` (administrator/technician,
  status, `permissions` por módulo). Convite de técnico exige MFA (aal2).
- `Gestão PROXITI → Chamados`: fila (até 100 chamados), detalhe com conversa,
  situação, responsável, notas internas, roteiro, equipamento, agenda, anexos
  (5 MB), relatório e histórico de auditoria. Resposta da equipe via RPC
  `proxiti_staff_reply` (só admin ou responsável com permissão `chat`).
- `assets/ticket-diagnostics-core.js` + `assets/ticket-desk.js`: diagnóstico
  orientado **local** (regras por palavra-chave, sem envio externo), com
  botões "Copiar resumo para nota interna" e "Preparar resposta para revisão"
  — o envio continua manual. É o padrão que a Triagem Muse segue.
- `supabase/functions/proxiti-support/index.ts`: única Edge Function. Ações
  públicas: `online`, `create`, `conversation`, `reply`, `close`, `quotes`,
  `quote_decision`, `customer_register`, `account_*`, `invite` (admin + MFA).
- Tabelas: `support_tickets` (status `new|triage|in_progress|waiting_customer|
  resolved|closed`, campos `muse_*` da triagem + `muse_auto_replied_at`/
  `muse_auto_reply` da auto-resposta de simples), `support_messages`
  (`sender_kind customer|staff|muse`), `staff_presence`, `ticket_audit`, etc.
  Tickets não são graváveis pelo navegador; só RPCs ou server-side.

### Supabase — status NÃO verificado
- Projeto `qbqfbrbbsvpftmtfhfab` (`https://qbqfbrbbsvpftmtfhfab.supabase.co`).
- **Não consegui confirmar se está ativo ou pausado a partir desta VM:**
  o DNS resolve, mas as conexões com `*.supabase.co` são bloqueadas aqui
  (curl retorna 000; o site e o painel, que são GitHub Pages, respondem 200,
  mas isso não prova nada sobre o Supabase).
- Havia registro de que o projeto estava inativo pelo limite de 2 projetos.
  **Antes de qualquer atendimento ao vivo, Humberto precisa confirmar no
  painel do Supabase se o projeto está ativo** — se estiver pausado, o chat
  público não cria chamados e nenhuma integração funciona.
- O CI `integration-smoke.yml` valida a API pública (`action:"online"` = 200)
  a cada push em `supabase/**` na main; o último resultado não foi conferido
  aqui. Conferir o Actions do painel antes de ir ao ar.

## 2. O que a fase 1 entrega (neste branch)

Somente no `painel-proxiti`, sem tocar no site nem no banco em produção:

| Arquivo | O que faz |
|---|---|
| `assets/muse-triage.js` (novo) | `window.PROXITI_MUSE_TRIAGE` com `triage(texto)` + `replyDraft()`: regras determinísticas locais de urgência (crítica/alta/média/baixa), tipo (backup, segurança, rede, hardware, software, acesso, comercial, geral), sinais, escalonamento e perguntas. Cria a seção "Triagem Muse" no detalhe do chamado (após Diagnóstico), com botões "Analisar chamado" e "Preparar resposta para revisão" (copia o rascunho para `#staff-reply`; o envio continua manual). Nada é enviado ao cliente sozinho. |
| `tests/muse-triage.mjs` (novo) | Testes unitários no mesmo padrão de `ticket-diagnostics-core.mjs` (vm, sem navegador): 8 casos + entradas vazias + incidente crítico. |
| `index.html` | 1 linha: carrega `assets/muse-triage.js?v=20261205-1` após `ticket-desk.js`. |
| `tests/central-integrity.mjs` | Inclui o novo script na lista verificada e afirma a tag de script. |
| `.github/workflows/central-ci.yml` | Roda `node --check assets/muse-triage.js` + `node tests/muse-triage.mjs`. |
| `supabase/muse_triage_v1.sql` (**NÃO aplicado** — aplicar no SQL Editor, ver §6) | Colunas aditivas em `support_tickets`: `muse_urgency`, `muse_type`, `muse_escalate`, `muse_triaged_at`, `muse_summary`, `muse_draft`. |
| `docs/muse-integracao.md` (este arquivo) | Desenho completo + decisões pendentes. |

Testes: `node tests/muse-triage.mjs` passa localmente (arquivos novos, sem
executar código do repositório). O CI do PR roda a suíte completa; conferir o
resultado no PR antes de mergear.

## 3. Atendimento no chat — desenho (fase 2 implementada em código, ver §6)

O Muse **não é um serviço HTTP** que a Edge Function possa chamar: não existe
endpoint do Muse para o site invocar. Por isso o atendimento ao vivo funciona
como **tarefa do agente Muse sobre a fila**, não como código no navegador:

```
Visitante (site /atendimento/)
  → Edge Function proxiti-support action:"create" (hoje, sem mudança)
  → support_tickets status=new (+ campos muse_* na fase 2)
  → Muse (tarefa agendada/manual): lê a fila, tria, redige rascunho
  → Rascunho aparece no painel (Triagem Muse) para Humberto revisar
  → Humberto aprova/envia pelo painel (proxiti_staff_reply) ou pede ajuste
  → Cliente recebe no chat; se crítico, escalar conforme §4
```

Para o Muse ler a fila, a via escolhida foi a opção 1 abaixo, implementada
na fase 2 (aguardando só o segredo no Supabase). Opções avaliadas:
1. **Endpoint dedicado na Edge Function** (`action:"muse-queue"` + segredo
   compartilhado guardado no cofre do Muse): devolve tickets `new/triage` e
   aceita rascunhos. Exige alterar `index.ts` + segredo; é a via mais
   controlada e auditável.
2. **Conector Supabase personalizado** (PostgREST com `service_role` no cofre):
   leitura/escrita direta; exige criar identidade de equipe "Muse" em
   `profiles` + usuário Auth, para os rascunhos terem `sender_id` e auditoria.
3. **Muse operando o painel pelo navegador** (tarefa de navegador com login do
   Humberto): frágil, depende de sessão e 2FA; só como contingência.

Enquanto nenhuma via existir, o atendimento ao vivo pelo Muse é **manual**:
Humberto abre o chamado no painel, clica em "Analisar chamado" (Triagem Muse)
e usa o rascunho — ou pede ao Muse, neste chat, para triar um chamado
específico colando o texto.

### O que o Muse faz no chat (quando a via existir)
- Primeira triagem: urgência, tipo, sinais, escalonamento.
- Rascunho de primeira resposta em pt-BR, com perguntas de confirmação,
  sem prometer prazo, preço ou SLA, sem pedir senha/código.
- Abertura de chamado quando o visitante só conversou: a criação continua
  pela Edge Function (o Muse não cria ticket direto no banco sem a via 1/2).
- Escalação de crítico: marcar `muse_escalate` + avisar Humberto (e-mail
  Resend já existe para `created`/`customer_reply`; estender para crítico).

### O que o Muse NÃO faz (mesmo após a autorização de 2026-12-06 20:32 -03)
- Responder sozinha a chamados que não sejam simples (§7): alta/crítica,
  preço/proposta, perda de dados, incidente de segurança, insatisfação,
  acesso remoto, mudança de infraestrutura ou qualquer dúvida — esses
  ficam em rascunho para revisão humana.
- Encerrar chamado, designar técnico ou enviar proposta.
- Prometer preço (ver §5), SLA, garantia de recuperação de dados ou prazo.

## 4. Manutenção de rotina (o que o Muse passa a fazer)
- Monitorar os dois repos: novos commits, PRs, falhas de CI (site-ui-ci,
  central-ci, integration-smoke, browser-smoke).
- Verificação periódica do site (hero/textos publicados, chat acessível) e do
  painel (login, fila).
- Revisão de integridade: rodar as suítes em PRs, apontar regressões, nunca
  mergear sem revisão do Humberto.
- Fila de chamados: relatório de pendências (novos, sem responsável, críticos,
  aguardando cliente há mais de X dias — X a definir), sem enviar nada.
- Higiene de docs: manter este arquivo e o README atualizados a cada mudança.

## 5. Decisões que o Humberto precisa tomar antes do atendimento ao vivo
1. **Resposta automática ou só rascunho?** Decidido em 2026-12-06 20:32 -03:
   a Muse responde sozinha só os chamados simples (§7); o resto continua
   em rascunho com revisão humana.
2. **Escalonamento de crítico:** quem recebe, por qual canal (e-mail Resend,
   WhatsApp, ligação) e em quanto tempo. Hoje só existe aviso por e-mail ao
   administrador quando o chamado é criado.
3. **Acesso do Muse ao Supabase:** qual via (§3) e qual identidade de equipe
   ("Muse" como técnico). Sem isso, não há leitura da fila pelo Muse.
4. **Supabase ativo?** Confirmar no painel do Supabase e, se pausado,
   reativar — sem isso, nada do chat funciona.
5. **Conflito de preço (atenção):** os textos restaurados e publicados (PR #63)
   prometem "a partir de R$ 500/mês" e "avaliação inicial gratuita (20 min)",
   mas `site/docs/PRICING-MATRIX.md` diz que preço fixo não deve ser anunciado
   enquanto escopo/custos não forem aprovados. Os rascunhos da Triagem Muse
   **não prometem preço nem gratuidade** até o Humberto resolver isso.
6. **Horário de atendimento:** o Muse tria 24h, mas resposta humana só no
   horário que o Humberto definir — o rascunho precisa dizer isso ao cliente.

## 6. Fase 2 — implementada em 2026-12-06 (branch `muse/fase2-chat-ao-vivo`)
- `supabase/functions/proxiti-support/muse-triage.ts` (novo): `triageText()`
  determinístico, mesmas regras de `assets/muse-triage.js` (mesmos termos,
  ordem e urgência). Testes em `tests/muse-triage-server.mjs`.
- `supabase/functions/proxiti-support/index.ts`: `create` preenche `muse_*`
  na criação do chamado; se a migração ainda não foi aplicada, o insert
  retenta sem as colunas `muse_*` — o chat nunca quebra por causa da
  triagem. Nova ação `muse-queue` (op `queue`: lista chamados `new`/`triage`;
  op `triage`: grava `muse_*` + `muse_draft`), autenticada por
  `MUSE_QUEUE_SECRET` (variável da Edge Function, header `x-muse-secret`,
  comparação por SHA-256, limite 120/h). Escalonamento crítico novo
  dispara o aviso Resend existente (`muse_critical`). A fila nunca envia
  mensagem ao cliente nem altera situação, responsável ou proposta.
- `supabase/muse_triage_v1.sql`: ganhou a coluna `muse_draft` (rascunho,
  até 2000 caracteres). **Aplicar no SQL Editor do Supabase** (projeto
  qbqfbrbbsvpftmtfhfab, confirmado ativo em 2026-12-06: DNS Status 0 e
  `action:"online"` HTTP 200).
- `assets/muse-triage.js` (v1.1-stored): exibe a triagem gravada quando o
  chamado tem `muse_*`; cálculo local continua como fallback e no botão
  "Analisar chamado". `assets/operations.js`: a fila carrega `customer_type`
  + `muse_*` e mostra o selo "Usuário doméstico" no chamado.
- `proxiti` (site): nenhum código novo no chat. Observação: o rótulo
  "Usuário doméstico" é enviado pelo formulário da home (`site-requests.js`,
  `customer_type`); o chat de `/atendimento/` não coleta esse dado — o
  teste ponta a ponta deve usar o formulário da home como "casa".
- Testes: `tests/muse-triage.mjs`, `tests/muse-triage-server.mjs`,
  `tests/muse-queue.mjs` + asserções de fase 2 em
  `tests/central-integrity.mjs`. Smoke de `muse-queue` não entra no
  `integration-smoke.yml` (precisaria do segredo no CI; workflow não pode
  ser editado pelo GitHub App).

### Passos que só o Humberto pode fazer (Supabase dashboard)
1. SQL Editor → rodar `supabase/muse_triage_v1.sql` (aditivo, sem apagar dados).
2. Edge Functions → proxiti-support → Secrets → criar `MUSE_QUEUE_SECRET`
   com um valor aleatório longo; guardar o mesmo valor no cofre do Muse.
   Sem ele, `muse-queue` responde 503 e a triagem na criação continua
   funcionando (campos `muse_*` gravados; o agente só não lê a fila).
3. Depois do deploy da função (automático no merge que toca `supabase/**`),
   teste ponta a ponta: formulário da home como "casa" → chamado aparece
   na fila com selo "Usuário doméstico", triagem gravada e rascunho no
   painel; `muse-queue` op `queue` lista o chamado.

## 7. Auto-resposta de chamados simples — autorizado 2026-12-06 20:32 -03

Humberto: "Sim, assume e responde sozinho os simples". Até então o modo
era draft-only com revisão humana; a partir desta mudança a Muse responde
sozinha só os chamados simples, e os demais continuam em rascunho.

**O que é "simples" (conservador, determinístico — `autoReplyFor()` em
`supabase/functions/proxiti-support/muse-triage.ts`):**
- Urgência BAIXA; ou MÉDIA apenas para rotina clara de rede/software
  (Wi-Fi caindo/sinal fraco, computador lento/travando). Nunca ALTA/CRÍTICA.
- Temas rotineiros e reversíveis: Wi-Fi caindo/sinal fraco, computador
  lento, reiniciar/posicionar roteador, senha/2FA, orientação básica de
  backup. Sem perda de dados, sem acesso remoto, sem alteração de
  infraestrutura, sem promessa de preço/prazo, sem dados sensíveis.
- Qualquer dúvida, tema fora da lista, cliente insatisfeito ou pedido de
  preço/prazo: NÃO responde sozinha — vai para rascunho humano e, se
  crítico, escala por e-mail ao admin (mecanismo existente).

**Como funciona:**
- No `create` da Edge Function, após a triagem, se o chamado for simples
  a primeira resposta é gravada como `sender_kind: "muse"` (migração
  `supabase/muse_auto_reply_v1.sql`) e o chamado vai para
  `waiting_customer`, com `muse_auto_replied_at`/`muse_auto_reply`
  registrados. Uma só auto-resposta por chamado, só na criação.
- A resposta se identifica como automática (Muse/PROXITI), é em pt-BR,
  sem jargão, no tom da identidade PROXITI, e diz que um técnico humano
  revisa e pode assumir a qualquer momento.
- A RPC `proxiti_staff_reply` NÃO é usada: ela exige técnico autenticado
  (`auth.uid()` com permissão `chat`). A auto-resposta é um insert direto
  com service_role, visível no painel como "Muse · PROXITI — resposta
  automática" (bolha com borda tracejada azul) e na auditoria como
  `muse_replied`.
- Se a migração `muse_auto_reply_v1.sql` ainda não foi aplicada, o insert
  da resposta falha por constraint e NADA é enviado — o chamado segue
  normal, sem quebrar a criação. A auto-resposta só entra no ar depois
  de: aplicar a migração no SQL Editor + reimplantar a Edge Function.
- A ação `muse-queue` continua draft-only: ela nunca envia mensagem ao
  cliente nem altera situação, responsável ou proposta.

**Passos que só o Humberto pode fazer (Supabase dashboard):**
1. SQL Editor → rodar `supabase/muse_auto_reply_v1.sql` (aditivo).
2. Reimplantar a Edge Function `proxiti-support` (ou aguardar o deploy
   automático do merge que toca `supabase/**`).
3. Guardar o `MUSE_QUEUE_SECRET` no cofre do Muse (ainda pendente) para
   o agente ler a fila e verificar o ticket #12 no painel.
