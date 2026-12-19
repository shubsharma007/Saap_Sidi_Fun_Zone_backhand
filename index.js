/**
 * ============================================================================
 *  AI Games (ex Saap Sidi Fun Zone) — online server (EK hi file wala version)
 * ============================================================================
 *
 *  Is file ke hisse (upar se neeche):
 *    0. LIMITS         — server kitne players / rooms sambhal sakta hai (NAYA)
 *    1. SETUP          — express + socket.io + PORT
 *    2. EVENT NAMES    — saare socket events ke naam
 *    3. BOARDS         — Snake Run ke 5 boards (app ke SnakeRunBoards.kt ki copy)
 *    4. GAME LOGIC     — SnakeRunGame class (app ke SnakeRunEngine.kt jaisa)
 *    5. ROOMS          — rooms memory me rakhna
 *    6. HELPERS        — room list / player list bhejna
 *    7. SOCKET EVENTS  — create / join / start / roll / leave / disconnect
 *    9. RANN BHOOMI    — online room relay for the jetpack shooter (only forwards packets)
 *    8. START SERVER
 *
 *  Do mode:
 *   - "snakerun" (naya app): server khud dice + poori turn khelta hai, sab phones ko
 *                           "turn_result" bhejta hai. Phone sirf animation dikhata hai.
 *   - "classic"  (purana app): pehle jaisa — server sirf dice_result deta hai,
 *                           phone move_complete bhejta hai. Purane users ka game nahi tootega.
 * ============================================================================
 */

/* ============================================================================
 * 0. LIMITS (NAYA)
 *
 *  Free server (Render) ki RAM / CPU kam hoti hai. Zyada log aa gaye to server
 *  atak jaata hai aur sabka game kharab hota hai. Isliye limit:
 *
 *   MAX_PLAYERS  — ek saath kitne phone jud sakte hain   (Render me env var se badlo)
 *   MAX_ROOMS    — ek saath kitne room ban sakte hain
 *   MAX_EVENTS_PER_SEC — ek phone 1 second me kitne message bhej sakta hai (spam se bachav)
 *
 *  Limit poori hone par phone ko "server_full" milta hai:
 *     { reason: "players" | "rooms", message: "...", online, limit }
 *  App (AigServer.kt) is par "Server Full Hai!" popup dikhata hai.
 *  Limit ke andar ho to connect hote hi "server_ok" milta hai.
 * ========================================================================== */
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 150;
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 60;
const MAX_EVENTS_PER_SEC = Number(process.env.MAX_EVENTS_PER_SEC) || 20;

/* ============================================================================
 * 1. SETUP
 * ========================================================================== */
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  maxHttpBufferSize: 100 * 1024, // ek message max 100 KB (bade message se server na atke)
});

// Browser me server URL kholo to ye dikhega — server zinda hai ya nahi check karne ke liye
app.get("/", (req, res) => res.send("AI Games server is running 🎮"));

// Server ki haalat: kitne log online, kitne room (browser me /status kholo)
app.get("/status", (req, res) =>
  res.json({
    online: io.engine.clientsCount,
    maxPlayers: MAX_PLAYERS,
    rooms: Object.keys(rooms).length,
    rannBhoomiRooms: rbRooms.size,
    gameRooms: gzRooms.size,
    maxRooms: MAX_ROOMS,
    full: io.engine.clientsCount > MAX_PLAYERS,
  })
);

/* ============================================================================
 * 2. EVENT NAMES (app me yahi naam SocketEvents.kt me hain)
 * ========================================================================== */
const E = {
  // lobby / room
  CREATE_ROOM: "create_room",
  ROOM_CREATED: "room_created",
  GET_ROOMS: "get_rooms",
  ROOM_LIST: "room_list",
  JOIN_ROOM: "join_room",
  JOIN_SUCCESS: "join_success",
  JOIN_FAILED: "join_failed",
  PLAYER_JOINED: "player_joined",
  PLAYER_LIST_UPDATE: "player_list_update",
  REQUEST_PLAYER_LIST: "request_player_list",
  YOUR_INDEX: "your_index",
  LEAVE_ROOM: "leave_room",
  ROOM_DESTROYED: "room_destroyed",
  ERROR_MESSAGE: "error_message",

  // game (dono mode)
  START_GAME: "start_game",
  GAME_STARTED: "game_started",
  ROLL_DICE: "roll_dice",
  GAME_FINISHED: "game_finished",

  // classic mode (purana app)
  DICE_RESULT: "dice_result",
  MOVE_COMPLETE: "move_complete",
  TURN_CHANGED: "turn_changed",
  SYNC_POSITIONS: "sync_positions",

  // snake run mode (naya app)
  TURN_RESULT: "turn_result", // server ne poori turn khel di: dice + events + nayi state
  PLAYER_LEFT: "player_left", // game ke beech koi player chala gaya

  // server ki limit (NAYA) — app ke AigServer.kt me bhi yahi naam
  SERVER_OK: "server_ok", // jud gaye, sab theek
  SERVER_FULL: "server_full", // limit poori — popup dikhao
};

const MODE_CLASSIC = "classic";
const MODE_SNAKE_RUN = "snakerun";

/* ============================================================================
 * 3. BOARDS
 *
 *  ⚠️ App ki SnakeRunBoards.kt ki EXACT copy. App me board badlo to yahan bhi badlo.
 *  Grid 10x10: col 0 = left, row 0 = bottom. Cell number serpentine (1..100).
 *  Har saap ka path ek band loop hai, corners (col,row) me likha hai.
 * ========================================================================== */
const GRID = 10;
const START_CELL = 1;
const LAST_CELL = 100;

