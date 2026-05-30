import express, { type Request, type Response } from 'express'
import { getMockMarketEntryAnalysis } from '../../shared/marketEntry.mock.js'
import type { MarketEntryIntake, MarketEntryAnalysis, Role } from '../../shared/marketEntry.js'

const router = express.Router()

// ── Partner API (primary) ──────────────────────────────────────────────

function getPartnerApiBase() {
  return process.env.PARTNER_API_URL || 'http://localhost:8000'
}

/** Convert our intake form to partner's request format */
function toPartnerRequest(intake: MarketEntryIntake) {
  return {
    brand_name: intake.brandName || intake.companyName,
    origin_country: intake.originCountry || 'China',
    target_market: intake.targetMarket,
    business_type: `CPG condiment brand (${intake.cuisineType || 'bottled chili sauce'})`,
    products_services: [
      `Bottled ${intake.cuisineType || 'chili sauce'} (shelf-stable)`,
    ],
    entry_mode: intake.businessModel === 'delivery'
      ? 'processed packaged food import + e-commerce'
      : 'processed packaged food import + TikTok/social commerce',
    user_role: 'founder',
    timeline_horizon_months: Math.ceil((intake.launchTimelineWeeks || 8) / 4),
    budget_band: intake.monthlyBudgetSgd >= 50000 ? 'premium' : intake.monthlyBudgetSgd >= 20000 ? 'standard' : 'lean',
    constraints: [
      ...(!intake.hasLocalEntity ? ['no local entity yet'] : []),
      'need fast validation',
      'avoid risky health claims in ads',
      ...(intake.notes ? [intake.notes] : []),
    ],
  }
}

/** Map partner owner strings to our Role type */
function mapOwnerRole(owner: string): Role {
  const lower = (owner || '').toLowerCase()
  if (lower.includes('account') || lower.includes('finance') || lower.includes('tax')) return 'accountant'
  if (lower.includes('local') || lower.includes('growth') || lower.includes('content') || lower.includes('marketing')) return 'growth'
  return 'founder'
}

