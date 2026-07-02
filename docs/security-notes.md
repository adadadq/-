# 安全学习笔记

用途：这里不是正式报告，而是你的安全训练本。每一篇只研究一个小问题，先自己写判断，再让 AI 审查。

---

## 01：为什么公开接口不能返回内部模型

日期：2026-06-28  
对应文件：

- `packages/shared/src/types.ts`
- `apps/api/src/index.ts`
- `apps/web/src/api/client.ts`

建议先看这些位置：

| 文件 | 位置 | 看什么 |
|---|---:|---|
| `packages/shared/src/types.ts` | 80 行附近 | `EventDetail` |
| `packages/shared/src/types.ts` | 91 行附近 | `PublicEventDetail` |
| `apps/api/src/index.ts` | 1592 行附近 | `/api/view/:viewToken` |
| `apps/api/src/index.ts` | 1615 行附近 | `buildPublicEventDetail(event)` |
| `apps/api/src/index.ts` | 2344 行附近 | `buildPublicEventDetail` 函数 |

### 1. 当前项目有哪些角色？

先自己写：

- 老师：
- 组长：
- 普通学生：

### 2. 哪些接口是公开的？

先自己找，不确定可以写“不确定”：

- 学生查看端：
- 组长公开状态：
- 健康检查：
- 其他：

### 3. `EventDetail` 里有哪些字段不该给学生端？

把字段名抄下来，并写一句为什么：

| 字段 | 为什么不该公开 |
|---|---|
| `leaderScorePasswordHash` | 和组长录分密码校验有关，泄露后可能帮助攻击者离线猜测密码 |
| `leaderScorePasswordSalt` | 和 hash 配合使用，泄露后会让攻击者拥有更完整的密码校验材料 |
| `leaderScoreSessionSecret` | 和组长录分会话签名有关，泄露后可能被用于伪造会话或冒充组长 |
| `leaderScoreEnabled` |  |
| `leaderScoreExpiresAt` |  |

### 4. 如果这些字段泄露，可能造成什么后果？

先按攻击者视角写：

```text
如果我是攻击者，我拿到这些字段后，可能尝试：
1. 用 hash 和 salt 做离线密码猜测。
2. 尝试伪造组长录分会话。
3. 冒充组长修改或提交比分。
```

### 5. `PublicEventDetail` 保留了哪些字段？为什么这些字段可以公开？

写你的理解：

```text
PublicEventDetail 保留：

这些字段可以公开，因为：
```

### 6. 当前项目是如何防护的？

你需要在代码里找证据：

```text
我找到的函数或接口：
/api/view/:viewToken
buildPublicEventDetail(event)

它做了什么：
学生查看接口没有直接返回 EventDetail，而是通过 buildPublicEventDetail 做字段白名单，只返回 PublicEventDetail 里的公开字段。
```

### 7. 这个原则如何迁移到 AI 应用安全？

假设以后要加“AI 赛事总结”，回答：

```text
AI 可以看到：
比赛名称、选手、分组、比分、排名、赛程等生成赛事总结所需的公开业务数据。

AI 不应该看到：
leaderScorePasswordHash
leaderScorePasswordSalt
leaderScoreSessionSecret
这些字段和密码校验、会话签名有关，不属于赛事总结需要的上下文。

AI 输出不能直接：
修改比分、创建会话、暴露内部字段、生成可用于登录或伪造身份的内容。
AI 输出可能幻觉，也可能被 prompt injection 影响。数据库和比分属于系统的权威状态，必须经过后端权限校验、人工确认和审计记录后才能修改。AI 可以提供建议或草稿，但不能直接执行高权限操作。

需要记录的日志：
AI 总结使用了哪些数据范围、谁触发了总结、模型输出是否经过人工确认、是否发生敏感字段过滤。
```

我写下的 AI 迁移判断：

