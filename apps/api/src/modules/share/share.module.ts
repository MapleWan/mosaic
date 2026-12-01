import { Module } from '@nestjs/common';
import { ImagesModule } from '../images/images.module.js';
import { PostShareController, PublicShareController } from './share.controller.js';
import { ShareService } from './share.service.js';

/**
 * 分享模块：
 * - PostShareController：站长管理 /posts/:id/share
 * - PublicShareController：公开读取 /share/:token（unlock 受 CSRF + 限流保护）
 * - 分享正文图片经本模块代理 ImagesService 读取 S3（private, no-store）
 */
@Module({
  imports: [ImagesModule],
  controllers: [PostShareController, PublicShareController],
  providers: [ShareService],
})
export class ShareModule {}
