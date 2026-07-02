# Lesson 02：鉴权 vs 授权

日期：2026-06-27  
学习目标：从当前网球计分项目出发，理解 Authentication、Authorization、最小权限、后端强校验，并把这些概念迁移到未来 AI Agent 工具调用安全。

---

## 1. 这节课解决什么困惑

很多初学者会把“登录了”和“有权限”混在一起。

实际上：

```text
Authentication：证明你是谁
Authorization：判断你能做什么
```

中文可以粗略记成：

- 鉴权 / 身份认证：你是不是老师、你是不是这个组长。
- 授权 / 权限控制：你能不能创建赛事、能不能录这场比分、能不能恢复备份。

这两个概念如果混乱，Web 系统会出现越权；AI Agent 系统会出现“模型拿到过大的工具权限”。

---

## 2. 当前项目里的三个身份

| 身份 | 如何证明身份 | 能做什么 | 不能做什么 |
|---|---|---|---|
| 老师 | 老师账号密码登录后拿到 teacher token | 创建赛事、导入名单、分组、排赛、录分、导出、备份恢复 | 不应该把 token 暴露给学生端或 AI |
| 组长 | 学号 + 课堂口令登录后拿到 leader token | 录入自己小组的比分 | 不能录其他小组，不能修改名单或分组 |
| 普通学生 | 通过只读链接访问 | 查看分组、赛程、比分、排名 | 不能写入任何数据，不能看到内部密钥字段 |

这三个身份对应三种不同安全边界。你以后做任何项目，都先画这张表。

---

## 3. 代码里的证据

### 3.1 老师登录：证明“你是老师”

看：

```text
apps/api/src/index.ts
```

搜索：

```text
/api/auth/login
signTeacherSession
requireTeacherSessionFromRequest
```

老师登录流程大致是：

```text
输入账号密码
  -> 后端校验账号密码
  -> 后端签发 teacher token
  -> 前端后续请求带 Authorization: Bearer <token>
  -> 后端校验 token 签名和过期时间
```

对应代码点：

```ts
app.post("/api/auth/login", ...)
signTeacherSession(...)
requireTeacherSessionFromRequest(...)
```

这叫 Authentication。

### 3.2 管理端统一保护：不是公开接口就必须有老师 token

看：

```ts
app.use("/api", requireTeacherAuthForManagement);
```

以及：

```ts
function isPublicApiPath(pathname: string): boolean {
  return (
    pathname === "/health" ||
    pathname === "/network-info" ||
    pathname === "/auth/status" ||
    pathname === "/auth/login" ||
    pathname.startsWith("/view/") ||
    pathname.startsWith("/leader-score/")
  );
}
```

这里的意思是：

- `/api/auth/login` 可以公开，因为没登录前必须能登录。
- `/api/view/*` 可以公开，因为学生查看端不需要老师登录。
- `/api/leader-score/*` 可以公开进入自己的认证流程，因为组长不是老师。
- 其他管理端 API 默认要老师 token。

这就是一个常见安全设计：

```text
默认保护，少量显式公开
```

比“默认公开，个别接口加保护”更安全。

### 3.3 组长登录：证明“你是某个组长”

看：

```text
/api/leader-score/:eventId/login
requireLeaderSessionFromRequest
```

组长登录不是老师登录。它证明的是：

```text
这个学号 + 课堂口令 是否对应当前赛事里的某个小组长
```

它不应该拿到老师权限。

### 3.4 组长录分：判断“你能不能改这场比赛”

看：

```ts
const session = await requireLeaderSessionFromRequest(req.headers.authorization);
await assertLeaderCanEditMatch(session.eventId, session.groupId, req.params.matchId);
```

再看：

```ts
async function assertLeaderCanEditMatch(
  eventId: string,
  groupId: string,
  matchId: string
): Promise<void> {
  const database = await readDatabase();
  const match = database.matches.find((item) => item.eventId === eventId && item.id === matchId);

  if (!match) {
    throw new RouteError(404, "比赛不存在");
  }

  if (match.groupId !== groupId) {
    throw new RouteError(403, "该比赛不属于你的小组");
  }
}
```

这段就是 Authorization。

`requireLeaderSessionFromRequest` 证明“你是某个组长”。  
`assertLeaderCanEditMatch` 判断“你能不能改这场比赛”。

这两步都必须在后端做。

---

## 4. 为什么前端限制不等于安全

前端可以隐藏按钮、禁用输入框、只显示本组比赛。这些都只是用户体验。

攻击者可以：

- 打开浏览器 DevTools。
- 修改前端请求参数。
- 直接用 curl/Postman 调 API。
- 把 `matchId` 换成其他小组的比赛。

所以真正的安全必须在后端：

```text
请求到了后端
  -> 后端解析 token
  -> 后端查数据库确认身份
  -> 后端确认目标资源属于这个身份
  -> 通过才执行写操作
```

---

## 5. 这节课和 AI Agent 安全的关系

AI Agent 里的工具调用，本质上也是权限问题。

如果以后你做一个 AI 助手，让它能调用工具：

| Web 项目概念 | AI Agent 对应概念 |
|---|---|
| 老师 token | 高权限工具凭证 |
| 组长 token | 受限工具凭证 |
| 学生只读链接 | 只读上下文 |
| 后端权限校验 | 工具调用前的 policy check |
| 操作日志 | Agent tool-use audit log |
| 组长不能跨组录分 | Agent 不能操作超出授权的数据 |

所以你以后做 AI + 安全时，要记住：

> 不要因为“AI 看起来很聪明”，就给它无限权限。

AI 可以建议，后端必须校验。  
AI 可以生成操作计划，高风险动作必须有人确认。  
AI 可以调用工具，但工具层必须检查权限。

---

## 6. 动手练习

打开并填写：

```text
docs/security-notes.md
```

填写第 02 篇：鉴权 vs 授权。

你要完成：

1. 画出老师、组长、学生三种身份。
2. 找出老师 token 的签发和校验代码。
3. 找出组长 token 的校验代码。
4. 找出组长跨组录分被拒绝的代码。
5. 写出如果只靠前端限制会有什么风险。
6. 写出这个原则如何迁移到 AI Agent 工具权限。

---

## 7. 完成本课的标准

完成本课后，你应该能不用背定义也能解释：

```text
Authentication 是证明你是谁。
Authorization 是判断你能做什么。
```

并且能用项目代码举例：

- `requireTeacherSessionFromRequest` 是老师身份认证的一部分。
- `requireLeaderSessionFromRequest` 是组长身份认证的一部分。
- `assertLeaderCanEditMatch` 是授权判断。
- 前端隐藏按钮不是安全边界。
- AI Agent 调工具也必须走工具层授权。

这就是从 Web 权限安全走向 AI Agent 安全的第二块地基。
