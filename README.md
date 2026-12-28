# gestao-vtex

Ferramenta interna para consultar e administrar dados da VTEX: cadastros B2B (`CL`, `organizations`, `cost_centers`, `b2b_users`), endereços dos clientes (`AD`) e pedidos das contas `b2bqueirozam` e `b2bqueirozrr`.

O projeto tem duas partes, as duas neste repositório:

| Parte | Pasta | Papel |
|---|---|---|
| App PO UI | `frontend/` | Telas (Angular 21 + PO UI + `@totvs/protheus-lib-core`). Empacotado em `gestao-vtex.app` para abrir dentro do Protheus. |
| Backend | `server/` | Node.js sem dependências. Única parte que chama a VTEX; guarda as credenciais em variáveis de ambiente. |

```
Navegador / Protheus (gestao-vtex.app) ──► backend gestao-vtex (127.0.0.1:3001/api) ──► VTEX
                                                credenciais em variáveis de ambiente
```

As telas não chamam a VTEX nem recebem credenciais. Não há REST TLPP: o Protheus só abre o app.

## Funcionalidades

| Tela | O que faz |
|---|---|
| Clientes, Organizações, Centros de custo, Usuários B2B | Lista com filtros, ordenação e "Carregar mais". Detalhe com IDs, campos editáveis separados dos de sistema e abas de vínculos (cliente → organizações → centros de custo → usuários B2B). Diagnóstico de inconsistências (tipo de pessoa, CNPJ, mais de um vínculo ativo por CNPJ), sem correção automática. |
| Editar | No detalhe ou na linha de cada organização, centro de custo e usuário B2B das abas de vínculos. Mostra os campos alterados e pede confirmação. O backend envia `PATCH` só com esses campos, confere antes se o valor na VTEX ainda é o que a tela leu (edição concorrente) e relê o registro depois de gravar. |
| Incluir | Valida obrigatórios, CPF/CNPJ, duplicidade e vínculos (organização, centro de custo, cliente, um único usuário B2B ativo por CNPJ) antes do `POST`. Bloqueia envio repetido. |
| Pedidos (somente consulta) | Pesquisa nas duas contas e mostra a conta de cada pedido. Marca quando o mesmo ID existe nas duas. Filtros: conta, data, status, nome, documento, ID do cliente e ID do pedido, com ou sem `QRZ-` (o backend acrescenta o prefixo se faltar e nunca o duplica). Se uma conta falhar, os pedidos da outra aparecem com o aviso da falha. |
| Status da VTEX (canto superior direito) | Conectada, instável ou sem conexão, por conta. Verificado a cada 60 s ou ao clicar. |
| Excluir (organizações, centros de custo, usuários B2B, endereços) | Ação "Excluir" no detalhe e na linha das abas de vínculos do cliente. Antes de excluir, o backend carrega da VTEX os dependentes atuais e a janela mostra o tipo, a identificação e a ordem: usuários B2B, depois centros de custo, por último a organização. Registros ligados também a outra organização, ou mais de 500 relacionados, bloqueiam a exclusão. Se uma exclusão falhar, a sequência para e a janela mostra o que foi excluído e o que ficou. Clientes (CL) nunca são excluídos: não há ação para eles e o backend recusa (405). |
| Voltar | Volta à última página aberta, com filtros e páginas carregadas ("Carregar mais"), que ficam na URL. |
| Endereços | Lista da entidade `AD` (um documento por endereço, ligado ao cliente por `AD.userId` = ID do CL, como na integração ERP; endereços gravados com o `userId` do CL também aparecem). Cada endereço abre o cliente, e o detalhe do cliente tem a aba "Endereços" e a ação "Ver endereços". Incluir exige o cliente; editar envia `PATCH` só no documento do endereço e não troca o cliente; excluir mostra o endereço e o cliente afetados. Nenhuma dessas operações altera o CL nem os outros endereços. |
| Quantidade | Cada lista mostra quantos registros estão carregados na tela e, quando a VTEX informa, o total encontrado: `REST-Content-Range` no Master Data e a soma do `paging.total` do OMS de cada conta nos pedidos. Sem total exato (filtro de situação "Ativo" conferido na página, nome e documento juntos nos pedidos, falha de uma conta), a tela diz por quê. Nas abas do detalhe, `100+` indica o limite de uma página da busca. A tela mantém no máximo 1.000 linhas: acima disso, refine os filtros. |
| Atualizar | Nas listas e nos detalhes: refaz a mesma consulta (nas listas, com as mesmas páginas carregadas), mostra o carregamento, o horário da consulta e os erros, e ignora cliques repetidos. Uma consulta nova cancela a anterior, cuja resposta é descartada. Nos pedidos, relê na VTEX sem usar o cache do backend. |

