export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Only POST method is allowed' })
  }

  try {
    const {
      researchTopic,
      researchQuestion,
      hypothesis,
      independentVariable,
      dependentVariable,
      covariateVariable,
      designType,
      sampleDescription,
      dataSummary
    } = req.body || {}

    if (!process.env.OPENROUTER_API_KEY) {
      return res.status(500).json({
        error: 'OPENROUTER_API_KEY is not set. Please add it to Vercel Environment Variables or .env.local.'
      })
    }

    const prompt = `
你是一位教育研究、統計方法與 APA 第七版寫作專家。
請根據下列研究資訊與資料摘要，判斷最適合的統計方法，並教使用者如何理解與運用。

【研究主題】
${researchTopic || '未提供'}

【研究問題】
${researchQuestion || '未提供'}

【研究假設】
${hypothesis || '未提供'}

【自變項】
${independentVariable || '未提供'}

【依變項】
${dependentVariable || '未提供'}

【共變項 / 控制變項】
${covariateVariable || '未提供'}

【研究設計】
${designType || '未提供'}

【樣本描述】
${sampleDescription || '未提供'}

【資料摘要】
${JSON.stringify(dataSummary || {}, null, 2)}

請用繁體中文回答，並固定使用以下格式：

# 一、建議主要統計方法
請說明最適合的方法，最多 2 種。

# 二、為什麼適合
請根據自變項、依變項、共變項、組別、前後測與資料型態解釋。

# 三、分析前要檢查的條件
請列出常態性、變異數同質性、極端值、遺漏值、樣本數、量表信度等。

# 四、不建議使用的方法
請指出容易誤用的方法與原因。

# 五、還可以做哪些延伸分析
請依照資料可能包含的欄位，建議 t 檢定、ANOVA、ANCOVA、相關、迴歸、信度、EFA、中介、調節、質性補充等。

# 六、教學版白話說明
請用初學者能理解的方式說明。

# 七、APA 第七版寫法草稿
請產生可放在論文第三章或第四章的文字。
`

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://ai-stats-tutor.local',
        'X-Title': 'AI Stats Tutor'
      },
      body: JSON.stringify({
        model: 'openai/gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: '你是一位嚴謹、清楚、適合教研究生的統計研究助教。'
          },
          {
            role: 'user',
            content: prompt
          }
        ],
        temperature: 0.3
      })
    })

    const data = await response.json()

    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || 'OpenRouter request failed',
        raw: data
      })
    }

    const content = data.choices?.[0]?.message?.content || 'AI 沒有回傳內容'
    return res.status(200).json({ content })
  } catch (error) {
    return res.status(500).json({ error: error.message })
  }
}
