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
    lanOk: false, roomOk: false, p2pOk: false, p2pUp: false, p2pErr: '', conns: new Map(), nextGuest: 1,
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

    start(kind, rc, joining) {
      this.kind = kind; this.active = true;
      if (kind === 'room') { this.peers = this.roomPeers; this.myId = this.myIdRoom; }
      else { this.peers = new Map(); }
      if (kind === 'p2p') { this.p2pCode = rc; this.p2pJoin = !!joining; this.p2pLinked = false; this.p2pErr = ''; this.p2pOld = 0; this.openP2P(); }
    },

    /* ---- p2p: first player in claims the room id and hosts, the second connects to it ---- */
    openP2P() {
      if (this.kind !== 'p2p' || !this.active) return;
      this.closeP2P(); this.p2pUp = false;
      const id = 'panelka-v2-' + this.p2pCode, gen = this.p2pGen = (this.p2pGen || 0) + 1, live = () => this.kind === 'p2p' && this.p2pGen === gen;
      const q = new URLSearchParams(location.search).get('broker');           // only for local testing
      const opts = q ? { host: q.split(':')[0], port: +q.split(':')[1], path: '/', secure: false, debug: 0 } : { debug: 0, config: { iceServers: [
        { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] },
        { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' }], sdpSemantics: 'unified-plan' } };
      const retry = (ms) => { clearTimeout(this.p2pTimer); this.p2pTimer = setTimeout(() => { if (live()) this.openP2P(); }, ms); };
      // Pages loaded before the join fix use the old room ids and can never meet this one. Knock on the old id for
      // the same code: an answer means somebody is sitting in the old page with this code.
      const oldId = 'panelka-v1-' + this.p2pCode, isOld = e => e && e.type === 'peer-unavailable' && String(e.message || '').indexOf(oldId) >= 0;
      const probeOld = (peer) => {
        if (!live() || this.peer !== peer || !peer.open) return;
        try { const c = peer.connect(oldId, { reliable: false, serialization: 'json' }); c.on('open', () => { if (live()) { this.p2pOld = performance.now(); } setTimeout(() => { try { c.close(); } catch (e) {} }, 200); }); c.on('error', () => {}); setTimeout(() => { try { c.close(); } catch (e) {} }, 9000); } catch (e) {}
      };
      // guest side: one link to the host, who relays everyone else's state
      const bindGuest = (conn) => {
        this.conn = conn; let opened = false, hello = false;
        // a link that never opens means something on the network is blocking a direct connection
        const slow = setTimeout(() => { if (live() && this.conn === conn && !opened) { this.p2pErr = 'blocked'; try { conn.close(); } catch (e) {} retry(600); } }, 12000);
        conn.on('open', () => { opened = true; if (live()) this.p2pErr = ''; });
        conn.on('data', d => {
          if (!live() || !d || typeof d !== 'object') return;
          if (d.hello != null) { hello = true; this.p2pLinked = true; this.myId = String(d.hello); this.p2pErr = ''; }
          else if (d.full) { hello = true; this.p2pErr = 'room-full'; }
          else if (d.bye != null) this.peers.delete(String(d.bye));
          else if (d.id != null && d.s && typeof d.s === 'object') this.peers.set(String(d.id), { s: d.s, t: performance.now() });
        });
        conn.on('close', () => {
          clearTimeout(slow); if (!live()) return; this.peers.clear(); if (this.conn === conn) this.conn = null;
          if (opened && !hello) this.p2pErr = 'old-host';
          if (this.p2pErr !== 'room-full') retry(1200);
        });
        conn.on('error', () => {});
      };
      const asGuest = () => {
        const guest = new Peer(opts); this.peer = guest;
        guest.on('open', () => { if (!live() || this.peer !== guest) return; this.myId = null; this.p2pUp = true; bindGuest(guest.connect(id, { reliable: false, serialization: 'json' })); if (!this.p2pLinked) probeOld(guest); this.changed(); });
        guest.on('disconnected', () => { if (live() && this.peer === guest) { this.p2pUp = false; try { guest.reconnect(); } catch (er) { retry(1500); } } });
        guest.on('error', e2 => { if (!live() || this.peer !== guest || isOld(e2)) return; this.p2pErr = e2.type === 'peer-unavailable' ? 'no-room' : (e2.type || 'error'); retry(e2.type === 'peer-unavailable' ? 1500 : 2500); });
      };
      // someone who typed a code only ever joins; they may take over as host later if the host drops mid match
      if (this.p2pJoin && !this.p2pLinked) { try { asGuest(); } catch (e) { this.p2pErr = 'unsupported'; } return; }
      let host;
      try { host = new Peer(id, opts); } catch (e) { this.p2pErr = 'unsupported'; return; }
      this.peer = host;
      host.on('open', () => { if (!live()) return; this.myId = '1'; this.p2pUp = true; this.p2pLinked = true; this.changed(); probeOld(host); });
      clearInterval(this.p2pProbe); this.p2pProbe = setInterval(() => { if (!live()) { clearInterval(this.p2pProbe); return; } if (this.peer === host && this.conns.size < 3) probeOld(host); }, 9000);
      // host side: up to three guests, each given the next id; every state is forwarded to the other guests
      host.on('connection', c => {
        if (!live()) return;
        if (this.conns.size >= 3) { c.on('open', () => { try { c.send({ full: 1 }); } catch (e) {} setTimeout(() => { try { c.close(); } catch (e) {} }, 300); }); return; }
        const id2 = String(this.nextGuest = (this.nextGuest || 1) + 1); this.conns.set(id2, c);
        c.on('open', () => { try { c.send({ hello: id2 }); } catch (e) {} });
        c.on('data', d => {
          if (!live() || !d || typeof d !== 'object') return;
          this.peers.set(id2, { s: d, t: performance.now() });
          for (const [oid, oc] of this.conns) if (oid !== id2 && oc.open) { try { oc.send({ id: id2, s: d }); } catch (e) {} }
        });
        c.on('close', () => {
          if (!live() || this.conns.get(id2) !== c) return; this.conns.delete(id2); this.peers.delete(id2);
          for (const oc of this.conns.values()) if (oc.open) { try { oc.send({ bye: id2 }); } catch (e) {} }
        });
        c.on('error', () => {});
      });
      host.on('disconnected', () => { if (live() && this.peer === host) { this.p2pUp = false; try { host.reconnect(); } catch (e) { retry(1500); } } });
      host.on('error', e => {
        if (!live() || this.peer !== host || isOld(e)) return;
        if (e.type !== 'unavailable-id') { this.p2pErr = e.type || 'error'; if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || e.type === 'socket-closed') retry(2500); return; }
        // the code is taken, so someone is hosting: join them
        try { asGuest(); host.destroy(); } catch (er) {}
      });
    },
    closeP2P() {
      clearTimeout(this.p2pTimer); clearInterval(this.p2pProbe);
      try { if (this.conn) this.conn.close(); } catch (e) {}
      for (const c of this.conns.values()) { try { c.close(); } catch (e) {} }
      try { if (this.peer) this.peer.destroy(); } catch (e) {}
      this.conn = null; this.peer = null; this.conns.clear(); this.nextGuest = 1;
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
      } else if (this.kind === 'p2p') {
        if (this.conn && this.conn.open) { try { this.conn.send(s); } catch (e) {} }                                   // guest to host
        for (const c of this.conns.values()) if (c.open) { try { c.send({ id: '1', s }); } catch (e) {} }               // host to every guest
      }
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
