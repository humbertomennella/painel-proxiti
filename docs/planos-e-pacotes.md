# Planos e pacotes no painel

Página administrativa **Planos e pacotes**:

- mostra Diagnóstico, Essencial e Organização do menor ao maior preço;
- edita nome, preço, ordem, visibilidade, resumo, serviços incluídos/não incluídos, próximo passo, prazo e como usar;
- lista clientes da Minha PROXITI e qual plano cada um solicitou/contratou;
- Organização tem duas faixas obrigatórias em centavos: 89900 até 5 pessoas e 149900 até 12; liberação manual exige a faixa, sem valor menor livre; ao conferir uma solicitação de Organização, faixa e valor vêm preenchidos da solicitação para conferência;
- libera plano manualmente só após escolha consciente de pagamento/método, referência e confirmação de comprovante conferido (nada nasce Pagamento Confirmado/Pix);
- pausa, retoma ou encerra concessão;
- mostra configuração/eventos do pagamento automático.

Solicitação do cliente não ativa nada. Automático permanece desligado até provedor, checkout, webhook assinado e formalização estarem configurados. Banco: aplicar `supabase/pacotes_planos_v22.sql` do repositório `proxiti` depois da V21.

- campo “Termina em” usa formato brasileiro dd/mm/aaaa hh:mm.
