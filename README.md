# AI 随手记 — 零代码保姆级部署 & 安卓 APK 获取指南（V3.1）

> **完全免费 · 全程免绑信用卡 · 鹅黄极简 · 智能助手驱动**：
> - **AI 模型**：Google AI Studio 免费层级（主力 `Gemini 2.5 Flash-Lite`，复杂分析自动切换 `Gemini 2.5 Flash`）
> - **云端后端 + 数据库**：Cloudflare Workers + D1（5GB 免费 SQLite，永不休眠、毫秒响应）
> - **每周静默自学习**：你在页面里修改过的任何分类、备注或时间，每周日 23:55 由云端定时任务静默提炼习惯规则，越用越懂你
> - **安卓 App（APK）**：GitHub Actions 免费云端编译生成 `AI随手记.apk`，电脑无需安装 Android Studio

---

## 产品核心结构一览（极简 3 栏）

| 底部栏 | 主要能力 |
| :--- | :--- |
| **助手** | 唯一聊天输入框（自动带入手机本地日期时间）：一句话完成记账、记事设提醒、建待办、建任务卡打卡、修改删除与问答分析；所有结果卡片均支持**点击直接修改** |
| **日程** | `待办`（日期切换 + 逾期一键顺延至今日 + 手动勾选/编辑）、`任务卡`（卡片直接 `+1 打卡`、详情补卡/撤销/编辑）、`记事`（全部/提醒/记事筛选 + 编辑） |
| **看板** | `账单 / 任务 / 待办 / 记事` 四板块统一支持 `按月 / 按年 / 自定义`；账单含**待补金额一键补填**、**分类排行 / 全部流水切换**与大类下钻；顶部双按钮分工明确：**「导出报表」**毫秒直出纯数据 Excel，**「AI 分析」**跳回助手以聊天输出报告方便接着追问 |

> 分类管理与 AI 学习偏好不在手机端展示；所有误删操作均提供 5 秒顶部**「撤销」**按钮。

---

## 准备工作（仅需一次）

1. 电脑安装 **Node.js 20+**（LTS 绿色安装包，一路点 Next 即可）：https://nodejs.org/
2. 免费申请 **Google AI Studio API Key**（免绑卡）：
   - 打开 https://aistudio.google.com/apikey 并用谷歌账号登录
   - 点击 **Create API key**，复制生成的 `AIza...` 密钥存到记事本备用
3. 注册 **Cloudflare 免费账号**（无需绑卡）：https://dash.cloudflare.com/sign-up

---

## 第一步：把后端部署到 Cloudflare（3 分钟）

> Windows 用户可以直接双击项目根目录的 `deploy-backend.bat` 跟着中文提示走，也可以手动在 `backend` 文件夹里打开 PowerShell 依次粘贴以下命令：

### 1.1 安装依赖并登录 Cloudflare
```powershell
cd backend
npm install
npx wrangler login
```
浏览器弹出后点 **Allow** 即可。

### 1.2 创建免费云数据库（D1）
```powershell
npx wrangler d1 create ai-life-db
```
复制屏幕打印出的 `database_id = "xxxxxxxx-..."`，打开 `backend/wrangler.toml`，替换掉其中的 `00000000-0000-0000-0000-000000000000` 并保存。

### 1.3 建表并导入固定分类
```powershell
npm run db:init:remote
npm run db:seed:remote
```

### 1.4 设置你的固定账号密码和 AI 密钥
依次运行以下 4 条命令（每条执行后输入对应值并按回车，屏幕不会回显输入内容属于正常保护）：
```powershell
npx wrangler secret put ADMIN_USERNAME
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put JWT_SECRET
npx wrangler secret put GEMINI_API_KEY
```
- `ADMIN_USERNAME`：例如 `admin`
- `ADMIN_PASSWORD`：自己设一个安全密码（以后改密码会自动让旧设备登录态失效）
- `JWT_SECRET`：随便打一串 24~32 位以上的字母数字（**必须不少于 16 位**）
- `GEMINI_API_KEY`：粘贴准备工作中申请的 `AIza...`

