import $ from 'zepto-modules';
import {ACTION, EVENT} from './constants';

const AVAILABLE_CHARS = '23456789QWERTZUPASDFGHJKLYXCVBNM';
const MOVE_THROTTLE_MS = 50;

function round4(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 10000) / 10000 : 0;
}

function randomCode(len) {
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += AVAILABLE_CHARS[Math.floor(Math.random() * AVAILABLE_CHARS.length)];
  }
  return out;
}

function getOwaRealtime() {
  if (typeof window !== 'undefined' && window.OWA && window.OWA.realtime && typeof window.OWA.realtime.session === 'function') {
    return window.OWA.realtime;
  }
  return null;
}

export default class Communication {
  constructor(emitter) {
    this.emitter = emitter;
    this.callbacks = {};
    this.latency = 100;
    this.isHost = undefined;
    this.pingNumber = 0;
    this.pingInterval = null;
    this.isOpponentConnected = false;
    this.pings = {};
    this.roundTripTimes = [];

    this.session = null;
    this.ws = null;
    this.myId = null;
    this.GAME_ID = null;
    this.lastMoveSentAt = 0;
    this.pendingMove = null;
    this.moveTimer = null;

    $(window).on('beforeunload', () => {
      this.disconnect();
    });
  }

  setCallbacks(callbacks) {
    this.callbacks = callbacks || {};
  }

