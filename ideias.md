# Comando resultado e conferência das listas

## Objetivo

Implementar no bot do WhatsApp o comando `resultado`. Ao receber o comando, o
bot deve consultar o resultado mais recente da Loteria Federal na API indicada,
responder com os números sorteados e conferir se alguma aposta salva no SQLite
foi premiada.

Para cada acerto, informar a lista, o número ou terno, a modalidade, a posição
acertada e o valor estimado da premiação.

## API de resultados

O bot consulta o relay privado no Cloud Run, que encaminha a solicitação para
o endpoint GET público da API de resultados da Loteria da Caixa:

```text
https://federal-relay-offxt52mhq-rj.a.run.app/federal
```

A VM autentica no Cloud Run com um token de identidade obtido do servidor de
metadados e precisa ter a permissão `roles/run.invoker`. O relay consulta a API
em `https://api.guidi.dev.br/loteria/federal/ultimo`. Fazer a requisição
somente quando o usuário autorizado enviar `resultado`. Isso consulta o
resultado mais recente disponível na API, sem polling ou notificações
automáticas. Tratar timeouts, indisponibilidade, alteração de payload e
bloqueios como erros.

O JSON da CAIXA inclui, entre outros campos:

- `numero`: número do concurso;
- `dataApuracao`: data do sorteio;
- `listaDezenas`: números sorteados, na ordem das posições/prêmios.

Tratar `listaDezenas` como strings para preservar zeros à esquerda. Validar o
formato e a quantidade dos resultados antes de conferir as apostas. A data
retornada pela API deve ser exibida na resposta: não apresentar um resultado
antigo como se fosse do dia atual.

## Regras de conferência e cotação

### Apostas numéricas

Conferir a modalidade pela terminação do número sorteado na posição apostada:

| Modalidade | Comparação | Cotação |
|---|---:|---:|
| Dezena | Últimos 2 dígitos | Valor apostado por posição × 80 |
| Centena | Últimos 3 dígitos | Valor apostado por posição × 800 |
| Milhar | Últimos 4 dígitos | Valor apostado por posição × 8000 |

Preservar zeros à esquerda e normalizar os números apostados removendo os
asteriscos da notação atual (por exemplo, `221***` representa a centena `221`).

Uma aposta com posição explícita só concorre naquela posição. Por exemplo,
uma centena no 1º prêmio só é conferida com o primeiro número sorteado.

Quando a aposta cobrir um intervalo de posições, como do 1º ao 5º prêmio, o
valor total informado para a aposta deve ser dividido pelo número de posições.
Se o total apostado for R$ 10,00 no intervalo do 1º ao 5º, considerar R$ 2,00
por posição. Cada posição acertada gera uma premiação pela cotação da
modalidade; se a mesma aposta acertar em mais de uma posição, somar uma
premiação por acerto.

Quando nenhuma posição for informada na lista, considerar o 1º prêmio.

### Terno de grupo

Converter os resultados da Federal em grupos de animais usando a regra
tradicional do jogo do bicho. Conferir os três grupos apostados entre os grupos
dos resultados, sem exigir a mesma ordem. Se os três grupos forem encontrados,
calcular a premiação como valor apostado × 150.

Reutilizar uma implementação de conversão de número para grupo, caso já exista;
caso contrário, implementar e testar a tabela de grupos explicitamente. Não
comparar apenas os nomes digitados sem normalização de acentos, espaços e
capitalização.

### Valores

Usar centavos inteiros no SQLite e nos cálculos para evitar erros de ponto
flutuante. Se a divisão de uma aposta por várias posições deixar centavos
sobrando, distribuir o restante deterministicamente pela ordem das posições,
sem alterar o valor total apostado.

As cotações acima são as regras informadas para este bot. Apresentar os valores
como estimativa calculada por essas cotações, não como premiação oficial paga
pela Loteria Federal.

## Persistência das apostas

O SQLite atual (`data/list-history.sqlite3`) registra os dados gerais da lista,
como remetente, mensagem, data, número da lista e total. Ele não salva cada
aposta individual. Ampliar esse banco; não migrar para PostgreSQL nesta
implementação.

Criar uma tabela de apostas vinculada ao registro da lista, por exemplo
`list_bets`, contendo pelo menos:

