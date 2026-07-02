# 学习进度记录

用途：记录你真正完成了什么，而不是看了多少资料。每次学习后只填 3-5 行即可。

---

## 当前状态

| 项目 | 状态 |
|---|---|
| 当前周 | Week 01 |
| 当前任务 | Day 1：找到 public DTO 的代码证据 |
| 当前主线 | Web 工程基础 -> Web 安全 -> AI 应用安全 |
| 当前禁止事项 | 不跳 Lesson 02，不新增 AI 功能，不让 AI 代写笔记 |

---

## 课程进度

| 课程 | 主题 | 状态 | 自评分 | AI 审查结果 |
|---|---|---|---:|---|
| Lesson 01 | Public DTO 与敏感字段泄露 | 进行中 | 9/10 | 已审查 public DTO、上下文最小化、AI 输出不可信 |
| Lesson 02 | 鉴权 vs 授权 | 未开始 | 0/10 | 未审查 |
| Lesson 03 | 水平越权与组长录分 | 未开始 | 0/10 | 未审查 |
| Lesson 04 | 导入导出安全 | 未开始 | 0/10 | 未审查 |
| Lesson 05 | 日志、备份与审计 | 未开始 | 0/10 | 未审查 |
| Lesson 06 | AI 赛事总结威胁建模 | 未开始 | 0/10 | 未审查 |

---

## 每次学习后记录

### 记录模板

```text
日期：
学习内容：
我找到的代码证据：
我写下的安全判断：
我仍然不懂：
下一步：
```

### 2026-06-27

```text
日期：2026-06-27
学习内容：准备 AI + 安全方向学习路线和 Lesson 01 材料
我找到的代码证据：待自己完成 Day 1 练习后填写
我写下的安全判断：待填写
我仍然不懂：待填写
下一步：完成 docs/day-01-public-dto-worksheet.md 的最低标准
```

### 2026-06-28

```text
日期：2026-06-28
学习内容：Day 1：公开接口不能返回内部模型
我找到的代码证据：
- packages/shared/src/types.ts:80 EventDetail
- packages/shared/src/types.ts:91 PublicEventDetail
- apps/api/src/index.ts:1592 /api/view/:viewToken
- apps/api/src/index.ts:1615 buildPublicEventDetail(event)
- apps/api/src/index.ts:2344 buildPublicEventDetail
我写下的安全判断：
学生查看接口不能返回 EventDetail，因为 EventDetail 里有 leaderScorePasswordHash、leaderScorePasswordSalt、leaderScoreSessionSecret，这些字段和密码校验、会话签名有关，泄露后可能导致离线破解、伪造会话或冒充组长。
AI 审查结果：8/10。字段和风险方向正确；需要补充 PublicEventDetail 字段白名单和数据最小化原则。
我仍然不懂：AI 赛事总结场景里，哪些字段不能给模型还需要自己列一遍。
下一步：完成 AI 迁移练习：AI 不能直接看到哪些字段，为什么。
```

```text
AI 迁移练习：
如果以后做 AI 赛事总结，AI 不应该看到 leaderScorePasswordHash、leaderScorePasswordSalt、leaderScoreSessionSecret。
原因：这些字段和密码校验、会话签名有关。AI 赛事总结只需要比赛、选手、比分、排名等公开业务数据，不需要接触身份验证材料。把这些字段放进模型上下文会扩大泄露面，也可能被 prompt injection 或日志泄露带出去。
AI 审查结果：8.5/10。已经抓住“上下文最小化”和“敏感字段不进模型上下文”；下一步需要能说出 AI 输出不能直接写库或触发高权限操作。
```

```text
AI 输出不可信练习：
AI 赛事总结的输出不能直接写入数据库或修改比分，因为 AI 输出可能幻觉，也可能被 prompt injection 影响。数据库和比分属于系统的权威状态，必须经过后端权限校验、人工确认和审计记录后才能修改。AI 可以提供建议或草稿，但不能直接执行高权限操作。
AI 审查结果：9/10。已经抓住“AI 输出是不可信输入，不能直接变成系统状态”。下一步收尾：补全 PublicEventDetail 保留字段，并用一句话解释字段白名单。
```

---

## 什么时候可以进入下一课

Lesson 01 进入 Lesson 02 的条件：

```text
[ ] docs/day-01-public-dto-worksheet.md 最低标准已完成
[ ] docs/security-notes.md 第 01 篇已填写
[ ] 按 docs/lesson-01-review-rubric.md 自评至少 6/10
[x] AI 已经审查过第一句安全判断
[x] 你能用自己的话初步解释 public DTO 和敏感字段泄露
[x] 你能把这个原则迁移到 AI 赛事总结的数据最小化
[x] 你能说出 AI 输出为什么不能直接写库或触发高权限操作
[ ] 你能补全 PublicEventDetail 保留字段，并解释字段白名单
```

如果以上没有完成，不进入 Lesson 02。
