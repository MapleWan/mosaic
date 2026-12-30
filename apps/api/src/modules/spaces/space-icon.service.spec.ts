import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { AIMessage } from '@langchain/core/messages';
import {
  CreateSpaceInputSchema, GenerateIconInputSchema, UpdateSpaceInputSchema,
  VectorIconSchema, iconPresets, type Viewer,
} from '@maple/shared';
import { describe, expect, it, vi } from 'vitest';
import type { ChatModelFactory } from '../llm/chat-model.factory.js';
import { Prisma } from '../../generated/prisma/client.js';
import { SpaceIconService } from './space-icon.service.js';
import { SpacesService } from './spaces.service.js';

const icon = iconPresets[0].icon;

describe('空间图标', () => {
  it('所有预设都可用于新建和编辑', () => {
    for (const preset of iconPresets) {
      expect(CreateSpaceInputSchema.parse(preset).icon).toEqual(preset.icon);
      expect(UpdateSpaceInputSchema.parse(preset).icon).toEqual(preset.icon);
    }
  });

  it('拒绝任意 SVG、外链、错误路径和超限输入', () => {
    const path = icon[0];
    for (const input of [
      '<svg/>', [], Array(9).fill(path), [{ ...path, onload: 'alert(1)' }],
      [{ ...path, fill: 'url(https://example.com)' }], [{ ...path, d: 'M1 2L4' }],
      [{ ...path, d: 'M0 0Z' }], [{ ...path, d: 'M1 2L4 5"/><script>' }],
    ]) {
      expect(VectorIconSchema.safeParse(input).success).toBe(false);
    }
    expect(GenerateIconInputSchema.safeParse({ prompt: '  ' }).success).toBe(false);
    expect(GenerateIconInputSchema.safeParse({ prompt: 'a'.repeat(401) }).success).toBe(false);
  });

  it('按当前用户生成，兼容 Markdown JSON，拒绝非法结果', async () => {
    const invoke = vi.fn().mockResolvedValueOnce(new AIMessage('```json\n' + JSON.stringify(icon) + '\n```'))
      .mockResolvedValueOnce(new AIMessage('<svg/>')).mockRejectedValueOnce(new Error('timeout'));
    const create = vi.fn().mockResolvedValue({ model: { invoke } });
    const service = new SpaceIconService({ create } as unknown as ChatModelFactory);
    await expect(service.generate('owner', '山峰')).resolves.toEqual(icon);
    expect(create).toHaveBeenCalledWith({ userId: 'owner', streaming: false });
    await expect(service.generate('owner', '山峰')).rejects.toThrow(BadGatewayException);
    await expect(service.generate('owner', '山峰')).rejects.toThrow(BadGatewayException);
    create.mockRejectedValueOnce(new ServiceUnavailableException());
    await expect(service.generate('owner', '山峰')).rejects.toThrow(ServiceUnavailableException);
  });

  it('修改图标会回显，省略字段时保留，显式 null 时清除', async () => {
    const viewer: Viewer = { authenticated: true, canEdit: true, user: { id: 'u', username: 'owner' } };
    const row = { id: 's', ownerId: 'u', createdAt: new Date(), icon: null };
    const update = vi.fn().mockResolvedValueOnce({ ...row, icon }).mockResolvedValue(row);
    const count = vi.fn().mockResolvedValue(0);
    const db = { space: { findUnique: async () => row, update }, post: { count }, tag: { count }, series: { count } };
    const assertWritable = vi.fn();
    const deps = [db, { assertWritable }, { whereFor: () => ({}) }] as unknown as ConstructorParameters<typeof SpacesService>;
    const spaces = new SpacesService(...deps);
    expect((await spaces.update('s', { icon }, viewer)).icon).toEqual(icon);
    expect(assertWritable).toHaveBeenCalledWith(row, viewer);
    expect(update.mock.calls[0][0].data.icon).toEqual(icon);
    await spaces.update('s', { name: '新名称' }, viewer);
    expect(update.mock.calls[1][0].data).not.toHaveProperty('icon');
    expect((await spaces.update('s', { icon: null }, viewer)).icon).toBeNull();
    expect(update.mock.calls[2][0].data.icon).toBe(Prisma.DbNull);
  });
});
