import { BadRequestException } from '@nestjs/common';
import * as dnsPromises from 'dns/promises';
import { ScannerService } from './scanner.service';

jest.mock('dns/promises', () => ({
  lookup: jest.fn(),
}));

describe('ScannerService (Anti-SSRF)', () => {
  let service: ScannerService;

  beforeEach(() => {
    service = new ScannerService();
    jest.resetAllMocks();
  });

  describe('validatePublicUrl', () => {
    it.each([
      'http://localhost:3000',
      'https://localhost/admin',
      'http://127.0.0.1:4000/api/health',
      'http://127.0.1.1',
      'http://0.0.0.0',
      'http://10.0.0.1/internal',
      'http://172.16.0.10/metrics',
      'http://172.31.255.254',
      'http://192.168.1.1/router',
      'http://169.254.169.254/latest/meta-data/',
      'http://100.64.0.1',
      'http://[::1]:4000',
      'http://service.local',
      'http://db.internal',
    ])('debe bloquear dirección local o IP privada: %s', (blockedUrl) => {
      expect(() => service.validatePublicUrl(blockedUrl)).toThrow(BadRequestException);
    });

    it.each(['ftp://example.com/file', 'file:///etc/passwd', 'javascript:alert(1)', 'not-a-url'])(
      'debe rechazar protocolos no HTTP(S) o URLs malformadas: %s',
      (invalidUrl) => {
        expect(() => service.validatePublicUrl(invalidUrl)).toThrow(BadRequestException);
      },
    );

    it('debe permitir URLs públicas válidas HTTP y HTTPS', () => {
      const parsed = service.validatePublicUrl('https://secpulse.abdeelbernal.site');
      expect(parsed.hostname).toBe('secpulse.abdeelbernal.site');
      expect(parsed.protocol).toBe('https:');
    });
  });

  describe('inspectHeaders (DNS rebinding / SSRF protection)', () => {
    it('debe bloquear un dominio público que resuelve por DNS a una IP privada', async () => {
      (dnsPromises.lookup as jest.Mock).mockResolvedValueOnce([
        { address: '127.0.0.1', family: 4 },
      ]);

      await expect(service.inspectHeaders('https://rebind.example.com')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('debe bloquear un dominio público que resuelve por DNS al endpoint de metadatos 169.254.169.254', async () => {
      (dnsPromises.lookup as jest.Mock).mockResolvedValueOnce([
        { address: '169.254.169.254', family: 4 },
      ]);

      await expect(service.inspectHeaders('https://metadata.example.com')).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});
