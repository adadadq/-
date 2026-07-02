# Week 01 学习计划：从 public DTO 到鉴权/授权

周期：7 天  
每日建议：60-90 分钟  
目标：用当前网球计分项目建立第一批安全判断力，不追求学很多，只追求学透两个主题。

---

## 本周只学两个问题

1. 公开接口为什么不能返回内部模型？
2. 登录了是否就代表有权限做所有事？

对应课程：

- Lesson 01：Public DTO 与敏感字段泄露。
- Lesson 02：Authentication vs Authorization。

不要新增其他主题。尤其不要在本周开始学模型训练、Agent 框架或渗透工具。

---

## Day 1：读 Lesson 01，找到代码证据

材料：

- `docs/day-01-public-dto-worksheet.md`
- `docs/lesson-01-public-dto-security.md`
- `docs/lesson-01-practice.md`

代码：

- `packages/shared/src/types.ts:80`
- `packages/shared/src/types.ts:91`
- `apps/api/src/index.ts:1592`
- `apps/api/src/index.ts:1615`
- `apps/api/src/index.ts:2344`

任务：

1. 找到 `EventDetail`。
2. 找到 `PublicEventDetail`。
3. 找到 `/api/view/:viewToken`。
4. 找到 `buildPublicEventDetail`。
5. 在纸上或笔记里写一句：为什么学生端不能拿到 `EventDetail`。

完成标准：

```text
我能指出这几个代码位置，并能说出每个位置在做什么。
```

---

## Day 2：填写 Lesson 01 笔记

材料：

- `docs/security-notes.md`

任务：

1. 填写第 01 篇的第 1-6 节。
2. 至少写出 3 个不该公开的字段。
3. 至少写出 2 条攻击者可能利用这些字段的方向。

完成标准：

```text
docs/security-notes.md 第 01 篇至少达到自评分 3 分。
```

---

## Day 3：把 Lesson 01 迁移到 AI 安全

材料：

- `docs/lesson-01-review-rubric.md`
- `docs/security-notes.md`

任务：

1. 填写第 01 篇第 7 节：如何迁移到 AI 应用安全。
2. 回答“AI 赛事总结可以看什么、不该看什么、不能直接做什么”。
3. 按 `docs/lesson-01-review-rubric.md` 自评。
4. 把笔记发给 AI 审查。

完成标准：

```text
AI 审查后，你能说出自己哪里理解对了、哪里需要修改。
```

---

## Day 4：读 Lesson 02，区分鉴权和授权

材料：

- `docs/lesson-02-authn-authz-security.md`

代码：

- `apps/api/src/index.ts`
- `apps/web/src/api/client.ts`

任务：

1. 找到老师登录接口。
2. 找到 teacher token 签发和校验。
3. 找到管理端统一保护中间件。
4. 找到组长登录接口。
5. 找到组长是否能改比赛的判断函数。

完成标准：

```text
我能解释 Authentication 是“证明你是谁”，Authorization 是“判断你能做什么”。
```

---

## Day 5：填写 Lesson 02 笔记

材料：

- `docs/security-notes.md`

任务：

1. 填写第 02 篇第 1-6 节。
2. 画出老师、组长、普通学生的身份和权限表。
3. 写出“只靠前端隐藏按钮”的风险。

完成标准：

```text
我能用项目里的老师端和组长端说明鉴权/授权的区别。
```

---

## Day 6：迁移到 AI Agent 工具权限

材料：

- `docs/security-notes.md`
- `docs/lesson-02-authn-authz-security.md`

任务：

1. 填写第 02 篇第 7 节。
2. 假设未来有 AI 助手能调用“修改比分、导出赛事、恢复备份”工具。
3. 写出 AI 可以建议什么、不能直接做什么、工具调用前必须检查什么。

完成标准：

```text
我能解释：AI Agent 不能因为“会思考”就获得老师权限。
```

---

## Day 7：周复盘

任务：

1. 用 10 分钟复述 Lesson 01。
2. 用 10 分钟复述 Lesson 02。
3. 写一段本周复盘：

```text
本周我真正理解了：

我仍然不懂：

我能迁移到下一个项目的原则：

我下周要练的安全主题：
```

完成标准：

```text
你能不用看文档，说出 public DTO、鉴权、授权三者的区别和关系。
```

---

## 本周禁止事项

- 不新增 AI 功能。
- 不大规模重构项目。
- 不跳到 Lesson 03。
- 不让 AI 直接替你填笔记。
- 不把“看完文档”当作完成。

---

## 本周通过标准

满足以下 4 条，就算 Week 01 通过：

1. `docs/security-notes.md` 第 01 篇已填写并审查。
2. `docs/security-notes.md` 第 02 篇已填写初稿。
3. 能解释 public DTO 和敏感字段泄露。
4. 能解释 Authentication 和 Authorization，并能迁移到 AI Agent 工具权限。
