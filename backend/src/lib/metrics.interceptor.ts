import { CallHandler, ExecutionContext, Injectable, NestInterceptor, HttpException } from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable, tap } from 'rxjs';
import { MetricsService } from './metrics.service';

/**
 * Global HTTP instrumentation: records request count and duration per
 * normalized route. Registered via APP_INTERCEPTOR in CoreModule.
 */
@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<Request>();
    const start = process.hrtime.bigint();
    const route = this.normalizeRoute(req);
    const method = req.method;

    const record = (status: number) => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      this.metrics.recordHttpRequest({ route, method, status, durationMs });
    };

    return next.handle().pipe(
      tap({
        next: () => {
          const res = context.switchToHttp().getResponse<Response>();
          record(res.statusCode ?? 200);
        },
        error: (err: unknown) => {
          const status = err instanceof HttpException ? err.getStatus() : 500;
          record(status);
        },
      }),
    );
  }

  /**
   * Uses the matched Express route pattern (e.g. /api/projects/:id) so label
   * cardinality stays bounded; falls back to 'unmatched' when no route matched
   * (404s from non-Nest middleware) — never the raw URL.
   */
  private normalizeRoute(req: Request): string {
    const path = (req as Request & { route?: { path?: unknown } }).route?.path;
    if (typeof path === 'string' && path.length > 0) {
      return path;
    }
    return 'unmatched';
  }
}
