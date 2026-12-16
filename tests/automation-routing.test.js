const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  AMASYA_ROAD_NODES,
  advanceAlongRoad,
  findNearestNodeId,
} = require('../src/services/amasyaRoadGraph');
const { createAlertAutomation } = require('../src/services/alertAutomation');
const { createOpsEventLog } = require('../src/services/opsEventLog');

describe('Amasya Street Graph Routing', () => {
  it('snaps to nearest Amasya boulevard and advances smoothly along road edges', () => {
    const startNode = AMASYA_ROAD_NODES.ataturk_merkez;
    assert.equal(findNearestNodeId(startNode.lat, startNode.lon), 'ataturk_merkez');

    const step1 = advanceAlongRoad({
      lat: startNode.lat,
      lon: startNode.lon,
      stepDegrees: 0.0004,
      randomFn: () => 0.1,
    });
    assert.ok(step1.routeState.targetNodeId);
    assert.notEqual(step1.lat, startNode.lat);

    const step2 = advanceAlongRoad({
      lat: step1.lat,
      lon: step1.lon,
      stepDegrees: 0.0004,
      routeState: step1.routeState,
      randomFn: () => 0.1,
    });
    // Continues smoothly toward the same street target
    assert.ok(step2.lat !== step1.lat || step2.lon !== step1.lon);
  });
});

describe('Low-Battery Auto-Maintenance Rule Engine', () => {
  it('auto-creates a critical battery service ticket at <= 15% and prevents duplicates', async () => {
    const openTickets = [];
    const broadcasts = [];
    const hub = {
      broadcast(event, data) {
        broadcasts.push({ event, data });
      },
    };
    const opsEventLog = createOpsEventLog({ realtimeHub: hub });

    const mockDb = {
      async query(sql, params) {
        if (sql.includes('SELECT talep_id') && sql.includes('FROM public.servis_talepleri')) {
          return { rows: openTickets.filter((t) => t.arac_id === params[0]) };
        }
        if (sql.includes('FROM public.servis_ekipleri')) {
          return { rows: [{ ekip_id: 2, ekip_adi: 'Hızlı Batarya & Şarj Ekibi' }] };
        }
        if (sql.includes('INSERT INTO public.servis_talepleri')) {
          const created = {
            talep_id: openTickets.length + 1,
            arac_id: params[0],
            ekip_id: params[1],
            ariza_tipi: 'batarya',
            oncelik: 'kritik',
            durum: 'acik',
            aciklama: params[2],
          };
          openTickets.push(created);
          return { rows: [created] };
        }
        return { rows: [] };
      },
    };

    const automation = createAlertAutomation({ db: mockDb, realtimeHub: hub, opsEventLog });

    // Above threshold -> no ticket
    const healthy = await automation.evaluateLowBattery({
      aracId: 3,
      model: 'Xiaomi Pro',
      turAdi: 'Scooter',
      bataryaSeviyesi: 45,
    });
    assert.equal(healthy.triggered, false);

    // At 14% -> creates critical battery ticket assigned to team #2
    const first = await automation.evaluateLowBattery({
      aracId: 3,
      model: 'Xiaomi Pro',
      turAdi: 'Scooter',
      bataryaSeviyesi: 14,
    });
    assert.equal(first.triggered, true);
    assert.equal(first.talepId, 1);
    assert.equal(openTickets[0].ekip_id, 2);
    assert.equal(opsEventLog.list()[0].type, 'automation:ticket_created');
    assert.ok(broadcasts.some((b) => b.event === 'fleet:updated'));

    // Second evaluation at 13% -> idempotent, does NOT duplicate ticket
    const second = await automation.evaluateLowBattery({
      aracId: 3,
      model: 'Xiaomi Pro',
      turAdi: 'Scooter',
      bataryaSeviyesi: 13,
    });
    assert.equal(second.triggered, false);
    assert.equal(second.reason, 'ticket_already_open');
    assert.equal(openTickets.length, 1);
  });
});
