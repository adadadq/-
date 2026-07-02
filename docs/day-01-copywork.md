# Day 1 仿写练习：把安全判断说出口

用途：当你已经看懂一点，但写不出自己的话时，打开这个文件。

规则：只仿写，不扩展。不要继续看 Lesson 02。

---

## 1. 先读这个判断链

```text
字段名
  -> 它属于什么安全材料
  -> 泄露后攻击者多了什么能力
  -> 公开接口为什么不能返回它
```

例子：

```text
leaderScoreSessionSecret
  -> 会话签名相关材料
  -> 攻击者可能尝试伪造会话或冒充组长
  -> 学生查看接口不能返回它
```

---

## 2. 三个字段的最小理解

```text
leaderScorePasswordHash：
不是明文密码，但泄露后可能被攻击者用于离线猜测密码。

leaderScorePasswordSalt：
单独不是密码，但它和 hash 一起泄露，会让攻击者拥有完整的密码校验材料。

leaderScoreSessionSecret：
和组长录分会话签名有关，泄露后可能被攻击者用于伪造会话或冒充组长。
```

---

## 3. 你现在只改写这一句

先看标准骨架：

```text
学生查看接口不能返回 EventDetail，因为 EventDetail 里包含 A、B、C，
这些字段和 D 有关，泄露后可能导致 E，所以后端应该只返回 PublicEventDetail。
```

把 A-E 换成你自己的词：

```text
A =
B =
C =
D =
E =
```

可选词：

```text
leaderScorePasswordHash
leaderScorePasswordSalt
leaderScoreSessionSecret
密码校验
会话签名
离线破解
伪造会话
冒充组长
```

---

## 4. 写出你的第一版

不要追求专业，先写得出来：

```text
学生查看接口不能返回 EventDetail，因为：

```

---

## 5. 写完后发给 AI

```text
这是我的 Day 1 仿写版：

学生查看接口不能返回 EventDetail，因为：

请你只审查这句话：
1. 字段是否选对
2. 风险是否说清楚
3. 有没有把内部模型和公开 DTO 的边界说清楚
不要直接替我重写，先指出问题。
```
