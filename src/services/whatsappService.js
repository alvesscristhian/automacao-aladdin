const path = require('path');
const fs = require('fs');
const pino = require('pino');
// O qrcode-terminal pode ser mantido ou removido, pois não será mais usado na tela
const qrcode = require('qrcode-terminal'); 
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  Browsers,
  fetchLatestWaWebVersion,
  proto,
} = require('@whiskeysockets/baileys');
const processList = require('../controllers/listController');
const parseListMessage = require('./listMessageService');
const { mergeParsedLists } = require('./listMergeService');
const generatePDF = require('./pdfService');
const generateDailyReportPDF = require('./dailyReportPdfService');
const calculateTotal = require('./totalService');
const {
  checkFederalBets,
  fetchLatestFederalResult,
  formatFederalResultReport,
} = require('./federalResultService');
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
} = require('./listHistoryService');

// 👇 COLOQUE AQUI O NÚMERO DO BOT (DDI + DDD + NÚMERO)
// Exemplo: 5513999999999
const BOT_PHONE_NUMBER = '5513996918052';

// Diretório local onde as credenciais de sessão do WhatsApp são armazenadas.
const authFolder = path.resolve('./auth_info');

// Função de log para deixar as mensagens no terminal consistentes.
const log = (message) => console.log(`[Aladdin WhatsApp] ${message}`);

// ID do WhatsApp liberado para conversar com o bot.
const ALLOWED_WHATSAPP_ID = '130442653130811@lid';
const AVAILABLE_COMMANDS = [
  '',
  '📌 Comandos disponíveis:',
  '📊 relatorio — gerar o relatório do dia.',
  '🎯 resultado — consultar o resultado da Federal e conferir as listas.',
  '🧹 apagar — apagar o histórico.',
  '✅ confirmar-apagar — confirmar a exclusão do histórico.',
  '↩️ cancelar-apagar — cancelar a exclusão do histórico.',
].join('\n');

function withAvailableCommands(message) {
  return `${message}${AVAILABLE_COMMANDS}`;
}

function normalizeWhatsAppId(jid = '') {
  return String(jid || '').trim().toLowerCase();
}

function isAllowedSender(jid = '') {
  return normalizeWhatsAppId(jid) === ALLOWED_WHATSAPP_ID;
}

function normalizeChoice(value = '') {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const yesValues = [
    'sim', 's', 'si', 'claro', 'quero', 'ok', 'okay', 'certeza', 'confirmo', 'positivo',
  ];

  const noValues = [
    'nao', 'n', 'não', 'na', 'not', 'cancelar', 'cancel', 'negativo', 'deixa', 'não quero', 'nao quero',
  ];

  if (yesValues.includes(normalized)) return 'sim';
  if (noValues.includes(normalized)) return 'nao';

  return null;
}

function hasListData(parsed = {}) {
  if (!parsed) return false;

  const hasSections =
    (parsed.dezena && parsed.dezena.length > 0) ||
    (parsed.centena && parsed.centena.length > 0) ||
    (parsed.milhar && parsed.milhar.length > 0) ||
    (parsed.ternoGrupo && parsed.ternoGrupo.length > 0);

  return Boolean(parsed.lista !== null && parsed.lista !== undefined) || hasSections;
}

function getListBets(parsed) {
  const bets = [];
  for (const modality of ['dezena', 'centena', 'milhar']) {
    for (const item of parsed[modality] || []) {
      bets.push({
        modality,
        number: item.number,
        prizeStart: item.prizeStart ?? 1,
        prizeEnd: item.prizeEnd ?? item.prizeStart ?? 1,
        value: item.value,
      });
    }
  }
  for (const item of parsed.ternoGrupo || []) {
    bets.push({
      modality: 'terno_grupo',
      groups: item.group.split('/').map((group) => group.trim()),
      value: item.value,
    });
  }
  return bets;
}

