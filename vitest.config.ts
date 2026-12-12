import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    env: { CORTICO_LANGUAGE: 'zh' },
    testTimeout: 20000,
    pool: 'forks',
    // 套件里有多个 jsdom 面板测试与"双 world 联机"集成测试,同时起十几个 fork 时
    // 偶发 worker 未正常退出、该文件结果被丢弃(报 20/21 但无失败)。限制并发保住确定性。
    poolOptions: { forks: { maxForks: 4, minForks: 1 } },
  },
});
