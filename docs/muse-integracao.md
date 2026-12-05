# Muse integrado à PROXITI — chat de atendimento, painel e manutenção

Data: 2026-12-05. Branch: `muse/integracao-chat-painel-v1` (painel-proxiti).
Status: **preparação em branch, NÃO publicado, NÃO em produção.**
Nada foi mergeado na main. Nenhum envio automático ao cliente existe.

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
  resolved|closed`, sem nenhum campo de triagem automática), `support_messages`
  (`sender_kind customer|staff`), `staff_presence`, `ticket_audit`, etc.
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
| `supabase/muse_triage_v1.sql` (novo, **NÃO aplicado**) | Colunas aditivas em `support_tickets`: `muse_urgency`, `muse_type`, `muse_escalate`, `muse_triaged_at`, `muse_summary`. Só para a fase 2, após revisão. |
| `docs/muse-integracao.md` (este arquivo) | Desenho completo + decisões pendentes. |

Testes: `node tests/muse-triage.mjs` passa localmente (arquivos novos, sem
executar código do repositório). O CI do PR roda a suíte completa; conferir o
resultado no PR antes de mergear.

## 3. Atendimento no chat — desenho (fase 2, ainda não implementado)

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

Para o Muse ler a fila, falta uma via de acesso ao Supabase — hoje **não há
conector Supabase no Muse**. Opções, em ordem de preferência:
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

### O que o Muse NÃO faz sem decisão explícita
- Responder ao cliente sozinho (sem revisão humana).
- Encerrar chamado, mudar situação, designar técnico ou enviar proposta.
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
1. **Resposta automática ou só rascunho?** Recomendado: só rascunho com
   revisão humana até a triagem provar acerto. Automático só para
   "recebemos seu chamado, retorno em até X horas" — e o X precisa ser
   definido por ele.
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

## 6. Fase 2 (depois das decisões) — arquivos exatos
- `painel/supabase/functions/proxiti-support/index.ts`: nova ação
  `muse-triage` (determinística, mesmas regras do JS) preenchendo `muse_*`
  no `insert` de `create`; nova ação `muse-queue` (autenticada por segredo)
  para o Muse ler a fila e gravar rascunhos.
- `painel/supabase/muse_triage_v1.sql`: aplicar no SQL Editor do Supabase
  (depois de confirmar o projeto ativo).
- `painel/assets/muse-triage.js`: passar a exibir os campos `muse_*` gravados
  quando existirem, mantendo o cálculo local como fallback.
- `proxiti` (site): nenhum código novo no chat; apenas texto na página de
  atendimento informando que a primeira triagem pode ser automática e o
  horário de resposta humana (após decisão 6).
- Testes: estender `tests/muse-triage.mjs` + smoke da Edge Function em
  `integration-smoke.yml` (ação `muse-triage` com payload sintético).
