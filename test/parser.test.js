const test = require('node:test');
const assert = require('node:assert/strict');

const parseMessage = require('../src/services/parserService');
const calculateTotal = require('../src/services/totalService');
const { mergeParsedLists } = require('../src/services/listMergeService');

test('parses terno de grupo entries and includes them in total', () => {
    const parsed = parseMessage(`LISTA NÚMERO 04

TERNO DE GRUPO

100,00 reais *** Camelo/Macaco/Vaca.
10,00 reais *** Coelho/Macaco/Pavão
30,00 reais *** Leão/Coelho/Carneiro

Valor total 140,00 reais`);

    assert.equal(parsed.lista, 4);
    assert.deepEqual(parsed.ternoGrupo, [
        { group: 'Camelo/Macaco/Vaca', value: 100 },
        { group: 'Coelho/Macaco/Pavão', value: 10 },
        { group: 'Leão/Coelho/Carneiro', value: 30 },
    ]);
    assert.equal(calculateTotal(parsed), 140);
});

test('keeps existing centena and milhar parsing', () => {
    const parsed = parseMessage(`Lista número 01

Centena
304*** 3,00 reais

Milhar
7945*** 10,00 reais`);

    assert.deepEqual(parsed.centena, [{ number: '304***', value: 3 }]);
    assert.deepEqual(parsed.milhar, [{ number: '7945***', value: 10 }]);
    assert.deepEqual(parsed.ternoGrupo, []);
    assert.equal(calculateTotal(parsed), 13);
});

test('parses first-prize entries and prize ranges across centena and dezena', () => {
    const parsed = parseMessage(`Lista número 08

Milhar no 1° prêmio
1221*** 3,00 reais
2536*** 3,00 reais
3743*** 3,00 reais
5268*** 3,00 reais
8577*** 3,00 reais

Centena no 1° prêmio
221*** 3,00 reais
536*** 3,00 reais
743*** 3,00 reais
268*** 3,00 reais
577*** 3,00 reais

2° ao 5° prêmio 3,00 reais em cada.
221***
536***
743***
268***
577***

Dezena do 2° ao 5° prêmio 3,00 reais em cada.
21***
36***
43***
68***
77***`);

    assert.equal(parsed.milhar.reduce((sum, item) => sum + item.value, 0), 15);
    assert.equal(
        parsed.centena.reduce((sum, item) => sum + item.value, 0),
        75,
    );
    assert.deepEqual(
        parsed.dezena.map(({ value }) => value),
        [12, 12, 12, 12, 12],
    );
    assert.equal(calculateTotal(parsed), 150);
});

test('parses multiline terno de grupo entries', () => {
    const parsed = parseMessage(`Lista número 05

Terno de grupo

100,00 reais ***
Macaco/Jacaré/Vaca

100,00 reais ***
Vaca/Cachorro/Cavalo

Total da lista número 05.

200,00 reais`);

    assert.equal(parsed.lista, 5);
    assert.deepEqual(parsed.ternoGrupo, [
        { group: 'Macaco/Jacaré/Vaca', value: 100 },
        { group: 'Vaca/Cachorro/Cavalo', value: 100 },
    ]);
    assert.equal(calculateTotal(parsed), 200);
});

test('merges repeated numbers from different lists into one item with total value', () => {
    const first = parseMessage(`Lista número 01

Dezena
13*** 15,00 reais`);

    const second = parseMessage(`Lista número 02

Dezena
13*** 85,00 reais`);

    const merged = mergeParsedLists(first, second);

    assert.deepEqual(merged.dezena, [{ number: '13***', value: 100 }]);
    assert.equal(merged.total, 100);
});

test('keeps all merged list numbers in their original order', () => {
    const lists = [11, 5, 8].map((number) =>
        parseMessage(`Lista número ${number}

Dezena
13*** 1,00 reais`),
    );

    const merged = lists.reduce(
        (accumulated, list) => mergeParsedLists(accumulated, list),
    );

    assert.deepEqual(merged.listas, [11, 5, 8]);
    assert.equal(merged.lista, 11);
});

test('merges numbers from more than two lists into one accumulated total', () => {
    const lists = [15, 85, 25, 5].map((value, index) =>
        parseMessage(`Lista número 0${index + 1}

Dezena
13*** ${value},00 reais`),
    );

    const merged = lists.reduce(
        (accumulated, list) => mergeParsedLists(accumulated, list),
    );

    assert.deepEqual(merged.dezena, [{ number: '13***', value: 130 }]);
    assert.equal(merged.total, 130);
});

test('merges repeated ternos and avoids duplicated group names in the same PDF', () => {
    const first = parseMessage(`Lista número 03

Terno de grupo

100,00 reais ***
Camelo/Macaco/Vaca`);

    const second = parseMessage(`Lista número 04

Terno de grupo

100,00 reais ***
Camelo/Macaco/Vaca`);

    const merged = mergeParsedLists(first, second);

    assert.deepEqual(merged.ternoGrupo, [{ group: 'Camelo/Macaco/Vaca', value: 200 }]);
    assert.equal(merged.total, 200);
});

test('preserves first-prize and 2nd–5th-prize entries when merging the same number', () => {
    const parsed = parseMessage(`Lista número 02

Milhar no 1° prêmio
1285*** 4,00 reais

2° ao 5° prêmio, 2,00 reais em cada.
1285***`);

    const merged = mergeParsedLists(parsed, parsed);

    assert.deepEqual(merged.milhar, [
        { number: '1285***', value: 8, prizeStart: 1, prizeEnd: 1 },
        { number: '1285***', value: 16, baseValue: 2, prizeCount: 4, prizeStart: 2, prizeEnd: 5 },
    ]);
    assert.equal(merged.total, 24);
});