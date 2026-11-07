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

function formatLocalDate(date) {
    const [year, month, day] = getLocalDate(date).split('-');
    return `${day}/${month}/${year}`;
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
            list_number TEXT,
            total_cents INTEGER NOT NULL,
            PRIMARY KEY (sender, message_id)
        )
    `);

    const columns = database.prepare('PRAGMA table_info(received_lists)').all();
    if (!columns.some(({ name }) => name === 'list_number')) {
        database.exec('ALTER TABLE received_lists ADD COLUMN list_number TEXT');
    }

    const insertList = database.prepare(`
        INSERT OR IGNORE INTO received_lists (
            sender,
            message_id,
            received_at,
            local_date,
            list_number,
            total_cents
        ) VALUES (
            @sender,
            @messageId,
            @receivedAt,
            @localDate,
            @listNumber,
            @totalCents
        )
    `);
    const selectDailyLists = database.prepare(`
        SELECT list_number AS listNumber, SUM(total_cents) AS totalCents, COUNT(*) AS count
        FROM received_lists
        WHERE local_date = ?
        GROUP BY list_number
        ORDER BY
            CASE WHEN list_number IS NULL THEN 1 ELSE 0 END,
            CAST(list_number AS INTEGER),
            list_number
    `);
    const deleteAllLists = database.prepare('DELETE FROM received_lists');

    return {
        recordList({ sender, messageId, receivedAt, listNumber, total }) {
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
                listNumber: listNumber === null || listNumber === undefined
                    ? null
                    : String(listNumber).padStart(2, '0'),
                totalCents: Math.round(amount * 100),
            });

            return result.changes > 0;
        },

        getDailySummary(date = new Date()) {
            const lists = selectDailyLists.all(getLocalDate(date)).map((list) => ({
                listNumber: list.listNumber,
                count: Number(list.count),
                totalCents: Number(list.totalCents),
                total: Number(list.totalCents) / 100,
            }));
            const totalCents = lists.reduce((total, list) => total + list.totalCents, 0);

            return {
                count: lists.reduce((count, list) => count + list.count, 0),
                lists,
                totalCents,
                total: totalCents / 100,
            };
        },

        clearHistory() {
            return Number(deleteAllLists.run().changes);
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
    const normalized = String(text || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    return normalized === '/relatorio';
}

function isGreeting(text) {
    const normalized = String(text || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[!.?,]+$/g, '')
        .trim();

    return ['oi', 'ola', 'bom dia', 'boa tarde', 'boa noite'].includes(normalized);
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

function isAuthorizedCommandSender(message) {
    return isReportRequester(message);
}

function isClearHistoryCommand(text) {
    return String(text || '').trim().toLowerCase() === '/apagar';
}

function isConfirmClearHistoryCommand(text) {
    return String(text || '').trim().toLowerCase() === '/confirmar-apagar';
}

function isCancelClearHistoryCommand(text) {
    return String(text || '').trim().toLowerCase() === '/cancelar-apagar';
}

function formatDailyReport(summary, date = new Date()) {
    const formattedDate = formatLocalDate(date);
    const formatCurrency = (amount) => new Intl.NumberFormat('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amount);
    const listLines = (summary.lists || []).map(({ listNumber, total }) => [
        `✅ 💰 Total da ${listNumber ? `Lista ${listNumber}` : 'Lista sem número'}:`,
        `${formatCurrency(total)} reais`,
    ].join('\n'));

    return [
        '🍀Relatório Cleiton Baixada🍀',
        `Federal 👉 ${formattedDate}`,
        '',
        ...listLines.flatMap((line) => [line, '']),
        `👉💰 Total geral: ${formatCurrency(summary.total)} reais`,
    ].join('\n').trim();
}

module.exports = {
    createListHistoryStore,
    formatDailyReport,
    getMessageReceivedAt,
    isAuthorizedCommandSender,
    isCancelClearHistoryCommand,
    isClearHistoryCommand,
    isConfirmClearHistoryCommand,
    isGreeting,
    isReportCommand,
    isReportRequester,
};
