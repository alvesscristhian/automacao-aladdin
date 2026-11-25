const test = require('node:test');
const assert = require('node:assert/strict');
const parseMessage = require('../src/services/parserService');
const calculateTotal = require('../src/services/totalService');

test('multiplica o valor unitário pela quantidade de prêmios de 1º ao 5º', () => {
    const parsed = parseMessage(`Lista número 05

Centena do 1° ao 5° prêmio, 2,00 reais em cada.

642***
643***
546***

Total da lista 30,00 reais. Nippon.`);

    assert.equal(parsed.lista, 5);
    assert.deepEqual(
        parsed.centena.map(({ number, value, baseValue, prizeCount }) => ({
            number,
            value,
            baseValue,
            prizeCount,
        })),
        [
            { number: '642***', value: 10, baseValue: 2, prizeCount: 5 },
            { number: '643***', value: 10, baseValue: 2, prizeCount: 5 },
            { number: '546***', value: 10, baseValue: 2, prizeCount: 5 },
        ],
    );
    assert.equal(calculateTotal(parsed), 30);
});

test('multiplica pelo número de prêmios entre o 2º e o 5º', () => {
    const parsed = parseMessage(`Lista 06
Centena do 2º ao 5º prêmio, 2,50 reais para cada
123***`);

    assert.equal(parsed.centena[0].value, 10);
    assert.equal(parsed.centena[0].baseValue, 2.5);
    assert.equal(parsed.centena[0].prizeCount, 4);
});

test('mantém o processamento de valores informados em cada número', () => {
    const parsed = parseMessage(`Lista número 07
Centena
304*** 3,00 reais
305*** 4,50 reais`);

    assert.equal(parsed.lista, 7);
    assert.deepEqual(
        parsed.centena.map(({ value }) => value),
        [3, 4.5],
    );
    assert.equal(calculateTotal(parsed), 7.5);
});

test('preserves explicit prize positions and ranges on each bet', () => {
    const parsed = parseMessage(`Lista número 08

Centena no 1° prêmio
221*** 3,00 reais

Dezena do 2° ao 5° prêmio, 10,00 reais em cada
21***`);

    assert.deepEqual(parsed.centena[0], {
        number: '221***',
        value: 3,
        prizeStart: 1,
        prizeEnd: 1,
    });
    assert.deepEqual(parsed.dezena[0], {
        number: '21***',
        value: 40,
        baseValue: 10,
        prizeCount: 4,
        prizeStart: 2,
        prizeEnd: 5,
    });
});

test('does not carry a prize range from one modality section into the next', () => {
    const parsed = parseMessage(`Lista número 09

Centena do 2° ao 5° prêmio
221*** 3,00 reais

Dezena
21*** 2,00 reais`);

    assert.equal(parsed.centena[0].prizeStart, 2);
    assert.equal(parsed.centena[0].prizeEnd, 5);
    assert.equal(parsed.dezena[0].prizeStart, undefined);
    assert.equal(parsed.dezena[0].prizeEnd, undefined);
});

test('calcula todas as modalidades da lista 02 com prêmios do 2º ao 5º', () => {
    const parsed = parseMessage(`Lista número 02

Milhar no 1° prêmio
1285*** 4,00 reais
7943*** 4,00 reais
0495*** 4,00 reais
1321*** 4,00 reais
3642*** 4,00 reais

2° ao 5° prêmio, 2,00 reais em cada.
1285***
7943***
0495***
1321***
3642***

Centena no 1° prêmio
285*** 4,00 reais
943*** 4,00 reais
495*** 4,00 reais
321*** 4,00 reais
642*** 4,00 reais

2° ao 5° prêmio 4,00 reais em cada.
285***
943***
495***
321***
642***

Dezena do 1° ao 5° prêmio 4,00 reais em cada.
85***
43***
95***
21***
42***

Total 260,00 reais`);

    assert.equal(parsed.lista, 2);
    assert.equal(parsed.milhar.length, 10);
    assert.equal(parsed.centena.length, 10);
    assert.equal(parsed.dezena.length, 5);

    assert.equal(parsed.milhar.filter(({ number }) => number === '1285***').length, 2);
    assert.equal(parsed.milhar.find(({ prizeStart, prizeEnd }) => prizeStart === 2 && prizeEnd === 5).value, 8);
    assert.equal(parsed.centena.find(({ prizeStart, prizeEnd }) => prizeStart === 2 && prizeEnd === 5).value, 16);
    assert.deepEqual(parsed.dezena.map(({ prizeStart, prizeEnd, value }) => ({ prizeStart, prizeEnd, value })), [
        { prizeStart: 1, prizeEnd: 5, value: 20 },
        { prizeStart: 1, prizeEnd: 5, value: 20 },
        { prizeStart: 1, prizeEnd: 5, value: 20 },
        { prizeStart: 1, prizeEnd: 5, value: 20 },
        { prizeStart: 1, prizeEnd: 5, value: 20 },
    ]);
    assert.equal(calculateTotal(parsed), 260);
});
