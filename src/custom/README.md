# src/custom —— 我们唯一的前端代码区

上游（`deepseek-ai/chat-demo`）的代码不在这里，也不要改。这个目录是上游不存在的路径，
所以 `git rebase upstream/main` 永远不会和它冲突。

## 唯一入口

`bootstrap.ts`，被 `src/main.tsx` 第一行 import，在 React 挂载之前执行。

它按顺序做四件事（全部幂等、失败可降级）：

1. 读 `/api/config`（800 ms 超时；失败 → 直连模式）。
2. 安装 fetch 拦截器。
3. 托管模式下设哨兵 Key，避免上游弹"输入 API Key"。
4. 启动云同步（等 `useChatStore` ready 后拉取）。

## 目录

```
custom/
├─ bootstrap.ts          # 入口：编排上面四步，不写业务
├─ config.ts             # /api/config 缓存与超时
├─ api/
│  ├─ fetch-interceptor.ts
│  └─ backend.ts         # /api/sync 等自有接口的客户端
├─ sync/
│  ├─ device.ts          # deviceId
│  ├─ store-bridge.ts    # 订阅 useChatStore，脏检测
│  ├─ queue.ts           # 防抖、退避、批量
│  └─ pull.ts            # 拉取、合并、写回
└─ components/           # 新增 UI（同步状态点、管理入口…）
```

## 规则

1. **只用上游公开导出**：`useChatStore`、`useSettings`、`db.loadSession/saveSession/deleteSession`、
   `API_ORIGIN`。不要 import `store.ts` 里的非导出常量或内部函数。
2. **不改上游 CRUD**。同步只允许"订阅 + `setState` + 调官方 db 函数"。
3. **不读请求体**。拦截器只改 URL/头，拿到 `Response` 直接返回，保证 SSE 不被消费。
4. **不引入新依赖**。需要新库先写进 `docs/memo.md` 的依赖清单并说明理由。
5. **样式**用 CSS Modules（`*.module.css`），颜色取 `src/app/theme.css` 的变量。
6. **调试**统一用 `localStorage['frago:debug'] = '1'`，不要留 `console.log`。
7. **不碰存储键**：`chat-demo` / `chat-demo:*` 是用户数据的锚点。

## 与上游的时序

```
main.tsx
  └─ import './custom/bootstrap.js'   // 同步执行：读配置是异步的，拦截器内部 await
       └─ installFetchInterceptor()   // 幂等
            └─ 之后才 createRoot(<App/>)
```

配置未就绪时的请求会 `await` 那个 800 ms 的 Promise；超时则按直连处理，不阻塞聊天。

## 新组件怎么加

- 放在 `custom/components/`，通过 `bootstrap.ts` 或上游已有的插槽挂载；
- 需要出现在侧边栏/设置里的，优先用上游的 `Button`、`Menu`、`Modal` 等基础组件；
- 不复制上游组件的样式，直接 `import` 上游组件（只读引用是允许的）。
