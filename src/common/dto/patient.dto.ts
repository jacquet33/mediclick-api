import { Transform } from 'class-transformer';
import { listaTextos, nacimientoValido, textoONulo } from '../fecha';
import {
  IsString, IsNotEmpty, IsOptional, IsEmail, IsUUID,
  MaxLength, Matches, IsArray, IsIn,
} from 'class-validator';

/** Los formularios mandan '' o "null" en los campos sin completar: se guardan vacíos en vez de rechazar toda la ficha */
const Vacio = () => Transform(({ obj, key, value }) => (obj?.[key] === undefined ? value : textoONulo(obj[key])));
const Lista = () => Transform(({ obj, key, value }) => (obj?.[key] === undefined ? value : listaTextos(obj[key])));
const Nacimiento = () => Transform(({ obj, key, value }) => (obj?.[key] === undefined ? value : nacimientoValido(obj[key])));

export class CreatePatientDto {
  @IsString()
  @IsNotEmpty({ message: 'El nombre es obligatorio' })
  @MaxLength(100)
  firstName: string;

  @IsString()
  @IsNotEmpty({ message: 'El apellido es obligatorio' })
  @MaxLength(100)
  lastName: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  dni?: string;

  @Vacio()
  @IsOptional()
  @IsEmail({}, { message: 'Email inválido' })
  email?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @Nacimiento()
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Formato de fecha: YYYY-MM-DD' })
  dateOfBirth?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @IsIn(['M', 'F', 'X', 'male', 'female', 'other', 'not_specified'], { message: 'Género inválido' })
  gender?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  bloodType?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  address?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  province?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  emergencyContactName?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  emergencyContactPhone?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  insuranceProvider?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  insuranceNumber?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  insurancePlan?: string;

  @Vacio()
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}-\d{8}-\d$/, { message: 'CUIL inválido (formato: XX-XXXXXXXX-X)' })
  cuil?: string;

  @Vacio()
  @IsOptional()
  @IsUUID('4')
  primaryDoctorId?: string;

  @Lista()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allergies?: string[];

  @Lista()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  chronicConditions?: string[];

  @Lista()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  currentMedications?: string[];

  @Vacio()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