  disconnect() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.moveTimer) {
      clearTimeout(this.moveTimer);
      this.moveTimer = null;
    }
    this.pendingMove = null;
    this.isOpponentConnected = false;
    this.myId = null;
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try {
        sock.onopen = null;
        sock.onmessage = null;
        sock.onerror = null;
        sock.onclose = null;
        sock.close(1000);
      } catch (e) {
        // ignore close errors
      }
    }
  }

  requestSession() {
    const rt = getOwaRealtime();
    if (!rt) {
      return Promise.reject('realtime server unavailable');
    }
    return rt.session().then(session => {
      if (!session || !session.server || !session.ticket) {
        return Promise.reject('cannot connect to server');
      }
      this.session = session;
      return session;
    });
  }

  chooseClosestServer() {
    this.disconnect();
    return this.requestSession().then(() => undefined);
  }

  openRoom() {
    this.isHost = true;
    this.GAME_ID = randomCode(4);
    this.pings = {};
    this.roundTripTimes = [];
    this.pingNumber = 0;
    const world = this.GAME_ID.toLowerCase();
    const session = this.session;
    if (!session) {
      return this.GAME_ID;
    }

    const ws = new WebSocket(session.server);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.sendRaw({
        t: 'hello',
        v: 1,
        ticket: session.ticket,
        world,
        profile: {role: 'host'},
      });
    };

    ws.onmessage = ev => {
      if (this.ws !== ws) return;
      this.handleMessage(ev.data);
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      if (!this.isOpponentConnected) {
        $('.opponent-joined').text('cannot connect to server');
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.isOpponentConnected) {
        this.isOpponentConnected = false;
        this.emitter.emit(EVENT.OPPONENT_DISCONNECTED);
      }
    };

    return this.GAME_ID;
  }

  tryConnecting(rawId) {
    this.disconnect();
    this.isHost = false;
    this.pings = {};
    this.roundTripTimes = [];
    this.pingNumber = 0;

    const id = String(rawId || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(id)) {
      return Promise.reject('no room found');
    }
    const world = id.toLowerCase();

    return this.requestSession().then(session => new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (ok) resolve(val);
        else reject(val);
      };

      const timeout = setTimeout(() => {
        this.disconnect();
        done(false, 'connection timed out');
      }, 6000);

      const ws = new WebSocket(session.server);
      this.ws = ws;
      this.GAME_ID = id;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.sendRaw({
          t: 'hello',
          v: 1,
          ticket: session.ticket,
          world,
          profile: {role: 'guest'},
        });
      };

      ws.onmessage = ev => {
        if (this.ws !== ws) return;
        if (!settled) {
          let msg;
          try {
            msg = JSON.parse(ev.data);
          } catch (e) {
            return;
          }
          if (msg.t === 'error') {
            this.disconnect();
            done(false, msg.message || 'cannot connect to server');
            return;
          }
          if (msg.t === 'welcome') {
            if (typeof msg.room === 'string' && msg.room.indexOf('~') !== -1) {
              this.disconnect();
              done(false, 'room already full');
              return;
            }
            const existing = Array.isArray(msg.players) ? msg.players : [];
            if (existing.length === 0) {
              this.disconnect();
              done(false, 'no room found');
              return;
            }
            this.myId = msg.id;
            this.isOpponentConnected = true;
            setTimeout(this.sendPings.bind(this), 1000);
            done(true);
            return;
          }
        }
        this.handleMessage(ev.data);
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        this.disconnect();
        done(false, 'cannot connect to server');
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null;
        if (!settled) {
          done(false, 'cannot connect to server');
        } else if (this.isOpponentConnected) {
          this.isOpponentConnected = false;
          this.emitter.emit(EVENT.OPPONENT_DISCONNECTED);
        }
      };
    }));
  }

  sendRaw(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(obj));
      } catch (e) {
        // ignore send errors on closing socket
      }
    }
  }

  handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }

    switch (msg.t) {
      case 'welcome':
        this.myId = msg.id;
        if (Array.isArray(msg.players) && msg.players.length > 0 && !this.isOpponentConnected) {
          this.isOpponentConnected = true;
          setTimeout(this.sendPings.bind(this), 1000);
          this.emitter.emit(EVENT.OPPONENT_CONNECTED);
        }
        break;
      case 'join':
        if (!this.isOpponentConnected) {
          this.isOpponentConnected = true;
          setTimeout(this.sendPings.bind(this), 1000);
          this.emitter.emit(EVENT.OPPONENT_CONNECTED);
        }
        break;
      case 'leave':
        if (this.isOpponentConnected) {
          this.isOpponentConnected = false;
          this.emitter.emit(EVENT.OPPONENT_DISCONNECTED);
        }
        break;
      case 'snap':
        if (Array.isArray(msg.players) && this.callbacks.receivedMove) {
          for (let i = 0; i < msg.players.length; i += 1) {
            const entry = msg.players[i];
            if (Array.isArray(entry) && entry[0] !== this.myId && entry.length >= 7) {
              this.callbacks.receivedMove({
                position: {x: entry[1], y: entry[2], z: entry[3]},
                rotation: {
                  _x: entry[4],
                  _y: entry[5],
                  _z: entry[6],
                  x: entry[4],
                  y: entry[5],
                  z: entry[6],
                },
              });
            }
          }
        }
        break;
      case 'event':
        this.handleEvent(msg.e);
        break;
      default:
        break;
    }
  }

  handleEvent(e) {
    if (!e || typeof e !== 'object') return;
    switch (e.a) {
      case ACTION.HIT:
        if (this.callbacks.receivedHit && Array.isArray(e.p) && Array.isArray(e.v)) {
          this.callbacks.receivedHit({
            point: {x: e.p[0], y: e.p[1], z: e.p[2]},
            velocity: {x: e.v[0], y: e.v[1], z: e.v[2]},
          });
        }
        break;
      case ACTION.MISS:
        if (this.callbacks.receivedMiss && Array.isArray(e.p) && Array.isArray(e.v)) {
          this.callbacks.receivedMiss({
            point: {x: e.p[0], y: e.p[1], z: e.p[2]},
            velocity: {x: e.v[0], y: e.v[1], z: e.v[2]},
            ballHasHitEnemyTable: Boolean(e.b),
            isInit: Boolean(e.i),
          });
        }
        break;
      case ACTION.PAUSE:
        if (this.isOpponentConnected) {
          this.emitter.emit(EVENT.OPPONENT_PAUSED);
        }
        break;
      case ACTION.UNPAUSE:
        if (this.isOpponentConnected) {
          this.emitter.emit(EVENT.OPPONENT_UNPAUSED);
        }
        break;
      case ACTION.REQUEST_COUNTDOWN:
        if (this.callbacks.receivedRequestCountdown) {
          this.callbacks.receivedRequestCountdown();
        }
        break;
      case ACTION.RESTART_GAME:
        if (this.callbacks.receivedRestartGame) {
          this.callbacks.receivedRestartGame();
        }
        break;
      case ACTION.PING:
        this.sendRaw({t: 'event', e: {a: ACTION.PONG, i: e.i}});
        break;
      case ACTION.PONG:
        this.receivedPong({index: e.i});
        break;
      default:
        break;
    }
  }

  sendPings() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
    }
    this.pingInterval = setInterval(() => {
      if (!this.isOpponentConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        clearInterval(this.pingInterval);
        this.pingInterval = null;
        return;
      }
      const idx = this.pingNumber;
      this.pings[idx] = Date.now();
      this.sendRaw({t: 'event', e: {a: ACTION.PING, i: idx}});
      this.pingNumber += 1;
      if (this.pingNumber >= 12) {
        clearInterval(this.pingInterval);
        this.pingInterval = null;
      }
    }, 1000);
  }

  receivedPong(data) {
    const sent = this.pings[data.index];
    if (typeof sent !== 'number') return;
    const rtt = Date.now() - sent;
    this.roundTripTimes.push(rtt);
    this.roundTripTimes.sort((a, b) => a - b);
    this.latency = this.roundTripTimes[Math.floor(this.roundTripTimes.length / 2)] / 2;
  }

  flushMove(state) {
    this.lastMoveSentAt = Date.now();
    this.sendRaw({t: 'state', s: state});
  }

  sendMove(position, rotation) {
    if (!this.isOpponentConnected || !position || !rotation) return;
    const rx = rotation._x !== undefined ? rotation._x : rotation.x;
    const ry = rotation._y !== undefined ? rotation._y : rotation.y;
    const rz = rotation._z !== undefined ? rotation._z : rotation.z;
    const state = [
      round4(position.x),
      round4(position.y),
      round4(position.z),
      round4(rx),
      round4(ry),
      round4(rz),
    ];
    const now = Date.now();
    const wait = MOVE_THROTTLE_MS - (now - this.lastMoveSentAt);
    if (wait <= 0) {
      if (this.moveTimer) {
        clearTimeout(this.moveTimer);
        this.moveTimer = null;
      }
      this.pendingMove = null;
      this.flushMove(state);
    } else {
      this.pendingMove = state;
      if (!this.moveTimer) {
        this.moveTimer = setTimeout(() => {
          this.moveTimer = null;
          if (this.pendingMove) {
            const next = this.pendingMove;
            this.pendingMove = null;
            this.flushMove(next);
          }
        }, wait);
      }
    }
  }

  sendHit(point, velocity) {
    this.sendRaw({
      t: 'event',
      e: {
        a: ACTION.HIT,
        p: [round4(point.x), round4(point.y), round4(point.z)],
        v: [round4(velocity.x), round4(velocity.y), round4(velocity.z)],
      },
    });
  }

  sendMiss(point, velocity, ballHasHitEnemyTable, isInit = false) {
    this.sendRaw({
      t: 'event',
      e: {
        a: ACTION.MISS,
        p: [round4(point.x), round4(point.y), round4(point.z)],
        v: [round4(velocity.x), round4(velocity.y), round4(velocity.z)],
        b: Boolean(ballHasHitEnemyTable),
        i: Boolean(isInit),
      },
    });
  }

  sendRestartGame() {
    this.sendRaw({t: 'event', e: {a: ACTION.RESTART_GAME}});
  }

  sendRequestCountdown() {
    this.sendRaw({t: 'event', e: {a: ACTION.REQUEST_COUNTDOWN}});
  }

  sendPause() {
    this.sendRaw({t: 'event', e: {a: ACTION.PAUSE}});
  }

  sendUnpause() {
    this.sendRaw({t: 'event', e: {a: ACTION.UNPAUSE}});
  }
}