/** (col,row) -> cell number */
function cellOf(col, row) {
  const colInRow = row % 2 === 0 ? col : GRID - 1 - col;
  return row * GRID + colInRow + 1;
}

const p = (col, row) => ({ col, row });
const rect = (c0, r0, c1, r1) => [p(c0, r0), p(c1, r0), p(c1, r1), p(c0, r1)];

/** Corners ke beech cell-by-cell chal ke loop banata hai -> cell numbers ki list */
function track(corners) {
  const cells = [];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    let col = a.col;
    let row = a.row;
    let guard = 0;
    while ((col !== b.col || row !== b.row) && guard++ < 100) {
      cells.push(cellOf(col, row));
      col += Math.sign(b.col - col);
      row += Math.sign(b.row - row);
    }
  }
  return cells;
}

const STAIRS = [p(1, 5), p(5, 5), p(5, 3), p(7, 3), p(7, 1), p(6, 1), p(6, 2), p(4, 2), p(4, 4), p(1, 4)];

const BOARDS = [
  {
    id: 1, // Jungle Grove
    tracks: [
      track([p(5, 1), p(8, 1), p(8, 4), p(7, 4), p(7, 2), p(5, 2)]),
      track(rect(1, 5, 4, 7)),
      track(rect(6, 6, 8, 8)),
      track(rect(1, 1, 3, 3)),
      track(rect(2, 8, 5, 9)),
    ],
  },
  {
    id: 2, // Desert Dunes
    tracks: [
      track(STAIRS),
      track(rect(2, 8, 7, 9)),
      track(rect(8, 4, 9, 8)),
      track(rect(2, 0, 4, 1)),
      track(rect(2, 6, 6, 7)),
    ],
  },
  {
    id: 3, // Ocean Reef
    tracks: [
      track([p(4, 1), p(8, 1), p(8, 4), p(7, 4), p(7, 2), p(5, 2), p(5, 4), p(4, 4)]),
      track(rect(1, 1, 2, 6)),
      track(rect(6, 8, 9, 9)),
      track(rect(4, 6, 8, 7)),
      track(rect(1, 8, 4, 9)),
    ],
  },
  {
    id: 4, // Volcano Peak
    tracks: [
      track([p(1, 1), p(1, 4), p(5, 4), p(5, 1), p(4, 1), p(4, 3), p(2, 3), p(2, 1)]),
      track([p(1, 6), p(6, 6), p(6, 7), p(2, 7), p(2, 9), p(1, 9)]),
      track(rect(7, 0, 8, 5)),
      track(rect(7, 7, 9, 9)),
      track(rect(3, 8, 6, 9)),
    ],
  },
  {
    id: 5, // Candy Night
    tracks: [
      track(rect(1, 1, 4, 4)),
      track(STAIRS.map((pt) => p(GRID - 1 - pt.col, pt.row + 4))),
      track([p(6, 0), p(9, 0), p(9, 3), p(8, 3), p(8, 1), p(6, 1)]),
      track(rect(6, 4, 9, 6)),
      track(rect(0, 5, 1, 8)),
    ],
  },
];

/** Level: kitne saap active + saap ki lambai (loop ka hissa). App ki SnakeRunLevel jaisa. */
const LEVELS = {
  easy: { snakeCount: 3, lengthRatio: 0.36, minLength: 3 },
  hard: { snakeCount: 4, lengthRatio: 0.48, minLength: 4 },
  hardest: { snakeCount: 5, lengthRatio: 0.58, minLength: 5 },
};

function snakeLength(level, loopSize) {
  // Math.fround = Kotlin ke Float jaisa hisab (warna kabhi 1 ka farq aa jata)
  const wanted = Math.round(Math.fround(loopSize * Math.fround(level.lengthRatio)));
  return Math.max(2, Math.min(loopSize - 3, Math.max(level.minLength, wanted)));
}

function mod(a, n) {
  return ((a % n) + n) % n;
}

/* ============================================================================
 * 4. GAME LOGIC — SnakeRunGame
 *
 *  Ek turn:
 *   1. Player ko N aaya -> player N kadam (100 pe exact pahunchna zaroori)
 *   2. Seedha saap ke muh (head) pe gaya -> kaat liya -> saap ki poonch (tail) pe
 *   3. SAARE saap apne loop pe N kadam aage
 *   4. Jis player pe ab saap ka muh aaya -> wo bhi poonch pe
 * ========================================================================== */
class SnakeRunGame {
  constructor(boardId, levelKey, playerCount) {
    this.board = BOARDS.find((b) => b.id === Number(boardId)) || BOARDS[0];
    this.level = LEVELS[levelKey] || LEVELS.easy;

    this.positions = new Array(playerCount).fill(START_CELL);
    this.left = new Array(playerCount).fill(false); // game chhod ke gaye players
    this.currentPlayer = 0;
    this.winner = -1;

    // level ke hisab se pehle 3/4/5 saap, har saap random jagah se shuru
    this.snakes = this.board.tracks.slice(0, this.level.snakeCount).map((cells) => ({
      cells,
      length: snakeLength(this.level, cells.length),
      head: Math.floor(Math.random() * cells.length),
    }));
  }

  get isOver() {
    return this.winner >= 0;
  }

  rollDice() {
    return Math.floor(Math.random() * 6) + 1;
  }