async function handleCompletedList(sender, parsed, sock) {
  const ready = {
    ...parsed,
    total: calculateTotal(parsed),
  };

  const pdfPath = await generatePDF(ready);
  await sendPdf(sender, pdfPath, ready.total, sock);
}

const pendingListMerges = new Map();
const pendingHistoryDeletions = new Map();
const HISTORY_DELETION_CONFIRMATION_MS = 5 * 60 * 1000;
let listHistory;
let reconnectTimer;

function scheduleReconnect() {
  if (reconnectTimer) return;

  const waitMs = 10000;
  log(`Tentando reconectar em ${Math.ceil(waitMs / 1000)} segundos...`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startWhatsApp().catch((error) => {
      log(`Falha ao reiniciar conexão: ${error.message}`);
      scheduleReconnect();
    });
  }, waitMs);
}

async function startWhatsApp() {
  listHistory = listHistory || createListHistoryStore();

  const { state, saveCreds } = await useMultiFileAuthState(authFolder);
  const { version, isLatest, error } = await fetchLatestWaWebVersion();
  if (!isLatest) {
    throw new Error(
      `Não foi possível obter a versão atual do WhatsApp Web: ${error?.message || 'resposta inválida'}.`,
    );
  }
  log(`Usando versão atual do WhatsApp Web: ${version.join('.')}.`);

  const sock = makeWASocket({
    logger: pino({ level: 'silent' }),
    auth: state,
    version,
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    printQRInTerminal: false,
    autoConnect: false,
    reconnect: false,
  });

  if (typeof sock.connect !== 'function' || typeof sock.waitForSocketOpen !== 'function') {
    throw new Error(
      'Baileys desatualizado na VM. Execute npm ci para instalar a versão 7.1.0 do package-lock.json.',
    );
  }

  // Salva credenciais sempre que elas forem atualizadas.
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    // Ajustado para não gerar o QR no terminal, mas avisar que está aguardando
    if (qr) {
      log('Aguardando a inserção do código de pareamento no aplicativo...');
    }

    if (connection === 'connecting') {
      log('Conectando ao WhatsApp...');
    }

    if (connection === 'open') {
      log('WhatsApp conectado com sucesso.');
    }

    // Quando a conexão fecha, tratamos logout ou erro de reconexão.
    if (connection === 'close') {
      const status = lastDisconnect?.error?.output?.statusCode;
      const errorData = lastDisconnect?.error?.data;
      const details = [
        lastDisconnect?.error?.message,
        errorData?.reason && `motivo=${errorData.reason}`,
        errorData?.location && `local=${errorData.location}`,
      ].filter(Boolean).join(', ') || 'sem detalhes';

      sock.destroy().catch((error) => {
        log(`Falha ao encerrar socket do WhatsApp: ${error.message}`);
      });

      // Erro 440 (Conflict) ou 515 (Restart Required)
      if (status === 440 || status === 515) {
        log(
          `Erro de conflito ou reinicialização (${status}): ` +
          `${details}.`,
        );
        scheduleReconnect();
        return;
      }

      if (status === DisconnectReason.loggedOut) {
        log('Logout detectado. Parando os eventos e limpando credenciais...');

        // Removemos os listeners para o Baileys parar de tentar salvar no arquivo deletado
        sock.ev.removeAllListeners();

        try {
          fs.rmSync(authFolder, { recursive: true, force: true });
          log('auth_info removido com sucesso. Reiniciando para novo login...');
        } catch (err) {
          log(`Falha ao remover auth_info: ${err.message}`);
        }
        scheduleReconnect();
      } else {
        log(
          `Conexão fechada (${status || 'sem status'}): ` +
          `${details}.`,
        );
        scheduleReconnect();
      }
    }
  });

  sock.connect().catch((error) => {
    if (sock.getStatus() !== 'destroyed') {
      log(`Falha ao conectar socket do WhatsApp: ${error.message}`);
    }
  });

  if (!sock.authState.creds.registered) {
    sock.waitForSocketOpen().then(async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (!sock.ws.isOpen || sock.getStatus() === 'destroyed') return;
      if (sock.authState.creds.registered) return;
      try {
        const code = await sock.requestPairingCode(BOT_PHONE_NUMBER.replace(/\D/g, ''));
        if (sock.authState.creds.registered) return;

        log('====================================================');
        log(`CÓDIGO DE PAREAMENTO: ${code}`);
        log('Vá no WhatsApp do celular > Aparelhos Conectados');
        log('Selecione "Conectar usando número de telefone" e digite o código acima.');
        log('====================================================');
      } catch (error) {
        log(`Erro ao solicitar código de pareamento: ${error.message}`);
      }
    }).catch((error) => {
      log(`Socket fechou antes de solicitar o código de pareamento: ${error.message}`);
    });
  }

  // Ignora sincronizações de histórico antigas ou recentes.
  sock.ev.on('history.sync', (sync) => {
    if (sync?.syncType === proto.HistorySync.HistorySyncType.RECENT) {
      log('Descobrimos uma sincronização de histórico recente, ignorando.');
      return;
    }
  });

  // Recebe apenas mensagens novas que não sejam de nós mesmos.
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const sender = msg.key.remoteJid;
    const text =
      msg.message.conversation ||
      msg.message?.extendedTextMessage?.text ||
      msg.message?.imageMessage?.caption;

    if (!text || !sender) return;

    if ((isAllowedSender(sender) || isAuthorizedCommandSender(msg)) && isGreeting(text)) {
      await sock.sendMessage(sender, {
        text: withAvailableCommands('👋 Olá! Como posso ajudar?'),
      });
      return;
    }

    if (isAuthorizedCommandSender(msg) && isClearHistoryCommand(text)) {
      pendingHistoryDeletions.set(sender, Date.now() + HISTORY_DELETION_CONFIRMATION_MS);
      await sock.sendMessage(sender, {
        text: '⚠️ Isso apagará permanentemente todo o histórico de listas do banco. ' +
          '✅ Para confirmar, envie confirmar-apagar em até 5 minutos. ' +
          '↩️ Para desistir, envie cancelar-apagar.',
      });
      return;
    }

    if (isAuthorizedCommandSender(msg) && isConfirmClearHistoryCommand(text)) {
      const expiresAt = pendingHistoryDeletions.get(sender);
      if (!expiresAt || Date.now() > expiresAt) {
        pendingHistoryDeletions.delete(sender);
        await sock.sendMessage(sender, {
          text: 'ℹ️ Não há uma exclusão pendente. Envie apagar para iniciar.',
        });
        return;
      }

      pendingHistoryDeletions.delete(sender);
      try {
        const deletedCount = listHistory.clearHistory();
        log(`SQLite: histórico apagado; ${deletedCount} registro(s) de lista removido(s).`);
        await sock.sendMessage(sender, {
          text: `🧹 Histórico apagado. ${deletedCount} registro(s) removido(s).`,
        });
      } catch (error) {
        console.error('Erro ao apagar histórico de listas:', error);
        await sock.sendMessage(sender, {
          text: '❌ Não foi possível apagar o histórico. Tente novamente.',
        });
      }
      return;
    }

    if (isAuthorizedCommandSender(msg) && isCancelClearHistoryCommand(text)) {
      const hadPendingDeletion = pendingHistoryDeletions.delete(sender);
      await sock.sendMessage(sender, {
        text: hadPendingDeletion
          ? '↩️ Exclusão cancelada. O histórico foi mantido.'
          : 'ℹ️ Não há uma exclusão pendente.',
      });
      return;
    }

    if (isReportCommand(text) && isReportRequester(msg)) {
      try {
        const reportDate = new Date();
        log('SQLite: consultando totais do relatório diário.');
        const summary = listHistory.getDailySummary(reportDate);
        log(`SQLite: relatório carregado; ${summary.count} lista(s), total de R$ ${summary.total.toFixed(2)}.`);
        const reportText = formatDailyReport(summary, reportDate);
        const pdfPath = await generateDailyReportPDF(summary, reportDate);
        const buffer = await fs.promises.readFile(pdfPath);

        await sock.sendMessage(sender, {
          text: reportText,
        });
        await sock.sendMessage(sender, {
          document: buffer,
          mimetype: 'application/pdf',
          fileName: path.basename(pdfPath),
          caption: '📊 Relatório diário em PDF.',
        });
      } catch (error) {
        console.error('Erro ao gerar relatório diário:', error);
        await sock.sendMessage(sender, {
          text: '❌ Não foi possível gerar o relatório agora. Tente novamente.',
        });
      }
      return;
    }

    if (isResultCommand(text) && isReportRequester(msg)) {
      try {
        log('API CAIXA: consultando resultado da Loteria Federal via GET.');
        const result = await fetchLatestFederalResult();
        log(`API CAIXA: resposta validada; concurso ${result.contestNumber}, data ${result.date}.`);
        log(
          `SQLite: consultando apostas e listas de ${result.localDate} ` +
          'e do dia local anterior.',
        );
        const bets = listHistory.getBets(result.localDate);
        const uncheckableListCount = listHistory.getUncheckableListCount(result.localDate);
        log(
          `SQLite: ${bets.length} aposta(s) detalhada(s); ` +
          `${uncheckableListCount} lista(s) sem detalhes para conferência.`,
        );
        const hits = checkFederalBets(result, bets);
        log(`Conferência concluída: ${hits.length} acerto(s) encontrado(s).`);
        await sock.sendMessage(sender, {
          text: formatFederalResultReport(result, hits, {
            uncheckableListCount,
          }),
        });
        log('Resposta do resultado enviada no WhatsApp.');
      } catch (error) {
        console.error('Erro ao consultar resultado da Loteria Federal:', error);
        await sock.sendMessage(sender, {
          text: '❌ Não foi possível consultar o resultado da Federal agora. Tente novamente.',
        });
      }
      return;
    }

    if (!isAllowedSender(sender)) {
      log(`Mensagem ignorada de ${sender}. Número não autorizado.`);
      return;
    }

    try {
      log(`Mensagem recebida de ${sender}`);

      const pending = pendingListMerges.get(sender);
      if (pending) {
        const choice = normalizeChoice(text);

        if (choice === 'sim') {
          await sock.sendMessage(sender, {
            text: withAvailableCommands(
              '👍 Pode enviar a próxima lista diretamente ou responder "não" para gerar o PDF.',
            ),
          });
          return;
        }

        if (choice === 'nao') {
          pendingListMerges.delete(sender);
          await handleCompletedList(sender, pending.accumulatedList, sock);
          return;
        }

        const nextLists = parseListMessage(text)
          .filter(hasListData)
          .map((list) => ({
            ...list,
            total: calculateTotal(list),
          }));
        if (nextLists.length === 0) {
          await sock.sendMessage(sender, {
            text: '⚠️ Não consegui identificar a lista. Envie outra lista para somar ou responda "não" para gerar o PDF.',
          });
          return;
        }
        const accumulatedIncomingLists = nextLists.reduce(
          (accumulated, list) => mergeParsedLists(accumulated, list),
          null,
        );
        const accumulatedList = mergeParsedLists(
          pending.accumulatedList,
          accumulatedIncomingLists,
        );
        const recordedCount = nextLists.reduce((count, list, index) => {
          const bets = getListBets(list);
          log(`SQLite: gravando lista ${list.lista ?? 'sem número'} com ${bets.length} aposta(s).`);
          const recorded = listHistory.recordList({
            sender,
            messageId: nextLists.length === 1
              ? msg.key.id
              : `${msg.key.id}:list-${index + 1}`,
            receivedAt: getMessageReceivedAt(msg),
            listNumber: list.lista,
            total: list.total,
            bets,
          });
          log(
            `SQLite: lista ${list.lista ?? 'sem número'} ` +
            `${recorded ? 'gravada' : 'duplicada'} com ${bets.length} aposta(s).`,
          );
          return count + Number(recorded);
        }, 0);
        if (recordedCount === 0) return;
        if (recordedCount !== nextLists.length) {
          throw new Error('Nem todas as listas da mensagem foram registradas no histórico.');
        }

        pendingListMerges.set(sender, {
          accumulatedList,
        });

        await sock.sendMessage(sender, {
          text: withAvailableCommands(
            `✅ ${nextLists.length > 1 ? 'Listas recebidas e somadas!' : 'Lista recebida e somada!'} ` +
            'Envie outra lista para somar ou responda "não" para gerar o PDF.',
          ),
        });
        return;
      }

      const parsedLists = parseListMessage(text)
        .filter(hasListData)
        .map((list) => ({
          ...list,
          total: calculateTotal(list),
        }));
      if (parsedLists.length === 0) {
        return;
      }

      const firstList = parsedLists.reduce(
        (accumulated, list) => mergeParsedLists(accumulated, list),
        null,
      );
      const recordedCount = parsedLists.reduce((count, list, index) => {
        const bets = getListBets(list);
        log(`SQLite: gravando lista ${list.lista ?? 'sem número'} com ${bets.length} aposta(s).`);
        const recorded = listHistory.recordList({
          sender,
          messageId: parsedLists.length === 1
            ? msg.key.id
            : `${msg.key.id}:list-${index + 1}`,
          receivedAt: getMessageReceivedAt(msg),
          listNumber: list.lista,
          total: list.total,
          bets,
        });
        log(
          `SQLite: lista ${list.lista ?? 'sem número'} ` +
          `${recorded ? 'gravada' : 'duplicada'} com ${bets.length} aposta(s).`,
        );
        return count + Number(recorded);
      }, 0);
      if (recordedCount === 0) return;
      if (recordedCount !== parsedLists.length) {
        throw new Error('Nem todas as listas da mensagem foram registradas no histórico.');
      }

      pendingListMerges.set(sender, {
        accumulatedList: firstList,
      });

      log(
        `${parsedLists.length} lista(s) recebida(s) e aguardando confirmação: ` +
        `${firstList.ternoGrupo.length} ternos | ` +
        `Total: R$ ${firstList.total.toFixed(2)}`,
      );

      await sock.sendMessage(sender, {
        text: withAvailableCommands(
          `✅ ${parsedLists.length > 1 ? 'Listas recebidas e somadas!' : 'Lista recebida!'} ` +
          'Envie outra lista para somar ou responda "não" para gerar o PDF.',
        ),
      });
    } catch (error) {
      console.error('Erro ao processar mensagem:', error);
      await sock.sendMessage(sender, {
        text: '❌ Ocorreu um erro ao processar sua lista. Tente novamente.',
      });
    }
  });

  return sock;
}

async function sendPdf(jid, pdfPath, total, sock) {
  // Lê o arquivo PDF gerado e envia como documento pelo WhatsApp.
  const buffer = await fs.promises.readFile(pdfPath);
  const formattedTotal = Number(total || 0).toFixed(2);

  await sock.sendMessage(jid, {
    document: buffer,
    mimetype: 'application/pdf',
    fileName: path.basename(pdfPath),
    caption: withAvailableCommands(
      `✅ Lista gerada! O Aladdin trouxe a lista solicitada pelo Sr.Carlos. 💰 Total: R$ ${formattedTotal}`,
    ),
  });

  log(`PDF enviado para ${jid} | Total: R$ ${formattedTotal}`);
}

module.exports = startWhatsApp;