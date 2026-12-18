import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, app: 'LiveOn', connector: 'v2' });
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
    console.log('[LiveOn] Conectando em @' + username + '...');

    tiktok = new TikTokLiveConnection(username, {
      processInitialData: false,
      enableExtendedGiftInfo: true
    });

    try {
      const state = await tiktok.connect();
      console.log('[LiveOn] Conectado em @' + username + ' roomId=' + (state?.roomId || 'ok'));
      socket.emit('live_connected', {
        username,
        roomId: state?.roomId || null
      });
    } catch (err) {
      const msg = String(err?.message || err || '');
      console.error('[LiveOn] Falha em @' + username + ':', msg);
      cleanup();

      const lower = msg.toLowerCase();
      if (lower.includes('offline') || lower.includes("isn't online") || lower.includes('not live')) {
        socket.emit('live_offline', {
          username,
          message: '@' + username + ' não está fazendo live agora.'
        });
      } else {
        socket.emit('live_error', {
          message: 'Erro ao conectar no TikTok: ' + msg.slice(0, 140)
        });
      }
      return;
    }

    tiktok.on(WebcastEvent.CHAT, (data) => {
      socket.emit('live_chat', {
        user: data.user?.uniqueId || data.uniqueId || data.user?.nickname || data.nickname || 'usuario',
        text: data.comment || ''
      });
    });

    tiktok.on(WebcastEvent.GIFT, (data) => {
      const giftType = data.giftDetails?.giftType ?? data.giftType;
      if (giftType === 1 && !data.repeatEnd) return;
      socket.emit('live_gift', {
        user: data.user?.uniqueId || data.uniqueId || data.user?.nickname || data.nickname || 'usuario',
        giftName: data.giftDetails?.giftName || data.giftName || ('Presente #' + (data.giftId || '')),
        qty: data.repeatCount || 1
      });
    });

    tiktok.on(WebcastEvent.LIKE, (data) => {
      socket.emit('live_like', {
        totalLikes: data.totalLikeCount || 0
      });
    });

    tiktok.on(WebcastEvent.ROOM_USER, (data) => {
      socket.emit('live_viewers', {
        viewers: data.viewerCount || 0
      });
    });

    tiktok.on(WebcastEvent.STREAM_END, () => {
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
  console.log('LiveOn v2 rodando na porta ' + PORT);
});

