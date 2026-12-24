#!/usr/bin/env node
/**
 * Beacon add-on server.
 *
 * - Serves the static SPA from /app/dist
 * - Proxies /api/* to HA Supervisor API with SUPERVISOR_TOKEN
 * - Provides /beacon-data/* for persistent storage (survives rebuilds)
 */

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const WebSocket = require('ws');

const PORT = 3000;
const DIST = process.env.BEACON_DIST || '/app/dist';
const SUPERVISOR_TOKEN = process.env.SUPERVISOR_TOKEN || '';
const HA_API_BASE = process.env.HA_API_BASE_OVERRIDE || 'http://supervisor/core';
const HA_WS_URL = process.env.HA_WS_URL_OVERRIDE || 'ws://supervisor/core/api/websocket';
// /data/ is HA add-on persistent storage (survives container rebuilds)
const DATA_DIR = process.env.BEACON_DATA || '/data';

const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

// Ensure data directory exists
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch { /* ignore */ }

async function serveStatic(req, res) {
  let filePath = path.join(DIST, req.url === '/' ? '/index.html' : req.url.split('?')[0]);

  // Path traversal guard
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(DIST) + path.sep) && resolved !== path.resolve(DIST)) {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  try {
    await fsp.stat(filePath);
  } catch {
    filePath = path.join(DIST, 'index.html');
  }

  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  try {
    const data = await fsp.readFile(filePath);
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

/** Collect request body into a Buffer with size limit (default 1MB). */
const MAX_BODY_SIZE = 1024 * 1024; // 1 MB
function collectBody(req, maxSize = MAX_BODY_SIZE) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxSize) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(chunks.length > 0 ? Buffer.concat(chunks) : null));
    req.on('error', () => resolve(null));
  });
}

function proxyToHA(req, res) {
  const targetUrl = `${HA_API_BASE}${req.url}`;

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = chunks.length > 0 ? Buffer.concat(chunks) : null;

    const url = new URL(targetUrl);
    const options = {
      hostname: url.hostname,
      port: url.port || 80,
      path: url.pathname + url.search,
      method: req.method,
      headers: {
        'Authorization': `Bearer ${SUPERVISOR_TOKEN}`,
        'Content-Type': req.headers['content-type'] || 'application/json',
      },
    };

    if (body) {
      options.headers['Content-Length'] = body.length;
    }

    const proxyReq = http.request(options, (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    });

    proxyReq.on('error', (err) => {
      console.error('Proxy error:', err.message);
      res.writeHead(502);
      res.end(JSON.stringify({ error: 'Failed to reach Home Assistant' }));
    });

    if (body) proxyReq.write(body);
    proxyReq.end();
  });
}

/**
 * Direct HA service call — avoids proxy issues with POST body forwarding.
 * POST /beacon-action/service { domain, service, data }
 */
function handleServiceCall(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  collectBody(req).then(async (bodyBuf) => {
    try {
      const { domain, service, data, return_response } = JSON.parse((bodyBuf || '{}').toString('utf8'));
      if (!domain || !service) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing domain or service' }));
        return;
      }

      const qs = return_response ? '?return_response' : '';
      const result = await haRequest('POST', `/api/services/${domain}/${service}${qs}`, data || {});
      res.writeHead(result.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result.data));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  }).catch((err) => {
    if (!res.headersSent) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

/**
 * Fire an HA event — POST /beacon-action/event { event_type, data }
 * (Lafuenti fork: the Chores view fires the phone-button
 * mobile_app_notification_action event to mark a Grocy chore done.)
 */
function handleEventFire(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  collectBody(req).then(async (bodyBuf) => {
    try {
      const { event_type, data } = JSON.parse((bodyBuf || '{}').toString('utf8'));
      if (!event_type || !/^[a-zA-Z0-9_.-]+$/.test(event_type)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing or invalid event_type' }));
        return;
      }
      const result = await haRequest('POST', `/api/events/${event_type}`, data || {});
      res.writeHead(result.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result.data));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  }).catch((err) => {
    if (!res.headersSent) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

/**
 * Send one command over HA's WebSocket API and resolve with its result.
 * Used for calendar event update/delete, which HA moved off the REST
 * services API to WS-only commands (calendar/event/update, /delete) —
 * see homeassistant/components/calendar/__init__.py. Opens a short-lived
 * connection per call rather than keeping one open; call volume here is
 * low (user-triggered edits/deletes), so the extra connect/auth round
 * trip is an acceptable tradeoff for not having to manage a persistent
 * connection's lifecycle across container restarts.
 */
function haWsCommand(command, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (!SUPERVISOR_TOKEN) {
      reject(new Error('No Supervisor token available'));
      return;
    }

    const ws = new WebSocket(HA_WS_URL);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.terminate();
      reject(new Error('Home Assistant WebSocket command timed out'));
    }, timeoutMs);

    function finish(fn, arg) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      fn(arg);
    }

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }

      if (msg.type === 'auth_required') {
        ws.send(JSON.stringify({ type: 'auth', access_token: SUPERVISOR_TOKEN }));
        return;
      }
      if (msg.type === 'auth_invalid') {
        finish(reject, new Error('Home Assistant WebSocket auth failed'));
        return;
      }
      if (msg.type === 'auth_ok') {
        ws.send(JSON.stringify({ id: 1, ...command }));
        return;
      }
      if (msg.type === 'result' && msg.id === 1) {
        if (msg.success) {
          finish(resolve, msg.result);
        } else {
          finish(reject, Object.assign(new Error(msg.error?.message || 'Home Assistant command failed'), {
            code: msg.error?.code,
          }));
        }
      }
    });

    ws.on('error', (err) => finish(reject, err));
    ws.on('close', () => {
      if (!settled) finish(reject, new Error('Home Assistant WebSocket closed unexpectedly'));
    });
  });
}

