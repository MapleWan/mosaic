import { Injectable, NotFoundException, type CanActivate } from '@nestjs/common';
import { ErrorCode } from '@maple/shared';
import { SettingsService } from '../settings/settings.service.js';

/**
 * 站点总开关：`agentsEnabled = false` 时整条 `/api/agents/*` 返回 404。
 *
 * 为什么不是 403：403 等于告诉外面「这里有功能，只是你不该用」——一个还没准备好的
 * 功能不应该被探测到存在。管理员关掉开关后，前端顶栏入口与浮层也拿不到任何信号。
 *
 * 开关只读一次数据库（一行 `findUnique`），不做缓存：站点设置本来就每页都在读，
 * 加一层缓存换来的那点开销远不如「关掉后立刻生效」重要。
 */
@Injectable()
export class AgentsEnabledGuard implements CanActivate {
  constructor(private readonly settings: SettingsService) {}

  async canActivate(): Promise<boolean> {
    if (!(await this.settings.isAgentsEnabled())) {
      throw new NotFoundException({
        statusCode: 404,
        code: ErrorCode.NOT_FOUND,
        message: '没有找到这个资源',
      });
    }
    return true;
  }
}
