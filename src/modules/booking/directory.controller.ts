import { Controller, Get, Query } from '@nestjs/common';
import { Public } from '../../common/guards/auth.guard';
import { PublicThrottle } from '../../common/decorators/throttle.decorator';
import { DatabaseService } from '../../database/database.service';

@Public()
@PublicThrottle()
@Controller('api/v1/public/directory')
export class DirectoryController {
  constructor(private db: DatabaseService) {}

  /** GET /public/directory/doctors — listar médicos con reservas habilitadas */
  @Get('doctors')
  async searchDoctors(
    @Query('specialty') specialty?: string,
    @Query('city') city?: string,
    @Query('insurance') insurance?: string,
    @Query('q') query?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    let sql = `
      SELECT 
        d.id AS doctor_id,
        d.first_name || ' ' || d.last_name AS name,
        d.specialty,
        d.medical_license,
        d.avatar_url,
        o.name AS org_name,
        o.type AS org_type,
        o.address,
        o.city,
        o.province,
        o.phone AS org_phone,
        bs.public_slug
      FROM booking_settings bs
      JOIN organization_doctors od ON od.id = bs.org_doctor_id AND od.is_active = true
      JOIN doctors d ON d.id = od.doctor_id AND d.is_active = true AND d.en_directorio = true AND d.license_status = 'verified'
      JOIN organizations o ON o.id = od.organization_id AND o.is_active = true
      WHERE bs.is_enabled = true
    `;
    const params: any[] = [];
    const N = (x: string) => `translate(lower(${x}), 'áéíóúüñ', 'aeiouun')`;
    const norm = (t: string) => `%${t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()}%`;

    if (specialty) {
      params.push(norm(specialty));
      sql += ` AND ${N('d.specialty')} LIKE $${params.length}`;
    }

    if (city) {
      params.push(norm(city));
      sql += ` AND (${N('o.city')} LIKE $${params.length} OR ${N('o.province')} LIKE $${params.length})`;
    }

    if (query) {
      params.push(norm(query));
      sql += ` AND (${N("d.first_name || ' ' || d.last_name")} LIKE $${params.length}
                OR ${N('d.specialty')} LIKE $${params.length}
                OR ${N('o.name')} LIKE $${params.length}
                OR ${N('o.city')} LIKE $${params.length})`;
    }

    sql += ` ORDER BY d.last_name, d.first_name`;
    sql += ` LIMIT ${Math.min(parseInt(limit || '20') || 20, 50)} OFFSET ${Math.max(parseInt(offset || '0') || 0, 0)}`;

    const doctors = await this.db.queryMany(sql, params);
    return { doctors, total: doctors.length };
  }

  /** GET /public/directory/specialties — listar especialidades disponibles */
  @Get('specialties')
  async listSpecialties() {
    return this.db.queryMany(`
      SELECT DISTINCT d.specialty, COUNT(*) AS count
      FROM booking_settings bs
      JOIN organization_doctors od ON od.id = bs.org_doctor_id
      JOIN doctors d ON d.id = od.doctor_id
      WHERE bs.is_enabled = true AND d.is_active = true AND d.en_directorio = true AND d.license_status = 'verified' AND d.specialty IS NOT NULL
      GROUP BY d.specialty ORDER BY count DESC
    `);
  }

  /** GET /public/directory/cities — listar ciudades */
  @Get('cities')
  async listCities() {
    return this.db.queryMany(`
      SELECT DISTINCT o.city, o.province, COUNT(*) AS count
      FROM booking_settings bs
      JOIN organization_doctors od ON od.id = bs.org_doctor_id
      JOIN organizations o ON o.id = od.organization_id
      JOIN doctors d ON d.id = od.doctor_id AND d.is_active = true AND d.en_directorio = true AND d.license_status = 'verified'
      WHERE bs.is_enabled = true AND o.city IS NOT NULL
      GROUP BY o.city, o.province ORDER BY count DESC
    `);
  }

  /** GET /public/directory/insurers — obras sociales y prepagas activas (para los buscadores de reserva y registro) */
  @Get('insurers')
  async listInsurers() {
    return this.db.queryMany(`
      SELECT COALESCE(short_name, name) AS label, name, kind, province
      FROM insurers WHERE is_active = true
      ORDER BY lower(COALESCE(short_name, name))
    `);
  }
}
