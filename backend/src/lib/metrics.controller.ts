import { Controller, Get, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Request, Response } from 'express';
import { MetricsService } from './metrics.service';

/**
 * Prometheus scrape endpoint, exposed at /metrics (not under /api, matching
 * how HealthController exposes /health).
 *
 * Access control: when the METRICS_TOKEN env var is set, callers must present
 * it either as `?token=<value>` or as `Authorization: Bearer <value>`.
 * When METRICS_TOKEN is unset the endpoint is open (documented behavior —
 * set it in production).
 */
@Controller()
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get('metrics')
  async getMetrics(@Req() req: Request, @Res() res: Response) {
    const token = process.env.METRICS_TOKEN;
    if (token) {
      const bearer = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice('Bearer '.length)
        : undefined;
      const provided = (req.query.token as string | undefined) ?? bearer;
      if (provided !== token) {
        throw new UnauthorizedException('Invalid metrics token');
      }
    }

    const body = await this.metrics.render();
    res
      .status(200)
      .set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
      .send(body);
  }
}
