const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
    createListHistoryStore,
    formatDailyReport,
    getMessageReceivedAt,
    isReportCommand,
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
            total: 15.25,
        }), true);
        assert.equal(store.recordList({
            sender: 'sender-b',
            messageId: 'message-2',
            receivedAt: new Date('2026-11-08T02:45:00.000Z'),
            total: 4.75,
        }), true);
        assert.equal(store.recordList({
            sender: 'sender-a',
            messageId: 'message-1',
            receivedAt: reportDate,
            total: 15.25,
        }), false);
        store.recordList({
            sender: 'sender-a',
            messageId: 'message-3',
            receivedAt: new Date('2026-11-08T03:30:00.000Z'),
            total: 100,
        });

        assert.deepEqual(store.getDailySummary(reportDate), {
            count: 2,
            totalCents: 2000,
            total: 20,
        });
    });
});

test('formats daily reports in Brazilian Portuguese', () => {
    const date = new Date('2026-11-08T02:30:00.000Z');

    assert.equal(
        formatDailyReport({ count: 2, total: 20 }, date),
        'Resumo de hoje (07/11/2026)\nListas recebidas: 2\nTotal: R$\u00a020,00',
    );
    assert.equal(
        formatDailyReport({ count: 0, total: 0 }, date),
        'Nenhuma lista foi recebida hoje (07/11/2026).',
    );
});

test('recognizes the report command only from the authorized direct number', () => {
    assert.equal(isReportCommand('  /RELATORIO '), true);
    assert.equal(isReportCommand('/relatorio hoje'), false);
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
