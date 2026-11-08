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
    database.pragma('foreign_keys = ON');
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
    database.exec(`
        CREATE TABLE IF NOT EXISTS list_bets (
            sender TEXT NOT NULL,
            message_id TEXT NOT NULL,
            bet_index INTEGER NOT NULL,
            list_number TEXT,
            modality TEXT NOT NULL CHECK (
                modality IN ('dezena', 'centena', 'milhar', 'terno_grupo')
            ),
            bet_number TEXT,
            groups_json TEXT,
            prize_start INTEGER,
            prize_end INTEGER,
            stake_cents INTEGER NOT NULL,
            PRIMARY KEY (sender, message_id, bet_index),
            FOREIGN KEY (sender, message_id)
                REFERENCES received_lists (sender, message_id)
                ON DELETE CASCADE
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
    const insertBet = database.prepare(`
        INSERT INTO list_bets (
            sender,
            message_id,
            bet_index,
            list_number,
            modality,
            bet_number,
            groups_json,
            prize_start,
            prize_end,
            stake_cents
        ) VALUES (
            @sender,
            @messageId,
            @betIndex,
            @listNumber,
            @modality,
            @number,
            @groups,
            @prizeStart,
            @prizeEnd,
            @stakeCents
        )
    `);
    const insertListWithBets = database.transaction((listValues, bets) => {
        const result = insertList.run(listValues);
        if (result.changes === 0) return false;

        bets.forEach((bet) => insertBet.run({
            ...bet,
            sender: listValues.sender,
            messageId: listValues.messageId,
            listNumber: listValues.listNumber,
        }));
        return true;
    });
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
    const selectBets = database.prepare(`
        SELECT
            sender,
            message_id AS messageId,
            list_number AS listNumber,
            modality,
            bet_number AS number,
            groups_json AS groupsJson,
            prize_start AS prizeStart,
            prize_end AS prizeEnd,
            stake_cents AS stakeCents
        FROM list_bets
        ORDER BY rowid
    `);
    const selectBetsByDate = database.prepare(`
        SELECT
            list_bets.sender,
            list_bets.message_id AS messageId,
            list_bets.list_number AS listNumber,
            list_bets.modality,
            list_bets.bet_number AS number,
            list_bets.groups_json AS groupsJson,
            list_bets.prize_start AS prizeStart,
            list_bets.prize_end AS prizeEnd,
            list_bets.stake_cents AS stakeCents
        FROM list_bets
        JOIN received_lists
            ON received_lists.sender = list_bets.sender
            AND received_lists.message_id = list_bets.message_id
        WHERE received_lists.local_date IN (date(?, '-1 day'), ?)
        ORDER BY list_bets.rowid
    `);
    const countUncheckableLists = database.prepare(`
        SELECT COUNT(*) AS count
        FROM received_lists
        WHERE local_date IN (date(?, '-1 day'), ?)
            AND NOT EXISTS (
                SELECT 1
                FROM list_bets
                WHERE list_bets.sender = received_lists.sender
                    AND list_bets.message_id = received_lists.message_id
            )
    `);
    const countBets = database.prepare('SELECT COUNT(*) AS count FROM list_bets');
    const deleteAllLists = database.prepare('DELETE FROM received_lists');

    return {
        recordList({ sender, messageId, receivedAt, listNumber, total, bets = [] }) {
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

            if (!Array.isArray(bets)) {
                throw new Error('As apostas da lista devem ser informadas em uma lista.');
            }

            const normalizedBets = bets.map((bet, betIndex) => {
                const modalities = new Set([
                    'dezena',
                    'centena',
                    'milhar',
                    'terno_grupo',
                ]);
                if (!modalities.has(bet.modality)) {
                    throw new Error(`Modalidade de aposta inválida: ${bet.modality}.`);
                }

                const stake = Number(bet.value);
                if (!Number.isFinite(stake) || stake < 0) {
                    throw new Error('O valor de uma aposta é inválido.');
                }
                const stakeCents = Math.round(stake * 100);
                if (!Number.isSafeInteger(stakeCents)) {
                    throw new Error('O valor de uma aposta excede o limite permitido.');
                }

                if (bet.modality === 'terno_grupo') {
                    const groups = Array.isArray(bet.groups)
                        ? bet.groups.map((group) => String(group).trim())
                        : String(bet.group || '').split('/').map((group) => group.trim());
                    if (groups.length !== 3 || groups.some((group) => !group)) {
                        throw new Error('O terno deve conter exatamente três grupos.');
                    }

                    return {
                        betIndex,
                        modality: bet.modality,
                        number: null,
                        groups: JSON.stringify(groups),
                        prizeStart: null,
                        prizeEnd: null,
                        stakeCents,
                    };
                }

                const number = String(bet.number || '').replace(/\*/g, '');
                if (!/^\d+$/.test(number)) {
                    throw new Error('O número da aposta é inválido.');
                }

                const prizeStart = Number(bet.prizeStart ?? 1);
                const prizeEnd = Number(bet.prizeEnd ?? prizeStart);
                if (
                    !Number.isInteger(prizeStart) ||
                    !Number.isInteger(prizeEnd) ||
                    prizeStart < 1 ||
                    prizeEnd > 5 ||
                    prizeEnd < prizeStart
                ) {
                    throw new Error('A posição do prêmio deve estar entre o 1º e o 5º.');
                }

                return {
                    betIndex,
                    modality: bet.modality,
                    number,
                    groups: null,
                    prizeStart,
                    prizeEnd,
                    stakeCents,
                };
            });

            return insertListWithBets({
                sender,
                messageId,
                receivedAt: date.toISOString(),
                localDate: getLocalDate(date),
                listNumber: listNumber === null || listNumber === undefined
                    ? null
                    : String(listNumber).padStart(2, '0'),
                totalCents: Math.round(amount * 100),
            }, normalizedBets);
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

        getBets(localDate) {
            const rows = localDate
                ? selectBetsByDate.all(localDate, localDate)
                : selectBets.all();
            return rows.map((bet) => ({
                sender: bet.sender,
                messageId: bet.messageId,
                listNumber: bet.listNumber,
                modality: bet.modality,
                number: bet.number,
                groups: bet.groupsJson ? JSON.parse(bet.groupsJson) : null,
                prizeStart: bet.prizeStart,
                prizeEnd: bet.prizeEnd,
                stakeCents: Number(bet.stakeCents),
            }));
        },

        getUncheckableListCount(localDate) {
            return Number(countUncheckableLists.get(localDate, localDate).count);
        },

        getBetCount() {
            return Number(countBets.get().count);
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
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/^\/+/, '');

    return normalized === 'relatorio';
}

function isResultCommand(text) {
    return String(text || '').trim().toLowerCase().replace(/^\/+/, '') === 'resultado';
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
    return String(text || '').trim().toLowerCase().replace(/^\/+/, '') === 'apagar';
}

function isConfirmClearHistoryCommand(text) {
    return String(text || '').trim().toLowerCase().replace(/^\/+/, '') === 'confirmar-apagar';
}

function isCancelClearHistoryCommand(text) {
    return String(text || '').trim().toLowerCase().replace(/^\/+/, '') === 'cancelar-apagar';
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
    isResultCommand,
    isReportRequester,
};