Na lista de pedidos, o documento vem do CL do pedido: o backend lê o mesmo pedido na conta principal `b2bqueiroz` (id sem `QRZ-`, como a integração ERP faz), porque nas contas de pedido o `userProfileId` vem oculto, e localiza o CL por `CL.userId` = `clientProfileData.userProfileId`. Vale o único CPF/CNPJ válido; com CPF e CNPJ diferentes, só o CNPJ com `isCorporate=true`; nos outros casos aparece "Inconsistente" e o motivo. A forma de pagamento segue `vtexOrder:GetPaymentData` (`C5_XFORMA`): `creditCard`=CC (condição A + parcelas), `promissory`=R$, `instantPayment`=PX, `giftCard`=BO (condição do giftCard em uso), e com mais de um pagamento o giftCard tem prioridade. O gerenciador de colunas das tabelas está desativado.

Carregamento, "nenhum resultado" e erros aparecem como tais (status HTTP, status VTEX, entidade e operação), sem dados de exemplo.

### Arquivos principais

| Caminho | Conteúdo |
|---|---|
| `server/index.mjs` | Servidor HTTP: rotas `/api`, origens permitidas, status da conexão. |
| `server/vtex.mjs` | Chamadas à VTEX com AppKey/AppToken, timeout de 30 s e novas tentativas em leituras (0, 429, 5xx). |
| `server/masterdata.mjs` | Busca, vínculos, validações, inclusão e `PATCH` parcial no Master Data. |
| `server/orders.mjs` | Pedidos das duas contas, prefixo `QRZ-`, colisões, documento pelo CL, forma de pagamento e cache curto (só os campos usados, até 500 pedidos). Testes em `server/orders.test.mjs`. |
| `server/deletion.mjs` | Plano e execução das exclusões em cascata. Testes em `server/deletion.test.mjs`. |
| `server/config.mjs` | Contas, schemas v2 e leitura das variáveis de ambiente. |
| `frontend/src/app/domain/vtex-domain.ts` | Campos de cada entidade (editáveis, de inclusão, de sistema), PATCH parcial, CPF/CNPJ e análise de vínculos. Usado pela tela e pelo backend. |
| `frontend/src/assets/data/appConfig.json` | `gestaovtex_api`: endereço do backend que o app chama. |
| `scripts/build-app.mjs` | Empacota o build em `gestao-vtex.app`. |
| `protheus/QUVTXP01.prw` | Função de menu que abre o app (`FwCallApp("gestao-vtex")`). |

### Operações VTEX (todas no backend)

