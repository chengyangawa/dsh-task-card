# dsh-task-card

适配 DSH `0.3.0-rc.5`。用本轮最新的直接用户输入和随后的 `todo_write` 步骤提醒模型，不额外调用模型。作为 Host 插件安装，不需要覆盖预设，也不依赖 `dsh-context-layers`。

## 什么时候出现

- 有真实用户输入时，在该输入之后追加一张短卡。中途追加要求（steer）也会立即更新，并使此前的步骤失效。模型仍能看到原对话，插件不会删除原来的消息。
- 只跟随最新输入之后的 `todo/write`。优先显示第一个 `in_progress`，否则显示第一个 `pending`。步骤没有变化就不重复发卡；全部完成、清空或投影停止时不根据旧计划补卡。
- 轮内压缩移除了卡片时，从当前步骤或日志中的本轮最新输入补卡。只有补卡时没有用户文本、没有本轮计划且允许回退，才使用活跃 goal。没有真实用户输入的纯自动轮次和子代理默认不发卡。
- 旧检查点的 `<context-task>` 仍可解析，但仅表示历史交接，**不参与发卡**。检查点不是授权，最新用户要求优先。

示例：用户先说“准备发布”，之后说“只审查，不发布”，后续不会从旧检查点或旧待办重新生成“准备发布”的任务卡。

## 安装与配置

在插件管理器添加本地目录，确认任务卡已启用。Host 需要 `sessionProjections`。重载后在新会话验证；没有待办工具时依靠本轮输入。

```yaml
- id: task-card
  name: dsh-task-card
  config:
    includeSubagents: false
    useGoalFallback: true
    maxStepChars: 160
    maxFallbackChars: 160
```

长度按字符限制；旧配置 `maxTaskChars` 仍可读取，但不再显示历史任务。卡片为中文提示，以 `source.kind: task-card` 记录在本会话日志中。分层压缩在生成摘要时排除卡片。插件不能判断模型后续新写的待办是否符合用户意图，也不能保证模型行为。

## 离线验证

使用 Node.js 24.22.3 和 pnpm，运行 `pnpm install --frozen-lockfile`、`pnpm check`、`pnpm test`。测试覆盖投影重放、指令变更、压缩补卡、过期计划、去重，以及真实 Agent 循环使用模拟适配器和内置 todo 工具的轮内纠正。