/** Convert partner API response (MarketEntryReport) to our MarketEntryAnalysis format */
function adaptPartnerResponse(partnerData: any): MarketEntryAnalysis {
  const baseScore = Math.round(partnerData.readiness_score ?? 50)
  const riskRegister: any[] = partnerData.risk_register || []
  const complianceChecklist: any[] = partnerData.compliance_checklist || []
  const taxChecklist: any[] = partnerData.tax_and_accounting_checklist || []
  const locRecs: any[] = partnerData.localization_recommendations || []
  const tiktokSuggs: any[] = partnerData.tiktok_social_commerce_launch_suggestions || []
  const citations: any[] = partnerData.citations || []
  const executiveSummary: string = partnerData.executive_summary || ''
  const advisorMemo: string = partnerData.advisor_ready_memo || ''

  // Build risk items
  const riskItems: MarketEntryAnalysis['risks'] = riskRegister.map((r: any, idx: number) => ({
    id: `r${idx + 1}`,
    area: mapRiskArea(r.area),
    risk: r.issue || '',
    impact: mapLevel(r.risk_level),
    likelihood: mapLevel(r.risk_level),
    mitigation: r.next_action || '',
    regulatorySource: r.evidence || '',
    ownerRole: mapOwnerRole(r.owner),
    status: 'open' as const,
  }))

  const highCount = riskRegister.filter((r: any) => r.risk_level === 'high').length

  // Build checklist from compliance + tax checklists
  const checklist: MarketEntryAnalysis['checklist'] = []
  const mapChecklistItem = (item: any, idx: number, category: string) => ({
    id: `c${checklist.length + idx + 1}`,
    category: category as any,
    title: item.item || '',
    ownerRole: mapOwnerRole(item.suggested_owner),
    priority: (item.priority || 'P1') as 'P0' | 'P1' | 'P2',
    evidence: (item.evidence_needed || []).join('; ') || undefined,
    dueSuggestion: item.suggested_timing || '',
    status: 'todo' as const,
    linkedRiskIds: [] as string[],
  })

  complianceChecklist.forEach((item: any, idx: number) => {
    checklist.push(mapChecklistItem(item, idx, 'Compliance'))
  })
  taxChecklist.forEach((item: any, idx: number) => {
    checklist.push(mapChecklistItem(item, idx, 'Tax'))
  })

  // Build localization
  const localization: MarketEntryAnalysis['localization'] = locRecs.map((r: any) => ({
    area: mapLocArea(r.area),
    suggestion: r.recommendation || '',
    rationale: r.rationale || '',
  }))

  // Build TikTok actions
  const phaseLabels = ['Week0', 'Week1', 'Week2', 'AlwaysOn'] as const
  const tiktokActions: MarketEntryAnalysis['tiktokActions'] = tiktokSuggs.map((s: any, idx: number) => ({
    phase: phaseLabels[Math.min(idx, phaseLabels.length - 1)],
    title: s.suggestion || '',
    why: s.why_it_helps || '',
    ownerRole: 'growth' as const,
    artifacts: s.prerequisite ? [s.prerequisite] : [],
  }))

  // Pillar scores derived from risk distribution
  const areaRisks = (keywords: string[]) => riskRegister.filter((r: any) =>
    keywords.some(k => (r.area || '').toLowerCase().includes(k.toLowerCase()))
  )
  const pillarScore = (keywords: string[]) => {
    const relevant = areaRisks(keywords)
    if (relevant.length === 0) return Math.min(baseScore + 15, 80)
    const highRatio = relevant.filter((r: any) => r.risk_level === 'high').length / relevant.length
    return Math.round(Math.max(20, (1 - highRatio * 0.6) * 75))
  }

  return {
    generatedAt: partnerData.generated_at || new Date().toISOString(),
    readinessScore: baseScore,
    pillars: [
      {
        id: 'compliance_tax',
        label: 'Compliance & Tax',
        score: pillarScore(['import', 'registration', 'label', 'claim', 'compliance']),
        insight: `${complianceChecklist.length} compliance tasks open, ${areaRisks(['label', 'import', 'registration']).length} related risks identified.`,
      },
      {
        id: 'finance_ops',
        label: 'Finance & Operations',
        score: pillarScore(['tax', 'bookkeeping', 'accounting']),
        insight: `${taxChecklist.length} tax and finance tasks to complete.`,
      },
      {
        id: 'localization',
        label: 'Localization',
        score: Math.min(baseScore + 10, 75),
        insight: `${locRecs.length} localization recommendations generated.`,
      },
      {
        id: 'tiktok_social_commerce',
        label: 'TikTok / Social Commerce',
        score: pillarScore(['marketing', 'brand', 'tiktok', 'content']),
        insight: `${tiktokSuggs.length} TikTok launch actions — establish a content compliance playbook.`,
      },
      {
        id: 'execution',
        label: 'Execution Readiness',
        score: Math.round(baseScore * 0.95),
        insight: `${highCount} high-risk items to resolve — prioritize blockers first.`,
      },
    ],
    checklist,
    risks: riskItems,
    localization,
    tiktokActions,
    advisorExport: {
      executiveSummary: executiveSummary || getMockMarketEntryAnalysis().advisorExport.executiveSummary,
      keyDecisions: [
        '进口路径：自行申请 SFA 许可 vs 通过本地分销商/IOR 代理进口',
        'GST 注册策略与关税估值模型确认',
        '产品标签全面改造：英文、过敏原、营养声明合规',
        'TikTok 内容合规红线与审核流程建立',
        '数据隐私 PDPA 合规策略',
      ],
      appendixNotes: [
        `数据来源：SEA Launch Copilot RAG Pipeline (${partnerData.report_version || 'demo'})`,
        ...citations.map((c: any) => `[${c.id}] ${c.title}${c.url ? ' - ' + c.url : ''}`),
        partnerData.disclaimer || '',
      ].filter(Boolean),
    },
  }
}

