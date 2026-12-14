import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export enum ScanType {
  CODE = 'CODE',
  URL = 'URL',
}

export class CreateAuditDto {
  @IsEnum(ScanType, { message: 'scanType debe ser CODE o URL.' })
  scanType: ScanType;

  @IsString({ message: 'targetInput debe ser una cadena de texto válida.' })
  @IsNotEmpty({ message: 'Debes proporcionar el fragmento de código o la URL a analizar.' })
  @MaxLength(20000, { message: 'El contenido excede el límite máximo de 20,000 caracteres.' })
  targetInput: string;

  @IsBoolean({ message: 'legalConsent debe ser booleano.' })
  @Equals(true, {
    message: 'Debes aceptar el aviso legal y confirmar que cuentas con autorización para auditar este activo.',
  })
  legalConsent: boolean;

  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const digits = value.replace(/\s+/g, '').trim();
    return digits.length === 0 ? undefined : digits;
  })
  @IsString({ message: 'phoneNumber debe ser una cadena numérica de 10 dígitos.' })
  @Matches(/^\d{10}$/, {
    message: 'El teléfono celular para Notificación Push CoDi debe tener exactamente 10 dígitos numéricos.',
  })
  phoneNumber?: string;
}

export class SendPushDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\D/g, '').trim() : value))
  @IsString({ message: 'phoneNumber debe ser una cadena numérica de 10 dígitos.' })
  @Matches(/^\d{10}$/, {
    message: 'Ingresa un número celular válido de exactamente 10 dígitos numéricos.',
  })
  phoneNumber: string;
}
