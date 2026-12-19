'use strict';

/**
 * GTA At Home — multiplayer server.
 *
 * One Node process does both jobs:
 *   1. Serves the static game (the parent directory, ../) over HTTP.
 *   2. Runs the WebSocket game server on the same port.
 *
 * Run:  npm install && npm start      (PORT env var, default 8080)
 * Then open http://localhost:8080/
 *
 * Protocol (JSON over WebSocket) — see README.md in this folder.
 *   client -> { type: 'join',  name, color }
 *   client -> { type: 'state', x, z, heading, inCar, speed }
 *   client -> { type: 'chat',  text }
 *   server -> { type: 'welcome', id, players }
 *   server -> { type: 'players', players }   (~10 Hz)
 *   server -> { type: 'join',  player }
 *   server -> { type: 'leave', id, name }
 *   server -> { type: 'chat',  id, name, text }
 *   server -> { type: 'error', message }
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = (() => {
  const n = Number.parseInt(process.env.PORT, 10);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 8080;
})();
const HOST = process.env.HOST || '0.0.0.0';

const MAX_PLAYERS = 32;
const MAX_NAME_LENGTH = 24;
const MAX_CHAT_LENGTH = 200;
const BROADCAST_MS = 100; // ~10 Hz
const HEARTBEAT_MS = 30_000;
const CHAT_MIN_INTERVAL_MS = 250;

// ---------------------------------------------------------------------------
// Static file serving (parent directory = the game)
// ---------------------------------------------------------------------------

const STATIC_ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function serveStatic(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method Not Allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    sendText(res, 400, 'Bad Request');
    return;
  }

  if (pathname === '/') pathname = '/index.html';

  // Resolve inside the static root and reject anything that escapes it
  // (path traversal), plus dotfiles and the server folder itself.
  const filePath = path.resolve(STATIC_ROOT, '.' + pathname);
  const relative = path.relative(STATIC_ROOT, filePath);
  const segments = relative.split(path.sep);
  if (
    relative.startsWith('..' + path.sep) ||
    relative === '..' ||
    path.isAbsolute(relative) ||
    segments.some((s) => s.startsWith('.')) ||
    segments[0] === 'server' ||
    segments[0] === 'node_modules'
  ) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err) {
      sendText(res, 404, 'Not Found');
      return;
    }
    if (stats.isDirectory()) {
      // Directory request: serve its index.html if it has one.
      req.url = pathname.replace(/\/?$/, '/index.html');
      serveStatic(req, res);
      return;
    }
    if (!stats.isFile()) {
      sendText(res, 404, 'Not Found');
      return;
    }

    const type = MIME_TYPES[path.extname(filePath).toLowerCase()] ||
      'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stats.size,
      // Dev-friendly: always revalidate so edits show up on refresh.
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
}

const httpServer = http.createServer(serveStatic);

// ---------------------------------------------------------------------------
// WebSocket game server
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({ server: httpServer, maxPayload: 16 * 1024 });

/** @type {Map<string, object>} id -> player */
const players = new Map();
let nextId = 1;

const DEFAULT_COLORS = [
  '#4da3ff', '#ff5a5a', '#ffd24d', '#5aff8a',
  '#c05aff', '#ff8a3d', '#3dd6ff', '#ff5ac8',
];

function sanitizeName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  // Strip control characters and angle brackets, collapse whitespace, cap length.
  const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return name || fallback;
}

function sanitizeColor(raw, fallback) {
  if (typeof raw === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(raw.trim())) {
    return raw.trim().toLowerCase();
  }
  return fallback;
}

function sanitizeChat(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHAT_LENGTH)
    .trim();
}

function clampNumber(raw, fallback, min, max) {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function publicPlayer(p) {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    x: p.x,
    z: p.z,
    heading: p.heading,
    inCar: p.inCar,
    speed: p.speed,
  };
}

function playerList() {
  return [...players.values()].map(publicPlayer);
}

function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function broadcast(message, exceptId) {
  const data = JSON.stringify(message);
  for (const p of players.values()) {
    if (p.id === exceptId) continue;
    if (p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
  }
}

function broadcastPlayers() {
  if (players.size === 0) return;
  broadcast({ type: 'players', players: playerList() });
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  let player = null; // set on 'join'
  let lastChatAt = 0;

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return; // ignore non-JSON
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (player) {
        // Already joined: treat a second join as a name/color update.
        player.name = sanitizeName(msg.name, player.name);
        player.color = sanitizeColor(msg.color, player.color);
        broadcastPlayers();
        return;
      }
      if (players.size >= MAX_PLAYERS) {
        send(ws, { type: 'error', message: `Server is full (${MAX_PLAYERS} players max).` });
        ws.close(1013, 'Server full');
        return;
      }

      const id = `p${nextId++}`;
      player = {
        id,
        ws,
        name: sanitizeName(msg.name, `Player ${id.slice(1)}`),
        color: sanitizeColor(
          msg.color,
          DEFAULT_COLORS[(nextId - 2) % DEFAULT_COLORS.length],
        ),
        x: 0,
        z: 0,
        heading: 0,
        inCar: false,
        speed: 0,
      };
      players.set(id, player);

      send(ws, { type: 'welcome', id, players: playerList() });
      broadcast({ type: 'join', player: publicPlayer(player) }, id);
      broadcastPlayers();
      console.log(`[join] ${player.name} (${id}) — ${players.size} online`);
      return;
    }

    // Everything else requires a joined player.
    if (!player) return;

    if (msg.type === 'state') {
      player.x = clampNumber(msg.x, player.x, -10000, 10000);
      player.z = clampNumber(msg.z, player.z, -10000, 10000);
      const heading = clampNumber(msg.heading, player.heading, -1e6, 1e6);
      // Wrap heading into [-PI, PI].
      player.heading = Math.atan2(Math.sin(heading), Math.cos(heading));
      player.inCar = Boolean(msg.inCar);
      player.speed = clampNumber(msg.speed, player.speed, -100, 100);
      // Position updates go out on the ~10 Hz broadcast tick.
    } else if (msg.type === 'chat') {
      const now = Date.now();
      if (now - lastChatAt < CHAT_MIN_INTERVAL_MS) return;
      const text = sanitizeChat(msg.text);
      if (!text) return;
      lastChatAt = now;
      broadcast({ type: 'chat', id: player.id, name: player.name, text });
    }
    // Unknown message types are ignored.
  });

  const cleanup = () => {
    if (!player) return;
    const { id, name } = player;
    player = null;
    players.delete(id);
    broadcast({ type: 'leave', id, name });
    broadcastPlayers();
    console.log(`[leave] ${name} (${id}) — ${players.size} online`);
  };

  ws.on('close', cleanup);
  ws.on('error', cleanup);
});

// ~10 Hz snapshot of every player to everyone.
const broadcastTimer = setInterval(broadcastPlayers, BROADCAST_MS);

// Heartbeat: ping every 30 s, drop connections that stop ponging.
const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate(); // triggers 'close' -> cleanup
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, HEARTBEAT_MS);

httpServer.listen(PORT, HOST, () => {
  console.log(`GTA At Home server listening on http://${HOST}:${PORT}/`);
  console.log(`  Game:      http://localhost:${PORT}/`);
  console.log(`  WebSocket: ws://localhost:${PORT}/ (same port)`);
  console.log(`  Max players: ${MAX_PLAYERS}`);
});

function shutdown() {
  clearInterval(broadcastTimer);
  clearInterval(heartbeatTimer);
  for (const ws of wss.clients) ws.terminate();
  wss.close();
  httpServer.close(() => process.exit(0));
  // Don't hang forever on keep-alive sockets.
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
