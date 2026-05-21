# StatPilot AI 統計領航系統

這是一個 AI 統計研究助教系統 MVP 版本，功能包含：

1. 輸入研究主題、研究問題、研究假設
2. 設定自變項、依變項、共變項、研究設計
3. 上傳 CSV 資料
4. 自動產生資料摘要
5. 呼叫 OpenRouter AI 建議統計方法
6. 輸出：
   - 建議主要分析
   - 使用原因
   - 前提假設
   - 不建議的方法
   - 後續還可以做哪些分析
   - APA 寫法

## 安裝

```bash
npm install
npm run dev
```

## 環境變數

請複製 `.env.example` 成 `.env.local`

```bash
cp .env.example .env.local
```

填入：

```env
VITE_SUPABASE_URL=你的_SUPABASE_PROJECT_URL
VITE_SUPABASE_ANON_KEY=你的_SUPABASE_ANON_KEY
OPENROUTER_API_KEY=你的_OPENROUTER_API_KEY
```

## Supabase SQL

請到 Supabase SQL Editor 執行 `supabase/schema.sql`。

## 部署到 Vercel

1. 推上 GitHub
2. 到 Vercel Import Git Repository
3. 加入 Environment Variables：
   - VITE_SUPABASE_URL
   - VITE_SUPABASE_ANON_KEY
   - OPENROUTER_API_KEY
4. Deploy
