# src/custom —— 我们唯一的前端代码区

上游（`deepseek-ai/chat-demo`）的代码不在这里，也不要改。这个目录是上游不存在的路径，
所以 `git rebase upstream/main` 永远不会和它冲突。

## 唯一入口

`bootstrap.ts`，被 `src/main.tsx` 第一行 import，在 React 挂载之前执行。

它按顺序做这些事（全部幂等、失败可降级）：

1. 同步读取服务端注入的 `__FRAGO_BOOT__`（没有时再读 `/api/config`，800 ms 超时；失败 → 直连模式）。
2. 安装 fetch 拦截器。
3. 托管模式下设哨兵 Key，避免上游弹"输入 API Key"。
4. `syncEnabled` 时启动云同步（等 `useChatStore` ready 后拉取）。

## 目录

```
custom/
├─ bootstrap.ts          # 入口：编排上面四步，不写业务
├─ config.ts             # /api/config 缓存与超时
├─ debug.ts              # frago:debug 开关
├─ api/
│  ├─ fetch-interceptor.ts # 只改写发往 api.deepseek.com 的请求
│  └─ backend.ts         # /api/sync 客户端与类型
├─ sync/
│  ├─ index.ts           # startSync 入口（全局幂等）
│  ├─ device.ts          # deviceId
│  ├─ persistence.ts     # 游标、known、墓碑的本地持久化
│  ├─ store-bridge.ts    # 订阅 useChatStore，发现变更与删除
│  ├─ queue.ts           # 批量上限与重试退避
│  ├─ pull.ts            # 远端解析与合并判定
│  └─ engine.ts          # 首轮同步、增量拉取、推送队列、写回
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
7. **不碰存储键**：`chat-demo` / `chat-demo:*` 是用户数据的锚点；新增同步元数据用 `frago:*`。

## 云同步要点

- `known` 记录已知的服务端版本（`updatedAt` + `title` + `deviceId`），游标/墓碑存在 localStorage，服务端内容仍在 IndexedDB。
- 上游重命名不改变 `session.updatedAt`，所以同步层发现"同时间戳、不同标题"时会通过官方 `db.saveSession` + `setState` 把 `updatedAt` 抬高一次，再推给服务端。
- 生成中的会话不参与推送与合并；远端更新先暂存，等流结束后再处理；游标会退回到未处理项之前，避免漏更新。
- 删除在本地先落墓碑并持久化，服务端确认后清除；收到远端墓碑时用官方 `db.deleteSession` 写回。
- 本地变更与远端冲突按 `updatedAt` 比较，相同时间戳用 `deviceId` 字典序兜底。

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
