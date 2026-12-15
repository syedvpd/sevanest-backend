import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuditModule } from './common/audit/audit.module';
import { OutboxModule } from './common/outbox/outbox.module';
import { RetentionRegistryModule } from './common/retention/retention.registry';
import { AppConfigModule } from './config/config.module';
import { AppConfigService } from './config/app-config.service';
import { DatabaseModule } from './infrastructure/database/database.module';
import { CategorySeedService } from './modules/service-categories/category-seed.service';
import { ServiceCategoriesModule } from './modules/service-categories/service-categories.module';
import { SupportRepository } from './modules/support/support.repository';
import { SupportSeedService } from './modules/support/support-seed.service';
import { RbacSeedService } from './modules/users/rbac-seed.service';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    AuditModule,
    OutboxModule,
    RetentionRegistryModule,
    UsersModule,
    ServiceCategoriesModule,
  ],
  providers: [SupportRepository, SupportSeedService],
})
class SeedModule {}

/**
 * `npm run seed` (after `npm run build`). Idempotent reference data: roles, permissions, Super Admin mapping.
 * Optional development bootstrap: set BOOTSTRAP_SUPER_ADMIN_EMAIL and BOOTSTRAP_SUPER_ADMIN_PASSWORD in the environment
 * to create a development Super Admin. It is refused in production: use `npm run bootstrap:admin` there. Credentials come only from the environment and are never printed.
 */
async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(SeedModule, { logger: ['error', 'warn'] });
  try {
    const config = app.get(AppConfigService);
    const rbac = app.get(RbacSeedService);

    const summary = await rbac.ensureReferenceData();
    console.log(
      `RBAC reference data ensured: ${summary.roles} roles, ${summary.permissions} permissions, ${summary.superAdminPermissions} mapped to SUPER_ADMIN`,
    );
    if (summary.rolesGivenDefaults.length > 0) {
      console.log(`Starting permissions applied (D-71): ${summary.rolesGivenDefaults.join(', ')}`);
    }

    const createdCategories = await app.get(CategorySeedService).ensureInitialCategories();
    console.log(
      `Service categories ensured: ${createdCategories} created (existing rows untouched)`,
    );

    const createdSupportCategories = await app.get(SupportSeedService).ensureInitialCategories();
    console.log(
      `Support categories ensured: ${createdSupportCategories} created (existing rows untouched)`,
    );

    // Opt-in (Q-93): SEED_CATEGORY_ENGAGEMENTS=dry-run reports, =true applies the PRD engagement types to unconfigured categories.
    const engagementMode = process.env.SEED_CATEGORY_ENGAGEMENTS?.trim().toLowerCase();
    if (engagementMode === 'true' || engagementMode === 'dry-run') {
      const report = await app
        .get(CategorySeedService)
        .ensureRecommendedEngagements(engagementMode === 'dry-run');
      console.log(
        `Category engagements (${engagementMode === 'dry-run' ? 'DRY RUN, nothing written' : 'applied'}): ${JSON.stringify(report)}`,
      );
    }

    const email = process.env.BOOTSTRAP_SUPER_ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD;
    if (!email && !password) {
      return;
    }
    if (!email || !password) {
      throw new Error(
        'Set both BOOTSTRAP_SUPER_ADMIN_EMAIL and BOOTSTRAP_SUPER_ADMIN_PASSWORD, or neither',
      );
    }
    if (config.isProduction) {
      throw new Error(
        'The seed never creates a Super Admin in production; use `npm run bootstrap:admin` (see README)',
      );
    }
    const created = await rbac.bootstrapSuperAdmin(email, password);
    console.log(
      created ? 'Bootstrap Super Admin created' : 'A Super Admin already exists; nothing created',
    );
  } finally {
    await app.close();
  }
}

seed().catch((error: unknown) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
