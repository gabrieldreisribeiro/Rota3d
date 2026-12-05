const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sRootDir = __dirname;
const sPublicDir = path.join(sRootDir, 'public');
const sDataDir = path.join(sRootDir, 'data');
const sOrdersFile = path.join(sDataDir, 'orders.json');
const sConfigFile = path.join(sDataDir, 'config.json');

// Leitura simples do .env para nao depender de pacotes externos.
if (fs.existsSync(path.join(sRootDir, '.env'))) {
  for (const sLine of fs.readFileSync(path.join(sRootDir, '.env'), 'utf8').split(/\r?\n/)) {
    const objMatch = sLine.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (objMatch && process.env[objMatch[1]] === undefined) process.env[objMatch[1]] = objMatch[2].replace(/^["']|["']$/g, '');
  }
}

const iPort = Number(process.env.PORT || 3200);
const objEnv = {
  sPublicUrl: (process.env.PUBLIC_URL || `http://localhost:${iPort}`).replace(/\/$/, ''),
  sAdminPassword: process.env.ADMIN_PASSWORD || '',
  // InfiniteTag (sem o $) que recebe os pagamentos. Vazio = pagamento simulado para testes.
  sInfinitePayHandle: String(process.env.INFINITEPAY_HANDLE || '').trim().replace(/^[$@]/, '').toLowerCase(),
  // Core do FlowGB: pedidos numa tabela dinamica e WhatsApp pelo /messaging. Vazio = modo local (arquivo).
  sCoreUrl: String(process.env.CORE_URL || '').trim().replace(/\/$/, ''),
  sCoreKey: process.env.CORE_API_MASTER_KEY || '',
  sCoreWorkspaceId: process.env.CORE_WORKSPACE_ID || '',
  sCoreChannelId: process.env.CORE_WHATSAPP_CHANNEL_ID || '',
  // Seu WhatsApp, para receber o aviso de pedido novo pago (opcional).
  sOwnerPhone: process.env.OWNER_WHATSAPP || '',
  sTimeZone: process.env.TIME_ZONE || 'America/Sao_Paulo',
};
const bCore = Boolean(objEnv.sCoreUrl && objEnv.sCoreKey && objEnv.sCoreWorkspaceId);

// ---------- Configuracao editavel no painel ----------

const DEFAULT_CONFIG = {
  // preco = ((G * dPricePerGram + H * dKwhPerHour * dKwhPrice) * (1 + dLoss)) / (1 - dMargin)
  dPricePerGram: 0.17,
  dKwhPerHour: 0.11,
  dKwhPrice: 1.5,
  dLoss: 0.4,
  dMargin: 0.5,
  // O fatiador gasta mais que o volume das pecas. O grosso vem das trocas de cor: em cada camada
  // com k cores o Bambu troca k-1 vezes, e cada troca purga filamento e leva tempo.
  // Placa de exemplo: 99 g de modelo, 25 trocas. Bambu: 96 g -> 132,41 g.
  dLayerHeight: 0.2,
  dPurgePerSwap: 1.2,
  dSecondsPerSwap: 60,
  // Brim, suporte, primeira camada.
  dMaterialExtra: 0.05,
  // Velocidade imprimindo, sem contar as trocas de cor.
  dPrintGramsPerHour: 25,
  // Prazo: cada dHoursPerDay horas ocupa 1 dia, mais iExtraDays de folga (12 h = 2 + 1 = 3 dias).
  dHoursPerDay: 6,
  iExtraDays: 1,
  // Quantos pedidos voce produz ao mesmo tempo.
  iCapacity: 1,
  iLeadDays: 1,
  iScheduleDays: 45,
  iHoldMinutes: 60,
  lisClosedDates: [],
  // Filamentos que voce tem: o cliente so escolhe entre estas cores.
  lisPalette: [
    { sName: 'Branco', sHex: '#f1efe9' },
    { sName: 'Cinza claro', sHex: '#bdb8ad' },
    { sName: 'Cinza escuro', sHex: '#62656c' },
    { sName: 'Preto', sHex: '#26262a' },
    { sName: 'Vermelho', sHex: '#e8412c' },
    { sName: 'Laranja', sHex: '#f08a24' },
    { sName: 'Azul', sHex: '#1f8fe0' },
    { sName: 'Azul claro', sHex: '#5b9bd5' },
    { sName: 'Verde', sHex: '#25a55f' },
    { sName: 'Roxo', sHex: '#8a4fd8' },
  ],
  lisStages: [
    { sKey: 'aguardando_pagamento', sLabel: 'Aguardando pagamento', sColor: '#9e9e9e', bNotify: false, sMessage: '' },
    { sKey: 'fila', sLabel: 'Na fila', sColor: '#7b61ff', bNotify: false, sMessage: '📋 Olá {nome}! Seu pedido #{numero} está na fila. Produção de {inicio} a {entrega}.' },
    { sKey: 'producao', sLabel: 'Em produção', sColor: '#f57c00', bNotify: true, sMessage: '🛠️ Olá {nome}! Seu troféu "{titulo}" (pedido #{numero}) entrou em produção. Previsão de ficar pronto: {entrega}.' },
    { sKey: 'pronto', sLabel: 'Pronto', sColor: '#1976d2', bNotify: true, sMessage: '🎉 {nome}, seu troféu "{titulo}" (pedido #{numero}) está pronto! Responda esta mensagem para combinar a retirada ou o envio.' },
    { sKey: 'entregue', sLabel: 'Entregue', sColor: '#388e3c', bNotify: true, sMessage: '✅ Pedido #{numero} entregue. Obrigado e boas corridas! 🏃' },
    { sKey: 'cancelado', sLabel: 'Cancelado', sColor: '#d32f2f', bNotify: true, sMessage: '❌ Seu pedido #{numero} foi cancelado. Qualquer dúvida, responda esta mensagem.' },
  ],
};

function loadConfig() {
  if (!fs.existsSync(sConfigFile)) return structuredClone(DEFAULT_CONFIG);
  try {
    return { ...structuredClone(DEFAULT_CONFIG), ...JSON.parse(fs.readFileSync(sConfigFile, 'utf8')) };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig(insBody) {
  const insCurrent = loadConfig();
  const insNext = { ...insCurrent };
  for (const sKey of ['dPricePerGram', 'dKwhPerHour', 'dKwhPrice', 'dLoss', 'dMargin', 'dMaterialExtra', 'dLayerHeight', 'dPurgePerSwap', 'dSecondsPerSwap', 'dPrintGramsPerHour', 'dHoursPerDay']) {
    if (insBody[sKey] !== undefined) {
      const dValue = Number(insBody[sKey]);
      if (!Number.isFinite(dValue) || dValue < 0) throw httpError(400, `Valor inválido em ${sKey}.`);
      insNext[sKey] = dValue;
    }
  }
  for (const sKey of ['iExtraDays', 'iCapacity', 'iLeadDays', 'iScheduleDays', 'iHoldMinutes']) {
    if (insBody[sKey] !== undefined) {
      const iValue = Math.round(Number(insBody[sKey]));
      if (!Number.isFinite(iValue) || iValue < 0 || iValue > 365) throw httpError(400, `Valor inválido em ${sKey}.`);
      insNext[sKey] = iValue;
    }
  }
  if (insNext.dMargin >= 1) throw httpError(400, 'A margem precisa ser menor que 1 (ex.: 0.5 = 50%).');
  if (insNext.dHoursPerDay <= 0 || insNext.dPrintGramsPerHour <= 0) throw httpError(400, 'Horas por dia e velocidade precisam ser maiores que zero.');
  if (insNext.dLayerHeight < 0.05 || insNext.dLayerHeight > 1) throw httpError(400, 'Altura de camada entre 0.05 e 1 mm.');
  if (Array.isArray(insBody.lisPalette)) {
    const lisPalette = [];
    for (const insColor of insBody.lisPalette) {
      const sName = String(insColor?.sName || '').trim().slice(0, 30);
      const sHex = String(insColor?.sHex || '').trim().toLowerCase();
      if (!sName || !/^#[0-9a-f]{6}$/.test(sHex)) throw httpError(400, 'Cada cor precisa de nome e de um código como #ff0000.');
      // bActive false = acabou o filamento: some do site, mas continua cadastrada.
      if (!lisPalette.some((insItem) => insItem.sHex === sHex)) lisPalette.push({ sName, sHex, bActive: insColor.bActive !== false });
    }
    if (lisPalette.filter((insItem) => insItem.bActive).length < 2) throw httpError(400, 'Deixe pelo menos 2 cores disponíveis no site.');
    insNext.lisPalette = lisPalette.slice(0, 30);
  }
  if (insNext.iCapacity < 1) throw httpError(400, 'A capacidade mínima é 1 pedido por vez.');
  if (Array.isArray(insBody.lisClosedDates)) insNext.lisClosedDates = insBody.lisClosedDates.filter((sDate) => /^\d{4}-\d{2}-\d{2}$/.test(sDate));
  if (Array.isArray(insBody.lisStages)) {
    // So textos e avisos mudam; as etapas em si sao fixas porque a agenda depende delas.
    insNext.lisStages = insCurrent.lisStages.map((insStage) => {
      const insEdit = insBody.lisStages.find((insItem) => insItem.sKey === insStage.sKey) || {};
      return {
        ...insStage,
        sLabel: String(insEdit.sLabel ?? insStage.sLabel).slice(0, 40) || insStage.sLabel,
        bNotify: insEdit.bNotify === undefined ? insStage.bNotify : insEdit.bNotify === true,
        sMessage: String(insEdit.sMessage ?? insStage.sMessage).slice(0, 1000),
      };
    });
  }
  fs.mkdirSync(sDataDir, { recursive: true });
  fs.writeFileSync(sConfigFile, JSON.stringify(insNext, null, 2));
  return insNext;
}

// ---------- Utilidades ----------

function httpError(iStatus, sMessage) {
  return Object.assign(new Error(sMessage), { iStatus });
}

function sendJson(objRes, iStatus, objBody) {
  objRes.writeHead(iStatus, { 'Content-Type': 'application/json; charset=utf-8' });
  objRes.end(JSON.stringify(objBody));
}

function readJsonBody(objReq) {
  return new Promise((fnResolve, fnReject) => {
    const lisChunks = [];
    let iSize = 0;
    objReq.on('data', (objChunk) => {
      iSize += objChunk.length;
      if (iSize > 200 * 1024 * 1024) {
        fnReject(httpError(413, 'O pedido ficou grande demais. Tente um formato menor ou desative as ruas.'));
        objReq.destroy();
        return;
      }
      lisChunks.push(objChunk);
    });
    objReq.on('end', () => {
      try {
        fnResolve(lisChunks.length ? JSON.parse(Buffer.concat(lisChunks).toString('utf8')) : {});
      } catch {
        fnReject(httpError(400, 'Não foi possível ler os dados enviados.'));
      }
    });
    // A pessoa fechou a pagina ou a conexao caiu no meio do envio: nao e falha do servidor.
    objReq.on('error', () => fnReject(httpError(400, 'A conexão caiu durante o envio. Tente de novo.')));
  });
}

// Datas sempre como 'AAAA-MM-DD' no fuso da loja.
function todayDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: objEnv.sTimeZone }).format(new Date());
}

function addDays(sDate, iDays) {
  const objDate = new Date(`${sDate}T12:00:00Z`);
  objDate.setUTCDate(objDate.getUTCDate() + iDays);
  return objDate.toISOString().slice(0, 10);
}

function formatDate(sDate) {
  if (!sDate) return '';
  const [sYear, sMonth, sDay] = sDate.split('-');
  return `${sDay}/${sMonth}/${sYear}`;
}

function formatMoney(dValue) {
  return `R$ ${Number(dValue || 0).toFixed(2).replace('.', ',')}`;
}

// WhatsApp com DDI: numeros brasileiros de 10 ou 11 digitos ganham o 55.
function normalizePhone(sPhone) {
  const sDigits = String(sPhone || '').replace(/\D/g, '');
  return sDigits.length === 10 || sDigits.length === 11 ? `55${sDigits}` : sDigits;
}

// Uma operacao de cada vez nos pedidos, para duas pessoas nao pegarem a mesma vaga.
let objQueue = Promise.resolve();
function withLock(fnTask) {
  const objRun = objQueue.then(fnTask, fnTask);
  objQueue = objRun.catch(() => {});
  return objRun;
}

// ---------- Preco e prazo ----------

// Volume (mm3) e altura (Z de impressao) de um STL binario.
function getStlInfo(objBuffer) {
  if (objBuffer.length < 84) return { dVolume: 0, dMinZ: 0, dMaxZ: 0 };
  const iTriangles = objBuffer.readUInt32LE(80);
  if (84 + iTriangles * 50 > objBuffer.length) throw httpError(400, 'Arquivo STL do modelo está incompleto.');
  let dVolume = 0;
  let dMinZ = Infinity;
  let dMaxZ = -Infinity;
  for (let t = 0; t < iTriangles; t++) {
    const iBase = 84 + t * 50 + 12;
    const lisV = [];
    for (let i = 0; i < 9; i++) lisV.push(objBuffer.readFloatLE(iBase + i * 4));
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = lisV;
    dVolume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    dMinZ = Math.min(dMinZ, az, bz, cz);
    dMaxZ = Math.max(dMaxZ, az, bz, cz);
  }
  return { dVolume: Math.abs(dVolume), dMinZ: iTriangles ? dMinZ : 0, dMaxZ: iTriangles ? dMaxZ : 0 };
}

// Trocas de filamento: as pecas separadas ficam apoiadas na mesa (cada grupo comeca em Z 0) e sao
// impressas juntas; em cada camada com k cores o Bambu troca k-1 vezes. Igual a countSwaps no app.js.
function countSwaps(lisParts, dLayerHeight) {
  const objGroupMin = {};
  for (const insPart of lisParts) objGroupMin[insPart.sGroup] = Math.min(objGroupMin[insPart.sGroup] ?? Infinity, insPart.dMinZ);
  const lisRanges = lisParts.map((insPart) => ({ dFrom: insPart.dMinZ - objGroupMin[insPart.sGroup], dTo: insPart.dMaxZ - objGroupMin[insPart.sGroup], sColor: insPart.sColor.toLowerCase() }));
  const dTop = Math.max(0, ...lisRanges.map((insRange) => insRange.dTo));
  let iSwaps = 0;
  for (let dZ = dLayerHeight / 2; dZ < dTop; dZ += dLayerHeight) {
    const objColors = new Set(lisRanges.filter((insRange) => dZ >= insRange.dFrom && dZ <= insRange.dTo).map((insRange) => insRange.sColor));
    iSwaps += Math.max(0, objColors.size - 1);
  }
  return iSwaps;
}

// dModelGrams = peso das pecas pelo volume; iSwaps = trocas de filamento (countSwaps).
function getDays(dHours, insConfig = loadConfig()) {
  return Math.max(1, Math.ceil(dHours / insConfig.dHoursPerDay) + insConfig.iExtraDays);
}

// Carrinho: cada placa e uma impressao separada e ocupa seus proprios dias (6 h = 1 dia);
// a folga (iExtraDays) entra uma vez so no fim. Ex.: 3 placas de 5 h = 1 + 1 + 1 + 1 = 4 dias.
function getCartDays(lisHours, insConfig = loadConfig()) {
  const iPrint = lisHours.reduce((iSum, dHours) => iSum + Math.max(1, Math.ceil(dHours / insConfig.dHoursPerDay)), 0);
  return Math.max(1, iPrint + insConfig.iExtraDays);
}

function getActivePalette(insConfig = loadConfig()) {
  return insConfig.lisPalette.filter((insColor) => insColor.bActive !== false);
}

function getQuote(dModelGrams, iSwaps, insConfig = loadConfig()) {
  const dPrinted = dModelGrams * (1 + insConfig.dMaterialExtra);
  const dGrams = dPrinted + iSwaps * insConfig.dPurgePerSwap;
  const dHours = dPrinted / insConfig.dPrintGramsPerHour + (iSwaps * insConfig.dSecondsPerSwap) / 3600;
  const dCost = dGrams * insConfig.dPricePerGram + dHours * insConfig.dKwhPerHour * insConfig.dKwhPrice;
  const dPrice = Math.round((dCost * (1 + insConfig.dLoss)) / (1 - insConfig.dMargin));
  const iDays = getDays(dHours, insConfig);
  return { dModelGrams: Math.round(dModelGrams), iSwaps, dGrams: Math.round(dGrams), dHours: Math.round(dHours * 10) / 10, dPrice: Math.max(1, dPrice), iDays: Math.max(1, iDays) };
}

// ---------- Agenda por capacidade ----------

function isOccupying(insOrder, iNow = Date.now()) {
  if (insOrder.sStage === 'cancelado') return false;
  if (insOrder.sStage === 'aguardando_pagamento') return Date.parse(insOrder.sHoldUntil || 0) > iNow;
  return true;
}

function getOccupancy(lisOrders, sExcludeId) {
  const objCount = new Map();
  for (const insOrder of lisOrders) {
    if (insOrder.sId === sExcludeId || !isOccupying(insOrder) || !insOrder.sStartDate) continue;
    for (let sDate = insOrder.sStartDate; sDate <= insOrder.sEndDate; sDate = addDays(sDate, 1)) {
      objCount.set(sDate, (objCount.get(sDate) || 0) + 1);
    }
  }
  return objCount;
}

// Um dia serve de inicio se todos os dias do prazo tem vaga.
function getAgenda(iDays, lisOrders, insConfig = loadConfig()) {
  const objCount = getOccupancy(lisOrders);
  const objClosed = new Set(insConfig.lisClosedDates);
  const sToday = todayDate();
  const lisDays = [];
  for (let i = insConfig.iLeadDays; i < insConfig.iLeadDays + insConfig.iScheduleDays; i++) {
    const sDate = addDays(sToday, i);
    let bAvailable = true;
    for (let k = 0; k < iDays; k++) {
      const sDay = addDays(sDate, k);
      if (objClosed.has(sDay) || (objCount.get(sDay) || 0) >= insConfig.iCapacity) {
        bAvailable = false;
        break;
      }
    }
    lisDays.push({ sDate, sEndDate: addDays(sDate, iDays - 1), bAvailable, iBusy: objCount.get(sDate) || 0 });
  }
  return { iDays, iCapacity: insConfig.iCapacity, lisDays };
}

// ---------- Core do FlowGB (tabela dinamica + WhatsApp) ----------

const CORE_TABLE_NAME = 'Encomendas Rota3D';
const CORE_TABLE_FIELDS = [
  { name: 'numero', label: 'Número', type: 'number', required: true },
  { name: 'cliente', label: 'Cliente', type: 'string', required: true },
  { name: 'telefone', label: 'WhatsApp', type: 'string', required: true },
  { name: 'titulo', label: 'Título da placa', type: 'string', required: false },
  { name: 'etapa', label: 'Etapa', type: 'string', required: true },
  { name: 'valor', label: 'Valor (R$)', type: 'number', required: true },
  { name: 'inicio', label: 'Início da produção', type: 'date', required: false },
  { name: 'fim', label: 'Pronto até', type: 'date', required: false },
  { name: 'dias', label: 'Dias de prazo', type: 'number', required: false },
  { name: 'horas', label: 'Horas de impressão', type: 'number', required: false },
  { name: 'gramas', label: 'Gramas de filamento', type: 'number', required: false },
  { name: 'pagamento', label: 'Pagamento', type: 'string', required: false },
  { name: 'comprovante', label: 'Comprovante', type: 'string', required: false },
  { name: 'observacao', label: 'Observação', type: 'string', required: false },
  { name: 'dados', label: 'Dados do sistema (não editar)', type: 'string', required: false },
];

async function coreFetch(sPath, insOptions = {}) {
  const objResponse = await fetch(`${objEnv.sCoreUrl}/api/core/v1${sPath}`, {
    method: insOptions.sMethod || 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Core-Key': objEnv.sCoreKey, 'X-Workspace-Id': objEnv.sCoreWorkspaceId },
    body: insOptions.insBody ? JSON.stringify(insOptions.insBody) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const sText = await objResponse.text();
  let insData = null;
  try {
    insData = sText ? JSON.parse(sText) : null;
  } catch {
    insData = sText;
  }
  if (!objResponse.ok) throw httpError(objResponse.status >= 500 ? 502 : objResponse.status, `Core FlowGB: ${insData?.error || insData?.message || objResponse.status}`);
  return insData;
}

let sCoreTableId = '';
async function getCoreTableId() {
  if (sCoreTableId) return sCoreTableId;
  const lisTables = await coreFetch('/dynamic-tables');
  const insTable = (Array.isArray(lisTables) ? lisTables : []).find((insItem) => insItem.name === CORE_TABLE_NAME);
  if (insTable) return (sCoreTableId = insTable.id);
  const insCreated = await coreFetch('/dynamic-tables', {
    sMethod: 'POST',
    insBody: { name: CORE_TABLE_NAME, description: 'Pedidos do site Rota3D (placas 3D de corrida). Gerada pelo Rota3D.', fields: JSON.stringify(CORE_TABLE_FIELDS) },
  });
  return (sCoreTableId = insCreated.id);
}

function toCoreRecord(insOrder) {
  return {
    numero: insOrder.iNumber,
    cliente: insOrder.insCustomer.sName,
    telefone: insOrder.insCustomer.sPhone,
    titulo: insOrder.insModel.sTitle,
    etapa: insOrder.sStage,
    valor: insOrder.dPrice,
    inicio: insOrder.sStartDate,
    fim: insOrder.sEndDate,
    dias: insOrder.iDays,
    horas: insOrder.dHours,
    gramas: insOrder.dGrams,
    pagamento: insOrder.insPayment.sStatus,
    comprovante: insOrder.insPayment.sReceiptUrl || '',
    observacao: insOrder.sNotes,
    dados: JSON.stringify({ ...insOrder, sRecordId: undefined }),
  };
}

// Armazenamento: tabela dinamica no core ou data/orders.json.
const objStore = {
  async list() {
    if (!bCore) {
      if (!fs.existsSync(sOrdersFile)) return [];
      return JSON.parse(fs.readFileSync(sOrdersFile, 'utf8'));
    }
    const lisRecords = await coreFetch(`/dynamic-records/${await getCoreTableId()}`);
    return (Array.isArray(lisRecords) ? lisRecords : [])
      .map((insRecord) => {
        try {
          const insData = typeof insRecord.data === 'string' ? JSON.parse(insRecord.data) : insRecord.data;
          const insOrder = JSON.parse(insData.dados);
          // A etapa pode ter sido mudada direto no painel do FlowGB.
          if (insData.etapa && loadConfig().lisStages.some((insStage) => insStage.sKey === insData.etapa)) insOrder.sStage = insData.etapa;
          return { ...insOrder, sRecordId: insRecord.id };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  },
  async save(insOrder) {
    if (!bCore) {
      const lisOrders = await objStore.list();
      const iIndex = lisOrders.findIndex((insItem) => insItem.sId === insOrder.sId);
      if (iIndex >= 0) lisOrders[iIndex] = insOrder;
      else lisOrders.push(insOrder);
      fs.mkdirSync(sDataDir, { recursive: true });
      fs.writeFileSync(sOrdersFile, JSON.stringify(lisOrders, null, 2));
      return insOrder;
    }
    const insBody = { data: toCoreRecord(insOrder) };
    if (insOrder.sRecordId) await coreFetch(`/dynamic-records/record/${insOrder.sRecordId}`, { sMethod: 'PUT', insBody });
    else insOrder.sRecordId = (await coreFetch(`/dynamic-records/${await getCoreTableId()}`, { sMethod: 'POST', insBody })).id;
    return insOrder;
  },
};

async function findOrder(sId) {
  return (await objStore.list()).find((insItem) => insItem.sId === sId) || null;
}

// No core, "online" so quer dizer que a sessao esta aberta (inclusive esperando o QR);
// conectado de verdade e status "connected", ja com o numero.
function isChannelConnected(insChannel) {
  return insChannel.status === 'connected' || (insChannel.provider === 'cloud' && insChannel.online);
}

async function getCoreChannelId() {
  if (objEnv.sCoreChannelId) return objEnv.sCoreChannelId;
  const lisChannels = await coreFetch('/messaging/channels');
  const insChannel = lisChannels.find(isChannelConnected);
  if (!insChannel) throw httpError(409, 'Nenhum WhatsApp conectado. Conecte um número no painel, aba WhatsApp.');
  return insChannel.id;
}

// Envia texto no WhatsApp. Sem core configurado, so registra no terminal.
async function sendWhatsApp(sPhone, sText) {
  const sTo = normalizePhone(sPhone);
  if (!bCore) {
    console.log(`[WhatsApp simulado] para ${sTo}:\n${sText}\n`);
    return { bSent: false, sInfo: 'simulado (core não configurado)' };
  }
  try {
    await coreFetch('/messaging/messages', { sMethod: 'POST', insBody: { channelId: await getCoreChannelId(), to: sTo, type: 'text', text: sText } });
    return { bSent: true, sInfo: 'enviado' };
  } catch (objError) {
    console.error('Falha ao enviar WhatsApp:', objError.message);
    return { bSent: false, sInfo: objError.message };
  }
}

function fillMessage(sTemplate, insOrder) {
  const objValues = {
    nome: insOrder.insCustomer.sName.split(' ')[0],
    numero: insOrder.iNumber,
    titulo: insOrder.insModel.sTitle || 'sua placa',
    valor: formatMoney(insOrder.dPrice),
    inicio: formatDate(insOrder.sStartDate),
    entrega: formatDate(insOrder.sEndDate),
    link: `${objEnv.sPublicUrl}/pedido.html?id=${insOrder.sId}`,
  };
  return sTemplate.replace(/\{(\w+)\}/g, (sAll, sKey) => (objValues[sKey] !== undefined ? String(objValues[sKey]) : sAll));
}

// ---------- InfinitePay ----------

// Mesmo cabecalho de navegador que o FlowGB usa: a InfinitePay bloqueia pedidos que nao parecem de navegador.
const INFINITEPAY_HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept-Language': 'pt-BR,pt;q=0.9',
  Origin: 'https://checkout.infinitepay.io',
  Referer: 'https://checkout.infinitepay.io/',
};

async function infinitePay(sPath, insBody) {
  const objResponse = await fetch(`https://api.checkout.infinitepay.io${sPath}`, {
    method: 'POST',
    headers: INFINITEPAY_HEADERS,
    body: JSON.stringify(insBody),
    signal: AbortSignal.timeout(15000),
  });
  const insData = await objResponse.json().catch(() => ({}));
  if (!objResponse.ok) throw httpError(502, `InfinitePay recusou (${objResponse.status}): ${insData.message || insData.error || ''}`.trim());
  return insData;
}

async function createCheckout(insOrder) {
  const insBody = {
    handle: objEnv.sInfinitePayHandle,
    order_nsu: insOrder.sId,
    items: (insOrder.lisItems || [{ dPrice: insOrder.dPrice, insModel: insOrder.insModel }]).map((insItem) => ({
      quantity: 1,
      price: Math.round(insItem.dPrice * 100),
      description: `Placa 3D - ${insItem.insModel.sTitle || 'corrida'} (pedido #${insOrder.iNumber})`.slice(0, 180),
    })),
    redirect_url: `${objEnv.sPublicUrl}/pedido.html?id=${insOrder.sId}`,
  };
  // A InfinitePay so chama o webhook em endereco publico com https.
  if (objEnv.sPublicUrl.startsWith('https://')) insBody.webhook_url = `${objEnv.sPublicUrl}/api/webhook/infinitepay`;
  const insData = await infinitePay('/links', insBody);
  const sUrl = insData.url || insData.checkout_url;
  if (!sUrl) throw httpError(502, 'A InfinitePay não devolveu o link de pagamento.');
  return sUrl;
}

// Webhook e volta do pagamento ao mesmo tempo nao podem confirmar duas vezes.
const objConfirming = new Map();
function confirmPayment(sId, insHint = {}) {
  if (objConfirming.has(sId)) return objConfirming.get(sId);
  const objJob = (async () => {
    const insOrder = await findOrder(sId);
    if (!insOrder) throw httpError(404, 'Pedido não encontrado.');
    if (insOrder.insPayment.sStatus === 'pago') return insOrder;
    let insConfirmed;
    if (insHint.bMock) {
      insConfirmed = { paid: true, capture_method: 'pix', transaction_nsu: `teste-${Date.now()}`, receipt_url: '' };
    } else {
      if (!objEnv.sInfinitePayHandle) return insOrder;
      insConfirmed = await infinitePay('/payment_check', {
        handle: objEnv.sInfinitePayHandle,
        order_nsu: insOrder.sId,
        transaction_nsu: insHint.transaction_nsu || undefined,
        slug: insHint.slug || insHint.invoice_slug || undefined,
      });
    }
    const bPaid = insConfirmed.paid === true || String(insConfirmed.status || '').toLowerCase() === 'paid';
    if (!bPaid) return insOrder;
    return withLock(async () => {
      const insFresh = (await findOrder(sId)) || insOrder;
      if (insFresh.insPayment.sStatus === 'pago') return insFresh;
      // Pagou depois que a reserva expirou e alguem pegou a vaga: aceita e avisa no painel.
      if (insFresh.sStage === 'aguardando_pagamento' && !isOccupying(insFresh)) {
        const objCount = getOccupancy(await objStore.list(), insFresh.sId);
        const insConfig = loadConfig();
        for (let sDate = insFresh.sStartDate; sDate <= insFresh.sEndDate; sDate = addDays(sDate, 1)) {
          if ((objCount.get(sDate) || 0) >= insConfig.iCapacity) insFresh.bConflict = true;
        }
      }
      insFresh.insPayment = {
        ...insFresh.insPayment,
        sStatus: 'pago',
        sPaidAt: new Date().toISOString(),
        sCaptureMethod: String(insConfirmed.capture_method || ''),
        sTransactionNsu: String(insConfirmed.transaction_nsu || insHint.transaction_nsu || ''),
        sReceiptUrl: String(insConfirmed.receipt_url || insHint.receipt_url || ''),
      };
      if (insFresh.sStage === 'aguardando_pagamento') insFresh.sStage = 'fila';
      const sMethod = insFresh.insPayment.sCaptureMethod === 'pix' ? ' via Pix' : insFresh.insPayment.sCaptureMethod === 'credit_card' ? ' no cartão' : '';
      const sText = [
        `✅ Pagamento confirmado${sMethod}! Recebemos ${formatMoney(insFresh.dPrice)} pelo pedido #${insFresh.iNumber} (${insFresh.insModel.sTitle || 'placa 3D'}).`,
        `Produção: ${formatDate(insFresh.sStartDate)} a ${formatDate(insFresh.sEndDate)}.`,
        insFresh.insPayment.sReceiptUrl ? `Comprovante: ${insFresh.insPayment.sReceiptUrl}` : '',
        `Acompanhe seu pedido: ${objEnv.sPublicUrl}/pedido.html?id=${insFresh.sId}`,
      ].filter(Boolean).join('\n');
      const insResult = await sendWhatsApp(insFresh.insCustomer.sPhone, sText);
      insFresh.lisHistory.push({ sStage: insFresh.sStage, sAt: new Date().toISOString(), sEvent: 'pagamento confirmado', sWhatsApp: insResult.sInfo });
      await objStore.save(insFresh);
      if (objEnv.sOwnerPhone) {
        await sendWhatsApp(objEnv.sOwnerPhone, `🆕 Pedido #${insFresh.iNumber} pago: ${insFresh.insCustomer.sName}, ${formatMoney(insFresh.dPrice)}, produção ${formatDate(insFresh.sStartDate)} a ${formatDate(insFresh.sEndDate)}.${insFresh.bConflict ? '\n⚠️ A data já estava lotada, confira a agenda.' : ''}`);
      }
      return insFresh;
    });
  })().finally(() => objConfirming.delete(sId));
  objConfirming.set(sId, objJob);
  return objJob;
}

// ---------- Pedidos ----------

function toPublicOrder(insOrder) {
  const insStage = loadConfig().lisStages.find((insItem) => insItem.sKey === insOrder.sStage);
  return {
    sId: insOrder.sId,
    iNumber: insOrder.iNumber,
    sCreatedAt: insOrder.sCreatedAt,
    sStage: insOrder.sStage,
    sStageLabel: insStage ? insStage.sLabel : insOrder.sStage,
    sTitle: insOrder.insModel.sTitle,
    sCustomerName: insOrder.insCustomer.sName,
    sStartDate: insOrder.sStartDate,
    sEndDate: insOrder.sEndDate,
    iDays: insOrder.iDays,
    dPrice: insOrder.dPrice,
    sPaymentStatus: insOrder.insPayment.sStatus,
    sCheckoutUrl: insOrder.insPayment.sStatus === 'pago' || insOrder.sStage === 'cancelado' ? '' : insOrder.insPayment.sCheckoutUrl,
    sReceiptUrl: insOrder.insPayment.sReceiptUrl,
    bHoldExpired: insOrder.sStage === 'aguardando_pagamento' && !isOccupying(insOrder),
    bHasPreview: insOrder.lisFiles.includes('preview.png'),
    lisItems: (insOrder.lisItems || []).map((insItem) => ({
      iIndex: insItem.iIndex,
      sTitle: insItem.insModel.sTitle,
      sDimensions: insItem.insModel.sDimensions,
      dPrice: insItem.dPrice,
      bHasPreview: insItem.lisFiles.includes(`p${insItem.iIndex}-preview.png`),
    })),
    bMockPayment: !objEnv.sInfinitePayHandle,
  };
}

const MAX_CART_ITEMS = 5;

function cleanModel(insModel = {}) {
  return {
    sTitle: String(insModel.sTitle || '').slice(0, 80),
    sRunnerName: String(insModel.sRunnerName || '').slice(0, 80),
    sRunDate: String(insModel.sRunDate || '').slice(0, 40),
    sPreset: String(insModel.sPreset || '').slice(0, 30),
    sDimensions: String(insModel.sDimensions || '').slice(0, 60),
  };
}

// Uma placa do carrinho: le as STL (preco pelo volume real, nunca pelo valor do navegador),
// confere as cores na paleta e conta as trocas de cor.
function readCartItem(insItem, iIndex, insConfig) {
  const insModel = insItem.insModel || {};
  const objPartColors = insModel.objPartColors && typeof insModel.objPartColors === 'object' ? insModel.objPartColors : {};
  const sPrefix = `p${iIndex + 1}-`;
  const lisFiles = [];
  const lisParts = [];
  let dVolume = 0;
  for (const insFile of Array.isArray(insItem.lisFiles) ? insItem.lisFiles : []) {
    const sBaseName = path.basename(String(insFile.sName || '')).replace(/[^a-z0-9_.-]/gi, '_');
    if (!/\.(stl|3mf|png)$/i.test(sBaseName)) continue;
    const objBuffer = Buffer.from(String(insFile.sBase64 || ''), 'base64');
    if (/\.stl$/i.test(sBaseName)) {
      const insInfo = getStlInfo(objBuffer);
      const sHex = String(objPartColors[sBaseName] || '').toLowerCase();
      const insColor = getActivePalette(insConfig).find((insPalette) => insPalette.sHex === sHex);
      if (!insColor) throw httpError(400, 'Uma das cores escolhidas não está mais disponível. Remova a placa do carrinho e monte de novo.');
      dVolume += insInfo.dVolume;
      lisParts.push({ sFile: sPrefix + sBaseName, sGroup: sBaseName.split('-')[0], dMinZ: insInfo.dMinZ, dMaxZ: insInfo.dMaxZ, sColor: insColor.sHex, sColorName: insColor.sName });
    }
    lisFiles.push({ sFileName: sPrefix + sBaseName, objBuffer });
  }
  if (dVolume <= 0) throw httpError(400, `Não foi possível calcular o tamanho da placa ${iIndex + 1}. Remova do carrinho e monte de novo.`);
  const insQuote = getQuote((dVolume / 1000) * 1.24 * 0.45, countSwaps(lisParts, insConfig.dLayerHeight), insConfig);
  return {
    lisFiles,
    insItem: {
      iIndex: iIndex + 1,
      insModel: { ...cleanModel(insModel), lisParts: lisParts.map((insPart) => ({ sFile: insPart.sFile, sColor: insPart.sColor, sColorName: insPart.sColorName })) },
      dModelGrams: insQuote.dModelGrams,
      iSwaps: insQuote.iSwaps,
      dGrams: insQuote.dGrams,
      dHours: insQuote.dHours,
      dPrice: insQuote.dPrice,
      lisFiles: lisFiles.map((insFile) => insFile.sFileName),
    },
  };
}

async function createOrder(objReq, objRes) {
  const insBody = await readJsonBody(objReq);
  const insCustomer = insBody.insCustomer || {};
  const sName = String(insCustomer.sName || '').trim().slice(0, 80);
  const sPhone = String(insCustomer.sPhone || '').trim().slice(0, 30);
  if (sName.length < 3) throw httpError(400, 'Informe seu nome completo.');
  if (sPhone.replace(/\D/g, '').length < 10) throw httpError(400, 'Informe um WhatsApp com DDD.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(insBody.sStartDate || '')) throw httpError(400, 'Escolha o dia na agenda.');
  const lisCart = Array.isArray(insBody.lisItems) ? insBody.lisItems : [];
  if (!lisCart.length) throw httpError(400, 'O carrinho está vazio. Monte uma placa e adicione ao carrinho.');
  if (lisCart.length > MAX_CART_ITEMS) throw httpError(400, `Cabem até ${MAX_CART_ITEMS} placas por pedido.`);

  const insConfig = loadConfig();
  const lisRead = lisCart.map((insItem, i) => readCartItem(insItem, i, insConfig));
  const lisItems = lisRead.map((insRead) => insRead.insItem);
  const lisFiles = lisRead.flatMap((insRead) => insRead.lisFiles);
  // As placas sao impressas uma depois da outra: o prazo sai da soma das horas.
  const dHours = Math.round(lisItems.reduce((dSum, insItem) => dSum + insItem.dHours, 0) * 10) / 10;
  const iDays = getCartDays(lisItems.map((insItem) => insItem.dHours), insConfig);
  const sTitles = lisItems.map((insItem) => insItem.insModel.sTitle || 'placa').join(', ');

  const insOrder = await withLock(async () => {
    const lisOrders = await objStore.list();
    const insDay = getAgenda(iDays, lisOrders, insConfig).lisDays.find((insItem) => insItem.sDate === insBody.sStartDate);
    if (!insDay || !insDay.bAvailable) throw httpError(409, 'Essa data acabou de ser ocupada. Escolha outro dia na agenda.');
    const sId = crypto.randomUUID();
    const sOrderDir = path.join(sDataDir, 'orders', sId);
    fs.mkdirSync(sOrderDir, { recursive: true });
    for (const insFile of lisFiles) fs.writeFileSync(path.join(sOrderDir, insFile.sFileName), insFile.objBuffer);
    // A previa da primeira placa vira a capa do pedido (cartao do Kanban, pagina do pedido).
    const insCover = lisFiles.find((insFile) => insFile.sFileName === 'p1-preview.png');
    if (insCover) fs.writeFileSync(path.join(sOrderDir, 'preview.png'), insCover.objBuffer);
    const insNew = {
      sId,
      iNumber: lisOrders.reduce((iMax, insItem) => Math.max(iMax, insItem.iNumber || 0), 1000) + 1,
      sCreatedAt: new Date().toISOString(),
      sStage: 'aguardando_pagamento',
      sHoldUntil: new Date(Date.now() + insConfig.iHoldMinutes * 60000).toISOString(),
      sStartDate: insDay.sDate,
      sEndDate: insDay.sEndDate,
      iDays,
      dHours,
      dGrams: lisItems.reduce((dSum, insItem) => dSum + insItem.dGrams, 0),
      dModelGrams: lisItems.reduce((dSum, insItem) => dSum + insItem.dModelGrams, 0),
      iSwaps: lisItems.reduce((iSum, insItem) => iSum + insItem.iSwaps, 0),
      dPrice: lisItems.reduce((dSum, insItem) => dSum + insItem.dPrice, 0),
      // Resumo para mensagens e para a tabela do core; o detalhe de cada placa fica em lisItems.
      insModel: {
        ...lisItems[0].insModel,
        sTitle: (lisItems.length > 1 ? `${lisItems.length} placas: ${sTitles}` : lisItems[0].insModel.sTitle).slice(0, 80),
      },
      lisItems,
      insCustomer: { sName, sPhone },
      sNotes: String(insBody.sNotes || '').slice(0, 500),
      lisFiles: [...(insCover ? ['preview.png'] : []), ...lisFiles.map((insFile) => insFile.sFileName)],
      insPayment: { sStatus: 'pendente', sCheckoutUrl: '' },
      lisHistory: [{ sStage: 'aguardando_pagamento', sAt: new Date().toISOString(), sEvent: `pedido criado (${lisItems.length} placa${lisItems.length > 1 ? 's' : ''})` }],
    };
    return objStore.save(insNew);
  });

  if (!objEnv.sInfinitePayHandle) return sendJson(objRes, 201, { sId: insOrder.sId, sRedirectUrl: `/pedido.html?id=${insOrder.sId}` });
  try {
    insOrder.insPayment.sCheckoutUrl = await createCheckout(insOrder);
    await withLock(() => objStore.save(insOrder));
  } catch (objError) {
    console.error('Erro ao criar link da InfinitePay:', objError.message);
    // O pedido fica guardado; a pagina do pedido mostra o erro e deixa tentar de novo.
    return sendJson(objRes, 201, { sId: insOrder.sId, sRedirectUrl: `/pedido.html?id=${insOrder.sId}` });
  }
  sendJson(objRes, 201, { sId: insOrder.sId, sRedirectUrl: insOrder.insPayment.sCheckoutUrl });
}

// Gera o link de novo (falhou antes ou a pessoa voltou depois que a reserva expirou).
async function retryCheckout(sId) {
  return withLock(async () => {
    const insOrder = await findOrder(sId);
    if (!insOrder) throw httpError(404, 'Pedido não encontrado.');
    if (insOrder.insPayment.sStatus === 'pago' || insOrder.sStage !== 'aguardando_pagamento') return insOrder;
    const insConfig = loadConfig();
    if (!isOccupying(insOrder)) {
      const objCount = getOccupancy(await objStore.list(), insOrder.sId);
      for (let sDate = insOrder.sStartDate; sDate <= insOrder.sEndDate; sDate = addDays(sDate, 1)) {
        if ((objCount.get(sDate) || 0) >= insConfig.iCapacity) throw httpError(409, 'A reserva expirou e essa data foi ocupada. Monte o pedido de novo e escolha outro dia.');
      }
      insOrder.sHoldUntil = new Date(Date.now() + insConfig.iHoldMinutes * 60000).toISOString();
    }
    if (objEnv.sInfinitePayHandle) insOrder.insPayment.sCheckoutUrl = await createCheckout(insOrder);
    return objStore.save(insOrder);
  });
}

async function moveOrder(sId, sStage) {
  const insConfig = loadConfig();
  const insStage = insConfig.lisStages.find((insItem) => insItem.sKey === sStage);
  if (!insStage) throw httpError(400, 'Etapa inválida.');
  return withLock(async () => {
    const insOrder = await findOrder(sId);
    if (!insOrder) throw httpError(404, 'Pedido não encontrado.');
    if (insOrder.sStage === sStage) return { insOrder, insNotify: null };
    insOrder.sStage = sStage;
    // Terminou antes do previsto: libera os dias que sobraram na agenda.
    if (['pronto', 'entregue'].includes(sStage) && insOrder.sEndDate > todayDate()) {
      insOrder.sEndDate = insOrder.sStartDate > todayDate() ? insOrder.sStartDate : todayDate();
    }
    // Voltou para fila/producao (arrastou errado): ocupa de novo todos os dias do prazo.
    if (['aguardando_pagamento', 'fila', 'producao'].includes(sStage) && insOrder.sStartDate && insOrder.iDays) {
      insOrder.sEndDate = addDays(insOrder.sStartDate, insOrder.iDays - 1);
    }
    let insNotify = null;
    if (insStage.bNotify && insStage.sMessage.trim()) insNotify = await sendWhatsApp(insOrder.insCustomer.sPhone, fillMessage(insStage.sMessage, insOrder));
    insOrder.lisHistory.push({ sStage, sAt: new Date().toISOString(), sEvent: 'movido no painel', sWhatsApp: insNotify ? insNotify.sInfo : 'sem mensagem' });
    await objStore.save(insOrder);
    return { insOrder, insNotify };
  });
}

function isAdmin(objReq) {
  const sPassword = String(objReq.headers['x-admin-password'] || '');
  // Sem ADMIN_PASSWORD configurada o painel fica fechado (senha vazia nao pode abrir).
  if (!objEnv.sAdminPassword || !sPassword) return false;
  const objA = Buffer.from(sPassword);
  const objB = Buffer.from(objEnv.sAdminPassword);
  return objA.length === objB.length && crypto.timingSafeEqual(objA, objB);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.gpx': 'application/gpx+xml',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.stl': 'model/stl',
  '.3mf': 'model/3mf',
};

// Repassa consultas ao Overpass (ruas e agua do OpenStreetMap) com cache em disco.
// O servidor publico fica sem capacidade com frequencia; o cache evita repetir a mesma regiao.
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

async function handleOverpass(objReq, objRes) {
  const insBody = await readJsonBody(objReq);
  const sQuery = String(insBody.sQuery || '');
  if (!sQuery.startsWith('[out:json]') || sQuery.length > 4000) return sendJson(objRes, 400, { sError: 'Consulta de mapa inválida.' });
  const sCacheDir = path.join(sDataDir, 'cache', 'overpass');
  const sCacheFile = path.join(sCacheDir, `${crypto.createHash('sha1').update(sQuery).digest('hex')}.json`);
  if (fs.existsSync(sCacheFile)) {
    objRes.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'hit' });
    return fs.createReadStream(sCacheFile).pipe(objRes);
  }
  const lisErrors = [];
  for (let iAttempt = 0; iAttempt < OVERPASS_ENDPOINTS.length * 2; iAttempt++) {
    const sEndpoint = OVERPASS_ENDPOINTS[iAttempt % OVERPASS_ENDPOINTS.length];
    if (iAttempt >= OVERPASS_ENDPOINTS.length) await new Promise((fnResolve) => setTimeout(fnResolve, 3000));
    try {
      const objResponse = await fetch(sEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Rota3D/1.0 (gerador de trofeus de corrida)' },
        body: new URLSearchParams({ data: sQuery }),
        signal: AbortSignal.timeout(45000),
      });
      const sText = await objResponse.text();
      // Alguns espelhos respondem 200 com uma pagina de erro em XML/HTML.
      if (!objResponse.ok || !sText.trimStart().startsWith('{')) throw new Error(`${objResponse.status} ${sText.slice(0, 80).replace(/\s+/g, ' ')}`);
      fs.mkdirSync(sCacheDir, { recursive: true });
      fs.writeFileSync(sCacheFile, sText);
      objRes.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Cache': 'miss' });
      return objRes.end(sText);
    } catch (objError) {
      lisErrors.push(`${sEndpoint}: ${objError.message}`);
    }
  }
  console.error('Overpass indisponível:', lisErrors);
  sendJson(objRes, 503, { sError: 'O servidor de mapas está sobrecarregado agora. Tente de novo em alguns minutos.', lisDetails: lisErrors });
}

function serveStatic(objRes, sPathname) {
  const sRelative = sPathname === '/' ? 'index.html' : decodeURIComponent(sPathname).replace(/^\/+/, '');
  const sFile = path.normalize(path.join(sPublicDir, sRelative));
  if (!sFile.startsWith(sPublicDir) || !fs.existsSync(sFile) || fs.statSync(sFile).isDirectory()) {
    objRes.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return objRes.end('Página não encontrada');
  }
  objRes.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(sFile).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(sFile).pipe(objRes);
}

const objServer = http.createServer(async (objReq, objRes) => {
  const objUrl = new URL(objReq.url, 'http://localhost');
  const sPath = objUrl.pathname;
  try {
    if (objReq.method === 'GET' && sPath === '/api/config') {
      const insConfig = loadConfig();
      return sendJson(objRes, 200, {
        insPricing: Object.fromEntries(['dPricePerGram', 'dKwhPerHour', 'dKwhPrice', 'dLoss', 'dMargin', 'dMaterialExtra', 'dLayerHeight', 'dPurgePerSwap', 'dSecondsPerSwap', 'dPrintGramsPerHour', 'dHoursPerDay', 'iExtraDays'].map((sKey) => [sKey, insConfig[sKey]])),
        lisPalette: getActivePalette(insConfig).map(({ sName, sHex }) => ({ sName, sHex })),
        bMockPayment: !objEnv.sInfinitePayHandle,
      });
    }
    if (objReq.method === 'GET' && sPath === '/api/agenda') {
      const iDays = Math.min(60, Math.max(1, Number(objUrl.searchParams.get('dias')) || 1));
      return sendJson(objRes, 200, getAgenda(iDays, await objStore.list()));
    }
    if (objReq.method === 'POST' && sPath === '/api/orders') return await createOrder(objReq, objRes);
    if (objReq.method === 'POST' && sPath === '/api/overpass') return await handleOverpass(objReq, objRes);
    if (objReq.method === 'POST' && sPath === '/api/webhook/infinitepay') {
      const insBody = await readJsonBody(objReq).catch(() => ({}));
      sendJson(objRes, 200, { success: true });
      const sId = String(insBody.order_nsu || '');
      // So confia depois de perguntar a propria InfinitePay (confirmPayment faz o payment_check).
      if (/^[0-9a-f-]{36}$/.test(sId)) confirmPayment(sId, insBody).catch((objError) => console.error('Webhook InfinitePay:', objError.message));
      return;
    }

    const objOrderMatch = sPath.match(/^\/api\/orders\/([0-9a-f-]{36})(\/preview\.png|\/check|\/retry|\/mock-pay)?$/);
    if (objOrderMatch) {
      const [, sId, sAction] = objOrderMatch;
      if (objReq.method === 'GET' && !sAction) {
        const insOrder = await findOrder(sId);
        if (!insOrder) return sendJson(objRes, 404, { sError: 'Pedido não encontrado. Confira o link recebido.' });
        return sendJson(objRes, 200, toPublicOrder(insOrder));
      }
      if (objReq.method === 'GET' && sAction === '/preview.png') {
        const iItem = Number(objUrl.searchParams.get('placa')) || 0;
        const sPreview = path.join(sDataDir, 'orders', sId, iItem > 0 && iItem <= MAX_CART_ITEMS ? `p${iItem}-preview.png` : 'preview.png');
        if (!fs.existsSync(sPreview)) return sendJson(objRes, 404, { sError: 'Prévia não encontrada.' });
        objRes.writeHead(200, { 'Content-Type': 'image/png' });
        return fs.createReadStream(sPreview).pipe(objRes);
      }
      if (objReq.method === 'POST' && sAction === '/check') {
        const insBody = await readJsonBody(objReq).catch(() => ({}));
        return sendJson(objRes, 200, toPublicOrder(await confirmPayment(sId, insBody)));
      }
      if (objReq.method === 'POST' && sAction === '/retry') return sendJson(objRes, 200, toPublicOrder(await retryCheckout(sId)));
      if (objReq.method === 'POST' && sAction === '/mock-pay') {
        if (objEnv.sInfinitePayHandle) return sendJson(objRes, 403, { sError: 'Pagamento simulado só funciona sem InfinitePay configurada.' });
        return sendJson(objRes, 200, toPublicOrder(await confirmPayment(sId, { bMock: true })));
      }
    }

    if (sPath.startsWith('/api/admin/')) {
      if (!isAdmin(objReq)) return sendJson(objRes, 401, { sError: 'Senha de administrador incorreta.' });
      if (objReq.method === 'GET' && sPath === '/api/admin/orders') {
        const lisOrders = (await objStore.list()).map((insOrder) => ({ ...insOrder, bHoldExpired: insOrder.sStage === 'aguardando_pagamento' && !isOccupying(insOrder) }));
        return sendJson(objRes, 200, {
          lisOrders: lisOrders.sort((insA, insB) => (insA.sStartDate || '').localeCompare(insB.sStartDate || '')),
          insConfig: loadConfig(),
          sToday: todayDate(),
          insStatus: { bCore, bInfinitePay: Boolean(objEnv.sInfinitePayHandle), sPublicUrl: objEnv.sPublicUrl, bOwnerPhone: Boolean(objEnv.sOwnerPhone) },
        });
      }
      if (objReq.method === 'PUT' && sPath === '/api/admin/config') return sendJson(objRes, 200, saveConfig(await readJsonBody(objReq)));
      if (objReq.method === 'GET' && sPath === '/api/admin/whatsapp') {
        if (!bCore) return sendJson(objRes, 200, { bCore: false, lisChannels: [] });
        const lisChannels = (await coreFetch('/messaging/channels')).map((insChannel) => ({ ...insChannel, bConnected: isChannelConnected(insChannel) }));
        return sendJson(objRes, 200, { bCore: true, sFixedChannelId: objEnv.sCoreChannelId, lisChannels });
      }
      if (objReq.method === 'POST' && sPath === '/api/admin/whatsapp') {
        if (!bCore) throw httpError(400, 'Configure o core do FlowGB no .env primeiro.');
        // Reaproveita um canal que ainda espera o QR, para nao acumular canais a cada clique.
        const lisChannels = await coreFetch('/messaging/channels');
        const insWaiting = lisChannels.find((insChannel) => insChannel.provider !== 'cloud' && ['pending_qr', 'connecting', 'disconnected'].includes(insChannel.status));
        if (insWaiting) return sendJson(objRes, 200, insWaiting);
        return sendJson(objRes, 201, await coreFetch('/messaging/channels', { sMethod: 'POST', insBody: { name: 'Rota3D' } }));
      }
      const objChannelMatch = sPath.match(/^\/api\/admin\/whatsapp\/([\w-]+)$/);
      if (objReq.method === 'DELETE' && objChannelMatch) {
        if (!bCore) throw httpError(400, 'Configure o core do FlowGB primeiro.');
        await coreFetch(`/messaging/channels/${objChannelMatch[1]}`, { sMethod: 'DELETE' });
        return sendJson(objRes, 200, { bOk: true });
      }
      const objQrMatch = sPath.match(/^\/api\/admin\/whatsapp\/([\w-]+)\/qr$/);
      if (objReq.method === 'GET' && objQrMatch) return sendJson(objRes, 200, await coreFetch(`/messaging/channels/${objQrMatch[1]}/qr`));
      if (objReq.method === 'POST' && sPath === '/api/admin/whatsapp/test') {
        const insBody = await readJsonBody(objReq);
        return sendJson(objRes, 200, await sendWhatsApp(insBody.sPhone, '✅ Teste do Rota3D: as mensagens automáticas estão funcionando.'));
      }
      const objAdminMatch = sPath.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})(?:\/(stage|check)|\/files\/([^/]+))?$/);
      if (objAdminMatch) {
        const [, sId, sAction, sFile] = objAdminMatch;
        if (objReq.method === 'PATCH' && sAction === 'stage') {
          const insBody = await readJsonBody(objReq);
          return sendJson(objRes, 200, await moveOrder(sId, String(insBody.sStage || '')));
        }
        if (objReq.method === 'POST' && sAction === 'check') return sendJson(objRes, 200, await confirmPayment(sId));
        if (objReq.method === 'GET' && sFile) {
          const insOrder = await findOrder(sId);
          const sFileName = path.basename(decodeURIComponent(sFile));
          const sFilePath = path.join(sDataDir, 'orders', sId, sFileName);
          if (!insOrder || !insOrder.lisFiles.includes(sFileName) || !fs.existsSync(sFilePath)) return sendJson(objRes, 404, { sError: 'Arquivo não encontrado.' });
          objRes.writeHead(200, {
            'Content-Type': MIME_TYPES[path.extname(sFilePath).toLowerCase()] || 'application/octet-stream',
            'Content-Disposition': `attachment; filename="pedido-${insOrder.iNumber}-${sFileName}"`,
          });
          return fs.createReadStream(sFilePath).pipe(objRes);
        }
      }
      return sendJson(objRes, 404, { sError: 'Rota não encontrada.' });
    }

    if (objReq.method === 'GET') return serveStatic(objRes, sPath === '/admin' ? '/admin.html' : sPath);
    sendJson(objRes, 404, { sError: 'Rota não encontrada.' });
  } catch (objError) {
    if (!objError.iStatus) console.error(objError);
    if (!objRes.headersSent) sendJson(objRes, objError.iStatus || 500, { sError: objError.iStatus ? objError.message : 'Erro inesperado no servidor.' });
  }
});

objServer.listen(iPort, () => {
  console.log(`Servidor rodando em ${objEnv.sPublicUrl} (painel: /admin)`);
  console.log(objEnv.sInfinitePayHandle ? `InfinitePay: ativa ($${objEnv.sInfinitePayHandle})` : 'InfinitePay: não configurada (pagamento simulado)');
  console.log(bCore ? `Core FlowGB: ${objEnv.sCoreUrl} (pedidos na tabela "${CORE_TABLE_NAME}", WhatsApp pelo core)` : 'Core FlowGB: não configurado (pedidos em data/orders.json, WhatsApp só no terminal)');
  if (!objEnv.sAdminPassword) console.log('Atenção: ADMIN_PASSWORD não definida, o painel /admin fica fechado.');
});
