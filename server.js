const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, pingInterval: 10000, pingTimeout: 20000 });
const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 8;
const rooms = new Map();

app.use(express.static(__dirname));
app.get('/health', (_req, res) => res.json({ ok: true, rooms: rooms.size }));
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

function validCode(code) { return typeof code === 'string' && /^\d{4}$/.test(code); }
function snapshot(room) {
  return [...room.players.values()].map(p => ({ peer: p.id, presence: p.presence, updatedAt: p.updatedAt }));
}
function broadcast(room) {
  const peers = snapshot(room);
  for (const id of room.players.keys()) io.to(id).emit('room:peers', { peers });
}

io.on('connection', socket => {
  socket.on('room:join', (payload, done) => {
    if (typeof done !== 'function') return;
    const { room: roomName, create } = payload || {};
    if (socket.data.room) return done({ ok: false, error: 'already_joined' });
    const match = typeof roomName === 'string' && /^tf2-\d{4}$/.test(roomName);
    if (!match) return done({ ok: false, error: 'bad_code' });
    let room = rooms.get(roomName);
    if (create && room) return done({ ok: false, error: 'code_taken' });
    if (!room && !create) return done({ ok: false, error: 'not_found' });
    if (!room) { room = { players: new Map(), createdAt: Date.now() }; rooms.set(roomName, room); }
    if (room.players.size >= MAX_PLAYERS) return done({ ok: false, error: 'full' });

    socket.join(roomName);
    socket.data.room = roomName;
    room.players.set(socket.id, { id: socket.id, presence: {}, updatedAt: Date.now() });
    done({ ok: true, peer: socket.id, peers: snapshot(room) });
    broadcast(room);
  });

  socket.on('room:presence', (presence, done = () => {}) => {
    const roomName = socket.data.room;
    const room = rooms.get(roomName);
    if (!room) return done({ ok: false });
    const player = room.players.get(socket.id);
    if (!player) return done({ ok: false });
    // Keep payloads bounded and JSON-safe. Game state is intentionally relayed, not executed.
    let clean;
    try {
      clean = JSON.parse(JSON.stringify(presence));
      if (JSON.stringify(clean).length > 24000) return done({ ok: false, error: 'payload_too_large' });
    } catch { return done({ ok: false, error: 'invalid_payload' }); }
    player.presence = { ...player.presence, ...(clean && typeof clean === 'object' ? clean : {}) };
    player.updatedAt = Date.now();
    done({ ok: true });
    broadcast(room);
  });

  function removeFromRoom() {
    const roomName = socket.data.room;
    if (!roomName) return;
    const room = rooms.get(roomName);
    socket.data.room = null;
    if (!room) return;
    room.players.delete(socket.id);
    socket.leave(roomName);
    if (room.players.size === 0) rooms.delete(roomName);
    else broadcast(room);
  }
  socket.on('room:leave', (_data, done = () => {}) => { removeFromRoom(); done({ ok: true }); });
  socket.on('disconnect', removeFromRoom);
});

server.listen(PORT, '0.0.0.0', () => console.log(`Turbo Frogs server listening on ${PORT}`));
