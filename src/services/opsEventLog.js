const ALLOWED_LEVELS = new Set(['info', 'success', 'warning', 'danger']);

function normalizeLevel(level) {
  return ALLOWED_LEVELS.has(level) ? level : 'info';
}

function createOpsEventLog({ db = null, realtimeHub = null, maxItems = 40 } = {}) {
  const events = [];
  const pendingWrites = new Set();
  let seq = 0;

  function record(type, level, message, meta = {}) {
    const safeLevel = normalizeLevel(level);
    const timestamp = new Date().toISOString();
    const entry = {
      id: ++seq,
      type: String(type || 'system:event'),
      level: safeLevel,
      message: String(message || ''),
      meta: meta && typeof meta === 'object' ? meta : {},
      timestamp,
    };

    events.unshift(entry);
    if (events.length > maxItems) {
      events.length = maxItems;
    }

    if (realtimeHub) {
      realtimeHub.broadcast('ops:event', entry, { roles: ['admin'] });
    }

    if (db && typeof db.query === 'function') {
      const writePromise = db
        .query(
          `INSERT INTO public.operasyon_loglari (olay_tipi, seviye, mesaj, meta, olusturma_zamani)
           VALUES ($1, $2, $3, $4::jsonb, $5)`,
          [entry.type, entry.level, entry.message, JSON.stringify(entry.meta), timestamp]
        )
        .catch(() => {
          // Non-blocking audit persistence: never break primary business request
        })
        .finally(() => {
          pendingWrites.delete(writePromise);
        });
      pendingWrites.add(writePromise);
    }

    return entry;
  }

  async function hydrate(limit = maxItems) {
    if (!db || typeof db.query !== 'function') return [];
    try {
      const { rows } = await db.query(
        `SELECT log_id, olay_tipi, seviye, mesaj, meta, olusturma_zamani
         FROM public.operasyon_loglari
         ORDER BY olusturma_zamani DESC
         LIMIT $1`,
        [limit]
      );
      if (!Array.isArray(rows) || rows.length === 0) return [];

      events.length = 0;
      for (const row of rows) {
        const numericId = Number(row.log_id) || ++seq;
        if (numericId > seq) seq = numericId;
        events.push({
          id: numericId,
          type: row.olay_tipi,
          level: normalizeLevel(row.seviye),
          message: row.mesaj,
          meta: row.meta || {},
          timestamp:
            row.olusturma_zamani instanceof Date
              ? row.olusturma_zamani.toISOString()
              : String(row.olusturma_zamani),
        });
      }
      return events.slice();
    } catch {
      return [];
    }
  }

  async function listPersistent({ limit = 50, level = null } = {}) {
    if (!db || typeof db.query !== 'function') {
      return level ? events.filter((e) => e.level === level).slice(0, limit) : events.slice(0, limit);
    }

    try {
      const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
      const filterLevel = level && ALLOWED_LEVELS.has(level) ? level : null;
      const sql = filterLevel
        ? `SELECT log_id, olay_tipi, seviye, mesaj, meta, olusturma_zamani
           FROM public.operasyon_loglari
           WHERE seviye = $1
           ORDER BY olusturma_zamani DESC
           LIMIT $2`
        : `SELECT log_id, olay_tipi, seviye, mesaj, meta, olusturma_zamani
           FROM public.operasyon_loglari
           ORDER BY olusturma_zamani DESC
           LIMIT $1`;
      const params = filterLevel ? [filterLevel, safeLimit] : [safeLimit];
      const { rows } = await db.query(sql, params);
      if (rows.length > 0) {
        return rows.map((row) => ({
          id: Number(row.log_id),
          type: row.olay_tipi,
          level: normalizeLevel(row.seviye),
          message: row.mesaj,
          meta: row.meta || {},
          timestamp:
            row.olusturma_zamani instanceof Date
              ? row.olusturma_zamani.toISOString()
              : String(row.olusturma_zamani),
        }));
      }
    } catch {
      // Fall back to in-memory cache if table is unavailable
    }

    return level ? events.filter((e) => e.level === level).slice(0, limit) : events.slice(0, limit);
  }

  async function flush() {
    while (pendingWrites.size > 0) {
      await Promise.allSettled(Array.from(pendingWrites));
    }
  }

  function list() {
    return events.slice();
  }

  function clear() {
    events.length = 0;
  }

  return {
    record,
    hydrate,
    flush,
    list,
    listPersistent,
    clear,
  };
}

module.exports = {
  createOpsEventLog,
};