  /** Current player ki turn khelta hai. Events isi order me phone animate karega. */
  play(roll) {
    if (this.isOver) return [];
    const events = [];
    const pl = this.currentPlayer;
    const from = this.positions[pl];
    const target = from + roll;

    if (target > LAST_CELL) {
      events.push({ type: "overshoot", player: pl, needed: LAST_CELL - from });
    } else {
      this.positions[pl] = target;
      events.push({ type: "move", player: pl, from, to: target });
      if (target === LAST_CELL) {
        this.winner = pl;
        events.push({ type: "win", player: pl });
        return events;
      }
      const bite = this.biteIfOnHead(pl);
      if (bite) events.push(bite);
    }

    // saare saap N kadam aage
    this.snakes.forEach((s) => (s.head = mod(s.head + roll, s.cells.length)));
    events.push({ type: "snakes", steps: roll });

    // ab jis par saap ka muh aaya use kaato (current player pehle)
    const n = this.positions.length;
    for (let i = 0; i < n; i++) {
      const bite = this.biteIfOnHead((pl + i) % n);
      if (bite) events.push(bite);
    }
    return events;
  }

  /** Agla player (chhod ke gaye players skip) */
  nextTurn() {
    if (this.isOver || this.activeCount() === 0) return;
    const n = this.positions.length;
    do {
      this.currentPlayer = (this.currentPlayer + 1) % n;
    } while (this.left[this.currentPlayer]);
  }

  markLeft(player) {
    if (player < 0 || player >= this.left.length || this.left[player]) return;
    this.left[player] = true;
    if (this.currentPlayer === player) this.nextTurn();
  }

  activeCount() {
    return this.left.filter((l) => !l).length;
  }

  /** Phones ko bhejne wali poori state */
  snapshot() {
    return {
      positions: [...this.positions],
      snakes: this.snakes.map((s) => ({ head: s.head, length: s.length })),
      turnIndex: this.currentPlayer,
      left: [...this.left],
    };
  }

  biteIfOnHead(player) {
    if (this.left[player]) return null;
    const cell = this.positions[player];
    if (cell === START_CELL || cell === LAST_CELL) return null;
    const snake = this.snakes.findIndex((s) => s.cells[s.head] === cell);
    if (snake < 0) return null;

    // hamesha poonch (tail) pe, chahe upar ho ya neeche
    const s = this.snakes[snake];
    const toCell = s.cells[mod(s.head - (s.length - 1), s.cells.length)];
    this.positions[player] = toCell;
    return { type: "bite", player, snake, fromCell: cell, toCell, slideSteps: s.length - 1 };
  }
}

/* ============================================================================
 * 5. ROOMS (memory me — server restart pe sab khatam)
 *
 *  room = { roomId, roomName, creatorId, maxPlayers, password, mode, level,
 *           boardIndex (classic), boardId (snakerun 1..5), started, turnIndex,
 *           players: [{ id, name, pos }], game: SnakeRunGame | null }
 * ========================================================================== */
const rooms = {};

function newRoomId() {
  let id;
  do {
    id = Math.random().toString(36).substring(2, 8).toUpperCase();
  } while (rooms[id]);
  return id;
}

function publicPlayers(room) {
  return room.players.map((pl) => ({ id: pl.id, name: pl.name, pos: pl.pos }));
}

/** Socket.io kabhi object deta hai, kabhi JSON string — dono sambhal lo */
function readPayload(data) {
  if (typeof data === "string") {
    try {
      return JSON.parse(data);
    } catch (e) {
      return {};
    }
  }
  return data || {};
}

/* ============================================================================
 * 6. HELPERS
 * ========================================================================== */

/**
 * Har phone ko uske mode ke rooms bhejo (sirf jo shuru nahi hue, aur khud ke nahi).
 * Purana app mode nahi bhejta -> classic rooms. Naya app { mode: "snakerun" } bhejta hai.
 */
function emitRoomList() {
  io.sockets.sockets.forEach((sock) => {
    const mode = sock.data.roomMode || MODE_CLASSIC;
    const list = Object.values(rooms)
      .filter((r) => r.creatorId !== sock.id && !r.started && r.mode === mode)
      .map((r) => ({
        roomId: r.roomId,
        roomName: r.roomName,
        currentPlayers: r.players.length,
        maxPlayers: r.maxPlayers,
        hasPassword: r.password !== null,
        level: r.level,
        boardId: r.boardId,
      }));
    sock.emit(E.ROOM_LIST, list);
  });
}

function emitPlayerList(room) {
  io.to(room.roomId).emit(E.PLAYER_LIST_UPDATE, {
    players: publicPlayers(room),
    maxPlayers: room.maxPlayers,
  });
}

/** Snake Run game khatam: winner + ranking bhejo, room hatao */
function finishSnakeRun(room, winnerIndex) {
  const game = room.game;
  const winner = room.players[winnerIndex];
  const ranking = room.players
    .map((pl, i) => ({ id: pl.id, name: pl.name, pos: game.positions[i], index: i, left: game.left[i] }))
    .sort((a, b) => (a.index === winnerIndex ? -1 : b.index === winnerIndex ? 1 : b.pos - a.pos));

  console.log(`🏆 ${winner?.name} won in ${room.roomId}`);
  io.to(room.roomId).emit(E.GAME_FINISHED, {
    roomId: room.roomId,
    winner: { id: winner?.id, name: winner?.name },
    winnerIndex,
    ranking,
  });
  delete rooms[room.roomId];
  emitRoomList();
}

/**
 * Player ko room se nikalo:
 *  - Snake Run game chal raha hai -> "left" mark, uski turn skip, 1 bacha to wahi jeeta
 *  - Creator gaya (waiting / classic) -> room band
 *  - Koi aur gaya -> list se hatao (classic me turnIndex bhi theek)
 */
