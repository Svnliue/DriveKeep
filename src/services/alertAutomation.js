const DEFAULT_CRITICAL_BATTERY_THRESHOLD = 15;

function createAlertAutomation({
  db,
  realtimeHub = null,
  opsEventLog = null,
  criticalBatteryThreshold = DEFAULT_CRITICAL_BATTERY_THRESHOLD,
}) {
  async function evaluateLowBattery({ aracId, model, turAdi, bataryaSeviyesi }) {
    if (
      turAdi !== 'Scooter' ||
      bataryaSeviyesi === null ||
      bataryaSeviyesi === undefined ||
      Number(bataryaSeviyesi) > criticalBatteryThreshold
    ) {
      return { triggered: false };
    }

    // Idempotency: skip if an open or in-service battery ticket already exists for this vehicle
    const existing = await db.query(
      `SELECT talep_id
       FROM public.servis_talepleri
       WHERE arac_id = $1
         AND ariza_tipi = 'batarya'
         AND durum IN ('acik', 'serviste')
       LIMIT 1`,
      [aracId]
    );
    if (existing.rows && existing.rows.length > 0) {
      return { triggered: false, reason: 'ticket_already_open', talepId: Number(existing.rows[0].talep_id) };
    }

    // Assign to the dedicated mobile battery/charging team if present
    const teamRes = await db.query(
      `SELECT ekip_id, ekip_adi
       FROM public.servis_ekipleri
       WHERE aktif = TRUE
       ORDER BY CASE WHEN LOWER(ekip_adi) LIKE '%batarya%' OR LOWER(uzmanlik) LIKE '%şarj%' THEN 0 ELSE 1 END, ekip_id ASC
       LIMIT 1`
    );
    const assignedTeam = teamRes.rows && teamRes.rows[0] ? teamRes.rows[0] : null;
    const ekipId = assignedTeam ? Number(assignedTeam.ekip_id) : null;

    const aciklama = `Otomatik Kural Motoru: Batarya %${Math.round(Number(bataryaSeviyesi))} kritik seviyesine düştü (eşik: %${criticalBatteryThreshold}).`;
    const inserted = await db.query(
      `INSERT INTO public.servis_talepleri (arac_id, ekip_id, ariza_tipi, oncelik, durum, aciklama)
       VALUES ($1, $2, 'batarya', 'kritik', 'acik', $3)
       RETURNING talep_id, arac_id, ekip_id, ariza_tipi, oncelik, durum, aciklama`,
      [aracId, ekipId, aciklama]
    );

    const ticket = inserted.rows && inserted.rows[0] ? inserted.rows[0] : null;
    const talepId = ticket ? Number(ticket.talep_id) : null;

    if (opsEventLog) {
      opsEventLog.record(
        'automation:ticket_created',
        'danger',
        `Otomatik Servis Talebi #${talepId ?? '-'}: ${model} (#${aracId}) bataryası %${Math.round(Number(bataryaSeviyesi))} — ${assignedTeam ? assignedTeam.ekip_adi : 'Servis Ekibi'} atandı.`,
        { aracId: Number(aracId), talepId, bataryaSeviyesi: Number(bataryaSeviyesi) }
      );
    }

    if (realtimeHub) {
      realtimeHub.broadcast('fleet:updated', {
        action: 'auto_service_ticket',
        aracId: Number(aracId),
        talepId,
      });
    }

    return { triggered: true, talepId, ticket };
  }

  return {
    evaluateLowBattery,
  };
}

module.exports = {
  DEFAULT_CRITICAL_BATTERY_THRESHOLD,
  createAlertAutomation,
};
