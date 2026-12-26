# Planos e pacotes no painel

Página administrativa **Planos e pacotes**:

- mostra Diagnóstico, Essencial e Organização do menor ao maior preço;
- edita nome, preço, ordem, visibilidade, resumo, serviços incluídos/não incluídos, próximo passo, prazo e como usar;
- lista clientes da Minha PROXITI e qual plano cada um solicitou/contratou;
- libera plano manualmente após conferir Pix/comprovante;
- pausa, retoma ou encerra concessão;
- mostra configuração/eventos do pagamento automático.

Solicitação do cliente não ativa nada. Automático permanece desligado até provedor, checkout, webhook assinado e formalização estarem configurados. Banco: aplicar `supabase/pacotes_planos_v22.sql` do repositório `proxiti` depois da V21.
