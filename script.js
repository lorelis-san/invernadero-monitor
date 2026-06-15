// ── Configuración de gauges ──────────────────────────────────────────────────
const GAUGE_CONFIGS = {
  hsuelo: { min: 0,   max: 1023, color: '#64b5f6' },
  luz:    { min: 0,   max: 1023, color: '#ffb300' },
  temp:   { min: 0,   max: 50,   color: '#ef5350' },
  haire:  { min: 0,   max: 100,  color: '#26a69a' },
};

function polarToXY(deg, radius, cx, cy) {
  const rad = (deg - 90) * Math.PI / 180;
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) };
}

function arcPath(startDeg, endDeg, radius, cx, cy) {
  const s = polarToXY(startDeg, radius, cx, cy);
  const e = polarToXY(endDeg,   radius, cx, cy);
  const large = (endDeg - startDeg + 360) % 360 > 180 ? 1 : 0;
  return `M${s.x},${s.y} A${radius},${radius} 0 ${large},1 ${e.x},${e.y}`;
}

function drawGauge(svgId, pct, color) {
  const svg = document.getElementById(svgId);
  if (!svg) return;
  const cx = 65, cy = 72, r = 56, START = 200, RANGE = 140;
  const fillEnd = START + RANGE * Math.min(1, Math.max(0, pct));
  svg.innerHTML = `
    <path d="${arcPath(START, START + RANGE, r, cx, cy)}"
      fill="none" stroke="#1e3a1e" stroke-width="10" stroke-linecap="round"/>
    <path d="${arcPath(START, fillEnd, r, cx, cy)}"
      fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round"/>
  `;
}

function initGauges() {
  Object.keys(GAUGE_CONFIGS).forEach(key => {
    drawGauge('g-' + key, 0, GAUGE_CONFIGS[key].color);
  });
}

function updateGauge(key, value) {
  const cfg = GAUGE_CONFIGS[key];
  const pct = (value - cfg.min) / (cfg.max - cfg.min);
  drawGauge('g-' + key, pct, cfg.color);
  const el = document.getElementById('v-' + key);
  if (el) {
    const decimals = (key === 'temp' || key === 'haire') ? 1 : 0;
    el.textContent = value.toFixed(decimals);
  }
}

initGauges();

// ── Estado MQTT ──────────────────────────────────────────────────────────────
let client = null;

// ── Indicador de estado ──────────────────────────────────────────────────────
function setStatus(texto, clase) {
  document.getElementById('status-txt').textContent = texto;
  document.getElementById('dot').className = 'dot ' + (clase || '');
}

// ── Conexión automática a HiveMQ ─────────────────────────────────────────────
const MQTT_CONFIG = {
  host:       '1299f42497af4f44ba7cc15f9e0d3283.s1.eu.hivemq.cloud',
  port:       8884,
  user:       'lorelis',
  pass:       'Skyper26',
  topicData:  'invernadero/sensores',
  topicCmds:  'invernadero/comandos',
};

function conectar() {
  if (client) {
    try { client.end(true); } catch (e) {}
  }

  setStatus('Conectando…', '');

  const url = `wss://${MQTT_CONFIG.host}:${MQTT_CONFIG.port}/mqtt`;

  client = mqtt.connect(url, {
    username:        MQTT_CONFIG.user,
    password:        MQTT_CONFIG.pass,
    clientId:        'invernadero_web_' + Math.random().toString(16).slice(2, 8),
    reconnectPeriod: 3000,
    connectTimeout:  10000,
  });

  client.on('connect', () => {
    setStatus('Conectado', 'connected');
    client.subscribe(MQTT_CONFIG.topicData, { qos: 0 });
    addLog('Conectado a HiveMQ ✓');
  });

  client.on('error', err => {
    setStatus('Error de conexión', 'error');
    addLog('Error: ' + err.message);
  });

  client.on('offline',   () => setStatus('Desconectado', 'error'));
  client.on('reconnect', () => setStatus('Reconectando…', ''));

  client.on('message', (topic, payload) => {
    parseSensorLine(payload.toString());
  });
}

// ── Parsear línea del Arduino ─────────────────────────────────────────────────
function parseSensorLine(line) {
  const datos = {};
  line.split(',').forEach(parte => {
    const [clave, valor] = parte.split(':');
    if (clave && valor !== undefined) {
      datos[clave.trim()] = parseFloat(valor.trim());
    }
  });

  if (!isNaN(datos['HumedadSuelo'])) updateGauge('hsuelo', datos['HumedadSuelo']);
  if (!isNaN(datos['Luz']))          updateGauge('luz',    datos['Luz']);
  if (!isNaN(datos['Temperatura']))  updateGauge('temp',   datos['Temperatura']);
  if (!isNaN(datos['HumedadAire']))  updateGauge('haire',  datos['HumedadAire']);

  const ahora = new Date();
  document.getElementById('last-update').textContent = ahora.toLocaleTimeString('es-PE');
  addLog(line, ahora);
}

// ── Log de lecturas ───────────────────────────────────────────────────────────
function addLog(mensaje, fecha) {
  const box = document.getElementById('log-box');
  const ts  = (fecha || new Date()).toLocaleTimeString('es-PE');
  const placeholder = box.querySelector('.log-placeholder');
  if (placeholder) placeholder.remove();
  const linea = document.createElement('div');
  linea.innerHTML = `<span class="log-ts">[${ts}]</span> <span class="log-data">${escHtml(mensaje)}</span>`;
  box.appendChild(linea);
  while (box.children.length > 20) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

function escHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Enviar comandos a Arduino via MQTT ───────────────────────────────────────
function sendCmd(cmd, actuador) {
  if (!client || !client.connected) {
    addLog('⚠ Sin conexión MQTT.');
    return;
  }
  client.publish(MQTT_CONFIG.topicCmds, cmd, { qos: 0 });
  addLog('Comando enviado: ' + cmd);
  actualizarBotones(actuador, cmd);
}

// ── Actualizar estado visual de botones ──────────────────────────────────────
function actualizarBotones(actuador, cmd) {
  const prefijos = { riego: 'r', luz: 'l', vent: 'v' };
  const p = prefijos[actuador];
  if (!p) return;

  const btnOn   = document.getElementById(p + 'b-on');
  const btnOff  = document.getElementById(p + 'b-off');
  const btnAuto = document.getElementById(p + 'b-auto');
  const badge   = document.getElementById('s-' + actuador);

  btnOn.className   = 'act-btn';
  btnOff.className  = 'act-btn';
  btnAuto.className = 'act-btn';

  const sufijo = cmd.slice(1);
  if (sufijo === '1') {
    btnOn.classList.add('active-on');
    badge.className   = 'act-state state-on';
    badge.textContent = 'ENCENDIDO';
  } else if (sufijo === '0') {
    btnOff.classList.add('active-off');
    badge.className   = 'act-state state-off';
    badge.textContent = 'APAGADO';
  } else {
    btnAuto.classList.add('active-auto');
    badge.className   = 'act-state state-auto';
    badge.textContent = 'AUTO';
  }
}

// ── Arrancar conexión al cargar ───────────────────────────────────────────────
window.addEventListener('load', conectar);