# FinControl

Base do MVP do FinControl em React, TypeScript, Vite, Firebase e Tailwind CSS.

## Guias internos

- [Design System](docs/design-system.md): tokens, componentes-base, estados e regras de uso.
- [Arquitetura](docs/architecture.md): estrutura por features, critérios de pertencimento e estratégia de migração gradual.

## Requisitos

- Node.js 20+
- JDK 21+ para executar os emuladores do Firebase
- Firebase CLI para emuladores locais quando necessario

## Scripts

- `npm run dev`: inicia o Vite
- `npm run build`: valida TypeScript strict e gera `dist`
- `npm run lint`: executa ESLint
- `npm run test`: executa Vitest
- `npm run test:rules`: valida Security Rules e isolamento usando o emulador do Firestore
- `npm run test:e2e`: executa a jornada integrada em Chromium com Auth e Firestore locais
- `npm run test:mvp`: executa lint, testes unitarios, Security Rules, jornada E2E e build
- `npm run firebase:emulators`: inicia os emuladores locais de Authentication e Firestore
- `npm run firebase:deploy-rules`: publica as regras do Firestore no projeto configurado

## Firebase

O MVP deve permanecer no Firebase Spark. A configuracao inicial usa Authentication e Cloud Firestore, com regras em `firestore.rules`, indices em `firestore.indexes.json` e emuladores em `firebase.json`.

Copie `.env.example` para `.env.local` e preencha as variaveis do projeto Firebase. Quando `VITE_USE_FIREBASE_EMULATORS=true`, inicie `npm run firebase:emulators` antes de `npm run dev`. Os emuladores usam Auth em `127.0.0.1:9099` e Firestore em `127.0.0.1:8080`.

Para usar o Firebase remoto, autentique o CLI com `firebase login` e publique as regras e os índices com `firebase deploy --only "firestore:rules,firestore:indexes"`. Use `firebase firestore:indexes --pretty` para verificar se os índices estão `READY` antes de abrir a tela inicial.

## Validacao completa do MVP

A jornada da issue #17 usa apenas o projeto descartavel `demo-fincontrol` e os emuladores locais. Ela nao le nem grava dados de producao e permanece compativel com o plano Spark.

Na primeira execucao, instale o Chromium usado pelo Playwright:

```bash
npx playwright install chromium
```

Depois execute toda a validacao:

```bash
npm ci
npm run test:mvp
```

A suite cria usuarios unicos e descartaveis a cada execucao e cobre cadastro, contas, categorias, receitas, despesas, transferencias, dashboard, historico, cartoes, compra parcelada, fatura, recorrencias, orcamentos, metas, calendario, relatorios e configuracoes. Tambem verifica saldos e valores agregados, isolamento entre dois usuarios, modo offline, dark mode, cancelamento e o launcher global em desktop e smartphone. Os estados unitarios e de erro continuam cobertos pelo Vitest; as Security Rules e o isolamento por usuario sao executados em `test:rules`.

Os dados dos emuladores sao descartados ao final de `test:e2e`. Relatorios HTML e traces de falha ficam em `playwright-report/` e `test-results/`, ambos ignorados pelo Git.

A jornada usa nomes acessíveis e resultados financeiros como contratos para permanecer válida durante evoluções visuais.

### Revisão de lançamentos futuros antigos

Use o projeto descartável `demo-fincontrol` para validar a revisão antes de liberar o fluxo em produção. Com JDK 21+ e Chromium do Playwright disponíveis, rode `npm run test:rules` e `npm run test:e2e`. O teste `e2e/legacy-review.spec.ts` prepara o exemplo automaticamente.

Para conferir manualmente, inicie `npm run firebase:emulators -- --project demo-fincontrol` e, em outro terminal, `npm run dev -- --mode test`. Cadastre um usuário descartável e crie uma conta com saldo inicial de R$ 900. Na interface do emulador, ajuste `currentBalanceInCents` dessa conta para `150000` e adicione um documento em `transactions` com o `userId`, `accountId` e `categoryId` de receita desse usuário. Use `type: INCOME`, `amountInCents: 60000`, a descrição “Adiantamento legado” e os campos timestamp `date` (uma semana no futuro), `createdAt` e `updatedAt`. Deixe `status`, `plannedDate` e `effectiveDate` ausentes.

1. Em **Transações → Revisar lançamentos futuros antigos**, confira o saldo atual de R$ 1.500 por conta. Confirme **Manter como efetivado** para verificar que o saldo continua em R$ 1.500. Um lançamento mantido continua elegível para revisão enquanto sua data for futura.
2. Reabra a revisão e escolha **Marcar como previsto**. Confira a prévia de R$ 900 e pressione **Confirmar revisão**. O resultado deve mostrar R$ 900. Em **Transações → Situação → Previsto**, confira o adiantamento de R$ 600. No emulador, confira que o documento original preservou ID, data e vínculos.
3. Para simular uma interrupção, desative a rede do navegador após montar a prévia e pressione **Confirmar revisão**. Reconecte, reabra a revisão com o mesmo usuário, navegador e endereço do app e escolha **Retomar confirmação**. As escolhas confirmadas ficam armazenadas nesse navegador até a conclusão. Preserve os dados do site durante a recuperação. Lançamentos já aplicados seguem previstos sem uma segunda compensação de saldo.
4. No emulador, compare `currentBalanceInCents` ao saldo inicial mais a movimentação efetivada. Em `monthlySummaries`, confira receitas, despesas, contagem e totais por categoria dos meses afetados. O adiantamento previsto deve sair dos totais realizados. Para uma despesa reclassificada, o valor deve voltar ao saldo. A suíte do Firestore verifica os dois casos e simula uma falha depois de aplicar parte da seleção.

