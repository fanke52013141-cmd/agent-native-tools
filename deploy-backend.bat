@echo off
chcp 65001 >nul
echo ============================================
echo   AI 随手记 V3.1 - Cloudflare 后端一键部署助手
echo ============================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 未检测到 Node.js，请先前往 https://nodejs.org/ 安装 Node.js 20+ 后再运行。
  pause
  exit /b 1
)

cd /d "%~dp0backend"

echo [1/5] 正在安装后端依赖...
call npm install
if %errorlevel% neq 0 (
  echo [错误] 依赖安装失败，请检查网络连接。
  pause
  exit /b 1
)

echo.
echo [2/5] 检查 Cloudflare 登录状态（如未登录将自动打开浏览器，请点击 Allow）...
call npx wrangler whoami >nul 2>nul
if %errorlevel% neq 0 (
  call npx wrangler login
)

echo.
echo [提示] 请确认你已经在 backend\wrangler.toml 里替换好了自己的 database_id。
echo       如果还没创建数据库，请先另开窗口执行：npx wrangler d1 create ai-life-db
set /p READY="确认 wrangler.toml 已填好 database_id？(输入 y 继续): "
if /i not "%READY%"=="y" (
  echo 已取消。填好 database_id 后重新双击本脚本即可。
  pause
  exit /b 0
)

echo.
echo [3/5] 正在初始化远端 D1 数据表与固定分类...
call npm run db:init:remote
call npm run db:seed:remote

echo.
set /p SET_SECRETS="是否需要现在设置账号、密码、JWT_SECRET 和 GEMINI_API_KEY？(y/n): "
if /i "%SET_SECRETS%"=="y" (
  echo - 请输入登录用户名（例如 admin）：
  call npx wrangler secret put ADMIN_USERNAME
  echo - 请输入登录密码：
  call npx wrangler secret put ADMIN_PASSWORD
  echo - 请输入加密密钥 JWT_SECRET（随便输入 24 位以上字母数字）：
  call npx wrangler secret put JWT_SECRET
  echo - 请粘贴 Google AI Studio 密钥（AIza 开头）：
  call npx wrangler secret put GEMINI_API_KEY
)

echo.
echo [5/5] 正在发布部署到 Cloudflare Workers...
call npm run deploy
if %errorlevel% neq 0 (
  echo [错误] 部署失败，请查看上方报错信息。
  pause
  exit /b 1
)

echo.
echo ============================================
echo   部署完成！请复制上方显示的 https://... 网址
echo   用于 GitHub Actions 打包 APK 或填入 App 服务地址。
echo ============================================
pause
