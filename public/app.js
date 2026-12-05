import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { FontLoader, Font } from 'three/addons/loaders/FontLoader.js';
import { TTFLoader } from 'three/addons/loaders/TTFLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { zipSync, strToU8 } from 'fflate';

// sInfoSide: lado da area de informacoes. dInfoSize: tamanho dessa area em mm, medido a partir da borda interna.
const PRESETS = {
  basico: { sLabel: 'Básico', sShape: 'rect', dWidth: 160, dDepth: 120, sInfoSide: 'baixo', dInfoSize: 24, sInfoLayout: 'linha' },
  lateral: { sLabel: 'Lateral', sShape: 'rect', dWidth: 180, dDepth: 120, sInfoSide: 'direita', dInfoSize: 55, sInfoLayout: 'coluna' },
  retrato: { sLabel: 'Retrato', sShape: 'rect', dWidth: 120, dDepth: 160, sInfoSide: 'baixo', dInfoSize: 38, sInfoLayout: 'centro' },
  redondo: { sLabel: 'Redondo', sShape: 'circle', dWidth: 124, dDepth: 124, sInfoSide: 'baixo', dInfoSize: 48, sInfoLayout: 'centro' },
  hexagono: { sLabel: 'Hexágono', sShape: 'hex', dWidth: 140, dDepth: 121, sInfoSide: 'baixo', dInfoSize: 44, sInfoLayout: 'centro' },
};

const SHAPE_LABELS = { rect: 'Retângulo', circle: 'Círculo', hex: 'Hexágono' };

const STAT_TYPES = {
  distancia: 'Distância',
  tempo: 'Tempo',
  elevacao: 'Ganho de elevação',
  pace: 'Pace médio',
  nenhum: 'Nenhum',
};

const STAT_LABELS_3D = {
  distancia: 'DISTÂNCIA',
  tempo: 'TEMPO',
  elevacao: 'GANHO DE ELEVAÇÃO',
  pace: 'PACE MÉDIO',
};

const COLOR_PRESETS = {
  claro: { sColorPlate: '#f1efe9', sColorRoads: '#bdb8ad', sColorText: '#26262a', sColorWater: '#5b9bd5' },
  escuro: { sColorPlate: '#2b2c30', sColorRoads: '#62656c', sColorText: '#f3f2ee', sColorWater: '#3f78b5' },
};

const GROUP_LIFT = { placa: 0, mapa: 22, texto: 12 };

const insState = {
  insRoute: null,
  objGeoCache: new Map(),
  objFont: null,
  bAsciiFont: false,
  lisParts: [],
  sPreset: 'basico',
  sShape: 'rect',
  dWidth: 160,
  dDepth: 120,
  dCorner: 6,
  dDivider: 1.6,
  sInfoSide: 'baixo',
  dInfoSize: 24,
  sColorPreset: 'claro',
  sRoadColor: 'cinza',
  sColorPlate: '#f1efe9',
  sColorRoads: '#bdb8ad',
  sColorText: '#26262a',
  sColorWater: '#5b9bd5',
  sRouteColor: '#e8412c',
  sExportMode: 'separado',
  sMapStyle: 'relevo',
  sInfoLayout: 'linha',
  sTextStyle: 'relevo',
  bShowLabels: true,
  bShowWater: false,
  dRelief: 12,
  iSmooth: 1,
  dRoadWidth: 0.6,
  dRoadLift: 0.4,
  dWaterWidth: 0.9,
  dPadding: 20,
  dRouteWidth: 1.6,
  dRouteLift: 1.2,
  dPlateHeight: 6,
  dPocketDepth: 3,
  dRim: 3,
  dFit: 0.2,
  dTextScale: 100,
  dTextHeight: 0.6,
  bAssembled: true,
  lisStats: [
    { sType: 'distancia', sValue: '' },
    { sType: 'tempo', sValue: '' },
    { sType: 'elevacao', sValue: '' },
    { sType: 'pace', sValue: '' },
  ],
  iBuildTimer: 0,
  iLoadToken: 0,
};

// ---------- Cena 3D ----------

const objViewport = document.getElementById('viewport');
const objRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
objRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
objViewport.prepend(objRenderer.domElement);

const objScene = new THREE.Scene();
const objCamera = new THREE.PerspectiveCamera(30, 1, 1, 5000);
const objControls = new OrbitControls(objCamera, objRenderer.domElement);
objControls.enableDamping = true;

objScene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6));
const objSun = new THREE.DirectionalLight(0xffffff, 1.7);
objSun.position.set(-120, 220, 140);
objScene.add(objSun);
const objFill = new THREE.DirectionalLight(0xffffff, 0.5);
objFill.position.set(150, 80, -100);
objScene.add(objFill);

let objGrid = null;
const objModel = new THREE.Group();
objScene.add(objModel);

function refreshGrid() {
  const objStyle = getComputedStyle(document.documentElement);
  if (objGrid) {
    objScene.remove(objGrid);
    objGrid.geometry.dispose();
    objGrid.material.dispose();
  }
  objGrid = new THREE.GridHelper(500, 50, objStyle.getPropertyValue('--grid-major').trim(), objStyle.getPropertyValue('--grid-minor').trim());
  objGrid.visible = document.getElementById('gridToggle').classList.contains('active');
  objScene.add(objGrid);
}

new ResizeObserver(() => {
  const iWidth = objViewport.clientWidth;
  const iHeight = objViewport.clientHeight;
  objRenderer.setSize(iWidth, iHeight);
  objCamera.aspect = iWidth / Math.max(iHeight, 1);
  objCamera.updateProjectionMatrix();
}).observe(objViewport);

objRenderer.setAnimationLoop(() => {
  objControls.update();
  objRenderer.render(objScene, objCamera);
});

function setCameraView(sView) {
  const dSize = Math.max(insState.dWidth, insState.dDepth);
  objControls.target.set(0, 4, 0);
  if (sView === 'top') objCamera.position.set(0, dSize * 2.6, 0.01);
  else if (sView === 'iso') objCamera.position.set(dSize * 1.2, dSize * 1.1, dSize * 1.2);
  else objCamera.position.set(0, dSize * 1.3, dSize * 1.65);
  objCamera.lookAt(objControls.target);
}

// ---------- Leitura do GPX ----------

function parseGpx(sText) {
  const objXml = new DOMParser().parseFromString(sText, 'application/xml');
  if (objXml.getElementsByTagName('parsererror').length) throw new Error('O arquivo não é um GPX válido.');
  let lisNodes = [...objXml.getElementsByTagName('trkpt')];
  if (!lisNodes.length) lisNodes = [...objXml.getElementsByTagName('rtept')];
  const lisPoints = lisNodes
    .map((objNode) => {
      const sEle = objNode.getElementsByTagName('ele')[0]?.textContent;
      const sTime = objNode.getElementsByTagName('time')[0]?.textContent;
      return {
        dLat: parseFloat(objNode.getAttribute('lat')),
        dLon: parseFloat(objNode.getAttribute('lon')),
        dEle: sEle ? parseFloat(sEle) : NaN,
        iTime: sTime ? Date.parse(sTime) : NaN,
      };
    })
    .filter((insPoint) => Number.isFinite(insPoint.dLat) && Number.isFinite(insPoint.dLon));
  if (lisPoints.length < 2) throw new Error('O GPX não tem pontos de trajeto suficientes. Exporte a atividade completa do seu app.');

  let dDistance = 0;
  for (let i = 1; i < lisPoints.length; i++) {
    const insA = lisPoints[i - 1];
    const insB = lisPoints[i];
    const dLatA = (insA.dLat * Math.PI) / 180;
    const dLatB = (insB.dLat * Math.PI) / 180;
    const dDLon = ((insB.dLon - insA.dLon) * Math.PI) / 180;
    const dH = Math.sin((dLatB - dLatA) / 2) ** 2 + Math.cos(dLatA) * Math.cos(dLatB) * Math.sin(dDLon / 2) ** 2;
    dDistance += 2 * 6371000 * Math.asin(Math.sqrt(dH));
  }

  // Suaviza a altitude antes de somar o ganho, senao o ruido do GPS infla o valor.
  let dGain = 0;
  const lisEle = lisPoints.map((insPoint) => insPoint.dEle).filter(Number.isFinite);
  if (lisEle.length > 2) {
    const lisSmooth = lisEle.map((_, i) => {
      const lisWindow = lisEle.slice(Math.max(0, i - 3), i + 4);
      return lisWindow.reduce((dSum, dValue) => dSum + dValue, 0) / lisWindow.length;
    });
    for (let i = 1; i < lisSmooth.length; i++) if (lisSmooth[i] > lisSmooth[i - 1]) dGain += lisSmooth[i] - lisSmooth[i - 1];
  }

  const lisTimes = lisPoints.map((insPoint) => insPoint.iTime).filter(Number.isFinite);
  const iSeconds = lisTimes.length > 1 ? Math.round((lisTimes[lisTimes.length - 1] - lisTimes[0]) / 1000) : 0;

  return {
    sName: objXml.getElementsByTagName('name')[0]?.textContent?.trim() || '',
    lisPoints,
    insStats: { dDistance, dGain, iSeconds, iStartTime: lisTimes[0] || NaN },
  };
}

function formatStat(sType) {
  const insStats = insState.insRoute?.insStats;
  if (!insStats) return '';
  if (sType === 'distancia') return `${(insStats.dDistance / 1000).toFixed(2).replace('.', ',')} KM`;
  if (sType === 'elevacao') return `+${Math.round(insStats.dGain)} M`;
  if (sType === 'tempo') {
    if (!insStats.iSeconds) return '--';
    const iH = Math.floor(insStats.iSeconds / 3600);
    const iM = Math.floor((insStats.iSeconds % 3600) / 60);
    const iS = insStats.iSeconds % 60;
    return [iH, iM, iS].map((iValue) => String(iValue).padStart(2, '0')).join(':');
  }
  if (sType === 'pace') {
    if (!insStats.iSeconds || !insStats.dDistance) return '-- /KM';
    const iPace = Math.round(insStats.iSeconds / (insStats.dDistance / 1000));
    return `${Math.floor(iPace / 60)}:${String(iPace % 60).padStart(2, '0')} /KM`;
  }
  return '';
}

// ---------- Poligonos da placa ----------
// Todos os poligonos ficam no plano XZ (mm), convexos e com area positiva (x * z), para o recorte funcionar.

function getOutline(dInset) {
  const lisPoints = [];
  if (insState.sShape === 'circle') {
    const dRadius = insState.dWidth / 2 - dInset;
    for (let i = 0; i < 128; i++) {
      const dAngle = (i / 128) * Math.PI * 2;
      lisPoints.push([dRadius * Math.cos(dAngle), dRadius * Math.sin(dAngle)]);
    }
  } else if (insState.sShape === 'hex') {
    const dRadius = insState.dWidth / 2 - dInset / Math.cos(Math.PI / 6);
    for (let i = 0; i < 6; i++) lisPoints.push([dRadius * Math.cos((i * Math.PI) / 3), dRadius * Math.sin((i * Math.PI) / 3)]);
  } else {
    const dHalfW = insState.dWidth / 2 - dInset;
    const dHalfD = insState.dDepth / 2 - dInset;
    const dRadius = Math.max(Math.min(insState.dCorner - dInset, dHalfW, dHalfD), 0.5);
    const lisCorners = [[dHalfW - dRadius, dHalfD - dRadius], [-dHalfW + dRadius, dHalfD - dRadius], [-dHalfW + dRadius, -dHalfD + dRadius], [dHalfW - dRadius, -dHalfD + dRadius]];
    lisCorners.forEach(([dCx, dCz], iCorner) => {
      for (let k = 0; k <= 6; k++) {
        const dAngle = (iCorner + k / 6) * (Math.PI / 2);
        lisPoints.push([dCx + dRadius * Math.cos(dAngle), dCz + dRadius * Math.sin(dAngle)]);
      }
    });
  }
  return lisPoints;
}

function getBounds(lisPoly) {
  let dMinX = Infinity, dMaxX = -Infinity, dMinZ = Infinity, dMaxZ = -Infinity;
  for (const [dX, dZ] of lisPoly) {
    dMinX = Math.min(dMinX, dX); dMaxX = Math.max(dMaxX, dX);
    dMinZ = Math.min(dMinZ, dZ); dMaxZ = Math.max(dMaxZ, dZ);
  }
  return { dMinX, dMaxX, dMinZ, dMaxZ, dWidth: dMaxX - dMinX, dDepth: dMaxZ - dMinZ };
}

// Mantem a parte do poligono a esquerda da reta A -> B (Sutherland-Hodgman de uma aresta).
function clipHalfPlane(lisInput, dAx, dAz, dBx, dBz) {
  const lisOutput = [];
  for (let k = 0; k < lisInput.length; k++) {
    const lisP = lisInput[k];
    const lisQ = lisInput[(k + 1) % lisInput.length];
    const dSideP = (dBx - dAx) * (lisP[1] - dAz) - (dBz - dAz) * (lisP[0] - dAx);
    const dSideQ = (dBx - dAx) * (lisQ[1] - dAz) - (dBz - dAz) * (lisQ[0] - dAx);
    if (dSideP >= 0) lisOutput.push(lisP);
    if ((dSideP >= 0) !== (dSideQ >= 0)) {
      const dT = dSideP / (dSideP - dSideQ);
      lisOutput.push([lisP[0] + dT * (lisQ[0] - lisP[0]), lisP[1] + dT * (lisQ[1] - lisP[1])]);
    }
  }
  return lisOutput;
}

function clipConvex(lisSubject, lisClip) {
  let lisOutput = lisSubject;
  for (let i = 0; i < lisClip.length && lisOutput.length; i++) {
    const lisNext = lisClip[(i + 1) % lisClip.length];
    lisOutput = clipHalfPlane(lisOutput, lisClip[i][0], lisClip[i][1], lisNext[0], lisNext[1]);
  }
  return lisOutput;
}

// Margem interna como intersecao das arestas deslocadas: robusto mesmo com arestas minusculas de cantos arredondados.
function insetConvex(lisPoly, dOffset) {
  let lisOutput = lisPoly;
  for (let i = 0; i < lisPoly.length && lisOutput.length; i++) {
    const lisP = lisPoly[i];
    const lisQ = lisPoly[(i + 1) % lisPoly.length];
    const dLength = Math.hypot(lisQ[0] - lisP[0], lisQ[1] - lisP[1]);
    if (dLength < 1e-6) continue;
    const dNx = (-(lisQ[1] - lisP[1]) / dLength) * dOffset;
    const dNz = ((lisQ[0] - lisP[0]) / dLength) * dOffset;
    lisOutput = clipHalfPlane(lisOutput, lisP[0] + dNx, lisP[1] + dNz, lisQ[0] + dNx, lisQ[1] + dNz);
  }
  // Remove pontos quase repetidos que o recorte deixa nos cantos.
  return lisOutput.filter((lisP, i) => {
    const lisQ = lisOutput[(i + 1) % lisOutput.length];
    return Math.hypot(lisQ[0] - lisP[0], lisQ[1] - lisP[1]) > 0.005;
  });
}

