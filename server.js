const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sRootDir = __dirname;
const sPublicDir = path.join(sRootDir, 'public');
const sDataDir = path.join(sRootDir, 'data');
const sOrdersFile = path.join(sDataDir, 'orders.json');

// Leitura simples do .env para nao depender de pacotes externos.
if (fs.existsSync(path.join(sRootDir, '.env'))) {
  for (const sLine of fs.readFileSync(path.join(sRootDir, '.env'), 'utf8').split(/\r?\n/)) {
    const objMatch = sLine.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (objMatch && process.env[objMatch[1]] === undefined) process.env[objMatch[1]] = objMatch[2].replace(/^["']|["']$/g, '');
  }
}

const iPort = Number(process.env.PORT || 3000);
const objConfig = {
  sPublicUrl: (process.env.PUBLIC_URL || `http://localhost:${iPort}`).replace(/\/$/, ''),
  sMercadoPagoToken: process.env.MP_ACCESS_TOKEN || '',
  sAdminPassword: process.env.ADMIN_PASSWORD || 'admin',
  iCapacityPerDay: Number(process.env.CAPACITY_PER_DAY || 4),
  iLeadDays: Number(process.env.LEAD_DAYS || 2),
  iScheduleDays: 30,
};

// Precos em reais. O servidor sempre recalcula o total, nunca confia no valor enviado pelo navegador.
const objPricing = {
  presets: {
    basico: { sLabel: 'Básico 160 × 120 mm', dPrice: 149.9 },
    largo: { sLabel: 'Largo 200 × 120 mm', dPrice: 179.9 },
    retrato: { sLabel: 'Retrato 120 × 160 mm', dPrice: 149.9 },
    mini: { sLabel: 'Mini 100 × 75 mm', dPrice: 99.9 },
  },
  delivery: {
    retirada: { sLabel: 'Retirada no local', dPrice: 0 },
    envio: { sLabel: 'Envio pelos Correios', dPrice: 29.9 },
  },
};

const STATUS_LABELS = {
  aguardando_pagamento: 'Aguardando pagamento',
  pago: 'Pago - na fila de impressão',
  imprimindo: 'Imprimindo',
  pronto: 'Pronto para retirada/envio',
  enviado: 'Enviado',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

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
};

function loadOrders() {
  if (!fs.existsSync(sOrdersFile)) return [];
  return JSON.parse(fs.readFileSync(sOrdersFile, 'utf8'));
}

function saveOrders(lisOrders) {
  fs.mkdirSync(sDataDir, { recursive: true });
  fs.writeFileSync(sOrdersFile, JSON.stringify(lisOrders, null, 2));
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
      if (iSize > 80 * 1024 * 1024) {
        fnReject(new Error('O pedido ficou grande demais. Tente um formato menor ou desative as ruas.'));
        objReq.destroy();
        return;
      }
      lisChunks.push(objChunk);
    });
    objReq.on('end', () => {
      try {
        fnResolve(lisChunks.length ? JSON.parse(Buffer.concat(lisChunks).toString('utf8')) : {});
      } catch {
        fnReject(new Error('Não foi possível ler os dados enviados.'));
      }
    });
    objReq.on('error', fnReject);
  });
}

function getAvailableSlots(lisOrders) {
  const lisSlots = [];
  const objDate = new Date();
  objDate.setHours(12, 0, 0, 0);
  objDate.setDate(objDate.getDate() + objConfig.iLeadDays);
  for (let i = 0; i < objConfig.iScheduleDays; i++) {
    const sDate = objDate.toISOString().slice(0, 10);
    const bSunday = objDate.getDay() === 0;
    const iBooked = lisOrders.filter((insOrder) => insOrder.sDate === sDate && insOrder.sStatus !== 'cancelado').length;
    lisSlots.push({ sDate, iAvailable: bSunday ? 0 : Math.max(0, objConfig.iCapacityPerDay - iBooked) });
    objDate.setDate(objDate.getDate() + 1);
  }
  return lisSlots;
}

