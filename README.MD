# Automação Aladdin

## Visão Geral

Este projeto recebe uma lista enviada por WhatsApp, processa as linhas, gera um PDF e envia o arquivo de volta ao remetente.

O fluxo é:

```text
Mensagem do WhatsApp
↓
processList()
↓
parseMessage()
↓
sortNumbers()
↓
calculateTotal()
↓
generatePDF()
↓
enviar PDF de volta pelo WhatsApp
```

## Estrutura principal

- `src/controllers/listController.js` — orquestra o processamento da lista
- `src/services/parserService.js` — converte o texto em objetos
- `src/services/sortService.js` — ordena números
- `src/services/totalService.js` — calcula total
- `src/services/pdfService.js` — gera o PDF
- `src/services/whatsappService.js` — integra com `@whiskeysockets/baileys`

## Requisitos

- Node.js compatível com a versão usada no projeto
- Dependências instaladas com `npm install`

## Como rodar

1. Instale as dependências:

```bash
npm install
```

2. Inicie o bot:

```bash
npm start
```

3. Na primeira conexão, copie o código de pareamento mostrado no terminal. No celular,
   abra WhatsApp > Aparelhos conectados > Conectar usando número de telefone e informe
   o código. O telefone configurado no serviço deve incluir DDI e conter apenas números.

> Após a primeira autenticação bem-sucedida, o estado fica salvo em `auth_info` e você não precisará parear novamente.

## Mensagem de teste

Envie para o número conectado uma mensagem no formato:

```text
Lista número 01

Centena
304*** 3,00 reais
305*** 4,50 reais

Milhar
7945*** 10,00 reais
6919*** 10,00 reais
```

Também são aceitas listas de terno de grupo:

```text
Lista número 04

TERNO DE GRUPO
100,00 reais *** Camelo/Macaco/Vaca
10,00 reais *** Coelho/Macaco/Pavão
```

Cada linha deve conter um valor, três animais separados por `/` e pode terminar com ponto.

Quando a mensagem informar um intervalo de prêmios e um valor "em cada" ou
"para cada", o sistema multiplica o valor pela quantidade de prêmios do
intervalo. Por exemplo, "do 1º ao 5º prêmio, 2,00 reais em cada" corresponde a
R$ 10,00 por número; "do 2º ao 5º prêmio" corresponde a quatro vezes o valor
informado. O PDF mostra o cálculo por número.

Depois de receber uma lista, o bot pergunta se deseja somar outra. Responda
"sim" e envie a próxima lista; o bot continuará perguntando após cada soma.
Responda "não" para gerar e receber o PDF com todas as listas acumuladas. O
cabeçalho identifica as listas somadas, por exemplo: `Lista número 11/5/8`.

O número autorizado `+55 13 98840-8052` também pode enviar `relatorio` para
receber uma mensagem e um PDF com o total de cada número de lista e o total
geral das listas recebidas no dia, no fuso de São Paulo. Cada lista enviada é
contabilizada uma vez, mesmo quando várias são somadas antes da geração do PDF.
O histórico fica salvo localmente em `data/list-history.sqlite3`.
O comando também aceita a forma acentuada `relatório`. Ao receber `oi`, `olá`,
`bom dia`, `boa tarde` ou `boa noite`, o bot responde com os comandos disponíveis.
Se várias listas numeradas forem concatenadas em uma única mensagem, cada
cabeçalho `Lista NN` é contabilizado separadamente no relatório, embora o PDF
de apostas continue reunindo os dados em um só arquivo. Mensagens antigas sem
número de lista salvo não podem ser divididas retroativamente.

