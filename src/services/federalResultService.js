const axios = require('axios');

const FEDERAL_RESULT_RELAY_URL =
    'https://federal-relay-offxt52mhq-rj.a.run.app';
const FEDERAL_RESULT_URL = `${FEDERAL_RESULT_RELAY_URL}/federal`;
const PRIZE_RATES = {
    dezena: 80,
    centena: 800,
    milhar: 8000,
    terno_grupo: 150,
};
const ANIMALS = [
    'Avestruz',
    'Águia',
    'Burro',
    'Borboleta',
    'Cachorro',
    'Cabra',
    'Carneiro',
    'Camelo',
    'Cobra',
    'Coelho',
    'Cavalo',
    'Elefante',
    'Galo',
    'Gato',
    'Jacaré',
    'Leão',
    'Macaco',
    'Porco',
    'Pavão',
    'Peru',
    'Touro',
    'Tigre',
    'Urso',
    'Veado',
    'Vaca',
];
const MODALITY_DIGITS = {
    dezena: 2,
    centena: 3,
    milhar: 4,
};

function normalizeText(value) {
    return String(value || '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function getGroupForResult(number) {
    const lastTwoDigits = Number(number.slice(-2));
    const groupIndex = lastTwoDigits === 0
        ? 24
        : Math.floor((lastTwoDigits - 1) / 4);

    return {
        groupNumber: groupIndex + 1,
        animal: ANIMALS[groupIndex],
    };
}

function normalizeFederalResult(data) {
    if (!data || typeof data !== 'object') {
        throw new Error('A API retornou um resultado inválido.');
    }

    const contestNumber = Number(data.numero);
    if (!Number.isSafeInteger(contestNumber) || contestNumber < 1) {
        throw new Error('A API retornou um número de concurso inválido.');
    }

    const dateMatch = String(data.dataApuracao || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!dateMatch) {
        throw new Error('A API retornou uma data de apuração inválida.');
    }
    const [, day, month, year] = dateMatch;
    const parsedDate = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (
        parsedDate.getUTCDate() !== Number(day) ||
        parsedDate.getUTCMonth() !== Number(month) - 1 ||
        parsedDate.getUTCFullYear() !== Number(year)
    ) {
        throw new Error('A API retornou uma data de apuração inválida.');
    }

    if (
        !Array.isArray(data.listaDezenas) ||
        data.listaDezenas.length !== 5 ||
        data.listaDezenas.some((number) => !/^\d{6}$/.test(String(number)))
    ) {
        throw new Error('A API não retornou os cinco números da Federal corretamente.');
    }

    return {
        contestNumber,
        date: data.dataApuracao,
        localDate: `${year}-${month}-${day}`,
        results: data.listaDezenas.map((number, index) => {
            const value = String(number);
            return {
                position: index + 1,
                number: value,
                ...getGroupForResult(value),
            };
        }),
    };
}

async function fetchGceIdentityToken(audience, get = axios.get) {
    const response = await get(
        'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity',
        {
            params: {
                audience,
                format: 'full',
            },
            timeout: 5000,
            headers: {
                'Metadata-Flavor': 'Google',
            },
            responseType: 'text',
        },
    );

    if (typeof response.data !== 'string' || response.data.trim() === '') {
        throw new Error('O servidor de metadados não retornou um token de identidade válido.');
    }

    return response.data.trim();
}

async function fetchLatestFederalResult({
    get = axios.get,
    getIdentityToken = fetchGceIdentityToken,
    url = FEDERAL_RESULT_URL,
    audience = FEDERAL_RESULT_RELAY_URL,
} = {}) {
    const identityToken = await getIdentityToken(audience);
    const response = await get(url, {
        timeout: 10000,
        headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${identityToken}`,
        },
    });
    return normalizeFederalResult(response.data);
}

function allocateStake(stakeCents, prizeStart, prizeEnd) {
    const prizeCount = prizeEnd - prizeStart + 1;
    const baseCents = Math.floor(stakeCents / prizeCount);
    const remainder = stakeCents % prizeCount;

    return Array.from({ length: prizeCount }, (_, index) => ({
        position: prizeStart + index,
        stakeCents: baseCents + Number(index < remainder),
    }));
}

function checkFederalBets(result, bets) {
    const hits = [];

    for (const bet of bets) {
        if (!Object.hasOwn(PRIZE_RATES, bet.modality)) {
            throw new Error(`Modalidade salva no histórico é inválida: ${bet.modality}.`);
        }

        if (bet.modality === 'terno_grupo') {
            const groups = Array.isArray(bet.groups) ? bet.groups : [];
            if (groups.length !== 3) {
                throw new Error('Há um terno inválido salvo no histórico.');
            }

            const neededGroups = new Map();
            for (const group of groups) {
                const key = normalizeText(group);
                neededGroups.set(key, (neededGroups.get(key) || 0) + 1);
            }
            const matchedResults = [];
            for (const prize of result.results) {
                const key = normalizeText(prize.animal);
                const neededCount = neededGroups.get(key) || 0;
                if (neededCount > 0) {
                    matchedResults.push(prize);
                    neededGroups.set(key, neededCount - 1);
                }
            }

            if ([...neededGroups.values()].every((count) => count === 0)) {
                const payoutCents = bet.stakeCents * PRIZE_RATES.terno_grupo;
                if (!Number.isSafeInteger(payoutCents)) {
                    throw new Error('O cálculo da premiação excede o limite permitido.');
                }
                hits.push({
                    ...bet,
                    matchedResults,
                    stakePerPrizeCents: bet.stakeCents,
                    rate: PRIZE_RATES.terno_grupo,
                    payoutCents,
                });
            }
            continue;
        }

        const digitCount = MODALITY_DIGITS[bet.modality];
        const number = String(bet.number || '').replace(/\*/g, '');
        if (!new RegExp(`^\\d{${digitCount}}$`).test(number)) {
            throw new Error(`Número salvo inválido para a modalidade ${bet.modality}.`);
        }

        const prizeStart = Number(bet.prizeStart ?? 1);
        const prizeEnd = Number(bet.prizeEnd ?? prizeStart);
        if (
            !Number.isInteger(prizeStart) ||
            !Number.isInteger(prizeEnd) ||
            prizeStart < 1 ||
            prizeEnd > result.results.length ||
            prizeEnd < prizeStart
        ) {
            throw new Error('Há uma posição de prêmio inválida salva no histórico.');
        }

        const allocations = allocateStake(bet.stakeCents, prizeStart, prizeEnd);
        for (const allocation of allocations) {
            const prize = result.results[allocation.position - 1];
            if (prize.number.slice(-digitCount) !== number) continue;

            const payoutCents = allocation.stakeCents * PRIZE_RATES[bet.modality];
            if (!Number.isSafeInteger(payoutCents)) {
                throw new Error('O cálculo da premiação excede o limite permitido.');
            }
            hits.push({
                ...bet,
                position: allocation.position,
                resultNumber: prize.number,
                stakePerPrizeCents: allocation.stakeCents,
                rate: PRIZE_RATES[bet.modality],
                payoutCents,
            });
        }
    }

    return hits;
}

function formatCurrencyCents(cents) {
    return new Intl.NumberFormat('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(cents / 100);
}

function formatPrizePosition(position) {
    return `${position}º prêmio`;
}

function formatFederalResultReport(result, hits, { uncheckableListCount = 0 } = {}) {
    const resultLines = result.results.map((prize) =>
        `${formatPrizePosition(prize.position)}: ${prize.number.slice(-4)}`,
    );

    const hitLines = hits.length === 0
        ? ['Nenhuma aposta detalhada dessa data foi premiada.']
        : hits.flatMap((hit, index) => {
            const list = hit.listNumber
                ? `Lista ${hit.listNumber}`
                : 'Lista sem número';
            const separatorLines = [
                '---------------------------------------------------',
                ...(index < hits.length - 1 ? [''] : []),
            ];

            if (hit.modality === 'terno_grupo') {
                const groups = hit.groups.join('/');
                const matched = hit.matchedResults
                    .map((prize) => `${prize.position}º ${prize.animal}`)
                    .join(', ');
                return [
                    `✅ ${list}`,
                    `Terno: ${groups}`,
                    `Tipo: Terno de grupo`,
                    `Grupos encontrados: ${matched}`,
                    `Valor apostado: R$ ${formatCurrencyCents(hit.stakePerPrizeCents)}`,
                    `Premiação: (R$ ${formatCurrencyCents(hit.stakePerPrizeCents)} ` +
                        `× ${hit.rate}) - R$ ${formatCurrencyCents(hit.payoutCents)}`,
                    ...separatorLines,
                ];
            }

            return [
                `✅ ${list}`,
                `Número: ${hit.number}`,
                `Tipo: ${hit.modality[0].toUpperCase()}${hit.modality.slice(1)}`,
                `Prêmio/posição: ${formatPrizePosition(hit.position)}`,
                `Valor apostado nessa posição: R$ ${formatCurrencyCents(hit.stakePerPrizeCents)}`,
                `Premiação: (R$ ${formatCurrencyCents(hit.stakePerPrizeCents)} ` +
                    `× ${hit.rate}) - R$ ${formatCurrencyCents(hit.payoutCents)}`,
                ...separatorLines,
            ];
        });
    const totalPayoutCents = hits.reduce((total, hit) => total + hit.payoutCents, 0);

    return [
        `🎯 Resultado da Loteria Federal — Concurso ${result.contestNumber}`,
        `Data: ${result.date}`,
        '',
        ...resultLines,
        '',
        '---------------------------------------------------',
        '',
        ...hitLines,
        ...(uncheckableListCount > 0
            ? [
                '',
                `⚠️ ${uncheckableListCount} lista(s) dessa data não tinha(m) ` +
                    'detalhes de apostas e não pôde(puderam) ser conferida(s).',
            ]
            : []),
        '',
        `Valor total das premiações: R$ ${formatCurrencyCents(totalPayoutCents)}`,
    ].join('\n');
}

module.exports = {
    FEDERAL_RESULT_URL,
    FEDERAL_RESULT_RELAY_URL,
    checkFederalBets,
    fetchLatestFederalResult,
    fetchGceIdentityToken,
    formatCurrencyCents,
    formatFederalResultReport,
    getGroupForResult,
    normalizeFederalResult,
};
