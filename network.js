/* Socket.IO adapter matching the room/presence interface used by the game. */
(() => {
  const peersByRoom = new Map();
  window.turboRooms = {
    async join(roomName, options = {}) {
      if (typeof window.io !== 'function') throw new Error('Socket.IO לא נטען');
      const socket = window.io({ transports: ['websocket', 'polling'], reconnection: true, timeout: 8000 });
      await new Promise((resolve, reject) => {
        if (socket.connected) return resolve();
        const timer = setTimeout(() => reject(new Error('החיבור לשרת נכשל')), 9000);
        socket.once('connect', () => { clearTimeout(timer); resolve(); });
        socket.once('connect_error', err => { clearTimeout(timer); reject(err); });
      }).catch(err => { socket.disconnect(); throw err; });

      const joined = await new Promise(resolve => {
        socket.emit('room:join', { room: roomName, create: !!options.create }, resolve);
      });
      if (!joined || !joined.ok) {
        socket.disconnect();
        const error = new Error(joined?.error === 'not_found' ? 'לא נמצא חדר עם הקוד הזה' : joined?.error === 'full' ? 'החדר מלא' : joined?.error === 'code_taken' ? 'הקוד כבר תפוס, נסה לפתוח חדר שוב' : 'לא ניתן להצטרף לחדר');
        error.code = joined?.error;
        throw error;
      }

      let peerList = joined.peers || [];
      let ownPresence = {};
      const listeners = new Set();
      const self = joined.peer;
      const updatePeers = payload => {
        if (payload && Array.isArray(payload.peers)) peerList = payload.peers;
        const value = { peers: api.peers() };
        for (const fn of listeners) { try { fn(value); } catch (e) { console.error(e); } }
      };
      socket.on('room:peers', updatePeers);
      const api = {
        peers() {
          return peerList.map(p => ({
            peer: p.peer,
            presence: p.peer === self ? ownPresence : (p.presence || {}),
            updatedAt: p.updatedAt || Date.now(),
            sameTab: p.peer === self
          }));
        },
        onPeers(fn, onError) {
          listeners.add(fn);
          try { fn({ peers: api.peers() }); } catch (e) { if (onError) onError(e); }
          return () => listeners.delete(fn);
        },
        async presence(value) {
          ownPresence = { ...ownPresence, ...(value && typeof value === 'object' ? value : {}) };
          return new Promise((resolve, reject) => {
            if (!socket.connected) return reject(new Error('החיבור לשרת נותק'));
            socket.emit('room:presence', ownPresence, result => result?.ok ? resolve() : reject(new Error('שליחת נתונים נכשלה')));
          });
        },
        async leave() {
          if (!socket.connected) { socket.disconnect(); return; }
          await new Promise(resolve => socket.emit('room:leave', {}, () => resolve()));
          socket.disconnect();
        }
      };
      socket.on('disconnect', () => {
        for (const fn of listeners) { try { fn({ peers: api.peers() }); } catch {} }
      });
      return api;
    }
  };
})();
