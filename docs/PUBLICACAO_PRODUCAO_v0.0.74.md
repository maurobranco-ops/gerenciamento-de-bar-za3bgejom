# Publicação da v0.0.74 em Produção — Procedimento e Verificação (2026-11-28)

## Situação

- O preview (`https://gerenciamento-de-bar-a7f41--preview.goskip.app`) roda a **v0.0.74** completa e validada (versão já commitada no repositório, `package.json` = 0.0.74).
- A produção (`https://gerenciamento-de-bar-a7f41.goskip.app` — domínio para onde os QR Codes impressos apontam) está **defasada**: roda código anterior à v0.0.68, que chama a função removida `tenant_do_pedido_anonimo(integer)`. Por isso todo QR escaneado no celular dá "Esta mesa pertence a outro estabelecimento" nos dois estabelecimentos.

## Como publicar (ação manual do dono do projeto)

1. Acesse o **Builder do Skip** (goskip.dev) e abra o projeto `gerenciamento-de-bar-a7f41`.
2. Com a **v0.0.74 já commitada**, clique em **Publicar**.
3. Aguarde até ~1 minuto para o domínio de produção atualizar.
4. Confirme: `https://gerenciamento-de-bar-a7f41.goskip.app/assets/index.js` deve deixar de retornar a página "Produção não publicada" e passar a servir o bundle novo (hash diferente do bundle antigo).

> Não existe comando de publish/deploy/promote dentro do repositório (verificado no `package.json`) — a publicação do domínio de produção é feita exclusivamente pelo botão **Publicar** do Builder.

## Verificações já concluídas no banco (2026-11-28, sem alteração de dados)

| Verificação                                                           | Resultado                                    |
| --------------------------------------------------------------------- | -------------------------------------------- |
| Produtos ativos do Rachide (`11111111-1111-1111-1111-111111111111`)   | **25 produtos, todos ativos**                |
| RPC nova `tenant_do_pedido_anonimo(uuid, integer)` — Rachide, mesa 1  | Retorna o tenant do Rachide corretamente     |
| RPC nova — R Burguer (`14f01180-5b4c-4c32-bcad-c24dfbd25e9c`), mesa 3 | Retorna o tenant do R Burguer corretamente   |
| Assinatura antiga `tenant_do_pedido_anonimo(integer)`                 | Removida do banco (como previsto na v0.0.68) |
| Policy RLS `produtos_select_anon_mesa`                                | Já usa a assinatura nova `(uuid, integer)`   |

**Conclusão:** o banco já está na versão nova. Assim que a produção servir o código da v0.0.74, o cardápio do Rachide carrega em `/pedido?t=11111111-1111-1111-1111-111111111111&mesa=1` e os QR Codes param de dar erro de estabelecimento.

## Depois de publicar — checklist de validação final

- [ ] Escanear um QR Code real no celular → abrir `/pedido?t=…&mesa=X` sem o erro "Esta mesa pertence a outro estabelecimento".
- [ ] Confirmar que o cardápio do Rachide aparece (25 produtos ativos).
- [ ] Conferir se o bundle de produção mudou (hash novo em `/assets/index.js`).

## Observações

- O **R Burguer tem 0 produtos ativos** no banco: o cardápio anônimo dele sairá vazio por falta de cadastro, não por erro de resolução de tenant.
- A rota `/login` que aparece no contexto do preview é ruído do ambiente de preview, não defeito.