Esse mesmo número autorizado pode enviar `resultado` para consultar o último
resultado publicado da Loteria Federal. O bot consulta um relay privado no
Cloud Run, que busca o resultado na
[API de resultados da Loteria da Caixa](https://api.guidi.dev.br/loteria/federal/ultimo).
A VM precisa ter uma conta de serviço com permissão `roles/run.invoker` no
relay. A consulta é feita quando o comando é solicitado; ela não monitora nem
notifica automaticamente a publicação de um novo sorteio. O bot mostra o
concurso, a data e os cinco números sorteados, e confere as apostas salvas:
dezena × 80, centena × 800, milhar × 8000 e terno de grupo × 150. Apostas com
posição indicada são conferidas naquela posição; sem posição, no 1º prêmio.
Para intervalos de prêmios, o valor apostado é dividido entre as posições e
cada acerto é calculado separadamente. Os valores enviados pelo comando são
estimativas conforme essas cotações. A conferência considera somente listas
recebidas na data de apuração do resultado; listas sem detalhes de apostas são
indicadas como não conferidas.

Além do total da lista, o SQLite armazena cada aposta, sua modalidade, número ou
grupos, valor e posição ou intervalo de prêmios. O detalhe das apostas só fica
disponível para listas recebidas após essa atualização; os registros antigos
continuam no relatório de totais, mas não podem ser conferidos retroativamente.

Para apagar todo o histórico, esse mesmo número pode enviar `apagar` e depois
`confirmar-apagar` em até cinco minutos. Envie `cancelar-apagar` para desistir.
O bot informa quantos registros foram removidos.
As confirmações de lista recebida e o envio do PDF também mostram os comandos
`relatorio`, `resultado` e `apagar`. Ao iniciar `apagar`, o bot informa como confirmar ou
cancelar a exclusão.

## O que acontece depois

- o bot lê a mensagem recebida via WhatsApp
- processa o texto usando `processList()` e gera os dados estruturados
- calcula o valor total
- gera o PDF em `pdf/lista-01.pdf`
- envia o PDF de volta como documento pelo WhatsApp
- inclui no caption o valor total calculado

## Testar geração de PDF

Execute `npm run dev` para gerar um PDF de exemplo sem iniciar o WhatsApp.
Para testar outra mensagem, salve-a em um arquivo de texto e execute
`npm run dev -- caminho/para/lista.txt`, ou passe o conteúdo pela entrada padrão
com `npm run dev < caminho/para/lista.txt`.

## Logs úteis

- o bot mostra apenas logs próprios para manter a saída limpa
- sincronização de histórico antigo é ignorada
- a pasta `auth_info` guarda o estado de login
- em logout, `auth_info` é removida automaticamente para forçar um novo pareamento
- após falhas de conexão, o bot aguarda progressivamente antes de tentar novamente
- mantenha apenas uma instância do bot rodando para evitar conflitos de conexão

O bot usa logs próprios para manter a saída limpa e informativa:

- `[Aladdin WhatsApp] CÓDIGO DE PAREAMENTO: ...`
- `[Aladdin WhatsApp] Aguardando a inserção do código de pareamento no aplicativo...`
- `[Aladdin WhatsApp] Conectando ao WhatsApp...`
- `[Aladdin WhatsApp] WhatsApp conectado com sucesso.`
- `[Aladdin WhatsApp] PDF enviado para <jid> | Total: R$ XX.XX`

## Observações

- A pasta `auth_info` contém o estado de autenticação do WhatsApp.
- Em caso de logout, o diretório é removido automaticamente para forçar um novo login.
- O projeto foi configurado para não sincronizar histórico antigo.

## Teste manual sem WhatsApp

Se precisar testar apenas o parser e o PDF, chame `processList(message)` diretamente em `main.js` com uma string de exemplo.

Assim sabemos em qual array salvar os números.

---

## Pegando os números

Entrada:

```text
304*** 3,00 reais
```

A Regex:

```javascript
const regex = /(\d+\*+)\s+([\d,.]+)/;
```

separa:

```text
304***

↓

3,00
```

Resultado:

```javascript
{
    number: "304***",
    value: 3
}
```

que é salvo no array correspondente.

---

# 2 - sortService.js

Suponha que recebemos:

```javascript
[
    {
        number: "306***"
    },
    {
        number: "304***"
    }
]
```

Queremos ordenar em ordem crescente:

```javascript
[
    {
        number: "304***"
    },
    {
        number: "305***"
    },
    {
        number: "306***"
    }
]
```

### Removendo os asteriscos

```javascript
replace(/\*/g, '')
```

Transforma:

```text
304***
```

em:

```text
304
```

### Convertendo para número

```javascript
parseInt()
```

Transforma:

```javascript
"304"
```

em:

```javascript
304
```

Agora conseguimos utilizar:

```javascript
sort()
```

para ordenar normalmente.

---

# 3 - totalService.js

Temos os seguintes valores:

```text
Centena:

3
3
3

Milhar:

10
10
```

Precisamos somar tudo.

### Utilizando reduce()

```javascript
array.reduce()
```

Na prática é semelhante a:

```javascript
let total = 0;

for (item of array) {
    total += item.value;
}
```

Resultado:

```text
29
```

---

# 4 - pdfService.js

O pdfService possui apenas uma responsabilidade: gerar PDFs.

Ele recebe:

```javascript
{
    lista: 5,

    centena: [...],

    milhar: [...],

    ternoGrupo: [...],

    total: 29
}
```

E gera algo semelhante a:

```text
Lista número 05

CENTENA

304*** - R$ 3,00
305*** - R$ 3,00
306*** - R$ 3,00

MILHAR

6919*** - R$ 10,00
7945*** - R$ 10,00

----------------------

TOTAL

R$ 29,00
```

Observe que ele NÃO sabe:

- Ordenar números;
- Fazer contas;
- Ler mensagens do WhatsApp.

Ele apenas gera PDFs.

Essa separação de responsabilidades é extremamente importante.

---

# 5 - listController.js

O listController é o cérebro da aplicação.

```javascript
processList()
```

Ele funciona como um gerente.

Ele não realiza nenhuma tarefa específica, apenas coordena o fluxo da aplicação:

```javascript
Parser, faça seu trabalho.

↓

Sort, faça seu trabalho.

↓

Total, faça seu trabalho.

↓

PDF, faça seu trabalho.
```

Exemplo:

```javascript
async function processList(message) {
    ...
}
```

Ele é responsável apenas por orquestrar as outras funções.

---

# Por que essa arquitetura é interessante?

Imagine que amanhã as mensagens sejam recebidas pelo Telegram ao invés do WhatsApp.

O que muda?

```javascript
const message = telegram.message;
```

Todo o restante do sistema permanece exatamente igual.

---

Outro exemplo:

O cliente quer gerar uma planilha Excel ao invés de um PDF.

Basta substituir:

```javascript
generatePDF();
```

por:

```javascript
generateExcel();
```

Todo o restante continua funcionando normalmente.

---

# Conceito mais importante do projeto

Sempre pense em responsabilidades bem definidas.

| Arquivo | Responsabilidade |
|--------|--------|
| parserService | Ler e organizar a mensagem recebida |
| sortService | Ordenar os números |
| totalService | Calcular o valor total |
| pdfService | Gerar o PDF |
| listController | Controlar o fluxo da aplicação |
| whatsappService (futuro) | Receber e enviar mensagens do WhatsApp |
| main.js | Ponto de entrada do sistema |

---

# Conclusão

Essa separação é exatamente a mesma abordagem utilizada em projetos profissionais.

As principais vantagens são:

- Código mais organizado;
- Fácil manutenção;
- Fácil implementação de novas funcionalidades;
- Componentes independentes;
- Maior facilidade para testes;
- Facilidade para trocar tecnologias no futuro.

A regra é simples:

> Cada arquivo deve fazer apenas uma coisa, e fazê-la bem.

Isso torna o projeto muito mais escalável e fácil de evoluir no futuro.