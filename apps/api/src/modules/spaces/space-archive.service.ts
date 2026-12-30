import { buffer } from 'node:stream/consumers';
import { BadRequestException, Injectable } from '@nestjs/common';
import type { CreateSpaceInput, SpaceDto, Viewer } from '@maple/shared';
import { strToU8 } from 'fflate';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { SpaceAccessService } from '../../common/visibility/space-access.service.js';
import { ImagesService } from '../images/images.service.js';
import { ImportService } from '../import/import.service.js';
import { importDayKey } from '../import/import-duplicate.util.js';
import { rewritePostImages } from './post-images.js';
import { PostArchive, readPostArchive } from './space-archive.js';
import { SpacesService } from './spaces.service.js';

const extensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif',
  'image/webp': 'webp', 'image/avif': 'avif',
};

@Injectable()
export class SpaceArchiveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly spaceAccess: SpaceAccessService,
    private readonly images: ImagesService,
    private readonly spaces: SpacesService,
    private readonly imports: ImportService,
  ) {}

  async exportPosts(id: string, viewer: Viewer): Promise<Uint8Array> {
    const space = await this.prisma.space.findUnique({
      where: { id },
      select: { id: true, ownerId: true, visibility: true },
    });
    this.spaceAccess.assertWritable(space, viewer);

    const posts = await this.prisma.post.findMany({
      where: { spaceId: id, space: { ownerId: space.ownerId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        title: true, slug: true, summary: true, contentMd: true,
        publishedAt: true, createdAt: true, updatedAt: true,
        status: true, visibility: true, seriesOrder: true, coverImageId: true,
        series: { select: { name: true } },
        postTags: { select: { tag: { select: { name: true } } } },
      },
    });
    if (!posts.length) throw new BadRequestException('这个空间还没有文章');

    const archive = new PostArchive();
    const paths = new Map<string, string>();
    const include = async (imageId: string) => {
      const existing = paths.get(imageId);
      if (existing) return existing;
      // 复用普通图片读取权限，绝不根据正文直接访问任意对象或远程 URL。
      const image = await this.images.read(imageId, 'raw', viewer).catch(() => {
        throw new BadRequestException(`无法读取图片 ${imageId}，请检查原图和访问权限`);
      });
      const ext = extensions[image.contentType];
      if (!ext) throw new BadRequestException('暂不支持此图片格式');
      const path = `images/${imageId}.${ext}`;
      archive.add(path, await buffer(image.body));
      paths.set(imageId, './' + path);
      return './' + path;
    };
    const site = (process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
    const packLink = async (url: string) => {
      const local = site && url.startsWith(site + '/') ? url.slice(site.length) : url;
      const match = /^\/api\/images\/([a-zA-Z0-9_-]+)(?:[?#].*)?$/.exec(local);
      return match ? include(match[1]) : url;
    };
    for (const [index, post] of posts.entries()) {
      // 序号防止同名覆盖，限制 UTF-8 文件名长度并移除路径分隔符。
      const title = post.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim() || '未命名';
      const name = String(index + 1).padStart(3, '0') + '-' + [...title].slice(0, 60).join('');
      const { contentMd, postTags, series, coverImageId, ...fields } = post;
      const metadata = {
        ...fields,
        cover: coverImageId ? await include(coverImageId) : null,
        date: importDayKey(post.publishedAt),
        tags: postTags.map(({ tag }) => tag.name),
        series: series?.name ?? null,
      };
      // 每个值用 JSON 字面量写入 YAML，标题里的换行、冒号等不会改变头部结构。
      const header = Object.entries(metadata)
        .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
        .join('\n');
      const body = await rewritePostImages(contentMd, packLink);
      archive.add(`${name}.md`, strToU8(`---\n${header}\n---\n${body}`));
    }
    return archive.finish();
  }

  async createFromArchive(input: CreateSpaceInput, file: Buffer, viewer: Viewer): Promise<SpaceDto> {
    const { posts, images } = readPostArchive(file);
    const uploaded: string[] = [];
    const ids: string[] = [];
    let created: SpaceDto;
    try {
      created = await this.prisma.$transaction(async tx => {
        const space = await this.spaces.create(input, viewer, tx);
        const mapped = new Map<string, string>();
        const restore = async (path: string) => {
          const existing = mapped.get(path);
          if (existing) return existing;
          const bytes = images.get(path);
          if (!bytes) throw new BadRequestException('归档中缺少引用的图片');
          const data = await this.images.stageImage(
            { originalname: path.slice('./images/'.length), buffer: bytes },
            space.id, viewer, uploaded,
          );
          const image = await tx.image.create({ data, select: { id: true } });
          mapped.set(path, image.id);
          return image.id;
        };
        for (const post of posts) {
          const contentMd = await rewritePostImages(post.contentMd, async url =>
            url.startsWith('./images/') ? '/api/images/' + await restore(url) : url,
          );
          const draft = await this.imports.insertDraft(tx, space.id, { ...post, contentMd }, {
            coverImageId: post.cover ? await restore(post.cover) : null,
            seriesOrder: post.seriesOrder,
            publishedAt: post.publishedAt ? new Date(post.publishedAt) : null,
          });
          ids.push(draft.id);
        }
        return space;
      }, { timeout: 100_000 });
    } catch (error) {
      await this.images.rollbackImages(uploaded);
      throw error;
    }
    await this.imports.indexCreated(ids);
    return created;
  }
}
