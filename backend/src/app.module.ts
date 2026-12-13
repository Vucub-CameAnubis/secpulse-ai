import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditsModule } from './audits/audits.module';
import { Audit } from './audits/entities/audit.entity';
import { WebhookEvent } from './audits/entities/webhook-event.entity';
import { WebhooksModule } from './webhooks/webhooks.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../.env'],
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 10,
      },
    ]),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('DB_HOST', 'localhost'),
        port: Number(configService.get<string>('DB_PORT', '5432')),
        username: configService.get<string>('DB_USER', 'secpulse'),
        password: configService.get<string>('DB_PASSWORD', 'secpulse_dev_password'),
        database: configService.get<string>('DB_NAME', 'secpulse_db'),
        entities: [Audit, WebhookEvent],
        // El esquema se inicializa vía database/init.sql para evitar migraciones implícitas en producción
        synchronize: configService.get<string>('DB_SYNCHRONIZE', 'false') === 'true',
        logging: configService.get<string>('NODE_ENV') === 'development' ? ['error', 'warn'] : ['error'],
      }),
    }),
    AuditsModule,
    WebhooksModule,
  ],
})
export class AppModule {}
