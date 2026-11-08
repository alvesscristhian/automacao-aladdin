const test = require('node:test');
const assert = require('node:assert/strict');
const {
    FEDERAL_RESULT_URL,
    FEDERAL_RESULT_RELAY_URL,
    checkFederalBets,
    fetchLatestFederalResult,
    fetchGceIdentityToken,
    formatFederalResultReport,
    getGroupForResult,
    normalizeFederalResult,
} = require('../src/services/federalResultService');

const apiResult = {
    numero: 6055,
    dataApuracao: '08/04/2026',
    listaDezenas: ['123221', '456021', '123221', '999999', '000100'],
};

test('normalizes the Federal response and preserves leading zeroes', () => {
    const result = normalizeFederalResult(apiResult);

    assert.equal(result.contestNumber, 6055);
    assert.equal(result.date, '08/04/2026');
    assert.deepEqual(result.results[4], {
        position: 5,
        number: '000100',
        groupNumber: 25,
        animal: 'Vaca',
    });
    assert.deepEqual(getGroupForResult('123221'), {
        groupNumber: 6,
        animal: 'Cabra',
    });
});

test('rejects incomplete or invalid Federal API responses', () => {
    assert.throws(() => normalizeFederalResult(null), /resultado inválido/i);
    assert.throws(
        () => normalizeFederalResult({ ...apiResult, listaDezenas: ['123221'] }),
        /cinco números/i,
    );
    assert.throws(
        () => normalizeFederalResult({ ...apiResult, listaDezenas: ['12322x', ...apiResult.listaDezenas.slice(1)] }),
        /cinco números/i,
    );
    assert.throws(
        () => normalizeFederalResult({ ...apiResult, dataApuracao: '2026-04-08' }),
        /data de apuração/i,
    );
    assert.throws(
        () => normalizeFederalResult({ ...apiResult, dataApuracao: '31/02/2026' }),
        /data de apuração/i,
    );
});

test('fetches the latest result through the configured endpoint', async () => {
    let request;
    let tokenAudience;
    const result = await fetchLatestFederalResult({
        getIdentityToken: async (audience) => {
            tokenAudience = audience;
            return 'identity-token';
        },
        get: async (...args) => {
            request = args;
            return { data: apiResult };
        },
    });

    assert.equal(FEDERAL_RESULT_RELAY_URL, 'https://federal-relay-offxt52mhq-rj.a.run.app');
    assert.equal(FEDERAL_RESULT_URL, `${FEDERAL_RESULT_RELAY_URL}/federal`);
    assert.equal(tokenAudience, FEDERAL_RESULT_RELAY_URL);
    assert.deepEqual(request, [
        FEDERAL_RESULT_URL,
        {
            timeout: 10000,
            headers: {
                Accept: 'application/json',
                Authorization: 'Bearer identity-token',
            },
        },
    ]);
    assert.equal(result.contestNumber, 6055);
});

test('gets a Cloud Run identity token from the VM metadata server', async () => {
    let request;
    const token = await fetchGceIdentityToken(
        FEDERAL_RESULT_RELAY_URL,
        async (...args) => {
            request = args;
            return { data: 'identity-token\n' };
        },
    );

    assert.equal(token, 'identity-token');
    assert.deepEqual(request, [
        'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity',
        {
            params: {
                audience: FEDERAL_RESULT_RELAY_URL,
                format: 'full',
            },
            timeout: 5000,
            headers: {
                'Metadata-Flavor': 'Google',
            },
            responseType: 'text',
        },
    ]);
});

