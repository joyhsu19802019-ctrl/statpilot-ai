import { useMemo, useState } from 'react'
import Papa from 'papaparse'
import { jStat } from 'jstat'
import {
  Brain,
  Upload,
  Database,
  FileText,
  Sparkles,
  ClipboardCopy,
  Calculator,
  ShieldCheck
} from 'lucide-react'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts'
import { saveAs } from 'file-saver'
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  HeadingLevel
} from 'docx'
import { supabase } from './supabaseClient'

const emptyForm = {
  researchTopic: '',
  researchQuestion: '',
  hypothesis: '',
  independentVariable: '',
  dependentVariable: '',
  covariateVariable: '',
  designType: '',
  sampleDescription: ''
}

function inferType(values) {
  const clean = values.filter(v => v !== null && v !== undefined && String(v).trim() !== '')
  if (clean.length === 0) return '空欄位'

  const numericCount = clean.filter(v => !Number.isNaN(Number(v))).length
  const uniqueCount = new Set(clean.map(v => String(v).trim())).size

  if (numericCount / clean.length >= 0.85) return '可能為連續/數值變項'
  if (uniqueCount <= 10) return '可能為類別變項'
  return '文字/開放式資料'
}

function mean(values) {
  if (!values || values.length === 0) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

function sd(values) {
  if (!values || values.length <= 1) return null
  const m = mean(values)
  const variance =
    values.reduce((sum, value) => sum + Math.pow(value - m, 2), 0) /
    (values.length - 1)
  return Math.sqrt(variance)
}

function round(value, digits = 3) {
  if (value === null || value === undefined || Number.isNaN(value)) return null
  return Number(value.toFixed(digits))
}

function formatP(p) {
  if (p === null || p === undefined || Number.isNaN(p)) return '無法計算'
  if (p < 0.001) return '< .001'
  return `= ${p.toFixed(3).replace(/^0/, '')}`
}

function significanceLabel(p) {
  if (p === null || p === undefined || Number.isNaN(p)) return '無法判斷'
  if (p < 0.001) return '達顯著，p < .001'
  if (p < 0.01) return '達顯著，p < .01'
  if (p < 0.05) return '達顯著，p < .05'
  return '未達顯著，p ≥ .05'
}

function summarizeRows(rows) {
  if (!rows || rows.length === 0) {
    return {
      rowCount: 0,
      columnCount: 0,
      columns: []
    }
  }

  const columns = Object.keys(rows[0] || {})

  const columnSummaries = columns.map(col => {
    const values = rows.map(row => row[col])
    const clean = values.filter(v => v !== null && v !== undefined && String(v).trim() !== '')
    const numeric = clean.map(v => Number(v)).filter(v => !Number.isNaN(v))
    const missingCount = values.length - clean.length
    const uniqueCount = new Set(clean.map(v => String(v).trim())).size

    return {
      name: col,
      inferredType: inferType(values),
      missingCount,
      missingRate: values.length ? Number((missingCount / values.length).toFixed(3)) : 0,
      uniqueCount,
      mean: numeric.length > 0 ? round(mean(numeric), 3) : null,
      sd: numeric.length > 1 ? round(sd(numeric), 3) : null,
      min: numeric.length > 0 ? Math.min(...numeric) : null,
      max: numeric.length > 0 ? Math.max(...numeric) : null
    }
  })

  return {
    rowCount: rows.length,
    columnCount: columns.length,
    columns: columnSummaries
  }
}

function independentTTest(groupAValues, groupBValues) {
  const n1 = groupAValues.length
  const n2 = groupBValues.length

  if (n1 < 2 || n2 < 2) return null

  const m1 = mean(groupAValues)
  const m2 = mean(groupBValues)
  const s1 = sd(groupAValues)
  const s2 = sd(groupBValues)

  const pooledVariance =
    ((n1 - 1) * Math.pow(s1, 2) + (n2 - 1) * Math.pow(s2, 2)) /
    (n1 + n2 - 2)

  const pooledSd = Math.sqrt(pooledVariance)
  const standardError = pooledSd * Math.sqrt(1 / n1 + 1 / n2)
  const t = (m1 - m2) / standardError
  const df = n1 + n2 - 2
  const cohenD = (m1 - m2) / pooledSd

  const pValue = 2 * (1 - jStat.studentt.cdf(Math.abs(t), df))

  return {
    n1,
    n2,
    mean1: round(m1, 2),
    mean2: round(m2, 2),
    sd1: round(s1, 2),
    sd2: round(s2, 2),
    t: round(t, 3),
    df,
    pValue: round(pValue, 4),
    pText: formatP(pValue),
    significance: significanceLabel(pValue),
    cohenD: round(cohenD, 3),
    meanDifference: round(m1 - m2, 2),
    note:
      '目前為本機獨立樣本 t 檢定計算，使用 pooled variance。正式論文仍建議使用 SPSS、JASP、Jamovi、R 或 Python 再次驗證。'
  }
}

function pearsonCorrelation(xValues, yValues) {
  const pairs = xValues
    .map((x, index) => ({
      x: Number(x),
      y: Number(yValues[index])
    }))
    .filter(pair => !Number.isNaN(pair.x) && !Number.isNaN(pair.y))

  const n = pairs.length

  if (n < 3) return null

  const x = pairs.map(pair => pair.x)
  const y = pairs.map(pair => pair.y)

  const meanX = mean(x)
  const meanY = mean(y)

  const numerator = pairs.reduce(
    (sum, pair) => sum + (pair.x - meanX) * (pair.y - meanY),
    0
  )

  const denominatorX = Math.sqrt(
    pairs.reduce((sum, pair) => sum + Math.pow(pair.x - meanX, 2), 0)
  )

  const denominatorY = Math.sqrt(
    pairs.reduce((sum, pair) => sum + Math.pow(pair.y - meanY, 2), 0)
  )

  const r = numerator / (denominatorX * denominatorY)
  const df = n - 2
  const t = r * Math.sqrt(df / (1 - Math.pow(r, 2)))
  const pValue = 2 * (1 - jStat.studentt.cdf(Math.abs(t), df))

  return {
    n,
    r: round(r, 3),
    t: round(t, 3),
    df,
    pValue: round(pValue, 4),
    pText: formatP(pValue),
    significance: significanceLabel(pValue)
  }
}

function interpretCorrelation(r) {
  const absR = Math.abs(r)

  if (absR < 0.1) return '幾乎無相關'
  if (absR < 0.3) return '低度相關'
  if (absR < 0.5) return '中度相關'
  if (absR < 0.7) return '高度相關'
  return '非常高度相關'
}

function interpretEffectSize(d) {
  const absD = Math.abs(d)
  if (absD < 0.2) return '效果量很小'
  if (absD < 0.5) return '小效果量'
  if (absD < 0.8) return '中等效果量'
  return '大效果量'
}

function App() {
  const [form, setForm] = useState(emptyForm)
  const [rows, setRows] = useState([])
  const [fileName, setFileName] = useState('')
  const [aiResult, setAiResult] = useState('')
  const [reportResult, setReportResult] = useState('')
  const [loading, setLoading] = useState(false)
  const [reportLoading, setReportLoading] = useState(false)
  const [saveStatus, setSaveStatus] = useState('')
  const [copyStatus, setCopyStatus] = useState('')

  const dataSummary = useMemo(() => summarizeRows(rows), [rows])

  const columnOptions = useMemo(() => {
    if (!dataSummary || !dataSummary.columns) return []
    return dataSummary.columns.map(col => col.name)
  }, [dataSummary])

  const dataQualityCheck = useMemo(() => {
    if (!rows || rows.length === 0) return null

    const totalRows = rows.length
    const groupKey = form.independentVariable || 'group'
    const dependentKey = form.dependentVariable || 'posttest_reading'

    const numericColumns = dataSummary.columns.filter(
      col => col.inferredType === '可能為連續/數值變項'
    )

    const missingIssues = dataSummary.columns
      .filter(col => col.missingRate > 0)
      .map(col => ({
        type: '遺漏值',
        variable: col.name,
        level:
          col.missingRate >= 0.2 ? '高風險' : col.missingRate >= 0.05 ? '中風險' : '低風險',
        message: `${col.name} 有 ${col.missingCount} 筆遺漏值，遺漏率約 ${Math.round(
          col.missingRate * 100
        )}%。`
      }))

    const outlierIssues = numericColumns
      .map(col => {
        const values = rows
          .map(row => Number(row[col.name]))
          .filter(value => !Number.isNaN(value))

        if (values.length < 4 || col.sd === null || col.sd === 0) return null

        const m = mean(values)
        const s = sd(values)
        const outliers = values.filter(value => Math.abs((value - m) / s) > 3)

        if (outliers.length === 0) return null

        return {
          type: '極端值',
          variable: col.name,
          level: outliers.length / values.length >= 0.05 ? '中風險' : '低風險',
          message: `${col.name} 可能有 ${outliers.length} 筆極端值（Z 分數超過 ±3）。`
        }
      })
      .filter(Boolean)

    const nonNumericIssues = dataSummary.columns
      .filter(col => col.inferredType === '文字/開放式資料')
      .map(col => ({
        type: '欄位型態',
        variable: col.name,
        level: '提醒',
        message: `${col.name} 被判斷為文字或開放式資料，不適合直接做 t 檢定、相關或迴歸；若要分析，建議先編碼。`
      }))

    const groupValues = rows
      .map(row => row[groupKey])
      .filter(value => value !== null && value !== undefined && String(value).trim() !== '')

    const uniqueGroups = [...new Set(groupValues.map(value => String(value).trim()))]

    const groupCounts = uniqueGroups.map(group => ({
      group,
      n: groupValues.filter(value => String(value).trim() === group).length
    }))

    const groupIssues = []

    if (uniqueGroups.length < 2) {
      groupIssues.push({
        type: '組別',
        variable: groupKey,
        level: '高風險',
        message: `自變項 ${groupKey} 少於 2 組，目前不適合進行兩組比較。`
      })
    }

    groupCounts.forEach(item => {
      if (item.n < 15) {
        groupIssues.push({
          type: '組別樣本數',
          variable: groupKey,
          level: '中風險',
          message: `${groupKey} 中的 ${item.group} 只有 ${item.n} 人，進行 t 檢定或迴歸時結果可能不穩定。`
        })
      }
    })

    const sampleIssues = []

    if (totalRows < 30) {
      sampleIssues.push({
        type: '樣本數',
        variable: '整體資料',
        level: '高風險',
        message: `目前樣本數為 ${totalRows}，低於 30，推論統計結果需要非常謹慎解釋。`
      })
    } else if (totalRows < 50) {
      sampleIssues.push({
        type: '樣本數',
        variable: '整體資料',
        level: '中風險',
        message: `目前樣本數為 ${totalRows}，可以做初步分析，但若要做多元迴歸仍建議增加樣本數。`
      })
    }

    const dependentColumn = dataSummary.columns.find(col => col.name === dependentKey)
    const dependentIssues = []

    if (!dependentColumn) {
      dependentIssues.push({
        type: '依變項',
        variable: dependentKey,
        level: '高風險',
        message: `找不到依變項 ${dependentKey}，請確認欄位名稱是否與 CSV 完全一致。`
      })
    } else if (dependentColumn.inferredType !== '可能為連續/數值變項') {
      dependentIssues.push({
        type: '依變項型態',
        variable: dependentKey,
        level: '高風險',
        message: `${dependentKey} 不是明顯的數值變項，不適合直接進行 t 檢定、相關或線性迴歸。`
      })
    }

    const allIssues = [
      ...missingIssues,
      ...outlierIssues,
      ...nonNumericIssues,
      ...groupIssues,
      ...sampleIssues,
      ...dependentIssues
    ]

    const highRiskCount = allIssues.filter(item => item.level === '高風險').length
    const mediumRiskCount = allIssues.filter(item => item.level === '中風險').length

    let overall = '資料品質良好，適合進行初步統計分析。'
    if (highRiskCount > 0) {
      overall = '資料存在高風險問題，建議先修正欄位、樣本數或遺漏值後再進行正式推論統計。'
    } else if (mediumRiskCount > 0) {
      overall = '資料可進行初步分析，但仍有部分中風險問題，正式報告前建議進一步檢查。'
    }

    const methodAdvice = [
      uniqueGroups.length >= 2 && dependentColumn?.inferredType === '可能為連續/數值變項'
        ? '可進行兩組平均數比較，例如獨立樣本 t 檢定；若有前測，建議進一步考慮 ANCOVA。'
        : '目前組別或依變項設定不完整，不建議直接進行兩組比較。',
      numericColumns.length >= 2
        ? '可進行 Pearson 相關分析，檢查數值變項之間的線性關係。'
        : '數值欄位不足，不適合進行相關分析。',
      totalRows >= 50 && numericColumns.length >= 3
        ? '可做初步迴歸建議；正式多元迴歸前請檢查共線性、殘差與樣本數。'
        : '多元迴歸需要更多樣本或更多穩定的數值變項，目前僅建議作為探索性參考。'
    ]

    return {
      totalRows,
      totalColumns: dataSummary.columnCount,
      numericColumnCount: numericColumns.length,
      groupKey,
      groupCounts,
      highRiskCount,
      mediumRiskCount,
      issueCount: allIssues.length,
      issues: allIssues,
      overall,
      methodAdvice
    }
  }, [rows, dataSummary, form.independentVariable, form.dependentVariable])

  const localStats = useMemo(() => {
    if (!rows || rows.length === 0) return null

    const groupKey = form.independentVariable || 'group'
    const preKey = form.covariateVariable || 'pretest_reading'
    const postKey = form.dependentVariable || 'posttest_reading'

    const cleanRows = rows
      .map(row => ({
        group: row[groupKey],
        pre: Number(row[preKey]),
        post: Number(row[postKey])
      }))
      .filter(row => row.group && !Number.isNaN(row.pre) && !Number.isNaN(row.post))

    if (cleanRows.length === 0) return null

    const groups = [...new Set(cleanRows.map(row => row.group))]

    const groupStats = groups.map(group => {
      const groupRows = cleanRows.filter(row => row.group === group)
      const preValues = groupRows.map(row => row.pre)
      const postValues = groupRows.map(row => row.post)
      const gainValues = groupRows.map(row => row.post - row.pre)

      return {
        group,
        n: groupRows.length,
        preMean: round(mean(preValues), 2),
        preSd: round(sd(preValues), 2),
        postMean: round(mean(postValues), 2),
        postSd: round(sd(postValues), 2),
        gainMean: round(mean(gainValues), 2),
        gainSd: round(sd(gainValues), 2)
      }
    })

    let interpretation = ''
    if (groupStats.length >= 2) {
      const sorted = [...groupStats].sort((a, b) => b.gainMean - a.gainMean)
      const best = sorted[0]
      const second = sorted[1]
      const difference = round(best.gainMean - second.gainMean, 2)

      interpretation = `${best.group} 的平均進步分數為 ${best.gainMean}，高於 ${second.group} 的 ${second.gainMean}，差距約為 ${difference} 分。這表示 ${best.group} 在前後測進步幅度上較明顯，但是否達顯著差異仍需要進一步進行 t 檢定、ANCOVA 或混合設計 ANOVA。`
    } else {
      interpretation = '目前資料中只有一個組別，適合先進行描述統計與成對樣本 t 檢定。'
    }

    return {
      groupKey,
      preKey,
      postKey,
      cleanRows,
      groupStats,
      interpretation
    }
  }, [rows, form.independentVariable, form.covariateVariable, form.dependentVariable])

  const chartData = useMemo(() => {
    if (!localStats || !localStats.groupStats) return []

    return localStats.groupStats.map(item => ({
      group: item.group,
      前測平均: item.preMean,
      後測平均: item.postMean,
      平均進步分數: item.gainMean
    }))
  }, [localStats])

  const inferentialStats = useMemo(() => {
    if (!localStats || !localStats.cleanRows || localStats.groupStats.length < 2) return null

    const groupA = localStats.groupStats[0].group
    const groupB = localStats.groupStats[1].group

    const groupARows = localStats.cleanRows.filter(row => row.group === groupA)
    const groupBRows = localStats.cleanRows.filter(row => row.group === groupB)

    const groupAPost = groupARows.map(row => row.post)
    const groupBPost = groupBRows.map(row => row.post)

    const groupAGain = groupARows.map(row => row.post - row.pre)
    const groupBGain = groupBRows.map(row => row.post - row.pre)

    const posttestT = independentTTest(groupAPost, groupBPost)
    const gainT = independentTTest(groupAGain, groupBGain)

    if (!posttestT || !gainT) return null

    const postEffect = interpretEffectSize(posttestT.cohenD)
    const gainEffect = interpretEffectSize(gainT.cohenD)

    const postApa =
      `後測成績的獨立樣本 t 檢定結果顯示，${groupA}（M = ${posttestT.mean1}, SD = ${posttestT.sd1}）與 ${groupB}（M = ${posttestT.mean2}, SD = ${posttestT.sd2}）之間的平均數差異為 ${posttestT.meanDifference}，t(${posttestT.df}) = ${posttestT.t}，p ${posttestT.pText}，Cohen's d = ${posttestT.cohenD}（${postEffect}），${posttestT.significance}。`

    const gainApa =
      `進步分數的獨立樣本 t 檢定結果顯示，${groupA}（M = ${gainT.mean1}, SD = ${gainT.sd1}）與 ${groupB}（M = ${gainT.mean2}, SD = ${gainT.sd2}）之間的平均進步差異為 ${gainT.meanDifference}，t(${gainT.df}) = ${gainT.t}，p ${gainT.pText}，Cohen's d = ${gainT.cohenD}（${gainEffect}），${gainT.significance}。`

    return {
      groupA,
      groupB,
      posttestT,
      gainT,
      postEffect,
      gainEffect,
      postApa,
      gainApa,
      warning:
        '提醒：本系統目前提供前端 t 值、p 值與 Cohen’s d 計算。若要正式寫入論文，仍建議使用 SPSS、JASP、Jamovi、R 或 Python 驗證統計結果與信賴區間。'
    }
  }, [localStats])

  const correlationStats = useMemo(() => {
    if (!rows || rows.length === 0) return null

    const targetKey = form.dependentVariable || 'posttest_reading'
    if (!targetKey) return null

    const targetValues = rows.map(row => row[targetKey])

    const numericColumns = dataSummary.columns
      .filter(col => col.inferredType === '可能為連續/數值變項')
      .map(col => col.name)
      .filter(name => name !== targetKey)

    const results = numericColumns
      .map(columnName => {
        const xValues = rows.map(row => row[columnName])
        const result = pearsonCorrelation(xValues, targetValues)

        if (!result) return null

        return {
          variable: columnName,
          target: targetKey,
          n: result.n,
          r: result.r,
          t: result.t,
          df: result.df,
          pText: result.pText,
          significance: result.significance,
          strength: interpretCorrelation(result.r),
          direction: result.r >= 0 ? '正相關' : '負相關',
          apa: `${columnName} 與 ${targetKey} 之 Pearson 相關分析結果顯示，r(${result.df}) = ${result.r}，p ${result.pText}，呈現${result.r >= 0 ? '正相關' : '負相關'}，相關程度為${interpretCorrelation(result.r)}，${result.significance}。`
        }
      })
      .filter(Boolean)

    if (results.length === 0) return null

    return {
      targetKey,
      results
    }
  }, [rows, dataSummary.columns, form.dependentVariable])

  const regressionSuggestion = useMemo(() => {
    if (!correlationStats || !correlationStats.results) return null

    const candidateVariables = correlationStats.results
      .filter(item => Math.abs(item.r) >= 0.2)
      .sort((a, b) => Math.abs(b.r) - Math.abs(a.r))

    if (candidateVariables.length === 0) {
      return {
        targetKey: correlationStats.targetKey,
        candidates: [],
        interpretation:
          `目前沒有與 ${correlationStats.targetKey} 達到明顯相關的預測變項。若要進行迴歸分析，建議先重新檢查研究理論、樣本數與變項品質。`
      }
    }

    const topVariables = candidateVariables.slice(0, 5)

    const interpretation =
      `根據 Pearson 相關分析，較適合納入迴歸模型預測 ${correlationStats.targetKey} 的變項包括：${topVariables
        .map(item => item.variable)
        .join('、')}。這些變項與依變項具有至少低度以上的相關，可作為多元迴歸分析的候選預測變項。不過，正式建模前仍需檢查多元共線性、殘差常態性、線性關係與樣本數是否足夠。`

    const apa =
      `根據相關分析結果，可初步考慮以 ${topVariables
        .map(item => item.variable)
        .join('、')} 作為預測變項，並以 ${correlationStats.targetKey} 作為依變項進行多元迴歸分析，以進一步檢驗各變項對學習表現之解釋力。`

    return {
      targetKey: correlationStats.targetKey,
      candidates: topVariables,
      interpretation,
      apa
    }
  }, [correlationStats])

  function updateForm(key, value) {
    setForm(prev => ({
      ...prev,
      [key]: value
    }))
  }

  function handleCsvUpload(event) {
    const file = event.target.files?.[0]
    if (!file) return

    setFileName(file.name)

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: results => {
        setRows(results.data || [])
      },
      error: error => {
        alert('CSV 讀取失敗：' + error.message)
      }
    })
  }

  async function callOpenRouter(prompt) {
    const apiKey = import.meta.env.VITE_OPENROUTER_API_KEY

    if (!apiKey) {
      throw new Error(
        '尚未設定 VITE_OPENROUTER_API_KEY，請到 .env.local 填入 OpenRouter API Key。'
      )
    }

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': window.location.origin,
        'X-Title': 'StatPilot AI'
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
      throw new Error(data?.error?.message || 'OpenRouter AI 請求失敗')
    }

    return data.choices?.[0]?.message?.content || 'AI 沒有回傳內容'
  }

  async function saveToSupabase(aiContent) {
    if (!supabase) {
      setSaveStatus('尚未設定 Supabase，因此本次只顯示結果，未儲存資料庫。')
      return
    }

    try {
      const { data: projectData, error: projectError } = await supabase
        .from('projects')
        .insert([
          {
            title: form.researchTopic || '未命名研究專案',
            research_topic: form.researchTopic,
            research_question: form.researchQuestion,
            hypothesis: form.hypothesis,
            independent_variable: form.independentVariable,
            dependent_variable: form.dependentVariable,
            covariate_variable: form.covariateVariable,
            design_type: form.designType,
            sample_description: form.sampleDescription
          }
        ])
        .select()
        .single()

      if (projectError) throw projectError

      const projectId = projectData.id

      await supabase.from('analysis_results').insert([
        {
          project_id: projectId,
          analysis_type: 'AI 統計方法建議',
          data_summary: dataSummary,
          ai_explanation: aiContent
        }
      ])

      await supabase.from('ai_logs').insert([
        {
          project_id: projectId,
          user_input: JSON.stringify(
            {
              ...form,
              dataSummary,
              dataQualityCheck,
              localStats,
              inferentialStats,
              correlationStats,
              regressionSuggestion
            },
            null,
            2
          ),
          ai_response: aiContent
        }
      ])

      setSaveStatus('已儲存到 Supabase。')
    } catch (error) {
      setSaveStatus('Supabase 儲存失敗：' + error.message)
    }
  }

  async function handleAskAI() {
    setLoading(true)
    setAiResult('')
    setSaveStatus('')

    try {
      const prompt = `
你是一位教育研究、統計方法與 APA 第七版寫作專家。
請根據下列研究資訊、資料摘要、資料品質檢查、本機初步統計摘要、本機 t 檢定、Pearson 相關分析與迴歸分析建議，判斷最適合的統計方法，並教使用者如何理解與運用。

【研究主題】
${form.researchTopic || '未提供'}

【研究問題】
${form.researchQuestion || '未提供'}

【研究假設】
${form.hypothesis || '未提供'}

【自變項】
${form.independentVariable || '未提供'}

【依變項】
${form.dependentVariable || '未提供'}

【共變項 / 控制變項】
${form.covariateVariable || '未提供'}

【研究設計】
${form.designType || '未提供'}

【樣本描述】
${form.sampleDescription || '未提供'}

【資料摘要】
${JSON.stringify(dataSummary || {}, null, 2)}

【資料品質檢查】
${JSON.stringify(dataQualityCheck || {}, null, 2)}

【本機初步統計摘要】
${JSON.stringify(localStats || {}, null, 2)}

【本機 t 檢定、p 值與效果量】
${JSON.stringify(inferentialStats || {}, null, 2)}

【Pearson 相關分析】
${JSON.stringify(correlationStats || {}, null, 2)}

【迴歸分析建議】
${JSON.stringify(regressionSuggestion || {}, null, 2)}

請用繁體中文回答，並固定使用以下格式：

# 一、建議主要統計方法
請說明最適合的方法，最多 2 種。

# 二、資料品質檢查重點
請根據遺漏值、極端值、樣本數、組別與欄位型態說明資料是否適合分析。

# 三、目前本機統計結果如何解讀
請根據平均數、進步分數、t 值、p 值與 Cohen's d 解釋。

# 四、Pearson 相關分析如何解讀
請說明哪些變項和依變項相關較高。

# 五、迴歸分析建議
請說明哪些變項適合放入迴歸模型，以及為什麼。

# 六、為什麼 ANCOVA 仍然重要
若有前測，請說明為什麼不能只看後測 t 檢定。

# 七、分析前要檢查的條件
請列出常態性、變異數同質性、極端值、遺漏值、樣本數、量表信度、多元共線性等。

# 八、教學版白話說明
請用初學者能理解的方式說明。

# 九、APA 第七版寫法草稿
請產生可放在論文第四章的文字。
`

      const content = await callOpenRouter(prompt)
      setAiResult(content)
      await saveToSupabase(content)
    } catch (error) {
      setAiResult('發生錯誤：' + error.message)
    } finally {
      setLoading(false)
    }
  }

  async function handleGenerateReport() {
    setReportLoading(true)
    setReportResult('')
    setCopyStatus('')

    try {
      const prompt = `
你是一位教育研究與統計寫作顧問。
請根據下列研究資訊、資料摘要、資料品質檢查、本機統計摘要、本機 t 檢定、Pearson 相關分析與迴歸分析建議，產生一份可以貼到 Word 的「初步研究報告摘要」。

【研究主題】
${form.researchTopic || '未提供'}

【研究問題】
${form.researchQuestion || '未提供'}

【研究假設】
${form.hypothesis || '未提供'}

【自變項】
${form.independentVariable || '未提供'}

【依變項】
${form.dependentVariable || '未提供'}

【共變項 / 控制變項】
${form.covariateVariable || '未提供'}

【研究設計】
${form.designType || '未提供'}

【樣本描述】
${form.sampleDescription || '未提供'}

【資料摘要】
${JSON.stringify(dataSummary || {}, null, 2)}

【資料品質檢查】
${JSON.stringify(dataQualityCheck || {}, null, 2)}

【本機初步統計摘要】
${JSON.stringify(localStats || {}, null, 2)}

【本機 t 檢定、p 值與效果量】
${JSON.stringify(inferentialStats || {}, null, 2)}

【Pearson 相關分析】
${JSON.stringify(correlationStats || {}, null, 2)}

【迴歸分析建議】
${JSON.stringify(regressionSuggestion || {}, null, 2)}

請用繁體中文撰寫，並使用以下格式：

# StatPilot AI 初步研究報告摘要

## 一、研究目的
請用一段話說明研究目的。

## 二、資料概況
請說明樣本數、欄位數、主要變項與資料檢查狀況。

## 三、資料品質檢查
請說明遺漏值、極端值、樣本數、組別與欄位型態是否適合分析。

## 四、描述統計與初步發現
請根據各組前測、後測與進步分數，撰寫初步研究發現。

## 五、本機 t 檢定、p 值與效果量結果
請根據 t 值、p 值與 Cohen's d 撰寫解讀。

## 六、Pearson 相關分析結果
請整理哪些變項與依變項相關較高。

## 七、迴歸分析建議
請根據 Pearson 相關與迴歸建議，說明哪些變項適合作為預測變項，並說明可建立什麼迴歸模型。

## 八、建議主要統計分析
請說明為什麼 ANCOVA 或混合設計 ANOVA 可能更適合。

## 九、後續分析建議
請列出 5 點後續可以進行的分析。

## 十、研究限制提醒
請列出 3 點需要注意的限制。
`

      const content = await callOpenRouter(prompt)
      setReportResult(content)
    } catch (error) {
      setReportResult('發生錯誤：' + error.message)
    } finally {
      setReportLoading(false)
    }
  }

  async function handleCopyReport() {
    if (!reportResult) return

    try {
      await navigator.clipboard.writeText(reportResult)
      setCopyStatus('已複製研究報告摘要。')
    } catch (error) {
      setCopyStatus('複製失敗，請手動選取文字複製。')
    }
  }

  function makeParagraph(text = '', bold = false) {
    return new Paragraph({
      children: [
        new TextRun({
          text: String(text),
          bold,
          font: 'Microsoft JhengHei',
          size: 24
        })
      ],
      spacing: {
        after: 160
      }
    })
  }

  function makeHeading(text, level = HeadingLevel.HEADING_1) {
    return new Paragraph({
      text,
      heading: level,
      spacing: {
        before: 260,
        after: 160
      }
    })
  }

  function makeTable(headers, rowsData) {
    return new Table({
      width: {
        size: 100,
        type: WidthType.PERCENTAGE
      },
      rows: [
        new TableRow({
          children: headers.map(header =>
            new TableCell({
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: header,
                      bold: true,
                      font: 'Microsoft JhengHei'
                    })
                  ]
                })
              ]
            })
          )
        }),
        ...rowsData.map(row =>
          new TableRow({
            children: row.map(cell =>
              new TableCell({
                children: [
                  new Paragraph({
                    children: [
                      new TextRun({
                        text: cell === null || cell === undefined ? '' : String(cell),
                        font: 'Microsoft JhengHei'
                      })
                    ]
                  })
                ]
              })
            )
          })
        )
      ]
    })
  }

  async function handleDownloadWord() {
    const children = []

    children.push(
      new Paragraph({
        text: 'StatPilot AI 統計分析報告',
        heading: HeadingLevel.TITLE,
        spacing: {
          after: 300
        }
      })
    )

    children.push(makeHeading('一、研究設定', HeadingLevel.HEADING_1))
    children.push(makeParagraph(`研究主題：${form.researchTopic || '未提供'}`))
    children.push(makeParagraph(`研究問題：${form.researchQuestion || '未提供'}`))
    children.push(makeParagraph(`研究假設：${form.hypothesis || '未提供'}`))
    children.push(makeParagraph(`自變項：${form.independentVariable || '未提供'}`))
    children.push(makeParagraph(`依變項：${form.dependentVariable || '未提供'}`))
    children.push(makeParagraph(`共變項 / 控制變項：${form.covariateVariable || '未提供'}`))
    children.push(makeParagraph(`研究設計：${form.designType || '未提供'}`))
    children.push(makeParagraph(`樣本描述：${form.sampleDescription || '未提供'}`))

    children.push(makeHeading('二、資料摘要', HeadingLevel.HEADING_1))
    children.push(makeParagraph(`資料筆數：${dataSummary.rowCount}`))
    children.push(makeParagraph(`欄位數量：${dataSummary.columnCount}`))

    if (dataSummary.columns.length > 0) {
      children.push(
        makeTable(
          ['欄位', '推測類型', '遺漏率', '平均', '標準差'],
          dataSummary.columns.map(col => [
            col.name,
            col.inferredType,
            `${Math.round(col.missingRate * 100)}%`,
            col.mean ?? '-',
            col.sd ?? '-'
          ])
        )
      )
    }

    if (dataQualityCheck) {
      children.push(makeHeading('三、資料品質檢查', HeadingLevel.HEADING_1))
      children.push(makeParagraph(dataQualityCheck.overall))

      if (dataQualityCheck.issues.length > 0) {
        children.push(
          makeTable(
            ['類型', '變項', '風險等級', '說明'],
            dataQualityCheck.issues.map(item => [
              item.type,
              item.variable,
              item.level,
              item.message
            ])
          )
        )
      } else {
        children.push(makeParagraph('目前未偵測到明顯資料品質問題。'))
      }

      dataQualityCheck.methodAdvice.forEach(item => {
        children.push(makeParagraph(item))
      })
    }

    if (localStats) {
      children.push(makeHeading('四、本機初步統計摘要', HeadingLevel.HEADING_1))
      children.push(
        makeParagraph(
          `依據目前設定，自變項為 ${localStats.groupKey}，前測 / 共變項為 ${localStats.preKey}，依變項為 ${localStats.postKey}。`
        )
      )

      children.push(
        makeTable(
          [
            '組別',
            '人數',
            '前測平均',
            '前測標準差',
            '後測平均',
            '後測標準差',
            '平均進步分數',
            '進步分數標準差'
          ],
          localStats.groupStats.map(item => [
            item.group,
            item.n,
            item.preMean,
            item.preSd,
            item.postMean,
            item.postSd,
            item.gainMean,
            item.gainSd
          ])
        )
      )

      children.push(makeParagraph(localStats.interpretation))
    }

    if (inferentialStats) {
      children.push(makeHeading('五、本機 t 檢定、p 值與效果量', HeadingLevel.HEADING_1))
      children.push(makeParagraph(inferentialStats.warning))

      children.push(
        makeTable(
          [
            '分析',
            '組別 A 平均',
            '組別 B 平均',
            '平均差',
            't',
            'df',
            'p',
            "Cohen's d",
            '效果量解讀',
            '顯著性'
          ],
          [
            [
              '後測分數',
              inferentialStats.posttestT.mean1,
              inferentialStats.posttestT.mean2,
              inferentialStats.posttestT.meanDifference,
              inferentialStats.posttestT.t,
              inferentialStats.posttestT.df,
              inferentialStats.posttestT.pText,
              inferentialStats.posttestT.cohenD,
              inferentialStats.postEffect,
              inferentialStats.posttestT.significance
            ],
            [
              '進步分數',
              inferentialStats.gainT.mean1,
              inferentialStats.gainT.mean2,
              inferentialStats.gainT.meanDifference,
              inferentialStats.gainT.t,
              inferentialStats.gainT.df,
              inferentialStats.gainT.pText,
              inferentialStats.gainT.cohenD,
              inferentialStats.gainEffect,
              inferentialStats.gainT.significance
            ]
          ]
        )
      )

      children.push(makeParagraph(inferentialStats.postApa))
      children.push(makeParagraph(inferentialStats.gainApa))
    }

    if (correlationStats) {
      children.push(makeHeading('六、Pearson 相關分析', HeadingLevel.HEADING_1))

      children.push(
        makeTable(
          ['變項', '目標變項', 'n', 'r', 't', 'df', 'p', '方向', '相關強度', '顯著性'],
          correlationStats.results.map(item => [
            item.variable,
            item.target,
            item.n,
            item.r,
            item.t,
            item.df,
            item.pText,
            item.direction,
            item.strength,
            item.significance
          ])
        )
      )

      correlationStats.results.forEach(item => {
        children.push(makeParagraph(item.apa))
      })
    }

    if (regressionSuggestion) {
      children.push(makeHeading('七、迴歸分析建議', HeadingLevel.HEADING_1))
      children.push(makeParagraph(regressionSuggestion.interpretation))
      if (regressionSuggestion.apa) {
        children.push(makeParagraph(regressionSuggestion.apa))
      }
    }

    if (aiResult) {
      children.push(makeHeading('八、AI 統計建議結果', HeadingLevel.HEADING_1))
      aiResult.split('\n').forEach(line => {
        children.push(makeParagraph(line))
      })
    }

    if (reportResult) {
      children.push(makeHeading('九、AI 研究報告摘要', HeadingLevel.HEADING_1))
      reportResult.split('\n').forEach(line => {
        children.push(makeParagraph(line))
      })
    }

    children.push(makeHeading('十、使用提醒', HeadingLevel.HEADING_1))
    children.push(
      makeParagraph(
        '本報告由 StatPilot AI 自動產生，適合做為初步研究分析與寫作草稿。正式論文或研究報告仍建議使用 SPSS、JASP、Jamovi、R 或 Python 進行完整統計驗證，並由研究者確認研究設計、資料品質、統計假設與結果解釋。'
      )
    )

    const doc = new Document({
      sections: [
        {
          properties: {},
          children
        }
      ]
    })

    const blob = await Packer.toBlob(doc)
    saveAs(blob, 'StatPilot-AI-統計分析報告.docx')
  }

  return (
    <div className="page">
      <header className="hero">
        <div>
          <div className="badge">
            <Brain size={18} />
            StatPilot AI 統計領航系統
          </div>

          <h1>從研究假設到統計分析的 AI 領航</h1>

          <p>
            輸入研究假設與變項，上傳資料後，StatPilot AI 會協助判斷統計方法、
            解釋原因、提醒前提假設，並建議還能做哪些延伸分析。
          </p>
        </div>
      </header>

      <main className="grid">
        <section className="card">
          <h2>
            <FileText size={20} />
            1. 研究設定
          </h2>

          <label>研究主題</label>
          <input
            value={form.researchTopic}
            onChange={e => updateForm('researchTopic', e.target.value)}
            placeholder="例如：AI 輔助教學對六年級閱讀理解的影響"
          />

          <label>研究問題</label>
          <textarea
            value={form.researchQuestion}
            onChange={e => updateForm('researchQuestion', e.target.value)}
            placeholder="例如：AI 輔助教學是否能提升學生閱讀理解能力？"
          />

          <label>研究假設</label>
          <textarea
            value={form.hypothesis}
            onChange={e => updateForm('hypothesis', e.target.value)}
            placeholder="例如：AI 輔助組學生的閱讀理解後測顯著高於傳統教學組。"
          />

          <div className="two">
            <div>
              <label>自變項</label>
              {columnOptions.length > 0 ? (
                <select
                  value={form.independentVariable}
                  onChange={e => updateForm('independentVariable', e.target.value)}
                >
                  <option value="">請選擇自變項</option>
                  {columnOptions.map(col => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={form.independentVariable}
                  onChange={e => updateForm('independentVariable', e.target.value)}
                  placeholder="例如：group 或 教學方式"
                />
              )}
            </div>

            <div>
              <label>依變項</label>
              {columnOptions.length > 0 ? (
                <select
                  value={form.dependentVariable}
                  onChange={e => updateForm('dependentVariable', e.target.value)}
                >
                  <option value="">請選擇依變項</option>
                  {columnOptions.map(col => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={form.dependentVariable}
                  onChange={e => updateForm('dependentVariable', e.target.value)}
                  placeholder="例如：posttest_reading 或 閱讀理解後測"
                />
              )}
            </div>
          </div>

          <div className="two">
            <div>
              <label>共變項 / 控制變項</label>
              {columnOptions.length > 0 ? (
                <select
                  value={form.covariateVariable}
                  onChange={e => updateForm('covariateVariable', e.target.value)}
                >
                  <option value="">請選擇共變項 / 控制變項</option>
                  {columnOptions.map(col => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={form.covariateVariable}
                  onChange={e => updateForm('covariateVariable', e.target.value)}
                  placeholder="例如：pretest_reading 或 閱讀理解前測"
                />
              )}
            </div>

            <div>
              <label>研究設計</label>
              <input
                value={form.designType}
                onChange={e => updateForm('designType', e.target.value)}
                placeholder="例如：準實驗設計、不等組前後測"
              />
            </div>
          </div>

          <label>樣本描述</label>
          <textarea
            value={form.sampleDescription}
            onChange={e => updateForm('sampleDescription', e.target.value)}
            placeholder="例如：國小六年級兩班，共 60 人，分為實驗組與控制組。"
          />
        </section>

        <section className="card">
          <h2>
            <Upload size={20} />
            2. 上傳資料 CSV
          </h2>

          <div className="uploadBox">
            <input type="file" accept=".csv" onChange={handleCsvUpload} />
            <p>{fileName ? `已上傳：${fileName}` : '請上傳 CSV 檔案。第一列需為欄位名稱。'}</p>
          </div>

          <h3>
            <Database size={18} />
            資料摘要
          </h3>

          <div className="summary">
            <p>
              資料筆數：<strong>{dataSummary.rowCount}</strong>
            </p>
            <p>
              欄位數量：<strong>{dataSummary.columnCount}</strong>
            </p>
          </div>

          {dataSummary.columns.length > 0 && (
            <div className="tableWrap">
              <table>
                <thead>
                  <tr>
                    <th>欄位</th>
                    <th>推測類型</th>
                    <th>遺漏率</th>
                    <th>平均</th>
                    <th>標準差</th>
                  </tr>
                </thead>

                <tbody>
                  {dataSummary.columns.map(col => (
                    <tr key={col.name}>
                      <td>{col.name}</td>
                      <td>{col.inferredType}</td>
                      <td>{Math.round(col.missingRate * 100)}%</td>
                      <td>{col.mean ?? '-'}</td>
                      <td>{col.sd ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <button className="primary" onClick={handleAskAI} disabled={loading}>
            <Sparkles size={18} />
            {loading ? 'AI 分析中...' : 'AI 判斷統計方法與後續分析'}
          </button>

          <button className="primary secondaryButton" onClick={handleGenerateReport} disabled={reportLoading}>
            <FileText size={18} />
            {reportLoading ? 'AI 報告產生中...' : '產生 AI 研究報告摘要'}
          </button>

          <button className="primary secondaryButton" onClick={handleDownloadWord}>
            <FileText size={18} />
            下載 Word 統計分析報告
          </button>

          {saveStatus && <p className="saveStatus">{saveStatus}</p>}
        </section>
      </main>

      {dataQualityCheck && (
        <section className="result card">
          <h2>
            <ShieldCheck size={20} />
            3. 資料品質檢查
          </h2>

          <p className="muted">{dataQualityCheck.overall}</p>

          <div className="summary">
            <p>
              高風險問題：<strong>{dataQualityCheck.highRiskCount}</strong>
            </p>
            <p>
              中風險問題：<strong>{dataQualityCheck.mediumRiskCount}</strong>
            </p>
            <p>
              數值欄位數：<strong>{dataQualityCheck.numericColumnCount}</strong>
            </p>
          </div>

          {dataQualityCheck.issues.length > 0 ? (
            <div className="tableWrap">
              <table>
                <thead>
                  <tr>
                    <th>類型</th>
                    <th>變項</th>
                    <th>風險等級</th>
                    <th>說明</th>
                  </tr>
                </thead>

                <tbody>
                  {dataQualityCheck.issues.map((item, index) => (
                    <tr key={`${item.type}-${item.variable}-${index}`}>
                      <td>{item.type}</td>
                      <td>{item.variable}</td>
                      <td>{item.level}</td>
                      <td>{item.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <pre>目前未偵測到明顯資料品質問題。</pre>
          )}

          <pre>{dataQualityCheck.methodAdvice.join('\n')}</pre>
        </section>
      )}

      {localStats && (
        <section className="result card">
          <h2>
            <Database size={20} />
            4. 本機初步統計摘要
          </h2>

          <p className="muted">
            依據目前設定：自變項為 <strong>{localStats.groupKey}</strong>，
            前測/共變項為 <strong>{localStats.preKey}</strong>，
            依變項為 <strong>{localStats.postKey}</strong>。
          </p>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>組別</th>
                  <th>人數</th>
                  <th>前測平均</th>
                  <th>前測標準差</th>
                  <th>後測平均</th>
                  <th>後測標準差</th>
                  <th>平均進步分數</th>
                  <th>進步分數標準差</th>
                </tr>
              </thead>

              <tbody>
                {localStats.groupStats.map(item => (
                  <tr key={item.group}>
                    <td>{item.group}</td>
                    <td>{item.n}</td>
                    <td>{item.preMean}</td>
                    <td>{item.preSd}</td>
                    <td>{item.postMean}</td>
                    <td>{item.postSd}</td>
                    <td>{item.gainMean}</td>
                    <td>{item.gainSd}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <pre>{localStats.interpretation}</pre>
        </section>
      )}

      {chartData.length > 0 && (
        <section className="result card">
          <h2>
            <Database size={20} />
            5. 統計圖表視覺化
          </h2>

          <p className="muted">
            下圖呈現各組的前測平均、後測平均與平均進步分數，可用來快速觀察不同組別的學習變化。
          </p>

          <div style={{ width: '100%', height: 360 }}>
            <ResponsiveContainer>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="group" />
                <YAxis />
                <Tooltip />
                <Legend />
                <Bar dataKey="前測平均" />
                <Bar dataKey="後測平均" />
                <Bar dataKey="平均進步分數" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {inferentialStats && (
        <section className="result card">
          <h2>
            <Calculator size={20} />
            6. 本機 t 檢定、p 值與效果量
          </h2>

          <p className="muted">{inferentialStats.warning}</p>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>分析</th>
                  <th>組別 A 平均</th>
                  <th>組別 B 平均</th>
                  <th>平均差</th>
                  <th>t</th>
                  <th>df</th>
                  <th>p</th>
                  <th>Cohen's d</th>
                  <th>效果量解讀</th>
                  <th>顯著性</th>
                </tr>
              </thead>

              <tbody>
                <tr>
                  <td>後測分數</td>
                  <td>{inferentialStats.posttestT.mean1}</td>
                  <td>{inferentialStats.posttestT.mean2}</td>
                  <td>{inferentialStats.posttestT.meanDifference}</td>
                  <td>{inferentialStats.posttestT.t}</td>
                  <td>{inferentialStats.posttestT.df}</td>
                  <td>{inferentialStats.posttestT.pText}</td>
                  <td>{inferentialStats.posttestT.cohenD}</td>
                  <td>{inferentialStats.postEffect}</td>
                  <td>{inferentialStats.posttestT.significance}</td>
                </tr>

                <tr>
                  <td>進步分數</td>
                  <td>{inferentialStats.gainT.mean1}</td>
                  <td>{inferentialStats.gainT.mean2}</td>
                  <td>{inferentialStats.gainT.meanDifference}</td>
                  <td>{inferentialStats.gainT.t}</td>
                  <td>{inferentialStats.gainT.df}</td>
                  <td>{inferentialStats.gainT.pText}</td>
                  <td>{inferentialStats.gainT.cohenD}</td>
                  <td>{inferentialStats.gainEffect}</td>
                  <td>{inferentialStats.gainT.significance}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <pre>{inferentialStats.postApa + '\n\n' + inferentialStats.gainApa}</pre>
        </section>
      )}

      {correlationStats && (
        <section className="result card">
          <h2>
            <Calculator size={20} />
            7. Pearson 相關分析
          </h2>

          <p className="muted">
            以 <strong>{correlationStats.targetKey}</strong> 作為目標變項，檢查其他數值變項與依變項之間的線性相關。
          </p>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>變項</th>
                  <th>目標變項</th>
                  <th>n</th>
                  <th>r</th>
                  <th>t</th>
                  <th>df</th>
                  <th>p</th>
                  <th>方向</th>
                  <th>相關強度</th>
                  <th>顯著性</th>
                </tr>
              </thead>

              <tbody>
                {correlationStats.results.map(item => (
                  <tr key={item.variable}>
                    <td>{item.variable}</td>
                    <td>{item.target}</td>
                    <td>{item.n}</td>
                    <td>{item.r}</td>
                    <td>{item.t}</td>
                    <td>{item.df}</td>
                    <td>{item.pText}</td>
                    <td>{item.direction}</td>
                    <td>{item.strength}</td>
                    <td>{item.significance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <pre>{correlationStats.results.map(item => item.apa).join('\n\n')}</pre>
        </section>
      )}

      {regressionSuggestion && (
        <section className="result card">
          <h2>
            <Calculator size={20} />
            8. 迴歸分析建議
          </h2>

          <p className="muted">
            系統會根據 Pearson 相關結果，自動挑選較適合放入迴歸模型的預測變項。
          </p>

          {regressionSuggestion.candidates.length > 0 ? (
            <>
              <div className="tableWrap">
                <table>
                  <thead>
                    <tr>
                      <th>建議預測變項</th>
                      <th>依變項</th>
                      <th>r</th>
                      <th>p</th>
                      <th>方向</th>
                      <th>相關強度</th>
                      <th>顯著性</th>
                    </tr>
                  </thead>

                  <tbody>
                    {regressionSuggestion.candidates.map(item => (
                      <tr key={item.variable}>
                        <td>{item.variable}</td>
                        <td>{item.target}</td>
                        <td>{item.r}</td>
                        <td>{item.pText}</td>
                        <td>{item.direction}</td>
                        <td>{item.strength}</td>
                        <td>{item.significance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <pre>{regressionSuggestion.interpretation + '\n\n' + regressionSuggestion.apa}</pre>
            </>
          ) : (
            <pre>{regressionSuggestion.interpretation}</pre>
          )}
        </section>
      )}

      <section className="result card">
        <h2>
          <Sparkles size={20} />
          9. AI 統計建議結果
        </h2>

        {!aiResult && <p className="muted">請先輸入研究設定，必要時上傳 CSV，再按下 AI 分析。</p>}

        {aiResult && <pre>{aiResult}</pre>}
      </section>

      <section className="result card">
        <h2>
          <FileText size={20} />
          10. AI 研究報告摘要
        </h2>

        {!reportResult && (
          <p className="muted">
            按下「產生 AI 研究報告摘要」後，系統會依據研究設定與資料摘要產生可貼到 Word 的草稿。
          </p>
        )}

        {reportResult && (
          <>
            <button className="primary copyButton" onClick={handleCopyReport}>
              <ClipboardCopy size={18} />
              複製研究報告摘要
            </button>

            {copyStatus && <p className="saveStatus">{copyStatus}</p>}

            <pre>{reportResult}</pre>
          </>
        )}
      </section>
    </div>
  )
}

export default App
