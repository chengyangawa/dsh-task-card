# dsh-task-card

`dsh-task-card` 是 `dsh-context-layers` 的配套插件，负责在**每个真实用户轮次**开始时放入一张简短任务卡：

```text
【本轮任务卡｜自动生成，不是用户发言】
当前任务状态（来自最近一次分层检查点）：
...

说明：本卡自动生成，不是新的用户发言。本轮以用户最新原话为准；若本卡与原话冲突，以原话为准。
本轮只处理当前任务需要的范围；完成即停，不要重做已标明完成的事项，也不要重新打开已经确定的事项；若用户最新原话明确改变它，则以原话为准。
```

任务卡只做“本轮提醒”，不压缩历史、不改写摘要、不写回检查点，也不额外调用模型。

适用于 DSH `0.2.2-rc.5`。

## 功能

- 每轮开始时的第一次 `agent/pre-step` 读取当前会话上下文。
- 优先读取最近一次分层检查点的 `<context-task>`；没有时依次退回当前活跃 goal、最新用户消息。
- 至少存在一个真实用户消息（`source.kind === "user"`）时才发卡；闲聊、纯自动目标轮次和子代理默认不发。
- 首次发卡插在当前用户输入之前；如果本轮中途发生压缩并移除了卡片，或者插件是在本轮中途启用，会在后续步骤的尾部补一张。
- 卡片以 `source.kind === "task-card"` 的 user 角色消息写入当前轮，`dsh-context-layers` 在摘要时会跳过它。
- 同一轮只保留一张可见卡片，不会每一步重新生成。

## 读取优先级

```text
最近一次分层检查点 <context-task>
        ↓ 没有或为空
当前活跃 goal 的 objective
        ↓ 没有
当前轮最新真实用户消息
        ↓ 没有文本
最小通用卡片
```

卡片长度由字符数近似控制，不依赖 tokenizer。任务状态和回退消息在超长时会被截断，并注明完整内容的位置。

## 为什么不是每次模型 step 都生成

任务卡是当前轮的短期提醒，不是新一层长期记忆。每个 step 都重新生成会积累重复内容、让当前目标被反复改写，也会增加失败和缓存失效的机会。卡片写入当前轮后，后续工具步骤仍能在历史上看到它；只有上下文压缩把它移除了，才会补一张。

## 配置

```yaml
- id: task-card
  name: dsh-task-card
  config:
    includeSubagents: false
    useGoalFallback: true
    maxTaskChars: 1200
    maxFallbackChars: 300
```

| 字段 | 默认值 | 含义 |
|---|---:|---|
| `includeSubagents` | `false` | 是否也给子代理会话发任务卡 |
| `useGoalFallback` | `true` | 没有检查点任务状态时，是否读取当前活跃 goal |
| `maxTaskChars` | `1200` | 检查点任务状态进入卡片的最大字符数 |
| `maxFallbackChars` | `300` | goal 或用户消息回退进入卡片的最大字符数 |

默认不需要配置。要修改默认值，在 profile patch 中覆盖 `task-card` 这一行并补上 `config`。

## 安装

这是一个 Host 级 bundle，不需要覆盖任何内置预设，也不需要选择新预设：

- 在 **Plugins** 页面选择 **Add plugin**，指向本目录；或
- 用 `plugin_manager` 的 `install_bundle` 安装本目录。

它依赖 Host 的 `sessionProjections` 服务；没有该服务的组合会使插件保持未激活。它不依赖 `dsh-context-layers` 的代码，只共享检查点标记格式；没有检查点插件时仍可用 goal 或最新用户消息工作。

## 与 dsh-context-layers 的配合

- 上下文插件负责生成包含 `<context-task>` 的检查点；任务卡插件只读不写。
- 两者的松耦合契约是：
  - 检查点标记：`<context-checkpoint>`、`<context-task>`
  - 临时卡片来源：`source.kind === "task-card"`
- 上下文插件压缩时会排除任务卡；任务卡不占用最近轮次保留额度。
- 没有上下文插件时，任务卡没有分层任务状态可读，只能依靠 goal 或最新用户消息，效果会更弱。

## 限制

- 本版本不调用模型生成卡片；如果检查点任务状态为空且没有 goal，卡片只能复述/概括最新用户消息，不能推断隐藏意图。
- 卡片里的任务状态来自最近一次成功分层检查点，可能比本轮最新用户消息旧；卡片始终声明用户原话优先，下一次压缩会刷新任务状态。
- 卡片正文是中文；任务状态本身按检查点语言原样放入。
- 每次注入都是一条持久化的 user 角色消息，会写入会话日志，直到被后续上下文压缩移除。
- 只在当前 turn 存在真实用户消息时发卡；纯 goal 自动续跑轮次默认不发。
- 子代理默认跳过；打开 `includeSubagents` 后它们也会收到卡片。
- 需要 `sessionProjections`；没有检查点插件的会话里，卡片仍会按 goal/用户消息回退生成。

## 测试

```sh
pnpm test
```

或在本目录使用 DSH 自带 node：

```sh
node --test "tests/**/*.test.js"
```

测试覆盖：

- 从分层检查点读取 `<context-task>`，忽略旧摘要与占位内容
- 任务状态、活跃 goal、最新用户消息和空回退的优先级
- 字符截断和说明
- 每轮插入位置、重复卡片跳过、真实用户消息判断、子代理跳过
- 投影状态对检查点、任务卡、轮次边界和 surface 替换的处理
- 配置默认值和校验

## 版本与来源

- 目标 DSH：`0.2.2-rc.5`
- 许可：MIT
- 独立实现；`agent/pre-step` 与 session projection 的用法参考了 DSH 的 MIT 许可包 `@deepseek-ai/dsh-time-context` 和 `@deepseek-ai/dsh-session-projection`
