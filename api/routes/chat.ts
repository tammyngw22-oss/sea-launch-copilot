import express, { type Request, type Response } from 'express'

const router = express.Router()

function getPartnerApiBase() {
  return process.env.PARTNER_API_URL || 'http://localhost:8000'
}

router.post('/chat', async (req: Request, res: Response) => {
  const { message, context_title, brand_name } = req.body as {
    message: string
    context_title?: string
    brand_name?: string
  }

  if (!message?.trim()) {
    res.status(400).json({ error: 'message is required' })
    return
  }

  try {
    const response = await fetch(`${getPartnerApiBase()}/v1/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, context_title, brand_name }),
    })

    if (!response.ok) {
      throw new Error(`RAG chat error ${response.status}`)
    }

    const data = await response.json()
    res.status(200).json(data)
  } catch (err: any) {
    console.error('[chat] RAG unavailable:', err.message)
    res.status(503).json({ error: 'Chat service unavailable. Please ensure the RAG backend is running.' })
  }
})

export default router
