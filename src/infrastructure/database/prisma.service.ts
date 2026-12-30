import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppConfigService } from '../../config/app-config.service';
import { recordQuery } from '../../common/request-context/request-context';
import { PrismaClient } from '../../generated/prisma/client';

function isSupabaseSessionPooler(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.endsWith('.pooler.supabase.com') &&
      (parsed.port === '' || parsed.port === '5432')
    );
  } catch {
    return false;
  }
}

/**
 * Single Prisma client for the process (PostgreSQL is the source of truth). Only repositories should inject this;
 * controllers and services go through their module's repository.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private healthPool?: Pool;
  private readonly healthUrl: string;
  private readonly sessionPooler: boolean;

  constructor(config: AppConfigService) {
    const sessionPooler = isSupabaseSessionPooler(config.databaseUrl);
    const poolMax = sessionPooler ? Math.min(config.databasePoolMax, 3) : config.databasePoolMax;
    super({
      adapter: new PrismaPg({
        connectionString: config.databaseUrl,
        max: poolMax,
        query_timeout: config.databaseQueryTimeoutMs,
      }),
      ...(config.requestTimingLog
        ? { log: [{ emit: 'event' as const, level: 'query' as const }] }
        : {}),
    });
    this.healthUrl = config.databaseUrl;
    this.sessionPooler = sessionPooler;
    if (sessionPooler && config.databasePoolMax > 3) {
      this.logger.warn(
        `Supabase session pooler (:5432) detected; capping Prisma pool from ${config.databasePoolMax} to ${poolMax} per process (use :6543 transaction pooler for higher concurrency)`,
      );
    }
    if (config.requestTimingLog) {
      // Only the duration is read: the statement text and its parameters are deliberately never touched.
      (this as unknown as { $on(event: 'query', cb: (e: { duration: number }) => void): void }).$on(
        'query',
        (e) => recordQuery(e.duration),
      );
    }
  }

  async onModuleInit(): Promise<void> {
    // Fail fast at boot if the database is unreachable; runtime outages surface through /health/ready.
    await this.$connect();
    this.logger.log('PostgreSQL connection established');
  }

  /**
   * Readiness check on its own single connection when pool headroom allows, or on the shared pool under Supabase session mode
   * (where every extra idle pool connection counts against the 15-client session limit).
   */
  async ping(timeoutMs = 2000): Promise<void> {
    if (this.sessionPooler) {
      await this.$queryRaw`SELECT 1`;
      return;
    }
    if (!this.healthPool) {
      this.healthPool = new Pool({
        connectionString: this.healthUrl,
        max: 1,
        connectionTimeoutMillis: timeoutMs,
        query_timeout: timeoutMs,
      });
      // An idle probe connection dropped by the server must not crash the process; the next ping reconnects.
      this.healthPool.on('error', () => undefined);
    }
    await this.healthPool.query('SELECT 1');
  }

  async onModuleDestroy(): Promise<void> {
    await this.healthPool?.end().catch(() => undefined);
    await this.$disconnect();
  }
}
