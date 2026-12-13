import { Equals, IsBoolean, IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';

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
}
