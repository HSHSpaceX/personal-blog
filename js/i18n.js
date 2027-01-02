/* 中英文切换 + 内容自动翻译（2026-12-31）
 * - 菜单栏上的地球按钮一键切换；选择同时写入 localStorage 与 cookie，下次打开保持上次语言。
 * - 界面文字先走「中文原文 → 英文」字典（准确、即时）。
 * - 字典覆盖不到的中文内容（文章正文、标题摘要、动态、评论、简介等）批量交给 /api/translate 自动翻译，
 *   结果缓存在浏览器里；接口失败、断网或超时都保持中文原文，英文内容（不含中文）不会送去翻译。
 * - MutationObserver 让之后 JS 渲染出来的评论、动态、提示等也能跟着翻译。 */
(function () {
  'use strict';
  var STORAGE_KEY = 'blog-lang';
  var COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
  function readCookie(name) {
    try {
      var parts = document.cookie ? document.cookie.split('; ') : [];
      for (var i = 0; i < parts.length; i++) {
        var at = parts[i].indexOf('=');
        if (at > 0 && parts[i].slice(0, at) === name) return decodeURIComponent(parts[i].slice(at + 1));
      }
    } catch (error) { /* ignore */ }
    return '';
  }
  function writeLang(lang) {
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (error) { /* ignore */ }
    try { document.cookie = STORAGE_KEY + '=' + encodeURIComponent(lang) + '; max-age=' + COOKIE_MAX_AGE + '; path=/; SameSite=Lax'; } catch (error) { /* ignore */ }
  }
  var current = 'zh';
  try {
    var savedLang = localStorage.getItem(STORAGE_KEY);
    if (savedLang !== 'en' && savedLang !== 'zh') savedLang = readCookie(STORAGE_KEY);
    if (savedLang === 'en') current = 'en';
    else if (savedLang === 'zh') current = 'zh';
  } catch (error) {
    try { if (readCookie(STORAGE_KEY) === 'en') current = 'en'; } catch (e2) { /* ignore */ }
  }

  var DICT = {
    "首页": "Home", "归档": "Archive", "时间线": "Timeline", "画廊": "Gallery", "动态": "Moments", "关于": "About", "登录": "Log in", "退出登录": "Log out", "账号中心": "Account", "我的资料": "My Profile", "通知": "Notifications", "私信": "Messages",
    "审核中心": "Review Center", "评论审核": "Comment Moderation", "管理后台": "Admin", "搜索": "Search", "搜索关键词": "Search keywords", "搜索文章、动态、评论、用户…": "Search posts, moments, comments, users…", "打开菜单": "Open menu",
    "关闭菜单": "Close menu", "菜单": "Menu", "主导航": "Main navigation", "账号菜单": "Account menu", "拾光手记首页": "Shiguang Notes Home", "切换到浅色模式": "Switch to light mode", "切换深色模式": "Switch to dark mode",
    "跳到主要内容": "Skip to main content", "订阅日历": "Subscribe to calendar", "查看友情链接页面": "View friends page", "拾光手记 RSS": "Shiguang Notes RSS", "保留所有权利": "All rights reserved", "更多": "More", "查看全部": "View all",
    "查看更多": "View more", "上一页": "Previous", "下一页": "Next", "取消": "Cancel", "关闭": "Close", "删除": "Delete", "重命名": "Rename", "上移": "Move up", "下移": "Move down", "上一张": "Previous", "下一张": "Next", "复制": "Copy",
    "已复制": "Copied", "保存": "Save", "提交": "Submit", "返回": "Back", "加载中…": "Loading…", "重试": "Retry", "记录思考，也记录生活。": "Notes on tech, books, and everyday life.",
    "拾光手记：技术博客与生活记录": "Shiguang Notes: A Tech Blog on Technology and Life",
    "这里写一些技术笔记、读书感想和日常观察。不赶热点，只写值得留下来的内容。": "Tech notes, reading reflections and everyday observations — no chasing trends, only writing what is worth keeping.",
    "拾光手记是一个专注技术分享与生活记录的个人技术博客，这里写技术笔记、软件开发、工程实践、读书感想和日常观察。不赶热点，只写值得留下来的内容。": "Shiguang Notes is a personal tech blog focused on technology sharing and everyday life — featuring tech notes, software development, engineering practice, book reflections and daily observations. No chasing trends, only writing what is worth keeping.", "推荐文章": "Featured", "最新发布": "Latest posts",
    "最新评论": "Latest comments", "不写长文的时候，在这里随手记几句。": "Short notes for the days when a full post feels like too much.", "查看动态": "View moment", "按分类浏览": "Browse by category", "关于这个博客": "About this blog",
    "了解更多": "Learn more", "上一组": "Previous", "下一组": "Next", "推荐文章列表": "Featured post list", "次浏览": "views", "摘要": "Summary", "标签": "Tags", "收到的鼓励": "Received encouragements", "查看更多鼓励": "View more encouragements",
    "返回归档": "Back to archive", "文章分类": "Categories", "上下篇文章": "Previous / Next post", "暂无文章": "No posts yet", "暂无精选文章": "No featured posts yet", "暂无评论": "No comments yet", "评论加载失败": "Failed to load comments",
    "还没有评论。": "No comments yet.", "评论加载中…": "Loading comments…", "还没有简介。": "No bio yet.", "项内容": "items", "篇": "posts", "个分类": "categories", "评论": "Comments", "评论与回复": "Comments & Replies", "重新加载评论": "Reload comments",
    "提交评论": "Post comment", "写下你的评论…": "Write your comment…", "写下你的评论（友链评论区不支持图片）…": "Write a comment (text only on this page)…",
    "登录或填写访客信息即可评论；审核通过后公开显示。": "Log in or enter guest info to comment. Comments appear once approved.",
    "登录或访客身份均可评论；评论区不支持图片。审核通过后公开显示。": "Log in or comment as a guest. Images are off on this page. Comments appear once approved.", "选择资源": "Choose asset", "预览": "Preview", "保存草稿": "Save draft",
    "发布 / 提交审核": "Publish / Submit for review", "选择年份": "Select year", "全部公开": "All public", "我的创作": "My creations", "图册名称": "Album name", "资源中心": "Asset center", "返回编辑器": "Back to editor", "搜索文件": "Search files",
    "类型": "Type", "图片": "Images", "上传文件": "Upload file", "例如：2026 夏日旅行": "e.g. Summer trip 2026", "关于我": "About me", "我在写什么": "What I write about", "联系我": "Contact", "查看资料并关注站长": "View profile & follow",
    "我的主页": "My homepage", "本项目GitHub 贡献": "GitHub contributions", "网站数据": "Site stats", "访问量": "Page views", "用户量": "Users", "发表量": "Published", "查看友情链接": "Friends links", "GitHub 贡献热力图": "GitHub contribution heatmap",
    "切换图表": "Switch chart", "网站数据折线图": "Site stats chart", "全站用户": "Members", "朋友们的站点": "Friends' sites", "如何加入友链": "How to join", "站点名称": "Site name", "站点网址": "Site URL", "一句话介绍": "One-line intro", "图标地址": "Icon URL",
    "友链评论区": "Comments", "文章归档": "Archive", "最新发表": "Latest posts", "最新回复": "Latest replies", "精选": "Featured", "← 返回归档": "← Back to archive", "文章": "Posts", "时间线视图": "Timeline view",
    "按年份和月份浏览全部文章。": "Browse all posts by year and month.", "用照片记录生活，按图册整理。": "Snapshots of life, organized into albums.",
    "创建后，在画廊页面通过资源中心添加图片。": "After creating an album, add photos from the Asset Center on the Gallery page.", "创建 / 编辑图册": "Create / Edit album", "图册描述": "Album description", "调整可见状态": "Change visibility",
    "图册筛选": "Album filter", "记录这一组照片的故事": "Tell the story of these photos", "照片预览": "Photo preview", "幻灯片播放": "Slideshow", "← 全部动态": "← All moments", "一些不成文章的即时想法。": "Quick thoughts that never became full posts.",
    "动态正文": "Moment text", "图片和视频": "Photos & videos", "视频": "Video", "动态筛选": "Moment filters", "有什么新鲜事？": "What’s new?", "表情": "Emoji", "插入表情": "Insert emoji", "表情选择": "Emoji picker", "仅看精选": "Featured only",
    "公开用户": "Public users", "查看更多用户": "View more users", "搜索结果类型": "Result type", "用户": "Users", "全部": "All", "输入关键词开始搜索。": "Enter a keyword to start searching.", "没有找到相关内容。": "No matching content found.",
    "暂无公开简介": "No public bio yet.", "精选文章": "Featured posts", "创建图册": "Create album", "通过后公开显示。": "Appears once approved.", "回复": "Reply", "收起回复": "Hide replies", "展开": "Expand", "条回复": "replies",
    "待审核": "Pending review", "作者": "Author", "发自": "Sent from", "修改": "Edit", "鼓励": "Encourage", "加分": "Award", "点赞这篇文章": "Like this post", "取消点赞": "Unlike", "点赞这条评论": "Like this comment", "匿名读者": "Anonymous reader",
    "评论于": "Commented on", "今天": "Today", "昨天": "Yesterday", "天前": "days ago", "分钟": "min", "分钟阅读": " min read", "阅读": "Read", "访客": "Guest", "读者": "Reader", "读者 ": "Reader ", "站内读者": "Member", "其他": "Other",
    "主页": "Home", "取消回复": "Cancel reply", "查看这条回复": "View this reply", "原评论暂时不可回复": "This comment cannot be replied to right now", "正在查找回复对象…": "Finding the comment to reply to…", "已恢复": "Restored",
    "未发送的评论。": "unsent comment.", "还没有评论，写下第一条吧。": "No comments yet — be the first to write one.", "正在加载评论…": "Loading comments…", "暂时无法加载评论，请重试。": "Unable to load comments. Please try again.",
    "请输入评论内容。": "Please enter a comment.", "评论不能超过 2000 字。": "Comments cannot exceed 2000 characters.", "这个评论区不支持上传图片，请用文字和链接。": "Images are not supported in this comment section. Please use text and links.",
    "访客评论不支持图片，请用文字和链接。": "Guest comments do not support images. Please use text and links.", "游客评论不能超过 1000 字，登录后可发表更长评论。": "Guest comments cannot exceed 1000 characters. Sign in to write longer comments.",
    "暂时无法找到要回复的评论，请重试加载或取消回复。": "Could not find the comment to reply to. Reload or cancel the reply.", "请填写你的名字。": "Please enter your name.", "名字不能超过 24 个字。": "Names cannot exceed 24 characters.",
    "请填写正确的邮箱地址（用于接收回复提醒，不会公开）。": "Please enter a valid email address (for reply notifications, never shown publicly).", "请填写正确的邮箱地址。": "Please enter a valid email address.", "正在提交…": "Submitting…",
    "评论已发布。": "Comment posted.", "评论已提交，审核通过后公开可见。": "Comment submitted. It will be visible after review.", "提交失败：": "Submission failed: ", "回复提醒": "reply notification", "回复你：": "replied to you:", "新回复": "New reply",
    "你的名字（必填）": "Your name (required)", "邮箱（必填，不会公开）": "Email (required, never shown)", "你的名字": "Your name", "邮箱": "Email", "你的网站": "Your website", "你的网站（选填）": "Your website (optional)",
    "你的网站（选填，自动用网站图标做头像）": "Your website (optional, uses its icon as avatar)", "关联 GitHub 账号": "Link GitHub account", "关联 GitHub": "Link GitHub", "切换身份": "Switch identity", "默认头像": "Default avatar",
    "上传头像": "Upload avatar", "头像": "Avatar", "头像预览": "Avatar preview", "选择一个头像": "Choose an avatar", "使用默认头像": "Use default avatar", "GitHub 头像": "GitHub avatar", "GitHub 访客": "GitHub guest", "邮箱访客": "Email guest",
    "邮箱访客（邮箱不会公开）": "Email guest (email stays private)", "访客的网站": "Guest’s website", "作者回复": "Author reply", "发表这条评论的操作系统 / 浏览器": "Device / browser used for this comment", "正在上传…": "Uploading…",
    "头像已更新": "Avatar updated", "头像上传失败，请稍后再试。": "Avatar upload failed. Please try again later.", "已使用网站图标作为头像": "Using the site icon as your avatar",
    "没找到网站图标，可上传自定义头像": "No site icon found. You can upload a custom avatar.", "网址格式不正确，请填域名（如 example.com）": "Invalid URL. Please enter a domain (e.g. example.com)",
    "未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号同步头像和名字。": "You can comment without signing in: enter your name and email (never shown), or connect GitHub to sync your avatar and name.",
    "未登录也可评论：填名字和邮箱（不会公开），或关联 GitHub 账号；友链评论区不支持图片。": "You can comment without signing in: enter your name and email (never shown), or connect GitHub; images are not supported in this comment section.",
    "写下评论，支持 Markdown（不支持图片）…": "Write a comment (Markdown supported; no images)…", "写下评论，支持 Markdown（登录后可插入图片）…": "Write a comment (Markdown supported; sign in to add images)…",
    "写下评论（支持 Markdown）…": "Write a comment (Markdown supported)…", "写下评论，支持 Markdown…": "Write a comment — Markdown supported…", "写下你的评论（支持 Markdown）…": "Write a comment (Markdown supported)…",
    "先确认访客身份": "Confirm your guest identity", "请填写名字和邮箱（邮箱不会公开），或关联 GitHub 账号。": "Enter your name and email (email stays private), or link your GitHub account.", "正在确认…": "Confirming…",
    "暂时无法确认，请稍后再试。": "Unable to confirm right now. Please try again later.", "继续": "Continue", "GitHub 关联还没有配置，请先用名字和邮箱评论。": "GitHub connection is not configured yet. Please comment with your name and email.",
    "GitHub 关联暂时不可用，请先用名字和邮箱评论。": "GitHub connection is temporarily unavailable. Please comment with your name and email.", "已取消 GitHub 授权。": "GitHub authorization cancelled.",
    "GitHub 登录状态已过期，请再试一次。": "GitHub sign-in expired. Please try again.", "GitHub 关联失败，请稍后重试。": "GitHub connection failed. Please try again later.",
    "访客身份确认失败，请稍后再试。": "Guest verification failed. Please try again later.", "请选择图片。": "Please choose an image.", "请选择 JPG、PNG 或 WebP 图片。": "Please choose a JPG, PNG or WebP image.",
    "图片不能超过 4 MB。": "Images must be 4 MB or smaller.", "上传服务不可用。": "Upload service unavailable.", "正在搜索公开用户…": "Searching public users…", "没有找到相关公开用户。": "No matching public users found.", "重试用户搜索": "Retry user search",
    "用户搜索请输入 2–80 个字符。": "User search requires 2–80 characters.", "输入至少 2 个字符搜索公开用户。": "Enter at least 2 characters to search public users.", "已加载": "Loaded", "位公开用户": " public users",
    "当前只搜索已公开精选文章": "Searching public featured posts only", "· 内容": " · Content", "的头像": "’s avatar", "草稿已保存": "Draft saved", "全部展开": "Expand all", "收起": "Collapse", "查看原文": "View original", "返回顶部": "Back to top",
    "登录后评论": "Log in to comment", "请先登录。": "Please log in first.", "登录后可评论。": "Log in to comment.", "文章不存在": "Post not found", "未找到文章": "Post not found", "未找到这篇文章": "Post not found",
    "文章可能已被移动或删除，请返回归档页继续浏览。": "This post may have been moved or deleted. Please return to the Archive.", "上一篇文章": "Previous post", "下一篇文章": "Next post", "返回首页": "Back to home", "暂无数据": "No data yet",
    "暂无内容": "Nothing here yet", "正在加载…": "Loading…", "加载失败": "Failed to load", "注册": "Sign up", "密码": "Password", "邮箱地址": "Email address", "昵称": "Nickname", "用户名": "Username", "发送": "Send", "发送中…": "Sending…",
    "已发送": "Sent", "保存成功": "Saved", "操作成功": "Done", "确认删除": "Confirm delete", "确定": "OK", "是": "Yes", "否": "No", "编辑": "Edit", "搜索用户": "Search users", "全部评论": "All comments", "我的评论": "My comments", "我的文章": "My posts",
    "我的图册": "My albums", "账号设置": "Account settings", "退出": "Sign out", "消息": "Messages", "未读": "Unread", "已读": "Read",
    "这些是拾光手记的朋友们——一起玩科技、写代码、做火箭的人。": "Friends of Shiguang Notes — people who build tech, write code and launch rockets.",
    "欢迎你的网站也加入友链：在下面留下站点名称、网址和一句介绍就行。": "Want your site listed here? Leave your site name, URL and a one-line intro below.",
    "记录思考，也记录生活：飞控、火箭、代码与读书笔记。": "Notes on tech and life: flight control, rockets, code and reading notes.", "点击卡片访问": "Click a card to visit", "查看全部文章": "View all posts", "查看全部动态": "View all moments",
    "返回主页": "Back to home", "暂无内容，敬请期待": "Nothing here yet — stay tuned", "按时间倒序": "Newest first", "按浏览量排序": "Most viewed", "默认排序": "Default order", "选择分类": "Select category", "所有分类": "All categories", "文章标签": "Tags",
    "阅读原文": "Read original", "分享": "Share", "分享到": "Share to", "复制链接": "Copy link", "链接已复制": "Link copied", "提交成功": "Submitted successfully", "拾光手记": "Shiguang Notes", "友情链接": "Friends", "友链": "Friends", "网站": "Site", "GitHub 仓库": "GitHub Repo", "订阅": "Subscribe", "页脚导航": "Footer navigation", "发邮件给站长": "Email the site owner", "科创": "KeChuang",
    "星尘实验室": "Stardust Lab", "Casear的技术栈": "Casear's Tech Stack", "魏文超's Blog": "Wei Wenchao's Blog", "思迈时光": "SDSML Time", "Davidの3号基地": "David's Base 03", "科创网": "KeChuang", "知乎": "Zhihu", "账号头像": "Account avatar",
    "HSH站长头像": "HSH's avatar", "HSH(站长)": "HSH (Owner)", "HSH(站长) / @hshspacex": "HSH (Owner) / @hshspacex", "拾光手记 · 管理": "Shiguang Notes · Admin", "返回关于": "Back to About", "加载更多": "Load more", "浏览归档": "Browse Archive",
    "页面未找到": "Page not found", "这个地址可能已移动或删除。": "This address may have been moved or deleted.", "跳到账号中心": "Skip to account center", "返回博客首页": "Back to home",
    "这是一个安静的个人空间。文章以技术笔记、阅读记录和旅途见闻为主，偶尔也会写一些不成体系的思考。内容不多，但每篇都认真对待。": "A quiet personal space for tech notes, reading logs and travel observations, with the occasional loose thought. There isn't much here, but every post is written with care.",
    "你好，我是HSH，一位初中生，欢迎来到拾光手记。一个有我与": "Hi, I'm HSH, a middle school student. Welcome to Shiguang Notes — a blog and community space built by me and ",
    "aleistercrowleybeast666(GitHub账户名)": "aleistercrowleybeast666 (GitHub)", "共同搭建的一个博客/交流平台。": " together.",
    "我平时写代码,开发飞控，制作水火箭，也读书、拍照、去山里走走。这个博客不追求更新频率，只希望留下的每一篇，过一段时间回头看仍然觉得值得。": "I write code, build flight controllers and water rockets, and also read, take photos and hike in the mountains. This blog isn't about posting often — I just hope every piece here still feels worth reading when I look back on it.",
    "技术笔记：不断跟进我们每个人的进步，记录开发过程并发布开源内容。": "Tech notes: tracking our progress, documenting the development process and sharing open-source work.",
    "科技时局：把我觉得有趣的科技成果发表。": "Tech watch: sharing science and technology achievements I find interesting.", "琐碎杂谈：旅行、散步、季节变化，碎嘴等文字。": "Everyday notes: travel, walks, changing seasons and other bits of everyday life.",
    "欢迎通过邮件交流：": "Feel free to reach out by email:", "发表次数（文章+评论）": "Posts (articles + comments)", "浏览量": "Views", "火箭": "Rockets", "火箭部件": "Rocket Components",
    "箭体结构、连接分离机构等部件的设计与加工笔记。": "Notes on designing and machining rocket structures, joints and separation mechanisms.", "飞控制作": "Flight Control",
    "飞控选型、调参与自制飞控的软硬件制作记录。": "Flight-controller selection, tuning and DIY hardware/software builds.", "火箭发动机": "Rocket Engines",
    "发动机原理、地面试车与推力测试，拆解每一牛推力的来源。": "Engine principles, ground tests and thrust measurements — breaking down every newton of thrust.", "理科": "Science", "物理": "Physics",
    "力学、电磁学与现代物理的读书笔记与图景梳理。": "Reading notes and mental models for mechanics, electromagnetism and modern physics.", "化学": "Chemistry",
    "反应原理与实验记录，整理物质变化的基础规律。": "Reaction principles and lab notes on the fundamentals of chemical change.", "数学": "Mathematics",
    "解题、证明与数学美感，记录思考的链条。": "Problem solving, proofs and mathematical beauty — following chains of thought.", "地理": "Geography",
    "山川河流、气候人文，地图背后的世界观察。": "Mountains, rivers, climate and culture — observing the world behind the map.", "天文": "Astronomy",
    "星空观测与深空想象，记录行星、彗星与宇宙学的浪漫。": "Stargazing and deep-space imagination — planets, comets and cosmology.", "开发": "Development", "软件设计": "Software Design",
    "架构与模式之外的设计思考，构建可维护的系统。": "Design thinking beyond architecture and patterns, building maintainable systems.", "嵌入式": "Embedded Systems",
    "单片机、传感器与固件开发，软硬结合的实验记录。": "Microcontrollers, sensors and firmware — where software meets hardware.", "科技": "Technology",
    "模型与应用观察，跟踪人工智能的进展与落地。": "Model and application watch — tracking AI progress and real-world use.", "3D打印": "3D Printing",
    "建模、切片与打印实验，增材制造的折腾记录。": "Modeling, slicing and printing experiments — tinkering with additive manufacturing.", "文艺": "Arts & Culture", "人文历史": "History & Humanities",
    "历史脉络与文明阅读笔记，以人文视角看世界。": "Historical threads and civilization reading notes — the world through a humanistic lens.", "艺术创作": "Art & Design",
    "绘画与设计的过程分享，记录美的表达尝试。": "Painting and design process notes — attempts at expressing beauty.", "琐碎": "Everyday", "杂谈": "Essays",
    "生活随笔、读书感想与不设限的思考碎片。": "Life essays, reading thoughts and unbounded fragments of thinking.", "军事": "Military",
    "军事科技与装备观察，军史与国防知识的梳理笔记。": "Military technology and equipment watch — military history and defense notes.", "体育赛事": "Sports",
    "赛事关注与场内外评述，记录竞技体育的高光时刻。": "Event coverage and commentary — highlights from competitive sports.", "社区公务": "Community Desk",
    "社区公告与网站事务记录，治理与活动说明。": "Community announcements and site administration — governance and event notes.",
    "科创——一个面向青少年的科技爱好者社区，火箭、航模、编程、电子制作都在这里。": "KeChuang — a tech community for young makers, with rockets, model aircraft, coding and electronics.",
    "Varen-AI-CAD——一个开源的 AI 辅助 CAD 建模工具，支持文字生成三维模型。": "Varen-AI-CAD — an open-source AI-assisted CAD tool that generates 3D models from text.",
    "星尘实验室——一个关于航天、物理与编程的青少年创客实验室网站。": "Stardust Lab — a youth maker lab site about spaceflight, physics and coding.",
    "如果你有机会到好望角，请在海边的石头上刻下我的故事👨‍💻": "If you ever visit the Cape of Good Hope, carve my story on a seaside rock 👨‍💻", "松窗竹户，万千潇洒。": "Pine windows, bamboo doors — free and easy in a thousand ways.",
    "感性地生活，理性地思考，一个八零后的个人博客。": "Live with feeling, think with reason — a personal blog by someone born in the 1980s.", "于思考中前行，于时光里生长。": "Moving forward through thought, growing through time.",
    "一入医门深似海，从此笃行无归途。": "Once into medicine, deep as the sea — from then on, a devoted road with no return.",
    "把拾光手记加到你的友情链接里，然后在下面的评论区留言（写明站点名称、网址、介绍和你的图标地址），也让我把你添加到这边。": "Add Shiguang Notes to your blogroll, then leave a comment below with your site name, URL, intro and icon URL so I can add you here too.",
    "网站上线且内容原创、可以正常访问，一般都会收录；审核通过后你的评论和友链会出现在这里。": "Sites that are live, original and accessible are usually listed. Once approved, your comment and link will appear here.",
    "无需登录即可评论：填写名字和邮箱，或关联 GitHub 账号；这个评论区仅支持文字与链接，不支持上传图片。审核通过后公开显示。": "Comment without logging in: enter your name and email, or link your GitHub account. This comment section supports text and links only — no image uploads. Comments appear once approved.",
    "共": "", "访问": "Visit", "个站点 · 点击卡片访问": " sites · click a card to visit", "朱雀三号": "Zhuque-3", "bing聚焦喜爱集合": "Bing Favorites", "最新动态": "Moments", "全部 · 内容": "All · Content", "正在加载用户…": "Loading users…",
    "暂无用户。": "No users yet.", "暂时无法读取用户列表。": "Unable to load the user list.", "重新加载": "Reload", "已显示": "Showing", "位用户": "users", "综合": "General",
    "本站采用邀请制，目前不开放公开注册": "This site is invite-only; public registration is currently closed.", "账号由站长邀请创建。": "Accounts are created by invitation from the site owner.", "申请加入": "Request an invite",
    "忘记密码": "Forgot password", "用户资料": "Profile", "无效用户名。": "Invalid username.", "用户不存在。": "User not found.", "找不到该用户资料。": "User profile not found.", "拾光分": "Shiguang Points", "最后访问时间": "Last visit", "粉丝": "Followers",
    "关注": "Follow", "取消关注": "Unfollow", "编辑资料": "Edit profile", "评论/回复": "Comments / Replies", "图册": "Albums", "最近点赞": "Recent likes", "编辑我的资料": "Edit my profile",
    "用户名（3–30 个英文、数字或下划线）": "Username (3–30 letters, numbers or underscores)", "显示名称": "Display name", "简介": "Bio", "简介（最多 500 字）": "Bio (max 500 characters)",
    "头像（JPG、PNG、WebP，最多 2 MB）": "Avatar (JPG, PNG or WebP, max 2 MB)", "主页背景图": "Profile cover",
    "公开显示，建议使用横向图片。支持 JPG、PNG、WebP，压缩后最多 2 MB。": "Shown publicly; landscape images work best. JPG, PNG or WebP, max 2 MB after compression.", "移除背景图": "Remove cover", "保存资料": "Save profile", "用户头像": "User avatar",
    "个人主页内容": "Profile content", "背景图预览": "Cover preview", "保存资料后生效": "Takes effect after saving your profile", "请选择 20 MB 内的 JPG、PNG 或 WebP 图片。": "Please choose a JPG, PNG or WebP image under 20 MB.",
    "保存资料后恢复默认背景。": "Saving restores the default background.", "背景图压缩后仍超过 2 MB，请选择较小的图片。": "The background image is still over 2 MB after compression. Please choose a smaller image.",
    "背景图上传失败，请稍后重试。": "Background upload failed. Please try again later.", "公开主页。": "public profile.", "暂无公开内容。": "No public content yet.", "只能编辑自己的资料。": "You can only edit your own profile.",
    "用户名须为 3–30 个英文、数字或下划线。": "Username must be 3–30 letters, numbers or underscores.", "资料已保存。": "Profile saved.", "分": "pts", "动如参与商": "Moving like Orion and Antares — ever apart",
    "站长的一位爱好军事的同学": "A military enthusiast and friend of the site owner", "原创": "Original", "已发表": "Published", "包含AI生成内容": "Contains AI-generated content", "觉得这篇有帮助？点个赞": "Found this helpful? Give it a like",
    "目录": "Contents", "滚动目录查看更多章节": "Scroll for more sections", "上一篇": "Previous post", "下一篇": "Next post", "最后访问": "Last visit", "黑猫": "Black Cat", "白猫": "White Cat",
    "一只幻想居住在SpaceX的喵": "A cat who dreams of living at SpaceX", "Star cat · 一只幻想居住在SpaceX的喵": "Star cat · A cat who dreams of living at SpaceX", "🐾 黑猫": "🐾 Black Cat", "打开": "Open", "喵~": "Meow~", "咪?": "Mrrp?",
    "在此!": "Here!", "蹭蹭": "Nuzzle", "喵呜——": "Meeeow—", "摸摸我?": "Pet me?", "陪你写代码": "Coding buddy", "鼠标Moving~": "Mouse moving~", "喵?": "Meow?", "今天也要加油喵": "You've got this today, meow!", "要去「": "Let's check out “",
    "」看看喵~": "” meow~", "去「": "Let's visit “", "」的主页逛逛喵~": "”'s profile, meow~", "串门时间！去「": "Visiting time! Let's drop by “", "」坐坐喵~": "” for a visit, meow~", "仓库「": "Repo “", "」等你 star 喵~": "” awaits your star, meow~",
    "小鱼干! 🐟 谢谢喵!": "Fish snack! 🐟 Thank you, meow!", "我是": "I'm ", "~ 点我有惊喜~": "~ Click me for a surprise~", "换一只猫": "Switch cat", "关闭看板猫": "Hide cat", "你有": "You have ", "条新消息喵~": " new messages, meow~",
    "去查看": "View", "知道了": "Got it", "头像上传失败：": "Avatar upload failed: ", "请稍后再试": "Please try again later", "没有找到匹配的文章。": "No matching posts.", "文章分页": "Post pagination",
    "站长精选的文章，来自拾光手记与社区作者。": "Featured picks by the site owner, from Shiguang Notes and community authors.", "&nbsp;次浏览": "views", "正在打开统一管理中心…": "Opening the unified admin center…", "进入管理中心": "Open admin center",
    "正在确认登录状态…": "Checking sign-in status…", "账号": "Account", "概览": "Overview", "拾光币": "Shiguang Coins", "我的动态": "My moments", "评论 / 回复": "Comments / Replies", "交流": "Community", "关注与粉丝": "Following & Followers",
    "回收站": "Trash", "设置": "Settings", "发放手册": "Award guide", "当前余额": "Current balance", "枚": "coins", "累计收入": "Total earned", "累计支出": "Total spent", "收支明细": "Transactions", "收入": "Income", "支出": "Spent",
    "刷新": "Refresh", "更新你的用户名、显示名称、简介和头像。": "Update your username, display name, bio and avatar.", "公开主页 / 编辑资料": "Public profile / Edit profile",
    "草稿仅本人可编辑。修改已发布内容时，旧版本在新版本通过审核前继续公开。": "Only you can edit drafts. When editing published content, the old version stays public until the new version is approved.", "新建文章": "New post", "新建动态": "New moment",
    "新建图册": "New album", "编辑草稿": "Edit draft", "＋ 插入资源": "+ Insert asset", "源码": "Source", "保存并提交": "Save & submit", "正文": "Body", "摘要（最多 500 字）": "Summary (max 500 characters)", "文章来源": "Source", "转载": "Repost",
    "原文链接（必填）": "Original URL (required)", "文章封面": "Post cover", "自动选择首张图片 / 保留旧封面": "Auto-pick first image / keep old cover", "选择封面": "Choose cover", "清除自定义封面": "Clear custom cover",
    "从本人私有图片中选择，无需插入正文。未指定时沿用自动封面规则。": "Pick from your private images without inserting into the body. If unset, the auto-cover rules apply.", "设为精选文章": "Feature this post",
    "草稿保存此选择；保存并提交时，在管理员直接批准后应用。随后等待静态同步与 Pages 部署。": "The draft saves this choice; it applies after direct admin approval on submit, then waits for static sync and Pages deployment.",
    "标签（英文逗号分隔，最多 10 个）": "Tags (comma-separated, max 10)", "资源管理": "Asset management", "选择我的资源": "Choose my assets",
    "受控 HTML 源码：支持段落、标题、列表、链接和已选资源；保存时转为安全正文，不接受脚本、事件或任意媒体地址。": "Controlled HTML source: paragraphs, headings, lists, links and selected assets are supported. It is converted to safe body content on save; scripts, events and arbitrary media URLs are rejected.",
    "驳回原因（必填，最多 2000 字）": "Rejection reason (required, max 2000 characters)", "通过": "Approve", "退回修改": "Return for edits", "拒绝并移入回收站": "Reject & move to Trash", "我的资源": "My assets",
    "个人素材空间为 30 MB，支持 JPG、PNG、WebP、MP4、PDF 和 TXT。预览链接 60 秒后失效。发布同步完成后，可以删除个人原件，已发布的配图会保留。": "Personal storage is 30 MB and supports JPG, PNG, WebP, MP4, PDF and TXT. Preview links expire after 60 seconds. After publishing sync completes you may delete the original; published images remain.",
    "选择私有资源": "Choose private asset", "上传私有资源": "Upload private asset", "搜索文件名": "Search filename", "文档": "Documents", "搜索 / 刷新资源": "Search / Refresh assets", "上一页资源": "Previous assets", "下一页资源": "Next assets",
    "资源引用（包括所有历史版本）": "Asset references (including all historical versions)", "上一页引用": "Previous references", "下一页引用": "Next references", "我的未登记对象": "My unregistered objects",
    "只清理当前账号目录下没有资源登记的上传。若对象已经登记，清理将被拒绝。": "Only uploads in your account folder without an asset record are cleaned up. Registered objects will be refused.", "上一页未登记对象": "Previous unregistered objects",
    "下一页未登记对象": "Next unregistered objects", "我的评论 / 回复": "My comments / replies", "修改已公开评论时，原正文继续公开；新正文通过审核后替换。": "When editing a published comment, the original stays public until the new text is approved.",
    "刷新我的评论": "Refresh my comments", "上一页评论": "Previous comments", "下一页评论": "Next comments", "评论新正文": "New comment text", "提交评论修改": "Submit comment edit", "正在读取未读通知…": "Checking unread notifications…",
    "查看个人通知": "View notifications", "正在读取未读私信…": "Checking unread messages…", "打开私信": "Open messages", "在公开主页查看关注与粉丝列表。": "View followers and following on your public profile.", "查看我的主页": "View my profile",
    "账号安全": "Account security", "本站采用邀请制，无公开注册。请通过邮箱重置密码。": "This site is invite-only with no public sign-up. Reset your password by email.", "发送密码重置邮件": "Send password reset email",
    "审核队列与个人通知分开。选择待审版本，预览后通过或填写原因拒绝。": "The review queue is separate from notifications. Pick a pending version, preview it, then approve or reject with a reason.", "状态": "Status", "待审": "Pending", "已通过": "Approved",
    "时间": "Time", "最早优先": "Oldest first", "最新优先": "Newest first", "查询 / 刷新": "Query / Refresh", "返回队列": "Back to queue", "对照原公开版本": "Compare with current public version", "退回 / 拒绝原因": "Return / rejection reason",
    "允许恢复并重新投稿": "Allow editing & resubmission", "刷新待审内容": "Refresh pending items", "评论编辑审核": "Comment edit review", "上一页编辑": "Previous edits", "下一页编辑": "Next edits", "审核规则": "Review rules",
    "每首次发表 N 个同类型作品，人工审核一次；默认 N=1。文章、动态、图册独立计数。待审关口必须先处理；已发表作品的修改始终审核，管理员自身提交直接通过。": "Manual review is required for every N first-time works of the same type; default N=1. Posts, moments and albums are counted separately. Pending items must be resolved first; edits to published works always require review, while admin submissions pass directly.",
    "目标用户名或用户 UUID": "Target username or user UUID", "查询用户规则": "Look up user rules", "内容类型": "Content type", "该用户每发表 N 个同类型作品审核一次（1–10000）": "Review this user once every N works of the same type (1–10000)",
    "保存此用户与类型的规则": "Save rule for this user and type", "精选管理": "Featured management", "仅管理员能对已发布文章设置精选；更改后由静态发布器同步。": "Only admins can feature published posts; changes sync via the static publisher.",
    "刷新文章": "Refresh posts",
    "被拒绝的版本和资源保留；恢复必须由管理员确认，然后作者重新编辑投稿。拒绝修改不影响此前公开版本。": "Rejected versions and assets are retained; restoration requires admin confirmation before the author can edit and resubmit. Rejected edits do not affect the previous public version.",
    "刷新回收站": "Refresh Trash", "站点页面设置": "Site page settings",
    "直接发布、审核通过和提交删除申请后，站点会自动请求同步。删除仍需审核通过才会下架。": "The site requests sync after direct publishing, approval or a deletion request. Deletions only go offline once approved.", "保存并加入发布队列": "Save & add to publish queue",
    "立即触发同步": "Trigger sync now", "查看同步工作流": "View sync workflow", "前往正式站点": "Open live site", "刷新待审评论": "Refresh pending comments", "网站存储": "Site storage",
    "每种用途可启用一个写入项目。切换后，已有文件继续从原项目读取。": "One write project can be enabled per purpose. Existing files continue to be read from the original project after switching.", "刷新用量": "Refresh usage",
    "添加并启用项目": "Add & enable project", "存储用途": "Storage purpose", "个人素材 · community-assets": "Personal assets · community-assets", "发布副本 · published-media": "Published copies · published-media",
    "Supabase 项目编号（Project Ref）": "Supabase Project Ref", "目标项目的 Secret key 或 service_role 密钥": "Target project Secret key or service_role key",
    "启用个人素材项目时，每个账号的个人素材空间上限为 30 MB。": "When a personal assets project is enabled, each account gets 30 MB of personal storage.", "验证并启用": "Verify & enable", "每日存储快照": "Daily storage snapshot", "全部类型": "All types",
    "文档 / 附件": "Documents / Attachments", "关闭目录": "Close directory", "展开目录": "Expand directory", "账号中心目录": "Account center directory", "筛选收支": "Filter transactions", "拾光币流水": "Shiguang Coin history", "标题": "Title",
    "文章标题": "Post title", "安全正文源码": "Safe body source", "用户名、名称或 UUID": "Username, name or UUID", "审计日志": "Audit log", "内容管理": "Content management", "我的通知": "My notifications", "消息中心": "Messages",
    "刷新通知": "Refresh notifications", "全部通知标已读": "Mark all notifications read", "上一页通知": "Previous notifications", "下一页通知": "Next notifications", "会话": "Conversations",
    "选择一个会话，查看私信。": "Select a conversation to view messages.", "← 会话": "← Conversations", "加载更早消息": "Load earlier messages", "查看新消息 ↓": "View new messages ↓", "添加图片": "Add image", "发送私信": "Send message",
    "未发送图片与上传清理": "Unsent images & upload cleanup",
    "未发送图片仅自己可见。可选择加入当前会话，或删除；已发送图片不可删除。这里只按文件元数据限制类型和大小，不提供内容扫描。": "Unsent images are visible only to you. Add them to the current conversation or delete them; sent images cannot be deleted. Only type and size limits are enforced from file metadata; content is not scanned.",
    "读取我的未发送图片": "Load my unsent images", "上一页图片": "Previous images", "下一页图片": "Next images", "未登记的上传": "Unregistered uploads", "上一页未登记上传": "Previous unregistered uploads", "下一页未登记上传": "Next unregistered uploads",
    "关闭图片": "Close image", "消息分类": "Message types", "个人通知": "Notifications", "一对一私信": "Direct messages", "会话列表": "Conversations", "刷新会话": "Refresh conversations", "上一页会话": "Previous conversations",
    "下一页会话": "Next conversations", "返回会话列表": "Back to conversations", "刷新聊天": "Refresh chat", "消息历史": "Message history", "输入私信，最多 4000 字": "Type a message, max 4000 characters",
    "添加图片（JPG、PNG 或 WebP，单张最多 8 MiB，每条最多 4 张）": "Add images (JPG, PNG or WebP, max 8 MiB each, up to 4 per message)", "系统": "System", "标为已读": "Mark as read", "推荐": "Featured", "正在加载网站数据…": "Loading site stats…",
    "查看": "View", "暂无": "None", "分类": "Categories", "点赞": "Like", "点赞 / 取消点赞": "Like / Unlike", "已点赞 · 取消点赞": "Liked · Unlike", "回复评论": "Reply to comment", "回复 @": "Reply to @", "展开 ": "Expand ", "分享链接": "Share link",
    "分享这本图册": "Share this album", "分享这条动态": "Share this moment", "链接已复制。": "Link copied.", "已复制私有链接；60 秒后失效。请勿用于公开页面。": "Private link copied; expires in 60 seconds. Do not use on public pages.", "完成": "Done",
    "复制临时链接": "Copy temporary link", "复制订阅链接": "Copy feed link", "已复制订阅链接，粘贴到日历应用「添加日历 → 订阅日历 → 通过网址」里即可。": "Feed link copied. Paste it into your calendar app under Add Calendar → Subscribe → From URL.",
    "复制失败，请长按下方链接手动复制。": "Copy failed. Press and hold the link below to copy it.", "在 Google 日历中订阅": "Subscribe in Google Calendar", "用户投稿": "Community post", "转载 · ": "Repost · ", "查看原文 ↗": "View original ↗",
    "暂无公开评论。": "No public comments yet.", "暂无社区公务内容，敬请期待": "No community notices yet. Stay tuned.", "暂无访问记录": "No visit records yet", "暂无自己的评论。": "You have no comments yet.", "还没有投稿。": "No submissions yet.",
    "还没有创作，开始记录第一": "Nothing here yet — start your first", "今日访问": "Visits today", "总用户量": "Total users", "登录用户量": "Signed-in users", "累计注册账号": "Registered accounts", "曾登录访问本站": "Accounts that have signed in",
    "年新增": "new this year", "新注册用户": "New users", "累计访问量": "Total page views", "含历史页面访问": "Includes historical page views", "年访问量": "Page views by year", "页面访问（PV）": "Page views (PV)", "年记录天数": "tracked days this year",
    "有访问记录的天数": "Days with visits", "暂无数据。": "No data yet.", "暂无用户数据。": "No user data yet.", "暂无发表数据。": "No publishing data yet.", "网站数据暂不可用": "Site stats unavailable", "暂时无法加载网站数据。": "Unable to load site stats.",
    "文章+评论": "Posts + Comments", "文章 + 评论": "Posts + Comments", "记录者": "Chronicler", "表达者": "Voice", "创作者": "Creator", "优质作者": "Quality Author", "社区中坚": "Community Pillar", "核心创作者": "Core Creator",
    "拾光殿堂": "Hall of Light", "缺少计数": "No counts yet", "等级数据暂不可用": "Level data unavailable", "（已满级）": " (Max level)", "已是最高等级": "Highest level reached", "拾光等级": "Shiguang Level", "拾光等级 V": "Shiguang Level V",
    "部分公开数据暂时无法读取。": "Some public data is temporarily unavailable.", "等级取公开贡献与拾光分所达成的最高一级。": "Your level is the highest reached by public contributions or Shiguang Points.",
    "登录暂未开放：站点尚未配置 Supabase。": "Sign-in is not available yet: Supabase is not configured.", "设置新密码": "Set new password", "保存新密码": "Save new password",
    "请通过邮件中的重置链接打开本页。": "Open this page through the reset link in your email.", "请输入密码。": "Please enter your password.", "正在验证…": "Verifying…", "密码已更新，请重新登录。": "Password updated. Please sign in again.",
    "请输入邮箱。": "Please enter your email.", "先填写邮箱，再点击忘记密码。": "Enter your email first, then click Forgot password.", "若邮箱已有账号，重置链接将发送到该邮箱。": "If an account exists for this email, a reset link will be sent there.",
    "刚刚": "Just now", "写下你的想法…": "Share your thoughts…", "写下评论，支持 Markdown 与图片…": "Write a comment (Markdown and images supported)…", "图册评论": "Album comments",
    "发表评论（支持 Markdown 排版；未登录访客只能用文字）": "Post a comment (Markdown supported; guests can use text only)", "评论正文": "Comment text", "修改后的评论内容": "Edited comment text", "编辑我的评论": "Edit my comment", "原正文：": "Original text:",
    "新正文：": "New text:", "通过评论编辑": "Approve comment edit", "拒绝评论编辑": "Reject comment edit", "拒绝此评论编辑的原因": "Reason for rejecting this comment edit", "拒绝必须填写原因。": "A reason is required to reject.",
    "评论修改已提交，通过前保留原公开正文。": "Comment edit submitted; the original stays public until approved.", "该编辑已处理：": "This edit has been handled: ", "请选择自己的评论。": "Please select one of your own comments.",
    "评论须为 1–2000 字。": "Comments must be 1–2000 characters.", "请输入 1–2000 字的评论。": "Please enter a comment of 1–2000 characters.", "请输入 1–2000 字。": "Please enter 1–2000 characters.",
    "评论已提交，审核通过后公开。": "Comment submitted. It will appear after review.", "评论已公开。": "Comment is public.", "评论暂时无法加载。": "Comments are temporarily unavailable.", "已恢复 ": "Restored ", " 未发送的评论。": " unsent comment.",
    "访客评论暂时不可用，请稍后再试。": "Guest comments are temporarily unavailable. Please try again later.", "GitHub 关联暂时不可用，请填写名字和邮箱评论。": "GitHub connection is temporarily unavailable. Please comment with your name and email.",
    "动态详情": "Moment details", "拾光手记动态": "Shiguang Notes moment", "写下第一条吧。": "Write the first one.", ",写下第一条吧。": ", write the first one.", "附件": "Attachments", "配图": "Image", "评论者：": "Commenter: ",
    "发放给这条评论的作者": "Award to the author of this comment", "为": "Award to ", "发放拾光分": "Award Shiguang Points", "获得的拾光分": "Shiguang Points received", " 加分": " Add points", " 拾光分": " Shiguang Points",
    "通过用户名直接发放": "Award directly by username", "查看更多拾光分": "View more Shiguang Points", "暂时无法加载更多拾光分，请重试。": "Unable to load more Shiguang Points. Please try again.",
    "请输入 1–100 的整数分数，并填写 1–200 字的理由。": "Enter an integer score from 1–100 and a reason of 1–200 characters.", "管理员账号已变化，请重新打开。": "The admin account changed. Please reopen.", "正在发放…": "Awarding…", "已发放 ": "Awarded ",
    " 拾光分。": " Shiguang Points.", "请输入至少 2 个字符。": "Please enter at least 2 characters.", "正在查找用户…": "Searching users…", "选择收分用户": "Select recipient", "请选择收分用户。": "Please select a recipient.",
    "没有匹配的用户。": "No matching users.", "正在读取记录…": "Loading records…", "还没有送出的拾光分。": "No Shiguang Points awarded yet.", "已向 @": "Awarded @", "本": "albums", "条": "items", "鼓励这": "Encourage this ", "已注销用户": "Deleted user",
    " 枚拾光币": " Shiguang Coins", "暂时无法加载更多鼓励，请重试。": "Unable to load more encouragements. Please try again.", "正在读取鼓励记录…": "Loading encouragements…", "这": "This ",
    "暂时无法接收鼓励。": "This item cannot receive encouragements right now.", "这是你发布的": "This is your ", "正在读取余额…": "Loading balance…", "余额为 0 枚拾光币。": "Balance: 0 Shiguang Coins.",
    "请输入可用余额内的整数金额，并填写 1–200 字的理由。": "Enter an integer amount within your balance and a reason of 1–200 characters.", "正在送出鼓励…": "Sending encouragement…", "已送出 ": "Sent ", " 枚拾光币。": " Shiguang Coins.",
    "鼓励已送出，刷新页面可查看记录。": "Encouragement sent. Refresh to view the record.", "鼓励已送出，重新打开可查看记录。": "Encouragement sent. Reopen to view the record.", "精选奖励": "Featured reward", "等级奖励": "Level reward",
    "收到鼓励": "Encouragement received", "送出鼓励": "Send encouragement", "来自 ": "From ", "送给 ": "To ", " 枚": " coins", "正在加载更多明细…": "Loading more transactions…", "正在加载拾光币明细…": "Loading Shiguang Coin history…",
    "还没有拾光币流水。": "No Shiguang Coin history yet.", "还没有收入记录。": "No income records yet.", "还没有支出记录。": "No spending records yet.", "暂时无法加载拾光币明细，请重试。": "Unable to load Shiguang Coin history. Please try again.",
    "欢迎回到账号中心。": "Welcome back to your account center.", "管理员账号 · 保留全部用户社交能力": "Admin account · retains all user social features", "邀请制用户账号": "Invite-only user account", "审核周期": "Review interval",
    "站点页面管理": "Site page settings", "通知暂不可用": "Notifications unavailable", " 条未读通知": " unread notifications", "私信暂不可用": "Messages unavailable", " 条未读私信": " unread messages", "关注信息暂不可用": "Follow info unavailable",
    " 位关注者。在公开主页查看关注与粉丝列表。": " followers. View followers and following on your public profile.", "部分功能暂不可用：": "Some features are temporarily unavailable: ", "账号概览暂不可用：": "Account overview unavailable: ",
    "当前账号没有可用邮箱。": "This account has no email address.", "密码重置邮件已发送，请查收。": "Password reset email sent. Please check your inbox.", "退出登录未完成：": "Sign-out incomplete: ", "无法确认登录状态：": "Unable to confirm sign-in status: ",
    "查看拾光分": "View Shiguang Points", "查看文章": "View post", "查看拾光币明细": "View Shiguang Coin history", "查看拒绝原因与回收站": "View rejection reason & Trash", "查看发布版本": "View published version",
    "查看原因并重新编辑": "View reason & edit again", "查看精选文章版本": "View featured post versions", "查看评论修改 / 重新编辑": "View comment edit / re-edit", "查看我的评论 / 重新编辑": "View my comments / re-edit", "查看主页": "View profile",
    "查看图册": "View album", "还没有通知。": "No notifications yet.", "尚无消息": "No messages yet", " 条未读": " unread", "还没有会话。从对方主页点击「私信」开始。": "No conversations yet. Click “Message” on someone’s profile to start.",
    "图片加载中…": "Loading image…", "私信图片": "Message image", "预览 ": "Preview ", "图片链接已过期，刷新聊天可重新查看。": "Image link expired. Refresh the chat to view it again.", "图片不可用：": "Image unavailable: ", "我发送的消息": "My messages",
    "对方发送的消息": "Their messages", "会话尚无消息。": "No messages in this conversation yet.", "正在读取会话…": "Loading conversation…", "移出本条消息": "Remove from this message", "加入当前消息": "Add to current message",
    "请先打开会话。": "Please open a conversation first.", "每条消息最多 4 张图片。": "Up to 4 images per message.", "删除未发送图片": "Delete unsent images", "清理未登记上传": "Clean unregistered uploads", "暂无未发送图片。": "No unsent images.",
    "暂无未登记上传。": "No unregistered uploads.", "上传未完成：": "Upload incomplete: ", "；未登记上传可在清理区处理。": "; unregistered uploads can be handled in the cleanup section.",
    "请输入 1–4000 字或选择图片。": "Enter 1–4000 characters or choose images.", "已发送。": "Sent.", "发送未确认：": "Send unconfirmed: ", "。可点击发送重试，同一请求不会重复发送。": ". Click Send to retry; the same request will not be sent twice.",
    "draft · 草稿": "draft · Draft", "pending · 待审": "pending · Pending", "approved · 已审核，等待站点同步": "approved · Approved, waiting for site sync", "rejected · 已驳回": "rejected · Rejected",
    "LaTeX 公式（纯文本）：": "LaTeX formula (plain text):", "LaTeX 公式：": "LaTeX formula:", "未保存的内容。": "Unsaved content.", "正在保存或提交，请等待操作结束。": "Saving or submitting. Please wait for the operation to finish.",
    "有未保存的修改，确定离开并丢弃这些修改？": "You have unsaved changes. Leave and discard them?", "有未保存的修改，确定取消？": "You have unsaved changes. Cancel?", "有未保存的修改，确定切换？": "You have unsaved changes. Switch anyway?",
    "删除当前修改草稿？": "Delete the current draft edits?", "删除这份草稿？": "Delete this draft?", "草稿已删除。": "Draft deleted.", "草稿已删除，列表暂未更新，请刷新。": "Draft deleted. The list has not refreshed; please reload.",
    "删除申请。审核通过后内容将下架，可填写最多 250 字的理由。": "Request deletion. The content goes offline once approved; you may add a reason of up to 250 characters.", "删除原因最多 250 字。": "Deletion reason must be 250 characters or fewer.",
    "删除申请已提交，等待管理员审核。": "Deletion request submitted, awaiting admin review.", "查看待审核版本": "View pending version", "继续编辑": "Continue editing", "继续创建草稿": "Continue draft", "查看当前发布版本": "View current published version",
    "删除草稿": "Delete draft", "删除申请待审核": "Deletion request pending", "删除申请未通过 · ": "Deletion request rejected · ", "申请删除": "Request deletion", "历史动态": "Historical moments",
    "已安全迁移 · 原 URL 与互动保留": "Migrated safely · original URLs and interactions preserved", "历史 Git 内容 · 等待站长审查迁移清单后导入": "Historical Git content · will import after the site owner reviews the migration list",
    "查看公开内容": "View public content", "查看迁移版本": "View migrated version", "已选附件（正在读取名称）": "Attachments selected (reading names)", " 图片说明": " Image caption", "前移": "Move earlier", "后移": "Move later",
    "请先在“我的资源”上传文件。": "Please upload files in “My Assets” first.", "已保存的封面图片": "Saved cover image", "只能编辑自己的内容。": "You can only edit your own content.",
    "保存会建立新的不可变草稿版本。": "Saving creates a new immutable draft version.", "新内容 · 保存后可继续编辑或提交。": "New content · you can keep editing or submit after saving.", "旧分类「": "Legacy category “",
    "」仍保留在历史版本；新版本请选择九类之一。": "” remains in historical versions; choose one of the nine categories for new versions.", "选择图片并填写说明": "Choose an image and add a caption",
    "精选草稿设置读取失败，请重新打开后保存：": "Failed to load featured-draft setting. Reopen and save: ", "附件名称读取失败：": "Failed to read attachment name: ", "请先打开草稿。": "Please open the draft first.",
    "精选设置尚未读取，请重新打开草稿。": "The featured setting has not loaded. Reopen the draft.", "后端未返回有效草稿版本，保存未确认。": "The backend returned no valid draft version; save unconfirmed.",
    "草稿已保存；暂无法读取保存版本：": "Draft saved, but the saved version cannot be read: ", "文章已批准，等待静态同步。": "Post approved, waiting for static sync.", "文章已提交，等待审核。": "Post submitted, awaiting review.",
    "当前修改尚未保存，再次保存会建立新草稿版本。": "Current changes are unsaved. Saving again creates a new draft version.",
    "正文草稿已保存；精选选择未确认，尚未提交，可重试保存。": "Body draft saved; featured selection unconfirmed and not yet submitted. You can retry saving.", "草稿已保存；精选设置保存失败：": "Draft saved, but saving the featured setting failed: ",
    "正文已保存为草稿，尚未提交审核。": "Body saved as a draft, not yet submitted for review.", "草稿已保存；精选选择将在提交批准后生效。": "Draft saved; the featured selection takes effect after approval.", "草稿已保存。": "Draft saved.",
    "文章已批准；精选状态尚未确认，请在精选管理中核对。": "Post approved; featured status unconfirmed. Check it in Featured management.",
    "文章已批准；精选状态尚未确认，等待核对后静态同步。": "Post approved; featured status unconfirmed, waiting for verification before static sync.", "文章已批准；精选确认未完成：": "Post approved; featured confirmation incomplete: ",
    "正文已保存为草稿；审核提交失败，可重试提交。": "Body saved as draft; review submission failed. You can retry submitting.", "草稿已保存；提交审核失败：": "Draft saved; review submission failed: ",
    "原正文已保存并提交；后续修改尚未保存。": "Original body saved and submitted; later edits are unsaved.",
    "提交成功：文章已批准，精选状态已设置，等待静态同步与 Pages 部署。": "Submitted: post approved, featured status set. Waiting for static sync and Pages deployment.", "提交成功，请查看版本状态。": "Submitted. Check the version status.",
    "私有资源链接已过期，请重新预览。": "Private asset link expired. Please preview again.", "文本预览": "Text preview", "驳回原因：": "Rejection reason: ", "作者资料暂不可用。": "Author profile is temporarily unavailable.", "标签：": "Tags: ",
    "提交此草稿": "Submit this draft", "重新编辑": "Edit again", "修改并建立草稿": "Edit & create draft", "编辑原版本；保存时建立新草稿，原公开版本保持可见。": "Edit the original; saving creates a new draft while the current public version stays visible.",
    "资源不可预览：": "Asset cannot be previewed: ", "此版本不存在或你没有访问权限。": "This version does not exist or you lack access.", "查看私有资源": "View private assets", "暂无私有资源。": "No private assets.", " · 作者 ": " · Author ",
    "预览与审核": "Preview & Review", "暂无待审内容。": "No pending items.", "请先选择待审版本。": "Please select a pending version first.", "退回或拒绝必须填写原因。": "A reason is required to return or reject.", "审核决策已保存。": "Review decision saved.",
    "请先打开或新建一篇内容。": "Please open or create content first.", "请先查询目标用户。": "Please look up the target user first.", "周期须为 1–10000 的整数。": "The interval must be an integer from 1–10000.",
    "用户审核周期已更新。": "User review interval updated.", "请选择文件。": "Please choose a file.", "私有资源已上传。": "Private asset uploaded.", "更换封面": "Change cover", "原文章封面": "Original post cover", "刷新封面预览": "Refresh cover preview",
    "我的": "My ", "图册只能选择图片。": "Albums can only use images.", "更新于 ": "Updated ", "创建于 ": "Created ", "发布于 ": "Published ", " 张照片": " photos", "仅我可见": "Only visible to me",
    "图册不存在或不可见": "Album does not exist or is not visible", "阅读作者分享的社区记录与生活思考。": ", reading community notes and life reflections shared by the author.", "个人素材": "Personal assets", "发布副本": "Published copies",
    "用量未知": "Usage unknown", "当前发布目的地沿用发布工作流配置。": "The publish destination follows the publish workflow configuration.", "主项目存储桶": "Main project buckets", "当前写入": "Active write target", "历史项目": "Historical projects",
    " 字节 · ": " bytes · ", " 个文件": " files", "暂未读到此桶用量，请刷新重试。": "Bucket usage not loaded yet. Refresh to retry.", "读取于 ": "Read at ", "暂无项目。": "No projects.", "正在读取各存储桶用量…": "Loading bucket usage…",
    "部分存储桶无法读取，可参考下方带日期的每日快照。": "Some buckets cannot be read. See the dated daily snapshots below.",
    "用量按存储桶统计。套餐额度与本月流量可在 Supabase 组织的 Usage 页面查看。": "Usage is counted per bucket. Plan limits and monthly traffic are available on your Supabase organization’s Usage page.",
    "暂未读到最新用量，请稍后刷新。": "Latest usage not loaded yet. Refresh later.", "下方每日快照仅供参考。刷新用量并读到项目清单后，才可添加项目。": "Daily snapshots below are for reference. Refresh usage and load the project list before adding a project.",
    "请填写项目编号及该项目的服务端密钥。": "Please enter the project ref and its server key.", "正在验证项目和存储桶…": "Verifying project and buckets…", "已启用项目 ": "Project enabled: ",
    "请先刷新用量，确认当前写入项目后再重试。": "Refresh usage and confirm the active write project before retrying.", "未确认启用。": "Enable unconfirmed.", "快照生成于 ": "Snapshot generated at ", "主项目 ": "Main project ", "媒体项目 ": "Media project ",
    "读取失败": "Failed to read", " 个文件大小未知）": " file sizes unknown)", "已统计文件 ": "Counted files ", "，覆盖 ": ", across ", " 个项目。": " projects.",
    " 这份快照仅包含工作流已配置的项目。": " This snapshot only includes projects configured in the workflow.", "每日快照暂不可用。": "Daily snapshots unavailable.", "前往正式站点管理存储": "Manage storage on the live site", "加入于 ": "Joined ",
    "访问 ": "Visit ", " 了解更多": " to learn more", "上次更新": "Last updated", "最后更新": "Last updated", "阅读时间": "Reading time", "字号": "Font size", "随题长度限制": "Length adapts to content",
    "抱歉，你访问的页面不存在。": "Sorry, the page you requested does not exist.", "你可以返回首页，或从下面的入口继续浏览。": "You can return home or continue through the links below.", "继续浏览": "Continue browsing", "常见问题": "FAQ",
    "页面可能已移动或删除。返回首页或归档继续浏览。": "This page may have been moved or deleted. Go back home or browse the Archive.", "首页 - 拾光手记": "Home - Shiguang Notes", "归档 - 拾光手记": "Archive - Shiguang Notes",
    "动态 - 拾光手记": "Moments - Shiguang Notes", "画廊 - 拾光手记": "Gallery - Shiguang Notes", "关于 - 拾光手记": "About - Shiguang Notes", "友情链接 - 拾光手记": "Friends - Shiguang Notes", "时间线 - 拾光手记": "Timeline - Shiguang Notes",
    "搜索 - 拾光手记": "Search - Shiguang Notes", "成员 - 拾光手记": "Members - Shiguang Notes", "登录 - 拾光手记": "Log in - Shiguang Notes", "推荐 - 拾光手记": "Featured - Shiguang Notes", "账号中心 - 拾光手记": "Account Center - Shiguang Notes",
    "消息中心 - 拾光手记": "Messages - Shiguang Notes", "博客管理 - 拾光手记": "Blog Admin - Shiguang Notes", "文章 - 拾光手记": "Post - Shiguang Notes", "页面未找到 - 拾光手记": "Page Not Found - Shiguang Notes",
    "用户资料 - 拾光手记": "Profile - Shiguang Notes", "个人主页 - 拾光手记": "Profile - Shiguang Notes", "拾光手记 - 技术博客与个人博客，记录技术思考、软件开发与生活感悟": "Shiguang Notes - A Tech Blog and Personal Blog on Technology, Software Development and Life",
    "关于拾光手记 - 作者介绍、写作初衷与内容方向": "About Shiguang Notes - Author, purpose and topics", "文章归档 - 按分类与标签浏览拾光手记全部文章": "Archive - Browse all Shiguang Notes posts by category and tag",
    "Archive - 按分类与标签浏览拾光手记全部文章": "Archive - Browse all Shiguang Notes posts by category and tag", "精选文章推荐 - 拾光手记值得重读的技术与思考": "Featured - Must-read posts from Shiguang Notes",
    "友情链接 - 拾光手记的朋友们": "Friends - Friends of Shiguang Notes", "Friends - 拾光手记的朋友们": "Friends - Friends of Shiguang Notes", "图片画廊 - 旅行风景与日常生活瞬间 - 拾光手记": "Gallery - Travel and everyday moments - Shiguang Notes",
    "图片画廊": "Gallery", "旅行风景与日常生活瞬间": "Travel and everyday moments", "全站用户 - 拾光手记": "Members - Shiguang Notes", "最新动态 - 拾光手记的随手记录与即时想法": "Moments - Quick notes and thoughts from Shiguang Notes",
    "时间线归档 - 按时间顺序浏览拾光手记全部文章": "Timeline - Browse all Shiguang Notes posts in chronological order", "Timeline - 按时间顺序浏览拾光手记全部文章": "Timeline - Browse all posts in chronological order", "时间线归档": "Timeline",
    "关于拾光手记": "About Shiguang Notes", "精选文章推荐": "Featured posts", "篇文章": "posts", "拾光手记精选文章": "Featured posts on Shiguang Notes", "关联 GitHub 账号评论": "Connect GitHub to comment", "粗体 <Ctrl+B>": "Bold <Ctrl+B>",
    "斜体 <Ctrl+I>": "Italic <Ctrl+I>", "删除线 <Ctrl+D>": "Strikethrough <Ctrl+D>", "行内代码 <Ctrl+G>": "Inline code <Ctrl+G>", "代码块 <Ctrl+U>": "Code block <Ctrl+U>", "链接 <Ctrl+K>": "Link <Ctrl+K>",
    "无序列表 <Ctrl+L>": "Bullet list <Ctrl+L>", "引用 <Ctrl+;>": "Quote <Ctrl+;>", "插入图片": "Insert image", "撤销 <Ctrl+Z>": "Undo <Ctrl+Z>", "重做 <Ctrl+Y>": "Redo <Ctrl+Y>", "复制到公众号": "Copy to WeChat", "复制到知乎": "Copy to Zhihu",
    "Varen CAD 是面向机械设计的 AI CAD Agent：联网调研、规划 BOM、逐件创建参数化 B-Rep、检查装配并导出 STEP。": "Varen CAD is an AI CAD agent for mechanical design: web research, BOM planning, parametric B-Rep creation part by part, assembly checks and STEP export.",
    "评论用户头像": "Commenter avatar", "更多操作": "More actions", "为评论发放拾光分": "Award Shiguang Points for this comment",
    "访问量按北京时间自然日累计全站页面访问次数，自 2026年12月25日 起逐日记录。": "Page views are counted by Beijing-time calendar day across the site, recorded daily since December 25, 2026.",
    "访问量按北京时间自然日累计全站页面访问次数，将从今日起逐日记录。": "Page views are counted by Beijing-time calendar day across the site and will be recorded daily starting today.",
    "访问量将从今日起自动记录，明天再来就能看到折线啦。": "Page views will be recorded automatically starting today. Come back tomorrow to see the chart.", "年暂未开始记录访问量。": " has no page-view records yet.", "年网站访问量折线图": " website traffic chart",
    "HSH(站长) 的头像": "HSH’s avatar", "评论者头像": "Commenter avatar", "思迈时光个人博客，记录每一刻思考的闪光，于生活中探索成长，于时光里沉淀美好。": "Simai Time personal blog: capturing every flash of thought, growing through life, and finding beauty in time.",
    "一处舒适的避风港": "A cozy harbor.", "HSH(站长) ’s avatar": "HSH’s avatar",
    "管理员通过网站账号保存安全文案；由服务器发布器写入静态仓库，等待 Pages 部署。": "Admins save safe copy via website accounts; the server publisher writes it to the static repository, then waits for Pages deployment.", "返回画廊": "Back to Gallery",
    "友情链接：": "Friends:", "RSS 订阅": "RSS feed", "精选文章列表": "Featured posts list", "条未读通知": "unread notifications", "条未读私信": "unread messages",
    "位关注者。在公开主页查看关注与粉丝列表。": "followers. View followers and following on your public profile.", "条未读": "unread", "删除申请": "Deletion requests", "新发布": "New posts", "此筛选下暂无内容。": "No items under this filter.",
    "媒体预览过期，请重新选择版本。": "Media preview expired. Please select the version again.", "媒体读取失败：": "Failed to load media: ", "· 周期必审关口": "· Scheduled review gate", "拒绝删除的原因": "Reason for rejecting deletion",
    "批准删除": "Approve deletion", "拒绝删除": "Reject deletion", "作者未填写删除原因。": "The author did not provide a deletion reason.", "拒绝理由 ·": "Rejection reason ·", "查看申请删除的公开版本": "View public version subject to deletion",
    "请填写拒绝删除的原因。": "Please provide a reason for rejecting deletion.", "批准删除《": "Approve deletion of “", "》？内容将在同步部署后下架。": "”? The content will go offline after sync and deployment.",
    "删除申请已通过，等待站点同步部署。": "Deletion request approved, waiting for site sync and deployment.", "已拒绝删除申请。": "Deletion request rejected.",
    "决策已保存。批准内容仍需服务器同步和部署。": "Decision saved. Approved content still needs server sync and deployment.", "正在恢复编辑权限…": "Restoring editing permission…", "已允许作者重新编辑投稿。": "The author can edit and resubmit now.",
    "已恢复编辑权限。作者可以在「我的评论」中修改并重新提交。": "Editing permission restored. The author can edit and resubmit in “My comments”.", "删除申请未通过 ·": "Deletion request rejected ·", "图片说明": "Image caption", "草稿": "Draft",
    "转载 ·": "Repost ·", "· 作者": "· Author", "：每": ": every ", "次审核一次，首次发表总数": " reviews, total first-time publications ", "，距下次人工审核": ", until next manual review ", "次": " items", "；审核关口阻塞": "; review gate blocked ",
    "等待下一次人工审批": "Waiting for next manual approval", "正在读取资源…": "Loading assets…", "预览已过期，重新打开可刷新": "Preview expired. Reopen to refresh.", "预览不可用：": "Preview unavailable: ", "移除": "Remove",
    "请选择此内容类型支持的图片或视频。": "Please choose an image or video supported by this content type.", "已达到媒体数量上限。": "Media limit reached.",
    "媒体已上传到私有资源；保存草稿后引用。": "Media uploaded to private assets; it will be referenced after saving the draft.", "未收到有效保存确认。": "No valid save confirmation received.",
    "此版本已提交，请等待审核；修改正文后可另存新版本。": "This version is submitted and awaiting review; edit the body to save a new version.",
    "已提交；审核通过、同步仓库、前端部署完成后才公开。": "Submitted; it becomes public after approval, repository sync and frontend deployment.", "只能编辑自己的同类型作品。": "You can only edit your own works of the same type.", "编辑自己的": "Edit your own ",
    "；已公开内容修改后需要重新审核。": "; edits to published content require review again.", "正在读取我的创作…": "Loading my works…", "继续添加图片": "Add more images", "在本页修改": "Edit on this page",
    "删除这条动态？已公开版本将在服务器同步和部署后移除，历史数据保留用于恢复。": "Delete this moment? The published version is removed after server sync and deployment; historical data is kept for recovery.",
    "已标记删除，等待服务器同步和部署。": "Marked for deletion, waiting for server sync and deployment.", "本图册": "album", "条动态": "moments", "读取失败：": "Failed to read: ",
    "删除此动态？将在下一次同步和部署后移除。": "Delete this moment? It will be removed after the next sync and deployment.", "已标记删除，等待同步部署。": "Marked for deletion, waiting for sync and deployment.", "已取消编辑。": "Editing cancelled.",
    "请填写图册名称。": "Please enter an album title.", "图册已创建，请通过资源中心插入图片，再保存或提交。": "Album created. Insert images via the Asset Center, then save or submit.",
    "暂时无法载入编辑器，请稍后重试。": "Unable to load the editor. Please try again later.", "关闭发放": "Close award dialog", "分数": "Points", "发放理由": "Reason",
    "发放记录和理由会在内容下公开展示。": "The award and reason are shown publicly under the content.", "确认发放": "Confirm award", "1、2、3、5 分分别可达到 V4、V5、V6、V7。": "1, 2, 3 and 5 points can reach V4, V5, V6 and V7 respectively.",
    "查找用户名": "Search username", "查找": "Search", "收分用户": "Recipient", "直接发放的理由仅发放人和收分人可见。": "For direct awards, only the giver and recipient can see the reason.", "我送出的拾光分": "Points I awarded", "刷新记录": "Refresh records",
    "发放": "Award", "关闭鼓励": "Close encouragement dialog", "登录后鼓励": "Log in to encourage", "余额": "Balance", "枚拾光币": " Shiguang Coins", "鼓励金额": "Amount", "鼓励理由": "Reason", "写下想对作者说的话": "Write a message to the author",
    "金额、头像、昵称、时间和理由会公开显示。": "Amount, avatar, nickname, time and reason are shown publicly.", "收到你的鼓励": "Encouragement received", "还没有鼓励。": "No encouragements yet.", "已送出": "Sent", "访问他的网站": "Visit their website",
    "写下评论，支持 **加粗**、*斜体*、[链接](url)、`代码`…": "Write a comment (supports **bold**, *italic*, [link](url), `code`…)", "，可继续加载；此数不是全站匹配总数。": ", more can be loaded; this is not the total site-wide match count.",
    "，已达到搜索页数上限，请缩小关键词。": ", reached the search page limit. Try a narrower keyword.", "用户搜索暂不可用：": "User search is temporarily unavailable: ", "已发放": "Awarded", "拾光分。": "Shiguang Points.", "枚拾光币。": " Shiguang Coins.",
    "余额 ": "Balance ", "送出": "Send", "理由": "Reason",
    "科创诞生于2001年，是科技爱好界的学术平台。包含时间线形式的日常交流、论坛形式的预印本系统、博客形式的专栏系统等，以科技领域的学习、交流、分享、协作为主要活动，同时致力于通过发展科技爱好促进科技教育。多数科技爱好者在少年时代就开启了对科技的热爱，长期自我驱动勤奋学习，因此有许多": "Founded in 2001, KeChuang is an academic platform for science and technology enthusiasts, offering timeline-style daily discussions, a preprint system in forum form, and a column system in blog form. Its main activities are learning, exchange, sharing and collaboration in science and technology, and it works to advance tech education through hobby development. Most enthusiasts discover their passion in their youth and keep learning through long-term self-motivation, so many",
    "魏文超的个人网站": "Wei Wenchao’s personal website"
  };


  Object.assign(DICT, {
    "HSH(站长)": "HSH (Owner)",
    "HSH(站长) / @hshspacex": "HSH (Owner) / @hshspacex",
    "HSH(站长)的头像": "HSH (Owner)’s avatar",
    "配图": "Image",
    "记录思考，也记录生活：飞控、火箭、代码与读书笔记。": "Recording thoughts and life: flight control, rockets, code and reading notes."
  });


  Object.assign(DICT, {
    "画册": "Albums",
    "查看内容": "View content"
  });


  Object.assign(DICT, {
    "评论这条动态": "Comment on this moment",
    "：": ":"
  });

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var RULES = [
    [/^展开 (\d+) 条回复$/, 'Show $1 replies'],
    [/^(\d+) 条回复$/, '$1 replies'],
    [/^(\d+) 分钟阅读$/, '$1 min read'],
    [/^(\d+) 分钟$/, '$1 min'],
    [/^第 (\d+) 页 \/ 共 (\d+) 页$/, 'Page $1 of $2'],
    [/^第 (\d+) 页$/, 'Page $1'],
    [/^共 (\d+) 个站点$/, '$1 sites'],
    [/^共 (\d+) 条评论$/, '$1 comments'],
    [/^(\d+) 天前$/, '$1 days ago'],
    [/^(\d+) 小时前$/, '$1 hours ago'],
    [/^(\d+) 分钟前$/, '$1 minutes ago'],
    [/^(\d+) 周前$/, '$1 weeks ago'],
    [/^(\d+) 年前$/, '$1 years ago'],
    [/^(\d+) 个月前$/, '$1 months ago'],
    [/^(\d+) 条评论$/, '$1 comments'],
    [/^(\d+) 次浏览$/, '$1 views'],
    [/^(\d+) 张照片$/, '$1 photos'],
    [/^(\d+) 篇文章$/, '$1 posts'],
    [/^(\d+) 个分类$/, '$1 categories'],
    [/^(\d+) 位用户$/, '$1 users'],
    [/^(\d+) 项内容$/, '$1 items'],
    [/^(\d+) 条$/, '$1 items'],
    [/^(\d+) 分$/, '$1 pts'],
    [/^已显示 (\d+) 位用户$/, 'Showing $1 members'],
    [/^(\d+) 个结果$/, '$1 results'],
    [/^回复 @(.+)$/, 'Reply @$1'],
    [/^发自 (.+)$/, 'Sent from $1'],
    [/^全部 · 内容 (\d+)$/, 'All · Content $1'],
    [/^文章 (\d+)$/, 'Posts $1'],
    [/^动态 (\d+)$/, 'Moments $1'],
    [/^评论 (\d+)$/, 'Comments $1'],
    [/^用户 (\d+)$/, 'Users $1'],
    [/^内容 (\d+)$/, 'Content $1'],
    [/^(\d{4}) 年$/, '$1'],
    [/^(\d+) 粉丝$/, '$1 followers'],
    [/^(\d+) 关注$/, '$1 following'],
    [/^(\d+) 条未读通知$/, '$1 unread notifications'],
    [/^(\d+) 条未读私信$/, '$1 unread messages'],
    [/^(\d+) 条未读$/, '$1 unread'],
    [/^(\d+) 位关注者。在公开主页查看关注与粉丝列表。$/, '$1 followers. View followers and following on your public profile.'],
    [/^(\d+) 枚拾光币$/, '$1 Shiguang Coins'],
    [/^已发放 (\d+) 拾光分。$/, 'Awarded $1 Shiguang Points.'],
    [/^已向 @(.+) 发放 (\d+) 拾光分。$/, 'Awarded $2 Shiguang Points to @$1.'],
    [/^已送出 (\d+) 枚拾光币。$/, 'Sent $1 Shiguang Coins.'],
    [/^余额 (\d+(?:\.\d+)?) 枚拾光币$/, 'Balance: $1 Shiguang Coins'],
    [/^已加载 (\d+) 位公开用户$/, 'Loaded $1 public users'],
    [/^配图(\d+)$/, 'Image $1'],
    [/^(.+)的头像$/, '$1’s avatar'],
    [/^(.+) 图标$/, '$1 icon'],
    [/^(\d{4}) 年访问量$/, '$1 page views'],
    [/^(\d{4}) 年记录天数$/, '$1 tracked days'],
    [/^(\d{4}) 年暂未开始记录访问量。$/, 'No page views recorded for $1 yet.'],
    [/^(\d{4}) 年网站访问量折线图$/, '$1 website traffic chart'],
    [/^(\d{4}) 年$/, '$1'],
    [/^(\d+) 粉丝$/, '$1 followers'],
    [/^(\d+) 关注$/, '$1 following'],
    [/^(\d+) 条未读通知$/, '$1 unread notifications'],
    [/^(\d+) 条未读私信$/, '$1 unread messages'],
    [/^(\d+) 条未读$/, '$1 unread'],
    [/^(\d+) 位关注者。在公开主页查看关注与粉丝列表。$/, '$1 followers. View followers and following on your public profile.'],
    [/^(\d+) 枚拾光币$/, '$1 Shiguang Coins'],
    [/^已发放 (\d+) 拾光分。$/, 'Awarded $1 Shiguang Points.'],
    [/^已向 @(.+) 发放 (\d+) 拾光分。$/, 'Awarded $2 Shiguang Points to @$1.'],
    [/^已送出 (\d+) 枚拾光币。$/, 'Sent $1 Shiguang Coins.'],
    [/^余额 (\d+(?:\.\d+)?) 枚拾光币$/, 'Balance: $1 Shiguang Coins'],
    [/^已加载 (\d+) 位公开用户$/, 'Loaded $1 public users']
  ];

  var ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  var SKIP = 'title,pre,script,style,noscript,textarea,code,.vditor-reset,.cm-editor,.cm-content,[contenteditable],[data-no-i18n],.no-i18n,.i18n-skip,.i18n-no-translate';

  var textOrig = new WeakMap();
  var textLast = new WeakMap();
  var attrState = new WeakMap();
  var trackedText = [];
  var trackedAttrs = [];
  var observer = null;

  /* ===== 内容自动翻译（中文 → 英文，失败保留原文） ===== */
  var AUTO_CACHE_KEY = 'blog-auto-translate-en-v1';
  var AUTO_API = /(^|\.)github\.io$/i.test(location.hostname)
    ? 'https://hsh-personal-blog.pages.dev/api/translate'
    : '/api/translate';
  var CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
  var autoCache = Object.create(null);
  var autoNodes = new Map();
  var autoQueue = [];
  var autoQueued = Object.create(null);
  var autoPending = Object.create(null);
  var autoFailed = Object.create(null);
  var autoTimer = 0;
  var autoSaveTimer = 0;
  var autoActive = 0;

  function loadAutoCache() {
    try {
      var raw = localStorage.getItem(AUTO_CACHE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      var map = parsed && parsed.map;
      if (!map || typeof map !== 'object') return;
      Object.keys(map).forEach(function (key) {
        if (typeof map[key] === 'string' && map[key]) autoCache[key] = map[key];
      });
    } catch (error) { /* 缓存不可用不影响翻译 */ }
  }
  function scheduleSaveAutoCache() {
    if (autoSaveTimer) return;
    autoSaveTimer = setTimeout(function () {
      autoSaveTimer = 0;
      try {
        var keys = Object.keys(autoCache);
        if (keys.length > 1400) {
          for (var i = 0; i < keys.length - 1400; i++) delete autoCache[keys[i]];
        }
        localStorage.setItem(AUTO_CACHE_KEY, JSON.stringify({ v: 1, map: autoCache }));
      } catch (error) {
        try {
          var all = Object.keys(autoCache);
          var half = Object.create(null);
          for (var j = Math.floor(all.length / 2); j < all.length; j++) half[all[j]] = autoCache[all[j]];
          autoCache = half;
          localStorage.setItem(AUTO_CACHE_KEY, JSON.stringify({ v: 1, map: autoCache }));
        } catch (e2) { /* ignore */ }
      }
    }, 400);
  }
  function splitCore(raw) {
    if (typeof raw !== 'string' || !raw) return null;
    var match = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    if (!match) return null;
    var core = match[2].replace(/\s+/g, ' ').trim();
    if (!core) return null;
    return { lead: match[1], core: core, trail: match[3] };
  }
  function queueAuto(core, node) {
    if (!CJK_RE.test(core)) return '';
    if (has(autoCache, core)) return autoCache[core];
    if (node) {
      var list = autoNodes.get(core);
      if (!list) { list = []; autoNodes.set(core, list); }
      if (list.indexOf(node) === -1) list.push(node);
    }
    if (!autoPending[core] && !autoFailed[core] && !autoQueued[core] && core.length <= 3800) {
      autoQueued[core] = true;
      autoQueue.push(core);
      scheduleAutoFlush();
    }
    return '';
  }
  function autoValue(raw, node) {
    if (current !== 'en' || typeof raw !== 'string' || !CJK_RE.test(raw)) return '';
    var parts = splitCore(raw);
    if (!parts || !CJK_RE.test(parts.core)) return '';
    var translated = queueAuto(parts.core, node);
    return translated ? parts.lead + translated + parts.trail : '';
  }
  function scheduleAutoFlush() {
    if (autoTimer || current !== 'en') return;
    autoTimer = setTimeout(function () { autoTimer = 0; flushAuto(); }, 120);
  }
  function flushAuto() {
    if (current !== 'en' || !autoQueue.length) return;
    if (autoActive >= 2) { scheduleAutoFlush(); return; }
    var batch = [];
    var chars = 0;
    while (autoQueue.length && batch.length < 20) {
      var text = autoQueue.shift();
      delete autoQueued[text];
      if (!text || has(autoCache, text) || autoPending[text] || autoFailed[text]) continue;
      if (batch.length && chars + text.length > 2600) {
        autoQueue.unshift(text);
        autoQueued[text] = true;
        break;
      }
      batch.push(text);
      chars += text.length;
    }
    if (!batch.length) { if (autoQueue.length) scheduleAutoFlush(); return; }
    batch.forEach(function (text) { autoPending[text] = true; });
    autoActive++;
    var controller = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, 28000);
    fetch(AUTO_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: batch, to: 'en' }),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      var list = data && data.translations;
      if (!Array.isArray(list)) throw new Error('bad response');
      var changed = false;
      batch.forEach(function (orig, index) {
        delete autoPending[orig];
        var translated = list[index];
        if (typeof translated === 'string' && translated.trim() && translated.trim() !== orig) {
          var clean = translated.trim();
          autoCache[orig] = clean;
          changed = true;
          applyAutoResult(orig, clean);
        } else {
          autoFailed[orig] = true;
        }
      });
      if (changed) scheduleSaveAutoCache();
    }).catch(function () {
      batch.forEach(function (orig) { delete autoPending[orig]; autoFailed[orig] = true; });
    }).then(function () {
      clearTimeout(timer);
      autoActive--;
      if (autoQueue.length) scheduleAutoFlush();
    });
  }
  function applyAutoResult(orig, translated) {
    if (current !== 'en') return;
    var nodes = autoNodes.get(orig);
    if (nodes) {
      var alive = [];
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (!node || !node.parentNode || inSkip(node)) continue;
        var raw = textOrig.get(node);
        var parts = splitCore(raw);
        if (!parts || parts.core !== orig) continue;
        var out = parts.lead + translated + parts.trail;
        if (node.nodeValue !== out) { textLast.set(node, out); node.nodeValue = out; }
        alive.push(node);
      }
      autoNodes.set(orig, alive);
    }
    applyTitle();
  }

  function has(object, key) { return Object.prototype.hasOwnProperty.call(object, key); }

  function translateCore(core) {
    if (!core) return core;
    if (has(DICT, core)) return DICT[core];
    var lv = /^拾光等级 (V\d+) · (.+)，距 (V\d+)（(.+)）还差 (\d+) 项$/.exec(core);
    if (lv) return 'Shiguang Level ' + lv[1] + ' · ' + translateCore(lv[2]) + ', ' + lv[5] + ' items to ' + lv[3] + ' (' + translateCore(lv[4]) + ')';
    var lvd = /^距 (V\d+)（(.+)）还差 (\d+) 项$/.exec(core);
    if (lvd) return lvd[3] + ' items to ' + lvd[1] + ' (' + translateCore(lvd[2]) + ')';
    var lvs = /^拾光等级 (V\d+)：已满足 (\d+) \/ 需 (\d+) 项（任意 (\d+) 项）$/.exec(core);
    if (lvs) return 'Shiguang Level ' + lvs[1] + ': ' + lvs[2] + ' of ' + lvs[3] + ' requirements met (' + lvs[4] + ' required)';
    var catGeneral = /^要去「(.+)」看看喵~$/.exec(core);
    if (catGeneral) return 'Let’s check out “' + translateCore(catGeneral[1]) + '” meow~';
    var catUser = /^去「(.+)」的主页逛逛喵~$/.exec(core);
    if (catUser) return 'Let’s visit “' + translateCore(catUser[1]) + '”’s profile, meow~';
    var catFriend = /^串门时间！去「(.+)」坐坐喵~$/.exec(core);
    if (catFriend) return 'Visiting time! Let’s drop by “' + translateCore(catFriend[1]) + '” for a visit, meow~';
    var catRepo = /^仓库「(.+)」等你 star 喵~$/.exec(core);
    if (catRepo) return 'Repo “' + translateCore(catRepo[1]) + '” awaits your star, meow~';
    var catIntro = /^我是 (.+?)，(.+?)~ 点我有惊喜~$/.exec(core);
    if (catIntro) return 'I’m ' + translateCore(catIntro[1]) + ', ' + translateCore(catIntro[2]) + '~ Click me for a surprise~';
    if (core === 'Star cat 在此!') return 'Star cat is here!';
    if (core === 'Star cat 陪你写代码') return 'Star cat is coding with you';
    var dm = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s+(\d{1,2}:\d{2}))?$/.exec(core);
    if (dm) return MONTHS[Number(dm[2]) - 1] + ' ' + Number(dm[3]) + ', ' + dm[1] + (dm[4] ? ' ' + dm[4] : '');
    var md = /^(\d{1,2})月(\d{1,2})日$/.exec(core);
    if (md) return MONTHS[Number(md[1]) - 1] + ' ' + Number(md[2]);
    var ym = /^(\d{4})年(\d{1,2})月$/.exec(core);
    if (ym) return MONTHS_FULL[Number(ym[2]) - 1] + ' ' + ym[1];
    var mo = /^(\d{1,2}) ?月$/.exec(core);
    if (mo) return MONTHS[Number(mo[1]) - 1];
    var quote = /^「(.+)」$/.exec(core);
    if (quote) return '“' + translateCore(quote[1]) + '”';
    var prefix = /^(更新于|加入于|评论于|发布于)\s*(.+)$/.exec(core);
    if (prefix) {
      var label = { '更新于': 'Updated', '加入于': 'Joined', '评论于': 'Commented on', '发布于': 'Published' }[prefix[1]];
      return label + ' ' + translateCore(prefix[2]);
    }
    if (core.indexOf(' · ') !== -1) {
      var changed = false;
      var mapped = core.split(' · ').map(function (part) {
        var trimmed = part.trim();
        var translated = translateCore(trimmed);
        if (translated !== trimmed) changed = true;
        return translated;
      });
      if (changed) return mapped.join(' · ');
    }
    if (core.indexOf(' - ') !== -1) {
      var tchanged = false;
      var tparts = core.split(' - ').map(function (part) {
        var ttrim = part.trim();
        var ttrans = translateCore(ttrim);
        if (ttrans !== ttrim) tchanged = true;
        return ttrans;
      });
      if (tchanged) return tparts.join(' - ');
    }
    for (var i = 0; i < RULES.length; i++) {
      if (RULES[i][0].test(core)) return core.replace(RULES[i][0], RULES[i][1]);
    }
    return core;
  }
  /* 保留原文本前后的空白，只翻译主体（中文原文 → 英文）。 */
  function translateValue(raw) {
    if (typeof raw !== 'string' || !raw) return raw;
    var match = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    if (!match) return raw;
    var core = match[2].replace(/\s+/g, ' ').trim();
    if (!core) return raw;
    var out = translateCore(core);
    return out === core ? raw : match[1] + out + match[3];
  }

  function inSkip(node) {
    var el = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(el && el.closest && el.closest(SKIP));
  }

  function applyTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    if (inSkip(node)) return;
    var value = node.nodeValue;
    if (!textOrig.has(node)) { textOrig.set(node, value); trackedText.push(node); }
    else if (textLast.get(node) !== value) { textOrig.set(node, value); }
    var orig = textOrig.get(node);
    var out = orig;
    if (current === 'en') {
      var shortLink = node.parentElement && node.parentElement.closest ? node.parentElement.closest('.footer-friend[data-en-short]') : null;
      if (shortLink) {
        out = shortLink.getAttribute('data-en-short') || translateValue(orig);
      } else {
        out = translateValue(orig);
        if (CJK_RE.test(out)) {
          var autoOut = autoValue(orig, node);
          out = autoOut || orig;
        }
      }
    }
    if (value !== out) { textLast.set(node, out); node.nodeValue = out; }
    else if (current === 'en') { textLast.set(node, value); }
  }

  function applyAttr(el, attr) {
    if (!el || el.nodeType !== 1 || !el.hasAttribute(attr)) return;
    if (inSkip(el) && !(el.matches && el.matches('textarea,[contenteditable]'))) return;
    var value = el.getAttribute(attr);
    var state = attrState.get(el);
    if (!state) { state = {}; attrState.set(el, state); }
    var rec = state[attr];
    if (!rec) { rec = { orig: value, last: null }; state[attr] = rec; trackedAttrs.push([el, attr, rec]); }
    else if (rec.last !== value) { rec.orig = value; }
    var out = current === 'en' ? translateValue(rec.orig) : rec.orig;
    if (value !== out) { rec.last = out; el.setAttribute(attr, out); }
    else rec.last = value;
  }

  function collect(root) {
    if (!root || !document.createTreeWalker) return;
    if (root.nodeType === 3) { applyTextNode(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (var i = 0; i < nodes.length; i++) applyTextNode(nodes[i]);
    var sel = '[' + ATTRS.join('],[') + ']';
    var elements = root.querySelectorAll ? root.querySelectorAll(sel) : [];
    for (var j = 0; j < elements.length; j++) {
      for (var k = 0; k < ATTRS.length; k++) if (elements[j].hasAttribute(ATTRS[k])) applyAttr(elements[j], ATTRS[k]);
    }
    if (root.nodeType === 1) for (var m = 0; m < ATTRS.length; m++) if (root.hasAttribute(ATTRS[m])) applyAttr(root, ATTRS[m]);
  }

  function onMutations(mutations) {
    if (current !== 'en') return;
    var titleChanged = false;
    for (var i = 0; i < mutations.length; i++) {
      var mutation = mutations[i];
      if (mutation.target && (mutation.target.nodeName === 'TITLE' || (mutation.target.querySelector && mutation.target.querySelector('title')))) titleChanged = true;
      if (mutation.type === 'childList') {
        for (var j = 0; j < mutation.addedNodes.length; j++) collect(mutation.addedNodes[j]);
      } else if (mutation.type === 'characterData') {
        applyTextNode(mutation.target);
      } else if (mutation.type === 'attributes') {
        applyAttr(mutation.target, mutation.attributeName);
      }
    }
    if (titleChanged) applyTitle();
  }

  function startObserver() {
    if (observer || !window.MutationObserver || !document.body) return;
    observer = new MutationObserver(onMutations);
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  function restoreChinese() {
    trackedText.forEach(function (node) {
      var orig = textOrig.get(node);
      if (orig === undefined) return;
      if (node.nodeValue !== orig) { textLast.set(node, orig); node.nodeValue = orig; }
    });
    trackedAttrs.forEach(function (entry) {
      var el = entry[0], attr = entry[1], rec = entry[2];
      if (el && el.hasAttribute && rec && rec.orig !== null) {
        if (el.getAttribute(attr) !== rec.orig) el.setAttribute(attr, rec.orig);
        rec.last = rec.orig;
      }
    });
  }

  var titleOrig = document.title;
  var titleLastSet = null;
  function applyTitle() {
    if (titleLastSet !== null && document.title !== titleLastSet && document.title !== titleOrig) {
      titleOrig = document.title;
    }
    var next = current === 'en' ? translateValue(titleOrig) : titleOrig;
    if (current === 'en' && CJK_RE.test(next)) {
      var titleAuto = autoValue(titleOrig, null);
      next = titleAuto || titleOrig;
    }
    titleLastSet = next;
    if (document.title !== next) document.title = next;
  }

  var GLOBE_SVG = '<svg class="lang-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 2.5 4.1 5.5 4.1 9s-1.4 6.5-4.1 9c-2.7-2.5-4.1-5.5-4.1-9S9.3 5.5 12 3z"/></svg>';

  function updateButton() {
    var btn = document.getElementById('langToggle');
    if (!btn) return;
    if (!btn.querySelector('.lang-icon')) {
      var label = btn.querySelector('.lang-label');
      if (label) label.remove();
      btn.insertAdjacentHTML('afterbegin', GLOBE_SVG);
    }
    var title = current === 'en' ? 'Switch to Chinese' : 'Switch to English';
    btn.setAttribute('aria-label', title);
    btn.setAttribute('title', title);
  }

  function setLang(next) {
    var target = next === 'en' ? 'en' : 'zh';
    if (target === current) { updateButton(); return; }
    current = target;
    writeLang(current);
    document.documentElement.lang = current === 'en' ? 'en' : 'zh-CN';
    applyTitle();
    if (current === 'en') {
      collect(document.body);
      startObserver();
    } else {
      if (observer) { observer.disconnect(); observer = null; }
      restoreChinese();
    }
    updateButton();
    document.dispatchEvent(new CustomEvent('blog-lang-change', { detail: { lang: current } }));
  }

  function setup() {
    loadAutoCache();
    var btn = document.getElementById('langToggle');
    if (btn && !btn.__i18nBound) {
      btn.__i18nBound = true;
      btn.addEventListener('click', function () { setLang(current === 'en' ? 'zh' : 'en'); });
    }
    document.documentElement.lang = current === 'en' ? 'en' : 'zh-CN';
    writeLang(current);
    applyTitle();
    if (current === 'en') { collect(document.body); startObserver(); }
    updateButton();
  }

  window.addEventListener('storage', function (event) {
    if (event.key === STORAGE_KEY && (event.newValue === 'en' || event.newValue === 'zh') && event.newValue !== current) setLang(event.newValue);
  });

  window.I18N = {
    getLang: function () { return current; },
    setLang: setLang,
    toggle: function () { setLang(current === 'en' ? 'zh' : 'en'); },
    t: function (text) { return current === 'en' ? translateValue(text) : text; },
    autoState: function () { return { cached: Object.keys(autoCache).length, queued: autoQueue.length, pending: Object.keys(autoPending).length, failed: Object.keys(autoFailed).length }; }
  };

  if (document.body) setup();
  else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
  else setup();
})();
