# 学习进度面板：AI + 安全方向

日期：2026-06-27  
用途：每次学习前先打开这份文件，只看“当前任务”。不要同时打开太多资料。

如果你只想知道今天做什么，先看：

```text
docs/START-HERE.md
```

如果你想知道自己学到哪里了，看：

```text
docs/learning-progress.md
```

---

## 1. 当前主线

```text
真实 Web 系统工程能力
  -> Web 安全与应用安全
  -> AI 应用安全
  -> AI 红队 / Agent 安全
```

你现在的位置：

```text
第 1 阶段：读懂当前项目的安全边界
```

当前阶段不要做：

- 不急着训练模型。
- 不急着学一堆 Agent 框架。
- 不急着上渗透工具乱扫。
- 不急着重构整个项目。

当前阶段只做：

- 看懂角色。
- 看懂数据。
- 看懂公开接口和内部模型的区别。
- 看懂“前端限制”和“后端安全校验”的区别。

---

## 2. 当前任务

### Lesson 01：公开接口为什么不能返回内部模型

学习材料：

- [Week 01 学习计划](week-01-study-plan.md)
- [Day 1 练习纸](day-01-public-dto-worksheet.md)
- [Day 1 仿写练习](day-01-copywork.md)
- [Day 1 提交模板](day-01-submit-template.md)
- [Lesson 01：公开接口为什么不能返回内部模型](lesson-01-public-dto-security.md)
- [Lesson 01 实操练习](lesson-01-practice.md)
- [Lesson 01 审查标准](lesson-01-review-rubric.md)
- [安全学习笔记模板](security-notes.md)

要看的代码：

- `packages/shared/src/types.ts`
- `apps/api/src/index.ts`
- `apps/web/src/api/client.ts`

你要完成：

1. 填写 `docs/security-notes.md` 的第 01 篇。
2. 完成 `docs/lesson-01-practice.md` 的 30-45 分钟练习。
3. 能解释 `EventDetail` 和 `PublicEventDetail` 的区别。
4. 能解释泄露 `leaderScoreSessionSecret` 可能造成什么风险。
5. 能把这个原则迁移到未来的“AI 赛事总结”功能。

完成证据：

```text
docs/security-notes.md 第 01 篇已填写
```

完成后，把这段发给 AI：

```text
请按 docs/lesson-01-review-rubric.md 审查我的 Lesson 01 笔记。
请给出：
1. 总分和分项得分
2. 我理解正确的地方
3. 我理解错误或不严谨的地方
4. 我遗漏的攻击路径
5. 我可以如何迁移到 AI 应用安全
不要直接替我重写全文。
```

---

## 3. 之后的课程顺序

| 顺序 | 主题 | 核心问题 | 状态 |
|---|---|---|---|
| Lesson 01 | Public DTO 与敏感字段泄露 | 为什么公开接口不能返回内部模型 | 进行中 |
| Lesson 02 | 鉴权 vs 授权 | 登录了是否就代表能做所有事 | 已准备 |
| Lesson 03 | 水平越权与组长录分 | 组长为什么只能录本组比分 | 待开始 |
| Lesson 04 | 导入导出安全 | 外部 JSON 和导出包为什么危险 | 待开始 |
| Lesson 05 | 日志、备份与审计 | 出问题后如何追踪和回滚 | 待开始 |
| Lesson 06 | AI 赛事总结威胁建模 | AI 能看什么、不能做什么 | 待开始 |
| Lesson 07 | Prompt Injection 入门 | 用户输入如何污染 AI 行为 | 待开始 |
| Lesson 08 | AI 输出不可信 | 为什么 AI 输出不能直接写库 | 待开始 |
| Lesson 09 | Agent 工具权限 | AI 调工具为什么必须限权 | 待开始 |
| Lesson 10 | AI 安全测试报告 | 如何写复现、影响、修复建议 | 待开始 |

---

## 4. 每天学习节奏

每天 60-90 分钟，按这个顺序：

1. 读 10 分钟讲义。
2. 看 20 分钟相关代码。
3. 写 20 分钟安全笔记。
4. 用 10 分钟列出不懂的问题。
5. 发给 AI 审查，而不是让 AI 代写。

如果当天很累，只做第 1-3 步也可以。

---

## 5. 判断自己有没有学到

不要用“我看完了”判断学习完成。用下面这些问题判断：

```text
我能不能不用看文档，解释这个安全问题？
我能不能指出代码里哪一段在防护它？
我能不能说出如果没有这段防护会怎样？
我能不能把这个原则迁移到 AI 应用？
我能不能设计一个测试证明它没出问题？
```

五个问题能答出三个，算初步学会。  
五个都能答出，才算吃透。

---

## 6. 学习时怎么问 AI

错误问法：

```text
这个项目有什么安全问题？
我该怎么学？
帮我总结一下。
```

推荐问法：

```text
我认为这里的安全风险是：
1.
2.
3.

我在代码里找到的防护是：
1.
2.

请你审查我的判断，不要直接替我重写。
```

你的目标不是少用 AI，而是让 AI 变成审查者、教练和对手，而不是替你思考的人。

---

## 7. 下一课预告

Lesson 02 已经准备好：

- [Lesson 02：鉴权 vs 授权](lesson-02-authn-authz-security.md)
- 笔记位置：`docs/security-notes.md` 的第 02 篇

但请注意：Lesson 01 没填完之前，不要跳到 Lesson 02。学习顺序是为了帮你建立安全判断链路，不是为了堆资料。