function removePlayer(room, socketId) {
  const index = room.players.findIndex((pl) => pl.id === socketId);
  if (index < 0) return;
  const player = room.players[index];

  if (room.started && room.mode === MODE_SNAKE_RUN && room.game) {
    const game = room.game;
    game.markLeft(index);
    console.log(`🚪 ${player.name} left ${room.roomId}`);
    io.to(room.roomId).emit(E.PLAYER_LEFT, {
      roomId: room.roomId,
      playerIndex: index,
      name: player.name,
      ...game.snapshot(),
    });
    if (game.activeCount() === 1 && !game.isOver) {
      finishSnakeRun(room, game.left.findIndex((l) => !l));
    } else if (game.activeCount() === 0) {
      delete rooms[room.roomId];
    }
    return;
  }

  if (room.creatorId === socketId) {
    io.to(room.roomId).emit(E.ROOM_DESTROYED);
    delete rooms[room.roomId];
    return;
  }

  room.players.splice(index, 1);

  if (room.started && room.mode === MODE_CLASSIC) {
    if (index < room.turnIndex) room.turnIndex--;
    if (room.turnIndex >= room.players.length) room.turnIndex = 0;
    io.to(room.roomId).emit(E.TURN_CHANGED, { turnIndex: room.turnIndex, players: room.players });
    io.to(room.roomId).emit(E.SYNC_POSITIONS, { positions: room.players.map((pl) => pl.pos) });
  }

  emitPlayerList(room);
  if (room.players.length === 0) delete rooms[room.roomId];
}

/* ============================================================================
 * 7. SOCKET EVENTS
 * ========================================================================== */
