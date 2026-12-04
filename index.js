/**
 * ============================================================================
 *  Saap Sidi Fun Zone — online server (EK hi file wala version)
 * ============================================================================
 *
 *  Is file ke hisse (upar se neeche):
 *    1. SETUP          — express + socket.io + PORT
 *    2. EVENT NAMES    — saare socket events ke naam
 *    3. BOARDS         — Snake Run ke 5 boards (app ke SnakeRunBoards.kt ki copy)
 *    4. GAME LOGIC     — SnakeRunGame class (app ke SnakeRunEngine.kt jaisa)
 *    5. ROOMS          — rooms memory me rakhna
 *    6. HELPERS        — room list / player list bhejna
 *    7. SOCKET EVENTS  — create / join / start / roll / leave / disconnect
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
 * 1. SETUP
 * ========================================================================== */
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
});

// Browser me server URL kholo to ye dikhega — server zinda hai ya nahi check karne ke liye
app.get("/", (req, res) => res.send("Saap Sidi server is running 🐍"));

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

  /* ---------- CREATE ROOM ---------- */
  socket.on(E.CREATE_ROOM, (raw) => {
    const data = readPayload(raw);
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
 * 8. START SERVER — Render apna PORT deta hai, local pe 3000
 * ========================================================================== */
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