- remetente e ID da mensagem/lista de origem;
- número da lista;
- modalidade (`dezena`, `centena`, `milhar` ou `terno_grupo`);
- número apostado ou os três grupos;
- posição inicial e final do prêmio;
- valor total apostado em centavos;
- valor por posição em centavos, quando aplicável.

Cada aposta deve permanecer vinculada à lista em que foi recebida, mesmo que o
bot depois some várias listas para gerar um PDF. Não agregar apostas iguais de
listas diferentes no histórico. Gravar o registro da lista e suas apostas em
uma transação, mantendo a idempotência atual por remetente e ID da mensagem.

Atualizar o parser para preservar em cada aposta as posições do prêmio
informadas na mensagem. Se a posição estiver ausente, persistir a regra efetiva
como 1º prêmio. A estrutura atual já calcula o total de apostas em intervalos e
mantém `baseValue` e `prizeCount` para alguns desses casos; usar esses dados ou
equivalente sem mudar o total exibido no PDF ou o comportamento de soma das
listas.

Listas antigas não contêm os detalhes das apostas e não podem ser reconstruídas
retroativamente. Preservar os registros existentes e permitir que o relatório
continue funcionando. Se uma lista não tiver número, manter o campo sem número
em vez de inventar um identificador.

## Fluxo do comando no WhatsApp

1. Reconhecer `resultado` sem diferenciar maiúsculas/minúsculas ou espaços
   externos.
2. Aplicar a política de remetentes autorizados já usada pelo bot; não ampliar
   o acesso aos dados das listas.
3. Consultar o endpoint do último resultado da Federal.
4. Validar os dados e extrair as cinco posições do resultado.
5. Buscar no SQLite as apostas que podem ser conferidas.
6. Calcular todos os acertos e responder ao remetente.

A conferência deve incluir somente listas cuja data local de recebimento em São
Paulo seja igual à data `dataApuracao` do concurso consultado. Não comparar
apostas de dias anteriores com o resultado mais recente. Informar quando houver
listas daquela data sem detalhes de apostas, pois elas não podem ser conferidas.

A resposta deve mostrar o concurso, a data e os resultados da Federal, mesmo
quando não houver apostas premiadas. Para cada acerto, incluir:

```text
Lista: N
Número/aposta: N
Tipo: Centena
Prêmio/posição: 1º
Valor apostado na posição: R$ 3,00
Premiação: (R$ 3,00 × 800) - R$ 2.400,00
```

Mostrar nos cinco resultados somente os quatro últimos dígitos de cada número
da Federal, sem grupo/animal. Ao final, exibir a soma das premiações no formato
`Valor total das premiações: R$ 2.400,00`; remover o texto genérico de aviso de
estimativa.

Para terno de grupo, mostrar o trio apostado e os grupos/resultados que
confirmaram o acerto. Se não houver acertos, informar isso claramente após
mostrar os resultados. Não enviar resposta de sucesso com dados incompletos
quando a API falhar ou retornar JSON inválido; registrar o erro e avisar que não
foi possível consultar o resultado.

## Compatibilidade e testes

- Manter `relatorio`, `apagar`, o fluxo de soma de listas e a geração de PDF
  funcionando.
- Fazer migração aditiva do SQLite existente; não apagar nem recriar o
  histórico.
- Testar consulta e validação da resposta da API com fixture, sem depender de
  rede nos testes unitários.
- Testar correspondência de dezena, centena e milhar, preservação de zeros,
  posição única, intervalo de posições, aposta sem posição (1º prêmio),
  múltiplos acertos, terno em qualquer ordem, ausência de acertos e falhas da
  API.
- Testar que apostas de listas diferentes continuam associadas aos respectivos
  números de lista e que mensagens duplicadas não duplicam os registros.
- Executar a suíte existente e adicionar testes para parser, persistência,
  cálculo e comando WhatsApp.

## Referências do projeto

- Parser das listas: `src/services/parserService.js`
- Histórico SQLite: `src/services/listHistoryService.js`
- Integração WhatsApp e comandos: `src/services/whatsappService.js`
- Soma das listas: `src/services/listMergeService.js`
- Testes: `test/parserService.test.js` e `test/listHistoryService.test.js`
