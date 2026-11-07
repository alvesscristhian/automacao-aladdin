const parseMessage = require('./parserService');

function isListHeader(line) {
    const header = String(line || '')
        .trim()
        .replace(/^[^\p{L}\p{N}]*/u, '')
        .toLowerCase();

    return /^lista\b/.test(header) && !header.includes('total');
}

function parseListMessage(text) {
    const lines = String(text || '').split(/\r?\n/);
    const headers = [];

    lines.forEach((line, index) => {
        if (isListHeader(line)) headers.push(index);
    });

    if (headers.length < 2) {
        return [parseMessage(text)];
    }

    return headers.map((headerIndex, index) => {
        const start = index === 0 ? 0 : headerIndex;
        const end = headers[index + 1] ?? lines.length;

        return parseMessage(lines.slice(start, end).join('\n'));
    });
}

module.exports = parseListMessage;