function mapRiskArea(area: string): any {
  const lower = (area || '').toLowerCase()
  if (lower.includes('label') || lower.includes('claim') || lower.includes('nutrition')) return 'Labelling'
  if (lower.includes('import') || lower.includes('registration') || lower.includes('clearance') || lower.includes('regulatory') || lower.includes('compliance') || lower.includes('sfa')) return 'Regulatory'
  if (lower.includes('tax') || lower.includes('gst') || lower.includes('bookkeep') || lower.includes('accounting')) return 'Tax'
  if (lower.includes('entity') || lower.includes('company') || lower.includes('corppass')) return 'Entity'
  if (lower.includes('content') || lower.includes('marketing') || lower.includes('brand') || lower.includes('tiktok') || lower.includes('ad')) return 'Content'
  if (lower.includes('halal')) return 'Halal'
  if (lower.includes('privacy') || lower.includes('pdpa') || lower.includes('data')) return 'Operations'
  if (lower.includes('operation') || lower.includes('traceab') || lower.includes('recall')) return 'Operations'
  return 'Other'
}

function mapLocArea(area: string): 'Brand' | 'Menu' | 'Copy' | 'Pricing' | 'Operational' {
  const lower = (area || '').toLowerCase()
  if (lower.includes('brand') || lower.includes('position')) return 'Brand'
  if (lower.includes('menu') || lower.includes('product')) return 'Menu'
  if (lower.includes('copy') || lower.includes('label') || lower.includes('language')) return 'Copy'
  if (lower.includes('pric') || lower.includes('trial') || lower.includes('pack')) return 'Pricing'
  return 'Operational'
}

function mapLevel(level: string): 'low' | 'medium' | 'high' {
  const l = (level || '').toLowerCase()
  if (l === 'high') return 'high'
  if (l === 'medium') return 'medium'
  return 'low'
}

function mapRiskStatus(status: string): 'open' | 'watch' | 'mitigating' | 'closed' {
  const s = (status || '').toLowerCase()
  if (s.includes('action')) return 'open'
  if (s.includes('verify')) return 'watch'
  if (s.includes('low') || s.includes('monitor')) return 'watch'
  if (s.includes('mitigat')) return 'mitigating'
  if (s.includes('closed') || s.includes('resolved')) return 'closed'
  return 'open'
}


async function analyzeWithPartnerAPI(intake: MarketEntryIntake): Promise<MarketEntryAnalysis> {
  const partnerReq = toPartnerRequest(intake)
  const apiBase = getPartnerApiBase()
  console.log('[market-entry] Calling partner API:', apiBase)

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 30000)

  try {
    const res = await fetch(`${apiBase}/v1/market-entry-report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partnerReq),
      signal: controller.signal,
    })

    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(`Partner API error ${res.status}: ${text}`)
    }

    const data = await res.json()
    console.log('[market-entry] Partner API response received, adapting...')
    return adaptPartnerResponse(data)
  } finally {
    clearTimeout(timeout)
  }
}

// ── Route: Partner API → Mock fallback ────────────────────────────────

router.post('/analyze-market-entry', async (req: Request, res: Response) => {
  const intake = req.body as MarketEntryIntake

  // 1. Try Gemini RAG partner API first
  try {
    const analysis = await analyzeWithPartnerAPI(intake)
    console.log('[market-entry] Partner API success, readiness:', analysis.readinessScore)
    res.status(200).json(analysis)
    return
  } catch (err: any) {
    console.warn('[market-entry] Partner API unavailable:', err.message)
  }

  // 2. Fall back to mock
  console.log('[market-entry] Using mock data')
  const analysis = getMockMarketEntryAnalysis()
  res.status(200).json(analysis)
})

export default router
