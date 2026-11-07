const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

function formatCurrency(amount) {
    return new Intl.NumberFormat('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amount);
}

function formatDate(date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

    return `${values.day}/${values.month}/${values.year}`;
}

function getLocalDate(date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

    return `${values.year}-${values.month}-${values.day}`;
}

module.exports = function generateDailyReportPDF(summary, date = new Date()) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ margin: 48 });
        const outputDir = path.resolve(__dirname, '..', 'pdf');
        const localDate = getLocalDate(date);
        const filePath = path.join(outputDir, `relatorio-${localDate}.pdf`);

        fs.mkdirSync(outputDir, { recursive: true });

        const writeStream = fs.createWriteStream(filePath);
        writeStream.on('error', reject);
        writeStream.on('finish', () => resolve(filePath));
        doc.on('error', reject);
        doc.pipe(writeStream);

        doc.fontSize(20).text('Relatório Cleiton Baixada', { align: 'center' });
        doc.moveDown(0.35);
        doc.fontSize(13).text(`Federal - ${formatDate(date)}`, { align: 'center' });
        doc.moveDown(1.5);

        summary.lists.forEach(({ listNumber, total }) => {
            if (doc.y > doc.page.height - doc.page.margins.bottom - 60) {
                doc.addPage();
            }

            doc.fontSize(12)
                .text(`Total da ${listNumber ? `Lista ${listNumber}` : 'Lista sem número'}:`);
            doc.fontSize(12).text(`${formatCurrency(total)} reais`);
            doc.moveDown(0.8);
        });

        if (doc.y > doc.page.height - doc.page.margins.bottom - 60) {
            doc.addPage();
        }
        doc.moveDown(0.5);
        doc.fontSize(15).text(`Total geral: ${formatCurrency(summary.total)} reais`);
        doc.end();
    });
};