test('checks number bets at their positions and allocates range stakes in cents', () => {
    const result = normalizeFederalResult(apiResult);
    const hits = checkFederalBets(result, [
        {
            listNumber: '01',
            modality: 'centena',
            number: '221',
            prizeStart: 1,
            prizeEnd: 1,
            stakeCents: 300,
        },
        {
            listNumber: '02',
            modality: 'dezena',
            number: '21',
            prizeStart: 1,
            prizeEnd: 5,
            stakeCents: 1001,
        },
        {
            listNumber: '03',
            modality: 'milhar',
            number: '3221',
            prizeStart: 1,
            prizeEnd: 1,
            stakeCents: 250,
        },
        {
            listNumber: '04',
            modality: 'centena',
            number: '100',
            prizeStart: 5,
            prizeEnd: 5,
            stakeCents: 100,
        },
        {
            listNumber: '05',
            modality: 'dezena',
            number: '00',
            prizeStart: 5,
            prizeEnd: 5,
            stakeCents: 500,
        },
    ]);

    assert.deepEqual(
        hits.map(({ listNumber, position, stakePerPrizeCents, payoutCents }) => ({
            listNumber,
            position,
            stakePerPrizeCents,
            payoutCents,
        })),
        [
            { listNumber: '01', position: 1, stakePerPrizeCents: 300, payoutCents: 240000 },
            { listNumber: '02', position: 1, stakePerPrizeCents: 201, payoutCents: 16080 },
            { listNumber: '02', position: 2, stakePerPrizeCents: 200, payoutCents: 16000 },
            { listNumber: '02', position: 3, stakePerPrizeCents: 200, payoutCents: 16000 },
            { listNumber: '03', position: 1, stakePerPrizeCents: 250, payoutCents: 2000000 },
            { listNumber: '04', position: 5, stakePerPrizeCents: 100, payoutCents: 80000 },
            { listNumber: '05', position: 5, stakePerPrizeCents: 500, payoutCents: 40000 },
        ],
    );
});

test('matches terno groups in any order and requires repeated groups to occur', () => {
    const result = normalizeFederalResult(apiResult);
    const hits = checkFederalBets(result, [
        {
            listNumber: '09',
            modality: 'terno_grupo',
            groups: ['Vaca', 'Cabra', 'CABRA'],
            stakeCents: 10000,
        },
        {
            listNumber: '10',
            modality: 'terno_grupo',
            groups: ['Cabra', 'Vaca', 'Avestruz'],
            stakeCents: 10000,
        },
    ]);

    assert.equal(hits.length, 1);
    assert.equal(hits[0].listNumber, '09');
    assert.equal(hits[0].payoutCents, 1500000);
    assert.deepEqual(
        hits[0].matchedResults.map(({ position, animal }) => ({ position, animal })),
        [
            { position: 1, animal: 'Cabra' },
            { position: 2, animal: 'Cabra' },
            { position: 4, animal: 'Vaca' },
        ],
    );
});

test('formats results and estimated winnings in Brazilian Portuguese', () => {
    const result = normalizeFederalResult(apiResult);
    const hit = checkFederalBets(result, [{
        listNumber: '01',
        modality: 'centena',
        number: '221',
        prizeStart: 1,
        prizeEnd: 1,
        stakeCents: 300,
    }]);

    const report = formatFederalResultReport(result, hit);
    assert.match(report, /Concurso 6055/);
    assert.match(report, /1º prêmio: 3221/);
    assert.ok(report.includes([
        '5º prêmio: 0100',
        '',
        '---------------------------------------------------',
        '',
        '✅ Lista 01',
    ].join('\n')));
    assert.doesNotMatch(report, /123221|Grupo \d+ -/);
    assert.match(report, /Lista 01/);
    assert.match(report, /Premiação: \(R\$ 3,00 × 800\) - R\$ 2\.400,00/);
    assert.ok(report.includes([
        'Premiação: (R$ 3,00 × 800) - R$ 2.400,00',
        '---------------------------------------------------',
        '',
        'Valor total',
    ].join('\n')));
    const consecutiveHits = checkFederalBets(result, [
        {
            listNumber: '01',
            modality: 'centena',
            number: '221',
            prizeStart: 1,
            prizeEnd: 1,
            stakeCents: 300,
        },
        {
            listNumber: '02',
            modality: 'centena',
            number: '221',
            prizeStart: 1,
            prizeEnd: 1,
            stakeCents: 300,
        },
    ]);
    assert.match(
        formatFederalResultReport(result, consecutiveHits),
        /---------------------------------------------------\n\n✅ Lista 02/,
    );
    assert.match(report, /Valor total das premiações: R\$ 2\.400,00/);
    assert.match(formatFederalResultReport(result, []), /Nenhuma aposta.*premiada/);
    assert.match(
        formatFederalResultReport(result, []),
        /Valor total das premiações: R\$ 0,00/,
    );
    assert.match(
        formatFederalResultReport(result, [], { uncheckableListCount: 2 }),
        /2 lista\(s\).*não pôde\(puderam\) ser conferida\(s\)/,
    );
});