| Uso | Conta | Endpoint |
|---|---|---|
| Busca | b2bqueiroz | `GET /api/dataentities/{entidade}/search` com `_fields`, `_where`, `_sort`, `_schema` (v2) e `REST-Range` (até 100 por página, 10.000 no total) |
| Leitura por id | b2bqueiroz | `GET /api/dataentities/{entidade}/documents/{id}` (consistência forte; usada para confirmar gravações) |
| Alteração | b2bqueiroz | `PATCH /api/dataentities/{entidade}/documents/{id}` (`?_schema=` nas entidades v2): altera só os campos enviados |
| Inclusão | b2bqueiroz | `POST /api/dataentities/{entidade}/documents` |
| Exclusão | b2bqueiroz | `DELETE /api/dataentities/{entidade}/documents/{id}` (204), a mesma rota da integração ERP (`vtexAPI` `delete-document`), um documento por chamada, só em `organizations`, `cost_centers`, `b2b_users` e `AD`. Sem cascata, transação ou desfazer na VTEX. A chave precisa de permissão de remoção no Dynamic Storage; sem ela a VTEX responde 403 e a tela mostra esse motivo |
| Endereços | b2bqueiroz | `GET /api/dataentities/AD/search?_fields=_all&_where=userId=...`, `GET`/`PATCH`/`DELETE /api/dataentities/AD/documents/{id}` e `POST /api/dataentities/AD/documents` (Master Data v1) |
| Pedidos | b2bqueirozam, b2bqueirozrr | `GET /api/oms/pvt/orders` (`page`, `per_page`, `orderBy`, `f_creationDate`, `f_status`, `q`) e `GET /api/oms/pvt/orders/{orderId}`. A lista não traz cliente nem pagamento: o backend lê cada pedido da página junto com a leitura na b2bqueiroz (10 pedidos por vez, cache de 5 min; "Atualizar" ignora o cache) |
| Cliente do pedido | b2bqueiroz | `GET /api/oms/pvt/orders/{orderId sem QRZ-}`: só o `clientProfileData.userProfileId`, que vem oculto nas contas de pedido (lido junto com o pedido da conta, cache de 5 min). A chave da `b2bqueiroz` precisa de permissão de leitura no OMS |

`CL` é Master Data v1. `organizations` e `cost_centers` usam o schema `v0.0.8` e `b2b_users` o `v0.1.2`, os mesmos da integração atual. Host: `https://{conta}.vtexcommercestable.com.br`.

## Configuração

Só o backend tem configuração. Copie `server/.env.example` para `server/.env` (ignorado pelo Git) e preencha, ou defina as variáveis no ambiente do serviço:

| Variável | Para que serve |
|---|---|
| `VTEX_B2BQUEIROZ_APP_KEY`, `VTEX_B2BQUEIROZ_APP_TOKEN` | Credencial da conta principal: cadastros B2B (Master Data) e leitura do pedido para achar o cliente (OMS). |
| `VTEX_B2BQUEIROZAM_APP_KEY`, `VTEX_B2BQUEIROZAM_APP_TOKEN` | Credencial da conta de pedidos `b2bqueirozam`. |
| `VTEX_B2BQUEIROZRR_APP_KEY`, `VTEX_B2BQUEIROZRR_APP_TOKEN` | Credencial da conta de pedidos `b2bqueirozrr`. |
| `GESTAOVTEX_ORIGINS` | Origens (`protocolo://host:porta`, separadas por vírgula) das páginas que podem chamar o backend. Padrão: `http://localhost:4200`. Para usar dentro do Protheus, inclua o endereço HTTP do Protheus que abre o app. |

São só essas. Contas, schemas, porta (`3001`), endereço (`127.0.0.1`) e timeout (30 s) são fixos em `server/config.mjs`, porque não variam por ambiente. Não há usuário, perfil nem controle de acesso: o backend escuta só em `127.0.0.1` (a própria máquina) e recusa páginas de origens que não estão em `GESTAOVTEX_ORIGINS`. Os registros do console mostram só operação, entidade, ID, nomes dos campos alterados e resultado, nunca valores, cabeçalhos ou credenciais.

## Executar e validar

Pré-requisito: Node.js 22.18 ou superior.

```powershell
npm --prefix frontend install
```

```powershell
Copy-Item server\.env.example server\.env
```

Preencha `server/.env` e suba o backend (deixe o terminal aberto):

```powershell
npm --prefix server start
```

Em outro terminal, suba as telas em `http://localhost:4200`:

```powershell
npm --prefix frontend start
```

Validação rápida:

