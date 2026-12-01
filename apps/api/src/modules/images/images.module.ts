import { Module } from '@nestjs/common';
import { ImagesController } from './images.controller.js';
import { ImagesService } from './images.service.js';
import { S3Service } from './s3.service.js';

/**
 * 图片模块：S3Service 同时导出给 HealthController 暴露存储就绪状态；
 * ImagesService 导出给分享模块，复用同一条 S3 读取路径。
 */
@Module({
  controllers: [ImagesController],
  providers: [S3Service, ImagesService],
  exports: [S3Service, ImagesService],
})
export class ImagesModule {}
