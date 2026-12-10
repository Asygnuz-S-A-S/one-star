import "server-only"
import { PrismaClient } from "@prisma/client";

/*
 * Singleton de Prisma, también en producción.
 * En desarrollo evita que cada hot-reload abra un pool nuevo. En producción Next.js carga el
 * proxy, la instrumentación y la app en grafos de módulos distintos dentro del mismo proceso:
 * sin guardar la instancia en globalThis cada grafo creaba su propio PrismaClient con su propio
 * pool, y la suma agotaba las conexiones de Postgres (el admin rebotaba al login).
 * El tamaño del pool se fija con connection_limit en DATABASE_URL (ver docs/architecture.md).
 */
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["query", "error", "warn"]
        : ["error"],
  });

globalForPrisma.prisma = prisma;