io.on("connection", (socket) => {
  console.log("🔗 Connected:", socket.id);

  /* ---------- LIMIT CHECK (NAYA) ----------
   * Limit se zyada log -> "server_full" bhejo aur thodi der baad connection kaat do
   * (thodi der isliye taaki message phone tak pahunch jaye). Warna "server_ok".
   */
  const online = io.engine.clientsCount;
  if (online > MAX_PLAYERS) {
    console.log(`⛔ Server full (${online}/${MAX_PLAYERS}) -> ${socket.id}`);
    socket.emit(E.SERVER_FULL, {
      reason: "players",
      message: "Abhi bahut saare log khel rahe hain aur server ki limit poori ho gayi hai. Thodi der baad dobara try karo.",
      online,
      limit: MAX_PLAYERS,
    });
    setTimeout(() => socket.disconnect(true), 500);
    return; // is phone ke liye koi event handler nahi lagega
  }
  socket.emit(E.SERVER_OK, { online, limit: MAX_PLAYERS });

  /* ---------- SPAM SE BACHAV (NAYA) ----------
   * Ek phone 1 second me MAX_EVENTS_PER_SEC se zyada message bheje to baaki chhod do.
   */
  let windowStart = Date.now();
  let eventsInWindow = 0;
  let rbPacketsInWindow = 0; // Rann Bhoomi game packets have their own (bigger) budget
  socket.use((packet, next) => {
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      eventsInWindow = 0;
      rbPacketsInWindow = 0;
    }
    if (packet[0] === RB.PKT) {
      if (++rbPacketsInWindow > RB_MAX_PKTS_PER_SEC) return; // too many game packets: drop
      return next();
    }
    if (++eventsInWindow > MAX_EVENTS_PER_SEC) return; // chup-chaap chhod do
    next();
  });

  /* ---------- RANN BHOOMI online relay (section 9) ---------- */
  attachRannBhoomi(socket);

  /* ---------- GAME ROOMS: Ludo & Carrom online (section 10) ---------- */
  attachGameRooms(socket);

  /* ---------- CREATE ROOM ---------- */
  socket.on(E.CREATE_ROOM, (raw) => {
    const data = readPayload(raw);

    // rooms ki limit (NAYA) — Rann Bhoomi rooms count too
    if (Object.keys(rooms).length + rbRooms.size + gzRooms.size >= MAX_ROOMS) {
      console.log(`⛔ Rooms full (${MAX_ROOMS})`);
      return socket.emit(E.SERVER_FULL, {
        reason: "rooms",
        message: "Abhi saare rooms bhare hue hain. Kisi aur ke room me join karo ya thodi der baad try karo.",
        online: io.engine.clientsCount,
        limit: MAX_ROOMS,
      });
    }

    const maxPlayers = Number(data.maxPlayers);
    if (![2, 3, 4].includes(maxPlayers)) return socket.emit(E.ERROR_MESSAGE, "Invalid player size");

    const mode = data.mode === MODE_SNAKE_RUN ? MODE_SNAKE_RUN : MODE_CLASSIC;
    const boardId = Number(data.boardId);
    const roomId = newRoomId();
    const creator = { id: socket.id, name: data.playerName || "Player", pos: 0 };

    rooms[roomId] = {
      roomId,
      roomName: (data.roomName || "").trim() || "Room",
      creatorId: socket.id,
      maxPlayers,
      password: data.password && data.password.length ? data.password : null,
      mode,
      level: data.level || "easy",
      boardIndex: data.boardIndex,
      boardId: boardId >= 1 && boardId <= 5 ? boardId : 1,
      started: false,
      turnIndex: 0,
      players: [creator],
      game: null,
    };
    const room = rooms[roomId];
    socket.data.roomMode = mode;
    socket.join(roomId);
    console.log(`🟢 Room created: ${roomId} (${mode})`);

    socket.emit(E.ROOM_CREATED, {
      roomId,
      roomName: room.roomName,
      maxPlayers,
      password: room.password || "",
      level: room.level,
      boardIndex: room.boardIndex,
      boardId: room.boardId,
      mode,
    });
    io.to(roomId).emit(E.PLAYER_JOINED, { roomId, joinedPlayer: creator, players: publicPlayers(room), maxPlayers });
    socket.emit(E.YOUR_INDEX, { roomId, index: 0 }); // creator hamesha index 0
    emitPlayerList(room);
    emitRoomList();
  });

  /* ---------- JOIN ROOM ---------- */
  socket.on(E.JOIN_ROOM, (raw) => {
    const { roomId, password, playerName } = readPayload(raw);
    const room = rooms[roomId];

    if (!room) return socket.emit(E.JOIN_FAILED, "Room not found");
    if (room.creatorId === socket.id) return socket.emit(E.JOIN_FAILED, "Creator cannot join own room");
    if (room.players.some((pl) => pl.id === socket.id)) return socket.emit(E.JOIN_FAILED, "Already in this room");
    if (room.started) return socket.emit(E.JOIN_FAILED, "Game already started");
    if (room.password && room.password !== password) return socket.emit(E.JOIN_FAILED, "Wrong password");
    if (room.players.length >= room.maxPlayers) return socket.emit(E.JOIN_FAILED, "Room full");

    const newPlayer = { id: socket.id, name: playerName || "Player", pos: 0 };
    room.players.push(newPlayer);
    socket.join(roomId);
    console.log(`👤 ${newPlayer.name} joined ${roomId}`);

    io.to(roomId).emit(E.PLAYER_JOINED, {
      roomId,
      joinedPlayer: newPlayer,
      players: publicPlayers(room),
      maxPlayers: room.maxPlayers,
    });
    socket.emit(E.YOUR_INDEX, { roomId, index: room.players.length - 1 });
    socket.emit(E.JOIN_SUCCESS, {
      roomId,
      roomName: room.roomName,
      maxPlayers: room.maxPlayers,
      players: publicPlayers(room),
      level: room.level,
      boardIndex: room.boardIndex,
      boardId: room.boardId,
      mode: room.mode,
    });
    emitPlayerList(room);
    emitRoomList();
  });

  /* ---------- ROOM LIST ---------- */
  socket.on(E.GET_ROOMS, (raw) => {
    const { mode } = readPayload(raw);
    socket.data.roomMode = mode === MODE_SNAKE_RUN ? MODE_SNAKE_RUN : MODE_CLASSIC;
    emitRoomList();
  });

  /* ---------- PLAYER LIST ---------- */
  socket.on(E.REQUEST_PLAYER_LIST, (raw) => {
    const { roomId } = readPayload(raw);
    const room = rooms[roomId];
    if (!room) return socket.emit(E.ERROR_MESSAGE, "Room not found");
    socket.emit(E.PLAYER_LIST_UPDATE, { players: publicPlayers(room), maxPlayers: room.maxPlayers });
  });

  /* ---------- START GAME (sirf creator) ---------- */
  socket.on(E.START_GAME, (raw) => {
    const { roomId } = readPayload(raw);
    const room = rooms[roomId];
    if (!room || room.started) return;
    if (room.creatorId !== socket.id) return socket.emit(E.ERROR_MESSAGE, "Only creator can start game");
    if (room.players.length < 2) return socket.emit(E.ERROR_MESSAGE, "At least 2 players required");

    room.started = true;
    room.turnIndex = 0;

    const payload = {
      roomId,
      players: publicPlayers(room),
      turnIndex: 0,
      level: room.level,
      boardIndex: room.boardIndex,
      mode: room.mode,
    };
    if (room.mode === MODE_SNAKE_RUN) {
      room.game = new SnakeRunGame(room.boardId, room.level, room.players.length);
      payload.boardId = room.game.board.id;
      Object.assign(payload, room.game.snapshot()); // positions, snakes, turnIndex, left
    }

    console.log(`🎮 Game started in ${roomId} (${room.mode})`);
    io.to(roomId).emit(E.GAME_STARTED, payload);
    emitRoomList();
  });

  /* ---------- ROLL DICE ---------- */
  socket.on(E.ROLL_DICE, (raw) => {
    const { roomId } = readPayload(raw);
    const room = rooms[roomId];
    if (!room || !room.started) return;

    // ---- naya app: server poori turn khelta hai ----
    if (room.mode === MODE_SNAKE_RUN) {
      const game = room.game;
      if (!game || game.isOver) return;
      const player = game.currentPlayer;
      if (room.players[player]?.id !== socket.id) return socket.emit(E.ERROR_MESSAGE, "Not your turn");

      const dice = game.rollDice();
      const events = game.play(dice);
      game.nextTurn();
      game.positions.forEach((pos, i) => {
        if (room.players[i]) room.players[i].pos = pos;
      });

      io.to(roomId).emit(E.TURN_RESULT, {
        roomId,
        playerIndex: player,
        dice,
        events, // phone isi order me animation chalayega
        ...game.snapshot(), // turn ke baad ki sahi state
      });
      if (game.isOver) finishSnakeRun(room, game.winner);
      return;
    }

    // ---- purana app: sirf dice ----
    const current = room.players[room.turnIndex];
    if (!current || current.id !== socket.id) return socket.emit(E.ERROR_MESSAGE, "Not your turn");
    const dice = Math.floor(Math.random() * 6) + 1;
    io.to(roomId).emit(E.DICE_RESULT, { roomId, dice, playerIndex: room.turnIndex });
  });

  /* ---------- MOVE COMPLETE (sirf purana app) ---------- */
  socket.on(E.MOVE_COMPLETE, (raw) => {
    const { roomId, playerIndex, newPos } = readPayload(raw);
    const room = rooms[roomId];
    if (!room || room.mode !== MODE_CLASSIC) return;
    if (playerIndex !== room.turnIndex) return;

    const player = room.players[playerIndex];
    if (!player || player.id !== socket.id) return; // sirf jiski turn hai wahi
    player.pos = newPos;

    if (newPos === 100) {
      io.to(roomId).emit(E.GAME_FINISHED, {
        roomId,
        winner: player,
        ranking: [...room.players].sort((a, b) => b.pos - a.pos),
      });
      delete rooms[roomId];
      emitRoomList();
      return;
    }

    room.turnIndex = (room.turnIndex + 1) % room.players.length;
    io.to(roomId).emit(E.TURN_CHANGED, { turnIndex: room.turnIndex, players: room.players });
    io.to(roomId).emit(E.SYNC_POSITIONS, { positions: room.players.map((pl) => pl.pos) });
  });

  /* ---------- VOICE CHAT (Saap Sidi, Ludo, Carrom online) ----------
   * The voice goes phone-to-phone (WebRTC). The server only passes the small setup messages
   * (offer / answer / ready / bye) between two players of the SAME room.
   * App: aigames/net/AigVoice.kt
   */
  socket.on("voice_signal", (raw) => {
    const { to, data } = readPayload(raw);
    if (typeof to !== "string" || !data || typeof data !== "object") return;
    if (JSON.stringify(data).length > 20000) return; // an offer is ~3 KB
    if (!sameRoom(socket.id, to)) return;
    io.to(to).emit("voice_signal", { from: socket.id, data });
  });

  /* ---------- QUICK CHAT (Saap Sidi Online) ----------
   * { roomId, i } -> the others in the room get { from, name, i } (i = number of a preset English message)
   */
  socket.on("quick_chat", (raw) => {
    const { roomId, i } = readPayload(raw);
    const room = rooms[roomId];
    const me = room && room.players.find((pl) => pl.id === socket.id);
    if (!me || !Number.isInteger(i) || i < 0 || i > 99) return;
    socket.to(roomId).emit("quick_chat", { from: socket.id, name: me.name, i });
  });

  /* ---------- LEAVE ROOM (back button / exit) ---------- */
  socket.on(E.LEAVE_ROOM, (raw) => {
    const { roomId } = readPayload(raw);
    const room = rooms[roomId];
    if (!room) return;
    removePlayer(room, socket.id);
    socket.leave(roomId);
    emitRoomList();
  });

  /* ---------- DISCONNECT (app band / net gaya) ---------- */
  socket.on("disconnect", () => {
    console.log("❌ Disconnected:", socket.id);
    Object.values(rooms)
      .filter((r) => r.players.some((pl) => pl.id === socket.id))
      .forEach((room) => removePlayer(room, socket.id));
    emitRoomList();
  });
});

