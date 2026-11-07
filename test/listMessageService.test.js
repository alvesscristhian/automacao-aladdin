const test = require('node:test');
const assert = require('node:assert/strict');
const parseListMessage = require('../src/services/listMessageService');
const calculateTotal = require('../src/services/totalService');
const { mergeParsedLists } = require('../src/services/listMergeService');

test('parses each numbered list from a concatenated WhatsApp message', () => {
    const lists = parseListMessage(`Lista número 01

Centena
304*** 3,00 reais

Lista número 02

Centena
305*** 4,50 reais`);

    assert.equal(lists.length, 2);
    assert.deepEqual(lists.map(({ lista }) => lista), [1, 2]);
    assert.deepEqual(lists.map(calculateTotal), [3, 4.5]);

    const combined = lists.reduce(
        (accumulated, list) => mergeParsedLists(accumulated, list),
        null,
    );
    assert.equal(combined.total, 7.5);
});

test('keeps existing parser behavior for a single list message', () => {
    const lists = parseListMessage(`Lista número 03

Dezena
13*** 10,00 reais`);

    assert.equal(lists.length, 1);
    assert.equal(lists[0].lista, 3);
    assert.equal(calculateTotal(lists[0]), 10);
});

test('preserves separate totals for 38 concatenated numbered lists', () => {
    const message = Array.from({ length: 38 }, (_, index) => {
        const number = String(index + 1).padStart(2, '0');
        const value = index + 1;

        return `Lista número ${number}\n\nCentena\n304*** ${value},00 reais`;
    }).join('\n\n');
    const lists = parseListMessage(message);

    assert.equal(lists.length, 38);
    assert.deepEqual(lists.map(({ lista }) => lista), Array.from(
        { length: 38 },
        (_, index) => index + 1,
    ));
    assert.deepEqual(lists.map(calculateTotal), Array.from(
        { length: 38 },
        (_, index) => index + 1,
    ));
});
