# Day 1 分级提示：public DTO

用途：只有在你做 `docs/day-01-public-dto-worksheet.md` 卡住时才看。  
规则：先看提示 1，仍然卡住再看提示 2，最后才看提示 3。

---

## 1. 找不到 `EventDetail`

提示 1：

```text
打开 packages/shared/src/types.ts，搜索 EventDetail。
```

提示 2：

```text
它在 EventListItem 后面，PublicEventDetail 前面。
```

提示 3：

```text
关注 leaderScore 开头的字段，它们大多是内部控制字段。
```

---

## 2. 不知道哪些字段不该公开

提示 1：

```text
问自己：学生查看比分和排名时，真的需要知道这个字段吗？
```

提示 2：

```text
带 Password、Salt、Secret 的字段通常都不是公开展示字段。
```

提示 3：

```text
优先写这三个：leaderScorePasswordHash、leaderScorePasswordSalt、leaderScoreSessionSecret。
```

---

## 3. 找不到学生查看接口

提示 1：

```text
在 apps/api/src/index.ts 搜索 /api/view。
```

提示 2：

```text
这个接口用 viewToken 查赛事。
```

提示 3：

```text
看 response 里 event 字段是怎么生成的。
```

---

## 4. 不理解 `buildPublicEventDetail`

提示 1：

```text
它不是修改原对象，而是重新构造一个新对象。
```

提示 2：

```text
它只挑选允许公开的字段返回。
```

提示 3：

```text
这叫字段白名单：明确允许什么，而不是复制全部后再删除危险字段。
```

---

## 5. 不知道一句话总结怎么写

提示 1：

```text
句子结构：学生端不能拿到 X，因为 X 里有 Y，泄露后可能 Z。
```

提示 2：

```text
X = EventDetail
Y = hash / salt / session secret
Z = 暴露内部权限材料，增加伪造或越权风险
```

提示 3：

```text
你可以先写得很粗糙，Day 2 再改。今天目标不是完美表达，而是建立判断。
```

如果还是写不出来，打开：

```text
docs/day-01-copywork.md
```

只完成里面的仿写练习，不要继续扩大学习范围。

---

## 6. 仍然卡住时问 AI

用这个格式：

```text
我看了 docs/day-01-hints.md，仍然卡在第 X 步。
我已经找到：
我以为：
我不确定：
请你只给我下一步提示，不要替我写答案。
```
