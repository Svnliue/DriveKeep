function createRealtimeHub({
  heartbeatMs = 25000,
  maxClients = 200,
  maxClientsPerIp = 10,
} = {}) {
  const clients = new Set();
  const countsByIp = new Map();

  function canAccept(clientKey = 'unknown') {
    if (clients.size >= maxClients) {
      return { ok: false, reason: 'Sunucu anlık SSE bağlantı kapasitesine ulaştı.' };
    }
    const key = String(clientKey || 'unknown');
    const ipCount = countsByIp.get(key) || 0;
    if (ipCount >= maxClientsPerIp) {
      return { ok: false, reason: 'Aynı istemciden çok fazla canlı akış bağlantısı açıldı.' };
    }
    return { ok: true };
  }

  function addClient(res, clientKey = 'unknown', { role = 'guest', userId = null } = {}) {
    const key = String(clientKey || 'unknown');
    const check = canAccept(key);
    if (!check.ok) {
      if (!res.headersSent) {
        res.status(429).json({ message: check.reason });
      }
      return null;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    res.write(
      `event: connected\ndata: ${JSON.stringify({ role, timestamp: new Date().toISOString() })}\n\n`
    );

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': heartbeat\n\n');
      }
    }, heartbeatMs);
    if (typeof heartbeat.unref === 'function') {
      heartbeat.unref();
    }

    const entry = { res, heartbeat, clientKey: key, role, userId };
    clients.add(entry);
    countsByIp.set(key, (countsByIp.get(key) || 0) + 1);

    res.on('close', () => {
      clearInterval(heartbeat);
      if (clients.delete(entry)) {
        const nextCount = (countsByIp.get(key) || 1) - 1;
        if (nextCount <= 0) {
          countsByIp.delete(key);
        } else {
          countsByIp.set(key, nextCount);
        }
      }
    });

    return entry;
  }

  function broadcast(eventName, payload, options = {}) {
    const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    const allowedRoles = Array.isArray(options.roles) ? options.roles : null;
    const targetUserId =
      options.userId !== undefined && options.userId !== null ? Number(options.userId) : null;
    const includeAdmins = options.includeAdmins !== false;

    for (const entry of clients) {
      if (entry.res.writableEnded) continue;
      if (allowedRoles && !allowedRoles.includes(entry.role)) continue;
      if (targetUserId !== null) {
        const isOwner = entry.userId !== null && Number(entry.userId) === targetUserId;
        const isAdmin = includeAdmins && entry.role === 'admin';
        if (!isOwner && !isAdmin) continue;
      }
      entry.res.write(serialized);
    }
  }

  function clientCount() {
    return clients.size;
  }

  function closeAll() {
    for (const entry of clients) {
      clearInterval(entry.heartbeat);
      if (!entry.res.writableEnded) {
        entry.res.end();
      }
    }
    clients.clear();
    countsByIp.clear();
  }

  return {
    canAccept,
    addClient,
    broadcast,
    clientCount,
    closeAll,
  };
}

module.exports = {
  createRealtimeHub,
};
