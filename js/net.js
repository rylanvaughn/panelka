'use strict';
/* Two transports behind one interface. Both just share each player's latest state snapshot:
   - 'lan': WebSocket relay served by server.js on the local network
   - 'room': the page's live room when it is opened as a Claude artifact
   - 'p2p': a direct WebRTC link between two browsers, matched by room code through the public PeerJS broker.
     This is what the hosted web version uses, so nobody needs an account.
   Everything received from a peer is untrusted and validated by the game before use. */
const Net = (() => {
  const N = {
    kind: null,          // 'lan' | 'room' | null
    lanOk: false, roomOk: false, p2pOk: false, p2pUp: false, p2pErr: '',
    myId: null,
    peers: new Map(),    // id -> { s, t }
    onChange: null,      // called when availability changes
    ws: null, room: null, active: false,

    init() {
      // direct browser to browser play: available on the hosted web version, not inside the Claude artifact frame
      this.p2pOk = typeof Peer !== 'undefined' && typeof RTCPeerConnection !== 'undefined' && !(window.claude && window.claude.use) && /^https?:$/.test(location.protocol);
      // LAN: only when the page came from the local game server
      if (location.protocol === 'http:') this.connectWS();
      // Room: resolves later, or to null when this view cannot connect
      if (window.claude && typeof window.claude.use === 'function') {
        window.claude.use('room').then(room => {
          if (!room) return;
          this.room = room; this.roomOk = true;
          try {
            room.onPeers(ch => this.fromRoom(ch.peers), () => { this.roomOk = false; this.changed(); });
          } catch (e) { this.roomOk = false; }
          this.changed();
        }).catch(() => {});
      }
    },
    changed() { if (this.onChange) this.onChange(); },

    connectWS() {
      let ws;
      try { ws = new WebSocket('ws://' + location.host + '/ws'); } catch (e) { return; }
      this.ws = ws;
      ws.onopen = () => { this.lanOk = true; this.changed(); };
      ws.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || typeof m !== 'object') return;
        if (m.t === 'hello') this.myId = String(m.id);
        else if (m.t === 's' && m.s && typeof m.s === 'object') { if (this.kind === 'lan') this.peers.set(String(m.id), { s: m.s, t: performance.now() }); }
        else if (m.t === 'bye') this.peers.delete(String(m.id));
      };
      ws.onclose = () => {
        const was = this.lanOk; this.lanOk = false; this.ws = null;
        if (this.kind === 'lan') this.peers.clear();
        this.changed();
        if (was) setTimeout(() => this.connectWS(), 1500);
      };
      ws.onerror = () => {};
    },

    fromRoom(list) {
      const seen = new Set();
      for (const p of list) {
        if (p.sameTab) { this.myIdRoom = p.peer; continue; }
        if (p.kind !== 'viewer') continue;
        const s = p.presence && p.presence.s;
        if (!s || typeof s !== 'object') continue;
        seen.add(p.peer);
        const old = this.roomPeers.get(p.peer);
        if (!old || old.s !== s) this.roomPeers.set(p.peer, { s, t: performance.now() });
      }
      for (const id of this.roomPeers.keys()) if (!seen.has(id)) this.roomPeers.delete(id);
    },
    roomPeers: new Map(), myIdRoom: null,

    start(kind, rc) {
      this.kind = kind; this.active = true;
      if (kind === 'room') { this.peers = this.roomPeers; this.myId = this.myIdRoom; }
      else { this.peers = new Map(); }
      if (kind === 'p2p') { this.p2pCode = rc; this.openP2P(); }
    },

    /* ---- p2p: first player in claims the room id and hosts, the second connects to it ---- */
    openP2P() {
      if (this.kind !== 'p2p' || !this.active) return;
      this.closeP2P(); this.p2pUp = false; this.p2pErr = '';
      const id = 'panelka-v1-' + this.p2pCode, gen = this.p2pGen = (this.p2pGen || 0) + 1, live = () => this.kind === 'p2p' && this.p2pGen === gen;
      const q = new URLSearchParams(location.search).get('broker');           // only for local testing
      const opts = q ? { host: q.split(':')[0], port: +q.split(':')[1], path: '/', secure: false, debug: 0 } : { debug: 0 };
      const retry = (ms) => { clearTimeout(this.p2pTimer); this.p2pTimer = setTimeout(() => { if (live()) this.openP2P(); }, ms); };
      const bind = (conn, other, asGuest) => {
        this.conn = conn;
        conn.on('open', () => { if (live()) this.p2pErr = ''; });
        conn.on('data', d => { if (live() && d && typeof d === 'object') this.peers.set(other, { s: d, t: performance.now() }); });
        conn.on('close', () => { if (!live()) return; this.peers.delete(other); if (this.conn === conn) this.conn = null; if (asGuest) retry(800); });
        conn.on('error', () => {});
      };
      let host;
      try { host = new Peer(id, opts); } catch (e) { this.p2pErr = 'unsupported'; return; }
      this.peer = host;
      host.on('open', () => { if (!live()) return; this.myId = '1'; this.p2pUp = true; this.changed(); });
      host.on('connection', c => { if (!live()) return; if (this.conn && this.conn.open) { try { c.close(); } catch (e) {} return; } bind(c, '2', false); });
      host.on('disconnected', () => { if (live() && this.peer === host) { this.p2pUp = false; try { host.reconnect(); } catch (e) { retry(1500); } } });
      host.on('error', e => {
        if (!live() || this.peer !== host) return;
        if (e.type !== 'unavailable-id') { this.p2pErr = e.type || 'error'; if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || e.type === 'socket-closed') retry(2500); return; }
        // the code is taken, so someone is hosting: join them
        const guest = new Peer(opts); this.peer = guest;
        try { host.destroy(); } catch (er) {}
        guest.on('open', () => { if (!live()) return; this.myId = '2'; this.p2pUp = true; bind(guest.connect(id, { reliable: false, serialization: 'json' }), '1', true); this.changed(); });
        guest.on('disconnected', () => { if (live() && this.peer === guest) { this.p2pUp = false; try { guest.reconnect(); } catch (er) { retry(1500); } } });
        guest.on('error', e2 => { if (!live() || this.peer !== guest) return; this.p2pErr = e2.type || 'error'; retry(e2.type === 'peer-unavailable' ? 1200 : 2500); });
      });
    },
    closeP2P() {
      clearTimeout(this.p2pTimer);
      try { if (this.conn) this.conn.close(); } catch (e) {}
      try { if (this.peer) this.peer.destroy(); } catch (e) {}
      this.conn = null; this.peer = null;
    },
    stop() {
      if (this.kind === 'room' && this.room) { try { this.room.presence({ s: null }).catch(() => {}); } catch (e) {} }
      if (this.kind === 'lan' && this.ws && this.ws.readyState === 1) { try { this.ws.send(JSON.stringify({ in: 0 })); } catch (e) {} }
      if (this.kind === 'p2p') { this.p2pGen = (this.p2pGen || 0) + 1; this.closeP2P(); this.p2pUp = false; }
      this.kind = null; this.active = false;
    },
    send(s) {
      if (!this.active) return;
      if (this.kind === 'room') {
        this.myId = this.myIdRoom;
        if (this.room) { try { this.room.presence({ s }).catch(() => {}); } catch (e) {} }
      } else if (this.kind === 'p2p') { if (this.conn && this.conn.open) { try { this.conn.send(s); } catch (e) {} } }
      else if (this.ws && this.ws.readyState === 1) { try { this.ws.send(JSON.stringify(s)); } catch (e) {} }
    },
    connected() {
      if (this.kind === 'room') { try { return !!(this.room && this.room.connected()); } catch (e) { return false; } }
      if (this.kind === 'p2p') return !!this.p2pUp;
      return this.kind === 'lan' && this.lanOk;
    }
  };
  return N;
})();
