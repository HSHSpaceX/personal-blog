# 拾光手记

纯 HTML/CSS/JavaScript 的个人博客，正式站点及 canonical：<https://hsh-personal-blog.pages.dev/>。文章由 `js/posts.js` 维护，`node scripts/generate-site.mjs` 生成 `posts/<slug>.html`、sitemap、feed、日历订阅 `feed.ics`、robots 和浏览器公开配置 `js/config.js`。旧 `post.html?slug=...` 入口继续跳转到静态文章。搜索支持文章全文、动态与已审核公开评论。

## 网站介绍

你好，我是 HSH，一位初中生。欢迎来到拾光手记——一个由我与 [aleistercrowleybeast666](https://github.com/aleistercrowleybeast666) 共同搭建的博客/交流平台。

我平时写代码，开发飞控，制作水火箭，也读书、拍照、去山里走走。这个博客不追求更新频率，只希望留下的每一篇，过一段时间回头看仍然觉得值得。

### 我在写什么

- **技术笔记**：记录开发过程，并发布开源内容。
- **科技时局**：分享有趣的科技成果。
- **琐碎杂谈**：旅行、散步、季节变化等文字。

## 成为用户

本站采用邀请制登录，无公开注册。想成为用户，请将申请邮件发送至 <HSH20130730@outlook.com>，经过审核后即会收到邀请邮件。

---

## 项目的使用

本地预览：

```bash
python3 -m http.server 8080 --bind 127.0.0.1
```

配置入口是 `site.config.mjs`，集中定义 `SITE_BASE_URL`、`SUPABASE_URL`、`SUPABASE_PUBLISHABLE_KEY`、`JOIN_REQUEST_URL`、`GITHUB_OWNER` 和 `GITHUB_REPO`。未填 Supabase 公共配置时，站点内容仍可阅读，用户写入不可用。**不要提交数据库密码、service_role key、用户密码或 GitHub PAT。**

登录采用邀请制 Supabase Auth；无公开注册。站长在 Dashboard 邀请账号并赋予 admin role。评论、点赞、关注、资料和头像由 Supabase RLS/Storage 管理；公开点赞／关注数经只返回计数的 RPC 读取，原始关系只对本人可见。旧评论可用脚本生成审阅后的 SQL 迁移。完整配置见 [Supabase 部署](docs/SUPABASE_SETUP.md) 和 [认证与管理](docs/AUTH_SETUP.md)。网站已取消用户及管理员 PAT 输入和客户端 GitHub 写入；所有内容使用 Supabase Auth 与统一编辑器，经受信任的服务端发布工作流写入静态仓库。历史导入、周期审核和完整部署步骤见 [发布手册](docs/COMMUNITY_V2_RELEASE.md)。

本地检查：

```bash
node scripts/generate-site.mjs
node scripts/check-seo.mjs
node tests/search.test.cjs
node tests/ui.test.cjs
node tests/auth-policy.test.cjs
node tests/supply-chain.test.mjs
node scripts/check-secrets.mjs
node scripts/submit-indexnow.mjs --dry-run
git diff --check
```

GitHub Actions 的静态站生成工作流在主分支文章变更时自动更新静态文章、sitemap、feed 与日历订阅 `feed.ics`；IndexNow 可在部署后手动运行，失败不影响部署。Bing 排查与待人工检查项见 [Bing 诊断](docs/BING_INDEX_DIAGNOSIS.md)。

安全关键第三方资源固定版本并本地存放在 `assets/vendor/`，完整性由测试验证。上线前应用第三份安全加固迁移；真实 Supabase RLS 验收使用两个普通账号和一个 admin，执行 `scripts/check-supabase-rls.mjs`，具体准备、环境变量和本地 PostgreSQL 验证见 [Supabase 部署](docs/SUPABASE_SETUP.md#上线前安全验收)。未配置项目时不能确认真实 RLS、SMTP 和邀请/恢复邮件流程。

Community V2 Round 1 的数据模型、权限、账号中心及独立测试项目验收见 [Community V2](docs/COMMUNITY_V2.md)。新增迁移尚需人工在测试项目验证；不自动修改生产 Supabase。

Community V2 Round 2 的投稿/审核、按用户与类型阈值、私有 Storage 和原生 PostgreSQL/DOM CI 见 [Round 2](docs/COMMUNITY_V2_ROUND2.md)。仅新增迁移，部署前需在独立测试 Supabase 项目验收。

Community V2 Round 3 的公开主页/RPC、评论编辑审核、完整个人资源中心和真实 Chromium 移动端测试见 [Round 3](docs/COMMUNITY_V2_ROUND3.md)。

Community V2 Round 4 的通知事件、一对一私信/图片、消息中心和 unread/Storage 权限见 [Round 4](docs/COMMUNITY_V2_ROUND4.md)。

用户等级 V0–V7 的门槛、权益与运营策略见 [等级策略](docs/LEVEL_STRATEGY_V0_V7.md)。