1. O indicador do canto superior direito fica "VTEX: conectada". Clique nele para ver o resultado de cada conta.
2. Em Clientes, pesquise por nome ou e-mail e abra um cliente: as abas mostram organizações, centros de custo e usuários B2B.
3. Em Pedidos, informe um ID com e sem `QRZ-`: o resultado é o mesmo, com a conta na coluna "Conta VTEX".
4. Edite um campo e confira na confirmação que só ele será enviado. Depois de salvar, a tela mostra o registro relido da VTEX.

Testes automatizados (regras de PATCH, CPF/CNPJ, vínculos, prefixo `QRZ-` e colisões):

```powershell
npm --prefix frontend test
```

```powershell
npm --prefix server test
```

## Tutorial: gerar e integrar o `gestao-vtex.app`

Pré-requisitos: Node.js 22.18 ou superior; VS Code com a extensão TOTVS (TDS) conectada ao AppServer de destino; permissão para compilar no RPO e editar menus (SIGACFG).

1. Confira o endereço do backend em `frontend/src/assets/data/appConfig.json` (`gestaovtex_api`). O padrão `http://localhost:3001/api` serve quando o backend roda na mesma máquina em que o Protheus é aberto. `api_baseUrl` fica `"/"`, como o guia PO UI pede para o build do RPO (o app não usa o REST do Protheus).

2. Gere o build e o pacote:

   ```powershell
   npm --prefix frontend run build:app
   ```

   O comando roda `ng build` (saída em `frontend/dist/gestao-vtex/`) e `scripts/build-app.mjs`, que cria **`frontend/dist/gestao-vtex.app`**. O pacote é um ZIP com a pasta `gestao-vtex/` na raiz, no mesmo formato dos apps já publicados no Queiroz Master (`entregas-ecommerce.app`, `bolepix.app`, `agenda.app`). O guia PO UI descreve o `index.html` direto na raiz do ZIP; se o Protheus mostrar "Aplicativo não encontrado" ou tela branca, gere o ZIP nesse outro formato com `Compress-Archive -Path frontend\dist\gestao-vtex\* -DestinationPath gestao-vtex.zip` e renomeie para `gestao-vtex.app`.

3. No VS Code (TDS), compile no RPO, como recursos:
   - `frontend/dist/gestao-vtex.app`;
   - `protheus/QUVTXP01.prw` (só chama `FwCallApp("gestao-vtex")`; o nome precisa ser igual ao do `.app`).

   Se preferir manter esses arquivos junto aos demais apps do Queiroz Master (por exemplo em `rotinas/Apps/`), copie-os para lá antes de compilar.

4. No SIGACFG (Ambiente → Cadastros → Menus), inclua um item com o programa `U_QUVTXP01` no módulo desejado e gere o menu.

5. Confira no `appserver.ini` do ambiente os requisitos do guia para abrir apps pelo `FwCallApp`: `App_Environment` em `[General]` e `MultiProtocolPort=1` em `[Drivers]` (AppServer 19.3.0.1 ou superior). Os outros apps PO UI do Queiroz já dependem disso.

6. Na máquina que abre o Protheus, rode o backend (`npm --prefix server start`) com `GESTAOVTEX_ORIGINS` contendo o endereço do Protheus (ex.: `http://servidor:porta`, o mesmo usado para abrir o SmartClient HTML ou WebApp).

7. Abra o menu `U_QUVTXP01`. O indicador da VTEX deve ficar "conectada".

Para publicar uma nova versão das telas, repita os passos 2 e 3 (só o `.app`).

### Dependências do Queiroz Master

Nenhuma operação VTEX depende do Protheus. A única dependência é abrir o app pelo menu: o `.app` compilado no RPO e a função `QUVTXP01` (o `FwCallApp` só pode ser chamado por uma função compilada). Nenhum fonte REST TLPP é necessário.

A consulta anterior da situação de importação no ERP (tabela Z05) foi retirada, porque depende de dados do Protheus. Se ela for necessária, a menor integração é uma rota REST TLPP somente leitura no Protheus que receba uma lista de IDs de pedido e devolva `Z05_NUMPED` e `Z05_SINCRO`, chamada pelo backend com um usuário técnico do Protheus.