Antes de liberar o fluxo em produção, registre os saldos e os resumos dos meses de referência e repita a verificação acima no emulador. Se uma revisão real for interrompida, retome no navegador original e confira o resultado por conta. Caso as escolhas locais tenham sido perdidas, revise apenas os candidatos restantes. Em **Relatórios**, selecione cada mês afetado e clique em **Reconciliar**, conferindo os registros já previstos no histórico.

### Conferência dos relatórios e do CSV

Em **Relatórios → Personalizado**, selecione o primeiro e o último dia. O intervalo inclui ambos os dias no fuso `America/Sao_Paulo`. Os indicadores usam o período inteiro. **Anterior** e **Próxima** mudam somente os registros exibidos, e **CSV** exporta todos os registros elegíveis.

- Caixa realizado usa a data de efetivação, ou a data original para lançamentos legados sem situação. Receitas são entradas e despesas efetivadas e pagamentos de fatura são saídas. Transferências próprias aparecem como registros e têm efeito líquido zero no caixa consolidado.
- Consumo usa despesas efetivadas e o valor integral das compras na data da compra. A média, o maior gasto e as categorias usam esse conjunto. O pagamento da fatura entra apenas no caixa, na data do pagamento.
- Previstos aparecem em um quadro separado pela data prevista. Cancelados ficam fora dos indicadores, da tabela e do CSV. O arquivo mantém as colunas `Data;Tipo;Descricao;Valor` e identifica compras e pagamentos com `CARD_PURCHASE` e `CARD_PAYMENT`. Para somar saídas de caixa no CSV, use `EXPENSE` e `CARD_PAYMENT`.

A suíte `npm run test:e2e` prepara esses exemplos no emulador em `e2e/reports.spec.ts`. De **28/01/2026 a 03/02/2026**, confira R$ 1.000 de entradas, R$ 200 de saídas, R$ 800 de variação e duas linhas de dados no CSV. Em **10/03/2026**, confira R$ 1.250 em saídas e 125 linhas de dados no CSV, mesmo com a tabela na primeira página de 25 registros.

Antes de publicar a aplicação, disponibilize o índice de `cardPayments` por usuário e data de pagamento descrito em `firestore.indexes.json`. Confira o estado `READY` com `firebase firestore:indexes --pretty`.

### Faturas na agenda de caixa

Abra **Calendário financeiro → Faturas em aberto** e escolha o cartão. A agenda lista as faturas do mês pelo vencimento e mostra o restante de cada uma. O detalhe exibe o total, os pagamentos e as parcelas que pertencem à fatura selecionada.

1. No detalhe, escolha **Vincular a recebimento**, selecione o mês e uma receita anterior ao vencimento, informe o valor e pressione **Salvar reserva**. A agenda mostra **Separar em** e **Vence em** no mesmo compromisso. **Planejar pelo vencimento** retira o vínculo. Essas opções preservam o saldo da conta e o restante da fatura.
2. Use **Pagar fatura**, selecione a conta pagadora, informe o valor e confirme. O saldo da conta, o valor devido e o limite do cartão são atualizados juntos. Se a conexão cair, abra a mesma fatura no mesmo navegador e escolha **Retomar pagamento**.
3. Em **Pagamentos da fatura**, escolha **Estornar pagamento** e confirme. O valor volta para a conta pagadora e para o restante da fatura. O histórico mantém o pagamento marcado como estornado.

O teste `e2e/invoice-agenda.spec.ts` prepara dois cartões no emulador em fevereiro de 2027. Na fatura principal, confira os três itens de R$ 100, R$ 200 e R$ 300. Reserve R$ 200 para o dia 15 e confira o vencimento no dia 20. Registre o pagamento parcial e compare o saldo de R$ 800 e os R$ 400 em aberto. Após o estorno, confira R$ 1.000 na conta e R$ 600 em aberto.

### Administracao no plano Spark

O papel administrativo nao pode ser concedido pelo cliente. Para promover um usuario, crie manualmente pelo Console do Firebase o documento `admins/{uid}` com `active: true` e `createdAt` como timestamp. As Security Rules permitem que o usuario leia somente a propria associacao e impedem criacao ou alteracao pelo aplicativo.

A metrica opcional de usuarios cadastrados deve ser publicada manualmente em `adminMetrics/overview`, usando apenas `registeredUsers` e `updatedAt`. Administradores gerenciam categorias globais e consultam auditoria, mas continuam sem acesso às colecoes financeiras privadas. Cada alteracao administrativa grava no mesmo lote apenas `userId`, acao, entidade, ID e timestamp.
