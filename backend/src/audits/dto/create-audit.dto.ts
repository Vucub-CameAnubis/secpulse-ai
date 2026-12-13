import { IsBoolean, IsEnum, IsNotEmpty, IsString, MaxLength, Equals } from 'class-validator';

export enum AuditType {
  CODE = 'CODE',
  URL = 'URL',
}

export class CreateAuditDto {
  @IsEnum(AuditType, { message: 'El tipo de auditoría debe ser CODE o URL.' })
  type: AuditType;

  @IsString({ message: 'El objetivo debe ser una cadena de texto válida.' })
  @IsNotEmpty({ message: 'Debes proporcionar el fragmento de código o la URL a analizar.' })
  @MaxLength(20000, { message: 'El contenido excede el límite máximo de 20,000 caracteres.' })
  target: string;

  @IsBoolean({ message: 'consentAccepted debe ser booleano.' })
  @Equals(true, {
    message: 'Debes aceptar el aviso legal y confirmar que cuentas con autorización para auditar este activo.',
  })
  consentAccepted: boolean;
}
