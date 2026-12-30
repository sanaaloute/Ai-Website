import { Controller, Get, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { StorageService } from './storage.service';
import { isLocalPostgresEnabled } from '@/config/env';

@Controller('api')
export class LocalStorageController {
  constructor(private readonly storage: StorageService) {}

  @Get('storage/local-zip')
  async downloadLocalZip(@Query('token') token: string, @Res() res: Response) {
    if (!isLocalPostgresEnabled()) {
      return res.status(404).json({ success: false, error: 'Not found' });
    }
    const result = await this.storage.readLocalZipByToken(token ?? '');
    if (!result) {
      return res.status(403).json({ success: false, error: 'Invalid or expired download link' });
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="project.zip"');
    return res.send(result.buffer);
  }
}
