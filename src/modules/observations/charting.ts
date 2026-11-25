import { eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { chartingProfiles } from '../../db/schema.js';
import { DRY_BIP, type Bip } from '../../domain/billings.js';

export async function getBip(userId: string): Promise<Bip> {
  const [row] = await db.select().from(chartingProfiles).where(eq(chartingProfiles.userId, userId));
  return row ? { sensation: row.bipSensation, mucus: row.bipMucus } : DRY_BIP;
}

export async function getBips(userIds: string[]): Promise<Map<string, Bip>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.select().from(chartingProfiles).where(inArray(chartingProfiles.userId, userIds));
  return new Map(rows.map((r) => [r.userId, { sensation: r.bipSensation, mucus: r.bipMucus }]));
}

export async function setBip(userId: string, bip: Bip): Promise<Bip> {
  const values = { bipSensation: bip.sensation, bipMucus: bip.mucus };
  await db.insert(chartingProfiles).values({ userId, ...values }).onConflictDoUpdate({ target: chartingProfiles.userId, set: values });
  return bip;
}
