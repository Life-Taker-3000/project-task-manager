import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256, taskContentFingerprint } from './taskIdentity';

describe('稳定任务身份', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      '项目任务管家😀',
      createHash('sha256').update('项目任务管家😀').digest('hex'),
    ],
    [
      'x'.repeat(1_000_000),
      createHash('sha256').update('x'.repeat(1_000_000)).digest('hex'),
    ],
  ])('SHA-256 与标准算法一致', (value, expected) => {
    expect(sha256(value)).toBe(expected);
  });

  it('内容指纹只依赖标题正文和验收，不依赖状态', () => {
    const content = { title: '任务', body: '正文😀', acceptance: ['通过'] };
    expect(taskContentFingerprint(content)).toBe(
      createHash('sha256').update(JSON.stringify(content)).digest('hex'),
    );
    expect(taskContentFingerprint({ ...content, title: '新版' })).not.toBe(
      taskContentFingerprint(content),
    );
  });
});
