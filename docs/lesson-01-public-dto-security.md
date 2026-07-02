# Lesson 01：公开接口为什么不能返回内部模型

日期：2026-06-27  
学习目标：从当前网球计分项目出发，理解 public DTO、敏感字段泄露、权限边界，并把这个安全原则迁移到未来 AI 应用。

---

## 1. 这节课为什么重要

你是信息安全专业，以后想往 AI 和安全方向走。第一课不应该先学“模型怎么训练”，而应该先学会一个最基础也最常见的应用安全问题：

> 外部用户能看到的数据，必须和系统内部真实存储的数据分开。

在 Web 项目里，这叫 public DTO、serializer、response schema。  
在 AI 应用里，这会变成：给模型看的数据、给用户看的数据、给工具调用看的数据，都不能直接等于系统内部数据。

如果这个边界没建立好，后面做 AI 检索、AI 总结、Agent 工具调用时，很容易把密钥、口令、内部备注、管理字段、隐私数据送出去。

---

## 2. 当前项目里的真实证据

你先看这个文件：

```text
packages/shared/src/types.ts
```

重点看两个类型：

```ts
export interface EventDetail extends EventSummary {
  scoringRule: ScoringRule;
  viewToken: string;
  leaderScoreEnabled: boolean;
  leaderScorePasswordHash: string;
  leaderScorePasswordSalt: string;
  leaderScoreExpiresAt: string | null;
  leaderScoreUpdatedAt: string | null;
  leaderScoreSessionSecret: string;
}

export interface PublicEventDetail extends EventSummary {
  scoringRule: ScoringRule;
  viewToken: string;
}
```

`EventDetail` 是内部模型，老师端和后端需要。  
`PublicEventDetail` 是公开模型，学生查看端和组长公开状态只应该拿到它。

你再看 API：

```text
apps/api/src/index.ts
```

搜索：

```text
/api/view/:viewToken
toPublicEvent
leaderScoreSessionSecret
```

建议按这些位置读：

| 文件 | 位置 | 你要看什么 |
|---|---:|---|
| `packages/shared/src/types.ts` | 80 行附近 | `EventDetail` 的内部字段 |
| `packages/shared/src/types.ts` | 91 行附近 | `PublicEventDetail` 只保留公开字段 |
| `apps/api/src/index.ts` | 1592 行附近 | 学生只读接口 `/api/view/:viewToken` |
| `apps/api/src/index.ts` | 1615 行附近 | 响应里调用 `buildPublicEventDetail(event)` |
| `apps/api/src/index.ts` | 2344 行附近 | `buildPublicEventDetail` 如何挑字段 |

你的任务不是立刻改代码，而是回答：

1. 哪些字段是内部控制字段？
2. 哪些字段是公开展示字段？
3. 如果公开接口返回错了，会发生什么？

---

## 3. 你要学到的安全概念

### 3.1 Authentication vs Authorization

Authentication：你是谁。  
Authorization：你能做什么。

在这个项目里：

- 老师登录：Authentication。
- 老师能创建赛事、导入名单、恢复备份：Authorization。
- 组长用学号 + 课堂口令登录：Authentication。
- 组长只能录本组比分：Authorization。
- 学生只读查看：几乎没有身份校验，但必须严格限制能看到的数据。

### 3.2 Least Privilege 最小权限

用户只应该拿到完成当前任务所需的最少数据。

学生查看排名，不需要：

- 组长口令 hash。
- 组长口令 salt。
- session secret。
- 内部管理状态。

AI 赛事总结，也不应该默认拿到：

- 管理端 token。
- 老师密码相关字段。
- 组长口令相关字段。
- 不必要的学生隐私字段。

### 3.3 Sensitive Information Disclosure 敏感信息泄露

这既是传统 Web 安全问题，也是 AI 应用安全问题。

在 OWASP LLM Top 10 2025 里，Sensitive Information Disclosure 是重要风险之一。对你来说，迁移方式是：

```text
Web 公开接口不能泄露内部模型
  -> AI 输入上下文不能包含无关敏感数据
  -> AI 输出不能泄露系统提示、内部字段、隐私数据
```

---

## 4. 动手练习

打开并填写：

```text
docs/security-notes.md
```

你先不要让 AI 替你写。你自己写完后，再让 AI 审查。

建议你按这个顺序做：

1. 打开 `packages/shared/src/types.ts`，手动找出 `EventDetail` 和 `PublicEventDetail`。
2. 打开 `apps/api/src/index.ts`，搜索 `toPublicEvent`。
3. 打开 `apps/web/src/api/client.ts`，搜索 `getViewerEvent`。
4. 在 `docs/security-notes.md` 写下你的理解。
5. 用下面的审查提示词让我帮你看。

---

## 5. 审查提示词

写完笔记后，把下面这段发给我：

```text
请从信息安全专业视角审查我的 public DTO 笔记：
1. 有没有理解错误？
2. 有没有遗漏攻击路径？
3. 有没有能迁移到 AI 应用安全的原则？
4. 请不要直接重写，先指出问题和改进建议。
```

---

## 6. 这节课和 AI 安全的连接

如果以后你给这个项目加“AI 分析赛事数据”，你必须先问：

1. AI 需要哪些字段才能生成总结？
2. AI 不应该看到哪些字段？
3. AI 输出是否可能泄露原始输入？
4. AI 输出能不能直接写回数据库？
5. 如果用户在赛事名称或学生姓名里写恶意提示词，会不会影响 AI？

这就是从 Web 安全走向 AI 应用安全的桥。

你不是在学一个孤立知识点，而是在建立一条安全思维：

```text
公开接口要脱敏
  -> AI 输入要最小化
  -> AI 输出要审查
  -> AI 工具调用要限权
  -> AI 行为要记录和可回滚
```

---

## 7. 完成本课的标准

完成本课不需要写代码。你只需要做到：

- 能说清 `EventDetail` 和 `PublicEventDetail` 的区别。
- 能说清泄露 `leaderScoreSessionSecret` 的风险。
- 能说清为什么 public DTO 不是“多此一举”。
- 能把这个原则迁移到 AI 赛事总结功能。
- 写完 `docs/security-notes.md` 的第一篇。

当你能做到这些，你就不是在“背安全名词”，而是在用真实项目训练安全判断力。

---

## 8. 自查评分表

写完 `docs/security-notes.md` 第 01 篇后，给自己打分。不要追求一次满分，先诚实。

| 分数 | 标准 |
|---:|---|
| 1 分 | 能找到 `EventDetail` 和 `PublicEventDetail`，但还说不清风险 |
| 2 分 | 能指出 hash、salt、session secret 不该公开 |
| 3 分 | 能说明泄露后可能导致伪造 token、越权改分或分析内部状态 |
| 4 分 | 能找到 `buildPublicEventDetail` 并解释它如何做字段白名单 |
| 5 分 | 能把 public DTO 原则迁移到 AI 赛事总结：AI 输入最小化、输出不写库、敏感字段不进上下文 |

达到 3 分就可以发给 AI 审查。  
达到 5 分，才算这一课真正吃透。