### 1.5 发布上线
```powershell
npm run deploy
```
部署成功后会得到你的专属云端网址，例如：
`https://ai-life-agent-backend.你的名字.workers.dev`

> **国内直连重要提醒**：
> Cloudflare 默认的 `*.workers.dev` 域名在国内移动网络下可能不稳定或无法直连。
> 若你在国内使用手机流量直连，建议在 Cloudflare 后台把自己的自定义域名绑定到该 Worker 的 **Custom Domains**（例如 `https://note-api.你的域名.com`），填在 App 登录页的「服务地址」里即可稳定直连，且免费享有 Cloudflare HTTPS 证书！

---

## 第二步：用 GitHub 免费云端打包「AI随手记.apk」（3 分钟）

1. 打开 https://github.com 注册/登录免费账号，右上角 `+` → **New repository** 创建一个**私有仓库（Private）**，例如 `ai-life-agent`。
2. 将当前整个项目文件夹上传/推送到该仓库。
3. 在 GitHub 仓库顶部点击 **Actions** → 左侧点 **「免费云端打包安卓 APK」** → 右侧点 **「Run workflow」**：
   - 在 `api_base_url` 输入框粘贴你的云端后端网址（不填也可以，打开 App 时在登录页展开「服务地址」填入并点「测试连接」）；
   - 点击绿色 **「Run workflow」** 开始打包。
4. 等待约 2~3 分钟出现绿色对勾后，点进去拉到底部 **Artifacts**，下载 `AI随手记-Android-APK-v3.1-xxx` 解压，把里面的 `AI随手记.apk` 发到安卓手机安装即可！

### 可选：配置固定签名密钥（以后更新 App 直接覆盖安装，不丢登录态）
默认打包生成的是 Debug APK；如果你希望未来升级直接覆盖安装，只需在本地装有 JDK 的电脑上生成一次密钥，并填入 GitHub 仓库的 `Settings → Secrets and variables → Actions`：
- `ANDROID_KEYSTORE_BASE64`：`release.keystore` 文件的 Base64 编码
- `ANDROID_KEYSTORE_PASSWORD`：密钥库密码
- `ANDROID_KEY_ALIAS`：别名
- `ANDROID_KEY_PASSWORD`：别名密码

---

## 第三步：日常使用示例

登录一次保持 30 天免密（活跃使用会自动无感续期）。在**助手**页直接说：
- **记账**：`早上吃了一个包子花了5块` / `买青菜和鸡蛋42.5` / `刚才那笔包子其实算零食，帮我改一下`
- **记事与定时提醒**：`明天去拿体检报告` / `明天上午9点提醒我交房租`（到期不仅 App 内弹窗，Android 后台也会推送系统通知）
- **每日待办**：`今天要整理周报和买电池` / `周报搞定了，勾掉`（也可直接在对话卡片或日程页手动勾选）
- **任务卡打卡**：`建个每周健身3次的任务卡` / `今天健身打卡了`（也可直接在日程页点 `+1 打卡` 或补卡）
- **报表导出与 AI 分析**：
  - 到 **看板** 选好「按月 / 按年 / 自定义」→ 点 **导出报表**，可选「导出当前板块（双 Sheet 纯数据）」「导出全部板块综合表」或「导出全量历史备份」
  - 点 **AI 分析** 会自动带着当前筛选条件切回助手，给出带同期对比的分析报告，直接接着追问即可！

---

## 附：本地电脑体验

1. 复制 `backend/.dev.vars.example` 改名为 `backend/.dev.vars`，填入你的 `GEMINI_API_KEY`（并保持 `JWT_SECRET` 不少于 16 位）。
2. 终端 1 启动后端：
   ```powershell
   cd backend
   npm install
   npm run db:init:local
   npm run db:seed:local
   npm run dev
   ```
3. 终端 2 启动前端：
   ```powershell
   cd mobile-app
   npm install
   npm run dev
   ```
4. 浏览器打开 `http://localhost:5173`，输入 `.dev.vars` 里的账号密码即可体验！