function isInsideConvex(lisPoly, dX, dZ) {
  for (let i = 0; i < lisPoly.length; i++) {
    const [dAx, dAz] = lisPoly[i];
    const [dBx, dBz] = lisPoly[(i + 1) % lisPoly.length];
    if ((dBx - dAx) * (dZ - dAz) - (dBz - dAz) * (dX - dAx) < 0) return false;
  }
  return true;
}

function rectPolygon(dX0, dZ0, dX1, dZ1) {
  return [[dX0, dZ0], [dX1, dZ0], [dX1, dZ1], [dX0, dZ1]];
}

// Maior retangulo com a proporcao pedida que cabe no poligono, centralizado no eixo X.
function fitRectInPolygon(lisPoly, dAspect) {
  const insBox = getBounds(lisPoly);
  const dCx = (insBox.dMinX + insBox.dMaxX) / 2;
  let insBest = { dCx, dCz: (insBox.dMinZ + insBox.dMaxZ) / 2, dWidth: 0, dHeight: 0 };
  // Testa a partir do meio para que, em caso de empate, o retangulo fique centralizado.
  for (let s = 0; s < 39; s++) {
    const dCz = insBox.dMinZ + ((20 + (s % 2 ? -1 : 1) * Math.ceil(s / 2)) / 40) * insBox.dDepth;
    if (!isInsideConvex(lisPoly, dCx, dCz)) continue;
    let dLow = 0;
    let dHigh = Math.max(insBox.dWidth, insBox.dDepth);
    for (let s = 0; s < 24; s++) {
      const dMid = (dLow + dHigh) / 2;
      const dHalfW = (dMid * dAspect) / 2;
      const dHalfH = dMid / 2;
      const bFits = isInsideConvex(lisPoly, dCx - dHalfW, dCz - dHalfH) && isInsideConvex(lisPoly, dCx + dHalfW, dCz - dHalfH)
        && isInsideConvex(lisPoly, dCx - dHalfW, dCz + dHalfH) && isInsideConvex(lisPoly, dCx + dHalfW, dCz + dHalfH);
      if (bFits) dLow = dMid;
      else dHigh = dMid;
    }
    if (dLow > insBest.dHeight + 1e-3) insBest = { dCx, dCz, dWidth: dLow * dAspect, dHeight: dLow };
  }
  return insBest;
}

function getPlateLayout() {
  const dRib = insState.dDivider;
  const dBig = 10000;
  const lisOuter = getOutline(0);
  const lisInner = getOutline(insState.dRim);
  const insOuterBox = getBounds(lisOuter);
  const insInnerBox = getBounds(lisInner);
  const dSize = insState.dInfoSize;
  // A area de informacoes ocupa dSize mm a partir da borda interna do lado escolhido; o mapa fica com o resto.
  let lisMapHalf, lisInfoHalf, lisRibStrip;
  if (insState.sInfoSide === 'direita') {
    const dDiv = insInnerBox.dMaxX - dSize - dRib / 2;
    lisMapHalf = rectPolygon(-dBig, -dBig, dDiv - dRib / 2, dBig);
    lisInfoHalf = rectPolygon(dDiv + dRib / 2, -dBig, dBig, dBig);
    lisRibStrip = rectPolygon(dDiv - dRib / 2, -dBig, dDiv + dRib / 2, dBig);
  } else if (insState.sInfoSide === 'esquerda') {
    const dDiv = insInnerBox.dMinX + dSize + dRib / 2;
    lisMapHalf = rectPolygon(dDiv + dRib / 2, -dBig, dBig, dBig);
    lisInfoHalf = rectPolygon(-dBig, -dBig, dDiv - dRib / 2, dBig);
    lisRibStrip = rectPolygon(dDiv - dRib / 2, -dBig, dDiv + dRib / 2, dBig);
  } else if (insState.sInfoSide === 'cima') {
    const dDiv = insInnerBox.dMinZ + dSize + dRib / 2;
    lisMapHalf = rectPolygon(-dBig, dDiv + dRib / 2, dBig, dBig);
    lisInfoHalf = rectPolygon(-dBig, -dBig, dBig, dDiv - dRib / 2);
    lisRibStrip = rectPolygon(-dBig, dDiv - dRib / 2, dBig, dDiv + dRib / 2);
  } else {
    const dDiv = insInnerBox.dMaxZ - dSize - dRib / 2;
    lisMapHalf = rectPolygon(-dBig, -dBig, dBig, dDiv - dRib / 2);
    lisInfoHalf = rectPolygon(-dBig, dDiv + dRib / 2, dBig, dBig);
    lisRibStrip = rectPolygon(-dBig, dDiv - dRib / 2, dBig, dDiv + dRib / 2);
  }
  const lisMapPocket = clipConvex(lisInner, lisMapHalf);
  const lisInfoPocket = clipConvex(lisInner, lisInfoHalf);
  if (lisMapPocket.length < 3 || lisInfoPocket.length < 3) throw new Error('A área de informações ficou maior que a placa. Diminua o tamanho da área de informações.');
  return {
    insOuterBox,
    lisOuter,
    lisInner,
    lisRib: clipConvex(lisInner, lisRibStrip),
    lisMapPocket,
    lisInfoPocket,
    lisMapInsert: insetConvex(lisMapPocket, insState.dFit),
    lisInfoInsert: insetConvex(lisInfoPocket, insState.dFit),
    dPlateHeight: insState.dPlateHeight,
    dPocketFloor: insState.dPlateHeight - insState.dPocketDepth,
  };
}

// ---------- Projecao e dados do mapa ----------

function toMercator(dLat, dLon) {
  const dLatRad = (dLat * Math.PI) / 180;
  return [(dLon + 180) / 360, (1 - Math.log(Math.tan(dLatRad) + 1 / Math.cos(dLatRad)) / Math.PI) / 2];
}

function fromMercator(dX, dY) {
  return [(Math.atan(Math.sinh(Math.PI * (1 - 2 * dY))) * 180) / Math.PI, dX * 360 - 180];
}

// Encaixa o trajeto dentro da peca do mapa (mesmo em formatos redondos) e estende o mapa ate as bordas da peca.
function getMapBounds(insLayout) {
  let dMinX = Infinity, dMaxX = -Infinity, dMinY = Infinity, dMaxY = -Infinity;
  for (const insPoint of insState.insRoute.lisPoints) {
    const [dX, dY] = toMercator(insPoint.dLat, insPoint.dLon);
    dMinX = Math.min(dMinX, dX); dMaxX = Math.max(dMaxX, dX);
    dMinY = Math.min(dMinY, dY); dMaxY = Math.max(dMaxY, dY);
  }
  const dSpanX = Math.max(dMaxX - dMinX, 1e-7);
  const dSpanY = Math.max(dMaxY - dMinY, 1e-7);
  const dPad = 1 + insState.dPadding / 100;
  const insRect = fitRectInPolygon(insetConvex(insLayout.lisMapInsert, 1.5), dSpanX / dSpanY);
  const dScale = insRect.dWidth / (dSpanX * dPad);
  const insBox = getBounds(insLayout.lisMapInsert);
  return {
    insBox,
    dScale,
    dMinX: (dMinX + dMaxX) / 2 + (insBox.dMinX - insRect.dCx) / dScale,
    dMinY: (dMinY + dMaxY) / 2 + (insBox.dMinZ - insRect.dCz) / dScale,
    dSpanX: insBox.dWidth / dScale,
    dSpanY: insBox.dDepth / dScale,
  };
}

