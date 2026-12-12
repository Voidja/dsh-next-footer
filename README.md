# dsh-next-footer

在每条**已完成**的回答下方显示一行很轻的「下一步」建议；点一下把建议填进输入框，**不会自动发送**。

[English](README.en.md) · MIT · DSH `0.2.2-rc.1+` / Web · 当前版本 `0.1.3`

[GitHub 仓库](https://github.com/Voidja/dsh-next-footer) · [v0.1.3 Release](https://github.com/Voidja/dsh-next-footer/releases/tag/v0.1.3)

## 它做什么

- 只在最终回答结束后出现，不挡正文、不打断阅读。
- 建议由本机规则引擎从回答里抽取；有模型时优先让**会话当前模型**压缩成一句。
- 有已安装技能/插件目录时，建议会结合这些名字加权；后续新装插件或技能不需要改代码。
- **会标出该用哪个已安装技能/插件，并给出可发送的具体命令**：例如助手在追问需求时，提示 `[grill-me] /grill-me 我的需求`；图片任务提示 `[comfyui_workflow] 用 comfyui_workflow 跑 K2 文生图：<我的画面>`，视频任务提示 `用 comfyui_workflow 跑 H3 图生视频：<我的画面>`，文案任务提示 `/lieflat-less-ai-tone 清理这段文案`。
- 没有可靠建议时保持隐藏，不硬编一句假建议；纯完成汇报、普通澄清提问不会硬塞技能。
- 点击只填草稿；发送仍然由用户按回车。

## 命令模板（点击后填入输入框）

| 场景 | footer 提示 |
| --- | --- |
| 需求澄清 | `/grill-me 我的需求` |
| 文生图 | `用 comfyui_workflow 跑文生图：<我的画面>` |
| 风格迁移 | `用 comfyui_workflow 跑风格迁移：参考图 <图>` |
| 图生视频 | `用 comfyui_workflow 跑图生视频：<我的画面>` |
| 文案去 AI 味 | `/lieflat-less-ai-tone 清理这段文案` |
| PPT / Excel / Word | `用 office-pptx/office-xlsx/office-docx ...` |

> 生图/生视频命令只写“任务类型”，**不锁死 K2/H3/MOSS 等模型名**；真正执行时 `comfyui_workflow` 会先列当前工作流库，按你更新后的模型选对应工作流。这样以后换模型，footer 不用跟着改。

> `comfyui_workflow` 是工具名，不是斜杠命令；它需要 agent 调工具执行。footer 只负责把这句话填进输入框，不会自动调用。

## 安装（本地开发版）

已通过 DSH 插件管理安装到桌面 profile，入口为 `include:next-footer`。源码改动后需要让 host 重新加载（插件管理里禁用/启用，或重启 DSH）；只改 `lib/client.js` 时刷新页面即可。

### 给别人安装

1. 在本项目目录执行 `npm pack`，得到 `dsh-next-footer-0.1.3.tgz`；或直接从 [v0.1.3 Release](https://github.com/Voidja/dsh-next-footer/releases/tag/v0.1.3) 下载同名 tgz。
2. 把 tgz 发给对方，在对方的 DSH 插件管理里选择“安装本地包/从文件安装”，指向这个 tgz；如果当前 DSH 只接受包名，可以把 tgz 放到对方 profile 的 `node_modules` 同目录后用 `npm install --omit=peer /path/to/dsh-next-footer-0.1.3.tgz`，再在 `cordis.patch.yml` 里加 `insert: [{ id: next-footer, name: dsh-next-footer }]`。
3. 对方需要 DSH `0.2.2-rc.1` 以上、Web 客户端；安装后刷新页面。插件不写业务数据，不依赖本机的 E 盘路径、模型或 ComfyUI。
4. 卸载：从 profile 的 `node_modules` 删掉 `dsh-next-footer`，并移除 patch 里的 `next-footer` 条目。

开发记录：源码备份由维护者保存在 `_backup/`，不随 npm 包分发；安装者只需要本页的 tgz。

## 验证

```powershell
node --test test/*.test.mjs test/client-smoke.mjs
node --check lib/client.js
node --check lib/index.js
node --check lib/suggest.js
node --check lib/text.js
```

本轮已覆盖的真实路由矩阵（2026-12-12 00:15，端口 59656）：

| 输入 | 结果 |
| --- | --- |
| 真实 turn 2（Stranded 追问） | `/grill-me 我的需求` |
| 真实 turn 4（H3） | `用 comfyui_workflow 跑图生视频：<我的画面>` |
| 真实 turn 5（K2 风格迁移） | `用 comfyui_workflow 跑风格迁移：参考图 <图>` |
| 真实 turn 6（lieflat） | `/lieflat-less-ai-tone 清理这段文案` |
| 用户说“模型更新后帮我跑一张生图” | `用 comfyui_workflow 跑文生图：<我的画面>` |
| 用户讨论 footer 格式/引用 footer 命令 | 空（不误推） |
| PPT / Excel / Word | office-pptx / office-xlsx / office-docx |
| 无 sessionId / 非本机 | 400 / 拒绝 |

宿主路由验证（POST 带最终回答文本，不依赖 session 日志；端口换成当前 DSH 的地址）：

```powershell
curl.exe -X POST http://127.0.0.1:<DSH端口>/api/dsh-next-footer `
  -H "content-type: application/json" `
  -d "{\"sessionId\":\"session-test\",\"turn\":\"1\",\"assistantText\":\"接下来可以继续检查插件。\"}"
```

带技能标记的回答会返回 `tool` / `label`，例如：

```json
{"ok":true,"text":"/grill-me 我的需求","source":"rules","tool":"grilling","label":"grill-me","command":"/grill-me"}
```

## 设计取舍

- 用 `conversation.chat.turnTail`：这是 DSH 每轮最终回答下方的 slot，位置天然正确。
- 用 `conversation.composer.dock` 的 `inputActions.setDraft` 填草稿：不伪造发送，不碰会话日志。
- 宿主路由只允许 loopback（127.0.0.1 / ::1），避免被外部网页当成免费模型代理。
- 规则引擎是默认路径；LLM 只做“把已有下一步压成一句”，失败/超时自动回退规则，不阻塞 footer。
- 插件本身由 DSH profile 管理；运行时不写业务数据、不落缓存文件，也不碰 C 盘系统目录。

## 已知限制

- `inputActions.setDraft` 是当前 DSH 公开的 composer 写草稿路径；DSH 大版本升级后如果签名变化，需要重新适配。
- 建议质量取决于回答里是否真的有“下一步”；纯总结、纯完成态的回答不会硬出建议。
- 真实会话的 turn 文本从 `session.eventsSnapshot` 读取（`session.events` 在 DSH 0.2.x 里可能为空）；如果 DSH 改掉这个字段，host 会自动回退，但需要重新适配。
- 客户端只把最终回答正文发给路由；用户原句由 host 从真实 session 回读。如果某个宿主版本读不到 session，工具推荐会退化为“只按助手文本抽句”，这时它不会硬推插件。
- 运行时注入到 user 角色的 `Time sampled...` / `Current runtime context...` 会被 `lib/text.js` 跳过，避免把上下文当用户需求。
- 讨论 footer 自身、模型名、插件/工作流推荐逻辑时（例如“咱俩刚刚没聊生图”“你这次改完查一下”），不会推荐生图/生视频命令；但如果用户在同一句里明确说“帮我跑生图”，仍会推荐。
- 生图/生视频建议只看**用户这句话**，不看助手解释文本；助手自己提到 ComfyUI/H3 不会触发。
- 同一 turn 的 host 结果会按 `session + turn + provider + model + assistantText + userText` 缓存 5 分钟；改了规则并重新加载 host 后，旧 turn 的 footer 可能仍是缓存值，刷新页面或发新 turn 即可。

## 许可证

MIT，见 [LICENSE](LICENSE)。