/* ============================================================================
 * 9. RANN BHOOMI — online room relay (jetpack shooter, app: rannbhoomi/game/RbLink.kt)
 *
 *  The game itself runs on the HOST phone. This server only:
 *   - makes rooms with a short code (e.g. "K7M2Q") and lists the open ones,
 *   - forwards binary game packets host <-> clients (no game logic here),
 *   - tells the host when a client leaves, and the clients when the host leaves (room closes).
 *
 *  Peer ids inside a room: host = 0, clients = 1, 2, 3...
 *
 *  Events (phone -> server):
 *    rb_create { name, proto, map, mode }      -> rb_created { code }   (or server_full { reason: "rooms" })
 *    rb_info   { players, map, mode, phase }   host updates its room card in the list
 *    rb_list                                   -> rb_rooms [ { code, name, players, max, map, mode, phase, proto } ]
 *    rb_join   { code, proto }                 -> rb_joined { code, peer } | rb_join_failed "message"
 *    rb_pkt    (to, bytes)                     host: to = peer id or [ids]. client: always goes to the host.
 *    rb_leave                                  leave / close my room
 *    rb_ping   (x, ack)                        ack(x) right away (phone measures its ping)
 *  Events (server -> phone):
 *    rb_pkt (from, bytes)   rb_peer_left (peer) -> host   rb_closed -> clients
 * ========================================================================== */
const RB = {
  CREATE: "rb_create",
  CREATED: "rb_created",
  INFO: "rb_info",
  LIST: "rb_list",
  ROOMS: "rb_rooms",
  JOIN: "rb_join",
  JOINED: "rb_joined",
  JOIN_FAILED: "rb_join_failed",
  PKT: "rb_pkt",
  PEER_LEFT: "rb_peer_left",
  CLOSED: "rb_closed",
  LEAVE: "rb_leave",
  PING: "rb_ping",
};
const RB_ROOM_MAX = 8; // players per room (host included), same as the app
const RB_MAX_PKTS_PER_SEC = Number(process.env.RB_MAX_PKTS_PER_SEC) || 150; // per phone
const RB_MAX_PKT_BYTES = 4096;
const RB_CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
// packet type byte (2nd byte) of snapshots (6) and inputs (5): a newer one replaces them, so they may be dropped
// on a slow connection instead of queueing up (keeps the delay low)
const RB_LOSSY_TYPES = new Set([5, 6]);

/** code -> { code, name, proto, map, mode, phase, humans, hostId, peers: Map<peerId, socketId>, nextPeer } */
const rbRooms = new Map();

function rbNewCode() {
  let code;
  do {
    code = "";
    for (let i = 0; i < 5; i++) code += RB_CODE_CHARS[Math.floor(Math.random() * RB_CODE_CHARS.length)];
  } while (rbRooms.has(code));
  return code;
}

const rbInt = (v, lo, hi, def) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : def;
};

function rbRoomList() {
  return [...rbRooms.values()].map((r) => ({
    code: r.code,
    name: r.name,
    players: r.peers.size + 1,
    max: RB_ROOM_MAX,
    map: r.map,
    mode: r.mode,
    phase: r.phase,
    proto: r.proto,
  }));
}