async function loadTerrain(insBounds, iNx, iNz) {
  let iZoom = 15;
  let iTx0, iTx1, iTy0, iTy1;
  for (; iZoom > 2; iZoom--) {
    const iTiles = 2 ** iZoom;
    iTx0 = Math.floor(insBounds.dMinX * iTiles);
    iTx1 = Math.floor((insBounds.dMinX + insBounds.dSpanX) * iTiles);
    iTy0 = Math.floor(insBounds.dMinY * iTiles);
    iTy1 = Math.floor((insBounds.dMinY + insBounds.dSpanY) * iTiles);
    if ((iTx1 - iTx0 + 1) * (iTy1 - iTy0 + 1) <= 16) break;
  }
  const objCanvas = document.createElement('canvas');
  objCanvas.width = (iTx1 - iTx0 + 1) * 256;
  objCanvas.height = (iTy1 - iTy0 + 1) * 256;
  const objContext = objCanvas.getContext('2d', { willReadFrequently: true });

  const lisLoads = [];
  for (let iTy = iTy0; iTy <= iTy1; iTy++) {
    for (let iTx = iTx0; iTx <= iTx1; iTx++) {
      lisLoads.push(new Promise((fnResolve, fnReject) => {
        const objImage = new Image();
        objImage.crossOrigin = 'anonymous';
        objImage.onload = () => {
          objContext.drawImage(objImage, (iTx - iTx0) * 256, (iTy - iTy0) * 256);
          fnResolve();
        };
        objImage.onerror = () => fnReject(new Error('Falha ao baixar relevo'));
        objImage.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${iZoom}/${iTx}/${iTy}.png`;
      }));
    }
  }
  await Promise.all(lisLoads);

  const lisPixels = objContext.getImageData(0, 0, objCanvas.width, objCanvas.height).data;
  const lisElevation = new Float32Array(iNx * iNz);
  const iTiles = 2 ** iZoom;
  for (let j = 0; j < iNz; j++) {
    for (let i = 0; i < iNx; i++) {
      const dPx = Math.min(Math.max(((insBounds.dMinX + (i / (iNx - 1)) * insBounds.dSpanX) * iTiles - iTx0) * 256, 0), objCanvas.width - 1.001);
      const dPy = Math.min(Math.max(((insBounds.dMinY + (j / (iNz - 1)) * insBounds.dSpanY) * iTiles - iTy0) * 256, 0), objCanvas.height - 1.001);
      const iX = Math.floor(dPx);
      const iY = Math.floor(dPy);
      const dTx = dPx - iX;
      const dTy = dPy - iY;
      let dValue = 0;
      for (const [iOx, iOy, dWeight] of [[0, 0, (1 - dTx) * (1 - dTy)], [1, 0, dTx * (1 - dTy)], [0, 1, (1 - dTx) * dTy], [1, 1, dTx * dTy]]) {
        const iIndex = ((iY + iOy) * objCanvas.width + iX + iOx) * 4;
        dValue += dWeight * (lisPixels[iIndex] * 256 + lisPixels[iIndex + 1] + lisPixels[iIndex + 2] / 256 - 32768);
      }
      lisElevation[j * iNx + i] = dValue;
    }
  }

  return lisElevation;
}

// Suaviza a grade de altitude com passes de media movel (horizontal e vertical, raio de 2 celulas).
// Varios passes se aproximam de um desfoque gaussiano e tiram o aspecto "aspero" dos dados de relevo.
function smoothElevation(lisSource, iNx, iNz, iPasses) {
  let lisCurrent = Float32Array.from(lisSource);
  const lisTemp = new Float32Array(lisCurrent.length);
  const iRadius = 2;
  for (let p = 0; p < iPasses; p++) {
    for (let j = 0; j < iNz; j++) {
      for (let i = 0; i < iNx; i++) {
        let dSum = 0;
        let iCount = 0;
        for (let k = Math.max(0, i - iRadius); k <= Math.min(iNx - 1, i + iRadius); k++) { dSum += lisCurrent[j * iNx + k]; iCount++; }
        lisTemp[j * iNx + i] = dSum / iCount;
      }
    }
    for (let j = 0; j < iNz; j++) {
      for (let i = 0; i < iNx; i++) {
        let dSum = 0;
        let iCount = 0;
        for (let k = Math.max(0, j - iRadius); k <= Math.min(iNz - 1, j + iRadius); k++) { dSum += lisTemp[k * iNx + i]; iCount++; }
        lisCurrent[j * iNx + i] = dSum / iCount;
      }
    }
  }
  return lisCurrent;
}

// Ruas e agua (lagos, rios, canais) do OpenStreetMap numa unica consulta.
async function loadMapFeatures(insBounds) {
  const [dNorth, dWest] = fromMercator(insBounds.dMinX, insBounds.dMinY);
  const [dSouth, dEast] = fromMercator(insBounds.dMinX + insBounds.dSpanX, insBounds.dMinY + insBounds.dSpanY);
  const dWidthKm = insBounds.dSpanX * 40075 * Math.cos((((dNorth + dSouth) / 2) * Math.PI) / 180);
  if (dWidthKm > 80) return { lisRoads: [], lisWaterAreas: [], lisWaterLines: [] };
  // Em areas grandes (maratonas, pedal longo) busca so as vias principais para o modelo nao ficar poluido.
  const sFilter = dWidthKm > 12
    ? 'motorway|trunk|primary|secondary|tertiary'
    : 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian';
  const sBox = `(${dSouth},${dWest},${dNorth},${dEast})`;
  const sQuery = `[out:json][timeout:50];(way["highway"~"^(${sFilter})$"]${sBox};way["natural"="water"]${sBox};relation["natural"="water"]${sBox};way["waterway"~"^(river|canal|riverbank${dWidthKm > 12 ? '' : '|stream'})$"]${sBox};);out geom;`;
  // A consulta passa pelo nosso servidor, que guarda cache e tenta outros espelhos quando o Overpass esta cheio.
  {
    const objAbort = new AbortController();
    const iTimeout = setTimeout(() => objAbort.abort(), 150000);
    try {
      const objResponse = await fetch('/api/overpass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sQuery }),
        signal: objAbort.signal,
      });
      if (!objResponse.ok) throw new Error((await objResponse.json().catch(() => ({}))).sError || `Overpass ${objResponse.status}`);
      const insData = await objResponse.json();
      const insFeatures = { lisRoads: [], lisWaterAreas: [], lisWaterLines: [] };
      for (const insElement of insData.elements) {
        const objTags = insElement.tags || {};
        if (insElement.type === 'relation') {
          // Lagos grandes vem como relacao: aproveita os contornos externos que ja chegam fechados.
          for (const insMember of insElement.members || []) {
            const lisGeometry = insMember.geometry;
            if (insMember.role !== 'outer' || !lisGeometry || lisGeometry.length < 4) continue;
            const bClosed = lisGeometry[0].lat === lisGeometry[lisGeometry.length - 1].lat && lisGeometry[0].lon === lisGeometry[lisGeometry.length - 1].lon;
            if (bClosed) insFeatures.lisWaterAreas.push(lisGeometry.map((insNode) => toMercator(insNode.lat, insNode.lon)));
          }
          continue;
        }
        if (!insElement.geometry) continue;
        const lisPoints = insElement.geometry.map((insNode) => toMercator(insNode.lat, insNode.lon));
        if (objTags.highway) insFeatures.lisRoads.push({ bMajor: /^(motorway|trunk|primary|secondary)$/.test(objTags.highway), lisPoints });
        else if (objTags.natural === 'water' || objTags.waterway === 'riverbank') insFeatures.lisWaterAreas.push(lisPoints);
        else if (objTags.waterway) insFeatures.lisWaterLines.push(lisPoints);
      }
      return insFeatures;
    } finally {
      clearTimeout(iTimeout);
    }
  }
}

async function ensureGeoData(insLayout) {
  const insBounds = getMapBounds(insLayout);
  const iNx = Math.round(insBounds.insBox.dWidth / 0.8) + 1;
  const iNz = Math.round(insBounds.insBox.dDepth / 0.8) + 1;
  const sKey = [insBounds.dMinX, insBounds.dMinY, insBounds.dSpanX, insBounds.dSpanY].map((dValue) => dValue.toPrecision(9)).join('|') + `|${iNx}x${iNz}`;
  if (insState.objGeoCache.has(sKey)) return insState.objGeoCache.get(sKey);

  setOverlay('Baixando relevo…');
  let lisElevation;
  try {
    lisElevation = await loadTerrain(insBounds, iNx, iNz);
  } catch {
    showToast('Não foi possível baixar o relevo. O mapa foi gerado plano.');
    lisElevation = new Float32Array(iNx * iNz);
  }
  const insGeo = { insBounds, iNx, iNz, lisElevation, insFeatures: { lisRoads: [], lisWaterAreas: [], lisWaterLines: [] }, bFeaturesPending: true };
  insState.objGeoCache.set(sKey, insGeo);

  // Ruas e agua podem demorar (servidor publico sobrecarregado): o modelo aparece antes e e refeito quando elas chegarem.
  loadMapFeatures(insBounds)
    .then((insFeatures) => {
      insGeo.insFeatures = insFeatures;
      insGeo.bFeaturesPending = false;
      scheduleBuild(0);
    })
    .catch((objError) => {
      // Falha nao fica no cache, para a proxima alteracao tentar baixar de novo.
      insState.objGeoCache.delete(sKey);
      insGeo.bFeaturesPending = false;
      document.getElementById('genText').textContent = '';
      document.getElementById('loadingBadge').classList.remove('show');
      showToast(`${objError.message} O modelo segue sem ruas e água.`);
    });
  return insGeo;
}

// ---------- Geometria ----------

// Interpolacao plana pelos mesmos triangulos da malha do terreno, para ruas e trajeto assentarem exatamente na superficie.
function sampleHeight(insField, dX, dZ) {
  const dFx = Math.min(Math.max((dX - insField.dX0) / insField.dStepX, 0), insField.iNx - 1);
  const dFz = Math.min(Math.max((dZ - insField.dZ0) / insField.dStepZ, 0), insField.iNz - 1);
  const iX = Math.min(Math.floor(dFx), insField.iNx - 2);
  const iZ = Math.min(Math.floor(dFz), insField.iNz - 2);
  const dTx = dFx - iX;
  const dTz = dFz - iZ;
  const lisH = insField.lisHeights;
  const dA = lisH[iZ * insField.iNx + iX];
  const dB = lisH[(iZ + 1) * insField.iNx + iX];
  const dC = lisH[iZ * insField.iNx + iX + 1];
  const dD = lisH[(iZ + 1) * insField.iNx + iX + 1];
  if (dTx + dTz <= 1) return dA + dTx * (dC - dA) + dTz * (dB - dA);
  return dD + (1 - dTx) * (dB - dD) + (1 - dTz) * (dC - dD);
}

function polygonToShape(lisPoly) {
  return new THREE.Shape(lisPoly.map(([dX, dZ]) => new THREE.Vector2(dX, -dZ)));
}

// Extruda um poligono XZ para cima, de dBottom ate dTop.
function extrudePolygon(lisPoly, dBottom, dTop, lisHoles = []) {
  const objShape = polygonToShape(lisPoly);
  for (const lisHole of lisHoles) objShape.holes.push(new THREE.Path(lisHole.map(([dX, dZ]) => new THREE.Vector2(dX, -dZ))));
  const objGeo = new THREE.ExtrudeGeometry(objShape, { depth: dTop - dBottom, bevelEnabled: false, curveSegments: 1 });
  objGeo.deleteAttribute('uv');
  objGeo.translate(0, 0, dBottom);
  objGeo.rotateX(-Math.PI / 2);
  return objGeo;
}

// Triangulo orientado: bUp = normal para cima (+y). No plano XZ, area negativa em (x, z) aponta para cima.
function pushFlatTriangle(lisPos, lisA, lisB, lisC, dY, bUp) {
  const bPointsUp = (lisB[0] - lisA[0]) * (lisC[1] - lisA[1]) - (lisB[1] - lisA[1]) * (lisC[0] - lisA[0]) < 0;
  if (bPointsUp !== bUp) [lisB, lisC] = [lisC, lisB];
  pushTriangle(lisPos, [lisA[0], dY, lisA[1]], [lisB[0], dY, lisB[1]], [lisC[0], dY, lisC[1]]);
}

// Parede vertical ao longo de um poligono de area positiva. bOutward: normal para fora do poligono
// (contorno externo) ou para dentro (parede de um rebaixo, onde o material fica do lado de fora).
function pushPolygonWall(lisPos, lisPoly, dBottom, dTop, bOutward) {
  for (let i = 0; i < lisPoly.length; i++) {
    const lisP = lisPoly[i];
    const lisQ = lisPoly[(i + 1) % lisPoly.length];
    const lisPt = [lisP[0], dTop, lisP[1]], lisPb = [lisP[0], dBottom, lisP[1]];
    const lisQt = [lisQ[0], dTop, lisQ[1]], lisQb = [lisQ[0], dBottom, lisQ[1]];
    if (bOutward) {
      pushTriangle(lisPos, lisPt, lisQb, lisPb);
      pushTriangle(lisPos, lisPt, lisQt, lisQb);
    } else {
      pushTriangle(lisPos, lisPt, lisPb, lisQb);
      pushTriangle(lisPos, lisPt, lisQb, lisQt);
    }
  }
}

// Moldura como um unico solido fechado: fundo, parede externa, topo da borda com os dois rebaixos,
// paredes e pisos dos rebaixos. Pecas separadas encostadas geravam malha "nao-manifold" e o
// fatiador preenchia os rebaixos ao consertar.
function buildPlateGeometry(insLayout) {
  const { lisOuter, lisInner, lisRib, lisMapPocket, lisInfoPocket, dPocketFloor, dPlateHeight } = insLayout;
  const lisPos = [];
  const insOuterBox = getBounds(lisOuter);
  const lisCenter = [(insOuterBox.dMinX + insOuterBox.dMaxX) / 2, (insOuterBox.dMinZ + insOuterBox.dMaxZ) / 2];
  for (let i = 0; i < lisOuter.length; i++) pushFlatTriangle(lisPos, lisCenter, lisOuter[i], lisOuter[(i + 1) % lisOuter.length], 0, false);
  pushPolygonWall(lisPos, lisOuter, 0, dPlateHeight, true);

  // Topo da moldura = anel entre o contorno externo e o interno + faixa da nervura.
  // Contorno externo e interno tem o mesmo numero de pontos (getOutline), entao cada trecho vira um quadrilatero.
  // Os pontos de corte dos rebaixos que caem na borda interna entram no trecho, para casar com as paredes dos rebaixos.
  const lisCuts = [...lisMapPocket, ...lisInfoPocket, ...lisRib];
  for (let i = 0; i < lisInner.length; i++) {
    const lisO0 = lisOuter[i], lisO1 = lisOuter[(i + 1) % lisOuter.length];
    const lisI0 = lisInner[i], lisI1 = lisInner[(i + 1) % lisInner.length];
    const dDx = lisI1[0] - lisI0[0], dDz = lisI1[1] - lisI0[1];
    const dLength2 = dDx * dDx + dDz * dDz;
    const lisT = [];
    for (const lisP of lisCuts) {
      const dT = ((lisP[0] - lisI0[0]) * dDx + (lisP[1] - lisI0[1]) * dDz) / dLength2;
      const dDistance = Math.abs((lisP[0] - lisI0[0]) * dDz - (lisP[1] - lisI0[1]) * dDx) / Math.sqrt(dLength2);
      if (dT > 1e-7 && dT < 1 - 1e-7 && dDistance < 1e-6 && !lisT.some((dOther) => Math.abs(dOther - dT) < 1e-7)) lisT.push(dT);
    }
    lisT.sort((dA, dB) => dA - dB);
    const lisChain = [lisI0, ...lisT.map((dT) => [lisI0[0] + dT * dDx, lisI0[1] + dT * dDz]), lisI1];
    pushFlatTriangle(lisPos, lisO0, lisO1, lisI1, dPlateHeight, true);
    for (let k = 0; k < lisChain.length - 1; k++) pushFlatTriangle(lisPos, lisO0, lisChain[k], lisChain[k + 1], dPlateHeight, true);
  }
  const insRibBox = getBounds(lisRib);
  const lisRibCenter = [(insRibBox.dMinX + insRibBox.dMaxX) / 2, (insRibBox.dMinZ + insRibBox.dMaxZ) / 2];
  for (let i = 0; i < lisRib.length; i++) pushFlatTriangle(lisPos, lisRibCenter, lisRib[i], lisRib[(i + 1) % lisRib.length], dPlateHeight, true);

  for (const lisPocket of [lisMapPocket, lisInfoPocket]) {
    pushPolygonWall(lisPos, lisPocket, dPocketFloor, dPlateHeight, false);
    const insBox = getBounds(lisPocket);
    const lisPocketCenter = [(insBox.dMinX + insBox.dMaxX) / 2, (insBox.dMinZ + insBox.dMaxZ) / 2];
    for (let i = 0; i < lisPocket.length; i++) pushFlatTriangle(lisPos, lisPocketCenter, lisPocket[i], lisPocket[(i + 1) % lisPocket.length], dPocketFloor, true);
  }
  return geometryFromPositions(lisPos);
}

function buildTerrainGeometry(insField, lisPoly, dBottom) {
  const { iNx, iNz, dX0, dZ0, dStepX, dStepZ } = insField;
  const lisPos = [];
  const lisInside = new Uint8Array(iNx * iNz);
  for (let j = 0; j < iNz; j++) {
    for (let i = 0; i < iNx; i++) lisInside[j * iNx + i] = isInsideConvex(lisPoly, dX0 + i * dStepX, dZ0 + j * dStepZ) ? 1 : 0;
  }
  for (let j = 0; j < iNz - 1; j++) {
    for (let i = 0; i < iNx - 1; i++) {
      for (const lisTri of [[[i, j], [i, j + 1], [i + 1, j]], [[i + 1, j], [i, j + 1], [i + 1, j + 1]]]) {
        const lisXz = lisTri.map(([iI, iJ]) => [dX0 + iI * dStepX, dZ0 + iJ * dStepZ]);
        const bAllInside = lisTri.every(([iI, iJ]) => lisInside[iJ * iNx + iI]);
        const lisPoly2 = bAllInside ? lisXz : clipConvex(lisXz, lisPoly);
        for (let k = 1; k < lisPoly2.length - 1; k++) {
          for (const lisP of [lisPoly2[0], lisPoly2[k], lisPoly2[k + 1]]) lisPos.push(lisP[0], sampleHeight(insField, lisP[0], lisP[1]), lisP[1]);
        }
      }
    }
  }

  // Contorno com os mesmos pontos onde as linhas da malha cruzam a borda, para a parede fechar sem frestas.
  const lisRing = [];
  for (let e = 0; e < lisPoly.length; e++) {
    const lisP = lisPoly[e];
    const lisQ = lisPoly[(e + 1) % lisPoly.length];
    const dUp = (lisP[0] - dX0) / dStepX, dVp = (lisP[1] - dZ0) / dStepZ;
    const dUq = (lisQ[0] - dX0) / dStepX, dVq = (lisQ[1] - dZ0) / dStepZ;
    const lisT = [];
    for (const [dFp, dFq] of [[dUp, dUq], [dVp, dVq], [dUp + dVp, dUq + dVq]]) {
      if (Math.abs(dFq - dFp) < 1e-12) continue;
      for (let k = Math.ceil(Math.min(dFp, dFq)); k <= Math.floor(Math.max(dFp, dFq)); k++) {
        const dT = (k - dFp) / (dFq - dFp);
        if (dT > 1e-9 && dT < 1 - 1e-9) lisT.push(dT);
      }
    }
    lisT.sort((dA, dB) => dA - dB);
    lisRing.push(lisP);
    for (const dT of lisT) lisRing.push([lisP[0] + dT * (lisQ[0] - lisP[0]), lisP[1] + dT * (lisQ[1] - lisP[1])]);
  }
  const insBox = getBounds(lisPoly);
  const dCx = (insBox.dMinX + insBox.dMaxX) / 2;
  const dCz = (insBox.dMinZ + insBox.dMaxZ) / 2;
  for (let k = 0; k < lisRing.length; k++) {
    const lisP = lisRing[k];
    const lisQ = lisRing[(k + 1) % lisRing.length];
    const lisPt = [lisP[0], sampleHeight(insField, lisP[0], lisP[1]), lisP[1]];
    const lisQt = [lisQ[0], sampleHeight(insField, lisQ[0], lisQ[1]), lisQ[1]];
    const lisPb = [lisP[0], dBottom, lisP[1]];
    const lisQb = [lisQ[0], dBottom, lisQ[1]];
    pushTriangle(lisPos, lisPt, lisQb, lisPb);
    pushTriangle(lisPos, lisPt, lisQt, lisQb);
    pushTriangle(lisPos, [dCx, dBottom, dCz], [lisQ[0], dBottom, lisQ[1]], [lisP[0], dBottom, lisP[1]]);
  }

  const objGeo = new THREE.BufferGeometry();
  objGeo.setAttribute('position', new THREE.Float32BufferAttribute(lisPos, 3));
  return toCreasedNormals(objGeo, Math.PI / 5);
}

function pushTriangle(lisPos, lisA, lisB, lisC) {
  lisPos.push(lisA[0], lisA[1], lisA[2], lisB[0], lisB[1], lisB[2], lisC[0], lisC[1], lisC[2]);
}

// Faixa com secao retangular que acompanha o terreno. Usada para as ruas e para o trajeto.
function appendRibbon(lisPos, lisPoints, dWidth, insField, dTop, dBottom) {
  const iCount = lisPoints.length;
  if (iCount < 2) return;
  const lisLeft = [];
  const lisRight = [];
  for (let i = 0; i < iCount; i++) {
    const lisPrev = lisPoints[Math.max(i - 1, 0)];
    const lisCurr = lisPoints[i];
    const lisNext = lisPoints[Math.min(i + 1, iCount - 1)];
    let dInX = lisCurr[0] - lisPrev[0], dInZ = lisCurr[1] - lisPrev[1];
    let dOutX = lisNext[0] - lisCurr[0], dOutZ = lisNext[1] - lisCurr[1];
    if (i === 0) { dInX = dOutX; dInZ = dOutZ; }
    if (i === iCount - 1) { dOutX = dInX; dOutZ = dInZ; }
    const dInLen = Math.hypot(dInX, dInZ) || 1;
    const dOutLen = Math.hypot(dOutX, dOutZ) || 1;
    const dNoutX = -dOutZ / dOutLen, dNoutZ = dOutX / dOutLen;
    let dNx = -dInZ / dInLen + dNoutX, dNz = dInX / dInLen + dNoutZ;
    const dNLen = Math.hypot(dNx, dNz) || 1;
    dNx /= dNLen; dNz /= dNLen;
    // Compensacao de esquina (miter) limitada para curvas fechadas nao gerarem pontas enormes.
    const dMiter = Math.min(1 / Math.max(dNx * dNoutX + dNz * dNoutZ, 0.5), 2) * (dWidth / 2);
    const dLx = lisCurr[0] + dNx * dMiter, dLz = lisCurr[1] + dNz * dMiter;
    const dRx = lisCurr[0] - dNx * dMiter, dRz = lisCurr[1] - dNz * dMiter;
    const dHl = sampleHeight(insField, dLx, dLz);
    const dHr = sampleHeight(insField, dRx, dRz);
    lisLeft.push([[dLx, dHl + dTop, dLz], [dLx, dHl + dBottom, dLz]]);
    lisRight.push([[dRx, dHr + dTop, dRz], [dRx, dHr + dBottom, dRz]]);
  }
  for (let i = 0; i < iCount - 1; i++) {
    const [lisL0t, lisL0b] = lisLeft[i];
    const [lisL1t, lisL1b] = lisLeft[i + 1];
    const [lisR0t, lisR0b] = lisRight[i];
    const [lisR1t, lisR1b] = lisRight[i + 1];
    pushTriangle(lisPos, lisL0t, lisL1t, lisR0t);
    pushTriangle(lisPos, lisR0t, lisL1t, lisR1t);
    pushTriangle(lisPos, lisL0b, lisR0b, lisL1b);
    pushTriangle(lisPos, lisR0b, lisR1b, lisL1b);
    pushTriangle(lisPos, lisL0t, lisL0b, lisL1b);
    pushTriangle(lisPos, lisL0t, lisL1b, lisL1t);
    pushTriangle(lisPos, lisR0t, lisR1b, lisR0b);
    pushTriangle(lisPos, lisR0t, lisR1t, lisR1b);
  }
  const [lisS0t, lisS0b] = lisLeft[0];
  const [lisS1t, lisS1b] = lisRight[0];
  pushTriangle(lisPos, lisS0t, lisS1t, lisS1b);
  pushTriangle(lisPos, lisS0t, lisS1b, lisS0b);
  const [lisE0t, lisE0b] = lisLeft[iCount - 1];
  const [lisE1t, lisE1b] = lisRight[iCount - 1];
  pushTriangle(lisPos, lisE0t, lisE1b, lisE1t);
  pushTriangle(lisPos, lisE0t, lisE0b, lisE1b);
}

function geometryFromPositions(lisPos) {
  const objGeo = new THREE.BufferGeometry();
  objGeo.setAttribute('position', new THREE.Float32BufferAttribute(lisPos, 3));
  objGeo.computeVertexNormals();
  return objGeo;
}

// Converte uma lista de pontos Mercator em trechos (em mm) que ficam dentro do poligono; o que sai da peca e descartado.
function projectAndClip(lisMercator, insBounds, lisPoly, dMinStep) {
  const lisRuns = [];
  let lisRun = [];
  for (const [dMx, dMy] of lisMercator) {
    const dX = insBounds.insBox.dMinX + (dMx - insBounds.dMinX) * insBounds.dScale;
    const dZ = insBounds.insBox.dMinZ + (dMy - insBounds.dMinY) * insBounds.dScale;
    if (!isInsideConvex(lisPoly, dX, dZ)) {
      if (lisRun.length > 1) lisRuns.push(lisRun);
      lisRun = [];
      continue;
    }
    const lisLast = lisRun[lisRun.length - 1];
    // Pontos muito proximos geram triangulos degenerados e pioram a impressao.
    if (!lisLast || Math.hypot(dX - lisLast[0], dZ - lisLast[1]) >= dMinStep) lisRun.push([dX, dZ]);
  }
  if (lisRun.length > 1) lisRuns.push(lisRun);
  return lisRuns;
}

// Ponto dentro de poligono qualquer (lagos nao sao convexos), por contagem de cruzamentos.
function isInsidePolygon(lisPoly, dX, dZ) {
  let bInside = false;
  for (let i = 0, j = lisPoly.length - 1; i < lisPoly.length; j = i++) {
    const [dXi, dZi] = lisPoly[i];
    const [dXj, dZj] = lisPoly[j];
    if ((dZi > dZ) !== (dZj > dZ) && dX < ((dXj - dXi) * (dZ - dZi)) / (dZj - dZi) + dXi) bInside = !bInside;
  }
  return bInside;
}

// Lagos: o terreno dentro da agua vira um plano no nivel mais baixo e a lamina de agua fica por cima.
// Precisa rodar antes de montar terreno, ruas e trajeto, porque altera as alturas da malha.
function flattenWaterAreas(lisWaterAreas, insBounds, insField, lisClip) {
  const lisResult = [];
  for (const lisMercator of lisWaterAreas) {
    const lisProjected = lisMercator.map(([dMx, dMy]) => [
      insBounds.insBox.dMinX + (dMx - insBounds.dMinX) * insBounds.dScale,
      insBounds.insBox.dMinZ + (dMy - insBounds.dMinY) * insBounds.dScale,
    ]);
    const lisPoly = clipConvex(lisProjected, lisClip).filter((lisP, i, lisAll) => {
      const lisQ = lisAll[(i + 1) % lisAll.length];
      return Math.hypot(lisQ[0] - lisP[0], lisQ[1] - lisP[1]) > 0.05;
    });
    if (lisPoly.length < 3) continue;
    const insBox = getBounds(lisPoly);
    if (insBox.dWidth * insBox.dDepth < 4) continue;
    const iI0 = Math.max(0, Math.floor((insBox.dMinX - insField.dX0) / insField.dStepX));
    const iI1 = Math.min(insField.iNx - 1, Math.ceil((insBox.dMaxX - insField.dX0) / insField.dStepX));
    const iJ0 = Math.max(0, Math.floor((insBox.dMinZ - insField.dZ0) / insField.dStepZ));
    const iJ1 = Math.min(insField.iNz - 1, Math.ceil((insBox.dMaxZ - insField.dZ0) / insField.dStepZ));
    const lisInside = [];
    let dLevel = Infinity;
    for (let j = iJ0; j <= iJ1; j++) {
      for (let i = iI0; i <= iI1; i++) {
        if (!isInsidePolygon(lisPoly, insField.dX0 + i * insField.dStepX, insField.dZ0 + j * insField.dStepZ)) continue;
        lisInside.push(j * insField.iNx + i);
        dLevel = Math.min(dLevel, insField.lisHeights[j * insField.iNx + i]);
      }
    }
    for (const [dX, dZ] of lisPoly) dLevel = Math.min(dLevel, sampleHeight(insField, dX, dZ));
    for (const iIndex of lisInside) insField.lisHeights[iIndex] = dLevel;
    lisResult.push({ lisPoly, dLevel });
  }
  return lisResult;
}

function buildWaterAreaGeometry(lisWater, lisPos) {
  for (const { lisPoly, dLevel } of lisWater) {
    const dTop = dLevel + 0.3;
    const dBottom = dLevel - 0.6;
    const lisFaces = THREE.ShapeUtils.triangulateShape(lisPoly.map(([dX, dZ]) => new THREE.Vector2(dX, dZ)), []);
    for (const [iA, iB, iC] of lisFaces) {
      let lisA = lisPoly[iA], lisB = lisPoly[iB], lisC = lisPoly[iC];
      // Triangulo com area negativa em (x, z) aponta para cima; garante isso antes de montar topo e fundo.
      if ((lisB[0] - lisA[0]) * (lisC[1] - lisA[1]) - (lisB[1] - lisA[1]) * (lisC[0] - lisA[0]) > 0) [lisB, lisC] = [lisC, lisB];
      pushTriangle(lisPos, [lisA[0], dTop, lisA[1]], [lisB[0], dTop, lisB[1]], [lisC[0], dTop, lisC[1]]);
      pushTriangle(lisPos, [lisA[0], dBottom, lisA[1]], [lisC[0], dBottom, lisC[1]], [lisB[0], dBottom, lisB[1]]);
    }
    let dArea = 0;
    for (let i = 0; i < lisPoly.length; i++) {
      const lisQ = lisPoly[(i + 1) % lisPoly.length];
      dArea += lisPoly[i][0] * lisQ[1] - lisQ[0] * lisPoly[i][1];
    }
    for (let i = 0; i < lisPoly.length; i++) {
      const lisP = lisPoly[i];
      const lisQ = lisPoly[(i + 1) % lisPoly.length];
      const lisPt = [lisP[0], dTop, lisP[1]], lisPb = [lisP[0], dBottom, lisP[1]];
      const lisQt = [lisQ[0], dTop, lisQ[1]], lisQb = [lisQ[0], dBottom, lisQ[1]];
      if (dArea > 0) {
        pushTriangle(lisPos, lisPt, lisQb, lisPb);
        pushTriangle(lisPos, lisPt, lisQt, lisQb);
      } else {
        pushTriangle(lisPos, lisPt, lisPb, lisQb);
        pushTriangle(lisPos, lisPt, lisQb, lisQt);
      }
    }
  }
}

function cleanText(sText) {
  let sClean = String(sText || '').toUpperCase().trim();
  // A fonte reserva (helvetiker) nao tem acentos.
  if (insState.bAsciiFont) sClean = sClean.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '');
  return sClean.replace(/[^\x20-\x7E -ÿ]/g, '');
}

function makeTextLine(sText, dSize) {
  const objGeo = new TextGeometry(sText, { font: insState.objFont, size: dSize, height: insState.dTextHeight, curveSegments: 5 });
  objGeo.computeBoundingBox();
  objGeo.translate(-objGeo.boundingBox.min.x, 0, 0);
  objGeo.deleteAttribute('uv');
  return { objGeo: objGeo.index ? objGeo.toNonIndexed() : objGeo, dWidth: objGeo.boundingBox.max.x - objGeo.boundingBox.min.x };
}

function buildInfoTextGeometry(insLayout) {
  const sTitle = cleanText(document.getElementById('inTitle').value);
  const sName = cleanText(document.getElementById('inName').value);
  const sDate = cleanText(document.getElementById('inDate').value);
  const lisStats = insState.lisStats.filter((insStat) => insStat.sType !== 'nenhum' && insStat.sValue.trim());
  const lisGeos = [];

  if (insState.sInfoLayout === 'linha') {
    // Blocos lado a lado: titulo/subtitulo e cada estatistica com seu rotulo, separados por divisores.
    const lisBlocks = [];
    const sSubtitle = [sName, sDate].filter(Boolean).join(' · ');
    const lisTitle = [];
    if (sTitle) lisTitle.push([sTitle, 6.2]);
    if (sSubtitle) lisTitle.push([sSubtitle, 2.8]);
    if (lisTitle.length) lisBlocks.push(lisTitle);
    for (const insStat of lisStats) {
      const lisLines = [[cleanText(insStat.sValue), 5.4]];
      if (insState.bShowLabels) lisLines.push([cleanText(STAT_LABELS_3D[insStat.sType]), 2.4]);
      lisBlocks.push(lisLines);
    }
    let dCursor = 0;
    lisBlocks.forEach((lisLines, iBlock) => {
      let dY = 0;
      let dWidth = 0;
      lisLines.forEach(([sText, dSize], iLine) => {
        if (iLine > 0) dY -= dSize + 1.6;
        const insLine = makeTextLine(sText, dSize);
        insLine.objGeo.translate(dCursor, dY, 0);
        lisGeos.push(insLine.objGeo);
        dWidth = Math.max(dWidth, insLine.dWidth);
      });
      dCursor += dWidth;
      if (iBlock < lisBlocks.length - 1) {
        const dTop = lisLines[0][1];
        const objDivider = new THREE.BoxGeometry(0.6, dTop - dY + 2, insState.dTextHeight).toNonIndexed();
        objDivider.deleteAttribute('uv');
        objDivider.translate(dCursor + 3.5, (dTop + dY) / 2, insState.dTextHeight / 2);
        lisGeos.push(objDivider);
        dCursor += 7;
      }
    });
  } else {
    // Linhas centralizadas. "centro" junta as estatisticas numa linha; "coluna" empilha valor e rotulo.
    const lisLines = [];
    if (sTitle) lisLines.push([sTitle, 7, 0]);
    if (insState.sInfoLayout === 'centro') {
      if (lisStats.length) lisLines.push([lisStats.map((insStat) => cleanText(insStat.sValue)).join('  ·  '), 5.6, 2.4]);
      if (sName) lisLines.push([sName, 3.4, 2.6]);
      if (sDate) lisLines.push([sDate, 2.8, 1.4]);
    } else {
      const sSubtitle = [sName, sDate].filter(Boolean).join(' · ');
      if (sSubtitle) lisLines.push([sSubtitle, 2.8, 1.6]);
      for (const insStat of lisStats) {
        lisLines.push([cleanText(insStat.sValue), 5.6, insState.bShowLabels ? 4 : 2.4]);
        if (insState.bShowLabels) lisLines.push([cleanText(STAT_LABELS_3D[insStat.sType]), 2.3, 1.2]);
      }
    }
    let dY = 0;
    lisLines.forEach(([sText, dSize, dGap], i) => {
      if (i > 0) dY -= dSize + dGap;
      const insLine = makeTextLine(sText, dSize);
      insLine.objGeo.translate(-insLine.dWidth / 2, dY, 0);
      lisGeos.push(insLine.objGeo);
    });
  }
  if (!lisGeos.length) return null;

  const objMerged = mergeGeometries(lisGeos);
  lisGeos.forEach((objGeo) => objGeo.dispose());
  objMerged.computeBoundingBox();
  const objBox = objMerged.boundingBox;
  const dTextWidth = objBox.max.x - objBox.min.x;
  const dTextHeight = objBox.max.y - objBox.min.y;
  const insRect = fitRectInPolygon(insetConvex(insLayout.lisInfoInsert, 2.5), dTextWidth / dTextHeight);
  const dScale = (insRect.dWidth / dTextWidth) * (insState.dTextScale / 100);
  objMerged.translate(-(objBox.min.x + objBox.max.x) / 2, -(objBox.min.y + objBox.max.y) / 2, 0);
  objMerged.scale(dScale, dScale, 1);
  objMerged.rotateX(-Math.PI / 2);
  // Gravado: as letras ficam embutidas na plaquinha, no mesmo nivel do topo, como uma peca de outra cor.
  const dTextBase = insState.sTextStyle === 'gravado' ? insLayout.dPlateHeight - insState.dTextHeight + 0.02 :insLayout.dPlateHeight - 0.01;
  objMerged.translate(insRect.dCx, dTextBase, insRect.dCz);
  objMerged.computeVertexNormals();
  return objMerged;
}

function getGeometryVolume(objGeo) {
  const lisPos = objGeo.attributes.position.array;
  const lisIndex = objGeo.index ? objGeo.index.array : null;
  const iTriangles = lisIndex ? lisIndex.length / 3 : lisPos.length / 9;
  let dVolume = 0;
  for (let t = 0; t < iTriangles; t++) {
    const iA = (lisIndex ? lisIndex[t * 3] : t * 3) * 3;
    const iB = (lisIndex ? lisIndex[t * 3 + 1] : t * 3 + 1) * 3;
    const iC = (lisIndex ? lisIndex[t * 3 + 2] : t * 3 + 2) * 3;
    dVolume += (lisPos[iA] * (lisPos[iB + 1] * lisPos[iC + 2] - lisPos[iB + 2] * lisPos[iC + 1])
      - lisPos[iA + 1] * (lisPos[iB] * lisPos[iC + 2] - lisPos[iB + 2] * lisPos[iC])
      + lisPos[iA + 2] * (lisPos[iB] * lisPos[iC + 1] - lisPos[iB + 1] * lisPos[iC])) / 6;
  }
  return Math.abs(dVolume);
}

async function buildModel() {
  if (!insState.insRoute || !insState.objFont) return;
  const iToken = ++insState.iLoadToken;
  const insLayout = getPlateLayout();
  const insGeo = await ensureGeoData(insLayout);
  if (iToken !== insState.iLoadToken) return;
  setOverlay('Gerando modelo 3D…');
  await new Promise((fnResolve) => requestAnimationFrame(() => setTimeout(fnResolve, 0)));
  const dStart = performance.now();

  const { iNx, iNz, insBounds, insFeatures } = insGeo;
  const lisElevation = smoothElevation(insGeo.lisElevation, iNx, iNz, insState.iSmooth);
  const bTerrain = insState.sMapStyle === 'relevo-ruas' || insState.sMapStyle === 'relevo';
  const bRoads = insState.sMapStyle === 'relevo-ruas' || insState.sMapStyle === 'ruas';
  const bWater = insState.bShowWater && insState.sMapStyle !== 'trajeto';

  // Normaliza a altitude: areas planas ficam baixas, sem exagerar o ruido.
  let dMinEle = Infinity, dMaxEle = -Infinity;
  for (const dEle of lisElevation) { dMinEle = Math.min(dMinEle, dEle); dMaxEle = Math.max(dMaxEle, dEle); }
  const dRange = Math.max(dMaxEle - dMinEle, 80);
  const dMapFloor = insLayout.dPlateHeight + 0.8;
  const lisHeights = new Float32Array(iNx * iNz);
  for (let i = 0; i < lisHeights.length; i++) lisHeights[i] = dMapFloor + (bTerrain ? ((lisElevation[i] - dMinEle) / dRange) * insState.dRelief : 0);
  const insField = {
    lisHeights, iNx, iNz,
    dX0: insBounds.insBox.dMinX,
    dZ0: insBounds.insBox.dMinZ,
    dStepX: insBounds.insBox.dWidth / (iNx - 1),
    dStepZ: insBounds.insBox.dDepth / (iNz - 1),
  };

  for (const objMesh of objModel.children) {
    objMesh.geometry.dispose();
    objMesh.material.dispose();
  }
  objModel.clear();

  const lisFeatureClip = insetConvex(insLayout.lisMapInsert, 0.8);
  const lisWaterAreas = bWater ? flattenWaterAreas(insFeatures.lisWaterAreas, insBounds, insField, lisFeatureClip) : [];

  const lisParts = [
    { sName: 'placa', sLabel: 'Placa', sGroup: 'placa', objGeo: buildPlateGeometry(insLayout), sColor: insState.sColorPlate },
    { sName: 'terreno', sLabel: 'Terreno', sGroup: 'mapa', objGeo: buildTerrainGeometry(insField, insLayout.lisMapInsert, insLayout.dPocketFloor), sColor: insState.sColorPlate },
  ];
  if (bWater) {
    const lisWaterPos = [];
    buildWaterAreaGeometry(lisWaterAreas, lisWaterPos);
    for (const lisLine of insFeatures.lisWaterLines) {
      for (const lisRun of projectAndClip(lisLine, insBounds, lisFeatureClip, 0.3)) appendRibbon(lisWaterPos, lisRun, insState.dWaterWidth, insField, 0.3, -0.5);
    }
    if (lisWaterPos.length) lisParts.push({ sName: 'agua', sLabel: 'Água', sGroup: 'mapa', objGeo: geometryFromPositions(lisWaterPos), sColor: insState.sColorWater });
  }
  if (bRoads) {
    const lisRoadPos = [];
    for (const insRoad of insFeatures.lisRoads) {
      const dWidth = insState.dRoadWidth * (insRoad.bMajor ? 1.6 : 1);
      for (const lisRun of projectAndClip(insRoad.lisPoints, insBounds, lisFeatureClip, 0.3)) appendRibbon(lisRoadPos, lisRun, dWidth, insField, insState.dRoadLift, -0.5);
    }
    if (lisRoadPos.length) {
      lisParts.push({ sName: 'ruas', sLabel: 'Ruas', sGroup: 'mapa', objGeo: geometryFromPositions(lisRoadPos), sColor: insState.sRoadColor === 'cinza' ? insState.sColorRoads : insState.sColorPlate });
    }
  }
  const lisRoutePos = [];
  const lisRouteMercator = insState.insRoute.lisPoints.map((insPoint) => toMercator(insPoint.dLat, insPoint.dLon));
  for (const lisRun of projectAndClip(lisRouteMercator, insBounds, insetConvex(insLayout.lisMapInsert, 0.8), 0.5)) {
    appendRibbon(lisRoutePos, lisRun, insState.dRouteWidth, insField, insState.dRouteLift, -0.6);
  }
  lisParts.push({ sName: 'trajeto', sLabel: 'Trajeto', sGroup: 'mapa', objGeo: geometryFromPositions(lisRoutePos), sColor: insState.sRouteColor });
  lisParts.push({ sName: 'placa-texto', sLabel: 'Base do texto', sGroup: 'texto', objGeo: extrudePolygon(insLayout.lisInfoInsert, insLayout.dPocketFloor, insLayout.dPlateHeight), sColor: insState.sColorPlate });
  const objText = buildInfoTextGeometry(insLayout);
  if (objText) lisParts.push({ sName: 'texto', sLabel: 'Texto', sGroup: 'texto', objGeo: objText, sColor: insState.sColorText });

  for (const insPart of lisParts) {
    const objMesh = new THREE.Mesh(insPart.objGeo, new THREE.MeshStandardMaterial({
      color: insPart.sColor,
      roughness: 0.85,
      metalness: 0,
      side: ['ruas', 'trajeto', 'agua'].includes(insPart.sName) ? THREE.DoubleSide : THREE.FrontSide,
    }));
    objMesh.userData.sGroup = insPart.sGroup;
    objModel.add(objMesh);
  }
  insState.lisParts = lisParts;
  applyAssembled();

  let dVolume = 0;
  let dMaxY = 0;
  for (const insPart of lisParts) {
    dVolume += getGeometryVolume(insPart.objGeo);
    insPart.objGeo.computeBoundingBox();
    dMaxY = Math.max(dMaxY, insPart.objGeo.boundingBox.max.y);
  }
  // Estimativa para PLA com paredes + 15% de preenchimento: ~45% do volume solido.
  const dGrams = (dVolume / 1000) * 1.24 * 0.45;
  const iColors = new Set(lisParts.map((insPart) => insPart.sColor)).size;
  // Mesma ordem usada no 3MF: cada cor diferente e um filamento, na ordem em que aparece nas partes.
  const objLegend = document.getElementById('filamentLegend');
  objLegend.innerHTML = '';
  const lisLegendColors = [...new Set(lisParts.map((insPart) => insPart.sColor.toUpperCase()))];
  lisLegendColors.forEach((sColor, i) => {
    const objItem = document.createElement('div');
    objItem.className = 'legend-item';
    const objSwatch = document.createElement('i');
    objSwatch.style.background = sColor;
    const objText = document.createElement('span');
    const sParts = lisParts.filter((insPart) => insPart.sColor.toUpperCase() === sColor).map((insPart) => insPart.sLabel).join(', ');
    objText.textContent = `Filamento ${i + 1}: ${sParts}`;
    objItem.append(objSwatch, objText);
    objLegend.append(objItem);
  });
  document.getElementById('estimateText').textContent = `~${Math.round(dGrams)} g de PLA · ${iColors} cores · 3 peças`;
  insState.dGrams = dGrams;
  insState.sDimensions = `${insLayout.insOuterBox.dWidth.toFixed(0)} × ${insLayout.insOuterBox.dDepth.toFixed(0)} mm`;
  updateQuote();
  document.getElementById('dimsText').textContent = `${insLayout.insOuterBox.dWidth.toFixed(0)} × ${insLayout.insOuterBox.dDepth.toFixed(0)} × ${dMaxY.toFixed(2)} mm`;
  // Enquanto ruas/agua nao chegam o modelo ja aparece; o aviso so faz sentido se o estilo usa esses dados.
  const bWaitingFeatures = insGeo.bFeaturesPending && (bRoads || bWater);
  document.getElementById('loadingBadge').classList.toggle('show', bWaitingFeatures);
  document.getElementById('genText').textContent = bWaitingFeatures
    ? 'baixando ruas e água do OpenStreetMap…'
    : `gerado em ${((performance.now() - dStart) / 1000).toFixed(1)} s`;
  document.getElementById('downloadBtn').disabled = false;
  document.getElementById('downloadStlBtn').disabled = false;
  document.getElementById('buyBtn').disabled = !insState.insPricing;
  hideOverlay();
}

function applyAssembled() {
  for (const objMesh of objModel.children) objMesh.position.y = insState.bAssembled ? 0 : GROUP_LIFT[objMesh.userData.sGroup];
}

function scheduleBuild(iDelay = 250) {
  clearTimeout(insState.iBuildTimer);
  insState.iBuildTimer = setTimeout(() => buildModel().catch(handleError), iDelay);
}

// ---------- Exportacao ----------

// Converte de Y para cima (three.js) para Z para cima (padrao dos fatiadores), com a peca a partir de x = 0, y = 0.
function toPrintCoords(dX, dY, dZ, insBox) {
  return [dX - insBox.dMinX, insBox.dMaxZ - dZ, dY];
}

function buildThreeMf() {
  const insLayout = getPlateLayout();
  const insBox = insLayout.insOuterBox;
  const lisParts = insState.lisParts;
  // Cada cor diferente vira um filamento; o Bambu Studio e o Orca leem a cor de cada parte pelo numero do filamento.
  const lisColors = [...new Set(lisParts.map((insPart) => insPart.sColor.toUpperCase()))];
  const lisXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="pt-BR" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    // Identificacao exigida pelo Bambu Studio para ler as configuracoes de filamento do arquivo.
    // Sem project_settings.config o Bambu avisa "versao antiga, carregando apenas geometria". E proposital:
    // assim ele mantem a impressora e os filamentos do usuario, e ainda le o filamento de cada parte.
    '<metadata name="Application">BambuStudio-01.10.00.00</metadata>',
    '<metadata name="BambuStudio:3mfVersion">1</metadata>',
    '<metadata name="Title">Rota3D</metadata>',
    '<resources>',
    `<basematerials id="1">${lisParts.map((insPart) => `<base name="${insPart.sLabel}" displaycolor="${insPart.sColor.toUpperCase()}FF"/>`).join('')}</basematerials>`,
  ];
  const lisFootprints = [];
  lisParts.forEach((insPart, iPart) => {
    const lisPos = (insPart.objGeo.index ? insPart.objGeo.toNonIndexed() : insPart.objGeo).attributes.position.array;
    const objVertexMap = new Map();
    const lisVertices = [];
    const lisTriangles = [];
    const lisTri = [];
    const insFoot = { dMinX: Infinity, dMaxX: -Infinity, dMinY: Infinity, dMaxY: -Infinity, dMinZ: Infinity };
    lisFootprints.push(insFoot);
    for (let v = 0; v < lisPos.length / 3; v++) {
      const [dX, dY, dZ] = toPrintCoords(lisPos[v * 3], lisPos[v * 3 + 1], lisPos[v * 3 + 2], insBox);
      insFoot.dMinX = Math.min(insFoot.dMinX, dX); insFoot.dMaxX = Math.max(insFoot.dMaxX, dX);
      insFoot.dMinY = Math.min(insFoot.dMinY, dY); insFoot.dMaxY = Math.max(insFoot.dMaxY, dY);
      insFoot.dMinZ = Math.min(insFoot.dMinZ, dZ);
      const sKey = `${dX.toFixed(3)} ${dY.toFixed(3)} ${dZ.toFixed(3)}`;
      let iVertex = objVertexMap.get(sKey);
      if (iVertex === undefined) {
        iVertex = lisVertices.length;
        objVertexMap.set(sKey, iVertex);
        lisVertices.push(`<vertex x="${dX.toFixed(3)}" y="${dY.toFixed(3)}" z="${dZ.toFixed(3)}"/>`);
      }
      lisTri.push(iVertex);
      if (lisTri.length === 3) {
        if (lisTri[0] !== lisTri[1] && lisTri[1] !== lisTri[2] && lisTri[0] !== lisTri[2]) lisTriangles.push(`<triangle v1="${lisTri[0]}" v2="${lisTri[1]}" v3="${lisTri[2]}"/>`);
        lisTri.length = 0;
      }
    }
    lisXml.push(`<object id="${iPart + 2}" name="${insPart.sLabel}" type="model" pid="1" pindex="${iPart}"><mesh><vertices>${lisVertices.join('')}</vertices><triangles>${lisTriangles.join('')}</triangles></mesh></object>`);
  });

  const lisGroups = insState.sExportMode === 'montado'
    ? [{ sLabel: 'Rota3D', lisIndexes: lisParts.map((_, i) => i) }]
    : [['placa', 'Placa'], ['mapa', 'Mapa'], ['texto', 'Texto']]
      .map(([sGroup, sLabel]) => ({ sLabel, lisIndexes: lisParts.map((insPart, i) => (insPart.sGroup === sGroup ? i : -1)).filter((i) => i >= 0) }))
      .filter((insGroup) => insGroup.lisIndexes.length);

  // Organiza os objetos em fileiras dentro de uma mesa de 256 x 256 mm e centraliza o conjunto.
  const dGap = 8;
  let dCursorX = 0, dCursorY = 0, dRowDepth = 0, dUsedX = 0;
  for (const insGroup of lisGroups) {
    const lisFeet = insGroup.lisIndexes.map((i) => lisFootprints[i]);
    insGroup.insFoot = {
      dMinX: Math.min(...lisFeet.map((insFoot) => insFoot.dMinX)), dMaxX: Math.max(...lisFeet.map((insFoot) => insFoot.dMaxX)),
      dMinY: Math.min(...lisFeet.map((insFoot) => insFoot.dMinY)), dMaxY: Math.max(...lisFeet.map((insFoot) => insFoot.dMaxY)),
      dMinZ: Math.min(...lisFeet.map((insFoot) => insFoot.dMinZ)),
    };
    const dWidth = insGroup.insFoot.dMaxX - insGroup.insFoot.dMinX;
    const dDepth = insGroup.insFoot.dMaxY - insGroup.insFoot.dMinY;
    if (dCursorX > 0 && dCursorX + dWidth > 248) {
      dCursorX = 0;
      dCursorY += dRowDepth + dGap;
      dRowDepth = 0;
    }
    insGroup.dSlotX = dCursorX;
    insGroup.dSlotY = dCursorY;
    dCursorX += dWidth + dGap;
    dUsedX = Math.max(dUsedX, dCursorX - dGap);
    dRowDepth = Math.max(dRowDepth, dDepth);
  }
  const dOffsetX = (256 - dUsedX) / 2;
  const dOffsetY = (256 - (dCursorY + dRowDepth)) / 2;

  let iNextId = lisParts.length + 2;
  const lisItems = [];
  const lisSettings = ['<?xml version="1.0" encoding="UTF-8"?>', '<config>'];
  for (const insGroup of lisGroups) {
    lisXml.push(`<object id="${iNextId}" name="${insGroup.sLabel}" type="model"><components>${insGroup.lisIndexes.map((i) => `<component objectid="${i + 2}"/>`).join('')}</components></object>`);
    const dTx = dOffsetX + insGroup.dSlotX - insGroup.insFoot.dMinX;
    const dTy = dOffsetY + insGroup.dSlotY - insGroup.insFoot.dMinY;
    lisItems.push(`<item objectid="${iNextId}" transform="1 0 0 0 1 0 0 0 1 ${dTx.toFixed(3)} ${dTy.toFixed(3)} ${(-insGroup.insFoot.dMinZ).toFixed(3)}" printable="1"/>`);
    const iFirstExtruder = lisColors.indexOf(lisParts[insGroup.lisIndexes[0]].sColor.toUpperCase()) + 1;
    lisSettings.push(`  <object id="${iNextId}">`, `    <metadata key="name" value="${insGroup.sLabel}"/>`, `    <metadata key="extruder" value="${iFirstExtruder}"/>`);
    for (const i of insGroup.lisIndexes) {
      lisSettings.push(
        `    <part id="${i + 2}" subtype="normal_part">`,
        `      <metadata key="name" value="${lisParts[i].sLabel}"/>`,
        `      <metadata key="extruder" value="${lisColors.indexOf(lisParts[i].sColor.toUpperCase()) + 1}"/>`,
        '    </part>',
      );
    }
    lisSettings.push('  </object>');
    iNextId++;
  }
  lisSettings.push('</config>');
  lisXml.push('</resources>', `<build>${lisItems.join('')}</build>`, '</model>');

  // Nao enviamos project_settings.config: um arquivo parcial faz o Bambu criar perfis de impressora/filamento
  // incompletos (ex.: largura de parede 0). Assim ele mantem os perfis do usuario e so liga cada parte ao filamento.
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="application/xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(lisXml.join('\n')),
    'Metadata/model_settings.config': strToU8(lisSettings.join('\n')),
  });
}

function buildStl(lisParts) {
  const insBox = getPlateLayout().insOuterBox;
  const lisGeos = lisParts.map((insPart) => (insPart.objGeo.index ? insPart.objGeo.toNonIndexed() : insPart.objGeo));
  const iTriangles = lisGeos.reduce((iSum, objGeo) => iSum + objGeo.attributes.position.count / 3, 0);
  const objBuffer = new ArrayBuffer(84 + iTriangles * 50);
  const objView = new DataView(objBuffer);
  objView.setUint32(80, iTriangles, true);
  let iOffset = 84;
  const objAb = new THREE.Vector3();
  const objAc = new THREE.Vector3();
  for (const objGeo of lisGeos) {
    const lisPos = objGeo.attributes.position.array;
    for (let t = 0; t < lisPos.length; t += 9) {
      const lisA = toPrintCoords(lisPos[t], lisPos[t + 1], lisPos[t + 2], insBox);
      const lisB = toPrintCoords(lisPos[t + 3], lisPos[t + 4], lisPos[t + 5], insBox);
      const lisC = toPrintCoords(lisPos[t + 6], lisPos[t + 7], lisPos[t + 8], insBox);
      objAb.set(lisB[0] - lisA[0], lisB[1] - lisA[1], lisB[2] - lisA[2]);
      objAc.set(lisC[0] - lisA[0], lisC[1] - lisA[1], lisC[2] - lisA[2]);
      objAb.cross(objAc).normalize();
      for (const dValue of [objAb.x, objAb.y, objAb.z, ...lisA, ...lisB, ...lisC]) {
        objView.setFloat32(iOffset, dValue || 0, true);
        iOffset += 4;
      }
      iOffset += 2;
    }
  }
  return new Uint8Array(objBuffer);
}

function downloadFile(lisBytes, sFileName, sMime) {
  const objUrl = URL.createObjectURL(new Blob([lisBytes], { type: sMime }));
  const objLink = document.createElement('a');
  objLink.href = objUrl;
  objLink.download = sFileName;
  objLink.click();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}

function getFileSlug() {
  return document.getElementById('inTitle').value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'corrida';
}

// ---------- Interface ----------

function setOverlay(sText) {
  document.getElementById('overlayText').textContent = sText;
  document.getElementById('overlay').classList.add('show');
}

function hideOverlay() {
  document.getElementById('overlay').classList.remove('show');
}

function showToast(sText) {
  const objToast = document.getElementById('toast');
  objToast.textContent = sText;
  objToast.classList.add('show');
  clearTimeout(objToast.iTimer);
  objToast.iTimer = setTimeout(() => objToast.classList.remove('show'), 5000);
}

function handleError(objError) {
  console.error(objError);
  hideOverlay();
  showToast(objError.message || 'Algo deu errado ao gerar o modelo.');
}

function renderStatRows() {
  const objContainer = document.getElementById('statRows');
  objContainer.innerHTML = '';
  insState.lisStats.forEach((insStat) => {
    const objRow = document.createElement('div');
    objRow.className = 'stat-row';
    const objSelect = document.createElement('select');
    for (const [sKey, sLabel] of Object.entries(STAT_TYPES)) objSelect.add(new Option(sLabel, sKey, false, sKey === insStat.sType));
    const objInput = document.createElement('input');
    objInput.value = insStat.sValue;
    objInput.maxLength = 14;
    objInput.disabled = insStat.sType === 'nenhum';
    objSelect.addEventListener('change', () => {
      insStat.sType = objSelect.value;
      insStat.sValue = formatStat(insStat.sType);
      objInput.value = insStat.sValue;
      objInput.disabled = insStat.sType === 'nenhum';
      scheduleBuild();
    });
    objInput.addEventListener('input', () => {
      insStat.sValue = objInput.value;
      scheduleBuild(400);
    });
    objRow.append(objSelect, objInput);
    objContainer.append(objRow);
  });
}

// Sliders: [id do input, chave no estado, id do rotulo, unidade, casas decimais, multiplicador de exibicao]
const SLIDERS = [
  ['inRelief', 'dRelief', 'reliefValue', ' mm', 0, 1],
  ['inSmooth', 'iSmooth', 'smoothValue', '', 0, 1],
  ['inWidth', 'dWidth', 'widthValue', ' mm', 0, 1],
  ['inDepth', 'dDepth', 'depthValue', ' mm', 0, 1],
  ['inCorner', 'dCorner', 'cornerValue', ' mm', 1, 1],
  ['inDivider', 'dDivider', 'dividerValue', ' mm', 1, 1],
  ['inInfoSize', 'dInfoSize', 'infoSizeValue', ' mm', 0, 1],
  ['inRoadLift', 'dRoadLift', 'roadLiftValue', ' mm', 2, 1],
  ['inWaterWidth', 'dWaterWidth', 'waterWidthValue', ' mm', 1, 1],
  ['inRim', 'dRim', 'rimValue', ' mm', 1, 1],
  ['inPlateHeight', 'dPlateHeight', 'plateHeightValue', ' mm', 1, 1],
  ['inPocketDepth', 'dPocketDepth', 'pocketDepthValue', ' mm', 1, 1],
  ['inTextScale', 'dTextScale', 'textScaleValue', '%', 0, 1],
  ['inTextHeight', 'dTextHeight', 'textHeightValue', ' mm', 1, 1],
  ['inFit', 'dFit', 'fitValue', ' mm', 2, 1],
  ['inRouteWidth', 'dRouteWidth', 'routeWidthValue', ' mm', 1, 1],
  ['inRouteLift', 'dRouteLift', 'routeLiftValue', ' mm', 1, 1],
  ['inRoadWidth', 'dRoadWidth', 'roadWidthValue', ' mm', 1, 1],
  ['inPadding', 'dPadding', 'paddingValue', '%', 0, 1],
];

// Reflete o estado atual nos controles (usado ao trocar de formato, que muda divisao e layout do texto).
function syncControls() {
  for (const [sInput, sKey, sLabel, sUnit, iDecimals, dFactor] of SLIDERS) {
    document.getElementById(sInput).value = insState[sKey];
    document.getElementById(sLabel).textContent = `${(insState[sKey] * dFactor).toFixed(iDecimals)}${sUnit}`;
  }
  document.querySelectorAll('.segmented').forEach((objGroup) => {
    objGroup.querySelectorAll('button').forEach((objButton) => objButton.classList.toggle('active', objButton.dataset.value === insState[objGroup.dataset.setting]));
  });
  // Circulo e hexagono tem a profundidade definida pela largura.
  if (insState.sShape === 'circle') insState.dDepth = insState.dWidth;
  if (insState.sShape === 'hex') insState.dDepth = Math.round(insState.dWidth * Math.cos(Math.PI / 6));
  document.getElementById('inDepth').value = insState.dDepth;
  document.getElementById('inDepth').disabled = insState.sShape !== 'rect';
  document.getElementById('depthValue').textContent = `${insState.dDepth} mm`;
  document.getElementById('inCorner').disabled = insState.sShape !== 'rect';
  const sPresetLabel = insState.sPreset ? PRESETS[insState.sPreset].sLabel : 'Personalizado';
  document.getElementById('presetLabel').textContent = `${sPresetLabel} · ${SHAPE_LABELS[insState.sShape]} ${insState.dWidth} × ${insState.dDepth} mm`;
  document.querySelectorAll('#presetGrid .preset').forEach((objItem) => objItem.classList.toggle('active', objItem.dataset.preset === insState.sPreset));
  renderColorPickers();
  document.getElementById('inShowLabels').checked = insState.bShowLabels;
  document.getElementById('inShowWater').checked = insState.bShowWater;
}

// ---------- Abas do celular ----------
// No celular so a secao da aba escolhida aparece embaixo do 3D; no PC tudo continua visivel.
const MOBILE_TAB_SIDE = { trajeto: 'left', formato: 'left', textos: 'left', estilo: 'right', cores: 'right', ajustes: 'right' };
const insMobileTabs = { sTab: 'trajeto' };

function setMobileTab(sTab) {
  insMobileTabs.sTab = sTab;
  document.body.dataset.mside = MOBILE_TAB_SIDE[sTab];
  document.querySelectorAll('[data-tab]').forEach((objEl) => objEl.classList.toggle('m-off', objEl.dataset.tab !== sTab));
  document.querySelectorAll('#mobileTabs button').forEach((objButton) => {
    const bActive = objButton.dataset.mtab === sTab;
    objButton.classList.toggle('active', bActive);
    objButton.setAttribute('aria-current', bActive ? 'page' : 'false');
  });
  document.querySelector('.panel-left').scrollTop = 0;
  document.querySelector('.panel-scroll').scrollTop = 0;
}
document.querySelectorAll('#mobileTabs button').forEach((objButton) => objButton.addEventListener('click', () => setMobileTab(objButton.dataset.mtab)));
setMobileTab('trajeto');

function loadRouteFromText(sText, sFileName) {
  const insRoute = parseGpx(sText);
  insState.insRoute = insRoute;
  insState.objGeoCache.clear();
  document.getElementById('fileName').textContent = sFileName;
  // Celular: com o GPX carregado, o proximo passo e escolher o formato.
  if (insMobileTabs.sTab === 'trajeto') setMobileTab('formato');
  document.getElementById('routeName').textContent = insRoute.sName || sFileName.replace(/\.gpx$/i, '');
  document.getElementById('inTitle').value = (insRoute.sName || 'Minha Corrida').slice(0, 40);
  document.getElementById('inDate').value = Number.isFinite(insRoute.insStats.iStartTime)
    ? new Date(insRoute.insStats.iStartTime).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
    : '';
  for (const insStat of insState.lisStats) insStat.sValue = formatStat(insStat.sType);
  renderStatRows();
  document.getElementById('emptyState').classList.add('hide');
  setCameraView('reset');
  scheduleBuild(0);
}

async function handleFile(objFile) {
  if (!objFile) return;
  if (!/\.gpx$/i.test(objFile.name)) return showToast('Envie um arquivo com extensão .gpx.');
  try {
    loadRouteFromText(await objFile.text(), objFile.name);
  } catch (objError) {
    handleError(objError);
  }
}

document.getElementById('gpxInput').addEventListener('change', (objEvent) => handleFile(objEvent.target.files[0]));
const objDropzone = document.getElementById('dropzone');
for (const sEvent of ['dragenter', 'dragover']) objDropzone.addEventListener(sEvent, (objEvent) => { objEvent.preventDefault(); objDropzone.classList.add('drag'); });
for (const sEvent of ['dragleave', 'drop']) objDropzone.addEventListener(sEvent, () => objDropzone.classList.remove('drag'));
objDropzone.addEventListener('drop', (objEvent) => { objEvent.preventDefault(); handleFile(objEvent.dataTransfer.files[0]); });
document.getElementById('fileName').addEventListener('click', async (objEvent) => {
  if (objEvent.target.id !== 'loadSample') return;
  try {
    const objResponse = await fetch('sample.gpx');
    loadRouteFromText(await objResponse.text(), 'exemplo-ibirapuera.gpx');
  } catch (objError) {
    handleError(objError);
  }
});

document.getElementById('presetGrid').addEventListener('click', (objEvent) => {
  const objButton = objEvent.target.closest('[data-preset]');
  if (!objButton) return;
  const insPreset = PRESETS[objButton.dataset.preset];
  insState.sPreset = objButton.dataset.preset;
  for (const sKey of ['sShape', 'dWidth', 'dDepth', 'sInfoSide', 'dInfoSize', 'sInfoLayout']) insState[sKey] = insPreset[sKey];
  syncControls();
  setCameraView('reset');
  scheduleBuild(0);
});

for (const sId of ['inTitle', 'inName', 'inDate']) document.getElementById(sId).addEventListener('input', () => scheduleBuild(400));

document.querySelectorAll('.segmented').forEach((objGroup) => {
  objGroup.addEventListener('click', (objEvent) => {
    const objButton = objEvent.target.closest('button');
    if (!objButton) return;
    const sSetting = objGroup.dataset.setting;
    insState[sSetting] = objButton.dataset.value;
    if (sSetting === 'sColorPreset') Object.assign(insState, COLOR_PRESETS[insState.sColorPreset]);
    // Mudar o formato da placa a mao deixa de corresponder a um formato pronto.
    if (sSetting === 'sShape' || sSetting === 'sInfoSide') insState.sPreset = '';
    syncControls();
    if (sSetting !== 'sExportMode') scheduleBuild(0);
  });
});

// Cores: o cliente escolhe so entre os filamentos da paleta (painel -> Preço e prazos).
const COLOR_TARGETS = [
  ['sColorPlate', 'Placa e terreno'],
  ['sRouteColor', 'Trajeto'],
  ['sColorText', 'Texto'],
  ['sColorRoads', 'Ruas'],
  ['sColorWater', 'Água'],
];

function hexDistance(sA, sB) {
  const lisA = [1, 3, 5].map((i) => parseInt(sA.slice(i, i + 2), 16));
  const lisB = [1, 3, 5].map((i) => parseInt(sB.slice(i, i + 2), 16));
  return lisA.reduce((dSum, dValue, i) => dSum + (dValue - lisB[i]) ** 2, 0);
}

// Troca qualquer cor fora da paleta pela mais parecida que existe.
function snapColorsToPalette() {
  const lisPalette = insState.lisPalette || [];
  if (!lisPalette.length) return;
  for (const [sKey] of COLOR_TARGETS) {
    const sCurrent = String(insState[sKey]).toLowerCase();
    if (lisPalette.some((insColor) => insColor.sHex === sCurrent)) continue;
    insState[sKey] = lisPalette.reduce((insBest, insColor) => (hexDistance(insColor.sHex, sCurrent) < hexDistance(insBest.sHex, sCurrent) ? insColor : insBest)).sHex;
  }
}

function renderColorPickers() {
  const objBox = document.getElementById('colorPickers');
  if (!objBox) return;
  objBox.innerHTML = '';
  const bRoads = insState.sMapStyle === 'relevo-ruas' || insState.sMapStyle === 'ruas';
  for (const [sKey, sLabel] of COLOR_TARGETS) {
    if (sKey === 'sColorRoads' && (!bRoads || insState.sRoadColor === 'placa')) continue;
    if (sKey === 'sColorWater' && !insState.bShowWater) continue;
    const objRow = document.createElement('div');
    objRow.className = 'color-pick';
    const objLabel = document.createElement('span');
    const objName = (insState.lisPalette || []).find((insColor) => insColor.sHex === String(insState[sKey]).toLowerCase());
    objLabel.textContent = `${sLabel}${objName ? ` · ${objName.sName}` : ''}`;
    const objSwatches = document.createElement('div');
    objSwatches.className = 'swatches';
    for (const insColor of insState.lisPalette || []) {
      const objButton = document.createElement('button');
      objButton.type = 'button';
      objButton.style.setProperty('--c', insColor.sHex);
      objButton.title = insColor.sName;
      objButton.setAttribute('aria-label', `${sLabel}: ${insColor.sName}`);
      objButton.classList.toggle('active', insColor.sHex === String(insState[sKey]).toLowerCase());
      objButton.addEventListener('click', () => {
        insState[sKey] = insColor.sHex;
        renderColorPickers();
        scheduleBuild(0);
      });
      objSwatches.append(objButton);
    }
    objRow.append(objLabel, objSwatches);
    objBox.append(objRow);
  }
}

document.getElementById('inShowLabels').addEventListener('change', (objEvent) => {
  insState.bShowLabels = objEvent.target.checked;
  scheduleBuild(0);
});

document.getElementById('inShowWater').addEventListener('change', (objEvent) => {
  insState.bShowWater = objEvent.target.checked;
  renderColorPickers();
  scheduleBuild(0);
});

for (const [sInput, sKey, sLabel, sUnit, iDecimals, dFactor] of SLIDERS) {
  const objInput = document.getElementById(sInput);
  objInput.addEventListener('input', () => {
    insState[sKey] = Number(objInput.value);
    document.getElementById(sLabel).textContent = `${(insState[sKey] * dFactor).toFixed(iDecimals)}${sUnit}`;
    if (['dWidth', 'dDepth', 'dCorner'].includes(sKey)) {
      insState.sPreset = '';
      syncControls();
    }
    // Mudancas que alteram a area do mapa baixam relevo e ruas de novo, entao esperam o usuario soltar o controle.
    scheduleBuild(['dPadding', 'dInfoSize', 'dRim', 'dWidth', 'dDepth', 'dDivider'].includes(sKey) ? 700 : 250);
  });
}

document.getElementById('assembledToggle').addEventListener('change', (objEvent) => {
  insState.bAssembled = objEvent.target.checked;
  applyAssembled();
});

document.querySelectorAll('[data-view]').forEach((objButton) => objButton.addEventListener('click', () => setCameraView(objButton.dataset.view)));
document.getElementById('gridToggle').addEventListener('click', (objEvent) => {
  objEvent.currentTarget.classList.toggle('active');
  objGrid.visible = objEvent.currentTarget.classList.contains('active');
});

document.getElementById('themeToggle').addEventListener('click', () => {
  const bDark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = bDark ? 'light' : 'dark';
  refreshGrid();
});

document.getElementById('downloadBtn').addEventListener('click', () => {
  if (!insState.lisParts.length) return;
  downloadFile(buildThreeMf(), `rota3d-${getFileSlug()}.3mf`, 'model/3mf');
});

document.getElementById('downloadStlBtn').addEventListener('click', () => {
  if (!insState.lisParts.length) return;
  if (insState.sExportMode === 'montado') {
    downloadFile(buildStl(insState.lisParts), `rota3d-${getFileSlug()}.stl`, 'model/stl');
    return;
  }
  const objFiles = {};
  for (const insPart of insState.lisParts) objFiles[`${insPart.sGroup}-${insPart.sName}.stl`] = buildStl([insPart]);
  downloadFile(zipSync(objFiles), `rota3d-${getFileSlug()}-pecas.zip`, 'application/zip');
});

// ---------- Preco e encomenda ----------

// Trocas de filamento: as pecas separadas ficam apoiadas na mesa (cada grupo comeca em Z 0) e sao
// impressas juntas; em cada camada com k cores o Bambu troca k-1 vezes. Igual a countSwaps no server.js.
function countSwaps(dLayerHeight) {
  const lisParts = insState.lisParts.map((insPart) => {
    insPart.objGeo.computeBoundingBox();
    return { sGroup: insPart.sGroup, dMinZ: insPart.objGeo.boundingBox.min.y, dMaxZ: insPart.objGeo.boundingBox.max.y, sColor: insPart.sColor.toLowerCase() };
  });
  const objGroupMin = {};
  for (const insPart of lisParts) objGroupMin[insPart.sGroup] = Math.min(objGroupMin[insPart.sGroup] ?? Infinity, insPart.dMinZ);
  const lisRanges = lisParts.map((insPart) => ({ dFrom: insPart.dMinZ - objGroupMin[insPart.sGroup], dTo: insPart.dMaxZ - objGroupMin[insPart.sGroup], sColor: insPart.sColor }));
  const dTop = Math.max(0, ...lisRanges.map((insRange) => insRange.dTo));
  let iSwaps = 0;
  for (let dZ = dLayerHeight / 2; dZ < dTop; dZ += dLayerHeight) {
    const objColors = new Set(lisRanges.filter((insRange) => dZ >= insRange.dFrom && dZ <= insRange.dTo).map((insRange) => insRange.sColor));
    iSwaps += Math.max(0, objColors.size - 1);
  }
  return iSwaps;
}

// Mesma conta do servidor (server.js getQuote). O servidor recalcula pelo STL na hora do pedido.
// O fatiador gasta mais que o volume das pecas: purga e tempo em cada troca de cor, brim, suporte.
function getQuote(dModelGrams, iSwaps) {
  const insP = insState.insPricing;
  const dPrinted = dModelGrams * (1 + insP.dMaterialExtra);
  const dGrams = dPrinted + iSwaps * insP.dPurgePerSwap;
  const dHours = dPrinted / insP.dPrintGramsPerHour + (iSwaps * insP.dSecondsPerSwap) / 3600;
  const dCost = dGrams * insP.dPricePerGram + dHours * insP.dKwhPerHour * insP.dKwhPrice;
  return {
    dGrams,
    dHours,
    dPrice: Math.max(1, Math.round((dCost * (1 + insP.dLoss)) / (1 - insP.dMargin))),
    iDays: Math.max(1, Math.ceil(dHours / insP.dHoursPerDay) + insP.iExtraDays),
  };
}

function formatMoney(dValue) {
  return dValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatDay(sDate, objOptions = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Date(`${sDate}T12:00:00`).toLocaleDateString('pt-BR', objOptions);
}

function updateQuote() {
  if (!insState.insPricing || !insState.dGrams) return;
  const iColors = new Set(insState.lisParts.map((insPart) => insPart.sColor.toLowerCase())).size;
  const iSwaps = countSwaps(insState.insPricing.dLayerHeight);
  insState.insQuote = getQuote(insState.dGrams, iSwaps);
  const sModel = new URLSearchParams(window.location.search).has('arquivos') ? ` (modelo ${Math.round(insState.dGrams)} g · ${iSwaps} trocas de cor)` : '';
  document.getElementById('estimateText').textContent = `~${Math.round(insState.insQuote.dGrams)} g de PLA${sModel} · ${iColors} cores · 3 peças`;
  document.getElementById('priceText').textContent = formatMoney(insState.insQuote.dPrice);
  document.getElementById('leadText').textContent = `~${Math.round(insState.insQuote.dHours)} h de impressão · fica pronto em ${insState.insQuote.iDays} dias`;
  document.getElementById('buyBtn').disabled = !insState.lisParts.length;
}

// ---------- Carrinho ----------

const MAX_CART_ITEMS = 5;
const lisCart = [];

function getDays(dHours) {
  const insP = insState.insPricing;
  return Math.max(1, Math.ceil(dHours / insP.dHoursPerDay) + insP.iExtraDays);
}

// As placas sao impressas uma depois da outra, cada uma em seus proprios dias.
function getCartTotals() {
  const dHours = lisCart.reduce((dSum, insItem) => dSum + insItem.insQuote.dHours, 0);
  const insP = insState.insPricing;
  // Cada placa ocupa seus proprios dias de impressao; a folga entra uma vez so.
  const iPrint = lisCart.reduce((iSum, insItem) => iSum + Math.max(1, Math.ceil(insItem.insQuote.dHours / insP.dHoursPerDay)), 0);
  return { dHours, iDays: Math.max(1, iPrint + insP.iExtraDays), dPrice: lisCart.reduce((dSum, insItem) => dSum + insItem.insQuote.dPrice, 0) };
}

function makeThumbnail(objCanvas) {
  const objThumb = document.createElement('canvas');
  objThumb.width = 160;
  objThumb.height = Math.round((160 * objCanvas.height) / objCanvas.width);
  const objContext = objThumb.getContext('2d');
  // JPEG nao tem transparencia: sem fundo, a previa fica preta.
  objContext.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg-viewport').trim() || '#f3f4f6';
  objContext.fillRect(0, 0, objThumb.width, objThumb.height);
  objContext.drawImage(objCanvas, 0, 0, objThumb.width, objThumb.height);
  return objThumb.toDataURL('image/jpeg', 0.8);
}

// Guarda a placa como esta agora (arquivos de impressao + previa); a pessoa pode montar outra.
function addToCart() {
  if (!insState.lisParts.length || !insState.insQuote) return;
  if (lisCart.length >= MAX_CART_ITEMS) return showToast(`Cabem até ${MAX_CART_ITEMS} placas por pedido. Finalize esta compra e faça outra.`);
  const lisFiles = insState.lisParts.map((insPart) => ({ sName: `${insPart.sGroup}-${insPart.sName}.stl`, sBase64: bytesToBase64(buildStl([insPart])) }));
  lisFiles.push({ sName: 'modelo.3mf', sBase64: bytesToBase64(buildThreeMf()) });
  lisFiles.push({ sName: 'preview.png', sBase64: objRenderer.domElement.toDataURL('image/png').split(',')[1] });
  lisCart.push({
    sThumb: makeThumbnail(objRenderer.domElement),
    insQuote: { ...insState.insQuote },
    insModel: {
      sTitle: document.getElementById('inTitle').value,
      sRunnerName: document.getElementById('inName').value,
      sRunDate: document.getElementById('inDate').value,
      sPreset: insState.sPreset,
      sDimensions: insState.sDimensions,
      objPartColors: Object.fromEntries(insState.lisParts.map((insPart) => [`${insPart.sGroup}-${insPart.sName}.stl`, insPart.sColor.toLowerCase()])),
    },
    lisFiles,
  });
  renderCart();
  const objBadge = document.getElementById('cartBadge');
  objBadge.classList.remove('pop');
  void objBadge.offsetWidth;
  objBadge.classList.add('pop');
  showToast(lisCart.length === 1
    ? 'Placa no carrinho (ícone no topo). Para fazer outra, envie outro GPX ou mude as cores e adicione de novo.'
    : `${lisCart.length} placas no carrinho.`);
}

function renderCart() {
  const objBadge = document.getElementById('cartBadge');
  objBadge.hidden = !lisCart.length;
  objBadge.textContent = lisCart.length;
  document.getElementById('cartBtn').setAttribute('aria-label', `Carrinho: ${lisCart.length} placa${lisCart.length === 1 ? '' : 's'}`);
  document.getElementById('cartEmpty').hidden = lisCart.length > 0;
  document.getElementById('checkoutBtn').hidden = !lisCart.length;
  document.getElementById('cartCount').textContent = '';
  const objItems = document.getElementById('cartItems');
  objItems.innerHTML = '';
  for (const insItem of lisCart) {
    const objRow = document.createElement('div');
    objRow.className = 'cart-item';
    const objImg = document.createElement('img');
    objImg.src = insItem.sThumb;
    objImg.alt = '';
    const objText = document.createElement('div');
    const objTitle = document.createElement('b');
    objTitle.textContent = insItem.insModel.sTitle || 'Minha Corrida';
    objText.append(objTitle, `${formatMoney(insItem.insQuote.dPrice)} · ${insItem.insModel.sDimensions}`);
    const objRemove = document.createElement('button');
    objRemove.className = 'remove';
    objRemove.type = 'button';
    objRemove.textContent = '×';
    objRemove.title = 'Tirar do carrinho';
    objRemove.setAttribute('aria-label', `Tirar ${objTitle.textContent} do carrinho`);
    objRemove.addEventListener('click', () => {
      lisCart.splice(lisCart.indexOf(insItem), 1);
      renderCart();
    });
    objRow.append(objImg, objText, objRemove);
    objItems.append(objRow);
  }
  if (!lisCart.length) return;
  const insTotals = getCartTotals();
  document.getElementById('cartCount').textContent = `${lisCart.length} placa${lisCart.length > 1 ? 's' : ''} · fica pronto em ${insTotals.iDays} dias`;
  document.getElementById('checkoutBtn').textContent = `Finalizar compra · ${formatMoney(insTotals.dPrice)}`;
}

window.addEventListener('beforeunload', (objEvent) => {
  if (!lisCart.length || insCheckout.bLeaving) return;
  objEvent.preventDefault();
  objEvent.returnValue = '';
});

const insCheckout = { sStartDate: '', insAgenda: null };

function showCheckoutStep(sStep) {
  document.getElementById('stepAgenda').hidden = sStep !== 'agenda';
  document.getElementById('stepDetails').hidden = sStep !== 'details';
  document.getElementById('checkoutTitle').textContent = sStep === 'agenda' ? 'Escolha o dia' : 'Seus dados';
}

async function openCheckout() {
  if (!lisCart.length) return;
  const insQuote = getCartTotals();
  insCheckout.iDays = insQuote.iDays;
  insCheckout.sStartDate = '';
  document.getElementById('checkoutSummary').innerHTML = '';
  const lisSummary = [
    ['Placas', String(lisCart.length)],
    ['Prazo', `${insQuote.iDays} dias`],
    ['Total', formatMoney(insQuote.dPrice)],
  ];
  for (const [sLabel, sValue] of lisSummary) {
    const objItem = document.createElement('span');
    objItem.append(`${sLabel}: `);
    const objValue = document.createElement('b');
    objValue.textContent = sValue;
    objItem.append(objValue);
    document.getElementById('checkoutSummary').append(objItem);
  }
  const objList = document.createElement('div');
  objList.className = 'checkout-items';
  for (const insItem of lisCart) {
    const objLine = document.createElement('span');
    objLine.textContent = `• ${insItem.insModel.sTitle || 'Minha Corrida'} (${insItem.insModel.sDimensions}) · ${formatMoney(insItem.insQuote.dPrice)}`;
    objList.append(objLine);
  }
  document.getElementById('checkoutSummary').append(objList);
  document.getElementById('agendaIntro').textContent = lisCart.length > 1
    ? `As ${lisCart.length} placas são feitas uma depois da outra e ocupam ${insQuote.iDays} dias. Escolha o dia em que a produção começa; mostramos quando fica tudo pronto.`
    : `A produção da sua placa ocupa ${insQuote.iDays} dias. Escolha o dia em que ela começa; mostramos quando fica pronta.`;
  document.getElementById('pickText').textContent = '';
  document.getElementById('toDetails').disabled = true;
  showCheckoutStep('agenda');
  document.getElementById('checkout').hidden = false;
  await loadAgenda();
}

async function loadAgenda() {
  const objCalendar = document.getElementById('calendar');
  objCalendar.innerHTML = '<div class="spinner small"></div>';
  try {
    const objResponse = await fetch(`/api/agenda?dias=${insCheckout.iDays}`);
    if (!objResponse.ok) throw new Error((await objResponse.json()).sError || 'Não foi possível carregar a agenda.');
    insCheckout.insAgenda = await objResponse.json();
    renderCalendar();
  } catch (objError) {
    objCalendar.textContent = objError.message;
  }
}

function renderCalendar() {
  const objCalendar = document.getElementById('calendar');
  objCalendar.innerHTML = '';
  const lisDays = insCheckout.insAgenda.lisDays;
  if (!lisDays.some((insDay) => insDay.bAvailable)) {
    objCalendar.textContent = 'A agenda está lotada nas próximas semanas. Chame a gente no WhatsApp para encaixar seu pedido.';
    return;
  }
  const insPicked = lisDays.find((insDay) => insDay.sDate === insCheckout.sStartDate);
  const objByMonth = new Map();
  for (const insDay of lisDays) {
    const sMonth = insDay.sDate.slice(0, 7);
    if (!objByMonth.has(sMonth)) objByMonth.set(sMonth, []);
    objByMonth.get(sMonth).push(insDay);
  }
  for (const [sMonth, lisMonthDays] of objByMonth) {
    const objMonth = document.createElement('div');
    objMonth.className = 'cal-month';
    const objTitle = document.createElement('h4');
    const sMonthName = formatDay(`${sMonth}-01`, { month: 'long', year: 'numeric' });
    objTitle.textContent = sMonthName.charAt(0).toUpperCase() + sMonthName.slice(1);
    const objGrid = document.createElement('div');
    objGrid.className = 'cal-grid';
    for (const sWeek of ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']) {
      const objWeek = document.createElement('span');
      objWeek.className = 'cal-week';
      objWeek.textContent = sWeek;
      objGrid.append(objWeek);
    }
    const iFirstWeekday = new Date(`${lisMonthDays[0].sDate}T12:00:00`).getDay();
    for (let i = 0; i < iFirstWeekday; i++) objGrid.append(document.createElement('span'));
    for (const insDay of lisMonthDays) {
      const objDay = document.createElement('button');
      objDay.type = 'button';
      objDay.textContent = Number(insDay.sDate.slice(8));
      objDay.className = `cal-day ${insDay.bAvailable ? 'free' : 'busy'}`;
      objDay.disabled = !insDay.bAvailable;
      objDay.title = insDay.bAvailable ? `Começa ${formatDay(insDay.sDate)} · pronta ${formatDay(insDay.sEndDate)}` : 'Sem vaga para o seu prazo';
      if (insPicked && insDay.sDate >= insPicked.sDate && insDay.sDate <= insPicked.sEndDate) objDay.classList.add('in-range');
      if (insPicked && insDay.sDate === insPicked.sDate) objDay.classList.add('picked');
      objDay.addEventListener('click', () => {
        insCheckout.sStartDate = insDay.sDate;
        document.getElementById('pickText').innerHTML = '';
        const objStrong = document.createElement('b');
        objStrong.textContent = formatDay(insDay.sEndDate, { weekday: 'long', day: 'numeric', month: 'long' });
        document.getElementById('pickText').append(`Produção a partir de ${formatDay(insDay.sDate, { weekday: 'long', day: 'numeric', month: 'long' })}. Fica pronta até `, objStrong, '.');
        document.getElementById('toDetails').disabled = false;
        renderCalendar();
      });
      objGrid.append(objDay);
    }
    objMonth.append(objTitle, objGrid);
    objCalendar.append(objMonth);
  }
}

function bytesToBase64(lisBytes) {
  let sBinary = '';
  for (let i = 0; i < lisBytes.length; i += 0x8000) sBinary += String.fromCharCode.apply(null, lisBytes.subarray(i, i + 0x8000));
  return btoa(sBinary);
}

async function submitOrder(objEvent) {
  objEvent.preventDefault();
  const objButton = document.getElementById('payBtn');
  objButton.disabled = true;
  objButton.textContent = 'Preparando o pedido…';
  try {
    const objResponse = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sStartDate: insCheckout.sStartDate,
        insCustomer: { sName: document.getElementById('ckName').value, sPhone: document.getElementById('ckPhone').value },
        sNotes: document.getElementById('ckNotes').value,
        lisItems: lisCart.map((insItem) => ({ insModel: insItem.insModel, lisFiles: insItem.lisFiles })),
      }),
    });
    const insResult = await objResponse.json();
    if (objResponse.status === 409) {
      showToast(insResult.sError);
      insCheckout.sStartDate = '';
      document.getElementById('toDetails').disabled = true;
      document.getElementById('pickText').textContent = '';
      showCheckoutStep('agenda');
      await loadAgenda();
      return;
    }
    if (!objResponse.ok) throw new Error(insResult.sError || 'Não foi possível criar o pedido.');
    objButton.textContent = 'Abrindo o pagamento…';
    insCheckout.bLeaving = true;
    window.location.href = insResult.sRedirectUrl;
  } catch (objError) {
    showToast(objError.message);
  } finally {
    objButton.disabled = false;
    if (objButton.textContent !== 'Abrindo o pagamento…') objButton.textContent = 'Ir para o pagamento';
  }
}

document.getElementById('buyBtn').addEventListener('click', addToCart);
document.getElementById('checkoutBtn').addEventListener('click', () => {
  toggleCart(false);
  openCheckout();
});

function toggleCart(bOpen) {
  const objCart = document.getElementById('cart');
  objCart.hidden = !bOpen;
  document.getElementById('cartBtn').setAttribute('aria-expanded', String(bOpen));
}
document.getElementById('cartBtn').addEventListener('click', () => toggleCart(document.getElementById('cart').hidden));
document.getElementById('cartClose').addEventListener('click', () => toggleCart(false));
renderCart();
// Clicar fora fecha o carrinho.
document.addEventListener('click', (objEvent) => {
  if (document.getElementById('cart').hidden) return;
  if (objEvent.target.closest('#cart, #cartBtn, .remove')) return;
  toggleCart(false);
});
document.getElementById('checkoutClose').addEventListener('click', () => { document.getElementById('checkout').hidden = true; });
document.getElementById('checkout').addEventListener('click', (objEvent) => { if (objEvent.target.id === 'checkout') objEvent.currentTarget.hidden = true; });
document.addEventListener('keydown', (objEvent) => {
  if (objEvent.key !== 'Escape') return;
  document.getElementById('checkout').hidden = true;
  toggleCart(false);
});
document.getElementById('toDetails').addEventListener('click', () => {
  showCheckoutStep('details');
  document.getElementById('ckName').focus();
});
document.getElementById('backToAgenda').addEventListener('click', () => showCheckoutStep('agenda'));
document.getElementById('stepDetails').addEventListener('submit', submitOrder);

fetch('/api/config')
  .then((objResponse) => objResponse.json())
  .then((insConfig) => {
    insState.insPricing = insConfig.insPricing;
    insState.lisPalette = insConfig.lisPalette;
    snapColorsToPalette();
    renderColorPickers();
    if (insState.lisParts.length) scheduleBuild(0);
    updateQuote();
  })
  .catch(() => showToast('Não foi possível carregar a tabela de preços. Recarregue a página.'));

// ---------- Inicializacao ----------

function startAfterFont(objFont, bAscii) {
  insState.objFont = objFont;
  insState.bAsciiFont = bAscii;
  const objParams = new URLSearchParams(window.location.search);
  const sPreset = objParams.get('formato');
  if (PRESETS[sPreset]) document.querySelector(`#presetGrid [data-preset="${sPreset}"]`).click();
  if (objParams.get('montado') === '0') document.getElementById('assembledToggle').click();
  // Acesso para depuracao pelo console: ?debug=1
  if (objParams.has('debug')) window.rota3d = { insState, buildThreeMf, getPlateLayout };
  // Arquivos de impressao so para voce: ?arquivos=1
  if (objParams.has('arquivos')) document.getElementById('fileTools').hidden = false;
  if (objParams.has('exemplo')) document.getElementById('loadSample').click();
  else scheduleBuild(0);
}

refreshGrid();
renderStatRows();
syncControls();
setCameraView('reset');
// Fonte condensada em negrito italico, parecida com placas de prova. Se falhar, usa a fonte padrao do three.js.
new TTFLoader().load(
  'https://cdn.jsdelivr.net/npm/@fontsource/barlow-condensed@5.0.13/files/barlow-condensed-latin-700-italic.woff',
  (insJson) => startAfterFont(new Font(insJson), false),
  undefined,
  () => new FontLoader().load(
    'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/fonts/helvetiker_bold.typeface.json',
    (objFont) => startAfterFont(objFont, true),
    undefined,
    () => showToast('Não foi possível carregar a fonte dos textos. Verifique sua conexão.'),
  ),
);
