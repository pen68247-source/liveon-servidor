const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { WebcastPushConnection } = require('tiktok-live-connector');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, app: 'LiveOn' });
});

io.on('connection', (socket) => {
  let tiktok = null;

  function cleanup() {
    if (tiktok) {
      try { tiktok.disconnect(); } catch (_) {}
      tiktok = null;
    }
  }

  socket.on('connect_live', async (rawUsername) => {
    cleanup();
    const username = String(rawUsername || '').trim().replace(/^@+/, '').replace(/\s+/g, '');
    if (!username) {
      socket.emit('live_error', { message: 'Digite um arroba válido.' });
      return;
    }

    socket.emit('live_checking', { username });
    tiktok = new WebcastPushConnection(username, {
      enableExtendedGiftInfo: true
    });

    try {
      const state = await tiktok.connect();
      socket.emit('live_connected', {
        username,
        roomId: state && state.roomId ? state.roomId : null
      });
    } catch (_err) {
      cleanup();
      socket.emit('live_offline', {
        username,
        message: '@' + username + ' não está fazendo live agora.'
      });
      return;
    }

    tiktok.on('chat', (data) => {
      socket.emit('live_chat', {
        user: data.uniqueId || data.nickname || 'usuario',
        text: data.comment || ''
      });
    });

    tiktok.on('gift', (data) => {
      if (data.giftType === 1 && !data.repeatEnd) return;
      socket.emit('live_gift', {
        user: data.uniqueId || data.nickname || 'usuario',
        giftName: data.giftName || ('Presente #' + (data.giftId || '')),
        qty: data.repeatCount || 1
      });
    });

    tiktok.on('like', (data) => {
      socket.emit('live_like', {
        totalLikes: data.totalLikeCount || 0
      });
    });

    tiktok.on('roomUser', (data) => {
      socket.emit('live_viewers', {
        viewers: data.viewerCount || 0
      });
    });

    tiktok.on('streamEnd', () => {
      socket.emit('live_ended', { username });
      cleanup();
    });

    tiktok.on('disconnected', () => {
      socket.emit('live_ended', { username });
    });
  });

  socket.on('disconnect_live', cleanup);
  socket.on('disconnect', cleanup);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('LiveOn rodando na porta ' + PORT);
});
