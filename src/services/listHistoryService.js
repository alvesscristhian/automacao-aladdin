const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const TIME_ZONE = 'America/Sao_Paulo';

function getLocalDate(date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

    return `${values.year}-${values.month}-${values.day}`;
}

function createListHistoryStore(
    databasePath = path.resolve('./data/list-history.sqlite3'),
) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });

    const database = new Database(databasePath);
    database.pragma('journal_mode = WAL');
    database.exec(`
        CREATE TABLE IF NOT EXISTS received_lists (
            sender TEXT NOT NULL,
            message_id TEXT NOT NULL,
            received_at TEXT NOT NULL,
            local_date TEXT NOT NULL,
            total_cents INTEGER NOT NULL,
            PRIMARY KEY (sender, message_id)
        )
    `);

    const insertList = database.prepare(`
        INSERT OR IGNORE INTO received_lists (
            sender,
            message_id,
            received_at,
            local_date,
            total_cents
        ) VALUES (
            @sender,
            @messageId,
            @receivedAt,
            @localDate,
            @totalCents
        )
    `);
    const selectDailySummary = database.prepare(`
        SELECT COUNT(*) AS count, COALESCE(SUM(total_cents), 0) AS totalCents
        FROM received_lists
        WHERE local_date = ?
    `);

    return {
        recordList({ sender, messageId, receivedAt, total }) {
            if (!sender || !messageId) {
                throw new Error('O remetente e o ID da mensagem são obrigatórios.');
            }

            const date = receivedAt instanceof Date
                ? receivedAt
                : new Date(receivedAt);
            const amount = Number(total);

            if (Number.isNaN(date.getTime())) {
                throw new Error('A data de recebimento da lista é inválida.');
            }
            if (!Number.isFinite(amount)) {
                throw new Error('O total da lista é inválido.');
            }

            const result = insertList.run({
                sender,
                messageId,
                receivedAt: date.toISOString(),
                localDate: getLocalDate(date),
                totalCents: Math.round(amount * 100),
            });

            return result.changes > 0;
        },

        getDailySummary(date = new Date()) {
            const summary = selectDailySummary.get(getLocalDate(date));
            const totalCents = Number(summary.totalCents);

            return {
                count: Number(summary.count),
                totalCents,
                total: totalCents / 100,
            };
        },

        close() {
            database.close();
        },
    };
}

function getMessageReceivedAt(message) {
    const timestamp = message?.messageTimestamp;
    const seconds = typeof timestamp?.toNumber === 'function'
        ? timestamp.toNumber()
        : Number(timestamp);

    return Number.isFinite(seconds) && seconds > 0
        ? new Date(seconds * 1000)
        : new Date();
}

function isReportCommand(text) {
    return String(text || '').trim().toLowerCase() === '/relatorio';
}

function isReportRequester(message) {
    const remoteJid = String(message?.key?.remoteJid || '').toLowerCase();
    if (!remoteJid || remoteJid.endsWith('@g.us')) return false;

    const allowedNumbers = new Set(['13988408052', '5513988408052']);
    const candidates = [remoteJid, message?.key?.remoteJidAlt];

    return candidates.some((jid) => {
        const number = String(jid || '')
            .split('@')[0]
            .split(':')[0]
            .replace(/\D/g, '');

        return allowedNumbers.has(number);
    });
}

function formatDailyReport(summary, date = new Date()) {
    const formattedDate = new Intl.DateTimeFormat('pt-BR', {
        timeZone: TIME_ZONE,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    }).format(date);

    if (summary.count === 0) {
        return `Nenhuma lista foi recebida hoje (${formattedDate}).`;
    }

    const formattedTotal = new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
    }).format(summary.total);

    return [
        `Resumo de hoje (${formattedDate})`,
        `Listas recebidas: ${summary.count}`,
        `Total: ${formattedTotal}`,
    ].join('\n');
}

module.exports = {
    createListHistoryStore,
    formatDailyReport,
    getMessageReceivedAt,
    isReportCommand,
    isReportRequester,
};
