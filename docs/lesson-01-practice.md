# Lesson 01 实操练习：public DTO 与敏感字段泄露

预计用时：30-45 分钟  
目标：不是背概念，而是用当前项目代码证明“公开接口不能返回内部模型”。

---

## 0. 开始前

只打开这 4 个文件：

```text
docs/lesson-01-public-dto-security.md
docs/security-notes.md
packages/shared/src/types.ts
apps/api/src/index.ts
```

不要打开 Lesson 02，不要查一堆资料，不要让 AI 直接替你写。

---

## 1. 找到内部模型和公开模型

看：

```text
packages/shared/src/types.ts:80
packages/shared/src/types.ts:91
```

任务：

1. 在 `docs/security-notes.md` 第 01 篇里写出 `EventDetail` 是什么。
2. 写出 `PublicEventDetail` 是什么。
3. 把两者不同的字段列出来。

你应该能看到：

```text
EventDetail 多了 leaderScoreEnabled、leaderScorePasswordHash、leaderScorePasswordSalt、
leaderScoreExpiresAt、leaderScoreUpdatedAt、leaderScoreSessionSecret。
```

停一下，问自己：

```text
这些字段是给谁用的？
学生查看排名真的需要它们吗？
```

---

## 2. 找到公开接口

看：

```text
apps/api/src/index.ts:1592
```

任务：

1. 找到 `/api/view/:viewToken`。
2. 写下这个接口面向谁。
3. 写下它为什么不能返回完整 `EventDetail`。

提示：

```text
这个接口是学生只读查看端使用的。它没有老师登录要求，所以响应必须更谨慎。
```

---

## 3. 找到脱敏点

看：

```text
apps/api/src/index.ts:1615
apps/api/src/index.ts:2344
```

任务：

1. 找到 `event: buildPublicEventDetail(event)`。
2. 找到 `buildPublicEventDetail` 函数。
3. 写下它返回了哪些字段。
4. 写下它没有返回哪些字段。

你要理解：

```text
这不是随便少写几个字段，而是在做字段白名单。
```

字段白名单的意思是：

```text
只明确返回允许公开的字段。
不是先复制整个对象，再删除几个危险字段。
```

---

## 4. 攻击者视角推演

在 `docs/security-notes.md` 第 01 篇第 4 节，按攻击者视角写。

至少写 3 条：

```text
如果我是攻击者，我拿到这些字段后，可能尝试：
1. 根据 session secret 理解或伪造组长会话 token。
2. 利用 hash/salt 做离线猜测或分析口令强度。
3. 根据 enabled/expiresAt 判断什么时候攻击组长录分入口更合适。
```

你不需要证明攻击一定成功。安全分析里，第一步是识别风险材料。

---

## 5. 迁移到 AI 应用安全

假设未来要加：

```text
AI 赛事总结
```

请回答：

```text
AI 可以看到：
- 赛事名称
- 小组排名
- 比分统计
- 完成场次

AI 不应该看到：
- 老师 token
- 组长口令 hash/salt
- session secret
- 不必要的学生隐私字段

AI 输出不能直接：
- 修改比分
- 修改排名
- 恢复备份
- 生成不经确认的管理操作
```

重点是把 Web 安全原则迁移出去：

```text
公开接口要脱敏
AI 输入也要脱敏
```

---

## 6. 自评分

在 `docs/security-notes.md` 第 01 篇最后给自己打分。

最低目标：3 分。  
达到 3 分就发给 AI 审查。  
不要为了满分拖延。

---

## 7. 发给 AI 审查

写完后，把这段发给 AI：

```text
请从信息安全专业视角审查我的 public DTO 笔记：
1. 有没有理解错误？
2. 有没有遗漏攻击路径？
3. 有没有能迁移到 AI 应用安全的原则？
4. 请不要直接重写，先指出问题和改进建议。
```

---

## 8. 完成标准

你完成这份练习后，应该能口头说出：

```text
这个项目的学生查看接口不能返回 EventDetail，因为 EventDetail 是内部模型，
里面包含组长口令 hash/salt 和 session secret。后端用 buildPublicEventDetail
做字段白名单，只返回 PublicEventDetail 需要的公开字段。未来做 AI 赛事总结时，
给模型的数据也应该按 public DTO 思路做最小化和脱敏。
```

能说出这段话，就可以进入 Lesson 02。