/**
 * POST /beacon-action/camera-stream { entity_id }
 * HA only hands out HLS playlists over its WebSocket API (camera/stream), so
 * the Cameras tab asks here and then pulls /api/hls/<token>/... through the
 * /api proxy above like any other HA call. (Lafuenti fork)
 */
function handleCameraStreamAction(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  collectBody(req).then(async (bodyBuf) => {
    try {
      const { entity_id } = JSON.parse((bodyBuf || '{}').toString('utf8'));
      if (typeof entity_id !== 'string' || !entity_id.startsWith('camera.')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'entity_id must be a camera entity' }));
        return;
      }
      const result = await haWsCommand({ type: 'camera/stream', entity_id, format: 'hls' }, 20000);
      if (!result || typeof result.url !== 'string') {
        throw new Error('Home Assistant returned no stream URL');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, url: result.url }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message, code: err.code || null }));
    }
  }).catch((err) => {
    if (!res.headersSent) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

/* ------------------------------------------------------------------ */
/*  Timers tab (Lafuenti fork)                                         */
/*                                                                     */
/*  Assist voice timers live in HA core's timer manager. Core has no   */
/*  service or WebSocket command that lists them; the only read is the */
/*  HassTimerStatus intent, reached through conversation/process. That */
/*  answers for every timer in the house, whichever satellite set it,  */
/*  in speech_slots.timers. Each ask is one conversation turn (and one */
/*  debug log entry when the conversation logger is at debug), so the  */
/*  answer is cached here and shared by every open Timers tab; the     */
/*  browser counts down between refreshes.                             */
/* ------------------------------------------------------------------ */

const VOICE_TIMER_MIN_MS = 3000;
const VOICE_TIMER_MAX_MS = 120000;
const DEVICE_INFO_TTL_MS = 10 * 60 * 1000;
const ENTITY_ID_RE = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const DEVICE_ID_RE = /^[a-zA-Z0-9]{1,64}$/;
const ESPHOME_NODE_RE = /^[a-z0-9_]{1,64}$/;
const TIMER_ACTIONS = new Set(['pause', 'resume', 'cancel']);
/** The only sentences the control path may send: the built-in timer intents' own forms. */
const TIMER_SENTENCE_RE = /^(pause|resume|cancel) the .{1,80} timer$/;

const voiceTimerCache = { at: 0, timers: [], error: null, pending: null };
const deviceInfoCache = { at: 0, byId: {} };

async function fetchVoiceTimers() {
  const result = await haWsCommand({
    type: 'conversation/process',
    text: 'timer status',
    language: 'en',
    agent_id: 'conversation.home_assistant',
  }, 10000);
  const response = result && result.response;
  const timers = response && response.speech_slots && Array.isArray(response.speech_slots.timers)
    ? response.speech_slots.timers
    : [];
  // "No timers" comes back as an action_done with no timers slot, or as an
  // error response; both mean an empty list, not a failure.
  return timers.map((t) => ({
    id: String(t.id || ''),
    name: typeof t.name === 'string' ? t.name : '',
    device_id: typeof t.device_id === 'string' ? t.device_id : '',
    is_active: t.is_active !== false,
    start_hours: Number(t.start_hours) || 0,
    start_minutes: Number(t.start_minutes) || 0,
    start_seconds: Number(t.start_seconds) || 0,
    total_seconds_left: Number(t.total_seconds_left) || 0,
  })).filter((t) => t.id);
}

/** Cached voice timer list; refreshes at most every maxAgeMs, one HA ask at a time. */
async function getVoiceTimers(maxAgeMs) {
  const now = Date.now();
  if (now - voiceTimerCache.at < maxAgeMs) return voiceTimerCache;
  if (!voiceTimerCache.pending) {
    voiceTimerCache.pending = fetchVoiceTimers()
      .then((timers) => {
        voiceTimerCache.timers = timers;
        voiceTimerCache.error = null;
      })
      .catch((err) => {
        voiceTimerCache.error = err.message;
      })
      .finally(() => {
        voiceTimerCache.at = Date.now();
        voiceTimerCache.pending = null;
      });
  }
  await voiceTimerCache.pending;
  return voiceTimerCache;
}

/** device_id → { name, area } through one template render, cached for ten minutes. */
async function getDeviceInfo(deviceIds) {
  const missing = deviceIds.filter((id) => !(id in deviceInfoCache.byId));
  if (missing.length === 0 && Date.now() - deviceInfoCache.at < DEVICE_INFO_TTL_MS) {
    return deviceInfoCache.byId;
  }
  const ids = deviceIds.filter((id) => DEVICE_ID_RE.test(id));
  if (ids.length === 0) return deviceInfoCache.byId;
  const template = `{% set ns = namespace(d={}) %}{% for id in ${JSON.stringify(ids)} %}`
    + `{% set ns.d = dict(ns.d, **{id: {'name': device_attr(id, 'name_by_user') or device_attr(id, 'name') or '', 'area': area_name(id) or ''}}) %}`
    + `{% endfor %}{{ ns.d | tojson }}`;
  try {
    const r = await haRequest('POST', '/api/template', { template });
    const parsed = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    if (parsed && typeof parsed === 'object') {
      deviceInfoCache.byId = { ...deviceInfoCache.byId, ...parsed };
      deviceInfoCache.at = Date.now();
    }
  } catch { /* names are cosmetic */ }
  return deviceInfoCache.byId;
}

async function getEntityStates(entityIds) {
  const wanted = entityIds.filter((id) => typeof id === 'string' && ENTITY_ID_RE.test(id)).slice(0, 60);
  const out = {};
  await Promise.all(wanted.map(async (id) => {
    try {
      const r = await haRequest('GET', `/api/states/${id}`);
      if (r.status === 200 && r.data && typeof r.data === 'object') {
        out[id] = { entity_id: id, state: r.data.state, attributes: r.data.attributes || {} };
      }
    } catch { /* missing entities are left out */ }
  }));
  return out;
}

/**
 * POST /beacon-action/timers
 *
 * { op: 'list', voice: bool, voice_max_age_ms, entity_ids: [] }
 *   → { voice_timers, voice_fetched_at, voice_error, devices, entities, now }
 *
 * { op: 'control', action: 'pause'|'resume'|'cancel', timer_id, kiosk_node }
 *   Kiosk Satellite devices: esphome.<node>_vs_<action>_timer { timer_id }.
 * { op: 'control', action, text, device_id }
 *   Other satellites: conversation/process with that satellite's device_id
 *   and one of the built-in timer sentences ("pause the potatoes timer").
 */
function handleTimersAction(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  collectBody(req).then(async (bodyBuf) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    try {
      const body = JSON.parse((bodyBuf || '{}').toString('utf8'));

      if (body.op === 'list') {
        const maxAge = Math.min(VOICE_TIMER_MAX_MS, Math.max(VOICE_TIMER_MIN_MS, Number(body.voice_max_age_ms) || 10000));
        const [voice, entities] = await Promise.all([
          body.voice === false ? Promise.resolve(null) : getVoiceTimers(maxAge),
          getEntityStates(Array.isArray(body.entity_ids) ? body.entity_ids : []),
        ]);
        const timers = voice ? voice.timers : [];
        const devices = timers.length > 0
          ? await getDeviceInfo([...new Set(timers.map((t) => t.device_id).filter(Boolean))])
          : {};
        send(200, {
          voice_timers: timers,
          voice_fetched_at: voice ? voice.at : null,
          voice_error: voice ? voice.error : null,
          devices,
          entities,
          now: Date.now(),
        });
        return;
      }

      if (body.op === 'control') {
        const action = String(body.action || '');
        if (!TIMER_ACTIONS.has(action)) {
          send(400, { error: 'action must be pause, resume or cancel' });
          return;
        }
        let via;
        let speech = null;
        if (body.kiosk_node) {
          const node = String(body.kiosk_node);
          const timerId = String(body.timer_id || '');
          if (!ESPHOME_NODE_RE.test(node) || !timerId || timerId.length > 64) {
            send(400, { error: 'Invalid kiosk_node or timer_id' });
            return;
          }
          const r = await haRequest('POST', `/api/services/esphome/${node}_vs_${action}_timer`, { timer_id: timerId });
          if (r.status >= 300) {
            send(502, { error: `esphome.${node}_vs_${action}_timer failed (${r.status})` });
            return;
          }
          via = `esphome.${node}_vs_${action}_timer`;
        } else {
          const text = String(body.text || '');
          const deviceId = String(body.device_id || '');
          if (!TIMER_SENTENCE_RE.test(text) || !text.startsWith(action) || !DEVICE_ID_RE.test(deviceId)) {
            send(400, { error: 'Invalid timer sentence or device_id' });
            return;
          }
          const result = await haWsCommand({
            type: 'conversation/process',
            text,
            language: 'en',
            agent_id: 'conversation.home_assistant',
            device_id: deviceId,
          }, 10000);
          const response = result && result.response;
          speech = response && response.speech && response.speech.plain ? response.speech.plain.speech : null;
          if (!response || response.response_type === 'error') {
            send(502, { error: speech || 'Home Assistant could not find that timer', speech });
            return;
          }
          via = 'conversation';
        }
        voiceTimerCache.at = 0; // the next list asks HA again
        send(200, { ok: true, via, speech });
        return;
      }

      send(400, { error: 'op must be list or control' });
    } catch (err) {
      send(502, { error: err.message, code: err.code || null });
    }
  }).catch((err) => {
    if (!res.headersSent) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

/**
 * POST /beacon-action/calendar-event
 * Body: { op: 'create'|'update'|'delete', entity_id, uid?, event? }
 * Bridges calendar event create/update/delete to HA's WS-only commands
 * (calendar/event/create, calendar/event/update, calendar/event/delete)
 * since those are no longer exposed as REST-callable services in current
 * HA core.
 */
function handleCalendarEventAction(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  collectBody(req).then(async (bodyBuf) => {
    try {
      const { op, entity_id, uid, event } = JSON.parse((bodyBuf || '{}').toString('utf8'));
      if (!op || !entity_id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing op or entity_id' }));
        return;
      }
      if (op !== 'create' && op !== 'update' && op !== 'delete') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'op must be "create", "update", or "delete"' }));
        return;
      }
      if ((op === 'update' || op === 'delete') && !uid) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing uid for update/delete' }));
        return;
      }
      if ((op === 'create' || op === 'update') && (!event || typeof event !== 'object')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Missing event payload for ${op}` }));
        return;
      }

      const command = op === 'create'
        ? { type: 'calendar/event/create', entity_id, event }
        : op === 'update'
        ? { type: 'calendar/event/update', entity_id, uid, event }
        : { type: 'calendar/event/delete', entity_id, uid };

      const result = await haWsCommand(command);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result }));
    } catch (err) {
      // HA's ERR_NOT_SUPPORTED (calendar lacks create/update/delete support)
      // is a distinct, expected case — surface it as 501 with the code intact
      // so the UI can show "this calendar doesn't support X" instead of a
      // generic error.
      const status = err.code === 'not_supported' ? 501 : 502;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message, code: err.code || null }));
    }
  }).catch((err) => {
    if (!res.headersSent) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

/**
 * Persistent data API — stores JSON in /data/ (survives add-on rebuilds).
 *
 * GET  /beacon-data/:key  → read stored JSON
 * PUT  /beacon-data/:key  → write JSON body to storage
 */
async function handleDataApi(req, res) {
  // Sanitize key: only allow alphanumeric, hyphens, underscores
  const key = req.url.replace('/beacon-data/', '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!key) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing key' }));
    return;
  }

  const filePath = path.join(DATA_DIR, `${key}.json`);

  if (req.method === 'GET') {
    try {
      const data = await fsp.readFile(filePath, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(data);
    } catch (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('null');
      } else {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    }
    return;
  }

  if (req.method === 'PUT') {
    try {
      const bodyBuf = await collectBody(req);
      const body = (bodyBuf || '{}').toString('utf8');
      JSON.parse(body); // validate JSON
      await fsp.writeFile(filePath, body, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(err.message?.includes('too large') ? 413 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  res.writeHead(405, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Method not allowed' }));
}

/* ------------------------------------------------------------------ */
/*  Voice / natural-language intent parser (keyword-based, no LLM)    */
/* ------------------------------------------------------------------ */

const INTENT_PATTERNS = [
  {
    name: 'add_item',
    patterns: [/add\s+(.+?)\s+to\s+(?:the\s+)?(.+)/i],
    handler: (m) => ({
      domain: 'todo', service: 'add_item',
      data: { item: m[1].trim() },
      entityHint: m[2].trim(),
      response: `Added ${m[1].trim()} to ${m[2].trim()}`,
    }),
  },
  {
    name: 'complete_item',
    patterns: [
      /(?:check off|mark)\s+(.+?)\s+(?:as\s+)?(?:done|complete|completed)/i,
      /(?:complete|finish)\s+(.+)/i,
    ],
    handler: (m) => ({
      domain: 'todo', service: 'update_item',
      data: { item: m[1].trim(), status: 'completed' },
      entityHint: null,
      response: `Marked ${m[1].trim()} as done`,
    }),
  },
  {
    name: 'play_music',
    patterns: [/\b(?:play\s+music|resume\s+music|resume\s+playback|play)\b/i],
    handler: () => ({
      domain: 'media_player', service: 'media_play',
      data: {},
      entityHint: null,
      response: 'Playing music',
    }),
  },
  {
    name: 'pause_music',
    patterns: [/\b(?:pause|stop\s+music|pause\s+music|stop\s+playback)\b/i],
    handler: () => ({
      domain: 'media_player', service: 'media_pause',
      data: {},
      entityHint: null,
      response: 'Paused music',
    }),
  },
  {
    name: 'next_track',
    patterns: [/\b(?:next\s+(?:song|track)|skip)\b/i],
    handler: () => ({
      domain: 'media_player', service: 'media_next_track',
      data: {},
      entityHint: null,
      response: 'Skipping to next track',
    }),
  },
  {
    name: 'set_volume',
    patterns: [/set\s+volume\s+(?:to\s+)?(\d+)/i, /volume\s+(\d+)/i],
    handler: (m) => {
      const level = Math.min(100, Math.max(0, parseInt(m[1], 10)));
      return {
        domain: 'media_player', service: 'volume_set',
        data: { volume_level: level / 100 },
        entityHint: null,
        response: `Volume set to ${level}%`,
      };
    },
  },
  {
    name: 'navigate',
    patterns: [/(?:show|go\s+to|open|navigate\s+to)\s+(?:the\s+)?(.+)/i],
    handler: (m) => ({
      navigation: true,
      view: m[1].trim().toLowerCase(),
      response: `Navigating to ${m[1].trim()}`,
    }),
  },
  {
    name: 'calendar',
    patterns: [/\b(?:what(?:'s| is)\s+on\s+(?:today|my\s+calendar|my\s+schedule)|today(?:'s)?\s+(?:schedule|events|calendar|agenda))\b/i],
    handler: () => ({
      fetch: 'calendar',
      response: null, // filled after fetch
    }),
  },
  {
    name: 'weather',
    patterns: [/\b(?:what(?:'s| is)\s+the\s+weather|weather\s+(?:today|now|forecast))\b/i],
    handler: () => ({
      fetch: 'weather',
      response: null, // filled after fetch
    }),
  },
];

function parseIntent(text) {
  for (const intent of INTENT_PATTERNS) {
    for (const pat of intent.patterns) {
      const match = text.match(pat);
      if (match) {
        return { name: intent.name, ...intent.handler(match) };
      }
    }
  }
  return null;
}

/** Helper: make a request to the HA Supervisor API and return parsed JSON. */
function haRequest(method, apiPath, body) {
  return new Promise((resolve, reject) => {
    const bodyBuf = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const url = new URL(`${HA_API_BASE}${apiPath}`);
    const options = {
      hostname: url.hostname,
      port: url.port || 80,
      path: url.pathname + url.search,
      method,
      headers: {
        'Authorization': `Bearer ${SUPERVISOR_TOKEN}`,
        'Content-Type': 'application/json',
      },
    };
    if (bodyBuf) options.headers['Content-Length'] = bodyBuf.length;

    const r = http.request(options, (resp) => {
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        try { resolve({ status: resp.statusCode, data: JSON.parse(raw) }); }
        catch { resolve({ status: resp.statusCode, data: raw }); }
      });
    });
    r.on('error', reject);
    if (bodyBuf) r.write(bodyBuf);
    r.end();
  });
}

/**
 * POST /beacon-action/voice
 * Body: { "text": "add milk to the grocery list" }
 * Returns: { "response": "...", "action": "...", "success": true|false }
 */
function handleVoiceAction(req, res) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    try {
      const { text } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!text || typeof text !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing or invalid "text" field' }));
        return;
      }

      const intent = parseIntent(text.trim());

      // Cache states for the duration of this request (avoids 4x /api/states calls)
      let _cachedStates = null;
      async function getStates() {
        if (!_cachedStates) _cachedStates = haRequest('GET', '/api/states').then(r => r.data || []);
        return _cachedStates;
      }

      if (!intent) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          response: "Sorry, I didn't understand that.",
          action: null,
          success: false,
        }));
        return;
      }

      // --- Navigation intent (no HA call needed) ---
      if (intent.navigation) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          response: intent.response,
          action: 'navigate',
          view: intent.view,
          success: true,
        }));
        return;
      }

      // --- Calendar fetch ---
      if (intent.fetch === 'calendar') {
        try {
          // Get all calendar entities
          const states = await getStates();
          const calendars = states.filter(
            (e) => typeof e.entity_id === 'string' && e.entity_id.startsWith('calendar.')
          );

          const now = new Date();
          const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
          const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

          const calResults = await Promise.all(
            calendars.map(async (cal) => {
              try {
                const evResp = await haRequest(
                  'GET',
                  `/api/calendars/${cal.entity_id}?start=${encodeURIComponent(startOfDay)}&end=${encodeURIComponent(endOfDay)}`
                );
                if (Array.isArray(evResp.data)) {
                  return evResp.data.map((ev) => ({ calendar: cal.attributes?.friendly_name || cal.entity_id, ...ev }));
                }
              } catch { /* skip unavailable calendars */ }
              return [];
            })
          );
          const allEvents = calResults.flat();

          const summary = allEvents.length === 0
            ? 'No events on your calendar today.'
            : `You have ${allEvents.length} event${allEvents.length > 1 ? 's' : ''} today: ${allEvents.map((e) => e.summary || 'Untitled').join(', ')}.`;

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            response: summary,
            action: 'calendar',
            events: allEvents,
            success: true,
          }));
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ response: 'Failed to fetch calendar.', action: 'calendar', success: false, error: err.message }));
        }
        return;
      }

      // --- Weather fetch ---
      if (intent.fetch === 'weather') {
        try {
          const states = await getStates();
          const weatherEntity = states.find(
            (e) => typeof e.entity_id === 'string' && e.entity_id.startsWith('weather.')
          );
          if (!weatherEntity) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ response: 'No weather entity found.', action: 'weather', success: false }));
            return;
          }
          const attrs = weatherEntity.attributes || {};
          const temp = attrs.temperature != null ? `${attrs.temperature}${attrs.temperature_unit || ''}` : '';
          const condition = weatherEntity.state || '';
          const summary = `Currently ${condition}${temp ? `, ${temp}` : ''}.`;

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            response: summary,
            action: 'weather',
            entity: weatherEntity.entity_id,
            state: weatherEntity.state,
            attributes: attrs,
            success: true,
          }));
        } catch (err) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ response: 'Failed to fetch weather.', action: 'weather', success: false, error: err.message }));
        }
        return;
      }

      // --- Service call intents (add_item, complete_item, media, volume) ---
      // For todo intents, resolve the entity_id from the hint
      let entityId = null;
      if (intent.domain === 'todo' && intent.entityHint) {
        try {
          const states = await getStates();
          const todoEntities = states.filter(
            (e) => typeof e.entity_id === 'string' && e.entity_id.startsWith('todo.')
          );
          // Match by friendly name (case-insensitive, partial)
          const hint = intent.entityHint.toLowerCase();
          const match = todoEntities.find((e) => {
            const name = (e.attributes?.friendly_name || '').toLowerCase();
            return name === hint || name.includes(hint) || e.entity_id.toLowerCase().includes(hint);
          });
          if (match) entityId = match.entity_id;
        } catch { /* proceed without entity */ }
      }

      // For media_player, find the first active media player
      if (intent.domain === 'media_player' && !entityId) {
        try {
          const states = await getStates();
          const players = states.filter(
            (e) => typeof e.entity_id === 'string' && e.entity_id.startsWith('media_player.')
          );
          // Prefer one that's playing, then paused, then any
          const playing = players.find((e) => e.state === 'playing');
          const paused = players.find((e) => e.state === 'paused');
          entityId = (playing || paused || players[0])?.entity_id || null;
        } catch { /* proceed without entity */ }
      }

      const serviceData = { ...intent.data };
      if (entityId) serviceData.entity_id = entityId;

      try {
        const qs = intent.domain === 'todo' ? '?return_response' : '';
        let resp = await haRequest('POST', `/api/services/${intent.domain}/${intent.service}${qs}`, serviceData);

        // Fallback chain for media controls: try media_play_pause, then toggle
        if (resp.status >= 400 && intent.domain === 'media_player' &&
            ['media_play', 'media_pause', 'media_next_track'].includes(intent.service)) {
          resp = await haRequest('POST', `/api/services/media_player/media_play_pause`, serviceData);
          if (resp.status >= 400) {
            resp = await haRequest('POST', `/api/services/media_player/toggle`, serviceData);
          }
        }

        const ok = resp.status >= 200 && resp.status < 300;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          response: ok ? intent.response : `Action failed (${resp.status}).`,
          action: intent.name,
          entity_id: entityId,
          success: ok,
        }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          response: `Action failed: ${err.message}`,
          action: intent.name,
          success: false,
        }));
      }
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

/* ------------------------------------------------------------------ */
/*  Photos (Lafuenti fork)                                             */
/*                                                                     */
/*  HA core exposes media_source browse/resolve only as WebSocket      */
/*  commands, so the REST paths the upstream client called 404 through */
/*  the ingress proxy and the Photos tab stayed empty. The add-on maps */
/*  /media read-only (config.yaml `map`), lists the photo directory    */
/*  straight from disk and serves the files itself.                    */
/* ------------------------------------------------------------------ */

const MEDIA_ROOT = '/media';
const IMAGE_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
};

/** Resolve a /media-relative request path, refusing anything that escapes MEDIA_ROOT. */
function resolveMediaPath(relative) {
  const decoded = decodeURIComponent(relative).replace(/^\/+/, '');
  const full = path.resolve(MEDIA_ROOT, decoded);
  if (full !== MEDIA_ROOT && !full.startsWith(MEDIA_ROOT + path.sep)) return null;
  return full;
}

/**
 * GET /beacon-action/photos?dir=/media/beacon/photos
 * Returns { photos: [{ name, path }] } — `path` is what /beacon-media/ serves.
 */
async function handlePhotosList(req, res) {
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const dirParam = url.searchParams.get('dir') || '/media/beacon/photos';
  const relative = dirParam.replace(/^\/?media\/?/, '');
  const dir = resolveMediaPath(relative);
  if (!dir) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Directory must be under /media' }));
    return;
  }
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const photos = entries
      .filter((e) => e.isFile() && IMAGE_TYPES[path.extname(e.name).toLowerCase()])
      .map((e) => ({
        name: e.name,
        path: path.posix.join(relative, e.name).split('/').map(encodeURIComponent).join('/'),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ photos }));
  } catch (err) {
    const status = err.code === 'ENOENT' ? 404 : 500;
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.code === 'ENOENT' ? `Photo directory not found: ${dirParam} (is /media mapped into the add-on?)` : err.message }));
  }
}

/** GET /beacon-media/<path under /media> — streams one image file. */
function handleMediaFile(req, res) {
  const relative = req.url.replace(/^\/beacon-media\//, '').split('?')[0];
  const file = resolveMediaPath(relative);
  const type = file ? IMAGE_TYPES[path.extname(file).toLowerCase()] : null;
  if (!file || !type) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }
  fsp.stat(file).then((st) => {
    if (!st.isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOENT' });
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  }).catch((err) => {
    res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  });
}

/* ------------------------------------------------------------------ */
/*  Music Assistant cover art (Lafuenti fork). Its library returns     */
/*  plain-http imageproxy URLs, which a browser blocks as mixed        */
/*  content when Beacon is opened over https. Only imageproxy ids are  */
/*  accepted, so this route cannot be used to fetch anything else.     */
/* ------------------------------------------------------------------ */

const MUSIC_ASSISTANT_URLS = process.env.MUSIC_ASSISTANT_URL
  ? [process.env.MUSIC_ASSISTANT_URL]
  : ['http://d5369777-music-assistant:8095', 'http://172.30.32.1:8095'];

/** GET /beacon-music-art/<imageproxy id> — streams one cover from Music Assistant. */
function handleMusicArt(req, res) {
  const match = /^\/beacon-music-art\/([0-9a-f]{64})$/i.exec(req.url.split('?')[0]);
  if (req.method !== 'GET' || !match) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  const tryHost = (index, lastError) => {
    if (res.destroyed) return;
    if (index >= MUSIC_ASSISTANT_URLS.length) {
      console.error('Music art error:', lastError);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to load cover art' }));
      return;
    }
    let settled = false;
    const next = (error) => {
      if (settled) return;
      settled = true;
      tryHost(index + 1, error);
    };
    const artReq = http.get(`${MUSIC_ASSISTANT_URLS[index]}/imageproxy/${match[1]}?size=0`, (artRes) => {
      const type = artRes.headers['content-type'] || '';
      if (artRes.statusCode !== 200 || !type.startsWith('image/')) {
        artRes.resume();
        next(`HTTP ${artRes.statusCode} ${type}`);
        return;
      }
      settled = true;
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=3600' });
      artRes.on('error', () => res.destroy());
      artRes.pipe(res);
    });
    artReq.setTimeout(10000, () => artReq.destroy(new Error('timed out')));
    artReq.on('error', (err) => {
      if (settled) res.destroy();
      else next(err.message);
    });
  };
  tryHost(0, null);
}

const server = http.createServer((req, res) => {
  // Music Assistant cover art (Lafuenti fork)
  if (req.url.startsWith('/beacon-music-art/')) {
    handleMusicArt(req, res);
    return;
  }
  // Photo listing + image files (Lafuenti fork)
  if (req.url.startsWith('/beacon-action/photos')) {
    handlePhotosList(req, res);
    return;
  }
  if (req.url.startsWith('/beacon-media/')) {
    handleMediaFile(req, res);
    return;
  }

  // Voice / natural-language action API
  if (req.url === '/beacon-action/voice') {
    handleVoiceAction(req, res);
    return;
  }

  // Service call API (avoids ingress POST issues)
  if (req.url === '/beacon-action/service') {
    handleServiceCall(req, res);
    return;
  }

  // Event fire API (Lafuenti fork)
  if (req.url === '/beacon-action/event') {
    handleEventFire(req, res);
    return;
  }

  // Camera HLS stream (WS-only command in HA core)
  if (req.url === '/beacon-action/camera-stream') {
    handleCameraStreamAction(req, res);
    return;
  }

  // Timers tab: Assist voice timers list + control (Lafuenti fork)
  if (req.url === '/beacon-action/timers') {
    handleTimersAction(req, res);
    return;
  }

  // Calendar event update/delete (WS-only commands in current HA core)
  if (req.url === '/beacon-action/calendar-event') {
    handleCalendarEventAction(req, res);
    return;
  }

  // Persistent data API
  if (req.url.startsWith('/beacon-data/')) {
    handleDataApi(req, res);
    return;
  }

  // Proxy API requests to HA
  if (req.url.startsWith('/api/')) {
    if (SUPERVISOR_TOKEN) {
      proxyToHA(req, res);
    } else {
      res.writeHead(503);
      res.end(JSON.stringify({ error: 'No Supervisor token available' }));
    }
    return;
  }

  serveStatic(req, res);
});

// Handle WebSocket upgrades for /api/websocket
server.on('upgrade', (req, socket, head) => {
  if (!req.url.startsWith('/api/websocket') || !SUPERVISOR_TOKEN) {
    socket.destroy();
    return;
  }

  const url = new URL(`${HA_API_BASE}${req.url}`);
  const options = {
    hostname: url.hostname,
    port: url.port || 80,
    path: url.pathname + url.search,
    method: 'GET',
    headers: {
      ...req.headers,
      host: url.hostname,
    },
  };

  const proxyReq = http.request(options);
  proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\n` +
      Object.entries(proxyRes.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') +
      '\r\n\r\n'
    );
    if (proxyHead.length > 0) socket.write(proxyHead);

    proxySocket.pipe(socket);
    socket.pipe(proxySocket);

    proxySocket.on('error', () => socket.destroy());
    socket.on('error', () => proxySocket.destroy());
  });

  proxyReq.on('error', () => socket.destroy());
  proxyReq.end();
});

server.listen(PORT, () => {
  console.log(`Beacon server listening on port ${PORT}`);
  console.log(`Supervisor token: ${SUPERVISOR_TOKEN ? 'available' : 'NOT available'}`);
  console.log(`Data directory: ${DATA_DIR}`);
});
