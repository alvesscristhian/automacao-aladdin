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