/** This phone leaves its Rann Bhoomi room (host leaving closes the room for everyone). */
function rbLeave(socket) {
  const st = socket.data.rb;
  if (!st) return;
  socket.data.rb = null;
  const room = rbRooms.get(st.code);
  if (!room) return;
  if (st.peer === 0) {
    rbRooms.delete(room.code);
    room.peers.forEach((sid) => {
      const s = io.sockets.sockets.get(sid);
      if (s) {
        s.data.rb = null;
        s.emit(RB.CLOSED);
      }
    });
    console.log(`🔴 RB room closed: ${room.code}`);
  } else {
    room.peers.delete(st.peer);
    io.sockets.sockets.get(room.hostId)?.emit(RB.PEER_LEFT, st.peer);
  }
}

function attachRannBhoomi(socket) {
  socket.on(RB.CREATE, (raw) => {
    const data = readPayload(raw);
    rbLeave(socket);
    if (Object.keys(rooms).length + rbRooms.size + gzRooms.size >= MAX_ROOMS) {
      return socket.emit(E.SERVER_FULL, {
        reason: "rooms",
        message: "All online rooms are busy right now. Join a friend's room or try again soon.",
        online: io.engine.clientsCount,
        limit: MAX_ROOMS,
      });
    }
    const code = rbNewCode();
    rbRooms.set(code, {
      code,
      name: String(data.name || "Player").slice(0, 16),
      proto: rbInt(data.proto, 0, 1000, 0),
      map: rbInt(data.map, 0, 255, 0),
      mode: rbInt(data.mode, 0, 255, 0),
      phase: 0,
      hostId: socket.id,
      peers: new Map(),
      nextPeer: 1,
    });
    socket.data.rb = { code, peer: 0 };
    console.log(`🟢 RB room created: ${code}`);
    socket.emit(RB.CREATED, { code });
  });

  socket.on(RB.INFO, (raw) => {
    const st = socket.data.rb;
    const room = st && st.peer === 0 ? rbRooms.get(st.code) : null;
    if (!room) return;
    const d = readPayload(raw);
    room.map = rbInt(d.map, 0, 255, room.map);
    room.mode = rbInt(d.mode, 0, 255, room.mode);
    room.phase = rbInt(d.phase, 0, 255, room.phase);
  });

  socket.on(RB.LIST, () => socket.emit(RB.ROOMS, rbRoomList()));

  socket.on(RB.JOIN, (raw) => {
    const d = readPayload(raw);
    const code = String(d.code || "").trim().toUpperCase();
    const room = rbRooms.get(code);
    if (!room) return socket.emit(RB.JOIN_FAILED, "No room with this code. Check the code with your friend.");
    if (room.hostId === socket.id) return socket.emit(RB.JOIN_FAILED, "This is your own room.");
    if (room.proto !== rbInt(d.proto, 0, 1000, -1))
      return socket.emit(RB.JOIN_FAILED, "Different app version. Both players need the latest update of the app.");
    if (room.peers.size + 1 >= RB_ROOM_MAX) return socket.emit(RB.JOIN_FAILED, `Room is full (${RB_ROOM_MAX} players).`);
    rbLeave(socket);
    const peer = room.nextPeer++;
    room.peers.set(peer, socket.id);
    socket.data.rb = { code, peer };
    console.log(`👤 RB peer ${peer} joined ${code}`);
    socket.emit(RB.JOINED, { code, peer });
  });

  // binary game packet: just pass it on
  socket.on(RB.PKT, (to, data) => {
    const st = socket.data.rb;
    if (!st || !Buffer.isBuffer(data) || data.length < 2 || data.length > RB_MAX_PKT_BYTES) return;
    const room = rbRooms.get(st.code);
    if (!room) return;
    const lossy = RB_LOSSY_TYPES.has(data[1]);
    const sendTo = (sid) => {
      const s = sid && io.sockets.sockets.get(sid);
      if (!s) return;
      (lossy ? s.volatile : s).emit(RB.PKT, st.peer, data);
    };
    if (st.peer !== 0) return sendTo(room.hostId); // client -> host
    const ids = Array.isArray(to) ? to.slice(0, RB_ROOM_MAX) : [to];
    ids.forEach((id) => sendTo(room.peers.get(Number(id))));
  });

  socket.on(RB.LEAVE, () => rbLeave(socket));

  socket.on(RB.PING, (x, ack) => {
    if (typeof ack === "function") ack(x);
  });

  socket.on("disconnect", () => rbLeave(socket));
}


/* ============================================================================
 * 10. GAME ROOMS — Ludo & Carrom online (app: aigames/net/AigRoom.kt)
 *
 *  The game runs on the HOST phone (the one who made the room). This server only:
 *   - makes rooms with a short code and lists the open ones (per game),
 *   - passes small JSON game messages between the players of a room,
 *   - quick chat (preset messages) and voice chat setup (see "voice_signal").
 *
 *  Events (phone -> server):
 *    gz_create { game, name, max, info, playerName } -> gz_room {...}   (or server_full { reason: "rooms" })
 *    gz_list   { game }                              -> gz_rooms [ { code, name, players, max, info } ]
 *    gz_join   { code, playerName }                  -> gz_room {...} to everyone | gz_join_failed "message"
 *    gz_start                                        host only -> gz_started { players } to everyone
 *    gz_msg    { to?, data }                         to = socket id (one player) or none (everyone else)
 *    gz_chat   { i }                                 quick chat message number -> gz_chat { from, name, i } to the others
 *    gz_leave                                        leave my room (host leaving closes it)
 *  Events (server -> phone):
 *    gz_room { code, game, name, max, info, hostId, players:[{id,name}], started }
 *    gz_msg { from, data }   gz_left { id, name, players }   gz_closed
 * ========================================================================== */
const GZ_GAMES = new Set(["ludo", "carrom"]);
const GZ_MAX_MSG = 8000; // characters of JSON per message

/** code -> { code, game, name, max, info, hostId, players:[{id,name}], started } */
const gzRooms = new Map();

