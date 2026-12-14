function createRealtimeHub({ heartbeatMs = 25000 } = {}) {
  const clients = new Set();

  function addClient(res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    res.write(`event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': heartbeat\n\n');
      }
    }, heartbeatMs);
    if (typeof heartbeat.unref === 'function') {
      heartbeat.unref();
    }

    const entry = { res, heartbeat };
    clients.add(entry);

    res.on('close', () => {
      clearInterval(heartbeat);
      clients.delete(entry);
    });

    return entry;
  }

  function broadcast(eventName, payload) {
    const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const entry of clients) {
      if (!entry.res.writableEnded) {
        entry.res.write(serialized);
      }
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
  }

  return {
    addClient,
    broadcast,
    clientCount,
    closeAll,
  };
}

module.exports = {
  createRealtimeHub,
};
