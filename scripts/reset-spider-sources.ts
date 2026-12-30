/** One-shot: clear the seeded spider sources; boot reseeds with the neutral set. */
import { PrismaClient } from '@prisma/client';
const db = new PrismaClient();
async function main() {
  const before = await db.spiderSource.count();
  await db.spiderSource.deleteMany({});
  console.log(`deleted ${before} spider sources — boot reseeds with the neutral set`);
}
main().finally(() => db.$disconnect());