```text
如果以后做 AI 赛事总结，我认为 AI 不应该看到这 3 个字段：
1. leaderScorePasswordHash
2. leaderScorePasswordSalt
3. leaderScoreSessionSecret

原因：
这些字段和密码校验、会话签名有关。AI 赛事总结只需要比赛、选手、比分、排名等公开业务数据，不需要接触身份验证材料。把这些字段放进模型上下文会扩大泄露面，也可能被 prompt injection 或日志泄露带出去。
```

我写下的第二条 AI 安全判断：

```text
AI 赛事总结的输出不能直接写入数据库或修改比分，因为 AI 输出可能幻觉，也可能被 prompt injection 影响。数据库和比分属于系统的权威状态，必须经过后端权限校验、人工确认和审计记录后才能修改。AI 可以提供建议或草稿，但不能直接执行高权限操作。
```

本课沉淀出的两条 AI 安全原则：

```text
1. 上下文最小化：模型只看完成任务所需的最少数据，不接触密码、会话、权限相关材料。
2. 输出不可信：AI 输出只能作为建议或草稿，不能直接写库、改比分或触发高权限操作。
```

### 8. 我现在仍然不懂的问题

把问题列出来，不要装懂：

1.
2.
3.

### 9. 给 AI 审查时使用的提示词

```text
请从信息安全专业视角审查我的 public DTO 笔记：
1. 有没有理解错误？
2. 有没有遗漏攻击路径？
3. 有没有能迁移到 AI 应用安全的原则？
4. 请不要直接重写，先指出问题和改进建议。
```

### 10. 自评分

| 分数 | 我是否达到 |
|---:|---|
| 1 分：能找到 `EventDetail` 和 `PublicEventDetail` |  |
| 2 分：能指出 hash、salt、session secret 不该公开 |  |
| 3 分：能说明泄露后的攻击后果 |  |
| 4 分：能解释 `buildPublicEventDetail` 的字段白名单 |  |
| 5 分：能迁移到 AI 赛事总结的数据最小化 |  |

我的当前分数：

```text

```

---

## 02：鉴权 vs 授权

日期：  
对应文件：

- `apps/api/src/index.ts`
- `apps/web/src/api/client.ts`

### 1. 我如何理解 Authentication？

先用自己的话写，不要抄定义：

```text
Authentication 是：
在当前项目里的例子：
```

### 2. 我如何理解 Authorization？

先用自己的话写：

```text
Authorization 是：
在当前项目里的例子：
```

### 3. 当前项目有哪些身份和权限？

| 身份 | 如何证明身份 | 能做什么 | 不能做什么 |
|---|---|---|---|
| 老师 |  |  |  |
| 组长 |  |  |  |
| 普通学生 |  |  |  |

### 4. 老师登录相关代码在哪里？

你需要找证据：

```text
老师登录接口：
老师 token 签发函数：
老师 token 校验函数：
管理端统一保护中间件：
```

### 5. 组长登录和授权相关代码在哪里？

你需要找证据：

```text
组长登录接口：
组长 token 校验函数：
组长是否能改某场比赛的判断函数：
```

### 6. 如果只靠前端隐藏按钮，会有什么风险？

按攻击者视角写：

```text
攻击者可能：
1.
2.
3.
```

### 7. 这个原则如何迁移到 AI Agent 工具权限？

假设以后有一个 AI 助手能调用“修改比分”“导出赛事”“恢复备份”等工具：

```text
AI 可以建议：

AI 不能直接：

工具调用前必须检查：

高风险操作需要：

日志应该记录：
```

### 8. 我现在仍然不懂的问题

1.
2.
3.

### 9. 给 AI 审查时使用的提示词

```text
请从信息安全专业视角审查我的鉴权/授权笔记：
1. 我有没有混淆 Authentication 和 Authorization？
2. 我有没有漏掉越权攻击路径？
3. 我对“前端限制不是安全边界”的理解是否正确？
4. 这个原则迁移到 AI Agent 工具调用时还缺什么？
请先指出问题，不要直接重写。
```
