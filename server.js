
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const path = require("path");

const app = express();

// הצגת קובצי המשחק מתוך התיקייה הראשית
app.use(express.static(__dirname));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  transports: ["websocket", "polling"]
});

// דף המשחק
app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/health", (_req, res) => res.json({ ok: true }));

const rooms = new Map();

const cleanName = v =>
  String(v || "שחקן").trim().slice(0, 12) || "שחקן";

const cleanCosmetics = c => ({
  cc: /^#[0-9a-f]{6}$/i.test(c?.cc || "") ? c.cc : "#ffd24a",
  rc: /^#[0-9a-f]{6}$/i.test(c?.rc || "") ? c.rc : "#ff5c8a",
  fx: Math.max(0, Math.min(3, Number(c?.fx) || 0)),
  hat: Math.max(0, Math.min(3, Number(c?.hat) || 0))
});

function publicPlayers(room) {
  return [...room.players.values()].map(p => ({
    id: p.id,
    name: p.name,
    cosmetics: p.cosmetics
  }));
}

function sendRoom(room) {
  io.to(room.code).emit("room:players", {
    players: publicPlayers(room)
  });
}

function newCode() {
  let code;
  do {
    code = String(1000 + crypto.randomInt(0, 9000));
  } while (rooms.has(code));
  return code;
}

function enter(socket, code, data) {
  const room = rooms.get(code);

  if (!room)
    return socket.emit("room:error", { message: "החדר לא נמצא" });

  if (room.players.size >= 8)
    return socket.emit("room:error", {
      message: "החדר מלא (עד 8 שחקנים)"
    });

  if (room.started)
    return socket.emit("room:error", {
      message: "המרוץ כבר התחיל"
    });

  const player = {
    id: socket.id,
    name: cleanName(data.name),
    cosmetics: cleanCosmetics(data.cosmetics)
  };

  room.players.set(socket.id, player);
  socket.join(code);
  socket.data.roomCode = code;

  socket.emit("room:state", {
    code,
    seed: room.seed,
    host: room.host === socket.id,
    players: publicPlayers(room)
  });

  sendRoom(room);
}

io.on("connection", socket => {

  socket.on("room:create", data => {
    const code = newCode();

    const room = {
      code,
      seed: crypto.randomInt(1, 0x7fffffff),
      host: socket.id,
      players: new Map(),
      started: false
    };

    rooms.set(code, room);
    enter(socket, code, data || {});
  });

  socket.on("room:join", data =>
    enter(socket, String(data?.code || ""), data || {})
  );

  socket.on("room:rejoin", data => {
    const code = String(data?.code || "");
    if (rooms.has(code) && !rooms.get(code).started)
      enter(socket, code, data);
  });

  socket.on("race:begin", data => {
    const room = rooms.get(String(data?.code || ""));

    if (!room || room.host !== socket.id || room.started)
      return;

    room.started = true;
    io.to(room.code).emit("race:start", {
      seed: room.seed
    });
  });

  socket.on("race:ready", () => {});

  socket.on("race:state", data => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    const player = room?.players.get(socket.id);

    if (!room || !room.started || !player) return;

    const n = v =>
      Number.isFinite(Number(v)) ? Number(v) : 0;

    socket.to(code).volatile.emit("race:state", {
      id: socket.id,
      name: player.name,
      cosmetics: player.cosmetics,
      x: n(data.x),
      y: n(data.y),
      vx: n(data.vx),
      vy: n(data.vy),
      g: n(data.g),
      gr: !!data.gr,
      rope: data.rope &&
        Number.isFinite(data.rope.x) &&
        Number.isFinite(data.rope.y)
        ? {
            x: n(data.rope.x),
            y: n(data.rope.y),
            L: n(data.rope.L)
          }
        : null,
      ab: n(data.ab),
      tb: n(data.tb),
      sh: !!data.sh,
      fin: !!data.fin,
      ft: n(data.ft)
    });
  });

  socket.on("room:leave", () => leave(socket));
  socket.on("disconnect", () => leave(socket));
});

function leave(socket) {
  const code = socket.data.roomCode;
  const room = rooms.get(code);

  if (!room) return;

  room.players.delete(socket.id);

  socket.to(code).emit("race:leave", {
    id: socket.id
  });

  socket.leave(code);
  socket.data.roomCode = null;

  if (!room.players.size) {
    rooms.delete(code);
  } else {
    if (room.host === socket.id)
      room.host = room.players.keys().next().value;

    sendRoom(room);
  }
}

const port = process.env.PORT || 3000;

server.listen(port, "0.0.0.0", () =>
  console.log(`Slingrace server listening on ${port}`)
);