function gzNewCode() {
  let code;
  do {
    code = "";
    for (let i = 0; i < 5; i++) code += RB_CODE_CHARS[Math.floor(Math.random() * RB_CODE_CHARS.length)];
  } while (gzRooms.has(code) || rbRooms.has(code));
  return code;
}

function gzPublic(r) {
  return { code: r.code, game: r.game, name: r.name, max: r.max, info: r.info, hostId: r.hostId, players: r.players, started: r.started };
}

function gzSendRoom(r) {
  io.to("gz_" + r.code).emit("gz_room", gzPublic(r));
}

/** This phone leaves its game room. The host leaving closes the room for everyone. */
function gzLeave(socket) {
  const code = socket.data.gz;
  if (!code) return;
  socket.data.gz = null;
  socket.leave("gz_" + code);
  const r = gzRooms.get(code);
  if (!r) return;
  const me = r.players.find((p) => p.id === socket.id);
  r.players = r.players.filter((p) => p.id !== socket.id);
  if (r.hostId === socket.id || r.players.length === 0) {
    gzRooms.delete(code);
    io.to("gz_" + code).emit("gz_closed");
    io.in("gz_" + code).socketsLeave("gz_" + code);
    io.sockets.sockets.forEach((s) => { if (s.data.gz === code) s.data.gz = null; });
    console.log(`🔴 Game room closed: ${code}`);
    return;
  }
  io.to("gz_" + code).emit("gz_left", { id: socket.id, name: me ? me.name : "Player", players: r.players });
  if (!r.started) gzSendRoom(r);
}

function attachGameRooms(socket) {
  socket.on("gz_create", (raw) => {
    const d = readPayload(raw);
    if (!GZ_GAMES.has(d.game)) return;
    if (Object.keys(rooms).length + rbRooms.size + gzRooms.size >= MAX_ROOMS) {
      return socket.emit(E.SERVER_FULL, {
        reason: "rooms",
        message: "All rooms are full right now. Join someone else's room or try again in a little while.",
        online: io.engine.clientsCount,
        limit: MAX_ROOMS,
      });
    }
    gzLeave(socket);
    const code = gzNewCode();
    const r = {
      code,
      game: d.game,
      name: String(d.name || "Room").slice(0, 40),
      max: rbInt(d.max, 2, 4, 2),
      info: d.info && typeof d.info === "object" ? d.info : {},
      hostId: socket.id,
      players: [{ id: socket.id, name: String(d.playerName || "Player").slice(0, 20) }],
      started: false,
    };
    gzRooms.set(code, r);
    socket.data.gz = code;
    socket.join("gz_" + code);
    console.log(`🟢 Game room ${code} (${r.game})`);
    gzSendRoom(r);
  });

  socket.on("gz_list", (raw) => {
    const { game } = readPayload(raw);
    socket.emit(
      "gz_rooms",
      [...gzRooms.values()]
        .filter((r) => r.game === game && !r.started && r.players.length < r.max)
        .map((r) => ({ code: r.code, name: r.name, players: r.players.length, max: r.max, info: r.info }))
    );
  });

  socket.on("gz_join", (raw) => {
    const d = readPayload(raw);
    const r = gzRooms.get(String(d.code || "").toUpperCase());
    if (!r) return socket.emit("gz_join_failed", "This room no longer exists.");
    if (r.started) return socket.emit("gz_join_failed", "The game in this room has already started.");
    if (r.players.length >= r.max) return socket.emit("gz_join_failed", "Room is full.");
    if (r.players.some((p) => p.id === socket.id)) return;
    gzLeave(socket);
    r.players.push({ id: socket.id, name: String(d.playerName || "Player").slice(0, 20) });
    socket.data.gz = r.code;
    socket.join("gz_" + r.code);
    gzSendRoom(r);
  });

  socket.on("gz_start", () => {
    const r = gzRooms.get(socket.data.gz);
    if (!r || r.hostId !== socket.id || r.started || r.players.length < 2) return;
    r.started = true;
    io.to("gz_" + r.code).emit("gz_started", { players: r.players });
    console.log(`🎮 Game room ${r.code} started (${r.game}, ${r.players.length})`);
  });

  socket.on("gz_msg", (raw) => {
    const d = readPayload(raw);
    const r = gzRooms.get(socket.data.gz);
    if (!r || !d.data || typeof d.data !== "object") return;
    if (JSON.stringify(d.data).length > GZ_MAX_MSG) return;
    const msg = { from: socket.id, data: d.data };
    if (typeof d.to === "string" && d.to) {
      if (r.players.some((p) => p.id === d.to)) io.to(d.to).emit("gz_msg", msg);
    } else socket.to("gz_" + r.code).emit("gz_msg", msg);
  });

  socket.on("gz_chat", (raw) => {
    const { i } = readPayload(raw);
    const r = gzRooms.get(socket.data.gz);
    const me = r && r.players.find((p) => p.id === socket.id);
    if (!me || !Number.isInteger(i) || i < 0 || i > 99) return;
    socket.to("gz_" + r.code).emit("gz_chat", { from: socket.id, name: me.name, i });
  });

  socket.on("gz_leave", () => gzLeave(socket));
  socket.on("disconnect", () => gzLeave(socket));
}

/** Are these two sockets in the same room (any game)? Used by voice chat. */
function sameRoom(a, b) {
  if (Object.values(rooms).some((r) => r.players.some((p) => p.id === a) && r.players.some((p) => p.id === b))) return true;
  for (const r of gzRooms.values()) {
    if (r.players.some((p) => p.id === a) && r.players.some((p) => p.id === b)) return true;
  }
  return false;
}

/* ============================================================================
 * 8. START SERVER — Render apna PORT deta hai, local pe 3000
 * ========================================================================== */
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