function toPublicOrder(insOrder) {
  return {
    sId: insOrder.sId,
    sCreatedAt: insOrder.sCreatedAt,
    sStatus: insOrder.sStatus,
    sStatusLabel: STATUS_LABELS[insOrder.sStatus] || insOrder.sStatus,
    sDate: insOrder.sDate,
    sTitle: insOrder.insModel.sTitle,
    sPresetLabel: objPricing.presets[insOrder.insModel.sPreset].sLabel,
    sDeliveryLabel: objPricing.delivery[insOrder.insDelivery.sType].sLabel,
    dTotal: insOrder.dTotal,
    sCustomerName: insOrder.insCustomer.sName,
    bHasPreview: insOrder.lisFiles.includes('preview.png'),
    bMockPayment: !objConfig.sMercadoPagoToken,
  };
}

async function createOrder(objReq, objRes) {
  const insBody = await readJsonBody(objReq);
  const insModel = insBody.insModel || {};
  const insCustomer = insBody.insCustomer || {};
  const insDelivery = insBody.insDelivery || {};
  const lisOrders = loadOrders();

  if (!objPricing.presets[insModel.sPreset]) return sendJson(objRes, 400, { sError: 'Escolha um formato de placa válido.' });
  if (!objPricing.delivery[insDelivery.sType]) return sendJson(objRes, 400, { sError: 'Escolha se você vai retirar ou receber pelos Correios.' });
  if (!insCustomer.sName || insCustomer.sName.trim().length < 3) return sendJson(objRes, 400, { sError: 'Informe seu nome completo.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(insCustomer.sEmail || '')) return sendJson(objRes, 400, { sError: 'Informe um e-mail válido para receber a confirmação.' });
  if ((insCustomer.sPhone || '').replace(/\D/g, '').length < 10) return sendJson(objRes, 400, { sError: 'Informe um WhatsApp com DDD.' });
  if (insDelivery.sType === 'envio' && ((insDelivery.sZipCode || '').replace(/\D/g, '').length !== 8 || !insDelivery.sAddress)) {
    return sendJson(objRes, 400, { sError: 'Para envio, informe o CEP e o endereço completo.' });
  }
  const insSlot = getAvailableSlots(lisOrders).find((insItem) => insItem.sDate === insBody.sDate);
  if (!insSlot || insSlot.iAvailable <= 0) return sendJson(objRes, 409, { sError: 'Essa data não está mais disponível. Escolha outro dia.' });
  if (!Array.isArray(insBody.lisFiles) || !insBody.lisFiles.length) return sendJson(objRes, 400, { sError: 'Os arquivos do modelo 3D não foram gerados. Recarregue a página e tente novamente.' });

  const sId = crypto.randomUUID();
  const sOrderDir = path.join(sDataDir, 'orders', sId);
  fs.mkdirSync(sOrderDir, { recursive: true });
  const lisFileNames = [];
  for (const insFile of insBody.lisFiles) {
    const sFileName = path.basename(String(insFile.sName || '')).replace(/[^a-z0-9_.-]/gi, '_');
    if (!/\.(stl|png)$/i.test(sFileName)) continue;
    fs.writeFileSync(path.join(sOrderDir, sFileName), Buffer.from(String(insFile.sBase64 || ''), 'base64'));
    lisFileNames.push(sFileName);
  }

  const dPlatePrice = objPricing.presets[insModel.sPreset].dPrice;
  const dDeliveryPrice = objPricing.delivery[insDelivery.sType].dPrice;
  const insOrder = {
    sId,
    sCreatedAt: new Date().toISOString(),
    sStatus: 'aguardando_pagamento',
    sDate: insBody.sDate,
    insModel: {
      sPreset: insModel.sPreset,
      sTitle: String(insModel.sTitle || '').slice(0, 80),
      sRunnerName: String(insModel.sRunnerName || '').slice(0, 80),
      sRunDate: String(insModel.sRunDate || '').slice(0, 40),
      sColorPreset: insModel.sColorPreset,
      sRouteColor: insModel.sRouteColor,
      dRelief: Number(insModel.dRelief) || 0,
      dEstimatedGrams: Number(insModel.dEstimatedGrams) || 0,
      dEstimatedHours: Number(insModel.dEstimatedHours) || 0,
      sDimensions: String(insModel.sDimensions || ''),
    },
    insCustomer: {
      sName: insCustomer.sName.trim(),
      sEmail: insCustomer.sEmail.trim(),
      sPhone: insCustomer.sPhone.trim(),
    },
    insDelivery: {
      sType: insDelivery.sType,
      sZipCode: insDelivery.sZipCode || '',
      sAddress: insDelivery.sAddress || '',
    },
    sNotes: String(insBody.sNotes || '').slice(0, 500),
    dTotal: Math.round((dPlatePrice + dDeliveryPrice) * 100) / 100,
    lisFiles: lisFileNames,
    sPaymentId: '',
  };
  lisOrders.push(insOrder);
  saveOrders(lisOrders);

  if (!objConfig.sMercadoPagoToken) {
    return sendJson(objRes, 201, { sId, sRedirectUrl: `/pedido.html?id=${sId}` });
  }

  const insPreference = {
    items: [
      {
        id: insOrder.insModel.sPreset,
        title: `Troféu 3D - ${objPricing.presets[insOrder.insModel.sPreset].sLabel}`,
        quantity: 1,
        unit_price: dPlatePrice,
        currency_id: 'BRL',
      },
    ],
    payer: { name: insOrder.insCustomer.sName, email: insOrder.insCustomer.sEmail },
    external_reference: sId,
    notification_url: `${objConfig.sPublicUrl}/api/webhook/mercadopago`,
    back_urls: {
      success: `${objConfig.sPublicUrl}/pedido.html?id=${sId}`,
      pending: `${objConfig.sPublicUrl}/pedido.html?id=${sId}`,
      failure: `${objConfig.sPublicUrl}/pedido.html?id=${sId}`,
    },
  };
  if (dDeliveryPrice > 0) insPreference.shipments = { cost: dDeliveryPrice, mode: 'not_specified' };
  // O Mercado Pago so aceita auto_return com URL publica em https.
  if (objConfig.sPublicUrl.startsWith('https://')) insPreference.auto_return = 'approved';

  const objResponse = await fetch('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: { Authorization: `Bearer ${objConfig.sMercadoPagoToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(insPreference),
  });
  const insResult = await objResponse.json();
  if (!objResponse.ok) {
    console.error('Erro ao criar preferência no Mercado Pago:', insResult);
    return sendJson(objRes, 502, { sError: 'Não foi possível abrir o pagamento agora. Tente novamente em alguns minutos.', sDetail: insResult.message || '' });
  }
  sendJson(objRes, 201, { sId, sRedirectUrl: insResult.init_point });
}

async function handleMercadoPagoWebhook(objReq, objRes, objUrl) {
  const insBody = await readJsonBody(objReq).catch(() => ({}));
  const sPaymentId = (insBody.data && insBody.data.id) || objUrl.searchParams.get('data.id') || objUrl.searchParams.get('id');
  const sTopic = insBody.type || objUrl.searchParams.get('type') || objUrl.searchParams.get('topic');
  sendJson(objRes, 200, { bOk: true });
  if (sTopic !== 'payment' || !sPaymentId || !objConfig.sMercadoPagoToken) return;

  // Consulta o pagamento direto na API para nao confiar no conteudo do webhook.
  const objResponse = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(sPaymentId)}`, {
    headers: { Authorization: `Bearer ${objConfig.sMercadoPagoToken}` },
  });
  if (!objResponse.ok) return console.error('Falha ao consultar pagamento', sPaymentId, objResponse.status);
  const insPayment = await objResponse.json();
  const lisOrders = loadOrders();
  const insOrder = lisOrders.find((insItem) => insItem.sId === insPayment.external_reference);
  if (!insOrder) return;
  insOrder.sPaymentId = String(insPayment.id);
  if (insPayment.status === 'approved' && insOrder.sStatus === 'aguardando_pagamento') insOrder.sStatus = 'pago';
  if (['rejected', 'cancelled', 'refunded'].includes(insPayment.status) && insOrder.sStatus === 'aguardando_pagamento') insOrder.sStatus = 'cancelado';
  saveOrders(lisOrders);
}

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
      return sendJson(objRes, 200, { objPricing, bMockPayment: !objConfig.sMercadoPagoToken });
    }
    if (objReq.method === 'GET' && sPath === '/api/slots') {
      return sendJson(objRes, 200, getAvailableSlots(loadOrders()));
    }
    if (objReq.method === 'POST' && sPath === '/api/orders') {
      return await createOrder(objReq, objRes);
    }
    if (objReq.method === 'POST' && sPath === '/api/overpass') {
      return await handleOverpass(objReq, objRes);
    }
    if (objReq.method === 'POST' && sPath === '/api/webhook/mercadopago') {
      return await handleMercadoPagoWebhook(objReq, objRes, objUrl);
    }

    const objOrderMatch = sPath.match(/^\/api\/orders\/([0-9a-f-]{36})(\/preview\.png|\/mock-pay)?$/);
    if (objOrderMatch) {
      const lisOrders = loadOrders();
      const insOrder = lisOrders.find((insItem) => insItem.sId === objOrderMatch[1]);
      if (!insOrder) return sendJson(objRes, 404, { sError: 'Pedido não encontrado. Confira o link recebido.' });
      if (objReq.method === 'GET' && !objOrderMatch[2]) return sendJson(objRes, 200, toPublicOrder(insOrder));
      if (objReq.method === 'GET' && objOrderMatch[2] === '/preview.png') {
        const sPreview = path.join(sDataDir, 'orders', insOrder.sId, 'preview.png');
        if (!fs.existsSync(sPreview)) return sendJson(objRes, 404, { sError: 'Prévia não encontrada.' });
        objRes.writeHead(200, { 'Content-Type': 'image/png' });
        return fs.createReadStream(sPreview).pipe(objRes);
      }
      if (objReq.method === 'POST' && objOrderMatch[2] === '/mock-pay') {
        if (objConfig.sMercadoPagoToken) return sendJson(objRes, 403, { sError: 'Pagamento simulado só funciona sem Mercado Pago configurado.' });
        if (insOrder.sStatus === 'aguardando_pagamento') insOrder.sStatus = 'pago';
        saveOrders(lisOrders);
        return sendJson(objRes, 200, toPublicOrder(insOrder));
      }
    }

    if (sPath.startsWith('/api/admin/')) {
      const sPassword = objReq.headers['x-admin-password'] || objUrl.searchParams.get('senha');
      if (sPassword !== objConfig.sAdminPassword) return sendJson(objRes, 401, { sError: 'Senha de administrador incorreta.' });
      const lisOrders = loadOrders();
      if (objReq.method === 'GET' && sPath === '/api/admin/orders') {
        return sendJson(objRes, 200, { lisOrders: [...lisOrders].reverse(), objStatusLabels: STATUS_LABELS, objPricing });
      }
      const objAdminMatch = sPath.match(/^\/api\/admin\/orders\/([0-9a-f-]{36})(?:\/files\/([^/]+))?$/);
      const insOrder = objAdminMatch && lisOrders.find((insItem) => insItem.sId === objAdminMatch[1]);
      if (!insOrder) return sendJson(objRes, 404, { sError: 'Pedido não encontrado.' });
      if (objReq.method === 'PATCH' && !objAdminMatch[2]) {
        const insBody = await readJsonBody(objReq);
        if (!STATUS_LABELS[insBody.sStatus]) return sendJson(objRes, 400, { sError: 'Status inválido.' });
        insOrder.sStatus = insBody.sStatus;
        saveOrders(lisOrders);
        return sendJson(objRes, 200, insOrder);
      }
      if (objReq.method === 'GET' && objAdminMatch[2]) {
        const sFileName = path.basename(decodeURIComponent(objAdminMatch[2]));
        const sFile = path.join(sDataDir, 'orders', insOrder.sId, sFileName);
        if (!insOrder.lisFiles.includes(sFileName) || !fs.existsSync(sFile)) return sendJson(objRes, 404, { sError: 'Arquivo não encontrado.' });
        objRes.writeHead(200, {
          'Content-Type': MIME_TYPES[path.extname(sFile).toLowerCase()] || 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${insOrder.sId.slice(0, 8)}-${sFileName}"`,
        });
        return fs.createReadStream(sFile).pipe(objRes);
      }
    }

    if (objReq.method === 'GET') return serveStatic(objRes, sPath);
    sendJson(objRes, 404, { sError: 'Rota não encontrada.' });
  } catch (objError) {
    console.error(objError);
    if (!objRes.headersSent) sendJson(objRes, 500, { sError: objError.message || 'Erro inesperado no servidor.' });
  }
});

objServer.listen(iPort, () => {
  console.log(`Servidor rodando em http://localhost:${iPort}`);
  console.log(objConfig.sMercadoPagoToken ? 'Mercado Pago: ativo' : 'Mercado Pago: não configurado (pagamento simulado)');
});
