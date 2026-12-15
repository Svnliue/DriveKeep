function createOpsEventLog({ realtimeHub = null, maxItems = 40 } = {}) {
  const events = [];
  let seq = 0;

  function record(type, level, message, meta = {}) {
    const entry = {
      id: ++seq,
      type,
      level,
      message,
      meta,
      timestamp: new Date().toISOString(),
    };

    events.unshift(entry);
    if (events.length > maxItems) {
      events.length = maxItems;
    }

    if (realtimeHub) {
      realtimeHub.broadcast('ops:event', entry);
    }

    return entry;
  }

  function list() {
    return events.slice();
  }

  function clear() {
    events.length = 0;
  }

  return {
    record,
    list,
    clear,
  };
}

module.exports = {
  createOpsEventLog,
};
