# dsh-task-card

`dsh-task-card` 是 `dsh-context-layers` 的配套插件，负责在**每个真实用户轮次**开始时放入简短任务卡。AI 用内置 `todo_write` 拆分步骤后，任务卡会改为跟随当前步骤：

```text
【任务卡｜自动生成，非用户发言】
步骤：
实现步骤卡

以本轮用户最新原话为准；本卡不是新请求，仅处理本轮范围，已完成项不重做。
```

没有步骤计划时，退回显示最近一次分层检查点的任务状态、当前 goal 或最新用户消息。任务卡只做“本轮提醒”，不压缩历史、不改写摘要、不写回检查点，也不额外调用模型。

适用于 DSH `0.2.2-rc.5`。

## 功能

- 每轮开始时的第一次 `agent/pre-step` 读取当前会话上下文；如果当前会话有内置 `todo_write` 工具且还没有步骤列表，首张卡会提示“多步骤任务先用 todo_write 拆步”。
- AI 用内置 `todo_write` 拆分步骤后，任务卡读取 `todos` 投影：优先显示 `in_progress` 步骤，没有时显示第一个 `pending` 步骤。
- 当前步骤变化时发下一张短卡；同一当前步骤不会重复发卡。每轮第一张仍是任务状态卡，AI 写 todo 后切换为步骤卡，所以同一轮可能有多张，但不会按每个模型 step 重复生成。
- 没有步骤计划时，依次退回最近一次分层检查点的 `<context-task>`、当前活跃 goal、最新用户消息。
- 至少存在一个真实用户消息（`source.kind === "user"`）时才发卡；闲聊、纯自动目标轮次和子代理默认不发。
- 卡片接在当前用户输入之后；如果本轮中途发生压缩并移除了卡片，或者插件是在本轮中途启用，会在后续步骤的尾部补一张。
- 卡片以 `source.kind === "task-card"` 的 user 角色消息写入当前轮，`dsh-context-layers` 在摘要时会跳过它。

## 读取优先级

```text
当前 todo 步骤（in_progress，或第一个 pending）
        ↓ 没有
最近一次分层检查点 <context-task>
        ↓ 没有或为空
当前活跃 goal 的 objective
        ↓ 没有
当前轮最新真实用户消息
        ↓ 没有文本
最小通用卡片
```

卡片长度由字符数近似控制，不依赖 tokenizer。步骤、任务状态和回退消息在超长时会被截断，并注明完整内容的位置。

## 为什么不是每个模型 step 都重新生成

任务卡是当前轮的短期提醒，不是新一层长期记忆。每个 step 都重新生成会积累重复内容，也会增加失败和缓存失效的机会。现在只有在当前 todo 步骤变化、卡片被压缩移除或插件中途启用时才发卡；同一当前步骤保持不变时不会重复注入。

## 配置

```yaml
- id: task-card
  name: dsh-task-card
  config:
    includeSubagents: false
    useGoalFallback: true
    maxStepChars: 160
    maxTaskChars: 400
    maxFallbackChars: 160
```

| 字段 | 默认值 | 含义 |
|---|---:|---|
| `includeSubagents` | `false` | 是否也给子代理会话发任务卡 |
| `useGoalFallback` | `true` | 没有步骤和检查点任务状态时，是否读取当前活跃 goal |
| `maxStepChars` | `160` | 当前 todo 步骤进入卡片的最大字符数 |
| `maxTaskChars` | `400` | 检查点任务状态进入卡片的最大字符数 |
| `maxFallbackChars` | `160` | goal 或用户消息回退进入卡片的最大字符数 |

默认不需要配置。要修改默认值，在 profile patch 中覆盖 `task-card` 这一行并补上 `config`。

## 安装

这是一个 Host 级 bundle，不需要覆盖任何内置预设，也不需要选择新预设：

- 在 **Plugins** 页面选择 **Add plugin**，指向本目录；或
- 用 `plugin_manager` 的 `install_bundle` 安装本目录。

它依赖 Host 的 `sessionProjections` 服务；没有该服务的组合会使插件保持未激活。步骤卡读取内置 `todo_write` 的 `todos` 投影；如果当前会话的 Agent 没有该工具，任务卡会退回到检查点任务、goal 或最新用户消息。它不依赖 `dsh-context-layers` 的代码，只共享检查点标记格式；没有检查点插件时仍可用 goal 或最新用户消息工作。

## 与 dsh-context-layers 的配合

- 上下文插件负责生成包含 `<context-task>` 的检查点；任务卡插件只读不写。
- 两者的松耦合契约是：
  - 检查点标记：`<context-checkpoint>`、`<context-task>`
  - 临时卡片来源：`source.kind === "task-card"`
- 上下文插件压缩时会排除任务卡；任务卡不占用最近轮次保留额度。
- 没有上下文插件时，任务卡没有分层任务状态可读，只能依靠 goal 或最新用户消息，效果会更弱。

## 限制

- 本版本不调用模型生成卡片；步骤卡来自 AI 自己写入的内置 todo 列表。如果 AI 没有写 todo，则退回检查点任务、goal 或最新用户消息，插件不会自行推断步骤。
- DSH 会在每个 `turn/start` 清空 todo 列表，所以步骤卡只跟踪当前轮；跨轮任务状态仍由检查点 `<context-task>` 和 goal 提供。
- 卡片里的任务状态来自最近一次成功分层检查点，可能比本轮最新用户消息旧；卡片始终声明用户原话优先，下一次压缩会刷新任务状态。
- 卡片正文是中文；步骤和任务状态本身按模型写入的语言原样放入。
- 每张卡都是一条持久化的 user 角色消息，会写入会话日志，直到被后续上下文压缩移除。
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
- 当前 todo 步骤的优先级、步骤变化补卡、同一当前步骤去重
- 任务状态、活跃 goal、最新用户消息和空回退的优先级
- 字符截断和说明
- 每轮插入位置、重复卡片跳过、真实用户消息判断、子代理跳过
- 投影状态对检查点、任务卡、步骤身份、轮次边界和 surface 替换的处理
- 配置默认值和校验

## 版本与来源

- 目标 DSH：`0.2.2-rc.5`
- 许可：MIT
- 独立实现；`agent/pre-step` 与 session projection 的用法参考了 DSH 的 MIT 许可包 `@deepseek-ai/dsh-time-context` 和 `@deepseek-ai/dsh-session-projection`
