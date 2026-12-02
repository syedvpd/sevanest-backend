import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../../common/errors/domain.exception';
import type { AuditService } from '../../common/audit/audit.service';
import type { AppConfigService } from '../../config/app-config.service';
import type { MalwareScanner } from '../../integrations/malware/malware-scanner';
import type { PublicMediaStorage } from '../../integrations/storage/public-media.storage';
import type { StorageProvider } from '../../integrations/storage/storage-provider.interface';
import type { WorkersService } from '../workers/workers.service';
import type { WorkerPhotoRepository } from './worker-photo.repository';
import { PhotoErrorCode, WorkerPhotoService } from './worker-photo.service';

describe('Admin Worker Photo (GET /admin/workers/:workerId/photo)', () => {
  const WORKER_ID = '11111111-1111-4111-8111-111111111111';
  const PHOTO_ID = '22222222-2222-4222-8222-222222222222';

  let service: WorkerPhotoService;
  let mockRepo: jest.Mocked<Partial<WorkerPhotoRepository>>;
  let mockWorkers: jest.Mocked<Partial<WorkersService>>;
  let mockAudit: jest.Mocked<Partial<AuditService>>;
  let mockStorage: jest.Mocked<Partial<StorageProvider>>;

  beforeEach(() => {
    mockRepo = {
      currentKeys: jest.fn().mockResolvedValue(
        new Map([
          [
            WORKER_ID,
            {
              photoId: PHOTO_ID,
              cardKey: `photos/${WORKER_ID}/${PHOTO_ID}-card.webp`,
              largeKey: `photos/${WORKER_ID}/${PHOTO_ID}-large.webp`,
            },
          ],
        ]),
      ),
    };
    mockWorkers = {
      requireRefById: jest.fn().mockResolvedValue({
        workerId: WORKER_ID,
        userId: 'user-1',
        onboardingStatus: 'SUBMITTED',
        applicationReference: 'SEVA00000001',
        signedOffAt: null,
        activatedAt: null,
      }),
    };
    mockAudit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const expires = new Date(Date.now() + 300_000);
    mockStorage = {
      createDownloadUrl: jest.fn().mockImplementation(({ objectKey }: { objectKey: string }) =>
        Promise.resolve({
          url: `https://signed.example.test/${objectKey}?sig=shortlived`,
          expiresAt: expires,
        }),
      ),
    };

    service = new WorkerPhotoService(
      mockRepo as WorkerPhotoRepository,
      mockWorkers as WorkersService,
      mockAudit as AuditService,
      { profilePhoto: { signedUrlTtlSeconds: 300 } } as unknown as AppConfigService,
      mockStorage as StorageProvider,
      { enabled: false } as unknown as MalwareScanner,
      {} as PublicMediaStorage,
    );
  });

  it('returns short-lived signed url, largeUrl, expiresAt and cacheKey and records audit', async () => {
    const link = await service.getForWorker(WORKER_ID, 'admin-1');
    expect(link.url).toContain('sig=shortlived');
    expect(link.largeUrl).toContain('sig=shortlived');
    expect(link.expiresAt).toBeInstanceOf(Date);
    expect(link.cacheKey).toBe(PHOTO_ID);
    expect(mockAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'worker.photo_admin_view',
        entityId: PHOTO_ID,
        actorId: 'admin-1',
      }),
    );
  });

  it('throws 404 when worker does not exist', async () => {
    (mockWorkers.requireRefById as jest.Mock).mockRejectedValueOnce(
      new DomainException('WORKER_NOT_FOUND', 'Worker not found', HttpStatus.NOT_FOUND),
    );
    await expect(service.getForWorker(WORKER_ID, 'admin-1')).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
    });
  });

  it('throws 404 PHOTO_NOT_FOUND when worker has no confirmed photo', async () => {
    (mockRepo.currentKeys as jest.Mock).mockResolvedValueOnce(new Map());
    await expect(service.getForWorker(WORKER_ID, 'admin-1')).rejects.toMatchObject({
      code: PhotoErrorCode.PHOTO_NOT_FOUND,
      status: HttpStatus.NOT_FOUND,
    });
  });
});
