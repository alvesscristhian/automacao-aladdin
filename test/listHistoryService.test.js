const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const {
    createListHistoryStore,
    formatDailyReport,
    getMessageReceivedAt,
    isAuthorizedCommandSender,
    isCancelClearHistoryCommand,
    isClearHistoryCommand,
    isConfirmClearHistoryCommand,
    isGreeting,
    isReportCommand,
    isResultCommand,
    isReportRequester,
} = require('../src/services/listHistoryService');

function withStore(callback) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aladdin-history-'));
    const store = createListHistoryStore(path.join(directory, 'history.sqlite3'));

    try {
        callback(store);
    } finally {
        store.close();
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

test('sums each received list once for the current São Paulo date', () => {
    withStore((store) => {
        const reportDate = new Date('2026-11-08T02:30:00.000Z');

        assert.equal(store.recordList({
            sender: 'sender-a',
            messageId: 'message-1',
            receivedAt: reportDate,
            listNumber: 1,
            total: 15.25,
        }), true);
        assert.equal(store.recordList({
            sender: 'sender-b',
            messageId: 'message-2',
            receivedAt: new Date('2026-11-08T02:45:00.000Z'),
            listNumber: 2,
            total: 4.75,
        }), true);
        assert.equal(store.recordList({
            sender: 'sender-a',
            messageId: 'message-1',
            receivedAt: reportDate,
            listNumber: 1,
            total: 15.25,
        }), false);
        store.recordList({
            sender: 'sender-a',
            messageId: 'message-3',
            receivedAt: new Date('2026-11-08T03:30:00.000Z'),
            listNumber: 3,
            total: 100,
        });

        assert.deepEqual(store.getDailySummary(reportDate), {
            count: 2,
            lists: [
                { listNumber: '01', count: 1, totalCents: 1525, total: 15.25 },
                { listNumber: '02', count: 1, totalCents: 475, total: 4.75 },
            ],
            totalCents: 2000,
            total: 20,
        });
    });
});

test('formats daily reports in Brazilian Portuguese', () => {
    const date = new Date('2026-11-08T02:30:00.000Z');

    assert.equal(
        formatDailyReport({
            count: 2,
            lists: [
                { listNumber: '01', total: 20 },
                { listNumber: '02', total: 10.5 },
            ],
            total: 30.5,
        }, date),
        '🍀Relatório Cleiton Baixada🍀\n' +
        'Federal 👉 07/11/2026\n\n' +
        '✅ 💰 Total da Lista 01:\n20,00 reais\n\n' +
        '✅ 💰 Total da Lista 02:\n10,50 reais\n\n' +
        '👉💰 Total geral: 30,50 reais',
    );
    assert.equal(
        formatDailyReport({ count: 0, lists: [], total: 0 }, date),
        '🍀Relatório Cleiton Baixada🍀\n' +
        'Federal 👉 07/11/2026\n\n' +
        '👉💰 Total geral: 0,00 reais',
    );
});

test('aggregates repeated entries for the same list number', () => {
    withStore((store) => {
        const date = new Date('2026-11-08T02:30:00.000Z');
        store.recordList({
            sender: 'sender-a',
            messageId: 'message-1',
            receivedAt: date,
            listNumber: 1,
            total: 10,
        });
        store.recordList({
            sender: 'sender-a',
            messageId: 'message-2',
            receivedAt: date,
            listNumber: 1,
            total: 12.5,
        });

        assert.deepEqual(store.getDailySummary(date).lists, [
            { listNumber: '01', count: 2, totalCents: 2250, total: 22.5 },
        ]);
    });
});

test('adds list-number support to an existing history database', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aladdin-legacy-'));
    const databasePath = path.join(directory, 'history.sqlite3');
    const legacyDatabase = new Database(databasePath);
    legacyDatabase.exec(`
        CREATE TABLE received_lists (
            sender TEXT NOT NULL,
            message_id TEXT NOT NULL,
            received_at TEXT NOT NULL,
            local_date TEXT NOT NULL,
            total_cents INTEGER NOT NULL,
            PRIMARY KEY (sender, message_id)
        );
        INSERT INTO received_lists VALUES (
            'sender-a', 'message-1', '2026-11-08T02:30:00.000Z',
            '2026-11-07', 1250
        );
    `);
    legacyDatabase.close();

    const store = createListHistoryStore(databasePath);
    try {
        assert.deepEqual(store.getDailySummary(new Date('2026-11-08T02:30:00.000Z')), {
            count: 1,
            lists: [
                { listNumber: null, count: 1, totalCents: 1250, total: 12.5 },
            ],
            totalCents: 1250,
            total: 12.5,
        });
    } finally {
        store.close();
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('clears all saved list history when requested', () => {
    withStore((store) => {
        const date = new Date('2026-11-08T02:30:00.000Z');
        store.recordList({
            sender: 'sender-a',
            messageId: 'message-1',
            receivedAt: date,
            listNumber: 1,
            total: 15,
            bets: [{
                modality: 'centena',
                number: '221***',
                prizeStart: 1,
                prizeEnd: 1,
                value: 3,
            }],
        });

        assert.equal(store.clearHistory(), 1);
        assert.equal(store.getBetCount(), 0);
        assert.deepEqual(store.getDailySummary(date), {
            count: 0,
            lists: [],
            totalCents: 0,
            total: 0,
        });
        assert.equal(store.clearHistory(), 0);
    });
});

test('recognizes the report command only from the authorized direct number', () => {
    assert.equal(isReportCommand('  /RELATORIO '), true);
    assert.equal(isReportCommand(' relatorio '), true);
    assert.equal(isReportCommand('/relatório'), true);
    assert.equal(isReportCommand('/relatorio hoje'), false);
    assert.equal(isResultCommand(' resultado '), true);
    assert.equal(isResultCommand(' /RESULTADO '), true);
    assert.equal(isResultCommand('/resultado hoje'), false);
    assert.equal(isReportRequester({
        key: { remoteJid: '5513988408052@s.whatsapp.net' },
    }), true);
    assert.equal(isReportRequester({
        key: {
            remoteJid: '12345@lid',
            remoteJidAlt: '5513988408052@s.whatsapp.net',
        },
    }), true);
    assert.equal(isReportRequester({
        key: {
            remoteJid: '12345-123@g.us',
            participantAlt: '5513988408052@s.whatsapp.net',
        },
    }), false);
    assert.equal(isReportRequester({
        key: { remoteJid: '5513999999999@s.whatsapp.net' },
    }), false);
});

test('stores bets atomically with their list and ignores duplicate messages', () => {
    withStore((store) => {
        const receivedAt = new Date('2026-11-08T02:30:00.000Z');
        const bets = [
            {
                modality: 'centena',
                number: '221***',
                value: 3,
            },
            {
                modality: 'dezena',
                number: '21***',
                prizeStart: 2,
                prizeEnd: 5,
                value: 10,
            },
            {
                modality: 'terno_grupo',
                groups: ['Camelo', 'Macaco', 'Vaca'],
                value: 100,
            },
        ];

        assert.equal(store.recordList({
            sender: 'sender-a',
            messageId: 'message-1',
            receivedAt,
            listNumber: 1,
            total: 113,
            bets,
        }), true);
        assert.equal(store.getBetCount(), 3);
        assert.deepEqual(
            store.getBets().map(({ listNumber, modality, number, groups, prizeStart, prizeEnd, stakeCents }) => ({
                listNumber,
                modality,
                number,
                groups,
                prizeStart,
                prizeEnd,
                stakeCents,
            })),
            [
                {
                    listNumber: '01',
                    modality: 'centena',
                    number: '221',
                    groups: null,
                    prizeStart: 1,
                    prizeEnd: 1,
                    stakeCents: 300,
                },
                {
                    listNumber: '01',
                    modality: 'dezena',
                    number: '21',
                    groups: null,
                    prizeStart: 2,
                    prizeEnd: 5,
                    stakeCents: 1000,
                },
                {
                    listNumber: '01',
                    modality: 'terno_grupo',
                    number: null,
                    groups: ['Camelo', 'Macaco', 'Vaca'],
                    prizeStart: null,
                    prizeEnd: null,
                    stakeCents: 10000,
                },
            ],
        );
        assert.equal(store.recordList({
            sender: 'sender-a',
            messageId: 'message-1',
            receivedAt,
            listNumber: 1,
            total: 113,
            bets,
        }), false);
        assert.equal(store.getBetCount(), 3);

        assert.throws(() => store.recordList({
            sender: 'sender-a',
            messageId: 'message-2',
            receivedAt,
            listNumber: 2,
            total: 3,
            bets: [{
                modality: 'centena',
                number: '123***',
                prizeStart: 0,
                prizeEnd: 1,
                value: 3,
            }],
        }), /posição do prêmio/i);
        assert.equal(store.getDailySummary(receivedAt).count, 1);
        assert.equal(store.getBetCount(), 3);
    });
});

test('includes bets from the Federal draw date and the previous local date', () => {
    withStore((store) => {
        store.recordList({
            sender: 'sender-a',
            messageId: 'same-day',
            receivedAt: new Date('2026-11-08T02:30:00.000Z'),
            listNumber: 1,
            total: 3,
            bets: [{
                modality: 'centena',
                number: '221***',
                value: 3,
            }],
        });
        store.recordList({
            sender: 'sender-a',
            messageId: 'same-day-without-details',
            receivedAt: new Date('2026-11-08T02:35:00.000Z'),
            listNumber: 2,
            total: 10,
        });
        store.recordList({
            sender: 'sender-a',
            messageId: 'previous-day',
            receivedAt: new Date('2026-11-07T02:00:00.000Z'),
            listNumber: 3,
            total: 5,
            bets: [{
                modality: 'dezena',
                number: '21***',
                value: 5,
            }],
        });
        store.recordList({
            sender: 'sender-a',
            messageId: 'two-days-before',
            receivedAt: new Date('2026-11-06T02:00:00.000Z'),
            listNumber: 4,
            total: 7,
            bets: [{
                modality: 'dezena',
                number: '42***',
                value: 7,
            }],
        });

        assert.deepEqual(
            store.getBets('2026-11-07').map(({ listNumber }) => listNumber),
            ['01', '03'],
        );
        assert.equal(store.getUncheckableListCount('2026-11-07'), 1);
        assert.deepEqual(
            store.getBets('2026-11-06').map(({ listNumber }) => listNumber),
            ['03', '04'],
        );
        assert.equal(store.getUncheckableListCount('2026-11-06'), 0);
    });
});

test('recognizes greetings with and without accents', () => {
    assert.equal(isGreeting('oi'), true);
    assert.equal(isGreeting('Olá!'), true);
    assert.equal(isGreeting('ola?'), true);
    assert.equal(isGreeting('bom dia'), true);
    assert.equal(isGreeting('oi, tudo bem?'), false);
});

test('recognizes clear-history commands only for the authorized direct number', () => {
    assert.equal(isClearHistoryCommand(' /APAGAR '), true);
    assert.equal(isClearHistoryCommand(' apagar '), true);
    assert.equal(isConfirmClearHistoryCommand('/confirmar-apagar'), true);
    assert.equal(isConfirmClearHistoryCommand('confirmar-apagar'), true);
    assert.equal(isCancelClearHistoryCommand('/cancelar-apagar'), true);
    assert.equal(isCancelClearHistoryCommand('cancelar-apagar'), true);
    assert.equal(isClearHistoryCommand('/apagar hoje'), false);
    assert.equal(isAuthorizedCommandSender({
        key: { remoteJid: '5513988408052@s.whatsapp.net' },
    }), true);
    assert.equal(isAuthorizedCommandSender({
        key: { remoteJid: '5513999999999@s.whatsapp.net' },
    }), false);
    assert.equal(isAuthorizedCommandSender({
        key: { remoteJid: '5513988408052-123@g.us' },
    }), false);
});

test('uses the WhatsApp message timestamp when available', () => {
    assert.equal(
        getMessageReceivedAt({ messageTimestamp: 1794105000 }).toISOString(),
        '2026-11-08T02:30:00.000Z',
    );
    assert.equal(
        getMessageReceivedAt({ messageTimestamp: { toNumber: () => 1794105000 } })
            .toISOString(),
        '2026-11-08T02:30:00.000Z',
    );
});
