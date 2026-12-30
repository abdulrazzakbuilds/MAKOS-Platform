import { PrismaClient } from '@prisma/client'

// Singleton across every Turbopack route chunk (globalThis cache) — see
// Next.js dev guidance. Connection resilience note: after external schema
// operations (`prisma db push` swaps the SQLite file), stale pooled handles
// can transiently report missing tables; a dev-server restart purges them.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // 'query' flooding is disabled: it buried real errors in dev.log.
    log: ['warn', 'error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db