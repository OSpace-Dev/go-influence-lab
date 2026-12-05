/**
 * 主界面（首页）针对性验证：
 * - 首屏只呈现四个工作区入口，不渲染棋盘；
 * - 停在本页不发任何网络请求（含人机对局的本机 KataGo / 棋局库请求）；
 * - 入口标签与人机对局的本机服务提示准确落地，地标为 `main`；
 * - 入口点击只 emit 语义化选择，不自行改动父级状态。
 *
 * 这里用 `vue/server-renderer` 渲染即可覆盖首屏的「不请求、不挂棋盘、入口齐全」三条，
 * 并且不需要额外引入 DOM 测试依赖。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';

import App from '../App.vue';
import HomeScreen from './HomeScreen.vue';

/** 首页不应该碰网络：任何请求都直接失败，便于断言「没有发生请求」。 */
function forbidNetwork(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(() => {
    throw new Error('首页不应发起任何网络请求');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** App 外壳在 setup 期读取 localStorage 偏好，SSR 下需要一个最小替身。 */
function stubStorage(): void {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HomeScreen', () => {
  it('呈现四个入口与 required 边界说明，且不含棋盘', async () => {
    const html = await renderToString(createSSRApp(HomeScreen));

    for (const label of ['试摆', '双人对局', '棋谱研习', '人机对局']) {
      expect(html).toContain(label);
    }
    // 试摆同时支持自由摆子与黑白轮流，文案不能只说自由摆子。
    expect(html).toContain('或黑白轮流');
    // 人机对局必须点明依赖本机服务，并且它的棋局可续下。
    expect(html).toContain('需本机服务');
    expect(html).toContain('继续上局');

    // 首页不挂棋盘：棋盘组件的根类名与无障碍标签都不应出现。
    expect(html).not.toContain('board-panel');
    expect(html).not.toContain('19 路棋盘');
  });

  it('根节点是 main 地标并由标题命名', async () => {
    const html = await renderToString(createSSRApp(HomeScreen));

    expect(html).toMatch(/^<main[^>]*class="home"/);
    expect(html).toContain('aria-labelledby="home-title"');
    expect(html).toContain('id="home-title"');
  });

  it('不再笼统宣称整站刷新不保留盘面或页面不联网', async () => {
    const html = await renderToString(createSSRApp(HomeScreen));

    expect(html).not.toContain('刷新不保留');
    expect(html).not.toContain('页面不联网');
    // 只对「哪里存、哪里算」给出有范围的说法。
    expect(html).toContain('纯前端本地计算');
  });
});

describe('App 首屏', () => {
  it('打开即主界面：不渲染棋盘、不发起请求', async () => {
    stubStorage();
    const fetchMock = forbidNetwork();

    const html = await renderToString(createSSRApp(App));

    expect(html).toContain('选择工作区');
    expect(html).not.toContain('board-panel');
    expect(html).not.toContain('inspector');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
