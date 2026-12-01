import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { S3Service } from './modules/images/s3.service.js';

export type HealthResponse = {
  status: 'ok';
  timestamp: string;
  /** 对象存储就绪状态：只暴露 ok / down，错误细节只写服务端日志（不向公网泄露） */
  storage: { status: 'ok' | 'down' };
};

@Controller('health')
export class HealthController {
  constructor(private readonly s3: S3Service) {}

  /**
   * 健康检查：只读、无会话，可被监控高频轮询，因此豁免全局限流
   * （不信任代理时全局限额是全站共享的，扣健康检查的额度毫无意义）。
   */
  @Get()
  @SkipThrottle()
  getHealth(): HealthResponse {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      storage: { status: this.s3.getStatus().ready ? 'ok' : 'down' },
    };
  }
}
