# Day 1 练习纸：找到 public DTO 的代码证据

用时：30-45 分钟  
目标：只做一件事，找到代码证据并写下自己的第一版理解。

---

## 1. 今日只打开这些文件

```text
docs/day-01-public-dto-worksheet.md
packages/shared/src/types.ts
apps/api/src/index.ts
docs/security-notes.md
```

不要打开 Lesson 02。不要让 AI 替你填答案。

如果卡住，再打开：

```text
docs/day-01-hints.md
```

---

## 2. 打勾清单

完成一个勾一个。

```text
[ ] 我找到了 packages/shared/src/types.ts:80 附近的 EventDetail
[ ] 我找到了 packages/shared/src/types.ts:91 附近的 PublicEventDetail
[ ] 我找到了 apps/api/src/index.ts:1592 附近的 /api/view/:viewToken
[ ] 我找到了 apps/api/src/index.ts:1615 附近的 buildPublicEventDetail(event)
[ ] 我找到了 apps/api/src/index.ts:2344 附近的 buildPublicEventDetail 函数
[ ] 我在 docs/security-notes.md 第 01 篇写下了至少 3 个不该公开的字段
[ ] 我写下了一句“为什么学生端不能拿到 EventDetail”
[ ] 我准备按 docs/day-01-submit-template.md 提交给 AI 审查
```

---

## 3. 代码证据记录

### 3.1 `EventDetail`

位置：

```text
packages/shared/src/types.ts:80
```

我看到的敏感字段：

```text
1.
2.
3.
4.
5.
```

我认为 `EventDetail` 是：

```text

```

### 3.2 `PublicEventDetail`

位置：

```text
packages/shared/src/types.ts:91
```

我看到它保留的字段：

```text
1.
2.
3.
```

我认为 `PublicEventDetail` 是：

```text

```

### 3.3 学生查看接口

位置：

```text
apps/api/src/index.ts:1592
```

这个接口面向谁？

```text

```

为什么这个接口不能返回完整 `EventDetail`？

```text

```

### 3.4 脱敏函数

位置：

```text
apps/api/src/index.ts:2344
```

`buildPublicEventDetail` 返回了哪些字段？

```text

```

`buildPublicEventDetail` 没有返回哪些字段？

```text

```

---

## 4. 一句话总结

用你自己的话写，不要追求正式：

```text
学生查看接口不能返回 EventDetail，因为：

```

---

## 5. 今日最低完成标准

满足这 3 条就可以停：

```text
[ ] 我能找到 5 个代码位置
[ ] 我能写出 3 个不该公开的字段
[ ] 我能用一句话解释为什么学生端不能拿到 EventDetail
```

今天不要追求完美。Day 2 再继续补攻击路径。

完成后，打开：

```text
docs/day-01-submit-template.md
```

把你的答案发给 AI 审查。注意：让 AI 指出问题和提示方向，不要让 AI 直接替你重写。

---

## 6. 如果卡住了，问 AI 的方式

不要问：

```text
帮我写答案。
```

要问：

```text
我在 Day 1 练习中卡在第 X 步。
我已经找到的代码是：
我的理解是：
请你提示我下一步该看哪里，不要直接替我填写答案。
```
