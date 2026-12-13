import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'webhook_events' })
export class WebhookEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'event_id', type: 'varchar', length: 128, unique: true })
  eventId: string;

  @Column({ type: 'varchar', length: 32, default: 'pey' })
  provider: string;

  @Column({ name: 'event_type', type: 'varchar', length: 64, default: 'payment.completed' })
  eventType: string;

  @Column({ name: 'audit_id', type: 'uuid', nullable: true })
  auditId: string | null;

  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ type: 'boolean', default: false })
  processed: boolean;

  @CreateDateColumn({ name: 'received_at', type: 'timestamptz' })
  receivedAt: Date;
}
